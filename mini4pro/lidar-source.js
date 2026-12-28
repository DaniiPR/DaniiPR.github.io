// Las alturas del LiDAR del USGS para Puerto Rico (proyecto PR_PuertoRicoUSVI_D24, volado de diciembre
// de 2023 a marzo de 2025), leídas directo de donde el USGS las publica: lo más alto en cada metro y
// el suelo sin casas ni árboles. Sin servidor propio: solo se pide el pedazo que hace falta. Es del
// dominio público. Sin DOM, y el mismo archivo en la web y en la app, que lo pide por su cuenta.
import { roofMap, surroundings } from "./surroundings.js?v=20261228c";

/** De quién son las alturas y de cuándo. */
export const CREDIT = "USGS, 2023 a 2025";
const ROOT = "https://prd-tnm.s3.amazonaws.com/StagedProducts/Elevation/";
const PROJECT = "PR_PuertoRicoUSVI_D24";
/** La isla grande está partida en dos entregas: este (6) y oeste (4). Vieques es la 1 y Culebra la 3. */
const UNITS = [6, 4, 1, 3, 2, 5];
/** Fuera de Puerto Rico y las Islas Vírgenes [sur, oeste, norte, este] ni se pregunta. */
const COVERED = [17.6, -68.1, 18.6, -64.5];
const topPath = (unit, e, n) => `metadata/${PROJECT}/PR_PuertoRicoUSVI_${unit}_D24/spatial_metadata/contractor_provided/maximum_height_surface_rasters/${e}_${n}.tif`;
const floorPath = (unit, e, n) => `OPR/Projects/${PROJECT}/PR_PuertoRicoUSVI_${unit}_D24/TIFF/USGS_OPR_${PROJECT}_${e}_${n}.tif`;
const TILE = 1000;
/** Las filas que se piden juntas, siempre las mismas: lo ya bajado sirve aunque la misión se corra un poco. */
const ROWS = 100;

// ---- Coordenadas planas de Puerto Rico (EPSG:6566): cónica conforme de Lambert, en metros ----
const RAD = Math.PI / 180;
const [A, F] = [6378137, 1 / 298.257222101];
const ECC = Math.sqrt(F * (2 - F));
const [LAT0, LON0, SP1, SP2, FALSE] = [17 + 5 / 6, -(66 + 13 / 30), 18 + 13 / 30, 18 + 1 / 30, 200000];
const tOf = (lat) => {
  const s = ECC * Math.sin(lat);
  return Math.tan(Math.PI / 4 - lat / 2) / ((1 - s) / (1 + s)) ** (ECC / 2);
};
const mOf = (lat) => Math.cos(lat) / Math.sqrt(1 - (ECC * Math.sin(lat)) ** 2);
const CONE = Math.log(mOf(SP1 * RAD) / mOf(SP2 * RAD)) / Math.log(tOf(SP1 * RAD) / tOf(SP2 * RAD));
const SCALE = (A * mOf(SP1 * RAD)) / (CONE * tOf(SP1 * RAD) ** CONE);
const RHO0 = SCALE * tOf(LAT0 * RAD) ** CONE;

/** [este, norte] en metros. */
export function toPlane(lat, lon) {
  const rho = SCALE * tOf(lat * RAD) ** CONE;
  const angle = CONE * (lon - LON0) * RAD;
  return [FALSE + rho * Math.sin(angle), FALSE + RHO0 - rho * Math.cos(angle)];
}

/** [latitud, longitud] de un punto en metros. */
export function fromPlane(e, n) {
  const [x, y] = [e - FALSE, RHO0 - (n - FALSE)];
  const t = (Math.hypot(x, y) / SCALE) ** (1 / CONE);
  let lat = Math.PI / 2 - 2 * Math.atan(t);
  for (let i = 0; i < 8; i++) {
    const s = ECC * Math.sin(lat);
    lat = Math.PI / 2 - 2 * Math.atan(t * ((1 - s) / (1 + s)) ** (ECC / 2));
  }
  return [lat / RAD, LON0 + Math.atan2(x, y) / CONE / RAD];
}

