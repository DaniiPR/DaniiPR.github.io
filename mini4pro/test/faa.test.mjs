// Límites de altura de la FAA: los mismos números y textos que FaaCeilingTest.kt de la app, y lo que
// solo tiene la web (bajar y guardar). Correr con: node --test mini4pro/test/faa.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { FaaCeiling, FaaTiles, faaDateText } from "../faa.js";
import { createFaaSource } from "../faa-source.js";
import {
  FlightPreview,
  TerrainFollow,
  newMapComponent,
  newOrbitComponent,
  newPanoComponent,
  newPlan,
  newWaypoint,
  newWaypointsComponent,
  projection,
} from "../planner.js";

// Los fallos de estas pruebas son a propósito.
console.warn = () => {};

const near = (actual, expected, tolerance, message) => assert.ok(Math.abs(actual - expected) <= tolerance, `${message ?? ""} ${actual} vs ${expected}`);

/** Una celda como las da la FAA: 30″ de lado, con su esquina suroeste. */
function feature(id, west, south, properties) {
  const east = west + 0.0083333353;
  const north = south + 0.0083333353;
  return {
    type: "Feature",
    id,
    geometry: { type: "Polygon", coordinates: [[[west, south], [west, north], [east, north], [east, south], [west, south]]] },
    properties,
  };
}
const SJU = { MAP_EFF: "12/24/2026", APT1_FAAID: "SJU", APT1_ICAO: "TJSJ", APT1_NAME: "Luis Munoz Marin Intl", APT1_LAANC: 1, APT1_Enabled: "107-AA,107-FC,44809-AA", AIRSPACE_1: "C", UNIT: "Feet" };
const WEST = -66.0583327568269;
const SOUTH = 18.3916668231499;
const EAST = -66.0499994215316;
/** Dos celdas vecinas: la real de 200 pies y, al este, una de 100. */
const TWO = { type: "FeatureCollection", features: [feature(248995, WEST, SOUTH, { CEILING: 200, ...SJU }), feature(248996, EAST, SOUTH, { CEILING: 100, ...SJU })] };

const NOW = Date.parse("2026-12-25T16:00:00Z");
const DAY = 86400000;
/** Todas las baldosas bajadas en `at`, con estas celdas donde tocan. */
const grid = (cells, at = NOW) => (key) => {
  const [row, col] = FaaTiles.place(key);
  return { at, cells: FaaTiles.split({ south: row, west: col, north: row, east: col }, cells)[key] };
};
const cellsOf = (json) => FaaCeiling.parse(json).cells;

/** Metros desde un punto de la celda de 200, a 300 m de la raya con la de 100. */
const origin = [18.396, -66.05284];
const pr = projection(origin);
const geo = (x, y) => pr.toGeo({ x, y });

/** De la celda de 200 a la de 100: 50 m de altura y luego 40. */
function crossingPlan(altitudes = [50, 50, 40]) {
  const plan = newPlan("a", [{ ...newWaypointsComponent([newWaypoint(geo(0, 0), altitudes[0]), newWaypoint(geo(200, 0), altitudes[1]), newWaypoint(geo(600, 0), altitudes[2])]) }]);
  plan.takeoff = geo(-50, 0);
  plan.finishAction = "HOVER";
  return plan;
}

const flat = { elevation: () => 5 };
/** El suelo baja 20 m hacia el este, a partir de los 100 m. */
const slope = { elevation: (p) => 5 - Math.min(20, Math.max(0, pr.toLocal(p).x - 100) / 10) };
function check(plan, terrain, tile, homeAltitude = null) {
  const timeline = FlightPreview.timeline(plan);
  const ref = terrain ? TerrainFollow.reference(terrain, terrain.elevation(timeline.takeoff)) : null;
  return FaaCeiling.check(plan, timeline, ref, tile, homeAltitude);
}

test("faa: lee las celdas del servidor", () => {
  const r = FaaCeiling.parse(TWO);
  assert.equal(r.count, 2);
  assert.equal(r.skipped, 0);
  assert.equal(r.more, false);
  assert.deepEqual(r.cells[0], {
    id: 248995,
    ceiling: 200,
    place: "Luis Munoz Marin Intl (SJU)",
    airspace: "C",
    laanc: true,
    part107: true,
    recreational: true,
    effective: "24 dic 2026",
    south: SOUTH,
    west: WEST,
    north: SOUTH + 0.0083333353,
    east: WEST + 0.0083333353,
  });
});

