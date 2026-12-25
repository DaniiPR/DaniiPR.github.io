// Waypoints con curvas, giro gradual, un punto al que mirar, velocidad y zoom por punto y grabación
// por partes: los mismos recorridos y los mismos números que WaypointRunsTest.kt de la app.
// Correr con: node --test mini4pro/test/waypoints.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  FlightActions, FlightPreview, Geo, Hyperlapse, PlanPlanner, PlanTransform, Scene3d, TerrainFollow, WaypointRuns, WaypointTexts, componentSummary, copyComponent,
  exportDronelink, exportGeoJson, exportKml, importKml, importLitchiCsv, newCommand, newCommandsComponent, newPhotoComponent, newPlan, newWaypoint, newWaypointsComponent,
  normalizePlan, projection, serializePlan, waypointHeading, waypointsCaptureMode,
} from "../planner.js";
import { GroundControl } from "../ground-control.js";
import { MissionReport } from "../report.js";

const home = [18.18, -65.82];
const pr = projection(home);
const geo = (x, y) => pr.toGeo({ x, y }).map((v) => Math.round(v * 1e7) / 1e7);
const point = (x, y, altitude = 30, extra = {}) => ({ ...newWaypoint(geo(x, y), altitude), ...extra });
const route = (points, extra = {}) => ({ ...newWaypointsComponent(points), ...extra });
const planOf = (...components) => ({ ...newPlan("Curvas", components), takeoff: home });
/** La ruta calculada de un componente solo. */
const flownOf = (c) => PlanPlanner.plan(planOf(c)).items[0].result;
const read = (json) => normalizePlan({ version: 2, id: "p", name: "Curvas", updatedAt: 1, finishAction: "GO_HOME", takeoff: home, components: [JSON.parse(json)] });

