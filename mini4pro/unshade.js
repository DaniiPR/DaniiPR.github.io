// Quita de la textura las sombras que había al tomar las fotos. Busca hacia dónde estaba el sol probando cuál posición explica mejor
// lo claro y lo oscuro de los techos y el suelo, mide cuánto más claro es lo que recibe sol que lo que solo recibe cielo, y aclara la
// sombra por eso mismo. Las cuentas de aquí son las del procesador; los rayos y la textura van en unshade-gpu.js.

export const linear = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const gray = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/** Lo que alumbra lo que tapa el cielo, contra el cielo. */
export const BOUNCE = 0.25;

/** Cuánto cielo ve cada punto, de 0 a 1. `ways`: direcciones repartidas por igual en el cielo; `lit(i, s)`: si el punto i ve la s. */
export function openness({ normal }, ways, lit) {
  return Float32Array.from({ length: normal.length / 3 }, (_, i) => {
    let [all, open] = [0, 0];
    ways.forEach((d, s) => {
      const w = Math.max(0, normal[i * 3] * d[0] + normal[i * 3 + 1] * d[1] + normal[i * 3 + 2] * d[2]);
      all += w;
      open += lit(i, s) ? w : w * BOUNCE;
    });
    return all ? open / all : 1;
  });
}

/** Puntos repartidos por igual en lo que mira hacia arriba: {point, normal (3 por punto), uv (2), part}. Siempre salen los mismos. */
export function scatter({ position, index, uv, parts }, count, least = 0.35) {
  const n = index.length / 3;
  const sum = new Float64Array(n + 1);
  const facing = new Float32Array(n * 3);
  for (let t = 0; t < n; t += 1) {
    const [a, b, c] = [index[t * 3] * 3, index[t * 3 + 1] * 3, index[t * 3 + 2] * 3];
    const [ux, uy, uz, vx, vy, vz] = [0, 1, 2].map((k) => position[b + k] - position[a + k]).concat([0, 1, 2].map((k) => position[c + k] - position[a + k]));
    const q = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    const long = Math.hypot(...q) || 1e-12;
    facing.set(q.map((v) => v / long), t * 3);
    sum[t + 1] = sum[t] + (q[2] / long > least ? long / 2 : 0);
  }
  const out = { point: new Float32Array(count * 3), normal: new Float32Array(count * 3), uv: new Float32Array(count * 2), part: new Uint16Array(count) };
  let seed = 1;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  let [t, p] = [0, 0];
  for (let i = 0; i < count; i += 1) {
    const at = ((i + random()) / count) * sum[n];
    while (t < n - 1 && sum[t + 1] < at) t += 1;
    while (p < parts.length - 1 && index[t * 3] >= parts[p + 1].firstVertex) p += 1;
    while (p > 0 && index[t * 3] < parts[p].firstVertex) p -= 1;
    let [u, v] = [random(), random()];
    if (u + v > 1) [u, v] = [1 - u, 1 - v];
    const [a, b, c] = [index[t * 3], index[t * 3 + 1], index[t * 3 + 2]];
    for (let k = 0; k < 3; k += 1) out.point[i * 3 + k] = position[a * 3 + k] * (1 - u - v) + position[b * 3 + k] * u + position[c * 3 + k] * v;
    for (let k = 0; k < 2; k += 1) out.uv[i * 2 + k] = uv[a * 2 + k] * (1 - u - v) + uv[b * 2 + k] * u + uv[c * 2 + k] * v;
    out.normal.set(facing.subarray(t * 3, t * 3 + 3), i * 3);
    out.part[i] = p;
  }
  return out;
}

/** El color lineal de cada punto. `shots`: por parte, {width, height, data (RGBA)} o null. */
export function colorsOf({ uv, part }, shots) {
  const out = new Float32Array(part.length * 3);
  const table = Float32Array.from({ length: 256 }, (_, i) => linear(i / 255));
  for (let i = 0; i < part.length; i += 1) {
    const shot = shots[part[i]];
    if (!shot) continue;
    const [x, y] = [Math.min(shot.width - 1, Math.max(0, Math.floor(uv[i * 2] * shot.width))), Math.min(shot.height - 1, Math.max(0, Math.floor(uv[i * 2 + 1] * shot.height)))];
    for (let k = 0; k < 3; k += 1) out[i * 3 + k] = table[shot.data[(y * shot.width + x) * 4 + k]];
  }
  return out;
}

