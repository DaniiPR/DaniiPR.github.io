// Abre una foto y da sus píxeles en gris sin llenar la memoria. Lo usan los Web Workers que buscan los blancos
// (cct-worker.js) y la ventana de la foto (gcp-app.js).
import { HEAD_BYTES, jpegInfo, pngInfo, unrotatedHead } from "./gcp-photos.js?v=20261226a";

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
  // Un PNG no trae el brillo aparte: abrirlo así sería abrirlo dos veces.
  const frame = blob.type === "image/jpeg" ? await openFrame(blob) : null;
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

/** Con WebCodecs, si el navegador lo tiene y da el brillo aparte; si no, null y se abre de la otra manera. */
async function openFrame(blob) {
  if (typeof ImageDecoder === "undefined") return null;
  let decoder;
  let frame;
  try {
    decoder = new ImageDecoder({ data: await blob.arrayBuffer(), type: "image/jpeg", colorSpaceConversion: "none" });
    ({ image: frame } = await decoder.decode());
    if (!/^(I4|NV12)/.test(frame.format ?? "") || /P1/.test(frame.format)) throw new Error("sin brillo aparte");
    const { width, height } = frame.visibleRect;
    const gray = async (x = 0, y = 0, w = width, h = height) => {
      if (x || y || w !== width || h !== height) return grayFrom(frame, x, y, w, h);
      const all = new Uint8Array(frame.allocationSize());
      const [luma] = await frame.copyTo(all);
      const out = new Uint8Array(w * h);
      for (let r = 0; r < h; r++) out.set(all.subarray(luma.offset + r * luma.stride, luma.offset + r * luma.stride + w), r * w);
      return out;
    };
    return { source: frame, width, height, gray, close: () => frame.close() };
  } catch {
    frame?.close();
    return null;
  } finally {
    decoder?.close();
  }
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
