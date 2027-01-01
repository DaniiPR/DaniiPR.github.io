// Qué foto le toca a cada triángulo de la malla y dónde va cada pedazo en el atlas.

/** El vecino de cada lado de cada triángulo (-1 si no hay): lado k, de la esquina k a la k + 1. */
export function neighbours(index) {
  const out = new Int32Array(index.length).fill(-1);
  let count = 0;
  for (let e = 0; e < index.length; e += 1) if (index[e] >= count) count = index[e] + 1;
  // Los lados que esperan pareja, en una fila por cada vértice (el menor de los dos). `far`: el otro.
  const first = new Int32Array(count).fill(-1);
  const after = new Int32Array(index.length);
  const far = new Uint32Array(index.length);
  for (let e = 0; e < index.length; e += 1) {
    let a = index[e];
    let b = index[e % 3 === 2 ? e - 2 : e + 1];
    if (a > b) [a, b] = [b, a];
    let before = -1;
    let other = first[a];
    while (other >= 0 && far[other] !== b) {
      before = other;
      other = after[other];
    }
    if (other < 0) {
      far[e] = b;
      after[e] = first[a];
      first[a] = e;
      continue;
    }
    out[e] = Math.floor(other / 3);
    out[other] = Math.floor(e / 3);
    if (before < 0) first[a] = after[other];
    else after[before] = after[other];
  }
  return out;
}

/**
 * Parte los lados de más de `over` metros que `long(a, b)` diga ([x, y, z] de cada punta) hasta que no quede ninguno, sin abrir
 * rendijas: el de al lado se parte igual. En un techo liso los triángulos son grandes, y cada uno lleva una sola foto: debajo de una
 * palma no hay foto que lo vea entero sin hojas.
 */
export function finer({ position, index }, long, { over = 0, rounds = 5 } = {}) {
  let place = Float64Array.from(position);
  let count = position.length / 3;
  let now = index;
  // Los que salieron de partir otro. A los demás ya se les miraron los tres lados: no cambian más.
  let fresh = null;
  const at = (v) => [place[v * 3], place[v * 3 + 1], place[v * 3 + 2]];
  for (let r = 0; r < rounds; r += 1) {
    const cut = new Map();
    const middle = (from, to) => {
      const [a, b] = [Math.min(from, to), Math.max(from, to)];
      const x = place[a * 3] - place[b * 3];
      const y = place[a * 3 + 1] - place[b * 3 + 1];
      const z = place[a * 3 + 2] - place[b * 3 + 2];
      if (x * x + y * y + z * z < 0.99 * over * over || Math.hypot(x, y, z) <= over) return -1;
      const key = a * 4294967296 + b;
      const known = cut.get(key);
      if (known !== undefined) return known;
      const [p, q] = [at(a), at(b)];
      const v = long(p, q) ? count : -1;
      cut.set(key, v);
      if (v < 0) return v;
      if (count * 3 + 3 > place.length) {
        const more = new Float64Array(place.length * 2);
        more.set(place);
        place = more;
      }
      for (let k = 0; k < 3; k += 1) place[count * 3 + k] = (p[k] + q[k]) / 2;
      count += 1;
      return v;
    };
    const before = count;
    let next = new Uint32Array(Math.ceil(now.length / 3) * 4 + 12);
    let made = new Uint8Array(next.length / 3);
    let n = 0;
    const add = (a, b, c, isNew) => {
      made[n / 3] = isNew;
      next[n] = a;
      next[n + 1] = b;
      next[n + 2] = c;
      n += 3;
    };
    for (let e = 0; e < now.length; e += 3) {
      if (n + 12 > next.length) {
        const [more, also] = [new Uint32Array(next.length * 2), new Uint8Array((next.length * 2) / 3)];
        more.set(next);
        also.set(made);
        [next, made] = [more, also];
      }
      let a = now[e];
      let b = now[e + 1];
      let c = now[e + 2];
      if (fresh && !fresh[e / 3]) {
        add(a, b, c, 0);
        continue;
      }
      let ab = middle(a, b);
      let bc = middle(b, c);
      let ca = middle(c, a);
      const cuts = (ab >= 0) + (bc >= 0) + (ca >= 0);
      if (!cuts) add(a, b, c, 0);
      else if (cuts === 3) {
        add(a, ab, ca, 1);
        add(ab, b, bc, 1);
        add(ca, bc, c, 1);
        add(ab, bc, ca, 1);
      } else {
        // Se gira hasta que el lado partido (o el entero, si son dos) quede entre a y b.
        while (cuts === 1 ? ab < 0 : ab >= 0) [a, b, c, ab, bc, ca] = [b, c, a, bc, ca, ab];
        if (cuts === 1) {
          add(a, ab, c, 1);
          add(ab, b, c, 1);
        } else {
          add(a, b, bc, 1);
          add(a, bc, ca, 1);
          add(ca, bc, c, 1);
        }
      }
    }
    now = next.subarray(0, n);
    fresh = made;
    if (count === before) break;
  }
  return { position: Float32Array.from(place.subarray(0, count * 3)), index: Uint32Array.from(now) };
}

