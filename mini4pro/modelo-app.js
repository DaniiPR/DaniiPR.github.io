// La página de la sombra del techo: abre un GLB o lo hace con las fotos (photos-model.js), entero o solo la casa; deja escoger los techos, calcula qué les da sombra en el año y da el modelo
// partido en objetos. El trabajo pesado está en modelo-worker.js y el dibujo en modelo-view.js.
import { EVERYTHING, firstBox, outlineOf, squareMetres } from "./cloud-area.js?v=20261230b";
import { metresPerDegree } from "./geodesy.js?v=20261227g";
import { drawSteps, stepClock, stepText, stepsLeft, timeText } from "./model-steps.js?v=20261229d";
import { MOST, lengthFrom, sizedAgain, sizedGlb, sizedTops } from "./model-size.js?v=20261230a";
import { areaOf3d, crossed, lineOf } from "./roof-measure.js?v=20261227g";
import { areaText, depthText, lengthText, noDrain, pipeTags, roofPlan, sheetFor, waterText } from "./roof-plan.js?v=20261229g";
import { fallOf, spans } from "./roof-relief.js?v=20261229g";
import { createMakingView } from "./making-view.js?v=20261230b";
import { createPointPanel } from "./point-panel.js?v=20261229g";
import { placeFor } from "./sun-clock.js?v=20261229d";
import { createSunPanel, hoursColors } from "./sun-panel.js?v=20261229h";
import { createModelView } from "./modelo-view.js?v=20261229d";
import { droppedFolders } from "./dropped.js?v=20261231a";
import { createFlights } from "./flights.js?v=20261231a";
import { folderOf, foldersOf } from "./photo-folders.js?v=20261226j";
import { TOOLS, factsText, retouch } from "./retouch.js?v=20261229i";
import { MONTHS } from "./shade.js?v=20261229h";

const $ = (id) => document.getElementById(id);
const COLORS = ["#ff7a3c", "#35c46a", "#a06bff", "#e552e5", "#27c9c9", "#ff5a6e", "#b98a3a", "#8fbf3f"];
const ROOF = [31, 125, 255];
const PERIMETER = "#ffd60a";
/** Los contornos: el borde exterior, las áreas planas y lo que tienen encima. */
const EDGE = "#ff3b30";
/** Un lado del borde que está tapado. */
const HIDDEN = "#ffb3ae";
const AREA = "#7fd4ff";
const GEAR = "#ffb020";
const SPOT = "#ffcd44";
const PIPE = "#d08bff";
const CURVE = "#ffd9a0";
const SHORE = "#0a4fd0";
const DRAIN = "#00e5ff";
const RULER = "#ffe600";
/** De lo más bajo a lo más alto de un área, y de lo menos a lo más hondo de un charco. */
const HEIGHTS = [[6, 38, 99], [33, 113, 181], [130, 188, 224], [240, 248, 255]];
const DEPTHS = [[96, 178, 255], [20, 92, 224], [8, 32, 128]];
const number = (v, d = 1) => v.toLocaleString("es-PR", { minimumFractionDigits: d, maximumFractionDigits: d });
const short = (v) => (v < 0.05 ? "0" : number(v)) + " %";
const percent = (v) => (v < 0.1 ? "menos de 0.1" : number(v)) + " %";

let worker = null;
let view = null;
let opened = null;
let chosen = new Set();
let result = null;
/** Los contornos de los techos marcados, con su relieve, su agua y sus tubos: {areas, buildings, relief, contours, water, shores, pipes, under, dxf}. */
let outlines = null;
/** Lo que se ve de ellos: "edges", "relief" o "water". */
let mode = "edges";
/** Los desagües que se han marcado, [[x, y], ...], y el número del último cálculo que se pidió. */
let drains = [];
let turn = 0;
/** Lo que se está midiendo: {kind ("line" o "area"), points, volume, turn}. */
let measuring = null;
/** Si las medidas se dan en pies y pulgadas. */
let feet = false;
/** Los letreros que van sobre el modelo: [{text, color, at: [x, y, z], quiet (no se mueve: si no cabe, no sale)}]. */
let tags = [];
let file = null;
let busy = null;
let toastTimer = 0;
/** El modelo que se está haciendo con las fotos: {promise, stop}. */
let making = null;
/** Las fotos que se usan en el próximo modelo, [{file, folder}], y lo que decía la página antes de escogerlas. */
let basket = [];
let saidBefore = null;
/** La parte del vuelo que se está escogiendo en la nube: {placed (la alineación), area, name, whole (el modelo entero, si ya se hizo)}. */
let zone = null;
/** El dibujo de esa nube. */
let picker = null;
/** Cómo se ve el modelo: "photo", "shape" o "heights". El sol a cualquier hora, y las fotos de un punto. */
let look = "photo";
let sunny = null;
let shots = null;
/** Se están viendo las fotos de un punto: {at ([x, y, z] o null), normal}. */
let spot = null;
/** Mientras se hace un modelo: su reloj (de model-steps.js), el paso en que acaba, y el dibujo de lo que va saliendo. */
let clock = null;
let [until, ticking, scene] = ["open", 0, null];
/** El modelo que se abre es el mismo retocado, o el de antes: se mira desde el mismo sitio, para comparar. */
let stay = false;
/** Triángulos de la casa sola: los que deja Metashape en alta. */
const LOT_FACES = 1500000;

function toast(text) {
  $("toast-text").textContent = text;
  $("toast").hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($("toast").hidden = true), 6000);
}

function setBusy(kind, text = "", part = 0) {
  busy = kind;
  $("busy").hidden = !kind;
  $("busy").textContent = text ? text + "…" : "";
  $("bar").hidden = kind !== "calculate";
  $("bar").firstElementChild.style.width = Math.round(part * 100) + "%";
  refresh();
}

function refresh() {
  const away = Boolean(making || zone);
  $("model-button").disabled = $("photos-button").disabled = $("folder-button").disabled = Boolean(busy);
  $("make-button").disabled = $("area-first").disabled = Boolean(busy);
  $("photos-button").hidden = away;
  $("model-button").hidden = away || basket.length > 0;
  $("basket").hidden = away || !flights.all.length;
  $("make-button").hidden = $("area-first").hidden = away || !basket.length;
  $("flights-button").hidden = away || !$("flights").hidden;
  $("flights-button").textContent = flights.path ? "Ver las fotos" : "Tus vuelos";
  $("flights-button").disabled = Boolean(busy);
  flights.setBusy(Boolean(busy) || away);
  $("folder-button").textContent = basket.length ? "Añadir carpeta" : opened ? "Otra carpeta" : "Escoger carpeta";
  $("photos-button").textContent = basket.length ? "Añadir fotos" : opened ? "Otras fotos" : "Escoger fotos";
  $("folder-button").classList.toggle("primary", !basket.length);
  $("folder-button").classList.toggle("outline", basket.length > 0);
  $("folder-button").hidden = away || !("webkitdirectory" in $("folder-file"));
  $("make-cancel").hidden = $("make-bar").hidden = !making;
  $("steps").hidden = !clock;
  $("making").hidden = !making;
  $("how").hidden = !file?.steps || !opened || away;
  $("made").hidden = !file?.made || !opened || away;
  $("zone").hidden = $("cloud").hidden = !zone || Boolean(making);
  $("model-status").hidden = Boolean(zone);
  $("whole-button").hidden = !file?.whole;
  $("keep-model").disabled = $("zone-button").disabled = $("whole-button").disabled = Boolean(busy);
  $("zone-make").disabled = $("zone-splat").disabled = Boolean(busy) || (zone?.area.kind === "corners" && zone.area.points.length < 3);
  $("zone-undo").hidden = zone?.area.kind !== "corners";
  $("zone-undo").disabled = !zone?.area.points?.length;
  $("calculate").disabled = $("outline-button").disabled = Boolean(busy) || !chosen.size || Boolean(zone);
  $("maps").hidden = $("retouch").hidden = !opened || away;
  $("retouch-go").disabled = $("retouch-undo").disabled = $("retouch-save").disabled = Boolean(busy);
  $("retouch-undo").hidden = $("retouch-save").hidden = !file?.before;
  $("ortho-save").disabled = $("heights-save").disabled = $("outline-save").disabled = $("sheet-save").disabled = Boolean(busy);
  $("roof-tools").hidden = !outlines;
  $("actions").hidden = Boolean(measuring);
  $("sun-box").hidden = !sunny?.open;
  $("spot-box").hidden = !spot;
  $("spot-button").hidden = !file?.again?.job?.files;
  $("sun-button").setAttribute("aria-pressed", String(Boolean(sunny?.open)));
  $("spot-button").setAttribute("aria-pressed", String(Boolean(spot)));
  $("measure").hidden = !measuring;
  $("measure-undo").disabled = $("measure-clear").disabled = !measuring?.points.length;
  $("save-model").disabled = Boolean(busy) || !result;
  $("save-plan").disabled = Boolean(busy) || !result;
  $("step-roof").classList.toggle("waiting", !opened);
  $("step-sun").classList.toggle("waiting", !opened);
  $("step-model").classList.toggle("done", Boolean(opened));
  $("step-roof").classList.toggle("done", chosen.size > 0);
  $("step-sun").classList.toggle("done", Boolean(result));
}

