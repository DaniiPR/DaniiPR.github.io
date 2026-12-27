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

/**
 * Parte los lados que `long(a, b)` diga ([x, y, z] de cada punta) hasta que no quede ninguno, sin abrir rendijas: el de al lado se parte
 * igual. En un techo liso los triángulos son grandes, y cada uno lleva una sola foto: debajo de una palma no hay foto que lo vea
 * entero sin hojas.
 */
export function finer({ position, index }, long, rounds = 5) {
  const place = Array.from(position);
  let now = index;
  const at = (v) => [place[v * 3], place[v * 3 + 1], place[v * 3 + 2]];
  for (let r = 0; r < rounds; r += 1) {
    const cut = new Map();
    const middle = (a, b) => {
      const key = a < b ? a * 4294967296 + b : b * 4294967296 + a;
      let v = cut.get(key);
      if (v === undefined) {
        const [p, q] = a < b ? [at(a), at(b)] : [at(b), at(a)];
        v = -1;
        if (long(p, q)) {
          v = place.length / 3;
          place.push((p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2);
        }
        cut.set(key, v);
      }
      return v;
    };
    const next = [];
    const before = place.length;
    for (let e = 0; e < now.length; e += 3) {
      let [a, b, c] = [now[e], now[e + 1], now[e + 2]];
      let [ab, bc, ca] = [middle(a, b), middle(b, c), middle(c, a)];
      const cuts = (ab >= 0) + (bc >= 0) + (ca >= 0);
      if (!cuts) next.push(a, b, c);
      else if (cuts === 3) next.push(a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca);
      else {
        // Se gira hasta que el lado partido (o el entero, si son dos) quede entre a y b.
        while (cuts === 1 ? ab < 0 : ab >= 0) [a, b, c, ab, bc, ca] = [b, c, a, bc, ca, ab];
        if (cuts === 1) next.push(a, ab, c, ab, b, c);
        else next.push(a, b, bc, a, bc, ca, ca, bc, c);
      }
    }
    now = next;
    if (place.length === before) break;
  }
  return { position: Float32Array.from(place), index: Uint32Array.from(now) };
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
  const tones = [];
  for (let t = 0; t < rated.length; t += best * 2) {
    tones.length = 0;
    for (let k = 0; k < best && rated[t + k * 2]; k += 1) tones.push(Math.log((rated[t + k * 2 + 1] / 65535) * gains[(rated[t + k * 2] & 65535) - 1] + 0.05));
    if (tones.length < 3) continue;
    const middle = Float64Array.from(tones).sort()[tones.length >> 1];
    for (let k = 0; k < tones.length; k += 1) {
      const word = rated[t + k * 2];
      const trust = Math.max(0.1, Math.exp(-(((tones[k] - middle) / 0.3) ** 2)));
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
  for (let r = 0; r < rounds; r += 1) {
    let moved = 0;
    for (let t = 0; t < n; t += 1) {
      if (!top[t]) continue;
      let pick = label[t];
      let most = -Infinity;
      for (let k = 0; k < best; k += 1) {
        const word = rated[(t * best + k) * 2];
        if (!word) break;
        const photo = (word & 65535) - 1;
        let value = (word >>> 16) / top[t];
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
  for (let r = 0; r < rounds; r += 1) {
    const done = new Uint8Array(out.length);
    let moved = 0;
    for (let s = 0; s < out.length; s += 1) {
      const mine = out[s];
      if (done[s] || mine < 0) continue;
      const list = [s];
      const beside = new Map();
      done[s] = 1;
      for (let i = 0; i < list.length; i += 1) {
        for (let e = list[i] * 3; e < list[i] * 3 + 3; e += 1) {
          const o = near[e];
          if (o < 0 || out[o] < 0) continue;
          if (out[o] !== mine) {
            if (list.length < least) beside.set(out[o], (beside.get(out[o]) || 0) + 1);
          } else if (!done[o]) {
            done[o] = 1;
            list.push(o);
          }
        }
      }
      if (list.length >= least || !beside.size) continue;
      const now = list.reduce((sum, t) => sum + score(t, mine), 0);
      const sides = [...beside.values()].reduce((a, b) => a + b, 0);
      let [pick, most] = [mine, 0];
      for (const [photo, touch] of beside) {
        let sum = 0;
        for (const t of list) {
          const one = score(t, photo);
          if (!one) {
            sum = 0;
            break;
          }
          sum += one;
        }
        if (sum > 0.45 * now && sum / now + touch / sides > most) [pick, most] = [photo, sum / now + touch / sides];
      }
      if (pick === mine) continue;
      for (const t of list) out[t] = pick;
      moved += 1;
    }
    if (!moved) break;
  }
  return out;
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
export function hiddenColors(colors, index, label, rounds = 80) {
  const hidden = [];
  for (let t = 0; t < label.length; t += 1) if (label[t] < 0) hidden.push(t * 3);
  const out = new Uint32Array(label.length);
  if (!hidden.length) return out;
  const used = new Map();
  const corner = Uint32Array.from({ length: hidden.length * 3 }, (_, i) => {
    const v = index[hidden[Math.floor(i / 3)] + (i % 3)];
    if (!used.has(v)) used.set(v, used.size);
    return used.get(v);
  });
  const n = used.size;
  let now = new Float32Array(n * 4);
  const fixed = new Uint8Array(n);
  for (const [v, i] of used) if (colors[v * 4 + 3] > 1e-9) {
    for (let k = 0; k < 3; k += 1) now[i * 4 + k] = colors[v * 4 + k] / colors[v * 4 + 3];
    now[i * 4 + 3] = fixed[i] = 1;
  }
  for (let r = 0; r < rounds; r += 1) {
    const next = new Float32Array(n * 4);
    for (let c = 0; c < corner.length; c += 3) {
      const [a, b, d] = [corner[c] * 4, corner[c + 1] * 4, corner[c + 2] * 4];
      for (let k = 0; k < 4; k += 1) {
        next[a + k] += now[b + k] + now[d + k];
        next[b + k] += now[a + k] + now[d + k];
        next[d + k] += now[a + k] + now[b + k];
      }
    }
    for (let i = 0; i < n; i += 1) {
      const w = next[i * 4 + 3];
      if (fixed[i]) next.set(now.subarray(i * 4, i * 4 + 4), i * 4);
      else if (w > 0) for (let k = 0; k < 4; k += 1) next[i * 4 + k] /= w;
    }
    now = next;
  }
  hidden.forEach((t, i) => {
    let word = 0;
    for (let k = 0; k < 3; k += 1) {
      const [a, b, d] = [corner[i * 3] * 4, corner[i * 3 + 1] * 4, corner[i * 3 + 2] * 4];
      const w = now[a + 3] + now[b + 3] + now[d + 3];
      word = word * 256 + (w ? Math.min(252, Math.round((((now[a + k] * now[a + 3] + now[b + k] * now[b + 3] + now[d + k] * now[d + 3]) / w) * 255) / 4) * 4) : 128);
    }
    out[t / 3] = word;
  });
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
  let made = new Map();
  const put = (v, a, b, key, from = 0, x = 0, y = 0) => {
    let i = made.get(key);
    if (i === undefined) {
      i = vertex.length;
      vertex.push(v);
      uv.push(a, b);
      photo.push(from);
      spot.push(a * side, b * tall, x, y);
      made.set(key, i);
    }
    return i;
  };
  const total = Math.max(1, boxes.length);
  for (let e = 0; e < index.length; e += 1) {
    const c = chart[Math.floor(e / 3)];
    if (c < 0) continue;
    const b = boxes[c];
    out[e] = put(index[e], (spots[c][0] + PAD + (at[e * 2] - b.x0) * scale) / side, (spots[c][1] + PAD + (at[e * 2 + 1] - b.y0) * scale) / tall, index[e] * total + c, b.photo + 1, at[e * 2], at[e * 2 + 1]);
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
  made = new Map();
  for (let t = 0; t < n; t += 1) {
    if (chart[t] >= 0) continue;
    const i = shades.get(colors ? colors[t] : 0x808080);
    const [a, b] = [(px + ((i % across) + 0.5) * DAB) / side, (py + (Math.floor(i / across) + 0.5) * DAB) / tall];
    for (let e = t * 3; e < t * 3 + 3; e += 1) out[e] = put(index[e], a, b, index[e] * shades.size + i);
  }
  return { vertex: Uint32Array.from(vertex), uv: Float32Array.from(uv), index: out, photo: Uint32Array.from(photo), spots: Float32Array.from(spot), lists, palette, scale, size: [side, tall], charts: boxes.length };
}
