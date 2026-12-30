// Cables: líneas finas que están en el aire. En una foto un cable es una raya como cualquier otra; lo que lo delata es que, de una foto a
// otra, no se mueve como lo que tiene detrás.

/** Lo que busca la tarjeta gráfica (wires-gpu.js): el medio ancho de las líneas (px), desde qué fuerza cuentan y lo que resaltan de cada lado (logaritmo). */
export const RIDGE = { sizes: [1, 1.8], low: 0.045, high: 0.09, stands: 0.025 };
/** Lo más corta que puede ser una línea en una foto, lo que puede torcerse y el hueco más largo que se salta (px). */
const [LEAST, BEND, SKIP] = [40, 1.2, 8];

/** Lo que tiene que resaltar una línea de los dos lados, y a cuánto (m) por delante de lo de atrás tiene que ir. */
const [STANDS, FREE] = [0.05, 0.25];
/** Lo que puede errar una línea en otra foto: píxeles y radianes. */
const [NEAR, TURN] = [2.2, 0.06];
/** Cuadros (px) en que se reparten las líneas de cada foto para hallarlas rápido. */
const CELL = 6;
/** Lo más cerca de una foto que puede ir un cable (m). */
const CLOSEST = 0.8;

/** El valor de en medio. */
const middle = (list) => list.sort((a, b) => a - b)[list.length >> 1];

/**
 * Las rectas que hay entre los puntos de una foto. `points`: los de wires-gpu.js, de a tres números; `metres(código)`: a cuántos metros es lo que
 * hay detrás; `last`: un Int32Array de w × h en cero, que se devuelve igual. Da [[x0, y0, x1, y1, lo que resalta, lo que hay detrás de cada lado (m, 0
 * si no se sabe)], ...].
 */
export function straightLines(points, w, h, metres, last) {
  const n = points.length / 3;
  const [px, py, way, force, stands] = [new Float32Array(n), new Float32Array(n), new Float32Array(n), new Uint8Array(n), new Int8Array(n)];
  const cells = new Uint32Array(n);
  for (let k = 0; k < n; k += 1) {
    const [a, b] = [points[k * 3], points[k * 3 + 1]];
    [px[k], py[k]] = [(a & 65535) / 16, (a >>> 16) / 16];
    way[k] = ((b & 255) / 256) * Math.PI;
    stands[k] = b & 0x8000 ? (b >>> 8) & 127 : -((b >>> 8) & 127);
    force[k] = (b >>> 16) & 255;
    cells[k] = Math.floor(py[k]) * w + Math.floor(px[k]);
    last[cells[k]] = k + 1;
  }
  const order = Uint32Array.from({ length: n }, (_, k) => k).filter((k) => force[k] >= RIDGE.high * 500).sort((a, b) => force[b] - force[a]);
  const used = new Uint8Array(n);
  const out = [];
  const mine = new Int32Array(w + h);
  for (const first of order) {
    if (used[first]) continue;
    let count = 0;
    let [sx, sy, xx, xy, yy, cx, cy, angle] = [0, 0, 0, 0, 0, px[first], py[first], way[first]];
    const add = (k) => {
      mine[count] = k;
      count += 1;
      const [x, y] = [px[k] - px[first], py[k] - py[first]];
      [sx, sy, xx, xy, yy] = [sx + x, sy + y, xx + x * x, xy + x * y, yy + y * y];
      if (count < 10) return;
      [cx, cy] = [px[first] + sx / count, py[first] + sy / count];
      const turn = 0.5 * Math.atan2(2 * (xy - (sx * sy) / count), xx - (sx * sx) / count - yy + (sy * sy) / count);
      angle = Math.cos(turn - angle) < 0 ? turn + Math.PI : turn;
    };
    add(first);
    const ends = [0, 0];
    for (const side of [1, -1]) {
      let at = (px[first] - cx) * Math.cos(angle) + (py[first] - cy) * Math.sin(angle);
      let miss = 0;
      while (miss <= SKIP && count < mine.length) {
        const c = Math.cos(angle);
        const s = Math.sin(angle);
        const x0 = Math.floor(cx + c * (at + side));
        const y0 = Math.floor(cy + s * (at + side));
        if (x0 < 1 || y0 < 1 || x0 >= w - 1 || y0 >= h - 1) break;
        let best = -1;
        let near = count < 10 ? 1.6 : BEND;
        for (let j = y0 - 1; j <= y0 + 1; j += 1) for (let i = x0 - 1; i <= x0 + 1; i += 1) {
          const k = last[j * w + i] - 1;
          if (k < 0 || used[k] === 1 || turned(way[k], angle) > 0.35) continue;
          if (((px[k] - cx) * c + (py[k] - cy) * s - at) * side < 0.3) continue;
          const off = Math.abs((px[k] - cx) * s - (py[k] - cy) * c);
          if (off < near) [best, near] = [k, off];
        }
        if (best < 0) {
          miss += 1;
          at += side;
          continue;
        }
        miss = 0;
        add(best);
        at = (px[best] - cx) * Math.cos(angle) + (py[best] - cy) * Math.sin(angle);
      }
    }
    const [c, s] = [Math.cos(angle), Math.sin(angle)];
    let [from, to] = [Infinity, -Infinity];
    for (let k = 0; k < count; k += 1) {
      const t = (px[mine[k]] - cx) * c + (py[mine[k]] - cy) * s;
      [from, to] = [Math.min(from, t), Math.max(to, t)];
    }
    used[first] = 1;
    if (to - from < LEAST || count < 0.5 * (to - from)) {
      // Empezando en otro de estos puntos se llegaría a lo mismo.
      for (let k = 0; k < count; k += 1) used[mine[k]] ||= 2;
      continue;
    }
    const [some, back, behind] = [[], [], []];
    let sum = 0;
    for (let k = 0; k < count; k += 1) {
      const p = mine[k];
      used[p] = 1;
      some.push(stands[p]);
      const code = points[p * 3 + 2];
      if (code & 65535) back.push(code & 65535);
      if (code >>> 16) behind.push(code >>> 16);
      sum += Math.sign(stands[p]);
    }
    const value = middle(some) / 100;
    if (Math.abs(value) < STANDS || Math.abs(sum) < 0.6 * count) continue;
    out.push([cx + c * from, cy + s * from, cx + c * to, cy + s * to, value, ...[back, behind].map((list) => (list.length > count / 4 ? metres(middle(list)) : 0))]);
  }
  for (const c of cells) last[c] = 0;
  return out;
}

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => {
  const n = Math.hypot(...a);
  return a.map((v) => v / n);
};
const between = (a, b, t) => a.map((v, k) => v + (b[k] - v) * t);
/** Cuánto se separan dos rumbos, sin importar el sentido. */
const turned = (a, b) => Math.abs(((((a - b + 1.5 * Math.PI) % Math.PI) + Math.PI) % Math.PI) - Math.PI / 2);

