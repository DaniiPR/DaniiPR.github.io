// Plantillas: los ajustes de un componente guardados con un nombre, para usarlos en otros o en los
// nuevos. No guardan nada propio de un sitio (ni el área, ni los puntos, ni el nombre). Igual que
// Templates.kt en el teléfono; se sincronizan en un solo archivo aparte de las misiones.
import { LAST_TIME, cleanFolder, compareNames, plain } from "./folders.js?v=20261226a";
import {
  CAPTURE_MODES,
  DEFAULT_DRONE,
  Hyperlapse,
  PANO_TYPES,
  RoofAltitude,
  TerrainFollow,
  droneOf,
  isKnown,
  normalizeComponent,
  num,
  photoSizeLabel,
  serializePlan,
  switchedInterval,
  uuid,
} from "./planner.js?v=20261229e";

export const VERSION = 1;
/** Lo que dura la marca de una plantilla borrada, para que el otro aparato también la borre. */
export const TOMBSTONE_DAYS = 180;
const DAY_MS = 86400000;
const KMH = 3.6;

/** Los tipos que tienen plantillas y lo que en cada uno es propio del sitio. */
const GEOMETRY = {
  map: ["boundary", "start"],
  corridor: ["path"],
  orbit: ["center", "startBearing"],
  waypoints: ["points"],
  photo: ["position", "heading"],
  pano: ["position", "heading"],
  // `face` dice cómo se leen los puntos de `boundary`: una cara no se vuelve una torre redonda.
  facade: ["boundary", "side", "face"],
  // El teléfono escribe el modo de captura de los comandos, pero sale de la lista.
  commands: ["position", "captureMode"],
};
/** Lo que nunca es un ajuste, sea del tipo que sea. */
const OWN = ["id", "name", "enabled", "type", "drone", "exclusions", "poi", "curve", "zoom", "roofAltitude", "roofFrom"];

/** Si ese componente puede tener plantillas (las zonas y los tipos desconocidos no). */
export const hasTemplates = (component) => Object.hasOwn(GEOMETRY, component.type);

const isOwn = (type, key) => OWN.includes(key) || (GEOMETRY[type] ?? []).includes(key);
const withoutOwn = (type, fields) => Object.fromEntries(Object.entries(fields).filter(([key]) => !isOwn(type, key)));

/** Los ajustes del componente tal como se guardan en la misión, sin lo que es propio del sitio. Contando desde un techo, la altura es la que se ve: 15 m. */
export function settingsOf(component) {
  return withoutOwn(component.type, JSON.parse(serializePlan({ components: [RoofAltitude.bare(component)] })).components[0]);
}

/**
 * El componente con los ajustes de la plantilla: conserva su nombre, si está encendido y su sitio; lo
 * que la plantilla no trae vuelve a su valor por defecto. Los tiempos entre fotos pasan del dron de
 * la plantilla al de la misión. Devuelve otro componente.
 */
export function applyTemplate(component, template, drone = component.drone ?? DEFAULT_DRONE) {
  const type = component.type;
  const base = normalizeComponent({ type });
  const settings = withoutOwn(type, template.settings);
  // Un campo que esta versión no conoce puede ser del sitio: se queda.
  const kept = Object.fromEntries(Object.entries(component).filter(([key]) => isOwn(type, key) || !(key in base || key in settings)));
  const next = normalizeComponent(structuredClone({ ...settings, ...kept, roofAltitude: null }));
  // Las alturas de la plantilla se cuentan desde el techo de este sitio, salvo que siga el terreno.
  const roof = RoofAltitude.of(component);
  if (roof !== null && !TerrainFollow.follows(next)) {
    const aim = next.poiAltitude;
    RoofAltitude.set(next, roof);
    if (Number.isFinite(aim)) RoofAltitude.write(next, "poiAltitude", aim);
    next.roofFrom = component.roofFrom ?? null;
  }
  const interval = type === "map" || type === "corridor" ? "minPhotoInterval" : type === "orbit" || type === "waypoints" ? "photoInterval" : null;
  if (interval) next[interval] = switchedInterval(next[interval], next.photoSize, next.photoSize, template.drone ?? DEFAULT_DRONE, drone);
  // La velocidad de un hyperlapse sale del tamaño de este componente, no del de la plantilla.
  return Hyperlapse.secondsOf(next) === null ? next : Hyperlapse.apply(Object.assign(next, { drone: droneOf(drone).key }));
}

