// Los hyperlapses: los mismos casos y números que HyperlapseTest.kt de la app, y lo que ve un
// asistente. Correr con: node --test mini4pro/test/hyperlapse.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  Hyperlapse, PlanPlanner, PlanTransform, WaypointRuns, WaypointTexts, bindDrone, componentSummary, exportDronelink, newOrbitComponent, newPhotoComponent, newPlan, newWaypoint,
  newWaypointsComponent, normalizeComponent, normalizePlan, projection, serializePlan,
} from "../planner.js";
import { applyTemplate, saveTemplate, templateSummary } from "../templates.js";
import { MemoryStore } from "../mcp/store.mjs";
import { SPEC, createTools } from "../mcp/tools.mjs";

const home = [18.18, -65.82];
const pr = projection(home);
const geo = (x, y) => pr.toGeo({ x, y });
/** El cuadrado de 50 m de HyperlapseTest.kt; `extra` cambia el segundo punto. */
const square = (extra = {}) => [[20, 10], [70, 10], [70, 60], [20, 60]].map(([x, y], i) => ({ ...newWaypoint(geo(x, y), 20), ...(i === 1 ? extra : {}) }));
const orbit = (extra = {}) => ({ ...newOrbitComponent(geo(0, 60)), hyperlapse: 10, ...extra });
const turns = () => orbit({ radius: 12, rotations: 2, clockwise: false, hyperlapse: 8 });
const spiral = () => orbit({ radius: 20, finalRadius: 40, finalAltitude: 50, rotations: 1.5, hyperlapse: 15 });
const points = (extra = {}, second = {}) => ({ ...newWaypointsComponent(square(second)), hyperlapse: 10, ...extra });

