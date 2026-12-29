// El relieve de un techo: a qué altura está cada punto, sus curvas de nivel, hacia dónde baja y dónde se queda el agua. Parte del mapa de
// alturas fino y de los contornos de roof-outline.js. Sin DOM: corre en el hilo de trabajo y en las pruebas.
import { heightOn } from "./roof-outline.js?v=20261229d";

/** Lo que tiene que medir de hondo un charco para contarlo (m), y de grande (m²); y desde qué hondo se dibuja. */
export const POND = 0.01;
const LEAST_POND = 0.25;
export const WET = 0.005;
/** Si junto a la orilla de un área se quedan más de estos metros de agua, el pretil la aguanta: ahí tiene que haber un desagüe. */
const HELD = POND;
/** Y si con ese todavía se quedan más de estos en otro sitio de la orilla, tiene que haber otro: con tanta agua el techo no aguanta. */
const DEEP = 0.03;
/** Sitios de la orilla que se prueban para un desagüe supuesto, y lo que se separan (m). */
const TRIES = 8;
const MOST = 6;
const APART = 1;
/** Lo más largo de un tubo de desagüe, lo que tiene que caer del otro lado para descargar, y hasta dónde se mira detrás (m). */
const THICK = 0.6;
const FALL = 0.15;
const BEHIND = 0.8;
/** Al pie de un pretil la malla sube en curva: la boca de un desagüe va a la altura del piso que tiene hasta esta distancia (m). */
const MOUTH = 0.35;
/** Al pie del pretil la malla sube en curva: a esta distancia de la orilla (m) vale más lo que dice el resto del techo. */
const FOOT = 0.12;
/** Un bordillo dentro del área: hasta dónde puede llegar desde la orilla y lo que sobresale del piso (m). */
const CURB = 0.3;
const LOW = 0.02;
/** Si pegado por fuera hay un pretil de más de WALL (m), lo que sobresalga menos de RAMP puede ser la curva de la malla a su pie. */
const WALL = 0.08;
const RAMP = 0.06;
/** Lo que se aparta del plano de su área más que esto (m) no es el piso: una punta suelta de la malla, una hoja o un pretil. */
const OFF = 0.25;
/** Hasta cuánto puede apartarse la malla aligerada de la completa (m): si es más, encima hay otra cosa, como una copa. */
const SAME = 0.05;
/** Lo que puede estar inclinado el modelo (m por metro): un charco que desaparece con menos que esto no es seguro. */
export const TILT = 0.002;

/** Marca las celdas cuyo centro cae dentro del polígono: `use(i)` para cada una. */
function fill(ring, { w, h, cell, x0, y0 }, use) {
  for (let v = 0; v < h; v += 1) {
    const y = y0 + (v + 0.5) * cell;
    const cuts = [];
    ring.forEach(([ax, ay], i) => {
      const [bx, by] = ring[(i + 1) % ring.length];
      if (ay > y !== by > y) cuts.push(ax + ((y - ay) * (bx - ax)) / (by - ay));
    });
    cuts.sort((a, b) => a - b);
    for (let k = 0; k + 1 < cuts.length; k += 2) {
      const last = Math.min(w - 1, Math.ceil((cuts[k + 1] - x0) / cell - 0.5) - 1);
      for (let u = Math.max(0, Math.ceil((cuts[k] - x0) / cell - 0.5)); u <= last; u += 1) use(v * w + u);
    }
  }
}

/** A cuántas celdas queda cada una de la orilla de su área, hasta `most`. */
function fromEdge(area, w, most) {
  const far = new Uint8Array(area.length).fill(most);
  let wave = [];
  const around = (i) => [i % w ? i - 1 : -1, (i + 1) % w ? i + 1 : -1, i - w, i + w];
  area.forEach((k, i) => {
    if (k && around(i).some((j) => area[j] !== k)) (far[i] = 0), wave.push(i);
  });
  for (let d = 1; d < most; d += 1) {
    const next = [];
    for (const i of wave) for (const j of around(i)) if (area[j] === area[i] && far[j] > d) (far[j] = d), next.push(j);
    wave = next;
  }
  return far;
}

