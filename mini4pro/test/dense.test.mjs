// El modelo 3D desde las fotos, con una escena inventada y sin tarjeta gráfica: un patio con una casa, un hueco que ninguna foto
// vio, un cable y un poste. Corre con: node --test mini4pro/test/dense.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { areaOf, halfOf, helpful, measuredArea, partnersOf, rangesOf, sizeFor, slidesOf, within } from "../dense.js";
import { bricksOf, closeBlocks, crossed, eavesOf, evened, evenRoofs, fillTop, floorsOf, inCrown, leavesOf, padOf, press, rimOf, roofsOf, shaded, siteOf, surfaceOf, topOf } from "../dense-mesh.js";
import { choose, exposed, finer, gainsOf, hiddenColors, joined, layout, neighbours, shelves, smoothNormals, steadied, vertexNormals, withoutGhosts } from "../dense-paint.js";
import { roofCells, surfaceAt, trueHeights } from "../dense-roof.js";
import { smoothMesh, withoutCrumbs } from "../dense-smooth.js";
import { addThin } from "../dense-thin.js";
import { poseAtRow, poseOf, project } from "../align.js";
import { denseJob } from "../photos-model.js";

const N = 64;
const VOXEL = 0.1;
const near = (a, b, e, what) => assert.ok(Math.abs(a - b) <= e, `${what}: ${a}, y debía dar ${b} ± ${e}`);

/** Una cámara que mira hacia abajo desde (x, y, z). */
const above = (x, y, z) => ({ R: [1, 0, 0, 0, -1, 0, 0, 0, -1], C: [x, y, z] });

/** Seis fotos en fila, a 20 m, cada 2.5 m, y un suelo de puntos que ven todas las que lo tienen a menos de 9 m de lado. */
function row() {
  const poses = [0, 1, 2, 3, 4, 5].map((i) => above(i * 2.5, 0, 20));
  const cloud = { points: [], start: [0], photo: [] };
  for (let x = -5; x < 18; x += 0.5) {
    for (let y = -6; y <= 6; y += 0.5) {
      const seen = poses.map((_, i) => i).filter((i) => Math.abs(poses[i].C[0] - x) < 9);
      if (seen.length < 2) continue;
      cloud.points.push(x, y, x > 4 && x < 8 ? 3 : 0);
      cloud.photo.push(...seen);
      cloud.start.push(cloud.photo.length);
    }
  }
  return { poses, cloud };
}

test("cada foto se compara con las que ven lo mismo desde un ángulo bueno", () => {
  const { poses, cloud } = row();
  const partners = partnersOf(poses, cloud, 4);
  for (const [i, list] of partners.entries()) {
    assert.ok(list.length >= 2 && list.length <= 4 && !list.includes(i));
    assert.equal(new Set(list).size, list.length);
  }
  // La de al lado queda a unos 7 grados: hace falta para lo alto. La que sigue, a unos 14.
  assert.ok(partners[0].includes(1) && partners[0].includes(2));
  // Las que no se van a usar no acompañan a nadie.
  assert.ok(partnersOf(poses, cloud, 4, (j) => j !== 1).every((list) => !list.includes(1)));
});

test("con muchas fotos se queda con las que mejor ven el área, y con todas si hacen falta", () => {
  // Cien fotos a 12 m sobre la casa, cien sobre el patio de al lado, que la alcanzan a ver de refilón, y cien que no la ven.
  const grid = (x0) => Array.from({ length: 100 }, (_, i) => above(x0 + (i % 10), Math.floor(i / 10), 12));
  const poses = [...grid(0), ...grid(12), ...grid(40)];
  const cameras = poses.map(() => ({ lens: [1500, 1008, 756], size: [2016, 1512] }));
  const points = [];
  for (let x = -4; x < 54; x += 0.5) for (let y = -4; y < 14; y += 0.5) points.push(x, y, 0);
  const house = (x, y) => x > 1 && x < 8 && y > 1 && y < 8;
  const ids = helpful(poses, cameras, { points }, house);
  assert.equal(ids.length, 140);
  assert.deepEqual(ids, [...ids].sort((a, b) => a - b));
  const over = ids.filter((i) => i < 100).length;
  assert.ok(over > 80 && ids.every((i) => i < 200), `${over} de encima de la casa`);
  // Con unas pocas no se ve bien todo el terreno: se usan todas. Y si caben grandes, no hay que escoger.
  assert.equal(helpful(poses, cameras, { points }, () => true, { most: 20 }).length, 300);
  assert.equal(helpful(poses.slice(0, 180), cameras, { points }, house).length, 180);
  assert.equal(helpful(poses, cameras, { points }, () => false).length, 300, "sin puntos en el área");
});

test("la distancia que se busca cubre el suelo y el techo, con margen", () => {
  const { poses, cloud } = row();
  for (const [close, far, middle] of rangesOf(poses, cloud)) {
    assert.ok(close > 5 && close < 17 && far > 20, `${close} a ${far}`);
    near(middle, 20, 0.01, "en medio");
  }
  assert.equal(rangesOf([above(0, 0, 20)], { points: [0, 0, 0], start: [0, 1], photo: [0] })[0], null);
});

test("el tamaño de trabajo baja con muchas fotos o con una tarjeta chica", () => {
  assert.equal(sizeFor(60, 2016, 1485, [14, 14, 14]).width, 2016);
  assert.equal(sizeFor(160, 2016, 1485, [14]).width, 2016);
  assert.equal(sizeFor(300, 2016, 1485, [14]).width, 1344);
  assert.equal(sizeFor(500, 2016, 1485, [14]).width, 1008);
  const small = sizeFor(60, 2016, 1485, [14], 1008);
  assert.deepEqual([small.width, small.height], [1008, 756]);
  near(sizeFor(60, 2016, 1485, [14]).voxel, 0.019, 0.0015, "celda");
  assert.equal(sizeFor(60, 2016, 1485, [500]).voxel, 0.08);
});

test("de un cuadro de video se usa solo lo que la cámara vio", () => {
  const work = { width: 2016, height: 1512, focal: 1500 };
  assert.deepEqual(halfOf({ lens: [1500, 1008, 756], size: [2016, 1512] }, work), [1008, 756]);
  // Más ancho que alto: arriba y abajo no hay nada.
  assert.deepEqual(halfOf({ lens: [1500, 960, 540], size: [1920, 1080] }, work), [960, 540]);
});

test("el terreno llega hasta donde vieron las fotos del vuelo, no hasta donde vio el video", () => {
  const cloud = { points: [], start: [0], photo: [] };
  const add = (x, y, ...photos) => {
    cloud.points.push(x, y, 0);
    cloud.photo.push(...photos);
    cloud.start.push(cloud.photo.length);
  };
  for (let x = 0; x < 20; x += 0.5) for (let y = 0; y < 20; y += 0.5) if (Math.hypot(x - 10, y - 10) > 2) add(x, y, 0, 1);
  for (let x = 40; x < 60; x += 0.5) for (let y = 0; y < 20; y += 0.5) add(x, y, 2, 3);
  const inside = areaOf(cloud, [true, true, false, false]);
  assert.ok(inside(5, 5) && inside(10, 10), "el hueco de en medio también");
  assert.ok(!inside(50, 10) && !inside(28, 10));
  assert.ok(areaOf({ points: [], start: [0], photo: [] }, [])(99, 99));
});

test("de lo medido queda el pedazo más grande, sin lo salteado de lejos", () => {
  const ground = [];
  for (let x = 0; x < 20; x += 0.1) for (let y = 0; y < 10; y += 0.1) ground.push(x, y, 0);
  // Lejos: puntos salteados, y una mancha buena pero suelta.
  const far = [];
  for (let x = 60; x < 90; x += 1) for (let y = 0; y < 30; y += 1) far.push(x, y, 0);
  for (let x = 40; x < 43; x += 0.1) for (let y = 0; y < 3; y += 0.1) far.push(x, y, 0);
  const inside = measuredArea([Float32Array.from(ground), Float32Array.from(far)], (x) => x < 15, 10);
  assert.ok(inside(1, 1) && inside(14, 9) && inside(-1, 5), "con 2 m de orilla");
  assert.ok(!inside(17, 5), "lo que ya estaba afuera sigue afuera");
  assert.ok(!inside(70, 10) && !inside(41, 1) && !inside(-5, 5));
  const all = () => true;
  assert.equal(measuredArea([Float32Array.of(0, 0, 0)], all, 10), all);
});

test("las esquinas marcadas encierran el terreno, aunque tenga entradas", () => {
  const inside = within([[0, 0], [10, 0], [10, 10], [5, 4], [0, 10]]);
  assert.ok(inside(2, 2) && inside(1, 7) && inside(9, 7));
  assert.ok(!inside(5, 8) && !inside(-1, 2) && !inside(11, 5));
});

