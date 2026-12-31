// Pruebas del conector por internet (mcp/remote.mjs): que Claude pueda entrar como pide OAuth, que nadie
// más pueda, y que por HTTP funcione igual que en la PC. Correr con: node --test mini4pro/test/remoto.test.mjs
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { newMapComponent, newPlan, serializePlan } from "../planner.js";
import { createRemote } from "../mcp/remote.mjs";

const ORIGIN = "https://mini4pro.prueba.workers.dev";
const CLAUDE = "https://claude.ai/api/mcp/auth_callback";
const OWNER = "github_pat_de_quien_tiene_las_misiones";
const STRANGER = "github_pat_de_otra_persona_cualquiera";
const VERIFIER = "un-secreto-de-prueba-bastante-largo-para-pkce-0123456789";
const CHALLENGE = createHash("sha256").update(VERIFIER).digest("base64url");
const DAY = 24 * 60 * 60 * 1000;

// ---------- Un GitHub de mentira ----------

const github = { files: new Map(), tokens: new Set(), requests: [], publicRepo: false, down: false };
const realFetch = globalThis.fetch;

function resetGitHub(missions = [newPlan("Finca", [newMapComponent([18.2, -66.05])])]) {
  Object.assign(github, { files: new Map(missions.map((m) => [m.id, serializePlan(m)])), tokens: new Set([OWNER]), requests: [], publicRepo: false, down: false });
}

const shaOf = (text) => createHash("sha1").update(text).digest("hex");
const reply = (value, status = 200) => new Response(JSON.stringify(value), { status });

async function fakeGitHub(input, init = {}) {
  const url = new URL(input);
  assert.equal(url.origin, "https://api.github.com");
  const headers = new Headers(init.headers);
  github.requests.push({ method: init.method ?? "GET", path: url.pathname, agent: headers.get("User-Agent") });
  if (github.down) throw new TypeError("sin red");
  const owner = github.tokens.has(headers.get("Authorization").replace("Bearer ", ""));
  if (!owner && !github.publicRepo) return reply({ message: "Not Found" }, 404);
  const path = url.pathname.replace("/repos/DaniiPR/mini4pro-app", "");
  if (path === "") return reply({ private: !github.publicRepo, permissions: { pull: true, push: owner } });
  if (path === "/branches/misiones") return reply({ name: "misiones" });
  if (path === "/contents/missions") return reply([...github.files].map(([id, text]) => ({ type: "file", name: `${id}.json`, sha: shaOf(text) })));
  if (path.startsWith("/git/blobs/")) {
    const text = [...github.files.values()].find((t) => shaOf(t) === path.split("/").pop());
    return reply({ content: Buffer.from(text).toString("base64") });
  }
  const id = path.match(/^\/contents\/missions\/(.+)\.json$/)[1];
  if (init.method === "PUT") {
    if (!owner) return reply({ message: "Forbidden" }, 403);
    github.files.set(id, Buffer.from(JSON.parse(init.body).content, "base64").toString());
    return reply({ content: { sha: shaOf(github.files.get(id)) } });
  }
  const text = github.files.get(id);
  return text ? reply({ sha: shaOf(text), content: Buffer.from(text).toString("base64") }) : reply({ message: "Not Found" }, 404);
}

before(() => {
  globalThis.fetch = fakeGitHub;
});
after(() => {
  globalThis.fetch = realFetch;
});

// ---------- El servidor y un Claude de mentira ----------

function memoryStorage() {
  const map = new Map();
  return {
    map,
    get: async (key) => structuredClone(map.get(key)),
    put: async (key, value) => void map.set(key, structuredClone(value)),
    delete: async (key) => map.delete(key),
    list: async ({ prefix }) => new Map([...map].filter(([key]) => key.startsWith(prefix))),
  };
}

