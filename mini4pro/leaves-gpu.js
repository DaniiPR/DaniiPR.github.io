// Los huecos entre las hojas de palmas, árboles y arbustos. Las fotos no alcanzan a medir distancias ahí, y la copa sale maciza. Pero de lo que
// hay detrás se sabe la altura, qué tan claro es y qué tan verde: donde varias fotos ven el techo o el suelo, no hay hoja.
import { BRICK } from "./dense-gpu.js?v=20261231e";
import { leavesOf } from "./dense-mesh.js?v=20261229i";

/** Bloques a la vez: 64 MB de cuentas. */
const BATCH = 32;
/**
 * Desde cuánto (de 0 a 1) se da por visto el fondo; cuánto tiene que cambiar lo claro o lo verde para saberlo; qué parte de las fotos puede verlo
 * aunque haya hoja, porque el viento la mueve; cuánto pesa lo que pase de ahí (de 127), y cuántas fotos de cerca hacen falta.
 */
const SEE = { clear: 0.7, gray: 0.12, green: 0.05, most: 0.12, weight: 1500, least: 1.5 };

/** Cada cuántas celdas del campo se guarda lo que hay detrás. */
const STEP = 4;
/** Lo que no se sabe. */
const NOTHING = -999;

/**
 * Dónde hay copas: {list: los bloques, from(b): desde qué celda hacia arriba es hoja en cada columna, top: lo más alto que llegan (m)}, y
 * {high, W, H, side}: la altura del techo o del suelo de atrás en casillas de `side` metros. Todo desde el origen del campo. `crown`, lo de
 * `shaded`; `top`, lo de `topOf`.
 */
export function crownsOf(field, blocks, crown, { top, w, h }, voxel) {
  const [W, H] = [Math.ceil(w / STEP), Math.ceil(h / STEP)];
  const high = new Float32Array(W * H);
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const c = Math.min(h - 1, y * STEP + STEP / 2) * w + Math.min(w - 1, x * STEP + STEP / 2);
      const z = Number.isNaN(crown[c]) ? top[c] : crown[c];
      high[y * W + x] = Number.isFinite(z) ? z * voxel : NOTHING;
    }
  }
  let most = 0;
  for (let c = 0; c < crown.length; c += 1) if (!Number.isNaN(crown[c]) && top[c] > most) most = top[c];
  const starts = new Map();
  field.list.forEach(([i, j, k], b) => {
    let least = Infinity;
    for (let y = 0; y < BRICK && j * BRICK + y < h; y += 1) {
      for (let c = (j * BRICK + y) * w + i * BRICK, end = Math.min(c + BRICK, (j * BRICK + y + 1) * w); c < end; c += 1) if (crown[c] < least) least = crown[c];
    }
    if (least >= (k + 1) * BRICK || most < k * BRICK - 1) return;
    const block = blocks[b];
    const from = leavesOf(crown, w, h, voxel, [i, j, k]);
    const own = new Float32Array(BRICK * BRICK);
    for (let y = 0; y < BRICK; y += 1) for (let x = 0; x < BRICK; x += 1) own[y * BRICK + x] = from[(y + 1) * (BRICK + 2) + x + 1] - 1;
    for (let z = 0, c = 0; z < BRICK; z += 1) {
      for (let r = 0; r < BRICK * BRICK; r += 1, c += 1) {
        // Donde todo es aire no hay nada que quitar.
        if (z < own[r] || block[c] === 127 || block[c] === -128) continue;
        starts.set(b, own);
        return;
      }
    }
  });
  return { list: [...starts.keys()], from: (b) => starts.get(b), top: (most + 1) * voxel, high, W, H, side: STEP * voxel };
}

