'use strict';

// Règles d'Agents Doubles, sans I/O : fonctions pures sur un objet "game".
// Deux équipes (red/blue). Chaque équipe a un chef (qui voit la grille secrète) et des agents.
// Tour : le chef donne un indice (un mot + un nombre), ses agents révèlent des cartes.
const { GameError } = require('../errors');

const TEAMS = ['red', 'blue'];
const SIZE = 25;
const UNLIMITED = -1; // indice « ∞ » (et 0) : autant d'essais que voulu
const other = (t) => (t === 'red' ? 'blue' : 'red');
const bad = (message) => { throw new GameError('INVALID_MOVE', message); };

// Comparaison des mots : sans accents ni majuscules (français) ; sans voyelles courtes,
// alifs unifiés, ة→ه, ى→ي (arabe).
function normalize(s) {
  return String(s).toLowerCase().replace(/œ/g, 'oe').replace(/æ/g, 'ae')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[\u064B-\u0652\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي')
    .replace(/[^\p{L}\p{N}]+/gu, '')
    .trim();
}

// Un indice ne doit pas être un mot de la grille, ni une de ses formes (pluriel, dérivé, article arabe « ال »).
const core = (s) => normalize(s).replace(/^ال(?=...)/, '');
function tooClose(a, b) {
  const x = core(a);
  const y = core(b);
  if (x === y) return true;
  return Math.min(x.length, y.length) >= 4 && (x.startsWith(y) || y.startsWith(x));
}

function shuffle(list, rng) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// roster : { playerId: { team: 'red'|'blue', spy: boolean } }
function checkRoster(roster) {
  for (const t of TEAMS) {
    const members = Object.values(roster).filter((p) => p.team === t);
    if (members.filter((p) => p.spy).length !== 1) throw new GameError('BAD_TEAMS', 'Chaque équipe a besoin d\'un seul chef.');
    if (!members.some((p) => !p.spy)) throw new GameError('BAD_TEAMS', 'Chaque équipe a besoin d\'au moins un agent.');
  }
}

function createGame({ roster, names, words, rng = Math.random }) {
  checkRoster(roster);
  if (words.length < SIZE) throw new GameError('NO_WORDS', 'Pas assez de mots.');
  const first = rng() < 0.5 ? 'red' : 'blue';
  const colors = shuffle([
    ...Array(9).fill(first), ...Array(8).fill(other(first)), ...Array(7).fill('neutral'), 'assassin',
  ], rng);
  const picked = shuffle(words, rng).slice(0, SIZE);
  return {
    roster: JSON.parse(JSON.stringify(roster)),
    names: { ...names },
    gone: {},
    first,
    turn: first,
    phase: 'clue', // clue | guess | over
    cards: picked.map((word, i) => ({ word, color: colors[i], revealed: false, by: null })),
    clue: null, // { word, count, team }
    guessesLeft: 0,
    guessed: 0, // cartes révélées pendant ce tour
    clues: [], // historique { team, word, count }
    log: [],
    winner: null,
    reason: null, // all | assassin | forfeit
  };
}

const nameOf = (g, id) => g.names[id] || '?';
const remaining = (g, team) => g.cards.filter((c) => c.color === team && !c.revealed).length;
const members = (g, team) => Object.keys(g.roster).filter((id) => g.roster[id].team === team && !g.gone[id]);
const spyOf = (g, team) => members(g, team).find((id) => g.roster[id].spy) || null;

function mustBe(g, id, { spy }) {
  const p = g.roster[id];
  if (!p || g.gone[id]) throw new GameError('NOT_PLAYING', 'Tu ne joues pas cette partie.');
  if (p.team !== g.turn) throw new GameError('NOT_YOUR_TURN', "Ce n'est pas le tour de ton équipe.");
  // Exception : un chef resté seul dans son équipe (les autres sont partis) peut aussi révéler les cartes.
  const alone = !spy && p.spy && members(g, p.team).every((m) => g.roster[m].spy);
  if (p.spy !== spy && !alone) throw new GameError('NOT_YOUR_TURN', spy ? "Seul le chef donne l'indice." : 'Ce sont les agents qui choisissent.');
}

function giveClue(g, id, word, count) {
  if (g.phase !== 'clue') throw new GameError('BAD_PHASE', "Ce n'est pas le moment de donner un indice.");
  mustBe(g, id, { spy: true });
  const w = String(word).trim();
  if (!w || /\s/.test(w)) bad('Un seul mot, sans espace.');
  if (!(count === UNLIMITED || (Number.isInteger(count) && count >= 0 && count <= 9))) bad('Nombre invalide.');
  const n = normalize(w);
  if (!n) bad('Indice invalide.');
  const clash = g.cards.find((c) => !c.revealed && tooClose(c.word, w));
  if (clash) bad('Interdit : ton indice ressemble à un mot de la grille.');
  g.clue = { word: w, count, team: g.turn };
  g.clues.push({ ...g.clue });
  g.guessesLeft = count > 0 ? count + 1 : Infinity;
  g.guessed = 0;
  g.phase = 'guess';
  g.log.push({ t: 'clue', team: g.turn, by: id, word: w, count });
}

function endTurn(g) {
  g.turn = other(g.turn);
  g.phase = 'clue';
  g.clue = null;
  g.guessesLeft = 0;
  g.guessed = 0;
}

function finish(g, winner, reason) {
  g.phase = 'over';
  g.winner = winner;
  g.reason = reason;
  g.log.push({ t: 'win', team: winner, reason });
}

// Une carte révélée : bonne couleur = on continue ; neutre ou adverse = fin du tour ; assassin = défaite.
function guess(g, id, index) {
  if (g.phase !== 'guess') throw new GameError('BAD_PHASE', "Attends l'indice de ton chef.");
  mustBe(g, id, { spy: false });
  if (!Number.isInteger(index) || index < 0 || index >= SIZE) bad('Carte invalide.');
  const card = g.cards[index];
  if (card.revealed) bad('Carte déjà révélée.');
  card.revealed = true;
  card.by = g.turn;
  g.guessed += 1;
  g.log.push({ t: 'guess', team: g.turn, by: id, word: card.word, color: card.color });
  const team = g.turn;
  if (card.color === 'assassin') { finish(g, other(team), 'assassin'); return card.color; }
  for (const t of [team, other(team)]) if (remaining(g, t) === 0) { finish(g, t, 'all'); return card.color; }
  if (card.color !== team) { endTurn(g); return card.color; }
  g.guessesLeft -= 1;
  if (g.guessesLeft <= 0) endTurn(g);
  return card.color;
}

function pass(g, id) {
  if (g.phase !== 'guess') throw new GameError('BAD_PHASE', "Ce n'est pas le moment.");
  mustBe(g, id, { spy: false });
  if (g.guessed < 1) bad('Révélez au moins une carte avant de passer.');
  g.log.push({ t: 'pass', team: g.turn, by: id });
  endTurn(g);
}

// Arrivée en cours de partie : agent dans l'équipe la moins nombreuse.
function addPlayer(g, id, name) {
  if (g.roster[id]) { delete g.gone[id]; return; }
  const team = members(g, 'red').length <= members(g, 'blue').length ? 'red' : 'blue';
  g.roster[id] = { team, spy: false };
  g.names[id] = name;
}

// Départ : si c'était le chef, un agent de son équipe prend le relais ; équipe vide = forfait.
function removePlayer(g, id) {
  const p = g.roster[id];
  if (!p || g.gone[id] || g.phase === 'over') return;
  g.gone[id] = true;
  const left = members(g, p.team);
  if (!left.length) { finish(g, other(p.team), 'forfeit'); return; }
  if (p.spy && !spyOf(g, p.team)) {
    g.roster[left[0]].spy = true;
    g.log.push({ t: 'newSpy', team: p.team, by: left[0] });
  }
}

module.exports = {
  tooClose, TEAMS, SIZE, UNLIMITED, normalize, checkRoster, createGame, giveClue, guess, pass, addPlayer, removePlayer, remaining, members,
};
