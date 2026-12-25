// Los puntos de control: el componente y sus cálculos, con los mismos números que GroundControlTest.kt.
// Correr con: node --test mini4pro/test/ground-control.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  FlightPreview, Geo, MissionParts, MissionSplit, PhotoCoverage, PlanPlanner, PlanTransform, Scene3d, cameraFor, componentName, componentPoints, componentSummary,
  copyComponent, exportDronelink, exportGeoJson, exportGpx, exportKml, importKml, newControlPoint, newCorridorComponent, newFacadeComponent, newGcpComponent,
  newMapComponent, newOrbitComponent, newPanoComponent, newPhotoComponent, newPlan, newZoneComponent, nextControlName, normalizePlan, planPoints, projection, serializePlan, summary, takeoffOf,
} from "../planner.js";
import { GroundControl } from "../ground-control.js";

const pr = projection([18.2208, -66.5901]);
const geo = (x, y) => pr.toGeo({ x, y }).map((v) => Math.round(v * 1e7) / 1e7);
const near = (actual, expected, tolerance, text = "") => assert.ok(Math.abs(actual - expected) <= tolerance, `${text}: ${actual} y no ${expected}`);
/** Dónde quedó cada punto, en metros desde la esquina del lote. */
const meters = (points) => points.map((p) => [pr.toLocal(p.position).x, pr.toLocal(p.position).y].map((v) => Math.round(v * 10) / 10));

/** Un lote de 200 × 150 m (3 ha) a 30 m de altura. */
const lot = () => newMapComponent([geo(0, 0), geo(200, 0), geo(200, 150), geo(0, 150)]);
const points = () => [
  newControlPoint("GCP1", [18.220833333, -66.590149111], { elevation: 100.5, target: 5 }),
  newControlPoint("GCP2", [18.221833333, -66.589149111], { check: true }),
];

test("se guarda con sus puntos y nada más, y vuelve igual", () => {
  const plan = newPlan("Finca", [lot(), newGcpComponent(points())]);
  const json = JSON.parse(serializePlan(plan)).components[1];
  assert.deepEqual(json, {
    id: plan.components[1].id,
    type: "gcp",
    enabled: true,
    points: [
      { name: "GCP1", position: [18.220833333, -66.590149111], elevation: 100.5, check: false, target: 5 },
      { name: "GCP2", position: [18.221833333, -66.589149111], check: true },
    ],
  });
  const back = normalizePlan(JSON.parse(serializePlan(plan))).components[1];
  assert.deepEqual(back.points, points());
  assert.equal(componentName(back), "Puntos de control");
  assert.equal(componentSummary(back), "1 de control · 1 de comprobación");
  assert.equal(componentSummary(newGcpComponent()), "sin puntos");
  // Lo raro no rompe la misión.
  const odd = normalizePlan({
    id: "x",
    components: [{ type: "gcp", altitude: 0, captureMode: "none", points: [null, { name: "sin sitio" }, { position: [18.2, -66.5], target: 162, elevation: "alta", check: "sí" }, { name: " B ", position: [18.2, -66.5], target: 161 }] }],
  }).components[0];
  assert.deepEqual(odd.points, [newControlPoint("GCP3", [18.2, -66.5]), newControlPoint("B", [18.2, -66.5], { target: 161 })]);
  assert.ok(!("altitude" in odd) && !("captureMode" in odd));
  assert.equal(nextControlName(back.points), "GCP3");
  assert.equal(nextControlName([newControlPoint("GCP2", [18.2, -66.5])]), "GCP3");
});

