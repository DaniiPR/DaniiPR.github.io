// Arregla la malla antes de pegarle las fotos: le quita los pedacitos que quedaron en el aire y alisa la aspereza de lo medido
// sin redondear las orillas del techo.
import { straight } from "./dense-thin.js?v=20261229d";

/**
 * Los triángulos que quedan sin los pedacitos sueltos: los que no llegan a `least` m² (ni a `long` m de punta a punta, para no
 * perder un poste), y las burbujas de aire que quedaron dentro de lo sólido. `keep(x, y, z)`: si ese punto es de algo que se escogió
 * aparte (dense-thin.js); lo que tenga buena parte ahí se queda aunque sea chico.
 */
export function withoutCrumbs(position, index, { least = 0.4, long = 2.5, keep = () => false } = {}) {
  const n = index.length / 3;
  // Un pedazo es lo que se toca por las esquinas. Por los lados no sirve: donde uno es de cuatro triángulos, el vecino que toca puede
  // ser el equivocado, y un pedacito del techo saldría como suelto y dejaría un hueco.
  const root = Uint32Array.from({ length: position.length / 3 }, (_, v) => v);
  const find = (v) => {
    while (root[v] !== v) v = root[v] = root[root[v]];
    return v;
  };
  for (let t = 0; t < index.length; t += 3) {
    const a = find(index[t]);
    root[find(index[t + 1])] = a;
    root[find(index[t + 2])] = a;
  }
  // A qué pedazo va cada triángulo, y lo que se sabe de cada pedazo.
  const which = new Int32Array(position.length / 3).fill(-1);
  const part = new Uint32Array(n);
  const from = [];
  for (let t = 0; t < n; t += 1) {
    const top = find(index[t * 3]);
    if (which[top] < 0) which[top] = from.push(index[t * 3] * 3) - 1;
    part[t] = which[top];
  }
  const lo = new Float64Array(from.length * 3).fill(Infinity);
  const hi = new Float64Array(from.length * 3).fill(-Infinity);
  const [area, volume] = [new Float64Array(from.length), new Float64Array(from.length)];
  const [many, kept] = [new Uint32Array(from.length), new Uint32Array(from.length)];
  for (let t = 0; t < n; t += 1) {
    const id = part[t];
    const a = index[t * 3] * 3;
    const b = index[t * 3 + 1] * 3;
    const c = index[t * 3 + 2] * 3;
    const [ax, ay, az] = [position[a], position[a + 1], position[a + 2]];
    const [bx, by, bz] = [position[b], position[b + 1], position[b + 2]];
    const [cx, cy, cz] = [position[c], position[c + 1], position[c + 2]];
    const x = (by - ay) * (cz - az) - (bz - az) * (cy - ay);
    const y = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
    const z = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    const o = from[id];
    many[id] += 1;
    area[id] += Math.sqrt(x * x + y * y + z * z) / 2;
    volume[id] += x * (ax - position[o]) + y * (ay - position[o + 1]) + z * (az - position[o + 2]);
    if (keep((ax + bx + cx) / 3, (ay + by + cy) / 3, (az + bz + cz) / 3)) kept[id] += 1;
    const i = id * 3;
    if (ax < lo[i]) lo[i] = ax;
    if (ay < lo[i + 1]) lo[i + 1] = ay;
    if (az < lo[i + 2]) lo[i + 2] = az;
    if (ax > hi[i]) hi[i] = ax;
    if (ay > hi[i + 1]) hi[i + 1] = ay;
    if (az > hi[i + 2]) hi[i + 2] = az;
  }
  const stays = (id) => {
    // En una burbuja, el lado de afuera de los triángulos mira hacia adentro.
    if (volume[id] < 0 && many[id] < n / 4) return false;
    if (kept[id] > 0.3 * many[id]) return true;
    const [wide, deep, tall] = [0, 1, 2].map((d) => hi[id * 3 + d] - lo[id * 3 + d]);
    return area[id] >= least && (area[id] >= 4 * least || tall >= long || Math.hypot(wide, deep) < 4 * area[id]);
  };
  // Un tramo de tubo o de cable pesa poco, pero es largo y derecho.
  const lines = new Map();
  const good = Uint8Array.from(from, (_, id) => {
    if (stays(id)) return 1;
    if (volume[id] > 0 && Math.hypot(...[0, 1, 2].map((d) => hi[id * 3 + d] - lo[id * 3 + d])) > 0.8) lines.set(id, []);
    return 0;
  });
  if (lines.size) for (let t = 0; t < n; t += 1) lines.get(part[t])?.push([0, 1, 2].map((d) => position[index[t * 3] * 3 + d]));
  for (const [id, points] of lines) good[id] = straight(points, 1) ? 1 : 0;
  const out = new Uint32Array(index.length);
  let used = 0;
  for (let t = 0; t < n; t += 1) {
    if (!good[part[t]]) continue;
    out[used] = index[t * 3];
    out[used + 1] = index[t * 3 + 1];
    out[used + 2] = index[t * 3 + 2];
    used += 3;
  }
  return out.slice(0, used);
}

