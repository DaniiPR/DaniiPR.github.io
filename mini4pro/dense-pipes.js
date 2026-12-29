// Los tubos y cables que van tirados encima del techo. Son más finos que lo que alcanza a guardar la malla, y al juntar las fotos salen
// como un bulto ancho que levanta el techo a su lado. Aquí se buscan aparte: primero toda línea fina que se vea en el techo desde arriba y,
// de esas, las que se mueven de una foto a otra como se mueve un tubo que tiene grueso. Una grieta, una mancha o una sombra no se mueven.
// Sin DOM. Todo en metros, z hacia arriba.
import { smoothed as weighted } from "./cell-kernels.js?v=20261229g";

/** Cuadros con que se saca el techo sin lo que tiene encima (m), y hasta dónde se mira alrededor de cada uno. */
const [BLOCK, AROUND] = [0.12, 0.6];
/** Lo que sobresale menos que esto del techo puede ser un tubo que lo levantó (m); lo demás es otra cosa. */
const BUMP = 0.1;
/** Lo más cerca de una pared o de un equipo que se busca (m). */
const RIM = 0.08;
/** Una línea que va a menos de esto de una pared, a todo lo largo, es el pie de la pared (m). */
const SKIRT = 0.16;
/** Un techo está por lo menos a esto del suelo que tiene cerca (m), a menos de `NEARBY` metros. */
const [HIGH, NEARBY] = [1.6, 8];
/** Más celdas que estas no se miran: si el techo es muy grande, se mira con celdas más grandes. */
const MOST = 7e6;

/** Lo ancho del corte con que se mira cada línea, a cada lado, y cada cuánto (m). El largo del pedazo que se promedia. */
export const CUT = { across: 0.14, step: 0.005, along: 0.12, every: 0.02 };
/** Un punto de cada tantos metros de línea. */
const EVERY = 0.12;
/** El tubo más corto que se cuenta, y el hueco que se le perdona donde pasa por una sombra o debajo de algo (m). */
const [SHORTEST, GAP] = [0.6, 0.5];

const middle = (list) => list.sort((a, b) => a - b)[list.length >> 1];

/** El que quedaría en el lugar `k` si se ordenaran los primeros `n` de `a`, sin ordenarlos todos. Los cambia de sitio. */
function nth(a, n, k) {
  let [low, high] = [0, n - 1];
  while (low < high) {
    const pivot = a[(low + high) >> 1];
    let [i, j] = [low, high];
    while (i <= j) {
      while (a[i] < pivot) i += 1;
      while (a[j] > pivot) j -= 1;
      if (i > j) break;
      const v = a[i];
      a[i] = a[j];
      a[j] = v;
      i += 1;
      j -= 1;
    }
    if (k <= j) high = j;
    else if (k >= i) low = i;
    else break;
  }
  return a[k];
}

/**
 * El techo sin lo que tiene encima. `roofs`: lo de `roofsOf` (de dense-mesh.js), en celdas; `fill`: lo más alto. Da {cell, w, h,
 * z (metros desde el fondo, NaN donde no hay techo), ground (el suelo que tiene cerca)}: una cuadrícula de cuadros de BLOCK metros. Con
 * `high`, lo que está cerca del suelo se queda sin limpiar: ahí no se buscan tubos.
 */
export function bareRoof({ roofs, fill }, w, h, voxel, high = false) {
  const k = Math.max(1, Math.round(BLOCK / voxel));
  const [W, H] = [Math.ceil(w / k), Math.ceil(h / k)];
  const rough = new Float32Array(W * H).fill(NaN);
  const low = new Float32Array(W * H).fill(Infinity);
  const some = new Float32Array(k * k);
  for (let v = 0; v < H; v += 1) {
    for (let u = 0; u < W; u += 1) {
      const [x1, y1] = [Math.min(w, u * k + k), Math.min(h, v * k + k)];
      let [count, all, least] = [0, 0, Infinity];
      for (let y = v * k; y < y1; y += 1) {
        for (let c = y * w + u * k, end = y * w + x1; c < end; c += 1) {
          all += 1;
          if (fill[c] < least) least = fill[c];
          if (roofs[c] === roofs[c]) {
            some[count] = roofs[c];
            count += 1;
          }
        }
      }
      if (count > all / 2) rough[v * W + u] = nth(some, count, Math.floor(count * 0.3)) * voxel;
      low[v * W + u] = Math.fround(least) * voxel;
    }
  }
  const cell = k * voxel;
  const ground = groundOf(low, W, H, cell);
  const r = Math.round(AROUND / cell);
  const z = new Float32Array(W * H).fill(NaN);
  // Los cuadros de alrededor: a cuántos están, y cuánto pueden subir o bajar hasta ahí sin ser otra cosa.
  const side = 2 * r + 1;
  const room = Float64Array.from({ length: side * side }, (_, i) => 0.6 * cell * Math.hypot((i % side) - r, Math.floor(i / side) - r) + BUMP);
  const [nx, ny, nz, order] = [new Float64Array(side * side), new Float64Array(side * side), new Float64Array(side * side), new Float64Array(side * side)];
  for (let v = 0; v < H; v += 1) {
    for (let u = 0; u < W; u += 1) {
      const own = rough[v * W + u];
      if (own !== own) continue;
      if (high && !(own - ground[v * W + u] > HIGH - 0.5)) {
        z[v * W + u] = own;
        continue;
      }
      // El plano que pasa por los cuadros de alrededor, soltando lo que sobresale: primero lo que más.
      let n = 0;
      for (let y = Math.max(0, v - r); y <= Math.min(H - 1, v + r); y += 1) {
        for (let x = Math.max(0, u - r), i = (y - v + r) * side + x - u + r; x <= Math.min(W - 1, u + r); x += 1, i += 1) {
          const q = rough[y * W + x];
          if (!(Math.abs(q - own) < room[i])) continue;
          nx[n] = x - u;
          ny[n] = y - v;
          nz[n] = order[n] = q;
          n += 1;
        }
      }
      if (n < 12) continue;
      let plane = [0, 0, nth(order, n, n >> 1)];
      for (const over of [0.05, 0.02, 0.008, 0.005]) plane = planeOf(nx, ny, nz, n, plane, over) ?? plane;
      z[v * W + u] = plane[2];
    }
  }
  return { cell, w: W, h: H, z, ground };
}

