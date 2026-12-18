'use strict';

/* =====================================================================
 * Surf Cam Rio — front-end
 *
 * - Abas: Surf & Praias · COR.Rio · Outras · Favoritas (+ chips de região e busca)
 * - Renderização incremental (o COR.Rio tem milhares de câmeras)
 * - Players resilientes: recuperação de erro do HLS, watchdog de travamento,
 *   reconexão WebRTC com backoff, renovação de token no servidor
 * - Limite de players simultâneos com fila; nada reinicia no refresh em background
 * ===================================================================== */

// ------------------------------------------------------------------ config

const mqMobile = matchMedia('(max-width: 700px)');
const maxAtivos = () => (mqMobile.matches ? 4 : 9);   // players simultâneos (banda/CPU)
const LOTE = mqMobile.matches ? 12 : 24;
const DWELL_MS = 350;              // tempo visível antes de iniciar (evita churn ao rolar)
const GRACA_SAIDA_MS = 4000;       // tempo fora da tela antes de parar
const RETRY_AUTO_MS = 90_000;      // nova tentativa automática para câmeras offline
const REFRESH_MS = 150_000;        // atualização do catálogo em background
const OCULTO_PARAR_MS = 30_000;    // aba do navegador escondida → libera players
// COR.Rio limita sessões de vídeo por IP: as câmeras dele só tocam com clique
// (nada de autoplay ao rolar nem nova tentativa automática).
const soNoClique = (cam) => cam.tipo === 'corrio';

const ABAS = [
  { id: 'surf', label: 'Surf & Praias', icone: '<path d="M2 15c2.5 0 2.5-2 5-2s2.5 2 5 2 2.5-2 5-2 2.5 2 5 2"/><path d="M2 20c2.5 0 2.5-2 5-2s2.5 2 5 2 2.5-2 5-2 2.5 2 5 2"/><path d="M7 11c0-4 3-7 7-7 0 3-2 4-2 7"/>' },
  { id: 'corrio', label: 'COR.Rio', sub: 'trânsito', icone: '<rect x="3" y="6" width="13" height="10" rx="2"/><path d="m16 10 5-3v10l-5-3"/><path d="M8 20h4"/>' },
  { id: 'outras', label: 'Outras', icone: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>' },
  { id: 'favoritas', label: 'Favoritas', icone: '<path d="M12 3l2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3 6.4 20.2l1.1-6.2L3 9.6l6.2-.9z"/>' },
];

const ZONAS = [
  ['recreio', 'Recreio & Macumba'],
  ['barra', 'Barra da Tijuca'],
  ['vargem', 'Vargens'],
  ['jacarepagua', 'Jacarepaguá'],
  ['zona-sul', 'Zona Sul'],
  ['centro', 'Centro'],
  ['tijuca', 'Tijuca'],
  ['zona-norte', 'Zona Norte'],
  ['zona-oeste', 'Zona Oeste'],
  ['litoral', 'Litoral RJ'],
  ['minhas', 'Minhas câmeras'],
  ['outra', 'Outras regiões'],
];
const ZONA_LABEL = Object.fromEntries(ZONAS);
const CATEGORIA_LABEL = { surf: 'Surf & Praias', corrio: 'COR.Rio · trânsito', outras: 'Outras câmeras' };
const ZONA_ORDEM = Object.fromEntries(ZONAS.map(([id], i) => [id, i]));

const FONTE_LABEL = {
  surfview: 'SurfView', wowza: 'Livecam', surfconnect: 'SurfConnect', climaaovivo: 'Clima ao Vivo',
  skyline: 'Skyline', youtube: 'YouTube', corrio: 'COR.Rio', praiabarra: 'PraiaBarra', externo: 'Externo', manual: 'Manual',
};

const HLS_CONFIG = {
  enableWorker: true,
  lowLatencyMode: false,
  liveSyncDurationCount: 3,
  liveMaxLatencyDurationCount: 8,
  maxBufferLength: 12,
  maxMaxBufferLength: 20,
  maxBufferSize: 8 * 1024 * 1024,
  backBufferLength: 10,
  manifestLoadingTimeOut: 10_000,
  manifestLoadingMaxRetry: 2,
  levelLoadingTimeOut: 10_000,
  levelLoadingMaxRetry: 4,
  fragLoadingTimeOut: 20_000,
  fragLoadingMaxRetry: 4,
  startFragPrefetch: true,
  capLevelToPlayerSize: true,
};

const ICONE = {
  play: '<svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z"/></svg>',
  estrela: '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 3l2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3 6.4 20.2l1.1-6.2L3 9.6l6.2-.9z"/></svg>',
  expandir: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M8 3H5a2 2 0 0 0-2 2v3M21 8V5a2 2 0 0 0-2-2h-3M16 21h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3"/></svg>',
  externo: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 4h6v6M20 4 10 14M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5"/></svg>',
  offline: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M2 2l20 20M8.5 8.5A5 5 0 0 0 7 12M4.9 4.9A10 10 0 0 0 2 12M16.7 16.7A5 5 0 0 1 12 17M19 19a10 10 0 0 1-7 3"/><circle cx="12" cy="12" r="1.5"/></svg>',
  recarregar: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M21 3v6h-6"/><path d="M3 12a9 9 0 0 1 15-6.7L21 9"/></svg>',
};

// ------------------------------------------------------------------ util

const $ = (sel, raiz = document) => raiz.querySelector(sel);

function el(tag, cls, txt) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (txt !== undefined) e.textContent = txt;
  return e;
}

const norm = (s) => String(s || '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

const armazenamento = {
  ler(chave, padrao) {
    try { const v = localStorage.getItem(chave); return v === null ? padrao : JSON.parse(v); } catch { return padrao; }
  },
  gravar(chave, valor) { try { localStorage.setItem(chave, JSON.stringify(valor)); } catch {} },
};

function tempoRelativo(iso) {
  if (!iso) return '—';
  const s = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000));
  if (s < 60) return 'agora';
  if (s < 3600) return `há ${Math.round(s / 60)} min`;
  return `há ${Math.round(s / 3600)} h`;
}

function postJson(url, corpo, opts = {}) {
  return fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(corpo ?? {}),
    ...opts,
  });
}

// ------------------------------------------------------------------ estado

const favoritos = new Set(armazenamento.ler('surfcam-favoritos', []));
const ui = {
  aba: 'surf',
  zona: null,
  busca: '',
  densidade: armazenamento.ler('surfcam-densidade', 'm'),
};

let catalogo = [];                 // surf + outras (vem de /api/catalogo)
let totalCorrio = 0;
let fontesStatus = [];
let corrio = null;                 // lazy (/api/corrio)
let corrioPromise = null;
let etagCatalogo = null;
let ultimaAtualizacao = null;
const porId = new Map();

function lerHash() {
  const p = new URLSearchParams(location.hash.slice(1));
  const aba = p.get('aba');
  if (ABAS.some((a) => a.id === aba)) ui.aba = aba;
  ui.zona = p.get('zona') || null;
  ui.busca = p.get('q') || '';
}

function escreverHash() {
  const p = new URLSearchParams();
  p.set('aba', ui.aba);
  if (ui.zona) p.set('zona', ui.zona);
  if (ui.busca) p.set('q', ui.busca);
  const novo = '#' + p.toString();
  if (location.hash !== novo) history.replaceState(null, '', novo);
}

function salvarFavoritos() { armazenamento.gravar('surfcam-favoritos', [...favoritos]); }

// ------------------------------------------------------------------ dados

async function carregarCatalogo() {
  const headers = etagCatalogo ? { 'If-None-Match': etagCatalogo } : {};
  const r = await fetch('/api/catalogo', { headers, cache: 'no-store', signal: AbortSignal.timeout(30_000) });
  if (r.status === 304) return false;
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  etagCatalogo = r.headers.get('ETag');
  const dados = await r.json();
  catalogo = dados.cameras || [];
  totalCorrio = dados.corrio?.total ?? totalCorrio;
  fontesStatus = dados.fontes || [];
  for (const c of catalogo) porId.set(c.id, c);
  if (dados.carregando) setTimeout(() => atualizar({ silencioso: true }), 5000);
  return true;
}

