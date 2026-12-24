// Dividir y unir misiones: las mismas pruebas que MissionSplitTest.kt de la app, con los mismos números.
// Correr con: node --test mini4pro/test/split.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CorridorPlanner,
  Geo,
  MapPlanner,
  MissionSplit,
  PlanPlanner,
  componentName,
  newCorridorComponent,
  newMapComponent,
  newOrbitComponent,
  newPlan,
  newZoneComponent,
  normalizePlan,
  projection,
  serializePlan,
} from "../planner.js";

const near = (actual, expected, tolerance, message) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${message ?? ""} esperado ${expected} ± ${tolerance}, salió ${actual}`);

const pr = projection([18.2, -65.9]);
const area = (...xy) => {
  const points = [];
  for (let i = 0; i < xy.length; i += 2) points.push(pr.toGeo({ x: xy[i], y: xy[i + 1] }));
  return points;
};

// 200 x 120 m, líneas norte-sur cada 12.92 m a 30 m: 16 líneas.
const field = () => ({ ...newMapComponent(area(0, 0, 200, 0, 200, 120, 0, 120)), id: "m1", altitude: 30 });
const orbit = () => ({ ...newOrbitComponent(pr.toGeo({ x: 260, y: 60 })), id: "o1", radius: 30, altitude: 40 });
const finca = () => ({ ...newPlan("Finca", [field(), orbit()]), id: "p1", takeoff: pr.toGeo({ x: 100, y: -30 }), updatedAt: 1 });

/** Dónde cae cada línea de la primera pasada, de oeste a este (m desde el origen). */
const lineXs = (map) =>
  MapPlanner.plan(map)
    .legs.map((leg) => pr.toLocal(leg.start).x)
    .sort((a, b) => a - b);

test("Dividir: las líneas del mapa", () => {
  const lines = MissionSplit.lines(field());
  assert.equal(lines.count, 16);
  near(lines.spacing, 12.9241, 1e-4);
  assert.equal(MissionSplit.maxParts(field()), 16);
});

test("Dividir: las partes conservan las líneas de vuelo", () => {
  const parts = MissionSplit.splitMap(field(), 3);
  assert.deepEqual(
    parts.map((p) => p.name),
    ["Mapa · 1 de 3", "Mapa · 2 de 3", "Mapa · 3 de 3"],
  );
  assert.deepEqual(
    parts.map((p) => MapPlanner.plan(p).legs.length),
    [5, 5, 6],
  );
  const all = lineXs(field());
  lineXs(parts[1]).forEach((x, i) => near(x, all[5 + i], 0.01, "la parte del medio, igual"));
  const spacing = MissionSplit.lines(field()).spacing;
  lineXs(parts[0]).forEach((x, i) => assert.ok(Math.abs(all[i] - x) < spacing / 4));
  lineXs(parts[2]).forEach((x, i) => assert.ok(Math.abs(all[10 + i] - x) < spacing / 4));
  assert.ok(lineXs(parts[1])[0] - lineXs(parts[0]).at(-1) <= spacing + 0.01);
  assert.ok(lineXs(parts[2])[0] - lineXs(parts[1]).at(-1) <= spacing + 0.01);
  near(
    parts.reduce((sum, p) => sum + Geo.area(p.boundary), 0),
    Geo.area(field().boundary),
    30,
  );
  near(pr.toLocal(parts[0].boundary[1]).x, 61.1776, 1e-3);
  assert.equal(parts[0].start, null);
});

test("Dividir: en el patrón cruzado, cada parte cruza solo su franja", () => {
  const parts = MissionSplit.splitMap({ ...field(), pattern: "grid" }, 2);
  const east = MapPlanner.plan(parts[1]).legs.filter((leg) => Math.abs(leg.start[0] - leg.end[0]) < 1e-7);
  assert.ok(east.length > 0);
  for (const leg of east) for (const p of [leg.start, leg.end]) assert.ok(pr.toLocal(p).x > 100);
});

test("Dividir: en la misma misión o en misiones nuevas", () => {
  const plan = finca();
  const inPlace = MissionSplit.splitMapInPlan(plan, "m1", 2, 5);
  assert.deepEqual(inPlace.components.map(componentName), ["Mapa · 1 de 2", "Mapa · 2 de 2", "Órbita"]);
  assert.equal(inPlace.id, plan.id);
  assert.equal(plan.components.length, 2, "la original no cambia");
  const plans = MissionSplit.splitMapIntoPlans(plan, "m1", 2, 5);
  assert.deepEqual(
    plans.map((p) => p.name),
    ["Finca · 1 de 2", "Finca · 2 de 2"],
  );
  assert.deepEqual(plans[0].components.map(componentName), ["Mapa · 1 de 2", "Órbita"]);
  assert.notEqual(plans[0].id, plans[1].id);
  assert.deepEqual(plans[1].takeoff, plan.takeoff);
});

test("Dividir: la misión por tiempo de vuelo", () => {
  const plan = finca();
  near(PlanPlanner.plan(plan).durationSeconds, 1553.25, 0.01);
  const split = MissionSplit.splitPlan(plan, 10 * 60, 5);
  assert.equal(split.over, 0);
  assert.deepEqual(
    split.plans.map((p) => p.name),
    ["Finca · 1 de 3", "Finca · 2 de 3", "Finca · 3 de 3"],
  );
  assert.deepEqual(
    split.plans.map((p) => p.components.map(componentName)),
    [["Mapa · 1 de 3"], ["Mapa · 2 de 3"], ["Mapa · 3 de 3", "Órbita"]],
  );
  assert.deepEqual(
    split.plans.map((p) => MapPlanner.plan(p.components[0]).legs.length),
    [6, 6, 4],
  );
  split.seconds.forEach((s) => assert.ok(s <= 600));
  assert.deepEqual(
    split.seconds.map((s) => Math.round(s * 100) / 100),
    [592.05, 585.1, 501.99],
  );
  near(split.longest, 592.05, 0.01);
  split.plans.forEach((p) => assert.deepEqual(p.takeoff, plan.takeoff));
  const shorter = MissionSplit.splitPlan(plan, 8 * 60);
  assert.deepEqual(
    shorter.plans.map((p) => componentName(p.components[0])),
    ["Mapa · 1 de 4", "Mapa · 2 de 4", "Mapa · 3 de 4", "Mapa · 4 de 4", "Órbita"],
  );
  assert.deepEqual(
    shorter.seconds.map((s) => Math.round(s * 100) / 100),
    [424.32, 412.43, 412.43, 424.32, 166.52],
  );
});

test("Dividir: una misión que cabe queda entera", () => {
  const split = MissionSplit.splitPlan(finca(), 30 * 60);
  assert.equal(split.plans.length, 1);
  assert.equal(split.plans[0].name, "Finca");
  assert.deepEqual(split.plans[0].components.map(componentName), ["Mapa", "Órbita"]);
});

test("Dividir: las líneas que nunca caben van solas y se cuentan", () => {
  const split = MissionSplit.splitPlan(finca(), 60);
  assert.ok(split.over > 0);
  assert.equal(split.plans.length, 17);
});

test("Dividir: las zonas restringidas van en todas", () => {
  const plan = finca();
  plan.components.push({ ...newZoneComponent("polygon", area(300, 200, 320, 200, 320, 220)), id: "z1" });
  const split = MissionSplit.splitPlan(plan, 6 * 60);
  split.plans.forEach((p) => assert.ok(p.components.some((c) => c.id === "z1")));
});

test("Unir: empieza por la misión más cercana", () => {
  const plan = finca();
  const far = { ...newPlan("Lejos", [orbit()]), id: "far", takeoff: pr.toGeo({ x: 2000, y: 0 }) };
  const close = { ...newPlan("Cerca", [{ ...field(), id: "m2" }]), id: "near", takeoff: pr.toGeo({ x: 300, y: 0 }) };
  const joined = MissionSplit.join(plan, [far, close], 9);
  assert.equal(joined.name, "Finca + 2 más");
  assert.deepEqual(
    MissionSplit.joinOrder(plan, [far, close]).map((p) => p.name),
    ["Cerca", "Lejos"],
  );
  assert.equal(joined.components.length, 4);
  assert.deepEqual(
    joined.components.slice(0, 3).map((c) => c.id),
    ["m1", "o1", "m2"],
  );
  assert.equal(new Set(joined.components.map((c) => c.id)).size, 4);
  assert.deepEqual(joined.takeoff, plan.takeoff);
  assert.equal(MissionSplit.join(plan, [close]).name, "Finca + Cerca");
});

test("Distancia al objetivo: cambia la separación y el GSD", () => {
  const roof = { ...field(), targetDistance: 20 };
  const plan = MapPlanner.plan(roof);
  near(plan.lineSpacing, 8.6161, 1e-4);
  near(plan.gsdCmPerPx, MapPlanner.gsd({ sensorWidthMm: 9.65, focalLengthMm: 6.72, imageWidthPx: 8064 }, 20), 1e-9);
  assert.equal(plan.legs.length, 24);
  const corridor = { ...newCorridorComponent(area(0, 0, 100, 0)), width: 40, altitude: 30, targetDistance: 15 };
  near(CorridorPlanner.spacing(corridor).line, CorridorPlanner.spacing({ ...corridor, altitude: 15, targetDistance: null }).line, 1e-9);
  const back = normalizePlan(JSON.parse(serializePlan(newPlan("x", [roof, corridor]))));
  assert.equal(back.components[0].targetDistance, 20);
  assert.equal(back.components[1].targetDistance, 15);
  assert.ok(!serializePlan(newPlan("x", [field()])).includes("targetDistance"));
  assert.equal(normalizePlan({ ...newPlan("x", [{ ...field(), targetDistance: 0 }]) }).components[0].targetDistance, null);
});
