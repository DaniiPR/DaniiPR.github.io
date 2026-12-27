// De las distancias medidas en las fotos a una malla cerrada: qué bloques del espacio hacen falta, qué se pone donde ninguna foto
// vio y cómo se saca la superficie. Todo en metros, z hacia arriba; `voxel` es el lado de una celda.
import { components, dilate, erode, fillHoles, maximumDisk, minimumDisk, nearest, quantile } from "./grid.js?v=20261226c";

const N = 64;
const UNSEEN = -128;

/**
 * Los bloques de 64³ celdas por donde pasa la superficie. `scan(add)` llama a `add(x, y, z)` con cada punto medido. Da
 * {origin, size: [bloques en x, y, z], list: [[i, j, k]], at: Int32Array (bloque → lugar en la lista, o -1)}.
 */
export function bricksOf(scan, voxel, least = 60) {
  const side = N * voxel;
  const hits = new Map();
  scan((x, y, z) => {
    // Si la superficie pasa justo por donde se juntan dos bloques, uno encima del otro, hacen falta los dos.
    const [a, b] = [Math.floor(z / side - 3 / N), Math.floor(z / side + 3 / N)];
    for (let k = a; k <= b; k += 1) {
      const key = (Math.floor(x / side) + 512) * 1048576 + (Math.floor(y / side) + 512) * 1024 + k + 512;
      hits.set(key, (hits.get(key) || 0) + 1);
    }
  });
  const found = [];
  for (const [key, count] of hits) if (count >= least) found.push([Math.floor(key / 1048576), Math.floor(key / 1024) % 1024, key % 1024]);
  if (!found.length) return null;
  const lo = [0, 1, 2].map((c) => found.reduce((m, b) => Math.min(m, b[c]), Infinity) - (c < 2 ? 0 : 1));
  const hi = [0, 1, 2].map((c) => found.reduce((m, b) => Math.max(m, b[c]), -Infinity) + (c < 2 ? 0 : 1));
  const size = lo.map((v, c) => hi[c] - v + 1);
  const [nx, ny, nz] = size;
  // Cada columna, desde lo más bajo hasta lo más alto que hay en ella o al lado: así caben las paredes que nadie fotografió.
  const low = new Int32Array(nx * ny).fill(nz);
  const high = new Int32Array(nx * ny).fill(-1);
  for (const b of found) {
    const c = b[0] - lo[0] + nx * (b[1] - lo[1]);
    low[c] = Math.min(low[c], b[2] - lo[2]);
    high[c] = Math.max(high[c], b[2] - lo[2]);
  }
  const list = [];
  const at = new Int32Array(nx * ny * nz).fill(-1);
  for (let j = 0; j < ny; j += 1) {
    for (let i = 0; i < nx; i += 1) {
      if (high[j * nx + i] < 0) continue;
      let [a, b] = [nz, -1];
      for (let v = Math.max(0, j - 1); v <= Math.min(ny - 1, j + 1); v += 1) {
        for (let u = Math.max(0, i - 1); u <= Math.min(nx - 1, i + 1); u += 1) {
          a = Math.min(a, low[v * nx + u]);
          b = Math.max(b, high[v * nx + u]);
        }
      }
      for (let k = Math.max(0, a); k <= b; k += 1) {
        at[i + nx * (j + ny * k)] = list.length;
        list.push([i, j, k]);
      }
    }
  }
  return { origin: lo.map((v) => (v - 512) * side), size, list, at, voxel };
}

/** La altura más alta que se midió en cada columna, en celdas desde el fondo (NaN donde no se midió). */
export function topOf(field, blocks) {
  const [nx, ny, nz] = field.size;
  const [w, h] = [nx * N, ny * N];
  const top = new Float32Array(w * h).fill(NaN);
  const column = new Int32Array(nz);
  for (let j = 0; j < ny; j += 1) {
    for (let i = 0; i < nx; i += 1) {
      for (let k = 0; k < nz; k += 1) column[k] = field.at[i + nx * (j + ny * k)];
      for (let y = 0; y < N; y += 1) {
        for (let x = 0; x < N; x += 1) {
          const cell = (j * N + y) * w + i * N + x;
          let above = UNSEEN;
          search: for (let k = nz - 1; k >= 0; k -= 1) {
            if (column[k] < 0) {
              above = UNSEEN;
              continue;
            }
            const block = blocks[column[k]];
            for (let z = N - 1; z >= 0; z -= 1) {
              const v = block[x + N * (y + N * z)];
              if (v !== UNSEEN && v <= 0) {
                // Sin aire medido encima no es una superficie vista.
                if (above > 0) {
                  top[cell] = k * N + z + v / (v - above);
                  break search;
                }
              }
              above = v;
            }
          }
        }
      }
    }
  }
  return { top, w, h };
}

