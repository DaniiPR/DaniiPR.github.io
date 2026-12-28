// Los edificios y los árboles de la vista 3D: cómo salen de un mapa de alturas y cómo se leen los del USGS,
// con un barrio y una red de mentira. Corre con: node --test mini4pro/test/edificios.test.mjs
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { roofMap, surroundings } from "../surroundings.js";
import { fromPlane, loadHeights, nearby, toPlane } from "../lidar-source.js";

const near = (a, b, most, what) => assert.ok(Math.abs(a - b) <= most, `${what}: ${a} y debía ser ${b}`);

/**
 * Un pedazo de barrio de 80 × 80 m en celdas de 1 m, en una cuesta de 4 %: una casa de 14 × 9 m girada
 * 20° con un tanque, un árbol, un carro y un poste.
 */
function street({ size = 80 } = {}) {
  let s = 7;
  const any = () => (s = (s * 16807) % 2147483647) / 2147483647 - 0.5;
  const [top, floor] = [new Float32Array(size * size), new Float32Array(size * size)];
  const [c, d] = [Math.cos(Math.PI / 9), Math.sin(Math.PI / 9)];
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const k = j * size + i;
      const [x, y] = [i + 0.5, j + 0.5];
      floor[k] = 100 + 0.04 * x;
      let z = floor[k] + 0.05 * any();
      const [u, v] = [(x - 30) * c + (y - 30) * d, -(x - 30) * d + (y - 30) * c];
      if (Math.abs(u) < 7 && Math.abs(v) < 4.5) z = 104.6 + 0.04 * any();
      if (Math.abs(u - 3) < 1.2 && Math.abs(v - 1) < 1.2) z = 106.4;
      const r = Math.hypot(x - 60, y - 55);
      if (r < 5) z = floor[k] + 7 - 0.12 * r * r + 1.6 * any();
      if (Math.abs(x - 15) < 2 && Math.abs(y - 60) < 1) z = floor[k] + 1.5;
      if (i === 70 && j === 10) z = floor[k] + 10;
      top[k] = z;
    }
  }
  return { top, floor, width: size, height: size, cell: 1 };
}

const boundsOf = (points, axis) => {
  const values = points.filter((_, i) => i % 3 === axis);
  return [Math.min(...values), Math.max(...values)];
};

test("edificios: una casa girada sale con sus paredes rectas, su techo a su altura y su tanque", () => {
  const { buildings } = surroundings(street(), { peaks: false });
  assert.equal(buildings.length, 1);
  const [house] = buildings;
  near(house.area, 14 * 9, 14, "área del techo");
  near(house.height, 3.4, 0.3, "altura sobre el suelo");
  // El techo es plano, aunque el suelo esté inclinado, y el tanque sobresale.
  const roof = house.roof.filter((_, i) => i % 3 === 2);
  near(Math.min(...roof), 104.6, 0.1, "techo");
  near(Math.max(...roof), 106.4, 0.3, "tanque");
  // Las paredes llegan al suelo por el lado más bajo.
  near(boundsOf(house.wall, 2)[0], 100.9 - 0.3, 0.4, "pie de las paredes");
  // Los bordes de afuera van en el giro de la casa.
  for (const [x0, y0, x1, y1] of house.outline) {
    const turn = (((Math.atan2(y1 - y0, x1 - x0) * 180) / Math.PI + 360) % 90) - 20;
    near(turn, 0, 3, "giro de un lado");
  }
  assert.equal(house.wall.length / 3, house.facing.length);
});

test("edificios: el árbol es una copa, y ni el carro ni el poste salen", () => {
  const { trees } = surroundings(street(), { peaks: false });
  const [x0, x1] = boundsOf(trees.top, 0);
  const [y0, y1] = boundsOf(trees.top, 1);
  assert.ok(x0 >= 54 && x1 <= 66 && y0 >= 49 && y1 <= 61, `la copa va de ${x0},${y0} a ${x1},${y1}`);
  assert.ok(boundsOf(trees.top, 2)[1] > 107, "la copa tiene su altura");
  near(boundsOf(trees.skirt, 2)[0], 102.2, 0.3, "la falda llega al suelo");
});

