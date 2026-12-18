import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { criarArmazenamento } from './armazenamento.mjs';
import {
  PICOS,
  direcaoCardeal,
  extrairIdYoutube,
  extrairUrlHls,
  montarUrlOpenMeteoMar,
  montarUrlOpenMeteoTempo,
} from './picos.mjs';
import { criarAgregador } from './agregador.mjs';
import { criarFonteCacheada } from './cache.mjs';
import {
  proxySessionStart,
  proxyWhep,
  proxyHeartbeat,
  proxySessionStop,
} from './corrio.mjs';
import { criarFonteAlertas } from './alertas.mjs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const leiseca = require('./leiseca.cjs');

const __dirname = dirname(fileURLToPath(import.meta.url));
const PASTA_RAIZ = resolve(__dirname, '..');
const PASTA_PUBLIC = join(PASTA_RAIZ, 'public');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

function aceitaGzip(req) {
  return /\bgzip\b/.test(String(req?.headers?.['accept-encoding'] || ''));
}

function enviarCorpo(req, res, status, corpo, headers) {
  const buf = Buffer.isBuffer(corpo) ? corpo : Buffer.from(corpo);
  const h = { ...headers, Vary: 'Accept-Encoding' };
  const semCorpo = req?.method === 'HEAD';
  if (buf.length > 1024 && aceitaGzip(req)) {
    h['Content-Encoding'] = 'gzip';
    return res.writeHead(status, h).end(semCorpo ? undefined : gzipSync(buf));
  }
  return res.writeHead(status, h).end(semCorpo ? undefined : buf);
}

/** JSON com gzip opcional e ETag (responde 304 se o cliente já tem a versão). */
function enviarJson(res, status, corpo, { etag, cache = 'no-store' } = {}) {
  const req = res.req;
  const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': cache };
  if (etag) {
    headers.ETag = etag;
    if (req?.headers?.['if-none-match'] === etag) return res.writeHead(304, headers).end();
  }
  return enviarCorpo(req, res, status, JSON.stringify(corpo), headers);
}

async function lerCorpoJson(req, limiteBytes = 64 * 1024) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > limiteBytes) {
      throw Object.assign(new Error('Corpo da requisição excede o limite.'), { status: 413 });
    }
    chunks.push(chunk);
  }
  const texto = Buffer.concat(chunks).toString('utf8').trim();
  if (!texto) return {};
  try {
    return JSON.parse(texto);
  } catch {
    throw Object.assign(new Error('JSON inválido.'), { status: 400 });
  }
}

async function buscarCondicoesPico(pico, fetchImpl) {
  const [resMar, resTempo] = await Promise.all([
    fetchImpl(montarUrlOpenMeteoMar(pico.latitude, pico.longitude), {
      signal: AbortSignal.timeout(10000),
    }),
    fetchImpl(montarUrlOpenMeteoTempo(pico.latitude, pico.longitude), {
      signal: AbortSignal.timeout(10000),
    }),
  ]);

  if (!resMar.ok) {
    throw new Error(`Open-Meteo Marine HTTP ${resMar.status}`);
  }
  if (!resTempo.ok) {
    throw new Error(`Open-Meteo Weather HTTP ${resTempo.status}`);
  }

  const dadosMar = await resMar.json();
  const dadosTempo = await resTempo.json();
  const marAtual = dadosMar?.current ?? {};
  const tempoAtual = dadosTempo?.current ?? {};
  const horaria = dadosMar?.hourly ?? {};
  const tempos = Array.isArray(horaria.time) ? horaria.time : [];

  const agoraIso = new Date().toISOString().slice(0, 13);
  let indiceInicio = tempos.findIndex((t) => t.slice(0, 13) >= agoraIso);
  if (indiceInicio < 0) indiceInicio = 0;

  const proximasHoras = [];
  for (let i = indiceInicio; i < Math.min(indiceInicio + 12, tempos.length); i++) {
    const dir = horaria.wave_direction?.[i] ?? null;
    proximasHoras.push({
      hora: tempos[i],
      alturaOndaM: horaria.wave_height?.[i] ?? null,
      alturaSwellM: horaria.swell_wave_height?.[i] ?? null,
      periodoSwellS: horaria.swell_wave_period?.[i] ?? null,
      direcaoGraus: dir,
      direcaoCardeal: direcaoCardeal(dir),
    });
  }

  return {
    id: pico.id,
    nome: pico.nome,
    bairro: pico.bairro,
    latitude: pico.latitude,
    longitude: pico.longitude,
    atualizadoEm: marAtual.time || tempoAtual.time || new Date().toISOString(),
    onda: {
      alturaM: marAtual.wave_height ?? null,
      direcaoGraus: marAtual.wave_direction ?? null,
      direcaoCardeal: direcaoCardeal(marAtual.wave_direction),
      periodoS: marAtual.wave_period ?? null,
      swellAlturaM: marAtual.swell_wave_height ?? null,
      swellDirecaoGraus: marAtual.swell_wave_direction ?? null,
      swellDirecaoCardeal: direcaoCardeal(marAtual.swell_wave_direction),
      swellPeriodoS: marAtual.swell_wave_period ?? null,
      temperaturaAguaC: marAtual.sea_surface_temperature ?? null,
    },
    tempo: {
      temperaturaArC: tempoAtual.temperature_2m ?? null,
      ventoKmh: tempoAtual.wind_speed_10m ?? null,
      ventoDirecaoGraus: tempoAtual.wind_direction_10m ?? null,
      ventoDirecaoCardeal: direcaoCardeal(tempoAtual.wind_direction_10m),
      codigoTempo: tempoAtual.weather_code ?? null,
    },
    proximasHoras,
  };
}

