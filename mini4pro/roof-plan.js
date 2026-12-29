// El plano del techo en PDF, a escala: una hoja con las medidas de cada lado sobre la ortofoto y otra con el relieve y el agua. Sin DOM.
import { createPdf, textWidth } from "./pdf.js?v=20261227g";
import { fallOf } from "./roof-relief.js?v=20261229g";

const PAPERS = { carta: [215.9, 279.4], tabloide: [279.4, 431.8] };
const SCALES = [20, 25, 40, 50, 75, 100, 125, 150, 200, 250, 300, 400, 500, 750, 1000];
const EDGE = "#d62118";
const AREA = "#0b62c4";
const GEAR = "#c46a00";
const PIPE = "#7a28b8";
const CURVE = "#7a4a12";
const WATER = "#1f7dff";
const INK = "#1b2733";
const MARGIN = 10;
/** El ancho de la columna de datos (mm). */
const SIDE = 62;
const FOOT = 0.3048;

const decimals = (v, d) => v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });

/** Un largo escrito como se pide: en metros, o en pies y pulgadas a la media pulgada. */
export function lengthText(metres, feet = false) {
  if (!feet) return decimals(metres, 2) + " m";
  const half = Math.round((metres / FOOT) * 24);
  const [ft, rest] = [Math.floor(half / 24), (half % 24) / 2];
  const inches = Math.floor(rest) + (rest % 1 ? " 1/2" : "");
  return ft + "'-" + (rest === 0.5 ? "0 1/2" : inches) + '"';
}
export const areaText = (m2, feet = false) => (feet ? decimals(m2 / FOOT ** 2, 0) + " p²" : decimals(m2, 1) + " m²");
export const waterText = (litres) => decimals(litres, 0) + " L (" + decimals(litres / 3.785412, 0) + "\u00a0gal)";
export const depthText = (m, feet = false) => (feet ? decimals(m / 0.0254, 1) + '"' : decimals(m * 100, 1) + " cm");

/** Lo que se dice de las áreas (su número, desde 0) que necesitan un desagüe y no tienen por dónde sacarlo. */
export const noDrain = (areas) => (areas.length === 1 ? "Área " : "Áreas ") + areas.map((k) => k + 1).sort((a, b) => a - b).join(", ") + ": sin desagüe marcado ni pretil que dé afuera. Marca el que tenga.";

/** La hoja más chica y la escala más grande en que cabe lo que mide `box`. */
export function paperFor([x0, y0, x1, y1]) {
  const [wide, deep] = [x1 - x0, y1 - y0];
  let best = null;
  for (const [name, [a, b]] of Object.entries(PAPERS)) {
    for (const [w, h] of [[b, a], [a, b]]) {
      const [mw, mh] = [w - 2 * MARGIN - SIDE, h - 2 * MARGIN];
      const scale = SCALES.find((s) => (wide * 1000) / s <= mw && (deep * 1000) / s <= mh) ?? 2000;
      // La hoja más grande solo si con la carta quedaría muy chico para leerlo.
      if (!best || scale < best.scale && (name === best.name || best.scale > 150)) best = { name, scale, width: w, height: h, map: [mw, mh] };
    }
  }
  return best;
}

/** La hoja en que cabe el techo, y `box`: lo que se ve en su marco, [x0, y0, x1, y1] en metros. */
export function sheetFor({ buildings }) {
  const corners = buildings.flatMap((b) => b.outline);
  const [xs, ys] = [corners.map((p) => p[0]), corners.map((p) => p[1])];
  // Alrededor queda sitio para las medidas.
  const paper = paperFor([Math.min(...xs) - 0.8, Math.min(...ys) - 0.8, Math.max(...xs) + 0.8, Math.max(...ys) + 0.8]);
  const [cx, cy] = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
  const [w, h] = paper.map.map((v) => (v * paper.scale) / 2000);
  return { ...paper, box: [cx - w, cy - h, cx + w, cy + h] };
}

