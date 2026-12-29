// La alineación de las fotos, con una escena inventada: un terreno con un techo, visto por un dron que cree estar un poco
// corrido de donde está. Corre con: node --test mini4pro/test/align.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { findFeatures } from "../align-features.js";
import { openFinder } from "../align-gpu.js";
import { anglesOf, arrange, comparePhotos, comparePhotosWith, createShare, cutPoints, heightsOf, intersect, lookDown, longest, mainGroup, pairsOf, poseAtRow, poseOf, probesOf, project, projectMoving, reachOf, trusted, unproject } from "../align.js";
import { landmarksOf, locate, planFit } from "../align-locate.js";
import { solve } from "../solver.js";
import { pyramids } from "../align-view.js";
import { cardOver, serve } from "../card-port.js";
import { camerasOf, isHidden, missingTargets, placeTargets, possibleTargets, toCamerasCsv, unplaced, whereIn } from "../gcp-align.js";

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
    for (const [spot, { at, code }] of spots.entries()) {
      const p = project(real[i], LENS, at);
      if (p && p[0] > 4 && p[1] > 4 && p[0] < WIDTH - 4 && p[1] < HEIGHT - 4) list.push({ spot, x: p[0] + (random() - 0.5) * 0.4, y: p[1] + (random() - 0.5) * 0.4, code, tall: real[i].C[2] - at[2] });
    }
    const plain = { count: list.length, x: Float32Array.from(list, (f) => f.x), y: Float32Array.from(list, (f) => f.y), size: Float32Array.from(list, (f) => 30 / f.tall), angle: new Float32Array(list.length), code: new Uint8Array(list.length * 128) };
    // El giro de cada punto se ve según hacia dónde mira la foto.
    plain.angle.fill(real[i].R[1] > 0.5 || real[i].R[0] < 0 ? Math.PI : 0);
    list.forEach((f, k) => f.code.forEach((v, o) => (plain.code[k * 128 + o] = Math.round(v))));
    return { spots: list.map((f) => f.spot), count: plain.count, x: plain.x, y: plain.y, plain: { ...plain, width: WIDTH, height: HEIGHT, pose: poseOf(photo), lens: LENS, from: 0 }, down: null };
  });
  return { photos, real, seen, spots };
}

/** Todo el camino, como lo hace gcp-align.js pero sin hilos. */
async function align({ photos, seen }) {
  const poses = photos.map(poseOf);
  const heights = probesOf(photos, poses).flatMap(([a, b]) => {
    const r = comparePhotos(seen[a], seen[b], FOCAL);
    return trusted(r) ? heightsOf(seen[a], seen[b], r.list) : [];
  });
  const reach = reachOf(heights, photos);
  const pairs = pairsOf(photos, poses, { ground: reach.ground })
    .map(([a, b]) => ({ a, b, ...comparePhotos(seen[a], seen[b], FOCAL, reach) }))
    .filter(trusted);
  return { reach, pairs, out: await arrange({ photos, seen, pairs, model: "FC8482" }) };
}

const world = scene();
const result = await align(world);

/** Las poses alineadas, como las guarda la página, con fotos de 4032 de ancho. */
const aligned = { photos: new Map(result.out.poses.map((pose, i) => [i, { pose, by: 2, lens: result.out.lenses[0], loose: i === 3 }])), origin: [10, 20], cloud: { points: result.out.points } };
const camera = { width: WIDTH * 2, height: HEIGHT * 2 };

