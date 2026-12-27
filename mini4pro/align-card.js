// La tarjeta gráfica para todos los hilos que alinean (align-worker.js): se abre una sola vez, porque abrirla en cada hilo tarda más
// que el trabajo, y cada uno le pide lo suyo por su puerto.
import { openFinder } from "./align-gpu.js?v=20261227e";
import { serve } from "./card-port.js?v=20261227e";

const opened = openFinder().catch((error) => {
  console.warn(error);
  return null;
});

self.addEventListener("message", ({ data: { port } }) => serve(port, opened));