/** Los recorridos de WaypointRunsTest.kt: el JSON y lo que da cada uno al 20, 35, 50, 65 y 80 % del vuelo. */
const ROUTES = [
  {
    name: "curvas",
    json: '{"type":"waypoints","id":"w","altitude":30,"gimbalPitch":-20,"points":[{"position":[18.1801797,-65.82],"altitude":30},{"position":[18.1807186,-65.82],"altitude":30},{"position":[18.1807186,-65.8194327],"altitude":40},{"position":[18.1801797,-65.8194327],"altitude":40,"curve":0},{"position":[18.1801797,-65.8188654],"altitude":30,"speed":3},{"position":[18.1808085,-65.8187708],"altitude":30}],"curve":12,"speed":6}',
    lines: [
      "75.537 s, 295.812 m, 0 fotos, 111 puntos",
      "18.1806804 -65.8199732 30.000 40.216 -20.000 4.238",
      "18.1801797 -65.8194327 40.000 144.981 -20.000 0.000",
      "18.1805147 -65.8188150 30.000 8.134 -20.000 2.997",
      "18.1806100 -65.8190726 30.000 235.305 -20.000 5.693",
      "18.1800000 -65.8200000 26.585 235.305 -20.000 0.000",
    ],
  },
  {
    name: "gradual",
    json: '{"type":"waypoints","id":"w","altitude":30,"gimbalPitch":-20,"points":[{"position":[18.18,-65.8203782],"altitude":25,"heading":90},{"position":[18.180539,-65.82],"altitude":25,"gimbalPitch":-60,"zoom":2},{"position":[18.180539,-65.8195272],"altitude":45,"heading":200},{"position":[18.18,-65.819149],"altitude":45,"action":"photo"},{"position":[18.1797305,-65.8196218],"altitude":30}],"curve":8,"smooth":true,"zoom":1,"speed":5,"photoSize":"12mp"}',
    lines: [
      "66.206 s, 249.639 m, 1 fotos, 78 puntos",
      "18.1801051 -65.8203044 25.000 78.914 -27.875 4.994",
      "18.1805123 -65.8195183 45.000 197.714 -20.000 4.730",
      "18.1800000 -65.8191490 45.000 203.612 -20.000 0.000",
      "18.1797451 -65.8196422 30.000 306.871 -20.000 3.534",
      "18.1800000 -65.8200000 23.175 306.871 -20.000 0.000",
    ],
  },
  {
    name: "a un punto",
    json: '{"type":"waypoints","id":"w","altitude":30,"gimbalPitch":-20,"points":[{"position":[18.1795508,-65.8204728],"altitude":20},{"position":[18.1804492,-65.8204728],"altitude":50},{"position":[18.1804492,-65.8195272],"altitude":50,"action":"hover","hoverSeconds":4},{"position":[18.1795508,-65.8195272],"altitude":20},{"position":[18.1793712,-65.82],"altitude":20}],"curve":25,"heading":"poi","poi":[18.18,-65.8199527],"poiAltitude":8,"captureMode":"photo","photoInterval":5,"photoSize":"48mp","speed":4}',
    lines: [
      "94.135 s, 336.721 m, 19 fotos, 139 puntos",
      "18.1798451 -65.8204728 30.386 72.600 -21.223 3.996",
      "18.1804492 -65.8200267 50.000 171.115 -39.664 3.995",
      "18.1802415 -65.8195272 42.847 239.162 -33.611 3.996",
      "18.1794412 -65.8198156 20.000 346.869 -10.635 3.996",
      "18.1798787 -65.8200000 20.000 0.000 -9.977 4.177",
    ],
  },
  {
    name: "grabar por partes",
    json: '{"type":"waypoints","id":"w","altitude":30,"gimbalPitch":-20,"points":[{"position":[18.18,-65.82],"altitude":30},{"position":[18.1804492,-65.82],"altitude":30,"action":"videoStart"},{"position":[18.1808085,-65.8196218],"altitude":30},{"position":[18.1804492,-65.8192436],"altitude":30,"action":"photo"},{"position":[18.18,-65.8192436],"altitude":30,"action":"videoStart"},{"position":[18.1796407,-65.8196218],"altitude":50},{"position":[18.1796407,-65.82],"altitude":50}],"curve":10,"heading":"right","speed":8}',
    lines: [
      "76.631 s, 304.028 m, 1 fotos, 75 puntos",
      "18.1805186 -65.8199270 30.000 135.002 -20.000 5.958",
      "18.1804492 -65.8192436 30.000 224.998 -20.000 0.000",
      "18.1797284 -65.8195295 45.261 315.002 -20.000 6.505",
      "18.1798653 -65.8200000 50.000 0.000 -20.000 3.160",
      "18.1800000 -65.8200000 31.209 0.000 -20.000 0.000",
    ],
  },
  {
    name: "video y terreno",
    json: '{"type":"waypoints","id":"w","altitude":30,"gimbalPitch":-20,"points":[{"position":[18.18,-65.82],"altitude":40,"speed":12},{"position":[18.1800898,-65.8185817],"altitude":40,"action":"videoStop"},{"position":[18.1801078,-65.8185817],"altitude":40,"curve":5},{"position":[18.181078,-65.8185817],"altitude":60,"action":"videoStart"},{"position":[18.1811678,-65.8198109],"altitude":60,"curve":50},{"position":[18.180539,-65.8207564],"altitude":45}],"captureMode":"video","terrainFollow":true,"speed":5}',
    lines: [
      "106.394 s, 508.251 m, 0 fotos, 155 puntos",
      "18.1800898 -65.8185817 40.000 86.187 -20.000 0.000",
      "18.1810780 -65.8185817 60.000 338.247 -20.000 0.000",
      "18.1810787 -65.8198390 59.315 252.453 -20.000 4.994",
      "18.1805390 -65.8207564 45.000 153.853 -20.000 0.000",
      "18.1800000 -65.8200000 37.090 126.871 -20.000 0.000",
    ],
  },
];

