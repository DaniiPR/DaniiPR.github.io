// Pruebas de cómo se juntan las misiones del navegador con las de GitHub.
// Correr con: node --test mini4pro/test/sync.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { GitHubSync, adoptState, readState, restored, syncAll } from "../sync.js";
import { editedAt, moveToFolder, stampAfter } from "../folders.js";
import { newMapComponent, newPlan } from "../planner.js";

/** Un GitHub de mentira que guarda los archivos en memoria. */
function fakeGitHub(files = {}) {
  let counter = 0;
  return {
    files,
    // Como GitHubSync.list: el id del nombre del archivo, sin bajar los que ya se tienen con ese sha
    // y null si el archivo está dañado.
    async list(known = {}) {
      return Object.entries(files).map(([id, { sha, mission }]) => ({
        id,
        sha,
        mission: known[id] === sha ? undefined : mission === null ? null : structuredClone(mission),
      }));
    },
    async save(mission, sha) {
      if (files[mission.id] && files[mission.id].sha !== sha) throw new Error("sha viejo");
      const newSha = `sha${++counter}`;
      files[mission.id] = { sha: newSha, mission: structuredClone(mission) };
      return newSha;
    },
    async remove(id, sha) {
      assert.equal(files[id].sha, sha);
      delete files[id];
    },
  };
}

const mission = (id, updatedAt, name = id) => ({ version: 1, id, type: "map", name, updatedAt, boundary: [] });
const emptyState = () => ({ missions: {}, shas: {}, dirty: {}, deleted: {} });

test("sube una misión nueva y baja una del teléfono", async () => {
  const github = fakeGitHub({ b: { sha: "s1", mission: mission("b", 10) } });
  const state = emptyState();
  state.missions.a = mission("a", 5);
  state.dirty.a = true;
  await syncAll(github, state);
  assert.ok(github.files.a);
  assert.equal(state.missions.b.id, "b");
  assert.equal(state.shas.b, "s1");
  assert.deepEqual(state.dirty, {});
});

test("un cambio del teléfono reemplaza la copia sin cambios locales", async () => {
  const github = fakeGitHub({ a: { sha: "s2", mission: mission("a", 20, "nuevo") } });
  const state = emptyState();
  state.missions.a = mission("a", 10, "viejo");
  state.shas.a = "s1";
  await syncAll(github, state);
  assert.equal(state.missions.a.name, "nuevo");
  assert.equal(state.shas.a, "s2");
});

test("si los dos cambiaron, gana la edición más reciente", async () => {
  const github = fakeGitHub({ a: { sha: "s2", mission: mission("a", 20, "teléfono") } });
  const state = emptyState();
  state.missions.a = mission("a", 30, "web");
  state.shas.a = "s1";
  state.dirty.a = true;
  await syncAll(github, state);
  assert.equal(github.files.a.mission.name, "web");
  assert.equal(state.missions.a.name, "web");
});

test("borrar aquí la borra en GitHub; borrada allá desaparece aquí", async () => {
  const github = fakeGitHub({
    a: { sha: "s1", mission: mission("a", 10) },
  });
  const state = emptyState();
  state.deleted.a = "a";
  state.shas.a = "s1";
  state.missions.c = mission("c", 10);
  state.shas.c = "s9"; // estaba sincronizada, pero ya no está en GitHub
  await syncAll(github, state);
  assert.equal(github.files.a, undefined);
  assert.equal(state.missions.c, undefined);
  assert.deepEqual(state.deleted, {});
});

test("una edición hecha mientras sube queda pendiente", async () => {
  const github = fakeGitHub();
  const state = emptyState();
  state.missions.a = mission("a", 10);
  state.dirty.a = true;
  const save = github.save;
  github.save = async (m, sha) => {
    const result = await save(m, sha);
    state.missions.a = mission("a", 11, "editada durante la subida");
    return result;
  };
  await syncAll(github, state);
  assert.equal(state.dirty.a, true);
});

/** Como removeMission y restoreDeleted en app.js. */
function remove(state, id) {
  const plan = state.missions[id];
  if (state.shas[id]) state.deleted[id] = plan.name;
  delete state.missions[id];
  delete state.dirty[id];
  return plan;
}
function restore(state, plan) {
  delete state.deleted[plan.id];
  state.missions[plan.id] = restored(plan);
  state.dirty[plan.id] = true;
}

