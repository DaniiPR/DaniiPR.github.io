// La página del splat: lo hace con las fotos del vuelo (las alinea photos-model.js, o llegan ya alineadas de modelo.html) o abre un .ply, y lo
// deja mirar por todos lados. El entrenamiento y el dibujo están en splat-worker.js.
import { OrbitControls, PerspectiveCamera } from "./vendor/three-lite.js?v=20261229d";
import { droppedFolders } from "./dropped.js?v=20261231a";
import { createFlights } from "./flights.js?v=20261231a";
import { folderOf } from "./photo-folders.js?v=20261226j";
import { stepText } from "./model-steps.js?v=20261229d";
import { ALIGNING, placePhotos } from "./photos-model.js?v=20261229i";
import { firstBox, outlineOf } from "./cloud-area.js?v=20261229g";
import { screenCamera } from "./splat-job.js?v=20261230a";

const $ = (id) => document.getElementById(id);
/** Cuánto se entrena: vueltas y gotas como máximo. */
const QUALITY = { quick: { turns: 10000, splats: 600000 }, fine: { turns: 20000, splats: 1000000 } };
/** Lo más que se dibuja, en píxeles: por encima no se nota y cuesta. */
const LARGEST = 2560 * 1440 * 0.95;

let worker = null;
let placing = null;
let job = null;
/** El contorno de la parte que se escogió en la página del modelo, si se escogió una. */
let chosen = null;
let busy = null;
let name = "splat";
let ready = false;
/** Las fotos escogidas ya no son las del splat que se ve. */
let fresh = false;
let toastTimer = 0;

function toast(text) {
  $("toast-text").textContent = text;
  $("toast").hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($("toast").hidden = true), 6000);
}

function refresh() {
  for (const id of ["photos-button", "folder-button", "open-button", "again-button"]) $(id).hidden = Boolean(busy);
  $("folder-button").hidden ||= !("webkitdirectory" in $("folder-file"));
  $("make-button").hidden = Boolean(busy) || !flights.photos.length || !fresh;
  $("again-button").hidden ||= !job || fresh;
  $("flights-button").hidden = Boolean(busy) || !$("flights").hidden;
  $("flights-button").textContent = flights.path ? "Ver las fotos" : "Tus vuelos";
  for (const id of ["photos-button", "folder-button"]) $(id).classList.toggle("primary", id === "folder-button" && $("make-button").hidden && !job);
  $("folder-button").textContent = flights.path ? "Añadir carpeta" : "Escoger carpeta";
  $("photos-button").textContent = flights.path ? "Añadir fotos" : "Escoger fotos";
  flights.setBusy(Boolean(busy));
  $("stop-button").hidden = $("make-bar").hidden = !busy;
  $("quality").disabled = $("scope").disabled = Boolean(busy);
  $("scope").options[0].text = chosen ? "Solo el área escogida" : "Solo la casa";
  $("save").disabled = Boolean(busy) || !ready;
  $("step-look").classList.toggle("waiting", !ready && !busy);
  $("step-photos").classList.toggle("done", ready && !busy);
}

function show(text, part) {
  $("busy").hidden = !text;
  $("busy").textContent = text ? text + "…" : "";
  $("make-bar").firstElementChild.style.width = Math.round(part * 100) + "%";
}

function finish(status) {
  busy = null;
  show("", 0);
  if (status) $("status").textContent = status;
  refresh();
}

function failed(message) {
  ready = false;
  $("step-photos").classList.add("error");
  finish(message);
  if (!worker) flights.show();
  toast(message);
}

// ---- La vista ----
const camera = new PerspectiveCamera(45, 1, 0.1, 5000);
camera.up.set(0, 0, 1);
let controls = null;
let frame = null;

function look() {
  const { clientWidth: w, clientHeight: h } = $("stage");
  if (!w || !h || !worker) return;
  const sharp = Math.min(devicePixelRatio || 1, 2, Math.sqrt(LARGEST / (w * h)));
  camera.updateMatrixWorld();
  const m = camera.matrixWorld.elements;
  const axis = (i) => [m[i * 4], m[i * 4 + 1], m[i * 4 + 2]];
  worker.postMessage({ type: "camera", view: screenCamera([axis(0), axis(1), axis(2)], axis(3), camera.fov, Math.round(w * sharp), Math.round(h * sharp)) });
}