// ---- GeoTIFF: solo lo que usan estos archivos ----

/** Lo que no está publicado: ahí no hay LiDAR. Cualquier otro error es de la red. */
class Missing extends Error {}

/** Lo más que se espera por un pedazo (ms). */
const PATIENCE = 40000;

/** Baja del USGS los bytes `from` a `to` de un archivo. Null si no está publicado. */
export async function download(path, from, to) {
  const response = await fetch(ROOT + path, { headers: { Range: `bytes=${from}-${to}` }, signal: AbortSignal.timeout?.(PATIENCE) });
  if (response.status === 403 || response.status === 404) return null;
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const data = await response.arrayBuffer();
  return response.status === 206 ? data : data.slice(from, to + 1);
}

/** Como `read`, pero sin pedir dos veces el mismo pedazo: guarda los últimos `most`. */
export function remembered(read = download, most = 40) {
  const kept = new Map();
  return (path, from, to) => {
    const key = `${path} ${from}-${to}`;
    let data = kept.get(key);
    if (!data) {
      data = read(path, from, to);
      kept.set(key, data);
      // Lo que falló se vuelve a pedir.
      data.catch(() => kept.get(key) === data && kept.delete(key));
      if (kept.size > most) kept.delete(kept.keys().next().value);
    }
    return data;
  };
}

/** Un pedazo de `file` = { path, read }. */
async function part({ path, read }, from, size) {
  const data = await read(path, from, from + size - 1);
  if (!data) throw new Missing(path);
  return data;
}

/** Las imágenes de un GeoTIFF (la entera y las reducidas), con los datos de sus bloques. */
async function pages(file) {
  let head = await part(file, 0, 65536);
  let view = new DataView(head);
  if (view.getUint16(0) !== 0x4949 || view.getUint16(2, true) !== 42) throw new Error("GeoTIFF");
  const need = async (from, size) => {
    if (from + size <= head.byteLength) return [view, from];
    return [new DataView(await part(file, from, size)), 0];
  };
  const found = [];
  for (let at = view.getUint32(4, true); at && found.length < 8; ) {
    let [v, p] = await need(at, 4096);
    const count = v.getUint16(p, true);
    const tags = {};
    for (let i = 0; i < count; i++) {
      const q = p + 2 + 12 * i;
      const [tag, type, n] = [v.getUint16(q, true), v.getUint16(q + 2, true), v.getUint32(q + 4, true)];
      const size = { 3: 2, 4: 4 }[type];
      if (!size) continue;
      const read = (w, o) => Array.from({ length: n }, (_, k) => (size === 2 ? w.getUint16(o + 2 * k, true) : w.getUint32(o + 4 * k, true)));
      tags[tag] = n * size <= 4 ? read(v, q + 8) : read(...(await need(v.getUint32(q + 8, true), n * size)));
    }
    at = v.getUint32(p + 2 + 12 * count, true);
    const [width, height] = [tags[256][0], tags[257][0]];
    const tiled = Boolean(tags[322]);
    found.push({
      file, width, height, tiled,
      blockWidth: tiled ? tags[322][0] : width,
      blockHeight: tiled ? tags[323][0] : tags[278][0],
      offsets: tags[324] ?? tags[273],
      sizes: tags[325] ?? tags[279],
      compression: tags[259]?.[0] ?? 1,
      predictor: tags[317]?.[0] ?? 1,
    });
  }
  return found;
}