/** Promedia las alturas dentro de cada área, sin mezclar un área con otra ni con el pretil: quita el grano de la malla. */
function smooth(z, area, weight, w, h, sigma) {
  const reach = Math.ceil(sigma * 2.5);
  const bell = Array.from({ length: reach + 1 }, (_, d) => Math.exp((-d * d) / (2 * sigma * sigma)));
  let sum = Float64Array.from(z, (v, i) => (area[i] ? v * weight[i] : 0));
  let much = Float64Array.from(weight, (v, i) => (area[i] ? v : 0));
  for (const step of [1, w]) {
    const [next, more] = [new Float64Array(z.length), new Float64Array(z.length)];
    for (let i = 0; i < z.length; i += 1) {
      if (!area[i]) continue;
      for (const way of [-step, step]) {
        for (let d = way === step ? 0 : 1; d <= reach; d += 1) {
          const j = i + way * d;
          // Hasta donde llegue el área sin saltar por encima de otra cosa.
          if (j < 0 || j >= z.length || area[j] !== area[i] || (step === 1 && Math.floor(j / w) !== Math.floor(i / w))) break;
          next[i] += sum[j] * bell[d];
          more[i] += much[j] * bell[d];
        }
      }
    }
    [sum, much] = [next, more];
  }
  return z.map((v, i) => (much[i] > 0 ? sum[i] / much[i] : v));
}

/**
 * Las celdas de los bordillos que quedaron dentro de su área: sobresalen junto a la orilla y aguantan el agua. `rise(i)`: lo que sobresale
 * cada una del piso. Junto a un pretil más alto no cuenta lo que sobresale poco, que es la curva que hace la malla a su pie.
 */
function curbs({ w, h, cell, raw, area, hole }, far, rise) {
  const [reach, past] = [Math.round(CURB / cell), Math.round(0.15 / cell)];
  const least = new Float32Array(raw.length);
  const wave = [];
  const around = (i) => [i % w ? i - 1 : -1, (i + 1) % w ? i + 1 : -1, i - w, i + w];
  for (let i = 0; i < raw.length; i += 1) {
    // Lo que rodea un equipo en medio del techo no es un bordillo.
    if (!area[i] || far[i] || around(i).some((j) => hole[j])) continue;
    const [x, y, floor] = [i % w, Math.floor(i / w), raw[i] - rise(i)];
    least[i] = LOW;
    for (let v = Math.max(0, y - past); v <= Math.min(h - 1, y + past); v += 1) {
      for (let u = Math.max(0, x - past); u <= Math.min(w - 1, x + past); u += 1) if (area[v * w + u] !== area[i] && raw[v * w + u] > floor + WALL) least[i] = RAMP;
    }
    wave.push(i);
  }
  const out = new Uint8Array(raw.length);
  for (let k = 0; k < wave.length; k += 1) {
    const i = wave[k];
    if (rise(i) > least[i]) out[i] = 1;
    for (const j of around(i)) {
      if (area[j] !== area[i] || least[j] || far[j] >= reach) continue;
      least[j] = least[i];
      wave.push(j);
    }
  }
  return out;
}

/**
 * El relieve de los techos: { w, h, cell, x0, y0, z, area, guess, curb }. `z` son las alturas en metros (NaN fuera del edificio), `area` el
 * número de área plana de cada celda (1 es la primera; 0 es pretil, equipo u orilla), `guess` marca lo que ninguna foto vio y se supuso
 * parejo, y `curb` los bordillos que quedaron dentro de su área. El piso sale sin el grano de la malla, y los bordillos como se midieron.
 * `grid`: el mapa fino de heightGrid, mejor con `under`, para que no salgan las copas. `full`: otro mapa igual, de la malla antes de
 * aligerarla, si lo hay.
 */