/** Posiciones del sol, a `step` radianes una de otra: todo el cielo desde 12° de alto, o las que están a menos de `reach` de `around`. */
export function skies(step, around = null, reach = 0) {
  const out = [];
  if (around) {
    const [x, y, z] = around;
    const side = Math.hypot(x, y) > 1e-6 ? [-y, x, 0].map((v) => v / Math.hypot(x, y)) : [1, 0, 0];
    const up = [y * side[2] - z * side[1], z * side[0] - x * side[2], x * side[1] - y * side[0]];
    const n = Math.round(reach / step);
    for (let i = -n; i <= n; i += 1) for (let j = -n; j <= n; j += 1) {
      const d = [0, 1, 2].map((k) => around[k] + side[k] * i * step + up[k] * j * step);
      const long = Math.hypot(...d);
      if (d[2] / long > 0.15) out.push(d.map((v) => v / long));
    }
    return out;
  }
  for (let e = (12 * Math.PI) / 180; e < Math.PI / 2; e += step) {
    const n = Math.max(1, Math.round((2 * Math.PI * Math.cos(e)) / step));
    for (let i = 0; i < n; i += 1) out.push([Math.cos(e) * Math.sin((2 * Math.PI * i) / n), Math.cos(e) * Math.cos((2 * Math.PI * i) / n), Math.sin(e)]);
  }
  return out;
}

/**
 * Qué tan bien explica cada posición del sol lo claro y lo oscuro: la correlación entre recibir sol y ser más claro que lo de alrededor
 * (cuadros de 3 m, para no comparar un techo blanco con la grama). `lit(i, s)`: si al punto i le da el sol s.
 */
export function matches(point, color, count, lit) {
  const n = color.length / 3;
  const cells = new Map();
  for (let i = 0; i < n; i += 1) {
    const key = [point[i * 3] / 3, point[i * 3 + 1] / 3, point[i * 3 + 2] / 1.5].map(Math.floor).join();
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key).push(i);
  }
  const light = new Float32Array(n);
  const groups = [];
  let all = 0;
  for (const list of cells.values()) {
    if (list.length < 8) continue;
    const own = list.map((i) => Math.log(Math.max(0.004, gray(color[i * 3], color[i * 3 + 1], color[i * 3 + 2]))));
    const mean = own.reduce((a, b) => a + b, 0) / own.length;
    own.forEach((v, k) => {
      light[list[k]] = Math.max(-2, Math.min(2, v - mean));
      all += light[list[k]] ** 2;
    });
    groups.push(list);
  }
  return Float32Array.from({ length: count }, (_, s) => {
    let [both, spread] = [0, 0];
    for (const list of groups) {
      let sunny = 0;
      for (const i of list) if (lit(i, s)) {
        sunny += 1;
        both += light[i];
      }
      spread += (sunny * (list.length - sunny)) / list.length;
    }
    return spread > 0 ? both / Math.sqrt(spread * all) : 0;
  });
}

/**
 * Cuánto más luz da el sol de frente que todo el cielo, por color, en una rejilla: {data: [r, g, b, 0] por celda, size, origin, cell,
 * usual}. Sale de parejas de puntos a menos de 60 cm en la misma superficie, uno con sol y otro sin él. `sunny`: 1 con sol, 0 en sombra,
 * otra cosa en la orilla; `sky`: de `openness`.
 */