test("faa: con campos que faltan no se inventa nada", () => {
  const bare = cellsOf({ type: "FeatureCollection", features: [feature(1, WEST, SOUTH, {}), feature(undefined, EAST, SOUTH, null)] });
  for (const cell of bare) {
    assert.equal(cell.ceiling, null);
    assert.equal(cell.place, "un aeropuerto");
    assert.equal(cell.laanc, null);
    assert.equal(cell.part107, null);
    assert.equal(cell.recreational, null);
    assert.equal(cell.effective, null);
    assert.equal(FaaCeiling.label(cell), "Techo sin datos");
  }
  const odd = (properties) => cellsOf({ type: "FeatureCollection", features: [feature(1, WEST, SOUTH, properties)] })[0];
  assert.equal(odd({ CEILING: "300" }).ceiling, 300);
  assert.equal(odd({ CEILING: "" }).ceiling, null);
  assert.equal(odd({ CEILING: "alto" }).ceiling, null);
  assert.equal(odd({ CEILING: -1 }).ceiling, null);
  assert.equal(odd({ APT1_FAAID: "BQN" }).place, "BQN");
  assert.equal(odd({ APT1_NAME: "Uno", APT1_LAANC: 1, APT2_NAME: "Dos", APT2_LAANC: 1 }).place, "Uno / Dos");
  assert.equal(odd({ APT1_LAANC: 1, APT2_NAME: "Dos", APT2_LAANC: 1 }).laanc, true);
  assert.equal(odd({ APT1_LAANC: 1, APT2_NAME: "Dos", APT2_LAANC: 0 }).laanc, null);
  assert.equal(odd({ APT1_LAANC: 0 }).laanc, false);
  assert.equal(odd({ MAP_EFF: Date.parse("2026-10-29T00:00:00Z") }).effective, "29 oct 2026");
  assert.equal(odd({ MAP_EFF: "13/40/2026" }).effective, null);
});

test("faa: un error del servidor o una celda sin lugar no pasan por un mapa vacío", () => {
  assert.throws(() => FaaCeiling.parse({ error: { code: 400, message: "Invalid query" } }), /Invalid query/);
  assert.throws(() => FaaCeiling.parse(null));
  assert.throws(() => FaaCeiling.parse({ type: "FeatureCollection" }));
  const broken = { type: "FeatureCollection", features: [{ type: "Feature", id: 1, geometry: null, properties: { CEILING: 0 } }, { type: "Feature", geometry: { type: "Polygon", coordinates: [[[0, "x"]]] } }] };
  assert.equal(FaaCeiling.parse(broken).skipped, 2);
  // Una celda en dos partes son dos recuadros.
  const [a, b] = [feature(1, WEST, SOUTH, { CEILING: 50 }), feature(1, EAST, SOUTH, {})].map((f) => f.geometry.coordinates);
  assert.equal(cellsOf({ type: "FeatureCollection", features: [{ type: "Feature", id: 9, geometry: { type: "MultiPolygon", coordinates: [a, b] }, properties: { CEILING: 50 } }] }).length, 2);
  // Las páginas que faltan, diga donde lo diga.
  assert.equal(FaaCeiling.parse({ ...TWO, exceededTransferLimit: true }).more, true);
  assert.equal(FaaCeiling.parse({ ...TWO, properties: { exceededTransferLimit: true } }).more, true);
});

test("faa: la celda en un punto y en la raya entre dos", () => {
  const cells = cellsOf(TWO);
  assert.equal(FaaCeiling.at(cells, [18.395, -66.055]).ceiling, 200);
  assert.equal(FaaCeiling.at(cells, [18.395, -66.045]).ceiling, 100);
  // En la raya manda el techo más bajo.
  assert.equal(FaaCeiling.at(cells, [18.395, EAST]).ceiling, 100);
  assert.equal(FaaCeiling.at(cells, [SOUTH, -66.055]).ceiling, 200);
  assert.equal(FaaCeiling.at(cells, [SOUTH - 0.00001, -66.055]), null);
  assert.equal(FaaCeiling.near(cells, [SOUTH - 0.00005, -66.055], 6).length, 1);
  assert.equal(FaaCeiling.near(cells, [SOUTH - 0.00006, -66.055], 6).length, 0);
  assert.equal(FaaCeiling.at([], [18.395, -66.055]), null);
});

