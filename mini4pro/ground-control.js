/**
 * Los puntos de control de una misión: cuántas fotos previstas ven bien cada blanco, si están bien
 * repartidos, dónde conviene ponerlos y de qué tamaño. Igual que GroundControl.kt de la app, con los
 * mismos números.
 *
 * Se cuentan las fotos del plan (las mismas de la vista previa) con el rumbo y la inclinación de la
 * cámara, sobre un suelo al nivel del despegue.
 */
import { CorridorPlanner, FlightPreview, Geo, PlanPlanner, ZonePlanner, cameraFor, compass, newControlPoint, num, projection } from "./planner.js?v=20261225x";

const rad = (degrees) => (degrees * Math.PI) / 180;

/** Los polígonos que se fotografían: el área de los mapas y la franja de los corredores encendidos. */
const surveyed = (plan) =>
  plan.components
    .filter((c) => c.enabled)
    .map((c) => (c.type === "map" ? c.boundary : c.type === "corridor" ? CorridorPlanner.outline(c) : []))
    .filter((polygon) => polygon.length >= 3);

/** Donde no se propone un blanco: las zonas restringidas y lo excluido de los mapas. */
const forbidden = (plan) => [
  ...ZonePlanner.active(plan).map(ZonePlanner.outline),
  ...plan.components.filter((c) => c.enabled && c.type === "map").flatMap((c) => (c.exclusions ?? []).filter((polygon) => polygon.length >= 3)),
];

// ---- Geometría plana, en metros ----

const cross = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

/** El contorno convexo, en contra de las agujas del reloj y sin puntos en medio de un lado. */
function hull(points) {
  const sorted = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  if (sorted.length < 3) return sorted;
  const half = (list) => {
    const chain = [];
    for (const p of list) {
      while (chain.length >= 2 && cross(chain.at(-2), chain.at(-1), p) <= 1e-6) chain.pop();
      chain.push(p);
    }
    chain.pop();
    return chain;
  };
  return [...half(sorted), ...half(sorted.reverse())];
}

function polygonArea(polygon) {
  let sum = 0;
  polygon.forEach((p, i) => {
    const q = polygon[(i + 1) % polygon.length];
    sum += p.x * q.y - q.x * p.y;
  });
  return Math.abs(sum) / 2;
}

/** El centro de un polígono (de su superficie, no de sus esquinas). */
function centerOf(polygon) {
  let [x, y, sum] = [0, 0, 0];
  polygon.forEach((p, i) => {
    const q = polygon[(i + 1) % polygon.length];
    const k = p.x * q.y - q.x * p.y;
    x += (p.x + q.x) * k;
    y += (p.y + q.y) * k;
    sum += k;
  });
  if (Math.abs(sum) < 1e-6) return { x: polygon.reduce((s, p) => s + p.x, 0) / polygon.length, y: polygon.reduce((s, p) => s + p.y, 0) / polygon.length };
  return { x: x / (3 * sum), y: y / (3 * sum) };
}

/** Lo que `polygon` tiene dentro del contorno convexo `clip`. */
function clipped(polygon, clip) {
  let result = polygon;
  clip.forEach((a, i) => {
    const b = clip[(i + 1) % clip.length];
    const input = result;
    result = [];
    input.forEach((p, k) => {
      const q = input[(k + 1) % input.length];
      const [dp, dq] = [cross(a, b, p), cross(a, b, q)];
      if (dp >= 0) result.push(p);
      if (dp >= 0 !== dq >= 0) {
        const f = dp / (dp - dq);
        result.push({ x: p.x + (q.x - p.x) * f, y: p.y + (q.y - p.y) * f });
      }
    });
  });
  return result;
}

function inside(polygon, p) {
  let hit = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [a, b] = [polygon[i], polygon[j]];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) hit = !hit;
  }
  return hit;
}

/** Metros de `p` al borde de un polígono. */
function toEdge(polygon, p) {
  let best = Infinity;
  polygon.forEach((a, i) => {
    const b = polygon[(i + 1) % polygon.length];
    const [dx, dy] = [b.x - a.x, b.y - a.y];
    const length = dx * dx + dy * dy;
    const f = length > 0 ? Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length)) : 0;
    best = Math.min(best, Math.hypot(p.x - a.x - f * dx, p.y - a.y - f * dy));
  });
  return best;
}