export function criarServidor({
  pastaDados = PASTA_RAIZ,
  pastaPublic = PASTA_PUBLIC,
  fetchImpl = globalThis.fetch,
  aquecer = false,
} = {}) {
  const armazenamento = criarArmazenamento(pastaDados);
  // COR.Rio limita a criação de sessões de vídeo por IP (429). Depois de um 429,
  // ninguém mais pede sessão até a pausa acabar: insistir só estende o bloqueio.
  const PAUSA_COR_MS = 5 * 60 * 1000;
  let corBloqueadoAte = 0;
  // TURN do COR (header Link do WHEP), reaproveitado para que cada câmera aberta
  // use 1 sessão só, em vez de 1 para descobrir o TURN + 1 para conectar.
  const ICE_COR_VALIDADE_MS = 10 * 60 * 1000;
  let iceLinkCor = { valor: '', em: 0 };
  const respostaBloqueioCor = (res) => {
    const retryEmSeg = Math.max(1, Math.ceil((corBloqueadoAte - Date.now()) / 1000));
    res.writeHead(429, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Retry-After': String(retryEmSeg) });
    return res.end(JSON.stringify({ erro: 'O COR.Rio limitou o acesso temporariamente.', retryEmSeg }));
  };
  // Teto próprio de sessões novas no COR (janela deslizante de 1 min), somando todos
  // os visitantes: segura o volume antes de o COR bloquear o IP. COR_SESSOES_MIN ajusta.
  const MAX_SESSOES_COR_MIN = Math.max(1, Number(process.env.COR_SESSOES_MIN) || 8);
  const sessoesCorRecentes = [];
  const reservarSessaoCor = () => {
    const agora = Date.now();
    while (sessoesCorRecentes.length && agora - sessoesCorRecentes[0] >= 60_000) sessoesCorRecentes.shift();
    if (sessoesCorRecentes.length >= MAX_SESSOES_COR_MIN) {
      return Math.max(1, Math.ceil((sessoesCorRecentes[0] + 60_000 - agora) / 1000));
    }
    sessoesCorRecentes.push(agora);
    return 0;
  };
  const agregador = criarAgregador({ fetchImpl, listarManuais: () => armazenamento.listarCameras() });
  const alertas = criarFonteAlertas({ fetchImpl });
  const mar = criarFonteCacheada('Open-Meteo', async () => {
    const resultados = await Promise.allSettled(PICOS.map((pico) => buscarCondicoesPico(pico, fetchImpl)));
    const picos = resultados.map((r, idx) =>
      r.status === 'fulfilled'
        ? r.value
        : { ...PICOS[idx], erro: r.reason?.message || 'Falha ao consultar dados do mar' }
    );
    if (picos.every((p) => p.erro)) throw new Error(picos[0].erro);
    return picos;
  }, { ttlMs: 15 * 60 * 1000, maxIdadeMs: 3 * 60 * 60 * 1000 });

  async function listaDaFonte(res, chave, rotulo) {
    try {
      const cameras = await agregador.fontes[chave].obter();
      return enviarJson(res, 200, { total: cameras.length, cameras });
    } catch (erro) {
      return enviarJson(res, 502, { erro: erro?.message || `Falha ao buscar ${rotulo}.` });
    }
  }

  async function tratarRequisicao(req, res) {
    const url = new URL(req.url || '/', 'http://localhost');
    const caminho = url.pathname;
    const metodo = req.method || 'GET';

    try {
      if (metodo === 'GET' && caminho === '/api/saude') {
        return enviarJson(res, 200, { ok: true, servico: 'cameras-recreio-macumba' });
      }

      if (metodo === 'GET' && caminho === '/api/mar') {
        try {
          const picos = await mar.obter();
          return enviarJson(res, 200, { picos, fonte: 'Open-Meteo Marine & Weather API' });
        } catch (erro) {
          return enviarJson(res, 200, {
            picos: PICOS.map((p) => ({ ...p, erro: erro?.message || 'Falha ao consultar dados do mar' })),
            fonte: 'Open-Meteo Marine & Weather API',
          });
        }
      }

      if (metodo === 'GET' && caminho === '/api/alertas') {
        try {
          const lista = await alertas.obter();
          const st = alertas.status();
          return enviarJson(res, 200, { alertas: lista, atualizadoEm: st.atualizadoEm }, { cache: 'no-cache' });
        } catch (erro) {
          return enviarJson(res, 502, { erro: erro?.message || 'Falha ao buscar alertas.' });
        }
      }

      if (metodo === 'GET' && caminho === '/api/catalogo') {
        const { etag, ...corpo } = await agregador.catalogo();
        return enviarJson(res, 200, corpo, { etag });
      }

      if (metodo === 'GET' && caminho === '/api/status') {
        return enviarJson(res, 200, { fontes: [...agregador.status(), alertas.status(), mar.status()] });
      }

      if ((metodo === 'POST' || metodo === 'GET') && /^\/api\/camera\/[^/]+\/renovar\/?$/.test(caminho)) {
        const id = decodeURIComponent(caminho.split('/')[3]);
        if (!/^[\w.-]{1,80}$/.test(id)) return enviarJson(res, 400, { erro: 'id inválido.' });
        const camera = await agregador.renovar(id);
        if (!camera) return enviarJson(res, 404, { erro: 'Câmera indisponível no momento.' });
        return enviarJson(res, 200, { camera });
      }

      if (metodo === 'GET' && caminho === '/api/macumba') {
        try {
          const cameras = await agregador.fontes.wowza.obter();
          return enviarJson(res, 200, { cameras });
        } catch (erro) {
          return enviarJson(res, 502, { erro: erro?.message || 'Falha ao testar Wowza.' });
        }
      }

      if (metodo === 'GET' && caminho === '/api/surfview') return listaDaFonte(res, 'surfview', 'SurfView');
      if (metodo === 'GET' && caminho === '/api/climaaovivo') return listaDaFonte(res, 'climaaovivo', 'Clima ao Vivo');
      if (metodo === 'GET' && caminho === '/api/skyline') return listaDaFonte(res, 'skyline', 'SkylineWebcams');
      if (metodo === 'GET' && caminho === '/api/iframes') return listaDaFonte(res, 'externas', 'links externos');
      if (metodo === 'GET' && caminho === '/api/surfconnect') return listaDaFonte(res, 'surfconnect', 'SurfConnect');

      if (metodo === 'GET' && caminho === '/api/leiseca') {
        try {
          const dados = req.url.includes('debug=1') ? leiseca.getDebug() : leiseca.getActive();
          return enviarJson(res, 200, dados, { cache: 'no-cache' });
        } catch (erro) {
          return enviarJson(res, 200, { operations: [], source: 'https://www.leisecarj.rio.br/resumobols-1', erro: erro?.message });
        }
      }

      if (metodo === 'GET' && caminho === '/api/corrio') {
        try {
          const cameras = await agregador.corrio();
          const st = agregador.fontes.corrio.status();
          const etag = `"cor-${cameras.length}-${Date.parse(st.atualizadoEm || 0) || 0}"`;
          return enviarJson(res, 200, { total: cameras.length, cameras }, { etag, cache: 'no-cache' });
        } catch (erro) {
          return enviarJson(res, 502, { erro: erro?.message || 'Falha ao buscar COR.Rio.' });
        }
      }

      if (metodo === 'POST' && caminho.startsWith('/api/corrio/session/start/')) {
        const apiId = decodeURIComponent(caminho.slice('/api/corrio/session/start/'.length).replace(/\/$/, ''));
        if (!/^\d{6}$/.test(apiId)) return enviarJson(res, 400, { erro: 'apiId inválido.' });
        if (Date.now() < corBloqueadoAte) return respostaBloqueioCor(res);
        const esperaSeg = reservarSessaoCor();
        if (esperaSeg) {
          res.writeHead(429, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Retry-After': String(esperaSeg) });
          return res.end(JSON.stringify({ erro: 'Muitas câmeras do COR.Rio abertas em pouco tempo.', retryEmSeg: esperaSeg, local: true }));
        }
        try {
          const result = await proxySessionStart(apiId, fetchImpl);
          if (result.status === 429) {
            corBloqueadoAte = Date.now() + PAUSA_COR_MS;
            console.warn(`[corrio] 429 do COR.Rio: pausando novas sessões por ${PAUSA_COR_MS / 60000} min`);
            return respostaBloqueioCor(res);
          }
          const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };
          if (iceLinkCor.valor && Date.now() - iceLinkCor.em < ICE_COR_VALIDADE_MS) headers['X-Ice-Link'] = iceLinkCor.valor;
          res.writeHead(result.status, headers);
          return res.end(result.body);
        } catch (erro) {
          return enviarJson(res, 502, { erro: erro?.message || 'Falha na sessão COR.Rio.' });
        }
      }

      if (metodo === 'POST' && caminho === '/api/corrio/whep') {
        const corpo = await lerCorpoJson(req, 128 * 1024);
        const { sessionId, sdpOffer } = corpo;
        if (!sessionId || !sdpOffer) return enviarJson(res, 400, { erro: 'sessionId e sdpOffer obrigatórios.' });
        try {
          const result = await proxyWhep(sessionId, sdpOffer, fetchImpl);
          const headers = { 'Content-Type': 'application/sdp', 'Cache-Control': 'no-store' };
          if (result.linkHeader) {
            headers['X-Ice-Link'] = result.linkHeader;
            iceLinkCor = { valor: result.linkHeader, em: Date.now() };
          }
          res.writeHead(result.status, headers);
          return res.end(result.body);
        } catch (erro) {
          return enviarJson(res, 502, { erro: erro?.message || 'Falha WHEP COR.Rio.' });
        }
      }

      if (metodo === 'POST' && caminho === '/api/corrio/heartbeat') {
        const corpo = await lerCorpoJson(req);
        if (!corpo.sessionId) return enviarJson(res, 400, { erro: 'sessionId obrigatório.' });
        try {
          const result = await proxyHeartbeat(corpo.sessionId, fetchImpl);
          return enviarJson(res, result.status, { ok: true });
        } catch {
          return enviarJson(res, 502, { ok: false });
        }
      }

      if (metodo === 'POST' && caminho === '/api/corrio/stop') {
        const corpo = await lerCorpoJson(req);
        if (corpo.sessionId) {
          try { await proxySessionStop(corpo.sessionId, fetchImpl); } catch {}
        }
        return enviarJson(res, 200, { ok: true });
      }

      if (metodo === 'GET' && caminho === '/api/cameras') {
        const cameras = await armazenamento.listarCameras();
        return enviarJson(res, 200, { cameras });
      }

      if (metodo === 'POST' && caminho === '/api/cameras') {
        const corpo = await lerCorpoJson(req);
        const titulo = typeof corpo?.titulo === 'string' ? corpo.titulo.trim() : '';
        const entrada = typeof corpo?.entrada === 'string' ? corpo.entrada.trim() : '';

        if (!titulo || !entrada) {
          return enviarJson(res, 400, {
            erro: 'Informe um título e o link/ID da live do YouTube ou webcam do Windy.',
          });
        }

        const urlHls = extrairUrlHls(entrada);
        if (urlHls) {
          const camera = await armazenamento.adicionarCamera({
            titulo: titulo.slice(0, 80),
            tipo: 'hls',
            valor: urlHls,
          });
          return enviarJson(res, 201, { camera });
        }

        const idYoutube = extrairIdYoutube(entrada);
        if (idYoutube) {
          const camera = await armazenamento.adicionarCamera({
            titulo: titulo.slice(0, 80),
            tipo: 'youtube',
            valor: idYoutube,
          });
          return enviarJson(res, 201, { camera });
        }

        try {
          const parsed = new URL(entrada);
          if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
            const camera = await armazenamento.adicionarCamera({
              titulo: titulo.slice(0, 80),
              tipo: 'iframe',
              valor: parsed.toString(),
            });
            return enviarJson(res, 201, { camera });
          }
        } catch {}

        return enviarJson(res, 400, {
          erro: 'Link não reconhecido. Cole uma URL .m3u8 (HLS), link do YouTube Live, ID do Windy ou URL de player (iframe).',
        });
      }

      if (metodo === 'DELETE' && caminho.startsWith('/api/cameras/')) {
        const id = decodeURIComponent(caminho.slice('/api/cameras/'.length));
        const removida = await armazenamento.removerCamera(id);
        if (!removida) {
          return enviarJson(res, 404, { erro: 'Câmera não encontrada.' });
        }
        return enviarJson(res, 200, { ok: true });
      }

      // Servir arquivos estáticos de public/
      if (metodo === 'GET' || metodo === 'HEAD') {
        const relativo = caminho === '/' ? 'index.html' : caminho.replace(/^\/+/, '');
        const resolvido = resolve(pastaPublic, relativo);
        if (!resolvido.startsWith(resolve(pastaPublic))) {
          res.writeHead(403);
          return res.end('Acesso negado');
        }
        try {
          const info = await stat(resolvido);
          if (!info.isFile()) throw new Error('não é arquivo');
          const etag = `W/"${info.size.toString(36)}-${Math.floor(info.mtimeMs).toString(36)}"`;
          const ext = extname(resolvido).toLowerCase();
          const headers = {
            'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
            'Cache-Control': 'no-cache',
            ETag: etag,
          };
          if (req.headers['if-none-match'] === etag) return res.writeHead(304, headers).end();
          const conteudo = await readFile(resolvido);
          return enviarCorpo(req, res, 200, conteudo, headers);
        } catch {
          res.writeHead(404);
          return res.end('Arquivo não encontrado');
        }
      }

      return enviarJson(res, 405, { erro: 'Método não permitido' });
    } catch (erro) {
      const status = erro?.status || 500;
      return enviarJson(res, status, {
        erro: erro?.message || 'Erro interno no servidor',
      });
    }
  }

  const servidor = createServer(tratarRequisicao);
  if (aquecer) {
    // Mantém os caches quentes: o primeiro visitante não espera o scraping das fontes.
    agregador.aquecer();
    alertas.aquecer();
    mar.aquecer();
    // Lei Seca: lê o #ResumoBOLS e geolocaliza via OpenStreetMap (a cada 30 min). LEISECA=0 desliga.
    if (process.env.LEISECA !== '0') {
      try { leiseca.start({ file: join(PASTA_RAIZ, 'data', 'leiseca.json') }); } catch (e) { console.error('Lei Seca não iniciou:', e?.message); }
    }
    const timer = setInterval(() => { agregador.catalogo().catch(() => {}); }, 60 * 1000);
    timer.unref();
    servidor.on('close', () => clearInterval(timer));
  }
  return servidor;
}

const executadoDireto =
  process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (executadoDireto) {
  const porta = Number(process.env.PORT) || 3456;
  const servidor = criarServidor({ aquecer: true });
  servidor.listen(porta, '0.0.0.0', () => {
    console.log(`Surf Cam Rio no ar em http://localhost:${porta}`);
  });
}
