// El modelo 3D desde las fotos, con una escena inventada y sin tarjeta gráfica: un patio con una casa, un hueco que ninguna foto
// vio, un cable y un poste. Corre con: node --test mini4pro/test/dense.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { partnersOf, rangesOf, sizeFor } from "../dense.js";
import { bricksOf, closeBlocks, fillTop, padded, siteOf, surfaceOf, topOf } from "../dense-mesh.js";
import { choose, gainsOf, layout, neighbours, shelves, smoothNormals } from "../dense-paint.js";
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
  assert.equal(sizeFor(200, 2016, 1485, [14]).width, 1344);
  assert.equal(sizeFor(500, 2016, 1485, [14]).width, 1008);
  const small = sizeFor(60, 2016, 1485, [14], 1008);
  assert.deepEqual([small.width, small.height], [1008, 756]);
  near(sizeFor(60, 2016, 1485, [14]).voxel, 0.019, 0.0015, "celda");
  assert.equal(sizeFor(60, 2016, 1485, [500]).voxel, 0.08);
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
  field.list.forEach((at, b) => {
    const pad = padded(field, blocks, b);
    if (!pad) return;
    const part = surfaceOf(pad, at, field.size);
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
});

test("una foto más oscura se aclara hasta igualar a la otra", () => {
  const rated = Uint32Array.from(Array.from({ length: 4000 }, () => [...note(0, 0.9, 0.6), ...note(1, 0.8, 0.48)]).flat());
  const [a, b] = gainsOf(rated, 2, 2);
  near((0.48 * b) / (0.6 * a), 1, 0.03, "claridad");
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
  const out = layout({ index, near: near3, label, project }, 256);
  assert.equal(out.charts, 2);
  // Deshaciendo la copia, cada esquina vuelve al sitio de la foto de donde salió.
  for (let t = 0; t < 10; t += 1) {
    for (let e = t * 3; e < t * 3 + 3; e += 1) {
      const v = out.index[e];
      assert.equal(out.vertex[v], index[e]);
      const [u, w] = [out.uv[v * 2] * 256, out.uv[v * 2 + 1] * 256];
      const [x, y, wide, tall, px, py, pw, ph] = out.rects.get(label[t]);
      const want = project(label[t], index[e]);
      near(px + ((u - x) / wide) * pw, want[0], 0.01, "x en la foto");
      near(py + ((w - y) / tall) * ph, want[1], 0.01, "y en la foto");
    }
  }
  // Los dos que nadie vio llevan un color de los de al lado.
  for (let e = 30; e < 36; e += 1) assert.ok(out.uv[out.index[e] * 2] > 0);
});

test("de la alineación pasan solo las fotos alineadas, y la nube las señala por su lugar nuevo", () => {
  const photos = [7, 8, 9].map((id) => ({ id, file: `f${id}`, camera: { width: 4032, height: 3024 } }));
  const pose = above(0, 0, 10);
  const aligned = { photos: new Map([7, 9].map((id) => [id, { pose, by: 2 }])), lens: [1, 2, 3], cloud: { points: Float32Array.of(0, 0, 0, 1, 1, 1), start: [0, 2, 5], seenBy: [7, 9, 9, 8, 7] } };
  const job = denseJob(photos, aligned);
  assert.deepEqual(job.files, ["f7", "f9"]);
  assert.deepEqual(job.dims, [2016, 1512]);
  assert.deepEqual([job.cloud.start, job.cloud.photo], [[0, 2, 4], [0, 1, 1, 0]]);
});
