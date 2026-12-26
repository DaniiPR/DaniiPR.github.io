// Qué foto le toca a cada triángulo de la malla y dónde va cada pedazo en el atlas.

/** El vecino de cada lado de cada triángulo (-1 si no hay): lado k, de la esquina k a la k + 1. */
export function neighbours(index) {
  const out = new Int32Array(index.length).fill(-1);
  const open = new Map();
  for (let e = 0; e < index.length; e += 1) {
    const [a, b] = [index[e], index[e % 3 === 2 ? e - 2 : e + 1]];
    const key = a < b ? a * 4294967296 + b : b * 4294967296 + a;
    const other = open.get(key);
    if (other === undefined) open.set(key, e);
    else {
      out[e] = Math.floor(other / 3);
      out[other] = Math.floor(e / 3);
      open.delete(key);
    }
  }
  return out;
}

/** La dirección de cada triángulo sin los bultitos (promedio de sus vecinos), para escoger la foto. xyz_, de a 4. */
export function smoothNormals(position, index, near, rounds = 3) {
  const n = index.length / 3;
  let now = new Float32Array(n * 4);
  for (let t = 0; t < n; t += 1) {
    const [a, b, c] = [index[t * 3] * 3, index[t * 3 + 1] * 3, index[t * 3 + 2] * 3];
    const u = [0, 1, 2].map((k) => position[b + k] - position[a + k]);
    const v = [0, 1, 2].map((k) => position[c + k] - position[a + k]);
    now[t * 4] = u[1] * v[2] - u[2] * v[1];
    now[t * 4 + 1] = u[2] * v[0] - u[0] * v[2];
    now[t * 4 + 2] = u[0] * v[1] - u[1] * v[0];
  }
  for (let r = 0; r < rounds; r += 1) {
    const next = Float32Array.from(now);
    for (let e = 0; e < near.length; e += 1) {
      if (near[e] < 0) continue;
      const t = Math.floor(e / 3) * 4;
      for (let k = 0; k < 3; k += 1) next[t + k] += now[near[e] * 4 + k];
    }
    now = next;
  }
  for (let t = 0; t < n; t += 1) {
    const long = Math.hypot(now[t * 4], now[t * 4 + 1], now[t * 4 + 2]) || 1;
    for (let k = 0; k < 3; k += 1) now[t * 4 + k] /= long;
  }
  return now;
}

/** La foto de cada triángulo (-1 si ninguna lo ve): casi la mejor, pero la misma que sus vecinos para que haya pocas costuras. */
export function choose(rated, near, best, rounds = 12, love = 0.3) {
  const n = near.length / 3;
  const label = new Int32Array(n);
  for (let t = 0; t < n; t += 1) label[t] = (rated[t * best * 2] & 65535) - 1;
  for (let r = 0; r < rounds; r += 1) {
    let moved = 0;
    for (let t = 0; t < n; t += 1) {
      const top = rated[t * best * 2] >>> 16;
      if (!top) continue;
      let pick = label[t];
      let most = -Infinity;
      for (let k = 0; k < best; k += 1) {
        const word = rated[(t * best + k) * 2];
        if (!word) break;
        const photo = (word & 65535) - 1;
        let value = (word >>> 16) / top;
        for (let e = t * 3; e < t * 3 + 3; e += 1) if (near[e] >= 0 && label[near[e]] === photo) value += love;
        if (value > most) {
          most = value;
          pick = photo;
        }
      }
      if (pick !== label[t]) {
        label[t] = pick;
        moved += 1;
      }
    }
    if (moved < n * 0.001) break;
  }
  return label;
}

/** Cuánto aclarar u oscurecer cada foto para que lo que ven dos a la vez salga igual. */
export function gainsOf(rated, best, photos) {
  const sums = new Map();
  for (let t = 0; t < rated.length / best / 2; t += 1) {
    for (let k = 1; k < best; k += 1) {
      const [p, q] = [t * best * 2, (t * best + k) * 2];
      if (!rated[q]) break;
      const [a, b] = [rated[p + 1] / 65535, rated[q + 1] / 65535];
      // Lo quemado y lo negro no dicen nada.
      if (a < 0.06 || b < 0.06 || a > 0.94 || b > 0.94) continue;
      const [i, j] = [(rated[p] & 65535) - 1, (rated[q] & 65535) - 1];
      const key = i < j ? i * photos + j : j * photos + i;
      const s = sums.get(key) || [0, 0];
      s[0] += Math.max(-0.5, Math.min(0.5, i < j ? Math.log(b / a) : Math.log(a / b)));
      s[1] += 1;
      sums.set(key, s);
    }
  }
  const links = Array.from({ length: photos }, () => []);
  for (const [key, [sum, count]] of sums) {
    if (count < 30) continue;
    const [i, j] = [Math.floor(key / photos), key % photos];
    const w = Math.min(count, 3000);
    links[i].push([j, sum / count, w]);
    links[j].push([i, -sum / count, w]);
  }
  const g = new Float64Array(photos);
  for (let r = 0; r < 200; r += 1) {
    for (let i = 0; i < photos; i += 1) {
      let [sum, all] = [0, 200];
      for (const [j, d, w] of links[i]) {
        sum += w * (g[j] + d);
        all += w;
      }
      g[i] = sum / all;
    }
  }
  return Float32Array.from(g, (v) => Math.exp(Math.max(-0.4, Math.min(0.4, v))));
}

