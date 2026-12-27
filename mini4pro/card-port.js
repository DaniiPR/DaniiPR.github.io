// Cómo se le pide trabajo por un puerto al hilo que tiene la tarjeta gráfica abierta (align-card.js).

/** Atiende un puerto: a cada {id, name, given} contesta {id, out} o {id, error}. */
export function serve(port, opened) {
  port.onmessage = async ({ data: { id, name, given } }) => {
    try {
      const card = await opened;
      if (!card) throw new Error("No hay tarjeta gráfica.");
      port.postMessage({ id, out: name === "open" ? true : await card[name](...given) });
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
  return Object.fromEntries(["open", "find", "warped", "lookAlikes", "keep", "match", "drop"].map((name) => [name, ask(name)]));
}
