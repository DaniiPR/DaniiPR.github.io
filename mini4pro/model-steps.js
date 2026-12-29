// Los pasos de las fotos al modelo: su nombre, cuánto lleva cada uno y la lista que se ve mientras trabaja y al terminar.

/** Cada paso en orden: [lo que se dice mientras trabaja, su nombre en la lista]. Los de `EXTRA` solo salen si hacen falta. */
export const STEPS = {
  look: ["Mirando las fotos", "Mirar las fotos"],
  detail: ["Buscando detalles en las fotos", "Buscar detalles en cada foto"],
  match: ["Comparando unas fotos con otras", "Comparar unas con otras"],
  adjust: ["Ajustando todas a la vez", "Ajustar todas a la vez"],
  locate: ["Ubicando las capturas sin GPS", "Ubicar las capturas sin GPS"],
  relate: ["Comparando las capturas con las fotos", "Compararlas con las fotos"],
  again: ["Ajustando otra vez con las capturas", "Ajustar otra vez con ellas"],
  measure: ["Midiendo la altura de cada punto", "Medir la altura de cada punto"],
  fuse: ["Juntando las medidas", "Juntar las medidas"],
  fill: ["Tapando lo que ninguna foto vio", "Tapar lo que ninguna foto vio"],
  surface: ["Sacando la superficie", "Sacar la superficie"],
  pipes: ["Separando los tubos del techo", "Separar los tubos del techo"],
  light: ["Aligerando y alisando la malla", "Aligerar y alisar la malla"],
  choose: ["Escogiendo la foto de cada parte", "Escoger la foto de cada parte"],
  paste: ["Pegando las fotos", "Pegar las fotos"],
  save: ["Guardando el modelo", "Guardar el modelo"],
  open: ["Abriendo el modelo", "Abrirlo en la página"],
};
const EXTRA = new Set(["locate", "relate", "again"]);
const ORDER = Object.keys(STEPS);

export const stepText = (id) => STEPS[id]?.[0] ?? id;

/** 4.2 s, 38 s, 2:05 min. */
export function timeText(seconds) {
  if (seconds < 9.95) return seconds.toFixed(1) + " s";
  if (seconds < 99.5) return Math.round(seconds) + " s";
  const whole = Math.round(seconds);
  return Math.floor(whole / 60) + ":" + String(whole % 60).padStart(2, "0") + " min";
}

/**
 * El reloj de un trabajo. `at(id)`: empieza ese paso y termina el de antes; volver a decir el mismo no cambia nada. `end()`: se acabó.
 * `list()`: [{id, seconds, running}] de los que ya empezaron; `total()`: segundos en total.
 */
export function stepClock(now = () => performance.now()) {
  const begun = [];
  let finished = null;
  const secondsOf = (i) => ((begun[i + 1]?.from ?? finished ?? now()) - begun[i].from) / 1000;
  return {
    at(id) {
      if (finished === null && begun.at(-1)?.id !== id) begun.push({ id, from: now() });
    },
    end: () => (finished ??= now()),
    list: () => begun.map(({ id }, i) => ({ id, seconds: secondsOf(i), running: finished === null && i === begun.length - 1 })),
    total: () => (begun.length ? ((finished ?? now()) - begun[0].from) / 1000 : 0),
  };
}

/** Los pasos que faltan después del último que empezó, hasta `until`. */
export function stepsLeft(list, until = "open") {
  const from = list.length ? ORDER.indexOf(list.at(-1).id) + 1 : 0;
  return ORDER.slice(from, ORDER.indexOf(until) + 1).filter((id) => !EXTRA.has(id));
}

/** La lista en la página: los hechos con su tiempo y una barra de lo que tardó cada uno, el que va, y los que faltan. */
export function drawSteps(box, list, left = []) {
  const most = Math.max(0.1, ...list.map((s) => s.seconds));
  const rows = [...list, ...left.map((id) => ({ id }))];
  while (box.children.length > rows.length) box.lastElementChild.remove();
  rows.forEach(({ id, seconds, running }, i) => {
    let row = box.children[i];
    if (!row) {
      row = document.createElement("li");
      row.append(document.createElement("i"), document.createElement("span"), document.createElement("b"), document.createElement("u"));
      box.append(row);
    }
    const [, name, time, bar] = row.children;
    const state = running ? "now" : seconds === undefined ? "later" : "done";
    if (row.className !== state) row.className = state;
    const text = STEPS[id]?.[1] ?? id;
    if (name.textContent !== text) name.textContent = text;
    time.textContent = seconds === undefined ? "" : timeText(seconds);
    bar.style.width = seconds === undefined ? "0" : (100 * seconds) / most + "%";
  });
}