/**
 * Las líneas de todas las fotos, listas para buscar. `lines`: las de `straightLines` de cada foto, o nada si esa no se usa; `poses`:
 * {R, C} de cada foto.
 */
export function sighted(lines, poses, { width, height, focal }) {
  const across = Math.ceil(width / CELL);
  const down = Math.ceil(height / CELL);
  const views = poses.map((pose, i) => lines[i] && { i, ...pose, lines: [], cells: [] });
  const view = (v, P) => {
    const [a, b, c] = [P[0] - v.C[0], P[1] - v.C[1], P[2] - v.C[2]];
    const z = v.R[6] * a + v.R[7] * b + v.R[8] * c;
    return [width / 2 + (focal * (v.R[0] * a + v.R[1] * b + v.R[2] * c)) / z, height / 2 + (focal * (v.R[3] * a + v.R[4] * b + v.R[5] * c)) / z, z];
  };
  const ray = ({ R }, x, y) => {
    const [p, q] = [(x - width / 2) / focal, (y - height / 2) / focal];
    return [R[0] * p + R[3] * q + R[6], R[1] * p + R[4] * q + R[7], R[2] * p + R[5] * q + R[8]];
  };
  lines.forEach((mine, i) => {
    if (!mine) return;
    const v = views[i];
    for (const [x0, y0, x1, y1, , back, behind] of mine) {
      if (!(back > 0 || behind > 0)) continue;
      const [r0, r1] = [ray(v, x0, y0), ray(v, x1, y1)];
      const angle = Math.atan2(y1 - y0, x1 - x0);
      v.lines.push({ x0, y0, x1, y1, r0, r1, n: unit(cross(r0, r1)), length: Math.hypot(x1 - x0, y1 - y0), angle, sin: Math.sin(angle), cos: Math.cos(angle), back: Math.min(...[back, behind].filter((d) => d > 0)), both: back > 0 && behind > 0, far: Math.max(back, behind) });
    }
  });
  const seen = views.filter((v) => v?.lines.length);
  const place = (v) => {
    v.cells = new Array(across * down).fill(null);
    v.lines.forEach((s, k) => {
      const n = Math.ceil(s.length / 3);
      for (let j = 0; j <= n; j += 1) {
        const [x, y] = [s.x0 + ((s.x1 - s.x0) * j) / n, s.y0 + ((s.y1 - s.y0) * j) / n];
        for (const [a, b] of [[-2, -2], [2, -2], [-2, 2], [2, 2]]) {
          const [p, q] = [Math.floor((x + a) / CELL), Math.floor((y + b) / CELL)];
          if (p < 0 || q < 0 || p >= across || q >= down) continue;
          const here = v.cells[q * across + p];
          if (!here) v.cells[q * across + p] = [k];
          else if (here.at(-1) !== k) here.push(k);
        }
      }
    });
  };
  seen.forEach(place);
  /** La línea de la foto `v` que pasa por el píxel `p` con ese rumbo, si la distancia hasta ahí le va (`fits`). Da [línea, a cuántos píxeles]. */
  const lineAt = (v, p, angle, fits, slack = 1) => {
    const here = v.cells[Math.floor(p[1] / CELL) * across + Math.floor(p[0] / CELL)];
    if (here) for (const k of here) {
      const s = v.lines[k];
      if (s.taken) continue;
      const off = (p[0] - s.x0) * s.sin - (p[1] - s.y0) * s.cos;
      if (Math.abs(off) < NEAR * slack && turned(angle, s.angle) < TURN * slack && fits(s, p[2])) return [s, off, k];
    }
    return null;
  };
  const inside = (p, rim = 8) => p[2] > 0.7 && p[0] > rim && p[1] > rim && p[0] < width - rim && p[1] < height - rim;
  return { views: seen, view, ray, lineAt, inside, place, focal, width, height };
}

