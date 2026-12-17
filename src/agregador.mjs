/**
 * Agregador de fontes de câmeras.
 *
 * - Cada fonte tem cache próprio (stale-while-revalidate + último resultado bom).
 * - O catálogo sai normalizado, deduplicado e com `categoria`:
 *     surf   → câmeras de surf / praias
 *     corrio → câmeras de trânsito/cidade do COR.Rio (servidas à parte, são milhares)
 *     outras → turismo, cidades do interior, aeroporto, câmeras adicionadas manualmente
 */
import { createHash } from 'node:crypto';
import { criarFonteCacheada } from './cache.mjs';
import {
  buscarStreamsSurfView,
  buscarStreamsSurfConnectZonaOeste,
  buscarWowzaOnline,
} from './picos.mjs';
import { buscarCamerasClimaAoVivo } from './climaaovivo.mjs';
import { buscarCamerasSkyline } from './skyline.mjs';
import { buscarCamerasIframe } from './iframes.mjs';
import { buscarCamerasCorRio } from './corrio.mjs';
import { enhanceCameras } from './stream-enhancer.mjs';
import { geoDaCamera } from './geo-surf.mjs';

const MIN = 60 * 1000;
const ESPERA_FONTE_FRIA_MS = 9000;
const ZONAS_OCULTAS = new Set(['sp']);
const REMAP_ZONA = { macumba: 'recreio' };

const SIGLAS = new Set(['BRT', 'BRS', 'UPA', 'CET', 'COR', 'RJ', 'II', 'III', 'IV', 'VLT', 'CEP', 'PM', 'GM', 'UERJ', 'UFRJ', 'CIEP', 'TV', 'SESC', 'SENAI', 'INSS']);
const MINUSCULAS = new Set(['de', 'da', 'do', 'das', 'dos', 'e', 'x', 'a', 'o', 'em', 'na', 'no', 'com', 'p/']);

/** "AV. CESÁRIO DE MELO X ESTR. SANTA EUGÊNIA" → "Av. Cesário de Melo x Estr. Santa Eugênia" */
export function tituloLegivel(nome) {
  const texto = String(nome || '').replace(/\s+/g, ' ').trim();
  if (!texto || texto !== texto.toUpperCase()) return texto;
  return texto
    .split(' ')
    .map((palavra, i) => {
      if (SIGLAS.has(palavra.replace(/[^\p{L}]/gu, ''))) return palavra;
      const min = palavra.toLocaleLowerCase('pt-BR');
      if (i > 0 && MINUSCULAS.has(min)) return min;
      return min.replace(/^(\P{L}*)(\p{L})/u, (_, pre, letra) => pre + letra.toLocaleUpperCase('pt-BR'));
    })
    .join(' ');
}

function limparTitulo(titulo) {
  return String(titulo || '')
    .replace(/^SurfConnect\s*·\s*/i, '')
    .replace(/^SurfView\s*·?\s*/i, '')
    .replace(/\s*\(SurfView\)\s*$/i, '')
    .replace(/^COR\.Rio\s*·\s*/i, '')
    .trim();
}

function baseStream(url) {
  return String(url || '').split('?')[0].replace(/\/(playlist|index|chunklist[^/]*)\.m3u8$/, '');
}

function normalizarZona(z) {
  const zona = z || 'outra';
  return REMAP_ZONA[zona] || zona;
}

function normalizar(cam, padrao) {
  const base = {
    id: cam.id,
    titulo: limparTitulo(cam.titulo),
    categoria: cam.categoria || padrao.categoria,
    zona: normalizarZona(cam.zona),
    fonte: cam.fonte || padrao.fonte,
  };
  if (cam.thumbnail) base.thumbnail = cam.thumbnail;
  // lat/lon: usa o da origem (COR) ou a tabela de picos de surf/praia
  const geo = (cam.lat != null && cam.lon != null) ? { lat: cam.lat, lon: cam.lon } : geoDaCamera(cam.id);
  if (geo) { base.lat = geo.lat; base.lon = geo.lon; }
  if (cam.youtubeId) return { ...base, tipo: 'youtube', youtubeId: cam.youtubeId };
  if (cam.linkExterno) return { ...base, tipo: 'externo', linkExterno: cam.linkExterno };
  if (cam.iframeUrl) return { ...base, tipo: 'iframe', iframeUrl: cam.iframeUrl };
  const urls = (Array.isArray(cam.streamUrl) ? cam.streamUrl : [cam.streamUrl]).filter(Boolean);
  if (!urls.length) return null;
  return { ...base, tipo: 'hls', urls };
}

/** Qual fonte é dona de qual prefixo de id (para renovar tokens sob demanda). */
const PREFIXOS = [
  ['sv-', 'surfview'],
  ['wz-', 'wowza'],
  ['sc-', 'surfconnect'],
  ['cav-', 'climaaovivo'],
  ['sky-', 'skyline'],
  ['yt-', 'skyline'],
  ['ext-', 'externas'],
];