function start({ origin = ORIGIN, storage = memoryStorage() } = {}) {
  const clock = { time: Date.UTC(2027, 0, 1) };
  const logs = [];
  const handle = createRemote({ storage, now: () => clock.time, log: (line) => logs.push(line) });
  const send = (path, init) => handle(new Request(origin + path, init));
  const post = (path, form) => send(path, { method: "POST", body: new URLSearchParams(form) });
  const question = (changes = {}) => {
    const all = {
      response_type: "code",
      client_id: "mini4pro",
      redirect_uri: CLAUDE,
      code_challenge: CHALLENGE,
      code_challenge_method: "S256",
      state: "estado de Claude",
      resource: `${origin}/mcp`,
      ...changes,
    };
    return Object.fromEntries(Object.entries(all).filter(([, value]) => value !== undefined));
  };
  /** Pega el token en la página y pulsa Conectar. */
  const approve = (changes = {}, asked = {}) => post("/authorize", { ...question(asked), github_token: OWNER, cambios: "si", accion: "conectar", ...changes });
  const codeOf = (response) => new URL(response.headers.get("Location")).searchParams.get("code");
  const exchange = (code, changes = {}) => post("/token", { grant_type: "authorization_code", code, redirect_uri: CLAUDE, client_id: "mini4pro", code_verifier: VERIFIER, resource: `${origin}/mcp`, ...changes });
  const refresh = (token) => post("/token", { grant_type: "refresh_token", refresh_token: token, client_id: "mini4pro", resource: `${origin}/mcp` });
  const connect = async (changes) => (await exchange(codeOf(await approve(changes)))).json();
  const mcp = (token, message, headers = {}) =>
    send("/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
      body: typeof message === "string" ? message : JSON.stringify({ jsonrpc: "2.0", id: 1, ...message }),
    });
  const tool = async (token, name, args = {}) => {
    const { result } = await (await mcp(token, { method: "tools/call", params: { name, arguments: args } })).json();
    if (result.isError) throw new Error(result.content[0].text);
    return JSON.parse(result.content[0].text);
  };
  return { storage, clock, logs, send, post, question, approve, codeOf, exchange, refresh, connect, mcp, tool };
}

const PING = { method: "ping" };

// ---------- Entrar ----------

test("sin llave: 401 que dice dónde se entra, y los datos que Claude necesita para hacerlo", async () => {
  resetGitHub();
  const { send, mcp } = start();
  const denied = await mcp(null, PING);
  assert.equal(denied.status, 401);
  const pointer = denied.headers.get("WWW-Authenticate").match(/resource_metadata="([^"]+)"/)[1];
  const resource = await (await send(pointer.slice(ORIGIN.length))).json();
  assert.equal(resource.resource, `${ORIGIN}/mcp`);
  assert.deepEqual(resource.authorization_servers, [ORIGIN]);
  const server = await (await send("/.well-known/oauth-authorization-server")).json();
  assert.equal(server.issuer, ORIGIN);
  assert.deepEqual(server.code_challenge_methods_supported, ["S256"]);
  // Las dos cosas que Claude exige para presentarse con su propia ficha.
  assert.equal(server.client_id_metadata_document_supported, true);
  assert.ok(server.token_endpoint_auth_methods_supported.includes("none"));
  for (const url of [server.authorization_endpoint, server.token_endpoint, server.registration_endpoint]) assert.ok(url.startsWith(`${ORIGIN}/`));
  assert.equal(github.requests.length, 0);
});

test("conectar: la página, el permiso, las llaves, y crear una misión que queda en GitHub", async () => {
  resetGitHub();
  const { send, question, approve, codeOf, exchange, mcp, tool } = start();
  const page = await send(`/authorize?${new URLSearchParams(question())}`);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /claude\.ai/);
  assert.match(html, /name="state" value="estado de Claude"/);
  // Enter en el token pulsa el primer botón del HTML.
  assert.match(html.match(/<button[^>]*>/)[0], /value="conectar"/);
  assert.match(page.headers.get("Content-Security-Policy"), /default-src 'none'.*form-action 'self' https:\/\/claude\.ai; frame-ancestors 'none'/);

  const approved = await approve();
  assert.equal(approved.status, 302);
  const back = new URL(approved.headers.get("Location"));
  assert.equal(back.origin + back.pathname, CLAUDE);
  assert.equal(back.searchParams.get("state"), "estado de Claude");
  assert.equal(back.searchParams.get("iss"), ORIGIN);

  const answer = await exchange(codeOf(approved));
  assert.equal(answer.status, 200);
  assert.equal(answer.headers.get("Cache-Control"), "no-store");
  const { access_token: access, token_type: type, expires_in: life } = await answer.json();
  assert.equal(type, "Bearer");
  assert.equal(life, 3600);

  const hello = await (await mcp(access, { method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "claude-ai", version: "1" } } })).json();
  assert.equal(hello.result.serverInfo.name, "mini4pro");
  assert.equal((await tool(access, "listar_misiones")).total, 1);
  const created = await tool(access, "crear_mision", { nombre: "Desde el teléfono", componentes: [{ type: "map", rectangle: { center: [18.2, -66.05], width: 100, length: 80 } }] });
  assert.ok(github.files.has(created.mision_id));
  // GitHub rechaza los pedidos sin User-Agent, y en Cloudflare nadie lo pone.
  assert.ok(github.requests.every((r) => r.agent));
});

