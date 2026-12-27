// La página de la sombra del techo: abre un GLB o lo hace con las fotos (photos-model.js), entero o solo la casa; deja escoger los techos, calcula qué les da sombra en el año y da el modelo
// partido en objetos. El trabajo pesado está en modelo-worker.js y el dibujo en modelo-view.js.
import { EVERYTHING, firstBox, outlineOf, squareMetres } from "./cloud-area.js?v=20261227e";
import { createModelView } from "./modelo-view.js?v=20261226i";
import { droppedFiles } from "./dropped.js?v=20261226j";
import { folderOf, foldersOf, inOrder } from "./photo-folders.js?v=20261226j";
import { MONTHS } from "./shade.js?v=20261226c";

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
const number = (v, d = 1) => v.toLocaleString("es-PR", { minimumFractionDigits: d, maximumFractionDigits: d });
const short = (v) => (v < 0.05 ? "0" : number(v)) + " %";
const percent = (v) => (v < 0.1 ? "menos de 0.1" : number(v)) + " %";

let worker = null;
let view = null;
let opened = null;
let chosen = new Set();
let result = null;
/** Los contornos de los techos marcados: {areas, buildings, dxf}. */
let outlines = null;
let file = null;
let busy = null;
let toastTimer = 0;
/** El modelo que se está haciendo con las fotos: {promise, stop}. */
let making = null;
/** Las fotos escogidas para el próximo modelo, [{file, folder}], y lo que decía la página antes de escogerlas. */
let basket = [];
let saidBefore = "";
/** La parte del vuelo que se está escogiendo en la nube: {placed (la alineación), area, name, whole (el modelo entero, si ya se hizo)}. */
let zone = null;
/** El dibujo de esa nube. */
let picker = null;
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
  $("make-button").disabled = $("area-first").disabled = $("basket-clear").disabled = Boolean(busy);
  $("photos-button").hidden = away;
  $("model-button").hidden = away || basket.length > 0;
  $("basket").hidden = $("make-button").hidden = $("area-first").hidden = $("basket-clear").hidden = away || !basket.length;
  $("folder-button").textContent = basket.length ? "Añadir carpeta" : opened ? "Otra carpeta" : "Escoger carpeta";
  $("photos-button").textContent = basket.length ? "Añadir fotos" : opened ? "Otras fotos" : "Escoger fotos";
  $("folder-button").classList.toggle("primary", !basket.length);
  $("folder-button").classList.toggle("outline", basket.length > 0);
  $("folder-button").hidden = away || !("webkitdirectory" in $("folder-file"));
  $("make-cancel").hidden = $("make-bar").hidden = !making;
  $("made").hidden = !file?.made || !opened || away;
  $("zone").hidden = $("cloud").hidden = !zone || Boolean(making);
  $("model-status").hidden = Boolean(zone);
  $("whole-button").hidden = !file?.whole;
  $("keep-model").disabled = $("zone-button").disabled = $("whole-button").disabled = Boolean(busy);
  $("zone-make").disabled = Boolean(busy) || (zone?.area.kind === "corners" && zone.area.points.length < 3);
  $("zone-undo").hidden = zone?.area.kind !== "corners";
  $("zone-undo").disabled = !zone?.area.points?.length;
  $("calculate").disabled = $("outline-button").disabled = Boolean(busy) || !chosen.size || Boolean(zone);
  $("outline-save").disabled = Boolean(busy);
  $("outline-save").hidden = $("outlines").hidden = !outlines;
  $("save-model").disabled = Boolean(busy) || !result;
  $("save-plan").disabled = Boolean(busy) || !result;
  $("step-roof").classList.toggle("waiting", !opened);
  $("step-sun").classList.toggle("waiting", !opened);
  $("step-model").classList.toggle("done", Boolean(opened));
  $("step-roof").classList.toggle("done", chosen.size > 0);
  $("step-sun").classList.toggle("done", Boolean(result));
}

function start() {
  worker = new Worker("modelo-worker.js?v=20261226i", { type: "module" });
  worker.addEventListener("message", ({ data }) => handlers[data.type](data));
  worker.addEventListener("error", (e) => handlers.error({ during: busy, message: e.message || "La página no pudo cargar su cálculo. Recárgala." }));
}