function lzw(source, size) {
  const out = new Uint8Array(size);
  const [starts, lengths] = [new Uint32Array(4097), new Uint16Array(4097)];
  let [at, bits, have, width, next, filled, last] = [0, 0, 0, 9, 258, 0, -1];
  while (filled < size) {
    while (have < width && at < source.length) {
      bits = ((bits << 8) | source[at++]) >>> 0;
      have += 8;
    }
    if (have < width) break;
    const code = (bits >>> (have - width)) & ((1 << width) - 1);
    have -= width;
    bits &= (1 << have) - 1;
    if (code === 257) break;
    if (code === 256) {
      [width, next, last] = [9, 258, -1];
      continue;
    }
    const begin = filled;
    // La entrada nueva es lo de antes y el primer byte de esto, que quedan seguidos en la salida.
    if (last >= 0 && next < 4096) {
      starts[next] = last;
      lengths[next] = begin - last + 1;
      next++;
    }
    if (code < 256) out[filled++] = code;
    else if (code < next) for (let i = 0; i < lengths[code]; i++) out[filled++] = out[starts[code] + i];
    else throw new Error("LZW");
    if (next + 1 >= 1 << width && width < 12) width++;
    last = begin;
  }
  return out;
}

function decode(page, bytes) {
  const { blockWidth: w, blockHeight: h } = page;
  const raw = page.compression === 5 ? lzw(bytes, w * h * 4) : bytes;
  if (page.predictor !== 3) return new Float32Array(raw.slice().buffer);
  // Predictor de números con coma: los bytes van separados por peso y cada uno es la resta con el anterior.
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const row = raw.subarray(y * w * 4, (y + 1) * w * 4);
    for (let i = 1; i < row.length; i++) row[i] = (row[i] + row[i - 1]) & 255;
    for (let x = 0; x < w; x++) for (let b = 0; b < 4; b++) out[(y * w + x) * 4 + b] = row[(3 - b) * w + x];
  }
  return new Float32Array(out.buffer);
}

/** Copia a `target` (una rejilla de 1 m con esquina noroeste en `e0`, `n0`) lo que cubre un mosaico. */
async function copyTile(page, e, n, target, { e0, n0, width, height }) {
  const pixel = TILE / page.width;
  const [left, top] = [e0 - e, n + TILE - n0];
  const [x0, x1] = [Math.max(0, Math.floor(left / pixel)), Math.min(page.width, Math.ceil((left + width) / pixel))];
  const [y0, y1] = [Math.max(0, Math.floor(top / pixel)), Math.min(page.height, Math.ceil((top + height) / pixel))];
  if (x0 >= x1 || y0 >= y1) return;
  const { blockWidth: bw, blockHeight: bh } = page;
  const across = Math.ceil(page.width / bw);
  const values = new Float32Array((x1 - x0) * (y1 - y0));
  const put = (block, bx, by) => {
    for (let y = Math.max(y0, by * bh); y < Math.min(y1, (by + 1) * bh); y++) {
      for (let x = Math.max(x0, bx * bw); x < Math.min(x1, (bx + 1) * bw); x++) values[(y - y0) * (x1 - x0) + x - x0] = block[(y - by * bh) * bw + x - bx * bw];
    }
  };
  if (!page.tiled && page.compression === 1) {
    // Filas seguidas sin comprimir.
    const strips = Math.max(1, Math.round(ROWS / bh));
    const jobs = [];
    for (let first = Math.floor(y0 / bh / strips) * strips; first * bh < y1; first += strips) {
      const last = Math.min(first + strips, page.offsets.length) - 1;
      const from = page.offsets[first];
      jobs.push(
        part(page.file, from, page.offsets[last] + page.sizes[last] - from).then((data) => {
          for (let b = first; b <= last; b++) put(new Float32Array(data.slice(page.offsets[b] - from, page.offsets[b] - from + page.sizes[b])), 0, b);
        }),
      );
    }
    await Promise.all(jobs);
  } else {
    const jobs = [];
    for (let by = Math.floor(y0 / bh); by * bh < y1; by++) {
      for (let bx = Math.floor(x0 / bw); bx * bw < x1; bx++) {
        const k = by * across + bx;
        jobs.push(part(page.file, page.offsets[k], page.sizes[k]).then((data) => put(decode(page, new Uint8Array(data)), bx, by)));
      }
    }
    await Promise.all(jobs);
  }
  for (let j = 0; j < height; j++) {
    const y = Math.floor((top + j + 0.5) / pixel);
    if (y < y0 || y >= y1) continue;
    for (let i = 0; i < width; i++) {
      const x = Math.floor((left + i + 0.5) / pixel);
      if (x < x0 || x >= x1) continue;
      const v = values[(y - y0) * (x1 - x0) + x - x0];
      if (v > -100 && v < 2000) target[j * width + i] = v;
    }
  }
}

