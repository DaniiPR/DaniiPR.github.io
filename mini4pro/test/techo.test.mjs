// «Levantar un techo»: los números de techos.json son los mismos que comprueba RoofJobTest.kt en la app.
// Correr con: node --test mini4pro/test/techo.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Geo, MapPlanner, OrbitPlanner, PlanPlanner, cameraFor, newPlan, normalizePlan, projection } from "../planner.js";
import { contains, createBuildings, readBuildings, shifted } from "../buildings.js";
import { RoofJob } from "../roof-job.js";

const near = (a, b, e, text = "") => assert.ok(Math.abs(a - b) <= e, `${text} ${a} ≠ ${b}`);
const pr = projection([18.18, -65.82]);
/** Un rectángulo de `w` × `l` m con el lado largo hacia `bearing`, con el centro en (x, y). */
const house = (w, l, bearing, x = 0, y = 0) => {
  const [c, s] = [Math.cos((bearing * Math.PI) / 180), Math.sin((bearing * Math.PI) / 180)];
  return [[-w / 2, -l / 2], [w / 2, -l / 2], [w / 2, l / 2], [-w / 2, l / 2]].map(([a, b]) => pr.toGeo({ x: x + a * c + b * s, y: y - a * s + b * c }));
};
const cases = JSON.parse(readFileSync(new URL("./techos.json", import.meta.url), "utf8"));

/** Lo que se compara con la app. */
export function numbersOf({ roofs, options, drone }) {
  const components = RoofJob.components(roofs, options, drone);
  const frame = RoofJob.frame(roofs);
  const round = (x, n) => Math.round(x * 10 ** n) / 10 ** n;
  const plan = components.length ? PlanPlanner.plan(newPlan("Techo", components, drone)) : null;
  return {
    problem: RoofJob.problem(roofs, { ...RoofJob.defaults(), ...options }),
    frame: frame && { center: frame.center, length: round(frame.length, 4), width: round(frame.width, 4), direction: frame.direction },
    components: components.map((c) =>
      c.type === "map"
        ? { name: c.name, boundary: c.boundary, altitude: c.altitude, targetDistance: c.targetDistance, direction: c.direction, interval: c.minPhotoInterval, ev: c.ev }
        : { name: c.name, center: c.center, altitude: c.altitude, radius: c.radius, poiAltitude: c.poiAltitude, speed: c.speed, interval: c.photoInterval, ev: c.ev },
    ),
    photos: plan?.photoCount ?? 0,
    seconds: plan ? round(plan.durationSeconds, 3) : 0,
  };
}

test("techo: los mismos números que la app", () => {
  assert.ok(cases.length >= 8);
  for (const { name, expected, ...input } of cases) assert.deepEqual(numbersOf(input), expected, name);
});

test("techo: el rectángulo sigue el lado largo de la casa", () => {
  for (const bearing of [0, 30, 72, 90, 135, 179]) {
    const f = RoofJob.frame([house(10, 14, bearing)]);
    near(f.length, 14, 0.01);
    near(f.width, 10, 0.01);
    near(Math.abs(((f.direction - bearing + 270) % 180) - 90), 0, 0.11, `rumbo ${bearing}`);
    near(Geo.distance(f.center, pr.toGeo({ x: 0, y: 0 })), 0, 0.02);
  }
  // Una casa en L entra entera.
  const ell = [[0, 0], [12, 0], [12, 5], [5, 5], [5, 15], [0, 15]].map(([x, y]) => pr.toGeo({ x, y }));
  const f = RoofJob.frame([ell], 3);
  for (const p of ell) assert.ok(contains(f.corners, p));
});

test("techo: el traslape se cumple en el techo y las líneas van a lo largo", () => {
  const [map] = RoofJob.components([house(10, 14, 30)], { roofHeight: 6.5, above: 10 });
  assert.equal(map.altitude, 16.5);
  const plan = MapPlanner.plan(map);
  const [across, along] = MapPlanner.footprint(cameraFor(map), 10);
  near(100 * (1 - plan.lineSpacing / across), RoofJob.SIDE_OVERLAP, 1e-9);
  near(100 * (1 - plan.photoSpacing / along), RoofJob.FRONT_OVERLAP, 1e-9);
  near(plan.gsdCmPerPx, MapPlanner.gsd(cameraFor(map), 10), 1e-12);
  const leg = plan.legs[0];
  near(Geo.bearing(leg.start, leg.end) % 180, 30, 0.2);
});

