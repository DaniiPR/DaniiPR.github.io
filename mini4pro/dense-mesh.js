// De las distancias medidas en las fotos a una malla cerrada: qué bloques del espacio hacen falta, qué se pone donde ninguna foto
// vio y cómo se saca la superficie. Todo en metros, z hacia arriba; `voxel` es el lado de una celda.
import { components, dilate, erode, fillHoles, marks, maximumDisk, minimumDisk, nearest, quantile } from "./grid.js?v=20261229d";

const N = 64;
const UNSEEN = -128;

/**
 * Los bloques de 64³ celdas por donde pasa la superficie. `scan(add)` llama a `add(x, y, z)` con cada punto medido. Da
 * {origin, size: [bloques en x, y, z], list: [[i, j, k]], at: Int32Array (bloque → lugar en la lista, o -1)}.
 */
export function bricksOf(scan, voxel, least = 60) {
  const side = N * voxel;
  const hits = new Map();
  // Los puntos llegan en fila y casi siempre caen en el mismo bloque que el anterior: se cuentan juntos.
  let [last, run] = [-1, 0];
  const count = (key) => {
    if (key !== last) {
      if (run) hits.set(last, (hits.get(last) || 0) + run);
      [last, run] = [key, 0];
    }
    run += 1;
  };
  scan((x, y, z) => {
    // Si la superficie pasa justo por donde se juntan dos bloques, uno encima del otro, hacen falta los dos.
    const a = Math.floor(z / side - 3 / N);
    const b = Math.floor(z / side + 3 / N);
    for (let k = a; k <= b; k += 1) count((Math.floor(x / side) + 512) * 1048576 + (Math.floor(y / side) + 512) * 1024 + k + 512);
  });
  count(-1);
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

/** Cómo es cada fila de un bloque: de todo, toda sin ver o toda aire lejos de la superficie. Tres de cada cuatro son de las últimas dos. */
const [MIXED, BLIND, CLEAR] = [0, 1, 2];

/** Cómo es cada fila de 64 celdas de un bloque, para que quien lo recorra se salte las que son todas iguales. */
export function rowsOf(block) {
  const four = new Int32Array(block.buffer, block.byteOffset, block.length / 4);
  const out = new Uint8Array(N * N);
  for (let r = 0, i = 0; r < out.length; r += 1, i += N / 4) {
    const first = four[i];
    const kind = first === -0x7f7f7f80 ? BLIND : first === 0x7f7f7f7f ? CLEAR : MIXED;
    if (kind === MIXED) continue;
    let k = 1;
    while (k < N / 4 && four[i + k] === first) k += 1;
    if (k === N / 4) out[r] = kind;
  }
  return out;
}

/** La altura más alta que se midió en cada columna, en celdas desde el fondo (NaN donde no se midió). `rows`: lo de `rowsOf`. */
export function topOf(field, blocks, rows = blocks.map(rowsOf)) {
  const [nx, ny, nz] = field.size;
  const [w, h] = [nx * N, ny * N];
  const top = new Float32Array(w * h).fill(NaN);
  // Rebanada por rebanada, de arriba hacia abajo: columna por columna, la memoria va a saltos y tarda el doble.
  const [above, high] = [new Int8Array(N * N), new Float32Array(N * N)];
  /** Cómo es cada fila de `above`. */
  const over = new Uint8Array(N);
  for (let j = 0; j < ny; j += 1) {
    for (let i = 0; i < nx; i += 1) {
      above.fill(UNSEEN);
      over.fill(BLIND);
      high.fill(NaN);
      let left = N * N;
      for (let k = nz - 1; k >= 0 && left; k -= 1) {
        const b = field.at[i + nx * (j + ny * k)];
        if (b < 0) {
          above.fill(UNSEEN);
          over.fill(BLIND);
          continue;
        }
        const [block, kinds] = [blocks[b], rows[b]];
        for (let z = k * N + N - 1; z >= k * N && left; z -= 1) {
          for (let y = 0, r = (z - k * N) * N; y < N; y += 1, r += 1) {
            if (same(above, over, y, kinds[r])) continue;
            for (let c = y * N, e = r * N; c < y * N + N; c += 1, e += 1) {
              const v = block[e];
              // Sin aire medido encima no es una superficie vista.
              if (v <= 0 && v !== UNSEEN && above[c] > 0 && high[c] !== high[c]) {
                high[c] = z + v / (v - above[c]);
                left -= 1;
              }
              above[c] = v;
            }
          }
        }
      }
      for (let y = 0; y < N; y += 1) top.set(high.subarray(y * N, y * N + N), (j * N + y) * w + i * N);
    }
  }
  return { top, w, h };
}

/** Si la fila `y` es toda igual, la deja en `above` y da true: ahí no puede empezar una superficie. */
function same(above, over, y, kind) {
  if (kind !== MIXED && kind !== over[y]) above.fill(kind === BLIND ? UNSEEN : 127, y * N, y * N + N);
  over[y] = kind;
  return kind !== MIXED;
}

/** Lo que las fotos cubren bien, sin las hilachas de la orilla: 1 adentro. Se mira en cuadros de 10 cm: más fino no cambia nada. */
export function siteOf({ top, w, h }, voxel) {
  const k = Math.max(1, Math.round(0.1 / voxel));
  const [W, H] = [Math.ceil(w / k), Math.ceil(h / k)];
  const count = new Uint16Array(W * H);
  /** El cuadro de cada columna. */
  const across = Uint32Array.from({ length: w }, (_, x) => Math.floor(x / k));
  for (let y = 0, c = 0; y < h; y += 1) for (let x = 0, row = Math.floor(y / k) * W; x < w; x += 1, c += 1) if (top[c] === top[c]) count[row + across[x]] += 1;
  const cells = (m) => Math.max(1, Math.round(m / voxel / k));
  let mask = marks(count, (v) => v * 2 >= k * k);
  mask = fillHoles(erode(dilate(mask, W, H, cells(0.5)), W, H, cells(0.5)), W, H);
  mask = dilate(erode(mask, W, H, cells(1)), W, H, cells(1));
  const { cells: groups } = components(mask, W, H);
  const most = groups.reduce((m, g) => Math.max(m, g.length), 0);
  for (const g of groups) if (g.length < most) for (const c of g) mask[c] = 0;
  const out = new Uint8Array(w * h);
  for (let y = 0, c = 0; y < h; y += 1) for (let x = 0, row = Math.floor(y / k) * W; x < w; x += 1, c += 1) out[c] = mask[row + across[x]];
  return out;
}

/**
 * Los techos y el suelo de cada columna, sin las hojas que tengan encima: la superficie más alta que mira hacia arriba y es parte de un
 * plano parejo de por lo menos `least` m². Las hojas de una palma nunca llegan a eso. En celdas desde el fondo, NaN donde no hay.
 */
export function roofsOf(field, blocks, { w, h }, voxel, least = 1, rows = blocks.map(rowsOf)) {
  const [nx, ny, nz] = field.size;
  // Todas las superficies de cada columna, de arriba hacia abajo: las de la columna c van de start[c] a start[c + 1].
  const start = new Uint32Array(w * h + 1);
  let [where, heights, n] = [new Uint32Array(w * h), new Float32Array(w * h), 0];
  const [above, over] = [new Int8Array(N * N), new Uint8Array(N)];
  for (let j = 0; j < ny; j += 1) {
    for (let i = 0; i < nx; i += 1) {
      above.fill(UNSEEN);
      over.fill(BLIND);
      for (let k = nz - 1; k >= 0; k -= 1) {
        const b = field.at[i + nx * (j + ny * k)];
        if (b < 0) {
          above.fill(UNSEEN);
          over.fill(BLIND);
          continue;
        }
        const [block, kinds] = [blocks[b], rows[b]];
        for (let z = k * N + N - 1; z >= k * N; z -= 1) {
          if (n + N * N > where.length) {
            const [more, also] = [new Uint32Array(where.length * 2), new Float32Array(where.length * 2)];
            more.set(where);
            also.set(heights);
            [where, heights] = [more, also];
          }
          for (let y = 0, r = (z - k * N) * N; y < N; y += 1, r += 1) {
            if (same(above, over, y, kinds[r])) continue;
            for (let c = y * N, e = r * N, cell = (j * N + y) * w + i * N; c < y * N + N; c += 1, e += 1, cell += 1) {
              const v = block[e];
              if (v <= 0 && above[c] > 0 && v !== UNSEEN) {
                where[n] = cell;
                heights[n] = z + v / (v - above[c]);
                n += 1;
                start[cell + 1] += 1;
              }
              above[c] = v;
            }
          }
        }
      }
    }
  }
  for (let c = 0; c < w * h; c += 1) start[c + 1] += start[c];
  const level = new Float32Array(n);
  const next = start.slice(0, w * h);
  for (let e = 0; e < n; e += 1) level[next[where[e]]++] = heights[e];
  /** La superficie de la columna `c` que está a menos de `reach` de la altura `z`, o -1. */
  const matching = (c, z, reach) => {
    for (let e = start[c]; e < start[c + 1]; e += 1) if (Math.abs(level[e] - z) < reach) return e;
    return -1;
  };
  // Pareja: a 10 cm hacia cada lado sigue casi a la misma altura.
  const far = Math.max(1, Math.round(0.1 / voxel));
  const flat = new Uint8Array(level.length);
  const even = 0.05 / voxel;
  for (let y = far; y < h - far; y += 1) {
    for (let x = far; x < w - far; x += 1) {
      const c = y * w + x;
      for (let e = start[c]; e < start[c + 1]; e += 1) {
        const z = level[e];
        const beside = (matching(c + far, z, even) >= 0) + (matching(c - far, z, even) >= 0) + (matching(c + far * w, z, even) >= 0) + (matching(c - far * w, z, even) >= 0);
        if (beside > 2) flat[e] = 1;
      }
    }
  }
  const out = new Float32Array(w * h).fill(NaN);
  const taken = new Uint8Array(level.length);
  // Las columnas y superficies del plano que se está siguiendo, de dos en dos.
  const mine = new Uint32Array(2 * n);
  let held = 0;
  const reach = 0.03 / voxel;
  const follow = (c, z) => {
    const o = matching(c, z, reach);
    if (o < 0 || taken[o] || !flat[o]) return;
    taken[o] = 1;
    mine[held] = c;
    mine[held + 1] = o;
    held += 2;
  };
  const raise = (c, o) => {
    if (o >= 0 && !(out[c] >= level[o])) out[c] = level[o];
  };
  const wide = 0.05 / voxel;
  for (let c = 0; c < w * h; c += 1) {
    for (let e = start[c]; e < start[c + 1]; e += 1) {
      if (!flat[e] || taken[e]) continue;
      taken[e] = 1;
      mine[0] = c;
      mine[1] = e;
      held = 2;
      for (let k = 0; k < held; k += 2) {
        const here = mine[k];
        const z = level[mine[k + 1]];
        const x = here % w;
        if (x > 0) follow(here - 1, z);
        if (x < w - 1) follow(here + 1, z);
        if (here >= w) follow(here - w, z);
        if (here + w < w * h) follow(here + w, z);
      }
      if ((held / 2) * voxel * voxel < least) continue;
      // Con su orilla, que no tiene vecinas parejas por los cuatro lados.
      for (let k = 0; k < held; k += 2) {
        const here = mine[k];
        const z = level[mine[k + 1]];
        const x = here % w;
        raise(here, mine[k + 1]);
        for (let d = 1; d <= far; d += 1) {
          if (x >= d) raise(here - d, matching(here - d, z, wide));
          if (x + d < w) raise(here + d, matching(here + d, z, wide));
          if (here >= d * w) raise(here - d * w, matching(here - d * w, z, wide));
          if (here + d * w < w * h) raise(here + d * w, matching(here + d * w, z, wide));
        }
      }
    }
  }
  return out;
}

/** Cuántas celdas macizas se midieron en cada columna, de lo más alto hacia abajo: un cable tiene unas pocas; una verja, casi todas. */
export function standing(field, blocks, rows = blocks.map(rowsOf)) {
  const [nx, ny] = field.size;
  const w = nx * N;
  const out = new Uint16Array(w * ny * N);
  field.list.forEach(([i, j], b) => {
    const [block, kinds] = [blocks[b], rows[b]];
    for (let r = 0; r < N * N; r += 1) {
      if (kinds[r] !== MIXED) continue;
      for (let c = r * N, cell = (j * N + (r % N)) * w + i * N; c < r * N + N; c += 1, cell += 1) if (block[c] <= 0 && block[c] !== UNSEEN) out[cell] += 1;
    }
  });
  return out;
}

/**
 * Rellena lo que ninguna foto vio: pegado a una pared se queda al nivel de lo más bajo del borde. En celdas. `floors` y `roofs`, lo
 * de `floorsOf` y `roofsOf`: con ellos, una palma encima del techo no cuenta como techo. Da {fill, holes, bare}; de cada hueco del
 * techo, {c, level, open}: la celda, a qué altura va el techo y si por debajo se puede pasar, como en una marquesina. `bare` es como
 * `fill`, sin las copas. `stand`, lo de `standing`: sin eso, una verja angosta se toma por un cable y le quedan huecos.
 */
export function fillTop({ top, w, h }, voxel, floors = null, roofs = null, stand = null) {
  const cells = (m) => Math.max(1, Math.round(m / voxel));
  const out = Float32Array.from(top);
  // Lo que se vería sin las copas de los árboles.
  const bare = floors && roofs ? out.map((v, c) => (!Number.isNaN(roofs[c]) ? roofs[c] : !Number.isNaN(floors[c]) ? floors[c] : v)) : Float32Array.from(top);
  let floor = Infinity;
  for (const v of bare) if (v < floor) floor = v;
  // Agujeros chicos por donde se ve el suelo a través de un techo: fuera, si todo el borde está más alto.
  const solid = bare.map((v) => (Number.isNaN(v) ? floor : v));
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
    const edge = around(group, sunk.label, i + 1);
    const rim = edge.map((c) => solid[c]);
    const level = quantile(rim, 0.2);
    if (rim.filter((v) => v > level - 0.15 / voxel).length < 0.92 * rim.length) return;
    // Un rincón entre el techo y la punta de una hoja no es un agujero: el borde es del mismo techo, con su pretil.
    if (rim.filter((v) => v < level + 0.6 / voxel).length < 0.7 * rim.length) return;
    const open = Boolean(floors) && edge.filter((c) => solid[c] - floors[c] > 1 / voxel).length > 0.3 * edge.length;
    for (const c of group) if (solid[c] < level - 0.3 / voxel) {
      if (!(out[c] > level)) out[c] = level;
      bare[c] = level;
      holes.push({ c, level, open });
    }
  });
  // Lo que falta: las rajas, con lo que tienen al lado; lo ancho, con lo más bajo del borde.
  const missing = marks(out, (v) => Number.isNaN(v));
  const empty = components(missing, w, h, true);
  const levels = [];
  const seeds = new Uint8Array(w * h);
  empty.cells.forEach((group, i) => {
    const rim = around(group, empty.label, i + 1).filter((c) => !missing[c]);
    levels.push(rim.length ? quantile(rim.map((c) => bare[c]), 0.15) + 0.4 / voxel : NaN);
    for (const c of rim) if (bare[c] <= levels[i]) seeds[c] = 1;
  });
  const from = nearest(seeds, w, h, missing);
  empty.cells.forEach((group, i) => {
    for (const c of group) if (from[c] >= 0) out[c] = bare[c] = Math.min(bare[from[c]], levels[i]);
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
  if (stand) {
    // Una verja también es larga y angosta, pero cerca de cada punto se midió buena parte de su altura.
    const tall = maximumDisk(Float32Array.from(stand), w, h, cells(0.15));
    const [reach, step] = [cells(0.5), cells(0.06)];
    const wall = [];
    for (let c = 0; c < out.length; c += 1) {
      if (!cable[c] || base[c] < 0) continue;
      const [x, y] = [c % w, Math.floor(c / w)];
      let [seen, all] = [0, 0];
      for (let v = Math.max(0, y - reach); v <= Math.min(h - 1, y + reach); v += step) {
        for (let u = Math.max(0, x - reach); u <= Math.min(w - 1, x + reach); u += step) {
          const o = v * w + u;
          if (!cable[o] || base[o] < 0) continue;
          const drop = out[o] - out[base[o]];
          seen += Math.min(tall[o], drop);
          all += drop;
        }
      }
      if (seen > 0.5 * all) wall.push(c);
    }
    for (const c of wall) cable[c] = 0;
  }
  for (let c = 0; c < out.length; c += 1) if (cable[c] && base[c] >= 0) out[c] = out[base[c]];
  return { fill: out, holes, bare };
}

/**
 * A qué altura está el techo o el suelo en lo que queda debajo de una copa o a menos de `reach` metros de ella. En celdas, NaN en lo
 * demás. Con `least`, solo las copas de por lo menos esos m²: una antena también está más alta que el techo.
 */
export function shaded({ fill, bare }, w, h, voxel, reach = 0.4, least = 0) {
  const crown = fill.map((v, c) => (v > bare[c] + 1 / voxel ? 0 : Infinity));
  if (least) for (const group of components(crown.map((v) => (v === 0 ? 1 : 0)), w, h, true).cells) if (group.length * voxel * voxel < least) for (const c of group) crown[c] = Infinity;
  return minimumDisk(crown, w, h, Math.round(reach / voxel)).map((v, c) => (v === 0 ? bare[c] : NaN));
}

/**
 * Empareja el techo y el suelo donde hay sombra de hojas (`shade`, lo de `shaded`): con las hojas moviéndose las fotos no se ponen de
 * acuerdo y salen bultos de unos centímetros. A cada columna le toca la altura de en medio de las que tiene a 20 cm, primero a lo largo
 * y después a lo ancho. Cambia `roofs`, `floors` y `fill` y da las columnas que cambió, para `press`.
 */
export function evenRoofs({ roofs, floors, fill, shade }, w, h, voxel) {
  const r = Math.max(1, Math.round(0.2 / voxel));
  const same = 0.12 / voxel;
  const near = 0.08 / voxel;
  const list = [];
  const middle = (from, to, step, wide) => {
    const some = [];
    for (let c = 0; c < shade.length; c += 1) {
      if (wide(c)) continue;
      const own = Number.isNaN(from[c]) ? shade[c] : from[c];
      const at = step === 1 ? c % w : Math.floor(c / w);
      const [a, b] = [Math.max(-r, -at), Math.min(r, (step === 1 ? w : h) - 1 - at)];
      some.length = 0;
      for (let d = a; d <= b; d += 1) if (Math.abs(from[c + d * step] - own) < same) some.push(from[c + d * step]);
      // Son una docena: ordenarlas así es más rápido que con sort.
      for (let i = 1; i < some.length; i += 1) {
        const v = some[i];
        let k = i - 1;
        for (; k >= 0 && some[k] > v; k -= 1) some[k + 1] = some[k];
        some[k + 1] = v;
      }
      to[c] = some.length > r / 2 ? some[some.length >> 1] : from[c];
    }
  };
  // Las filas, también las que quedan a menos de `r` de la sombra: las usan las columnas.
  const close = minimumDisk(shade.map((v) => (Number.isNaN(v) ? Infinity : 0)), w, h, r);
  const [once, twice] = [Float32Array.from(roofs), Float32Array.from(roofs)];
  middle(roofs, once, 1, (c) => close[c] === Infinity);
  middle(once, twice, w, (c) => Number.isNaN(shade[c]));
  for (let c = 0; c < shade.length; c += 1) {
    if (Number.isNaN(shade[c]) || Number.isNaN(twice[c])) continue;
    if (Math.abs(fill[c] - twice[c]) < near) fill[c] = twice[c];
    if (Math.abs(floors[c] - twice[c]) < near) floors[c] = twice[c];
    if (!(Math.abs((Number.isNaN(roofs[c]) ? floors[c] : roofs[c]) - twice[c]) < near)) continue;
    roofs[c] = twice[c];
    list.push(c);
  }
  return list;
}

/** Deja en `blocks` la superficie de las columnas `list` a la altura que dice `roofs`, menos donde sube algo de ahí, como un tronco. */
export function press(field, blocks, list, roofs, w) {
  const { at, voxel, size: [nx, ny, nz] } = field;
  const [reach, tall] = [Math.round(0.1 / voxel), Math.round(0.3 / voxel)];
  for (const c of list) {
    const [x, y, level] = [c % w, Math.floor(c / w), roofs[c]];
    const column = Math.floor(x / N) + nx * Math.floor(y / N);
    let up = reach;
    for (; up < tall; up += 1) {
      const z = Math.ceil(level) + up;
      const b = z < nz * N ? at[column + nx * ny * Math.floor(z / N)] : -1;
      if (b < 0 || blocks[b][(x % N) + N * ((y % N) + N * (z % N))] > 0) break;
    }
    if (up === tall) continue;
    for (let z = Math.max(0, Math.ceil(level - reach)); z <= Math.min(nz * N - 1, level + reach); z += 1) {
      const b = at[column + nx * ny * Math.floor(z / N)];
      if (b >= 0) blocks[b][(x % N) + N * ((y % N) + N * (z % N))] = Math.max(-127, Math.min(127, ((z - level) / 3) * 127));
    }
  }
}

/** Las columnas que tienen marcadas a más de `part` de las de su alrededor, a `r` celdas hacia cada lado. */
function mostly(mask, w, h, r, part) {
  // Sumando por filas y columnas.
  const sums = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y += 1) for (let x = 0, row = 0; x < w; x += 1) sums[(y + 1) * (w + 1) + x + 1] = sums[y * (w + 1) + x + 1] + (row += mask[y * w + x]);
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y += 1) {
    const [y0, y1] = [Math.max(0, y - r), Math.min(h, y + r + 1)];
    for (let x = 0; x < w; x += 1) {
      const [x0, x1] = [Math.max(0, x - r), Math.min(w, x + r + 1)];
      const some = sums[y1 * (w + 1) + x1] - sums[y0 * (w + 1) + x1] - sums[y1 * (w + 1) + x0] + sums[y0 * (w + 1) + x0];
      out[y * w + x] = some > part * (y1 - y0) * (x1 - x0) ? 1 : 0;
    }
  }
  return out;
}

