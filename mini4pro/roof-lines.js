// El polígono que mejor explica un mapa de "adentro o afuera", hecho solo con rectas que se ven. Las rectas parten el plano en pedazos y un
// corte mínimo decide cuáles son del edificio: donde el borde está tapado sigue la recta de lo que sí se ve, y las esquinas son cruces
// de dos rectas, así que no hay picos ni esquinas cortadas. Sin DOM.

/** El corte más barato: `want[i]` > 0 si el pedazo quiere quedar adentro (y cuánto), `links` = [a, b, costo]. Devuelve { cost, inside }. */
export function cheapestCut(want, links) {
  const n = want.length;
  const [source, sink] = [n, n + 1];
  const [to, room, next, head] = [[], [], [], new Int32Array(n + 2).fill(-1)];
  const join = (a, b, ab, ba) => {
    to.push(b, a);
    room.push(ab, ba);
    next.push(head[a], head[b]);
    head[a] = to.length - 2;
    head[b] = to.length - 1;
  };
  want.forEach((v, i) => (v > 0 ? join(source, i, v, 0) : v < 0 && join(i, sink, -v, 0)));
  for (const [a, b, c] of links) join(a, b, c, c);
  const tiny = 1e-9;
  let cost = 0;
  const depth = new Int32Array(n + 2);
  const at = new Int32Array(n + 2);
  const levels = () => {
    depth.fill(-1);
    depth[source] = 0;
    const line = [source];
    for (let k = 0; k < line.length; k += 1) {
      for (let e = head[line[k]]; e >= 0; e = next[e]) if (room[e] > tiny && depth[to[e]] < 0) (depth[to[e]] = depth[line[k]] + 1), line.push(to[e]);
    }
    return depth[sink] >= 0;
  };
  while (levels()) {
    at.set(head);
    for (;;) {
      // Un camino hasta el final por donde quede espacio.
      const path = [];
      let i = source;
      while (i !== sink) {
        while (at[i] >= 0 && !(room[at[i]] > tiny && depth[to[at[i]]] === depth[i] + 1)) at[i] = next[at[i]];
        if (at[i] >= 0) {
          path.push(at[i]);
          i = to[at[i]];
        } else {
          if (i === source) break;
          i = to[path[path.length - 1] ^ 1];
          at[i] = next[path.pop()];
        }
      }
      if (i !== sink) break;
      const push = Math.min(...path.map((e) => room[e]));
      for (const e of path) (room[e] -= push), (room[e ^ 1] += push);
      cost += push;
    }
  }
  return { cost, inside: Uint8Array.from(want, (_, i) => (depth[i] >= 0 ? 1 : 0)) };
}

const along = (l) => [Math.cos(l.angle), Math.sin(l.angle)];
const offset = (l, [x, y]) => (y - l.center[1]) * Math.cos(l.angle) - (x - l.center[0]) * Math.sin(l.angle);
const turn = (a, b) => ((((a - b) % Math.PI) + Math.PI * 1.5) % Math.PI) - Math.PI / 2;
const quarter = (a, b) => turn(2 * a, 2 * b) / 2;

/** La recta que pasa por unos puntos con peso, [x, y, peso]. */
export function lineThrough(points) {
  let [n, x, y] = [0, 0, 0];
  for (const [a, b, k] of points) (n += k), (x += a * k), (y += b * k);
  const center = [x / n, y / n];
  let [xx, xy, yy] = [0, 0, 0];
  for (const [a, b, k] of points) (xx += k * (a - center[0]) ** 2), (xy += k * (a - center[0]) * (b - center[1])), (yy += k * (b - center[1]) ** 2);
  return { center, angle: Math.atan2(2 * xy, xx - yy) / 2 };
}

/**
 * Junta los lados que son la misma recta y los pone a escuadra con el edificio cuando lo medido lo permite.
 * `sides`: [{ a, b, seen }]. Devuelve [{ center, angle, length }] de más a menos larga.
 */
