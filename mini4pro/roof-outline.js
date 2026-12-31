// Los contornos de un techo a partir de su mapa de alturas: el borde exterior (donde el edificio se acaba), el borde interior (el pie del
// pretil por dentro) y cada área plana con lo que tiene encima. Sin DOM: también corre en las pruebas.
//
// El mapa es { w, h, cell, x0, y0, z }: `z` son las alturas en metros, NaN donde no hay modelo, y la celda (0, 0) empieza en (x0, y0).

/**
 * El modelo visto desde arriba, en celdas de `cell` metros. `under` (opcional) dice hasta qué altura se mira en cada celda: lo que esté
 * más arriba, como la copa de una palma, no cuenta y se ve lo que hay debajo (`shaded` marca dónde).
 */
export function heightGrid({ position, index }, { cell = 0.02, box, under = null }) {
  const [x0, y0, x1, y1] = box;
  const [w, h] = [Math.ceil((x1 - x0) / cell), Math.ceil((y1 - y0) / cell)];
  const z = new Float32Array(w * h).fill(NaN);
  const shaded = under ? new Uint8Array(w * h) : null;
  for (let t = 0; t < index.length; t += 3) {
    const [a, b, c] = [index[t] * 3, index[t + 1] * 3, index[t + 2] * 3];
    const [ax, ay, bx, by, cx, cy] = [position[a], position[a + 1], position[b], position[b + 1], position[c], position[c + 1]].map((v, k) => (v - (k % 2 ? y0 : x0)) / cell - 0.5);
    const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    if (Math.abs(area) < 1e-9) continue;
    const [u0, u1] = [Math.max(0, Math.ceil(Math.min(ax, bx, cx))), Math.min(w - 1, Math.floor(Math.max(ax, bx, cx)))];
    const [v0, v1] = [Math.max(0, Math.ceil(Math.min(ay, by, cy))), Math.min(h - 1, Math.floor(Math.max(ay, by, cy)))];
    for (let v = v0; v <= v1; v += 1) {
      for (let u = u0; u <= u1; u += 1) {
        const q = ((bx - u) * (cy - v) - (by - v) * (cx - u)) / area;
        const r = ((cx - u) * (ay - v) - (cy - v) * (ax - u)) / area;
        if (q < -1e-6 || r < -1e-6 || q + r > 1 + 1e-6) continue;
        const i = v * w + u;
        const up = q * position[a + 2] + r * position[b + 2] + (1 - q - r) * position[c + 2];
        if (under && up > under[i]) shaded[i] = 1;
        else if (!(z[i] >= up)) z[i] = up;
      }
    }
  }
  return { w, h, cell, x0, y0, z, shaded };
}

import { nearest } from "./grid.js?v=20261229g";
import { commonLines, polygonsByLines, settle, sidesOf } from "./roof-lines.js?v=20261231f";

/** Lo que pesa un punto del borde que no se ve bien. No es cero: donde todo el borde está tapado, lo medido es lo mejor que hay. */
const HIDDEN = 0.03;

const around = (r) => Math.max(1, Math.round(r));

/** Sumas acumuladas: después, la suma de cualquier rectángulo sale de cuatro lecturas. */
function table(value, w, h) {
  const out = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y += 1) {
    let row = 0;
    for (let x = 0; x < w; x += 1) {
      row += value(y * w + x, x, y);
      out[(y + 1) * (w + 1) + x + 1] = out[y * (w + 1) + x + 1] + row;
    }
  }
  return out;
}

/** El plano que mejor pasa por lo que rodea cada celda: pendiente en x, en y, altura en la celda y cuánto se aparta (m). */
function localPlanes({ w, h, cell, z }, reach) {
  const r = around(reach / cell);
  let base = 0;
  let n = 0;
  for (const v of z) if (Number.isFinite(v)) (base += v), (n += 1);
  base /= n || 1;
  const ok = (i) => Number.isFinite(z[i]);
  const val = (i) => (ok(i) ? z[i] - base : 0);
  const T = {
    n: table((i) => (ok(i) ? 1 : 0), w, h),
    z: table(val, w, h),
    x: table((i, x) => val(i) * x, w, h),
    y: table((i, x, y) => val(i) * y, w, h),
    q: table((i) => val(i) ** 2, w, h),
  };
  const [gx, gy, level, rms] = [0, 1, 2, 3].map(() => new Float32Array(w * h).fill(NaN));
  const side = 2 * r + 1;
  const count = side * side;
  const spread = (count * (side * side - 1)) / 12;
  for (let y = r; y < h - r; y += 1) {
    for (let x = r; x < w - r; x += 1) {
      const [a, b, c, d] = [(y - r) * (w + 1) + x - r, (y - r) * (w + 1) + x + r + 1, (y + r + 1) * (w + 1) + x - r, (y + r + 1) * (w + 1) + x + r + 1];
      const sum = (t) => t[d] - t[b] - t[c] + t[a];
      if (sum(T.n) < count) continue;
      const i = y * w + x;
      const s = sum(T.z);
      const sx = (sum(T.x) - x * s) / spread;
      const sy = (sum(T.y) - y * s) / spread;
      gx[i] = sx;
      gy[i] = sy;
      level[i] = s / count + base;
      rms[i] = Math.sqrt(Math.max(0, sum(T.q) / count - (s / count) ** 2 - ((sx * sx + sy * sy) * spread) / count));
    }
  }
  return { gx, gy, level, rms, r };
}

/** Manchas de celdas pegadas. `joins(a, b)` dice si dos celdas vecinas son de la misma. */
function blobs(on, w, h, joins = () => true) {
  const label = new Int32Array(w * h);
  const cells = [];
  for (let s = 0; s < on.length; s += 1) {
    if (!on[s] || label[s]) continue;
    const id = cells.length + 1;
    const mine = [s];
    label[s] = id;
    for (let k = 0; k < mine.length; k += 1) {
      const i = mine[k];
      const x = i % w;
      for (const j of [x ? i - 1 : -1, x + 1 < w ? i + 1 : -1, i - w, i + w]) {
        if (j < 0 || j >= on.length || !on[j] || label[j] || !joins(i, j)) continue;
        label[j] = id;
        mine.push(j);
      }
    }
    cells.push(mine);
  }
  return { label, cells };
}