/** El patio: suelo en 0, casa de 6 × 4 m y 3 m de alto, un cable de 10 m a 5 m de alto y un poste de 4 m. */
const HOUSE = [5, 11, 6, 10, 3];
function yard(x, y) {
  if (x > HOUSE[0] && x < HOUSE[1] && y > HOUSE[2] && y < HOUSE[3]) return HOUSE[4];
  if (Math.abs(y - 13.05) < 0.1 && x > 3 && x < 13) return 5;
  if (Math.hypot(x - 14.05, y - 4.05) < 0.16) return 4;
  return 0;
}
/** Lo que las fotos desde arriba dicen de cada celda: a menos de tres celdas de la superficie; más abajo, nada. Las paredes no se ven. */
function measured() {
  const field = bricksOf((add) => {
    for (let x = 0.05; x < 16; x += VOXEL) for (let y = 0.05; y < 16; y += VOXEL) add(x, y, yard(x, y));
  }, VOXEL, 5);
  const blocks = field.list.map(([i, j, k]) => {
    const block = new Int8Array(N ** 3).fill(-128);
    for (let y = 0; y < N; y += 1) {
      for (let x = 0; x < N; x += 1) {
        const [X, Y] = [field.origin[0] + (i * N + x) * VOXEL, field.origin[1] + (j * N + y) * VOXEL];
        if (X < 0 || Y < 0 || X >= 16 || Y >= 16) continue;
        // Un hueco de 1 × 1 m en el patio que ninguna foto vio.
        if (X > 1.5 && X < 2.5 && Y > 1.5 && Y < 2.5) continue;
        for (let z = 0; z < N; z += 1) {
          const over = (field.origin[2] + (k * N + z) * VOXEL - yard(X, Y)) / VOXEL;
          if (over > -3) block[x + N * (y + N * z)] = Math.max(-127, Math.min(127, (over / 3) * 127));
        }
      }
    }
    return block;
  });
  return { field, blocks };
}

function modelOf() {
  const { field, blocks } = measured();
  const surface = topOf(field, blocks);
  const site = siteOf(surface, VOXEL);
  const filled = fillTop(surface, VOXEL);
  closeBlocks(field, blocks, filled, site, surface.w);
  const position = [];
  const index = [];
  const shared = new Map();
  const through = crossed(field, blocks);
  field.list.forEach((at, b) => {
    if (!through[b]) return;
    const part = surfaceOf(evened(padOf(blocks[b], rimOf(field, blocks, b))), at, field.size);
    const id = Array.from(part.key, (key, v) => {
      if (key >= 0 && shared.has(key)) return shared.get(key);
      position.push(...[0, 1, 2].map((c) => field.origin[c] + part.position[v * 3 + c] * VOXEL));
      if (key >= 0) shared.set(key, position.length / 3 - 1);
      return position.length / 3 - 1;
    });
    for (const v of part.index) index.push(id[v]);
  });
  return { field, surface, site, filled, position, index };
}

const model = modelOf();
/** Los triángulos con el centro dentro de una caja: [área, normal en z, altura del centro]. */
function* inside([x0, x1, y0, y1, z0, z1]) {
  const { position: p, index } = model;
  for (let t = 0; t < index.length; t += 3) {
    const v = [0, 1, 2].map((k) => p.slice(index[t + k] * 3, index[t + k] * 3 + 3));
    const [x, y, z] = [0, 1, 2].map((c) => (v[0][c] + v[1][c] + v[2][c]) / 3);
    if (x < x0 || x > x1 || y < y0 || y > y1 || z < z0 || z > z1) continue;
    const [a, b] = [1, 2].map((k) => v[k].map((q, c) => q - v[0][c]));
    const n = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    const long = Math.hypot(...n);
    yield { area: long / 2, up: long ? n[2] / long : 0, z };
  }
}

test("los bloques vecinos quedan pegados y la malla no tiene agujeros", () => {
  assert.ok(model.field.list.length >= 9);
  const { position: p, index } = model;
  const near3 = neighbours(Uint32Array.from(index));
  let open = 0;
  for (let e = 0; e < near3.length; e += 1) {
    if (near3[e] >= 0) continue;
    const [a, b] = [index[e], index[e % 3 === 2 ? e - 2 : e + 1]];
    const edge = [a, b].every((v) => [0, 1].some((c) => p[v * 3 + c] < 0.6 || p[v * 3 + c] > 15.3));
    if (!edge) open += 1;
  }
  assert.equal(open, 0, "lados sueltos lejos de la orilla");
});

test("el techo sale a su altura y con su área, y las caras miran hacia afuera", () => {
  const roof = [...inside([HOUSE[0] + 0.3, HOUSE[1] - 0.3, HOUSE[2] + 0.3, HOUSE[3] - 0.3, 2, 4])];
  assert.ok(roof.length > 1000);
  for (const t of roof) {
    near(t.z, 3, 0.01, "altura del techo");
    assert.ok(t.up > 0.99);
  }
  // Lo que tapa vista desde arriba, con la orilla.
  const all = [...inside([HOUSE[0] - 0.3, HOUSE[1] + 0.3, HOUSE[2] - 0.3, HOUSE[3] + 0.3, 0.5, 4])].filter((t) => t.up > 0);
  near(all.reduce((s, t) => s + t.area * t.up, 0), 23.5, 0.6, "área del techo");
});

test("las paredes que nadie vio se cierran, y el hueco del patio queda al nivel del suelo", () => {
  const walls = [...inside([HOUSE[0] - 0.3, HOUSE[1] + 0.3, HOUSE[2] - 0.3, HOUSE[3] + 0.3, 0.4, 2.6])].filter((t) => Math.abs(t.up) < 0.3);
  near(walls.reduce((s, t) => s + t.area, 0), 20 * 2.2, 4, "área de las paredes");
  const hole = [...inside([1.4, 2.6, 1.4, 2.6, -2, 6])];
  assert.ok(hole.length > 100);
  for (const t of hole) near(t.z, 0, 0.12, "altura del hueco");
});

test("debajo de un cable no se levanta una pared, y debajo de un poste sí", () => {
  const under = (box) => [...inside(box)].filter((t) => Math.abs(t.up) < 0.5).reduce((s, t) => s + t.area, 0);
  assert.equal(under([4, 12, 12.6, 13.5, 1, 4]), 0);
  assert.ok(under([13.7, 14.4, 3.7, 4.4, 1, 3.5]) > 1.5);
});

test("lo que queda afuera del terreno no entra", () => {
  const { site, surface } = model;
  let area = 0;
  for (const v of site) area += v;
  near(area * VOXEL * VOXEL, 256, 8, "terreno");
  const lonely = { top: Float32Array.from(surface.top), w: surface.w, h: surface.h };
  // Dos manchas sueltas de medio metro.
  for (let k = 0; k < 5; k += 1) lonely.top[(surface.h - 3) * surface.w + surface.w - 4 - k] = 3;
  assert.deepEqual([...siteOf(lonely, VOXEL)].reduce((s, v) => s + v, 0), area);
});

test("debajo de la copa de un árbol queda aire, y debajo de la casa no", () => {
  // Una copa plana de 4 × 4 m a 4 m de alto, con el suelo medido por debajo; al lado, un techo donde nada se vio por debajo.
  const crown = (x, y) => x > 2 && x < 6 && y > 2 && y < 6;
  const roof = (x, y) => x > 9 && x < 13 && y > 2 && y < 6;
  const field = bricksOf((add) => {
    for (let x = 0.05; x < 15; x += VOXEL) for (let y = 0.05; y < 9; y += VOXEL) add(x, y, 0), (crown(x, y) || roof(x, y)) && add(x, y, 4);
  }, VOXEL, 5);
  const blocks = field.list.map(([i, j, k]) => {
    const block = new Int8Array(N ** 3).fill(-128);
    for (let z = 0; z < N; z += 1) for (let y = 0; y < N; y += 1) for (let x = 0; x < N; x += 1) {
      const [X, Y, Z] = [i, j, k].map((b, c) => field.origin[c] + (b * N + [x, y, z][c]) * VOXEL);
      if (X < 0 || Y < 0 || X > 15 || Y > 9) continue;
      const cut = (d) => Math.max(-127, Math.min(127, (d / VOXEL / 3) * 127));
      if (crown(X, Y) || roof(X, Y)) {
        if (Z > 3.7) block[x + N * (y + N * z)] = cut(Z - 4);
        else if (crown(X, Y) && Z < 2 && Z > -0.3) block[x + N * (y + N * z)] = cut(Z);
      } else if (Z > -0.3) block[x + N * (y + N * z)] = cut(Z);
    }
    return block;
  });
  const top = topOf(field, blocks);
  const floors = floorsOf(top, VOXEL);
  const cell = (x, y) => Math.round((y - field.origin[1]) / VOXEL) * top.w + Math.round((x - field.origin[0]) / VOXEL);
  near(floors[cell(4, 4)] * VOXEL + field.origin[2], 0, 0.06, "suelo debajo de la copa");
  assert.ok(Number.isNaN(floors[cell(11, 4)]) && Number.isNaN(floors[cell(7.5, 4)]));
  closeBlocks(field, blocks, fillTop(top, VOXEL), siteOf(top, VOXEL), top.w, floors);
  const at = (x, y, z) => {
    const c = [x, y, z].map((v, a) => Math.round((v - field.origin[a]) / VOXEL));
    const b = field.at[(c[0] >> 6) + field.size[0] * ((c[1] >> 6) + field.size[1] * (c[2] >> 6))];
    return blocks[b][(c[0] & 63) + N * ((c[1] & 63) + N * (c[2] & 63))];
  };
  assert.ok(at(4, 4, 3) > 0 && at(4, 4, 2.4) > 0, "aire debajo de la copa");
  assert.ok(at(4, 4, 3.9) < 0 && at(4, 4, -0.2) < 0, "la copa y el suelo siguen sólidos");
  assert.ok(at(11, 4, 3) < 0 && at(11, 4, 1) < 0, "la casa, cerrada");
});

