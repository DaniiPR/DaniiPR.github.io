// Mover, girar y escalar la misión entera: los mismos números que PlanTransformTest.kt de la app.
// Correr con: node --test mini4pro/test/transform.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  Geo, PlanTransform, newCommand, newCommandsComponent, newCorridorComponent, newFacadeComponent, newMapComponent, newOrbitComponent,
  newPanoComponent, newPhotoComponent, newPlan, newWaypoint, newWaypointsComponent, newZoneComponent, projection,
} from "../planner.js";

const pr = projection([18.18, -65.82]);
const geo = (x, y) => {
  const g = pr.toGeo({ x, y });
  return [Math.round(g[0] * 1e7) / 1e7, Math.round(g[1] * 1e7) / 1e7];
};

/** Un componente de cada tipo, con rumbos fijos donde los hay. */
function allTypes() {
  const plan = newPlan("Mover", [
    { ...newMapComponent([geo(-50, 0), geo(50, 0), geo(50, 80), geo(-50, 80)]), direction: 350, start: geo(50, 80), heading: "custom", headingAngle: 10, headingReference: "north" },
    { ...newCorridorComponent([geo(100, 0), geo(200, 50)]), width: 30 },
    { ...newOrbitComponent(geo(0, 200)), radius: 40, finalRadius: 20, startBearing: 90, heading: "custom", headingAngle: 270 },
    newWaypointsComponent([{ ...newWaypoint(geo(-100, 100), 30), heading: 45 }, newWaypoint(geo(-120, 150), 35)]),
    { ...newPhotoComponent(geo(30, 30)), heading: 180 },
    { ...newPanoComponent(geo(-30, -30)), heading: 0 },
    newFacadeComponent("line", [geo(0, 300), geo(40, 300)]),
    newCommandsComponent(geo(10, 10), [newCommand("heading", 350), newCommand("wait", 5)]),
    newZoneComponent("circle", [geo(150, 150), geo(170, 150)]),
  ]);
  plan.takeoff = geo(0, -60);
  return plan;
}

test("mover: 100 m al este, 50 al sur, 30° a la derecha y 1.5 veces más grande", () => {
  const plan = allTypes();
  assert.deepEqual(PlanTransform.pivot(plan), [18.181212700000003, -65.8196218]);
  const t = PlanTransform.apply(plan, { east: 100, north: -50, rotate: 30, scale: 1.5 });
  const [map, corridor, orbit, waypoints, photo, pano, facade, commands, zone] = t.components;
  assert.deepEqual(map.boundary[0], [18.1797946, -65.8207391]);
  assert.deepEqual(map.start, [18.1800543, -65.8189434]);
  assert.equal(map.direction, 20);
  assert.equal(map.headingAngle, 40);
  assert.deepEqual(corridor.path[1], [18.1786938, -65.8173138]);
  assert.equal(corridor.width, 45);
  assert.deepEqual(orbit.center, [18.1817915, -65.8187066]);
  assert.deepEqual([orbit.radius, orbit.finalRadius, orbit.startBearing, orbit.headingAngle], [60, 30, 120, 300]);
  assert.deepEqual(waypoints.points[0].position, [18.1812983, -65.820644]);
  assert.equal(waypoints.points[0].heading, 75);
  assert.equal(waypoints.points[1].heading, null);
  assert.deepEqual([photo.position, photo.heading, pano.heading], [[18.1796056, -65.8195436], 210, 30]);
  assert.deepEqual(facade.boundary[1], [18.182689, -65.8175062]);
  assert.deepEqual(commands.commands, [{ type: "heading", value: 20 }, { type: "wait", value: 5 }]);
  assert.deepEqual(zone.boundary[1], [18.1800628, -65.8169731]);
  assert.deepEqual(t.takeoff, [18.1787575, -65.8205504]);
  // La original queda igual.
  assert.deepEqual(plan.components[0].boundary[0], geo(-50, 0));
  // Las distancias crecen 1.5 veces.
  const before = Geo.distance(plan.components[0].boundary[0], plan.components[0].boundary[1]);
  const after = Geo.distance(map.boundary[0], map.boundary[1]);
  assert.ok(Math.abs(after / before - 1.5) < 1e-4);
});

test("mover: sin cambios queda igual y llevar el centro a otro punto", () => {
  const plan = allTypes();
  const same = PlanTransform.apply(plan, { rotate: 360 });
  assert.deepEqual(same.components[2].center, plan.components[2].center);
  assert.equal(same.components[0].direction, 350);
  const offset = PlanTransform.offsetTo(plan, geo(500, 500));
  assert.ok(Math.abs(offset.east - 460.002477569524) < 1e-6);
  assert.ok(Math.abs(offset.north - 365.0071479997746) < 1e-6);
  const moved = PlanTransform.apply(plan, offset);
  const pivot = PlanTransform.pivot(moved);
  assert.ok(Geo.distance(pivot, geo(500, 500)) < 0.05);
  assert.equal(PlanTransform.pivot(newPlan("Vacía", [])), null);
});
