/**
 * La línea de tiempo de la vista previa del vuelo, como la de «Mission Preview» de Dronelink: una
 * fila por cosa (altura, vuelo, rumbo, cámara y fotos), todas sobre el mismo tiempo, con el momento
 * actual marcado de arriba a abajo. Se toca o se arrastra para ir a otro momento.
 *
 * Los bloques salen de FlightActions (planner.js); aquí solo se dibujan.
 */
import { formatDuration, num } from "./planner.js?v=20261225rdron";

const SVG = "http://www.w3.org/2000/svg";
/** Cada cuántos segundos puede ir una marca de la regla, y el sitio que necesita su texto. */
const TICKS = [5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600];
const TICK_PIXELS = 58;
/** Con todo el acercamiento, lo que se ve a la vez. */
const CLOSEST_SECONDS = 30;
const MOST_ZOOM = 40;

const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

const icon = (name) => {
  const svg = document.createElementNS(SVG, "svg");
  svg.append(document.createElementNS(SVG, "use"));
  svg.firstChild.setAttribute("href", `#${name}`);
  return svg;
};

/**
 * Dibuja la línea de tiempo en `root`. `describe` da el resumen de un componente, `clock` escribe
 * un momento y `seek` recibe el que se eligió.
 */
export function createTimeline(root, { describe, clock, seek }) {
  const names = el("div", "tl-names");
  const scroll = el("div", "tl-scroll");
  const content = el("div", "tl-content");
  const ruler = el("div", "tl-ruler");
  const cursor = el("div", "tl-cursor");
  Object.assign(content, { tabIndex: 0 });
  content.setAttribute("role", "slider");
  content.setAttribute("aria-label", "Momento del vuelo");
  content.setAttribute("aria-valuemin", "0");
  scroll.append(content);
  root.replaceChildren(names, scroll);

  const zoomBox = el("div", "tl-zoom");
  const zoomButton = (text, title, factor) => {
    const button = el("button", "", text);
    button.type = "button";
    button.title = title;
    button.setAttribute("aria-label", title);
    button.addEventListener("click", () => setZoom(zoom * factor, cursorX()));
    zoomBox.append(button);
    return button;
  };
  const zoomOut = zoomButton("−", "Alejar la línea de tiempo", 1 / 2);
  const zoomIn = zoomButton("+", "Acercar la línea de tiempo (Ctrl y la rueda)", 2);
  names.append(zoomBox);

  let actions = null;
  let graph = null;
  let time = 0;
  let zoom = 1;
  /** Las filas con sus bloques, para marcar el que está pasando. */
  let rows = [];

  const row = (name, className, blocks = []) => {
    names.append(el("div", `tl-name ${className}`, name));
    const line = el("div", `tl-row ${className}`);
    line.append(...blocks.map((block) => block.node));
    content.append(line);
    if (blocks.length) rows.push({ blocks, now: -1 });
    return line;
  };

  /** Un bloque de `t0` a `t1`. El texto se queda a la vista aunque el bloque empiece más atrás. */
  const block = ({ t0, t1 }, className, title, ...inside) => {
    const node = el("div", `tl-block ${className}`);
    node.style.left = `${(100 * t0) / actions.duration}%`;
    node.style.width = `${(100 * (t1 - t0)) / actions.duration}%`;
    node.title = `${title}\n${clock(t0)} – ${clock(t1)} (${formatDuration(t1 - t0)})`;
    const label = el("span", "tl-label");
    label.append(...inside);
    node.append(label);
    return { t0, t1, node };
  };

  function draw(profile, highest) {
    names.replaceChildren(zoomBox);
    content.replaceChildren(ruler);
    rows = [];

    row("Altura", "altitude").append(profile);
    names.lastChild.append(el("small", "", `hasta ${highest}`));

    row(
      "Vuelo",
      "motion",
      actions.motion.map((m) => {
        const climbs = Math.round(m.from) !== Math.round(m.to) ? `${num(m.from)} → ${num(m.to)} m` : `${num(m.to)} m`;
        const detail = m.kind === "transit" || m.of ? climbs : describe(m.component);
        // De «2. Órbita», en un bloque angosto queda el número.
        const number = m.kind === "route" && !m.of ? m.label.match(/^\d+/)?.[0] : null;
        return block(m, m.kind, [m.of, m.label, detail].filter(Boolean).join(" · "), ...(number ? [el("i", "", number)] : []), el("b", "", m.label), el("small", "", detail));
      }),
    );

    row(
      "Rumbo",
      "heading",
      actions.heading.map((h) => {
        const arrow = icon(h.kind === "sweep" ? "i-orbit" : "i-heading");
        if (h.to !== undefined) arrow.style.transform = `rotate(${h.to.toFixed(0)}deg)`;
        return block(h, h.kind, h.kind === "hold" ? `Mira al ${h.label}` : h.label, arrow, el("span", "", h.label));
      }),
    );

    row(
      "Cámara",
      "gimbal",
      actions.gimbal.map((g) => block(g, g.steady ? "hold" : "turn", `Cámara ${g.label}`, el("span", "", g.label))),
    );

    const captures = row(
      "Fotos",
      "captures",
      actions.captures.map((c) => block(c, c.kind, c.label, icon(c.kind === "video" ? "i-video" : "i-camera"), el("span", "", c.label))),
    );
    if (actions.shots.length) {
      // Todas las fotos en un solo trazo: pueden ser miles.
      const ticks = document.createElementNS(SVG, "svg");
      ticks.setAttribute("class", "tl-shots");
      ticks.setAttribute("viewBox", `0 0 ${actions.duration} 1`);
      ticks.setAttribute("preserveAspectRatio", "none");
      const path = document.createElementNS(SVG, "path");
      path.setAttribute("d", actions.shots.map((t) => `M${t.toFixed(2)},0V1`).join(""));
      ticks.append(path);
      captures.append(ticks);
    }
    content.append(cursor);
    content.setAttribute("aria-valuemax", String(Math.round(actions.duration)));
  }

  function drawRuler() {
    const width = scroll.clientWidth * zoom;
    if (!actions || !width) return;
    const step = TICKS.find((s) => (width * s) / actions.duration >= TICK_PIXELS) ?? TICKS.at(-1);
    const marks = [];
    for (let t = 0; t < actions.duration; t += step) {
      // La última marca, si no le cabe el texto, no se escribe.
      const mark = el("span", "", (width * (actions.duration - t)) / actions.duration > 36 ? clock(t) : "");
      mark.style.left = `${(100 * t) / actions.duration}%`;
      marks.push(mark);
    }
    ruler.replaceChildren(...marks);
  }

  const mostZoom = () => Math.min(MOST_ZOOM, Math.max(1, actions.duration / CLOSEST_SECONDS));
  /** Dónde cae el momento actual dentro de lo que se ve, en píxeles. */
  const cursorX = () => (time / actions.duration) * scroll.clientWidth * zoom - scroll.scrollLeft;

  /** Acerca o aleja dejando quieto lo que está en `x` (píxeles desde el borde de lo que se ve). */
  function setZoom(value, x) {
    const width = scroll.clientWidth;
    const at = Math.min(width, Math.max(0, x));
    const held = (scroll.scrollLeft + at) / (width * zoom);
    zoom = Math.min(mostZoom(), Math.max(1, value));
    content.style.width = `${zoom * 100}%`;
    scroll.scrollLeft = held * width * zoom - at;
    zoomOut.disabled = zoom <= 1;
    zoomIn.disabled = zoom >= mostZoom();
    drawRuler();
  }

  const pick = (event) => {
    const box = content.getBoundingClientRect();
    seek(Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)) * actions.duration);
  };
  content.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || !actions) return;
    content.setPointerCapture(event.pointerId);
    pick(event);
  });
  content.addEventListener("pointermove", (event) => {
    if (content.hasPointerCapture(event.pointerId)) pick(event);
  });
  content.addEventListener("keydown", (event) => {
    const step = event.shiftKey ? 10 : 1;
    const to = { ArrowLeft: time - step, ArrowRight: time + step, Home: 0, End: actions?.duration }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    seek(Math.min(actions.duration, Math.max(0, to)));
  });
  scroll.addEventListener(
    "wheel",
    (event) => {
      if (!actions) return;
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        setZoom(zoom * 2 ** (-event.deltaY / 200), event.clientX - scroll.getBoundingClientRect().left);
      } else if (zoom > 1 && !event.deltaX) {
        event.preventDefault();
        scroll.scrollLeft += event.deltaY;
      }
    },
    { passive: false },
  );
  new ResizeObserver(drawRuler).observe(scroll);

  return {
    /** Empieza con las acciones de otro vuelo; `profile` es la gráfica de altura, que llega a `highest`. */
    show(next, profile, highest) {
      actions = next;
      graph = profile;
      time = 0;
      draw(profile, highest);
      setZoom(1, 0);
    },
    /** Pone la marca en `t` y resalta lo que está pasando. Con `follow`, la mantiene a la vista. */
    at(t, follow = false) {
      time = t;
      const done = `${((100 * t) / actions.duration).toFixed(3)}%`;
      // Mide todo el ancho: moverla así no obliga a acomodar los bloques en cada cuadro.
      cursor.style.transform = `translateX(${done})`;
      graph.style.setProperty("--done", done);
      content.setAttribute("aria-valuenow", String(Math.round(t)));
      content.setAttribute("aria-valuetext", clock(t));
      for (const line of rows) {
        const now = line.blocks.findIndex((b) => t >= b.t0 && (t < b.t1 || (b.t1 >= actions.duration && t <= b.t1)));
        if (now === line.now) continue;
        line.blocks[line.now]?.node.classList.remove("now");
        line.blocks[now]?.node.classList.add("now");
        line.now = now;
      }
      if (!follow || zoom <= 1) return;
      const x = cursorX();
      const width = scroll.clientWidth;
      if (x < 0 || x > width * 0.9) scroll.scrollLeft += x - width * 0.2;
    },
  };
}
