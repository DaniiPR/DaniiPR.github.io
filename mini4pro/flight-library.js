// Las carpetas de los vuelos en este equipo, y lo que se escogió en cada una: las fotos que no se usan y las coordenadas de los blancos.
// Lo recuerda este navegador, y lo comparten las páginas de sombra, splat y blancos. Las carpetas solo se leen: aquí no se copia, mueve ni
// cambia el nombre de nada. Sin DOM.
import { isPhoto } from "./gcp-photos.js?v=20261229g";

const DATABASE = "mini4pro.vuelos";
const STORE = "guardado";
/** Hasta cuántas carpetas de adentro se mira. */
const DEEP = 8;

export const isField = (name) => /\.(csv|tsv)$/i.test(name) && !name.startsWith("._");
/** La misma foto en cualquier carpeta: por su nombre y su tamaño, como en withoutCopies. */
export const photoKey = ({ name, size }) => size + "|" + name;

/** Una libreta de este navegador. Si no se puede usar, no recuerda nada y todo lo demás sigue igual. */
export function flightMemory({ indexedDB = globalThis.indexedDB, database = DATABASE } = {}) {
  const work = (mode, run) =>
    new Promise((ok, no) => {
      if (!indexedDB) return no(new Error("Sin almacenamiento local."));
      const request = indexedDB.open(database, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE);
      request.onerror = () => no(request.error);
      request.onblocked = () => no(new Error("Almacenamiento ocupado."));
      request.onsuccess = () => {
        const db = request.result;
        const change = db.transaction(STORE, mode);
        const answer = run(change.objectStore(STORE));
        change.oncomplete = () => {
          db.close();
          ok(answer?.result);
        };
        change.onabort = change.onerror = () => {
          db.close();
          no(change.error);
        };
      };
    });
  return {
    get: (key) => work("readonly", (store) => store.get(key)).then((v) => v ?? null).catch(() => null),
    set: (key, value) => work("readwrite", (store) => (value == null ? store.delete(key) : store.put(value, key))).then(() => true).catch(() => false),
  };
}

/** Si ya se puede leer esa carpeta o ese archivo. Con `ask` se le pregunta a la persona: solo dentro de un clic. */
export async function readable(handle, ask = false) {
  try {
    return (await handle.queryPermission({ mode: "read" })) === "granted" || (ask && (await handle.requestPermission({ mode: "read" })) === "granted");
  } catch {
    return false;
  }
}

const opened = async (handle, folder) => {
  try {
    return { file: await handle.getFile(), folder, handle };
  } catch {
    return null;
  }
};

/**
 * Las fotos y los CSV de una carpeta y de las de adentro: [{file, folder, handle}]. `path`: los nombres desde la carpeta principal. `also`: qué
 * otros nombres se abren.
 */
export async function filesOf(folder, path = [folder.name], { deep = DEEP, also = () => false } = {}) {
  const here = [];
  const inside = [];
  for await (const entry of folder.values()) {
    if (entry.kind === "directory") {
      if (deep > 0) inside.push(entry);
    } else if (isPhoto(entry.name) || isField(entry.name) || also(entry.name)) here.push(entry);
  }
  const out = (await Promise.all(here.map((entry) => opened(entry, path.join("/"))))).filter(Boolean);
  for (const next of inside) out.push(...(await filesOf(next, [...path, next.name], { deep: deep - 1, also })));
  return out;
}

/** Las fotos de una carpeta y de las de adentro que se llaman como alguna de `names`: [{file, folder, handle}]. */
export async function filesNamed(folder, names, path = [folder.name], deep = DEEP) {
  const here = [];
  const inside = [];
  for await (const entry of folder.values()) {
    if (entry.kind === "directory") {
      if (deep > 0) inside.push(entry);
    } else if (names.has(entry.name)) here.push(entry);
  }
  const out = (await Promise.all(here.map((entry) => opened(entry, path.join("/"))))).filter(Boolean);
  for (const next of inside) out.push(...(await filesNamed(next, names, [...path, next.name], deep - 1)));
  return out;
}

/** El día en que se tomó, según el nombre que le pone el dron: AAAAMMDD, o null. */
export const dayIn = (name) => /(?:^|_)(20\d\d(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01]))\d{0,6}(?:_|\.|$)/.exec(name)?.[1] ?? null;

const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
export const dayText = (day) => Number(day.slice(6)) + " " + MONTHS[Number(day.slice(4, 6)) - 1] + " " + day.slice(0, 4);

async function look(folder, path, deep) {
  const found = { path, name: path.at(-1), photos: 0, fields: 0, cover: null, day: null };
  const inside = [];
  const names = [];
  for await (const entry of folder.values()) {
    if (entry.kind === "directory") inside.push(entry);
    else if (isPhoto(entry.name)) names.push(entry.name);
    else if (isField(entry.name)) found.fields += 1;
  }
  names.sort();
  found.photos = names.length;
  for (const name of names) {
    const day = dayIn(name);
    if (day && day > (found.day ?? "")) found.day = day;
  }
  // La del medio enseña mejor el sitio que la primera, que muchas veces se toma de camino.
  const middle = names[names.length >> 1];
  if (middle) found.cover = await folder.getFileHandle(middle);
  if (deep > 0) {
    for (const next of inside) {
      const more = await look(next, [...path, next.name], deep - 1);
      found.photos += more.photos;
      found.fields += more.fields;
      found.cover ??= more.cover;
      if (more.day && more.day > (found.day ?? "")) found.day = more.day;
    }
  }
  return found;
}