function open(next) {
  if (busy) return;
  file = next;
  $("model-button").textContent = "Escoger GLB";
  opened = result = outlines = null;
  chosen = new Set();
  $("results").hidden = true;
  $("step-model").classList.remove("error");
  setBusy("open", "Abriendo " + file.name);
  worker.postMessage({ type: "open", file });
}

const handlers = {
  progress({ text, part }) {
    if (busy) setBusy(busy, text, part);
  },
  async opened(data) {
    opened = data;
    const [w, h] = data.size;
    $("model-status").textContent = file.name + ": " + data.triangles.toLocaleString("en-US") + " triángulos, " + number(w, 0) + " × " + number(h, 0) + " m." + (file.made ? " " + file.made : "") + (data.textured ? "" : " Sin textura: los árboles se reconocen peor.");
    $("drop").hidden = true;
    $("stage").hidden = false;
    $("model-button").textContent = "Otro GLB";
    $("tint-box").hidden = true;
    try {
      view ??= createModelView($("stage"), { onPick: pick, onMove: placeLabels });
      view.resize();
      await view.show(data);
      setView("top");
    } catch (error) {
      console.error(error);
      return handlers.error({ during: "open", message: "Este navegador no pudo dibujar el modelo en 3D." });
    }
    chosen = new Set(data.suggested);
    setBusy(null);
    showRoofs();
  },
  calculated(data) {
    result = data;
    setBusy(null);
    showResult();
  },
  outlined(data) {
    outlines = data;
    setBusy(null);
    showOutlines();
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
    setBusy(null);
    if (during === "open") {
      $("step-model").classList.add("error");
      $("model-status").textContent = message;
      if (!opened) {
        $("drop").hidden = false;
        $("stage").hidden = true;
      }
    }
    toast(message);
  },
};

// ---------- El modelo desde las fotos ----------

/** Cambia las fotos escogidas y lo que se ve de ellas. */
function setBasket(items) {
  if (items.length && !basket.length) saidBefore = $("model-status").textContent;
  if (!items.length && basket.length) $("model-status").textContent = saidBefore;
  basket = items;
  const folders = foldersOf(basket);
  $("basket").replaceChildren(...folders.map(({ folder, name, count }) => {
    const row = document.createElement("li");
    const title = document.createElement("span");
    title.textContent = name;
    title.title = folder;
    const many = document.createElement("small");
    many.textContent = count === 1 ? "1 foto" : number(count, 0) + " fotos";
    const out = document.createElement("button");
    out.type = "button";
    out.className = "modelo-remove";
    out.textContent = "×";
    out.setAttribute("aria-label", "Quitar " + name);
    out.addEventListener("click", () => setBasket(basket.filter((p) => p.folder !== folder)));
    row.append(title, many, out);
    return row;
  }));
  if (basket.length) {
    const inside = folders.filter((f) => f.folder).length;
    $("step-model").classList.remove("error");
    $("model-status").textContent = (basket.length === 1 ? "Una foto" : number(basket.length, 0) + " fotos") + (inside > 1 ? " de " + inside + " carpetas" : "") + ". Añade las que falten, quita lo que no sea de esta casa y crea el modelo.";
  }
  refresh();
}

const enough = (photos, least) => photos.length >= least || toast("Escoge todas las fotos del vuelo: con menos de " + least + " no sale un modelo.");
const nameFor = (photos) => "modelo-" + photos[0].name.replace(/\.[^.]*$/, "");

/** Espera por `start(onProgress)`, que da {promise, stop}, enseñando cómo va. Da lo que salga, o null si se canceló o falló. */
async function making3d(start) {
  const before = $("model-status").textContent;
  $("step-model").classList.remove("error");
  making = start((text, part) => {
    if (!making) return;
    $("model-status").textContent = text + "…";
    $("make-bar").firstElementChild.style.width = Math.round(100 * part) + "%";
  });
  busy = "make";
  refresh();
  try {
    const out = await making.promise;
    making = busy = null;
    $("model-status").textContent = before;
    refresh();
    return out;
  } catch (error) {
    console.error(error);
    making = null;
    handlers.error({ during: "open", message: error.message || "No se pudo hacer el modelo." });
    return null;
  }
}

