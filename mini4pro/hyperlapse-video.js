// Los cálculos de «Armar hyperlapse» (hyperlapse.html): en qué orden van las fotos, cuánto se movió la
// cámara y cuánto cambió la luz de una a otra, y qué trozo de cada foto se usa para que el video salga
// quieto y con la luz pareja. Sin pantalla: se prueba en Node.
// Los movimientos van en partes del ancho y del alto de la foto (0.01 = 1 %).

// ---------- El orden de las fotos ----------

/** DJI_0999.JPG o DJI_20261225140502_0999_D.JPG: la hora, si la trae, y el contador. */
const DJI_NAME = /^DJI_(?:(\d{14})_)?(\d{4})(?!\d)/i;
/** El contador de DJI va del 1 al 999 y vuelve a empezar. */
const COUNTER_CYCLE = 999;
const natural = new Intl.Collator("es", { numeric: true, sensitivity: "base" });

const djiName = (name) => {
  const m = DJI_NAME.exec(name);
  return m ? { stamp: m[1] ?? null, counter: Number(m[2]) } : null;
};

/**
 * Las fotos ({name, folder}) en el orden en que se tomaron, según su nombre. El contador de DJI pasa
 * de 0999 a 0001: si las primeras y las últimas de una carpeta se tocan, empieza en el hueco.
 */
export function sortByName(photos) {
  const folders = new Map();
  for (const photo of photos) {
    const key = photo.folder ?? "";
    if (!folders.has(key)) folders.set(key, []);
    folders.get(key).push(photo);
  }
  return [...folders.keys()].sort(natural.compare).flatMap((key) => sortFolder(folders.get(key)));
}

function sortFolder(photos) {
  const info = new Map(photos.map((p) => [p, djiName(p.name)]));
  const sorted = [...photos].sort((a, b) => {
    const [x, y] = [info.get(a), info.get(b)];
    if (x?.stamp && y?.stamp) {
      if (x.stamp !== y.stamp) return x.stamp < y.stamp ? -1 : 1;
      // En el mismo segundo, 0999 va antes que 0001.
      const apart = x.counter - y.counter;
      if (apart) return Math.abs(apart) > COUNTER_CYCLE / 2 ? -apart : apart;
    }
    return natural.compare(a.name, b.name);
  });
  const counters = sorted.map((p) => (info.get(p) && !info.get(p).stamp ? info.get(p).counter : null));
  if (sorted.length < 2 || counters.includes(null)) return sorted;
  const around = counters[0] + COUNTER_CYCLE - counters.at(-1);
  let cut = 0;
  let widest = 0;
  for (let i = 1; i < counters.length; i++) {
    const gap = counters[i] - counters[i - 1];
    if (gap > widest) [cut, widest] = [i, gap];
  }
  return around <= 5 && widest > around ? [...sorted.slice(cut), ...sorted.slice(0, cut)] : sorted;
}

/** Por la hora de la foto (`time`, ms); las del mismo segundo, por nombre. */
export function sortByTime(photos) {
  const order = new Map(sortByName(photos).map((p, i) => [p, i]));
  return [...photos].sort((a, b) => (a.time ?? 0) - (b.time ?? 0) || order.get(a) - order.get(b));
}

/**
 * Los tramos seguidos de unas fotos en orden: [desde, hasta) cada uno. Se corta donde pasó mucho más
 * tiempo que entre las demás: ahí empieza otra cosa (otro vuelo, unas fotos sueltas).
 */
export function flightsOf(photos) {
  if (photos.length < 2 || photos.some((p) => p.time === null || p.time === undefined)) return [[0, photos.length]];
  const gaps = photos.slice(1).map((p, i) => p.time - photos[i].time);
  const usual = median(gaps);
  const limit = Math.max(20000, usual * 6);
  const flights = [];
  let from = 0;
  gaps.forEach((gap, i) => {
    if (Math.abs(gap) <= limit) return;
    flights.push([from, i + 1]);
    from = i + 1;
  });
  flights.push([from, photos.length]);
  return flights;
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const half = sorted.length >> 1;
  return sorted.length % 2 ? sorted[half] : (sorted[half - 1] + sorted[half]) / 2;
}

// ---------- Cuánto se movió la cámara ----------

/** El lado de la versión pequeña de cada foto, en gris: basta para medir el movimiento con decimales. */
export const SMALL = 512;
const COARSE = SMALL / 2;
/** Menos parecido que esto entre dos fotos ya puestas una sobre otra: no se sabe cuánto se movió. */
const LEAST_ALIKE = 0.4;

