// Los llanos del vuelo (techos, suelo, la tapa de un equipo) y las gotas del splat aplastadas contra ellos. Un techo liso se aprende con
// gotas grandes y casi transparentes que se levantan medio metro: desde arriba no se notan y de lado son una niebla. Aplastadas se ven
// igual desde arriba. Sin DOM: también corre en las pruebas.

import { within } from "./dense.js?v=20261229g";
import { planeOf } from "./roof-measure.js?v=20261227g";
import { HIDDEN, STRIDE } from "./splat-ply.js?v=20261230a";

/** El lado de cada sitio donde se buscan llanos y hasta dónde se miran los puntos de su alrededor (m). */
const [CELL, AROUND] = [0.5, 3];
/** Lo que se separa del llano un punto suyo, y hasta dónde otro punto cuenta en su contra: en una copa o en una pared los hay a toda altura (m). */
const [NEAR, BAND] = [0.1, 0.4];
/** Los puntos que hacen falta, la parte de los de su altura que debe llevar y lo que deben abrirse a lo ancho (m): en fila son una cerca. */
const [LEAST, MOST, WIDE] = [10, 0.6, 0.4];
/** Los puntos de cada sitio que se miran: con más sale lo mismo y tarda. */
const ENOUGH = 200;
/** Lo más que se inclina un techo (m por metro). */
const STEEP = 1;
/** Los llanos que puede tener un sitio: el techo, el suelo y la tapa de algo. */
const LEVELS = 3;
/** Lo que sube el suelo sobre lo más bajo del área, y hasta dónde se busca el más cercano para lo que está debajo de la casa (m). */
const [GROUND, FAR] = [1.2, 20];

/** Lo que mide una gota que ya se puede levantar como niebla (m) y hasta dónde se ve, en veces su grueso. */
const [FOG, REACH] = [0.1, 2];
/** Lo que puede quedar sobre su llano la gota y su centro (m). */
const [RISE, LIFT] = [0.12, 0.06];
/** Hasta dónde una gota es de su llano, por encima y por debajo, y hasta dónde se baja la que flota (m). */
const [OWN, UNDER, HIGH] = [0.2, 1.5, 1.2];
/** Lo que puede hundirse en el suelo (m): más abajo no hay nada, y de lado se vería una franja borrosa. */
const DEEP = 0.25;
/** Lo que puede subir y bajar una gota tenue junto a un equipo o una mata (m). */
const TALL = 0.3;
/** Una pared es opaca y fina a lo ancho: su opacidad, su grueso en partes de su largo y lo que puede mirar hacia arriba. */
const [SOLID, THIN, UPRIGHT] = [0.4, 0.35, 0.5];

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const heightOf = ({ n, d }, x, y) => (d - n[0] * x - n[1] * y) / n[2];

/**
 * El llano de los puntos `own`, que se escogen de `left` otra vez en cada vuelta, a menos de cada una de las distancias `steps`. Solo vale si
 * lleva casi todos los de su altura; `all` son los de todo el sitio.
 */
function flatOf(all, left, own, steps) {
  let off = null;
  for (const near of steps) {
    if (own.length < LEAST || spreadOf(own) < WIDE) return null;
    const { a, b, c } = planeOf(own);
    if (Math.hypot(a, b) > STEEP) return null;
    off = Object.assign((p) => p[2] - a * p[0] - b * p[1] - c, { a, b, c });
    own = left.filter((p) => Math.abs(off(p)) < near);
  }
  if (own.length < LEAST || own.length < MOST * all.filter((p) => Math.abs(off(p)) < BAND).length) return null;
  const long = Math.hypot(off.a, off.b, 1);
  return { n: [-off.a / long, -off.b / long, 1 / long], d: off.c / long, off, bare: all.filter((p) => off(p) < -BAND).length < 0.2 * own.length };
}

/** Lo que se abren los puntos por su lado más corto, vistos desde arriba (m). */
function spreadOf(points) {
  const [x, y] = [0, 1].map((k) => points.reduce((s, p) => s + p[k], 0) / points.length);
  let [xx, xy, yy] = [0, 0, 0];
  for (const p of points) {
    xx += (p[0] - x) ** 2;
    xy += (p[0] - x) * (p[1] - y);
    yy += (p[1] - y) ** 2;
  }
  return Math.sqrt(Math.max(0, (xx + yy) / 2 - Math.hypot((xx - yy) / 2, xy)) / points.length);
}

/**
 * Los llanos que hay en la nube `points`, con el suelo por `low`. Cada uno es el plano n · p = d. `at(x, y)` da los de un sitio o, si no tiene,
 * los de al lado; `floor(x, y)`, la altura del suelo, también debajo de la casa; y `held(x, y, z, far)` dice si ahí hay algo.
 */