/** La dirección de cada triángulo sin los bultitos (promedio de sus vecinos), para escoger la foto. xyz_, de a 4. */
export function smoothNormals(position, index, near, rounds = 3) {
  const n = index.length / 3;
  let now = new Float32Array(n * 4);
  for (let t = 0, e = 0; t < n * 4; t += 4, e += 3) {
    const a = index[e] * 3;
    const b = index[e + 1] * 3;
    const c = index[e + 2] * 3;
    const ux = position[b] - position[a];
    const uy = position[b + 1] - position[a + 1];
    const uz = position[b + 2] - position[a + 2];
    const vx = position[c] - position[a];
    const vy = position[c + 1] - position[a + 1];
    const vz = position[c + 2] - position[a + 2];
    now[t] = uy * vz - uz * vy;
    now[t + 1] = uz * vx - ux * vz;
    now[t + 2] = ux * vy - uy * vx;
  }
  for (let r = 0; r < rounds; r += 1) {
    const next = Float32Array.from(now);
    for (let t = 0, e = 0; t < n * 4; t += 4) {
      for (const end = e + 3; e < end; e += 1) {
        if (near[e] < 0) continue;
        const o = near[e] * 4;
        next[t] += now[o];
        next[t + 1] += now[o + 1];
        next[t + 2] += now[o + 2];
      }
    }
    now = next;
  }
  for (let t = 0; t < n * 4; t += 4) {
    const long = Math.sqrt(now[t] * now[t] + now[t + 1] * now[t + 1] + now[t + 2] * now[t + 2]) || 1;
    now[t] /= long;
    now[t + 1] /= long;
    now[t + 2] /= long;
  }
  return now;
}

/** La dirección de cada vértice, de las de sus triángulos. xyz_, de a 4. */
export function vertexNormals(normal, index, count) {
  const out = new Float32Array(count * 4);
  for (let e = 0; e < index.length; e += 1) for (let k = 0, t = Math.floor(e / 3) * 4; k < 3; k += 1) out[index[e] * 4 + k] += normal[t + k];
  for (let v = 0; v < count; v += 1) {
    const long = Math.hypot(out[v * 4], out[v * 4 + 1], out[v * 4 + 2]) || 1;
    for (let k = 0; k < 3; k += 1) out[v * 4 + k] /= long;
  }
  return out;
}

/**
 * Le baja la nota a la foto que ve otra cosa que las demás: una hoja que el modelo no tiene, alguien que pasó. Se comparan los
 * tonos, ya parejos (`gains`), con el de en medio.
 */