const VIEW = /* wgsl */ `
struct View { size: vec2i, focal: f32, side: f32, lo: f32, hi: f32, voxel: f32, top: f32, grid: vec2i, start: vec2i, end: vec2i, a: vec4f, b: vec4f, c: vec4f, C: vec4f }
@group(0) @binding(0) var<uniform> job: View;
fn metres(v: u32) -> f32 {
  if (v == 0u) { return 0.0; }
  return 1.0 / (f32(v - 1u) / 65533.0 * (1.0 / job.lo - 1.0 / job.hi) + 1.0 / job.hi);
}
/** El píxel donde cae un punto, y a qué distancia. */
fn seen(X: vec3f) -> vec3f {
  let z = dot(job.c.xyz, X) + job.c.w;
  return vec3f(vec2f(dot(job.a.xyz, X) + job.a.w, dot(job.b.xyz, X) + job.b.w) / z * job.focal + 0.5 * vec2f(job.size), z);
}
/** El sitio de un píxel en lo que da BEHIND: uno de cada dos, y solo el pedazo de la foto donde hay hojas. */
fn placeOf(p: vec2i) -> i32 { let q = p / 2 - job.start; return q.y * (job.end.x - job.start.x) + q.x; }
`;

/** Qué tan claro y qué tan verde es el techo o el suelo en cada casilla: el promedio de las fotos que de verdad los ven ahí. */
const FLOOR = /* wgsl */ `${VIEW}
@group(0) @binding(1) var photo: texture_2d<f32>;
@group(0) @binding(2) var smooth_: sampler;
@group(0) @binding(3) var depths: texture_2d<u32>;
@group(0) @binding(4) var<storage, read> high: array<f32>;
@group(0) @binding(5) var<storage, read_write> sum: array<vec4f>;
@group(0) @binding(6) var greens: texture_2d<f32>;
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
  let q = vec2i(id.xy);
  if (any(q >= job.grid)) { return; }
  let at = q.y * job.grid.x + q.x;
  if (high[at] == ${NOTHING}.0) { return; }
  let p = seen(vec3f((vec2f(q) + 0.5) * job.side, high[at]));
  if (p.z < 0.3 || any(p.xy < vec2f(4.0)) || any(p.xy > vec2f(job.size) - 4.0)) { return; }
  let there = metres(textureLoad(depths, vec2i(p.xy), 0).r);
  if (there == 0.0 || abs(there - p.z) > 0.1) { return; }
  let tone = textureSampleLevel(photo, smooth_, p.xy / vec2f(job.size), max(0.0, log2(job.side * job.focal / p.z) - 0.5)).r;
  if (tone < 0.004) { return; }
  let w = min(1.0, 144.0 / (p.z * p.z));
  sum[at] += vec4f(tone, textureSampleLevel(greens, smooth_, p.xy / vec2f(job.size), 0.0).r, 1.0, 0.0) * w;
}
`;

/** Lo que hay detrás de las copas en cada píxel: qué tan claro, qué tan verde y a qué distancia. De paso, cuánto más clara o más oscura salió la foto. */
const BEHIND = /* wgsl */ `${VIEW}
@group(0) @binding(1) var photo: texture_2d<f32>;
@group(0) @binding(2) var smooth_: sampler;
@group(0) @binding(3) var depths: texture_2d<u32>;
@group(0) @binding(4) var<storage, read> high: array<f32>;
@group(0) @binding(5) var<storage, read> sum: array<vec4f>;
@group(0) @binding(6) var<storage, read_write> back: array<vec4f>;
@group(0) @binding(7) var<storage, read_write> bars: array<atomic<u32>, 512>;
fn cell(q: vec2i) -> i32 {
  if (any(q < vec2i(0)) || any(q >= job.grid)) { return -1; }
  return q.y * job.grid.x + q.x;
}
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
  let q = vec2i(id.xy) + job.start;
  if (any(q >= job.end)) { return; }
  let p = q * 2 + 1;
  let at = placeOf(p);
  back[at] = vec4f(-1.0);
  let e = (vec2f(p) - 0.5 * vec2f(job.size)) / job.focal;
  let d = e.x * job.a.xyz + e.y * job.b.xyz + job.c.xyz;
  if (d.z > -0.05 * length(d)) { return; }
  let here = metres(textureLoad(depths, p, 0).r);
  let first = max(0.3, (job.top - job.C.z) / d.z);
  var s = select(max(first, here - 0.4), first, here == 0.0);
  let step = min(job.side / max(1e-6, length(d.xy)), -0.1 / d.z);
  var was = false;
  for (var k = 0; k < 500; k++) {
    let X = job.C.xyz + d * s;
    let c = cell(vec2i(floor(X.xy / job.side)));
    if (c < 0 || high[c] == ${NOTHING}.0) { return; }
    if (X.z <= high[c]) {
      // Lo que da de lado contra una pared no se sabe de qué tono es.
      if (!was || high[c] - X.z > 0.12) { return; }
      let f = X.xy / job.side - 0.5;
      var tone = vec3f(0.0);
      for (var i = 0; i < 4; i++) {
        let o = vec2i(i & 1, i >> 1);
        let n = cell(vec2i(floor(f)) + o);
        if (n < 0 || sum[n].z == 0.0 || abs(high[n] - high[c]) > 0.15) { continue; }
        let w = abs(1.0 - vec2f(o) - fract(f));
        tone += sum[n].xyz / sum[n].z * w.x * w.y;
      }
      if (tone.z < 0.2) { return; }
      let B = tone.x / tone.z;
      back[at] = vec4f(B, tone.y / tone.z, s, 0.0);
      let g = textureSampleLevel(photo, smooth_, vec2f(p) / vec2f(job.size), 0.0).r;
      if (here > 0.0 && abs(here - s) < 0.12 && min(B, g) > 0.03 && max(B, g) < 0.97) { atomicAdd(&bars[u32(clamp(log2(g / B) * 40.0 + 128.0, 0.0, 255.0))], 1u); }
      return;
    }
    was = true;
    s += step;
  }
}
`;

