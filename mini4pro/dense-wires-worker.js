// Las cuentas de wires-gpu.js, entre varios hilos aparte: las rectas de cada foto y los cables que salen de juntarlas.
import { failedOf, floating, leave, piecesOf, sighted, straightLines, wiresFrom } from "./dense-wires.js?v=20261229h";

let [last, metres, all] = [null, null, null];

const steps = {
  /** Las rectas de una foto. */
  lines({ points, width, height, lo, hi }) {
    last ??= new Int32Array(width * height);
    metres ??= (code) => 1 / (((code - 1) / 65533) * (1 / lo - 1 / hi) + 1 / hi);
    return straightLines(points, width, height, metres, last);
  },
  /** `lines`: las rectas de cada foto. De ahí en adelante cada hilo las tiene todas, y se encarga de su parte. */
  floating({ lines, poses, width, height, focal, part, parts }) {
    last = null;
    all = sighted(lines, poses, { width, height, focal });
    return floating(all, { part, parts });
  },
  pieces({ kept, part, parts }) {
    leave(all, kept);
    return piecesOf(all, { part, parts });
  },
  failed: ({ pieces, part, parts }) => failedOf(all, pieces, { part, parts }),
  wires: ({ pieces, failed }) => wiresFrom(all, pieces, failed),
};

self.addEventListener("message", ({ data }) => self.postMessage(steps[data.step](data)));