/**
 * Debajo de qué se puede pasar: la copa de un árbol, una marquesina. Son las columnas donde, debajo de lo más alto, alguna foto midió
 * aire, y las que tienen a la mayoría de su alrededor así. Da el nivel del suelo en cada una, en celdas (NaN en las demás). `roofs`: lo
 * de `roofsOf`; un techo debajo de una hoja es suelo, y no otra hoja, si nadie vio aire debajo de él.
 */
export function floorsOf(field, blocks, { top, w, h }, voxel, roofs = null, rows = blocks.map(rowsOf)) {
  const [nx, ny, nz] = field.size;
  const cells = (m) => Math.max(1, Math.round(m / voxel));
  const least = cells(0.3);
  const open = new Uint8Array(w * h);
  const floor = new Float32Array(w * h).fill(NaN);
  /** Cuántas celdas de aire se midieron debajo del techo. */
  const below = new Uint16Array(w * h);
  const [begin, roof, last] = [new Int32Array(N * N), new Float32Array(N * N), new Float32Array(N * N)];
  const [air, inside] = [new Uint16Array(N * N), new Uint16Array(N * N)];
  const [above, over] = [new Int8Array(N * N), new Uint8Array(N)];
  /** Desde dónde hay algo que mirar en cada fila. */
  const most = new Int32Array(N);
  for (let j = 0; j < ny; j += 1) {
    for (let i = 0; i < nx; i += 1) {
      most.fill(-1);
      over.fill(BLIND);
      for (let y = 0, c = 0; y < N; y += 1) {
        for (let x = 0, cell = (j * N + y) * w + i * N; x < N; x += 1, c += 1, cell += 1) {
          begin[c] = Number.isNaN(top[cell]) ? -1 : Math.floor(top[cell]) - 3;
          if (begin[c] > most[y]) most[y] = begin[c];
          roof[c] = roofs ? roofs[cell] - 3 : NaN;
        }
      }
      last.fill(NaN);
      air.fill(0);
      inside.fill(0);
      above.fill(UNSEEN);
      for (let k = nz - 1; k >= 0; k -= 1) {
        const b = field.at[i + nx * (j + ny * k)];
        if (b < 0) {
          above.fill(UNSEEN);
          over.fill(BLIND);
          continue;
        }
        const [block, kinds] = [blocks[b], rows[b]];
        for (let z = k * N + N - 1; z >= k * N; z -= 1) {
          for (let y = 0, r = (z - k * N) * N; y < N; y += 1, r += 1) {
            if (z > most[y] || (kinds[r] === BLIND && over[y] === BLIND)) continue;
            // Lo que queda más arriba de `begin` sigue sin ver: con la fila sin ver, toda `above` lo está.
            over[y] = kinds[r] === BLIND ? BLIND : MIXED;
            for (let c = y * N, e = r * N; c < y * N + N; c += 1, e += 1) {
              if (z > begin[c]) continue;
              const v = block[e];
              if (v > 0) {
                air[c] += 1;
                if (z < roof[c]) inside[c] += 1;
              } else if (v !== UNSEEN && above[c] > 0) last[c] = z + v / (v - above[c]);
              above[c] = v;
            }
          }
        }
      }
      for (let y = 0, c = 0; y < N; y += 1) {
        for (let x = 0, cell = (j * N + y) * w + i * N; x < N; x += 1, c += 1, cell += 1) {
          below[cell] = inside[c];
          if (air[c] < least) continue;
          open[cell] = 1;
          floor[cell] = last[c];
        }
      }
    }
  }
  const under = mostly(open, w, h, cells(0.4), 0.4);
  // El suelo: lo más bajo que se vio cerca. Lo que está mucho más arriba es otra hoja, y debajo de ella también hay aire.
  const known = marks(floor, (v, c) => under[c] && !Number.isNaN(v));
  const from = nearest(known, w, h, under);
  const spread = floor.map((v, c) => (known[c] ? v : from[c] >= 0 ? floor[from[c]] : Infinity));
  const low = minimumDisk(spread, w, h, cells(0.5));
  const leaf = 1.6 / voxel;
  if (!roofs) return floor.map((v, c) => (!under[c] || low[c] === Infinity ? NaN : known[c] && v - low[c] < leaf ? v : low[c]));
  // Donde se vio un techo con aire debajo, y qué hay abajo. La orilla de una casa también sale así, en una franja angosta: esa no cuenta.
  const beneath = floor.map((v, c) => (known[c] && roofs[c] - v > leaf / 1.6 && below[c] > 0.4 * (roofs[c] - v) ? 1 : 0));
  const wide = maximumDisk(minimumDisk(beneath, w, h, cells(0.2)), w, h, cells(0.2));
  const through = minimumDisk(floor.map((v, c) => (beneath[c] && wide[c] ? v : Infinity)), w, h, cells(0.5));
  // Un pretil no llega a ser un techo, pero está pegado a uno: debajo es macizo.
  const tops = marks(roofs, (v) => !Number.isNaN(v));
  // Rodeado de techo también hay techo, aunque ahí no se haya visto.
  const amid = mostly(tops, w, h, cells(0.2), 0.6);
  const closest = nearest(tops, w, h);
  const heights = roofs.map((v) => (Number.isNaN(v) ? -Infinity : v));
  const beside = maximumDisk(heights, w, h, cells(0.25));
  const further = maximumDisk(heights, w, h, cells(0.6));
  const tall = (v, roof) => v > roof - 0.3 / voxel && v < roof + 1.3 / voxel;
  // El pretil se sigue a lo largo, a la misma altura, aunque en un pedazo no se haya visto el techo que tiene al lado.
  const solid = heights.slice();
  const rim = [];
  const add = (c) => {
    solid[c] = floor[c];
    rim.push(c);
  };
  for (let c = 0; c < w * h; c += 1) if (known[c] && !tops[c] && tall(floor[c], beside[c])) add(c);
  while (rim.length) {
    const c = rim.pop();
    const x = c % w;
    for (const n of [x > 0 ? c - 1 : -1, x < w - 1 ? c + 1 : -1, c - w, c + w]) {
      if (n < 0 || n >= w * h || !known[n] || solid[n] > -Infinity) continue;
      if (Math.abs(floor[n] - floor[c]) < 0.05 / voxel && tall(floor[n], further[n])) add(n);
    }
  }
  // Una franja sin ver entre el techo y su pretil es de la casa, no del patio que hay al otro lado.
  const shut = minimumDisk(maximumDisk(solid, w, h, cells(0.3)), w, h, cells(0.3));
  const house = nearest(marks(solid, (v) => v > -Infinity), w, h);
  return floor.map((v, c) => {
    if (!under[c] || low[c] === Infinity) return NaN;
    if (!known[c] && !tops[c] && through[c] === Infinity && shut[c] > low[c] + 0.6 * leaf) {
      const level = solid[house[c]];
      return level > shut[c] - 1.3 / voxel ? level : shut[c];
    }
    const roof = amid[c] && Number.isNaN(roofs[c]) ? roofs[closest[c]] : roofs[c];
    const pit = through[c] === Infinity && v < roof - 0.6 * leaf;
    if (known[c] && v - low[c] < leaf && !pit) return v;
    if (through[c] !== Infinity) return known[c] && Math.abs(roofs[c] - v) < 2 ? through[c] : low[c];
    if (!Number.isNaN(roof)) return roof;
    return known[c] && solid[c] > -Infinity ? v : low[c];
  });
}