/** El suelo que tiene cerca cada cuadro: de lo más bajo que hay a menos de NEARBY metros, casi lo menor. `low`: lo más bajo de cada uno. */
function groundOf(low, W, H, cell) {
  const reach = Math.ceil(NEARBY / cell / 6);
  const [W6, H6] = [Math.ceil(W / 6), Math.ceil(H / 6)];
  const across = Uint32Array.from({ length: W }, (_, u) => Math.floor(u / 6));
  const lowest = new Float32Array(W6 * H6).fill(Infinity);
  for (let v = 0, c = 0; v < H; v += 1) for (let u = 0, row = Math.floor(v / 6) * W6; u < W; u += 1, c += 1) if (low[c] < lowest[row + across[u]]) lowest[row + across[u]] = low[c];
  const near = new Float32Array(W6 * H6);
  const list = new Float32Array((2 * reach + 1) ** 2);
  for (let v = 0; v < H6; v += 1) {
    for (let u = 0; u < W6; u += 1) {
      let n = 0;
      for (let y = Math.max(0, v - reach); y <= Math.min(H6 - 1, v + reach); y += 1) {
        for (let c = y * W6 + Math.max(0, u - reach), end = y * W6 + Math.min(W6 - 1, u + reach); c <= end; c += 1) {
          if (lowest[c] === Infinity) continue;
          list[n] = lowest[c];
          n += 1;
        }
      }
      near[v * W6 + u] = n ? nth(list, n, Math.floor(n * 0.1)) : Infinity;
    }
  }
  const out = new Float32Array(W * H);
  for (let v = 0, c = 0; v < H; v += 1) for (let u = 0, row = Math.floor(v / 6) * W6; u < W; u += 1, c += 1) out[c] = near[row + across[u]];
  return out;
}

/** El plano [a, b, c] (z = a·x + b·y + c) que mejor pasa por los puntos que no sobresalen más de `over` de `plane`. */
function planeOf(nx, ny, nz, n, [a0, b0, c0], over) {
  let [xx, xy, sx, yy, sy, count, xz, yz, sz] = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (let i = 0; i < n; i += 1) {
    const [x, y, z] = [nx[i], ny[i], nz[i]];
    const off = z - a0 * x - b0 * y - c0;
    if (!(off < over && off > -1.5 * over)) continue;
    xx += x * x;
    xy += x * y;
    sx += x;
    yy += y * y;
    sy += y;
    count += 1;
    xz += x * z;
    yz += y * z;
    sz += z;
  }
  if (count < 6) return null;
  const s = [xx, xy, sx, yy, sy, count, xz, yz, sz];
  const det = s[0] * (s[3] * s[5] - s[4] * s[4]) - s[1] * (s[1] * s[5] - s[4] * s[2]) + s[2] * (s[1] * s[4] - s[3] * s[2]);
  if (Math.abs(det) < 1e-9) return null;
  const solve = (a, b, c) => (a * (s[3] * s[5] - s[4] * s[4]) - s[1] * (b * s[5] - s[4] * c) + s[2] * (b * s[4] - s[3] * c)) / det;
  const a = solve(s[6], s[7], s[8]);
  const b = (s[0] * (s[7] * s[5] - s[4] * s[8]) - s[6] * (s[1] * s[5] - s[4] * s[2]) + s[2] * (s[1] * s[8] - s[7] * s[2])) / det;
  return [a, b, (s[8] - a * s[2] - b * s[4]) / s[5]];
}

/** La altura de `bare` en (x, y), metros desde la esquina del campo, entre los cuatro cuadros de alrededor; NaN si falta alguno. */
export function heightOn({ cell, w, h, z }, x, y) {
  const [u, v] = [x / cell - 0.5, y / cell - 0.5];
  const [i, j] = [Math.floor(u), Math.floor(v)];
  const [s, t] = [u - i, v - j];
  let sum = 0;
  let all = 0;
  for (let b = 0; b < 2; b += 1) {
    for (let a = 0; a < 2; a += 1) {
      if (i + a < 0 || j + b < 0 || i + a >= w || j + b >= h) continue;
      const q = z[(j + b) * w + i + a];
      const k = (a ? s : 1 - s) * (b ? t : 1 - t);
      if (q === q) {
        sum += q * k;
        all += k;
      }
    }
  }
  return all > 0.49 ? sum / all : NaN;
}

/**
 * Dónde buscar: la cuadrícula fina del techo, {x0, y0, cell, w, h, z (NaN donde no hay que mirar)}, en metros desde la esquina del campo.
 * `site`: las columnas que se quieren (1) o no (0); `finest`: lo que mide en el techo un píxel de las fotos. Da null si no hay techo.
 */
export function searchArea({ fill, site }, w, h, voxel, bare, finest = 0.01) {
  const { cell: big, w: W, z, ground } = bare;
  let [x0, y0, x1, y1, count] = [Infinity, Infinity, -1, -1, 0];
  const good = new Uint8Array(z.length);
  for (let c = 0; c < z.length; c += 1) {
    // Solo lo que está alto: las juntas de la acera no interesan.
    if (!(z[c] - ground[c] > HIGH)) continue;
    const [u, v] = [c % W, Math.floor(c / W)];
    const [x, y] = [Math.round(((u + 0.5) * big) / voxel), Math.round(((v + 0.5) * big) / voxel)];
    if (site && !site[Math.min(h - 1, y) * w + Math.min(w - 1, x)]) continue;
    good[c] = 1;
    count += 1;
    [x0, y0, x1, y1] = [Math.min(x0, u), Math.min(y0, v), Math.max(x1, u), Math.max(y1, v)];
  }
  if (!count) return null;
  const size = [(x1 - x0 + 1) * big, (y1 - y0 + 1) * big];
  const cell = Math.max(finest, 0.01, Math.sqrt((size[0] * size[1]) / MOST));
  const area = { x0: x0 * big, y0: y0 * big, cell, w: Math.ceil(size[0] / cell), h: Math.ceil(size[1] / cell) };
  // Lejos de paredes y equipos: a menos de RIM no hay nada que sobresalga ni falte.
  const rim = Math.max(1, Math.round(RIM / voxel));
  const wrong = new Uint8Array(w * h);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const c = y * w + x;
      const base = heightOn(bare, (x + 0.5) * voxel, (y + 0.5) * voxel);
      if (!(Math.abs(fill[c] * voxel - base) < BUMP)) wrong[c] = 1;
    }
  }
  const sums = new Uint32Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y += 1) for (let x = 0, row = 0; x < w; x += 1) sums[(y + 1) * (w + 1) + x + 1] = sums[y * (w + 1) + x + 1] + (row += wrong[y * w + x]);
  const clear = (x, y) => {
    const [a, b, c, d] = [Math.max(0, x - rim), Math.max(0, y - rim), Math.min(w, x + rim + 1), Math.min(h, y + rim + 1)];
    return sums[d * (w + 1) + c] - sums[b * (w + 1) + c] - sums[d * (w + 1) + a] + sums[b * (w + 1) + a] <= 0.04 * (c - a) * (d - b);
  };
  area.z = new Float32Array(area.w * area.h).fill(NaN);
  for (let j = 0, c = 0; j < area.h; j += 1) {
    for (let i = 0; i < area.w; i += 1, c += 1) {
      const [x, y] = [area.x0 + (i + 0.5) * cell, area.y0 + (j + 0.5) * cell];
      const at = Math.floor(y / big) * W + Math.floor(x / big);
      if (good[at] && clear(Math.floor(x / voxel), Math.floor(y / voxel))) area.z[c] = heightOn(bare, x, y);
    }
  }
  return area;
}