function start() {
  worker = new Worker("modelo-worker.js?v=20261229h", { type: "module" });
  worker.addEventListener("message", ({ data }) => handlers[data.type](data));
  worker.addEventListener("error", (e) => handlers.error({ during: busy, message: e.message || "La página no pudo cargar su cálculo. Recárgala." }));
}

function open(next) {
  if (busy) return;
  file = next;
  $("model-button").textContent = "Escoger GLB";
  opened = result = outlines = measuring = null;
  chosen = new Set();
  $("results").hidden = true;
  $("step-model").classList.remove("error");
  setBusy("open", "Abriendo " + file.name);
  worker.postMessage({ type: "open", file, tops: file.tops });
}

const tookOf = ({ steps }) => steps.reduce((s, q) => s + q.seconds, 0);

/** Lo que tardó cada paso de este modelo, si salió de las fotos. */
function showHow() {
  if (!file.steps) return;
  $("how-title").textContent = "Cómo se hizo, en " + timeText(tookOf(file));
  $("how-about").textContent = file.about;
  drawSteps($("how-steps"), file.steps);
}

// ---------- Los retoques de la malla ----------

/** Cuenta lo que tiene la malla cuando se abre el panel, no antes: tarda alrededor de un segundo. */
async function showFacts() {
  const mine = file;
  $("retouch-facts").textContent = mine.facts ? factsText(mine.facts) : "Contando lo que tiene la malla…";
  if (mine.facts || !$("retouch").open) return;
  try {
    mine.facts = (await retouch(mine)).facts;
    if (mine === file) showFacts();
  } catch (error) {
    console.error(error);
    if (mine === file) $("retouch-facts").textContent = "No se pudo revisar la malla. " + error.message;
  }
}

function chooseTool() {
  const { ask, choices, usual, help } = TOOLS[$("retouch-tool").value];
  $("retouch-ask").textContent = ask;
  $("retouch-help").textContent = help;
  $("retouch-amount").replaceChildren(...choices.map(([value, text]) => new Option(text, value, value === usual, value === usual)));
}

/** Abre el mismo modelo, retocado o como estaba antes. Lo que se sacó de él, como los contornos, hay que sacarlo otra vez. */
function reopen(next, said) {
  const lost = outlines || result;
  stay = true;
  open(next);
  toast(said + (lost ? " Saca otra vez los contornos y la sombra." : ""));
}

async function applyTool() {
  if (busy) return;
  const [from, tool] = [file, $("retouch-tool").value];
  setBusy("retouch", TOOLS[tool].name);
  try {
    const done = await retouch(from, tool, Number($("retouch-amount").value), (part) => setBusy("retouch", TOOLS[tool].name + " (" + Math.round(part * 100) + " %)"));
    setBusy(null);
    if (!done.blob) return toast(done.why || "No hay nada que cambiar con esa medida.");
    const { made, only, about, steps, sized, again, origin, tops, whole } = from;
    reopen(Object.assign(new File([done.blob], from.name, { type: "model/gltf-binary" }), { made, only, about, steps, sized, again, origin, tops, whole, facts: done.facts, before: from }), done.said);
  } catch (error) {
    console.error(error);
    handlers.error({ during: "retouch", message: error.message });
  }
}

const handlers = {
  progress({ text, part }) {
    if (busy) setBusy(busy, text, part);
  },
  async opened(data) {
    opened = data;
    const [w, h] = data.size;
    const apart = [data.pipes.length && (data.pipes.length === 1 ? "un tubo" : data.pipes.length + " tubos") + " del techo", data.wires && (data.wires === 1 ? "un cable" : data.wires + " cables")].filter(Boolean);
    const about = () => ($("model-status").textContent = file.name + ": " + data.triangles.toLocaleString("en-US") + " triángulos, " + number(w, 0) + " × " + number(h, 0) + " m." + (file.made ? " " + file.made + (file.steps ? " en " + timeText(tookOf(file)) : "") + "." + file.only : "") + (sizeText() && " " + sizeText()) + (apart.length ? " Trae aparte " + apart.join(" y ") + "." : "") + (data.textured ? "" : " Sin textura: los árboles se reconocen peor."));
    about();
    flights.show(false);
    $("stage").hidden = false;
    $("model-button").textContent = "Otro GLB";
    $("tint-box").hidden = true;
    try {
      view ??= createModelView($("stage"), { onPick: pick, onMove: placeLabels });
      sunny ??= createSunPanel({ $, view, place, roof: sunnyRoof, repaint: paintOver, changed: refresh });
      shots ??= createPointPanel({ $, long, far: (m) => (feet ? Math.round(m / 0.3048) + " pies" : Math.round(m) + " m") });
      if (spot) closeSpot();
      view.resize();
      await view.show(data, stay);
      if (!stay) setView("top");
      stay = false;
      setLook(look);
    } catch (error) {
      console.error(error);
      return handlers.error({ during: "open", message: "Este navegador no pudo dibujar el modelo en 3D." });
    }
    if (clock) {
      clock.end();
      file.steps = clock.list();
      stopClock();
      about();
    }
    showHow();
    chosen = new Set(data.suggested);
    setBusy(null);
    showRoofs();
    showFacts();
  },
  calculated(data) {
    result = data;
    setBusy(null);
    showResult();
  },
  outlined(data) {
    outlines = data;
    drains = [];
    mode = "edges";
    setBusy(null);
    showOutlines();
    setView("top");
  },
  drained({ turn: of, ...data }) {
    if (!outlines || of !== turn) return;
    Object.assign(outlines, data);
    showOutlines();
  },
  volume({ turn: of, ...data }) {
    if (measuring?.turn !== of) return;
    measuring.volume = data;
    showMeasure();
  },
  file({ blob, name }) {
    setBusy(null);
    download(blob, name);
    toast("Listo: " + name + ", " + number(blob.size / 1e6) + " MB." + (file.origin ? " Trae su sitio en el mapa, con el GPS del dron: puede quedar corrido hasta 3 m." : " Está a escala, pero sin sitio en el mapa: el modelo no lo trae."));
  },
  saved({ blob, triangles, whole }) {
    setBusy(null);
    if (whole) {
      download(blob, baseName() + "-" + Math.round(triangles / 1000) + "k.glb");
      return toast("Listo: " + Math.round(triangles).toLocaleString("en-US") + " triángulos, " + number(blob.size / 1e6, 0) + " MB.");
    }
    download(blob, baseName() + "-con-sombras.glb");
    const several = new Set(opened.parts.map((p) => p.image)).size > 1;
    toast("Listo: " + Math.round(triangles).toLocaleString("en-US") + " triángulos, " + number(blob.size / 1e6, 0) + " MB." + (several ? " Como el modelo trae varias texturas, cada objeto sale en varias mallas." : ""));
  },
  error({ during, message }) {
    if (clock) stopClock();
    setBusy(null);
    if (during === "open") {
      $("step-model").classList.add("error");
      $("model-status").textContent = message;
      if (!opened) {
        flights.show();
        $("stage").hidden = true;
      }
    }
    toast(message);
  },
};

// ---------- El modelo desde las fotos ----------

/** Lo de «Tus vuelos», con las fotos del que se escogió. */
const flights = createFlights($("flights"), {
  toast,
  back: () => (opened ? "al modelo" : null),
  also: (name) => /\.glb$/i.test(name),
  onOther: (model) => open(model),
  onPick: () => $("folder-file").click(),
  onShow: refresh,
  onChange: takeBasket,
});

/** Las fotos escogidas cambiaron: lo que se ve de ellas en el paso. */
function takeBasket() {
  const had = saidBefore !== null;
  const all = flights.all;
  if (all.length && !had) saidBefore = $("model-status").textContent;
  if (!all.length && had) [$("model-status").textContent, saidBefore] = [saidBefore, null];
  basket = flights.photos;
  if (all.length) flights.show();
  const folders = foldersOf(all);
  const used = new Set(basket);
  $("basket").replaceChildren(...folders.map(({ folder, name, count }) => {
    const row = document.createElement("li");
    const title = document.createElement("span");
    title.textContent = name;
    title.title = folder;
    const many = document.createElement("small");
    const own = all.filter((p) => p.folder === folder && used.has(p)).length;
    many.textContent = own < count ? number(own, 0) + " de " + number(count, 0) : count === 1 ? "1 foto" : number(count, 0) + " fotos";
    row.append(title, many);
    return row;
  }));
  if (all.length) {
    const inside = folders.filter((f) => f.folder).length;
    const ignored = all.length - basket.length;
    $("step-model").classList.remove("error");
    $("model-status").textContent = (basket.length === 1 ? "Una foto" : number(basket.length, 0) + " fotos") + (inside > 1 ? " de " + inside + " carpetas" : "") + (ignored ? " y " + (ignored === 1 ? "una ignorada" : number(ignored, 0) + " ignoradas") : "") + ". Añade las que falten, desmarca las que no quieras usar y crea el modelo.";
  }
  refresh();
}

