// La pantalla de ordenar fotos: lee la tarjeta, enseña cada trabajo en el mapa y copia cada uno a su
// carpeta. Las cuentas están en photo-jobs.js. De la tarjeta nunca se borra ni se cambia nada.
import { PhotoCoverage, normalizePlan } from "./planner.js?v=20261226a";
import { cameraSeconds, readExifTime } from "./ppk.js?v=20261226a";
import { folderName, jobsOf, kindOf, missing, missionPlaces, proposeFolders, timeFromDate, timeFromName } from "./photo-jobs.js?v=20261228a";

const LOCALE = "es-PR";
const $ = (id) => document.getElementById(id);
const MISSIONS_KEY = "mini4pro.state.v1";
/** Cuánto del comienzo de cada foto se lee para su posición; si no está ahí, se busca en más. */
const HEAD = 64 * 1024;
const LONG_HEAD = 512 * 1024;
/** Cuántas fotos se leen a la vez. */
const READERS = 8;
const COLORS = ["#2f9bff", "#ffb020", "#3ddc84", "#ff6b9d", "#4dd0e1", "#ffd54f", "#ff8a65", "#aed581"];

const state = {
  card: null,
  place: null,
  /** La carpeta de la última vez, mientras el navegador no dé permiso otra vez (solo lo da tras un clic). */
  last: null,
  /** Las carpetas del destino: Map(nombre → Map(archivo → tamaño)), solo los archivos que también están en la tarjeta. */
  saved: new Map(),
  /** Cada trabajo: {job, name, edited, on, done, failed}. */
  rows: [],
  busy: false,
  stop: false,
};

const number = (x, digits = 0) => x.toLocaleString(LOCALE, { minimumFractionDigits: digits, maximumFractionDigits: digits });
const plural = (n, one, many) => `${number(n)} ${n === 1 ? one : many}`;
const size = (bytes) => (bytes >= 1e9 ? `${number(bytes / 1e9, 1)} GB` : `${number(Math.max(1, bytes / 1e6))} MB`);
const utc = (time, options) => new Date(time * 1000).toLocaleString(LOCALE, { timeZone: "UTC", ...options });

let toastTimer = 0;
function toast(message, error = false) {
  const el = $("toast");
  el.textContent = message;
  el.classList.toggle("error", error);
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), error ? 9000 : 5000);
}

// ---------- Mapa ----------

const map = L.map("map", { zoomControl: false, maxZoom: 22, worldCopyJump: true, preferCanvas: true });
L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", {
  maxZoom: 22,
  maxNativeZoom: 19,
  attribution: "Imágenes © Esri, Maxar, Earthstar Geographics",
}).addTo(map);
L.control.zoom({ position: "bottomright" }).addTo(map);
map.attributionControl.setPrefix(false);
map.setView([18.2, -66.5], 9);
const jobLayer = L.layerGroup().addTo(map);

function fitTo(boxes, maxZoom) {
  if (!boxes.length) return;
  const padding =
    window.innerWidth <= 760
      ? { paddingTopLeft: [24, 24], paddingBottomRight: [24, window.innerHeight * 0.52 + 32] }
      : { paddingTopLeft: [$("panel").offsetWidth + 60, 60], paddingBottomRight: [60, 60] };
  map.fitBounds(L.latLngBounds(boxes.flatMap(([s, w, n, e]) => [[s, w], [n, e]])), { ...padding, maxZoom });
}

function drawJobs() {
  jobLayer.clearLayers();
  state.rows.forEach((row, i) => {
    if (!row.job.box) return;
    const color = COLORS[i % COLORS.length];
    const group = L.featureGroup().addTo(jobLayer);
    for (const file of row.job.files) {
      if (file.position) L.circleMarker(file.position, { radius: 4, color: "#0b0e11", weight: 1, fillColor: color, fillOpacity: 0.95 }).addTo(group);
    }
    // Como texto: Leaflet toma lo que se le da por HTML, y el nombre lo escribe una persona.
    const label = document.createElement("span");
    label.className = "jobs-label";
    label.textContent = row.name;
    row.label = label;
    group.bindTooltip(label, { direction: "top", sticky: true });
    group.on("mouseover", () => row.card?.classList.add("hover"));
    group.on("mouseout", () => row.card?.classList.remove("hover"));
    group.on("click", () => row.card?.scrollIntoView({ block: "center", behavior: "smooth" }));
  });
}

