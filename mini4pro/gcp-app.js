// La pantalla de la página de blancos: escoger las fotos y las coordenadas, buscar los blancos en otros hilos,
// revisar lo leído y descargarlo. La lectura está en cct.js, los cálculos en gcp-photos.js, la ventana de
// la foto en gcp-viewer.js y las hojas para imprimir en gcp-print.js.
import { MINI_4_PRO, PhotoCoverage } from "./planner.js?v=20261229e";
import { codeOf, mirrorTarget } from "./cct.js?v=20261226a";
import {
  DROPPED,
  GEOGRAPHIC,
  HEAD_BYTES,
  MIN_PHOTOS,
  READ,
  TO_REVIEW,
  jpegInfo,
  judgeWork,
  missionsWithPoints,
  otherTargets,
  pageWarnings,
  parseNumbers,
  photoCamera,
  pngInfo,
  pointsByTarget,
  sameObject,
  skippedNumbers,
  targetPath,
  targetsAround,
  toOdmList,
  toReadingsCsv,
} from "./gcp-photos.js?v=20261229g";
import { droppedFolders } from "./dropped.js?v=20261231a";
import { photoKey, readable } from "./flight-library.js?v=20261231a";
import { createFlights } from "./flights.js?v=20261231a";
import { fieldIn, fileMark, pointsIn, readSetup, setupOf, wasEdited } from "./gcp-setup.js?v=20261231a";
import { setupPrint } from "./gcp-print.js?v=20261229g";
import { stepText } from "./model-steps.js?v=20261229d";
import { createViewer } from "./gcp-viewer.js?v=20261229g";
import { alignable, alignPhotos, camerasOf, isHidden, lookFor, missingTargets, placeTargets, possibleTargets, showSpots, toCamerasCsv, unplaced, whereIn } from "./gcp-align.js?v=20261229g";

const LOCALE = "es-PR";
const $ = (id) => document.getElementById(id);
const MISSIONS_KEY = "mini4pro.state.v1";
const STORE_KEY = "mini4pro.gcp.v1";
/** Lo dudoso que se enseña de una vez: el resto, con un botón. */
const REVIEW_PAGE = 12;
const LENS = MINI_4_PRO.focalLengthMm / MINI_4_PRO.sensorWidthMm;

const state = {
  /** [{id, name, file, folder, info, camera, status: nueva | lista | error, error, megapixels}] */
  photos: [],
  /**
   * Todo lo que parece un blanco: [{id, photoId, photo, target, x, y, center, ring, axes, evidence, reason, crop, confirmed,
   * auto}]. Qué se usa, qué se pregunta y qué se descarta lo dice judge() cada vez.
   */
  readings: [],
  /** Las lecturas de las fotos que se ignoran: vuelven con ellas. */
  aside: [],
  picking: false,
  /** Los números que se usan, como los escribió la persona. Vacío: pueden ser todos. */
  numbers: "",
  points: [],
  /** Si a los puntos sin número se les pone solo: no, después de deshacerlo o de cambiar uno a mano. */
  autoLink: true,
  projected: false,
  crs: "",
  pointsFrom: "",
  /** El CSV de donde salieron, para leerlo otra vez: lo de fileMark, y `edited` si cambió. Y de qué vuelo son. */
  pointsFile: null,
  flight: "",
  /** La altura escogida, si el archivo trae las dos: «ellipsoid» o «sea». */
  height: null,
  inverted: false,
  clockwise: false,
  search: null,
  /** Mientras se alinean las fotos: {stop()}. */
  aligning: null,
  /**
   * Las fotos alineadas: lo de alignPhotos, más `asked`, los sitios donde se buscó un blanco y no se ve claro, y `possible`, los
   * de las fotos sin GPS, donde sale muy chiquito para leerlo y hay que confirmarlo a mano.
   */
  aligned: null,
  reviewShown: REVIEW_PAGE,
  /** Hay cambios a mano sin descargar. */
  unsaved: false,
};
let nextId = 1;

const number = (x, digits = 0) => x.toLocaleString(LOCALE, { minimumFractionDigits: digits, maximumFractionDigits: digits });
const plural = (n, one, many) => `${number(n)} ${n === 1 ? one : many}`;
const escape = (text) => String(text).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/** El nombre que cabe debajo de un recorte: en los del dron lo que cambia va al final, después de la fecha y la hora. */
const shortName = (name) => name.replace(/\.(jpe?g|png)$/i, "").replace(/^DJI_\d{14}_/, "DJI…");

let toastTimer = null;
function toast(message, { error = false, undo = null } = {}) {
  const el = $("toast");
  $("toast-text").textContent = message;
  el.classList.toggle("error", error);
  $("toast-undo").hidden = !undo;
  $("toast-undo").onclick = () => {
    el.hidden = true;
    undo();
  };
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), error || undo ? 6000 : 2500);
}

function setStep(id, text, kind) {
  const step = $(id);
  step.classList.toggle("done", kind === "done");
  step.classList.toggle("error", kind === "error");
  step.querySelector(".ppk-step-status").textContent = text;
}