/** La altura del suelo cerca de cada punto: lo bajo de los cuadros de 1 m que hay hasta 5 m a la redonda. */
function groundUnder({ w, h, cell, z }) {
  const k = Math.max(1, Math.round(1 / cell));
  const [W, H] = [Math.ceil(w / k), Math.ceil(h / k)];
  const lists = Array.from({ length: W * H }, () => []);
  for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) if (Number.isFinite(z[y * w + x])) lists[Math.floor(y / k) * W + Math.floor(x / k)].push(z[y * w + x]);
  const low = lists.map((l) => (l.length > 20 ? l.sort((a, b) => a - b)[Math.floor(l.length * 0.1)] : Infinity));
  const near = low.map((_, i) => {
    const [x, y] = [i % W, Math.floor(i / W)];
    const seen = [];
    for (let v = Math.max(0, y - 5); v <= Math.min(H - 1, y + 5); v += 1) for (let u = Math.max(0, x - 5); u <= Math.min(W - 1, x + 5); u += 1) if (low[v * W + u] < Infinity) seen.push(low[v * W + u]);
    seen.sort((a, b) => a - b);
    return seen.length ? seen[Math.floor(seen.length * 0.08)] : Infinity;
  });
  return (i) => near[Math.floor(Math.floor(i / w) / k) * W + Math.floor((i % w) / k)];
}

/** El plano de un grupo de celdas, sin dejarse llevar por las que se apartan: z = a·x + b·y + c, en metros. */
function planeOf(cells, { w, cell, x0, y0, z }) {
  const skip = Math.ceil(cells.length / 40000);
  let use = cells.filter((i, k) => k % skip === 0 && Number.isFinite(z[i]));
  let plane = null;
  for (let turn = 0; turn < 4; turn += 1) {
    const [mx, my, mz] = use.reduce((s, i) => [s[0] + (i % w), s[1] + Math.floor(i / w), s[2] + z[i]], [0, 0, 0]).map((v) => v / use.length);
    let [xx, xy, yy, xz, yz] = [0, 0, 0, 0, 0];
    for (const i of use) {
      const [x, y, v] = [((i % w) - mx) * cell, (Math.floor(i / w) - my) * cell, z[i] - mz];
      (xx += x * x), (xy += x * y), (yy += y * y), (xz += x * v), (yz += y * v);
    }
    const det = xx * yy - xy * xy || 1e-9;
    const [a, b] = [(xz * yy - yz * xy) / det, (yz * xx - xz * xy) / det];
    plane = { a, b, c: mz - a * (x0 + (mx + 0.5) * cell) - b * (y0 + (my + 0.5) * cell) };
    const off = use.map((i) => Math.abs(z[i] - heightOn(plane, x0 + ((i % w) + 0.5) * cell, y0 + (Math.floor(i / w) + 0.5) * cell)));
    const limit = Math.max(0.02, 2.5 * off.slice().sort((p, q) => p - q)[off.length >> 1]);
    plane.rms = Math.sqrt(off.reduce((s, v) => s + (v < limit ? v * v : 0), 0) / off.filter((v) => v < limit).length);
    use = use.filter((_, k) => off[k] < limit);
  }
  return plane;
}
export const heightOn = ({ a, b, c }, x, y) => a * x + b * y + c;

/** Cuánto le falta a cada celda para llegar a las marcadas, en celdas, y cuál es la más cercana. Hasta `most` celdas. */
function spreadFrom(on, w, h, most, may = () => true) {
  const from = new Int32Array(w * h).fill(-1);
  const far = new Uint16Array(w * h).fill(65535);
  let wave = [];
  on.forEach((v, i) => {
    if (v) (from[i] = i), (far[i] = 0), wave.push(i);
  });
  for (let d = 1; d <= most && wave.length; d += 1) {
    const next = [];
    for (const i of wave) {
      const x = i % w;
      for (const j of [x ? i - 1 : -1, x + 1 < w ? i + 1 : -1, i - w, i + w]) {
        if (j < 0 || j >= on.length || far[j] !== 65535 || !may(j, from[i], d)) continue;
        far[j] = d;
        from[j] = from[i];
        next.push(j);
      }
    }
    wave = next;
  }
  return { from, far };
}

/** Quita de una mancha lo que no llega a `r` celdas de ancho, y rellena las rendijas iguales. */
function tidy(on, w, h, r) {
  // Lo que vale `value` avanza una celda a cada lado, `d` veces.
  const push = (m, value, d) => {
    let now = Uint8Array.from(m);
    for (let k = 0; k < d; k += 1) {
      const next = now.slice();
      for (let y = 0, i = 0; y < h; y += 1) for (let x = 0; x < w; x += 1, i += 1) {
        if (now[i] !== value) continue;
        if (x) next[i - 1] = value;
        if (x + 1 < w) next[i + 1] = value;
        if (y) next[i - w] = value;
        if (y + 1 < h) next[i + w] = value;
      }
      now = next;
    }
    return now;
  };
  return push(push(push(on, 0, r), 1, 2 * r), 0, r);
}

/** Las vueltas que rodean una mancha, por las orillas de sus celdas, en celdas. La de afuera va al revés del reloj y los huecos al contrario. */
export function rings(inside, w, h) {
  const at = (x, y) => (x >= 0 && y >= 0 && x < w && y < h && inside[y * w + x] ? 1 : 0);
  const next = new Map();
  const add = (x, y, d) => {
    const key = y * (w + 1) + x;
    if (!next.has(key)) next.set(key, []);
    next.get(key).push(d);
  };
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      if (!inside[y * w + x]) continue;
      if (!at(x, y - 1)) add(x, y, 0);
      if (!at(x + 1, y)) add(x + 1, y, 1);
      if (!at(x, y + 1)) add(x + 1, y + 1, 2);
      if (!at(x - 1, y)) add(x, y + 1, 3);
    }
  }
  const out = [];
  const step = [1, w + 1, -1, -(w + 1)];
  for (const [start] of next) {
    while (next.get(start)?.length) {
      const ring = [];
      let key = start;
      let last = next.get(start)[0];
      do {
        const ways = next.get(key);
        // En una esquina que tocan dos celdas en diagonal, se dobla hacia afuera: así no se juntan dos manchas.
        const turn = ways.length > 1 ? ways.reduce((b, d) => ((d - last + 5) % 4 > (b - last + 5) % 4 ? d : b)) : ways[0];
        ways.splice(ways.indexOf(turn), 1);
        ring.push([key % (w + 1), Math.floor(key / (w + 1))]);
        last = turn;
        key += step[turn];
      } while (key !== start);
      out.push(ring);
    }
  }
  return out;
}

/** El pedazo del mapa donde están estas celdas, con un margen: { x, y, w, h, mask }. */
function cropTo(cells, w, h, pad) {
  let [a, b, c, d] = [w, 0, h, 0];
  for (const i of cells) {
    const [x, y] = [i % w, Math.floor(i / w)];
    if (x < a) a = x;
    if (x > b) b = x;
    if (y < c) c = y;
    if (y > d) d = y;
  }
  const [x, y] = [a - pad, c - pad];
  const [W, H] = [b - a + 1 + 2 * pad, d - c + 1 + 2 * pad];
  const mask = new Uint8Array(W * H);
  for (const i of cells) mask[(Math.floor(i / w) - y) * W + (i % w) - x] = 1;
  return { x, y, w: W, h: H, mask, up: (i) => (Math.floor(i / W) + y) * w + (i % W) + x };
}

