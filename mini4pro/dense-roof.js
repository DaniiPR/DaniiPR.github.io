// El techo de la malla, a la altura que se midió. Al alisarla, el pie de un pretil sube o baja un par de centímetros, y al aligerarla
// quedan triángulos de más de medio metro. De ahí salen el largo de las patas de una montura y por dónde corre el agua.
import { minimumDisk } from "./grid.js?v=20261229g";

/** La suma de `r` celdas a cada lado, primero a lo largo y después a lo ancho. */
function summed(v, w, h, r) {
  const rows = new Float32Array(v.length);
  for (let y = 0; y < h; y += 1) {
    const o = y * w;
    let s = 0;
    for (let x = 0; x < Math.min(r, w); x += 1) s += v[o + x];
    for (let x = 0; x < w; x += 1) {
      if (x + r < w) s += v[o + x + r];
      if (x > r) s -= v[o + x - r - 1];
      rows[o + x] = s;
    }
  }
  const out = new Float32Array(v.length);
  const s = new Float64Array(w);
  const add = (y, sign) => {
    if (y >= 0 && y < h) for (let x = 0, c = y * w; x < w; x += 1, c += 1) s[x] += sign * rows[c];
  };
  for (let y = 0; y < r; y += 1) add(y, 1);
  for (let y = 0; y < h; y += 1) {
    add(y + r, 1);
    add(y - r - 1, -1);
    out.set(s, y * w);
  }
  return out;
}

/**
 * Las alturas de lo llano: las de la malla alisada (`smooth`, de `heightGrid`) más lo que se separó de lo medido (`measured`), en promedio
 * a unos `reach` m a la redonda. Así queda sin la aspereza de cada celda, pero a la altura buena. NaN en lo que no es llano.
 */
export function trueHeights({ w, h, cell, z: measured }, smooth, { reach = 0.08, steep = 0.7, most = 0.06 } = {}) {
  let many = new Float32Array(w * h);
  let off = new Float32Array(w * h);
  const slope = (steep * 2 * cell) ** 2;
  for (let y = 1; y < h - 1; y += 1) {
    for (let c = y * w + 1; c < y * w + w - 1; c += 1) {
      const d = measured[c] - smooth[c];
      const [a, b] = [smooth[c + 1] - smooth[c - 1], smooth[c + w] - smooth[c - w]];
      // Con NaN en cualquiera, no se cumple.
      if (!(d < most && d > -most && a * a + b * b < slope)) continue;
      many[c] = 1;
      off[c] = d;
    }
  }
  const flat = many;
  const r = Math.max(1, Math.round(reach / cell));
  // Dos veces: pesa más lo de cerca.
  for (let k = 0; k < 2; k += 1) [many, off] = [summed(many, w, h, r), summed(off, w, h, r)];
  for (let c = 0; c < off.length; c += 1) off[c] = flat[c] ? smooth[c] + off[c] / many[c] : NaN;
  return off;
}

/**
 * De esas alturas, las que son de un techo. Un techo es una superficie seguida de `least` m² o más con una bajada de `tall` m por lo menos en
 * `part` de su orilla: el patio y la calle dan contra paredes, que suben. `top`: lo más alto de cada celda. Da una marca por celda.
 */
export function roofCells({ w, h, cell, z: top }, heights, { tall = 1.8, least = 4, part = 0.2 } = {}) {
  // En cuadros de 10 cm alcanza.
  const k = Math.max(1, Math.round(0.1 / cell));
  const [W, H] = [Math.floor(w / k), Math.floor(h / k)];
  const at = (o) => ((o - (o % W)) / W) * k * w + (o % W) * k;
  const [level, low] = [new Float32Array(W * H), new Float32Array(W * H).fill(Infinity)];
  for (let o = 0; o < W * H; o += 1) {
    const c = at(o);
    level[o] = heights[c + (k >> 1) * (w + 1)];
    for (let y = 0; y < k; y += 1) for (let x = 0; x < k; x += 1) if (top[c + y * w + x] < low[o]) low[o] = top[c + y * w + x];
  }
  // Lo más bajo que hay cruzando el pretil.
  const beyond = minimumDisk(low, W, H, Math.round(0.8 / (k * cell)));
  const step = 0.08;
  const group = new Int32Array(W * H);
  const list = new Uint32Array(W * H);
  const out = new Uint8Array(w * h);
  for (let first = 0; first < W * H; first += 1) {
    if (group[first] || Number.isNaN(level[first])) continue;
    let held = 1;
    let [rim, falls] = [0, 0];
    list[0] = first;
    group[first] = 1;
    for (let i = 0; i < held; i += 1) {
      const o = list[i];
      const x = o % W;
      let edge = false;
      for (const n of [x > 0 ? o - 1 : -1, x < W - 1 ? o + 1 : -1, o - W, o + W]) {
        // La orilla de lo que se escogió no cuenta: ahí no se sabe qué sigue.
        if (n < 0 || n >= W * H || low[n] === Infinity) continue;
        if (!(Math.abs(level[n] - level[o]) < step)) edge = true;
        else if (!group[n]) {
          group[n] = 1;
          list[held] = n;
          held += 1;
        }
      }
      if (!edge) continue;
      rim += 1;
      if (beyond[o] < level[o] - tall) falls += 1;
    }
    if (held * (k * cell) ** 2 < least || falls < part * rim) continue;
    for (let i = 0; i < held; i += 1) {
      const c = at(list[i]);
      for (let y = 0; y < k; y += 1) for (let q = 0; q < k; q += 1) if (!Number.isNaN(heights[c + y * w + q])) out[c + y * w + q] = 1;
    }
  }
  return out;
}

/** (x, y, z) → la altura de `heights` ahí, si ese punto es de esa superficie (a menos de `most` m); si no, NaN. */
export function surfaceAt({ w, h, cell, x0 = 0, y0 = 0 }, heights, most = 0.08) {
  return (x, y, z) => {
    const [u, v] = [(x - x0) / cell - 0.5, (y - y0) / cell - 0.5];
    const [i, j] = [Math.floor(u), Math.floor(v)];
    if (!(i >= 0 && j >= 0 && i < w - 1 && j < h - 1)) return NaN;
    const [c, a, b] = [j * w + i, u - i, v - j];
    const up = (heights[c] * (1 - a) + heights[c + 1] * a) * (1 - b) + (heights[c + w] * (1 - a) + heights[c + w + 1] * a) * b;
    return Math.abs(up - z) < most ? up : NaN;
  };
}