function carregarCorRio() {
  if (corrio) return Promise.resolve(corrio);
  if (!corrioPromise) {
    corrioPromise = fetch('/api/corrio', { signal: AbortSignal.timeout(30_000) })
      .then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
      .then((d) => {
        corrio = d.cameras || [];
        totalCorrio = corrio.length;
        for (const c of corrio) porId.set(c.id, c);
        return corrio;
      })
      .catch((e) => { corrioPromise = null; throw e; });
  }
  return corrioPromise;
}

async function renovarCamera(id) {
  try {
    const r = await postJson(`/api/camera/${encodeURIComponent(id)}/renovar`, {}, { signal: AbortSignal.timeout(25_000) });
    if (!r.ok) return null;
    const { camera } = await r.json();
    if (camera) {
      porId.set(camera.id, camera);
      const i = catalogo.findIndex((c) => c.id === camera.id);
      if (i >= 0) catalogo[i] = camera;
    }
    return camera;
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------ filtros

function camerasDaAba(aba = ui.aba) {
  if (aba === 'corrio') return corrio || [];
  if (aba === 'favoritas') {
    const lista = [...catalogo, ...(corrio || [])].filter((c) => favoritos.has(c.id));
    const ordemCat = { surf: 0, outras: 1, corrio: 2 };
    return lista.sort((a, b) => (ordemCat[a.categoria] ?? 9) - (ordemCat[b.categoria] ?? 9));
  }
  return catalogo.filter((c) => c.categoria === aba);
}

// ------------------------------------------------------------------ busca aproximada

const ABREV = {
  av: 'avenida', avda: 'avenida', r: 'rua', estr: 'estrada', est: 'estrada', pca: 'praca', pc: 'praca',
  pres: 'presidente', sen: 'senador', gal: 'general', gen: 'general', eng: 'engenheiro', dr: 'doutor',
  prof: 'professor', sta: 'santa', sto: 'santo', sra: 'senhora', nsa: 'nossa', mal: 'marechal', cel: 'coronel',
  alm: 'almirante', min: 'ministro', pte: 'ponte', vd: 'viaduto', lgo: 'largo', al: 'alameda', rod: 'rodovia',
  elev: 'elevado', tun: 'tunel', aerop: 'aeroporto', jd: 'jardim', jdm: 'jardim', vl: 'vila', pq: 'parque',
  copa: 'copacabana', jpa: 'jacarepagua', jacare: 'jacarepagua',
};
const PARADAS = new Set(['de', 'da', 'do', 'das', 'dos', 'e', 'x', 'a', 'o', 'em', 'na', 'no', 'com', 'p', 'esq', 'altura', 'prox', 'proximo']);

function tokens(texto) {
  return norm(texto)
    .replace(/[^a-z0-9]+/g, ' ')
    .split(' ')
    .filter((t) => t && !PARADAS.has(t))
    .map((t) => ABREV[t] || t);
}

function palavrasCamera(c) {
  if (!c._palavras) {
    const doTitulo = tokens(c.titulo);
    c._doTitulo = new Set(doTitulo);
    c._palavras = [...new Set([...doTitulo, ...tokens(`${ZONA_LABEL[c.zona] || ''} ${FONTE_LABEL[c.fonte] || ''}`)])];
    c._texto = doTitulo.join(' ');
  }
  return c._palavras;
}

/** Distância de edição (com transposição) limitada: devolve max+1 se passar do limite. */
function distancia(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let ant2 = null;
  let ant = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let menor = i;
    for (let j = 1; j <= b.length; j++) {
      const custo = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(ant[j] + 1, cur[j - 1] + 1, ant[j - 1] + custo);
      if (ant2 && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, ant2[j - 2] + 1);
      cur[j] = v;
      if (v < menor) menor = v;
    }
    if (menor > max) return max + 1;
    ant2 = ant;
    ant = cur;
  }
  return ant[b.length];
}

const tolerancia = (t) => (t.length <= 3 ? 0 : t.length <= 5 ? 1 : 2);

function pontuarPalavra(termo, palavra) {
  if (palavra === termo) return 3;
  if (palavra.startsWith(termo)) return termo.length >= 2 ? 2.6 : 1;
  if (termo.length >= 3 && palavra.includes(termo)) return 2;
  const tol = tolerancia(termo);
  if (!tol) return 0;
  const dInteira = distancia(termo, palavra, tol);
  const dPrefixo = palavra.length > termo.length ? distancia(termo, palavra.slice(0, termo.length), tol) : tol + 1;
  const d = Math.min(dInteira, dPrefixo);
  return d <= tol ? 1.6 - d * 0.35 : 0;
}

let cacheBusca = { chave: '', resultado: [] };

/** Busca em todas as câmeras: todos os termos precisam bater (exato, prefixo ou aproximado); ordena por relevância. */
function buscar(lista, consulta) {
  const termos = [...new Set(tokens(consulta))];
  if (!termos.length) return lista;
  const chave = `${termos.join(' ')}|${lista.length}`;
  if (cacheBusca.chave === chave) return cacheBusca.resultado;

  const memo = termos.map(() => new Map());
  const frase = termos.join(' ');
  const pontuados = [];
  for (const c of lista) {
    const palavras = palavrasCamera(c);
    let total = 0;
    let bateram = 0;
    termos.forEach((t, i) => {
      let melhor = 0;
      for (const p of palavras) {
        let s = memo[i].get(p);
        if (s === undefined) { s = pontuarPalavra(t, p); memo[i].set(p, s); }
        // bater só pelo rótulo da região/fonte vale menos que bater no nome da câmera
        if (!c._doTitulo.has(p)) s *= 0.45;
        if (s > melhor) melhor = s;
        if (melhor === 3) break;
      }
      if (melhor > 0) { bateram++; total += melhor; }
    });
    if (!bateram) continue;
    if (termos.length > 1 && c._texto.includes(frase)) total += 2;
    if (c.categoria === 'surf') total += 0.3;
    pontuados.push({ c, total, bateram });
  }

  let validos = pontuados.filter((p) => p.bateram === termos.length);
  // nada bate com todos os termos: aceita quem bate com quase todos (ranking mais baixo)
  if (!validos.length && termos.length > 1) validos = pontuados.filter((p) => p.bateram >= termos.length - 1);
  validos.sort((a, b) => b.bateram - a.bateram || b.total - a.total);
  const resultado = validos.map((p) => p.c);
  cacheBusca = { chave, resultado };
  return resultado;
}

function todasCameras() {
  const vistos = new Set();
  const out = [];
  for (const c of [...catalogo, ...(corrio || [])]) if (!vistos.has(c.id)) { vistos.add(c.id); out.push(c); }
  return out;
}

const buscando = () => Boolean(ui.busca.trim());

function baseFiltrada() {
  return buscando() ? buscar(todasCameras(), ui.busca) : camerasDaAba();
}

function ordenarPorZona(lista) {
  return lista
    .map((c, i) => [c, i])
    .sort(([a, ia], [b, ib]) => ((ZONA_ORDEM[a.zona] ?? 99) - (ZONA_ORDEM[b.zona] ?? 99)) || (ia - ib))
    .map(([c]) => c);
}

function camerasVisiveis() {
  let lista = baseFiltrada();
  if (ui.zona && (buscando() || ui.aba !== 'favoritas')) lista = lista.filter((c) => c.zona === ui.zona);
  if (buscando() || ui.aba === 'favoritas') return lista;
  return ordenarPorZona(lista);
}

// ------------------------------------------------------------------ cabeçalho / chips

function contarAba(id) {
  if (id === 'corrio') return corrio ? corrio.length : totalCorrio;
  if (id === 'favoritas') return favoritos.size;
  return catalogo.filter((c) => c.categoria === id).length;
}

function renderizarAbas() {
  const nav = $('#abas');
  if (!nav.childElementCount) {
    ABAS.forEach((aba, i) => {
      const b = el('button', 'aba');
      b.type = 'button';
      b.setAttribute('role', 'tab');
      b.dataset.aba = aba.id;
      b.title = `${aba.label} (${i + 1})`;
      b.innerHTML = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${aba.icone}</svg>`;
      b.append(el('span', 'aba-label', aba.label));
      if (aba.sub) b.append(el('span', 'aba-sub so-desktop', aba.sub));
      b.append(el('span', 'aba-n'));
      b.onclick = () => trocarAba(aba.id);
      nav.append(b);
    });
  }
  for (const b of nav.children) {
    const ativa = b.dataset.aba === ui.aba;
    b.classList.toggle('ativa', ativa);
    b.setAttribute('aria-selected', String(ativa));
    const n = contarAba(b.dataset.aba);
    b.querySelector('.aba-n').textContent = n ? n.toLocaleString('pt-BR') : '';
  }
}

function renderizarChips() {
  const bar = $('#chips');
  bar.replaceChildren();
  if (ui.aba === 'favoritas' && !buscando()) { bar.hidden = true; return; }
  bar.hidden = false;
  const base = baseFiltrada();
  const contagem = new Map();
  for (const c of base) contagem.set(c.zona, (contagem.get(c.zona) || 0) + 1);

  const chip = (id, label, n) => {
    const b = el('button', `chip${(ui.zona || null) === id ? ' ativo' : ''}`);
    b.type = 'button';
    b.append(el('span', null, label), el('span', 'chip-n', n.toLocaleString('pt-BR')));
    b.onclick = () => { ui.zona = id; aplicarVista(); };
    return b;
  };
  bar.append(chip(null, 'Todas', base.length));
  for (const [id, label] of ZONAS) if (contagem.get(id)) bar.append(chip(id, label, contagem.get(id)));
  // zona escolhida que não existe mais com a busca atual: mantém o chip visível
  if (ui.zona && !contagem.get(ui.zona)) bar.append(chip(ui.zona, ZONA_LABEL[ui.zona] || ui.zona, 0));
}

function atualizarStatus(texto, nivel) {
  $('#status').textContent = texto;
  $('#status-dot').dataset.nivel = nivel || 'ok';
}

function atualizarStatusFontes() {
  const falhas = fontesStatus.filter((f) => f.erro);
  const hora = ultimaAtualizacao ? ultimaAtualizacao.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '—';
  if (falhas.length) atualizarStatus(`${hora} · ${falhas.length} fonte${falhas.length > 1 ? 's' : ''} instável${falhas.length > 1 ? 'is' : ''}`, 'aviso');
  else atualizarStatus(hora, 'ok');
}

function renderizarFontes() {
  const lista = $('#lista-fontes');
  lista.replaceChildren();
  for (const f of fontesStatus) {
    const linha = el('div', 'fonte-linha');
    const dot = el('span', 'status-dot');
    dot.dataset.nivel = f.erro ? (f.temDados ? 'aviso' : 'erro') : f.temDados ? 'ok' : 'neutro';
    const info = el('div', 'fonte-info');
    info.append(el('strong', null, f.nome));
    const det = f.erro
      ? `${f.temDados ? 'usando última lista boa · ' : ''}erro: ${f.erro}`
      : f.temDados ? `atualizada ${tempoRelativo(f.atualizadoEm)} · ${f.duracaoMs} ms` : 'carregando…';
    info.append(el('span', 'fonte-det', det));
    linha.append(dot, info, el('span', 'fonte-n', f.total != null ? String(f.total) : '—'));
    lista.append(linha);
  }
}

// ------------------------------------------------------------------ alertas (COR.Rio / Defesa Civil / INMET)

const ALERTA_FONTE = { cor: 'COR.Rio', inmet: 'INMET' };
const ALERTA_SEV = { critico: 'Crítico', alto: 'Alto', moderado: 'Atenção', baixo: 'Baixo', info: 'Informativo' };
const ALERTA_ICONE = '<svg class="alerta-icone" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/></svg>';
const ALERTA_SETA = '<svg class="alerta-seta" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
// painel lateral fixo, só em telas largas e só na aba COR.Rio
const mqAlertas = matchMedia('(min-width: 1100px)');

let alertasLista = [];
let alertasCarregadoEm = 0;
const alertasAbertos = new Set();

function dataCurta(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

function origemAlerta(a) {
  if (a.fonte === 'cor' && /defesa civil/i.test(`${a.titulo} ${a.mensagem}`)) return 'Defesa Civil · COR.Rio';
  return ALERTA_FONTE[a.fonte] || a.fonte;
}

const alertasVisiveis = () => ui.aba === 'corrio' && mqAlertas.matches;

function renderizarAlertas() {
  const sec = $('#alertas');
  const mostrar = alertasVisiveis();
  document.body.classList.toggle('com-alertas', mostrar);
  sec.hidden = !mostrar;
  if (!mostrar) return;
  // primeira vez na aba COR.Rio (ou lista velha): busca agora
  if (Date.now() - alertasCarregadoEm > 3 * 60_000) carregarAlertas();
  sec.replaceChildren();

  const topo = el('div', 'alertas-topo');
  topo.append(el('h2', null, 'Alertas da cidade'), el('span', 'alertas-n', alertasLista.length ? String(alertasLista.length) : ''));
  sec.append(topo, el('p', 'alertas-sub', 'COR.Rio · Defesa Civil · INMET'));
  const lista = el('div', 'alertas-lista');
  sec.append(lista);
  if (!alertasCarregadoEm) { lista.append(el('p', 'alertas-vazio', 'Carregando alertas…')); return; }
  if (!alertasLista.length) { lista.append(el('p', 'alertas-vazio', 'Nenhum alerta ativo agora.')); return; }

  for (const a of alertasLista) {
    const card = el('article', 'alerta-card');
    card.dataset.sev = a.severidade;
    card.tabIndex = 0;
    card.setAttribute('role', 'button');
    const aberto = alertasAbertos.has(a.id);
    card.classList.toggle('aberto', aberto);
    card.setAttribute('aria-expanded', String(aberto));
    card.insertAdjacentHTML('afterbegin', ALERTA_ICONE);

    const corpo = el('div', 'alerta-corpo');
    const linha = el('div', 'alerta-linha');
    linha.append(el('span', 'alerta-badge', ALERTA_SEV[a.severidade] || a.severidade), el('span', 'alerta-titulo', a.titulo.replace(/^INMET · /, '')));
    const meta = el('div', 'alerta-fonte', `${origemAlerta(a)}${a.publicadoEm ? ' · ' + dataCurta(a.publicadoEm) : ''}${a.fimEm ? ' até ' + dataCurta(a.fimEm) : ''}`);
    corpo.append(linha, meta, el('div', 'alerta-msg', a.mensagem));
    card.append(corpo);
    card.insertAdjacentHTML('beforeend', ALERTA_SETA);

    const alternar = () => {
      if (alertasAbertos.has(a.id)) alertasAbertos.delete(a.id); else alertasAbertos.add(a.id);
      renderizarAlertas();
    };
    card.addEventListener('click', alternar);
    card.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); alternar(); } });
    lista.append(card);
  }
}

let alertasPromise = null;
function carregarAlertas() {
  if (alertasPromise) return alertasPromise;
  alertasPromise = (async () => {
    try {
      const r = await fetch('/api/alertas', { signal: AbortSignal.timeout(20_000) });
      if (!r.ok) return;
      const { alertas } = await r.json();
      alertasLista = Array.isArray(alertas) ? alertas : [];
    } catch {
      // alertas são complementares — falha silenciosa
    } finally {
      alertasCarregadoEm = Date.now();
      alertasPromise = null;
      if (alertasVisiveis()) renderizarAlertas();
    }
  })();
  return alertasPromise;
}

mqAlertas.addEventListener('change', () => renderizarAlertas());
new ResizeObserver(([e]) => {
  document.documentElement.style.setProperty('--topo-h', `${Math.round(e.target.getBoundingClientRect().height)}px`);
}).observe($('.topo'));

// ------------------------------------------------------------------ previsão Windguru (widget oficial)

const WG_SPOTS = [
  { id: 378046, nome: 'Macumba' },
  { id: 206885, nome: 'Prainha' },
  { id: 378045, nome: 'Grumari' },
  { id: 261810, nome: 'Barra da Tijuca' },
];
// Duas tabelas, como no site: ondas/swell (modelo 83, GFS-Wave) e vento/tempo (modelo 100, WG).
// vento em nós, onda em m, temperatura em °C
const WG_TABELAS = [
  { m: 83, p: 'HTSGW,PERPW,DIRPW,SWELL1,SWPER1,SWDIR1,SWELL2,SWPER2,SWDIR2,WVHGT,WVPER,WVDIR' },
  { m: 100, p: 'WINDSPD,GUST,SMER,TMPE,CDC,APCP1s,RATING' },
];
const wg = {
  spot: armazenamento.ler('surfcam-wg-spot', WG_SPOTS[0].id),
  aberto: true,
  carregadoSpot: null,
  carregadoEm: 0,
};

function carregarWidgetWindguru() {
  const corpo = $('#wg-corpo');
  const carregando = el('div', 'wg-carregando');
  carregando.append(el('span', 'spinner spinner-sm'), el('span', null, 'Carregando previsão…'));
  corpo.replaceChildren(carregando);
  const nomeSpot = WG_SPOTS.find((s) => s.id === wg.spot)?.nome || '';
  let pendentes = WG_TABELAS.length;
  const pronto = () => { if (--pendentes <= 0) carregando.remove(); };
  setTimeout(() => carregando.remove(), 10_000);

  for (const tab of WG_TABELAS) {
    // o widget oficial procura o elemento com id = uid e insere o iframe logo depois dele
    const uid = `wg_fwdg_${wg.spot}_${tab.m}_${Date.now()}`;
    const bloco = el('div', 'wg-tabela');
    const ancora = el('div', 'wg-ancora');
    ancora.id = uid;
    bloco.append(ancora);
    corpo.append(bloco);
    const args = [
      `s=${wg.spot}`, `m=${tab.m}`, `uid=${uid}`, 'wj=knots', 'tj=c', 'waj=m', 'tij=cm',
      'odh=0', 'doh=24', 'fhours=240', 'hrsm=2', 'vt=forecasts', 'lng=pt', 'idbs=1', `p=${tab.p}`,
    ];
    const script = document.createElement('script');
    script.src = `https://www.windguru.cz/js/widget.php?${args.join('&')}`;
    script.async = true;
    script.onload = () => {
      const iframe = bloco.querySelector('iframe');
      if (!iframe) return pronto();
      iframe.title = `Previsão Windguru · ${nomeSpot}`;
      iframe.addEventListener('load', pronto, { once: true });
    };
    script.onerror = () => { bloco.remove(); pronto(); if (!corpo.querySelector('iframe')) corpo.append(el('p', 'wg-erro', 'Windguru indisponível agora.')); };
    bloco.append(script);
  }
  wg.carregadoSpot = wg.spot;
  wg.carregadoEm = Date.now();
}

function renderizarWindguru() {
  const sec = $('#windguru');
  sec.hidden = ui.aba !== 'surf' || buscando();
  if (sec.hidden) return;

  const spots = $('#wg-spots');
  if (!spots.childElementCount) {
    for (const s of WG_SPOTS) {
      const b = el('button', 'wg-spot', s.nome);
      b.type = 'button';
      b.setAttribute('role', 'tab');
      b.dataset.spot = s.id;
      b.onclick = () => {
        wg.spot = s.id;
        armazenamento.gravar('surfcam-wg-spot', s.id);
        if (!wg.aberto) { wg.aberto = true; armazenamento.gravar('surfcam-wg-aberto', true); }
        renderizarWindguru();
      };
      spots.append(b);
    }
  }
  for (const b of spots.children) {
    const ativo = Number(b.dataset.spot) === wg.spot;
    b.classList.toggle('ativo', ativo);
    b.setAttribute('aria-selected', String(ativo));
  }
  $('#wg-link').href = `https://www.windguru.cz/${wg.spot}`;
  sec.classList.toggle('fechado', !wg.aberto);
  $('#wg-toggle').setAttribute('aria-expanded', String(wg.aberto));

  // carrega só quando aberto; recarrega ao trocar de spot ou se a previsão tiver mais de 1h
  if (wg.aberto && (wg.carregadoSpot !== wg.spot || Date.now() - wg.carregadoEm > 60 * 60_000)) carregarWidgetWindguru();
}

$('#wg-toggle').addEventListener('click', () => {
  wg.aberto = !wg.aberto;
  armazenamento.gravar('surfcam-wg-aberto', wg.aberto);
  renderizarWindguru();
});

// ------------------------------------------------------------------ players

const cards = new Map();           // id → ctx do card montado
const offline = new Map();         // id → { ate, msg }: lembra câmeras sem sinal entre trocas de aba
const ativos = new Set();          // ctx com player em execução

function contarTocando() {
  let n = 0;
  for (const c of ativos) if (c.estado === 'aovivo') n++;
  $('#n-tocando').textContent = String(n);
}

let rafTocando = 0;
function definirEstado(ctx, estado, msg = '') {
  if (estado === 'aovivo') offline.delete(ctx.cam.id);
  ctx.estado = estado;
  ctx.card.dataset.estado = estado;
  ctx.msg.textContent = msg;
  if (!rafTocando) rafTocando = requestAnimationFrame(() => { rafTocando = 0; contarTocando(); });
}

function criarVideo() {
  const v = document.createElement('video');
  v.muted = true;
  v.autoplay = true;
  v.playsInline = true;
  v.setAttribute('playsinline', '');
  v.setAttribute('muted', '');
  v.disablePictureInPicture = false;
  return v;
}

/** Detecta vídeo congelado: currentTime parado por muito tempo. */
function criarWatchdog(video, aoTravar) {
  let ultimo = -1;
  let desde = Date.now();
  let tocou = false;
  const aoTocar = () => { tocou = true; desde = Date.now(); };
  video.addEventListener('playing', aoTocar);
  const timer = setInterval(() => {
    if (document.hidden) { desde = Date.now(); return; }
    const t = video.currentTime;
    if (t !== ultimo) { ultimo = t; desde = Date.now(); return; }
    // antes do 1º frame a conexão pode demorar (câmera "fria"); depois, 18s congelado = travou
    const limite = tocou ? 18_000 : 45_000;
    if (Date.now() - desde > limite) { desde = Date.now(); aoTravar(); }
  }, 3000);
  return () => { clearInterval(timer); video.removeEventListener('playing', aoTocar); };
}

class PlayerHls {
  constructor(ctx) { this.ctx = ctx; }

  iniciar() {
    this.parado = false;
    this.urls = [...(this.ctx.cam.urls || [])];
    this.idx = 0;
    this.rodada = 0;
    this.video = criarVideo();
    this.video.addEventListener('playing', () => { this.rodada = 0; definirEstado(this.ctx, 'aovivo'); });
    this.video.addEventListener('waiting', () => { if (this.ctx.estado === 'aovivo') definirEstado(this.ctx, 'buffer', 'Carregando…'); });
    this.ctx.palco.replaceChildren(this.video);
    this.pararWatchdog = criarWatchdog(this.video, () => { if (this.ctx.estado !== 'reconectando') this.falha('travado'); });
    this.carregar();
  }

  carregar() {
    if (this.parado) return;
    this.destruirHls();
    if (this.ctx.estado !== 'reconectando') definirEstado(this.ctx, 'carregando', 'Conectando…');
    const url = this.urls[this.idx];
    if (!url) return this.falha('sem url');
    const video = this.video;

    if (window.Hls && Hls.isSupported()) {
      const hls = new Hls(HLS_CONFIG);
      const rec = { rede: 0, midia: 0 };
      hls.on(Hls.Events.ERROR, (_e, d) => {
        if (!d.fatal || this.parado) return;
        if (d.type === Hls.ErrorTypes.NETWORK_ERROR && !/manifest/i.test(d.details || '') && rec.rede < 2) {
          rec.rede++;
          setTimeout(() => { if (!this.parado && this.hls === hls) hls.startLoad(); }, 1000 * rec.rede);
          return;
        }
        if (d.type === Hls.ErrorTypes.MEDIA_ERROR && rec.midia < 2) {
          rec.midia++;
          if (rec.midia === 2) hls.swapAudioCodec();
          hls.recoverMediaError();
          return;
        }
        this.falha(d.details);
      });
      hls.on(Hls.Events.MANIFEST_PARSED, () => { video.play().catch(() => {}); });
      hls.on(Hls.Events.FRAG_LOADED, () => { rec.rede = 0; });
      hls.loadSource(url);
      hls.attachMedia(video);
      this.hls = hls;
    } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
      video.onerror = () => this.falha('nativo');
      video.src = url;
      video.play().catch(() => {});
    } else {
      this.ctx.falhou('Navegador sem suporte a HLS');
    }
  }

  falha() {
    if (this.parado) return;
    this.idx++;
    if (this.idx < this.urls.length) return this.carregar();
    this.destruirHls();
    this.rodada++;
    if (this.rodada > 3) return this.ctx.falhou('Offline');
    definirEstado(this.ctx, 'reconectando', `Reconectando… ${this.rodada}/3`);
    const espera = [0, 1500, 5000, 12000][this.rodada];
    clearTimeout(this.timer);
    this.timer = setTimeout(async () => {
      // pede ao servidor um link novo (tokens do Monuv/DVR expiram)
      const nova = await renovarCamera(this.ctx.cam.id);
      if (this.parado) return;
      if (nova?.urls?.length) { this.ctx.cam = nova; this.urls = [...nova.urls]; }
      this.idx = 0;
      this.carregar();
    }, espera);
  }

  destruirHls() {
    if (this.hls) { try { this.hls.destroy(); } catch {} this.hls = null; }
  }

  parar() {
    this.parado = true;
    clearTimeout(this.timer);
    this.pararWatchdog?.();
    this.destruirHls();
    if (this.video) {
      try { this.video.pause(); this.video.removeAttribute('src'); this.video.load(); } catch {}
      this.video.remove();
      this.video = null;
    }
  }
}

const sessoesCorRio = new Set();

// ICE servers (TURN) do COR: vêm no header Link do WHEP (X-Ice-Link). O servidor de
// mídia do COR precisa do TURN dele para relayar o vídeo; a 1ª tentativa (STUN)
// descobre e a reconexão usa. Igual ao player oficial.
let iceCacheCor = null;
const ICE_PADRAO_COR = [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun1.l.google.com:19302' }];
function parseIceServersCor(linkHeader) {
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

function encerrarSessaoCorRio(sessionId) {
  if (!sessionId) return;
  sessoesCorRio.delete(sessionId);
  postJson('/api/corrio/stop', { sessionId }, { keepalive: true }).catch(() => {});
}

class PlayerCorRio {
  constructor(ctx) { this.ctx = ctx; this.geracao = 0; }

  iniciar() {
    this.parado = false;
    this.tentativa = 0;
    this.video = criarVideo();
    this.video.addEventListener('playing', () => {
      this.tentativa = 0;
      clearTimeout(this.timerPrimeiroFrame);
      definirEstado(this.ctx, 'aovivo');
    });
    this.ctx.palco.replaceChildren(this.video);
    this.pararWatchdog = criarWatchdog(this.video, () => { if (this.ctx.estado !== 'reconectando') this.falha('travado'); });
    this.conectar();
  }

  async conectar() {
    if (this.parado) return;
    this.limparConexao();
    const geracao = ++this.geracao;
    const vigente = () => !this.parado && geracao === this.geracao;
    if (!this.tentativa) definirEstado(this.ctx, 'carregando', 'Conectando…');
    try {
      const r = await postJson(`/api/corrio/session/start/${this.ctx.cam.corrioApiId}/`, {}, { signal: AbortSignal.timeout(18_000) });
      // COR.Rio limitou o acesso: não insiste (cada tentativa estende o bloqueio)
      if (r.status === 429) {
        const { retryEmSeg, local } = await r.json().catch(() => ({}));
        this.limparConexao();
        return this.ctx.falhou(local ? `Muitas câmeras abertas, aguarde ~${retryEmSeg || 60}s` : 'COR.Rio limitou o acesso, tente mais tarde');
      }
      if (!r.ok) throw new Error(`sessão HTTP ${r.status}`);
      if (!iceCacheCor) { const ice = parseIceServersCor(r.headers.get('X-Ice-Link')); if (ice.length) iceCacheCor = ice; }
      const { sessionId } = await r.json();
      if (!sessionId) throw new Error('sem sessão');
      if (!vigente()) return encerrarSessaoCorRio(sessionId);
      this.sessionId = sessionId;
      sessoesCorRio.add(sessionId);

      const usouStun = !iceCacheCor;
      const pc = new RTCPeerConnection({ bundlePolicy: 'max-bundle', iceServers: iceCacheCor || ICE_PADRAO_COR });
      this.pc = pc;
      pc.addTransceiver('video', { direction: 'recvonly' });
      pc.addTransceiver('audio', { direction: 'recvonly' });
      pc.ontrack = (ev) => {
        if (ev.track.kind !== 'video' || !this.video) return;
        this.video.srcObject = new MediaStream([ev.track]);
        this.video.play().catch(() => {});
      };
      pc.onconnectionstatechange = () => {
        if (!vigente()) return;
        const s = pc.connectionState;
        if (s === 'connected') clearTimeout(this.timerDesconexao);
        else if (s === 'disconnected') {
          clearTimeout(this.timerDesconexao);
          this.timerDesconexao = setTimeout(() => { if (vigente() && pc.connectionState !== 'connected') this.falha('desconectado'); }, 6000);
        } else if (s === 'failed') this.falha('falhou');
      };

      await pc.setLocalDescription(await pc.createOffer());
      await new Promise((resolve) => {
        if (pc.iceGatheringState === 'complete') return resolve();
        const t = setTimeout(resolve, 2500);
        pc.addEventListener('icegatheringstatechange', () => {
          if (pc.iceGatheringState === 'complete') { clearTimeout(t); resolve(); }
        });
      });
      if (!vigente()) return;

      // câmera "fria" pode levar >10s para o servidor de mídia começar a puxar o vídeo
      if (this.tentativa === 0) this.timerAvisoLento = setTimeout(() => { if (vigente() && this.ctx.estado === 'carregando') this.ctx.msg.textContent = 'Acordando a câmera…'; }, 5000);
      const w = await postJson('/api/corrio/whep', { sessionId, sdpOffer: pc.localDescription.sdp }, { signal: AbortSignal.timeout(30_000) });
      if (!w.ok) {
        const corpo = await w.text().catch(() => '');
        // "source of path 'cXXXX' has timed out" = a câmera está sem sinal no próprio COR
        const semSinal = /source of path|timed out|no stream|not found/i.test(corpo);
        throw Object.assign(new Error(`WHEP HTTP ${w.status}`), { semSinal, codec: /codec/i.test(corpo) });
      }
      // 1ª tentativa (STUN) descobre os TURN do COR no header Link; reconecta usando-os
      if (usouStun) {
        const disc = parseIceServersCor(w.headers.get('X-Ice-Link'));
        if (disc.length) { iceCacheCor = disc; this.limparConexao(); return this.conectar(); }
      }
      const sdp = await w.text();
      if (!vigente()) return;
      await pc.setRemoteDescription({ type: 'answer', sdp });

      let falhasHb = 0;
      this.hb = setInterval(async () => {
        if (!vigente()) return;
        try {
          const h = await postJson('/api/corrio/heartbeat', { sessionId }, { signal: AbortSignal.timeout(8000) });
          if (!vigente()) return;
          if (h.status === 404 || h.status === 410 || h.status === 403) return this.falha('sessão expirou');
          falhasHb = h.ok ? 0 : falhasHb + 1;
        } catch { falhasHb++; }
        if (falhasHb >= 3 && vigente()) this.falha('heartbeat');
      }, 20_000);

      this.timerPrimeiroFrame = setTimeout(() => { if (vigente() && this.ctx.estado !== 'aovivo') this.falha('sem vídeo'); }, 20_000);
    } catch (e) {
      if (vigente()) this.falha(e?.message, e?.semSinal, e?.codec);
    }
  }

  falha(_motivo, semSinal = false, codec = false) {
    if (this.parado) return;
    this.limparConexao();
    // codec não suportado = limitação do navegador (ex.: sem H.264); repetir não resolve
    if (codec) return this.ctx.falhou('Navegador sem H.264');
    this.tentativa++;
    // sem sinal na origem: 1 nova tentativa e libera a vaga (tenta de novo sozinho em 90s)
    if (semSinal && this.tentativa > 1) return this.ctx.falhou('Sem sinal no COR.Rio');
    if (this.tentativa > 3) return this.ctx.falhou('Câmera offline');
    definirEstado(this.ctx, 'reconectando', `Reconectando… ${this.tentativa}/3`);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.conectar(), [0, 1000, 4000, 10_000][this.tentativa]);
  }

  limparConexao() {
    this.geracao++;
    clearInterval(this.hb);
    clearTimeout(this.timerDesconexao);
    clearTimeout(this.timerPrimeiroFrame);
    clearTimeout(this.timerAvisoLento);
    if (this.pc) { try { this.pc.close(); } catch {} this.pc = null; }
    if (this.sessionId) { encerrarSessaoCorRio(this.sessionId); this.sessionId = null; }
  }

  parar() {
    this.parado = true;
    clearTimeout(this.timer);
    this.pararWatchdog?.();
    this.limparConexao();
    if (this.video) { try { this.video.srcObject = null; } catch {} this.video.remove(); this.video = null; }
  }
}

class PlayerIframe {
  constructor(ctx) { this.ctx = ctx; }
  iniciar() {
    const cam = this.ctx.cam;
    const f = document.createElement('iframe');
    f.src = cam.tipo === 'youtube'
      ? `https://www.youtube.com/embed/${encodeURIComponent(cam.youtubeId)}?autoplay=1&mute=1&playsinline=1&rel=0&modestbranding=1`
      : cam.iframeUrl;
    f.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
    f.allowFullscreen = true;
    f.loading = 'eager';
    f.referrerPolicy = 'strict-origin-when-cross-origin';
    f.title = cam.titulo;
    definirEstado(this.ctx, 'carregando', 'Carregando…');
    f.addEventListener('load', () => definirEstado(this.ctx, 'aovivo'), { once: true });
    this.ctx.palco.replaceChildren(f);
    this.iframe = f;
  }
  parar() { this.iframe?.remove(); this.iframe = null; }
}

function criarPlayer(ctx) {
  switch (ctx.cam.tipo) {
    case 'hls': return new PlayerHls(ctx);
    case 'corrio': return new PlayerCorRio(ctx);
    case 'youtube':
    case 'iframe': return new PlayerIframe(ctx);
    default: return null;
  }
}

function iniciarPlayer(ctx) {
  if (ctx.player || ctx.cam.tipo === 'externo') return;
  const p = criarPlayer(ctx);
  if (!p) return;
  ctx.player = p;
  ctx.erroEm = 0;
  ativos.add(ctx);
  p.iniciar();
}

function pararPlayer(ctx, estado = 'ocioso') {
  clearTimeout(ctx.timerSaida);
  if (ctx.player) { try { ctx.player.parar(); } catch {} ctx.player = null; }
  ativos.delete(ctx);
  ctx.palco.replaceChildren();
  if (estado) definirEstado(ctx, estado, estado === 'fila' ? 'Toque para assistir' : '');
}

function distanciaDoCentro(ctx) {
  const r = ctx.card.getBoundingClientRect();
  return Math.abs(r.top + r.height / 2 - innerHeight / 2);
}

let timerAgendar = 0;
function agendar(atraso = 60) {
  clearTimeout(timerAgendar);
  timerAgendar = setTimeout(executarAgenda, atraso);
}

function executarAgenda() {
  if (document.hidden) return;
  const agora = Date.now();
  const candidatos = [];
  for (const ctx of cards.values()) {
    if (!ctx.visivel || ctx.player || ctx.reservado || ctx.cam.tipo === 'externo' || soNoClique(ctx.cam)) continue;
    if (ctx.estado === 'erro' && agora - ctx.erroEm < RETRY_AUTO_MS) continue;
    if (agora - ctx.visivelDesde < DWELL_MS) { agendar(DWELL_MS); continue; }
    candidatos.push(ctx);
  }
  if (!candidatos.length) return;
  candidatos.sort((a, b) => distanciaDoCentro(a) - distanciaDoCentro(b));

  // libera players que já saíram da tela (ainda no período de graça)
  for (const ctx of [...ativos]) {
    if (ativos.size < maxAtivos() || !candidatos.length) break;
    if (!ctx.visivel && !ctx.manual) pararPlayer(ctx);
  }

  let escalonamento = 0;
  for (const ctx of candidatos) {
    if (ativos.size >= maxAtivos()) { if (ctx.estado !== 'erro') definirEstado(ctx, 'fila', 'Toque para assistir'); continue; }
    ativos.add(ctx); // reserva a vaga já
    ctx.reservado = true;
    setTimeout(() => {
      ctx.reservado = false;
      if (ctx.player) return; // já iniciado manualmente
      ativos.delete(ctx);
      if (cards.get(ctx.cam.id) === ctx && ctx.visivel) iniciarPlayer(ctx);
    }, escalonamento);
    escalonamento += 120; // não dispara todas as conexões no mesmo instante
  }
}

function tocarManual(ctx) {
  if (ctx.cam.tipo === 'externo') return;
  if (ctx.player) pararPlayer(ctx, null);
  if (ativos.size >= maxAtivos()) {
    const vitima = [...ativos]
      .filter((c) => c !== ctx && c.player)
      .sort((a, b) => (a.visivel - b.visivel) || (distanciaDoCentro(b) - distanciaDoCentro(a)))[0];
    if (vitima) { vitima.manual = false; pararPlayer(vitima, vitima.visivel ? 'fila' : 'ocioso'); }
  }
  ctx.manual = true;
  iniciarPlayer(ctx);
}

const observador = new IntersectionObserver((entradas) => {
  for (const ent of entradas) {
    const ctx = ent.target._ctx;
    if (!ctx) continue;
    if (ent.isIntersecting) {
      clearTimeout(ctx.timerSaida);
      if (!ctx.visivel) ctx.visivelDesde = Date.now();
      ctx.visivel = true;
    } else {
      ctx.visivel = false;
      ctx.manual = false;
      if (ctx.player) {
        clearTimeout(ctx.timerSaida);
        ctx.timerSaida = setTimeout(() => { if (!ctx.visivel) pararPlayer(ctx); }, GRACA_SAIDA_MS);
      } else if (ctx.estado === 'fila') definirEstado(ctx, 'ocioso');
    }
  }
  agendar();
}, { rootMargin: '120px 0px', threshold: 0.15 });

// ------------------------------------------------------------------ cards

function rotuloZona(z) { return ZONA_LABEL[z] || z; }

function alternarFavorito(ctx) {
  const id = ctx.cam.id;
  if (favoritos.has(id)) favoritos.delete(id); else favoritos.add(id);
  salvarFavoritos();
  const ativo = favoritos.has(id);
  ctx.btnFav.classList.toggle('ativo', ativo);
  ctx.btnFav.setAttribute('aria-pressed', String(ativo));
  ctx.btnFav.title = ativo ? 'Remover dos favoritos' : 'Favoritar';
  renderizarAbas();
  if (ui.aba === 'favoritas' && !ativo) {
    desmontarCard(ctx);
    ctx.card.remove();
    if (!cards.size) aplicarVista();
  }
}

function telaCheia(ctx) {
  const alvo = ctx.midia;
  const v = ctx.palco.querySelector('video');
  if (document.fullscreenElement) return document.exitFullscreen().catch(() => {});
  if (alvo.requestFullscreen) alvo.requestFullscreen().catch(() => {});
  else if (v?.webkitEnterFullscreen) v.webkitEnterFullscreen();
  if (!ctx.player) tocarManual(ctx);
}

function criarCard(cam) {
  const card = el('article', 'cam');
  card.dataset.id = cam.id;
  card.dataset.tipo = cam.tipo;

  const midia = el('div', 'cam-midia');
  if (cam.thumbnail) midia.style.setProperty('--poster', `url("${encodeURI(cam.thumbnail)}")`);
  const palco = el('div', 'cam-palco');
  const overlay = el('div', 'cam-overlay');
  const msg = el('span', 'cam-msg');

  if (cam.tipo === 'externo') {
    const a = el('a', 'cam-acao');
    a.href = cam.linkExterno;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.innerHTML = ICONE.externo;
    a.setAttribute('aria-label', `Abrir ${cam.titulo} em nova aba`);
    overlay.append(a, el('span', 'cam-msg cam-msg-fixa', 'Abre no site da câmera'));
  } else {
    const btn = el('button', 'cam-acao');
    btn.type = 'button';
    btn.innerHTML = ICONE.play;
    btn.setAttribute('aria-label', `Assistir ${cam.titulo}`);
    const spinner = el('span', 'spinner spinner-sm');
    spinner.setAttribute('aria-hidden', 'true');
    const off = el('span', 'cam-off');
    off.innerHTML = ICONE.offline;
    const retry = el('button', 'cam-retry');
    retry.type = 'button';
    retry.innerHTML = `${ICONE.recarregar}<span>Tentar de novo</span>`;
    overlay.append(spinner, off, btn, msg, retry);
    btn.onclick = (e) => { e.stopPropagation(); tocarManual(ctx); };
    retry.onclick = (e) => { e.stopPropagation(); tocarManual(ctx); };
  }

  const selo = el('span', 'cam-selo');
  selo.append(el('span', 'cam-selo-dot'), document.createTextNode('AO VIVO'));
  const btnTela = el('button', 'cam-tela');
  btnTela.type = 'button';
  btnTela.innerHTML = ICONE.expandir;
  btnTela.title = 'Tela cheia';
  btnTela.setAttribute('aria-label', 'Tela cheia');
  midia.append(palco, overlay, selo);
  if (cam.tipo !== 'externo') midia.append(btnTela);

  const info = el('div', 'cam-info');
  const textos = el('div', 'cam-textos');
  const titulo = el('h3', 'cam-titulo', cam.titulo);
  titulo.title = cam.titulo;
  const meta = el('div', 'cam-meta');
  meta.append(el('span', null, rotuloZona(cam.zona)));
  meta.append(el('span', `cam-fonte fonte-${cam.fonte}`, FONTE_LABEL[cam.fonte] || cam.fonte));
  textos.append(titulo, meta);

  const btnFav = el('button', `cam-fav${favoritos.has(cam.id) ? ' ativo' : ''}`);
  btnFav.type = 'button';
  btnFav.innerHTML = ICONE.estrela;
  btnFav.title = favoritos.has(cam.id) ? 'Remover dos favoritos' : 'Favoritar';
  btnFav.setAttribute('aria-pressed', String(favoritos.has(cam.id)));
  btnFav.setAttribute('aria-label', 'Favoritar');
  info.append(textos, btnFav);

  card.append(midia, info);

  const ctx = {
    cam, card, midia, palco, msg, btnFav,
    estado: 'ocioso', player: null, visivel: false, visivelDesde: 0,
    manual: false, erroEm: 0, timerSaida: 0,
    falhou(texto) {
      pararPlayer(ctx, 'erro');
      ctx.erroEm = Date.now();
      ctx.manual = false;
      ctx.msg.textContent = texto || 'Offline';
      offline.set(cam.id, { ate: ctx.erroEm + RETRY_AUTO_MS, msg: ctx.msg.textContent });
      setTimeout(() => agendar(), RETRY_AUTO_MS + 100);
      agendar();
    },
  };
  card._ctx = ctx;
  definirEstado(ctx, cam.tipo === 'externo' ? 'externo' : 'ocioso');
  const off = offline.get(cam.id);
  if (off && off.ate > Date.now()) {
    definirEstado(ctx, 'erro', off.msg);
    ctx.erroEm = off.ate - RETRY_AUTO_MS;
  }

  btnFav.onclick = (e) => { e.stopPropagation(); alternarFavorito(ctx); };
  btnTela.onclick = (e) => { e.stopPropagation(); telaCheia(ctx); };
  midia.addEventListener('dblclick', () => telaCheia(ctx));

  cards.set(cam.id, ctx);
  observador.observe(card);
  return card;
}

function desmontarCard(ctx) {
  observador.unobserve(ctx.card);
  pararPlayer(ctx, null);
  clearTimeout(ctx.timerSaida);
  cards.delete(ctx.cam.id);
}

// ------------------------------------------------------------------ vista (grade)

const main = $('#main');
const sentinela = $('#sentinela');
let fila = [];                     // itens a renderizar: {tipo:'grupo'|'cam', ...}
let renderizados = 0;
let assinaturaVista = '';
let grade = null;

function montarItens(lista) {
  const itens = [];
  if (buscando()) {
    // resultados separados por categoria; a da aba atual vem primeiro
    const ordem = ['surf', 'corrio', 'outras'];
    if (ordem.includes(ui.aba)) ordem.sort((a, b) => (b === ui.aba) - (a === ui.aba));
    const porCat = new Map(ordem.map((k) => [k, []]));
    for (const c of lista) (porCat.get(c.categoria) || porCat.get('outras')).push(c);
    for (const cat of ordem) {
      const cams = porCat.get(cat);
      if (cat === 'corrio' && !corrio) {
        itens.push({ tipo: 'grupo', label: CATEGORIA_LABEL.corrio, sub: 'carregando…', categoria: cat });
        continue;
      }
      if (!cams.length) continue;
      itens.push({ tipo: 'grupo', label: CATEGORIA_LABEL[cat], sub: `${cams.length.toLocaleString('pt-BR')} resultado${cams.length > 1 ? 's' : ''}`, categoria: cat });
      for (const c of cams) itens.push({ tipo: 'cam', cam: c });
    }
    return itens;
  }
  const agrupar = ui.aba !== 'favoritas' && !ui.zona && new Set(lista.map((c) => c.zona)).size > 1;
  let zonaAtual = null;
  const contagem = new Map();
  if (agrupar) for (const c of lista) contagem.set(c.zona, (contagem.get(c.zona) || 0) + 1);
  for (const c of lista) {
    if (agrupar && c.zona !== zonaAtual) {
      zonaAtual = c.zona;
      itens.push({ tipo: 'grupo', zona: c.zona, n: contagem.get(c.zona) });
    }
    itens.push({ tipo: 'cam', cam: c });
  }
  return itens;
}

function criarGrupo(item) {
  const h = el('div', 'grupo');
  if (item.label) {
    if (item.categoria) h.classList.add('grupo-cat', `grupo-${item.categoria}`);
    h.append(el('h2', null, item.label), el('span', 'grupo-n', item.sub));
    return h;
  }
  h.append(el('h2', null, rotuloZona(item.zona)), el('span', 'grupo-n', `${item.n.toLocaleString('pt-BR')} câmera${item.n > 1 ? 's' : ''}`));
  return h;
}

function renderizarLote() {
  if (!grade) return;
  const frag = document.createDocumentFragment();
  let n = 0;
  while (renderizados < fila.length && n < LOTE) {
    const item = fila[renderizados++];
    if (item.tipo === 'grupo') {
      frag.append(criarGrupo(item));
    } else {
      frag.append(criarCard(item.cam));
      n++;
    }
  }
  grade.append(frag);
  sentinela.hidden = renderizados >= fila.length;
}

const observadorSentinela = new IntersectionObserver((ent) => {
  if (ent.some((e) => e.isIntersecting)) renderizarLote();
}, { rootMargin: '800px 0px' });
observadorSentinela.observe(sentinela);

function mensagemVazia(texto, sub, acao) {
  const box = el('div', 'estado-vazio');
  box.append(el('p', 'vazio-titulo', texto));
  if (sub) box.append(el('p', 'vazio-sub', sub));
  if (acao) box.append(acao);
  return box;
}

function renderizarVista({ manterRolagem = false } = {}) {
  const rolagem = scrollY;
  for (const ctx of [...cards.values()]) desmontarCard(ctx);
  ativos.clear();
  main.replaceChildren();
  grade = null;
  fila = [];
  renderizados = 0;
  main.dataset.densidade = ui.densidade;

  const lista = camerasVisiveis();
  assinaturaVista = `${ui.aba}|${ui.zona}|${ui.busca}|` + lista.map((c) => c.id).join(',');

  if (ui.aba === 'corrio' && !corrio && !buscando()) {
    main.append(mensagemVazia('Carregando câmeras do COR.Rio…', `${totalCorrio.toLocaleString('pt-BR')} câmeras de trânsito da cidade`));
    sentinela.hidden = true;
    return;
  }

  if (!lista.length) {
    let sub = '';
    let acao = null;
    if (ui.aba === 'favoritas') sub = 'Toque na estrela de qualquer câmera para ela aparecer aqui.';
    else if (ui.busca || ui.zona) {
      sub = 'Tente outro termo ou limpe os filtros.';
      acao = el('button', 'btn', 'Limpar filtros');
      acao.onclick = () => { ui.zona = null; ui.busca = ''; $('#busca').value = ''; aplicarVista(); };
    } else sub = 'Nenhuma câmera respondeu agora. O painel tenta de novo sozinho.';
    main.append(mensagemVazia(ui.aba === 'favoritas' ? 'Nenhuma favorita ainda' : 'Nenhuma câmera encontrada', sub, acao));
    sentinela.hidden = true;
    return;
  }

  grade = el('div', 'grade');
  main.append(grade);
  fila = montarItens(lista);
  renderizarLote();
  if (manterRolagem) scrollTo({ top: rolagem });
  while (manterRolagem && renderizados < fila.length && document.documentElement.scrollHeight < rolagem + innerHeight * 2) renderizarLote();
}

function assinaturaStream(c) {
  return c ? `${c.tipo}|${(c.urls || []).join(' ')}|${c.youtubeId || ''}|${c.corrioApiId || ''}` : '';
}

/**
 * Após um refresh em background: atualiza a grade por chave (id), sem reiniciar
 * players que continuam na lista. Só cards novos/removidos mexem no DOM.
 */
function reconciliarVista() {
  const lista = camerasVisiveis();
  const assinatura = `${ui.aba}|${ui.zona}|${ui.busca}|` + lista.map((c) => c.id).join(',');

  const atualizarDados = (ctx, cam) => {
    const mudouStream = assinaturaStream(ctx.cam) !== assinaturaStream(cam);
    ctx.cam = cam;
    // câmera em erro ganhou link novo → tenta de novo já
    if (mudouStream && ctx.estado === 'erro') ctx.erroEm = 0;
  };

  if (assinatura === assinaturaVista) {
    for (const cam of lista) { const ctx = cards.get(cam.id); if (ctx) atualizarDados(ctx, cam); }
    return agendar();
  }
  if (!grade || !lista.length) return renderizarVista({ manterRolagem: true });

  const novos = montarItens(lista);
  const ids = new Set(lista.map((c) => c.id));
  for (const ctx of [...cards.values()]) {
    if (!ids.has(ctx.cam.id)) { desmontarCard(ctx); ctx.card.remove(); }
  }
  for (const g of grade.querySelectorAll('.grupo')) g.remove();

  let limite = Math.min(novos.length, LOTE);
  novos.forEach((it, i) => { if (it.tipo === 'cam' && cards.has(it.cam.id)) limite = Math.max(limite, i + 1); });

  let ref = grade.firstChild;
  for (let i = 0; i < limite; i++) {
    const it = novos[i];
    let node;
    if (it.tipo === 'grupo') node = criarGrupo(it);
    else {
      const ctx = cards.get(it.cam.id);
      if (ctx) { atualizarDados(ctx, it.cam); node = ctx.card; } else node = criarCard(it.cam);
    }
    if (node === ref) ref = ref.nextSibling;
    else grade.insertBefore(node, ref);
  }
  fila = novos;
  renderizados = limite;
  assinaturaVista = assinatura;
  sentinela.hidden = renderizados >= fila.length;
  agendar();
}

function aplicarVista() {
  escreverHash();
  renderizarAbas();
  renderizarChips();
  renderizarWindguru();
  renderizarAlertas();
  if (buscando() || ui.aba === 'corrio' || (ui.aba === 'favoritas' && [...favoritos].some((id) => id.startsWith('corrio-')))) {
    if (!corrio) {
      carregarCorRio()
        .then(() => {
          renderizarAbas();
          if (buscando() || ui.aba === 'corrio' || ui.aba === 'favoritas') { renderizarChips(); renderizarVista(); }
        })
        .catch(() => { main.replaceChildren(mensagemVazia('COR.Rio indisponível', 'Não foi possível carregar a lista agora. Tente atualizar.')); });
    }
  }
  renderizarVista();
}

function trocarAba(id) {
  if (ui.aba === id && !buscando()) return;
  ui.aba = id;
  ui.zona = null;
  ui.busca = '';
  $('#busca').value = '';
  aplicarVista();
  scrollTo({ top: 0 });
}

// ------------------------------------------------------------------ atualização

let atualizando = false;
let pronto = false;

async function atualizar({ silencioso = false } = {}) {
  if (atualizando) return;
  atualizando = true;
  const btn = $('#btn-refresh');
  btn.classList.add('girando');
  if (!silencioso) atualizarStatus('Atualizando…', 'neutro');
  try {
    const mudou = await carregarCatalogo();
    ultimaAtualizacao = new Date();
    atualizarStatusFontes();
    if (!pronto) {
      pronto = true;
      aplicarVista();
    } else if (mudou) {
      renderizarAbas();
      renderizarChips();
      reconciliarVista();
    } else {
      agendar();
    }
  } catch {
    atualizarStatus(catalogo.length ? 'Sem conexão · usando última lista' : 'Erro ao carregar', 'erro');
    if (!catalogo.length) {
      main.replaceChildren(mensagemVazia('Não foi possível carregar as câmeras', 'Verifique sua conexão. Tentando de novo em instantes…'));
      setTimeout(() => atualizar({ silencioso: true }), 8000);
    }
  } finally {
    atualizando = false;
    btn.classList.remove('girando');
  }
}

// ------------------------------------------------------------------ eventos globais

let timerOculto = 0;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    timerOculto = setTimeout(() => { for (const ctx of [...ativos]) if (ctx.player) pararPlayer(ctx); }, OCULTO_PARAR_MS);
  } else {
    clearTimeout(timerOculto);
    const parado = Date.now() - (ultimaAtualizacao?.getTime() || 0) > REFRESH_MS;
    if (parado) atualizar({ silencioso: true });
    agendar(200);
  }
});