/**
 * Pone en las celdas que nadie vio lo que dice el relleno: sólido debajo, aire encima. Donde se puede pasar por debajo (`floors`),
 * sólido solo un poco más abajo de lo más alto y del techo (`roofs`), y otra vez desde el suelo. Fuera de `site` no deja nada.
 */
export function closeBlocks(field, blocks, { fill, holes }, site, w, floors = null, roofs = null, rows = blocks.map(rowsOf)) {
  const { list, at, size: [nx, ny] } = field;
  const soft = 1.5;
  const [top, floor, roof] = [new Float64Array(N), new Float64Array(N), new Float64Array(N)];
  list.forEach(([i, j, k], b) => {
    const [block, kinds] = [blocks[b], rows[b]];
    const slab = 0.2 / field.voxel;
    for (let y = 0; y < N; y += 1) {
      // Entre qué alturas va lo más alto de la fila. Más arriba es todo aire y, sin suelo aparte, más abajo es todo macizo.
      let [low, high, all, plain] = [Infinity, -Infinity, 0, true];
      for (let x = 0, cell = (j * N + y) * w + i * N; x < N; x += 1, cell += 1) {
        top[x] = fill[cell] - k * N;
        floor[x] = floors ? floors[cell] - k * N : NaN;
        roof[x] = roofs ? roofs[cell] - k * N : NaN;
        if (site[cell]) all += 1;
        if (floor[x] === floor[x]) plain = false;
        low = Math.min(low, top[x]);
        high = Math.max(high, top[x]);
      }
      // Una altura que no se sabe (NaN) deja `low` y `high` sin saber, y no se salta nada.
      for (let z = 0, r = y; z < N; z += 1, r += N) {
        const begin = r * N;
        if (all < N) for (let x = 0, cell = (j * N + y) * w + i * N; x < N; x += 1, cell += 1) if (!site[cell]) block[begin + x] = UNSEEN;
        if (kinds[r] === CLEAR) continue;
        if (all === N && kinds[r] === BLIND && (z - high >= soft || (plain && z - low <= -soft))) {
          block.fill(z > high ? 127 : -127, begin, begin + N);
          continue;
        }
        for (let x = 0, cell = (j * N + y) * w + i * N; x < N; x += 1, cell += 1) {
          if (block[begin + x] !== UNSEEN || !site[cell]) continue;
          const over = z - top[x];
          // La distancia a la superficie más cercana: la de arriba, la de abajo de la losa o la del suelo.
          let away = floor[x] === floor[x] ? Math.max(over, Math.min(-slab - over, z - floor[x])) : over;
          // Un techo visto debajo de una hoja también lleva su losa.
          if (away > 0 && roof[x] < top[x]) away = Math.min(away, Math.max(z - roof[x], roof[x] - slab - z));
          block[begin + x] = Math.max(-127, Math.min(127, (away / soft) * 127));
        }
      }
    }
  });
  const slab = 0.2 / field.voxel;
  for (const { c, level, open } of holes) {
    if (!site[c]) continue;
    const [x, y] = [c % w, Math.floor(c / w)];
    const [i, j] = [Math.floor(x / N), Math.floor(y / N)];
    for (let z = Math.floor(level); z >= (open ? level - slab : 0); z -= 1) {
      const b = at[i + nx * (j + ny * Math.floor(z / N))];
      if (b < 0) break;
      const p = (x % N) + N * ((y % N) + N * (z % N));
      if (blocks[b][p] < 0 && z < level - 2) break;
      blocks[b][p] = Math.max(-127, Math.min(127, (Math.max(z - level, open ? level - slab - z : -Infinity) / soft) * 127));
    }
  }
}