test("faa: baldosas, consultas y reparto", () => {
  assert.equal(FaaTiles.keyOf([18.395, -66.055]), "183_-661");
  assert.deepEqual(FaaTiles.covering({ south: 18.35, west: -66.15, north: 18.45, east: -66.05 }), ["183_-662", "183_-661", "184_-662", "184_-661"]);
  // Fuera de lo que cubre la FAA no se pide nada.
  assert.deepEqual(FaaTiles.covering({ south: 40.4, west: -3.8, north: 40.5, east: -3.6 }), []);
  assert.deepEqual(FaaTiles.blocks(["183_-662", "183_-661", "184_-662", "184_-661"]), [{ south: 183, west: -662, north: 184, east: -661 }]);
  assert.deepEqual(FaaTiles.blocks(["184_-661", "183_-662", "183_-661", "183_-659"]), [
    { south: 183, west: -662, north: 183, east: -661 },
    { south: 183, west: -659, north: 183, east: -659 },
    { south: 184, west: -661, north: 184, east: -661 },
  ]);
  const wide = Array.from({ length: 23 }, (_, i) => `183_${-670 + i}`);
  assert.deepEqual(FaaTiles.blocks(wide).map((b) => b.east - b.west + 1), [10, 10, 3]);
  const block = { south: 183, west: -661, north: 183, east: -661 };
  assert.ok(FaaTiles.url(block).includes("where=1%3D1&geometry=-66.1005,18.2995,-65.9995,18.4005&geometryType=esriGeometryEnvelope&inSR=4326"));
  assert.ok(FaaTiles.url(block).endsWith("&returnGeometry=true&outSR=4326&f=geojson"));
  assert.ok(FaaTiles.url(block, 2000).endsWith("&f=geojson&resultOffset=2000"));
  // Una celda pegada al borde (18.4) también va en la baldosa de arriba.
  const tiles = FaaTiles.split({ south: 183, west: -661, north: 184, east: -661 }, cellsOf(TWO));
  assert.equal(tiles["183_-661"].length, 2);
  assert.equal(tiles["184_-661"].length, 2);
  assert.deepEqual(FaaTiles.ofRoute(FlightPreview.timeline(crossingPlan())), ["183_-661", "184_-661"]);
});

test("faa: guardar y leer una baldosa", () => {
  const tile = { at: NOW, cells: cellsOf(TWO) };
  const back = FaaTiles.decode(JSON.parse(JSON.stringify(FaaTiles.encode(tile))));
  assert.equal(back.at, NOW);
  assert.equal(back.cells.length, 2);
  near(back.cells[0].south, SOUTH, 1e-7);
  assert.deepEqual({ ...back.cells[0], south: 0, west: 0, north: 0, east: 0, id: 0 }, { ...tile.cells[0], south: 0, west: 0, north: 0, east: 0, id: 0 });
  assert.equal(FaaTiles.decode({ at: "ayer", cells: [] }), null);
  assert.equal(FaaTiles.decode({ at: 1, cells: [[1, 2]] }), null);
  assert.equal(FaaTiles.decode(null), null);
});

test("faa: la ruta cruza dos celdas con techos distintos", () => {
  const r = check(crossingPlan(), flat, grid(cellsOf(TWO)));
  assert.equal(r.unknown, null);
  assert.equal(r.savedAt, NOW);
  assert.deepEqual(r.hits.map((h) => h.cell.ceiling), [200, 100]);
  assert.ok(r.hits.every((h) => h.measured));
  near(r.hits[0].agl, 50, 1e-9);
  // Entra en la de 100 a menos de 6 m de la raya, ya bajando.
  near(r.hits[1].agl, 47.5, 1e-9);
  near(r.hits[1].position[0], 18.396, 1e-9);
  near(r.hits[1].position[1], -66.0500, 1e-4);
  const issues = FaaCeiling.issues(r, NOW);
  assert.deepEqual(issues.map((i) => i.level), ["bad", "warn"]);
  assert.equal(
    issues[0].text,
    "La misión llega a 48 m sobre el suelo en «1. Waypoints» y aquí, por Luis Munoz Marin Intl (SJU), la FAA solo aprueba al instante hasta 30 m (100 pies): baja la altura o pide la autorización con tiempo",
  );
  assert.deepEqual(issues[0].position, r.hits[1].position);
  assert.equal(
    issues[1].text,
    "Espacio aéreo controlado de Luis Munoz Marin Intl (SJU): necesitas autorización LAANC. Aquí aprueban al instante hasta 61 m (200 pies) y la misión llega a 50 m sobre el suelo",
  );
});

