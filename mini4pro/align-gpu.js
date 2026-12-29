// Los puntos de detalle de una foto (los mismos de align-features.js) y los que se parecen entre dos fotos, en la tarjeta gráfica.
// La foto se desenfoca, se buscan los extremos y se escriben las firmas allá; aquí solo se reparten los que se quedan. La usa
// align-card.js, que atiende a todos los hilos con una sola tarjeta abierta.

const LAYERS = 3;
const SIGMA = 1.6;
const OCTAVES = 5;
/** Los extremos que caben en la lista de una foto. */
const ROOM = 1 << 17;
const USUAL = 1 << 14;
/** Cuántos detalles se comparan en cada tanda, para no tener la tarjeta ocupada mucho tiempo seguido. */
const BATCH = 4096;
/** Cuántas fotos se leen a la vez, y cuántas parejas se comparan: mientras una espera sus resultados, la tarjeta sigue con otra. */
const LANES = { find: 4, pairs: 8 };

const JOB = /* wgsl */ `
struct Job { w: i32, h: i32, start: u32, aside: u32, goal: u32, r: i32, octave: u32, least: f32, k: array<vec4f, 4> }
@group(0) @binding(0) var<uniform> job: Job;
@group(0) @binding(1) var<storage, read_write> image: array<f32>;
fn weight(i: i32) -> f32 { return job.k[i >> 2][i & 3]; }
`;

/** Las filas y las columnas del desenfoque, la foto que llega en bytes y la mitad para la octava que sigue. */
const BLUR = JOB + /* wgsl */ `
@group(0) @binding(2) var<storage, read> bytes: array<u32>;
@compute @workgroup_size(8, 8) fn unpack(@builtin(global_invocation_id) id: vec3u) {
  let p = vec2i(id.xy);
  if (p.x >= job.w || p.y >= job.h) { return; }
  let i = u32(p.y * job.w + p.x);
  image[job.goal + i] = f32((bytes[i >> 2u] >> (8u * (i & 3u))) & 255u);
}
@compute @workgroup_size(8, 8) fn rows(@builtin(global_invocation_id) id: vec3u) {
  let p = vec2i(id.xy);
  if (p.x >= job.w || p.y >= job.h) { return; }
  let row = job.start + u32(p.y * job.w);
  var sum = weight(0) * image[row + u32(p.x)];
  for (var i = 1; i <= job.r; i++) {
    sum += weight(i) * (image[row + u32(max(0, p.x - i))] + image[row + u32(min(job.w - 1, p.x + i))]);
  }
  image[job.aside + u32(p.y * job.w + p.x)] = sum;
}
@compute @workgroup_size(8, 8) fn columns(@builtin(global_invocation_id) id: vec3u) {
  let p = vec2i(id.xy);
  if (p.x >= job.w || p.y >= job.h) { return; }
  let col = job.aside + u32(p.x);
  var sum = weight(0) * image[col + u32(p.y * job.w)];
  for (var i = 1; i <= job.r; i++) {
    sum += weight(i) * (image[col + u32(max(0, p.y - i) * job.w)] + image[col + u32(min(job.h - 1, p.y + i) * job.w)]);
  }
  image[job.goal + u32(p.y * job.w + p.x)] = sum;
}
/** Aquí w y h son los de la mitad, y r el ancho de la entera. */
@compute @workgroup_size(8, 8) fn half(@builtin(global_invocation_id) id: vec3u) {
  let p = vec2i(id.xy);
  if (p.x >= job.w || p.y >= job.h) { return; }
  image[job.goal + u32(p.y * job.w + p.x)] = image[job.start + u32(2 * p.y * job.r + 2 * p.x)];
}
`;

const PEAKS = JOB + /* wgsl */ `
struct Peak { x: i32, y: i32, place: u32, ox: f32, oy: f32, os: f32, strength: f32, none: f32 }
struct Found { count: atomic<u32>, none0: u32, none1: u32, none2: u32, list: array<Peak> }
@group(0) @binding(2) var<storage, read_write> found: Found;
const BORDER = 8;
const LAYERS = ${LAYERS};
fn dog(layer: i32, x: i32, y: i32) -> f32 {
  let i = job.start + u32(layer * job.w * job.h + y * job.w + x);
  return image[i + u32(job.w * job.h)] - image[i];
}
@compute @workgroup_size(8, 8, 1) fn peaks(@builtin(global_invocation_id) id: vec3u) {
  var x = i32(id.x) + BORDER;
  var y = i32(id.y) + BORDER;
  var layer = i32(id.z) + 1;
  if (x >= job.w - BORDER || y >= job.h - BORDER) { return; }
  let here = dog(layer, x, y);
  if (abs(here) < job.least * 0.8) { return; }
  let side = select(-1.0, 1.0, here > 0.0);
  for (var l = -1; l <= 1; l++) {
    for (var q = -1; q <= 1; q++) {
      for (var p = -1; p <= 1; p++) {
        if (side * dog(layer + l, x + p, y + q) > side * here) { return; }
      }
    }
  }
  for (var turn = 0; turn < 5; turn++) {
    let v = dog(layer, x, y);
    let e = dog(layer, x + 1, y); let w = dog(layer, x - 1, y);
    let s = dog(layer, x, y + 1); let n = dog(layer, x, y - 1);
    let c = dog(layer + 1, x, y); let a = dog(layer - 1, x, y);
    let d = vec3f(e - w, s - n, c - a) / 2.0;
    let xx = e + w - 2.0 * v; let yy = s + n - 2.0 * v; let ss = c + a - 2.0 * v;
    let xy = (dog(layer, x + 1, y + 1) - dog(layer, x - 1, y + 1) - dog(layer, x + 1, y - 1) + dog(layer, x - 1, y - 1)) / 4.0;
    let xs = (dog(layer + 1, x + 1, y) - dog(layer + 1, x - 1, y) - dog(layer - 1, x + 1, y) + dog(layer - 1, x - 1, y)) / 4.0;
    let ys = (dog(layer + 1, x, y + 1) - dog(layer + 1, x, y - 1) - dog(layer - 1, x, y + 1) + dog(layer - 1, x, y - 1)) / 4.0;
    let A = yy * ss - ys * ys; let B = xs * ys - xy * ss; let C = xy * ys - xs * yy;
    let det = xx * A + xy * B + xs * C;
    if (abs(det) < 1e-12) { return; }
    let D = xy * xs - xx * ys;
    let o = -vec3f(A * d.x + B * d.y + C * d.z, B * d.x + (xx * ss - xs * xs) * d.y + D * d.z, C * d.x + D * d.y + (xx * yy - xy * xy) * d.z) / det;
    if (all(abs(o) < vec3f(0.6))) {
      let strength = abs(v + dot(d, o) / 2.0);
      let trace = xx + yy;
      let flat_ = xx * yy - xy * xy;
      if (strength < job.least || flat_ <= 0.0 || trace * trace * 10.0 >= 121.0 * flat_) { return; }
      let at = atomicAdd(&found.count, 1u);
      if (at < arrayLength(&found.list)) { found.list[at] = Peak(x, y, job.octave * 4u + u32(layer), o.x, o.y, o.z, strength, 0.0); }
      return;
    }
    // Un salto enorme es un ruido: con números tan grandes el entero no sirve.
    if (any(abs(o) > vec3f(1e6))) { return; }
    x += i32(floor(o.x + 0.5));
    y += i32(floor(o.y + 0.5));
    layer += i32(floor(o.z + 0.5));
    if (layer < 1 || layer > LAYERS || x < BORDER || y < BORDER || x >= job.w - BORDER || y >= job.h - BORDER) { return; }
  }
}
`;