test("borrada mientras subía por primera vez: la próxima vuelta la borra también en GitHub", async () => {
  const github = fakeGitHub();
  const state = emptyState();
  state.missions = { a: mission("a", 10), b: mission("b", 10) };
  state.dirty = { a: true, b: true };
  const save = github.save;
  github.save = async (m, sha) => {
    const result = await save(m, sha);
    // Mientras sube la primera se borran las dos: la segunda ya no se sube.
    for (const id of ["a", "b"]) if (state.missions[id]) remove(state, id);
    return result;
  };
  await syncAll(github, state);
  assert.deepEqual(Object.keys(github.files), ["a"]);
  await syncAll(github, state);
  assert.deepEqual(github.files, {});
  assert.deepEqual(state, emptyState());
});

test("deshacer un borrado la devuelve en todos lados, con la fecha de su última edición", async () => {
  const github = fakeGitHub({ a: { sha: "s1", mission: mission("a", 10) } });
  const [pc, tab, phone] = [emptyState(), emptyState(), emptyState()];
  for (const device of [pc, tab, phone]) await syncAll(github, device);
  // Antes de sincronizar el borrado, y otra pestaña que ya lo vio.
  let plan = remove(pc, "a");
  adoptState(tab, pc);
  assert.equal(tab.missions.a, undefined);
  restore(pc, plan);
  await syncAll(github, pc);
  await syncAll(github, tab);
  await syncAll(github, phone);
  for (const device of [pc, tab, phone]) assert.equal(editedAt(device.missions.a), 10);
  // Con el borrado ya en GitHub y en el teléfono.
  plan = remove(pc, "a");
  await syncAll(github, pc);
  await syncAll(github, phone);
  assert.equal(phone.missions.a, undefined);
  restore(pc, plan);
  await syncAll(github, pc);
  await syncAll(github, phone);
  assert.equal(editedAt(phone.missions.a), 10);
  // Justo mientras se borra en GitHub.
  plan = remove(pc, "a");
  const { remove: drop } = github;
  github.remove = async (id, sha) => {
    await drop(id, sha);
    restore(pc, plan);
  };
  await syncAll(github, pc);
  github.remove = drop;
  await syncAll(github, pc);
  assert.ok(github.files.a && pc.missions.a);
  assert.deepEqual([pc.dirty, pc.deleted], [{}, {}]);
});

test("un archivo dañado en GitHub no borra la copia de aquí", async () => {
  const github = fakeGitHub({ a: { sha: "s2", mission: null } });
  const state = emptyState();
  state.missions.a = mission("a", 10, "buena");
  state.shas.a = "s1";
  await syncAll(github, state);
  assert.equal(state.missions.a.name, "buena");
  assert.equal(state.shas.a, "s1");
});

test("un archivo dañado que no está aquí no se baja ni se borra", async () => {
  const github = fakeGitHub({ a: { sha: "s1", mission: null } });
  const state = emptyState();
  await syncAll(github, state);
  assert.deepEqual(state.missions, {});
  assert.ok(github.files.a);
});

test("no vuelve a bajar las misiones que no cambiaron", async () => {
  const github = fakeGitHub({ a: { sha: "s1", mission: mission("a", 10, "nube") } });
  const state = emptyState();
  state.missions.a = mission("a", 10, "aquí");
  state.shas.a = "s1";
  await syncAll(github, state);
  assert.equal(state.missions.a.name, "aquí");
  assert.equal(state.shas.a, "s1");
});

test("borrada aquí y editada en otro aparato: vuelve con la edición", async () => {
  const github = fakeGitHub({ a: { sha: "s1", mission: mission("a", 10) } });
  const [pc, phone] = [emptyState(), emptyState()];
  await syncAll(github, pc);
  await syncAll(github, phone);
  phone.missions.a = mission("a", 20, "editada en el campo");
  phone.dirty.a = true;
  await syncAll(github, phone);
  // Como deleteCurrent en app.js: el sha se queda.
  pc.deleted.a = "a";
  delete pc.missions.a;
  await syncAll(github, pc);
  assert.equal(github.files.a.mission.name, "editada en el campo");
  assert.equal(pc.missions.a.name, "editada en el campo");
  assert.deepEqual(pc.deleted, {});
  // Al revés: la que se editó aquí y se borró allá se sube otra vez.
  phone.missions.a = mission("a", 30, "otra vez");
  phone.dirty.a = true;
  pc.deleted.a = "a";
  delete pc.missions.a;
  await syncAll(github, pc);
  assert.equal(github.files.a, undefined);
  await syncAll(github, phone);
  await syncAll(github, pc);
  assert.equal(pc.missions.a.name, "otra vez");
});

