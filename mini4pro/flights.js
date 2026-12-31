// «Tus vuelos» y las fotos del que se escogió: lo que comparten las páginas de sombra, splat y blancos para no buscar la carpeta cada vez.
// Lo que se recuerda está en flight-library.js y las miniaturas en photo-grid.js.
import { LOOSE, createLibrary, dayText, filesNamed, filesOf, flightsIn, isField, photoKey, readable } from "./flight-library.js?v=20261231a";
import { mountPhotoGrid } from "./photo-grid.js?v=20261231a";
import { foldersOf, inOrder } from "./photo-folders.js?v=20261226j";
import { previewOf } from "./photo-preview.js?v=20261231a";
import { isPhoto, withoutCopies } from "./gcp-photos.js?v=20261229g";

const number = (n) => n.toLocaleString("en-US");
const photosText = (n) => number(n) + (n === 1 ? " foto" : " fotos");
const same = (a, b) => a.join("/") === b.join("/");
/** ¿Está `folder` en la carpeta de `path` o en una de adentro? */
const within = (folder, path) => (folder + "/").startsWith(path.join("/") + "/");
const nameOf = (path) => (same(path, LOOSE) ? "Fotos escogidas" : path.at(-1));

/**
 * Pone la lista en `host` y da lo que hace falta para usarla.
 *
 * - `onChange()`: cambiaron las fotos; están en `photos` (las que se usan) y en `all`.
 * - `onFlight({path, record, fields})`: se abrió un vuelo; `fields` son los CSV que hay en su carpeta.
 * - `onShow()`: esto se enseñó o se escondió.
 * - `onPick()`: el navegador no deja recordar carpetas, y la página la pide a su manera.
 * - `also(nombre)` y `onOther(file)`: lo que abre la página si en una carpeta no hay fotos.
 * - `back()`: a qué se vuelve al cerrar esto («al modelo»), o null si detrás no hay nada.
 * - `toast(texto, {error})`; `onOpen`, `note` y `help` van a la cuadrícula.
 */
