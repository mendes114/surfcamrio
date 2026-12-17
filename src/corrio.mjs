import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const COR_API = 'https://appcor.cor-rio.work';
const COR_ORIGIN = 'https://appcor.cor-rio.work';
const COR_UA = 'Mozilla/5.0 (Linux; Android 14; SM-S918B Build/UP1A.231005.007; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.6778.135 Mobile Safari/537.36';
const __dirname = dirname(fileURLToPath(import.meta.url));
const CACHE_PATH = join(__dirname, '..', 'corrio-cameras.json');

const BAIRROS_FILTRO = [
  'barra', 'recreio', 'macumba', 'prainha', 'joatinga', 'reserva',
  'grumari', 'sernambetiba', 'lucio costa', 'lúcio costa',
  'americas', 'américas', 'novo leblon', 'fashion mall',
  'lagoa-barra', 'lagoa barra', 'barra point', 'eurobarra',
  'ivan lins', 'eco orla', 'glaucio gil', 'contorno',
  'vargem', 'camorim',
];

const COORD_VARGEM = { minLat: -23.03, maxLat: -22.92, minLon: -43.53, maxLon: -43.38 };

function ehAreaVargem(lat, lon) {
  return lat > COORD_VARGEM.minLat && lat < COORD_VARGEM.maxLat &&
         lon > COORD_VARGEM.minLon && lon < COORD_VARGEM.maxLon;
}

function ehAreaBarra(nome) {
  const lower = nome.toLowerCase();
  return BAIRROS_FILTRO.some(kw => lower.includes(kw));
}

const ZONAS_GEO = [
  { id: 'centro',      minLat: -22.915, maxLat: -22.895, minLon: -43.195, maxLon: -43.165 },
  { id: 'zona-sul',    minLat: -23.015, maxLat: -22.905, minLon: -43.265, maxLon: -43.165 },
  { id: 'tijuca',      minLat: -22.945, maxLat: -22.895, minLon: -43.30, maxLon: -43.21 },
  { id: 'barra',       minLat: -23.025, maxLat: -22.975, minLon: -43.46, maxLon: -43.27 },
  { id: 'recreio',     minLat: -23.040, maxLat: -23.005, minLon: -43.55, maxLon: -43.42 },
  { id: 'vargem',      minLat: -23.015, maxLat: -22.935, minLon: -43.55, maxLon: -43.37 },
  { id: 'jacarepagua', minLat: -22.975, maxLat: -22.905, minLon: -43.42, maxLon: -43.30 },
  { id: 'zona-norte',  minLat: -22.915, maxLat: -22.80, minLon: -43.40, maxLon: -43.17 },
  { id: 'zona-oeste',  minLat: -23.04, maxLat: -22.84, minLon: -43.72, maxLon: -43.52 },
];

const ZONA_KEYWORDS = {
  'recreio': ['recreio', 'pontal'],
  'barra': ['barra da tijuca', 'barra point', 'fashion mall', 'eurobarra', 'novo leblon'],
  'zona-sul': ['copacabana', 'ipanema', 'leblon', 'botafogo', 'flamengo', 'leme', 'catete', 'laranjeiras', 'humaita', 'humaitá', 'urca', 'glória', 'gloria', 'cosme velho', 'santa teresa', 'vidigal', 'rocinha', 'gávea', 'gavea', 'jardim botânico', 'jardim botanico', 'lagoa', 'são conrado', 'sao conrado', 'niemeyer'],
  'centro': ['pres. vargas', 'rio branco', 'república', 'republica', 'av. brasil', 'caju', 'cidade nova', 'lapa', 'praça mauá', 'praca maua', 'saúde', 'saude', 'gamboa', 'santo cristo', 'port maravilha'],
  'tijuca': ['tijuca', 'grajaú', 'grajau', 'menezes cortes', 'menezes c', 'andaraí', 'andarai', 'maracanã', 'maracana', 'vila isabel', 'usina', 'alto da boa vista'],
  'vargem': ['vargem', 'camorim'],
  'jacarepagua': ['jacarepagu', 'taquara', 'tanque', 'praça seca', 'praca seca', 'freguesia', 'pechincha', 'anil', 'curicica', 'gardênia', 'gardenia', 'cidade de deus'],
  'zona-norte': ['méier', 'meier', 'engenho', 'penha', 'olaria', 'ramos', 'bonsucesso', 'manguinhos', 'maré', 'mare', 'ilha do governador', 'ilha do fundão', 'ilha do fundao', 'irajá', 'iraja', 'vicente de carvalho', 'pilares', 'abolição', 'abolicao', 'cascadura', 'madureira', 'campinho', 'turiaçu', 'rocha miranda', 'honório gurgel', 'coelho neto', 'pavuna', 'del castilho', 'benfica', 'são cristóvão', 'sao cristovao', 'triagem', 'tomás coelho'],
  'zona-oeste': ['santa cruz', 'campo grande', 'bangu', 'realengo', 'padre miguel', 'senador camará', 'senador camara', 'guaratiba', 'sepetiba', 'cosmos', 'inhoaíba', 'inhoaiba', 'paciência', 'paciencia', 'pedra de guaratiba', 'grota funda'],
};

