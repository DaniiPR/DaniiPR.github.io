// Las partes pesadas de alinear las fotos, en otros hilos: leer los puntos de cada foto, comparar dos fotos, ajustar todas y
// buscar un blanco donde debería estar. El orden lo lleva gcp-align.js.
import { findFeatures } from "./align-features.js?v=20261227e";
import { locate, lookAlikes } from "./align-locate.js?v=20261227e";
import { arrange, comparePhotos, comparePhotosWith, createShare, heightsOf, readFeatures, trusted } from "./align.js?v=20261227e";
import { centerNear, detectTargets } from "./cct.js?v=20261226a";
import { cardOver } from "./card-port.js?v=20261227e";
import { cropAround, openPhoto } from "./photo-pixels.js?v=20261227g";

/** La foto reducida `by` veces, promediando: así el píxel (x, y) de la grande es exactamente (x / by, y / by) de esta. */
function shrink(gray, width, height, by) {
  const [w, h] = [Math.floor(width / by), Math.floor(height / by)];
  if (by === 1) return gray;
  const out = new Uint8Array(w * h);
  const sum = new Uint32Array(w);
  for (let y = 0; y < h; y += 1) {
    sum.fill(0);
    for (let j = 0; j < by; j += 1) {
      let at = (y * by + j) * width;
      for (let x = 0; x < w; x += 1) for (let i = 0; i < by; i += 1) sum[x] += gray[at++];
    }
    for (let x = 0; x < w; x += 1) out[y * w + x] = (sum[x] + ((by * by) >> 1)) / (by * by);
  }
  return out;
}

/** El color de cada punto, para la nube. */
async function colorsAt(photo, width, height, seen) {
  if (photo.colors) {
    const spots = new Float32Array(seen.count * 2);
    for (let i = 0; i < seen.count; i += 1) spots.set([seen.x[i] * seen.shrunk, seen.y[i] * seen.shrunk], i * 2);
    return photo.colors(spots);
  }
  const [w, h] = [Math.round(width / 4), Math.round(height / 4)];
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(photo.source, 0, 0, w, h);
  const { data } = ctx.getImageData(0, 0, w, h);
  const out = new Uint8Array(seen.count * 3);
  for (let i = 0; i < seen.count; i += 1) {
    const x = Math.min(w - 1, Math.max(0, Math.floor(seen.x[i] * seen.shrunk / 4)));
    const y = Math.min(h - 1, Math.max(0, Math.floor(seen.y[i] * seen.shrunk / 4)));
    out.set(data.subarray((y * w + x) * 4, (y * w + x) * 4 + 3), i * 3);
  }
  return out;
}

/** La tarjeta gráfica, si la hay. Si falla con una foto, sigue el procesador. */
let card = null;
const first = (fast, slow) => async (...given) => {
  if (card) {
    try {
      return await fast(...given);
    } catch (error) {
      console.warn(error);
    }
  }
  return slow(...given);
};
const alike = first((...given) => card.lookAlikes(...given), lookAlikes);

/** Los puntos de una foto. Con `key` se quedan también en la tarjeta, para compararla allá con las demás. */
async function features(gray, width, height, pose, lens, key, ready) {
  let seen = null;
  if (card) {
    try {
      seen = await readFeatures(gray, width, height, pose, lens, Object.assign((...given) => card.find(...given), { warped: card.warped }), ready);
    } catch (error) {
      console.warn(error);
    }
  }
  seen ??= await readFeatures(gray, width, height, pose, lens, findFeatures, { down: ready?.down });
  for (const name of ["plain", "down"]) if (seen[name]) seen[name].key = `${key} ${name}`;
  if (card) await Promise.all([seen.plain, seen.down].map((f) => f && card.keep(f.key, f))).catch((error) => console.warn(error));
  return seen;
}

let share = null;
/** Otro hilo como este, para el ajuste. */
function helper() {
  const worker = new Worker(new URL("./align-worker.js?v=20261227g", import.meta.url), { type: "module" });
  const ask = (job) =>
    new Promise((ok, no) => {
      worker.onmessage = ({ data }) => ("error" in data ? no(new Error(data.error)) : ok(data.result));
      worker.onerror = (event) => {
        event.preventDefault();
        no(new Error(event.message || "Un hilo se cayó."));
      };
      worker.postMessage({ task: "share", ...job });
    });
  return { ask, stop: () => worker.terminate() };
}

