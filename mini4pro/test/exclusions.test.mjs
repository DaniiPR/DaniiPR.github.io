// Zonas excluidas de un mapa: la ruta las rodea, con los mismos números que ExclusionsTest.kt.
//   node --test mini4pro/test/
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  Exclusions,
  FlightPreview,
  Geo,
  MapPlanner,
  MissionSplit,
  PhotoCoverage,
  PhotoPoints,
  PlanPlanner,
  PlanTransform,
  Scene3d,
  TerrainFollow,
  ZonePlanner,
  copyComponent,
  exportDronelink,
  exportGeoJson,
  exportKml,
  importKml,
  newMapComponent,
  newPlan,
  newZoneComponent,
  normalizeComponent,
  normalizePlan,
  projection,
  serializePlan,
} from "../planner.js";
import { centeredPhotos, coveredArea, minimumPiece } from "../exclusions.js";

const near = (actual, expected, tolerance, message = "") =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${message}: ${actual}, se esperaba ${expected} ± ${tolerance}`);

const pr = projection([18.18, -65.82]);
const at = (x, y) => pr.toGeo({ x, y });
const local = (points) => points.map(pr.toLocal);
const rect = (x0, y0, x1, y1) => [at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1)];

/** Un mapa de 200 × 150 m a 40 m de altura, con líneas de sur a norte. */
const map = (exclusions = [], changes = {}) => ({ ...newMapComponent(rect(-100, -75, 100, 75)), id: "m", altitude: 40, exclusions, ...changes });
const FROM = at(-150, -100);
const CENTER = [rect(-25, -20, 25, 20)];
const L_SHAPE = [[at(-50, -40), at(40, -40), at(40, -10), at(-20, -10), at(-20, 45), at(-50, 45)]];
const RING = [rect(-60, -50, 60, -40), rect(-60, 40, 60, 50), rect(-60, -50, -50, 50), rect(50, -50, 60, 50)];
const circle = () => newZoneComponent("circle", [at(10, 5), at(40, 5)]);

/** Lo más cerca (m) que pasa la ruta de los polígonos; negativo si entra. Aparte de lo que usa el planificador. */
function closest(path, polygons) {
  const inside = (polygon, p) => {
    let hit = false;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
      const a = polygon[i];
      const b = polygon[j];
      if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) hit = !hit;
    }
    return hit;
  };
  const toSegment = (p, a, b) => {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy)));
    return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
  };
  const points = local(path);
  let best = Infinity;
  for (let i = 1; i < points.length; i++) {
    const steps = Math.max(1, Math.ceil(Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y)));
    for (let k = 0; k <= steps; k++) {
      const p = { x: points[i - 1].x + ((points[i].x - points[i - 1].x) * k) / steps, y: points[i - 1].y + ((points[i].y - points[i - 1].y) * k) / steps };
      for (const polygon of polygons) {
        const d = Math.min(...polygon.map((a, j) => toSegment(p, a, polygon[(j + 1) % polygon.length])));
        best = Math.min(best, inside(polygon, p) ? -d : d);
      }
    }
  }
  return best;
}

// Los mismos casos y números que en ExclusionsTest.kt: líneas, puntos de rodeo, fotos, metros,
// segundos, hectáreas y pedazos encerrados.
const CASES = [
  ["sin zonas", map(), 12, 0, 168, 1987.32, 974.43, 3.0, 0],
  ["una en el centro", map(CENTER), 16, 1, 152, 1987.92, 963.96, 2.8, 0],
  ["dos", map([rect(-70, 10, -40, 40), rect(20, -50, 60, -10)]), 17, 2, 153, 2206.9, 995.86, 2.75, 0],
  ["parte el área en dos", map([rect(-15, -90, 15, 90)]), 10, 2, 140, 1735.93, 832.33, 2.55, 0],
  ["en L", map(L_SHAPE), 17, 1, 143, 1990.73, 935.12, 2.565, 0],
  ["un pedazo encerrado", map(RING), 20, 1, 104, 1409.87, 708.69, 2.6, 6],
  ["cruzado", map(CENTER, { pattern: "grid" }), 28, 2, 308, 3924.72, 1889.48, 2.8, 0],
  ["fotos en los cruces", map(CENTER, { pattern: "grid", gridPhotos: true }), 28, 2, 274, 3924.72, 2257.89, 2.8, 0],
  ["oblicuo", map(CENTER, { pattern: "oblique" }), 68, 5, 670, 9223.48, 4083.79, 2.8, 0],
  ["prioridad por tiempo", map(CENTER, { capturePriority: "time" }), 16, 1, 152, 1987.92, 963.96, 2.8, 0],
];

for (const [name, component, lines, corners, photos, meters, seconds, hectares, unreached] of CASES) {
  test(`zonas excluidas: ${name}`, () => {
    const plan = MapPlanner.plan(component, FROM);
    assert.equal(plan.legs.length, lines);
    assert.equal(plan.legs.reduce((sum, leg) => sum + (leg.via ?? []).length, 0), corners);
    assert.equal(plan.photoCount, photos);
    near(plan.lengthMeters, meters, 0.01, "largo");
    near(plan.durationSeconds, seconds, 0.01, "tiempo");
    near(plan.areaHectares, hectares, 1e-4, "hectáreas");
    assert.equal(plan.unreached, unreached);
    assert.equal(plan.cut, component.exclusions.length > 0);
    // Cada parte del camino con su tiempo, y cada foto con el suyo.
    assert.equal(plan.segmentSeconds.length, plan.path.length - 1);
    assert.equal(plan.turnSeconds.length, plan.legs.length);
    assert.equal(plan.photoSeconds.length, plan.positions);
    if (!plan.cut) return;
    const zones = component.exclusions.map(local);
    assert.ok(closest(plan.path, zones) >= 2.49, `pasa a ${closest(plan.path, zones)} m`);
    for (const leg of plan.legs) near(Math.min(closest([leg.start, leg.end], zones), 3), 3, 0.01, "la línea termina a 3 m");
    assert.equal(plan.byTime, false);
    assert.ok(PhotoPoints.of(component, plan).every((photo) => closest([photo.position, photo.position], zones) >= 2.99));
  });
}

test("zonas excluidas por tiempo: lo que solo vale por distancia (AEB, frenar en cada foto) sigue sin contar", () => {
  const plan = MapPlanner.plan(map(CENTER, { capturePriority: "time", photoType: "aeb3", captureSpeed: 1 }), FROM);
  assert.equal(plan.photoCount, 152);
  assert.equal(plan.captureSpeed, null);
  near(plan.durationSeconds, 963.96, 0.01, "tiempo");
});

test("zonas excluidas: si no tocan la ruta, el mapa sale igual que sin ellas", () => {
  for (const changes of [{}, { capturePriority: "time" }, { pattern: "grid", gridPhotos: true }, { pattern: "oblique" }]) {
    const plain = MapPlanner.plan(map([], changes), FROM);
    // Fuera del área, a medio dibujar o sin área: no cambian nada.
    for (const exclusions of [[rect(300, 300, 340, 340)], [[at(0, 0), at(10, 0)]], [[at(0, 0), at(10, 0), at(20, 0)]]]) {
      assert.deepEqual(MapPlanner.plan(map(exclusions, changes), FROM), plain);
    }
  }
});

test("zonas excluidas: si tapan todo el mapa no hay ruta, y se dice", () => {
  const plan = { ...newPlan("Z", [map([rect(-120, -90, 120, 90)])]), takeoff: FROM };
  const result = PlanPlanner.plan(plan);
  assert.equal(result.items[0].result, null);
  assert.equal(result.flown, 0);
  assert.deepEqual(Exclusions.warnings(result).map((w) => w.message), ["Mapa 1 no se vuela: sus zonas excluidas lo tapan entero"]);
  assert.deepEqual(ZonePlanner.violations(plan, result), []);
});

test("zonas excluidas: un pedazo encerrado se avisa", () => {
  const result = PlanPlanner.plan({ ...newPlan("Z", [map(RING)]), takeoff: FROM });
  assert.deepEqual(
    Exclusions.warnings(result).map((w) => w.message),
    ["Mapa 1: 6 pedazos de línea quedan encerrados entre zonas excluidas y no se vuelan"],
  );
});

test("zonas excluidas: empezar en un rincón encerrado no deja sin volar lo demás", () => {
  const plan = MapPlanner.plan(map(RING, { start: at(0, 0) }), FROM);
  assert.equal(plan.legs.length, 20);
  assert.equal(plan.unreached, 6);
});

test("zonas excluidas: empieza en la esquina más cercana a donde se pide", () => {
  const start = pr.toLocal(MapPlanner.plan(map(CENTER, { start: at(100, 75) }), FROM).legs[0].start);
  near(start.x, 94.78, 0.01);
  near(start.y, 75, 0.01);
});

test("zona restringida dentro de un mapa: cuenta como excluida y ya no bloquea la misión", () => {
  const plan = { ...newPlan("Z", [map(), circle()]), takeoff: FROM, finishAction: "HOVER" };
  const result = PlanPlanner.plan(plan);
  const route = result.items[0].result;
  assert.equal(route.legs.length, 15);
  assert.equal(route.photoCount, 153);
  near(route.lengthMeters, 2014.49, 0.01);
  near(route.durationSeconds, 971.68, 0.01);
  near(route.areaHectares, 2.7176, 1e-4);
  assert.deepEqual(ZonePlanner.violations(plan, result), []);
  // Suelto da lo mismo que dentro de la misión.
  assert.equal(MapPlanner.plan(plan.components[0], FROM).lengthMeters, route.lengthMeters);
  // Más baja que el mapa no cuenta; siguiendo el terreno cuentan todas; apagada, ninguna.
  const lines = (component, zone) => PlanPlanner.plan({ ...plan, components: [component, zone] }).items[0].result.legs.length;
  assert.equal(lines(map(), { ...circle(), maxAltitude: 30 }), 12);
  assert.equal(lines(map([], { terrainFollow: true }), { ...circle(), maxAltitude: 30 }), 15);
  assert.equal(lines(map(), { ...circle(), enabled: false }), 12);
  // La que empieza a cierta altura, por debajo del mapa, se rodea igual.
  const raised = PlanPlanner.plan({ ...plan, components: [map(), { ...circle(), minAltitude: 10 }] }).items[0].result;
  assert.deepEqual(raised.path, route.path);
  // No se guarda en el mapa: es de la misión.
  assert.ok(!serializePlan(plan).includes("avoid"));
  assert.equal(normalizeComponent({ ...map(), avoid: [circle()] }).avoid, undefined);
});

test("un mapa entero dentro de una zona restringida sigue avisando", () => {
  const zone = newZoneComponent("polygon", rect(-150, -120, 150, 120));
  const plan = { ...newPlan("Z", [map(), zone]), takeoff: at(0, 200), finishAction: "HOVER" };
  assert.deepEqual(
    ZonePlanner.violations(plan, PlanPlanner.plan(plan)).map((v) => v.message),
    ["Mapa 1 no se vuela: queda dentro de «Zona restringida 2»"],
  );
  assert.deepEqual(Exclusions.warnings(PlanPlanner.plan(plan)), []);
});

test("zonas excluidas: el formato solo guarda las que hay y lee lo que entiende", () => {
  assert.ok(!serializePlan(newPlan("Z", [map()])).includes("exclusions"));
  // Una a medio dibujar se guarda, aunque no cuente.
  const plan = normalizePlan({ ...newPlan("Z", [map([CENTER[0], [at(1, 2)]])]) });
  const back = normalizePlan(JSON.parse(serializePlan(plan)));
  assert.deepEqual(back, plan);
  assert.equal(back.components[0].exclusions.length, 2);
  const messy = normalizeComponent({ ...map(), exclusions: ["x", null, [], [[18.18, -65.82], "no", [1]], CENTER[0]] });
  assert.deepEqual(messy.exclusions, [[[18.18, -65.82]], CENTER[0]]);
  assert.deepEqual(normalizeComponent({ ...map(), exclusions: "nada" }).exclusions, []);
});

test("zonas excluidas: la vista previa va por el mismo camino y tarda lo mismo", () => {
  const plan = { ...newPlan("Z", [map(L_SHAPE)]), takeoff: FROM, finishAction: "HOVER" };
  const result = PlanPlanner.plan(plan);
  const timeline = FlightPreview.timeline(plan);
  near(timeline.duration, result.durationSeconds, 1e-6);
  assert.equal(timeline.shots.length, 143);
  const flown = timeline.segments.filter((segment) => segment.kind !== "transit");
  for (let i = 1; i < flown.length; i++) near(Geo.distance(flown[i - 1].to.position, flown[i].from.position), 0, 1e-6, "sin saltos");
  assert.ok(closest(flown.flatMap((s) => [s.from.position, s.to.position]), L_SHAPE.map(local)) >= 2.49);
  assert.equal(Scene3d.of(plan, timeline).shapes.filter((shape) => shape.type === "exclusion").length, 1);
});

test("zonas excluidas: se mueven con el mapa al girarlo y al copiarlo", () => {
  const plan = normalizePlan({ ...newPlan("Z", [map(CENTER)]), takeoff: FROM });
  const moved = PlanTransform.apply(plan, { east: 500, rotate: 90 }).components[0];
  const corner = pr.toLocal(moved.exclusions[0][0]);
  near(corner.x, 480, 0.05);
  near(corner.y, 25, 0.05);
  const copy = copyComponent(plan.components[0]);
  near(pr.toLocal(copy.exclusions[0][0]).x, 185, 0.05);
  near(MapPlanner.plan(copy).areaHectares, 2.8, 1e-3);
});

test("zonas excluidas: al dividir el mapa cada parte las rodea", () => {
  const parts = MissionSplit.splitMap(map(CENTER), 3);
  assert.equal(parts.length, 3);
  for (const part of parts) assert.ok(closest(MapPlanner.plan(part).path, CENTER.map(local)) >= 2.49);
  near(parts.reduce((sum, part) => sum + MapPlanner.plan(part).areaHectares, 0), 2.8, 0.01);
  // Una parte que queda entera dentro de una zona no va.
  assert.equal(MissionSplit.splitMap(map([rect(-20, -90, 120, 90)]), 3).length, 2);
});

test("zonas excluidas: por donde no vuela no faltan fotos", () => {
  const plan = { ...newPlan("Z", [map(CENTER)]), takeoff: FROM };
  const planned = PhotoCoverage.plannedPhotos(FlightPreview.timeline(plan));
  const check = PhotoCoverage.check(plan, planned).maps[0];
  assert.equal(check.regions.length, 0);
  near((check.cells * check.cell ** 2) / 10000, 2.8, 0.03);
  // Para repetir un hueco van también las zonas: las excluidas del mapa y las restringidas de la misión.
  const both = { ...plan, components: [map(CENTER), newZoneComponent("polygon", rect(60, 40, 70, 50))] };
  const refly = PhotoCoverage.reflyPlan(both, PhotoCoverage.check(both, []));
  assert.equal(refly.components[0].exclusions.length, 1);
  assert.equal(refly.components.at(-1).type, "zone");
});

test("zonas excluidas: huecos en KML y GeoJSON, y nota para Dronelink", () => {
  // La de adentro es un hueco del área; la que se sale, un polígono aparte.
  const plan = normalizePlan({ ...newPlan("Z", [map([CENTER[0], rect(80, 50, 130, 100)])]), takeoff: FROM });
  const geo = JSON.parse(exportGeoJson(plan));
  assert.equal(geo.features[0].geometry.coordinates.length, 2);
  assert.equal(geo.features.filter((f) => f.properties.type === "exclusion").length, 1);
  const kml = exportKml(plan);
  assert.equal(kml.match(/<innerBoundaryIs>/g).length, 1);
  assert.deepEqual(importKml(kml).plan, plan);
  // Sin los datos de la app, el hueco del polígono vuelve como zona excluida.
  const foreign = importKml(kml.replace(/<ExtendedData>[\s\S]*?<\/ExtendedData>/, "").replace(/<LineString>[\s\S]*?<\/LineString>/g, ""));
  assert.equal(foreign.components[0].exclusions.length, 1);
  near(Geo.area(foreign.components[0].exclusions[0]), 2000, 1);
  assert.ok(exportDronelink(plan).notes.some((note) => /zonas excluidas/.test(note)));
});

test("zonas excluidas: siguiendo el terreno, los rodeos también van sobre el suelo", () => {
  const component = map(L_SHAPE, { terrainFollow: true });
  const route = MapPlanner.plan(component, FROM);
  // Una loma que sube 1 m cada 10 m hacia el este.
  const hill = { elevation: (p) => 100 + pr.toLocal(p).x / 10 };
  const ground = TerrainFollow.reference(hill, hill.elevation(FROM));
  const heights = TerrainFollow.alongRoute(ground, route.path, TerrainFollow.aglAlong(component, route.path));
  const corner = route.legs.find((leg) => leg.via?.length).via[0];
  const there = heights.find((point) => Geo.distance(point.position, corner) < 0.01);
  near(there.altitude, 40 + (pr.toLocal(corner).x + 150) / 10, 0.01);
});

test("zonas excluidas: rodeando con poco margen, los trozos de en medio también dejan sitio", () => {
  // Con 3 m en las esquinas, los trozos de en medio tampoco pasan a menos de 2.5 m: antes les bastaba 1.5.
  const zone = (...points) => newZoneComponent("polygon", points.map(([x, y]) => at(x, y)));
  const zones = [zone([-28, -26], [-8, -20], [-6, -2], [-26, -2]), zone([-12, 2], [0, -5], [4, 18], [-20, 16])];
  const from = { x: -50, y: -10 };
  const to = { x: 50, y: 9 };
  const via = ZonePlanner.route(ZonePlanner.areas(zones, pr), from, to, 0, 0, 3, 2.5);
  assert.deepEqual(via.map((p) => [Math.round(p.x * 100) / 100, Math.round(p.y * 100) / 100]), [[-23.24, 18.74], [6.74, 21.24]]);
  assert.ok(closest([from, ...via, to].map(pr.toGeo), zones.map((z) => local(z.boundary))) >= 2.49);
});

test("zonas excluidas: las cuentas", () => {
  // Fotos centradas en el pedazo: nunca falta más de media separación en las puntas.
  assert.deepEqual(centeredPhotos(10, 4), [0.1, 0.5, 0.9]);
  assert.deepEqual(centeredPhotos(3, 10), [0.5]);
  assert.equal(minimumPiece(10), 3);
  assert.equal(minimumPiece(2), 1);
  // Dos cuadros de 10 × 10 encimados en 5 × 10, uno saliéndose del área.
  const box = (x0, y0, x1, y1) => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
  near(coveredArea(box(0, 0, 100, 100), [box(10, 10, 20, 20), box(15, 10, 25, 20), box(95, 95, 110, 110)]), 175, 1e-9);
});

test("zonas excluidas: con cien zonas también se planifica enseguida", () => {
  // Diez por diez zonas de 20 × 20 m, cada 90 m, en un mapa de 900 × 900 m.
  const boxes = Array.from({ length: 100 }, (_, i) => {
    const [x, y] = [(i % 10) * 90 - 440, Math.floor(i / 10) * 90 - 440];
    return rect(x, y, x + 20, y + 20);
  });
  const component = map([], { boundary: rect(-450, -450, 450, 450), altitude: 60 });
  const plan = { ...newPlan("Finca", [component, ...boxes.map((box) => newZoneComponent("polygon", box))]), takeoff: at(-470, -470) };
  const started = performance.now();
  const result = PlanPlanner.plan(plan);
  // Antes no acababa; en una computadora lenta son unos pocos segundos.
  assert.ok(performance.now() - started < 20000);
  const route = result.items[0].result;
  assert.deepEqual([route.legs.length, route.legs.reduce((sum, leg) => sum + (leg.via?.length ?? 0), 0), route.photoCount, route.unreached], [135, 181, 1900, 0]);
  near(route.lengthMeters, 37673.876, 0.01);
  near(route.durationSeconds, 13232.047, 0.01);
  assert.ok(closest(route.path, boxes.map(local)) > 1.4);
});

test("rodear una zona muy larga: el camino más corto aunque dé una vuelta grande", () => {
  // Dos muros de 600 y 2000 m, uno detrás del otro, que se pasan por lados distintos.
  const areas = ZonePlanner.areas([rect(-100, 0, 500, 10), rect(-1900, 60, 100, 70)].map((box) => newZoneComponent("polygon", box)), pr);
  const known = new Map();
  const go = (from, to) => {
    const via = ZonePlanner.route(areas, from, to, 0, 100, 10, 0, known);
    // Preguntar otra vez por las mismas zonas da lo mismo que empezar de nuevo.
    assert.deepEqual(via, ZonePlanner.route(areas, from, to, 0, 100));
    return via.map((p) => [Math.round(p.x * 100) / 100, Math.round(p.y * 100) / 100]);
  };
  assert.deepEqual(go({ x: 0, y: -20 }, { x: 0, y: 90 }), [[-110, -10], [-110, 20], [110, 50], [110, 80]]);
  assert.deepEqual(go({ x: 0, y: -20 }, { x: -900, y: 100 }), [[-110, -10], [-110, 20], [110, 50], [110, 80]]);
  assert.deepEqual(go({ x: 450, y: -20 }, { x: 450, y: 30 }), [[510, -10], [510, 20]]);
});
