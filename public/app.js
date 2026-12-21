(() => {
  'use strict';

  // ---------- état et outils ----------
  const app = document.getElementById('app');
  const INITIAL_TITLE = document.title; // titre référencé de l'accueil
  const toastEl = document.getElementById('toast');
  const connEl = document.getElementById('conn');
  const socket = io(); // HTTP d'abord puis WebSocket : marche aussi derrière les réseaux qui bloquent les WebSockets

  let S = null; // dernière vue reçue du serveur (null = pas dans une partie)
  const ui = { leaveArmed: false, pick: null, count: 1, busy: false, lastLog: null };

  const PATH_CODE = ((location.pathname.match(/^\/r\/([a-z]{4})\/?$/i) || [])[1] || '').toUpperCase() || null;
  const LS = {
    get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
    set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* navigation privée */ } },
    del: (k) => { try { localStorage.removeItem(k); } catch { /* idem */ } },
  };
  const session = {
    get: () => { try { return JSON.parse(LS.get('ad.session')); } catch { return null; } },
    set: (s) => LS.set('ad.session', JSON.stringify(s)),
    clear: () => LS.del('ad.session'),
  };

  // Langue : celle de la partie, sinon celle choisie sur l'accueil.
  const lang = () => (S ? S.settings.lang : LS.get('ad.lang') === 'ar' ? 'ar' : 'fr');
  const L = () => window.I18N[lang()];
  function t(key, vars = {}) {
    const s = L()[key] ?? window.I18N.fr[key] ?? key;
    return typeof s === 'string' ? s.replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? '') : s;
  }
  function applyLang() {
    document.documentElement.lang = lang();
    document.documentElement.dir = L().dir;
    document.title = !S && lang() === 'fr' ? INITIAL_TITLE : t('title');
    connEl.textContent = t('conn');
  }

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // ---------- boucle virale : analytics, WhatsApp, QR code, autres jeux ----------
  const GAME_SLUG = 'agents-doubles';
  const SITE_URL = 'https://agentsdoubles.onrender.com';
  const OTHER_GAMES = [{"slug": "coup-de-crayon", "name": "Coup de Crayon", "url": "https://coupdecrayon.onrender.com"}, {"slug": "meche-courte", "name": "Mèche Courte", "url": "https://mechecourte.onrender.com"}, {"slug": "bouquet-piege", "name": "Bouquet Piégé", "url": "https://bouquetpiege.onrender.com"}];
  const track = (name, params = {}) => {
    try { window.trackEvent?.(name, { game: GAME_SLUG, ...params }); } catch { /* analytics optionnel */ }
  };
  const inviteUrl = () => `${location.origin}/r/${S.code}`;
  const waUrl = (text) => `https://wa.me/?text=${encodeURIComponent(text)}`;
  const VIRAL_KEYS = { inviteWhats: 'inviteWhats', qrCaption: 'qrCaption', shareWhats: 'shareWhats', otherGames: 'otherGames', hub: 'hubLink', waInvite: 'shareText', waResult: 'waResult' };
  const viralText = (k) => t(VIRAL_KEYS[k] || k, { c: S?.code || '' });
  // QR code d'invitation généré sur l'appareil (qrcode-generator vendored dans
  // public/qrcode.js, aucune API externe) : à montrer à la tablée.
  let qrCache = { code: null, svg: '' };
  function qrSvg() {
    if (qrCache.code === S.code) return qrCache.svg;
    let svg = '';
    try {
      const qr = window.qrcode(0, 'M');
      qr.addData(inviteUrl());
      qr.make();
      const n = qr.getModuleCount();
      const m = 2; // marge blanche (zone de silence) en modules
      const size = n + m * 2;
      let d = '';
      for (let r = 0; r < n; r++) {
        let c = 0;
        while (c < n) {
          if (qr.isDark(r, c)) {
            let w = 1;
            while (c + w < n && qr.isDark(r, c + w)) w++;
            d += `M${c + m} ${r + m}h${w}v1h-${w}z`;
            c += w;
          } else c++;
        }
      }
      svg = `<svg viewBox="0 0 ${size} ${size}" role="img" aria-label="QR code d'invitation"><rect width="${size}" height="${size}" fill="#fff"/><path d="${d}" fill="#111"/></svg>`;
    } catch { svg = ''; }
    qrCache = { code: S.code, svg };
    return svg;
  }
  function inviteExtras() {
    const qr = qrSvg();
    return `<a class="btn block wa" href="${waUrl(`${viralText('waInvite')} ${inviteUrl()}`)}" target="_blank" rel="noopener" data-wa="lobby">${viralText('inviteWhats')}</a>
      ${qr ? `<div class="qr">${qr}</div><p class="muted small">${viralText('qrCaption')}</p>` : ''}`;
  }
  function resultExtras() {
    const utm = 'utm_source=jeu&utm_medium=resultat&utm_campaign=cross-sell';
    const links = OTHER_GAMES.map((g) => `<a class="btn ghost block" href="${g.url}/?${utm}" data-other-game="${esc(g.slug)}">${esc(g.name)}</a>`).join('');
    return `<div class="cross-sell">
      <a class="btn block wa" href="${waUrl(`${viralText('waResult')} ${SITE_URL}/?${utm}`)}" target="_blank" rel="noopener" data-wa="result">${viralText('shareWhats')}</a>
      <h3>${viralText('otherGames')}</h3>
      ${links}
      <a class="btn ghost block" href="https://salondesjeux.onrender.com/?${utm}" data-other-game="hub">${viralText('hub')}</a>
    </div>`;
  }
  // Transitions de partie -> événements analytics (une fois par transition).
  function trackPhase(prev, st) {
    if (!prev || !st) return;
    const players = st.players.filter((p) => !p.spectator && !p.left).length;
    if (prev.phase === 'lobby' && st.phase !== 'lobby') track('game_started', { players });
    if (prev.game && prev.game.phase !== 'over' && st.game?.phase === 'over') track('game_finished', { players });
  }
  document.addEventListener('click', (e) => {
    const wa = e.target.closest?.('[data-wa]');
    if (wa) track('invite_shared', { method: 'whatsapp', from: wa.dataset.wa });
    const other = e.target.closest?.('[data-other-game]');
    if (other) track('other_game_click', { target: other.dataset.otherGame });
  });
  if (PATH_CODE && session.get()?.code !== PATH_CODE) track('invite_landed');

  const frText = (s) => esc(String(s).replace(/ ([:;!?»])/g, '\u00a0$1').replace(/« /g, '«\u00a0'));
  const isHost = () => S.hostId === S.you;
  const nameOf = (id) => S.game?.names?.[id] || S.players.find((p) => p.id === id)?.name || '?';
  const $ = (id) => document.getElementById(id);
  const teamShort = (team) => t(`short_${team}`);

  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toast.t);
    toast.t = setTimeout(() => toastEl.classList.remove('show'), 2800);
  }

  // ---------- narrateur vocal ----------
  const voice = {
    supported: 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window,
    unlocked: false,
    enabled() {
      const v = LS.get('ad.narrator');
      if (v === 'on') return true;
      if (v === 'off') return false;
      return !!S && S.hostId === S.you;
    },
    set(on) { LS.set('ad.narrator', on ? 'on' : 'off'); },
    pick() {
      const want = lang() === 'ar' ? /^ar/i : /^fr/i;
      const vs = speechSynthesis.getVoices();
      return vs.find((v) => want.test(v.lang)) || null;
    },
    speak(text, { now = false, onResult = null } = {}) {
      if (!this.supported || !this.enabled()) return;
      try {
        const go = () => {
          const u = new SpeechSynthesisUtterance(text);
          u.lang = L().speech;
          u.rate = 0.95;
          const v = this.pick();
          if (v) u.voice = v;
          let done = false;
          const report = (ok) => { if (!done) { done = true; onResult?.(ok); } };
          u.onstart = () => report(true);
          u.onerror = () => report(false);
          if (onResult) setTimeout(() => report(false), 4000);
          speechSynthesis.resume();
          speechSynthesis.speak(u);
          this.unlocked = true;
        };
        const busy = speechSynthesis.speaking || speechSynthesis.pending;
        if (busy) speechSynthesis.cancel();
        if (busy && !now) setTimeout(go, 150);
        else go();
      } catch { onResult?.(false); }
    },
    unlock() {
      if (this.unlocked || !this.supported || !this.enabled()) return;
      try { speechSynthesis.speak(new SpeechSynthesisUtterance('')); this.unlocked = true; } catch { /* sans gravité */ }
    },
  };

  // Appel au serveur ; les erreurs sont affichées (traduites pour les parties en arabe).
  function send(event, data = {}, { silent = false } = {}) {
    return new Promise((resolve) => {
      socket.timeout(8000).emit(event, data, (err, res) => {
        const r = err ? { ok: false, error: { code: 'TIMEOUT', message: t('timeout') } } : res;
        if (!r.ok && !silent) toast(L().errors[r.error.message] || r.error.message);
        resolve(r);
      });
    });
  }

  // ---------- accueil ----------
  const POSTER = `<svg class="poster" viewBox="0 0 400 170" role="img" aria-label="">
    ${Array.from({ length: 10 }, (_, i) => {
      const x = 22 + (i % 5) * 74;
      const y = 14 + Math.floor(i / 5) * 76;
      const fill = [0, 3, 7].includes(i) ? '#e5484d' : [1, 5, 8].includes(i) ? '#3b82f6' : i === 6 ? '#0b0c10' : '#efe6d2';
      const word = fill === '#efe6d2' ? `<rect x="${x + 14}" y="${y + 30}" width="36" height="5" rx="2" fill="#1d1a14" opacity=".5"/>` : '';
      return `<rect x="${x}" y="${y}" width="64" height="64" rx="10" fill="${fill}" ${i === 6 ? 'stroke="#e5484d" stroke-width="3"' : ''}/>${word}`;
    }).join('')}
  </svg>`;

  function rulesBlock() {
    return `<details class="rules"><summary>${t('rulesTitle')}</summary><ol>${L().rules.map((r) => `<li>${frText(r)}</li>`).join('')}</ol></details>`;
  }

  function langSwitch() {
    const cur = lang();
    return `<div class="langs" role="group" aria-label="Langue / اللغة">
      <button data-act="homeLang" data-v="fr" class="${cur === 'fr' ? 'on' : ''}" lang="fr">Français</button>
      <button data-act="homeLang" data-v="ar" class="${cur === 'ar' ? 'on' : ''}" lang="ar">العربية</button></div>`;
  }

  function home() {
    const s = session.get();
    const name = LS.get('ad.name') || '';
    return `<section class="home">
      ${langSwitch()}
      ${POSTER}
      <h1>${t('title')}</h1>
      <p class="lead">${frText(t('lead'))}</p>
      <form class="stack" novalidate>
        <div class="stack tight"><label for="name-in">${t('nameLabel')}</label>
          <input type="text" id="name-in" maxlength="20" autocomplete="nickname" enterkeyhint="go" placeholder="${esc(t('namePh'))}" value="${esc(name)}"></div>
        ${PATH_CODE
          ? `<button class="btn block" data-act="join" data-code="${PATH_CODE}">${t('joinCode', { c: PATH_CODE })}</button>
             <button class="btn ghost block" data-act="create">${t('createOwn')}</button>`
          : `<button class="btn block" data-act="create">${t('create')}</button>
             <p class="or">${t('or')}</p>
             <div class="row"><input type="text" id="code-in" class="grow" maxlength="4" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="ABCD" aria-label="${esc(t('codeAria'))}">
             <button class="btn ghost" data-act="join">${t('join')}</button></div>`}
      </form>
      ${s?.code && s.code !== PATH_CODE ? `<button class="resume" data-act="resume">${t('resume')} <b>${esc(s.code)}</b></button>` : ''}
      ${rulesBlock()}
      <p class="foot">${lang() === 'ar'
        ? `<a href="https://agentsdoubles.onrender.com/ar/">${t('siteAbout')}</a>`
        : `<a href="https://agentsdoubles.onrender.com/regles/">Règles complètes</a> · <a href="https://agentsdoubles.onrender.com/faq/">Questions</a>`}<br>${t('foot')} · <a href="#" data-cookies>${t('cookies')}</a></p>
    </section>`;
  }

  // ---------- salon ----------
  function scoreboard(highlight = []) {
    const sc = S.scores || {};
    const rows = S.players.filter((p) => sc[p.id]?.games).map((p) => ({ p, ...sc[p.id] }))
      .sort((a, b) => b.wins - a.wins || a.games - b.games || a.p.name.localeCompare(b.p.name));
    if (!rows.length) return '';
    return `<ol class="scores">${rows.map((r) => {
      const rank = 1 + rows.filter((x) => x.wins > r.wins).length;
      return `<li><span class="rank ${rank === 1 ? 'top' : ''}">${rank}</span><span class="pname">${esc(r.p.name)}${r.p.id === S.you ? ` <span class="tag you">${t('you')}</span>` : ''}</span><span class="tally" dir="ltr">${highlight.includes(r.p.id) ? '<span class="plus">+1</span>' : ''}<b>${r.wins}</b><span class="muted small">/ ${r.games}</span></span></li>`;
    }).join('')}</ol>`;
  }

  function voiceBlock() {
    if (!voice.supported) return `<p class="muted small">${t('voiceNA')}</p>`;
    const on = voice.enabled();
    return `<div class="row"><button class="btn ${on ? '' : 'ghost'} grow" data-act="voiceToggle" aria-pressed="${on}">${on ? t('voiceOn') : t('voiceOff')}</button>
      <button class="btn ghost" data-act="voiceTest">${t('test')}</button></div>`;
  }

  function memberLi(p) {
    return `<li class="${p.connected ? '' : 'off'}">${esc(p.name)}${p.spy ? ` <span class="tag chief">${t('chief')}</span>` : ''}${p.id === S.you ? ` <span class="tag you">${t('you')}</span>` : ''}</li>`;
  }

  function teamsBlock() {
    const active = S.players.filter((p) => !p.left && !p.spectator);
    const me = S.players.find((p) => p.id === S.you);
    const col = (team) => {
      const members = active.filter((p) => p.team === team);
      const mine = me?.team === team;
      return `<div class="team ${team}"><h3>${t(`team_${team}`)}</h3>
        <ul class="members">${members.map(memberLi).join('')}</ul>
        ${mine
          ? `<button class="btn small ghost" data-act="spy" data-v="${me.spy ? '0' : '1'}">${me.spy ? t('beAgent') : t('beChief')}</button>`
          : `<button class="btn small ${team}" data-act="team" data-v="${team}">${t('joinTeam')}</button>`}
      </div>`;
    };
    const none = active.filter((p) => !p.team);
    return `<div class="section"><div class="spread"><h3>${t('teams')}</h3>${isHost() ? `<button class="btn small ghost" data-act="shuffle">${t('shuffle')}</button>` : ''}</div>
      <div class="teams">${col('red')}${col('blue')}</div>
      ${none.length ? `<p class="small"><span class="muted">${t('noTeam')} :</span> ${none.map((p) => esc(p.name)).join(', ')}</p>` : ''}
      <p class="muted small">${t('autoNote')}</p></div>`;
  }

  function lobby() {
    const host = isHost();
    const n = S.players.filter((p) => !p.spectator && !p.left).length;
    const ok = n >= S.limits.min;
    const sb = scoreboard();
    return `<section>
      <div class="invite">
        <p class="muted">${t('codeLabel')}</p>
        <div class="big-code">${esc(S.code)}</div>
        <button class="btn block" data-act="share">${t('invite')}</button>
        ${inviteExtras()}
      </div>
      <div class="section"><h3>${t('langTitle')}</h3>
        <div class="seg">${['fr', 'ar'].map((l) => `<button data-act="lang" data-v="${l}" class="${S.settings.lang === l ? 'on' : ''}" ${host ? '' : 'disabled'} lang="${l}">${l === 'fr' ? 'Français' : 'العربية'}</button>`).join('')}</div></div>
      ${teamsBlock()}
      <div class="section"><div class="spread"><h3>${t('players')}</h3><span class="muted">${n} / ${S.limits.max}</span></div>
        <ul class="plist">${S.players.filter((p) => !p.left).map((p) => playerRow(p, host)).join('')}</ul>
        ${ok ? '' : `<p class="muted small">${t('needMin', { n: S.limits.min })}</p>`}</div>
      ${sb ? `<div class="section"><div class="spread"><h3>${t('scores')}</h3><span class="muted small">${t('winsGames')}</span></div>${sb}
        ${host ? `<button class="btn ghost block small" data-act="resetScores">${t('resetScores')}</button>` : ''}</div>` : ''}
      <div class="section"><h3>${t('narrator')}</h3><p class="muted small">${t('narratorHelp')}</p>${voiceBlock()}</div>
      <div class="section">${host ? `<button class="btn block" data-act="start" ${ok ? '' : 'disabled'}>${t('start')}</button>` : `<p class="waiting">${t('waitHost')}</p>`}</div>
      ${rulesBlock()}
    </section>`;
  }

  function playerRow(p, host) {
    const tags = [
      p.id === S.hostId ? `<span class="tag">${t('host')}</span>` : '',
      p.id === S.you ? `<span class="tag you">${t('you')}</span>` : '',
      p.spectator ? `<span class="tag">${t('nextGame')}</span>` : '',
      p.connected ? '' : `<span class="tag">${t('offline')}</span>`,
    ].join('');
    const canKick = host && p.id !== S.you && (S.phase === 'lobby' || S.game?.phase === 'over');
    return `<li class="${p.connected ? '' : 'off'}"><span class="pname">${esc(p.name)}</span>${tags}
      ${canKick ? `<button class="kick" data-act="kick" data-id="${esc(p.id)}">${t('kick')}</button>` : ''}</li>`;
  }

  // ---------- partie ----------
  // Le champ de l'indice est créé une seule fois (le clavier reste ouvert pendant les mises à jour).
  function gameSkeleton() {
    return `<section id="game">
      <div id="g-end"></div>
      <div class="score" id="g-score"></div>
      <div class="status" id="g-status"></div>
      <div class="grid" id="g-grid"></div>
      <form class="panel" id="g-clue" hidden novalidate>
        <input type="text" id="clue-in" maxlength="24" autocomplete="off" autocorrect="off" spellcheck="false" enterkeyhint="send">
        <p class="small muted" id="g-count-label"></p>
        <div class="nums" id="g-nums"></div>
        <button class="btn block" type="submit" id="g-clue-send"></button>
      </form>
      <div id="g-actions"></div>
      <div class="section" id="g-hist"></div>
      <div class="section" id="g-log"></div>
    </section>`;
  }

  const me = () => S.game?.roster[S.you];

  function updateGame() {
    const g = S.game;
    const my = me();
    const over = g.phase === 'over';

    $('g-score').innerHTML = ['red', 'blue'].map((team, i) => `${i ? `<span class="vs">·</span>` : ''}<div class="side ${team} ${g.turn === team && !over ? 'on' : ''}"><b>${g.remaining[team]}</b>${teamShort(team)}</div>`).join('');

    const st = $('g-status');
    st.className = `status ${over ? '' : g.turn}`;
    if (over) st.innerHTML = '';
    else if (g.phase === 'clue') {
      st.innerHTML = my?.team === g.turn && my.spy && !g.gone[S.you]
        ? `<b>${t('yourClue')}</b><span class="small muted">${t('youChief')}</span>`
        : `<b>${t('chiefThinks', { team: teamShort(g.turn) })}</b>`;
    } else {
      const left = g.guessesLeft === null ? t('unlimited') : t('guessesLeft', { n: g.guessesLeft });
      st.innerHTML = `<span class="small muted">${t('turnOf', { team: teamShort(g.turn) })}</span>
        <div class="clue" dir="auto">${esc(g.clue.word)}<span class="n">${g.clue.count === -1 ? '∞' : g.clue.count}</span></div><span class="small muted">${left}</span>`;
    }
    st.hidden = over;

    const canGuess = g.phase === 'guess' && my && my.team === g.turn && (!my.spy || soloChief(g)) && !g.gone[S.you];
    $('g-grid').innerHTML = g.cards.map((c, i) => {
      const cls = c.revealed ? `rev-${c.color}` : c.color ? `key-${c.color}` : '';
      const pick = canGuess && ui.pick === i && !c.revealed;
      return `<button class="card ${cls} ${pick ? 'pick' : ''}" data-act="card" data-i="${i}" ${canGuess && !c.revealed ? '' : 'disabled'} dir="auto"
        aria-label="${esc(c.word)}${c.color ? ` — ${t(`color_${c.color}`)}` : ''}">${esc(c.word)}${pick ? `<span class="again">${t('again')}</span>` : ''}</button>`;
    }).join('');

    // Formulaire d'indice : montré au chef de l'équipe qui joue, jamais recréé.
    const giving = !over && g.phase === 'clue' && my?.spy && my.team === g.turn && !g.gone[S.you];
    const form = $('g-clue');
    form.hidden = !giving;
    if (giving) {
      $('clue-in').placeholder = t('clueWordPh');
      $('g-count-label').textContent = t('clueCount');
      $('g-clue-send').textContent = t('clueSend');
      $('g-nums').innerHTML = [1, 2, 3, 4, 5, 6, 7, 8, 9, 0, -1].map((n) => `<button type="button" data-act="count" data-v="${n}" class="${ui.count === n ? 'on' : ''}">${n === -1 ? '∞' : n}</button>`).join('');
    }

    let actions = '';
    if (!over) {
      if (!my) actions = `<p class="note">${t('spectating')}</p>`;
      else if (canGuess) actions = `<p class="note">${t('tapHelp')}</p>${g.guessed > 0 ? `<button class="btn ghost block" data-act="pass" style="margin-top:8px">${t('pass')}</button>` : ''}`;
      else if (g.phase === 'guess' && my.team === g.turn) actions = `<p class="note">${t('teamSearching')}</p>`;
      else if (my.team !== g.turn) actions = `<p class="note">${t('otherPlays')}</p>`;
    }
    $('g-actions').innerHTML = actions;

    $('g-hist').innerHTML = g.clues.length
      ? `<h3>${t('history')}</h3><ul class="history">${g.clues.map((c) => `<li class="${c.team}" dir="auto">${esc(c.word)} ${c.count === -1 ? '∞' : c.count}</li>`).join('')}</ul>` : '';
    const log = g.log.slice().reverse().slice(0, 6).map(logLine);
    $('g-log').innerHTML = log.length ? `<h3>${t('journal')}</h3><ol class="log">${log.map((l) => `<li>${frText(l)}</li>`).join('')}</ol>` : '';

    $('g-end').innerHTML = over ? endHtml(g) : '';
  }

  // Un chef resté seul dans son équipe révèle aussi les cartes.
  const soloChief = (g) => Object.entries(g.roster).filter(([id, r]) => r.team === me().team && !g.gone[id]).every(([, r]) => r.spy);

  function logLine(e) {
    const vars = { name: e.by ? nameOf(e.by) : '', team: teamShort(e.team), word: e.word, n: e.count === -1 ? '∞' : e.count, color: e.color ? t(`color_${e.color}`) : '' };
    return t(`log_${e.t}`, vars);
  }

  function sayLine(e) {
    const vars = { team: teamShort(e.team), word: e.word, n: e.count === -1 ? '∞' : e.count, color: e.color ? t(`color_${e.color}`) : '' };
    return { clue: t('say_clue', vars), guess: t('say_guess', vars), win: t('say_win', vars) }[e.t] || '';
  }

  function endHtml(g) {
    const my = me();
    const title = my ? (my.team === g.winner ? t('youWin') : t('youLose')) : t('teamWins', { team: teamShort(g.winner) });
    const winners = Object.entries(g.roster).filter(([id, r]) => r.team === g.winner && !g.gone[id]).map(([id]) => id);
    return `<div class="result ${g.winner}"><h2>${title}</h2><p>${t('teamWins', { team: teamShort(g.winner) })} ${t(`reason_${g.reason}`)}</p></div>
      ${isHost() ? `<button class="btn block" data-act="reset">${t('newGame')}</button>` : `<p class="waiting">${t('hostCan')}</p>`}
      ${resultExtras()}
      <div class="section"><div class="spread"><h3>${t('scores')}</h3><span class="muted small">${t('winsGames')}</span></div>${scoreboard(winners)}</div>`;
  }

  function updateHeader() {
    $('bar').innerHTML = `<span class="brand"><i aria-hidden="true"></i>${t('title')}</span><span class="code-chip">${esc(S.code)}</span>
      <button class="btn ghost small" data-act="leave">${ui.leaveArmed ? t('sure') : t('leave')}</button>`;
  }

  function render() {
    applyLang();
    const inGame = S && S.phase === 'game';
    if (inGame && $('game') && $('game').dataset.lang === lang()) {
      updateHeader();
      updateGame();
      return;
    }
    const keep = {};
    app.querySelectorAll('input[id]').forEach((el) => { keep[el.id] = el.value; });
    app.innerHTML = S ? `<header class="bar" id="bar"></header>${inGame ? gameSkeleton() : lobby()}` : home();
    for (const [id, value] of Object.entries(keep)) { const el = $(id); if (el) el.value = value; }
    if (S) updateHeader();
    if (inGame) {
      $('game').dataset.lang = lang();
      updateGame();
    }
  }

  // À voix haute : nouveaux indices, cartes révélées, victoire.
  function narrate(prev) {
    const g = S?.game;
    if (!g) { ui.lastLog = null; return; }
    if (ui.lastLog === null || !prev?.game) { ui.lastLog = g.logCount; return; }
    const fresh = g.logCount - ui.lastLog;
    ui.lastLog = g.logCount;
    if (fresh <= 0) return;
    const text = g.log.slice(-Math.min(fresh, 3)).map(sayLine).filter(Boolean).join(' ');
    if (text) voice.speak(text);
  }

  // ---------- actions ----------
  function readName() {
    const el = $('name-in');
    const v = el?.value.trim();
    if (!v) { toast(t('chooseName')); el?.focus(); }
    return v;
  }

  function enterRoom(res, name) {
    session.set({ code: res.code, token: res.token, name });
    LS.set('ad.name', name);
    if (location.pathname !== `/r/${res.code}`) history.replaceState(null, '', `/r/${res.code}`);
  }

  async function doCreate() {
    const name = readName();
    if (!name) return;
    const wanted = lang();
    const r = await send('room:create', { name });
    if (!r.ok) return;
    enterRoom(r, name);
    track('room_created');
    if (wanted !== 'fr') send('lobby:settings', { settings: { lang: wanted } });
  }

  async function doJoin(codeArg) {
    const name = readName();
    if (!name) return undefined;
    const code = (codeArg || $('code-in')?.value || '').trim().toUpperCase();
    if (!/^[A-Z]{4}$/.test(code)) return toast(t('badCode'));
    const s = session.get();
    const r = await send('room:join', { code, name, token: s?.code === code ? s.token : undefined });
    if (r.ok) { enterRoom(r, name); track('player_joined', { via: codeArg ? 'invite' : 'code' }); }
    return undefined;
  }

  async function rejoin(s, quiet) {
    const r = await send('room:join', { code: s.code, name: s.name, token: s.token }, { silent: true });
    if (r.ok) return session.set({ ...s, token: r.token });
    if (r.error.code === 'ROOM_NOT_FOUND') {
      session.clear();
      S = null;
      history.replaceState(null, '', '/');
      if (!quiet) toast(t('gone'));
      render();
    }
    return undefined;
  }

  function backHome() {
    session.clear();
    S = null;
    ui.leaveArmed = false;
    history.replaceState(null, '', '/');
    render();
  }

  async function share() {
    const url = inviteUrl();
    try {
      if (navigator.share) {
        await navigator.share({ title: t('title'), text: t('shareText', { c: S.code }), url });
        track('invite_shared', { method: 'share' });
        return;
      }
    } catch (e) {
      if (e.name === 'AbortError') return;
    }
    try {
      await navigator.clipboard.writeText(url);
      track('invite_shared', { method: 'copy' });
      toast(t('copied'));
    } catch {
      toast(url);
    }
  }

  async function sendClue() {
    const input = $('clue-in');
    const word = input.value.trim();
    if (!word) { toast(t('clueNeedWord')); input.focus(); return; }
    if (ui.busy) return;
    ui.busy = true;
    const r = await send('game:clue', { word, count: ui.count });
    ui.busy = false;
    if (r.ok) { input.value = ''; input.blur(); ui.count = 1; }
  }

  async function tapCard(i) {
    if (ui.pick !== i) { ui.pick = i; updateGame(); return; }
    if (ui.busy) return;
    ui.busy = true;
    ui.pick = null;
    await send('game:guess', { index: i });
    ui.busy = false;
  }

  const handlers = {
    homeLang: (b) => { LS.set('ad.lang', b.dataset.v); render(); },
    create: () => doCreate(),
    join: (b) => doJoin(b.dataset.code),
    resume: () => rejoin(session.get(), false),
    share: () => share(),
    leave: async () => {
      if (!ui.leaveArmed) {
        ui.leaveArmed = true;
        updateHeader();
        setTimeout(() => { if (ui.leaveArmed) { ui.leaveArmed = false; if (S) updateHeader(); } }, 3000);
        return;
      }
      await send('room:leave');
      backHome();
    },
    kick: (b) => send('lobby:kick', { playerId: b.dataset.id }),
    lang: (b) => { LS.set('ad.lang', b.dataset.v); send('lobby:settings', { settings: { lang: b.dataset.v } }); },
    team: (b) => send('lobby:team', { team: b.dataset.v }),
    spy: (b) => send('lobby:spy', { spy: b.dataset.v === '1' }),
    shuffle: () => send('lobby:shuffle'),
    start: () => send('game:start'),
    count: (b) => { ui.count = Number(b.dataset.v); updateGame(); },
    card: (b) => tapCard(Number(b.dataset.i)),
    pass: () => send('game:pass'),
    reset: () => send('game:reset'),
    resetScores: () => send('scores:reset'),
    voiceToggle: () => {
      voice.set(!voice.enabled());
      if (voice.enabled()) voice.speak(t('voiceActive'), { now: true });
      render();
    },
    voiceTest: () => {
      if (!voice.enabled()) voice.set(true);
      toast(t('voiceTesting'));
      voice.speak(t('voiceHello'), { now: true, onResult: (ok) => { if (!ok) toast(t('voiceFail')); } });
      render();
    },
  };

  app.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (!b || b.disabled) return;
    e.preventDefault();
    handlers[b.dataset.act]?.(b);
  });
  app.addEventListener('submit', (e) => {
    e.preventDefault();
    if (e.target.id === 'g-clue') { sendClue(); return; }
    if (PATH_CODE) doJoin(PATH_CODE);
    else if ($('code-in')?.value.trim()) doJoin();
    else doCreate();
  });

  // Écran allumé pendant la partie (si le navigateur le permet).
  let wakeLock = null;
  async function keepAwake() {
    if (wakeLock || !S || S.phase === 'lobby' || !('wakeLock' in navigator) || document.visibilityState !== 'visible') return;
    try {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    } catch { /* refusé : sans gravité */ }
  }
  document.addEventListener('click', keepAwake);
  document.addEventListener('click', () => voice.unlock());
  document.addEventListener('visibilitychange', keepAwake);

  // ---------- temps réel ----------
  let connTimer = null;
  socket.on('connect', () => {
    clearTimeout(connTimer);
    connEl.hidden = true;
    const s = session.get();
    if (s && (S || s.code === PATH_CODE)) rejoin(s, !S);
  });
  socket.on('disconnect', () => {
    clearTimeout(connTimer);
    connTimer = setTimeout(() => { if (S) connEl.hidden = false; }, 1500);
  });

  socket.on('state', (st) => {
    const prev = S;
    S = st;
    trackPhase(prev, st);
    LS.set('ad.lang', st.settings.lang);
    const g = st.game;
    if (!prev || prev.phase !== st.phase) {
      ui.leaveArmed = false;
      window.scrollTo(0, 0);
    }
    const pg = prev?.game;
    if (g && (pg?.turn !== g.turn || pg?.phase !== g.phase)) ui.pick = null;
    if (g?.phase === 'over' && pg?.phase !== 'over') toastEl.classList.remove('show');
    // Notre tour commence : on prévient.
    const my = g?.roster[st.you];
    if (g && my && g.phase !== 'over' && g.turn === my.team && (pg?.turn !== g.turn || pg?.phase !== g.phase)) {
      if (g.phase === 'clue' && my.spy) { navigator.vibrate?.([120, 80, 120]); toast(t('toastClue')); }
      if (g.phase === 'guess' && !my.spy) { navigator.vibrate?.(120); toast(t('toastTeam')); }
    }
    render();
    narrate(prev);
  });

  socket.on('kicked', () => {
    toast(t('kicked'));
    backHome();
  });

  render();
})();