/** Un bloque con sus tres celdas de más por lado, como el de `padded`: `f(x, y, z)` da lo medido en cada celda del bloque. */
const Q = N + 6;
const P = N + 2;
const block = (f) => Int8Array.from({ length: Q ** 3 }, (_, c) => Math.max(-128, Math.min(127, f((c % Q) - 3, (Math.floor(c / Q) % Q) - 3, Math.floor(c / Q / Q) - 3))));
/** La celda (x, y, z) del bloque en lo que da `evened`. */
const cell = (out, x, y, z) => out[x + 1 + P * (y + 1 + P * (z + 1))];

test("los granitos de una sola celda se emparejan y un plano queda donde estaba", () => {
  const out = evened(block((x, y, z) => (x === 17 && y === 17 && z === 37 ? -20 : x === 7 && y === 7 && z === 47 ? -128 : Math.max(-127, (z - 27) * 42))));
  assert.equal(out.length, P ** 3);
  assert.ok(cell(out, 17, 17, 37) > 0, "el granito ya no es sólido");
  assert.equal(cell(out, 3, 3, 27), 0);
  assert.equal(cell(out, 7, 7, 47), -128, "lo que nadie vio sigue sin verse");
});

test("un tubo de verja no se borra al emparejar, y la aspereza de un techo sí", () => {
  // Un tubo de dos celdas de grueso, un techo en z = 10 y en él una costra de una celda de alto.
  const tube = (x, z) => Math.round((Math.hypot(x - 30.5, z - 40.5) - 1) * 42);
  const crust = (x, y, z) => z === 11 && x > 5 && x < 9 && y > 5 && y < 9;
  const out = evened(block((x, y, z) => (crust(x, y, z) ? -10 : Math.max(-127, Math.min(tube(x, z), (z - 10) * 42)))));
  for (let y = 0; y < N; y += 1) assert.ok(cell(out, 30, y, 40) <= 0 && cell(out, 31, y, 41) <= 0, `el tubo sigue en y = ${y}`);
  assert.ok(cell(out, 28, 20, 40) > 0 && cell(out, 33, 20, 41) > 0, "y no engorda más de una celda");
  assert.ok(cell(out, 7, 7, 11) > 0, "la costra del techo se va");
  assert.equal(cell(out, 40, 40, 10), 0, "el techo no se mueve");
  // El mismo tubo, pero un techo a 40 cm de su lado queda más alto: es una pared mal vista y se empareja como todo.
  const [w, voxel] = [N, 0.1];
  const low = Float32Array.from({ length: w * w }, () => 10);
  const eave = Float32Array.from({ length: w * w }, (_, c) => (c % w > 34 ? 50 : c % w < 10 ? NaN : 10));
  const beside = (roofs) => cell(evened(block((x, y, z) => Math.max(-127, Math.min(tube(x, z), (z - 10) * 42))), null, leavesOf(eavesOf(roofs, w, w, voxel), w, w, voxel, [0, 0, 0], 0)), 31, 20, 41);
  assert.ok(beside(low) <= 0 && beside(eave) > 0, "junto a un alero no se engorda");
});

test("las hojas se engordan solo debajo de una copa y lejos del techo", () => {
  // Una copa sobre las columnas de x < 20: debajo, el techo está a 5 celdas de alto.
  const [w, h] = [N * 2, N];
  const crown = Float32Array.from({ length: w * h }, (_, c) => (c % w < 20 ? 5 : NaN));
  const voxel = 0.1;
  const leaves = leavesOf(crown, w, h, voxel, [0, 0, 0]);
  assert.ok(leavesOf(crown, w, h, voxel, [1, 0, 0]).every((v) => v === Infinity), "en el bloque de al lado no hay copa");
  assert.ok(inCrown(crown, w, h, voxel, 4.5, 8, 9.5) && !inCrown(crown, w, h, voxel, 4.5, 8, 8.5), "a más de 40 cm del techo");
  assert.ok(!inCrown(crown, w, h, voxel, 30, 8, 20) && !inCrown(crown, w, h, voxel, -1, 8, 20));
  // Una hoja que no llegó a quedar sólida, igual dentro y fuera de la copa, y otra cosa igual pegada al techo.
  const pad = block((x, y, z) => ((z === 30 || z === 7) && y % 8 < 5 ? 5 : Math.max(-127, Math.min(60, (z - 5) * 42))));
  const [plain, thick] = [evened(pad), evened(pad, leaves)];
  assert.ok(cell(thick, 10, 2, 30) < cell(plain, 10, 2, 30), "la hoja se engorda");
  assert.ok(cell(thick, 10, 2, 30) <= 0);
  assert.equal(cell(thick, 40, 2, 30), cell(plain, 40, 2, 30), "fuera de la copa, no");
  assert.equal(cell(thick, 10, 2, 7), cell(plain, 10, 2, 7), "pegado al techo, tampoco");
});

test("donde el volumen da cero justo, no salen dos vértices en el mismo sitio", () => {
  // Un techo plano a media celda con celdas sueltas que dan cero.
  const P = N + 2;
  const pad = Int8Array.from({ length: P ** 3 }, (_, at) => Math.max(-127, Math.min(127, (Math.floor(at / P / P) - 30.5) * 42)));
  for (const [x, y] of [[12, 12], [30, 41], [31, 41]]) pad[x + P * (y + P * 31)] = 0;
  const { position } = surfaceOf(pad, [0, 0, 0], [1, 1, 1]);
  const places = new Set();
  for (let i = 0; i < position.length; i += 3) places.add(Array.from(position.subarray(i, i + 3), Math.fround).join());
  assert.equal(places.size, position.length / 3);
});

// ---------- El arreglo de la malla ----------

/** Una caja de `s` metros por lado con el centro en (x, y, z), con las caras hacia afuera o hacia adentro. */
function box(mesh, [x, y, z], [sx, sy, sz], inward = false) {
  const o = mesh.position.length / 3;
  for (let k = 0; k < 8; k += 1) mesh.position.push(x + (k & 1 ? sx : -sx) / 2, y + (k & 2 ? sy : -sy) / 2, z + (k & 4 ? sz : -sz) / 2);
  const faces = [[0, 2, 1], [1, 2, 3], [4, 5, 6], [5, 7, 6], [0, 1, 4], [1, 5, 4], [2, 6, 3], [3, 6, 7], [0, 4, 2], [2, 4, 6], [1, 3, 5], [3, 7, 5]];
  for (const [a, b, c] of faces) mesh.index.push(o + a, o + (inward ? c : b), o + (inward ? b : c));
}

test("se van los pedacitos del aire y las burbujas, y se quedan la casa y un poste", () => {
  const mesh = { position: [], index: [] };
  box(mesh, [0, 0, 1.5], [8, 8, 3]);
  box(mesh, [10, 0, 2], [0.08, 0.08, 4]);
  box(mesh, [6, 6, 5], [0.1, 0.1, 0.1]);
  box(mesh, [0, 0, 1.5], [1, 1, 1], true);
  box(mesh, [20, 0, 1.5], [3, 3, 3]);
  const index = Uint32Array.from(mesh.index);
  const out = withoutCrumbs(Float32Array.from(mesh.position), index);
  assert.deepEqual([...new Set(Array.from(out, (v) => v >> 3))], [0, 1, 4]);
  // El cubito de 10 cm se queda si es de algo que se escogió aparte.
  const kept = withoutCrumbs(Float32Array.from(mesh.position), index, { keep: (x) => Math.abs(x - 6) < 0.2 });
  assert.deepEqual([...new Set(Array.from(kept, (v) => v >> 3))], [0, 1, 2, 4]);
});

test("un tramo suelto de la baranda se queda, y un pedazo ancho de casi un metro no", () => {
  const mesh = { position: [], index: [] };
  box(mesh, [0, 0, 1.5], [8, 8, 3]);
  box(mesh, [0, 8, 4], [2, 0.05, 0.05]);
  box(mesh, [0, -8, 4], [0.85, 0.18, 0.02]);
  const out = withoutCrumbs(Float32Array.from(mesh.position), Uint32Array.from(mesh.index));
  assert.deepEqual([...new Set(Array.from(out, (v) => v >> 3))], [0, 1]);
});

test("un pedacito del techo que toca el resto por un lado de cuatro triángulos no se cae", () => {
  // Dos tapas de 10 cm pegadas al filo de una casa: ese lado es de cuatro triángulos, y sus vecinos se pueden emparejar mal.
  const mesh = { position: [], index: [] };
  box(mesh, [0, 0, 1.5], [8, 8, 3]);
  const o = mesh.position.length / 3;
  mesh.position.push(0, -4, 3.1, 0, -4.1, 3);
  mesh.index.push(4, 5, o, 5, 4, o + 1);
  const index = Uint32Array.from(mesh.index);
  assert.equal(withoutCrumbs(Float32Array.from(mesh.position), index).length, index.length);
});