/** Lo que las fotos cubren bien, sin las hilachas de la orilla: 1 adentro. Se mira en cuadros de 10 cm: más fino no cambia nada. */
export function siteOf({ top, w, h }, voxel) {
  const k = Math.max(1, Math.round(0.1 / voxel));
  const [W, H] = [Math.ceil(w / k), Math.ceil(h / k)];
  const count = new Uint16Array(W * H);
  for (let c = 0; c < top.length; c += 1) if (!Number.isNaN(top[c])) count[Math.floor(Math.floor(c / w) / k) * W + Math.floor((c % w) / k)] += 1;
  const cells = (m) => Math.max(1, Math.round(m / voxel / k));
  let mask = Uint8Array.from(count, (v) => (v * 2 >= k * k ? 1 : 0));
  mask = fillHoles(erode(dilate(mask, W, H, cells(0.5)), W, H, cells(0.5)), W, H);
  mask = dilate(erode(mask, W, H, cells(1)), W, H, cells(1));
  const { cells: groups } = components(mask, W, H);
  const most = groups.reduce((m, g) => Math.max(m, g.length), 0);
  for (const g of groups) if (g.length < most) for (const c of g) mask[c] = 0;
  return Uint8Array.from(top, (_, c) => mask[Math.floor(Math.floor(c / w) / k) * W + Math.floor((c % w) / k)]);
}

/** Rellena lo que ninguna foto vio: pegado a una pared se queda al nivel de lo más bajo del borde. En celdas. */
export function fillTop({ top, w, h }, voxel) {
  const cells = (m) => Math.max(1, Math.round(m / voxel));
  const out = Float32Array.from(top);
  let floor = Infinity;
  for (const v of top) if (v < floor) floor = v;
  // Agujeros chicos por donde se ve el suelo a través de un techo: fuera, si todo el borde está más alto.
  const solid = out.map((v) => (Number.isNaN(v) ? floor : v));
  const r = cells(0.35);
  const closed = minimumDisk(maximumDisk(solid, w, h, r), w, h, r);
  const sunk = components(closed.map((v, i) => (v - solid[i] > 0.35 / voxel ? 1 : 0)), w, h);
  const around = (group, label, id) => {
    const rim = [];
    for (const c of group) {
      const x = c % w;
      if (x > 0 && label[c - 1] !== id) rim.push(c - 1);
      if (x < w - 1 && label[c + 1] !== id) rim.push(c + 1);
      if (c >= w && label[c - w] !== id) rim.push(c - w);
      if (c < w * (h - 1) && label[c + w] !== id) rim.push(c + w);
    }
    return rim;
  };
  const holes = [];
  sunk.cells.forEach((group, i) => {
    if (group.length * voxel * voxel > 0.6) return;
    const rim = around(group, sunk.label, i + 1).map((c) => solid[c]);
    const level = quantile(rim, 0.2);
    if (rim.filter((v) => v > level - 0.15 / voxel).length < 0.92 * rim.length) return;
    for (const c of group) if (solid[c] < level - 0.3 / voxel) {
      out[c] = level;
      holes.push(c);
    }
  });
  // Lo que falta: las rajas, con lo que tienen al lado; lo ancho, con lo más bajo del borde.
  const missing = Uint8Array.from(out, (v) => (Number.isNaN(v) ? 1 : 0));
  const empty = components(missing, w, h, true);
  const levels = [];
  const seeds = new Uint8Array(w * h);
  empty.cells.forEach((group, i) => {
    const rim = around(group, empty.label, i + 1).filter((c) => !missing[c]);
    levels.push(rim.length ? quantile(rim.map((c) => out[c]), 0.15) + 0.4 / voxel : NaN);
    for (const c of rim) if (out[c] <= levels[i]) seeds[c] = 1;
  });
  const from = nearest(seeds, w, h, missing);
  empty.cells.forEach((group, i) => {
    for (const c of group) if (from[c] >= 0) out[c] = Math.min(out[from[c]], levels[i]);
  });
  // Un cable no tiene pared debajo; un poste sí.
  const wide = cells(0.2);
  const opened = maximumDisk(minimumDisk(out, w, h, wide), w, h, wide);
  const thin = components(out.map((v, i) => (v - opened[i] > 0.5 / voxel ? 1 : 0)), w, h, true);
  const cable = new Uint8Array(w * h);
  for (const group of thin.cells) {
    let [x0, x1, y0, y1] = [w, 0, h, 0];
    for (const c of group) {
      const [x, y] = [c % w, Math.floor(c / w)];
      [x0, x1, y0, y1] = [Math.min(x0, x), Math.max(x1, x), Math.min(y0, y), Math.max(y1, y)];
    }
    if (Math.max(x1 - x0, y1 - y0) * voxel > 1) for (const c of group) cable[c] = 1;
  }
  const base = nearest(dilate(cable, w, h, 1).map((v, c) => v & (1 - cable[c])), w, h, cable);
  for (let c = 0; c < out.length; c += 1) if (cable[c] && base[c] >= 0) out[c] = out[base[c]];
  return { fill: out, holes };
}