/** Hace el modelo con `photos` o, si ya están alineadas, con `again`. `area` y `faces`: ver modelFromPhotos. Dice si salió. */
async function make3d({ photos = null, again = null, area, faces, name, whole = null }) {
  if (busy) return false;
  const { LEAST_PHOTOS, modelFromPhotos } = await import("./photos-model.js?v=20261227e");
  if (photos && !enough(photos, LEAST_PHOTOS)) return false;
  const started = performance.now();
  const out = await making3d((onProgress) => modelFromPhotos(photos, { onProgress, again, area, faces }));
  if (!out) return false;
  const time = (performance.now() - started) / 1000;
  const next = new File([out.blob], name + ".glb", { type: "model/gltf-binary" });
  next.made = "Hecho con " + out.used + " de " + out.total + " fotos en " + (time < 90 ? number(time, 0) + " s." : number(time / 60) + " min.") + (area ? " Solo el área escogida: para la sombra de lo que hay alrededor hace falta el modelo entero." : "") + " La escala es la del GPS del dron.";
  next.again = out.again;
  next.whole = whole;
  $("latitude").value = out.latitude.toFixed(1);
  if (!whole) setBasket([]);
  open(next);
  return true;
}

/** Lo que se soltó o se escogió, [{file, folder}]: un modelo, o fotos que se suman a las que ya estaban. */
async function take(items) {
  if (busy || zone) return;
  const { isPhoto, withoutCopies } = await import("./gcp-photos.js?v=20261226b");
  const photos = inOrder(items.filter(({ file: f }) => isPhoto(f.name)));
  // En la carpeta de un vuelo puede haber también un modelo viejo.
  const model = items.find(({ file: f }) => /\.glb$/i.test(f.name))?.file;
  if (model && photos.length < 3) {
    setBasket([]);
    return open(model);
  }
  if (!photos.length) return toast("Hace falta un archivo .glb o las fotos .jpg del vuelo.");
  const fresh = await withoutCopies(photos, basket);
  if (!fresh.length) return toast("Esas fotos ya estaban.");
  setBasket(inOrder([...basket, ...fresh]));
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
    const { createCloudPicker } = await import("./cloud-pick.js?v=20261227e");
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

// ---------- Los techos ----------

function showRoofs() {
  result = outlines = null;
  $("results").hidden = true;
  $("tint-box").hidden = true;
  $("labels").replaceChildren();
  view.clearLines();
  const label = opened.roofLabel;
  view.drape((c) => (label[c] ? (chosen.has(label[c]) ? [...ROOF, 120] : [255, 255, 255, 46]) : null));
  const area = opened.roofs.filter((r) => chosen.has(r.id)).reduce((s, r) => s + r.area, 0);
  $("roof-status").textContent = !opened.roofs.length
    ? "No encontré ningún techo parejo en este modelo."
    : chosen.size
      ? (chosen.size === 1 ? "Un techo marcado" : chosen.size + " techos marcados") + " en azul, unos " + number(area, 0) + " m². Toca un techo para ponerlo o quitarlo."
      : "Toca en el modelo los techos de la propiedad.";
  refresh();
}

function pick(cell) {
  if (busy || !opened) return;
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
  for (const b of outlines.buildings) {
    const path = b.outline.map(([x, y], i) => [x, y, b.up[i] + over]);
    view.loop(path, HIDDEN, 3, (i) => !seen(b.sides[i]));
    view.loop(path, EDGE, 3, (i) => seen(b.sides[i]));
  }
}

function showOutlines() {
  view.clearLines();
  if (result) for (const r of result.rings) view.ring(r, PERIMETER, 3);
  // Más claro que al escogerlos, para que se vean las líneas.
  else view.drape((c) => (chosen.has(opened.roofLabel[c]) ? [...ROOF, 45] : null));
  drawOutlines();
  const { areas, buildings } = outlines;
  const rows = buildings.map((b, i) => {
    // Un lado tapado por una mata o por el borde del modelo sale de lo que se ve a sus lados.
    const hidden = b.sides.filter((s) => !seen(s)).reduce((s, q) => s + lengthOf(q), 0);
    const around = b.sides.reduce((s, q) => s + lengthOf(q), 0);
    const row = outlineRow(EDGE, buildings.length > 1 ? "Borde exterior " + (i + 1) : "Borde exterior", b.size);
    row.append(make("small", "", number(around) + " m alrededor." + (hidden > 0.5 ? " Unos " + number(hidden) + " m están tapados: ahí, en rosado, es aproximado." : "")));
    return row;
  });
  const lowest = Math.min(...areas.map((a) => a.height));
  areas.slice().sort((a, b) => b.size - a.size).forEach((a, i) => {
    const gear = a.holes.reduce((s, q) => s + q.size, 0);
    const text = [
      a.height - lowest > 0.05 ? number(a.height - lowest, 2) + " m más alta que la más baja" : "",
      "pendiente " + number(a.slope) + "°",
      a.lip ? "pretil de " + number(a.lip * 100, 0) + " cm" : "sin pretil",
      gear > 0.05 ? number(gear) + " m² ocupados por equipos" : "",
    ].filter(Boolean).join(", ");
    const row = outlineRow(AREA, "Área plana " + (i + 1), a.size);
    row.append(make("small", "", text[0].toUpperCase() + text.slice(1) + "."));
    rows.push(row);
  });
  $("outlines").replaceChildren(...rows);
  refresh();
}

function outlineRow(color, name, size) {
  const row = make("div", "modelo-object");
  row.style.setProperty("--c", color);
  row.append(make("i"), make("span", "", name), make("b", "", number(size) + " m²"));
  return row;
}

// ---------- El resultado ----------

const colorOf = (o) => COLORS[result.objects.indexOf(o) % COLORS.length];

function showResult() {
  const { total, objects, label, inside, rings } = result;
  const colors = {};
  for (const o of objects) colors[o.id] = colorOf(o);
  view.paint(label, colors);
  const { w } = opened.grid;
  const edge = (c) => inside[c] && [1, 2, w, 2 * w].some((d) => !inside[c - d] || !inside[c + d]);
  view.drape((c) => (inside[c] ? [...ROOF, edge(c) ? 255 : 40] : null));
  for (const r of rings) view.ring(r, PERIMETER, 3);
  if (outlines) drawOutlines();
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
  $("own-note").textContent = "Por lo que hay alrededor. Las paredes y equipos del propio edificio tapan aparte un " + percent(result.own) + ".";
  $("none-note").hidden = objects.length > 0;
  $("objects").replaceChildren(...objects.map(objectRow));
  $("warnings").replaceChildren(...warnings().map((t) => make("div", "ppk-warning", t)));
  const seconds = result.time < 950 ? "menos de un segundo" : number(result.time / 1000, 0) + " s";
  $("sun-status").textContent = result.rays.toLocaleString("en-US") + " rayos de sol en " + seconds + ", con " + (result.engine === "gpu" ? "la tarjeta gráfica." : "el procesador.");
  buildLabels();
  refresh();
  $("results").scrollIntoView({ block: "start", behavior: "smooth" });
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

function buildLabels() {
  $("labels").replaceChildren(
    ...(result?.objects ?? []).map((o) => {
      const e = make("span", "", o.name + ": " + percent(o.year));
      e.style.setProperty("--c", colorOf(o));
      return e;
    }),
  );
  placeLabels();
}

/** Los letreros van sobre su objeto, sin encimarse. */
function labelSpots() {
  const { x0, y0, cell } = opened.grid;
  const placed = [];
  return result.objects.map((o, i) => {
    const e = $("labels").children[i];
    const x = x0 + (o.center[0] + 0.5) * cell;
    const y = y0 + (o.center[1] + 0.5) * cell;
    const p = view.project(x, y, view.heightAt(x, y));
    if (!p || !e) return null;
    const [w, h] = [e.offsetWidth, e.offsetHeight];
    const spot = [p[0] - w / 2, p[1] - h / 2, w, h];
    for (let k = 0; k < 12; k += 1) {
      const over = placed.find((q) => spot[0] < q[0] + q[2] && spot[0] + w > q[0] && spot[1] < q[1] + q[3] && spot[1] + h > q[1]);
      if (!over) break;
      spot[1] = over[1] - h - 3;
    }
    placed.push(spot);
    return spot;
  });
}

function placeLabels() {
  if (!result || !opened) return;
  labelSpots().forEach((s, i) => {
    const e = $("labels").children[i];
    if (!e) return;
    e.hidden = !s;
    if (s) e.style.transform = "translate(" + Math.round(s[0]) + "px, " + Math.round(s[1]) + "px)";
  });
}

// ---------- Archivos ----------

const baseName = () => (file?.name ?? "modelo").replace(/\.glb$/i, "");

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
    const o = result.objects[i];
    c.fillStyle = "rgba(12, 16, 20, 0.86)";
    c.strokeStyle = colorOf(o);
    c.lineWidth = 2;
    c.beginPath();
    c.roundRect(s[0], s[1], s[2], s[3], 8);
    c.fill();
    c.stroke();
    c.fillStyle = "#ffffff";
    c.fillText(o.name + ": " + percent(o.year), s[0] + 10, s[1] + s[3] / 2 + 0.5);
  });
  const y = picture.height / k;
  c.fillStyle = "#14181c";
  c.fillText(baseName() + ": lo que hay alrededor le quita al techo " + percent(result.total.year) + " del sol directo del año.", 14, y + 20);
  c.font = '400 12px "Inter", system-ui, sans-serif';
  c.fillText("Azul: techos de la propiedad. Amarillo: perímetro propuesto, " + number(result.borderArea, 0) + " m². Norte hacia arriba.", 14, y + 43);
  out.toBlob((blob) => download(blob, baseName() + "-sombra.png"), "image/png");
}

