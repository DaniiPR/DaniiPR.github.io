// El planificador guardado en el navegador (service-worker.js y keep.js), con una red y un caché de mentira.
// Correr con: node --test mini4pro/test/guardar.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const read = (name) => readFileSync(new URL(`../${name}`, import.meta.url), "utf8");
const BASE = "https://planificador.test/mini4pro/";

/** El service worker corriendo con `net(url)` como red; lanza un error para decir que no hay internet. */
function worker(net) {
  const boxes = new Map();
  const listeners = {};
  const box = (name) => {
    if (!boxes.has(name)) boxes.set(name, new Map());
    const items = boxes.get(name);
    return {
      match: async (key) => items.get(String(key.url ?? key))?.clone(),
      put: async (key, response) => void items.set(String(key.url ?? key), response),
      delete: async (key) => items.delete(String(key.url ?? key)),
      keys: async () => [...items.keys()].map((url) => ({ url })),
    };
  };
  const asked = [];
  const context = vm.createContext({
    self: { location: { href: `${BASE}service-worker.js` }, addEventListener: (type, f) => (listeners[type] = f), skipWaiting() {}, clients: { claim: async () => {} } },
    caches: { open: async (name) => box(name), keys: async () => [...boxes.keys()], delete: async (name) => boxes.delete(name) },
    fetch: async (request) => {
      const url = String(request.url ?? request);
      asked.push(url);
      return net(url);
    },
    URL, Promise, Map, Set, setTimeout,
  });
  vm.runInContext(read("service-worker.js"), context);
  /** Dispara un evento y espera lo que dejó pendiente; devuelve la respuesta, o undefined si lo dejó pasar. */
  async function fire(type, event) {
    const pending = [];
    let answer;
    listeners[type]({ ...event, waitUntil: (p) => pending.push(p), respondWith: (p) => (answer = p) });
    const response = await answer;
    await Promise.all(pending);
    return response;
  }
  const get = (url, mode = "cors", method = "GET") => fire("fetch", { request: { url: new URL(url, BASE).href, mode, method } });
  return { fire, get, boxes, asked, open: () => get(BASE, "navigate"), keep: (urls) => fire("message", { data: { type: "keep", urls: urls.map((u) => new URL(u, BASE).href) } }) };
}
const text = async (response) => (await response).text();

test("guardar: con la página ya usada, abre sin internet con sus archivos", async () => {
  let online = true;
  const w = worker((url) => {
    if (!online) throw new TypeError("sin internet");
    return new Response(`contenido de ${url}`);
  });
  await w.keep(["app.js?v=1", "styles.css?v=1", "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js", "https://fonts.googleapis.com/css2?family=Inter"]);
  online = false;
  assert.equal(await text(w.open()), `contenido de ${BASE}`);
  assert.equal(await text(w.get("app.js?v=1")), `contenido de ${BASE}app.js?v=1`);
  assert.match(await text(w.get("https://unpkg.com/leaflet@1.9.4/dist/leaflet.js")), /leaflet/);
  assert.match(await text(w.get(`${BASE}#m/abc`, "navigate")), /contenido/);
});

test("guardar: un cambio publicado se ve al abrir, y se borra la versión vieja", async () => {
  let build = 1;
  const w = worker((url) => new Response(`${url} ${build}`));
  await w.keep(["app.js?v=1", "planner.js?v=1"]);
  build = 2;
  assert.equal(await text(w.open()), `${BASE} 2`);
  // La versión nueva no está guardada: va a la red.
  assert.equal(await text(w.get("app.js?v=2")), `${BASE}app.js?v=2 2`);
  await w.keep(["app.js?v=2", "planner.js?v=1"]);
  const kept = [...w.boxes.get("mini4pro-1").keys()].sort();
  assert.deepEqual(kept, [BASE, `${BASE}app.js?v=2`, `${BASE}planner.js?v=1`]);
  // Si alguien cambia un archivo sin cambiarle la versión, la próxima vez ya sale el nuevo.
  assert.equal(await text(w.get("planner.js?v=1")), `${BASE}planner.js?v=1 2`);
});

test("guardar: con la red lenta sale la página guardada", async () => {
  let slow = false;
  const w = worker(async () => {
    if (slow) await new Promise((resolve) => setTimeout(resolve, 1900));
    return new Response(slow ? "nueva" : "guardada");
  });
  await w.keep([]);
  slow = true;
  const start = Date.now();
  let answered;
  const pending = w.fire("fetch", { request: { url: BASE, mode: "navigate", method: "GET" } }).then(async (r) => (answered = await r.text()));
  await pending;
  assert.equal(answered, "guardada");
  assert.ok(Date.now() - start < 4000);
  // Mientras tanto llegó la nueva: cuando ya tiene sus archivos, la próxima vez sale esa aunque la red siga lenta.
  await w.keep([]);
  assert.equal(await text(w.open()), "nueva");
});

