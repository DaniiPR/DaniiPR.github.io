// GPX y GeoJSON de la misión, y CSV de Litchi y GPX como waypoints: los mismos números que
// PlanFormatsTest.kt de la app. Correr con: node --test mini4pro/test/formats.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { exportGeoJson, exportGpx, importGpx, importLitchiCsv, newMapComponent, newOrbitComponent, newPhotoComponent, newPlan, newZoneComponent, projection } from "../planner.js";

const pr = projection([18.18, -65.82]);
const geo = (x, y) => {
  const g = pr.toGeo({ x, y });
  return [Math.round(g[0] * 1e7) / 1e7, Math.round(g[1] * 1e7) / 1e7];
};

function formatsPlan() {
  const plan = newPlan("Formatos & más", [
    { ...newMapComponent([geo(-40, 20), geo(40, 20), geo(40, 80), geo(-40, 80)]), altitude: 40, photoSize: "12mp" },
    { ...newOrbitComponent(geo(100, 150)), altitude: 30, radius: 25, captureMode: "photo", photoInterval: 4 },
    { ...newPhotoComponent(geo(-60, 120)), altitude: 25 },
    newZoneComponent("circle", [geo(0, 200), geo(20, 200)]),
  ]);
  plan.takeoff = geo(0, -20);
  return plan;
}

const LITCHI = [
  "latitude,longitude,altitude(m),heading(deg),curvesize(m),rotationdir,gimbalmode,gimbalpitchangle," +
    Array.from({ length: 15 }, (_, i) => `actiontype${i + 1},actionparam${i + 1}`).join(",") +
    ",altitudemode,speed(m/s),poi_latitude,poi_longitude,poi_altitude(m),poi_altitudemode,photo_timeinterval,photo_distinterval",
  "18.18,-65.82,30,-90,0,0,2,-45,1,0," + Array(14).fill("-1,0").join(",") + ",0,6.5,0,0,0,0,-1,-1",
  "18.1802,-65.8201,35.5,10,0,0,0,0,0,2500,2,0," + Array(13).fill("-1,0").join(",") + ",0,0,0,0,0,0,-1,-1",
].join("\n");

test("formatos: GPX de la ruta", () => {
  const lines = exportGpx(formatsPlan()).split("\n");
  assert.equal(lines.length, 127);
  assert.deepEqual(lines.slice(2, 7), [
    "<metadata><name>Formatos &amp; más</name><desc>Alturas en metros sobre el despegue</desc></metadata>",
    '<wpt lat="18.1798203" lon="-65.8200000"><ele>0.0</ele><name>Despegue</name></wpt>',
    '<wpt lat="18.1804492" lon="-65.8200000"><name>1. Mapa</name></wpt>',
    '<wpt lat="18.1813475" lon="-65.8190545"><name>2. Órbita</name></wpt>',
    '<wpt lat="18.1810780" lon="-65.8205673"><name>3. Foto</name></wpt>',
  ]);
  const trkpts = lines.filter((l) => l.startsWith("<trkpt"));
  assert.equal(trkpts.length, 116);
  assert.equal(trkpts[5], '<trkpt lat="18.1803735" lon="-65.8203259"><ele>40.0</ele></trkpt>');
  // Lo que exporta se vuelve a leer como waypoints, con las alturas.
  const back = importGpx(lines.join("\n"));
  assert.equal(back.name, "Formatos & más");
  assert.equal(back.components[0].points.length, 99);
  assert.deepEqual(back.components[0].points[0].position, [18.1798203, -65.82]);
  assert.equal(back.components[0].points[0].altitude, 40);
});

test("formatos: GeoJSON", () => {
  const gj = JSON.parse(exportGeoJson(formatsPlan()));
  assert.equal(gj.type, "FeatureCollection");
  assert.deepEqual(
    gj.features.map((f) => [f.properties.name, f.properties.type, f.geometry.type]),
    [
      ["Mapa", "map", "Polygon"],
      ["Órbita", "orbit", "Point"],
      ["Foto", "photo", "Point"],
      ["Zona restringida", "zone", "Point"],
      ["Ruta", "route", "LineString"],
      ["Fotos", "photos", "MultiPoint"],
      ["Despegue", "takeoff", "Point"],
    ],
  );
  assert.deepEqual(gj.features[0].geometry.coordinates[0][1], [-65.8196218, 18.1801797]);
  assert.equal(gj.features[0].geometry.coordinates[0].length, 5);
  assert.equal(gj.features[1].properties.radius, 25);
  assert.equal(gj.features[3].properties.radius, 20);
  assert.equal(gj.features[4].geometry.coordinates.length, 116);
  assert.deepEqual(gj.features[4].geometry.coordinates[3], [-65.8203259, 18.1801797, 40]);
  assert.equal(gj.features[4].properties.seconds, 379);
  assert.equal(gj.features[5].properties.count, 39);
});

test("formatos: CSV de Litchi y GPX de otros", () => {
  const litchi = importLitchiCsv(LITCHI);
  const [c] = litchi.components;
  assert.equal(c.type, "waypoints");
  assert.deepEqual([c.altitude, c.speed, c.terrainFollow], [30, 6.5, false]);
  assert.deepEqual(
    c.points.map((p) => [p.position, p.altitude, p.heading, p.gimbalPitch, p.action, p.hoverSeconds]),
    [
      [[18.18, -65.82], 30, 270, -45, "photo", 3],
      [[18.1802, -65.8201], 35.5, 10, null, "hover", 3],
    ],
  );
  assert.deepEqual(litchi.skipped, ["las acciones de video, giro y gimbal de Litchi"]);
  assert.equal(importLitchiCsv("lat,lon\n1,2"), null);

  const gpx = importGpx('<?xml version="1.0"?><gpx><rte><name>Ruta</name><rtept lat="18.1" lon="-65.9"><ele>120</ele></rtept><rtept lat="18.2" lon="-65.8"/></rte></gpx>');
  assert.equal(gpx.name, "Ruta");
  assert.deepEqual(gpx.components[0].points.map((p) => [p.position, p.altitude]), [[[18.1, -65.9], 30], [[18.2, -65.8], 30]]);
  assert.equal(importGpx("<kml></kml>"), null);
});