test("edificios: la altura del techo en un punto, para despegar de él: la casa, su tanque, y nada en la calle ni bajo el árbol", () => {
  const grid = street();
  const roofAt = roofMap(surroundings(grid, { peaks: false }).buildings, grid);
  const at = (u, v) => [30 + u * Math.cos(Math.PI / 9) - v * Math.sin(Math.PI / 9), 30 + u * Math.sin(Math.PI / 9) + v * Math.cos(Math.PI / 9)];
  for (const spot of [at(-3, 0), at(-6, -3.5), at(6, 3.5), at(0, -2)]) near(roofAt(...spot), 104.6, 0.1, `techo en ${spot}`);
  near(roofAt(...at(3, 1)), 106.4, 0.3, "encima del tanque");
  for (const spot of [at(-9, 0), at(0, 7), [60, 55], [15, 60], [70.5, 10.5], [-1, 5], [5, 81]]) assert.equal(roofAt(...spot), null, `sin techo en ${spot}`);
});

test("edificios: un sitio vacío no da nada", () => {
  const flat = new Float32Array(900).fill(12);
  assert.deepEqual(surroundings({ top: flat, floor: flat, width: 30, height: 30, cell: 1 }), { buildings: [], trees: { top: [], skirt: [] } });
});

test("lidar: las coordenadas planas van y vuelven", () => {
  // El origen de la proyección, y puntos en las puntas de la isla y en Vieques.
  const [e, n] = toPlane(17 + 5 / 6, -(66 + 13 / 30));
  near(e, 200000, 1e-6, "este");
  near(n, 200000, 1e-6, "norte");
  for (const [lat, lon] of [[18.5, -67.2], [17.95, -65.9], [18.12, -65.4]]) {
    const back = fromPlane(...toPlane(lat, lon));
    near(back[0], lat, 1e-9, "latitud");
    near(back[1], lon, 1e-9, "longitud");
  }
});

// ---- Una red de mentira con mapas inventados en el formato de los del USGS ----

/** LZW de TIFF. */
function lzw(bytes) {
  const out = [];
  let [bits, have, width, next, table] = [0, 0, 9, 258, new Map()];
  const emit = (code) => {
    bits = (bits << width) | code;
    have += width;
    while (have >= 8) {
      out.push((bits >> (have - 8)) & 255);
      have -= 8;
      bits &= (1 << have) - 1;
    }
  };
  emit(256);
  let word = "";
  const codeOf = (w) => (w.length === 1 ? w.charCodeAt(0) : table.get(w));
  for (const byte of bytes) {
    const longer = word + String.fromCharCode(byte);
    if (longer.length === 1 || table.has(longer)) {
      word = longer;
      continue;
    }
    emit(codeOf(word));
    table.set(longer, next++);
    if (next === 4094) {
      emit(256);
      [width, next, table] = [9, 258, new Map()];
    } else if (next + 1 > 1 << width) width++;
    word = String.fromCharCode(byte);
  }
  emit(codeOf(word));
  next++;
  if (next + 1 > 1 << width && width < 12) width++;
  emit(257);
  if (have) out.push((bits << (8 - have)) & 255);
  return Uint8Array.from(out);
}

