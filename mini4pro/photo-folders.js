// Las fotos escogidas para hacer un modelo, juntas por carpeta. Sin DOM.

/** Primero por carpeta y después por nombre: así las capturas de un video quedan en su orden aunque haya varias carpetas. */
export const inOrder = (items) =>
  [...items].sort((a, b) => a.folder.localeCompare(b.folder, "en", { numeric: true }) || a.file.name.localeCompare(b.file.name, "en", { numeric: true }));

/** La carpeta de un archivo escogido con «Carpeta»; "" si se escogió suelto. */
export const folderOf = (file) => (file.webkitRelativePath ?? "").split("/").slice(0, -1).join("/");

/** Las carpetas de `items` ([{file, folder}]) con cuántas fotos trae cada una: [{folder, name, count}]. El nombre es el más corto que no se repite. */
export function foldersOf(items) {
  const count = new Map();
  for (const { folder } of inOrder(items)) count.set(folder, (count.get(folder) ?? 0) + 1);
  const all = [...count.keys()];
  return all.map((folder) => {
    const parts = folder.split("/");
    let n = 1;
    const tail = (path) => path.split("/").slice(-n).join("/");
    while (n < parts.length && all.some((other) => other !== folder && tail(other) === tail(folder))) n += 1;
    return { folder, name: folder ? tail(folder) : "Fotos sueltas", count: count.get(folder) };
  });
}