export function reliefOf(grid, { areas, buildings }, { cell = 0.05, blur = 0.1, full = null } = {}) {
  const all = buildings.flatMap((b) => b.outline);
  const [xs, ys] = [all.map((p) => p[0]), all.map((p) => p[1])];
  const [x0, y0] = [Math.min(...xs) - cell, Math.min(...ys) - cell];
  const [w, h] = [Math.ceil((Math.max(...xs) + cell - x0) / cell), Math.ceil((Math.max(...ys) + cell - y0) / cell)];
  const place = { w, h, cell, x0, y0 };
  const [inside, area, hole] = [new Uint8Array(w * h), new Int16Array(w * h), new Uint8Array(w * h)];
  for (const b of buildings) fill(b.outline, place, (i) => (inside[i] = 1));
  areas.forEach((a, k) => {
    fill(a.outline, place, (i) => (area[i] = k + 1));
    for (const q of a.holes) fill(q.outline, place, (i) => ((area[i] = 0), (hole[i] = 1)));
  });
  const gather = (from) => {
    const [sum, many, top] = [new Float64Array(w * h), new Uint16Array(w * h), new Float32Array(w * h).fill(NaN)];
    from.z.forEach((v, k) => {
      if (!Number.isFinite(v) || from.shaded?.[k]) return;
      const x = Math.floor((from.x0 + ((k % from.w) + 0.5) * from.cell - x0) / cell);
      const y = Math.floor((from.y0 + (Math.floor(k / from.w) + 0.5) * from.cell - y0) / cell);
      if (x < 0 || y < 0 || x >= w || y >= h) return;
      const i = y * w + x;
      sum[i] += v;
      many[i] += 1;
      if (!(top[i] >= v)) top[i] = v;
    });
    return { sum, many, top };
  };
  const { sum, many, top } = gather(grid);
  const whole = full && gather(full);
  const guess = new Uint8Array(w * h);
  const flat = Float32Array.from(area, (k, i) => (k ? heightOn(areas[k - 1].plane, x0 + ((i % w) + 0.5) * cell, y0 + (Math.floor(i / w) + 0.5) * cell) : 0));
  const raw = Float32Array.from(area, (k, i) => {
    if (!k) return inside[i] ? top[i] : NaN;
    const light = many[i] ? sum[i] / many[i] : NaN;
    if (Math.abs(light - flat[i]) < OFF) {
      const fine = whole?.many[i] ? whole.sum[i] / whole.many[i] : NaN;
      return Math.abs(fine - light) < SAME ? fine : light;
    }
    guess[i] = 1;
    return flat[i];
  });
  // Desde aquí, lo que cada celda se aparta del plano de su área: así la pendiente no cuenta como algo que sobresale.
  const off = raw.map((v, i) => v - flat[i]);
  const [foot, band] = [Math.round(FOOT / cell), Math.round(CURB / cell)];
  const far = fromEdge(area, w, band + 1);
  // El piso que habría junto a la orilla según el resto del techo.
  const floor = smooth(off, area, Float32Array.from(guess, (g, i) => (far[i] < band ? 1e-6 : g ? 0.05 : 1)), w, h, CURB / cell);
  const tall = (i) => guess[i] && sum[i] / many[i] - flat[i] >= OFF;
  const curb = curbs({ ...place, raw, area, hole }, far, (i) => (tall(i) ? OFF : guess[i] ? 0 : off[i] - floor[i]));
  const z = smooth(off, area, Float32Array.from(guess, (g, i) => (curb[i] ? 1e-6 : g ? 0.05 : far[i] < foot ? 0.02 : 1)), w, h, blur / cell);
  for (let i = 0; i < z.length; i += 1) if (area[i]) z[i] = flat[i] + (curb[i] ? (guess[i] ? OFF : off[i]) : z[i]);
  return { ...place, z, area, guess, curb };
}

/**
 * Sube el agua hasta que encuentra por dónde salir: a qué altura se queda en cada celda (la del techo, si ahí no se queda). `seeds`: las
 * salidas, [{ cell, at (su altura) }]. `from`: lo que dio con otras, para añadirle estas sin empezar otra vez.
 */
function flood({ w, h, z }, seeds, from = null) {
  const level = from ? from.slice() : new Float32Array(w * h).fill(Infinity);
  const heap = [];
  const push = (i, at) => {
    if (!(at < level[i])) return;
    level[i] = at;
    let k = heap.length;
    heap.push([at, i]);
    while (k) {
      const up = (k - 1) >> 1;
      if (heap[up][0] <= at) break;
      [heap[k], heap[up]] = [heap[up], heap[k]];
      k = up;
    }
  };
  const pop = () => {
    const first = heap[0];
    const last = heap.pop();
    if (!heap.length) return first;
    let k = 0;
    for (;;) {
      let next = 2 * k + 1;
      if (next >= heap.length) break;
      if (next + 1 < heap.length && heap[next + 1][0] < heap[next][0]) next += 1;
      if (heap[next][0] >= last[0]) break;
      heap[k] = heap[next];
      k = next;
    }
    heap[k] = last;
    return first;
  };
  // Con la precisión de `level`: si no, la misma altura parecería siempre más baja que la guardada.
  for (const { cell, at } of seeds) push(cell, Math.fround(Math.max(z[cell], at)));
  while (heap.length) {
    const [at, i] = pop();
    if (at > level[i]) continue;
    const x = i % w;
    for (const j of [x ? i - 1 : -1, x + 1 < w ? i + 1 : -1, i - w, i + w]) if (j >= 0 && j < z.length && Number.isFinite(z[j])) push(j, Math.max(z[j], at));
  }
  return level;
}