test("faa: con el suelo más bajo que el despegue, la altura sobre él es mayor", () => {
  const plan = crossingPlan([45, 45, 45]);
  const r = check(plan, slope, grid(cellsOf(TWO)));
  near(r.hits[0].agl, 65, 1e-6);
  near(r.hits[1].agl, 65, 1e-6);
  assert.deepEqual(FaaCeiling.issues(r, NOW).map((i) => i.level), ["bad", "bad"]);
  // Sin el terreno se mide sobre el despegue, y se dice.
  const without = check(plan, null, grid(cellsOf(TWO)));
  assert.ok(without.hits.every((h) => !h.measured));
  near(without.hits[0].agl, 45, 1e-9);
  const issues = FaaCeiling.issues(without, NOW);
  assert.deepEqual(issues.map((i) => i.level), ["bad", "warn"]);
  assert.ok(issues[1].text.endsWith("hasta 61 m (200 pies) y la misión llega a 45 m sobre el despegue (sin datos del terreno para medirla sobre el suelo)"));
  // Con un hueco en los datos tampoco se da por medida.
  const holey = check(plan, { elevation: (p) => (pr.toLocal(p).x > 400 ? null : 5) }, grid(cellsOf(TWO)));
  assert.deepEqual(holey.hits.map((h) => h.measured), [true, false]);
});

test("faa: pasarse por centímetros se ve en los números", () => {
  const issue = (altitude) => FaaCeiling.issues(check(crossingPlan([altitude, altitude, altitude]), flat, grid(cellsOf({ ...TWO, features: [TWO.features[0]] }))), NOW)[0];
  assert.equal(issue(60.96).level, "warn");
  assert.equal(issue(61).level, "bad");
  assert.ok(issue(61).text.startsWith("La misión llega a 61.00 m sobre el suelo en «Hacia 1. Waypoints» y aquí, por Luis Munoz Marin Intl (SJU), la FAA solo aprueba al instante hasta 60.96 m (200 pies)"));
  assert.ok(issue(61.2).text.includes("llega a 61.2 m") && issue(61.2).text.includes("hasta 61.0 m (200 pies)"));
});

test("faa: techo 0, sin LAANC y para quién aprueban", () => {
  const one = (properties) => {
    const cells = cellsOf({ type: "FeatureCollection", features: [feature(1, WEST, SOUTH, { CEILING: 200, ...SJU, ...properties })] });
    return FaaCeiling.issues(check(crossingPlan([30, 30, 30]), flat, grid(cells)), NOW);
  };
  const zero = one({ CEILING: 0 });
  assert.deepEqual(zero.map((i) => i.level), ["bad"]);
  assert.equal(
    zero[0].text,
    "«Hacia 1. Waypoints» entra en espacio aéreo controlado de Luis Munoz Marin Intl (SJU). Aquí no hay aprobación automática (techo de 0 pies): hay que pedirla con tiempo en FAADroneZone",
  );
  assert.ok(zero[0].position);
  const closed = one({ APT1_LAANC: 0 });
  assert.equal(closed[0].level, "bad");
  assert.ok(closed[0].text.includes("Este aeropuerto no usa LAANC y no hay aprobación automática: hay que pedirla con tiempo"));
  assert.equal(one({ APT1_Enabled: "107-FC" })[0].level, "bad");
  assert.ok(one({ APT1_Enabled: "107-AA,107-FC" })[0].text.endsWith("a 30 m sobre el suelo. Al instante solo con Parte 107, no por recreación"));
  assert.ok(one({ APT1_Enabled: "44809-AA" })[0].text.endsWith("a 30 m sobre el suelo. Al instante solo por recreación, no con Parte 107"));
  assert.ok(!one({ APT1_Enabled: "" })[0].text.includes("Parte 107"));
  // Lo que no se sabe se dice: nunca es un OK.
  assert.deepEqual(one({ CEILING: null }).map((i) => i.level), ["warn"]);
  assert.ok(one({ CEILING: null })[0].text.includes("No se pudo comprobar hasta qué altura"));
  assert.ok(one({ APT1_LAANC: null })[0].text.includes("pero no se pudo comprobar si la aprueban al instante"));
});

