/* Salon en ligne : mise en relation par le service public et gratuit PeerJS, puis échanges directs en WebRTC. */
(function () {
  'use strict';
  const PREFIX = 'president-royal-';
  const ERRORS = {
    'peer-unavailable': 'Salon introuvable. Demandez un nouveau lien.',
    'browser-incompatible': 'Ce navigateur ne permet pas les salons en ligne.',
    'network': 'Service de salon injoignable. Vérifiez Internet.',
    'server-error': 'Service de salon momentanément indisponible. Réessayez.',
    'unavailable-id': 'Impossible de créer le salon. Réessayez.',
  };
  let peer = null;
  function errText(e) { return ERRORS[e && e.type] || 'Connexion au service impossible.'; }
  function wire(conn, onOpen, onMsg, onFail) {
    const link = { conn, state: 'new', onClose: null };
    let timer = null;
    const lost = () => { clearTimeout(timer); if (link.state === 'open') { link.state = 'closed'; if (link.onClose) link.onClose(link); } };
    const failOnce = (e) => { if (link.state !== 'open' && link.state !== 'failed' && onFail) { link.state = 'failed'; onFail(e); } };
    conn.on('open', () => {
      link.state = 'open';
      const pc = conn.peerConnection;
      if (pc) pc.addEventListener('connectionstatechange', () => {
        clearTimeout(timer);
        if (pc.connectionState === 'failed' || pc.connectionState === 'closed') lost();
        else if (pc.connectionState === 'disconnected') timer = setTimeout(lost, 20000);
      });
      onOpen(link);
    });
    conn.on('data', (d) => onMsg(d, link));
    conn.on('close', () => { if (link.state !== 'open') failOnce(new Error('Connexion au salon impossible.')); lost(); });
    conn.on('error', (e) => { if (link.state !== 'open') failOnce(e); else lost(); });
    return link;
  }
  function openPeer(id) {
    return new Promise((resolve, reject) => {
      if (!window.Peer) { reject(new Error('Module réseau absent.')); return; }
      destroy();
      let p;
      try { p = new window.Peer(id, window.PR_PEER_OPTIONS || {}); } catch (e) { reject(new Error('Service de salon injoignable. Vérifiez Internet.')); return; }
      peer = p;
      let settled = false;
      const timer = setTimeout(() => { if (!settled) { settled = true; reject(new Error('Service de salon injoignable. Vérifiez Internet.')); } }, 12000);
      p.on('open', () => { if (settled) return; settled = true; clearTimeout(timer); resolve(p); });
      p.on('disconnected', () => setTimeout(() => { if (p && !p.destroyed) p.reconnect(); }, 1500));
      p.on('error', (e) => {
        if (!settled) { settled = true; clearTimeout(timer); reject(new Error(errText(e))); return; }
        if (api.onError) api.onError(e, errText(e));
      });
    });
  }
  function destroy() { if (peer) { try { peer.destroy(); } catch (e) { /* déjà détruit */ } peer = null; } }
  const api = {
    onError: null,
    async host(onOpen, onMsg) {
      const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
      const code = Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => abc[b % abc.length]).join('');
      const p = await openPeer(PREFIX + code);
      p.on('connection', (conn) => wire(conn, onOpen, onMsg));
      return code;
    },
    join(code, onOpen, onMsg) {
      return openPeer(undefined).then((p) => new Promise((resolve, reject) => {
        let settled = false;
        let timer = null;
        const fail = (e) => {
          if (settled) return;
          settled = true; clearTimeout(timer);
          reject(new Error(e && e.type ? errText(e) : (e instanceof Error ? e.message : String(e || 'Connexion au salon impossible.'))));
        };
        timer = setTimeout(() => fail(new Error('Pas de connexion. Vérifiez Internet puis retouchez « Rejoindre ».')), 20000);
        p.on('error', (e) => { if (!settled) fail(e); });
        let conn;
        try { conn = p.connect(PREFIX + code, { reliable: true, serialization: 'json' }); } catch (e) { fail(e); return; }
        wire(conn, (link) => { if (!settled) { settled = true; clearTimeout(timer); resolve(link); } onOpen(link); }, onMsg, fail);
      }));
    },
    send(link, obj) { if (link && link.state === 'open') link.conn.send(obj); },
    close(link) { if (link) { link.state = 'closed'; try { link.conn.close(); } catch (e) { /* déjà fermé */ } } },
    destroy,
  };
  window.PROnline = api;
})();