const inAir = (s, z) => z < s.back - FREE;

/** De qué fotos se encarga el hilo `part` de `parts`. */
const share = (views, { part = 0, parts = 1 } = {}) => views.filter((_, k) => k % parts === part);

/**
 * Las líneas que no son dibujo de una superficie: un dibujo, puesto a la distancia que hay detrás, cae sobre una línea en las demás fotos. De las
 * fotos que le tocan a `who`, da [[foto, [cuáles líneas]], ...], para `leave`.
 */
export function floating(all, who) {
  const { views, view, lineAt, inside } = all;
  return share(views, who).map((v) => {
    const others = views.filter((o) => o !== v).map((o) => ({ o, d: Math.hypot(...o.C.map((c, k) => c - v.C[k])), same: dot(o.R.slice(6), v.R.slice(6)) })).filter(({ d, same }) => d > 0.5 && same > 0.7).sort((a, b) => a.d - b.d).slice(0, 24).map(({ o }) => o);
    const kept = [];
    v.lines.forEach((s, at) => {
      let best = 0;
      for (const depth of s.both && s.far > s.back * 1.02 ? [s.back, s.far] : [s.back]) {
        let [looked, hit] = [0, 0];
        for (const o of others) {
          let [on, yes] = [0, 0];
          const ends = [0.15, 0.85].map((t) => between(s.r0, s.r1, t).map((r, k) => v.C[k] + r * depth));
          const [a, b] = ends.map((P) => view(o, P));
          if (!inside(a) || !inside(b)) continue;
          const angle = Math.atan2(b[1] - a[1], b[0] - a[0]);
          // Solo dice algo la foto en que lo que está en el aire se corre a un lado.
          const near = view(o, between(s.r0, s.r1, 0.5).map((r, k) => v.C[k] + r * depth * 0.85));
          const mid = between(a, b, 0.5);
          if (Math.abs((near[0] - mid[0]) * Math.sin(angle) - (near[1] - mid[1]) * Math.cos(angle)) < 6) continue;
          for (const t of [0.05, 0.35, 0.65, 0.95]) {
            on += 1;
            if (lineAt(o, between(a, b, t), angle, () => true, 1.5)) yes += 1;
          }
          looked += 1;
          if (yes >= on / 2) hit += 1;
          if (looked >= 10) break;
        }
        if (looked >= 3) best = Math.max(best, hit / looked);
      }
      if (best < 0.4) kept.push(at);
    });
    return [v.i, kept];
  });
}

/** Se queda solo con esas líneas. `kept`: lo de `floating` de todas las fotos. */
export function leave({ views, place }, kept) {
  const which = new Map(kept);
  for (const v of views) {
    v.lines = which.get(v.i).map((k) => v.lines[k]);
    place(v);
  }
}

/** Hasta qué distancia (m) se alcanza a ver algo que se vio a esas: más lejos ya mide menos de un píxel, y no verlo no dice nada. */
const reachOf = (seen) => 1.15 * seen.sort((a, b) => a - b)[Math.floor(seen.length * 0.75)];

/** Cuántas fotos ven la recta de P a Q, y cuántas están cerca, miran ahí y no la ven. */
function votes({ views, view, lineAt, inside }, P, Q, fits = inAir) {
  const [who, missed] = [[], []];
  for (const v of views) {
    const [a, b] = [view(v, P), view(v, Q)];
    if (a[2] < 0.7 || b[2] < 0.7) continue;
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (length < 25) continue;
    const angle = Math.atan2(b[1] - a[1], b[0] - a[0]);
    let [on, hit, which] = [0, 0, null];
    for (let k = 0; k < 8; k += 1) {
      // Salteados, para dejar pronto la foto que no la ve.
      const p = view(v, between(P, Q, (((k * 3) % 8) + 0.5) / 8));
      if (!inside(p)) continue;
      if (on === 4 && !hit) break;
      on += 1;
      const found = lineAt(v, p, angle, fits);
      if (!found) continue;
      hit += 1;
      which = found[2];
    }
    if (on < 4) continue;
    if (hit >= on / 2) who.push([v, which, a[2]]);
    else missed.push(a[2]);
  }
  const reach = who.length && reachOf(who.map((w) => w[2]));
  return { yes: who.length, no: missed.filter((z) => z < reach).length, who };
}

