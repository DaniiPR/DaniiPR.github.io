// Pruebas del servidor MCP (mcp/): el protocolo, cada herramienta y que lo que guarda lo lean igual
// la web y el teléfono. Correr con: node --test mini4pro/test/mcp.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Geo, PlanPlanner, exportKml, newMapComponent, newPlan, normalizePlan, serializePlan } from "../planner.js";
import { ERRORS, PROTOCOL_VERSIONS, ToolError, createMcpServer, toText } from "../mcp/rpc.mjs";
import { GitHubStore, MemoryStore } from "../mcp/store.mjs";
import { INSTRUCTIONS, VERSION, createTools, estimate, outerRing, rectangleBoundary } from "../mcp/tools.mjs";
import { BUNDLE, SOURCES, VERSION_FILE, readZip, sourceHash } from "../mcp/pack.mjs";

const CENTER = [18.2, -66.05];

/** Una herramienta llamada como lo haría el asistente: devuelve el objeto de la respuesta. */
async function call(tools, name, args = {}) {
  return tools.call(name, args);
}

function setup(missions = [], options = {}) {
  const store = new MemoryStore(missions);
  return { store, tools: createTools({ store, ...options }) };
}

test("initialize negocia la versión del protocolo y da instrucciones", async () => {
  const handle = createMcpServer({ info: { name: "mini4pro", version: VERSION }, instructions: INSTRUCTIONS, tools: setup().tools });
  const known = await handle({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } });
  assert.equal(known.result.protocolVersion, "2025-06-18");
  assert.deepEqual(known.result.capabilities, { tools: { listChanged: false } });
  assert.match(known.result.instructions, /\[latitud, longitud\]/);
  const future = await handle({ jsonrpc: "2.0", id: 2, method: "initialize", params: { protocolVersion: "2099-01-01" } });
  assert.equal(future.result.protocolVersion, PROTOCOL_VERSIONS[0]);
});

test("notificaciones sin respuesta, métodos desconocidos con error y lotes", async () => {
  const handle = createMcpServer({ info: { name: "x", version: "1" }, instructions: "", tools: setup().tools });
  assert.equal(await handle({ jsonrpc: "2.0", method: "notifications/initialized" }), null);
  assert.equal((await handle({ jsonrpc: "2.0", id: 3, method: "no/existe" })).error.code, ERRORS.METHOD_NOT_FOUND);
  assert.deepEqual((await handle({ jsonrpc: "2.0", id: 4, method: "ping" })).result, {});
  const batch = await handle([
    { jsonrpc: "2.0", id: 5, method: "ping" },
    { jsonrpc: "2.0", method: "notifications/initialized" },
  ]);
  assert.equal(batch.length, 1);
  assert.equal((await handle({ jsonrpc: "1.0", id: 6, method: "ping" })).error.code, ERRORS.INVALID_REQUEST);
  // Una respuesta del cliente (el servidor no pide nada) no se contesta.
  assert.equal(await handle({ jsonrpc: "2.0", id: 7, result: {} }), null);
});

test("tools/call: los errores de la herramienta vuelven como resultado con isError", async () => {
  const handle = createMcpServer({ info: { name: "x", version: "1" }, instructions: "", tools: setup().tools });
  const missing = await handle({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "ver_mision", arguments: { mision_id: "nada" } } });
  assert.equal(missing.result.isError, true);
  assert.match(missing.result.content[0].text, /No existe la misión nada/);
  const unknownTool = await handle({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "borrar_mision", arguments: {} } });
  assert.equal(unknownTool.error.code, ERRORS.INVALID_PARAMS);
});

test("toText deja cada punto [lat, lon] en una línea", () => {
  const text = toText({ boundary: [[18.1, -66.2], [18.3, -66.4]] });
  assert.match(text, /\[18\.1, -66\.2\]/);
  assert.equal(JSON.parse(text).boundary[1][1], -66.4);
});

test("las herramientas no permiten borrar misiones ni volar", () => {
  const names = setup().tools.definitions().map((t) => t.name);
  assert.ok(!names.some((name) => /borrar|eliminar|volar|despegar/.test(name)));
  for (const tool of setup().tools.definitions()) {
    assert.equal(tool.inputSchema.type, "object");
    assert.ok(tool.description.length > 20);
    assert.ok(tool.annotations);
  }
});

test("rectangle: un área del tamaño pedido, girada en sentido horario", () => {
  const boundary = rectangleBoundary({ center: CENTER, width: 100, length: 60, rotation: 30 }, "r");
  assert.equal(boundary.length, 4);
  assert.ok(Math.abs(Geo.area(boundary) - 6000) < 30);
  assert.ok(Math.abs(Geo.distance(boundary[0], boundary[1]) - 100) < 0.5);
  // El lado de 100 m (de oeste a este sin girar) apunta a 90° + 30°.
  assert.ok(Math.abs(Geo.bearing(boundary[0], boundary[1]) - 120) < 0.5);
});