/** La imagen con lo parejo en 1: cada celda entre el promedio de lo que tiene alrededor, a `r` celdas. NaN donde no hay nada. */
export function leveled(image, w, h, r) {
  const [sums, counts] = [new Float64Array((w + 1) * (h + 1)), new Uint32Array((w + 1) * (h + 1))];
  for (let y = 0; y < h; y += 1) {
    for (let x = 0, sum = 0, count = 0; x < w; x += 1) {
      const [v, c] = [image[y * w + x], (y + 1) * (w + 1) + x + 1];
      if (v === v) [sum, count] = [sum + v, count + 1];
      sums[c] = sums[c - w - 1] + sum;
      counts[c] = counts[c - w - 1] + count;
    }
  }
  const out = new Float32Array(w * h).fill(NaN);
  for (let y = 0; y < h; y += 1) {
    const [low, high] = [Math.max(0, y - r) * (w + 1), Math.min(h, y + r + 1) * (w + 1)];
    for (let x = 0; x < w; x += 1) {
      const v = image[y * w + x];
      if (v !== v) continue;
      const [a, b] = [Math.max(0, x - r), Math.min(w, x + r + 1)];
      out[y * w + x] = (v * (counts[high + b] - counts[low + b] - counts[high + a] + counts[low + a])) / (sums[high + b] - sums[low + b] - sums[high + a] + sums[low + a]);
    }
  }
  return out;
}

/**
 * Qué tan fuerte es la línea que pasa por cada celda y hacia dónde va. `image`: el techo visto desde arriba, con lo parejo en 1 y NaN donde
 * no hay que mirar; `sizes`: el medio ancho de las líneas que se buscan (celdas). Da {force, way (rad, 0 a π)}; donde la fuerza no llega a
 * `least` no hay hacia dónde.
 */
export function lineMap(image, w, h, { sizes = [1.5, 3], least = 0 } = {}) {
  // Donde no hay techo se sigue con lo de al lado, para que la orilla no parezca una línea.
  const full = new Float32Array(w * h);
  const seen = new Uint8Array(w * h);
  for (let c = 0; c < full.length; c += 1) if (image[c] === image[c]) [full[c], seen[c]] = [image[c], 1];
    else full[c] = 1;
  const force = new Float32Array(w * h);
  const way = new Float32Array(w * h);
  for (const s of sizes) {
    const r = Math.ceil(3 * s);
    const g = Float64Array.from({ length: 2 * r + 1 }, (_, i) => Math.exp(-((i - r) ** 2) / 2 / s / s));
    const all = g.reduce((a, b) => a + b, 0);
    const [g0, g1, g2] = [g.map((v) => v / all), g.map((v, i) => ((i - r) / s) * (v / all)), g.map((v, i) => (((i - r) / s) ** 2 - 1) * (v / all))];
    const off = g2.reduce((a, b) => a + b, 0) / g2.length;
    for (let i = 0; i < g2.length; i += 1) g2[i] -= off;
    // Las tres a la vez, fila por fila.
    const rows = [0, 1].map(() => new Float32Array(w * h));
    weighted(full, w, h, [{ across: g2, down: g0 }, { across: g0, down: g2 }, { across: g1, down: g1 }], (k, row, y) => {
      if (k < 2) return rows[k].set(row, y * w);
      const [xx, yy] = rows;
      for (let x = r, c = y * w + r; x < w - r; x += 1, c += 1) {
        if (!seen[c]) continue;
        const mean = (xx[c] + yy[c]) / 2;
        const [apart, both] = [(xx[c] - yy[c]) / 2, row[x]];
        const half = Math.sqrt(apart * apart + both * both);
        // Lo que cambia a través, sin lo que cambia a lo largo: un punto suelto no es una línea.
        const value = Math.abs(mean) + half - 1.5 * Math.abs(Math.abs(mean) - half);
        if (value <= force[c]) continue;
        force[c] = value;
        if (value < least) continue;
        // La línea va hacia donde menos cambia.
        const angle = 0.5 * Math.atan2(both, apart);
        way[c] = (((mean > 0 ? angle + Math.PI / 2 : angle) % Math.PI) + Math.PI) % Math.PI;
      }
    });
  }
  return { force, way };
}

/**
 * Sigue las líneas: empieza donde la fuerza pasa de `high` y continúa mientras pase de `low`. Da listas de puntos [x, y] en celdas, uno por
 * celda, de por lo menos `least` celdas.
 */
export function traceLines({ force, way }, w, h, { high, low, least }) {
  const starts = [];
  const top = (c) => {
    const [dx, dy] = [Math.round(-Math.sin(way[c])), Math.round(Math.cos(way[c]))];
    return force[c] >= force[c + dy * w + dx] && force[c] >= force[c - dy * w - dx];
  };
  for (let y = 2; y < h - 2; y += 1) for (let x = 2; x < w - 2; x += 1) if (force[y * w + x] > high && top(y * w + x)) starts.push(y * w + x);
  starts.sort((a, b) => force[b] - force[a]);
  const used = new Uint8Array(w * h);
  const apart = (a, b) => Math.abs(((a - b + 1.5 * Math.PI) % Math.PI) - Math.PI / 2);
  // Por dónde va la línea que se está siguiendo, y en qué paso pasó: si vuelve a pisarse, dio la vuelta.
  const trail = new Int32Array(w * h);
  let steps = 0;
  const follow = (x, y, angle) => {
    const out = [];
    const first = steps;
    let miss = 0;
    for (let n = 0; n < 20000; n += 1) {
      const [nx, ny] = [x + Math.cos(angle), y + Math.sin(angle)];
      // A un lado y a otro, dónde está la cresta.
      let [best, most] = [null, -1];
      for (let k = -1.5; k <= 1.5; k += 0.5) {
        const [u, v] = [nx - Math.sin(angle) * k, ny + Math.cos(angle) * k];
        const [i, j] = [Math.floor(u), Math.floor(v)];
        if (i < 2 || j < 2 || i >= w - 2 || j >= h - 2) continue;
        const c = j * w + i;
        const value = force[c] * (1 - 0.08 * Math.abs(k));
        if (value > most) [most, best] = [value, [u, v, c]];
      }
      if (!best) break;
      const [u, v, c] = best;
      if (used[c] || (trail[c] > first && steps - trail[c] > 8)) break;
      steps += 1;
      trail[c] = steps;
      const weak = most < low || apart(way[c], angle) > 0.7;
      miss = weak ? miss + 1 : 0;
      if (miss > 6) break;
      if (weak) [x, y] = [nx, ny];
      else {
        [x, y] = [u, v];
        // Hacia el mismo lado que se venía.
        let next = way[c];
        while (next - angle > Math.PI / 2) next -= Math.PI;
        while (next - angle < -Math.PI / 2) next += Math.PI;
        angle += 0.35 * (next - angle);
      }
      out.push([x, y]);
    }
    if (miss) out.length = Math.max(0, out.length - miss);
    return out;
  };
  const lines = [];
  for (const c of starts) {
    if (used[c]) continue;
    const [x, y] = [(c % w) + 0.5, Math.floor(c / w) + 0.5];
    const line = [...follow(x, y, way[c] + Math.PI).reverse(), [x, y], ...follow(x, y, way[c])];
    for (const [u, v] of line) for (let j = Math.floor(v) - 2; j <= Math.floor(v) + 2; j += 1) for (let i = Math.floor(u) - 2; i <= Math.floor(u) + 2; i += 1) if (i >= 0 && j >= 0 && i < w && j < h) used[j * w + i] = 1;
    if (line.length >= least) lines.push(line);
  }
  return lines;
}