/** Los pedazos rectos que se ven en el aire desde varias fotos, empezando por las que le tocan a `who`: {P, Q, yes, no, length}. */
export function piecesOf(all, who, { fewest = 5, pairs = 14 } = {}) {
  const { views, view } = all;
  const out = [];
  const used = new Set();
  const key = (v, k) => v.i * 1e5 + k;
  for (const v of share(views, who)) {
    const others = views.filter((o) => o !== v).map((o) => ({ o, D: o.C.map((c, k) => c - v.C[k]), same: dot(o.R.slice(6), v.R.slice(6)) })).map((p) => ({ ...p, d: Math.hypot(...p.D) })).filter(({ d, same }) => d > 0.6 && d < 9 && same > 0.6).sort((a, b) => a.d - b.d);
    const some = others.filter((_, k) => k % Math.max(1, Math.floor(others.length / pairs)) === 0).slice(0, pairs).map(({ o, D }) => {
      const flat = new Float64Array(o.lines.length * 4);
      o.lines.forEach(({ n: m }, k) => flat.set([m[0], m[1], m[2], dot(m, D)], k * 4));
      return { o, flat };
    });
    v.lines.forEach((s, id) => {
      if (used.has(key(v, id))) return;
      const [most, { n, r0, r1 }] = [s.back - FREE, s];
      const at = [];
      const [[ax, ay, az], [bx, by, bz]] = [r0, r1];
      some.forEach(({ o, flat }, which) => {
        for (let k = 0; k < flat.length; k += 4) {
          const mx = flat[k];
          const my = flat[k + 1];
          const mz = flat[k + 2];
          const base = flat[k + 3];
          // A qué distancia tendrían que estar las dos puntas para que las dos fotos vean la misma línea.
          const z0 = base / (mx * ax + my * ay + mz * az);
          if (!(z0 > CLOSEST && z0 < most)) continue;
          const z1 = base / (mx * bx + my * by + mz * bz);
          if (!(z1 > CLOSEST && z1 < most) || z0 > 2 * z1 || z1 > 2 * z0) continue;
          const c = n[0] * mx + n[1] * my + n[2] * mz;
          if (1 - c * c < 9e-4) continue;
          const q = o.lines[k / 4];
          const [a, b] = [view(o, v.C.map((e, i) => e + r0[i] * z0)), view(o, v.C.map((e, i) => e + r1[i] * z1))];
          if (a[2] < 0.7 || b[2] < 0.7 || Math.max(a[2], b[2]) > q.back - FREE) continue;
          const [ux, uy] = [Math.cos(q.angle), Math.sin(q.angle)];
          const [f, g] = [(a[0] - q.x0) * ux + (a[1] - q.y0) * uy, (b[0] - q.x0) * ux + (b[1] - q.y0) * uy];
          if (Math.min(Math.max(f, g), q.length) - Math.max(Math.min(f, g), 0) < 0.4 * Math.min(q.length, Math.abs(g - f))) continue;
          at.push([z0, z1, which]);
        }
      });
      // Las dos distancias en que más fotos están de acuerdo.
      let [best, agree] = [null, 2];
      at.sort((a, b) => a[0] - b[0]);
      for (let i = 0, from = 0; i < at.length; i += 1) {
        const [a0, a1] = at[i];
        while (at[from][0] < 0.98 * a0) from += 1;
        let [who, many, u, w, c] = [0, 0, 0, 0, 0];
        for (let j = from; j < at.length && at[j][0] < 1.02 * a0; j += 1) {
          const [b0, b1, which] = at[j];
          if (Math.abs(b1 / a1 - 1) >= 0.02) continue;
          if (!((who >> which) & 1)) many += 1;
          who |= 1 << which;
          u += 1 / b0;
          w += 1 / b1;
          c += 1;
        }
        if (many > agree) [best, agree] = [[c / u, c / w], many];
      }
      if (!best) return;
      const [P, Q] = [v.C.map((e, k) => e + r0[k] * best[0]), v.C.map((e, k) => e + r1[k] * best[1])];
      const seen = votes(all, P, Q);
      if (seen.yes < fewest || seen.yes < 0.25 * (seen.yes + seen.no)) return;
      out.push({ P, Q, yes: seen.yes, no: seen.no, length: Math.hypot(...P.map((e, k) => e - Q[k])) });
      for (const [o, k] of seen.who) used.add(key(o, k));
    });
  }
  return out;
}

/** Resuelve A x = b (chico). */
function solve(A, b) {
  const n = b.length;
  for (let i = 0; i < n; i += 1) {
    let p = i;
    for (let j = i + 1; j < n; j += 1) if (Math.abs(A[j][i]) > Math.abs(A[p][i])) p = j;
    [A[i], A[p], b[i], b[p]] = [A[p], A[i], b[p], b[i]];
    if (Math.abs(A[i][i]) < 1e-12) return null;
    for (let j = 0; j < n; j += 1) {
      if (j === i) continue;
      const f = A[j][i] / A[i][i];
      for (let k = i; k < n; k += 1) A[j][k] -= f * A[i][k];
      b[j] -= f * b[i];
    }
  }
  return b.map((v, i) => v / A[i][i]);
}

/** Un cable: derecho visto desde arriba y con comba de lado. `q`: {o: [x, y], e: su rumbo, z: [a, b, c], from, to}; el punto a `s` metros de o. */
export const onWire = ({ o, e, z }, s) => [o[0] + e[0] * s, o[1] + e[1] * s, z[0] + z[1] * s + z[2] * s * s];
const heading = ({ e, z }, s) => unit([e[0], e[1], z[1] + 2 * z[2] * s]);
const along = ({ o, e }, p) => (p[0] - o[0]) * e[0] + (p[1] - o[1]) * e[1];
const away = (q, p) => {
  const s = along(q, p);
  return Math.hypot((p[0] - q.o[0]) * q.e[1] - (p[1] - q.o[1]) * q.e[0], (p[2] - onWire(q, s)[2]) * Math.cos(Math.atan(q.z[1] + 2 * q.z[2] * s)));
};
/** Un pedazo corto no dice cuánta comba tiene: cuánto se le ata a cero. */
const stiff = (length) => (length < 4 ? 1e6 : length < 8 ? 1e4 : 10);

