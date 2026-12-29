// Arma una imagen JPEG con las cuentas hechas en la tarjeta: ella saca los números de cada cuadro de 8 × 8 (JPEG_SHADER) y varios hilos
// (jpeg-worker.js) los escriben, cada uno una tira. Entre tira y tira va una marca de reinicio, y por eso no dependen unas de otras.
// El navegador, con convertToBlob, lo hace todo en un solo hilo.

/** En qué orden se guardan los 64 números de un cuadro: de los cambios suaves a los finos. */
export const ZIGZAG = Uint8Array.from({ length: 64 }, (_, i) => i).sort((a, b) => {
  const [r, s] = [(a >> 3) + (a & 7), (b >> 3) + (b & 7)];
  return r - s || (r & 1 ? a - b : b - a);
});

/** Lo que se le perdona a cada número (del estándar, a calidad 50), el brillo y el color. */
const BRIGHT = [16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62, 18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99];
const COLOR = [17, 18, 24, 47, 99, 99, 99, 99, 18, 21, 26, 66, 99, 99, 99, 99, 24, 26, 56, 99, 99, 99, 99, 99, 47, 66, 99, 99, 99, 99, 99, 99];

/** Las dos tablas de esa calidad (de 50 a 100), en el orden de ZIGZAG. */
export function stepsOf(quality) {
  const at = (v) => Math.max(1, Math.min(255, Math.floor((v * (200 - quality * 2) + 50) / 100)));
  return [BRIGHT, COLOR].map((table) => Uint8Array.from(ZIGZAG, (i) => at(table[i] ?? 99)));
}

/** Cuántos números de 32 bits ocupa un cuadro: cuáles de los 64 no son cero (2) y todos, de a dos (32). */
export const WORDS = 34;

/** Lo que usa JPEG_SHADER, para una calidad: los cosenos, entre cuánto se divide cada número y su orden. */
export function shaderTables(quality) {
  const [bright, color] = stepsOf(quality);
  const wave = Float32Array.from({ length: 64 }, (_, i) => (i >> 3 ? 0.5 : Math.SQRT1_2 / 2) * Math.cos((((i & 7) * 2 + 1) * (i >> 3) * Math.PI) / 16));
  return Float32Array.of(...wave, ...Array.from(bright, (v) => 1 / v), ...Array.from(color, (v) => 1 / v), ...ZIGZAG);
}

/** Cada grupo hace 16 × 16 puntos: cuatro cuadros del brillo y dos del color, que va a la mitad del tamaño. */
export const JPEG_SHADER = /* wgsl */ `
@group(0) @binding(0) var image: texture_2d<f32>;
@group(0) @binding(1) var<storage, read> tables: array<f32, 256>;
@group(0) @binding(2) var<storage, read_write> blocks: array<u32>;
var<workgroup> pixels: array<vec3f, 256>;
var<workgroup> half: array<f32, 64>;
var<workgroup> whole: array<i32, 64>;
var<workgroup> some: array<atomic<u32>, 2>;
fn tone(k: u32, x: u32, y: u32) -> f32 {
  if (k < 4u) { return pixels[(y + 8u * (k >> 1u)) * 16u + x + 8u * (k & 1u)].x; }
  let p = pixels[y * 32u + x * 2u] + pixels[y * 32u + x * 2u + 1u] + pixels[y * 32u + x * 2u + 16u] + pixels[y * 32u + x * 2u + 17u];
  return 0.25 * select(p.z, p.y, k == 4u);
}
@compute @workgroup_size(64) fn main(@builtin(workgroup_id) group: vec3u, @builtin(num_workgroups) groups: vec3u, @builtin(local_invocation_index) i: u32) {
  for (var n = i; n < 256u; n += 64u) {
    let c = textureLoad(image, vec2i(group.xy * 16u + vec2u(n & 15u, n >> 4u)), 0).rgb * 255.0;
    pixels[n] = vec3f(dot(c, vec3f(0.299, 0.587, 0.114)) - 128.0, dot(c, vec3f(-0.168736, -0.331264, 0.5)), dot(c, vec3f(0.5, -0.418688, -0.081312)));
  }
  let column = i & 7u;
  let row = i >> 3u;
  for (var k = 0u; k < 6u; k++) {
    workgroupBarrier();
    var sum = 0.0;
    for (var x = 0u; x < 8u; x++) { sum += tables[column * 8u + x] * tone(k, x, row); }
    half[i] = sum;
    if (i < 2u) { atomicStore(&some[i], 0u); }
    workgroupBarrier();
    let place = u32(tables[192u + i]);
    sum = 0.0;
    for (var y = 0u; y < 8u; y++) { sum += tables[(place >> 3u) * 8u + y] * half[y * 8u + (place & 7u)]; }
    let value = i32(round(sum * tables[select(128u, 64u, k < 4u) + i]));
    whole[i] = value;
    if (value != 0) { atomicOr(&some[i >> 5u], 1u << (i & 31u)); }
    workgroupBarrier();
    let base = ((group.y * groups.x + group.x) * 6u + k) * ${WORDS}u;
    if (i < 2u) { blocks[base + i] = atomicLoad(&some[i]); }
    if (i < 32u) { blocks[base + 2u + i] = (u32(whole[i * 2u]) & 0xffffu) | (u32(whole[i * 2u + 1u]) << 16u); }
  }
}
`;