const SIGNS = /* wgsl */ `
struct Spot { x: i32, y: i32, start: u32, w: i32, h: i32, sigma: f32, ox: f32, oy: f32 }
struct Sign { count: u32, a: f32, b: f32, none: f32 }
@group(0) @binding(0) var<uniform> many: vec4u;
@group(0) @binding(1) var<storage, read> image: array<f32>;
@group(0) @binding(2) var<storage, read> spots: array<Spot>;
@group(0) @binding(3) var<storage, read_write> signs: array<Sign>;
@group(0) @binding(4) var<storage, read_write> codes: array<u32>;
const TURN = 6.283185307179586;
const BINS = 36;
var<private> bins: array<f32, 36>;
var<private> soft: array<f32, 36>;
/** Los mismos números que en align-features.js, para que salgan los mismos giros. */
fn direction(y: f32, x: f32) -> f32 {
  let ax = abs(x); let ay = abs(y);
  let big = max(ax, ay);
  if (big == 0.0) { return 0.0; }
  let a = min(ax, ay) / big;
  let s = a * a;
  var q = ((-0.0464964749 * s + 0.15931422) * s - 0.327622764) * s * a + a;
  if (ay > ax) { q = TURN / 4.0 - q; }
  if (x < 0.0) { q = TURN / 2.0 - q; }
  return select(q, -q, y < 0.0);
}
fn slope(s: Spot, p: i32, q: i32) -> vec2f {
  let i = s.start + u32(q * s.w + p);
  return vec2f(image[i + 1u] - image[i - 1u], image[i + u32(s.w)] - image[i - u32(s.w)]);
}
@compute @workgroup_size(16) fn turns(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= many.x) { return; }
  let s = spots[id.x];
  let wide = 1.5 * s.sigma;
  let r = i32(floor(3.0 * wide + 0.5));
  for (var i = 0; i < BINS; i++) { bins[i] = 0.0; }
  for (var v = -r; v <= r; v++) {
    let q = s.y + v;
    if (q < 1 || q >= s.h - 1) { continue; }
    for (var u = -r; u <= r; u++) {
      let p = s.x + u;
      if (p < 1 || p >= s.w - 1) { continue; }
      let d = slope(s, p, q);
      let bin = i32(floor(direction(d.y, d.x) / TURN * f32(BINS) + f32(BINS) + 0.5)) % BINS;
      bins[bin] += length(d) * exp(-f32(u * u + v * v) / (2.0 * wide * wide));
    }
  }
  for (var turn = 0; turn < 2; turn++) {
    for (var i = 0; i < BINS; i++) { soft[i] = (bins[(i + BINS - 1) % BINS] + bins[i] * 2.0 + bins[(i + 1) % BINS]) / 4.0; }
    bins = soft;
  }
  var top = 0.0;
  for (var i = 0; i < BINS; i++) { top = max(top, bins[i]); }
  // Los dos giros más fuertes.
  var first = vec2f(-1.0, 0.0);
  var second = vec2f(-1.0, 0.0);
  for (var i = 0; i < BINS; i++) {
    let a = bins[(i + BINS - 1) % BINS]; let b = bins[i]; let c = bins[(i + 1) % BINS];
    if (b > a && b >= c && b >= 0.8 * top) {
      let one = vec2f(b, (f32(i) + 0.5 * (a - c) / (a - 2.0 * b + c)) / f32(BINS) * TURN);
      if (one.x > first.x) { second = first; first = one; } else if (one.x > second.x) { second = one; }
    }
  }
  signs[id.x] = Sign(select(0u, 1u, first.x >= 0.0) + select(0u, 1u, second.x >= 0.0), first.y, second.y, 0.0);
}
// En la memoria del grupo: la de cada uno por su lado es mucho más lenta para sumar aquí y allá.
var<workgroup> cells: array<f32, 2592>;
@compute @workgroup_size(8) fn write(@builtin(global_invocation_id) id: vec3u, @builtin(local_invocation_index) lane: u32) {
  let mine = i32(lane) * 324;
  let n = id.x >> 1u;
  let two = id.x & 1u;
  if (n >= many.x || two >= signs[n].count) { return; }
  let s = spots[n];
  let angle = select(signs[n].a, signs[n].b, two == 1u);
  let cell = 3.0 * s.sigma;
  let r = min(i32(floor(cell * 1.4142135623730951 * 2.5 + 0.5)), 60);
  let cs = cos(angle) / cell; let sn = sin(angle) / cell;
  let center = vec2f(s.ox, s.oy);
  let mid = vec2i(floor(center + 0.5));
  for (var i = 0; i < 324; i++) { cells[mine + i] = 0.0; }
  // La foto ya está desenfocada: con uno de cada dos píxeles sale casi la misma firma.
  for (var v = -r; v <= r; v += 2) {
    let q = s.y + mid.y + v;
    if (q < 1 || q >= s.h - 1) { continue; }
    for (var u = -r; u <= r; u += 2) {
      let p = s.x + mid.x + u;
      if (p < 1 || p >= s.w - 1) { continue; }
      let e = vec2f(f32(mid.x + u), f32(mid.y + v)) - center;
      let a = cs * e.x + sn * e.y;
      let b = cs * e.y - sn * e.x;
      let c = vec2f(a, b) + 1.5;
      if (any(c <= vec2f(-1.0)) || any(c >= vec2f(4.0))) { continue; }
      let d = slope(s, p, q);
      let m = length(d) * exp(-(a * a + b * b) / 8.0);
      var o = (direction(d.y, d.x) - angle) / TURN * 8.0;
      o -= floor(o / 8.0) * 8.0;
      if (o >= 8.0) { o = 0.0; }
      let i = vec2i(c + 1.0);
      let t = c + 1.0 - vec2f(i);
      let io = i32(o);
      let to = o - f32(io);
      let base = (i.y * 6 + i.x) * 9 + io;
      let m00 = m * (1.0 - t.y) * (1.0 - t.x); let m01 = m * (1.0 - t.y) * t.x;
      let m10 = m * t.y * (1.0 - t.x); let m11 = m * t.y * t.x;
      cells[mine + base] += m00 * (1.0 - to); cells[mine + base + 1] += m00 * to;
      cells[mine + base + 9] += m01 * (1.0 - to); cells[mine + base + 10] += m01 * to;
      cells[mine + base + 54] += m10 * (1.0 - to); cells[mine + base + 55] += m10 * to;
      cells[mine + base + 63] += m11 * (1.0 - to); cells[mine + base + 64] += m11 * to;
    }
  }
  var norm = 0.0;
  for (var j = 0; j < 16; j++) {
    let base = (((j >> 2) + 1) * 6 + (j & 3) + 1) * 9;
    cells[mine + base] += cells[mine + base + 8];
    for (var o = 0; o < 8; o++) { norm += cells[mine + base + o] * cells[mine + base + o]; }
  }
  let cap = 0.2 * sqrt(norm);
  var sum = 1e-9;
  for (var k = 0; k < 128; k++) { sum += min(cap, cells[mine + (((k >> 5) + 1) * 6 + ((k >> 3) & 3) + 1) * 9 + (k & 7)]); }
  for (var word = 0; word < 32; word++) {
    var out = 0u;
    for (var b = 0; b < 4; b++) {
      let k = word * 4 + b;
      let value = min(cap, cells[mine + (((k >> 5) + 1) * 6 + ((k >> 3) & 3) + 1) * 9 + (k & 7)]);
      out |= min(255u, u32(floor(512.0 * sqrt(value / sum) + 0.5))) << (8u * u32(b));
    }
    codes[id.x * 32u + u32(word)] = out;
  }
}
`;