/** El cable que mejor pasa por esos puntos [x, y, z, peso]. */
function through(points) {
  let [x, y, n] = [0, 0, 0];
  for (const p of points) [x, y, n] = [x + p[0] * p[3], y + p[1] * p[3], n + p[3]];
  const o = [x / n, y / n];
  let [xx, xy, yy] = [0, 0, 0];
  for (const p of points) {
    const [a, b] = [p[0] - o[0], p[1] - o[1]];
    [xx, xy, yy] = [xx + p[3] * a * a, xy + p[3] * a * b, yy + p[3] * b * b];
  }
  const turn = 0.5 * Math.atan2(2 * xy, xx - yy);
  const e = [Math.cos(turn), Math.sin(turn)];
  const s = points.map((p) => along({ o, e }, p));
  const [from, to] = [Math.min(...s), Math.max(...s)];
  const [A, b] = [[[0, 0, 0], [0, 0, 0], [0, 0, 0]], [0, 0, 0]];
  points.forEach((p, k) => {
    const f = [1, s[k], s[k] ** 2];
    for (let i = 0; i < 3; i += 1) {
      b[i] += p[3] * f[i] * p[2];
      for (let j = 0; j < 3; j += 1) A[i][j] += p[3] * f[i] * f[j];
    }
  });
  A[2][2] += n * stiff(to - from);
  const z = solve(A, b);
  return z && { o, e, z, from, to };
}

/** Lo que ven las fotos en el punto `s` del cable: [cuántas lo ven, cuántas miran, lo visto]. */
function seenAt({ views, view, lineAt, inside }, q, s, shift = null) {
  const reach = q.reach ?? Infinity;
  let P = onWire(q, s);
  const e = heading(q, s);
  if (shift) P = [P[0] - q.e[1] * shift[0], P[1] + q.e[0] * shift[0], P[2] + shift[1]];
  const next = P.map((v, k) => v + e[k] * 0.2);
  let looked = 0;
  const hits = [];
  for (const v of views) {
    const p = view(v, P);
    if (!inside(p) || p[2] > reach) continue;
    const r = view(v, next);
    if (Math.hypot(r[0] - p[0], r[1] - p[1]) < 3) continue;
    looked += 1;
    const found = lineAt(v, p, Math.atan2(r[1] - p[1], r[0] - p[0]), inAir, 1.4);
    if (found) hits.push([v, found[0], found[1], p]);
  }
  return [hits.length, looked, hits];
}

/** Mueve el cable a donde mejor cae sobre las líneas de las fotos. */
function settled(all, q) {
  const n = Math.max(6, Math.min(60, Math.round((q.to - q.from) / 0.25)));
  const [A, b] = [Array.from({ length: 5 }, () => Array(5).fill(0)), Array(5).fill(0)];
  let [count, error] = [0, 0];
  const seen = [];
  for (let k = 0; k <= n; k += 1) {
    const s = q.from + ((q.to - q.from) * k) / n;
    for (const [v, line, off, p] of seenAt(all, { ...q, reach: Infinity }, s)[2]) {
      seen.push(p[2]);
      const { R } = v;
      const [sin, cos] = [Math.sin(line.angle), Math.cos(line.angle)];
      const moves = (d) => {
        const [x, y, z] = [0, 3, 6].map((r) => R[r] * d[0] + R[r + 1] * d[1] + R[r + 2] * d[2]);
        return (sin * (all.focal * x - (p[0] - all.width / 2) * z) - cos * (all.focal * y - (p[1] - all.height / 2) * z)) / p[2];
      };
      const [side, up] = [moves([-q.e[1], q.e[0], 0]), moves([0, 0, 1])];
      const row = [side, side * s, up, up * s, up * s * s];
      const weight = 1 / (1 + off * off);
      for (let i = 0; i < 5; i += 1) {
        b[i] -= weight * off * row[i];
        for (let j = 0; j < 5; j += 1) A[i][j] += weight * row[i] * row[j];
      }
      count += 1;
      error += Math.abs(off);
    }
  }
  if (count < 20) return null;
  for (let i = 0; i < 5; i += 1) A[i][i] *= 1.0001;
  A[4][4] += count * stiff(q.to - q.from);
  const x = solve(A, b);
  if (!x) return null;
  const turn = Math.atan2(q.e[1], q.e[0]) + x[1];
  return { ...q, o: [q.o[0] - q.e[1] * x[0], q.o[1] + q.e[0] * x[0]], e: [Math.cos(turn), Math.sin(turn)], z: [q.z[0] + x[2], q.z[1] + x[3], q.z[2] + x[4]], error: error / count, reach: reachOf(seen) };
}

/**
 * Desde cuántos lados se ve el cable (rad): lo que giran a su alrededor las fotos que lo ven, sin contar la décima parte de cada punta. Si
 * todas lo miran del mismo lado, no se sabe a qué distancia está, y la orilla de una pared pasa por un cable en el aire.
 */