test("crear_mision guarda un plan que la web y el teléfono leen igual, con la misma estimación", async () => {
  const { store, tools } = setup();
  const created = await call(tools, "crear_mision", {
    nombre: "Finca",
    al_terminar: "go_home",
    componentes: [
      { type: "map", rectangle: { center: CENTER, width: 150, length: 90 }, altitude: 60, frontOverlap: 80, sideOverlap: 75, pattern: "grid" },
      { type: "orbit", name: "Casa", center: CENTER, radius: 35, altitude: 25, captureMode: "photo", photoInterval: 3 },
    ],
  });
  assert.equal(created.guardada, true);
  assert.match(created.enlace, /#m\/[\w-]+$/);
  const { mission } = await store.get(created.mision_id);
  // Lo guardado es lo mismo que escribiría la web.
  const reread = normalizePlan(JSON.parse(serializePlan(mission)));
  assert.equal(serializePlan(reread), serializePlan(mission));
  assert.equal(mission.finishAction, "GO_HOME");
  assert.equal(mission.components[0].pattern, "grid");
  assert.equal(mission.components[0].direction, 90);
  assert.equal(mission.components[1].name, "Casa");
  // La foto cada 3 s no se puede con 48 MP: queda en 5 y se avisa.
  assert.equal(mission.components[1].photoInterval, 5);
  assert.ok(created.notas.some((note) => /photoInterval quedó en 5 s/.test(note)));
  const direct = PlanPlanner.plan(reread);
  assert.equal(created.estimado.fotos, direct.photoCount);
  assert.equal(created.estimado.duracion_s, Math.round(direct.durationSeconds));
  assert.equal(created.estimado.componentes[0].lineas, direct.items[0].result.legs.length);
});

test("los errores explican qué corregir", async () => {
  const { tools } = setup();
  const create = (component) => call(tools, "crear_mision", { nombre: "X", componentes: [component] });
  await assert.rejects(create({ type: "map", rectangle: { center: CENTER, width: 50, length: 50 }, overlap: 70 }), /map no tiene overlap.*frontOverlap/);
  await assert.rejects(create({ type: "map", rectangle: { center: CENTER, width: 50, length: 50 }, pattern: "zigzag" }), /normal, grid, oblique/);
  await assert.rejects(create({ type: "map", rectangle: { center: CENTER, width: 50, length: 50 }, altitude: 300 }), /fuera de rango \(5 a 120 m\)/);
  await assert.rejects(create({ type: "orbit", center: [-166.05, 18.2] }), /no \[longitud, latitud\]/);
  await assert.rejects(create({ type: "orbit" }), /le falta center/);
  await assert.rejects(create({ type: "map", boundary: [CENTER, [18.21, -66.05]] }), /al menos 3 puntos/);
  await assert.rejects(create({ type: "helicoptero" }), /type debe ser uno de/);
  await assert.rejects(call(tools, "crear_mision", { nombre: "X", al_terminar: "volar", componentes: [] }), /HOVER, GO_HOME, LAND/);
  await assert.rejects(call(tools, "crear_mision", { componentes: [] }), /Falta nombre/);
});

test("coordenadas al revés: aviso si queda lejísimos de las demás o cerca de un polo", async () => {
  const { tools } = setup();
  const alone = await call(tools, "crear_mision", { nombre: "Al revés", componentes: [{ type: "orbit", center: [-66.05, 18.2] }] });
  assert.match(alone.estimado.avisos[0], /latitud -66\.05°.*\[latitud, longitud\]/);
  const other = setup().tools;
  await call(other, "crear_mision", { nombre: "Bien", componentes: [{ type: "orbit", center: CENTER }] });
  const swapped = await call(other, "crear_mision", { nombre: "Al revés 2", componentes: [{ type: "photo", position: [-66.05, 18.2] }] });
  assert.match(swapped.estimado.avisos[0], /km de las otras misiones/);
  const near = await call(other, "crear_mision", { nombre: "Cerca", componentes: [{ type: "photo", position: [18.25, -66.1] }] });
  assert.ok(!near.estimado.avisos.some((w) => /al revés|longitud, latitud/.test(w)));
});

test("cambiar_componente cambia solo lo que se manda y la estimación lo refleja", async () => {
  const { store, tools } = setup();
  const created = await call(tools, "crear_mision", {
    nombre: "Lote",
    componentes: [{ type: "map", rectangle: { center: CENTER, width: 120, length: 120 }, altitude: 40 }],
  });
  const id = created.estimado.componentes[0].id;
  const changed = await call(tools, "cambiar_componente", { mision_id: created.mision_id, componente_id: id, cambios: { altitude: 80 } });
  const { mission } = await store.get(created.mision_id);
  assert.equal(mission.components[0].altitude, 80);
  assert.equal(mission.components[0].frontOverlap, 75);
  assert.ok(changed.estimado.fotos < created.estimado.fotos);
  // Por número también, y el tipo no se puede cambiar.
  await call(tools, "cambiar_componente", { mision_id: created.mision_id, componente_id: "1", cambios: { sideOverlap: 80 } });
  assert.equal((await store.get(created.mision_id)).mission.components[0].sideOverlap, 80);
  await assert.rejects(call(tools, "cambiar_componente", { mision_id: created.mision_id, componente_id: id, cambios: { type: "orbit" } }), /no se puede cambiar el tipo/);
  await assert.rejects(call(tools, "cambiar_componente", { mision_id: created.mision_id, componente_id: "c-no", cambios: {} }), /No hay componente c-no/);
  assert.ok(mission.updatedAt >= created.estimado.duracion_s);
});

test("agregar, ordenar y quitar componentes", async () => {
  const { store, tools } = setup();
  const created = await call(tools, "crear_mision", { nombre: "Varios", componentes: [{ type: "photo", position: CENTER, heading: 90 }] });
  const added = await call(tools, "agregar_componente", {
    mision_id: created.mision_id,
    componente: { type: "waypoints", points: [[18.201, -66.05], { position: [18.202, -66.051], altitude: 50, action: "photo" }], altitude: 35 },
    posicion: 1,
  });
  let { mission } = await store.get(created.mision_id);
  assert.deepEqual(mission.components.map((c) => c.type), ["waypoints", "photo"]);
  assert.equal(mission.components[0].points[0].altitude, 35);
  assert.equal(mission.components[0].points[1].action, "photo");
  assert.match(added.enlace, new RegExp(`/${added.componente_id}$`));
  const ids = mission.components.map((c) => c.id);
  await call(tools, "cambiar_mision", { mision_id: created.mision_id, orden: [ids[1], ids[0]], nombre: "Varios 2", despegue: [18.199, -66.05] });
  ({ mission } = await store.get(created.mision_id));
  assert.deepEqual(mission.components.map((c) => c.type), ["photo", "waypoints"]);
  assert.equal(mission.name, "Varios 2");
  assert.deepEqual(mission.takeoff, [18.199, -66.05]);
  await assert.rejects(call(tools, "cambiar_mision", { mision_id: created.mision_id, orden: [ids[0]] }), /todos los id una vez/);
  await call(tools, "quitar_componente", { mision_id: created.mision_id, componente_id: ids[0] });
  ({ mission } = await store.get(created.mision_id));
  assert.deepEqual(mission.components.map((c) => c.type), ["photo"]);
});

test("waypoints con curvas, punto al que mirar, zoom y grabación por partes", async () => {
  const { store, tools } = setup();
  const created = await call(tools, "crear_mision", {
    nombre: "Curvas",
    componentes: [
      {
        type: "waypoints",
        points: [[18.2, -66.05], { position: [18.201, -66.05], speed: 3, zoom: 2 }, { position: [18.201, -66.049], action: "videoStart" }, { position: [18.2, -66.049], curve: 0 }],
        curve: 20,
        smooth: true,
        poi: [18.2005, -66.0495],
        poiAltitude: 5,
      },
      { type: "commands", commands: [{ type: "zoom", value: 3 }] },
    ],
  });
  assert.equal(created.estimado.componentes[0].pasa_sin_detenerse, "1 de 4 puntos");
  const { mission } = await store.get(created.mision_id);
  const [route, commands] = mission.components;
  // Con poi y sin heading, mira al punto.
  assert.deepEqual([route.curve, route.smooth, route.heading, route.poi, route.poiAltitude, route.zoom], [20, true, "poi", [18.2005, -66.0495], 5, null]);
  assert.deepEqual(route.points.map((p) => [p.speed, p.curve, p.zoom, p.action]), [[null, null, null, "none"], [3, null, 2, "none"], [null, null, null, "videoStart"], [null, 0, null, "none"]]);
  assert.deepEqual(commands.commands, [{ type: "zoom", value: 3 }]);
  const tries = (component) => call(tools, "estimar_mision", { componentes: [{ type: "waypoints", points: [[18.2, -66.05], [18.201, -66.05]], ...component }] });
  await assert.rejects(tries({ curve: 80 }), /curve/);
  await assert.rejects(tries({ zoom: 5 }), /zoom/);
  assert.ok((await tries({ heading: "poi" })).estimado.avisos.some((w) => /falta poi/.test(w)));
  const timed = await tries({ captureMode: "photo", points: [{ position: [18.2, -66.05], action: "videoStart" }, [18.201, -66.05]] });
  assert.ok(timed.estimado.avisos.some((w) => /videoStart/.test(w)));
});

test("zone, facade y commands con sus ayudas de geometría", async () => {
  const { store, tools } = setup();
  const created = await call(tools, "crear_mision", {
    nombre: "Edificio",
    componentes: [
      { type: "facade", rectangle: { center: CENTER, width: 30, length: 20 }, distance: 12, altitude: 5, finalAltitude: 25 },
      { type: "zone", circle: { center: [18.203, -66.05], radius: 50 }, maxAltitude: 60 },
      { type: "commands", commands: [{ type: "wait", value: 3 }, "photo", { type: "gimbal", value: -45 }] },
    ],
  });
  const { mission } = await store.get(created.mision_id);
  assert.equal(mission.components[0].face, "polygon");
  assert.equal(mission.components[1].shape, "circle");
  assert.ok(Math.abs(Geo.distance(...mission.components[1].boundary) - 50) < 0.1);
  assert.deepEqual(mission.components[2].commands.map((c) => [c.type, c.value]), [["wait", 3], ["photo", 0], ["gimbal", -45]]);
  await assert.rejects(
    call(tools, "crear_mision", { nombre: "Z", componentes: [{ type: "commands", commands: [{ type: "gimbal", value: -120 }] }] }),
    /fuera de rango/,
  );
});

test("avisos: zonas, altura de la FAA, baterías y mapas demasiado grandes", () => {
  const plan = newPlan("Avisos", [
    { ...newMapComponent(rectangleBoundary({ center: CENTER, width: 1500, length: 1500 }, "r")), altitude: 30 },
  ]);
  const big = estimate(normalizePlan(plan));
  assert.ok(big.avisos.some((w) => /baterías/.test(w)));
  const huge = estimate(normalizePlan(newPlan("Enorme", [newMapComponent(rectangleBoundary({ center: CENTER, width: 9000, length: 9000 }, "r"))])));
  assert.ok(huge.avisos.some((w) => /demasiado grande/.test(w)));
  const high = estimate(normalizePlan({ ...newPlan("Alto"), components: [{ type: "orbit", center: CENTER, radius: 30, altitude: 110, finalAltitude: 130 }] }));
  assert.ok(high.avisos.some((w) => /FAA/.test(w)));
  const empty = estimate(normalizePlan(newPlan("Vacía")));
  assert.equal(empty.duracion, null);
  assert.ok(empty.avisos.some((w) => /no tiene componentes/.test(w)));
  const off = estimate(normalizePlan({ ...newPlan("Apagada"), components: [{ type: "orbit", center: CENTER, enabled: false }] }));
  assert.ok(off.avisos.some((w) => /apagados/.test(w)));
});

test("una ruta que entra en una zona restringida da aviso", async () => {
  const { tools } = setup();
  const result = await call(tools, "estimar_mision", {
    componentes: [
      { type: "orbit", center: CENTER, radius: 30, altitude: 40 },
      { type: "zone", rectangle: { center: CENTER, width: 200, length: 40 } },
    ],
  });
  assert.equal(result.guardada, false);
  assert.ok(result.estimado.avisos.some((w) => /entra en «Zona restringida 2»/.test(w)));
});

test("un mapa con zonas excluidas: se guardan, se rodean y se avisa lo que no se vuela", async () => {
  const { store, tools } = setup();
  const area = { center: CENTER, width: 200, length: 150 };
  const hole = rectangleBoundary({ center: CENTER, width: 50, length: 40 }, "x");
  const made = await call(tools, "crear_mision", { nombre: "Laguna", componentes: [{ type: "map", rectangle: area, altitude: 40, exclusions: [hole] }] });
  assert.deepEqual((await store.get(made.mision_id)).mission.components[0].exclusions, [hole]);
  assert.deepEqual(made.estimado.avisos, []);
  assert.ok(Math.abs(made.estimado.componentes[0].area_ha - 2.8) < 0.01);

  // Encima de todo el mapa: no hay ruta, y el aviso dice por qué (no que falte marcar el área).
  const cover = rectangleBoundary({ center: CENTER, width: 300, length: 300 }, "x");
  const covered = await call(tools, "estimar_mision", { componentes: [{ type: "map", rectangle: area, altitude: 40, exclusions: [cover] }] });
  assert.deepEqual(covered.estimado.avisos, ["Mapa 1 no se vuela: sus zonas excluidas lo tapan entero"]);

  // Con [] se quitan, y entonces no se guardan.
  const id = (await store.get(made.mision_id)).mission.components[0].id;
  const cleared = await call(tools, "cambiar_componente", { mision_id: made.mision_id, componente_id: id, cambios: { exclusions: [] } });
  assert.ok(Math.abs(cleared.estimado.componentes[0].area_ha - 3) < 0.01);
  assert.ok(!serializePlan((await store.get(made.mision_id)).mission).includes("exclusions"));

  const bad = (exclusions) => call(tools, "estimar_mision", { componentes: [{ type: "map", rectangle: area, exclusions }] });
  await assert.rejects(bad(hole), /exclusions\[0\]/);
  await assert.rejects(bad([hole.slice(0, 2)]), /al menos 3 puntos/);
});

test("altura sobre un techo: se guarda, se explica, y avisa si después cambia el despegue", async () => {
  const { store, tools } = setup();
  const [street, roof] = [[CENTER[0] - 0.0002, CENTER[1]], CENTER];
  const orbit = { type: "orbit", center: CENTER, radius: 25, altitude: 26, roofAltitude: 11 };
  const made = await call(tools, "crear_mision", { nombre: "Techo", despegue: street, componentes: [orbit] });
  assert.deepEqual(made.estimado.avisos, []);
  const saved = async () => (await store.get(made.mision_id)).mission.components[0];
  const id = (await saved()).id;
  // Lo que se manda junto ya cuenta desde ese despegue.
  assert.deepEqual((await call(tools, "estimar_mision", { despegue: roof, componentes: [orbit] })).estimado.avisos, []);

  const moved = await call(tools, "cambiar_mision", { mision_id: made.mision_id, despegue: roof });
  assert.match(moved.estimado.avisos.join(), /cuenta su altura desde un techo y el despegue cambió/);
  assert.deepEqual((await saved()).roofFrom, street);
  const fixed = await call(tools, "cambiar_componente", { mision_id: made.mision_id, componente_id: id, cambios: { altitude: 15, roofAltitude: 0 } });
  assert.deepEqual(fixed.estimado.avisos, []);
  assert.deepEqual([(await saved()).altitude, (await saved()).roofAltitude, (await saved()).roofFrom], [15, 0, null]);

  const bad = (extra) => call(tools, "estimar_mision", { componentes: [{ ...orbit, ...extra }] });
  await assert.rejects(bad({ altitude: 9 }), /debe pasar de roofAltitude/);
});

test("estimar_mision no guarda nada; con mision_id puede probar otros componentes", async () => {
  const { store, tools } = setup();
  const proposal = await call(tools, "estimar_mision", { componentes: [{ type: "orbit", center: CENTER, radius: 50 }] });
  assert.equal((await store.list()).length, 0);
  assert.ok(proposal.estimado.duracion_s > 0);
  const created = await call(tools, "crear_mision", { nombre: "O", componentes: [{ type: "orbit", center: CENTER, radius: 50 }] });
  const bigger = await call(tools, "estimar_mision", { mision_id: created.mision_id, componentes: [{ type: "orbit", center: CENTER, radius: 100 }] });
  assert.ok(bigger.estimado.duracion_s > created.estimado.duracion_s);
  assert.equal((await store.get(created.mision_id)).mission.components[0].radius, 50);
});

test("listar_misiones (con búsqueda), ver_mision y duplicar_mision", async () => {
  const { tools } = setup();
  const a = await call(tools, "crear_mision", { nombre: "Finca Norte", componentes: [{ type: "pano", position: CENTER }] });
  await call(tools, "crear_mision", { nombre: "Playa", componentes: [] });
  const all = await call(tools, "listar_misiones");
  assert.equal(all.total, 2);
  const found = await call(tools, "listar_misiones", { buscar: "finca" });
  assert.deepEqual(found.misiones.map((m) => m.nombre), ["Finca Norte"]);
  const seen = await call(tools, "ver_mision", { mision_id: a.mision_id });
  assert.equal(seen.mision.components[0].type, "pano");
  assert.equal(seen.mision.components[0].name, undefined);
  const copy = await call(tools, "duplicar_mision", { mision_id: a.mision_id });
  assert.equal(copy.nombre, "Finca Norte (copia)");
  assert.notEqual(copy.mision_id, a.mision_id);
});

test("describir_componentes da los tipos y los campos con rangos y opciones", async () => {
  const { tools } = setup();
  const types = await call(tools, "describir_componentes");
  assert.deepEqual(Object.keys(types.tipos), ["map", "corridor", "orbit", "waypoints", "photo", "pano", "facade", "commands", "zone", "gcp"]);
  const map = await call(tools, "describir_componentes", { tipo: "map" });
  assert.equal(map.campos.altitude.rango, "5 a 120 m");
  assert.ok(map.campos.pattern.opciones.includes("grid (Cruzado)"));
  assert.equal(map.por_defecto.frontOverlap, 75);
  const waypoints = await call(tools, "describir_componentes", { tipo: "waypoints" });
  assert.ok(waypoints.campos_de_un_punto.action);
});

test("gcp: puntos de control con todos sus decimales, sus avisos y sin contar como vuelo", async () => {
  const { store, tools } = setup();
  const map = { type: "map", rectangle: { center: CENTER, width: 200, length: 150 } };
  const made = await call(tools, "crear_mision", {
    nombre: "Con blancos",
    componentes: [{ type: "gcp", points: [[18.203123456, -66.050123456], { position: { lat: 18.2031, lon: -66.0501 }, name: "BM 7", elevation: 12.345, check: true, target: 161 }, { position: CENTER, name: " ", elevation: 0, target: null }] }, map],
  });
  const { mission } = await store.get(made.mision_id);
  assert.deepEqual(mission.components[0].points, [
    { name: "GCP1", position: [18.203123456, -66.050123456], elevation: null, check: false, target: null },
    { name: "BM 7", position: [18.2031, -66.0501], elevation: 12.345, check: true, target: 161 },
    { name: "GCP3", position: CENTER, elevation: 0, check: false, target: null },
  ]);
  const seen = await call(tools, "ver_mision", { mision_id: made.mision_id });
  assert.deepEqual(seen.mision.components[0].points[0], { name: "GCP1", position: [18.203123456, -66.050123456], check: false });
  const estimated = made.estimado;
  assert.equal(estimated.componentes[0].resumen, "2 de control · 1 de comprobación");
  assert.ok(estimated.avisos.includes("Hay 2 puntos de control: lo recomendado son 5 o más."));
  assert.ok(!estimated.avisos.some((text) => /no se vuela/.test(text)));
  const alone = await call(tools, "estimar_mision", { componentes: [map] });
  assert.equal(estimated.duracion_s, alone.estimado.duracion_s);
  const docs = await call(tools, "describir_componentes", { tipo: "gcp" });
  assert.equal(docs.campos_de_un_punto.target.rango, "1 a 161");
  assert.equal(docs.ajustes_de_camara, undefined);
  await assert.rejects(call(tools, "crear_mision", { nombre: "x", componentes: [{ type: "gcp", points: [] }] }), /le falta points/);
  await assert.rejects(call(tools, "crear_mision", { nombre: "x", componentes: [{ type: "gcp", points: [{ position: CENTER, target: 162 }] }] }), /fuera de rango/);
  await assert.rejects(call(tools, "crear_mision", { nombre: "x", componentes: [{ type: "gcp", points: [{ position: CENTER, target: 2.5 }] }] }), /entero/);
  await assert.rejects(call(tools, "crear_mision", { nombre: "x", componentes: [{ type: "gcp", points: [{ position: CENTER, altitude: 5 }] }] }), /no existe altitude/);
});

test("solo lectura: sin herramientas que guardan", async () => {
  const { tools } = setup([], { readOnly: true });
  const names = tools.definitions().map((t) => t.name);
  assert.deepEqual(names, ["listar_misiones", "ver_mision", "estimar_mision", "describir_componentes", "buscar_lugar"]);
  await assert.rejects(tools.call("crear_mision", { nombre: "x", componentes: [] }), /cambios están apagados/);
});

test("importar_archivo: un .dronelink y un KML de Google Earth", async () => {
  const { store, tools } = setup();
  const dronelink = readFileSync(new URL("./ejemplo.dronelink", import.meta.url), "utf8");
  const fromDronelink = await call(tools, "importar_archivo", { contenido: dronelink });
  assert.ok(fromDronelink.importados >= 1);
  const kml = `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>Lote KML</name><Placemark><Polygon><outerBoundaryIs><LinearRing><coordinates>-66.05,18.2,0 -66.049,18.2,0 -66.049,18.201,0 -66.05,18.201,0 -66.05,18.2,0</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark></Document></kml>`;
  const fromKml = await call(tools, "importar_archivo", { contenido: kml });
  assert.equal(fromKml.nombre, "Lote KML");
  const { mission } = await store.get(fromKml.mision_id);
  assert.equal(mission.components[0].type, "map");
  assert.equal(mission.components[0].boundary[0][0], 18.2);
  const into = await call(tools, "importar_archivo", { contenido: kml, mision_id: fromKml.mision_id });
  assert.equal(into.estimado.componentes.length, 2);
  await assert.rejects(call(tools, "importar_archivo", { contenido: "hola" }), /no tiene áreas/);
});

test("buscar_lugar pregunta a OpenStreetMap y da el contorno como [lat, lon]", async () => {
  let asked;
  const fetch = async (url, options) => {
    asked = { url, options };
    return {
      ok: true,
      json: async () => [
        {
          display_name: "Parque, San Juan",
          category: "leisure",
          type: "park",
          lat: "18.2005",
          lon: "-66.0495",
          boundingbox: ["18.2", "18.201", "-66.05", "-66.049"],
          geojson: { type: "Polygon", coordinates: [[[-66.05, 18.2], [-66.049, 18.2], [-66.049, 18.201], [-66.05, 18.201], [-66.05, 18.2]]] },
        },
      ],
    };
  };
  const tools = createTools({ store: new MemoryStore(), fetch });
  const result = await tools.call("buscar_lugar", { consulta: "Parque", contorno: true });
  assert.match(asked.url, /nominatim\.openstreetmap\.org\/search\?q=Parque.*polygon_geojson=1/);
  assert.match(asked.options.headers["User-Agent"], /mini4pro/);
  const [place] = result.lugares;
  assert.deepEqual(place.punto, [18.2005, -66.0495]);
  assert.deepEqual(place.contorno[0], [18.2, -66.05]);
  assert.equal(place.contorno.length, 4);
  assert.ok(place.area_ha > 1);
  assert.equal(outerRing({ type: "Point", coordinates: [0, 0] }), null);
});

test("un cambio que choca con otro hecho al mismo tiempo se vuelve a intentar", async () => {
  const { store, tools } = setup();
  const created = await call(tools, "crear_mision", { nombre: "Choque", componentes: [{ type: "orbit", center: CENTER }] });
  const save = store.save.bind(store);
  let first = true;
  store.save = async (mission, sha) => {
    if (first) {
      first = false;
      // Alguien la cambió en el teléfono justo antes.
      const { sha: current, mission: other } = await store.get(mission.id);
      await save({ ...other, name: "Cambiada en el teléfono" }, current);
    }
    return save(mission, sha);
  };
  await call(tools, "cambiar_componente", { mision_id: created.mision_id, componente_id: "1", cambios: { radius: 60 } });
  const { mission } = await store.get(created.mision_id);
  assert.equal(mission.components[0].radius, 60);
  assert.equal(mission.name, "Cambiada en el teléfono");
});

test("cambiar una misión no borra lo que esta versión no conoce, ni queda más vieja con el reloj atrasado", async () => {
  // Guardada por una versión más nueva y con el reloj una hora adelantado.
  const later = Date.now() + 3_600_000;
  const saved = {
    version: 2, id: "nueva", name: "Nueva", updatedAt: later, clima: { viento: 3 },
    components: [
      { id: "w", type: "waypoints", enfoque: "lejos", points: [{ position: [18.2, -66.05], altitude: 30, filtro: "ND16" }, { position: [18.201, -66.05], altitude: 30, curve: 5 }] },
      { id: "x", type: "teletransporte", enabled: true, destino: [1, 2] },
      { id: "m", type: "map", boundary: rectangleBoundary({ center: CENTER, width: 100, length: 80 }, "area"), solapado: true },
    ],
  };
  const { store, tools } = setup([saved]);
  await call(tools, "cambiar_componente", { mision_id: "nueva", componente_id: "m", cambios: { altitude: 55 } });
  await call(tools, "cambiar_componente", { mision_id: "nueva", componente_id: "w", cambios: { speed: 4 } });
  await call(tools, "cambiar_mision", { mision_id: "nueva", nombre: "Otra" });
  // Como queda en el archivo.
  const mission = JSON.parse(serializePlan((await store.get("nueva")).mission));
  assert.deepEqual([mission.name, mission.clima, mission.updatedAt], ["Otra", { viento: 3 }, later + 3]);
  const [w, x, m] = mission.components;
  assert.deepEqual([w.speed, w.enfoque, w.points[0].filtro, w.points[1].curve], [4, "lejos", "ND16", 5]);
  assert.deepEqual(x, saved.components[1]);
  assert.deepEqual([m.altitude, m.solapado], [55, true]);
});

test("GitHubStore usa la rama misiones, un archivo por misión y el sha para cambiar", async () => {
  const plan = normalizePlan(newPlan("En GitHub", [newMapComponent(rectangleBoundary({ center: CENTER, width: 50, length: 50 }, "r"))]));
  const content = Buffer.from(serializePlan(plan)).toString("base64");
  const calls = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, options = {}) => {
    calls.push({ url, method: options.method ?? "GET", body: options.body ? JSON.parse(options.body) : null, auth: options.headers?.Authorization });
    const json = (body, status = 200) => ({ ok: status < 300, status, json: async () => body });
    if (url.endsWith(`/contents/missions?ref=misiones`)) return json([{ type: "file", name: `${plan.id}.json`, sha: "s1" }]);
    if (url.endsWith("/git/blobs/s1")) return json({ content });
    if (url.includes(`/contents/missions/${plan.id}.json?ref=misiones`)) return json({ sha: "s1", content });
    if (options.method === "PUT") return json({ content: { sha: "s2" } }, 201);
    return json({ message: "Not Found" }, 404);
  };
  try {
    const store = new GitHubStore("tok", "Prueba/repo");
    const tools = createTools({ store });
    const list = await tools.call("listar_misiones");
    assert.equal(list.misiones[0].nombre, "En GitHub");
    // La segunda vez no vuelve a bajar el archivo (mismo sha).
    await tools.call("listar_misiones");
    assert.equal(calls.filter((c) => c.url.endsWith("/git/blobs/s1")).length, 1);
    await tools.call("cambiar_mision", { mision_id: plan.id, nombre: "Renombrada" });
    const put = calls.find((c) => c.method === "PUT");
    assert.match(put.url, new RegExp(`/repos/Prueba/repo/contents/missions/${plan.id}\\.json$`));
    assert.equal(put.body.branch, "misiones");
    assert.equal(put.body.sha, "s1");
    assert.equal(put.auth, "Bearer tok");
    const saved = JSON.parse(Buffer.from(put.body.content, "base64").toString("utf8"));
    assert.equal(saved.name, "Renombrada");
    assert.ok(saved.updatedAt > plan.updatedAt - 1);
    await assert.rejects(tools.call("ver_mision", { mision_id: "../secreto" }), /no es válido/);
    await assert.rejects(tools.call("ver_mision", { mision_id: "otra" }), /No existe la misión otra/);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("server.mjs habla MCP por stdio", async () => {
  const server = fileURLToPath(new URL("../mcp/server.mjs", import.meta.url));
  const child = spawn(process.execPath, [server], { env: { ...process.env, MINI4PRO_ALMACEN: "memoria" }, stdio: ["pipe", "pipe", "pipe"] });
  const messages = [
    { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "prueba", version: "1" } } },
    { jsonrpc: "2.0", method: "notifications/initialized" },
    { jsonrpc: "2.0", id: 2, method: "tools/list" },
    { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "crear_mision", arguments: { nombre: "Stdio", componentes: [{ type: "orbit", center: CENTER }] } } },
    { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "listar_misiones", arguments: {} } },
  ];
  let output = "";
  child.stdout.on("data", (chunk) => (output += chunk));
  // Uno por uno, esperando la respuesta, como un cliente de verdad.
  const responses = [];
  for (const message of messages) {
    child.stdin.write(`${JSON.stringify(message)}\n`);
    if (message.id === undefined) continue;
    while (!output.includes("\n")) await new Promise((resolve) => setTimeout(resolve, 10));
    const [line, ...rest] = output.split("\n");
    output = rest.join("\n");
    responses.push(JSON.parse(line));
  }
  child.stdin.end();
  await new Promise((resolve) => child.on("exit", resolve));
  assert.equal(responses[0].result.serverInfo.name, "mini4pro");
  assert.equal(responses[1].result.tools.length, 12);
  assert.equal(JSON.parse(responses[2].result.content[0].text).guardada, true);
  assert.equal(JSON.parse(responses[3].result.content[0].text).total, 1);
});

