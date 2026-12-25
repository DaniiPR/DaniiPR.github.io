// Zonas excluidas de un mapa: cortar las líneas, ordenar los pedazos y rodear las zonas. Lo mismo que
// Exclusions.kt en la app del teléfono, con los mismos números.
//
// Todo va en metros sobre un plano, con puntos {x, y}. Las zonas llegan como ZoneArea de planner.js
// (este módulo no la importa: planner.js lo importa a él).

/**
 * A cuántos metros de una zona excluida terminan las líneas: al frenar en la punta y girar, un viento de
 * 6 m/s puede correr el dron más de 2 m.
 */
export const CLEARANCE = 3;
/** De una línea a la siguiente se va derecho si se pasa al menos a estos metros de la zona; si no, se rodea. */
export const DIRECT = 2.5;
/** Con cuánto margen se rodea una zona: el de los tránsitos y, si por ahí no se puede, cada vez menos. */
export const MARGINS = [10, 5, 3];
/** Un pedazo de línea más corto que esto (m), o que media separación entre fotos, no se vuela. */
export const MIN_PIECE = 3;
/** Diferencias más chicas que esto (m) no cambian el orden ni las celdas: son del redondeo. */
const TIE = 0.01;

const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y });
const dot = (a, b) => a.x * b.x + a.y * b.y;
const cross = (a, b) => a.x * b.y - a.y * b.x;
const meters = (a, b) => Math.sqrt((a.x - b.x) * (a.x - b.x) + (a.y - b.y) * (a.y - b.y));

/** Largo del camino de `from` a `to` por los puntos `via`. */
const pathMeters = (from, via, to) => {
  let sum = 0;
  let last = from;
  for (const p of [...via, to]) {
    sum += meters(last, p);
    last = p;
  }
  return sum;
};

// ---- Dónde se corta cada línea ----

/** El pedazo de la recta base + along·u dentro del círculo, como [desde, hasta]; null si no lo toca. */
function insideCircle(base, along, center, radius) {
  const w = sub(center, base);
  const off = cross(along, w);
  if (Math.abs(off) >= radius) return null;
  const half = Math.sqrt(radius * radius - off * off);
  return [dot(w, along) - half, dot(w, along) + half];
}

/** Para qué u queda a + b·u entre `low` y `high`. */
function between(a, b, low, high) {
  if (Math.abs(b) < 1e-12) return a > low && a < high ? [-Infinity, Infinity] : null;
  const p = (low - a) / b;
  const q = (high - a) / b;
  return [Math.min(p, q), Math.max(p, q)];
}

/** El pedazo de la recta a menos de `clearance` m del tramo de `a` a `b`; null si no se acerca. */
function nearSegment(base, along, a, b, clearance) {
  const found = [insideCircle(base, along, a, clearance), insideCircle(base, along, b, clearance)];
  const length = meters(a, b);
  if (length > 1e-9) {
    const e = { x: (b.x - a.x) / length, y: (b.y - a.y) / length };
    const w = sub(base, a);
    const lengthwise = between(dot(w, e), dot(along, e), 0, length);
    const sideways = between(cross(e, w), cross(e, along), -clearance, clearance);
    if (lengthwise && sideways) {
      const from = Math.max(lengthwise[0], sideways[0]);
      const to = Math.min(lengthwise[1], sideways[1]);
      if (from < to) found.push([from, to]);
    }
  }
  const real = found.filter(Boolean);
  if (!real.length) return null;
  // Lo que queda cerca de un tramo es una figura convexa: un solo pedazo de la recta.
  return [Math.min(...real.map((r) => r[0])), Math.max(...real.map((r) => r[1]))];
}

/** Los pedazos de la recta base + along·u dentro de la zona o a menos de `clearance` m de su borde. */
export function blockedRanges(area, base, along, clearance) {
  if (area.circle) {
    const range = insideCircle(base, along, area.center, area.radius + clearance);
    return range ? [range] : [];
  }
  const polygon = area.polygon;
  const ranges = [];
  const hits = [];
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i];
    const b = polygon[(i + 1) % polygon.length];
    const near = nearSegment(base, along, a, b, clearance);
    if (near) ranges.push(near);
    const sa = cross(along, sub(a, base));
    const sb = cross(along, sub(b, base));
    if (sa < 0 !== sb < 0) {
      const k = sa / (sa - sb);
      hits.push(dot(sub({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k }, base), along));
    }
  }
  hits.sort((p, q) => p - q);
  for (let i = 0; i + 1 < hits.length; i += 2) ranges.push([hits[i], hits[i + 1]]);
  return ranges;
}

/**
 * Lo que queda de la línea base + along·u, de u = `low` a `high`, a CLEARANCE m o más de las zonas:
 * [desde, hasta] de cada pedazo, en orden. Los pedazos de menos de `minimum` m no cuentan (salvo la
 * línea entera, si ninguna zona la toca).
 */