export const areaOf = (ring) => ring.reduce((s, [x, y], i) => s + x * ring[(i + 1) % ring.length][1] - ring[(i + 1) % ring.length][0] * y, 0) / 2;

/** La recta que mejor pasa por los puntos (con peso): centro, dirección y suma de errores al cuadrado. */
function lineOf(s) {
  const [n, x, y, xx, xy, yy] = s;
  if (!(n > 0)) return { center: [0, 0], angle: 0, error: 0 };
  const [mx, my] = [x / n, y / n];
  const [a, b, c] = [xx / n - mx * mx, xy / n - mx * my, yy / n - my * my];
  const angle = Math.atan2(2 * b, a - c) / 2;
  return { center: [mx, my], angle, error: Math.max(0, n * ((a + c) / 2 - Math.hypot((a - c) / 2, b))) };
}

const turnTo = (a, b) => ((((a - b) % Math.PI) + Math.PI * 1.5) % Math.PI) - Math.PI / 2;

/**
 * Una vuelta de puntos medidos, hecha polígono de lados rectos. Escoge las esquinas que mejor explican todos los puntos con los menos
 * lados posibles (programación dinámica), y los lados casi a escuadra con el edificio se ponen a escuadra solo si no se apartan de lo medido.
 * `weight[i]` es bajo donde el borde está tapado. Devuelve [{ a, b, seen, error }], lado por lado.
 */
