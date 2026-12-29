// Lo que se repite por cada celda, cientos de millones de veces: en WebAssembly, de 16 en 16. El código está en cell-kernels.wat, con lo
// que hace cada función; aquí van sus bytes. Donde hay WebGPU también hay esto.

const bytes = atob(
  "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",
);
const { memory, kinds, scan, close, weigh } = new WebAssembly.Instance(new WebAssembly.Module(Uint8Array.from(bytes, (c) => c.charCodeAt(0)))).exports;

const N = 64;
// En esa memoria: el bloque y cómo es cada fila; después, la rebanada de arriba, cómo es cada fila de ella y los cambios.
const [ROWS, ABOVE, OVER, EVENTS] = [N ** 3, N ** 3 + 4096, N ** 3 + 8192, N ** 3 + 8256];
// O lo de cada columna: tres alturas, si se modela y lo de cada fila.
const [HEIGHTS, SITE, PLAIN] = [N ** 3 + 4096, N ** 3 + 4096 + 12 * N * N, N ** 3 + 4096 + 13 * N * N];
/** Lo que ocupan los cambios de un bloque, si cambian todas sus celdas. */
const MOST = 8 * N ** 3;

/** Cómo es cada fila de 64 celdas de un bloque: 0 si hay de todo, 1 si está toda sin ver y 2 si es toda aire lejos de la superficie. */
export function rowsOf(block) {
  const all = new Uint8Array(memory.buffer);
  all.set(asBytes(block), 0);
  kinds(0, ROWS);
  return all.slice(ROWS, ROWS + N * N);
}

/**
 * Los cambios de una pila de bloques, de arriba hacia abajo: dónde pasa de aire a macizo, a sin ver o al revés. `stack[k]`: {block, rows}
 * del bloque que está a la altura k, o null si no hay. Da {many, words, exact}: del cambio e, `words[2 * e]` es la columna (y * 64 + x)
 * más lo que empieza ahí (1 aire, 2 macizo, 3 sin ver) << 12 más la altura << 16, y `exact[2 * e + 1]`, la altura exacta si es una
 * superficie que mira hacia arriba con aire medido encima, o NaN. Valen hasta la próxima llamada.
 */
export function changesOf(stack) {
  let all = new Uint8Array(memory.buffer);
  all.fill(128, ABOVE, OVER);
  all.fill(1, OVER, OVER + N);
  let end = EVENTS;
  for (let k = stack.length - 1; k >= 0; k -= 1) {
    if (end + MOST > all.length) all = new Uint8Array(room(end + MOST));
    if (stack[k]) {
      all.set(asBytes(stack[k].block), 0);
      all.set(stack[k].rows, ROWS);
      end = scan(0, ROWS, ABOVE, OVER, end, k * N, N);
    } else {
      // Donde no hay bloque no se midió nada: con una rebanada basta.
      all.fill(1, ROWS, ROWS + N);
      end = scan(0, ROWS, ABOVE, OVER, end, k * N + N - 1, 1);
    }
  }
  const many = (end - EVENTS) / 8;
  return { many, words: new Uint32Array(memory.buffer, EVENTS, 2 * many), exact: new Float32Array(memory.buffer, EVENTS, 2 * many) };
}

/**
 * Rellena lo que nadie vio en una pila de bloques, la misma de `changesOf`. `slab`: lo que mide una losa, en celdas. `set(columns)` pone
 * lo de sus 64 × 64 columnas: `top`, `floor` y `roof` (NaN donde no hay), en celdas desde el fondo; `site`, 0 donde no se modela, y
 * `plain`, cinco números por fila de columnas: si se modela en todas, desde qué altura es todo aire, hasta cuál es todo macizo, y desde
 * cuál hasta cuál es todo aire debajo de una losa.
 */
export function closeStack(stack, slab, set) {
  const all = new Uint8Array(memory.buffer);
  const [top, floor, roof] = [0, 1, 2].map((a) => new Float32Array(memory.buffer, HEIGHTS + a * 4 * N * N, N * N));
  set({ top, floor, roof, site: all.subarray(SITE, SITE + N * N), plain: new Int32Array(memory.buffer, PLAIN, 5 * N) });
  stack.forEach((entry, k) => {
    if (!entry) return;
    all.set(asBytes(entry.block), 0);
    all.set(entry.rows, ROWS);
    for (let y = 0; y < N; y += 1) close(y * N, ROWS + y, HEIGHTS + 4 * y * N, SITE + y * N, PLAIN + 20 * y, slab, k * N, k * N + N);
    asBytes(entry.block).set(all.subarray(0, N ** 3));
  });
}

/**
 * Suaviza una imagen de w × h con varios pares de pesos, `across` por filas y `down` por columnas, los dos de 2 r + 1: `each(k, row, y)`
 * recibe cada fila que sale con el par `k`, de y = r a h - r - 1, en su propio pedazo de memoria; de x solo valen de r a w - r - 1.
 */
export function smoothed(image, w, h, pairs, each) {
  const taps = pairs[0].across.length;
  const r = taps >> 1;
  // Con las filas a múltiplos de 16, y un poco de más al final porque se lee pasando la orilla.
  const wide = (w + 31) & ~15;
  const [from, half, weights] = [0, 4 * wide * h, 4 * wide * h + 4 * wide * (h + 1)];
  const line = weights + 8 * taps;
  const heap = new Float32Array(room(line + 4 * wide + 64));
  for (let y = 0; y < h; y += 1) heap.set(image.subarray(y * w, y * w + w), y * wide);
  const row = heap.subarray(line / 4, line / 4 + w);
  pairs.forEach(({ across, down }, k) => {
    heap.set(across, weights / 4);
    heap.set(down, weights / 4 + taps);
    const middle = weights + 4 * taps;
    for (let y = 0; y < h; y += 1) weigh(half + 4 * (y * wide + r), from + 4 * y * wide, w - 2 * r, weights, middle, 4);
    for (let y = r; y < h - r; y += 1) {
      weigh(line, half + 4 * (y - r) * wide, w, middle, middle + 4 * taps, 4 * wide);
      each(k, row, y);
    }
  });
}

/** La memoria, con sitio para tantos bytes. */
function room(bytes) {
  if (bytes > memory.buffer.byteLength) memory.grow(Math.ceil((bytes - memory.buffer.byteLength) / 65536));
  return memory.buffer;
}

const asBytes = (block) => new Uint8Array(block.buffer, block.byteOffset, block.length);
