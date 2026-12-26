// Alinear las fotos del trabajo para saber dónde debería salir cada blanco en todas, como hace Metashape. Aquí se reparte el
// trabajo entre los hilos (align-worker.js) y se saca el sitio de cada blanco. Las cuentas están en align.js.
import { alike, firstLens, intersect, pairsOf, poseOf, probesOf, project, reachOf, trusted } from "./align.js?v=20261226c";

/** Las fotos se alinean a este ancho o un poco más: con más píxeles se tarda mucho más y se gana poco. */
const WORK_WIDTH = 1700;
const RADIUS = 6371008.8;
const rad = (d) => (d * Math.PI) / 180;

/** Varios hilos que se reparten una lista de trabajos. `stop()` los apaga todos. */
function createCrew(size) {
  const workers = [];
  let stopped = false;
  const start = () => {
    const worker = new Worker(new URL("./align-worker.js?v=20261226c", import.meta.url), { type: "module" });
    workers.push(worker);
    return worker;
  };
  /** Hace un trabajo en un hilo. */
  const ask = (worker, job, onProgress) =>
    new Promise((ok, no) => {
      worker.onmessage = ({ data }) => {
        if ("progress" in data) onProgress?.(data.progress);
        else if ("error" in data) no(new Error(data.error));
        else ok(data.result);
      };
      worker.onerror = (event) => {
        event.preventDefault();
        no(new Error(event.message || "Un hilo se cayó."));
      };
      worker.postMessage(job);
    });
  return {
    /** `make(i)` da el trabajo i, `done(resultado, i)` lo recibe. Uno que falla se apunta con done(null, i). */
    async all(count, make, done) {
      let next = 0;
      await Promise.all(
        Array.from({ length: Math.min(size, count) }, async (_, n) => {
          let worker = workers[n] ?? start();
          while (next < count && !stopped) {
            const i = next++;
            let result = null;
            try {
              result = await ask(worker, make(i));
            } catch (error) {
              console.warn(error);
              worker.terminate();
              workers.splice(workers.indexOf(worker), 1);
              worker = start();
            }
            if (!stopped) done(result, i);
          }
        }),
      );
    },
    one: (job, onProgress) => ask(workers[0] ?? start(), job, onProgress),
    stop() {
      stopped = true;
      for (const w of workers) w.terminate();
    },
    get stopped() {
      return stopped;
    },
  };
}

/** Las fotos que se pueden alinear: con posición, altura y del mismo tamaño que la mayoría. */
export function alignable(photos) {
  const ready = photos.filter((p) => p.camera?.known && p.camera.altitude > 3 && p.camera.pitch <= -25 && p.status !== "error");
  const shape = (p) => (p.camera.width / p.camera.height).toFixed(2);
  const count = new Map();
  for (const p of ready) count.set(shape(p), (count.get(shape(p)) || 0) + 1);
  const [most] = [...count].sort((a, b) => b[1] - a[1])[0] ?? [];
  return ready.filter((p) => shape(p) === most);
}

/**
 * Alinea las fotos. `photos`: [{id, file, info, camera}]. Devuelve {promise, stop()}; la promesa da {photos: Map de id a {pose,
 * by, views}, lens, error (px de la foto original), cloud: {points, color, start, seenBy (las fotos que ven el punto p van de
 * start[p] a start[p + 1])}}. Si se detuvo, da null o no termina.
 */
