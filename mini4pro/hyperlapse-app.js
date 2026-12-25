// La pantalla de «Armar hyperlapse»: escoger las fotos, revisarlas, ver cómo queda y armar el video.
// Los cálculos están en hyperlapse-video.js y el video se hace en hyperlapse-encode.js.
import { jpegInfo, HEAD_BYTES } from "./gcp-photos.js?v=20261225z";
import { canEncode, drawFrame, encodeVideo, pickCodec } from "./hyperlapse-encode.js?v=20261225z";
import { SIZES, SMALL, compare, cropSize, flightsOf, framing, prepare, sortByName, sortByTime, videoMegabytes } from "./hyperlapse-video.js?v=20261225z";
import { cameraSeconds, readExifTime } from "./ppk.js?v=20261225z";

const LOCALE = "es-PR";
const $ = (id) => document.getElementById(id);
/** El ancho de la copia de cada foto para la vista previa: abrir la de verdad cada vez es muy lento. */
const PREVIEW_WIDTH = 960;
/** Fotos que se abren a la vez al leerlas. */
const AT_ONCE = 3;
const LEAST_PHOTOS = 2;

const state = {
  /** Todas las que se pudieron leer: {id, file, name, folder, time, width, height, preview, url, off}. */
  photos: [],
  /** Las del vuelo escogido (un Set), o null si se usan todas. */
  flight: null,
  flights: [],
  order: "time",
  fps: 25,
  size: "1080p",
  /** Lo que no se usó y por qué, para avisarlo. */
  notes: [],
  /** Las fotos en orden (también las quitadas) y, de las que van al video, su encuadre. */
  list: [],
  frames: new Map(),
  framing: null,
  at: 0,
  ready: false,
  playing: false,
  codec: null,
  /** Mientras se arma el video, cómo cancelarlo. */
  making: null,
  result: null,
  stale: false,
};
/** Cambia al escoger otras fotos o al recalcular: lo que venía de antes se abandona. */
let job = 0;

const number = (x, digits = 0) => x.toLocaleString(LOCALE, { minimumFractionDigits: 0, maximumFractionDigits: digits });
const plural = (n, one, many) => `${number(n)} ${n === 1 ? one : many}`;
const when = (ms, options) => new Date(ms).toLocaleString(LOCALE, { timeZone: "UTC", ...options });
const isJpeg = (name) => /\.jpe?g$/i.test(name) && !name.startsWith(".");

let toastTimer = null;
function toast(message, error = false) {
  const el = $("toast");
  el.textContent = message;
  el.classList.toggle("error", error);
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), error ? 6000 : 2500);
}

function setStep(id, text, kind = null) {
  const step = $(id);
  step.classList.toggle("done", kind === "done");
  step.classList.toggle("error", kind === "error");
  step.querySelector(".ppk-step-status").textContent = text;
}

function setBar(id, part) {
  $(id).hidden = part === null;
  $(id).firstElementChild.style.width = `${(part ?? 0) * 100}%`;
}

// ---------- Escoger las fotos ----------

$("photos-button").addEventListener("click", () => $("photos-file").click());
$("folder-button").addEventListener("click", () => $("folder-file").click());
$("drop").addEventListener("click", () => $("photos-file").click());
for (const id of ["photos-file", "folder-file"]) {
  $(id).addEventListener("change", (event) => {
    const files = [...event.target.files].map((file) => ({ file, folder: (file.webkitRelativePath || "").split("/").slice(0, -1).join("/") }));
    event.target.value = "";
    if (files.length) load(files);
  });
}

/** Lo soltado sobre la página: archivos sueltos o carpetas, que se recorren enteras. */
async function dropped(transfer) {
  const entries = [...transfer.items].map((i) => i.webkitGetAsEntry?.()).filter(Boolean);
  if (!entries.length) return [...transfer.files].map((file) => ({ file, folder: "" }));
  const files = [];
  const walk = async (entry, folder) => {
    if (entry.isFile) {
      files.push({ file: await new Promise((ok, fail) => entry.file(ok, fail)), folder });
      return;
    }
    const reader = entry.createReader();
    // Cada llamada da hasta 100: hay que pedir hasta que no quede nada.
    for (;;) {
      const batch = await new Promise((ok, fail) => reader.readEntries(ok, fail));
      if (!batch.length) break;
      for (const e of batch) await walk(e, folder ? `${folder}/${entry.name}` : entry.name);
    }
  };
  for (const e of entries) await walk(e, "");
  return files;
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
  load(await dropped(event.dataTransfer));
});