const enough = (photos, least) => photos.length >= least || toast("Escoge todas las fotos del vuelo: con menos de " + least + " no sale un modelo.");
const nameFor = (photos) => "modelo-" + photos[0].name.replace(/\.[^.]*$/, "");

/** Los segundos de cada paso, que siguen corriendo entre un aviso y otro. */
function tick() {
  const list = clock.list();
  drawSteps($("steps"), list, stepsLeft(list, until));
  $("making-time").textContent = timeText(clock.total());
}

function stopClock() {
  clearInterval(ticking);
  clock = null;
  refresh();
}

/**
 * Espera por `start(onProgress)`, que da {promise, stop}, enseñando cómo va y lo que lleva cada paso. Da lo que salga, o null si se canceló
 * o falló. `last`: el último paso; si es "open", el reloj sigue hasta que el modelo se vea.
 */
async function making3d(start, last = "open") {
  const before = $("model-status").textContent;
  $("step-model").classList.remove("error");
  clock = stepClock();
  until = last;
  scene = createMakingView($("making"));
  const mine = scene;
  making = start((step, part, what) => {
    if (!making) return;
    clock.at(step);
    if (what) mine.tell(what);
    const left = part > 0.12 ? (clock.total() * (1 - part)) / part : 0;
    $("model-status").textContent = $("making-step").textContent = stepText(step) + "…";
    $("making-left").textContent = left > 3 ? "Faltan unos " + (left < 20 ? Math.ceil(left) + " s" : timeText(5 * Math.ceil(left / 5))) : "";
    $("make-bar").firstElementChild.style.width = $("making-bar").firstElementChild.style.width = (100 * part).toFixed(1) + "%";
    tick();
  });
  busy = "make";
  ticking = setInterval(tick, 100);
  refresh();
  let out = null;
  try {
    out = await making.promise;
    making = busy = null;
    $("model-status").textContent = before;
  } catch (error) {
    console.error(error);
    making = null;
    handlers.error({ during: "open", message: error.message || "No se pudo hacer el modelo." });
  }
  mine.dispose();
  if (out && last === "open") clock.at("open");
  else stopClock();
  refresh();
  return out;
}

/** Hace el modelo con `photos` o, si ya están alineadas, con `again`. `area` y `faces`: ver modelFromPhotos. Dice si salió. */
async function make3d({ photos = null, again = null, area, faces, name, whole = null }) {
  if (busy) return false;
  const { LEAST_PHOTOS, modelFromPhotos } = await import("./photos-model.js?v=20261229i");
  if (photos && !enough(photos, LEAST_PHOTOS)) return false;
  const out = await making3d((onProgress) => modelFromPhotos(photos, { onProgress, again, area, faces }));
  if (!out) return false;
  const next = new File([out.blob], name + ".glb", { type: "model/gltf-binary" });
  next.made = "Hecho con " + out.used + " de " + out.total + " fotos";
  next.only = area ? " Solo el área escogida: para la sombra de lo que hay alrededor hace falta el modelo entero." : "";
  // El área va con la alineación: el splat se hace de lo mismo.
  next.again = { ...out.again, area };
  next.about = "Guarda detalles de " + number(100 * out.info.voxel) + " cm o más" + (out.info.gpu ? ", con la tarjeta " + out.info.gpu : "") + ".";
  next.sized = out.again.sized;
  next.origin = out.origin;
  next.tops = out.tops;
  next.whole = whole;
  $("latitude").value = out.latitude.toFixed(1);
  if (!whole) flights.close();
  flights.show(false);
  open(next);
  return true;
}

/** Lo que se soltó o se escogió: un modelo, o fotos (`items`, [{file, folder}]) y carpetas que se suman a las que ya estaban. */
async function take({ folders = [], items = [] }, how) {
  if (busy || zone) return;
  const model = items.find(({ file: f }) => /\.glb$/i.test(f.name))?.file;
  // Entre las fotos de un vuelo puede haber también un modelo viejo.
  if (model && !folders.length && items.filter(({ file: f }) => /\.(jpe?g|png)$/i.test(f.name)).length < 3) {
    flights.close();
    return open(model);
  }
  flights.show();
  await flights.take({ folders, items }, how);
}

// ---------- La parte del vuelo que se hace, escogida en la nube ----------

/** Una caja alrededor de la casa que voló el dron. */
const houseIn = ({ job: { cloud, poses, cameras } }) => firstBox(cloud.points, poses.filter((_, i) => !cameras[i].loose).map((p) => p.C));

function showZone() {
  const { area, placed } = zone;
  const size = number(squareMetres(outlineOf(area)), 0) + " m²";
  $("zone-status").textContent =
    area.kind === "box"
      ? "Caja de " + number(area.wide) + " × " + number(area.long) + " m (" + size + "). Arrastra los puntos amarillos para ajustarla; el blanco la mueve y el azul la gira. Incluye lo que pueda darle sombra al techo."
      : area.kind === "corners"
        ? (area.points.length < 3 ? "" : area.points.length + " esquinas, " + size + ". ") + "Toca el techo o el suelo para marcar cada esquina, en orden. Arrastra una para corregirla."
        : "Se hace todo lo que voló el dron, con " + placed.used + " fotos.";
  for (const b of $("zone-kinds").children) {
    b.classList.toggle("selected", b.dataset.kind === area.kind);
    b.setAttribute("aria-pressed", String(b.dataset.kind === area.kind));
    b.hidden = b.dataset.kind === "all" && Boolean(zone.whole);
  }
  refresh();
}

async function openZone(next) {
  try {
    const { createCloudPicker } = await import("./cloud-pick.js?v=20261230b");
    if (busy || zone) return;
    zone = next;
    // Primero se enseña, para que tenga tamaño.
    refresh();
    picker = createCloudPicker($("cloud"), {
      onArea(area) {
        zone.area = area;
        showZone();
      },
    });
    picker.show(zone.placed.job, zone.area);
    setCloudView("side");
    showZone();
  } catch (error) {
    console.error(error);
    closeZone();
    toast("Este navegador no pudo dibujar la nube en 3D.");
  }
}

function closeZone() {
  picker?.dispose();
  picker = zone = null;
  refresh();
}

/** Abre la página del splat con las fotos ya alineadas. `area`: el contorno de lo único que se quiere, si no es todo. */
function openSplat(job, area, name) {
  const page = window.open("splat.html#modelo");
  if (!page) return toast("El navegador no dejó abrir la página del splat. Permite las ventanas de este sitio.");
  // La otra página avisa cuando ya puede recibir: así no hay que alinear las fotos otra vez.
  const give = ({ origin, source, data }) => {
    if (origin !== location.origin || source !== page || data?.type !== "splat-ready") return;
    removeEventListener("message", give);
    page.postMessage({ type: "splat-job", job, area, name: name.replace(/^modelo-/, "") }, location.origin);
  };
  addEventListener("message", give);
}

// ---------- Los techos ----------

function showRoofs() {
  result = outlines = null;
  $("results").hidden = true;
  $("tint-box").hidden = true;
  drawLines();
  paintOver();
  sunny.refresh();
  const area = opened.roofs.filter((r) => chosen.has(r.id)).reduce((s, r) => s + r.area, 0);
  $("roof-status").textContent = !opened.roofs.length
    ? "No encontré ningún techo parejo en este modelo."
    : chosen.size
      ? (chosen.size === 1 ? "Un techo marcado" : chosen.size + " techos marcados") + " en azul, unos " + number(area, 0) + " m². Toca un techo para ponerlo o quitarlo."
      : "Toca en el modelo los techos de la propiedad.";
  refresh();
}

/** Lo que va pintado encima del modelo ahora mismo. */
function paintOver() {
  if (!opened) return;
  const hours = sunny.color();
  if (hours) return view.drape(hours);
  if (outlines && mode !== "edges") return paintRelief();
  if (sunny.open || look === "heights") return view.drape(() => null);
  if (result) return paintResult();
  const label = opened.roofLabel;
  const faint = outlines || look === "shape";
  view.drape((c) => (chosen.has(label[c]) ? [...ROOF, faint ? 45 : 120] : label[c] && !faint ? [255, 255, 255, 46] : null));
}