export function flatsOf(points, low) {
  const cells = new Map();
  const key = (i, j) => `${i},${j}`;
  const cellOf = (v) => Math.floor(v / CELL);
  for (let i = 0; i < points.length; i += 3) {
    const p = [points[i], points[i + 1], points[i + 2]];
    const k = key(cellOf(p[0]), cellOf(p[1]));
    if (cells.has(k)) cells.get(k).push(p);
    else cells.set(k, [p]);
  }
  const around = (i, j, far) => {
    const found = [];
    for (let a = -far; a <= far; a += 1) for (let b = -far; b <= far; b += 1) found.push(...(cells.get(key(i + a, j + b)) ?? []));
    return found;
  };
  const once = (make) => {
    const known = new Map();
    return (i, j) => {
      const k = key(i, j);
      if (!known.has(k)) known.set(k, make(i, j));
      return known.get(k);
    };
  };
  const own = once((i, j) => {
    const near = around(i, j, AROUND);
    const skip = Math.ceil(near.length / ENOUGH);
    const all = near.filter((_, k) => k % skip === 0);
    const found = [];
    let left = all;
    for (let turn = 0; turn < LEVELS + 2 && found.length < LEVELS && left.length >= LEAST; turn += 1) {
      // La altura donde más puntos hay.
      const bins = new Map();
      for (const p of left) bins.set(Math.floor(p[2] / NEAR), (bins.get(Math.floor(p[2] / NEAR)) ?? 0) + 1);
      let [most, z] = [0, 0];
      for (const [bin, many] of bins) {
        const both = many + (bins.get(bin + 1) ?? 0);
        if (both > most) [most, z] = [both, (bin + 1) * NEAR];
      }
      const level = (p) => Math.abs(p[2] - z) < 1.6 * NEAR;
      const flat = flatOf(all, left, left.filter(level), Array(4).fill(NEAR));
      if (flat) found.push(flat);
      left = left.filter((p) => !level(p) && !(flat && Math.abs(flat.off(p)) < NEAR));
    }
    // Los puntos sin llano pueden ser de un techo inclinado, que a una misma altura tiene pocos.
    const free = all.filter((p) => found.every((flat) => Math.abs(flat.off(p)) >= NEAR));
    const tilted = free.length < LEAST ? null : flatOf(all, free, free, [0.5, 0.3, 0.2, NEAR, NEAR]);
    if (tilted) found.push(tilted);
    for (const flat of found) flat.ground = flat.bare && heightOf(flat, (i + 0.5) * CELL, (j + 0.5) * CELL) < low + GROUND;
    return found;
  });
  /** Lo primero que da `find` en los sitios de alrededor, de los más cercanos a los más lejanos. */
  const nearest = (i, j, far, find) => {
    for (let ring = 0; ring <= far; ring += 1) {
      const found = [];
      for (let a = -ring; a <= ring; a += 1) for (let b = -ring; b <= ring; b += 1) if (Math.max(Math.abs(a), Math.abs(b)) === ring) found.push(...find(i + a, j + b));
      if (found.length) return found;
    }
    return [];
  };
  const some = once((i, j) => nearest(i, j, 2, own));
  const floors = once((i, j) => {
    const middle = (v) => v + 0.5;
    return Math.min(...nearest(i, j, FAR, (a, b) => own(cellOf(middle(a)), cellOf(middle(b))).filter((flat) => flat.ground).map((flat) => heightOf(flat, middle(a), middle(b)))));
  });
  return {
    at: (x, y) => some(cellOf(x), cellOf(y)),
    floor: (x, y) => {
      const z = floors(Math.floor(x), Math.floor(y));
      return Number.isFinite(z) ? z : -Infinity;
    },
    held: (x, y, z, far) => {
      let many = 0;
      for (let a = -1; a <= 1; a += 1) for (let b = -1; b <= 1; b += 1) {
        for (const p of cells.get(key(cellOf(x) + a, cellOf(y) + b)) ?? []) if (Math.abs(p[2] - z) < far && Math.hypot(p[0] - x, p[1] - y) < CELL) many += 1;
        // Uno solo puede ser un error de la nube.
        if (many > 1) return true;
      }
      return false;
    },
  };
}

/** Los tres ejes de la gota que empieza en `at`, cada uno del largo que mide. */
function axesOf(data, at) {
  const long = Math.hypot(data[at + 6], data[at + 7], data[at + 8], data[at + 9]) || 1;
  const [w, x, y, z] = [6, 7, 8, 9].map((k) => data[at + k] / long);
  return [
    [1 - 2 * (y * y + z * z), 2 * (x * y + w * z), 2 * (x * z - w * y)],
    [2 * (x * y - w * z), 1 - 2 * (x * x + z * z), 2 * (y * z + w * x)],
    [2 * (x * z + w * y), 2 * (y * z - w * x), 1 - 2 * (x * x + y * y)],
  ].map((axis, k) => axis.map((v) => v * Math.exp(data[at + 3 + k])));
}

