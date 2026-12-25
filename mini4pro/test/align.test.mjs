// La alineación de las fotos, con una escena inventada: un terreno con un techo, visto por un dron que cree estar un poco
// corrido de donde está. Corre con: node --test mini4pro/test/align.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { findFeatures } from "../align-features.js";
import { arrange, comparePhotos, heightsOf, intersect, lookDown, mainGroup, pairsOf, poseOf, probesOf, project, reachOf, solve, trusted, unproject } from "../align.js";
import { isHidden, missingTargets, placeTargets, whereIn } from "../gcp-align.js";

const [WIDTH, HEIGHT, FOCAL] = [2016, 1512, 1484.8];
const LENS = [FOCAL, WIDTH / 2, HEIGHT / 2, 0.0625, -0.049, 0, 0];

/** Números al azar que salen siempre iguales. */
function dice(seed) {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

/** El techo está a 4 m del suelo; el suelo baja 6 m del despegue. */
const surface = (x, y) => (Math.abs(x) < 6 && Math.abs(y) < 5 ? -2 : -6);

function scene({ tilted = false } = {}) {
  const random = dice(7);
  const spots = Array.from({ length: 9000 }, () => {
    const [x, y] = [random() * 60 - 30, random() * 60 - 30];
    const code = Float64Array.from({ length: 128 }, () => random() ** 3);
    const size = Math.hypot(...code);
    return { at: [x, y, surface(x, y)], code: code.map((v) => (v / size) * 512) };
  });
  const photos = [];
  const real = [];
  for (let i = 0; i < 5; i += 1) {
    for (let j = 0; j < 5; j += 1) {
      const center = [i * 5 - 10, j * 4 - 8, 12];
      const yaw = i % 2 ? 180 : 0;
      const pitch = tilted && j === 0 ? -80 : -90;
      real.push(poseOf({ center, yaw, pitch }));
      // Lo que dice el dron: corrido y con la brújula un poco mal.
      photos.push({ center: center.map((v, k) => v + (random() - 0.5) * (k < 2 ? 1.2 : 0.3)), yaw: yaw + (random() - 0.5) * 3, pitch, width: WIDTH, height: HEIGHT, focal: FOCAL });
    }
  }
  const seen = photos.map((photo, i) => {
    const list = [];
    for (const { at, code } of spots) {
      const p = project(real[i], LENS, at);
      if (p && p[0] > 4 && p[1] > 4 && p[0] < WIDTH - 4 && p[1] < HEIGHT - 4) list.push({ x: p[0] + (random() - 0.5) * 0.4, y: p[1] + (random() - 0.5) * 0.4, code, tall: real[i].C[2] - at[2] });
    }
    const plain = { count: list.length, x: Float32Array.from(list, (f) => f.x), y: Float32Array.from(list, (f) => f.y), size: Float32Array.from(list, (f) => 30 / f.tall), angle: new Float32Array(list.length), code: new Uint8Array(list.length * 128) };
    // El giro de cada punto se ve según hacia dónde mira la foto.
    plain.angle.fill(real[i].R[1] > 0.5 || real[i].R[0] < 0 ? Math.PI : 0);
    list.forEach((f, k) => f.code.forEach((v, o) => (plain.code[k * 128 + o] = Math.round(v))));
    return { count: plain.count, x: plain.x, y: plain.y, plain: { ...plain, width: WIDTH, height: HEIGHT, pose: poseOf(photo), lens: LENS, from: 0 }, down: null };
  });
  return { photos, real, seen };
}

/** Todo el camino, como lo hace gcp-align.js pero sin hilos. */
function align({ photos, seen }) {
  const poses = photos.map(poseOf);
  const heights = probesOf(photos, poses).flatMap(([a, b]) => {
    const r = comparePhotos(seen[a], seen[b], FOCAL);
    return trusted(r) ? heightsOf(seen[a], seen[b], r.list) : [];
  });
  const reach = reachOf(heights, photos);
  const pairs = pairsOf(photos, poses, { ground: reach.ground })
    .map(([a, b]) => ({ a, b, ...comparePhotos(seen[a], seen[b], FOCAL, reach) }))
    .filter(trusted);
  return { reach, pairs, out: arrange({ photos, seen, pairs, model: "FC8482" }) };
}

const world = scene();
const result = align(world);

/** Las poses alineadas, como las guarda la página, con fotos de 4032 de ancho. */
const aligned = { photos: new Map(result.out.poses.map((pose, i) => [i, { pose, by: 2 }])), lens: result.out.lens, cloud: { points: result.out.points } };
const camera = { width: WIDTH * 2, height: HEIGHT * 2 };

test("resuelve sistemas de cualquier tamaño, también los que no caen justos en un bloque", () => {
  const random = dice(3);
  for (const n of [1, 2, 47, 48, 49, 97, 130]) {
    const A = new Float64Array(n * n);
    const x = Float64Array.from({ length: n }, random);
    const b = new Float64Array(n);
    for (let i = 0; i < n; i += 1) for (let j = 0; j <= i; j += 1) A[i * n + j] = A[j * n + i] = i === j ? n : random() - 0.5;
    for (let i = 0; i < n; i += 1) for (let j = 0; j < n; j += 1) b[i] += A[i * n + j] * x[j];
    assert.equal(solve(A, b, n), true);
    for (let i = 0; i < n; i += 1) assert.ok(Math.abs(b[i] - x[i]) < 1e-9, `${n}: ${b[i]} y no ${x[i]}`);
  }
  assert.equal(solve(Float64Array.from([-1]), new Float64Array(1), 1), false, "si no se puede, lo dice");
});

test("proyectar y volver da el mismo rayo, y lo que está muy de lado no cae dentro de la foto", () => {
  const pose = poseOf({ center: [0, 0, 10], yaw: 0, pitch: -90 });
  const p = project(pose, LENS, [4, -3, 0]);
  const [x, y] = unproject(LENS, ...p);
  assert.ok(Math.abs(x - 0.4) < 1e-6 && Math.abs(y - 0.3) < 1e-6, "el norte es arriba y el este a la derecha");
  assert.equal(project(pose, LENS, [40, 0, 0]), null, "la distorsión no dobla lo de afuera hacia adentro");
  assert.equal(project(pose, LENS, [0, 0, 20]), null, "lo que queda detrás no sale");
});

test("mide a qué altura está lo que se ve, aunque quede por debajo del despegue", () => {
  const { reach } = result;
  assert.ok(Math.abs(reach.ground + 6) < 2.5, `el suelo a ${reach.ground}`);
  assert.ok(reach.low < -6 && reach.high > -2, `de ${reach.low} a ${reach.high}`);
});

test("alinea las fotos mejor que el GPS del dron", () => {
  const { out, pairs } = result;
  assert.ok(pairs.length >= 40, `${pairs.length} pares`);
  assert.ok(Math.min(...out.views) > 100);
  assert.ok(out.error < 0.4, `error de ${out.error} px`);
  // La alineación puede quedar corrida entera: cuenta la distancia entre fotos.
  const off = (poses) => {
    let worst = 0;
    for (let i = 0; i < poses.length; i += 1) for (let j = 0; j < i; j += 1) worst = Math.max(worst, Math.abs(Math.hypot(...poses[i].C.map((v, k) => v - poses[j].C[k])) - Math.hypot(...world.real[i].C.map((v, k) => v - world.real[j].C[k]))));
    return worst;
  };
  const [before, after] = [off(world.photos.map(poseOf)), off(out.poses)];
  assert.ok(after < 0.25 && after < before / 3, `de ${before.toFixed(2)} m a ${after.toFixed(2)} m`);
});

test("un grupo de fotos que no se une a las demás no cuenta como alineado", () => {
  assert.ok(result.out.joined.every((v) => v === 1));
  // Las fotos 0, 1 y 2 comparten 20 puntos; la 3 y la 4, otros 20, y entre los dos grupos solo hay 3.
  const tracks = [...Array(20).fill([0, 1, 2]), ...Array(20).fill([3, 4]), ...Array(3).fill([2, 3])];
  const start = tracks.reduce((all, t) => [...all, all.at(-1) + t.length], [0]);
  assert.deepEqual([...mainGroup({ start, photo: tracks.flat() }, 5)], [1, 1, 1, 0, 0]);
});

test("dice dónde falta cada blanco, y una lectura mala no mueve el sitio", () => {
  const target = [2, 1, -2];
  const photos = world.real.map((_, id) => ({ id, camera }));
  const all = photos.flatMap(({ id }) => {
    const p = project(world.real[id], LENS, target);
    return p && p[0] > 60 && p[1] > 60 && p[0] < WIDTH - 60 && p[1] < HEIGHT - 60 ? [{ id: id + 1, photoId: id, target: 31, x: p[0] * 2, y: p[1] * 2, center: { a: 12 } }] : [];
  });
  assert.ok(all.length > 6);
  const [gone, bad, ...good] = all;
  const readings = [...good, { ...bad, x: bad.x + 300 }];
  const placed = placeTargets(aligned, readings);
  assert.equal(placed.get(31).agree.has(bad.id), false);
  assert.equal(placed.get(31).agree.size, good.length);
  const at = whereIn(aligned, photos[gone.photoId], placed.get(31));
  assert.ok(Math.hypot(at.x - gone.x, at.y - gone.y) < 3, `a ${Math.hypot(at.x - gone.x, at.y - gone.y).toFixed(1)} px`);
  assert.ok(Math.abs(at.radius - 12) < 1.5);
  const missing = missingTargets(aligned, photos, placed, (id, t) => readings.some((r) => r.photoId === id && r.target === t));
  assert.ok(missing.some((m) => m.photo.id === gone.photoId));
  assert.ok(missing.every((m) => !readings.some((r) => r.photoId === m.photo.id)));
});

test("sabe si un techo más alto tapa el blanco", () => {
  const pose = poseOf({ center: [0, 0, 12], yaw: 0, pitch: -90 });
  const roof = Float64Array.from([-0.1, 0, 0.1, 0, -0.1, 0.1].flatMap((d) => [3 + d, d, 3]));
  const view = (points, seenBy = [2, 2, 2, 2, 2, 2]) => ({ photos: new Map([[1, { pose, by: 2 }]]), lens: LENS, cloud: { points, start: [...seenBy.keys(), seenBy.length], seenBy } });
  // El rayo que pasa por el techo sigue hasta el blanco, 6 m más abajo.
  const targets = new Map([[5, { place: [5, 0, -3], size: 0.04 }]]);
  const spot = { photo: { id: 1 }, target: 5 };
  assert.equal(isHidden(view(roof), spot, targets), true);
  assert.equal(isHidden(view(roof.map((v, i) => (i % 3 === 0 ? v - 3 : v))), spot, targets), false, "un techo que queda a un lado no lo tapa");
  // La foto vio el suelo al lado del blanco: el techo está cerca, pero no encima.
  assert.equal(isHidden(view([...roof, 5, 0.1, -3, 5.1, 0, -3], [2, 2, 2, 2, 2, 2, 1, 1]), spot, targets), false);
});

test("la vista desde arriba de una foto inclinada vuelve a sus mismos píxeles", () => {
  const pose = poseOf({ center: [0, 0, 20], yaw: 30, pitch: -45 });
  const lens = [370, 252, 189, 0.0625, -0.049, 0, 0];
  const gray = new Uint8Array(504 * 378).fill(120);
  const view = lookDown(gray, 504, 378, pose, lens);
  const place = intersect([[pose, 200, 250, 1], [poseOf({ center: [6, 0, 20], yaw: 30, pitch: -45 }), 150, 250, 1]], lens);
  const at = project(view.pose, view.lens, place);
  const back = view.back(...at, [0, 0]);
  const real = project(pose, lens, place);
  assert.ok(Math.hypot(back[0] - real[0], back[1] - real[1]) < 0.05);
  assert.equal(lookDown(gray, 504, 378, poseOf({ center: [0, 0, 20], pitch: -90 }), lens), null, "la que ya mira hacia abajo no hace falta");
});

test("encuentra las mismas esquinas en una foto corrida y girada", () => {
  const random = dice(11);
  const blobs = Array.from({ length: 60 }, () => [30 + random() * 240, 30 + random() * 240, 3 + random() * 4, random() > 0.5 ? 90 : -90]);
  const draw = (place) => {
    const out = new Uint8Array(300 * 300);
    for (let y = 0; y < 300; y += 1) {
      for (let x = 0; x < 300; x += 1) {
        let v = 128;
        for (const [bx, by, s, c] of blobs) {
          const [px, py] = place(bx, by);
          v += c * Math.exp(-((x + 0.5 - px) ** 2 + (y + 0.5 - py) ** 2) / (2 * s * s));
        }
        out[y * 300 + x] = Math.max(0, Math.min(255, Math.round(v)));
      }
    }
    return out;
  };
  const turn = (x, y) => [300 - y, x];
  const [a, b] = [findFeatures(draw((x, y) => [x, y]), 300, 300), findFeatures(draw(turn), 300, 300)];
  assert.ok(a.count > 30);
  let same = 0;
  for (let i = 0; i < a.count; i += 1) {
    let [best, most] = [-1, 0];
    for (let j = 0; j < b.count; j += 1) {
      let sum = 0;
      for (let k = 0; k < 128; k += 1) sum += a.code[i * 128 + k] * b.code[j * 128 + k];
      if (sum > most) [best, most] = [j, sum];
    }
    const [x, y] = turn(a.x[i], a.y[i]);
    if (Math.hypot(b.x[best] - x, b.y[best] - y) < 1.5) same += 1;
  }
  assert.ok(same > a.count * 0.7, `${same} de ${a.count}`);
});
