// El informe de la misión en páginas tamaño carta: del JSON de MissionReport a la vista previa que se
// imprime o se guarda como PDF. La usan la web (report-app.js) y la app (en un WebView,
// assets/report/): este archivo y report.css son los mismos en los dos repositorios y no dependen de
// ninguno. Todo lo que viene de la misión se pone como texto, nunca como HTML.

const SVG = "http://www.w3.org/2000/svg";
const TILE = 256;
/** Si las letras o los mosaicos no llegan en este tiempo se sigue sin ellos (ms). */
const FONTS_WAIT = 3000;
const TILES_WAIT = 15000;
/** Un mosaico que falla se cambia por el de más lejos, hasta estos niveles. */
const TILE_LEVELS = 3;
/** El mapa nunca enseña menos que esto de lado (m): una foto sola no se ve pegada al suelo. */
const MIN_SPAN = 60;
/** Lo que se deja libre alrededor del dibujo y en la franja de abajo (px). */
const SIDE = 30;
const STRIP = 50;
/** El mapa de la primera página no baja de esta altura (px). */
const MIN_MAP = 310;
/** Con más puntos de control que estos, la tabla va en dos columnas. */
const TWO_COLUMNS = 12;
const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const COLORS = { route: "#1a63d0", dark: "#111827", zone: "#b91c1c", exclusion: "#9a3412", flown: "#1a63d0", missed: "#d11a1a", ground: "#8a7a63" };

// ---- Piezas ----

/** Un elemento con su clase y lo que lleva dentro; los textos entran como texto. */
function h(tag, className, ...children) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  el.append(...children.flat().filter((child) => child !== null && child !== undefined && child !== false));
  return el;
}

function s(tag, attributes = {}, ...children) {
  const el = document.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(attributes)) el.setAttribute(key, value);
  // La página que lo abre puede tener sus propias medidas para los dibujos: aquí mandan estas.
  if (tag === "svg") Object.assign(el.style, { width: `${attributes.width}px`, height: `${attributes.height}px` });
  el.append(...children.flat().filter((child) => child !== null && child !== undefined));
  return el;
}

const px = (value) => Math.round(value * 10) / 10;
const line = (points) => `M${points.map(([x, y]) => `${px(x)} ${px(y)}`).join("L")}`;
const short = (text, max) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

// ---- Textos ----

function num(value, decimals = 0) {
  const [whole, rest] = Math.abs(value).toFixed(decimals).split(".");
  const text = whole.replace(/\B(?=(\d{3})+$)/g, ",") + (rest ? `.${rest}` : "");
  return value < 0 && /[1-9]/.test(text) ? `−${text}` : text;
}

/** "30" o "8 a 70". */
function rangeText([low, high], decimals = 0) {
  const [a, b] = [num(low, decimals), num(high, decimals)];
  return a === b ? a : `${a} a ${b}`;
}

const dayText = (ms) => {
  const date = new Date(ms);
  return `${date.getDate()} de ${MONTHS[date.getMonth()]} de ${date.getFullYear()}`;
};

const hourText = (ms) => {
  const date = new Date(ms);
  return `${date.getHours() % 12 || 12}:${String(date.getMinutes()).padStart(2, "0")} ${date.getHours() < 12 ? "a. m." : "p. m."}`;
};

/** "45 s", "12 min" o "1 h 5 min". */
function timeText(seconds) {
  if (seconds < 60) return `${num(seconds)} s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ""}`;
}

const lengthText = (meters) => (meters >= 1000 ? `${num(meters / 1000, 2)} km` : `${num(meters)} m`);

/** El espacio en la tarjeta, hacia arriba: es para que no falte. */
function spaceText(bytes) {
  const gb = bytes / 1e9;
  if (gb <= 0) return null;
  if (gb < 1) return "1 GB";
  return gb < 10 ? `${num(Math.ceil(gb * 2) / 2, (Math.ceil(gb * 2) / 2) % 1 ? 1 : 0)} GB` : `${num(Math.ceil(gb))} GB`;
}

// ---- El mapa ----

/** Dónde queda un punto en el mundo de Mercator, de 0 a 1. */
function world([lat, lon]) {
  const a = (Math.min(85, Math.max(-85, lat)) * Math.PI) / 180;
  return [(lon + 180) / 360, (1 - Math.log(Math.tan(a) + 1 / Math.cos(a)) / Math.PI) / 2];
}

/** Los rectángulos ya ocupados del mapa, para que los letreros no se encimen. */
class Room {
  constructor(width, height) {
    Object.assign(this, { width, height, taken: [] });
  }

  free({ x, y, w, h: tall }) {
    if (x < 2 || y < 2 || x + w > this.width - 2 || y + tall > this.height - 2) return false;
    return !this.taken.some((r) => x < r.x + r.w && x + w > r.x && y < r.y + r.h && y + tall > r.y);
  }

  take(rect) {
    this.taken.push(rect);
  }
}

let patterns = 0;

/**
 * El mapa de la misión, o el de lo volado con `flown`. Los mosaicos los da `imagery(z, x, y)`; sin
 * ellos queda el dibujo. Da {svg, legend, loaded (promesa)}.
 */