// ---------- Lo fino ----------

/** Un techo a 1 m con lo que las fotos ven encima: `things` son [x, y, z] en celdas con su voto. */
function roofWith(things) {
  const voxel = 0.02;
  const field = { list: [], at: new Int32Array(8), size: [2, 2, 2], origin: [0, 0, 0] };
  for (let b = 0; b < 8; b += 1) [field.list[b], field.at[b]] = [[b & 1, (b >> 1) & 1, b >> 2], b];
  const blocks = field.list.map(([, , k]) => Int8Array.from({ length: N ** 3 }, (_, at) => Math.max(-127, Math.min(127, (k * N + Math.floor(at / N / N) - 20) * 42))));
  const seen = field.list.map(() => []);
  for (const [x, y, z, vote] of things) seen[(x >> 6) + 2 * ((y >> 6) + 2 * (z >> 6))].push((((x % N) + N * ((y % N) + N * (z % N))) << 8) | vote);
  return { field, blocks, voxel, seen: seen.map((list) => Uint32Array.from(list)), value: (x, y, z) => blocks[(x >> 6) + 2 * ((y >> 6) + 2 * (z >> 6))][(x % N) + N * ((y % N) + N * (z % N))] };
}
/** Un poste de 3 × 3 celdas de `from` a `to`, visto por la mitad de las fotos. */
function* post(cx, cy, from, to, vote = 128 | 100) {
  for (let z = from; z <= to; z += 1) for (let x = cx - 1; x <= cx + 1; x += 1) for (let y = cy - 1; y <= cy + 1; y += 1) yield [x, y, z, vote];
}

test("una antena que varias fotos ven vuelve, aunque pase de un bloque a otro, y baja hasta el techo", () => {
  const roof = roofWith([...post(64, 40, 45, 110)]);
  const before = roof.value(30, 30, 20);
  const { pieces, joined, has } = addThin(roof.field, roof.blocks, roof.seen, roof.voxel);
  assert.deepEqual([pieces, joined], [1, 1]);
  for (const z of [46, 63, 64, 109]) assert.ok(roof.value(64, 40, z) < 0 && has(64, 40, z), `a ${z} celdas hay antena`);
  for (const z of [22, 30, 44]) assert.ok(roof.value(64, 40, z) < 0, `a ${z} celdas llega el poste`);
  assert.ok(roof.value(70, 40, 80) > 0 && roof.value(64, 40, 115) > 0, "alrededor sigue el aire");
  assert.equal(roof.value(30, 30, 20), before);
  assert.ok(!has(30, 30, 20));
});

test("lo que ven pocas fotos, lo muy chico y lo pegado al techo no se ponen", () => {
  const roof = roofWith([
    ...post(30, 30, 40, 90, 100), // sin votos bastantes para empezar
    ...post(90, 30, 60, 66), // 14 cm en el aire
    ...Array.from({ length: 40 }, (_, i) => [40 + i, 90, 25, 128 | 100]), // una raya a 10 cm del techo
  ]);
  const before = roof.blocks.map((block) => block.slice());
  const { pieces, joined } = addThin(roof.field, roof.blocks, roof.seen, roof.voxel);
  assert.deepEqual([pieces, joined], [0, 0]);
  assert.deepEqual(roof.blocks, before);
});

test("lo fino no se pone donde no se está modelando", () => {
  const roof = roofWith([...post(90, 40, 45, 110)]);
  for (const b of [1, 5]) roof.blocks[b].fill(-128);
  assert.equal(addThin(roof.field, roof.blocks, roof.seen, roof.voxel).pieces, 0);
});

test("el techo áspero queda parejo, con su filo y sin moverse de su sitio", () => {
  // Dos aguas que se juntan en x = 0, a 30 grados, en celdas de 2 cm con unos milímetros de aspereza.
  const [w, h, step] = [41, 21, 0.02];
  const slope = Math.tan(Math.PI / 6);
  let seed = 7;
  const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 0.006;
  const position = [];
  const index = [];
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) position.push((x - 20) * step, y * step, -Math.abs(x - 20) * step * slope + noise());
  for (let y = 0; y + 1 < h; y += 1) for (let x = 0; x + 1 < w; x += 1) {
    const v = y * w + x;
    index.push(v, v + 1, v + w, v + 1, v + w + 1, v + w);
  }
  const p = Float32Array.from(position);
  const ids = Uint32Array.from(index);
  // Cuánto se tuercen los triángulos, en grados, y a qué altura queda el filo.
  const look = () => {
    const normal = smoothNormals(p, ids, new Int32Array(ids.length).fill(-1));
    let sum = 0;
    for (let k = 0; k < ids.length; k += 3) {
      const side = Math.sign(p[ids[k] * 3] + p[ids[k + 1] * 3] + p[ids[k + 2] * 3]) * 0.5;
      const q = (k / 3) * 4;
      sum += Math.acos(Math.min(1, normal[q] * side + normal[q + 2] * Math.cos(Math.PI / 6))) ** 2;
    }
    const ridge = Array.from({ length: h }, (_, y) => p[(y * w + 20) * 3 + 2]);
    return { rough: (Math.sqrt(sum / (ids.length / 3)) * 180) / Math.PI, ridge: ridge.reduce((s, v) => s + v, 0) / h };
  };
  const before = look().rough;
  smoothMesh(p, ids, neighbours(ids), { most: 0.04 });
  const after = look();
  assert.ok(after.rough < before * 0.6, `aspereza: ${after.rough}, antes ${before}`);
  near(after.ridge, 0, 0.006, "altura del filo");
  const moved = (q, k) => Math.hypot(q[k] - position[k], q[k + 1] - position[k + 1], q[k + 2] - position[k + 2]);
  for (let k = 0; k < p.length; k += 3) assert.ok(moved(p, k) <= 0.0401);
  // Con un límite por vértice, los de la mitad de atrás casi no se mueven.
  const q = Float32Array.from(position);
  const limit = Float32Array.from({ length: q.length / 3 }, (_, v) => (v < (w * h) / 2 ? 0.0005 : 0.04));
  smoothMesh(q, ids, neighbours(ids), { most: 0.04, limit });
  let far = 0;
  for (let v = 0; v < limit.length; v += 1) {
    assert.ok(moved(q, v * 3) <= limit[v] + 1e-4);
    far = Math.max(far, moved(q, v * 3));
  }
  assert.ok(far > 0.001, "los demás sí");
});

// ---------- El techo ----------

/** Un patio con una casa de 6 × 5 m y 3 m de alto, con un pretil de 60 cm, y una tapia de 2 m alrededor del patio. En celdas de 5 cm. */
function walled() {
  const [w, h, cell] = [240, 200, 0.05];
  const z = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const wall = Math.min(x, y, w - 1 - x, h - 1 - y);
      const house = Math.min(x - 60, y - 50, 180 - x, 150 - y);
      z[y * w + x] = house >= 4 ? 3 : house >= 0 ? 3.6 : wall >= 4 && wall < 8 ? 2 : 0;
    }
  }
  return { w, h, cell, z };
}

test("el techo vuelve a la altura medida, sin la aspereza", () => {
  const grid = walled();
  const { w, h, z } = grid;
  let seed = 5;
  const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 0.02;
  // Al alisar, el pie del pretil subió hasta 3 cm.
  const smooth = z.map((v, c) => (v === 3 ? v + 0.03 * Math.exp(-(Math.min((c % w) - 64, 176 - (c % w)) * 0.05) / 0.3) : v));
  const measured = { ...grid, z: z.map((v) => v + noise()) };
  const heights = trueHeights(measured, smooth);
  let [worst, before, rough, many] = [0, 0, 0, 0];
  for (let y = 70; y < 130; y += 1) {
    for (let x = 66; x < 174; x += 1) {
      const c = y * w + x;
      worst = Math.max(worst, Math.abs(heights[c] - 3));
      before = Math.max(before, smooth[c] - 3);
      rough += Math.abs(heights[c] - heights[c + 1]);
      many += 1;
    }
  }
  assert.ok(before > 0.02 && worst < 0.006, `se separaba ${before} y ahora ${worst}`);
  assert.ok(rough / many < 0.002, `aspereza ${rough / many}`);
  assert.ok(Number.isNaN(heights[100 * w + 60]), "la orilla del pretil no es llana");
  // Lo que no se midió, o se separa mucho, se queda como está.
  const odd = trueHeights({ ...grid, z: z.map((v, c) => (c === 100 * w + 100 ? NaN : c === 100 * w + 110 ? 3.4 : v)) }, z);
  assert.ok(Number.isNaN(odd[100 * w + 100]) && Number.isNaN(odd[100 * w + 110]));
  near(odd[100 * w + 105], 3, 1e-6, "al lado");
  // La altura de un punto entre celdas, solo si es de esa superficie.
  const at = surfaceAt({ ...grid, x0: 10, y0: 20 }, z.map((v, c) => v + (c % w) * 0.001));
  near(at(10 + 100.75 * 0.05, 20 + 100.5 * 0.05, 3.1), 3 + 0.10025, 1e-5, "entre dos celdas");
  assert.ok(Number.isNaN(at(15, 25, 2.5)) && Number.isNaN(at(9, 25, 3)));
});