function pick(cell, touch) {
  if (busy || !opened) return;
  if (spot) return spotAt(touch());
  if (measuring) return measureAt(touch());
  if (outlines && mode === "water") return drainAt(touch());
  if (outlines && mode === "relief") return;
  const { w } = opened.grid;
  // Un poco de margen: el dedo no siempre cae justo en el techo.
  let id = 0;
  for (let r = 0; r <= 3 && !id; r += 1) for (let dy = -r; dy <= r && !id; dy += 1) for (let dx = -r; dx <= r && !id; dx += 1) id = opened.roofLabel[cell + dy * w + dx] || 0;
  if (!id) return toast("Ahí no hay un techo parejo. Los blancos se pueden escoger.");
  if (result || outlines) view.paint(null, []);
  if (chosen.has(id)) chosen.delete(id);
  else chosen.add(id);
  showRoofs();
}

// ---------- Cómo se ve: la foto, la forma, las alturas y el sol ----------

/** Las alturas de los colores, sin contar el 1 % más bajo ni el más alto, y una curva cada tanto que salgan de 8 a 20. */
function heightsShown() {
  const known = Float32Array.from(opened.z.filter((v) => Number.isFinite(v))).sort();
  const [low, high] = [0.01, 0.99].map((q) => known[Math.floor(q * (known.length - 1))] ?? 0);
  const unit = feet ? 0.3048 : 1;
  const every = [0.1, 0.25, 0.5, 1, 2, 5, 10].map((v) => v * unit).find((v) => (high - low) / v <= 20) ?? 20 * unit;
  return { low, high: Math.max(high, low + 0.1), every };
}

function showLegend() {
  if (look !== "heights" || !opened) return;
  const { low, high, every } = heightsShown();
  $("legend-low").textContent = long(low);
  $("legend-high").textContent = long(high);
  $("legend-note").textContent = "Una curva cada " + (feet ? number(every / 0.3048, 2) + " pies" : number(every, 2) + " m");
  view.setLook(look, { low, high, every });
}

function setLook(name) {
  look = name;
  for (const b of $("looks").children) {
    b.classList.toggle("selected", b.dataset.look === name);
    b.setAttribute("aria-pressed", String(b.dataset.look === name));
  }
  $("legend").hidden = name !== "heights";
  $("sun-photo").hidden = name !== "photo";
  $("stage").classList.toggle("with-legend", name === "heights");
  view.setLook(name);
  showLegend();
  paintOver();
}

const place = () => placeFor(Number.parseFloat($("latitude").value) || 18.2, file.origin?.[1] ?? null);

/** Los techos marcados, para contarles el sol. */
function sunnyRoof() {
  const cells = [];
  opened.roofLabel.forEach((id, c) => chosen.has(id) && Number.isFinite(opened.z[c]) && cells.push(c));
  return { grid: opened.grid, z: opened.z, cells };
}

// ---------- Las fotos de un punto ----------