/** Junta en manchas las celdas que se tocan. */
function pools(on, w) {
  const seen = new Uint8Array(on.length);
  const out = [];
  on.forEach((v, start) => {
    if (!v || seen[start]) return;
    seen[start] = 1;
    const cells = [start];
    for (let k = 0; k < cells.length; k += 1) {
      const [i, x] = [cells[k], cells[k] % w];
      for (const j of [x ? i - 1 : -1, x + 1 < w ? i + 1 : -1, i - w, i + w]) if (j >= 0 && j < on.length && on[j] && !seen[j]) (seen[j] = 1), cells.push(j);
    }
    out.push(cells);
  });
  return out;
}

/**
 * Desde qué celdas de la orilla un tubo derecho puede atravesar un pretil o un bordillo y descargar afuera, sin otro techo del otro lado: una
 * función de la celda y de la altura a la que entra el agua.
 */
function outward({ w, h, cell, z, area }) {
  // Afuera es lo vacío que toca el borde del dibujo: un hueco en medio del techo no lo es.
  const beyond = new Uint8Array(z.length);
  const wave = [];
  for (let i = 0; i < z.length; i += 1) if ((i % w === 0 || i % w === w - 1 || i < w || i >= z.length - w) && !Number.isFinite(z[i])) wave.push(i);
  while (wave.length) {
    const i = wave.pop();
    if (beyond[i]) continue;
    beyond[i] = 1;
    for (const j of [i % w ? i - 1 : -1, (i % w) + 1 < w ? i + 1 : -1, i - w, i + w]) if (j >= 0 && j < z.length && !beyond[j] && !Number.isFinite(z[j])) wave.push(j);
  }
  const turns = Array.from({ length: 16 }, (_, k) => [Math.cos((k * Math.PI) / 8), Math.sin((k * Math.PI) / 8)]);
  return (i, at) =>
    turns.some(([dx, dy]) => {
      let [wall, falls] = [z[i] > at + LOW, false];
      for (let k = 1; k * cell < THICK + BEHIND; k += 1) {
        const [x, y] = [Math.floor((i % w) + 0.5 + dx * k), Math.floor(Math.floor(i / w) + 0.5 + dy * k)];
        const j = y * w + x;
        if (x < 0 || y < 0 || x >= w || y >= h) return falls;
        if (j === i) continue;
        const raised = z[j] > at + LOW;
        if ((area[j] && !(raised && area[j] === area[i])) || (!Number.isFinite(z[j]) && !beyond[j])) return false;
        if (falls) continue;
        if (raised) wall = true;
        else if (wall && (beyond[j] || z[j] < at - FALL)) falls = true;
        if (!falls && k * cell >= THICK) return false;
      }
      return falls;
    });
}

/**
 * La boca de un desagüe puesto en la celda `i`: { cell, at }, la celda más baja que tiene cerca y a qué altura entra el agua, que es la del
 * piso y no la de la curva de la malla al pie del pretil. Si el techo baja alejándose de él, cuenta lo que ha bajado.
 */
function mouthOf(i, { w, h, cell, z, area }, { plane: { a, b } }) {
  const reach = Math.round(MOUTH / cell);
  const [x, y] = [i % w, Math.floor(i / w)];
  let low = i;
  let at = z[i];
  for (let v = Math.max(0, y - reach); v <= Math.min(h - 1, y + reach); v += 1) {
    for (let u = Math.max(0, x - reach); u <= Math.min(w - 1, x + reach); u += 1) {
      const j = v * w + u;
      if (area[j] !== area[i] || Math.hypot(u - x, v - y) > reach) continue;
      if (z[j] < z[low]) low = j;
      at = Math.min(at, z[j] + (a * (x - u) + b * (y - v)) * cell);
    }
  }
  return { cell: low, at: Math.max(at, z[low]) };
}