export function withoutGhosts(rated, best, gains) {
  const out = Uint32Array.from(rated);
  const tones = new Float64Array(best);
  const sorted = new Float64Array(best);
  // Las cuentas ya hechas, que son millones: el logaritmo de cada claridad, y cuánto se le cree a una foto según lo que se aparta.
  const logs = Float64Array.from({ length: 8192 }, (_, i) => Math.log((i + 0.5) / 4096 + 0.05));
  const trusts = Float64Array.from({ length: 1024 }, (_, i) => Math.exp(-(((i + 0.5) / 1024 / 0.3) ** 2)));
  for (let t = 0; t < rated.length; t += best * 2) {
    let n = 0;
    for (; n < best && rated[t + n * 2]; n += 1) {
      const tone = logs[Math.min(8191, (rated[t + n * 2 + 1] / 65535) * gains[(rated[t + n * 2] & 65535) - 1] * 4096) | 0];
      tones[n] = tone;
      let at = n;
      for (; at > 0 && sorted[at - 1] > tone; at -= 1) sorted[at] = sorted[at - 1];
      sorted[at] = tone;
    }
    if (n < 3) continue;
    const middle = sorted[n >> 1];
    for (let k = 0; k < n; k += 1) {
      const word = rated[t + k * 2];
      const trust = Math.max(0.1, trusts[Math.min(1023, Math.abs(tones[k] - middle) * 1024) | 0]);
      out[t + k * 2] = ((Math.max(1, Math.round((word >>> 16) * trust)) << 16) | (word & 65535)) >>> 0;
    }
  }
  return out;
}

/** La foto de cada triángulo (-1 si ninguna lo ve): casi la mejor, pero la misma que sus vecinos para que haya pocas costuras. */
export function choose(rated, near, best, rounds = 12, love = 0.3) {
  const n = near.length / 3;
  const label = new Int32Array(n);
  const top = new Uint16Array(n);
  for (let t = 0; t < n; t += 1) {
    for (let k = 0; k < best && rated[(t * best + k) * 2]; k += 1) {
      const word = rated[(t * best + k) * 2];
      if (word >>> 16 > top[t]) [top[t], label[t]] = [word >>> 16, word & 65535];
    }
    label[t] -= 1;
  }
  // Lo que escoge un triángulo depende de sus vecinos: si ninguno cambió desde la última vez, escogería lo mismo.
  const settled = new Uint8Array(n);
  for (let r = 0; r < rounds; r += 1) {
    let moved = 0;
    for (let t = 0; t < n; t += 1) {
      if (settled[t]) continue;
      settled[t] = 1;
      if (!top[t]) continue;
      const [a, b, c] = [near[t * 3], near[t * 3 + 1], near[t * 3 + 2]];
      const [x, y, z] = [a < 0 ? -2 : label[a], b < 0 ? -2 : label[b], c < 0 ? -2 : label[c]];
      let pick = label[t];
      let most = -Infinity;
      for (let k = 0; k < best; k += 1) {
        const word = rated[(t * best + k) * 2];
        if (!word) break;
        const photo = (word & 65535) - 1;
        let value = (word >>> 16) / top[t];
        if (x === photo) value += love;
        if (y === photo) value += love;
        if (z === photo) value += love;
        if (value > most) {
          most = value;
          pick = photo;
        }
      }
      if (pick !== label[t]) {
        label[t] = pick;
        moved += 1;
        if (a >= 0) settled[a] = 0;
        if (b >= 0) settled[b] = 0;
        if (c >= 0) settled[c] = 0;
      }
    }
    if (moved < n * 0.001) break;
  }
  return label;
}

/**
 * Junta los parches chicos (menos de `least` triángulos seguidos con la misma foto) con el de al lado, si su foto también los ve
 * bien. Un vecino a la vez no se ponen de acuerdo: quedan miles de parches de dos o tres triángulos, con una costura cada uno, y esas
 * costuras no dejan aligerar la malla.
 */