test("no se vuelan: la ruta, el tiempo, las fotos y el despegue son los de siempre", () => {
  const map = lot();
  const alone = PlanPlanner.plan(newPlan("Sola", [map]));
  const both = PlanPlanner.plan(newPlan("Con puntos", [newGcpComponent(points()), map]));
  for (const key of ["durationSeconds", "lengthMeters", "photoCount", "flown"]) assert.equal(both[key], alone[key], key);
  assert.deepEqual(both.takeoff, alone.takeoff);
  assert.equal(takeoffOf(newPlan("Solo puntos", [newGcpComponent(points())])), null);
  assert.equal(summary(newPlan("Solo puntos", [newGcpComponent(points())])), "Puntos de control · sin área todavía");
  const plan = newPlan("Con puntos", [newGcpComponent(points()), map]);
  // Volar solo una parte o dividir la misión no los quita.
  assert.equal(MissionParts.restrict(plan, [map.id]).components[0].enabled, true);
  assert.equal(MissionParts.flyable(plan).length, 1);
  const split = MissionSplit.splitPlan(plan, alone.durationSeconds * 0.7);
  assert.ok(split.plans.length > 1);
  for (const part of split.plans) assert.equal(part.components[0].type, "gcp");
});

test("uno mal copiado, que cae lejos, no cambia el encuadre ni el suelo que se baja", () => {
  const map = lot();
  const far = newGcpComponent([newControlPoint("GCP1", [18.4, -67.1])]);
  assert.deepEqual(planPoints(newPlan("Con uno lejos", [far, map])), planPoints(newPlan("Sola", [map])));
  // Si la misión no tiene nada más, el mapa va a los puntos.
  assert.deepEqual(planPoints(newPlan("Solo puntos", [far])), [[18.4, -67.1]]);
});

test("mover la misión mueve los puntos, y la copia va al lado", () => {
  const plan = newPlan("Mover", [newGcpComponent(points())]);
  const moved = PlanTransform.apply(plan, { east: 10, north: -5 }).components[0].points;
  near(Geo.distance(moved[0].position, plan.components[0].points[0].position), Math.hypot(10, 5), 0.02);
  assert.deepEqual(moved.map((p) => p.position), [[18.220788417, -66.590054538], [18.221788417, -66.589054538]]);
  assert.deepEqual({ ...moved[0], position: null }, { ...points()[0], position: null });
  // Dejarla donde está no cambia ni un decimal.
  assert.deepEqual(PlanTransform.apply(plan, {}).components[0].points, points());
  const copy = copyComponent(plan.components[0]);
  assert.notEqual(copy.id, plan.components[0].id);
  assert.ok(Math.min(...componentPoints(copy).map((p) => p[1])) > Math.max(...componentPoints(plan.components[0]).map((p) => p[1])));
});

test("en GPX, GeoJSON y KML salen con su nombre; a Dronelink no pasan", () => {
  const plan = newPlan("Finca", [lot(), newGcpComponent(points())]);
  assert.ok(exportGpx(plan).includes('<wpt lat="18.220833333" lon="-66.590149111"><name>GCP1</name></wpt>'));
  const features = JSON.parse(exportGeoJson(plan)).features.filter((f) => f.properties.type === "gcp");
  assert.deepEqual(features, [
    { type: "Feature", geometry: { type: "Point", coordinates: [-66.590149111, 18.220833333] }, properties: { name: "GCP1", type: "gcp", index: 2, elevation: 100.5, check: false, target: 5 } },
    { type: "Feature", geometry: { type: "Point", coordinates: [-66.589149111, 18.221833333] }, properties: { name: "GCP2", type: "gcp", index: 2, check: true } },
  ]);
  const kml = exportKml(plan);
  assert.ok(kml.includes("<name>GCP1</name>") && kml.includes("<name>GCP2 · comprobación</name>") && kml.includes("-66.590149111,18.220833333,0"));
  assert.deepEqual(importKml(kml).plan.components[1].points, points());
  assert.ok(exportDronelink(plan).notes.includes("No pasan a Dronelink: Puntos de control."));
  const scene = Scene3d.of(plan, FlightPreview.timeline(plan)).shapes.find((shape) => shape.type === "gcp");
  assert.deepEqual(scene, { type: "gcp", points: points().map((p) => p.position), names: ["GCP1", "GCP2"], checks: [false, true] });
});

