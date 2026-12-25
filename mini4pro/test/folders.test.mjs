// Carpetas de misiones: solo una etiqueta, que se sincroniza con la misión y no la pisa. Los mismos
// casos que FoldersTest.kt. Correr con: node --test mini4pro/test/folders.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  cleanFolder,
  editedAt,
  folderMoveOf,
  folderNamed,
  foldersOf,
  groupByFolder,
  matchesWords,
  moveToFolder,
  reconcile,
} from "../folders.js";
import { MissionSplit, PhotoCoverage, duplicatePlan, newMapComponent, newPlan, normalizePlan, serializePlan } from "../planner.js";
import { syncAll } from "../sync.js";

const SQUARE = [[18.2, -66.05], [18.2, -66.049], [18.201, -66.049], [18.201, -66.05]];
const plan = (fields = {}) => ({ ...newPlan("Finca", [{ ...newMapComponent(SQUARE), id: "c1" }]), id: "p1", updatedAt: 1000, ...fields });
const reread = (p) => normalizePlan(JSON.parse(serializePlan(p)));

test("una misión sin carpeta se guarda igual que siempre", () => {
  const json = JSON.parse(serializePlan(plan()));
  assert.ok(!("folder" in json));
  assert.ok(!("folderMove" in json));
  // Una guardada por una versión vieja no cambia al leerla y guardarla.
  const old = { version: 2, id: "p1", name: "Vieja", updatedAt: 5, finishAction: "GO_HOME", transitSpeed: 8, components: [{ id: "c1", type: "photo", enabled: true, altitude: 30, terrainFollow: false, position: [18.2, -66.05], heading: 0, gimbalPitch: -30, captureMode: "photo", photoSize: "48mp", photoType: "single" }] };
  assert.deepEqual(JSON.parse(serializePlan(normalizePlan(old))), old);
});

test("la carpeta se guarda y se lee, y lo que no es un texto se ignora", () => {
  assert.equal(reread(plan({ folder: "Clientes" })).folder, "Clientes");
  for (const folder of ["", "   ", 7, null, {}, []]) assert.equal(normalizePlan({ ...plan(), folder }).folder, null);
  assert.equal(normalizePlan({ ...plan(), folder: "  Finca \n Ponce " }).folder, "Finca Ponce");
});

test("el nombre de una carpeta se recorta y no parte un emoji", () => {
  assert.equal(cleanFolder("  a   b  "), "a b");
  assert.equal(cleanFolder("x".repeat(80)).length, 60);
  assert.equal(cleanFolder(`${"x".repeat(59)}😀`), "x".repeat(59));
  assert.equal(cleanFolder("e\u0301"), "é");
  assert.equal(cleanFolder("  "), null);
});

test("el mismo nombre con otros acentos o mayúsculas es la misma carpeta", () => {
  assert.equal(folderNamed("  arboles ", ["Árboles", "Casas"]), "Árboles");
  assert.equal(folderNamed("casas", ["Casas", "casas"]), "casas");
  assert.equal(folderNamed("Nueva", ["Casas"]), "Nueva");
  assert.equal(folderNamed("  ", ["Casas"]), null);
});

test("la lista va por carpetas en orden alfabético, con las sueltas primero", () => {
  const plans = [plan({ id: "a", folder: "Zona" }), plan({ id: "b" }), plan({ id: "c", folder: "árboles" }), plan({ id: "d", folder: "Zona" }), plan({ id: "e", folder: "Bosque" })];
  assert.deepEqual(foldersOf(plans), ["árboles", "Bosque", "Zona"]);
  assert.deepEqual(
    groupByFolder(plans).map((g) => [g.folder, g.plans.map((p) => p.id)]),
    [[null, ["b"]], ["árboles", ["c"]], ["Bosque", ["e"]], ["Zona", ["a", "d"]]],
  );
  assert.deepEqual(groupByFolder([plan()]).map((g) => g.folder), [null]);
});

test("buscar no distingue acentos ni mayúsculas y pide todas las palabras", () => {
  assert.ok(matchesWords("orbita PONCE", "Torre", "Órbita", "Finca de Ponce"));
  assert.ok(!matchesWords("orbita caguas", "Torre", "Órbita", "Finca de Ponce"));
  assert.ok(matchesWords("  ", "lo que sea"));
});