export function joined(label, rated, near, best, least = 80, rounds = 6) {
  const out = Int32Array.from(label);
  const score = (t, photo) => {
    for (let k = t * best * 2; k < (t + 1) * best * 2 && rated[k]; k += 2) if ((rated[k] & 65535) - 1 === photo) return rated[k] >>> 16;
    return 0;
  };
  // El parche que se está mirando, y las fotos de los de al lado con cuántos lados toca cada una.
  const list = new Int32Array(out.length);
  const photos = [];
  const touch = [];
  // Después de la primera vuelta solo se miran los parches a los que les cambió algo al lado.
  let look = new Uint8Array(out.length).fill(1);
  for (let r = 0; r < rounds; r += 1) {
    const done = new Uint8Array(out.length);
    const after = new Uint8Array(out.length);
    let moved = 0;
    for (let s = 0; s < out.length; s += 1) {
      const mine = out[s];
      if (!look[s] || done[s] || mine < 0) continue;
      let n = 1;
      list[0] = s;
      photos.length = touch.length = 0;
      done[s] = 1;
      for (let i = 0; i < n; i += 1) {
        for (let e = list[i] * 3, end = e + 3; e < end; e += 1) {
          const o = near[e];
          if (o < 0 || out[o] < 0) continue;
          if (out[o] !== mine) {
            if (n >= least) continue;
            const k = photos.indexOf(out[o]);
            if (k >= 0) touch[k] += 1;
            else {
              photos.push(out[o]);
              touch.push(1);
            }
          } else if (!done[o]) {
            done[o] = 1;
            list[n] = o;
            n += 1;
          }
        }
      }
      if (n >= least || !photos.length) continue;
      let now = 0;
      for (let i = 0; i < n; i += 1) now += score(list[i], mine);
      const sides = touch.reduce((a, b) => a + b, 0);
      let [pick, most] = [mine, 0];
      for (let k = 0; k < photos.length; k += 1) {
        let sum = 0;
        for (let i = 0; i < n; i += 1) {
          const one = score(list[i], photos[k]);
          if (!one) {
            sum = 0;
            break;
          }
          sum += one;
        }
        if (sum > 0.45 * now && sum / now + touch[k] / sides > most) [pick, most] = [photos[k], sum / now + touch[k] / sides];
      }
      if (pick === mine) continue;
      for (let i = 0; i < n; i += 1) {
        out[list[i]] = pick;
        after[list[i]] = 1;
        for (let e = list[i] * 3, end = e + 3; e < end; e += 1) if (near[e] >= 0) after[near[e]] = 1;
      }
      moved += 1;
    }
    if (!moved) break;
    look = after;
  }
  return out;
}

/** Cuánto aclarar u oscurecer cada foto para que lo que ven dos a la vez salga igual. */
export function gainsOf(rated, best, photos) {
  // La suma y la cuenta de cada pareja de fotos, y las parejas en el orden en que salieron.
  const [sum, count] = [new Float64Array(photos * photos), new Uint32Array(photos * photos)];
  const pairs = [];
  // Lo quemado y lo negro no dicen nada.
  const [least, most] = [Math.ceil(0.06 * 65535), Math.floor(0.94 * 65535)];
  const logs = Float64Array.from({ length: 65536 }, (_, v) => Math.log(v / 65535));
  for (let t = 0; t < rated.length; t += best * 2) {
    const a = rated[t + 1];
    if (a < least || a > most) continue;
    const i = (rated[t] & 65535) - 1;
    for (let q = t + 2; q < t + best * 2 && rated[q]; q += 2) {
      const b = rated[q + 1];
      if (b < least || b > most) continue;
      const j = (rated[q] & 65535) - 1;
      const key = i < j ? i * photos + j : j * photos + i;
      if (!count[key]) pairs.push(key);
      sum[key] += Math.max(-0.5, Math.min(0.5, i < j ? logs[b] - logs[a] : logs[a] - logs[b]));
      count[key] += 1;
    }
  }
  const links = Array.from({ length: photos }, () => []);
  for (const key of pairs) {
    if (count[key] < 30) continue;
    const [i, j] = [Math.floor(key / photos), key % photos];
    const w = Math.min(count[key], 3000);
    links[i].push([j, sum[key] / count[key], w]);
    links[j].push([i, -sum[key] / count[key], w]);
  }
  const g = new Float64Array(photos);
  for (let r = 0; r < 200; r += 1) {
    for (let i = 0; i < photos; i += 1) {
      let [total, all] = [0, 200];
      for (const [j, d, w] of links[i]) {
        total += w * (g[j] + d);
        all += w;
      }
      g[i] = total / all;
    }
  }
  return Float32Array.from(g, (v) => Math.exp(Math.max(-0.4, Math.min(0.4, v))));
}