test("curvas: los mismos números que en la app", () => {
  for (const { name, json, lines } of ROUTES) {
    const plan = read(json);
    const flown = PlanPlanner.plan(plan).items[0].result;
    const timeline = FlightPreview.timeline(plan);
    const states = [0.2, 0.35, 0.5, 0.65, 0.8].map((f) => {
      const s = FlightPreview.at(timeline, timeline.duration * f);
      return [s.position[0].toFixed(7), s.position[1].toFixed(7), ...[s.altitude, s.heading, s.pitch, s.speed].map((v) => v.toFixed(3))].join(" ");
    });
    const head = `${flown.durationSeconds.toFixed(3)} s, ${flown.lengthMeters.toFixed(3)} m, ${flown.photoCount} fotos, ${flown.path.length} puntos`;
    assert.deepEqual([head, ...states], lines, name);
  }
});

test("curvas: subiendo casi derecho, el tiempo es el de la subida", () => {
  // 37 m más arriba y a 5 m de lado: a 2.5 m/s son 15 s. Contando como si frenara en los últimos 5 m salían 22.
  const seconds = flownOf(route([point(0, 20, 20), point(5, 20, 57)], { speed: 8, smooth: true, curve: 5 })).durationSeconds;
  assert.ok(Math.abs(seconds - 17.267) < 0.01, `${seconds}`);
});

test("curvas: en qué puntos pasa sin detenerse", () => {
  const square = [point(0, 0), point(0, 60), point(60, 60), point(60, 0), point(120, 0)];
  const passes = (c) => c.points.map((_, i) => (WaypointRuns.passes(c, i) ? 1 : 0)).join("");
  const tangency = (c, i) => Math.round(WaypointRuns.tangency(c, WaypointRuns.local(c), i) * 10) / 10;
  const change = (i, extra) => square.map((p, k) => (k === i ? { ...p, ...extra } : p));
  assert.equal(passes(route(square)), "00000");
  assert.equal(passes(route(square, { curve: 10 })), "01110");
  // Nunca más de la mitad de los tramos vecinos.
  assert.equal(tangency(route(square, { curve: 50 }), 2), 30);
  assert.equal(tangency(route(square, { curve: 10 }), 2), 10);
  // Un punto con su propia curva, con una acción o con rumbo.
  assert.equal(passes(route(change(2, { curve: 0 }), { curve: 10 })), "01010");
  assert.equal(passes(route(change(2, { curve: 8 }))), "00100");
  assert.equal(passes(route(change(1, { action: "photo" }), { curve: 10 })), "00110");
  assert.equal(passes(route(change(3, { heading: 90 }), { curve: 10 })), "01100");
  assert.equal(passes(route(change(3, { heading: 90 }), { curve: 10, smooth: true })), "01110");
  assert.equal(passes(route(change(3, { heading: 90 }), { curve: 10, heading: "poi", poi: geo(30, 30) })), "01110");
  // Casi derecho pasa; casi de vuelta se detiene; a menos de un metro también.
  assert.equal(passes(route([point(0, 0), point(0, 50), point(0.5, 100)], { curve: 10 })), "010");
  assert.equal(passes(route([point(0, 0), point(0, 50), point(4, 0)], { curve: 10 })), "000");
  assert.equal(passes(route([point(0, 0), point(0, 0.8), point(50, 0.8)], { curve: 10 })), "000");
  // De parada en parada.
  assert.deepEqual(WaypointRuns.runs(route(change(2, { action: "hover" }), { curve: 10 })), [
    { from: 0, to: 2, curved: true },
    { from: 2, to: 4, curved: true },
  ]);
  assert.deepEqual(WaypointRuns.runs(route(square.slice(0, 3))).map((r) => r.curved), [false, false]);
});

test("curvas: la ruta corta la esquina, la altura cambia en el camino y no pasa de la velocidad", () => {
  const c = route([point(0, 0, 20), point(0, 100, 20), point(100, 100, 50)], { curve: 20, speed: 8 });
  const plan = flownOf(c);
  assert.equal(plan.path.length, plan.altitudes.length);
  const corner = Math.min(...plan.path.map((p) => Geo.distance(p, c.points[1].position)));
  assert.ok(corner > 5 && corner < 9, `pasa a ${corner} m de la esquina`);
  assert.ok(plan.lengthMeters < 200 && plan.lengthMeters > 185);
  // Sube de 20 a 50 m después de la esquina, sin saltos.
  plan.altitudes.slice(1).forEach((a, i) => assert.ok(a >= plan.altitudes[i] - 1e-9 && a - plan.altitudes[i] < 3));
  const timeline = FlightPreview.timeline(planOf(c));
  for (let t = 0; t < timeline.duration; t += 0.5) {
    const s = FlightPreview.at(timeline, t);
    if (s.kind === "route") assert.ok(s.speed <= 8 + 1e-9);
  }
});