test("mover de carpeta sincroniza pero no cuenta como edición", () => {
  const moved = moveToFolder(plan(), "Clientes", 5000);
  assert.equal(moved.updatedAt, 5000);
  assert.equal(editedAt(moved), 1000);
  assert.deepEqual(reread(moved).folderMove, { at: 5000, editedAt: 1000 });
  // Moverla otra vez conserva la fecha de la última edición de verdad.
  const again = moveToFolder(moved, null, 6000);
  assert.equal(again.folder, null);
  assert.equal(editedAt(again), 1000);
  // Con el reloj atrasado, la hora igual avanza.
  assert.equal(moveToFolder(moved, "Otra", 10).updatedAt, 5001);
  // Al editarla, lo de la carpeta ya no cuenta ni se guarda.
  const edited = { ...moved, updatedAt: 7000 };
  assert.equal(editedAt(edited), 7000);
  assert.ok(!("folderMove" in JSON.parse(serializePlan(edited))));
  assert.equal(folderMoveOf(edited), null);
  // Sin cambio, la misma misión.
  assert.equal(moveToFolder(moved, " Clientes ", 9000), moved);
});

test("duplicar, dividir, unir y repetir huecos conservan la carpeta", () => {
  const base = plan({ folder: "Clientes" });
  assert.equal(duplicatePlan(base, ["Finca"]).folder, "Clientes");
  assert.ok(MissionSplit.splitMapIntoPlans(base, "c1", 2).every((p) => p.folder === "Clientes"));
  assert.equal(MissionSplit.join(base, [plan({ id: "p2", name: "Otra", folder: "Casas" })]).folder, "Clientes");
  const refly = PhotoCoverage.reflyPlan(base, { maps: [{ id: "c1", name: "Mapa", regions: [{ corners: SQUARE }] }] });
  assert.equal(refly.folder, "Clientes");
  assert.equal(newPlan("Nueva").folder, null);
});

test("si un lado solo la movió, se quedan la carpeta y la edición", () => {
  const base = plan();
  const edited = { ...base, name: "Editada", updatedAt: 3000 };
  const moved = moveToFolder(base, "Clientes", 5000);
  // Movida aquí después de editarla en el teléfono, y al revés.
  for (const [local, remote] of [[moved, edited], [edited, moved]]) {
    const result = reconcile(local, remote);
    assert.equal(result.name, "Editada");
    assert.equal(result.folder, "Clientes");
    assert.equal(result.updatedAt, 5001);
    assert.equal(editedAt(result), 3000);
  }
  // Movida antes de la edición: tampoco se pierde.
  const early = moveToFolder(base, "Clientes", 2000);
  assert.equal(reconcile(early, edited).folder, "Clientes");
  assert.equal(reconcile(early, edited).name, "Editada");
});

test("sin mover carpetas gana la edición más nueva, como siempre", () => {
  const a = plan({ name: "a", updatedAt: 2000 });
  const b = plan({ name: "b", updatedAt: 3000 });
  assert.equal(reconcile(a, b), b);
  assert.equal(reconcile(b, a), b);
  const tie = plan({ name: "c", updatedAt: 3000 });
  assert.equal(reconcile(b, tie), tie);
});

test("movida en los dos lados: gana la última carpeta", () => {
  const base = plan();
  const here = moveToFolder(base, "Aquí", 4000);
  const there = moveToFolder(base, "Allá", 5000);
  assert.equal(reconcile(here, there), there);
  const later = moveToFolder(base, "Aquí", 6000);
  const result = reconcile(later, there);
  assert.equal(result.folder, "Aquí");
  assert.ok(result.updatedAt >= 6000);
  // Movida a la carpeta que ya tiene la editada: queda la edición, con una hora más nueva que las dos.
  const edited = { ...base, name: "Editada", folder: "Aquí", updatedAt: 3000 };
  const same = reconcile(here, edited);
  assert.deepEqual([same.name, same.folder, same.updatedAt, editedAt(same)], ["Editada", "Aquí", 4001, 3000]);
});

