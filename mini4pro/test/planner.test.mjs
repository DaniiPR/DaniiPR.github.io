// Las mismas pruebas que PlannerTest.kt de la app, para que web y teléfono calculen igual.
// Correr con: node --test mini4pro/test/planner.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  decodeDronelink,
  exportDronelink,
  dronelinkBearing,
  dronelinkDestination,
  dronelinkDistance,
  dronelinkFileName,
  DRONELINK_NO_LIMIT,
  importDronelink,
  packDronelink,
  unpackDronelink,
  CorridorPlanner,
  FacadePlanner,
  Geo,
  MapPlanner,
  MotionTimes,
  mapHeading,
  speedText,
  MINI_4_PRO,
  MINI_4_PRO_12MP,
  OrbitPlanner,
  PanoPlan,
  PhotoPace,
  PhotoPoints,
  PlanPlanner,
  PointsPlanner,
  captureInterval,
  minPhotoInterval,
  DEFAULT_DRONE,
  DRONES,
  droneCamera,
  droneOf,
  hasPhotoSizes,
  photoSizeLabel,
  setPlanDrone,
  summary,
  Weather,
  componentName,
  componentPoints,
  copyComponent,
  copyName,
  duplicatePlan,
  endAltitude,
  isKnown,
  newCommand,
  newCommandsComponent,
  newCorridorComponent,
  newFacadeComponent,
  newMapComponent,
  newOrbitComponent,
  newPanoComponent,
  newPhotoComponent,
  newPlan,
  newWaypoint,
  newWaypointsComponent,
  newZoneComponent,
  normalizePlan,
  ZonePlanner,
  commandsCaptureMode,
  componentSummary,
  importKml,
  FlightActions,
  FlightPreview,
  Scene3d,
  MissionParts,
  exportKml,
  planPoints,
  projection,
  serializePlan,
  startAltitude,
  takeoffOf,
  waypointHeading,
  TerrainFollow,
  TerrainMissingError,
  TerrariumTiles,
  tileTerrain,
} from "../planner.js";