/**
 * Los puntos donde se mira cada línea: {line, x, y, z, angle, rim: si al lado termina lo que se mira}, uno cada EVERY metros, en metros
 * desde la esquina del campo. `area`: lo de `searchArea`.
 */
export function probesOn(lines, { x0, y0, cell, w, h, z: seen }, bare) {
  const out = [];
  const beside = (x, y, angle) => {
    for (const side of [-1, 1]) {
      for (let d = 0.04; d <= SKIRT; d += 0.03) {
        const [i, j] = [Math.floor(x - (Math.sin(angle) * side * d) / cell), Math.floor(y + (Math.cos(angle) * side * d) / cell)];
        if (i < 0 || j < 0 || i >= w || j >= h || Number.isNaN(seen[j * w + i])) return true;
      }
    }
    return false;
  };
  const step = Math.max(1, Math.round(EVERY / cell));
  const reach = Math.max(2, Math.round(0.08 / cell));
  lines.forEach((line, k) => {
    for (let i = Math.min(reach, line.length >> 1); i < line.length; i += step) {
      const [a, b] = [line[Math.max(0, i - reach)], line[Math.min(line.length - 1, i + reach)]];
      const [x, y] = [x0 + line[i][0] * cell, y0 + line[i][1] * cell];
      const z = heightOn(bare, x, y);
      if (z !== z) continue;
      const angle = Math.atan2(b[1] - a[1], b[0] - a[0]);
      out.push({ line: k, x, y, z, angle, rim: beside(line[i][0], line[i][1], angle) });
    }
  });
  return out;
}

/** Con tantas fotos basta para cada punto. */
export const VIEWS = 18;
/** Cuántos números tiene un corte. */
export const CUTS = Math.round((2 * CUT.across) / CUT.step) + 1;
/** Hasta dónde se compara, a cada lado (m), y las celdas del corte que quedan ahí. */
const INNER = 0.1;
const [FIRST, WIDE] = [Math.round((CUT.across - INNER) / CUT.step), Math.round((2 * INNER) / CUT.step) + 1];
/** Los tubos que se prueban: radio, y alto libre debajo (m). */
const RADII = [0.006, 0.008, 0.01, 0.0125, 0.015, 0.0175, 0.02, 0.025, 0.03, 0.04];
const GAPS = [0, 0.01, 0.025];
/** Cuánto se puede haber corrido la línea a un lado de donde va el eje (m). */
const SHIFTS = Array.from({ length: 25 }, (_, i) => (i - 12) * 0.005);

/** Un borde borroso: 0 a la izquierda y 1 a la derecha. En tabla, de cuatro veces lo borroso a cada lado. */
const EDGE = Float64Array.from({ length: 129 }, (_, i) => {
  const x = (i - 64) / 16;
  return 0.5 + 0.5 * Math.sign(x) * Math.sqrt(1 - Math.exp(-0.6366 * x * x * (1 + 0.0118 * x * x)));
});
const edge = (d, sharp) => {
  const k = d * sharp + 64;
  if (k <= 0) return 0;
  if (k >= 128) return 1;
  const i = Math.floor(k);
  return EDGE[i] + (EDGE[i + 1] - EDGE[i]) * (k - i);
};

/**
 * Lo que ven las fotos en un punto de una línea: `tans[i]`, cuánto se corre a través de la línea lo que está un metro más alto; `blurs[i]`,
 * lo borrosa que sale esa foto en el techo (m); y en `cuts`, desde el corte `first`, el de cada una (CUTS números; menos de 0 si no lo ve).
 * Da, por foto, cuánto más oscuro es cada pedazo que los lados: {tan, sharp, dark}.
 */
export function cutsOf(tans, blurs, cuts, first = 0) {
  const out = [];
  for (let i = 0; i < tans.length; i += 1) {
    const cut = cuts.subarray((first + i) * CUTS, (first + i + 1) * CUTS);
    if (!cut.every((v) => v >= 0)) continue;
    let around = 0;
    for (let k = 0; k < FIRST; k += 1) around += cut[k] + cut[CUTS - 1 - k];
    around /= 2 * FIRST;
    if (around < 0.02) continue;
    out.push({ tan: tans[i], sharp: 16 / blurs[i], dark: Float64Array.from({ length: WIDE }, (_, k) => 1 - cut[FIRST + k] / around) });
  }
  return out;
}

/** Lo que se equivoca uno, por foto, si todo lo que se ve está pintado en el techo: una grieta, una mancha, una sombra quieta. */
export function stillError(views) {
  let out = 0;
  for (let k = 0; k < WIDE; k += 1) {
    let [sum, square] = [0, 0];
    for (const { dark } of views) [sum, square] = [sum + dark[k], square + dark[k] ** 2];
    out += square - (sum * sum) / views.length;
  }
  return out / views.length;
}

/** Cuánto cambia el techo de un lado de la línea al otro. */
function stepOf(views) {
  let sum = 0;
  for (const { dark } of views) for (let k = 0; k < 8; k += 1) sum += dark[k] - dark[WIDE - 1 - k];
  return Math.abs(sum) / (8 * views.length);
}

/** Los tres colores de un tubo: el lado que da al sol, el lado en sombra y su sombra en el techo. Cuánto más oscuros que el techo pueden ser. */
const [DIMMEST, DARKEST] = [[-0.15, 0, 0], [0.75, 0.85, 0.85]];

/**
 * Lo que se equivoca uno, por foto, si ahí hay un tubo redondo de radio `r`, a `gap` metros del techo, con el eje a `c` metros de la línea,
 * al que el sol le da desde `sun` (la tangente a través de la línea). Da {error, colors}: el techo es parejo; el tubo tapa el pedazo que le
 * toca según de dónde se mire; y su sombra no se mueve.
 */