/** Hace `work` con cada uno, unos pocos a la vez, y da los resultados en orden según van saliendo. */
async function* inOrder(items, work) {
  const waiting = [];
  let next = 0;
  while (next < items.length || waiting.length) {
    while (next < items.length && waiting.length < AT_ONCE) {
      const promise = work(items[next++]);
      promise.catch(() => {});
      waiting.push(promise);
    }
    yield await waiting.shift();
  }
}

/** Empieza con otras fotos: lee la hora y el tamaño de cada una y escoge las que van juntas. */
async function load(files) {
  const jpegs = files.filter(({ file }) => isJpeg(file.name));
  if (!jpegs.length) {
    toast(files.some(({ file }) => /\.dng$/i.test(file.name)) ? "Son fotos RAW (DNG): hacen falta las JPG" : "Ahí no hay fotos JPG", true);
    return;
  }
  if (state.making) state.making.abort();
  const mine = ++job;
  clearPhotos();
  setStep("step-photos", "Leyendo las fotos…");
  const photos = [];
  let broken = 0;
  const read = async ({ file, folder }) => {
    const head = await file.slice(0, HEAD_BYTES).arrayBuffer();
    const info = jpegInfo(head);
    if (!info?.width) return null;
    const turned = info.orientation >= 5;
    const seconds = cameraSeconds(readExifTime(head));
    return {
      id: crypto.randomUUID(), file, folder, name: file.name, time: Number.isFinite(seconds) ? seconds * 1000 : null, off: false, preview: null, url: null,
      width: turned ? info.height : info.width, height: turned ? info.width : info.height,
    };
  };
  for await (const photo of inOrder(jpegs, (item) => read(item).catch(() => null))) {
    if (mine !== job) return;
    if (photo) photos.push(photo);
    else broken++;
  }
  // Una foto de otro tamaño (una panorámica, otra cámara) no se puede poner sobre las demás.
  const sizes = new Map();
  for (const p of photos) sizes.set(`${p.width}x${p.height}`, (sizes.get(`${p.width}x${p.height}`) ?? 0) + 1);
  const usual = [...sizes].sort((a, b) => b[1] - a[1])[0]?.[0];
  state.photos = photos.filter((p) => `${p.width}x${p.height}` === usual);
  const others = photos.length - state.photos.length;
  state.notes = [
    broken ? `${plural(broken, "archivo no se pudo leer", "archivos no se pudieron leer")} y no se ${broken === 1 ? "usa" : "usan"}.` : null,
    others ? `${plural(others, "foto tiene otro tamaño", "fotos tienen otro tamaño")} y no se ${others === 1 ? "usa" : "usan"}.` : null,
  ].filter(Boolean);
  if (state.photos.length < LEAST_PHOTOS) {
    setStep("step-photos", "Hacen falta al menos 2 fotos del mismo tamaño.", "error");
    clearPhotos();
    return;
  }
  const timed = state.photos.every((p) => p.time !== null);
  state.order = timed ? "time" : "name";
  const sorted = timed ? sortByTime(state.photos) : state.photos;
  state.flights = flightsOf(sorted).map(([from, to]) => sorted.slice(from, to));
  const longest = state.flights.reduce((a, b) => (b.length > a.length ? b : a));
  state.flight = state.flights.length > 1 && longest.length >= LEAST_PHOTOS ? new Set(longest) : null;
  state.at = 0;
  update();
}

function clearPhotos() {
  stop();
  for (const p of state.photos) if (p.url) URL.revokeObjectURL(p.url);
  bitmaps.clear();
  changes.clear();
  prepared.clear();
  Object.assign(state, { photos: [], flight: null, flights: [], list: [], frames: new Map(), framing: null, ready: false, notes: [] });
  dropResult();
  render();
}

// ---------- Leer cada foto ----------

const scratch = document.createElement("canvas");
const pen = scratch.getContext("2d", { alpha: false, willReadFrequently: true });