addEventListener('pagehide', () => {
  for (const sessionId of sessoesCorRio) {
    try {
      navigator.sendBeacon('/api/corrio/stop', new Blob([JSON.stringify({ sessionId })], { type: 'application/json' }));
    } catch {}
  }
  sessoesCorRio.clear();
});

addEventListener('hashchange', () => {
  const antes = `${ui.aba}|${ui.zona}|${ui.busca}`;
  lerHash();
  if (`${ui.aba}|${ui.zona}|${ui.busca}` !== antes) {
    const trocouAba = antes.split('|')[0] !== ui.aba;
    $('#busca').value = ui.busca;
    aplicarVista();
    if (trocouAba) scrollTo({ top: 0 });
  }
});

let timerScroll = 0;
addEventListener('scroll', () => { clearTimeout(timerScroll); timerScroll = setTimeout(() => agendar(0), 150); }, { passive: true });

const inputBusca = $('#busca');
let timerBusca = 0;
inputBusca.addEventListener('input', () => {
  clearTimeout(timerBusca);
  timerBusca = setTimeout(() => {
    const antes = ui.busca;
    ui.busca = inputBusca.value.trim();
    if (ui.busca === antes) return;
    // começou (ou limpou) a busca: zera o filtro de região para procurar em tudo
    if (!antes || !ui.busca) ui.zona = null;
    aplicarVista();
  }, 200);
});

