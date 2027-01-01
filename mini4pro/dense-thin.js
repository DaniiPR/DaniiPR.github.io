// Lo fino: antenas, postes, tubos, verjas y hojas. Las fotos de lado sí los miden, pero al juntar todas las fotos los borran los rayos
// que pasan por el lado o por encima. dense-gpu.js cuenta aparte, celda por celda, cuántas fotos ven algo ahí y cuántas ven más
// lejos; aquí se escoge lo que de verdad es una cosa y se pone en los bloques. Sin DOM.
import { BRICK } from "./dense-gpu.js?v=20270101a";

/** Lo que tiene que pasar en una celda para contarla: fotos que ven algo a menos de `band` metros, y qué parte son de las que miran ahí. */
export const THIN = { hits: 6, share: 0.08, band: 0.05 };
/** Más celdas que estas ya no son cosas finas sueltas, y buscar entre ellas no acabaría. */
const MOST = 8e6;
/** Lado de los cuadros donde se busca la celda con más votos (celdas). */
const PEAK = 3;
/** Un pedazo mide por lo menos esto de punta a punta, y se separa otro tanto de lo que ya estaba medido (m). */
const TALL = 0.25;
/** Y ocupa por lo menos esto (m³). */
const LEAST = 0.0004;
/** A menos de esto de una superficie cualquier celda parece tener algo encima (m). */
const TOUCHING = 0.055;
/** Lo que no se aleja esto de una superficie es la orilla de ella, no otra cosa (m). */
const APART = 0.15;
/** Entre el techo y un pretil, a menos de esto de los dos (m), sale un doble de la orilla del pretil. */
const CORNER = 0.35;
/**
 * Un doble de la orilla del techo o de un pretil: lo que flota por fuera, pegado a ella, sin pasar de `LEVEL` m por encima y con menos de
 * `FLAT` m de alto.
 */
const [LEVEL, FLAT] = [0.12, 0.35];
/** Las hojas que cuelgan a menos de esto del techo o del suelo no se ponen (m). */
const CLEAR = 1.2;
/** Lo que se aparta de una recta algo recto (m), como un cable o un poste. */
const STRAIGHT = 0.075;
/** Hasta dónde se baja un poste para llegar a lo que lo sostiene, y cuánto puede correrse a un lado por estar inclinado (m). */
const [JOIN, LEAN] = [1, 0.08];
/** Lo que tiene algo macizo encima a menos de esto (m) cuelga de ahí: es la punta de una hoja, no un poste. */
const HANG = 1;

const N = BRICK;

/**
 * Pone en `blocks` lo fino que les falta. `seen[b]`: las celdas del bloque `b` donde varias fotos ven algo, cada una `celda << 8 | voto`;
 * los 7 bits bajos del voto son la parte de las fotos que lo ven, y el 128 dice que son bastantes para empezar un pedazo. Da cuántos
 * pedazos puso, cuántos bajó hasta el techo o el suelo, y `has(x, y, z)`: si esa celda del campo es de uno. `under` y `shade`, lo de
 * `shaded`: cerca de cualquier cosa alta, y solo de las copas de los árboles. `top`: la superficie más alta de cada
 * columna (`topOf`).
 */