export function pipeError(views, r, gap, c, sun) {
  const h = r + gap;
  const s = Math.atan(sun);
  const [s0, s1] = [c - r / Math.cos(s) - h * sun, c + r / Math.cos(s) - h * sun];
  let ll = 1e-3;
  let lf = 0;
  let ls = 0;
  let ff = 1e-3;
  let fs = 0;
  let ss = 1e-3;
  let ly = 0;
  let fy = 0;
  let sy = 0;
  let all = 0;
  for (const view of views) {
    const { tan, sharp, dark } = view;
    view.power ??= dark.reduce((sum, v) => sum + v * v, 0);
    all += view.power;
    const t = Math.atan(tan);
    const cos = Math.cos(t);
    const [a, b] = [c - r / cos - h * tan, c + r / cos - h * tan];
    // Hasta dónde llega el lado que da al sol.
    const before = t > s;
    const f = before ? s + Math.PI / 2 : s - Math.PI / 2;
    const turn = c + r * Math.sin(f) - (h + r * Math.cos(f)) * tan;
    // Más allá de lo borroso de las orillas no hay ni tubo ni sombra.
    const reach = 64 / sharp;
    const last = Math.min(WIDE - 1, Math.floor((Math.max(b, s1) + reach + INNER) / CUT.step));
    for (let k = Math.max(0, Math.ceil((Math.min(a, s0) - reach + INNER) / CUT.step)); k <= last; k += 1) {
      const x = k * CUT.step - INNER;
      const left = edge(x - a, sharp);
      const right = edge(x - b, sharp);
      const half = edge(x - turn, sharp);
      const body = left - right;
      const flank = before ? half - right : left - half;
      const shade = (edge(x - s0, sharp) - edge(x - s1, sharp)) * (1 - body);
      if (body + shade < 1e-6) continue;
      const lit = body - flank;
      const y = dark[k];
      ll += lit * lit;
      lf += lit * flank;
      ls += lit * shade;
      ff += flank * flank;
      fs += flank * shade;
      ss += shade * shade;
      ly += lit * y;
      fy += flank * y;
      sy += shade * y;
    }
  }
  const extra = 0.0007 * views.length;
  ll += extra;
  ff += extra;
  ss += extra;
  // De a uno, cada color lo mejor que se puede con los otros dos.
  let p = 0;
  let q = 0;
  let o = 0;
  const within = (i, v) => Math.min(DARKEST[i], Math.max(DIMMEST[i], v));
  for (let n = 0; n < 12; n += 1) {
    p = within(0, (ly - lf * q - ls * o) / ll);
    q = within(1, (fy - fs * o - lf * p) / ff);
    o = within(2, (sy - ls * p - fs * q) / ss);
  }
  const error = all + p * (ll * p + lf * q + ls * o - 2 * ly) + q * (lf * p + ff * q + fs * o - 2 * fy) + o * (ls * p + fs * q + ss * o - 2 * sy);
  return { error: error / views.length, colors: [p, q, o] };
}

/** En cuántos pedazos se parte la vuelta de un tubo, y hasta dónde se le ve por cada lado (radianes, desde arriba). */
const [SKIN, ROUND] = [9, 2.1];
/** Donde hace sus cuentas `skinError`, que se llama miles de veces. */
const skinBench = { body: new Float64Array(VIEWS * WIDE), side: new Uint8Array(VIEWS * WIDE) };

/**
 * Lo mismo que `pipeError`, sin suponer un techo parejo ni saber dónde está el sol: cada pedazo del techo y del tubo tiene su propio color,
 * igual en todas las fotos, y el tubo tapa el techo que le queda detrás. Sirve para un tubo que se distingue bien en un techo manchado.
 */
export function skinError(views, r, gap, c) {
  const n = views.length;
  const [body, side] = [skinBench.body, skinBench.side];
  views.forEach(({ tan, sharp }, i) => {
    const t = Math.atan(tan);
    const half = r / Math.cos(t);
    const mid = c - (r + gap) * tan;
    for (let k = 0; k < WIDE; k += 1) {
      const x = k * CUT.step - INNER - mid;
      body[i * WIDE + k] = edge(x + half, sharp) - edge(x - half, sharp);
      if (body[i * WIDE + k] === 0) {
        side[i * WIDE + k] = 0;
        continue;
      }
      const angle = Math.asin(Math.max(-1, Math.min(1, x / half))) + t;
      side[i * WIDE + k] = Math.max(0, Math.min(SKIN - 1, Math.floor(((angle + ROUND) / (2 * ROUND)) * SKIN)));
    }
  });
  const [skin, seen, roof] = [new Float64Array(SKIN), new Float64Array(SKIN), new Float64Array(WIDE)];
  // De a uno: el techo con el tubo que se tiene, y el tubo con ese techo.
  for (let turn = 0; turn < 3; turn += 1) {
    for (let k = 0; k < WIDE; k += 1) {
      let [sum, all] = [0, 0.02];
      for (let i = 0; i < n; i += 1) {
        const at = i * WIDE + k;
        const w = 1 - body[at];
        sum += w * (views[i].dark[k] - body[at] * skin[side[at]]);
        all += w * w;
      }
      roof[k] = sum / all;
    }
    skin.fill(0);
    seen.fill(0.02);
    for (let i = 0; i < n; i += 1) {
      for (let k = 0; k < WIDE; k += 1) {
        const at = i * WIDE + k;
        const w = body[at];
        if (w < 1e-3) continue;
        skin[side[at]] += w * (views[i].dark[k] - (1 - w) * roof[k]);
        seen[side[at]] += w * w;
      }
    }
    for (let q = 0; q < SKIN; q += 1) skin[q] /= seen[q];
  }
  let error = 0;
  for (let i = 0; i < n; i += 1) for (let k = 0; k < WIDE; k += 1) error += (views[i].dark[k] - body[i * WIDE + k] * skin[side[i * WIDE + k]] - (1 - body[i * WIDE + k]) * roof[k]) ** 2;
  const tones = [...skin].filter((_, q) => seen[q] > 0.5);
  return { error: error / n, colors: tones.length ? [Math.min(...tones), Math.max(...tones)] : [0, 0] };
}

/** El sol visto a través de una línea que va hacia `angle`; `sun`: [este, norte], cuánto se corre hacia el sol lo que está un metro más alto. */
const across = (sun, angle) => -Math.sin(angle) * sun[0] + Math.cos(angle) * sun[1];

/** Los soles que se prueban a través de una línea, y con qué tubos y corrimientos se comparan. */
const SUNS = Array.from({ length: 15 }, (_, i) => (i - 7) * 0.4);
const COARSE = [0.01, 0.0175];

/** De cada punto, qué tan bien lo explica un tubo con cada sol, comparado con algo quieto: menos de 1, mejor el tubo. */
function sunTable({ views, still }, suns, radii, gaps, shift) {
  return suns.map((sun) => {
    let best = Infinity;
    for (const r of radii) for (const gap of gaps) for (let c = -0.05; c < 0.051; c += shift) best = Math.min(best, pipeError(views, r, gap, c, sun).error);
    return best / still;
  });
}

/** De dónde viene el sol, según las sombras de los tubos. `spots`: {views, still, angle, table}, con la tabla de `sunTable` para SUNS. */
export function sunFrom(spots) {
  const vote = (use, suns, tables, [e0, n0], wide, step) => {
    let [best, least] = [[e0, n0], Infinity];
    for (let e = e0 - wide; e < e0 + wide + step / 2; e += step) {
      for (let n = n0 - wide; n < n0 + wide + step / 2; n += step) {
        let sum = 0;
        use.forEach(({ angle }, i) => {
          const at = Math.max(0, Math.min(suns.length - 1.001, (across([e, n], angle) - suns[0]) / (suns[1] - suns[0])));
          const k = Math.floor(at);
          sum += Math.min(1, tables[i][k] + (tables[i][k + 1] - tables[i][k]) * (at - k));
        });
        if (sum < least - 1e-9) [best, least] = [[e, n], sum];
      }
    }
    return best;
  };
  const rough = vote(spots, SUNS, spots.map((s) => s.table), [0, 0], 2.4, 0.2);
  // Con los que mejor se explican, otra vez y más fino.
  const use = [...spots].sort((a, b) => Math.min(...a.table) - Math.min(...b.table)).slice(0, 24);
  const suns = Array.from({ length: 15 }, (_, i) => -2.1 + i * 0.3);
  return vote(use, suns, use.map((s) => sunTable(s, suns, [0.01, 0.015], [0, 0.01], 0.01)), rough, 0.6, 0.05);
}