test("faa: fuera, sin datos, con datos viejos o fuera de Estados Unidos", () => {
  const plan = crossingPlan();
  const outside = FaaCeiling.issues(check(plan, flat, grid([])), NOW);
  assert.deepEqual(outside, [{ level: "ok", text: "Fuera de las zonas controladas del mapa de la FAA. No incluye restricciones temporales (TFR) ni otras zonas" }]);

  const nothing = FaaCeiling.issues(check(plan, flat, () => null), NOW);
  assert.deepEqual(nothing.map((i) => i.level), ["warn"]);
  assert.equal(nothing[0].text, "No se pudo comprobar el límite de altura de la FAA: sin conexión o sin datos de esta zona");
  assert.deepEqual(nothing[0].position, plan.takeoff);

  // Falta solo la baldosa de arriba: lo demás se comprueba y de esa parte se avisa.
  const north = newPlan("n", [{ ...newOrbitComponent([18.4003, -66.02]), altitude: 30, radius: 60 }]);
  north.takeoff = [18.398, -66.02];
  const part = FaaCeiling.issues(check(north, flat, (key) => (key === "184_-661" ? null : { at: NOW, cells: [] })), NOW);
  assert.deepEqual(part.map((i) => i.level), ["warn"]);
  assert.equal(part[0].text, "No se pudo comprobar toda la ruta con el mapa de la FAA: faltan datos en «1. Órbita»");

  const old = NOW - 22 * DAY;
  const stale = FaaCeiling.issues(check(plan, flat, grid([], old)), NOW);
  assert.deepEqual(stale.map((i) => i.level), ["warn"]);
  assert.equal(stale[0].text, "No se pudo comprobar con datos recientes: en el mapa de la FAA guardado el 3 dic 2026 la ruta queda fuera de las zonas controladas");
  const staleInside = FaaCeiling.issues(check(plan, flat, grid(cellsOf(TWO), old)), NOW);
  assert.deepEqual(staleInside.map((i) => i.level), ["bad", "warn", "warn"]);
  assert.equal(staleInside[2].text, "Los límites de la FAA son los guardados el 3 dic 2026 y pueden haber cambiado: conéctate a internet para actualizarlos");

  const madrid = newPlan("m", [{ ...newOrbitComponent([40.4168, -3.7038]), altitude: 30, radius: 40 }]);
  const foreign = FaaCeiling.issues(check(madrid, flat, () => null), NOW);
  assert.deepEqual(foreign.map((i) => i.level), ["warn"]);
  assert.ok(foreign[0].text.startsWith("No se pudo comprobar el límite de altura: el mapa de la FAA solo cubre Estados Unidos"));

  assert.equal(check(newPlan("vacía"), flat, grid([])), null);
  assert.deepEqual(FaaCeiling.issues(null, NOW), []);
});

test("faa: subir en el lugar y el regreso a casa también cuentan", () => {
  // Sube a 90 m y baja sin moverse: lo más alto cuenta aunque ningún tramo avance a esa altura.
  const up = newPlan("u", [{ ...newPanoComponent(geo(0, 0)), altitude: 90 }]);
  up.takeoff = geo(0, 0);
  up.finishAction = "LAND";
  near(check(up, flat, grid(cellsOf(TWO))).hits[0].agl, 90, 1e-9);

  const plan = { ...crossingPlan([25, 25, 15]), finishAction: "GO_HOME" };
  const r = check(plan, flat, grid(cellsOf(TWO)));
  // Sin saber la altura de regreso se cuenta la mínima de DJI (20 m) y se avisa con el techo más bajo.
  near(r.hits[1].agl, 22.5, 1e-6);
  assert.equal(r.home.cell.ceiling, 100);
  const issues = FaaCeiling.issues(r, NOW);
  assert.deepEqual(issues.map((i) => i.level), ["warn", "warn"]);
  assert.equal(issues[1].text, "El regreso a casa sube a la altura puesta en el dron: en este espacio controlado que no pase de 30 m (100 pies)");
  // Sabiéndola, se comprueba de verdad: a 100 m pasa los dos techos.
  const known = check(plan, flat, grid(cellsOf(TWO)), 100);
  assert.equal(known.home, null);
  assert.deepEqual(known.hits.map((h) => h.agl), [100, 100]);
  assert.ok(known.hits.every((h) => h.label === "Regreso al despegue"));
  assert.deepEqual(FaaCeiling.issues(known, NOW).map((i) => i.level), ["bad", "bad"]);
});