test("techo: las vueltas miran al techo, ven el edificio entero y no bajan de lo seguro", () => {
  for (const [w, l, roofHeight, above] of [[8, 10, 3.5, 12], [10, 14, 3.5, 6], [13, 20, 6.5, 12], [30, 45, 9.5, 20], [10, 14, 25, 12]]) {
    const rings = RoofJob.components([house(w, l, 20)], { roofHeight, above }).slice(1);
    assert.equal(rings.length, RoofJob.RINGS.length);
    rings.forEach((ring, k) => {
      near(-OrbitPlanner.gimbalPitch(ring), RoofJob.RINGS[k], 0.4);
      assert.ok(ring.altitude >= RoofJob.RING_ALTITUDE - 0.05 && ring.altitude >= roofHeight + RoofJob.RING_CLEARANCE - 0.05, `altura ${ring.altitude}`);
      // La media diagonal, vista de frente, cabe en la mitad del ancho de la foto.
      const [footWidth] = MapPlanner.footprint(cameraFor(ring), Math.hypot(ring.radius, ring.altitude - roofHeight));
      assert.ok(Math.hypot(w, l) / 2 < footWidth / 2, `${w}×${l} no cabe`);
      const { photoCount } = OrbitPlanner.plan(ring);
      assert.ok(photoCount >= 20 && photoCount <= 60, `${photoCount} fotos`);
      assert.ok(ring.photoInterval >= 2 && ring.speed >= 1 && ring.speed <= 4);
    });
  }
});

test("techo: la misión se guarda y se lee igual", () => {
  const plan = newPlan("Techo 1", RoofJob.components([house(10, 14, 30)], {}));
  const back = normalizePlan(JSON.parse(JSON.stringify(plan)));
  assert.deepEqual(back.components, plan.components);
  assert.equal(new Set(plan.components.map((c) => c.id)).size, 3);
});

test("techo: sin vueltas, sin bajar la exposición y lo que no se puede", () => {
  const roofs = [house(10, 14, 30)];
  const only = RoofJob.components(roofs, { rings: false, white: false });
  assert.equal(only.length, 1);
  assert.equal(only[0].ev, null);
  assert.equal(only[0].exposureMode, null);
  assert.match(RoofJob.problem([], RoofJob.defaults()), /Escoge/);
  assert.match(RoofJob.problem([house(10, 300, 0)], RoofJob.defaults()), /300 m/);
  assert.match(RoofJob.problem(roofs, { roofHeight: 1, above: 12 }), /altura/);
  assert.match(RoofJob.problem(roofs, { roofHeight: 3, above: Number.NaN }), /distancia/);
  assert.deepEqual(RoofJob.components(roofs, { above: 2 }), []);
  // Dos esquinas, o todas en una línea, no son un techo.
  assert.equal(RoofJob.frame([roofs[0].slice(0, 2)]), null);
  assert.equal(RoofJob.frame([[[18, -66], [18.0001, -66], [18.0002, -66]]]), null);
});

const way = (id, outline, tags = { building: "yes" }) => ({ type: "way", id, tags, geometry: [...outline, outline[0]].map(([lat, lon]) => ({ lat, lon })) });

test("edificios: se leen los de OpenStreetMap y gana la casa más pequeña", () => {
  const big = house(40, 60, 0);
  const small = house(8, 10, 0);
  const list = readBuildings({
    elements: [
      way(1, big),
      way(2, small, { building: "house", "building:levels": "2", height: "7,5 m" }),
      way(3, small, { building: "no" }),
      way(4, small, { highway: "service" }),
      { type: "relation", id: 5, tags: { building: "yes" }, members: [{ type: "way", role: "outer", geometry: way(0, big).geometry }, { type: "way", role: "inner", geometry: way(0, small).geometry }] },
      { type: "way", id: 6, tags: { building: "yes" } },
    ],
  });
  assert.deepEqual(list.map((b) => b.id), ["w2", "w1", "r5"]);
  assert.deepEqual([list[0].floors, list[0].height, list[0].outline.length], [2, 7.5, 4]);
  near(list[0].area, 80, 0.1);
  assert.deepEqual(readBuildings(null), []);
});

test("edificios: no se piden dos veces, y si un servidor falla contesta el otro", async () => {
  const asked = [];
  const fetch = async (server, { body }) => {
    asked.push(server);
    assert.match(body.get("data"), /way\[building\]/);
    if (server === "malo") return { ok: false, status: 504 };
    return { ok: true, json: async () => ({ elements: [way(7, house(10, 14, 0))] }) };
  };
  const buildings = createBuildings({ fetch, servers: ["malo", "bueno"] });
  const box = [18.179, -65.821, 18.181, -65.819];
  assert.equal(await buildings.load(box), true);
  assert.deepEqual(asked, ["malo", "bueno"]);
  assert.equal(buildings.at(pr.toGeo({ x: 1, y: 2 })).id, "w7");
  assert.equal(buildings.at(pr.toGeo({ x: 9, y: 2 })), null);
  // Un poco al lado sigue dentro de lo que se trajo de más.
  assert.equal(await buildings.load(box.map((v, i) => v + (i % 2 ? 0.0002 : 0.0002))), false);
  assert.equal(await buildings.load([18, -66, 18.1, -65.9]), false);
  assert.equal(asked.length, 2);
  await assert.rejects(createBuildings({ fetch, servers: ["malo"] }).load(box), /504/);
});

test("edificios: correr un contorno lo mueve sin deformarlo", () => {
  const outline = house(10, 14, 30);
  const moved = shifted(outline, { x: 3, y: -4 });
  moved.forEach((p, i) => near(Geo.distance(p, outline[i]), 5, 0.01));
  near(Geo.area(moved), Geo.area(outline), 0.01);
  assert.equal(shifted(outline, { x: 0, y: 0 }), outline);
});