/** Una celda más en cada dirección. */
const P = N + 2;
/** Cuántas de más trae `padded`: una se gasta al emparejar y con las otras dos se mira si algo es fino. */
const W = 3;
const Q = N + 2 * W;

/** Cuántas celdas de sus vecinos lleva cada bloque alrededor. */
const RIM = Q ** 3 - N ** 3;
/** De qué celdas a qué celdas se toma del vecino de atrás (-1), del mismo bloque (0) o del de adelante (1), y en cuál quedan. */
const SPANS = [[N - W, N, 0], [0, N, W], [0, W, N + W]];

/** Lo que vale todo el bloque, si es una sola cosa: 127 (aire), -127 (macizo) o -128 (sin ver). Si tiene de todo, 0. */
function onlyOne(block) {
  const four = new Int32Array(block.buffer, block.byteOffset, block.length / 4);
  const first = four[0];
  if (first !== 0x7f7f7f7f && first !== -0x7f7f7f80 && first !== -0x7e7e7e7f) return 0;
  for (let i = 1; i < four.length; i += 1) if (four[i] !== first) return 0;
  return block[0];
}

/** Los bloques por donde puede pasar la superficie: 1 los que, con sus vecinos, tienen aire y algo macizo. */
export function crossed(field, blocks) {
  const [nx, ny, nz] = field.size;
  const only = Int8Array.from(blocks, onlyOne);
  return Uint8Array.from(field.list, ([i, j, k]) => {
    let [air, solid] = [false, false];
    for (let t = Math.max(0, k - 1); t <= Math.min(nz - 1, k + 1); t += 1) {
      for (let v = Math.max(0, j - 1); v <= Math.min(ny - 1, j + 1); v += 1) {
        for (let u = Math.max(0, i - 1); u <= Math.min(nx - 1, i + 1); u += 1) {
          const n = field.at[u + nx * (v + ny * t)];
          if (n < 0 || only[n] === UNSEEN) continue;
          if (only[n] >= 0) air = true;
          if (only[n] <= 0) solid = true;
        }
      }
    }
    return air && solid ? 1 : 0;
  });
}

