// Los edificios y los árboles de alrededor, sacados de un mapa de alturas: la altura de lo más alto
// («top») y la del suelo («floor») en cada celda. Sin DOM: corre igual en la web, en la app y en Node.
//
// Los edificios salen con paredes rectas y el techo con su altura e inclinación; los árboles, como
// una copa. Coordenadas: metros hacia el este (x) y hacia el sur (y) desde la esquina noroeste.

/** Lo que mide menos que esto sobre el suelo no es un edificio ni un árbol (carros, verjas), en metros. */
const LOWEST = 2;
/** Cuánto se puede apartar un techo de un plano, en metros. */
const FLAT = 0.12;
const NEAR_PLANE = 0.18;
/** El techo más chico que cuenta como edificio, y como pedazo de uno, en m². */
const LEAST_ROOF = 12;
const LEAST_PART = 4;
/** La copa más chica que se dibuja, en m² (menos que eso suelen ser postes y cables). */
const LEAST_TREE = 4;

const NEXT = [[1, 0], [-1, 0], [0, 1], [0, -1]];

/** En cada celda, el plano de la ventana cercana que mejor le cae: aplana el ruido sin redondear los bordes. */
function facets({ top, width, height, cell }) {
  const n = width * height;
  const reach = Math.max(1, Math.round(1 / cell));
  const side = 2 * reach + 1;
  const count = side * side;
  let spread = 0;
  for (let d = -reach; d <= reach; d++) spread += d * d * side;
  const [mean, slopeX, slopeY, error] = [0, 1, 2, 3].map(() => new Float32Array(n));
  error.fill(Infinity);
  for (let j = reach; j < height - reach; j++) {
    for (let i = reach; i < width - reach; i++) {
      const k = j * width + i;
      const z0 = top[k];
      let [s, sx, sy, ss] = [0, 0, 0, 0];
      for (let b = -reach; b <= reach; b++) {
        for (let a = -reach; a <= reach; a++) {
          const z = top[k + b * width + a] - z0;
          s += z;
          sx += a * z;
          sy += b * z;
          ss += z * z;
        }
      }
      const [gx, gy] = [sx / spread, sy / spread];
      mean[k] = z0 + s / count;
      slopeX[k] = gx;
      slopeY[k] = gy;
      error[k] = Math.sqrt(Math.max(0, (ss - (s * s) / count - (gx * gx + gy * gy) * spread) / count));
    }
  }
  const best = { z: new Float32Array(n), sx: new Float32Array(n), sy: new Float32Array(n), error: new Float32Array(n).fill(Infinity) };
  for (let j = 0; j < height; j++) {
    for (let i = 0; i < width; i++) {
      const k = j * width + i;
      best.z[k] = top[k];
      for (let b = Math.max(0, j - reach); b <= Math.min(height - 1, j + reach); b++) {
        for (let a = Math.max(0, i - reach); a <= Math.min(width - 1, i + reach); a++) {
          const w = b * width + a;
          if (error[w] >= best.error[k]) continue;
          const z = mean[w] + slopeX[w] * (i - a) + slopeY[w] * (j - b);
          if (Math.abs(z - top[k]) > 2 * FLAT) continue;
          best.error[k] = error[w];
          best.z[k] = z;
          best.sx[k] = slopeX[w] / cell;
          best.sy[k] = slopeY[w] / cell;
        }
      }
    }
  }
  return best;
}

/** El plano z = a + b·x + c·y que mejor pasa por esas celdas (x, y en metros desde `x0`, `y0`). */
function fitPlane(cells, z, width, cell) {
  let [n, mx, my, mz] = [cells.length, 0, 0, 0];
  for (const k of cells) {
    mx += k % width;
    my += Math.floor(k / width);
    mz += z[k];
  }
  mx /= n;
  my /= n;
  mz /= n;
  let [xx, xy, yy, xz, yz] = [1e-6, 0, 1e-6, 0, 0];
  for (const k of cells) {
    const [x, y, h] = [(k % width) - mx, Math.floor(k / width) - my, z[k] - mz];
    xx += x * x;
    xy += x * y;
    yy += y * y;
    xz += x * h;
    yz += y * h;
  }
  const d = xx * yy - xy * xy;
  const [b, c] = d > 1e-3 ? [(xz * yy - yz * xy) / d / cell, (yz * xx - xz * xy) / d / cell] : [0, 0];
  const [x0, y0] = [(mx + 0.5) * cell, (my + 0.5) * cell];
  return { x0, y0, z0: mz, b, c, at: (x, y) => mz + b * (x - x0) + c * (y - y0) };
}

