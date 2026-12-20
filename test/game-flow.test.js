'use strict';

// Intégration : vrai serveur, vrais clients Socket.io. Vérifie le contrat API, la grille secrète
// (jamais envoyée aux agents), une partie en arabe jusqu'au bout, l'arrivée en cours et le classement.
const test = require('node:test');
const assert = require('node:assert/strict');
const { io: connect } = require('socket.io-client');
const { createApp } = require('../src/server');
const { createLogger } = require('../src/observability');
const { WORDS } = require('../src/game/words');

const logs = [];
const logger = createLogger({ level: 'info', out: { write: (line) => logs.push(JSON.parse(line)) } });

function client(url) {
  const c = connect(url, { transports: ['websocket'], forceNew: true });
  c.states = [];
  c.on('state', (s) => c.states.push(s));
  return c;
}
const call = (c, event, data = {}) => new Promise((resolve) => c.emit(event, data, resolve));
const last = (c) => c.states.at(-1);
function waitFor(c, predicate, label, ms = 4000) {
  return new Promise((resolve, reject) => {
    const check = () => { const s = last(c); if (s && predicate(s)) { clearInterval(t); clearTimeout(l); resolve(s); } };
    const t = setInterval(check, 5);
    const l = setTimeout(() => { clearInterval(t); reject(new Error(`timeout: ${label}`)); }, ms);
    check();
  });
}

test('une partie complète en arabe, à 4 puis 5 joueurs', async (t) => {
  const { server, close } = createApp({ logger, rng: () => 0.3 });
  await new Promise((r) => server.listen(0, r));
  const url = `http://localhost:${server.address().port}`;
  const all = [client(url), client(url), client(url), client(url), client(url)];
  t.after(async () => { for (const x of all) x.close(); await close(); });
  const [a, b, c, d, late] = all;

  const created = await call(a, 'room:create', { name: 'Wass' });
  const code = created.code;
  const ids = new Map([[a, created.playerId]]);
  for (const [x, name] of [[b, 'Rima'], [c, 'Ali'], [d, 'Sami']]) ids.set(x, (await call(x, 'room:join', { code, name })).playerId);

  assert.equal((await call(a, 'lobby:settings', { settings: { lang: 'xx' } })).error.code, 'INVALID_INPUT');
  assert.equal((await call(a, 'lobby:settings', { settings: { lang: 'ar' } })).ok, true);
  assert.equal((await call(b, 'lobby:spy', { spy: true })).error.code, 'NO_TEAM');
  // Wass chef rouge, Rima agent rouge, Ali chef bleu ; Sami sans équipe (complété au lancement).
  await call(a, 'lobby:team', { team: 'red' });
  await call(a, 'lobby:spy', { spy: true });
  await call(b, 'lobby:team', { team: 'red' });
  await call(c, 'lobby:team', { team: 'blue' });
  await call(c, 'lobby:spy', { spy: true });
  assert.equal((await call(b, 'game:start')).error.code, 'NOT_HOST');
  assert.equal((await call(a, 'game:start')).ok, true);

  const s0 = await waitFor(d, (s) => s.game?.phase === 'clue', 'début');
  const me = (x) => last(x).game.roster[ids.get(x)];
  assert.deepEqual(me(d), { team: 'blue', spy: false }, 'le joueur sans équipe complète la plus petite');
  assert.ok(s0.game.cards.every((card) => WORDS.ar.includes(card.word)), 'mots arabes');
  assert.ok(s0.game.cards.every((card) => card.color === null), "un agent ne voit aucune couleur cachée");
  const spyView = await waitFor(a, (s) => s.game?.phase === 'clue', 'chef');
  assert.ok(spyView.game.cards.every((card) => card.color), 'le chef voit la grille secrète');

  const spy = { red: a, blue: c };
  const agent = { red: b, blue: d };
  const cards = spyView.game.cards;
  const team = s0.game.turn;

  // Indice interdit (mot de la grille, avec l'article), puis indice valide.
  assert.equal((await call(spy[team], 'game:clue', { word: `ال${cards[0].word}`, count: 1 })).error.code, 'INVALID_MOVE');
  assert.equal((await call(agent[team], 'game:clue', { word: 'شيء', count: 1 })).error.code, 'NOT_YOUR_TURN');
  assert.equal((await call(spy[team], 'game:clue', { word: 'شيء', count: 1 })).ok, true);
  const mine = cards.findIndex((card) => card.color === team);
  assert.equal((await call(agent[team], 'game:guess', { index: mine })).color, team);
  assert.equal((await call(agent[team], 'game:pass')).ok, true);

  // Arrivée en cours de partie : agent dans l'équipe la moins nombreuse.
  const lj = await call(late, 'room:join', { code, name: 'Nour' });
  const ls = await waitFor(late, (s) => s.game?.roster[lj.playerId], 'arrivée');
  assert.equal(ls.game.roster[lj.playerId].spy, false);

  // On joue jusqu'au bout : chaque chef indique 9, ses agents révèlent leurs cartes.
  for (let i = 0; i < 40 && last(a).game.phase !== 'over'; i++) {
    const g = last(a).game;
    if (g.phase === 'clue') await call(spy[g.turn], 'game:clue', { word: `x${i}`, count: 9 });
    else {
      const key = last(spy[g.turn]).game.cards;
      const target = key.findIndex((card) => !card.revealed && card.color === g.turn);
      await call(agent[g.turn], 'game:guess', { index: target });
    }
    await waitFor(a, (s) => s.game.log.length !== g.log.length || s.game.phase !== g.phase, 'coup suivant');
  }
  const end = await waitFor(c, (s) => s.game.phase === 'over', 'fin');
  assert.equal(end.game.reason, 'all');
  assert.ok(end.game.cards.every((card) => card.color), 'grille dévoilée à la fin');
  const winners = Object.entries(end.game.roster).filter(([, r]) => r.team === end.game.winner).map(([id]) => id);
  for (const w of winners) assert.equal(end.scores[w].wins, 1);

  // Aucun état reçu par un agent ne contient la couleur d'une carte cachée.
  for (const x of [b, d, late]) {
    for (const s of x.states) {
      if (!s.game || s.game.phase === 'over' || s.game.roster[s.you]?.spy) continue;
      assert.ok(s.game.cards.every((card) => card.revealed || card.color === null));
    }
  }

  assert.equal((await call(a, 'game:reset')).ok, true);
  const lobby = await waitFor(b, (s) => s.phase === 'lobby', 'salon');
  assert.equal(lobby.players.find((p) => p.id === ids.get(a)).spy, true, 'les équipes sont gardées');
  assert.deepEqual(logs.filter((l) => l.level === 'error'), []);
});