/**
 * Las esquinas de un área (hasta cuatro): lo más cerca que llega a cada esquina del rectángulo más
 * chico, girado como haga falta, en el que cabe.
 */
function cornersOf(outline) {
  let best = Infinity;
  let rectangle = [];
  outline.forEach((a, i) => {
    const b = outline[(i + 1) % outline.length];
    const length = distance(a, b);
    if (length < 1e-6) return;
    const [ux, uy] = [(b.x - a.x) / length, (b.y - a.y) / length];
    const us = outline.map((p) => p.x * ux + p.y * uy);
    const vs = outline.map((p) => -p.x * uy + p.y * ux);
    const [u0, u1, v0, v1] = [Math.min(...us), Math.max(...us), Math.min(...vs), Math.max(...vs)];
    const size = (u1 - u0) * (v1 - v0);
    // Con el mismo tamaño queda el primero: que un error de redondeo no cambie el orden.
    if (size >= best * (1 - 1e-9)) return;
    best = size;
    rectangle = [[u0, v0], [u1, v0], [u1, v1], [u0, v1]].map(([u, v]) => ({ x: u * ux - v * uy, y: u * uy + v * ux }));
  });
  const corners = [];
  for (const corner of rectangle) {
    let nearest = null;
    for (const p of outline) if (!nearest || distance(p, corner) < distance(nearest, corner) - 1e-6) nearest = p;
    if (!corners.includes(nearest)) corners.push(nearest);
  }
  return corners;
}

// ---- Las fotos ----

/** Las fotos de la última misión: al mover un punto de control no cambian, no hay que volver a calcularlas. */
let known = { key: null, photos: [] };

/**
 * Las fotos del plan, listas para saber qué ven: dónde está la cámara, hacia dónde mira, su lado
 * derecho y su lado de arriba, y lo que abarca a 1 m. station cambia cuando el dron se mueve: las que
 * se toman desde el mismo sitio (AEB o una panorámica) cuentan como una.
 */
function photosOf(plan) {
  const flying = plan.components.filter((c) => c.type !== "gcp");
  const key = JSON.stringify([flying, plan.takeoff ?? null, plan.transitSpeed, plan.finishAction, plan.drone ?? null]);
  if (known.key === key) return known.photos;
  const photos = [];
  let station = 0;
  let last = null;
  const timeline = FlightPreview.timeline({ ...plan, components: flying });
  for (const { time, position } of timeline.shots) {
    let state = FlightPreview.at(timeline, time);
    // La última foto de un sitio cae justo cuando el dron se va: cuenta cómo estaba antes de irse.
    if (state.kind === "transit" || !state.component) state = FlightPreview.at(timeline, time - 1e-6);
    const { component, altitude } = state;
    if (!component || !(altitude > 1)) continue;
    if (!last || Geo.distance(last.position, position) > 0.5 || Math.abs(last.altitude - altitude) > 0.5) station++;
    last = { position, altitude };
    const camera = cameraFor(component);
    const [yaw, pitch] = [rad(state.heading), rad(state.pitch)];
    photos.push({
      position,
      altitude,
      station,
      forward: [Math.sin(yaw) * Math.cos(pitch), Math.cos(yaw) * Math.cos(pitch), Math.sin(pitch)],
      right: [Math.cos(yaw), -Math.sin(yaw)],
      up: [-Math.sin(yaw) * Math.sin(pitch), -Math.cos(yaw) * Math.sin(pitch), Math.cos(pitch)],
      halfWidth: camera.sensorWidthMm / (2 * camera.focalLengthMm * state.zoom),
      halfHeight: camera.sensorHeightMm / (2 * camera.focalLengthMm * state.zoom),
    });
  }
  known = { key, photos };
  return photos;
}

const list = (names) => {
  const shown = names.length > 4 ? [...names.slice(0, 3), `${names.length - 3} más`] : names;
  return shown.length > 1 ? `${shown.slice(0, -1).join(", ")} y ${shown.at(-1)}` : shown[0];
};