/**
 * Dónde se queda el agua después de llover: { depth (m, por celda), drains, unknown, ponds, size (m²), litres }. `drains`: los desagües
 * marcados, [[x, y], ...]. Si un área no tiene ninguno y su pretil aguanta el agua, se le supone uno (`supposed`) donde deje menos agua, y
 * otro en cada sitio que siga muy hondo, pero solo al pie de un pretil que dé afuera: en medio del techo o hacia otro techo vale solo el que
 * se marque. Las áreas rodeadas de agua y sin ese pretil van en `unknown`, y se vacían por toda su orilla. Sin pretil el agua cae.
 * Cada charco trae `at`, `deep`, `size`, `litres`, `area`, y `sure`: si sigue ahí aunque el modelo esté inclinado `tilt`.
 */
export function waterOf(relief, areas, { drains = [], tilt = TILT } = {}) {
  const { w, h, cell, x0, y0, z, area } = relief;
  const place = (i) => [x0 + ((i % w) + 0.5) * cell, y0 + (Math.floor(i / w) + 0.5) * cell];
  const out = drains.flatMap(([x, y], n) => {
    let [best, far] = [-1, 0.5];
    const reach = Math.ceil(far / cell);
    const [cu, cv] = [Math.floor((x - x0) / cell), Math.floor((y - y0) / cell)];
    for (let v = Math.max(0, cv - reach); v <= Math.min(h - 1, cv + reach); v += 1) {
      for (let u = Math.max(0, cu - reach); u <= Math.min(w - 1, cu + reach); u += 1) {
        const i = v * w + u;
        const d = Math.hypot((u + 0.5) * cell + x0 - x, (v + 0.5) * cell + y0 - y);
        if (area[i] && d < far) [best, far] = [i, d];
      }
    }
    return best < 0 ? [] : [{ cell: best, area: area[best] - 1, supposed: false, mark: n, mouth: mouthOf(best, relief, areas[area[best] - 1]) }];
  });
  const edge = [];
  const sides = areas.map(() => []);
  for (let i = 0; i < z.length; i += 1) {
    if (!Number.isFinite(z[i])) continue;
    const x = i % w;
    const near = [x ? i - 1 : -1, x + 1 < w ? i + 1 : -1, i - w, i + w].filter((j) => j >= 0 && j < z.length);
    if (near.length < 4 || near.some((j) => !Number.isFinite(z[j]))) edge.push({ cell: i, at: z[i] });
    const k = area[i] - 1;
    if (k >= 0 && near.some((j) => area[j] !== area[i])) sides[k].push(i);
  }
  const pierces = outward(relief);
  const unknown = [];
  // De abajo hacia arriba: un área que baja a otra se vacía por el desagüe de esa.
  for (const k of areas.map((_, i) => i).filter((i) => sides[i].length).sort((a, b) => areas[a].height - areas[b].height)) {
    if (out.some((d) => d.area === k)) continue;
    let level = flood({ w, h, z }, [...edge, ...out.map((d) => d.mouth)]);
    const around = sides[k].map((i) => ({ cell: i, mouth: mouthOf(i, relief, areas[k]) }));
    const held = ({ mouth }) => level[mouth.cell] - mouth.at;
    // Si se queda agua junto a casi toda la orilla y no solo en un rincón, ese techo tiene que tener un desagüe.
    const deep = around.map(held).sort((a, b) => a - b);
    const tub = deep[deep.length >> 1] > HELD;
    // De los que toman el agua del mismo sitio, el más cercano.
    const off = ({ cell: i, mouth: { cell: j } }) => Math.hypot((i % w) - (j % w), Math.floor(i / w) - Math.floor(j / w));
    const nearest = new Map();
    for (const s of around) {
      if (!(held(s) > HELD) || !pierces(s.cell, s.mouth.at)) continue;
      const other = nearest.get(s.mouth.cell);
      if (!other || off(s) < off(other)) nearest.set(s.mouth.cell, s);
    }
    const outer = [...nearest.values()];
    if (!outer.length && tub) unknown.push(k), edge.push(...around.map((s) => s.mouth));
    for (let n = 0; n < MOST; n += 1) {
      const tries = [];
      for (const s of outer.filter((s) => held(s) > (n ? DEEP : HELD)).sort((a, b) => held(b) - held(a))) {
        if (tries.length === TRIES) break;
        if (tries.every((t) => Math.hypot((s.cell % w) - (t.cell % w), Math.floor(s.cell / w) - Math.floor(t.cell / w)) * cell > APART)) tries.push(s);
      }
      if (!tries.length) break;
      const then = tries.map((s) => flood({ w, h, z }, [s.mouth], level));
      const left = then.map((to) => to.reduce((s, v, j) => (area[j] === k + 1 ? s + v - z[j] : s), 0));
      const best = left.indexOf(Math.min(...left));
      out.push({ ...tries[best], area: k, supposed: true });
      level = then[best];
    }
  }
  const seeds = [...edge, ...out.map((d) => d.mouth)];
  const wet = (surface) => {
    const level = flood({ w, h, z: surface }, seeds.map(({ cell, at }) => ({ cell, at: at + surface[cell] - z[cell] })));
    return level.map((v, i) => (area[i] && v > surface[i] && v < Infinity ? v - surface[i] : 0));
  };
  const depth = wet(z);
  const leaning = [[tilt, 0], [-tilt, 0], [0, tilt], [0, -tilt]].map(([a, b]) => wet(z.map((v, i) => v + a * ((i % w) - w / 2) * cell + b * (Math.floor(i / w) - h / 2) * cell)));
  const ponds = pools(depth.map((d) => (d >= WET ? 1 : 0)), w)
    .map((cells) => {
      const deepest = cells.reduce((b, i) => (depth[i] > depth[b] ? i : b));
      const size = cells.length * cell * cell;
      const least = Math.min(...leaning.map((d) => cells.reduce((m, i) => Math.max(m, d[i]), 0)));
      return { at: place(deepest), deep: depth[deepest], size, litres: cells.reduce((s, i) => s + depth[i], 0) * cell * cell * 1000, area: area[deepest] - 1, sure: least >= WET };
    })
    .filter((p) => p.deep >= POND && p.size >= LEAST_POND)
    .sort((a, b) => b.litres - a.litres);
  return {
    depth,
    drains: out.map((d) => ({ at: place(d.cell), z: d.mouth.at, area: d.area, supposed: d.supposed, mark: d.mark })),
    unknown,
    ponds,
    size: ponds.reduce((s, p) => s + p.size, 0),
    litres: ponds.reduce((s, p) => s + p.litres, 0),
  };
}