/** Lo que pesa cada frecuencia de la correlación: las más finas, casi nada. */
const FINE = Float64Array.from({ length: COARSE }, (_, i) => Math.exp(-((Math.min(i, COARSE - i) / (COARSE / 8)) ** 2)));

const tables = new Map();
function tableOf(n) {
  if (!tables.has(n)) {
    const reversed = new Uint32Array(n);
    const bits = Math.log2(n);
    for (let i = 0; i < n; i++) for (let b = 0; b < bits; b++) if (i & (1 << b)) reversed[i] |= 1 << (bits - 1 - b);
    const cos = new Float64Array(n / 2);
    const sin = new Float64Array(n / 2);
    for (let i = 0; i < n / 2; i++) [cos[i], sin[i]] = [Math.cos((2 * Math.PI * i) / n), Math.sin((2 * Math.PI * i) / n)];
    tables.set(n, { reversed, cos, sin });
  }
  return tables.get(n);
}

/** Transformada de Fourier de `n` valores, en su sitio. `sign` -1 = directa, 1 = inversa (sin dividir). */
function fft(re, im, offset, stride, n, sign) {
  const { reversed, cos, sin } = tableOf(n);
  for (let i = 0; i < n; i++) {
    const j = reversed[i];
    if (j <= i) continue;
    const [a, b] = [offset + i * stride, offset + j * stride];
    [re[a], re[b]] = [re[b], re[a]];
    [im[a], im[b]] = [im[b], im[a]];
  }
  for (let size = 2; size <= n; size *= 2) {
    const half = size / 2;
    const step = n / size;
    for (let start = 0; start < n; start += size) {
      for (let k = 0; k < half; k++) {
        const wr = cos[k * step];
        const wi = sign * sin[k * step];
        const a = offset + (start + k) * stride;
        const b = a + half * stride;
        const xr = re[b] * wr - im[b] * wi;
        const xi = re[b] * wi + im[b] * wr;
        re[b] = re[a] - xr;
        im[b] = im[a] - xi;
        re[a] += xr;
        im[a] += xi;
      }
    }
  }
}

function fft2(re, im, n, sign) {
  for (let y = 0; y < n; y++) fft(re, im, y * n, 1, n, sign);
  for (let x = 0; x < n; x++) fft(re, im, x, n, n, sign);
}

/** Lo que hace falta de una foto para compararla con otra: `gray`, SMALL × SMALL grises (0 a 255). */
export function prepare(gray) {
  const re = new Float64Array(COARSE * COARSE);
  const im = new Float64Array(COARSE * COARSE);
  let mean = 0;
  for (let y = 0; y < COARSE; y++) {
    for (let x = 0; x < COARSE; x++) {
      const at = 2 * y * SMALL + 2 * x;
      mean += re[y * COARSE + x] = (gray[at] + gray[at + 1] + gray[at + SMALL] + gray[at + SMALL + 1]) / 4;
    }
  }
  mean /= re.length;
  // Se desvanecen los bordes: si no, manda el borde de la foto y no lo que se ve en ella.
  const fade = (i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * (i + 0.5)) / COARSE);
  for (let y = 0; y < COARSE; y++) for (let x = 0; x < COARSE; x++) re[y * COARSE + x] = (re[y * COARSE + x] - mean) * fade(x) * fade(y);
  fft2(re, im, COARSE, -1);
  return { gray, re, im };
}

/** El movimiento aproximado, en píxeles de la versión pequeña: el pico de la correlación de fase. */
function coarseShift(a, b) {
  const re = new Float64Array(a.re.length);
  const im = new Float64Array(a.re.length);
  for (let i = 0; i < re.length; i++) {
    const r = b.re[i] * a.re[i] + b.im[i] * a.im[i];
    const m = b.im[i] * a.re[i] - b.re[i] * a.im[i];
    // Solo la fase, y sin lo más fino: ahí hay más ruido que foto.
    const size = Math.sqrt(r * r + m * m) || 1;
    const weight = (FINE[i & (COARSE - 1)] * FINE[(i / COARSE) | 0]) / size;
    re[i] = r * weight;
    im[i] = m * weight;
  }
  fft2(re, im, COARSE, 1);
  let best = 0;
  for (let i = 1; i < re.length; i++) if (re[i] > re[best]) best = i;
  const signed = (v) => (v > COARSE / 2 ? v - COARSE : v);
  return { x: 2 * signed(best % COARSE), y: 2 * signed(Math.floor(best / COARSE)) };
}

