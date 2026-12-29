// Abre una foto y da sus píxeles en gris sin llenar la memoria. Lo usan los Web Workers que buscan los blancos
// (cct-worker.js) y la ventana de la foto (gcp-app.js).
import { HEAD_BYTES, jpegInfo, pngInfo, unrotatedHead } from "./gcp-photos.js?v=20261227g";

/** Filas que se leen de una vez al pasar a gris: 48 MP a color son 195 MB; así solo hay una franja. */
const STRIP = 256;

/** La foto como la guardó la cámara: si el EXIF pide girarla, se le quita el giro antes de abrirla. */
async function unrotated(file) {
  const head = await file.slice(0, HEAD_BYTES).arrayBuffer();
  if (pngInfo(head)) return new Blob([file], { type: "image/png" });
  const fixed = unrotatedHead(head, jpegInfo(head));
  return fixed ? new Blob([fixed, file.slice(fixed.byteLength)], { type: "image/jpeg" }) : new Blob([file], { type: "image/jpeg" });
}

/**
 * Abre la foto: {source (para dibujarla en un canvas), width, height, gray(x, y, w, h), close()}. En Chrome y Edge
 * se lee como viene en el JPEG, con el brillo aparte: ocupa la mitad y no hay que convertir nada.
 */
export async function openPhoto(file) {
  const blob = await unrotated(file);
  const frame = /^image\/(jpeg|png)$/.test(blob.type) ? await openFrame(blob) : null;
  if (frame) return frame;
  const bitmap = await createImageBitmap(blob, { colorSpaceConversion: "none" });
  return {
    source: bitmap,
    width: bitmap.width,
    height: bitmap.height,
    gray: async (x = 0, y = 0, w = bitmap.width, h = bitmap.height) => grayFrom(bitmap, x, y, w, h),
    close: () => bitmap.close(),
  };
}

/**
 * Con WebCodecs, si el navegador lo tiene y da los píxeles como vienen, con el brillo aparte (JPEG) o los tres colores (PNG); si no,
 * null y se abre de la otra manera.
 */
async function openFrame(blob) {
  if (typeof ImageDecoder === "undefined") return null;
  let decoder;
  let frame;
  try {
    decoder = new ImageDecoder({ data: await blob.arrayBuffer(), type: blob.type, colorSpaceConversion: "none" });
    ({ image: frame } = await decoder.decode());
    const { width, height } = frame.visibleRect;
    if (/^(RGB|BGR)[AX]$/.test(frame.format ?? "")) {
      const all = new Uint8Array(frame.allocationSize());
      const [{ offset, stride }] = await frame.copyTo(all);
      const pixels = { all, offset, stride, red: frame.format[0] === "R" ? 0 : 2 };
      return {
        source: frame,
        width,
        height,
        gray: async (x = 0, y = 0, w = width, h = height) => grayOf(pixels, x, y, w, h),
        colors: async (spots) => colorsOf(pixels, width, height, spots),
        small: async () => smallOf(pixels, width, height),
        close: () => frame.close(),
      };
    }
    if (!/^(I4|NV12)/.test(frame.format ?? "") || /P1/.test(frame.format)) throw new Error("sin brillo aparte");
    let planes = null;
    const open = async () => {
      const all = new Uint8Array(frame.allocationSize());
      planes = { all, layout: await frame.copyTo(all) };
      return planes;
    };
    const gray = async (x = 0, y = 0, w = width, h = height) => {
      if (x || y || w !== width || h !== height) return grayFrom(frame, x, y, w, h);
      const { all, layout } = await open();
      const [luma] = layout;
      const out = new Uint8Array(w * h);
      for (let r = 0; r < h; r++) out.set(all.subarray(luma.offset + r * luma.stride, luma.offset + r * luma.stride + w), r * w);
      return out;
    };
    // Pintar la foto en un canvas para sacarle el color ocupa la tarjeta gráfica, y los que la necesitan esperan.
    const colors = async (spots) => colorsIn(planes ?? (await open()), frame.format, width, height, spots);
    return { source: frame, width, height, gray, colors, close: () => frame.close() };
  } catch {
    frame?.close();
    return null;
  } finally {
    decoder?.close();
  }
}

/** Un pedazo en gris de una foto con los tres colores juntos, de a 4 bytes. */
export function grayOf({ all, offset, stride, red }, x, y, w, h) {
  const out = new Uint8Array(w * h);
  for (let r = 0, o = 0; r < h; r += 1) {
    let i = offset + (y + r) * stride + x * 4;
    for (let k = 0; k < w; k += 1, i += 4) out[o++] = (all[i + red] * 77 + all[i + 1] * 150 + all[i + 2 - red] * 29 + 128) >> 8;
  }
  return out;
}