const near = (actual, expected, tolerance, message) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${message ?? ""} esperado ${expected} ± ${tolerance}, salió ${actual}`);

const origin = [18.18, -65.82];
const pr = projection(origin);
const square = [
  { x: 0, y: 0 },
  { x: 100, y: 0 },
  { x: 100, y: 100 },
  { x: 0, y: 100 },
].map(pr.toGeo);
const map = (fields) => ({ ...newMapComponent(), boundary: square, ...fields });

test("GSD igual a Dronelink a 10 m", () => near(MapPlanner.gsd(MINI_4_PRO, 10), 0.18, 0.005));

test("el cuadrado mide una hectárea", () => near(Geo.area(square) / 10000, 1, 0.01));

test("un mapa demasiado grande para un vuelo no cuenta las fotos (colgaba la página)", () => {
  // 6 × 6 km a 30 m: unas 465 líneas.
  const huge = [{ x: 0, y: 0 }, { x: 6000, y: 0 }, { x: 6000, y: 6000 }, { x: 0, y: 6000 }].map(pr.toGeo);
  const plan = MapPlanner.plan(map({ boundary: huge, altitude: 30, direction: 0 }));
  assert.ok(plan.legs.length > MapPlanner.MAX_LEGS, String(plan.legs.length));
  assert.equal(plan.tooLarge, true);
  assert.equal(plan.photoCount, 0);
  assert.equal(MapPlanner.plan(map({ altitude: 30 })).tooLarge, false);
});

test("cuadrícula norte-sur cubre el cuadrado", () => {
  const plan = MapPlanner.plan(map({ altitude: 30, direction: 0 }));
  near(plan.lineSpacing, 12.9, 0.1);
  assert.equal(plan.legs.length, 8);
  for (const leg of plan.legs) {
    const a = pr.toLocal(leg.start);
    const b = pr.toLocal(leg.end);
    near(a.x, b.x, 0.01, "líneas norte-sur");
    near(Math.abs(b.y - a.y), 100, 0.5);
  }
  const first = pr.toLocal(plan.legs[0].start);
  const second = pr.toLocal(plan.legs[1].start);
  assert.ok(first.y < 1 && second.y > 99);
});

test("la cuadrícula gira con la dirección", () => {
  const plan = MapPlanner.plan(map({ altitude: 30, direction: 90 }));
  for (const leg of plan.legs) near(pr.toLocal(leg.start).y, pr.toLocal(leg.end).y, 0.01, "líneas este-oeste");
});

test("la velocidad la limita el tiempo entre fotos", () => {
  const plan = MapPlanner.plan(map({ altitude: 10, frontOverlap: 75, minPhotoInterval: 5, maxSpeed: 8.94 }));
  near(plan.photoSpacing, 2.69, 0.02);
  near(plan.speed, 0.54, 0.01);
});

test("la cámara pone el tiempo mínimo entre fotos: 5 s en 48 MP y 2 s en 12 MP", () => {
  assert.equal(minPhotoInterval("48mp"), 5);
  assert.equal(minPhotoInterval("12mp"), 2);
  const fast = map({ altitude: 40, maxSpeed: 15, minPhotoInterval: 1 });
  const at48 = MapPlanner.plan(fast);
  near(at48.photoSpacing / at48.speed, 5, 1e-9);
  const at12 = MapPlanner.plan({ ...fast, photoSize: "12mp" });
  near(at12.photoSpacing / at12.speed, 2, 1e-9);
  const slow = MapPlanner.plan({ ...fast, minPhotoInterval: 7 });
  near(slow.photoSpacing / slow.speed, 7, 1e-9);

  // Órbita y waypoints: una foto cada 1 s en 48 MP sale cada 5 s.
  const orbit = { ...newOrbitComponent(origin), radius: 30, speed: 4, captureMode: "photo", photoInterval: 1 };
  const orbitPlan = OrbitPlanner.plan(orbit);
  assert.equal(captureInterval(orbit), 5);
  assert.equal(orbitPlan.photoCount, Math.floor(orbitPlan.durationSeconds / 5) + 1);
  // 102 m a 5 m/s son 20.4 s: fotos a los 0, 5, 10, 15 y 20 s (en 12 MP, cada 2 s).
  const tour = { ...newWaypointsComponent([newWaypoint(origin, 20), newWaypoint(pr.toGeo({ x: 102, y: 0 }), 20)]), speed: 5, captureMode: "photo", photoInterval: 1 };
  assert.equal(PointsPlanner.waypoints(tour).photoCount, 5);
  assert.equal(PointsPlanner.waypoints({ ...tour, photoSize: "12mp" }).photoCount, 11);
});

test("si la cámara no alcanza ni volando lento, se detiene en cada foto", () => {
  const slow = map({ altitude: 10, frontOverlap: 90 });
  const plan = MapPlanner.plan(slow);
  assert.ok(plan.cameraStops);
  assert.equal(plan.captureSpeed, 0);
  near(plan.speed, PhotoPace.MIN_SPEED, 1e-9);
  assert.ok(plan.durationSeconds >= plan.positions * 5);
  const fast = MapPlanner.plan({ ...slow, photoSize: "12mp", minPhotoInterval: 2 });
  assert.ok(!fast.cameraStops);
  assert.equal(fast.captureSpeed, null);
  near(fast.speed, 0.54, 0.01);
  const byTime = MapPlanner.plan({ ...slow, capturePriority: "time" });
  assert.ok(byTime.cameraStops && !byTime.byTime && byTime.runUp === 0);
});

/** La misma misión que PhotoPointsTest.kt: los dos tienen que dar los mismos números. */
const photosFixture = {
  version: 2,
  id: "fotos",
  name: "Fotos",
  finishAction: "HOVER",
  transitSpeed: 8,
  takeoff: [18.1795, -65.8205],
  components: [
    { id: "m", type: "map", boundary: [[18.18, -65.82], [18.18, -65.8196], [18.1803, -65.8196], [18.1803, -65.82]], altitude: 10, frontOverlap: 90, sideOverlap: 70 },
    {
      id: "t",
      type: "map",
      boundary: [[18.1806, -65.82], [18.1806, -65.8192], [18.1812, -65.8192], [18.1812, -65.82]],
      altitude: 30,
      capturePriority: "time",
      photoSize: "12mp",
      minPhotoInterval: 1,
      maxSpeed: 10,
    },
    { id: "c", type: "corridor", path: [[18.1815, -65.82], [18.1818, -65.8196], [18.1822, -65.8195]], width: 0, altitude: 30, minPhotoInterval: 1, photoType: "aeb3" },
    { id: "o", type: "orbit", center: [18.1805, -65.819], radius: 20, speed: 4, captureMode: "photo", photoInterval: 1 },
    {
      id: "w",
      type: "waypoints",
      speed: 5,
      captureMode: "photo",
      photoInterval: 1,
      points: [
        { position: [18.1808, -65.8185], altitude: 20, action: "photo" },
        { position: [18.181, -65.8183], altitude: 30 },
        { position: [18.1812, -65.8186], altitude: 25, action: "photo" },
      ],
    },
    { id: "p", type: "pano", position: [18.1813, -65.819], panoType: "vertical" },
  ],
};

test("dónde se toma cada foto: los mismos puntos y tiempos que en el teléfono", () => {
  const plan = normalizePlan(structuredClone(photosFixture));
  const result = PlanPlanner.plan(plan);
  near(result.durationSeconds, 2126.435784, 1e-5);
  assert.equal(result.photoCount, 428);
  // [duración, fotos, puntos, primero, último, metros hasta el último]: lo que da PhotoPointsTest.kt.
  const expected = [
    [1620.402963, 310, 310, [18.18, -65.8199833], [18.18000933, -65.8196167], 371.276486],
    [228.598802, 63, 63, [18.18060008, -65.8199666], [18.18118143, -65.8192334], 647.33781],
    [67.451709, 39, 13, [18.1815, -65.82], [18.18217735, -65.81950566], 96.964286],
    [31.370673, 7, 7, [18.18067303, -65.81905089], [18.18065337, -65.81909831], 120],
    [40.633600, 6, 6, [18.1808, -65.8185], [18.1812, -65.8186], 69.392862],
    [15, 3, 1, [18.1813, -65.819], [18.1813, -65.819], 0],
  ];
  result.items.forEach((item, i) => {
    const [duration, photos, count, first, last, lastAlong] = expected[i];
    const name = item.component.id;
    near(item.result.durationSeconds, duration, 1e-5, name);
    assert.equal(item.result.photoCount, photos, name);
    const points = PhotoPoints.of(item.component, item.result);
    assert.equal(points.length, count, name);
    assert.equal(points.reduce((sum, p) => sum + p.shots, 0), photos, name);
    near(points[0].position[0], first[0], 1e-8, name);
    near(points[0].position[1], first[1], 1e-8, name);
    near(points.at(-1).position[0], last[0], 1e-8, name);
    near(points.at(-1).position[1], last[1], 1e-8, name);
    near(points.at(-1).along, lastAlong, 1e-5, name);
  });
  const stops = result.items[0].result;
  assert.ok(stops.cameraStops);
  near(stops.speed, 0.3, 1e-9);
  const byTime = result.items[1].result;
  assert.ok(byTime.byTime);
  near(byTime.photoSpacing / byTime.speed, 2, 1e-9);

  const timeline = FlightPreview.timeline(plan);
  near(timeline.duration, 2126.435784, 1e-5);
  assert.equal(timeline.shots.length, 428);
  near(timeline.shots[10].time, 74.669385, 1e-5);
  near(timeline.shots[10].position[0], 18.18009689, 1e-8);
  near(timeline.shots[10].position[1], -65.8199833, 1e-8);
  near(timeline.shots[60].time, 332.375808, 1e-5);
  assert.equal(FlightPreview.photosBy(timeline, 74.6694), 11);
  assert.equal(FlightPreview.photosBy(timeline, 74.6693), 10);
});

test("el patrón cruzado agrega una pasada perpendicular que empieza cerca", () => {
  const normal = MapPlanner.plan(map({ altitude: 30, direction: 0 }));
  const plan = MapPlanner.plan(map({ altitude: 30, direction: 0, pattern: "grid" }));
  assert.equal(plan.legs.length, 16);
  for (const leg of plan.legs.slice(normal.legs.length)) {
    near(pr.toLocal(leg.start).y, pr.toLocal(leg.end).y, 0.01, "segunda pasada este-oeste");
  }
  const jump = Geo.distance(normal.legs.at(-1).end, plan.legs[normal.legs.length].start);
  assert.ok(jump < 15, `salto entre pasadas ${jump}`);
});

/** Un mapa cruzado de 99 x 99 m con líneas cada 10 m (en 4.5, 14.5… 94.5) y fotos que pedirían cada `front` m. */
const crossingMap = (front, gridPhotos = true) =>
  map({
    boundary: [
      { x: 0, y: 0 },
      { x: 99, y: 0 },
      { x: 99, y: 99 },
      { x: 0, y: 99 },
    ].map(pr.toGeo),
    altitude: 30,
    pattern: "grid",
    gridPhotos,
    spacing: "distance",
    sideDistance: 10,
    frontDistance: front,
  });

const closest = (points) => {
  let best = Infinity;
  points.forEach((p, i) => points.slice(i + 1).forEach((q) => (best = Math.min(best, Math.hypot(q.x - p.x, q.y - p.y)))));
  return best;
};

const assertOnePhotoAtEachCrossing = (shots) => {
  for (let x = 0; x < 10; x++) {
    for (let y = 0; y < 10; y++) {
      const c = { x: 4.5 + 10 * x, y: 4.5 + 10 * y };
      assert.equal(shots.filter((p) => Math.hypot(p.x - c.x, p.y - c.y) < 0.01).length, 1, `cruce ${c.x}, ${c.y}`);
    }
  }
};

test("fotos en los cruces: una en cada cruce y otra a la mitad, sin repetir", () => {
  // Fotos pedidas cada 8 m: una en cada cruce y otra a la mitad, cada 5 m.
  const c = crossingMap(8);
  const plan = MapPlanner.plan(c);
  assert.equal(plan.legs.length, 20);
  near(plan.photoSpacing, 5, 1e-9);
  // Primera pasada: 19 fotos por línea (de 4.5 a 94.5 m); segunda: solo las 9 de entre cruces.
  assert.deepEqual([...new Set(plan.legs.slice(0, 10).map((leg) => leg.photos.length))], [19]);
  assert.deepEqual([...new Set(plan.legs.slice(10).map((leg) => leg.photos.length))], [9]);
  assert.equal(plan.positions, 280);
  assert.equal(plan.photoCount, 280);
  for (const leg of plan.legs) {
    assert.deepEqual([...leg.photos].sort((p, q) => p - q), leg.photos);
    assert.ok(leg.photos[0] >= 0 && leg.photos.at(-1) <= 1);
  }
  const shots = PhotoPoints.of(c, plan).map((p) => pr.toLocal(p.position));
  assert.equal(shots.length, 280);
  near(closest(shots), 5, 0.01, "fotos más juntas");
  assertOnePhotoAtEachCrossing(shots);
});

test("fotos en los cruces: más seguidas si el traslape frontal lo pide", () => {
  // Fotos pedidas cada 4 m y cruces cada 10 m: cada tramo entre cruces en 3 partes (3.33 m).
  const c = crossingMap(4);
  const plan = MapPlanner.plan(c);
  near(plan.photoSpacing, 10 / 3, 1e-9);
  const shots = PhotoPoints.of(c, plan).map((p) => pr.toLocal(p.position));
  near(closest(shots), 10 / 3, 0.01, "fotos más juntas");
  assertOnePhotoAtEachCrossing(shots);
  // Sin la opción, el patrón cruzado sigue igual que siempre.
  const plain = MapPlanner.plan(crossingMap(4, false));
  near(plain.photoSpacing, 4, 1e-9);
  assert.ok(plain.legs.every((leg) => leg.photos === undefined));
});

/** Un mapa cruzado girado con las fotos en los cruces: igual que en PhotoPointsTest.kt. */
const crossingsFixture = {
  version: 2,
  id: "cruces",
  name: "Cruces",
  finishAction: "HOVER",
  transitSpeed: 8,
  takeoff: [18.1795, -65.8205],
  components: [
    {
      id: "g",
      type: "map",
      boundary: [
        [18.18, -65.82],
        [18.1801, -65.8193],
        [18.1807, -65.8192],
        [18.1809, -65.8199],
        [18.1804, -65.8203],
      ],
      altitude: 25,
      direction: 20,
      pattern: "grid",
      gridPhotos: true,
      frontOverlap: 85,
      sideOverlap: 65,
      photoSize: "12mp",
      minPhotoInterval: 2,
    },
  ],
};

test("fotos en los cruces: los mismos puntos y tiempos que en el teléfono", () => {
  const plan = normalizePlan(structuredClone(crossingsFixture));
  const result = PlanPlanner.plan(plan);
  const item = result.items[0];
  const route = item.result;
  near(route.durationSeconds, 1018.086971, 1e-5);
  assert.equal(route.photoCount, 355);
  near(route.photoSpacing, 3.141276042, 1e-8);
  assert.deepEqual(
    route.legs.map((leg) => leg.photos.length),
    [6, 22, 29, 31, 30, 28, 26, 24, 9, 4, 20, 22, 23, 24, 25, 21, 10, 1],
  );
  const points = PhotoPoints.of(item.component, route);
  assert.equal(points.length, 355);
  near(points[0].position[0], 18.18036818, 1e-8);
  near(points[0].position[1], -65.82026044, 1e-8);
  near(points.at(-1).position[0], 18.18000406, 1e-8);
  near(points.at(-1).position[1], -65.81998904, 1e-8);
  near(points.at(-1).along, 1628.820527, 1e-5);
  const timeline = FlightPreview.timeline(plan);
  near(timeline.duration, 1048.799610, 1e-5);
  assert.equal(timeline.shots.length, 355);
  near(timeline.shots[20].time, 88.982784, 1e-5);
});

test("el patrón oblicuo agrega cuatro pasadas inclinadas, corridas hacia atrás", () => {
  const nadir = MapPlanner.plan(map({ altitude: 30 }));
  const plan = MapPlanner.plan(map({ altitude: 30, pattern: "oblique", obliquePitch: -45 }));
  // Primero la pasada vertical, igual que el patrón normal.
  assert.deepEqual(plan.legs.slice(0, nadir.legs.length), nadir.legs);
  const tilted = plan.legs.slice(nadir.legs.length);
  assert.deepEqual([...new Set(tilted.map((leg) => leg.heading))], [0, 90, 180, 270]);
  assert.ok(tilted.every((leg) => leg.gimbalPitch === -45));
  // Mirando al norte, el dron vuela 30 m al sur del área (a 30 m de altura y 45°).
  const north = tilted.filter((leg) => leg.heading === 0).flatMap((leg) => [pr.toLocal(leg.start), pr.toLocal(leg.end)]);
  near(Math.min(...north.map((p) => p.y)), -30, 0.5);
  near(Math.max(...north.map((p) => p.y)), 70, 0.5);
  // Mirando al este, 30 m al oeste.
  const east = tilted.filter((leg) => leg.heading === 90).flatMap((leg) => [pr.toLocal(leg.start), pr.toLocal(leg.end)]);
  assert.ok(Math.min(...east.map((p) => p.x)) < -20);
  assert.ok(Math.max(...east.map((p) => p.x)) < 80);
  // De lejos la huella es más ancha: menos líneas que la vertical, y las fotos igual de seguidas.
  assert.ok(tilted.filter((leg) => leg.heading === 0).length < nadir.legs.length);
  near(plan.photoSpacing, nadir.photoSpacing, 1e-9);
  assert.ok(plan.durationSeconds > nadir.durationSeconds * 3);
  // Lo mismo que calcula el teléfono.
  assert.equal(plan.legs.length, 36);
  assert.equal(plan.positions, 468);
  near(plan.lengthMeters, 4216.2, 0.5);
});

test("la inclinación oblicua queda entre -20° y -80°", () => {
  assert.equal(MapPlanner.obliquePitch(map({ obliquePitch: -5 })), -20);
  assert.equal(MapPlanner.obliquePitch(map({ obliquePitch: -90 })), -80);
  near(MapPlanner.obliqueShift(30, -45), 30, 1e-9);
  near(MapPlanner.obliqueShift(10, -60), 10 / Math.tan(Math.PI / 3), 1e-9);
});

test("en 12 MP el GSD es el doble", () => near(MapPlanner.gsd(MINI_4_PRO_12MP, 10), 0.36, 0.005));

test("hacia dónde mira el dron no cambia las líneas (PlannerTest.theHeadingDoesNotChangeTheLines)", () => {
  const forward = MapPlanner.plan(map({ altitude: 30 }));
  const left = MapPlanner.plan(map({ altitude: 30, heading: "left" }));
  near(forward.lineSpacing, 12.92, 0.05);
  assert.deepEqual(left.path, forward.path);
  near(left.photoSpacing, forward.photoSpacing, 1e-9);
  // De lado la foto va girada: el traslape real cambia.
  const [side, front] = MapPlanner.flownOverlap(map({ altitude: 30, heading: "left" }), left);
  near(side, 60, 0.1);
  near(front, 81.25, 0.1);
  near(MapPlanner.flownOverlap(map({ altitude: 30 }), forward)[0], 70, 0.1);
});

test("separar las líneas según el rumbo: el lado corto de la foto queda entre líneas", () => {
  const left = map({ altitude: 30, heading: "left", headingSpacing: true });
  const plan = MapPlanner.plan(left);
  near(plan.lineSpacing, 9.7, 0.05);
  near(plan.photoSpacing, 10.77, 0.05, "y el lado largo a lo largo de la línea");
  near(MapPlanner.flownOverlap(left, plan)[0], 70, 0.1);
  near(MapPlanner.flownOverlap(left, plan)[1], 75, 0.1);
  // Mirando adelante o con un ángulo que no deja la foto de lado, no cambia nada.
  near(MapPlanner.plan(map({ altitude: 30, headingSpacing: true })).lineSpacing, 12.92, 0.05);
  const slight = map({ altitude: 30, heading: "custom", headingAngle: 30, headingReference: "path", headingSpacing: true });
  assert.equal(MapPlanner.sideways(slight), false);
  near(MapPlanner.plan(slight).lineSpacing, 12.92, 0.05);
  assert.equal(normalizePlan({ version: 2, components: [{ type: "map", headingSpacing: "sí" }] }).components[0].headingSpacing, false);
});

test("rumbo en el mapa: solo hacia adelante gira entre líneas (AutopilotTest.mapHeadingModes)", () => {
  // Un tramo de vuelta (210°) en una pasada cuya primera línea fue a 30°.
  const base = { ...newMapComponent(), direction: 30 };
  near(mapHeading(base, 210, 30), 210, 0.01);
  near(mapHeading({ ...base, heading: "left" }, 210, 30), 300, 0.01);
  near(mapHeading({ ...base, heading: "right" }, 210, 30), 120, 0.01);
  const custom = { ...base, heading: "custom", headingAngle: 45 };
  near(mapHeading(custom, 210, 30), 45, 0.01);
  near(mapHeading({ ...custom, headingReference: "path" }, 210, 30), 75, 0.01, "desde la primera línea, sin girar");

  // Empieza arriba: la primera línea va hacia el sur.
  const small = [
    { x: 0, y: 0 },
    { x: 60, y: 0 },
    { x: 60, y: 60 },
    { x: 0, y: 60 },
  ].map(pr.toGeo);
  const area = { ...newMapComponent(), boundary: small, altitude: 30, start: pr.toGeo({ x: 0, y: 60 }) };
  const headings = (c) => MapPlanner.headings(c, MapPlanner.plan(c).legs);
  const forward = headings(area);
  near(forward[0], 180, 0.5);
  near(forward[1], 0, 0.5, "da la vuelta en cada línea");
  const all = (c, value) => headings(c).every((h) => Math.abs(((h - value + 540) % 360) - 180) < 0.5);
  assert.ok(all({ ...area, heading: "left" }, 90), "a la izquierda de la primera línea (hacia el sur): al este");
  assert.ok(all({ ...area, heading: "right" }, 270));
  const path = { ...area, heading: "custom", headingAngle: 30, headingReference: "path" };
  assert.ok(all(path, 210));
  assert.ok(all({ ...path, headingReference: "north" }, 30));
  // Con patrón cruzado gira una vez, al empezar la segunda pasada.
  const grid = new Set(headings({ ...area, heading: "left", pattern: "grid" }).map((h) => Math.round(h) % 360));
  assert.equal(grid.size, 2);
});

test("de lado no gira quieto en los cambios de línea (PlannerTest.sidewaysMapsDoNotTurnBetweenLines)", () => {
  const forward = MapPlanner.plan(map({ altitude: 30 }));
  const left = MapPlanner.plan(map({ altitude: 30, heading: "left" }));
  assert.ok(forward.turnSeconds.slice(1).every((s) => s > 4));
  assert.ok(left.turnSeconds.slice(1).every((s) => s === 0));
  assert.ok(left.durationSeconds < forward.durationSeconds - 4 * (forward.legs.length - 1));
});

test("MotionTimes.along sigue a straight y timeAt (PlannerTest.alongFollowsTheStraightTiming)", () => {
  for (const [length, speed] of [
    [17, 8],
    [100, 5],
    [3, 12],
    [0.5, 2],
  ]) {
    const moving = MotionTimes.straight(length, speed) - MotionTimes.settle(Math.min(12, Math.max(0.3, speed)));
    near(MotionTimes.along(moving, length, speed)[0], length, 1e-6);
    near(MotionTimes.along(moving + 1, length, speed)[1], 0, 1e-9);
    for (const d of [0.1, 0.4, 0.7, 0.95].map((k) => k * length)) {
      near(MotionTimes.along(MotionTimes.timeAt(d, length, speed), length, speed)[0], d, 1e-6);
    }
  }
  // 17 m entre líneas a 8 m/s: no llega a 8, arranca y frena enseguida.
  let peak = 0;
  for (let i = 0; i <= 100; i++) peak = Math.max(peak, MotionTimes.along(i * 0.1, 17, 8)[1]);
  near(peak, 5.1, 0.05);
  assert.equal(speedText(4.46), "4.5 m/s");
});

test("espaciado por distancia usa los metros indicados", () => {
  const plan = MapPlanner.plan(map({ spacing: "distance", sideDistance: 20, frontDistance: 15 }));
  near(plan.lineSpacing, 20, 0.001);
  near(plan.photoSpacing, 15, 0.001);
  assert.equal(plan.legs.length, 5);
});

test("el inicio elige la esquina más cercana", () => {
  const northEast = pr.toGeo({ x: 100, y: 100 });
  const plan = MapPlanner.plan(map({ altitude: 30, start: northEast }));
  assert.ok(Geo.distance(plan.path[0], northEast) < 15, `empieza a ${Geo.distance(plan.path[0], northEast)} m`);
});

test("en video no hay fotos y vuela a la velocidad máxima", () => {
  const plan = MapPlanner.plan(map({ altitude: 10, captureMode: "video", maxSpeed: 8 }));
  assert.equal(plan.photoCount, 0);
  near(plan.speed, 8, 0.001);
});

test("prioridad por tiempo alarga cada línea para tomar velocidad", () => {
  const distance = MapPlanner.plan(map({ altitude: 30 }));
  const time = MapPlanner.plan(map({ altitude: 30, capturePriority: "time" }));
  const runUp = Math.max(3, time.speed * 2);
  near(Geo.distance(time.legs[0].start, time.legs[0].end), Geo.distance(distance.legs[0].start, distance.legs[0].end) + 2 * runUp, 0.05);
});

test("AEB 3 guarda tres fotos por punto y frenar alarga el vuelo", () => {
  const single = MapPlanner.plan(map({ altitude: 30 }));
  const aeb = MapPlanner.plan(map({ altitude: 30, photoType: "aeb3" }));
  assert.equal(aeb.photoCount, single.photoCount * 3);
  const stopping = MapPlanner.plan(map({ altitude: 30, captureSpeed: 0 }));
  assert.ok(stopping.durationSeconds > single.durationSeconds + single.positions);
});

test("la órbita empieza en el rumbo indicado", () => {
  const plan = OrbitPlanner.plan({ ...newOrbitComponent(), center: origin, radius: 30, startBearing: 90 });
  const start = pr.toLocal(plan.start);
  near(start.x, 30, 0.01);
  near(start.y, 0, 0.01);
});

test("con punto de interés el gimbal apunta a él", () => {
  near(OrbitPlanner.gimbalPitch({ ...newOrbitComponent(), altitude: 30, radius: 30, poiAltitude: 0 }), -45, 0.01);
  near(OrbitPlanner.gimbalPitch({ ...newOrbitComponent(), gimbalPitch: -10 }), -10, 0.01);
});

test("órbitas del formato anterior: photoInterval null es sin fotos", () => {
  const old = { version: 1, id: "a", type: "orbit", name: "x", center: origin, photoInterval: null };
  const orbit = (json) => normalizePlan(json).components[0];
  assert.equal(orbit(old).captureMode, "none");
  const withPhotos = orbit({ ...old, photoInterval: 2 });
  assert.equal(withPhotos.captureMode, "photo");
  assert.equal(withPhotos.photoInterval, 2);
  assert.equal(orbit({ ...old, heading: "raro" }).heading, "center");
});

test("una misión v1 se vuelve un plan de un componente", () => {
  const old = { version: 1, id: "m1", type: "map", name: "Finca", updatedAt: 5, finishAction: "LAND", boundary: square, altitude: 40 };
  const plan = normalizePlan(old);
  assert.equal(plan.version, 2);
  assert.equal(plan.id, "m1");
  assert.equal(plan.name, "Finca");
  assert.equal(plan.updatedAt, 5);
  assert.equal(plan.finishAction, "LAND");
  assert.equal(plan.takeoff, null);
  assert.equal(plan.components.length, 1);
  const [map] = plan.components;
  assert.equal(map.id, "c1");
  assert.equal(map.type, "map");
  assert.equal(map.altitude, 40);
  assert.equal(map.enabled, true);
  assert.equal("finishAction" in map, false);
  // Una órbita v1 sin startBearing seguía empezando al sur.
  const orbit = normalizePlan({ version: 1, id: "o", type: "orbit", name: "o", center: origin }).components[0];
  assert.equal(orbit.startBearing, 180);
  assert.equal(normalizePlan({ version: 1, id: "o", type: "orbit", name: "o" }).finishAction, "HOVER");
});

test("un plan v2 se lee igual que se guarda y sin campos vacíos", () => {
  const plan = newPlan("Humacao", [{ ...newMapComponent(square), altitude: 10 }, newOrbitComponent(origin)]);
  const text = serializePlan(plan);
  assert.equal(text.includes("null"), false);
  assert.deepEqual(normalizePlan(JSON.parse(text)), plan);
});

test("los componentes se encadenan: la órbita empieza donde está más cerca del fin del mapa", () => {
  const center = pr.toGeo({ x: 50, y: 250 });
  const plan = newPlan("p", [{ ...newMapComponent(square), altitude: 30 }, { ...newOrbitComponent(center), radius: 40 }]);
  const result = PlanPlanner.plan(plan);
  const [map, orbit] = result.items;
  const mapEnd = map.result.path.at(-1);
  near(orbit.result.startBearing, Geo.bearing(center, mapEnd), 0.01);
  near(Geo.distance(orbit.result.start, mapEnd), Geo.distance(center, mapEnd) - 40, 0.5);
  // Despegue → mapa, mapa → órbita y regreso a casa.
  assert.deepEqual(result.transits.map((t) => t.kind), ["takeoff", "between", "home"]);
  assert.deepEqual(result.transits[1].from, mapEnd);
  assert.deepEqual(result.transits[1].to, orbit.result.start);
  const parts = map.result.durationSeconds + orbit.result.durationSeconds + result.transits.reduce((s, t) => s + t.durationSeconds, 0);
  // Más el despegue y el aterrizaje de DJI.
  near(result.durationSeconds, parts + result.takeoffSeconds + result.landingSeconds, 0.001);
});

test("el despegue automático va al sur del primer componente y el mapa empieza en la esquina más cercana", () => {
  const plan = newPlan("p", [{ ...newMapComponent(square), altitude: 30 }]);
  const auto = pr.toLocal(takeoffOf(plan));
  near(auto.x, 50, 0.01);
  near(auto.y, -20, 0.01);
  const start = pr.toLocal(PlanPlanner.plan(plan).items[0].result.path[0]);
  assert.ok(start.y < 1, `empieza en el lado sur (y = ${start.y})`);
  const orbitPlan = newPlan("o", [{ ...newOrbitComponent(origin), radius: 30 }]);
  near(pr.toLocal(takeoffOf(orbitPlan)).y, -50, 0.01);
  near(PlanPlanner.plan(orbitPlan).items[0].result.startBearing, 180, 0.01);
  plan.takeoff = pr.toGeo({ x: 120, y: 120 });
  const ne = PlanPlanner.plan(plan).items[0].result.path[0];
  assert.ok(Geo.distance(ne, pr.toGeo({ x: 100, y: 100 })) < 15, `empieza a ${Geo.distance(ne, pr.toGeo({ x: 100, y: 100 }))} m de la esquina`);
});

// La misión "Efrain" como se voló el 2026-11-03 (batería estándar), con el registro de vuelo del teléfono.
const EFRAIN =
  '{"version":2,"id":"422c3a11","name":"Efrain","finishAction":"GO_HOME","takeoff":[18.1831286,-65.8274395],"transitSpeed":8,' +
  '"components":[{"id":"c6hqlqq0e","type":"map","altitude":15,"boundary":[[18.1830885,-65.8273651],[18.1830802,-65.8272377],' +
  '[18.183121,-65.8272383],[18.1831248,-65.8274261]],"frontOverlap":70,"sideOverlap":74,"direction":91,"start":[18.1831118,-65.8274166],' +
  '"gimbalPitch":-90,"maxSpeed":8,"minPhotoInterval":5,"photoSize":"48mp","heading":"right","headingReference":"north"}]}';

test("el tiempo estimado se parece al vuelo real de la misión Efrain (2026-11-03)", () => {
  const result = PlanPlanner.plan(normalizePlan(JSON.parse(EFRAIN)));
  const [map] = result.items;
  // Lo que vuela el piloto automático (subir, ir al mapa y el mapa): 30.1 s en el registro.
  near(map.approach.durationSeconds + map.result.durationSeconds, 30.1, 30.1 * 0.06);
  // El regreso de DJI (soltar, girar, volver subiendo a 20.9 m): 15.0 s; el aterrizaje: 33.9 s.
  near(result.home.durationSeconds, 15.0, 1.5);
  near(result.landingSeconds, 33.9, 3.4);
  // Todo: 123.1 s, de los que 41 s estuvo quieto a 1.2 m antes de empezar la misión.
  near(result.durationSeconds, 123.1 - 41.1, 82 * 0.06);
  near(result.durationSeconds, 78.228427, 1e-5);
  assert.equal(result.photoCount, 4);
});

test("un componente apagado no se vuela", () => {
  const plan = newPlan("p", [{ ...newMapComponent(square), enabled: false }, newOrbitComponent(pr.toGeo({ x: 300, y: 0 }))]);
  const result = PlanPlanner.plan(plan);
  assert.equal(result.flown, 1);
  const dji = result.takeoffSeconds + result.landingSeconds;
  near(result.durationSeconds - dji - result.transits.reduce((s, t) => s + t.durationSeconds, 0), result.items[1].result.durationSeconds, 0.001);
  assert.equal(result.photoCount, result.items[1].result.photoCount);
});

test("mover un área desde el centro no la deforma", () => {
  const moved = Geo.translate(square, Geo.centroid(square), pr.toGeo({ x: 500, y: 800 }));
  near(Geo.area(moved), Geo.area(square), 1);
  near(Geo.distance(Geo.centroid(moved), pr.toGeo({ x: 500, y: 800 })), 0, 0.5);
});

test("la órbita empieza al sur y cierra el círculo", () => {
  const plan = OrbitPlanner.plan({ ...newOrbitComponent(), center: origin, radius: 30 });
  const start = pr.toLocal(plan.start);
  near(start.x, 0, 0.01);
  near(start.y, -30, 0.01);
  near(plan.lengthMeters, 2 * Math.PI * 30, 1);
  const end = pr.toLocal(plan.path.at(-1));
  near(end.x, start.x, 0.01);
  near(end.y, start.y, 0.01);
});

test("en sentido horario va primero al oeste", () => {
  const plan = OrbitPlanner.plan({ ...newOrbitComponent(), center: origin, radius: 30, clockwise: true });
  assert.ok(pr.toLocal(plan.path[1]).x < 0);
});

test("rumbos", () => {
  near(Geo.bearing(origin, pr.toGeo({ x: 0, y: 100 })), 0, 0.01);
  near(Geo.bearing(origin, pr.toGeo({ x: 100, y: 0 })), 90, 0.01);
});

test("un punto afuera de un lado se inserta en ese lado", () => {
  const east = pr.toGeo({ x: 130, y: 50 });
  const result = Geo.insertIntoPolygon(square, east);
  assert.equal(result.length, 5);
  assert.deepEqual(result[2], east);
  assert.deepEqual(result[1], square[1]);
  assert.deepEqual(result[3], square[2]);
});

test("dirección del lado más largo", () => {
  const wide = [{ x: 0, y: 0 }, { x: 300, y: 0 }, { x: 300, y: 50 }, { x: 0, y: 50 }].map(pr.toGeo);
  near(MapPlanner.longestEdgeDirection(wide), 90, 0.5);
  const tall = [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 200 }, { x: 0, y: 200 }].map(pr.toGeo);
  near(MapPlanner.longestEdgeDirection(tall), 0, 0.5);
});

test("KML: lee el polígono y quita el punto repetido", () => {
  const kml = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>Finca</name>
<Placemark><Polygon><outerBoundaryIs><LinearRing><coordinates>
  -65.8250,18.1810,0 -65.8240,18.1810,0 -65.8240,18.1820,0 -65.8250,18.1820,0 -65.8250,18.1810,0
</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark></Document></kml>`;
  const result = importKml(kml);
  assert.equal(result.name, "Finca");
  assert.equal(result.plan, null);
  assert.equal(result.components.length, 1);
  const [area] = result.components;
  assert.equal(area.type, "map");
  assert.equal(area.boundary.length, 4);
  assert.deepEqual(area.boundary[0], [18.181, -65.825]);
});

