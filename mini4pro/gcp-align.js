// Alinear las fotos del trabajo para saber dónde debería salir cada blanco en todas, como hace Metashape. Aquí se reparte el
// trabajo entre los hilos (align-worker.js) y se saca el sitio de cada blanco. Las cuentas están en align.js.
import { landmarksOf, PITCHES } from "./align-locate.js?v=20261229g";
import { alike, anglesOf, firstLens, intersect, pairsOf, poseAtRow, poseOf, probesOf, project, projectMoving, reachOf, trusted } from "./align.js?v=20261229g";
import { levelOf, turned, uprightTurn } from "./level.js?v=20261227f";
import { metresPerDegree } from "./geodesy.js?v=20261227g";
import { cardOver } from "./card-port.js?v=20261229g";

/** Las fotos se alinean a este ancho o un poco más: con más píxeles se tarda mucho más y se gana poco. */
const WORK_WIDTH = 1700;

/** Abre la tarjeta gráfica en un hilo suyo, para que la usen todos: {ready (si hay tarjeta), plug() (un puerto más), stop()}. */
function openCard() {
  const server = new Worker(new URL("./align-card.js?v=20261229g", import.meta.url), { type: "module" });
  const broken = new Promise((ok) => {
    server.onerror = (event) => {
      event.preventDefault();
      ok(false);
    };
  });
  const plug = () => {
    const { port1, port2 } = new MessageChannel();
    server.postMessage({ port: port1 }, [port1]);
    return port2;
  };
  return { ready: Promise.race([broken, cardOver(plug()).open().catch(() => false)]), plug, stop: () => server.terminate() };
}

