/* Surf Cam Rio — mapa interativo.
 *
 * Todas as câmeras (surf/praia, trânsito do COR.Rio e turismo) viram marcadores
 * geolocalizados, agrupados em clusters. Clicar abre o player no popup — o mesmo
 * fluxo das fontes do painel em lista: WebRTC (WHEP) para o COR.Rio e HLS para o
 * resto. Camada opcional com as operações da Lei Seca do dia.
 */
'use strict';

const COR = {
  surf:   getComputedStyle(document.documentElement).getPropertyValue('--c-surf').trim()   || '#22d3ee',
  corrio: getComputedStyle(document.documentElement).getPropertyValue('--c-corrio').trim() || '#60a5fa',
  outras: getComputedStyle(document.documentElement).getPropertyValue('--c-outras').trim() || '#c084fc',
};
const CAT_LABEL = { surf: 'Surf & Praias', corrio: 'COR.Rio · trânsito', outras: 'Turismo & outras' };
const fmt = (n) => n.toLocaleString('pt-BR');
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ======================= Mapa ======================= */
const map = L.map('map', {
  zoomControl: false,
  preferCanvas: true,
  minZoom: 8,
  maxZoom: 18,
}).setView([-23.010, -43.400], 12); // Barra/Recreio, coração do surf carioca

L.control.zoom({ position: 'bottomright' }).addTo(map);

// Esri Dark Gray (sem chave; tiles até o zoom 16, acima usamos os mesmos reescalados)
L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}', {
  attribution: 'Tiles &copy; Esri &mdash; Esri, HERE, Garmin, &copy; OpenStreetMap · Câmeras: COR.Rio, SurfView, SurfConnect',
  maxNativeZoom: 16,
  maxZoom: 18,
}).addTo(map);

/* ======================= Clusters ======================= */
function clusterIcon(cluster) {
  const kids = cluster.getAllChildMarkers();
  const n = kids.length;
  let surf = 0, corrio = 0, outras = 0;
  for (const m of kids) {
    if (m._cat === 'surf') surf++;
    else if (m._cat === 'corrio') corrio++;
    else outras++;
  }
  const a = (surf / n) * 100, b = ((surf + corrio) / n) * 100;
  const size = n < 10 ? 32 : n < 100 ? 38 : n < 1000 ? 44 : 50;
  const bg = `conic-gradient(${COR.surf} 0 ${a}%, ${COR.corrio} ${a}% ${b}%, ${COR.outras} ${b}% 100%)`;
  return L.divIcon({
    className: 'rc-cluster',
    html: `<div class="cl" style="background:${bg}"><span>${fmt(n)}</span></div>`,
    iconSize: [size, size],
  });
}

const clusters = L.markerClusterGroup({
  maxClusterRadius: (z) => z >= 16 ? 20 : z >= 14 ? 34 : z >= 12 ? 48 : 70,
  showCoverageOnHover: false,
  spiderfyOnMaxZoom: true,
  chunkedLoading: true,
  iconCreateFunction: clusterIcon,
}).addTo(map);

/* ======================= Marcadores ======================= */
function pinIcon(cat, sel) {
  return L.divIcon({
    className: '',
    html: `<div class="cam-pin cam-${cat}${sel ? ' sel' : ''}"></div>`,
    iconSize: sel ? [20, 20] : [14, 14],
    iconAnchor: sel ? [10, 10] : [7, 7],
    popupAnchor: [0, sel ? -12 : -9],
  });
}

const todosMarcadores = [];         // { cam, cat, marker }
const porId = new Map();
const ativos = { surf: true, corrio: true, outras: true };
let selecionado = null;

function criarMarcador(cam, cat) {
  const m = L.marker([cam.lat, cam.lon], { icon: pinIcon(cat, false), title: cam.titulo, riseOnHover: true });
  m._cat = cat;
  m._cam = cam;
  m.on('click', () => abrirCamera(cam, m));
  return m;
}