/** La foto inclinada vista desde arriba, como lookDown de align.js. */
const LENS = /* wgsl */ `
/** Dónde cae en la foto un punto dado en los ejes de la cámara, y si de verdad se ve. */
fn seen(d: vec3f, lens: array<vec4f, 2>) -> vec3f {
  if (!(d.z > 0.1)) { return vec3f(0.0); }
  let p = d.xy / d.z;
  let r = dot(p, p);
  let k1 = lens[0].w; let k2 = lens[1].x; let p1 = lens[1].y; let p2 = lens[1].z;
  if (1.0 + r * (3.0 * k1 + 5.0 * r * k2) <= 0.0) { return vec3f(0.0); }
  let e = 1.0 + r * (k1 + r * k2);
  return vec3f(lens[0].x * (p.x * e + 2.0 * p1 * p.x * p.y + p2 * (r + 2.0 * p.x * p.x)) + lens[0].y,
    lens[0].x * (p.y * e + p1 * (r + 2.0 * p.y * p.y) + 2.0 * p2 * p.x * p.y) + lens[0].z, 1.0);
}
`;
const WARP = LENS + /* wgsl */ `
struct Warp { size: vec2i, whole: vec2i, plain: vec4f, toward: vec4f, lens: array<vec4f, 2>, rows: array<vec4f, 3> }
@group(0) @binding(0) var<uniform> job: Warp;
@group(0) @binding(1) var<storage, read_write> image: array<f32>;
@group(0) @binding(2) var<storage, read> bytes: array<u32>;
fn gray(x: i32, y: i32) -> f32 {
  let i = u32(y * job.whole.x + x);
  return f32((bytes[i >> 2u] >> (8u * (i & 3u))) & 255u);
}
@compute @workgroup_size(8, 8) fn warp(@builtin(global_invocation_id) id: vec3u) {
  let p = vec2i(id.xy);
  if (any(p >= job.size)) { return; }
  var out = 0.0;
  let q = (vec2f(p) + 0.5 - job.plain.yz) / job.plain.x;
  if (dot(q, q) <= job.toward.z * job.toward.z) {
    let d = vec3f(q.x * job.toward.y - q.y * job.toward.x, -q.x * job.toward.x - q.y * job.toward.y, -1.0);
    let at = seen(vec3f(dot(job.rows[0].xyz, d), dot(job.rows[1].xyz, d), dot(job.rows[2].xyz, d)), job.lens);
    let u = at.xy - 0.5;
    let c = vec2i(floor(u));
    if (at.z > 0.0 && all(c >= vec2i(0)) && all(c < job.whole - 1)) {
      let t = u - floor(u);
      out = floor(mix(mix(gray(c.x, c.y), gray(c.x + 1, c.y), t.x), mix(gray(c.x, c.y + 1), gray(c.x + 1, c.y + 1), t.x), t.y) + 0.5);
    }
  }
  image[p.y * job.size.x + p.x] = out;
}
`;