/**
 * Lo que un tubo tiene que explicar mejor que algo quieto para contar (menos de 1, mejor el tubo): en el pedazo más claro de la línea, en
 * toda ella, y en cada punto suelto. `bySun`, con el techo parejo y el sol; `bySkin`, con cada pedazo de su color, que explica más de
 * cualquier cosa y por eso se le pide más.
 */
const LIMITS = { bySun: { clear: 0.88, whole: 0.97, fair: 1.1 }, bySkin: { clear: 0.5, whole: 0.62, fair: 0.8 } };
/** Donde cambia mucho el brillo y nada se mueve (qué parte: en un punto, y en el de en medio de la línea), es una sombra o una raya. */
const [STILL, MOVES] = [0.12, 0.14];
/** Lo que tiene que moverse algo para mirarlo con `skinError`, y lo distintos que pueden ser sus dos lados: más es la orilla de una cosa. */
const [STRONG, STEP] = [0.1, 0.6];
/** Cuántos puntos seguidos tiene el pedazo más claro. */
const SURE = 5;
/** Hasta dónde se alarga un tubo por su línea donde ya no se distingue bien, como al llegar a una caja (m). */
const REACH = 0.7;
/** Con una línea hallada a medias, menos de esta parte de lo que sale de la otra manera, vale la otra: el sol mal calculado parte un tubo. */
const PART = 0.6;
/** Lo que tiene que cambiar el brillo para mirar una línea: menos que esto es el grano del techo. */
const FAINT = 0.012;

/**
 * Lo que hay que probar en unas líneas enteras del techo. `spots`: los de `probesOn`, cada uno con `views` (lo de `cutsOf`); les pone `still`,
 * lo que cambia el brillo ahí de una foto a otra. Da {few, runs(sun)}: los puntos con que se busca de dónde viene el sol (`sunFrom`) y,
 * sabiéndolo, los tramos que parecen tubos. Las líneas no dependen unas de otras: se pueden repartir entre varios hilos.
 */
export function tryLines(spots) {
  const lines = new Map();
  for (const s of spots) {
    if (s.views.length < 6) continue;
    s.still = stillError(s.views) + 1e-6;
    s.power = s.views.reduce((a, v) => a + v.dark.reduce((q, d) => q + d * d, 0), 0) / s.views.length;
    if (!lines.has(s.line)) lines.set(s.line, []);
    lines.get(s.line).push(s);
  }
  const sunny = [];
  for (const line of lines.values()) {
    for (const piece of piecesOf(line, (s) => s.power > FAINT && s.still > STILL * s.power)) {
      if (middle(piece.list.map((s) => s.still / s.power)) < MOVES) continue;
      // Esta es la cuenta más larga: para decir si puede ser un tubo, basta con la mitad de las fotos.
      piece.few = some(piece.list, 4);
      for (const s of piece.few) {
        const views = some(s.views, VIEWS / 2);
        s.table = sunTable({ views, still: stillError(views) + 1e-6 }, SUNS, COARSE, [0.005], 0.0125);
      }
      if (middle(piece.few.map((s) => Math.min(...s.table))) < 1) sunny.push(piece);
    }
  }
  const runs = (sun) => {
    // Con el techo parejo y el sol, que mide mejor el grueso; y sin suponer nada del techo donde así no salió, o salió solo un pedazo.
    const out = [];
    const bright = new Map();
    if (sun) for (const piece of sunny) for (const run of runsOf(piece, bySun(piece.list, sun), LIMITS.bySun)) bright.set(run.spots[0].line, [...(bright.get(run.spots[0].line) ?? []), run]);
    const many = (list) => list.reduce((a, item) => a + (item.spots ?? item.list).length, 0);
    for (const [id, line] of lines) {
      const clear = bright.get(id) ?? [];
      const pieces = piecesOf(line, (s) => s.still > STRONG && stepOf(s.views) < STEP);
      const plain = many(clear) < PART * many(pieces) ? pieces.flatMap((piece) => runsOf(piece, bySkin(piece.list), LIMITS.bySkin)) : [];
      out.push(...(many(clear) < PART * many(plain) ? plain : clear));
    }
    return out;
  };
  return { few: sunny.flatMap((piece) => piece.few), runs };
}

/**
 * De los tramos de `tryLines`, los tubos. `spots`: todos los puntos, con su `still`. Da {pipes, sun}; cada tubo, {points: [[x, y, z], ...]
 * (el techo justo debajo del eje), diameter, clearance (alto libre debajo), length}, en metros, con `gain` (qué parte de lo que cambia
 * explica) y `tones` (cuánto más oscuros que el techo son su lado al sol y su lado en sombra).
 */
export function pipesFrom(runs, spots, sun) {
  const line = (run) => run.spots[0].line;
  const list = [...runs].sort((a, b) => b.sunny - a.sunny || line(a) - line(b));
  return { pipes: tidy(list).filter((pipe) => !ribbed(pipe, spots)), sun: list.some((run) => run.sunny) ? sun : null };
}

/** Los pedazos de una línea donde se cumple `goes`: puede empezar en un tubo y seguir por la orilla de una sombra. {line, first, list}. */
function piecesOf(line, goes) {
  const out = [];
  const on = line.map((s) => !s.rim && goes(s));
  for (let a = 0; a < line.length; a += 1) {
    if (!on[a]) continue;
    let b = a + 1;
    while (b < line.length && on.slice(b, b + 3).some(Boolean)) b += 1;
    if (b - a >= SURE) out.push({ line, first: a, list: line.slice(a, b) });
    a = b;
  }
  return out;
}

/** El tubo que mejor explica unos puntos: en cada uno pone por dónde va el eje, cuánto explica y de qué color, y da {r, gap}. null si ninguno. */
function bySun(list, sun) {
  const few = some(list, 8);
  const tried = [];
  const trial = (r, gap) => {
    if (tried.some((o) => o.r === r && o.gap === gap)) return;
    let ratio = 0;
    for (const s of few) {
      let least = Infinity;
      for (let k = 0; k < SHIFTS.length; k += 2) least = Math.min(least, pipeError(s.views, r, gap, SHIFTS[k], across(sun, s.angle)).error);
      // Un pedazo que no es tubo no decide el grueso de lo demás.
      ratio += Math.min(1.1, least / s.still) / few.length;
    }
    tried.push({ ratio, r, gap });
  };
  const least = () => Math.min(...tried.map((o) => o.ratio));
  for (const r of [0.01, 0.0175, 0.03]) trial(r, 0);
  if (least() > 1.06) return null;
  for (const r of RADII) for (const gap of GAPS) trial(r, gap);
  // Un tubo blanco en un techo blanco solo se ve por su sombra: de los que explican casi lo mismo, el más fino.
  const { r, gap } = thinnest(tried, least() + 0.03 + 0.003 / middle(few.map((s) => s.still)));
  settle(list, (s, c) => pipeError(s.views, r, gap, c, across(sun, s.angle)));
  return { r, gap, sunny: true };
}

