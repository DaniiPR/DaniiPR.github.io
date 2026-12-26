// Rayos contra el modelo: desde cada punto del techo hacia cada posición del sol, qué objetos se atraviesan. Lo hace la tarjeta
// gráfica con WebGPU (bvh-gpu.js); este archivo arma el árbol de cajas y tiene la misma cuenta para el procesador.

const LEAF = 4;

/**
 * Árbol de cajas de los triángulos. Cada caja son 8 números: mínimo, a, máximo, b. Con b > 0 es una hoja con b triángulos desde
 * a; si no, sus hijas son la que sigue y la número a. `keep(t)` deja fuera los que no hacen falta.
 */
export function buildBvh(position, index, label, keep = () => true) {
  const ids = [];
  for (let t = 0; t < index.length / 3; t += 1) if (keep(t)) ids.push(t);
  const order = Uint32Array.from(ids);
  const n = order.length;
  const boxes = new Float32Array(n * 6);
  const slot = new Uint32Array(n);
  for (let i = 0; i < n; i += 1) {
    slot[i] = i;
    const t = order[i] * 3;
    for (let c = 0; c < 3; c += 1) {
      const [a, b, d] = [position[index[t] * 3 + c], position[index[t + 1] * 3 + c], position[index[t + 2] * 3 + c]];
      boxes[i * 6 + c] = Math.min(a, b, d);
      boxes[i * 6 + 3 + c] = Math.max(a, b, d);
    }
  }
  const nodes = new Float32Array(Math.max(1, 2 * n) * 8);
  const whole = new Uint32Array(nodes.buffer);
  let used = 0;
  const BINS = 16;
  const make = (from, to) => {
    const me = used;
    used += 1;
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    const cl = [Infinity, Infinity, Infinity];
    const ch = [-Infinity, -Infinity, -Infinity];
    for (let i = from; i < to; i += 1) {
      const b = slot[i] * 6;
      for (let c = 0; c < 3; c += 1) {
        if (boxes[b + c] < lo[c]) lo[c] = boxes[b + c];
        if (boxes[b + 3 + c] > hi[c]) hi[c] = boxes[b + 3 + c];
        const m = boxes[b + c] + boxes[b + 3 + c];
        if (m < cl[c]) cl[c] = m;
        if (m > ch[c]) ch[c] = m;
      }
    }
    nodes.set(lo, me * 8);
    nodes.set(hi, me * 8 + 4);
    const count = to - from;
    let axis = -1;
    let cut = 0;
    if (count > LEAF) {
      let best = Infinity;
      for (let c = 0; c < 3; c += 1) {
        const wide = ch[c] - cl[c];
        if (!(wide > 1e-7)) continue;
        const bins = Array.from({ length: BINS }, () => [0, Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]);
        for (let i = from; i < to; i += 1) {
          const b = slot[i] * 6;
          const q = bins[Math.min(BINS - 1, Math.floor(((boxes[b + c] + boxes[b + 3 + c] - cl[c]) / wide) * BINS))];
          q[0] += 1;
          for (let k = 0; k < 3; k += 1) {
            if (boxes[b + k] < q[1 + k]) q[1 + k] = boxes[b + k];
            if (boxes[b + 3 + k] > q[4 + k]) q[4 + k] = boxes[b + 3 + k];
          }
        }
        const sweep = (list) => {
          const box = [0, Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
          return list.map((q) => {
            box[0] += q[0];
            for (let k = 1; k < 4; k += 1) box[k] = Math.min(box[k], q[k]);
            for (let k = 4; k < 7; k += 1) box[k] = Math.max(box[k], q[k]);
            const [x, y, z] = [box[4] - box[1], box[5] - box[2], box[6] - box[3]];
            return [box[0], box[0] ? box[0] * (x * y + y * z + z * x) : 0];
          });
        };
        const left = sweep(bins);
        const right = sweep(bins.slice().reverse()).reverse();
        for (let k = 0; k < BINS - 1; k += 1) {
          if (!left[k][0] || !right[k + 1][0]) continue;
          const cost = left[k][1] + right[k + 1][1];
          if (cost < best) [best, axis, cut] = [cost, c, cl[c] + (wide * (k + 1)) / BINS];
        }
      }
    }
    if (count <= LEAF) {
      whole[me * 8 + 3] = from;
      whole[me * 8 + 7] = count;
      return;
    }
    let mid = from;
    if (axis >= 0) {
      for (let i = from; i < to; i += 1) {
        const s = slot[i];
        if (boxes[s * 6 + axis] + boxes[s * 6 + 3 + axis] < cut) {
          slot[i] = slot[mid];
          slot[mid] = s;
          mid += 1;
        }
      }
    }
    if (mid === from || mid === to) mid = (from + to) >> 1;
    make(from, mid);
    whole[me * 8 + 3] = used;
    whole[me * 8 + 7] = 0;
    make(mid, to);
  };
  if (n) make(0, n);
  // Los triángulos en el orden de las hojas: una esquina, los dos lados y el número del objeto. 12 números cada uno.
  const triangles = new Float32Array(Math.max(1, n) * 12);
  const marks = new Uint32Array(triangles.buffer);
  for (let i = 0; i < n; i += 1) {
    const t = order[slot[i]];
    const [a, b, c] = [index[t * 3] * 3, index[t * 3 + 1] * 3, index[t * 3 + 2] * 3];
    for (let k = 0; k < 3; k += 1) {
      triangles[i * 12 + k] = position[a + k];
      triangles[i * 12 + 4 + k] = position[b + k] - position[a + k];
      triangles[i * 12 + 8 + k] = position[c + k] - position[a + k];
    }
    marks[i * 12 + 3] = label[t];
  }
  return { nodes: nodes.slice(0, Math.max(1, used) * 8), triangles, count: n };
}

/** Los objetos que cruza un rayo, un bit por cada uno. */
export function crossed({ nodes, triangles, count }, px, py, pz, dx, dy, dz, stack = new Int32Array(64)) {
  if (!count) return 0;
  const whole = new Uint32Array(nodes.buffer, nodes.byteOffset, nodes.length);
  const marks = new Uint32Array(triangles.buffer, triangles.byteOffset, triangles.length);
  const [ix, iy, iz] = [1 / (dx || 1e-12), 1 / (dy || 1e-12), 1 / (dz || 1e-12)];
  let mask = 0;
  let top = 1;
  stack[0] = 0;
  while (top) {
    top -= 1;
    const me = stack[top];
    const o = me * 8;
    const x0 = (nodes[o] - px) * ix;
    const x1 = (nodes[o + 4] - px) * ix;
    const y0 = (nodes[o + 1] - py) * iy;
    const y1 = (nodes[o + 5] - py) * iy;
    const z0 = (nodes[o + 2] - pz) * iz;
    const z1 = (nodes[o + 6] - pz) * iz;
    const near = Math.max(Math.min(x0, x1), Math.min(y0, y1), Math.min(z0, z1), 0);
    const far = Math.min(Math.max(x0, x1), Math.max(y0, y1), Math.max(z0, z1));
    if (near > far) continue;
    const many = whole[o + 7];
    if (!many) {
      stack[top] = whole[o + 3];
      stack[top + 1] = me + 1;
      top += 2;
      continue;
    }
    const first = whole[o + 3];
    for (let i = first; i < first + many; i += 1) {
      const t = i * 12;
      const bit = 1 << marks[t + 3];
      if (mask & bit) continue;
      const [ax, ay, az] = [triangles[t + 4], triangles[t + 5], triangles[t + 6]];
      const [bx, by, bz] = [triangles[t + 8], triangles[t + 9], triangles[t + 10]];
      const hx = dy * bz - dz * by;
      const hy = dz * bx - dx * bz;
      const hz = dx * by - dy * bx;
      const det = ax * hx + ay * hy + az * hz;
      if (Math.abs(det) < 1e-12) continue;
      const sx = px - triangles[t];
      const sy = py - triangles[t + 1];
      const sz = pz - triangles[t + 2];
      const u = (sx * hx + sy * hy + sz * hz) / det;
      if (u < 0 || u > 1) continue;
      const qx = sy * az - sz * ay;
      const qy = sz * ax - sx * az;
      const qz = sx * ay - sy * ax;
      const v = (dx * qx + dy * qy + dz * qz) / det;
      if (v < 0 || u + v > 1) continue;
      if ((bx * qx + by * qy + bz * qz) / det > 1e-4) mask |= bit;
    }
  }
  return mask >>> 0;
}

export function traceCpu(bvh, points, suns, progress = () => {}) {
  const n = points.length / 3;
  const out = new Uint32Array(n * suns.length);
  const stack = new Int32Array(256);
  for (let p = 0; p < n; p += 1) {
    for (let s = 0; s < suns.length; s += 1) out[p * suns.length + s] = crossed(bvh, points[p * 3], points[p * 3 + 1], points[p * 3 + 2], suns[s].x, suns[s].y, suns[s].z, stack);
    if (p % 50 === 0) progress(p / n);
  }
  return out;
}