export function alignPhotos(photos, { onProgress = () => {}, threads = null } = {}) {
  const largest = Math.max(...photos.map((p) => (p.camera.width * p.camera.height) / 1e6));
  const memory = ((navigator.deviceMemory || 4) * 1000) / 2;
  const crew = createCrew(threads ?? Math.max(1, Math.min((navigator.hardwareConcurrency || 4) - 2, 10, Math.floor(memory / (largest * 9.5 + 150)))));
  const run = async () => {
    const origin = photos[0].camera.position;
    const list = photos.map((p) => {
      const { position, altitude, yaw, pitch, width, height, focal } = p.camera;
      const by = Math.max(1, Math.floor(width / WORK_WIDTH));
      return {
        by,
        center: [rad(position[1] - origin[1]) * RADIUS * Math.cos(rad(origin[0])), rad(position[0] - origin[0]) * RADIUS, altitude],
        yaw,
        pitch,
        width: Math.floor(width / by),
        height: Math.floor(height / by),
        focal: focal / by,
      };
    });
    // Todas a la misma escala: el lente es uno solo.
    const main = list[0];
    const same = list.map((q) => q.width === main.width && q.height === main.height);
    if (same.some((s) => !s)) throw new Error("Las fotos son de tamaños distintos. Alinea por separado las de 12 y las de 48 MP.");
    const model = photos[0].info?.model ?? "";
    const { lens } = firstLens({ ...main, model });
    const poses = list.map(poseOf);
    const seen = new Array(list.length).fill(null);
    let done = 0;
    await crew.all(
      list.length,
      (i) => ({ task: "read", file: photos[i].file, by: list[i].by, width: photos[i].camera.width, height: photos[i].camera.height, pose: poses[i], lens }),
      (result, i) => {
        seen[i] = result;
        done += 1;
        onProgress("Buscando detalles en las fotos", 0.4 * (done / list.length));
      },
    );
    if (crew.stopped) return null;
    const good = list.map((_, i) => i).filter((i) => seen[i]?.count > 50);
    if (good.length < 3) throw new Error("No se pudieron leer suficientes fotos.");
    const [some, places, found] = [good.map((i) => list[i]), good.map((i) => poses[i]), good.map((i) => seen[i])];
    const slim = (f, other) => ({ ...f, color: null, down: alike(f.plain.pose, other.plain.pose) ? null : f.down });
    const compare = async (pairs, reach, take) => {
      // Los pares de una misma foto van juntos, para no copiar sus puntos en cada uno.
      const groups = [];
      for (const a of new Set(pairs.map((p) => p[0]))) {
        const mine = pairs.filter((p) => p[0] === a).map((p) => p[1]);
        for (let k = 0; k < mine.length; k += 6) groups.push({ a, others: mine.slice(k, k + 6) });
      }
      let ready = 0;
      await crew.all(
        groups.length,
        (g) => ({ task: "compare", focal: lens[0], reach, a: { ...found[groups[g].a], color: null }, others: groups[g].others.map((b) => ({ b, seen: slim(found[b], found[groups[g].a]) })) }),
        (result, g) => {
          ready += 1;
          for (const r of result ?? []) take({ a: groups[g].a, ...r }, ready / groups.length);
        },
      );
    };
    const heights = [];
    await compare(probesOf(some, places), undefined, (r) => heights.push(...r.heights));
    if (crew.stopped) return null;
    const reach = reachOf(heights, some);
    const matches = [];
    await compare(pairsOf(some, places, { ground: reach.ground }), reach, (r, part) => {
      if (trusted(r)) matches.push({ a: r.a, b: r.b, list: r.list });
      onProgress("Comparando unas fotos con otras", 0.4 + 0.35 * part);
    });
    if (crew.stopped) return null;
    if (matches.length < good.length / 2) throw new Error("Las fotos casi no se repiten entre sí: hace falta que una cubra buena parte de la otra.");
    const out = await crew.one({ task: "arrange", photos: some, seen: found.map(({ count, x, y }) => ({ count, x, y })), pairs: matches, model }, (part) => onProgress("Ajustando todas a la vez", 0.75 + 0.25 * part));
    if (crew.stopped) return null;
    const placed = new Map();
    good.forEach((i, k) => {
      if (out.joined[k] && out.views[k] >= 40) placed.set(photos[i].id, { pose: out.poses[k], by: list[i].by, views: out.views[k] });
    });
    // El color de cada punto es el de la primera foto que lo ve.
    const color = new Uint8Array(out.points.length);
    for (let p = 0; p + 1 < out.start.length; p += 1) color.set(found[out.photo[out.start[p]]].color.subarray(out.feature[out.start[p]] * 3, out.feature[out.start[p]] * 3 + 3), p * 3);
    return { photos: placed, lens: out.lens, error: out.error * main.by, cloud: { points: out.points, color, start: out.start, seenBy: Array.from(out.photo, (k) => photos[good[k]].id) } };
  };
  const promise = run().finally(() => crew.stop());
  return { promise, stop: () => crew.stop() };
}

/** Lo que puede separarse una lectura de su sitio para contar (px de la foto a la escala de la alineación). */
const FITS = 6;

/**
 * El sitio de cada blanco en el espacio, con las lecturas que coinciden: Map de número a {place, size (radio del círculo, m),
 * agree: ids de las lecturas que caen ahí}. `readings`: [{id, photoId, target, x, y, center}].
 */