function adicionarCameras(lista, cat) {
  const novos = [];
  for (const cam of lista) {
    if (cam.lat == null || cam.lon == null || porId.has(cam.id)) continue;
    const m = criarMarcador(cam, cat);
    porId.set(cam.id, { cam, cat, marker: m });
    todosMarcadores.push({ cam, cat, marker: m });
    novos.push(m);
  }
  if (novos.length && ativos[cat]) clusters.addLayers(novos);
  return novos.length;
}

function aplicarFiltro() {
  clusters.clearLayers();
  const vis = todosMarcadores.filter((x) => ativos[x.cat]).map((x) => x.marker);
  clusters.addLayers(vis);
}

/* ======================= Player no popup ======================= */
const sessoesCorRio = new Set();
function pararSessaoCorRio(id) {
  if (!id) return;
  sessoesCorRio.delete(id);
  fetch('/api/corrio/stop', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sessionId: id }), keepalive: true }).catch(() => {});
}

let playerAtivo = null; // { parar() }

// ICE servers (TURN) do COR: vêm no header Link do WHEP (X-Ice-Link). O COR precisa
// do TURN dele para relayar o vídeo; a 1ª tentativa (STUN) descobre e cacheia, a
// reconexão usa o TURN. Igual ao player oficial do COR.
let iceCache = null;
const ICE_PADRAO = [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun1.l.google.com:19302' }];
function parseIceServers(linkHeader) {
  if (!linkHeader) return [];
  const servers = [];
  for (const part of linkHeader.split(/,(?=\s*<)/)) {
    const m = part.match(/<([^>]+)>/);
    if (!m || !/rel\s*=\s*"ice-server"/i.test(part)) continue;
    const s = { urls: m[1] };
    const u = part.match(/username\s*=\s*"([^"]+)"/i);
    const c = part.match(/credential\s*=\s*"([^"]+)"/i);
    if (u) s.username = u[1];
    if (c) s.credential = c[1];
    servers.push(s);
  }
  return servers;
}

function pararPlayer() {
  if (playerAtivo) { try { playerAtivo.parar(); } catch {} playerAtivo = null; }
}

function badge(cat) {
  const cor = COR[cat] || COR.outras;
  return `<span class="cam-pop-badge" style="background:${cor}22;color:${cor}"><span class="b-dot" style="background:${cor}"></span>${esc(CAT_LABEL[cat] || 'Câmera')}</span>`;
}

function palcoEstado(palco, { carregando = false, msg = '', acaoHtml = '' } = {}) {
  let el = palco.querySelector('.cam-pop-estado');
  if (!el) { el = document.createElement('div'); el.className = 'cam-pop-estado'; palco.appendChild(el); }
  el.classList.remove('oculto');
  el.innerHTML = (carregando ? '<div class="spinner" aria-hidden="true"></div>' : '') +
    (msg ? `<p>${esc(msg)}</p>` : '') + (acaoHtml ? `<div class="acao">${acaoHtml}</div>` : '');
}
function palcoAoVivo(palco) {
  const el = palco.querySelector('.cam-pop-estado');
  if (el) el.classList.add('oculto');
  const info = palco.closest('.cam-pop')?.querySelector('.cam-pop-vivo-slot');
  if (info) info.innerHTML = '<span class="cam-pop-vivo">ao vivo</span>';
}