test("curvas: una misión sin nada de esto se guarda y se calcula igual que antes", () => {
  const c = route([point(0, 0), point(0, 60, 40, { action: "photo" }), point(60, 60, 30, { heading: 45 })], { id: "w" });
  assert.equal(WaypointRuns.flows(c), false);
  const plan = flownOf(c);
  assert.equal(plan.moves, undefined);
  assert.deepEqual(plan.path, c.points.map((p) => p.position));
  const saved = JSON.parse(serializePlan(planOf(c))).components[0];
  assert.deepEqual(Object.keys(saved), ["id", "type", "enabled", "altitude", "terrainFollow", "points", "speed", "heading", "gimbalPitch", "captureMode", "photoInterval", "photoSize"]);
  assert.deepEqual(Object.keys(saved.points[2]), ["position", "altitude", "heading", "action", "hoverSeconds"]);
});

test("curvas: el JSON guarda lo nuevo y un valor raro toma el de siempre", () => {
  const c = route([point(0, 0, 30, { speed: 3, zoom: 1.5 }), point(0, 60, 30, { curve: 0, action: "videoStart" }), point(60, 60)], {
    curve: 12.5, smooth: true, heading: "poi", poi: geo(20, 20), poiAltitude: 4, zoom: 2,
  });
  const text = serializePlan(planOf(c));
  const back = normalizePlan(JSON.parse(text)).components[0];
  assert.deepEqual([back.curve, back.smooth, back.heading, back.poi, back.poiAltitude, back.zoom], [12.5, true, "poi", c.poi, 4, 2]);
  assert.deepEqual(back.points.map((p) => [p.speed, p.curve, p.zoom, p.action]), [[3, null, 1.5, "none"], [null, 0, null, "videoStart"], [null, null, null, "none"]]);
  assert.equal(serializePlan(normalizePlan(JSON.parse(text))), text);
  const odd = read(`{"type":"waypoints","id":"w","points":[{"position":[18.18,-65.82],"altitude":30,"speed":-2,"curve":80,"zoom":9,"action":"bailar"}],"curve":-3,"smooth":"x","heading":"arriba","poi":[1],"poiAltitude":"alto","zoom":0}`).components[0];
  assert.deepEqual([odd.curve, odd.smooth, odd.heading, odd.poi, odd.poiAltitude, odd.zoom], [0, false, "forward", null, null, null]);
  assert.deepEqual([odd.points[0].speed, odd.points[0].curve, odd.points[0].zoom, odd.points[0].action], [null, null, null, "none"]);
});

test("curvas: grabar por partes", () => {
  const c = route([point(0, 0), point(0, 50, 30, { action: "videoStart" }), point(50, 50), point(50, 0, 30, { action: "photo" }), point(100, 0, 30, { action: "videoStart" }), point(100, 50, 30, { action: "videoStop" }), point(150, 50)], { curve: 10 });
  assert.equal(waypointsCaptureMode(c), "video");
  const timeline = FlightPreview.timeline(planOf(c));
  assert.equal(timeline.videos.length, 2);
  // Empieza en el punto 2, la foto del 4 la para; vuelve a empezar en el 5 y para en el 6.
  const at = (t) => FlightPreview.at(timeline, t).position;
  const near = (t, i) => assert.ok(Geo.distance(at(t), c.points[i].position) < 0.5, `${t}: ${at(t)}`);
  near(timeline.videos[0].t0, 1);
  near(timeline.videos[0].t1, 3);
  near(timeline.videos[1].t0, 4);
  near(timeline.videos[1].t1, 5);
  assert.equal(flownOf(c).photoCount, 1);
  // Con todo en video, solo hay un pedazo sin grabar; con fotos cada tantos segundos, no graba.
  const all = FlightPreview.timeline(planOf(route([point(0, 0), point(0, 50, 30, { action: "videoStop" }), point(50, 50, 30, { action: "videoStart" }), point(50, 0)], { captureMode: "video" })));
  assert.equal(all.videos.length, 2);
  // Con todo en video, uno que la para la para también en la vista previa.
  const stopped = FlightPreview.timeline(planOf(route([point(0, 0), point(0, 50, 30, { action: "videoStop" }), point(50, 50)], { captureMode: "video", curve: 10 })));
  assert.equal(stopped.videos.length, 1);
  assert.ok(Geo.distance(FlightPreview.at(stopped, stopped.videos[0].t1).position, geo(0, 50)) < 0.5);
  const timed = route([point(0, 0, 30, { action: "videoStart" }), point(0, 50)], { captureMode: "photo" });
  assert.equal(FlightPreview.timeline(planOf(timed)).videos.length, 0);
  assert.equal(waypointsCaptureMode(timed), "photo");
});