test("guardar: una versión nueva se queda solo cuando están todos sus archivos", async () => {
  let build = 1;
  let mode = "normal";
  const w = worker(async (url) => {
    if (mode === "sin internet" || (mode === "se corta" && url.includes("planner"))) throw new TypeError("sin internet");
    if (mode === "lenta" && url === BASE) await new Promise((resolve) => setTimeout(resolve, 1700));
    if (url === BASE) return new Response(`<script type="module" src="app.js?v=${build}"></script>`);
    return new Response(url.includes("app.js") ? `import { x } from "./planner.js?v=${build}"; // ${build}` : `planner ${build}`);
  });
  const kept = () => [...w.boxes.get("mini4pro-1").keys()].filter((url) => !url.includes("nueva")).sort();
  await w.keep(["app.js?v=1", "planner.js?v=1"]);
  assert.deepEqual(kept(), [BASE, `${BASE}app.js?v=1`, `${BASE}planner.js?v=1`]);
  // Se publica otra, llega tarde y la red se corta a la mitad.
  build = 2;
  mode = "lenta";
  assert.match(await text(w.open()), /v=1/);
  mode = "se corta";
  await w.keep(["app.js?v=1", "planner.js?v=1"]);
  mode = "sin internet";
  assert.match(await text(w.open()), /v=1/);
  assert.equal(await text(w.get("planner.js?v=1")), "planner 1");
  // Con red, la pestaña de antes basta para dejar lista la nueva, también lo que importa cada archivo.
  mode = "normal";
  await w.keep(["app.js?v=1", "planner.js?v=1"]);
  assert.deepEqual(kept(), [BASE, `${BASE}app.js?v=2`, `${BASE}planner.js?v=2`]);
  mode = "sin internet";
  assert.match(await text(w.open()), /v=2/);
  assert.equal(await text(w.get("planner.js?v=2")), "planner 2");
});

test("guardar: lo demás pasa de largo y un error no se guarda", async () => {
  const w = worker((url) => new Response("no está", { status: url.includes("falta") ? 404 : 200 }));
  for (const [url, mode, method] of [
    ["modelo.html", "navigate"], ["gcp.html", "navigate"], ["foto.jpg"], ["planner.js"], ["app.js?v=1", "cors", "POST"],
    ["https://api.github.com/repos/x/y"], ["https://ecn.t0.tiles.virtualearth.net/tiles/a1.jpeg"], ["https://unpkg.com/leaflet/dist/leaflet.js"], ["../app.js?v=1"],
  ]) {
    assert.equal(await w.get(url, mode, method), undefined, url);
  }
  assert.equal(w.asked.length, 0);
  await w.keep(["foto.jpg", "app.js?v=1"]);
  await w.keep(["falta.js?v=1", "foto.jpg", "app.js?v=1"]);
  assert.deepEqual([...w.boxes.get("mini4pro-1").keys()].sort(), [BASE, `${BASE}app.js?v=1`]);
});

test("guardar: al cambiar el service worker se borran sus cachés viejos y no los de otra página", async () => {
  const w = worker(() => new Response(""));
  for (const name of ["mini4pro-0", "mini4pro-1", "rail-estimator-v14"]) w.boxes.set(name, new Map());
  await w.fire("activate", {});
  assert.deepEqual([...w.boxes.keys()], ["mini4pro-1", "rail-estimator-v14"]);
});

test("guardar: lo que se carga al usarlo lleva la misma versión en todos lados", () => {
  const keep = read("keep.js");
  const uses = `${read("app.js")}${read("report-app.js")}${read("roof-ui.js")}`;
  const files = [...keep.matchAll(/"(?:\.\/)?([\w-]+\.(?:js|css)\?v=\w+)"/g)].map((m) => m[1]);
  assert.ok(files.length >= 3);
  for (const file of files) assert.ok(uses.includes(`${file}"`), file);
  // Y no falta ninguno de los que app.js y roof-ui.js cargan después.
  for (const [, file] of `${read("app.js")}${read("roof-ui.js")}`.matchAll(/\bimport\("\.\/([^"]+)"\)/g)) assert.ok(files.includes(file), file);
});
