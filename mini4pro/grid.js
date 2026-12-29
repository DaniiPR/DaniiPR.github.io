// Operaciones sobre una cuadrícula vista desde arriba: agrandar, encoger, medianas y manchas. Cada cuadrícula es un arreglo
// de w × h, con x al este y y al norte. Los tamaños van en celdas.

/** El medio ancho de cada fila de un disco de radio r. */
function disk(r) {
  const rows = [];
  for (let d = -r; d <= r; d += 1) rows.push([d, r ? Math.round(Math.sqrt(r * r - d * d)) : 0]);
  return rows;
}

const square = (r) => Array.from({ length: 2 * r + 1 }, (_, i) => [i - r, r]);

// Lo que más tarda de estas cuentas es quedarse con lo mayor de dos filas, millones de veces. El navegador lo hace de cuatro en cuatro
// números con esta función de WebAssembly, que es: (to, a, b, end) => do { *to = max(*a, *b); to += 16; a += 16; b += 16 } while (to < end).
// prettier-ignore
const FOUR = Uint8Array.of(
  0, 0x61, 0x73, 0x6d, 1, 0, 0, 0, // el encabezado
  1, 8, 1, 0x60, 4, 0x7f, 0x7f, 0x7f, 0x7f, 0, // recibe cuatro enteros
  3, 2, 1, 0, 5, 3, 1, 0, 1, // una función y una memoria
  7, 13, 2, 3, 0x6d, 0x61, 0x78, 0, 0, 3, 0x6d, 0x65, 0x6d, 2, 0, // que se llaman max y mem
  10, 54, 1, 52, 0, 3, 0x40,
  0x20, 0, 0x20, 1, 0xfd, 0, 2, 0, 0x20, 2, 0xfd, 0, 2, 0, 0xfd, 0xeb, 1, 0xfd, 11, 2, 0, // *to = max(*a, *b)
  0x20, 1, 0x41, 16, 0x6a, 0x21, 1, 0x20, 2, 0x41, 16, 0x6a, 0x21, 2, 0x20, 0, 0x41, 16, 0x6a, 0x22, 0, // adelanta los tres
  0x20, 3, 0x49, 13, 0, 11, 11, // y sigue hasta end
);
const fast = (() => {
  try {
    return new WebAssembly.Instance(new WebAssembly.Module(FOUR)).exports;
  } catch {
    return null;
  }
})();
/** Si se está usando esa función. */
export const quick = Boolean(fast);
let slow = new Float32Array(0);

/** Sitio para `n` números, y la función que se queda con lo mayor de dos filas de ese sitio (posiciones en bytes). */
function bench(n) {
  if (fast) {
    const lack = n * 4 - fast.mem.buffer.byteLength;
    if (lack > 0) fast.mem.grow(Math.ceil(lack / 65536));
    return { heap: new Float32Array(fast.mem.buffer), larger: fast.max };
  }
  if (slow.length < n) slow = new Float32Array(n);
  const heap = slow;
  const larger = (to, a, b, end) => {
    for (let [t, p, q] = [to / 4, a / 4, b / 4]; t < end / 4; t += 1, p += 1, q += 1) heap[t] = heap[p] < heap[q] ? heap[q] : heap[p];
  };
  return { heap, larger };
}