/** La copia para la vista previa. Se abre ya reducida, así no llena la memoria. */
async function readPhoto(photo) {
  if (photo.preview) return photo;
  const height = Math.round((PREVIEW_WIDTH * photo.height) / photo.width);
  const bitmap = await createImageBitmap(photo.file, { resizeWidth: PREVIEW_WIDTH, resizeHeight: height, resizeQuality: "medium" });
  const canvas = new OffscreenCanvas(PREVIEW_WIDTH, height);
  canvas.getContext("2d", { alpha: false }).drawImage(bitmap, 0, 0);
  bitmap.close();
  photo.preview = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.85 });
  photo.url = URL.createObjectURL(photo.preview);
  return photo;
}

/** Las últimas fotos listas para compararlas: cada una sirve para la anterior y para la siguiente. */
const prepared = new Map();

async function preparedOf(photo) {
  if (!prepared.has(photo.id)) {
    const bitmap = await createImageBitmap(photo.preview);
    [scratch.width, scratch.height] = [SMALL, SMALL];
    pen.drawImage(bitmap, 0, 0, SMALL, SMALL);
    bitmap.close();
    const { data } = pen.getImageData(0, 0, SMALL, SMALL);
    const gray = new Float32Array(SMALL * SMALL);
    for (let i = 0; i < gray.length; i++) gray[i] = 0.299 * data[4 * i] + 0.587 * data[4 * i + 1] + 0.114 * data[4 * i + 2];
    prepared.set(photo.id, prepare(gray));
    if (prepared.size > 4) prepared.delete(prepared.keys().next().value);
  }
  return prepared.get(photo.id);
}

/** Lo que cambió entre dos fotos vecinas. Se guarda: al quitar una foto solo hay que medir su hueco. */
const changes = new Map();

async function changeOf(a, b) {
  const key = `${a.id} ${b.id}`;
  if (!changes.has(key)) changes.set(key, compare(await preparedOf(a), await preparedOf(b)));
  return changes.get(key);
}

const chosen = () => state.list.filter((p) => !p.off);

/** Vuelve a calcularlo todo: el orden, lo que falte por leer y el encuadre de cada foto. */
async function update() {
  const mine = ++job;
  const before = state.list[state.at];
  const sorted = state.order === "time" ? sortByTime(state.photos) : sortByName(state.photos);
  state.list = sorted.filter((p) => !state.flight || state.flight.has(p));
  state.at = Math.max(0, state.list.indexOf(before));
  state.ready = false;
  state.stale = state.result !== null;
  stop();
  render();
  const used = chosen();
  const all = state.list;
  let bad = 0;
  let last = null;
  const found = [];
  let done = 0;
  for await (const photo of inOrder(all, (p) => readPhoto(p).then(() => p, () => ({ ...p, failed: p })))) {
    if (mine !== job) return;
    done++;
    if (photo.failed) {
      bad++;
      state.photos = state.photos.filter((p) => p !== photo.failed);
      continue;
    }
    if (!photo.off) {
      found.push(last ? await changeOf(last, photo) : null);
      last = photo;
    }
    if (mine !== job) return;
    addThumb(photo);
    if (done % 5 === 0 || done === all.length) {
      setStep("step-photos", `Leyendo las fotos: ${number(done)} de ${number(all.length)}`);
      setBar("photos-bar", done / all.length);
      // Que la página pueda pintar y contestar mientras tanto.
      await new Promise((next) => setTimeout(next));
      if (mine !== job) return;
    }
  }
  setBar("photos-bar", null);
  if (bad) {
    state.notes.push(`${plural(bad, "foto está dañada", "fotos están dañadas")} y no se ${bad === 1 ? "usa" : "usan"}.`);
    return update();
  }
  state.measured = { photos: used, changes: found };
  state.ready = used.length >= LEAST_PHOTOS;
  reframe();
}

/** El encuadre con los ajustes de ahora; no hay que volver a mirar las fotos. */
function reframe() {
  const { photos, changes: found } = state.measured;
  const [first] = photos;
  state.framing = first
    ? framing(found, { aspect: first.width / first.height, position: $("position").value / 100, steady: $("steady").checked, evenLight: $("light").checked })
    : null;
  state.frames = new Map(photos.map((p, i) => [p, state.framing.frames[i]]));
  render();
  draw();
}

// ---------- Ajustes ----------