function abrirCamera(cam, marker) {
  pararPlayer();
  if (selecionado && porId.has(selecionado)) {
    const s = porId.get(selecionado);
    s.marker.setIcon(pinIcon(s.cat, false));
  }
  selecionado = cam.id;
  const cat = porId.get(cam.id)?.cat || 'outras';
  marker.setIcon(pinIcon(cat, true));

  const idMapa = cam.corrioApiId ? cam.corrioApiId.replace(/\D+/g, '') : '';
  const linkCor = cam.tipo === 'corrio' ? `https://appcor.cor-rio.work/camera/${idMapa}/?app=1` : null;
  const html = `
    <div class="cam-pop">
      <div class="cam-pop-palco"></div>
      <div class="cam-pop-info">
        <p class="cam-pop-titulo">${esc(cam.titulo)}</p>
        <div class="cam-pop-meta">
          ${badge(cat)}
          <span class="cam-pop-vivo-slot"></span>
          ${linkCor ? `<a class="cam-pop-link" href="${esc(linkCor)}" target="_blank" rel="noopener">abrir ↗</a>` : ''}
        </div>
      </div>
    </div>`;

  // Popup aberto no nível do mapa (não preso ao marcador): abre mesmo quando o
  // marcador ainda está dentro de um cluster denso (ex.: Centro do COR.Rio).
  const popup = L.popup({ className: 'cam-popup', maxWidth: 320, minWidth: 320, autoPanPadding: [30, 70], keepInView: true, closeButton: true })
    .setLatLng(marker.getLatLng())
    .setContent(html)
    .openOn(map);
  try { history.replaceState(null, '', '?cam=' + encodeURIComponent(cam.id)); } catch {}

  // o conteúdo do popup já está no DOM após openOn
  const root = popup.getElement();
  const palco = root.querySelector('.cam-pop-palco');
  iniciarPlayer(cam, palco);

  map.once('popupclose', (e) => {
    if (e.popup !== popup) return;
    pararPlayer();
    marker.setIcon(pinIcon(cat, false));
    if (selecionado === cam.id) selecionado = null;
    try { history.replaceState(null, '', location.pathname); } catch {}
  });
}

/** Abre a câmera do ?cam=ID (link compartilhável), voando até ela. */
function abrirCameraPorId(id) {
  const x = porId.get(id);
  if (!x) return false;
  if (!ativos[x.cat]) { ativos[x.cat] = true; montarFiltros(); aplicarFiltro(); atualizarContagem(); }
  map.setView([x.cam.lat, x.cam.lon], Math.max(map.getZoom(), 16));
  abrirCamera(x.cam, x.marker);
  return true;
}

function criarVideo() {
  const v = document.createElement('video');
  v.playsInline = true; v.muted = true; v.autoplay = true; v.controls = false; v.setAttribute('playsinline', '');
  return v;
}

function iniciarPlayer(cam, palco) {
  if (cam.tipo === 'corrio') return playerAtivo = new PlayerWhep(cam, palco), playerAtivo.iniciar();
  if (cam.tipo === 'hls') return playerAtivo = new PlayerHls(cam, palco), playerAtivo.iniciar();
  if (cam.tipo === 'youtube' || cam.tipo === 'iframe') return playerAtivo = new PlayerIframe(cam, palco), playerAtivo.iniciar();
  if (cam.tipo === 'externo') {
    palcoEstado(palco, { msg: 'Esta câmera abre no site de origem.', acaoHtml: `<a href="${esc(cam.linkExterno || '#')}" target="_blank" rel="noopener">Abrir câmera ↗</a>` });
    return;
  }
  palcoEstado(palco, { msg: 'Formato de câmera não suportado.' });
}