function aim(top) {
  if (!frame || !controls) return;
  const { center: [x, y, z], radius } = frame;
  controls.target.set(x, y, z);
  camera.position.set(x, y - (top ? 0.01 : 1.5) * radius, z + (top ? 2.4 : 1.1) * radius);
  controls.update();
  $("view-top").classList.toggle("selected", top);
  $("view-side").classList.toggle("selected", !top);
  look();
}

function start() {
  if (worker) return;
  worker = new Worker("splat-worker.js?v=20261230a", { type: "module" });
  worker.onmessage = ({ data }) => handlers[data.type](data);
  worker.onerror = (e) => handlers.error({ message: e.message || "La página no pudo cargar su cálculo. Recárgala." });
  const canvas = $("canvas");
  const surface = canvas.transferControlToOffscreen();
  worker.postMessage({ type: "canvas", surface }, [surface]);
  controls = new OrbitControls(camera, canvas);
  controls.maxPolarAngle = Math.PI * 0.495;
  controls.zoomToCursor = true;
  controls.addEventListener("change", look);
  new ResizeObserver(look).observe($("stage"));
}

const handlers = {
  progress({ text, part }) {
    if (busy) show(text, busy.from + (1 - busy.from) * part);
  },
  frame({ center, radius }) {
    frame = { center, radius };
    flights.show(false);
    $("stage").hidden = false;
    aim(false);
  },
  made({ splats, seconds }) {
    ready = true;
    finish("Listo: " + splats.toLocaleString("en-US") + " gotas, con " + job.files.length + " fotos, en " + (seconds / 60).toFixed(1) + " min de entrenamiento." + ($("scope").value === "all" ? "" : chosen ? " Solo el área que escogiste." : " Solo la casa: para otra parte, escógela en la página del modelo.") + (onlyDown(job) ? " Todas las fotos miran hacia abajo, y de lado sale borroso: con capturas de un video dándole la vuelta a la casa se ve completo." : ""));
  },
  opened({ splats }) {
    ready = true;
    finish(name + ".ply: " + splats.toLocaleString("en-US") + " gotas.");
  },
  saved({ blob, splats }) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name + "-splat.ply";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    finish();
    toast("Listo: " + splats.toLocaleString("en-US") + " gotas, " + Math.round(blob.size / 1e6) + " MB.");
  },
  error: ({ message }) => failed(message),
};

const prepare = () => {
  ready = false;
  $("step-photos").classList.remove("error");
  refresh();
};

/** Con fotos que solo miran hacia abajo no hay de dónde aprender las paredes. */
const onlyDown = ({ poses }) => poses.every(({ R }) => R[8] < -0.9);

async function capable() {
  const adapter = await navigator.gpu?.requestAdapter().catch(() => null);
  if (adapter && !adapter.info?.isFallbackAdapter) return true;
  failed("Este navegador no deja usar la tarjeta gráfica (WebGPU). Prueba con Chrome o Edge al día, en una computadora.");
  return false;
}

/** El contorno de lo que se hace: lo que se escogió, o el edificio que queda debajo del vuelo. Sin nada, se hace todo. */
function outline() {
  if ($("scope").value === "all") return null;
  return chosen ?? outlineOf(firstBox(job.cloud.points, job.poses.filter((_, i) => !job.cameras[i].loose).map((p) => p.C)));
}

/** Entrena con lo que ya está alineado. `from`: la parte de la barra que se llevó la alineación. */
function train(from = 0) {
  busy = { from };
  prepare();
  start();
  worker.postMessage({ type: "make", job, area: outline(), ...QUALITY[$("quality").value] });
}

