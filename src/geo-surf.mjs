/**
 * Coordenadas (lat/lon) das câmeras de surf, praia e turismo.
 *
 * As câmeras do COR.Rio já vêm com lat/lon da API; estas (SurfView, SurfConnect,
 * Clima ao Vivo, YouTube, Skyline, externas) não têm geolocalização na origem.
 * Esta tabela, por id, coloca cada uma no mapa. Pontos aproximados no pico/praia
 * — boa o bastante para o marcador; não é dado oficial de posição da câmera.
 */

export const GEO_SURF = {
  // --- SurfView ---
  'sv-macumba':        { lat: -23.0243, lon: -43.5161 },
  'sv-macumba-5w':     { lat: -23.0240, lon: -43.5205 },
  'sv-recreio-p10':    { lat: -23.0245, lon: -43.4680 },
  'sv-reserva':        { lat: -23.0130, lon: -43.4030 },

  // --- SurfConnect ---
  'sc-1':  { lat: -22.9886, lon: -43.1925 }, // Arpex (Arpoador)
  'sc-40': { lat: -22.9892, lon: -43.1938 }, // Arpex Lateral
  'sc-12': { lat: -22.9883, lon: -43.1905 }, // Diabo
  'sc-10': { lat: -22.9869, lon: -43.2060 }, // Ipanema
  'sc-34': { lat: -22.9878, lon: -43.2015 }, // Ipanema P10
  'sc-13': { lat: -22.9793, lon: -43.1875 }, // Copa P5
  'sc-35': { lat: -22.9872, lon: -43.1888 }, // Copa P6
  'sc-8':  { lat: -22.9629, lon: -43.1662 }, // Leme
  'sc-41': { lat: -22.9633, lon: -43.1668 }, // Leme Fixa
  'sc-9':  { lat: -22.9892, lon: -43.2290 }, // Leblon P12
  'sc-15': { lat: -22.9876, lon: -43.2232 }, // Leblon P11
  'sc-37': { lat: -23.0108, lon: -43.2772 }, // Pepino (São Conrado)
  'sc-11': { lat: -23.0112, lon: -43.2690 }, // Sanca Esquerdo Lateral
  'sc-39': { lat: -23.0106, lon: -43.2705 }, // Sanca Esquerdo Frontal
  'sc-2':  { lat: -23.0108, lon: -43.3055 }, // Postinho (Barra)
  'sc-3':  { lat: -23.0128, lon: -43.3480 }, // Meio da Barra
  'sc-42': { lat: -23.0122, lon: -43.3655 }, // Barra Fixa
  'sc-4':  { lat: -23.0138, lon: -43.3700 }, // Posto 6 (Barra)
  'sc-38': { lat: -23.0242, lon: -43.5130 }, // Macumba 1W
  'sc-17': { lat: -22.9340, lon: -42.4890 }, // Itaúna (Saquarema)
  'sc-18': { lat: -22.7640, lon: -41.9030 }, // Geribá (Búzios)

  // --- Clima ao Vivo ---
  'cav-cdesign': { lat: -23.0200, lon: -43.4730 }, // CDesign Hotel · Recreio

  // --- Externas / iframe ---
  'ext-praiabarra': { lat: -23.0110, lon: -43.3650 }, // Praia da Barra 24h

  // --- Skyline / YouTube ---
  'sky-copacabana':         { lat: -22.9872, lon: -43.1890 }, // Copacabana Posto 6
  'sky-cabofrio':           { lat: -22.8890, lon: -42.0290 }, // Cabo Frio · Praia do Forte
  'sky-miracema':           { lat: -21.4100, lon: -42.1960 }, // Miracema
  'sky-santoantonio':       { lat: -21.5390, lon: -42.1830 }, // Santo Antônio de Pádua
  'yt-copa-posto6':         { lat: -22.9872, lon: -43.1892 },
  'yt-copa-posto6b':        { lat: -22.9870, lon: -43.1896 },
  'yt-copa-posto3':         { lat: -22.9680, lon: -43.1792 },
  'yt-copa-earthcam':       { lat: -22.9700, lon: -43.1820 },
  'yt-copa-princesaisabel': { lat: -22.9668, lon: -43.1788 },
  'yt-cristo-redentor':     { lat: -22.9519, lon: -43.2105 },
  'yt-cristo-redentor2':    { lat: -22.9570, lon: -43.2160 },
  'yt-galeao':              { lat: -22.8100, lon: -43.2500 },
  'yt-arraial':             { lat: -22.9660, lon: -42.0280 },
  'yt-angra':               { lat: -23.0070, lon: -44.3180 },
  'yt-campos':              { lat: -21.7540, lon: -41.3300 },
  'yt-itaperuna':           { lat: -21.2050, lon: -41.8880 },
  'yt-cambuci':             { lat: -21.5760, lon: -41.9150 },
  'yt-itatiaia':            { lat: -22.3700, lon: -44.7000 },
};

/** Devolve {lat, lon} de uma câmera de surf/praia/turismo, ou null se não mapeada. */
export function geoDaCamera(id) {
  return GEO_SURF[id] || null;
}
