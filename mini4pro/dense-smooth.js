// Arregla la malla antes de pegarle las fotos: le quita los pedacitos que quedaron en el aire y alisa la aspereza de lo medido
// sin redondear las orillas del techo.
import { straight } from "./dense-thin.js?v=20261229b";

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
  const parts = new Map();
  for (let t = 0; t < n; t += 1) {
    const [a, b, c] = [index[t * 3] * 3, index[t * 3 + 1] * 3, index[t * 3 + 2] * 3];
    const id = find(index[t * 3]);
    let part = parts.get(id);
    if (!part) parts.set(id, (part = { o: a, n: 0, kept: 0, area: 0, volume: 0, lo: [Infinity, Infinity, Infinity], hi: [-Infinity, -Infinity, -Infinity] }));
    const [ux, uy, uz] = [position[b] - position[a], position[b + 1] - position[a + 1], position[b + 2] - position[a + 2]];
    const [vx, vy, vz] = [position[c] - position[a], position[c + 1] - position[a + 1], position[c + 2] - position[a + 2]];
    const [x, y, z] = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    part.n += 1;
    part.area += Math.hypot(x, y, z) / 2;
    part.volume += x * (position[a] - position[part.o]) + y * (position[a + 1] - position[part.o + 1]) + z * (position[a + 2] - position[part.o + 2]);
    if (keep(...[0, 1, 2].map((d) => (position[a + d] + position[b + d] + position[c + d]) / 3))) part.kept += 1;
    for (let d = 0; d < 3; d += 1) {
      part.lo[d] = Math.min(part.lo[d], position[a + d]);
      part.hi[d] = Math.max(part.hi[d], position[a + d]);
    }
  }
  const stays = ({ n: many, kept, area, volume, lo, hi }) => {
    // En una burbuja, el lado de afuera de los triángulos mira hacia adentro.
    if (volume < 0 && many < n / 4) return false;
    if (kept > 0.3 * many) return true;
    return area >= least && (area >= 4 * least || hi[2] - lo[2] >= long || Math.hypot(hi[0] - lo[0], hi[1] - lo[1]) < 4 * area);
  };
  // Un tramo de tubo o de cable pesa poco, pero es largo y derecho.
  const lines = new Map();
  for (const [id, part] of parts) {
    part.stays = stays(part);
    if (!part.stays && part.volume > 0 && Math.hypot(...part.hi.map((v, d) => v - part.lo[d])) > 0.8) lines.set(id, []);
  }
  if (lines.size) for (let t = 0; t < index.length; t += 3) lines.get(find(index[t]))?.push([0, 1, 2].map((d) => position[index[t] * 3 + d]));
  for (const [id, points] of lines) parts.get(id).stays = straight(points, 1);
  const out = [];
  for (let t = 0; t < index.length; t += 3) if (parts.get(find(index[t])).stays) out.push(index[t], index[t + 1], index[t + 2]);
  return Uint32Array.from(out);
}

/** Vueltas para alisar las direcciones: [cuántas, cuánto pueden diferir dos vecinas para mezclarse]. */
export const PASSES = [[10, 0.33], [14, 0.25], [14, 0.2]];

/** Hacia dónde mira cada triángulo y cuánto pesa: {normal (tres por triángulo), area}. */
export function facing(position, index) {
  const n = index.length / 3;
  const normal = new Float32Array(n * 3);
  const area = new Float32Array(n);
  for (let t = 0; t < n; t += 1) {
    const [a, b, c] = [index[t * 3] * 3, index[t * 3 + 1] * 3, index[t * 3 + 2] * 3];
    const [ux, uy, uz] = [position[b] - position[a], position[b + 1] - position[a + 1], position[b + 2] - position[a + 2]];
    const [vx, vy, vz] = [position[c] - position[a], position[c + 1] - position[a + 1], position[c + 2] - position[a + 2]];
    const [x, y, z] = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    const long = Math.hypot(x, y, z) || 1e-12;
    area[t] = Math.min(long / 2, 0.02);
    normal[t * 3] = x / long;
    normal[t * 3 + 1] = y / long;
    normal[t * 3 + 2] = z / long;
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
    for (let t = 0; t < n; t += 1) {
      const [a, b, c] = [index[t * 3] * 3, index[t * 3 + 1] * 3, index[t * 3 + 2] * 3];
      const [ux, uy, uz] = [position[b] - position[a], position[b + 1] - position[a + 1], position[b + 2] - position[a + 2]];
      const [vx, vy, vz] = [position[c] - position[a], position[c + 1] - position[a + 1], position[c + 2] - position[a + 2]];
      const [x, y, z] = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
      if (x * normal[t * 3] + y * normal[t * 3 + 1] + z * normal[t * 3 + 2] > 0.3 * Math.hypot(x, y, z)) continue;
      bad[a / 3] = bad[b / 3] = bad[c / 3] = 1;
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
    for (let t = 0; t < n; t += 1) {
      const [a, b, c] = [index[t * 3] * 3, index[t * 3 + 1] * 3, index[t * 3 + 2] * 3];
      const [x, y, z] = [normal[t * 3], normal[t * 3 + 1], normal[t * 3 + 2]];
      const [mx, my, mz] = [(position[a] + position[b] + position[c]) / 3, (position[a + 1] + position[b + 1] + position[c + 1]) / 3, (position[a + 2] + position[b + 2] + position[c + 2]) / 3];
      for (const v of [a, b, c]) {
        const d = x * (mx - position[v]) + y * (my - position[v + 1]) + z * (mz - position[v + 2]);
        push[v] += x * d;
        push[v + 1] += y * d;
        push[v + 2] += z * d;
      }
    }
    for (let v = 0; v < count; v += 1) {
      if (!times[v]) continue;
      let far = 0;
      for (let k = v * 3; k < v * 3 + 3; k += 1) {
        position[k] += push[k] / times[v];
        far += (position[k] - start[k]) ** 2;
      }
      const top = limit ? limit[v] : most;
      if (far > top * top) {
        const s = top / Math.sqrt(far);
        for (let k = v * 3; k < v * 3 + 3; k += 1) position[k] = start[k] + (position[k] - start[k]) * s;
      }
    }
  }
  for (let r = 0; r < 4; r += 1) unfold();
  return position;
}