export function freePieces(areas, base, along, low, high, minimum) {
  const blocks = areas
    .flatMap((area) => blockedRanges(area, base, along, CLEARANCE))
    .filter(([from, to]) => to > low && from < high)
    .sort((p, q) => p[0] - q[0]);
  if (!blocks.length) return [{ from: low, to: high, cut: false }];
  const pieces = [];
  let at = low;
  for (const [from, to] of blocks) {
    if (from - at > 0) pieces.push({ from: at, to: from, cut: true });
    at = Math.max(at, to);
  }
  if (high - at > 0) pieces.push({ from: at, to: high, cut: true });
  return pieces.filter((p) => p.to - p.from >= minimum);
}

/**
 * Desde qué largo se vuela un pedazo cortado: más corto que MIN_PIECE no vale el giro, pero nunca
 * se deja sin fotos más de media separación.
 */
export const minimumPiece = (photoSpacing) => Math.min(MIN_PIECE, photoSpacing / 2);

/**
 * Dónde van las fotos en un pedazo cortado de `length` m, como fracción: a la separación de siempre
 * y centradas, para que en ninguna punta falte más de media separación.
 */
export function centeredPhotos(length, spacing) {
  const count = Math.floor(length / spacing + 1e-9) + 1;
  const first = (length - (count - 1) * spacing) / 2;
  return Array.from({ length: count }, (_, k) => Math.min(1, Math.max(0, (first + k * spacing) / length)));
}

// ---- En qué orden se vuelan los pedazos ----

/**
 * Junta en celdas los pedazos de líneas vecinas que se tocan uno a uno: cada celda se vuela en
 * zigzag sin rodear nada. Cuando una zona parte una línea, o dos pedazos se vuelven a juntar,
 * empiezan celdas nuevas (descomposición boustrophedon). `lines`: por línea, sus pedazos en orden.
 */
export function cellsOf(lines) {
  const cells = [];
  const touch = (p, q) => Math.min(p.to, q.to) - Math.max(p.from, q.from) > TIE;
  let open = [];
  for (const pieces of lines) {
    open = pieces.map((piece) => {
      const before = open.filter((it) => touch(it.piece, piece));
      let cell = before.length === 1 && pieces.filter((it) => touch(before[0].piece, it)).length === 1 ? before[0].cell : null;
      if (!cell) {
        cell = [];
        cells.push(cell);
      }
      cell.push(piece);
      return { piece, cell };
    });
  }
  return cells;
}

/**
 * Cómo ir de un punto a otro sin acercarse a las zonas: {via, length}, con los puntos intermedios
 * (vacío = derecho), o null si no hay por dónde. `route`: ZonePlanner.route con margen y mínimo.
 */
export function linker(areas, route) {
  const room = (p) => areas.reduce((least, area) => (area.apart(p, p, least) ? least : Math.min(least, area.distance(p, p))), DIRECT);
  return (from, to) => {
    const need = Math.min(room(from), room(to)) - 1e-6;
    if (areas.every((area) => area.apart(from, to, need) || (!area.crosses(from, to) && area.distance(from, to) >= need))) return { via: [], length: meters(from, to) };
    for (const margin of MARGINS) {
      const via = route(from, to, margin, DIRECT);
      if (via) return { via, length: pathMeters(from, via, to) };
    }
    return null;
  };
}

/** Un barrido en zigzag de la celda: `option` 1 y 3 = desde la última línea; 2 y 3 = la primera, al revés. */
function sweep(cell, option) {
  const lines = option % 2 === 1 ? [...cell].reverse() : cell;
  const backwards = option >= 2 ? 0 : 1;
  return lines.map((piece, i) => {
    const flipped = i % 2 === backwards;
    return { piece, flipped, start: flipped ? piece.b : piece.a, end: flipped ? piece.a : piece.b };
  });
}

