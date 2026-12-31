// Las cuentas del modelo 3D denso que no necesitan la tarjeta gráfica: con qué vecinas se compara cada foto y entre qué
// distancias se busca.
import { components, dilate, erode, fillHoles } from "./grid.js?v=20261229g";

/**
 * Las mejores vecinas de cada foto: las que ven los mismos puntos desde un ángulo que deja medir bien (ni casi desde el mismo sitio,
 * ni de lado), y tres de más cerca, que son las que alcanzan a ver la copa de un árbol o un techo alto desde el mismo lado.
 * `cloud`: {points, start, photo} de la alineación; `among(j)`: si la foto j se va a usar. Da una lista de índices por foto.
 */
export function partnersOf(poses, { points, start, photo }, most = 8, among = () => true) {
  const n = poses.length;
  const score = new Float32Array(n * n);
  const close = new Float32Array(n * n);
  const rays = [];
  for (let p = 0; p + 1 < start.length; p += 1) {
    rays.length = 0;
    for (let o = start[p]; o < start[p + 1]; o += 1) {
      const { C } = poses[photo[o]];
      const d = [points[p * 3] - C[0], points[p * 3 + 1] - C[1], points[p * 3 + 2] - C[2]];
      const long = Math.hypot(...d);
      rays.push([photo[o], d[0] / long, d[1] / long, d[2] / long, long]);
    }
    for (let i = 0; i < rays.length; i += 1) {
      for (let j = 0; j < i; j += 1) {
        const [a, b] = [rays[i], rays[j]];
        const angle = (Math.acos(Math.min(1, a[1] * b[1] + a[2] * b[2] + a[3] * b[3])) * 180) / Math.PI;
        const size = Math.min(a[4] / b[4], b[4] / a[4]);
        const good = Math.exp(-(((angle - 14) / (angle < 14 ? 6 : 12)) ** 2)) * size;
        const small = Math.exp(-(((angle - 7) / 3) ** 2)) * size;
        for (const at of [a[0] * n + b[0], b[0] * n + a[0]]) {
          score[at] += good;
          close[at] += small;
        }
      }
    }
  }
  return poses.map((_, i) => {
    const pick = (value, count, not) => poses.map((_, j) => j).filter((j) => among(j) && value[i * n + j] > 3 && !not.includes(j)).sort((a, b) => value[i * n + b] - value[i * n + a]).slice(0, count);
    const wide = pick(score, most, []);
    const near = pick(close, 3, wide.slice(0, most - 3));
    return [...new Set([...wide.slice(0, most - 3), ...near, ...wide])].slice(0, most);
  });
}

/** Hasta cuántas fotos se pueden trabajar grandes. */
const FULL = 180;

/**
 * Con qué fotos se hace la malla, en orden. Si son más de las que se pueden trabajar grandes, basta con las `most` que mejor ven el área
 * (de más cerca y desde lados distintos): un pretil de 12 cm sale mejor con menos fotos grandes que con todas reducidas. Si a esas les
 * falta por ver más de lo que deja `enough`, se usan todas. `inside(x, y)`: si un punto es del área; `spots`: con cuántos puntos se cuenta.
 */