const WAYS = ["este", "noreste", "norte", "noroeste", "oeste", "suroeste", "sur", "sureste"];

/** Hacia dónde baja un área y cuánto: { percent, way }. */
export function fallOf({ plane: { a, b } }) {
  const turn = (Math.atan2(-b, -a) * 180) / Math.PI;
  return { percent: Math.hypot(a, b) * 100, way: WAYS[Math.round(((turn + 360) % 360) / 45) % 8] };
}

/** De qué altura a qué altura va el piso de cada área, sin contar los bordillos ni un 2 % de cada punta: [[baja, alta], ...]. */
export function spans({ z, area, curb }) {
  const lists = [];
  area.forEach((k, i) => k && !curb[i] && (lists[k - 1] ??= []).push(z[i]));
  return Array.from(lists, (list) => {
    if (!list) return [0, 0];
    const sorted = Float32Array.from(list).sort();
    return [0.02, 0.98].map((p) => sorted[Math.floor((sorted.length - 1) * p)]);
  });
}

/** Cada cuánto poner las curvas de nivel (m) para que se puedan leer: según el área que más baja. */
export function stepFor(relief) {
  const drop = Math.max(0, ...spans(relief).map(([low, high]) => high - low));
  return [0.01, 0.02, 0.05, 0.1, 0.25].find((s) => drop / s <= 16) ?? 0.5;
}

/**
 * Las curvas de nivel de un mapa, cada `step` metros sobre `base`: [{ level (m sobre `base`), points: [[x, y], ...], closed }]. `inside(i)`
 * dice qué celdas cuentan y `same(i, j)` si dos se pueden unir. Las de menos de `least` metros no salen.
 */