test("sin token, las herramientas que leen GitHub explican cómo ponerlo", async () => {
  const server = fileURLToPath(new URL("../mcp/server.mjs", import.meta.url));
  const env = { ...process.env, GITHUB_TOKEN: "${user_config.github_token}" };
  delete env.MINI4PRO_ALMACEN;
  const child = spawn(process.execPath, [server], { env, stdio: ["pipe", "pipe", "pipe"] });
  let output = "";
  child.stdout.on("data", (chunk) => (output += chunk));
  child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "listar_misiones", arguments: {} } })}\n`);
  child.stdin.end();
  await new Promise((resolve) => child.on("exit", resolve));
  const response = JSON.parse(output.trim().split("\n")[0]);
  assert.equal(response.result.isError, true);
  assert.match(response.result.content[0].text, /Falta el token de GitHub/);
});

test("ToolError se puede distinguir de un error interno", () => {
  assert.ok(new ToolError("x") instanceof Error);
});

test("la extensión mini4pro.mcpb está al día con planner.js, sync.js y mcp/", () => {
  const stale = "La extensión quedó vieja: corre node mini4pro/mcp/pack.mjs y sube mini4pro.mcpb y version.json";
  const files = readZip(readFileSync(BUNDLE));
  for (const path of SOURCES) {
    assert.ok(files.get(`mini4pro/${path}`)?.equals(readFileSync(new URL(`../${path}`, import.meta.url))), `${stale} (${path})`);
  }
  const manifest = JSON.parse(files.get("manifest.json"));
  assert.equal(manifest.version, VERSION, stale);
  assert.equal(manifest.server.entry_point, "mini4pro/mcp/server.mjs");
  assert.equal(manifest.user_config.github_token.sensitive, true);
  assert.equal(JSON.parse(files.get("mini4pro/package.json")).type, "module");
  assert.deepEqual(JSON.parse(readFileSync(VERSION_FILE, "utf8")), { version: VERSION, hash: sourceHash() }, stale);
});

test("carpetas: crear, mover, listar por carpeta y no copiarla al importar", async () => {
  const { store, tools } = setup();
  const photo = { type: "photo", position: CENTER };
  const first = await call(tools, "crear_mision", { nombre: "Uno", carpeta: "  Clientes ", componentes: [photo] });
  assert.equal(first.carpeta, "Clientes");
  // La misma carpeta escrita de otra forma, y `folder` como en el archivo.
  const second = await call(tools, "crear_mision", { nombre: "Dos", folder: "CLIENTES", componentes: [photo] });
  const third = await call(tools, "crear_mision", { nombre: "Tres", componentes: [photo] });
  assert.ok(!("carpeta" in third));
  assert.ok(!("folder" in JSON.parse(serializePlan((await store.get(third.mision_id)).mission))));

  const all = await call(tools, "listar_misiones");
  assert.deepEqual(all.carpetas, ["Clientes"]);
  assert.equal(all.total, 3);
  const names = async (args) => (await call(tools, "listar_misiones", args)).misiones.map((m) => m.nombre).sort();
  assert.deepEqual(await names({ carpeta: "clientes" }), ["Dos", "Uno"]);
  assert.deepEqual(await names({ carpeta: null }), ["Tres"]);
  assert.deepEqual(await names({ carpeta: "Otra" }), []);

  // Moverla cambia la hora con la que se sincroniza, pero no la fecha que se ve.
  const before = (await store.get(third.mision_id)).mission;
  const moved = await call(tools, "cambiar_mision", { mision_id: third.mision_id, carpeta: "Fincas" });
  assert.equal(moved.carpeta, "Fincas");
  assert.equal(moved.actualizada, new Date(before.updatedAt).toISOString());
  const after = (await store.get(third.mision_id)).mission;
  assert.ok(after.updatedAt > before.updatedAt);
  assert.equal(after.folder, "Fincas");
  const edited = await call(tools, "cambiar_mision", { mision_id: second.mision_id, nombre: "Dos b", carpeta: null });
  assert.equal(edited.nombre, "Dos b");
  assert.ok(!("carpeta" in edited));
  assert.ok(!("folderMove" in (await call(tools, "ver_mision", { mision_id: third.mision_id })).mision));

  // Duplicar la conserva; importar un archivo nace sin carpeta.
  assert.equal((await call(tools, "duplicar_mision", { mision_id: first.mision_id })).carpeta, "Clientes");
  const kml = exportKml((await store.get(first.mision_id)).mission);
  assert.ok(!("carpeta" in (await call(tools, "importar_archivo", { contenido: kml }))));
  await assert.rejects(call(tools, "crear_mision", { nombre: "X", carpeta: 4, componentes: [photo] }), /carpeta: debe ser texto/);
});
