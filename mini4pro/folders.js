// Carpetas de misiones. Una carpeta es solo una etiqueta en cada misión (`folder`): así se sincroniza
// sola y borrar una carpeta nunca borra misiones. Igual que Folders.kt en el teléfono.

export const MAX_NAME = 60;

/** El texto sin acentos ni mayúsculas, para buscar y ordenar. */
export const plain = (text) =>
  String(text ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

/** Si `texts` tiene todas las palabras de `query`, sin distinguir acentos ni mayúsculas. */
export function matchesWords(query, ...texts) {
  const haystack = plain(texts.join(" "));
  return plain(query)
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => haystack.includes(word));
}

/** Un nombre escrito a mano: sin espacios de más y corto. Null si queda vacío. */
export function cleanFolder(text) {
  if (typeof text !== "string") return null;
  let name = text.normalize("NFC").replace(/\s+/g, " ").trim().slice(0, MAX_NAME);
  // Un emoji cortado por la mitad se quita entero.
  if (/[\ud800-\udbff]$/.test(name)) name = name.slice(0, -1);
  return name.trim() || null;
}

/** Orden alfabético sin acentos ni mayúsculas, el mismo en la web y en el teléfono. */
export function compareNames(a, b) {
  const x = plain(a);
  const y = plain(b);
  if (x !== y) return x < y ? -1 : 1;
  return a === b ? 0 : a < b ? -1 : 1;
}

/** Las carpetas que usan esas misiones, en orden. */
export const foldersOf = (plans) => [...new Set(plans.map((plan) => plan.folder).filter(Boolean))].sort(compareNames);

/** La carpeta con ese nombre: la que ya existe si solo cambia en acentos o mayúsculas. */
export function folderNamed(text, folders) {
  const name = cleanFolder(text);
  if (name === null) return null;
  return folders.find((folder) => folder === name) ?? folders.find((folder) => plain(folder) === plain(name)) ?? name;
}

/**
 * Las misiones por carpeta: [{ folder, plans }], cada grupo en el orden en que llegaron. Las que no
 * tienen carpeta van primero (ahí nacen las nuevas) y después las carpetas en orden alfabético.
 */
export function groupByFolder(plans) {
  const loose = plans.filter((plan) => !plan.folder);
  const groups = foldersOf(plans).map((folder) => ({ folder, plans: plans.filter((plan) => plan.folder === folder) }));
  return loose.length ? [{ folder: null, plans: loose }, ...groups] : groups;
}

// ---- Mover una misión ----
//
// Moverla cambia `updatedAt` (la sincronización lo usa para saber qué copia gana), pero no es una
// edición: `folderMove` recuerda cuándo se movió y de cuándo era la última edición de verdad. Vale
// solo mientras `at` sea igual a `updatedAt`, así cualquier edición posterior lo anula sola.

/** El `folderMove` de la misión si todavía vale, o null. */
export function folderMoveOf(plan) {
  const move = plan.folderMove;
  if (!move || !Number.isFinite(move.at) || !Number.isFinite(move.editedAt)) return null;
  return move.at === plan.updatedAt && move.editedAt <= move.at ? { at: move.at, editedAt: move.editedAt } : null;
}

/** La hora más lejana que entiende una fecha (ms): una así o más allá viene de un archivo dañado. */
export const LAST_TIME = 8.64e15;

/** Cuándo se editó por última vez, sin contar que se haya movido de carpeta. */
export const editedAt = (plan) => folderMoveOf(plan)?.editedAt ?? plan.updatedAt;

/**
 * La hora de un cambio: nunca antes que la de lo que había, para que con el reloj de un aparato
 * atrasado el cambio no parezca más viejo que lo que cambia.
 */
export const stampAfter = (previous, now = Date.now()) => Math.max(now, (Number.isFinite(previous) ? previous : 0) + 1);

/** La misión en otra carpeta (null = sin carpeta); la misma si ya estaba ahí. */
export function moveToFolder(plan, folder, now = Date.now()) {
  const next = cleanFolder(folder);
  if (next === (plan.folder ?? null)) return plan;
  const at = stampAfter(plan.updatedAt, now);
  return { ...plan, folder: next, updatedAt: at, folderMove: { at, editedAt: editedAt(plan) } };
}

/**
 * La misma misión cambiada en los dos lados: cuál queda. Gana la edición más reciente y, a igualdad,
 * la de GitHub. Si un lado solo la movió de carpeta, la carpeta sale de ese lado y lo demás de la
 * edición más reciente: ordenar las carpetas en la PC no pisa lo que se editó en el teléfono.
 */
export function reconcile(local, remote) {
  const movedHere = folderMoveOf(local) !== null;
  const movedThere = folderMoveOf(remote) !== null;
  const newest = local.updatedAt > remote.updatedAt ? local : remote;
  if (!movedHere && !movedThere) return newest;
  const content = editedAt(local) > editedAt(remote) ? local : remote;
  const folder = (movedHere && movedThere ? newest : movedHere ? local : remote).folder ?? null;
  // Una de las dos copias ya es lo que tiene que quedar. Si no, la mezcla lleva una hora más nueva
  // que las dos, para que ningún aparato se quede con la vieja.
  if ((content.folder ?? null) === folder && content === newest) return content;
  const at = Math.max(local.updatedAt, remote.updatedAt) + 1;
  return { ...content, folder, updatedAt: at, folderMove: { at, editedAt: editedAt(content) } };
}