test("es techo lo que baja por la orilla, y no un patio con tapia", () => {
  const grid = walled();
  const { w, h, z } = grid;
  const heights = trueHeights(grid, z);
  const roof = roofCells(grid, heights);
  assert.equal(roof[100 * w + 100], 1, "el techo");
  assert.equal(roof[100 * w + 30], 0, "el patio");
  assert.equal(roof[6 * w + 100], 0, "la tapia es muy angosta");
  // Pegada a una loma por dos lados, sigue siendo techo.
  const hill = z.map((v, c) => (v < 2.5 && (c % w > 180 || c > 150 * w) ? 3.2 : v));
  assert.equal(roofCells({ ...grid, z: hill }, trueHeights({ ...grid, z: hill }, hill))[100 * w + 100], 1);
  // Lo que queda cortado por la orilla de lo escogido no cuenta como bajada.
  const cut = z.map((v, c) => (Math.floor(c / w) < 100 ? NaN : v));
  const some = roofCells({ ...grid, z: cut }, trueHeights({ ...grid, z: cut }, cut));
  assert.ok(some[120 * w + 100] === 1 && some[120 * w + 30] === 0);
});

// ---------- La textura ----------

/** Una tira de `n` cuadros en el suelo, dos triángulos cada uno. */
function strip(n) {
  const position = [];
  const index = [];
  for (let i = 0; i <= n; i += 1) position.push(i, 0, 0, i, 1, 0);
  for (let i = 0; i < n; i += 1) index.push(i * 2, i * 2 + 2, i * 2 + 1, i * 2 + 1, i * 2 + 2, i * 2 + 3);
  return { position: Float32Array.from(position), index: Uint32Array.from(index) };
}
/** Una nota de paint-gpu.js: la foto (desde 0), lo bien que la ve (0 a 1) y lo clara que sale. */
const note = (photo, good, gray) => [(Math.round(good * 65535) << 16) | (photo + 1), Math.round(gray * 65535)].map((v) => v >>> 0);

test("los triángulos vecinos se quedan con la misma foto si es casi igual de buena", () => {
  const { position, index } = strip(6);
  const near3 = neighbours(index);
  assert.equal([...near3].filter((v) => v < 0).length, 14);
  assert.deepEqual([...smoothNormals(position, index, near3)].slice(0, 3), [0, 0, 1]);
  // La foto 0 gana en todos menos en uno, donde la 1 gana por poco; al final la 1 es mucho mejor.
  const rated = Uint32Array.from([...Array(12).keys()].flatMap((t) => (t === 4 ? [...note(1, 0.9, 0.5), ...note(0, 0.85, 0.5)] : t > 8 ? [...note(1, 0.9, 0.5), ...note(0, 0.1, 0.5)] : [...note(0, 0.9, 0.5), ...note(1, 0.5, 0.5)])));
  assert.deepEqual([...choose(rated, near3, 2)], [0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1]);
  assert.equal(choose(new Uint32Array(48), near3, 2)[0], -1);
  // La mejor no siempre viene primero.
  assert.deepEqual([...choose(Uint32Array.from([...note(0, 0.2, 0.5), ...note(1, 0.9, 0.5)]), new Int32Array(3).fill(-1), 2)], [1]);
  assert.deepEqual([...vertexNormals(smoothNormals(position, index, near3), index, position.length / 3)].slice(0, 4), [0, 0, 1, 0]);
});

test("la foto que ve otra cosa que las demás pierde", () => {
  // La foto 0 es la que mejor ve, pero ahí tenía una hoja delante.
  const rated = Uint32Array.from([...note(0, 0.9, 0.15), ...note(1, 0.6, 0.6), ...note(2, 0.5, 0.62), ...note(0, 0.9, 0.6), ...note(1, 0.6, 0.6), 0, 0]);
  const near3 = new Int32Array(6).fill(-1);
  assert.deepEqual([...choose(rated, near3, 3)], [0, 0]);
  const fair = withoutGhosts(rated, 3, [1, 1, 1]);
  assert.deepEqual([...choose(fair, near3, 3)], [1, 0]);
  assert.deepEqual([...fair.subarray(6)], [...rated.subarray(6)], "con dos fotos no se sabe cuál es la rara");
  // Una foto oscura entera no es una rara: ya viene pareja.
  assert.deepEqual([...choose(withoutGhosts(Uint32Array.from([...note(0, 0.9, 0.3), ...note(1, 0.6, 0.6), ...note(2, 0.5, 0.6)]), 3, [2, 1, 1]), near3.subarray(3), 3)], [0]);
});

test("lo que nadie vio lleva un color suave entre los de sus lados", () => {
  const { index } = strip(6);
  const label = Int32Array.from([0, 0, -1, -1, -1, -1, -1, -1, -1, -1, 0, 0]);
  const colors = new Float32Array(14 * 4);
  // A la izquierda rojo y a la derecha azul, con pesos distintos.
  for (const v of [0, 1, 2, 3]) colors.set([2, 0, 0, 2], v * 4);
  for (const v of [10, 11, 12, 13]) colors.set([0, 0, 0.5, 0.5], v * 4);
  const out = hiddenColors(colors, index, label);
  const [red, blue] = [(c) => c >> 16, (c) => c & 255];
  assert.equal(out[0], 0);
  for (let t = 3; t < 10; t += 1) assert.ok(red(out[t]) <= red(out[t - 1]) && blue(out[t]) >= blue(out[t - 1]), "de rojo a azul sin saltos");
  assert.ok(red(out[2]) > 180 && blue(out[9]) > 180 && Math.abs(red(out[5]) - blue(out[6])) < 60);
  assert.equal(hiddenColors(new Float32Array(14 * 4), index, new Int32Array(12).fill(-1))[0], 0x808080);
});

test("junto a una orilla el tono sigue el de al lado, sin triángulos más claros", () => {
  // Una pared de 12 × 12 vértices, de la foto 1. En la fila 6 pasa una franja: ahí la comparación sale mal y no es de fiar.
  const side = 12;
  const index = [];
  for (let y = 0; y < side - 1; y += 1) for (let x = 0; x < side - 1; x += 1) {
    const a = y * side + x;
    index.push(a, a + 1, a + side, a + 1, a + side + 1, a + side);
  }
  const raw = new Float32Array((side * side + 1) * 4).fill(1.2);
  const corners = new Uint32Array((side * side + 1) * 2).fill(1);
  for (let k = 0; k < side * side; k += 1) {
    const edge = Math.floor(k / side) === 6;
    raw[k * 4 + 3] = edge ? 0.002 : 1;
    if (edge) for (let c = 0; c < 3; c += 1) raw[k * 4 + c] = k % 2 ? 0.5 : 2;
  }
  // Y un vértice suelto que ninguna otra foto vio: lo que se le cambió a la foto entera.
  raw[side * side * 4 + 3] = 0;
  const out = steadied(raw, Uint32Array.from(index), corners, [1.1]);
  for (let k = 0; k < side * side; k += 1) assert.ok(Math.abs(out[k * 4] - 1.2) < 0.03, `${k}: ${out[k * 4]}`);
  assert.ok(Math.abs(out[3 * 4] - 1.2) < 1e-6, "lo seguro no cambia");
  assert.ok(Math.abs(out[side * side * 4 + 1] - 1.1) < 1e-5);
});

test("un parche chico se junta con el de al lado si esa foto también lo ve bien", () => {
  const { index } = strip(10);
  const near3 = neighbours(index);
  // En medio, dos triángulos que la foto 1 ve un poco mejor; al final, cuatro que la 0 no ve.
  const rated = Uint32Array.from([...Array(20).keys()].flatMap((t) => (t > 15 ? [...note(1, 0.9, 0.5), 0, 0] : t === 8 || t === 9 ? [...note(1, 0.9, 0.5), ...note(0, 0.6, 0.5)] : [...note(0, 0.9, 0.5), ...note(1, 0.3, 0.5)])));
  const label = Int32Array.from([...Array(20).keys()].map((t) => (t > 15 || t === 8 || t === 9 ? 1 : 0)));
  assert.deepEqual([...joined(label, rated, near3, 2, 6)], [...Array(20).keys()].map((t) => (t > 15 ? 1 : 0)));
  assert.deepEqual([...joined(label, rated, near3, 2, 2)], [...label], "los de dos o más se quedan");
  assert.equal(joined(new Int32Array(20).fill(-1), rated, near3, 2)[3], -1);
});

test("una foto más oscura se aclara hasta igualar a la otra", () => {
  const rated = Uint32Array.from(Array.from({ length: 4000 }, () => [...note(0, 0.9, 0.6), ...note(1, 0.8, 0.48)]).flat());
  const [a, b] = gainsOf(rated, 2, 2);
  near((0.48 * b) / (0.6 * a), 1, 0.03, "claridad");
});