export function createFlights(
  host,
  { toast, onChange, onFlight = () => {}, onShow = () => {}, onPick, also = () => false, onOther = () => {}, back = () => null, onOpen, note, help, preview = previewOf, library = createLibrary() },
) {
  const doc = host.ownerDocument;
  const win = doc.defaultView;
  const own = doc.createElement("div");
  own.className = "flights-own";
  own.innerHTML = `<div data-part="chosen" hidden>
  <div class="flights-top"><h2 data-part="name"></h2><button type="button" class="button outline small" data-part="other">Otro vuelo</button><button type="button" class="button outline small" data-part="back"></button></div>
  <p class="flights-text" data-part="facts" role="status"></p>
  <div class="flights-again" data-part="question" role="status" hidden><p></p><button type="button" class="button primary small"></button><button type="button" class="button outline small">Abrir como otro vuelo</button></div>
  <p class="flights-note" data-part="notice" hidden></p>
  <div class="flights-skipped" data-part="skipped"></div>
  <div data-part="grid"></div>
</div>
<div data-part="library">
  <div class="flights-again" data-part="last" hidden><p></p><button type="button" class="button primary small"></button></div>
  <div class="flights-top"><h2>Tus vuelos</h2><button type="button" class="button outline small" data-part="again" title="Vuelve a mirar la carpeta">Actualizar</button><button type="button" class="button outline small" data-part="change">Cambiar de carpeta</button><button type="button" class="button outline small" data-part="return"></button></div>
  <p class="flights-text" data-part="text" role="status"></p>
  <button type="button" class="button outline small" data-part="choose"></button>
  <div class="flights-cards" data-part="cards"></div>
</div>`;
  host.prepend(own);
  const el = (key) => own.querySelector('[data-part="' + key + '"]');
  const can = typeof win.showDirectoryPicker === "function";

  /** Lo escogido: dónde está el vuelo, todas sus fotos (`all`, con `handle` las que se pueden recordar) y lo que no se usa. */
  let path = null;
  let all = [];
  let folders = [];
  let skip = new Set();
  let off = new Set();
  let photos = [];
  let shown = [];
  let busy = false;
  let reading = false;
  let turn = 0;
  // La lista de vuelos.
  let state = "start";
  let flights = [];
  let covers = [];
  let look = 0;
  let waiting = null;
  let left = "";
  /** Lo que se soltó con un vuelo abierto, hasta que la persona diga si es de él. */
  let dropped = null;

  const grid = mountPhotoGrid(el("grid"), {
    preview,
    onOpen,
    note,
    help,
    onOff(next) {
      off = next;
      changed();
    },
    onRemove(folder) {
      // La de adentro de una carpeta recordada se deja fuera y se puede traer otra vez. La que no se puede recordar se quita.
      if (all.some((i) => i.folder === folder && i.handle)) skip.add(folder);
      else all = all.filter((i) => i.folder !== folder);
      // Una que se había añadido y ya no tiene nada en uso deja de ser del vuelo.
      for (const added of folders.filter((p) => all.some((i) => within(i.folder, p)) && all.every((i) => !within(i.folder, p) || skip.has(i.folder)))) {
        folders = folders.filter((p) => p !== added);
        all = all.filter((i) => !within(i.folder, added));
        skip = new Set([...skip].filter((f) => !within(f, added)));
      }
      changed();
    },
  });

  function save() {
    if (!path) return;
    const loose = all.filter((i) => !i.handle).map((i) => photoKey(i.file));
    library.remember(path, { folders, skip: [...skip], photos: all.length, off: [...off], loose });
  }

  function changed({ quiet = false } = {}) {
    const items = all.filter((i) => !skip.has(i.folder));
    if (items.length !== shown.length || items.some((item, i) => item !== shown[i])) shown = items;
    photos = shown.filter((i) => !off.has(photoKey(i.file)));
    if (!quiet) save();
    paint();
    onChange();
  }

  function leftOut({ folder, name, count }) {
    const row = doc.createElement("div");
    const text = doc.createElement("span");
    const again = doc.createElement("button");
    text.textContent = name + ": " + photosText(count) + " fuera de este vuelo";
    again.type = "button";
    again.className = "button outline small";
    again.textContent = "Volver a incluir";
    again.onclick = () => {
      skip.delete(folder);
      changed();
    };
    row.append(text, again);
    return row;
  }

  function paint() {
    const open = Boolean(path);
    const behind = back();
    const stop = busy || reading;
    host.classList.toggle("flights-open", open);
    el("chosen").hidden = !open;
    el("library").hidden = open;
    for (const key of ["back", "return"]) {
      el(key).hidden = !behind;
      if (behind) el(key).textContent = "Volver " + behind;
    }
    if (dropped && !open) dropped = null;
    el("question").hidden = !dropped;
    if (dropped) {
      const { folders: given, items } = dropped;
      const what = [...given.map((f) => "«" + f.name + "»"), ...(items.length ? [photosText(items.length)] : [])].join(" y ");
      el("question").querySelector("p").textContent = "Soltaste " + what + ". ¿Es del mismo vuelo?";
      el("question").querySelector("button").textContent = "Añadir a «" + nameOf(path) + "»";
    }
    if (open) {
      el("name").textContent = nameOf(path);
      const days = shown.map((i) => /_(20\d{6})\d{6}_/.exec(i.file.name)?.[1]).filter(Boolean).sort();
      el("facts").textContent = (photos.length === shown.length ? photosText(shown.length) : number(photos.length) + " de " + photosText(shown.length) + " en uso") + (days.length ? " · " + dayText(days.at(-1)) : "");
      const out = foldersOf(all.filter((i) => skip.has(i.folder)));
      const now = out.map((f) => f.folder).join("\n");
      if (now !== left) el("skipped").replaceChildren(...out.map(leftOut));
      left = now;
      grid.setBusy(stop);
      grid.show(shown, { off });
    } else grid.close();
    const list = state === "list";
    el("again").hidden = !list;
    el("change").hidden = !can || (!list && state !== "ask");
    el("choose").hidden = !can || list || state === "reading";
    el("cards").hidden = !list;
    el("last").hidden = !waiting;
    for (const b of own.querySelectorAll("button:not([data-part=grid] button)")) b.disabled = stop && b !== el("back") && b !== el("return");
  }

  // ---------- La lista ----------

  async function draw() {
    const mine = look;
    for (const url of covers) win.URL.revokeObjectURL(url);
    covers = [];
    const [records, last] = [await Promise.all(flights.map((f) => library.recall(f.path))), await library.last()];
    if (mine !== look) return;
    el("cards").replaceChildren(
      ...flights.map((flight, i) => {
        const card = doc.createElement("button");
        const image = doc.createElement("img");
        const [name, facts, more] = ["strong", "span", "span"].map((tag) => doc.createElement(tag));
        const { off: no, points } = records[i];
        const recent = Boolean(last) && same(last, flight.path);
        card.type = "button";
        card.className = "flights-card" + (recent ? " recent" : "");
        image.alt = "";
        name.textContent = flight.name;
        facts.textContent = photosText(flight.photos) + (flight.day ? " · " + dayText(flight.day) : "");
        more.textContent = [recent ? "El último" : "", no.length ? number(no.length) + (no.length === 1 ? " ignorada" : " ignoradas") : "", points?.points?.length ? "con coordenadas" : ""].filter(Boolean).join(" · ");
        card.append(image, name, facts, more);
        card.onclick = () => open(flight.path);
        flight.cover
          ?.getFile()
          .then((file) => preview(file, 480))
          .then((blob) => {
            if (!blob || mine !== look) return;
            const url = win.URL.createObjectURL(blob);
            covers.push(url);
            image.src = url;
          })
          .catch(() => {});
        return card;
      }),
    );
  }

  async function read(root) {
    const mine = ++look;
    state = "reading";
    el("text").textContent = "Mirando las carpetas de «" + root.name + "»…";
    paint();
    try {
      const found = await flightsIn(root);
      if (mine !== look) return;
      flights = found;
      state = found.length ? "list" : "empty";
      el("text").textContent = found.length ? "Cada carpeta de «" + root.name + "» es un vuelo. Escoge uno para ver sus fotos." : "En «" + root.name + "» no hay carpetas con fotos JPG o PNG.";
      el("choose").textContent = "Elegir otra carpeta";
      if (found.length) await draw();
    } catch {
      if (mine !== look) return;
      state = "gone";
      el("text").textContent = "No se pudo leer «" + root.name + "». Puede que la hayas movido o que el disco no esté conectado.";
      el("choose").textContent = "Elegir la carpeta";
    }
    if (mine === look) paint();
  }

  async function list(ask = false) {
    if (!can) {
      el("text").textContent = "Este navegador no puede recordar carpetas. Con Chrome o Edge, en una computadora, tus vuelos salen aquí para no buscarlos cada vez.";
      paint();
      return;
    }
    const mine = ++look;
    const root = await library.root();
    if (mine !== look) return;
    if (!root) {
      state = "start";
      el("text").textContent = "Elige la carpeta donde guardas todos tus vuelos, por ejemplo Imágenes › DJI. Cada carpeta de adentro sale aquí como un vuelo, y este navegador la recuerda. No se copia ni se mueve nada.";
      el("choose").textContent = "Elegir la carpeta de tus vuelos";
      paint();
      return;
    }
    if (await readable(root, ask)) {
      if (mine === look) await read(root);
      return;
    }
    if (mine !== look) return;
    state = "ask";
    el("text").textContent = "Chrome pide permiso para volver a leer «" + root.name + "». Si escoges «Permitir en cada visita», no lo pregunta otra vez.";
    el("choose").textContent = "Abrir «" + root.name + "»";
    paint();
  }

  async function picker(id) {
    try {
      return await win.showDirectoryPicker({ id, mode: "read", startIn: "pictures" });
    } catch (error) {
      if (error?.name !== "AbortError") toast("No se pudo abrir esa carpeta. " + error.message, { error: true });
      return null;
    }
  }
  async function chooseRoot() {
    const folder = await picker("vuelos");
    if (!folder) return;
    await library.setRoot(folder);
    await read(folder);
  }

  // ---------- Un vuelo ----------

  /** Las fotos sueltas no tienen carpeta: se buscan por su nombre en la de los vuelos. */
  async function findLoose(keys, ask) {
    if (!keys.length) return [];
    const root = await library.root();
    if (!root || !(await readable(root, ask))) return [];
    const wanted = new Set(keys);
    try {
      return (await filesNamed(root, new Set(keys.map((k) => k.slice(k.indexOf("|") + 1))))).filter((i) => wanted.has(photoKey(i.file))).map((i) => ({ file: i.file, folder: "" }));
    } catch {
      return [];
    }
  }

  /** Abre un vuelo recordado o de la lista. Con `ask` puede pedir permiso: solo dentro de un clic. Dice cómo quedó: «ready», «ask» o «gone». */
  async function open(next, { ask = true, quiet = false } = {}) {
    if (busy) return "busy";
    const mine = ++turn;
    reading = true;
    paint();
    try {
      const record = await library.recall(next);
      const alone = same(next, LOOSE);
      const main = alone ? { state: "ready" } : await library.find(next, ask);
      if (mine !== turn) return "busy";
      if (main.state !== "ready") {
        if (!quiet) toast(main.state === "ask" ? "Sin tu permiso, Chrome no deja leer esa carpeta." : "No se encontró «" + nameOf(next) + "». Si la moviste o le cambiaste el nombre, escógela otra vez.", { error: true });
        return main.state;
      }
      const found = alone ? [] : await filesOf(main.folder, next, main.loose ? { deep: 0, also } : { also });
      const [extra, missing] = [[], []];
      for (const one of record.folders) {
        const more = await library.find(one, ask);
        if (more.state === "ready") {
          extra.push(one);
          found.push(...(await filesOf(more.folder, one)));
        } else missing.push(one);
      }
      const loose = await findLoose(record.loose, ask);
      if (mine !== turn) return "busy";
      const pictures = await withoutCopies(inOrder([...found.filter((i) => isPhoto(i.file.name)), ...loose]));
      if (mine !== turn) return "busy";
      const other = pictures.length ? null : found.find((i) => also(i.file.name));
      if (other) {
        reading = false;
        paint();
        onOther(other.file);
        return "other";
      }
      if (!pictures.length) {
        if (!quiet) toast(alone ? "Las fotos que escogiste no están en la carpeta de tus vuelos. Escógelas otra vez." : "En «" + nameOf(next) + "» no hay fotos JPG ni PNG. Las DNG no se pueden leer: usa las JPG del mismo vuelo.", { error: true });
        return "gone";
      }
      path = next;
      all = pictures;
      folders = [...extra, ...missing];
      skip = new Set(record.skip);
      // Un vuelo no puede quedar vacío por carpetas que se quitaron antes.
      if (all.every((i) => skip.has(i.folder))) skip.clear();
      off = new Set(record.off);
      waiting = null;
      const less = record.loose.length - loose.length;
      const change = all.length - record.photos;
      const said = [];
      if (missing.length) said.push("No se pudo abrir " + missing.map((p) => "«" + p.at(-1) + "»").join(", ") + ", que habías añadido a este vuelo: añádela otra vez.");
      if (less > 0) said.push((less === 1 ? "Falta una foto suelta" : "Faltan " + number(less) + " fotos sueltas") + " que habías añadido: escógelas otra vez.");
      if (record.photos && change > 0) said.push("Hay " + photosText(change) + (change === 1 ? " nueva" : " nuevas") + " desde la última vez.");
      if (record.photos && change < 0 && less <= 0 && !missing.length) said.push("La última vez eran " + photosText(record.photos) + ".");
      tell(said.join(" "));
      library.setLast(next);
      reading = false;
      onFlight({ path, record, fields: found.filter((i) => isField(i.file.name)) });
      // Lo que falta puede volver: no se olvida hasta que la persona cambie algo.
      changed({ quiet: missing.length > 0 || less > 0 });
      host.scrollTop = 0;
      return "ready";
    } catch (error) {
      console.error(error);
      if (!quiet) toast("No se pudieron leer las fotos. " + error.message, { error: true });
      return "gone";
    } finally {
      if (mine === turn) {
        reading = false;
        paint();
      }
    }
  }

  function tell(text) {
    el("notice").textContent = text;
    el("notice").hidden = !text;
  }

  /** Suma fotos a las que ya hay. Sin vuelo abierto empieza uno con las sueltas. `from`: la carpeta de donde vienen, para recordarla. */
  async function join(more, from = null) {
    const fresh = await withoutCopies(inOrder(more), all);
    if (!fresh.length) {
      toast("Esas fotos ya estaban.");
      return;
    }
    if (from) folders.push(from);
    if (!path) {
      path = LOOSE;
      const record = await library.recall(path);
      folders = [];
      skip = new Set();
      off = new Set(record.off);
      library.setLast(path);
      waiting = null;
      tell("");
      all = inOrder(fresh);
      onFlight({ path, record, fields: [] });
    } else all = inOrder([...all, ...fresh]);
    changed();
  }

  /**
   * Lo que se escogió: carpetas que se pueden recordar y fotos sueltas, [{file, folder}]. Lo que se suelta (`drop`) con un vuelo abierto puede
   * ser de otro, y el abierto muchas veces es el que se recordó: se pregunta.
   */
  async function take({ folders: given = [], items = [] }, { drop = false } = {}) {
    if (busy || reading) return;
    if (drop && path && (given.length || items.some(({ file }) => isPhoto(file.name)))) {
      dropped = { folders: given, items: items.filter(({ file }) => isPhoto(file.name)) };
      paint();
      host.scrollTop = 0;
      return;
    }
    for (const folder of given) {
      const where = await library.add(folder);
      if (!path) {
        await open(where);
        continue;
      }
      if ([path, ...folders].some((p) => within(where.join("/"), p))) {
        // La misma o una de adentro: trae de vuelta lo que se le hubiera quitado.
        if (![...skip].some((f) => within(f, where))) toast("Esa carpeta ya estaba.");
        else {
          skip = new Set([...skip].filter((f) => !within(f, where)));
          changed();
        }
        continue;
      }
      reading = true;
      paint();
      const found = (await filesOf(folder, where).catch(() => [])).filter((i) => isPhoto(i.file.name));
      reading = false;
      paint();
      if (!found.length) toast("En «" + folder.name + "» no hay fotos JPG ni PNG. Las DNG no se pueden leer: usa las JPG del mismo vuelo.", { error: true });
      else await join(found, where);
    }
    const loose = items.filter(({ file }) => isPhoto(file.name));
    if (loose.length) await join(loose);
    else if (items.length && !given.length) toast("Ahí no hay fotos JPG ni PNG. Las DNG no se pueden leer: usa las JPG del mismo vuelo.", { error: true });
  }

  function close() {
    if (!path) return;
    turn += 1;
    path = null;
    all = shown = photos = [];
    folders = [];
    skip = new Set();
    off = new Set();
    tell("");
    paint();
    onChange();
    if (state === "list") draw();
  }

  const [together, apart] = el("question").querySelectorAll("button");
  const answer = (other) => () => {
    const given = dropped;
    dropped = null;
    paint();
    if (other) close();
    take(given);
  };
  together.onclick = answer(false);
  apart.onclick = answer(true);
  el("other").onclick = close;
  el("back").onclick = el("return").onclick = () => api.show(false);
  el("change").onclick = chooseRoot;
  el("again").onclick = () => list(true);
  el("choose").onclick = () => (state === "ask" ? list(true) : chooseRoot());
  el("last").querySelector("button").onclick = async () => {
    const kept = waiting;
    if (kept && (await open(kept)) === "ready") list(false);
  };

  const api = {
    library,
    /** Las que se usan, y todas las que se ven: [{file, folder}]. */
    get photos() {
      return photos;
    },
    get all() {
      return shown;
    },
    /** Los nombres hasta la carpeta del vuelo abierto, o null. */
    get path() {
      return path;
    },
    get name() {
      return path && nameOf(path);
    },
    take,
    close,
    /** «Escoger carpeta»: una que se pueda recordar donde se puede; si no, como lo haga la página. */
    async pickFolder() {
      if (!can) return onPick();
      const folder = await picker("vuelo");
      if (folder) await take({ folders: [folder] });
    },
    /** Deja de usar esas fotos o las vuelve a usar: claves de photoKey. */
    ignore(keys, no = true) {
      off = new Set(off);
      for (const key of keys) if (no) off.add(key); else off.delete(key);
      changed();
    },
    /** Las que no se pudieron alinear, para señalarlas. */
    lost: (keys) => grid.show(shown, { off, lost: keys }),
    remember: (part) => path && library.remember(path, part),
    show(value = true) {
      if (value) paint();
      if (host.hidden !== value) return;
      host.hidden = !value;
      onShow();
    },
    captions: () => path && grid.paint(),
    setBusy(value) {
      if (busy === value) return;
      busy = value;
      paint();
    },
    /** Enseña los vuelos y, si se puede leer sin preguntar, abre el último. */
    async start({ reopen = true } = {}) {
      paint();
      const last = reopen ? await library.last() : null;
      const got = last && !path && can ? await open(last, { ask: false, quiet: true }) : null;
      if (got === "ask" && !path) {
        waiting = last;
        el("last").querySelector("p").textContent = "La última vez abriste «" + nameOf(last) + "». Chrome pide permiso para volver a leerlo.";
        el("last").querySelector("button").textContent = "Seguir con «" + nameOf(last) + "»";
      }
      await list();
    },
  };
  return api;
}