/** Lo mismo con `skinError`. */
function bySkin(list) {
  const trial = (few, r, gap) => {
    let ratio = 0;
    for (const s of few) {
      let least = Infinity;
      for (let k = 0; k < SHIFTS.length; k += 2) least = Math.min(least, skinError(s.views, r, gap, SHIFTS[k]).error);
      ratio += Math.min(1, least / s.still) / few.length;
    }
    return { ratio, r, gap };
  };
  if (trial(some(list, 4), 0.0175, 0).ratio > 0.75) return null;
  const tried = RADII.filter((r) => r >= 0.01).map((r) => trial(some(list, 8), r, 0));
  const { r, gap } = thinnest(tried, Math.min(...tried.map((o) => o.ratio)) + 0.05);
  // Lo que sale mejor mientras más grueso no es un tubo: es un escalón o un mueble.
  if (r === RADII.at(-1)) return null;
  settle(list, (s, c) => skinError(s.views, r, gap, c));
  return { r, gap, sunny: false };
}

const thinnest = (tried, enough) => tried.filter((o) => o.ratio <= enough).sort((a, b) => 2 * a.r + a.gap - 2 * b.r - b.gap || a.ratio - b.ratio)[0];

/** En cada punto, a qué lado de la línea va el eje, y lo que explica ahí. */
function settle(list, fit) {
  for (const s of list) {
    let best = { error: Infinity };
    for (const c of SHIFTS) {
      const one = fit(s, c);
      if (one.error < best.error) best = { ...one, c };
    }
    [s.shift, s.ratio, s.colors] = [best.c, Math.min(1.3, best.error / s.still), best.colors];
  }
}

/** De un pedazo de línea ya medido con el tubo `pipe`, los tramos que de verdad parecen un tubo. */
function runsOf({ line, first, list }, pipe, { clear, whole, fair }) {
  if (!pipe) return [];
  const out = [];
  let from = -1;
  const mean = (part) => part.reduce((a, s) => a + s.ratio, 0) / part.length;
  const close = (to) => {
    while (to > from && list[to - 1].ratio > fair) to -= 1;
    const run = list.slice(from, to);
    const best = Math.min(...run.map((_, i) => (i + SURE <= run.length ? mean(run.slice(i, i + SURE)) : Infinity)));
    if (best < clear && mean(run) < whole) {
      // Por la misma línea, mientras se siga viendo, aunque ya no se sepa bien qué es.
      // Entre manchas no: seguiría por una de ellas.
      const [strong, more] = [0.3 * middle(run.map((s) => s.power)), pipe.sunny ? Math.round(REACH / EVERY) : 0];
      const goes = (s, last) => s && s.power > strong && s.power < 9 * strong && !s.rim && Math.abs(Math.sin(s.angle - last.angle)) < 0.35;
      const [head, tail] = [[], []];
      while (head.length < more && goes(line[first + from - 1 - head.length], head[0] ?? run[0])) head.unshift({ ...line[first + from - 1 - head.length], shift: run[0].shift });
      while (tail.length < more && goes(line[first + to + tail.length], tail.at(-1) ?? run.at(-1))) tail.push({ ...line[first + to + tail.length], shift: run.at(-1).shift });
      const tones = [0, 1].map((k) => middle(run.map((s) => s.colors[k])));
      out.push({ ...pipe, tones, gain: 1 - mean(run), still: middle(run.map((s) => s.still)), spots: [...head, ...run, ...tail] });
    }
    from = -1;
  };
  list.forEach((s, i) => {
    if (from < 0 && s.ratio > fair) return;
    if (from < 0) from = i;
    if (list.slice(Math.max(from, i + 1 - Math.ceil(GAP / EVERY)), i + 1).every((q) => q.ratio > fair)) close(i + 1);
  });
  if (from >= 0) close(list.length);
  return out;
}

/** Cuántas líneas parejas a los lados, desde y hasta qué distancia (m), hacen de una línea la costilla de un techo de metal; y
 * cuánto se tienen que mover al lado de ella: unas manchas no son costillas. */
const RIBS = { most: 3, from: 0.15, to: 2.5, like: 0.45 };

/** Si el tubo es una costilla más de un techo de metal: tiene a los dos lados otras líneas que van igual que él. */
function ribbed({ points, still }, spots) {
  const [x, y] = points[points.length >> 1];
  const way = heading(points);
  const beside = [];
  for (const s of spots) {
    if (!(s.still > RIBS.like * still)) continue;
    const [dx, dy] = [s.x - x, s.y - y];
    const off = dy * Math.cos(way) - dx * Math.sin(way);
    if (Math.abs(dx * Math.cos(way) + dy * Math.sin(way)) > 0.15 || Math.abs(off) < RIBS.from || Math.abs(off) > RIBS.to) continue;
    if (Math.abs(Math.sin(s.angle - way)) < 0.12 && !beside.some((o) => Math.abs(o - off) < 0.12)) beside.push(off);
  }
  return beside.length >= RIBS.most && Math.min(...beside) < 0 && Math.max(...beside) > 0;
}

/** Quita los repetidos (cada tubo deja una línea por cada orilla), une los pedazos seguidos y suelta los muy cortos. */
function tidy(runs) {
  const paths = runs.map(({ spots, ...run }) => {
    // El eje, sin los saltos de un punto a otro.
    const shift = spots.map((_, i) => middle(spots.slice(Math.max(0, i - 2), i + 3).map((s) => s.shift)));
    return { ...run, points: spots.map((s, i) => [s.x - Math.sin(s.angle) * shift[i], s.y + Math.cos(s.angle) * shift[i], s.z]) };
  }).sort((a, b) => b.points.length - a.points.length);
  const kept = [];
  const taken = (p) => kept.some((k) => toPath(k.points, p) < 0.05);
  for (const path of paths) {
    let run = [];
    const close = () => {
      if (run.length > 1) kept.push({ ...path, points: run });
      run = [];
    };
    const free = path.points.map((p) => !taken(p));
    path.points.forEach((p, i) => (free[i] ? run.push(p) : close()));
    close();
  }
  for (let joined = true; joined; ) {
    joined = false;
    search: for (let i = 0; i < kept.length; i += 1) {
      for (let j = i + 1; j < kept.length; j += 1) {
        for (const a of [kept[i].points, [...kept[i].points].reverse()]) {
          for (const b of [kept[j].points, [...kept[j].points].reverse()]) {
            const [p, q] = [a.at(-1), b[0]];
            const gap = Math.hypot(q[0] - p[0], q[1] - p[1]);
            const [u, v] = [heading(a.slice(-3)), heading(b.slice(0, 3))];
            const way = gap > 0.06 ? heading([p, q]) : u;
            if (gap > GAP || Math.abs(p[2] - q[2]) > 0.06 || turn(u, v) > 0.5 || turn(u, way) > 0.5) continue;
            const [m, n] = [kept[i].points.length, kept[j].points.length];
            const mean = (key) => (kept[i][key] * m + kept[j][key] * n) / (m + n);
            kept[i] = { r: mean("r"), gap: mean("gap"), gain: mean("gain"), still: mean("still"), tones: kept[m > n ? i : j].tones, points: [...a, ...b] };
            kept.splice(j, 1);
            joined = true;
            break search;
          }
        }
      }
    }
  }
  return kept.map(({ r, gap, gain, still, tones, points }) => {
    const path = smoothed(points);
    const length = path.reduce((s, p, i) => (i ? s + Math.hypot(p[0] - path[i - 1][0], p[1] - path[i - 1][1]) : 0), 0);
    return { points: path, diameter: 2 * r, clearance: gap, length, gain, still, tones };
  }).filter((p) => p.length >= SHORTEST).sort((a, b) => b.length - a.length);
}