export function addThin(field, blocks, seen, voxel, under = null, shade = null, top = null) {
  const [nx, ny, nz] = field.size;
  const [X, Y, Z] = [nx * N, ny * N, nz * N];
  const outside = (x, y, z) => x < 0 || y < 0 || z < 0 || x >= X || y >= Y || z >= Z;
  // Con corrimientos en vez de divisiones: se pregunta millones de veces. BRICK es 64.
  const brickOf = (x, y, z) => field.at[(x >> 6) + nx * ((y >> 6) + ny * (z >> 6))];
  const placeOf = (x, y, z) => (x & 63) | ((y & 63) << 6) | ((z & 63) << 12);
  const solid = (x, y, z) => {
    if (outside(x, y, z)) return false;
    const b = brickOf(x, y, z);
    if (b < 0) return false;
    const v = blocks[b][placeOf(x, y, z)];
    return v !== -128 && v <= 0;
  };
  /** Las celdas que quedan a menos de `to` de otra en las 26 direcciones, y ella misma: [x, y, z] de cada una, de cerca a lejos. */
  const rays = (to) => {
    const all = new Map([["0,0,0", [0, 0, 0]]]);
    for (let r = 1; r <= to; r += 1) for (let w = -1; w <= 1; w += 1) for (let v = -1; v <= 1; v += 1) for (let u = -1; u <= 1; u += 1) {
      const s = r / (Math.hypot(u, v, w) || 1);
      const cell = [u, v, w].map((k) => Math.round(k * s) + 0);
      all.set(cell.join(), cell);
    }
    return { to, cells: Int32Array.from([...all.values()].flat()), steps: Int32Array.from(all.values(), ([u, v, w]) => u + N * (v + N * w)) };
  };
  /** Si hay una superficie en alguna de esas celdas alrededor de esta. */
  const near = (x, y, z, { to, cells, steps }) => {
    const [i, j, k] = [x & 63, y & 63, z & 63];
    if (i >= to && j >= to && k >= to && i + to < N && j + to < N && k + to < N) {
      // Todas caen en el mismo bloque.
      const b = brickOf(x, y, z);
      if (b < 0) return false;
      const block = blocks[b];
      const at = placeOf(x, y, z);
      for (let n = 0; n < steps.length; n += 1) {
        const v = block[at + steps[n]];
        if (v <= 0 && v !== -128) return true;
      }
      return false;
    }
    for (let n = 0; n < cells.length; n += 3) if (solid(x + cells[n], y + cells[n + 1], z + cells[n + 2])) return true;
    return false;
  };
  /** Si está en el rincón entre lo de abajo y algo igual de alto al lado: el doble de una orilla, que además no da más sombra. */
  const cornered = (x, y, z) => {
    const to = Math.round(CORNER / voxel);
    let under = false;
    for (let r = 1; r <= to && !under; r += 1) under = solid(x, y, z - r);
    if (!under) return false;
    const low = z - Math.round(0.08 / voxel);
    for (let v = -1; v <= 1; v += 1) for (let u = -1; u <= 1; u += 1) {
      const s = 1 / (Math.hypot(u, v) || 1);
      // Dos seguidas: una sola celda puede ser un granito.
      if (u || v) for (let r = 2; r <= to; r += 2) if (solid(Math.round(x + u * s * r), Math.round(y + v * s * r), low) && solid(Math.round(x + u * s * (r + 1)), Math.round(y + v * s * (r + 1)), low)) return true;
    }
    return false;
  };
  /** Si está pegada por fuera a la orilla de algo que llega hasta ahí. En un árbol es una hoja. */
  const outer = (x, y, z) => {
    if ((shade && !Number.isNaN(shade[y * X + x])) || top[y * X + x] > z - CORNER / voxel) return false;
    const to = Math.round(CORNER / voxel);
    for (let v = -1; v <= 1; v += 1) for (let u = -1; u <= 1; u += 1) {
      const s = 1 / (Math.hypot(u, v) || 1);
      if (u || v) for (let r = 2; r <= to; r += 1) {
        const [p, q] = [Math.round(x + u * s * r), Math.round(y + v * s * r)];
        const up = p >= 0 && q >= 0 && p < X && q < Y ? (top[q * X + p] - z) * voxel : NaN;
        if (up > -LEVEL && up < CORNER) return true;
      }
    }
    return false;
  };
  const [touching, apart] = [rays(Math.max(2, Math.ceil(TOUCHING / voxel))), rays(Math.round(APART / voxel))];

  // Se queda el centro de cada cosa: las celdas que llegan a la mitad de los votos de la mejor de su alrededor.
  let [xs, ys, zs, votes, count] = [new Uint16Array(65536), new Uint16Array(65536), new Uint16Array(65536), new Uint8Array(65536), 0];
  for (let b = 0; b < seen.length && count < MOST; b += 1) {
    const [i, j, k] = field.list[b];
    const [block, words] = [blocks[b], seen[b]];
    if (count + words.length > votes.length) [xs, ys, zs, votes] = [xs, ys, zs, votes].map((old) => {
      const more = new old.constructor(2 * (count + words.length));
      more.set(old);
      return more;
    });
    for (let n = 0; n < words.length; n += 1) {
      const at = words[n] >>> 8;
      const [x, y, z] = [i * N + (at & 63), j * N + ((at >> 6) & 63), k * N + (at >> 12)];
      // Lo que quedó sin medir está fuera de lo que se modela.
      if (block[at] === -128 || near(x, y, z, touching)) continue;
      xs[count] = x;
      ys[count] = y;
      zs[count] = z;
      votes[count] = words[n] & 255;
      count += 1;
    }
  }
  if (count >= MOST) count = 0;
  // El cuadro de cada celda, lo mejor de cada cuadro y lo mejor de su alrededor.
  const squares = tableOf(count);
  const [own, peak] = [new Int32Array(count), new Uint8Array(count)];
  const side = Uint16Array.from({ length: Math.max(X, Y, Z) }, (_, v) => Math.floor(v / PEAK) + 1);
  for (let n = 0; n < count; n += 1) {
    const s = squares.add(side[xs[n]], side[ys[n]], side[zs[n]]);
    own[n] = s;
    if ((votes[n] & 127) > peak[s]) peak[s] = votes[n] & 127;
  }
  const best = new Uint8Array(squares.size());
  for (let s = 0; s < best.length; s += 1) {
    const [x, y, z] = squares.at(s);
    for (let w = -1; w <= 1; w += 1) for (let v = -1; v <= 1; v += 1) for (let u = -1; u <= 1; u += 1) {
      const o = squares.find(x + u, y + v, z + w);
      if (o >= 0 && peak[o] > best[s]) best[s] = peak[o];
    }
  }
  /** Las celdas que se quedan. De aquí en adelante, una celda es su lugar en esta tabla. */
  const part = tableOf(count);
  const share = new Float64Array(count);
  /** Las que bastan para empezar un pedazo. */
  const strong = [];
  for (let n = 0; n < count; n += 1) {
    const mine = (votes[n] & 127) / best[own[n]];
    if (!(mine >= 0.35) || cornered(xs[n], ys[n], zs[n])) continue;
    const q = part.add(xs[n], ys[n], zs[n]);
    share[q] = mine;
    if (mine >= 0.5 && votes[n] & 128) strong.push(q);
  }
  const cellOf = part.at;

  /** Si cuelga de una copa a menos de `CLEAR` del techo o del suelo. */
  const wide = field.size[0] * N;
  const hanging = (x, y, z) => z < under[y * wide + x] + CLEAR / voxel;

  /** Si encima de la punta de arriba hay algo macizo, de lo que cuelga. */
  const hung = (cells) => {
    const { hi } = boxOf(cells, cellOf);
    const tip = cells.map(cellOf).filter((p) => p[2] >= hi[2] - 2);
    const [x, y] = [0, 1].map((c) => Math.round(tip.reduce((sum, p) => sum + p[c], 0) / tip.length));
    if (!shade || Number.isNaN(shade[y * X + x])) return false;
    for (let up = 2; up <= HANG / voxel; up += 2) {
      for (let v = -up; v <= up; v += 2) for (let u = -up; u <= up; u += 2) if (solid(x + u, y + v, hi[2] + up)) return true;
    }
    return false;
  };

  const done = new Uint8Array(part.size());
  const pieces = [];
  for (const first of strong) {
    if (done[first]) continue;
    const cells = [first];
    done[first] = 1;
    for (let i = 0; i < cells.length; i += 1) {
      const [x, y, z] = cellOf(cells[i]);
      for (let w = -1; w <= 1; w += 1) for (let v = -1; v <= 1; v += 1) for (let u = -1; u <= 1; u += 1) {
        const o = part.find(x + u, y + v, z + w);
        if (o < 0 || done[o] || share[o] < 0.5) continue;
        done[o] = 1;
        cells.push(o);
      }
    }
    if (cells.length * voxel ** 3 < LEAST || size(boxOf(cells, cellOf)) * voxel < TALL) continue;
    const free = cells.filter((q) => !near(...cellOf(q), apart));
    if (free.length < 0.25 * cells.length || size(boxOf(free, cellOf)) * voxel < TALL) continue;
    if (top) {
      const { lo, hi } = boxOf(cells, cellOf);
      if ((hi[2] - lo[2]) * voxel < FLAT && cells.filter((q) => outer(...cellOf(q))).length > 0.6 * cells.length) continue;
    }
    // Las puntas de las hojas se mueven con el viento: pegadas al techo salen como pedazos rotos. Un cable o un poste, no.
    const kept = under && (!straight(cells.map(cellOf), voxel) || hung(cells)) ? cells.filter((q) => !hanging(...cellOf(q))) : cells;
    if (kept.length === cells.length) pieces.push(cells);
    else if (kept.length * voxel ** 3 >= LEAST && size(boxOf(kept, cellOf)) * voxel >= TALL) pieces.push(kept);
  }

  /** Las celdas que se pusieron: las de la tabla y las que bajan de un poste. */
  const [taken, legs] = [new Uint8Array(part.size()), new Set()];
  const key = (x, y, z) => x + X * (y + Y * z);
  const put = (x, y, z, value) => {
    const b = outside(x, y, z) ? -1 : brickOf(x, y, z);
    if (b < 0) return false;
    const at = placeOf(x, y, z);
    if (blocks[b][at] === -128 || blocks[b][at] <= value) return false;
    blocks[b][at] = value;
    return true;
  };
  const level = (r) => Math.round(Math.max(-1, Math.min(1, (0.5 - r) * 2)) * 127);
  for (const cells of pieces) {
    for (const q of cells) {
      const [x, y, z] = cellOf(q);
      put(x, y, z, Math.min(-40, level(share[q])));
      taken[q] = 1;
      for (const [u, v, w] of BESIDE) {
        const o = part.find(x + u, y + v, z + w);
        if (o >= 0 && !done[o]) put(x + u, y + v, z + w, level(share[o]));
      }
    }
  }

  // Un poste no flota: lo que es más alto que ancho baja hasta lo que tenga debajo.
  let joined = 0;
  for (const cells of pieces) {
    const { lo, hi } = boxOf(cells, cellOf);
    const [wide, long, high] = hi.map((v, c) => v - lo[c] + 1);
    if (high < 1.5 * Math.max(wide, long) || high * voxel < TALL || hung(cells)) continue;
    const foot = cells.map(cellOf).filter((p) => p[2] <= lo[2] + 2);
    const [x, y] = [0, 1].map((c) => Math.round(foot.reduce((sum, p) => sum + p[c], 0) / foot.length));
    const base = below(x, y, lo[2]);
    if (!base) continue;
    joined += 1;
    const top = lo[2] + 2;
    for (let z = base[2]; z <= top; z += 1) {
      const s = (z - base[2]) / (top - base[2]);
      const [p, q] = [Math.round(base[0] + (x - base[0]) * s), Math.round(base[1] + (y - base[1]) * s)];
      for (let v = -1; v <= 1; v += 1) for (let u = -1; u <= 1; u += 1) if (put(p + u, q + v, z, u && v ? -20 : -127)) legs.add(key(p + u, q + v, z));
    }
  }

  /** Lo sólido más cercano debajo de una celda, contando que el poste puede estar un poco inclinado. */
  function below(x, y, from) {
    const side = Math.ceil(LEAN / voxel);
    for (let z = from - 1; z > 0 && z > from - JOIN / voxel; z -= 1) {
      let [best, at] = [side + 1, null];
      for (let v = -side; v <= side; v += 1) for (let u = -side; u <= side; u += 1) {
        const r = Math.hypot(u, v);
        if (r < best && solid(x + u, y + v, z)) [best, at] = [r, [x + u, y + v, z]];
      }
      if (at) return at;
    }
    return null;
  }

  return { pieces: pieces.length, joined, has: (x, y, z) => !outside(x, y, z) && (taken[part.find(x, y, z)] === 1 || legs.has(key(x, y, z))) };
}