/** Las tres celdas de los vecinos que rodean al bloque `b` (-128 donde no hay), en el orden en que las lee `padOf`. */
export function rimOf(field, blocks, b) {
  const [i, j, k] = field.list[b];
  const [nx, ny, nz] = field.size;
  const out = new Int8Array(RIM);
  let to = 0;
  for (let c = 0; c < 3; c += 1) {
    const [z0, z1] = SPANS[c];
    for (let v = 0; v < 3; v += 1) {
      const [y0, y1] = SPANS[v];
      for (let a = 0; a < 3; a += 1) {
        if (a === 1 && v === 1 && c === 1) continue;
        const [x0, x1] = SPANS[a];
        const [p, q, t] = [i + a - 1, j + v - 1, k + c - 1];
        const n = p < 0 || q < 0 || t < 0 || p >= nx || q >= ny || t >= nz ? -1 : field.at[p + nx * (q + ny * t)];
        const cells = (x1 - x0) * (y1 - y0) * (z1 - z0);
        if (n < 0) out.fill(UNSEEN, to, to + cells);
        else {
          const block = blocks[n];
          let put = to;
          for (let z = z0; z < z1; z += 1) for (let y = y0; y < y1; y += 1) for (let e = x0 + N * (y + N * z), end = e + x1 - x0; e < end; e += 1, put += 1) out[put] = block[e];
        }
        to += cells;
      }
    }
  }
  return out;
}

