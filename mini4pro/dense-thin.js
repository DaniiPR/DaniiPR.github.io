// Lo fino: antenas, postes, tubos, verjas y hojas. Las fotos de lado sí los miden, pero al juntar todas las fotos los borran los rayos
// que pasan por el lado o por encima. dense-gpu.js cuenta aparte, celda por celda, cuántas fotos ven algo ahí y cuántas ven más
// lejos; aquí se escoge lo que de verdad es una cosa y se pone en los bloques. Sin DOM.
import { BRICK } from "./dense-gpu.js?v=20261227f";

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
 * `shaded`: cerca de cualquier cosa alta, y solo de las copas de los árboles.
 */
export function addThin(field, blocks, seen, voxel, under = null, shade = null) {
  const [nx, ny, nz] = field.size;
  const [X, Y, Z] = [nx * N, ny * N, nz * N];
  const key = (x, y, z) => x + X * (y + Y * z);
  const cellOf = (q) => [q % X, Math.floor(q / X) % Y, Math.floor(q / X / Y)];
  const outside = (x, y, z) => x < 0 || y < 0 || z < 0 || x >= X || y >= Y || z >= Z;
  const brickOf = (x, y, z) => field.at[Math.floor(x / N) + nx * (Math.floor(y / N) + ny * Math.floor(z / N))];
  const placeOf = (x, y, z) => (x % N) + N * ((y % N) + N * (z % N));
  const solid = (x, y, z) => {
    if (outside(x, y, z)) return false;
    const b = brickOf(x, y, z);
    if (b < 0) return false;
    const v = blocks[b][placeOf(x, y, z)];
    return v !== -128 && v <= 0;
  };
  /** Si hay una superficie a menos de `to` celdas, mirando en las 26 direcciones. */
  const near = (x, y, z, to) => {
    for (let w = -1; w <= 1; w += 1) for (let v = -1; v <= 1; v += 1) for (let u = -1; u <= 1; u += 1) {
      const s = 1 / (Math.hypot(u, v, w) || 1);
      for (let r = 1; r <= to; r += 1) if (solid(Math.round(x + u * s * r), Math.round(y + v * s * r), Math.round(z + w * s * r))) return true;
    }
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
  const [touching, apart] = [Math.max(2, Math.ceil(TOUCHING / voxel)), Math.round(APART / voxel)];

  // Se queda el centro de cada cosa: las celdas que llegan a la mitad de los votos de la mejor de su alrededor.
  const votes = new Map();
  const peaks = new Map();
  const [cx, cy] = [Math.ceil(X / PEAK) + 2, Math.ceil(Y / PEAK) + 2];
  const square = (x, y, z) => Math.floor(x / PEAK) + 1 + cx * (Math.floor(y / PEAK) + 1 + cy * (Math.floor(z / PEAK) + 1));
  for (let b = 0; b < seen.length && votes.size < MOST; b += 1) {
    const [i, j, k] = field.list[b];
    for (const word of seen[b]) {
      const at = word >>> 8;
      const [x, y, z] = [i * N + (at % N), j * N + (Math.floor(at / N) % N), k * N + Math.floor(at / N / N)];
      // Lo que quedó sin medir está fuera de lo que se modela.
      if (blocks[b][at] === -128 || near(x, y, z, touching)) continue;
      votes.set(key(x, y, z), word & 255);
      const c = square(x, y, z);
      if ((peaks.get(c) || 0) < (word & 127)) peaks.set(c, word & 127);
    }
  }
  const part = new Map();
  if (votes.size < MOST) for (const [q, vote] of votes) {
    const c = square(...cellOf(q));
    let most = 0;
    for (let w = -1; w <= 1; w += 1) for (let v = -1; v <= 1; v += 1) for (let u = -1; u <= 1; u += 1) most = Math.max(most, peaks.get(c + u + cx * (v + cy * w)) || 0);
    if ((vote & 127) / most >= 0.35 && !cornered(...cellOf(q))) part.set(q, (vote & 127) / most);
  }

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

  const done = new Set();
  const pieces = [];
  for (const [first, r] of part) {
    if (r < 0.5 || !(votes.get(first) & 128) || done.has(first)) continue;
    const cells = [first];
    done.add(first);
    for (let i = 0; i < cells.length; i += 1) {
      for (let w = -1; w <= 1; w += 1) for (let v = -1; v <= 1; v += 1) for (let u = -1; u <= 1; u += 1) {
        const o = cells[i] + u + X * (v + Y * w);
        if (done.has(o) || !(part.get(o) >= 0.5)) continue;
        done.add(o);
        cells.push(o);
      }
    }
    if (cells.length * voxel ** 3 < LEAST || size(boxOf(cells, cellOf)) * voxel < TALL) continue;
    const free = cells.filter((q) => !near(...cellOf(q), apart));
    if (free.length < 0.25 * cells.length || size(boxOf(free, cellOf)) * voxel < TALL) continue;
    // Las puntas de las hojas se mueven con el viento: pegadas al techo salen como pedazos rotos. Un cable o un poste, no.
    const kept = under && (!straight(cells.map(cellOf), voxel) || hung(cells)) ? cells.filter((q) => !hanging(...cellOf(q))) : cells;
    if (kept.length === cells.length) pieces.push(cells);
    else if (kept.length * voxel ** 3 >= LEAST && size(boxOf(kept, cellOf)) * voxel >= TALL) pieces.push(kept);
  }

  const taken = new Set();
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
      put(...cellOf(q), Math.min(-40, level(part.get(q))));
      taken.add(q);
      for (const o of [q - 1, q + 1, q - X, q + X, q - X * Y, q + X * Y]) if (!done.has(o) && part.has(o)) put(...cellOf(o), level(part.get(o)));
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
      for (let v = -1; v <= 1; v += 1) for (let u = -1; u <= 1; u += 1) if (put(p + u, q + v, z, u && v ? -20 : -127)) taken.add(key(p + u, q + v, z));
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

  return { pieces: pieces.length, joined, has: (x, y, z) => !outside(x, y, z) && taken.has(key(x, y, z)) };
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

function boxOf(cells, cellOf) {
  const [lo, hi] = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]];
  for (const q of cells) cellOf(q).forEach((v, c) => ([lo[c], hi[c]] = [Math.min(lo[c], v), Math.max(hi[c], v)]));
  return { lo, hi };
}

/** De punta a punta de una caja, en celdas. */
function size({ lo, hi }) {
  return Math.hypot(...hi.map((v, c) => v - lo[c] + 1));
}