/** Vueltas para alisar las direcciones: [cuántas, cuánto pueden diferir dos vecinas para mezclarse]. */
export const PASSES = [[10, 0.33], [14, 0.25], [14, 0.2]];

/** Hacia dónde mira cada triángulo y cuánto pesa: {normal (tres por triángulo), area}. */
export function facing(position, index) {
  const n = index.length / 3;
  const normal = new Float32Array(n * 3);
  const area = new Float32Array(n);
  for (let t = 0, e = 0; t < n; t += 1, e += 3) {
    const a = index[e] * 3;
    const b = index[e + 1] * 3;
    const c = index[e + 2] * 3;
    const ux = position[b] - position[a];
    const uy = position[b + 1] - position[a + 1];
    const uz = position[b + 2] - position[a + 2];
    const vx = position[c] - position[a];
    const vy = position[c + 1] - position[a + 1];
    const vz = position[c + 2] - position[a + 2];
    const x = uy * vz - uz * vy;
    const y = uz * vx - ux * vz;
    const z = ux * vy - uy * vx;
    const long = Math.sqrt(x * x + y * y + z * z) || 1e-12;
    area[t] = Math.min(long / 2, 0.02);
    normal[e] = x / long;
    normal[e + 1] = y / long;
    normal[e + 2] = z / long;
  }
  return { normal, area };
}

/**
 * Las direcciones ya alisadas: cada una con las vecinas que apuntan casi igual, así la pared y el techo no se mezclan. smooth-gpu.js hace
 * lo mismo en la tarjeta.
 */
export function guided({ normal, area }, near, passes = PASSES) {
  const n = area.length;
  // `guide`: las mismas direcciones ya promediadas, para comparar sin que confunda la aspereza.
  const blend = (from, guide, wide) => {
    const out = new Float32Array(n * 3);
    for (let t = 0; t < n; t += 1) {
      const i = t * 3;
      let [x, y, z] = [from[i] * area[t], from[i + 1] * area[t], from[i + 2] * area[t]];
      for (let e = i; e < i + 3; e += 1) {
        const o = near[e];
        if (o < 0) continue;
        const j = o * 3;
        let w = area[o];
        if (guide) {
          const d = (guide[i] - guide[j]) ** 2 + (guide[i + 1] - guide[j + 1]) ** 2 + (guide[i + 2] - guide[j + 2]) ** 2;
          w *= Math.exp(-d * wide);
        }
        x += from[j] * w;
        y += from[j + 1] * w;
        z += from[j + 2] * w;
      }
      const long = Math.hypot(x, y, z) || 1;
      out[i] = x / long;
      out[i + 1] = y / long;
      out[i + 2] = z / long;
    }
    return out;
  };
  // Cada pasada empieza otra vez con lo medido y se guía por lo que dio la anterior, que ya sabe por dónde van las orillas:
  // [vueltas, cuánto pueden diferir dos vecinas para mezclarse].
  let guide = normal;
  for (let k = 0; k < 3; k += 1) guide = blend(guide, null, 0);
  for (const [turns, sharp] of passes) {
    let now = normal;
    for (let r = 0; r < turns; r += 1) now = blend(now, guide, 1 / (2 * sharp * sharp));
    guide = now;
  }
  return guide;
}

/**
 * Mueve los vértices para que los triángulos cuadren con `normal`, las direcciones de `guided`. Ninguno se aleja más de `most` m de donde
 * se midió; `limit`: lo mismo para cada vértice, donde se quiera menos. Cambia `position`.
 */
