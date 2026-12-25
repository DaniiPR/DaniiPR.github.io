// Plantillas de ajustes: guardarlas, aplicarlas, juntarlas y sincronizarlas. Los mismos casos que
// TemplatesTest.kt (plantillas.json es el mismo archivo en los dos lados).
// Correr con: node --test mini4pro/test/templates.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { newMapComponent, newOrbitComponent, newZoneComponent, normalizeComponent, serializePlan } from "../planner.js";
import { GitHubSync } from "../sync.js";
import {
  TOMBSTONE_DAYS,
  applyTemplate,
  changedSettings,
  defaultTemplate,
  deleteTemplate,
  hasTemplates,
  libraryText,
  mergeTemplates,
  readLibrary,
  renameTemplate,
  saveTemplate,
  setDefaultTemplate,
  settingsOf,
  syncTemplates,
  templateNamed,
  templateStore,
  templateSummary,
  templatesOf,
  updateTemplate,
} from "../templates.js";

const DAY = 86400000;
const CASES = JSON.parse(readFileSync(new URL("./plantillas.json", import.meta.url), "utf8"));
const saved = (component) => JSON.parse(serializePlan({ components: [component] })).components[0];

for (const c of CASES) {
  test(`guardar y aplicar una plantilla de ${c.type}`, () => {
    const component = normalizeComponent(c.component);
    assert.ok(hasTemplates(component));
    assert.deepEqual(settingsOf(component), c.settings);
    for (const key of ["id", "name", "enabled", "type", "boundary", "start", "exclusions", "path", "center", "startBearing", "points", "poi", "position", "side", "face", "curve", "zoom"]) {
      assert.ok(!(key in c.settings), key);
    }
    const template = { id: "t", name: "T", type: c.type, updatedAt: 1, settings: c.settings };
    assert.equal(templateSummary(template), c.summary);
    // Conserva su nombre, si está encendido y su sitio.
    const target = normalizeComponent(c.target);
    const applied = applyTemplate(target, template);
    assert.deepEqual(saved(applied), c.applied);
    assert.equal(changedSettings(target, applied), c.changed);
    assert.equal(changedSettings(applied, applyTemplate(applied, template)), 0);
    // Lo que la plantilla no trae vuelve a su valor por defecto.
    assert.deepEqual(settingsOf(applyTemplate(component, { ...template, settings: {} })), settingsOf(normalizeComponent({ type: c.type })));
  });
}

test("lo que es del sitio no entra aunque el archivo lo traiga", () => {
  const map = { ...newMapComponent([[18.2, -66.05]]), name: "Techo", exclusions: [[[1, 2]]], otroCampo: 7 };
  const applied = applyTemplate(map, { type: "map", settings: { altitude: 50, id: "x", name: "y", enabled: false, type: "orbit", boundary: [], exclusions: [], zoom: 3 } });
  assert.deepEqual([applied.id, applied.name, applied.enabled, applied.type, applied.altitude], [map.id, "Techo", true, "map", 50]);
  assert.deepEqual(applied.boundary, [[18.2, -66.05]]);
  assert.deepEqual(applied.exclusions, [[[1, 2]]]);
  // Un campo de una versión más nueva se queda: puede ser del sitio.
  assert.equal(applied.otroCampo, 7);
  assert.ok(!("zoom" in applied));
});

test("los tiempos entre fotos pasan al dron de la misión", () => {
  const mini = saveTemplate([], { ...newMapComponent(), minPhotoInterval: 5, drone: "mini4pro" }, "Mini", "mini4pro", 1)[0];
  assert.ok(!("drone" in mini));
  // En lo más rápido del Mini 4 Pro (5 s): pasa a lo más rápido del otro.
  const air = applyTemplate({ ...newMapComponent(), drone: "m3e" }, mini, "m3e");
  const m3e = saveTemplate([], { ...newMapComponent(), minPhotoInterval: air.minPhotoInterval, drone: "m3e" }, "M3E", "m3e", 1)[0];
  assert.equal(m3e.drone, "m3e");
  assert.ok(air.minPhotoInterval < 5);
  assert.equal(applyTemplate(newMapComponent(), m3e, "mini4pro").minPhotoInterval, 5);
  // Uno más lento a propósito se queda.
  const slow = saveTemplate([], { ...newOrbitComponent(), captureMode: "photo", photoInterval: 9 }, "Lenta", "mini4pro", 1)[0];
  assert.equal(applyTemplate(newOrbitComponent(), slow, "m3e").photoInterval, 9);
});

