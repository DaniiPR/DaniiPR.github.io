// Arregla la malla antes de pegarle las fotos: le quita los pedacitos que quedaron en el aire y alisa la aspereza de lo medido
// sin redondear las orillas del techo.

/**
 * Los triángulos que quedan sin los pedacitos sueltos: los que no llegan a `least` m² (ni a `long` m de punta a punta, para no
 * perder un poste), y las burbujas de aire que quedaron dentro de lo sólido. `near`: vecinos de cada lado (de `neighbours`).
 */
export function withoutCrumbs(position, index, near, least = 0.4, long = 2.5) {
  const n = index.length / 3;
  const done = new Uint8Array(n);
  const keep = [];
  const list = [];
  for (let s = 0; s < n; s += 1) {
    if (done[s]) continue;
    list.length = 0;
    list.push(s);
    done[s] = 1;
    let area = 0;
    let volume = 0;
    const o0 = index[s * 3] * 3;
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    for (let k = 0; k < list.length; k += 1) {
      const t = list[k];
      const [a, b, c] = [index[t * 3] * 3, index[t * 3 + 1] * 3, index[t * 3 + 2] * 3];
      const [ux, uy, uz] = [position[b] - position[a], position[b + 1] - position[a + 1], position[b + 2] - position[a + 2]];
      const [vx, vy, vz] = [position[c] - position[a], position[c + 1] - position[a + 1], position[c + 2] - position[a + 2]];
      const [x, y, z] = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
      area += Math.hypot(x, y, z) / 2;
      volume += x * (position[a] - position[o0]) + y * (position[a + 1] - position[o0 + 1]) + z * (position[a + 2] - position[o0 + 2]);
      for (let d = 0; d < 3; d += 1) {
        lo[d] = Math.min(lo[d], position[a + d]);
        hi[d] = Math.max(hi[d], position[a + d]);
      }
      for (let e = t * 3; e < t * 3 + 3; e += 1) {
        const o = near[e];
        if (o >= 0 && !done[o]) {
          done[o] = 1;
          list.push(o);
        }
      }
    }
    // En una burbuja, el lado de afuera de los triángulos mira hacia adentro.
    if (volume < 0 && list.length < n / 4) continue;
    if (area >= least && (area >= 4 * least || hi[2] - lo[2] >= long || Math.hypot(hi[0] - lo[0], hi[1] - lo[1]) < 4 * area)) for (const t of list) keep.push(t);
  }
  const out = new Uint32Array(keep.length * 3);
  keep.forEach((t, i) => out.set(index.subarray(t * 3, t * 3 + 3), i * 3));
  return out;
}

/**
 * Alisa la malla en dos pasos: primero las direcciones de los triángulos, cada una con las vecinas que apuntan casi igual (así la
 * pared y el techo no se mezclan), y después mueve los vértices para que cuadren con ellas. Ninguno se aleja más de `most` m de
 * donde se midió. Cambia `position`.
 */
export function smoothMesh(position, index, near, { passes = [[10, 0.33], [14, 0.25], [14, 0.2]], moves = 12, most = 0.04 } = {}) {
  const n = index.length / 3;
  const count = position.length / 3;
  let normal = new Float32Array(n * 3);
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
  normal = guide;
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
      if (!bad[v]) continue;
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
      if (far > most * most) {
        const s = most / Math.sqrt(far);
        for (let k = v * 3; k < v * 3 + 3; k += 1) position[k] = start[k] + (position[k] - start[k]) * s;
      }
    }
  }
  for (let r = 0; r < 4; r += 1) unfold();
  return position;
}