/** De cada foto: cuánto más clara que las demás salió, 0 si no se sabe, y entre qué claridades y qué verdes están casi todas las hojas. */
const TONE = "struct Tone { light: f32, low: vec2f, high: vec2f }";

/** Qué tan claras y qué tan verdes son las hojas en esta foto, para saber hasta dónde es fondo y desde dónde es hoja. */
const LEAVES = /* wgsl */ `${VIEW}${TONE}
@group(0) @binding(1) var photo: texture_2d<f32>;
@group(0) @binding(2) var smooth_: sampler;
@group(0) @binding(3) var depths: texture_2d<u32>;
@group(0) @binding(4) var<storage, read> back: array<vec4f>;
@group(0) @binding(5) var<storage, read> tone: Tone;
@group(0) @binding(6) var<storage, read_write> bars: array<atomic<u32>, 512>;
@group(0) @binding(7) var greens: texture_2d<f32>;
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
  let q = vec2i(id.xy) + job.start;
  if (any(q >= job.end) || tone.light == 0.0) { return; }
  let p = q * 2 + 1;
  let b = back[placeOf(p)];
  let here = metres(textureLoad(depths, p, 0).r);
  if (b.x < 0.0 || here == 0.0 || here > b.z - 0.4) { return; }
  let g = textureSampleLevel(photo, smooth_, vec2f(p) / vec2f(job.size), 0.0).r;
  if (g < 0.004) { return; }
  if (abs(g - b.x * tone.light) > 0.15) { atomicAdd(&bars[u32(clamp(g * 255.0, 0.0, 255.0))], 1u); }
  let e = textureSampleLevel(greens, smooth_, vec2f(p) / vec2f(job.size), 0.0).r;
  if (abs(e - b.y) > ${SEE.green}) { atomicAdd(&bars[256u + u32(clamp(e * 255.0, 0.0, 255.0))], 1u); }
}
`;

/** Saca eso de las barras: primero la luz y después lo de las hojas. */
const MIDDLE = /* wgsl */ `${TONE}
@group(0) @binding(0) var<storage, read_write> bars: array<u32, 512>;
@group(0) @binding(1) var<storage, read_write> tone: Tone;
fn total(first: u32) -> f32 { var n = 0.0; for (var i = 0u; i < 256u; i++) { n += f32(bars[first + i]); } return n; }
fn part(first: u32, share: f32) -> f32 {
  let all = total(first);
  var n = 0.0;
  for (var i = 0u; i < 256u; i++) { n += f32(bars[first + i]); if (n >= share * all) { return f32(i) + 0.5; } }
  return 255.5;
}
fn clean() { for (var i = 0u; i < 512u; i++) { bars[i] = 0u; } }
@compute @workgroup_size(1) fn light() {
  tone.light = select(0.0, exp2((part(0u, 0.5) - 128.0) / 40.0), total(0u) > 120.0);
  clean();
}
@compute @workgroup_size(1) fn leaves() {
  tone.low = vec2f(-9.0);
  tone.high = vec2f(9.0);
  if (total(0u) > 60.0) { tone.low.x = part(0u, 0.05) / 255.0; tone.high.x = part(0u, 0.85) / 255.0; }
  if (total(256u) > 60.0) { tone.low.y = part(256u, 0.2) / 255.0; tone.high.y = part(256u, 0.8) / 255.0; }
  clean();
}
`;