/**
 * Afina el movimiento hasta décimas de píxel: busca el que deja la segunda foto más igual a la primera,
 * contando que puede ser más clara o más oscura. Lo que se mueve por su cuenta pesa poco.
 */
function refine(a, b, start) {
  const n = SMALL;
  const [one, two] = [a.gray, b.gray];
  let { x: dx, y: dy } = start;
  let gain = 1;
  let bias = 0;
  let scale = 20;
  let alike = 0;
  for (let round = 0; round < 12; round++) {
    const fx = Math.floor(dx);
    const fy = Math.floor(dy);
    const [ax, ay] = [dx - fx, dy - fy];
    const [x0, x1] = [Math.max(2, 2 - fx), Math.min(n - 3, n - 4 - fx)];
    const [y0, y1] = [Math.max(2, 2 - fy), Math.min(n - 3, n - 4 - fy)];
    if (x1 - x0 < n / 4 || y1 - y0 < n / 4) return null;
    const [w00, w10, w01, w11] = [(1 - ax) * (1 - ay), ax * (1 - ay), (1 - ax) * ay, ax * ay];
    let [count, error, s1, s2, s11, s22, s12] = [0, 0, 0, 0, 0, 0, 0];
    // Las sumas de mínimos cuadrados para [dx, dy, gain, bias], con el gradiente de la segunda foto.
    let [xx, xy, xu, x_, yy, yu, y_, uu, u_, __, rx, ry, ru, r_] = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    for (let y = y0; y <= y1; y += 2) {
      const row = y * n;
      const other = (y + fy) * n + fx;
      for (let x = x0; x <= x1; x += 2) {
        const o = other + x;
        const [c, e, s, d] = [two[o], two[o + 1], two[o + n], two[o + n + 1]];
        const v = c * w00 + e * w10 + s * w01 + d * w11;
        const gx = ((e - two[o - 1]) * w00 + (two[o + 2] - c) * w10 + (d - two[o + n - 1]) * w01 + (two[o + n + 2] - s) * w11) / 2;
        const gy = ((s - two[o - n]) * w00 + (d - two[o - n + 1]) * w10 + (two[o + 2 * n] - c) * w01 + (two[o + 2 * n + 1] - e) * w11) / 2;
        const u = one[row + x];
        const r = u * gain + bias - v;
        const w = 1 / (1 + (r / scale) * (r / scale));
        xx += w * gx * gx;
        xy += w * gx * gy;
        xu -= w * gx * u;
        x_ -= w * gx;
        yy += w * gy * gy;
        yu -= w * gy * u;
        y_ -= w * gy;
        uu += w * u * u;
        u_ += w * u;
        __ += w;
        rx += w * gx * r;
        ry += w * gy * r;
        ru -= w * u * r;
        r_ -= w * r;
        count++;
        error += Math.abs(r);
        s1 += u;
        s2 += v;
        s11 += u * u;
        s22 += v * v;
        s12 += u * v;
      }
    }
    const spread = (s11 - (s1 * s1) / count) * (s22 - (s2 * s2) / count);
    alike = spread > 0 ? (s12 - (s1 * s2) / count) / Math.sqrt(spread) : 0;
    scale = Math.max(2, (2 * error) / count);
    const step = solve([
      [xx, xy, xu, x_, rx],
      [xy, yy, yu, y_, ry],
      [xu, yu, uu, u_, ru],
      [x_, y_, u_, __, r_],
    ]);
    if (!step) return null;
    dx += clamp(step[0], -2, 2);
    dy += clamp(step[1], -2, 2);
    gain += step[2];
    bias += step[3];
    if (Math.hypot(dx - start.x, dy - start.y) > 12) return null;
    if (Math.hypot(step[0], step[1]) < 0.005) break;
  }
  return { x: dx, y: dy, alike };
}

/** Resuelve un sistema de 4 × 4 (la última columna es el resultado); null si no se puede. */
function solve(m) {
  for (let i = 0; i < 4; i++) {
    let pivot = i;
    for (let k = i + 1; k < 4; k++) if (Math.abs(m[k][i]) > Math.abs(m[pivot][i])) pivot = k;
    if (Math.abs(m[pivot][i]) < 1e-9) return null;
    [m[i], m[pivot]] = [m[pivot], m[i]];
    for (let k = 0; k < 4; k++) {
      if (k === i) continue;
      const f = m[k][i] / m[i][i];
      for (let j = i; j < 5; j++) m[k][j] -= f * m[i][j];
    }
  }
  return m.map((row, i) => row[4] / row[i]);
}

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

