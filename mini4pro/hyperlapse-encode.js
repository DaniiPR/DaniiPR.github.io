// Pinta cada foto del hyperlapse en su cuadro y la guarda en un MP4 con lo que trae el navegador
// (WebCodecs). El archivo lo escribe mp4-muxer (vendor/). Las fotos no salen de la computadora.
import { ArrayBufferTarget, Muxer } from "./vendor/mp4-muxer.js";
import { CODECS, SIZES } from "./hyperlapse-video.js?v=20261225v";

export const canEncode = () => typeof VideoEncoder !== "undefined" && typeof VideoFrame !== "undefined";

const configOf = (codec, size, fps) => {
  const { width, height, bitrate } = SIZES[size];
  return { codec, width, height, bitrate, framerate: fps, latencyMode: "quality" };
};

/** El formato con el que este navegador puede hacer el video, {name, muxer, codec}; null si con ninguno. */
export async function pickCodec(size, fps) {
  if (!canEncode()) return null;
  for (const { name, muxer, strings } of CODECS) {
    for (const codec of strings[size]) {
      try {
        if ((await VideoEncoder.isConfigSupported(configOf(codec, size, fps))).supported) return { name, muxer, codec };
      } catch {
        // Un formato que no conoce: se prueba el siguiente.
      }
    }
  }
  return null;
}

/** Pinta en `ctx` (width × height) el trozo de la foto que dice `frame` (framing), con su luz. */
export function drawFrame(ctx, source, frame, width, height) {
  const area = [frame.x * source.width, frame.y * source.height, frame.w * source.width, frame.h * source.height, 0, 0, width, height];
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "copy";
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(source, ...area);
  // Más clara: la misma foto sumada encima. Más oscura: negro encima.
  if (frame.gain > 1) {
    ctx.globalCompositeOperation = "lighter";
    ctx.globalAlpha = frame.gain - 1;
    ctx.drawImage(source, ...area);
  } else if (frame.gain < 1) {
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1 - frame.gain;
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, width, height);
  }
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "source-over";
}

/** La foto abierta, no más grande de lo que hace falta: a 48 MP son 195 MB cada una. */
async function openPhoto(photo, frame, width) {
  const needed = Math.ceil((width / frame.w) * 1.5);
  return photo.width > needed
    ? createImageBitmap(photo.file, { resizeWidth: needed, resizeHeight: Math.round((needed * photo.height) / photo.width), resizeQuality: "high" })
    : createImageBitmap(photo.file);
}

/**
 * El video, como Blob: una foto por cuadro. `photos` ({file, width, height}) y `frames` (framing) van en
 * orden. Solo hay dos fotos abiertas a la vez: la que se pinta y la siguiente. `onProgress(hechas)`.
 */
export async function encodeVideo({ photos, frames, size, fps, codec, signal, onProgress }) {
  const { width, height } = SIZES[size];
  const target = new ArrayBufferTarget();
  const muxer = new Muxer({ target, fastStart: "in-memory", video: { codec: codec.muxer, width, height, frameRate: fps } });
  let failure = null;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: (error) => (failure ??= error),
  });
  encoder.configure({ ...configOf(codec.codec, size, fps), ...(codec.muxer === "avc" ? { avc: { format: "avc" } } : {}) });
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext("2d", { alpha: false });
  let next = null;
  const open = (i) => {
    const promise = openPhoto(photos[i], frames[i], width);
    // Si se cancela mientras abre, el error no se pierde de vista: lo da el await.
    promise.catch(() => {});
    return promise;
  };
  try {
    next = open(0);
    for (let i = 0; i < photos.length; i++) {
      const bitmap = await next;
      next = i + 1 < photos.length ? open(i + 1) : null;
      drawFrame(ctx, bitmap, frames[i], width, height);
      bitmap.close();
      const frame = new VideoFrame(canvas, { timestamp: Math.round((i * 1e6) / fps), duration: Math.round(1e6 / fps) });
      encoder.encode(frame, { keyFrame: i % (fps * 2) === 0 });
      frame.close();
      // Que no se junten cuadros sin guardar: a 4K cada uno ocupa 33 MB.
      while (encoder.encodeQueueSize > 2 && !failure) await new Promise((done) => encoder.addEventListener("dequeue", done, { once: true }));
      if (failure) throw failure;
      signal?.throwIfAborted();
      onProgress?.(i + 1);
    }
    await encoder.flush();
    if (failure) throw failure;
    muxer.finalize();
    return new Blob([target.buffer], { type: "video/mp4" });
  } finally {
    if (next) next.then((bitmap) => bitmap.close(), () => {});
    if (encoder.state !== "closed") encoder.close();
  }
}
