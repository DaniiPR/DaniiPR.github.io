// La altura contada desde el techo en mapas y órbitas: los números de altura-techo.json son los mismos
// que comprueba RoofAltitudeTest.kt en la app.
// Correr con: node --test mini4pro/test/altura-techo.test.mjs (con ESCRIBIR=1 vuelve a sacar los números)
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import {
  FlightPreview, Geo, MapPlanner, MissionSplit, PlanPlanner, PlanTransform, RoofAltitude, captureDistance, componentSummary, highestAltitude, newMapComponent, newOrbitComponent, newPlan, normalizeComponent, normalizePlan, projection, serializePlan,
} from "../planner.js";
import { RoofLevel, createRoofLevel } from "../roof-level.js";
import { applyTemplate, settingsOf } from "../templates.js";
import { gridOf } from "./sitio.mjs";

const FILE = new URL("./altura-techo.json", import.meta.url);
const { heights, places } = JSON.parse(readFileSync(FILE, "utf8"));
const round = (x, n) => Math.round(x * 10 ** n) / 10 ** n;

const numbersOf = (c) => {
  const shown = RoofAltitude.over(c);
  const plan = PlanPlanner.plan({ ...newPlan("x", [structuredClone(c)]), takeoff: [18.1796, -65.82] });
  return {
    altitude: c.altitude, finalAltitude: c.finalAltitude ?? null, poiAltitude: c.poiAltitude ?? null, roofAltitude: c.roofAltitude, targetDistance: c.targetDistance ?? null,
    terrainFollow: c.terrainFollow === true, shown: [shown.altitude, shown.finalAltitude ?? null, shown.poiAltitude ?? null], summary: componentSummary(c),
    photos: plan.photoCount, seconds: round(plan.durationSeconds, 3),
  };
};

/** Los números de un caso: como llega del archivo y después de cada paso. */
export function heightNumbers({ component, steps }) {
  const c = normalizeComponent(structuredClone(component));
  const list = [numbersOf(c)];
  for (const [what, ...values] of steps) {
    RoofAltitude[what](c, ...values);
    list.push(numbersOf(c));
  }
  return list;
}

export function placeNumbers({ place, component, takeoff }) {
  const c = normalizeComponent(structuredClone(component));
  const grid = gridOf(place);
  const standing = RoofLevel.standing(grid, takeoff);
  const found = RoofLevel.measure(grid, c, standing);
  return { ...found, standing: round(standing.height, 2), tight: RoofLevel.tight(c, found.top), half: RoofLevel.place(c).half };
}

if (process.env.ESCRIBIR) {
  const lines = (list, numbers) => list.map((it) => JSON.stringify({ ...it, expected: numbers(it) })).join(",\n");
  writeFileSync(FILE, `{"heights":[\n${lines(heights, heightNumbers)}\n],"places":[\n${lines(places, placeNumbers)}\n]}\n`);
}

test("altura sobre el techo: los mismos números que la app", () => {
  assert.ok(heights.length >= 8 && places.length >= 7);
  for (const { expected, ...it } of heights) assert.deepEqual(heightNumbers(it), expected, it.name);
  for (const { expected, ...it } of places) assert.deepEqual(placeNumbers(it), expected, it.name);
});

const pr = projection([18.18, -65.82]);
const area = [[-8, -8], [8, -8], [8, 8], [-8, 8]].map(([x, y]) => pr.toGeo({ x, y }));

test("altura sobre el techo: 15 m son 15 m sobre el techo desde donde se despegue", () => {
  const map = { ...newMapComponent(area), altitude: 15 };
  // Desde la calle, con el techo a 11.2 m.
  RoofAltitude.set(map, 11.2);
  assert.equal(map.altitude, 26.2);
  assert.equal(captureDistance(map), 15);
  assert.equal(map.targetDistance, 15);
  assert.match(componentSummary(map), /^15 m sobre el techo · /);
  // La H pasa al techo: el dron vuela a la misma altura de verdad.
  RoofAltitude.follow(map, 11.2);
  assert.deepEqual([map.altitude, map.roofAltitude, captureDistance(map)], [15, 0, 15]);
  // Y de vuelta a la calle.
  RoofAltitude.follow(map, -11.2);
  assert.deepEqual([map.altitude, map.roofAltitude], [26.2, 11.2]);
  // Apagada, queda como estaba.
  RoofAltitude.set(map, null);
  assert.deepEqual([map.altitude, map.roofAltitude, map.targetDistance], [15, null, null]);
});

