// Retoques de una malla ya hecha, de las fotos o de Metashape: contar lo que tiene, quitar pedazos sueltos, cerrar huecos, alisar y
// reducir. Trabaja con lo que da `readModel` (glb.js); las texturas se quedan como están. En metros, con la altura hacia arriba.
import { neighbours } from "./dense-paint.js?v=20261229d";
import { smoothMesh } from "./dense-smooth.js?v=20261229d";

/** El mismo número para los vértices que están en el mismo sitio: por las orillas de las fotos cada uno está varias veces. */
export function weld(position) {
  const n = position.length / 3;
  const to = new Uint32Array(n);
  const size = 1 << Math.ceil(Math.log2(Math.max(16, n * 2)));
  const table = new Int32Array(size).fill(-1);
  const first = [];
  const at = (v) => Math.round(position[v] * 1e4);
  for (let v = 0; v < n; v += 1) {
    const [x, y, z] = [at(v * 3), at(v * 3 + 1), at(v * 3 + 2)];
    let h = (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) & (size - 1);
    for (;;) {
      const o = table[h];
      if (o < 0) {
        table[h] = v;
        to[v] = first.length;
        first.push(v);
        break;
      }
      if (at(o * 3) === x && at(o * 3 + 1) === y && at(o * 3 + 2) === z) {
        to[v] = to[o];
        break;
      }
      h = (h + 1) & (size - 1);
    }
  }
  return { to, first: Uint32Array.from(first) };
}