// ---------- Carpetas ----------

function setStep(id, text, kind) {
  $(id).classList.toggle("done", kind === "done");
  $(id).classList.toggle("error", kind === "error");
  $(id).querySelector(".ppk-step-status").textContent = text;
}

/** El navegador guarda la carpeta elegida, no solo su nombre: por eso va en IndexedDB y no en localStorage. */
function kept(mode, use) {
  return new Promise((ok) => {
    const open = indexedDB.open("mini4pro.ordenar", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("carpetas");
    open.onerror = () => ok(null);
    open.onsuccess = () => {
      const request = use(open.result.transaction("carpetas", mode).objectStore("carpetas"));
      request.onsuccess = () => ok(request.result ?? null);
      request.onerror = () => ok(null);
    };
  });
}

/** Pide una carpeta. null si la persona cierra la ventana. */
async function pick(options) {
  try {
    return await window.showDirectoryPicker(options);
  } catch (error) {
    if (error.name !== "AbortError") toast(`No se pudo abrir la carpeta: ${error.message}`, true);
    return null;
  }
}

/** Los archivos del dron en una carpeta y en las de adentro. */
async function* droneFiles(folder) {
  for await (const entry of folder.values()) {
    if (entry.kind === "directory") {
      // Las carpetas ocultas y las del sistema no traen fotos.
      if (!/^(\.|\$|System Volume Information$)/i.test(entry.name)) yield* droneFiles(entry);
    } else if (kindOf(entry.name)) yield entry;
  }
}

/** Lo que hace falta de un archivo: tamaño, hora y, si es una foto, dónde se tomó. */
async function readOne(handle) {
  const file = await handle.getFile();
  const kind = kindOf(file.name);
  let time = timeFromName(file.name);
  let position = null;
  if (kind === "photo") {
    for (const bytes of [HEAD, LONG_HEAD]) {
      const head = await file.slice(0, bytes).arrayBuffer();
      position = PhotoCoverage.fromXmp(new TextDecoder("latin1").decode(head))?.position ?? null;
      time ??= cameraSeconds(readExifTime(head) ?? "");
      if (position || file.size <= bytes) break;
    }
  }
  return { name: file.name, size: file.size, time: time ?? timeFromDate(file.lastModified), position, kind, handle };
}

function progress(done, total, text) {
  $("progress").hidden = false;
  $("progress-bar").style.width = `${total ? (100 * done) / total : 0}%`;
  $("progress-text").textContent = text;
}

async function readCard(folder) {
  if (state.busy) return;
  state.busy = true;
  state.rows = [];
  render();
  progress(0, 1, "Mirando qué hay en la tarjeta…");
  const files = [];
  const lost = [];
  try {
    const handles = [];
    for await (const handle of droneFiles(folder)) handles.push(handle);
    let next = 0;
    const reader = async () => {
      while (next < handles.length) {
        const handle = handles[next++];
        try {
          files.push(await readOne(handle));
        } catch {
          lost.push(handle.name);
        }
        if (files.length % 10 === 0) progress(files.length, handles.length, `Leyendo dónde y cuándo se tomó cada foto: ${number(files.length)} de ${number(handles.length)}`);
      }
    };
    await Promise.all(Array.from({ length: READERS }, reader));
  } catch (error) {
    setStep("step-card", `No se pudo leer la carpeta: ${error.message}`, "error");
    return;
  } finally {
    state.busy = false;
    $("progress").hidden = true;
  }
  if (!files.length) {
    setStep("step-card", `En «${folder.name}» no hay fotos ni videos del dron. Elige la carpeta DCIM de la tarjeta.`, "error");
    render();
    return;
  }
  state.card = folder;
  state.rows = jobsOf(files).map((job) => ({ job, name: "", edited: false, on: true, done: false, failed: "" }));
  const bytes = files.reduce((sum, f) => sum + f.size, 0);
  const unread = lost.length ? ` No se pudieron leer ${plural(lost.length, "archivo", "archivos")}: ${lost.slice(0, 3).join(", ")}${lost.length > 3 ? "…" : ""}` : "";
  setStep("step-card", `${plural(state.rows.length, "trabajo", "trabajos")} · ${plural(files.length, "archivo", "archivos")} · ${size(bytes)}.${unread}`, lost.length ? "error" : "done");
  await readPlace();
  fitTo(state.rows.filter((row) => row.on && row.job.box).slice(0, 1).map((row) => row.job.box), 19);
}

/** Qué hay ya en cada carpeta del destino. Solo se mira el tamaño de lo que también está en la tarjeta. */
async function readPlace() {
  state.saved = new Map();
  if (state.place) {
    const wanted = new Set(state.rows.flatMap((row) => row.job.files.map((f) => f.name.toLowerCase())));
    try {
      for await (const entry of state.place.values()) {
        if (entry.kind !== "directory") continue;
        const there = new Map();
        state.saved.set(entry.name, there);
        if (!wanted.size) continue;
        for await (const file of entry.values()) {
          const name = file.name.toLowerCase();
          if (file.kind === "file" && wanted.has(name)) there.set(name, (await file.getFile()).size);
        }
      }
      setStep("step-place", `«${state.place.name}» · ${plural(state.saved.size, "carpeta", "carpetas")}`, "done");
      placeButton("Cambiar");
    } catch (error) {
      setStep("step-place", `No se pudo leer «${state.place.name}»: ${error.message}`, "error");
      state.place = null;
    }
  }
  propose();
}

function places() {
  try {
    const saved = JSON.parse(localStorage.getItem(MISSIONS_KEY) ?? "{}").missions ?? {};
    return missionPlaces(
      Object.values(saved).flatMap((plan) => {
        try {
          return [normalizePlan(plan)];
        } catch {
          return [];
        }
      }),
    );
  } catch {
    return [];
  }
}

function propose() {
  const names = proposeFolders(state.rows.map((row) => row.job), places(), state.saved);
  state.rows.forEach((row, i) => {
    if (!row.edited) row.name = names[i];
    row.left = missing(row.job, savedIn(row.name));
    row.done = Boolean(state.place) && !row.left.copy.length;
    row.on = !row.done;
  });
  render();
}

/** Lo que ya hay en la carpeta con ese nombre, sin importar mayúsculas (Windows las toma por la misma). */
function savedIn(name) {
  for (const [folder, files] of state.saved) if (folder.toLowerCase() === name.toLowerCase()) return files;
  return undefined;
}

// ---------- Lista ----------

function infoOf(job) {
  const count = (kind) => job.files.filter((f) => f.kind === kind).length;
  const parts = [];
  if (count("photo")) parts.push(plural(count("photo"), "foto", "fotos"));
  if (count("raw")) parts.push(`${number(count("raw"))} DNG`);
  if (count("video")) parts.push(plural(count("video"), "video", "videos"));
  parts.push(size(job.files.reduce((sum, f) => sum + f.size, 0)));
  const hour = (time) => utc(time, { hour: "numeric", minute: "2-digit" });
  return `${utc(job.from, { weekday: "short", day: "numeric", month: "short" })}, ${hour(job.from)} a ${hour(job.to)} · ${parts.join(" · ")}`;
}

function stateOf(row) {
  if (row.failed) return row.failed;
  if (!row.job.box) return "Sin posición en las fotos";
  if (!state.place) return "";
  if (row.done) return "Ya está copiado";
  if (row.left.skip) return `Faltan ${number(row.left.copy.length)} de ${number(row.job.files.length)}`;
  return savedIn(row.name) ? "Se añade a la carpeta que ya existe" : "Carpeta nueva";
}

function render() {
  $("results").hidden = !state.rows.length;
  $("jobs").replaceChildren(
    ...state.rows.map((row, i) => {
      const card = document.createElement("div");
      card.className = "job";
      card.innerHTML = `<input type="checkbox" aria-label="Copiar este trabajo" /><input class="job-name" type="text" maxlength="80" spellcheck="false" aria-label="Nombre de la carpeta" /><div class="job-info"></div><div class="job-state"></div>`;
      const [check, name] = card.querySelectorAll("input");
      row.card = card;
      check.style.accentColor = COLORS[i % COLORS.length];
      check.addEventListener("change", () => {
        row.on = check.checked;
        update();
      });
      name.value = row.name;
      name.addEventListener("input", () => {
        row.edited = true;
        row.name = folderName(name.value);
        name.classList.toggle("invalid", !row.name);
        row.left = missing(row.job, savedIn(row.name));
        row.done = Boolean(state.place) && !row.left.copy.length;
        if (row.label) row.label.textContent = row.name;
        update();
      });
      // Al salir se ve el nombre como va a quedar en el disco.
      name.addEventListener("change", () => (name.value = row.name));
      card.querySelector(".job-info").textContent = infoOf(row.job);
      card.addEventListener("click", (event) => {
        if (event.target.tagName !== "INPUT" && row.job.box) fitTo([row.job.box], 19);
      });
      return card;
    }),
  );
  drawJobs();
  update();
}

const chosen = () => state.rows.filter((row) => row.on && !row.done && row.name);

function update() {
  for (const row of state.rows) {
    row.card.classList.toggle("done", row.done);
    row.card.classList.toggle("failed", Boolean(row.failed));
    row.card.querySelector("input[type=checkbox]").checked = row.on && !row.done;
    for (const input of row.card.querySelectorAll("input")) input.disabled = state.busy || (row.done && input.type === "checkbox");
    row.card.querySelector(".job-state").textContent = stateOf(row);
  }
  const rows = chosen();
  const files = rows.flatMap((row) => row.left.copy);
  $("copy").disabled = state.busy || !files.length;
  $("copy-text").textContent = !files.length
    ? state.rows.length && state.rows.every((row) => row.done)
      ? "Todo está copiado"
      : "Copiar"
    : state.place
      ? `Copiar ${plural(rows.length, "trabajo", "trabajos")} · ${size(files.reduce((sum, c) => sum + c.file.size, 0))}`
      : "Elegir la carpeta y copiar";
  $("stop").hidden = !state.busy;
  $("card-button").disabled = $("place-button").disabled = state.busy;
}

// ---------- Copiar ----------

async function choosePlace() {
  const folder = await pick({ id: "trabajos", mode: "readwrite", startIn: "pictures" });
  if (!folder) return false;
  if (state.card && (await state.card.isSameEntry(folder) || (await state.card.resolve(folder)))) {
    toast("Esa carpeta es de la tarjeta. Elige una de la computadora.", true);
    return false;
  }
  state.place = folder;
  state.last = null;
  kept("readwrite", (store) => store.put(folder, "trabajos"));
  await readPlace();
  return true;
}

const placeButton = (text) => ($("place-button").lastChild.textContent = text);

/** Si se puede escribir en la carpeta, pidiendo permiso si hace falta. */
async function allowed(folder) {
  const options = { mode: "readwrite" };
  if (!folder.queryPermission) return true;
  return (await folder.queryPermission(options)) === "granted" || (await folder.requestPermission(options)) === "granted";
}

/** Vuelve a la carpeta de la última vez. */
async function useLast() {
  const folder = state.last;
  if (!(await allowed(folder))) {
    toast(`Sin permiso para escribir en «${folder.name}». Tócalo otra vez para elegir otra carpeta.`, true);
    state.last = null;
    placeButton("Elegir");
    return;
  }
  state.last = null;
  state.place = folder;
  await readPlace();
}

/** Copia un archivo y comprueba que llegó entero. El navegador lo escribe aparte y lo pone al final: si se corta no queda uno a medias. */
async function copyFile(source, folder, name, onBytes) {
  const file = await source.handle.getFile();
  const target = await folder.getFileHandle(name, { create: true });
  const writer = await target.createWritable();
  try {
    const reader = file.stream().getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (state.stop) throw new DOMException("Parado", "AbortError");
      await writer.write(value);
      onBytes(value.length);
    }
    await writer.close();
    if ((await target.getFile()).size !== file.size) throw new Error("quedó incompleto");
  } catch (error) {
    await writer.abort().catch(() => {});
    // El sitio vacío que se abrió para este archivo: era nuevo, así que no se pierde nada.
    if ((await target.getFile().catch(() => null))?.size !== file.size) await folder.removeEntry(name).catch(() => {});
    throw error;
  }
}