/** El mosaico con esquina en `te`, `tn`: sus dos mapas, o null si ninguna entrega lo tiene. */
async function openTile(read, te, tn) {
  for (const unit of UNITS) {
    try {
      const [top] = await pages({ path: topPath(unit, te, tn), read });
      const reduced = await pages({ path: floorPath(unit, te, tn), read });
      // El suelo, a 1 m por píxel: la mitad del detalle y un cuarto de los datos.
      return { top, floor: reduced.find((p) => p.width === TILE) ?? reduced[0] };
    } catch (error) {
      if (!(error instanceof Missing)) throw error;
    }
  }
  return null;
}

/** Las alturas en un cuadrado de `half` metros a cada lado de un punto, o null si no hay LiDAR ahí. Error si falla la red. */
export async function loadHeights(lat, lon, half, read = download) {
  if (!(lat > COVERED[0] && lon > COVERED[1] && lat < COVERED[2] && lon < COVERED[3])) return null;
  const [e, n] = toPlane(lat, lon).map(Math.round);
  const size = 2 * Math.ceil(half);
  const grid = { width: size, height: size, cell: 1, e0: e - size / 2, n0: n + size / 2 };
  const top = new Float32Array(size * size).fill(NaN);
  const floor = new Float32Array(size * size).fill(NaN);
  const jobs = [];
  for (let te = Math.floor(grid.e0 / TILE) * TILE; te < grid.e0 + size; te += TILE) {
    for (let tn = Math.floor((grid.n0 - size) / TILE) * TILE; tn < grid.n0; tn += TILE) {
      jobs.push(
        openTile(read, te, tn).then(async (tile) => {
          if (tile) await Promise.all([copyTile(tile.top, te, tn, top, grid), copyTile(tile.floor, te, tn, floor, grid)]);
          return Boolean(tile);
        }),
      );
    }
  }
  const found = await Promise.all(jobs);
  if (!found.some(Boolean)) return null;
  // Donde falta uno de los dos vale el otro; donde faltan los dos (el mar, un hueco), lo más cercano que haya.
  const known = [];
  for (let k = 0; k < top.length; k++) {
    if (Number.isNaN(floor[k])) floor[k] = top[k];
    if (Number.isNaN(top[k])) top[k] = floor[k];
    if (!Number.isNaN(floor[k])) known.push(k);
  }
  if (!known.length) return null;
  const missing = top.length - known.length;
  for (let q = 0; missing && q < known.length; q++) {
    const k = known[q];
    const x = k % size;
    for (const w of [x > 0 ? k - 1 : -1, x < size - 1 ? k + 1 : -1, k - size, k + size]) {
      if (w < 0 || w >= top.length || !Number.isNaN(floor[w])) continue;
      top[w] = floor[w] = floor[k];
      known.push(w);
    }
  }
  return { ...grid, top, floor, missing, toLatLon: (x, y) => fromPlane(grid.e0 + x, grid.n0 - y) };
}

/**
 * La opción `around` de view3d.js: lo que hay alrededor de un punto. `read(path, from, to)` da un pedazo
 * de un archivo del USGS, como `download`. Guarda las últimas alturas: al volver a abrir la vista no se bajan otra vez.
 */
export function nearby(read = download) {
  let last = null;
  return async (lat, lon, half) => {
    const key = [lat.toFixed(6), lon.toFixed(6), Math.ceil(half)].join();
    if (last?.key !== key) last = { key, heights: loadHeights(lat, lon, half, read) };
    const mine = last;
    try {
      const grid = await mine.heights;
      if (!grid) return null;
      const found = surroundings(grid);
      return { grid, ...found, roofAt: roofMap(found.buildings, grid), credit: CREDIT };
    } catch (error) {
      if (last === mine) last = null;
      throw error;
    }
  };
}