/* --- WebRTC/WHEP (COR.Rio) — mesmo fluxo do painel em lista --- */
class PlayerWhep {
  constructor(cam, palco) { this.cam = cam; this.palco = palco; this.ger = 0; this.tentativa = 0; }
  iniciar() {
    this.parado = false;
    this.video = criarVideo();
    this.palco.insertBefore(this.video, this.palco.firstChild);
    this.video.addEventListener('playing', () => { this.tentativa = 0; clearTimeout(this.tFrame); palcoAoVivo(this.palco); });
    palcoEstado(this.palco, { carregando: true, msg: 'Conectando…' });
    this.conectar();
  }
  async conectar() {
    if (this.parado) return;
    this.limpar();
    const ger = ++this.ger;
    const ok = () => !this.parado && ger === this.ger;
    try {
      const r = await fetch(`/api/corrio/session/start/${this.cam.corrioApiId}/`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(18000) });
      if (r.status === 429) {
        // COR.Rio limitou o acesso: não insiste (cada tentativa estende o bloqueio)
        const { retryEmSeg, local } = await r.json().catch(() => ({}));
        this.limpar();
        palcoEstado(this.palco, { msg: local
          ? `Muitas câmeras abertas em pouco tempo. Tente de novo em ~${retryEmSeg || 60}s.`
          : `O COR.Rio limitou o acesso às câmeras. Tente de novo em ~${Math.max(1, Math.ceil((retryEmSeg || 300) / 60))} min.` });
        return;
      }
      if (!r.ok) throw new Error('sessão ' + r.status);
      if (!iceCache) { const ice = parseIceServers(r.headers.get('X-Ice-Link')); if (ice.length) iceCache = ice; }
      const { sessionId } = await r.json();
      if (!sessionId) throw new Error('sem sessão');
      if (!ok()) return pararSessaoCorRio(sessionId);
      this.sessionId = sessionId; sessoesCorRio.add(sessionId);

      const usouStun = !iceCache;
      const pc = new RTCPeerConnection({ bundlePolicy: 'max-bundle', iceServers: iceCache || ICE_PADRAO });
      this.pc = pc;
      pc.addTransceiver('video', { direction: 'recvonly' });
      pc.addTransceiver('audio', { direction: 'recvonly' });
      pc.ontrack = (ev) => { if (ev.track.kind === 'video' && this.video) { this.video.srcObject = new MediaStream([ev.track]); this.video.play().catch(() => {}); } };
      pc.onconnectionstatechange = () => {
        if (!ok()) return;
        if (pc.connectionState === 'failed') this.falha();
        else if (pc.connectionState === 'disconnected') { clearTimeout(this.tDesc); this.tDesc = setTimeout(() => { if (ok() && pc.connectionState !== 'connected') this.falha(); }, 6000); }
      };
      await pc.setLocalDescription(await pc.createOffer());
      await new Promise((res) => {
        if (pc.iceGatheringState === 'complete') return res();
        const t = setTimeout(res, 2500);
        pc.addEventListener('icegatheringstatechange', () => { if (pc.iceGatheringState === 'complete') { clearTimeout(t); res(); } });
      });
      if (!ok()) return;
      if (this.tentativa === 0) this.tLento = setTimeout(() => { if (ok()) palcoEstado(this.palco, { carregando: true, msg: 'Acordando a câmera…' }); }, 5000);
      const w = await fetch('/api/corrio/whep', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sessionId, sdpOffer: pc.localDescription.sdp }), signal: AbortSignal.timeout(30000) });
      if (!w.ok) { const b = await w.text().catch(() => ''); throw Object.assign(new Error('WHEP ' + w.status), { semSinal: /source of path|timed out|no stream|not found/i.test(b), codec: /codec/i.test(b) }); }
      // 1ª tentativa (STUN) só descobre os TURN do COR; reconecta já usando-os,
      // pois o servidor de mídia do COR precisa do TURN para relayar o vídeo.
      if (usouStun) {
        const disc = parseIceServers(w.headers.get('X-Ice-Link'));
        if (disc.length) { iceCache = disc; this.limpar(); return this.conectar(); }
      }
      const sdp = await w.text();
      if (!ok()) return;
      await pc.setRemoteDescription({ type: 'answer', sdp });
      clearTimeout(this.tLento);

      let falhasHb = 0;
      this.hb = setInterval(async () => {
        if (!ok()) return;
        try {
          const h = await fetch('/api/corrio/heartbeat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sessionId }), signal: AbortSignal.timeout(8000) });
          if (!ok()) return;
          if ([403, 404, 410].includes(h.status)) return this.falha();
          falhasHb = h.ok ? 0 : falhasHb + 1;
        } catch { falhasHb++; }
        if (falhasHb >= 3 && ok()) this.falha();
      }, 20000);
      this.tFrame = setTimeout(() => { if (ok()) this.falha(); }, 20000);
    } catch (e) { if (ok()) this.falha(e?.semSinal, e?.codec); }
  }
  falha(semSinal = false, codec = false) {
    if (this.parado) return;
    this.limpar();
    // codec não suportado = limitação do navegador (ex.: sem H.264); não adianta repetir
    if (codec) { palcoEstado(this.palco, { msg: 'Seu navegador não reproduz o vídeo desta câmera (H.264). Tente o Chrome, Edge ou Safari.' }); return; }
    this.tentativa++;
    if ((semSinal && this.tentativa > 1) || this.tentativa > 3) {
      palcoEstado(this.palco, { msg: semSinal ? 'Sem sinal no COR.Rio agora.' : 'Câmera indisponível no momento.' });
      return;
    }
    palcoEstado(this.palco, { carregando: true, msg: `Reconectando… ${this.tentativa}/3` });
    clearTimeout(this.tRetry);
    this.tRetry = setTimeout(() => this.conectar(), [0, 1000, 4000, 10000][this.tentativa]);
  }
  limpar() {
    this.ger++;
    clearInterval(this.hb); clearTimeout(this.tDesc); clearTimeout(this.tFrame); clearTimeout(this.tLento);
    if (this.pc) { try { this.pc.close(); } catch {} this.pc = null; }
    if (this.sessionId) { pararSessaoCorRio(this.sessionId); this.sessionId = null; }
  }
  parar() {
    this.parado = true;
    clearTimeout(this.tRetry);
    this.limpar();
    if (this.video) { try { this.video.srcObject = null; } catch {} this.video.remove(); this.video = null; }
  }
}

