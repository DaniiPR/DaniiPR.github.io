// La parte del vuelo que se vuelve modelo, escogida sobre la nube de puntos de la alineación: todo, una caja que se puede girar o un
// contorno marcado esquina por esquina. En metros: x al este, y al norte, z hacia arriba. Sin DOM ni Three, para poder probarla.
import { within } from "./dense.js?v=20261229g";

export const EVERYTHING = Object.freeze({ kind: "all" });
/** El lado más chico de una caja (m). */
const LEAST = 2;
/** Las casas se buscan en celdas de este lado, sobre lo más bajo que hay así de cerca, y se levantan por lo menos esto (m). */
const [CELL, PATCH, TALL] = [0.5, 6, 1.8];
/** Un hueco de hasta el doble de esto es parte del techo, y lo que mide menos del doble de ancho es una pared o un cable (celdas). */
const REACH = 2;
/** El ancho de las líneas que forman las paredes en la nube (m). */
const LINE = 0.2;
/** Lo que la primera caja deja alrededor de la casa: antenas, aleros y lo que puede dar sombra de cerca (m). */
const AROUND = 1.5;

const spin = (x, y, turn) => [x * Math.cos(turn) - y * Math.sin(turn), x * Math.sin(turn) + y * Math.cos(turn)];
const place = ({ x, y, turn }, u, v) => {
  const [a, b] = spin(u, v, turn);
  return [x + a, y + b];
};
const SIGNS = [[-1, -1], [1, -1], [1, 1], [-1, 1]];

/** El contorno, [[x, y], ...], o [] si se usa todo. */
export function outlineOf(area) {
  if (area.kind === "box") return SIGNS.map(([i, j]) => place(area, (i * area.wide) / 2, (j * area.long) / 2));
  return area.kind === "corners" ? area.points.map(([x, y]) => [x, y]) : [];
}

/** Los metros cuadrados de un contorno. */
export function squareMetres(outline) {
  let twice = 0;
  outline.forEach(([x, y], i) => {
    const [u, v] = outline[(i + 1) % outline.length];
    twice += x * v - y * u;
  });
  return Math.abs(twice) / 2;
}

/** Dice si (x, y) se va a usar. Con menos de tres esquinas todavía no se deja nada fuera. */
export function keeps(area) {
  const outline = outlineOf(area);
  return outline.length < 3 ? () => true : within(outline);
}

/** Lo que se puede arrastrar: [{key, at: [x, y, z]}]. */
export function handlesOf(area) {
  if (area.kind === "corners") return area.points.map((at, i) => ({ key: "p" + i, at }));
  if (area.kind !== "box") return [];
  const { wide, long, z } = area;
  const spot = (key, u, v) => ({ key, at: [...place(area, u, v), z] });
  return [
    ...SIGNS.map(([i, j], k) => spot("c" + k, (i * wide) / 2, (j * long) / 2)),
    spot("s0", wide / 2, 0),
    spot("s1", 0, long / 2),
    spot("s2", -wide / 2, 0),
    spot("s3", 0, -long / 2),
    spot("move", 0, 0),
    spot("turn", 0, long / 2 + Math.max(1.2, Math.min(4, (wide + long) / 12))),
  ];
}

/** El área después de llevar el punto `key` a (x, y). */
export function dragged(area, key, [x, y]) {
  if (area.kind === "corners") return { ...area, points: area.points.map((p, i) => ("p" + i === key ? [x, y, p[2]] : p)) };
  if (area.kind !== "box") return area;
  if (key === "move") return { ...area, x, y };
  if (key === "turn") return { ...area, turn: Math.atan2(y - area.y, x - area.x) - Math.PI / 2 };
  // La otra esquina, o el otro lado, se queda donde está.
  const [u, v] = spin(x - area.x, y - area.y, -area.turn);
  const n = Number(key[1]);
  const [i, j] = key[0] === "c" ? SIGNS[n] : [[1, 0], [0, 1], [-1, 0], [0, -1]][n];
  const wide = i ? Math.max(LEAST, i * u + area.wide / 2) : area.wide;
  const long = j ? Math.max(LEAST, j * v + area.long / 2) : area.long;
  const [cx, cy] = place(area, (i * (wide - area.wide)) / 2, (j * (long - area.long)) / 2);
  return { ...area, x: cx, y: cy, wide, long };
}

