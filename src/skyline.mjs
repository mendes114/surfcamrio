/**
 * Câmeras YouTube Live — extrai IDs de páginas SkylineWebcams
 * e inclui lives conhecidos do YouTube de praias do RJ.
 */

const CAMERAS_SKYLINE = [
  {
    id: 'sky-copacabana',
    categoria: 'surf',
    titulo: 'Copacabana · Posto 6 (Panorama)',
    pageUrl: 'https://www.skylinewebcams.com/en/webcam/brasil/rio-de-janeiro/rio-de-janeiro/copacabana-beach.html',
    zona: 'zona-sul',
  },
  {
    id: 'sky-miracema',
    categoria: 'outras',
    titulo: 'Miracema · Praça Ary Parreiras',
    pageUrl: 'https://www.skylinewebcams.com/en/webcam/brasil/rio-de-janeiro/miracema/praca-ary-parreiras.html',
    zona: 'outra',
  },
  {
    id: 'sky-cabofrio',
    categoria: 'surf',
    titulo: 'Cabo Frio · Praia do Forte',
    pageUrl: 'https://www.skylinewebcams.com/en/webcam/brasil/rio-de-janeiro/rio-de-janeiro/praia-do-forte.html',
    zona: 'litoral',
  },
  {
    id: 'sky-santoantonio',
    categoria: 'outras',
    titulo: 'Santo Antônio de Pádua',
    pageUrl: 'https://www.skylinewebcams.com/en/webcam/brasil/rio-de-janeiro/santo-antonio-de-padua/santo-antonio-de-padua.html',
    zona: 'outra',
  },
];

const CAMERAS_YOUTUBE = [
  {
    id: 'yt-copa-posto6',
    categoria: 'surf',
    titulo: 'Copacabana · Posto 6',
    youtubeId: 'wyEi0OPai5g',
    zona: 'zona-sul',
  },
  {
    id: 'yt-copa-posto3',
    categoria: 'surf',
    titulo: 'Copacabana · Posto 3',
    youtubeId: 'WEl_I5vmuSs',
    zona: 'zona-sul',
  },
  {
    id: 'yt-copa-earthcam',
    categoria: 'surf',
    titulo: 'Copacabana · EarthCam',
    youtubeId: '6QoLEltTzIM',
    zona: 'zona-sul',
  },
  {
    id: 'yt-copa-princesaisabel',
    categoria: 'surf',
    titulo: 'Copacabana · Av. Princesa Isabel',
    youtubeId: 'c0AZN6rz8Jk',
    zona: 'zona-sul',
  },
  {
    id: 'yt-copa-posto6b',
    categoria: 'surf',
    titulo: 'Copacabana · Posto 6 (B)',
    youtubeId: 'IhGNK_hImLs',
    zona: 'zona-sul',
  },
  {
    id: 'yt-cristo-redentor',
    categoria: 'outras',
    titulo: 'Cristo Redentor · Corcovado',
    youtubeId: 'ouVlIHvEAsA',
    zona: 'zona-sul',
  },
  {
    id: 'yt-cristo-redentor2',
    categoria: 'outras',
    titulo: 'Cristo Redentor · Paineiras',
    youtubeId: '1X6-ssM08cA',
    zona: 'zona-sul',
  },
  {
    id: 'yt-galeao',
    categoria: 'outras',
    titulo: 'Aeroporto Galeão · Aviation TV',
    youtubeId: 'W8DEt0LVlDM',
    zona: 'zona-norte',
  },
  {
    id: 'yt-arraial',
    categoria: 'surf',
    titulo: 'Arraial do Cabo · Ao Vivo',
    youtubeId: 'MJ00w0LIn1M',
    zona: 'litoral',
  },
  {
    id: 'yt-angra',
    categoria: 'surf',
    titulo: 'Angra dos Reis · Costa Verde',
    youtubeId: '84R3TTTHVIc',
    zona: 'litoral',
  },
  {
    id: 'yt-itaperuna',
    categoria: 'outras',
    titulo: 'Itaperuna · Ao Vivo',
    youtubeId: 'CFSls0v6BJg',
    zona: 'outra',
  },
  {
    id: 'yt-campos',
    categoria: 'outras',
    titulo: 'Campos dos Goytacazes · Ao Vivo',
    youtubeId: 'GGEmm5NeD5M',
    zona: 'outra',
  },
  {
    id: 'yt-cambuci',
    categoria: 'outras',
    titulo: 'Cambuci (RJ) · Ao Vivo',
    youtubeId: 'Aoi9e50xLA0',
    zona: 'outra',
  },
  {
    id: 'yt-itatiaia',
    categoria: 'outras',
    titulo: 'Parque Nacional Itatiaia · Parte Alta',
    youtubeId: '_HW_ezZ3FHM',
    zona: 'outra',
  },
];

export async function buscarCamerasSkyline(fetchImpl = globalThis.fetch) {
  const results = await Promise.allSettled(
    CAMERAS_SKYLINE.map(async (cam) => {
      const r = await fetchImpl(cam.pageUrl, {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0.0.0',
          Accept: 'text/html',
        },
        signal: AbortSignal.timeout(10000),
      });
      if (!r.ok) return null;
      const html = await r.text();

      const ytMatch =
        html.match(/videoId['"]\s*:\s*['"]([A-Za-z0-9_-]{11})/) ||
        html.match(/youtube\.com\/embed\/([A-Za-z0-9_-]{11})/);
      if (!ytMatch) return null;

      return {
        ...cam,
        youtubeId: ytMatch[1],
        streamType: 'youtube',
        fonte: 'skyline',
      };
    })
  );

  const cameras = results
    .filter((r) => r.status === 'fulfilled' && r.value)
    .map((r) => r.value);

  // Add known YouTube lives (verified by oEmbed)
  const ytResults = await Promise.allSettled(
    CAMERAS_YOUTUBE.map(async (cam) => {
      const r = await fetchImpl(
        `https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=${cam.youtubeId}&format=json`,
        { signal: AbortSignal.timeout(5000) }
      );
      return r.ok ? { ...cam, streamType: 'youtube', fonte: 'youtube' } : null;
    })
  );
  for (const r of ytResults) {
    if (r.status === 'fulfilled' && r.value) cameras.push(r.value);
  }

  return cameras;
}