/** El bloque con lo de sus vecinos (`rim`, lo de `rimOf`) alrededor. `out`: dónde ponerlo. */
export function padOf(block, rim, out = new Int8Array(Q ** 3)) {
  let from = 0;
  for (let c = 0; c < 3; c += 1) {
    const [z0, z1, pz] = SPANS[c];
    for (let v = 0; v < 3; v += 1) {
      const [y0, y1, py] = SPANS[v];
      for (let a = 0; a < 3; a += 1) {
        const [x0, x1, px] = SPANS[a];
        const mine = a === 1 && v === 1 && c === 1;
        for (let z = 0; z < z1 - z0; z += 1) {
          for (let y = 0; y < y1 - y0; y += 1) {
            const to = px + Q * (py + y + Q * (pz + z));
            if (mine) out.set(block.subarray(N * (y + N * z), N * (y + N * z) + N), to);
            else for (let x = 0; x < x1 - x0; x += 1, from += 1) out[to + x] = rim[from];
          }
        }
      }
    }
  }
  return out;
}

/**
 * Si la celda sólida `c` es de un tubo, una tabla o una hoja de una o dos celdas: no es un granito suelto y no tiene nada macizo a dos
 * celdas. La aspereza de una pared o del techo no cuenta.
 */
function slim(pad, c) {
  const solid = (at) => pad[at] <= 0 && pad[at] !== UNSEEN;
  let all = 0;
  for (let z = -1; z <= 1; z += 1) for (let y = -1; y <= 1; y += 1) for (let x = -1; x <= 1; x += 1) if (solid(c + x + Q * (y + Q * z))) all += 1;
  if (all < 5) return false;
  for (const [s, a, b] of [[1, Q, Q * Q], [Q, 1, Q * Q], [Q * Q, 1, Q]]) {
    for (const [far, wide, most] of [[-1, 1, 7], [1, 1, 7], [-2, 2, 15], [2, 2, 15]]) {
      let here = 0;
      for (let v = -wide; v <= wide; v += 1) for (let u = -wide; u <= wide; u += 1) if (solid(c + far * s + u * a + v * b)) here += 1;
      if (here >= most) return false;
    }
  }
  return true;
}

/** Hojas: lo que está debajo de lo alto de una copa a más de esto del techo o del suelo (m). */
const LEAF = 0.4;
/** Cuánto se engorda lo fino (de 127): algo menos de una celda por lado, lo que se pierde al emparejar. */
const MORE = 36;

