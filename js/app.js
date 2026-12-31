/* Président Royal — logique d'interface web 2.8.0 (code 26), mobile-first Safari iOS.
 * Aucune dépendance externe. Toute la sauvegarde reste dans localStorage (aucun réseau).
 * Apports du code 26 : fenêtre hors tour de 1,25 s (anneau + badge décomptant, pose hors tour joueur
 * local et bots), fermeture du pli par le Président finisseur en Joker & Révolution, couronne
 * « PRÉSIDENT COURONNÉ » (Classic et Joker), jingles et musique baroque synthétisés (js/audio.js). */
(function () {
  'use strict';
  const E = window.PREngine;
  const $ = (id) => document.getElementById(id);
  const STORE_KEY = 'president-royal-web-v1';
  const APP_VERSION = '2.8.0';
  const DEAL_MS = 650, DEAL_AFTER_EXCHANGE_MS = 420, THINK_MS = 620, THINK_LOCAL_OUT_MS = 340, READ_MS = 760, READ_LOCAL_OUT_MS = 260, LAST_PLAY_MS = 950;
  const REV_FLASH_MS = 3000;
  const CROWN_MS = 2000, CROWN_REDUCED_MS = 1850, CROWN_EXIT_MS = 180;
  const DIAL_EXIT_MS = 120;
  const MUSIC_SCREENS = ['home', 'rules', 'ranking', 'lan'];
  const MINUS = '\u2212';

  // ---------------------------------------------------------------------------------------------
  // État persistant
  // ---------------------------------------------------------------------------------------------
  const defaultStore = () => ({ pseudo: 'Joueur', ruleset: 'CLASSIC', count: 4, level: 'MOYEN', reduceMotion: false, music: true,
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
        if (typeof store.music !== 'boolean') store.music = true;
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
  // Couronne « PRÉSIDENT COURONNÉ » (fin de manche, Classic et Joker) et compteurs d'événements audio.
  let crownShowing = false, crownTimer = null, crownDoneCb = null, crownHideTimer = null;
  let revEndSerialSeen = -1, roundRevEndCount = 0, roundRevEndCounted = false;
  let guestCrownSeen = -1;      // LAN invité : numéro de la dernière couronne jouée localement
  // Décompte de la fenêtre hors tour (1,25 s) : boucle d'animation, expiration, pose de bot programmée.
  let winRaf = null, winAnnouncedSerial = -1, winTimeoutTimer = null, winBotSerial = -1, winBotSeat = -1;
  let dialTrickSize = '';
  let exchangeSel = [];
  let timers = [];
  let roundRecordedKey = store.recordedKey || null;
  let resultInfo = null;
  let motionQuery = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  let systemReduced = !!(motionQuery && motionQuery.matches);

  function motionOn() { return !store.reduceMotion && !systemReduced; }
  function clearTimers() {
    timers.forEach((t) => clearTimeout(t)); timers = [];
    if (revFlashTimer) { clearTimeout(revFlashTimer); revFlashTimer = null; }
    hide('revflash'); $('board').classList.remove('flashing'); revFlashUntil = 0;
    if (crownTimer) { clearTimeout(crownTimer); crownTimer = null; }
    if (crownHideTimer) { clearTimeout(crownHideTimer); crownHideTimer = null; }
    crownShowing = false; crownDoneCb = null; hide('crown');
    stopDialLoop(); closeDial();
    winBotSerial = -1; winBotSeat = -1;
  }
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
    syncAudioMotion();
    if (name === 'home') renderHome();
    else if (name === 'game') renderTable();
    else if (name === 'exchange') renderExchange();
    else if (name === 'result') renderResult();
    else if (name === 'ranking') renderRanking();
    else if (name === 'settings') renderSettings();
    if (name !== 'game') { stopDialLoop(); closeDial(); }
    refreshMusic();
  }

  // ---------------------------------------------------------------------------------------------
  // Audio (js/audio.js) : jingles et musique d'ambiance baroque. Toute défaillance audio est muette.
  // ---------------------------------------------------------------------------------------------
  function audio() { return window.PRAudio || null; }
  function playJingle(kind) { const a = audio(); if (a) { try { a.playJingle(kind); } catch (e) { /* silencieux */ } } refreshMusic(); }
  /** Vrai pendant une affiche (Révolution ou couronne) : la musique d'ambiance doit se taire. */
  function posterActive() { return crownShowing || (revFlashUntil && Date.now() < revFlashUntil); }
  /** Musique d'ambiance : seulement hors partie (accueil, règles, classement, salon), jamais pendant une affiche. */
  function refreshMusic() {
    const a = audio(); if (!a) return;
    const idle = MUSIC_SCREENS.indexOf(screen) >= 0 && document.visibilityState !== 'hidden' && !posterActive();
    try { a.updateMusic(idle, a.busy()); } catch (e) { /* silencieux */ }
  }
  function syncMusicEnabled() { const a = audio(); if (a) { try { a.setMusicEnabled(!!store.music); } catch (e) { /* silencieux */ } } refreshMusic(); }
  /** Transmet le mouvement réduit à l'audio : comme sur Android 2.8.0, les jingles sont alors coupés. */
  function syncAudioMotion() { const a = audio(); if (a && a.setReducedMotion) { try { a.setReducedMotion(!motionOn()); } catch (e) { /* silencieux */ } } }
  let audioUnlocked = false;
  /** Débloque l'AudioContext au premier geste de l'utilisateur (règles d'autoplay des navigateurs). */
  function unlockAudio() {
    const a = audio(); if (!a) return;
    try { a.unlock(); } catch (e) { /* silencieux */ }
    if (!audioUnlocked) { audioUnlocked = true; refreshMusic(); }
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
    revEndSerialSeen = -1; roundRevEndCount = 0; roundRevEndCounted = false;
    winAnnouncedSerial = -1; winBotSerial = -1; winBotSeat = -1; dialTrickSize = '';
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
      revEndSerialSeen = -1; roundRevEndCount = 0; roundRevEndCounted = false;
      winAnnouncedSerial = -1; winBotSerial = -1; winBotSeat = -1; dialTrickSize = '';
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
    // La main et la ligne de statut sont remplies après le premier calcul : si la hauteur du plateau a changé
    // (main sur deux rangées, statut sur deux lignes), on replace sièges et pli pour que le siège local reste
    // dans le plateau et ne morde pas la ligne de statut.
    if (geo && Math.abs($('board').clientHeight - geo.H) > 0.5) { layoutBoard(); renderSeats(); renderCenter(); }
    // Révolution : encadré doré visible tant que la révolution est active ; flash 3 s au déclenchement.
    const revActive = variant && g.isRevolution();
    if (revActive) show('revbox'); else hide('revbox');
    if (variant && g.revolutionSerial > 0 && g.revolutionSerial !== revFlashSerial) {
      revFlashSerial = g.revolutionSerial;
      const seat = g.revolutionSeat >= 0 ? g.revolutionSeat : g.currentPlayerIndex();
      const name = g.players[seat] ? g.players[seat].name : '';
      startRevFlash(name + ' fait une RÉVOLUTION');
      playJingle('REV_START');
    }
    // Fin de Révolution (code 26) : carré qui l'éteint, ou fin de manche sous Révolution active.
    if (variant) {
      const endNow = revEndSerialNow(g);
      if (endNow > 0 && endNow !== revEndSerialSeen) { revEndSerialSeen = endNow; playJingle('REV_END'); announce('Fin de Révolution'); }
      else if (endNow <= 0) revEndSerialSeen = -1;
    }
    if (dealing) { show('dealing'); $('dealing-text').textContent = gameStatus || 'Distribution du paquet…'; } else hide('dealing');
    syncWindow();
    refreshMusic();
  }

  /** Numéro absolu de fin de Révolution : compteur du moteur + fin de manche sous Révolution active. */
  function revEndSerialNow(g) {
    if (!g || g.ruleset !== 'JOKER_REVOLUTION') return 0;
    if (g.isComplete() && g.isRevolution() && !roundRevEndCounted) { roundRevEndCounted = true; roundRevEndCount++; }
    return (g.revolutionEndSerial || 0) + roundRevEndCount;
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
    revFlashTimer = setTimeout(() => { revFlashUntil = 0; hide('revflash'); $('board').classList.remove('flashing'); revFlashTimer = null; refreshMusic(); }, REV_FLASH_MS);
    refreshMusic();
  }

  // ---------------------------------------------------------------------------------------------
  // Fenêtre hors tour de 1,25 s (code 26, spec §2.B) : anneau dégressif + badge « 1,2 s » … « 0,1 s ».
  // - le joueur local détient la combinaison : anneau autour de chaque carte éligible, badge sur la
  //   dernière (paire : la plus à droite) ; sinon anneau et badge autour de la zone du pli ;
  // - chiffre tronqué au dixième (paliers 100 ms ; 250 ms en mouvement réduit), plafonné à « 1,2 s » ;
  // - balayage horaire depuis 12 h, linéaire sur 1 250 ms ; mouvement réduit : anneau statique à 60 % ;
  // - fondu de sortie 120 ms ; annonce vocale unique à l'ouverture ; expiration sans pénalité.
  // ---------------------------------------------------------------------------------------------
  const DIAL_C = 2 * Math.PI * 9.5;
  function sameCards(a, b) {
    if (!a || !b || a.length !== b.length) return false;
    const keys = {};
    a.forEach((c) => { if (c) keys[c.key] = true; });
    return b.every((c) => c && keys[c.key]);
  }
  function windowUsable() {
    return !!game && screen === 'game' && !dealing && !finishingRound && !game.isComplete() && !game.isStalled() && !game.isExchangePending();
  }
  function localWindowClosing() {
    if (!windowUsable() || !game.isSquareChanceLive()) return null;
    return game.squareClosingCards(0);
  }
  /** Libellé du badge pour un temps restant : tronqué au dixième, plafonné à « 1,2 s ». */
  function dialLabel(remainingMs) {
    const step = motionOn() ? 100 : 250;
    let shown = Math.max(step, Math.floor(Math.max(0, remainingMs) / step) * step);
    shown = Math.min(E.SQUARE_WINDOW_MS, shown);
    const tenths = Math.min(12, Math.floor(shown / 100));
    return Math.floor(tenths / 10) + ',' + (tenths % 10) + ' s';
  }
  function makeRing() {
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('class', 'dial-ring'); svg.setAttribute('aria-hidden', 'true');
    const c = document.createElementNS(NS, 'circle');
    c.setAttribute('cx', '12'); c.setAttribute('cy', '12'); c.setAttribute('r', '9.5');
    c.setAttribute('fill', 'none'); c.setAttribute('stroke', '#F2D797'); c.setAttribute('stroke-width', '2.5'); c.setAttribute('stroke-linecap', 'round');
    c.setAttribute('transform', 'rotate(-90 12 12)');
    c.setAttribute('stroke-dasharray', DIAL_C.toFixed(2));
    c.setAttribute('stroke-dashoffset', '0');
    svg.appendChild(c);
    return svg;
  }
  function makeRectRing(w, h) {
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('class', 'dial-ring-rect'); svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('width', w); svg.setAttribute('height', h); svg.setAttribute('viewBox', '0 0 ' + w + ' ' + h);
    const rect = document.createElementNS(NS, 'rect');
    rect.setAttribute('x', '1.5'); rect.setAttribute('y', '1.5'); rect.setAttribute('width', Math.max(1, w - 3)); rect.setAttribute('height', Math.max(1, h - 3));
    rect.setAttribute('rx', '12'); rect.setAttribute('fill', 'none'); rect.setAttribute('stroke', '#F2D797'); rect.setAttribute('stroke-width', '2.5');
    rect.setAttribute('stroke-linecap', 'round');
    svg.appendChild(rect);
    return svg;
  }
  function stopDialLoop() { if (winRaf) { cancelAnimationFrame(winRaf); winRaf = null; } }
  // Premier dessin immédiat (la pastille et l’anneau sont visibles dès l’ouverture de la fenêtre), puis boucle rAF.
  function startDialLoop() { if (!winRaf) { drawDial(); winRaf = requestAnimationFrame(dialFrame); } }
  function dialFrame() {
    winRaf = null;
    if (!windowUsable() || !game.isSquareChanceLive()) { closeDial(); return; }
    drawDial();
    winRaf = requestAnimationFrame(dialFrame);
  }
  function drawDial() {
    const g = game;
    if (!g) return;
    const remaining = g.squareChanceRemainingMs();
    if (remaining <= 0) { closeDial(); return; }
    const reduced = !motionOn();
    const fraction = Math.max(0, Math.min(1, remaining / E.SQUARE_WINDOW_MS));
    const label = dialLabel(remaining);
    const closing = g.squareClosingCards(0) || [];
    const wanted = closing.map((c) => c.key);
    // 1) Cartes éligibles de la main locale : un anneau par carte, badge sur la dernière (paire : la plus à droite).
    document.querySelectorAll('#hand .cardbtn').forEach((btn) => {
      const idx = wanted.indexOf(btn.dataset.key);
      const ring = btn.querySelector('.dial-ring'), badge = btn.querySelector('.dial-badge');
      if (idx < 0) { if (ring) ring.remove(); if (badge) badge.remove(); btn.classList.remove('eligible'); return; }
      btn.classList.add('eligible');
      let r = ring;
      if (!r) { r = makeRing(); btn.appendChild(r); }
      const circle = r.querySelector('circle');
      circle.setAttribute('stroke-dashoffset', reduced ? '0' : (DIAL_C * (1 - fraction)).toFixed(2));
      r.style.opacity = reduced ? '0.6' : '1';
      let b = badge;
      if (!b) { b = el('span', 'dial-badge', ''); btn.appendChild(b); }
      b.style.display = idx === wanted.length - 1 ? '' : 'none';
      if (b.textContent !== label) b.textContent = label;
    });
    // 2) Détenteur non local (bot ou autre appareil LAN) : anneau et badge autour de la zone du pli.
    const layer = $('dial-layer');
    if (!layer) return;
    if (wanted.length === 0) {
      const trick = $('trick'), board = $('board');
      const br = board.getBoundingClientRect(), tr = trick.getBoundingClientRect();
      const pad = 7;
      const w = Math.max(60, Math.round(tr.width + pad * 2)), h = Math.max(46, Math.round(tr.height + pad * 2));
      let holder = layer.querySelector('.dial-trick');
      if (!holder) { holder = el('div', 'dial-trick'); holder.appendChild(el('span', 'dial-badge', '')); layer.appendChild(holder); }
      holder.style.left = Math.round(tr.left - br.left - pad) + 'px';
      holder.style.top = Math.round(tr.top - br.top - pad) + 'px';
      holder.style.width = w + 'px'; holder.style.height = h + 'px';
      const sizeKey = w + 'x' + h;
      let svg = holder.querySelector('svg');
      if (!svg || dialTrickSize !== sizeKey) {
        if (svg) svg.remove();
        svg = makeRectRing(w, h);
        holder.insertBefore(svg, holder.firstChild);
        dialTrickSize = sizeKey;
      }
      const rect = svg.querySelector('rect');
      const perim = 2 * ((w - 3) + (h - 3));
      rect.setAttribute('stroke-dasharray', perim.toFixed(2));
      rect.setAttribute('stroke-dashoffset', reduced ? '0' : (perim * (1 - fraction)).toFixed(2));
      svg.style.opacity = reduced ? '0.6' : '1';
      const b = holder.querySelector('.dial-badge');
      if (b.textContent !== label) b.textContent = label;
      layer.classList.remove('hidden');
    } else {
      const holder = layer.querySelector('.dial-trick'); if (holder) holder.remove();
      layer.classList.add('hidden');
    }
  }
  /** Ferme le décompte avec un fondu de sortie de 120 ms (disparition nette en mouvement réduit). */
  function closeDial() {
    stopDialLoop();
    if (winTimeoutTimer) { clearTimeout(winTimeoutTimer); winTimeoutTimer = null; }
    const layer = $('dial-layer');
    if (layer) { layer.classList.add('hidden'); layer.innerHTML = ''; }
    dialTrickSize = '';
    const fade = motionOn();
    document.querySelectorAll('#hand .cardbtn.eligible').forEach((btn) => {
      btn.classList.remove('eligible');
      const nodes = btn.querySelectorAll('.dial-ring,.dial-badge');
      if (!nodes.length) return;
      if (fade) {
        btn.classList.add('dial-fade');
        setTimeout(() => { btn.classList.remove('dial-fade'); btn.querySelectorAll('.dial-ring,.dial-badge').forEach((n) => n.remove()); }, DIAL_EXIT_MS);
      } else nodes.forEach((n) => n.remove());
    });
  }
  /** À appeler après chaque rendu de la table : ouvre, met à jour ou ferme le décompte. */
  function syncWindow() {
    if (!windowUsable() || !game.isSquareChanceLive()) { closeDial(); return; }
    const serial = game.squareChanceSerial;
    if (serial !== winAnnouncedSerial) {
      winAnnouncedSerial = serial;
      const closing = game.squareClosingCards(0);
      const myTurn = game.currentPlayerIndex() === 0 && !botThinking;
      announce(closing ? E.squareLocalMessage(closing, myTurn) : E.squareOpenMessage(game.squareChanceSize));
    }
    startDialLoop();
    scheduleWindowExpiry();
  }
  function scheduleWindowExpiry() {
    if (winTimeoutTimer) { clearTimeout(winTimeoutTimer); winTimeoutTimer = null; }
    if (!game) return;
    const remaining = game.squareChanceRemainingMs();
    if (remaining <= 0) { onWindowTimeout(); return; }
    winTimeoutTimer = setTimeout(onWindowTimeout, remaining + 15);
  }
  /** Échéance atteinte : la fenêtre se referme sans pénalité et la partie reprend normalement. */
  function onWindowTimeout() {
    winTimeoutTimer = null;
    if (!game) return;
    if (game.isSquareChanceOpen()) {
      const remaining = game.squareChanceRemainingMs();
      if (remaining > 0) { scheduleWindowExpiry(); return; }
    }
    closeDial();
    if (screen !== 'game') return;
    // La sélection faite hors tour n'est plus valable : on repart d'une main neutre.
    if (game.currentPlayerIndex() !== 0) { selected = []; selectedKeys = []; }
    botThinking = false;
    renderTable();
    runBotTurns();
  }

  // ---------------------------------------------------------------------------------------------
  // Couronne « PRÉSIDENT COURONNÉ » (code 26, spec §2.C) : à la fin de la manche, en Classic comme en
  // Joker & Révolution. Dorée à 5 pointes, pointe vers le cartouche du siège du Président, plaque
  // arrondie, 2,0 s (entrée 160 ms + maintien + sortie 180 ms), statique 1,85 s en mouvement réduit.
  // Elle attend la fin de l'affiche Révolution et de tout jingle en cours ; annonce vocale unique.
  // ---------------------------------------------------------------------------------------------
  function showCrownThen(cb) { crownDoneCb = cb; pumpCrown(); }
  function pumpCrown() {
    if (!crownDoneCb || crownShowing) return;
    if (crownTimer) { clearTimeout(crownTimer); crownTimer = null; }
    const posterBusy = (revFlashUntil && Date.now() < revFlashUntil) || (screen !== 'game') || dealing;
    const a = audio();
    if (posterBusy || (a && a.busy())) { crownTimer = setTimeout(pumpCrown, 80); return; }
    showCrownNow();
  }
  function showCrownNow() {
    const g = game; if (!g) return;
    const seat = g.presidentSeat >= 0 ? g.presidentSeat : (g.currentPresidentSeat ? g.currentPresidentSeat() : -1);
    const name = seat >= 0 && g.players[seat] ? g.players[seat].name : '';
    const node = $('crown');
    if (!node) { const cb = crownDoneCb; crownDoneCb = null; if (cb) cb(); return; }
    $('crown-name').textContent = name + ' devient Président';
    node.classList.remove('hidden', 'show', 'above', 'below');
    crownShowing = true;
    placeCrown(seat);
    void node.offsetWidth;
    node.classList.add('show');
    playJingle('PRESIDENT');
    announce(name + ' devient Président');
    refreshMusic();
    const dur = motionOn() ? CROWN_MS : CROWN_REDUCED_MS;
    crownTimer = setTimeout(() => {
      crownTimer = null;
      node.classList.remove('show');
      crownShowing = false;
      refreshMusic();
      crownHideTimer = setTimeout(() => { crownHideTimer = null; if (!crownShowing) node.classList.add('hidden'); }, motionOn() ? CROWN_EXIT_MS : 0);
      const cb = crownDoneCb; crownDoneCb = null;
      if (cb) cb();
    }, dur);
  }
  function placeCrown(seat) {
    const board = $('board'), node = $('crown');
    if (!board || !node) return;
    const br = board.getBoundingClientRect();
    const W = br.width, H = br.height;
    let cx = W / 2, sy = H / 2, sh = 0;
    const seatNode = seat >= 0 ? document.querySelector('.seat[data-seat="' + seat + '"]') : null;
    if (seatNode) {
      const r = seatNode.getBoundingClientRect();
      cx = r.left - br.left + r.width / 2; sy = r.top - br.top + r.height / 2; sh = r.height;
    }
    const w = node.offsetWidth || 200, h = node.offsetHeight || 72;
    // Siège dans la moitié haute : la plaque passe sous le siège (pointe vers le haut) ; sinon au-dessus.
    const below = sy < H / 2;
    node.classList.toggle('below', below);
    node.classList.toggle('above', !below);
    const left = Math.max(6, Math.min(W - w - 6, cx - w / 2));
    let top = below ? (sy + sh / 2 + 16) : (sy - sh / 2 - 16 - h);
    top = Math.max(4, Math.min(H - h - 4, top));
    node.style.left = Math.round(left) + 'px'; node.style.top = Math.round(top) + 'px';
    // La pointe reste alignée sur le cartouche du siège, même quand la plaque est décalée par le bord.
    const ptrX = Math.max(16, Math.min(w - 16, cx - left));
    node.style.setProperty('--ptr-x', Math.round(ptrX) + 'px');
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
    // Mode compact stable pendant toute la manche : il ne dépend plus de la hauteur du plateau, qui change
    // quand la main passe de deux rangées à une seule (les rôles et compteurs changeaient de taille en cours de manche).
    const compact = W < 390 || window.innerHeight < 700;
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
        const score = el('span', 'score', '0');
        // En plateau compact, le score rejoint le compteur sous le nom (comme les autres sièges) : le siège local
        // garde la largeur du pseudo et laisse la place aux rôles des sièges voisins.
        if (!compact) line.appendChild(score);
        node.appendChild(line);
        const meta = el('div', 'meta'); meta.appendChild(el('span', 'count', '')); if (compact) meta.appendChild(score); node.appendChild(meta);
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
    meta.textContent = metaText;
    if (metaText) meta.classList.remove('hidden'); else meta.classList.add('hidden');
    // Le centre est centré sur la bande libre entre le siège du haut et le siège local (et non sur le plateau) :
    // il reste à égale distance des deux même quand leurs hauteurs diffèrent, et le pli ne mord pas sur eux.
    let maxTrickH = 0;
    const seatTopNode = document.querySelector('.seat[data-seat="' + (Math.round(n / 2) % n) + '"]');
    const seatSelfNode = document.querySelector('.seat[data-seat="0"]');
    if (geo && geo.n === n && seatTopNode && seatSelfNode) {
      const freeTop = geo.cy - geo.ry + seatTopNode.offsetHeight / 2;
      const freeBottom = geo.cy + geo.ry - seatSelfNode.offsetHeight / 2;
      centerEl.style.top = ((freeTop + freeBottom) / 2) + 'px';
      maxTrickH = (freeBottom - freeTop) - caption.offsetHeight - meta.offsetHeight - 8; // 2 gouttières de 3 px + 2 px de marge
    } else {
      centerEl.style.top = (boardH / 2) + 'px';
    }
    if (cards.length) {
      const k = cards.length;
      const avail = Math.max(80, corridor - 8);
      const overlap = k >= 3 ? 6 : 0; // recouvrement léger à partir de 3 cartes (marge négative de part et d'autre)
      let cw = Math.min(58, Math.floor((avail + (k - 1) * overlap) / k));
      if (maxTrickH > 0) cw = Math.min(cw, Math.floor(maxTrickH * 0.70));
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
      // Fenêtre hors tour de 1,25 s : la ou les cartes qui ferment le carré sont mises en avant.
      const closing = localWindowClosing();
      const closingKeys = {};
      if (closing) closing.forEach((c) => { closingKeys[c.key] = true; });
      local.hand.forEach((card) => {
        const eligible = !!closingKeys[card.key];
        const btn = el('button', 'cardbtn' + (validKeys[card.key] ? ' sel' : '') + (received.indexOf(card.key) >= 0 ? ' recv' : '') + (eligible ? ' eligible' : ''));
        btn.type = 'button';
        btn.style.width = w + 'px'; btn.style.height = h + 'px';
        btn.dataset.key = card.key;
        btn.setAttribute('aria-pressed', validKeys[card.key] ? 'true' : 'false');
        btn.setAttribute('aria-label', card.spokenName() + (received.indexOf(card.key) >= 0 ? ', carte reçue à l’échange' : '') + (eligible ? ', ferme le carré hors tour' : ''));
        const face = cardFace(card, w, h);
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
      // Comme sur Android, la fermeture hors tour prime sur le tour normal, même quand c'est aussi le tour du joueur.
      const oot = !!localWindowClosing() && g.canPlayOutOfTurn(0, selected);
      const canPlay = selected.length > 0 && ((myTurn && g.canPlay(selected)) || oot);
      const canPass = myTurn && g.canPassCurrent();
      $('btn-play-cards').disabled = !canPlay;
      $('btn-pass').disabled = !canPass;
    }
    $('btn-exit').setAttribute('aria-label', 'Quitter la table');
  }

  function renderStatus() {
    const g = game;
    const myTurnNow = g.currentPlayerIndex() === 0 && !dealing && !finishingRound && !botThinking;
    const closing = localWindowClosing();
    let text;
    if (selected.length) {
      const ootSel = !!closing && g.canPlayOutOfTurn(0, selected);
      const sel = E.analyzeSelection(selected, g.hasOpenTrick() ? g.currentPlay : [], g.ruleset, g.isRevolution(), g.constraintRank ? g.constraintRank() : 0, ootSel);
      text = sel.line;
    } else if (closing) text = E.squareLocalMessage(closing, myTurnNow);
    else if (g.isSquareChanceLive()) text = E.squareOpenMessage(g.squareChanceSize);
    else if (g.isStalled()) text = E.stalledMessage(g);
    else if (dealing) text = gameStatus;
    else if (actionStatus) text = actionStatus;
    else if (gameStatus) text = gameStatus;
    else text = 'Au tour de ' + g.players[g.currentPlayerIndex()].name + '.';
    $('status-text').textContent = text;
  }

  function onCardTap(card) {
    if (!game) return;
    if (dealing || game.isComplete() || game.isStalled() || game.isExchangePending() || finishingRound) return;
    const myTurn = game.currentPlayerIndex() === 0;
    if (!myTurn) {
      // Hors tour : seules les cartes qui ferment le carré pendant la fenêtre de 1,25 s sont sélectionnables.
      const closing = localWindowClosing();
      if (!closing) return;
      const allowed = closing.map((c) => c.key);
      if (allowed.indexOf(card.key) < 0) return;
      const idx = selected.findIndex((c) => c.key === card.key);
      if (idx >= 0) selected.splice(idx, 1);
      else if (selected.length < allowed.length) selected.push(card);
      renderHand(); renderStatus();
      if (selected.length) {
        announce(E.analyzeSelection(selected, game.hasOpenTrick() ? game.currentPlay : [], game.ruleset, game.isRevolution(), 0, true).announcement);
      }
      return;
    }
    const idx = selected.findIndex((c) => c.key === card.key);
    if (idx >= 0) selected.splice(idx, 1);
    else if (selected.length < 4) selected.push(card);
    renderHand(); renderStatus();
    if (selected.length) {
      const ootSel = !!localWindowClosing() && game.canPlayOutOfTurn(0, selected);
      announce(E.analyzeSelection(selected, game.hasOpenTrick() ? game.currentPlay : [], game.ruleset, game.isRevolution(), game.constraintRank ? game.constraintRank() : 0, ootSel).announcement);
    }
  }

  const blocked = () => !game || dealing || finishingRound || game.isComplete() || game.isStalled() || game.isExchangePending();
  function playSelected() {
    if (blocked() || !selected.length) return;
    const cards = selected.slice();
    // Pose hors tour (fenêtre de 1,25 s) : la combinaison exacte qui ferme le carré prime sur le tour normal,
    // comme sur Android, même si c'est aussi le tour du joueur local.
    if (localWindowClosing() && game.canPlayOutOfTurn(0, cards)) {
      selected = []; selectedKeys = [];
      if (isGuest()) { lan.net.send(lan.link, { t: 'oot', keys: cards.map((c) => c.key) }); renderTable(); return; }
      applyOutOfTurn(0, cards);
      return;
    }
    if (game.currentPlayerIndex() !== 0) return;
    if (!game.canPlay(cards)) return;
    selected = [];
    if (isGuest()) { lan.net.send(lan.link, { t: 'play', keys: cards.map((c) => c.key) }); renderTable(); return; }
    applyPlay(0, cards);
  }

  /** Pose hors tour de la dernière carte / dernière paire qui ferme le carré (1,25 s) : pli fermé aussitôt. */
  function applyOutOfTurn(seat, cards) {
    let result;
    try { result = game.playOutOfTurnSquare(seat, cards); } catch (e) { return; }
    let msg = E.outOfTurnMessage(game, seat, result);
    if (result.sanctionedFinish) msg += ' Fin sur un 2 : sanction appliquée au classement.';
    if (result.roundFinished || game.isComplete()) msg += ' La manche est terminée.';
    lanEv = { kind: 'oot', seat, result: slim(result) };
    actionStatus = msg; gameStatus = msg; botThinking = false;
    selected = []; selectedKeys = [];
    closeDial();
    if (game.isStalled()) { gameStatus = actionStatus = E.stalledMessage(game); goto('result'); return; }
    if (result.roundFinished || game.isComplete()) { finishRoundWithLastPlay(seat, result.playedCards, true); return; }
    renderTable(); announce(msg);
    saveStore();
    runBotTurns();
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
    // Code 26 : la fenêtre hors tour de 1,25 s a priorité ; aucun tour normal avant son terme.
    if (g.isSquareChanceLive()) { runWindowBots(); return; }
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

  /**
   * Fenêtre hors tour de 1,25 s (code 26) : si le joueur local détient la combinaison, aucun bot ne pose ;
   * sinon le premier bot éligible (ordre des sièges) pose la dernière carte / paire qui ferme le carré après
   * min(300 ms, restant − 80 ms), immédiatement en mouvement réduit. Un détenteur humain distant (LAN)
   * laisse la fenêtre expirer ou pose depuis son appareil.
   */
  function runWindowBots() {
    const g = game;
    if (!g || isGuest() || !g.isSquareChanceLive()) return;
    const serial = g.squareChanceSerial;
    if (winBotSerial === serial) return;
    const holders = g.squareChanceSeats();
    if (holders.indexOf(0) >= 0) { if (botThinking) { botThinking = false; renderTable(); } return; }
    let actor = -1;
    for (let i = 0; i < holders.length; i++) { const s = holders[i]; if (g.players[s] && g.players[s].bot) { actor = s; break; } }
    if (actor < 0) return;
    winBotSerial = serial; winBotSeat = actor;
    botThinking = true;
    renderTable();
    const animate = motionOn();
    const remaining = g.squareChanceRemainingMs();
    const delay = animate ? Math.max(0, Math.min(300, remaining - 80)) : 0;
    later(() => {
      if (game !== g || (screen !== 'game' && !lan) || g.isComplete() || finishingRound) return;
      if (!g.isSquareChanceLive() || g.squareChanceSerial !== serial) { botThinking = false; renderTable(); runBotTurns(); return; }
      const cards = g.squareClosingCards(actor);
      if (!cards || !cards.length) { botThinking = false; renderTable(); return; }
      let result;
      try { result = g.playOutOfTurnSquare(actor, cards); } catch (e) { botThinking = false; return; }
      let msg = E.outOfTurnMessage(g, actor, result);
      if (result.sanctionedFinish) msg += ' Fin sur un 2 : sanction appliquée au classement.';
      const roundOver = result.roundFinished || g.isComplete();
      if (roundOver) msg += ' La manche est terminée.';
      lanEv = { kind: 'oot', seat: actor, result: slim(result) };
      actionStatus = msg; gameStatus = msg; botThinking = false;
      if (roundOver) { finishRoundWithLastPlay(actor, result.playedCards, true); return; }
      if (g.isStalled()) { gameStatus = actionStatus = E.stalledMessage(g); goto('result'); return; }
      renderTable(); announce(msg);
      saveStore();
      const readDelay = animate ? 140 : 40;
      later(() => { if (game === g && (screen === 'game' || lan) && !finishingRound) runBotTurns(); }, readDelay);
    }, delay);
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
      const g = game;
      // Code 26 : couronne « PRÉSIDENT COURONNÉ » sur le plateau, avant l'écran de fin (Classic comme Joker).
      if (g && g.presidentSeat >= 0 && screen === 'game') {
        showCrownThen(() => { if (game === g) goto('result'); });
      } else goto('result');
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
      const face = cardFace(card, 48, 68);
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
    winAnnouncedSerial = -1; winBotSerial = -1; winBotSeat = -1; dialTrickSize = '';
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
    revEndSerialSeen = -1; roundRevEndCount = 0; roundRevEndCounted = false;
    winAnnouncedSerial = -1; winBotSerial = -1; winBotSeat = -1; dialTrickSize = '';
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
    'Quatre ou rien (en Joker & Révolution seulement) : quand un joueur répète exactement le rang et la taille du coup précédent (un joker qui copie ce rang compte comme ce rang), le joueur suivant doit poser le même rang à la même taille ou passer. S’il pose le rang demandé, la contrainte reste pour le suivant ; dès qu’un joueur passe, elle tombe. Un coup qui ferme le pli (2 en ordre normal, 3 en révolution, carré) ne laisse aucune contrainte. En révolution, le 2 est une carte ordinaire : deux 2 consécutifs imposent un 2 ou passer.',
    'Un 2 ferme le pli en ordre normal ; en révolution, c’est le 3. Un carré posé en un coup par un seul joueur ferme le pli et inverse l’ordre ; un carré suivant rebascule. Le nouveau paquet repart en ordre normal.',
    'Un carré complété progressivement (cartes posées une à une ou par paires) ferme aussi immédiatement le pli, sans déclencher de révolution. Le dernier joueur à compléter le carré ouvre le pli suivant. Un joker seul ne peut pas compléter un carré ; utilisé dans une paire avec une carte naturelle du même rang, il compte pour le carré et ferme le pli.',
    'Dernière carte ou dernière paire d’un carré (1,25 s) : quand une pose laisse un carré à une carte près (trois cartes du rang dans le pli) ou à une paire près (deux cartes du rang), tout joueur qui détient la dernière carte — ou la dernière paire — peut la poser hors tour pendant 1,25 seconde, même si ce n’est pas son tour. Un décompte (anneau et pastille « 1,2 s » … « 0,1 s ») s’affiche sur la carte éligible, ou autour du pli si le détenteur n’est pas vous. Le carré est alors complet : le pli se ferme, sans Révolution, et le joueur qui l’a fermé ouvre le pli suivant (s’il est sorti, le premier joueur actif après lui). Passé ce délai, la fenêtre se referme sans pénalité et la partie reprend normalement : la carte reste jouable à votre tour. Un 2 posé en Joker & Révolution hors tour reste sanctionné s’il termine la manche.',
    'Président couronné : dès la première manche, quand un joueur pose ses dernières cartes correctement et devient Président, une couronne dorée le pointe sur la table et un jingle l’annonce — en Classic comme en Joker & Révolution. En Classic, les règles restent inchangées : le pli ne se ferme pas immédiatement, il suit la règle normale (tous les autres joueurs ont passé). En Joker & Révolution seulement, quand ce finisseur devient Président, le pli se ferme immédiatement, sans fenêtre hors tour ; le joueur suivant dans l’ordre du tour (sens horaire, joueurs sortis sautés) ouvre le pli suivant ; s’il ne reste qu’un joueur avec des cartes, la manche se termine normalement. Deux fins ne déclenchent jamais cette fermeture en Joker & Révolution : finir sur un 2, qui fait du finisseur le Trou du Cul et laisse la manche continuer, et finir sur un coup contenant un joker — le finisseur devient quand même Président (couronne et jingle), mais le pli n’est pas fermé immédiatement.',
    'Un joker ne se joue pas seul : il copie le rang d’au moins une carte naturelle dans le coup. Plusieurs jokers peuvent compléter une combinaison et suivre les effets du rang copié.',
    'Fin de manche : la manche s’arrête dès qu’il ne reste qu’un seul joueur avec des cartes en main. Ce dernier ne pose pas ses cartes restantes et n’est pas sanctionné pour ses 2 en main. Un joueur qui finit sur un 2 seul, une paire, un brelan ou un carré de 2 (y compris avec un joker copiant le 2) est sanctionné : les finisseurs sur 2 prennent les places du bas dans l’ordre inverse de leur sortie sur 2 (le dernier = Trou du Cul, le précédent = Vice-trou du Cul, etc.). Les autres joueurs, sortis normalement ou dernier restant, remplissent les places restantes dans leur ordre de sortie ; un sorti normal après un finisseur sur 2 passe devant lui.',
    'Exemples à quatre joueurs : B et C sortis normalement, puis A finit sur un 2 et D reste seul → B #1, C #2, D #3 Vice-trou du Cul, A #4 Trou du Cul. Si A puis B finissent sur 2, B est #4 Trou du Cul et A #3 Vice-trou du Cul, les autres places suivant l’ordre de sortie. Si A, B puis C finissent sur 2, C #4, B #3, A #2 et le dernier restant #1.',
    'Si aucun coup n’est légal, passer est permis sans piocher, même sur un pli libre. Si tout le monde passe sur un pli libre, la table reste bloquée : aucun vainqueur ni résultat n’est déclaré.',
    'Dès la manche 2, le Trou-du-cul donne ses deux meilleures cartes au Président, qui lui en rend deux ; le Vice-trou donne sa meilleure au Vice-président, qui lui en rend une. À rang égal : pique > cœur > carreau > trèfle.',
    'Pour le tri d’échange, un joker non attribué est considéré au-dessus du 2 ; les jokers sont départagés par pique > cœur > carreau > trèfle.',
    'Barème local : Président +2, Vice-président +1, Citoyen 0, Vice-trou du Cul −1, Trou du Cul −2 (Citoyen / Citoyenne à 5 et 6 joueurs). En ligne, le salon se partage par lien d’invitation et réunit jusqu’à six joueurs ; sur le même Wi‑Fi sans Internet, deux joueurs seulement.'
  ];
  const RULES_CLASSIC = [
    '4 à 6 joueurs. En solo, les sièges adverses sont des bots. Le dernier siège donne ; le premier, à sa gauche, entame.',
    '52 cartes sans joker, distribuées en sens horaire. Les cartes restantes vont aux premiers sièges dans cet ordre. Ordre : 2, As, Roi, Dame, Valet, 10…3.',
    'Combinaisons : solo, paire, brelan ou carré de même rang. Pas de suite ni de révolution.',
    'Pour battre : même nombre de cartes et rang strictement supérieur. L’égalité est interdite ; finir avec un 2 est permis.',
    'Le Président classique reste inchangé : la règle « quatre ou rien » ne joue qu’en Joker & Révolution. En Classic, l’égalité est interdite : pour battre, il faut un rang strictement supérieur.',
    'Passer est permis sur un pli ouvert, même si vous pouvez jouer. Après la fermeture du pli, le joueur peut rejouer.',
    'Le pli ferme quand tous les autres joueurs encore en jeu ont passé depuis la dernière combinaison. Son dernier joueur actif entame ensuite.',
    'Dernière carte ou dernière paire d’un carré (1,25 s) : quand une pose laisse un carré à une carte près (trois cartes du rang dans le pli) ou à une paire près (deux cartes du rang), tout joueur qui détient la dernière carte — ou la dernière paire — peut la poser hors tour pendant 1,25 seconde, même si ce n’est pas son tour. Un décompte (anneau et pastille « 1,2 s » … « 0,1 s ») s’affiche sur la carte éligible, ou autour du pli si le détenteur n’est pas vous. Le carré est alors complet : le pli se ferme et le joueur qui l’a fermé entame le suivant (s’il est sorti, le premier joueur actif après lui). Passé ce délai, la fenêtre se referme sans pénalité et la partie reprend normalement : la carte reste jouable à votre tour.',
    'Président couronné : quand un joueur pose ses dernières cartes correctement et devient Président, une couronne dorée le pointe sur la table et un jingle l’annonce. En Classic, les règles restent inchangées : le pli ne se ferme pas immédiatement, il suit la règle normale (tous les autres joueurs ont passé).',
    'La manche s’arrête quand tous sauf le dernier sont sortis. Le classement suit l’ordre de sortie : Président, places neutres, Trou du cul.',
    'Dès la manche 2, le Trou-du-cul donne ses deux meilleures cartes au Président, qui lui en rend deux de son choix. Le Vice-trou donne sa meilleure carte au Vice-président, qui lui en rend une. À rang égal : pique > cœur > carreau > trèfle.',
    'Rejouer lance une nouvelle manche avec un nouveau paquet. L’échange reprend après la remise privée des cartes choisies.',
    'Barème local : Président +2, Vice-président +1, Citoyen 0, Vice-trou du Cul −1, Trou du Cul −2 (Citoyen / Citoyenne à 5 et 6 joueurs). En ligne, le salon se partage par lien d’invitation et réunit jusqu’à six joueurs ; sur le même Wi‑Fi sans Internet, deux joueurs seulement.'
  ];
  function renderRules() {
    const fill = (id, lines) => { const box = $(id); box.innerHTML = ''; lines.forEach((l) => box.appendChild(el('div', 'rule', '•  ' + l))); };
    fill('rules-joker', RULES_JOKER); fill('rules-classic', RULES_CLASSIC);
  }

  function renderSettings() {
    const mOn = $('music-on'), mOff = $('music-off');
    if (mOn) mOn.setAttribute('aria-pressed', String(!!store.music));
    if (mOff) mOff.setAttribute('aria-pressed', String(!store.music));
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
    ['trickOwner', 'currentPlayer', 'revolutionSeat', 'squareChanceTurnSeat', 'presidentSeat'].forEach((k) => { s[k] = rot(s[k]); });
    s.previousPlaces = turn(s.previousPlaces);
    s.received = keyed(s.received, (v, k) => (k === me ? v : []));
    s.choices = keyed(s.choices, () => []);
    return s;
  }

  function lanSync(view) {
    if (!lan || lan.role !== 'host' || !lan.started || !game) return;
    const n = game.players.length;
    // Code 26 : état public de la fenêtre hors tour (1,25 s) — l'invité cale l'échéance sur son horloge locale.
    const sqLive = game.isSquareChanceLive();
    const sq = sqLive
      ? { live: true, serial: game.squareChanceSerial, rank: game.squareChanceRank, size: game.squareChanceSize, durationMs: game.squareChanceDurationMs(), remainingMs: game.squareChanceRemainingMs() }
      : { live: false, serial: game.squareChanceSerial };
    lan.guests.forEach((q) => lan.net.send(q.link, { t: 'state', view, s: viewFor(q.seat), dealing, finishingRound, botThinking, status: gameStatus, sq,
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
    if (first) { roundRecordedKey = null; store.recordedKey = null; guestCrownSeen = -1; }
    // Fenêtre hors tour relue : l'échéance de l'hôte est recopiée sur l'horloge monotone locale.
    if (m.sq && m.sq.live && g.squareChanceRank !== 0) {
      const rem = Math.max(0, Math.min(g.squareChanceDurationMs() || E.SQUARE_WINDOW_MS, Number(m.sq.remainingMs) || 0));
      if (rem > 0) { g.squareChanceDeadline = g.squareNowMs() + rem; g.squareChanceStillOpen = true; }
      else g.clearSquareChance();
    }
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
      msg = ev.kind === 'oot' ? E.outOfTurnMessage(g, ev.seat, r) : (ev.kind === 'play' ? E.turnMessage(g, ev.seat, r) : E.passTurnMessage(g, ev.seat, r));
      if (r.sanctionedFinish) msg += ' Fin sur un 2 : sanction appliquée au classement.';
      if (r.roundFinished || g.isComplete()) msg += ' La manche est terminée.';
    }
    gameStatus = actionStatus = msg;
    if (screen === m.view) { if (screen === 'game') renderTable(); else if (screen === 'exchange') renderExchange(); else renderResult(); }
    else if (screen === 'game' && m.view === 'result' && g.presidentSerial > 0 && g.presidentSerial !== guestCrownSeen && g.presidentSeat >= 0) {
      // Couronne « PRÉSIDENT COURONNÉ » sur le plateau de l'invité avant l'écran de fin (Classic comme Joker).
      guestCrownSeen = g.presidentSerial;
      renderTable();
      showCrownThen(() => { if (game === g) goto('result'); });
    }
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
      else if (msg.t === 'welcome') {
        if (msg.v && msg.v !== APP_VERSION) {
          leaveLan();
          askConfirm('Version différente', 'L’hôte utilise une autre version du site (' + msg.v + '). Rechargez la page pour charger la version ' + APP_VERSION + ', puis rejoignez le salon à nouveau.', 'Compris', () => {}, true);
          return;
        }
        clearInvite(); lanText('Connecté. En attente du lancement par l’hôte…');
      }
      else if (msg.t === 'refused') {
        leaveLan();
        if (msg.reason === 'VERSION_MISMATCH') askConfirm('Version différente', 'L’hôte utilise une autre version du site. Rechargez la page pour charger la version ' + APP_VERSION + ', puis rejoignez le salon à nouveau.', 'Compris', () => {}, true);
        else askConfirm('Salon fermé', 'La partie a commencé ou le salon est complet.', 'Compris', () => {}, true);
      }
      return;
    }
    const q = lan.guests.find((x) => x.link === link) || (lan.net === window.PRNet ? lan.guests[0] : null);
    if (!q) return;
    if (msg.t === 'hello') {
      // Code 26 : versions mixtes refusées (l'hôte et l'invité doivent être en 2.8.0).
      if (msg.v !== APP_VERSION) {
        lan.net.send(link, { t: 'refused', reason: 'VERSION_MISMATCH', host: APP_VERSION, guest: String(msg.v || '') });
        lan.guests = lan.guests.filter((x) => x !== q);
        setTimeout(() => { try { lan.net.close(link); } catch (e) { /* déjà fermé */ } }, 150);
        askConfirm('Version différente', 'Un joueur tente de rejoindre le salon avec une autre version du site (' + String(msg.v || 'inconnue') + '). Cette version (' + APP_VERSION + ') refuse les versions mixtes : demandez-lui de recharger la page, puis de rejoindre à nouveau.', 'Compris', () => {}, true);
        return;
      }
      const taken = [store.pseudo].concat(lan.guests.filter((x) => x !== q).map((x) => x.name));
      const base = E.cleanPseudo(String(msg.name || '')) || 'Invité';
      let name = base;
      for (let i = 2; taken.indexOf(name) >= 0; i++) name = base.slice(0, 14) + ' ' + i;
      q.name = name;
      lan.net.send(link, { t: 'welcome', name, v: APP_VERSION });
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
    // Pose hors tour (fenêtre 1,25 s) : l'invité qui détient la dernière carte / paire envoie { t:'oot', keys }.
    if (msg.t === 'oot') {
      if (blocked()) return;
      const cards = cardsFromKeys(seat, msg.keys);
      if (cards.length && cards.length === msg.keys.length && game.canPlayOutOfTurn(seat, cards)) applyOutOfTurn(seat, cards);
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
    revEndSerialSeen = -1; roundRevEndCount = 0; roundRevEndCounted = false;
    winAnnouncedSerial = -1; winBotSerial = -1; winBotSeat = -1; dialTrickSize = ''; guestCrownSeen = -1;
    lan.started = true;
    startAfterExchange();
  }

  function onLanOpen(link) {
    if (!lan) return;
    clearTimeout(lan.timeout);
    link.onClose = onLanClose;
    keepAwake();
    if (isGuest()) { lan.link = link; game = null; lan.net.send(link, { t: 'hello', name: store.pseudo, v: APP_VERSION }); hide('lan-exchange-codes'); hide('lan-join'); lanText('Connexion au salon…'); return; }
    if (lan.started || lan.guests.length >= 5) { lan.net.send(link, { t: 'refused', reason: lan.started ? 'STARTED' : 'FULL' }); return; }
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
    $('lan-in').value = ''; setLanCode('');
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
      lan.link = r.link; show('lan-mine'); setLanCode(r.code);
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
      lan.link = r.link; show('lan-mine'); setLanCode(r.code);
      lanText('Renvoyez ce code à l’hôte et gardez cette page ouverte.');
    } catch (e) { lanText('Code incomplet ou incorrect. Recopiez le code en entier, puis Valider.'); }
  }

  /** Code d'appairage affiché en entier : la zone prend la hauteur de son contenu (aucun défilement interne,
   *  aucune ligne coupée). Le texte du code reste inchangé ; le récepteur retire les espaces et retours à la ligne. */
  function setLanCode(code) {
    const t = $('lan-out');
    t.value = code || '';
    if (!t.value) { t.style.height = ''; return; }
    t.style.height = 'auto';
    t.style.height = Math.ceil(t.scrollHeight + 2) + 'px';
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
    // Rotation ou redimensionnement : le code affiché est remis à la hauteur de son contenu.
    window.addEventListener('resize', () => { if ($('lan-out').value && !$('lan-mine').classList.contains('hidden')) setLanCode($('lan-out').value); });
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
    $('motion-on').addEventListener('click', () => { store.reduceMotion = false; saveStore(); document.body.classList.remove('reduce-motion'); syncAudioMotion(); renderSettings(); if (revFlashUntil && Date.now() < revFlashUntil) startRevFlash(revFlashText); });
    $('motion-reduced').addEventListener('click', () => { store.reduceMotion = true; saveStore(); document.body.classList.add('reduce-motion'); syncAudioMotion(); renderSettings(); if (revFlashUntil && Date.now() < revFlashUntil) startRevFlash(revFlashText); });
    // Interrupteur « Musique d'ambiance » (défaut activé, persisté dans store.music).
    $('music-on').addEventListener('click', () => { store.music = true; saveStore(); unlockAudio(); renderSettings(); syncMusicEnabled(); });
    $('music-off').addEventListener('click', () => { store.music = false; saveStore(); renderSettings(); syncMusicEnabled(); });
    // Les navigateurs n'autorisent le son qu'après un geste : le premier contact débloque l'audio.
    document.addEventListener('pointerdown', unlockAudio, { passive: true });
    document.addEventListener('keydown', unlockAudio);
    $('confirm-cancel').addEventListener('click', closeConfirm);
    $('confirm-ok').addEventListener('click', () => { const cb = confirmCb; closeConfirm(); if (cb) cb(); });
    window.addEventListener('resize', () => { if (screen === 'game') renderTable(); });
    window.addEventListener('orientationchange', () => setTimeout(() => { if (screen === 'game') renderTable(); }, 250));
    if (motionQuery && motionQuery.addEventListener) motionQuery.addEventListener('change', (e) => { systemReduced = !!e.matches; document.body.classList.toggle('reduce-motion', !motionOn()); syncAudioMotion(); if (screen === 'game') renderTable(); });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden' && game && screen !== 'home') saveStore();
      refreshMusic();
    });
    window.addEventListener('pagehide', () => { if (game) saveStore(); });
    // Double-tap zoom iOS : autorisé par viewport user-scalable=no ; prévenir le zoom par geste sur la table.
    document.addEventListener('gesturestart', (e) => { if (e.cancelable) e.preventDefault(); }, { passive: false });
  }

  function init() {
    loadStore();
    if (scoreBoard.history.length) scoreBoard.playersAtTable = scoreBoard.history[scoreBoard.history.length - 1].players;
    document.body.classList.toggle('reduce-motion', !motionOn());
    syncMusicEnabled();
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
    startNewGame, resumePendingGame, goto, playSelected, passTurn, renderTable,
    getAudio: () => audio(),
    getDial: () => ({ live: !!(game && game.isSquareChanceLive()), label: game && game.isSquareChanceLive() ? dialLabel(game.squareChanceRemainingMs()) : '', remaining: game && game.isSquareChanceLive() ? game.squareChanceRemainingMs() : 0 }),
    applyOutOfTurn, isCrownShowing: () => crownShowing, showCrownNow, dialLabel, APP_VERSION
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