test("Claude se presenta con su ficha publicada, y Claude Code vuelve a su puerto de la PC", async () => {
  resetGitHub();
  const { send, question, approve } = start();
  assert.equal((await approve({}, { client_id: "https://claude.ai/oauth/mcp-oauth-client-metadata" })).status, 302);
  const local = { client_id: "https://claude.ai/oauth/claude-code-client-metadata", redirect_uri: "http://localhost:3118/callback" };
  const page = await (await send(`/authorize?${new URLSearchParams(question(local))}`)).text();
  assert.match(page, /un programa de esta computadora/);
  assert.match(page, /localhost:3118/);
  assert.ok((await approve({}, local)).headers.get("Location").startsWith("http://localhost:3118/callback?code="));
});

test("cancelar vuelve a Claude sin permiso", async () => {
  resetGitHub();
  const { approve } = start();
  const back = new URL((await approve({ accion: "cancelar" })).headers.get("Location"));
  assert.equal(back.searchParams.get("error"), "access_denied");
  assert.equal(back.searchParams.get("code"), null);
  assert.equal(github.requests.length, 0);
});

test("registrarse: solo para volver a Claude", async () => {
  const { send } = start();
  const register = (uris) => send("/register", { method: "POST", body: JSON.stringify({ client_name: "Claude", redirect_uris: uris }) });
  const good = await register([CLAUDE]);
  assert.equal(good.status, 201);
  const client = await good.json();
  assert.equal(client.token_endpoint_auth_method, "none");
  assert.equal(client.client_secret, undefined);
  for (const uris of [["https://otro.example/callback"], [CLAUDE, "https://otro.example/callback"], [], undefined]) assert.equal((await register(uris)).status, 400);
  assert.equal((await send("/register", { method: "POST", body: "no es JSON" })).status, 400);
});

// ---------- Que no entre nadie más ----------

test("un token de otra persona no entra, ni si el repositorio fuera público", async () => {
  resetGitHub();
  const { approve, storage } = start();
  const refused = async (token, message) => {
    const response = await approve({ github_token: token });
    assert.equal(response.status, 400);
    assert.equal(response.headers.get("Location"), null);
    const html = await response.text();
    assert.match(html, message);
    assert.ok(!token || !html.includes(token), "la página no repite lo que se pegó");
  };
  await refused(STRANGER, /No se encontró el repositorio/);
  github.publicRepo = true;
  await refused(STRANGER, /no es de alguien que pueda cambiar/);
  const before = github.requests.length;
  await refused("", /no parece un token/);
  await refused("<script>alert(1)</script>-----", /no parece un token/);
  assert.equal(github.requests.length, before, "lo que no parece un token no llega a GitHub");
  assert.equal([...storage.map.keys()].filter((key) => key.startsWith("session:")).length, 0);
});

test("no se devuelve a nadie a un sitio que no sea Claude, ni con el token bueno", async () => {
  resetGitHub();
  const { send, question, approve } = start();
  const elsewhere = [
    undefined,
    "https://otro.example/callback",
    "https://claude.ai.otro.example/api/mcp/auth_callback",
    "https://claude.ai/api/mcp/auth_callback/../../../otra",
    "https://claude.ai/api/mcp/auth_callback?a=https://otro.example",
    "https://claude.ai@otro.example/api/mcp/auth_callback",
    "http://claude.ai/api/mcp/auth_callback",
    "http://localhost.otro.example/callback",
    "http://otro@localhost:3118/callback",
    "https://localhost/callback",
    "javascript:alert(1)",
  ];
  for (const redirect_uri of elsewhere) {
    for (const response of [await send(`/authorize?${new URLSearchParams(question({ redirect_uri }))}`), await approve({}, { redirect_uri })]) {
      assert.equal(response.status, 400, redirect_uri);
      assert.equal(response.headers.get("Location"), null);
      assert.ok(!(await response.text()).includes("<form"));
    }
  }
  for (const client_id of [undefined, "otro", "https://otro.example/ficha", "https://claude.ai.otro.example/ficha"]) assert.equal((await approve({}, { client_id })).status, 400);
  assert.equal(github.requests.length, 0);
});

test("sin PKCE, o para otro servidor, no hay permiso", async () => {
  resetGitHub();
  const { approve } = start();
  const errorOf = async (asked) => new URL((await approve({}, asked)).headers.get("Location")).searchParams.get("error");
  assert.equal(await errorOf({ code_challenge: undefined }), "invalid_request");
  assert.equal(await errorOf({ code_challenge_method: "plain" }), "invalid_request");
  assert.equal(await errorOf({ response_type: "token" }), "unsupported_response_type");
  assert.equal(await errorOf({ resource: "https://otro.example/mcp" }), "invalid_target");
});