test("curvas: mirar a un punto en la vista previa y en la línea de tiempo", () => {
  const target = geo(30, 30);
  const c = route([point(0, 0, 20), point(0, 60, 40), point(60, 60, 20), point(60, 0, 20)], { curve: 20, heading: "poi", poi: target, poiAltitude: 5, speed: 5 });
  const timeline = FlightPreview.timeline(planOf(c));
  let seen = 0;
  for (let t = 0; t < timeline.duration; t += 0.7) {
    const s = FlightPreview.at(timeline, t);
    if (s.kind !== "route" || s.speed < 0.1) continue;
    seen++;
    assert.ok(Math.abs(((s.heading - Geo.bearing(s.position, target) + 540) % 360) - 180) < 1.5, `rumbo a los ${t} s`);
    const wanted = (-Math.atan2(s.altitude - 5, Geo.distance(s.position, target)) * 180) / Math.PI;
    assert.ok(Math.abs(s.pitch - wanted) < 1.5, `cámara a los ${t} s: ${s.pitch} y ${wanted}`);
  }
  assert.ok(seen > 30);
  assert.ok(FlightActions.of(timeline).heading.some((h) => h.label === "Mira al punto"));
  // Sin poner el punto, mira hacia donde vuela.
  assert.equal(waypointHeading({ ...c, poi: null }, 1), waypointHeading({ ...c, heading: "forward" }, 1));
});

test("curvas: el giro de una foto no es dar la vuelta", () => {
  const labels = (c) => FlightActions.of(FlightPreview.timeline(planOf(c))).heading.map((h) => h.label);
  // Con rumbo propio en el punto de la foto y mirando a un punto.
  const own = route([point(0, 0), point(0, 40, 30, { action: "photo", heading: 90 }), point(40, 40)]);
  assert.ok(!labels(own).includes("Da la vuelta"), labels(own).join(", "));
  const poi = route([point(0, 0, 30, { action: "photo" }), point(0, 40, 30, { action: "photo" }), point(40, 40)], { heading: "poi", poi: geo(30, 30), curve: 10 });
  assert.ok(!labels(poi).includes("Da la vuelta"), labels(poi).join(", "));
  assert.ok(labels(poi).includes("Mira al punto"));
});

test("curvas: el resumen dice cada cuánto toma fotos de verdad", () => {
  const every = (photoSize) => componentSummary(route([point(0, 0), point(0, 50)], { captureMode: "photo", photoInterval: 1, photoSize })).match(/fotos cada (\S+) s/)[1];
  assert.equal(every("48mp"), "5");
  assert.equal(every("12mp"), "2");
});

test("curvas: mover, girar, escalar y duplicar llevan el punto al que mira", () => {
  const c = route([point(0, 0), point(0, 60, 30, { curve: 30 }), point(60, 60), point(60, 0)], { curve: 20, heading: "poi", poi: geo(30, 30) });
  const moved = PlanTransform.apply(planOf(c), { east: 100, north: 0, rotate: 90, scale: 2 }).components[0];
  assert.equal(moved.curve, 40);
  // Como mucho 50 m.
  assert.equal(moved.points[1].curve, 50);
  const before = Geo.distance(c.points[0].position, c.poi);
  assert.ok(Math.abs(Geo.distance(moved.points[0].position, moved.poi) - before * 2) < 0.1);
  const copy = copyComponent(c);
  assert.ok(Math.abs(Geo.distance(copy.points[0].position, copy.poi) - before) < 0.1);
  assert.ok(Geo.distance(copy.poi, c.poi) > 60);
  assert.deepEqual(c.poi, geo(30, 30));
});