export function straighten(ring, { weight = null, spacing = 0.05, noise = 0.02, price = 24, square = true, axis = null } = {}) {
  // Puntos a la misma distancia uno del otro.
  const raw = [];
  let left = 0;
  ring.forEach((p, i) => {
    const q = ring[(i + 1) % ring.length];
    const d = Math.hypot(q[0] - p[0], q[1] - p[1]);
    for (; left < d; left += spacing) raw.push([p[0] + ((q[0] - p[0]) * left) / d, p[1] + ((q[1] - p[1]) * left) / d, weight ? weight[i] : 1]);
    left -= d;
  });
  if (raw.length < 8) return [];
  // Se empieza en el punto más lejano del centro: ahí siempre hay una esquina.
  const mid = raw.reduce((s, p) => [s[0] + p[0] / raw.length, s[1] + p[1] / raw.length], [0, 0]);
  const first = raw.reduce((b, p, i) => (Math.hypot(p[0] - mid[0], p[1] - mid[1]) > Math.hypot(raw[b][0] - mid[0], raw[b][1] - mid[1]) ? i : b), 0);
  const P = [...raw.slice(first), ...raw.slice(0, first + 1)].map(([x, y, k]) => [x - mid[0], y - mid[1], k]);
  const N = P.length;
  const S = Array.from({ length: 6 }, () => new Float64Array(N + 1));
  P.forEach(([x, y, k], i) => [k, k * x, k * y, k * x * x, k * x * y, k * y * y].forEach((v, c) => (S[c][i + 1] = S[c][i] + v)));
  const between = (i, j) => S.map((c) => c[j] - c[i]);
  // Los puntos vecinos se equivocan juntos: cada 15 cm vale por una medida.
  const scale = spacing / 0.15 / (noise * noise);
  const cost = new Float64Array(N).fill(Infinity);
  const back = new Int32Array(N).fill(-1);
  cost[0] = 0;
  for (let j = 1; j < N; j += 1) {
    for (let i = 0; i < j; i += 1) {
      const least = cost[i] + price;
      if (least >= cost[j]) continue;
      const n = S[0][j + 1] - S[0][i];
      let error = 0;
      if (n > 0) {
        const [x, y] = [S[1][j + 1] - S[1][i], S[2][j + 1] - S[2][i]];
        const a = S[3][j + 1] - S[3][i] - (x * x) / n;
        const b = S[4][j + 1] - S[4][i] - (x * y) / n;
        const c = S[5][j + 1] - S[5][i] - (y * y) / n;
        error = Math.max(0, (a + c) / 2 - Math.sqrt(((a - c) / 2) ** 2 + b * b));
      }
      if (least + error * scale < cost[j]) (cost[j] = least + error * scale), (back[j] = i);
    }
  }
  const cuts = [N - 1];
  while (cuts[0] > 0) cuts.unshift(back[cuts[0]]);
  let sides = cuts.slice(1).map((j, k) => ({ from: cuts[k], to: j }));
  const margin = (s) => Math.min(Math.round(0.1 / spacing), Math.floor((s.to - s.from) / 4));
  const fit = (s) => {
    const m = margin(s);
    const sums = between(s.from + m, s.to + 1 - m);
    return { ...s, n: sums[0], sums, ...lineOf(sums[0] >= 3 ? sums : between(s.from, s.to + 1).map((v, c) => (sums[0] >= 3 ? v : S[c][s.to + 1] - S[c][s.from]))), length: Math.hypot(P[s.to][0] - P[s.from][0], P[s.to][1] - P[s.from][1]) };
  };
  sides = sides.map(fit).map((s) => (s.n >= 3 ? s : { ...s, center: [(P[s.from][0] + P[s.to][0]) / 2, (P[s.from][1] + P[s.to][1]) / 2], angle: Math.atan2(P[s.to][1] - P[s.from][1], P[s.to][0] - P[s.from][0]) }));
  // El rumbo del edificio: el que comparten los lados más largos, contando a escuadra.
  const quarter = (a, b) => turnTo(2 * a, 2 * b) / 2;
  const main = axis ?? sides.reduce((best, s) => {
    const vote = sides.reduce((v, t) => v + (Math.abs(quarter(t.angle, s.angle)) < 0.035 ? t.length : 0), 0);
    return vote > best[0] ? [vote, s] : best;
  }, [0, sides[0]])[1].angle;
  if (square) {
    const like = sides.filter((s) => Math.abs(quarter(s.angle, main)) < 0.035);
    const mean = axis ?? main + like.reduce((v, s) => v + quarter(s.angle, main) * s.length, 0) / (like.reduce((v, s) => v + s.length, 0) || 1);
    for (const s of sides) {
      const off = quarter(s.angle, mean);
      if (Math.abs(off) < 0.26 && (Math.abs(off) * s.length) / 2 < 0.015 + 0.04 / Math.max(1, s.length)) s.angle -= off;
    }
  }
  // Dos lados seguidos que quedaron paralelos: o son el mismo, o entre los dos hay un escalón.
  const corners = [];
  sides.forEach((s, k) => {
    const p = sides[(k + sides.length - 1) % sides.length];
    const [dx, dy, ex, ey] = [Math.cos(p.angle), Math.sin(p.angle), Math.cos(s.angle), Math.sin(s.angle)];
    const det = dx * ey - dy * ex;
    const at = P[s.from];
    const near = (l) => {
      const t = (at[0] - l.center[0]) * Math.cos(l.angle) + (at[1] - l.center[1]) * Math.sin(l.angle);
      return [l.center[0] + t * Math.cos(l.angle), l.center[1] + t * Math.sin(l.angle)];
    };
    if (Math.abs(det) > 0.17) {
      const t = ((s.center[0] - p.center[0]) * ey - (s.center[1] - p.center[1]) * ex) / det;
      const q = [p.center[0] + t * dx, p.center[1] + t * dy];
      if (Math.hypot(q[0] - at[0], q[1] - at[1]) < 0.6) return corners.push([q]);
    }
    const [a, b] = [near(p), near(s)];
    corners.push(Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.03 ? [[(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]] : [a, b]);
  });
  const out = [];
  sides.forEach((s, k) => {
    const a = corners[k].at(-1);
    const c = corners[(k + 1) % corners.length];
    const span = s.to + 1 - s.from;
    out.push({ a, b: c[0], seen: between(s.from, s.to + 1)[0] / span, error: Math.sqrt(s.error / Math.max(1, s.n)) });
    if (c.length > 1) out.push({ a: c[0], b: c[1], seen: 0, error: 0 });
  });
  const back2 = ([x, y]) => [x + mid[0], y + mid[1]];
  return out.filter((s) => Math.hypot(s.a[0] - s.b[0], s.a[1] - s.b[1]) > 1e-4).map((s) => ({ ...s, a: back2(s.a), b: back2(s.b) }));
}

/**
 * Los contornos de los techos: { areas, buildings }.
 * `areas`: cada superficie plana, con `outline` (su borde: el pie del pretil o la orilla), `holes` (lo que tiene encima), `plane`, `height`,
 * `slope` en grados, `lip` (lo que sube el pretil, en metros) y `size` en m². `buildings`: cada edificio, con su borde exterior (`outline`,
 * con la altura de cada esquina en `up`), `size` y las áreas que son suyas.
 *
 * `ours(x, y)` (opcional) dice de quién es cada punto: 1 = un techo escogido, -1 = un techo de otro, 0 = no se sabe. Salen solo los
 * edificios que tienen algo escogido, sin pasarse a los techos de otros.
 * Primero con `draft`, que solo da `under`: la altura hasta la que hay que mirar para no ver las copas, o null si no hay techo. Con ella
 * se hace otro mapa (heightGrid) y se sacan los contornos. Con `inner: false` sale solo el borde de los edificios, en menos tiempo.
 */
export function roofOutlines(grid, { steep = 12, least = 2.5, over = 1.8, lip = 0.03, parapet = 1.3, fall = 0.45, ours = null, draft = false, inner = true } = {}) {
  const { w, h, cell, x0, y0, z } = grid;
  const P = localPlanes(grid, 0.08);
  const slope = Math.tan((steep * Math.PI) / 180) * cell;
  const flat = Uint8Array.from(z, (_, i) => (P.rms[i] < 0.012 && Math.hypot(P.gx[i], P.gy[i]) < slope ? 1 : 0));
  const ground = groundUnder(grid);
  const owner = new Int8Array(w * h);
  if (ours) for (let i = 0; i < owner.length; i += 1) owner[i] = ours(x0 + ((i % w) + 0.5) * cell, y0 + (Math.floor(i / w) + 0.5) * cell);
  const share = (cells, who) => cells.reduce((s, i) => s + (owner[i] === who ? 1 : 0), 0) / cells.length;
  const seeds = blobs(flat, w, h, (i, j) => Math.abs(P.level[i] - P.level[j]) < 0.012);
  const label = new Int32Array(w * h);
  let areas = [];
  for (const mine of seeds.cells) {
    if (mine.length * cell * cell < least * 0.6) continue;
    const mids = mine.filter((_, k) => k % 7 === 0).sort((a, b) => z[a] - z[b]);
    const middle = mids[mids.length >> 1];
    if (share(mine, -1) > 0.5) continue;
    const chosen = !ours || share(mine, 1) > 0.5;
    // En el medio de un techo ancho no se ve suelo cerca: cuenta la parte que más alta queda.
    const rise = mids.map((i) => z[i] - ground(i)).sort((a, b) => a - b);
    if (!(ours && chosen) && !(rise[Math.floor(rise.length * 0.8)] >= over)) continue;
    const id = areas.length + 1;
    for (const i of mine) label[i] = id;
    areas.push({ id, height: z[middle], chosen });
  }
  // La orilla: el plano local de adentro se alarga hasta donde la altura deja de seguirlo (pie del pretil, caída o equipo).
  const reach = P.r + around(0.12 / cell);
  const grown = spreadFrom(label.map((v) => (v ? 1 : 0)), w, h, reach, (j, i) => {
    if (!Number.isFinite(z[j])) return false;
    const [dx, dy] = [(j % w) - (i % w), Math.floor(j / w) - Math.floor(i / w)];
    return Math.abs(z[j] - (P.level[i] + P.gx[i] * dx + P.gy[i] * dy)) < lip;
  });
  grown.from.forEach((i, j) => {
    if (i >= 0) label[j] = label[i];
  });
  const world = (ring) => ring.map(([x, y]) => [x0 + x * cell, y0 + y * cell]);
  const hidden = Uint8Array.from(z, (v, i) => (Number.isFinite(v) && !grid.shaded?.[i] ? 0 : 1));
  const members = areas.map(() => []);
  label.forEach((v, i) => {
    if (v) members[v - 1].push(i);
  });
  areas = areas.map((area, k) => {
    const box = cropTo(members[k], w, h, around(1.1 / cell));
    const parts = blobs(tidy(box.mask, box.w, box.h, around(0.05 / cell)), box.w, box.h).cells.sort((a, b) => b.length - a.length);
    if (!parts.length || parts[0].length * cell * cell < least) return null;
    // Lo que no llega a 50 cm de ancho es el tope de un pretil o una cornisa, no un área.
    const wide = spreadFrom(Uint8Array.from(box.mask, (v) => 1 - v), box.w, box.h, around(0.25 / cell)).far;
    if (parts[0].filter((i) => wide[i] === 65535).length * cell * cell < 0.3) return null;
    const mask = new Uint8Array(box.w * box.h);
    for (const i of parts[0]) mask[i] = 1;
    const cells = parts[0].map(box.up);
    const plane = planeOf(cells, grid);
    if (inner && !draft) withoutLeaning(mask, box, plane, grid);
    const loops = rings(mask, box.w, box.h).map((r) => ({ r: r.map(([x, y]) => [x + box.x, y + box.y]), size: areaOf(r) * cell * cell }));
    const outer = loops.reduce((a, b) => (b.size > a.size ? b : a));
    return { ...area, plane, cells, mask, box, outer: outer.r, inner: loops.filter((l) => l !== outer && -l.size > 0.04) };
  }).filter(Boolean);
  // Pesan poco los puntos del borde que quedan debajo de una copa o donde no hay modelo.
  const near = around(0.1 / cell);
  const weigh = (ring, level) => ring.map(([x, y]) => {
    for (let v = Math.max(0, y - near); v < Math.min(h, y + near); v += 1) {
      for (let u = Math.max(0, x - near); u < Math.min(w, x + near); u += 1) {
        const i = v * w + u;
        if (hidden[i] || z[i] > level + parapet + 0.2) return HIDDEN;
      }
    }
    return 1;
  });
  if (draft) return { under: areas.length ? below(grid, areas, outerMask(grid, areas, { parapet, fall, owner }).solid, parapet) : null };
  const own = new Int32Array(w * h);
  for (const a of areas) for (const i of a.cells) own[i] = a.id;
  for (const area of areas) {
    if (!inner) {
      area.outline = world(area.outer);
      continue;
    }
    const { lip: up, clear: beside } = rises(area, grid);
    area.lip = up;
    const weight = weigh(area.outer, area.height).map((v, i) => (beside[i] ? v : HIDDEN));
    area.sides = innerEdge(area, grid, { weight, world, hidden, own }) ?? straighten(world(area.outer), { weight });
    delete area.mask;
    delete area.box;
    area.outline = area.sides.map((s) => s.a);
    area.size = Math.abs(areaOf(area.outline));
    area.slope = (Math.atan(Math.hypot(area.plane.a, area.plane.b)) * 180) / Math.PI;
    area.holes = area.inner.map(({ r }) => {
      const sides = straighten(world(r), { price: 9 });
      return { outline: sides.map((s) => s.a), size: Math.abs(areaOf(sides.map((s) => s.a))) };
    }).filter((q) => q.outline.length > 2);
    delete area.inner;
  }
  areas = areas.filter((a) => a.outline.length > 2);
  const outer = outerEdges(grid, areas, { parapet, fall, world, weigh, owner, smooth: flat });
  const buildings = outer.buildings.filter((b) => areas.some((a) => a.chosen && b.areas.includes(a.id)));
  const kept = new Set(buildings.flatMap((b) => b.areas));
  // El mapa de trabajo no sale: solo las medidas.
  areas = areas.filter((a) => kept.has(a.id)).map(({ cells, outer, chosen, ...a }) => a);
  return { areas: inner ? areas : [], buildings };
}

/** Hasta qué altura mirar cerca de los techos para no ver las copas que los tapan. Lo que está rodeado de techo (un tanque) se queda. */
function below({ w, h, cell }, areas, solid, parapet) {
  const on = new Uint8Array(w * h);
  const out = new Float32Array(w * h).fill(Infinity);
  const level = new Float32Array(w * h);
  for (const a of areas) for (const i of a.cells) (on[i] = 1), (level[i] = a.height);
  spreadFrom(on, w, h, around(2 / cell)).from.forEach((f, i) => {
    if (f >= 0 && !solid[i]) out[i] = level[f] + parapet;
  });
  return out;
}

/**
 * Lo recostado del borde (una escalera, una consola, una persona, un cable por el piso) le hace muescas al área que no son del techo.
 * Se rellenan las de menos de 1 m de ancho si no tienen la altura de lo que hay detrás, que es el pretil. Cambia `mask`.
 */
function withoutLeaning(mask, box, plane, { w: across, h: along, cell, x0, y0, z }) {
  const { w, h } = box;
  // En línea recta, para que dé lo mismo hacia dónde mire la casa.
  const far = (on, r) => {
    const from = nearest(on, w, h);
    return Uint8Array.from(from, (f, i) => (f < 0 || Math.hypot((i % w) - (f % w), Math.floor(i / w) - Math.floor(f / w)) > r ? 1 : 0));
  };
  const back = far(far(mask, 0.5 / cell), 0.5 / cell);
  const notch = Uint8Array.from(mask, (v, i) => (!v && back[i] ? 1 : 0));
  const rise = (i) => {
    const [x, y] = [(i % w) + box.x, Math.floor(i / w) + box.y];
    if (x < 0 || y < 0 || x >= across || y >= along) return NaN;
    return z[box.up(i)] - heightOn(plane, x0 + (x + 0.5) * cell, y0 + (y + 0.5) * cell);
  };
  const odd = new Uint8Array(w * h);
  const { label, cells } = blobs(notch, w, h);
  // La altura del pretil: la de lo que hay hasta 35 cm detrás de la muesca. Lo recostado también asoma ahí, así que cuenta lo más bajo.
  const behind = cells.map(() => []);
  spreadFrom(notch, w, h, around(0.35 / cell), (j) => !mask[j]).from.forEach((f, j) => {
    if (f >= 0 && !notch[j] && rise(j) > 0.02) behind[label[f] - 1].push(rise(j));
  });
  cells.forEach((mine, k) => {
    // Lo que está rodeado de techo no es una muesca: es un equipo.
    if (!mine.some((i) => [i - 1, i + 1, i - w, i + w].some((j) => !mask[j] && !notch[j]))) return;
    const known = behind[k].sort((a, b) => a - b);
    const usual = known.length ? known[Math.floor(known.length * 0.3)] : 0;
    for (const i of mine) {
      const v = rise(i);
      if (v > usual + 0.12 || (Math.abs(v) < 0.06 && usual > 0.09)) odd[i] = 1;
    }
  });
  spreadFrom(odd, w, h, around(0.12 / cell), (j) => notch[j] === 1).far.forEach((d, i) => {
    if (d !== 65535) mask[i] = 1;
  });
}

/**
 * Qué puntos del borde de un área sirven para medirlo. Al otro lado del borde el pretil sube siempre más o menos lo mismo, o el techo cae:
 * donde sube más que eso hay algo recostado (una consola, una escalera, una persona) que tapa el borde de verdad.
 */
function rises({ outer, plane }, { w, h, cell, x0, y0, z }) {
  const out = around(0.12 / cell);
  const n = outer.length;
  const step = around(0.06 / cell);
  const rise = outer.map(([x, y], i) => {
    const [a, b] = [outer[(i + n - step) % n], outer[(i + step) % n]];
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
    const d = Math.hypot(dx, dy);
    if (!d) return NaN;
    // La vuelta va al revés del reloj: afuera queda a la derecha.
    const [nx, ny] = [dy / d, -dx / d];
    const look = (r) => {
      const [u, v] = [Math.floor(x + nx * r), Math.floor(y + ny * r)];
      return u >= 0 && v >= 0 && u < w && v < h ? z[v * w + u] : NaN;
    };
    return Math.max(look(-out / 2), look(out / 2), look(out), look(out * 1.5)) - heightOn(plane, x0 + x * cell, y0 + y * cell);
  });
  // Lo normal de cada tramo es lo que se repite en los 3 m de alrededor: así cuenta igual un pretil que la pared de un techo más alto.
  const half = around(1.5 / cell);
  const every = around(0.06 / cell);
  const usual = new Map();
  const free = rise.map((v, i) => {
    const k = Math.floor(i / every);
    if (!usual.has(k)) {
      const near = [];
      for (let d = -half; d <= half; d += every) {
        const q = rise[(((i + d) % n) + n) % n];
        if (Number.isFinite(q)) near.push(q);
      }
      near.sort((a, b) => a - b);
      usual.set(k, near.length ? near[near.length >> 1] : 0);
    }
    return !(v > Math.max(0, usual.get(k)) + 0.12);
  });
  // También se desconfía de los 20 cm de cada lado: ahí el borde ya va subiendo hacia lo recostado.
  const beside = around(0.2 / cell);
  const clear = free.slice();
  free.forEach((v, i) => {
    if (!v) for (let d = -beside; d <= beside; d += 1) clear[(((i + d) % n) + n) % n] = false;
  });
  // El pretil: lo que más se repite, sin contar los tramos donde no hay (la orilla) ni las paredes de un techo más alto.
  const lips = [...usual.values()].filter((v) => v > 0.04 && v < 1.3).sort((a, b) => a - b);
  return { clear, lip: lips.length > usual.size * 0.25 ? lips[Math.floor(lips.length * 0.4)] : 0 };
}

/**
 * Marcos y aleros a la altura del techo pero separados de él por una ranura: son del edificio. Se reconocen porque toda la pieza está a la
 * misma altura; las hojas de un árbol no. Los añade a `all`, con la ranura.
 */
function addFrames({ w, h, cell, z }, all, level, { parapet, fall, owner }) {
  const { from, far } = spreadFrom(all, w, h, around(0.7 / cell));
  // La altura del techo más cercano al borde: el nivel solo se sabe dentro de las áreas.
  const base = spreadFrom(Uint8Array.from(level, (v) => (Number.isFinite(v) ? 1 : 0)), w, h, around(1.6 / cell)).from;
  const maybe = Uint8Array.from(z, (v, i) => (!all[i] && owner[i] !== -1 && from[i] >= 0 && base[i] >= 0 && v > level[base[i]] - fall && v < level[base[i]] + parapet ? 1 : 0));
  const added = [];
  for (const mine of blobs(maybe, w, h).cells) {
    if (mine.length * cell * cell < 0.05) continue;
    const up = mine.map((i) => z[i]).sort((a, b) => a - b);
    if (up[Math.floor(up.length * 0.9)] - up[Math.floor(up.length * 0.15)] > 0.12) continue;
    added.push(...mine);
  }
  if (!added.length) return;
  const mark = new Uint8Array(w * h);
  for (const i of added) mark[i] = 1;
  // La ranura: lo que queda a menos de 45 cm entre la pieza y el edificio, con uno a cada lado.
  const gap = around(0.45 / cell);
  const piece = spreadFrom(mark, w, h, gap);
  const between = (i) => {
    const [a, b] = [from[i], piece.from[i]];
    const [x, y] = [i % w, Math.floor(i / w)];
    return ((a % w) - x) * ((b % w) - x) + (Math.floor(a / w) - y) * (Math.floor(b / w) - y) < 0;
  };
  for (let i = 0; i < all.length; i += 1) if (mark[i] || (!all[i] && far[i] + piece.far[i] <= gap + 1 && between(i))) mark[i] = 2;
  for (let i = 0; i < all.length; i += 1) if (mark[i]) all[i] = 1;
}

function fromSide([x, y], [ax, ay], [bx, by]) {
  const [dx, dy] = [bx - ax, by - ay];
  const t = Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(x - ax - t * dx, y - ay - t * dy);
}

/** Las áreas del edificio: las escogidas y las que tocan a una de ellas casi a su misma altura (una marquesina, un descanso). */
function ownAreas(areas, { w, h, cell, z }) {
  const taken = new Set(areas.filter((a) => a.chosen).map((a) => a.id));
  if (taken.size === areas.length) return areas;
  const id = new Int32Array(w * h);
  for (const a of areas) for (const i of a.cells) id[i] = a.id;
  const steps = new Map();
  const { from } = spreadFrom(id, w, h, around(0.45 / cell));
  for (let i = 0; i < from.length; i += 1) {
    for (const j of [(i + 1) % w ? i + 1 : -1, i + w < from.length ? i + w : -1]) {
      if (j < 0 || from[i] < 0 || from[j] < 0) continue;
      const [a, b] = [id[from[i]], id[from[j]]];
      if (a === b) continue;
      const key = Math.min(a, b) + "-" + Math.max(a, b);
      if (!steps.has(key)) steps.set(key, []);
      steps.get(key).push(Math.abs(z[from[i]] - z[from[j]]));
    }
  }
  const pairs = [...steps].filter(([, v]) => v.length * cell > 0.5 && v.sort((a, b) => a - b)[v.length >> 1] < 0.6).map(([k]) => k.split("-").map(Number));
  for (let more = true; more; ) {
    more = false;
    for (const [a, b] of pairs) if (taken.has(a) !== taken.has(b)) taken.add(a).add(b), (more = true);
  }
  return areas.filter((a) => taken.has(a.id));
}

/**
 * Los lados de una mancha hechos con las rectas que se ven (roof-lines.js). `want`: cuánto quiere cada celda de `box` quedar adentro;
 * `drawn`: los lados de donde salen las rectas; `reach`: hasta dónde se corre un lado para llegar a la orilla que se ve, en metros.
 */
function trace(want, box, { cell, x0, y0 }, drawn, { reach = 0.3, ...options } = {}) {
  // Donde se ve la orilla: el borde pasa por ahí sin costo.
  const out = spreadFrom(Uint8Array.from(want, (v) => (v < -0.2 ? 1 : 0)), box.w, box.h, 3).far;
  const edge = spreadFrom(Uint8Array.from(want, (v, i) => (v > 0.3 && out[i] !== 65535 ? 1 : 0)), box.w, box.h, 2).far.map((v) => (v !== 65535 ? 1 : 0));
  const field = { w: box.w, h: box.h, cell, x0: x0 + box.x * cell, y0: y0 + box.y * cell, want, edge };
  const found = polygonsByLines(field, commonLines(drawn.filter((s) => s.seen > 0.5)).lines, options);
  if (!found.inside) return null;
  const loop = rings(found.inside, box.w, box.h).reduce((a, b) => (areaOf(b) > areaOf(a) ? b : a), []);
  if (!loop.length) return null;
  // Dónde está la orilla frente a un punto del borde: el paso de adentro a afuera más cercano.
  const state = ([x, y]) => {
    const [u, v] = [Math.floor((x - field.x0) / cell), Math.floor((y - field.y0) / cell)];
    return u < 0 || v < 0 || u >= box.w || v >= box.h ? 0 : want[v * box.w + u];
  };
  const drop = ([x, y], [nx, ny]) => {
    let best = null;
    for (let d = -reach; d <= reach; d += cell / 2) {
      if (best !== null && Math.abs(d) >= Math.abs(best)) continue;
      if (state([x + nx * (d - cell), y + ny * (d - cell)]) > 0.3 && state([x + nx * (d + cell), y + ny * (d + cell)]) < -0.2) best = d;
    }
    return best;
  };
  const sides = settle(sidesOf(loop, field, found.use), drop);
  return sides.length > 2 ? sides : null;
}

/** El borde interior de un área: el pie del pretil o la orilla. Lo recostado y las hojas no dicen dónde está: ahí sigue la recta. */
function innerEdge(area, grid, { weight, world, hidden, own }) {
  const { w, h, cell, x0, y0, z } = grid;
  const { box, mask, plane, outer } = area;
  // Cada celda de afuera se fía del punto del borde que tiene más cerca.
  const trust = new Int8Array(box.w * box.h).fill(-1);
  outer.forEach(([x, y], i) => {
    for (const [dx, dy] of [[0, 0], [-1, 0], [0, -1], [-1, -1]]) {
      const [u, v] = [x + dx - box.x, y + dy - box.y];
      if (u >= 0 && v >= 0 && u < box.w && v < box.h) trust[v * box.w + u] = Math.max(trust[v * box.w + u], weight[i] === 1 ? 1 : 0);
    }
  });
  const { from } = spreadFrom(trust.map((v) => (v >= 0 ? 1 : 0)), box.w, box.h, around(1.1 / cell));
  // Los huecos rodeados de área son equipos: quedan adentro.
  const holes = new Uint8Array(mask.length);
  blobs(Uint8Array.from(mask, (v) => 1 - v), box.w, box.h).cells.forEach((mine) => {
    if (!mine.some((i) => i % box.w === 0 || i % box.w === box.w - 1 || i < box.w || i >= box.w * (box.h - 1))) for (const i of mine) holes[i] = 1;
  });
  const want = Float32Array.from(mask, (v, i) => {
    const [x, y] = [(i % box.w) + box.x, Math.floor(i / box.w) + box.y];
    const j = y * w + x;
    const inside = x >= 0 && y >= 0 && x < w && y < h;
    if (v) return inside && hidden[j] ? 0.3 : 1;
    if (holes[i]) return 0.5;
    if (!inside || hidden[j]) return 0;
    if (own[j] && own[j] !== area.id) return -1;
    const rise = z[j] - heightOn(plane, x0 + (x + 0.5) * cell, y0 + (y + 0.5) * cell);
    if (rise < -0.1) return -1;
    return from[i] >= 0 && trust[from[i]] === 1 ? -1 : 0;
  });
  const drawn = straighten(world(outer), { weight, price: 10 });
  const sides = trace(want, box, grid, drawn, { reach: 0.2, price: 0.06, skew: 0.2 });
  if (!sides) return null;
  // Si cambia mucho el área, las rectas que se ven no alcanzan para cerrarla.
  const size = areaOf(outer) * cell * cell;
  return Math.abs(areaOf(sides.map((s) => s.a)) - size) < 0.25 * size + 0.5 ? sides : null;
}

/** La mancha del edificio: las áreas planas, sus pretiles y lo que tienen encima, hasta donde la altura cae. */
function outerMask(grid, every, { parapet, fall, owner }) {
  const { w, h, cell, z } = grid;
  const areas = ownAreas(every, grid);
  const on = new Uint8Array(w * h);
  const level = new Float32Array(w * h).fill(NaN);
  for (const a of areas) for (const i of a.cells) (on[i] = 1), (level[i] = z[i]);
  // Del borde del área hacia afuera: el pretil sube, el techo de al lado sigue y la pared cae. Se para en la caída.
  const spread = spreadFrom(on, w, h, around(0.7 / cell), (j, i) => owner[j] !== -1 && Number.isFinite(z[j]) && z[j] > level[i] - fall && z[j] < level[i] + parapet);
  const all = Uint8Array.from(spread.far, (v) => (v !== 65535 ? 1 : 0));
  addFrames({ w, h, cell, z }, all, level, { parapet, fall, owner });
  // Los huecos (tanques, consolas) son del edificio.
  const gaps = new Uint8Array(w * h);
  blobs(all.map((v) => 1 - v), w, h).cells.forEach((mine) => {
    if (mine.some((i) => i % w === 0 || i % w === w - 1 || i < w || i >= w * (h - 1))) return;
    const inside = mine.reduce((s, i) => s + z[i], 0) / mine.length;
    let edge = 0;
    let n = 0;
    for (const i of mine) for (const j of [i - 1, i + 1, i - w, i + w]) if (all[j]) (edge += z[j]), (n += 1);
    if (!(inside < edge / n - 0.6)) for (const i of mine) (all[i] = 1), (gaps[i] = 1);
  });
  return { areas, on, level, spread, gaps, solid: tidy(all, w, h, around(0.04 / cell)) };
}

/** El borde exterior de cada edificio. */
function outerEdges(grid, every, { parapet, fall, world, weigh, owner, smooth }) {
  const { w, h, cell, z, shaded } = grid;
  const { areas, on, level, spread, gaps, solid } = outerMask(grid, every, { parapet, fall, owner });
  const { label, cells } = blobs(solid, w, h);
  // A qué altura está el techo más cercano, para saber qué queda por debajo.
  const beside = spreadFrom(on, w, h, around(1.8 / cell)).from;
  const parapets = around(0.35 / cell);
  const covered = spreadFrom(Uint8Array.from(z, (_, i) => (shaded?.[i] ? 1 : 0)), w, h, around(0.15 / cell)).far;
  // Cuánto quiere cada celda quedar adentro: seguro si es techo, menos lo que solo está a su altura (puede ser una hoja), y nada lo tapado.
  const wish = (i, k) => {
    if (on[i] || gaps[i]) return 1;
    if (owner[i] === -1) return -1;
    // La ranura entre el techo y una pieza suelta: es del edificio solo si la pieza lo es.
    if (label[i] === k && beside[i] >= 0 && z[i] < level[beside[i]] - fall) return 0;
    if (label[i] === k) return covered[i] !== 65535 ? 0.1 : smooth[i] ? 1 : spread.far[i] <= parapets ? 0.7 : 0.35;
    if (label[i]) return -1;
    if (!Number.isFinite(z[i]) || beside[i] < 0) return 0;
    if (z[i] < level[beside[i]] - fall - 0.2) return -1;
    // A la altura del techo pero lejos de lo que seguro es techo: casi siempre son hojas, y no dicen dónde está el borde.
    return z[i] > level[beside[i]] + parapet || covered[i] !== 65535 ? 0 : -0.1;
  };
  const buildings = cells.map((mine, k) => {
    const own = areas.filter((a) => {
      let mineToo = 0;
      for (let q = 0; q < a.cells.length; q += 50) mineToo += label[a.cells[q]] === k + 1 ? 50 : 0;
      return mineToo > a.cells.length / 2;
    });
    if (!own.length) return null;
    const box = cropTo(mine, w, h, around(1.2 / cell));
    const want = new Float32Array(box.w * box.h);
    for (let i = 0; i < want.length; i += 1) {
      const [x, y] = [(i % box.w) + box.x, Math.floor(i / box.w) + box.y];
      if (x >= 0 && y >= 0 && x < w && y < h) want[i] = wish(y * w + x, k + 1);
    }
    // Las rectas salen de los lados que se ven: de todo lo que está a la altura del techo y de lo que seguro es techo o pretil.
    const height = Math.max(...own.map((a) => a.height));
    const drawn = [box.mask, Uint8Array.from(want, (v) => (v > 0.5 ? 1 : 0))].flatMap((mask) => rings(tidy(mask, box.w, box.h, around(0.04 / cell)), box.w, box.h)
      .filter((r) => areaOf(r) * cell * cell > 2)
      .flatMap((r) => {
        const ring = r.map(([x, y]) => [x + box.x, y + box.y]);
        return straighten(world(ring), { weight: weigh(ring, height), price: 10 });
      }));
    // Sin las rectas de todos los lados queda el borde medido: el edificio no puede faltar en el plano.
    const measured = () => {
      const loops = rings(Uint8Array.from(want, (v) => (v > 0.3 ? 1 : 0)), box.w, box.h);
      if (!loops.length) return [];
      const ring = loops.reduce((a, b) => (areaOf(b) > areaOf(a) ? b : a)).map(([x, y]) => [x + box.x, y + box.y]);
      return straighten(world(ring), { weight: weigh(ring, height) });
    };
    const sides = trace(want, box, grid, drawn) ?? measured();
    if (sides.length < 3) return null;
    const outline = sides.map((s) => s.a);
    // A qué altura va cada esquina: la del área que le queda más cerca.
    const up = outline.map(([x, y]) => {
      const { plane } = own.reduce((best, a) => {
        const d = Math.min(...a.outline.map((q, i) => fromSide([x, y], q, a.outline[(i + 1) % a.outline.length])));
        return d < best.d ? { d, plane: a.plane } : best;
      }, { d: Infinity });
      return heightOn(plane, x, y);
    });
    return { sides, outline, up, size: Math.abs(areaOf(outline)), areas: own.map((a) => a.id) };
  }).filter(Boolean);
  return { buildings };
}

/**
 * Los contornos en un DXF (metros): una capa para el borde exterior, otra para las áreas planas y otra para lo que tienen encima, con la
 * medida de cada lado de 30 cm o más al lado de su línea. Con el relieve (roof-relief.js) salen también las curvas de nivel, las orillas
 * de los charcos y los desagües, con los supuestos en su propia capa.
 */
export function outlinesDxf({ areas, buildings }, { contours = null, shores = [], drains = [], pipes = [] } = {}) {
  const out = ["0", "SECTION", "2", "HEADER", "9", "$INSUNITS", "70", "6", "0", "ENDSEC", "0", "SECTION", "2", "ENTITIES"];
  const at = (v) => v.toFixed(4);
  const draw = (layer, color, points, up, names, closed = true) => {
    out.push("0", "POLYLINE", "8", layer, "62", String(color), "66", "1", "70", closed ? "9" : "8", "10", "0", "20", "0", "30", "0");
    points.forEach(([x, y], i) => out.push("0", "VERTEX", "8", layer, "10", at(x), "20", at(y), "30", at(up(x, y, i)), "70", "32"));
    out.push("0", "SEQEND", "8", layer);
    if (!names) return;
    points.forEach(([x, y], i) => {
      const [u, v] = points[(i + 1) % points.length];
      const size = Math.hypot(u - x, v - y);
      if (size < 0.3) return;
      let turn = (Math.atan2(v - y, u - x) * 180) / Math.PI;
      if (turn > 90 || turn <= -90) turn -= 180;
      out.push("0", "TEXT", "8", names, "62", String(color), "10", at((x + u) / 2), "20", at((y + v) / 2), "30", at(up(x, y, i)), "40", "0.15", "1", size.toFixed(2), "50", turn.toFixed(2));
    });
  };
  for (const b of buildings) draw("BORDE_EXTERIOR", 1, b.outline, (x, y, i) => b.up[i], "MEDIDAS_EXTERIOR");
  for (const a of areas) {
    draw("AREA_PLANA", 5, a.outline, (x, y) => heightOn(a.plane, x, y), "MEDIDAS_AREA");
    for (const q of a.holes) draw("EQUIPOS", 30, q.outline, (x, y) => heightOn(a.plane, x, y));
  }
  for (const { level, points, closed } of contours?.lines ?? []) draw("CURVAS_DE_NIVEL", 34, points, () => contours.base + level, null, closed);
  for (const { points, closed, area } of shores) draw("AGUA", 150, points, (x, y) => heightOn(areas[area].plane, x, y), null, closed);
  for (const { at: [x, y], z, supposed } of drains) out.push("0", "CIRCLE", "8", supposed ? "DESAGUES_POSIBLES" : "DESAGUES", "62", supposed ? "8" : "4", "10", at(x), "20", at(y), "30", at(z), "40", "0.1");
  // El eje de cada tubo, a su altura, y su letrero en el medio.
  pipes.forEach(({ points, diameter, clearance, length }, i) => {
    const up = clearance + diameter / 2;
    draw("TUBERIA", 6, points, (x, y, k) => points[k][2] + up, null, false);
    const [x, y, z] = points[points.length >> 1];
    out.push("0", "TEXT", "8", "MEDIDAS_TUBERIA", "62", "6", "10", at(x + 0.05), "20", at(y + 0.05), "30", at(z + up), "40", "0.1", "1", `T${i + 1} D=${(diameter * 100).toFixed(1)}cm L=${length.toFixed(2)}m`);
  });
  return [...out, "0", "ENDSEC", "0", "EOF", ""].join("\r\n");
}