/** Si el punto [x, y, z] (en celdas del campo) es de una copa. `crown`: lo de `shaded`, en `w` por `h` columnas. */
export function inCrown(crown, w, h, voxel, x, y, z) {
  const [u, v] = [Math.floor(x), Math.floor(y)];
  return u >= 0 && v >= 0 && u < w && v < h && z > crown[v * w + u] + LEAF / voxel;
}

/**
 * Lo más alto del techo o del suelo (`roofs`, lo de `roofsOf`) a menos de medio metro de cada columna; -Infinity donde no hay. Un tubo
 * de verja queda por encima; lo que queda por debajo, junto a una pared o debajo de un alero, casi siempre es una pared mal vista.
 */
export function eavesOf(roofs, w, h, voxel) {
  const k = Math.max(1, Math.round(0.25 / voxel));
  const [W2, H2] = [Math.ceil(w / k), Math.ceil(h / k)];
  const most = new Float32Array(W2 * H2).fill(-Infinity);
  for (let v = 0, c = 0; v < h; v += 1) {
    for (let u = 0; u < w; u += 1, c += 1) {
      const at = Math.floor(v / k) * W2 + Math.floor(u / k);
      if (roofs[c] > most[at]) most[at] = roofs[c];
    }
  }
  const wide = new Float32Array(W2 * H2).fill(-Infinity);
  for (let v = 0; v < H2; v += 1) {
    for (let u = 0; u < W2; u += 1) {
      for (let y = Math.max(0, v - 1); y <= Math.min(H2 - 1, v + 1); y += 1) {
        for (let x = Math.max(0, u - 1); x <= Math.min(W2 - 1, u + 1); x += 1) wide[v * W2 + u] = Math.max(wide[v * W2 + u], most[y * W2 + x]);
      }
    }
  }
  return Float32Array.from(roofs, (_, c) => wide[Math.floor(Math.floor(c / w) / k) * W2 + Math.floor((c % w) / k)]);
}

/**
 * Desde qué celda hacia arriba empieza en cada columna del bloque [i, j, k] lo que está a más de `over` m de `ground` (celdas desde el
 * fondo), como lo quiere `evened`. Con lo de `shaded` y LEAF son las hojas; con lo de `eavesOf` y 0, lo que no tapa un techo.
 */
export function leavesOf(ground, w, h, voxel, [i, j, k], over = LEAF) {
  const out = new Float32Array(P * P).fill(Infinity);
  for (let y = 0; y < P; y += 1) {
    for (let x = 0; x < P; x += 1) {
      const [u, v] = [i * N - 1 + x, j * N - 1 + y];
      if (u < 0 || v < 0 || u >= w || v >= h) continue;
      const from = ground[v * w + u] + over / voxel - (k * N - 1);
      if (from < P) out[y * P + x] = from;
    }
  }
  return out;
}

/**
 * Empareja lo medido: cada celda con sus 26 vecinas, las de al lado más que las de las esquinas. Se van los granitos de una sola
 * celda, que en la malla serían miles de triángulos sueltos. Un tubo o una hoja se irían también, porque casi todas sus vecinas son
 * aire: se engordan, si están desde `open` hacia arriba. En las copas (desde `leaves`) todo, porque con el viento cada foto vio la hoja en
 * otro sitio. `leaves` y `open`: lo de `leavesOf`. Recibe lo de `padded` y da dos celdas menos por cada lado.
 */
export function evened(pad, leaves = null, open = null) {
  // Tres de cada cuatro filas son todas de aire, todas macizas o todas sin ver, igual que las de su alrededor: esas quedan como están.
  const only = new Int8Array(Q * Q);
  for (let r = 0; r < only.length; r += 1) {
    const [from, first] = [r * Q, pad[r * Q]];
    if (first > -127 && first < 127) continue;
    let x = 1;
    while (x < Q && pad[from + x] === first) x += 1;
    if (x === Q) only[r] = first;
  }
  const plain = (r) => only[r] !== 0 && [-Q - 1, -Q, -Q + 1, -1, 1, Q - 1, Q, Q + 1].every((d) => only[r + d] === only[r]);
  // Las que hay que emparejar, sumando primero a lo largo de cada fila, después entre filas y después entre capas. En `sure`, cuántas
  // de las que se sumaron se vieron.
  const need = new Uint8Array(Q * Q);
  const [first, second] = [new Uint8Array(Q * Q), new Uint8Array(Q * Q)];
  for (let z = W - 1; z < Q - W + 1; z += 1) {
    for (let y = W - 1, r = y + Q * z; y < Q - W + 1; y += 1, r += 1) {
      if (plain(r)) continue;
      need[r] = 1;
      for (const d of [-Q, 0, Q]) second[r + d] = first[r + d - 1] = first[r + d] = first[r + d + 1] = 1;
    }
  }
  const { along, seenAlong, across, seenAcross } = bench;
  for (let r = 0; r < only.length; r += 1) {
    if (!first[r]) continue;
    for (let c = r * Q + 1, end = c + Q - 2; c < end; c += 1) {
      const [a, b, d] = [pad[c - 1], pad[c], pad[c + 1]];
      along[c] = (a === UNSEEN ? 0 : a) + (b === UNSEEN ? 0 : 2 * b) + (d === UNSEEN ? 0 : d);
      seenAlong[c] = (a === UNSEEN ? 0 : 1) + (b === UNSEEN ? 0 : 2) + (d === UNSEEN ? 0 : 1);
    }
  }
  for (let r = 0; r < only.length; r += 1) {
    if (!second[r]) continue;
    for (let c = r * Q + 1, end = c + Q - 2; c < end; c += 1) {
      across[c] = along[c - Q] + 2 * along[c] + along[c + Q];
      seenAcross[c] = seenAlong[c - Q] + 2 * seenAlong[c] + seenAlong[c + Q];
    }
  }
  const out = new Int8Array(P ** 3);
  const S = Q * Q;
  for (let z = 0, to = 0; z < P; z += 1) {
    for (let y = 0; y < P; y += 1) {
      const r = y + W - 1 + Q * (z + W - 1);
      const mixed = need[r] === 1;
      if (!mixed) {
        const v = only[r];
        out.fill(v, to, to + P);
        if (v === UNSEEN || !leaves) {
          to += P;
          continue;
        }
      }
      for (let x = 0, c = W - 1 + Q * r; x < P; x += 1, c += 1, to += 1) {
        if (mixed) {
          if (pad[c] === UNSEEN) {
            out[to] = UNSEEN;
            continue;
          }
          out[to] = Math.round((across[c - S] + 2 * across[c] + across[c + S]) / (seenAcross[c - S] + 2 * seenAcross[c] + seenAcross[c + S]));
        }
        if (leaves && z >= leaves[y * P + x]) out[to] = Math.max(-127, out[to] - MORE);
        else if (mixed && out[to] > 0 && out[to] < MORE && pad[c] <= 0 && !(open && z < open[y * P + x]) && slim(pad, c)) out[to] -= MORE;
      }
    }
  }
  return out;
}
/** Dónde se hacen las sumas de `evened`: pedir memoria nueva para cada bloque tarda más que sumar. */
const bench = { along: new Int16Array(Q ** 3), seenAlong: new Uint8Array(Q ** 3), across: new Int16Array(Q ** 3), seenAcross: new Uint8Array(Q ** 3) };