/** Un GeoTIFF de una sola imagen: por filas sin comprimir, o en bloques con LZW y el predictor de números con coma. */
function tiff(size, valueAt, { tile = 0, rows = 2 } = {}) {
  const blocks = [];
  if (tile) {
    for (let by = 0; by < size; by += tile) {
      for (let bx = 0; bx < size; bx += tile) {
        const raw = new Uint8Array(tile * tile * 4);
        for (let y = 0; y < tile; y++) {
          const line = new Uint8Array(new Float32Array(tile).map((_, x) => (bx + x < size && by + y < size ? valueAt(bx + x, by + y) : 0)).buffer);
          const row = raw.subarray(y * tile * 4, (y + 1) * tile * 4);
          for (let x = 0; x < tile; x++) for (let b = 0; b < 4; b++) row[(3 - b) * tile + x] = line[4 * x + b];
          for (let i = row.length - 1; i > 0; i--) row[i] -= row[i - 1];
        }
        blocks.push(lzw(raw));
      }
    }
  } else {
    for (let y = 0; y < size; y += rows) blocks.push(new Uint8Array(Float32Array.from({ length: size * rows }, (_, i) => valueAt(i % size, y + Math.floor(i / size))).buffer));
  }
  const tags = [[256, [size]], [257, [size]], [259, [tile ? 5 : 1]], [317, [tile ? 3 : 1]]];
  if (tile) tags.push([322, [tile]], [323, [tile]]);
  else tags.push([278, [rows]]);
  const lists = 8 + 2 + 12 * (tags.length + 2) + 4;
  const data = lists + 8 * blocks.length;
  const offsets = [];
  blocks.reduce((at, block) => (offsets.push(at), at + block.length), data);
  tags.push([tile ? 324 : 273, offsets], [tile ? 325 : 279, blocks.map((b) => b.length)]);
  const file = new Uint8Array(offsets.at(-1) + blocks.at(-1).length);
  const view = new DataView(file.buffer);
  view.setUint16(0, 0x4949);
  view.setUint16(2, 42, true);
  view.setUint32(4, 8, true);
  view.setUint16(8, tags.length, true);
  let list = lists;
  tags.forEach(([tag, values], i) => {
    const at = 10 + 12 * i;
    view.setUint16(at, tag, true);
    view.setUint16(at + 2, 4, true);
    view.setUint32(at + 4, values.length, true);
    if (values.length === 1) return view.setUint32(at + 8, values[0], true);
    view.setUint32(at + 8, list, true);
    for (const value of values) {
      view.setUint32(list, value, true);
      list += 4;
    }
  });
  blocks.forEach((block, i) => file.set(block, offsets[i]));
  return file;
}

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

/** Contesta con `files` (Map: final de la dirección → bytes) y anota lo que se pidió. */
function network(files) {
  const asked = [];
  globalThis.fetch = async (url, { headers } = {}) => {
    asked.push(`${url} ${headers?.Range}`);
    const name = [...files.keys()].find((end) => String(url).endsWith(end));
    if (!name) return new Response("", { status: 404 });
    const [, from, to] = headers.Range.match(/^bytes=(\d+)-(\d+)$/).map(Number);
    return new Response(files.get(name).slice(from, to + 1), { status: 206 });
  };
  return asked;
}

// Un punto cualquiera de la montaña, cerca de donde se juntan dos mosaicos.
const [E, N] = [195000, 240000];
const [LAT, LON] = fromPlane(E + 10, N + 480);
/** Una altura distinta en cada metro, para que un corrimiento de una celda se note. */
const landAt = (e, n) => 300 + 0.25 * (e - E) + 0.03125 * (n - N);

/** Los dos mosaicos de esa zona, de la entrega `unit`: lo más alto queda 5 m sobre el suelo. */
function published(unit) {
  const files = new Map();
  for (const e of [E - 1000, E]) {
    files.set(`_${unit}_D24/spatial_metadata/contractor_provided/maximum_height_surface_rasters/${e}_${N}.tif`, tiff(1000, (x, y) => landAt(e + x + 0.5, N + 999.5 - y) + 5));
    files.set(`_${unit}_D24/TIFF/USGS_OPR_PR_PuertoRicoUSVI_D24_${e}_${N}.tif`, tiff(1000, (x, y) => landAt(e + x + 0.5, N + 999.5 - y), { tile: 512 }));
  }
  return files;
}
const east = published(6);

test("lidar: lee lo más alto y el suelo a los dos lados de donde se juntan dos mosaicos", async () => {
  network(east);
  const grid = await loadHeights(LAT, LON, 60);
  assert.deepEqual([grid.width, grid.height, grid.missing], [120, 120, 0]);
  assert.deepEqual([grid.e0, grid.n0], [E - 50, N + 540]);
  for (const [i, j] of [[0, 0], [49, 30], [50, 30], [119, 119]]) {
    const right = landAt(grid.e0 + i + 0.5, grid.n0 - j - 0.5);
    near(grid.floor[j * 120 + i], right, 1e-3, `suelo en ${i},${j}`);
    near(grid.top[j * 120 + i], right + 5, 1e-3, `lo más alto en ${i},${j}`);
  }
  const [lat, lon] = grid.toLatLon(60, 60);
  near(lat, LAT, 1e-5, "latitud del centro");
  near(lon, LON, 1e-5, "longitud del centro");
});

