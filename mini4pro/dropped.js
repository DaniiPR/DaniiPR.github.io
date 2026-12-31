// Los archivos que se sueltan en la página, también los de las carpetas y las de adentro.

/** Lo que hay en una entrada, archivo o carpeta: [{file, folder}]. */
async function filesUnder(entry, folder = "") {
  if (entry.isFile) return [{ file: await new Promise((ok, no) => entry.file(ok, no)), folder }];
  const out = [];
  const reader = entry.createReader();
  // Cada llamada da hasta 100: hay que pedir hasta que no quede nada.
  for (;;) {
    const batch = await new Promise((ok, no) => reader.readEntries(ok, no));
    if (!batch.length) return out;
    for (const e of batch) out.push(...(await filesUnder(e, folder ? folder + "/" + entry.name : entry.name)));
  }
}

const loose = (transfer) => [...(transfer?.files ?? [])].map((file) => ({ file, folder: "" }));

/** Todos los archivos de un `DataTransfer` con su carpeta: [{file, folder}]. Hay que llamarla dentro del evento: después el navegador ya no los da. */
export async function droppedFiles(transfer) {
  const entries = [...(transfer?.items ?? [])].map((i) => i.webkitGetAsEntry?.()).filter(Boolean);
  if (!entries.length) return loose(transfer);
  const out = [];
  for (const e of entries) out.push(...(await filesUnder(e)));
  return out;
}

/**
 * Las carpetas soltadas, para poder recordarlas, y aparte los archivos que no vienen en una de ellas: {folders, items: [{file, folder, source}]},
 * con `source` para volver a leer el archivo otro día. Donde el navegador no deja recordarlas, todo sale en `items` sin `source`. También hay
 * que llamarla dentro del evento.
 */
export async function droppedFolders(transfer) {
  const parts = [...(transfer?.items ?? [])]
    .map((item) => {
      const entry = item.webkitGetAsEntry?.();
      return entry && { entry, handle: item.getAsFileSystemHandle?.() };
    })
    .filter(Boolean);
  if (!parts.length) return { folders: [], items: loose(transfer) };
  const folders = [];
  const items = [];
  for (const { entry, handle } of parts) {
    const kept = await Promise.resolve(handle).catch(() => null);
    if (kept?.kind === "directory") folders.push(kept);
    else items.push(...(await filesUnder(entry)).map((item) => (kept ? { ...item, source: kept } : item)));
  }
  return { folders, items };
}