/** Los pedazos planos de techo: `labels` por celda (−1: ninguno) y el plano de cada uno. */
function roofPieces(grid, best) {
  const { top, floor, width, height, cell } = grid;
  const n = width * height;
  const labels = new Int32Array(n).fill(-1);
  const seeds = [];
  for (let k = 0; k < n; k++) if (best.error[k] < FLAT && top[k] - floor[k] > LOWEST && Math.hypot(best.sx[k], best.sy[k]) < 1) seeds.push(k);
  const usable = new Uint8Array(n);
  for (const k of seeds) usable[k] = 1;
  seeds.sort((a, b) => best.error[a] - best.error[b]);
  const pieces = [];
  for (const seed of seeds) {
    if (labels[seed] !== -1) continue;
    const id = pieces.length;
    const cells = [seed];
    labels[seed] = id;
    const [sx0, sy0] = [((seed % width) + 0.5) * cell, (Math.floor(seed / width) + 0.5) * cell];
    let plane = { b: best.sx[seed], c: best.sy[seed], at: (x, y) => best.z[seed] + best.sx[seed] * (x - sx0) + best.sy[seed] * (y - sy0) };
    let refit = 8;
    for (let q = 0; q < cells.length; q++) {
      const k = cells[q];
      const [i, j] = [k % width, Math.floor(k / width)];
      for (const [a, b] of NEXT) {
        const [u, v] = [i + a, j + b];
        if (u < 0 || v < 0 || u >= width || v >= height) continue;
        const w = v * width + u;
        if (!usable[w] || labels[w] !== -1) continue;
        if (Math.abs(best.z[w] - plane.at((u + 0.5) * cell, (v + 0.5) * cell)) > NEAR_PLANE) continue;
        if (Math.hypot(best.sx[w] - plane.b, best.sy[w] - plane.c) > 0.2) continue;
        labels[w] = id;
        cells.push(w);
      }
      if (cells.length >= refit) {
        plane = fitPlane(cells, best.z, width, cell);
        refit = Math.ceil(cells.length * 1.5);
      }
    }
    pieces.push({ cells, area: cells.length * cell * cell });
  }
  return { labels, pieces };
}

/** Junta las celdas vecinas que cumplen `inside(k)`: una lista de celdas por grupo. */
function groups(width, height, inside) {
  const seen = new Uint8Array(width * height);
  const found = [];
  for (let s = 0; s < seen.length; s++) {
    if (seen[s] || !inside(s)) continue;
    const cells = [s];
    seen[s] = 1;
    for (let q = 0; q < cells.length; q++) {
      const [i, j] = [cells[q] % width, Math.floor(cells[q] / width)];
      for (const [a, b] of NEXT) {
        const [u, v] = [i + a, j + b];
        if (u < 0 || v < 0 || u >= width || v >= height) continue;
        const w = v * width + u;
        if (seen[w] || !inside(w)) continue;
        seen[w] = 1;
        cells.push(w);
      }
    }
    found.push(cells);
  }
  return found;
}

/** Hacia dónde está girado un edificio (0 a 90°, en radianes): con ese giro, sus bordes caen en pocas líneas. */
function heading(border) {
  let [best, angle] = [-1, 0];
  const score = (t) => {
    const [c, s] = [Math.cos(t), Math.sin(t)];
    const bins = new Map();
    for (const [x, y] of border) {
      for (const [axis, v] of [[0, x * c + y * s], [1, -x * s + y * c]]) {
        const f = v / 0.5;
        const i = Math.floor(f);
        const at = (key, w) => bins.set(key, (bins.get(key) ?? 0) + w);
        at(2 * i + axis, 1 - (f - i));
        at(2 * (i + 1) + axis, f - i);
      }
    }
    let sum = 0;
    for (const v of bins.values()) sum += v * v;
    return sum;
  };
  const tryAt = (t) => {
    const s = score(t);
    if (s > best) [best, angle] = [s, t];
  };
  for (let d = 0; d < 90; d += 2) tryAt((d * Math.PI) / 180);
  const near = angle;
  for (let d = -2; d <= 2; d += 0.25) tryAt(near + (d * Math.PI) / 180);
  return angle;
}