document.addEventListener('keydown', (e) => {
  const digitando = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable;
  if (e.key === 'Escape' && e.target === inputBusca) {
    inputBusca.value = '';
    inputBusca.dispatchEvent(new Event('input'));
    inputBusca.blur();
    return;
  }
  if (digitando || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === '/') { e.preventDefault(); inputBusca.focus(); inputBusca.select(); }
  else if (e.key === 'r' || e.key === 'R') atualizar();
  else if (/^[1-4]$/.test(e.key)) trocarAba(ABAS[Number(e.key) - 1].id);
});

for (const b of document.querySelectorAll('#densidade button')) {
  b.addEventListener('click', () => {
    ui.densidade = b.dataset.densidade;
    armazenamento.gravar('surfcam-densidade', ui.densidade);
    marcarDensidade();
    main.dataset.densidade = ui.densidade;
    agendar(200);
  });
}
function marcarDensidade() {
  for (const b of document.querySelectorAll('#densidade button')) {
    const ativo = b.dataset.densidade === ui.densidade;
    b.classList.toggle('ativo', ativo);
    b.setAttribute('aria-pressed', String(ativo));
  }
}

const dlgFontes = $('#dlg-fontes');
$('#btn-fontes').addEventListener('click', () => { renderizarFontes(); dlgFontes.showModal(); });
dlgFontes.addEventListener('click', (e) => { if (e.target === dlgFontes) dlgFontes.close(); });
$('#btn-refresh').addEventListener('click', () => atualizar());

// ------------------------------------------------------------------ init

lerHash();
inputBusca.value = ui.busca;
marcarDensidade();
renderizarAbas();
if (ui.aba === 'corrio' || buscando()) carregarCorRio().catch(() => {});
atualizar();
renderizarAlertas();
setInterval(() => { if (!document.hidden) atualizar({ silencioso: true }); }, REFRESH_MS);
setInterval(() => { if (!document.hidden && alertasVisiveis()) carregarAlertas(); }, 3 * 60_000);