function drawMap(report, width, height, { imagery, maxImageryZoom = 19, credit = "", flown = null }) {
  const { map } = report;
  const id = `rp${++patterns}`;
  const everything = [
    ...map.routes.flatMap((route) => route.points),
    ...map.transits.flat(),
    ...map.shapes.flatMap((shape) => shape.points),
    ...(map.takeoff ? [map.takeoff] : []),
    ...(flown ? flown.track : []),
  ];
  const spots = everything.map(world);
  const xs = spots.map((p) => p[0]);
  const ys = spots.map((p) => p[1]);
  const [west, east, north, south] = [xs, ys].flatMap((values) => [values.reduce((a, b) => Math.min(a, b)), values.reduce((a, b) => Math.max(a, b))]);
  const [cx, cy] = [(west + east) / 2, (north + south) / 2];
  const latitude = everything.reduce((sum, p) => sum + p[0], 0) / everything.length;
  /** Cuánto mide el mundo de lado a esta latitud, en metros. */
  const around = 2 * Math.PI * 6378137 * Math.cos((latitude * Math.PI) / 180);
  const least = MIN_SPAN / around;
  const scale = Math.min((width - 2 * SIDE) / Math.max(east - west, least), (height - SIDE - STRIP) / Math.max(south - north, least));
  // Abajo queda una franja libre para la escala, el norte y el crédito: nada del dibujo cae debajo.
  const middle = (height - STRIP + SIDE) / 2;
  const at = (point) => {
    const [x, y] = world(point);
    return [(x - cx) * scale + width / 2, (y - cy) * scale + middle];
  };

  const svg = s("svg", { class: "rp-map", viewBox: `0 0 ${width} ${height}`, width, height, role: "img", "aria-label": flown ? "Mapa de lo volado" : "Mapa de la misión" });
  svg.append(
    s(
      "defs",
      {},
      s("pattern", { id: `${id}-zone`, width: 7, height: 7, patternUnits: "userSpaceOnUse", patternTransform: "rotate(45)" }, s("rect", { width: 7, height: 7, fill: "#fff", "fill-opacity": 0.35 }), s("rect", { width: 2.2, height: 7, fill: COLORS.zone })),
      s(
        "pattern",
        { id: `${id}-exclusion`, width: 7, height: 7, patternUnits: "userSpaceOnUse" },
        s("rect", { width: 7, height: 7, fill: "#fff", "fill-opacity": 0.35 }),
        s("circle", { cx: 3.5, cy: 3.5, r: 1.3, fill: COLORS.exclusion }),
      ),
    ),
    s("rect", { width, height, fill: "#eef1f5" }),
  );

  // La foto de fondo, aclarada para que el dibujo se lea también en blanco y negro.
  const photo = s("g", { class: "rp-photo" });
  svg.append(photo);
  const loads = [];
  if (imagery) {
    const z = Math.min(maxImageryZoom, Math.max(1, Math.floor(Math.log2(scale / TILE) + 1)));
    const count = 2 ** z;
    const size = scale / count;
    const first = [Math.floor((cx - width / 2 / scale) * count), Math.floor((cy - middle / scale) * count)];
    const last = [Math.floor((cx + width / 2 / scale) * count), Math.floor((cy + (height - middle) / scale) * count)];
    for (let y = Math.max(0, first[1]); y <= Math.min(count - 1, last[1]); y++) {
      for (let x = first[0]; x <= last[0]; x++) {
        const left = (x / count - cx) * scale + width / 2;
        const top = (y / count - cy) * scale + middle;
        loads.push(drawTile(photo, imagery, z, ((x % count) + count) % count, y, left, top, size));
      }
    }
  }
  const veil = s("rect", { width, height, fill: "#fff", "fill-opacity": 0 });
  svg.append(veil);

  const legend = [];
  const has = (type) => map.shapes.filter((shape) => shape.type === type);
  const outline = (points, attributes) => svg.append(s("path", { d: `${line(points.map(at))}Z`, "stroke-linejoin": "round", ...attributes }));
  for (const { points } of has("area")) {
    outline(points, { fill: "none", stroke: "#fff", "stroke-width": 3.4, "stroke-opacity": 0.8 });
    outline(points, { fill: "none", stroke: COLORS.dark, "stroke-width": 1.2 });
  }
  for (const { points } of has("exclusion")) outline(points, { fill: `url(#${id}-exclusion)`, stroke: COLORS.exclusion, "stroke-width": 1.6, "stroke-dasharray": "2 2.5" });
  for (const { points } of has("zone")) outline(points, { fill: `url(#${id}-zone)`, stroke: COLORS.zone, "stroke-width": 2 });
  for (const { points, closed } of has("wall")) {
    const d = line(points.map(at)) + (closed ? "Z" : "");
    svg.append(s("path", { d, fill: "none", stroke: "#fff", "stroke-width": 7, "stroke-linejoin": "round" }), s("path", { d, fill: "none", stroke: "#374151", "stroke-width": 4.5, "stroke-linejoin": "round" }));
  }

  // La ruta: más fina cuando las líneas quedan muy juntas.
  const paths = map.routes.map((route) => route.points.map(at)).filter((points) => points.length > 1);
  const drawn = paths.reduce((sum, points) => sum + points.slice(1).reduce((all, b, i) => all + Math.hypot(b[0] - points[i][0], b[1] - points[i][1]), 0), 0);
  const thick = Math.min(2.6, Math.max(1.1, (width * height) / Math.max(1, drawn) / 7));
  for (const transit of map.transits) {
    const d = line(transit.map(at));
    svg.append(s("path", { d, fill: "none", stroke: "#fff", "stroke-width": 3.2, "stroke-opacity": 0.75 }), s("path", { d, fill: "none", stroke: COLORS.dark, "stroke-width": 1.2, "stroke-dasharray": "5 4" }));
  }
  for (const points of paths) svg.append(s("path", { d: line(points), fill: "none", stroke: "#fff", "stroke-width": thick + 2.2, "stroke-opacity": 0.85, "stroke-linejoin": "round" }));
  if (flown) {
    for (const points of paths) svg.append(s("path", { d: line(points), fill: "none", stroke: COLORS.dark, "stroke-width": 1, "stroke-dasharray": "2 2" }));
    for (const missed of flown.missed) if (missed.length > 1) svg.append(s("path", { d: line(missed.map(at)), fill: "none", stroke: COLORS.missed, "stroke-width": 3.4, "stroke-dasharray": "7 3" }));
    const track = flown.track.map(at);
    if (track.length > 1) {
      svg.append(
        s("path", { d: line(track), fill: "none", stroke: "#fff", "stroke-width": 4, "stroke-opacity": 0.9, "stroke-linejoin": "round" }),
        s("path", { d: line(track), fill: "none", stroke: COLORS.flown, "stroke-width": 2.2, "stroke-linejoin": "round" }),
      );
    }
    legend.push(["planned", "Ruta planeada"], ["route", "Por donde voló"]);
    if (flown.missed.length) legend.push(["missed", "Lo que faltó"]);
  } else {
    for (const points of paths) svg.append(s("path", { d: line(points), fill: "none", stroke: COLORS.route, "stroke-width": thick, "stroke-linejoin": "round" }));
    svg.append(arrows(paths, thick));
    if (map.routes.length) legend.push(["route", "Ruta, con el número de cada componente"]);
  }
  if (map.transits.length && !flown) legend.push(["transit", "Ida, cambios y regreso"]);

  const room = new Room(width, height);
  room.take({ x: 0, y: height - 38, w: 180, h: 38 });
  for (const { points } of has("target")) {
    const [x, y] = at(points[0]);
    svg.append(s("path", { d: `M${px(x - 5)} ${px(y)}H${px(x + 5)}M${px(x)} ${px(y - 5)}V${px(y + 5)}`, stroke: "#fff", "stroke-width": 3.6 }), s("path", { d: `M${px(x - 5)} ${px(y)}H${px(x + 5)}M${px(x)} ${px(y - 5)}V${px(y + 5)}`, stroke: COLORS.dark, "stroke-width": 1.6 }));
  }

  // Los puntos de control, primero todos los símbolos y después los nombres que quepan.
  const controls = has("gcp").flatMap(({ points, names, checks }) => points.map((point, i) => ({ spot: at(point), name: names[i], check: checks[i] })));
  for (const { spot, check } of controls) {
    svg.append(controlMark(spot, check));
    room.take({ x: spot[0] - 6, y: spot[1] - 6, w: 12, h: 12 });
  }
  const home = map.takeoff && at(map.takeoff);
  if (home) {
    room.take({ x: home[0] - 10, y: home[1] - 10, w: 20, h: 20 });
    legend.push(["takeoff", "Despegue"]);
  }
  const numbers = [
    ...map.labels.map(({ text, position }) => ({ text, spot: at(position), color: COLORS.route })),
    ...has("zone").map(({ number, points }) => {
      const corners = points.map(at);
      const across = Math.max(...corners.map((p) => p[0])) - Math.min(...corners.map((p) => p[0]));
      // En una zona pequeña el número va al lado, para no taparla.
      return { text: String(number), spot: center(corners), color: COLORS.zone, beside: across < 30 };
    }),
  ];
  // Primero las rayas y después los números, para que ninguna raya tape el de otro componente.
  const marks = numbers.map(({ text, spot, color, beside }) => numberMark(room, text, spot, color, beside));
  svg.append(...marks.flatMap(({ leader }) => leader), ...(home ? [takeoffMark(...home)] : []), ...marks.flatMap(({ mark }) => mark));
  if (has("zone").length) legend.push(["zone", "Zona restringida"]);
  if (has("exclusion").length) legend.push(["exclusion", "Zona excluida"]);
  if (has("wall").length) legend.push(["wall", "Pared"]);

  let hidden = 0;
  for (const { spot, name } of controls) {
    const text = short(name, 18);
    const w = text.length * 5.6 + 8;
    const [x, y] = spot;
    const place = [[x + 5, y - 6], [x - w - 5, y - 6], [x - w / 2, y - 19], [x - w / 2, y + 7]].find(([left, top]) => room.free({ x: left, y: top, w, h: 12 }));
    if (!place) {
      hidden++;
      continue;
    }
    room.take({ x: place[0], y: place[1], w, h: 12 });
    svg.append(s("text", { x: px(place[0] + w / 2), y: px(place[1] + 9.4), class: "rp-map-name", "text-anchor": "middle" }, text));
  }
  if (controls.some(({ check }) => !check)) legend.push(["control", "Punto de control"]);
  if (controls.some(({ check }) => check)) legend.push(["check", "Punto de comprobación"]);

  svg.append(northMark(24, height - 22), scaleMark(48, height, scale / around));
  const creditText = s("text", { x: width - 6, y: height - 6, class: "rp-map-credit", "text-anchor": "end" }, credit);
  svg.append(s("rect", { x: 0.5, y: 0.5, width: width - 1, height: height - 1, fill: "none", stroke: "#9ca3af" }));

  const loaded = Promise.all(loads).then((results) => {
    // Sin ninguna foto el dibujo va sobre el fondo claro, sin aclararlo más y sin crédito.
    if (!results.some(Boolean)) return;
    veil.setAttribute("fill-opacity", 0.3);
    if (credit) svg.append(creditText);
  });
  return { svg, legend, hidden, loaded };
}

