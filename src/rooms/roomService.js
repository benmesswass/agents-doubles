'use strict';

// Module "salles" : joueurs, hôte, enchaînement des parties, classement de la soirée.
// Le serveur fait autorité : viewFor ne donne à chacun que ce qu'il a le droit de voir.
const crypto = require('crypto');
const { GameError } = require('../errors');
const engine = require('../game/engine');
const { WORDS } = require('../game/words');

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const MIN_PLAYERS = 4; // 2 par équipe : un chef et un agent
const MAX_PLAYERS = 16;
const MAX_IN_ROOM = 20; // joueurs + spectateurs
const DEFAULT_SETTINGS = { lang: 'fr' };

function createRoomService({ logger, metrics, onChange = () => {}, onKick = () => {}, rng = Math.random, timing = {} } = {}) {
  const hostGraceMs = timing.hostGraceMs ?? 30000;
  const idleMs = timing.idleMs ?? 2 * 60 * 60 * 1000;
  const rooms = new Map();

  const fail = (code, message) => { throw new GameError(code, message); };

  function mustRoom(code) {
    const room = rooms.get(code);
    if (!room) fail('ROOM_NOT_FOUND', "Cette partie n'existe pas (ou plus).");
    return room;
  }

  function mustPlayer(room, id) {
    const p = room.players.get(id);
    if (!p) fail('NOT_IN_ROOM', "Tu ne fais pas partie de cette partie.");
    return p;
  }

  function requireHost(room, id) {
    mustPlayer(room, id);
    if (room.hostId !== id) fail('NOT_HOST', "Seul l'hôte peut faire ça.");
  }

  function requirePhase(room, ...phases) {
    if (!phases.includes(room.phase)) fail('BAD_PHASE', "Ce n'est pas le moment.");
  }

  const activePlayers = (room) => room.order.map((id) => room.players.get(id)).filter((p) => !p.spectator && !p.left);

  function changed(room) {
    room.lastActivity = Date.now();
    onChange(room);
  }

  function newCode() {
    for (;;) {
      let code = '';
      for (let i = 0; i < 4; i++) code += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
      if (!rooms.has(code)) return code;
    }
  }

  function nameTaken(room, name, exceptId) {
    const n = name.toLowerCase();
    return [...room.players.values()].some((p) => p.id !== exceptId && !p.left && p.name.toLowerCase() === n);
  }

  // Une partie en cours (pas finie) accueille les nouveaux venus directement comme agents.
  const running = (room) => room.phase === 'game' && room.game.phase !== 'over';
  const activeInGame = (g) => Object.keys(g.roster).filter((id) => !g.gone[id]);

  function addPlayer(room, name, socketId) {
    if (room.players.size >= MAX_IN_ROOM) fail('ROOM_FULL', 'La partie est pleine.');
    const lobby = room.phase === 'lobby';
    if (lobby && activePlayers(room).length >= MAX_PLAYERS) fail('ROOM_FULL', `${MAX_PLAYERS} joueurs maximum.`);
    const joinsGame = running(room) && activeInGame(room.game).length < MAX_PLAYERS;
    const p = {
      id: crypto.randomBytes(6).toString('hex'),
      token: crypto.randomBytes(16).toString('hex'),
      name,
      socketId,
      connected: true,
      spectator: !lobby && !joinsGame, // partie finie ou pleine : jouera à la suivante
      left: false,
      team: null, // 'red' | 'blue' (choisi dans le salon)
      spy: false, // chef de son équipe
    };
    room.players.set(p.id, p);
    room.order.push(p.id);
    if (joinsGame) {
      engine.addPlayer(room.game, p.id, name);
      Object.assign(p, { team: room.game.roster[p.id].team, spy: false });
    }
    return p;
  }

  function removePlayer(room, id) {
    room.players.delete(id);
    room.order = room.order.filter((x) => x !== id);
    delete room.scores[id];
  }

  function transferHost(room) {
    const candidates = room.order.map((id) => room.players.get(id)).filter((p) => p.id !== room.hostId && !p.left);
    const next = candidates.find((p) => p.connected) || candidates[0];
    if (!next) return;
    logger.info('room.host_transferred', { room: room.code, from: room.hostId, to: next.id });
    room.hostId = next.id;
  }

  function deleteRoom(room) {
    clearTimeout(room.hostTimer);
    rooms.delete(room.code);
    logger.info('room.deleted', { room: room.code });
  }

  // ---------- salle ----------
  function createRoom(name, socketId) {
    const room = {
      code: newCode(),
      lastActivity: Date.now(),
      hostId: null,
      players: new Map(),
      order: [],
      phase: 'lobby', // lobby | game
      game: null,
      settings: { ...DEFAULT_SETTINGS },
      scores: {}, // classement de la soirée : { playerId: { wins, games } }
      hostTimer: null,

    };
    const player = addPlayer(room, name, socketId);
    room.hostId = player.id;
    rooms.set(room.code, room);
    metrics.inc('rooms_created');
    logger.info('room.created', { room: room.code, playerId: player.id });
    changed(room);
    return { room, player };
  }

  function joinRoom(code, name, token, socketId) {
    const room = mustRoom(code);
    const known = token && [...room.players.values()].find((p) => p.token === token);
    if (known) {
      const wasGone = known.left && running(room) && room.game.gone[known.id];
      Object.assign(known, { socketId, connected: true, left: false });
      if (wasGone) engine.addPlayer(room.game, known.id, known.name);
      if (name && room.phase === 'lobby' && name !== known.name && !nameTaken(room, name, known.id)) known.name = name;
      if (room.hostId === known.id) clearTimeout(room.hostTimer);
      logger.info('player.rejoined', { room: code, playerId: known.id });
      changed(room);
      return { room, player: known, rejoined: true };
    }
    if (!name) fail('NAME_REQUIRED', 'Choisis un pseudo.');
    if (nameTaken(room, name)) fail('NAME_TAKEN', 'Ce pseudo est déjà pris dans cette partie.');
    const player = addPlayer(room, name, socketId);
    metrics.inc('players_joined');
    logger.info('player.joined', { room: code, playerId: player.id, spectator: player.spectator });
    changed(room);
    return { room, player, rejoined: false };
  }

  function leave(code, id) {
    const room = rooms.get(code);
    const p = room?.players.get(id);
    if (!p) return;
    const playing = running(room) && Boolean(room.game.roster[id]);
    if (playing) {
      Object.assign(p, { left: true, connected: false, socketId: null });
      engine.removePlayer(room.game, id);
      afterGameChange(room);
    } else removePlayer(room, id);
    if (room.hostId === id) transferHost(room);
    logger.info('player.left', { room: code, playerId: id });
    if (![...room.players.values()].some((x) => !x.left)) return deleteRoom(room);
    changed(room);
  }

  function disconnect(code, id, socketId) {
    const room = rooms.get(code);
    const p = room?.players.get(id);
    if (!p || p.socketId !== socketId) return;
    p.connected = false;
    p.socketId = null;
    if (room.hostId === id) {
      clearTimeout(room.hostTimer);
      room.hostTimer = setTimeout(() => {
        const host = room.players.get(room.hostId);
        if (rooms.get(room.code) === room && (!host || !host.connected)) { transferHost(room); changed(room); }
      }, hostGraceMs);
      room.hostTimer.unref?.();
    }
    changed(room);
  }

  function kick(code, id, targetId) {
    const room = mustRoom(code);
    requireHost(room, id);
    if (running(room)) fail('BAD_PHASE', 'Attends la fin de la partie.');
    const target = mustPlayer(room, targetId);
    if (targetId === id) fail('INVALID_TARGET', 'Tu ne peux pas te retirer toi-même.');
    removePlayer(room, targetId);
    logger.info('player.kicked', { room: code, playerId: targetId });
    if (target.socketId) onKick(target.socketId);
    changed(room);
  }

  // ---------- salon : langue, équipes ----------
  function setSettings(code, id, patch) {
    const room = mustRoom(code);
    requireHost(room, id);
    requirePhase(room, 'lobby');
    Object.assign(room.settings, patch);
    changed(room);
  }

  const lobbyPlayers = (room) => activePlayers(room);
  const teamOf = (room, team) => lobbyPlayers(room).filter((p) => p.team === team);

  function chooseTeam(code, id, team) {
    const room = mustRoom(code);
    requirePhase(room, 'lobby');
    const p = mustPlayer(room, id);
    if (p.team !== team) Object.assign(p, { team, spy: false });
    changed(room);
  }

  // Devenir chef de son équipe : l'ancien chef redevient agent.
  function becomeSpy(code, id, spy) {
    const room = mustRoom(code);
    requirePhase(room, 'lobby');
    const p = mustPlayer(room, id);
    if (!p.team) fail('NO_TEAM', "Choisis d'abord une équipe.");
    if (spy) for (const q of teamOf(room, p.team)) q.spy = false;
    p.spy = spy;
    changed(room);
  }

  // L'hôte mélange tout : équipes équilibrées, un chef au hasard dans chacune.
  function shuffleTeams(code, id) {
    const room = mustRoom(code);
    requireHost(room, id);
    requirePhase(room, 'lobby');
    const list = lobbyPlayers(room).map((p) => ({ p, k: rng() })).sort((a, b) => a.k - b.k).map((x) => x.p);
    list.forEach((p, i) => Object.assign(p, { team: i % 2 ? 'blue' : 'red', spy: i < 2 }));
    changed(room);
  }

  // Complète automatiquement ce qui manque : sans équipe → équipe la moins nombreuse ; pas de chef → le premier.
  function completeTeams(room) {
    for (const p of lobbyPlayers(room).filter((x) => !x.team)) {
      p.team = teamOf(room, 'red').length <= teamOf(room, 'blue').length ? 'red' : 'blue';
      p.spy = false;
    }
    for (const t of engine.TEAMS) {
      const members = teamOf(room, t);
      if (members.length && !members.some((m) => m.spy)) members[0].spy = true;
    }
  }

  // ---------- partie ----------
  function startGame(code, id) {
    const room = mustRoom(code);
    requireHost(room, id);
    requirePhase(room, 'lobby');
    const players = lobbyPlayers(room);
    if (players.length < MIN_PLAYERS) fail('NOT_ENOUGH_PLAYERS', `Il faut au moins ${MIN_PLAYERS} joueurs.`);
    completeTeams(room);
    room.game = engine.createGame({
      roster: Object.fromEntries(players.map((p) => [p.id, { team: p.team, spy: p.spy }])),
      names: Object.fromEntries(players.map((p) => [p.id, p.name])),
      words: WORDS[room.settings.lang],
      rng,
    });
    room.phase = 'game';
    metrics.inc('games_started');
    logger.info('game.started', { room: code, players: players.length, lang: room.settings.lang });
    afterGameChange(room);
  }

  // Après chaque changement : fin de partie (classement), rôles à jour dans le salon, diffusion.
  function afterGameChange(room) {
    const g = room.game;
    for (const [pid, r] of Object.entries(g.roster)) {
      const p = room.players.get(pid);
      if (p) Object.assign(p, { team: r.team, spy: r.spy });
    }
    if (g.phase === 'over' && !g.scored) {
      g.scored = true;
      for (const pid of activeInGame(g)) {
        const sc = room.scores[pid] || (room.scores[pid] = { wins: 0, games: 0 });
        sc.games += 1;
        if (g.roster[pid].team === g.winner) sc.wins += 1;
      }
      metrics.inc('games_finished');
      logger.info('game.finished', { room: room.code, winner: g.winner, reason: g.reason });
    }
    changed(room);
  }

  function play(code, id, action) {
    const room = mustRoom(code);
    requirePhase(room, 'game');
    mustPlayer(room, id);
    const result = action(room.game);
    afterGameChange(room);
    return result;
  }

  const clue = (code, id, word, count) => play(code, id, (g) => engine.giveClue(g, id, word, count));
  const guess = (code, id, index) => play(code, id, (g) => ({ color: engine.guess(g, id, index) }));
  const pass = (code, id) => play(code, id, (g) => engine.pass(g, id));

  function resetScores(code, id) {
    const room = mustRoom(code);
    requireHost(room, id);
    room.scores = {};
    changed(room);
  }

  function resetToLobby(code, id) {
    const room = mustRoom(code);
    requireHost(room, id);
    if (room.phase === 'lobby') return;
    for (const p of [...room.players.values()]) {
      if (p.left) removePlayer(room, p.id);
      else p.spectator = false;
    }
    room.phase = 'lobby';
    room.game = null;
    logger.info('room.reset', { room: code });
    changed(room);
  }

  // ---------- vue par joueur (contrat envoyé au client) ----------
  // La couleur d'une carte cachée n'est envoyée qu'aux chefs (et à tous à la fin).
  function viewFor(room, id) {
    const view = {
      code: room.code,
      phase: room.phase,
      hostId: room.hostId,
      you: id,
      players: room.order.map((pid) => {
        const p = room.players.get(pid);
        return { id: pid, name: p.name, connected: p.connected, spectator: p.spectator, left: p.left, team: p.team, spy: p.spy };
      }),
      limits: { min: MIN_PLAYERS, max: MAX_PLAYERS },
      settings: room.settings,
      scores: room.scores,
      game: null,
    };
    const g = room.game;
    if (!g) return view;
    const seesKey = g.phase === 'over' || Boolean(g.roster[id]?.spy);
    view.game = {
      phase: g.phase,
      turn: g.turn,
      first: g.first,
      cards: g.cards.map((c) => ({ word: c.word, revealed: c.revealed, by: c.by, color: c.revealed || seesKey ? c.color : null })),
      clue: g.clue,
      guessesLeft: Number.isFinite(g.guessesLeft) ? g.guessesLeft : null,
      guessed: g.guessed,
      clues: g.clues,
      remaining: { red: engine.remaining(g, 'red'), blue: engine.remaining(g, 'blue') },
      roster: g.roster,
      gone: g.gone,
      names: g.names,
      log: g.log.slice(-30),
      logCount: g.log.length,
      winner: g.winner,
      reason: g.reason,
    };
    return view;
  }

  // ---------- exploitation ----------
  function sweep() {
    const limit = Date.now() - idleMs;
    for (const room of [...rooms.values()]) {
      const someoneHere = [...room.players.values()].some((p) => p.connected);
      if (!someoneHere && room.lastActivity < limit) deleteRoom(room);
    }
  }

  function stats() {
    let connected = 0;
    const phases = {};
    for (const room of rooms.values()) {
      phases[room.phase] = (phases[room.phase] || 0) + 1;
      for (const p of room.players.values()) if (p.connected) connected += 1;
    }
    return { rooms: rooms.size, connectedPlayers: connected, phases };
  }

  function shutdown() {
    for (const room of rooms.values()) clearTimeout(room.hostTimer);
  }

  return {
    createRoom, joinRoom, leave, disconnect, kick, setSettings, chooseTeam, becomeSpy, shuffleTeams,
    startGame, clue, guess, pass, resetToLobby, resetScores,
    viewFor, getRoom: (code) => rooms.get(code), sweep, stats, shutdown,
  };
}

module.exports = { createRoomService };