test("curvas: al revés, cada tramo sigue con su velocidad y se graba lo mismo", () => {
  const back = WaypointRuns.reversed([point(0, 0, 30, { speed: 2 }), point(0, 50, 30, { action: "videoStart", speed: 4 }), point(50, 50, 30, { action: "videoStop" })]);
  assert.deepEqual(back.map((p) => [p.position, p.speed, p.action]), [[geo(50, 50), 4, "videoStart"], [geo(0, 50), 2, "videoStop"], [geo(0, 0), null, "none"]]);
});

const LITCHI_HEAD =
  "latitude,longitude,altitude(m),heading(deg),curvesize(m),rotationdir,gimbalmode,gimbalpitchangle,actiontype1,actionparam1,actiontype2,actionparam2,altitudemode,speed(m/s),poi_latitude,poi_longitude,poi_altitude(m),poi_altitudemode";

test("curvas: Litchi trae la curva, la velocidad de cada punto, la grabación y el punto de interés", () => {
  const [c] = importLitchiCsv(
    [
      LITCHI_HEAD,
      "18.1800,-65.8200,30,0,0,0,1,0,2,0,-1,0,0,5,18.1805,-65.8195,3,0",
      "18.1810,-65.8200,30,45,15,0,1,0,-1,0,-1,0,0,8,18.1805,-65.8195,3,0",
      "18.1810,-65.8190,40,90,15,0,1,0,-1,0,-1,0,0,0,18.1805,-65.8195,3,0",
      "18.1800,-65.8190,30,180,0,0,1,0,3,0,-1,0,0,5,18.1805,-65.8195,3,0",
    ].join("\n"),
  ).components;
  assert.deepEqual([c.speed, c.curve, c.heading, c.poi, c.poiAltitude, c.smooth], [5, 15, "poi", [18.1805, -65.8195], 3, false]);
  assert.deepEqual(c.points.map((p) => [p.speed, p.curve, p.heading, p.action]), [[null, null, null, "videoStart"], [8, null, null, "none"], [null, null, null, "none"], [null, null, null, "videoStop"]]);
  // Con curvas distintas y puntos de interés distintos.
  const other = importLitchiCsv(
    [
      LITCHI_HEAD,
      "18.1800,-65.8200,30,0,0,0,2,-20,-1,0,-1,0,0,5,18.1805,-65.8195,3,0",
      "18.1810,-65.8200,30,45,15,0,2,-20,-1,0,-1,0,0,5,0,0,0,0",
      "18.1810,-65.8190,40,90,0.2,0,2,-20,-1,0,-1,0,0,5,0,0,0,0",
      "18.1800,-65.8190,30,180,0,0,2,-20,-1,0,-1,0,0,5,0,0,0,0",
    ].join("\n"),
  );
  const d = other.components[0];
  assert.deepEqual([d.curve, d.heading, d.poi, d.smooth], [0, "forward", null, true]);
  assert.deepEqual(d.points.map((p) => [p.curve, p.heading]), [[null, 0], [15, 45], [null, 90], [null, 180]]);
  assert.deepEqual(other.skipped, ["los puntos de interés de Litchi (no son el mismo en todos los puntos)"]);
});

