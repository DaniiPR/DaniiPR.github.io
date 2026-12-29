// Cobertura de fotos después del vuelo: los mismos números que PhotoCoverageTest.kt de la app.
// Correr con: node --test mini4pro/test/coverage.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { FlightPreview, PhotoCoverage, PlanPlanner, newMapComponent, newOrbitComponent, newPlan, projection } from "../planner.js";

const pr = projection([18.18, -65.82]);
const geo = (x, y) => {
  const g = pr.toGeo({ x, y });
  return [Math.round(g[0] * 1e7) / 1e7, Math.round(g[1] * 1e7) / 1e7];
};

function coveragePlan() {
  const plan = newPlan("Cobertura", [
    { ...newMapComponent([geo(-80, 20), geo(80, 20), geo(80, 160), geo(-80, 160)]), altitude: 40, photoSize: "12mp" },
    { ...newOrbitComponent(geo(150, 200)), altitude: 30, radius: 25 },
  ]);
  plan.takeoff = geo(0, -20);
  return plan;
}

/** El vuelo paró a mitad del mapa: las primeras 78 fotos, un poco movidas, una sin GPS y una inclinada. */
function stoppedFlight(plan) {
  const planned = PhotoCoverage.plannedPhotos(FlightPreview.timeline(plan));
  const photos = planned.slice(0, 78).map((p, i) => ({ position: p.position, altitude: p.altitude + 0.5 * Math.sin(i), yaw: p.yaw + 2, pitch: -90 }));
  photos.push({ position: null, altitude: 40, yaw: 0, pitch: -90 }, { position: geo(0, 50), altitude: 40, yaw: 0, pitch: -30 });
  return { planned, photos };
}

test("cobertura: el vuelo que paró deja un hueco y una misión para repetirlo", () => {
  const plan = coveragePlan();
  const { planned, photos } = stoppedFlight(plan);
  assert.equal(planned.length, 130);
  assert.deepEqual(planned[0], { position: [18.1801797, -65.82073319580802], altitude: 40, yaw: 0, pitch: -90, componentId: plan.components[0].id });
  const r = PhotoCoverage.check(plan, photos);
  const [m] = r.maps;
  assert.deepEqual([m.name, m.cell, m.cells, m.gaps, m.gapArea, m.gapCells.length], ["Mapa", 2, 5600, 1549, 6196, 1549]);
  assert.ok(Math.abs(m.covered - 0.7233928571428572) < 1e-12);
  assert.deepEqual(m.regions, [{ corners: [[18.1801348, -65.8198582], [18.1801348, -65.8191963], [18.1814823, -65.8191963], [18.1814823, -65.8198582]], area: 6196 }]);
  assert.deepEqual([r.used, r.total], [78, 80]);
  assert.deepEqual(PhotoCoverage.lines(r), [
    { level: "warn", text: "«Mapa»: 1 hueco con pocas fotos, 6,196 m² (72.3 % bien cubierto)" },
    { level: "info", text: "Fotos que cuentan: 78 de 80 (sin posición o inclinadas)" },
  ]);
  const refly = PhotoCoverage.reflyPlan(plan, r);
  assert.equal(refly.name, "Cobertura · huecos");
  assert.equal(refly.components.length, 1);
  assert.equal(refly.components[0].name, "Hueco 1 · Mapa");
  assert.deepEqual(refly.components[0].boundary, m.regions[0].corners);
  assert.deepEqual(refly.takeoff, plan.takeoff);
  const route = PlanPlanner.plan(refly);
  assert.ok(Math.abs(route.durationSeconds - 510.81438523824005) < 1e-6, String(route.durationSeconds));
  assert.equal(route.photoCount, 70);

  // Con todas las fotos del plan no hay huecos.
  const full = PhotoCoverage.check(plan, planned);
  assert.deepEqual([full.maps[0].gaps, full.maps[0].covered, full.maps[0].regions.length], [0, 1, 0]);
  assert.equal(PhotoCoverage.lines(full)[0].text, "«Mapa»: bien cubierto (100.0 % con 3 fotos o más)");
  assert.equal(PhotoCoverage.reflyPlan(plan, full), null);
  assert.equal(PhotoCoverage.check(newPlan("Sin mapas", [newOrbitComponent(geo(0, 0))]), photos), null);
});

test("cobertura: registro de fotos de la app y XMP de DJI", () => {
  const log = [
    "# mini4pro-fotos inicio=1798218000000 casa=18.18,-65.82",
    "foto,hora_utc,hora_ms,guardada_ms,origen,indice,hora_camara,tipo,latitud,longitud,altura_m,velocidad_ms,vertical_ms,rumbo,gimbal_pitch,gimbal_roll,gimbal_yaw",
    "1,2026-12-25T13:00:01.000Z,1798218001000,1798218001400,disparo,1,2026:12:25 09:00:01,JPEG,18.18010000,-65.82010000,40.20,5.00,0.00,90.0,-89.9,0.0,91.5",
    "2,2026-12-25T13:00:03.000Z,1798218003000,1798218003400,archivo,2,,JPEG,,,40.10,5.00,0.00,90.0,-90.0,0.0,",
    "3,cortada",
  ].join("\n");
  assert.deepEqual(PhotoCoverage.parseLog(log), [
    { position: [18.1801, -65.8201], altitude: 40.2, yaw: 91.5, pitch: -89.9 },
    { position: null, altitude: 40.1, yaw: 90, pitch: -90 },
  ]);
  assert.equal(PhotoCoverage.parseLog("latitud,longitud\n1,2"), null);
  const xmp = '<x:xmpmeta><rdf:Description drone-dji:GpsLatitude="18.18012345" drone-dji:GpsLongtitude="-65.82012345" drone-dji:RelativeAltitude="+40.10" drone-dji:GimbalPitchDegree="-90.00" drone-dji:GimbalYawDegree="+12.30" drone-dji:FlightYawDegree="+11.00"/></x:xmpmeta>';
  assert.deepEqual(PhotoCoverage.fromXmp(xmp), { position: [18.18012345, -65.82012345], altitude: 40.1, yaw: 12.3, pitch: -90 });
  // La velocidad viene al norte, al este y hacia abajo.
  assert.deepEqual(PhotoCoverage.fromXmp(`${xmp} drone-dji:FlightXSpeed="+1.5" drone-dji:FlightYSpeed="-0.3" drone-dji:FlightZSpeed="+0.2"`).speed, [-0.3, 1.5, -0.2]);
  assert.equal(PhotoCoverage.fromXmp("sin datos"), null);
});