/**
 * El brillo del modelo: el de las fotos (`still`, las que no son de un video), y si aun así lo más claro se quema, un poco menos. Lo que
 * se saca de un video suele venir quemado; si el modelo tomara el brillo de en medio de todas, un techo blanco quedaría sin detalle.
 * `size`: lo que mide cada triángulo, que un techo liso tiene pocos y grandes.
 */
export function exposed(gains, rated, best, still, size) {
  const sound = still.some(Boolean) ? still : still.map(() => true);
  const sorted = (list) => Float64Array.from(list).sort();
  const own = sorted(gains.filter((_, i) => sound[i]));
  const base = own[own.length >> 1];
  // Cuánta superficie hay de cada tono, de a centésimas.
  const area = new Float64Array(400);
  for (let t = 0; t < size.length; t += 1) {
    for (let k = t * best * 2; k < (t + 1) * best * 2 && rated[k]; k += 2) {
      const photo = (rated[k] & 65535) - 1;
      const tone = rated[k + 1] / 65535;
      if (!sound[photo] || tone > 0.98) continue;
      area[Math.min(399, Math.floor(((tone * gains[photo]) / base) * 100))] += size[t];
      break;
    }
  }
  let [high, over] = [399, area.reduce((a, b) => a + b, 0) * 0.02];
  for (; high > 0 && over >= area[high]; high -= 1) over -= area[high];
  const less = Math.max(0.8, Math.min(1, 0.95 / Math.max((high + 1) / 100, 1e-6)));
  return gains.map((g) => (g / base) * less);
}

/**
 * El color parejo de los triángulos que ninguna foto vio (`label` -1): sigue suave desde lo que tienen al lado. `colors`: [r, g, b,
 * peso] por vértice, sumados. Da por triángulo 0xRRGGBB, en pasos de 4 para que muchos compartan el mismo.
 */