export function levelLines({ w, h, cell, x0, y0, z }, { step, base = 0, inside = () => true, same = () => true, levels = null, least = 0.4 }) {
  const byLevel = new Map();
  for (let v = 0; v + 1 < h; v += 1) {
    for (let u = 0; u + 1 < w; u += 1) {
      const i = v * w + u;
      const four = [i, i + 1, i + w + 1, i + w];
      if (!four.every((j) => inside(j) && same(i, j))) continue;
      const tall = four.map((j) => (z[j] - base) / step);
      for (let n = Math.ceil(Math.min(...tall)); n <= Math.floor(Math.max(...tall)); n += 1) {
        if (levels && !levels.includes(n)) continue;
        // Por dónde cruza la curva cada lado de este cuadro. Cada lado tiene su nombre, para unir un cuadro con el de al lado.
        const cuts = [];
        for (let k = 0; k < 4; k += 1) {
          const [p, q] = [tall[k] - n, tall[(k + 1) % 4] - n];
          if (p >= 0 === q >= 0) continue;
          const t = p / (p - q);
          const [ax, ay] = [u + (k === 1 || k === 2 ? 1 : 0), v + (k > 1 ? 1 : 0)];
          const [bx, by] = [u + (k < 2 ? 1 : 0), v + (k === 1 || k === 2 ? 1 : 0)];
          cuts.push({ key: k % 2 ? 2 * (v * w + (k === 1 ? u + 1 : u)) + 1 : 2 * ((k ? v + 1 : v) * w + u), at: [x0 + (ax + (bx - ax) * t + 0.5) * cell, y0 + (ay + (by - ay) * t + 0.5) * cell] });
        }
        if (!byLevel.has(n)) byLevel.set(n, []);
        for (let k = 0; k + 1 < cuts.length; k += 2) byLevel.get(n).push([cuts[k], cuts[k + 1]]);
      }
    }
  }
  const out = [];
  for (const [n, parts] of byLevel) {
    const ends = new Map();
    parts.forEach((p, k) => p.forEach(({ key }) => ends.set(key, [...(ends.get(key) ?? []), k])));
    const used = new Uint8Array(parts.length);
    const follow = (key, points) => {
      for (;;) {
        const k = ends.get(key).find((j) => !used[j]);
        if (k === undefined) return key;
        used[k] = 1;
        const next = parts[k][0].key === key ? parts[k][1] : parts[k][0];
        points.push(next.at);
        key = next.key;
      }
    };
    parts.forEach(([a, b], k) => {
      if (used[k]) return;
      used[k] = 1;
      const [ahead, back] = [[b.at], [a.at]];
      const end = follow(b.key, ahead);
      const closed = end === a.key;
      if (!closed) follow(a.key, back);
      const points = [...back.reverse(), ...ahead];
      if (closed) points.pop();
      const long = points.reduce((s, [x, y], i) => (i ? s + Math.hypot(x - points[i - 1][0], y - points[i - 1][1]) : 0), 0);
      if (long >= least) out.push({ level: n * step, points, closed });
    });
  }
  return out.sort((a, b) => a.level - b.level);
}

/** Las curvas de nivel de las áreas planas, medidas desde lo más bajo de todas: { step, base, lines }. */
export function contoursOf(relief, step = stepFor(relief)) {
  let base = Infinity;
  const inside = (i) => relief.area[i] > 0 && !relief.curb[i];
  relief.z.forEach((v, i) => {
    if (inside(i) && v < base) base = v;
  });
  return { step, base, lines: levelLines(relief, { step, base, inside, same: (i, j) => relief.area[i] === relief.area[j] }) };
}

/** Las orillas de los charcos: [{ points, closed, area (el número de su área, desde 0) }]. */
export function shores(relief, depth) {
  const { w, h, cell, x0, y0, area } = relief;
  return levelLines({ ...relief, z: depth }, { step: WET, levels: [1], least: 0.6 }).map(({ points, closed }) => {
    const [u, v] = [Math.floor((points[0][0] - x0) / cell - 0.5), Math.floor((points[0][1] - y0) / cell - 0.5)];
    const near = [v * w + u, v * w + u + 1, (v + 1) * w + u, (v + 1) * w + u + 1].find((i) => area[i] > 0 && i < w * h);
    return { points, closed, area: Math.max(0, (area[near] ?? 1) - 1) };
  });
}
