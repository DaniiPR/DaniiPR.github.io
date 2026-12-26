// Busca los blancos de una foto en otro hilo, para que la página no se trabe. La foto entra como archivo y
// salen las lecturas con su recorte; los píxeles no pasan de un hilo a otro.
import { detectTargets } from "./cct.js?v=20261226a";
import { cropAround, openPhoto } from "./photo-pixels.js?v=20261226a";

/** Lo dudoso que se mira de cada foto, lo más parecido a un blanco primero. Si vale o no lo dice judgeReadings. */
const MAX_DOUBTS = 8;

self.addEventListener("message", async ({ data: { id, file, inverted, clockwise } }) => {
  let photo;
  try {
    photo = await openPhoto(file);
    const doubtful = [];
    const found = detectTargets(await photo.gray(), photo.width, photo.height, { inverted, clockwise, doubtful });
    const doubts = doubtful.filter((d) => d.guess !== null).slice(0, MAX_DOUBTS);
    const readings = [...found, ...doubts.map(({ guess, ...d }) => ({ ...d, target: guess }))];
    for (const r of readings) r.crop = await cropAround(photo, r);
    self.postMessage({ id, width: photo.width, height: photo.height, readings });
  } catch (error) {
    self.postMessage({ id, error: error?.message || String(error) });
  } finally {
    photo?.close();
  }
});