test("faa: siguiendo el terreno, los tránsitos van 30 m sobre lo más alto del camino", () => {
  // Una loma de 40 m a 100 m del despegue; el mapa, a 25 m sobre el suelo, queda del otro lado.
  const hill = {
    elevation(p) {
      const v = pr.toLocal(p);
      const dx = v.x - 100;
      return 5 + 40 * Math.exp(-(dx * dx + v.y * v.y) / (2 * 50 * 50));
    },
  };
  const plan = newPlan("t", [{ ...newWaypointsComponent([newWaypoint(geo(250, 0), 25), newWaypoint(geo(280, 40), 20)]), terrainFollow: true }]);
  plan.takeoff = geo(-100, 0);
  const r = check(plan, hill, grid(cellsOf(TWO)));
  assert.equal(r.hits[0].label, "Hacia 1. Waypoints");
  near(r.hits[0].agl, 69.986581495, 1e-6);
  // Sin el suelo del camino se sabe lo menos que sube, no lo más.
  const without = check(plan, null, grid(cellsOf(TWO)));
  near(without.hits[0].agl, 30, 1e-9);
  assert.equal(without.hits[0].measured, false);
});

test("faa: un mapa grande que roza una esquina no se escapa", () => {
  // La línea pasa a 3 m por fuera de la celda: el dron se puede ir unos metros.
  const edge = projection([SOUTH, -66.055]);
  const plan = newPlan("r", [{ ...newWaypointsComponent([newWaypoint(edge.toGeo({ x: -200, y: -3 }), 30), newWaypoint(edge.toGeo({ x: 200, y: -3 }), 30)]) }]);
  assert.equal(check(plan, flat, grid(cellsOf(TWO))).hits.length, 1);
  const away = newPlan("r", [{ ...newWaypointsComponent([newWaypoint(edge.toGeo({ x: -200, y: -8 }), 30), newWaypoint(edge.toGeo({ x: 200, y: -8 }), 30)]) }]);
  away.takeoff = edge.toGeo({ x: -200, y: -30 });
  assert.equal(check(away, flat, grid(cellsOf(TWO))).hits.length, 0);
});

test("faa: lo que dice una celda al tocarla", () => {
  const cell = cellsOf(TWO)[0];
  assert.deepEqual(FaaCeiling.info(cell, NOW, NOW), {
    title: "Límite de la FAA: 200 ft / 61 m",
    lines: [
      "Luis Munoz Marin Intl (SJU). Espacio aéreo controlado, clase C.",
      "Con autorización LAANC aprueban al instante hasta 61 m (200 pies) sobre el suelo.",
      "Mapa vigente desde el 24 dic 2026.",
    ],
  });
  const zero = FaaCeiling.info({ ...cell, ceiling: 0, airspace: null, effective: null }, NOW - 22 * DAY, NOW);
  assert.equal(zero.title, "Límite de la FAA: 0 ft / 0 m");
  assert.deepEqual(zero.lines, [
    "Luis Munoz Marin Intl (SJU). Espacio aéreo controlado.",
    "Aquí no hay aprobación automática (techo de 0 pies): hay que pedirla con tiempo en FAADroneZone.",
    "Datos guardados el 3 dic 2026: pueden haber cambiado.",
  ]);
  assert.equal(faaDateText(NOW - 22 * DAY), "3 dic 2026");
});

/** Un servidor de mentira y un almacén en memoria. */
function setup(answer) {
  const asked = [];
  const data = new Map();
  const clock = { now: NOW };
  const storage = { get: (k) => data.get(k) ?? null, set: (k, v) => data.set(k, v) };
  const make = () =>
    createFaaSource({
      storage,
      now: () => clock.now,
      getJson: async (url) => {
        asked.push(url);
        return answer(url, asked.length);
      },
    });
  return { asked, clock, make, data };
}
const load = (source, keys) => new Promise((resolve) => source.ensure(keys, resolve));