const after = (e) => (e % 3 === 2 ? e - 2 : e + 1);
const point = (position, v) => [position[v * 3], position[v * 3 + 1], position[v * 3 + 2]];
const cross = (a, b, c) => {
  const [ux, uy, uz, vx, vy, vz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2], c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  return [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
};

/** Los triángulos sin los que no miden nada o tienen dos esquinas en el mismo sitio. */
function sound(index, to) {
  const out = [];
  for (let e = 0; e < index.length; e += 3) {
    const [a, b, c] = [to[index[e]], to[index[e + 1]], to[index[e + 2]]];
    if (a !== b && b !== c && c !== a) out.push(index[e], index[e + 1], index[e + 2]);
  }
  return Uint32Array.from(out);
}

/** Los pedazos que no se tocan entre sí: {piece: número de pedazo por triángulo, list: [{triangles, area, size}]}. `size`: de punta a punta. */
export function pieces(position, index, to) {
  const root = new Uint32Array(to.reduce((m, v) => Math.max(m, v), 0) + 1).map((_, v) => v);
  const find = (v) => {
    while (root[v] !== v) v = root[v] = root[root[v]];
    return v;
  };
  for (let e = 0; e < index.length; e += 3) {
    const a = find(to[index[e]]);
    root[find(to[index[e + 1]])] = a;
    root[find(to[index[e + 2]])] = find(a);
  }
  const ids = new Map();
  const list = [];
  const piece = new Uint32Array(index.length / 3);
  for (let t = 0; t < piece.length; t += 1) {
    const r = find(to[index[t * 3]]);
    if (!ids.has(r)) {
      ids.set(r, list.length);
      list.push({ triangles: 0, area: 0, lo: [Infinity, Infinity, Infinity], hi: [-Infinity, -Infinity, -Infinity] });
    }
    piece[t] = ids.get(r);
    const p = list[piece[t]];
    const [a, b, c] = [0, 1, 2].map((k) => point(position, index[t * 3 + k]));
    p.triangles += 1;
    p.area += Math.hypot(...cross(a, b, c)) / 2;
    for (const q of [a, b, c]) for (let k = 0; k < 3; k += 1) {
      p.lo[k] = Math.min(p.lo[k], q[k]);
      p.hi[k] = Math.max(p.hi[k], q[k]);
    }
  }
  return { piece, list: list.map(({ lo, hi, ...p }) => ({ ...p, size: Math.hypot(...hi.map((v, k) => v - lo[k])) })) };
}

/** Quita los pedazos sueltos que miden menos de `size` m de punta a punta. El más grande se queda siempre. */
export function withoutPieces(position, index, size) {
  const { to } = weld(position);
  const { piece, list } = pieces(position, index, to);
  const most = list.reduce((m, p, i) => (p.area > list[m].area ? i : m), 0);
  const gone = list.map((p, i) => i !== most && p.size < size);
  return { index: index.filter((_, e) => !gone[piece[Math.floor(e / 3)]]), removed: gone.filter(Boolean).length };
}

/** Dice si un punto, visto desde arriba, está a menos de medio metro de donde ya no hay malla. Un hueco rodeado de malla no cuenta. */
function beyond(position, index, cell = 0.25) {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const v of index) {
    const [x, y] = [position[v * 3], position[v * 3 + 1]];
    [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
  }
  const PAD = 3;
  const [w, h] = [x1 - x0, y1 - y0].map((v) => Math.floor(v / cell) + 1 + 2 * PAD);
  const at = (x, y) => (Math.floor((y - y0) / cell) + PAD) * w + Math.floor((x - x0) / cell) + PAD;
  const full = new Uint8Array(w * h);
  for (let e = 0; e < index.length; e += 3) {
    const [a, b, c] = [index[e] * 3, index[e + 1] * 3, index[e + 2] * 3];
    const [ux, uy, vx, vy] = [position[b] - position[a], position[b + 1] - position[a + 1], position[c] - position[a], position[c + 1] - position[a + 1]];
    const n = Math.max(1, Math.ceil((2 * Math.max(Math.hypot(ux, uy), Math.hypot(vx, vy), Math.hypot(ux - vx, uy - vy))) / cell));
    for (let i = 0; i <= n; i += 1) for (let j = 0; i + j <= n; j += 1) full[at(position[a] + (ux * i + vx * j) / n, position[a + 1] + (uy * i + vy * j) / n)] = 1;
  }
  // Lo vacío a lo que se llega desde afuera, y dos cuadros más.
  const free = new Uint8Array(w * h);
  const stack = [0];
  free[0] = 1;
  while (stack.length) {
    const c = stack.pop();
    const x = c % w;
    for (const n of [x > 0 ? c - 1 : -1, x < w - 1 ? c + 1 : -1, c - w, c + w]) {
      if (n < 0 || n >= full.length || full[n] || free[n]) continue;
      free[n] = 1;
      stack.push(n);
    }
  }
  return (x, y) => {
    const c = at(x, y);
    for (let v = -2; v <= 2; v += 1) for (let u = -2; u <= 2; u += 1) if (free[c + v * w + u]) return true;
    return false;
  };
}

/**
 * Las orillas abiertas, cada una como la vuelta que le falta a la malla: [{corners: [vértice, ...], long, wide}], en el orden que lleva
 * el triángulo que la taparía. `long`: lo que mide la vuelta; `wide`: de punta a punta; `edge`: es parte de la orilla de afuera, donde se
 * cortó el terreno, y no un hueco.
 */
export function rims(position, index, to) {
  const corner = index.map((v) => to[v]);
  const near = neighbours(corner);
  /** De cada vértice, los lados abiertos que llegan a él: se recorren al revés. */
  const from = new Map();
  let open = 0;
  for (let e = 0; e < near.length; e += 1) {
    if (near[e] >= 0) continue;
    const v = corner[after(e)];
    if (!from.has(v)) from.set(v, []);
    from.get(v).push(e);
    open += 1;
  }
  const out = [];
  const own = pieces(position, index, to);
  const measure = (path) => {
    const corners = path.map((e) => index[after(e)]);
    const [lo, hi] = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]];
    let long = 0;
    corners.forEach((v, i) => {
      const [p, q] = [point(position, v), point(position, corners[(i + 1) % corners.length])];
      long += Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
      for (let k = 0; k < 3; k += 1) {
        lo[k] = Math.min(lo[k], p[k]);
        hi[k] = Math.max(hi[k], p[k]);
      }
    });
    // Una hoja suelta es todo orilla: lo que encierra su vuelta es ella misma.
    const middle = [0, 1, 2].map((k) => (lo[k] + hi[k]) / 2);
    const flat = corners.map((v, i) => cross(middle, point(position, v), point(position, corners[(i + 1) % corners.length])));
    const inside = Math.hypot(...[0, 1, 2].map((k) => flat.reduce((s, n) => s + n[k], 0))) / 2;
    return { corners, long, wide: Math.hypot(...hi.map((v, k) => v - lo[k])), edge: inside > 0.6 * own.list[own.piece[Math.floor(path[0] / 3)]].area };
  };
  for (const start of from.keys()) {
    while (from.get(start)?.length) {
      const path = [];
      const place = new Map([[start, 0]]);
      let v = start;
      while (from.get(v)?.length) {
        const e = from.get(v).pop();
        path.push(e);
        v = corner[e];
        const back = place.get(v);
        if (back === undefined) {
          place.set(v, path.length);
          continue;
        }
        // Al volver a pasar por un punto, lo recorrido desde la vez anterior es una vuelta completa.
        const loop = path.splice(back);
        for (const o of loop) if (corner[o] !== v) place.delete(corner[o]);
        if (loop.length > 2) out.push(measure(loop));
      }
    }
  }
  // Al cortar el terreno también quedan abiertas otras cosas que pasan por ahí, como un cable o un alero.
  const outside = beyond(position, index);
  for (const r of out) r.edge ||= r.corners.filter((v) => outside(position[v * 3], position[v * 3 + 1])).length > r.corners.length / 2;
  return { list: out, open };
}