export function helpful(poses, cameras, { points }, inside, { most = 140, enough = 0.9, spots = 1500 } = {}) {
  const all = poses.map((_, i) => i);
  if (poses.length <= FULL) return all;
  const mine = [];
  for (let p = 0; p < points.length; p += 3) if (inside(points[p], points[p + 1])) mine.push(p);
  const step = Math.max(1, Math.floor(mine.length / spots));
  const some = mine.filter((_, i) => i % step === 0);
  const nearest = new Float32Array(some.length);
  // Qué puntos ve cada foto, desde dónde (0, de arriba; 1 a 4, de uno de los lados) y qué tan de cerca.
  const looks = poses.map(({ R, C }, i) => {
    const { lens, size } = cameras[i];
    const seen = [];
    some.forEach((p, k) => {
      const [x, y, z] = [points[p] - C[0], points[p + 1] - C[1], points[p + 2] - C[2]];
      const deep = R[6] * x + R[7] * y + R[8] * z;
      if (deep < 0.5) return;
      if (Math.abs(R[0] * x + R[1] * y + R[2] * z) * lens[0] > (deep * size[0]) / 2) return;
      if (Math.abs(R[3] * x + R[4] * y + R[5] * z) * lens[0] > (deep * size[1]) / 2) return;
      const side = Math.hypot(x, y) < -0.6 * z ? 0 : 1 + (Math.floor((Math.atan2(y, x) / Math.PI) * 2 + 4.5) % 4);
      const worth = 1 / (deep * deep);
      nearest[k] = Math.max(nearest[k], worth);
      seen.push({ k, side, worth });
    });
    return seen;
  });
  // La foto más cercana a cada punto vale 1, y una al doble de distancia, un cuarto. De arriba hacen falta el doble que de cada lado.
  for (const seen of looks) for (const one of seen) one.worth /= nearest[one.k] * (one.side ? 2.5 : 5);
  // Lo que falta por ver de cada punto desde cada lado: cada foto quita menos que la anterior.
  const left = new Float32Array(some.length * 5).fill(1);
  const gain = (seen) => seen.reduce((sum, { k, side, worth }) => sum + left[k * 5 + side] * (1 - Math.exp(-worth)), 0);
  const queue = looks.map((seen, i) => ({ i, gain: gain(seen) })).sort((a, b) => b.gain - a.gain);
  const picked = [];
  let [got, total] = [0, 0];
  while (queue.length) {
    // Lo que agrega una foto solo puede bajar: se vuelve a contar la primera hasta que siga siendo la primera.
    const first = queue.shift();
    first.gain = gain(looks[first.i]);
    const place = queue.findIndex((other) => other.gain > first.gain);
    if (place === 0) {
      const after = queue.findIndex((other) => other.gain <= first.gain);
      queue.splice(after < 0 ? queue.length : after, 0, first);
      continue;
    }
    if (!(first.gain > 0)) break;
    for (const { k, side, worth } of looks[first.i]) left[k * 5 + side] *= Math.exp(-worth);
    total += first.gain;
    if (picked.length < most) {
      picked.push(first.i);
      got = total;
    }
  }
  return got > 0 && got >= enough * total ? picked.sort((a, b) => a - b) : all;
}

/** Entre qué distancias está lo que ve cada foto (m): [cerca, lejos, en medio], con un margen. */
export function rangesOf(poses, { points, start, photo }) {
  const seen = poses.map(() => []);
  for (let p = 0; p + 1 < start.length; p += 1) {
    for (let o = start[p]; o < start[p + 1]; o += 1) {
      const { R, C } = poses[photo[o]];
      seen[photo[o]].push(R[6] * (points[p * 3] - C[0]) + R[7] * (points[p * 3 + 1] - C[1]) + R[8] * (points[p * 3 + 2] - C[2]));
    }
  }
  return seen.map((list) => {
    if (list.length < 20) return null;
    list.sort((a, b) => a - b);
    return [Math.max(0.8, list[Math.floor(list.length * 0.003)] * 0.6), list[Math.floor(list.length * 0.99)] * 1.3, list[list.length >> 1]];
  });
}

/**
 * Cuánto se corre lo que ve cada foto porque el dron avanzaba mientras se leía (ver align.js), para deshacerlo al enderezarla:
 * [lo que avanzó en toda la lectura, a la derecha, abajo y al frente de la foto (m), 0, y el plano de lo que tiene delante (1 entre
 * la distancia, según el rayo x, y, 1), 0]. Con un plano basta: un techo a 5 m del suelo queda a 2 mm de su sitio.
 */
export function slidesOf(poses, cameras, { points, start, photo }) {
  const sums = poses.map(() => new Float64Array(9));
  for (let p = 0; p + 1 < start.length; p += 1) {
    for (let o = start[p]; o < start[p + 1]; o += 1) {
      const i = photo[o];
      if (!cameras[i].speed || !cameras[i].lens[7]) continue;
      const { R, C } = poses[i];
      const [dx, dy, dz] = [points[p * 3] - C[0], points[p * 3 + 1] - C[1], points[p * 3 + 2] - C[2]];
      const near = 1 / (R[6] * dx + R[7] * dy + R[8] * dz);
      if (!(near > 0)) continue;
      const [x, y] = [(R[0] * dx + R[1] * dy + R[2] * dz) * near, (R[3] * dx + R[4] * dy + R[5] * dz) * near];
      [x * x, x * y, x, y * y, y, 1, x * near, y * near, near].forEach((v, k) => (sums[i][k] += v));
    }
  }
  return poses.map(({ R }, i) => {
    const out = new Float32Array(8);
    const [xx, xy, x, yy, y, n, xz, yz, z] = sums[i];
    if (n < 20) return out;
    const { speed, lens } = cameras[i];
    for (let k = 0; k < 3; k += 1) out[k] = (R[k * 3] * speed[0] + R[k * 3 + 1] * speed[1] + R[k * 3 + 2] * speed[2]) * lens[7];
    // El plano que mejor pasa por esos puntos.
    const [a, b, c, d, e] = [xx - (x * x) / n, xy - (x * y) / n, yy - (y * y) / n, xz - (x * z) / n, yz - (y * z) / n];
    const det = a * c - b * b;
    const flat = det > 1e-9 * a * c;
    out[4] = flat ? (d * c - b * e) / det : 0;
    out[5] = flat ? (a * e - b * d) / det : 0;
    out[6] = (z - out[4] * x - out[5] * y) / n;
    return out;
  });
}