/** Un mosaico en su recuadro; si falla, el pedazo que le toca del de más lejos. Promesa: si salió alguno. */
function drawTile(group, imagery, z, x, y, left, top, size) {
  // Un pelo más grande, para que al imprimir no se vean las uniones.
  const box = s("svg", { x: left, y: top, width: size + 0.7, height: size + 0.7, viewBox: `0 0 ${TILE} ${TILE}`, preserveAspectRatio: "none" });
  const image = s("image", { preserveAspectRatio: "none" });
  box.append(image);
  group.append(box);
  return new Promise((resolve) => {
    let up = 0;
    const load = () => {
      const k = 2 ** up;
      const url = imagery(z - up, Math.floor(x / k), Math.floor(y / k));
      if (!url) return resolve(false);
      image.setAttribute("x", -(x % k) * TILE);
      image.setAttribute("y", -(y % k) * TILE);
      image.setAttribute("width", k * TILE);
      image.setAttribute("height", k * TILE);
      image.setAttribute("href", url);
    };
    image.addEventListener("load", () => resolve(true));
    image.addEventListener("error", () => {
      if (up < TILE_LEVELS && z - up > 1) {
        up++;
        load();
      } else {
        box.remove();
        resolve(false);
      }
    });
    load();
  });
}

/** Flechas a lo largo de la ruta: hacia dónde va. */
function arrows(paths, thick) {
  const every = 130;
  const size = 3.2 + thick * 1.3;
  const marks = [];
  for (const points of paths) {
    let left = every / 2;
    for (let i = 1; i < points.length; i++) {
      const [a, b] = [points[i - 1], points[i]];
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (left > length) {
        left -= length;
        continue;
      }
      // Una por tramo, a la mitad si es largo: así no caen en las esquinas.
      const f = length > every ? 0.5 : left / length;
      const angle = Math.atan2(b[1] - a[1], b[0] - a[0]);
      const tip = (along, side) => [a[0] + (b[0] - a[0]) * f + Math.cos(angle) * along - Math.sin(angle) * side, a[1] + (b[1] - a[1]) * f + Math.sin(angle) * along + Math.cos(angle) * side];
      marks.push(`${line([tip(size, 0), tip(-size * 0.7, size * 0.8), tip(-size * 0.7, -size * 0.8)])}Z`);
      left = every;
    }
  }
  return s("path", { d: marks.join(""), fill: COLORS.route, stroke: "#fff", "stroke-width": 0.9, "stroke-linejoin": "round" });
}

function center(points) {
  return [points.reduce((sum, p) => sum + p[0], 0) / points.length, points.reduce((sum, p) => sum + p[1], 0) / points.length];
}

/** Un número en su círculo ({mark}); si el sitio está ocupado, al lado con una raya hasta su punto ({leader}). */
function numberMark(room, text, [x, y], color, beside = false) {
  const half = 8 + (text.length - 1) * 3;
  const spots = beside ? [] : [[0, 0]];
  for (const ring of [22, 38, 56]) for (let k = 0; k < 8; k++) spots.push([ring * Math.cos((k * Math.PI) / 4 - Math.PI / 4), ring * Math.sin((k * Math.PI) / 4 - Math.PI / 4)]);
  const [dx, dy] = spots.find(([ox, oy]) => room.free({ x: x + ox - half - 1, y: y + oy - 9, w: 2 * half + 2, h: 18 })) ?? spots[0];
  const [cx, cy] = [x + dx, y + dy];
  room.take({ x: cx - half - 1, y: cy - 9, w: 2 * half + 2, h: 18 });
  const d = line([[x, y], [cx, cy]]);
  return {
    leader: dx || dy ? [s("path", { d, stroke: "#fff", "stroke-width": 3 }), s("path", { d, stroke: color, "stroke-width": 1.2 }), s("circle", { cx: px(x), cy: px(y), r: 2.4, fill: color, stroke: "#fff" })] : [],
    mark: [
      s("rect", { x: px(cx - half), y: px(cy - 8), width: 2 * half, height: 16, rx: 8, fill: color, stroke: "#fff", "stroke-width": 1.6 }),
      s("text", { x: px(cx), y: px(cy + 3.7), class: "rp-map-number", "text-anchor": "middle" }, text),
    ],
  };
}

