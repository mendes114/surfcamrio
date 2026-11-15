import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { gunzipSync } from 'node:zlib';
import { request } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { criarFonteCacheada } from '../src/cache.mjs';
import { tituloLegivel } from '../src/agregador.mjs';
import { criarServidor } from '../src/server.mjs';

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

describe('cache com fallback (criarFonteCacheada)', () => {
  it('serve o último resultado bom quando a fonte falha', async () => {
    let chamada = 0;
    const fonte = criarFonteCacheada('teste', async () => {
      chamada++;
      if (chamada > 1) throw new Error('fora do ar');
      return [1, 2, 3];
    }, { ttlMs: 0, intervaloMinForcarMs: 0 });

    assert.deepEqual(await fonte.obter(), [1, 2, 3]);
    assert.deepEqual(await fonte.obter({ forcar: true }), [1, 2, 3]);
    const st = fonte.status();
    assert.equal(st.temDados, true);
    assert.equal(st.erro, 'fora do ar');
  });

  it('deduplica chamadas simultâneas e revalida em background (stale-while-revalidate)', async () => {
    let chamadas = 0;
    const fonte = criarFonteCacheada('teste', async () => { chamadas++; await esperar(20); return chamadas; }, { ttlMs: 30 });
    const [a, b] = await Promise.all([fonte.obter(), fonte.obter()]);
    assert.equal(a, 1);
    assert.equal(b, 1);
    assert.equal(chamadas, 1);
    await esperar(40);
    assert.equal(await fonte.obter(), 1, 'valor velho é servido na hora');
    await esperar(40);
    assert.equal(await fonte.obter(), 2, 'e trocado pelo novo quando a revalidação termina');
  });

  it('propaga erro quando nunca houve dado', async () => {
    const fonte = criarFonteCacheada('teste', async () => { throw new Error('x'); });
    await assert.rejects(fonte.obter(), /x/);
  });
});

describe('tituloLegivel', () => {
  it('converte nomes em caixa alta do COR.Rio', () => {
    assert.equal(tituloLegivel('AV. CESÁRIO DE MELO X ESTRADA SANTA EUGÊNIA'), 'Av. Cesário de Melo x Estrada Santa Eugênia');
    assert.equal(tituloLegivel('31 DE OUTUBRO - BRT - FIXA'), '31 de Outubro - BRT - Fixa');
    assert.equal(tituloLegivel('Já Normal'), 'Já Normal');
  });
});

function pedir(porta, caminho, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port: porta, path: caminho, headers }, (res) => {
      const partes = [];
      res.on('data', (c) => partes.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, corpo: Buffer.concat(partes) }));
    });
    req.on('error', reject);
    req.end();
  });
}

describe('API agregada', () => {
  it('/api/catalogo normaliza, categoriza e responde 304 com ETag', async () => {
    const pasta = await mkdtemp(join(tmpdir(), 'surfcam-cat-'));
    const fetchMock = async (url) => {
      const u = String(url);
      if (u.includes('streamlock.net') && u.includes('cam_recreio.stream')) {
        return new Response('#EXTM3U\n#EXT-X-VERSION:3\n', { status: 200 });
      }
      return new Response('not found', { status: 404 });
    };
    const servidor = criarServidor({ pastaDados: pasta, fetchImpl: fetchMock });
    await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
    const { port } = servidor.address();
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/catalogo`);
      assert.equal(res.status, 200);
      const dados = await res.json();
      assert.ok(Array.isArray(dados.cameras));
      assert.ok(Array.isArray(dados.fontes));
      assert.ok(dados.corrio.total > 0, 'COR.Rio vem do arquivo local');

      const recreio = dados.cameras.find((c) => c.urls?.[0]?.includes('cam_recreio.stream'));
      assert.ok(recreio, 'câmera Wowza online aparece');
      assert.equal(recreio.categoria, 'surf');
      assert.equal(recreio.tipo, 'hls');
      assert.equal(recreio.zona, 'recreio');
      // a mesma câmera vinda de SurfView e Wowza aparece uma vez só
      const duplicadas = dados.cameras.filter((c) => c.urls?.[0]?.includes('cam_recreio.stream'));
      assert.equal(duplicadas.length, 1);

      const etag = res.headers.get('etag');
      assert.ok(etag);
      const res304 = await fetch(`http://127.0.0.1:${port}/api/catalogo`, { headers: { 'If-None-Match': etag } });
      assert.equal(res304.status, 304);

      const cor = await pedir(port, '/api/corrio', { 'Accept-Encoding': 'gzip' });
      assert.equal(cor.status, 200);
      assert.equal(cor.headers['content-encoding'], 'gzip');
      const lista = JSON.parse(gunzipSync(cor.corpo).toString('utf8'));
      assert.ok(lista.cameras.length > 100);
      assert.equal(lista.cameras[0].categoria, 'corrio');
      assert.equal(lista.cameras[0].tipo, 'corrio');
      assert.doesNotMatch(lista.cameras[0].titulo, /^COR\.Rio/);

      const ren = await fetch(`http://127.0.0.1:${port}/api/camera/nao-existe/renovar`, { method: 'POST' });
      assert.equal(ren.status, 404);
      const invalido = await fetch(`http://127.0.0.1:${port}/api/camera/${encodeURIComponent('a b<')}/renovar`, { method: 'POST' });
      assert.equal(invalido.status, 400);

      const st = await (await fetch(`http://127.0.0.1:${port}/api/status`)).json();
      assert.ok(st.fontes.some((f) => f.nome === 'COR.Rio'));
    } finally {
      await new Promise((r) => servidor.close(r));
      await rm(pasta, { recursive: true, force: true });
    }
  });
});
