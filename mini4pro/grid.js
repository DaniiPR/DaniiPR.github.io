// Operaciones sobre una cuadrícula vista desde arriba: agrandar, encoger, medianas y manchas. Cada cuadrícula es un arreglo
// de w × h, con x al este y y al norte. Los tamaños van en celdas.

/** El medio ancho de cada fila de un disco de radio r. */
function disk(r) {
  const rows = [];
  for (let d = -r; d <= r; d += 1) rows.push([d, r ? Math.round(Math.sqrt(r * r - d * d)) : 0]);
  return rows;
}

const square = (r) => Array.from({ length: 2 * r + 1 }, (_, i) => [i - r, r]);

/** Máximo (o mínimo) de cada celda y sus vecinas. Lo que no es un número no cuenta. */
function extreme(a, w, h, rows, sign) {
  const out = new Float32Array(w * h).fill(-Infinity);
  const widths = new Map();
  for (const [d, half] of rows) {
    if (!widths.has(half)) widths.set(half, []);
    widths.get(half).push(d);
  }
  // Por fila: el máximo de 1, 2, 4, 8... celdas seguidas. Con dos de esos, encimados, sale el de cualquier ancho.
  const most = Math.max(...widths.keys());
  const pad = most + 1;
  const long = w + 2 * pad;
  const runs = [new Float32Array(long).fill(-Infinity)];
  while (1 << runs.length <= 2 * most + 1) runs.push(new Float32Array(long).fill(-Infinity));
  const plan = [...widths].map(([half, shifts]) => {
    const level = 31 - Math.clz32(2 * half + 1);
    return { run: runs[level], first: pad - half, second: pad + half + 1 - (1 << level), shifts };
  });
  const slid = new Float32Array(w);
  for (let y = 0; y < h; y += 1) {
    const line = runs[0];
    let some = false;
    for (let x = 0, i = y * w; x < w; x += 1, i += 1) {
      const v = sign * a[i];
      line[x + pad] = v > -Infinity ? v : -Infinity;
      if (v > -Infinity) some = true;
    }
    if (!some) continue;
    for (let l = 1; l < runs.length; l += 1) {
      const [from, to, jump] = [runs[l - 1], runs[l], 1 << (l - 1)];
      for (let x = 0; x + jump < long; x += 1) to[x] = from[x] > from[x + jump] ? from[x] : from[x + jump];
    }
    for (const { run, first, second, shifts } of plan) {
      for (let x = 0; x < w; x += 1) slid[x] = run[x + first] > run[x + second] ? run[x + first] : run[x + second];
      for (const d of shifts) {
        if (y - d < 0 || y - d >= h) continue;
        for (let x = 0, i = (y - d) * w; x < w; x += 1, i += 1) if (slid[x] > out[i]) out[i] = slid[x];
      }
    }
  }
  if (sign < 0) for (let i = 0; i < out.length; i += 1) out[i] = -out[i];
  return out;
}

export const maximum = (a, w, h, r) => extreme(a, w, h, square(r), 1);
export const minimum = (a, w, h, r) => extreme(a, w, h, square(r), -1);
export const minimumDisk = (a, w, h, r) => extreme(a, w, h, disk(r), -1);
export const maximumDisk = (a, w, h, r) => extreme(a, w, h, disk(r), 1);

/** Agranda una mancha con un disco (o un cuadrado). */
export function dilate(mask, w, h, r, box = false) {
  const out = new Uint8Array(w * h);
  const sums = new Int32Array(w + 1);
  const rows = box ? square(r) : disk(r);
  for (let y = 0; y < h; y += 1) {
    let any = 0;
    for (let x = 0; x < w; x += 1) {
      any += mask[y * w + x] ? 1 : 0;
      sums[x + 1] = any;
    }
    if (!any) continue;
    for (const [d, half] of rows) {
      const t = y + d;
      if (t < 0 || t >= h) continue;
      for (let x = 0; x < w; x += 1) if (sums[Math.min(w, x + half + 1)] > sums[Math.max(0, x - half)]) out[t * w + x] = 1;
    }
  }
  return out;
}

const invert = (mask) => Uint8Array.from(mask, (v) => (v ? 0 : 1));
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
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          if ((!dx && !dy) || (!diagonal && dx && dy)) continue;
          const [u, v] = [x + dx, y + dy];
          if (u < 0 || v < 0 || u >= w || v >= h) continue;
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
 * se llega a esas celdas; las demás quedan en -1.
 */
export function nearest(mask, w, h, inside = null) {
  const from = new Int32Array(w * h).fill(-1);
  let edge = [];
  for (let i = 0; i < mask.length; i += 1) {
    if (mask[i]) {
      from[i] = i;
      edge.push(i);
    }
  }
  const away = (c, s) => ((c % w) - (s % w)) ** 2 + (Math.floor(c / w) - Math.floor(s / w)) ** 2;
  while (edge.length) {
    const next = [];
    for (const c of edge) {
      const x = c % w;
      const y = (c - x) / w;
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          const [u, v] = [x + dx, y + dy];
          if (u < 0 || v < 0 || u >= w || v >= h) continue;
          const n = v * w + u;
          if (inside && !inside[n]) continue;
          if (from[n] < 0) next.push(n);
          if (from[n] < 0 || away(n, from[c]) < away(n, from[n])) from[n] = from[c];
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