/** De control: triángulo lleno. De comprobación: cuadro con cruz. Se distinguen sin colores. */
function controlMark([x, y], check) {
  if (!check) return s("path", { d: `M${px(x)} ${px(y - 6)}L${px(x + 5.8)} ${px(y + 4.4)}H${px(x - 5.8)}Z`, fill: "#ffd60a", stroke: COLORS.dark, "stroke-width": 1.4, "stroke-linejoin": "round" });
  return s(
    "g",
    {},
    s("rect", { x: px(x - 4.8), y: px(y - 4.8), width: 9.6, height: 9.6, fill: "#fff", stroke: COLORS.dark, "stroke-width": 1.4 }),
    s("path", { d: `M${px(x - 4.8)} ${px(y - 4.8)}l9.6 9.6m0 -9.6l-9.6 9.6`, stroke: COLORS.dark, "stroke-width": 1.1 }),
  );
}

const takeoffMark = (x, y) =>
  s("g", {}, s("circle", { cx: px(x), cy: px(y), r: 9, fill: COLORS.dark, stroke: "#fff", "stroke-width": 1.8 }), s("text", { x: px(x), y: px(y + 4), class: "rp-map-number", "text-anchor": "middle" }, "H"));

const northMark = (x, y) =>
  s(
    "g",
    {},
    s("circle", { cx: x, cy: y, r: 16, fill: "#fff", "fill-opacity": 0.92, stroke: "#9ca3af", "stroke-width": 0.8 }),
    s("path", { d: `M${x} ${y - 13}L${x + 4.6} ${y - 1.5}H${x - 4.6}Z`, fill: COLORS.dark }),
    s("text", { x, y: y + 10.5, class: "rp-map-north", "text-anchor": "middle" }, "N"),
  );

/** La escala: un número redondo de metros que quepa en unos 110 px. `perMeter`: px por metro. */
function scaleMark(left, height, perMeter) {
  const most = 110 / perMeter;
  const ten = 10 ** Math.floor(Math.log10(most));
  const meters = [5, 2, 1].map((k) => k * ten).find((value) => value <= most) ?? ten;
  const w = meters * perMeter;
  const [x, y] = [left + 7, height - 14];
  return s(
    "g",
    {},
    s("rect", { x: left, y: height - 34, width: px(w + 14), height: 24, rx: 4, fill: "#fff", "fill-opacity": 0.92 }),
    s("rect", { x, y: y - 3, width: px(w / 2), height: 4, fill: COLORS.dark, stroke: COLORS.dark, "stroke-width": 0.8 }),
    s("rect", { x: px(x + w / 2), y: y - 3, width: px(w / 2), height: 4, fill: "#fff", stroke: COLORS.dark, "stroke-width": 0.8 }),
    s("text", { x: px(x + w / 2), y: y - 6.5, class: "rp-map-scale", "text-anchor": "middle" }, meters >= 1000 ? `${num(meters / 1000)} km` : `${num(meters)} m`),
  );
}

/** Los símbolos del mapa con lo que quieren decir. */
function legendOf({ legend, hidden }, where = "") {
  const symbol = (kind) => {
    const svg = s("svg", { width: 24, height: 14, viewBox: "0 0 24 14" });
    const stroke = (attributes) => s("path", { d: "M1 7H23", fill: "none", ...attributes });
    if (kind === "route") svg.append(stroke({ stroke: COLORS.route, "stroke-width": 2.6 }));
    else if (kind === "transit") svg.append(stroke({ stroke: COLORS.dark, "stroke-width": 1.4, "stroke-dasharray": "5 4" }));
    else if (kind === "planned") svg.append(stroke({ stroke: COLORS.dark, "stroke-width": 1.2, "stroke-dasharray": "2 2" }));
    else if (kind === "missed") svg.append(stroke({ stroke: COLORS.missed, "stroke-width": 3.4, "stroke-dasharray": "7 3" }));
    else if (kind === "wall") svg.append(stroke({ stroke: "#374151", "stroke-width": 4.5 }));
    else if (kind === "takeoff") svg.append(s("circle", { cx: 12, cy: 7, r: 6.6, fill: COLORS.dark }), s("text", { x: 12, y: 10.4, class: "rp-map-number", "text-anchor": "middle" }, "H"));
    else if (kind === "control" || kind === "check") svg.append(controlMark([12, 7], kind === "check"));
    else {
      const color = COLORS[kind];
      svg.append(s("rect", { x: 3, y: 1.5, width: 18, height: 11, fill: "#fff", stroke: color, "stroke-width": 1.6, ...(kind === "exclusion" ? { "stroke-dasharray": "2 2.5" } : {}) }));
      if (kind === "zone") svg.append(s("path", { d: "M4 11L12 2M9 12L18 2M15 12L20.5 5", stroke: color, "stroke-width": 1.6 }));
      else svg.append(...[7, 12, 17].flatMap((cx) => [4.8, 9.2].map((cy) => s("circle", { cx, cy, r: 1.2, fill: color }))));
    }
    return svg;
  };
  return h(
    "div",
    "rp-legend",
    legend.map(([kind, text]) => h("span", "", symbol(kind), text)),
    hidden ? h("span", "rp-quiet", `Los nombres que no caben ${where}`) : null,
  );
}

// ---- La gráfica de altura ----