/** Cuánto sale cada símbolo en unos cuadros: [los DC y los AC del brillo, los DC y los AC del color], 256 de cada uno. */
export function countsOf(blocks) {
  const counts = Array.from({ length: 4 }, () => new Uint32Array(256));
  write(blocks, (table, symbol) => {
    counts[table][symbol] += 1;
  });
  return counts;
}

/** Recorre los cuadros y da cada símbolo: `put(tabla, símbolo, valor, cuántos bits de valor)`. */
function write(blocks, put) {
  const values = new Int16Array(blocks.buffer, blocks.byteOffset, blocks.length * 2);
  const last = [0, 0, 0];
  for (let b = 0, n = 0; b < blocks.length; b += WORDS, n = n === 5 ? 0 : n + 1) {
    const part = n < 4 ? 0 : n - 3;
    const table = n < 4 ? 0 : 2;
    const at = (b + 2) * 2;
    const step = values[at] - last[part];
    last[part] = values[at];
    let size = 32 - Math.clz32(step < 0 ? -step : step);
    put(table, size, step < 0 ? step + (1 << size) - 1 : step, size);
    let before = 0;
    for (let half = 0; half < 2; half += 1) {
      let some = half ? blocks[b + 1] : blocks[b] & ~1;
      while (some) {
        const bit = some & -some;
        some ^= bit;
        const i = half * 32 + 31 - Math.clz32(bit);
        let run = i - before - 1;
        before = i;
        for (; run > 15; run -= 16) put(table + 1, 0xf0, 0, 0);
        const v = values[at + i];
        size = 32 - Math.clz32(v < 0 ? -v : v);
        put(table + 1, run * 16 + size, v < 0 ? v + (1 << size) - 1 : v, size);
      }
    }
    if (before < 63) put(table + 1, 0, 0, 0);
  }
}