/** Encoge a `k` veces, a lo largo de `n`, la gota que empieza en `at`, que tiene los ejes `axes`. */
function squeeze(data, at, axes, n, k) {
  const c = axes.map((axis) => {
    const part = (1 - k) * dot(axis, n);
    return axis.map((v, r) => v - part * n[r]);
  });
  // Encogidos ya no hacen ángulo recto: se giran de dos en dos hasta que vuelven a hacerlo.
  for (let turn = 0; turn < 8; turn += 1) {
    let done = true;
    for (const [p, q] of [[0, 1], [0, 2], [1, 2]]) {
      const [a, b, both] = [dot(c[p], c[p]), dot(c[q], c[q]), dot(c[p], c[q])];
      if (Math.abs(both) <= 1e-7 * Math.sqrt(a * b)) continue;
      done = false;
      const half = (b - a) / (2 * both);
      const tan = (half < 0 ? -1 : 1) / (Math.abs(half) + Math.hypot(1, half));
      const cos = 1 / Math.hypot(1, tan);
      [c[p], c[q]] = [c[p].map((v, r) => cos * (v - tan * c[q][r])), c[q].map((v, r) => cos * (v + tan * c[p][r]))];
    }
    if (done) break;
  }
  const sizes = c.map((axis) => Math.max(1e-6, Math.sqrt(dot(axis, axis))));
  const [x, y] = [0, 1].map((i) => c[i].map((v) => v / sizes[i]));
  const z = [x[1] * y[2] - x[2] * y[1], x[2] * y[0] - x[0] * y[2], x[0] * y[1] - x[1] * y[0]];
  sizes.forEach((v, i) => {
    data[at + 3 + i] = Math.log(v);
  });
  turnOf(x, y, z).forEach((v, i) => {
    data[at + 6 + i] = v;
  });
}

/** El giro (w, x, y, z) que lleva los ejes del mundo a `x`, `y` y `z`. */
function turnOf(x, y, z) {
  const parts = [1 + x[0] + y[1] + z[2], 1 + x[0] - y[1] - z[2], 1 - x[0] + y[1] - z[2], 1 - x[0] - y[1] + z[2]];
  const most = parts.indexOf(Math.max(...parts));
  const s = 2 * Math.sqrt(parts[most]);
  const [a, b, c] = [y[2] - z[1], z[0] - x[2], x[1] - y[0]];
  const [d, e, f] = [y[0] + x[1], z[0] + x[2], z[1] + y[2]];
  return [[s / 4, a / s, b / s, c / s], [a / s, s / 4, d / s, e / s], [b / s, d / s, s / 4, f / s], [c / s, e / s, f / s, s / 4]][most];
}

/**
 * Aplasta las gotas de dentro del contorno `outline` contra los llanos `flats`, de `flatsOf`: las que se levantan sobre un techo o el suelo,
 * las que lo atraviesan desde abajo y las que flotan sin nada al lado. Las que están debajo del suelo se esconden.
 */
export function flatten(data, n, outline, flats) {
  const inside = within(outline);
  for (let i = 0; i < n; i += 1) {
    const at = i * STRIDE;
    const size = Math.exp(Math.max(data[at + 3], data[at + 4], data[at + 5]));
    if (data[at + 13] <= HIDDEN || size < FOG || !inside(data[at], data[at + 1])) continue;
    const [x, y, z] = data.subarray(at, at + 3);
    const deep = z - flats.floor(x, y) + DEEP;
    if (deep < 0) {
      data[at + 13] = HIDDEN;
      continue;
    }
    let axes = axesOf(data, at);
    const thick = (way) => REACH * Math.hypot(...axes.map((axis) => dot(axis, way)));
    const sunk = thick([0, 0, 1]);
    if (sunk > deep) {
      squeeze(data, at, axes, [0, 0, 1], deep / sunk);
      axes = axesOf(data, at);
    }
    // El llano más cercano a su centro.
    let [flat, over] = [null, Infinity];
    for (const one of flats.at(x, y)) {
      const far = dot(one.n, [x, y, z]) - one.d;
      if (far > -UNDER && Math.abs(far) < Math.abs(over)) [flat, over] = [one, far];
    }
    if (!flat || over > HIGH) continue;
    const up = thick(flat.n);
    if (over + up <= RISE) continue;
    const solid = 1 / (1 + Math.exp(-data[at + 13])) > SOLID;
    let [to, k] = [over, 1];
    if (over > OWN && flats.held(x, y, z, 0.3)) {
      // Es de algo que está sobre el llano: solo se recoge la tenue que sube más que lo que hay.
      if (solid || up <= TALL || flats.held(x, y, z + up, 0.2)) continue;
      k = TALL / up;
    } else {
      if (solid && isWall(axes, flat.n)) {
        const base = heightOf(flat, x, y);
        if (over < -OWN ? flats.held(x, y, z, 0.3) : [0.3, 0.6].some((more) => flats.held(x, y, base + more, 0.15))) continue;
      }
      to = Math.min(over, LIFT);
      k = Math.min(1, (RISE - to) / up);
    }
    for (let r = 0; r < 3; r += 1) data[at + r] += flat.n[r] * (to - over);
    if (k < 1) squeeze(data, at, axes, flat.n, k);
  }
}

function isWall(axes, n) {
  const sizes = axes.map((axis) => Math.hypot(...axis));
  const least = Math.min(...sizes);
  return least < THIN * Math.max(...sizes) && Math.abs(dot(axes[sizes.indexOf(least)], n)) < UPRIGHT * least;
}