export function daylight({ point, normal }, color, sunny, sky, sun, cell = 1) {
  const n = sunny.length;
  const near = 0.3;
  const key = (x, y, z) => ((Math.floor(x) + 4096) * 8192 + Math.floor(y) + 4096) * 1024 + Math.floor(z) + 512;
  const place = new Map();
  for (let i = 0; i < n; i += 1) {
    if (sunny[i] !== 1) continue;
    const k = key(point[i * 3] / near, point[i * 3 + 1] / near, point[i * 3 + 2] / near);
    if (!place.has(k)) place.set(k, []);
    place.get(k).push(i);
  }
  const pairs = [];
  for (let i = 0; i < n; i += 1) {
    if (sunny[i] !== 0) continue;
    const [x, y, z] = [point[i * 3], point[i * 3 + 1], point[i * 3 + 2]];
    const [a, b, c] = [normal[i * 3], normal[i * 3 + 1], normal[i * 3 + 2]];
    const front = a * sun[0] + b * sun[1] + c * sun[2];
    if (front < 0.2) continue;
    const sum = [0, 0, 0];
    let many = 0;
    for (let w = -1; w <= 1; w += 1) for (let v = -2; v <= 2; v += 1) for (let u = -2; u <= 2; u += 1) {
      for (const o of place.get(key(x / near + u, y / near + v, z / near + w)) ?? []) {
        const d = [point[o * 3] - x, point[o * 3 + 1] - y, point[o * 3 + 2] - z];
        if (Math.hypot(...d) > 0.6 || Math.abs(d[0] * a + d[1] * b + d[2] * c) > 0.04) continue;
        if (normal[o * 3] * a + normal[o * 3 + 1] * b + normal[o * 3 + 2] * c < 0.97) continue;
        for (let k = 0; k < 3; k += 1) sum[k] += Math.log(Math.max(0.004, color[o * 3 + k]));
        many += 1;
      }
    }
    if (many < 2) continue;
    const ratio = sum.map((v, k) => (Math.exp(v / many - Math.log(Math.max(0.004, color[i * 3 + k]))) - 1) * sky[i] / front);
    // Más oscuro al sol que a la sombra: son dos cosas distintas.
    const most = gray(...ratio);
    if (!(most > 0.1 && most < 25)) continue;
    // El tono de la luz sale de lo que no es casi negro en ningún color.
    pairs.push([x, y, z, most, Math.min(color[i * 3], color[i * 3 + 1], color[i * 3 + 2]) > 0.006 ? ratio.map((v) => Math.max(0.1, v / most)) : null]);
  }
  if (pairs.length < 50) return null;
  const half = (list) => list.sort((p, q) => p - q)[list.length >> 1];
  const fair = pairs.filter((p) => p[4]);
  const tone = fair.length > 30 ? [0, 1, 2].map((k) => half(fair.map((p) => p[4][k]))) : [1, 1, 1];
  const usual = half(pairs.map((p) => p[3]));
  const lo = [0, 1, 2].map((k) => point.reduce((m, v, i) => (i % 3 === k && v < m ? v : m), Infinity));
  const hi = [0, 1, 2].map((k) => point.reduce((m, v, i) => (i % 3 === k && v > m ? v : m), -Infinity));
  const size = lo.map((v, k) => Math.max(1, Math.ceil((hi[k] - v) / cell) + 1));
  const total = size[0] * size[1] * size[2];
  const groups = new Map();
  for (const p of pairs) {
    const [x, y, z] = [0, 1, 2].map((k) => Math.min(size[k] - 1, Math.floor((p[k] - lo[k]) / cell)));
    const c = x + size[0] * (y + size[1] * z);
    if (!groups.has(c)) groups.set(c, []);
    groups.get(c).push(p);
  }
  // Lo medido en cada celda se riega a las vecinas; donde no llega, lo de en medio de todo.
  const spread = (of, usually) => {
    let [value, weight] = [new Float32Array(total), new Float32Array(total)];
    for (const [c, list] of groups) {
      const own = list.map(of).filter((v) => v > 0);
      if (!own.length) continue;
      weight[c] = Math.min(1, own.length / 12);
      value[c] = weight[c] * Math.log(half(own));
    }
    const [first, firstWeight] = [value, weight];
    for (let r = 0; r < 12; r += 1) {
      for (const step of [1, size[0], size[0] * size[1]]) {
        const [next, nextWeight] = [new Float32Array(total), new Float32Array(total)];
        const wide = step === 1 ? size[0] : step === size[0] ? size[1] : size[2];
        for (let c = 0; c < total; c += 1) {
          const at = Math.floor(c / step) % wide;
          for (const [o, w] of [[c, 0.5], [at > 0 ? c - step : -1, 0.25], [at < wide - 1 ? c + step : -1, 0.25]]) {
            if (o < 0) continue;
            nextWeight[c] += w * weight[o];
            next[c] += w * value[o];
          }
        }
        [value, weight] = [next, nextWeight];
      }
      for (let c = 0; c < total; c += 1) if (firstWeight[c]) {
        weight[c] += firstWeight[c];
        value[c] += first[c];
      }
    }
    return value.map((v, c) => Math.exp((v + 1e-3 * Math.log(usually)) / (weight[c] + 1e-3)));
  };
  const most = spread((p) => p[3], usual);
  const data = new Float32Array(total * 4);
  tone.forEach((v, k) => spread((p) => p[4]?.[k] ?? 0, v).forEach((t, c) => (data[c * 4 + k] = t * most[c])));
  return { data, size, origin: lo, cell, usual, tone, pairs: pairs.length };
}

/** Un número por triángulo, el mismo en todo lo que está junto en la textura. */
export function charts(index, vertices) {
  const root = Uint32Array.from({ length: vertices }, (_, v) => v);
  const find = (v) => {
    while (root[v] !== v) v = root[v] = root[root[v]];
    return v;
  };
  for (let e = 0; e < index.length; e += 3) {
    const a = find(index[e]);
    root[find(index[e + 1])] = a;
    root[find(index[e + 2])] = find(a);
  }
  return Uint32Array.from({ length: index.length / 3 }, (_, t) => 1 + (Math.imul(find(index[t * 3]), 2654435761) >>> 0) % 255);
}