test("las zonas y los tipos desconocidos no tienen plantillas", () => {
  assert.ok(!hasTemplates(newZoneComponent()));
  assert.ok(!hasTemplates({ type: "holograma" }));
  assert.ok(!hasTemplates({ type: "constructor" }));
});

const map = (altitude) => ({ ...newMapComponent(), altitude });
const item = (id, updatedAt, fields = {}) => ({ id, name: id, type: "map", updatedAt, settings: { altitude: 30 }, ...fields });

test("la lista: guardar, renombrar, actualizar, marcar y borrar", () => {
  let items = saveTemplate([], map(60), "  Techos  ", "mini4pro", 100);
  items = saveTemplate(items, map(80), "Fincas", "mini4pro", 100);
  items = saveTemplate(items, newOrbitComponent(), "Techos", "mini4pro", 100);
  assert.deepEqual(templatesOf(items, "map").map((t) => t.name), ["Fincas", "Techos"]);
  // El mismo nombre del mismo tipo cambia la que ya está.
  items = saveTemplate(items, map(65), "techos", "mini4pro", 200);
  assert.equal(items.length, 3);
  const roofs = templateNamed(items, "map", "TECHOS");
  assert.deepEqual([roofs.name, roofs.settings.altitude, roofs.updatedAt], ["Techos", 65, 200]);
  assert.equal(templateNamed(items, "map", "Techos", roofs.id), null);

  items = renameTemplate(items, roofs.id, "Casas", 150);
  // La hora no vuelve atrás aunque el reloj esté atrasado.
  assert.deepEqual([items[0].name, items[0].updatedAt], ["Casas", 201]);
  assert.equal(renameTemplate(items, roofs.id, "  ", 900), items);
  items = updateTemplate(items, roofs.id, { ...map(70), drone: "m3e" }, "m3e", 300);
  assert.deepEqual([items[0].settings.altitude, items[0].drone, items[0].updatedAt], [70, "m3e", 300]);
  items = updateTemplate(items, roofs.id, map(70), "mini4pro", 310);
  assert.ok(!("drone" in items[0]));

  // Solo una por tipo para los nuevos.
  const [casas, fincas, orbit] = items.map((t) => t.id);
  items = setDefaultTemplate(items, casas, true, 400);
  items = setDefaultTemplate(items, orbit, true, 400);
  items = setDefaultTemplate(items, fincas, true, 500);
  assert.equal(defaultTemplate(items, "map").id, fincas);
  assert.equal(defaultTemplate(items, "orbit").id, orbit);
  assert.ok(!("default" in items[0]));
  items = setDefaultTemplate(items, fincas, false, 600);
  assert.equal(defaultTemplate(items, "map"), null);

  items = deleteTemplate(items, fincas, 700);
  assert.deepEqual(items[1], { id: fincas, name: "Fincas", type: "map", deleted: true, settings: {}, updatedAt: 700 });
  assert.deepEqual(templatesOf(items, "map").map((t) => t.name), ["Casas"]);
  assert.equal(renameTemplate(items, fincas, "Otra", 800)[1].name, "Fincas");
});

test("juntar: gana la más nueva y, a igualdad, la de GitHub", () => {
  const merged = mergeTemplates(
    [item("a", 10, { name: "aquí" }), item("b", 5, { name: "aquí" }), item("c", 5, { name: "aquí" }), item("solo", 1)],
    [item("a", 9, { name: "allá" }), item("b", 6, { name: "allá" }), item("c", 5, { name: "allá" }), item("otra", 1)],
    100,
  );
  assert.deepEqual(Object.fromEntries(merged.map((t) => [t.id, t.name])), { a: "aquí", b: "allá", c: "allá", solo: "solo", otra: "otra" });
});