/** Si es una sola línea recta y fina, como un cable o un poste. */
export function straight(cells, voxel) {
  const middle = [0, 1, 2].map((c) => cells.reduce((sum, p) => sum + p[c], 0) / cells.length);
  const S = [0, 0, 0, 0, 0, 0];
  for (const p of cells) {
    const [a, b, c] = p.map((v, k) => v - middle[k]);
    [a * a, b * b, c * c, a * b, a * c, b * c].forEach((v, k) => (S[k] += v / cells.length));
  }
  let way = [1, 1.1, 0.9];
  let long = 0;
  for (let turn = 0; turn < 40; turn += 1) {
    const [a, b, c] = way;
    const next = [S[0] * a + S[3] * b + S[4] * c, S[3] * a + S[1] * b + S[5] * c, S[4] * a + S[5] * b + S[2] * c];
    long = Math.hypot(...next);
    if (!long) return false;
    way = next.map((v) => v / long);
  }
  return Math.sqrt(Math.max(0, S[0] + S[1] + S[2] - long)) * voxel < STRAIGHT;
}

/** Las seis celdas que tocan a otra. */
const BESIDE = [[-1, 0, 0], [1, 0, 0], [0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1]];

/**
 * Dónde está cada celda de una lista de hasta `most`, para preguntar millones de veces si hay una: un `Map` tarda diez veces más.
 * `add(x, y, z)` la pone, si no estaba, y da su lugar en la lista; `find`, su lugar o -1; `at(n)`, sus [x, y, z].
 */
