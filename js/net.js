/* Président Royal — appairage LAN entre navigateurs (WebRTC DataChannel, DTLS natif).
 * Aucun serveur de signalisation : l'hôte produit une offre (code texte compact, compressé),
 * l'invité la colle et renvoie une réponse, l'hôte la valide. Aucun STUN/TURN : candidats hôtes seuls,
 * pour fonctionner sur un Wi-Fi sans accès Internet. Aucune requête réseau vers l'extérieur. */
(function () {
  'use strict';
  const PREFIX_GZ = 'PR1:';
  const PREFIX_RAW = 'PR0:';
  function b64enc(u8) {
    let s = '';
    const chunk = 0x8000;
    for (let i = 0; i < u8.length; i += chunk) s += String.fromCharCode.apply(null, u8.subarray(i, i + chunk));
    return btoa(s);
  }
  function b64dec(b) {
    const s = atob(b);
    const u8 = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) u8[i] = s.charCodeAt(i);
    return u8;
  }
  async function gzip(u8) {
    const cs = new CompressionStream('gzip');
    const w = cs.writable.getWriter();
    w.write(u8); w.close();
    const buf = await new Response(cs.readable).arrayBuffer();
    return new Uint8Array(buf);
  }
  async function gunzip(u8) {
    const ds = new DecompressionStream('gzip');
    const w = ds.writable.getWriter();
    w.write(u8); w.close();
    const buf = await new Response(ds.readable).arrayBuffer();
    return new Uint8Array(buf);
  }
  async function pack(obj) {
    const u8 = new TextEncoder().encode(JSON.stringify(obj));
    if (typeof CompressionStream === 'function') {
      try { return PREFIX_GZ + b64enc(await gzip(u8)); } catch (e) { /* repli sans compression */ }
    }
    return PREFIX_RAW + b64enc(u8);
  }
  async function unpack(str) {
    const s = String(str || '').replace(/\s+/g, '');
    if (s.indexOf(PREFIX_GZ) === 0) {
      if (typeof DecompressionStream !== 'function') throw new Error('Navigateur trop ancien pour ce code');
      return JSON.parse(new TextDecoder().decode(await gunzip(b64dec(s.slice(PREFIX_GZ.length)))));
    }
    if (s.indexOf(PREFIX_RAW) === 0) return JSON.parse(new TextDecoder().decode(b64dec(s.slice(PREFIX_RAW.length))));
    throw new Error('Code illisible');
  }
  function waitIce(pc, ms) {
    return new Promise((resolve) => {
      if (pc.iceGatheringState === 'complete') { resolve(); return; }
      let done = false;
      const finish = () => { if (done) return; done = true; clearTimeout(t); pc.removeEventListener('icegatheringstatechange', onChange); resolve(); };
      const onChange = () => { if (pc.iceGatheringState === 'complete') finish(); };
      pc.addEventListener('icegatheringstatechange', onChange);
      const t = setTimeout(finish, ms || 2500);
    });
  }
  function newPc(stun) {
    if (typeof RTCPeerConnection !== 'function') throw new Error('WebRTC indisponible dans ce navigateur');
    return new RTCPeerConnection({ iceServers: stun ? [{ urls: 'stun:stun.l.google.com:19302' }] : [], iceCandidatePoolSize: 0 });
  }
  function wire(link, dc, onOpen, onMsg) {
    link.dc = dc;
    dc.onopen = () => { link.state = 'open'; if (onOpen) onOpen(link); };
    dc.onmessage = (e) => { let m = null; try { m = JSON.parse(e.data); } catch (err) { return; } if (m) onMsg && onMsg(m, link); };
    dc.onclose = () => { link.state = 'closed'; if (link.onClose) link.onClose(link); };
    dc.onerror = () => { /* fermé : signalé par onclose */ };
  }
  /** Une coupure brève (« disconnected ») a 15 s pour se rétablir. */
  function watch(pc, link) {
    let timer = null;
    const lost = () => { if (link.state === 'open') { link.state = 'closed'; if (link.onClose) link.onClose(link); } };
    pc.onconnectionstatechange = () => {
      clearTimeout(timer);
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') lost();
      else if (pc.connectionState === 'disconnected') timer = setTimeout(lost, 15000);
    };
  }
  /** Hôte : crée une connexion et une offre. Résout { link, code }. */
  async function hostOffer(onOpen, onMsg, stun) {
    const pc = newPc(stun);
    const link = { pc, dc: null, state: 'new', onClose: null };
    const dc = pc.createDataChannel('president', { ordered: true });
    wire(link, dc, onOpen, onMsg);
    watch(pc, link);
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    await waitIce(pc);
    const code = await pack({ t: 'o', sdp: pc.localDescription.sdp });
    return { link, code };
  }
  /** Hôte : applique la réponse de l'invité (texte collé). */
  async function hostAccept(link, answerCode) {
    const a = await unpack(answerCode);
    if (!a || a.t !== 'a' || typeof a.sdp !== 'string') throw new Error('Ce code n’est pas une réponse d’invité.');
    await link.pc.setRemoteDescription({ type: 'answer', sdp: a.sdp });
  }
  /** Invité : lit l'offre de l'hôte et produit la réponse. Résout { link, code }. */
  async function guestJoin(offerCode, onOpen, onMsg, stun) {
    const o = await unpack(offerCode);
    if (!o || o.t !== 'o' || typeof o.sdp !== 'string') throw new Error('Ce code n’est pas une invitation d’hôte.');
    const pc = newPc(stun);
    const link = { pc, dc: null, state: 'new', onClose: null };
    pc.ondatachannel = (ev) => wire(link, ev.channel, onOpen, onMsg);
    watch(pc, link);
    await pc.setRemoteDescription({ type: 'offer', sdp: o.sdp });
    const ans = await pc.createAnswer();
    await pc.setLocalDescription(ans);
    await waitIce(pc);
    const code = await pack({ t: 'a', sdp: pc.localDescription.sdp });
    return { link, code };
  }
  function send(link, obj) {
    if (!link || !link.dc || link.dc.readyState !== 'open') return false;
    try { link.dc.send(JSON.stringify(obj)); return true; } catch (e) { return false; }
  }
  function close(link) {
    if (!link) return;
    try { if (link.dc) link.dc.close(); } catch (e) { /* déjà fermé */ }
    try { if (link.pc) link.pc.close(); } catch (e) { /* déjà fermé */ }
    link.state = 'closed';
  }
  window.PRNet = { pack, unpack, hostOffer, hostAccept, guestJoin, send, close };
})();