test("cuántas fotos ven un punto: las que lo tienen dentro, contadas de otra manera", () => {
  const map = { ...lot(), direction: 30 };
  const plan = newPlan("Contar", [map]);
  const camera = cameraFor(map);
  const photos = PhotoCoverage.plannedPhotos(FlightPreview.timeline(plan));
  for (const [x, y] of [[100, 75], [5, 5], [180, 20], [230, 75], [20, 140]]) {
    // Mirando derecho hacia abajo, la foto es un rectángulo girado según el rumbo.
    const inFrame = (edge) =>
      photos.filter((photo) => {
        const at = pr.toLocal(photo.position);
        const yaw = (photo.yaw * Math.PI) / 180;
        const [dx, dy] = [x - at.x, y - at.y];
        const width = (photo.altitude * camera.sensorWidthMm) / camera.focalLengthMm;
        const height = (photo.altitude * camera.sensorHeightMm) / camera.focalLengthMm;
        return Math.abs(dx * Math.cos(yaw) - dy * Math.sin(yaw)) <= width / 2 - edge * width && Math.abs(dx * Math.sin(yaw) + dy * Math.cos(yaw)) <= height / 2 - edge * width;
      }).length;
    assert.deepEqual(GroundControl.photos(plan, geo(x, y)), { seen: inFrame(0), good: inFrame(0.1) }, `${x}, ${y}`);
  }
  assert.deepEqual([[100, 75], [5, 5], [180, 20], [230, 75], [20, 140]].map(([x, y]) => GroundControl.photos(plan, geo(x, y))), NUMBERS.turned);
});

/** Los números que también da la app. */
const NUMBERS = {
  turned: [{ seen: 16, good: 6 }, { seen: 6, good: 5 }, { seen: 12, good: 9 }, { seen: 0, good: 0 }, { seen: 12, good: 6 }],
  oblique: [{ seen: 24, good: 14 }, { seen: 7, good: 5 }, { seen: 11, good: 5 }, { seen: 7, good: 4 }],
  pano: [{ seen: 1, good: 1 }, { seen: 1, good: 1 }],
  orbit: [{ seen: 7, good: 7 }, { seen: 6, good: 4 }, { seen: 0, good: 0 }],
};

test("con la cámara inclinada, en una órbita y en una panorámica", () => {
  const oblique = newPlan("Oblicuo", [{ ...lot(), gimbalPitch: -60 }]);
  assert.deepEqual([[100, 75], [5, 5], [100, -10], [100, 170]].map(([x, y]) => GroundControl.photos(oblique, geo(x, y))), NUMBERS.oblique);
  // Una inclinada 45° a 30 m de altura mira el suelo 30 m más adelante, y no lo que tiene debajo.
  const photo = newPlan("Foto", [{ ...newPhotoComponent(geo(0, 0)), altitude: 30, heading: 90, gimbalPitch: -45 }]);
  assert.deepEqual(GroundControl.photos(photo, geo(30, 0)), { seen: 1, good: 1 });
  assert.deepEqual(GroundControl.photos(photo, geo(0, 0)), { seen: 0, good: 0 });
  assert.deepEqual(GroundControl.photos(photo, geo(0, 30)), { seen: 0, good: 0 });
  assert.deepEqual(GroundControl.photos(photo, geo(-30, 0)), { seen: 0, good: 0 });
  // Todas las de una panorámica o un AEB son desde el mismo sitio: para medir valen como una.
  const pano = newPlan("Pano", [{ ...newPanoComponent(geo(0, 0)), altitude: 30 }]);
  assert.deepEqual([[10, 0], [25, 25]].map(([x, y]) => GroundControl.photos(pano, geo(x, y))), NUMBERS.pano);
  assert.deepEqual(GroundControl.photos(newPlan("AEB", [{ ...newPhotoComponent(geo(0, 0)), gimbalPitch: -90, photoType: "aeb5" }]), geo(0, 0)), { seen: 1, good: 1 });
  const orbit = newPlan("Órbita", [{ ...newOrbitComponent(geo(0, 0)), radius: 20, altitude: 30, captureMode: "photo", gimbalPitch: -56 }]);
  assert.deepEqual([[0, 0], [20, 0], [60, 0]].map(([x, y]) => GroundControl.photos(orbit, geo(x, y))), NUMBERS.orbit);
  assert.equal(GroundControl.hasPhotos(newPlan("Vacía", [newMapComponent()])), false);
});