function segmented(id, value, onChange) {
  const buttons = [...$(id).querySelectorAll("button")];
  const show = (now) => buttons.forEach((b) => b.classList.toggle("selected", b.dataset.value === String(now)));
  buttons.forEach((b) =>
    b.addEventListener("click", () => {
      show(b.dataset.value);
      onChange(b.dataset.value);
    }),
  );
  show(value);
  return show;
}

/** Un ajuste cambió: el video que ya estaba es de antes. */
function changed() {
  state.stale = state.result !== null;
}

segmented("fps", state.fps, (value) => {
  state.fps = Number(value);
  changed();
  checkCodec();
});
segmented("size", state.size, (value) => {
  state.size = value;
  changed();
  checkCodec();
});
const showOrder = segmented("order", state.order, (value) => {
  state.order = value;
  if (state.photos.length) update();
});
$("position").addEventListener("input", () => {
  changed();
  if (state.ready) reframe();
});
for (const id of ["steady", "light"]) {
  $(id).addEventListener("change", () => {
    changed();
    if (state.ready) reframe();
    else render();
  });
}

async function checkCodec() {
  const { size, fps } = state;
  const codec = await pickCodec(size, fps);
  if (size !== state.size || fps !== state.fps) return;
  state.codec = codec;
  render();
}

// ---------- Lo que se ve ----------

function render() {
  const used = chosen();
  const loaded = state.photos.length > 0;
  $("drop").hidden = loaded;
  $("preview").hidden = !loaded;
  showOrder(state.order);

  if (state.ready) {
    const seconds = used.length / state.fps;
    setStep("step-photos", `${plural(used.length, "foto lista", "fotos listas")}. Al escoger otras se cambian estas.`, "done");
    $("fps-help").textContent = `${plural(used.length, "foto", "fotos")} · ${number(seconds, 1)} s de video`;
  } else if (!loaded) {
    if (!$("step-photos").classList.contains("error")) setStep("step-photos", "Las JPG de la tarjeta del dron. También puedes arrastrarlas aquí.");
    setBar("photos-bar", null);
    $("fps-help").textContent = "25 es lo que calcula el planificador; con 30 dura un poco menos";
  } else if (used.length < LEAST_PHOTOS) {
    setStep("step-photos", "Hacen falta al menos 2 fotos.", "error");
  }

  const { width, height } = SIZES[state.size];
  const frame = state.framing?.frames[0];
  const real = frame ? Math.round(used[0].width * frame.w) : null;
  $("size-help").textContent = [
    `${number(width)} × ${number(height)}`,
    state.ready ? `unos ${number(Math.max(1, videoMegabytes(used.length, state.fps, state.size)))} MB` : null,
    real && real < width * 0.95 ? `las fotos solo dan ${number(real)} de ancho` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  const [first] = state.photos;
  // Una foto que ya es 16:9 no se recorta arriba ni abajo.
  $("position-row").hidden = first ? cropSize(first.width / first.height).h > 0.99 : false;

  const zoom = state.framing?.zoom ?? 1;
  const limited = state.framing?.limited ?? 0;
  $("steady-help").textContent = !$("steady").checked
    ? "Las fotos van tal cual, con el temblor del dron"
    : !state.ready
      ? "Quita el temblor de una foto a otra. Recorta un poco los bordes"
      : limited
        ? `Recorta el ${number((1 - 1 / zoom) * 100)} %. En ${plural(limited, "foto", "fotos")} el dron se movió más y algo se va a notar`
        : zoom > 1.001
          ? `Quita el temblor y recorta el ${number((1 - 1 / zoom) * 100, 1)} %`
          : "Quita el temblor, sin recortar de más";
  const gains = state.framing?.frames.map((f) => f.gain) ?? [];
  const most = gains.length ? Math.max(...gains.map((g) => Math.abs(g - 1))) : 0;
  $("light-help").textContent = !$("light").checked
    ? "Cada foto va con su luz"
    : state.ready
      ? `Quita los saltos de luz entre fotos: corrige hasta un ${number(most * 100, 1)} %`
      : "Quita los saltos de luz entre una foto y otra";

  const timed = loaded && state.photos.every((p) => p.time !== null);
  $("order").querySelector('[data-value="time"]').disabled = loaded && !timed;
  $("order-note").textContent = !loaded
    ? "La hora viene dentro de cada foto. Por el nombre también sirve cuando el contador del dron pasa de 0999 a 0001."
    : timed
      ? "La hora viene dentro de cada foto."
      : "A estas fotos les falta la hora: van por el nombre. Si el contador del dron pasó de 0999 a 0001, se tiene en cuenta.";

  renderWarnings();
  renderVideoStep();
  renderStrip();
  renderPlace();
}

function warning(text, buttons = []) {
  const el = document.createElement("div");
  el.className = "ppk-warning hyper-warning";
  el.innerHTML = `<svg width="18" height="18"><use href="#i-warn" /></svg><span></span>`;
  el.querySelector("span").textContent = text;
  for (const [label, onClick] of buttons) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "button outline small";
    button.textContent = label;
    button.addEventListener("click", onClick);
    el.append(button);
  }
  return el;
}

