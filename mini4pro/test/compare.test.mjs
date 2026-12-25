// Plan contra vuelo real: los mismos números que FlightCompareTest.kt de la app.
// Correr con: node --test mini4pro/test/compare.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { FlightCompare, FlightPreview, newMapComponent, newOrbitComponent, newPanoComponent, newPlan, parseFlightLog, projection } from "../planner.js";

const near = (actual, expected, tolerance, message) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${message ?? ""} ${actual} vs ${expected}`);

const pr = projection([18.18, -65.82]);
const geo = (x, y) => pr.toGeo({ x, y });

/** El plan de vuelo-comparar.csv: un mapa, una órbita y una panorámica. El vuelo se corrió 1.5 m al este y paró en el mapa. */
function comparePlan() {
  const plan = newPlan("Comparar", [
    { ...newMapComponent([geo(-60, 40), geo(60, 40), geo(60, 140), geo(-60, 140)]), altitude: 40, photoSize: "12mp" },
    { ...newOrbitComponent(geo(150, 200)), altitude: 30, radius: 35 },
    { ...newPanoComponent(geo(-120, 260)), altitude: 50 },
  ]);
  plan.takeoff = geo(0, -30);
  return plan;
}

test("comparar: el vuelo que paró a mitad del mapa", () => {
  const log = parseFlightLog(readFileSync(new URL("./vuelo-comparar.csv", import.meta.url), "utf8"));
  assert.equal(log.source, "Mini4Pro");
  assert.equal(log.start, 1798218000000);
  assert.equal(log.samples.length, 446);
  assert.ok(log.timed);
  const r = FlightCompare.compare(FlightPreview.timeline(comparePlan()), log.samples);
  near(r.plannedLength, 1022.084916377, 1e-6);
  near(r.covered, 0.690200710215, 1e-9);
  near(r.meanOffset, 1.434645257316, 1e-9);
  near(r.maxOffset, 9.015374990784, 1e-9);
  near(r.meanHeight, 0.504992755271, 1e-9);
  near(r.maxHeight, -0.8, 1e-9);
  assert.equal(r.flownSeconds, 445);
  near(r.plannedSeconds, 773.838431150538, 1e-6);
  assert.deepEqual(r.missed.map((run) => run.length), [9, 216, 1]);
  const bands = { near: 0, fair: 0, far: 0, away: 0 };
  for (const t of r.track) bands[FlightCompare.band(t.offset)]++;
  assert.deepEqual(bands, { near: 397, fair: 8, far: 8, away: 33 });
  near(r.track.filter((t) => t.offset !== null).reduce((sum, t) => sum + t.offset, 0), 761.755357822, 1e-6);
  assert.deepEqual(FlightCompare.lines(r, { taken: 40, planned: 52 }), [
    { level: "warn", text: "Voló el 69 % de la ruta: lo que faltó va en rojo en el mapa" },
    { level: "warn", text: "Pasó a 1.4 m de la ruta en promedio (lo más lejos, 9.0 m)" },
    { level: "ok", text: "Altura: 0.5 m de diferencia en promedio (lo más, 0.8 m más bajo)" },
    { level: "warn", text: "Fotos: 40 de 52" },
    { level: "info", text: "En el aire 7:25; el estimado era 12:54" },
  ]);
  assert.equal(FlightCompare.compare(FlightPreview.timeline(comparePlan()), []), null);
});

test("comparar: registros de AirData, Litchi, FlightReader y GPX", () => {
  const airdata = parseFlightLog(
    [
      "time(millisecond),datetime(utc),latitude,longitude,height_above_takeoff(feet),height_above_ground_at_drone_location(feet),altitude_above_seaLevel(feet),speed(mph),isPhoto,isVideo,max_altitude(feet),altitude(feet)",
      "0,2026-11-03 16:27:46,18.18,-65.82,0,0,100,0,0,0,0,0",
      "100,2026-11-03 16:27:46,18.18001,-65.82,10,10,110,1,1,0,10,10",
      "200,2026-11-03 16:27:46,18.18002,-65.82,20,20,120,1,1,0,20,20",
      "300,2026-11-03 16:27:46,18.18003,-65.82,30,30,130,1,0,0,30,30",
      "400,2026-11-03 16:27:46,18.18004,-65.82,30,30,130,1,1,0,30,30",
    ].join("\n"),
  );
  assert.equal(airdata.source, "AirData");
  assert.equal(airdata.start, Date.parse("2026-11-03T16:27:46Z"));
  assert.equal(airdata.photos, 2);
  assert.deepEqual(airdata.samples[2], { seconds: 0.2, position: [18.18002, -65.82], altitude: 20 * 0.3048 });

  const litchi = parseFlightLog("latitude,longitude,altitude(m),ultrasonicHeight(m),speed(m/s),time(millisecond),isTakingPhoto\n18.1,-65.8,12.5,0,3,1000,0\n18.2,-65.8,13,0,3,2000,1\n");
  assert.equal(litchi.source, "Litchi");
  assert.equal(litchi.photos, 1);
  assert.deepEqual(litchi.samples.map((s) => [s.seconds, s.altitude]), [[0, 12.5], [1, 13]]);

  const reader = parseFlightLog('"CUSTOM.updateTime [local]","OSD.flyTime [s]","OSD.latitude","OSD.longitude","OSD.height [ft]","OSD.heightMax [ft]","CAMERA.isPhoto"\n"12:00:00","0.0","18.1","-65.8","0","0","False"\n"12:00:01","0.5","18.10001","-65.8","10","10","True"\n');
  assert.equal(reader.source, "FlightReader");
  assert.equal(reader.photos, 1);
  assert.deepEqual(reader.samples[1], { seconds: 0.5, position: [18.10001, -65.8], altitude: 3.048 });

  const semicolons = parseFlightLog("lat;lon;height\n18,1;-65,8;5\n18.1;-65.8;5\n");
  assert.deepEqual(semicolons.samples.map((s) => s.position), [[18.1, -65.8], [18.1, -65.8]]);
  assert.equal(semicolons.timed, false);

  const gpx = parseFlightLog(
    '<?xml version="1.0"?><gpx><trk><desc>Altura sobre el despegue</desc><trkseg><trkpt lat="18.1" lon="-65.8"><ele>0.0</ele><time>2026-11-03T16:27:46Z</time></trkpt><trkpt lat="18.1001" lon="-65.8"><ele>12.5</ele><time>2026-11-03T16:27:48Z</time></trkpt></trkseg></trk></gpx>',
  );
  assert.deepEqual(gpx.samples[1], { seconds: 2, position: [18.1001, -65.8], altitude: 12.5 });
  const other = parseFlightLog('<gpx><trkpt lon="-65.8" lat="18.1"><ele>100</ele></trkpt><trkpt lat="18.2" lon="-65.8"><ele>130</ele></trkpt></gpx>');
  assert.deepEqual(other.samples.map((s) => s.altitude), [0, 30]);
  assert.equal(parseFlightLog("hola,mundo\n1,2"), null);
  assert.equal(parseFlightLog(""), null);
});