/** Lo mismo que KmlImportTest.kt: áreas, líneas y puntos de Google Earth. */
export const GOOGLE_EARTH_KML = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>Río &amp; finca</name>
<Folder><name>Cosas</name>
<Placemark><name>Finca</name><Polygon><outerBoundaryIs><LinearRing><coordinates>-65.8250,18.1810,0 -65.8240,18.1810,0 -65.8240,18.1825,0 -65.8250,18.1825,0 -65.8250,18.1810,0</coordinates></LinearRing></outerBoundaryIs>
<innerBoundaryIs><LinearRing><coordinates>-65.8248,18.1812 -65.8246,18.1812 -65.8246,18.1814 -65.8248,18.1812</coordinates></LinearRing></innerBoundaryIs></Polygon></Placemark>
<Placemark><name><![CDATA[Quebrada <norte>]]></name><LineString><tessellate>1</tessellate><coordinates>-65.8300,18.1900 -65.8290,18.1910 -65.8280,18.1915</coordinates></LineString></Placemark>
<Placemark><name>A</name><Point><altitudeMode>relativeToGround</altitudeMode><coordinates>-65.8200,18.1800,45</coordinates></Point></Placemark>
<Placemark><name>B</name><Point><altitudeMode>relativeToGround</altitudeMode><coordinates>-65.8190,18.1805,60</coordinates></Point></Placemark>
</Folder></Document></kml>`;

test("KML: cada polígono un mapa, cada línea un corredor y los puntos un recorrido", () => {
  const { name, components } = importKml(GOOGLE_EARTH_KML);
  assert.equal(name, "Río & finca");
  assert.deepEqual(components.map((c) => c.type), ["map", "corridor", "waypoints"]);
  const [area, river, route] = components;
  assert.equal(area.name, "Finca");
  // Solo el borde de afuera.
  assert.equal(area.boundary.length, 4);
  assert.equal(area.direction, 0);
  assert.equal(river.name, "Quebrada <norte>");
  assert.deepEqual(river.path, [[18.19, -65.83], [18.191, -65.829], [18.1915, -65.828]]);
  // Alturas sobre el suelo: siguen el terreno.
  assert.deepEqual(route.points.map((p) => p.altitude), [45, 60]);
  assert.equal(route.terrainFollow, true);
  // Un solo punto es el centro de una órbita.
  const single = importKml("<kml><Placemark><name>Faro</name><Point><coordinates>-65.8,18.1</coordinates></Point></Placemark></kml>");
  assert.equal(single.components[0].type, "orbit");
  assert.deepEqual(single.components[0].center, [18.1, -65.8]);
  assert.equal(single.components[0].name, "Faro");
  assert.deepEqual(importKml("<kml><Document><name>Nada</name></Document></kml>").components, []);
});

/** Un template.kml de una misión de waypoints de DJI (WPML), como lo guarda DJI Fly. */
export const DJI_WPML = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2" xmlns:wpml="http://www.dji.com/wpmz/1.0.2"><Document>
<wpml:missionConfig><wpml:flyToWaylineMode>safely</wpml:flyToWaylineMode><wpml:globalTransitionalSpeed>6</wpml:globalTransitionalSpeed></wpml:missionConfig>
<Folder><wpml:templateType>waypoint</wpml:templateType>
<wpml:waylineCoordinateSysParam><wpml:coordinateMode>WGS84</wpml:coordinateMode><wpml:heightMode>relativeToStartPoint</wpml:heightMode></wpml:waylineCoordinateSysParam>
<wpml:autoFlightSpeed>4.5</wpml:autoFlightSpeed><wpml:globalHeight>50</wpml:globalHeight>
<Placemark><Point><coordinates>-65.8200,18.1800</coordinates></Point><wpml:index>1</wpml:index><wpml:useGlobalHeight>0</wpml:useGlobalHeight><wpml:height>70</wpml:height></Placemark>
<Placemark><Point><coordinates>-65.8210,18.1790</coordinates></Point><wpml:index>0</wpml:index><wpml:useGlobalHeight>1</wpml:useGlobalHeight><wpml:height>35</wpml:height></Placemark>
<Placemark><Point><coordinates>-65.8190,18.1810</coordinates></Point><wpml:index>2</wpml:index><wpml:useGlobalHeight>0</wpml:useGlobalHeight><wpml:ellipsoidHeight>80</wpml:ellipsoidHeight><wpml:height>40</wpml:height></Placemark>
</Folder></Document></kml>`;

test("KML: waypoints de DJI con su orden, su altura y su velocidad", () => {
  const { components } = importKml(DJI_WPML);
  assert.equal(components.length, 1);
  const [route] = components;
  assert.equal(route.type, "waypoints");
  assert.deepEqual(route.points.map((p) => p.position), [[18.179, -65.821], [18.18, -65.82], [18.181, -65.819]]);
  assert.deepEqual(route.points.map((p) => p.altitude), [50, 70, 40]);
  assert.equal(route.speed, 4.5);
  assert.equal(route.terrainFollow, false);
  assert.equal(importKml(DJI_WPML.replace("relativeToStartPoint", "aboveGroundLevel")).components[0].terrainFollow, true);
});