test("faa: baja una vez, guarda y sirve sin conexión", async () => {
  let online = true;
  const { asked, clock, make } = setup(() => {
    if (!online) throw new Error("sin red");
    return TWO;
  });
  const source = make();
  const keys = ["183_-661", "184_-661"];
  const first = load(source, keys);
  assert.equal(source.pending(keys), true);
  // Pedir lo mismo mientras baja no repite la consulta.
  await Promise.all([first, load(source, ["183_-661"])]);
  assert.equal(asked.length, 1);
  assert.equal(source.pending(keys), false);
  assert.equal(source.tile("183_-661").cells.length, 2);
  source.ensure(keys, () => assert.fail("no faltaba nada"));
  assert.equal(asked.length, 1);

  // Otra visita, sin red y una semana después: se usa lo guardado y se sabe de cuándo es.
  online = false;
  clock.now = NOW + 8 * DAY;
  const again = make();
  await load(again, keys);
  assert.equal(asked.length, 2);
  assert.equal(again.tile("183_-661").at, NOW);
  assert.equal(again.tile("183_-661").cells[0].place, "Luis Munoz Marin Intl (SJU)");
  // Lo que falló no se vuelve a pedir en cada edición, pero sí al volver la conexión.
  again.ensure(keys);
  assert.equal(asked.length, 2);
  again.retry();
  online = true;
  await load(again, keys);
  assert.equal(asked.length, 3);
  assert.equal(again.tile("183_-661").at, clock.now);
});

test("faa: varias páginas, y a medias no vale", async () => {
  const page = (id, west, more) => ({ type: "FeatureCollection", properties: { exceededTransferLimit: more }, features: [feature(id, west, SOUTH, { CEILING: 200, ...SJU })] });
  const paged = setup((url) => (url.includes("resultOffset=1") ? page(2, EAST, false) : page(1, WEST, true)));
  const source = paged.make();
  await load(source, ["183_-661"]);
  assert.equal(paged.asked.length, 2);
  assert.equal(source.tile("183_-661").cells.length, 2);

  // Falla la segunda página, se repite la primera, viene vacía, un error de ArcGIS o una celda rota: sin datos.
  const failures = [
    (url) => {
      if (url.includes("resultOffset")) throw new Error("HTTP 500");
      return page(1, WEST, true);
    },
    () => page(1, WEST, true),
    (url) => (url.includes("resultOffset") ? { type: "FeatureCollection", features: [], exceededTransferLimit: true } : page(1, WEST, true)),
    () => ({ error: { code: 400, message: "Invalid query" } }),
    () => ({ type: "FeatureCollection", features: [{ type: "Feature", id: 5, geometry: null, properties: { CEILING: 0 } }] }),
  ];
  for (const answer of failures) {
    const broken = setup(answer);
    const s = broken.make();
    await load(s, ["183_-661"]);
    assert.equal(s.tile("183_-661"), null);
    assert.equal(broken.data.size, 0);
  }
});

test("faa: lo guardado no llena el espacio de las misiones", async () => {
  // Cada baldosa llega llena, con 144 celdas.
  const { data, make, clock } = setup((url) => {
    const [west, south] = /geometry=([-\d.]+),([-\d.]+)/.exec(url).slice(1).map(Number);
    const cell = (i) => feature(i, west + 0.0005 + (i % 12) * 0.00833, south + 0.0005 + Math.floor(i / 12) * 0.00833, { CEILING: 200, ...SJU });
    return { type: "FeatureCollection", features: Array.from({ length: 144 }, (_, i) => cell(i)) };
  });
  const source = make();
  const keys = Array.from({ length: 40 }, (_, i) => FaaTiles.key(183, -675 + i));
  for (const key of keys) {
    clock.now += 1000;
    await load(source, [key]);
  }
  const saved = data.get("mini4pro.faa.v1");
  assert.ok(saved.length < 500_100, `${saved.length}`);
  // Queda lo último que se usó.
  assert.ok(JSON.parse(saved)[keys.at(-1)]);
  assert.equal(JSON.parse(saved)[keys[0]], undefined);
  assert.equal(make().tile(keys.at(-1)).cells.length, 144);
});