/* --- HLS (SurfView, SurfConnect, Clima ao Vivo) --- */
class PlayerHls {
  constructor(cam, palco) { this.cam = cam; this.palco = palco; }
  iniciar() {
    this.parado = false;
    this.video = criarVideo();
    this.palco.insertBefore(this.video, this.palco.firstChild);
    this.video.addEventListener('playing', () => palcoAoVivo(this.palco), { once: true });
    palcoEstado(this.palco, { carregando: true, msg: 'Carregando…' });
    const url = (this.cam.urls || [])[0];
    if (!url) return palcoEstado(this.palco, { msg: 'Sem stream disponível.' });
    if (this.video.canPlayType('application/vnd.apple.mpegurl')) {
      this.video.src = url;
      this.video.play().catch(() => {});
    } else if (window.Hls && window.Hls.isSupported()) {
      const hls = new Hls({ liveSyncDurationCount: 3, maxBufferLength: 10 });
      this.hls = hls;
      hls.loadSource(url);
      hls.attachMedia(this.video);
      hls.on(Hls.Events.MANIFEST_PARSED, () => this.video.play().catch(() => {}));
      hls.on(Hls.Events.ERROR, (_e, d) => {
        if (!d.fatal || this.parado) return;
        if (d.type === Hls.ErrorTypes.NETWORK_ERROR) hls.startLoad();
        else if (d.type === Hls.ErrorTypes.MEDIA_ERROR) hls.recoverMediaError();
        else palcoEstado(this.palco, { msg: 'Não foi possível carregar o vídeo.', acaoHtml: `<button type="button" onclick="location.reload()">Recarregar</button>` });
      });
    } else {
      palcoEstado(this.palco, { msg: 'Seu navegador não suporta este vídeo.' });
    }
  }
  parar() {
    this.parado = true;
    if (this.hls) { try { this.hls.destroy(); } catch {} this.hls = null; }
    if (this.video) { try { this.video.removeAttribute('src'); this.video.load(); } catch {} this.video.remove(); this.video = null; }
  }
}

/* --- YouTube / iframe --- */
class PlayerIframe {
  constructor(cam, palco) { this.cam = cam; this.palco = palco; }
  iniciar() {
    const cam = this.cam;
    const f = document.createElement('iframe');
    f.src = cam.tipo === 'youtube'
      ? `https://www.youtube.com/embed/${encodeURIComponent(cam.youtubeId)}?autoplay=1&mute=1&playsinline=1&rel=0&modestbranding=1`
      : cam.iframeUrl;
    f.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
    f.allowFullscreen = true;
    f.referrerPolicy = 'strict-origin-when-cross-origin';
    f.title = cam.titulo;
    palcoEstado(this.palco, { carregando: true, msg: 'Carregando…' });
    f.addEventListener('load', () => palcoAoVivo(this.palco), { once: true });
    this.palco.insertBefore(f, this.palco.firstChild);
    this.iframe = f;
  }
  parar() { if (this.iframe) { this.iframe.remove(); this.iframe = null; } }
}

