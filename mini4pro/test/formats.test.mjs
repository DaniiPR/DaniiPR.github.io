// GPX y GeoJSON de la misión, y CSV de Litchi y GPX como waypoints: los mismos números que
// PlanFormatsTest.kt de la app. Correr con: node --test mini4pro/test/formats.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { exportGeoJson, exportGpx, importDronelink, importGpx, importKml, importLitchiCsv, newMapComponent, newOrbitComponent, newPhotoComponent, newPlan, newZoneComponent, projection } from "../planner.js";
import { CoordinateFile } from "../coordinate-file.js";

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

test("formatos: un archivo dañado no se traga números ni letras imposibles", () => {
  const kml = importKml(`<kml><Document><name>Finca&#99999999;&#x110000;&#0; &#209;u</name>
    <Placemark><name>Línea</name><LineString><coordinates>-66.05,18.4,0 NaN,18.4 -66.05,Infinity -400,18.4 -66.04,95 -66.04 -66.04,18.41,NaN</coordinates></LineString></Placemark>
    <Placemark><Polygon><outerBoundaryIs><LinearRing><coordinates>-66.05,18.4 -66.04,18.4 -66.04,18.41</coordinates></LinearRing></outerBoundaryIs>
      <innerBoundaryIs><LinearRing><coordinates>-66.045,18.402 1e300,18.402 -66.044,18.403</coordinates></LinearRing></innerBoundaryIs></Polygon></Placemark></Document></kml>`);
  assert.equal(kml.name, "Finca Ñu");
  assert.deepEqual(kml.components[0].path, [[18.4, -66.05], [18.41, -66.04]]);
  assert.deepEqual([kml.components[1].boundary.length, kml.components[1].exclusions], [3, []]);

  const litchi = importLitchiCsv("latitude,longitude,altitude(m),heading(deg),speed(m/s),curvesize(m),poi_latitude,poi_longitude\n18.4,-66.05,30,NaN,Infinity,x,400,-66\nNaN,-66.05,30,0,5,0,0,0\n18.4,-66.06,NaN,0,5,0,0,0\n18.41,-66.05,1e300,0,5,0,0,0\n18.41,-66.05,40,10,5,0,0,0\n");
  assert.deepEqual(litchi.components[0].points.map((p) => [p.position, p.altitude, p.heading]), [[[18.4, -66.05], 30, null], [[18.41, -66.05], 40, 10]]);
  assert.deepEqual([litchi.components[0].speed, litchi.components[0].poi], [5, null]);

  const gpx = importGpx('<gpx><metadata><name></name><desc>sobre el despegue</desc></metadata><rte><rtept lat="18.4" lon="-66.05"><ele>NaN</ele></rtept><rtept lat="NaN" lon="-66.05"/><rtept lat="91" lon="-66.05"/></rte></gpx>');
  assert.deepEqual([gpx.name, gpx.components[0].points.map((p) => [p.position, p.altitude])], [null, [[[18.4, -66.05], 30]]]);

  const dronelink = (latitude) => JSON.stringify({ type: "PlanComponent", coordinate: { latitude, longitude: -66.05 }, rootComponent: { type: "ListComponent", childComponents: [] } });
  assert.deepEqual(importDronelink(dronelink(18.4)).plan.takeoff, [18.4, -66.05]);
  assert.equal(importDronelink(dronelink(1e300)), null);

  const points = CoordinateFile.read("P1,18.4,-66.05,1e999\nP2,18.41,-66.05,12\n").points;
  assert.deepEqual(points.map((p) => [p.name, p.elevation]), [["P1", null], ["P2", 12]]);
});