function drawProfile(profile, width, height) {
  const box = { left: 40, right: 8, top: 24, bottom: 30 };
  const { samples, seconds, marks } = profile;
  const known = samples.flatMap(([, altitude, ground]) => [altitude, ground]).filter((value) => value !== null);
  if (!known.length) return null;
  const low = Math.min(0, ...known);
  const high = Math.max(10, ...known);
  const nice = (span, count) => {
    const ten = 10 ** Math.floor(Math.log10(span / count));
    return [1, 2, 5, 10].map((k) => k * ten).find((step) => span / step <= count) ?? ten * 10;
  };
  const step = nice(high - low, 5);
  const bottom = Math.floor(low / step) * step;
  const top = Math.ceil(high / step) * step;
  const x = (time) => box.left + ((width - box.left - box.right) * time) / seconds;
  const y = (value) => height - box.bottom - ((height - box.top - box.bottom) * (value - bottom)) / (top - bottom);
  const svg = s("svg", { class: "rp-chart", viewBox: `0 0 ${width} ${height}`, width, height, role: "img", "aria-label": "Altura durante el vuelo" });

  // El suelo, relleno hasta abajo; donde no se conoce se corta.
  const pieces = (values) => {
    const list = [[]];
    for (const [time, value] of values) {
      if (value === null) list.push([]);
      else list.at(-1).push([x(time), y(value)]);
    }
    return list.filter((piece) => piece.length > 1);
  };
  for (const piece of pieces(samples.map(([time, , ground]) => [time, ground]))) {
    svg.append(
      s("path", { d: `${line([[piece[0][0], y(bottom)], ...piece, [piece.at(-1)[0], y(bottom)]])}Z`, fill: "#e7e0d4" }),
      s("path", { d: line(piece), fill: "none", stroke: COLORS.ground, "stroke-width": 1.2 }),
    );
  }
  for (let value = bottom; value <= top + step / 2; value += step) {
    svg.append(
      s("path", { d: `M${box.left} ${px(y(value))}H${width - box.right}`, stroke: Math.abs(value) < step / 100 ? "#6b7280" : "#d5dae1", "stroke-width": 0.8 }),
      s("text", { x: box.left - 6, y: px(y(value) + 3.2), "text-anchor": "end" }, num(value, step < 1 ? 1 : 0)),
    );
  }
  const minutes = nice(seconds / 60, 10);
  for (let minute = 0; minute * 60 <= seconds; minute += minutes) {
    svg.append(s("path", { d: `M${px(x(minute * 60))} ${height - box.bottom}v3`, stroke: "#6b7280", "stroke-width": 0.8 }), s("text", { x: px(x(minute * 60)), y: height - box.bottom + 13, "text-anchor": "middle" }, num(minute, minutes < 1 ? 1 : 0)));
  }
  svg.append(s("text", { x: (box.left + width - box.right) / 2, y: height - 4, "text-anchor": "middle" }, "Minutos de vuelo"));

  // Dónde empieza cada componente; los que quedan pegados al anterior no caben.
  let last = -Infinity;
  for (const [time, number] of marks) {
    const at = x(time);
    svg.append(s("path", { d: `M${px(at)} ${box.top - 4}V${height - box.bottom}`, stroke: "#9ca3af", "stroke-width": 0.7, "stroke-dasharray": "2 2" }));
    if (at - last < 17) continue;
    last = at;
    svg.append(s("rect", { x: px(at - 8), y: box.top - 20, width: 16, height: 15, rx: 7.5, fill: COLORS.route }), s("text", { x: px(at), y: box.top - 9, class: "rp-map-number", "text-anchor": "middle" }, String(number)));
  }

  // La altura del dron; lo que se decide en el aire (siguiendo el terreno) va punteado.
  const flight = pieces(samples.map(([time, altitude]) => [time, altitude]));
  for (let i = 1; i < flight.length; i++) svg.append(s("path", { d: line([flight[i - 1].at(-1), flight[i][0]]), fill: "none", stroke: COLORS.route, "stroke-width": 1.2, "stroke-dasharray": "2 3" }));
  for (const piece of flight) svg.append(s("path", { d: line(piece), fill: "none", stroke: COLORS.route, "stroke-width": 2, "stroke-linejoin": "round" }));

  const ground = samples.some((sample) => sample[2] !== null);
  const symbol = (path) => s("svg", { width: 24, height: 14, viewBox: "0 0 24 14" }, path);
  const legend = h(
    "div",
    "rp-legend",
    h("span", "", symbol(s("path", { d: "M1 7H23", stroke: COLORS.route, "stroke-width": 2 })), profile.from === "ground" ? "Altura del dron sobre el suelo, en metros" : "Altura del dron sobre el despegue, en metros"),
    flight.length > 1 ? h("span", "", symbol(s("path", { d: "M1 7H23", stroke: COLORS.route, "stroke-width": 1.2, "stroke-dasharray": "2 3" })), "Entre componentes sube lo que haga falta") : null,
    ground ? h("span", "", symbol(s("path", { d: "M1 13V6L9 4L23 7V13Z", fill: "#e7e0d4", stroke: COLORS.ground })), "Terreno, sin árboles ni edificios") : h("span", "rp-quiet", "El terreno de esta zona no se conoce"),
  );
  return h("div", "rp-block", svg, legend);
}

// ---- Las partes del informe ----

function headerOf(report, fields) {
  const name = short(report.name.trim() || "Misión", 240);
  const title = h("h1", name.length > 100 ? "rp-tiny" : name.length > 46 ? "rp-small" : "", name);
  const facts = [["Fecha", dayText(report.at)], ["Dron", report.drone], ["Carpeta", report.folder], ["Preparado para", fields.to], ["Preparado por", fields.by]];
  return h(
    "header",
    "rp-head",
    h("div", "rp-kind", "Informe de la misión"),
    title,
    h("dl", "rp-meta", facts.filter(([, value]) => value?.trim()).map(([label, value]) => h("div", "", h("dt", "", label), h("dd", "", short(value.trim(), 90))))),
  );
}

function summaryOf({ summary: it }) {
  const tiles = [];
  const add = (label, value, note = "") => tiles.push(h("div", "rp-tile", h("dt", "", label), h("dd", "", value ?? "—"), h("small", "", value === null ? "" : note)));
  const flies = it.batteries > 0;
  add("Tiempo de vuelo", flies ? timeText(it.seconds) : null, "con despegue, regreso y aterrizaje");
  add("Baterías", flies ? num(it.batteries) : null, it.batteries === 1 ? `para hasta ${num(it.batteryMinutes)} min de vuelo` : `unos ${num(it.batteryMinutes)} min de vuelo cada una`);
  add("Distancia", flies ? lengthText(it.meters) : null, "todo el recorrido");
  if (it.photos || !it.recorded) add("Fotos", flies ? num(it.photos) : null, it.recorded ? `y ${timeText(it.recorded)} de video` : "");
  else add("Video", timeText(it.recorded));
  const space = spaceText(it.bytes);
  add("Espacio", space && `Unos ${space}`, "en la tarjeta del dron");
  add("Área cubierta", it.hectares === null ? null : `${num(it.hectares, 2)} ha`, it.hectares === null ? "" : `${num(it.hectares * 10000)} m²`);
  add("Altura", it.altitude && `${rangeText([it.altitude.low, it.altitude.high])} m`, { takeoff: "sobre el despegue", ground: "sobre el suelo", both: "sobre el despegue o sobre el suelo" }[it.altitude?.from]);
  add("Detalle por píxel", it.gsd && `${rangeText(it.gsd, 2)} cm`, "lo que mide en el suelo cada punto de la foto");
  add("Traslape", it.overlap && `${rangeText(it.overlap.front)} % y ${rangeText(it.overlap.side)} %`, it.overlap?.kind === "facade" ? "entre fotos: vertical y horizontal" : "entre fotos: adelante y a los lados");
  return h("dl", "rp-tiles", tiles);
}

/** Lo escrito a mano: hasta diez líneas. */
function notesOf(text) {
  const lines = text.split("\n").map((row) => row.trim()).filter((row, i, all) => row || all[i - 1]);
  if (!lines.some(Boolean)) return null;
  return h("div", "rp-notes", h("h2", "", "Notas"), h("p", "", lines.length > 10 ? `${lines.slice(0, 10).join("\n")}\n…` : lines.join("\n").trim()));
}

const badge = (component) => h("span", component.flies ? "rp-number" : "rp-number rp-off", String(component.number));

/** Los ajustes de un componente: qué es y cuánto, en cuatro columnas. */
function componentCard(component) {
  const name = short(component.name, 120);
  return h(
    "section",
    "rp-component",
    h("h3", "", badge(component), h("b", "", name), component.name === component.type ? null : h("span", "rp-quiet", component.type)),
    h("dl", "rp-rows", component.rows.map(([label, value]) => h("div", value.length > 62 ? "rp-wide rp-full" : value.length > 27 ? "rp-wide" : "", h("dt", "", label), h("dd", "", value)))),
  );
}