/** Máximo (o mínimo) de cada celda y sus vecinas. Lo que no es un número no cuenta. */
function extreme(a, w, h, rows, sign) {
  const widths = new Map();
  for (const [d, half] of rows) {
    if (!widths.has(half)) widths.set(half, []);
    widths.get(half).push(d);
  }
  // Por fila: el máximo de 1, 2, 4, 8... celdas seguidas. Con dos de esos, encimados, sale el de cualquier ancho.
  const most = Math.max(...widths.keys());
  const pad = most + 1;
  const count = 32 - Math.clz32(2 * most + 1);
  const four = (n) => (n + 3) & ~3;
  // En la memoria: lo que sale, la fila corrida y las de 1, 2, 4... Cada una con aire después, porque se lee pasando la orilla.
  const step = four(w);
  const long = four(w + 2 * pad);
  const wide = long + four(2 * pad) + 4;
  const slid = step * h;
  const run = (l) => slid + step + l * wide;
  const { heap, larger } = bench(run(count));
  heap.fill(-Infinity, 0, run(count));
  const plan = [...widths].map(([half, shifts]) => {
    const level = 31 - Math.clz32(2 * half + 1);
    return { first: 4 * (run(level) + pad - half), second: 4 * (run(level) + pad + half + 1 - (1 << level)), shifts };
  });
  for (let y = 0; y < h; y += 1) {
    let some = false;
    for (let x = 0, i = y * w, o = run(0) + pad; x < w; x += 1, i += 1, o += 1) {
      const v = sign * a[i];
      if (v > -Infinity) {
        heap[o] = v;
        some = true;
      } else heap[o] = -Infinity;
    }
    if (!some) continue;
    for (let l = 1; l < count; l += 1) larger(4 * run(l), 4 * (run(l - 1) + (1 << (l - 1))), 4 * run(l - 1), 4 * (run(l) + long));
    for (const { first, second, shifts } of plan) {
      larger(4 * slid, second, first, 4 * (slid + step));
      for (const d of shifts) if (y - d >= 0 && y - d < h) larger(4 * (y - d) * step, 4 * (y - d) * step, 4 * slid, 4 * (y - d + 1) * step);
    }
  }
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) out.set(heap.subarray(y * step, y * step + w), y * w);
  if (sign < 0) for (let i = 0; i < out.length; i += 1) out[i] = -out[i];
  return out;
}

export const maximum = (a, w, h, r) => extreme(a, w, h, square(r), 1);
export const minimum = (a, w, h, r) => extreme(a, w, h, square(r), -1);
export const minimumDisk = (a, w, h, r) => extreme(a, w, h, disk(r), -1);
export const maximumDisk = (a, w, h, r) => extreme(a, w, h, disk(r), 1);

/** Agranda una mancha con un disco (o un cuadrado). */
export function dilate(mask, w, h, r, box = false) {
  const marked = new Float32Array(w * h);
  for (let i = 0; i < marked.length; i += 1) marked[i] = mask[i] ? 1 : NaN;
  const most = extreme(marked, w, h, box ? square(r) : disk(r), 1);
  const out = new Uint8Array(w * h);
  for (let i = 0; i < out.length; i += 1) out[i] = most[i] > 0 ? 1 : 0;
  return out;
}

/** 1 donde se cumple y 0 donde no. Hace lo de `Uint8Array.from(a, test)`, que con millones de celdas tarda ocho veces más. */
export function marks(a, test) {
  const out = new Uint8Array(a.length);
  for (let i = 0; i < out.length; i += 1) if (test(a[i], i)) out[i] = 1;
  return out;
}

const invert = (mask) => marks(mask, (v) => !v);
/** Lo de afuera de la cuadrícula no encoge la mancha. */
export const erode = (mask, w, h, r, box = false) => invert(dilate(invert(mask), w, h, r, box));
export const open = (mask, w, h, r, box = false) => dilate(erode(mask, w, h, r, box), w, h, r, box);
export const close = (mask, w, h, r, box = false) => erode(dilate(mask, w, h, r, box), w, h, r, box);

/** Mediana de (2r+1) × (2r+1). */
export function median(a, w, h, r) {
  const out = new Float32Array(w * h);
  const n = (2 * r + 1) ** 2;
  const box = new Float32Array(n);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      let k = 0;
      for (let d = -r; d <= r; d += 1) {
        const row = Math.min(h - 1, Math.max(0, y + d)) * w;
        for (let e = -r; e <= r; e += 1) {
          const v = a[row + Math.min(w - 1, Math.max(0, x + e))];
          let j = k;
          while (j > 0 && box[j - 1] > v) {
            box[j] = box[j - 1];
            j -= 1;
          }
          box[j] = v;
          k += 1;
        }
      }
      out[y * w + x] = box[n >> 1];
    }
  }
  return out;
}

/** Promedio de (2r+1) × (2r+1). */
export function mean(a, w, h, r) {
  const sum = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y += 1) {
    let row = 0;
    for (let x = 0; x < w; x += 1) {
      row += a[y * w + x];
      sum[(y + 1) * (w + 1) + x + 1] = sum[y * (w + 1) + x + 1] + row;
    }
  }
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) {
    const [y0, y1] = [Math.max(0, y - r), Math.min(h, y + r + 1)];
    for (let x = 0; x < w; x += 1) {
      const [x0, x1] = [Math.max(0, x - r), Math.min(w, x + r + 1)];
      out[y * w + x] = (sum[y1 * (w + 1) + x1] - sum[y0 * (w + 1) + x1] - sum[y1 * (w + 1) + x0] + sum[y0 * (w + 1) + x0]) / ((x1 - x0) * (y1 - y0));
    }
  }
  return out;
}