/** Varios hilos que se reparten una lista de trabajos, con la tarjeta gráfica de openCard si la van a usar. `stop()` los apaga todos. */
function createCrew(size, card = null) {
  const workers = [];
  /** Los que están sin hacer nada, y quienes esperan por uno. */
  const idle = [];
  const waiting = [];
  let stopped = false;
  const start = async () => {
    const worker = new Worker(new URL("./align-worker.js?v=20261229g", import.meta.url), { type: "module" });
    workers.push(worker);
    if (await card?.ready) {
      const port = card.plug();
      worker.postMessage({ task: "card", port }, [port]);
    }
    return worker;
  };
  const borrow = () => idle.pop() ?? (workers.length < size ? start() : new Promise((ok) => waiting.push(ok)));
  const giveBack = (worker) => (waiting.shift() ?? ((w) => idle.push(w)))(worker);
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
  /** Se lo da a un hilo que esté libre. */
  const one = async (job, onProgress) => {
    const worker = await borrow();
    try {
      const result = await ask(worker, job, onProgress);
      giveBack(worker);
      return result;
    } catch (error) {
      worker.terminate();
      workers.splice(workers.indexOf(worker), 1);
      waiting.shift()?.(start());
      throw error;
    }
  };
  return {
    size,
    one,
    /**
     * `make(i)` da el trabajo i (o una promesa), `done(resultado, i)` lo recibe. Uno que falla se apunta con done(null, i). `most`:
     * cuántos hilos a la vez, para dejarles alguno a los demás.
     */
    async all(count, make, done, most = size) {
      let next = 0;
      await Promise.all(
        Array.from({ length: Math.min(most, count) }, async () => {
          while (next < count && !stopped) {
            const i = next++;
            let result = null;
            try {
              result = await one(await make(i));
            } catch (error) {
              console.warn(error);
            }
            if (!stopped) done(result, i);
          }
        }),
      );
    },
    /** Si la tarjeta gráfica está atendiendo. */
    card: card?.ready ?? false,
    stop() {
      stopped = true;
      card?.stop();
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

/** Las que no dicen dónde se tomaron, como los cuadros sacados de un video: las del tamaño que más se repite. */
export function unplaced(photos) {
  const ready = photos.filter((p) => !p.camera && p.info?.width >= 900 && p.info?.height >= 600 && p.status !== "error");
  const shape = (p) => `${p.info.width} × ${p.info.height}`;
  const count = new Map();
  for (const p of ready) count.set(shape(p), (count.get(shape(p)) || 0) + 1);
  const [most] = [...count].sort((a, b) => b[1] - a[1])[0] ?? [];
  return ready.filter((p) => shape(p) === most);
}

/**
 * Alinea las fotos. `photos`: [{id, file, info, camera}]; `loose`: las de `unplaced`, que se ubican después comparándolas con las
 * demás. Devuelve {promise, stop()}; la promesa da {photos: Map de id a {pose, by, lens, views, loose}, lens (el de las fotos con
 * GPS), origin ([lat, lon] del punto 0, 0), error (px de la foto original), level (de levelOf: cuánto se enderezó), cloud: {points, color, start, seenBy (las fotos que ven
 * el punto p van de start[p] a start[p + 1])}}. Si se detuvo, da null o no termina.
 */
export function alignPhotos(photos, { loose = [], onProgress: tell = () => {}, threads = null } = {}) {
  // Ubicar las que no traen GPS se lleva como la mitad del tiempo.
  const share = loose.length ? photos.length / (photos.length + 1.5 * loose.length) : 1;
  const onProgress = (step, part, what) => tell(step, part * share, what);
  const largest = Math.max(...photos.map((p) => (p.camera.width * p.camera.height) / 1e6));
  const memory = ((navigator.deviceMemory || 4) * 1000) / 2;
  const crew = createCrew(threads ?? Math.max(1, Math.min((navigator.hardwareConcurrency || 4) - 1, Math.floor(memory / (largest * 9.5 + 150)))), openCard());
  // Más hilos que estos no lo hacen más rápido: juntar lo de todos lo hace uno solo.
  const helping = Math.min(12, crew.size);
  const run = async () => {
    const origin = photos[0].camera.position;
    const [east, north] = metresPerDegree(origin[0]);
    const list = photos.map((p) => {
      const { position, altitude, yaw, pitch, width, height, focal, speed } = p.camera;
      const by = Math.max(1, Math.floor(width / WORK_WIDTH));
      return {
        by,
        center: [(position[1] - origin[1]) * east, (position[0] - origin[0]) * north, altitude],
        yaw,
        pitch,
        width: Math.floor(width / by),
        height: Math.floor(height / by),
        focal: focal / by,
        speed,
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
      (i) => ({ task: "read", file: photos[i].file, by: list[i].by, width: photos[i].camera.width, height: photos[i].camera.height, pose: poses[i], lens, key: `foto ${i}` }),
      (result, i) => {
        seen[i] = result;
        done += 1;
        onProgress("detail", 0.4 * (done / list.length), { read: i });
      },
    );
    if (crew.stopped) return null;
    const good = list.map((_, i) => i).filter((i) => seen[i]?.count > 50);
    if (good.length < 3) throw new Error("No se pudieron leer suficientes fotos.");
    const [some, places, found] = [good.map((i) => list[i]), good.map((i) => poses[i]), good.map((i) => seen[i])];
    const slim = (f, other) => ({ ...f, color: null, down: alike(f.plain.pose, other.plain.pose) ? null : f.down });
    // Las firmas ya están en la tarjeta: mandarlas otra vez a cada hilo tarda más que compararlas.
    const bare = (f) => f && { ...f, code: null, size: null, angle: null };
    const light = (f) => ({ ...f, plain: bare(f.plain), down: bare(f.down) });
    const compare = async (found, pairs, reach, take) => {
      // Los pares de una misma foto van juntos, para no copiar sus puntos en cada uno.
      const groups = [];
      for (const a of new Set(pairs.map((p) => p[0]))) {
        const mine = pairs.filter((p) => p[0] === a).map((p) => p[1]);
        for (let k = 0; k < mine.length; k += 6) groups.push({ a, others: mine.slice(k, k + 6) });
      }
      let ready = 0;
      const send = (groups, onCard, failed) =>
        crew.all(
          groups.length,
          (g) => {
            const a = found[groups[g].a];
            const pack = onCard ? light : (f) => f;
            return { task: "compare", focal: lens[0], reach, onCard, a: pack({ ...a, color: null }), others: groups[g].others.map((b) => ({ b, seen: pack(slim(found[b], a)) })) };
          },
          (result, g) => {
            if (!result && failed) return failed.push(groups[g]);
            ready += 1;
            for (const r of result ?? []) take({ a: groups[g].a, ...r }, ready / all);
          },
        );
      const all = groups.length;
      const failed = [];
      const onCard = await crew.card;
      await send(groups, onCard, onCard && failed);
      // Lo que la tarjeta no pudo, con el procesador.
      if (failed.length && !crew.stopped) await send(failed, false, null);
    };
    const heights = [];
    await compare(found, probesOf(some, places), undefined, (r) => heights.push(...r.heights));
    if (crew.stopped) return null;
    const reach = reachOf(heights, some);
    const matches = [];
    await compare(found, pairsOf(some, places, { ground: reach.ground }), reach, (r, part) => {
      if (trusted(r)) matches.push({ a: r.a, b: r.b, list: r.list });
      onProgress("match", 0.4 + 0.35 * part, trusted(r) ? { pair: [good[r.a], good[r.b]] } : undefined);
    });
    if (crew.stopped) return null;
    if (matches.length < good.length / 2) throw new Error("Las fotos casi no se repiten entre sí: hace falta que una cubra buena parte de la otra.");
    // Mientras se ajustan, la tarjeta y los demás hilos van abriendo las que no traen GPS.
    if (loose.length) peekLoose();
    const out = await crew.one({ task: "arrange", threads: helping, photos: some, seen: found.map(({ count, x, y }) => ({ count, x, y })), pairs: matches, model }, (part) => onProgress("adjust", 0.75 + 0.25 * part));
    if (crew.stopped) return null;
    const alone = { out, seen: found, owners: good.map((i) => ({ id: photos[i].id, by: list[i].by, speed: list[i].speed, tall: list[i].height })) };
    const { out: made, seen: all, owners } = (loose.length && (await addLoose(alone, { some, matches, model, compare }))) || alone;
    if (crew.stopped) return null;
    const { end, level } = upright(made, owners);
    const placed = new Map();
    owners.forEach(({ id, by, speed, tall }, k) => {
      if (end.joined[k] && end.views[k] >= 40) placed.set(id, { pose: end.poses[k], by, speed, tall, lens: end.lenses[end.camera[k]], views: end.views[k], loose: end.camera[k] === 1 });
    });
    // El color de cada punto es el de la primera foto que lo ve.
    const color = new Uint8Array(end.points.length);
    for (let p = 0; p + 1 < end.start.length; p += 1) color.set(all[end.photo[end.start[p]]].color.subarray(end.feature[end.start[p]] * 3, end.feature[end.start[p]] * 3 + 3), p * 3);
    return { photos: placed, lens: end.lenses[0], origin, level, error: end.error * main.by, cloud: { points: end.points, color, start: end.start, seenBy: Array.from(end.photo, (k) => owners[k].id) } };
  };

  /** Pone a nivel cámaras y puntos con los ángulos del gimbal; el sitio y el tamaño siguen siendo los del GPS. */
  function upright(out, owners) {
    const byId = new Map(photos.map((p, i) => [p.id, { camera: p.camera, time: p.info?.taken ?? i * 3, model: p.info?.model }]));
    const known = owners.map(({ id }, k) => ({ pose: out.poses[k], ...byId.get(id), ok: out.joined[k] && byId.has(id) })).filter((p) => p.ok);
    const level = levelOf(known.map(({ pose, camera, time }) => ({ pose, time, yaw: camera.yaw, pitch: camera.pitch })), known[0]?.model);
    if (!level) return { end: out, level };
    const center = [0, 1, 2].map((k) => known.reduce((s, p) => s + p.pose.C[k], 0) / known.length);
    return { end: { ...out, ...turned(out, uprightTurn(level.up), center) }, level };
  }

  /** Lo que cada foto sin GPS deja ver sin saber dónde se tomó, según se va teniendo; null si no se pudo abrir. */
  const peeked = [];
  function peekLoose() {
    const [width, height] = [loose[0].info.width, loose[0].info.height];
    const by = Math.max(1, Math.floor(width / WORK_WIDTH));
    const ready = [];
    loose.forEach((_, i) => (peeked[i] = new Promise((ok) => (ready[i] = ok))));
    crew.all(loose.length, (i) => ({ task: "peek", file: loose[i].file, by, width, height }), (result, i) => ready[i](result), Math.ceil((crew.size * 2) / 3));
  }

  /** Ubica las fotos sin GPS y ajusta todas juntas otra vez. Da null si ninguna se pudo ubicar. */
  async function addLoose({ out, seen, owners }, { some, matches, model, compare }) {
    const say = (step, part) => tell(step, share + (1 - share) * part);
    const [width, height] = [loose[0].info.width, loose[0].info.height];
    const by = Math.max(1, Math.floor(width / WORK_WIDTH));
    const [w, h] = [Math.floor(width / by), Math.floor(height / by)];
    const landmarks = landmarksOf(out, seen);
    const spots = new Array(loose.length).fill(null);
    let done = 0;
    const look = (which, pitches) =>
      crew.all(
        which.length,
        async (k) => {
          const opened = await peeked[which[k]];
          peeked[which[k]] = null;
          return { task: "locate", opened, by, width, height, landmarks, pitches: pitches(which[k]), key: `captura ${which[k]}` };
        },
        (result, k) => {
          spots[which[k]] = result;
          done += 1;
          say("locate", 0.55 * (done / loose.length));
        },
      );
    // Unas pocas primero, con todas las inclinaciones. En un video la cámara casi no cambia: a las demás les basta la de la más cercana.
    const every = Math.ceil(loose.length / 8);
    const first = loose.map((_, i) => i).filter((i) => i % every === 0);
    await look(first, () => PITCHES);
    const known = first.filter((i) => spots[i]);
    if (!known.length || crew.stopped) return null;
    const closest = (i) => known.reduce((best, j) => (Math.abs(j - i) < Math.abs(best - i) ? j : best));
    await look(loose.map((_, i) => i).filter((i) => i % every), (i) => [anglesOf(spots[closest(i)].pose).pitch]);
    if (crew.stopped) return null;
    const found = loose.map((_, i) => i).filter((i) => spots[i]);
    const focal = found.map((i) => spots[i].lens[0]).sort((a, b) => a - b)[found.length >> 1];
    const lens = Float64Array.of(focal, w / 2, h / 2, 0, 0, 0, 0);
    // Todas parten de donde ya se sabe que están.
    const at = (f, pose, own) => ({ ...f, plain: { ...f.plain, pose, lens: own }, down: f.down && { ...f.down, pose: { ...f.down.pose, C: pose.C } } });
    const photosNow = [...some.map((q, k) => ({ ...q, pose: out.poses[k] })), ...found.map((i) => ({ center: Array.from(spots[i].pose.C), width: w, height: h, focal, pose: spots[i].pose, video: true }))];
    const all = [...seen.map((f, k) => at(f, out.poses[k], out.lenses[0])), ...found.map((i) => at(spots[i].seen, spots[i].pose, lens))];
    const tall = Float64Array.from({ length: out.points.length / 3 }, (_, i) => out.points[i * 3 + 2]).sort();
    const level = (p) => tall[Math.floor((tall.length - 1) * p)];
    const reach = { ground: level(0.5), low: level(0.02) - 3, high: level(0.98) + 3, band: 80 };
    const pairs = pairsOf(photosNow, photosNow.map((p) => p.pose), { ground: reach.ground, most: 8, others: 12 }).filter(([a, b]) => Math.max(a, b) >= seen.length);
    const more = [];
    await compare(all, pairs, reach, (r, part) => {
      if (trusted(r)) more.push({ a: r.a, b: r.b, list: r.list });
      say("relate", 0.55 + 0.25 * part);
    });
    if (crew.stopped) return null;
    const job = { task: "arrange", threads: helping, photos: photosNow, seen: all.map(({ count, x, y }) => ({ count, x, y })), pairs: [...matches, ...more], model, lenses: [out.lenses[0], lens] };
    const end = await crew.one(job, (part) => say("again", 0.8 + 0.2 * part));
    if (crew.stopped) return null;
    // Las capturas no pueden dañar lo que ya estaba bien.
    const joined = (o) => o.joined.subarray(0, seen.length).reduce((s, v) => s + v, 0);
    if (joined(end) < joined(out) || end.error > out.error * 1.5 + 0.2) return null;
    return { out: end, seen: all, owners: [...owners, ...found.map((i) => ({ id: loose[i].id, by, speed: null, tall: h }))] };
  }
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
  const { photos } = aligned;
  const byTarget = new Map();
  for (const r of readings) if (photos.has(r.photoId)) byTarget.set(r.target, [...(byTarget.get(r.target) ?? []), r]);
  const out = new Map();
  for (const [target, list] of byTarget) {
    const rows = list.map((r) => {
      const photo = photos.get(r.photoId);
      const { by, lens } = photo;
      return [poseAtRow(photo, r.y / by), r.x / by, r.y / by, 1, lens, r];
    });
    const fits = (place) =>
      rows.filter(([pose, u, v, , lens]) => {
        const p = project(pose, lens, place);
        return p && Math.hypot(p[0] - u, p[1] - v) < FITS;
      });
    // Cada par de fotos propone un sitio y gana el que más lecturas aprueban: una mala no lo mueve.
    let best = [];
    for (let i = 0; i < rows.length; i += 1) {
      for (let j = i + 1; j < rows.length && j < i + 12; j += 1) {
        const place = intersect([rows[i], rows[j]]);
        const agree = place ? fits(place) : [];
        if (agree.length > best.length) best = agree;
      }
    }
    if (best.length < 2 || best.length < rows.length / 2) continue;
    const place = intersect(best);
    if (!place) continue;
    const sizes = best.filter((b) => b[5].center).map(([pose, , , , lens, r]) => ((r.center.a / photos.get(r.photoId).by) * depth(pose, place)) / lens[0]).sort((a, b) => a - b);
    out.set(target, { place, size: sizes[sizes.length >> 1] ?? null, agree: new Set(best.map((b) => b[5].id)) });
  }
  return out;
}

const depth = ({ R, C }, [x, y, z]) => R[6] * (x - C[0]) + R[7] * (y - C[1]) + R[8] * (z - C[2]);

/**
 * Dónde sale un sitio en una foto, en píxeles de la original: {x, y, radius} o null si queda fuera o si el círculo se ve de menos
 * de `least` píxeles de radio.
 */
export function whereIn(aligned, photo, { place, size }, least = 3.5) {
  const entry = aligned.photos.get(photo.id);
  const p = entry && projectMoving(entry, place);
  if (!p) return null;
  const [x, y] = [p[0] * entry.by, p[1] * entry.by];
  const radius = ((size ?? 0.04) * entry.lens[0] * entry.by) / depth(entry.pose, place);
  const edge = radius * 3.6;
  if (x < edge || y < edge || x > photo.info.width - edge || y > photo.info.height - edge || radius < least) return null;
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
  const { pose, lens } = aligned.photos.get(photo.id);
  const { points, start, seenBy } = aligned.cloud;
  const [u, v] = project(pose, lens, place);
  const far = depth(pose, place);
  // Hacia el blanco, para saltar sin más cuentas lo que queda lejos de ese rayo.
  const { C } = pose;
  const long = Math.hypot(place[0] - C[0], place[1] - C[1], place[2] - C[2]);
  const [dx, dy, dz] = [0, 1, 2].map((k) => (place[k] - C[k]) / long);
  const wide = (120 / lens[0]) ** 2;
  const out = [0, 0];
  let before = 0;
  const own = [];
  for (let p = 0; p * 3 < points.length; p += 1) {
    const [x, y, z] = [points[p * 3] - C[0], points[p * 3 + 1] - C[1], points[p * 3 + 2] - C[2]];
    const along = x * dx + y * dy + z * dz;
    if (along <= 0 || x * x + y * y + z * z > along * along * (1 + wide)) continue;
    const at = [points[p * 3], points[p * 3 + 1], points[p * 3 + 2]];
    if (!project(pose, lens, at, out) || Math.hypot(out[0] - u, out[1] - v) > 60) continue;
    // Lo tapa si queda por delante y a la altura del rayo. En una foto inclinada, el mismo techo del blanco también tiene partes más
    // cerca de la cámara, pero quedan por debajo.
    const front = depth(pose, at) < far - 1 && at[2] - place[2] > (long - along) * -dz * 0.5;
    if (front) before += 1;
    for (let o = start[p]; o < start[p + 1]; o += 1) if (seenBy[o] === photo.id) own.push(front);
  }
  return own.length >= 2 ? own.filter(Boolean).length > own.length / 2 : before >= 3;
}

/** En las fotos sin GPS el blanco casi siempre sale muy chiquito para leerlo; con este radio (px) todavía se distingue. */
const SMALLEST = 1.5;

/**
 * El sitio posible de cada blanco en las fotos que no traían GPS, para confirmarlo a mano: [{photo, target, x, y, radius}]. Deja
 * fuera los que quedan tapados y los que ya tienen lectura (`has(photoId, target)`).
 */
export function possibleTargets(aligned, photos, targets, has) {
  const out = [];
  for (const photo of photos) {
    if (!aligned.photos.get(photo.id)?.loose) continue;
    for (const [target, spot] of targets) {
      const at = has(photo.id, target) ? null : whereIn(aligned, photo, spot, SMALLEST);
      if (at && !isHidden(aligned, { photo, target }, targets)) out.push({ photo, target, ...at });
    }
  }
  return out;
}

/**
 * Dónde estaba el dron en cada foto y hacia dónde miraba: [{photo, lat, lon, altitude (m sobre el despegue), yaw, pitch, roll
 * (grados), loose (true si la foto no lo decía)}].
 */
export function camerasOf(aligned, photos) {
  const [lat, lon] = aligned.origin;
  const [east, north] = metresPerDegree(lat);
  return photos
    .filter((p) => aligned.photos.has(p.id))
    .map((photo) => {
      const { pose, loose } = aligned.photos.get(photo.id);
      const [x, y, altitude] = pose.C;
      return { photo, lat: lat + y / north, lon: lon + x / east, altitude, ...anglesOf(pose), loose };
    });
}

/**
 * Las cámaras en un CSV. La altura es sobre el despegue; yaw, desde el norte hacia el este; pitch, -90 hacia abajo y 0 al
 * horizonte. Lleva la carpeta, porque los cuadros de dos videos se llaman igual.
 */
export function toCamerasCsv(cameras) {
  const quote = (v) => (/[",\n]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v);
  const lines = cameras.map(({ photo, lat, lon, altitude, yaw, pitch, roll, loose }) =>
    [quote(photo.name), quote(photo.folder ?? ""), lat.toFixed(8), lon.toFixed(8), altitude.toFixed(3), yaw.toFixed(2), pitch.toFixed(2), roll.toFixed(2), loose ? "no" : "si"].join(","),
  );
  return ["photo,folder,lat,lon,altitude,yaw,pitch,roll,gps", ...lines].join("\n") + "\n";
}

/** Busca esos sitios en las fotos originales: a cada uno le añade {found, crop, code}. */
export const lookFor = (missing, { inverted, clockwise, onProgress }) => visit(missing, { task: "look", inverted, clockwise }, onProgress);

/** Recorta la foto alrededor de cada sitio, para enseñarlo: a cada uno le añade {crop}. */
export const showSpots = (spots, { onProgress } = {}) => visit(spots, { task: "show" }, onProgress);

/** Manda a los hilos los sitios de cada foto y a cada uno le añade lo que contesten. */
function visit(missing, task, onProgress = () => {}) {
  const byPhoto = [...new Set(missing.map((m) => m.photo))].map((photo) => missing.filter((m) => m.photo === photo));
  const crew = createCrew(Math.max(1, Math.min((navigator.hardwareConcurrency || 4) - 2, 6)));
  let done = 0;
  const promise = crew
    .all(
      byPhoto.length,
      (i) => ({ ...task, file: byPhoto[i][0].photo.file, spots: byPhoto[i].map(({ target, x, y, radius }) => ({ target, x, y, radius })) }),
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
