// Abre una foto y la entrega lista para la tarjeta gráfica. Lo usan varios a la vez: ver dense-photos.js.
import { openPlanes } from "./photo-texture.js?v=20261229g";

self.addEventListener("message", async ({ data: { id, file } }) => {
  try {
    const planes = await openPlanes(file);
    if (planes) return self.postMessage({ id, photo: planes }, [planes.all.buffer]);
    const bitmap = await createImageBitmap(file, { colorSpaceConversion: "none", imageOrientation: "none" });
    self.postMessage({ id, photo: bitmap }, [bitmap]);
  } catch {
    self.postMessage({ id });
  }
});