function around(all, q, spots) {
  const angles = spots.flatMap((s) => {
    const P = onWire(q, s);
    return seenAt(all, q, s)[2].map(([{ C }]) => Math.atan2((C[1] - P[1]) * q.e[0] - (C[0] - P[0]) * q.e[1], C[2] - P[2]));
  }).sort((a, b) => a - b);
  return angles.length ? angles[Math.floor(0.9 * (angles.length - 1))] - angles[Math.floor(0.1 * (angles.length - 1))] : 0;
}

/** Lo menos que tienen que girar (rad), unos 10 grados; y con menos de 24, más fotos tienen que verlo. */
const [SPREAD, WIDE] = [0.17, 0.42];

const STEP = 0.2;
const SHIFTS = [-0.3, -0.15, 0.15, 0.3].flatMap((d) => [[d, 0], [0, d]]);

/** Los pedazos (`piecesOf`) en puntos [x, y, z, peso], y los que van más o menos acostados, del que más se ve al que menos. */
function laid(pieces) {
  const points = pieces.map(({ P, Q, length, yes }) => {
    const n = Math.max(2, Math.round(length / 0.25));
    return Array.from({ length: n + 1 }, (_, k) => [...between(P, Q, k / n), yes]);
  });
  const lying = pieces.map((_, k) => k).filter((k) => Math.hypot(pieces[k].P[0] - pieces[k].Q[0], pieces[k].P[1] - pieces[k].Q[1]) / pieces[k].length > 0.7);
  return { points, order: lying.sort((a, b) => pieces[b].yes * pieces[b].length - pieces[a].yes * pieces[a].length) };
}

/** El cable que sale del pedazo `first` y de los de `left` que lo siguen, que se sacan de ahí; `key`: cuáles fueron. */
function gathered(points, left, first) {
  left.delete(first);
  const mine = [first];
  let q = through(points[first]);
  for (let round = 0; q && round < 12; round += 1) {
    // Un pedazo corto apenas dice hacia dónde va el cable.
    const sway = Math.max(0.03, Math.min(0.2, 0.08 / (q.to - q.from)));
    const more = [...left].filter((k) => {
      let [gap, worst] = [Infinity, 0];
      for (const p of points[k]) {
        const s = along(q, p);
        const over = Math.max(0, q.from - s, s - q.to);
        gap = Math.min(gap, over);
        worst = Math.max(worst, away(q, p) / (0.07 + sway * over));
      }
      return gap < 4 && worst < 1;
    });
    if (!more.length) break;
    for (const k of more) left.delete(k);
    mine.push(...more);
    q = through(mine.flatMap((k) => points[k])) ?? q;
  }
  return { q, key: mine.join() };
}

/** Si en ese punto del cable lo ven bastantes de las fotos que miran. */
const visible = (all, q, s) => {
  const [yes, looked] = seenAt(all, q, s);
  return yes >= 4 && yes >= 0.2 * looked;
};

/** El cable puesto donde lo ven las fotos, de punta a punta, con lo que se ve de él; o nada, si no lo es. */
function checked(all, q, shortest) {
  const again = () => {
    for (let k = 0; k < 3 && q; k += 1) q = settled(all, q);
  };
  again();
  if (!q) return null;
  // Hasta dónde llega de verdad: se camina hacia los dos lados mientras se vea.
  const walk = (way) => {
    let [last, miss] = [(q.from + q.to) / 2, 0];
    for (let s = last; miss < 12; s += way * STEP) {
      if (visible(all, q, s)) [last, miss] = [s, 0];
      else miss += 1;
    }
    return last;
  };
  for (let k = 0; k < 2 && q; k += 1) {
    const [from, to] = [walk(-1), walk(1)];
    Object.assign(q, { from, to });
    again();
  }
  if (!q || q.to - q.from < shortest) return null;
  const n = Math.max(8, Math.min(40, Math.round((q.to - q.from) / 0.3)));
  const spots = Array.from({ length: n }, (_, k) => q.from + ((q.to - q.from) * (k + 0.5)) / n);
  const [part, photos] = portion(all, q, spots);
  q = { ...q, length: q.to - q.from, spots, part, photos };
  if (photos < 5 || (q.error > 1 && photos < 12)) return null;
  q.whole = spots.filter((s) => visible(all, q, s)).length / n;
  // Mientras más corto, menos se le perdona que a ratos no se vea.
  if (q.whole < (q.length < 8 ? 0.85 : 0.6)) return null;
  q.turn = around(all, q, spots);
  if (q.turn < SPREAD || (q.turn < WIDE && part < 0.36)) return null;
  return q;
}

/** Qué parte de las fotos que miran esos puntos del cable, corrido `shift`, ven una línea ahí; y cuántas por punto. */
function portion(all, q, spots, shift = null) {
  let [yes, looked] = [0, 0];
  for (const s of spots) {
    const [a, b] = seenAt(all, q, s, shift);
    [yes, looked] = [yes + a, looked + b];
  }
  return [yes / Math.max(1, looked), yes / spots.length];
}

/** Los grupos de pedazos que no son un cable: casi todos, y por eso se reparten entre los hilos (`part` de `parts`). Da el `key` de cada uno. */
export function failedOf(all, pieces, { shortest = 2, part = 0, parts = 1 } = {}) {
  const { points, order } = laid(pieces);
  const left = new Set(order);
  const failed = [];
  let turn = 0;
  for (const first of order) {
    if (!left.has(first)) continue;
    const { q, key } = gathered(points, left, first);
    turn += 1;
    if (!q || turn % parts !== part) continue;
    if (!checked(all, q, shortest)) failed.push(key);
  }
  return failed;
}