test("KML: lo que exporta esta app se vuelve a importar igual", () => {
  const plan = newPlan("Río & <finca> ]]>", [
    map({ name: "Finca" }),
    { ...newCorridorComponent([origin, geo(0, 200), geo(100, 260)]), terrainFollow: true },
    newOrbitComponent(geo(300, 300)),
    newWaypointsComponent([newWaypoint(geo(-50, 0), 30), newWaypoint(geo(-80, 40), 45)]),
    newPhotoComponent(geo(0, -80)),
  ]);
  const kml = exportKml(plan);
  const back = importKml(kml);
  assert.equal(back.name, plan.name);
  assert.deepEqual(back.plan, normalizePlan(JSON.parse(serializePlan(plan))));
  // Para Google Earth: la ruta de cada componente, sus tránsitos, las áreas y los puntos.
  assert.equal((kml.match(/<styleUrl>#route<\/styleUrl>/g) ?? []).length, 5);
  assert.equal((kml.match(/<styleUrl>#transit<\/styleUrl>/g) ?? []).length, 6);
  assert.equal((kml.match(/<Polygon>/g) ?? []).length, 2);
  assert.ok(kml.includes("<altitudeMode>relativeToGround</altitudeMode>"));
  assert.ok(kml.includes("<name>Despegue</name>"));
  // Con el suelo, las alturas van sobre el nivel del mar: el corredor sigue la loma.
  const withGround = exportKml(plan, TerrainFollow.reference(hill, hill.elevation(origin)));
  assert.ok(withGround.includes("<altitudeMode>absolute</altitudeMode>"));
  const river = withGround.match(/<name>Corredor 2<\/name>[\s\S]*?<coordinates>([^<]*)<\/coordinates>/)[1].trim().split(" ");
  assert.ok(river.length > 40);
  const heights = river.map((c) => Number(c.split(",")[2]));
  // 30 m sobre un suelo que va de unos 101 m (lejos de la loma) a 140 m (en la cima).
  assert.ok(Math.min(...heights) > 130 && Math.min(...heights) < 134, `${Math.min(...heights)}`);
  assert.ok(Math.max(...heights) > 165 && Math.max(...heights) < 171, `${Math.max(...heights)}`);
});

test("un duplicado va al lado del original, no encima", () => {
  // El cuadrado mide 100 m de ancho: la copia queda 110 m al este, sin tocarlo.
  const map = { ...newMapComponent(square), start: square[2] };
  const copy = copyComponent(map);
  assert.notEqual(copy.id, map.id);
  assert.ok(Math.abs(Geo.area(copy.boundary) - Geo.area(square)) < 1);
  const shift = pr.toLocal(Geo.centroid(copy.boundary)).x - pr.toLocal(Geo.centroid(square)).x;
  assert.ok(Math.abs(shift - 110) < 0.5, `movido ${shift} m`);
  assert.ok(Math.abs(Geo.distance(square[2], copy.start) - 110) < 0.5);
  assert.deepEqual(map.boundary, square);

  const orbit = { ...newOrbitComponent(origin), radius: 30 };
  assert.ok(Math.abs(Geo.distance(origin, copyComponent(orbit).center) - 70) < 0.5);
  assert.equal(copyComponent(newOrbitComponent()).center, null);
});

test("encuadrar el plan incluye la H automática", () => {
  const plan = newPlan("Plan", [newMapComponent(square)]);
  const points = planPoints(plan);
  assert.equal(points.length, square.length + 1);
  assert.deepEqual(points.at(-1), takeoffOf(plan));
  assert.deepEqual(componentPoints(plan.components[0]), square);
});

// ---- Waypoints, foto y panorámica (PointComponentsTest.kt) ----

/** Una misión con los tres tipos nuevos y uno de una versión futura, la misma que se probó en Kotlin. */
const pointsFixture = {
  version: 2,
  id: "p1",
  name: "Paridad",
  finishAction: "GO_HOME",
  transitSpeed: 8,
  takeoff: [18.1795, -65.8205],
  components: [
    {
      id: "a",
      type: "waypoints",
      altitude: 30,
      speed: 4,
      gimbalPitch: -20,
      captureMode: "photo",
      photoInterval: 4,
      photoSize: "12mp",
      points: [
        { position: [18.18, -65.82], altitude: 15, action: "none", hoverSeconds: 3 },
        { position: [18.1804, -65.8196], altitude: 25, heading: 90, gimbalPitch: -45, action: "photo", hoverSeconds: 3 },
        { position: [18.1801, -65.8191], altitude: 10, action: "hover", hoverSeconds: 6 },
      ],
    },
    { id: "b", type: "photo", altitude: 20, position: [18.1808, -65.8188], heading: 180, gimbalPitch: -60, photoType: "aeb3" },
    { id: "c", type: "pano", altitude: 45, position: [18.1812, -65.8193], panoType: "wide", heading: 30, gimbalPitch: -20 },
    { id: "d", type: "tower", name: "Futuro", altitude: 35, width: 40 },
  ],
};

test("waypoints, foto y panorámica dan el mismo tiempo y las mismas fotos que en el teléfono", () => {
  const plan = normalizePlan(structuredClone(pointsFixture));
  const result = PlanPlanner.plan(plan);
  // Los números que da PlanPlanner.kt con esta misma misión.
  // La foto y la panorámica en 48 MP: 5 s por foto, lo que necesita la cámara.
  near(result.durationSeconds, 270.2389, 0.01);
  near(result.lengthMeters, 581.2151, 0.01);
  assert.equal(result.photoCount, 23);
  assert.equal(result.flown, 3);
  const [waypoints, photo, pano, future] = result.items;
  near(waypoints.result.durationSeconds, 60.2735, 0.001);
  assert.equal(waypoints.result.photoCount, 11);
  near(waypoints.approach.durationSeconds, 20.6945, 0.001);
  assert.equal(photo.result.photoCount, 3);
  near(pano.result.durationSeconds, 45, 0.001);
  assert.equal(future.result, null);
});

test("waypoints: empieza a la altura del primer punto y termina a la del último", () => {
  const plan = normalizePlan(structuredClone(pointsFixture));
  const waypoints = plan.components[0];
  assert.equal(startAltitude(waypoints), 15);
  assert.equal(endAltitude(waypoints), 10);
  // Sin rumbo propio mira hacia donde llega volando; el primero, hacia el segundo.
  near(waypointHeading(waypoints, 0), 43.534, 0.01);
  assert.equal(waypointHeading(waypoints, 1), 90);
  near(waypointHeading(waypoints, 2), 122.273, 0.01);
  assert.equal(waypointHeading(waypoints, 0, 200), 200);
});

test("waypoints de lado: mira a 90° de hacia donde vuela, con los mismos números que en el teléfono", () => {
  const plan = normalizePlan(structuredClone(pointsFixture));
  const left = { ...plan.components[0], heading: "left" };
  near(waypointHeading(left, 0), 313.534, 0.01);
  // De lado no importa de dónde viene: se acomoda antes de empezar.
  near(waypointHeading(left, 0, 200), 313.534, 0.01);
  assert.equal(waypointHeading(left, 1), 90);
  near(waypointHeading(left, 2), 32.273, 0.01);
  near(PointsPlanner.waypoints(left).durationSeconds, 60.8391, 0.001);
  assert.match(componentSummary(left), /de lado/);
  // Se guarda y se lee; lo que no se conoce vuela hacia adelante.
  assert.equal(normalizePlan(JSON.parse(serializePlan({ ...plan, components: [left] }))).components[0].heading, "left");
  assert.equal(normalizePlan({ ...structuredClone(pointsFixture), components: [{ ...pointsFixture.components[0], heading: "custom" }] }).components[0].heading, "forward");
  assert.equal(plan.components[0].heading, "forward");
});

test("waypoints de lado: van a Dronelink y vuelven de lado", () => {
  for (const heading of ["forward", "left", "right"]) {
    const route = { ...newWaypointsComponent([newWaypoint(origin, 20), newWaypoint(pr.toGeo({ x: 40, y: 0 }), 20)]), heading };
    const plan = { ...newPlan("Lado", [route]), takeoff: origin };
    const back = importDronelink(exportDronelink(plan, origin).text).plan.components[0];
    assert.equal(back.heading, heading);
    assert.deepEqual(back.points.map((p) => p.heading), [null, null]);
  }
});

test("panorámicas: las mismas fotos que en Panorama.kt", () => {
  assert.equal(PanoPlan.shots("sphere", 30, -10).length, 23);
  assert.equal(PanoPlan.shots("180", 0, 0).length, 15);
  const wide = PanoPlan.shots("wide", 90, -30);
  assert.deepEqual([...new Set(wide.map((s) => s.pitch))], [-5, -30, -55]);
  assert.deepEqual([...new Set(wide.map((s) => s.heading))].sort((a, b) => a - b), [50, 90, 130]);
  assert.deepEqual(PanoPlan.shots("vertical", 90, 0).map((s) => s.pitch), [0, -35, -70]);
  // Las filas van y vienen: nunca da la vuelta entera entre dos fotos.
  for (const type of ["sphere", "180", "wide", "vertical"]) {
    const shots = PanoPlan.shots(type, 0, -20);
    for (let i = 1; i < shots.length; i++) {
      const turn = Math.abs(((shots[i].heading - shots[i - 1].heading + 540) % 360) - 180);
      assert.ok(turn <= 90, `${type} gira ${turn}°`);
    }
  }
});

test("los componentes nuevos se guardan y se leen igual, sin campos vacíos", () => {
  const waypoints = newWaypointsComponent([newWaypoint(origin, 20), { ...newWaypoint(pr.toGeo({ x: 30, y: 0 }), 25), heading: 90, action: "photo" }]);
  const plan = newPlan("Puntos", [waypoints, newPhotoComponent(pr.toGeo({ x: 5, y: 5 })), { ...newPanoComponent(origin), panoType: "vertical" }]);
  const text = serializePlan(plan);
  assert.ok(!text.includes("null"));
  assert.deepEqual(normalizePlan(JSON.parse(text)), plan);
});

/** El mismo de MissionJsonTest.kt: todo lo que puede venir mal en un archivo tocado a mano o dañado. */
const ODD = `{"version":2,"id":"raro","name":"Rara","updatedAt":1e300,"takeoff":[500,-66],"transitSpeed":1e300,"components":[[],null,
{"id":"m","type":"map","boundary":[[18.4,-66.05],null,[18.4],[18.41,-66.05,30],[18.41,"x"],["18.41","-66.04"],[95,-66],[18.4,1e300]],"start":[null,1],"altitude":"50","frontOverlap":null,"sideOverlap":{},"maxSpeed":0,"minPhotoInterval":-3,"frontDistance":1e300,"direction":"norte"},
{"id":"o","type":"orbit","center":[18.4],"radius":0,"speed":"abc","rotations":-1,"finalRadius":0,"finalAltitude":1e300,"altitude":null,"captureMode":"photo","photoInterval":-1},
{"id":"f","type":"photo","position":["a",1],"heading":1e9,"altitude":[]},
{"id":"w","type":"waypoints","points":[{"position":[18.4,-66.05,12],"altitude":1e300,"speed":-1,"hoverSeconds":"7"},{"position":null}],"poi":[1e300,1]},
{"id":"c","type":"commands","position":[18.4,-400],"commands":[{"type":"wait","value":1e300},null,{"type":"altitude","value":"25"}]}]}`;

test("un archivo con números y puntos dañados se lee, y lo que está mal toma el valor de siempre", () => {
  const plan = normalizePlan(JSON.parse(ODD));
  assert.ok(Math.abs(plan.updatedAt - Date.now()) < 60_000);
  assert.equal(normalizePlan({ ...JSON.parse(ODD), updatedAt: "1782000000000" }).updatedAt, 1782000000000);
  assert.ok(normalizePlan({ ...JSON.parse(ODD), updatedAt: null }).updatedAt > 1782000000000);
  assert.deepEqual([plan.takeoff, plan.transitSpeed], [null, 8]);
  const [map, orbit, photo, route, commands] = plan.components;
  assert.equal(plan.components.length, 5);
  assert.deepEqual(map.boundary, [[18.4, -66.05], [18.41, -66.05], [18.41, -66.04]]);
  assert.deepEqual([map.start, map.altitude, map.frontOverlap, map.sideOverlap, map.maxSpeed, map.minPhotoInterval, map.frontDistance, map.direction], [null, 50, 75, 70, 8, 5, 10, 0]);
  assert.deepEqual([orbit.center, orbit.radius, orbit.speed, orbit.rotations, orbit.finalRadius, orbit.finalAltitude, orbit.altitude, orbit.photoInterval], [null, 30, 4, 1, null, null, 20, 5]);
  assert.deepEqual([photo.position, photo.heading, photo.altitude], [null, 0, 30]);
  assert.equal(route.points.length, 1);
  assert.deepEqual([route.points[0].position, route.points[0].altitude, route.points[0].speed, route.points[0].hoverSeconds, route.poi], [[18.4, -66.05], 30, null, 7, null]);
  assert.deepEqual([commands.position, commands.commands], [[18.4, -400], [{ type: "wait", value: 5 }, { type: "altitude", value: 25 }]]);
  // Y con eso se puede calcular todo.
  assert.ok(PlanPlanner.plan(plan).photoCount > 0);
  assert.equal(serializePlan(normalizePlan(JSON.parse(serializePlan(plan)))), serializePlan(plan));
});

test("lo que un punto trae de una versión más nueva se queda", () => {
  const point = { position: [18.4, -66.05], altitude: 30, action: "none", hoverSeconds: 3, futuro: { a: 1 } };
  const blanco = { name: "A", position: [18.4, -66.05], elevation: 12.5, check: false, foto: "x" };
  const json = { version: 2, id: "p", name: "p", components: [{ id: "w", type: "waypoints", points: [point] }, { id: "g", type: "gcp", points: [blanco] }] };
  const [route, gcp] = JSON.parse(serializePlan(normalizePlan(json))).components;
  assert.deepEqual([route.points[0].futuro, gcp.points[0].foto], [{ a: 1 }, "x"]);
});

test("un componente de una versión más nueva se guarda tal cual y no se vuela", () => {
  const plan = normalizePlan(structuredClone(pointsFixture));
  const future = plan.components[3];
  assert.equal(isKnown(future), false);
  assert.equal(componentName(future), "Futuro");
  assert.equal(componentName({ ...future, name: undefined }), "Componente nuevo (tower)");
  future.name = "Río";
  future.enabled = false;
  const saved = JSON.parse(serializePlan(plan)).components[3];
  assert.deepEqual(saved, { id: "d", type: "tower", name: "Río", altitude: 35, width: 40, enabled: false });
});

test("waypoints, foto y panorámica: duplicar, despegue automático y encuadre", () => {
  const waypoints = newWaypointsComponent([newWaypoint(origin, 20), newWaypoint(pr.toGeo({ x: 40, y: 0 }), 20)]);
  const copy = copyComponent(waypoints);
  // El recorrido mide 40 m de ancho: la copia queda 50 m al este.
  near(pr.toLocal(copy.points[0].position).x, 50, 0.5);
  near(pr.toLocal(copy.points[1].position).x, 90, 0.5);
  const photo = newPhotoComponent(origin);
  near(Geo.distance(origin, copyComponent(photo).position), 10, 0.5);
  // El despegue automático va 40 m al sur del primer punto.
  near(pr.toLocal(takeoffOf(newPlan("x", [waypoints]))).y, -40, 0.5);
  assert.deepEqual(componentPoints(photo), [origin]);
  assert.equal(componentPoints(newPanoComponent()).length, 0);
});

// ---- Corredor ----

const corridorFixture = {
  id: "corridor-test",
  name: "Río",
  finishAction: "GO_HOME",
  takeoff: [18.1835, -65.817],
  components: [
    {
      id: "r",
      type: "corridor",
      altitude: 35,
      path: [
        [18.18, -65.82],
        [18.1818, -65.82],
        [18.1818, -65.8186],
        [18.183, -65.8175],
      ],
      width: 60,
      minPhotoInterval: 2,
      photoSize: "12mp",
      captureSpeed: 1,
      photoType: "aeb3",
    },
  ],
};

test("corredor: las mismas pasadas, tiempo y fotos que en el teléfono", () => {
  const plan = normalizePlan(structuredClone(corridorFixture));
  const result = PlanPlanner.plan(plan);
  const corridor = result.items[0].result;
  // Los números que da PlanPlanner.kt con esta misma misión.
  assert.equal(corridor.passes.length, 4);
  assert.deepEqual(corridor.passes.map((p) => p.length), [4, 4, 4, 4]);
  near(corridor.lineSpacing, 15.078125, 1e-6);
  near(corridor.photoSpacing, 9.427083, 1e-6);
  near(corridor.speed, 4.713542, 1e-6);
  assert.equal(corridor.positions, 225);
  assert.equal(corridor.photoCount, 675);
  near(corridor.lengthMeters, 2145.1589, 0.01);
  near(corridor.durationSeconds, 952.9225, 0.01);
  near(corridor.centerMeters, 524.9938, 0.01);
  // Empieza en el extremo más cerca del despegue.
  near(corridor.path[0][0], 18.1828666, 1e-6);
  near(corridor.path[0][1], -65.8173387, 1e-6);
  near(result.durationSeconds, 1049.0162, 0.01);
  near(result.lengthMeters, 2305.042, 0.01);
  // Un tiempo por tramo: 3 rectas por pasada y 3 cambios de pasada.
  assert.equal(corridor.segmentSeconds.length, 15);
  near(corridor.segmentSeconds.reduce((a, b) => a + b, 0), corridor.durationSeconds, 1e-9);
  assert.equal(CorridorPlanner.outline(plan.components[0]).length, 8);
  // Con ancho 0 y video, una sola pasada por la línea.
  const line = CorridorPlanner.plan({ ...plan.components[0], width: 0, captureMode: "video" });
  assert.equal(line.passes.length, 1);
  near(line.durationSeconds, 86.2369, 0.01);
  assert.equal(line.photoCount, 0);
  assert.deepEqual(CorridorPlanner.outline({ ...plan.components[0], width: 0 }), []);
});

test("corredor: las esquinas guardan la distancia y por dentro no hacen rizos", () => {
  const close = (points, expected) =>
    expected.forEach((e, i) => assert.ok(Math.hypot(points[i].x - e.x, points[i].y - e.y) < 1e-6, JSON.stringify(points)));
  const line = [{ x: 0, y: 0 }, { x: 0, y: 100 }, { x: 100, y: 100 }];
  close(CorridorPlanner.offset(line, 10), [{ x: 10, y: 0 }, { x: 10, y: 90 }, { x: 100, y: 90 }]);
  close(CorridorPlanner.offset(line, -10), [{ x: -10, y: 0 }, { x: -10, y: 110 }, { x: 100, y: 110 }]);
  // Una vuelta de 150°: por fuera se corta la punta.
  assert.equal(CorridorPlanner.offset([{ x: 0, y: 0 }, { x: 0, y: 100 }, { x: 50, y: 13.4 }], -10).length, 4);
  // Dos giros de 60° con un tramo de 4 m: por dentro ese tramo se quita.
  const p1 = { x: 0, y: 100 };
  const p2 = { x: 4 * Math.sin(Math.PI / 3), y: 100 + 4 * Math.cos(Math.PI / 3) };
  const p3 = { x: p2.x + 100 * Math.sin((2 * Math.PI) / 3), y: p2.y + 100 * Math.cos((2 * Math.PI) / 3) };
  assert.equal(CorridorPlanner.offset([{ x: 0, y: 0 }, p1, p2, p3], 20).length, 3);
});

test("corredor: se guarda y se lee igual, y lo que falta toma el valor por defecto", () => {
  const corridor = { ...newCorridorComponent([origin, pr.toGeo({ x: 0, y: 200 })]), width: 65, captureSpeed: 0, photoType: "aeb3" };
  const plan = newPlan("Río", [corridor]);
  const text = serializePlan(plan);
  assert.ok(!text.includes("null"));
  assert.deepEqual(normalizePlan(JSON.parse(text)), plan);
  const bare = normalizePlan({ id: "x", components: [{ id: "c", type: "corridor", path: [origin, [18.2, -65.8], "malo"] }] }).components[0];
  assert.equal(bare.width, 40);
  assert.equal(bare.captureMode, "photo");
  assert.equal(bare.path.length, 2);
  assert.equal(bare.captureSpeed, null);
});

test("corredor: duplicar, despegue automático y encuadre", () => {
  const corridor = newCorridorComponent([origin, pr.toGeo({ x: 0, y: 200 }), pr.toGeo({ x: 100, y: 200 })]);
  // Mide 100 m de este a oeste y 40 m de ancho: la copia queda 150 m al este.
  near(pr.toLocal(copyComponent(corridor).path[0]).x, 150, 0.5);
  // El despegue automático va 20 m al sur de la franja, que empieza en el origen.
  near(pr.toLocal(takeoffOf(newPlan("x", [corridor]))).y, -20, 0.5);
  assert.equal(componentPoints(corridor).length, 6);
  assert.deepEqual(componentPoints(newCorridorComponent([origin])), [origin]);
  assert.equal(componentName(corridor), "Corredor");
});

// ---- Fachada e inspección ----

/** La misma misión que FacadeTest.kt: un lado visto desde el otro, una redonda y una con esquinas. */
const facadeFixture = {
  "version": 2,
  "id": "facade-test",
  "name": "Edificio",
  "finishAction": "GO_HOME",
  "takeoff": [
    18.1798,
    -65.8195
  ],
  "components": [
    {
      "id": "a",
      "type": "facade",
      "face": "line",
      "boundary": [
        [
          18.18,
          -65.82
        ],
        [
          18.1803,
          -65.8197
        ],
        [
          18.1803,
          -65.8193
        ]
      ],
      "side": "left",
      "distance": 12,
      "altitude": 8,
      "finalAltitude": 26,
      "horizontalOverlap": 60,
      "verticalOverlap": 55,
      "gimbalPitch": -10,
      "speed": 2.5,
      "photoType": "aeb3"
    },
    {
      "id": "b",
      "type": "facade",
      "face": "circle",
      "boundary": [
        [
          18.181,
          -65.8185
        ],
        [
          18.181,
          -65.81835
        ]
      ],
      "distance": 6,
      "altitude": 15,
      "finalAltitude": 15,
      "pattern": "horizontal",
      "spacing": "distance",
      "horizontalDistance": 4,
      "verticalDistance": 3
    },
    {
      "id": "c",
      "type": "facade",
      "face": "polygon",
      "boundary": [
        [
          18.1815,
          -65.8195
        ],
        [
          18.1815,
          -65.8188
        ],
        [
          18.1822,
          -65.819
        ],
        [
          18.1818,
          -65.8192
        ],
        [
          18.1824,
          -65.8196
        ]
      ],
      "distance": 8,
      "altitude": 10,
      "finalAltitude": 30,
      "pattern": "horizontal",
      "captureMode": "video",
      "photoSize": "12mp"
    }
  ]
};

test("fachada: las mismas paradas, tiempo y fotos que en el teléfono", () => {
  const plan = normalizePlan(structuredClone(facadeFixture));
  const result = PlanPlanner.plan(plan);
  // Los números que da PlanPlanner.kt con esta misma misión.
  near(result.durationSeconds, 2518.119658, 1e-5);
  near(result.lengthMeters, 3484.38737, 1e-5);
  assert.equal(result.photoCount, 265);
  const [a, b, c] = result.items.map((item) => item.result);
  assert.deepEqual([a.columns, a.rows, a.stations.length, a.photoCount], [16, 5, 80, 240]);
  near(a.lengthMeters, 403.229577, 1e-5);
  near(a.durationSeconds, 429.471463, 1e-5);
  near(a.horizontalSpacing, 6.892857, 1e-6);
  near(a.verticalSpacing, 5.817857, 1e-6);
  near(a.standoff, 11.817693, 1e-6);
  // Despega del otro lado de la pared: entra por el extremo oeste.
  near(a.entry[0], 18.17992304, 1e-8);
  near(a.entry[1], -65.82007696, 1e-8);
  assert.deepEqual(a.path[0], a.entry);
  near(a.stations[0].heading, 133.533606, 1e-5);
  assert.deepEqual([b.columns, b.rows, b.photoCount], [25, 1, 25]);
  near(b.durationSeconds, 144.100251, 1e-5);
  near(b.path[0][0], 18.18087908, 1e-8);
  near(b.path[0][1], -65.8186629, 1e-8);
  assert.deepEqual([c.columns, c.rows, c.stations.length, c.photoCount], [76, 6, 456, 0]);
  near(c.lengthMeters, 2538.952266, 1e-5);
  near(c.durationSeconds, 1812.422574, 1e-5);
  near(c.faceMeters, 383.880983, 1e-5);
  near(c.stations[0].heading, 307.406542, 1e-5);
  near(result.items[2].approach.durationSeconds, 16.34891, 1e-5);
});

test("fachada: columnas a la distancia, mirando a la pared, y filas parejas", () => {
  const wall = {
    ...newFacadeComponent("line", [geo(-20, 0), geo(20, 0)]),
    spacing: "distance",
    horizontalDistance: 5,
    verticalDistance: 5,
  };
  const plan = FacadePlanner.plan(wall, geo(-30, 5));
  assert.deepEqual([plan.columns, plan.rows, plan.stations.length], [9, 5, 45]);
  assert.equal(plan.entry, null);
  for (const s of plan.stations) {
    near(pr.toLocal(s.position).y, 10, 0.05);
    near(s.heading, 180, 0.01);
  }
  assert.deepEqual(plan.stations.slice(0, 6).map((s) => s.altitude), [10, 15, 20, 25, 30, 30]);
  near(plan.lengthMeters, 220, 0.05);
  // Llega del oeste y gira hacia la pared; luego una foto cada 5 s (48 MP), salvo al cambiar de
  // columna, donde ir 5 m de lado tarda más que eso (subir 5 m en la columna, no).
  const turn = MotionTimes.turn(((180 - Geo.bearing(geo(-30, 5), plan.stations[0].position) + 540) % 360) - 180);
  const side = FacadePlanner.PHOTO_SAVE + MotionTimes.straight(5, 3) + FacadePlanner.PHOTO_WAIT;
  near(plan.durationSeconds, turn + FacadePlanner.FIRST_PHOTO_WAIT + 36 * 5 + 8 * Math.max(5, side) + FacadePlanner.PHOTO_SAVE, 0.05);
  near(plan.durationSeconds, [...plan.moveSeconds, ...plan.stopSeconds].reduce((a, b) => a + b, 0), 1e-9);
  // Del otro lado: le da la vuelta por el extremo.
  const around = FacadePlanner.plan(wall, geo(-5, -40));
  near(pr.toLocal(around.entry).x, -30, 0.05);
  assert.deepEqual(FacadePlanner.levels({ ...wall, altitude: 30, finalAltitude: 10 }, 6), [30, 25, 20, 15, 10]);
  // Una pared de 20 km (marcada con el mapa muy alejado) no cabe en un vuelo.
  assert.equal(FacadePlanner.plan({ ...wall, boundary: [geo(0, 0), geo(20000, 0)] }), null);
  assert.equal(endAltitude(wall), 30);
});

test("fachada: se guarda y se lee igual, y lo que falta toma el valor por defecto", () => {
  const tower = { ...newFacadeComponent("circle", [origin, geo(8, 0)]), distance: 12.5, finalAltitude: 5, pattern: "horizontal", photoType: "aeb3" };
  const plan = newPlan("Torre", [tower]);
  const text = serializePlan(plan);
  assert.ok(!text.includes("null"));
  assert.deepEqual(normalizePlan(JSON.parse(text)), plan);
  const bare = normalizePlan({ id: "x", components: [{ id: "c", type: "facade", altitude: 18, boundary: [origin, [18.2, -65.8], "malo"], pattern: "grid" }] }).components[0];
  assert.equal(bare.face, "line");
  assert.equal(bare.finalAltitude, 18);
  assert.equal(bare.distance, 10);
  assert.equal(bare.pattern, "vertical");
  assert.equal(bare.boundary.length, 2);
  assert.equal(componentName(bare), "Fachada");
  assert.equal(componentName({ ...bare, face: "polygon" }), "Inspección");
});

test("fachada: duplicar, despegue automático y encuadre", () => {
  const wall = newFacadeComponent("line", [geo(0, 0), geo(40, 0)]);
  // Mide 40 m: la copia queda 40 + 2 × 10 + 10 m al este.
  near(pr.toLocal(copyComponent(wall).boundary[0]).x, 70, 0.5);
  // El despegue automático va 20 m al sur de por donde vuela.
  near(pr.toLocal(takeoffOf(newPlan("x", [wall]))).y, -30, 0.5);
  const tank = newFacadeComponent("circle", [origin, geo(10, 0)]);
  assert.equal(componentPoints(tank).length, 48);
  near(pr.toLocal(takeoffOf(newPlan("x", [tank]))).y, -40, 0.5);
});

test("fachada: la vista previa sube y baja en cada columna y dura lo estimado", () => {
  const plan = normalizePlan(structuredClone(facadeFixture));
  const result = PlanPlanner.plan(plan);
  const timeline = FlightPreview.timeline(plan);
  near(timeline.duration, result.durationSeconds, 1e-6);
  const wall = timeline.segments.filter((s) => s.label === "1. Fachada");
  const altitudes = wall.map((s) => s.to.altitude);
  assert.equal(Math.min(...altitudes), 8);
  assert.equal(Math.max(...altitudes), 26);
  // En cada foto mira a la cara.
  const shot = wall.find((s) => s.kind === "shot");
  near(FlightPreview.at(timeline, (shot.t0 + shot.t1) / 2).heading, result.items[0].result.stations[0].heading, 1e-6);
  const end = FlightPreview.at(timeline, timeline.duration);
  assert.equal(end.photos, result.photoCount);
  // Al exportar, la ruta lleva las alturas de las paradas y la pared va dibujada.
  const kml = exportKml(plan);
  assert.ok(kml.includes("1 · pared"));
  assert.ok(kml.includes("Inspección 3 · estructura"));
});

// ---- Comandos y zonas restringidas: los mismos números que ZonesTest.kt ----

/** La misión de ZonesTest.kt: cuatro zonas (con esquinas, redonda hasta 40 m, apagada y desde 70 m), una foto, comandos y waypoints. */
const zonesFixture = {
  "version": 2, "id": "zonas", "name": "Zonas", "finishAction": "GO_HOME", "transitSpeed": 8,
  "takeoff": [18.1798, -65.8195],
  "components": [
    {"id": "z1", "type": "zone", "shape": "polygon",
     "boundary": [[18.1803, -65.8199], [18.1803, -65.8189], [18.1806, -65.8189], [18.1806, -65.8193], [18.1810, -65.8193], [18.1810, -65.8199]]},
    {"id": "p1", "type": "photo", "position": [18.1815, -65.8195], "altitude": 30, "heading": 0, "gimbalPitch": -30},
    {"id": "z2", "type": "zone", "shape": "circle", "boundary": [[18.1815, -65.8183], [18.1815, -65.81815]], "maxAltitude": 40},
    {"id": "c1", "type": "commands", "position": [18.1816, -65.8172], "altitude": 35, "gimbalPitch": -20,
     "commands": [{"type": "wait", "value": 4}, {"type": "photo"}, {"type": "altitude", "value": 60}, {"type": "heading", "value": 200},
                  {"type": "photo"}, {"type": "videoStart"}, {"type": "wait", "value": 3.5}, {"type": "videoStop"}]},
    {"id": "z3", "type": "zone", "shape": "polygon", "enabled": false,
     "boundary": [[18.1799, -65.8180], [18.1799, -65.8170], [18.1801, -65.8170]]},
    {"id": "z4", "type": "zone", "shape": "polygon", "minAltitude": 70,
     "boundary": [[18.1803, -65.8186], [18.1803, -65.8180], [18.1808, -65.8180], [18.1808, -65.8186]]},
    {"id": "w1", "type": "waypoints", "altitude": 30, "speed": 5,
     "points": [{"position": [18.1822, -65.8184], "altitude": 30}, {"position": [18.1812, -65.8181], "altitude": 30}]}
  ]
};

const at = (x, y) => pr.toGeo({ x, y });
/** Un cuadro de 60 × 40 m entre el despegue (0, 0) y el norte. */
const block = (maxAltitude = null, minAltitude = null) => ({
  ...newZoneComponent("polygon", [at(-30, 30), at(30, 30), at(30, 70), at(-30, 70)]),
  maxAltitude,
  minAltitude,
});
const photoAt = (x, y, altitude = 30) => ({ ...newPhotoComponent(at(x, y)), altitude });

test("zonas: los mismos tránsitos, desvíos y avisos que en el teléfono", () => {
  const plan = normalizePlan(structuredClone(zonesFixture));
  const result = PlanPlanner.plan(plan);
  assert.equal(result.flown, 3);
  near(result.durationSeconds, 293.297743, 1e-5);
  near(result.lengthMeters, 975.874268, 1e-5);
  assert.equal(result.photoCount, 3);
  near(result.items[3].result.durationSeconds, 27.833333, 1e-5);
  assert.deepEqual(
    result.transits.map((t) => t.via.length),
    [2, 1, 0, 2],
  );
  [236.519744, 245.946193, 143.255724, 234.529276].forEach((length, i) => near(result.transits[i].lengthMeters, length, 1e-5));
  near(result.transits[0].durationSeconds, 59.862434, 1e-5);
  const expected = [
    [18.18021017, -65.81999455],
    [18.18108983, -65.81999455],
    [18.18171886, -65.81820458],
    [18.18088983, -65.81869455],
    [18.18021017, -65.81880545],
  ];
  result.transits.flatMap((t) => t.via).forEach((p, i) => {
    near(p[0], expected[i][0], 1e-8);
    near(p[1], expected[i][1], 1e-8);
  });
  const violations = ZonePlanner.violations(plan, result);
  assert.deepEqual(
    violations.map((v) => v.message),
    ["La ruta de Waypoints 7 entra en «Zona restringida 3»"],
  );
  near(violations[0].at[0], 18.1822, 1e-8);
  near(violations[0].at[1], -65.8184, 1e-8);
});

test("zonas: el tránsito y el regreso rodean el cuadro a 10 m", () => {
  const plan = { ...newPlan("Z", [block(), photoAt(0, 100)]), takeoff: at(0, 0) };
  const result = PlanPlanner.plan(plan);
  const via = result.items[1].approach.via.map(pr.toLocal);
  assert.equal(via.length, 2);
  near(Math.abs(via[0].x), 40, 1e-6);
  near(via[0].y, 20, 1e-6);
  near(Math.abs(via[1].x), 40, 1e-6);
  near(via[1].y, 80, 1e-6);
  assert.equal(result.home.via.length, 2);
  assert.deepEqual(ZonePlanner.violations(plan, result), []);
});

test("zonas: una baja se pasa por encima y una alta solo cuenta para el regreso", () => {
  const plan = (zone, finishAction = "HOVER") => ({ ...newPlan("Z", [zone, photoAt(0, 100)]), takeoff: at(0, 0), finishAction });
  assert.equal(PlanPlanner.plan(plan(block(20))).items[1].approach.via.length, 0);
  assert.equal(PlanPlanner.plan(plan(block(40))).items[1].approach.via.length, 2);
  const upper = PlanPlanner.plan(plan(block(null, 50), "GO_HOME"));
  assert.equal(upper.items[1].approach.via.length, 0);
  assert.equal(upper.home.via.length, 2);
  assert.equal(PlanPlanner.plan(plan({ ...block(), enabled: false })).items[1].approach.via.length, 0);
});

test("zonas: lo que entra, el despegue y el aterrizaje", () => {
  const map = { ...newMapComponent([at(-20, 50), at(20, 50), at(20, 120), at(-20, 120)]), altitude: 30 };
  // Un mapa rodea la zona que lo toca (test/exclusions.test.mjs); un corredor no.
  const around = { ...newPlan("Z", [map, block()]), takeoff: at(0, 200), finishAction: "HOVER" };
  assert.deepEqual(ZonePlanner.violations(around, PlanPlanner.plan(around)), []);
  const corridor = { ...newCorridorComponent([at(0, 120), at(0, 50)]), altitude: 30 };
  const plan = { ...around, components: [corridor, block()] };
  assert.deepEqual(
    ZonePlanner.violations(plan, PlanPlanner.plan(plan)).map((v) => v.message),
    ["La ruta de Corredor 1 entra en «Zona restringida 2»"],
  );
  const over = { ...plan, components: [corridor, block(25)] };
  assert.deepEqual(ZonePlanner.violations(over, PlanPlanner.plan(over)), []);
  const inside = { ...newPlan("Z", [block(), photoAt(0, 100)]), takeoff: at(0, 50), finishAction: "HOVER" };
  assert.equal(ZonePlanner.violations(inside, PlanPlanner.plan(inside))[0].message, "El despegue está dentro de «Zona restringida 1»");
  const landing = { ...newPlan("Z", [block(), photoAt(0, 50, 40)]), takeoff: at(0, 0), finishAction: "LAND" };
  assert.ok(ZonePlanner.violations(landing, PlanPlanner.plan(landing)).some((v) => v.message === "El aterrizaje está dentro de «Zona restringida 1»"));
  // Una zona no se vuela ni pone el despegue.
  const auto = PlanPlanner.plan(newPlan("Z", [block(), photoAt(0, 100)]));
  assert.equal(auto.items[0].result, null);
  near(pr.toLocal(auto.takeoff).y, 60, 1e-6);
});

test("comandos: tiempo, fotos, alturas y sin punto donde terminó lo anterior", () => {
  const commands = {
    ...newCommandsComponent(at(50, 0), [
      newCommand("heading", 90),
      newCommand("photo"),
      newCommand("altitude", 35),
      newCommand("gimbal", -45),
      newCommand("photo"),
      newCommand("wait", 3),
    ]),
    altitude: 20,
  };
  const route = PointsPlanner.commands(commands);
  // En 48 MP la cámara necesita 5 s entre fotos.
  near(route.durationSeconds, 2 + 5 + 15 / 3 + 5 + 3, 1e-9);
  assert.equal(route.photoCount, 2);
  assert.equal(endAltitude(commands), 35);
  assert.equal(commandsCaptureMode(commands), "photo");
  assert.equal(commandsCaptureMode({ ...commands, commands: [newCommand("videoStart"), newCommand("photo")] }), "video");
  assert.equal(componentSummary(commands), "20 m · 6 comandos · 2 fotos");

  const photo = photoAt(0, 60);
  const loose = { ...newCommandsComponent(null, [newCommand("wait", 2)]), altitude: 40 };
  const result = PlanPlanner.plan({ ...newPlan("C", [photo, loose]), takeoff: at(0, 0) });
  assert.deepEqual(result.items[1].result.path, [photo.position]);
  assert.equal(result.items[1].approach.lengthMeters, 0);
  near(result.items[1].approach.durationSeconds, 10 / 3 + 1, 1e-9);
  assert.equal(PlanPlanner.plan(newPlan("C", [loose])).flown, 0);
});

test("comandos y zonas: se guardan y se leen igual, y lo desconocido se salta", () => {
  const plan = normalizePlan(structuredClone(zonesFixture));
  const back = normalizePlan(JSON.parse(serializePlan(plan)));
  assert.deepEqual(back.components, plan.components);
  const bare = normalizePlan({
    components: [
      { type: "commands", commands: [{ type: "wait" }, { type: "teleport", value: 3 }, { type: "altitude", value: 50 }], captureMode: "photo" },
      { type: "zone", boundary: [[18.18, -65.82]], maxAltitude: null, altitude: 0, shape: "hexagon" },
    ],
  });
  const [commands, zone] = bare.components;
  assert.deepEqual(commands.commands, [newCommand("wait", 5), newCommand("altitude", 50)]);
  assert.equal(commands.position, null);
  assert.equal(commands.gimbalPitch, -30);
  assert.equal("captureMode" in commands, false);
  assert.equal(zone.shape, "polygon");
  assert.equal(zone.maxAltitude, null);
  assert.equal("altitude" in zone, false);
  assert.equal(ZonePlanner.hasShape(zone), false);
  // Duplicar los pone al lado; la zona se dibuja con 72 puntos si es redonda.
  const round = newZoneComponent("circle", [at(0, 0), at(10, 0)]);
  near(pr.toLocal(copyComponent(round).boundary[0]).x, 30, 1e-6);
  assert.equal(componentPoints(round).length, 72);
  assert.equal(componentSummary(round), "todas las alturas · radio 10 m");
  assert.equal(componentSummary({ ...block(45, 5), enabled: false }), "de 5 a 45 m · 0.24 ha · no cuenta");
});

test("comandos y zonas: la vista previa rodea las zonas y dura lo estimado; el KML las dibuja", () => {
  const plan = normalizePlan(structuredClone(zonesFixture));
  const result = PlanPlanner.plan(plan);
  const timeline = FlightPreview.timeline(plan);
  near(timeline.duration, result.durationSeconds, 1e-6);
  // Pasa por los puntos del desvío.
  const corner = result.transits[0].via[0];
  assert.ok(timeline.segments.some((s) => s.to.position[0] === corner[0] && s.to.position[1] === corner[1]));
  // En los comandos sube a 60 m y gira a 200° antes de la segunda foto.
  const shots = timeline.segments.filter((s) => s.label === "4. Comandos" && s.kind === "shot");
  assert.equal(shots.length, 2);
  assert.equal(shots[1].from.altitude, 60);
  near(FlightPreview.at(timeline, (shots[1].t0 + shots[1].t1) / 2).heading, 200, 1e-9);
  assert.equal(FlightPreview.at(timeline, timeline.duration).photos, 3);
  const kml = exportKml(plan);
  assert.ok(kml.includes("Zona restringida 1 · todas las alturas"));
  assert.ok(kml.includes("Zona restringida 5 · desde 70 m (no cuenta)") === false);
  assert.ok(kml.includes("Zona restringida 5 · todas las alturas (no cuenta)"));
});

// ---- Seguir el terreno: los mismos números que Terrain.kt ----

const geo = (x, y) => pr.toGeo({ x, y });
/** La loma de TerrainTest.kt: el suelo a 100 m sobre el mar y 40 m más en (0, 120). */
const hill = {
  elevation(p) {
    const d = pr.toLocal(p);
    const dy = d.y - 120;
    return 100 + 40 * Math.exp(-(d.x * d.x + dy * dy) / (2 * 70 * 70));
  },
};

test("terreno: píxeles y mosaicos de Terrarium como en la app", () => {
  assert.equal(TerrariumTiles.height(128, 0, 0), 0);
  assert.equal(TerrariumTiles.height(128, 100, 128), 100.5);
  // El fondo del mar cuenta como 0.
  assert.equal(TerrariumTiles.height(127, 0, 0), 0);
  const [px, py] = TerrariumTiles.worldPixel(origin);
  near(px, 1330293.418667, 1e-5);
  near(py, 1881693.281194, 1e-5);
  const tiles = TerrariumTiles.tilesFor([geo(-1000, -1000), geo(1500, 1200)], 500);
  assert.deepEqual(tiles, [5195, 5196, 5197].flatMap((x) => [7349, 7350, 7351].map((y) => [x, y])));
  assert.ok(TerrariumTiles.url(5, 7).endsWith("/terrarium/14/5/7.png"));

  const size = TerrariumTiles.SIZE;
  const mod = (a, n) => ((a % n) + n) % n;
  const terrain = tileTerrain((tx, ty) =>
    Float32Array.from({ length: size * size }, (_, i) => mod(tx * size + (i % size), 97) + mod(ty * size + Math.floor(i / size), 89) * 0.5),
  );
  near(terrain.elevation(origin), 62.309263775, 1e-6);
  near(terrain.elevation(geo(300, -200)), 106.373170246, 1e-6);
  near(terrain.elevation(geo(-1234, 777)), 122.073956902, 1e-6);
  assert.equal(tileTerrain(() => null).elevation(origin), null);
});

test("terreno: el perfil de una ruta sobre la loma, igual que en la app", () => {
  const ref = TerrainFollow.reference(hill, hill.elevation(origin));
  const path = [geo(0, 0), geo(0, 120), geo(60, 120), geo(60, 300)];
  const profile = TerrainFollow.alongRoute(ref, path, [30, 30, 50, 20]);
  assert.equal(profile.length, 73);
  const expected = {
    0: [0, 0, 30],
    7: [34.960675822, 9.93455706, 39.93455706],
    24: [119.865174248, 30.79734804, 60.79734804],
    30: [149.831282658, 27.287511113, 67.287511113],
    72: [359.595152441, -8.187122546, 11.812877454],
  };
  for (const [i, [distance, ground, altitude]] of Object.entries(expected)) {
    near(profile[i].distance, distance, 1e-6, `distancia ${i}`);
    near(profile[i].ground, ground, 1e-6, `suelo ${i}`);
    near(profile[i].altitude, altitude, 1e-6, `altura ${i}`);
  }
  near(TerrainFollow.highestGround(ref, geo(-200, 0), geo(150, 260)), 28.704633271, 1e-6);
  // Sin datos en parte del camino, no se puede.
  const holey = TerrainFollow.reference({ elevation: (p) => (pr.toLocal(p).x > 50 ? null : 100) }, 100);
  assert.throws(() => TerrainFollow.alongRoute(holey, path, [30, 30, 30, 30]), TerrainMissingError);
});

test("terreno: qué componentes lo siguen y cómo se guarda", () => {
  const components = [
    map({ terrainFollow: true }),
    { ...newCorridorComponent([origin, geo(0, 200)]), terrainFollow: true },
    { ...newWaypointsComponent([newWaypoint(origin, 30)]), terrainFollow: true },
    { ...newPhotoComponent(origin), terrainFollow: true },
    { ...newPanoComponent(origin), terrainFollow: true },
  ];
  const plan = newPlan("Loma", components);
  assert.ok(components.every(TerrainFollow.follows));
  assert.ok(TerrainFollow.needed(plan));
  assert.deepEqual(normalizePlan(JSON.parse(serializePlan(plan))), plan);
  // La órbita no lo sigue; apagado o sin el campo, tampoco.
  assert.ok(!TerrainFollow.follows({ ...newOrbitComponent(origin), terrainFollow: true }));
  const bare = normalizePlan({ id: "x", components: [{ id: "c", type: "photo", position: origin, terrainFollow: "sí" }] });
  assert.equal(bare.components[0].terrainFollow, false);
  assert.ok(!TerrainFollow.needed(bare));
  assert.ok(!TerrainFollow.needed(newPlan("x", [{ ...components[0], enabled: false }])));
});

// ---- Vista previa ----

test("vista previa: el vuelo dura lo mismo que el estimado y pasa por cada componente", () => {
  const plan = newPlan("Todo", [
    map({ altitude: 40 }),
    { ...newOrbitComponent(geo(300, 300)), finalAltitude: 60 },
    newWaypointsComponent([newWaypoint(geo(-50, 0), 30), newWaypoint(geo(-80, 40), 45)]),
    { ...newPanoComponent(geo(0, -80)), panoType: "sphere" },
  ]);
  const result = PlanPlanner.plan(plan);
  const timeline = FlightPreview.timeline(plan);
  near(timeline.duration, result.durationSeconds, 1e-6);
  // Empieza en el despegue, en tierra, y termina ahí (regresa a casa).
  const start = FlightPreview.at(timeline, 0);
  assert.deepEqual(start.position, result.takeoff);
  assert.equal(start.altitude, 0);
  const end = FlightPreview.at(timeline, timeline.duration);
  near(Geo.distance(end.position, result.takeoff), 0, 0.01);
  near(end.altitude, 0, 1e-9);
  assert.equal(end.photos, result.photoCount);
  // Pasa por cada componente en orden, a su altura.
  const labels = [...new Set(timeline.segments.filter((s) => s.kind !== "transit").map((s) => s.label))];
  assert.deepEqual(labels, ["1. Mapa", "2. Órbita", "3. Waypoints", "4. Panorama"]);
  const inMap = timeline.segments.find((s) => s.label === "1. Mapa");
  assert.equal(FlightPreview.at(timeline, (inMap.t0 + inMap.t1) / 2).altitude, 40);
  const orbit = timeline.segments.filter((s) => s.label === "2. Órbita");
  near(orbit.at(-1).to.altitude, 60, 1e-9);
  // En la órbita mira al centro.
  const mid = FlightPreview.at(timeline, (orbit[5].t0 + orbit[5].t1) / 2);
  near(mid.heading, Geo.bearing(mid.position, geo(300, 300)), 1e-6);
  // La panorámica da la vuelta quieta.
  const pano = timeline.segments.find((s) => s.kind === "shot");
  near(Geo.distance(FlightPreview.at(timeline, pano.t0).position, FlightPreview.at(timeline, pano.t1 - 0.01).position), 0, 1e-6);
  assert.equal(pano.turn, 360);
  // Las fotos nunca bajan.
  let last = 0;
  for (let t = 0; t <= timeline.duration; t += timeline.duration / 500) {
    const state = FlightPreview.at(timeline, t);
    assert.ok(state.photos >= last);
    last = state.photos;
  }
});

/** Una misión con un componente de cada tipo, la misma de FlightPreviewTest.kt. */
const PREVIEW_FIXTURE =
  "{\"version\":2,\"id\":\"ffd86a6f-fc31-4a42-8837-3d45012946a2\",\"name\":\"Vista previa\",\"finishAction\":\"GO_HOME\",\"takeo" +
  "ff\":[18.1797305,-65.8200946],\"transitSpeed\":8,\"components\":[{\"id\":\"cp0qtl3gb\",\"type\":\"map\",\"enabled\":true,\"alt" +
  "itude\":40,\"terrainFollow\":false,\"boundary\":[[18.18,-65.82],[18.18,-65.8192436],[18.180539,-65.8192436],[18.180" +
  "539,-65.82]],\"frontOverlap\":75,\"sideOverlap\":70,\"direction\":0,\"pattern\":\"normal\",\"gimbalPitch\":-90,\"maxSpeed\":" +
  "8,\"minPhotoInterval\":5,\"captureMode\":\"photo\",\"photoSize\":\"48mp\",\"capturePriority\":\"distance\",\"photoType\":\"sing" +
  "le\",\"spacing\":\"overlap\",\"frontDistance\":10,\"sideDistance\":10,\"heading\":\"forward\",\"headingAngle\":0,\"headingRefe" +
  "rence\":\"north\",\"verifyFileCreated\":false,\"highWindTolerance\":false},{\"id\":\"c48j3hgwu\",\"type\":\"orbit\",\"enabled\"" +
  ":true,\"altitude\":30,\"center\":[18.1804492,-65.818109],\"radius\":25,\"finalAltitude\":45,\"clockwise\":true,\"rotation" +
  "s\":1,\"speed\":4,\"heading\":\"center\",\"headingAngle\":0,\"gimbalPitch\":-20,\"captureMode\":\"photo\",\"photoInterval\":3,\"" +
  "photoSize\":\"48mp\"},{\"id\":\"ck9imt16d\",\"type\":\"waypoints\",\"enabled\":true,\"altitude\":30,\"terrainFollow\":false,\"po" +
  "ints\":[{\"position\":[18.181078,-65.8176362],\"altitude\":20,\"action\":\"none\",\"hoverSeconds\":3},{\"position\":[18.181" +
  "3475,-65.8171635],\"altitude\":35,\"action\":\"none\",\"hoverSeconds\":3},{\"position\":[18.1808983,-65.8169744],\"altitu" +
  "de\":15,\"action\":\"none\",\"hoverSeconds\":3}],\"speed\":5,\"gimbalPitch\":-30,\"captureMode\":\"none\",\"photoInterval\":3,\"" +
  "photoSize\":\"48mp\"},{\"id\":\"c9ocpk0po\",\"type\":\"photo\",\"enabled\":true,\"altitude\":30,\"terrainFollow\":false,\"positi" +
  "on\":[18.181617,-65.8185817],\"heading\":120,\"gimbalPitch\":-30,\"captureMode\":\"photo\",\"photoSize\":\"48mp\",\"photoTyp" +
  "e\":\"single\"},{\"id\":\"cjg5qbe5o\",\"type\":\"pano\",\"enabled\":true,\"altitude\":40,\"terrainFollow\":false,\"position\":[18" +
  ".1817966,-65.8190545],\"panoType\":\"sphere\",\"heading\":0,\"gimbalPitch\":0,\"captureMode\":\"photo\",\"photoSize\":\"48mp\"" +
  "},{\"id\":\"clz4mh9k7\",\"type\":\"corridor\",\"enabled\":true,\"altitude\":30,\"terrainFollow\":false,\"path\":[[18.1822458,-" +
  "65.82],[18.1823356,-65.8190545],[18.1828746,-65.8184872]],\"width\":40,\"frontOverlap\":75,\"sideOverlap\":70,\"gimba" +
  "lPitch\":-90,\"maxSpeed\":8,\"minPhotoInterval\":5,\"captureMode\":\"photo\",\"photoSize\":\"48mp\",\"photoType\":\"single\"},{" +
  "\"id\":\"cccs7lr6s\",\"type\":\"facade\",\"enabled\":true,\"face\":\"line\",\"boundary\":[[18.1808983,-65.8205673],[18.1814373" +
  ",-65.8205673]],\"side\":\"left\",\"distance\":10,\"altitude\":10,\"finalAltitude\":30,\"pattern\":\"vertical\",\"horizontalOv" +
  "erlap\":50,\"verticalOverlap\":50,\"spacing\":\"overlap\",\"horizontalDistance\":5,\"verticalDistance\":5,\"gimbalPitch\":0" +
  ",\"speed\":3,\"captureMode\":\"photo\",\"photoSize\":\"48mp\",\"photoType\":\"single\"},{\"id\":\"cf76b5hoa\",\"type\":\"commands\"," +
  "\"enabled\":true,\"position\":[18.1803593,-65.8201891],\"altitude\":30,\"gimbalPitch\":-30,\"commands\":[{\"type\":\"wait\"," +
  "\"value\":3},{\"type\":\"photo\",\"value\":0},{\"type\":\"heading\",\"value\":270},{\"type\":\"altitude\",\"value\":50},{\"type\":\"p" +
  "hoto\",\"value\":0}],\"photoSize\":\"48mp\"}]}";

test("vista previa: igual que FlightPreviewTest.kt (rumbo, giros quietos, velocidad)", () => {
  const plan = normalizePlan(JSON.parse(PREVIEW_FIXTURE));
  const timeline = FlightPreview.timeline(plan);
  near(timeline.duration, 1464.1791, 1e-3);
  assert.equal(timeline.segments.length, 253);
  assert.equal(timeline.photoCount, 208);
  const expected = [
    [0, 0, 18.1797305, -65.8200946, 0, 0, 0, "Despegando"],
    [0.1, 27, 18.180539, -65.8194969, 40, 180, 18, "1. Mapa"],
    [0.27, 124, 18.181617, -65.8185817, 30, 120, 38, "4. Foto"],
    [0.4, 130, 18.1821208, -65.8194736, 30, 84.291, 69, "6. Corredor"],
    [0.55, 134, 18.182195, -65.8199204, 30, 264.291, 110, "6. Corredor"],
    [0.8, 174, 18.1812576, -65.8206619, 25.275, 90, 172, "7. Fachada"],
    [0.88, 219, 18.1810181, -65.8206619, 15, 90, 194, "7. Fachada"],
    [0.97, 252, 18.1797305, -65.8200946, 42.784, 171.874, 208, "Aterrizando"],
    [1, 252, 18.1797305, -65.8200946, 0, 171.874, 208, "Aterrizando"],
  ];
  for (const [f, index, lat, lon, altitude, heading, photos, label] of expected) {
    const s = FlightPreview.at(timeline, timeline.duration * f);
    assert.equal(s.index, index, `tramo a ${f}`);
    near(s.position[0], lat, 2e-7);
    near(s.position[1], lon, 2e-7);
    near(s.altitude, altitude, 2e-3);
    near(Math.abs(((s.heading - heading + 540) % 360) - 180), 0, 2e-3, `rumbo a ${f}`);
    assert.equal(s.photos, photos);
    assert.equal(s.label, label);
  }
  const stats = (f) => FlightPreview.stats(timeline, FlightPreview.at(timeline, timeline.duration * f));
  assert.equal(stats(0), "0 m · ↑ 0.3 m/s · 0 de 208 fotos");
  assert.equal(stats(0.1), "40 m · 3.5 m/s · 18 de 208 fotos");
  assert.equal(stats(0.8), "25 m · ↓ 1.9 m/s · 172 de 208 fotos");
  assert.equal(stats(1), "0 m · ↓ 1.0 m/s · 208 de 208 fotos");
});

test("vista previa: hacia dónde mira la cámara en cada momento, igual que FlightPreviewTest.kt", () => {
  const plan = normalizePlan(JSON.parse(PREVIEW_FIXTURE));
  const timeline = FlightPreview.timeline(plan);
  const expected = [
    [0, 0, 0],
    [0.1, 180, -90],
    [0.17, 166.363, -20],
    // En el tránsito ya va con el ángulo del componente al que llega.
    [0.2, 47.769, -30],
    // La panorámica, foto por foto.
    [0.3, 215.207, 0],
    [0.31, 315, -19.173],
    [0.33, 74.136, -30],
    [0.35, 183.958, -60],
    [0.36, 0, -90],
    [0.8, 90, 0],
    [0.97, 171.874, -30],
  ];
  for (const [f, heading, pitch] of expected) {
    const s = FlightPreview.at(timeline, timeline.duration * f);
    near(Math.abs(((s.heading - heading + 540) % 360) - 180), 0, 2e-3, `rumbo a ${f}`);
    near(s.pitch, pitch, 2e-3, `cámara a ${f}`);
  }
  // Con punto de interés, la órbita lo sigue mirando mientras sube.
  const poi = { ...plan, components: [{ ...plan.components[1], poiAltitude: 10 }] };
  const orbit = FlightPreview.timeline(poi);
  const route = orbit.segments.filter((s) => s.kind === "route");
  near(FlightPreview.at(orbit, route[0].t0).pitch, -Math.atan2(20, 25) * (180 / Math.PI), 0.05);
  near(FlightPreview.at(orbit, route.at(-1).t1 - 1e-6).pitch, -Math.atan2(35, 25) * (180 / Math.PI), 0.05);
  // De lado entre waypoints, el rumbo va a 90° de hacia donde vuela.
  const side = FlightPreview.timeline({ ...plan, components: [{ ...plan.components[2], heading: "right" }] });
  const leg = side.segments.find((s) => s.kind === "route");
  near(FlightPreview.at(side, leg.t0 + 0.1).heading, Geo.normalize(Geo.bearing(leg.from.position, leg.to.position) + 90), 1e-6);
});

test("escena 3D: tramos, fotos y formas, igual que Scene3dTest.kt", () => {
  const plan = normalizePlan(JSON.parse(PREVIEW_FIXTURE));
  plan.components[0].terrainFollow = true;
  plan.components.push(newZoneComponent("polygon", [[18.1801, -65.8188], [18.1804, -65.8188], [18.1804, -65.8184]]));
  const timeline = FlightPreview.timeline(plan);
  const scene = Scene3d.of(plan, timeline);
  assert.equal(scene.segments.length, timeline.segments.length);
  assert.equal(scene.shots.length, 208);
  assert.deepEqual(scene.shapes.map((s) => s.type), ["area", "pole", "area", "wall", "zone"]);
  assert.deepEqual(scene.labels.map((l) => l.text), ["1", "2", "3", "4", "5", "6", "7", "8"]);
  assert.deepEqual([scene.shapes[3].closed, scene.shapes[3].bottom, scene.shapes[3].top], [false, 0, 30]);
  assert.deepEqual([scene.shapes[4].bottom, scene.shapes[4].top], [0, 120]);
  // Solo los tramos del mapa van sobre el suelo; los tránsitos, no.
  const follows = scene.segments.filter((s) => s[5]);
  assert.equal(follows.length, timeline.segments.filter((s) => s.component?.type === "map").length);
  assert.ok(follows.every((s) => !s[4]));
  assert.equal(scene.labels[0].follows, true);
  assert.equal(scene.segments.filter((s) => s[4]).length, timeline.segments.filter((s) => s.kind === "transit").length);
  near(scene.lens[0], 1.43601, 1e-5);
  near(scene.lens[1], 1.07738, 1e-5);
  // Lo mismo que manda la app a la vista 3D.
  assert.equal(JSON.stringify(scene.segments[0]), JSON.stringify([0, timeline.segments[0].t1, [18.1797305, -65.8200946, 0], [18.1797305, -65.8200946, 1.2], true, false]));
});

test("vista previa: de lado mantiene el rumbo; adelante se detiene a girar en cada línea", () => {
  const area = { ...newMapComponent(), boundary: square, altitude: 40, photoSize: "12mp", minPhotoInterval: 2 };
  const timeline = (c) => FlightPreview.timeline({ ...newPlan("Mapa", [c]), finishAction: "HOVER", takeoff: pr.toGeo({ x: 0, y: -20 }) });
  const inMap = (t) => t.segments.filter((s) => s.label === "1. Mapa");

  // Mirando adelante: en cada cambio de línea se detiene y da media vuelta quieto.
  const forward = timeline(area);
  const spins = inMap(forward).filter((s) => s.spinTo !== undefined && Math.abs(s.turn) > 170);
  assert.equal(spins.length, 5);
  for (const spin of spins) near(FlightPreview.at(forward, (spin.t0 + spin.t1) / 2).speed, 0, 1e-9);
  // El cambio de línea arranca y frena: va más rápido a la mitad que al principio.
  const hop = inMap(forward).find((s) => s.cruise !== undefined);
  const early = FlightPreview.at(forward, hop.t0 + 0.2);
  const middle = FlightPreview.at(forward, hop.t0 + (hop.t1 - hop.t0) * 0.45);
  assert.ok(early.speed < 2 && middle.speed > 4, `${early.speed} < ${middle.speed}`);

  // A la izquierda: después de girar al llegar, el mismo rumbo todo el mapa, sin girar quieto.
  const left = timeline({ ...area, heading: "left" });
  assert.notEqual(inMap(left)[0].spinTo, undefined);
  const after = inMap(left).slice(1);
  const headings = after.flatMap((s) => [0.1, 0.5, 0.9].map((k) => FlightPreview.at(left, s.t0 + (s.t1 - s.t0) * k).heading));
  assert.ok(headings.every((h) => Math.abs(((h - headings[0] + 540) % 360) - 180) < 1e-6));
  assert.ok(after.every((s) => Math.abs(s.turn) <= 1e-9));
});

test("vista previa: la órbita mira hacia donde se pidió", () => {
  const center = [18.18, -65.82];
  const state = (heading) => {
    const orbit = { ...newOrbitComponent(center), radius: 30, heading, headingAngle: 200 };
    const timeline = FlightPreview.timeline({ ...newPlan("Órbita", [orbit]), finishAction: "HOVER" });
    const segment = timeline.segments.filter((s) => s.kind === "route")[5];
    return FlightPreview.at(timeline, (segment.t0 + segment.t1) / 2);
  };
  const diff = (a, b) => Math.abs(((a - b + 540) % 360) - 180);
  const c = state("center");
  near(diff(Geo.bearing(c.position, center), c.heading), 0, 1e-6);
  const out = state("outward");
  near(diff(Geo.bearing(center, out.position), out.heading), 0, 1e-6);
  near(state("custom").heading, 200, 1e-9);
  near(diff(state("forward").heading, state("backward").heading), 180, 1e-6);
});

test("partes de la misión: desde un componente o solo uno, igual que MissionPartsTest.kt", () => {
  const area = { ...newMapComponent(), id: "mapa", altitude: 40, boundary: [at(0, 100), at(60, 100), at(60, 160), at(0, 160)] };
  const zone = { ...block(), id: "zona" };
  const orbit = { ...newOrbitComponent(at(150, 50)), id: "orbita", radius: 25, altitude: 30 };
  const off = { ...newPhotoComponent(at(200, 0)), id: "apagada", enabled: false };
  const photo = { ...newPhotoComponent(at(100, -50)), id: "foto", altitude: 25 };
  const plan = { ...newPlan("Partes", [area, zone, orbit, off, photo]), takeoff: at(0, 0) };

  assert.deepEqual(MissionParts.flyable(plan).map((item) => item.component.id), ["mapa", "orbita", "foto"]);
  assert.deepEqual(MissionParts.parts(plan, "orbita", "from"), ["orbita", "foto"]);
  assert.deepEqual(MissionParts.parts(plan, "orbita", "only"), ["orbita"]);
  assert.deepEqual(MissionParts.parts(plan, "orbita", "repeat"), ["orbita"]);
  assert.deepEqual(MissionParts.parts(plan, "foto", "from"), ["foto"]);

  const scoped = MissionParts.restrict(plan, ["orbita", "foto"]);
  // Las zonas siguen igual; lo que no se eligió queda apagado, sin perderse ni cambiar la misión original.
  assert.deepEqual(scoped.components.map((c) => c.id), plan.components.map((c) => c.id));
  assert.equal(scoped.components[1].enabled, true);
  assert.equal(scoped.components[0].enabled, false);
  assert.equal(plan.components[0].enabled, true);
  assert.equal(MissionParts.restrict(plan, null), plan);

  // La vista previa empieza en el despegue y solo vuela la órbita y la foto, con su número en la misión.
  const labels = new Set(FlightPreview.timeline(scoped).segments.map((s) => s.label));
  assert.ok(labels.has("Hacia 3. Órbita"), [...labels].join(", "));
  assert.ok(labels.has("5. Foto"));
  assert.ok(![...labels].some((label) => label.includes("Mapa")));

  assert.equal(MissionParts.describe(plan, ["orbita", "foto"]), "desde Órbita 3 (2 componentes)");
  assert.equal(MissionParts.describe(plan, ["foto"]), "Foto 5");
  assert.equal(MissionParts.describe(plan, null), "toda la misión");
});

// Igual que DuplicateTest.kt de la app.
test("los nombres de las copias no se repiten ni se alargan", () => {
  assert.equal(copyName("Finca", ["Finca"]), "Finca (copia)");
  assert.equal(copyName("Finca", ["Finca", "Finca (copia)"]), "Finca (copia 2)");
  assert.equal(copyName("Finca", ["Finca", "Finca (copia)", "Finca (copia 2)"]), "Finca (copia 3)");
  // La copia de una copia sigue la cuenta de la original.
  assert.equal(copyName("Finca (copia)", ["Finca", "Finca (copia)"]), "Finca (copia 2)");
  assert.equal(copyName("Finca (Copia 2)", ["Finca (copia)", "Finca (Copia 2)"]), "Finca (copia 3)");
  assert.equal(copyName("Finca", ["FINCA (COPIA)"]), "Finca (copia 2)");
  // Un hueco en la cuenta se vuelve a usar.
  assert.equal(copyName("Finca (copia 2)", ["Finca", "Finca (copia 2)"]), "Finca (copia)");
  // Paréntesis que no son de una copia se quedan.
  assert.equal(copyName("Río (norte)", ["Río (norte)"]), "Río (norte) (copia)");
  assert.equal(copyName("(copia)", ["(copia)"]), "(copia) (copia)");
});

test("duplicar da otra misión con los mismos componentes", () => {
  const tower = { id: "c9", type: "tower", name: "Torre", enabled: true, height: 40 };
  const original = {
    ...newPlan("Humacao", [
      { ...newMapComponent([[18.18, -65.82], [18.18, -65.81], [18.19, -65.81]]), id: "c1" },
      { ...newOrbitComponent([18.185, -65.815]), id: "c2", radius: 40 },
      tower,
    ]),
    id: "original",
    finishAction: "LAND",
    takeoff: [18.17, -65.82],
    transitSpeed: 6,
    updatedAt: 1000,
  };

  const copy = duplicatePlan(original, ["Humacao"], 5000);

  assert.notEqual(copy.id, original.id);
  assert.equal(copy.name, "Humacao (copia)");
  assert.equal(copy.updatedAt, 5000);
  // Todo lo demás (componentes con sus ids, despegue, al terminar) queda igual, y la original no cambia.
  assert.deepEqual(copy, { ...original, id: copy.id, name: copy.name, updatedAt: copy.updatedAt });
  copy.components[0].boundary[0][0] = 0;
  assert.equal(original.components[0].boundary[0][0], 18.18);
  assert.equal(original.name, "Humacao");
  // Se guarda como cualquier misión, con el componente desconocido tal cual.
  const saved = normalizePlan(JSON.parse(serializePlan(copy)));
  assert.equal(saved.id, copy.id);
  assert.deepEqual(saved.components.map((c) => c.id), ["c1", "c2", "c9"]);
  assert.equal(saved.components[2].type, "tower");
});

// ---- Dronelink: los mismos casos y números que DronelinkImportTest.kt ----

// ejemplo.dronelink es un plan real de Dronelink (un Map y un Orbit) movido a otro lugar.
const DRONELINK_FIXTURE = readFileSync(new URL("./ejemplo.dronelink", import.meta.url), "utf8");

/** Un plan sin comprimir con los demás tipos de componentes y dos zonas. */
const DRONELINK_OTHERS = `
{"type":"PlanComponent","descriptors":{"type":"Descriptors","name":"Prueba"},
 "coordinate":{"type":"GeoCoordinate","latitude":18.2,"longitude":-65.9},
 "takeoffOffset":{"type":"Vector2","direction":3.141592653589793,"magnitude":10},
 "completeAction":"autoLand",
 "droneMotionLimits":{"position":{"x":{"velocity":{"max":20}}}},
 "rootComponent":{"type":"ListComponent","reference":{"source":"plan"},"childComponents":[
   {"type":"ListComponent","childComponents":[
     {"type":"PathComponent","reference":{"source":"plan"},"descriptors":{"name":"Ruta"},
      "droneMotionLimits":{"position":{"x":{"velocity":{"max":3}}}},
      "approachComponent":{"type":"DestinationComponent","destinationOffset":{"direction":0,"magnitude":0},"altitudeRange":{"altitude":{"system":"agl","value":40}}},
      "cameraCaptureConfigurations":[{"channel":0,"captureType":"video"}],
      "waypoints":[
        {"offset":{"direction":0,"magnitude":100},"marker":{"altitude":{"system":"agl","value":50},"droneOrientation":{"z":1.5707963267948966,"zReference":"north"},"gimbalOrientations":{"0":{"x":-0.5235987755982988}}}},
        {"offset":{"direction":1.5707963267948966,"magnitude":100}},
        {"offset":{"direction":3.141592653589793,"magnitude":50},"marker":{"altitude":{"system":"msl","value":80}}}
      ]}
   ]},
   {"type":"PhotoComponent","reference":{"source":"input","input":{"coordinate":{"latitude":18.21,"longitude":-65.91}}},
    "approachComponent":{"destinationOffset":{"direction":-1.5707963267948966,"magnitude":20},"altitudeRange":{"altitude":{"system":"atl","value":25}}},
    "heading":-0.7853981633974483,"cameraPhotoMode":"aeb","gimbalOrientations":{"0":{"x":-0.7853981633974483}}},
   {"type":"PanoComponent","approachComponent":{"destinationOffset":{"direction":0.7853981633974483,"magnitude":30},"altitudeRange":{"altitude":{"system":"atl","value":60}}},"pattern":"horizontal","heading":3.141592653589793},
   {"type":"MapComponent","pattern":"linear","mapPatternLinearStrategy":"passCount","mapPatternLinearPassCount":3,"frontOverlap":0.8,"sideOverlap":0.6,
    "approachComponent":{"destinationOffset":{"direction":0,"magnitude":0},"altitudeRange":{"altitude":{"system":"atl","value":50}}},
    "boundaryPoints":[{"offset":{"direction":0,"magnitude":200}},{"offset":{"direction":0.5,"magnitude":400}}]},
   {"type":"OrbitComponent","direction":"counterclockwise","circumference":9.42477796076938,"finalRadius":40,"finalAltitude":{"system":"atl","value":45},
    "centerOffset":{"direction":1.5707963267948966,"magnitude":500},
    "approachComponent":{"destinationOffset":{"direction":1.5707963267948966,"magnitude":530},"altitudeRange":{"altitude":{"system":"atl","value":30}}},
    "droneOrientation":{"z":0.5,"zReference":"north"},"gimbalOrientations":{"0":{"x":-0.2}}},
   {"type":"FacadeComponent"},
   {"type":"CommandComponent"},
   {"type":"CommandComponent"}
 ]},
 "restrictionZones":[
   {"type":"PlanRestrictionZone","descriptors":{"name":"Antena"},"zone":{"type":"Zone","shape":"circle","reference":{"source":"plan"},
     "minAltitude":{"system":"atl","value":0},"maxAltitude":{"system":"atl","value":60},
     "boundaryPoints":[{"offset":{"direction":0,"magnitude":300}},{"offset":{"direction":0,"magnitude":330}}]}},
   {"type":"PlanRestrictionZone","zone":{"type":"Zone","shape":"polygon",
     "minAltitude":{"system":"atl","value":10},
     "boundaryPoints":[{"offset":{"direction":3,"magnitude":200}},{"offset":{"direction":3.3,"magnitude":200}},{"offset":{"direction":3.15,"magnitude":260}}]}}
 ]
}
        
`;

test("Dronelink: se descomprime el archivo", () => {
  const json = decodeDronelink(DRONELINK_FIXTURE);
  assert.equal(json.length, 7592);
  assert.equal(JSON.parse(json).type, "PlanComponent");
});

test("Dronelink: el mapa y la órbita de un plan real", () => {
  const result = importDronelink(DRONELINK_FIXTURE);
  const plan = result.plan;
  assert.equal(result.name, "Ejemplo Dronelink");
  assert.equal(plan.name, "Ejemplo Dronelink");
  assert.deepEqual(result.skipped, []);
  assert.deepEqual(plan.takeoff, [18.2, -65.9]);
  assert.equal(plan.finishAction, "GO_HOME");
  assert.equal(plan.transitSpeed, 4.47);
  assert.equal(plan.components.length, 2);

  const [map, orbit] = plan.components;
  assert.equal(map.type, "map");
  assert.deepEqual(map.boundary, [
    [18.2000887, -65.9001574],
    [18.2001587, -65.8999306],
    [18.1998297, -65.8998167],
    [18.1997535, -65.9000435],
  ]);
  assert.equal(map.altitude, 10);
  assert.equal(map.terrainFollow, false);
  assert.equal(map.frontOverlap, 75);
  assert.equal(map.sideOverlap, 70);
  assert.equal(map.direction, 71.9);
  assert.equal(map.pattern, "grid");
  assert.deepEqual(map.start, [18.2000159, -65.9001378]);
  assert.equal(map.gimbalPitch, -90);
  assert.equal(map.maxSpeed, 8.94);
  assert.equal(map.minPhotoInterval, 5);
  assert.equal(map.photoSize, "48mp");
  assert.equal(map.capturePriority, "distance");
  assert.equal(map.heading, "forward");
  assert.equal(map.spacing, "overlap");

  assert.equal(orbit.type, "orbit");
  assert.deepEqual(orbit.center, [18.1999489, -65.8999953]);
  assert.equal(orbit.radius, 25.9);
  assert.equal(orbit.startBearing, 288.7);
  assert.equal(orbit.altitude, 20);
  assert.equal(orbit.clockwise, true);
  assert.equal(orbit.rotations, 1);
  assert.equal(orbit.speed, 2.78);
  assert.equal(orbit.heading, "center");
  // Sin ángulo del gimbal, Dronelink apunta la cámara al centro en el suelo.
  assert.equal(orbit.poiAltitude, 0);
  assert.equal(orbit.captureMode, "photo");

  // Se guarda y se vuelve a leer igual.
  assert.deepEqual(normalizePlan(JSON.parse(serializePlan(plan))), normalizePlan(plan));
});

test("Dronelink: waypoints, foto, panorámica, corredor, espiral y zonas", () => {
  const result = importDronelink(DRONELINK_OTHERS);
  const plan = result.plan;
  assert.deepEqual(result.skipped, ["Facade", "Command", "Command"]);
  assert.deepEqual(plan.takeoff, [18.1999102, -65.9]);
  assert.equal(plan.finishAction, "LAND");
  assert.equal(plan.transitSpeed, 15);
  assert.equal(plan.components.length, 7);
  const [path, photo, pano, corridor, orbit, antenna, zone] = plan.components;

  assert.equal(path.type, "waypoints");
  assert.equal(path.name, "Ruta");
  assert.equal(path.terrainFollow, true);
  assert.equal(path.speed, 3);
  assert.equal(path.captureMode, "video");
  assert.deepEqual(
    path.points.map((p) => [p.position, p.altitude, p.heading, p.gimbalPitch]),
    [
      [[18.2008983, -65.9], 50, 90, -30],
      [[18.2, -65.8990544], 50, null, null],
      [[18.1995508, -65.9], 80, null, null],
    ],
  );

  assert.equal(photo.type, "photo");
  assert.deepEqual(photo.position, [18.21, -65.9101891]);
  assert.equal(photo.altitude, 25);
  assert.equal(photo.heading, 315);
  assert.equal(photo.gimbalPitch, -45);
  assert.equal(photo.photoType, "aeb3");

  assert.equal(pano.type, "pano");
  assert.deepEqual(pano.position, [18.2001906, -65.8997994]);
  assert.equal(pano.altitude, 60);
  assert.equal(pano.panoType, "sphere");
  assert.equal(pano.heading, 180);

  assert.equal(corridor.type, "corridor");
  assert.deepEqual(corridor.path, [
    [18.2017966, -65.9],
    [18.2031534, -65.8981865],
  ]);
  assert.equal(corridor.width, 86.1);
  assert.equal(CorridorPlanner.passCount(corridor.width, CorridorPlanner.spacing(corridor).line), 3);
  assert.equal(corridor.frontOverlap, 80);
  assert.equal(corridor.sideOverlap, 60);
  assert.equal(corridor.maxSpeed, 15);

  assert.equal(orbit.type, "orbit");
  assert.deepEqual(orbit.center, [18.1999999, -65.8952719]);
  assert.equal(orbit.radius, 30);
  assert.equal(orbit.startBearing, 90);
  assert.equal(orbit.clockwise, false);
  assert.equal(orbit.rotations, 1.5);
  assert.equal(orbit.finalAltitude, 45);
  assert.equal(orbit.finalRadius, 40);
  assert.equal(orbit.heading, "custom");
  assert.equal(orbit.headingAngle, 28.6);
  assert.equal(orbit.poiAltitude, null);
  assert.equal(orbit.gimbalPitch, -11.5);
  assert.equal(orbit.captureMode, "none");

  assert.equal(antenna.type, "zone");
  assert.equal(antenna.name, "Antena");
  assert.equal(antenna.shape, "circle");
  assert.deepEqual(antenna.boundary, [
    [18.2026949, -65.9],
    [18.2029644, -65.9],
  ]);
  assert.equal(antenna.minAltitude, null);
  assert.equal(antenna.maxAltitude, 60);

  assert.equal(zone.shape, "polygon");
  assert.equal(zone.boundary.length, 3);
  assert.equal(zone.minAltitude, 10);
  assert.equal(zone.maxAltitude, 30.48);

  assert.deepEqual(normalizePlan(JSON.parse(serializePlan(plan))), normalizePlan(plan));
});

test("Dronelink: los demás archivos no son de Dronelink", () => {
  assert.equal(importDronelink("<kml><Document><name>Finca</name></Document></kml>"), null);
  assert.equal(importDronelink(""), null);
  assert.equal(importDronelink('{"version":2,"components":[]}'), null);
  assert.equal(importDronelink("hola"), null);
  assert.ok(importDronelink(DRONELINK_OTHERS));
});

// ---- Exportar a Dronelink: los mismos casos que DronelinkExportTest.kt, con la misma misión ----

const EXPORT_MISSION = () => normalizePlan(JSON.parse(readFileSync(new URL("./exportar.json", import.meta.url), "utf8")));
/** Identificadores fijos: "id1", "id2"... */
const fixedIds = () => {
  let n = 0;
  return () => `id${++n}`;
};
const exportTest = (plan) => exportDronelink(plan, plan.takeoff, fixedIds());
const withoutId = (c) => ({ ...c, id: "x" });

test("Dronelink: exportar y volver a importar da la misma misión", () => {
  const plan = EXPORT_MISSION();
  const result = exportTest(plan);
  assert.deepEqual(result.notes, ["Lo que sigue el terreno va sobre el suelo (AGL): Dronelink baja sus propios datos del terreno."]);

  const back = importDronelink(result.text);
  assert.deepEqual(back.skipped, []);
  const again = back.plan;
  assert.equal(again.name, "Prueba exportar");
  assert.deepEqual(again.takeoff, [18.2, -65.9]);
  assert.equal(again.finishAction, "LAND");
  assert.equal(again.transitSpeed, 6);
  // Dronelink no tiene "el ángulo del componente": cada punto lleva el suyo.
  const expected = plan.components.map((c) =>
    c.type === "waypoints" ? { ...c, points: c.points.map((p) => ({ ...p, gimbalPitch: p.gimbalPitch ?? c.gimbalPitch })) } : c,
  );
  assert.deepEqual(normalizePlan(again).components.map(withoutId), normalizePlan({ ...plan, components: expected }).components.map(withoutId));
});

/** El kernel de Dronelink pide el "type" de cada objeto (menos los ángulos del gimbal por canal). */
function assertEveryObjectTyped(value, key = "") {
  if (Array.isArray(value)) {
    for (const item of value) assertEveryObjectTyped(item, key);
  } else if (value && typeof value === "object") {
    if (key !== "gimbalOrientations" && key !== "features") assert.ok("type" in value, `${key} sin type`);
    for (const [k, v] of Object.entries(value)) assertEveryObjectTyped(v, k);
  }
}

test("Dronelink: el plan exportado tiene lo que Dronelink lee", () => {
  const { json } = exportTest(EXPORT_MISSION());
  assert.equal(json.type, "PlanComponent");
  assert.equal(json.coordinate.latitude, 18.2);
  assert.equal(json.completeAction, "autoLand");
  const children = json.rootComponent.childComponents;
  assert.deepEqual(
    children.map((c) => c.type),
    ["MapComponent", "MapComponent", "OrbitComponent", "OrbitComponent", "PathComponent", "PhotoComponent", "PanoComponent"],
  );
  assert.equal(json.restrictionZones.length, 2);
  assertEveryObjectTyped(json);

  const map = children[0];
  assert.equal(map.pattern, "grid");
  assert.ok(Math.abs(map.frontOverlap - 0.8) < 1e-12);
  assert.ok(Math.abs(map.direction - 0.5235987755982988) < 1e-12);
  assert.equal(map.droneOrientationStrategy, "custom");
  const start = map.approachComponent.destinationOffset;
  assert.ok(Math.abs(start.direction - 1.4215325) < 1e-7);
  assert.ok(Math.abs(start.magnitude - 74.8576) < 1e-4);
  assert.deepEqual(map.preferredStartOffset, start);

  const corridor = children[1];
  assert.equal(corridor.pattern, "linear");
  assert.equal(corridor.mapPatternLinearStrategy, "width");
  assert.equal(corridor.mapPatternLinearCorridorWidth, 60);
  assert.equal(corridor.approachComponent.altitudeRange.altitude.system, "agl");

  const orbit = children[2];
  assert.equal(orbit.direction, "counterclockwise");
  assert.ok(Math.abs(orbit.circumference - 3 * Math.PI) < 1e-12);
  assert.equal(orbit.droneOrientation.zReference, "path");
  assert.ok(Math.abs(orbit.droneOrientation.z - Math.PI / 2) < 1e-12);
  // El "Orbit Start" está sobre el círculo: el radio es la distancia del centro al inicio.
  const center = dronelinkDestination([18.2, -65.9], orbit.centerOffset.direction, orbit.centerOffset.magnitude);
  const orbitStart = orbit.approachComponent.destinationOffset;
  const first = dronelinkDestination([18.2, -65.9], orbitStart.direction, orbitStart.magnitude);
  assert.ok(Math.abs(dronelinkDistance(center, first) - 35) < 0.01);
  assert.ok(Math.abs(dronelinkBearing(center, first) - 250) < 0.01);
  // Mirando al centro con el objetivo en el suelo: sin ángulo del gimbal.
  assert.ok(!("gimbalOrientations" in children[3]));

  // Dronelink pone otro primer punto si no coincide con el inicio de la ruta.
  const path = children[4];
  assert.deepEqual(path.waypoints[0].offset, path.approachComponent.destinationOffset);
  assert.equal(path.waypoints[0].marker.droneOrientation.zReference, "north");
  assert.equal(path.waypoints[1].marker.droneOrientation.zReference, "path");

  const zone = json.restrictionZones[1].zone;
  assert.equal(zone.shape, "polygon");
  assert.equal(zone.minAltitude.value, 10);
  assert.equal(zone.maxAltitude.value, DRONELINK_NO_LIMIT);
});

test("Dronelink: avisa lo que cambia al exportar", () => {
  const corner = [
    [18.2005, -65.9005],
    [18.2008, -65.8996],
    [18.2001, -65.8993],
  ];
  const plan = newPlan("Notas", [
    { ...newMapComponent(corner), name: "Lote", pattern: "oblique", photoType: "aeb5" },
    { ...newOrbitComponent([18.201, -65.9]), poiAltitude: 15 },
    newWaypointsComponent([{ ...newWaypoint([18.2, -65.901], 30), action: "photo" }]),
    { ...newPanoComponent([18.2, -65.9]), panoType: "wide" },
    newFacadeComponent("line", corner.slice(0, 2)),
    newCommandsComponent(),
    { ...newPhotoComponent([18.2, -65.9]), enabled: false },
  ]);
  plan.takeoff = [18.2, -65.9];
  const result = exportTest(plan);
  assert.deepEqual(result.notes, [
    "Lote: Dronelink no tiene el patrón oblicuo, sale como normal.",
    "Lote: Dronelink usa el AEB de la cámara (sale como AEB 3).",
    "Órbita: Dronelink apunta la cámara al centro en el suelo.",
    "Waypoints: las fotos y esperas de los puntos no pasan a Dronelink.",
    "Panorama: Dronelink solo tiene panorámica esférica u horizontal (sale esférica).",
    "No pasan a Dronelink: Fachada, Comandos.",
    "Un componente apagado no se exportó.",
  ]);
  assert.equal(result.json.rootComponent.childComponents.length, 4);
});

test("Dronelink: comprime como Dronelink", () => {
  const json = decodeDronelink(DRONELINK_FIXTURE);
  const packed = packDronelink(json);
  assert.equal(unpackDronelink(packed), json);
  assert.equal(decodeDronelink(packed), json);
  assert.ok(packed.length < json.length / 3, `${packed.length} letras para ${json.length}`);
  // La última letra dice si sobra un byte de relleno.
  assert.ok(packed.charCodeAt(packed.length - 1) >= 32768);

  let seed = 7;
  const random = (n) => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed % n;
  };
  const letters = ["a", "b", "c", "d", "e", "ñ", "é", "{", "}", '"', ":", ",", ".", "0", "1", "7", " ", "🚁"];
  for (const length of [1, 2, 3, 4, 5, 15, 16, 31, 32, 33, 100, 1000, 40000]) {
    let text = "";
    while (text.length < length) text += letters[random(letters.length)];
    assert.equal(unpackDronelink(packDronelink(text)), text);
    const repeated = Array.from({ length: 5 }, () => letters[random(letters.length)]).join("").repeat(Math.floor(length / 5) + 1);
    assert.equal(unpackDronelink(packDronelink(repeated)), repeated);
  }
});

test("Dronelink: el nombre del archivo", () => {
  assert.equal(dronelinkFileName("Finca / norte"), "Finca norte.dronelink");
  assert.equal(dronelinkFileName("?"), "Mision.dronelink");
});

test("la línea de tiempo dice qué hace el dron en cada momento, sin huecos", () => {
  const timeline = FlightPreview.timeline(normalizePlan(JSON.parse(PREVIEW_FIXTURE)));
  const actions = FlightActions.of(timeline);
  for (const row of ["motion", "heading", "gimbal"]) {
    near(actions[row][0].t0, 0, 1e-9);
    near(actions[row].at(-1).t1, timeline.duration, 1e-6);
    actions[row].slice(1).forEach((block, i) => near(block.t0, actions[row][i].t1, 1e-6));
  }
  assert.deepEqual(
    actions.motion.filter((m) => !m.of).map((m) => m.label),
    ["Despegando", "Hacia 1. Mapa", "1. Mapa", "Hacia 2. Órbita", "2. Órbita", "Hacia 3. Waypoints", "3. Waypoints", "Hacia 4. Foto", "4. Foto", "Hacia 5. Panorama", "5. Panorama", "Hacia 6. Corredor", "6. Corredor", "Hacia 7. Fachada", "7. Fachada", "Hacia 8. Comandos", "Regreso al despegue", "Aterrizando"],
  );
  // Cada comando es un bloque.
  assert.deepEqual(
    actions.motion.filter((m) => m.of).map((m) => m.label),
    ["Espera", "Foto", "Gira al O", "Sube a 50 m", "Foto"],
  );
  // La panorámica da la vuelta y baja la cámara; el mapa va con la cámara hacia abajo.
  assert.equal(actions.heading.find((h) => h.component?.type === "pano").label, "Da la vuelta");
  assert.equal(actions.gimbal.find((g) => g.component?.type === "pano" && !g.steady).label, "0° → -90°");
  const map = actions.motion.find((m) => m.component?.type === "map");
  assert.equal(actions.gimbal.find((g) => g.t0 <= map.t0 && g.t1 >= map.t1).label, "-90°");
  // Las fotos, por componente: la primera de cada uno no se cuenta con el tramo que llega.
  const photos = actions.captures.filter((c) => c.kind === "photo");
  assert.deepEqual(photos.map((c) => c.count), [30, 8, 1, 23, 94, 50, 2]);
  assert.equal(photos.reduce((sum, c) => sum + c.count, 0), timeline.photoCount);
  assert.equal(actions.shots.length, timeline.photoCount);
  assert.equal(photos[0].label, "30 fotos · cada 5.0 s");
  assert.equal(photos[2].label, "1 foto");
});

test("la línea de tiempo muestra cuándo graba", () => {
  const plan = normalizePlan(JSON.parse(PREVIEW_FIXTURE));
  const orbit = { ...plan.components.find((c) => c.type === "orbit"), captureMode: "video" };
  const commands = {
    ...plan.components.find((c) => c.type === "commands"),
    // Graba, y la foto lo corta; vuelve a grabar y para al terminar.
    commands: [newCommand("videoStart"), newCommand("wait", 10), newCommand("photo"), newCommand("videoStart"), newCommand("wait", 4), newCommand("videoStop"), newCommand("wait", 6), newCommand("videoStart"), newCommand("wait", 3)],
  };
  const timeline = FlightPreview.timeline({ ...plan, components: [orbit, commands] });
  const videos = FlightActions.of(timeline).captures.filter((c) => c.kind === "video");
  assert.equal(videos.length, 4);
  const flown = timeline.segments.filter((s) => s.component === orbit && s.kind === "route");
  near(videos[0].t0, flown[0].t0, 1e-6);
  near(videos[0].t1, flown.at(-1).t1, 1e-6);
  [10, 4, 3].forEach((seconds, i) => near(videos[i + 1].t1 - videos[i + 1].t0, seconds, 1e-6));
  assert.equal(videos[1].label, "Video · 0:10 min");
});

// ---- Otros drones de DJI: las mismas pruebas que DronesTest.kt ----

test("el Mini 4 Pro queda igual", () => {
  assert.equal(DEFAULT_DRONE, "mini4pro");
  assert.equal(droneCamera("mini4pro", "48mp"), MINI_4_PRO);
  assert.equal(droneCamera("mini4pro", "12mp"), MINI_4_PRO_12MP);
  assert.equal(minPhotoInterval("48mp"), 5);
  assert.equal(minPhotoInterval("12mp", "mini4pro"), 2);
  assert.equal(droneOf("mini4pro").batteryMinutes, 28);
  assert.ok(droneOf("mini4pro").tested);
  // Un componente sin dron calcula como el Mini 4 Pro.
  near(MapPlanner.plan(map({ altitude: 10 })).gsdCmPerPx, 0.18, 0.005);
  // Su JSON no lleva el campo: las misiones del Mini 4 Pro quedan iguales.
  const plan = newPlan("p", [map()]);
  const json = JSON.parse(serializePlan(plan));
  assert.equal("drone" in json, false);
  assert.equal(normalizePlan(json).drone, "mini4pro");
});

test("el dron va en la misión y se lo pasa a sus componentes", () => {
  const plan = newPlan("p", [map(), { ...newOrbitComponent(origin) }], "m3e");
  const json = JSON.parse(serializePlan(plan));
  assert.equal(json.drone, "m3e");
  // Va en la misión, no en cada componente, y antes de los componentes como en el teléfono.
  assert.equal("drone" in json.components[0], false);
  assert.deepEqual(Object.keys(json).slice(-2), ["drone", "components"]);
  const read = normalizePlan(json);
  assert.equal(read.drone, "m3e");
  assert.ok(read.components.every((c) => c.drone === "m3e"));
  // Uno desconocido (de una versión más nueva) se lee como el Mini 4 Pro.
  assert.equal(normalizePlan({ ...json, drone: "avata9" }).drone, "mini4pro");
});

test("un mapa usa la cámara de su dron", () => {
  const mini = MapPlanner.plan(map({ altitude: 40, maxSpeed: 15 }));
  const m3e = MapPlanner.plan(map({ altitude: 40, maxSpeed: 15, drone: "m3e" }));
  // Mini 4 Pro: 9,65 mm / 6,72 mm, 8064 px. Mavic 3E: 17,3 mm / 12,29 mm, 5280 px.
  near(mini.gsdCmPerPx, 0.7123, 1e-4);
  near(m3e.gsdCmPerPx, 1.0664, 1e-4);
  near(m3e.lineSpacing, 56.306 * 0.3, 0.01);
  near(m3e.photoSpacing, 42.311 * 0.25, 0.01);
  // El Mavic 3E toma una foto cada 0,7 s: con ese tiempo vuela más rápido que el Mini 4 Pro (5 s).
  const fast = map({ altitude: 40, maxSpeed: 15, drone: "m3e", minPhotoInterval: 0.1 });
  assert.equal(captureInterval(fast), 0.7);
  assert.ok(MapPlanner.plan(fast).speed > mini.speed * 5);
});

test("el planificador le pone el dron de la misión a los componentes nuevos", () => {
  // Un componente recién puesto, todavía sin el dron de la misión.
  const plan = { ...newPlan("p", [], "m3e"), takeoff: origin, components: [map({ altitude: 40 })] };
  const result = PlanPlanner.plan(plan);
  assert.equal(result.items[0].component.drone, "m3e");
  near(result.items[0].result.gsdCmPerPx, 1.0664, 1e-4);
  // La lista dice el dron cuando no es el Mini 4 Pro.
  assert.match(summary(plan), / · Mavic 3E$/);
  assert.doesNotMatch(summary({ ...plan, drone: "mini4pro" }), /Mini 4 Pro/);
});

test("un dron con un solo tamaño siempre usa esa foto", () => {
  assert.equal(hasPhotoSizes("m3e"), false);
  assert.equal(droneCamera("m3e", "48mp"), droneOf("m3e").standard);
  assert.equal(photoSizeLabel("m3e", "48mp"), "20 MP");
  assert.equal(minPhotoInterval("48mp", "m3e"), 0.7);
  assert.ok(hasPhotoSizes("m3t"));
  assert.equal(photoSizeLabel("m3t", "48mp"), "48 MP");
  assert.equal(photoSizeLabel("m3t", "12mp"), "12 MP");
  assert.equal(photoSizeLabel("mini4pro", "48mp"), "48 MP");
  assert.equal(photoSizeLabel("mini4pro", "12mp"), "12 MP");
  // Los mismos modelos y en el mismo orden que DroneModel.
  assert.deepEqual(DRONES.map((d) => d.key), ["mini4pro", "mini3pro", "mini3", "m3e", "m3t", "m3m", "m30", "m4e", "m4t"]);
});

test("al cambiar de dron, los tiempos que estaban en lo más rápido pasan al nuevo", () => {
  const plan = newPlan("p", [
    { ...map({ minPhotoInterval: 5 }), id: "a" },
    { ...map({ minPhotoInterval: 8 }), id: "b" },
    { ...newOrbitComponent(origin), id: "c", photoInterval: 5 },
    { ...newPhotoComponent(origin), id: "d" },
  ]);
  setPlanDrone(plan, "m3e");
  assert.equal(plan.drone, "m3e");
  assert.ok(plan.components.every((c) => c.drone === "m3e"));
  assert.equal(plan.components[0].minPhotoInterval, 0.7);
  assert.equal(plan.components[1].minPhotoInterval, 8);
  assert.equal(plan.components[2].photoInterval, 0.7);
  // Y de vuelta: nunca más rápido de lo que aguanta el Mini 4 Pro.
  setPlanDrone(plan, "mini4pro");
  assert.equal(plan.components[0].minPhotoInterval, 5);
  assert.equal(plan.components[1].minPhotoInterval, 8);
  assert.equal(captureInterval(plan.components[2]), 5);
});

test("los mismos números que la app con otros drones", () => {
  // Los mismos que DronesTest.sameNumbersAsTheWeb en Kotlin.
  const plan = { ...newPlan("p", [map({ altitude: 40, photoSize: "12mp", minPhotoInterval: 2 })], "mini3pro"), takeoff: origin };
  const mini3 = PlanPlanner.plan(plan);
  const m4e = PlanPlanner.plan(setPlanDrone(structuredClone(plan), "m4e"));
  assert.deepEqual([mini3.photoCount, Math.round(mini3.durationSeconds), m4e.photoCount, Math.round(m4e.durationSeconds)], [60, 286, 60, 259]);
});

test("el pronóstico usa lo que aguanta cada dron", () => {
  // Los mismos que DronesTest.weatherUsesTheLimitsOfTheDrone en Kotlin.
  const hour = { time: 0, temperature: 45, rain: 70, code: 3, wind: [11, null, null], direction: 90, gust: 11.5 };
  const wind = "Viento del E de 11.0 m/s a 10 m (ráfagas de 11.5 m/s)";
  // El Mini 4 Pro, igual que siempre.
  assert.equal(Weather.level(hour, 10), "bad");
  assert.deepEqual(Weather.issues(hour, 10), [
    { level: "bad", text: `${wind}: más de lo que aguanta el Mini 4 Pro (10.7 m/s)` },
    { level: "warn", text: "70 % de probabilidad de lluvia: el Mini 4 Pro no aguanta agua" },
    { level: "warn", text: "45 °C: el Mini 4 Pro vuela entre −10 y 40 °C" },
  ]);
  // El Mavic 3E aguanta 12 m/s, pero no la lluvia ni el calor.
  assert.equal(Weather.level(hour, 10, "m3e"), "warn");
  assert.deepEqual(Weather.issues(hour, 10, "m3e"), [
    { level: "warn", text: `${wind}: gasta más batería y le cuesta volver contra el viento` },
    { level: "warn", text: "70 % de probabilidad de lluvia: el Mavic 3E no aguanta agua" },
    { level: "warn", text: "45 °C: el Mavic 3E vuela entre −10 y 40 °C" },
  ]);
  // El Matrice 30 aguanta lluvia (IP55) y de −20 a 50 °C.
  assert.deepEqual(Weather.issues(hour, 10, "m30"), [
    { level: "warn", text: `${wind}: gasta más batería y le cuesta volver contra el viento · 70 % de lluvia · 45 °C` },
  ]);
  const cold = { ...hour, temperature: -25, rain: 0, wind: [3, null, null], gust: 4 };
  assert.equal(Weather.level(cold, 10, "m30"), "warn");
  assert.deepEqual(Weather.issues(cold, 10, "m30").at(-1), { level: "warn", text: "-25 °C: el Matrice 30 vuela entre −20 y 50 °C" });
});

test("la página no toma por HTML un nombre que venga en un archivo", () => {
  // El nombre de una misión importada puede traer etiquetas: donde se escribe HTML no va, o va con escape().
  for (const file of ["app.js", "control-points.js", "exclusions-ui.js", "faa-layer.js", "gcp-app.js", "library.js", "ppk-app.js", "timeline.js", "view3d.js"]) {
    const source = readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
    for (const [, content] of source.matchAll(/bindTooltip\(\s*([^,)]+)/g)) assert.doesNotMatch(content, /^\w+(\.\w+)*\.(name|type|folder)$/, file);
    for (const [, html] of source.matchAll(/(?:innerHTML\s*=|insertAdjacentHTML\([^,]+,|html:)\s*`([^`]*)`/g)) {
      for (const [, value] of html.matchAll(/\$\{([^}]*)\}/g)) assert.doesNotMatch(value.replace(/escape\([^)]*\)|\w+\[[^\]]*\]/g, ""), /\.(name|type|folder|photo)\b(?! ===)/, file);
    }
  }
});