test("curvas: una ruta de DJI trae la velocidad y la curva de cada punto", () => {
  const placemark = (i, lat, speed, mode, damping) =>
    `<Placemark><Point><coordinates>-65.82,${lat}</coordinates></Point><wpml:index>${i}</wpml:index><wpml:executeHeight>40</wpml:executeHeight><wpml:waypointSpeed>${speed}</wpml:waypointSpeed>
     <wpml:waypointTurnParam><wpml:waypointTurnMode>${mode}</wpml:waypointTurnMode><wpml:waypointTurnDampingDist>${damping}</wpml:waypointTurnDampingDist></wpml:waypointTurnParam></Placemark>`;
  const [c] = importKml(`<kml xmlns:wpml="http://www.dji.com/wpmz/1.0.2"><Document><Folder><wpml:autoFlightSpeed>5</wpml:autoFlightSpeed>
    ${placemark(0, 18.18, 5, "toPointAndStopWithDiscontinuityCurvature", 0)}
    ${placemark(1, 18.181, 7.5, "coordinateTurn", 12)}
    ${placemark(2, 18.182, 5, "toPointAndPassWithContinuityCurvature", 0)}
    ${placemark(3, 18.183, 5, "coordinateTurn", 0.2)}
    ${placemark(4, 18.184, 2, "toPointAndStopWithDiscontinuityCurvature", 0)}
    </Folder></Document></kml>`).components;
  assert.equal(c.speed, 5);
  assert.deepEqual(c.points.map((p) => [p.speed, p.curve]), [[null, null], [7.5, 12], [null, 5], [null, null], [null, null]]);
});