function download(text, name, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

/** Un grupo de botones donde uno está escogido. */
function segmented(id, onPick) {
  $(id).addEventListener("click", (event) => {
    const button = event.target.closest("button");
    if (!button || button.classList.contains("selected")) return;
    pick(id, button.dataset.value ?? button.dataset.mode);
    onPick(button.dataset.value ?? button.dataset.mode);
  });
}
function pick(id, value) {
  for (const b of $(id).children) b.classList.toggle("selected", (b.dataset.value ?? b.dataset.mode) === value);
}

// ---------- Fotos ----------

$("photos-button").addEventListener("click", () => $("photos-file").click());
$("folder-button").addEventListener("click", () => flights.pickFolder());
$("drop").addEventListener("click", () => $("photos-file").click());
for (const id of ["photos-file", "folder-file"]) {
  $(id).addEventListener("change", (event) => {
    // Con «Carpeta» el navegador da también lo que hay en las subcarpetas.
    const items = [...event.target.files].map((file) => ({ file, folder: file.webkitRelativePath.split("/").slice(0, -1).join("/") }));
    event.target.value = "";
    if (items.length) addPhotos({ items });
  });
}

const carriesFiles = (event) => event.dataTransfer?.types.includes("Files");
addEventListener("dragover", (event) => {
  if (!carriesFiles(event)) return;
  event.preventDefault();
  $("drop-veil").hidden = false;
});
addEventListener("dragleave", (event) => {
  if (!event.relatedTarget) $("drop-veil").hidden = true;
});
addEventListener("drop", async (event) => {
  if (!carriesFiles(event)) return;
  event.preventDefault();
  $("drop-veil").hidden = true;
  const { folders, items } = await droppedFolders(event.dataTransfer);
  if (!folders.length && items.length === 1 && /\.(csv|txt)$/i.test(items[0].file.name)) loadCsv(items[0].file, items[0].source);
  else if (folders.length || items.length) addPhotos({ folders, items }, { drop: true });
});

/** Lo que se escogió o se soltó: carpetas que se pueden recordar y fotos sueltas (`items`, [{file, folder}]). */
async function addPhotos({ folders = [], items = [] }, how) {
  if (state.search || state.aligning) {
    toast("Espera a que termine la búsqueda para añadir fotos.", { error: true });
    return;
  }
  await flights.take({ folders, items }, how);
}

/** Lo de «Tus vuelos», con las fotos del que se escogió. */
const flights = createFlights($("flights"), {
  toast,
  help: "Toca una foto para marcar a mano un blanco que no se leyó. Desmarca las que no quieras usar; con Mayúsculas cambias varias seguidas.",
  onPick: () => $("folder-file").click(),
  onOpen: ({ file }) => viewer.open(known.get(photoKey(file))),
  note: ({ file }) => captions.get(known.get(photoKey(file))?.id) ?? null,
  onFlight: (flight) => (opening = flight),
  // Una tras otra: mirar las fotos nuevas toma un momento, y mientras tanto pueden cambiar.
  onChange: () => (looking = looking.then(usePhotos).catch(console.error)),
});
let looking = Promise.resolve();
/** Los datos de cada foto que ya se miró, por su photoKey, y lo que se dice debajo de cada una. */
const known = new Map();
let captions = new Map();
/** El vuelo que se acaba de abrir, hasta que se ponen sus coordenadas. */
let opening = null;

/** Las fotos escogidas cambiaron: mira las nuevas y deja en `state` solo las que se usan, con sus lecturas. */
async function usePhotos() {
  let looked = false;
  // Mientras se miran unas pueden llegar otras: hasta que no quede ninguna.
  for (let fresh; (fresh = flights.all.filter(({ file }) => !known.has(photoKey(file)))).length; ) {
    looked = true;
    setPicking(true);
    for (let i = 0; i < fresh.length; i += 8) {
      setStep("step-photos", `Mirando ${number(Math.min(i + 8, fresh.length))} de ${plural(fresh.length, "foto", "fotos")}…`);
      for (const photo of await Promise.all(fresh.slice(i, i + 8).map(readPhoto))) known.set(photoKey(photo.file), photo);
    }
    setPicking(false);
  }
  const photos = flights.photos.map(({ file }) => known.get(photoKey(file)));
  // Con fotos nuevas hay que alinear otra vez. Al ignorar una, lo alineado sigue valiendo para las demás.
  if (looked || (photos.length && !photos.some((p) => state.aligned?.photos.has(p.id)))) forgetAligned();
  state.photos = photos;
  const used = new Set(photos.map((p) => p.id));
  const all = [...state.readings, ...state.aside];
  state.readings = all.filter((r) => used.has(r.photoId));
  state.aside = all.filter((r) => !used.has(r.photoId));
  if (opening) {
    const flight = opening;
    opening = null;
    await useSetup(flight);
  }
  update();
}

const setPicking = (busy) => {
  state.picking = busy;
  for (const id of ["photos-button", "folder-button"]) $(id).disabled = busy;
  flights.setBusy(busy);
};

/** Los datos de una foto: solo se lee el comienzo del archivo. */
async function readPhoto({ file, folder }) {
  const photo = { id: nextId++, name: file.name, file, folder, info: null, pose: null, camera: null, status: "nueva", error: "" };
  try {
    const head = await file.slice(0, HEAD_BYTES).arrayBuffer();
    photo.info = jpegInfo(head) ?? pngInfo(head);
    photo.pose = photo.info ? PhotoCoverage.fromXmp(photo.info.xmp) : null;
    photo.camera = photoCamera(photo.info, photo.pose, LENS);
  } catch {
    // Sin sus datos la foto se lee igual: solo no se sabe dónde se tomó.
  }
  return photo;
}

const photoById = (id) => state.photos.find((p) => p.id === id);
const megapixels = (p) => ((p.info?.width || 4032) * (p.info?.height || 3024)) / 1e6;

/** Los nombres que tienen dos fotos distintas (de dos carpetas de la tarjeta). */
function twinNames() {
  const seen = new Set();
  const twins = new Set();
  for (const p of state.photos) {
    if (seen.has(p.name)) twins.add(p.name);
    seen.add(p.name);
  }
  return twins;
}

// ---------- Buscar ----------

/**
 * Cuántas fotos a la vez: una por núcleo, dejando uno para la página, y las que quepan en la mitad de
 * la memoria (abierta, una foto de 48 MP ocupa unos 450 MB en el peor caso).
 */
function workerCount(photos) {
  const largest = Math.max(...photos.map(megapixels));
  const memory = ((navigator.deviceMemory || 4) * 1000) / 2;
  const cores = (navigator.hardwareConcurrency || 4) - 1;
  return Math.max(1, Math.min(cores, 8, photos.length, Math.floor(memory / (largest * 9.5))));
}

$("search-button").addEventListener("click", () => {
  const left = state.photos.filter((p) => p.status === "nueva");
  startSearch(left.length ? left : state.photos);
});
$("cancel-button").addEventListener("click", () => {
  const { done, total } = state.search;
  stopSearch();
  toast(`Búsqueda cancelada: se miraron ${number(done)} de ${number(total)} fotos.`);
});

function startSearch(photos) {
  if (state.search || state.aligning || !photos.length) return;
  const ids = new Set(photos.map((p) => p.id));
  // Al buscar otra vez se cambia lo que leyó la página, no lo que se corrigió a mano.
  state.readings.filter((r) => ids.has(r.photoId) && r.auto && !r.confirmed).forEach(dropCrop);
  state.readings = state.readings.filter((r) => !ids.has(r.photoId) || !r.auto || r.confirmed);
  for (const p of photos) Object.assign(p, { status: "nueva", error: "" });
  // Primero las que deberían tener blancos, para ver resultados pronto.
  const expected = new Map(photos.map((p) => [p.id, targetsAround(state.points, p.camera)]));
  const queue = [...photos].sort((a, b) => expected.get(b.id) - expected.get(a.id));
  const search = { queue, total: photos.length, done: 0, work: photos.reduce((s, p) => s + megapixels(p), 0), worked: 0, since: performance.now(), workers: [], timer: 0 };
  state.search = search;
  state.reviewShown = REVIEW_PAGE;
  const count = workerCount(photos);
  for (let i = 0; i < count; i++) search.workers.push(startWorker(search));
  search.timer = setInterval(updateSearch, 1000);
  update();
}

function startWorker(search) {
  const worker = new Worker(new URL("./cct-worker.js?v=20261229g", import.meta.url), { type: "module" });
  let photo = null;
  const finish = (result) => {
    if (state.search !== search) return;
    if (photo) {
      search.done++;
      search.worked += megapixels(photo);
      takeResult(photo, result);
      photo = null;
    }
    photo = search.queue.shift() ?? null;
    if (photo) worker.postMessage({ id: photo.id, file: photo.file, inverted: state.inverted, clockwise: state.clockwise });
    else worker.terminate();
    if (search.done === search.total) {
      stopSearch();
      const { problems, numbered } = latest;
      const read = new Set(state.readings.filter((r) => !DROPPED.has(problems.get(r.id)) && !TO_REVIEW.has(problems.get(r.id))).map((r) => r.target)).size;
      // Si además se les puso número a los puntos, ese aviso dice más y se puede deshacer.
      if (!numbered) toast(read ? `Listo: ${plural(read, "blanco leído", "blancos leídos")}.` : "Listo: no se leyó ningún blanco.");
    } else scheduleUpdate();
  };
  worker.addEventListener("message", ({ data }) => finish(data));
  // Un hilo que se cae (sin memoria, por ejemplo) no detiene la búsqueda: sigue uno nuevo con las que quedan.
  worker.addEventListener("error", (event) => {
    event.preventDefault();
    if (state.search !== search || !photo) return;
    worker.terminate();
    const failed = photo;
    photo = null;
    search.done++;
    search.worked += megapixels(failed);
    takeResult(failed, { error: "no se pudo leer" });
    if (search.done === search.total) stopSearch();
    else if (search.queue.length) search.workers.push(startWorker(search));
    scheduleUpdate();
  });
  finish(null);
  return worker;
}

function takeResult(photo, result) {
  if (result.error) {
    Object.assign(photo, { status: "error", error: result.error });
    return;
  }
  photo.status = "lista";
  if (photo.info && !photo.info.width) {
    Object.assign(photo.info, { width: result.width, height: result.height });
    photo.camera = photoCamera(photo.info, photo.pose, LENS);
  }
  const kept = state.readings.filter((r) => r.photoId === photo.id);
  const near = (r) => kept.some((k) => Math.hypot(k.x - r.x, k.y - r.y) < 3 * (r.center?.a ?? 8));
  for (const r of result.readings) {
    if (!near(r)) state.readings.push({ ...r, id: nextId++, photoId: photo.id, photo: photo.name, crop: withUrl(r.crop), confirmed: false, auto: true });
  }
}

const withUrl = (crop) => ({ ...crop, url: URL.createObjectURL(crop.blob) });
const dropCrop = (r) => r.crop && URL.revokeObjectURL(r.crop.url);

function forgetAligned() {
  state.aligned?.possible.forEach(dropCrop);
  state.aligned = null;
}

function stopSearch() {
  const search = state.search;
  if (!search) return;
  state.search = null;
  clearInterval(search.timer);
  for (const w of search.workers) w.terminate();
  update();
}

function updateSearch() {
  const search = state.search;
  const left = state.photos.filter((p) => p.status === "nueva").length;
  const failed = state.photos.filter((p) => p.status === "error").length;
  $("search-bar").hidden = !search;
  $("cancel-button").hidden = !search;
  $("search-button").hidden = Boolean(search);
  $("search-button").disabled = !state.photos.length || Boolean(state.aligning);
  $("search-button").textContent = left || !state.photos.length ? "Buscar los blancos" : "Buscar otra vez";
  if (search) {
    $("search-bar").firstElementChild.style.width = `${(100 * search.worked) / search.work}%`;
    let time = "calculando el tiempo";
    if (search.done >= search.workers.length || search.done >= 3) {
      const seconds = (((performance.now() - search.since) / 1000) * (search.work - search.worked)) / search.worked;
      time = seconds < 60 ? "queda menos de un minuto" : `quedan unos ${plural(Math.ceil(seconds / 60), "minuto", "minutos")}`;
    }
    setStep("step-search", `${number(search.done)} de ${plural(search.total, "foto", "fotos")} · ${time}`);
  } else if (!state.photos.length) setStep("step-search", "Una foto de 48 MP tarda unos segundos.");
  else if (left === state.photos.length) setStep("step-search", `${plural(left, "foto", "fotos")} por mirar.`);
  else if (left) setStep("step-search", `Faltan ${plural(left, "foto", "fotos")} por mirar.`);
  else setStep("step-search", failed ? `Listo. ${plural(failed, "foto no se pudo abrir", "fotos no se pudieron abrir")}.` : "Listo.", failed === state.photos.length ? "error" : "done");
}

// ---------- Números que se usan ----------

/** Los escritos y los de las coordenadas, que también se usan; null si pueden ser todos. */
function usedNumbers() {
  const typed = parseNumbers(state.numbers);
  if (!typed.length) return null;
  return [...new Set([...typed, ...state.points.map((p) => p.target).filter((t) => t !== null)])].sort((a, b) => a - b);
}

function setNumbers(text) {
  state.numbers = text;
  $("numbers").value = text;
  saveSetup();
  update();
}
$("numbers").addEventListener("input", (event) => {
  state.numbers = event.target.value;
  saveSetup();
  scheduleUpdate();
});
$("numbers-fill").addEventListener("click", (event) => setNumbers(event.currentTarget.dataset.numbers));

function updateNumbers({ points, problems, numbers: used }) {
  const typed = parseNumbers(state.numbers);
  const fromPoints = [...pointsByTarget(points).keys()].sort((a, b) => a - b);
  const read = [...new Set(state.readings.filter((r) => READ.has(problems.get(r.id))).map((r) => r.target))].sort((a, b) => a - b);
  // Lo que se puede proponer: los de las coordenadas o, sin ellas, los que ya se leyeron.
  const offer = typed.length || state.search ? [] : fromPoints.length ? fromPoints : read;
  $("numbers-fill").hidden = !offer.length;
  $("numbers-fill").dataset.numbers = offer.join(", ");
  $("numbers-fill").textContent = `Usar ${offer.length === 1 ? "solo el" : "solo los"} ${offer.length > 8 ? plural(offer.length, "número", "números") : offer.join(", ")}${fromPoints.length ? "" : " (leídos)"}`;
  const others = otherTargets(state.readings, problems);
  const extra = (used ?? []).filter((t) => !typed.includes(t));
  let text = "Escribe los que usas y se descarta lo que parezca otro. Puedes cambiarlos o añadir más cuando quieras.";
  if (used) {
    text = used.length === 1 ? "Solo se usa ese." : `Solo se usan esos ${number(used.length)}.`;
    if (extra.length) text = `Se usan esos y ${extra.length === 1 ? "el" : "los"} ${extra.join(", ")} de tus coordenadas.`;
    if (others.length) text += ` No se cuentan los demás que se leyeron: ${others.slice(0, 6).map((o) => `${o.target} (${plural(o.photos, "foto", "fotos")})`).join(", ")}${others.length > 6 ? " y otros" : ""}.`;
  }
  $("numbers-note").textContent = text;
  const skipped = skippedNumbers(state.numbers);
  $("numbers-skipped").hidden = !skipped.length;
  $("numbers-skipped").textContent = `No se usa ${skipped.map((t) => `«${t}»`).join(", ")}: los blancos van del 1 al 161.`;
}

// ---------- Tipo de blanco ----------

segmented("ink", (value) => {
  state.inverted = value === "white";
  saveSetup();
  if (state.search) startAgain();
  else if (state.photos.some((p) => p.status === "lista")) startSearch(state.photos);
});

function startAgain() {
  stopSearch();
  startSearch(state.photos);
}

segmented("sense", (value) => setClockwise(value === "other"));

/** Contar al revés no cambia la foto: cada número leído pasa a ser el de su espejo. */
function setClockwise(clockwise) {
  if (state.clockwise === clockwise) return;
  state.clockwise = clockwise;
  saveSetup();
  pick("sense", clockwise ? "other" : "metashape");
  if (state.search) {
    startAgain();
    return;
  }
  for (const r of state.readings) {
    if (!r.auto) continue;
    r.target = mirrorTarget(r.target);
    r.axes = null;
  }
  update();
}

// ---------- Coordenadas ----------

const COLUMNS = [
  { key: "target", label: "Blanco", type: "number" },
  { key: "name", label: "Nombre" },
  { key: "y", label: "Norte", type: "number", projected: true },
  { key: "x", label: "Este", type: "number", projected: true },
  { key: "lat", label: "Latitud", type: "number", projected: false },
  { key: "lon", label: "Longitud", type: "number", projected: false },
  { key: "elevation", label: "Elevación (m)", type: "number" },
  { key: "check", label: "Comprobación", type: "checkbox" },
];

/** Las coordenadas y los números que se usan quedan guardados para la próxima vez. */
function saveSetup() {
  if (flights.path) state.flight = flights.path.join("/");
  const setup = setupOf(state);
  try {
    // El archivo no cabe aquí: va con su vuelo, abajo.
    localStorage.setItem(STORE_KEY, JSON.stringify({ ...setup, file: setup.file && { ...setup.file, handle: null } }));
  } catch {
    // Sin permiso para guardar, la lista vale solo mientras la página está abierta.
  }
  flights.remember({ points: setup });
}

function putSetup(setup) {
  Object.assign(state, setup, { autoLink: true });
  $("numbers").value = state.numbers;
  pick("ink", state.inverted ? "white" : "black");
  pick("sense", state.clockwise ? "other" : "metashape");
  if ($("points-dialog").open) renderPoints();
}

function loadSetup() {
  try {
    const setup = readSetup(JSON.parse(localStorage.getItem(STORE_KEY)));
    if (setup) putSetup(setup);
  } catch {
    // Lo guardado no sirve: se empieza de cero.
  }
}

/** Pone las coordenadas y los números del vuelo que se abrió: los que se guardaron con él o los del CSV que hay en su carpeta. */
async function useSetup({ path, record, fields }) {
  const flight = path.join("/");
  const saved = readSetup(record.points);
  if (saved) putSetup({ ...saved, flight });
  else if (state.flight && state.flight !== flight) {
    // Lo que está puesto es de otro vuelo y quedó guardado con él. El tipo de blanco casi siempre es el mismo.
    putSetup({ ...readSetup({}), inverted: state.inverted, clockwise: state.clockwise });
  }
  const near = state.photos.find((p) => p.camera)?.camera.position ?? null;
  const found = state.points.length ? null : await fieldIn(fields, near);
  if (found) {
    state.pointsFile = fileMark(found.item.file, found.item.handle, found.item.folder);
    setPoints(found.points, found.projected, found.item.file.name, found.height);
    toast(`${found.points.length === 1 ? "Se puso el punto" : `Se pusieron los ${number(found.points.length)} puntos`} de «${found.item.file.name}», que está en la carpeta del vuelo.`);
  } else if (state.pointsFile?.handle && (await readable(state.pointsFile.handle))) {
    const file = await state.pointsFile.handle.getFile().catch(() => null);
    if (file) state.pointsFile.edited = wasEdited(state.pointsFile, file);
  }
  // Las que se pusieron sin vuelo son de este si sus fotos caen ahí.
  if (!state.flight && state.points.length && judge().here.some((p) => p.position)) saveSetup();
}

function savedMissions() {
  try {
    return missionsWithPoints(localStorage.getItem(MISSIONS_KEY));
  } catch {
    return [];
  }
}

$("points-button").addEventListener("click", openPoints);

function openPoints() {
  const missions = savedMissions();
  $("mission-box").hidden = !missions.length;
  $("mission-select").innerHTML =
    `<option value="">De una misión…</option>` + missions.map((m, i) => `<option value="${i}">${escape(m.name)} (${m.points.length})</option>`).join("");
  message("");
  renderPoints();
  $("points-dialog").showModal();
}

function message(text, error = false) {
  $("points-message").hidden = !text;
  $("points-message").textContent = text;
  $("points-message").classList.toggle("error", error);
}

$("mission-select").addEventListener("change", (event) => {
  const mission = savedMissions()[Number(event.target.value)];
  if (event.target.value === "" || !mission) return;
  state.pointsFile = null;
  setPoints(mission.points, false, `Misión «${mission.name}»`);
  message(`${plural(mission.points.length, "punto", "puntos")} de «${mission.name}».`);
});
$("points-csv").addEventListener("click", async () => {
  // Así se puede leer otra vez sin buscarlo, y la ventana se abre donde estaba el último.
  if (typeof window.showOpenFilePicker !== "function") return $("points-file").click();
  try {
    const [handle] = await window.showOpenFilePicker({
      id: "csv-blancos",
      ...(state.pointsFile?.handle ? { startIn: state.pointsFile.handle } : {}),
      types: [{ description: "Coordenadas", accept: { "text/csv": [".csv"], "text/plain": [".txt"] } }],
    });
    await loadCsv(await handle.getFile(), handle);
  } catch (error) {
    if (error.name !== "AbortError") message(`No se pudo abrir el archivo. ${error.message}`, true);
  }
});
for (const id of ["points-again", "points-reload"]) {
  $(id).addEventListener("click", async () => {
    const { handle, name } = state.pointsFile;
    const { height } = state;
    const before = new Map(state.points.map((p) => [p.name, p]));
    if (!(await readable(handle, true))) return toast("Sin tu permiso, Chrome no deja leer ese archivo.", { error: true });
    try {
      await loadCsv(await handle.getFile(), handle);
      // Lo que se escogió en la tabla sigue igual en los puntos que tienen el mismo nombre.
      for (const p of state.points) {
        const old = before.get(p.name);
        if (old) Object.assign(p, { check: old.check, target: p.target ?? old.target });
      }
      if (height && state.height && height !== state.height) useHeight(height);
      else {
        pointsChanged();
        renderPoints();
      }
    } catch {
      toast(`No se encontró «${name}». Si lo moviste o le cambiaste el nombre, escógelo otra vez.`, { error: true });
    }
  });
}
$("points-file").addEventListener("change", (event) => {
  const file = event.target.files[0];
  event.target.value = "";
  if (file) loadCsv(file);
});

/** `handle`: para leer el archivo otra vez, si el navegador lo da. */
async function loadCsv(file, handle = null) {
  if (!$("points-dialog").open) openPoints();
  try {
    const { points, projected, problems, height } = await pointsIn(file, state.photos.find((p) => p.camera)?.camera.position ?? null);
    const inside = handle ? await (await flights.library.root())?.resolve(handle).catch(() => null) : null;
    state.pointsFile = fileMark(file, handle, inside ? [(await flights.library.root()).name, ...inside.slice(0, -1)].join("/") : "");
    setPoints(points, projected, file.name, height);
    message([`${plural(points.length, "punto", "puntos")} de ${file.name}.`, ...problems].join(" "), problems.length > 0);
  } catch (error) {
    message(error.message, true);
  }
}

function setPoints(points, projected, from, height = null) {
  state.points = points;
  state.autoLink = true;
  state.height = height;
  state.projected = projected;
  state.pointsFrom = from;
  pointsChanged();
  renderPoints();
}

function pointsChanged() {
  saveSetup();
  update();
}

$("points-add").addEventListener("click", () => {
  state.points.push({ name: `GCP${state.points.length + 1}`, position: null, x: null, y: null, elevation: null, check: false, target: null });
  pointsChanged();
  renderPoints();
  $("points-body").lastElementChild.querySelector("input").focus();
});
$("points-clear").addEventListener("click", () => {
  const before = { points: state.points, projected: state.projected, from: state.pointsFrom, height: state.height };
  const file = state.pointsFile;
  state.pointsFile = null;
  setPoints([], false, "");
  message("");
  if (before.points.length) toast("Se borraron los puntos.", { undo: () => (state.pointsFile = file, setPoints(before.points, before.projected, before.from, before.height)) });
});
$("crs").addEventListener("change", (event) => {
  const code = /\d{4,6}/.exec(event.target.value)?.[0] ?? "";
  state.crs = code;
  event.target.value = code;
  pointsChanged();
});

/** Cambia todas las elevaciones a la otra altura del archivo; las escritas a mano se quedan. */
function useHeight(height) {
  for (const p of state.points) if (p.heights && p.elevation === p.heights[state.height]) p.elevation = p.heights[height];
  state.height = height;
  pointsChanged();
  renderPoints();
}
$("height").addEventListener("change", (event) => useHeight(event.target.value));

const shownColumns = () => COLUMNS.filter((c) => c.projected === undefined || c.projected === state.projected);

/** Lo escrito a medias (una latitud sin longitud) se guarda en `draft` para no perderlo. */
const cellValue = (p, key) => {
  if (key === "lat") return p.position?.[0] ?? p.draft?.lat ?? "";
  if (key === "lon") return p.position?.[1] ?? p.draft?.lon ?? "";
  return p[key] ?? "";
};

function renderPoints() {
  const columns = shownColumns();
  $("points-head").innerHTML = columns.map((c) => `<th>${c.label}</th>`).join("") + "<th></th>";
  $("points-body").innerHTML = state.points
    .map(
      (p, i) =>
        `<tr data-i="${i}">` +
        columns
          .map((c) =>
            c.type === "checkbox"
              ? `<td class="tick"><input type="checkbox" data-key="${c.key}" aria-label="${c.label}" ${p.check ? "checked" : ""} /></td>`
              : `<td class="${c.key}"><input type="${c.type === "number" ? "number" : "text"}" step="any" data-key="${c.key}" aria-label="${c.label}" value="${escape(cellValue(p, c.key))}" /></td>`,
          )
          .join("") +
        `<td><button class="icon-button" type="button" data-remove aria-label="Quitar ${escape(p.name)}"><svg><use href="#i-close" /></svg></button></td></tr>`,
    )
    .join("");
  $("points-empty").hidden = state.points.length > 0;
  document.querySelector(".gcp-table").hidden = !state.points.length;
  $("points-clear").hidden = !state.points.length;
  const file = state.points.length ? state.pointsFile : null;
  $("points-source").hidden = !file;
  if (file) {
    $("points-source").querySelector("span").textContent = `${file.name}${file.where ? `, en ${file.where.replaceAll("/", " › ")}` : ""}. ${file.edited ? "Cambió desde que se leyó." : "Se guarda con este vuelo, con lo que cambies aquí."}`;
    $("points-again").hidden = !file.handle;
  }
  $("crs-row").hidden = !state.projected;
  $("crs").value = state.crs;
  const both = state.height ? state.points.filter((p) => p.heights?.ellipsoid != null && p.heights.sea != null).map((p) => Math.abs(p.heights.sea - p.heights.ellipsoid)) : [];
  $("height-row").hidden = !both.length;
  if (!both.length) return;
  $("height").value = state.height;
  $("height-note").textContent = `El archivo trae las dos y se diferencian por ${number(both.reduce((sum, d) => sum + d, 0) / both.length, 1)} m: usa la misma en todo el trabajo.`;
}

$("points-body").addEventListener("change", (event) => {
  const input = event.target;
  const p = state.points[Number(input.closest("tr").dataset.i)];
  const key = input.dataset.key;
  const value = input.value.trim() === "" || !Number.isFinite(input.valueAsNumber) ? null : input.valueAsNumber;
  let bad = "";
  if (key === "check") p.check = input.checked;
  else if (key === "name") p.name = input.value.trim() || "GCP";
  else if (key === "target") {
    state.autoLink = false;
    p.target = value === null || codeOf(value) === null ? null : value;
    if (value !== null && p.target === null) bad = "Los blancos van del 1 al 161.";
  } else if (key === "lat" || key === "lon") {
    if (value !== null && Math.abs(value) > (key === "lat" ? 90 : 180)) bad = "Escribe la latitud y la longitud en grados.";
    else {
      const both = { lat: cellValue(p, "lat"), lon: cellValue(p, "lon"), [key]: value ?? "" };
      p.position = both.lat !== "" && both.lon !== "" ? [both.lat, both.lon] : null;
      p.draft = p.position ? undefined : both;
    }
  } else p[key] = value;
  message(bad, true);
  if (!state.pointsFrom) state.pointsFrom = "A mano";
  pointsChanged();
});
$("points-body").addEventListener("click", (event) => {
  if (!event.target.closest("[data-remove]")) return;
  state.points.splice(Number(event.target.closest("tr").dataset.i), 1);
  pointsChanged();
  renderPoints();
});
for (const dialog of document.querySelectorAll("dialog")) {
  dialog.addEventListener("click", (event) => {
    if (event.target.closest("[data-close]")) dialog.close();
  });
}

/** Los puntos que sí tienen dónde: a los que se están escribiendo les puede faltar. */
const placedPoints = () => state.points.filter((p) => (state.projected ? p.x !== null && p.y !== null : p.position));

function updatePointsStep({ here, away }) {
  const n = state.points.length;
  $("points-button").textContent = n ? "Ver o cambiar" : "Poner coordenadas";
  $("points-reload").hidden = !n || !state.pointsFile?.edited;
  if (!n) {
    setStep("step-points", "De una misión, de un CSV o a mano. El número de blanco las une con las fotos.");
    return;
  }
  if (away.size && !here.some((p) => p.position)) {
    setStep("step-points", `Son de otro sitio, lejos de las fotos: no se usan.${state.pointsFrom ? ` ${state.pointsFrom}` : ""}`, "error");
    return;
  }
  const placed = placedPoints();
  const checks = placed.filter((p) => p.check).length;
  const parts = [plural(n, "punto", "puntos")];
  if (checks) parts.push(`${number(checks)} de comprobación`);
  if (placed.length < n) parts.push(`${plural(n - placed.length, "sin coordenadas", "sin coordenadas")}`);
  if (state.projected && !state.crs) parts.push("falta el código EPSG");
  else if (state.pointsFrom) parts.push(state.pointsFrom + (state.pointsFile?.edited ? ", que cambió desde que se leyó" : ""));
  setStep("step-points", parts.join(" · "), placed.length === n && (!state.projected || state.crs) ? "done" : undefined);
}

// ---------- Resultado ----------

let updateTimer = null;
/** Lo que se pensaba de cada lectura la última vez que se puso al día la pantalla: lo de judge(). */
let latest = null;
/** Mientras se busca, la pantalla se pone al día como mucho dos veces por segundo. */
function scheduleUpdate() {
  updateTimer ??= setTimeout(update, 500);
}

/**
 * Lo que piensa la página de cada lectura; se calcula de nuevo con cada cambio. Es lo de judgeWork y además `points`,
 * todos los puntos con coordenadas, y `here`, los que son de donde se tomaron las fotos.
 */
function judge() {
  const cameras = new Map(state.photos.filter((p) => p.camera).map((p) => [p.name, p.camera]));
  const twins = twinNames();
  const points = placedPoints();
  const numbers = usedNumbers();
  const checked = judgeWork({ points, readings: state.readings, cameras, twins, numbers, searching: Boolean(state.search) });
  checked.placed = placeAligned(checked);
  return { ...checked, points, here: points.filter((_, i) => !checked.away.has(i)), twins, cameras, numbers };
}

function update() {
  clearTimeout(updateTimer);
  updateTimer = null;
  let checked = judge();
  const numbered = state.autoLink && numberPoints(checked);
  if (numbered) checked = judge();
  checked.numbered = numbered;
  checked.items = reviewItems(checked);
  latest = checked;
  updatePhotosStep();
  updatePointsStep(checked);
  updateSearch();
  updateNumbers(checked);
  updateAlign(checked);
  updateWarnings(checked);
  updateReview(checked);
  updateTargets(checked);
  updatePhotoList(checked);
  updateDownloads(checked);
}

function updatePhotosStep() {
  const n = state.photos.length;
  flights.setBusy(Boolean(state.search || state.aligning || state.picking));
  $("folder-button").textContent = flights.path ? "Añadir carpeta" : "Carpeta";
  $("photos-button").textContent = flights.path ? "Añadir fotos" : "Fotos";
  if (!n) {
    setStep("step-photos", flights.path ? "Todas las fotos están ignoradas: marca las que quieras usar." : "Las JPG originales del dron, o cuadros de un video en PNG. «Carpeta» trae también las de sus subcarpetas.");
    return;
  }
  const sizes = [...new Set(state.photos.map((p) => Math.floor(megapixels(p))))].sort((a, b) => b - a);
  const placed = state.photos.filter((p) => p.camera?.known).length;
  const parts = [plural(n, "foto", "fotos"), sizes.length === 1 ? `${sizes[0]} MP` : `de ${sizes[sizes.length - 1]} a ${sizes[0]} MP`];
  const folders = new Set(state.photos.map((p) => p.folder)).size;
  if (folders > 1) parts[0] += ` de ${number(folders)} carpetas`;
  if (!placed) parts.push("sin la posición del dron");
  else if (placed < n) parts.push(`${number(placed)} con la posición del dron`);
  const ignored = flights.all.length - n;
  if (ignored > 0) parts.push(`${number(ignored)} ${ignored === 1 ? "ignorada" : "ignoradas"}`);
  setStep("step-photos", parts.join(" · "), "done");
}

/** Un botón de un aviso: lo que hace al tocarlo está en su lugar de `actions`. */
let actions = [];

/** Lo que se puede hacer con cada aviso: [{label, run}]. */
function warningActions(warning, { sites }) {
  const { kind, targets } = warning;
  if (kind === "espejo") return [{ label: "Cambiar el sentido", run: () => setClockwise(!state.clockwise) }];
  if (kind === "enlazar") return [{ label: "Ponerles su número", run: linkPoints }];
  if (kind === "cambiados") return [{ label: "Corregir los números", run: linkPoints }];
  if (kind === "otros") return [{ label: targets.length === 1 ? `Añadir el ${targets[0]}` : "Añadirlos", run: () => setNumbers([state.numbers.replace(/[\s,;]+$/, ""), ...targets].join(", ")) }];
  if (kind === "otro trabajo" || kind === "puntos lejos") return [{ label: "Cambiar las coordenadas", run: openPoints }];
  if (kind === "no coincide") {
    return [
      { label: "Cambiar las coordenadas", run: openPoints },
      { label: "Usarlas igual", run: () => trustPoints(targets) },
    ];
  }
  if (kind === "varios sitios") {
    const own = sites.filter((s) => s.points);
    return (own.length === 1 ? own : sites).map((s) => ({ label: `Dejar solo ${s.photos.size === 1 ? "la" : `las ${number(s.photos.size)}`}${siteName(s)}`, run: () => keepSite(s) }));
  }
  return [];
}

/** De qué trabajo son las fotos de un sitio: su carpeta o, si no se sabe, su fecha. */
function siteName(site) {
  const photos = state.photos.filter((p) => site.photos.has(p.name));
  const folders = new Set(photos.map((p) => p.folder.split("/").at(-1)));
  const [folder] = folders;
  if (folders.size === 1 && folder) return ` de «${folder}»`;
  const days = new Set(photos.map((p) => /^DJI_(\d{4})(\d\d)(\d\d)\d{6}_/.exec(p.name)?.slice(1).join("-") ?? ""));
  const [day] = days;
  return days.size === 1 && day ? ` del ${new Date(`${day}T12:00:00`).toLocaleDateString(LOCALE, { day: "numeric", month: "long", year: "numeric" })}` : "";
}

/** Ignora las fotos de los demás sitios, con sus lecturas. Las que no traen posición se quedan. */
function keepSite(site) {
  if (state.search || state.aligning) {
    toast("Espera a que termine la búsqueda para quitar fotos.", { error: true });
    return;
  }
  const gone = state.photos.filter((p) => p.camera && !site.photos.has(p.name)).map((p) => photoKey(p.file));
  flights.ignore(gone);
  toast(`Se ${gone.length === 1 ? "ignoró" : "ignoraron"} ${plural(gone.length, "foto", "fotos")} de otro sitio.`, { undo: () => flights.ignore(gone, false) });
}

/** Da por buenas unas coordenadas aunque las fotos pongan el blanco en otro lugar. */
function trustPoints(targets) {
  const { problems } = judge();
  const trusted = state.readings.filter((r) => targets.includes(r.target) && problems.get(r.id) === "no coincide");
  for (const r of trusted) r.confirmed = true;
  state.unsaved = true;
  update();
  toast(`Se ${trusted.length === 1 ? "usa" : "usan"} ${plural(trusted.length, "lectura", "lecturas")} con sus coordenadas.`, {
    undo: () => {
      for (const r of trusted) r.confirmed = false;
      update();
    },
  });
}

function updateWarnings(checked) {
  const list = pageWarnings({
    ...checked,
    readings: state.readings,
    from: state.pointsFrom === "A mano" ? "" : state.pointsFrom,
    turned: state.photos.filter((p) => (p.info?.orientation ?? 1) !== 1).length,
    searched: !state.search && state.photos.some((p) => p.status === "lista"),
  });
  actions = [];
  $("warnings").innerHTML = list
    .map((w) => {
      const buttons = warningActions(w, checked).map(({ label, run }) => `<button class="button outline small" type="button" data-action="${actions.push(run) - 1}">${escape(label)}</button>`);
      return `<div class="ppk-warning gcp-warning"><svg><use href="#i-warn" /></svg><span>${escape(w.text)}</span>${buttons.length ? `<div class="gcp-step-buttons">${buttons.join("")}</div>` : ""}</div>`;
    })
    .join("");
}
$("warnings").addEventListener("click", (event) => {
  const button = event.target.closest("[data-action]");
  if (button) actions[Number(button.dataset.action)]();
});

/** Le pone a cada punto el número del blanco que salió ahí en las fotos. */
function linkPoints() {
  setTargets(judge());
  pointsChanged();
}

/** Los puntos sin número lo reciben solos si las fotos lo dejan claro; cambiar uno escrito se pregunta. Dice si puso alguno. */
function numberPoints({ points, links }) {
  const fresh = links.filter((l) => points[l.point].target !== l.target);
  const taken = new Set(points.map((p) => p.target));
  if (!fresh.length || fresh.some((l) => points[l.point].target !== null || taken.has(l.target))) return false;
  setTargets({ points, links });
  saveSetup();
  if ($("points-dialog").open) renderPoints();
  return true;
}

function setTargets({ points, links }) {
  const [list, before] = [state.points, state.points.map((p) => p.target)];
  const numbers = new Set(links.map((l) => l.target));
  for (const p of list) if (numbers.has(p.target)) p.target = null;
  for (const { point, target } of links) points[point].target = target;
  toast(`${links.length === 1 ? "Un punto ya tiene" : `${number(links.length)} puntos ya tienen`} el número de su blanco, por dónde ${links.length === 1 ? "sale" : "salen"} en las fotos.`, {
    undo: () => {
      state.autoLink = false;
      list.forEach((p, i) => (p.target = before[i]));
      pointsChanged();
    },
  });
}

// ---------- Alinear las fotos ----------

/** Lo que puede separarse una lectura del sitio donde la ponen las demás (en radios de su círculo). */
const OUT_OF_PLACE = 1.5;
/** La evidencia de un blanco que se encontró justo donde lo ponen las fotos alineadas, y del tamaño que toca. */
const ALIGNED = 8;

/**
 * Con las fotos alineadas, el sitio de cada blanco según las lecturas buenas. Una que sale lejos de él pasa a «lejos», aunque
 * por el GPS del dron pareciera estar bien: aquí se sabe a un par de píxeles.
 */
function placeAligned({ problems, confidence }) {
  if (!state.aligned) return new Map();
  const good = state.readings.filter((r) => !DROPPED.has(problems.get(r.id)) && !TO_REVIEW.has(problems.get(r.id)));
  const placed = placeTargets(state.aligned, good);
  for (const r of good) {
    const spot = placed.get(r.target);
    const photo = photoById(r.photoId);
    if (!spot || spot.agree.has(r.id) || r.confirmed || spot.agree.size < 3 || !photo) continue;
    const at = whereIn(state.aligned, photo, spot);
    if (at && Math.hypot(at.x - r.x, at.y - r.y) < OUT_OF_PLACE * at.radius) continue;
    if (!state.aligned.photos.has(r.photoId)) continue;
    problems.set(r.id, "alineadas");
    confidence.set(r.id, 0);
  }
  return placed;
}

/** Las fotos donde ya está cada blanco, aunque falte revisarlo. */
const takenSites = (problems) => new Set(state.readings.filter((r) => !DROPPED.has(problems.get(r.id)) && problems.get(r.id) !== "alineadas").map((r) => `${r.photoId} ${r.target}`));

function updateAlign({ placed, problems }) {
  const usable = alignable(state.photos);
  const busy = Boolean(state.aligning);
  $("align-button").hidden = busy;
  $("align-button").disabled = usable.length < 5 || Boolean(state.search);
  $("align-button").textContent = state.aligned ? "Alinear otra vez" : "Alinear las fotos";
  $("align-cancel").hidden = !busy;
  $("cloud-button").hidden = busy || !state.aligned;
  if (busy) return;
  $("align-bar").hidden = true;
  if (!state.aligned) {
    setStep("step-align", "Opcional. Alinea las fotos entre sí, como Metashape, y busca cada blanco en las fotos donde no se leyó.");
    return;
  }
  const { photos, error, added } = state.aligned;
  const taken = takenSites(problems);
  const asked = state.aligned.asked.filter((m) => state.photos.includes(m.photo) && !taken.has(`${m.photo.id} ${m.target}`));
  const loose = [...photos.values()].filter((p) => p.loose).length;
  const left = usable.length - (photos.size - loose);
  const parts = [`${plural(photos.size - loose, "foto alineada", "fotos alineadas")}${left > 0 ? ` y ${number(left)} sin alinear` : ""}: coinciden a ${number(error, 1)} píxeles`];
  const all = unplaced(state.photos).length;
  if (all) parts.push(loose ? `De las ${number(all)} sin GPS, como las capturas de video, ya se sabe dónde estaba el dron y hacia dónde miraba en ${number(loose)}` : `No se pudo saber dónde se tomó ninguna de las ${number(all)} sin GPS`);
  parts.push(added ? `Se ${added === 1 ? "añadió" : "añadieron"} ${plural(added, "lectura", "lecturas")}` : placed.size ? "No se añadió ninguna lectura" : "Hace falta leer cada blanco en dos fotos para saber dónde está");
  if (asked.length) parts.push(`En ${plural(asked.length, "sitio más debería haber un blanco y no se ve claro", "sitios más debería haber un blanco y no se ve claro")}`);
  const possible = possibleSites(taken);
  if (possible.length) parts.push(`En ${plural(new Set(possible.map((m) => m.photo.id)).size, "foto sin GPS está marcado", "fotos sin GPS está marcado")} el sitio posible de cada blanco, para confirmarlo a mano`);
  setStep("step-align", `${parts.join(". ")}.`, "done");
}

/** Los sitios posibles en las fotos sin GPS que todavía no tienen lectura. `i` es su puesto en la lista completa. */
const possibleSites = (taken) => (state.aligned?.possible ?? []).map((m, i) => ({ ...m, i })).filter((m) => state.photos.includes(m.photo) && !taken.has(`${m.photo.id} ${m.target}`));

$("align-button").addEventListener("click", async () => {
  if (state.aligning || state.search) return;
  const [usable, loose] = [alignable(state.photos), unplaced(state.photos)];
  const photos = [...usable, ...loose];
  const bar = $("align-bar");
  const show = (text, part) => {
    bar.hidden = false;
    bar.firstElementChild.style.width = `${Math.round(100 * part)}%`;
    setStep("step-align", `${text}…`);
  };
  try {
    show(stepText("detail"), 0);
    state.aligning = alignPhotos(usable, { loose, onProgress: (step, part) => show(stepText(step), part) });
    update();
    const aligned = await state.aligning.promise;
    if (!aligned) return;
    forgetAligned();
    state.aligned = { ...aligned, asked: [], possible: [], added: 0 };
    const { problems, placed } = judge();
    // Donde ya hay una lectura de ese número, aunque esté por revisar, no se busca otra.
    const taken = takenSites(problems);
    const missing = missingTargets(aligned, photos, placed, (id, target) => taken.has(`${id} ${target}`));
    show("Buscando los blancos que faltan", 0);
    state.aligning = lookFor(missing, { inverted: state.inverted, clockwise: state.clockwise, onProgress: (part) => show("Buscando los blancos que faltan", part) });
    const looked = await state.aligning.promise;
    if (!looked) return;
    for (const m of looked.filter((q) => q.found)) {
      const { x, y, center, ring, axes } = m.found;
      state.readings.push({ target: m.target, x, y, center, ring, axes, evidence: ALIGNED, reason: null, crop: withUrl(m.crop), id: nextId++, photoId: m.photo.id, photo: m.photo.name, confirmed: false, auto: true, aligned: true });
      state.aligned.added += 1;
    }
    const without = (photo) => aligned.photos.get(photo.id)?.loose;
    state.aligned.asked = looked.filter((q) => !q.found && !without(q.photo) && !isHidden(aligned, q, placed));
    const again = judge();
    const done = takenSites(again.problems);
    const spots = possibleTargets(aligned, loose, again.placed, (id, target) => done.has(`${id} ${target}`));
    if (spots.length) {
      show("Marcando el sitio posible de cada blanco en las fotos sin GPS", 0);
      state.aligning = showSpots(spots, { onProgress: (part) => show("Marcando el sitio posible de cada blanco en las fotos sin GPS", part) });
      if (!(await state.aligning.promise)) return;
      state.aligned.possible = spots.filter((m) => m.crop).map((m) => ({ ...m, crop: withUrl(m.crop) }));
    }
    toast(state.aligned.added ? `Listo: ${plural(state.aligned.added, "lectura nueva", "lecturas nuevas")}.` : "Listo: las fotos están alineadas.");
  } catch (error) {
    console.error(error);
    toast(error.message, { error: true });
  } finally {
    state.aligning = null;
    update();
  }
});
$("align-cancel").addEventListener("click", () => {
  state.aligning?.stop();
  state.aligning = null;
  toast("Alineación cancelada.");
  update();
});

let cloudView = null;
$("cloud-button").addEventListener("click", async () => {
  const { cloud, photos } = state.aligned;
  $("cloud-dialog").showModal();
  try {
    const { createCloudView } = await import("./align-view.js?v=20261229d");
    cloudView ??= createCloudView($("cloud-box"), $("cloud-labels"));
    const marks = [...judge().placed].map(([target, { place }]) => ({ name: `${target}`, at: place }));
    const cameras = [...photos.values()];
    cloudView.show({ cloud, cameras, marks });
    const notes = ["en azul, dónde estaba el dron en cada foto y hacia dónde miraba"];
    if (cameras.some((c) => c.loose)) notes.push("en rosado, las que no traían GPS");
    if (marks.length) notes.push("en amarillo, los blancos");
    $("cloud-note").textContent = `${plural(cloud.points.length / 3, "punto", "puntos")}: ${notes.join("; ")}.`;
  } catch (error) {
    console.error(error);
    $("cloud-note").textContent = "Este navegador no pudo dibujar la nube en 3D.";
  }
});
$("cloud-top").addEventListener("click", () => cloudView?.fromAbove());
$("cloud-side").addEventListener("click", () => cloudView?.fromSide());
$("cloud-save").addEventListener("click", async () => {
  const { toPly } = await import("./align-view.js?v=20261229d");
  download(toPly(state.aligned.cloud), "nube_ligera.ply", "application/octet-stream");
});
$("cameras-save").addEventListener("click", () => download(toCamerasCsv(camerasOf(state.aligned, state.photos)), "camaras.csv", "text/csv"));

/** El recorte con su marca: una cruz en el centro y el borde del círculo. */
function cropHtml(r) {
  const { url, x0, y0, side } = r.crop;
  const x = ((r.x - x0) / side) * 100;
  const y = ((r.y - y0) / side) * 100;
  const c = r.center;
  const a = c ? (c.a / side) * 100 : 6;
  const b = c ? (c.b / side) * 100 : 6;
  const arm = Math.max(3, Math.min(a, b) * 0.75);
  const cross = `M${x - arm} ${y}H${x + arm}M${x} ${y - arm}V${y + arm}`;
  const ring = c ? `<ellipse cx="${x}" cy="${y}" rx="${a}" ry="${b}" transform="rotate(${(c.angle * 180) / Math.PI} ${x} ${y})" />` : "";
  return `<img src="${url}" alt="" draggable="false" /><svg class="gcp-mark" viewBox="0 0 100 100"><g class="halo"><path d="${cross}" />${ring}</g><g><path d="${cross}" />${ring}</g></svg>`;
}

/** El dibujo de un blanco, en la misma postura que en la foto si se sabe. */
function drawingHtml(target, r) {
  const options = { clockwise: state.clockwise, ring: r.axes ? r.ring : undefined };
  if (!r.axes) return `<svg class="gcp-drawing" viewBox="-4 -4 8 8"><path d="${targetPath(target, 1, options)}" /></svg>`;
  const { x0, y0, side } = r.crop;
  const [a, b, c, d] = r.axes;
  // En el SVG la y crece hacia abajo; en el papel, hacia arriba.
  const place = `matrix(${a} ${b} ${-c} ${-d} ${r.x - x0} ${r.y - y0})`;
  return `<svg class="gcp-drawing" viewBox="0 0 ${side} ${side}"><path transform="${place}" d="${targetPath(target, 1, options)}" /></svg>`;
}

const REASONS = {
  alineadas: (t) => `En las demás fotos el ${t} está en otro sitio.`,
  repetido: (t) => `El ${t} sale más de una vez en esta foto, y solo hay uno. Quita el que no es.`,
  dibujo: () => "Su anillo no mide como el de los demás blancos.",
  lejos: (t) => `Por la posición del dron, el ${t} no debería estar ahí.`,
  común: () => "Una tapa, una rejilla o una rueda se ven casi igual. Mira que sea un blanco de verdad.",
  tapado: () => "Algo tapa un pedazo, o le cruza una sombra.",
  sectores: () => "Un sector no se ve ni blanco ni negro.",
  orilla: () => "No se ve papel blanco alrededor del anillo.",
  forma: () => "El dibujo no calza del todo.",
};

/**
 * Lo que falta decidir: [{r, reason, all}], primero lo que no cuadra y después lo que se parece a un blanco. Se pregunta
 * una vez por cada cosa del suelo, no en cada foto (`all`). Lo repetido, una por una, porque una de las dos sobra.
 */
function reviewItems({ cameras, confidence, problems }) {
  const toReview = state.readings.filter((r) => TO_REVIEW.has(problems.get(r.id)));
  const twice = toReview.filter((r) => problems.get(r.id) === "repetido");
  const groups = sameObject(toReview.filter((r) => !twice.includes(r)), cameras);
  const doubtful = ([r]) => (problems.get(r.id) === "dudoso" ? 1 : 0);
  return [...twice.map((r) => [r]), ...groups]
    .sort((a, b) => doubtful(a) - doubtful(b) || (doubtful(a) && confidence.get(b[0].id) - confidence.get(a[0].id)))
    .map((all) => ({ r: all[0], reason: doubtful(all) ? (all[0].reason ?? "forma") : problems.get(all[0].id), all }));
}

/** La confianza en palabras: nunca 100 %, porque siempre la decide una foto. */
const percent = (confidence) => `${Math.min(99, Math.round(100 * confidence))} %`;

function updateReview(checked) {
  const { items } = checked;
  const shown = items.slice(0, state.reviewShown);
  $("review").hidden = !items.length;
  $("review-count").textContent = number(items.length);
  $("review-more").hidden = items.length <= shown.length;
  $("review-more").textContent = `Ver ${number(Math.min(REVIEW_PAGE * 2, items.length - shown.length))} más`;
  const names = pointsByTarget(checked.here);
  setCards(
    $("review-grid"),
    shown.map(({ r, reason, all }) => ({
      key: `${r.id}`,
      html: `<article class="gcp-review" data-id="${r.id}" data-target="${r.target}">
        <button class="gcp-crop-button" type="button" data-open aria-label="Abrir la foto ${escape(r.photo)}">${cropHtml(r)}</button>
        ${drawingHtml(r.target, r)}
        <div class="gcp-review-text">
          <b>¿Es el ${r.target}?</b>${names.has(r.target) ? ` <span>${escape(names.get(r.target).name)}</span>` : ""}
          <p>${escape((REASONS[reason] ?? REASONS.forma)(r.target))}${checked.problems.get(r.id) === "dudoso" ? ` Confianza: ${percent(checked.confidence.get(r.id))}.` : ""}${all.length > 1 ? ` Está en ${number(all.length)} fotos: contesta una vez para todas.` : ""}</p>
          <p class="photo" title="${escape(r.photo)}">${escape(shortName(r.photo))}${all.length > 1 ? ` y ${number(all.length - 1)} más` : ""}</p>
          <div class="gcp-step-buttons">
            ${reason === "repetido" ? "" : `<button class="button primary small" type="button" data-yes aria-label="Sí, es el ${r.target}">Sí</button>`}
            <button class="button outline small" type="button" data-no>${reason === "repetido" ? "Quitar" : "No"}</button>
          </div>
        </div>
      </article>`,
    })),
  );
}
$("review-more").addEventListener("click", () => {
  state.reviewShown += REVIEW_PAGE * 2;
  update();
});
$("review-grid").addEventListener("click", (event) => {
  const card = event.target.closest("[data-id]");
  if (!card) return;
  const id = Number(card.dataset.id);
  const reading = state.readings.find((r) => r.id === id);
  if (event.target.closest("[data-open]")) openPhotoAt(reading);
  else if (event.target.closest("[data-yes]")) {
    reading.confirmed = true;
    state.unsaved = true;
    update();
  } else if (event.target.closest("[data-no]")) removeReadings(reviewItems(judge()).find((item) => item.r.id === id)?.all ?? [reading]);
});

/** Cambia solo las tarjetas que cambiaron: con cientos de recortes, dibujarlas todas cada vez trabaría la página. */
function setCards(box, cards) {
  const old = new Map([...box.children].map((el) => [el.dataset.key, el]));
  let before = null;
  for (const { key, html } of cards) {
    let el = old.get(key);
    if (el && el.markup === html) old.delete(key);
    else {
      const next = document.createElement("template");
      next.innerHTML = html.trim();
      const fresh = next.content.firstElementChild;
      fresh.dataset.key = key;
      fresh.markup = html;
      el = fresh;
    }
    const at = before ? before.nextElementSibling : box.firstElementChild;
    if (at !== el) box.insertBefore(el, at);
    before = el;
  }
  for (const el of old.values()) el.remove();
}

function updateTargets({ here, problems, confidence, items }) {
  const names = pointsByTarget(here);
  const taken = takenSites(problems);
  const byTarget = new Map();
  for (const r of state.readings) {
    if (TO_REVIEW.has(problems.get(r.id)) || DROPPED.has(problems.get(r.id))) continue;
    if (!byTarget.has(r.target)) byTarget.set(r.target, []);
    byTarget.get(r.target).push(r);
  }
  const targets = [...byTarget.keys()].sort((a, b) => a - b);
  const possible = possibleSites(taken);
  $("targets").hidden = !targets.length;
  $("targets-count").textContent = number(targets.length);
  setCards(
    $("target-cards"),
    targets.map((t) => {
      const list = byTarget.get(t).sort((a, b) => a.photo.localeCompare(b.photo, "en"));
      const point = names.get(t);
      const tag = !point ? `<span class="gcp-tag warn">Sin coordenadas</span>` : point.check ? `<span class="gcp-tag">Comprobación</span>` : "";
      return {
        key: `${t}`,
        html: `<article class="gcp-card" id="blanco-${t}">
          <header>
            <svg class="gcp-drawing" viewBox="-4 -4 8 8"><path d="${targetPath(t, 1, { clockwise: state.clockwise })}" /></svg>
            <div><h3>Blanco ${t}</h3><p>${escape(point?.name ?? "—")}</p></div>
            ${tag}
            <span class="spacer"></span>
            <span class="gcp-many ${list.length < MIN_PHOTOS ? "warn" : ""}">${plural(list.length, "foto", "fotos")}</span>
          </header>
          <div class="gcp-crops">${list
            .map(
              (r) => `<figure data-id="${r.id}">
                <button class="gcp-crop-button" type="button" data-open aria-label="Corregir en ${escape(r.photo)}">${cropHtml(r)}</button>
                <button class="gcp-remove" type="button" data-remove aria-label="Quitar esta lectura" title="Quitar esta lectura"><svg><use href="#i-close" /></svg></button>
                <figcaption title="${escape(r.photo)}${r.confirmed ? "" : `. Confianza: ${percent(confidence.get(r.id))}`}">${r.confirmed ? `<i title="Revisada a mano"></i>` : ""}${escape(shortName(r.photo))}${r.confirmed ? "" : `<span>${percent(confidence.get(r.id))}</span>`}</figcaption>
              </figure>`,
            )
            .join("")}</div>
          ${unclearHtml(t, taken)}
          ${possibleHtml(t, possible)}
        </article>`,
      };
    }),
  );

  const used = [...byTarget.values()].reduce((sum, list) => sum + list.length, 0);
  $("results").hidden = !used && !items.length && !here.length;
  $("stats").innerHTML = [
    ["Blancos", number(targets.length), ""],
    ["Lecturas", number(used), ""],
    ["Por revisar", number(items.length), items.length ? "warn" : "ok"],
  ]
    .map(([k, v, kind]) => `<div class="stat"><div class="k">${k}</div><div class="v ${kind}">${v}</div></div>`)
    .join("");
  // Los puntos medidos que aún no salen también van en la lista.
  const rows = [...new Set([...targets, ...names.keys()])].sort((a, b) => a - b);
  $("target-list").innerHTML = rows
    .map((t) => {
      const n = byTarget.get(t)?.length ?? 0;
      const color = !n ? "" : n < MIN_PHOTOS || !names.has(t) ? "q2" : "q1";
      return `<button class="ppk-row" type="button" data-target="${t}" ${n ? "" : "disabled"}><span class="ppk-dot ${color}"></span><span class="name">${t} · ${escape(names.get(t)?.name ?? "sin coordenadas")}</span><span class="info">${n ? plural(n, "foto", "fotos") : "—"}</span></button>`;
    })
    .join("");
}
$("target-list").addEventListener("click", (event) => {
  const row = event.target.closest("[data-target]");
  if (row) document.getElementById(`blanco-${row.dataset.target}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
});
/** Las fotos donde el blanco debería salir y no se ve claro: se abren justo en ese sitio para marcarlo a mano. */
function unclearHtml(target, taken) {
  const list = (state.aligned?.asked ?? []).map((m, i) => ({ ...m, i })).filter((m) => m.target === target && state.photos.includes(m.photo) && !taken.has(`${m.photo.id} ${target}`));
  if (!list.length) return "";
  return `<details class="gcp-unclear"><summary>Debería salir también en ${plural(list.length, "foto", "fotos")}, pero no se ve claro</summary><div>${list
    .map((m) => `<button class="button outline small" type="button" data-asked="${m.i}" title="${escape(m.photo.name)}">${escape(shortName(m.photo.name))}</button>`)
    .join("")}</div></details>`;
}
/** Las fotos sin GPS donde debería salir el blanco, con su recorte: al tocar una se abre en ese sitio para confirmarlo. */
function possibleHtml(target, possible) {
  const list = possible.filter((m) => m.target === target);
  if (!list.length) return "";
  return `<details class="gcp-unclear"><summary>Sitio posible en ${plural(list.length, "foto", "fotos")} sin GPS, por confirmar</summary><div class="gcp-crops gcp-possible">${list
    .map((m) => {
      const [x, y] = [((m.x - m.crop.x0) / m.crop.side) * 100, ((m.y - m.crop.y0) / m.crop.side) * 100];
      const ring = `<circle cx="${x}" cy="${y}" r="15" stroke-dasharray="6 5" />`;
      return `<figure><button class="gcp-crop-button" type="button" data-possible="${m.i}" aria-label="Confirmar el ${target} en ${escape(m.photo.name)}"><img src="${m.crop.url}" alt="" draggable="false" /><svg class="gcp-mark" viewBox="0 0 100 100"><g class="halo">${ring}</g><g>${ring}</g></svg></button><figcaption title="${escape(m.photo.name)}">${escape(shortName(m.photo.name))}</figcaption></figure>`;
    })
    .join("")}</div></details>`;
}
$("target-cards").addEventListener("click", (event) => {
  const possible = event.target.closest("[data-possible]");
  if (possible) {
    const { photo, target, x, y } = state.aligned.possible[Number(possible.dataset.possible)];
    viewer.open(photo, { id: null, target, x, y, center: null, ring: null, axes: null });
    return;
  }
  const asked = event.target.closest("[data-asked]");
  if (asked) {
    const { photo, target, x, y, radius } = state.aligned.asked[Number(asked.dataset.asked)];
    viewer.open(photo, { id: null, target, x, y, center: { a: radius, b: radius, angle: 0 }, ring: null, axes: null });
    return;
  }
  const figure = event.target.closest("figure");
  if (!figure) return;
  const id = Number(figure.dataset.id);
  if (event.target.closest("[data-remove]")) removeReading(id);
  else if (event.target.closest("[data-open]")) openPhotoAt(state.readings.find((r) => r.id === id));
});

function removeReadings(gone) {
  if (!gone.length) return;
  state.readings = state.readings.filter((r) => !gone.includes(r));
  state.unsaved = true;
  update();
  toast(`Se quitó el ${gone[0].target} de ${gone.length > 1 ? `${number(gone.length)} fotos` : gone[0].photo}.`, {
    undo: () => {
      state.readings.push(...gone);
      update();
    },
  });
}
const removeReading = (id) => removeReadings(state.readings.filter((r) => r.id === id));

function updatePhotoList({ problems, items }) {
  const good = state.readings.filter((r) => !TO_REVIEW.has(problems.get(r.id)) && !DROPPED.has(problems.get(r.id)));
  /** Lo que falta por revisar en cada foto. */
  const pending = new Map(state.photos.map((p) => [p.id, new Set()]));
  for (const { r, all } of items) for (const one of all) pending.get(one.photoId)?.add(r.target);
  const numbers = (set) => [...set].sort((a, b) => a - b);
  const possible = new Map();
  for (const m of possibleSites(takenSites(problems))) possible.set(m.photo.id, [...(possible.get(m.photo.id) ?? []), m.target]);
  captions = new Map(
    state.photos.map((p) => {
      const review = numbers(pending.get(p.id));
      const found = numbers(new Set(good.filter((r) => r.photoId === p.id).map((r) => r.target)));
      if (p.status === "error") return [p.id, { text: "No se pudo abrir", kind: "bad" }];
      if (review.length) return [p.id, { text: `${found.length ? `${found.join(", ")} · ` : ""}Por revisar: ${review.join(", ")}`, kind: "warn" }];
      if (found.length) return [p.id, { text: found.join(", "), kind: "good" }];
      if (possible.has(p.id)) return [p.id, { text: `Sitio posible: ${numbers(possible.get(p.id)).join(", ")}`, kind: "" }];
      return [p.id, p.status === "lista" ? { text: "Sin blancos", kind: "" } : null];
    }),
  );
  flights.lost(state.aligned ? state.photos.filter((p) => !state.aligned.photos.has(p.id)).map((p) => photoKey(p.file)) : []);
}

// ---------- Ventana de la foto ----------

/** Lo que se marca al abrir una foto: todo menos lo descartado. Se pide con cada movimiento: usa lo último que se juzgó. */
const marksOf = (photo) => state.readings.filter((r) => r.photoId === photo.id && !DROPPED.has(latest.problems.get(r.id)));

const viewer = createViewer({
  photos: () => state.photos,
  readingsOf: marksOf,
  possibleIn: (photo) => possibleSites(takenSites(latest.problems)).filter((m) => m.photo === photo),
  nameOf: (target) => pointsByTarget(latest.here).get(target)?.name ?? null,
  options: () => ({ inverted: state.inverted, clockwise: state.clockwise }),
  remove: removeReading,
  /** Lo que se guardó a mano: una lectura corregida o una nueva. */
  save(photo, { id, ...draft }) {
    const crop = withUrl(draft.crop);
    const reading = state.readings.find((r) => r.id === id);
    if (reading) {
      dropCrop(reading);
      // Si el número se escribió a mano, ya no cambia con el sentido del código.
      Object.assign(reading, draft, { crop, confirmed: true, auto: reading.auto && reading.target === draft.target });
    } else state.readings.push({ ring: null, ...draft, crop, id: nextId++, photoId: photo.id, photo: photo.name, confirmed: true, auto: false });
    state.unsaved = true;
    update();
    toast(`Guardado: el ${draft.target} en ${photo.name}.`);
  },
  toast,
});

function openPhotoAt(r) {
  if (r) viewer.open(photoById(r.photoId), r);
}

// ---------- Descargar ----------

const crsLine = () => (state.projected ? (state.crs ? `EPSG:${state.crs}` : null) : GEOGRAPHIC);

function updateDownloads({ points, problems }) {
  const crs = crsLine();
  const files = {
    odm: crs && toOdmList(points, state.readings, problems, { crs }),
    checks: crs && toOdmList(points, state.readings, problems, { crs, checks: true }),
  };
  const good = state.readings.some((r) => READ.has(problems.get(r.id)));
  $("download-odm").disabled = !files.odm;
  $("download-csv").disabled = !good;
  $("download-checks").hidden = !files.checks;
  $("download-odm").title = files.odm || !state.readings.length ? "" : !crs ? "Falta el código EPSG de las coordenadas" : "Ninguna lectura tiene coordenadas con elevación";
}

function save(kind) {
  const { points, problems } = judge();
  const crs = crsLine();
  const review = state.readings.filter((r) => TO_REVIEW.has(problems.get(r.id))).length;
  if (kind === "csv") download(toReadingsCsv(points, state.readings, problems), "lecturas_blancos.csv", "text/csv");
  else {
    const text = toOdmList(points, state.readings, problems, { crs, checks: kind === "checks" });
    download(text, kind === "checks" ? "gcp_comprobacion.txt" : "gcp_list.txt", "text/plain");
  }
  state.unsaved = false;
  if (review) toast(`Descargado sin ${plural(review, "lectura que falta por revisar", "lecturas que faltan por revisar")}.`);
}
$("download-odm").addEventListener("click", () => save("odm"));
$("download-checks").addEventListener("click", () => save("checks"));
$("download-csv").addEventListener("click", () => save("csv"));

addEventListener("beforeunload", (event) => {
  if (state.unsaved || state.search || state.aligning) event.preventDefault();
});

// ---------- Comienzo ----------

segmented("mode", (mode) => {
  for (const [id, wanted] of [["read-panel", "read"], ["read-footer", "read"], ["read-view", "read"], ["print-panel", "print"], ["print-footer", "print"], ["print-view", "print"]]) $(id).hidden = mode !== wanted;
  $("work").scrollTop = 0;
});
setupPrint({ segmented, pick, number, plural, escape, toast });
loadSetup();
update();
flights.start();