/* ======================= Filtros ======================= */
function montarFiltros() {
  const el = document.getElementById('filtros');
  el.innerHTML = '';
  const defs = [
    { cat: 'surf', cor: COR.surf },
    { cat: 'corrio', cor: COR.corrio },
    { cat: 'outras', cor: COR.outras },
  ];
  for (const d of defs) {
    const n = todosMarcadores.filter((x) => x.cat === d.cat).length;
    if (!n) continue;
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'filtro'; b.setAttribute('aria-pressed', String(ativos[d.cat]));
    b.innerHTML = `<span class="f-dot" style="background:${d.cor}"></span>${esc(CAT_LABEL[d.cat])} <span class="f-n">${fmt(n)}</span>`;
    b.addEventListener('click', () => {
      ativos[d.cat] = !ativos[d.cat];
      b.setAttribute('aria-pressed', String(ativos[d.cat]));
      aplicarFiltro();
      atualizarContagem();
    });
    el.appendChild(b);
  }
  if (leiSeca) leiSeca.montarChip(el);
}

function atualizarContagem() {
  const vis = todosMarcadores.filter((x) => ativos[x.cat]).length;
  document.getElementById('contagem').textContent = `${fmt(vis)} câmeras no mapa`;
}

/* ======================= Busca ======================= */
function montarBusca() {
  const input = document.getElementById('busca');
  const limpar = document.getElementById('busca-limpar');
  const box = document.getElementById('busca-resultados');
  let idx = -1, itens = [];

  const normaliza = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  function buscar(q) {
    const nq = normaliza(q).trim();
    if (nq.length < 2) return [];
    const res = [];
    for (const x of todosMarcadores) {
      if (normaliza(x.cam.titulo).includes(nq)) { res.push(x); if (res.length >= 40) break; }
    }
    return res;
  }
  function render(lista) {
    itens = lista; idx = -1;
    if (!lista.length) { box.innerHTML = '<div class="busca-vazio">Nenhuma câmera encontrada.</div>'; box.hidden = false; return; }
    box.innerHTML = lista.map((x, i) => `
      <div class="busca-item" data-i="${i}" role="option">
        <span class="bi-dot" style="background:${COR[x.cat] || COR.outras}"></span>
        <span class="bi-nome">${esc(x.cam.titulo)}</span>
        <span class="bi-cat">${esc((CAT_LABEL[x.cat] || '').split(' ')[0])}</span>
      </div>`).join('');
    box.hidden = false;
    box.querySelectorAll('.busca-item').forEach((el) => el.addEventListener('click', () => irPara(itens[+el.dataset.i])));
  }
  function irPara(x) {
    if (!x) return;
    box.hidden = true; input.value = x.cam.titulo; limpar.hidden = false;
    if (!ativos[x.cat]) { ativos[x.cat] = true; montarFiltros(); aplicarFiltro(); atualizarContagem(); }
    map.flyTo([x.cam.lat, x.cam.lon], Math.max(map.getZoom(), 16), { duration: 0.6 });
    map.once('moveend', () => abrirCamera(x.cam, x.marker));
  }
  input.addEventListener('input', () => { limpar.hidden = !input.value; render(buscar(input.value)); });
  input.addEventListener('keydown', (e) => {
    if (box.hidden) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); idx = Math.min(idx + 1, itens.length - 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); idx = Math.max(idx - 1, 0); }
    else if (e.key === 'Enter') { e.preventDefault(); return irPara(itens[idx] || itens[0]); }
    else if (e.key === 'Escape') { box.hidden = true; return; }
    box.querySelectorAll('.busca-item').forEach((el, i) => el.classList.toggle('ativo', i === idx));
  });
  limpar.addEventListener('click', () => { input.value = ''; limpar.hidden = true; box.hidden = true; input.focus(); });
  document.addEventListener('click', (e) => { if (!e.target.closest('.busca-wrap')) box.hidden = true; });
  document.addEventListener('keydown', (e) => { if (e.key === '/' && document.activeElement !== input) { e.preventDefault(); input.focus(); } });
}