/**
 * Lo que cambió de una foto a la siguiente: cuánto se corrió lo que se ve ({x, y}, en partes de la
 * foto; null si no se parecen) y cuánto más clara es (`light`, el logaritmo de las veces).
 */
export function compare(a, b) {
  const start = coarseShift(a, b);
  // Si lo grueso falló (poco detalle, mucho cambio de luz), quieta también puede ser la respuesta.
  let found = refine(a, b, start);
  if ((!found || found.alike < LEAST_ALIKE) && (start.x || start.y)) {
    const still = refine(a, b, { x: 0, y: 0 });
    if (still && still.alike > (found?.alike ?? 0)) found = still;
  }
  const sure = found !== null && found.alike >= LEAST_ALIKE;
  const move = sure ? { x: found.x / SMALL, y: found.y / SMALL } : null;
  return { move, light: lightChange(a.gray, b.gray, sure ? Math.round(found.x) : 0, sure ? Math.round(found.y) : 0) };
}

/**
 * Cuánto más clara es la segunda foto: la mitad de los cuadritos cambió más y la otra mitad menos, así
 * una nube o un carro que pasa no cuentan. Lo muy negro y lo quemado no dicen nada.
 */
function lightChange(one, two, dx, dy) {
  const side = 32;
  const changes = [];
  for (let by = 0; by < SMALL; by += side) {
    for (let bx = 0; bx < SMALL; bx += side) {
      if (bx + dx < 0 || by + dy < 0 || bx + dx + side > SMALL || by + dy + side > SMALL) continue;
      let [s1, s2] = [0, 0];
      for (let y = 0; y < side; y += 2) {
        for (let x = 0; x < side; x += 2) {
          s1 += one[(by + y) * SMALL + bx + x];
          s2 += two[(by + dy + y) * SMALL + bx + dx + x];
        }
      }
      const [m1, m2] = [s1 / 256, s2 / 256];
      if (m1 > 8 && m2 > 8 && m1 < 245 && m2 < 245) changes.push(Math.log(m2 / m1));
    }
  }
  return changes.length < 8 ? 0 : median(changes);
}

// ---------- El encuadre y la luz de cada foto ----------

/** Cuántas fotos a cada lado cuentan para suavizar: unas 15 son algo más de medio segundo de video. */
const SMOOTH_PHOTOS = 15;
/** Lo más que se acerca para tener de dónde mover el recorte (veces). */
export const MAX_ZOOM = 1.15;
/** Lo más que se aclara o se oscurece una foto (veces). */
const MAX_GAIN = 1.6;
export const VIDEO_ASPECT = 16 / 9;

/** Los valores sin los saltos de uno a otro: lo que va cambiando poco a poco se queda, también en las puntas. */
export function smooth(values, sigma = SMOOTH_PHOTOS) {
  const n = values.length;
  if (n < 3) return [...values];
  const last = n - 1;
  // Pasada la punta sigue como venía, dado la vuelta. Dónde está la punta lo dicen las vecinas: si no,
  // un salto justo en la primera foto arrastraría el comienzo del video.
  const [first, end] = [edge(values, sigma), edge([...values].reverse(), sigma)];
  const at = (i) => (i < 0 ? 2 * first - at(-i) : i > last ? 2 * end - at(2 * last - i) : values[i]);
  const reach = Math.ceil(sigma * 3);
  const weights = Array.from({ length: reach + 1 }, (_, k) => Math.exp(-(k * k) / (2 * sigma * sigma)));
  const total = weights[0] + 2 * weights.slice(1).reduce((a, b) => a + b, 0);
  return values.map((value, i) => {
    let sum = weights[0] * value;
    for (let k = 1; k <= reach; k++) sum += weights[k] * (at(i - k) + at(i + k));
    return sum / total;
  });
}

/** Lo que vale el comienzo de `values` según la recta que pasa por los primeros. */
function edge(values, count) {
  const n = Math.min(values.length, Math.max(3, Math.round(count)));
  const middle = (n - 1) / 2;
  let [mean, slope, spread] = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    mean += values[i] / n;
    slope += (i - middle) * values[i];
    spread += (i - middle) ** 2;
  }
  return mean - (slope / spread) * middle;
}