export function hiddenColors(colors, index, label, rounds = 80, smooth = 12) {
  let many = 0;
  for (let t = 0; t < label.length; t += 1) if (label[t] < 0) many += 1;
  const out = new Uint32Array(label.length);
  if (!many) return out;
  // Solo los vértices de esos triángulos, con número propio.
  const own = new Int32Array(colors.length / 4).fill(-1);
  const corner = new Uint32Array(many * 3);
  const used = new Uint32Array(corner.length);
  let n = 0;
  for (let t = 0, c = 0; t < label.length; t += 1) {
    if (label[t] >= 0) continue;
    for (let k = t * 3; k < t * 3 + 3; k += 1, c += 1) {
      const v = index[k];
      if (own[v] < 0) {
        used[n] = v;
        own[v] = n;
        n += 1;
      }
      corner[c] = own[v];
    }
  }
  const now = new Float32Array(n * 4);
  const next = new Float32Array(n * 4);
  // Cuántas vueltas le quedan a cada vértice por cambiar: desde que le llega el color, `smooth`. Los que vio una foto no cambian.
  const left = new Uint8Array(n).fill(smooth);
  for (let i = 0; i < n; i += 1) {
    const [v, o] = [used[i] * 4, i * 4];
    if (!(colors[v + 3] > 1e-9)) continue;
    for (let k = 0; k < 3; k += 1) now[o + k] = colors[v + k] / colors[v + 3];
    now[o + 3] = 1;
    left[i] = 0;
  }
  // Los triángulos a los que todavía les cambia algo.
  const live = corner.slice();
  for (let r = 0, size = live.length; r < rounds && size; r += 1) {
    let kept = 0;
    for (let c = 0; c < size; c += 3) {
      const [p, q, s] = [live[c], live[c + 1], live[c + 2]];
      if (!(left[p] || left[q] || left[s])) continue;
      live[kept] = p;
      live[kept + 1] = q;
      live[kept + 2] = s;
      kept += 3;
      const [a, b, d] = [p * 4, q * 4, s * 4];
      // Mientras el color no llega, no hay nada que repartir.
      if (!(now[a + 3] || now[b + 3] || now[d + 3])) continue;
      for (let k = 0; k < 4; k += 1) {
        const x = now[a + k];
        const y = now[b + k];
        const z = now[d + k];
        next[a + k] += y + z;
        next[b + k] += x + z;
        next[d + k] += x + y;
      }
    }
    size = kept;
    for (let i = 0, o = 0; i < n; i += 1, o += 4) {
      const w = next[o + 3];
      if (!w) continue;
      if (left[i]) {
        for (let k = o; k < o + 4; k += 1) now[k] = next[k] / w;
        left[i] -= 1;
      }
      next[o] = next[o + 1] = next[o + 2] = next[o + 3] = 0;
    }
  }
  for (let t = 0, c = 0; t < label.length; t += 1) {
    if (label[t] >= 0) continue;
    const [a, b, d] = [corner[c] * 4, corner[c + 1] * 4, corner[c + 2] * 4];
    const w = now[a + 3] + now[b + 3] + now[d + 3];
    let word = 0;
    for (let k = 0; k < 3; k += 1) word = word * 256 + (w ? Math.min(252, Math.round((((now[a + k] * now[a + 3] + now[b + k] * now[b + 3] + now[d + k] * now[d + 3]) / w) * 255) / 4) * 4) : 128);
    out[t] = word;
    c += 3;
  }
  return out;
}

/**
 * Por cuánto se multiplica cada foto en cada vértice del atlas, sin saltos. Donde la foto tiene una orilla la comparación con las demás
 * sale mal, y cada triángulo de una pared quedaba más claro o más oscuro que el de al lado. Ahí se sigue lo que digan los vecinos de la
 * misma foto y lo que se le cambió a la foto entera (`gains`). `raw`: [r, g, b, cuánto fiarse (de 0 a 1)] por vértice; `corners`:
 * [vértice, foto + 1]; `index`: los triángulos. Da [r, g, b, 0] por vértice.
 */
