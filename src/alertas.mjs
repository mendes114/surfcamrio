import { criarFonteCacheada } from './cache.mjs';

const COR_API = 'https://appcor.cor-rio.work';
const INMET_API = 'https://apiprevmet3.inmet.gov.br/avisos/ativos';

const SEVERIDADE_COR = {
  info: 'info',
  baixo: 'baixo',
  moderado: 'moderado',
  alto: 'alto',
  critico: 'critico',
};

const SEVERIDADE_INMET = {
  'Perigo Potencial': 'moderado',
  'Perigo': 'alto',
  'Grande Perigo': 'critico',
};

const GEOCODE_CIDADE_RIO = '3304557';

async function buscarAlertasCor(fetchImpl) {
  const res = await fetchImpl(`${COR_API}/api/alertas/`, {
    headers: {
      'Accept': 'application/json',
      'User-Agent': 'okhttp/4.12.0',
      'Origin': COR_API,
      'Referer': COR_API + '/',
    },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`COR alertas HTTP ${res.status}`);
  const dados = await res.json();
  return (Array.isArray(dados) ? dados : [])
    .filter(a => a.is_active)
    .map(a => ({
      id: `cor-${a.id}`,
      fonte: 'cor',
      titulo: a.title || '',
      mensagem: (a.message || '').replace(/\r\n/g, '\n').trim(),
      severidade: SEVERIDADE_COR[a.severity] || 'info',
      // o COR às vezes grava published_at com dia/mês trocados (cai no futuro): usa a criação
      publicadoEm: Date.parse(a.published_at) > Date.now() + 60 * 60 * 1000 ? a.created_at : (a.published_at || a.created_at),
      atualizadoEm: a.updated_at,
      geojson: a.area_geojson || null,
    }));
}

function alertaAfetaRJ(a) {
  return String(a.geocodes || '').split(',').some(g => g.trim() === GEOCODE_CIDADE_RIO);
}

async function buscarAlertasInmet(fetchImpl) {
  const res = await fetchImpl(INMET_API, {
    headers: { 'Accept': 'application/json' },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`INMET HTTP ${res.status}`);
  const dados = await res.json();
  const todos = [...(dados.hoje || []), ...(dados.futuro || [])];
  return todos
    .filter(a => !a.encerrado && alertaAfetaRJ(a))
    .map(a => {
      const municipiosRJ = String(a.municipios || '')
        .split(',')
        .map(m => m.trim())
        .filter(m => / - RJ \(\d+\)$/.test(m));
      return {
        id: `inmet-${a.id_aviso}-${a.id_sequencia || 0}`,
        fonte: 'inmet',
        titulo: `INMET · ${a.descricao || 'Aviso Meteorológico'}`,
        mensagem: [
          ...(a.riscos ? [a.riscos].flat() : []),
          ...(a.instrucoes ? [a.instrucoes].flat() : []),
          municipiosRJ.length ? `Inclui a cidade do Rio e mais ${municipiosRJ.length - 1} municípios do RJ.` : '',
        ].filter(Boolean).join('\n\n'),
        severidade: SEVERIDADE_INMET[a.severidade] || 'info',
        cor: a.aviso_cor || null,
        publicadoEm: a.inicio || a.data_inicio,
        fimEm: a.fim || a.data_fim,
      };
    });
}

export function criarFonteAlertas({ fetchImpl = globalThis.fetch } = {}) {
  const fonte = criarFonteCacheada('Alertas', async () => {
    const [cor, inmet] = await Promise.allSettled([
      buscarAlertasCor(fetchImpl),
      buscarAlertasInmet(fetchImpl),
    ]);
    if (cor.status === 'rejected' && inmet.status === 'rejected') throw cor.reason;
    const vistos = new Set();
    const alertas = [
      ...(cor.status === 'fulfilled' ? cor.value : []),
      ...(inmet.status === 'fulfilled' ? inmet.value : []),
    ].filter((a) => {
      const chave = `${a.fonte}|${a.titulo}|${a.mensagem}`;
      return !vistos.has(chave) && vistos.add(chave);
    });
    alertas.sort((a, b) => {
      const ordem = { critico: 0, alto: 1, moderado: 2, baixo: 3, info: 4 };
      return (ordem[a.severidade] ?? 5) - (ordem[b.severidade] ?? 5);
    });
    return alertas;
  }, { ttlMs: 3 * 60 * 1000, maxIdadeMs: 10 * 60 * 1000 });

  return fonte;
}