export const GroundControl = {
  /** Un punto que se ve en menos fotos que esto no se puede ubicar bien. */
  MIN_PHOTOS: 3,
  /** Los puntos de control que se recomiendan como mínimo. */
  MIN_CONTROL: 5,
  MAX_CONTROL: 15,
  /** Un punto se ve bien si queda a esta parte del ancho de la foto de su borde. */
  EDGE: 0.1,
  /** Más de lado que esto (grados desde la vertical), el blanco sale demasiado aplastado para leerlo. */
  MAX_TILT: 60,
  /** Los puntos de control tienen que encerrar al menos esta parte del área. */
  MIN_SPREAD: 0.4,
  /** Una esquina tiene un punto cerca si está a esta parte de la diagonal del área. */
  CORNER: 0.25,
  /** Un punto cada 2 hectáreas. */
  PER_HECTARE: 0.5,
  /** Metros que se deja entre un punto propuesto y una zona por donde no pasar. */
  CLEARANCE: 3,

  /** Las fotos del plan que ven un lugar del suelo: {seen, good}. good: las que lo ven lejos del borde. */
  photos(plan, position) {
    const pr = projection(position);
    let seen = 0;
    let good = 0;
    let lastSeen = 0;
    let lastGood = 0;
    const steepest = Math.cos(rad(GroundControl.MAX_TILT));
    for (const photo of photosOf(plan)) {
      const camera = pr.toLocal(photo.position);
      const [dx, dy, dz] = [-camera.x, -camera.y, -photo.altitude];
      const depth = dx * photo.forward[0] + dy * photo.forward[1] + dz * photo.forward[2];
      if (depth <= 0 || photo.altitude < steepest * Math.hypot(dx, dy, dz)) continue;
      const x = Math.abs((dx * photo.right[0] + dy * photo.right[1]) / depth);
      const y = Math.abs((dx * photo.up[0] + dy * photo.up[1] + dz * photo.up[2]) / depth);
      if (x > photo.halfWidth || y > photo.halfHeight) continue;
      if (photo.station !== lastSeen) seen++;
      lastSeen = photo.station;
      if (Math.min(photo.halfWidth - x, photo.halfHeight - y) < GroundControl.EDGE * 2 * photo.halfWidth) continue;
      if (photo.station !== lastGood) good++;
      lastGood = photo.station;
    }
    return { seen, good };
  },

  /** Si la misión toma fotos: sin ellas no hay nada que contar. */
  hasPhotos: (plan) => photosOf(plan).length > 0,

  /**
   * La revisión de los puntos de control encendidos: {points: [{componentId, index, seen, good}],
   * control, check, warnings}. Sin puntos no dice nada.
   */
  review(plan) {
    const all = plan.components
      .filter((c) => c.type === "gcp" && c.enabled)
      .flatMap((c) => c.points.map((point, index) => ({ componentId: c.id, index, point })));
    const flies = GroundControl.hasPhotos(plan);
    const points = all.map(({ componentId, index, point }) => ({ componentId, index, ...(flies ? GroundControl.photos(plan, point.position) : { seen: 0, good: 0 }) }));
    const control = all.filter(({ point }) => !point.check).map(({ point }) => point.position);
    const check = all.length - control.length;
    const warnings = [];
    if (!all.length) return { points, control: 0, check: 0, photos: flies, warnings };

    if (flies) {
      const out = all.filter((_, i) => points[i].seen === 0).map(({ point }) => point.name);
      const few = all.filter((_, i) => points[i].seen > 0 && points[i].good < GroundControl.MIN_PHOTOS).map(({ point }) => point.name);
      if (out.length) warnings.push(out.length === 1 ? `${out[0]} no sale en ninguna foto: está fuera de lo que cubre la misión.` : `${list(out)} no salen en ninguna foto: están fuera de lo que cubre la misión.`);
      if (few.length) warnings.push(`${list(few)} se ${few.length === 1 ? "ve" : "ven"} bien en menos de ${GroundControl.MIN_PHOTOS} fotos: ${few.length === 1 ? "ponlo" : "ponlos"} más adentro del área.`);
    }
    if (control.length < GroundControl.MIN_CONTROL) {
      const have = control.length === 0 ? "No hay puntos de control" : control.length === 1 ? "Hay un solo punto de control" : `Hay ${control.length} puntos de control`;
      warnings.push(`${have}: lo recomendado son ${GroundControl.MIN_CONTROL} o más.`);
    }
    if (!check) warnings.push("No hay puntos de comprobación: con uno o más se sabe cuánto error tiene el modelo de verdad.");
    const spread = GroundControl.spread(plan, control);
    if (spread && control.length >= 3) {
      if (spread.covered < GroundControl.MIN_SPREAD) warnings.push(`Los puntos de control encierran el ${Math.floor(spread.covered * 100 + 1e-6)} % del área: repártelos hasta las orillas.`);
      else if (spread.corners.length) warnings.push(`No hay puntos de control cerca de ${spread.corners.length === 1 ? "la esquina" : "las esquinas"} ${list(spread.corners)}.`);
    }
    const targets = new Map();
    for (const { point } of all) if (point.target !== null) targets.set(point.target, [...(targets.get(point.target) ?? []), point.name]);
    for (const [target, names] of targets) if (names.length > 1) warnings.push(`El blanco ${target} está en ${names.length} puntos: ${list(names)}.`);
    const names = new Map();
    for (const { point } of all) names.set(point.name, (names.get(point.name) ?? 0) + 1);
    for (const [name, count] of names) if (count > 1) warnings.push(`Hay ${count} puntos que se llaman ${name}.`);
    // Recién propuestos ninguno tiene elevación; si unos sí y otros no, falta copiarla.
    const flat = all.filter(({ point }) => point.elevation === null).map(({ point }) => point.name);
    if (flat.length && flat.length < all.length) warnings.push(`A ${list(flat)} le${flat.length === 1 ? "" : "s"} falta la elevación.`);
    return { points, control: control.length, check, photos: flies, warnings };
  },

  /**
   * Cómo se reparten los puntos de control: {covered: la parte del área que encierran, corners: las
   * esquinas sin ninguno cerca («NE»)}. null si la misión no tiene un área.
   */
  spread(plan, control) {
    const polygons = surveyed(plan);
    if (!polygons.length) return null;
    const pr = projection(Geo.centroid(polygons.flat()));
    const area = hull(polygons.flat().map((p) => pr.toLocal(p)));
    if (area.length < 3) return null;
    const points = control.map((p) => pr.toLocal(p));
    const ring = hull(points);
    const covered = ring.length < 3 ? 0 : polygonArea(clipped(ring, area)) / polygonArea(area);
    const corners = cornersOf(area);
    const middle = centerOf(area);
    const reach = GroundControl.CORNER * Math.max(...area.flatMap((a) => area.map((b) => distance(a, b))));
    const alone = corners.filter((corner) => !points.some((p) => distance(p, corner) <= reach));
    return { covered, corners: alone.map((corner) => compass((Math.atan2(corner.x - middle.x, corner.y - middle.y) * 180) / Math.PI)) };
  },

  /**
   * Dónde poner los puntos: cerca de las esquinas (un poco hacia adentro), en el centro y los demás lo
   * más lejos posible unos de otros, siempre dentro del área y fuera de las zonas restringidas y lo
   * excluido. Uno cada 2 hectáreas, de 5 a 15, y además uno de comprobación por cada 5. Vacío si la
   * misión no tiene un área.
   */
  propose(plan) {
    const polygons = surveyed(plan);
    if (!polygons.length) return [];
    const pr = projection(Geo.centroid(polygons.flat()));
    const areas = polygons.map((polygon) => polygon.map((p) => pr.toLocal(p)));
    const blocked = forbidden(plan).map((polygon) => polygon.map((p) => pr.toLocal(p)));
    const total = areas.reduce((sum, polygon) => sum + polygonArea(polygon), 0);
    if (!(total > 1)) return [];
    const all = areas.flat();
    const [x0, x1] = [Math.min(...all.map((p) => p.x)), Math.max(...all.map((p) => p.x))];
    const [y0, y1] = [Math.min(...all.map((p) => p.y)), Math.max(...all.map((p) => p.y))];
    const step = Math.sqrt(total / 900);

    // Todos los sitios donde cabe un punto, lejos del borde si se puede (en una franja angosta, menos).
    const free = (p) => blocked.every((polygon) => !inside(polygon, p) && toEdge(polygon, p) >= GroundControl.CLEARANCE);
    const fits = (p, margin) => areas.some((polygon) => inside(polygon, p) && toEdge(polygon, p) >= margin) && free(p);
    const grid = [];
    for (let j = 0; y0 + (j + 0.5) * step < y1; j++) {
      for (let i = 0; x0 + (i + 0.5) * step < x1; i++) {
        const p = { x: x0 + (i + 0.5) * step, y: y0 + (j + 0.5) * step };
        if (areas.some((polygon) => inside(polygon, p))) grid.push(p);
      }
    }
    let margin = Math.sqrt(total) / 20;
    let places = grid.filter((p) => fits(p, margin));
    if (!places.length) {
      margin /= 3;
      places = grid.filter((p) => fits(p, margin));
    }
    if (!places.length) {
      margin = 0;
      places = grid.filter(free);
    }
    if (!places.length) return [];

    // Encimados (un mapa hacia abajo y otro inclinado de lo mismo), el área cuenta una vez.
    const hectares = (areas.length === 1 ? total : grid.length * step * step) / 10000;
    const control = Math.min(GroundControl.MAX_CONTROL, Math.max(GroundControl.MIN_CONTROL, Math.ceil(hectares * GroundControl.PER_HECTARE - 1e-9)));
    const outline = hull(all);
    const middle = centerOf(outline);
    const chosen = [];
    const nearest = (p) => {
      if (fits(p, margin)) return p;
      let best = null;
      for (const place of places) if (!best || distance(place, p) < distance(best, p) - 1e-6) best = place;
      return best;
    };
    const add = (p) => {
      if (!chosen.some((other) => distance(other, p) < step)) chosen.push(p);
    };
    for (const corner of cornersOf(outline)) add(nearest({ x: corner.x + (middle.x - corner.x) * 0.2, y: corner.y + (middle.y - corner.y) * 0.2 }));
    add(nearest(middle));
    const count = control + Math.ceil(control / 5);
    while (chosen.length < count) {
      let best = null;
      let far = step;
      for (const place of places) {
        const gap = Math.min(...chosen.map((other) => distance(other, place)));
        if (gap > far + 1e-6) [best, far] = [place, gap];
      }
      if (!best) break;
      chosen.push(best);
    }
    const r7 = (x) => Math.round(x * 1e7) / 1e7;
    // Los de comprobación son los últimos, pero nunca a costa de los tres primeros de control.
    const controls = Math.max(3, Math.min(control, chosen.length - Math.ceil(chosen.length / 6)));
    return chosen.map((p, i) => {
      const g = pr.toGeo(p);
      return newControlPoint(`GCP${i + 1}`, [r7(g[0]), r7(g[1])], { check: i >= controls });
    });
  },

  /**
   * De qué tamaño hacer los blancos para que se lean, en centímetros, con los centímetros por píxel de
   * la misión (los más grandes, si hay varios mapas): {gsd, center, coded, board}. Codificados: el
   * círculo del centro de 12 px y el blanco entero de 3.5 veces eso; de tablero o de cruz: 15 px de lado.
   */
  targetSize(plan) {
    const gsds = PlanPlanner.plan(plan)
      .items.filter((item) => item.component.enabled && (item.component.type === "map" || item.component.type === "corridor") && item.result?.gsdCmPerPx > 0)
      .map((item) => item.result.gsdCmPerPx);
    if (!gsds.length) return null;
    const gsd = Math.max(...gsds);
    const up = (cm) => Math.ceil(cm - 1e-9);
    return { gsd, center: up(12 * gsd), coded: up(42 * gsd), board: up(15 * gsd) };
  },

  /** El tamaño de los blancos en una frase, o null sin un mapa. */
  targetText(plan) {
    const size = GroundControl.targetSize(plan);
    if (!size) return null;
    return `Con ${num(size.gsd, 2)} cm por píxel, los blancos codificados tienen que medir al menos ${size.coded} cm (el círculo del centro, ${size.center} cm) y los de tablero o de cruz, ${size.board} cm de lado.`;
  },
};