/** Las líneas donde cambia el techo a lo largo de un eje: las más largas primero, y ninguna pegada a otra. */
function snapLines(profile, step, least, apart) {
  const left = Float64Array.from(profile);
  const span = Math.max(1, Math.round(apart / 2 / step));
  const lines = [];
  for (;;) {
    let [best, at] = [0, -1];
    for (let i = 0; i < left.length; i++) {
      let sum = 0;
      for (let k = Math.max(0, i - span); k <= Math.min(left.length - 1, i + span); k++) sum += left[k];
      if (sum > best + 1e-9) [best, at] = [sum, i];
    }
    if (at < 0 || best * step < least) break;
    let [sum, mid] = [0, 0];
    for (let k = Math.max(0, at - span); k <= Math.min(left.length - 1, at + span); k++) {
      sum += left[k];
      mid += left[k] * k;
      left[k] = 0;
    }
    const line = mid / sum;
    if (lines.every((l) => Math.abs(l - line) * step > apart * 0.8)) lines.push(line);
  }
  return lines.sort((a, b) => a - b);
}

/**
 * Un edificio con bordes rectos: rectángulos (en su propio giro) con el plano del techo de cada uno.
 * `owner(x, y)` da el pedazo de techo en un punto, o −1.
 */
function squareUp(cells, width, cell, owner, inset) {
  const inGroup = new Set(cells);
  const border = [];
  for (const k of cells) {
    const [i, j] = [k % width, Math.floor(k / width)];
    for (const [a, b] of NEXT) if (!inGroup.has(k + a + b * width)) border.push([(i + 0.5 + a / 2) * cell, (j + 0.5 + b / 2) * cell]);
  }
  const angle = heading(border);
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  let [u0, v0, u1, v1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of border) {
    const [u, v] = [x * c + y * s, -x * s + y * c];
    [u0, v0, u1, v1] = [Math.min(u0, u), Math.min(v0, v), Math.max(u1, u), Math.max(v1, v)];
  }
  const step = Math.min(0.5, cell / 2);
  u0 -= 1;
  v0 -= 1;
  const [nu, nv] = [Math.ceil((u1 + 1 - u0) / step), Math.ceil((v1 + 1 - v0) / step)];
  const fine = new Int32Array(nu * nv);
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      const [u, v] = [u0 + (i + 0.5) * step, v0 + (j + 0.5) * step];
      fine[j * nu + i] = owner(u * c - v * s, u * s + v * c);
    }
  }
  const [alongU, alongV] = [new Float64Array(nu + 1), new Float64Array(nv + 1)];
  // Los bordes de afuera mandan sobre los de un nivel con otro.
  const weight = (a, b) => (a === b ? 0 : a < 0 || b < 0 ? 1 : 0.6);
  for (let j = 0; j < nv; j++) for (let i = 1; i < nu; i++) alongU[i] += weight(fine[j * nu + i - 1], fine[j * nu + i]);
  for (let j = 1; j < nv; j++) for (let i = 0; i < nu; i++) alongV[j] += weight(fine[(j - 1) * nu + i], fine[j * nu + i]);
  const us = snapLines(alongU, step, 2, 1.2);
  const vs = snapLines(alongV, step, 2, 1.2);
  if (us.length < 2 || vs.length < 2) return null;
  // Cada cuadro entre líneas es del pedazo que más lo cubre.
  const [cols, rows] = [us.length - 1, vs.length - 1];
  const table = new Int32Array(cols * rows).fill(-1);
  for (let r = 0; r < rows; r++) {
    for (let q = 0; q < cols; q++) {
      const votes = new Map();
      let total = 0;
      for (let j = Math.round(vs[r]); j < Math.round(vs[r + 1]); j++) {
        for (let i = Math.round(us[q]); i < Math.round(us[q + 1]); i++) {
          const id = fine[j * nu + i];
          votes.set(id, (votes.get(id) ?? 0) + 1);
          total++;
        }
      }
      const outside = votes.get(-1) ?? 0;
      if (!total || outside > total / 2) continue;
      votes.delete(-1);
      table[r * cols + q] = [...votes].sort((a, b) => b[1] - a[1])[0][0];
    }
  }
  // Un mapa de «lo más alto por celda» ensancha el techo: se le quita a los bordes de afuera.
  const trim = (lines, count, at) =>
    lines.map((line, i) => {
      let [grows, shrinks] = [0, 0];
      for (let k = 0; k < count; k++) {
        const [before, after] = [i > 0 ? at(i - 1, k) : -1, i < lines.length - 1 ? at(i, k) : -1];
        if (before < 0 && after >= 0) grows++;
        if (before >= 0 && after < 0) shrinks++;
      }
      return line * step + (grows > shrinks ? inset : shrinks > grows ? -inset : 0);
    });
  const U = trim(us, rows, (q, r) => table[r * cols + q]).map((v) => v + u0);
  const V = trim(vs, cols, (r, q) => table[r * cols + q]).map((v) => v + v0);
  return { cols, rows, table, U, V, angle, toXY: (u, v) => [u * c - v * s, u * s + v * c] };
}