/* ======================= Geolocalização ======================= */
let userLoc = null;
function geoToast(msg) {
  let el = document.querySelector('.geo-toast');
  if (!el) { el = document.createElement('div'); el.className = 'geo-toast'; document.body.appendChild(el); }
  el.textContent = msg;
  clearTimeout(el._t); el._t = setTimeout(() => el.remove(), 4000);
}
if (navigator.geolocation) {
  const LocateControl = L.Control.extend({
    options: { position: 'bottomright' },
    onAdd() {
      const bar = L.DomUtil.create('div', 'leaflet-bar');
      const btn = L.DomUtil.create('a', 'rc-locate-btn', bar);
      btn.href = '#'; btn.title = 'Centralizar na minha localização'; btn.setAttribute('aria-label', 'Centralizar na minha localização');
      btn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3"/><circle cx="12" cy="12" r="7"/></svg>';
      L.DomEvent.disableClickPropagation(bar);
      L.DomEvent.on(btn, 'click', (e) => {
        L.DomEvent.preventDefault(e);
        btn.classList.add('is-loading');
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            btn.classList.remove('is-loading');
            const { latitude: lat, longitude: lon } = pos.coords;
            if (userLoc) map.removeLayer(userLoc);
            userLoc = L.marker([lat, lon], { icon: L.divIcon({ className: '', html: '<div class="rc-user-loc-wrap"><span class="rc-user-loc-pulse"></span><span class="rc-user-loc-core"></span></div>', iconSize: [36, 36], iconAnchor: [18, 18] }), interactive: false, keyboard: false, zIndexOffset: 500 }).addTo(map);
            map.flyTo([lat, lon], Math.max(map.getZoom(), 15), { duration: 0.8 });
          },
          (err) => { btn.classList.remove('is-loading'); geoToast(err && err.code === 1 ? 'Permita o acesso à localização no navegador.' : 'Não foi possível obter sua localização.'); },
          { enableHighAccuracy: false, timeout: 20000, maximumAge: 60000 }
        );
      });
      return bar;
    },
  });
  new LocateControl().addTo(map);
}