const quantile = (sorted, q) => sorted[Math.round((sorted.length - 1) * q)] ?? 0;

/** Las alturas de la nube: dónde está el suelo, y de dónde a dónde llega casi toda. */
export function levelsOf(points) {
  const z = Float64Array.from({ length: Math.floor(points.length / 3) }, (_, i) => points[i * 3 + 2]).sort();
  return { ground: quantile(z, 0.12), low: quantile(z, 0.01), high: quantile(z, 0.995) };
}

/** Las celdas de una rejilla que tienen algo (`yes`) a `reach` celdas o menos. */
function grown(cells, w, h, reach, yes) {
  const out = new Uint8Array(w * h).fill(yes ? 0 : 1);
  for (let j = 0; j < h; j += 1) {
    for (let i = 0; i < w; i += 1) {
      if (Boolean(cells[j * w + i]) !== yes) continue;
      for (let b = -reach; b <= reach; b += 1) {
        for (let a = -reach; a <= reach; a += 1) {
          if (a * a + b * b > reach * reach + 1 || i + a < 0 || j + b < 0 || i + a >= w || j + b >= h) continue;
          out[(j + b) * w + i + a] = yes ? 1 : 0;
        }
      }
    }
  }
  return out;
}

/**
 * El giro de las paredes y las orillas del techo, en radianes, de los puntos [[x, y], ...] de una casa. Con el giro bueno cada orilla
 * es un escalón: de una columna a la siguiente cambia mucho cuántos puntos hay. Contar solo cuántos quedan juntos no sirve, porque
 * una palma, un tanque o una persona en el techo pesan más que las paredes.
 */
function turnOf(points) {
  const steps = Array.from({ length: 90 }, (_, k) => {
    const [c, s] = [Math.cos(((k - 45) * Math.PI) / 180), Math.sin(((k - 45) * Math.PI) / 180)];
    let sum = 0;
    for (const at of [([x, y]) => (x * c + y * s) / LINE, ([x, y]) => (y * c - x * s) / LINE]) {
      const places = Float64Array.from(points, at);
      const [low, high] = places.reduce(([a, b], v) => [Math.min(a, v), Math.max(b, v)], [Infinity, -Infinity]);
      if (!(high >= low)) continue;
      const columns = new Float64Array(Math.ceil(high - low) + 4);
      // Cada punto cuenta en las dos columnas más cercanas, según lo cerca que está.
      for (const v of places) {
        const n = Math.floor(v - low);
        columns[n + 1] += n + 1 - (v - low);
        columns[n + 2] += v - low - n;
      }
      for (let n = 1; n < columns.length; n += 1) sum += (columns[n] - columns[n - 1]) ** 2;
    }
    return sum;
  });
  // El giro bueno también lo es un poco con los de al lado; el que gana solo es casualidad.
  const sure = (k) => steps[(k + 89) % 90] + 2 * steps[k] + steps[(k + 1) % 90];
  let best = 45;
  for (let k = 0; k < 90; k += 1) if (sure(k) > sure(best)) best = k;
  return ((best - 45) * Math.PI) / 180;
}

/**
 * Una caja para empezar: alrededor del edificio más cercano a donde voló el dron, girada como sus paredes. Si nada sobresale, el
 * medio del vuelo. `eyes`: [[x, y], ...], desde dónde se tomaron las fotos.
 */