/** Los triángulos que tapan una vuelta de puntos, [i, j, k] en el mismo orden: los que menos miden y menos se doblan. */
export function patch(points) {
  const n = points.length;
  if (n < 3) return [];
  if (n === 3) return [[0, 1, 2]];
  const out = [];
  if (n <= 90) {
    // Lo que cuesta tapar de i a j, probando dónde va el tercer punto.
    const cost = new Float64Array(n * n);
    const best = new Int32Array(n * n).fill(-1);
    const facing = new Array(n * n).fill(null);
    for (let span = 2; span < n; span += 1) {
      for (let i = 0; i + span < n; i += 1) {
        const j = i + span;
        let least = Infinity;
        for (let m = i + 1; m < j; m += 1) {
          const c = cross(points[i], points[m], points[j]);
          const area = Math.hypot(...c);
          const face = area > 1e-12 ? c.map((v) => v / area) : null;
          let bend = 0;
          for (const o of [facing[i * n + m], facing[m * n + j]]) if (o && face) bend = Math.max(bend, 1 - (o[0] * face[0] + o[1] * face[1] + o[2] * face[2]));
          const all = cost[i * n + m] + cost[m * n + j] + area * (1 + 2 * bend);
          if (all < least) {
            least = all;
            best[i * n + j] = m;
            facing[i * n + j] = face;
          }
        }
        cost[i * n + j] = least;
      }
    }
    const stack = [[0, n - 1]];
    while (stack.length) {
      const [i, j] = stack.pop();
      if (j - i < 2) continue;
      const m = best[i * n + j];
      out.push([i, m, j]);
      stack.push([i, m], [m, j]);
    }
    return out;
  }
  // Muchos puntos: orejas en el plano que mejor le va a la vuelta, de la más llena a la más picuda.
  let normal = [0, 0, 0];
  points.forEach((p, i) => cross(points[0], p, points[(i + 1) % n]).forEach((v, k) => (normal[k] += v)));
  const long = Math.hypot(...normal) || 1;
  normal = normal.map((v) => v / long);
  const [a, b] = [0, 1, 2].filter((k) => k !== normal.reduce((m, v, k) => (Math.abs(v) > Math.abs(normal[m]) ? k : m), 0));
  const third = 3 - a - b;
  const sign = Math.sign(normal[third]) * (third === 1 ? -1 : 1) || 1;
  const flat = points.map((p) => [p[a], p[b]]);
  const turn = (p, q, r) => sign * ((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
  const left = points.map((_, i) => i);
  const shape = (i) => {
    const [p, q, r] = [left[(i + left.length - 1) % left.length], left[i], left[(i + 1) % left.length]];
    const [P, Q, R] = [flat[p], flat[q], flat[r]];
    const area = turn(P, Q, R);
    if (area <= 0) return -1;
    for (const o of left) {
      if (o === p || o === q || o === r) continue;
      const O = flat[o];
      if (turn(P, Q, O) >= 0 && turn(Q, R, O) >= 0 && turn(R, P, O) >= 0) return -1;
    }
    return area / ((P[0] - Q[0]) ** 2 + (P[1] - Q[1]) ** 2 + (Q[0] - R[0]) ** 2 + (Q[1] - R[1]) ** 2 + (R[0] - P[0]) ** 2 + (R[1] - P[1]) ** 2);
  };
  let good = left.map((_, i) => shape(i));
  while (left.length > 3) {
    let i = good.reduce((m, v, k) => (v > good[m] ? k : m), 0);
    if (good[i] < 0) {
      good = left.map((_, k) => shape(k));
      i = good.reduce((m, v, k) => (v > good[m] ? k : m), 0);
    }
    const m = left.length;
    out.push([left[(i + m - 1) % m], left[i], left[(i + 1) % m]]);
    left.splice(i, 1);
    good.splice(i, 1);
    for (const k of [(i + left.length - 1) % left.length, i % left.length]) good[k] = shape(k);
  }
  out.push([left[0], left[1], left[2]]);
  return out;
}

/**
 * Tapa los huecos que miden hasta `size` m de punta a punta. Da los triángulos nuevos aparte, porque no tienen foto: {index, added:
 * [[a, b, c], ...], closed, left}. `left`: los que quedan abiertos, sin contar la orilla de afuera.
 */
export function closeHoles(position, index, size) {
  const { to } = weld(position);
  const clean = sound(index, to);
  const { list } = rims(position, clean, to);
  const added = [];
  let [closed, left] = [0, 0];
  for (const { corners, wide, edge } of list) {
    if (edge) continue;
    if (wide > size) {
      left += 1;
      continue;
    }
    for (const t of patch(corners.map((v) => point(position, v)))) added.push(t.map((i) => corners[i]));
    closed += 1;
  }
  return { index: clean, added, closed, left };
}

/** Alisa sin redondear las orillas del techo y sin mover ningún punto más de `most` m. */
export function smoothed(position, index, most) {
  const { to, first } = weld(position);
  const place = new Float32Array(first.length * 3);
  first.forEach((v, i) => place.set(position.subarray(v * 3, v * 3 + 3), i * 3));
  const corner = sound(index, to).map((v) => to[v]);
  const before = Float32Array.from(place);
  smoothMesh(place, corner, neighbours(corner), { most });
  // Al deshacer los triángulos virados un punto puede irse más lejos.
  for (let v = 0; v < place.length; v += 3) {
    const far = Math.hypot(place[v] - before[v], place[v + 1] - before[v + 1], place[v + 2] - before[v + 2]);
    if (far > most) for (let k = v; k < v + 3; k += 1) place[k] = before[k] + ((place[k] - before[k]) * most) / far;
  }
  const out = new Float32Array(position.length);
  for (let v = 0; v < to.length; v += 1) out.set(place.subarray(to[v] * 3, to[v] * 3 + 3), v * 3);
  return out;
}

/** El ancho y el alto de una imagen JPEG o PNG, sin abrirla. */
export function imageSize(bytes) {
  const u16 = (i) => (bytes[i] << 8) | bytes[i + 1];
  if (bytes[0] === 0x89 && bytes[1] === 0x50) return [(u16(16) << 16) | u16(18), (u16(20) << 16) | u16(22)];
  for (let i = 2; i + 9 < bytes.length && bytes[i] === 0xff; ) {
    const kind = bytes[i + 1];
    if (kind >= 0xc0 && kind <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(kind)) return [u16(i + 7), u16(i + 5)];
    i += 2 + u16(i + 2);
  }
  return null;
}

/** Los bytes de la imagen `i` del GLB. */
export function imageBytes({ json, bin }, i) {
  const v = json.bufferViews[json.images[i].bufferView];
  return bin.subarray(v.byteOffset || 0, (v.byteOffset || 0) + v.byteLength);
}

/** Lo que tiene la malla. `pixel`: los metros que mide un píxel de la textura en lo que mira hacia arriba, el de en medio. */
export function facts({ glb, parts, position, index, uv }) {
  const { to, first } = weld(position);
  const clean = sound(index, to);
  const { list } = pieces(position, clean, to);
  const { list: open } = rims(position, clean, to);
  const images = [...new Set(parts.filter((p) => p.textured).map((p) => p.image))].map((i) => ({ image: i, size: imageSize(imageBytes(glb, i)) }));
  const sizes = new Map(images.map(({ image, size }) => [image, size]));
  const pixel = [];
  let area = 0;
  for (const p of parts) {
    const size = p.textured && sizes.get(p.image);
    for (let e = p.firstTriangle * 3; e < (p.firstTriangle + p.triangles) * 3; e += 3) {
      const [a, b, c] = [index[e], index[e + 1], index[e + 2]];
      const n = cross(point(position, a), point(position, b), point(position, c));
      const real = Math.hypot(...n) / 2;
      area += real;
      if (!size || n[2] < 1.8 * real) continue;
      const flat = (Math.abs((uv[b * 2] - uv[a * 2]) * (uv[c * 2 + 1] - uv[a * 2 + 1]) - (uv[c * 2] - uv[a * 2]) * (uv[b * 2 + 1] - uv[a * 2 + 1])) / 2) * size[0] * size[1];
      if (flat > 0) pixel.push([Math.sqrt(real / flat), real]);
    }
  }
  pixel.sort((a, b) => a[0] - b[0]);
  let half = pixel.reduce((s, [, m]) => s + m, 0) / 2;
  const middle = pixel.find(([, m]) => (half -= m) <= 0);
  return {
    triangles: index.length / 3, vertices: first.length, area, pieces: list.length,
    holes: open.filter((r) => !r.edge).map((r) => r.wide).sort((a, b) => b - a),
    textures: images.map(({ size }) => size), pixel: middle?.[0] ?? null,
  };
}

/** De qué parte (qué textura) es cada triángulo de `index`, que ya no va en el orden del archivo: [[parte, Uint32Array de esquinas]]. */
export function byPart(parts, index) {
  const out = parts.map(() => []);
  const last = parts.length - 1;
  for (let e = 0; e < index.length; e += 3) {
    let p = last;
    while (p > 0 && index[e] < parts[p].firstVertex) p -= 1;
    out[p].push(index[e], index[e + 1], index[e + 2]);
  }
  return out.map((corners, p) => [p, Uint32Array.from(corners)]);
}

/** El mismo GLB con otras imágenes: `list`, [{bytes, mimeType}] en el orden de siempre, y las nuevas al final. */
export function withImages(list) {
  const bin = new Uint8Array(list.reduce((s, { bytes }) => s + bytes.length, 0));
  const [bufferViews, images] = [[], []];
  let at = 0;
  for (const { bytes, mimeType } of list) {
    bin.set(bytes, at);
    images.push({ bufferView: bufferViews.length, mimeType });
    bufferViews.push({ byteOffset: at, byteLength: bytes.length });
    at += bytes.length;
  }
  return { json: { images, bufferViews }, bin };
}
