/* Président Royal — moteur web, niveau 2.8.0 (portage du moteur Java code 26 : Classic, Joker & Révolution,
 * règle « quatre ou rien », fenêtre hors tour de 1,25 s pour la dernière carte / dernière paire d'un carré
 * sur horloge monotone, fermeture du pli par le Président finisseur en Joker & Révolution seulement).
 * Module utilisable dans le navigateur (window.PREngine) et dans Node (module.exports).
 * Aucune dépendance, aucun réseau. */
(function (root) {
  'use strict';

  // ---------------------------------------------------------------------------------------------
  // Générateur aléatoire : portage exact de java.util.Random (LCG 48 bits) et de Collections.shuffle,
  // afin qu'une même graine produise la même donne que le moteur Java (comparaison des parties).
  // ---------------------------------------------------------------------------------------------
  const JAVA_MASK = (1n << 48n) - 1n;
  const JAVA_MULT = 0x5DEECE66Dn;
  const JAVA_ADD = 0xBn;
  class JavaRandom {
    constructor(seed) { this.seed = (BigInt(seed) ^ JAVA_MULT) & JAVA_MASK; }
    next(bits) {
      this.seed = (this.seed * JAVA_MULT + JAVA_ADD) & JAVA_MASK;
      return Number(this.seed >> BigInt(48 - bits));
    }
    nextInt(bound) {
      if (bound <= 0) throw new Error('bound must be positive');
      const m = bound - 1;
      let r = this.next(31);
      if ((bound & m) === 0) return Number((BigInt(bound) * BigInt(r)) >> 31n);
      let u = r;
      for (;;) { r = u % bound; if (u - r + m >= 0) break; u = this.next(31); }
      return r;
    }
  }
  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const SUIT_NAMES = ['trèfle', 'carreau', 'cœur', 'pique'];
  const SUIT_MARKS = ['♣', '♦', '♥', '♠'];
  const BOT_NAMES = ['Le Croupier', 'La Comtesse', 'Le Valet', 'Le Baron', 'La Marquise'];
  const MIN_PLAYER_COUNT = 4;
  const MAX_PLAYER_COUNT = 6;
  /** Durée de la fenêtre hors tour (code 26 / 2.8.0) : 1,25 s sur horloge monotone. Source unique de la durée. */
  const SQUARE_WINDOW_MS = 1250;
  /** Quatre ou rien : le 2 joué pendant la révolution reste soumis à la contrainte (décision de Fahad). */
  const TWO_CLOSES_IN_REVOLUTION = false;
  function nowMs() {
    if (typeof performance !== 'undefined' && performance && typeof performance.now === 'function') return performance.now();
    return Date.now();
  }
  const LEVELS = ['FACILE', 'MOYEN', 'DIFFICILE', 'IMPOSSIBLE'];
  const LEVEL_LABELS = { FACILE: 'Facile', MOYEN: 'Moyen', DIFFICILE: 'Difficile', IMPOSSIBLE: 'Impossible' };

  function rankLabel(rank) {
    if (rank === 11) return 'V';
    if (rank === 12) return 'D';
    if (rank === 13) return 'R';
    if (rank === 14) return 'A';
    if (rank === 15) return '2';
    return String(rank);
  }
  function rankSpoken(rank) {
    if (rank === 11) return 'valet';
    if (rank === 12) return 'dame';
    if (rank === 13) return 'roi';
    if (rank === 14) return 'as';
    if (rank === 15) return 'deux';
    return String(rank);
  }
  function levelFromName(name) {
    if (name == null) return 'MOYEN';
    const n = String(name).trim();
    return LEVELS.indexOf(n) >= 0 ? n : 'MOYEN';
  }

  class Card {
    constructor(rank, suit, jokerId) {
      const jid = jokerId === undefined ? -1 : jokerId;
      if (suit === -1 ? (rank < 3 || rank > 15 || jid < 0 || jid > 3) : (rank < 3 || rank > 15 || suit < 0 || suit > 3 || jid !== -1)) {
        throw new Error('Carte hors jeu');
      }
      this.rank = rank; this.suit = suit; this.jokerId = jid; this.joker = suit === -1;
      this.key = this.joker ? 'J' + jid : rank + ':' + suit;
    }
    shortName() { return this.joker ? 'JOKER ' + SUIT_MARKS[this.jokerId] : rankLabel(this.rank) + SUIT_MARKS[this.suit]; }
    spokenName() { return this.joker ? 'joker ' + SUIT_NAMES[this.jokerId] : rankSpoken(this.rank) + ' de ' + SUIT_NAMES[this.suit]; }
  }

  function compareCards(a, b) {
    if (a.joker || b.joker) {
      if (a.joker !== b.joker) return a.joker ? 1 : -1;
      return a.jokerId - b.jokerId;
    }
    if (a.rank !== b.rank) return a.rank - b.rank;
    return a.suit - b.suit;
  }
  function sortHand(hand) { hand.sort(compareCards); return hand; }
  function hasCard(list, card) { for (const c of list) if (c.key === card.key) return true; return false; }
  function removeCard(list, card) { for (let i = 0; i < list.length; i++) if (list[i].key === card.key) { list.splice(i, 1); return true; } return false; }
  function cardFromKey(key) {
    if (key.charAt(0) === 'J') return new Card(3, -1, Number(key.charAt(1)));
    const p = key.split(':');
    return new Card(Number(p[0]), Number(p[1]));
  }
  function cleanPseudo(name) {
    if (name == null) return '';
    const trimmed = String(name).trim();
    return trimmed.length > 16 ? trimmed.slice(0, 16) : trimmed;
  }

  // --- Règles statiques (identiques à GameEngine.java) ------------------------------------------
  function isValidCombination(cards) {
    if (!cards || cards.length === 0 || cards.length > 4) return false;
    if (!cards[0]) return false;
    const seen = {};
    const rank = cards[0].rank;
    for (const card of cards) {
      if (!card || card.joker || card.rank !== rank || seen[card.key]) return false;
      seen[card.key] = true;
    }
    return true;
  }
  function beats(table, candidate) {
    if (!isValidCombination(candidate)) return false;
    if (!table || table.length === 0) return true;
    return isValidCombination(table) && table.length === candidate.length && candidate[0].rank > table[0].rank;
  }
  function isValidVariant(cards) {
    if (!cards || cards.length === 0 || cards.length > 4) return false;
    const seen = {};
    let rank = -1, natural = false;
    for (const c of cards) {
      if (!c || seen[c.key]) return false;
      seen[c.key] = true;
      if (!c.joker) { if (rank >= 0 && rank !== c.rank) return false; rank = c.rank; natural = true; }
    }
    return natural;
  }
  function effectiveRank(cards) {
    for (const c of cards) if (!c.joker) return c.rank;
    throw new Error('Joker sans rang naturel');
  }
  function variantBeats(table, candidate, reversed) {
    if (!isValidVariant(candidate)) return false;
    if (!table || table.length === 0) return true;
    if (!isValidVariant(table) || table.length !== candidate.length) return false;
    const a = effectiveRank(table), b = effectiveRank(candidate);
    return reversed ? b <= a : b >= a;
  }

  // --- BotBrain (portage direct) ----------------------------------------------------------------
  const JOKER_KEEP = 6.0, CARD_WEIGHT = 0.6, MEM_SCALE = 0.75;

  function bbGenerate(v) {
    const moves = [];
    const byRank = [];
    for (let r = 0; r <= 15; r++) byRank.push([]);
    const jokers = [];
    let totalNaturals = 0;
    for (const c of v.hand) {
      if (c.joker) jokers.push(c); else { byRank[c.rank].push(c); totalNaturals++; }
    }
    const required = v.table.length === 0 ? 0 : v.table.length;
    const minSize = required === 0 ? 1 : required;
    const maxSize = required === 0 ? 4 : required;
    const variant = v.ruleset === 'JOKER_REVOLUTION';
    const requiredRank = v.requiredRank || 0;
    for (let rank = 3; rank <= 15; rank++) {
      // Quatre ou rien : sous contrainte, seul le rang demandé est légal (sinon le bot passe).
      if (requiredRank > 0 && rank !== requiredRank) continue;
      const group = byRank[rank];
      if (group.length === 0) continue;
      if (v.table.length !== 0) {
        if (variant) {
          if (v.revolution ? rank > v.tableRank : rank < v.tableRank) continue;
        } else if (rank <= v.tableRank) continue;
      }
      for (let size = minSize; size <= maxSize; size++) {
        if (!variant) {
          if (group.length < size) continue;
          moves.push(bbMake(v, rank, group, size, 0, jokers, totalNaturals));
        } else {
          const maxJ = Math.min(jokers.length, size - 1);
          for (let j = 0; j <= maxJ; j++) {
            const n = size - j;
            if (n < 1 || n > group.length) continue;
            moves.push(bbMake(v, rank, group, n, j, jokers, totalNaturals));
          }
        }
      }
    }
    return moves;
  }
  function bbMake(v, rank, group, n, j, jokers, totalNaturals) {
    const m = { cards: [], rank, size: n + j, jokers: j, naturalsUsed: n, remainingOfRank: group.length - n };
    for (let i = 0; i < n; i++) m.cards.push(group[i]);
    for (let i = 0; i < j; i++) m.cards.push(jokers[i]);
    m.empties = m.cards.length === v.hand.length;
    m.orphans = !m.empties && n === totalNaturals && (jokers.length - j) > 0;
    m.toggles = false; m.closes = false; m.sanctionedFinish = false;
    if (v.ruleset === 'JOKER_REVOLUTION') {
      m.toggles = m.size === 4;
      const cumulative = (v.trickRankCounts ? (v.trickRankCounts[rank] || 0) : 0) + m.size;
      m.closes = m.toggles || cumulative >= 4 || (!v.revolution && rank === 15) || (v.revolution && rank === 3);
      m.sanctionedFinish = m.empties && rank === 15;
    }
    return m;
  }
  function bbFacile(pool, v) {
    let best = null;
    for (const m of pool) {
      if (best === null) { best = m; continue; }
      if (m.size !== best.size) { if (m.size < best.size) best = m; continue; }
      const a = bbWeakOrder(m, v), b = bbWeakOrder(best, v);
      if (a !== b) { if (a < b) best = m; continue; }
      if (m.jokers !== best.jokers && m.jokers < best.jokers) best = m;
    }
    return best;
  }
  function bbWeakOrder(m, v) { return v.revolution ? m.rank : 16 - m.rank; }
  function bbKeepValue(rank, revolution) { return revolution ? 16 - rank : rank - 2; }
  function bbScore(m, v) {
    const impossible = v.level === 'IMPOSSIBLE';
    const classic = v.ruleset === 'CLASSIC';
    let s = (classic ? 24.0 : 14.0) * m.size;
    const cost = m.naturalsUsed * bbKeepValue(m.rank, v.revolution) + m.jokers * JOKER_KEEP;
    s -= CARD_WEIGHT * cost;
    if (m.remainingOfRank > 0) {
      s -= m.remainingOfRank === 1 ? 4.0 : 1.5;
      if (m.size === 1) s -= 3.0;
    }
    if (m.empties) s += m.sanctionedFinish ? -100000.0 : 100000.0;
    if (m.closes && !m.empties) s += 14.0 + 1.2 * (v.hand.length - m.size);
    if (m.toggles && !m.empties) {
      let before = 0, after = 0;
      for (const c of v.hand) {
        if (hasCard(m.cards, c)) continue;
        if (c.joker) { before += JOKER_KEEP; after += JOKER_KEEP; }
        else { before += bbKeepValue(c.rank, v.revolution); after += bbKeepValue(c.rank, !v.revolution); }
      }
      s += (after - before) * 0.35;
    }
    if (impossible) s += classic ? MEM_SCALE * bbMemory(m, v) : 1.5 * bbEndgameMemory(m, v);
    return s;
  }
  function bbEndgameMemory(m, v) {
    const remaining = new Array(16).fill(0);
    for (let r = 3; r <= 15; r++) {
      let mine = 0;
      for (const c of v.hand) if (!c.joker && c.rank === r) mine++;
      remaining[r] = Math.max(0, 4 - v.playedByRank[r] - mine);
    }
    let beatable = false;
    for (let r = 3; r <= 15; r++) {
      const stronger = v.revolution ? r < m.rank : r > m.rank;
      if (stronger && remaining[r] >= m.size) { beatable = true; break; }
    }
    if (!beatable && m.size <= 2) {
      let jokersLeft = 0;
      for (let id = 0; id < 4; id++) if (!v.jokersPlayed[id]) jokersLeft++;
      for (const c of v.hand) if (c.joker) jokersLeft--;
      if (jokersLeft > 0) beatable = true;
    }
    let minOpp = 99;
    for (let seat = 0; seat < v.playerCount; seat++) {
      if (seat === v.mySeat || (seat < v.finished.length && v.finished[seat])) continue;
      minOpp = Math.min(minOpp, seat < v.cardCounts.length ? v.cardCounts[seat] : 99);
    }
    let s = 0;
    const lead = v.table.length === 0;
    if (!m.empties && lead && m.size === 1 && minOpp <= 1 && beatable) s -= 6.0;
    if (!m.empties && !beatable && lead && m.size >= 2) s += 3.0;
    return s;
  }
  function bbMemory(m, v) {
    let s = 0;
    const remaining = new Array(16).fill(0);
    for (let r = 3; r <= 15; r++) {
      let mine = 0;
      for (const c of v.hand) if (!c.joker && c.rank === r) mine++;
      remaining[r] = Math.max(0, 4 - v.playedByRank[r] - mine);
    }
    let beatable = false;
    for (let r = 3; r <= 15; r++) {
      const stronger = v.revolution ? r < m.rank : r > m.rank;
      if (stronger && remaining[r] >= m.size) { beatable = true; break; }
    }
    let activeOpponents = 0, minOpp = 99, maxOpp = 0;
    for (let seat = 0; seat < v.playerCount; seat++) {
      if (seat === v.mySeat) continue;
      if (seat < v.finished.length && v.finished[seat]) continue;
      const c = seat < v.cardCounts.length ? v.cardCounts[seat] : 0;
      activeOpponents++;
      minOpp = Math.min(minOpp, c);
      maxOpp = Math.max(maxOpp, c);
    }
    const allTooFew = activeOpponents > 0 && maxOpp < m.size;
    const lead = v.table.length === 0;
    const classic = v.ruleset === 'CLASSIC';
    if (!m.empties) {
      if (!beatable && (!classic || !lead || m.size >= 3)) s += lead ? 5.0 + 1.0 * m.size : 2.5;
      if (allTooFew) s += 5.0;
    }
    if (lead && m.size === 1 && minOpp <= 1 && beatable) s -= 8.0;
    if (!lead && minOpp <= 1 && beatable && !allTooFew) s -= 3.0;
    return s;
  }
  function botChoose(v) {
    if (!v || !v.hand || v.hand.length === 0) return null;
    const moves = bbGenerate(v);
    if (moves.length === 0) return null;
    const safe = [];
    for (const m of moves) if (!m.orphans) safe.push(m);
    const lead = v.table.length === 0;
    if (safe.length === 0) {
      if (!lead) return null;
      let spend = null;
      for (const m of moves) {
        if (spend === null || m.jokers > spend.jokers || (m.jokers === spend.jokers && m.size > spend.size)) spend = m;
      }
      return spend === null ? null : spend.cards;
    }
    if (v.level === 'FACILE') return bbFacile(safe, v).cards;
    let best = null, bestScore = -Number.MAX_VALUE;
    for (const m of safe) {
      const s = bbScore(m, v);
      if (s > bestScore) { bestScore = s; best = m; }
    }
    if (!lead && bestScore < 0.0) return null;
    return best === null ? null : best.cards;
  }

  // --- Moteur -----------------------------------------------------------------------------------
  class GameEngine {
    constructor(localPseudo, playerCount, ruleset, difficulty, seed) {
      if (playerCount < MIN_PLAYER_COUNT || playerCount > MAX_PLAYER_COUNT) throw new Error('Une table doit compter de 4 à 6 joueurs');
      let playerName = cleanPseudo(localPseudo);
      if (playerName === '') playerName = 'Joueur';
      this.javaRandom = seed === undefined ? null : new JavaRandom(seed);
      this.random = mulberry32((seed === undefined ? (Date.now() ^ Math.floor(Math.random() * 0x7fffffff)) : (seed * 2654435761)) >>> 0);
      this.ruleset = ruleset === 'JOKER_REVOLUTION' ? 'JOKER_REVOLUTION' : 'CLASSIC';
      this.botDifficulty = difficulty == null ? 'MOYEN' : levelFromName(difficulty);
      this.seatDifficulty = null;
      this.players = [{ name: playerName, bot: false, hand: [], finishPosition: 0 }];
      for (let seat = 1; seat < playerCount; seat++) this.players.push({ name: BOT_NAMES[seat - 1], bot: true, hand: [], finishPosition: 0 });
      this.publicPlayedNaturals = new Array(16 * 4).fill(false);
      this.publicPlayedJokers = new Array(4).fill(false);
      this.ranking = []; this.currentPlay = []; this.trickPlays = []; this.passedSeats = []; this.trickRankCounts = {};
      this.penalizedFinishers = []; this.currentPlayer = 0; this.trickOwner = -1; this.tricksCompleted = 0; this.cardsPlayed = 0;
      this.complete = false; this.stalled = false; this.roundNumber = 1; this.previousPlacesBySeat = null;
      this.pendingExchangeSeats = []; this.exchangeChoices = {}; this.received = {};
      this.revolution = false; this.revolutionSeat = -1; this.revolutionSerial = 0;
      // Compteurs d'événements (code 26) : jamais remis à zéro par une nouvelle manche.
      this.revolutionEndSerial = 0; this.presidentSerial = 0; this.presidentSeat = -1;
      this.fourOrNothingRank = 0;
      this.squareChanceRank = 0; this.squareChanceSize = 0; this.squareChanceTurnSeat = -1;
      this.squareChanceStillOpen = false; this.squareChanceSerial = 0; this.squareChanceDeadline = 0;
      this._squareClock = null;
      this._dealNewHand();
    }

    /** Table LAN : sièges fournis (hôte, invités, bots pour compléter). */
    static forTable(seatSpecs, ruleset, difficulty, seed) {
      const count = seatSpecs.length;
      const g = new GameEngine(seatSpecs[0].name, count, ruleset, difficulty, seed);
      for (let s = 0; s < count; s++) {
        g.players[s].name = cleanPseudo(seatSpecs[s].name) || ('Joueur ' + (s + 1));
        g.players[s].bot = !!seatSpecs[s].bot;
      }
      return g;
    }

    _dealNewHand() {
      const deck = [];
      for (let rank = 3; rank <= 15; rank++) for (let suit = 0; suit < 4; suit++) deck.push(new Card(rank, suit));
      if (this.ruleset === 'JOKER_REVOLUTION') for (let i = 0; i < 4; i++) deck.push(new Card(3, -1, i));
      if (this.javaRandom) {
        // Collections.shuffle(list, new Random(seed)) : i de size à 2, échange (i-1) avec nextInt(i).
        for (let i = deck.length; i > 1; i--) {
          const j = this.javaRandom.nextInt(i);
          const tmp = deck[i - 1]; deck[i - 1] = deck[j]; deck[j] = tmp;
        }
      } else {
        for (let i = deck.length - 1; i > 0; i--) {
          const j = Math.floor(this.random() * (i + 1));
          const tmp = deck[i]; deck[i] = deck[j]; deck[j] = tmp;
        }
      }
      for (const p of this.players) { p.hand = []; p.finishPosition = 0; }
      this.ranking = []; this.currentPlay = []; this.trickPlays = []; this.passedSeats = []; this.trickRankCounts = {};
      this.penalizedFinishers = []; this.trickOwner = -1; this.tricksCompleted = 0; this.cardsPlayed = 0;
      this.complete = false; this.stalled = false; this.received = {};
      this.publicPlayedNaturals = new Array(16 * 4).fill(false);
      this.publicPlayedJokers = new Array(4).fill(false);
      this.revolution = false; this.revolutionSeat = -1;
      this.fourOrNothingRank = 0; this.clearSquareChance(); this.squareChanceSerial = 0;
      const n = this.players.length;
      for (let i = 0; i < deck.length; i++) this.players[i % n].hand.push(deck[i]);
      for (const p of this.players) sortHand(p.hand);
      this.currentPlayer = this._openingLeaderForFreshHand();
    }

    _openingLeaderForFreshHand() {
      if (this.ruleset !== 'JOKER_REVOLUTION') return 0;
      for (let seat = 0; seat < this.players.length; seat++) {
        for (const card of this.players[seat].hand) if (!card.joker && card.rank === 12 && card.suit === 2) return seat;
      }
      return 0;
    }

    playerCount() { return this.players.length; }
    currentPlayerIndex() { return this.currentPlayer; }
    trickOwnerIndex() { return this.trickOwner; }
    isComplete() { return this.complete; }
    isStalled() { return this.stalled; }
    // Le numéro de manche est un champ (this.roundNumber), pas une méthode : la méthode s'appelle getRoundNumber().
    getRoundNumber() { return this.roundNumber; }
    isExchangePending() { return this.pendingExchangeSeats.length > 0; }
    isRevolution() { return this.revolution; }
    hasOpenTrick() { return this.currentPlay.length > 0; }
    publicPlayedCount(rank) {
      if (rank < 3 || rank > 15) return 0;
      let c = 0;
      for (let s = 0; s < 4; s++) if (this.publicPlayedNaturals[rank * 4 + s]) c++;
      return c;
    }
    publicJokerPlayed(id) { return id >= 0 && id < 4 && this.publicPlayedJokers[id]; }
    receivedCards(seat) { return this.received[seat] ? this.received[seat].slice() : []; }
    exchangeCount(seat) {
      if (this.pendingExchangeSeats.indexOf(seat) < 0 || this.exchangeChoices[seat]) return 0;
      return this._previousPlaceForSeat(seat) === 1 ? 2 : 1;
    }
    exchangeDonorSeat(seat) {
      if (!this.previousPlacesBySeat || seat < 0 || seat >= this.players.length) return -1;
      const count = this.players.length, place = this._previousPlaceForSeat(seat);
      if (place === 1) return this._seatForPreviousPlace(count);
      if (place === 2) return this._seatForPreviousPlace(count - 1);
      return -1;
    }
    levelFor(seat) {
      if (this.seatDifficulty && seat >= 0 && seat < this.seatDifficulty.length && this.seatDifficulty[seat]) return this.seatDifficulty[seat];
      return this.botDifficulty;
    }
    setSeatDifficultyForSimulation(seat, level) {
      if (seat < 0 || seat >= this.players.length) throw new Error('Siège hors table');
      if (!this.seatDifficulty) this.seatDifficulty = new Array(this.players.length).fill(null);
      this.seatDifficulty[seat] = level;
    }

    _rememberPlayed(card) {
      if (!card) return;
      if (card.joker) this.publicPlayedJokers[card.jokerId] = true;
      else if (card.rank >= 3 && card.rank <= 15 && card.suit >= 0 && card.suit <= 3) this.publicPlayedNaturals[card.rank * 4 + card.suit] = true;
    }

    canPlay(cards) {
      if (this.complete || this.stalled || this.isExchangePending()) return false;
      if (this.ruleset === 'CLASSIC' ? !isValidCombination(cards) : !isValidVariant(cards)) return false;
      const hand = this.players[this.currentPlayer].hand;
      for (const c of cards) if (!hasCard(hand, c)) return false;
      // Quatre ou rien (Joker & Révolution seulement) : sous contrainte, seul le rang demandé est jouable,
      // à la taille du pli (un joker qui copie ce rang compte comme ce rang).
      if (this.ruleset === 'JOKER_REVOLUTION' && this.fourOrNothingRank !== 0) {
        if (this.currentPlay.length === 0 || cards.length !== this.currentPlay.length) return false;
        return effectiveRank(cards) === this.fourOrNothingRank;
      }
      return this.ruleset === 'CLASSIC' ? beats(this.currentPlay, cards) : variantBeats(this.currentPlay, cards, this.revolution);
    }

    // --- Quatre ou rien (Joker & Révolution uniquement ; Classic inchangé) -------------------------
    constraintRank() { return this.ruleset === 'JOKER_REVOLUTION' ? this.fourOrNothingRank : 0; }
    constraintSize() { return this.constraintRank() === 0 ? 0 : this.currentPlay.length; }
    hasConstraint() { return this.ruleset === 'JOKER_REVOLUTION' && this.fourOrNothingRank !== 0 && this.currentPlay.length > 0; }
    closesForConstraint(rank) {
      if (this.ruleset === 'CLASSIC') return true;
      // Le 2 (ordre normal) et le 3 (révolution) ferment déjà le pli, le carré aussi ; seul le 2 joué
      // pendant la révolution dépend du drapeau TWO_CLOSES_IN_REVOLUTION.
      return TWO_CLOSES_IN_REVOLUTION && this.revolution && rank === 15;
    }

    // --- Fenêtre hors tour 1,25 s (code 26) : dernière carte ou dernière paire qui ferme le carré ---
    /** Durée de la fenêtre (ms) : source unique, 1 250 ms. */
    squareWindowMs() { return SQUARE_WINDOW_MS; }
    /** Horloge monotone (ms) de l'échéance ; performance.now() par défaut, remplaçable par les tests. */
    squareNowMs() { return this._squareClock ? this._squareClock() : nowMs(); }
    /** Tests uniquement : remplace l'horloge monotone (aucune attente réelle). */
    setSquareClockForTest(clock) { this._squareClock = typeof clock === 'function' ? clock : null; }
    isSquareChanceOpen() { return this.squareChanceRank !== 0; }
    /** Échéance monotone (ms) de la fenêtre ouverte, ou 0 si aucune fenêtre n'est ouverte. */
    squareChanceDeadlineMs() { return this.squareChanceRank !== 0 ? this.squareChanceDeadline : 0; }
    /** Durée totale annoncée de la fenêtre (ms) : 1 250 ms, ou 0 si aucune fenêtre n'est ouverte. */
    squareChanceDurationMs() { return this.squareChanceRank !== 0 ? SQUARE_WINDOW_MS : 0; }
    /** Siège Président désigné dans la manche en cours (place #1), ou -1. */
    currentPresidentSeat() {
      for (let seat = 0; seat < this.players.length; seat++) {
        if (this.players[seat].finishPosition === 1 && this.ranking.indexOf(this.players[seat]) >= 0) return seat;
      }
      return this.presidentSeat >= 0 && this.presidentSeat < this.players.length ? this.presidentSeat : -1;
    }
    squareChanceSeats() {
      const seats = [];
      if (!this._squareWindowUnexpired()) return seats;
      for (let seat = 0; seat < this.players.length; seat++) {
        if (!this._isActive(seat)) continue;
        if (this.squareClosingCards(seat) !== null) seats.push(seat);
      }
      return seats;
    }
    squareClosingCards(seat) {
      if (!this._squareWindowUnexpired() || seat < 0 || seat >= this.players.length || !this._isActive(seat)) return null;
      return closingCardsFromHand(this.players[seat].hand, this.squareChanceRank, this.squareChanceSize);
    }
    _maybeOpenSquareChance(rank) {
      this.clearSquareChance();
      if (this.complete || this.stalled || this.isExchangePending() || this.currentPlay.length === 0 || rank < 3 || rank > 15) return;
      let onTable;
      if (this.ruleset === 'JOKER_REVOLUTION') onTable = this.trickRankCounts[rank] || 0;
      else { onTable = 0; for (const card of this.currentPlay) if (!card.joker && card.rank === rank) onTable++; }
      let need;
      if (onTable === 3) need = 1;
      else if (onTable === 2) need = 2;
      else return;
      this.squareChanceRank = rank; this.squareChanceSize = need;
      this.squareChanceTurnSeat = this.currentPlayer; this.squareChanceStillOpen = true;
      this.squareChanceDeadline = this.squareNowMs() + SQUARE_WINDOW_MS;
      if (this.squareChanceSeats().length === 0) { this.clearSquareChance(); return; }
      this.squareChanceSerial++;
    }
    clearSquareChance() {
      this.squareChanceRank = 0; this.squareChanceSize = 0; this.squareChanceTurnSeat = -1;
      this.squareChanceStillOpen = false; this.squareChanceDeadline = 0;
    }
    /**
     * Temps restant (ms) avant l'expiration, borné à [0, 1 250] ; 0 si aucune fenêtre n'est ouverte.
     * Si l'échéance est atteinte, la fenêtre est refermée ici (expiration automatique, sans pénalité).
     */
    squareChanceRemainingMs() {
      if (this.squareChanceRank === 0) return 0;
      const remaining = this.squareChanceDeadline - this.squareNowMs();
      if (remaining <= 0) { this.clearSquareChance(); return 0; }
      return Math.min(SQUARE_WINDOW_MS, Math.ceil(remaining));
    }
    /** Alias historique (v5) de squareChanceRemainingMs(). */
    squareRemainingMs() { return this.squareChanceRemainingMs(); }
    /** Faux dès que l'échéance monotone est atteinte (expiration automatique, sans pénalité). */
    _squareWindowUnexpired() {
      if (this.squareChanceRank === 0) return false;
      if (this.squareNowMs() < this.squareChanceDeadline) return true;
      this.clearSquareChance();
      return false;
    }
    /** Fenêtre encore ouverte pour le tour normal : ni jouée ni passée, manche en cours, échéance non atteinte. */
    isSquareChanceLive() {
      return this.squareChanceStillOpen && !this.complete && !this.stalled && this._squareWindowUnexpired();
    }
    /** Délai écoulé : la fenêtre se ferme sans pénalité, la partie reprend normalement. */
    expireSquareChance() { this.clearSquareChance(); }
    canPlayOutOfTurn(seat, cards) {
      if (!this.isSquareChanceLive() || this.complete || this.stalled || this.isExchangePending()) return false;
      if (seat < 0 || seat >= this.players.length || !this._isActive(seat)) return false;
      const closing = this.squareClosingCards(seat);
      if (closing === null || !cards || cards.length !== closing.length) return false;
      const wanted = {};
      for (const c of closing) wanted[c.key] = true;
      for (const c of cards) { if (!c || !wanted[c.key]) return false; delete wanted[c.key]; }
      return Object.keys(wanted).length === 0;
    }
    /**
     * Pose hors tour de la dernière carte ou de la dernière paire qui ferme le carré (1,25 s).
     * Le carré complète le pli : le pli se ferme aussitôt, en Classic comme en Joker & Révolution,
     * sans basculer la révolution. Le joueur qui a fermé le carré ouvre le pli suivant, sauf s'il est sorti.
     */
    playOutOfTurnSquare(seat, cards) {
      if (!this.canPlayOutOfTurn(seat, cards)) throw new Error('Coup hors tour non autorisé');
      const player = this.players[seat];
      const played = cards.slice();
      const eff = this.squareChanceRank;
      const sanctionedCandidate = this.ruleset === 'JOKER_REVOLUTION' && eff === 15;
      this.clearSquareChance();
      for (const card of played) removeCard(player.hand, card);
      if (this.ruleset === 'JOKER_REVOLUTION') this.trickRankCounts[eff] = (this.trickRankCounts[eff] || 0) + played.length;
      this.currentPlay = played.slice();
      this.trickPlays.push({ seat, cards: played.slice() });
      this.trickOwner = seat;
      this.passedSeats = [];
      this.cardsPlayed += played.length;
      for (const card of played) this._rememberPlayed(card);
      let finishedNow = false, sanctionedFinish = false;
      if (player.hand.length === 0) {
        sanctionedFinish = sanctionedCandidate;
        if (sanctionedFinish) this._assignSanctionedFinish(player);
        else { player.finishPosition = this._lowestAvailableFinishPosition(); this._addToRanking(player); }
        finishedNow = true;
        if (this.ranking.length === this.players.length - 1) {
          for (const other of this.players) {
            if (other.finishPosition === 0) { other.finishPosition = this._lowestAvailableFinishPosition(); this._addToRanking(other); break; }
          }
          this.complete = true;
          for (const p of this.players) p.hand = [];
          this.currentPlay = []; this.trickPlays = []; this.passedSeats = []; this.trickRankCounts = {}; this.trickOwner = -1;
          this.fourOrNothingRank = 0;
        }
      }
      // Code 26 : un finisseur hors tour qui devient Président (fin légitime, ni 2 ni joker) ferme le pli
      // et déclenche la couronne ; le pli est de toute façon fermé par un carré hors tour.
      let presidentClosedTrick = false;
      if (!this.complete) {
        this._closeTrick();
        presidentClosedTrick = this.ruleset === 'JOKER_REVOLUTION' && finishedNow && !sanctionedFinish && player.finishPosition === 1;
      }
      this.clearSquareChance();
      if (finishedNow && !sanctionedFinish && player.finishPosition === 1) {
        this.presidentSeat = seat;
        this.presidentSerial++;
      }
      return { played: true, passed: false, trickClosed: true, playerFinished: finishedNow, roundFinished: this.complete,
        squareClosed: true, progressiveSquare: true, sanctionedFinish, playedCards: played.slice(), outOfTurn: true, presidentClosedTrick };
    }

    canPassCurrent() {
      if (this.complete || this.stalled || this.isExchangePending()) return false;
      if (this.currentPlay.length > 0) return true;
      if (this.ruleset !== 'JOKER_REVOLUTION' || this.trickOwner !== -1) return false;
      const level = this.levelFor(this.currentPlayer);
      if (level !== 'MOYEN') return botChoose(this._botView(this.players[this.currentPlayer], level)) === null;
      return this._findVariantCandidate(this.players[this.currentPlayer], 0) === null;
    }

    playCurrent(cards) {
      if (!this.canPlay(cards)) throw new Error('Combinaison non autorisée');
      // Le joueur dont c'était le tour pose avant la fin du délai : sa pose est prioritaire, la fenêtre se referme.
      this.clearSquareChance();
      const player = this.players[this.currentPlayer];
      const beforeRevolution = this.revolution;
      const eff = this.ruleset === 'CLASSIC' ? cards[0].rank : effectiveRank(cards);
      const hadPrevious = this.currentPlay.length > 0;
      const previousRank = hadPrevious ? (this.ruleset === 'CLASSIC' ? this.currentPlay[0].rank : effectiveRank(this.currentPlay)) : -1;
      const previousSize = this.currentPlay.length;
      const singleTurnSquare = this.ruleset === 'JOKER_REVOLUTION' && cards.length === 4;
      let containsJoker = false;
      for (const card of cards) if (card && card.joker) containsJoker = true;
      let rankCount = 0;
      if (this.ruleset === 'JOKER_REVOLUTION') {
        rankCount = (this.trickRankCounts[eff] || 0) + cards.length;
        this.trickRankCounts[eff] = rankCount;
      }
      const progressiveSquare = this.ruleset === 'JOKER_REVOLUTION' && !singleTurnSquare && rankCount >= 4;
      const squareClosed = singleTurnSquare || progressiveSquare;
      const variantClose = this.ruleset === 'JOKER_REVOLUTION' && (squareClosed || (!beforeRevolution && eff === 15) || (beforeRevolution && eff === 3));
      for (const card of cards) removeCard(player.hand, card);
      if (this.currentPlay.length === 0) this.trickPlays = [];
      this.currentPlay = cards.slice();
      this.trickPlays.push({ seat: this.currentPlayer, cards: cards.slice() });
      this.trickOwner = this.currentPlayer;
      this.passedSeats = [];
      this.cardsPlayed += cards.length;
      for (const card of cards) this._rememberPlayed(card);

      let finishedNow = false, sanctionedFinish = false;
      if (player.hand.length === 0) {
        sanctionedFinish = this.ruleset === 'JOKER_REVOLUTION' && eff === 15;
        if (sanctionedFinish) this._assignSanctionedFinish(player);
        else { player.finishPosition = this._lowestAvailableFinishPosition(); this._addToRanking(player); }
        finishedNow = true;
        if (this.ranking.length === this.players.length - 1) {
          for (const other of this.players) {
            if (other.finishPosition === 0) { other.finishPosition = this._lowestAvailableFinishPosition(); this._addToRanking(other); break; }
          }
          this.complete = true;
          for (const p of this.players) p.hand = [];
          this.currentPlay = []; this.trickPlays = []; this.passedSeats = []; this.trickRankCounts = {}; this.trickOwner = -1;
          this.fourOrNothingRank = 0;
        }
      }
      // Code 26 (Joker & Révolution uniquement) : quand un joueur pose ses dernières cartes correctement
      // (ni un 2, qui en fait le Trou du Cul et laisse la manche continuer ; ni une carte joker) et
      // devient ainsi Président — dès la première manche — le pli se ferme immédiatement, aucune
      // fenêtre hors tour ne s'ouvre, et le prochain siège actif +1 (sens horaire, sortis sautés)
      // ouvre le pli suivant. La Révolution n'inverse jamais le sens du tour. En Classic, rien ne change.
      // Seul le finisseur qui DEVIENT Président (place #1) ferme le pli.
      const presidentClosedTrick = this.ruleset === 'JOKER_REVOLUTION' && finishedNow && !sanctionedFinish
        && !containsJoker && !this.complete && player.finishPosition === 1;
      if (!this.complete && variantClose) {
        if (singleTurnSquare) {
          this.revolution = !beforeRevolution;
          if (this.revolution) { this.revolutionSeat = this.currentPlayer; this.revolutionSerial++; }
          else { this.revolutionSeat = -1; this.revolutionEndSerial++; }
        }
        if (this.currentPlay.length > 0) this._closeTrick();
      } else if (presidentClosedTrick) {
        // Le finisseur est sorti : _closeTrick choisit _nextActive(trickOwner), prochain actif +1 horaire.
        this._closeTrick();
      }
      if (!this.complete && !variantClose && !presidentClosedTrick) this.currentPlayer = this._nextActive(this.currentPlayer);
      // Quatre ou rien : la contrainte naît quand le coup non fermant répète exactement le rang effectif
      // et la taille du coup précédent (joker copiant ce rang compris). Une passe ou une fermeture l'efface.
      if (this.ruleset === 'CLASSIC' || this.complete || variantClose || presidentClosedTrick) {
        this.fourOrNothingRank = 0;
      } else if (hadPrevious && previousSize === cards.length && previousRank === eff && !this.closesForConstraint(eff)) {
        this.fourOrNothingRank = eff;
      } else {
        this.fourOrNothingRank = 0;
      }
      if (!this.complete && !variantClose && !presidentClosedTrick) this._maybeOpenSquareChance(eff);
      // Président désigné : le finisseur légitime (non sanctionné) qui vient d'obtenir la place #1.
      if (finishedNow && !sanctionedFinish && player.finishPosition === 1) {
        this.presidentSeat = this.players.indexOf(player);
        this.presidentSerial++;
      }
      return { played: true, passed: false, trickClosed: variantClose || presidentClosedTrick, playerFinished: finishedNow, roundFinished: this.complete,
        squareClosed, progressiveSquare, sanctionedFinish, playedCards: cards.slice(), outOfTurn: false, presidentClosedTrick };
    }

    passCurrent() {
      if (!this.canPassCurrent()) throw new Error('Passe non autorisée');
      // Une passe ne change pas la table : la fenêtre reste ouverte jusqu'à son terme, sauf si le
      // détenteur lui-même passe (il renonce à sa carte, la fenêtre se referme).
      const passingSeat = this.currentPlayer;
      if (this.isSquareChanceLive() && this.squareClosingCards(passingSeat) !== null) this.clearSquareChance();
      if (this.passedSeats.indexOf(passingSeat) < 0) this.passedSeats.push(passingSeat);
      if (this.currentPlay.length === 0) {
        if (this._allActiveOtherThanOwnerPassed()) this.stalled = true;
        else this.currentPlayer = this._nextActive(this.currentPlayer);
        return { played: false, passed: true, trickClosed: false, playerFinished: false, roundFinished: false, playedCards: [], outOfTurn: false };
      }
      const closed = this._allActiveOtherThanOwnerPassed();
      if (closed) this._closeTrick();
      else {
        // Quatre ou rien : dès qu'un joueur passe, la contrainte tombe pour le suivant.
        this.fourOrNothingRank = 0;
        this.currentPlayer = this._nextActive(this.currentPlayer);
      }
      return { played: false, passed: true, trickClosed: closed, playerFinished: false, roundFinished: this.complete, playedCards: [], outOfTurn: false };
    }

    _allActiveOtherThanOwnerPassed() {
      for (let seat = 0; seat < this.players.length; seat++) {
        if (seat === this.trickOwner || this.players[seat].finishPosition > 0) continue;
        if (this.passedSeats.indexOf(seat) < 0) return false;
      }
      return true;
    }
    _closeTrick() {
      this.clearSquareChance();
      this.tricksCompleted++;
      this.passedSeats = [];
      const nextLeader = this._isActive(this.trickOwner) ? this.trickOwner : this._nextActive(this.trickOwner);
      this.currentPlay = []; this.trickRankCounts = {}; this.fourOrNothingRank = 0; this.trickOwner = -1;
      this.currentPlayer = nextLeader;
    }
    _isActive(seat) { return seat >= 0 && seat < this.players.length && this.players[seat].finishPosition === 0; }
    _nextActive(afterSeat) {
      for (let step = 1; step <= this.players.length; step++) {
        const candidate = (afterSeat + step) % this.players.length;
        if (this._isActive(candidate)) return candidate;
      }
      return afterSeat;
    }
    _lowestAvailableFinishPosition() {
      for (let position = 1; position <= this.players.length; position++) {
        let used = false;
        for (const p of this.players) if (p.finishPosition === position) { used = true; break; }
        if (!used) return position;
      }
      throw new Error('Aucune place disponible');
    }
    _addToRanking(player) {
      if (this.ranking.indexOf(player) < 0) this.ranking.push(player);
      this.ranking.sort((a, b) => a.finishPosition - b.finishPosition);
    }
    _assignSanctionedFinish(player) {
      this.penalizedFinishers.push(player);
      const seatCount = this.players.length;
      for (let i = 0; i < this.penalizedFinishers.length; i++) {
        const penalized = this.penalizedFinishers[this.penalizedFinishers.length - 1 - i];
        penalized.finishPosition = seatCount - i;
      }
      this._addToRanking(player);
    }

    _botView(player, level) {
      const seat = this.players.indexOf(player);
      const v = { ruleset: this.ruleset, level, revolution: this.revolution, mySeat: seat, playerCount: this.players.length,
        hand: player.hand.slice(), table: this.currentPlay.slice(), tableRank: this.currentPlay.length === 0 ? -1 : effectiveRank(this.currentPlay),
        requiredRank: this.constraintRank(),
        trickRankCounts: Object.assign({}, this.trickRankCounts), passedSeats: this.passedSeats.slice(), ownerSeat: this.trickOwner,
        cardCounts: [], finished: [], playedByRank: new Array(16).fill(0), jokersPlayed: this.publicPlayedJokers.slice() };
      for (let i = 0; i < this.players.length; i++) { v.cardCounts.push(this.players[i].hand.length); v.finished.push(this.players[i].finishPosition > 0); }
      for (let rank = 3; rank <= 15; rank++) v.playedByRank[rank] = this.publicPlayedCount(rank);
      return v;
    }

    playAutomatedTurn() {
      if (this.complete || this.stalled || this.isExchangePending()) throw new Error('La manche n’est pas prête à jouer');
      const player = this.players[this.currentPlayer];
      const level = this.levelFor(this.currentPlayer);
      if (level !== 'MOYEN') {
        const chosen = botChoose(this._botView(player, level));
        if (chosen !== null) return this.playCurrent(chosen);
        if (this.canPassCurrent()) return this.passCurrent();
        const fallback = this._findVariantCandidate(player, this.currentPlay.length === 0 ? 0 : this.currentPlay.length);
        return fallback === null ? this.passCurrent() : this.playCurrent(fallback);
      }
      if (this.ruleset === 'JOKER_REVOLUTION') {
        const candidate = this._findVariantCandidate(player, this.currentPlay.length === 0 ? 0 : this.currentPlay.length);
        return candidate === null ? this.passCurrent() : this.playCurrent(candidate);
      }
      if (this.currentPlay.length === 0) return this.playCurrent([player.hand[0]]);
      const count = this.currentPlay.length;
      const tableRank = this.currentPlay[0].rank;
      // Quatre ou rien : sous contrainte, seul le rang demandé peut être posé (sinon le bot passe).
      const firstRank = this.fourOrNothingRank !== 0 ? this.fourOrNothingRank : tableRank + 1;
      const lastRank = this.fourOrNothingRank !== 0 ? this.fourOrNothingRank : 15;
      for (let rank = firstRank; rank <= lastRank; rank++) {
        const candidate = [];
        for (const card of player.hand) if (card.rank === rank) candidate.push(card);
        if (candidate.length >= count) return this.playCurrent(candidate.slice(0, count));
      }
      return this.passCurrent();
    }

    _findVariantCandidate(player, requiredSize) {
      let ranks = [];
      for (let rank = 3; rank <= 15; rank++) ranks.push(rank);
      if (this.revolution) ranks.reverse();
      const requiredRank = this.constraintRank();
      if (requiredRank > 0) ranks = [requiredRank];
      const jokers = [];
      let naturalTotal = 0;
      for (const card of player.hand) { if (card.joker) jokers.push(card); else naturalTotal++; }
      const minSize = requiredSize === 0 ? 1 : requiredSize;
      const maxSize = requiredSize === 0 ? 4 : requiredSize;
      let fallback = null, jokerSpender = null, jokerSpenderUse = 0;
      for (const rank of ranks) {
        const naturals = [];
        for (const card of player.hand) if (!card.joker && card.rank === rank) naturals.push(card);
        if (naturals.length === 0) continue;
        for (let size = minSize; size <= maxSize; size++) {
          const naturalCount = Math.min(size, naturals.length);
          if (naturalCount + jokers.length < size) continue;
          const jokerUse = size - naturalCount;
          const candidate = naturals.slice(0, naturalCount);
          for (let i = 0; i < jokerUse; i++) candidate.push(jokers[i]);
          if (!this.canPlay(candidate)) continue;
          const orphansJokers = naturalCount === naturalTotal && jokerUse < jokers.length;
          if (orphansJokers) { if (fallback === null) fallback = candidate; continue; }
          if (requiredSize === 0 && jokerUse > 0) {
            if (jokerUse > jokerSpenderUse) { jokerSpender = candidate; jokerSpenderUse = jokerUse; }
            continue;
          }
          if (requiredSize === 0 && jokerSpender !== null) continue;
          return candidate;
        }
      }
      if (jokerSpender !== null) return jokerSpender;
      return requiredSize === 0 ? fallback : null;
    }

    startNextRound() {
      if (!this.complete || this.ranking.length !== this.players.length) throw new Error('La manche doit être terminée');
      this.previousPlacesBySeat = new Array(this.players.length).fill(0);
      for (const p of this.ranking) this.previousPlacesBySeat[this.players.indexOf(p)] = p.finishPosition;
      this.roundNumber++;
      this._dealNewHand();
      this.revolution = false; this.revolutionSeat = -1; this.revolutionSerial = 0;
      const president = this._seatForPreviousPlace(1);
      const vicePresident = this._seatForPreviousPlace(2);
      const viceTrou = this._seatForPreviousPlace(this.players.length - 1);
      const trou = this._seatForPreviousPlace(this.players.length);
      this._moveHighestCards(trou, president, 2);
      this._moveHighestCards(viceTrou, vicePresident, 1);
      this.pendingExchangeSeats = [president, vicePresident];
      this.exchangeChoices = {};
      for (const seat of this.pendingExchangeSeats.slice()) {
        if (this.players[seat].bot) {
          const count = seat === president ? 2 : 1;
          this.submitExchange(seat, this.botExchangeChoice(seat, count));
        }
      }
    }

    botExchangeChoice(seat, count) {
      const bot = this.players[seat];
      const hand = bot.hand;
      const level = this.levelFor(seat);
      if (level === 'MOYEN') return hand.slice(0, count);
      const naturals = [], jokers = [];
      for (const c of hand) { if (c.joker) jokers.push(c); else naturals.push(c); }
      if (naturals.length < count) return hand.slice(0, count);
      const choice = [];
      if (level === 'FACILE') {
        for (let i = 0; i < count; i++) choice.push(naturals[naturals.length - 1 - i]);
        return choice;
      }
      const candidates = [];
      for (let i = naturals.length - 1; i >= 0; i--) {
        const c = naturals[i];
        let same = 0;
        for (const o of naturals) if (o.rank === c.rank) same++;
        if (same >= 3) continue;
        candidates.push(c);
      }
      if (candidates.length < count) {
        for (let i = naturals.length - 1; i >= 0 && candidates.length < count; i--) {
          const c = naturals[i];
          if (!hasCard(candidates, c)) candidates.push(c);
        }
      }
      for (let i = 0; i < count && i < candidates.length; i++) choice.push(candidates[i]);
      return choice;
    }

    submitExchange(seat, cards) {
      const required = this.exchangeCount(seat);
      const hand = this.players[seat].hand;
      let ok = required !== 0 && cards && cards.length === required;
      if (ok) {
        const seen = {};
        for (const c of cards) { if (seen[c.key] || !hasCard(hand, c)) { ok = false; break; } seen[c.key] = true; }
      }
      if (!ok) throw new Error('Sélection d’échange invalide');
      this.exchangeChoices[seat] = cards.slice();
      if (this.pendingExchangeSeats.every((s) => !!this.exchangeChoices[s])) this._finishExchange();
    }
    _finishExchange() {
      this._transferChosenCards(this._seatForPreviousPlace(1), this._seatForPreviousPlace(this.players.length));
      this._transferChosenCards(this._seatForPreviousPlace(2), this._seatForPreviousPlace(this.players.length - 1));
      for (const p of this.players) sortHand(p.hand);
      this.pendingExchangeSeats = [];
      this.exchangeChoices = {};
      this.currentPlayer = this.ruleset === 'JOKER_REVOLUTION' ? this._seatForPreviousPlace(this.players.length) : 0;
    }
    _transferChosenCards(giverSeat, receiverSeat) {
      const giver = this.players[giverSeat], receiver = this.players[receiverSeat];
      const chosen = this.exchangeChoices[giverSeat];
      for (const card of chosen) if (!removeCard(giver.hand, card)) throw new Error('Carte d’échange absente');
      for (const card of chosen) receiver.hand.push(card);
    }
    _moveHighestCards(fromSeat, toSeat, count) {
      const from = this.players[fromSeat], to = this.players[toSeat];
      sortHand(from.hand);
      for (let i = 0; i < count; i++) {
        const card = from.hand.pop();
        to.hand.push(card);
        if (!this.received[toSeat]) this.received[toSeat] = [];
        this.received[toSeat].push(card);
      }
      sortHand(to.hand);
    }
    _seatForPreviousPlace(place) {
      for (let seat = 0; seat < this.previousPlacesBySeat.length; seat++) if (this.previousPlacesBySeat[seat] === place) return seat;
      throw new Error('Classement précédent invalide');
    }
    _previousPlaceForSeat(seat) {
      if (!this.previousPlacesBySeat || seat < 0 || seat >= this.previousPlacesBySeat.length) return 0;
      return this.previousPlacesBySeat[seat];
    }
  }

  // --- Barème et rôles (ScoreBoard.java) --------------------------------------------------------
  function pointsForPlace(place, playerCount) {
    if (place === 1) return 2;
    if (place === 2) return 1;
    if (place === playerCount) return -2;
    if (place === playerCount - 1) return -1;
    return 0;
  }
  function roleLabel(place, playerCount) {
    if (place === 1) return 'Président';
    if (place === playerCount) return 'Trou du Cul';
    if (place === 2) return 'Vice-président';
    if (place === playerCount - 1) return 'Vice-trou du Cul';
    return place === 3 ? 'Citoyen' : 'Citoyenne';
  }
  function signed(value) {
    if (value > 0) return '+' + value;
    if (value < 0) return '−' + Math.abs(value);
    return '0';
  }

  // --- Textes (GameStatusFormatter.java) --------------------------------------------------------
  /** Combinaison manquante pour fermer le carré (rang, taille 1 ou 2) dans une main donnée, ou null. */
  function closingCardsFromHand(hand, rank, need) {
    if (!hand || rank < 3 || rank > 15) return null;
    if (need < 1 || need > 2) return null;
    const naturals = [], jokers = [];
    for (const card of hand) {
      if (!card) continue;
      if (card.joker) jokers.push(card);
      else if (card.rank === rank) naturals.push(card);
    }
    if (need === 1) return naturals.length === 0 ? null : [naturals[0]];
    if (naturals.length === 0) return null;
    if (naturals.length >= 2) return [naturals[0], naturals[1]];
    if (jokers.length > 0) return [naturals[0], jokers[0]];
    return null;
  }
  /** Rang demandé avec son article : « un 4 », « une Dame », « un As », « un 2 ». */
  function constraintRankLabel(rank) {
    if (rank === 12) return 'une Dame';
    if (rank === 11) return 'un Valet';
    if (rank === 13) return 'un Roi';
    if (rank === 14) return 'un As';
    if (rank === 15) return 'un 2';
    return 'un ' + rank;
  }
  function constraintRequested(rank) { return 'Quatre ou rien : ' + constraintRankLabel(rank) + ' est demandé.'; }
  function constraintTurnMessage(rank, localTurn, currentName) {
    const label = constraintRankLabel(rank);
    if (localTurn) return 'Quatre ou rien : jouez ' + label + ' ou passez.';
    const name = !currentName ? 'Le joueur suivant' : currentName;
    return 'Quatre ou rien : ' + name + ' doit jouer ' + label + ' ou passer.';
  }
  /** Consigne personnelle quand le joueur local détient la combinaison qui ferme le carré (1,25 s). */
  function squareLocalMessage(closing, localTurn) {
    if (!closing || closing.length === 0) return '';
    const cards = joinCards(closing);
    const pair = closing.length === 2;
    if (localTurn) return 'Carré : posez ' + cards + (pair ? ' (dernière paire)' : ' (dernière carte)') + ' dans les 1,25 s.';
    return 'Hors tour : posez ' + cards + ' pour fermer le carré (1,25 s).';
  }
  function squareOpenMessage(size) {
    return size === 2 ? 'Carré ouvert : une dernière paire peut le fermer hors tour (1,25 s).'
      : 'Carré ouvert : une dernière carte peut le fermer hors tour (1,25 s).';
  }
  /** Message d'une pose hors tour (carré fermé par un autre joueur que celui dont c'était le tour). */
  function outOfTurnMessage(game, actorSeat, result) {
    if (!game || !result || !result.played || !result.outOfTurn) return '';
    const local = actorSeat === 0;
    const actorName = local ? 'Vous' : game.players[actorSeat].name;
    const head = (local ? 'Vous posez ' : actorName + ' pose ') + joinCards(result.playedCards)
      + ' hors tour : le carré est fermé, le pli est fermé.';
    if (game.complete) return head;
    const leader = game.players[game.currentPlayer] ? game.players[game.currentPlayer].name : '';
    const sameActor = local && game.currentPlayer === actorSeat;
    return head + (sameActor ? ' Vous ouvrez le suivant.' : ' ' + leader + ' ouvre le suivant.');
  }
  function localHandLabel(player) {
    if (!player) return 'VOTRE MAIN';
    if (player.finishPosition > 0) return 'VOTRE RANG  ·  #' + player.finishPosition;
    const n = player.hand.length;
    return 'VOTRE MAIN  ·  ' + n + (n === 1 ? ' carte' : ' cartes');
  }
  function openingMessage(game) {
    if (!game) return '';
    const leader = game.players[game.currentPlayer];
    const name = leader ? leader.name : 'Joueur';
    if (game.ruleset === 'JOKER_REVOLUTION') return 'Premier pli ouvert par ' + name + '. Le tour suit le sens horaire.';
    return 'À vous d’entamer. Le tour suit le sens horaire.';
  }
  function joinCards(cards) {
    if (!cards || cards.length === 0) return '';
    const out = [];
    for (let i = 0; i < cards.length; i++) if (cards[i]) out.push(cards[i].shortName());
    if (out.length <= 1) return out.join('');
    return out.slice(0, -1).join(', ') + ' et ' + out[out.length - 1];
  }
  function turnMessage(game, actorSeat, result) {
    if (!game || !result || !result.played) return '';
    const local = actorSeat === 0;
    const actorName = local ? 'Vous' : game.players[actorSeat].name;
    const head = (local ? 'Vous jouez ' : actorName + ' joue ') + joinCards(result.playedCards) + '.';
    if (game.complete) return head;
    if (!result.trickClosed) {
      // Quatre ou rien : le coup vient de créer (ou d'entretenir) la contrainte pour le siège suivant.
      if (game.hasConstraint()) return head + ' ' + constraintRequested(game.constraintRank());
      return head;
    }
    const leader = game.players[game.currentPlayer] ? game.players[game.currentPlayer].name : '';
    const sameActor = local && game.currentPlayer === actorSeat;
    let tail;
    if (result.progressiveSquare) {
      tail = sameActor ? 'Carré complété : le pli est fermé, vous ouvrez le suivant.' : 'Carré complété : le pli est fermé. ' + leader + ' ouvre le suivant.';
    } else if (result.squareClosed) {
      tail = 'Carré : le pli est fermé' + (game.revolution ? ' et la révolution est activée.' : ' et la révolution prend fin.')
        + (sameActor ? ' Vous ouvrez le suivant.' : ' ' + leader + ' ouvre le suivant.');
    } else if (result.presidentClosedTrick) {
      // Code 26, Joker & Révolution uniquement : le finisseur légitime devient Président et ferme le pli.
      tail = 'Président : le pli est fermé' + (sameActor ? ', vous ouvrez le suivant.' : '. ' + leader + ' ouvre le suivant.');
    } else {
      let rank = -1;
      for (const card of result.playedCards) if (card && !card.joker) { rank = card.rank; break; }
      let closer = 'Le pli est fermé';
      if (game.ruleset === 'JOKER_REVOLUTION' && rank === 15) closer = 'Le 2 ferme le pli';
      else if (game.ruleset === 'JOKER_REVOLUTION' && rank === 3) closer = 'Le 3 ferme le pli';
      tail = closer + (sameActor ? ' : vous ré-entamez.' : ' : ' + leader + ' ré-entame.');
    }
    return head + ' ' + tail;
  }
  function passTurnMessage(game, actorSeat, result) {
    const local = actorSeat === 0;
    const actorName = local ? 'Vous' : game.players[actorSeat].name;
    const head = local ? 'Vous passez.' : actorName + ' passe.';
    if (!game || !result || !result.trickClosed || game.complete) return head;
    const sameActor = local && game.currentPlayer === actorSeat;
    if (sameActor) return head + ' Le pli est fermé : vous ré-entamez.';
    return head + ' Le pli est fermé : ' + game.players[game.currentPlayer].name + ' ré-entame.';
  }
  function stalledMessageFromPlacements(placements) {
    const prefix = 'Partie bloquée : tous ont passé sur un pli libre.';
    const ranking = (placements || []).filter((e) => e && e.place > 0).slice().sort((a, b) => a.place - b.place);
    if (ranking.length === 0) return prefix + ' Aucun vainqueur n’est déclaré.';
    let message = prefix + ' Classement acquis : ';
    let winner = null;
    for (let i = 0; i < ranking.length; i++) {
      if (i > 0) message += ' · ';
      message += '#' + ranking[i].place + ' ' + ranking[i].name;
      if (ranking[i].place === 1) winner = ranking[i];
    }
    if (winner) message += '. Vainqueur : ' + winner.name + '.';
    else message += '. Aucun vainqueur n’est encore déclaré.';
    return message + ' Les autres places ne sont pas attribuées.';
  }
  function stalledMessage(game) {
    if (!game || !game.stalled) return '';
    return stalledMessageFromPlacements(game.ranking.map((p) => ({ place: p.finishPosition, name: p.name })));
  }

  // --- SelectionFormatter.java ------------------------------------------------------------------
  const COUNT_WORDS = ['', 'Un', 'Deux', 'Trois', 'Quatre'];
  function selCapitalize(v) { return v ? v.charAt(0).toUpperCase() + v.slice(1) : ''; }
  function pluralFace(rank) {
    if (rank === 14) return 'As';
    if (rank === 13) return 'Rois';
    if (rank === 12) return 'Dames';
    if (rank === 11) return 'Valets';
    return null;
  }
  function displayRank(rank) {
    if (rank === 11) return 'Valet';
    if (rank === 12) return 'Dame';
    if (rank === 13) return 'Roi';
    if (rank === 14) return 'As';
    if (rank === 15) return '2';
    return String(rank);
  }
  function spokenRankLower(rank) {
    if (rank === 11) return 'valet';
    if (rank === 12) return 'dame';
    if (rank === 13) return 'roi';
    if (rank === 14) return 'as';
    if (rank === 15) return 'deux';
    return String(rank);
  }
  function combinationName(count, rank) {
    if (count === 1) return 'un ' + spokenRankLower(rank);
    if (count === 2) return 'paire de ' + displayRank(rank);
    if (count === 3) return 'brelan de ' + displayRank(rank);
    return 'carré de ' + displayRank(rank);
  }
  function describeNatural(cards, count, rank) {
    const feminine = rank === 12;
    const article = feminine ? 'Une ' : 'Un ';
    const agreed = feminine ? 'sélectionnée' : 'sélectionné';
    const facePlural = pluralFace(rank);
    if (facePlural !== null) {
      if (count === 1) return article + displayRank(rank) + ' ' + agreed;
      return COUNT_WORDS[count] + ' ' + facePlural + ' ' + (feminine ? 'sélectionnées' : 'sélectionnés');
    }
    if (count === 1) return 'Un ' + displayRank(rank) + ' sélectionné';
    if (count === 2) return 'Paire de ' + displayRank(rank) + ' sélectionnée';
    if (count === 3) return 'Brelan de ' + displayRank(rank) + ' sélectionné';
    return 'Carré de ' + displayRank(rank) + ' sélectionné';
  }
  function joinShort(cards) {
    const out = [];
    for (const c of cards) if (c) out.push(c.shortName());
    return out.join(' + ');
  }
  function joinSpoken(cards) {
    const parts = [];
    for (const c of cards) if (c) parts.push(c.spokenName());
    if (parts.length <= 1) return parts.join('');
    return parts.slice(0, -1).join(', ') + ' et ' + parts[parts.length - 1];
  }
  function spokenCard(shortLabel) {
    if (!shortLabel) return '';
    const suitChar = shortLabel.charAt(shortLabel.length - 1);
    const rankPart = shortLabel.slice(0, -1);
    if ('JOKER ' === rankPart + ' ') {
      if (suitChar === '♣') return 'joker trèfle';
      if (suitChar === '♦') return 'joker carreau';
      if (suitChar === '♥') return 'joker cœur';
      if (suitChar === '♠') return 'joker pique';
      return shortLabel;
    }
    let rank;
    if (rankPart === 'V') rank = 11;
    else if (rankPart === 'D') rank = 12;
    else if (rankPart === 'R') rank = 13;
    else if (rankPart === 'A') rank = 14;
    else { rank = Number(rankPart); if (!/^\d+$/.test(rankPart)) return shortLabel; }
    let suit;
    if (suitChar === '♣') suit = 'trèfle';
    else if (suitChar === '♦') suit = 'carreau';
    else if (suitChar === '♥') suit = 'cœur';
    else if (suitChar === '♠') suit = 'pique';
    else return shortLabel;
    return rankSpoken(rank) + ' de ' + suit;
  }
  function classicRank(cards) {
    if (cards.length === 0 || cards.length > 4) return -1;
    const rank = cards[0].rank;
    for (const c of cards) if (!c || c.joker || c.rank !== rank) return -1;
    return rank;
  }
  function variantRank(cards) {
    if (cards.length === 0 || cards.length > 4) return -1;
    let rank = -1;
    for (const c of cards) {
      if (!c) return -1;
      if (c.joker) continue;
      if (rank >= 0 && rank !== c.rank) return -1;
      rank = c.rank;
    }
    return rank;
  }
  function analyzeSelection(selected, table, ruleset, revolution, requiredRank, outOfTurnSquare) {
    const cards = selected ? selected.slice() : [];
    const tableCards = table || [];
    const variant = ruleset === 'JOKER_REVOLUTION';
    if (!variant) requiredRank = 0;
    requiredRank = requiredRank || 0;
    if (cards.length === 0) return { line: '', announcement: 'Aucune carte sélectionnée.', playable: false, jokerOnly: false, validCombination: false, effectiveRank: -1, combinationName: '', jokerReplacements: {} };
    let jokers = 0, naturalRank = -1, mixedRanks = false;
    for (const card of cards) {
      if (!card) continue;
      if (card.joker) { jokers++; continue; }
      if (naturalRank < 0) naturalRank = card.rank;
      else if (naturalRank !== card.rank) mixedRanks = true;
    }
    const count = cards.length;
    const replacements = {};
    if (jokers === count) {
      const text = joinShort(cards) + ' sélectionné' + (count > 1 ? 's' : '') + ' · un joker ne se joue jamais seul';
      const spoken = joinSpoken(cards) + (count > 1 ? ' sélectionnés.' : ' sélectionné.') + ' Un joker ne se joue jamais seul.';
      return { line: text, announcement: spoken, playable: false, jokerOnly: true, validCombination: false, effectiveRank: -1, combinationName: '', jokerReplacements: replacements };
    }
    let comboName = '';
    const validCombination = !mixedRanks && count >= 1 && count <= 4 && (variant || jokers === 0);
    const effRank = validCombination ? naturalRank : -1;
    if (validCombination) {
      comboName = combinationName(count, effRank);
      if (jokers > 0) {
        let replaced = null;
        for (const c of cards) if (c && !c.joker && c.rank === effRank) { replaced = c; break; }
        const label = replaced ? replaced.shortName() : '';
        for (const c of cards) if (c.joker) replacements[c.jokerId] = label;
      }
    }
    // Fenêtre hors tour 1,25 s : la sélection est exactement la dernière carte (ou paire) qui ferme le carré.
    if (outOfTurnSquare && validCombination) {
      const subject = describeNatural(cards, count, effRank);
      return { line: subject + ' · ferme le carré hors tour (1,25 s)', announcement: subject + '. Ferme le carré hors tour, dans les 1,25 seconde.',
        playable: true, jokerOnly: false, validCombination: true, effectiveRank: effRank, combinationName: comboName, jokerReplacements: replacements };
    }
    let beatsNow = false, refusal = '';
    if (!validCombination) {
      if (mixedRanks) refusal = 'rangs différents, non jouable';
      else if (count > 4) refusal = 'quatre cartes au maximum';
      else if (!variant && jokers > 0) refusal = 'joker absent du mode Classic';
      else refusal = 'combinaison non jouable';
    } else if (tableCards.length !== 0) {
      const tableForCheck = variant ? tableCards : tableCards.filter((c) => c && !c.joker);
      const tableRank = variant ? variantRank(tableForCheck) : classicRank(tableForCheck);
      if (tableRank < 0 || !(variant || jokers === 0)) refusal = 'pli illisible, non jouable';
      else if (tableCards.length !== count) refusal = 'le pli demande ' + tableCards.length + (tableCards.length > 1 ? ' cartes' : ' carte');
      else if (requiredRank > 0 && effRank !== requiredRank) refusal = 'quatre ou rien : ' + constraintRankLabel(requiredRank) + ' est demandé';
      else if (requiredRank > 0) beatsNow = true;
      else if (variant) {
        const ok = revolution ? effRank <= tableRank : effRank >= tableRank;
        beatsNow = ok;
        if (!ok) refusal = revolution ? 'rang trop fort en révolution' : 'ne bat pas le pli';
      } else {
        beatsNow = effRank > tableRank;
        if (!beatsNow) refusal = 'ne bat pas le pli';
      }
    } else beatsNow = true;
    let line, spoken;
    if (jokers > 0) {
      const list = joinShort(cards);
      const vals = Object.keys(replacements).map((k) => replacements[k]);
      const replacedLabel = vals.length ? vals[0] : '';
      const subject = jokers > 1 ? 'les jokers remplacent le ' : 'le joker remplace le ';
      const head = list + ' · ' + subject + replacedLabel;
      line = head + ' · ' + comboName.toLowerCase() + (beatsNow ? ' jouable' : ' non jouable (' + refusal + ')');
      spoken = joinSpoken(cards) + ' sélectionnés. ' + (jokers > 1 ? 'Les jokers remplacent le ' : 'Le joker remplace le ') + spokenCard(replacedLabel) + '. ' + selCapitalize(comboName) + (beatsNow ? ' jouable.' : ' non jouable : ' + refusal + '.');
    } else if (validCombination) {
      const subject = describeNatural(cards, count, effRank);
      line = subject + ' · ' + (beatsNow ? 'combinaison jouable' : refusal);
      spoken = subject + '. ' + (beatsNow ? 'Combinaison jouable.' : selCapitalize(refusal) + '.');
    } else {
      line = joinShort(cards) + ' · ' + refusal;
      spoken = joinSpoken(cards) + ' sélectionnés. ' + selCapitalize(refusal) + '.';
    }
    return { line, announcement: spoken, playable: beatsNow, jokerOnly: false, validCombination, effectiveRank: effRank, combinationName: comboName, jokerReplacements: replacements };
  }

  // --- Cumul local (ScoreBoard : totaux par nom, manches jouées, historique) --------------------
  class ScoreBoard {
    constructor(data) {
      this.names = []; this.totals = []; this.roundsPlayed = []; this.presidencies = []; this.history = [];
      if (data) this._load(data);
    }
    _load(d) {
      if (Array.isArray(d.names)) for (let i = 0; i < d.names.length; i++) {
        this.names.push(String(d.names[i])); this.totals.push(Number(d.totals[i]) || 0);
        this.roundsPlayed.push(Number(d.roundsPlayed[i]) || 0); this.presidencies.push(Number(d.presidencies[i]) || 0);
      }
      if (Array.isArray(d.history)) this.history = d.history.slice(-60);
    }
    toJSON() { return { names: this.names, totals: this.totals, roundsPlayed: this.roundsPlayed, presidencies: this.presidencies, history: this.history }; }
    ensurePlayer(name) {
      let i = this.names.indexOf(name);
      if (i < 0) { i = this.names.length; this.names.push(name); this.totals.push(0); this.roundsPlayed.push(0); this.presidencies.push(0); }
      return i;
    }
    totalFor(name) { const i = this.names.indexOf(name); return i < 0 ? 0 : this.totals[i]; }
    roundsPlayedBy(name) { const i = this.names.indexOf(name); return i < 0 ? 0 : this.roundsPlayed[i]; }
    roundsRecorded() { return this.history.length; }
    hasRecordedTotals() { return this.history.length > 0; }
    recordRound(game) {
      if (!game || !game.complete || game.ranking.length !== game.players.length) throw new Error('La manche doit être terminée pour être comptée');
      const count = game.players.length;
      const rec = { round: game.roundNumber, ruleset: game.ruleset, players: count, names: [], places: [], deltas: [], totalsAfter: [] };
      for (const p of game.players) this.ensurePlayer(p.name);
      for (let seat = 0; seat < count; seat++) { rec.names.push(game.players[seat].name); rec.places.push(0); rec.deltas.push(0); rec.totalsAfter.push(0); }
      for (const player of game.ranking) {
        const seat = game.players.indexOf(player);
        const index = this.names.indexOf(player.name);
        const place = player.finishPosition;
        const delta = pointsForPlace(place, count);
        this.totals[index] += delta;
        this.roundsPlayed[index] += 1;
        if (place === 1) this.presidencies[index] += 1;
        rec.places[seat] = place; rec.deltas[seat] = delta; rec.totalsAfter[seat] = this.totals[index];
      }
      this.history.push(rec);
      if (this.history.length > 60) this.history.splice(0, this.history.length - 60);
      return rec;
    }
    resetTotals() { this.names = []; this.totals = []; this.roundsPlayed = []; this.presidencies = []; this.history = []; }
    renamePlayer(oldName, newName) {
      const i = this.names.indexOf(oldName);
      if (i < 0 || !newName || oldName === newName || this.names.indexOf(newName) >= 0) return false;
      this.names[i] = newName;
      for (const rec of this.history) for (let s = 0; s < rec.names.length; s++) if (rec.names[s] === oldName) rec.names[s] = newName;
      return true;
    }
  }

  // --- Sérialisation d'une partie en cours (localStorage) ---------------------------------------
  const SAVE_VERSION = 1;
  function serializeGame(g) {
    const cards = (list) => list.map((c) => c.key);
    const players = g.players.map((p) => ({ name: p.name, bot: p.bot, hand: cards(p.hand), finish: p.finishPosition }));
    const received = {};
    for (const k of Object.keys(g.received)) received[k] = cards(g.received[k]);
    const choices = {};
    for (const k of Object.keys(g.exchangeChoices)) choices[k] = cards(g.exchangeChoices[k]);
    return {
      v: SAVE_VERSION, ruleset: g.ruleset, difficulty: g.botDifficulty, round: g.roundNumber, players,
      fourOrNothingRank: g.fourOrNothingRank || 0,
      squareChanceRank: g.squareChanceRank || 0, squareChanceSize: g.squareChanceSize || 0, squareChanceTurnSeat: g.squareChanceTurnSeat == null ? -1 : g.squareChanceTurnSeat,
      squareChanceSerial: g.squareChanceSerial || 0,
      ranking: g.ranking.map((p) => g.players.indexOf(p)),
      currentPlay: cards(g.currentPlay), trickPlays: g.trickPlays.map((t) => ({ seat: t.seat, cards: cards(t.cards) })),
      passed: g.passedSeats.slice(), trickRankCounts: Object.assign({}, g.trickRankCounts), trickOwner: g.trickOwner,
      currentPlayer: g.currentPlayer, tricksCompleted: g.tricksCompleted, cardsPlayed: g.cardsPlayed,
      complete: g.complete, stalled: g.stalled, revolution: g.revolution, revolutionSeat: g.revolutionSeat, revolutionSerial: g.revolutionSerial,
      revolutionEndSerial: g.revolutionEndSerial || 0, presidentSerial: g.presidentSerial || 0, presidentSeat: g.presidentSeat == null ? -1 : g.presidentSeat,
      publicNaturals: g.publicPlayedNaturals.map((b) => (b ? 1 : 0)).join(''), publicJokers: g.publicPlayedJokers.map((b) => (b ? 1 : 0)).join(''),
      previousPlaces: g.previousPlacesBySeat ? g.previousPlacesBySeat.slice() : null,
      penalized: g.penalizedFinishers.map((p) => g.players.indexOf(p)),
      pending: g.pendingExchangeSeats.slice(), choices, received
    };
  }
  function deserializeGame(s) {
    if (!s || s.v !== SAVE_VERSION) return null;
    try {
      const g = new GameEngine(s.players[0].name, s.players.length, s.ruleset, s.difficulty, 1);
      g.players = s.players.map((p) => ({ name: cleanPseudo(p.name) || 'Joueur', bot: !!p.bot, hand: sortHand(p.hand.map(cardFromKey)), finishPosition: p.finish || 0 }));
      g.ranking = (s.ranking || []).map((i) => g.players[i]).filter(Boolean).sort((a, b) => a.finishPosition - b.finishPosition);
      g.currentPlay = (s.currentPlay || []).map(cardFromKey);
      g.trickPlays = (s.trickPlays || []).map((t) => ({ seat: t.seat, cards: t.cards.map(cardFromKey) }));
      g.passedSeats = (s.passed || []).slice();
      g.trickRankCounts = Object.assign({}, s.trickRankCounts || {});
      g.trickOwner = s.trickOwner; g.currentPlayer = s.currentPlayer; g.tricksCompleted = s.tricksCompleted || 0; g.cardsPlayed = s.cardsPlayed || 0;
      g.complete = !!s.complete; g.stalled = !!s.stalled; g.revolution = !!s.revolution; g.revolutionSeat = s.revolutionSeat == null ? -1 : s.revolutionSeat; g.revolutionSerial = s.revolutionSerial || 0;
      // Code 26 : compteurs d'événements (absents des sauvegardes v5 → 0 / 0 / -1).
      g.revolutionEndSerial = Math.max(0, Number(s.revolutionEndSerial) || 0);
      g.presidentSerial = Math.max(0, Number(s.presidentSerial) || 0);
      g.presidentSeat = Number.isInteger(s.presidentSeat) && s.presidentSeat >= -1 && s.presidentSeat < g.players.length ? s.presidentSeat : -1;
      g.publicPlayedNaturals = String(s.publicNaturals || '').split('').map((c) => c === '1');
      while (g.publicPlayedNaturals.length < 64) g.publicPlayedNaturals.push(false);
      g.publicPlayedJokers = String(s.publicJokers || '').split('').map((c) => c === '1');
      while (g.publicPlayedJokers.length < 4) g.publicPlayedJokers.push(false);
      g.previousPlacesBySeat = s.previousPlaces ? s.previousPlaces.slice() : null;
      g.penalizedFinishers = (s.penalized || []).map((i) => g.players[i]).filter(Boolean);
      g.pendingExchangeSeats = (s.pending || []).slice();
      g.exchangeChoices = {}; for (const k of Object.keys(s.choices || {})) g.exchangeChoices[k] = s.choices[k].map(cardFromKey);
      g.received = {}; for (const k of Object.keys(s.received || {})) g.received[k] = s.received[k].map(cardFromKey);
      g.roundNumber = s.round || 1;
      // Quatre ou rien : relu seulement en Joker & Révolution, sur un pli ouvert, au rang effectif du pli.
      let constraint = g.ruleset !== 'JOKER_REVOLUTION' || g.currentPlay.length === 0 ? 0 : (Number(s.fourOrNothingRank) || 0);
      if (constraint !== 0) {
        if (constraint < 3 || constraint > 15 || effectiveRank(g.currentPlay) !== constraint) constraint = 0;
      }
      g.fourOrNothingRank = constraint;
      // Fenêtre hors tour 1,25 s (code 26) : relue si cohérente avec le pli sauvegardé ; une fenêtre relue
      // après recréation/redémarrage repart pour une durée pleine de 1 250 ms sur l'horloge courante
      // (aucune échéance absolue n'est sauvegardée).
      g.clearSquareChance();
      g.squareChanceSerial = Math.max(0, Number(s.squareChanceSerial) || 0);
      const chanceRank = Number(s.squareChanceRank) || 0, chanceSize = Number(s.squareChanceSize) || 0;
      if (chanceRank !== 0 && !g.complete && !g.stalled && g.currentPlay.length > 0 && chanceRank >= 3 && chanceRank <= 15 && (chanceSize === 1 || chanceSize === 2)) {
        let onTable;
        if (g.ruleset === 'JOKER_REVOLUTION') onTable = g.trickRankCounts[chanceRank] || 0;
        else { onTable = 0; for (const card of g.currentPlay) if (!card.joker && card.rank === chanceRank) onTable++; }
        const tableRank = g.ruleset === 'CLASSIC' ? g.currentPlay[0].rank : effectiveRank(g.currentPlay);
        const closedByVariant = g.ruleset === 'JOKER_REVOLUTION' && (g.currentPlay.length === 4 || (!g.revolution && tableRank === 15) || (g.revolution && tableRank === 3));
        const consistent = !closedByVariant && tableRank === chanceRank && ((chanceSize === 1 && onTable === 3) || (chanceSize === 2 && onTable === 2));
        if (consistent) {
          g.squareChanceRank = chanceRank; g.squareChanceSize = chanceSize;
          g.squareChanceTurnSeat = g.currentPlayer; g.squareChanceStillOpen = true;
          g.squareChanceDeadline = g.squareNowMs() + SQUARE_WINDOW_MS;
          if (g.squareChanceSeats().length === 0) g.clearSquareChance();
        }
      }
      return g;
    } catch (e) { return null; }
  }

  const API = {
    mulberry32, JavaRandom, Card, cardFromKey, sortHand, compareCards, hasCard,
    isValidCombination, beats, isValidVariant, variantBeats, effectiveRank,
    botChoose, GameEngine, pointsForPlace, roleLabel, signed, ScoreBoard,
    localHandLabel, openingMessage, joinCards, turnMessage, passTurnMessage, stalledMessage, stalledMessageFromPlacements,
    analyzeSelection, describeNatural, combinationName, serializeGame, deserializeGame,
    SQUARE_WINDOW_MS, TWO_CLOSES_IN_REVOLUTION, closingCardsFromHand, constraintRankLabel, constraintRequested, constraintTurnMessage,
    squareLocalMessage, squareOpenMessage, outOfTurnMessage,
    MIN_PLAYER_COUNT, MAX_PLAYER_COUNT, LEVELS, LEVEL_LABELS, levelFromName, cleanPseudo, rankLabel, rankSpoken
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.PREngine = API;
})(typeof window !== 'undefined' ? window : globalThis);