test("lidar: encuentra la entrega del oeste, y donde falta un mosaico sigue con lo que hay", async () => {
  const west = published(4);
  for (const name of [...west.keys()]) if (name.includes(`${E - 1000}_`)) west.delete(name);
  network(west);
  const grid = await loadHeights(LAT, LON, 60);
  assert.equal(grid.missing, 50 * 120);
  // Lo que falta toma la altura de lo más cercano: que no quede un hueco.
  near(grid.floor[30 * 120], grid.floor[30 * 120 + 50], 1e-3, "suelo donde falta");
  assert.ok(!grid.top.some(Number.isNaN));
});

test("lidar: donde no hay LiDAR da null, y sin red da error", async () => {
  const asked = network(new Map());
  assert.equal(await loadHeights(LAT, LON, 60), null);
  assert.ok(asked.length > 0);
  asked.length = 0;
  assert.equal(await loadHeights(40.4, -3.7, 60), null);
  assert.equal(asked.length, 0, "fuera de Puerto Rico ni se pregunta");
  globalThis.fetch = async () => {
    throw new TypeError("Failed to fetch");
  };
  await assert.rejects(loadHeights(LAT, LON, 60));
  globalThis.fetch = async () => new Response("", { status: 503 });
  await assert.rejects(loadHeights(LAT, LON, 60));
});

test("lidar: la app lo lee por su cuenta (LidarTiles.kt), con las mismas direcciones y sin salir a internet", async () => {
  network(new Map());
  const asked = [];
  const read = async (path, from, to) => {
    asked.push(path);
    const name = [...east.keys()].find((end) => path.endsWith(end));
    return name ? east.get(name).slice(from, to + 1).buffer : null;
  };
  const grid = await loadHeights(LAT, LON, 60, read);
  near(grid.floor[0], landAt(grid.e0 + 0.5, grid.n0 - 0.5), 1e-3, "suelo");
  assert.ok(asked.every((path) => /^(metadata|OPR)\/[A-Za-z0-9_/]+\.tif$/.test(path)), asked[0]);
  assert.equal(await loadHeights(LAT, LON, 60, async () => null), null);
});

test("lidar: al volver a abrir la vista no se baja otra vez, y si falló sí", async () => {
  const around = nearby();
  globalThis.fetch = async () => new Response("", { status: 503 });
  await assert.rejects(around(LAT, LON, 60));
  const asked = network(east);
  const place = await around(LAT, LON, 60);
  assert.equal(place.grid.width, 120);
  assert.match(place.credit, /USGS/);
  assert.ok(Array.isArray(place.buildings) && place.trees.top);
  const before = asked.length;
  assert.ok(before > 0);
  await around(LAT, LON, 60);
  assert.equal(asked.length, before);
});

test("lidar: una misión que se corre un poco pide los mismos pedazos", async () => {
  const asked = network(east);
  await loadHeights(LAT, LON, 60);
  const first = new Set(asked);
  asked.length = 0;
  await loadHeights(...fromPlane(E + 14, N + 485), 60);
  assert.deepEqual(asked.filter((one) => !first.has(one)), []);
});

test("los archivos de la vista 3D llevan la misma versión en la página y en lo que se guarda para abrir sin internet", () => {
  const source = (name) => readFileSync(new URL(`../${name}`, import.meta.url), "utf8");
  const versions = (text, name) => [...text.matchAll(new RegExp(`${name}\\?v=(\\w+)`, "g"))].map(([, v]) => v);
  for (const name of ["view3d.js", "lidar-source.js"]) {
    const [page] = versions(source("app.js"), name);
    assert.ok(page, name);
    assert.deepEqual(versions(source("keep.js"), name), [page], name);
  }
});

test("la vista 3D avisa que no salen postes ni cables", () => {
  assert.match(readFileSync(new URL("../view3d.js", import.meta.url), "utf8"), /No salen postes ni cables/);
});