const planOf = (c, drone = "mini4pro") => ({ ...newPlan("Prueba", [c]), takeoff: home, finishAction: "HOVER", drone });
const item = (c, drone) => PlanPlanner.plan(planOf(c, drone)).items[0];
const near = (actual, expected, tolerance) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} en vez de ${expected}`);
const warnings = (c) => {
  const { component, result } = item(c);
  return Hyperlapse.warnings(component, result);
};

/** El largo (m), la velocidad (m/s), las fotos, lo que dura el vuelo (s) y el texto de lo que resulta. */
function check(c, length, speed, photos, seconds, text, drone) {
  const { component, result } = item(c, drone);
  near(result.lengthMeters, length, 1e-6);
  near(component.speed, speed, 1e-12);
  assert.equal(result.photoCount, photos);
  near(result.durationSeconds, seconds, 1e-6);
  assert.equal(Hyperlapse.result(component, result), text);
  assert.equal(component.captureMode, "photo");
}

test("una órbita dura lo que se pide", () => {
  check(orbit(), 188.2240368169089, 0.3765, 250, 499.93104068236096, "250 fotos, una cada 2 s · 8 min 20 s de vuelo · a 1.4 km/h");
  const flown = item(orbit()).component;
  assert.equal(flown.photoSize, "12mp");
  assert.equal(flown.photoInterval, 2);
  assert.deepEqual(warnings(orbit()), []);
  assert.match(componentSummary(flown), /radio 30 m · hyperlapse de 10 s$/);
});

test("con varias vueltas y en espiral cuenta todo el arco", () => {
  check(turns(), 150.57922945441058, 0.3765, 200, 399.9448325482353, "200 fotos, una cada 2 s · 6 min 40 s de vuelo · a 1.4 km/h");
  check(spiral(), 284.653678491337, 0.3796, 375, 749.8779728433536, "375 fotos, una cada 2 s · 12 min 30 s de vuelo · a 1.4 km/h");
});

test("un recorrido con curvas y sin ellas", () => {
  check(points(), 149.8312878042442, 0.3, 250, 504.7376260141473, "250 fotos, una cada 2 s · 8 min 25 s de vuelo · a 1.1 km/h");
  check(points({ curve: 10 }), 141.24426369173824, 0.3, 245, 488.0108562128595, "245 fotos, una cada 2 s · 8 min 8 s de vuelo · a 1.1 km/h");
  assert.deepEqual(warnings(points()), ["Se detiene en 2 puntos y ahí el video da un salto. Pon «Curvas» para que pase sin detenerse."]);
  assert.deepEqual(warnings(points({ curve: 10 })), []);
  // Todo va a la misma velocidad: las de los puntos no cuentan.
  assert.ok(item(points({ curve: 10 }, { speed: 9 })).component.points.every((p) => p.speed === null));
  assert.equal(componentSummary(item(points()).component), "20 m · 4 puntos · hyperlapse de 10 s");
});

test("con otro dron va tan rápido como tome las fotos", () => {
  check(orbit(), 188.2240368169089, 1.5059, 250, 124.99105970974763, "250 fotos, una cada 0.5 s · 2 min 5 s de vuelo · a 5.4 km/h", "m4e");
  // Al cambiar el dron de la misión se vuelve a calcular.
  const plan = planOf(orbit());
  bindDrone(plan);
  near(plan.components[0].speed, 0.3765, 1e-12);
  plan.drone = "m4e";
  bindDrone(plan);
  near(plan.components[0].speed, 1.5059, 1e-12);
});

test("si no alcanza o no cabe manda el límite y dice cuánto dura", () => {
  const short = orbit({ radius: 10 });
  check(short, 62.741345605567275, 0.3, 105, 209.13781868522423, "105 fotos, una cada 2 s · 3 min 29 s de vuelo · a 1.1 km/h");
  assert.deepEqual(warnings(short), [
    "No alcanza para 10 s: aun a lo más lento que vuela (1.1 km/h), el video sale de 4.2 s. Agranda el radio, da más vueltas o pide menos segundos.",
  ]);
  const long = orbit({ center: geo(0, 250), radius: 200, rotations: 3, hyperlapse: 2 });
  check(long, 3764.480735673731, 12, 157, 313.7067279728109, "157 fotos, una cada 2 s · 5 min 14 s de vuelo · a 43.2 km/h");
  assert.deepEqual(warnings(long), [
    "No cabe en 2 s: aun a lo más rápido que puede ir (43.2 km/h), el video sale de 6.3 s. Achica el radio, da menos vueltas o pide más segundos.",
  ]);
  // En un círculo chico manda lo que deja el círculo, no lo que vuela el dron.
  near(Hyperlapse.fastest(orbit({ radius: 5 })), 3, 1e-12);
});

test("avisa si no cabe en una batería", () => {
  assert.deepEqual(warnings(orbit({ radius: 80, hyperlapse: 60 })), [
    "No alcanza para 60 s: aun a lo más lento que vuela (1.1 km/h), el video sale de 33.5 s. Agranda el radio, da más vueltas o pide menos segundos.",
    "Son 27 min 53 s de vuelo y no cabe en una batería: se usan unos 21 min de cada una, para que le quede con qué volver. Pide un video más corto.",
  ]);
  // Yendo ya a lo más rápido, un video más corto no ayuda.
  assert.equal(
    warnings(orbit({ center: geo(0, 600), radius: 500, rotations: 10, hyperlapse: 2 }))[1],
    "Son 43 min 34 s de vuelo y no cabe en una batería: se usan unos 21 min de cada una, para que le quede con qué volver. Achica el radio o da menos vueltas.",
  );
});

test("avisa de lo que hace saltar el video en un recorrido", () => {
  assert.equal(
    warnings(points({ hyperlapse: 5 }, { altitude: 40 }))[1],
    "Entre puntos a distinta altura sube o baja sin avanzar: enciende «Giro y cámara graduales» para que lo haga en el camino.",
  );
  const camera = (extra) => points({ curve: 10, hyperlapse: 5, ...extra }, { gimbalPitch: -60 });
  assert.deepEqual(warnings(camera()), ["La cámara o el zoom cambian de golpe en algún punto: enciende «Giro y cámara graduales»."]);
  assert.deepEqual(warnings(camera({ smooth: true })), []);
  assert.deepEqual(warnings(points({ curve: 10, hyperlapse: 5 }, { action: "photo" })), [
    "Se detiene en 1 punto y ahí el video da un salto. Quita ahí lo que hace al llegar y el rumbo propio, para que pase sin detenerse.",
  ]);
});

test("los consejos se van cuando ya está todo puesto", () => {
  const light = "Para que la luz no cambie de una foto a otra, pon exposición manual y balance de blancos fijo en los ajustes de cámara, más abajo.";
  assert.deepEqual(Hyperlapse.tips(orbit()), [light]);
  const manual = { exposureMode: "manual", whiteBalance: "sunny" };
  assert.deepEqual(Hyperlapse.tips(orbit(manual)), []);
  assert.deepEqual(Hyperlapse.tips(orbit({ ...manual, heading: "forward", photoFormat: "raw" })), [
    "Con las fotos solo en RAW la web no puede armar el video: pon JPEG en el formato.",
    "Se ve mejor con la mirada fija en algo: en «El dron mira» escoge «Mirando al centro».",
  ]);
  assert.deepEqual(Hyperlapse.tips(points()), [light, "Se ve mejor con la mirada fija en algo: en «El dron mira» escoge «A un punto»."]);
  assert.deepEqual(Hyperlapse.tips(orbit({ hyperlapse: null })), []);
});

test("sin marcarlo en el mapa no dice números", () => {
  const { component, result } = item({ ...newOrbitComponent(), hyperlapse: 10 });
  assert.equal(Hyperlapse.result(component, result), "Al marcarlo en el mapa sale aquí cuántas fotos son y cuánto vuela");
  assert.deepEqual(Hyperlapse.warnings(component, result), []);
  assert.equal(Hyperlapse.time(45.2), "45 s");
  assert.equal(Hyperlapse.time(119.6), "2 min");
});

test("sin hyperlapse nada cambia", () => {
  const slow = { ...newWaypointsComponent(square()) };
  slow.points[0].speed = 0.2;
  const plan = { ...newPlan("De siempre", [newOrbitComponent(geo(0, 60)), slow, newPhotoComponent(home)]), takeoff: home };
  const before = serializePlan(plan);
  assert.ok(!before.includes("hyperlapse"));
  PlanPlanner.plan(plan);
  assert.equal(serializePlan(plan), before);
  // El mínimo de siempre.
  assert.equal(WaypointRuns.speedFrom(slow, 0), 0.5);
  assert.equal(WaypointRuns.speedFrom({ ...slow, hyperlapse: 5 }, 0), 0.3);
});

test("se guarda con lo de siempre ya calculado y aguanta valores raros", () => {
  const plan = normalizePlan(planOf(orbit()));
  const saved = JSON.parse(serializePlan(plan)).components[0];
  assert.equal(saved.hyperlapse, 10);
  // Una versión de antes, que no conoce el campo, vuela lo mismo.
  near(saved.speed, 0.3765, 1e-12);
  assert.equal(saved.captureMode, "photo");
  assert.equal(saved.photoSize, "12mp");
  assert.equal(saved.photoInterval, 2);
  assert.deepEqual(normalizePlan(JSON.parse(serializePlan(plan))).components, plan.components);
  assert.equal(normalizeComponent(JSON.parse(JSON.stringify(points({ hyperlapse: 12.5 })))).hyperlapse, 12.5);
  for (const odd of [1, 61, -3, "muchos", null, true]) assert.equal(normalizeComponent({ ...saved, hyperlapse: odd }).hyperlapse, null, `${odd}`);
});

test("al cambiar la forma se vuelve a calcular", () => {
  const plan = planOf(orbit());
  PlanPlanner.plan(plan);
  plan.components[0].radius = 60;
  assert.equal(PlanPlanner.plan(plan).photoCount, 250);
  near(plan.components[0].speed, 0.753, 1e-12);
  const bigger = PlanTransform.apply(planOf(orbit()), { east: 0, north: 0, rotate: 0, scale: 2 });
  PlanPlanner.plan(bigger);
  near(bigger.components[0].speed, 0.753, 1e-12);
});

test("se escoge y se quita en el editor", () => {
  const c = { ...newOrbitComponent(geo(0, 60)), captureMode: "video", speed: 6 };
  assert.equal(Hyperlapse.choiceOf(c), "video");
  assert.deepEqual(Hyperlapse.CHOICES.map(([, label]) => label), ["Fotos", "Video", "Hyperlapse", "Nada"]);
  // Entre lo de siempre no se toca la velocidad.
  assert.equal(Hyperlapse.choose({ ...c }, "photo").speed, 6);
  Hyperlapse.choose(c, "hyperlapse");
  assert.equal(c.hyperlapse, 10);
  near(c.speed, 0.3765, 1e-12);
  assert.equal(Hyperlapse.choiceOf(c), "hyperlapse");
  assert.equal(WaypointTexts.capture(points()), "Fotos parejas en todo el recorrido, despacio, para armar con ellas un video acelerado");
  Hyperlapse.choose(c, "none");
  assert.equal(c.hyperlapse, null);
  assert.equal(c.captureMode, "none");
  assert.equal(c.speed, newOrbitComponent().speed);
  assert.equal(Hyperlapse.choose(points({ hyperlapse: 20 }), "photo").speed, newWaypointsComponent().speed);
});

test("una plantilla guarda la duración y no la velocidad", () => {
  const [template] = saveTemplate([], item(orbit()).component, "Lento", "mini4pro", 1);
  assert.equal(templateSummary(template), "20 m · radio 30 m · hyperlapse de 10 s");
  const used = applyTemplate(newOrbitComponent(geo(0, 60)), template);
  assert.equal(used.hyperlapse, 10);
  near(used.speed, 0.3765, 1e-12);
  const [walk] = saveTemplate([], points({ hyperlapse: 5 }), "Paseo", "mini4pro", 1);
  assert.equal(templateSummary(walk), "30 m · hyperlapse de 5 s");
  // La velocidad sale del recorrido de cada componente.
  near(applyTemplate({ ...newWaypointsComponent(square()), curve: 10 }, walk).speed, 0.5651, 1e-12);
});

test("se exporta a Dronelink con lo que de verdad se vuela", () => {
  const out = exportDronelink(planOf(orbit()), home);
  assert.deepEqual(out.notes, ["Órbita: es un hyperlapse; en Dronelink pon una foto cada 2 s y la velocidad en 1.4 km/h."]);
  assert.ok(JSON.stringify(out.json).includes("0.3765"));
});

test("un asistente pide un hyperlapse y recibe lo que resulta", async () => {
  assert.equal(SPEC.orbit.hyperlapse.min, 2);
  assert.equal(SPEC.waypoints.hyperlapse.max, 60);
  const tools = createTools({ store: new MemoryStore([]) });
  const made = await tools.call("crear_mision", { nombre: "Lenta", despegue: home, componentes: [{ type: "orbit", center: geo(0, 60), radius: 30, hyperlapse: 10, speed: 5 }] });
  const [part] = made.estimado.componentes;
  assert.equal(part.hyperlapse, "250 fotos, una cada 2 s · 8 min 20 s de vuelo · a 1.4 km/h");
  assert.equal(part.video_s, 10);
  assert.ok(made.estimado.avisos.some((text) => /exposición manual y balance de blancos fijo/.test(text)));
  assert.ok(JSON.stringify(made).includes("con hyperlapse no cuenta speed"));
  const stored = async () => (await tools.call("ver_mision", { mision_id: made.mision_id })).mision.components[0];
  const saved = await stored();
  assert.equal(saved.hyperlapse, 10);
  near(saved.speed, 0.3765, 1e-9);
  // Al pedir video deja de ser un hyperlapse y vuelve a la velocidad de siempre.
  await tools.call("cambiar_componente", { mision_id: made.mision_id, componente_id: saved.id, cambios: { captureMode: "video" } });
  const after = await stored();
  assert.equal(after.hyperlapse, undefined);
  assert.equal(after.captureMode, "video");
  assert.equal(after.speed, newOrbitComponent().speed);
  await assert.rejects(tools.call("cambiar_componente", { mision_id: made.mision_id, componente_id: saved.id, cambios: { hyperlapse: 90 } }), /fuera de rango/);
});