// ---------- Botones ----------

function setView(kind) {
  view[kind === "top" ? "fromAbove" : "fromSide"]();
  $("view-top").classList.toggle("selected", kind === "top");
  $("view-side").classList.toggle("selected", kind !== "top");
}

function setCloudView(kind) {
  picker[kind === "top" ? "fromAbove" : "fromSide"]();
  $("cloud-top").classList.toggle("selected", kind === "top");
  $("cloud-side").classList.toggle("selected", kind !== "top");
}

$("model-button").addEventListener("click", () => $("model-file").click());
$("drop").addEventListener("click", () => $($("folder-button").hidden ? "photos-file" : "folder-file").click());
$("model-file").addEventListener("change", (e) => {
  if (e.target.files[0]) open(e.target.files[0]);
  e.target.value = "";
});
$("photos-button").addEventListener("click", () => $("photos-file").click());
$("folder-button").addEventListener("click", () => $("folder-file").click());
for (const id of ["photos-file", "folder-file"]) {
  $(id).addEventListener("change", (e) => {
    const picked = [...e.target.files].map((f) => ({ file: f, folder: folderOf(f) }));
    e.target.value = "";
    if (picked.length) take(picked);
  });
}
$("make-button").addEventListener("click", () => {
  const photos = basket.map((p) => p.file);
  make3d({ photos, name: nameFor(photos) });
});
$("area-first").addEventListener("click", async () => {
  const photos = basket.map((p) => p.file);
  const { ALIGNING, LEAST_PHOTOS, placePhotos } = await import("./photos-model.js?v=20261227e");
  if (busy || !enough(photos, LEAST_PHOTOS)) return;
  const placed = await making3d((onProgress) => placePhotos(photos, { onProgress: (text, part) => onProgress(text, part / ALIGNING) }));
  if (placed) openZone({ placed, area: houseIn(placed), name: nameFor(photos), whole: null });
});
$("basket-clear").addEventListener("click", () => setBasket([]));
$("make-cancel").addEventListener("click", () => {
  making?.stop();
  toast("Modelo cancelado.");
});
$("keep-model").addEventListener("click", () => {
  const limit = Number($("keep-limit").value);
  if (!limit || limit >= opened.triangles) return download(file, file.name);
  setBusy("save", "Aligerando el modelo");
  worker.postMessage({ type: "lighten", limit });
});
$("whole-button").addEventListener("click", () => open(file.whole));
$("splat-button").addEventListener("click", () => {
  const { job } = file.again;
  const page = window.open("splat.html#modelo");
  if (!page) return toast("El navegador no dejó abrir la página del splat. Permite las ventanas de este sitio.");
  // La otra página avisa cuando ya puede recibir: así no hay que alinear las fotos otra vez.
  const give = ({ origin, source, data }) => {
    if (origin !== location.origin || source !== page || data?.type !== "splat-ready") return;
    removeEventListener("message", give);
    page.postMessage({ type: "splat-job", job, name: baseName().replace(/^modelo-|-casa$/g, "") }, location.origin);
  };
  addEventListener("message", give);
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
  droppedFiles(e.dataTransfer).then((dropped) => dropped.length && take(dropped));
});

start();
refresh();