export function steadied(raw, index, corners, gains, rounds = 30, pull = 0.15) {
  const count = raw.length / 4;
  const out = new Float32Array(count * 4);
  // Solo se mueven los vértices dudosos, con número propio; los demás se quedan como están.
  const own = new Int32Array(count).fill(-1);
  const doubtful = new Uint32Array(count);
  let n = 0;
  for (let k = 0; k < count; k += 1) {
    if (!corners[k * 2 + 1]) continue;
    if (raw[k * 4 + 3] > 0.5) for (let c = k * 4; c < k * 4 + 3; c += 1) out[c] = raw[c];
    else {
      own[k] = n;
      doubtful[n] = k;
      n += 1;
    }
  }
  // Lo que dice cada uno por su cuenta (en logaritmos) por lo que pesa, más lo de sus vecinos seguros; y la suma de los pesos.
  const said = new Float32Array(n * 3);
  const weight = new Float32Array(n);
  const now = new Float32Array(n * 3);
  for (let i = 0; i < n; i += 1) {
    const k = doubtful[i];
    const trust = raw[k * 4 + 3];
    const whole = Math.log(gains[corners[k * 2 + 1] - 1]);
    const rest = 0.05 * (1 - trust);
    weight[i] = trust + rest;
    for (let c = 0; c < 3; c += 1) {
      said[i * 3 + c] = rest * whole + (trust ? trust * Math.log(Math.max(raw[k * 4 + c], 0.01)) : 0);
      now[i * 3 + c] = said[i * 3 + c] / weight[i];
    }
  }
  // Las parejas de vecinos dudosos.
  let pairs = new Uint32Array(Math.max(1024, n * 6));
  let m = 0;
  for (let e = 0; e < index.length; e += 1) {
    const [a, b] = [index[e], index[e % 3 === 2 ? e - 2 : e + 1]];
    const [i, j] = [own[a], own[b]];
    if (i < 0 && j < 0) continue;
    if (i >= 0) weight[i] += pull;
    if (j >= 0) weight[j] += pull;
    if (i >= 0 && j >= 0) {
      if (m + 2 > pairs.length) {
        const more = new Uint32Array(pairs.length * 2);
        more.set(pairs);
        pairs = more;
      }
      pairs[m] = i * 3;
      pairs[m + 1] = j * 3;
      m += 2;
    } else {
      const [i3, k4] = i >= 0 ? [i * 3, b * 4] : [j * 3, a * 4];
      for (let c = 0; c < 3; c += 1) said[i3 + c] += pull * Math.log(Math.max(raw[k4 + c], 0.01));
    }
  }
  const sum = new Float32Array(n * 3);
  for (let r = 0; r < rounds; r += 1) {
    for (let e = 0; e < m; e += 2) {
      const i = pairs[e];
      const j = pairs[e + 1];
      sum[i] += now[j];
      sum[i + 1] += now[j + 1];
      sum[i + 2] += now[j + 2];
      sum[j] += now[i];
      sum[j + 1] += now[i + 1];
      sum[j + 2] += now[i + 2];
    }
    for (let i = 0, k = 0; i < n; i += 1) {
      for (const end = k + 3; k < end; k += 1) {
        now[k] = (said[k] + pull * sum[k]) / weight[i];
        sum[k] = 0;
      }
    }
  }
  for (let i = 0; i < n; i += 1) for (let c = 0; c < 3; c += 1) out[doubtful[i] * 4 + c] = Math.exp(now[i * 3 + c]);
  return out;
}

/** Pone rectángulos [ancho, alto] en filas dentro de una imagen de `side` × `most`. Da las esquinas, o null si no caben. */
export function shelves(sizes, side, most = side) {
  const order = sizes.map((_, i) => i).sort((a, b) => sizes[b][1] - sizes[a][1]);
  const out = new Array(sizes.length);
  let [x, y, tall] = [0, 0, 0];
  for (const i of order) {
    const [w, h] = sizes[i];
    if (x + w > side) [x, y, tall] = [0, y + tall, 0];
    if (w > side || y + h > most) return null;
    out[i] = [x, y];
    x += w;
    tall = Math.max(tall, h);
  }
  return out;
}

/**
 * Reparte la malla en pedazos de una sola foto y los acomoda en el atlas, de `side` de ancho y hasta `high` de alto: `size` es lo que
 * midió. `most`: por cuánto se agranda la foto derecha si hay sitio. `project(foto, vértice)` da [u, v] en la foto derecha.
 * Devuelve la malla con sus coordenadas de textura {vertex: vértice original, uv, index}, y para pegar las fotos: `photo` (la de cada
 * vértice, más uno), `spots` (dónde va en el atlas y dónde está en la foto) y `lists` (foto → sus triángulos). Lo que ninguna foto vio
 * lleva su color de `colors` (el de `hiddenColors`), de una paleta que va en una esquina: `palette`, para `atlas.dab`.
 */