test("curvas: a Dronelink van el rumbo y la cámara hacia el punto, y se dice lo que no pasa", () => {
  const c = route([point(0, 0, 20), point(0, 60, 20, { speed: 2 }), point(60, 60, 20, { action: "videoStart" }), point(60, 0, 20)], { curve: 20, heading: "poi", poi: geo(30, 0), poiAltitude: 0, zoom: 2 });
  const { json, notes } = exportDronelink(planOf(c), home);
  assert.deepEqual(notes, [
    "Waypoints: no pasa a Dronelink: las curvas, la velocidad de cada punto, el zoom, empezar y parar de grabar.",
    "Waypoints: Dronelink mira al punto en cada waypoint y, entre uno y otro, va girando poco a poco.",
  ]);
  const text = JSON.stringify(json);
  const [first] = [...text.matchAll(/"droneOrientation":\{"type":"Orientation3Optional","z":([-\d.]+),"zReference":"north"/g)];
  assert.ok(Math.abs(Number(first[1]) - Math.PI / 2) < 0.01, `mira al este: ${first[1]}`);
});

test("curvas: el 3D, el KML y el GeoJSON llevan el punto y la ruta en curva", () => {
  const c = route([point(0, 0), point(0, 60), point(60, 60)], { curve: 20, heading: "poi", poi: geo(30, 30), poiAltitude: 6 });
  const plan = planOf(c);
  assert.deepEqual(Scene3d.of(plan, FlightPreview.timeline(plan)).shapes, [{ type: "pole", position: c.poi, top: 6 }]);
  const kml = exportKml(plan);
  assert.match(kml, /punto al que mira/);
  assert.ok(kml.match(/<name>Waypoints 1<\/name><styleUrl>#route[\s\S]*?<coordinates>([^<]*)/)[1].trim().split(/\s+/).length > 20);
  const features = JSON.parse(exportGeoJson(plan)).features;
  assert.ok(features.some((f) => f.properties.type === "poi"));
  assert.equal(features[0].geometry.coordinates.length, 3);
  // Siguiendo el terreno, la altura sobre el suelo es la de la ruta de verdad.
  const flown = flownOf(c);
  assert.equal(TerrainFollow.aglAlong(c, flown.path, flown).length, flown.path.length);
});

test("curvas: comando de zoom y los textos del editor", () => {
  assert.equal(newCommand("zoom").value, 1);
  const plan = normalizePlan(JSON.parse(serializePlan(planOf(newCommandsComponent(home, [newCommand("zoom", 2.5)])))));
  assert.deepEqual(plan.components[0].commands, [{ type: "zoom", value: 2.5 }]);
  const c = route([point(0, 0, 30, { speed: 5 }), point(0, 10), point(60, 10, 30, { action: "photo" }), point(60, 60, 30, { heading: 10 }), point(60, 0, 30, { zoom: 2 })], { curve: 10 });
  assert.equal(componentSummary(c), "30 m · 5 puntos · 1 con foto · en curva");
  assert.deepEqual(c.points.map((_, i) => WaypointTexts.card(c, i)), [["sale a 18 km/h"], ["en curva"], [], [], ["zoom 2x"]]);
  assert.equal(WaypointTexts.curve(c, 1), "Vacía: la del recorrido (10 m). Un tramo es corto: la curva empieza a 5 m y pasa sin detenerse");
  assert.equal(WaypointTexts.curve(c, 2), "Vacía: la del recorrido (10 m). Aquí se detiene por lo que hace al llegar");
  assert.equal(WaypointTexts.curve(c, 3), "Vacía: la del recorrido (10 m). Aquí se detiene a girar a su rumbo. Con «Giro y cámara graduales» pasa sin detenerse");
  assert.equal(WaypointTexts.curves(c), "Empieza la curva 10 m antes de cada punto, por adentro. La altura va cambiando poco a poco en el camino. Pasa 1 punto sin detenerse y se detiene en los demás");
});

test("un punto dice lo que hace de verdad al llegar: con fotos mientras vuela no graba, y en video no toma fotos", () => {
  const points = ["photo", "videoStart", "videoStop", "hover", "none"].map((action, i) => point(0, 30 * i, 30, { action }));
  const c = route(points);
  const arrivals = (c) => points.map((_, i) => WaypointTexts.arrival(c, i));
  const hyperlapse = { ...c };
  Hyperlapse.choose(hyperlapse, "hyperlapse");
  assert.deepEqual(arrivals(c), ["foto", "empieza a grabar", "para de grabar", "espera 3 s", null]);
  assert.deepEqual(arrivals({ ...c, captureMode: "photo" }), ["foto", null, null, "espera 3 s", null]);
  assert.deepEqual(arrivals(hyperlapse), ["foto", null, null, "espera 3 s", null]);
  assert.deepEqual(arrivals({ ...c, captureMode: "video" }), [null, "empieza a grabar", "para de grabar", "espera 3 s", null]);
  // El informe dice lo mismo: en un hyperlapse no hay video.
  const capture = (c) => /Video| y video/.test(JSON.stringify(MissionReport.of(planOf(c))));
  assert.equal(capture(c), true);
  assert.equal(capture(hyperlapse), false);
});

test("la vista previa lleva el zoom, y con zoom una foto cubre menos suelo", () => {
  const plan = planOf(route([point(0, 0), point(0, 60, 30, { zoom: 2 }), point(60, 60)], { gimbalPitch: -90 }));
  const timeline = FlightPreview.timeline(plan);
  const zooms = (kind) => [...new Set(timeline.segments.filter((s) => s.kind === kind).map((s) => s.zoom))];
  assert.deepEqual(zooms("route"), [1, 2]);
  assert.deepEqual(zooms("transit"), [1]);
  const close = timeline.segments.findLast((s) => s.kind === "route");
  assert.match(FlightPreview.stats(timeline, FlightPreview.at(timeline, (close.t0 + close.t1) / 2)), /zoom 2x$/);
  assert.doesNotMatch(FlightPreview.stats(timeline, FlightPreview.at(timeline, timeline.segments.find((s) => s.kind === "route").t0)), /zoom/);
  // Hacia el punto 2 va sin zoom: lo pone al llegar.
  assert.equal(timeline.segments.find((s) => s.kind === "route").zoom, 1);

  // Lo que deja un comando sigue hasta que otro componente capture algo.
  const command = newCommandsComponent(home, [newCommand("zoom", 3)]);
  const after = (next) => FlightPreview.timeline(planOf(command, next)).segments.findLast((s) => s.component === next).zoom;
  assert.equal(after(route([point(30, 0), point(60, 0)])), 3);
  assert.equal(after(newPhotoComponent(geo(30, 0))), 1);

  const target = geo(12, 0);
  const seen = (zoom) => GroundControl.photos(planOf(route([point(0, 0, 30, { action: "photo" }), point(0, 5)], { gimbalPitch: -90, zoom })), target).seen;
  assert.equal(seen(null), 1);
  assert.equal(seen(2), 0);
});