/**
 * En WGSL: el rayo por donde se vio de verdad lo que está en el rayo `q` de la foto enderezada. `slide`: lo de slidesOf; `at` y
 * `tall`: el centro y el alto de la foto en rayos.
 */
export const SLID = /* wgsl */ `
fn slid(q: vec2f, move_: vec4f, plane: vec4f, at: f32, tall: f32) -> vec2f {
  let late = clamp((q.y + at) / tall, 0.0, 1.0) - 0.5;
  return q - (move_.xy - move_.z * q) * late * max(dot(plane.xyz, vec3f(q, 1.0)), 0.0);
}
`;

/**
 * A qué tamaño se trabaja: la foto entera casi no mejora la malla, y muchas fotos no caben en la tarjeta. `distances`: lo lejos que
 * está lo que ve cada foto del vuelo; `widest`: lo más ancho que aguanta la tarjeta. Una celda mide dos píxeles vistos a esa distancia,
 * entre 2 y 8 cm.
 */
export function sizeFor(count, lensWidth, lensFocal, distances, widest = 2016) {
  const width = Math.min(widest, count <= FULL ? 2016 : count <= 400 ? 1344 : 1008);
  const focal = (lensFocal * width) / lensWidth;
  const middle = Float64Array.from(distances).sort()[Math.floor(distances.length / 2)];
  return { width, height: (width * 3) / 4, focal, voxel: Math.min(0.08, Math.max(0.02, Math.round((2000 * middle) / focal) / 1000)) };
}

/** Lo que se ve bien en una foto ya enderezada: [medio ancho, medio alto], en píxeles desde el centro. */
export function halfOf({ lens, size }, { width, height, focal }) {
  return [Math.min(width / 2, (focal * Math.min(lens[1], size[0] - lens[1])) / lens[0]), Math.min(height / 2, (focal * Math.min(lens[2], size[1] - lens[2])) / lens[0])];
}

/**
 * El terreno que se modela: donde hay puntos vistos por las fotos del vuelo, que miran hacia abajo. Un video dado la vuelta a la
 * casa alcanza a ver media calle, y eso solo le quitaría detalle al techo. `usual[i]`: si la foto i es de las del vuelo. Da
 * (x, y) → true si cae adentro.
 */
export function areaOf({ points, start, photo }, usual, cell = 1) {
  const cells = new Map();
  const spots = [];
  for (let p = 0; p + 1 < start.length; p += 1) {
    let seen = 0;
    for (let o = start[p]; o < start[p + 1]; o += 1) seen += usual[photo[o]] ? 1 : 0;
    if (seen > 1) spots.push([Math.floor(points[p * 3] / cell), Math.floor(points[p * 3 + 1] / cell)]);
  }
  if (!spots.length) return () => true;
  const reach = Math.ceil(3 / cell);
  const [x0, y0] = [0, 1].map((c) => spots.reduce((m, s) => Math.min(m, s[c]), Infinity) - reach - 1);
  const [w, h] = [0, 1].map((c) => spots.reduce((m, s) => Math.max(m, s[c]), -Infinity) + reach + 2 - [x0, y0][c]);
  for (const [x, y] of spots) cells.set((y - y0) * w + x - x0, (cells.get((y - y0) * w + x - x0) || 0) + 1);
  const mask = new Uint8Array(w * h);
  for (const [c, n] of cells) if (n > 1) mask[c] = 1;
  const area = fillHoles(erode(dilate(mask, w, h, reach), w, h, Math.max(1, reach - 1)), w, h);
  return (x, y) => {
    const [u, v] = [Math.floor(x / cell) - x0, Math.floor(y / cell) - y0];
    return u >= 0 && v >= 0 && u < w && v < h && area[v * w + u] === 1;
  };
}