/** Vuela las celdas de `pool` a las que se llega, siempre la más cercana: {legs, rest}. `linked`: ya viene volando de `near`. */
function flyCells(pool, near, linked, link) {
  const pending = [...pool];
  const legs = [];
  let at = near;
  while (pending.length) {
    const options = pending.flatMap((cell) =>
      [0, 1, 2, 3].map((option) => {
        const legsOf = sweep(cell, option);
        return { cell, legsOf, straight: at ? meters(at, legsOf[0].start) : 0 };
      }),
    );
    // Al empezar el mapa solo importa qué queda cerca: el camino hasta ahí es un tránsito.
    const flying = at && (linked || legs.length);
    const reach = (it) => {
      if (it.step === undefined) it.step = flying ? link(at, it.legsOf[0].start) : { via: [], length: it.straight };
      return it.step;
    };
    // Lo que mide el camino más corto, empezando por lo más cercano: así casi ningún otro hay que buscarlo.
    let shortest = Infinity;
    for (const it of [...options].sort((p, q) => p.straight - q.straight)) {
      if (it.straight >= shortest) break;
      shortest = Math.min(shortest, reach(it)?.length ?? Infinity);
    }
    let best = null;
    for (const it of options) {
      if (it.straight > shortest + 2 * TIE || (best && it.straight >= best.step.length - TIE)) continue;
      const step = reach(it);
      if (step && (!best || step.length < best.step.length - TIE)) best = it;
    }
    if (!best) break;
    pending.splice(pending.indexOf(best.cell), 1);
    let via = best.step.via;
    for (let i = 0; i < best.legsOf.length; i++) {
      const leg = best.legsOf[i];
      if (i > 0) {
        const step = link(at, leg.start);
        if (!step) {
          // Una zona entre dos líneas corta la celda: lo que falta es otra.
          pending.push(best.legsOf.slice(i).map((it) => it.piece));
          break;
        }
        via = step.via;
      }
      legs.push({ ...leg, via });
      at = leg.end;
    }
  }
  return { legs, rest: pending };
}

/**
 * El orden de las celdas: cada una en zigzag, por la esquina más cercana a donde acabó la anterior.
 * Devuelve {legs, unreached}: los pedazos en orden, cada uno con su sentido y `via` (los puntos para
 * llegar rodeando), y cuántos no se vuelan por quedar encerrados entre zonas.
 *
 * La primera es la más cercana a `near`. Si desde ahí no se llega a todo y lo encerrado es más
 * grande, se vuela eso otro: el mapa no se queda en un rincón. Con `linked` el dron ya viene
 * volando el mapa y solo cuenta lo que se alcanza desde `near`.
 */
export function orderCells(cells, near, linked, link) {
  const total = cells.reduce((sum, cell) => sum + cell.length, 0);
  let pool = cells;
  let best = { legs: [], size: 0 };
  while (pool.length) {
    const { legs, rest } = flyCells(pool, near, linked, link);
    const size = legs.reduce((sum, leg) => sum + meters(leg.start, leg.end), 0);
    if (size > best.size + TIE) best = { legs, size };
    pool = rest;
    if (linked || !legs.length) break;
  }
  return { legs: best.legs, unreached: total - best.legs.length };
}

// ---- Cuánta área tapan ----

/** Los pedazos [desde, hasta] de la horizontal a la altura `y` dentro del polígono. */
function rowInside(polygon, y) {
  const hits = [];
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i];
    const b = polygon[(i + 1) % polygon.length];
    if (a.y > y !== b.y > y) hits.push(a.x + ((b.x - a.x) * (y - a.y)) / (b.y - a.y));
  }
  hits.sort((p, q) => p - q);
  const rows = [];
  for (let i = 0; i + 1 < hits.length; i += 2) rows.push([hits[i], hits[i + 1]]);
  return rows;
}

/** Los m² de `polygon` que tapan las zonas `holes` (polígonos), sin contar dos veces donde se enciman. */
export function coveredArea(polygon, holes) {
  if (!holes.length) return 0;
  // Entre dos alturas seguidas donde hay una esquina o un cruce de bordes, el ancho cambia parejo:
  // la mitad de la franja da el área exacta.
  const edges = [polygon, ...holes].flatMap((p) => p.map((a, i) => [a, p[(i + 1) % p.length]]));
  const heights = edges.map(([a]) => a.y);
  for (let i = 0; i < edges.length; i++) {
    for (let j = i + 1; j < edges.length; j++) {
      const [a, b] = edges[i];
      const [c, d] = edges[j];
      if (Math.max(a.y, b.y) <= Math.min(c.y, d.y) || Math.max(c.y, d.y) <= Math.min(a.y, b.y)) continue;
      const u = sub(b, a);
      const v = sub(d, c);
      const turn = cross(u, v);
      if (turn === 0) continue;
      const t = cross(sub(c, a), v) / turn;
      const s = cross(sub(c, a), u) / turn;
      if (t > 0 && t < 1 && s > 0 && s < 1) heights.push(a.y + u.y * t);
    }
  }
  heights.sort((p, q) => p - q);
  let sum = 0;
  for (let i = 1; i < heights.length; i++) {
    const height = heights[i] - heights[i - 1];
    if (height < 1e-9) continue;
    const y = (heights[i] + heights[i - 1]) / 2;
    const inside = rowInside(polygon, y);
    const taken = holes.flatMap((hole) => rowInside(hole, y)).sort((p, q) => p[0] - q[0]);
    for (const [low, high] of inside) {
      let at = low;
      for (const [from, to] of taken) {
        const a = Math.max(at, from);
        const b = Math.min(high, to);
        if (b > a) {
          sum += (b - a) * height;
          at = b;
        }
      }
    }
  }
  return sum;
}