const useFlight = (flight) => () => {
  state.flight = flight && new Set(flight);
  state.at = 0;
  update();
};

function renderWarnings() {
  const list = state.notes.map((text) => warning(text));
  if (state.flights.length > 1) {
    const flightText = (flight) => `${plural(flight.length, "foto", "fotos")}, ${when(flight[0].time, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}`;
    const now = state.flight && state.flights.find((flight) => state.flight.has(flight[0]));
    // Con muchos tramos sueltos, los más largos.
    const others = state.flights.filter((flight) => flight !== now && flight.length >= LEAST_PHOTOS).sort((a, b) => b.length - a.length).slice(0, 4);
    list.push(
      warning(
        now ? `Hay fotos de ${number(state.flights.length)} momentos distintos. Se usan las que van seguidas (${flightText(now)}).` : `Se usan todas, aunque son de ${number(state.flights.length)} momentos distintos: el video va a dar saltos.`,
        [...others.map((flight) => [`Usar ${flightText(flight)}`, useFlight(flight)]), ...(now ? [["Usar todas", useFlight(null)]] : [])],
      ),
    );
  }
  $("warnings").replaceChildren(...list);
}

function renderVideoStep() {
  const making = state.making !== null;
  $("make-button").hidden = making;
  $("cancel-button").hidden = !making;
  $("make-button").disabled = !state.ready || !state.codec;
  $("make-button").textContent = state.result ? "Volver a armarlo" : "Armar el video";
  const download = $("download");
  download.setAttribute("aria-disabled", state.result ? "false" : "true");
  $("view").hidden = !state.result;
  if (making) return;
  setBar("video-bar", null);
  if (!canEncode()) {
    setStep("step-video", "Este navegador no puede armar videos. Abre esta página en Chrome o Edge, en una computadora.", "error");
  } else if (!state.codec) {
    setStep("step-video", state.size === "4k" ? "Este navegador no puede armar videos en 4K: usa 1080p." : "Este navegador no puede armar videos. Abre esta página en Chrome o Edge, en una computadora.", "error");
  } else if (state.result && state.stale) {
    setStep("step-video", "Cambiaste algo después de armarlo. El que está listo es el de antes.");
  } else if (state.result) {
    const { seconds, blob, codec, size } = state.result;
    setStep("step-video", `Listo: ${number(seconds, 1)} s en ${size === "4k" ? "4K" : size}, ${number(Math.max(0.1, blob.size / 1e6), 1)} MB.${codecNote(codec)}`, "done");
  } else {
    setStep("step-video", (state.ready ? "Mira la vista previa y ármalo cuando te guste." : "Se arma cuando estén las fotos.") + codecNote(state.codec));
  }
}

const codecNote = (codec) => (codec.name === "H.264" ? "" : ` En este navegador sale en ${codec.name} y no en H.264: algunos teléfonos y programas no lo abren. En Chrome o Edge sale en H.264.`);

/** Las miniaturas ya puestas, por foto. */
const thumbs = new Map();

function addThumb(photo) {
  const button = thumbs.get(photo);
  if (!button || button.firstElementChild) return;
  const image = new Image();
  image.loading = "lazy";
  image.alt = "";
  image.src = photo.url;
  button.append(image);
}