/** Separa las manchas que no se tocan: { label (0 = nada), cells: [celdas de cada una] }. */
export function components(mask, w, h, diagonal = false) {
  const label = new Int32Array(w * h);
  const cells = [];
  const stack = [];
  for (let s = 0; s < mask.length; s += 1) {
    if (!mask[s] || label[s]) continue;
    const id = cells.length + 1;
    const mine = [];
    label[s] = id;
    stack.push(s);
    while (stack.length) {
      const c = stack.pop();
      mine.push(c);
      const x = c % w;
      const y = (c - x) / w;
      for (let v = Math.max(0, y - 1); v <= y + 1 && v < h; v += 1) {
        for (let u = Math.max(0, x - 1); u <= x + 1 && u < w; u += 1) {
          if (!diagonal && u !== x && v !== y) continue;
          const n = v * w + u;
          if (mask[n] && !label[n]) {
            label[n] = id;
            stack.push(n);
          }
        }
      }
    }
    cells.push(mine);
  }
  return { label, cells };
}

/** Tapa los huecos encerrados de una mancha. */
export function fillHoles(mask, w, h) {
  const { label, cells } = components(invert(mask), w, h);
  const outside = new Set();
  for (let x = 0; x < w; x += 1) outside.add(label[x]).add(label[(h - 1) * w + x]);
  for (let y = 0; y < h; y += 1) outside.add(label[y * w]).add(label[y * w + w - 1]);
  const out = Uint8Array.from(mask);
  cells.forEach((c, i) => {
    if (!outside.has(i + 1)) for (const k of c) out[k] = 1;
  });
  return out;
}

/**
 * Para cada celda, cuál de las marcadas le queda más cerca (casi siempre exacto; sobra para rellenar huecos). Con `inside` solo
 * se llega a esas celdas, y con `most` solo a las que están a esa cantidad de pasos; las demás quedan en -1.
 */
export function nearest(mask, w, h, inside = null, most = Infinity) {
  const from = new Int32Array(w * h).fill(-1);
  /** A qué distancia, al cuadrado, le queda la suya a cada celda. */
  const away = new Float32Array(w * h);
  for (let i = 0; i < mask.length; i += 1) if (mask[i]) from[i] = i;
  // Se empieza por las marcadas que tienen al lado alguna sin marcar: a las demás no hay a quién llevarlas.
  let edge = [];
  /** Por celda, si ella y las de los lados están marcadas: las tres. */
  const three = new Uint8Array(w * h);
  for (let y = 0, c = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1, c += 1) if (from[c] >= 0 && (x === 0 || from[c - 1] >= 0) && (x === w - 1 || from[c + 1] >= 0)) three[c] = 1;
  }
  for (let y = 0, c = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1, c += 1) {
      if (from[c] >= 0 && !(three[c] && (y === 0 || three[c - w]) && (y === h - 1 || three[c + w]))) edge.push(c);
    }
  }
  for (let step = 0; edge.length && step < most; step += 1) {
    const next = [];
    for (const c of edge) {
      const x = c % w;
      const y = (c - x) / w;
      const mine = from[c];
      const a = mine % w;
      const b = (mine - a) / w;
      for (let v = Math.max(0, y - 1); v <= y + 1 && v < h; v += 1) {
        for (let u = Math.max(0, x - 1), n = v * w + u; u <= x + 1 && u < w; u += 1, n += 1) {
          const old = from[n];
          if (old === mine || (inside && !inside[n])) continue;
          const far = (u - a) ** 2 + (v - b) ** 2;
          if (old >= 0 && far >= away[n]) continue;
          if (old < 0) next.push(n);
          from[n] = mine;
          away[n] = far;
        }
      }
    }
    edge = next;
  }
  return from;
}

export function quantile(values, q) {
  const a = Float32Array.from(values).sort();
  return a.length ? a[Math.min(a.length - 1, Math.max(0, Math.round(q * (a.length - 1))))] : NaN;
}