test("resuelve sistemas de cualquier tamaño, también los que no caen justos en un bloque", () => {
  const random = dice(3);
  for (const n of [1, 2, 47, 48, 49, 97, 130, 201, 243, 340]) {
    const A = new Float64Array(n * n);
    const x = Float64Array.from({ length: n }, random);
    const b = new Float64Array(n);
    for (let i = 0; i < n; i += 1) for (let j = 0; j <= i; j += 1) A[i * n + j] = A[j * n + i] = i === j ? n : random() - 0.5;
    for (let i = 0; i < n; i += 1) for (let j = 0; j < n; j += 1) b[i] += A[i * n + j] * x[j];
    assert.equal(solve(A, b, n), true);
    for (let i = 0; i < n; i += 1) assert.ok(Math.abs(b[i] - x[i]) < 1e-9, `${n}: ${b[i]} y no ${x[i]}`);
  }
  assert.equal(solve(Float64Array.from([-1]), new Float64Array(1), 1), false, "si no se puede, lo dice");
  const flat = Float64Array.from({ length: 260 * 260 }, (_, i) => (i % 261 ? 0 : i === 261 * 200 ? -1 : 1));
  assert.equal(solve(flat, new Float64Array(260), 260), false, "tampoco con muchas");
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
  const photos = world.real.map((_, id) => ({ id, info: camera }));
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
  const view = (points, seenBy = [2, 2, 2, 2, 2, 2]) => ({ photos: new Map([[1, { pose, by: 2, lens: LENS }]]), cloud: { points, start: [...seenBy.keys(), seenBy.length], seenBy } });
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

/** Cuadros de un video en órbita sobre la misma escena: otra cámara, inclinada, y sin GPS. */
const VIDEO = [1410, 960, 540, 0.061, -0.05, 0, 0];
const orbit = Array.from({ length: 8 }, (_, i) => {
  const turn = (i * Math.PI) / 4;
  return poseOf({ center: [-16 * Math.sin(turn), -16 * Math.cos(turn), 13], yaw: (turn * 180) / Math.PI, pitch: -45 });
});
/** Lo que ve cada cuadro: [{spot, x, y}]. */
function filmed(pose, random) {
  return world.spots.flatMap(({ at }, spot) => {
    const p = project(pose, VIDEO, at);
    return p && p[0] > 4 && p[1] > 4 && p[0] < 1916 && p[1] < 1076 ? [{ spot, x: p[0] + (random() - 0.5) * 0.4, y: p[1] + (random() - 0.5) * 0.4 }] : [];
  });
}

test("de la pose salen los ángulos con que se hizo", () => {
  for (const [yaw, pitch, roll] of [[30, -35, 2], [-170, -60, -1.5], [90, -10, 0]]) {
    const a = anglesOf(poseOf({ center: [0, 0, 0], yaw, pitch, roll }));
    assert.ok(Math.abs(a.yaw - yaw) < 1e-6 && Math.abs(a.pitch - pitch) < 1e-6 && Math.abs(a.roll - roll) < 1e-6, JSON.stringify(a));
  }
  const down = anglesOf(poseOf({ center: [0, 0, 0], yaw: 120, pitch: -90 }));
  assert.ok(Math.abs(down.yaw - 120) < 1e-6 && Math.abs(down.pitch + 90) < 1e-6);
});

test("el calce desde arriba sale aunque la mitad de los pares esté mal", () => {
  const random = dice(5);
  const [c, s] = [Math.cos(0.7) * 18, Math.sin(0.7) * 18];
  const pairs = Array.from({ length: 60 }, (_, i) => {
    const [x, y] = [random() * 2 - 1, random() * 2 - 1];
    return i % 2 ? [x, y, random() * 40, random() * 40] : [x, y, c * x - s * y + 5, s * x + c * y - 3];
  });
  const plan = planFit(pairs);
  assert.ok(plan.count >= 30);
  assert.ok(Math.abs(plan.tall - 18) < 0.01 && Math.abs(plan.turn - 0.7) < 0.001 && Math.abs(plan.x - 5) < 0.01 && Math.abs(plan.y + 3) < 0.01);
  assert.equal(planFit(pairs.slice(0, 5)), null, "con tan pocos no se sabe");
});

test("ubica un cuadro de video que no dice dónde se tomó", async () => {
  const random = dice(21);
  const landmarks = landmarksOf(result.out, world.seen, 6000);
  assert.ok(landmarks.count > 1000 && Math.abs(landmarks.ground + 6) < 0.5, `${landmarks.count} puntos, suelo a ${landmarks.ground}`);
  const [width, height] = [1920, 1080];
  const gray = new Uint8Array(width * height).fill(120);
  const guess = [1400, 960, 540, 0, 0, 0, 0];
  const tilted = poseOf({ center: [0, 0, 0], pitch: -40 });
  const view = lookDown(gray, width, height, tilted, guess);
  // En vez de buscar esquinas en una foto de verdad, da los puntos de la escena donde caen en la vista desde arriba.
  const list = filmed(orbit[1], random).flatMap(({ spot, x, y }) => {
    const [a, b] = unproject(guess, x, y);
    const p = project({ R: view.pose.R, C: [0, 0, 0] }, view.lens, [0, 1, 2].map((k) => tilted.R[k] * a + tilted.R[3 + k] * b + tilted.R[6 + k]));
    return p && p[0] > 0 && p[1] > 0 && p[0] < view.width && p[1] < view.height ? [{ spot, x: p[0], y: p[1] }] : [];
  });
  const seen = { count: list.length, x: Float32Array.from(list, (f) => f.x), y: Float32Array.from(list, (f) => f.y), code: new Uint8Array(list.length * 128) };
  list.forEach((f, k) => world.spots[f.spot].code.forEach((v, o) => (seen.code[k * 128 + o] = Math.round(v))));
  const found = await locate(gray, width, height, landmarks, () => seen, { pitches: [-40], lens: Float64Array.from(guess) });
  assert.ok(found, "lo encuentra");
  const off = Math.hypot(...found.pose.C.map((v, k) => v - orbit[1].C[k]));
  // Contra la escena alineada, que también puede quedar corrida unos centímetros.
  assert.ok(off < 0.6, `a ${off.toFixed(2)} m`);
  const [is, was] = [anglesOf(found.pose), anglesOf(orbit[1])];
  assert.ok(Math.abs(is.yaw - was.yaw) < 1.5 && Math.abs(is.pitch - was.pitch) < 1.5, JSON.stringify([is, was]));
  // Sin nada que se parezca, dice que no sabe.
  const nothing = { ...seen, code: Uint8Array.from(seen.code, () => Math.floor(random() * 90)) };
  assert.equal(await locate(gray, width, height, landmarks, () => nothing, { pitches: [-40] }), null);
});

test("los cuadros de video se ajustan con su propio lente, sin dañar las fotos", async () => {
  const random = dice(33);
  const n = world.photos.length;
  const frames = orbit.map((pose) => filmed(pose, random));
  const photos = [
    ...world.photos.map((p, i) => ({ ...p, pose: result.out.poses[i] })),
    // Lo que da la ubicación: medio metro y un grado de error.
    ...orbit.map((pose, i) => {
      const { yaw, pitch } = anglesOf(pose);
      const center = [...pose.C].map((v) => v + (random() - 0.5) * 0.6);
      return { center, width: 1920, height: 1080, focal: 1400, video: true, pose: poseOf({ center, yaw: yaw + (i % 2 ? 1 : -1), pitch: pitch + 0.7 }) };
    }),
  ];
  const all = [...world.seen.map((f) => ({ count: f.count, x: f.x, y: f.y, spots: f.spots })), ...frames.map((l) => ({ count: l.length, x: Float32Array.from(l, (f) => f.x), y: Float32Array.from(l, (f) => f.y), spots: l.map((f) => f.spot) }))];
  const pairs = [...result.pairs];
  const index = all.map((f) => new Map(f.spots.map((s, i) => [s, i])));
  for (let k = n; k < all.length; k += 1) {
    for (let j = 0; j < k; j += 1) {
      // Uno de cada tres puntos que ven los dos: en la vida real no se reconocen todos.
      const list = all[k].spots.flatMap((s, i) => (s % 3 === 0 && index[j].has(s) ? [index[j].get(s), i] : []));
      if (list.length > 40) pairs.push({ a: j, b: k, list: Uint32Array.from(list) });
    }
  }
  const out = await arrange({ photos, seen: all, pairs, model: "FC8482", lenses: [result.out.lenses[0], Float64Array.of(1400, 960, 540, 0, 0, 0, 0)] });
  assert.deepEqual([...out.camera], [...Array(n).fill(0), ...Array(8).fill(1)]);
  assert.ok(out.joined.every((v) => v === 1), "todas quedan unidas");
  assert.ok(out.error < 0.4, `error de ${out.error} px`);
  assert.ok(Math.abs(out.lenses[1][0] - VIDEO[0]) < 8, `foco del video ${out.lenses[1][0]}`);
  assert.ok(Math.abs(out.lenses[0][0] - FOCAL) < 8, `foco de las fotos ${out.lenses[0][0]}`);
  const between = (a, b) => Math.hypot(...a.map((v, k) => v - b[k]));
  // Todo puede quedar corrido entero: cuenta la distancia de cada cuadro a las fotos.
  for (let k = 0; k < 8; k += 1) for (let j = 0; j < n; j += 6) assert.ok(Math.abs(between([...out.poses[n + k].C], out.poses[j].C) - between([...orbit[k].C], world.real[j].C)) < 0.15);
});

test("para ubicar se usan las que no dicen dónde se tomaron, del tamaño que más se repite", () => {
  const frame = (id, info = { width: 3840, height: 2160 }, more = {}) => ({ id, camera: null, info, status: "nueva", ...more });
  const photos = [{ id: 1, camera: { known: true }, info: { width: 4032, height: 3024 } }, frame(2), frame(3), frame(4, { width: 1200, height: 900 }), frame(5, { width: 200, height: 100 }), frame(6, null), frame(7, undefined, { status: "error" })];
  assert.deepEqual(unplaced(photos).map((p) => p.id), [2, 3]);
  assert.deepEqual(unplaced([photos[0]]), []);
});

test("propone el sitio de cada blanco en las fotos sin GPS, aunque salga muy chiquito, y no donde algo lo tapa", () => {
  const info = { width: 3840, height: 2160 };
  const frames = orbit.map((pose, i) => ({ id: 100 + i, info }));
  const cloud = (points) => ({ points, start: Array.from({ length: points.length / 3 + 1 }, (_, i) => i), seenBy: Array(points.length / 3).fill(1) });
  const view = (points) => ({ photos: new Map([[1, { pose: world.real[12], by: 2, lens: LENS, loose: false }], ...orbit.map((pose, i) => [100 + i, { pose, by: 2, lens: VIDEO, loose: true }])]), cloud: cloud(points) });
  // Un círculo de 1.5 cm de radio sale de unos 2 px: no se puede leer, pero se sabe dónde está.
  const targets = new Map([[31, { place: [2, 1, -2], size: 0.015 }]]);
  const photos = [{ id: 1, info: camera }, ...frames, { id: 200, info }];
  const open = possibleTargets(view([]), photos, targets, (id) => id === 103);
  assert.deepEqual(open.map((m) => m.photo.id), [100, 101, 102, 104, 105, 106, 107], "ni la que traía GPS, ni la que ya se leyó, ni la que no se alineó");
  const p = project(orbit[0], VIDEO, [2, 1, -2]);
  assert.ok(Math.hypot(open[0].x - p[0] * 2, open[0].y - p[1] * 2) < 1e-6 && open[0].radius < 3.5);
  assert.equal(whereIn(view([]), frames[0], targets.get(31)), null, "para leerlo sigue siendo muy chiquito");
  // Un tanque entre el blanco y el primer cuadro.
  const { C } = orbit[0];
  const tank = Array.from({ length: 5 }, (_, i) => [0, 1, 2].map((k) => [2, 1, -2][k] + (C[k] - [2, 1, -2][k]) * (0.2 + i * 0.01))).flat();
  assert.deepEqual(possibleTargets(view(tank), photos, targets, () => false).map((m) => m.photo.id), [101, 102, 103, 104, 105, 106, 107]);
});

test("la lista de cámaras dice dónde estaba el dron y hacia dónde miraba", () => {
  const photos = [...world.photos.keys()].map((id) => ({ id, name: `foto, ${id}.JPG`, folder: id === 3 ? "video 1" : undefined }));
  const cameras = camerasOf(aligned, [...photos, { id: 999, name: "sin alinear.JPG" }]);
  assert.equal(cameras.length, photos.length);
  const { lat, lon, altitude, yaw, pitch } = cameras[24];
  const [x, y, z] = result.out.poses[24].C;
  // Un grado cerca de los 10 de latitud, según el elipsoide: 110,608 m hacia el norte y 109,639 m hacia el este.
  assert.ok(Math.abs((lat - 10) * 110608 - y) < 0.01 && Math.abs((lon - 20) * 109639 - x) < 0.01);
  assert.ok(altitude === z && Math.abs(pitch + 90) < 2 && Math.abs(yaw) < 3, `${yaw} ${pitch}`);
  const lines = toCamerasCsv(cameras).trim().split("\n");
  assert.equal(lines[0], "photo,folder,lat,lon,altitude,yaw,pitch,roll,gps");
  assert.ok(lines[1].startsWith('"foto, 0.JPG",,') && lines[1].endsWith(",si"));
  assert.ok(lines[4].startsWith('"foto, 3.JPG",video 1,') && lines[4].endsWith(",no"));
});

test("cada cámara se dibuja como una pirámide que se abre hacia donde mira", () => {
  const lines = pyramids([{ pose: poseOf({ center: [1, 2, 10], yaw: 0, pitch: -90 }), lens: [1000, 500, 250, 0, 0, 0, 0] }], 2);
  assert.equal(lines.length, 8 * 2 * 3);
  const corners = [0, 1, 2, 3].map((i) => [...lines.slice(i * 12 + 3, i * 12 + 6)]);
  assert.deepEqual([...lines.slice(0, 3)], [1, 2, 10], "la punta está en el dron");
  assert.ok(corners.every((c) => Math.abs(c[2] - 8) < 1e-6), "la base queda 2 m más abajo");
  assert.ok(Math.abs(Math.max(...corners.map((c) => c[0])) - 2) < 1e-6 && Math.abs(Math.max(...corners.map((c) => c[1])) - 2.5) < 1e-6);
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

test("el ajuste repartido entre varios hilos da lo mismo que en uno solo", async () => {
  const helpers = Array.from({ length: 4 }, () => {
    let share = null;
    // Como en align-worker.js, con copias de lo que va y viene.
    return async (job) => {
      const { step, share: given, poses, lens, damp, moved } = structuredClone(job);
      if (step === "open") share = createShare(given);
      else if (step === "accept") share.accept();
      else return structuredClone(step === "cost" ? share.cost(poses, lens) : step === "gather" ? share.gather(poses, lens, damp) : step === "move" ? share.move(moved, poses, lens) : share.points());
      return null;
    };
  });
  const out = await arrange({ photos: world.photos, seen: world.seen, pairs: result.pairs, model: "FC8482", helpers });
  assert.equal(out.points.length, result.out.points.length);
  assert.ok(Math.abs(out.error - result.out.error) < 1e-6);
  out.poses.forEach(({ C }, i) => assert.ok(Math.hypot(...[...C].map((v, k) => v - result.out.poses[i].C[k])) < 1e-6, `foto ${i}`));
});

test("si el dron avanzaba mientras se leía la foto, el ajuste mide cuánto tarda y lo corrige", async () => {
  const random = dice(41);
  const reading = 0.024;
  const lens = [...LENS, reading];
  // Va y viene, a 2.5 m/s.
  const speeds = world.real.map((_, i) => [0.2, i % 2 ? -2.5 : 2.5, 0]);
  const moving = world.real.map((pose, i) => ({ pose, lens, speed: speeds[i], tall: HEIGHT }));
  const seen = world.seen.map((f, i) => {
    const at = f.spots.map((s) => projectMoving(moving[i], world.spots[s].at));
    return { spots: f.spots, count: f.count, x: Float32Array.from(at, (p) => p[0] + (random() - 0.5) * 0.4), y: Float32Array.from(at, (p) => p[1] + (random() - 0.5) * 0.4) };
  });
  const photos = world.photos.map((p, i) => ({ ...p, speed: speeds[i] }));
  const out = await arrange({ photos, seen, pairs: result.pairs, model: "FC8482" });
  assert.ok(Math.abs(out.lenses[0][7] - reading) < 0.0015, `lectura de ${(out.lenses[0][7] * 1000).toFixed(1)} ms`);
  const blind = await arrange({ photos: world.photos, seen, pairs: result.pairs, model: "FC8482" });
  assert.ok(out.error < 0.2 && blind.error > out.error * 1.3, `error de ${out.error} px, y ${blind.error} sin contarlo`);
  // La fila del medio se leyó desde la pose; la última, medio recorrido después.
  assert.deepEqual([...poseAtRow(moving[0], HEIGHT / 2).C], [...moving[0].pose.C]);
  const last = poseAtRow(moving[0], HEIGHT).C;
  assert.ok(Math.abs(last[1] - moving[0].pose.C[1] - 1.25 * reading) < 1e-12);
});

test("la foto que comparte pocos puntos también entra al ajuste", () => {
  // Cuatro fotos comparten 500 puntos; la quinta, solo 20, y de a dos.
  const tracks = [...Array.from({ length: 500 }, () => [0, 1, 2, 3]), ...Array.from({ length: 20 }, () => [3, 4])];
  const start = Uint32Array.from([0, ...tracks.map((_, i) => tracks.slice(0, i + 1).flat().length)]);
  const photo = Uint16Array.from(tracks.flat());
  const all = { start, photo, feature: Uint32Array.from(photo, (_, i) => i) };
  const seen = (out) => [0, 1, 2, 3, 4].map((k) => out.photo.filter((p) => p === k).length);
  assert.deepEqual(seen(longest(all, 100, 5, 0)), [100, 100, 100, 100, 0]);
  assert.deepEqual(seen(longest(all, 100, 5, 12)), [100, 100, 100, 112, 12]);
});

test("las partes del ajuste llevan todos los puntos, una sola vez y con trabajo parecido", () => {
  const random = dice(5);
  const start = [0];
  for (let p = 0; p < 1000; p += 1) start.push(start[p] + 2 + Math.floor(random() * 20));
  const cuts = cutPoints(start, 7);
  assert.equal(cuts.length, 7);
  assert.equal(cuts[0][0], 0);
  assert.equal(cuts.at(-1)[1], 1000);
  cuts.slice(1).forEach(([from], i) => assert.equal(from, cuts[i][1]));
  const views = cuts.map(([a, b]) => start[b] - start[a]);
  assert.ok(Math.max(...views) < Math.min(...views) * 1.4, views.join(" "));
  assert.deepEqual(cutPoints([0, 3, 6], 5).at(-1)[1], 2, "con menos puntos que hilos");
});

test("con los parecidos de la tarjeta gráfica quedan los mismos pares", async () => {
  const [a, b] = world.seen;
  const slow = comparePhotos(a, b, FOCAL, result.reach);
  // Lo que da la tarjeta: para cada punto el suyo en la otra, con uno que solo ve un lado.
  const match = async (one, two, { a: p, b: q, band }) => {
    assert.deepEqual([one, two, band], ["uno", "dos", result.reach.band]);
    const go = new Int32Array(p.count).fill(-1);
    const back = new Int32Array(q.count).fill(-1);
    for (let k = 0; k < slow.list.length; k += 2) [go[slow.list[k]], back[slow.list[k + 1]]] = [slow.list[k + 1], slow.list[k]];
    go[go.indexOf(-1)] = 0;
    return { go, back };
  };
  const fast = await comparePhotosWith(match, { ...a, plain: { ...a.plain, code: null, key: "uno" } }, { ...b, plain: { ...b.plain, code: null, key: "dos" } }, FOCAL, result.reach);
  assert.ok(slow.count > 100);
  assert.ok(Math.abs(fast.count - slow.count) <= 2, `${fast.count} y ${slow.count}`);
});

test("los hilos le piden cosas a la tarjeta por su puerto, y lo que falla no detiene lo demás", async () => {
  const [far, near] = [new MessageChannel(), new MessageChannel()];
  // Tres puntos: el segundo con dos giros y el tercero con ninguno.
  const raw = (n) => {
    const signs = new ArrayBuffer(3 * 16 + 3 * 256);
    [[1, 0.5, 0], [2, 1, 2], [0, 0, 0]].forEach(([count, a, b], i) => {
      new Uint32Array(signs, i * 16, 1)[0] = count;
      new Float32Array(signs, i * 16 + 4, 2).set([a, b]);
      new Uint8Array(signs, 48 + i * 256, 256).fill(i * 2 + 1, 0, 128).fill(i * 2 + 2, 128);
    });
    return { x: Float32Array.of(n, 2, 3), y: Float32Array.of(4, 5, 6), size: Float32Array.of(7, 8, 9), signs };
  };
  let kept = null;
  const card = { find: async (n) => raw(n), keep: async (key, what) => void (kept = { key, ...what }), match: async () => { throw new Error("no cabe"); } };
  serve(far.port1, Promise.resolve(card));
  serve(near.port1, Promise.resolve(null));
  const one = cardOver(far.port2);
  const none = cardOver(near.port2);
  assert.equal(await one.open(), true);
  const [three, wrong, five] = await Promise.all([one.find(3), one.match().catch((e) => e.message), one.find(5)]);
  assert.equal(wrong, "no cabe");
  assert.deepEqual([three.count, [...three.x], [...three.y], [...three.size], [...three.angle]], [3, [3, 2, 2], [4, 5, 5], [7, 8, 8], [0.5, 1, 2]]);
  assert.deepEqual([three.code[0], three.code[128], three.code[256], three.code.length, five.x[0]], [1, 3, 4, 384, 5]);
  await one.keep("a", three);
  assert.deepEqual([kept.key, kept.count, [...kept.spots.subarray(4, 8)], kept.code.length, kept.bunches.length], ["a", 3, [2, 5, 8, 1], 384, 8]);
  await assert.rejects(none.open(), /No hay tarjeta/);
  for (const { port1, port2 } of [far, near]) for (const port of [port1, port2]) port.close();
  assert.equal(await openFinder(null), null);
  assert.equal(await openFinder({ requestAdapter: async () => ({ info: { isFallbackAdapter: true } }) }), null, "una tarjeta imitada por el procesador no sirve");
});