const LIKE = /* wgsl */ `
struct Pair { best: i32, first: u32, second: u32, none: u32 }
@group(0) @binding(0) var<uniform> many: vec4u;
@group(0) @binding(1) var<storage, read> a: array<vec4u>;
@group(0) @binding(2) var<storage, read> b: array<vec4u>;
@group(0) @binding(3) var<storage, read_write> pairs: array<Pair>;
@compute @workgroup_size(16) fn like(@builtin(global_invocation_id) id: vec3u) {
  let n = many.z + id.x;
  if (n >= many.x) { return; }
  var mine: array<vec4u, 8>;
  for (var k = 0u; k < 8u; k++) { mine[k] = a[n * 8u + k]; }
  var out = Pair(-1, 0u, 0u, 0u);
  for (var j = 0u; j < many.y; j++) {
    var sum = 0u;
    for (var k = 0u; k < 8u; k++) {
      let p = mine[k]; let q = b[j * 8u + k];
      sum += dot4U8Packed(p.x, q.x) + dot4U8Packed(p.y, q.y) + dot4U8Packed(p.z, q.z) + dot4U8Packed(p.w, q.w);
    }
    if (sum > out.first) { out.second = out.first; out.first = sum; out.best = i32(j); } else if (sum > out.second) { out.second = sum; }
  }
  pairs[n] = out;
}
`;

/** De a cuántos puntos seguidos se descartan juntos al comparar dos fotos. */
const BUNCH = 16;
/**
 * Los `limit` puntos más fuertes, bien repartidos por la foto, como spread de align-features.js pero sin hacer un objeto de cada uno:
 * son miles por foto, y este hilo atiende a todos. `ints` y `floats` son la misma lista, de a 8 números por punto. Da sus lugares.
 */
export function strongest(ints, floats, n, width, height, limit) {
  const [nx, ny] = [12, 9];
  const bits = new Uint32Array(floats.buffer, floats.byteOffset, n * 8);
  // El más fuerte primero: en un solo número van la fuerza, que en bits se ordena igual, y el lugar.
  const keys = new Float64Array(n);
  for (let i = 0; i < n; i += 1) keys[i] = (4294967295 - bits[i * 8 + 6]) * ROOM + i;
  keys.sort();
  const order = Uint32Array.from(keys, (k) => k % ROOM);
  // La tarjeta los apunta en cualquier orden: entre los igual de fuertes manda el sitio, para que salga lo mismo cada vez.
  const before = (p, q) => ints[p * 8 + 2] - ints[q * 8 + 2] || ints[p * 8 + 1] - ints[q * 8 + 1] || ints[p * 8] - ints[q * 8];
  for (let i = 1; i < n; i += 1) {
    for (let k = i; k > 0 && bits[order[k] * 8 + 6] === bits[order[k - 1] * 8 + 6] && before(order[k], order[k - 1]) < 0; k -= 1) [order[k], order[k - 1]] = [order[k - 1], order[k]];
  }
  const box = new Uint8Array(n);
  const count = new Uint32Array(nx * ny);
  for (let i = 0; i < n; i += 1) {
    const scale = 2 ** (ints[i * 8 + 2] >> 2);
    const x = (ints[i * 8] + floats[i * 8 + 3]) * scale + 0.5;
    const y = (ints[i * 8 + 1] + floats[i * 8 + 4]) * scale + 0.5;
    box[i] = Math.min(ny - 1, Math.floor((y / height) * ny)) * nx + Math.min(nx - 1, Math.floor((x / width) * nx));
    count[box[i]] += 1;
  }
  // A cada zona le toca lo mismo, y lo que no usan las vacías se lo reparten las demás.
  const from = new Int32Array(nx * ny).fill(-1);
  const room = new Uint32Array(nx * ny);
  let total = 0;
  Array.from(count, (_, b) => b).sort((a, b) => count[a] - count[b]).forEach((b, i) => {
    room[b] = Math.min(count[b], Math.max(0, Math.ceil((limit - total) / (nx * ny - i))));
    from[b] = total;
    total += room[b];
  });
  const out = new Uint32Array(total);
  const put = new Uint32Array(nx * ny);
  for (const i of order) if (put[box[i]] < room[box[i]]) out[from[box[i]] + put[box[i]]++] = i;
  return out;
}

/**
 * Los puntos de una foto, de lo que da la tarjeta: {count, x, y, size, angle, code}, como findFeatures. Uno puede salir dos veces, con
 * dos giros.
 */
export function gathered({ x, y, size, signs }) {
  const m = x.length;
  const [counts, angles, code] = [new Uint32Array(signs, 0, m * 4), new Float32Array(signs, 0, m * 4), new Uint8Array(signs, m * 16)];
  let count = 0;
  for (let i = 0; i < m; i += 1) count += counts[i * 4];
  const out = { count, x: new Float32Array(count), y: new Float32Array(count), size: new Float32Array(count), angle: new Float32Array(count), code: new Uint8Array(count * 128) };
  for (let i = 0, at = 0; i < m; i += 1) {
    for (let t = 0; t < counts[i * 4]; t += 1, at += 1) {
      out.x[at] = x[i];
      out.y[at] = y[i];
      out.size[at] = size[i];
      out.angle[at] = angles[i * 4 + 1 + t];
      out.code.set(code.subarray((i * 2 + t) * 128, (i * 2 + t + 1) * 128), at * 128);
    }
  }
  return out;
}

/** Los puntos de una foto como los guarda la tarjeta (keep). */
export function packed(features) {
  const { count, x, y, size, angle, code } = features;
  const spots = new Float32Array(count * 4);
  for (let i = 0; i < count; i += 1) {
    spots[i * 4] = x[i];
    spots[i * 4 + 1] = y[i];
    spots[i * 4 + 2] = size[i];
    spots[i * 4 + 3] = angle[i];
  }
  return { count, spots, code: code.length === count * 128 ? code : code.slice(0, count * 128), bunches: bunchesOf(features) };
}

/**
 * Dónde queda cada montón de BUNCH puntos seguidos: su centro, lo que hay hasta el más lejano (con un poco de más, por el redondeo) y el
 * tamaño del menor y del mayor. De a 8 números, como los lee la tarjeta.
 */
