'use strict';

// Validation stricte des entrées client. Tout ce qui arrive du réseau est suspect.
const { GameError } = require('../errors');

const invalid = (message = 'Requête invalide.') => new GameError('INVALID_INPUT', message);
const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function name(v) {
  if (v === undefined || v === null || v === '') return '';
  if (typeof v !== 'string') throw invalid('Pseudo invalide.');
  // eslint-disable-next-line no-control-regex
  return v.replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 20);
}

function code(v) {
  const s = typeof v === 'string' ? v.trim().toUpperCase() : '';
  if (!/^[A-Z]{4}$/.test(s)) throw new GameError('ROOM_NOT_FOUND', 'Code de partie invalide.');
  return s;
}

const token = (v) => (typeof v === 'string' && /^[a-f0-9]{32}$/.test(v) ? v : null);

function playerId(v) {
  if (typeof v !== 'string' || !/^[a-f0-9]{12}$/.test(v)) throw invalid();
  return v;
}

function settings(v) {
  if (!isPlainObject(v)) throw invalid();
  const out = {};
  if (v.lang !== undefined) {
    if (!['fr', 'ar'].includes(v.lang)) throw invalid('Langue invalide.');
    out.lang = v.lang;
  }
  return out;
}

function team(v) {
  if (v !== 'red' && v !== 'blue') throw invalid('Équipe invalide.');
  return v;
}

function bool(v) {
  if (typeof v !== 'boolean') throw invalid();
  return v;
}

function index(v) {
  if (!Number.isInteger(v) || v < 0 || v > 24) throw invalid('Carte invalide.');
  return v;
}

// Indice : un mot (24 caractères max) et un nombre de 0 à 9, ou -1 pour « ∞ ».
function clueWord(v) {
  if (typeof v !== 'string') throw invalid('Indice invalide.');
  // eslint-disable-next-line no-control-regex
  const w = v.replace(/[\u0000-\u001f\u007f<>]/g, '').trim();
  if (!w || w.length > 24) throw invalid('Indice invalide.');
  return w;
}

function clueCount(v) {
  if (!Number.isInteger(v) || v < -1 || v > 9) throw invalid('Nombre invalide.');
  return v;
}

module.exports = { name, code, token, playerId, settings, team, bool, index, clueWord, clueCount };