/** Un círculo de `r` metros pegado a la superficie. */
function around([x, y, z], [a, b, c], r) {
  const side = Math.abs(c) > 0.9 ? [1, 0, 0] : [-b / Math.hypot(a, b), a / Math.hypot(a, b), 0];
  const cross = (p, q) => [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
  const v = cross([a, b, c], side);
  const u = cross(v, [a, b, c]);
  return Array.from({ length: 24 }, (_, i) => {
    const [p, q] = [r * Math.cos((i * Math.PI) / 12), r * Math.sin((i * Math.PI) / 12)];
    return [x, y, z].map((w, k) => w + p * u[k] + q * v[k] + 0.02 * [a, b, c][k]);
  });
}

function spotAt(point) {
  if (!point) return;
  spot = { at: point, normal: view.facing() };
  drawLines();
  const { origin } = opened;
  const inPhotos = point.map((v, k) => v + origin[k]);
  shots.show(file.again.job, inPhotos, spot.normal, (from) => view.clear(from.map((v, k) => v - origin[k]), point));
}

function closeSpot() {
  spot = null;
  shots.clear();
  drawLines();
  refresh();
}

// ---------- Los contornos ----------

const seen = (side) => side.seen >= 0.6;
const lengthOf = ({ a, b }) => Math.hypot(a[0] - b[0], a[1] - b[1]);

function drawOutlines() {
  const over = 0.03;
  const on = ({ a, b, c }) => ([x, y]) => [x, y, a * x + b * y + c + over];
  for (const a of outlines.areas) {
    view.loop(a.outline.map(on(a.plane)), AREA, 2);
    for (const q of a.holes) view.loop(q.outline.map(on(a.plane)), GEAR, 2);
  }
  // Por encima del tubo, para que se vea la línea entera.
  view.strokes(outlines.pipes.map((p) => ({ points: p.points.map(([x, y, z]) => [x, y, z + p.clearance + p.diameter + 0.01]), closed: false })), PIPE, 3);
  for (const b of outlines.buildings) {
    const path = b.outline.map(([x, y], i) => [x, y, b.up[i] + over]);
    view.loop(path, HIDDEN, 3, (i) => !seen(b.sides[i]));
    view.loop(path, EDGE, 3, (i) => seen(b.sides[i]));
  }
}

/** El relieve o el agua, de color, encima del techo. */
function paintRelief() {
  const { w, h, cell, x0, y0, z, area, curb } = outlines.relief;
  const { depth } = outlines.water;
  const reach = spans(outlines.relief);
  const deepest = Math.max(0.03, ...outlines.water.ponds.map((p) => p.deep));
  const mix = (colors, t) => {
    const at = Math.max(0, Math.min(1, t)) * (colors.length - 1);
    const k = Math.min(colors.length - 2, Math.floor(at));
    return colors[k].map((v, c) => v + (colors[k + 1][c] - v) * (at - k));
  };
  const picture = document.createElement("canvas");
  [picture.width, picture.height] = [w, h];
  const context = picture.getContext("2d");
  const image = context.createImageData(w, h);
  area.forEach((k, i) => {
    if (!k || curb[i]) return;
    const at = ((h - 1 - Math.floor(i / w)) * w + (i % w)) * 4;
    if (mode === "relief") {
      const [low, high] = reach[k - 1];
      image.data.set([...mix(HEIGHTS, (z[i] - low) / Math.max(0.005, high - low)), 215], at);
    } else if (depth[i] >= 0.005) image.data.set([...mix(DEPTHS, depth[i] / deepest), 190], at);
  });
  context.putImageData(image, 0, 0);
  view.drape(() => null);
  // Ni en las copas ni en lo que hay debajo del techo.
  const [low, high] = [Math.min(...reach.map((r) => r[0])), Math.max(...reach.map((r) => r[1]))];
  view.lay(picture, [x0, y0, x0 + w * cell, y0 + h * cell], low - 0.25, high + 0.25);
}

/** Las curvas de nivel, las orillas de los charcos y los desagües. */
function drawRelief() {
  const { areas, buildings, contours, water, shores } = outlines;
  if (mode === "relief") {
    const lift = (l) => ({ points: l.points.map(([x, y]) => [x, y, contours.base + l.level + 0.02]), closed: l.closed });
    const fifth = (l) => Math.round(l.level / contours.step) % 5 === 0;
    view.strokes(contours.lines.filter((l) => !fifth(l)).map(lift), CURVE, 1);
    view.strokes(contours.lines.filter(fifth).map(lift), CURVE, 2.5);
  } else {
    const on = ({ plane: { a, b, c } }) => ([x, y]) => [x, y, a * x + b * y + c + 0.03];
    view.strokes(shores.map((s) => ({ points: s.points.map(on(areas[s.area])), closed: s.closed })), SHORE, 1.5);
    for (const { at: [x, y], z, supposed } of water.drains) {
      const round = Array.from({ length: 24 }, (_, i) => [x + 0.2 * Math.cos((i * Math.PI) / 12), y + 0.2 * Math.sin((i * Math.PI) / 12), z + 0.05]);
      view.loop(round, DRAIN, supposed ? 2.5 : 5, (i) => !supposed || i % 4 < 2);
    }
  }
  for (const b of buildings) view.loop(b.outline.map(([x, y], i) => [x, y, b.up[i] + 0.03]), EDGE, 1.5);
}

/** Todas las líneas que van sobre el modelo ahora mismo. */
function drawLines() {
  view.clearLines();
  if (result) for (const r of result.rings) view.ring(r, PERIMETER, 3);
  if (outlines && mode === "edges") drawOutlines();
  else if (outlines) drawRelief();
  if (measuring) drawMeasure();
  if (spot?.at) view.loop(around(spot.at, spot.normal, 0.16), SPOT, 4);
  buildLabels();
}

const size = (m2) => (feet ? areaText(m2, true) : number(m2) + " m²");
const long = (m) => lengthText(m, feet);
const deep = (m) => depthText(m, feet);

function edgeRows() {
  const { areas, buildings } = outlines;
  const rows = buildings.map((b, i) => {
    // Un lado tapado por una mata o por el borde del modelo sale de lo que se ve a sus lados.
    const hidden = b.sides.filter((s) => !seen(s)).reduce((s, q) => s + lengthOf(q), 0);
    const around = b.sides.reduce((s, q) => s + lengthOf(q), 0);
    const row = outlineRow(EDGE, buildings.length > 1 ? "Borde exterior " + (i + 1) : "Borde exterior", size(b.size));
    row.append(make("small", "", long(around) + " alrededor." + (hidden > 0.5 ? " Unos " + long(hidden) + " están tapados: ahí, en rosado, es aproximado." : "")));
    return row;
  });
  const lowest = Math.min(...areas.map((a) => a.height));
  areas.forEach((a, i) => {
    const gear = a.holes.reduce((s, q) => s + q.size, 0);
    const { percent: fall, way } = fallOf(a);
    const text = [
      a.height - lowest > 0.05 ? long(a.height - lowest) + " más alta que la más baja" : "",
      "baja " + number(fall) + " % hacia el " + way,
      a.lip ? "pretil de " + deep(a.lip) : "sin pretil",
      gear > 0.05 ? size(gear) + " ocupados por equipos" : "",
    ].filter(Boolean).join(", ");
    const row = outlineRow(AREA, "Área plana " + (i + 1), size(a.size));
    row.append(make("small", "", text[0].toUpperCase() + text.slice(1) + "."));
    rows.push(row);
  });
  const { pipes } = outlines;
  if (pipes.length) {
    const row = outlineRow(PIPE, "Tubería, " + (pipes.length === 1 ? "un tramo" : pipes.length + " tramos"), long(pipes.reduce((s, p) => s + p.length, 0)));
    const list = make("small", "");
    pipes.forEach((p, i) => list.append(make("div", "", `T${i + 1}: ${long(p.length)}, ${deep(p.diameter)} de grueso` + (p.clearance > 0.015 ? `, con ${deep(p.clearance)} libres debajo` : "") + ".")));
    list.append(make("div", "", "El grueso sale de las fotos: puede fallar 1 cm."));
    row.append(list);
    rows.push(row);
  }
  return rows;
}

function reliefRows() {
  const reach = spans(outlines.relief);
  return outlines.areas.map((a, i) => {
    const row = outlineRow("rgb(" + HEIGHTS[1].join(",") + ")", "Área plana " + (i + 1), deep(reach[i][1] - reach[i][0]));
    const { percent: fall, way } = fallOf(a);
    row.append(make("small", "", "De lo más bajo a lo más alto. En conjunto baja " + number(fall) + " % hacia el " + way + "."));
    return row;
  });
}

function waterRows() {
  return outlines.water.ponds.map((p, i) => {
    const row = outlineRow("rgb(" + DEPTHS[1].join(",") + ")", "Charco " + (i + 1), deep(p.deep));
    row.append(make("small", "", size(p.size) + ", " + waterText(p.litres) + "." + (p.sure ? "" : " Dudoso: es tan llano que depende de 2 mm por metro.")));
    return row;
  });
}

function roofNote() {
  const { contours, water } = outlines;
  if (mode === "edges") return "En rojo el borde exterior, en celeste las áreas planas y en anaranjado lo que tienen encima." + (outlines.pipes.length ? " En violeta, la tubería." : "");
  if (mode === "relief") return "Más oscuro es más bajo, en cada área por separado. Una curva cada " + deep(contours.step) + ". Los desniveles de menos de 1 cm pueden ser del modelo.";
  const supposed = water.drains.filter((d) => d.supposed).length;
  const found = water.ponds.length ? "Se quedan unos " + waterText(water.litres) + " en " + size(water.size) + ". " : "No se queda agua de más de 1 cm de hondo. ";
  return found + "Marca los desagües que ya tiene el techo: toca donde están, o tócalos otra vez para quitarlos." + (supposed ? " Un círculo partido es un posible desagüe por el pretil, porque en esa área no has marcado ninguno. Confirma en la obra que se puede." : "") + (water.unknown.length ? " " + noDrain(water.unknown) : "");
}

function showOutlines() {
  paintOver();
  drawLines();
  for (const b of $("roof-modes").children) b.classList.toggle("selected", b.dataset.mode === mode);
  $("roof-note").textContent = roofNote();
  $("outlines").replaceChildren(...{ edges: edgeRows, relief: reliefRows, water: waterRows }[mode]());
  refresh();
}

/** Pone un desagüe ahí, o quita el que haya. */
function drainAt(point) {
  if (!point) return;
  const near = drains.findIndex(([x, y]) => Math.hypot(x - point[0], y - point[1]) < 0.4);
  const { w, h, cell, x0, y0, area } = outlines.relief;
  const [u, v] = [Math.floor((point[0] - x0) / cell), Math.floor((point[1] - y0) / cell)];
  const reach = Math.ceil(0.5 / cell);
  let roof = false;
  for (let y = Math.max(0, v - reach); y <= Math.min(h - 1, v + reach) && !roof; y += 1) for (let x = Math.max(0, u - reach); x <= Math.min(w - 1, u + reach); x += 1) if (area[y * w + x]) roof = true;
  if (near >= 0) drains.splice(near, 1);
  else if (roof) drains.push([point[0], point[1]]);
  else return toast("Ahí no hay techo plano. Toca el techo, junto al desagüe.");
  worker.postMessage({ type: "drain", drains, turn: (turn += 1) });
}

function outlineRow(color, name, size) {
  const row = make("div", "modelo-object");
  row.style.setProperty("--c", color);
  row.append(make("i"), make("span", "", name), make("b", "", size));
  return row;
}

// ---------- El resultado ----------

const colorOf = (o) => COLORS[result.objects.indexOf(o) % COLORS.length];

function showResult() {
  const { total, objects, label } = result;
  const colors = {};
  for (const o of objects) colors[o.id] = colorOf(o);
  view.paint(label, colors);
  mode = "edges";
  if (outlines) showOutlines();
  else {
    paintOver();
    drawLines();
  }
  $("tint-box").hidden = !objects.length;
  $("tint").checked = true;

  $("results").hidden = false;
  $("stats").replaceChildren(
    ...[
      ["Al año", short(total.year)],
      [objects.length ? MONTHS[total.worst] : "Peor mes", short(total.months[total.worst])],
      ["Perímetro", number(result.borderArea, 0) + " m²"],
    ].map(([k, v]) => {
      const box = make("div", "stat");
      box.append(make("div", "k", k), make("div", "v", v));
      return box;
    }),
  );
  drawMonths(total);
  $("own-note").textContent = "Por lo que hay alrededor. Las paredes y equipos del propio edificio tapan aparte un " + percent(result.own) + "." + (result.wires ? " Los cables quitan " + percent(result.wires.year) + ", ya contado." : "");
  $("none-note").hidden = objects.length > 0;
  $("objects").replaceChildren(...objects.map(objectRow));
  $("warnings").replaceChildren(...warnings().map((t) => make("div", "ppk-warning", t)));
  const seconds = result.time < 950 ? "menos de un segundo" : number(result.time / 1000, 0) + " s";
  $("sun-status").textContent = result.rays.toLocaleString("en-US") + " rayos de sol en " + seconds + ", con " + (result.engine === "gpu" ? "la tarjeta gráfica." : "el procesador.");
  refresh();
  $("results").scrollIntoView({ block: "start", behavior: "smooth" });
}

/** Lo que se pierde cada mes, en barras. Al tocar un mes se ve su sol sobre el modelo. */
function drawMonths({ months, worst }) {
  const most = Math.max(5, ...months);
  const usual = "Toca un mes para ver su sol sobre el modelo.";
  $("months-note").textContent = usual;
  $("months").replaceChildren(
    ...months.map((v, i) => {
      const b = make("button", i === worst && v > 0 ? "worst" : "");
      b.type = "button";
      const bar = make("i");
      bar.style.height = Math.max(1, (70 * v) / most) + "px";
      b.append(make("b", "", i === worst && v > 0 ? short(v) : ""), bar, make("span", "", MONTHS[i][0].toUpperCase()));
      const text = MONTHS[i][0].toUpperCase() + MONTHS[i].slice(1) + ": pierde el " + short(v) + " del sol directo.";
      b.setAttribute("aria-label", text);
      for (const type of ["pointerenter", "focus"]) b.addEventListener(type, () => ($("months-note").textContent = text));
      for (const type of ["pointerleave", "blur"]) b.addEventListener(type, () => ($("months-note").textContent = usual));
      b.addEventListener("click", () => {
        if (spot) closeSpot();
        if (measuring) measure(null);
        sunny.show(i);
      });
      return b;
    }),
  );
}

/** El techo de la propiedad, con su orilla. */
function paintResult() {
  const { inside } = result;
  const { w } = opened.grid;
  const edge = (c) => inside[c] && [1, 2, w, 2 * w].some((d) => !inside[c - d] || !inside[c + d]);
  view.drape((c) => (inside[c] ? [...ROOF, edge(c) ? 255 : 40] : null));
}

function make(tag, name, text) {
  const e = document.createElement(tag);
  if (name) e.className = name;
  if (text !== undefined) e.textContent = text;
  return e;
}

function objectRow(o) {
  const row = make("div", "modelo-object");
  row.style.setProperty("--c", colorOf(o));
  const input = make("input");
  input.value = o.name;
  input.setAttribute("aria-label", "Nombre de " + o.name);
  input.maxLength = 40;
  input.addEventListener("input", () => {
    o.name = input.value.trim() || o.kind;
    buildLabels();
  });
  const height = o.over > 0.3 ? number(o.over) + " m más alto que el techo" : "a la altura del techo";
  row.append(make("i"), input, make("b", "", percent(o.year)), make("small", "", "Al " + o.side + ", a " + number(o.distance) + " m, " + height + ". Peor mes: " + MONTHS[o.worst] + ", " + percent(o.months[o.worst]) + "."));
  row.addEventListener("pointerenter", () => $("tint").checked && view.tint(true, o.id));
  row.addEventListener("pointerleave", () => view.tint($("tint").checked));
  return row;
}

function warnings() {
  const out = [];
  const cut = result.objects.filter((o) => o.cut).map((o) => "«" + o.name + "»");
  if (cut.length) out.push("Al modelo le falta una parte de " + cut.join(" y de ") + ": puede dar más sombra de la que dice aquí.");
  // Lo que quede más allá del modelo no se cuenta.
  const short = result.reach.filter((r) => r.sun > 5 && r.missed < 4).sort((a, b) => a.distance - b.distance);
  if (short.length) {
    const sides = short.map((r) => number(r.distance, 0) + " m al " + r.side).join(", ");
    out.push("El modelo solo llega a " + sides + ". Si más allá hay algo que pase el techo por unos " + number(Math.min(...short.map((r) => r.missed)), 0) + " m o más, su sombra no está contada.");
  }
  return out;
}

/** Lo que mide cada lado: los del borde exterior y, donde quepan, los de las áreas. */
function sideTags() {
  const { areas, buildings } = outlines;
  const middle = ({ a, b }, z) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, z];
  const outside = buildings.flatMap((b) => b.sides.map((s, i) => ({ long: lengthOf(s), color: EDGE, at: middle(s, b.up[i]) })));
  const inner = areas.flatMap(({ outline, plane: { a, b, c } }) =>
    outline.map((p, i) => {
      const side = { a: p, b: outline[(i + 1) % outline.length] };
      const [x, y] = middle(side);
      return { long: lengthOf(side), color: AREA, at: [x, y, a * x + b * y + c] };
    }),
  );
  return [...outside, ...inner].filter((s) => s.long >= 0.6).sort((a, b) => b.long - a.long).map((s) => ({ ...s, text: long(s.long), quiet: true }));
}

