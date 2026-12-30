// De las fotos del vuelo al modelo 3D, todo en este navegador: lee dónde se tomó cada una, las alinea (gcp-align.js) y hace la
// malla con textura (dense-worker.js). También usa las capturas de un video, aunque no traigan posición: son las que ven las paredes.
import { MINI_4_PRO, PhotoCoverage } from "./planner.js?v=20261229e";
import { HEAD_BYTES, jpegInfo, photoCamera, pngInfo } from "./gcp-photos.js?v=20261229g";
import { metresPerDegree } from "./geodesy.js?v=20261227g";
import { alignable, alignPhotos, unplaced } from "./gcp-align.js?v=20261229g";

/** Con menos no sale un modelo que sirva. */
export const LEAST_PHOTOS = 5;
/** La parte de la barra que se lleva la alineación. */
export const ALIGNING = 0.35;

async function readPhoto(file, id) {
  try {
    const head = await file.slice(0, HEAD_BYTES).arrayBuffer();
    const info = jpegInfo(head) ?? pngInfo(head);
    const camera = photoCamera(info, info && PhotoCoverage.fromXmp(info.xmp), MINI_4_PRO.focalLengthMm / MINI_4_PRO.sensorWidthMm);
    return { id, name: file.name, file, info, camera };
  } catch {
    return { id, name: file.name, file, info: null, camera: null };
  }
}

/** Lo que necesita dense-worker.js, sacado de la alineación. Cada foto lleva su lente: el del video no es el de las fotos. */
export function denseJob(photos, { photos: placed, cloud }) {
  const use = photos.filter((p) => placed.has(p.id));
  const at = new Map(use.map((p, i) => [p.id, i]));
  const start = [0];
  const photo = [];
  for (let p = 0; p + 1 < cloud.start.length; p += 1) {
    for (let o = cloud.start[p]; o < cloud.start[p + 1]; o += 1) if (at.has(cloud.seenBy[o])) photo.push(at.get(cloud.seenBy[o]));
    start.push(photo.length);
  }
  return {
    files: use.map((p) => p.file),
    poses: use.map((p) => ({ R: Array.from(placed.get(p.id).pose.R), C: Array.from(placed.get(p.id).pose.C) })),
    cameras: use.map((p) => {
      const { lens, by, loose, speed } = placed.get(p.id);
      const { width, height } = p.camera ?? p.info;
      return { lens: Array.from(lens), size: [Math.floor(width / by), Math.floor(height / by)], by, loose: Boolean(loose), speed: speed ?? null };
    }),
    cloud: { points: cloud.points, start, photo, color: cloud.color },
  };
}

/** Dónde se tomó cada foto, para dibujar el vuelo: [{x (metros al este de la primera), y (al norte), yaw}]. */
export function flownFrom(photos) {
  const from = photos[0].camera.position;
  const [east, north] = metresPerDegree(from[0]);
  return photos.map(({ camera: { position, yaw } }) => ({ x: (position[1] - from[1]) * east, y: (position[0] - from[0]) * north, yaw }));
}

/** Lo que da una pasada: con `again` se hace otra parte del mismo trabajo sin alinear las fotos otra vez. */
async function align(files, { onProgress, halted, started, stopped }) {
  const photos = [];
  for (let i = 0; i < files.length && !stopped(); i += 16) {
    onProgress("look", 0.02 * (i / files.length));
    photos.push(...(await Promise.all(files.slice(i, i + 16).map((f, k) => readPhoto(f, i + k)))));
  }
  if (stopped()) return null;
  const usable = alignable(photos);
  if (usable.length < LEAST_PHOTOS) throw new Error(usable.length ? "Hacen falta por lo menos " + LEAST_PHOTOS + " fotos del dron con su posición." : "Estas fotos no traen la posición del dron. Usa las JPG como salen de la tarjeta.");
  const loose = unplaced(photos);
  onProgress("detail", 0.02, { photos: flownFrom(usable) });
  const aligning = alignPhotos(usable, { loose, onProgress: (step, part, what) => onProgress(step, 0.02 + (ALIGNING - 0.02) * part, what) });
  started(aligning);
  const aligned = await Promise.race([aligning.promise, halted]);
  if (!aligned || stopped()) return null;
  if (aligned.photos.size < 3) throw new Error("Las fotos casi no se repiten entre sí: hace falta que una cubra buena parte de la otra.");
  return { job: denseJob([...usable, ...loose], aligned), origin: aligned.origin, latitude: usable[0].camera.position[0], used: aligned.photos.size, total: files.length };
}

/** Solo la alineación, para quien hace otra cosa con las fotos (el splat): {promise, stop()}. La promesa da {job, ...}, o null si se detuvo. */
export function placePhotos(files, { onProgress = () => {} } = {}) {
  let stopped = false;
  let aligning = null;
  let quit;
  const halted = new Promise((ok) => (quit = () => ok(null)));
  const stop = () => {
    stopped = true;
    aligning?.stop();
    quit();
  };
  return { promise: align(files, { onProgress, halted, started: (a) => (aligning = a), stopped: () => stopped }), stop };
}

/**
 * {promise, stop()}. La promesa da {blob (GLB), tops (sus alturas desde arriba, antes de aligerarlo: el mapa de roof-outline.js), info, origin ([lat, lon] de su punto 0, 0), latitude, used, total, again}, o null si se
 * detuvo. Con `again` (el de otra pasada) no hacen falta los archivos ni se alinea otra vez. `area`: el polígono [[x, y], ...] de lo único que se quiere, en los metros
 * del GLB; `faces`: cuántos triángulos. `onProgress(paso (de model-steps.js), parte de 0 a 1, qué)`: `qué` puede traer {photos} (dónde se
 * tomó cada una), {read} (la que ya se miró), {pair} (dos que ven lo mismo) o {job} (lo que se le da a dense-worker.js, con la nube de puntos).
 */
export function modelFromPhotos(files, { onProgress = () => {}, again = null, area, faces } = {}) {
  let stopped = false;
  let aligning = null;
  let worker = null;
  let quit;
  /** Al detener, los hilos se apagan sin contestar: lo que se esperaba de ellos se da por terminado. */
  const halted = new Promise((ok) => (quit = () => ok(null)));
  const run = async () => {
    const adapter = await navigator.gpu?.requestAdapter().catch(() => null);
    if (!adapter || adapter.info?.isFallbackAdapter) throw new Error("Este navegador no deja usar la tarjeta gráfica (WebGPU). Prueba con Chrome o Edge al día, en una computadora.");
    const placed = again ?? (await align(files, { onProgress, halted, started: (a) => (aligning = a), stopped: () => stopped }));
    if (!placed || stopped) return null;
    const before = again ? 0 : ALIGNING;
    onProgress("measure", before, { job: placed.job });
    const made = new Promise((ok, no) => {
      worker = new Worker(new URL("./dense-worker.js?v=20261229h", import.meta.url), { type: "module" });
      worker.onmessage = ({ data }) => {
        if (data.type === "progress") onProgress(data.step, before + (1 - before) * data.part);
        else if (data.type === "error") no(new Error(data.message));
        else ok(data);
      };
      worker.onerror = (event) => no(new Error(event.message || "Un hilo se cayó."));
      worker.postMessage({ ...placed.job, area, faces });
    });
    const done = await Promise.race([made, halted]);
    return done && { ...done, ...placed, again: placed };
  };
  const stop = () => {
    stopped = true;
    aligning?.stop();
    worker?.terminate();
    quit();
  };
  return { promise: run().finally(() => worker?.terminate()), stop };
}
