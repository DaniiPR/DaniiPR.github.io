// Los archivos que se sueltan en la página, también los de las carpetas y las de adentro.

/** Todos los archivos de un `DataTransfer`. Hay que llamarla dentro del evento: después el navegador ya no los da. */
export async function droppedFiles(transfer) {
  const entries = [...(transfer?.items ?? [])].map((i) => i.webkitGetAsEntry?.()).filter(Boolean);
  if (!entries.length) return [...(transfer?.files ?? [])];
  const out = [];
  const walk = async (entry) => {
    if (entry.isFile) {
      out.push(await new Promise((ok, no) => entry.file(ok, no)));
      return;
    }
    const reader = entry.createReader();
    // Cada llamada da hasta 100: hay que pedir hasta que no quede nada.
    for (;;) {
      const batch = await new Promise((ok, no) => reader.readEntries(ok, no));
      if (!batch.length) return;
      for (const e of batch) await walk(e);
    }
  };
  for (const e of entries) await walk(e);
  return out;
}