test("lo que falta se dice corto", () => {
  const plan = newPlan("Avisos", [lot()]);
  const review = (list) => {
    plan.components[1] = newGcpComponent(list.map(([name, x, y, options]) => newControlPoint(name, geo(x, y), options)));
    return GroundControl.review(plan);
  };
  assert.deepEqual(review([]), { points: [], control: 0, check: 0, photos: true, warnings: [] });
  const id = () => plan.components[1].id;
  const few = review([["A", 100, 75], ["B", 400, 75]]);
  assert.deepEqual(few.points, [{ componentId: id(), index: 0, ...GroundControl.photos(plan, geo(100, 75)) }, { componentId: id(), index: 1, seen: 0, good: 0 }]);
  assert.deepEqual(few.warnings, [
    "B no sale en ninguna foto: está fuera de lo que cubre la misión.",
    "Hay 2 puntos de control: lo recomendado son 5 o más.",
    "No hay puntos de comprobación: con uno o más se sabe cuánto error tiene el modelo de verdad.",
  ]);
  const together = review([["A", 90, 75], ["B", 110, 75], ["C", 100, 90], ["D", 100, 55], ["E", 105, 75], ["F", 95, 75, { check: true }]]);
  assert.deepEqual(together.warnings, ["Los puntos de control encierran el 1 % del área: repártelos hasta las orillas."]);
  const noCorner = review([["A", 20, 15], ["B", 180, 15], ["C", 20, 135], ["D", 100, 75], ["E", 140, 90], ["F", 95, 75, { check: true }]]);
  assert.deepEqual(noCorner.warnings, ["No hay puntos de control cerca de la esquina NE."]);
  const tags = review([["A", 20, 15, { target: 5, elevation: 1 }], ["A", 180, 15, { target: 5 }], ["C", 20, 135], ["D", 180, 135], ["E", 100, 75], ["F", 95, 75, { check: true }], ["G", 90, 75], ["H", 205, 155]]);
  assert.deepEqual(tags.warnings, [
    "H se ve bien en menos de 3 fotos: ponlo más adentro del área.",
    "El blanco 5 está en 2 puntos: A y A.",
    "Hay 2 puntos que se llaman A.",
    "A A, C, D y 4 más les falta la elevación.",
  ]);
  // Apagados no cuentan.
  plan.components[1].enabled = false;
  assert.deepEqual(GroundControl.review(plan).warnings, []);
  // Sin fotos en la misión no se dice que no salen en ninguna.
  assert.deepEqual(GroundControl.review(newPlan("Solo puntos", [newGcpComponent([newControlPoint("A", geo(0, 0))])])).warnings, [
    "Hay un solo punto de control: lo recomendado son 5 o más.",
    "No hay puntos de comprobación: con uno o más se sabe cuánto error tiene el modelo de verdad.",
  ]);
});