/** El techo y las paredes de un edificio ya enderezado, en triángulos con su normal. */
function raise(shape, planes, floorAt, out) {
  const { cols, rows, table, U, V, toXY, angle } = shape;
  const at = (q, r) => (q < 0 || r < 0 || q >= cols || r >= rows ? -1 : table[r * cols + q]);
  const roofZ = (id, x, y) => planes.get(id).at(x, y);
  // Techo: rectángulos lo más grandes posible.
  const used = new Uint8Array(cols * rows);
  for (let r = 0; r < rows; r++) {
    for (let q = 0; q < cols; q++) {
      const id = at(q, r);
      if (id < 0 || used[r * cols + q]) continue;
      let q1 = q + 1;
      while (q1 < cols && at(q1, r) === id && !used[r * cols + q1]) q1++;
      let r1 = r + 1;
      const full = (row) => {
        for (let k = q; k < q1; k++) if (at(k, row) !== id || used[row * cols + k]) return false;
        return true;
      };
      while (r1 < rows && full(r1)) r1++;
      for (let b = r; b < r1; b++) for (let a = q; a < q1; a++) used[b * cols + a] = 1;
      const p = [[U[q], V[r]], [U[q], V[r1]], [U[q1], V[r1]], [U[q1], V[r]]].map(([u, v]) => {
        const [x, y] = toXY(u, v);
        return [x, y, roofZ(id, x, y)];
      });
      out.roof.push(...p[0], ...p[1], ...p[2], ...p[0], ...p[2], ...p[3]);
    }
  }
  // Paredes: donde un lado es más alto que el otro, hasta el suelo o hasta el techo vecino.
  const wall = (a, b, idA, idB, normal) => {
    const [pa, pb] = [toXY(...a), toXY(...b)];
    const z = (id, [x, y]) => (id < 0 ? floorAt(x, y) - 0.3 : roofZ(id, x, y));
    const [a0, a1, b0, b1] = [z(idA, pa), z(idB, pa), z(idA, pb), z(idB, pb)];
    if (Math.abs(a0 - a1) < 0.05 && Math.abs(b0 - b1) < 0.05) return;
    const [aLow, aHigh, bLow, bHigh] = [Math.min(a0, a1), Math.max(a0, a1), Math.min(b0, b1), Math.max(b0, b1)];
    out.wall.push(...pa, aLow, ...pb, bLow, ...pa, aHigh, ...pa, aHigh, ...pb, bLow, ...pb, bHigh);
    const facing = a0 + b0 > a1 + b1 ? normal : normal + Math.PI;
    for (let i = 0; i < 6; i++) out.facing.push(facing);
    out.edge.push(...pa, aHigh, ...pb, bHigh);
    if (idA < 0 || idB < 0) out.outline.push([...pa, ...pb]);
  };
  const run = (count, sides, emit) => {
    for (let k = 0; k < count; ) {
      const [a, b] = sides(k);
      let e = k + 1;
      while (e < count && sides(e)[0] === a && sides(e)[1] === b) e++;
      if (a !== b) emit(k, e, a, b);
      k = e;
    }
  };
  for (let q = 0; q <= cols; q++) run(rows, (r) => [at(q - 1, r), at(q, r)], (r0, r1, a, b) => wall([U[q], V[r0]], [U[q], V[r1]], a, b, angle));
  for (let r = 0; r <= rows; r++) run(cols, (q) => [at(q, r - 1), at(q, r)], (q0, q1, a, b) => wall([U[q0], V[r]], [U[q1], V[r]], a, b, angle + Math.PI / 2));
}

/**
 * Los edificios y los árboles de `grid` = { top, floor, width, height, cell }. Con `peaks` (cada
 * celda trae lo más alto que tocó, como los mapas del USGS) los techos se encogen media celda.
 */