/** Lo de «Tus vuelos», con las fotos del que se escogió. */
const flights = createFlights($("flights"), {
  toast,
  back: () => (frame ? "al splat" : null),
  also: (file) => /\.ply$/i.test(file),
  onOther: (file) => fromFile(file),
  onPick: () => $("folder-file").click(),
  onShow: refresh,
  onChange() {
    const [used, all] = [flights.photos.length, flights.all.length];
    fresh = used > 0;
    if (all) {
      flights.show();
      $("step-photos").classList.remove("error");
      $("status").textContent = (used === 1 ? "Una foto" : used.toLocaleString("en-US") + " fotos") + (used < all ? " de " + all.toLocaleString("en-US") : "") + ". Desmarca las que no quieras usar y crea el splat.";
    }
    refresh();
  },
});

async function fromPhotos() {
  const photos = flights.photos.map(({ file }) => file);
  if (busy || !photos.length || !(await capable())) return;
  busy = { from: 0 };
  prepare();
  name = photos[0].name.replace(/\.\w+$/, "");
  placing = placePhotos(photos, { onProgress: (step, part) => show(stepText(step), part) });
  try {
    const placed = await placing.promise;
    placing = null;
    if (!placed) return finish("Se detuvo.");
    job = placed.job;
    chosen = null;
    fresh = false;
    train(ALIGNING);
  } catch (error) {
    placing = null;
    failed(error.message);
  }
}

async function fromFile(file) {
  if (busy || !(await capable())) return;
  busy = { from: 0 };
  prepare();
  job = null;
  name = file.name.replace(/\.ply$/i, "");
  start();
  worker.postMessage({ type: "open", file });
}

/** Lo que se soltó o se escogió: un splat ya hecho, o las fotos (`items`, [{file, folder}]) y las carpetas para hacerlo. */
function take({ folders = [], items = [] }, how) {
  if (busy) return;
  const ply = items.find(({ file }) => /\.ply$/i.test(file.name))?.file;
  if (ply) fromFile(ply);
  else {
    flights.show();
    flights.take({ folders, items }, how);
  }
}

$("photos-button").onclick = () => $("photos-file").click();
$("folder-button").onclick = () => flights.pickFolder();
$("drop").onclick = () => ($("folder-button").hidden ? $("photos-file").click() : flights.pickFolder());
$("flights-button").onclick = () => flights.show();
$("make-button").onclick = fromPhotos;
$("open-button").onclick = () => $("ply-file").click();
$("again-button").onclick = () => train();
for (const id of ["photos-file", "folder-file", "ply-file"]) {
  $(id).onchange = (e) => {
    const items = [...e.target.files].map((file) => ({ file, folder: folderOf(file) }));
    e.target.value = "";
    if (items.length) take({ items });
  };
}
$("stop-button").onclick = () => {
  placing?.stop();
  worker?.postMessage({ type: "stop" });
  finish("Se detuvo.");
};
$("save").onclick = () => {
  busy = { from: 0 };
  refresh();
  show("Preparando el archivo", 0.5);
  worker.postMessage({ type: "save" });
};
$("view-top").onclick = () => aim(true);
$("view-side").onclick = () => aim(false);

let veil = 0;
addEventListener("dragenter", (e) => {
  e.preventDefault();
  veil += 1;
  $("drop-veil").hidden = false;
});
addEventListener("dragleave", () => {
  veil -= 1;
  $("drop-veil").hidden = veil === 0;
});
addEventListener("dragover", (e) => e.preventDefault());
addEventListener("drop", (e) => {
  e.preventDefault();
  veil = 0;
  $("drop-veil").hidden = true;
  droppedFolders(e.dataTransfer).then((dropped) => (dropped.folders.length || dropped.items.length) && take(dropped, { drop: true }));
});

// Si la abrió la página del modelo, las fotos llegan ya alineadas y no hay que esperar por eso otra vez.
const sent = Boolean(opener) && location.hash === "#modelo";
if (sent) {
  addEventListener("message", async ({ origin, source, data }) => {
    if (origin !== location.origin || source !== opener || data?.type !== "splat-job" || busy || job) return;
    if (!(await capable())) return;
    job = data.job;
    chosen = data.area ?? null;
    // En la otra página se escogió hacerlo todo.
    if (!chosen) $("scope").value = "all";
    name = data.name;
    train();
  });
  opener.postMessage({ type: "splat-ready" }, location.origin);
}
refresh();
flights.start({ reopen: !sent });
