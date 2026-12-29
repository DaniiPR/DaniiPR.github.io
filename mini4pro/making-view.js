// Lo que se ve mientras se hace el modelo: primero el vuelo, con cada foto en su sitio, que se enciende al mirarla y se une a las que ven
// lo mismo; y en cuanto están alineadas, la nube de puntos en 3D, que se puede girar.
import { EVERYTHING } from "./cloud-area.js?v=20261229g";

/** Lo que mide una foto en el dibujo, al lado de la distancia entre dos vecinas. */
const CARD = 0.42;

/** La distancia típica de una foto a la más cercana (m). */
export function spacingOf(photos) {
  const near = photos.map((p) => Math.min(...photos.map((q) => (q === p ? Infinity : Math.hypot(p.x - q.x, p.y - q.y)))));
  const known = near.filter((d) => Number.isFinite(d) && d > 0.01).sort((a, b) => a - b);
  return known[known.length >> 1] ?? 5;
}

/** De metros a píxeles para que quepan todas, con el norte arriba: {k, at([x, y])}. */
export function fitting(photos, w, h, margin) {
  const [xs, ys] = [photos.map((p) => p.x), photos.map((p) => p.y)];
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const k = Math.min((w - 2 * margin) / Math.max(1, x1 - x0), (h - 2 * margin) / Math.max(1, y1 - y0));
  return { k, at: ({ x, y }) => [w / 2 + (x - (x0 + x1) / 2) * k, h / 2 - (y - (y0 + y1) / 2) * k] };
}

export function createMakingView(box) {
  const canvas = document.createElement("canvas");
  box.prepend(canvas);
  let photos = [];
  let read = new Set();
  let pairs = [];
  let spacing = 5;
  let frame = 0;
  let cloud = null;
  let gone = false;

  function draw() {
    frame = 0;
    const [w, h, ratio] = [box.clientWidth, box.clientHeight, Math.min(2, devicePixelRatio || 1)];
    if (!w || !h || cloud) return;
    canvas.width = Math.round(w * ratio);
    canvas.height = Math.round(h * ratio);
    const to = canvas.getContext("2d");
    to.scale(ratio, ratio);
    if (!photos.length) return;
    const { k, at } = fitting(photos, w, h, Math.min(w, h) * 0.16);
    const size = Math.max(7, Math.min(46, spacing * k * CARD * 2));
    to.strokeStyle = "rgba(127, 212, 255, 0.22)";
    to.lineWidth = 1;
    to.beginPath();
    for (const [a, b] of pairs) {
      to.moveTo(...at(photos[a]));
      to.lineTo(...at(photos[b]));
    }
    to.stroke();
    photos.forEach((p, i) => {
      to.save();
      to.translate(...at(p));
      to.rotate((p.yaw * Math.PI) / 180);
      to.fillStyle = read.has(i) ? "rgba(98, 184, 255, 0.85)" : "rgba(255, 255, 255, 0.07)";
      to.strokeStyle = read.has(i) ? "#cfeaff" : "rgba(255, 255, 255, 0.35)";
      to.beginPath();
      to.roundRect(-size / 2, (-size * 3) / 8, size, (size * 3) / 4, size / 9);
      to.fill();
      to.stroke();
      to.restore();
    });
  }
  const again = () => !gone && (frame ||= requestAnimationFrame(draw));
  const watcher = new ResizeObserver(again);
  watcher.observe(box);

  /** Los puntos en 3D, con las cámaras. Si este navegador no puede, se queda el dibujo del vuelo. */
  async function show3d(job) {
    try {
      const { createCloudPicker } = await import("./cloud-pick.js?v=20261229g");
      if (gone || cloud) return;
      cloud = createCloudPicker(box, { onArea() {} });
      canvas.hidden = true;
      cloud.show(job, EVERYTHING);
      cloud.fromSide();
    } catch (error) {
      console.warn("No se pudo dibujar la nube:", error);
      cloud = null;
      canvas.hidden = false;
    }
  }

  return {
    /** `what`: lo que trae cada aviso de modelFromPhotos. */
    tell(what) {
      if (what.photos) {
        photos = what.photos;
        read = new Set();
        pairs = [];
        spacing = spacingOf(photos);
      }
      if (what.read !== undefined) read.add(what.read);
      if (what.pair) pairs.push(what.pair);
      if (what.job) show3d(what.job);
      else again();
    },
    dispose() {
      gone = true;
      cancelAnimationFrame(frame);
      watcher.disconnect();
      cloud?.dispose();
      canvas.remove();
    },
  };
}