/** Cuántos ajustes son distintos entre los dos componentes. */
export function changedSettings(before, after) {
  const a = settingsOf(before);
  const b = settingsOf(after);
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((key) => JSON.stringify(a[key]) !== JSON.stringify(b[key])).length;
}

/** "60 m · 80 % · 70 % · fotos de 48 MP": la altura, el traslape o la velocidad y la captura. */
export function templateSummary(template) {
  const c = normalizeComponent({ ...template.settings, type: template.type });
  if (!isKnown(c)) return "";
  const range = (from, to) => (to !== null && to !== undefined && to !== from ? `${num(from)} → ${num(to)} m` : `${num(from)} m`);
  const trim = (value) => num(value, value % 1 ? 1 : 0);
  const speed = () => `${trim(Math.round(c.speed * KMH * 10) / 10)} km/h`;
  const overlap = (front, side) => `${num(front)} % · ${num(side)} %`;
  const gap = (front, side) => `${num(front, 1)} × ${num(side, 1)} m`;
  const parts = [c.type === "orbit" || c.type === "facade" ? range(c.altitude, c.finalAltitude) : `${num(c.altitude)} m`];
  if (TerrainFollow.follows(c)) parts[0] += " sobre el suelo";
  if (c.type === "map") parts.push(c.spacing === "distance" ? gap(c.frontDistance, c.sideDistance) : overlap(c.frontOverlap, c.sideOverlap));
  if (c.type === "corridor") parts.push(overlap(c.frontOverlap, c.sideOverlap));
  if (c.type === "facade") parts.push(c.spacing === "distance" ? gap(c.horizontalDistance, c.verticalDistance) : overlap(c.horizontalOverlap, c.verticalOverlap));
  const hyperlapse = Hyperlapse.short(c);
  if (c.type === "orbit") parts.push(`radio ${num(c.radius)} m`);
  if ((c.type === "orbit" || c.type === "waypoints") && !hyperlapse) parts.push(speed());
  if (c.type === "photo") parts.push(`cámara ${num(c.gimbalPitch)}°`);
  if (c.type === "pano") parts.push(PANO_TYPES.find(([key]) => key === c.panoType)[1]);
  if (c.type === "commands") {
    parts.push(`${c.commands.length} ${c.commands.length === 1 ? "comando" : "comandos"}`);
  } else if (hyperlapse) {
    parts.push(hyperlapse);
  } else if (c.captureMode === "photo") {
    parts.push(`fotos de ${photoSizeLabel(template.drone ?? DEFAULT_DRONE, c.photoSize)}`);
  } else {
    parts.push(c.captureMode === "video" ? CAPTURE_MODES.find(([key]) => key === "video")[1].toLowerCase() : "sin fotos");
  }
  return parts.join(" · ");
}

// ---- La lista ----
//
// Cada función devuelve una lista nueva. `updatedAt` nunca vuelve atrás: con el reloj de un aparato
// atrasado, su cambio no perdería contra lo que ya había.

export const cleanTemplateName = cleanFolder;

const alive = (item) => item.deleted !== true;
const stamp = (item, now) => Math.max(now, item.updatedAt + 1);

/** Las plantillas de ese tipo, en orden alfabético. */
export const templatesOf = (items, type) => items.filter((item) => alive(item) && item.type === type).sort((a, b) => compareNames(a.name, b.name) || (a.id < b.id ? -1 : 1));

/** La que usan los componentes nuevos de ese tipo, o null. */
export const defaultTemplate = (items, type) => items.find((item) => alive(item) && item.type === type && item.default === true) ?? null;

/** La de ese tipo que ya se llama así, sin distinguir acentos ni mayúsculas. */
export const templateNamed = (items, type, name, exceptId = null) =>
  templatesOf(items, type).find((item) => item.id !== exceptId && plain(item.name) === plain(cleanTemplateName(name))) ?? null;