test("juntar: una borrada gana si es más nueva, y su marca dura 180 días", () => {
  const now = 1000 * DAY;
  const gone = (id, updatedAt) => item(id, updatedAt, { deleted: true });
  assert.equal(mergeTemplates([gone("a", now - 1)], [item("a", now - 2)], now)[0].deleted, true);
  // Editada después de borrarla en otro lado: vuelve.
  assert.ok(!mergeTemplates([gone("a", now - 2)], [item("a", now - 1)], now)[0].deleted);
  assert.equal(mergeTemplates([gone("a", now - (TOMBSTONE_DAYS - 1) * DAY)], [], now).length, 1);
  assert.equal(mergeTemplates([gone("a", now - (TOMBSTONE_DAYS + 1) * DAY)], [], now).length, 0);
});

test("juntar: de dos «en los nuevos» del mismo tipo queda la más nueva", () => {
  const merged = mergeTemplates([item("a", 10, { default: true })], [item("b", 20, { default: true }), item("o", 1, { type: "orbit", default: true })], 100);
  assert.deepEqual(merged.filter((t) => t.default).map((t) => t.id).sort(), ["b", "o"]);
  // Empate: la misma en todos los aparatos.
  const one = [item("a", 5, { default: true })];
  const two = [item("b", 5, { default: true })];
  assert.equal(defaultTemplate(mergeTemplates(one, two, 100), "map").id, "a");
  assert.equal(defaultTemplate(mergeTemplates(two, one, 100), "map").id, "a");
});

test("leer el archivo: uno dañado es null y un elemento raro se salta", () => {
  for (const text of ["", "{", "null", "[]", "{}", '{"items": 3}']) assert.equal(readLibrary(text), null);
  const items = readLibrary(
    JSON.stringify({
      version: 1,
      items: [null, 3, { id: "", type: "map", settings: {} }, { id: "x" }, { id: "y", type: "map" }, { id: "ok", type: "map", settings: { altitude: 9 }, default: "sí", nuevo: 4 }, { id: "raro", type: "holograma", updatedAt: 3, name: "Raro", settings: { z: 1 } }, { id: "b", type: "map", updatedAt: 2, deleted: true }],
    }),
  );
  assert.deepEqual(items, [
    { id: "ok", type: "map", settings: { altitude: 9 }, nuevo: 4, name: "Plantilla", updatedAt: 0 },
    { id: "raro", type: "holograma", updatedAt: 3, name: "Raro", settings: { z: 1 } },
    { id: "b", type: "map", updatedAt: 2, deleted: true, name: "Plantilla", settings: {} },
  ]);
  assert.deepEqual(readLibrary(libraryText(items)), items);
  // Una hora imposible no le gana para siempre a cualquier cambio.
  assert.deepEqual(readLibrary('{"items":[{"id":"a","type":"map","settings":{},"updatedAt":1e300},{"id":"b","type":"map","settings":{},"updatedAt":-5}]}').map((item) => item.updatedAt), [0, 0]);
});

// ---- Sincronizar ----

/** Un GitHub de mentira con un solo archivo; `requests` cuenta lo que se le pide. */
function fakeGitHub(text = null) {
  let counter = 0;
  const github = {
    file: text === null ? null : { sha: "s0", text },
    requests: [],
    items: () => readLibrary(github.file.text),
    put(items) {
      github.file = { sha: `s${++counter}`, text: libraryText(items) };
    },
    async readTemplates(known) {
      github.requests.push("leer");
      if (!github.file) return { sha: null, text: null };
      return { sha: github.file.sha, text: known === github.file.sha ? undefined : github.file.text };
    },
    async saveTemplates(value, sha) {
      github.requests.push("subir");
      if (github.beforeSave) github.beforeSave();
      if ((github.file?.sha ?? null) !== sha) throw Object.assign(new Error("conflicto"), { status: sha ? 409 : 422 });
      github.file = { sha: `s${++counter}`, text: value };
      return github.file.sha;
    },
  };
  return github;
}

function device() {
  const values = new Map();
  return templateStore({ get: (key) => values.get(key) ?? null, set: (key, value) => values.set(key, value) }, "k");
}
const names = (items) => templatesOf(items, "map").map((t) => t.name);