export function layout({ index, near, label, project, colors = null }, side, most = 2, high = side) {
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
  // La paleta: un cuadrito de 4 × 4 por color.
  const DAB = 4;
  const shades = new Map();
  for (let t = 0; t < n; t += 1) if (label[t] < 0) {
    const color = colors ? colors[t] : 0x808080;
    if (!shades.has(color)) shades.set(color, shades.size);
  }
  const across = Math.ceil(Math.sqrt(shades.size));
  let scale = most;
  let spots = null;
  let sizes = null;
  while (!spots) {
    sizes = boxes.map((b) => [Math.ceil((b.x1 - b.x0) * scale) + 2 * PAD, Math.ceil((b.y1 - b.y0) * scale) + 2 * PAD]);
    if (across) sizes.push([across * DAB, across * DAB]);
    spots = shelves(sizes, side, high);
    if (!spots) scale *= 0.97;
    if (scale < 0.02) throw new Error("La textura no cabe.");
  }
  // El alto, justo: en pasos de 512, que se pueden ir partiendo a la mitad para las copias chicas.
  const step = Math.min(512, high);
  const tall = Math.min(high, Math.ceil(spots.reduce((m, [, y], i) => Math.max(m, y + sizes[i][1]), 1) / step) * step);
  const uv = [];
  const vertex = [];
  const photo = [];
  const spot = [];
  const lists = new Map();
  const out = new Uint32Array(index.length);
  // Las copias de cada vértice, una por pedazo: `latest` es la última y `before`, la anterior a cada una.
  let count = 0;
  for (let e = 0; e < index.length; e += 1) count = Math.max(count, index[e] + 1);
  const latest = new Int32Array(count).fill(-1);
  const before = [];
  const owner = [];
  const put = (v, a, b, piece, from = 0, x = 0, y = 0) => {
    let i = latest[v];
    while (i >= 0 && owner[i] !== piece) i = before[i];
    if (i < 0) {
      i = vertex.length;
      vertex.push(v);
      uv.push(a, b);
      photo.push(from);
      spot.push(a * side, b * tall, x, y);
      owner.push(piece);
      before.push(latest[v]);
      latest[v] = i;
    }
    return i;
  };
  for (let e = 0; e < index.length; e += 1) {
    const c = chart[Math.floor(e / 3)];
    if (c < 0) continue;
    const b = boxes[c];
    out[e] = put(index[e], (spots[c][0] + PAD + (at[e * 2] - b.x0) * scale) / side, (spots[c][1] + PAD + (at[e * 2 + 1] - b.y0) * scale) / tall, c, b.photo + 1, at[e * 2], at[e * 2 + 1]);
    if (!lists.has(b.photo)) lists.set(b.photo, []);
    lists.get(b.photo).push(out[e]);
  }
  // Lo que ninguna foto vio: las tres esquinas en el centro del cuadrito de su color.
  const [px, py] = across ? spots[boxes.length] : [0, 0];
  const palette = { x: px, y: py, side: across * DAB, data: new Uint8Array((across * DAB) ** 2 * 4).fill(255) };
  for (const [color, i] of shades) {
    for (let k = 0; k < DAB * DAB; k += 1) {
      const at = (((Math.floor(i / across) * DAB + (k >> 2)) * across * DAB) + (i % across) * DAB + (k & 3)) * 4;
      palette.data.set([(color >> 16) & 255, (color >> 8) & 255, color & 255], at);
    }
  }
  for (let t = 0; t < n; t += 1) {
    if (chart[t] >= 0) continue;
    const i = shades.get(colors ? colors[t] : 0x808080);
    const [a, b] = [(px + ((i % across) + 0.5) * DAB) / side, (py + (Math.floor(i / across) + 0.5) * DAB) / tall];
    for (let e = t * 3; e < t * 3 + 3; e += 1) out[e] = put(index[e], a, b, boxes.length + i);
  }
  return { vertex: Uint32Array.from(vertex), uv: Float32Array.from(uv), index: out, photo: Uint32Array.from(photo), spots: Float32Array.from(spot), lists, palette, scale, size: [side, tall], charts: boxes.length };
}
