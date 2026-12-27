// Ordenar las fotos de la tarjeta: las separa por trabajo (el mismo sitio, el mismo día), les busca el
// nombre de la misión que se voló ahí y dice qué falta por copiar. Solo cuentas, sin pantalla ni archivos.
import { Geo, planPoints } from "./planner.js?v=20261226a";

/** Más lejos que esto (m) de lo ya fotografiado es otro sitio. */
const NEAR = 120;
/** Más tiempo que esto (s) sin fotos en el mismo sitio es otro trabajo. */
const SAME_VISIT = 4 * 3600;
/** Un video o una foto sin posición es del trabajo que quede a menos de esto (s). */
const AROUND = 15 * 60;
/** Una misión más lejos que esto (m) no es la de esas fotos. */
const MISSION_NEAR = 150;

const KINDS = { jpg: "photo", jpeg: "photo", dng: "raw", mp4: "video", mov: "video", lrf: "extra", srt: "extra" };

/** Qué es un archivo de la tarjeta: "photo", "raw", "video", "extra" (lo que acompaña a un video) o null si no es del dron. */
export function kindOf(name) {
  if (name.startsWith("._")) return null;
  return KINDS[name.split(".").pop().toLowerCase()] ?? null;
}

/** La hora de la cámara que dice el nombre (DJI_20261227143005_0001_D.JPG), en segundos como si fuera UTC. null si no la dice. */
export function timeFromName(name) {
  const m = /^DJI_(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)_/i.exec(name);
  if (!m) return null;
  const [year, month, day, hour, minute, second] = m.slice(1).map(Number);
  const time = Date.UTC(year, month - 1, day, hour, minute, second) / 1000;
  return month >= 1 && month <= 12 && day >= 1 && day <= 31 && Number.isFinite(time) ? time : null;
}

/** La hora de un archivo por su fecha, en la misma cuenta que `timeFromName` (la hora local como si fuera UTC). */
export const timeFromDate = (ms) => ms / 1000 - new Date(ms).getTimezoneOffset() * 60;

/** Metros de un punto al recuadro [sur, oeste, norte, este]; 0 adentro. */
function toBox([lat, lon], [south, west, north, east]) {
  return Geo.distance([lat, lon], [Math.min(north, Math.max(south, lat)), Math.min(east, Math.max(west, lon))]);
}

/**
 * Los trabajos de `files` ([{name, size, time, position}], con position null si no se sabe), del más
 * nuevo al más viejo: [{files, from, to, box, center}]. Dos vuelos del mismo sitio en la misma visita
 * quedan juntos, aunque en medio se cambie la batería.
 */
export function jobsOf(files) {
  const sorted = [...files].sort((a, b) => a.time - b.time || a.name.localeCompare(b.name, "en", { numeric: true }));
  const jobs = [];
  for (const file of sorted.filter((f) => f.position)) {
    const [lat, lon] = file.position;
    let job = null;
    for (const other of jobs) {
      if (file.time - other.to > SAME_VISIT) continue;
      const away = toBox(file.position, other.box);
      if (away <= NEAR && (!job || away < job.away)) job = Object.assign(other, { away });
    }
    if (!job) jobs.push((job = { files: [], from: file.time, to: file.time, box: [lat, lon, lat, lon] }));
    job.files.push(file);
    job.to = file.time;
    job.box = [Math.min(job.box[0], lat), Math.min(job.box[1], lon), Math.max(job.box[2], lat), Math.max(job.box[3], lon)];
  }
  const placed = [...jobs];
  for (const file of sorted.filter((f) => !f.position)) {
    const gap = (job) => Math.max(0, job.from - file.time, file.time - job.to);
    let job = placed.reduce((best, other) => (gap(other) <= AROUND && (!best || gap(other) < gap(best)) ? other : best), null);
    // Sin ningún trabajo cerca: los que se tomaron seguidos quedan juntos.
    job ??= jobs.findLast((other) => !other.box && file.time - other.to <= SAME_VISIT);
    if (!job) jobs.push((job = { files: [], from: file.time, to: file.time, box: null }));
    job.files.push(file);
    if (!job.box) job.to = file.time;
  }
  return jobs
    .map(({ files: own, from, to, box }) => {
      own.sort((a, b) => a.time - b.time || a.name.localeCompare(b.name, "en", { numeric: true }));
      const seen = own.filter((f) => f.position).map((f) => f.position);
      return { files: own, from, to, box, center: seen.length ? Geo.centroid(seen) : null };
    })
    .sort((a, b) => b.from - a.from);
}