function renderStrip() {
  const strip = $("strip");
  const same = strip.children.length === state.list.length && state.list.every((p, i) => thumbs.get(p) === strip.children[i]);
  if (!same) {
    thumbs.clear();
    strip.replaceChildren(
      ...state.list.map((photo) => {
        const button = document.createElement("button");
        button.type = "button";
        button.title = photo.name;
        button.setAttribute("aria-label", photo.name);
        button.addEventListener("click", () => {
          stop();
          showPreview();
          goTo(state.list.indexOf(photo));
        });
        thumbs.set(photo, button);
        if (photo.url) addThumb(photo);
        return button;
      }),
    );
  }
  for (const photo of state.list) thumbs.get(photo).classList.toggle("off", photo.off);
}

/** Dónde va: el control, la miniatura marcada y el nombre de la foto. */
function renderPlace() {
  const photo = state.list[state.at];
  const seek = $("seek");
  seek.max = Math.max(0, state.list.length - 1);
  seek.value = state.at;
  $("strip").querySelector(".current")?.classList.remove("current");
  if (!photo) return;
  const thumb = thumbs.get(photo);
  thumb?.classList.add("current");
  if (thumb) {
    const strip = $("strip");
    strip.scrollLeft = thumb.offsetLeft - strip.offsetLeft - (strip.clientWidth - thumb.offsetWidth) / 2;
  }
  const used = chosen();
  const place = used.indexOf(photo);
  $("caption").textContent = [
    photo.off ? "Quitada: no sale en el video" : `Foto ${number(place + 1)} de ${number(used.length)} · segundo ${number(place / state.fps, 1)}`,
    photo.name,
    photo.time === null ? null : when(photo.time, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", second: "2-digit" }),
  ]
    .filter(Boolean)
    .join(" · ");
  $("remove").textContent = photo.off ? "Volver a usarla" : "Quitar esta foto";
  $("remove").disabled = !state.ready && !photo.off;
}

// ---------- Vista previa ----------

const screen = $("screen").getContext("2d", { alpha: false });

/** Las copias abiertas para la vista previa: solo unas pocas, cada una son 3 MB. */
const bitmaps = {
  open: new Map(),
  get(photo) {
    let item = this.open.get(photo);
    if (item) this.open.delete(photo);
    else {
      item = { bitmap: null, closed: false };
      item.promise = createImageBitmap(photo.preview).then((bitmap) => {
        if (item.closed) bitmap.close();
        else item.bitmap = bitmap;
        return item.bitmap;
      });
    }
    this.open.set(photo, item);
    if (this.open.size > 40) this.drop(this.open.keys().next().value);
    return item;
  },
  drop(photo) {
    const item = this.open.get(photo);
    item.closed = true;
    item.bitmap?.close();
    item.bitmap = null;
    this.open.delete(photo);
  },
  clear() {
    for (const photo of [...this.open.keys()]) this.drop(photo);
  },
};

/** Una foto quitada se ve entera, sin arreglos. */
const plainFrame = (photo) => {
  const { w, h } = cropSize(photo.width / photo.height);
  return { x: (1 - w) / 2, y: (1 - h) / 2, w, h, gain: 1 };
};

let drawing = 0;
async function draw() {
  const photo = state.list[state.at];
  if (!photo?.preview) return;
  const mine = ++drawing;
  const bitmap = await bitmaps.get(photo).promise.catch(() => null);
  if (mine !== drawing || !bitmap) return;
  drawFrame(screen, bitmap, state.frames.get(photo) ?? plainFrame(photo), screen.canvas.width, screen.canvas.height);
}

function goTo(index) {
  state.at = Math.min(state.list.length - 1, Math.max(0, index));
  renderPlace();
  draw();
}

function play() {
  if (!state.ready || state.playing) return;
  state.playing = true;
  $("play").querySelector("use").setAttribute("href", "#i-pause");
  $("play").setAttribute("aria-label", "Parar");
  const used = chosen();
  const place = used.indexOf(state.list[state.at]);
  const from = place < 0 || place === used.length - 1 ? 0 : place;
  const start = performance.now();
  let shown = -1;
  const tick = () => {
    if (!state.playing) return;
    const index = (from + Math.floor(((performance.now() - start) / 1000) * state.fps)) % used.length;
    // Las que vienen, abiertas de antemano.
    for (let k = 0; k < 14; k++) bitmaps.get(used[(index + k) % used.length]);
    const { bitmap } = bitmaps.get(used[index]);
    if (index !== shown && bitmap) {
      shown = index;
      drawing++;
      drawFrame(screen, bitmap, state.frames.get(used[index]), screen.canvas.width, screen.canvas.height);
      state.at = state.list.indexOf(used[index]);
      renderPlace();
    }
    requestAnimationFrame(tick);
  };
  tick();
}

function stop() {
  if (!state.playing) return;
  state.playing = false;
  $("play").querySelector("use").setAttribute("href", "#i-play");
  $("play").setAttribute("aria-label", "Reproducir");
}

$("play").addEventListener("click", () => (state.playing ? stop() : play()));
$("seek").addEventListener("input", () => {
  stop();
  goTo(Number($("seek").value));
});
$("remove").addEventListener("click", () => {
  const photo = state.list[state.at];
  if (!photo) return;
  if (!photo.off && chosen().length <= LEAST_PHOTOS) return toast("Hacen falta al menos 2 fotos", true);
  photo.off = !photo.off;
  update();
});
addEventListener("keydown", (event) => {
  if (!state.list.length || event.ctrlKey || event.metaKey || event.altKey || !$("transport").offsetParent) return;
  if (event.target.closest?.("input, select, textarea, video")) return;
  if (event.key === " " && !event.target.closest?.("button, a")) state.playing ? stop() : play();
  else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
    stop();
    goTo(state.at + (event.key === "ArrowRight" ? 1 : -1));
  } else return;
  event.preventDefault();
});