/**
 * Debajo de qué se puede pasar: la copa de un árbol, una marquesina. Son las columnas donde, debajo de lo más alto, alguna foto midió
 * aire, y las que tienen a la mayoría de su alrededor así. Da el nivel del suelo en cada una, en celdas (NaN en las demás).
 */
export function floorsOf(field, blocks, { top, w, h }, voxel) {
  const [nx, ny, nz] = field.size;
  const cells = (m) => Math.max(1, Math.round(m / voxel));
  const least = cells(0.3);
  const open = new Uint8Array(w * h);
  const floor = new Float32Array(w * h).fill(NaN);
  const column = new Int32Array(nz);
  for (let j = 0; j < ny; j += 1) {
    for (let i = 0; i < nx; i += 1) {
      for (let k = 0; k < nz; k += 1) column[k] = field.at[i + nx * (j + ny * k)];
      for (let y = 0; y < N; y += 1) {
        for (let x = 0; x < N; x += 1) {
          const cell = (j * N + y) * w + i * N + x;
          if (Number.isNaN(top[cell])) continue;
          let air = 0;
          let above = UNSEEN;
          for (let z = Math.floor(top[cell]) - 3; z >= 0; z -= 1) {
            const b = column[z >> 6];
            const v = b < 0 ? UNSEEN : blocks[b][x + N * (y + N * (z & 63))];
            if (v !== UNSEEN && v > 0) air += 1;
            else if (v !== UNSEEN && above !== UNSEEN && above > 0) floor[cell] = z + v / (v - above);
            above = v;
          }
          if (air >= least) open[cell] = 1;
          else floor[cell] = NaN;
        }
      }
    }
  }
  // Cuántas de las de alrededor están abiertas (0.4 m), sumando por filas y columnas.
  const r = cells(0.4);
  const sums = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y += 1) for (let x = 0, row = 0; x < w; x += 1) sums[(y + 1) * (w + 1) + x + 1] = sums[y * (w + 1) + x + 1] + (row += open[y * w + x]);
  const under = new Uint8Array(w * h);
  for (let y = 0; y < h; y += 1) {
    const [y0, y1] = [Math.max(0, y - r), Math.min(h, y + r + 1)];
    for (let x = 0; x < w; x += 1) {
      const [x0, x1] = [Math.max(0, x - r), Math.min(w, x + r + 1)];
      const some = sums[y1 * (w + 1) + x1] - sums[y0 * (w + 1) + x1] - sums[y1 * (w + 1) + x0] + sums[y0 * (w + 1) + x0];
      under[y * w + x] = some > 0.4 * (y1 - y0) * (x1 - x0) ? 1 : 0;
    }
  }
  // El suelo: lo más bajo que se vio cerca. Lo que está mucho más arriba es otra hoja, y debajo de ella también hay aire.
  const known = Uint8Array.from(floor, (v, c) => (under[c] && !Number.isNaN(v) ? 1 : 0));
  const from = nearest(known, w, h, under);
  const spread = floor.map((v, c) => (known[c] ? v : from[c] >= 0 ? floor[from[c]] : Infinity));
  const low = minimumDisk(spread, w, h, cells(0.5));
  const leaf = 1.6 / voxel;
  return floor.map((v, c) => (!under[c] || low[c] === Infinity ? NaN : known[c] && v - low[c] < leaf ? v : low[c]));
}

/**
 * Pone en las celdas que nadie vio lo que dice el relleno: sólido debajo, aire encima. Donde se puede pasar por debajo (`floors`),
 * sólido solo un poco más abajo de lo más alto, y otra vez desde el suelo. Fuera de `site` no deja nada.
 */