export function smoothMesh(position, index, near, { moves = 12, most = 0.04, limit = null, normal = guided(facing(position, index), near) } = {}) {
  const n = index.length / 3;
  const count = position.length / 3;
  /** Los vértices de triángulos que quedaron virados se ponen en medio de sus vecinos. */
  const unfold = () => {
    const bad = new Uint8Array(count);
    let any = 0;
    for (let e = 0; e < index.length; e += 3) {
      const a = index[e] * 3;
      const b = index[e + 1] * 3;
      const c = index[e + 2] * 3;
      const ux = position[b] - position[a];
      const uy = position[b + 1] - position[a + 1];
      const uz = position[b + 2] - position[a + 2];
      const vx = position[c] - position[a];
      const vy = position[c + 1] - position[a + 1];
      const vz = position[c + 2] - position[a + 2];
      const x = uy * vz - uz * vy;
      const y = uz * vx - ux * vz;
      const z = ux * vy - uy * vx;
      if (x * normal[e] + y * normal[e + 1] + z * normal[e + 2] > 0.3 * Math.sqrt(x * x + y * y + z * z)) continue;
      bad[index[e]] = bad[index[e + 1]] = bad[index[e + 2]] = 1;
      any += 1;
    }
    if (!any) return;
    const sum = new Float32Array(count * 3);
    const many = new Uint16Array(count);
    for (let e = 0; e < index.length; e += 1) {
      const v = index[e];
      if (!bad[v] || (limit && limit[v] < most)) continue;
      const o = index[e % 3 === 2 ? e - 2 : e + 1];
      for (let k = 0; k < 3; k += 1) sum[v * 3 + k] += position[o * 3 + k];
      many[v] += 1;
    }
    for (let v = 0; v < count; v += 1) if (many[v]) for (let k = 0; k < 3; k += 1) position[v * 3 + k] = sum[v * 3 + k] / many[v];
  };
  const start = Float32Array.from(position);
  const push = new Float32Array(count * 3);
  const times = new Uint16Array(count);
  for (const v of index) times[v] += 1;
  for (let r = 0; r < moves; r += 1) {
    push.fill(0);
    for (let e = 0; e < index.length; e += 3) {
      const a = index[e] * 3;
      const b = index[e + 1] * 3;
      const c = index[e + 2] * 3;
      const x = normal[e];
      const y = normal[e + 1];
      const z = normal[e + 2];
      const [ax, ay, az] = [position[a], position[a + 1], position[a + 2]];
      const [bx, by, bz] = [position[b], position[b + 1], position[b + 2]];
      const [cx, cy, cz] = [position[c], position[c + 1], position[c + 2]];
      const mx = (ax + bx + cx) / 3;
      const my = (ay + by + cy) / 3;
      const mz = (az + bz + cz) / 3;
      let d = x * (mx - ax) + y * (my - ay) + z * (mz - az);
      push[a] += x * d;
      push[a + 1] += y * d;
      push[a + 2] += z * d;
      d = x * (mx - bx) + y * (my - by) + z * (mz - bz);
      push[b] += x * d;
      push[b + 1] += y * d;
      push[b + 2] += z * d;
      d = x * (mx - cx) + y * (my - cy) + z * (mz - cz);
      push[c] += x * d;
      push[c + 1] += y * d;
      push[c + 2] += z * d;
    }
    for (let v = 0, o = 0; v < count; v += 1, o += 3) {
      if (!times[v]) continue;
      position[o] += push[o] / times[v];
      position[o + 1] += push[o + 1] / times[v];
      position[o + 2] += push[o + 2] / times[v];
      const x = position[o] - start[o];
      const y = position[o + 1] - start[o + 1];
      const z = position[o + 2] - start[o + 2];
      const far = x * x + y * y + z * z;
      const top = limit ? limit[v] : most;
      if (far <= top * top) continue;
      const s = top / Math.sqrt(far);
      position[o] = start[o] + x * s;
      position[o + 1] = start[o + 1] + y * s;
      position[o + 2] = start[o + 2] + z * s;
    }
  }
  for (let r = 0; r < 4; r += 1) unfold();
  return position;
}
