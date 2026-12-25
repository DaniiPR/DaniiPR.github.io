// El informe de la misión: el mismo JSON que MissionReport.kt (informe.json es el mismo archivo en los
// dos lados) y la página que sale de él.
// Correr con: node --test mini4pro/test/report.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Exclusions, newGcpComponent, newMapComponent, newPlan, normalizePlan } from "../planner.js";
import { MissionReport } from "../report.js";
import { casoExtras } from "./report-extras.mjs";

const CASES = JSON.parse(readFileSync(new URL("./informe.json", import.meta.url), "utf8"));

/** Iguales, con los números hasta el sexto decimal (los dos lados suman en distinto orden). */
function same(actual, expected, path) {
  if (typeof expected === "number") assert.ok(typeof actual === "number" && Math.abs(actual - expected) <= 2e-6 * Math.max(1, Math.abs(expected) / 1e6), `${path}: ${actual} en vez de ${expected}`);
  else if (Array.isArray(expected)) {
    assert.equal(actual?.length, expected.length, path);
    expected.forEach((value, i) => same(actual[i], value, `${path}[${i}]`));
  } else if (expected && typeof expected === "object") {
    assert.deepEqual(Object.keys(actual).sort(), Object.keys(expected).sort(), path);
    for (const key of Object.keys(expected)) same(actual[key], expected[key], `${path}.${key}`);
  } else assert.equal(actual, expected, path);
}

for (const { nombre, plan, extras, informe } of CASES) {
  test(`el informe de una misión: ${nombre}`, () => same(JSON.parse(JSON.stringify(MissionReport.of(normalizePlan(plan), casoExtras(extras)))), informe, "informe"));
}

const box = (lat, lon, size) => [[lat, lon], [lat, lon + size], [lat + size, lon + size], [lat + size, lon]];

test("lo que cubren dos mapas iguales cuenta una sola vez", () => {
  const one = newMapComponent(box(18.2, -65.9, 0.001));
  const single = MissionReport.of(newPlan("Uno", [one])).summary.hectares;
  assert.ok(Math.abs(single - Exclusions.freeArea(one) / 10000) < 1e-9);
  const twice = MissionReport.of(newPlan("Dos", [one, { ...newMapComponent(one.boundary), altitude: 60 }])).summary.hectares;
  assert.ok(Math.abs(twice - single) < 1e-9);
});

test("las baterías son las de cada dron, usando tres cuartas partes de cada una", () => {
  const plan = newPlan("Grande", [newMapComponent(box(18.2, -65.9, 0.004))]);
  const { summary } = MissionReport.of(plan);
  assert.equal(summary.batteryMinutes, 21);
  assert.equal(summary.batteries, Math.ceil(summary.seconds / 60 / 21));
  assert.equal(MissionReport.of({ ...plan, drone: "m4e" }).summary.batteryMinutes, 30);
});

test("los puntos de control apagados no salen", () => {
  const points = [{ name: "GCP1", position: [18.2, -65.9], elevation: null, check: false, target: null }];
  const plan = newPlan("Blancos", [{ ...newGcpComponent(points), enabled: false }]);
  const report = MissionReport.of(plan);
  assert.deepEqual(report.control, []);
  assert.deepEqual(report.map.shapes, []);
});

test("sin terreno, sin la FAA y sin pronóstico se dice que no se pudo revisar", () => {
  const { checks } = MissionReport.of(newPlan("Sola", [newMapComponent(box(18.2, -65.9, 0.001))]));
  assert.deepEqual(checks.filter((c) => c.level === "unknown").map((c) => c.topic), ["Terreno", "FAA", "Tiempo"]);
});

test("la página del informe no depende de la web ni de la app, y los textos nunca entran como HTML", () => {
  // Es el mismo archivo en los dos lados: sin imports. Los nombres y las notas van con textContent.
  const view = readFileSync(new URL("../report-view.js", import.meta.url), "utf8");
  assert.doesNotMatch(view, /^\s*import\b|\bimport\(/m);
  assert.doesNotMatch(view, /innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
});
