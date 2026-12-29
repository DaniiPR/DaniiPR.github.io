// Cómo se le pide trabajo por un puerto al hilo que tiene la tarjeta gráfica abierta (align-card.js). Ese hilo atiende a todos: lo que
// se puede hacer antes o después lo hace el que pide, y las respuestas se entregan sin copiarlas.
import { gathered, packed } from "./align-gpu.js?v=20261229d";

/** La memoria de lo que se manda, para entregarla sin copiarla. */
const buffersOf = (out) => [...new Set(Object.values(out ?? {}).map((v) => (v instanceof ArrayBuffer ? v : v?.buffer)).filter((b) => b instanceof ArrayBuffer))];

/** Atiende un puerto: a cada {id, name, given} contesta {id, out} o {id, error}. */
export function serve(port, opened) {
  port.onmessage = async ({ data: { id, name, given } }) => {
    try {
      const card = await opened;
      if (!card) throw new Error("No hay tarjeta gráfica.");
      const out = name === "open" ? true : await card[name](...given);
      port.postMessage({ id, out }, buffersOf(out));
    } catch (error) {
      port.postMessage({ id, error: error?.message || String(error) });
    }
  };
}

/** Las funciones de openFinder, por un puerto. */
export function cardOver(port) {
  const waiting = new Map();
  let next = 0;
  port.onmessage = ({ data: { id, out, error } }) => {
    const { ok, no } = waiting.get(id);
    waiting.delete(id);
    if (error) no(new Error(error));
    else ok(out);
  };
  const ask = (name) => (...given) =>
    new Promise((ok, no) => {
      waiting.set(next, { ok, no });
      port.postMessage({ id: next, name, given });
      next += 1;
    });
  const all = Object.fromEntries(["open", "find", "warped", "lookAlikes", "keep", "match", "drop"].map((name) => [name, ask(name)]));
  return {
    ...all,
    find: async (...given) => gathered(await all.find(...given)),
    warped: async (...given) => gathered(await all.warped(...given)),
    keep: (key, features) => all.keep(key, packed(features)),
  };
}