/** Lo que dice una foto de cada celda de hoja: qué tanto se ve el fondo a través. */
const VOTE = /* wgsl */ `${VIEW}${TONE}
@group(0) @binding(1) var photo: texture_2d<f32>;
@group(0) @binding(2) var smooth_: sampler;
@group(0) @binding(3) var<storage, read> back: array<vec4f>;
@group(0) @binding(4) var<storage, read> tone: Tone;
@group(0) @binding(5) var<storage, read> bricks: array<vec4f>;
@group(0) @binding(6) var<storage, read> list: array<u32>;
@group(0) @binding(7) var<storage, read> from_: array<f32>;
@group(0) @binding(8) var<storage, read_write> votes: array<vec2f>;
@group(0) @binding(9) var greens: texture_2d<f32>;
/** Qué tanto se ve el fondo, de 0 a 1, si es distinto de las hojas; -1 si se parece. */
fn clear(here: f32, there: f32, low: f32, high: f32, apart: f32) -> f32 {
  if (there - high > apart) { return 1.0 - clamp((there - here) / (there - high), 0.0, 1.0); }
  if (low - there > apart) { return 1.0 - clamp((here - there) / (low - there), 0.0, 1.0); }
  return -1.0;
}
@compute @workgroup_size(4, 4, 4) fn main(@builtin(global_invocation_id) id: vec3u) {
  if (tone.light == 0.0) { return; }
  let brick = list[id.z / ${BRICK}u];
  let q = vec3u(id.xy, id.z % ${BRICK}u);
  if (f32(q.z) < from_[brick * ${BRICK * BRICK}u + q.y * ${BRICK}u + q.x]) { return; }
  let p = seen(bricks[brick].xyz + vec3f(q) * job.voxel);
  if (p.z < 0.8 || any(p.xy < vec2f(2.0)) || any(p.xy > vec2f(job.size) - 2.0)) { return; }
  let pair = vec2i(p.xy) / 2;
  if (any(pair < job.start) || any(pair >= job.end)) { return; }
  let b = back[placeOf(vec2i(p.xy))];
  if (b.x < 0.0 || b.z < p.z + 0.1) { return; }
  let g = textureSampleLevel(photo, smooth_, p.xy / vec2f(job.size), 0.0).r;
  if (g < 0.004) { return; }
  let gray = clear(g, b.x * tone.light, tone.low.x, tone.high.x, ${SEE.gray});
  let green = clear(textureSampleLevel(greens, smooth_, p.xy / vec2f(job.size), 0.0).r, b.y, tone.low.y, tone.high.y, ${SEE.green});
  if (max(gray, green) < 0.0) { return; }
  // Si las dos saben, las dos tienen que ver el fondo.
  let see = min(select(gray, 1.0, gray < 0.0), select(green, 1.0, green < 0.0));
  let w = min(1.0, 144.0 / (p.z * p.z));
  votes[brick * ${BRICK ** 3}u + q.x + ${BRICK}u * (q.y + ${BRICK}u * q.z)] += vec2f(select(0.0, 1.0, see > ${SEE.clear}), 1.0) * w;
}
`;