test("sin saber qué versión se bajó, lo de aquí no se pisa si es más nuevo", async () => {
  const github = fakeGitHub({ a: { sha: "s1", mission: mission("a", 10) }, b: { sha: "s2", mission: mission("b", 10, "nueva") } });
  const state = emptyState();
  state.missions = { a: mission("a", 20, "editada"), b: mission("b", 5) };
  await syncAll(github, state);
  assert.equal(github.files.a.mission.name, "editada");
  assert.equal(state.missions.b.name, "nueva");
});

test("si su archivo en GitHub está dañado, un cambio de aquí no lo pisa y se dice", async () => {
  const github = fakeGitHub({ a: { sha: "s2", mission: null }, b: { sha: "s3", mission: null } });
  const state = emptyState();
  Object.assign(state, { missions: { a: mission("a", 20, "Finca"), b: mission("b", 5) }, shas: { a: "s1", b: "s1" }, dirty: { a: true } });
  assert.deepEqual(await syncAll(github, state), { blocked: ["Finca"] });
  assert.equal(github.files.a.mission, null);
  assert.ok(state.dirty.a && state.missions.b);
});

/** Corre `work` con un GitHub que contesta con `reply(método, ruta)` → [código, respuesta]. */
async function withGitHub(reply, work) {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, options = {}) => {
    const path = url.replace("https://api.github.com/repos/prueba/repo", "");
    calls.push(`${options.method ?? "GET"} ${path}`);
    const [status, body] = reply(options.method ?? "GET", path);
    return { ok: status < 300, status, json: async () => body };
  };
  try {
    await work(new GitHubSync("token de prueba", "prueba/repo"));
  } finally {
    globalThis.fetch = original;
  }
  return calls;
}

test("si el token ya no ve el repositorio, no se borra nada de aquí", async () => {
  const synced = () => ({ ...emptyState(), missions: { a: mission("a", 10) }, shas: { a: "s1" } });
  const lost = synced();
  await withGitHub(() => [404, { message: "Not Found" }], (sync) => assert.rejects(syncAll(sync, lost), /No se encontró el repositorio/));
  assert.deepEqual(lost, synced());
  // La rama está, pero sin la carpeta: ahí sí se borraron todas (o es la primera vez).
  const empty = synced();
  await withGitHub((_, path) => (path.startsWith("/branches/") ? [200, {}] : [404, null]), (sync) => syncAll(sync, empty));
  assert.deepEqual(empty.missions, {});
  // Con mil archivos la lista llega cortada.
  const many = Array.from({ length: 1000 }, (_, i) => ({ type: "file", name: `m${i}.json`, sha: "s" }));
  const cut = synced();
  await withGitHub(() => [200, many], (sync) => assert.rejects(syncAll(sync, cut), /1000 misiones o más/));
  assert.deepEqual(cut, synced());
});

test("un archivo con espacios o símbolos en el nombre se guarda y se borra en su sitio", async () => {
  const calls = await withGitHub(
    () => [200, { content: { sha: "s2" } }],
    async (sync) => {
      await sync.save({ ...newPlan("Finca", [newMapComponent()]), id: "Finca #2 (ñ)" }, "s1");
      await sync.remove("Finca #2 (ñ)", "s2", "Finca");
    },
  );
  const path = "/contents/missions/Finca%20%232%20(%C3%B1).json";
  assert.deepEqual(calls, [`PUT ${path}`, `DELETE ${path}`]);
});

test("lo guardado en el navegador: una misión dañada no se lleva a las demás", () => {
  const text = JSON.stringify({ missions: { a: newPlan("Buena"), b: null }, shas: { a: "s1", b: "s2" }, dirty: { b: true }, deleted: { c: "C" } });
  const { state, damaged } = readState(text);
  assert.deepEqual(Object.keys(state.missions), ["a"]);
  // Su sha se olvida, para que baje otra vez de GitHub; el texto se aparta entero.
  assert.deepEqual([state.shas, state.dirty, state.deleted], [{ a: "s1" }, {}, { c: "C" }]);
  assert.equal(damaged, text);
  assert.deepEqual(readState(null), { state: emptyState(), damaged: null });
  assert.deepEqual(readState(text.slice(0, 50)), { state: emptyState(), damaged: text.slice(0, 50) });
  assert.equal(readState(JSON.stringify({ missions: { a: newPlan("Buena") } })).damaged, null);
});