/** El borde de una mancha como polígonos por las esquinas de las celdas, ya simplificados. En celdas. */
export function outlines(mask, w, h, tolerance) {
  const at = (x, y) => x >= 0 && y >= 0 && x < w && y < h && mask[y * w + x];
  const next = new Map();
  const add = (x0, y0, x1, y1) => {
    const k = y0 * (w + 1) + x0;
    if (!next.has(k)) next.set(k, []);
    next.get(k).push(y1 * (w + 1) + x1);
  };
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      if (!mask[y * w + x]) continue;
      if (!at(x, y - 1)) add(x, y, x + 1, y);
      if (!at(x + 1, y)) add(x + 1, y, x + 1, y + 1);
      if (!at(x, y + 1)) add(x + 1, y + 1, x, y + 1);
      if (!at(x - 1, y)) add(x, y + 1, x, y);
    }
  }
  const rings = [];
  while (next.size) {
    const start = next.keys().next().value;
    const ring = [];
    for (let k = start; ; ) {
      ring.push([k % (w + 1), Math.floor(k / (w + 1))]);
      const list = next.get(k);
      const n = list.pop();
      if (!list.length) next.delete(k);
      k = n;
      if (k === start || !next.has(k)) break;
    }
    if (ringArea(ring) > 0) rings.push(simplifyRing(ring, tolerance));
  }
  return rings;
}

export function ringArea(ring) {
  let s = 0;
  ring.forEach(([x, y], i) => {
    const [u, v] = ring[(i + 1) % ring.length];
    s += x * v - u * y;
  });
  return s / 2;
}

function simplifyRing(ring, tolerance) {
  let far = 0;
  let most = 0;
  ring.forEach(([x, y], i) => {
    const d = (x - ring[0][0]) ** 2 + (y - ring[0][1]) ** 2;
    if (d > most) [most, far] = [d, i];
  });
  const cut = (line) => {
    const keep = new Uint8Array(line.length);
    keep[0] = keep[line.length - 1] = 1;
    const stack = [[0, line.length - 1]];
    while (stack.length) {
      const [a, b] = stack.pop();
      const [dx, dy] = [line[b][0] - line[a][0], line[b][1] - line[a][1]];
      const length = Math.hypot(dx, dy) || 1;
      let worst = tolerance;
      let split = -1;
      for (let i = a + 1; i < b; i += 1) {
        const d = Math.abs((line[i][0] - line[a][0]) * dy - (line[i][1] - line[a][1]) * dx) / length;
        if (d > worst) [worst, split] = [d, i];
      }
      if (split > 0) {
        keep[split] = 1;
        stack.push([a, split], [split, b]);
      }
    }
    return line.filter((_, i) => keep[i]);
  };
  return [...cut(ring.slice(0, far + 1)).slice(0, -1), ...cut([...ring.slice(far), ring[0]]).slice(0, -1)];
}

/** El rectángulo más pequeño que encierra unas celdas: [lado corto, lado largo], en celdas. */
export function rectangle(cells, w) {
  const points = cells.map((c) => [c % w, Math.floor(c / w)]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const turn = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (list) => {
    const hull = [];
    for (const p of list) {
      while (hull.length > 1 && turn(hull[hull.length - 2], hull[hull.length - 1], p) <= 0) hull.pop();
      hull.push(p);
    }
    return hull.slice(0, -1);
  };
  const hull = [...half(points), ...half(points.slice().reverse())];
  if (hull.length < 3) return [0, points.length > 1 ? Math.hypot(points.at(-1)[0] - points[0][0], points.at(-1)[1] - points[0][1]) : 0];
  let best = null;
  hull.forEach(([x, y], i) => {
    const [u, v] = hull[(i + 1) % hull.length];
    const n = Math.hypot(u - x, v - y) || 1;
    const [ex, ey] = [(u - x) / n, (v - y) / n];
    const along = hull.map((p) => p[0] * ex + p[1] * ey);
    const across = hull.map((p) => p[1] * ex - p[0] * ey);
    const [a, b] = [Math.max(...along) - Math.min(...along), Math.max(...across) - Math.min(...across)];
    if (!best || a * b < best[0] * best[1]) best = [a, b];
  });
  return best.sort((a, b) => a - b);
}
