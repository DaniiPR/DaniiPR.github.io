// «Fotos de un punto»: se toca el modelo y salen los recortes de las fotos que mejor lo ven. Al tocar uno, la foto entera, para acercarse.
import { cropOf, photosSeeing, WIDE } from "./point-photos.js?v=20261229d";

/** Cuántas fotos se abren a la vez: cada una de 48 MP ocupa como 200 MB abierta. */
const TOGETHER = 3;
const SIDE = 260;
const RING = "#ffcd44";

/** `$`: busca por id. `long(m)`: una medida en metros o en pies; `far(m)`: lo mismo, sin decimales. */
export function createPointPanel({ $, long, far }) {
  let turn = 0;
  let big = null;

  /** Busca y enseña. `job`: el de photos-model.js; `clear(desde)`: ver photosSeeing. */
  async function show(job, point, normal, clear) {
    const mine = ++turn;
    const found = photosSeeing(job, point, normal, clear);
    $("spot-note").textContent = found.length
      ? (found.length === 1 ? "Una foto ve" : found.length + " fotos ven") + ` este punto. Cada recorte mide ${long(WIDE)}. Toca uno para ver la foto entera.`
      : "Ninguna foto ve este punto de frente. Toca otro.";
    const cards = found.map((one) => {
      const card = document.createElement("button");
      card.type = "button";
      card.className = "modelo-shot";
      const text = document.createElement("span");
      text.textContent = `${(100 / one.scale).toFixed(1)} cm por píxel, a ${far(one.away)}`;
      card.append(document.createElement("i"), text);
      card.title = job.files[one.i].name;
      card.addEventListener("click", () => enlarge(job.files[one.i], one));
      return card;
    });
    $("spot-shots").replaceChildren(...cards);
    $("spot-shots").scrollLeft = 0;
    let next = 0;
    const work = async () => {
      while (next < found.length && mine === turn) {
        const k = next++;
        try {
          const canvas = await cropOf(job.files[found[k].i], found[k], SIDE);
          if (mine === turn) cards[k].firstElementChild.replaceWith(canvas);
        } catch (error) {
          console.warn("No se pudo abrir la foto:", error);
          cards[k].remove();
        }
      }
    };
    await Promise.all(Array.from({ length: TOGETHER }, work));
  }

  /** La foto entera, con el punto marcado: se acerca con la rueda o los dedos y se mueve arrastrando. */
  async function enlarge(file, at) {
    const box = $("photo-view");
    const canvas = $("photo-canvas");
    box.hidden = false;
    $("photo-name").textContent = file.name;
    $("photo-close").focus();
    const bitmap = await createImageBitmap(file, { imageOrientation: "none" });
    if (box.hidden) return bitmap.close();
    big?.bitmap.close();
    big = { bitmap, at, k: 0, x: at.x, y: at.y };
    const fit = () => Math.min(canvas.clientWidth / bitmap.width, canvas.clientHeight / bitmap.height);
    big.fit = fit;
    // Al abrir, unos 5 metros alrededor del punto.
    big.k = Math.max(fit(), Math.min(4, canvas.clientHeight / (5 * at.scale)));
    draw();
  }

  function draw() {
    if (!big) return;
    const canvas = $("photo-canvas");
    const ratio = Math.min(2, devicePixelRatio || 1);
    const [w, h] = [canvas.clientWidth, canvas.clientHeight];
    canvas.width = Math.round(w * ratio);
    canvas.height = Math.round(h * ratio);
    const to = canvas.getContext("2d");
    to.scale(ratio, ratio);
    const { bitmap, at, k, x, y } = big;
    to.imageSmoothingEnabled = k < 3;
    to.imageSmoothingQuality = "high";
    to.drawImage(bitmap, w / 2 - x * k, h / 2 - y * k, bitmap.width * k, bitmap.height * k);
    to.strokeStyle = RING;
    to.lineWidth = 2.5;
    to.shadowColor = "rgba(0, 0, 0, 0.7)";
    to.shadowBlur = 4;
    to.beginPath();
    to.arc(w / 2 + (at.x - x) * k, h / 2 + (at.y - y) * k, Math.max(12, 0.12 * at.scale * k), 0, 2 * Math.PI);
    to.stroke();
  }

  /** Acerca `by` veces, dejando quieto el sitio (px, py) de la pantalla, medido desde el centro. */
  function zoom(by, px = 0, py = 0) {
    if (!big) return;
    const k = Math.min(12, Math.max(big.fit(), big.k * by));
    big.x += px / big.k - px / k;
    big.y += py / big.k - py / k;
    big.k = k;
    hold();
  }
  function hold() {
    big.x = Math.min(big.bitmap.width, Math.max(0, big.x));
    big.y = Math.min(big.bitmap.height, Math.max(0, big.y));
    draw();
  }

  function shut() {
    $("photo-view").hidden = true;
    big?.bitmap.close();
    big = null;
  }

  const canvas = $("photo-canvas");
  const fingers = new Map();
  const fromMiddle = (e) => {
    const r = canvas.getBoundingClientRect();
    return [e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2];
  };
  canvas.addEventListener("wheel", (e) => {
    e.preventDefault();
    zoom(1.0015 ** -e.deltaY, ...fromMiddle(e));
  }, { passive: false });
  canvas.addEventListener("pointerdown", (e) => {
    canvas.setPointerCapture(e.pointerId);
    fingers.set(e.pointerId, fromMiddle(e));
  });
  canvas.addEventListener("pointermove", (e) => {
    const was = fingers.get(e.pointerId);
    if (!was || !big) return;
    const now = fromMiddle(e);
    const other = [...fingers].find(([id]) => id !== e.pointerId)?.[1];
    if (other) {
      const [before, after] = [was, now].map((p) => Math.hypot(p[0] - other[0], p[1] - other[1]));
      zoom(after / Math.max(1, before), (now[0] + other[0]) / 2, (now[1] + other[1]) / 2);
    } else {
      big.x -= (now[0] - was[0]) / big.k;
      big.y -= (now[1] - was[1]) / big.k;
      hold();
    }
    fingers.set(e.pointerId, now);
  });
  for (const type of ["pointerup", "pointercancel"]) canvas.addEventListener(type, (e) => fingers.delete(e.pointerId));
  new ResizeObserver(draw).observe(canvas);
  $("photo-close").addEventListener("click", shut);
  $("photo-in").addEventListener("click", () => zoom(1.5));
  $("photo-out").addEventListener("click", () => zoom(1 / 1.5));
  addEventListener("keydown", (e) => e.key === "Escape" && !$("photo-view").hidden && shut());

  return {
    show,
    /** Deja de buscar y limpia lo que había. */
    clear() {
      turn += 1;
      $("spot-shots").replaceChildren();
      $("spot-note").textContent = "Toca el modelo donde quieras ver las fotos originales.";
      shut();
    },
  };
}