export function commonLines(sides, { near = 0.05, least = 0.35, axis = null } = {}) {
  const list = sides
    .map((s) => ({ ...s, length: Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]), angle: Math.atan2(s.b[1] - s.a[1], s.b[0] - s.a[0]), center: [(s.a[0] + s.b[0]) / 2, (s.a[1] + s.b[1]) / 2] }))
    .filter((s) => s.length >= least)
    .sort((a, b) => b.length - a.length);
  if (!list.length) return { lines: [], axis: 0 };
  // El rumbo que comparten más metros de borde, contando a escuadra.
  const vote = (t) => list.reduce((s, l) => s + (Math.abs(quarter(l.angle, t)) < 0.035 ? l.length : 0), 0);
  let main = axis ?? list.reduce((b, l) => (vote(l.angle) > vote(b.angle) ? l : b)).angle;
  if (axis === null) {
    const like = list.filter((l) => Math.abs(quarter(l.angle, main)) < 0.035);
    main += like.reduce((s, l) => s + quarter(l.angle, main) * l.length ** 2, 0) / like.reduce((s, l) => s + l.length ** 2, 0);
  }
  // Una esquina que el modelo redondeó sale como un lado corto en diagonal: se prueban también las rectas a escuadra por sus puntas.
  const corners = list.filter((l) => l.length < 1.6 && Math.abs(quarter(l.angle, main)) > 0.06)
    .flatMap((l) => [l.a, l.b].flatMap((p) => [main, main + Math.PI / 2].map((angle) => ({ a: p, b: p, center: p, angle, length: 0.1 }))));
  const lines = [];
  for (const l of [...list, ...corners]) {
    const off = quarter(l.angle, main);
    // Un lado corto no sabe bien su rumbo: si se parece al del edificio, es ese.
    const angle = Math.abs(off) < 0.3 && (Math.abs(off) * l.length) / 2 < 0.03 + 0.03 / Math.max(1, l.length) ? l.angle - off : l.angle;
    const same = lines.find((q) => Math.abs(turn(q.angle, angle)) < 0.03 + 0.03 / Math.max(0.5, l.length) && Math.max(Math.abs(offset(q, l.a)), Math.abs(offset(q, l.b))) < near);
    if (same) {
      const shift = (offset(same, l.center) * l.length) / (same.length + l.length);
      same.center = [same.center[0] - Math.sin(same.angle) * shift, same.center[1] + Math.cos(same.angle) * shift];
      same.length += l.length;
    } else lines.push({ center: l.center, angle, length: l.length, square: Math.abs(quarter(angle, main)) < 1e-6 });
  }
  return { lines: lines.sort((a, b) => b.length - a.length), axis: main };
}

/** Dónde se cruzan dos rectas; null si van casi parejas. */
function crossing(p, q) {
  const [dx, dy] = along(p);
  const [ex, ey] = along(q);
  const det = dx * ey - dy * ex;
  if (Math.abs(det) < 0.02) return null;
  const t = ((q.center[0] - p.center[0]) * ey - (q.center[1] - p.center[1]) * ex) / det;
  return [p.center[0] + t * dx, p.center[1] + t * dy];
}

/**
 * Los polígonos que mejor explican el mapa. `field` = { w, h, cell, x0, y0, want, edge }: `want` dice cuánto quiere cada celda quedar adentro
 * (1 seguro, 0 no se sabe, -1 seguro afuera) y `edge` es 1 donde se ve el borde. `lines`: las rectas que se pueden usar.
 * `price`: lo que tiene que ganar una recta para usarse, en m²; `skew`, cuánto más si es corta y no va a escuadra. `blind`: lo que cuesta cada metro de borde que no se ve, en m².
 * Devuelve [{ line, from, to }] por cada vuelta: qué recta lleva cada lado.
 */