function controlTable(points) {
  const table = (rows) =>
    h(
      "table",
      "rp-table",
      h("thead", "", h("tr", "", ["Nombre", "Latitud", "Longitud", "Elevación", "Uso", "Blanco"].map((text) => h("th", "", text)))),
      h(
        "tbody",
        "",
        rows.map(({ name, position, elevation, check, target }) =>
          h("tr", "", [short(name, 80), num7(position[0]), num7(position[1]), elevation === null ? "—" : `${num(elevation, 2)} m`, check ? "Comprobación" : "Control", target === null ? "—" : String(target)].map((text) => h("td", "", text))),
        ),
      ),
    );
  return table(points);
}

const num7 = (value) => value.toFixed(7).replace("-", "−");

/** Con muchos puntos y nombres cortos, dos tablas lado a lado. */
function controlBlock(all) {
  const two = all.length > TWO_COLUMNS && all.every((point) => point.name.length <= 16);
  return (points) => {
    if (!two) return h("div", "rp-block", controlTable(points));
    const half = Math.ceil(points.length / 2);
    return h("div", "rp-block rp-two", controlTable(points.slice(0, half)), points.length > half ? controlTable(points.slice(half)) : h("div"));
  };
}

/** Un símbolo por cada resultado, con su forma además del color. */
function levelIcon(level) {
  const svg = s("svg", { class: "rp-icon", width: 14, height: 14, viewBox: "0 0 14 14" });
  if (level === "ok") svg.append(s("circle", { cx: 7, cy: 7, r: 6.2, fill: "#15803d" }), s("path", { d: "M4 7.2L6.2 9.4L10.2 4.9", fill: "none", stroke: "#fff", "stroke-width": 1.6 }));
  else if (level === "warn") svg.append(s("path", { d: "M7 1L13.4 12.6H0.6Z", fill: "#fff7e6", stroke: "#b45309", "stroke-width": 1.2, "stroke-linejoin": "round" }), s("path", { d: "M7 5V8.6M7 10V11.2", stroke: "#7c3a06", "stroke-width": 1.5 }));
  else if (level === "unknown") svg.append(s("circle", { cx: 7, cy: 7, r: 6, fill: "#fff", stroke: "#4b5563", "stroke-width": 1.2, "stroke-dasharray": "2 1.4" }), s("text", { x: 7, y: 10.2, "text-anchor": "middle", class: "rp-icon-text" }, "?"));
  else if (level === "info") svg.append(s("circle", { cx: 7, cy: 7, r: 6, fill: "#fff", stroke: COLORS.route, "stroke-width": 1.2 }), s("path", { d: "M7 6.2V10.4M7 3.6V4.9", stroke: COLORS.route, "stroke-width": 1.5 }));
  else svg.append(s("rect", { x: 0.8, y: 0.8, width: 12.4, height: 12.4, rx: 2, fill: "#b91c1c" }), s("path", { d: "M4.2 4.2L9.8 9.8M9.8 4.2L4.2 9.8", stroke: "#fff", "stroke-width": 1.7 }));
  return svg;
}

const LEVELS = [
  ["Hay que corregir", ["block", "bad"]],
  ["Avisos", ["warn"]],
  ["No se pudo revisar", ["unknown"]],
  ["Está bien", ["ok"]],
];

const checkLine = ({ level, topic, text }) => h("div", "rp-check", levelIcon(level), h("span", "", h("b", "", `${topic}: `), text));

/** Las líneas de la revisión, lo más grave primero, con un título por grupo. */
function checkLines({ checks, sun, at }) {
  const lines = [];
  for (const [title, levels] of LEVELS) {
    const group = checks.filter(({ level }) => levels.includes(level));
    group.forEach((check, i) => lines.push({ group: i ? null : title, check }));
  }
  if (sun?.sunrise && sun.sunset) {
    const parts = [`El ${dayText(sun.at)} sale a las ${hourText(sun.sunrise)} y se pone a las ${hourText(sun.sunset)}`];
    if (sun.golden) parts.push(`luz dorada desde las ${hourText(sun.golden)}`);
    lines.push({ group: "Para ese día", check: { level: "info", topic: "Sol", text: parts.join("; ") } });
  }
  return { lines, note: `El tiempo y los permisos pueden cambiar: míralos otra vez antes de salir. Esta revisión es del ${dayText(at)}, ${hourText(at)}` };
}

const checkBlock = (lines) => h("div", "rp-block rp-checks", lines.flatMap(({ group, check }) => [group ? h("h3", "", group) : null, checkLine(check)]));

/** Lo que se marca a mano el día del vuelo. */
function tasksOf({ summary, checks, control }) {
  const space = spaceText(summary.bytes);
  const controlled = checks.some(({ topic, level }) => topic === "FAA" && level !== "ok");
  return [
    summary.batteries > 1 ? `${num(summary.batteries)} baterías cargadas, y la del control` : "Batería del dron cargada, y la del control",
    space ? `Tarjeta puesta, con ${space} libres o más` : "Tarjeta puesta y con espacio",
    controlled ? "Autorización de la FAA revisada y, si hace falta, aprobada" : "Permiso para volar en el lugar",
    "Zona de despegue despejada, sin gente debajo de la ruta",
    "Punto de regreso puesto y altura de regreso sobre árboles y edificios",
    ...(control.length ? [`${control.length === 1 ? "Blanco puesto y medido" : `Los ${num(control.length)} blancos puestos y medidos`}`] : []),
  ];
}

const taskBlock = (report) => h("div", "rp-block rp-tasks", tasksOf(report).map((text) => h("div", "", h("i", ""), h("span", "", text))));

/** Lo volado, sin el mapa: los números y lo que dice la comparación. */
function flownFacts({ flown }) {
  const facts = [
    ["Fecha", flown.at === null ? null : `${dayText(flown.at)}, ${hourText(flown.at)}`],
    ["Tiempo en el aire", flown.seconds === null ? null : timeText(flown.seconds)],
    ["Fotos", flown.photos === null ? null : flown.planned ? `${num(flown.photos)} de ${num(flown.planned)} planeadas` : num(flown.photos)],
    ["Cómo terminó", flown.result],
  ].filter(([, value]) => value !== null);
  return h(
    "div",
    "rp-block",
    h("dl", "rp-meta", facts.map(([label, value]) => h("div", "", h("dt", "", label), h("dd", "", value)))),
    // Las fotos y el tiempo ya están arriba.
    flown.lines.filter(({ text }) => !text.startsWith("Fotos:")).map(({ level, text }) => h("div", "rp-check", levelIcon(level), h("span", "", text))),
  );
}

// ---- Las páginas ----

/** Reparte el informe en páginas: cada bloque entra donde cabe y lo que no, sigue en la próxima. */
class Book {
  constructor(root) {
    this.root = root;
    this.root.replaceChildren();
    this.pages = [];
    this.next();
  }