function buildLabels() {
  const { x0, y0, cell } = opened.grid;
  const middle = (o) => [x0 + (o.center[0] + 0.5) * cell, y0 + (o.center[1] + 0.5) * cell];
  tags = [
    ...(measuring ? measureTags() : []),
    ...(result?.objects ?? []).map((o) => ({ text: o.name + ": " + percent(o.year), color: colorOf(o), at: [...middle(o), view.heightAt(...middle(o))] })),
    ...(outlines && mode === "edges" && !result && !measuring ? sideTags() : []),
    ...(outlines && mode === "edges" && !measuring ? pipeTags(outlines.pipes).map((at, i) => ({ text: "T" + (i + 1), color: PIPE, at, quiet: true })) : []),
    ...(outlines && mode === "water" ? outlines.water.ponds.map((p, i) => ({ text: String(i + 1), color: SHORE, at: [...p.at, view.heightAt(...p.at)] })) : []),
  ];
  $("labels").replaceChildren(
    ...tags.map(({ text, color, quiet }) => {
      const e = make("span", quiet ? "modelo-size" : "", text);
      e.style.setProperty("--c", color);
      return e;
    }),
  );
  // Lo que ocupa cada uno, una sola vez: medirlo cada vez que se mueve el modelo lo haría lento.
  tags.forEach((t, i) => (t.box = [$("labels").children[i].offsetWidth, $("labels").children[i].offsetHeight]));
  placeLabels();
}

/** Los letreros van sobre su sitio, sin encimarse. */
function labelSpots() {
  const placed = [];
  return tags.map(({ at, quiet, box: [w, h] }) => {
    const p = view.project(...at);
    if (!p) return null;
    const spot = [p[0] - w / 2, p[1] - h / 2, w, h];
    for (let k = 0; k < 12; k += 1) {
      const over = placed.find((q) => spot[0] < q[0] + q[2] && spot[0] + w > q[0] && spot[1] < q[1] + q[3] && spot[1] + h > q[1]);
      if (!over) break;
      if (quiet) return null;
      spot[1] = over[1] - h - 3;
    }
    placed.push(spot);
    return spot;
  });
}

function placeLabels() {
  if (!opened) return;
  labelSpots().forEach((s, i) => {
    const e = $("labels").children[i];
    if (!e) return;
    e.hidden = !s;
    if (s) e.style.transform = "translate(" + Math.round(s[0]) + "px, " + Math.round(s[1]) + "px)";
  });
}

// ---------- Medir ----------

/** El punto tocado, o la esquina de un contorno si queda a unos píxeles. */
function snapped(point) {
  const here = view.project(...point);
  const corners = outlines ? [
    ...outlines.buildings.flatMap((b) => b.outline.map(([x, y], i) => [x, y, b.up[i]])),
    ...outlines.areas.flatMap(({ outline, plane: { a, b, c } }) => outline.map(([x, y]) => [x, y, a * x + b * y + c])),
  ] : [];
  let [best, far] = [point, 12];
  for (const q of corners) {
    const p = view.project(...q);
    const d = p ? Math.hypot(p[0] - here[0], p[1] - here[1]) : Infinity;
    if (d < far) [best, far] = [q, d];
  }
  return best;
}

function measureAt(point) {
  if (!point) return;
  measuring.points.push(snapped(point));
  changedMeasure();
}

function changedMeasure() {
  const { kind, points } = measuring;
  measuring.volume = null;
  measuring.turn = turn += 1;
  if (kind === "area" && points.length > 2 && !crossed(points)) worker.postMessage({ type: "volume", points, turn });
  drawLines();
  showMeasure();
}

function drawMeasure() {
  const { kind, points } = measuring;
  const up = points.map(([x, y, z]) => [x, y, z + 0.03]);
  view.strokes([{ points: up, closed: kind === "area" && points.length > 2 }], RULER, 3);
  for (const [x, y, z] of up) view.strokes([{ points: Array.from({ length: 12 }, (_, i) => [x + 0.07 * Math.cos((i * Math.PI) / 6), y + 0.07 * Math.sin((i * Math.PI) / 6), z]), closed: true }], RULER, 3);
}

function measureTags() {
  const { kind, points } = measuring;
  const n = points.length;
  const sides = points.map((a, i) => [a, points[(i + 1) % n]]).slice(0, kind === "area" && n > 2 ? n : Math.max(0, n - 1));
  return sides.map(([a, b]) => ({ text: long(lineOf([a, b]).sloped), color: RULER, at: a.map((v, k) => (v + b[k]) / 2) }));
}

function showMeasure() {
  const { kind, points, volume } = measuring;
  const rows = [];
  const say = (name, value) => rows.push(make("span", "", name), make("b", "", value));
  let note = "";
  if (kind === "line") {
    if (points.length < 2) note = points.length ? "Toca el otro punto." : "Toca dos puntos o más en el modelo. Cerca de una esquina del contorno, el punto cae en ella.";
    else {
      const { flat, sloped, rise } = lineOf(points);
      say("En planta", long(flat));
      say("Por la superficie", long(sloped));
      say(rise < 0 ? "Baja" : "Sube", long(Math.abs(rise)) + (flat > 0.3 ? " (" + number((100 * Math.abs(rise)) / flat) + " %)" : ""));
    }
  } else if (points.length < 3) note = "Toca las esquinas del área, en orden: por lo menos tres.";
  else if (crossed(points)) note = "Los lados se cruzan. Toca las esquinas en orden.";
  else {
    const { flat, sloped, around } = areaOf3d(points);
    say("Área en planta", size(flat));
    say("Área inclinada", size(sloped));
    say("Alrededor", long(around));
    if (volume) {
      const cubic = (m3) => (feet ? number(m3 / 0.3048 ** 3) + " p³" : number(m3, 2) + " m³");
      say("Sobresale", cubic(volume.over));
      say("Se hunde", cubic(volume.under));
      note = "El volumen se cuenta desde el plano que pasa por las esquinas." + (volume.seen < 0.98 ? " Al modelo le falta una parte ahí adentro." : "");
    }
  }
  $("measure-size").hidden = kind !== "line" || points.length !== 2;
  $("measure-status").replaceChildren(...rows, ...(note ? [make("small", "", note)] : []));
  for (const b of $("measure-kinds").children) b.classList.toggle("selected", b.dataset.kind === kind);
  refresh();
}