async function copyAll() {
  if (state.busy) return;
  if (!state.place && state.last) await useLast();
  if (!state.place && !(await choosePlace())) return;
  if (!(await allowed(state.place))) {
    toast(`Sin permiso para escribir en «${state.place.name}».`, true);
    return;
  }
  const rows = chosen();
  const total = rows.reduce((sum, row) => sum + row.left.copy.reduce((s, c) => s + c.file.size, 0), 0);
  const count = rows.reduce((sum, row) => sum + row.left.copy.length, 0);
  if (!count) return;
  state.busy = true;
  state.stop = false;
  update();
  const started = performance.now();
  let bytes = 0;
  let copied = 0;
  let last = 0;
  const onBytes = (n) => {
    bytes += n;
    const now = performance.now();
    if (now - last < 200) return;
    last = now;
    const speed = bytes / ((now - started) / 1000);
    const left = (total - bytes) / speed;
    const wait = now - started < 3000 ? "" : left >= 90 ? ` · faltan ${plural(Math.round(left / 60), "minuto", "minutos")}` : ` · faltan ${number(Math.max(1, left))} s`;
    progress(bytes, total, `${number(copied)} de ${number(count)} archivos · ${size(speed)}/s${wait}`);
  };
  let failed = 0;
  for (const row of rows) {
    row.failed = "";
    let folder;
    try {
      folder = await state.place.getDirectoryHandle(row.name, { create: true });
    } catch (error) {
      row.failed = `No se pudo crear la carpeta: ${error.message}`;
      failed += row.left.copy.length;
      continue;
    }
    const there = savedIn(row.name) ?? new Map();
    if (!savedIn(row.name)) state.saved.set(row.name, there);
    // Dos trabajos pueden ir a la misma carpeta: lo que falta se mira otra vez con lo que ya se copió.
    for (const { file, as } of missing(row.job, there).copy) {
      const before = bytes;
      try {
        // Uno con ese nombre que no se vio al leer la carpeta: no se pisa.
        if (await folder.getFileHandle(as).catch(() => null)) throw new Error("ya hay otro con ese nombre");
        await copyFile(file, folder, as, onBytes);
        there.set(as.toLowerCase(), file.size);
        copied++;
      } catch (error) {
        bytes = before;
        if (state.stop) break;
        failed++;
        row.failed = `No se copió ${file.name}: ${error.name === "QuotaExceededError" ? "no queda espacio en el disco" : error.message}`;
      }
    }
    row.left = missing(row.job, there);
    row.done = !row.left.copy.length;
    update();
    if (state.stop) break;
  }
  state.busy = false;
  $("progress").hidden = true;
  setStep("step-place", `«${state.place.name}» · ${plural(state.saved.size, "carpeta", "carpetas")}`, "done");
  update();
  if (state.stop) toast(`Parado: se copiaron ${plural(copied, "archivo", "archivos")}. Al copiar otra vez sigue con lo que falta.`);
  else if (failed) toast(`Se copiaron ${number(copied)} y ${plural(failed, "archivo falló", "archivos fallaron")}. Copia otra vez para intentar lo que falta.`, true);
  else toast(`Listo: ${plural(copied, "archivo copiado", "archivos copiados")} en ${plural(rows.length, "carpeta", "carpetas")}.`);
}

$("card-button").addEventListener("click", async () => {
  const folder = await pick({ id: "tarjeta", mode: "read" });
  if (folder) readCard(folder);
});
$("place-button").addEventListener("click", () => (state.last ? useLast() : choosePlace()));
$("copy").addEventListener("click", copyAll);
$("stop").addEventListener("click", () => (state.stop = true));
window.addEventListener("beforeunload", (event) => {
  if (state.busy) event.preventDefault();
});

if (!window.showDirectoryPicker) {
  $("unsupported").hidden = false;
  $("card-button").disabled = $("place-button").disabled = true;
} else {
  const folder = await kept("readonly", (store) => store.get("trabajos"));
  if (folder && !state.place) {
    if ((await folder.queryPermission?.({ mode: "readwrite" })) === "granted") {
      state.place = folder;
      await readPlace();
    } else {
      state.last = folder;
      placeButton("Usar");
      setStep("step-place", `La de la última vez: «${folder.name}».`);
    }
  }
}