/** Las misiones guardadas en el navegador, con lo que hace falta para encontrarlas: [{name, center, updatedAt}]. */
export function missionPlaces(plans) {
  return plans.flatMap((plan) => {
    const points = planPoints(plan);
    return points.length ? [{ name: plan.name, center: Geo.centroid(points), updatedAt: plan.updatedAt ?? 0 }] : [];
  });
}

/** La misión que se voló donde están las fotos: la más cercana y, si hay varias en el mismo sitio, la que se tocó de último. null si ninguna queda cerca. */
export function missionFor(job, places) {
  if (!job.center) return null;
  const near = places.map((p) => ({ ...p, away: Geo.distance(p.center, job.center) })).filter((p) => p.away <= MISSION_NEAR);
  const best = Math.min(...near.map((p) => p.away));
  return near.filter((p) => p.away <= best + 20).sort((a, b) => b.updatedAt - a.updatedAt)[0] ?? null;
}

const two = (n) => String(n).padStart(2, "0");
/** "2026-12-27" de una hora de `timeFromName`. */
export function dayOf(time) {
  const d = new Date(time * 1000);
  return `${d.getUTCFullYear()}-${two(d.getUTCMonth() + 1)}-${two(d.getUTCDate())}`;
}

/** Un nombre que Windows acepta para una carpeta; "" si no queda nada. */
export function folderName(text) {
  const name = String(text)
    // eslint-disable-next-line no-control-regex
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80)
    .replace(/[. ]+$/, "");
  return /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(name) ? `${name}_` : name;
}

/**
 * La carpeta que se propone para cada trabajo. `saved` son las carpetas del destino: Map(nombre →
 * Map(archivo → tamaño)). Si sus fotos ya están en una, esa; si no, el nombre de la misión (con el día si
 * ya hay una carpeta o un trabajo así de otro día) o «Vuelo» y el día.
 */
export function proposeFolders(jobs, places, saved = new Map()) {
  const taken = new Map([...saved.keys()].map((name) => [name.toLowerCase(), name]));
  // De la más vieja a la más nueva: la primera se queda con el nombre solo.
  const names = new Map();
  for (const job of [...jobs].sort((a, b) => a.from - b.from)) {
    const home = homeOf(job, saved);
    if (home) {
      names.set(job, home);
      continue;
    }
    const mission = missionFor(job, places);
    const base = folderName(mission?.name ?? "") || `Vuelo ${dayOf(job.from)}`;
    let name = base;
    if (taken.has(name.toLowerCase()) && mission) name = `${base} ${dayOf(job.from)}`;
    for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${base}${mission ? ` ${dayOf(job.from)}` : ""} (${n})`;
    taken.set(name.toLowerCase(), name);
    names.set(job, name);
  }
  return jobs.map((job) => names.get(job));
}

/** La carpeta del destino que ya tiene más archivos de este trabajo, o null. */
export function homeOf(job, saved) {
  let best = null;
  for (const [name, files] of saved) {
    const count = job.files.filter((f) => files.get(f.name.toLowerCase()) === f.size).length;
    if (count && (!best || count > best.count)) best = { name, count };
  }
  return best?.name ?? null;
}

/**
 * Lo que falta por copiar de un trabajo a la carpeta que ya tiene `there` (Map archivo → tamaño):
 * {copy: [{file, as}], skip}. Un archivo distinto que se llama igual no se toca: el nuevo va con (2).
 */
export function missing(job, there = new Map()) {
  const names = new Map([...there].map(([name, size]) => [name.toLowerCase(), size]));
  const copy = [];
  let skip = 0;
  for (const file of job.files) {
    const dot = file.name.lastIndexOf(".");
    const [stem, ext] = [file.name.slice(0, dot), file.name.slice(dot)];
    let as = file.name;
    let same = false;
    for (let n = 2; names.has(as.toLowerCase()) && !same; n++) {
      if (names.get(as.toLowerCase()) === file.size) same = true;
      else as = `${stem} (${n})${ext}`;
    }
    if (same) {
      skip++;
      continue;
    }
    names.set(as.toLowerCase(), file.size);
    copy.push({ file, as });
  }
  return { copy, skip };
}