/**
 * La superficie de un bloque (`pad`, el de `evened`; [i, j, k], su lugar en el campo de `size` bloques): un vértice por celda
 * cruzada y dos triángulos por cada arista cruzada («surface nets»). Los vértices del borde salen iguales en el bloque vecino,
 * con la misma `key`. {position (celdas desde el origen del campo), key (-1 si no es del borde), index}.
 */
export function surfaceOf(pad, [i, j, k], size, id = new Int32Array(P ** 3)) {
  id.fill(-1);
  let { position, key, index } = room;
  let [vertices, corners] = [0, 0];
  const [NX, NY] = [size[0] * N + 2, size[1] * N + 2];
  const [bx, by, bz] = [i * N - 1, j * N - 1, k * N - 1];
  const [Y, Z] = [P, P * P];
  /** El vértice de la celda `cell`, que está en (x, y, z); -2 si alguna de sus esquinas no se vio. */
  const vertex = (cell, x, y, z) => {
    if (id[cell] !== -1) return id[cell];
    for (let c = 0; c < 8; c += 1) {
      const v = pad[cell + (c & 1) + ((c >> 1) & 1) * Y + (c >> 2) * Z];
      if (v === UNSEEN) return (id[cell] = -2);
      // Un cero justo pondría los vértices de ocho celdas en el mismo sitio: al aligerar quedan sin coser, y al alisar se abre un hueco.
      around[c] = v || -0.5;
    }
    let sx = 0;
    let sy = 0;
    let sz = 0;
    let n = 0;
    for (let e = 0; e < 12; e += 1) {
      const c = EDGES[e] >> 3;
      const bit = EDGES[e] & 7;
      const from = around[c];
      const to = around[c | bit];
      if (from > 0 === to > 0) continue;
      const t = from / (from - to);
      sx += (c & 1) + (bit === 1 ? t : 0);
      sy += ((c >> 1) & 1) + (bit === 2 ? t : 0);
      sz += (c >> 2) + (bit === 4 ? t : 0);
      n += 1;
    }
    if (vertices === key.length) {
      position = room.position = longer(position);
      key = room.key = longer(key);
    }
    const gx = bx + x;
    const gy = by + y;
    const gz = bz + z;
    position[vertices * 3] = gx + sx / n;
    position[vertices * 3 + 1] = gy + sy / n;
    position[vertices * 3 + 2] = gz + sz / n;
    key[vertices] = x <= 1 || y <= 1 || z <= 1 || x >= N || y >= N || z >= N ? gx + 1 + NX * (gy + 1 + NY * (gz + 1)) : -1;
    vertices += 1;
    return (id[cell] = vertices - 1);
  };
  /** Los dos triángulos de la arista cruzada que tienen en común esas cuatro celdas. El lado de afuera es el del aire. */
  const quad = (a, b, c, d, air) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    if (corners + 6 > index.length) index = room.index = longer(index);
    index[corners] = index[corners + 3] = a;
    index[corners + 1] = c;
    index[corners + 2] = b;
    index[corners + 4] = d;
    index[corners + 5] = c;
    if (!air) {
      index[corners + 1] = b;
      index[corners + 2] = index[corners + 4] = c;
      index[corners + 5] = d;
    }
    corners += 6;
  };
  // Cómo es cada fila: 1 toda aire, -1 toda maciza, 2 toda sin ver, 0 de todo. Entre dos iguales no pasa la superficie.
  const kinds = new Int8Array(P * P);
  const kindOf = (v) => (v === UNSEEN ? 2 : v > 0 ? 1 : -1);
  for (let r = 0; r < kinds.length; r += 1) {
    const kind = kindOf(pad[r * P]);
    let x = 1;
    while (x < P && kindOf(pad[r * P + x]) === kind) x += 1;
    if (x === P) kinds[r] = kind;
  }
  const even = (kind, other) => other === kind || other === 2;
  for (let z = 1; z <= N; z += 1) {
    for (let y = 1; y <= N; y += 1) {
      const r = y + P * z;
      if (kinds[r] === 2 || (kinds[r] && even(kinds[r], kinds[r + 1]) && even(kinds[r], kinds[r + P]))) continue;
      for (let x = 1, cell = 1 + P * r; x <= N; x += 1, cell += 1) {
        const here = pad[cell];
        if (here === UNSEEN) continue;
        const air = here > 0;
        let there = pad[cell + 1];
        if (there !== UNSEEN && there > 0 !== air) quad(vertex(cell - Y - Z, x, y - 1, z - 1), vertex(cell - Z, x, y, z - 1), vertex(cell, x, y, z), vertex(cell - Y, x, y - 1, z), air);
        there = pad[cell + Y];
        if (there !== UNSEEN && there > 0 !== air) quad(vertex(cell - Z - 1, x - 1, y, z - 1), vertex(cell - 1, x - 1, y, z), vertex(cell, x, y, z), vertex(cell - Z, x, y, z - 1), air);
        there = pad[cell + Z];
        if (there !== UNSEEN && there > 0 !== air) quad(vertex(cell - 1 - Y, x - 1, y - 1, z), vertex(cell - Y, x, y - 1, z), vertex(cell, x, y, z), vertex(cell - 1, x - 1, y, z), air);
      }
    }
  }
  return { position: position.slice(0, vertices * 3), key: key.slice(0, vertices), index: index.slice(0, corners) };
}
/** Las doce aristas de una celda: `esquina << 3 | hacia dónde` (1, 2 o 4: x, y o z). */
const EDGES = Uint8Array.of(1, 2, 4, 10, 12, 17, 20, 28, 33, 34, 42, 49);
const around = new Float64Array(8);
/** Dónde va poniendo `surfaceOf` lo que saca; crece si hace falta. */
const room = { position: new Float64Array(3 * 8192), key: new Float64Array(8192), index: new Uint32Array(6 * 8192) };
const longer = (a) => {
  const out = new a.constructor(a.length * 2);
  out.set(a);
  return out;
};