test("altura sobre el techo: las líneas y las fotos quedan como a 15 m, y el dron vuela a 26 m", () => {
  const low = { ...newMapComponent(area), altitude: 15, pattern: "oblique" };
  const high = RoofAltitude.set(structuredClone(low), 11);
  const [a, b] = [MapPlanner.plan(low), MapPlanner.plan(high)];
  assert.deepEqual(b.legs, a.legs);
  assert.equal(b.gsdCmPerPx, a.gsdCmPerPx);
  assert.equal(b.photoCount, a.photoCount);
  assert.equal(highestAltitude(high), 26);
  // Lo que se vuela y lo que se exporta es sobre el despegue.
  const flown = FlightPreview.timeline({ ...newPlan("Techo", [{ ...high, pattern: "normal" }]), takeoff: pr.toGeo({ x: 0, y: -20 }) });
  const over = flown.segments.filter((s) => s.kind === "route").map((s) => s.from.altitude);
  assert.ok(over.length > 2 && over.every((z) => z === 26));
});

test("altura sobre el techo: se guarda, y las misiones de antes quedan igual", () => {
  const old = newPlan("Antes", [newMapComponent(area), newOrbitComponent(area[0])]);
  assert.ok(!serializePlan(old).includes("roofAltitude"));
  const plan = normalizePlan(JSON.parse(serializePlan({ ...old, components: [RoofAltitude.set(newMapComponent(area), 11), RoofAltitude.set(newOrbitComponent(area[0]), 0)] })));
  assert.deepEqual(plan.components.map((c) => c.roofAltitude), [11, 0]);
  // La distancia al objetivo va también, para las versiones que no conocen el techo.
  assert.equal(JSON.parse(serializePlan(plan)).components[0].targetDistance, 30);
  // Lo que no tiene sentido no cuenta: bajo el techo, con el terreno, o algo que no es un número.
  for (const wrong of [{ roofAltitude: 40 }, { roofAltitude: 5, terrainFollow: true }, { roofAltitude: "x" }, { roofAltitude: 900, altitude: 950 }]) {
    assert.equal(normalizeComponent({ type: "map", altitude: 30, ...wrong }).roofAltitude, null, JSON.stringify(wrong));
  }
});

test("altura sobre el techo: al mover la H queda apuntado hasta que se mida", () => {
  const [street, roof] = [{ x: 0, y: -20 }, { x: 0, y: 0 }].map((v) => pr.toGeo(v));
  const map = RoofAltitude.set({ ...newMapComponent(area), altitude: 15 }, 11);
  const plan = { ...newPlan("H", [map, newOrbitComponent(area[0])]), takeoff: roof };
  RoofAltitude.moved(plan, street);
  assert.deepEqual(plan.components.map((c) => c.roofFrom), [street, null]);
  // Sigue así en el archivo; el vuelo no cambia hasta medir.
  const read = normalizePlan(JSON.parse(serializePlan(plan)));
  assert.deepEqual([read.components[0].roofFrom, read.components[0].altitude], [street, 26]);
  // Otra vez sin medir: vale desde donde valía. Y si vuelve a su sitio, ya no falta nada.
  plan.takeoff = area[2];
  RoofAltitude.moved(plan, roof);
  assert.deepEqual(map.roofFrom, street);
  plan.takeoff = street;
  RoofAltitude.moved(plan, area[2]);
  assert.equal(map.roofFrom, null);
  // Medido o escrito a mano, ya no falta.
  plan.takeoff = roof;
  RoofAltitude.moved(plan, street);
  assert.deepEqual([RoofAltitude.follow(structuredClone(map), 11).roofFrom, RoofAltitude.set(structuredClone(map), 11).roofFrom], [null, null]);
  // La misión movida entera se lleva el punto; una plantilla no lo lleva, pero tampoco lo borra.
  const far = PlanTransform.apply(plan, { east: 100 });
  assert.ok(Math.abs(Geo.distance(far.components[0].roofFrom, street) - 100) < 0.5);
  assert.ok(!("roofFrom" in settingsOf(map)));
  assert.deepEqual(applyTemplate(map, { type: "map", settings: { altitude: 20 } }).roofFrom, street);
  assert.equal(normalizeComponent({ type: "map", altitude: 30, roofFrom: street }).roofFrom, null);
  assert.equal(normalizeComponent({ type: "map", altitude: 30, roofAltitude: 4, roofFrom: "x" }).roofFrom, null);
});