test("proponer puntos: cerca de las esquinas, el centro y uno de comprobación", () => {
  const plan = newPlan("Proponer", [lot()]);
  const proposed = GroundControl.propose(plan);
  assert.deepEqual(proposed.map((p) => p.name), ["GCP1", "GCP2", "GCP3", "GCP4", "GCP5", "GCP6"]);
  assert.deepEqual(proposed.map((p) => p.check), [false, false, false, false, false, true]);
  assert.deepEqual(meters(proposed), [[20, 15], [180, 15], [180, 135], [20, 135], [100, 75], [83.7, 135.7]]);
  plan.components.push(newGcpComponent(proposed));
  assert.deepEqual(GroundControl.review(plan).warnings, []);
  // Otro mapa encima (con la cámara inclinada) no pide más puntos.
  assert.equal(GroundControl.propose(newPlan("Dos", [lot(), { ...lot(), gimbalPitch: -60 }])).length, 6);
  assert.deepEqual(GroundControl.propose(newPlan("Nada", [newOrbitComponent(geo(0, 0))])), []);
});

test("proponer puntos en un lote en L, con una zona en medio y en un camino", () => {
  const el = newPlan("Ele", [newMapComponent([geo(0, 0), geo(700, 0), geo(700, 100), geo(100, 100), geo(100, 600), geo(0, 600)])]);
  assert.deepEqual(meters(GroundControl.propose(el)), [[53.3, 45.2], [613.3, 45.2], [617.8, 75.1], [53.3, 525.2], [271.4, 75.1], [17.3, 282.9], [433, 17.3], [75.1, 398.4]]);
  const blocked = newPlan("Zona", [lot(), newZoneComponent("polygon", [geo(80, 55), geo(120, 55), geo(120, 95), geo(80, 95)])]);
  const free = meters(GroundControl.propose(blocked));
  assert.deepEqual(free, [[20, 15], [180, 15], [180, 135], [20, 135], [124.1, 72.2], [95.3, 135.7]]);
  // Lo que excluya un mapa tampoco (cuando exista ese campo).
  const excluded = newPlan("Excluido", [{ ...lot(), exclusions: [[geo(80, 55), geo(120, 55), geo(120, 95), geo(80, 95)], [geo(0, 0)]] }]);
  assert.deepEqual(meters(GroundControl.propose(excluded)), free);
  const road = newPlan("Camino", [{ ...newCorridorComponent([geo(0, 0), geo(1500, 0)]), width: 60 }]);
  const along = meters(GroundControl.propose(road));
  assert.equal(along.length, 6);
  for (const [x, y] of along) assert.ok(x > 0 && x < 1500 && Math.abs(y) < 30, `${x}, ${y}`);
});

test("un área grande: uno cada 2 hectáreas hasta 15, y tres de comprobación", () => {
  const plan = newPlan("Grande", [{ ...newMapComponent([geo(0, 0), geo(800, 0), geo(800, 600), geo(0, 600)]), altitude: 100 }]);
  const proposed = GroundControl.propose(plan);
  assert.equal(proposed.length, 18);
  assert.equal(proposed.filter((p) => p.check).length, 3);
  const twenty = GroundControl.propose(newPlan("16 ha", [newMapComponent([geo(0, 0), geo(400, 0), geo(400, 400), geo(0, 400)])]));
  assert.deepEqual([twenty.filter((p) => !p.check).length, twenty.filter((p) => p.check).length], [8, 2]);
});

test("el tamaño de los blancos sale de los centímetros por píxel", () => {
  const plan = newPlan("Tamaño", [lot(), { ...lot(), altitude: 60 }, newFacadeComponent("line", [geo(0, 0), geo(50, 0)])]);
  const size = GroundControl.targetSize(plan);
  near(size.gsd, 1.06846124, 1e-8);
  assert.deepEqual([size.center, size.coded, size.board], [13, 45, 17]);
  assert.equal(GroundControl.targetText(plan), "Con 1.07 cm por píxel, los blancos codificados tienen que medir al menos 45 cm (el círculo del centro, 13 cm) y los de tablero o de cruz, 17 cm de lado.");
  assert.equal(GroundControl.targetSize(newPlan("Sin mapa", [newOrbitComponent(geo(0, 0))])), null);
});