export function criarAgregador({ fetchImpl = globalThis.fetch, listarManuais = async () => [] } = {}) {
  const fontes = {
    surfview: criarFonteCacheada('SurfView', async () => {
      const cams = await buscarStreamsSurfView(fetchImpl);
      try { await enhanceCameras(cams, fetchImpl); } catch {}
      return cams;
    }, { ttlMs: 4 * MIN }),
    wowza: criarFonteCacheada('Wowza (Surfline/Livecam)', () => buscarWowzaOnline(fetchImpl), { ttlMs: 2 * MIN }),
    surfconnect: criarFonteCacheada('SurfConnect', () => buscarStreamsSurfConnectZonaOeste(fetchImpl), { ttlMs: 3 * MIN }),
    climaaovivo: criarFonteCacheada('Clima ao Vivo', () => buscarCamerasClimaAoVivo(fetchImpl), { ttlMs: 2 * MIN, maxIdadeMs: 5 * MIN }),
    skyline: criarFonteCacheada('YouTube / Skyline', () => buscarCamerasSkyline(fetchImpl), { ttlMs: 15 * MIN, maxIdadeMs: 6 * 60 * MIN }),
    externas: criarFonteCacheada('Links externos', async () => buscarCamerasIframe(), { ttlMs: 60 * MIN }),
    corrio: criarFonteCacheada('COR.Rio', async () => {
      const cams = await buscarCamerasCorRio(fetchImpl);
      return cams.map((c) => ({
        id: c.id,
        titulo: tituloLegivel(limparTitulo(c.titulo)),
        categoria: 'corrio',
        zona: normalizarZona(c.zona),
        fonte: 'corrio',
        tipo: 'corrio',
        corrioApiId: c.corrioApiId,
        lat: c.lat,
        lon: c.lon,
      }));
    }, { ttlMs: 6 * 60 * MIN, maxIdadeMs: 7 * 24 * 60 * MIN }),
  };

  // Ordem importa: a primeira fonte que trouxer um stream "ganha" na deduplicação.
  const ORDEM = [
    ['surfview', { categoria: 'surf', fonte: 'surfview' }],
    ['wowza', { categoria: 'surf', fonte: 'wowza' }],
    ['surfconnect', { categoria: 'surf', fonte: 'surfconnect' }],
    ['climaaovivo', { categoria: 'surf', fonte: 'climaaovivo' }],
    ['skyline', { categoria: 'outras', fonte: 'youtube' }],
    ['externas', { categoria: 'surf', fonte: 'externo' }],
  ];

  async function obterComEspera(fonte, forcar = false) {
    let timer;
    const espera = new Promise((resolve) => { timer = setTimeout(() => resolve(null), ESPERA_FONTE_FRIA_MS); });
    try {
      return await Promise.race([fonte.obter({ forcar }), espera]);
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  let ultimoCatalogo = null;

  async function catalogo() {
    const [listas] = await Promise.all([
      Promise.all(ORDEM.map(([chave]) => obterComEspera(fontes[chave]))),
      obterComEspera(fontes.corrio), // garante o total do COR.Rio no catálogo (vem de arquivo local)
    ]);
    const cameras = [];
    const ids = new Set();
    const bases = new Set();

    ORDEM.forEach(([, padrao], i) => {
      for (const bruta of listas[i] || []) {
        const cam = normalizar(bruta, padrao);
        if (!cam || ids.has(cam.id) || ZONAS_OCULTAS.has(cam.zona)) continue;
        if (cam.tipo === 'hls') {
          const base = baseStream(cam.urls[0]);
          if (bases.has(base)) continue;
          for (const u of cam.urls) bases.add(baseStream(u));
        }
        ids.add(cam.id);
        cameras.push(cam);
      }
    });

    try {
      for (const m of await listarManuais()) {
        const bruta = { id: m.id, titulo: m.titulo, zona: 'minhas', categoria: 'outras', fonte: 'manual' };
        if (m.tipo === 'hls') bruta.streamUrl = m.valor;
        else if (m.tipo === 'youtube') bruta.youtubeId = m.valor;
        else if (m.tipo === 'iframe') bruta.iframeUrl = m.valor;
        const cam = normalizar(bruta, bruta);
        if (cam && !ids.has(cam.id)) { ids.add(cam.id); cameras.push(cam); }
      }
    } catch {}

    const corrioStatus = fontes.corrio.status();
    const statusFontes = Object.values(fontes).map((f) => f.status());
    const corpo = {
      cameras,
      corrio: { total: corrioStatus.total ?? 0 },
      fontes: statusFontes,
      carregando: statusFontes.some((s) => s.carregando && !s.temDados),
    };
    // ETag só pelo conteúdo relevante (tempo de resposta/horário da fonte não invalida o cache do cliente)
    const essencial = { cameras, corrio: corpo.corrio, fontes: statusFontes.map((s) => [s.nome, s.temDados, Boolean(s.erro)]) };
    const etag = '"' + createHash('sha1').update(JSON.stringify(essencial)).digest('base64url').slice(0, 20) + '"';
    ultimoCatalogo = { ...corpo, geradoEm: new Date().toISOString(), etag };
    return ultimoCatalogo;
  }

  async function corrio() {
    const cameras = await fontes.corrio.obter();
    return cameras;
  }

  async function renovar(id) {
    const par = PREFIXOS.find(([prefixo]) => id.startsWith(prefixo));
    if (par) await obterComEspera(fontes[par[1]], true);
    const cat = await catalogo();
    return cat.cameras.find((c) => c.id === id) || null;
  }

  function aquecer() {
    for (const f of Object.values(fontes)) f.aquecer();
  }

  function status() {
    return Object.values(fontes).map((f) => f.status());
  }

  return { fontes, catalogo, corrio, renovar, aquecer, status, ultimo: () => ultimoCatalogo };
}
