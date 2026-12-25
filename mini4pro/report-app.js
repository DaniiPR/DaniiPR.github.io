// El informe de la misión en la web: junta lo que la página sabe (terreno, FAA, pronóstico y el vuelo
// comparado), enseña la vista previa de report-view.js encima de todo y la manda a imprimir o a
// guardar como PDF con el navegador. Se carga al usarlo (app.js, «Informe en PDF»).
import { FlightPreview, planPoints } from "./planner.js?v=20261225x";
import { FaaTiles } from "./faa.js?v=20261225x";
import { MissionReport } from "./report.js?v=20261225x";
import { createReportView } from "./report-view.js?v=20261225x";

/** «Preparado por» se recuerda en este navegador. */
const BY_KEY = "mini4pro.reportBy";
/** Más que esto no se espera por el terreno, la FAA ni el pronóstico (ms): lo que falte se dice en el informe. */
const DATA_WAIT = 12000;

let open = null;

/** Las reglas de imprimir son de toda la página: solo están puestas mientras el informe está abierto. */
function addStyles() {
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = "report.css?v=20261225x";
  const ready = new Promise((resolve, reject) => {
    link.addEventListener("load", resolve);
    link.addEventListener("error", () => reject(new Error("report.css")));
  });
  document.head.append(link);
  return { link, ready };
}

/**
 * Abre el informe de `plan`. `host` es lo que presta la página: `terrain`, `ensureTerrain(puntos)`,
 * `faaSource`, `loadHours(despegue)` (promesa: las horas del pronóstico), `when` (la hora elegida en
 * la revisión, o null), `flown` (el vuelo comparado, o null), `storage`, y las imágenes del mapa:
 * `imagery(z, x, y)`, `maxImageryZoom` y `credit`.
 */
export async function openReportView(plan, host) {
  if (open) return;
  open = plan;
  const styles = addStyles();
  try {
    await styles.ready;
  } catch (error) {
    styles.link.remove();
    open = null;
    throw error;
  }

  const timeline = FlightPreview.timeline(plan);
  let hours = [];
  const report = () =>
    MissionReport.of(plan, { now: Date.now(), terrain: host.terrain, faaTile: host.faaSource.tile, hours, when: Math.max(host.when ?? 0, Date.now()), flown: host.flown });

  const title = document.title;
  const focused = document.activeElement;
  // Lo de atrás no se toca ni con el teclado mientras el informe está abierto.
  const behind = [...document.body.children].filter((el) => !el.inert);
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    view.destroy();
    styles.link.remove();
    document.title = title;
    behind.forEach((el) => (el.inert = false));
    if (focused?.isConnected) focused.focus?.();
    open = null;
  };

  const view = createReportView(document.body, {
    imagery: host.imagery,
    maxImageryZoom: host.maxImageryZoom,
    credit: host.credit,
    fields: { by: host.storage.get(BY_KEY) ?? "" },
    onFields: ({ by }) => host.storage.set(BY_KEY, by.trim() || null),
    prepare: () => data,
    actions: [{ label: "Guardar PDF o imprimir", primary: true, run: print }],
    onClose: close,
  });
  behind.forEach((el) => (el.inert = true));
  // Los atajos del planificador (deshacer, buscar, borrar) no son para aquí.
  view.element.addEventListener("keydown", (event) => event.stopPropagation());
  view.setReport(report());
  view.setNotice("Buscando el terreno, los límites de la FAA y el pronóstico…");
  view.element.focus();

  /** El navegador propone el título de la página como nombre del archivo. */
  function print() {
    if (closed) return;
    document.title = `Informe - ${plan.name.replace(/[\\/:*?"<>|]+/g, " ").trim() || "misión"}`;
    window.print();
    // En algunos teléfonos print() vuelve antes de terminar.
    setTimeout(() => (document.title = title), 1500);
  }

  const data = Promise.race([load(plan, timeline, host, (found) => (hours = found)), new Promise((resolve) => setTimeout(resolve, DATA_WAIT))]).then(() => {
    if (closed) return;
    view.setNotice("");
    view.setReport(report());
  });
  await data;
}

/** Baja lo que falte para la revisión. Nunca falla: lo que no llega sale como «no se pudo revisar». */
async function load(plan, timeline, host, setHours) {
  if (!timeline.takeoff || !timeline.segments.length) return;
  // El suelo hace falta también por donde pasan las rutas largas, no solo en sus puntas.
  const points = [timeline.takeoff, ...planPoints(plan), ...timeline.segments.flatMap((s) => [s.from.position, s.to.position])];
  const tiles = FaaTiles.ofRoute(timeline);
  await Promise.allSettled([
    host.ensureTerrain(points),
    new Promise((resolve) => {
      host.faaSource.ensure(tiles, resolve);
      if (!host.faaSource.loading(tiles)) resolve();
    }),
    host.loadHours(timeline.takeoff).then((hours) => setHours(hours.filter((hour) => hour.time + 3600000 > Date.now()))),
  ]);
}