export function polygonsByLines({ w, h, cell, x0, y0, want, edge }, lines, { price = 0.12, skew = 0.25, blind = 0.12, seen = 0.015 } = {}) {
  if (lines.length < 3) return [];
  // Cada celda del mapa, en su pedazo: se parte con una recta a la vez.
  const label = new Int32Array(w * h);
  let signs = [""];
  for (const l of lines) {
    const [c, s] = along(l);
    const table = new Int32Array(signs.length * 2).fill(-1);
    const fresh = [];
    const base = (y0 + 0.5 * cell - l.center[1]) * c - (x0 + 0.5 * cell - l.center[0]) * s;
    for (let y = 0, i = 0; y < h; y += 1) {
      let d = base + y * cell * c;
      for (let x = 0; x < w; x += 1, i += 1, d -= cell * s) {
        const k = label[i] * 2 + (d > 0 ? 1 : 0);
        if (table[k] < 0) (table[k] = fresh.length), fresh.push(signs[label[i]] + (d > 0 ? "1" : "0"));
        label[i] = table[k];
      }
    }
    signs = fresh;
  }
  const area = cell * cell;
  // Lo que cada pedazo quiere adentro y afuera, por separado: al juntar pedazos lo uno no borra lo otro.
  const yes = new Float64Array(signs.length);
  const no = new Float64Array(signs.length);
  for (let i = 0; i < label.length; i += 1) want[i] > 0 ? (yes[label[i]] += want[i] * area) : (no[label[i]] -= want[i] * area);
  const shared = new Map();
  const touch = (i, j) => {
    const [a, b] = label[i] < label[j] ? [label[i], label[j]] : [label[j], label[i]];
    if (a === b) return;
    const key = a * signs.length + b;
    const v = shared.get(key) ?? [a, b, 0];
    v[2] += (edge[i] || edge[j] ? seen : blind) * cell * 0.8;
    shared.set(key, v);
  };
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const i = y * w + x;
    if (x + 1 < w) touch(i, i + 1);
    if (y + 1 < h) touch(i, i + w);
  }
  const links = [...shared.values()];
  // Con menos rectas, varios pedazos son uno solo.
  const solve = (use) => {
    const ids = new Map();
    const group = signs.map((s) => {
      const key = use.map((k) => s[k]).join("");
      if (!ids.has(key)) ids.set(key, ids.size);
      return ids.get(key);
    });
    const [ins, outs] = [new Float64Array(ids.size), new Float64Array(ids.size)];
    group.forEach((g, i) => ((ins[g] += yes[i]), (outs[g] += no[i])));
    // Lo que quede mal de cualquier manera también cuenta.
    const lost = ins.reduce((s, v, i) => s + Math.min(v, outs[i]), 0);
    const joined = new Map();
    for (const [a, b, c] of links) {
      const [p, q] = group[a] < group[b] ? [group[a], group[b]] : [group[b], group[a]];
      if (p !== q) joined.set(p * ids.size + q, (joined.get(p * ids.size + q) ?? 0) + c);
    }
    const cut = cheapestCut(Array.from(ins, (v, i) => v - outs[i]), [...joined].map(([k, c]) => [Math.floor(k / ids.size), k % ids.size, c]));
    return { cost: cut.cost + lost, inside: group.map((g) => cut.inside[g]) };
  };
  // Se quitan las rectas que no se ganan su precio, empezando por la que menos aporta.
  const worth = lines.map((l) => price + (l.square ? 0 : skew * Math.min(1, Math.max(0, (1.5 - l.length) / 0.7))));
  let use = lines.map((_, k) => k);
  let best = solve(use);
  const loss = new Map(use.map((k) => [k, -worth[k]]));
  for (;;) {
    let drop = null;
    for (const k of [...use].sort((a, b) => loss.get(a) - loss.get(b))) {
      if (use.length <= 3 || (drop && loss.get(k) >= drop.lost)) break;
      const got = solve(use.filter((q) => q !== k));
      const lost = got.cost - best.cost - worth[k];
      loss.set(k, lost);
      if (lost < 0 && (!drop || lost < drop.lost)) drop = { k, lost, got };
      if (drop && drop.lost < 1e-6 - worth[k]) break;
    }
    if (!drop) break;
    use = use.filter((q) => q !== drop.k);
    best = drop.got;
  }
  return { inside: Uint8Array.from(label, (v) => best.inside[v]), use: use.map((k) => lines[k]), label, signs, kept: use };
}