/** Dónde se escribe el nombre de cada tubo: a la mitad o, si ahí está el de otro, más allá. */
export function pipeTags(pipes, apart = 0.9) {
  const taken = [];
  for (const { points } of pipes) {
    const far = (p) => Math.min(Infinity, ...taken.map((q) => Math.hypot(p[0] - q[0], p[1] - q[1])));
    const tries = [0.5, 0.35, 0.65, 0.2, 0.8].map((f) => points[Math.round(f * (points.length - 1))]);
    taken.push(tries.find((p) => far(p) >= apart) ?? tries.reduce((a, b) => (far(b) > far(a) ? b : a)));
  }
  return taken;
}

/**
 * El plano en un Blob. `outlines`: lo que da roofOutlines, con `pipes` (glb.js) si el techo tiene tubos. `photo`: { jpeg, size: [ancho, alto] en píxeles, box: [x0, y0, x1, y1] en
 * metros } o null. `relief`: { contours (contoursOf), water (waterOf), shores } o null. `title`, `notes` (líneas) y `feet` (pies y pulgadas).
 */
export function roofPlan({ outlines, photo = null, relief = null, title, notes = [], feet = false }) {
  const { areas, buildings, pipes = [] } = outlines;
  const { name: paper, scale, width, height, map: [mw, mh], box } = sheetFor(outlines);
  const k = 1000 / scale;
  const [cx, cy] = [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2];
  const to = ([x, y]) => [MARGIN + mw / 2 + (x - cx) * k, MARGIN + mh / 2 - (y - cy) * k];
  const pdf = createPdf();

  function base(name, pale) {
    const sheet = pdf.page(width, height);
    if (photo) {
      const [px, py] = photo.box;
      const [left, bottom] = to([px, py]);
      const [w, h] = [(photo.box[2] - px) * k, (photo.box[3] - py) * k];
      sheet.image(photo.jpeg, photo.size, [left, bottom - h, w, h]);
      if (pale) sheet.line([[left, bottom - h], [left + w, bottom - h], [left + w, bottom], [left, bottom]], { fill: "#ffffff", width: 0, opacity: pale, closed: true });
      // Lo que se sale del marco se tapa.
      const frame = [[0, 0, width, MARGIN], [0, height - MARGIN, width, MARGIN], [0, 0, MARGIN, height], [MARGIN + mw, 0, width - MARGIN - mw, height]];
      for (const [x, y, a, b] of frame) sheet.line([[x, y], [x + a, y], [x + a, y + b], [x, y + b]], { fill: "#ffffff", width: 0, closed: true });
    }
    sheet.line([[MARGIN, MARGIN], [MARGIN + mw, MARGIN], [MARGIN + mw, MARGIN + mh], [MARGIN, MARGIN + mh]], { color: INK, width: 0.3, closed: true });
    // El norte y la regla.
    const [nx, ny] = [MARGIN + mw - 9, MARGIN + 17];
    sheet.line([[nx, ny - 11], [nx + 3, ny], [nx, ny - 2.5], [nx - 3, ny]], { color: "#ffffff", fill: INK, width: 0.3, closed: true });
    sheet.text("N", [nx, ny + 4.2], { size: 4, align: 0.5, bold: true, color: INK, halo: "#ffffff" });
    const unit = feet ? FOOT : 1;
    const long = [1, 2, 5, 10, 20, 50].filter((v) => v * unit * k <= mw * 0.35).pop() ?? 1;
    const [rx, ry] = [MARGIN + 5, MARGIN + mh - 6];
    for (let i = 0; i < 4; i += 1) {
      const [a, b] = [rx + (i * long * unit * k) / 4, rx + ((i + 1) * long * unit * k) / 4];
      sheet.line([[a, ry], [b, ry], [b, ry + 1.6], [a, ry + 1.6]], { color: INK, width: 0.2, fill: i % 2 ? "#ffffff" : INK, closed: true });
    }
    sheet.text("0", [rx, ry - 1.2], { size: 2.6, align: 0.5, color: INK, halo: "#ffffff" });
    sheet.text(long + (feet ? " pies" : " m"), [rx + long * unit * k, ry - 1.2], { size: 2.6, align: 0.5, color: INK, halo: "#ffffff" });
    // La columna de datos.
    const left = MARGIN + mw + 5;
    let y = MARGIN + 5;
    const wide = SIDE - 5;
    const say = (s, { size = 2.9, bold = false, color = INK, gap = 1.45, indent = 0 } = {}) => {
      let row = "";
      const rows = [];
      // Una palabra que no cabe hace más chica toda la línea.
      const widest = Math.max(...s.split(" ").map((word) => textWidth(word, size) * (bold ? 1.06 : 1)));
      if (widest > wide - indent) size *= (wide - indent) / widest;
      for (const word of s.split(" ")) {
        if (row && textWidth(row + " " + word, size) * (bold ? 1.06 : 1) > wide - indent) rows.push(row), (row = word);
        else row = row ? row + " " + word : word;
      }
      for (const r of [...rows, row]) {
        sheet.text(r, [left + indent, y], { size, bold, color });
        y += size * gap;
      }
    };
    const skip = (d) => (y += d);
    const mark = (color, dash) => sheet.line([[left, y - 1], [left + 6, y - 1]], { color, width: 0.7, dash });
    say(title, { size: 4.2, bold: true });
    say(name, { size: 3.4 });
    skip(1);
    say("Escala 1:" + scale + " en papel " + paper + ". Imprimir al 100\u00a0%.");
    skip(2);
    return { sheet, say, skip, mark };
  }

  // Las medidas que ya se pusieron: donde caería una encima de otra, se queda la del lado más largo.
  const said = [];
  const measures = (sheet, ring, { color, out, size }) => {
    const turn = Math.sign(ring.reduce((s, [x, y], i) => s + x * ring[(i + 1) % ring.length][1] - ring[(i + 1) % ring.length][0] * y, 0)) || 1;
    const sides = ring.map((a, i) => [a, ring[(i + 1) % ring.length]]).map(([a, b]) => ({ a, b, long: Math.hypot(b[0] - a[0], b[1] - a[1]) }));
    sides.sort((p, q) => q.long - p.long).forEach(({ a, b, long }) => {
      const text = lengthText(long, feet);
      if (long < 0.3 || textWidth(text, size) > long * k + 6) return;
      const [p, q] = [to(a), to(b)];
      let angle = (Math.atan2(p[1] - q[1], q[0] - p[0]) * 180) / Math.PI;
      if (angle > 90.5 || angle <= -89.5) angle += angle > 0 ? -180 : 180;
      // Hacia afuera del polígono queda a la derecha de cada lado cuando va al revés del reloj.
      const [nx, ny] = [((b[1] - a[1]) / long) * turn * (out ? 1 : -1), (-(b[0] - a[0]) / long) * turn * (out ? 1 : -1)];
      const up = (angle * Math.PI) / 180;
      const base = size * 0.36;
      const away = size * 0.75;
      const [mx, my] = [(p[0] + q[0]) / 2 + nx * away, (p[1] + q[1]) / 2 - ny * away];
      const half = textWidth(text, size) / 2;
      // El rectángulo de las letras, en tres puntos a lo largo.
      const spots = [-0.7, 0, 0.7].map((t) => [mx + Math.cos((angle * Math.PI) / 180) * half * t, my - Math.sin((angle * Math.PI) / 180) * half * t]);
      if (spots.some(([x, y]) => said.some(([u, v]) => Math.hypot(x - u, y - v) < size * 0.95))) return;
      said.push(...spots);
      sheet.text(text, [mx + Math.sin(up) * base, my + Math.cos(up) * base], { size, align: 0.5, turn: angle, color, halo: "#ffffff", bold: out });
    });
  };
  const drawRoofs = (sheet, thin) => {
    for (const a of areas) {
      sheet.line(a.outline.map(to), { color: AREA, width: thin ? 0.2 : 0.35, closed: true });
      for (const q of a.holes) sheet.line(q.outline.map(to), { color: GEAR, width: 0.3, closed: true });
    }
    for (const { points, diameter } of pipes) sheet.line(points.map(to), { color: PIPE, width: Math.max(thin ? 0.25 : 0.45, diameter * k), closed: false });
    for (const b of buildings) b.outline.forEach((p, i) => sheet.line([to(p), to(b.outline[(i + 1) % b.outline.length])], { color: EDGE, width: thin ? 0.35 : 0.55, dash: b.sides[i].seen >= 0.6 ? null : [1.6, 1.2] }));
  };
  const numbered = areas.map((a, i) => ({ a, name: "Área " + (i + 1), spot: roomiest(a) }));

  // ---- Hoja 1: las medidas ----
  {
    const { sheet, say, skip, mark } = base("Contornos y medidas", 0.25);
    drawRoofs(sheet);
    const size = Math.min(3, Math.max(2, 0.28 * k));
    for (const b of buildings) measures(sheet, b.outline, { color: EDGE, out: true, size });
    for (const { spot: [x, y, room] } of numbered) if (room * k >= 6) for (const d of [-6, 0, 6]) said.push([to([x, y])[0] + d, to([x, y])[1]]);
    for (const a of areas) measures(sheet, a.outline, { color: AREA, out: false, size: size * 0.88 });
    for (const { a, name, spot } of numbered) {
      const [x, y] = to(spot);
      // En una muy estrecha solo cabe su número.
      if (spot[2] * k < 6) {
        sheet.text(name.slice(5), [x, y + 1], { size: 2.8, align: 0.5, bold: true, color: AREA, halo: "#ffffff" });
        continue;
      }
      sheet.text(name, [x, y - 0.4], { size: 3, align: 0.5, bold: true, color: AREA, halo: "#ffffff" });
      sheet.text(areaText(a.size, feet), [x, y + 3.2], { size: 2.8, align: 0.5, color: AREA, halo: "#ffffff" });
    }
    pipeTags(pipes).forEach((at, i) => {
      const [x, y] = to(at);
      sheet.text("T" + (i + 1), [x, y - 1], { size: 2.6, align: 0.5, bold: true, color: PIPE, halo: "#ffffff" });
    });
    buildings.forEach((b, i) => {
      mark(EDGE);
      say("Borde exterior" + (buildings.length > 1 ? " " + (i + 1) : ""), { bold: true, indent: 8 });
      say(areaText(b.size, feet) + ", " + lengthText(b.sides.reduce((s, q) => s + Math.hypot(q.a[0] - q.b[0], q.a[1] - q.b[1]), 0), feet) + " alrededor", { indent: 8 });
      skip(1);
    });
    if (buildings.some((b) => b.sides.some((s) => s.seen < 0.6))) {
      mark(EDGE, [1.6, 1.2]);
      say("Lado tapado: aproximado", { indent: 8 });
      skip(1);
    }
    for (const { a, name } of numbered) {
      mark(AREA);
      say(name, { bold: true, indent: 8 });
      const { percent, way } = fallOf(a);
      say(areaText(a.size, feet) + ". Baja " + decimals(percent, 1) + " % hacia el " + way + ". " + (a.lip ? "Pretil de " + depthText(a.lip, feet) + "." : "Sin pretil."), { indent: 8 });
      skip(1);
    }
    if (areas.some((a) => a.holes.length)) {
      mark(GEAR);
      say("Equipos y objetos sobre el techo", { indent: 8 });
      skip(1);
    }
    if (pipes.length) {
      mark(PIPE);
      say("Tubería: " + lengthText(pipes.reduce((s, p) => s + p.length, 0), feet) + " en total", { bold: true, indent: 8 });
      const most = 12;
      pipes.slice(0, most).forEach((p, i) => say(`T${i + 1}. ${lengthText(p.length, feet)}, ${depthText(p.diameter, feet)} de grueso` + (p.clearance > 0.015 ? `, ${depthText(p.clearance, feet)} libres debajo` : ""), { size: 2.6, indent: 8 }));
      if (pipes.length > most) say("Y " + (pipes.length - most) + " más cortos, sin escribir aquí.", { size: 2.6, indent: 8 });
      say("El grueso puede fallar 1 cm.", { size: 2.5, indent: 8, color: "#5b6773" });
    }
    skip(3);
    for (const n of notes) say(n, { size: 2.5, color: "#5b6773" });
  }

  // ---- Hoja 2: el relieve y el agua ----
  if (relief) {
    const { contours, water, shores } = relief;
    const { sheet, say, skip, mark } = base("Relieve y agua", 0.45);
    for (const s of shores) if (s.closed) sheet.line(s.points.map(to), { color: WATER, fill: WATER, width: 0.2, opacity: 0.4, closed: true });
    for (const s of shores) sheet.line(s.points.map(to), { color: WATER, width: 0.35, closed: s.closed });
    for (const l of contours.lines) {
      const fifth = Math.round(l.level / contours.step) % 5 === 0;
      sheet.line(l.points.map(to), { color: CURVE, width: fifth ? 0.3 : 0.14, closed: l.closed });
    }
    drawRoofs(sheet, true);
    const said = [];
    for (const l of contours.lines) {
      const points = l.points.map(to);
      const long = points.reduce((s, p, i) => (i ? s + Math.hypot(p[0] - points[i - 1][0], p[1] - points[i - 1][1]) : 0), 0);
      if (long < 18) continue;
      const at = points[Math.floor(points.length / 2)];
      if (said.some((q) => Math.hypot(q[0] - at[0], q[1] - at[1]) < 7)) continue;
      said.push(at);
      sheet.text(decimals(l.level * 100, contours.step < 0.01 ? 1 : 0), [at[0], at[1] + 0.8], { size: 2.2, align: 0.5, color: CURVE, halo: "#ffffff" });
    }
    water.ponds.forEach((p, i) => {
      const [x, y] = to(p.at);
      sheet.text(String(i + 1), [x, y + 1.2], { size: 3.4, align: 0.5, bold: true, color: "#0a3f91", halo: "#ffffff" });
    });
    for (const d of water.drains) {
      const [x, y] = to(d.at);
      const round = Array.from({ length: 20 }, (_, i) => [x + Math.cos(i * 0.31416) * 1.5, y + Math.sin(i * 0.31416) * 1.5]);
      sheet.line(round, { color: INK, fill: d.supposed ? "#ffffff" : INK, width: 0.35, closed: true });
    }
    mark(CURVE);
    say("Curvas cada " + depthText(contours.step, feet) + ". Los números son centímetros sobre lo más bajo.", { indent: 8 });
    skip(1.5);
    say(water.ponds.length ? "Agua que se queda: " + waterText(water.litres) + " en " + areaText(water.size, feet) : "No se queda agua de más de 1 cm de hondo.", { bold: true });
    water.ponds.slice(0, 12).forEach((p, i) => say(i + 1 + ". " + depthText(p.deep, feet) + " de hondo, " + areaText(p.size, feet) + ", " + waterText(p.litres) + (p.sure ? "" : ". Dudoso"), { indent: 2 }));
    skip(1.5);
    if (water.drains.some((d) => !d.supposed)) say("Círculo lleno: desagüe marcado.");
    if (water.drains.some((d) => d.supposed)) say("Círculo vacío: posible desagüe por el pretil, supuesto porque en esa área no se marcó ninguno. Confirma en la obra que se puede.");
    if (water.unknown.length) say(noDrain(water.unknown));
    if (water.ponds.some((p) => !p.sure)) say("Dudoso: desaparece si el modelo está inclinado 2 mm por metro.");
    skip(3);
    for (const n of notes) say(n, { size: 2.5, color: "#5b6773" });
  }
  return { blob: pdf.save(title), scale, pages: relief ? 2 : 1 };
}

/** El punto de un área que queda más lejos de sus orillas y de lo que tiene encima, y a cuánto queda: [x, y, metros]. Ahí cabe su nombre. */
export function roomiest({ outline, holes }) {
  const [xs, ys] = [outline.map((p) => p[0]), outline.map((p) => p[1])];
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const rings = [outline, ...holes.map((q) => q.outline)];
  let best = [...outline[0], 0];
  let most = -Infinity;
  for (let i = 1; i < 30; i += 1) {
    for (let j = 1; j < 30; j += 1) {
      const p = [x0 + ((x1 - x0) * i) / 30, y0 + ((y1 - y0) * j) / 30];
      let inside = false;
      let far = Infinity;
      for (const ring of rings) {
        ring.forEach((a, n) => {
          const b = ring[(n + 1) % ring.length];
          if (a[1] > p[1] !== b[1] > p[1] && p[0] < a[0] + ((p[1] - a[1]) * (b[0] - a[0])) / (b[1] - a[1])) inside = !inside;
          const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
          const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
          far = Math.min(far, Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy));
        });
      }
      if (inside && far > most) [best, most] = [[...p, far], far];
    }
  }
  return best;
}
