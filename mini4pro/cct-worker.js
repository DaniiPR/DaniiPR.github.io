// Busca los blancos de una foto en otro hilo, para que la página no se trabe. La foto entra como archivo y
// salen las lecturas con su recorte; los píxeles no pasan de un hilo a otro.
import { detectTargets } from "./cct.js?v=20261225w";
import { cropAround, openPhoto } from "./photo-pixels.js?v=20261225w";

/** Lo dudoso que se enseña de cada foto, lo más parecido a un blanco primero. */
const MAX_DOUBTS = 6;

self.addEventListener("message", async ({ data: { id, file, inverted, clockwise } }) => {
  let photo;
  try {
    photo = await openPhoto(file);
    const doubtful = [];
    const found = detectTargets(await photo.gray(), photo.width, photo.height, { inverted, clockwise, doubtful });
    const taken = new Set(found.map((r) => r.target));
    const doubts = doubtful.filter((d) => d.guess !== null && !taken.has(d.guess)).slice(0, MAX_DOUBTS);
    for (const r of [...found, ...doubts]) r.crop = await cropAround(photo, r);
    self.postMessage({ id, width: photo.width, height: photo.height, found, doubts });
  } catch (error) {
    self.postMessage({ id, error: error?.message || String(error) });
  } finally {
    photo?.close();
  }
});
