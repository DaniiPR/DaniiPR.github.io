// Ordenar las fotos de la tarjeta por trabajo (photo-jobs.js), con sitios inventados.
// Correr con: node --test mini4pro/test/ordenar.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { newMapComponent, newPlan, projection } from "../planner.js";
import { dayOf, folderName, homeOf, jobsOf, kindOf, missing, missionFor, missionPlaces, proposeFolders, timeFromDate, timeFromName } from "../photo-jobs.js";

const pr = projection([18.18, -65.82]);
const at = (x, y) => pr.toGeo({ x, y });
const two = (n) => String(n).padStart(2, "0");
let number = 0;
/** `n` fotos cada 3 s desde esa hora alrededor de (x, y). */
function flight(day, hour, minute, n, [x, y], { gps = true, ext = "JPG" } = {}) {
  return Array.from({ length: n }, (_, i) => {
    const s = minute * 60 + i * 3;
    const name = `DJI_202612${two(day)}${two(hour + Math.floor(s / 3600))}${two(Math.floor(s / 60) % 60)}${two(s % 60)}_${String(++number).padStart(4, "0")}_D.${ext}`;
    return { name, size: 5_000_000 + number, time: timeFromName(name), position: gps ? at(x + (i % 5) * 6, y + (i % 7) * 5) : null };
  });
}
const counts = (jobs) => jobs.map((j) => j.files.length);

test("ordenar: la hora y el tipo salen del nombre", () => {
  assert.equal(timeFromName("DJI_20261227143005_0001_D.JPG"), Date.UTC(2026, 11, 27, 14, 30, 5) / 1000);
  assert.equal(timeFromName("DJI_0001.JPG"), null);
  assert.equal(timeFromName("DJI_20261327143005_0001_D.JPG"), null);
  assert.deepEqual(["a.JPG", "a.dng", "a.MP4", "a.LRF", "a.srt", "Thumbs.db", "._a.JPG"].map(kindOf), ["photo", "raw", "video", "extra", "extra", null, null]);
  const local = new Date(2026, 11, 27, 14, 30, 5);
  assert.equal(timeFromDate(local.getTime()), Date.UTC(2026, 11, 27, 14, 30, 5) / 1000);
  assert.equal(dayOf(timeFromName("DJI_20261227235959_0001_D.JPG")), "2026-12-27");
});

test("ordenar: el mismo sitio el mismo día es un trabajo, aunque se cambie la batería", () => {
  const files = [...flight(27, 10, 0, 80, [0, 0]), ...flight(27, 10, 45, 40, [10, 10]), ...flight(27, 11, 30, 50, [900, 0]), ...flight(28, 10, 0, 30, [0, 0])];
  const jobs = jobsOf([...files].reverse());
  // Del más nuevo al más viejo.
  assert.deepEqual(counts(jobs), [30, 50, 120]);
  assert.ok(jobs[2].files.every((f, i, all) => !i || all[i - 1].time <= f.time));
  assert.equal(jobs.flatMap((j) => j.files).length, files.length);
});

test("ordenar: un mapa largo sigue siendo un solo trabajo y dos casas vecinas lejos no se mezclan", () => {
  // 1 km de fotos seguidas.
  const long = Array.from({ length: 200 }, (_, i) => ({ name: `L${i}.JPG`, size: i, time: 1000 + i * 3, position: at(i * 5, 0) }));
  assert.deepEqual(counts(jobsOf(long)), [200]);
  // Ir a otra casa y volver.
  const back = [...flight(27, 9, 0, 20, [0, 0]), ...flight(27, 9, 30, 20, [400, 0]), ...flight(27, 10, 0, 20, [0, 0])];
  assert.deepEqual(counts(jobsOf(back)).sort(), [20, 40]);
});

test("ordenar: los videos y lo que no trae posición van con el vuelo de esa hora", () => {
  const files = [...flight(27, 10, 0, 60, [0, 0]), ...flight(27, 10, 0, 60, [0, 0], { gps: false, ext: "DNG" }), ...flight(27, 10, 8, 1, [0, 0], { gps: false, ext: "MP4" }), ...flight(27, 16, 0, 2, [0, 0], { gps: false, ext: "MP4" })];
  const jobs = jobsOf(files);
  assert.deepEqual(counts(jobs), [2, 121]);
  assert.equal(jobs[0].center, null);
  assert.deepEqual(jobsOf([]), []);
});

const plan = (name, x, y, updatedAt) => ({ ...newPlan(name, [newMapComponent([at(x - 10, y - 10), at(x + 10, y - 10), at(x + 10, y + 10), at(x - 10, y + 10)])]), updatedAt });

test("ordenar: el nombre es el de la misión de ese sitio, la última que se tocó", () => {
  const places = missionPlaces([plan("Casa vieja", 0, 0, 1), plan("Casa: techo", 5, 5, 9), plan("Lejos", 800, 0, 99), newPlan("Vacía", [])]);
  assert.equal(places.length, 3);
  const jobs = jobsOf([...flight(27, 10, 0, 30, [0, 0]), ...flight(28, 10, 0, 30, [0, 0]), ...flight(28, 13, 0, 5, [5000, 0])]);
  assert.equal(missionFor(jobs[2], places).name, "Casa: techo");
  assert.equal(missionFor(jobs[0], places), null);
  // El primer día se queda con el nombre y el segundo lleva la fecha.
  assert.deepEqual(proposeFolders(jobs, places), ["Vuelo 2026-12-28", "Casa techo 2026-12-28", "Casa techo"]);
  // Con una carpeta que ya se llama así, de otras fotos.
  assert.deepEqual(proposeFolders([jobs[2]], places, new Map([["casa techo", new Map([["x.jpg", 1]])]])), ["Casa techo 2026-12-27"]);
});

test("ordenar: si ya están copiadas se propone la misma carpeta y solo se copia lo que falta", () => {
  const [job] = jobsOf(flight(27, 10, 0, 10, [0, 0]));
  const there = new Map(job.files.slice(0, 6).map((f) => [f.name.toLowerCase(), f.size]));
  const saved = new Map([["Otra", new Map()], ["Casa de Ana", there]]);
  assert.equal(homeOf(job, saved), "Casa de Ana");
  assert.deepEqual(proposeFolders([job], [], saved), ["Casa de Ana"]);
  const { copy, skip } = missing(job, there);
  assert.equal(skip, 6);
  assert.deepEqual(copy.map((c) => c.as), job.files.slice(6).map((f) => f.name));
  // Uno distinto con el mismo nombre no se pisa, y al repetir la copia no se duplica.
  const clash = new Map([[job.files[0].name.toLowerCase(), 1]]);
  const first = missing({ files: [job.files[0]] }, clash).copy[0].as;
  assert.equal(first, job.files[0].name.replace(".JPG", " (2).JPG"));
  clash.set(first.toLowerCase(), job.files[0].size);
  assert.equal(missing({ files: [job.files[0]] }, clash).copy.length, 0);
});

test("ordenar: nombres de carpeta que Windows acepta", () => {
  assert.equal(folderName(' Casa <1>: "A/B" '), "Casa 1 A B");
  assert.equal(folderName("Techo..."), "Techo");
  assert.equal(folderName("con"), "con_");
  assert.equal(folderName("???"), "");
});
