// De las fotos del vuelo al modelo 3D, todo en este navegador: lee dónde se tomó cada una, las alinea (gcp-align.js) y hace la
// malla con textura (dense-worker.js).
import { MINI_4_PRO, PhotoCoverage } from "./planner.js?v=20261226a";
import { HEAD_BYTES, jpegInfo, photoCamera } from "./gcp-photos.js?v=20261226b";
import { alignable, alignPhotos } from "./gcp-align.js?v=20261226c";

/** Con menos no sale un modelo que sirva. */
export const LEAST_PHOTOS = 5;
/** La parte de la barra que se lleva la alineación. */
const ALIGNING = 0.55;

async function readPhoto(file, id) {
  try {
    const info = jpegInfo(await file.slice(0, HEAD_BYTES).arrayBuffer());
    const camera = photoCamera(info, info && PhotoCoverage.fromXmp(info.xmp), MINI_4_PRO.focalLengthMm / MINI_4_PRO.sensorWidthMm);
    return { id, name: file.name, file, info, camera };
  } catch {
    return { id, name: file.name, file, info: null, camera: null };
  }
}

/** Lo que necesita dense-worker.js, sacado de la alineación. */
export function denseJob(photos, { photos: placed, lens, cloud }) {
  const use = photos.filter((p) => placed.has(p.id));
  const at = new Map(use.map((p, i) => [p.id, i]));
  const { by } = placed.get(use[0].id);
  const start = [0];
  const photo = [];
  for (let p = 0; p + 1 < cloud.start.length; p += 1) {
    for (let o = cloud.start[p]; o < cloud.start[p + 1]; o += 1) if (at.has(cloud.seenBy[o])) photo.push(at.get(cloud.seenBy[o]));
    start.push(photo.length);
  }
  return {
    files: use.map((p) => p.file),
    poses: use.map((p) => ({ R: Array.from(placed.get(p.id).pose.R), C: Array.from(placed.get(p.id).pose.C) })),
    dims: [Math.floor(use[0].camera.width / by), Math.floor(use[0].camera.height / by)],
    lens: Array.from(lens),
    cloud: { points: cloud.points, start, photo },
  };
}

/** {promise, stop()}. La promesa da {blob (GLB), info, latitude, used, total}, o null si se detuvo. */
export function modelFromPhotos(files, { onProgress = () => {} } = {}) {
  let stopped = false;
  let aligning = null;
  let worker = null;
  let quit;
  /** Al detener, los hilos se apagan sin contestar: lo que se esperaba de ellos se da por terminado. */
  const halted = new Promise((ok) => (quit = () => ok(null)));
  const run = async () => {
    const adapter = await navigator.gpu?.requestAdapter().catch(() => null);
    if (!adapter || adapter.info?.isFallbackAdapter) throw new Error("Este navegador no deja usar la tarjeta gráfica (WebGPU). Prueba con Chrome o Edge al día, en una computadora.");
    const photos = [];
    for (let i = 0; i < files.length && !stopped; i += 16) {
      onProgress("Mirando las fotos", 0.02 * (i / files.length));
      photos.push(...(await Promise.all(files.slice(i, i + 16).map((f, k) => readPhoto(f, i + k)))));
    }
    if (stopped) return null;
    const usable = alignable(photos);
    if (usable.length < LEAST_PHOTOS) throw new Error(usable.length ? "Hacen falta por lo menos " + LEAST_PHOTOS + " fotos del dron con su posición." : "Estas fotos no traen la posición del dron. Usa las JPG como salen de la tarjeta.");
    aligning = alignPhotos(usable, { onProgress: (text, part) => onProgress(text, 0.02 + (ALIGNING - 0.02) * part) });
    const aligned = await Promise.race([aligning.promise, halted]);
    if (!aligned || stopped) return null;
    if (aligned.photos.size < 3) throw new Error("Las fotos casi no se repiten entre sí: hace falta que una cubra buena parte de la otra.");
    const made = new Promise((ok, no) => {
      worker = new Worker(new URL("./dense-worker.js?v=20261226c", import.meta.url), { type: "module" });
      worker.onmessage = ({ data }) => {
        if (data.type === "progress") onProgress(data.text, ALIGNING + (1 - ALIGNING) * data.part);
        else if (data.type === "error") no(new Error(data.message));
        else ok(data);
      };
      worker.onerror = (event) => no(new Error(event.message || "Un hilo se cayó."));
      worker.postMessage(denseJob(usable, aligned));
    });
    const done = await Promise.race([made, halted]);
    return done && { ...done, latitude: usable[0].camera.position[0], used: aligned.photos.size, total: files.length };
  };
  const stop = () => {
    stopped = true;
    aligning?.stop();
    worker?.terminate();
    quit();
  };
  return { promise: run().finally(() => worker?.terminate()), stop };
}