/** El trozo más grande de una foto de esa forma (ancho ÷ alto) que cabe en un video 16:9, en partes. */
export function cropSize(aspect) {
  return aspect < VIDEO_ASPECT ? { w: 1, h: aspect / VIDEO_ASPECT } : { w: VIDEO_ASPECT / aspect, h: 1 };
}

/**
 * El trozo de cada foto que va al video ({x, y, w, h}, en partes) y por cuánto se multiplica su luz
 * (`gain`). `changes[i]` es lo que cambió de la foto i-1 a la i (compare); `aspect`, la forma de las
 * fotos; `position`, dónde va el recorte de arriba (0) abajo (1). `zoom` es lo que hubo que acercarse, y
 * `limited`, cuántas fotos se mueven más de lo que se puede corregir.
 */
export function framing(changes, { aspect, position = 0.5, steady = true, evenLight = true }) {
  const n = changes.length;
  const { w, h } = cropSize(aspect);
  const moves = known(changes);
  const path = { x: add(moves.map((m) => m.x)), y: add(moves.map((m) => m.y)) };
  const shake = (values) => {
    if (!steady) return values.map(() => 0);
    const calm = smooth(values);
    return values.map((value, i) => value - calm[i]);
  };
  const [dx, dy] = [shake(path.x), shake(path.y)];
  const [left, right] = [-Math.min(0, ...dx), Math.max(0, ...dx)];
  const [up, down] = [-Math.min(0, ...dy), Math.max(0, ...dy)];
  // Lo que hay que achicar el recorte para poder moverlo sin salirse de la foto.
  const fits = Math.min((1 - left - right) / w, (1 - up - down) / h, 1);
  const zoom = clamp(1 / Math.max(fits, 0.01), 1, MAX_ZOOM);
  const [cw, ch] = [w / zoom, h / zoom];
  const place = (size, wanted, before, after) => (before + after <= 1 - size + 1e-9 ? clamp(wanted, before, 1 - size - after) : (1 - size) / 2);
  const x0 = place(cw, (1 - cw) / 2, left, right);
  const y0 = place(ch, position * (1 - ch), up, down);

  const light = add(changes.map((c) => c?.light ?? 0));
  const calmLight = evenLight ? smooth(light) : light;
  let limited = 0;
  const frames = Array.from({ length: n }, (_, i) => {
    const x = clamp(x0 + dx[i], 0, 1 - cw);
    const y = clamp(y0 + dy[i], 0, 1 - ch);
    if (Math.abs(x - x0 - dx[i]) > 0.002 || Math.abs(y - y0 - dy[i]) > 0.002) limited++;
    return { x, y, w: cw, h: ch, gain: clamp(Math.exp(calmLight[i] - light[i]), 1 / MAX_GAIN, MAX_GAIN) };
  });
  return { frames, zoom, limited };
}

/** Los movimientos, con el de las vecinas donde no se supo. */
function known(changes) {
  const near = (i, step) => {
    for (let k = i; k > 0 && k < changes.length; k += step) if (changes[k]?.move) return changes[k].move;
    return null;
  };
  return changes.map((change, i) => {
    if (i === 0) return { x: 0, y: 0 };
    if (change?.move) return change.move;
    const [a, b] = [near(i, -1), near(i, 1)];
    if (!a || !b) return a ?? b ?? { x: 0, y: 0 };
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  });
}

function add(values) {
  let sum = 0;
  return values.map((value) => (sum += value));
}

// ---------- El video ----------

export const SIZES = { "1080p": { width: 1920, height: 1080, bitrate: 20e6 }, "4k": { width: 3840, height: 2160, bitrate: 60e6 } };

/**
 * Los formatos de video que se prueban, del que abre en más sitios al que menos. Los tres van en un MP4;
 * H.264 es el que entienden los teléfonos, los editores y las redes.
 */
export const CODECS = [
  { name: "H.264", muxer: "avc", strings: { "1080p": ["avc1.640028", "avc1.4d0028", "avc1.42e028"], "4k": ["avc1.640033", "avc1.4d0033", "avc1.42e033"] } },
  { name: "VP9", muxer: "vp9", strings: { "1080p": ["vp09.00.40.08"], "4k": ["vp09.00.51.08"] } },
  { name: "AV1", muxer: "av1", strings: { "1080p": ["av01.0.08M.08"], "4k": ["av01.0.13M.08"] } },
];

/** Lo que ocupa el video, más o menos (MB). */
export const videoMegabytes = (photos, fps, size) => (SIZES[size].bitrate * (photos / fps)) / 8e6;
