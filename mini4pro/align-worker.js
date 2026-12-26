// Las partes pesadas de alinear las fotos, en otros hilos: leer los puntos de cada foto, comparar dos fotos, ajustar todas y
// buscar un blanco donde debería estar. El orden lo lleva gcp-align.js.
import { findFeatures } from "./align-features.js?v=20261226b";
import { locate } from "./align-locate.js?v=20261226d";
import { arrange, comparePhotos, heightsOf, readFeatures, trusted } from "./align.js?v=20261226d";
import { centerNear, detectTargets } from "./cct.js?v=20261226a";
import { cropAround, openPhoto } from "./photo-pixels.js?v=20261226b";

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
function colorsAt(source, width, height, seen) {
  const [w, h] = [Math.round(width / 4), Math.round(height / 4)];
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(source, 0, 0, w, h);
  const { data } = ctx.getImageData(0, 0, w, h);
  const out = new Uint8Array(seen.count * 3);
  for (let i = 0; i < seen.count; i += 1) {
    const x = Math.min(w - 1, Math.max(0, Math.floor(seen.x[i] * seen.shrunk / 4)));
    const y = Math.min(h - 1, Math.max(0, Math.floor(seen.y[i] * seen.shrunk / 4)));
    out.set(data.subarray((y * w + x) * 4, (y * w + x) * 4 + 3), i * 3);
  }
  return out;
}

const jobs = {
  async read({ file, by, width, height, pose, lens }) {
    const photo = await openPhoto(file);
    try {
      if (photo.width !== width || photo.height !== height) throw new Error("la foto no mide lo que dice");
      const gray = shrink(await photo.gray(), width, height, by);
      const seen = readFeatures(gray, Math.floor(width / by), Math.floor(height / by), pose, lens, findFeatures);
      seen.color = colorsAt(photo.source, width, height, { ...seen, shrunk: by });
      return seen;
    } finally {
      photo.close();
    }
  },
  /** Con `reach` compara buscando a esas alturas. Sin él son pares de prueba, y da las alturas que salen. */
  compare({ a, others, focal, reach }) {
    return others.map(({ seen, ...rest }) => {
      const found = comparePhotos(a, seen, focal, reach);
      return { ...rest, ...found, heights: !reach && trusted(found) ? heightsOf(a, seen, found.list) : [] };
    });
  },
  arrange({ task, ...work }) {
    return arrange({ ...work, progress: (part) => self.postMessage({ progress: part }) });
  },
  /** De dónde se tomó una foto sin GPS, y sus detalles: {pose, lens, inside, pitch, seen} o null si no se sabe. */
  async locate({ file, by, width, height, landmarks, pitches }) {
    const photo = await openPhoto(file);
    try {
      if (photo.width !== width || photo.height !== height) throw new Error("la foto no mide lo que dice");
      const [w, h] = [Math.floor(width / by), Math.floor(height / by)];
      const gray = shrink(await photo.gray(), width, height, by);
      const found = locate(gray, w, h, landmarks, findFeatures, { pitches });
      if (!found) return null;
      const seen = readFeatures(gray, w, h, found.pose, found.lens, findFeatures);
      seen.color = colorsAt(photo.source, width, height, { ...seen, shrunk: by });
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
  try {
    self.postMessage({ result: await jobs[data.task](data) });
  } catch (error) {
    console.error(error);
    self.postMessage({ error: error?.message || String(error) });
  }
});