/** De dónde sale el tamaño del modelo. */
const sizeText = () => (file.sized ? "Tamaño corregido con una medida real de " + long(file.sized) + "." : file.made ? "La escala es la del GPS del dron." : "");

/** El modelo de este archivo, `k` veces más grande: con sus alturas, su alineación y el modelo entero de donde salió. */
async function resized(from, k, real) {
  const again = sizedAgain(from.again, k);
  if (again) again.sized = real;
  const { made, only, about, steps, origin, whole } = from;
  const next = new File([await sizedGlb(from, k)], from.name, { type: "model/gltf-binary" });
  return Object.assign(next, { made, only, about, steps, origin, again, sized: real, tops: sizedTops(from.tops, k), whole: whole && (await resized(whole, k, real)) });
}

/** Pone el modelo del tamaño que diga una medida tomada en el sitio, entre los dos puntos tocados. */
async function applySize() {
  if (busy || measuring?.points.length !== 2) return;
  const was = lineOf(measuring.points).sloped;
  const real = lengthFrom($("measure-real").value, feet);
  if (!real) return toast("Escribe la medida así: " + (feet ? "40.5, o 40' 6\"." : "12.45."));
  const k = real / was;
  if (!(Math.abs(k - 1) <= MOST)) return toast("El modelo dice " + long(was) + " y escribiste " + long(real) + ". Es mucha diferencia: revisa los dos puntos y la unidad.");
  const from = file;
  setBusy("size", "Corrigiendo el tamaño");
  try {
    const next = Object.assign(await resized(from, k, real), { before: from });
    setBusy(null);
    const change = number(100 * Math.abs(k - 1), 2) + " %";
    reopen(next, "El modelo quedó " + change + (k < 1 ? " más pequeño." : " más grande.") + " «Deshacer», en «Retocar la malla», lo devuelve.");
  } catch (error) {
    console.error(error);
    handlers.error({ during: "size", message: error.message });
  }
}

function measure(kind) {
  measuring = kind && { kind, points: [], volume: null, turn: 0 };
  drawLines();
  if (kind) showMeasure();
  else refresh();
}

// ---------- Archivos ----------

const baseName = () => (file?.name ?? "modelo").replace(/\.glb$/i, "");
const wholeName = () => baseName() + (file.before ? "-retocado" : "") + ".glb";

function download(blob, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

function savePlan() {
  setView("top");
  const picture = view.snapshot();
  const k = picture.width / $("stage").clientWidth;
  const foot = 64;
  const out = document.createElement("canvas");
  out.width = picture.width;
  out.height = picture.height + foot * k;
  const c = out.getContext("2d");
  c.fillStyle = "#ffffff";
  c.fillRect(0, 0, out.width, out.height);
  c.drawImage(picture, 0, 0);
  c.scale(k, k);
  c.textBaseline = "middle";
  c.font = '600 12px "Inter", system-ui, sans-serif';
  labelSpots().forEach((s, i) => {
    if (!s) return;
    c.fillStyle = "rgba(12, 16, 20, 0.86)";
    c.strokeStyle = tags[i].color;
    c.lineWidth = 2;
    c.beginPath();
    c.roundRect(s[0], s[1], s[2], s[3], 8);
    c.fill();
    c.stroke();
    c.fillStyle = "#ffffff";
    c.fillText(tags[i].text, s[0] + 10, s[1] + s[3] / 2 + 0.5);
  });
  const y = picture.height / k;
  c.fillStyle = "#14181c";
  c.fillText(baseName() + ": lo que hay alrededor le quita al techo " + percent(result.total.year) + " del sol directo del año.", 14, y + 20);
  c.font = '400 12px "Inter", system-ui, sans-serif';
  c.fillText("Azul: techos de la propiedad. Amarillo: perímetro propuesto, " + number(result.borderArea, 0) + " m². Norte hacia arriba.", 14, y + 43);
  out.toBlob((blob) => download(blob, baseName() + "-sombra.png"), "image/png");
}

/** Dónde queda en el mapa la esquina de arriba a la izquierda, [x, y], de una imagen con `cell` metros por píxel. Sin origen, en metros. */
function placeOf([x, y], cell) {
  if (!file.origin) return { west: x, north: y, across: cell, down: cell };
  const [lat, lon] = file.origin;
  const [east, north] = metresPerDegree(lat);
  return { west: lon + (x + opened.origin[0]) / east, north: lat + (y + opened.origin[1]) / north, across: cell / east, down: cell / north, degrees: true };
}

/** El modelo entero en una imagen de `cell` metros por píxel, más gruesa si no cabe. */
function wholeBox(cell, most) {
  const [w, h] = opened.size;
  const step = Math.max(cell, Math.sqrt((w * h) / most));
  const [across, down] = [Math.ceil(w / step), Math.ceil(h / step)];
  return { cell: step, box: [(-across * step) / 2, (-down * step) / 2, (across * step) / 2, (down * step) / 2] };
}

/** Deja que la página enseñe lo que está haciendo antes de trabarse un momento. */
const shown = () => new Promise((ok) => requestAnimationFrame(() => setTimeout(ok)));

async function saveOrtho() {
  setBusy("maps", "Dibujando la ortofoto");
  await shown();
  try {
    const { cell, box } = wholeBox(0.01, 6e7);
    const picture = view.ortho({ box, cell });
    const { data } = picture.getContext("2d").getImageData(0, 0, picture.width, picture.height);
    const pixels = new Uint8Array(data.buffer);
    worker.postMessage({ type: "photo", width: picture.width, height: picture.height, data: pixels, place: placeOf([box[0], box[3]], cell), name: baseName() + "-ortofoto.tif" }, [pixels.buffer]);
  } catch (error) {
    console.error(error);
    handlers.error({ during: "maps", message: "No alcanzó la memoria para la ortofoto." });
  }
}

function saveHeights() {
  setBusy("maps", "Escribiendo las alturas");
  const { cell, box } = wholeBox(0.03, 2e7);
  worker.postMessage({ type: "heights", cell, box, place: placeOf([box[0], box[3]], cell), name: baseName() + "-alturas.tif" });
}

/** El plano del techo en PDF, a escala. */
async function saveSheet() {
  setBusy("sheet", "Haciendo el plano");
  await shown();
  try {
    const { box } = sheetFor(outlines);
    const cell = Math.max(0.01, Math.sqrt(((box[2] - box[0]) * (box[3] - box[1])) / 2.5e7));
    const picture = view.ortho({ box, cell, under: outlines.under });
    // Donde al quitar una copa no queda nada, la copa; y donde no hay modelo, blanco: un JPG no tiene transparencia.
    const context = picture.getContext("2d");
    context.globalCompositeOperation = "destination-over";
    context.drawImage(view.ortho({ box, cell }), 0, 0);
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, picture.width, picture.height);
    const jpeg = new Uint8Array(await (await new Promise((ok) => picture.toBlob(ok, "image/jpeg", 0.88))).arrayBuffer());
    const { blob, scale } = roofPlan({
      outlines,
      photo: { jpeg, size: [picture.width, picture.height], box: [box[0], box[3] - picture.height * cell, box[0] + picture.width * cell, box[3]] },
      relief: outlines,
      title: $("sheet-title").value.trim() || "Plano del techo",
      feet,
      notes: [
        file.sized || !file.made ? sizeText() || "La escala es la del modelo que se abrió." : sizeText().slice(0, -1) + ": puede fallar hasta 1 %. Comprueba en el sitio una medida larga.",
        "Hecho el " + new Date().toLocaleDateString("es-PR", { day: "numeric", month: "long", year: "numeric" }) + ".",
      ],
    });
    download(blob, baseName() + "-plano.pdf");
    setBusy(null);
    toast("Listo: dos hojas a escala 1:" + scale + ". Imprímelas al 100 %, sin ajustar a la página.");
  } catch (error) {
    console.error(error);
    handlers.error({ during: "sheet", message: "No se pudo hacer el plano." });
  }
}

// ---------- Botones ----------

function setView(kind) {
  // Con los contornos, de cerca.
  const all = outlines?.buildings.flatMap((b) => b.outline);
  const [xs, ys] = [all?.map((p) => p[0]), all?.map((p) => p[1])];
  view[kind === "top" ? "fromAbove" : "fromSide"](all && [Math.min(...xs) - 1, Math.min(...ys) - 1, Math.max(...xs) + 1, Math.max(...ys) + 1]);
  $("view-top").classList.toggle("selected", kind === "top");
  $("view-side").classList.toggle("selected", kind !== "top");
}