/**
 * De ese terreno, lo que quedó bien medido: el pedazo seguido más grande donde cada cuadro de `cell` metros tiene por lo menos `least`
 * puntos. Las fotos inclinadas alcanzan a medir, mal, algo de lo que hay a cien metros, y eso solo gastaría memoria. `clouds`: listas
 * de [x, y, z] seguidos. Da (x, y) → true si cae adentro o a menos de 2 m.
 */
export function measuredArea(clouds, inside, least, cell = 0.5) {
  const count = new Map();
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const p of clouds) {
    // Los de una foto vienen en fila: casi siempre caen en el mismo cuadro que el anterior.
    let [last, run] = [-1, 0];
    const flush = () => run && count.set(last, (count.get(last) || 0) + run);
    for (let k = 0; k < p.length; k += 3) {
      if (!inside(p[k], p[k + 1])) continue;
      const key = (Math.floor(p[k + 1] / cell) + 32768) * 65536 + Math.floor(p[k] / cell) + 32768;
      if (key !== last) {
        flush();
        last = key;
        run = 0;
      }
      run += 1;
    }
    flush();
  }
  const good = [...count].filter(([, n]) => n >= least).map(([key]) => [(key % 65536) - 32768, Math.floor(key / 65536) - 32768]);
  if (!good.length) return inside;
  const rim = Math.ceil(2 / cell);
  for (const [u, v] of good) [x0, y0, x1, y1] = [Math.min(x0, u), Math.min(y0, v), Math.max(x1, u), Math.max(y1, v)];
  [x0, y0] = [x0 - rim - 1, y0 - rim - 1];
  const [w, h] = [x1 - x0 + rim + 2, y1 - y0 + rim + 2];
  const mask = new Uint8Array(w * h);
  for (const [u, v] of good) mask[(v - y0) * w + u - x0] = 1;
  const { cells } = components(dilate(mask, w, h, 1), w, h);
  const most = new Uint8Array(w * h);
  for (const c of cells.reduce((a, b) => (b.length > a.length ? b : a))) most[c] = 1;
  const area = dilate(most, w, h, rim - 1);
  return (x, y) => {
    const [u, v] = [Math.floor(x / cell) - x0, Math.floor(y / cell) - y0];
    return u >= 0 && v >= 0 && u < w && v < h && area[v * w + u] === 1 && inside(x, y);
  };
}

/** (x, y) → si cae dentro del polígono `ring` ([[x, y], ...]). */
export function within(ring) {
  const exact = (x, y) => {
    let odd = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
      const [a, b] = [ring[i], ring[j]];
      if (a[1] > y !== b[1] > y && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) odd = !odd;
    }
    return odd;
  };
  // Casi todos los puntos caen en cuadros que el borde no toca: en esos basta con mirar una vez.
  const cell = 0.5;
  const [x0, y0] = [0, 1].map((c) => ring.reduce((m, p) => Math.min(m, p[c]), Infinity));
  const [x1, y1] = [0, 1].map((c) => ring.reduce((m, p) => Math.max(m, p[c]), -Infinity));
  const [w, h] = [Math.floor((x1 - x0) / cell) + 1, Math.floor((y1 - y0) / cell) + 1];
  if (!(w * h < 4e6)) return exact;
  /** 0 sin mirar, 1 afuera, 2 adentro, 3 si el borde pasa por él o por el de al lado. */
  const state = new Uint8Array(w * h);
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length];
    const steps = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / (cell / 2)) + 1;
    for (let s = 0; s <= steps; s += 1) {
      const [u, v] = [0, 1].map((c) => Math.floor((a[c] + ((b[c] - a[c]) * s) / steps - [x0, y0][c]) / cell));
      for (let q = Math.max(0, v - 1); q <= Math.min(h - 1, v + 1); q += 1) for (let p = Math.max(0, u - 1); p <= Math.min(w - 1, u + 1); p += 1) state[q * w + p] = 3;
    }
  });
  return (x, y) => {
    if (!(x >= x0 && y >= y0 && x <= x1 && y <= y1)) return false;
    const u = Math.floor((x - x0) / cell);
    const v = Math.floor((y - y0) / cell);
    const c = v * w + u;
    if (!state[c]) state[c] = exact(x0 + (u + 0.5) * cell, y0 + (v + 0.5) * cell) ? 2 : 1;
    return state[c] === 3 ? exact(x, y) : state[c] === 2;
  };
}