// ---------- El video ----------

const showView = segmented("view", "preview", (value) => (value === "video" ? showVideo() : showPreview()));

function showPreview() {
  showView("preview");
  $("result").pause();
  $("result").hidden = true;
  $("screen").hidden = false;
  $("transport").hidden = false;
  $("caption").hidden = false;
}

function showVideo() {
  stop();
  showView("video");
  $("result").hidden = false;
  $("screen").hidden = true;
  $("transport").hidden = true;
  $("caption").hidden = true;
}

function dropResult() {
  if (state.result) URL.revokeObjectURL(state.result.url);
  state.result = null;
  state.stale = false;
  $("result").removeAttribute("src");
  $("download").removeAttribute("href");
  showPreview();
}

const left = (seconds) => (seconds < 90 ? `${number(Math.max(1, Math.round(seconds)))} s` : `${number(Math.round(seconds / 60))} min`);

async function make() {
  if (!state.ready || !state.codec || state.making) return;
  stop();
  const { fps, size, codec } = state;
  const photos = chosen();
  const frames = state.framing.frames;
  const making = new AbortController();
  state.making = making;
  state.stale = false;
  renderVideoStep();
  setStep("step-video", "Armando el video…");
  setBar("video-bar", 0);
  const began = performance.now();
  try {
    const blob = await encodeVideo({
      photos, frames, size, fps, codec, signal: making.signal,
      onProgress: (done) => {
        const missing = ((performance.now() - began) / 1000 / done) * (photos.length - done);
        setStep("step-video", `Armando el video: ${number(done)} de ${number(photos.length)}${done >= 5 && missing > 1 ? ` · faltan unos ${left(missing)}` : ""}`);
        setBar("video-bar", done / photos.length);
      },
    });
    const stale = state.stale;
    dropResult();
    state.stale = stale;
    const url = URL.createObjectURL(blob);
    state.result = { blob, url, codec, size, seconds: photos.length / fps };
    const { time } = photos[0];
    const day = time === null ? "" : ` ${new Date(time).toISOString().slice(0, 10)}`;
    $("download").href = url;
    $("download").download = `Hyperlapse${day}.mp4`;
    $("result").src = url;
    showVideo();
  } catch (error) {
    if (!making.signal.aborted) {
      console.error(error);
      toast(size === "4k" ? "No se pudo armar el video. Prueba en 1080p" : "No se pudo armar el video. Cierra otras pestañas y prueba otra vez", true);
    }
  } finally {
    state.making = null;
    render();
  }
}

$("make-button").addEventListener("click", make);
$("cancel-button").addEventListener("click", () => state.making?.abort());
addEventListener("beforeunload", (event) => {
  if (state.making) event.preventDefault();
});

render();
checkCodec();
