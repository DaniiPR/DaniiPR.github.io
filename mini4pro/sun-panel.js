// El sol a la hora y el mes que se quiera, con su sombra sobre el modelo, y las horas de sol que recibe cada parte del techo.
import { clockText, daylight, inSun, middleOf, sideText, sunAt, sunHours } from "./sun-clock.js?v=20261229d";
import { MONTHS } from "./shade.js?v=20261229g";

/** De pocas a muchas horas de sol. */
const HOURS = [[62, 38, 105], [150, 52, 108], [224, 98, 64], [246, 170, 54], [255, 236, 140]];
/** Lo que dura el día cuando corre solo (s). */
const RUN = 9;
/** Con más celdas que estas, la parte del techo al sol se cuenta en una de cada tantas. */
const ENOUGH = 6000;

const mix = (t) => {
  const at = Math.max(0, Math.min(1, t)) * (HOURS.length - 1);
  const k = Math.min(HOURS.length - 2, Math.floor(at));
  return HOURS[k].map((v, c) => Math.round(v + (HOURS[k + 1][c] - v) * (at - k)));
};
export const hoursColors = () => HOURS.map((c) => `rgb(${c.join(",")})`).join(", ");

/**
 * `$`: busca por id. `view`: el de modelo-view.js. `place()`: el sitio, de placeFor. `roof()`: {grid, z, cells (las celdas de los techos
 * marcados)}. `repaint()`: hay que volver a pintar encima del modelo. `changed()`: se abrió o se cerró.
 */
export function createSunPanel({ $, view, place, roof, repaint, changed }) {
  const now = new Date();
  let month = now.getMonth();
  let minute = 600;
  let open = false;
  let playing = 0;
  let hours = null;

  $("sun-months").replaceChildren(
    ...MONTHS.map((name, i) => {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = name[0].toUpperCase();
      b.title = name;
      b.setAttribute("aria-label", name);
      b.dataset.month = i;
      return b;
    }),
  );

  function show() {
    const here = place();
    const day = middleOf(month);
    const [rise, set] = daylight(here, day);
    const slider = $("sun-time");
    [slider.min, slider.max] = [Math.ceil(rise + 2), Math.floor(set - 2)];
    minute = Math.min(Number(slider.max), Math.max(Number(slider.min), minute));
    slider.value = minute;
    slider.setAttribute("aria-valuetext", clockText(minute));
    const sun = sunAt(here, day, minute);
    const path = Array.from({ length: 49 }, (_, i) => sunAt(here, day, rise + ((set - rise) * i) / 48));
    // Con las horas de todo el día pintadas, la sombra de un momento confunde.
    if ($("sun-hours").checked) view.setSun(null);
    else view.setSun(sun, path);
    $("sun-when").textContent = `15 de ${MONTHS[month]}, ${clockText(minute)}` + (here.zone === null ? " (hora solar)" : "");
    const { grid, z, cells } = roof();
    const some = cells.filter((_, i) => i % Math.ceil(cells.length / ENOUGH) === 0);
    const share = some.length ? inSun(grid, z, some, sun).reduce((s, v) => s + v, 0) / some.length : null;
    $("sun-where").textContent = `Sol a ${Math.round((sun.height * 180) / Math.PI)}° de alto, al ${sideText(sun)}.` + (share === null ? "" : ` Al sol, el ${Math.round(100 * share)} % del techo.`);
    for (const b of $("sun-months").children) {
      const on = Number(b.dataset.month) === month;
      b.classList.toggle("selected", on);
      b.setAttribute("aria-pressed", String(on));
    }
  }

  /** Las horas de sol de cada celda del techo ese día. */
  function count() {
    const { grid, z, cells } = roof();
    hours = null;
    if (open && $("sun-hours").checked && cells.length) {
      const list = sunHours(grid, z, cells, place(), middleOf(month));
      const sorted = Float32Array.from(list).sort();
      const [low, high] = [sorted[Math.floor(0.02 * (sorted.length - 1))], sorted[sorted.length - 1]];
      hours = { by: new Map(cells.map((c, i) => [c, list[i]])), low, high: Math.max(high, low + 0.5) };
      const mean = list.reduce((s, v) => s + v, 0) / list.length;
      $("sun-low").textContent = low.toFixed(1) + " h";
      $("sun-high").textContent = hours.high.toFixed(1) + " h";
      $("sun-mean").textContent = `En promedio, ${mean.toFixed(1)} horas de sol directo.`;
    }
    $("sun-scale").hidden = !hours;
    repaint();
  }

  function stop() {
    cancelAnimationFrame(playing);
    playing = 0;
    $("sun-play").textContent = "▶";
    $("sun-play").setAttribute("aria-label", "Correr el día");
  }

  function play() {
    if (playing) return stop();
    const slider = $("sun-time");
    const [from, to] = [Number(slider.min), Number(slider.max)];
    if (minute > to - 5) minute = from;
    let before = performance.now();
    const step = (at) => {
      minute += ((to - from) * (at - before)) / 1000 / RUN;
      before = at;
      if (minute >= to) {
        minute = to;
        show();
        return stop();
      }
      show();
      playing = requestAnimationFrame(step);
    };
    $("sun-play").textContent = "❚❚";
    $("sun-play").setAttribute("aria-label", "Parar");
    playing = requestAnimationFrame(step);
  }

  /** Al mover la hora se vuelve a la sombra de ese momento. */
  function moment() {
    if (!$("sun-hours").checked) return;
    $("sun-hours").checked = false;
    count();
  }

  $("sun-play").addEventListener("click", () => {
    moment();
    play();
  });
  $("sun-time").addEventListener("input", (e) => {
    stop();
    moment();
    minute = Number(e.target.value);
    show();
  });
  $("sun-months").addEventListener("click", ({ target: { dataset } }) => {
    if (dataset.month === undefined) return;
    month = Number(dataset.month);
    show();
    if (hours) count();
  });
  $("sun-hours").addEventListener("change", () => {
    stop();
    show();
    count();
  });

  return {
    get open() {
      return open;
    },
    toggle(on = !open) {
      open = on;
      stop();
      if (open) show();
      else view.setSun(null);
      count();
      changed();
    },
    /** Abre con ese mes (0 es enero). */
    show(which) {
      month = which;
      this.toggle(true);
    },
    /** Cambió el techo marcado, el modelo o el sitio. */
    refresh() {
      if (!open) return;
      show();
      count();
    },
    /** El color de una celda por sus horas de sol, [r, g, b, a], o null. Sin horas a la vista, undefined. */
    color: () => hours && ((c) => (hours.by.has(c) ? [...mix((hours.by.get(c) - hours.low) / (hours.high - hours.low)), 235] : null)),
  };
}