/** Junta los pedazos (`piecesOf`) en cables. `failed`: los grupos que ya se sabe que no lo son (`failedOf`). */
export function wiresFrom(all, pieces, failed, { shortest = 2 } = {}) {
  const { points, order } = laid(pieces);
  const left = new Set(order);
  const known = new Set(failed);
  const out = [];
  for (const first of order) {
    if (!left.has(first)) continue;
    const { q: rough, key } = gathered(points, left, first);
    const q = rough && !known.has(key) && checked(all, rough, shortest);
    if (!q) continue;
    const { spots, part } = q;
    const twin = out.some((w) => spots.filter((s) => {
      const p = onWire(q, s);
      const t = along(w, p);
      return t > w.from - 0.3 && t < w.to + 0.3 && away(w, p) < 0.06;
    }).length > 0.5 * spots.length);
    if (twin) continue;
    // Lo que se ve, contra lo que se vería por casualidad un poco a los lados: un dibujo que se repite engaña, un cable no.
    q.chance = SHIFTS.map((d) => portion(all, q, spots, d)[0]).sort((a, b) => a - b)[4];
    if (part < 3 * q.chance) continue;
    delete q.spots;
    out.push(q);
    // Cada línea de una foto es de un solo cable: si no, dos cables que van juntos hacen creer que hay otros a otra altura.
    for (let s = q.from; s <= q.to; s += STEP) for (const [, line, off] of seenAt(all, q, s)[2]) if (Math.abs(off) < 2.2) line.mine = (line.mine ?? 0) + 1;
    for (const v of all.views) for (const s of v.lines) {
      if (s.mine >= 3) s.taken = true;
      s.mine = 0;
    }
    for (const k of left) if (points[k].filter((p) => along(q, p) > q.from - 0.5 && along(q, p) < q.to + 0.5 && away(q, p) < 0.1).length > 0.6 * points[k].length) left.delete(k);
  }
  return out.sort((a, b) => b.length - a.length);
}

/** El cable medido desde `origin`, solo lo que queda dentro de `size` ([ancho, fondo] desde ahí, en metros); null si no queda casi nada. */
export function within(wire, origin, size) {
  const o = [wire.o[0] - origin[0], wire.o[1] - origin[1]];
  let [from, to] = [wire.from, wire.to];
  for (const k of [0, 1]) {
    if (Math.abs(wire.e[k]) < 1e-9) {
      if (o[k] < 0 || o[k] > size[k]) return null;
      continue;
    }
    const ends = [-o[k] / wire.e[k], (size[k] - o[k]) / wire.e[k]];
    [from, to] = [Math.max(from, Math.min(...ends)), Math.min(to, Math.max(...ends))];
  }
  return to - from < 1 ? null : { ...wire, o, z: [wire.z[0] - origin[2], wire.z[1], wire.z[2]], from, to };
}

/** El cable como una lista de puntos [x, y, z], uno cada `step` metros o menos. */
export function pathOf(wire, step = 0.5) {
  const n = Math.max(1, Math.ceil((wire.to - wire.from) / step));
  return Array.from({ length: n + 1 }, (_, k) => onWire(wire, wire.from + ((wire.to - wire.from) * k) / n));
}

/** A cuánto (al cuadrado) queda el punto [x, y, z] del triángulo de esquinas a, b, c (dónde empieza cada una en `p`). */
function awayFrom(p, a, b, c, x, y, z) {
  const [abx, aby, abz, acx, acy, acz] = [p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2], p[c] - p[a], p[c + 1] - p[a + 1], p[c + 2] - p[a + 2]];
  const [apx, apy, apz] = [x - p[a], y - p[a + 1], z - p[a + 2]];
  const [d00, d01, d11, d20, d21] = [abx * abx + aby * aby + abz * abz, abx * acx + aby * acy + abz * acz, acx * acx + acy * acy + acz * acz, apx * abx + apy * aby + apz * abz, apx * acx + apy * acy + apz * acz];
  const all = d00 * d11 - d01 * d01;
  const [v, w] = all > 1e-18 ? [(d11 * d20 - d01 * d21) / all, (d00 * d21 - d01 * d20) / all] : [-1, -1];
  const at = (s, t) => (apx - abx * s - acx * t) ** 2 + (apy - aby * s - acy * t) ** 2 + (apz - abz * s - acz * t) ** 2;
  if (v >= 0 && w >= 0 && v + w <= 1) return at(v, w);
  // Si no cae adentro, lo más cerca está en una de las tres orillas.
  const clamp = (k) => Math.max(0, Math.min(1, k || 0));
  const [s, u] = [clamp(d20 / d00), clamp(d21 / d11)];
  const m = clamp((d21 - d20 + d00 - d01) / (d00 - 2 * d01 + d11));
  return Math.min(at(s, 0), at(0, u), at(1 - m, m));
}

/** A menos de esto (m) de la malla, lo que se vio ya está en el modelo: la baranda de una verja, la orilla de un techo. */
const THERE = 0.12;