/** Un GitHub de mentira que guarda el texto de cada misión, como el de verdad. */
function fakeGitHub() {
  const files = {};
  let counter = 0;
  const text = (id) => normalizePlan(JSON.parse(files[id].text));
  return {
    files,
    mission: text,
    async list(known = {}) {
      return Object.keys(files).map((id) => ({ id, sha: files[id].sha, mission: known[id] === files[id].sha ? undefined : text(id) }));
    },
    async save(mission, sha) {
      if ((files[mission.id]?.sha ?? undefined) !== sha) throw Object.assign(new Error("409"), { status: 409 });
      files[mission.id] = { sha: `s${++counter}`, text: serializePlan(mission) };
      return files[mission.id].sha;
    },
    async remove(id) {
      delete files[id];
    },
  };
}
const device = () => ({ missions: {}, shas: {}, dirty: {}, deleted: {} });
const put = (state, mission) => {
  state.missions[mission.id] = mission;
  state.dirty[mission.id] = true;
};

test("dos aparatos: ordenar en la PC no pisa lo que se editó en el teléfono", async () => {
  const github = fakeGitHub();
  const pc = device();
  const phone = device();
  put(pc, plan());
  await syncAll(github, pc);
  await syncAll(github, phone);
  // Sin conexión, el teléfono la edita y después la PC cambia la carpeta de todas.
  put(phone, { ...phone.missions.p1, name: "Editada en el campo", updatedAt: 2000 });
  put(pc, moveToFolder(pc.missions.p1, "Clientes", 3000));
  await syncAll(github, pc);
  await syncAll(github, phone);
  await syncAll(github, pc);
  for (const mission of [pc.missions.p1, phone.missions.p1, github.mission("p1")]) {
    assert.equal(mission.name, "Editada en el campo");
    assert.equal(mission.folder, "Clientes");
  }
  assert.deepEqual([pc.dirty, phone.dirty], [{}, {}]);
  assert.equal(pc.shas.p1, phone.shas.p1);
  // Otra vuelta no cambia nada.
  const before = github.files.p1.sha;
  await syncAll(github, phone);
  await syncAll(github, pc);
  assert.equal(github.files.p1.sha, before);
});

test("si no se pudo subir lo que se juntó, lo de aquí queda como estaba y pendiente", async () => {
  const github = fakeGitHub();
  const pc = device();
  const phone = device();
  put(pc, plan());
  await syncAll(github, pc);
  await syncAll(github, phone);
  put(phone, { ...phone.missions.p1, name: "Editada", updatedAt: 2000 });
  await syncAll(github, phone);
  const moved = moveToFolder(pc.missions.p1, "Clientes", 3000);
  put(pc, moved);
  const save = github.save;
  github.save = async () => {
    throw new Error("Sin conexión con GitHub.");
  };
  await assert.rejects(syncAll(github, pc));
  assert.equal(pc.missions.p1, moved);
  assert.ok(pc.dirty.p1);
  github.save = save;
  await syncAll(github, pc);
  assert.equal(github.mission("p1").name, "Editada");
  assert.equal(github.mission("p1").folder, "Clientes");
});

test("una edición hecha mientras se sube lo juntado no se pierde", async () => {
  const github = fakeGitHub();
  const pc = device();
  const phone = device();
  put(pc, plan());
  await syncAll(github, pc);
  await syncAll(github, phone);
  put(phone, { ...phone.missions.p1, name: "Editada", updatedAt: 2000 });
  await syncAll(github, phone);
  put(pc, moveToFolder(pc.missions.p1, "Clientes", 3000));
  const save = github.save;
  github.save = async (mission, sha) => {
    const newSha = await save(mission, sha);
    github.save = save;
    put(pc, { ...pc.missions.p1, name: "Última", updatedAt: 9000 });
    return newSha;
  };
  await syncAll(github, pc);
  assert.equal(pc.missions.p1.name, "Última");
  assert.ok(pc.dirty.p1);
  await syncAll(github, pc);
  assert.equal(github.mission("p1").name, "Última");
  assert.equal(github.mission("p1").folder, "Clientes");
  assert.deepEqual(pc.dirty, {});
});
