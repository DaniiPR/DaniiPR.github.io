// Abre una foto y la entrega lista para la tarjeta gráfica. Lo usan varios a la vez: ver dense-photos.js.
self.addEventListener("message", async ({ data: { id, file } }) => {
  try {
    const bitmap = await createImageBitmap(file, { colorSpaceConversion: "none", imageOrientation: "none" });
    self.postMessage({ id, bitmap }, [bitmap]);
  } catch {
    self.postMessage({ id });
  }
});