function setCloudView(kind) {
  picker[kind === "top" ? "fromAbove" : "fromSide"]();
  $("cloud-top").classList.toggle("selected", kind === "top");
  $("cloud-side").classList.toggle("selected", kind !== "top");
}

$("model-button").addEventListener("click", () => $("model-file").click());
$("drop").addEventListener("click", () => ($("folder-button").hidden ? $("photos-file").click() : flights.pickFolder()));
$("model-file").addEventListener("change", (e) => {
  if (e.target.files[0]) open(e.target.files[0]);
  e.target.value = "";
});
$("photos-button").addEventListener("click", () => $("photos-file").click());
$("folder-button").addEventListener("click", () => flights.pickFolder());
$("flights-button").addEventListener("click", () => flights.show());
for (const id of ["photos-file", "folder-file"]) {
  $(id).addEventListener("change", (e) => {
    const picked = [...e.target.files].map((f) => ({ file: f, folder: folderOf(f) }));
    e.target.value = "";
    if (picked.length) take({ items: picked });
  });
}
$("make-button").addEventListener("click", () => {
  const photos = basket.map((p) => p.file);
  make3d({ photos, name: nameFor(photos) });
});
$("area-first").addEventListener("click", async () => {
  const photos = basket.map((p) => p.file);
  const { ALIGNING, LEAST_PHOTOS, placePhotos } = await import("./photos-model.js?v=20261229i");
  if (busy || !enough(photos, LEAST_PHOTOS)) return;
  const placed = await making3d((onProgress) => placePhotos(photos, { onProgress: (step, part, what) => onProgress(step, part / ALIGNING, what) }), "adjust");
  if (placed) openZone({ placed, area: houseIn(placed), name: nameFor(photos), whole: null });
});
$("make-cancel").addEventListener("click", () => {
  making?.stop();
  toast("Modelo cancelado.");
});
$("keep-model").addEventListener("click", () => {
  const limit = Number($("keep-limit").value);
  if (!limit || limit >= opened.triangles) return download(file, wholeName());
  setBusy("save", "Aligerando el modelo");
  worker.postMessage({ type: "lighten", limit });
});
$("whole-button").addEventListener("click", () => open(file.whole));
$("retouch-tool").replaceChildren(...Object.entries(TOOLS).map(([key, { name }]) => new Option(name, key)));
chooseTool();
$("retouch-tool").addEventListener("change", chooseTool);
$("retouch").addEventListener("toggle", () => file && showFacts());
$("retouch-go").addEventListener("click", applyTool);
$("retouch-undo").addEventListener("click", () => !busy && reopen(file.before, "El modelo volvió a como estaba antes del último cambio."));
$("retouch-save").addEventListener("click", () => download(file, wholeName()));
$("splat-button").addEventListener("click", () => openSplat(file.again.job, file.again.area, baseName()));
$("zone-splat").addEventListener("click", () => {
  const some = zone.area.kind !== "all";
  openSplat(zone.placed.job, some ? outlineOf(zone.area) : undefined, zone.name + (some ? "-casa" : ""));
});
$("zone-button").addEventListener("click", () => openZone({ placed: file.again, area: houseIn(file.again), name: baseName().replace(/-casa$/, ""), whole: file.whole ?? file }));
$("zone-kinds").addEventListener("click", ({ target: { dataset } }) => {
  if (!dataset.kind || dataset.kind === zone.area.kind) return;
  zone.area = dataset.kind === "all" ? EVERYTHING : dataset.kind === "box" ? houseIn(zone.placed) : { kind: "corners", points: [] };
  picker.set(zone.area);
  showZone();
});
$("zone-undo").addEventListener("click", () => {
  zone.area = { ...zone.area, points: zone.area.points.slice(0, -1) };
  picker.set(zone.area);
  showZone();
});
$("zone-cancel").addEventListener("click", closeZone);
$("zone-make").addEventListener("click", async () => {
  const given = zone;
  const some = given.area.kind !== "all";
  // La nube suelta la tarjeta gráfica, que hace falta para el modelo. Si no sale, se vuelve a ella.
  closeZone();
  const part = some ? { area: outlineOf(given.area), faces: LOT_FACES, name: given.name + "-casa" } : { name: given.name };
  if (!(await make3d({ again: given.placed, whole: given.whole, ...part }))) openZone(given);
});
$("cloud-top").addEventListener("click", () => setCloudView("top"));
$("cloud-side").addEventListener("click", () => setCloudView("side"));
$("view-top").addEventListener("click", () => setView("top"));
$("view-side").addEventListener("click", () => setView("side"));
$("tint").addEventListener("change", (e) => view.tint(e.target.checked));
$("outline-button").addEventListener("click", () => {
  setBusy("outline", "Sacando los contornos");
  worker.postMessage({ type: "outline", chosen: [...chosen] });
});
$("roof-modes").addEventListener("click", ({ target: { dataset } }) => {
  if (!dataset.mode || dataset.mode === mode) return;
  mode = dataset.mode;
  if (mode !== "edges" && $("sun-hours").checked) {
    $("sun-hours").checked = false;
    sunny.refresh();
  }
  showOutlines();
});
$("units").addEventListener("change", (e) => {
  feet = e.target.value === "ft";
  try {
    localStorage.setItem("mini4pro.feet", feet ? "1" : "");
  } catch {}
  showOutlines();
  showLegend();
  if (measuring) showMeasure();
});
$("ortho-save").addEventListener("click", saveOrtho);
$("heights-save").addEventListener("click", saveHeights);
$("sheet-save").addEventListener("click", saveSheet);
$("measure-button").addEventListener("click", () => {
  if (spot) closeSpot();
  measure("line");
});
$("looks").addEventListener("click", ({ target: { dataset } }) => dataset.look && setLook(dataset.look));
$("sun-button").addEventListener("click", () => {
  if (spot) closeSpot();
  sunny.toggle();
});
$("sun-close").addEventListener("click", () => sunny.toggle(false));
$("sun-colors").style.background = "linear-gradient(90deg, " + hoursColors() + ")";
$("latitude").addEventListener("change", () => sunny?.refresh());
$("spot-button").addEventListener("click", () => {
  if (spot) return closeSpot();
  if (sunny.open) sunny.toggle(false);
  spot = { at: null, normal: null };
  shots.clear();
  refresh();
});
$("spot-close").addEventListener("click", closeSpot);
$("measure-kinds").addEventListener("click", ({ target: { dataset } }) => dataset.kind && dataset.kind !== measuring.kind && measure(dataset.kind));
$("measure-undo").addEventListener("click", () => {
  measuring.points.pop();
  changedMeasure();
});
$("measure-clear").addEventListener("click", () => measure(measuring.kind));
$("measure-size").addEventListener("submit", (event) => {
  event.preventDefault();
  applySize();
});
$("measure-close").addEventListener("click", () => measure(null));
$("outline-save").addEventListener("click", () => download(new Blob([outlines.dxf], { type: "image/vnd.dxf" }), baseName() + "-contornos.dxf"));
$("calculate").addEventListener("click", () => {
  const latitude = Number.parseFloat($("latitude").value);
  if (!(Math.abs(latitude) <= 60)) return toast("Pon la latitud del sitio, entre -60 y 60. Puerto Rico está en 18.2.");
  setBusy("calculate", "Calculando", 0.02);
  worker.postMessage({ type: "calculate", chosen: [...chosen], latitude });
});
$("save-model").addEventListener("click", () => {
  setBusy("save", "Escribiendo el GLB");
  worker.postMessage({ type: "save", names: Object.fromEntries(result.objects.map((o) => [o.id, o.name])), crop: $("crop").checked, limit: Number($("limit").value) });
});
$("save-plan").addEventListener("click", savePlan);

let veil = 0;
addEventListener("dragenter", (e) => {
  if (!e.dataTransfer?.types.includes("Files")) return;
  veil += 1;
  $("drop-veil").hidden = false;
});
addEventListener("dragleave", () => {
  veil = Math.max(0, veil - 1);
  $("drop-veil").hidden = veil === 0;
});
addEventListener("dragover", (e) => e.preventDefault());
addEventListener("drop", (e) => {
  e.preventDefault();
  veil = 0;
  $("drop-veil").hidden = true;
  droppedFolders(e.dataTransfer).then((dropped) => (dropped.folders.length || dropped.items.length) && take(dropped, { drop: true }));
});

try {
  feet = Boolean(localStorage.getItem("mini4pro.feet"));
} catch {}
$("units").value = feet ? "ft" : "m";
start();
refresh();
flights.start();