export function placeTargets(aligned, readings) {
  const { photos, lens } = aligned;
  const byTarget = new Map();
  for (const r of readings) if (photos.has(r.photoId)) byTarget.set(r.target, [...(byTarget.get(r.target) ?? []), r]);
  const out = new Map();
  for (const [target, list] of byTarget) {
    const rows = list.map((r) => {
      const { pose, by } = photos.get(r.photoId);
      return [pose, r.x / by, r.y / by, 1, r];
    });
    const fits = (place) =>
      rows.filter(([pose, u, v]) => {
        const p = project(pose, lens, place);
        return p && Math.hypot(p[0] - u, p[1] - v) < FITS;
      });
    // Cada par de fotos propone un sitio y gana el que más lecturas aprueban: una mala no lo mueve.
    let best = [];
    for (let i = 0; i < rows.length; i += 1) {
      for (let j = i + 1; j < rows.length && j < i + 12; j += 1) {
        const place = intersect([rows[i], rows[j]], lens);
        const agree = place ? fits(place) : [];
        if (agree.length > best.length) best = agree;
      }
    }
    if (best.length < 2 || best.length < rows.length / 2) continue;
    const place = intersect(best, lens);
    if (!place) continue;
    const sizes = best.filter((b) => b[4].center).map(([pose, , , , r]) => ((r.center.a / photos.get(r.photoId).by) * depth(pose, place)) / lens[0]).sort((a, b) => a - b);
    out.set(target, { place, size: sizes[sizes.length >> 1] ?? null, agree: new Set(best.map((b) => b[4].id)) });
  }
  return out;
}

const depth = ({ R, C }, [x, y, z]) => R[6] * (x - C[0]) + R[7] * (y - C[1]) + R[8] * (z - C[2]);

/** Dónde sale un sitio en una foto, en píxeles de la original: {x, y, radius} o null si queda fuera o se ve muy chiquito. */
export function whereIn(aligned, photo, { place, size }) {
  const entry = aligned.photos.get(photo.id);
  const p = entry && project(entry.pose, aligned.lens, place);
  if (!p) return null;
  const [x, y] = [p[0] * entry.by, p[1] * entry.by];
  const radius = ((size ?? 0.04) * aligned.lens[0] * entry.by) / depth(entry.pose, place);
  const edge = radius * 3.6;
  if (x < edge || y < edge || x > photo.camera.width - edge || y > photo.camera.height - edge || radius < 3.5) return null;
  return { x, y, radius };
}

/** Los sitios donde debería salir un blanco y no hay lectura: [{photo, target, x, y, radius}]. `has(photoId, target)`: si ya se leyó. */
export function missingTargets(aligned, photos, targets, has) {
  const out = [];
  for (const photo of photos) {
    for (const [target, spot] of targets) {
      const at = has(photo.id, target) ? null : whereIn(aligned, photo, spot);
      if (at) out.push({ photo, target, ...at });
    }
  }
  return out;
}

/**
 * ¿Tapa algo más alto ese sitio en esa foto, como el techo de al lado? Lo dicen los puntos que esa foto vio alrededor. Si no vio
 * ninguno, los de toda la nube que quedarían por delante.
 */
export function isHidden(aligned, { photo, target }, targets) {
  const { place } = targets.get(target);
  const { pose } = aligned.photos.get(photo.id);
  const { points, start, seenBy } = aligned.cloud;
  const [u, v] = project(pose, aligned.lens, place);
  const far = depth(pose, place);
  const out = [0, 0];
  let before = 0;
  const own = [];
  for (let p = 0; p * 3 < points.length; p += 1) {
    const at = [points[p * 3], points[p * 3 + 1], points[p * 3 + 2]];
    if (!project(pose, aligned.lens, at, out) || Math.hypot(out[0] - u, out[1] - v) > 60) continue;
    const front = depth(pose, at) < far - 1;
    if (front) before += 1;
    for (let o = start[p]; o < start[p + 1]; o += 1) if (seenBy[o] === photo.id) own.push(front);
  }
  return own.length >= 2 ? own.filter(Boolean).length > own.length / 2 : before >= 3;
}

/** Busca esos sitios en las fotos originales: a cada uno le añade {found, crop, code}. */
export function lookFor(missing, { inverted, clockwise, onProgress = () => {} }) {
  const byPhoto = [...new Set(missing.map((m) => m.photo))].map((photo) => missing.filter((m) => m.photo === photo));
  const crew = createCrew(Math.max(1, Math.min((navigator.hardwareConcurrency || 4) - 2, 6)));
  let done = 0;
  const promise = crew
    .all(
      byPhoto.length,
      (i) => ({ task: "look", file: byPhoto[i][0].photo.file, inverted, clockwise, spots: byPhoto[i].map(({ target, x, y, radius }) => ({ target, x, y, radius })) }),
      (result, i) => {
        byPhoto[i].forEach((m, k) => Object.assign(m, { found: null, crop: null, code: false }, result?.[k]));
        done += 1;
        onProgress(done / byPhoto.length);
      },
    )
    .then(() => (crew.stopped ? null : missing))
    .finally(() => crew.stop());
  return { promise, stop: () => crew.stop() };
}