export function bunchesOf({ count, x, y, size }) {
  const out = new Float32Array(Math.ceil(count / BUNCH) * 8);
  for (let from = 0, at = 0; from < count; from += BUNCH, at += 8) {
    const to = Math.min(count, from + BUNCH);
    let [x0, x1, y0, y1, small, large] = [Infinity, -Infinity, Infinity, -Infinity, Infinity, -Infinity];
    for (let i = from; i < to; i += 1) {
      x0 = Math.min(x0, x[i]);
      x1 = Math.max(x1, x[i]);
      y0 = Math.min(y0, y[i]);
      y1 = Math.max(y1, y[i]);
      small = Math.min(small, size[i]);
      large = Math.max(large, size[i]);
    }
    const [u, v] = [(x0 + x1) / 2, (y0 + y1) / 2];
    let reach = 0;
    for (let i = from; i < to; i += 1) reach = Math.max(reach, Math.hypot(x[i] - u, y[i] - v));
    out.set([u, v, reach * 1.001 + 0.5, small, large], at);
  }
  return out;
}

/** El mejor parecido de cada punto cerca de donde debería salir según las poses, como `best` de align.js. */
const PAIR = LENS + /* wgsl */ `
struct Side { place: vec4f, lens: array<vec4f, 2>, rows: array<vec4f, 3> }
struct Pair { a: Side, b: Side, band: f32, low: f32, high: f32, turn: f32, ratio: f32, turned: u32, every: u32, count: u32, others: u32, goal: u32, none0: u32, none1: u32 }
struct Point { x: f32, y: f32, size: f32, angle: f32 }
struct Bunch { x: f32, y: f32, reach: f32, small: f32, large: f32, none0: f32, none1: f32, none2: f32 }
@group(0) @binding(0) var<uniform> job: Pair;
@group(0) @binding(1) var<storage, read> a: array<Point>;
@group(0) @binding(2) var<storage, read> aCode: array<vec4u>;
@group(0) @binding(3) var<storage, read> b: array<Point>;
@group(0) @binding(4) var<storage, read> bCode: array<vec4u>;
@group(0) @binding(5) var<storage, read_write> chosen: array<i32>;
@group(0) @binding(6) var<storage, read_write> only: array<atomic<u32>>;
@group(0) @binding(7) var<storage, read> bunches: array<Bunch>;
const TURN = 6.283185307179586;
fn ray(u: f32, v: f32, lens: array<vec4f, 2>) -> vec2f {
  let k1 = lens[0].w; let k2 = lens[1].x; let p1 = lens[1].y; let p2 = lens[1].z;
  let g = vec2f(u - lens[0].y, v - lens[0].z) / lens[0].x;
  var p = g;
  for (var i = 0; i < 6; i++) {
    let r = dot(p, p);
    let e = 1.0 + r * (k1 + r * k2);
    p = vec2f(g.x - 2.0 * p1 * p.x * p.y - p2 * (r + 2.0 * p.x * p.x), g.y - p1 * (r + 2.0 * p.y * p.y) - 2.0 * p2 * p.x * p.y) / e;
  }
  return p;
}
fn far(q: vec3f) -> vec3f {
  let d = q - job.b.place.xyz;
  return seen(vec3f(dot(job.b.rows[0].xyz, d), dot(job.b.rows[1].xyz, d), dot(job.b.rows[2].xyz, d)), job.b.lens);
}
fn alike(i: u32, j: u32) -> u32 {
  var sum = 0u;
  for (var k = 0u; k < 8u; k++) {
    let p = aCode[i * 8u + k]; let q = bCode[j * 8u + k];
    sum += dot4U8Packed(p.x, q.x) + dot4U8Packed(p.y, q.y) + dot4U8Packed(p.z, q.z) + dot4U8Packed(p.w, q.w);
  }
  return sum;
}
// Los que caen cerca se apuntan y se comparan después, todos seguidos: así los que la tarjeta atiende a la vez no se esperan unos a
// otros.
const QUEUE = 256u;
var<private> queue: array<u32, 256>;
var<private> queued: u32;
var<private> first: u32;
var<private> second: u32;
var<private> who: i32;
var<private> place: vec2f;
fn weigh(i: u32) {
  for (var k = 0u; k < queued; k++) {
    let j = queue[k];
    let sum = alike(i, j);
    if (sum <= second) { continue; }
    let o = vec2f(b[j].x, b[j].y);
    let apart = who < 0 || abs(place.x - o.x) + abs(place.y - o.y) > 2.0;
    if (sum > first) {
      if (apart) { second = first; }
      first = sum;
      who = i32(j);
      place = o;
    } else if (apart) { second = sum; }
  }
  queued = 0u;
}
fn search(i: u32) -> i32 {
  let mine = a[i];
  let r = ray(mine.x, mine.y, job.a.lens);
  let d = job.a.rows[0].xyz * r.x + job.a.rows[1].xyz * r.y + job.a.rows[2].xyz;
  let eye = job.a.place.xyz;
  var end = 200.0;
  var near = 1000.0;
  if (d.z < -0.02) { end = min((job.low - eye.z) / d.z, 200.0); near = (job.high - eye.z) / d.z; }
  near = min(max(1.5, near), end * 0.98);
  let p = far(eye + d * end);
  if (p.z == 0.0) { return -1; }
  var q = far(eye + d * near);
  for (var n = 0; n < 60 && q.z == 0.0 && near < end * 0.98; n++) {
    near = min(near * 1.2, end * 0.98);
    q = far(eye + d * near);
  }
  if (q.z == 0.0) { return -1; }
  let ahead = job.b.rows[2].xyz;
  let deep = vec2f(dot(d * end + eye - job.b.place.xyz, ahead) / end, dot(d * near + eye - job.b.place.xyz, ahead) / near) * job.a.lens[0].x / job.b.lens[0].x;
  let grow = 1.0 / deep;
  let small = min(grow.x, grow.y) / 1.8 * mine.size;
  let large = max(grow.x, grow.y) * 1.8 * mine.size;
  let s = q.xy - p.xy;
  let long = length(s);
  first = 0u;
  second = 0u;
  who = -1;
  queued = 0u;
  for (var head = 0u; head < job.others; head += ${BUNCH}u) {
    // Los puntos vienen por zonas de la foto: si el montón entero queda lejos, no hay que mirarlos uno a uno.
    let g = bunches[head / ${BUNCH}u];
    if (g.small > large || g.large < small) { continue; }
    let m = vec2f(g.x, g.y) - p.xy;
    let near = m - select(0.0, clamp(dot(m, s) / (long * long), 0.0, 1.0), long > 1.0) * s;
    if (dot(near, near) > (job.band + g.reach) * (job.band + g.reach)) { continue; }
    for (var j = head; j < min(head + ${BUNCH}u, job.others); j++) {
      let o = b[j];
      if (o.size > large || o.size < small) { continue; }
      if (job.turned == 1u) {
        let e = o.angle - mine.angle - job.turn;
        if (abs(e - round(e / TURN) * TURN) > 0.6) { continue; }
      }
      let e = vec2f(o.x, o.y) - p.xy;
      let t = select(0.0, clamp(dot(e, s) / (long * long), 0.0, 1.0), long > 1.0);
      let off = e - t * s;
      if (dot(off, off) > job.band * job.band) { continue; }
      queue[queued] = j;
      queued++;
      if (queued == QUEUE) { weigh(i); }
    }
  }
  weigh(i);
  let away = 262144.0 - f32(min(first, 262144u));
  if (who >= 0 && away < 262144.0 * 0.3 && away < job.ratio * job.ratio * (262144.0 - f32(second))) { return who; }
  return -1;
}
/** Con every en 0 solo se buscan los que alguien escogió. */
@compute @workgroup_size(16) fn choose(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= job.count) { return; }
  var who = -1;
  if (job.every == 1u || atomicLoad(&only[i]) == 1u) { who = search(i); }
  chosen[job.goal + i] = who;
  if (job.every == 1u && who >= 0) { atomicStore(&only[who], 1u); }
}
`;