test("dos aparatos: lo que se guarda, cambia y borra en uno llega al otro", async () => {
  const github = fakeGitHub();
  const web = device();
  const phone = device();
  await syncTemplates(github, web);
  assert.equal(github.file, null);
  web.edit((items) => saveTemplate(items, map(60), "Techos", "mini4pro", 100));
  phone.edit((items) => saveTemplate(items, map(80), "Fincas", "mini4pro", 100));
  await syncTemplates(github, web, 1000);
  await syncTemplates(github, phone, 1000);
  await syncTemplates(github, web, 1000);
  assert.deepEqual(names(web.read().items), ["Fincas", "Techos"]);
  assert.deepEqual(names(phone.read().items), ["Fincas", "Techos"]);
  assert.deepEqual([web.read().dirty, phone.read().dirty], [false, false]);

  // Los dos cambian cosas distintas sin conexión.
  const [roofs] = templatesOf(web.read().items, "map").filter((t) => t.name === "Techos");
  const [farms] = templatesOf(web.read().items, "map").filter((t) => t.name === "Fincas");
  web.edit((items) => setDefaultTemplate(renameTemplate(items, roofs.id, "Casas", 200), roofs.id, true, 201));
  phone.edit((items) => deleteTemplate(items, farms.id, 300));
  await syncTemplates(github, phone, 1000);
  await syncTemplates(github, web, 1000);
  await syncTemplates(github, phone, 1000);
  for (const items of [web.read().items, phone.read().items, github.items()]) {
    assert.deepEqual(names(items), ["Casas"]);
    assert.equal(defaultTemplate(items, "map").name, "Casas");
  }
  // Nada nuevo: solo se mira si cambió, sin subir.
  github.requests.length = 0;
  await syncTemplates(github, web, 1000);
  await syncTemplates(github, phone, 1000);
  assert.deepEqual(github.requests, ["leer", "leer"]);
});

test("si alguien subió entre medio, baja, junta y sube otra vez una sola vez", async () => {
  const github = fakeGitHub();
  const web = device();
  web.edit((items) => saveTemplate(items, map(60), "Techos", "mini4pro", 100));
  github.beforeSave = () => {
    github.beforeSave = null;
    github.put([item("Del teléfono", 50)]);
  };
  await syncTemplates(github, web, 1000);
  assert.deepEqual(names(github.items()), ["Del teléfono", "Techos"]);
  assert.deepEqual(names(web.read().items), ["Del teléfono", "Techos"]);
  assert.equal(web.read().dirty, false);
  assert.deepEqual(github.requests, ["leer", "subir", "leer", "subir"]);

  // Si vuelve a pasar, da el error y lo de aquí queda pendiente.
  web.edit((items) => saveTemplate(items, map(90), "Torres", "mini4pro", 200));
  let other = 0;
  github.beforeSave = () => github.put([...github.items(), item(`Otra ${++other}`, 60)]);
  await assert.rejects(syncTemplates(github, web, 1000), { status: 409 });
  assert.equal(web.read().dirty, true);
  github.beforeSave = null;
  await syncTemplates(github, web, 1000);
  assert.deepEqual(names(github.items()), ["Del teléfono", "Otra 1", "Otra 2", "Techos", "Torres"]);
});

test("un archivo dañado no borra lo de aquí y se arregla con ello", async () => {
  const web = device();
  const broken = fakeGitHub("{ esto no es json");
  await assert.rejects(syncTemplates(broken, web), /dañado/);
  assert.equal(broken.file.text, "{ esto no es json");
  web.edit((items) => saveTemplate(items, map(60), "Techos", "mini4pro", 100));
  await syncTemplates(broken, web, 1000);
  assert.deepEqual(names(web.read().items), ["Techos"]);
  assert.deepEqual(names(broken.items()), ["Techos"]);
});

test("un archivo de una versión más nueva no se toca", async () => {
  const text = JSON.stringify({ version: 2, items: [item("a", 1)] });
  const github = fakeGitHub(text);
  const web = device();
  web.edit((items) => saveTemplate(items, map(60), "Techos", "mini4pro", 100));
  await assert.rejects(syncTemplates(github, web), /versión más nueva/);
  assert.equal(github.file.text, text);
  assert.deepEqual(names(web.read().items), ["Techos"]);
});