test("el permiso sirve una sola vez, un minuto, y solo a quien lo pidió", async () => {
  resetGitHub();
  const { approve, codeOf, exchange, clock } = start();
  const fresh = async () => codeOf(await approve());
  const refused = async (response) => assert.deepEqual([response.status, (await response.json()).error], [400, "invalid_grant"]);

  const code = await fresh();
  assert.equal((await exchange(code)).status, 200);
  await refused(await exchange(code));
  const guessed = await fresh();
  await refused(await exchange(guessed, { code_verifier: "otro-secreto-que-no-es-el-de-quien-lo-pidio-0123456789" }));
  await refused(await exchange(guessed)); // Fallar también lo gasta.
  await refused(await exchange(await fresh(), { redirect_uri: "http://localhost:3118/callback" }));
  await refused(await exchange(await fresh(), { client_id: "https://claude.ai/oauth/claude-code-client-metadata" }));
  const late = await fresh();
  clock.time += 61_000;
  await refused(await exchange(late));
  await refused(await exchange("inventado"));
});

test("llaves falsas, cambiadas, de otra clase, de otro servidor o vencidas: 401", async () => {
  resetGitHub();
  const server = start();
  const { connect, mcp, clock } = server;
  const { access_token: access, refresh_token: refresh } = await connect();
  assert.equal((await mcp(access, PING)).status, 200);
  const flipped = access.slice(0, -5) + (access.at(-5) === "A" ? "B" : "A") + access.slice(-4);
  const otherKey = (await start().connect()).access_token;
  // La misma clave pero otra dirección: una llave no pasa de un servidor a otro.
  const otherAddress = (await start({ origin: "https://otra.prueba.workers.dev", storage: server.storage }).connect()).access_token;
  for (const token of ["inventada", "a.b", OWNER, flipped, refresh, otherKey, otherAddress]) {
    const response = await mcp(token, { method: "tools/list" });
    assert.equal(response.status, 401, token);
    assert.match(response.headers.get("WWW-Authenticate"), /error="invalid_token"/);
  }
  clock.time += 3_601_000;
  assert.equal((await mcp(access, PING)).status, 401);
});

test("el token de GitHub no queda en el servidor, ni a la vista en las llaves, ni en el registro", async () => {
  resetGitHub();
  const { connect, approve, storage, logs, tool } = start();
  const keys = await connect();
  await tool(keys.access_token, "listar_misiones");
  const stored = JSON.stringify([...storage.map], (_, value) => (value instanceof Uint8Array ? Buffer.from(value).toString("latin1") : value));
  for (const text of [stored, JSON.stringify(keys), (await approve()).headers.get("Location"), logs.join()]) {
    assert.ok(!text.includes(OWNER));
    assert.ok(!text.includes(Buffer.from(OWNER).toString("base64url").slice(4, 30)));
  }
});

// ---------- Renovar ----------

test("renovar cambia la llave; repetir la anterior vale, y una más vieja cierra la conexión", async () => {
  resetGitHub();
  const { connect, refresh, mcp, clock } = start();
  const first = await connect();
  clock.time += 3_500_000;
  const second = await (await refresh(first.refresh_token)).json();
  assert.notEqual(second.refresh_token, first.refresh_token);
  assert.equal((await mcp(second.access_token, PING)).status, 200);
  // La respuesta no llegó, o salieron dos pedidos a la vez: las dos copias siguen sirviendo.
  const again = await (await refresh(first.refresh_token)).json();
  const third = await (await refresh(second.refresh_token)).json();
  assert.equal((await refresh(again.refresh_token)).status, 200);
  assert.equal((await mcp(third.access_token, PING)).status, 200);
  // La primera ya pasó de turno: alguien la copió.
  const stolen = await refresh(first.refresh_token);
  assert.deepEqual([stolen.status, (await stolen.json()).error], [400, "invalid_grant"]);
  assert.equal((await mcp(third.access_token, PING)).status, 401);
  assert.equal((await refresh(third.refresh_token)).status, 400);
});

test("borrar el token en GitHub corta la conexión; que GitHub no conteste, no", async () => {
  resetGitHub();
  const { connect, refresh, mcp } = start();
  let keys = await connect();
  github.down = true;
  const renewed = await refresh(keys.refresh_token);
  assert.equal(renewed.status, 200);
  keys = await renewed.json();
  github.down = false;
  github.tokens.clear();
  assert.equal((await (await refresh(keys.refresh_token)).json()).error, "invalid_grant");
  assert.equal((await mcp(keys.access_token, PING)).status, 401);
});