function tableOf(most) {
  const slots = 2 ** Math.ceil(Math.log2(most * 2 + 16));
  const mask = slots - 1;
  const place = new Int32Array(slots).fill(-1);
  const cells = new Int32Array(3 * most);
  let size = 0;
  // Las que están seguidas en x quedan seguidas en la tabla: casi siempre se pregunta por varias juntas.
  const slotOf = (x, y, z) => {
    let s = (x + (Math.imul(y, 0x9e3779b1) ^ Math.imul(z, 0x85ebca6b))) & mask;
    for (; place[s] >= 0; s = (s + 1) & mask) {
      const c = 3 * place[s];
      if (cells[c] === x && cells[c + 1] === y && cells[c + 2] === z) break;
    }
    return s;
  };
  return {
    size: () => size,
    find: (x, y, z) => place[slotOf(x, y, z)],
    at: (n) => [cells[3 * n], cells[3 * n + 1], cells[3 * n + 2]],
    add(x, y, z) {
      const s = slotOf(x, y, z);
      if (place[s] < 0) {
        cells[3 * size] = x;
        cells[3 * size + 1] = y;
        cells[3 * size + 2] = z;
        place[s] = size;
        size += 1;
      }
      return place[s];
    },
  };
}

function boxOf(cells, cellOf) {
  const [lo, hi] = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]];
  for (const q of cells) {
    const p = cellOf(q);
    for (let c = 0; c < 3; c += 1) {
      if (p[c] < lo[c]) lo[c] = p[c];
      if (p[c] > hi[c]) hi[c] = p[c];
    }
  }
  return { lo, hi };
}

/** De punta a punta de una caja, en celdas. */
function size({ lo, hi }) {
  return Math.hypot(...hi.map((v, c) => v - lo[c] + 1));
}
