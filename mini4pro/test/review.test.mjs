// Revisión antes de volar: los mismos números que RouteCheckTest.kt, SunTest.kt y WeatherTest.kt de la app.
// Correr con: node --test mini4pro/test/review.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  FlightPreview,
  RouteCheck,
  Sun,
  TerrainFollow,
  TerrainMissingError,
  Weather,
  newMapComponent,
  newOrbitComponent,
  newPanoComponent,
  newPlan,
  newWaypoint,
  newWaypointsComponent,
  projection,
} from "../planner.js";

const near = (actual, expected, tolerance, message) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${message ?? ""} ${actual} vs ${expected}`);

const origin = [18.18, -65.82];
const pr = projection(origin);
const geo = (x, y) => pr.toGeo({ x, y });
/** La loma de TerrainTest.kt: el suelo a 100 m sobre el mar y 40 m más en (0, 120). */
const hill = {
  elevation(p) {
    const d = pr.toLocal(p);
    const dy = d.y - 120;
    return 100 + 40 * Math.exp(-(d.x * d.x + dy * dy) / (2 * 70 * 70));
  },
};

function check(plan) {
  const timeline = FlightPreview.timeline(plan);
  return RouteCheck.check(plan, timeline, TerrainFollow.reference(hill, hill.elevation(timeline.takeoff)));
}

/** Un mapa que atraviesa la loma y una órbita lejos, despegando al sur. */
function crossingPlan() {
  const plan = newPlan("a", [
    { ...newMapComponent([geo(-100, 50), geo(100, 50), geo(100, 250), geo(-100, 250)]), altitude: 30 },
    { ...newOrbitComponent(geo(300, 300)), altitude: 25, radius: 40 },
  ]);
  plan.takeoff = geo(0, -100);
  return plan;
}

test("revisión: el mapa atraviesa la loma y la loma tapa el dron", () => {
  const r = check(crossingPlan());
  near(r.lowest.agl, -9.542068838, 1e-6);
  assert.equal(r.lowest.label, "1. Mapa");
  near(r.highest.agl, 30.28466039, 1e-6);
  assert.equal(r.highest.label, "Hacia 2. Órbita");
  near(r.farthest.distance, 539.973551549, 1e-6);
  assert.equal(r.farthest.label, "2. Órbita");
  near(r.hidden.length, 2355.987410399, 1e-6);
  assert.equal(r.hidden.label, "1. Mapa");
  near(r.length, 4560.685473389, 1e-6);
  const issues = RouteCheck.issues(r);
  assert.deepEqual(issues.map((i) => i.level), ["block", "warn", "warn"]);
  assert.equal(issues[0].text, "«1. Mapa» pasa 10 m por debajo del suelo: sube la altura");
  assert.ok(issues[1].text.startsWith("El terreno tapa el dron desde el despegue en «1. Mapa» (2.4 km de ruta)"));
  assert.ok(issues[2].text.startsWith("Llega a 540 m del despegue"));
  assert.deepEqual(issues[0].position, r.lowest.position);
});

test("revisión: siguiendo el terreno, los tránsitos no cuentan y avisa de más de 120 m", () => {
  const plan = newPlan("b", [
    { ...newWaypointsComponent([newWaypoint(geo(-150, 0), 20), newWaypoint(geo(0, 120), 15), newWaypoint(geo(150, 260), 140)]), terrainFollow: true },
    { ...newPanoComponent(geo(200, 400)), altitude: 50 },
  ]);
  plan.takeoff = geo(-150, -60);
  const r = check(plan);
  near(r.lowest.agl, 15, 1e-9);
  near(r.highest.agl, 140, 1e-9);
  assert.equal(r.highest.label, "1. Waypoints");
  near(r.farthest.distance, 578.01449537, 1e-6);
  // La panorámica, quieta detrás de la loma: tapada, sin metros de ruta.
  assert.equal(r.hidden.label, "2. Panorama");
  assert.equal(r.hidden.length, 0);
  near(r.length, 396.828780101, 1e-6);
  const issues = RouteCheck.issues(r);
  assert.deepEqual(issues.map((i) => i.level), ["warn", "warn", "warn", "ok"]);
  assert.equal(issues[0].text, "«1. Waypoints» llega a 140 m sobre el suelo: más de los 120 m (400 pies) que permite la FAA");
  assert.equal(issues[1].text, "El terreno tapa el dron desde el despegue en «2. Panorama»: puede perder la señal");
  assert.equal(issues[3].text, "Lo más bajo: 15 m sobre el suelo, en «1. Waypoints»");
});

test("revisión: una órbita sobre la loma, todo bien", () => {
  const plan = newPlan("c", [{ ...newOrbitComponent(geo(0, 120)), altitude: 60, radius: 30 }]);
  const r = check(plan);
  near(r.lowest.agl, 54.503334082, 1e-6);
  near(r.highest.agl, 60, 1e-9);
  assert.equal(r.highest.label, "Hacia 1. Órbita");
  near(r.farthest.distance, 80, 1e-6);
  assert.equal(r.hidden, null);
  near(r.length, 228.1790949, 1e-6);
  assert.ok(RouteCheck.issues(r).every((i) => i.level === "ok"));
  assert.equal(Weather.altitudeOf(FlightPreview.timeline(plan)), 60);
});

test("revisión: sin suelo o sin despegue", () => {
  const plan = crossingPlan();
  const timeline = FlightPreview.timeline(plan);
  const holey = TerrainFollow.reference({ elevation: (p) => (pr.toLocal(p).y > 200 ? null : 100) }, 100);
  assert.throws(() => RouteCheck.check(plan, timeline, holey), TerrainMissingError);
  assert.equal(RouteCheck.check(newPlan("vacía"), FlightPreview.timeline(newPlan("vacía")), holey), null);
  assert.deepEqual(RouteCheck.issues(null), []);
});

test("sol: salida, puesta, hora dorada y crepúsculo", () => {
  // San Juan en Navidad: sale 6:55 y se pone 5:56 p. m. (hora de Puerto Rico).
  const t = Sun.times(Date.parse("2026-12-25T16:00:00Z"), [18.4655, -66.1057]);
  near(t.dawn, 1798194676567.6394, 1);
  near(t.sunrise, 1798196102840.8528, 1);
  near(t.goldenMorning, 1798198022628.3877, 1);
  near(t.noon, 1798215941061.9558, 1);
  near(t.goldenEvening, 1798233859495.5237, 1);
  near(t.sunset, 1798235779283.0586, 1);
  near(t.dusk, 1798237205556.272, 1);
  assert.equal(new Date(t.sunrise).toISOString().slice(11, 16), "10:55");
  assert.equal(Sun.phase(t, Date.parse("2026-12-25T16:00:00Z")), "day");
  assert.equal(Sun.phase(t, t.sunset + 60000), "twilight");
  assert.equal(Sun.phase(t, t.dusk + 60000), "night");
  assert.equal(Sun.phase(t, t.dawn - 60000), "night");
  // Madrid en el solsticio de verano.
  const madrid = Sun.times(Date.parse("2026-06-21T12:00:00Z"), [40.4168, -3.7038]);
  near(madrid.sunrise, 1782017159477.5557, 1);
  near(madrid.sunset, 1782071378109.8843, 1);
  // Svalbard: noche polar en diciembre y sol de medianoche en junio.
  const winter = Sun.times(Date.parse("2026-12-25T12:00:00Z"), [78.22, 15.65]);
  assert.equal(winter.sunrise, null);
  assert.equal(winter.sunAlways, "down");
  assert.equal(Sun.phase(winter, Date.parse("2026-12-25T12:00:00Z")), "night");
  const summer = Sun.times(Date.parse("2026-06-21T12:00:00Z"), [78.22, 15.65]);
  assert.equal(summer.sunAlways, "up");
  near(summer.noon, 1782039623225.677, 1);
  assert.equal(Sun.phase(summer, Date.parse("2026-06-21T23:00:00Z")), "day");
});

/** Tres horas de Open-Meteo como las da con wind_speed_unit=ms y timeformat=unixtime. */
const FORECAST = {
  latitude: 18.4,
  longitude: -66.1,
  hourly: {
    time: [1798218000, 1798221600, 1798225200, 1798228800],
    temperature_2m: [28.4, 41.2, 27.1, 26],
    precipitation_probability: [10, 20, 65, null],
    weather_code: [2, 3, 95, 1],
    wind_speed_10m: [3.2, 5, 7.5, null],
    wind_speed_80m: [4.4, 7, 9.9, 6],
    wind_speed_120m: [5, 7.6, null, 7],
    wind_direction_10m: [45, 180, 270, 90],
    wind_gusts_10m: [6.1, 8.6, 13.4, 9],
  },
};

test("pronóstico: horas, viento a la altura y avisos", () => {
  assert.ok(Weather.url([18.46551, -66.10572]).includes("latitude=18.466&longitude=-66.106&hourly=temperature_2m,"));
  const hours = Weather.parse(FORECAST);
  // La última hora no trae viento a 10 m: se salta.
  assert.equal(hours.length, 3);
  assert.deepEqual(hours[0], { time: 1798218000000, temperature: 28.4, rain: 10, code: 2, wind: [3.2, 4.4, 5], direction: 45, gust: 6.1 });
  assert.equal(hours[2].wind[2], null);
  assert.deepEqual(Weather.parse({}), []);

  near(Weather.windAt(hours[0], 5), 3.2, 1e-12);
  near(Weather.windAt(hours[0], 45), 3.8, 1e-12);
  near(Weather.windAt(hours[0], 100), 4.7, 1e-12);
  near(Weather.windAt(hours[0], 300), 5, 1e-12);
  // Sin el de 120 m, más arriba de 80 m se queda en el de 80.
  near(Weather.windAt(hours[2], 100), 9.9, 1e-12);

  assert.equal(Weather.hourAt(hours, 1798218000000 + 3599999), hours[0]);
  assert.equal(Weather.hourAt(hours, 1798221600000), hours[1]);
  assert.equal(Weather.hourAt(hours, 1798218000000 - 1), null);

  assert.equal(Weather.level(hours[0], 60), "ok");
  assert.equal(Weather.level(hours[1], 60), "warn");
  assert.equal(Weather.level(hours[2], 30), "bad");
  near(Weather.worst(hours[1], 60), 8.6, 1e-12);

  assert.deepEqual(Weather.issues(hours[0], 60), [{ level: "ok", text: "Viento del NE de 4.1 m/s a 60 m (ráfagas de 6.1 m/s) · 10 % de lluvia · 28 °C" }]);
  assert.deepEqual(Weather.issues(hours[1], 60), [
    { level: "warn", text: "Viento del S de 6.4 m/s a 60 m (ráfagas de 8.6 m/s): gasta más batería y le cuesta volver contra el viento · 20 % de lluvia" },
    { level: "warn", text: "41 °C: el Mini 4 Pro vuela entre −10 y 40 °C" },
  ]);
  assert.deepEqual(Weather.issues(hours[2], 30), [
    { level: "bad", text: "Viento del O de 8.2 m/s a 30 m (ráfagas de 13.4 m/s): más de lo que aguanta el Mini 4 Pro (10.7 m/s) · 27 °C" },
    { level: "bad", text: "Tormenta eléctrica en el pronóstico: no vueles" },
    { level: "warn", text: "65 % de probabilidad de lluvia: el Mini 4 Pro no aguanta agua" },
  ]);
});