function kernel(sigma) {
  const r = Math.max(1, Math.ceil(sigma * 3.2));
  const k = new Float32Array(16);
  let sum = 0;
  for (let i = 0; i <= r; i += 1) {
    k[i] = Math.exp((-i * i) / (2 * sigma * sigma));
    sum += i ? 2 * k[i] : k[i];
  }
  return { r, k: k.map((v) => v / sum) };
}

/** Los tamaños de cada octava de una foto y dónde empieza cada una en la memoria de la tarjeta. */
function octavesOf(width, height) {
  const list = [];
  let [w, h, from] = [width, height, 0];
  while (list.length < OCTAVES && Math.min(w, h) > 60) {
    list.push({ w, h, from });
    from += w * h * (LAYERS + 3);
    [w, h] = [w >> 1, h >> 1];
  }
  return { list, room: from };
}

/** Un turno para cada puesto libre: `use(trabajo)` espera a que haya uno y se lo pasa. */
function seats(list) {
  const free = [...list];
  const waiting = [];
  return async (work) => {
    const seat = free.pop() ?? (await new Promise((ok) => waiting.push(ok)));
    try {
      return await work(seat);
    } finally {
      const next = waiting.shift();
      if (next) next(seat);
      else free.push(seat);
    }
  };
}

/**
 * Abre la tarjeta gráfica, o da null si no hay. Lo que da:
 * - find(gris, ancho, alto, {limit}): los puntos de la foto, para `gathered`. warped(gris, ancho, alto, warp, {limit}): los de su
 *   vista desde arriba, con el `warp` de lookDown.
 * - lookAlikes(a, b): como el de align-locate.js.
 * - keep(clave, packed(puntos)): los deja en la tarjeta para match(clave, clave, {a, b, band, low, high, turn}), que da {go, back}.
 * - drop(): los suelta. close().
 */