const change = (items, id, now, edit) => items.map((item) => (item.id === id && alive(item) ? { ...edit(item), updatedAt: stamp(item, now) } : item));

/** El dron solo se guarda si no es el Mini 4 Pro, como en la misión. */
function droneField(drone) {
  const { key } = droneOf(drone);
  return key === DEFAULT_DRONE ? {} : { drone: key };
}

/** Guarda los ajustes del componente con ese nombre; si ya hay una así, le cambia los ajustes. */
export function saveTemplate(items, component, name, drone = component.drone, now = Date.now()) {
  const existing = templateNamed(items, component.type, name);
  if (existing) return updateTemplate(items, existing.id, component, drone, now);
  const item = { id: uuid(), name: cleanTemplateName(name), type: component.type, updatedAt: now, ...droneField(drone), settings: settingsOf(component) };
  return [...items, item];
}

/** Le cambia los ajustes por los del componente. */
export function updateTemplate(items, id, component, drone = component.drone, now = Date.now()) {
  return change(items, id, now, ({ drone: _, ...item }) => ({ ...item, ...droneField(drone), settings: settingsOf(component) }));
}

export function renameTemplate(items, id, text, now = Date.now()) {
  const name = cleanTemplateName(text);
  return name ? change(items, id, now, (item) => ({ ...item, name })) : items;
}

/** Queda solo la marca de borrada, para que los otros aparatos también la borren. */
export function deleteTemplate(items, id, now = Date.now()) {
  return change(items, id, now, ({ name, type }) => ({ id, name, type, deleted: true, settings: {} }));
}

/** «Usar en los nuevos»: solo una por tipo. */
export function setDefaultTemplate(items, id, on, now = Date.now()) {
  const type = items.find((item) => item.id === id)?.type;
  return items.map((item) => {
    if (!alive(item) || item.type !== type) return item;
    const { default: was, ...rest } = item;
    if (item.id === id) return { ...rest, ...(on ? { default: true } : {}), updatedAt: stamp(item, now) };
    // A la que deja de serlo apenas se le mueve la hora: si en otro aparato la editaron, gana eso.
    return on && was === true ? { ...rest, updatedAt: item.updatedAt + 1 } : item;
  });
}

// ---- Juntar y sincronizar ----

/** De dos «Usar en los nuevos» del mismo tipo queda la más nueva. */
function oneDefault(items) {
  const winners = new Map();
  for (const item of items) {
    if (!alive(item) || item.default !== true) continue;
    const best = winners.get(item.type);
    if (!best || item.updatedAt > best.updatedAt || (item.updatedAt === best.updatedAt && item.id < best.id)) winners.set(item.type, item);
  }
  return items.map((item) => {
    if (item.default !== true || winners.get(item.type) === item) return item;
    const { default: _, ...rest } = item;
    return rest;
  });
}

/**
 * Junta las de aquí con las de GitHub por `id`: gana la más nueva y, a igualdad, la de GitHub. Las
 * marcas de borradas de hace más de 180 días se quitan.
 */
export function mergeTemplates(local, remote, now = Date.now()) {
  const byId = new Map(remote.map((item) => [item.id, item]));
  for (const item of local) {
    const other = byId.get(item.id);
    if (!other || item.updatedAt > other.updatedAt) byId.set(item.id, item);
  }
  return oneDefault([...byId.values()].filter((item) => alive(item) || item.updatedAt > now - TOMBSTONE_DAYS * DAY_MS));
}

/** Si `merged` tiene algo que en GitHub falta o está distinto. */
function needsUpload(merged, remote) {
  const byId = new Map(remote.map((item) => [item.id, item]));
  return merged.some((item) => {
    const other = byId.get(item.id);
    // Una borrada que GitHub nunca tuvo no hay que contársela.
    if (!other) return alive(item);
    return other.updatedAt !== item.updatedAt || (other.default === true) !== (item.default === true);
  });
}

/** Lo que se sube: sin lo que es de este navegador. */
export const libraryText = (items) => `${JSON.stringify({ version: VERSION, items }, null, 2)}\n`;

/**
 * Lee el documento de las plantillas y devuelve sus elementos. Null si está dañado; un elemento que
 * no se entiende se salta. Los de un tipo que esta versión no conoce se guardan tal cual.
 */
