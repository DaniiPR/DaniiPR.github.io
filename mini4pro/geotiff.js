// Escribe la ortofoto y el mapa de alturas en GeoTIFF, para abrirlos en su sitio en QGIS, Civil 3D o AutoCAD Map. Sin DOM.

/** Lo que ocupa cada tipo de dato de TIFF: 2 texto, 3 entero de 16 bits, 4 de 32, 12 decimal de 64. */
const SIZE = { 2: 1, 3: 2, 4: 4, 12: 8 };
/** Las filas de cada pedazo comprimido. */
const ROWS = 64;

async function deflate(bytes) {
  const packed = new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate"));
  return new Uint8Array(await new Response(packed).arrayBuffer());
}

/**
 * Un GeoTIFF en un Blob. `data`: Uint8Array RGBA (la imagen) o Float32Array (alturas en metros, NaN donde no hay). La primera fila es la
 * del norte. `place`: { west, north, across, down, degrees }: la esquina de arriba a la izquierda y lo que mide cada píxel, en grados
 * (WGS 84) o, sin `degrees`, en metros de un plano sin sitio en el mapa. `about`: lo que se guarda como descripción.
 */
export async function geoTiff({ width, height, data, place, about = "" }) {
  const tall = data instanceof Float32Array;
  const samples = tall ? 1 : 4;
  const strips = [];
  for (let y = 0; y < height; y += ROWS) {
    const rows = Math.min(ROWS, height - y);
    const part = data.slice(y * width * samples, (y + rows) * width * samples);
    // Cada píxel se guarda como la diferencia con el de su izquierda: ocupa menos.
    if (!tall) for (let r = 0; r < rows; r += 1) for (let i = (r + 1) * width * 4 - 1; i >= r * width * 4 + 4; i -= 1) part[i] -= part[i - 4];
    strips.push(await deflate(new Uint8Array(part.buffer, part.byteOffset, part.byteLength)));
  }
  const text = (s) => [...new TextEncoder().encode(s + "\0")];
  const { west, north, across, down, degrees } = place;
  const keys = degrees ? [[1024, 0, 1, 2], [1025, 0, 1, 1], [2048, 0, 1, 4326], [2054, 0, 1, 9102]] : [[1024, 0, 1, 1], [1025, 0, 1, 1], [3072, 0, 1, 32767], [3076, 0, 1, 9001]];
  const tags = [
    [256, 4, [width]], [257, 4, [height]], [258, 3, tall ? [32] : [8, 8, 8, 8]], [259, 3, [8]], [262, 3, [tall ? 1 : 2]],
    ...(about ? [[270, 2, text(about)]] : []),
    [273, 4, strips.map(() => 0)], [277, 3, [samples]], [278, 4, [ROWS]], [279, 4, strips.map((s) => s.length)], [284, 3, [1]],
    ...(tall ? [] : [[317, 3, [2]], [338, 3, [2]]]),
    [339, 3, tall ? [3] : [1, 1, 1, 1]],
    [33550, 12, [across, down, 0]], [33922, 12, [0, 0, 0, west, north, 0]], [34735, 3, [1, 1, 0, keys.length, ...keys.flat()]],
    ...(tall ? [[42113, 2, text("nan")]] : []),
  ];
  const head = 8 + 2 + tags.length * 12 + 4;
  let extra = head;
  for (const t of tags) {
    const bytes = t[2].length * SIZE[t[1]];
    t.push(bytes > 4 ? extra : null);
    if (bytes > 4) extra += bytes + (bytes % 2);
  }
  let from = extra;
  tags.find(([id]) => id === 273)[2] = strips.map((s) => (from += s.length) - s.length);
  const view = new DataView(new ArrayBuffer(extra));
  view.setUint32(0, 0x49492a00);
  view.setUint32(4, 8, true);
  view.setUint16(8, tags.length, true);
  const put = { 2: (o, v) => view.setUint8(o, v), 3: (o, v) => view.setUint16(o, v, true), 4: (o, v) => view.setUint32(o, v, true), 12: (o, v) => view.setFloat64(o, v, true) };
  tags.forEach(([id, type, values, far], k) => {
    const at = 10 + k * 12;
    view.setUint16(at, id, true);
    view.setUint16(at + 2, type, true);
    view.setUint32(at + 4, values.length, true);
    if (far !== null) view.setUint32(at + 8, far, true);
    values.forEach((v, i) => put[type]((far ?? at + 8) + i * SIZE[type], v));
  });
  return new Blob([view.buffer, ...strips], { type: "image/tiff" });
}