/** Dónde se cruzan dos rectas, si es cerca de la esquina `p`: dos casi paralelas se cruzan lejísimos, y ahí saldría un pico. */
function cornerNear(before, now, p) {
  const at = crossing(before, now);
  return at && Math.hypot(at[0] - p[0], at[1] - p[1]) < 1 ? at : null;
}

/**
 * Qué recta lleva cada lado de una vuelta de celdas (`ring`, en celdas), y las esquinas donde se cruzan: [{ line, a, b }]. Vacío si un buen
 * pedazo de la vuelta no va por ninguna recta: falta un lado, y cerrar la figura con los otros la deforma.
 */
export function sidesOf(ring, { cell, x0, y0 }, lines) {
  const at = ring.map(([x, y]) => [x0 + x * cell, y0 + y * cell]);
  const n = ring.length;
  // En cada paso de la vuelta, la recta más cercana que vaya hacia el mismo lado que el borde de alrededor.
  const reach = Math.max(2, Math.round(0.12 / cell));
  const pick = at.map((p, i) => {
    const q = at[(i + 1) % n];
    const mid = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
    const [a, b] = [at[(i + n - reach) % n], at[(i + 1 + reach) % n]];
    const way = Math.atan2(b[1] - a[1], b[0] - a[0]);
    let best = 0;
    let least = Infinity;
    lines.forEach((l, k) => {
      const d = Math.abs(offset(l, mid));
      if (d > cell * 1.5) return;
      const cost = d + Math.abs(turn(l.angle, way)) * cell * 2;
      if (cost < least) (least = cost), (best = k);
    });
    return least < Infinity ? best : -1;
  });
  const runs = [];
  pick.forEach((k, i) => (runs.length && runs.at(-1).k === k ? (runs.at(-1).n += 1) : runs.push({ k, n: 1, i })));
  if (runs.length > 1 && runs[0].k === runs.at(-1).k) (runs[0].n += runs.at(-1).n), (runs[0].i = runs.at(-1).i), runs.pop();
  // Dos tramos seguidos de la misma recta son uno solo, y mide lo que miden los dos.
  const joined = (list) => {
    const out = [];
    for (const r of list) out.at(-1)?.k === r.k ? (out.at(-1).n += r.n) : out.push({ ...r });
    if (out.length > 1 && out[0].k === out.at(-1).k) (out[0].n += out.at(-1).n), (out[0].i = out.at(-1).i), out.pop();
    return out;
  };
  if (runs.reduce((s, r) => (r.k < 0 && r.n * cell > 0.5 ? s + r.n * cell : s), 0) > 1) return [];
  // Los tramitos de una esquina no son un lado.
  let clean = joined(runs.filter((r) => r.k >= 0));
  for (;;) {
    const short = clean.reduce((b, r) => (r.n * cell < 0.14 && (!b || r.n < b.n) ? r : b), null);
    if (!short || clean.length <= 3) break;
    clean = joined(clean.filter((r) => r !== short));
  }
  const corners = clean.map((r, i) => cornerNear(lines[clean[(i + clean.length - 1) % clean.length].k], lines[r.k], at[r.i]) ?? at[r.i]);
  return clean.map((r, i) => ({ line: lines[r.k], a: corners[i], b: corners[(i + 1) % corners.length] }));
}

const middle = (list) => list.sort((a, b) => a - b)[list.length >> 1];