/* ======================= Lei Seca ======================= */
const CONE = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M10 3h4l1.27 4.5H8.73zM8.17 9.5h7.66l1 3.5H7.19zM6.63 15h10.74l1.27 4.5H5.36z"/><rect x="3" y="19.5" width="18" height="2.5" rx="1"/></svg>';
const leiSeca = (() => {
  const layer = L.layerGroup();
  let ops = [], source = 'https://www.leisecarj.rio.br/resumobols-1', on = true, liveCount = 0, chip = null, started = false;
  const PREF = 'surfcamrio.leiseca';
  try { on = localStorage.getItem(PREF) !== '0'; } catch {}
  const fmtUntil = (iso) => { try { return new Date(iso).toLocaleString('pt-BR', { weekday: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' }); } catch { return ''; } };
  const NOTE = { via: 'Local aproximado: a rua está certa, o ponto exato pode variar.', bairro: 'Local aproximado: só deu para achar o bairro.' };

  function render() {
    layer.clearLayers();
    const now = Date.now();
    const live = ops.filter((o) => o.lat != null && o.lon != null && Date.parse(o.expiresAt) > now);
    for (const o of live) {
      const approx = o.precision === 'via' || o.precision === 'bairro';
      const icon = L.divIcon({ className: 'ls-marker', html: `<div class="ls-pin${approx ? ' is-approx' : ''}">${CONE}</div>`, iconSize: [30, 30], iconAnchor: [15, 15], popupAnchor: [0, -14] });
      const m = L.marker([o.lat, o.lon], { icon, title: `Lei Seca · ${o.place || ''}`, zIndexOffset: 800, riseOnHover: true });
      m.bindPopup(`<div class="ls-pop">
        <div class="ls-pop-meta"><span class="ls-badge">LEI SECA</span><span>até ${esc(fmtUntil(o.expiresAt))}</span></div>
        <div class="ls-pop-title">${esc(o.place || 'Operação Lei Seca')}</div>
        <div class="ls-pop-text">${esc(o.text || '')}</div>
        ${NOTE[o.precision] ? `<div class="ls-pop-note">${NOTE[o.precision]}</div>` : ''}
        <a class="ls-pop-src" href="${esc(source)}" target="_blank" rel="noopener">Fonte: #ResumoBOLS LeiSecaRJ ↗</a>
      </div>`, { className: 'ls-popup', maxWidth: 260 });
      layer.addLayer(m);
      if (o.precision === 'bairro') layer.addLayer(L.circle([o.lat, o.lon], { radius: 700, interactive: false, color: '#ff8a3d', weight: 1, opacity: 0.6, dashArray: '4 4', fillColor: '#ff8a3d', fillOpacity: 0.08 }));
    }
    liveCount = live.length;
    if (on && liveCount) layer.addTo(map); else layer.remove();
    atualizarChip();
  }
  function atualizarChip() {
    if (!chip) return;
    chip.hidden = !liveCount;
    chip.setAttribute('aria-pressed', String(on));
    chip.querySelector('.f-n').textContent = fmt(liveCount);
  }
  function montarChip(container) {
    if (!chip) {
      chip = document.createElement('button');
      chip.type = 'button'; chip.className = 'filtro'; chip.title = 'Operações da Lei Seca de hoje (fonte: #ResumoBOLS do @leisecarj_)';
      chip.innerHTML = `<span class="f-cone" style="color:var(--c-leiseca)">${CONE}</span>Lei Seca <span class="f-n">0</span>`;
      chip.addEventListener('click', () => { on = !on; try { localStorage.setItem(PREF, on ? '1' : '0'); } catch {} if (on && liveCount) layer.addTo(map); else layer.remove(); atualizarChip(); });
    }
    container.appendChild(chip);
    atualizarChip();
  }
  async function load() {
    try {
      const r = await fetch('/api/leiseca', { cache: 'no-cache' });
      if (!r.ok) return;
      const j = await r.json();
      ops = Array.isArray(j.operations) ? j.operations : [];
      if (j.source) source = j.source;
      render();
    } catch {}
  }
  function start() { if (started) return; started = true; load(); setInterval(load, 10 * 60 * 1000); }
  return { start, montarChip };
})();

/* ======================= Boot ======================= */
function setLoading(txt) { const t = document.getElementById('carregando-txt'); if (t) t.textContent = txt; }
function esconderLoading() { document.getElementById('carregando').classList.add('oculto'); }

let camInicial = new URLSearchParams(location.search).get('cam');
async function boot() {
  setLoading('Carregando câmeras de surf e praia…');
  try {
    const cat = await (await fetch('/api/catalogo', { signal: AbortSignal.timeout(45000) })).json();
    const surf = (cat.cameras || []).filter((c) => c.categoria === 'surf');
    const outras = (cat.cameras || []).filter((c) => c.categoria !== 'surf' && c.categoria !== 'corrio');
    adicionarCameras(surf, 'surf');
    adicionarCameras(outras, 'outras');
    montarFiltros(); atualizarContagem();
    esconderLoading();
    if (camInicial && abrirCameraPorId(camInicial)) camInicial = null;
  } catch { esconderLoading(); geoToast('Não foi possível carregar as câmeras agora.'); }

  // COR.Rio vem à parte (milhares): carrega depois, sem travar o mapa
  try {
    setLoading('Carregando câmeras do COR.Rio…');
    const d = await (await fetch('/api/corrio', { signal: AbortSignal.timeout(45000) })).json();
    adicionarCameras(d.cameras || [], 'corrio');
    montarFiltros(); atualizarContagem();
    if (camInicial && abrirCameraPorId(camInicial)) camInicial = null;
  } catch {}

  leiSeca.start();
  montarBusca();
}

boot();

// encerra sessões do COR ao sair
window.addEventListener('pagehide', () => {
  for (const id of sessoesCorRio) { try { navigator.sendBeacon('/api/corrio/stop', new Blob([JSON.stringify({ sessionId: id })], { type: 'application/json' })); } catch {} }
});