export function surroundings(grid, { peaks = true } = {}) {
  const { top, floor, width, height, cell } = grid;
  const n = width * height;
  const best = facets(grid);
  const { labels, pieces } = roofPieces(grid, best);
  const big = pieces.map((p) => p.area >= LEAST_ROOF);
  const part = pieces.map((p, i) => big[i] || p.area >= LEAST_PART);
  // Los pedazos chicos solo cuentan pegados a uno grande.
  for (const cells of groups(width, height, (k) => labels[k] >= 0 && part[labels[k]])) {
    if (!cells.some((k) => big[labels[k]])) for (const k of cells) labels[k] = -1;
  }
  for (let k = 0; k < n; k++) if (labels[k] >= 0 && !part[labels[k]]) labels[k] = -1;

  // El borde del techo no cae en ningún plano: se lo queda el pedazo de al lado que esté a su altura.
  const tall = (k) => top[k] - floor[k] > LOWEST;
  const planes = new Map();
  const byPiece = new Map();
  for (let k = 0; k < n; k++) if (labels[k] >= 0) (byPiece.get(labels[k]) ?? byPiece.set(labels[k], []).get(labels[k])).push(k);
  for (const [id, cells] of byPiece) planes.set(id, fitPlane(cells, best.z, width, cell));
  for (let round = 0; round < Math.max(1, Math.round(1 / cell)); round++) {
    const add = [];
    for (let j = 1; j < height - 1; j++) {
      for (let i = 1; i < width - 1; i++) {
        const k = j * width + i;
        if (labels[k] >= 0 || !tall(k)) continue;
        for (const [a, b] of NEXT) {
          const id = labels[k + a + b * width];
          if (id >= 0 && Math.abs(top[k] - planes.get(id).at((i + 0.5) * cell, (j + 0.5) * cell)) < 0.5) {
            add.push([k, id]);
            break;
          }
        }
      }
    }
    for (const [k, id] of add) labels[k] = id;
  }
  // Lo que sobresale de un techo (tanques, calentadores, aires, un segundo piso chico) también es del edificio.
  for (const cells of groups(width, height, (k) => labels[k] < 0 && tall(k))) {
    if (cells.length * cell * cell > 30) continue;
    const mine = new Set(cells);
    const around = new Map();
    let [border, touching] = [0, 0];
    for (const k of cells) for (const [a, b] of NEXT) {
      const w = k + a + b * width;
      if (mine.has(w)) continue;
      border++;
      const id = labels[w] ?? -1;
      if (id < 0) continue;
      touching++;
      around.set(id, (around.get(id) ?? 0) + 1);
    }
    if (touching < 0.5 * border) continue;
    const id = [...around].sort((a, b) => b[1] - a[1])[0][0];
    const over = cells.map((k) => top[k] - planes.get(id).at(((k % width) + 0.5) * cell, (Math.floor(k / width) + 0.5) * cell)).sort((a, b) => a - b);
    if (over[over.length >> 1] < 3) for (const k of cells) labels[k] = id;
  }

  const buildings = [];
  const covered = new Uint8Array(n);
  const floorAt = (x, y) => floor[Math.min(height - 1, Math.max(0, Math.floor(y / cell))) * width + Math.min(width - 1, Math.max(0, Math.floor(x / cell)))];
  for (const cells of groups(width, height, (k) => labels[k] >= 0)) {
    const size = cells.length * cell * cell;
    if (size < LEAST_ROOF) continue;
    const mine = new Set(cells);
    // Uno chico y suelto tiene que ser bien plano: si no, es una mata.
    if (size < 30 && cells.reduce((t, k) => t + Math.min(0.3, best.error[k]), 0) / cells.length > 0.07) continue;
    // Un pedazo plano dentro de una copa no es un techo: tiene ramas a su altura alrededor.
    if (size < 80) {
      let [around, leaves] = [0, 0];
      for (const k of cells) for (const [a, b] of NEXT) {
        const w = k + a + b * width;
        if (mine.has(w)) continue;
        around++;
        if (labels[w] < 0 && top[w] - floor[w] > Math.max(LOWEST, 0.6 * (top[k] - floor[k]))) leaves++;
      }
      if (leaves > 0.4 * around) continue;
    }
    const owner = (x, y) => {
      const [i, j] = [Math.floor(x / cell), Math.floor(y / cell)];
      const k = j * width + i;
      return i >= 0 && j >= 0 && i < width && j < height && mine.has(k) ? labels[k] : -1;
    };
    const shape = squareUp(cells, width, cell, owner, peaks ? cell / 2 : 0);
    if (!shape) continue;
    const out = { roof: [], wall: [], facing: [], edge: [], outline: [] };
    raise(shape, planes, floorAt, out);
    if (!out.roof.length) continue;
    let area = 0;
    for (let i = 0; i < out.roof.length; i += 9) {
      const p = out.roof;
      area += Math.abs((p[i + 3] - p[i]) * (p[i + 7] - p[i + 1]) - (p[i + 6] - p[i]) * (p[i + 4] - p[i + 1])) / 2;
    }
    const branches = extras(cells, grid, labels, planes, shape, out);
    const heights = cells.map((k) => top[k] - floor[k]).sort((a, b) => a - b);
    buildings.push({ ...out, area, height: heights[heights.length >> 1], cells: cells.length });
    for (const k of cells) {
      if (branches.has(k)) continue;
      covered[k] = 1;
      const [i, j] = [k % width, Math.floor(k / width)];
      for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) if (i + a >= 0 && i + a < width && j + b >= 0 && j + b < height && !branches.has(k + a + b * width) && top[k + a + b * width] < top[k] + 1) covered[k + a + b * width] = 1;
    }
  }
  return { buildings, trees: canopy(grid, (k) => !covered[k] && tall(k)) };
}