export async function openFinder(gpu = globalThis.navigator?.gpu) {
  const adapter = await gpu?.requestAdapter({ powerPreference: "high-performance" });
  if (!adapter || adapter.info?.isFallbackAdapter) return null;
  const { maxStorageBufferBindingSize, maxBufferSize } = adapter.limits;
  const device = await adapter.requestDevice({ requiredLimits: { maxStorageBufferBindingSize, maxBufferSize } });
  let gone = null;
  device.lost.then(({ message }) => (gone = new Error(message || "La tarjeta gráfica se desconectó.")));
  // Si no le cabe algo sigue como si nada, con resultados que no sirven: desde ahí ya no se usa.
  device.addEventListener("uncapturederror", ({ error }) => (gone ??= new Error(error.message)));
  const make = async (code, names) => {
    const module = device.createShaderModule({ code });
    const wrong = (await module.getCompilationInfo()).messages.filter((m) => m.type === "error");
    if (wrong.length) throw new Error(wrong.map((m) => `${m.lineNum}: ${m.message}`).join("\n"));
    return Object.fromEntries(await Promise.all(names.map(async (entryPoint) => [entryPoint, await device.createComputePipelineAsync({ layout: "auto", compute: { module, entryPoint } })])));
  };
  const [blurs, { warp }, { peaks }, signs, { like }, { choose }] = await Promise.all([
    make(BLUR, ["unpack", "rows", "columns", "half"]),
    make(WARP, ["warp"]),
    make(PEAKS, ["peaks"]),
    make(SIGNS, ["turns", "write"]),
    make(LIKE, ["like"]),
    make(PAIR, ["choose"]),
  ]);
  const { STORAGE, COPY_DST, COPY_SRC, UNIFORM, MAP_READ } = GPUBufferUsage;
  /** Los números de cada paso van seguidos en un solo bloque, cada 256 bytes. */
  const SLOT = 256;
  const block = (size, usage) => device.createBuffer({ size: Math.max(256, Math.ceil(size / 256) * 256), usage });
  const group = (pipeline, ...entries) =>
    device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: entries.map((e, binding) => ({ binding, resource: e.buffer ? e : { buffer: e } })) });

  /** Un puesto de trabajo: sus bloques de memoria se guardan de un trabajo al otro. */
  function lane() {
    const kept = new Map();
    const buffer = (name, size, usage) => {
      let now = kept.get(name);
      if (now?.size >= size) return now;
      now?.destroy();
      now = block(size, usage);
      kept.set(name, now);
      return now;
    };
    async function read(name, sources) {
      const size = sources.reduce((s, [, bytes]) => s + bytes, 0);
      const to = buffer(name, size, MAP_READ | COPY_DST);
      const encoder = device.createCommandEncoder();
      let at = 0;
      for (const [from, bytes] of sources) {
        encoder.copyBufferToBuffer(from, 0, to, at, bytes);
        at += bytes;
      }
      device.queue.submit([encoder.finish()]);
      await to.mapAsync(GPUMapMode.READ, 0, size);
      const out = to.getMappedRange(0, size).slice(0);
      to.unmap();
      return out;
    }
    return { buffer, read };
  }
  const turn = { find: seats(Array.from({ length: LANES.find }, lane)), pairs: seats(Array.from({ length: LANES.pairs }, lane)) };

  /** Los puntos de la foto en gris o, con `view`, los de su vista desde arriba. */
  async function search({ buffer, read }, gray, wide, tall, view, { limit = 4000, least = 1.7 / LAYERS } = {}) {
    const [width, height] = view ? [view.width, view.height] : [wide, tall];
    const { list: octaves, room } = octavesOf(width, height);
    const image = buffer("image", (room + width * height) * 4, STORAGE);
    const aside = room;
    const bytes = buffer("bytes", gray.length + 4, STORAGE | COPY_DST);
    const found = buffer("found", 16 + ROOM * 32, STORAGE | COPY_DST | COPY_SRC);
    const whole = gray.length % 4 ? new Uint8Array(Math.ceil(gray.length / 4) * 4) : gray;
    if (whole !== gray) whole.set(gray);
    device.queue.writeBuffer(bytes, 0, whole);
    device.queue.writeBuffer(found, 0, new Uint32Array(4));
    // Primero la lista de pasos, para escribir sus números de una vez.
    const steps = [];
    const groups = (w, h, layers = 1) => [Math.ceil(w / 8), Math.ceil(h / 8), layers];
    const blurOf = (o, from, to, sigma) => {
      const { r, k } = kernel(sigma);
      for (const name of ["rows", "columns"]) steps.push({ pipeline: blurs[name], ints: [o.w, o.h, from, aside, to, r, 0], k, size: groups(o.w, o.h) });
    };
    const step = 2 ** (1 / LAYERS);
    octaves.forEach((o, n) => {
      const area = o.w * o.h;
      if (!n) {
        if (view) steps.push({ pipeline: warp, third: bytes, view, size: groups(o.w, o.h) });
        else steps.push({ pipeline: blurs.unpack, third: bytes, ints: [o.w, o.h, 0, 0, o.from, 0, 0], size: groups(o.w, o.h) });
        blurOf(o, o.from, o.from, Math.sqrt(SIGMA ** 2 - 0.5 ** 2));
      } else {
        const up = octaves[n - 1];
        steps.push({ pipeline: blurs.half, ints: [o.w, o.h, up.from + LAYERS * up.w * up.h, 0, o.from, up.w, 0], size: groups(o.w, o.h) });
      }
      for (let i = 1; i < LAYERS + 3; i += 1) blurOf(o, o.from + (i - 1) * area, o.from + i * area, SIGMA * step ** (i - 1) * Math.sqrt(step ** 2 - 1));
      steps.push({ pipeline: peaks, third: found, ints: [o.w, o.h, o.from, 0, 0, 0, n], size: groups(o.w - 16, o.h - 16, LAYERS) });
    });
    const numbers = new ArrayBuffer(steps.length * SLOT);
    steps.forEach(({ ints, k, view: v }, i) => {
      if (v) {
        new Int32Array(numbers, i * SLOT, 4).set([v.width, v.height, wide, tall]);
        const f = new Float32Array(numbers, i * SLOT + 16, 28);
        f.set(v.plain.slice(0, 3));
        f.set([...v.toward, v.most], 4);
        f.set(v.lens, 8);
        for (let row = 0; row < 3; row += 1) f.set(v.R.slice(row * 3, row * 3 + 3), 16 + row * 4);
        return;
      }
      new Int32Array(numbers, i * SLOT, 7).set(ints);
      new Float32Array(numbers, i * SLOT + 28, 1)[0] = least;
      if (k) new Float32Array(numbers, i * SLOT + 32, 16).set(k);
    });
    const jobs = buffer("jobs", numbers.byteLength, UNIFORM | COPY_DST);
    device.queue.writeBuffer(jobs, 0, numbers);
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    steps.forEach(({ pipeline, third, view: v, size }, i) => {
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, group(pipeline, { buffer: jobs, offset: i * SLOT, size: v ? 128 : 96 }, image, ...(third ? [third] : [])));
      pass.dispatchWorkgroups(...size);
    });
    pass.end();
    device.queue.submit([encoder.finish()]);
    // Casi siempre caben en lo que se trae de una vez: preguntar primero cuántos son es otra vuelta a la tarjeta.
    let list = await read("list", [[found, 16 + USUAL * 32]]);
    const n = Math.min(new Uint32Array(list, 0, 1)[0], ROOM);
    if (!n) return { x: new Float32Array(0), y: new Float32Array(0), size: new Float32Array(0), signs: new ArrayBuffer(0) };
    if (n > USUAL) list = await read("list", [[found, 16 + n * 32]]);
    const [ints, floats] = [new Int32Array(list, 16, n * 8), new Float32Array(list, 16, n * 8)];
    const chosen = strongest(ints, floats, n, width, height, limit);
    const m = chosen.length;
    const spots = buffer("spots", m * 32, STORAGE | COPY_DST);
    const told = new ArrayBuffer(m * 32);
    const [si, sf] = [new Int32Array(told), new Float32Array(told)];
    const [x, y, size] = [new Float32Array(m), new Float32Array(m), new Float32Array(m)];
    for (let i = 0; i < m; i += 1) {
      const at = chosen[i] * 8;
      const [px, py, place, ox, oy] = [ints[at], ints[at + 1], ints[at + 2], floats[at + 3], floats[at + 4]];
      const o = octaves[place >> 2];
      const scale = 2 ** (place >> 2);
      const sigma = SIGMA * step ** ((place & 3) + floats[at + 5]);
      si[i * 8] = px;
      si[i * 8 + 1] = py;
      si[i * 8 + 2] = o.from + (place & 3) * o.w * o.h;
      si[i * 8 + 3] = o.w;
      si[i * 8 + 4] = o.h;
      sf[i * 8 + 5] = sigma;
      sf[i * 8 + 6] = ox;
      sf[i * 8 + 7] = oy;
      x[i] = (px + ox) * scale + 0.5;
      y[i] = (py + oy) * scale + 0.5;
      size[i] = sigma * scale;
    }
    device.queue.writeBuffer(spots, 0, told);
    const many = buffer("many", 16, UNIFORM | COPY_DST);
    device.queue.writeBuffer(many, 0, Uint32Array.of(m, 0, 0, 0));
    const sign = buffer("sign", m * 16, STORAGE | COPY_SRC);
    const codes = buffer("codes", m * 256, STORAGE | COPY_SRC);
    const second = device.createCommandEncoder();
    const go = second.beginComputePass();
    go.setPipeline(signs.turns);
    go.setBindGroup(0, group(signs.turns, many, image, spots, sign));
    go.dispatchWorkgroups(Math.ceil(m / 16));
    go.setPipeline(signs.write);
    go.setBindGroup(0, group(signs.write, many, image, spots, sign, codes));
    go.dispatchWorkgroups(Math.ceil(m / 4));
    go.end();
    device.queue.submit([second.finish()]);
    return { x, y, size, signs: await read("signs", [[sign, m * 16], [codes, m * 256]]) };
  }

  async function resemble({ buffer, read }, a, b, ratio) {
    if (!a.count || !b.count) return [];
    const [p, q] = [buffer("mine", a.count * 128, STORAGE | COPY_DST), buffer("others", b.count * 128, STORAGE | COPY_DST)];
    device.queue.writeBuffer(p, 0, a.code, 0, a.count * 128);
    device.queue.writeBuffer(q, 0, b.code, 0, b.count * 128);
    const pairs = buffer("pairs", a.count * 16, STORAGE | COPY_SRC);
    const batches = Math.ceil(a.count / BATCH);
    const jobs = buffer("batches", batches * SLOT, UNIFORM | COPY_DST);
    for (let i = 0; i < batches; i += 1) {
      device.queue.writeBuffer(jobs, i * SLOT, Uint32Array.of(a.count, b.count, i * BATCH, 0));
      const encoder = device.createCommandEncoder();
      const pass = encoder.beginComputePass();
      pass.setPipeline(like);
      pass.setBindGroup(0, group(like, { buffer: jobs, offset: i * SLOT, size: 16 }, p, q, pairs));
      pass.dispatchWorkgroups(BATCH / 16);
      pass.end();
      device.queue.submit([encoder.finish()]);
    }
    const got = new Int32Array(await read("alike", [[pairs, a.count * 16]]));
    const out = [];
    for (let i = 0; i < a.count; i += 1) {
      const [best, first, second] = [got[i * 4], got[i * 4 + 1], got[i * 4 + 2]];
      const away = Math.max(0, 262144 - first);
      if (best >= 0 && away < 262144 * 0.3 && away < ratio * ratio * (262144 - second)) out.push([i, best]);
    }
    return out;
  }

  const held = new Map();
  function keep(key, { count, spots, code, bunches }) {
    const list = [spots, code, bunches].map((data) => {
      const to = block(data.byteLength, STORAGE | COPY_DST);
      device.queue.writeBuffer(to, 0, data);
      return to;
    });
    for (const old of held.get(key)?.list ?? []) old.destroy();
    held.set(key, { count, list });
  }

  async function pair({ buffer, read }, one, two, { a, b, band, low, high, turn: angle, ratio = 0.85 }) {
    const [p, q] = [held.get(one), held.get(two)];
    if (!p || !q) throw new Error("La tarjeta no tiene los puntos de esa foto.");
    const [n, m] = [p.count, q.count];
    if (!n || !m) return { go: new Int32Array(n).fill(-1), back: new Int32Array(m).fill(-1) };
    const chosen = buffer("chosen", (n + m) * 4, STORAGE | COPY_SRC);
    const only = buffer("only", Math.max(n, m) * 4, STORAGE | COPY_DST);
    const jobs = buffer("sides", 2 * 512, UNIFORM | COPY_DST);
    const numbers = new ArrayBuffer(1024);
    [[a, b, 1], [b, a, -1]].forEach(([mine, other, sign], i) => {
      const f = new Float32Array(numbers, i * 512, 72);
      const u = new Uint32Array(numbers, i * 512, 72);
      [mine, other].forEach(({ pose, lens }, side) => {
        const at = side * 24;
        f.set(pose.C, at);
        f.set(lens, at + 4);
        for (let row = 0; row < 3; row += 1) f.set(Array.from(pose.R).slice(row * 3, row * 3 + 3), at + 12 + row * 4);
      });
      f.set([band, low, Number.isFinite(high) ? high : 1e9, (angle ?? 0) * sign, ratio], 48);
      u.set([angle === null ? 0 : 1, i ? 0 : 1, i ? m : n, i ? n : m, i ? n : 0], 53);
    });
    device.queue.writeBuffer(jobs, 0, numbers);
    const encoder = device.createCommandEncoder();
    encoder.clearBuffer(only);
    const pass = encoder.beginComputePass();
    pass.setPipeline(choose);
    [[p, q, n], [q, p, m]].forEach(([mine, other, count], i) => {
      pass.setBindGroup(0, group(choose, { buffer: jobs, offset: i * 512, size: 256 }, ...mine.list.slice(0, 2), ...other.list.slice(0, 2), chosen, only, other.list[2]));
      pass.dispatchWorkgroups(Math.ceil(count / 16));
    });
    pass.end();
    device.queue.submit([encoder.finish()]);
    const out = new Int32Array(await read("found", [[chosen, (n + m) * 4]]));
    return { go: out.slice(0, n), back: out.slice(n) };
  }

  /** Un fallo de la tarjeta no siempre detiene lo que se le pidió: se mira antes de dar el resultado. */
  const sure = async (work) => {
    if (gone) throw gone;
    const out = await work;
    if (gone) throw gone;
    return out;
  };
  return {
    find: (gray, width, height, how) => sure(turn.find((seat) => search(seat, gray, width, height, null, how))),
    warped: (gray, width, height, view, how) => sure(turn.find((seat) => search(seat, gray, width, height, view, how))),
    lookAlikes: (a, b, ratio = 0.85) => sure(turn.find((seat) => resemble(seat, a, b, ratio))),
    keep: async (key, features) => sure(keep(key, features)),
    match: (one, two, how) => sure(turn.pairs((seat) => pair(seat, one, two, how))),
    async drop() {
      for (const { list } of held.values()) for (const old of list) old.destroy();
      held.clear();
    },
    close: () => device.destroy(),
  };
}