test("el modelo toma el brillo de las fotos y no el del video, y lo más claro no se quema", () => {
  // La foto 1 es de un video: el mismo techo sale una cuarta parte más claro.
  const rated = Uint32Array.from(Array.from({ length: 1000 }, () => [...note(1, 0.9, 0.9), ...note(0, 0.8, 0.72)]).flat());
  const size = new Float32Array(1000).fill(1);
  const raw = gainsOf(rated, 2, 2);
  const [photo, video] = exposed(raw, rated, 2, [true, false], size);
  near(photo, 1, 0.001, "la foto se queda como es");
  near(video, 0.8, 0.03, "el video se oscurece");
  // Si la foto de en medio es oscura, las claras subirían hasta quemarse: se baja todo.
  const bright = Uint32Array.from(Array.from({ length: 1000 }, () => [...note(0, 0.9, 0.9), ...note(1, 0.8, 0.9)]).flat());
  const less = exposed(Float32Array.of(1.2, 1, 1), bright, 2, [true, true, true], size);
  near(less[0] * 0.9, 0.95, 0.02, "lo más claro");
  near(less[0] / less[1], 1.2, 0.001, "entre ellas siguen igual");
});

test("los triángulos grandes se parten sin abrir rendijas", () => {
  const [n, position, index] = [12, [], []];
  for (let y = 0; y <= n; y += 1) for (let x = 0; x <= n; x += 1) position.push(x, y, 0);
  for (let y = 0; y < n; y += 1) for (let x = 0; x < n; x += 1) {
    const a = y * (n + 1) + x;
    index.push(a, a + 1, a + n + 2, a, a + n + 2, a + n + 1);
  }
  const out = finer({ position: Float32Array.from(position), index: Uint32Array.from(index) }, (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) > 0.4 && Math.hypot(a[0] - 6, a[1] - 6) < 2);
  let area = 0;
  const p = out.position;
  for (let e = 0; e < out.index.length; e += 3) {
    const [a, b, c] = [out.index[e] * 3, out.index[e + 1] * 3, out.index[e + 2] * 3];
    const one = ((p[b] - p[a]) * (p[c + 1] - p[a + 1]) - (p[b + 1] - p[a + 1]) * (p[c] - p[a])) / 2;
    assert.ok(one > 0, "ninguno queda al revés ni vacío");
    area += one;
  }
  near(area, n * n, 1e-6, "área");
  assert.ok(out.index.length > index.length * 1.3);
  // Los únicos lados sin vecino son los de la orilla.
  const side = neighbours(out.index);
  side.forEach((o, e) => {
    if (o >= 0) return;
    const [a, b] = [out.index[e] * 3, out.index[e % 3 === 2 ? e - 2 : e + 1] * 3];
    assert.ok([0, 1].some((c) => p[a + c] === p[b + c] && (p[a + c] === 0 || p[a + c] === n)), "una rendija");
  });
});

test("si no cabe a la definición de las fotos, la textura crece a lo alto", () => {
  const index = Uint32Array.from({ length: 90 }, (_, i) => i);
  const label = new Int32Array(30);
  const project = (_, v) => [(v % 3 === 1 ? 100 : 0) + 1000 * Math.floor(v / 3), v % 3 === 2 ? 100 : 0];
  const make = (high) => layout({ index, near: neighbours(index), label, project }, 1024, 2, high);
  const [low, tall] = [make(1024), make(2048)];
  assert.deepEqual([low.size, tall.size], [[1024, 1024], [1024, 1536]]);
  assert.ok(low.scale < 1.8 && tall.scale === 2);
  for (const { uv } of [low, tall]) assert.ok(uv.every((v) => v >= 0 && v <= 1));
  near(tall.uv[5] * 1536 - tall.uv[1] * 1536, 200, 0.01, "alto de un pedazo");
});

test("los pedazos caben en el atlas sin encimarse y cada esquina cae en su sitio", () => {
  const sizes = Array.from({ length: 60 }, (_, i) => [5 + ((i * 7) % 23), 4 + ((i * 11) % 19)]);
  const spots = shelves(sizes, 128);
  spots.forEach(([x, y], i) => {
    assert.ok(x >= 0 && y >= 0 && x + sizes[i][0] <= 128 && y + sizes[i][1] <= 128);
    for (let k = 0; k < i; k += 1) assert.ok(x >= spots[k][0] + sizes[k][0] || spots[k][0] >= x + sizes[i][0] || y >= spots[k][1] + sizes[k][1] || spots[k][1] >= y + sizes[i][1]);
  });
  assert.equal(shelves([[200, 5]], 128), null);

  const { index } = strip(6);
  const near3 = neighbours(index);
  const label = Int32Array.from([0, 0, 0, 0, 1, 1, 1, 1, 1, 1, -1, -1]);
  const project = (photo, v) => [100 * photo + 10 * Math.floor(v / 2), 10 * (v % 2)];
  const colors = new Uint32Array(12).fill(0x204060);
  colors[11] = 0xff8800;
  const out = layout({ index, near: near3, label, project, colors }, 256);
  assert.deepEqual(out.size, [256, 256]);
  assert.equal(out.charts, 2);
  // Cada esquina sabe de qué foto sale y de dónde, y en el atlas guarda las mismas distancias.
  for (let t = 0; t < 10; t += 1) {
    const [o, ...rest] = [0, 1, 2].map((k) => out.index[t * 3 + k]);
    for (let e = t * 3; e < t * 3 + 3; e += 1) {
      const v = out.index[e];
      assert.equal(out.vertex[v], index[e]);
      assert.equal(out.photo[v], label[t] + 1);
      const [x, y, px, py] = out.spots.subarray(v * 4, v * 4 + 4);
      const want = project(label[t], index[e]);
      near(px, want[0], 0.01, "x en la foto");
      near(py, want[1], 0.01, "y en la foto");
      near(out.uv[v * 2] * 256, x, 0.01, "x en el atlas");
      near(out.uv[v * 2 + 1] * 256, y, 0.01, "y en el atlas");
    }
    for (const v of rest) for (const c of [0, 1]) near(out.spots[v * 4 + c] - out.spots[o * 4 + c], (out.spots[v * 4 + 2 + c] - out.spots[o * 4 + 2 + c]) * out.scale, 0.01, "distancia");
  }
  assert.deepEqual([...out.lists].map(([photo, list]) => [photo, list.length]), [[0, 12], [1, 18]]);
  // Los dos que nadie vio caen en el cuadrito de su color.
  const { palette } = out;
  for (const [t, color] of [[10, 0x204060], [11, 0xff8800]]) {
    for (let e = t * 3; e < t * 3 + 3; e += 1) {
      const v = out.index[e];
      assert.equal(out.photo[v], 0);
      const at = (Math.floor(out.uv[v * 2 + 1] * 256 - palette.y) * palette.side + Math.floor(out.uv[v * 2] * 256 - palette.x)) * 4;
      assert.deepEqual([...palette.data.subarray(at, at + 3)], [color >> 16, (color >> 8) & 255, color & 255]);
    }
  }
});

test("de la alineación pasan solo las fotos alineadas, cada una con su lente, y la nube las señala por su lugar nuevo", () => {
  const photos = [7, 8, 9].map((id) => ({ id, file: `f${id}`, camera: { width: 4032, height: 3024 } }));
  const pose = above(0, 0, 10);
  // La 9 es un cuadro de video, sin posición: su tamaño sale del archivo.
  photos[2] = { id: 9, file: "f9", camera: null, info: { width: 3840, height: 2160 } };
  const aligned = { photos: new Map([[7, { pose, by: 2, lens: [1, 2, 3], speed: [0, 2, 0] }], [9, { pose, by: 2, lens: [4, 5, 6], loose: true }]]), cloud: { points: Float32Array.of(0, 0, 0, 1, 1, 1), start: [0, 2, 5], seenBy: [7, 9, 9, 8, 7] } };
  const job = denseJob(photos, aligned);
  assert.deepEqual(job.files, ["f7", "f9"]);
  assert.deepEqual(job.cameras, [{ lens: [1, 2, 3], size: [2016, 1512], by: 2, loose: false, speed: [0, 2, 0] }, { lens: [4, 5, 6], size: [1920, 1080], by: 2, loose: true, speed: null }]);
  assert.deepEqual([job.cloud.start, job.cloud.photo], [[0, 2, 4], [0, 1, 1, 0]]);
});