test("si el archivo desaparece de GitHub, se vuelve a subir lo de aquí", async () => {
  const github = fakeGitHub(libraryText([item("a", 1)]));
  const web = device();
  await syncTemplates(github, web, 1000);
  github.file = null;
  await syncTemplates(github, web, 1000);
  assert.deepEqual(names(github.items()), ["a"]);
});

test("lo que cambia aquí mientras sube queda pendiente, no se pierde", async () => {
  const github = fakeGitHub();
  const web = device();
  web.edit((items) => saveTemplate(items, map(60), "Techos", "mini4pro", 100));
  github.beforeSave = () => {
    github.beforeSave = null;
    web.edit((items) => saveTemplate(items, map(90), "Torres", "mini4pro", 200));
  };
  await syncTemplates(github, web, 1000);
  assert.deepEqual(names(web.read().items), ["Techos", "Torres"]);
  assert.equal(web.read().dirty, true);
  await syncTemplates(github, web, 1000);
  assert.deepEqual(names(github.items()), ["Techos", "Torres"]);
  assert.equal(web.read().dirty, false);
});

test("sin conexión lo de aquí queda guardado y pendiente", async () => {
  const github = fakeGitHub();
  const web = device();
  web.edit((items) => saveTemplate(items, map(60), "Techos", "mini4pro", 100));
  github.readTemplates = async () => {
    throw Object.assign(new Error("Sin conexión con GitHub."), { offline: true });
  };
  await assert.rejects(syncTemplates(github, web), { offline: true });
  assert.deepEqual([names(web.read().items), web.read().dirty], [["Techos"], true]);
});

test("un almacenamiento dañado o de otra pestaña no rompe la página", () => {
  const values = new Map([["k", "{mal"]]);
  const store = templateStore({ get: (key) => values.get(key) ?? null, set: (key, value) => values.set(key, value) }, "k");
  assert.deepEqual(store.read(), { items: [], sha: null, dirty: false });
  // Sin almacenamiento (ventana privada) se recuerda mientras la página está abierta.
  const memory = templateStore({ get: () => null, set: () => {} }, "k");
  memory.edit((items) => saveTemplate(items, map(60), "Techos", "mini4pro", 100));
  assert.deepEqual(names(memory.read().items), ["Techos"]);
});

test("GitHubSync lee y guarda el archivo aparte de las misiones", async () => {
  const calls = [];
  const files = {};
  const original = globalThis.fetch;
  const reply = (status, body) => ({ ok: status < 300, status, json: async () => body });
  globalThis.fetch = async (url, options = {}) => {
    const path = decodeURIComponent(url.replace("https://api.github.com/repos/prueba/repo", ""));
    calls.push(`${options.method ?? "GET"} ${path}`);
    if (options.method === "PUT") {
      const body = JSON.parse(options.body);
      assert.equal(body.branch, "misiones");
      if ((files.sha ?? undefined) !== body.sha) return reply(files.sha ? 409 : 422, { message: "sha" });
      Object.assign(files, { sha: `s${calls.length}`, content: body.content });
      return reply(200, { content: { sha: files.sha } });
    }
    if (path.startsWith("/contents/library")) return files.sha ? reply(200, [{ type: "file", name: "plantillas.json", sha: files.sha }, { type: "dir", name: "otra" }]) : reply(404, null);
    return reply(200, { content: files.content.replace(/(.{20})/g, "$1\n") });
  };
  try {
    const github = new GitHubSync("token de prueba", "prueba/repo");
    const web = device();
    const phone = device();
    web.edit((items) => saveTemplate(items, map(60), "Áreas de «prueba»", "mini4pro", 100));
    await syncTemplates(github, web, 1000);
    await syncTemplates(github, phone, 1000);
    assert.deepEqual(names(phone.read().items), ["Áreas de «prueba»"]);
    await syncTemplates(github, phone, 1000);
    assert.deepEqual(calls.map((c) => c.split("?")[0]), ["GET /contents/library", "PUT /contents/library/plantillas.json", "GET /contents/library", `GET /git/blobs/${files.sha}`, "GET /contents/library"]);
  } finally {
    globalThis.fetch = original;
  }
});