  next() {
    this.body = h("div", "rp-body");
    this.foot = h("footer", "rp-foot");
    this.root.append(h("div", "rp-sheet", h("article", "rp-page", this.body, this.foot)));
    this.pages.push(this);
    this.feet = [...(this.feet ?? []), this.foot];
  }

  get fits() {
    const last = this.body.lastElementChild;
    return !last || last.offsetTop + last.offsetHeight <= this.body.clientHeight;
  }

  /**
   * Una parte con su título. `items` se reparten entre páginas y `build(items)` arma los de una; el
   * título nunca queda solo al final de una página, y se repite diciendo que continúa.
   */
  section(title, items, build) {
    let rest = items;
    let continued = false;
    while (rest.length) {
      const heading = h("h2", "", continued ? `${title} (continúa)` : title);
      this.body.append(heading);
      const tryOut = (count) => {
        const block = build(rest.slice(0, count));
        this.body.append(block);
        if (this.fits) return block;
        block.remove();
        return null;
      };
      let count = rest.length;
      let block = tryOut(count);
      if (!block) {
        // Cuántos caben, partiendo a la mitad.
        let [low, high] = [0, rest.length - 1];
        while (low < high) {
          const middle = Math.ceil((low + high) / 2);
          const trial = tryOut(middle);
          trial?.remove();
          if (trial) low = middle;
          else high = middle - 1;
        }
        count = low;
        if (count) block = tryOut(count);
      }
      if (!count) {
        heading.remove();
        if (this.body.childElementCount) {
          this.next();
          continue;
        }
        // Ni en una página vacía: se pone igual, para no dar vueltas sin fin.
        count = 1;
        this.body.append(heading, build(rest.slice(0, 1)));
      }
      rest = rest.slice(count);
      continued = true;
      if (rest.length) this.next();
    }
  }

  close(name) {
    this.feet.forEach((foot, i) => foot.append(h("span", "", short(name, 90)), h("span", "", `Página ${i + 1} de ${this.feet.length}`)));
  }
}

// ---- La vista previa ----

/**
 * La vista previa dentro de `container`: a un lado lo que se escribe, al otro las páginas.
 *
 * `options`: `imagery(z, x, y)` (la dirección de un mosaico, o null sin fotos), `maxImageryZoom`,
 * `credit` (de quién son las imágenes), `fields` ({to, by, notes, full}), `onFields(fields)`,
 * `actions` ([{label, primary, run}]: esperan a que todo esté cargado), `prepare()` (una promesa: lo
 * que hay que esperar antes de una acción, como los datos que faltan) y `onClose()`.
 *
 * Da {setReport(informe), setNotice(texto), ready(), layout(), destroy(), element}.
 */
