/* Président Royal — logique d'interface (web, mobile-first Safari iOS).
 * Aucune dépendance externe. Toute la sauvegarde reste dans localStorage (aucun réseau). */
(function () {
  'use strict';
  const E = window.PREngine;
  const $ = (id) => document.getElementById(id);
  const STORE_KEY = 'president-royal-web-v1';
  const DEAL_MS = 650, DEAL_AFTER_EXCHANGE_MS = 420, THINK_MS = 620, THINK_LOCAL_OUT_MS = 340, READ_MS = 760, READ_LOCAL_OUT_MS = 260, LAST_PLAY_MS = 950;
  const REV_FLASH_MS = 3000;
  const MINUS = '\u2212';

  // ---------------------------------------------------------------------------------------------
  // État persistant
  // ---------------------------------------------------------------------------------------------
  const defaultStore = () => ({ pseudo: 'Joueur', ruleset: 'CLASSIC', count: 4, level: 'MOYEN', reduceMotion: false,
    scores: { names: [], totals: [], roundsPlayed: [], presidencies: [], history: [] }, pending: null, recordedKey: null });
  let store = defaultStore();
  function loadStore() {
    try {
      const raw = window.localStorage.getItem(STORE_KEY);
      if (raw) {
        const d = JSON.parse(raw);
        store = Object.assign(defaultStore(), d);
        store.scores = Object.assign(defaultStore().scores, d.scores || {});
        if (E.LEVELS.indexOf(store.level) < 0) store.level = 'MOYEN';
        if ([4, 5, 6].indexOf(Number(store.count)) < 0) store.count = 4;
        if (store.ruleset !== 'JOKER_REVOLUTION') store.ruleset = 'CLASSIC';
        store.pseudo = E.cleanPseudo(store.pseudo) || 'Joueur';
      }
    } catch (e) { store = defaultStore(); }
  }
  function saveStore() {
    try {
      if (!lan) store.pending = (game && !game.isComplete() && !game.isStalled()) ? E.serializeGame(game) : null;
      window.localStorage.setItem(STORE_KEY, JSON.stringify(store));
    } catch (e) { /* stockage indisponible (navigation privée) : la partie reste en mémoire */ }
  }

  let scoreBoard = new E.ScoreBoard(store.scores);
  function persistScores() { store.scores = scoreBoard.toJSON(); saveStore(); }

  // ---------------------------------------------------------------------------------------------
  // État de session
  // ---------------------------------------------------------------------------------------------
  let game = null;
  let lan = null, lanEv = null;   // session réseau et dernier événement de jeu
  let screen = 'home';
  let selected = [];            // cartes sélectionnées dans la main (références aux cartes du moteur)
  let selectedKeys = [];
  let actionStatus = '';        // dernier message d'action (pose, passe, fermeture)
  let gameStatus = '';
  let botThinking = false;
  let dealing = false;
  let finishingRound = false;
  let lastPlayCards = null, lastPlayAuthor = '';
  let revFlashUntil = 0, revFlashSerial = -1, revFlashText = '';
  let revFlashTimer = null, revCheckTimer = null;
  let exchangeSel = [];
  let timers = [];
  let roundRecordedKey = store.recordedKey || null;
  let resultInfo = null;
  let motionQuery = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  let systemReduced = !!(motionQuery && motionQuery.matches);

  function motionOn() { return !store.reduceMotion && !systemReduced; }
  function clearTimers() { timers.forEach((t) => clearTimeout(t)); timers = []; if (revFlashTimer) { clearTimeout(revFlashTimer); revFlashTimer = null; } hide('revflash'); $('board').classList.remove('flashing'); }
  function later(fn, ms) { const id = setTimeout(() => { timers = timers.filter((t) => t !== id); fn(); }, ms); timers.push(id); return id; }

  // ---------------------------------------------------------------------------------------------
  // Petits utilitaires DOM
  // ---------------------------------------------------------------------------------------------
  function el(tag, cls, text) { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  function show(id) { $(id).classList.remove('hidden'); }
  function hide(id) { $(id).classList.add('hidden'); }
  function announce(msg) { const live = $('live'); live.textContent = ''; setTimeout(() => { live.textContent = msg; }, 30); }

  function cardFace(card, w, h) {
    const node = el('div', 'cardface');
    node.style.width = w + 'px'; node.style.height = h + 'px';
    node.style.fontSize = Math.max(10, Math.round(h * 0.34)) + 'px';
    if (card.joker) {
      const red = card.jokerId === 2 || card.jokerId === 1; // ♦ et ♥ en rouge, ♣ et ♠ en noir
      node.classList.add('joker', red ? 'red' : 'black');
      node.appendChild(el('div', 'jk', 'JOKER'));
      node.appendChild(el('div', 'jk-s', ['♣', '♦', '♥', '♠'][card.jokerId]));
      const c = el('div', 'corner', ['♣', '♦', '♥', '♠'][card.jokerId]); node.appendChild(c);
      const b = el('div', 'corner br', ['♣', '♦', '♥', '♠'][card.jokerId]); node.appendChild(b);
    } else {
      if (card.suit === 1 || card.suit === 2) node.classList.add('red');
      node.appendChild(el('div', 'r', E.rankLabel(card.rank)));
      node.appendChild(el('div', 's', ['♣', '♦', '♥', '♠'][card.suit]));
      const c = el('div', 'corner', ['♣', '♦', '♥', '♠'][card.suit]); node.appendChild(c);
      const b = el('div', 'corner br', ['♣', '♦', '♥', '♠'][card.suit]); node.appendChild(b);
    }
    node.setAttribute('role', 'img');
    node.setAttribute('aria-label', card.spokenName());
    return node;
  }

  // ---------------------------------------------------------------------------------------------
  // Navigation entre écrans
  // ---------------------------------------------------------------------------------------------
  const SCREENS = ['screen-home', 'screen-game', 'screen-exchange', 'screen-result', 'screen-ranking', 'screen-rules', 'screen-settings', 'screen-lan'];
  function goto(name) {
    screen = name;
    SCREENS.forEach((s) => { if (s === 'screen-' + name) show(s); else hide(s); });
    document.body.classList.toggle('reduce-motion', !motionOn());
    if (name === 'home') renderHome();
    else if (name === 'game') renderTable();
    else if (name === 'exchange') renderExchange();
    else if (name === 'result') renderResult();
    else if (name === 'ranking') renderRanking();
    else if (name === 'settings') renderSettings();
  }

  // ---------------------------------------------------------------------------------------------
  // Accueil
  // ---------------------------------------------------------------------------------------------
  function renderHome() {
    document.querySelectorAll('#screen-home [data-ruleset]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.ruleset === store.ruleset)));
    document.querySelectorAll('#screen-home [data-level]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.level === store.level)));
    document.querySelectorAll('#screen-home [data-count]').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.count) === Number(store.count))));
    if (document.activeElement !== $('pseudo')) $('pseudo').value = store.pseudo;
    const pending = store.pending && !(game && !game.isComplete() && !game.isStalled());
    const hasGame = (game && !game.isComplete() && !game.isStalled()) || pending;
    if (hasGame) {
      show('resume-card'); hide('btn-play');
      let p = pending ? store.pending : null;
      let txt = '';
      if (p) {
        const rs = p.ruleset === 'JOKER_REVOLUTION' ? 'Joker & Révolution' : 'Classic';
        const lvl = E.LEVEL_LABELS[p.difficulty] || 'Moyen';
        txt = 'Partie en cours · ' + rs + ' · ' + p.players.length + ' joueurs · Bots ' + lvl + ' · Manche ' + p.round;
      } else {
        txt = 'Partie en cours · ' + (game.ruleset === 'JOKER_REVOLUTION' ? 'Joker & Révolution' : 'Classic') + ' · ' + game.players.length + ' joueurs · Manche ' + game.roundNumber;
      }
      $('resume-text').textContent = txt;
    } else { hide('resume-card'); show('btn-play'); }
    $('btn-play').textContent = 'Jouer';
  }

  function onPseudoInput() {
    const raw = $('pseudo').value;
    const clean = E.cleanPseudo(raw) || 'Joueur';
    if (clean !== store.pseudo) {
      const old = store.pseudo;
      if (game && game.players[0].name === old && !game.isComplete() && !game.isStalled()) {
        // Le pseudo change en cours de partie : la partie en cours est abandonnée (comme sur Android).
        game = null; clearTimers(); store.pending = null; selected = []; selectedKeys = [];
      }
      if (store.pending && store.pending.players && store.pending.players[0]) {
        store.pending.players[0].name = clean;
      }
      scoreBoard.renamePlayer(old, clean);
      store.pseudo = clean;
      persistScores();
      renderHome();
    }
  }

  function startNewGame() {
    clearTimers();
    selected = []; selectedKeys = [];
    game = new E.GameEngine(store.pseudo, Number(store.count), store.ruleset, store.level);
    roundRecordedKey = null; store.recordedKey = null;
    actionStatus = ''; botThinking = false; finishingRound = false; lastPlayCards = null; lastPlayAuthor = '';
    revFlashUntil = 0; revFlashSerial = -1;
    dealing = true;
    gameStatus = 'Distribution du paquet de ' + (game.ruleset === 'JOKER_REVOLUTION' ? '56' : '52') + ' cartes…';
    goto('game');
    saveStore();
    const g = game;
    later(() => {
      if (game !== g || game.isComplete()) return;
      dealing = false;
      gameStatus = E.openingMessage(game); actionStatus = gameStatus;
      renderTable();
      runBotTurns();
      saveStore();
    }, motionOn() ? DEAL_MS : 0);
  }

  function resumePendingGame() {
    if (!game) {
      const g = store.pending ? E.deserializeGame(store.pending) : null;
      if (!g) { store.pending = null; saveStore(); renderHome(); return; }
      game = g;
      selected = []; selectedKeys = []; actionStatus = ''; botThinking = false; finishingRound = false; lastPlayCards = null; lastPlayAuthor = '';
      // Le bandeau « X fait une RÉVOLUTION » (3 s) ne vaut que pour le déclenchement : une reprise en cours de révolution
      // garde l'encadré doré sans rejouer le flash.
      revFlashSerial = game.revolutionSerial; revFlashUntil = 0;
    }
    if (game.isExchangePending()) { exchangeSel = []; goto('exchange'); return; }
    if (game.isComplete()) { ensureRoundRecorded(); goto('result'); return; }
    if (game.isStalled()) { goto('result'); return; }
    if (!actionStatus) actionStatus = gameStatus = 'Au tour de ' + game.players[game.currentPlayerIndex()].name + '.';
    goto('game');
    runBotTurns();
  }

  // ---------------------------------------------------------------------------------------------
  // Table
  // ---------------------------------------------------------------------------------------------
  function seatAngle(count, seat) { return (seat * 360 / count) * Math.PI / 180; }

  function renderTable() {
    if (!game) { goto('home'); return; }
    lanSync('game');
    $('btn-menu').style.visibility = lan ? 'hidden' : '';
    if (lan && screen !== 'game') return;
    const g = game, n = g.players.length;
    const variant = g.ruleset === 'JOKER_REVOLUTION';
    $('round-chip-text').textContent = 'Manche ' + g.roundNumber + ' · ' + (variant ? 'Joker & Révolution' : 'Classic');
    $('round-chip').setAttribute('aria-label', 'Manche ' + g.roundNumber + ', ' + (variant ? 'Joker & Révolution' : 'Classic'));
    layoutBoard();
    renderSeats();
    renderCenter();
    renderHand();
    renderStatus();
    // Révolution : encadré doré visible tant que la révolution est active ; flash 3 s au déclenchement.
    const revActive = variant && g.isRevolution();
    if (revActive) show('revbox'); else hide('revbox');
    if (variant && g.revolutionSerial > 0 && g.revolutionSerial !== revFlashSerial) {
      revFlashSerial = g.revolutionSerial;
      const seat = g.revolutionSeat >= 0 ? g.revolutionSeat : g.currentPlayerIndex();
      const name = g.players[seat] ? g.players[seat].name : '';
      startRevFlash(name + ' fait une RÉVOLUTION');
    }
    if (dealing) { show('dealing'); $('dealing-text').textContent = gameStatus || 'Distribution du paquet…'; } else hide('dealing');
  }

  function startRevFlash(text) {
    if (revFlashTimer) clearTimeout(revFlashTimer);
    revFlashText = text; revFlashUntil = Date.now() + REV_FLASH_MS;
    const flash = $('revflash'), track = $('revflash-track');
    track.innerHTML = '';
    if (motionOn()) {
      // Aller unique de droite à gauche en 3 s (comme sur Android), sans boucle ni texte répété.
      flash.classList.remove('static');
      track.appendChild(el('span', null, text));
    } else {
      flash.classList.add('static');
      track.appendChild(el('span', null, text));
    }
    show('revflash');
    $('board').classList.add('flashing');
    $('revbox').style.top = 'calc(50% - 78px)';
    revFlashTimer = setTimeout(() => { revFlashUntil = 0; hide('revflash'); $('board').classList.remove('flashing'); revFlashTimer = null; }, REV_FLASH_MS);
  }

  // Géométrie du plateau : ovale, anneau elliptique équidistant (angle i×360°/n depuis le bas, sens horaire réel :
  // bas → gauche → haut → droite), siège local en bas, pli central dimensionné au couloir libre.
  let geo = null;
  function layoutBoard() {
    const board = $('board');
    const W = board.clientWidth, H = board.clientHeight;
    if (!W || !H || !game) return;
    const n = game.players.length;
    const oval = $('oval');
    const ow = Math.round(W * 0.94), oh = Math.round(H * 0.985);
    oval.style.width = ow + 'px'; oval.style.height = oh + 'px';
    const cx = W / 2, cy = H / 2;
    // Sièges : centre sur une ellipse à angle régulier (360° / n depuis le bas, sens horaire : bas → gauche → haut → droite).
    // Les demi-axes sont les plus grands qui gardent chaque cartouche entièrement dans le plateau (même principe que GameBoardView).
    const compact = H < 380 || W < 340;
    const seatsEl = $('seats');
    seatsEl.innerHTML = '';
    seatsEl.classList.toggle('compact', compact);
    board.classList.toggle('compact', compact);
    const nodes = [];
    for (let seat = 0; seat < n; seat++) {
      const p = game.players[seat];
      const a = seatAngle(n, seat);
      const posClass = seat === 0 ? ' self' : (Math.abs(Math.sin(a)) > 0.7 ? ' side' : ' upper');
      const node = el('div', 'seat' + posClass);
      node.dataset.seat = seat;
      const you = el('span', 'you', 'À VOUS'); node.appendChild(you);
      if (seat === 0) {
        const line = el('div', 'selfline');
        const who = el('div', 'who');
        who.appendChild(el('div', 'role', ''));
        who.appendChild(el('div', 'name', p.name));
        line.appendChild(who);
        const score = el('span', 'score', '0'); line.appendChild(score);
        node.appendChild(line);
        const meta = el('div', 'meta'); meta.appendChild(el('span', 'count', '')); node.appendChild(meta);
      } else {
        node.appendChild(el('div', 'role', ''));
        node.appendChild(el('div', 'name', p.name));
        node.appendChild(el('div', 'count', ''));
        const meta = el('div', 'meta');
        meta.appendChild(el('span', 'score', '0'));
        node.appendChild(meta);
      }
      node.appendChild(el('span', 'passed hidden', 'PASSE'));
      seatsEl.appendChild(node);
      nodes.push(node);
    }
    // Les libellés définitifs (rôle en capitales, compteur) sont posés AVANT la mesure : la largeur d'un cartouche
    // peut dépasser celle du nom seul (« VICE-TROU DU CUL », « La Marquise »). renderSeats les réécrit ensuite à l'identique.
    const prevPlaces = game.previousPlacesBySeat;
    for (let seat = 0; seat < n; seat++) {
      const p = game.players[seat];
      const place = p.finishPosition > 0 ? p.finishPosition : (prevPlaces && prevPlaces[seat] ? prevPlaces[seat] : 0);
      const roleEl = nodes[seat].querySelector('.role');
      if (roleEl) roleEl.textContent = place > 0 ? E.roleLabel(place, n).toUpperCase() : '\u00a0';
      const cEl = nodes[seat].querySelector('.count');
      if (cEl) cEl.textContent = p.hand.length === 0 ? 'Sorti' : p.hand.length + (p.hand.length === 1 ? ' carte' : ' cartes');
      const scEl = nodes[seat].querySelector('.score');
      if (scEl) { const t = scoreBoard.totalFor(p.name); scEl.textContent = t > 0 ? '+' + t : t < 0 ? MINUS + Math.abs(t) : '0'; }
    }
    const sizes = nodes.map((nd) => ({ w: nd.offsetWidth, h: nd.offsetHeight }));
    // Marges : 3 px sur les côtés et en bas ; 12 px en haut pour le badge « À VOUS » (top −10 px) et « PASSE » (top −8 px)
    // sans qu'ils soient rognés par le bord du plateau (overflow hidden).
    const padX = 3, padTop = 12, padBottom = 3;
    let rx = W / 2 - padX;
    // Bande verticale utile : entre la marge haute (badge « À VOUS ») et la marge basse.
    const hTop = sizes[Math.round(n / 2) % n] ? sizes[Math.round(n / 2) % n].h : sizes[0].h;
    const topLimit = padTop + hTop / 2;
    const bottomLimit = H - padBottom - sizes[0].h / 2;
    const cyE = (topLimit + bottomLimit) / 2;
    let ry = Math.max(0, (bottomLimit - topLimit) / 2);
    for (let seat = 0; seat < n; seat++) {
      const a = seatAngle(n, seat);
      const sn = Math.abs(Math.sin(a)), cs = Math.abs(Math.cos(a));
      if (sn > 1e-4) rx = Math.min(rx, (W / 2 - padX - sizes[seat].w / 2) / sn);
      if (cs > 1e-4) {
        const up = (cyE - padTop - sizes[seat].h / 2) / cs;
        const down = (H - padBottom - sizes[seat].h / 2 - cyE) / cs;
        ry = Math.min(ry, Math.max(0, Math.min(up, down)));
      }
    }
    rx = Math.max(0, rx); ry = Math.max(0, ry);
    geo = { W, H, cx, cy: cyE, rx, ry, n, compact };
    for (let seat = 0; seat < n; seat++) {
      const a = seatAngle(n, seat);
      nodes[seat].style.left = (geo.cx - rx * Math.sin(a)) + 'px';
      nodes[seat].style.top = (geo.cy + ry * Math.cos(a)) + 'px';
    }
    // Taille des cartes de la main selon la largeur disponible (7 par ligne, jusqu'à 14 cartes).
    const hw = W - 16 - 8;
    const handW = Math.min(hw, 7 * 48 + 6 * 4);
    const cw = Math.max(38, Math.min(50, Math.floor((handW - 6 * 4) / 7)));
    geo.handCardW = cw; geo.handCardH = Math.round(cw * 1.42);
    geo.handFont = Math.round(cw * 0.36);
  }

  function renderSeats() {
    const g = game, n = g.players.length;
    const variant = g.ruleset === 'JOKER_REVOLUTION';
    const previous = g.previousPlacesBySeat;
    const activeSeat = (!dealing && !finishingRound && g.currentPlayerIndex() !== 0 && !botThinking) || dealing || finishingRound ? -1 : g.currentPlayerIndex();
    for (let seat = 0; seat < n; seat++) {
      const node = document.querySelector('.seat[data-seat="' + seat + '"]');
      if (!node) continue;
      const p = g.players[seat];
      const place = p.finishPosition > 0 ? p.finishPosition : (previous && previous[seat] ? previous[seat] : 0);
      const role = place > 0 ? E.roleLabel(place, n).toUpperCase() : '';
      const roleEl = node.querySelector('.role');
      roleEl.textContent = role || '\u00a0';
      const count = p.hand.length;
      const countEl = node.querySelector('.count');
      if (count === 0) { countEl.textContent = 'Sorti'; countEl.classList.add('out'); }
      else { countEl.textContent = count + (count === 1 ? ' carte' : ' cartes'); countEl.classList.remove('out'); }
      const scoreEl = node.querySelector('.score');
      const tot = scoreBoard.totalFor(p.name);
      scoreEl.textContent = tot > 0 ? '+' + tot : tot < 0 ? MINUS + Math.abs(tot) : '0';
      node.classList.toggle('active', activeSeat === seat);
      node.classList.toggle('passed', false);
      const passedEl = node.querySelector('.passed');
      const passed = g.passedSeatIndices ? g.passedSeatIndices() : g.passedSeats;
      const isPassed = passed.indexOf(seat) >= 0 && g.hasOpenTrick() && seat !== g.trickOwnerIndex();
      if (isPassed) passedEl.classList.remove('hidden'); else passedEl.classList.add('hidden');
      // Libellé accessible
      let label = p.name + ', ' + (count === 0 ? 'sorti' : count + (count === 1 ? ' carte' : ' cartes'));
      if (role) label += ', ' + E.roleLabel(place, n);
      label += ', cumul ' + (tot > 0 ? '+' + tot : tot < 0 ? MINUS + Math.abs(tot) : '0');
      if (activeSeat === seat) label += seat === 0 ? ', à vous de jouer' : ', en réflexion';
      node.setAttribute('aria-label', label);
    }
  }

  function renderCenter() {
    const g = game, n = g.players.length;
    const caption = $('center-caption'), trick = $('trick'), meta = $('trick-meta'), empty = $('empty-label');
    let cards = [], metaText = '';
    if (lastPlayCards && lastPlayCards.length) {
      cards = lastPlayCards; metaText = 'Dernier jeu : ' + lastPlayAuthor;
    } else if (g.trickPlays.length) {
      const last = g.trickPlays[g.trickPlays.length - 1];
      cards = last.cards; metaText = 'Dernier jeu : ' + g.players[last.seat].name;
    } else if (g.hasOpenTrick()) {
      cards = g.currentPlay;
      if (g.trickOwnerIndex() >= 0) metaText = 'Dernier jeu : ' + g.players[g.trickOwnerIndex()].name;
    }
    // Légende centrale
    caption.className = 'caption';
    let capText = '';
    if (dealing || finishingRound) capText = '';
    else if (g.isStalled() || g.isComplete()) capText = '';
    else if (g.currentPlayerIndex() === 0 && !botThinking) { capText = 'À vous de jouer'; caption.classList.add('you'); }
    else if (botThinking || g.currentPlayerIndex() !== 0) { capText = g.players[g.currentPlayerIndex()].name + ' réfléchit…'; caption.classList.add('think'); }
    caption.textContent = capText;
    if (capText) caption.classList.remove('hidden'); else caption.classList.add('hidden');
    // Cartes du pli : combinaison complète (jusqu'à 4), taille adaptée au couloir libre entre les sièges.
    trick.innerHTML = '';
    const boardW = $('board').clientWidth, boardH = $('board').clientHeight;
    const corridor = centerCorridor(boardW, boardH, n);
    const centerEl = $('center');
    centerEl.style.width = Math.max(92, Math.min(Math.round(boardW * 0.8), corridor - 8)) + 'px';
    if (cards.length) {
      const k = cards.length;
      const avail = Math.max(80, corridor - 8);
      const overlap = k >= 3 ? 6 : 0; // recouvrement léger à partir de 3 cartes (marge négative de part et d'autre)
      let cw = Math.min(58, Math.floor((avail + (k - 1) * overlap) / k));
      cw = Math.max(26, cw);
      const ch = Math.round(cw / 0.70);
      trick.classList.toggle('multi', k >= 3);
      // Si même à la taille plancher le pli dépasse le couloir, on augmente le recouvrement plutôt que de mordre sur un siège.
      const total = k * cw - (k - 1) * overlap;
      const extra = total > avail ? (total - avail) / (k - 1) : 0;
      for (let i = 0; i < k; i++) {
        const c = cards[i];
        const face = cardFace(c, cw, ch);
        face.classList.add('tcard');
        if (extra > 0) { face.style.marginLeft = (-(overlap / 2 + extra / 2)) + 'px'; face.style.marginRight = (-(overlap / 2 + extra / 2)) + 'px'; }
        trick.appendChild(face);
      }
      empty.classList.add('hidden');
    } else {
      empty.classList.toggle('hidden', !(!dealing && !finishingRound && !g.isComplete()));
      if (dealing || finishingRound) empty.classList.add('hidden');
    }
    meta.textContent = metaText;
    if (metaText) meta.classList.remove('hidden'); else meta.classList.add('hidden');
    // L'encadré Révolution reste au-dessus du pli quand le flash est passé.
    const revbox = $('revbox');
    const flashingNow = $('board').classList.contains('flashing');
    revbox.style.top = flashingNow ? 'calc(50% - 78px)' : (cards.length ? 'calc(50% - 58px)' : '50%');
  }

  // Largeur libre au centre entre les sièges latéraux (bande verticale du pli) : même principe que corridorPx d'Android.
  function centerCorridor(W, H, n) {
    if (n <= 1 || !geo || geo.n !== n) return W;
    const cx = geo.cx, cy = geo.cy;
    const bandHalf = Math.min(H * 0.2, 78);
    let left = cx, right = cx;
    for (let seat = 1; seat < n; seat++) {
      const node = document.querySelector('.seat[data-seat="' + seat + '"]');
      if (!node) continue;
      const sw = node.offsetWidth, sh = node.offsetHeight;
      const sx = parseFloat(node.style.left), sy = parseFloat(node.style.top);
      const top = sy - sh / 2, bottom = sy + sh / 2;
      if (bottom <= cy - bandHalf || top >= cy + bandHalf) continue;
      const l = sx - sw / 2, r = sx + sw / 2;
      if (r <= cx) left = Math.min(left, cx - r);
      else if (l >= cx) right = Math.min(right, l - cx);
    }
    return Math.max(100, 2 * Math.min(left, right));
  }

  function renderHand() {
    const g = game, local = g.players[0];
    const hand = $('hand');
    hand.innerHTML = '';
    const localOut = local.finishPosition > 0;
    const myTurn = g.currentPlayerIndex() === 0 && !dealing && !g.isComplete() && !g.isStalled() && !g.isExchangePending() && !finishingRound;
    $('hand-label').textContent = E.localHandLabel(local);
    $('hand-count').textContent = '';
    const w = (geo && geo.handCardW) || 46, h = (geo && geo.handCardH) || 64;
    if (localOut) {
      const msg = el('div', 'outmsg', 'Vous êtes sorti #' + local.finishPosition + ' · ' + E.roleLabel(local.finishPosition, g.players.length) + '.');
      hand.appendChild(msg);
    } else {
      // Cartes reçues à l'échange (marquées d'un liseré doré et d'un point)
      const received = g.receivedCards(0).map((c) => c.key);
      const validKeys = {};
      selected.forEach((c) => { validKeys[c.key] = true; });
      local.hand.forEach((card) => {
        const btn = el('button', 'cardbtn' + (validKeys[card.key] ? ' sel' : '') + (received.indexOf(card.key) >= 0 ? ' recv' : ''));
        btn.type = 'button';
        btn.style.width = w + 'px'; btn.style.height = h + 'px';
        btn.dataset.key = card.key;
        btn.setAttribute('aria-pressed', validKeys[card.key] ? 'true' : 'false');
        btn.setAttribute('aria-label', card.spokenName() + (received.indexOf(card.key) >= 0 ? ', carte reçue à l’échange' : ''));
        const face = cardFace(card, w, h); face.style.fontSize = (geo && geo.handFont) || 16;
        btn.appendChild(face);
        btn.appendChild(el('span', 'tick', '✓'));
        btn.appendChild(el('span', 'recv-flag', 'REÇUE'));
        btn.addEventListener('click', () => onCardTap(card));
        hand.appendChild(btn);
      });
    }
    // Boutons : masqués quand le joueur local est sorti ou la manche finie.
    const actions = $('actions');
    if (localOut || g.isComplete() || g.isStalled() || finishingRound) {
      actions.classList.add('hidden');
    } else {
      actions.classList.remove('hidden');
      const sel = E.analyzeSelection(selected, g.hasOpenTrick() ? g.currentPlay : [], g.ruleset, g.isRevolution());
      const canPlay = myTurn && selected.length > 0 && g.canPlay(selected);
      const canPass = myTurn && g.canPassCurrent();
      $('btn-play-cards').disabled = !canPlay;
      $('btn-pass').disabled = !canPass;
    }
    $('btn-exit').setAttribute('aria-label', 'Quitter la table');
  }

  function renderStatus() {
    const g = game;
    let text;
    if (selected.length) {
      const sel = E.analyzeSelection(selected, g.hasOpenTrick() ? g.currentPlay : [], g.ruleset, g.isRevolution());
      text = sel.line;
    } else if (g.isStalled()) text = E.stalledMessage(g);
    else if (dealing) text = gameStatus;
    else if (actionStatus) text = actionStatus;
    else if (gameStatus) text = gameStatus;
    else text = 'Au tour de ' + g.players[g.currentPlayerIndex()].name + '.';
    $('status-text').textContent = text;
  }

  function onCardTap(card) {
    if (!game) return;
    if (game.currentPlayerIndex() !== 0 || dealing || game.isComplete() || game.isStalled() || game.isExchangePending() || finishingRound) return;
    const idx = selected.findIndex((c) => c.key === card.key);
    if (idx >= 0) selected.splice(idx, 1);
    else if (selected.length < 4) selected.push(card);
    renderHand(); renderStatus();
    if (selected.length) announce(E.analyzeSelection(selected, game.hasOpenTrick() ? game.currentPlay : [], game.ruleset, game.isRevolution()).announcement);
  }

  const blocked = () => !game || dealing || finishingRound || game.isComplete() || game.isStalled() || game.isExchangePending();
  function playSelected() {
    if (blocked() || !selected.length || game.currentPlayerIndex() !== 0 || !game.canPlay(selected)) return;
    const cards = selected.slice();
    selected = [];
    if (isGuest()) { lan.net.send(lan.link, { t: 'play', keys: cards.map((c) => c.key) }); renderTable(); return; }
    applyPlay(0, cards);
  }

  function applyPlay(seat, cards) {
    let result;
    try { result = game.playCurrent(cards); } catch (e) { return; }
    let msg = E.turnMessage(game, seat, result);
    if (result.sanctionedFinish) msg += ' Fin sur un 2 : sanction appliquée au classement.';
    if (result.roundFinished || game.isComplete()) msg += ' La manche est terminée.';
    lanEv = { kind: 'play', seat, result: slim(result) };
    actionStatus = msg; gameStatus = msg; botThinking = false;
    if (game.isStalled()) { gameStatus = actionStatus = E.stalledMessage(game); goto('result'); return; }
    if (result.roundFinished || game.isComplete()) { finishRoundWithLastPlay(seat, result.playedCards, true); return; }
    renderTable(); announce(msg);
    saveStore();
    runBotTurns();
  }

  function passTurn() {
    if (blocked() || game.currentPlayerIndex() !== 0 || !game.canPassCurrent()) return;
    selected = [];
    if (isGuest()) { lan.net.send(lan.link, { t: 'pass' }); renderTable(); return; }
    applyPass(0);
  }

  function applyPass(seat) {
    let result;
    try { result = game.passCurrent(); } catch (e) { return; }
    const msg = E.passTurnMessage(game, seat, result);
    lanEv = { kind: 'pass', seat, result: slim(result) };
    actionStatus = msg; gameStatus = msg; botThinking = false;
    if (game.isStalled()) { gameStatus = actionStatus = E.stalledMessage(game); goto('result'); return; }
    renderTable(); announce(msg);
    saveStore();
    runBotTurns();
  }

  // Boucle des bots : pense (X réfléchit…) puis pose/passe ; le message d'action reste lisible avant le tour suivant.
  function runBotTurns() {
    if (!game || isGuest() || (screen !== 'game' && !lan)) return;
    const g = game;
    if (g.isComplete() || g.isStalled() || g.isExchangePending() || dealing || finishingRound) return;
    if (!g.players[g.currentPlayerIndex()].bot) { botThinking = false; renderTable(); return; }
    const expectedSeat = g.currentPlayerIndex();
    botThinking = true;
    renderTable();
    const localOut = g.players[0].finishPosition > 0;
    const animate = motionOn();
    const thinkDelay = animate ? (localOut ? THINK_LOCAL_OUT_MS : THINK_MS) : 120;
    later(() => {
      if (game !== g || (screen !== 'game' && !lan) || g.isComplete() || finishingRound) return;
      if (g.currentPlayerIndex() !== expectedSeat || g.isExchangePending()) return;
      if (g.isStalled()) { gameStatus = actionStatus = E.stalledMessage(g); goto('result'); return; }
      const actorSeat = g.currentPlayerIndex();
      let result;
      try { result = g.playAutomatedTurn(); } catch (e) { return; }
      const played = result.playedCards ? result.playedCards.slice() : [];
      const roundOver = result.roundFinished || g.isComplete();
      let msg = result.played ? E.turnMessage(g, actorSeat, result) : E.passTurnMessage(g, actorSeat, result);
      lanEv = { kind: result.played ? 'play' : 'pass', seat: actorSeat, result: slim(result) };
      if (result.sanctionedFinish) msg += ' Fin sur un 2 : sanction appliquée au classement.';
      if (roundOver) msg += ' La manche est terminée.';
      actionStatus = msg; gameStatus = msg; botThinking = false;
      if (roundOver) { finishRoundWithLastPlay(actorSeat, played, result.played); return; }
      if (g.isStalled()) { gameStatus = actionStatus = E.stalledMessage(g); goto('result'); return; }
      renderTable(); announce(msg);
      saveStore();
      const readDelay = animate ? (localOut ? READ_LOCAL_OUT_MS : READ_MS) : 200;
      later(() => { if (game === g && (screen === 'game' || lan) && !finishingRound) runBotTurns(); }, readDelay);
    }, thinkDelay);
  }

  function finishRoundWithLastPlay(actorSeat, playedCards, played) {
    finishingRound = true; botThinking = false;
    if (played && playedCards && playedCards.length) {
      lastPlayCards = playedCards.slice();
      lastPlayAuthor = actorSeat >= 0 && actorSeat < game.players.length ? game.players[actorSeat].name : '';
    } else { lastPlayCards = null; lastPlayAuthor = ''; }
    renderTable();
    later(() => {
      lastPlayCards = null; lastPlayAuthor = ''; finishingRound = false;
      ensureRoundRecorded();
      goto('result');
    }, motionOn() ? LAST_PLAY_MS : 350);
  }

  // ---------------------------------------------------------------------------------------------
  // Échange des rangs
  // ---------------------------------------------------------------------------------------------
  function renderExchange() {
    const g = game; if (!g) { goto('home'); return; }
    lanSync('exchange');
    show('ex-received');
    const required = g.exchangeCount(0);
    const donor = g.exchangeDonorSeat(0);
    const donorName = donor >= 0 && donor < g.players.length ? g.players[donor].name : '';
    const received = g.receivedCards(0);
    const donorLabel = required === 2 ? 'Trou du Cul' : 'Vice-trou du Cul';
    $('ex-sub').textContent = 'Manche ' + g.roundNumber + ' · choix des cartes rendues';
    const recvRow = $('ex-received'); recvRow.innerHTML = '';
    if (required > 0) {
      received.forEach((c) => recvRow.appendChild(cardFace(c, 44, 62)));
      $('ex-msg').innerHTML = '';
      $('ex-msg').appendChild(document.createTextNode('Vous avez reçu '));
      const b1 = el('b', null, E.joinCards(received)); $('ex-msg').appendChild(b1);
      $('ex-msg').appendChild(document.createTextNode(' de ' + donorName + ', ' + donorLabel + '. ' + (required === 2 ? 'Choisissez deux cartes à lui rendre.' : 'Choisissez une carte à lui rendre.')));
    } else {
      hide('ex-received');
      $('ex-msg').textContent = received.length && donorName ? 'Cartes reçues de ' + donorName + ' (' + donorLabel + ') : ' + E.joinCards(received) + '.' : 'L’échange est en cours. Attendez les joueurs concernés.';
    }
    const local = g.players[0];
    $('ex-hand-label').textContent = 'VOTRE MAIN  ·  ' + local.hand.length + (local.hand.length === 1 ? ' carte' : ' cartes');
    $('ex-pick').textContent = required > 0 ? 'Sélection : ' + exchangeSel.length + ' / ' + required + (required > 1 ? ' cartes' : ' carte') : '';
    const hand = $('ex-hand'); hand.innerHTML = '';
    const recvKeys = received.map((c) => c.key);
    const selKeys = {}; exchangeSel.forEach((c) => { selKeys[c.key] = true; });
    local.hand.forEach((card) => {
      const isRecv = recvKeys.indexOf(card.key) >= 0;
      const btn = el('button', 'cardbtn' + (selKeys[card.key] ? ' sel' : '') + (isRecv ? ' recv' : ''));
      btn.type = 'button';
      btn.style.width = '48px'; btn.style.height = '68px';
      btn.setAttribute('aria-pressed', selKeys[card.key] ? 'true' : 'false');
      btn.setAttribute('aria-label', card.spokenName() + (isRecv ? ', carte reçue de ' + donorName : ''));
      const face = cardFace(card, 48, 68); face.style.fontSize = 17;
      btn.appendChild(face);
      btn.appendChild(el('span', 'tick', '✓'));
      btn.appendChild(el('span', 'recv-flag', 'REÇUE'));
      btn.addEventListener('click', () => {
        if (required === 0) return;
        const i = exchangeSel.findIndex((c) => c.key === card.key);
        if (i >= 0) exchangeSel.splice(i, 1);
        else if (exchangeSel.length < required) exchangeSel.push(card);
        renderExchange();
      });
      hand.appendChild(btn);
    });
    $('btn-exchange').disabled = !(required > 0 && exchangeSel.length === required);
  }

  function confirmExchange() {
    if (!game) return;
    const required = game.exchangeCount(0);
    if (required === 0 || exchangeSel.length !== required) return;
    try { game.submitExchange(0, exchangeSel.slice()); } catch (e) { return; }
    const keys = exchangeSel.map((c) => c.key);
    exchangeSel = [];
    if (isGuest()) { lan.net.send(lan.link, { t: 'exchange', keys }); $('btn-exchange').disabled = true; return; }
    saveStore();
    if (game.isExchangePending()) renderExchange(); else startAfterExchange();
  }

  function startAfterExchange() {
    selected = []; selectedKeys = []; botThinking = false; finishingRound = false; lastPlayCards = null; lastPlayAuthor = '';
    revFlashSerial = -1; revFlashUntil = 0;
    dealing = true; lanEv = null;
    gameStatus = actionStatus = 'Distribution du paquet…';
    goto('game');
    const g = game;
    later(() => {
      if (game !== g || g.isComplete()) return;
      dealing = false;
      gameStatus = actionStatus = opening(g); lanEv = { kind: 'open' };
      renderTable();
      runBotTurns();
      saveStore();
    }, motionOn() ? DEAL_AFTER_EXCHANGE_MS : 0);
  }

  // ---------------------------------------------------------------------------------------------
  // Fin de manche et cumuls
  // ---------------------------------------------------------------------------------------------
  function roundKey(g) { return [g.ruleset, g.players.length, g.roundNumber, g.players.map((p) => p.name).join('|')].join('#'); }
  function ensureRoundRecorded() {
    if (!game || !game.isComplete()) return;
    const key = roundKey(game);
    if (roundRecordedKey === key) return;
    try { scoreBoard.recordRound(game); } catch (e) { return; }
    roundRecordedKey = key; store.recordedKey = key;
    persistScores();
  }

  function renderResult() {
    const g = game; if (!g) { goto('home'); return; }
    lanSync('result');
    $('btn-replay').textContent = isGuest() ? 'En attente de l’hôte…' : 'Rejouer la manche';
    const n = g.players.length, stalled = g.isStalled();
    if (!stalled) ensureRoundRecorded();
    const record = !stalled && scoreBoard.history.length ? scoreBoard.history[scoreBoard.history.length - 1] : null;
    $('res-kicker').textContent = 'Manche ' + g.roundNumber + (stalled ? ' bloquée' : ' terminée');
    let winnerName = '';
    if (!stalled) for (const p of g.ranking) if (p.finishPosition === 1) winnerName = p.name;
    $('res-title').textContent = stalled ? 'Partie bloquée' : (winnerName ? winnerName + ' remporte la manche' : 'Manche terminée');
    $('res-sub').textContent = stalled ? 'Tous ont passé sur un pli libre. Aucun vainqueur n’est déclaré ; les places acquises restent affichées.' : E.roleLabel(1, n) + ' de la table';
    $('res-note').textContent = stalled ? '' : 'Les cartes échangées à la manche suivante suivent l’ordre de sortie.';
    const rows = $('res-rows'); rows.innerHTML = '';
    const ranked = g.ranking.slice().sort((a, b) => a.finishPosition - b.finishPosition);
    ranked.forEach((p) => {
      const place = p.finishPosition;
      const seat = g.players.indexOf(p);
      const delta = record && seat >= 0 && seat < record.deltas.length ? record.deltas[seat] : 0;
      const total = scoreBoard.totalFor(p.name);
      const rounds = scoreBoard.roundsPlayedBy(p.name);
      const row = el('div', 'res-row' + (place === 1 ? ' first' : ''));
      row.appendChild(el('div', 'res-pos', String(place).padStart(2, '0')));
      const who = el('div', 'res-who');
      who.appendChild(el('div', 'res-name', p.name));
      who.appendChild(el('div', 'res-role', E.roleLabel(place, n).toUpperCase()));
      row.appendChild(who);
      const sc = el('div', 'res-score');
      sc.appendChild(el('div', 'res-delta', E.signed(delta)));
      sc.appendChild(el('div', 'res-total', 'total ' + E.signed(total) + ' sur ' + rounds + (rounds > 1 ? ' manches' : ' manche')));
      row.appendChild(sc);
      row.setAttribute('aria-label', 'Place ' + place + ' : ' + p.name + ', ' + E.roleLabel(place, n) + ', ' + E.signed(delta) + ' point' + (Math.abs(delta) > 1 ? 's' : '') + ', total ' + E.signed(total) + ' sur ' + rounds + (rounds > 1 ? ' manches' : ' manche'));
      rows.appendChild(row);
    });
    if (stalled) $('res-legend').classList.add('hidden'); else $('res-legend').classList.remove('hidden');
    $('btn-replay').disabled = stalled || isGuest();
    $('btn-replay').setAttribute('aria-disabled', String(stalled));
  }

  function replayLocal() {
    if (!game || !game.isComplete() || isGuest()) return;
    clearTimers();
    selected = []; exchangeSel = [];
    try { game.startNextRound(); } catch (e) { return; }
    roundRecordedKey = null; store.recordedKey = null;
    dealing = false; botThinking = false; finishingRound = false; lastPlayCards = null; lastPlayAuthor = '';
    revFlashSerial = -1; revFlashUntil = 0;
    saveStore();
    if (game.isExchangePending()) { goto('exchange'); }
    else startAfterExchange();
  }

  function renderRanking() {
    const rounds = scoreBoard.roundsRecorded();
    $('rank-kicker').textContent = rounds === 0 ? 'Aucune manche enregistrée' : 'Après la manche ' + rounds;
    $('rank-sub').textContent = rounds === 0 ? 'Aucune manche enregistrée pour l’instant.' : 'Cumul sur ' + rounds + (rounds > 1 ? ' manches jouées' : ' manche jouée') + ' sur cet appareil.';
    // Table des joueurs : ceux du classement local + ceux de la partie en cours (noms des sièges).
    const names = scoreBoard.names.slice();
    const standings = names.map((name) => {
      const i = names.indexOf(name);
      let lastDelta = 0, lastPlace = 0;
      for (let h = scoreBoard.history.length - 1; h >= 0; h--) {
        const rec = scoreBoard.history[h]; const k = rec.names.indexOf(name);
        if (k >= 0) { lastDelta = rec.deltas[k]; lastPlace = rec.places[k]; break; }
      }
      return { name, total: scoreBoard.totals[i], rounds: scoreBoard.roundsPlayed[i], lastDelta, lastPlace };
    }).sort((a, b) => b.total - a.total || b.rounds - a.rounds || a.name.localeCompare(b.name));
    const rows = $('rank-rows'); rows.innerHTML = '';
    if (!standings.length) rows.appendChild(el('div', 'note', 'Jouez une première manche pour voir apparaître le cumul local.'));
    standings.forEach((s, i) => {
      const first = i === 0 && rounds > 0;
      const row = el('div', 'rank-row' + (first ? ' first' : ''));
      row.appendChild(el('div', 'rank-pos', String(i + 1).padStart(2, '0')));
      const who = el('div', 'res-who');
      const nl = el('div', 'res-name', s.name);
      if (s.rounds > 0) nl.appendChild(el('span', 'pill', E.signed(s.lastDelta)));
      who.appendChild(nl);
      const roleText = s.lastPlace > 0 ? E.roleLabel(s.lastPlace, scoreBoard.playersAtTable || 4).toUpperCase() : 'Aucune manche';
      who.appendChild(el('div', 'res-role', roleText + (s.rounds > 0 ? '  ·  ' + s.rounds + (s.rounds > 1 ? ' manches' : ' manche') : '')));
      row.appendChild(who);
      const pts = el('div', 'rank-pts', E.signed(s.total)); pts.appendChild(el('small', null, 'PTS'));
      row.appendChild(pts);
      rows.appendChild(row);
    });
    $('btn-reset-scores').classList.toggle('hidden', !scoreBoard.hasRecordedTotals());
  }

  function resetTotals() {
    scoreBoard.resetTotals(); scoreBoard.playersAtTable = 0;
    roundRecordedKey = null; store.recordedKey = null;
    persistScores();
    if (screen === 'ranking') renderRanking();
    if (screen === 'settings') renderSettings();
  }

  // ---------------------------------------------------------------------------------------------
  // Règles et réglages
  // ---------------------------------------------------------------------------------------------
  const RULES_JOKER = [
    '4 à 6 joueurs. En solo, les sièges adverses sont des bots. Le dernier siège donne. Le premier pli est ouvert par le Trou du Cul de la manche précédente, ou à défaut par le détenteur de la Dame de Cœur.',
    '56 cartes : paquet standard plus exactement quatre jokers stables. Distribution horaire ; les cartes restantes vont aux premiers sièges.',
    'Ordre normal : 3…10, Valet, Dame, Roi, As, 2. En révolution, ordre inverse : 2, As, Roi, Dame, Valet, 10…3.',
    'Combinaisons : solo, paire, brelan ou carré de même rang effectif. Pour battre : même taille et rang égal ou supérieur selon l’ordre actif.',
    'Un 2 ferme le pli en ordre normal ; en révolution, c’est le 3. Un carré posé en un coup par un seul joueur ferme le pli et inverse l’ordre ; un carré suivant rebascule. Le nouveau paquet repart en ordre normal.',
    'Un carré complété progressivement (cartes posées une à une ou par paires) ferme aussi immédiatement le pli, sans déclencher de révolution. Le dernier joueur à compléter le carré ouvre le pli suivant. Un joker seul ne peut pas compléter un carré ; utilisé dans une paire avec une carte naturelle du même rang, il compte pour le carré et ferme le pli.',
    'Un joker ne se joue pas seul : il copie le rang d’au moins une carte naturelle dans le coup. Plusieurs jokers peuvent compléter une combinaison et suivre les effets du rang copié.',
    'Fin de manche : la manche s’arrête dès qu’il ne reste qu’un seul joueur avec des cartes en main. Ce dernier ne pose pas ses cartes restantes et n’est pas sanctionné pour ses 2 en main. Un joueur qui finit sur un 2 seul, une paire, un brelan ou un carré de 2 (y compris avec un joker copiant le 2) est sanctionné : les finisseurs sur 2 prennent les places du bas dans l’ordre inverse de leur sortie sur 2 (le dernier = Trou du Cul, le précédent = Vice-trou du Cul, etc.). Les autres joueurs, sortis normalement ou dernier restant, remplissent les places restantes dans leur ordre de sortie ; un sorti normal après un finisseur sur 2 passe devant lui.',
    'Exemples à quatre joueurs : B et C sortis normalement, puis A finit sur un 2 et D reste seul → B #1, C #2, D #3 Vice-trou du Cul, A #4 Trou du Cul. Si A puis B finissent sur 2, B est #4 Trou du Cul et A #3 Vice-trou du Cul, les autres places suivant l’ordre de sortie. Si A, B puis C finissent sur 2, C #4, B #3, A #2 et le dernier restant #1.',
    'Si aucun coup n’est légal, passer est permis sans piocher, même sur un pli libre. Si tout le monde passe sur un pli libre, la table reste bloquée : aucun vainqueur ni résultat n’est déclaré.',
    'Dès la manche 2, le Trou-du-cul donne ses deux meilleures cartes au Président, qui lui en rend deux ; le Vice-trou donne sa meilleure au Vice-président, qui lui en rend une. À rang égal : pique > cœur > carreau > trèfle.',
    'Pour le tri d’échange, un joker non attribué est considéré au-dessus du 2 ; les jokers sont départagés par pique > cœur > carreau > trèfle.',
    'Barème : Président +2, Vice-président +1, Citoyen 0, Vice-trou du Cul −1, Trou du Cul −2 (Citoyen / Citoyenne à 5 et 6 joueurs).'
  ];
  const RULES_CLASSIC = [
    '4 à 6 joueurs. En solo, les sièges adverses sont des bots. Le dernier siège donne ; le premier, à sa gauche, entame.',
    '52 cartes sans joker, distribuées en sens horaire. Les cartes restantes vont aux premiers sièges dans cet ordre. Ordre : 2, As, Roi, Dame, Valet, 10…3.',
    'Combinaisons : solo, paire, brelan ou carré de même rang. Pas de suite ni de révolution.',
    'Pour battre : même nombre de cartes et rang strictement supérieur. L’égalité est interdite ; finir avec un 2 est permis.',
    'Passer est permis sur un pli ouvert, même si vous pouvez jouer. Après la fermeture du pli, le joueur peut rejouer.',
    'Le pli ferme quand tous les autres joueurs encore en jeu ont passé depuis la dernière combinaison. Son dernier joueur actif entame ensuite.',
    'La manche s’arrête quand tous sauf le dernier sont sortis. Le classement suit l’ordre de sortie : Président, places neutres, Trou du cul.',
    'Dès la manche 2, le Trou-du-cul donne ses deux meilleures cartes au Président, qui lui en rend deux de son choix. Le Vice-trou donne sa meilleure carte au Vice-président, qui lui en rend une. À rang égal : pique > cœur > carreau > trèfle.',
    'Rejouer lance une nouvelle manche avec un nouveau paquet. L’échange reprend après la remise privée des cartes choisies.',
    'Barème local : Président +2, Vice-président +1, Citoyen 0, Vice-trou du Cul −1, Trou du Cul −2 (Citoyen / Citoyenne à 5 et 6 joueurs).'
  ];
  function renderRules() {
    const fill = (id, lines) => { const box = $(id); box.innerHTML = ''; lines.forEach((l) => box.appendChild(el('div', 'rule', '•  ' + l))); };
    fill('rules-joker', RULES_JOKER); fill('rules-classic', RULES_CLASSIC);
  }

  function renderSettings() {
    if (!game) return;
    const rs = game.ruleset === 'JOKER_REVOLUTION' ? 'Joker & Révolution' : 'Classic';
    $('settings-info').textContent = rs + ' · ' + game.players.length + ' joueurs · Bots ' + E.LEVEL_LABELS[game.botDifficulty] + ' · Manche ' + game.roundNumber;
    $('motion-on').setAttribute('aria-pressed', String(!store.reduceMotion));
    $('motion-reduced').setAttribute('aria-pressed', String(!!store.reduceMotion));
    const rounds = scoreBoard.roundsRecorded();
    $('settings-scores').textContent = rounds === 0 ? 'Aucune manche enregistrée pour l’instant.' : 'Cumul local sur ' + rounds + (rounds > 1 ? ' manches enregistrées' : ' manche enregistrée') + ' sur cet appareil (tous joueurs et toutes parties confondus).';
    $('btn-reset-scores-game').classList.toggle('hidden', !scoreBoard.hasRecordedTotals());
  }

  // ---------------------------------------------------------------------------------------------
  // Confirmation
  // ---------------------------------------------------------------------------------------------
  let confirmCb = null;
  function askConfirm(title, text, okLabel, cb, solo) {
    $('confirm-title').textContent = title; $('confirm-text').textContent = text; $('confirm-ok').textContent = okLabel;
    confirmCb = cb; $('confirm-cancel').classList.toggle('hidden', !!solo); show('confirm'); (solo ? $('confirm-ok') : $('confirm-cancel')).focus();
  }
  function closeConfirm() { hide('confirm'); confirmCb = null; }

  // ---------------------------------------------------------------------------------------------
  // Multijoueur Wi-Fi : l'hôte fait autorité ; l'invité (siège 1) reçoit une vue où il est le siège 0.
  // ---------------------------------------------------------------------------------------------
  const isGuest = () => !!lan && lan.role === 'guest';
  const slim = (r) => Object.assign({}, r, { playedCards: (r.playedCards || []).map((c) => c.key) });
  const opening = (g) => (lan && g.currentPlayerIndex() !== 0 ? g.players[g.currentPlayerIndex()].name + ' entame. Le tour suit le sens horaire.' : E.openingMessage(g));
  const lanText = (t) => { $('lan-status').textContent = t; };

  function viewFor(me) {
    const s = E.serializeGame(game), n = s.players.length;
    const rot = (i) => (i < 0 ? i : (i - me + n) % n);
    const turn = (a) => (a ? a.map((_, i) => a[(i + me) % n]) : a);
    const keyed = (o, f) => { const out = {}; Object.keys(o).forEach((k) => { out[rot(Number(k))] = f(o[k], Number(k)); }); return out; };
    const dummy = game.players.reduce((k, p) => k || (p.hand[0] && p.hand[0].key), null) || (s.currentPlay[0]);
    s.players = turn(s.players.map((p, i) => (i === me ? p : Object.assign({}, p, { hand: p.hand.map(() => dummy) }))));
    s.ranking = s.ranking.map(rot); s.penalized = s.penalized.map(rot); s.passed = s.passed.map(rot); s.pending = s.pending.map(rot);
    s.trickPlays = s.trickPlays.map((t) => ({ seat: rot(t.seat), cards: t.cards }));
    ['trickOwner', 'currentPlayer', 'revolutionSeat', 'squareChanceTurnSeat'].forEach((k) => { s[k] = rot(s[k]); });
    s.previousPlaces = turn(s.previousPlaces);
    s.received = keyed(s.received, (v, k) => (k === me ? v : []));
    s.choices = keyed(s.choices, () => []);
    return s;
  }

  function lanSync(view) {
    if (!lan || lan.role !== 'host' || !lan.started || !game) return;
    const n = game.players.length;
    lan.guests.forEach((q) => lan.net.send(q.link, { t: 'state', view, s: viewFor(q.seat), dealing, finishingRound, botThinking, status: gameStatus,
      ev: lanEv && Object.assign({}, lanEv, { seat: (lanEv.seat - q.seat + n) % n }),
      last: lastPlayCards && { keys: lastPlayCards.map((c) => c.key), author: lastPlayAuthor } }));
  }

  function cardsFromKeys(seat, keys) {
    const hand = game.players[seat].hand;
    return (keys || []).map((k) => hand.find((c) => c.key === k)).filter(Boolean);
  }

  function onGuestState(m) {
    const g = E.deserializeGame(m.s); if (!g) return;
    const first = !game;
    game = g;
    if (first) { roundRecordedKey = null; store.recordedKey = null; }
    dealing = m.dealing; finishingRound = m.finishingRound;
    botThinking = m.botThinking || g.currentPlayerIndex() !== 0;
    if (g.currentPlayerIndex() === 0 && !m.botThinking) botThinking = false;
    selected = g.currentPlayerIndex() === 0 ? cardsFromKeys(0, selected.map((c) => c.key)) : [];
    exchangeSel = cardsFromKeys(0, exchangeSel.map((c) => c.key));
    // Les cartes du dernier coup sont relues sur un jeu complet (les clés suffisent).
    const full = (keys) => { const d = E.serializeGame(g); d.currentPlay = keys; d.fourOrNothingRank = 0; d.squareChanceRank = 0; return E.deserializeGame(d).currentPlay; };
    lastPlayCards = m.last ? full(m.last.keys) : null; lastPlayAuthor = m.last ? m.last.author : '';
    let msg = m.status;
    const ev = m.ev;
    if (ev && ev.kind === 'open') msg = opening(g);
    else if (ev && g.isStalled()) msg = E.stalledMessage(g);
    else if (ev && ev.result) {
      const r = Object.assign({}, ev.result, { playedCards: full(ev.result.playedCards) });
      msg = ev.kind === 'play' ? E.turnMessage(g, ev.seat, r) : E.passTurnMessage(g, ev.seat, r);
      if (r.sanctionedFinish) msg += ' Fin sur un 2 : sanction appliquée au classement.';
      if (r.roundFinished || g.isComplete()) msg += ' La manche est terminée.';
    }
    gameStatus = actionStatus = msg;
    if (screen === m.view) { if (screen === 'game') renderTable(); else if (screen === 'exchange') renderExchange(); else renderResult(); }
    else goto(m.view);
  }

  function lobby() {
    const names = lan.guests.filter((q) => q.name).map((q) => q.name);
    if (!names.length) { hide('lan-start'); lanText('En attente des joueurs…'); return; }
    lanText(names.join(', ') + (names.length > 1 ? ' ont' : ' a') + ' rejoint le salon (' + (names.length + 1) + '/6). Choisissez « Lancer la partie ».');
    show('lan-start');
  }

  function onLanMessage(msg, link) {
    if (!lan || !msg) return;
    if (isGuest()) {
      if (msg.t === 'state') onGuestState(msg);
      else if (msg.t === 'welcome') { clearInvite(); lanText('Connecté. En attente du lancement par l’hôte…'); }
      else if (msg.t === 'refused') { leaveLan(); askConfirm('Salon fermé', 'La partie a commencé ou le salon est complet.', 'Compris', () => {}, true); }
      return;
    }
    const q = lan.guests.find((x) => x.link === link) || (lan.net === window.PRNet ? lan.guests[0] : null);
    if (!q) return;
    if (msg.t === 'hello') {
      const taken = [store.pseudo].concat(lan.guests.filter((x) => x !== q).map((x) => x.name));
      const base = E.cleanPseudo(String(msg.name || '')) || 'Invité';
      let name = base;
      for (let i = 2; taken.indexOf(name) >= 0; i++) name = base.slice(0, 14) + ' ' + i;
      q.name = name;
      lan.net.send(link, { t: 'welcome', name });
      if (!lan.started) lobby();
      return;
    }
    if (!lan.started || !game) return;
    const seat = q.seat;
    if (msg.t === 'exchange') {
      const need = game.exchangeCount(seat), cards = cardsFromKeys(seat, msg.keys);
      if (!need || cards.length !== need) return;
      try { game.submitExchange(seat, cards); } catch (e) { return; }
      if (game.isExchangePending()) renderExchange(); else startAfterExchange();
      return;
    }
    if (blocked() || game.currentPlayerIndex() !== seat) return;
    if (msg.t === 'pass' && game.canPassCurrent()) applyPass(seat);
    else if (msg.t === 'play') {
      const cards = cardsFromKeys(seat, msg.keys);
      if (cards.length && cards.length === msg.keys.length && game.canPlay(cards)) applyPlay(seat, cards);
    }
  }

  function startLanGame() {
    if (!lan || lan.started) return;
    const humans = lan.guests.filter((q) => q.name);
    if (!humans.length) return;
    clearTimers(); selected = []; exchangeSel = []; lastPlayCards = null; finishingRound = false; botThinking = false;
    const count = Math.max(Number(store.count), humans.length + 1);
    const base = new E.GameEngine(store.pseudo, count, store.ruleset, store.level);
    const specs = base.players.map((p) => ({ name: p.name, bot: p.bot }));
    humans.forEach((q, i) => { q.seat = i + 1; specs[q.seat] = { name: q.name, bot: false }; });
    lan.guests.filter((q) => !q.name).forEach((q) => lan.net.close(q.link));
    lan.guests = humans;
    specs.forEach((p, i) => { if (p.bot && specs.some((o) => !o.bot && o.name === p.name)) p.name = 'Bot ' + i; });
    game = E.GameEngine.forTable(specs, store.ruleset, store.level);
    roundRecordedKey = null; store.recordedKey = null; revFlashUntil = 0; revFlashSerial = -1;
    lan.started = true;
    startAfterExchange();
  }

  function onLanOpen(link) {
    if (!lan) return;
    clearTimeout(lan.timeout);
    link.onClose = onLanClose;
    keepAwake();
    if (isGuest()) { lan.link = link; game = null; lan.net.send(link, { t: 'hello', name: store.pseudo }); hide('lan-exchange-codes'); hide('lan-join'); lanText('Connexion au salon…'); return; }
    if (lan.started || lan.guests.length >= 5) { lan.net.send(link, { t: 'refused' }); return; }
    lan.guests.push({ link, name: '', seat: 0 });
    if (lan.net === window.PRNet) hide('lan-exchange-codes');
    lobby();
  }

  function onLanClose(link) {
    if (!lan) return;
    if (isGuest()) { leaveLan(); askConfirm('Connexion perdue', 'La connexion avec l’hôte est coupée.', 'Compris', () => {}); return; }
    const q = lan.guests.find((x) => x.link === link);
    if (!q) return;
    lan.guests.splice(lan.guests.indexOf(q), 1);
    if (!lan.started) { lobby(); return; }
    // Hôte en cours de partie : un bot prend la place, rien ne reste figé.
    game.players[q.seat].bot = true;
    const need = game.exchangeCount(q.seat);
    if (need) game.submitExchange(q.seat, game.botExchangeChoice(q.seat, need));
    askConfirm(q.name + ' s’est déconnecté', 'Un bot prend sa place. La partie continue.', 'Continuer', () => {});
    if (screen === 'exchange') { if (game.isExchangePending()) renderExchange(); else startAfterExchange(); }
    else if (screen === 'result') renderResult();
    else runBotTurns();
  }

  // --- Salon en ligne : lien et QR code ---
  const INVITE_KEY = 'president-royal-invite-v1';
  function saveInvite(code) { try { localStorage.setItem(INVITE_KEY, code); } catch (e) { /* stockage indisponible */ } }
  function clearInvite() { try { localStorage.removeItem(INVITE_KEY); } catch (e) { /* stockage indisponible */ } }
  // Lien ?salon=CODE : le code est mémorisé pour survivre à un rechargement tant que l'invité n'a pas rejoint.
  function pendingInvite() {
    const raw = new URLSearchParams(location.search).get('salon');
    if (raw !== null) {
      const code = raw.trim().toUpperCase();
      if (/^[A-Z0-9]{8}$/.test(code)) { saveInvite(code); history.replaceState(null, '', location.pathname); return code; }
      history.replaceState(null, '', location.pathname);
      return '!invalide';
    }
    try { const kept = localStorage.getItem(INVITE_KEY); if (kept && /^[A-Z0-9]{8}$/.test(kept)) return kept; } catch (e) { /* stockage indisponible */ }
    return null;
  }
  function openInvite(code) {
    if (code === '!invalide') {
      openLan(); lanText('Lien d’invitation invalide. Demandez un nouveau lien à l’hôte.');
      return;
    }
    showJoin(code);
  }
  async function hostOnline() {
    lan = { role: 'host', net: window.PROnline, link: null, started: false, guests: [] };
    const session = lan;
    clearInvite();
    hide('lan-choice'); lanText('Création du salon…');
    window.PROnline.onError = (e, text) => { if (lan === session && lan.net === window.PROnline) lanText(text); };
    try {
      const code = await window.PROnline.host(onLanOpen, onLanMessage);
      if (lan !== session) return;
      const url = location.origin + location.pathname + '?salon=' + code;
      const qr = window.qrcode(0, 'M'); qr.addData(url); qr.make();
      $('lan-qr').innerHTML = qr.createSvgTag({ cellSize: 4, margin: 16, scalable: true });
      $('lan-url').value = url; show('lan-invite'); lobby();
    } catch (e) { if (lan === session) { lanText(e.message); show('lan-choice'); hide('lan-invite'); } }
  }

  function showJoin(code) {
    openLan(); hide('lan-choice'); show('lan-join');
    saveInvite(code);
    $('lan-name').value = store.pseudo;
    lanText('Vous êtes invité à un salon. Choisissez votre pseudo.');
    $('lan-join-ok').onclick = async () => {
      store.pseudo = E.cleanPseudo($('lan-name').value) || store.pseudo;
      $('pseudo').value = store.pseudo; saveStore();
      lan = { role: 'guest', net: window.PROnline, link: null, started: false, guests: [] };
      const session = lan;
      window.PROnline.onError = (e, text) => { if (lan === session && lan.net === window.PROnline) lanText(text); };
      lanText('Connexion au salon…');
      $('lan-join-ok').disabled = true;
      try { await window.PROnline.join(code, onLanOpen, onLanMessage); }
      catch (e) { if (lan === session) lanText(e.message); }
      finally { $('lan-join-ok').disabled = false; }
    };
  }

  function keepAwake() {
    if (navigator.wakeLock) navigator.wakeLock.request('screen').catch(() => {});
  }

  function leaveLan() {
    const old = lan; lan = null; lanEv = null;
    if (old) { clearTimeout(old.timeout); old.guests.forEach((q) => old.net.close(q.link)); old.net.close(old.link); if (old.net === window.PROnline) window.PROnline.destroy(); }
    clearInvite();
    clearTimers(); game = null; selected = []; exchangeSel = []; dealing = false; finishingRound = false; botThinking = false; lastPlayCards = null;
    goto('home');
  }

  function openLan() {
    lanText('Salon en ligne jusqu’à 6 joueurs, ou Wi-Fi sans Internet à 2 joueurs.');
    show('lan-choice'); hide('lan-invite'); hide('lan-join'); hide('lan-exchange-codes'); hide('lan-start'); hide('lan-mine');
    $('lan-in').value = ''; $('lan-out').value = '';
    goto('lan');
  }

  async function chooseRole(role) {
    lan = { role, net: window.PRNet, link: null, started: false, guests: [] };
    const session = lan;
    hide('lan-choice'); show('lan-exchange-codes');
    $('lan-in-label').textContent = role === 'host' ? 'Collez ici la réponse de l’invité' : 'Collez ici l’invitation de l’hôte';
    lanText('Wi-Fi sans Internet : les deux téléphones doivent être sur le même Wi-Fi.');
    if (role === 'guest') return;
    lanText('Wi-Fi sans Internet : préparation de l’invitation…');
    try {
      const r = await window.PRNet.hostOffer(onLanOpen, onLanMessage, $('lan-stun').checked);
      if (lan !== session) { window.PRNet.close(r.link); return; }
      lan.link = r.link; $('lan-out').value = r.code; show('lan-mine');
      lanText('1. Envoyez ce code à l’invité. 2. Collez sa réponse, puis Valider.');
    } catch (e) { lanText(e.message); }
  }

  async function submitCode() {
    const code = ($('lan-in').value.match(/PR[01]:[A-Za-z0-9+/=\s]+/) || [''])[0];
    if (!lan) return;
    if (!code) { lanText('Aucun code trouvé. Copiez tout le message, il commence par PR.'); return; }
    const session = lan;
    const arm = () => { clearTimeout(session.timeout); session.timeout = setTimeout(() => { if (lan === session) lanText('Pas de connexion. Vérifiez le même Wi-Fi (pas de réseau invité ni VPN), puis Retour et recommencez.'); }, 25000); };
    try {
      if (lan.role === 'host') { await window.PRNet.hostAccept(lan.link, code); lanText('Connexion en cours…'); arm(); return; }
      const r = await window.PRNet.guestJoin(code, onLanOpen, onLanMessage, $('lan-stun').checked);
      if (lan !== session) { window.PRNet.close(r.link); return; }
      lan.link = r.link; $('lan-out').value = r.code; show('lan-mine');
      lanText('Renvoyez ce code à l’hôte et gardez cette page ouverte.');
    } catch (e) { lanText('Code incomplet ou incorrect. Recopiez le code en entier, puis Valider.'); }
  }

  function bindLan() {
    $('btn-lan').addEventListener('click', openLan);
    $('lan-back').addEventListener('click', leaveLan);
    $('lan-host').addEventListener('click', () => chooseRole('host'));
    $('lan-guest').addEventListener('click', () => chooseRole('guest'));
    $('lan-ok').addEventListener('click', submitCode);
    $('lan-start').addEventListener('click', startLanGame);
    $('lan-online').addEventListener('click', hostOnline);
    $('lan-send').addEventListener('click', () => {
      const url = $('lan-url').value;
      if (navigator.share) navigator.share({ title: 'Président Royal', url }).catch(() => {});
      else { $('lan-url').select(); document.execCommand('copy'); lanText('Lien copié.'); }
    });
    $('lan-copy').addEventListener('click', () => { const t = $('lan-out'); t.select(); (navigator.clipboard ? navigator.clipboard.writeText(t.value) : Promise.reject()).then(() => lanText('Code copié.'), () => lanText('Sélectionnez le code et copiez-le à la main.')); });
    $('lan-share').addEventListener('click', () => { if (navigator.share) navigator.share({ text: $('lan-out').value }).catch(() => {}); else $('lan-copy').click(); });
    document.addEventListener('visibilitychange', () => { if (lan && document.visibilityState === 'visible') keepAwake(); });
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  }

  // ---------------------------------------------------------------------------------------------
  // Écouteurs
  // ---------------------------------------------------------------------------------------------
  function bind() {
    $('pseudo').addEventListener('input', onPseudoInput);
    $('pseudo').addEventListener('change', () => { if (!E.cleanPseudo($('pseudo').value)) $('pseudo').value = 'Joueur'; onPseudoInput(); });
    document.querySelectorAll('#screen-home [data-ruleset]').forEach((b) => b.addEventListener('click', () => { store.ruleset = b.dataset.ruleset; saveStore(); renderHome(); }));
    document.querySelectorAll('#screen-home [data-level]').forEach((b) => b.addEventListener('click', () => { store.level = b.dataset.level; saveStore(); renderHome(); }));
    document.querySelectorAll('#screen-home [data-count]').forEach((b) => b.addEventListener('click', () => { store.count = Number(b.dataset.count); saveStore(); renderHome(); }));
    $('btn-play').addEventListener('click', startNewGame);
    $('btn-resume').addEventListener('click', resumePendingGame);
    $('btn-new-game').addEventListener('click', () => askConfirm('Nouvelle partie', 'La partie en cours sera abandonnée. Le cumul local des manches est conservé.', 'Nouvelle partie', () => { store.pending = null; game = null; startNewGame(); }));
    $('btn-rules').addEventListener('click', () => { renderRules(); goto('rules'); });
    $('btn-ranking').addEventListener('click', () => goto('ranking'));
    document.querySelectorAll('[data-back]').forEach((b) => b.addEventListener('click', () => goto(b.dataset.back)));
    $('btn-reset-scores').addEventListener('click', () => askConfirm('Remettre le cumul à zéro', 'Les totaux cumulés et l’historique des ' + scoreBoard.roundsRecorded() + (scoreBoard.roundsRecorded() > 1 ? ' manches' : ' manche') + ' enregistrées sur cet appareil seront effacés. Le nombre de joueurs préféré est conservé ; une partie en cours n’est pas touchée.', 'Remettre à zéro', resetTotals));
    $('btn-reset-scores-game').addEventListener('click', () => askConfirm('Remettre le cumul à zéro', 'Les totaux cumulés et l’historique des ' + scoreBoard.roundsRecorded() + (scoreBoard.roundsRecorded() > 1 ? ' manches' : ' manche') + ' enregistrées sur cet appareil seront effacés. Le nombre de joueurs préféré est conservé ; une partie en cours n’est pas touchée.', 'Remettre à zéro', resetTotals));
    $('btn-play-cards').addEventListener('click', playSelected);
    $('btn-pass').addEventListener('click', passTurn);
    $('btn-exchange').addEventListener('click', confirmExchange);
    $('btn-replay').addEventListener('click', replayLocal);
    $('btn-home').addEventListener('click', () => { if (lan) { leaveLan(); return; } if (game && !game.isComplete() && !game.isStalled()) saveStore(); goto('home'); });
    $('btn-menu').addEventListener('click', () => goto('settings'));
    $('btn-settings-close').addEventListener('click', () => goto('game'));
    $('btn-exit').addEventListener('click', () => lan ? askConfirm('Quitter la partie en réseau', 'La connexion sera coupée.', 'Quitter', leaveLan) : askConfirm('Quitter la table', 'La partie en cours est sauvegardée sur cet appareil : vous pourrez la reprendre depuis l’accueil.', 'Quitter la table', () => { if (game && !game.isComplete() && !game.isStalled()) saveStore(); goto('home'); }));
    $('btn-abandon').addEventListener('click', () => askConfirm('Abandonner la partie', 'La partie en cours sera abandonnée. Le cumul local des manches est conservé.', 'Abandonner', () => { store.pending = null; game = null; clearTimers(); saveStore(); goto('home'); }));
    $('motion-on').addEventListener('click', () => { store.reduceMotion = false; saveStore(); document.body.classList.remove('reduce-motion'); renderSettings(); if (revFlashUntil && Date.now() < revFlashUntil) startRevFlash(revFlashText); });
    $('motion-reduced').addEventListener('click', () => { store.reduceMotion = true; saveStore(); document.body.classList.add('reduce-motion'); renderSettings(); if (revFlashUntil && Date.now() < revFlashUntil) startRevFlash(revFlashText); });
    $('confirm-cancel').addEventListener('click', closeConfirm);
    $('confirm-ok').addEventListener('click', () => { const cb = confirmCb; closeConfirm(); if (cb) cb(); });
    window.addEventListener('resize', () => { if (screen === 'game') renderTable(); });
    window.addEventListener('orientationchange', () => setTimeout(() => { if (screen === 'game') renderTable(); }, 250));
    if (motionQuery && motionQuery.addEventListener) motionQuery.addEventListener('change', (e) => { systemReduced = !!e.matches; document.body.classList.toggle('reduce-motion', !motionOn()); if (screen === 'game') renderTable(); });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden' && game && screen !== 'home') saveStore();
    });
    window.addEventListener('pagehide', () => { if (game) saveStore(); });
    // Double-tap zoom iOS : autorisé par viewport user-scalable=no ; prévenir le zoom par geste sur la table.
    document.addEventListener('gesturestart', (e) => { if (e.cancelable) e.preventDefault(); }, { passive: false });
  }

  function init() {
    loadStore();
    if (scoreBoard.history.length) scoreBoard.playersAtTable = scoreBoard.history[scoreBoard.history.length - 1].players;
    document.body.classList.toggle('reduce-motion', !motionOn());
    buildStar();
    bind();
    bindLan();
    renderRules();
    const invite = pendingInvite();
    if (invite) { goto('lan'); openInvite(invite); return; }
    goto('home');
  }

  function buildStar() {
    // Étoile à 8 branches du filigrane de la table (tracé simple, identique sur tous les écrans).
    const svg = $('star');
    const NS = 'http://www.w3.org/2000/svg';
    const mk = (pts) => { const p = document.createElementNS(NS, 'path'); p.setAttribute('d', pts); p.setAttribute('fill', 'none'); p.setAttribute('stroke', '#D9B56B'); p.setAttribute('stroke-width', '0.9'); svg.appendChild(p); };
    let outer = '', inner = '';
    for (let i = 0; i < 8; i++) {
      const a = i * Math.PI / 4 - Math.PI / 2;
      outer += (i === 0 ? 'M' : 'L') + (Math.cos(a) * 46).toFixed(2) + ' ' + (Math.sin(a) * 46).toFixed(2) + ' ';
      const b = a + Math.PI / 8;
      inner += (i === 0 ? 'M' : 'L') + (Math.cos(b) * 22).toFixed(2) + ' ' + (Math.sin(b) * 22).toFixed(2) + ' ';
    }
    mk(outer + 'Z'); mk(inner + 'Z');
    for (let i = 0; i < 8; i++) {
      const a = i * Math.PI / 4 - Math.PI / 2, b = a + Math.PI / 8;
      mk('M' + (Math.cos(a) * 46).toFixed(2) + ' ' + (Math.sin(a) * 46).toFixed(2) + ' L' + (Math.cos(b) * 22).toFixed(2) + ' ' + (Math.sin(b) * 22).toFixed(2));
    }
    const c = document.createElementNS(NS, 'circle'); c.setAttribute('cx', '0'); c.setAttribute('cy', '0'); c.setAttribute('r', '46'); c.setAttribute('fill', 'none'); c.setAttribute('stroke', '#D9B56B'); c.setAttribute('stroke-width', '0.9'); svg.appendChild(c);
  }

  // Point d'entrée et API de test (utilisée par les tests Playwright pour préparer un état sans tricher sur les règles).
  window.PRApp = {
    init,
    getGame: () => game,
    getScreen: () => screen,
    getStore: () => store,
    startNewGame, resumePendingGame, goto, playSelected, passTurn, renderTable
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
