// La ventana de una foto en la página de blancos: acercarse, marcar un blanco a mano o mover el centro de uno
// leído. Los píxeles que se guardan son los de la foto original, no los de la pantalla.
import { centerNear, codeOf, detectTargets } from "./cct.js?v=20261226a";
import { targetPath } from "./gcp-photos.js?v=20261226b";
import { cropAround, openPhoto } from "./photo-pixels.js?v=20261226b";

const $ = (id) => document.getElementById(id);
/** Ancho de la copia pequeña con que se dibuja la foto entera: mover 48 MP en cada cuadro es lento. */
const PREVIEW = 2048;
/** Lado del pedazo de foto donde se busca el círculo al tocar (px). */
const SNAP_AREA = 640;
const MARK = "#ffd60a";
/** Los sitios posibles, del color con que la nube dibuja las cámaras sin GPS. */
const GUESS = "#ff7ac6";

/**
 * `page`: lo que la ventana necesita de la página: photos(), readingsOf(foto), possibleIn(foto) (los sitios
 * posibles de los blancos que no se han marcado: [{target, x, y}]), nameOf(número), options(), save(foto, lectura), remove(id) y toast(texto).
 */
export function createViewer(page) {
  const dialog = $("viewer");
  const canvas = $("viewer-canvas");
  const ctx = canvas.getContext("2d");
  /** La foto abierta, con su copia pequeña. */
  let shown = null;
  /** Lo que se está marcando: {id, target, x, y, center, ring, axes} o null. */
  let draft = null;
  let view = { scale: 1, x: 0, y: 0 };
  /** Cada foto que se abre tiene su turno: si se pide otra antes de que termine, la vieja se descarta. */
  let turn = 0;

  // ---------- Abrir y cerrar ----------

  async function open(photo, mark = null) {
    if (!photo) return;
    const mine = ++turn;
    release();
    draft = null;
    $("viewer-name").textContent = photo.name;
    if (!dialog.open) dialog.showModal();
    refresh();
    draw();
    hint("Abriendo la foto…");
    let pixels;
    try {
      pixels = await openPhoto(photo.file);
      const small = pixels.width > PREVIEW ? await createImageBitmap(pixels.source, { resizeWidth: PREVIEW, resizeHeight: Math.round((PREVIEW * pixels.height) / pixels.width), resizeQuality: "medium" }) : null;
      if (mine !== turn) {
        pixels.close();
        small?.close();
        return;
      }
      shown = { photo, pixels, small };
    } catch {
      if (mine === turn) hint("No se pudo abrir esta foto.");
      return;
    }
    if (mark) {
      draft = { id: mark.id, target: mark.target, x: mark.x, y: mark.y, center: mark.center, ring: mark.ring, axes: mark.axes };
      focus(mark.x, mark.y, 14 * (mark.center?.a ?? 8));
    } else fit();
    refresh();
    draw();
    canvas.focus();
  }

  function release() {
    shown?.pixels.close();
    shown?.small?.close();
    shown = null;
  }

  dialog.addEventListener("close", () => {
    turn++;
    release();
    draft = null;
  });

  function step(by) {
    const photos = page.photos();
    const i = photos.findIndex((p) => p === shown?.photo);
    if (i >= 0) open(photos[(i + by + photos.length) % photos.length]);
  }
  $("viewer-prev").addEventListener("click", () => step(-1));
  $("viewer-next").addEventListener("click", () => step(1));

  // ---------- Dibujar ----------

  const box = () => ({ w: canvas.clientWidth, h: canvas.clientHeight });
  const toScreen = (x, y) => [(x - view.x) * view.scale, (y - view.y) * view.scale];
  const toPhoto = (sx, sy) => [sx / view.scale + view.x, sy / view.scale + view.y];

  function fit() {
    const { w, h } = box();
    const { width, height } = shown.pixels;
    const scale = Math.min(w / width, h / height);
    view = { scale, x: width / 2 - w / 2 / scale, y: height / 2 - h / 2 / scale };
  }

  /** Acerca la foto a un punto, con [reach] píxeles de la foto a lo alto de la ventana. */
  function focus(x, y, reach) {
    const { w, h } = box();
    const scale = h / reach;
    view = { scale, x: x - w / 2 / scale, y: y - h / 2 / scale };
  }

  function draw() {
    const { w, h } = box();
    const dpr = devicePixelRatio || 1;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    if (!shown) return;
    const { pixels, small } = shown;
    // De cerca se ven los píxeles de verdad, sin suavizar: así se juzga dónde cae el centro.
    ctx.imageSmoothingEnabled = view.scale < 4;
    ctx.imageSmoothingQuality = "medium";
    if (small && view.scale * dpr * pixels.width < PREVIEW * 1.5) {
      const [x, y] = toScreen(0, 0);
      ctx.drawImage(small, x, y, pixels.width * view.scale, pixels.height * view.scale);
    } else {
      const x0 = Math.max(0, Math.floor(view.x));
      const y0 = Math.max(0, Math.floor(view.y));
      const x1 = Math.min(pixels.width, Math.ceil(view.x + w / view.scale));
      const y1 = Math.min(pixels.height, Math.ceil(view.y + h / view.scale));
      const [x, y] = toScreen(x0, y0);
      if (x1 > x0 && y1 > y0) ctx.drawImage(pixels.source, x0, y0, x1 - x0, y1 - y0, x, y, (x1 - x0) * view.scale, (y1 - y0) * view.scale);
    }
    for (const r of page.readingsOf(shown.photo)) if (r.id !== draft?.id) mark(r, r.target, "#ffffff");
    for (const m of page.possibleIn(shown.photo)) if (m.target !== draft?.target) guess(m);
    if (draft) mark(draft, draft.target, MARK);
  }

  /** Una línea clara con orilla oscura: se ve sobre el papel y sobre la tinta. */
  function stroke(color) {
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = "rgba(0, 0, 0, 0.6)";
    ctx.stroke();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = color;
    ctx.stroke();
  }

  function label(text, x, y, color) {
    ctx.font = "600 13px Inter, system-ui, sans-serif";
    ctx.lineWidth = 4;
    ctx.lineJoin = "round";
    ctx.strokeStyle = "rgba(0, 0, 0, 0.75)";
    ctx.strokeText(text, x, y);
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
  }

  function mark({ x, y, center }, target, color) {
    const [sx, sy] = toScreen(x, y);
    const a = Math.max(9, (center?.a ?? 0) * view.scale);
    const b = Math.max(9, (center?.b ?? 0) * view.scale);
    const arm = Math.min(16, Math.max(6, b * 0.7));
    ctx.beginPath();
    ctx.moveTo(sx - arm, sy);
    ctx.lineTo(sx + arm, sy);
    ctx.moveTo(sx, sy - arm);
    ctx.lineTo(sx, sy + arm);
    if (center) {
      ctx.moveTo(sx + a * Math.cos(center.angle), sy + a * Math.sin(center.angle));
      ctx.ellipse(sx, sy, a, b, center.angle, 0, Math.PI * 2);
    }
    stroke(color);
    if (target) label(String(target), sx + a + 6, sy - 6, color);
  }

  /** Un sitio posible: un círculo a rayas, para que no parezca una lectura. */
  function guess({ x, y, target }) {
    const [sx, sy] = toScreen(x, y);
    ctx.beginPath();
    ctx.arc(sx, sy, 14, 0, Math.PI * 2);
    ctx.setLineDash([5, 4]);
    stroke(GUESS);
    ctx.setLineDash([]);
    label(`${target}`, sx + 20, sy - 6, GUESS);
  }

  new ResizeObserver(() => dialog.open && draw()).observe(canvas);

  // ---------- Barra de abajo ----------

  const hint = (text) => {
    $("viewer-hint").textContent = text;
    $("viewer-hint").hidden = !text;
  };

  function refresh(note = "") {
    const input = $("viewer-target");
    const target = draft?.target ?? null;
    const typed = document.activeElement === input;
    if (!typed) input.value = target ?? "";
    input.disabled = !draft;
    const valid = codeOf(target) !== null;
    $("viewer-drawing").innerHTML = valid ? `<path d="${targetPath(target, 1, { clockwise: page.options().clockwise })}" />` : "";
    $("viewer-save").disabled = !draft || !valid;
    $("viewer-remove").hidden = !draft?.id;
    $("viewer-title").textContent = !draft ? "Toca el centro de un blanco" : valid ? (page.nameOf(target) ?? "Sin coordenadas") : "Escribe el número del blanco";
    $("viewer-info").textContent = draft ? note || `Píxel ${draft.x.toFixed(2)}, ${draft.y.toFixed(2)}` : "Rueda para acercar, arrastra para mover.";
    if (shown) hint(draft ? "Toca otro sitio para mover el centro. Con las flechas se mueve de a poco." : "");
  }

  $("viewer-target").addEventListener("input", (event) => {
    if (!draft) return;
    draft.target = event.target.value === "" ? null : Number(event.target.value);
    draft.axes = null;
    refresh();
    draw();
  });

  $("viewer-remove").addEventListener("click", () => {
    if (!draft?.id) return;
    const { id } = draft;
    dialog.close();
    page.remove(id);
  });

  $("viewer-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!draft || !shown || codeOf(draft.target) === null) return;
    const { photo, pixels } = shown;
    const twin = page.readingsOf(photo).find((r) => r.target === draft.target && r.id !== draft.id);
    if (twin) {
      refresh(`El ${draft.target} ya está marcado en esta foto. Quita aquel primero.`);
      return;
    }
    const saved = { ...draft, crop: await cropAround(pixels, draft) };
    dialog.close();
    page.save(photo, saved);
  });

  // ---------- Marcar ----------

  /** Pone el centro donde se tocó; con «Pegar», en el centro del círculo que haya ahí. */
  async function place(x, y) {
    const { pixels, photo } = shown;
    if (x < 0 || y < 0 || x > pixels.width || y > pixels.height) return;
    // Tocar uno ya marcado lo escoge en vez de poner otro.
    const same = page.readingsOf(photo).find((r) => r.id !== draft?.id && Math.hypot(r.x - x, r.y - y) < Math.max(r.center?.a ?? 0, 10 / view.scale));
    if (same) {
      draft = { ...same };
      refresh();
      draw();
      return;
    }
    // Tocar un sitio posible lo propone tal cual, ya con su número.
    const near = page.possibleIn(photo).find((m) => m.target !== draft?.target && Math.hypot(m.x - x, m.y - y) < 14 / view.scale);
    if (near && !draft) {
      draft = { id: null, target: near.target, x: near.x, y: near.y, center: null, ring: null, axes: null };
      refresh();
      draw();
      return;
    }
    const mine = turn;
    const before = draft ?? { id: null, target: null };
    draft = { ...before, x, y, center: null, ring: null, axes: null };
    let note = "";
    if ($("viewer-snap").checked) {
      const seen = await look(pixels, x, y);
      if (mine !== turn || !shown) return;
      if (seen) {
        Object.assign(draft, { x: seen.x, y: seen.y, center: seen.center });
        if (seen.target) {
          if (before.target === null) draft.target = seen.target;
          else if (before.target !== seen.target) note = `Aquí se lee el ${seen.target}, no el ${before.target}. Mira cuál es.`;
          if (draft.target === seen.target) Object.assign(draft, { ring: seen.ring, axes: seen.axes });
        }
      } else note = "No hay un círculo claro ahí: el centro quedó donde tocaste.";
    }
    refresh(note);
    draw();
    if (draft.target === null) $("viewer-target").focus();
  }

  /** Lo que hay alrededor de un punto: el blanco leído, o solo el círculo, o null. */
  async function look(pixels, x, y) {
    const w = Math.min(SNAP_AREA, pixels.width);
    const h = Math.min(SNAP_AREA, pixels.height);
    const x0 = Math.round(Math.min(Math.max(0, x - w / 2), pixels.width - w));
    const y0 = Math.round(Math.min(Math.max(0, y - h / 2), pixels.height - h));
    const gray = await pixels.gray(x0, y0, w, h);
    const options = page.options();
    const read = detectTargets(gray, w, h, options).find((r) => Math.hypot(r.x + x0 - x, r.y + y0 - y) < 1.5 * r.center.a + 3);
    const found = read ?? centerNear(gray, w, h, x - x0, y - y0, options);
    return found && { ...found, x: found.x + x0, y: found.y + y0 };
  }

  // ---------- Ratón y teclas ----------

  const fingers = new Map();
  let moved = 0;
  const at = (event) => {
    const r = canvas.getBoundingClientRect();
    return [event.clientX - r.left, event.clientY - r.top];
  };

  function zoomAt(sx, sy, factor) {
    if (!shown) return;
    const { w } = box();
    const least = Math.min(w / shown.pixels.width, box().h / shown.pixels.height) * 0.8;
    const scale = Math.min(60, Math.max(least, view.scale * factor));
    const [x, y] = toPhoto(sx, sy);
    view = { scale, x: x - sx / scale, y: y - sy / scale };
    draw();
  }

  canvas.addEventListener("wheel", (event) => {
    event.preventDefault();
    zoomAt(...at(event), Math.exp(-event.deltaY * (event.deltaMode ? 0.05 : 0.0018)));
  }, { passive: false });

  canvas.addEventListener("pointerdown", (event) => {
    canvas.setPointerCapture(event.pointerId);
    if (!fingers.size) moved = 0;
    fingers.set(event.pointerId, at(event));
  });
  canvas.addEventListener("pointermove", (event) => {
    const last = fingers.get(event.pointerId);
    if (!last || !shown) return;
    const now = at(event);
    if (fingers.size === 1) {
      moved += Math.hypot(now[0] - last[0], now[1] - last[1]);
      // Un temblor al tocar no mueve la foto.
      if (moved < 4) return;
      view.x -= (now[0] - last[0]) / view.scale;
      view.y -= (now[1] - last[1]) / view.scale;
      fingers.set(event.pointerId, now);
      draw();
      return;
    }
    // Dos dedos: acercar o alejar.
    moved = Infinity;
    const [other] = [...fingers].filter(([id]) => id !== event.pointerId).map(([, p]) => p);
    const before = Math.hypot(last[0] - other[0], last[1] - other[1]);
    const after = Math.hypot(now[0] - other[0], now[1] - other[1]);
    fingers.set(event.pointerId, now);
    if (before > 0) zoomAt((now[0] + other[0]) / 2, (now[1] + other[1]) / 2, after / before);
  });
  canvas.addEventListener("pointerup", (event) => {
    if (!fingers.delete(event.pointerId) || fingers.size || !shown || moved >= 4) return;
    place(...toPhoto(...at(event)));
  });
  canvas.addEventListener("pointercancel", (event) => fingers.delete(event.pointerId));

  canvas.addEventListener("keydown", (event) => {
    const by = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    if (event.key === "Enter") {
      event.preventDefault();
      $("viewer-form").requestSubmit();
    } else if (event.key === "+" || event.key === "=") zoomAt(box().w / 2, box().h / 2, 1.3);
    else if (event.key === "-") zoomAt(box().w / 2, box().h / 2, 1 / 1.3);
    else if (by && draft) {
      event.preventDefault();
      const size = event.shiftKey ? 1 : 0.1;
      draft.x += by[0] * size;
      draft.y += by[1] * size;
      refresh();
      draw();
    }
  });

  return { open };
}
