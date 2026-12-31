// Los llanos del vuelo (techos, suelo, la tapa de un equipo) y las gotas del splat aplastadas contra ellos. Un techo liso se aprende con
// gotas grandes y casi transparentes que se levantan medio metro: desde arriba no se notan y de lado son una niebla. Aplastadas se ven
// igual desde arriba. Sin DOM: también corre en las pruebas.

import { within } from "./dense.js?v=20261231e";
import { planeOf } from "./roof-measure.js?v=20261227g";
import { HIDDEN, STRIDE } from "./splat-ply.js?v=20261231e";

/** El lado de cada sitio donde se buscan llanos y hasta dónde se miran los puntos de su alrededor (m). */
const [CELL, AROUND] = [0.5, 3];
/** Lo que se separa del llano un punto suyo, y hasta dónde otro punto cuenta en su contra: en una copa o en una pared los hay a toda altura (m). */
const [NEAR, BAND] = [0.1, 0.4];
/** Los puntos que hacen falta, la parte de los de su altura que debe llevar y lo que deben abrirse a lo ancho (m): en fila son una cerca. */
const [LEAST, MOST, WIDE] = [10, 0.6, 0.4];
/** La parte de los puntos de su alrededor que debe llevar un llano a nivel y uno inclinado: en una copa siempre hay diez que casi lo forman. */
const [LEVEL, TILTED] = [0.12, 0.25];
/**
 * Un llano es seguro con estos puntos y si lleva casi todos los de esta distancia (m). Los demás, como el borde de un techo junto a una palma,
 * valen solo si siguen a uno seguro que esté a tantos sitios o menos: en una mata con pocos puntos salen llanos que no existen.
 */
const [SURE, CLEAR, FOLLOW] = [20, 0.6, 6];
/** Los puntos de cada sitio que se miran: con más sale lo mismo y tarda. */
const ENOUGH = 200;
/** Lo más que se inclina un techo (m por metro). */
const STEEP = 1;
/** Los llanos que puede tener un sitio: el techo, el suelo y la tapa de algo. */
const LEVELS = 3;
/** Lo que sube el suelo sobre lo más bajo del área, y hasta dónde se busca el más cercano para lo que está debajo de la casa (m). */
const [GROUND, FAR] = [1.2, 20];

/** Hasta dónde se ve una gota, en veces su grueso. */
const REACH = 2;
/**
 * Lo que mide una gota que ya se puede levantar como niebla, lo que puede quedar sobre su llano ella y su centro, y lo que puede subir sobre un
 * equipo o una mata (m): mientras aprende (`LOOSE`), y en la última parte y al final (`TIGHT`), cuando muchas juntas ya se ven a ras del techo.
 */
const LOOSE = { fog: 0.1, rise: 0.12, lift: 0.06, more: 0.12 };
const TIGHT = { fog: 0.05, rise: 0.06, lift: 0.03, more: 0.06 };
/** Hasta dónde una gota es de su llano, por encima y por debajo, y hasta dónde se baja la que flota (m). */
const [OWN, UNDER, HIGH] = [0.2, 1.5, 1.2];
/** Lo que puede hundirse en el suelo (m): más abajo no hay nada, y de lado se vería una franja borrosa. */
const DEEP = 0.25;
/** Lo que sube sobre el llano un punto que ya no es suyo y lo que se mira alrededor de la gota (m). */
const [STAND, BESIDE] = [0.15, 0.35];
/** El salto que puede haber entre los puntos de una misma cosa, de abajo a arriba, y en una pared, que tiene menos (m). */
const [GAP, BARE] = [0.2, 0.8];
/** Lo verde que es una hoja: cuánto le gana al azul y lo que el rojo le puede ganar. La niebla tiene el color del techo. */
const [GREEN, RED] = [0.1, 0.04];
/** Un cable o una pata es largo por un solo lado: lo que mide por el segundo. Una mancha es gruesa por los tres (m). */
const [LINE, BLOB] = [0.04, 0.1];
/** Junto a un equipo la niebla es ancha por dos lados (m) y no llega a esta opacidad. */
const [VEIL, FAINT] = [0.12, 0.5];
/** Una gota opaca, una de pared, que además es fina a lo ancho: su grueso en partes de su largo y lo que puede mirar hacia arriba. */
const [SOLID, BUILT, THIN, UPRIGHT] = [0.4, 0.6, 0.35, 0.5];

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const heightOf = ({ n, d }, x, y) => (d - n[0] * x - n[1] * y) / n[2];

