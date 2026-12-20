'use strict';

// Risques métier : grille correcte (9/8/7/1), indices interdits, enchaînement des tours,
// victoire et défaite (assassin), départs en cours de partie.
const test = require('node:test');
const assert = require('node:assert/strict');
const engine = require('../src/game/engine');
const { WORDS } = require('../src/game/words');

const roster = { r1: { team: 'red', spy: true }, r2: { team: 'red', spy: false }, b1: { team: 'blue', spy: true }, b2: { team: 'blue', spy: false } };
const names = { r1: 'R1', r2: 'R2', b1: 'B1', b2: 'B2' };
const newGame = (rng = () => 0.1) => engine.createGame({ roster, names, words: WORDS.fr, rng });
const idx = (g, color) => g.cards.findIndex((c) => !c.revealed && c.color === color);
const agentOf = (team) => (team === 'red' ? 'r2' : 'b2');
const spyOf = (team) => (team === 'red' ? 'r1' : 'b1');

test('grille : 25 mots différents, 9 pour l\'équipe qui commence, 8, 7 neutres, 1 assassin', () => {
  const g = newGame();
  assert.equal(g.cards.length, 25);
  assert.equal(new Set(g.cards.map((c) => c.word)).size, 25);
  const count = (c) => g.cards.filter((x) => x.color === c).length;
  const second = g.first === 'red' ? 'blue' : 'red';
  assert.equal(count(g.first), 9);
  assert.equal(count(second), 8);
  assert.equal(count('neutral'), 7);
  assert.equal(count('assassin'), 1);
  assert.equal(g.turn, g.first);
});

test('équipes : un seul chef et au moins un agent par équipe', () => {
  assert.throws(() => engine.checkRoster({ ...roster, r2: { team: 'red', spy: true } }), { code: 'BAD_TEAMS' });
  assert.throws(() => engine.checkRoster({ r1: roster.r1, b1: roster.b1, b2: roster.b2 }), { code: 'BAD_TEAMS' });
});

test('indice : réservé au chef de l\'équipe, un seul mot, jamais un mot de la grille (ni une de ses formes)', () => {
  const g = newGame();
  const t = g.turn;
  const w = g.cards[0].word;
  assert.throws(() => engine.giveClue(g, agentOf(t), 'test', 1), { code: 'NOT_YOUR_TURN' });
  assert.throws(() => engine.giveClue(g, spyOf(t === 'red' ? 'blue' : 'red'), 'test', 1), { code: 'NOT_YOUR_TURN' });
  assert.throws(() => engine.giveClue(g, spyOf(t), 'deux mots', 1), { code: 'INVALID_MOVE' });
  assert.throws(() => engine.giveClue(g, spyOf(t), w.toUpperCase(), 1), { code: 'INVALID_MOVE' });
  assert.throws(() => engine.giveClue(g, spyOf(t), `${w}s`, 1), { code: 'INVALID_MOVE' });
  assert.throws(() => engine.giveClue(g, spyOf(t), 'zzz', 12), { code: 'INVALID_MOVE' });
  engine.giveClue(g, spyOf(t), 'zzz', 2);
  assert.equal(g.phase, 'guess');
  assert.equal(g.guessesLeft, 3);
});

test('arabe : voyelles courtes, alif et article ignorés dans la comparaison', () => {
  assert.equal(engine.tooClose('قمر', 'القَمَر'), true);
  assert.equal(engine.tooClose('أسد', 'اسد'), true);
  assert.equal(engine.tooClose('سفينة', 'سفينه'), true);
  assert.equal(engine.tooClose('قمر', 'شمس'), false);
});

test('révélations : bonne couleur on continue, nombre + 1 essais au plus ; erreur = fin du tour ; passer après une carte', () => {
  const g = newGame();
  const t = g.turn;
  engine.giveClue(g, spyOf(t), 'zzz', 1);
  assert.throws(() => engine.pass(g, agentOf(t)), { code: 'INVALID_MOVE' });
  assert.equal(engine.guess(g, agentOf(t), idx(g, t)), t);
  assert.equal(g.turn, t);
  engine.pass(g, agentOf(t));
  assert.notEqual(g.turn, t);
  const u = g.turn;
  engine.giveClue(g, spyOf(u), 'yyy', 1);
  assert.equal(engine.guess(g, agentOf(u), idx(g, 'neutral')), 'neutral');
  assert.equal(g.turn, t, 'un neutre termine le tour');
  engine.giveClue(g, spyOf(t), 'xxx', 1);
  engine.guess(g, agentOf(t), idx(g, t));
  engine.guess(g, agentOf(t), idx(g, t));
  assert.equal(g.turn, u, 'nombre + 1 essais au plus');
  assert.throws(() => engine.guess(g, spyOf(u), 0), { code: 'BAD_PHASE' });
});

test('assassin : l\'équipe qui le révèle perd', () => {
  const g = newGame();
  const t = g.turn;
  engine.giveClue(g, spyOf(t), 'zzz', 2);
  engine.guess(g, agentOf(t), idx(g, 'assassin'));
  assert.equal(g.phase, 'over');
  assert.equal(g.reason, 'assassin');
  assert.notEqual(g.winner, t);
});

test('toutes ses cartes trouvées : victoire (même si c\'est l\'adversaire qui révèle la dernière)', () => {
  const g = newGame();
  const t = g.turn;
  const o = t === 'red' ? 'blue' : 'red';
  for (const c of g.cards) if (c.color === o) c.revealed = true;
  g.cards[g.cards.findIndex((c) => c.color === o)].revealed = false;
  engine.giveClue(g, spyOf(t), 'zzz', 0);
  assert.equal(g.guessesLeft, Infinity);
  engine.guess(g, agentOf(t), idx(g, o));
  assert.equal(g.winner, o);
  assert.equal(g.reason, 'all');
});

test('départs : le chef parti est remplacé ; équipe vide = forfait ; arrivée = équipe la moins nombreuse', () => {
  const g = newGame();
  engine.removePlayer(g, 'r1');
  assert.equal(g.roster.r2.spy, true);
  engine.addPlayer(g, 'r3', 'R3');
  assert.equal(g.roster.r3.team, 'red');
  engine.removePlayer(g, 'b1');
  engine.removePlayer(g, 'b2');
  assert.equal(g.phase, 'over');
  assert.equal(g.winner, 'red');
  assert.equal(g.reason, 'forfeit');
});