test("altura sobre el techo: al unir misiones, lo que se midió desde otra H queda por medir", () => {
  const map = RoofAltitude.set({ ...newMapComponent(area), altitude: 15 }, 11);
  const street = pr.toGeo({ x: 0, y: -20 });
  const first = { ...newPlan("A", [structuredClone(map)]), takeoff: street };
  const other = { ...newPlan("B", [{ ...structuredClone(map), id: "b" }, newOrbitComponent(area[0])]), takeoff: area[0] };
  const waiting = (plan) => plan.components.map((c) => c.roofFrom);
  assert.deepEqual(waiting(MissionSplit.join(first, [other])), [null, area[0], null]);
  assert.deepEqual(waiting(MissionSplit.join(first, [{ ...other, takeoff: street }])), [null, null, null]);
  assert.deepEqual(waiting(other), [null, null]);
});

test("altura sobre el techo: una plantilla lleva los metros sobre el techo, no los del sitio", () => {
  const orbit = { ...newOrbitComponent(area[0]), altitude: 26, roofAltitude: 11, poiAltitude: 9 };
  const settings = settingsOf(orbit);
  assert.deepEqual([settings.altitude, settings.poiAltitude, "roofAltitude" in settings], [15, -2, false]);
  const template = { type: "orbit", settings };
  const other = applyTemplate({ ...newOrbitComponent(area[1]), roofAltitude: 4, altitude: 40 }, template);
  assert.deepEqual([other.altitude, other.poiAltitude, other.roofAltitude], [19, 2, 4]);
  const plain = applyTemplate(newOrbitComponent(area[1]), template);
  assert.deepEqual([plain.altitude, plain.poiAltitude, plain.roofAltitude], [15, -2, null]);
});

test("altura sobre el techo: si el puesto queda más bajo que el medido, dice a cuánto pasaría", () => {
  const map = { ...newMapComponent(area), altitude: 15 };
  assert.equal(RoofLevel.short(map, 11), null);
  RoofAltitude.set(map, 3.5);
  assert.deepEqual([11, 20, 4.4, 3.5, 0, null].map((roof) => RoofLevel.short(map, roof)), [7.5, -1.5, null, null, null, null]);
  const spiral = { ...newOrbitComponent(area[0]), altitude: 20, finalAltitude: 10 };
  RoofAltitude.set(spiral, 3.5);
  assert.equal(RoofLevel.short(spiral, 11), 2.5);
});

test("altura sobre el techo: sin LiDAR o sin red lo dice", async () => {
  const away = createRoofLevel(async () => null);
  const madrid = { ...newOrbitComponent([40.4, -3.7]) };
  assert.equal(await away.measure(madrid, [40.4, -3.7]), null);
  assert.equal(await away.step([40.4, -3.7], [40.41, -3.7]), null);
  const broken = createRoofLevel(async () => {
    throw new Error("sin red");
  });
  await assert.rejects(broken.measure(newOrbitComponent([18.2, -66.5]), [18.2, -66.5]), /sin red/);
});