export function createReportView(container, options) {
  const fields = { to: "", by: "", notes: "", full: true, ...options.fields };
  let report = null;
  let timer = 0;
  let waiting = [];
  /** Los mapas ya dibujados, por medida: al escribir una nota no se vuelven a bajar. */
  let maps = new Map();

  // Lo que se escribe.
  const input = (label, key, rows = 0) => {
    const control = h(rows ? "textarea" : "input", "");
    if (rows) control.rows = rows;
    else control.type = "text";
    control.maxLength = rows ? 700 : 90;
    control.value = fields[key];
    control.autocomplete = "off";
    control.addEventListener("input", () => {
      fields[key] = control.value;
      changed(350);
    });
    return h("label", "rp-field", h("span", "", label), control);
  };
  const choice = (label, full) => {
    const button = h("button", "", label);
    button.type = "button";
    button.addEventListener("click", () => {
      fields.full = full;
      mark();
      changed(0);
    });
    return { button, full };
  };
  const choices = [choice("Completo", true), choice("Solo el resumen", false)];
  const mark = () => choices.forEach(({ button, full }) => button.setAttribute("aria-pressed", String(full === fields.full)));
  mark();
  const group = h("div", "rp-switch", choices.map(({ button }) => button));
  group.setAttribute("role", "group");
  group.setAttribute("aria-label", "Cuánto sale");
  const notice = h("p", "rp-notice");
  notice.setAttribute("role", "status");
  const actions = (options.actions ?? []).map(({ label, primary, run }) => {
    const button = h("button", primary ? "rp-button rp-primary" : "rp-button", label);
    button.type = "button";
    button.addEventListener("click", async () => {
      if (!report || button.disabled) return;
      buttons.forEach((other) => (other.disabled = true));
      button.textContent = "Preparando…";
      try {
        await options.prepare?.();
        await view.ready();
        await run();
      } finally {
        button.textContent = label;
        buttons.forEach((other) => (other.disabled = false));
      }
    });
    return button;
  });
  const buttons = actions;
  const close = h("button", "rp-close");
  close.type = "button";
  close.setAttribute("aria-label", "Cerrar");
  close.append(s("svg", { width: 18, height: 18, viewBox: "0 0 18 18" }, s("path", { d: "M4 4L14 14M14 4L4 14", stroke: "currentColor", "stroke-width": 1.8, "stroke-linecap": "round" })));
  close.addEventListener("click", () => options.onClose?.());

  const pages = h("div", "rp-pages");
  const stage = h("div", "rp-stage", pages);
  const root = h(
    "div",
    "rp",
    h("div", "rp-bar", close, h("strong", "", "Informe en PDF"), h("div", "rp-actions", actions)),
    h(
      "div",
      "rp-main",
      h("div", "rp-form", group, input("Preparado para", "to"), input("Preparado por", "by"), input("Notas", "notes", 4), h("p", "rp-hint", "Esto sale en el informe y no se guarda en la misión."), notice),
      stage,
    ),
  );
  root.tabIndex = -1;
  root.setAttribute("role", "dialog");
  root.setAttribute("aria-modal", "true");
  root.setAttribute("aria-label", "Informe en PDF");
  root.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    event.stopPropagation();
    options.onClose?.();
  });
  container.append(root);

  /** Las páginas, al ancho que haya (nunca más grandes que el papel). */
  function fit() {
    const room = stage.clientWidth - 2 * parseFloat(getComputedStyle(stage).paddingLeft || "0");
    if (room > 0) stage.style.setProperty("--rp-scale", String(Math.min(1, room / 816)));
  }
  const watcher = new ResizeObserver(fit);
  watcher.observe(stage);

  function changed(wait) {
    options.onFields?.({ ...fields });
    clearTimeout(timer);
    timer = setTimeout(layout, wait);
  }

  /** Un mapa de esa medida en `box`, el mismo de antes si no cambió. */
  function mapIn(box, height, flown) {
    const width = Math.floor(box.clientWidth);
    const key = `${width}x${Math.floor(height)}${flown ? "v" : ""}`;
    const drawn = maps.get(key) ?? drawMap(report, width, Math.floor(height), { ...options, flown });
    maps.set(key, drawn);
    waiting.push(drawn.loaded);
    box.replaceChildren(drawn.svg);
    return drawn;
  }

  /** La primera página: encabezado, mapa, resumen y notas. El mapa toma lo que sobra. */
  function cover(book, extra) {
    const { body } = book;
    body.classList.add("rp-cover");
    const box = h("div", "rp-mapbox");
    const map = hasMap(report.map) ? box : h("div", "rp-mapbox rp-empty", "La misión todavía no tiene nada que dibujar.");
    const legend = h("div");
    const where = fields.full ? "están en la tabla de puntos" : "salen en el informe completo";
    body.append(headerOf(report, fields), map, legend, summaryOf(report), ...extra.filter(Boolean));
    if (map !== box) return;
    // La leyenda ocupa según lo que se dibuje: se arma con un mapa de la medida aproximada y se ajusta.
    const first = mapIn(box, Math.max(160, box.clientHeight - 20), null);
    legend.replaceWith(legendOf(first, where));
    if (box.clientHeight !== Math.floor(Number(first.svg.getAttribute("height")))) {
      const { loaded } = first;
      waiting = waiting.filter((promise) => promise !== loaded);
      mapIn(box, Math.max(160, box.clientHeight), null);
    }
  }

  function layout() {
    clearTimeout(timer);
    timer = 0;
    if (!report) return;
    waiting = [];
    const scroll = stage.scrollTop;
    const height = pages.offsetHeight;
    // Mientras se rehace, el alto de antes: si no, la vista salta arriba.
    pages.style.minHeight = `${height}px`;
    const book = new Book(pages);
    const notes = notesOf(fields.notes);
    if (fields.full) complete(book, notes);
    else summary(book, notes);
    book.close(report.name.trim() || "Misión");
    pages.style.minHeight = "";
    stage.scrollTop = scroll;
    fit();
  }

  function complete(book, notes) {
    cover(book, [notes]);
    // Unas notas largas no le quitan el sitio al mapa: pasan a la página siguiente.
    const later = notes && book.body.querySelector(".rp-mapbox").clientHeight < MIN_MAP;
    if (later) {
      book.body.replaceChildren();
      cover(book, []);
    }
    book.next();
    if (later) book.body.append(notes);
    if (report.components.length) book.section("Componentes", report.components, (list) => h("div", "rp-block", list.map(componentCard)));
    const chart = report.profile && drawProfile(report.profile, 720, 190);
    if (chart) book.section("Altura durante el vuelo", [chart], ([block]) => block);
    if (report.control.length) book.section("Puntos de control", report.control, controlBlock(report.control));
    const { lines, note } = checkLines(report);
    if (lines.length) book.section("Revisión antes de volar", [...lines, null], (list) => h("div", "", checkBlock(list.filter(Boolean)), list.includes(null) ? h("p", "rp-fine", note) : null));
    book.section("El día del vuelo", [report], ([it]) => taskBlock(it));
    if (report.flown) {
      if (report.flown.track.length > 1) {
        book.section("Lo volado", [report], () => {
          const box = h("div", "rp-mapbox rp-flown");
          const block = h("div", "", flownFacts(report), box);
          // El mapa necesita estar en la página para medirse.
          book.body.append(block);
          const drawn = mapIn(box, 340, report.flown);
          block.append(legendOf({ ...drawn, hidden: 0 }));
          return block;
        });
      } else book.section("Lo volado", [report], () => flownFacts(report));
    }
    if (!book.body.childElementCount) {
      book.body.closest(".rp-sheet").remove();
      book.feet.pop();
    }
  }

  /** Una sola página: las listas se acortan hasta que el mapa tenga su sitio. */
  function summary(book, notes) {
    const alerts = report.checks.filter(({ level }) => level !== "ok").sort((a, b) => rank(a.level) - rank(b.level));
    let [parts, warnings, written] = [Math.min(16, report.components.length), Math.min(6, alerts.length), 5];
    for (;;) {
      const more = report.components.length - parts;
      book.body.replaceChildren();
      if (notes) notes.className = `rp-notes rp-clamp${written}`;
      cover(book, [
        parts
          ? h(
              "div",
              "rp-block",
              h("h2", "", "Componentes"),
              h(
                "div",
                "rp-list",
                report.components.slice(0, parts).map((component) => h("div", "", badge(component), h("span", "", h("b", "", short(component.name, 32)), ` ${componentLine(component)}`))),
                more > 0 ? h("div", "rp-quiet", `y ${num(more)} más`) : null,
              ),
            )
          : null,
        warnings
          ? h("div", "rp-block rp-checks", h("h2", "", "Antes de volar"), alerts.slice(0, warnings).map(checkLine), alerts.length > warnings ? h("div", "rp-quiet", `y ${num(alerts.length - warnings)} más en el informe completo`) : null)
          : null,
        notes,
      ]);
      const box = book.body.querySelector(".rp-mapbox");
      if (box.clientHeight >= MIN_MAP && book.fits) return;
      if (warnings > 3) warnings--;
      else if (parts > 6) parts -= 2;
      else if (notes && written > 2) written = 2;
      else if (warnings > 1) warnings--;
      else return;
    }
  }

  const view = {
    element: root,

    /** Un informe nuevo (o el mismo con más datos): se vuelve a repartir. */
    setReport(next) {
      report = next;
      maps = new Map();
      layout();
    },

    /** Una línea debajo de los campos ("Buscando los datos del terreno…"); vacía la quita. */
    setNotice(text) {
      notice.textContent = text;
    },

    /** Cuando ya están las letras y las imágenes del mapa (o pasó el tiempo de espera). */
    async ready() {
      await fonts;
      if (timer) layout();
      await Promise.race([Promise.all(waiting), new Promise((resolve) => setTimeout(resolve, TILES_WAIT))]);
      // Un cuadro más, para que lo último quede pintado.
      await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 50)));
    },

    layout,

    destroy() {
      clearTimeout(timer);
      watcher.disconnect();
      root.remove();
    },
  };

  // Con otra letra las líneas parten distinto: al llegar la buena se reparte otra vez.
  const fonts = Promise.race([
    Promise.all([400, 500, 600, 700].map((weight) => document.fonts.load(`${weight} 12px Inter`, "Aaáñ0"))).catch(() => null),
    new Promise((resolve) => setTimeout(resolve, FONTS_WAIT)),
  ]).then(() => {
    if (root.isConnected) layout();
  });
  fit();
  return view;
}

const rank = (level) => LEVELS.findIndex(([, levels]) => levels.includes(level));
const hasMap = (map) => map.routes.length > 0 || map.shapes.length > 0;

/** Lo de un componente en una línea: "Mapa, 40 m, 341 fotos". */
function componentLine(component) {
  const rows = new Map(component.rows);
  const parts = [rows.get("Altura")?.replace(/ sobre .*/, ""), rows.get("Captura")?.split(",")[0].replace(/ de \d+ MP/, "")];
  return [component.name === component.type ? null : component.type, ...parts, component.flies ? null : rows.get("Ruta")].filter(Boolean).join(", ");
}