/** Lo que se le quita a cada celda, a la mitad para que quepa en un byte con signo. */
const GONE = /* wgsl */ `
@group(0) @binding(0) var<storage, read> votes: array<vec2f>;
@group(0) @binding(1) var<storage, read_write> cells: array<u32>;
@compute @workgroup_size(4, 4, 4) fn main(@builtin(global_invocation_id) id: vec3u) {
  let at = id.x + ${BRICK / 4}u * (id.y + ${BRICK}u * id.z);
  var word = 0u;
  for (var i = 0u; i < 4u; i++) {
    let v = votes[at * 4u + i];
    if (v.y < ${SEE.least}) { continue; }
    word |= u32(clamp(${SEE.weight}.0 * (v.x / v.y - ${SEE.most}) * 0.5, 0.0, 127.0)) << (8u * i);
  }
  cells[at] = word;
}
`;

/**
 * Busca los huecos de las copas. `views`: [{pose, gray, green, ranges}]; `crowns`: lo de `crownsOf`; `field`: el campo, de celdas de `voxel`
 * metros. Da lo que hay que quitar en cada bloque con copas, para `evened`.
 */
export async function throughLeaves({ device }, { width, height, focal, lo, hi }, views, crowns, field, voxel) {
  const { list, high, W, H, side, top } = crowns;
  const gone = [];
  if (!list.length) return gone;
  const B = globalThis.GPUBufferUsage;
  const pipeline = (code, entryPoint = "main") => device.createComputePipelineAsync({ layout: "auto", compute: { module: device.createShaderModule({ code }), entryPoint } });
  const [floor, behind, tones, light, dark, vote, last] = await Promise.all([pipeline(FLOOR), pipeline(BEHIND), pipeline(LEAVES), pipeline(MIDDLE, "light"), pipeline(MIDDLE, "leaves"), pipeline(VOTE), pipeline(GONE)]);
  const all = [];
  const make = (size, usage) => {
    const buffer = device.createBuffer({ size, usage });
    all.push(buffer);
    return buffer;
  };
  const holding = (data) => {
    const buffer = make(data.byteLength, B.STORAGE | B.COPY_DST);
    device.queue.writeBuffer(buffer, 0, data);
    return buffer;
  };
  const smooth = device.createSampler({ magFilter: "linear", minFilter: "linear", mipmapFilter: "nearest" });
  const [grid, sum] = [holding(high), make(W * H * 16, B.STORAGE)];
  const [across, down] = [width >> 1, height >> 1];
  const [back, bars, tone] = [make(across * down * 16, B.STORAGE), make(2048, B.STORAGE), make(32, B.STORAGE)];
  const run = (encoder, shader, resources, groups) => {
    const pass = encoder.beginComputePass();
    pass.setPipeline(shader);
    pass.setBindGroup(0, device.createBindGroup({ layout: shader.getBindGroupLayout(0), entries: resources.map((resource, binding) => ({ binding, resource })) }));
    pass.dispatchWorkgroups(...groups);
    pass.end();
  };
  const size = BRICK * voxel;
  const corners = list.map((b) => field.list[b].map((v) => v * size));
  try {
    const cameras = views.map(({ pose: { R, C }, gray, green, ranges }) => {
      const c = C.map((v, k) => v - field.origin[k]);
      const rows = [0, 3, 6].map((r) => [R[r], R[r + 1], R[r + 2], -(R[r] * c[0] + R[r + 1] * c[1] + R[r + 2] * c[2])]);
      // En qué parte de la foto caen las hojas, y qué bloques ve.
      const [from, to, seen] = [[across, down], [0, 0], []];
      corners.forEach((o, n) => {
        const range = [Infinity, Infinity, -Infinity, -Infinity];
        for (let k = 0; k < 8; k += 1) {
          const X = o.map((v, a) => v + ((k >> a) & 1) * size);
          const [u, v, z] = rows.map((r) => r[0] * X[0] + r[1] * X[1] + r[2] * X[2] + r[3]);
          if (z < 0.8) return;
          const at = [((u / z) * focal + width / 2) / 2, ((v / z) * focal + height / 2) / 2];
          for (let a = 0; a < 2; a += 1) {
            range[a] = Math.min(range[a], at[a]);
            range[a + 2] = Math.max(range[a + 2], at[a]);
          }
        }
        if (range[0] >= across || range[1] >= down || range[2] <= 0 || range[3] <= 0) return;
        seen.push(n);
        for (let a = 0; a < 2; a += 1) {
          from[a] = Math.max(0, Math.min(from[a], Math.floor(range[a])));
          to[a] = Math.min(a ? down : across, Math.max(to[a], Math.ceil(range[a + 2])));
        }
      });
      const raw = new ArrayBuffer(128);
      const [ints, floats] = [new Int32Array(raw), new Float32Array(raw)];
      ints.set([width, height]);
      floats.set([focal, side, lo, hi, voxel, top], 2);
      ints.set([W, H, ...from, ...to], 8);
      rows.forEach((r, k) => floats.set(r, 16 + 4 * k));
      floats.set(c, 28);
      const job = make(128, B.UNIFORM | B.COPY_DST);
      device.queue.writeBuffer(job, 0, raw);
      return { job, seen, from, to, photo: gray.createView(), greens: green.createView(), depths: ranges.createView() };
    });
    // Lo de cada foto se manda aparte: a una tarjeta lenta no se le puede dar mucho trabajo de una vez.
    let encoder = device.createCommandEncoder();
    const send = () => {
      device.queue.submit([encoder.finish()]);
      encoder = device.createCommandEncoder();
    };
    for (const { job, photo, greens, depths } of cameras) {
      run(encoder, floor, [{ buffer: job }, photo, smooth, depths, { buffer: grid }, { buffer: sum }, greens], [Math.ceil(W / 8), Math.ceil(H / 8)]);
      send();
    }
    const [cells, votes, where, start] = [make(BATCH * BRICK ** 3, B.STORAGE | B.COPY_SRC), make(BATCH * BRICK ** 3 * 8, B.STORAGE | B.COPY_DST), make(BATCH * 16, B.STORAGE | B.COPY_DST), make(BATCH * BRICK * BRICK * 4, B.STORAGE | B.COPY_DST)];
    const reading = [];
    for (let first = 0; first < list.length; first += BATCH) {
      const mine = list.slice(first, first + BATCH);
      const places = new Float32Array(BATCH * 4);
      mine.forEach((b, i) => {
        places.set(corners[first + i], i * 4);
        device.queue.writeBuffer(start, i * BRICK * BRICK * 4, crowns.from(b));
      });
      device.queue.writeBuffer(where, 0, places);
      encoder.clearBuffer(votes);
      for (const { job, seen, from, to, photo, greens, depths } of cameras) {
        const some = seen.filter((n) => n >= first && n < first + BATCH).map((n) => n - first);
        if (!some.length) continue;
        const area = [Math.ceil((to[0] - from[0]) / 8), Math.ceil((to[1] - from[1]) / 8)];
        run(encoder, behind, [{ buffer: job }, photo, smooth, depths, { buffer: grid }, { buffer: sum }, { buffer: back }, { buffer: bars }], area);
        run(encoder, light, [{ buffer: bars }, { buffer: tone }], [1]);
        run(encoder, tones, [{ buffer: job }, photo, smooth, depths, { buffer: back }, { buffer: tone }, { buffer: bars }, greens], area);
        run(encoder, dark, [{ buffer: bars }, { buffer: tone }], [1]);
        run(encoder, vote, [{ buffer: job }, photo, smooth, { buffer: back }, { buffer: tone }, { buffer: where }, { buffer: holding(Uint32Array.from(some)) }, { buffer: start }, { buffer: votes }, greens], [BRICK / 4, BRICK / 4, (BRICK / 4) * some.length]);
        send();
      }
      run(encoder, last, [{ buffer: votes }, { buffer: cells }], [BRICK / 16, BRICK / 4, (BRICK / 4) * mine.length]);
      const out = make(mine.length * BRICK ** 3, B.MAP_READ | B.COPY_DST);
      encoder.copyBufferToBuffer(cells, 0, out, 0, mine.length * BRICK ** 3);
      send();
      reading.push(out.mapAsync(globalThis.GPUMapMode.READ).then(() => {
        const now = new Int8Array(out.getMappedRange());
        mine.forEach((b, i) => (gone[b] = now.slice(i * BRICK ** 3, (i + 1) * BRICK ** 3)));
      }));
    }
    await Promise.all(reading);
    return gone;
  } finally {
    for (const buffer of all) buffer.destroy();
  }
}