/** Cada cuánto se guarda la altura de los techos en `roofMap`, en metros. */
const ROOF_STEP = 0.5;

/** La altura de los techos de `buildings`, tal como se dibujan: `roofAt(x, y)`, o null donde no hay ninguno. */
export function roofMap(buildings, { width, height, cell }) {
  const [w, h] = [Math.ceil((width * cell) / ROOF_STEP), Math.ceil((height * cell) / ROOF_STEP)];
  const highest = new Float32Array(w * h).fill(-Infinity);
  const span = (a, b, c, most) => [Math.max(0, Math.floor(Math.min(a, b, c) / ROOF_STEP)), Math.min(most - 1, Math.floor(Math.max(a, b, c) / ROOF_STEP))];
  for (const { roof } of buildings) {
    for (let n = 0; n < roof.length; n += 9) {
      const [ax, ay, az, bx, by, bz, cx, cy, cz] = roof.slice(n, n + 9);
      const d = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
      if (Math.abs(d) < 1e-9) continue;
      const [i0, i1] = span(ax, bx, cx, w);
      const [j0, j1] = span(ay, by, cy, h);
      for (let j = j0; j <= j1; j++) {
        for (let i = i0; i <= i1; i++) {
          const [x, y] = [(i + 0.5) * ROOF_STEP - cx, (j + 0.5) * ROOF_STEP - cy];
          const p = ((by - cy) * x + (cx - bx) * y) / d;
          const q = ((cy - ay) * x + (ax - cx) * y) / d;
          if (p < -1e-6 || q < -1e-6 || p + q > 1 + 1e-6) continue;
          highest[j * w + i] = Math.max(highest[j * w + i], p * az + q * bz + (1 - p - q) * cz);
        }
      }
    }
  }
  return (x, y) => {
    const [i, j] = [Math.floor(x / ROOF_STEP), Math.floor(y / ROOF_STEP)];
    const z = i >= 0 && j >= 0 && i < w && j < h ? highest[j * w + i] : -Infinity;
    return z === -Infinity ? null : z;
  };
}

