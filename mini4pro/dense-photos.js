// Las fotos, abiertas por adelantado y entre varios hilos. Un hilo solo las abre casi una a una: con cuatro tardan la mitad.

const here = (file) => createImageBitmap(file, { colorSpaceConversion: "none", imageOrientation: "none" });

/** Los hilos que abren fotos: {open(file) → ImageBitmap, stop()}. Si un hilo no puede, la foto se abre aquí mismo. */
export function createOpeners(threads = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 4) >> 1))) {
  const workers = [];
  let next = 0;
  let stopped = false;
  const start = () => {
    const waiting = new Map();
    const settle = (id, bitmap) => {
      const job = waiting.get(id);
      waiting.delete(id);
      job?.ok(bitmap ?? here(job.file));
    };
    const worker = new Worker(new URL("./dense-open.js?v=20261229d", import.meta.url), { type: "module" });
    const one = { worker, waiting, broken: false };
    worker.onmessage = ({ data }) => settle(data.id, data.bitmap);
    worker.onerror = (event) => {
      event.preventDefault();
      one.broken = true;
      for (const id of [...waiting.keys()]) settle(id);
    };
    return one;
  };
  const open = (file) => {
    const id = next;
    next += 1;
    const one = (workers[id % threads] ??= start());
    if (one.broken || stopped) return here(file);
    return new Promise((ok) => {
      one.waiting.set(id, { ok, file });
      one.worker.postMessage({ id, file });
    });
  };
  const stop = () => {
    stopped = true;
    for (const { worker } of workers) worker?.terminate();
  };
  return { open, stop };
}

/** Va abriendo fotos por adelantado, de a pocas para no llenar la memoria, y las entrega en orden: `use(bitmap, i)`. */
export async function eachPhoto(files, size, open, use) {
  // Cada foto abierta ocupa 4 bytes por píxel: las que quepan en un 4 % de la memoria.
  const ahead = Math.max(2, Math.min(12, Math.floor(((navigator.deviceMemory || 4) * 4e7) / (size[0] * size[1] * 4))));
  const waiting = files.slice(0, ahead).map(open);
  for (let i = 0; i < files.length; i += 1) {
    const bitmap = await waiting[i];
    waiting[i] = null;
    if (i + ahead < files.length) waiting[i + ahead] = open(files[i + ahead]);
    use(bitmap, i);
    bitmap.close();
  }
}

/**
 * En qué orden abrir las fotos para poder medir cuanto antes, y cuándo se puede medir cada una. `group(i)`: la foto i y las que la
 * acompañan. Da {line: las fotos en el orden de abrirlas, turns: [[cuántas tienen que estar abiertas, i], ...] en el orden de medirlas}.
 */
export function openingOrder(use, group) {
  const line = [...new Set(use.flatMap(group))];
  const at = new Map(line.map((i, k) => [i, k + 1]));
  const turns = use.map((i) => [Math.max(...group(i).map((j) => at.get(j))), i]).sort((a, b) => a[0] - b[0]);
  return { line, turns };
}