/** Hasta `n` de la lista, repartidos por igual. */
const some = (list, n) => Array.from({ length: Math.min(n, list.length) }, (_, i) => list[Math.floor(((i + 0.5) * list.length) / Math.min(n, list.length))]);
const heading = (points) => Math.atan2(points.at(-1)[1] - points[0][1], points.at(-1)[0] - points[0][0]);
const turn = (a, b) => Math.abs(((a - b + 3 * Math.PI) % (2 * Math.PI)) - Math.PI);

/** A qué distancia pasa el camino de un punto, visto desde arriba. */
export function toPath(path, [x, y]) {
  let best = Infinity;
  for (let i = 1; i < path.length; i += 1) {
    const [a, b] = [path[i - 1], path[i]];
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
    const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1)));
    best = Math.min(best, Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy));
  }
  return best;
}

/** El mismo camino con cada punto entre los de al lado, y las puntas donde estaban. */
function smoothed(points) {
  let path = points;
  for (let n = 0; n < 2; n += 1) path = path.map((p, i) => (i && i < path.length - 1 ? p.map((v, c) => 0.5 * v + 0.25 * (path[i - 1][c] + path[i + 1][c])) : p));
  return path;
}

/** A los lados de un tubo, hasta dónde se empareja el techo del todo, y dónde deja de tocarse (m). */
const [EVEN, FREE] = [0.13, 0.2];

/**
 * Deja el techo plano debajo y al lado de los tubos: los vértices de la malla que el tubo levantó bajan (o suben) a la altura de `bare`.
 * Cambia `position` (metros, desde la misma esquina que los tubos) y da cuántos movió.
 */
export function flattenUnder(position, pipes, bare) {
  // A qué distancia queda cada cuadrito de 2 cm del eje más cercano, y cuánto sobresale ese tubo.
  const cell = 0.02;
  const near = new Map();
  const r = Math.ceil(FREE / cell);
  const key = (i, j) => i * 65536 + j;
  for (const { points, diameter, clearance } of pipes) {
    const tall = diameter + clearance + 0.04;
    for (let k = 1; k < points.length; k += 1) {
      const [a, b] = [points[k - 1], points[k]];
      const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / (cell / 2)));
      let before = null;
      for (let m = 0; m <= n; m += 1) {
        const [x, y] = [0, 1].map((c) => a[c] + ((b[c] - a[c]) * m) / n);
        const [i, j] = [Math.floor(x / cell), Math.floor(y / cell)];
        if (before === key(i, j)) continue;
        before = key(i, j);
        for (let v = j - r; v <= j + r; v += 1) {
          for (let u = i - r; u <= i + r; u += 1) {
            const far = Math.hypot((u + 0.5) * cell - x, (v + 0.5) * cell - y);
            const old = near.get(key(u, v));
            if (far < FREE && !(old?.far <= far)) near.set(key(u, v), { far, tall });
          }
        }
      }
    }
  }
  let moved = 0;
  for (let v = 0; v < position.length; v += 3) {
    const spot = near.get(key(Math.floor(position[v] / cell), Math.floor(position[v + 1] / cell)));
    if (!spot) continue;
    const base = heightOn(bare, position[v], position[v + 1]);
    const over = position[v + 2] - base;
    if (!(over > -0.05 && over < spot.tall)) continue;
    const t = Math.max(0, Math.min(1, (FREE - spot.far) / (FREE - EVEN)));
    position[v + 2] -= over * t * t * (3 - 2 * t);
    moved += 1;
  }
  return moved;
}

/**
 * Los tubos como mallas cerradas, de `sides` lados: {position, index, shade}, en el mismo marco que `pipes`. `shade`: qué parte de la luz
 * del techo le llega a cada triángulo, con el sol de `pipesFrom`.
 */
export function tubesOf(pipes, sun = null, sides = 8) {
  const [position, index, shade] = [[], [], []];
  for (const { points, diameter, clearance, tones: [lit, dim] = [0, 0.3] } of pipes) {
    // El lado que no ve el sol va por lo menos un poco más oscuro: si no, un tubo blanco no se distingue del techo.
    const [bright, dull] = [1 - Math.max(0.04, Math.min(0.7, lit)), 1 - Math.max(0.25, Math.min(0.5, dim), lit)];
    const r = diameter / 2;
    const first = position.length / 3;
    points.forEach((p, i) => {
      const [a, b] = [points[Math.max(0, i - 1)], points[Math.min(points.length - 1, i + 1)]];
      const long = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const [dx, dy] = [(b[0] - a[0]) / long, (b[1] - a[1]) / long];
      for (let s = 0; s < sides; s += 1) {
        const angle = (2 * Math.PI * (s + 0.5)) / sides;
        position.push(p[0] + dy * r * Math.cos(angle), p[1] - dx * r * Math.cos(angle), p[2] + clearance + r + r * Math.sin(angle));
      }
    });
    const ring = (i, s) => first + i * sides + (s % sides);
    for (let i = 1; i < points.length; i += 1) for (let s = 0; s < sides; s += 1) {
      const angle = (2 * Math.PI * (s + 1)) / sides;
      const way = heading([points[i - 1], points[i]]);
      const toward = sun ? (Math.sin(angle) - Math.cos(angle) * across(sun, way)) / Math.hypot(1, across(sun, way)) : Math.sin(angle);
      const light = dull + (bright - dull) * Math.max(0, Math.min(1, 1.6 * toward));
      shade.push(light, light);
      index.push(ring(i - 1, s), ring(i, s), ring(i, s + 1), ring(i - 1, s), ring(i, s + 1), ring(i - 1, s + 1));
    }
    const last = points.length - 1;
    for (let s = 1; s < sides - 1; s += 1) shade.push(dull, dull) && index.push(ring(0, 0), ring(0, s), ring(0, s + 1), ring(last, 0), ring(last, s + 1), ring(last, s));
  }
  return { position: Float32Array.from(position), index: Uint32Array.from(index), shade: Float32Array.from(shade) };
}