/** Los vuelos de la carpeta principal, el más nuevo primero: [{path, name, photos, fields, cover, day, loose}]. Las carpetas sin fotos no salen. */
export async function flightsIn(root) {
  const all = [];
  for await (const entry of root.values()) {
    if (entry.kind !== "directory") continue;
    try {
      all.push({ ...(await look(entry, [root.name, entry.name], DEEP)), loose: false });
    } catch {
      // Una carpeta que no se deja leer no se ofrece.
    }
  }
  all.push({ ...(await look(root, [root.name], 0)), name: "Fotos sueltas", loose: true });
  return all.filter((f) => f.photos).sort((a, b) => a.loose - b.loose || (b.day ?? "").localeCompare(a.day ?? "") || a.name.localeCompare(b.name));
}

const words = (v, most = 400) => typeof v === "string" && v.length > 0 && v.length <= most;
const isKey = (k) => words(k) && /^\d+\|./.test(k);
const some = (v, good, most) => (Array.isArray(v) ? v : []).filter(good).slice(0, most);

/** Lo que se escogió foto por foto, sin carpeta. Ninguna carpeta se puede llamar así. */
export const LOOSE = ["*"];

/**
 * Lo recordado de un vuelo, revisado: las carpetas que se le añadieron (`folders`), las de adentro que se quitaron (`skip`), cuántas fotos eran,
 * las que no se usan (`off`), las sueltas (`loose`) y `points`, lo de la página de blancos, que lo revisa ella.
 */
export function readRecord(value) {
  const { folders, skip, photos, off, loose, points } = value && typeof value === "object" ? value : {};
  return {
    folders: some(folders, (p) => Array.isArray(p) && p.length && p.length <= 12 && p.every((n) => words(n)), 20),
    skip: some(skip, (p) => words(p, 4000), 200),
    photos: Number.isInteger(photos) && photos > 0 ? photos : 0,
    off: some(off, isKey, 5000),
    loose: some(loose, isKey, 5000),
    points: points && typeof points === "object" ? points : null,
  };
}

/**
 * La carpeta principal, las que se añadieron de otro sitio y lo recordado de cada vuelo. `find(path, ask)` da {state, folder, loose}: «ready» si ya se
 * puede leer, «ask» si falta el permiso, o «gone» si este navegador no la conoce o ya no está.
 */
export function createLibrary(memory = flightMemory()) {
  let root = null;
  let loaded = null;
  let saving = Promise.resolve();
  const load = () => (loaded ??= memory.get("root").then((saved) => void (root ??= saved)));
  const folderKey = (path) => "folder:" + path.join("/");
  const flightKey = (path) => "flight:" + path.join("/");
  return {
    memory,
    async root() {
      await load();
      return root;
    },
    async setRoot(folder) {
      await load();
      root = folder;
      return memory.set("root", folder);
    },
    /** Los nombres hasta `folder` desde la carpeta principal, si está adentro; si no, solo el suyo, y se recuerda aparte. */
    async add(folder) {
      await load();
      const inside = root ? await root.resolve?.(folder).catch(() => null) : null;
      if (inside) return [root.name, ...inside];
      // Dos carpetas pueden llamarse igual, como 100MEDIA: la segunda se guarda aparte.
      for (let n = 1; ; n++) {
        const name = n > 1 ? folder.name + " (" + n + ")" : folder.name;
        const old = await memory.get(folderKey([name]));
        if (old && n < 50 && !(await old.isSameEntry?.(folder).catch(() => false))) continue;
        await memory.set(folderKey([name]), folder);
        return [name];
      }
    },
    async find(path, ask = false) {
      await load();
      const own = await memory.get(folderKey(path));
      const within = !own && root?.name === path[0];
      const folder = own ?? (within ? root : null);
      if (!folder) return { state: "gone" };
      if (!(await readable(folder, ask))) return { state: "ask" };
      try {
        let at = folder;
        if (within) for (const name of path.slice(1)) at = await at.getDirectoryHandle(name);
        // Una carpeta que se movió conserva el permiso: solo al leerla se sabe.
        await at.values().next();
        return { state: "ready", folder: at, loose: within && path.length === 1 };
      } catch {
        return { state: "gone" };
      }
    },
    /** Lo recordado de un vuelo. */
    recall: async (path) => (await saving, readRecord(await memory.get(flightKey(path)))),
    /** Cambia una parte de lo recordado de un vuelo y deja lo demás: cada página guarda lo suyo. */
    remember(path, part) {
      saving = saving.then(async () => {
        const now = readRecord({ ...(await memory.get(flightKey(path))), ...part });
        await memory.set(flightKey(path), now);
      });
      return saving;
    },
    /** El último vuelo que se abrió, en cualquiera de las páginas. */
    last: async () => {
      const path = await memory.get("last");
      return Array.isArray(path) && path.length && path.every((n) => words(n)) ? path : null;
    },
    setLast: (path) => memory.set("last", path),
  };
}