export function closeBlocks(field, blocks, { fill, holes }, site, w, floors = null) {
  const { list, at, size: [nx, ny] } = field;
  const soft = 1.5;
  list.forEach(([i, j, k], b) => {
    const block = blocks[b];
    for (let y = 0; y < N; y += 1) {
      for (let x = 0; x < N; x += 1) {
        const cell = (j * N + y) * w + i * N + x;
        const top = fill[cell] - k * N;
        const floor = floors ? floors[cell] - k * N : NaN;
        const slab = 0.2 / field.voxel;
        if (!site[cell]) for (let c = x + N * y; c < block.length; c += N * N) block[c] = UNSEEN;
        else for (let z = 0, c = x + N * y; z < N; z += 1, c += N * N) if (block[c] === UNSEEN) {
          const over = z - top;
          // La distancia a la superficie más cercana: la de arriba, la de abajo de la losa o la del suelo.
          block[c] = Math.max(-127, Math.min(127, ((Number.isNaN(floor) ? over : Math.max(over, Math.min(-slab - over, z - floor))) / soft) * 127));
        }
      }
    }
  });
  for (const c of holes) {
    if (!site[c] || (floors && !Number.isNaN(floors[c]))) continue;
    const [x, y] = [c % w, Math.floor(c / w)];
    const [i, j] = [Math.floor(x / N), Math.floor(y / N)];
    for (let z = Math.floor(fill[c]); z >= 0; z -= 1) {
      const b = at[i + nx * (j + ny * Math.floor(z / N))];
      if (b < 0) break;
      const p = (x % N) + N * ((y % N) + N * (z % N));
      if (blocks[b][p] < 0 && z < fill[c] - 2) break;
      blocks[b][p] = Math.max(-127, Math.min(127, ((z - fill[c]) / soft) * 127));
    }
  }
}

/** Una celda más en cada dirección. */
const P = N + 2;
/** Dos más: una se gasta al emparejar. */
const Q = N + 4;

/** Copia el bloque `b` con dos celdas de sus vecinos alrededor (-128 donde no hay). Da null si por él no pasa la superficie. */
export function padded(field, blocks, b) {
  const [i, j, k] = field.list[b];
  const [nx, ny, nz] = field.size;
  const out = new Int8Array(Q ** 3).fill(UNSEEN);
  const span = (s) => (s < 0 ? [N - 2, N, 0] : s ? [0, 2, N + 2] : [0, N, 2]);
  for (let c = -1; c <= 1; c += 1) {
    for (let b = -1; b <= 1; b += 1) {
      for (let a = -1; a <= 1; a += 1) {
        const [u, v, t] = [i + a, j + b, k + c];
        if (u < 0 || v < 0 || t < 0 || u >= nx || v >= ny || t >= nz) continue;
        const n = field.at[u + nx * (v + ny * t)];
        if (n < 0) continue;
        const [x0, x1, px] = span(a);
        const [y0, y1, py] = span(b);
        const [z0, z1, pz] = span(c);
        for (let z = z0; z < z1; z += 1) {
          for (let y = y0; y < y1; y += 1) {
            const from = N * (y + N * z);
            const to = px + Q * (py + y - y0 + Q * (pz + z - z0));
            if (a) for (let x = x0; x < x1; x += 1) out[to + x - x0] = blocks[n][from + x];
            else out.set(blocks[n].subarray(from, from + N), to);
          }
        }
      }
    }
  }
  let air = false;
  let solid = false;
  for (let c = 0; c < out.length && !(air && solid); c += 1) if (out[c] !== UNSEEN) out[c] > 0 ? (air = true) : (solid = true);
  return air && solid ? out : null;
}

/**
 * Empareja lo medido: cada celda con sus 26 vecinas, las de al lado más que las de las esquinas. Se van los granitos de una sola
 * celda, que en la malla serían miles de triángulos sueltos. Recibe lo de `padded` y da una celda menos por cada lado.
 */
