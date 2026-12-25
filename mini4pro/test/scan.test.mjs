// Escaneo 3D en hemisferio: los mismos números que HemisphereScanTest.kt de la app.
// Correr con: node --test mini4pro/test/scan.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { HemisphereScan, OrbitPlanner, PlanPlanner, newOrbitComponent, newPlan, projection } from "../planner.js";

const pr = projection([18.18, -65.82]);
const geo = (x, y) => pr.toGeo({ x, y });

test("escaneo 3D: cuatro anillos y la foto de arriba", () => {
  const comps = HemisphereScan.components({ center: geo(0, 0), distance: 30, height: 5, rings: 4, photos: 24, top: true, photoSize: "12mp" });
  assert.deepEqual(
    comps.map((c) => [c.type, c.name, c.radius ?? null, c.altitude, c.speed ?? null, c.photoInterval ?? null]),
    [
      ["orbit", "Anillo 1 · 15°", 29, 12.8, 3.7, 2.1],
      ["orbit", "Anillo 2 · 35°", 24.6, 22.2, 3.2, 2.1],
      ["orbit", "Anillo 3 · 55°", 17.2, 29.6, 2.2, 2.1],
      ["orbit", "Anillo 4 · 75°", 7.8, 34, 1, 2.1],
      ["photo", "Desde arriba", null, 35, null, null],
    ],
  );
  for (const c of comps.slice(0, 4)) {
    assert.equal(c.heading, "center");
    assert.equal(c.poiAltitude, 5);
    assert.equal(c.captureMode, "photo");
    assert.equal(c.photoSize, "12mp");
    assert.deepEqual(c.center, geo(0, 0));
  }
  assert.equal(comps[4].gimbalPitch, -90);
  // La cámara mira al centro del objeto desde cada anillo: el gimbal baja tanto como la elevación.
  [15, 35, 55, 75].forEach((elevation, k) => assert.ok(Math.abs(OrbitPlanner.gimbalPitch(comps[k]) + elevation) < 0.1));
  const plan = newPlan("Escaneo", comps);
  plan.takeoff = geo(0, -40);
  const r = PlanPlanner.plan(plan);
  assert.ok(Math.abs(r.durationSeconds - 304.6379451636926) < 1e-6, String(r.durationSeconds));
  assert.equal(r.photoCount, 96);
  assert.ok(Math.abs(r.lengthMeters - 573.057092627946) < 1e-6, String(r.lengthMeters));
});

test("escaneo 3D: 48 MP no baja de 5 s entre fotos y los anillos se limitan", () => {
  const [ring] = HemisphereScan.components({ center: geo(0, 0), distance: 12, height: 2, rings: 1, photos: 36, top: false, photoSize: "48mp" });
  assert.deepEqual([ring.name, ring.radius, ring.altitude, ring.speed, ring.photoInterval], ["Anillo 1 · 30°", 10.4, 8, 1, 5]);
  assert.deepEqual(HemisphereScan.elevations(3), [15, 45, 75]);
  assert.equal(HemisphereScan.elevations(20).length, 8);
  // Un Mavic 3E toma fotos cada 0.7 s: el anillo de abajo va a lo más rápido y aun así saca más de 24.
  const m3e = HemisphereScan.components({ center: geo(0, 0), distance: 30, height: 5, rings: 2, photos: 24, top: false, photoSize: "48mp", drone: "m3e" });
  assert.deepEqual(m3e.map((c) => [c.name, c.radius, c.altitude, c.speed, c.photoInterval, c.drone]), [
    ["Anillo 1 · 15°", 29, 12.8, 4, 1.9, "m3e"],
    ["Anillo 2 · 75°", 7.8, 34, 2.9, 0.8, "m3e"],
  ]);
  const d = HemisphereScan.defaults({ ...newOrbitComponent(geo(1, 2)), radius: 42.4, poiAltitude: 7.6 });
  assert.deepEqual([d.distance, d.height, d.rings, d.photos, d.top, d.photoSize, d.drone], [42, 8, 4, 24, true, "12mp", "mini4pro"]);
});
