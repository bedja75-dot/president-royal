/* Président Royal — audio web synthétisé (code 26 / 2.8.0). Aucun fichier externe, aucun téléchargement.
 * Trois jingles (début de Révolution 1 600 ms, fin de Révolution 1 200 ms, Président couronné 1 600 ms)
 * et une musique d'ambiance baroque en boucle (~72 s, 20 mesures à 66 bpm) jouée seulement hors partie.
 * File de jingles bornée à 2 : jamais de superposition ni de coupure. Toute erreur est avalée : le jeu
 * ne dépend jamais de l'audio. */
(function (root) {
  'use strict';

  const AudioCtor = root.AudioContext || root.webkitAudioContext || null;
  const JINGLE_DEFS = {
    REV_START: { dur: 1600, vol: 0.85 },
    REV_END: { dur: 1200, vol: 0.43 },
    PRESIDENT: { dur: 1600, vol: 0.54 }
  };
  const MUSIC_BPM = 66;
  const MUSIC_BARS = 20;
  const BEAT = 60 / MUSIC_BPM;                 // 0,909 s
  const BAR = BEAT * 4;                        // 3,636 s
  const MUSIC_LEN_MS = Math.round(MUSIC_BARS * BAR * 1000); // ≈ 72 727 ms
  const MUSIC_LEVEL = 0.10;                    // ≈ −20 dB
  const DUCK_FACTOR = 0.5012;                  // −6 dB
  const FADE_IN = 0.4, FADE_OUT = 0.3;
  const MAX_QUEUE = 2;

  let ctx = null, master = null, jingleBus = null, musicBus = null;
  let musicEnabled = true;
  // Mouvement réduit (réglage de l'application ou préférence système) : comme sur Android 2.8.0
  // (JingleQueue.play / RevolutionJingle / PresidentJingle / RevolutionEndJingle), aucun jingle n'est joué.
  // La musique d'ambiance, elle, n'est pas concernée par le mouvement réduit.
  let reducedMotion = false;
  let musicWanted = false;      // true quand la musique doit jouer (écran hors partie, pas d'affiche)
  let musicRunning = false;
  let musicTimer = null;
  let musicBar = 0, musicNextBar = 0;
  let musicDuck = false;
  let queue = [];
  let playing = null;
  let playTimer = null;
  const log = [];               // journal des événements (tests et diagnostic)

  function noteLog(kind, detail) {
    log.push({ kind, at: Date.now(), detail: detail || '' });
    if (log.length > 80) log.shift();
  }
  function safe(fn) { try { return fn(); } catch (e) { return undefined; } }

  function midiFreq(m) { return 440 * Math.pow(2, (m - 69) / 12); }

  function ensureContext() {
    if (ctx) return ctx;
    if (!AudioCtor) return null;
    ctx = new AudioCtor();
    master = ctx.createGain(); master.gain.value = 0.9; master.connect(ctx.destination);
    jingleBus = ctx.createGain(); jingleBus.gain.value = 1; jingleBus.connect(master);
    musicBus = ctx.createGain(); musicBus.gain.value = 0; musicBus.connect(master);
    // iOS : la musique suit l'interrupteur silencieux (catégorie « ambient ») quand l'API existe.
    safe(() => { if (navigator.audioSession) navigator.audioSession.type = 'ambient'; });
    return ctx;
  }

  /** À appeler au premier geste de l'utilisateur : crée et débloque le contexte audio. */
  function unlock() {
    return safe(() => {
      const c = ensureContext();
      if (!c) return;
      if (c.state === 'suspended') c.resume().catch(() => {});
    });
  }

  // --- Synthèse -------------------------------------------------------------------------------
  function envelope(g, t, attack, dur, peak) {
    g.gain.cancelScheduledValues(t);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(dur, attack + 0.02));
  }
  function tone(dest, t, freq, dur, opts) {
    const o = opts || {};
    const c = ctx;
    const osc = c.createOscillator();
    osc.type = o.type || 'triangle';
    osc.frequency.setValueAtTime(freq, t);
    if (o.detune) osc.detune.setValueAtTime(o.detune, t);
    const g = c.createGain();
    envelope(g, t, o.attack == null ? 0.008 : o.attack, dur, o.gain == null ? 0.2 : o.gain);
    let node = osc;
    if (o.lowpass) {
      const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.setValueAtTime(o.lowpass, t); f.Q.value = 0.7;
      osc.connect(f); node = f;
    }
    node.connect(g); g.connect(dest);
    osc.start(t); osc.stop(t + dur + 0.05);
    return osc;
  }
  function bell(dest, t, freq, dur, gain) {
    tone(dest, t, freq, dur, { type: 'sine', gain: gain, attack: 0.004 });
    tone(dest, t, freq * 2.01, dur * 0.6, { type: 'sine', gain: gain * 0.32, attack: 0.003 });
    tone(dest, t, freq * 3.02, dur * 0.35, { type: 'sine', gain: gain * 0.14, attack: 0.002 });
  }
  function thump(dest, t, freq, gain) {
    const c = ctx;
    const osc = c.createOscillator(); osc.type = 'sine';
    osc.frequency.setValueAtTime(freq * 1.8, t);
    osc.frequency.exponentialRampToValueAtTime(freq, t + 0.08);
    const g = c.createGain(); envelope(g, t, 0.004, 0.42, gain);
    osc.connect(g); g.connect(dest); osc.start(t); osc.stop(t + 0.5);
  }

  // Jingles : durées et volumes imposés par la spec §2.D (1 600 / 1 200 / 1 600 ms ; 0,85 / 0,43 / 0,54).
  const SCORES = {
    REV_START(dest, t0, v) {
      thump(dest, t0, 73.4, 0.5 * v);
      thump(dest, t0 + 0.48, 98.0, 0.35 * v);
      const fanfare = [[0.00, 0.16, 66], [0.16, 0.16, 69], [0.32, 0.16, 74], [0.48, 0.30, 78], [0.78, 0.18, 74], [0.96, 0.56, 81]];
      fanfare.forEach(([dt, d, m]) => {
        const f = midiFreq(m);
        tone(dest, t0 + dt, f, d, { type: 'sawtooth', lowpass: 2400, gain: 0.20 * v, attack: 0.012 });
        tone(dest, t0 + dt, f, d, { type: 'triangle', gain: 0.16 * v, attack: 0.012 });
        tone(dest, t0 + dt, f / 2, d, { type: 'triangle', gain: 0.10 * v, attack: 0.012 });
      });
      bell(dest, t0 + 0.96, midiFreq(86), 0.55, 0.10 * v);
    },
    REV_END(dest, t0, v) {
      // Cadence descendante, plus douce : la Révolution s'éteint.
      const line = [[0.00, 0.22, 81], [0.22, 0.22, 78], [0.44, 0.22, 74], [0.66, 0.46, 69]];
      line.forEach(([dt, d, m]) => {
        const f = midiFreq(m);
        tone(dest, t0 + dt, f, d, { type: 'triangle', gain: 0.26 * v, attack: 0.015 });
        tone(dest, t0 + dt, f * 2, d, { type: 'sine', gain: 0.09 * v, attack: 0.012 });
      });
      bell(dest, t0 + 0.66, midiFreq(62), 0.5, 0.16 * v);
      tone(dest, t0 + 0.66, midiFreq(50), 0.5, { type: 'sine', gain: 0.18 * v, attack: 0.02 });
    },
    PRESIDENT(dest, t0, v) {
      // Arpège de couronnement (ré majeur) puis accord tenu.
      const arp = [[0.00, 0.13, 62], [0.13, 0.13, 66], [0.26, 0.13, 69], [0.39, 0.13, 74], [0.52, 0.30, 78]];
      arp.forEach(([dt, d, m]) => bell(dest, t0 + dt, midiFreq(m), Math.max(0.35, d + 0.25), 0.20 * v));
      [62, 66, 69, 74].forEach((m, i) => tone(dest, t0 + 0.84, midiFreq(m), 0.72, { type: 'triangle', gain: 0.13 * v, attack: 0.02, detune: i === 0 ? -3 : 0 }));
      bell(dest, t0 + 0.84, midiFreq(86), 0.7, 0.11 * v);
      tone(dest, t0, midiFreq(38), 1.5, { type: 'sine', gain: 0.16 * v, attack: 0.03 });
    }
  };

  // --- File de jingles ------------------------------------------------------------------------
  function jingleBusy() { return !!playing || queue.length > 0; }

  function startNextJingle() {
    if (playing || queue.length === 0) return;
    const c = ensureContext();
    if (!c) { queue = []; return; }
    if (c.state === 'suspended') c.resume().catch(() => {});
    const kind = queue.shift();
    const def = JINGLE_DEFS[kind];
    if (!def || !SCORES[kind]) return;
    const t0 = c.currentTime + 0.03;
    safe(() => SCORES[kind](jingleBus, t0, def.vol));
    playing = kind;
    noteLog('jingle', kind);
    // Duck de la musique (−6 dB) tant qu'un jingle joue ; rétabli dès la fin du dernier.
    if (musicRunning) applyMusicGain();
    playTimer = setTimeout(() => { playTimer = null; playing = null; if (musicRunning) applyMusicGain(); startNextJingle(); }, def.dur);
  }

  /** Joue un jingle ('REV_START' | 'REV_END' | 'PRESIDENT'). File bornée à 2, jamais de superposition.
   *  En mouvement réduit, le jingle est refusé sans bruit, comme sur Android 2.8.0. */
  function playJingle(kind) {
    if (!JINGLE_DEFS[kind]) return false;
    if (reducedMotion) { noteLog('jingle-reduced', kind); return false; }
    if (!AudioCtor) { noteLog('jingle-skipped', kind); return false; }
    safe(() => {
      const c = ensureContext();
      if (c && c.state === 'suspended') c.resume().catch(() => {});
      if (musicRunning) applyMusicGain();
    });
    if (playing || queue.length) {
      if (queue.length >= MAX_QUEUE) { noteLog('jingle-dropped', kind); return false; }
      queue.push(kind);
      return true;
    }
    queue.push(kind);
    startNextJingle();
    return true;
  }

  // --- Musique d'ambiance baroque ---------------------------------------------------------------
  // Progression en 20 mesures (4/4, 66 bpm) : accords mineurs et cadences, style clavecin + basse.
  const PROG = [
    [38, [62, 65, 69, 74, 69, 65]], // Dm
    [33, [57, 61, 64, 69, 64, 61]], // A
    [34, [58, 62, 65, 70, 65, 62]], // Bb
    [29, [53, 57, 60, 65, 60, 57]], // F
    [31, [55, 58, 62, 67, 62, 58]], // Gm
    [38, [62, 65, 69, 74, 69, 65]], // Dm
    [33, [57, 61, 64, 67, 64, 61]], // A7
    [38, [62, 65, 69, 74, 69, 65]], // Dm
    [29, [53, 57, 60, 65, 60, 57]], // F
    [36, [60, 64, 67, 72, 67, 64]], // C
    [38, [62, 65, 69, 74, 69, 65]], // Dm
    [33, [57, 61, 64, 69, 64, 61]], // A
    [34, [58, 62, 65, 70, 65, 62]], // Bb
    [31, [55, 58, 62, 67, 62, 58]], // Gm
    [33, [57, 61, 64, 69, 64, 61]], // A
    [38, [62, 65, 69, 74, 69, 65]], // Dm
    [31, [55, 58, 62, 67, 62, 58]], // Gm
    [38, [62, 65, 69, 74, 69, 65]], // Dm
    [33, [57, 61, 64, 67, 64, 61]], // A7
    [38, [62, 65, 69, 74, 69, 65]]  // Dm
  ];
  function scheduleBar(index, start) {
    const [bass, arp] = PROG[index % PROG.length];
    const c = ctx, out = musicBus;
    // Basse (clavecin, registre grave) : blanche + blanche.
    [0, 2].forEach((beat) => {
      const t = start + beat * BEAT;
      tone(out, t, midiFreq(bass), BEAT * 1.6, { type: 'triangle', gain: 0.30, attack: 0.006, lowpass: 900 });
      tone(out, t, midiFreq(bass + 12), BEAT * 1.2, { type: 'sawtooth', gain: 0.08, attack: 0.006, lowpass: 1100 });
    });
    // Clavecin : croches brisées (6 notes par mesure, la dernière laisse respirer la fin de mesure).
    for (let i = 0; i < 6; i++) {
      const t = start + (i * 2 / 3) * BEAT;
      const f = midiFreq(arp[i]);
      tone(out, t, f, BEAT * 0.62, { type: 'sawtooth', gain: 0.085, attack: 0.004, lowpass: 2100 });
      tone(out, t, f * 2, BEAT * 0.40, { type: 'square', gain: 0.022, attack: 0.004, lowpass: 2600 });
    }
    // Fin de mesure : la dernière note est coupée avant la suivante (boucle sans clic).
  }
  function musicTick() {
    if (!musicRunning || !ctx) return;
    const horizon = ctx.currentTime + 1.2;
    let guard = 0;
    while (musicNextBar < horizon && guard < 8) {
      scheduleBar(musicBar, musicNextBar);
      musicBar = (musicBar + 1) % MUSIC_BARS;
      musicNextBar += BAR;
      guard++;
    }
  }
  function applyMusicGain() {
    if (!ctx || !musicBus) return;
    const target = musicWanted ? MUSIC_LEVEL * (musicDuck || jingleBusy() ? DUCK_FACTOR : 1) : 0;
    const now = ctx.currentTime;
    safe(() => {
      musicBus.gain.cancelScheduledValues(now);
      musicBus.gain.setValueAtTime(musicBus.gain.value, now);
      musicBus.gain.linearRampToValueAtTime(target, now + (musicWanted ? FADE_IN : FADE_OUT));
    });
  }
  function startMusic() {
    const c = ensureContext();
    if (!c || !musicBus) return;
    if (c.state === 'suspended') c.resume().catch(() => {});
    musicRunning = true;
    musicBar = 0; musicNextBar = c.currentTime + 0.08;
    safe(() => { musicBus.gain.cancelScheduledValues(c.currentTime); musicBus.gain.setValueAtTime(0.0001, c.currentTime); });
    applyMusicGain();
    musicTick();
    if (musicTimer) clearInterval(musicTimer);
    musicTimer = setInterval(musicTick, 250);
    noteLog('music-start');
  }
  function stopMusic() {
    if (!musicRunning) return;
    musicRunning = false;
    if (musicTimer) { clearInterval(musicTimer); musicTimer = null; }
    applyMusicGain();
    noteLog('music-stop');
  }

  /** Signale le mouvement réduit : les jingles suivants sont refusés (aucun son), comme sur Android. */
  function setReducedMotion(reduced) { reducedMotion = !!reduced; noteLog('reduced-motion', reducedMotion ? 'on' : 'off'); }
  function isReducedMotion() { return reducedMotion; }
  /** Active ou coupe la musique d'ambiance ; le réglage est persisté par l'application. */
  function setMusicEnabled(enabled) {
    musicEnabled = !!enabled;
    if (!musicEnabled) { stopMusic(); return; }
    if (musicWanted) startMusic();
  }
  /**
   * À appeler à chaque changement d'écran ou d'affiche. idle = écran hors partie sans affiche
   * (accueil, règles, classement, salon) ; duck = un jingle joue encore (musique baissée de 6 dB).
   */
  function updateMusic(idle, duck) {
    musicWanted = !!idle && musicEnabled;
    musicDuck = !!duck;
    if (musicWanted && !musicRunning) startMusic();
    else if (!musicWanted && musicRunning) stopMusic();
    else if (musicRunning) applyMusicGain();
  }

  /** État lisible (tests et diagnostic). */
  function state() {
    return {
      available: !!AudioCtor, context: ctx ? ctx.state : 'none',
      musicEnabled, musicWanted, musicRunning, musicDuck, musicLengthMs: MUSIC_LEN_MS,
      reducedMotion, playing, queue: queue.slice(), log: log.slice()
    };
  }
  /** Coupe tout (changement de partie, tests). */
  function reset() {
    queue = []; if (playTimer) { clearTimeout(playTimer); playTimer = null; } playing = null;
    stopMusic(); musicWanted = false;
  }

  root.PRAudio = {
    unlock, playJingle, setMusicEnabled, updateMusic, state, reset, setReducedMotion, isReducedMotion,
    busy: jingleBusy, isMusicRunning: () => musicRunning, isMusicEnabled: () => musicEnabled,
    JINGLES: JINGLE_DEFS, MUSIC_LEN_MS
  };
})(typeof window !== 'undefined' ? window : globalThis);