/** Los cables que la malla no tiene. */
export function offModel(wires, { position, index }) {
  const size = 0.5;
  const key = (i, j, k) => (i + 5000) * 1e8 + (j + 5000) * 1e4 + (k + 5000);
  const spots = [];
  const cells = new Map();
  const [lo, hi] = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]];
  wires.forEach((wire, w) => {
    for (const p of pathOf(wire, 0.2)) {
      spots.push({ w, p, near: false });
      p.forEach((v, c) => ([lo[c], hi[c]] = [Math.min(lo[c], v - THERE), Math.max(hi[c], v + THERE)]));
      const [a, b] = [-THERE, THERE].map((d) => p.map((v) => Math.floor((v + d) / size)));
      for (let i = a[0]; i <= b[0]; i += 1) for (let j = a[1]; j <= b[1]; j += 1) for (let k = a[2]; k <= b[2]; k += 1) {
        const here = key(i, j, k);
        if (cells.has(here)) cells.get(here).push(spots.length - 1);
        else cells.set(here, [spots.length - 1]);
      }
    }
  });
  if (!wires.length) return [];
  for (let t = 0; t < index.length; t += 3) {
    const [a, b, c] = [index[t] * 3, index[t + 1] * 3, index[t + 2] * 3];
    let out = false;
    const from = [0, 0, 0];
    const to = [0, 0, 0];
    for (let k = 0; k < 3 && !out; k += 1) {
      const [u, v, w] = [position[a + k], position[b + k], position[c + k]];
      const [least, most] = [Math.min(u, v, w), Math.max(u, v, w)];
      out = most < lo[k] || least > hi[k];
      [from[k], to[k]] = [Math.floor(Math.max(least, lo[k]) / size), Math.floor(Math.min(most, hi[k]) / size)];
    }
    if (out) continue;
    for (let i = from[0]; i <= to[0]; i += 1) for (let j = from[1]; j <= to[1]; j += 1) for (let k = from[2]; k <= to[2]; k += 1) {
      for (const s of cells.get(key(i, j, k)) ?? []) {
        const spot = spots[s];
        if (!spot.near && awayFrom(position, a, b, c, ...spot.p) < THERE * THERE) spot.near = true;
      }
    }
  }
  const [near, all] = [new Uint32Array(wires.length), new Uint32Array(wires.length)];
  for (const s of spots) {
    all[s.w] += 1;
    near[s.w] += s.near ? 1 : 0;
  }
  return wires.filter((_, w) => near[w] < 0.4 * all[w]);
}

/** Los puntos donde se mide el grueso de cada cable: [x, y, z, rumbo, ...], `PLACES` por cable. */
export const PLACES = 8;
export const placesOn = (wires) => Float32Array.from(wires.flatMap((wire) => Array.from({ length: PLACES }, (_, k) => [...onWire(wire, wire.from + ((wire.to - wire.from) * (k + 0.5)) / PLACES), Math.atan2(wire.e[1], wire.e[0])]).flat()));

/** Lo más fino y lo más grueso que puede ser un cable, o varios amarrados (m), y lo que se pone si no se pudo medir. */
const [THINNEST, THICKEST, USUAL] = [0.01, 0.08, 0.015];

/**
 * El grueso de cada cable, según los cortes a través de `placesOn` que da `createLook(...).across`, cada `step` metros. Una foto lo ve
 * emborronado: lo que se mide es el ancho a media altura, sin lo que pone el borrón.
 */
export function thickness(count, { first, tans, blurs, cuts }, step) {
  const n = first.at(-1) ? cuts.length / first.at(-1) : 0;
  const half = (n - 1) / 2;
  return Array.from({ length: count }, (_, w) => {
    const seen = [];
    for (let c = first[w * PLACES]; c < first[(w + 1) * PLACES]; c += 1) {
      const cut = cuts.subarray(c * n, (c + 1) * n);
      if (cut.some((v) => v < 0)) continue;
      const base = middle([...cut]);
      const far = Math.round(0.05 / step);
      let top = half;
      for (let k = half - far; k <= half + far; k += 1) if (Math.abs(cut[k] - base) > Math.abs(cut[top] - base)) top = k;
      const high = cut[top] - base;
      const noise = middle(Array.from(cut, (v) => Math.abs(v - base)));
      if (Math.abs(high) < 6 * noise || Math.abs(high) < 0.02) continue;
      const edge = (way) => {
        for (let k = top; k >= 0 && k < n; k += way) {
          const [v, next] = [(cut[k] - base) / high, (cut[k + way] - base) / high];
          if (next < 0.5) return Math.abs(k - top) + (v - 0.5) / (v - next);
        }
        return NaN;
      };
      const wide = (edge(1) + edge(-1)) * step;
      if (!(wide < 0.2)) continue;
      // El corte va acostado: visto de lado se alarga.
      const slant = Math.hypot(1, tans[c]);
      const blur = 2.355 * blurs[c];
      seen.push([Math.sqrt(Math.max(0, (wide / slant) ** 2 - blur ** 2)), blurs[c]]);
    }
    if (seen.length < 4) return USUAL;
    // Mandan las fotos de más cerca.
    const best = seen.sort((a, b) => a[1] - b[1]).slice(0, Math.max(8, seen.length >> 1)).map(([v]) => v);
    return Math.max(THINNEST, Math.min(THICKEST, middle(best)));
  });
}