/** Cajas para lo que hay sobre el techo: tanques, calentadores, aires. Devuelve las celdas de ramas que le caen encima. */
function extras(cells, { top, width, height, cell }, labels, planes, { angle }, out) {
  const over = new Map();
  for (const k of cells) {
    const d = top[k] - planes.get(labels[k]).at(((k % width) + 0.5) * cell, (Math.floor(k / width) + 0.5) * cell);
    if (d > 0.6 && d < 4) over.set(k, d);
  }
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  const branches = new Set();
  for (const group of groups(width, height, (k) => over.has(k))) {
    const area = group.length * cell * cell;
    const lifts = group.map((k) => over.get(k)).sort((a, b) => a - b);
    // Un tanque es parejo; una rama sube y baja.
    if (lifts[Math.floor(lifts.length * 0.9)] - lifts[Math.floor(lifts.length * 0.2)] > 1.1 || lifts[lifts.length >> 1] > 2.6) {
      for (const k of group) branches.add(k);
      continue;
    }
    if (area < 1.5 || area > 40) continue;
    const uv = group.map((k) => {
      const [x, y] = [((k % width) + 0.5) * cell, (Math.floor(k / width) + 0.5) * cell];
      return [x * c + y * s, -x * s + y * c];
    });
    const mid = [0, 1].map((a) => uv.reduce((t, p) => t + p[a], 0) / uv.length);
    // Un rectángulo del mismo tamaño y proporción que las celdas.
    const spread = [0, 1].map((a) => Math.sqrt(uv.reduce((t, p) => t + (p[a] - mid[a]) ** 2, 0) / uv.length + (cell * cell) / 12));
    const grow = Math.sqrt(area / (spread[0] * spread[1])) * (cell >= 1 ? 0.4 : 0.5);
    const [hu, hv] = spread.map((v) => v * grow);
    const lift = lifts[Math.floor(lifts.length * 0.6)];
    const base = planes.get(labels[group[0]]);
    const corners = [[-hu, -hv], [-hu, hv], [hu, hv], [hu, -hv]].map(([a, b]) => {
      const [u, v] = [mid[0] + a, mid[1] + b];
      const [x, y] = [u * c - v * s, u * s + v * c];
      return [x, y, base.at(x, y)];
    });
    const high = corners.map(([x, y, z]) => [x, y, z + lift]);
    out.roof.push(...high[0], ...high[1], ...high[2], ...high[0], ...high[2], ...high[3]);
    corners.forEach((p, i) => {
      const [q, j] = [corners[(i + 1) % 4], (i + 1) % 4];
      out.wall.push(...p, ...q, ...high[i], ...high[i], ...q, ...high[j]);
      for (let n = 0; n < 6; n++) out.facing.push(angle + [Math.PI, Math.PI / 2, 0, -Math.PI / 2][i]);
      out.edge.push(...high[i], ...high[j]);
    });
  }
  return branches;
}

/** Las copas: una superficie que baja hacia el borde, y su falda hasta el suelo. */
function canopy({ top, floor, width, height, cell }, inside) {
  const mask = new Uint8Array(width * height);
  for (const cells of groups(width, height, inside)) if (cells.length * cell * cell >= LEAST_TREE) for (const k of cells) mask[k] = 1;
  const at = (i, j) => i >= 0 && j >= 0 && i < width && j < height && mask[j * width + i] === 1;
  // Sin las puntas sueltas: cada celda, con el promedio de sus vecinas de la copa.
  const smooth = Float32Array.from(top);
  for (let j = 0; j < height; j++) {
    for (let i = 0; i < width; i++) {
      if (!at(i, j)) continue;
      let [sum, count] = [0, 0];
      for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) if (at(i + a, j + b)) [sum, count] = [sum + top[(j + b) * width + i + a], count + 1];
      smooth[j * width + i] = (sum / count + top[j * width + i]) / 2;
    }
  }
  const corner = (i, j) => {
    let [sum, ground, count] = [0, 0, 0];
    for (const [a, b] of [[-1, -1], [0, -1], [-1, 0], [0, 0]]) {
      if (!at(i + a, j + b)) continue;
      const k = (j + b) * width + i + a;
      sum += smooth[k];
      ground += floor[k];
      count++;
    }
    const g = ground / count;
    const z = sum / count;
    return [i * cell, j * cell, count === 4 ? z : g + (z - g) * (0.66 + 0.08 * count), g];
  };
  const out = { top: [], skirt: [] };
  for (let j = 0; j < height; j++) {
    for (let i = 0; i < width; i++) {
      if (!at(i, j)) continue;
      const p = [corner(i, j), corner(i, j + 1), corner(i + 1, j + 1), corner(i + 1, j)];
      for (const q of [0, 1, 2, 0, 2, 3]) out.top.push(p[q][0], p[q][1], p[q][2]);
      for (const [a, b, u, v] of [[-1, 0, 0, 1], [0, 1, 1, 2], [1, 0, 2, 3], [0, -1, 3, 0]]) {
        if (at(i + a, j + b)) continue;
        const [A, B] = [p[u], p[v]];
        out.skirt.push(A[0], A[1], A[2], A[0], A[1], A[3], B[0], B[1], B[3], A[0], A[1], A[2], B[0], B[1], B[3], B[0], B[1], B[2]);
      }
    }
  }
  return out;
}