/** Los códigos más cortos para esas cuentas (Huffman, hasta 16 bits): {lengths: cuántos hay de cada largo, symbols: en orden}. */
export function codesFor(counts) {
  // Uno de más, que no se usa: el código de puros unos está prohibido.
  const list = [...counts].map((count, symbol) => ({ count, symbols: [symbol] })).filter(({ count }) => count);
  const size = new Map([[256, 0]]);
  for (const { symbols } of list) size.set(symbols[0], 0);
  list.push({ count: 0, symbols: [256] });
  while (list.length > 1) {
    list.sort((a, b) => b.count - a.count || a.symbols[0] - b.symbols[0]);
    const [a, b] = [list.pop(), list.pop()];
    for (const s of [...a.symbols, ...b.symbols]) size.set(s, size.get(s) + 1);
    list.push({ count: a.count + b.count, symbols: [...a.symbols, ...b.symbols].sort((x, y) => x - y) });
  }
  const bits = new Array(300).fill(0);
  for (const n of size.values()) bits[Math.max(1, n)] += 1;
  // Los que pasan de 16 bits se acortan, a costa de otro más corto (anexo K.2 del estándar).
  for (let i = bits.length - 1; i > 16; i -= 1) {
    while (bits[i] > 0) {
      let j = i - 2;
      while (!bits[j]) j -= 1;
      bits[i] -= 2;
      bits[i - 1] += 1;
      bits[j + 1] += 2;
      bits[j] -= 1;
    }
  }
  let longest = 16;
  while (!bits[longest]) longest -= 1;
  bits[longest] -= 1;
  const symbols = [...size].filter(([s]) => s < 256).sort((a, b) => a[1] - b[1] || a[0] - b[0]).map(([s]) => s);
  return { lengths: bits.slice(1, 17), symbols };
}

/** De {lengths, symbols}, el código de cada símbolo: código · 32 + largo. */
function lookup({ lengths, symbols }) {
  const out = new Uint32Array(256);
  let [code, k] = [0, 0];
  lengths.forEach((many, i) => {
    for (let n = 0; n < many; n += 1, k += 1, code += 1) out[symbols[k]] = code * 32 + i + 1;
    code *= 2;
  });
  return out;
}

/** Escribe los cuadros de una tira con esos códigos (cuatro, de `codesFor`). */
export function stripOf(blocks, codes) {
  const tables = codes.map(lookup);
  let out = new Uint8Array(blocks.length);
  let [n, held, bits] = [0, 0, 0];
  const add = (value, size) => {
    held = (held << size) | value;
    bits += size;
    while (bits >= 8) {
      bits -= 8;
      const byte = (held >>> bits) & 255;
      out[n] = byte;
      n += 1;
      // Después de un 255 va un cero, para que no parezca una marca.
      if (byte === 255) {
        out[n] = 0;
        n += 1;
      }
    }
  };
  write(blocks, (table, symbol, value, size) => {
    if (n + 16 > out.length) {
      const more = new Uint8Array(out.length * 2);
      more.set(out);
      out = more;
    }
    const code = tables[table][symbol];
    add(code >>> 5, code & 31);
    if (size) add(value, size);
  });
  if (bits) add((1 << (8 - bits)) - 1, 8 - bits);
  return out.slice(0, n);
}

/**
 * El archivo: `strips`, lo de `stripOf` de cada tira de `rows` puntos de alto (múltiplo de 16; la última puede ser más baja), en orden;
 * `codes`, los que se usaron. Da los pedazos, para un Blob.
 */
export function jpegOf({ width, height, rows, quality, codes, strips }) {
  const word = (v) => [v >> 8, v & 255];
  const part = (mark, bytes) => [255, mark, ...word(bytes.length + 2), ...bytes];
  const [bright, color] = stepsOf(quality);
  const head = Uint8Array.from([
    255, 0xd8,
    ...part(0xe0, [0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]),
    ...part(0xdb, [0, ...bright, 1, ...color]),
    ...part(0xc0, [8, ...word(height), ...word(width), 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]),
    ...part(0xc4, codes.flatMap(({ lengths, symbols }, i) => [((i & 1) << 4) | (i >> 1), ...lengths, ...symbols])),
    ...part(0xdd, word((Math.ceil(width / 16) * rows) / 16)),
    ...part(0xda, [3, 1, 0, 2, 0x11, 3, 0x11, 0, 63, 0]),
  ]);
  return [head, ...strips.flatMap((strip, i) => [strip, Uint8Array.of(255, i === strips.length - 1 ? 0xd9 : 0xd0 + (i & 7))])];
}
