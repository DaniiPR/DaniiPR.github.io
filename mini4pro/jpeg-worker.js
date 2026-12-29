// Un hilo que escribe tiras de una imagen JPEG (lo usa paint-gpu.js).
import { countsOf, stripOf } from "./jpeg.js?v=20261229f";

const mine = new Map();

self.addEventListener("message", ({ data: { strip, blocks, codes } }) => {
  if (blocks) {
    mine.set(strip, new Uint32Array(blocks));
    return self.postMessage({ strip, counts: countsOf(mine.get(strip)) });
  }
  // Ya se sabe cuánto sale cada símbolo en toda la imagen.
  for (const [i, list] of mine) {
    const bytes = stripOf(list, codes);
    self.postMessage({ strip: i, bytes }, [bytes.buffer]);
  }
  mine.clear();
});