/** Los colores de esa foto a un cuarto de su tamaño, [r, g, b...]: el promedio de cuatro de los 16 píxeles de cada cuadro. */
export function smallOf({ all, offset, stride, red }, width, height) {
  const [w, h] = [Math.floor(width / 4), Math.floor(height / 4)];
  const out = new Uint8Array(w * h * 3);
  const [b, c, d] = [stride + 8, 2 * stride + 4, 3 * stride + 12];
  for (let y = 0, o = 0; y < h; y += 1) {
    let i = offset + y * 4 * stride + red;
    let g = offset + y * 4 * stride + 1;
    let j = offset + y * 4 * stride + 2 - red;
    for (let x = 0; x < w; x += 1, i += 16, g += 16, j += 16) {
      out[o++] = (all[i] + all[i + b] + all[i + c] + all[i + d] + 2) >> 2;
      out[o++] = (all[g] + all[g + b] + all[g + c] + all[g + d] + 2) >> 2;
      out[o++] = (all[j] + all[j + b] + all[j + c] + all[j + d] + 2) >> 2;
    }
  }
  return out;
}

/** Como colorsIn, de una foto con los tres colores juntos. */
export function colorsOf({ all, offset, stride, red }, width, height, spots) {
  const out = new Uint8Array((spots.length / 2) * 3);
  for (let i = 0; i < spots.length / 2; i += 1) {
    const x = Math.min(width - 4, Math.max(0, Math.floor(spots[i * 2] / 4) * 4));
    const y = Math.min(height - 4, Math.max(0, Math.floor(spots[i * 2 + 1] / 4) * 4));
    const sum = [0, 0, 0];
    for (let v = 0; v < 4; v += 1) {
      for (let u = 0; u < 4; u += 1) {
        const at = offset + (y + v) * stride + (x + u) * 4;
        sum[0] += all[at + red];
        sum[1] += all[at + 1];
        sum[2] += all[at + 2 - red];
      }
    }
    out.set(sum.map((s) => (s + 8) >> 4), i * 3);
  }
  return out;
}

/** El color alrededor de cada sitio [x, y, x, y...], de los planos de brillo y color en que viene la foto: [r, g, b, r, g, b...]. */
export function colorsIn({ all, layout }, format, width, height, spots) {
  const paired = format.startsWith("NV12");
  const across = format.startsWith("I444") ? 1 : 2;
  const down = /^(I420|NV12)/.test(format) ? 2 : 1;
  const [luma, blue, red] = [layout[0], layout[1], paired ? layout[1] : layout[2]];
  const out = new Uint8ClampedArray((spots.length / 2) * 3);
  for (let i = 0; i < spots.length / 2; i += 1) {
    const x = Math.min(width - 4, Math.max(0, Math.floor(spots[i * 2] / 4) * 4));
    const y = Math.min(height - 4, Math.max(0, Math.floor(spots[i * 2 + 1] / 4) * 4));
    let [Y, U, V] = [0, 0, 0];
    for (let v = 0; v < 4; v += 1) {
      for (let u = 0; u < 4; u += 1) {
        const at = Math.floor((y + v) / down);
        const to = Math.floor((x + u) / across);
        Y += all[luma.offset + (y + v) * luma.stride + x + u];
        U += all[blue.offset + at * blue.stride + (paired ? to * 2 : to)];
        V += all[red.offset + at * red.stride + (paired ? to * 2 + 1 : to)];
      }
    }
    [Y, U, V] = [Y / 16, U / 16 - 128, V / 16 - 128];
    out.set([Y + 1.402 * V, Y - 0.344136 * U - 0.714136 * V, Y + 1.772 * U], i * 3);
  }
  return new Uint8Array(out.buffer);
}

/** Un pedazo en gris, por franjas. */
function grayFrom(source, x, y, w, h) {
  const canvas = new OffscreenCanvas(w, Math.min(STRIP, h));
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const out = new Uint8Array(w * h);
  for (let top = 0; top < h; top += STRIP) {
    const rows = Math.min(STRIP, h - top);
    ctx.drawImage(source, x, y + top, w, rows, 0, 0, w, rows);
    const rgba = ctx.getImageData(0, 0, w, rows).data;
    for (let i = 0, o = top * w; i < rgba.length; i += 4, o++) out[o] = (rgba[i] * 77 + rgba[i + 1] * 150 + rgba[i + 2] * 29 + 128) >> 8;
  }
  return out;
}

/** Lado (px) con que se guarda cada recorte. */
const CROP = 232;

/** El recorte de un blanco para enseñarlo: {blob, x0, y0, side} con lo que abarca en píxeles de la foto. */
export async function cropAround(photo, { x, y, center }) {
  const side = Math.min(Math.max(28, Math.round((center?.a ?? 8) * 10)), photo.width, photo.height);
  const x0 = Math.round(Math.min(Math.max(0, x - side / 2), photo.width - side));
  const y0 = Math.round(Math.min(Math.max(0, y - side / 2), photo.height - side));
  const canvas = new OffscreenCanvas(CROP, CROP);
  const ctx = canvas.getContext("2d");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(photo.source, x0, y0, side, side, 0, 0, CROP, CROP);
  return { blob: await canvas.convertToBlob({ type: "image/jpeg", quality: 0.9 }), x0, y0, side };
}