/** Pone rectángulos [ancho, alto] en filas dentro de un cuadrado. Da las esquinas, o null si no caben. */
export function shelves(sizes, side) {
  const order = sizes.map((_, i) => i).sort((a, b) => sizes[b][1] - sizes[a][1]);
  const out = new Array(sizes.length);
  let [x, y, tall] = [0, 0, 0];
  for (const i of order) {
    const [w, h] = sizes[i];
    if (x + w > side) [x, y, tall] = [0, y + tall, 0];
    if (w > side || y + h > side) return null;
    out[i] = [x, y];
    x += w;
    tall = Math.max(tall, h);
  }
  return out;
}

/**
 * Reparte la malla en pedazos de una sola foto y los acomoda en el atlas. `project(foto, vértice)` da [u, v] en la foto derecha.
 * Devuelve la malla con sus coordenadas de textura {vertex: vértice original, uv, index} y qué copiar de cada foto.
 */
export function layout({ index, near, label, project }, side, most = 2) {
  const n = label.length;
  const chart = new Int32Array(n).fill(-1);
  const boxes = [];
  const stack = [];
  const at = new Float32Array(index.length * 2);
  for (let s = 0; s < n; s += 1) {
    if (chart[s] >= 0 || label[s] < 0) continue;
    const box = { photo: label[s], x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    chart[s] = boxes.length;
    stack.push(s);
    while (stack.length) {
      const t = stack.pop();
      for (let e = t * 3; e < t * 3 + 3; e += 1) {
        const [u, v] = project(box.photo, index[e]);
        at[e * 2] = u;
        at[e * 2 + 1] = v;
        box.x0 = Math.min(box.x0, u);
        box.x1 = Math.max(box.x1, u);
        box.y0 = Math.min(box.y0, v);
        box.y1 = Math.max(box.y1, v);
        const o = near[e];
        if (o >= 0 && chart[o] < 0 && label[o] === box.photo) {
          chart[o] = boxes.length;
          stack.push(o);
        }
      }
    }
    boxes.push(box);
  }
  const PAD = 2;
  let scale = most;
  let spots = null;
  let sizes = null;
  while (!spots) {
    sizes = boxes.map((b) => [Math.ceil((b.x1 - b.x0) * scale) + 2 * PAD, Math.ceil((b.y1 - b.y0) * scale) + 2 * PAD]);
    spots = shelves(sizes, side);
    if (!spots) scale *= 0.95;
    if (scale < 0.02) throw new Error("La textura no cabe.");
  }
  const rects = new Map();
  boxes.forEach((b, i) => {
    if (!rects.has(b.photo)) rects.set(b.photo, []);
    rects.get(b.photo).push(spots[i][0], spots[i][1], ...sizes[i], b.x0 - PAD / scale, b.y0 - PAD / scale, sizes[i][0] / scale, sizes[i][1] / scale);
  });
  const uv = [];
  const vertex = [];
  const out = new Uint32Array(index.length);
  let made = new Map();
  const put = (v, a, b, key) => {
    let i = made.get(key);
    if (i === undefined) {
      i = vertex.length;
      vertex.push(v);
      uv.push(a, b);
      made.set(key, i);
    }
    return i;
  };
  const total = Math.max(1, boxes.length);
  for (let e = 0; e < index.length; e += 1) {
    const c = chart[Math.floor(e / 3)];
    if (c < 0) continue;
    const b = boxes[c];
    out[e] = put(index[e], (spots[c][0] + PAD + (at[e * 2] - b.x0) * scale) / side, (spots[c][1] + PAD + (at[e * 2 + 1] - b.y0) * scale) / side, index[e] * total + c);
  }
  // Lo que ninguna foto vio lleva el color de lo que tiene pegado.
  made = new Map();
  let edge = [];
  const from = new Int32Array(n).fill(-1);
  for (let t = 0; t < n; t += 1) if (chart[t] >= 0) edge.push(t);
  while (edge.length) {
    const next = [];
    for (const t of edge) {
      for (let e = t * 3; e < t * 3 + 3; e += 1) {
        const o = near[e];
        if (o < 0 || chart[o] >= 0 || from[o] >= 0) continue;
        from[o] = chart[t] >= 0 ? out[e] : from[t];
        next.push(o);
      }
    }
    edge = next;
  }
  for (let t = 0; t < n; t += 1) {
    if (chart[t] >= 0) continue;
    const s = Math.max(0, from[t]);
    for (let e = t * 3; e < t * 3 + 3; e += 1) out[e] = put(index[e], uv[s * 2] || 0, uv[s * 2 + 1] || 0, index[e] * 4194304 + s);
  }
  return { vertex: Uint32Array.from(vertex), uv: Float32Array.from(uv), index: out, rects, scale, charts: boxes.length };
}