function inferirZonaCorRio(nome, lat, lon) {
  const lower = nome.toLowerCase();
  for (const [zonaId, keywords] of Object.entries(ZONA_KEYWORDS)) {
    if (keywords.some(kw => lower.includes(kw))) return zonaId;
  }
  for (const z of ZONAS_GEO) {
    if (lat >= z.minLat && lat <= z.maxLat && lon >= z.minLon && lon <= z.maxLon) return z.id;
  }
  return 'outra';
}

async function carregarCacheLocal() {
  try {
    const raw = await readFile(CACHE_PATH, 'utf-8');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

async function buscarListaCompleta(fetchImpl, tentativas = 5) {
  for (let i = 0; i < tentativas; i++) {
    try {
      const res = await fetchImpl(`${COR_API}/api/cameras/?limit=0`, {
        headers: {
          'Accept': 'application/json',
          'User-Agent': COR_UA,
          'Origin': COR_ORIGIN,
          'Referer': COR_ORIGIN + '/',
        },
        signal: AbortSignal.timeout(60000),
      });
      if (!res.ok) throw new Error(`COR API HTTP ${res.status}`);
      const dados = await res.json();
      const arr = Array.isArray(dados) ? dados : (dados.cameras || []);
      if (arr.some(c => c && c.cameraId)) return arr;
    } catch { /* retenta */ }
    if (i < tentativas - 1) await new Promise(r => setTimeout(r, 500));
  }
  return null;
}

export async function buscarCamerasCorRio(fetchImpl = globalThis.fetch) {
  let todas = await buscarListaCompleta(fetchImpl);
  if (!todas) todas = await carregarCacheLocal();
  if (!todas) throw new Error('Falha ao buscar câmeras COR.Rio (API e cache indisponíveis)');

  const vistas = new Set();
  return todas
    .filter(c => c && c.apiId)
    .map(c => {
      const apiId = String(c.apiId).padStart(6, '0');
      return {
        id: `corrio-${apiId}`,
        titulo: `COR.Rio · ${c.nome}`,
        streamType: 'corrio',
        corrioApiId: apiId,
        cameraId: c.cameraId,
        lat: c.lat,
        lon: c.lon,
        zona: inferirZonaCorRio(c.nome, c.lat, c.lon),
      };
    })
    .filter(c => !vistas.has(c.corrioApiId) && vistas.add(c.corrioApiId));
}

export async function proxySessionStart(apiId, fetchImpl = globalThis.fetch) {
  const res = await fetchImpl(`${COR_API}/api/camera/player/session/start/${encodeURIComponent(apiId)}/`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Origin': COR_ORIGIN, 'User-Agent': COR_UA },
    body: '{}',
    signal: AbortSignal.timeout(15000),
  });
  const body = await res.text();
  return { status: res.status, body };
}

export async function proxyWhep(sessionId, sdpOffer, fetchImpl = globalThis.fetch) {
  const res = await fetchImpl(`${COR_API}/api/camera/player/whep/`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/sdp',
      'X-Camera-Session': sessionId,
      'Origin': COR_ORIGIN,
      'User-Agent': COR_UA,
    },
    body: sdpOffer,
    signal: AbortSignal.timeout(25000),
  });
  const body = await res.text();
  const linkHeader = res.headers.get('Link') || '';
  return { status: res.status, body, linkHeader };
}

export async function proxyHeartbeat(sessionId, fetchImpl = globalThis.fetch) {
  const res = await fetchImpl(`${COR_API}/api/camera/player/session/heartbeat/`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Origin': COR_ORIGIN, 'User-Agent': COR_UA },
    body: JSON.stringify({ sessionId }),
    signal: AbortSignal.timeout(5000),
  });
  return { status: res.status };
}

export async function proxySessionStop(sessionId, fetchImpl = globalThis.fetch) {
  const res = await fetchImpl(`${COR_API}/api/camera/player/session/stop/`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Origin': COR_ORIGIN, 'User-Agent': COR_UA },
    body: JSON.stringify({ sessionId }),
    signal: AbortSignal.timeout(5000),
  });
  return { status: res.status };
}