export function readLibrary(text) {
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    return null;
  }
  if (!json || typeof json !== "object" || !Array.isArray(json.items)) return null;
  const byId = new Map();
  for (const raw of json.items) {
    if (!raw || typeof raw !== "object" || typeof raw.id !== "string" || !raw.id || typeof raw.type !== "string" || !raw.type) continue;
    const settings = raw.settings && typeof raw.settings === "object" && !Array.isArray(raw.settings) ? raw.settings : null;
    if (!settings && raw.deleted !== true) continue;
    const item = { ...raw, name: cleanTemplateName(raw.name) ?? "Plantilla", updatedAt: raw.updatedAt > 0 && raw.updatedAt <= LAST_TIME ? Math.trunc(raw.updatedAt) : 0, settings: settings ?? {} };
    if (item.default !== true) delete item.default;
    if (item.deleted !== true) delete item.deleted;
    const other = byId.get(item.id);
    if (!other || item.updatedAt > other.updatedAt) byId.set(item.id, item);
  }
  return oneDefault([...byId.values()]);
}

/** Si lo escribió una versión más nueva, con un formato que esta no conoce. */
function isNewer(text) {
  try {
    return JSON.parse(text).version > VERSION;
  } catch {
    return false;
  }
}

/**
 * Las plantillas de este navegador: `read()` da { items, sha, dirty } y `write(doc)` lo guarda. `sha`
 * es la versión de GitHub que ya está junta aquí; `dirty`, que falta subir algo.
 */
export function templateStore(storage, key) {
  let memory = null;
  return {
    read() {
      const text = storage.get(key) ?? memory;
      if (!text) return { items: [], sha: null, dirty: false };
      const { sha, dirty } = (() => {
        try {
          return JSON.parse(text) ?? {};
        } catch {
          return {};
        }
      })();
      const items = readLibrary(text);
      // Dañado aquí: se vuelve a bajar todo de GitHub.
      if (!items) return { items: [], sha: null, dirty: false };
      return { items, sha: typeof sha === "string" && sha ? sha : null, dirty: dirty === true };
    },
    write({ items, sha, dirty }) {
      memory = JSON.stringify({ version: VERSION, items, sha, dirty });
      storage.set(key, memory);
    },
    /** Cambia la lista con `edit(items)`; queda por subir. */
    edit(edit) {
      const doc = this.read();
      const items = edit(doc.items);
      this.write({ ...doc, items, dirty: true });
      return items;
    },
  };
}

/**
 * Junta las plantillas de aquí con las de GitHub. `sync`: { readTemplates(known), saveTemplates(text,
 * sha) } (GitHubSync). Si alguien subió entre medio, baja y junta otra vez, una sola vez. Lanza un
 * error si no se pudo; lo de aquí queda guardado y pendiente.
 */
export async function syncTemplates(sync, store, now = Date.now()) {
  for (let attempt = 0; ; attempt++) {
    const remote = await sync.readTemplates(store.read().sha);
    // Se lee después de bajar: mientras tanto se pudo cambiar algo aquí.
    const local = store.read();
    let items = local.items;
    let upload = local.dirty;
    if (remote.text !== undefined) {
      if (remote.text && isNewer(remote.text)) throw new Error("Las plantillas en GitHub son de una versión más nueva.");
      const theirs = remote.sha === null ? [] : remote.text === null ? null : readLibrary(remote.text);
      // Un archivo dañado no borra nada: se arregla con lo que hay aquí (el viejo queda en el historial).
      if (theirs === null && !items.some(alive)) throw new Error("El archivo de plantillas en GitHub está dañado.");
      items = mergeTemplates(items, theirs ?? [], now);
      upload = theirs === null || needsUpload(items, theirs);
      store.write({ items, sha: remote.sha, dirty: upload });
    }
    if (!upload) return;
    try {
      const text = libraryText(items);
      const sha = await sync.saveTemplates(text, remote.sha);
      const latest = store.read();
      store.write({ items: latest.items, sha, dirty: libraryText(latest.items) !== text });
      return;
    } catch (error) {
      if (attempt > 0 || (error.status !== 409 && error.status !== 422)) throw error;
    }
  }
}