test("lo que se corrió la foto mientras se leía se deshace al enderezarla", () => {
  // Una foto un poco inclinada, sobre un suelo plano, de un dron que iba a 3 m/s y subiendo.
  const lens = [1500, 1000, 750, 0, 0, 0, 0, 0.02];
  const camera = { lens, size: [2000, 1500], speed: [3, 0.5, 0.4] };
  const pose = poseOf({ center: [0, 0, 20], yaw: 30, pitch: -75 });
  const points = [];
  for (let x = -6; x <= 6; x += 1) for (let y = -4; y <= 9; y += 1) points.push(x, y, 0);
  const n = points.length / 3;
  const cloud = { points: Float64Array.from(points), start: Array.from({ length: n + 1 }, (_, i) => i), photo: new Array(n).fill(0) };
  const [slide] = slidesOf([pose], [camera], cloud);
  let most = 0;
  for (const place of [[0, 0, 0], [5, 6, 0], [-5, -3, 0], [3, -4, 0]]) {
    const ideal = project(pose, lens, place);
    // Lo que hace SLID en la tarjeta.
    const q = [(ideal[0] - 1000) / 1500, (ideal[1] - 750) / 1500];
    const push = (ideal[1] / 1500 - 0.5) * (slide[4] * q[0] + slide[5] * q[1] + slide[6]);
    const seen = [0, 1].map((k) => (q[k] - (slide[k] - slide[2] * q[k]) * push) * 1500 + [1000, 750][k]);
    const real = project(poseAtRow({ pose, lens, speed: camera.speed, tall: 1500 }, ideal[1]), lens, place);
    most = Math.max(most, Math.hypot(real[0] - ideal[0], real[1] - ideal[1]));
    near(Math.hypot(seen[0] - real[0], seen[1] - real[1]), 0, 0.02, "queda donde se vio (px)");
  }
  assert.ok(most > 1, `sin corregir faltarían ${most.toFixed(2)} px`);
  // Sin velocidad, sin lectura o sin puntos, no se corre nada.
  for (const other of [{ ...camera, speed: null }, { ...camera, lens: lens.slice(0, 7) }]) assert.ok(slidesOf([pose], [other], cloud)[0].every((v) => v === 0));
  assert.ok(slidesOf([pose], [camera], { points: [], start: [0], photo: [] })[0].every((v) => v === 0));
});

test("solo se saca superficie de los bloques donde se juntan aire y algo macizo", () => {
  const field = { list: [[0, 0, 0], [1, 0, 0], [2, 0, 0], [3, 0, 0], [4, 0, 0]], size: [5, 1, 1], at: Int32Array.of(0, 1, 2, 3, 4) };
  const blocks = [127, 127, -127, -127, -128].map((v) => new Int8Array(N ** 3).fill(v));
  // El primero solo tiene aire al lado; el cuarto, macizo y lo que nadie vio.
  assert.deepEqual([...crossed(field, blocks)], [0, 1, 1, 0, 0]);
  blocks[3][5] = 40;
  assert.deepEqual([...crossed(field, blocks)], [0, 1, 1, 1, 1]);
});

test("un techo con una hoja encima queda cerrado y a su altura, aunque abajo haya marquesina", () => {
  // Una losa de 8 × 6 m a 3 m, sobre una marquesina abierta con el piso medido. Encima, una hoja de 1.5 × 1.5 m que no dejó ver un
  // pedazo de la losa; al lado, el patio, con otra hoja pegada a la esquina.
  const slab = (x, y) => x > 2 && x < 10 && y > 2 && y < 8;
  const leaf = (x, y) => (x > 5 && x < 6.5 && y > 4 && y < 5.5) || (x > 10 && x < 11.5 && y > 4 && y < 5.5);
  const rough = (x, y) => 5 + 0.3 * Math.sin(9 * x) * Math.cos(9 * y);
  const unseen = (x, y) => x > 5.5 && x < 6.2 && y > 4.5 && y < 5.2;
  const field = bricksOf((add) => {
    for (let x = 0.05; x < 15; x += VOXEL) for (let y = 0.05; y < 10; y += VOXEL) add(x, y, 0), slab(x, y) && add(x, y, 3), leaf(x, y) && add(x, y, 5);
  }, VOXEL, 6);
  const blocks = field.list.map(([i, j, k]) => {
    const block = new Int8Array(N ** 3).fill(-128);
    for (let z = 0; z < N; z += 1) for (let y = 0; y < N; y += 1) for (let x = 0; x < N; x += 1) {
      const [X, Y, Z] = [i, j, k].map((b, c) => field.origin[c] + (b * N + [x, y, z][c]) * VOXEL);
      if (X < 0 || Y < 0 || X > 15 || Y > 10) continue;
      const put = (d) => (block[x + N * (y + N * z)] = Math.max(-127, Math.min(127, (d / VOXEL / 3) * 127)));
      if (leaf(X, Y) && Z > rough(X, Y) - 0.3) put(Z - rough(X, Y));
      else if (leaf(X, Y) && Z > 4.2) continue;
      else if (slab(X, Y) && Z > 2.7) (unseen(X, Y) && Z < 3.3) || put(Z - 3);
      else if (slab(X, Y) && Z > 2.4) continue;
      else if (Z > -0.3) put(Z);
    }
    return block;
  });
  const top = topOf(field, blocks);
  const roofs = roofsOf(top, VOXEL);
  const floors = floorsOf(top, VOXEL, roofs);
  const cell = (x, y) => Math.round((y - field.origin[1]) / VOXEL) * top.w + Math.round((x - field.origin[0]) / VOXEL);
  const tall = (v) => v * VOXEL + field.origin[2];
  near(tall(roofs[cell(8, 5)]), 3, 0.06, "el techo a cielo abierto");
  near(tall(roofs[cell(5.2, 4.3)]), 3, 0.06, "el techo debajo de la hoja, donde sí se vio");
  assert.ok(!(tall(roofs[cell(5.8, 4.8)]) > 1), "donde no se vio no se inventa todavía");
  const filled = fillTop(top, VOXEL, floors, roofs);
  const patch = filled.holes.find(({ c }) => c === cell(5.8, 4.8));
  assert.ok(patch?.open, "el hueco es del techo de la marquesina");
  near(tall(patch.level), 3, 0.06, "altura del remiendo");
  near(tall(filled.fill[cell(5.8, 4.8)]), 5, 0.4, "la hoja sigue arriba");
  assert.equal(filled.holes.filter(({ c }) => c % top.w > cell(10.3, 0) % top.w).length, 0, "en el patio no se pone techo");
  const under = shaded(filled, top.w, top.h, VOXEL);
  near(tall(under[cell(5.8, 4.8)]), 3, 0.06, "lo que hay debajo de la hoja");
  near(tall(under[cell(10.8, 4.8)]), 0, 0.06, "lo que hay debajo de la otra");
  assert.ok(Number.isNaN(under[cell(3, 3)]));
  closeBlocks(field, blocks, filled, siteOf(top, VOXEL), top.w, floors, roofs);
  const at = (x, y, z) => {
    const c = [x, y, z].map((v, a) => Math.round((v - field.origin[a]) / VOXEL));
    const b = field.at[(c[0] >> 6) + field.size[0] * ((c[1] >> 6) + field.size[1] * (c[2] >> 6))];
    return blocks[b][(c[0] & 63) + N * ((c[1] & 63) + N * (c[2] & 63))];
  };
  assert.ok(at(5.8, 4.8, 2.9) < 0, "el techo queda cerrado");
  assert.ok(at(5.8, 4.8, 3.3) > 0 && at(5.8, 4.8, 4) > 0, "aire entre el techo y la hoja");
  assert.ok(at(5.8, 4.8, 1.5) > 0, "y por la marquesina se sigue pasando");
  assert.ok(at(10.8, 4.8, 2.9) > 0 && at(10.8, 4.8, 1.5) > 0, "en el patio, debajo de la otra hoja, no queda una losa");
});

/** Una casa de 6 × 6 m con el techo a 3 m y un pretil de 20 × 50 cm en el lado del patio; encima del pretil, una palma. */
function palm() {
  const voxel = 0.05;
  const leaf = (x, y) => x > 4.4 && x < 7.4 && y > 1.6 && y < 4.4;
  const surface = (x, y) => (x > 6 ? 0 : x > 5.8 ? 3.5 : 3);
  // Lo que ninguna foto vio debajo de la palma: el pie del pretil y un pedazo de su cima.
  const unseen = (x, y, z) => y > 2.4 && y < 3.6 && ((x > 5.5 && x < 5.85 && z < 3.45) || (x > 5.78 && x < 6.1 && y > 2.8 && y < 3.2));
  const trunk = (x, y) => Math.hypot(x - 4.8, y - 2.2) < 0.15;
  const field = bricksOf((add) => {
    for (let x = 0.02; x < 10; x += voxel) for (let y = 0.02; y < 6; y += voxel) add(x, y, 0), add(x, y, surface(x, y)), leaf(x, y) && add(x, y, 5);
  }, voxel, 6);
  const blocks = field.list.map(([i, j, k]) => {
    const block = new Int8Array(N ** 3).fill(-128);
    for (let z = 0; z < N; z += 1) for (let y = 0; y < N; y += 1) for (let x = 0; x < N; x += 1) {
      const [X, Y, Z] = [i, j, k].map((b, c) => field.origin[c] + (b * N + [x, y, z][c]) * voxel);
      if (X < 0 || Y < 0 || X > 10 || Y > 6) continue;
      const put = (d) => (block[x + N * (y + N * z)] = Math.max(-127, Math.min(127, (d / voxel / 3) * 127)));
      const rough = 5 + 0.3 * Math.sin(9 * X) * Math.cos(9 * Y);
      // Las hojas que se mueven dejan el techo con bultos.
      const ground = surface(X, Y) + (leaf(X, Y) && X < 5.5 ? 0.04 * Math.sin(23 * X) * Math.sin(19 * Y) : 0);
      if (trunk(X, Y) && Z < 5) Z > 2.9 && put(-0.1);
      else if (leaf(X, Y) && Z > rough - 0.3) put(Z - rough);
      else if (leaf(X, Y) && Z > 4.4) continue;
      else if (!unseen(X, Y, Z) && Z > ground - 0.12) put(Z - ground);
    }
    return block;
  });
  const cell = (x, y, w) => Math.round((y - field.origin[1]) / voxel) * w + Math.round((x - field.origin[0]) / voxel);
  const at = (x, y, z) => {
    const c = [x, y, z].map((v, a) => Math.round((v - field.origin[a]) / voxel));
    const b = field.at[(c[0] >> 6) + field.size[0] * ((c[1] >> 6) + field.size[1] * (c[2] >> 6))];
    return b < 0 ? 0 : blocks[b][(c[0] & 63) + N * ((c[1] & 63) + N * (c[2] & 63))];
  };
  return { field, blocks, voxel, cell, at, trunk };
}