test("una conexión sin usar vence a los 90 días y se borra al conectar otra vez", async () => {
  resetGitHub();
  const { connect, refresh, clock, storage } = start();
  const keys = await connect();
  clock.time += 91 * DAY;
  assert.equal((await refresh(keys.refresh_token)).status, 400);
  await connect();
  assert.equal([...storage.map.keys()].filter((key) => key.startsWith("session:")).length, 1);
});

// ---------- Usarlo ----------

test("con «Permitir cambios» apagado solo se puede ver, también después de renovar", async () => {
  resetGitHub();
  const { connect, refresh, mcp, tool } = start();
  let keys = await connect({ cambios: "" });
  keys = await (await refresh(keys.refresh_token)).json();
  const { result } = await (await mcp(keys.access_token, { method: "tools/list" })).json();
  const names = result.tools.map((t) => t.name);
  assert.ok(names.includes("listar_misiones"));
  assert.ok(!names.includes("crear_mision"));
  await assert.doesNotReject(tool(keys.access_token, "listar_misiones"));
  const { error } = await (await mcp(keys.access_token, { method: "tools/call", params: { name: "crear_mision", arguments: { nombre: "x", componentes: [] } } })).json();
  assert.ok(error);
  assert.ok(github.requests.every((r) => r.method === "GET"));
});

test("los detalles de HTTP: avisos, métodos, mensajes malos y versiones nuevas del protocolo", async () => {
  resetGitHub();
  const { connect, mcp, send, logs } = start();
  const { access_token: access } = await connect();
  const note = await mcp(access, JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }));
  assert.deepEqual([note.status, await note.text()], [202, ""]);
  const authorized = { Authorization: `Bearer ${access}` };
  for (const method of ["GET", "DELETE"]) assert.equal((await send("/mcp", { method, headers: authorized })).status, 405);
  assert.equal((await send("/mcp")).status, 401);
  assert.equal((await mcp(access, "{no es json")).status, 400);
  assert.equal((await mcp(access, " ".repeat(2_000_001))).status, 413);
  assert.equal((await mcp(access, PING, { "MCP-Protocol-Version": "2025-06-18" })).status, 200);
  const newer = await mcp(access, PING, { "MCP-Protocol-Version": "2026-07-28" });
  assert.equal(newer.status, 400);
  // Con uno de los códigos nuevos, un cliente nuevo creería que el servidor habla su versión.
  assert.ok(![-32020, -32021, -32022].includes((await newer.json()).error.code));
  assert.equal((await send("/otra")).status, 404);
  assert.equal((await send("/token")).status, 405);
  assert.equal((await send("/token", { method: "POST", body: "grant_type=client_credentials" })).status, 400);
  const plain = await createRemote({ storage: memoryStorage() })(new Request(`${ORIGIN.replace("https", "http")}/mcp`, { method: "POST", headers: authorized, body: "{}" }));
  assert.equal(plain.status, 403);
  assert.deepEqual(logs, []);
});

test("con muchas misiones las trae por tandas, sin pasar del tope de pedidos de Cloudflare", async () => {
  resetGitHub(Array.from({ length: 95 }, (_, i) => newPlan(`Misión ${i}`, [])));
  const { connect, tool } = start();
  const { access_token: access } = await connect();
  const totals = [];
  for (let turn = 0; turn < 3; turn++) {
    github.requests = [];
    const { total, faltan } = await tool(access, "listar_misiones");
    assert.ok(github.requests.length < 50);
    totals.push([total, Boolean(faltan)]);
  }
  assert.deepEqual(totals, [[40, true], [80, true], [95, false]]);
});

test("la portada da la dirección que hay que pegar en Claude", async () => {
  const { send } = start();
  const page = await send("/");
  assert.equal(page.status, 200);
  assert.ok((await page.text()).includes(`<code>${ORIGIN}/mcp</code>`));
});

test("wrangler.jsonc apunta a worker.mjs, que exporta el Durable Object", () => {
  const root = new URL("../../", import.meta.url);
  const config = JSON.parse(readFileSync(new URL("wrangler.jsonc", root), "utf8").replace(/^\s*\/\/.*$/gm, ""));
  const worker = readFileSync(new URL(config.main, root), "utf8");
  for (const { class_name: name } of config.durable_objects.bindings) {
    assert.match(worker, new RegExp(`export class ${name} extends DurableObject`));
    assert.equal(config.exports[name].storage, "sqlite");
  }
});