/**
 * Corre cada lado hasta la caída que se ve a lo largo de él, y vuelve a cruzar las esquinas. `drop(punto, afuera)` dice a cuántos metros
 * hacia afuera está la caída, o null si ahí no se ve. Devuelve [{ a, b, seen, error }]: qué parte se ve y a cuánto queda lo visto, en metros.
 */
export function settle(sides, drop, { step = 0.05 } = {}) {
  const groups = new Map();
  const found = sides.map(({ line, a, b }) => {
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const [dx, dy] = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
    const out = [dy, -dx];
    const n = Math.max(1, Math.floor((length - 0.16) / step));
    const hits = [];
    for (let k = 0; k < n; k += 1) {
      const t = length / 2 + (k - (n - 1) / 2) * step;
      const p = [a[0] + dx * t, a[1] + dy * t];
      const d = drop(p, out);
      if (d !== null) hits.push([p[0] + out[0] * d, p[1] + out[1] * d, 1]);
    }
    if (!groups.has(line)) groups.set(line, { hits: [], n: 0 });
    const g = groups.get(line);
    g.hits.push(...hits);
    g.n += n;
    return { hits, n };
  });
  const moved = new Map([...groups].map(([line, { hits, n }]) => {
    if (hits.length < 4 || hits.length < n * 0.25) return [line, line];
    // Primero solo se corre; si se ven más de 2 m, el rumbo también sale de lo medido.
    const shift = middle(hits.map((p) => offset(line, p)));
    // Si lo visto no se pone de acuerdo, la recta se queda donde estaba.
    if (hits.filter((p) => Math.abs(offset(line, p) - shift) < 0.06).length * 2 < hits.length) return [line, line];
    let now = { ...line, center: [line.center[0] - Math.sin(line.angle) * shift, line.center[1] + Math.cos(line.angle) * shift] };
    for (const near of hits.length * step > 2 ? [0.08, 0.05, 0.04] : []) {
      const like = hits.filter((p) => Math.abs(offset(now, p)) < near);
      if (like.length * 2 < hits.length) break;
      const fit = lineThrough(like);
      if (Math.abs(turn(fit.angle, line.angle)) > 0.03) break;
      now = { ...now, ...fit };
    }
    return [line, now];
  }));
  const lines = sides.map((s) => moved.get(s.line));
  // Entre dos lados casi paralelos queda un escalón.
  const foot = ({ center, angle }, [x, y]) => {
    const [dx, dy] = [Math.cos(angle), Math.sin(angle)];
    const t = (x - center[0]) * dx + (y - center[1]) * dy;
    return [center[0] + t * dx, center[1] + t * dy];
  };
  const corners = sides.map((s, i) => {
    const before = lines[(i + lines.length - 1) % lines.length];
    const at = cornerNear(before, lines[i], s.a);
    if (at) return [at];
    const [p, q] = [foot(before, s.a), foot(lines[i], s.a)];
    return Math.hypot(p[0] - q[0], p[1] - q[1]) < 0.03 ? [[(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]] : [p, q];
  });
  const all = sides.flatMap((s, i) => {
    const off = found[i].hits.map((p) => Math.abs(offset(lines[i], p))).filter((d) => d < 0.08);
    const next = corners[(i + 1) % corners.length];
    const side = { a: corners[i].at(-1), b: next[0], seen: off.length / found[i].n, error: off.length ? middle(off) : 0 };
    return next.length > 1 ? [side, { a: next[0], b: next[1], seen: 0, error: 0 }] : [side];
  });
  // Dos esquinas que caen en el mismo sitio son una: con las dos, la figura se cruza con ella misma y se pierde el contorno.
  const real = all.filter(({ a, b }) => Math.hypot(b[0] - a[0], b[1] - a[1]) >= 0.01);
  return real.map((s, i) => ({ ...s, b: real[(i + 1) % real.length].a }));
}