test("debajo de una palma el pretil queda macizo hasta el techo, y el techo, sin bultos", () => {
  const { field, blocks, voxel, cell, at } = palm();
  const top = topOf(field, blocks);
  const site = siteOf(top, voxel);
  const roofs = roofsOf(top, voxel);
  const floors = floorsOf(top, voxel, roofs);
  const filled = fillTop(top, voxel, floors, roofs);
  const shade = shaded(filled, top.w, top.h, voxel, 0.8, 1.5);
  const list = evenRoofs({ roofs, floors, fill: filled.fill, shade }, top.w, top.h, voxel);
  closeBlocks(field, blocks, filled, site, top.w, floors, roofs);
  press(field, blocks, list, roofs, top.w);
  // Por el pie del pretil no se ve el patio.
  for (let y = 1.8; y < 4.2; y += 0.1) for (const z of [2.9, 2.5, 1.5]) assert.ok(at(5.7, y, z) < 0 && at(5.9, y, z) < 0, `un túnel en y ${y.toFixed(1)}, z ${z}`);
  for (let y = 1.8; y < 4.2; y += 0.1) assert.ok(at(5.9, y, 3.4) < 0, `el pretil, en y ${y.toFixed(1)}`);
  assert.ok(at(5.3, 3, 3.3) > 0 && at(5.3, 3, 4) > 0, "aire entre el techo y la palma");
  assert.ok(at(6.6, 3, 1) > 0 && at(6.6, 3, 3) > 0, "y sobre el patio");
  let most = 0;
  for (let x = 4.6; x < 5.4; x += 0.05) for (let y = 2.5; y < 4; y += 0.05) most = Math.max(most, Math.abs(roofs[cell(x, y, top.w)] * voxel + field.origin[2] - 3));
  assert.ok(most < 0.02, `bultos de ${(most * 100).toFixed(1)} cm`);
  assert.ok(at(4.8, 2.2, 3.05) < 0 && at(4.8, 2.2, 3.2) < 0, "el tronco sigue pegado al techo");
  // Una antena también está más alta que el techo, pero no es una copa.
  const alone = { fill: Float32Array.from(filled.bare), bare: filled.bare };
  alone.fill[cell(2, 2, top.w)] += 40;
  assert.ok(!Number.isNaN(shaded(alone, top.w, top.h, voxel)[cell(2, 2, top.w)]));
  assert.ok(shaded(alone, top.w, top.h, voxel, 0.8, 1.5).every((v) => Number.isNaN(v)));
});

test("la punta de una hoja que cuelga no baja hasta el techo como un poste; el pie de una antena, sí", () => {
  const W = 64;
  const field = { size: [1, 1, 1], list: [[0, 0, 0]], at: [0], origin: [0, 0, 0] };
  const voxel = 0.05;
  const make = () => {
    const block = new Int8Array(N ** 3).fill(127);
    for (let c = 0; c < N * N * 5; c += 1) block[c] = -127;
    // Algo macizo encima: una hoja, o los platos de la antena.
    for (let z = 32; z < 38; z += 1) for (let y = 24; y < 40; y += 1) for (let x = 24; x < 40; x += 1) block[x + N * (y + N * z)] = -127;
    return block;
  };
  const seen = [[]];
  for (let z = 14; z < 28; z += 1) seen[0].push(((30 + N * (30 + N * z)) << 8) | 128 | 100);
  const level = new Float32Array(W * W).fill(5);
  const run = (shade) => {
    const block = make();
    const { joined: down } = addThin(field, [block], seen, voxel, level, shade);
    return [down, block[30 + N * (30 + N * 8)] < 0];
  };
  assert.deepEqual(run(null), [1, true]);
  assert.deepEqual(run(new Float32Array(W * W).fill(NaN)), [1, true]);
  assert.deepEqual(run(level), [0, false]);
});

test("las puntas de las hojas pegadas al techo no se ponen; un poste debajo de la copa, sí", () => {
  const W = 128;
  const field = { size: [2, 2, 1], list: [[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0]], at: [0, 1, 2, 3], origin: [0, 0, 0] };
  const voxel = 0.05;
  const scene = () => field.list.map(() => {
    const block = new Int8Array(N ** 3).fill(127);
    for (let c = 0; c < N * N * 5; c += 1) block[c] = -127;
    return block;
  });
  const seen = () => field.list.map(() => []);
  const vote = (all, x, y, z) => all[(x >> 6) + 2 * (y >> 6)].push((((x & 63) + N * ((y & 63) + N * z)) << 8) | 128 | 100);
  const tip = seen();
  // Un pedazo ancho de hoja, de 30 a 80 cm del techo, y otro igual a 2 m.
  for (const z0 of [10, 44]) for (let x = 20; x < 34; x += 1) for (let y = 20; y < 26; y += 1) for (let z = z0; z < z0 + 10; z += 1) vote(tip, x, y, z);
  const pole = seen();
  for (let z = 9; z < 40; z += 1) vote(pole, 90, 90, z);
  const under = new Float32Array(W * W).fill(5);
  const put = (all, level) => {
    const blocks = scene();
    return { ...addThin(field, blocks, all, voxel, level), blocks };
  };
  assert.equal(put(tip, null).pieces, 2);
  const kept = put(tip, under);
  assert.equal(kept.pieces, 1);
  assert.ok(!kept.has(26, 22, 14) && kept.has(26, 22, 48));
  assert.equal(put(tip, new Float32Array(W * W).fill(NaN)).pieces, 2, "lejos de una copa todo se queda");
  assert.equal(put(pole, under).pieces, 1);
});

test("junto a un pretil no sale un doble de su orilla", () => {
  const field = { size: [1, 1, 1], list: [[0, 0, 0]], at: [0], origin: [0, 0, 0] };
  const voxel = 0.05;
  const block = new Int8Array(N ** 3).fill(127);
  for (let z = 0; z < 14; z += 1) for (let y = 0; y < N; y += 1) for (let x = 0; x < N; x += 1) if (z < 5 || x < 6) block[x + N * (y + N * z)] = -127;
  const line = (x) => {
    const cells = [];
    for (let y = 10; y < 40; y += 1) for (let u = 0; u < 2; u += 1) cells.push(((x + u + N * (y + N * 10)) << 8) | 128 | 100);
    return [cells];
  };
  assert.equal(addThin(field, [block.slice()], line(9), voxel).pieces, 0, "a 20 cm del pretil y del techo");
  assert.equal(addThin(field, [block.slice()], line(30), voxel).pieces, 1, "en medio del techo");
});

test("por fuera de la orilla del techo no flota un doble de ella", () => {
  const field = { size: [1, 1, 1], list: [[0, 0, 0]], at: [0], origin: [0, 0, 0] };
  const voxel = 0.05;
  // Una casa de 2 m de alto que llega hasta x = 20, y el suelo alrededor.
  const block = new Int8Array(N ** 3).fill(127);
  const top = new Float32Array(N * N);
  for (let y = 0; y < N; y += 1) for (let x = 0; x < N; x += 1) {
    top[x + N * y] = x < 20 ? 40 : 3;
    for (let z = 0; z < top[x + N * y]; z += 1) block[x + N * (y + N * z)] = -127;
  }
  const bar = (x, z, tall = 2) => {
    const cells = [];
    for (let y = 10; y < 40; y += 1) for (let u = 0; u < 2; u += 1) for (let w = 0; w < tall; w += 1) cells.push(((x + u + N * (y + N * (z + w))) << 8) | 128 | 100);
    return [cells];
  };
  const pieces = (seen, shade = null, high = top) => addThin(field, [block.slice()], seen, voxel, null, shade, high).pieces;
  assert.equal(pieces(bar(23, 37)), 0, "a 15 cm de la orilla");
  assert.equal(pieces(bar(23, 37), null, null), 1, "sin saber qué hay al lado se queda");
  assert.equal(pieces(bar(35, 37)), 1, "lejos de la casa");
  assert.equal(pieces(bar(23, 46)), 1, "más arriba que el techo");
  assert.equal(pieces(bar(23, 28, 12)), 1, "algo alto");
  assert.equal(pieces(bar(23, 37), new Float32Array(N * N).fill(40)), 1, "en un árbol es una hoja");
});