test("dos pestañas: la última en guardar no borra las misiones de la otra", () => {
  const mine = { ...emptyState(), missions: { a: mission("a", 10), b: mission("b", 10), c: mission("c", 30, "aquí") }, shas: { a: "s1", c: "s3" }, dirty: { c: true } };
  const other = {
    ...emptyState(),
    missions: { c: mission("c", 20, "allá"), d: mission("d", 5), b: mission("b", 11, "allá") },
    shas: { b: "s2" },
    dirty: { d: true },
    deleted: { a: "a" },
  };
  adoptState(mine, other);
  assert.deepEqual(Object.fromEntries(Object.entries(mine.missions).map(([id, m]) => [id, m.name])), { b: "allá", c: "aquí", d: "d" });
  assert.deepEqual([mine.dirty, mine.deleted, mine.shas], [{ c: true, d: true }, { a: "a" }, { a: "s1", b: "s2", c: "s3" }]);
});

test("con el reloj atrasado, un cambio nunca queda más viejo que lo que cambia", () => {
  assert.equal(stampAfter(5000, 9000), 9000);
  assert.equal(stampAfter(5000, 1000), 5001);
  assert.equal(stampAfter(undefined, 1000), 1000);
});

/** Números al azar siempre iguales para la misma semilla. */
function random(seed) {
  return () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
}

test("tres aparatos con relojes distintos, sin red a ratos: ninguna misión se pierde y todos quedan iguales", async () => {
  for (let seed = 1; seed <= 60; seed++) {
    const next = random(seed);
    const github = fakeGitHub();
    const devices = [0, -600_000, 45_000].map((skew) => ({ skew, state: emptyState() }));
    let now = 1_000_000;
    let created = 0;
    // Las que nadie borró.
    const alive = new Set();
    for (let step = 0; step < 80; step++) {
      now += 1000 + Math.floor(next() * 60_000);
      const { skew, state } = devices[Math.floor(next() * devices.length)];
      const ids = Object.keys(state.missions);
      const id = ids[Math.floor(next() * ids.length)];
      const action = next();
      if (action < 0.15 || !id) {
        const fresh = `m${created++}`;
        state.missions[fresh] = mission(fresh, now + skew, "v0");
        state.dirty[fresh] = true;
        alive.add(fresh);
      } else if (action < 0.35) {
        const old = state.missions[id];
        state.missions[id] = { ...old, name: `v${step}`, updatedAt: stampAfter(old.updatedAt, now + skew) };
        state.dirty[id] = true;
      } else if (action < 0.45) {
        state.missions[id] = moveToFolder(state.missions[id], [null, "Norte", "Sur"][Math.floor(next() * 3)], now + skew);
        state.dirty[id] = true;
      } else if (action < 0.5) {
        if (state.shas[id]) state.deleted[id] = id;
        delete state.missions[id];
        delete state.dirty[id];
        alive.delete(id);
      } else {
        // A veces se corta a la mitad.
        const save = github.save;
        let left = next() < 0.3 ? Math.floor(next() * 3) : Infinity;
        github.save = async (...args) => {
          if (left-- <= 0) throw new Error("Sin conexión con GitHub.");
          return save(...args);
        };
        await syncAll(github, state).catch(() => {});
        github.save = save;
      }
    }
    for (let round = 0; round < 3; round++) for (const { state } of devices) await syncAll(github, state);
    const names = (state) => Object.fromEntries(Object.values(state.missions).map((m) => [m.id, `${m.name} ${m.folder ?? ""} ${m.updatedAt}`]).sort());
    for (const { state } of devices) {
      assert.deepEqual(names(state), names(devices[0].state), `semilla ${seed}`);
      assert.deepEqual([state.dirty, state.deleted], [{}, {}], `semilla ${seed}`);
    }
    for (const id of alive) assert.ok(github.files[id], `semilla ${seed}: falta ${id}`);
  }
});