export function firstBox(points, eyes) {
  const { ground, low } = levelsOf(points);
  const axis = (k) => Float64Array.from(eyes, (p) => p[k]).sort();
  const [ex, ey] = [axis(0), axis(1)];
  const [mx, my] = [quantile(ex, 0.5), quantile(ey, 0.5)];
  // Solo lo que el dron voló por encima, con un poco alrededor.
  const [x0, y0] = [ex[0] - 10, ey[0] - 10];
  const side = (list, cell) => Math.max(1, Math.min(600, Math.ceil((list.at(-1) - list[0] + 20) / cell)));
  const cellOf = (p, cell, w, h) => {
    const [i, j] = [Math.floor((points[p] - x0) / cell), Math.floor((points[p + 1] - y0) / cell)];
    return i < 0 || j < 0 || i >= w || j >= h ? -1 : j * w + i;
  };
  // El suelo no es parejo: cada sitio se compara con lo más bajo de su alrededor. Unos pocos puntos por debajo no cuentan.
  const [pw, ph] = [side(ex, PATCH), side(ey, PATCH)];
  const heights = Array.from({ length: pw * ph }, () => []);
  for (let p = 0; p + 2 < points.length; p += 3) {
    const c = points[p + 2] >= low ? cellOf(p, PATCH, pw, ph) : -1;
    if (c >= 0) heights[c].push(points[p + 2]);
  }
  const floor = heights.map((list) => (list.length > 20 ? quantile(Float64Array.from(list).sort(), 0.06) : Infinity));
  const base = floor.map((_, c) => {
    let least = Infinity;
    for (let b = -1; b <= 1; b += 1) {
      for (let a = -1; a <= 1; a += 1) {
        const [i, j] = [(c % pw) + a, Math.floor(c / pw) + b];
        if (i >= 0 && j >= 0 && i < pw && j < ph) least = Math.min(least, floor[j * pw + i]);
      }
    }
    return least === Infinity ? ground : least;
  });
  const [w, h] = [side(ex, CELL), side(ey, CELL)];
  const above = new Uint16Array(w * h);
  const under = new Uint16Array(w * h);
  const stands = (p) => points[p + 2] > base[cellOf(p, PATCH, pw, ph)] + TALL;
  for (let p = 0; p + 2 < points.length; p += 3) {
    const c = cellOf(p, CELL, w, h);
    if (c >= 0) (stands(p) ? above : under)[c] += 1;
  }
  const tall = Uint8Array.from(above, (n, c) => (n > under[c] ? 1 : 0));
  // Los techos blancos tienen pocos puntos: primero se cierran los huecos, menos donde se vio el suelo, y después se quita lo que es
  // tan angosto como una pared.
  const closed = grown(grown(tall, w, h, REACH, true), w, h, REACH, false).map((yes, c) => (tall[c] || (yes && !under[c]) ? 1 : 0));
  const wide = grown(grown(closed, w, h, REACH, false), w, h, REACH, true);
  let best = null;
  const seen = new Uint8Array(w * h);
  for (let first = 0; first < wide.length; first += 1) {
    if (!wide[first] || seen[first]) continue;
    seen[first] = 1;
    const group = [first];
    let near = Infinity;
    for (const c of group) {
      const [i, j] = [c % w, Math.floor(c / w)];
      near = Math.min(near, Math.hypot(x0 + (i + 0.5) * CELL - mx, y0 + (j + 0.5) * CELL - my));
      for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const o = (j + b) * w + i + a;
        if (i + a < 0 || j + b < 0 || i + a >= w || j + b >= h || !wide[o] || seen[o]) continue;
        seen[o] = 1;
        group.push(o);
      }
    }
    const score = group.length / (1 + (near / 3) ** 2);
    if (group.length * CELL * CELL > 12 && (!best || score > best.score)) best = { score, group };
  }
  if (!best) {
    const middle = (list) => Math.max(8, (quantile(list, 0.9) - quantile(list, 0.1)) * 0.8);
    return { kind: "box", x: mx, y: my, z: ground, wide: middle(ex), long: middle(ey), turn: 0 };
  }
  // Los puntos de la casa, sin los del suelo.
  const mine = new Uint8Array(w * h);
  for (const c of best.group) mine[c] = 1;
  const own = [];
  for (let p = 0; p + 2 < points.length; p += 3) {
    const c = cellOf(p, CELL, w, h);
    if (c >= 0 && mine[c] && stands(p)) own.push([points[p], points[p + 1]]);
  }
  const turn = turnOf(own);
  const flat = best.group.map((c) => spin(x0 + ((c % w) + 0.5) * CELL, y0 + (Math.floor(c / w) + 0.5) * CELL, -turn));
  const [u, v] = [0, 1].map((k) => Float64Array.from(flat, (p) => p[k]).sort());
  const [u0, u1, v0, v1] = [quantile(u, 0.005), quantile(u, 0.995), quantile(v, 0.005), quantile(v, 0.995)];
  const [x, y] = spin((u0 + u1) / 2, (v0 + v1) / 2, turn);
  return { kind: "box", x, y, z: ground, turn, wide: u1 - u0 + CELL + 2 * AROUND, long: v1 - v0 + CELL + 2 * AROUND };
}