export function evened(pad) {
  let now = new Float32Array(Q ** 3);
  let sure = new Float32Array(Q ** 3);
  for (let c = 0; c < pad.length; c += 1) if (pad[c] !== UNSEEN) [now[c], sure[c]] = [pad[c], 1];
  for (const s of [1, Q, Q * Q]) {
    const next = new Float32Array(Q ** 3);
    const also = new Float32Array(Q ** 3);
    for (let c = s; c < pad.length - s; c += 1) {
      next[c] = now[c - s] + 2 * now[c] + now[c + s];
      also[c] = sure[c - s] + 2 * sure[c] + sure[c + s];
    }
    [now, sure] = [next, also];
  }
  const out = new Int8Array(P ** 3);
  for (let z = 0, to = 0; z < P; z += 1) {
    for (let y = 0; y < P; y += 1) {
      for (let x = 0, c = 1 + Q * (y + 1 + Q * (z + 1)); x < P; x += 1, c += 1, to += 1) out[to] = pad[c] === UNSEEN ? UNSEEN : Math.round(now[c] / sure[c]);
    }
  }
  return out;
}

/**
 * La superficie de un bloque (`pad`, el de `evened`; [i, j, k], su lugar en el campo de `size` bloques): un vértice por celda
 * cruzada y dos triángulos por cada arista cruzada («surface nets»). Los vértices del borde salen iguales en el bloque vecino,
 * con la misma `key`. {position (celdas desde el origen del campo), key (-1 si no es del borde), index}.
 */
export function surfaceOf(pad, [i, j, k], size, id = new Int32Array(P ** 3)) {
  id.fill(-1);
  const position = [];
  const key = [];
  const index = [];
  const [NX, NY] = [size[0] * N + 2, size[1] * N + 2];
  const base = [i * N - 1, j * N - 1, k * N - 1];
  const step = [1, P, P * P];
  const corners = Array.from({ length: 8 }, (_, c) => (c & 1) + ((c >> 1) & 1) * P + (c >> 2) * P * P);
  const v = new Float64Array(8);
  const vertex = (cell, x, y, z) => {
    if (id[cell] !== -1) return id[cell];
    let [sx, sy, sz, n] = [0, 0, 0, 0];
    for (let c = 0; c < 8; c += 1) {
      // Un cero justo pondría los vértices de ocho celdas en el mismo sitio: al aligerar quedan sin coser, y al alisar se abre un hueco.
      v[c] = pad[cell + corners[c]] || -0.5;
      if (v[c] === UNSEEN) return (id[cell] = -2);
    }
    for (let c = 0; c < 8; c += 1) {
      for (let bit = 1; bit < 8; bit <<= 1) {
        if (c & bit || v[c] > 0 === v[c | bit] > 0) continue;
        const t = v[c] / (v[c] - v[c | bit]);
        sx += (c & 1) + (bit === 1 ? t : 0);
        sy += ((c >> 1) & 1) + (bit === 2 ? t : 0);
        sz += (c >> 2) + (bit === 4 ? t : 0);
        n += 1;
      }
    }
    const [gx, gy, gz] = [base[0] + x, base[1] + y, base[2] + z];
    position.push(gx + sx / n, gy + sy / n, gz + sz / n);
    const edge = x <= 1 || y <= 1 || z <= 1 || x >= N || y >= N || z >= N;
    key.push(edge ? gx + 1 + NX * (gy + 1 + NY * (gz + 1)) : -1);
    id[cell] = key.length - 1;
    return id[cell];
  };
  for (let z = 1; z <= N; z += 1) {
    for (let y = 1; y <= N; y += 1) {
      for (let x = 1, cell = 1 + P * (y + P * z); x <= N; x += 1, cell += 1) {
        const here = pad[cell];
        if (here === UNSEEN) continue;
        for (let a = 0; a < 3; a += 1) {
          const there = pad[cell + step[a]];
          if (there === UNSEEN || here > 0 === there > 0) continue;
          const [p, q] = [(a + 1) % 3, (a + 2) % 3];
          const at = (dp, dq) => vertex(cell - (dp ? step[p] : 0) - (dq ? step[q] : 0), x - ((dp && p === 0) || (dq && q === 0) ? 1 : 0), y - ((dp && p === 1) || (dq && q === 1) ? 1 : 0), z - ((dp && p === 2) || (dq && q === 2) ? 1 : 0));
          const [A, B, C, D] = [at(1, 1), at(0, 1), at(0, 0), at(1, 0)];
          if (A < 0 || B < 0 || C < 0 || D < 0) continue;
          // El lado de afuera es el del aire.
          if (here > 0) index.push(A, C, B, A, D, C);
          else index.push(A, B, C, A, C, D);
        }
      }
    }
  }
  return { position: Float64Array.from(position), key: Float64Array.from(key), index: Uint32Array.from(index) };
}