const jobs = {
  async read({ file, by, width, height, pose, lens, key }) {
    const photo = await openPhoto(file);
    try {
      if (photo.width !== width || photo.height !== height) throw new Error("la foto no mide lo que dice");
      const gray = shrink(await photo.gray(), width, height, by);
      const seen = await features(gray, Math.floor(width / by), Math.floor(height / by), pose, lens, key);
      seen.color = await colorsAt(photo, width, height, { ...seen, shrunk: by });
      return seen;
    } finally {
      photo.close();
    }
  },
  /**
   * Con `reach` compara buscando a esas alturas. Sin él son pares de prueba, y da las alturas que salen. Con `onCard` las firmas
   * están en la tarjeta y no vienen en `seen`.
   */
  compare({ a, others, focal, reach, onCard }) {
    return Promise.all(
      others.map(async ({ seen, ...rest }) => {
        const found = onCard ? await comparePhotosWith(card.match, a, seen, focal, reach) : comparePhotos(a, seen, focal, reach);
        return { ...rest, ...found, heights: !reach && trusted(found) ? heightsOf(a, seen, found.list) : [] };
      }),
    );
  },
  async arrange({ task, threads = 1, ...work }) {
    const helpers = threads > 1 ? Array.from({ length: threads }, helper) : [];
    try {
      return await arrange({ ...work, helpers: helpers.map((h) => h.ask), progress: (part) => self.postMessage({ progress: part }) });
    } finally {
      for (const h of helpers) h.stop();
    }
  },
  /** Una parte de los puntos del ajuste, que este hilo guarda de un paso al otro (ver createShare). */
  share({ step, share: given, poses, lens, damp, moved }) {
    if (step === "open") share = createShare(given);
    else if (step === "cost") return share.cost(poses, lens);
    else if (step === "gather") return share.gather(poses, lens, damp);
    else if (step === "move") return share.move(moved, poses, lens);
    else if (step === "accept") share.accept();
    else return share.points();
    return null;
  },
  /** De dónde se tomó una foto sin GPS, y sus detalles: {pose, lens, inside, pitch, seen} o null si no se sabe. */
  async locate({ file, by, width, height, landmarks, pitches, key }) {
    const photo = await openPhoto(file);
    try {
      if (photo.width !== width || photo.height !== height) throw new Error("la foto no mide lo que dice");
      const [w, h] = [Math.floor(width / by), Math.floor(height / by)];
      const gray = shrink(await photo.gray(), width, height, by);
      // Los puntos de la foto derecha no dependen de dónde estaba: se van buscando.
      const plain = card?.find(gray, w, h);
      plain?.catch(() => {});
      const place = (find) => locate(gray, w, h, landmarks, find, { pitches, alike });
      const spot = await (card ? place(Object.assign((...given) => card.find(...given), { warped: card.warped })).catch(() => place(findFeatures)) : place(findFeatures));
      if (!spot) return null;
      const { down, ...found } = spot;
      const seen = await features(gray, w, h, found.pose, found.lens, key, { plain, down });
      seen.color = await colorsAt(photo, width, height, { ...seen, shrunk: by });
      return { ...found, seen };
    } finally {
      photo.close();
    }
  },
  /** Un recorte de cada sitio, con bastante alrededor para reconocerlo: [{crop}]. */
  async show({ file, spots }) {
    const photo = await openPhoto(file);
    try {
      const out = [];
      for (const { x, y, radius } of spots) out.push({ crop: await cropAround(photo, { x, y, center: { a: Math.max(9, radius * 2.5) } }) });
      return out;
    } finally {
      photo.close();
    }
  },
  /** Mira en la foto cada sitio donde debería haber un blanco: {found: {x, y, center} o null, crop}. */
  async look({ file, spots, inverted, clockwise }) {
    const photo = await openPhoto(file);
    try {
      const out = [];
      for (const { target, x, y, radius } of spots) {
        const side = Math.min(photo.width, photo.height, Math.max(200, Math.round(radius * 16)));
        const x0 = Math.round(Math.min(Math.max(0, x - side / 2), photo.width - side));
        const y0 = Math.round(Math.min(Math.max(0, y - side / 2), photo.height - side));
        const gray = await photo.gray(x0, y0, side, side);
        const near = (r, reach) => r && Math.hypot(r.x + x0 - x, r.y + y0 - y) <= reach && Math.abs(Math.log(r.center.a / radius)) < 0.4;
        const reach = Math.max(6, radius * 0.5);
        const doubtful = [];
        const read = detectTargets(gray.slice(), side, side, { inverted, clockwise, doubtful });
        // Primero, si el código se lee o casi; si no, basta con un círculo limpio del tamaño que toca, en su sitio.
        const code = [...read.filter((r) => r.target === target), ...doubtful.filter((r) => r.guess === target)].find((r) => near(r, reach * 2));
        const dot = code ?? centerNear(gray, side, side, x - x0, y - y0, { inverted });
        const found = code || near(dot, reach) ? { x: dot.x + x0, y: dot.y + y0, center: dot.center, ring: dot.ring ?? null, axes: dot.axes ?? null } : null;
        out.push({ target, found, code: Boolean(code), crop: found && (await cropAround(photo, found)) });
      }
      return out;
    } finally {
      photo.close();
    }
  },
};

self.addEventListener("message", async ({ data }) => {
  if (data.task === "card") {
    card = cardOver(data.port);
    return;
  }
  try {
    const result = await jobs[data.task](data);
    self.postMessage({ result }, result?.S ? [result.S.buffer, result.rhs.buffer] : []);
  } catch (error) {
    console.error(error);
    self.postMessage({ error: error?.message || String(error) });
  }
});