/**
 * El llano de los puntos `own`, que se escogen de `left` otra vez en cada vuelta, a menos de cada una de las distancias `steps`. Solo vale si
 * lleva casi todos los de su altura; `all` son los de todo el sitio.
 */
function flatOf(all, left, own, steps, share) {
  let off = null;
  for (const near of steps) {
    if (own.length < LEAST || spreadOf(own) < WIDE) return null;
    const { a, b, c } = planeOf(own);
    if (Math.hypot(a, b) > STEEP) return null;
    off = Object.assign((p) => p[2] - a * p[0] - b * p[1] - c, { a, b, c });
    own = left.filter((p) => Math.abs(off(p)) < near);
  }
  if (own.length < Math.max(LEAST, share * all.length) || own.length < MOST * all.filter((p) => Math.abs(off(p)) < BAND).length) return null;
  const long = Math.hypot(off.a, off.b, 1);
  const sure = own.length >= SURE && own.length >= MOST * all.filter((p) => Math.abs(off(p)) < CLEAR).length;
  return { sure, n: [-off.a / long, -off.b / long, 1 / long], d: off.c / long, off, bare: all.filter((p) => off(p) < -BAND).length < 0.2 * own.length };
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
 * los de al lado; `floor(x, y)`, la altura del suelo, también debajo de la casa; `held(x, y, z, far)` dice si ahí hay algo; y
 * `top(x, y, flat, over, gap)`, hasta dónde llega sobre el llano `flat` lo que hay a la altura `over`, o 0 si no hay nada.
 */
export function flatsOf(points, low) {
  const cells = new Map();
  const key = (i, j) => i * 1e6 + j;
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
      const flat = flatOf(all, left, left.filter(level), Array(4).fill(NEAR), LEVEL);
      if (flat) found.push(flat);
      left = left.filter((p) => !level(p) && !(flat && Math.abs(flat.off(p)) < NEAR));
    }
    // Los puntos sin llano pueden ser de un techo inclinado, que a una misma altura tiene pocos.
    const free = all.filter((p) => found.every((flat) => Math.abs(flat.off(p)) >= NEAR));
    const tilted = free.length < LEAST ? null : flatOf(all, free, free, [0.5, 0.3, 0.2, NEAR, NEAR], TILTED);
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
  // También los de los sitios de al lado: en el borde del techo un sitio puede ver solo el suelo.
  const apart = (one, other, i, j) => Math.abs(heightOf(one, (i + 0.5) * CELL, (j + 0.5) * CELL) - heightOf(other, (i + 0.5) * CELL, (j + 0.5) * CELL));
  const real = once((i, j) => own(i, j).filter((flat) => flat.sure || nearest(i, j, FOLLOW, (a, b) => own(a, b).filter((one) => one.sure && apart(one, flat, i, j) < 1.5 * NEAR)).length));
  const some = once((i, j) => {
    const found = [];
    const add = (a, b) => {
      for (const flat of real(a, b)) if (found.every((one) => apart(one, flat, i, j) > NEAR)) found.push(flat);
    };
    for (let ring = 0; ring <= 2 && (ring < 2 || !found.length); ring += 1) {
      for (let a = -ring; a <= ring; a += 1) for (let b = -ring; b <= ring; b += 1) if (Math.max(Math.abs(a), Math.abs(b)) === ring) add(i + a, j + b);
    }
    return found;
  });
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
    top: (x, y, flat, over, gap) => {
      const heights = [];
      for (let a = -1; a <= 1; a += 1) for (let b = -1; b <= 1; b += 1) {
        for (const p of cells.get(key(cellOf(x) + a, cellOf(y) + b)) ?? []) {
          const h = dot(flat.n, p) - flat.d;
          if (h > STAND && h > over - gap && Math.hypot(p[0] - x, p[1] - y) < BESIDE) heights.push(h);
        }
      }
      heights.sort((a, b) => a - b);
      let [top, many] = [over, 0];
      while (many < heights.length && heights[many] <= top + gap) {
        top = Math.max(top, heights[many]);
        many += 1;
      }
      // El más alto puede ser un error de la nube.
      return many > 1 ? heights[many - 1 - Math.ceil(0.05 * many)] : 0;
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
 * las que lo atraviesan desde abajo y las que flotan sin nada al lado. Junto a un equipo, una mata o una pared llegan hasta donde lleguen
 * ellos. Las que están debajo del suelo se esconden. Con `late` queda menos margen.
 */
export function flatten(data, n, outline, flats, late = false) {
  const { fog, rise, lift, more } = late ? TIGHT : LOOSE;
  const inside = within(outline);
  /** Aplasta la gota de `at` y devuelve si cambió: movida, puede tener otro llano más cerca. */
  const press = (at) => {
    const size = Math.exp(Math.max(data[at + 3], data[at + 4], data[at + 5]));
    if (data[at + 13] <= HIDDEN || size < fog || !inside(data[at], data[at + 1])) return false;
    const [x, y, z] = data.subarray(at, at + 3);
    const deep = z - flats.floor(x, y) + DEEP;
    if (deep < 0) {
      data[at + 13] = HIDDEN;
      return false;
    }
    // El llano más cercano a su centro, y el primero que tiene encima.
    let [flat, over, roof, under] = [null, Infinity, null, -Infinity];
    for (const one of flats.at(x, y)) {
      const far = one.n[0] * x + one.n[1] * y + one.n[2] * z - one.d;
      if (far > -UNDER && Math.abs(far) < Math.abs(over)) [flat, over] = [one, far];
      if (far < 0 && far > under) [roof, under] = [one, far];
    }
    // Ni de pie llega a verse.
    const tall = REACH * size;
    if (tall <= deep && (!flat || over + tall <= rise) && (!roof || under + tall <= rise)) return false;
    let axes = axesOf(data, at);
    const thick = (way) => REACH * Math.hypot(...axes.map((axis) => dot(axis, way)));
    const sunk = thick([0, 0, 1]);
    if (sunk > deep) {
      squeeze(data, at, axes, [0, 0, 1], deep / sunk);
      axes = axesOf(data, at);
    }
    // Las hojas se quedan: la nube tiene pocos puntos de ellas y la niebla es del color del techo.
    const [red, green, blue] = [10, 11, 12].map((k) => visible(data[at + k]));
    if (green > blue + GREEN && green > red - RED && !(flat?.ground && over < OWN)) return false;
    if (roof && roof !== flat && under + thick(roof.n) > rise && !flats.top(x, y, roof, 0, GAP)) {
      squeeze(data, at, axes, roof.n, (rise - under) / thick(roof.n));
      axes = axesOf(data, at);
    }
    if (!flat) return false;
    const up = thick(flat.n);
    if (over + up <= rise) return false;
    const [, middle, least] = axes.map((axis) => Math.hypot(...axis)).sort((a, b) => b - a);
    const opacity = visible(data[at + 13]);
    const solid = opacity > SOLID;
    if (solid && middle < LINE) return false;
    // Una pared que empieza debajo del techo se ve en la nube también ahí. Si no, es de dentro de la casa.
    const wall = opacity > BUILT && isWall(axes, flat.n) && (over > -OWN || flats.held(x, y, z, 0.3));
    const topOf = () => flats.top(x, y, flat, Math.max(0, over), wall ? BARE : GAP);
    if (over > HIGH) {
      const top = topOf();
      if (!top && !solid && !flats.held(x, y, z, CELL)) data[at + 13] = HIDDEN;
      else if (top && least > BLOB && over + up > top + more) squeeze(data, at, axes, flat.n, Math.max(0.1, (top + more - over) / up));
      return false;
    }
    // Lo más que puede subir: hasta lo que hay encima del llano, o hasta el llano si no hay nada, si es de él o si es un velo junto a un equipo.
    const veil = !flat.ground && opacity < FAINT && middle > VEIL;
    const top = (over > OWN && !veil) || wall ? topOf() : 0;
    const most = top ? top + more : rise;
    if (over + up <= most) return false;
    const to = Math.min(over, most === rise ? lift : Math.max(lift, most - Math.min(up, most / 2)));
    for (let r = 0; r < 3; r += 1) data[at + r] += flat.n[r] * (to - over);
    squeeze(data, at, axes, flat.n, Math.min(1, (most - to) / up));
    return true;
  };
  for (let i = 0; i < n; i += 1) {
    let turns = 3;
    while (turns > 0 && press(i * STRIDE)) turns -= 1;
  }
}

/** El color y la opacidad como se ven, de 0 a 1: el entrenador guarda los dos sin límite. */
function visible(v) {
  return 1 / (1 + Math.exp(-v));
}

function isWall(axes, n) {
  const sizes = axes.map((axis) => Math.hypot(...axis));
  const least = Math.min(...sizes);
  return least < THIN * Math.max(...sizes) && Math.abs(dot(axes[sizes.indexOf(least)], n)) < UPRIGHT * least;
}
