// A qué distancia está cada píxel de una foto, comparándola con sus vecinas en la tarjeta gráfica (WebGPU). Prueba planos
// pequeños en cada píxel y se queda con el que hace que todas las fotos se vean iguales ahí (PatchMatch).
import { SLID } from "./dense.js?v=20261231e";
import { PHOTO, photoOnCard } from "./photo-texture.js?v=20261229g";

/** Fotos vecinas con las que se compara cada una. */
export const VIEWS = 8;
/** Copias de la foto a mitad de tamaño: se empieza por la más chica, donde un techo liso todavía tiene algo que comparar. */
const LEVELS = 4;
/** Con 8 bits, las manchas leves de una pared pintada se pierden al reducir la foto. */
const GRAY = "r16float";

const COMMON = /* wgsl */ `
struct View { a: vec4f, b: vec4f, c: vec4f }
struct Job {
  size: vec2i, stride: i32, level: f32,
  focal: f32, near: f32, far: f32, seed: u32,
  count: u32, color: u32, lo: f32, hi: f32,
  grain: f32, none0: f32, none1: f32, none2: f32,
  views: array<View, ${VIEWS}>,
}
@group(0) @binding(0) var<uniform> job: Job;

fn ray(p: vec2i) -> vec3f {
  return vec3f((vec2f(p) + 0.5 - 0.5 * vec2f(job.size)) / job.focal, 1.0);
}
`;

const STEREO = COMMON + /* wgsl */ `
@group(0) @binding(1) var photos: texture_2d_array<f32>;
@group(0) @binding(2) var smooth_: sampler;
@group(0) @binding(3) var<storage, read_write> planes: array<vec4f>;
@group(0) @binding(4) var<storage, read_write> costs: array<f32>;
@group(0) @binding(5) var<storage, read_write> before: array<vec4f>;
// Las vecinas que mejor ven cada píxel, una por bit.
@group(0) @binding(6) var<storage, read_write> chosen: array<u32>;

const ALL = 0xffffffffu;
const SIDE = 6;
// Cada cuántos píxeles va una muestra: el cuadro que se compara mide (SIDE - 1) * STEP píxeles de lado.
override STEP: i32 = 2;
const N = SIDE * SIDE;
var<private> mine: array<f32, N>;
var<private> weight: array<f32, N>;
// Lo mismo con todas las muestras (x) y con la mitad (y).
var<private> total: vec2f;
var<private> mean: vec2f;
var<private> spread: vec2f;
var<private> state: u32;

fn random() -> f32 {
  state = state * 747796405u + 2891336453u;
  let w = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
  return f32((w >> 22u) ^ w) / 4294967295.0;
}

fn look(p: vec2f, layer: i32) -> f32 {
  return textureSampleLevel(photos, smooth_, p / vec2f(job.size), layer, job.level).r * 255.0;
}

/** Lo que se ve alrededor del píxel en su propia foto: lo parecido al centro pesa más, para no mezclar el techo con el suelo. */
fn prepare(p: vec2i) {
  let center = vec2f(p) + 0.5;
  let here = look(center, 0);
  total = vec2f(0.0);
  mean = vec2f(0.0);
  var square = vec2f(0.0);
  for (var i = 0; i < N; i++) {
    let d = vec2f(f32(i % SIDE), f32(i / SIDE)) * f32(STEP) - f32(STEP * (SIDE - 1)) * 0.5;
    let v = look(center + d, 0);
    let w = exp(-abs(v - here) / 18.0 - dot(d, d) / 60.0);
    mine[i] = v;
    weight[i] = w;
    let both = vec2f(w, select(0.0, w, ((i % SIDE + i / SIDE) & 1) == 0));
    total += both;
    mean += both * v;
    square += both * v * v;
  }
  mean /= total;
  spread = square / total - mean * mean;
}

/** Las cuatro vecinas que mejor casaron en el último compare. */
var<private> four: u32;

/**
 * De 0 (idénticas) a 2: el promedio de las tres vecinas que mejor casan, porque a las otras algo les puede tapar la vista. Solo mira
 * las que están en los bits de \`among\`. Con \`part\` = 1 usa una muestra sí y otra no, como un tablero: para probar basta.
 */
fn compare(p: vec2i, plane: vec4f, among: u32, part: i32) -> f32 {
  let r0 = ray(p);
  let slope = dot(plane.xyz, r0);
  if (slope > -0.05 || plane.w < job.near || plane.w > job.far) { return 2.0; }
  let away = plane.w * slope;
  let corner = r0 + vec3f(vec2f(-f32(STEP * (SIDE - 1)) * 0.5 / job.focal), 0.0);
  let step = f32(STEP) / job.focal;
  let many = select(N, N / 2, part == 1);
  var best = vec4f(2.0);
  var who = vec4u(31u);
  var left = among & ((1u << job.count) - 1u);
  while (left != 0u) {
    let k = firstTrailingBit(left);
    left &= left - 1u;
    let v = job.views[k];
    let t = vec3f(v.a.w, v.b.w, v.c.w) / away;
    let turn = mat3x3f(vec3f(v.a.x, v.b.x, v.c.x), vec3f(v.a.y, v.b.y, v.c.y), vec3f(v.a.z, v.b.z, v.c.z));
    let from0 = turn * corner + t * dot(plane.xyz, corner);
    let dx = (turn[0] + t * plane.x) * step;
    let dy = (turn[1] + t * plane.y) * step;
    let mid = turn * r0 + t * slope;
    if (mid.z <= 0.0) { continue; }
    let half = 0.5 * vec2f(job.size);
    let c = mid.xy / mid.z * job.focal + half;
    if (any(c < vec2f(4.0)) || any(c > vec2f(job.size) - 4.0)) { continue; }
    var sum = 0.0;
    var square = 0.0;
    var both = 0.0;
    for (var n = 0; n < many; n++) {
      let i = select(n, 2 * n + ((n / (SIDE / 2)) & 1), part == 1);
      let q = from0 + dx * f32(i % SIDE) + dy * f32(i / SIDE);
      let s = look(q.xy / q.z * job.focal + half, i32(k) + 1);
      let w = weight[i];
      sum += w * s;
      square += w * s * s;
      both += w * s * mine[i];
    }
    sum /= total[part];
    let other = square / total[part] - sum * sum;
    let joint = both / total[part] - sum * mean[part];
    // Un poco de ruido supuesto: donde no hay nada que ver, ningún plano parece perfecto.
    let e = clamp(1.0 - joint / sqrt((spread[part] + job.grain) * (other + job.grain)), 0.0, 2.0);
    if (e < best.x) { best = vec4f(e, best.xyz); who = vec4u(k, who.xyz); }
    else if (e < best.y) { best = vec4f(best.x, e, best.yz); who = vec4u(who.x, k, who.yz); }
    else if (e < best.z) { best = vec4f(best.xy, e, best.z); who = vec4u(who.xy, k, who.z); }
    else if (e < best.w) { best.w = e; who.w = k; }
  }
  four = (1u << who.x) | (1u << who.y) | (1u << who.z) | (1u << who.w);
  return dot(best.xyz, vec3f(0.4, 0.35, 0.25));
}

fn facing(n: vec3f, r: vec3f) -> vec3f {
  let m = normalize(n);
  return select(m, -m, dot(m, r) > 0.0);
}

fn anyPlane(p: vec2i) -> vec4f {
  let r = ray(p);
  let z = 1.0 / mix(1.0 / job.far, 1.0 / job.near, random());
  let n = facing(vec3f(random() - 0.5, random() - 0.5, -0.3 - 0.7 * random()), r);
  return vec4f(n, z);
}

@compute @workgroup_size(8, 8)
fn start(@builtin(global_invocation_id) id: vec3u) {
  let p = vec2i(id.xy);
  if (any(p >= job.size)) { return; }
  let at = p.y * job.size.x + p.x;
  state = u32(at) * 1973u + job.seed * 9277u + 1u;
  prepare(p);
  let plane = anyPlane(p);
  planes[at] = plane;
  costs[at] = compare(p, plane, ALL, 0);
  chosen[at] = four;
}

/** Pasa los planos de la copia chica a la del doble de tamaño. */
@compute @workgroup_size(8, 8)
fn enlarge(@builtin(global_invocation_id) id: vec3u) {
  let p = vec2i(id.xy);
  if (any(p >= job.size)) { return; }
  let at = p.y * job.size.x + p.x;
  let small = job.size / 2;
  let q = min(p / 2, small - 1);
  let old = before[q.y * small.x + q.x];
  let center = vec3f((vec2f(q) + 0.5 - 0.5 * vec2f(small)) / (job.focal * 0.5), 1.0);
  prepare(p);
  let plane = vec4f(old.xyz, clamp(old.w * dot(old.xyz, center) / dot(old.xyz, ray(p)), job.near, job.far));
  planes[at] = plane;
  costs[at] = compare(p, plane, ALL, 0);
  chosen[at] = four;
}

/** De qué vecinos se prueba el plano: a cada uno de los cuatro lados, el que mejor casó de estos seis. */
const AROUND = array<vec2i, 6>(vec2i(1, 0), vec2i(3, 0), vec2i(5, 0), vec2i(2, 1), vec2i(2, -1), vec2i(9, 0));

/** Una vuelta para la mitad de los píxeles, como las casillas de un color en un tablero: prueba lo de sus vecinos y cambios al azar. */
@compute @workgroup_size(8, 8)
fn improve(@builtin(global_invocation_id) id: vec3u) {
  let p = vec2i(i32(id.x) * 2 + ((i32(id.y) + i32(job.color)) & 1), i32(id.y));
  if (any(p >= job.size)) { return; }
  let at = p.y * job.size.x + p.x;
  state = u32(at) * 1973u + job.seed * 9277u + 7u;
  prepare(p);
  let r = ray(p);
  var plane = planes[at];
  var mask = chosen[at];
  var cost = compare(p, plane, mask, 1);
  for (var side = 0; side < 4; side++) {
    // Ver cuánto le salió a cada uno no cuesta casi nada; probar su plano, sí.
    var o = -1;
    var q = p;
    var least = 9.0;
    for (var i = 0; i < 6; i++) {
      let d = select(AROUND[i], AROUND[i].yx, side > 1) * select(1, -1, (side & 1) == 1);
      let s = p + d;
      if (any(s < vec2i(0)) || any(s >= job.size)) { continue; }
      let c = costs[s.y * job.size.x + s.x];
      if (c < least) { least = c; o = s.y * job.size.x + s.x; q = s; }
    }
    if (o < 0) { continue; }
    let other = planes[o];
    let z = other.w * dot(other.xyz, ray(q)) / dot(other.xyz, r);
    let test = vec4f(other.xyz, z);
    // Con las vecinas que le sirvieron a ese píxel basta para saber si su plano también vale aquí.
    let e = compare(p, test, chosen[o], 1);
    if (e < cost) { cost = e; plane = test; mask = chosen[o]; }
  }
  for (var i = 0; i < 4; i++) {
    var test = plane;
    let reach = 0.03 * pow(0.3, f32(i));
    if (i != 2) { test.w = plane.w * (1.0 + (random() - 0.5) * reach); }
    if (i != 1) { test = vec4f(facing(plane.xyz + (vec3f(random(), random(), random()) - 0.5) * reach * 20.0, r), test.w); }
    let e = compare(p, test, mask, 1);
    if (e < cost) { cost = e; plane = test; }
  }
  if (job.level > 0.5) {
    let fresh = anyPlane(p);
    let e = compare(p, fresh, ALL, 1);
    if (e < cost) { cost = e; plane = fresh; }
  }
  if (all(plane == planes[at])) { return; }
  // El que ganó con la mitad de las muestras se queda si también gana con todas, y contra todas las vecinas.
  let sure = compare(p, plane, ALL, 0);
  if (sure >= costs[at]) { return; }
  costs[at] = sure;
  chosen[at] = four;
  planes[at] = plane;
}
`;

/**
 * Con el cuadro de siempre, junto a un escalón se comparan los dos lados a la vez y un pretil bajo sale como una rampa. Aquí se vuelve a
 * probar solo lo que está cerca de un escalón, con un cuadro de la mitad (`STEP` = 1).
 */
const SHARP = STEREO + /* wgsl */ `
const AWAY = array<vec2i, 8>(vec2i(1, 0), vec2i(-1, 0), vec2i(0, 1), vec2i(0, -1), vec2i(1, 1), vec2i(-1, 1), vec2i(1, -1), vec2i(-1, -1));

/** A qué distancia queda, en el rayo \`r\`, el plano del píxel \`q\`. */
fn reaches(plane: vec4f, q: vec2i, r: vec3f) -> f32 {
  return plane.w * dot(plane.xyz, ray(q)) / dot(plane.xyz, r);
}

/** Si lo que hay alrededor se sale del plano de este píxel. */
fn stepped(p: vec2i, plane: vec4f) -> bool {
  for (var i = 0; i < 8; i++) {
    let q = clamp(p + AWAY[i] * select(6, 4, i > 3), vec2i(0), job.size - 1);
    if (abs(planes[q.y * job.size.x + q.x].w - reaches(plane, p, ray(q))) > 0.0015 * plane.w) { return true; }
  }
  return false;
}

@compute @workgroup_size(8, 8)
fn sharpen(@builtin(global_invocation_id) id: vec3u) {
  let p = vec2i(i32(id.x) * 2 + ((i32(id.y) + i32(job.color)) & 1), i32(id.y));
  if (any(p >= job.size)) { return; }
  let at = p.y * job.size.x + p.x;
  var plane = planes[at];
  if (costs[at] > 0.75 || !stepped(p, plane)) { return; }
  state = u32(at) * 1973u + job.seed * 9277u + 7u;
  prepare(p);
  let r = ray(p);
  let mask = chosen[at];
  var cost = compare(p, plane, mask, 0);
  let first = cost;
  for (var i = 0; i < 16; i++) {
    let q = p + AWAY[i & 7] * select(3, 7, i > 7);
    if (any(q < vec2i(0)) || any(q >= job.size)) { continue; }
    let other = planes[q.y * job.size.x + q.x];
    let test = vec4f(other.xyz, reaches(other, q, r));
    let e = compare(p, test, mask, 0);
    if (e < cost) { cost = e; plane = test; }
  }
  for (var i = 0; i < 4; i++) {
    var test = plane;
    let reach = 0.01 * pow(0.4, f32(i));
    if (i != 2) { test.w = plane.w * (1.0 + (random() - 0.5) * reach); }
    if (i != 1) { test = vec4f(facing(plane.xyz + (vec3f(random(), random(), random()) - 0.5) * reach * 20.0, r), test.w); }
    let e = compare(p, test, mask, 0);
    if (e < cost) { cost = e; plane = test; }
  }
  // En una franja lisa el cuadro chico no tiene qué comparar y cualquier distancia le parece buena: la pared salía con huecos.
  if (cost > 0.4 || first - cost < 0.05) { return; }
  // Lo que costó con el cuadro grande se queda: con eso se decide después si el píxel sirve.
  planes[at] = plane;
}
`;

/** Guarda la distancia de cada píxel en 16 bits (más finos de cerca que de lejos); 0 si no se sabe. */
const PACK = COMMON + /* wgsl */ `
@group(0) @binding(3) var<storage, read> planes: array<vec4f>;
@group(0) @binding(4) var<storage, read> costs: array<f32>;
@group(0) @binding(5) var<storage, read_write> out: array<u32>;

fn one(p: vec2i) -> u32 {
  if (p.x >= job.size.x) { return 0u; }
  let at = p.y * job.size.x + p.x;
  let plane = planes[at];
  if (costs[at] > 0.75 || plane.w <= job.lo || plane.w >= job.hi) { return 0u; }
  return 1u + u32((1.0 / plane.w - 1.0 / job.hi) / (1.0 / job.lo - 1.0 / job.hi) * 65533.0 + 0.5);
}

@compute @workgroup_size(8, 8)
fn pack(@builtin(global_invocation_id) id: vec3u) {
  let p = vec2i(i32(id.x) * 2, i32(id.y));
  if (p.x >= job.stride || p.y >= job.size.y) { return; }
  out[(p.y * job.stride + p.x) / 2] = one(p) | (one(p + vec2i(1, 0)) << 16u);
}
`;

/**
 * Deja solo lo que otras fotos confirman: el mismo punto, visto desde ellas, está donde ellas dicen. A las hojas, que se mueven y
 * tapan unas a otras, se les pide menos exactitud; si no, los árboles quedarían llenos de huecos y darían menos sombra.
 */
const CHECK = COMMON + /* wgsl */ `
@group(0) @binding(1) var depths: texture_2d_array<u32>;
@group(0) @binding(5) var<storage, read_write> out: array<u32>;

fn depth(q: vec2i, layer: i32) -> f32 {
  let v = textureLoad(depths, q, layer, 0).r;
  if (v == 0u) { return 0.0; }
  return 1.0 / (f32(v - 1u) / 65533.0 * (1.0 / job.lo - 1.0 / job.hi) + 1.0 / job.hi);
}

fn one(p: vec2i) -> u32 {
  if (p.x >= job.size.x) { return 0u; }
  let z = depth(p, 0);
  if (z == 0.0) { return 0u; }
  let half = 0.5 * vec2f(job.size);
  let X = ray(p) * z;
  var votes = 1.0;
  var sum = 1.0 / z;
  var loose = 1.0;
  var rough = 1.0 / z;
  for (var k = 0u; k < job.count; k++) {
    let v = job.views[k];
    let Y = vec3f(dot(v.a.xyz, X) + v.a.w, dot(v.b.xyz, X) + v.b.w, dot(v.c.xyz, X) + v.c.w);
    if (Y.z <= 0.0) { continue; }
    let c = vec2i(floor(Y.xy / Y.z * job.focal + half));
    if (any(c < vec2i(0)) || any(c >= job.size)) { continue; }
    let d = depth(c, i32(k) + 1);
    if (d == 0.0 || abs(d - Y.z) > 0.03 * Y.z) { continue; }
    // El punto que vio la otra foto, de vuelta en esta.
    let Z = ray(c) * d - vec3f(v.a.w, v.b.w, v.c.w);
    let back = vec3f(dot(vec3f(v.a.x, v.b.x, v.c.x), Z), dot(vec3f(v.a.y, v.b.y, v.c.y), Z), dot(vec3f(v.a.z, v.b.z, v.c.z), Z));
    let off = back.xy / back.z * job.focal + half - vec2f(p) - 0.5;
    if (dot(off, off) > 25.0) { continue; }
    loose += 1.0;
    rough += 1.0 / back.z;
    if (dot(off, off) > 2.25 || abs(d - Y.z) > 0.01 * Y.z) { continue; }
    votes += 1.0;
    sum += 1.0 / back.z;
  }
  if (votes < 3.0) {
    if (loose < 4.0) { return 0u; }
    votes = loose;
    sum = rough;
  }
  return 1u + u32(clamp((sum / votes - 1.0 / job.hi) / (1.0 / job.lo - 1.0 / job.hi), 0.0, 1.0) * 65533.0 + 0.5);
}

@compute @workgroup_size(8, 8)
fn check(@builtin(global_invocation_id) id: vec3u) {
  let p = vec2i(i32(id.x) * 2, i32(id.y));
  if (p.x >= job.stride || p.y >= job.size.y) { return; }
  out[(p.y * job.stride + p.x) / 2] = one(p) | (one(p + vec2i(1, 0)) << 16u);
}
`;

/** Le quita a cada cosa la orilla de más que le pone el cuadro con que se compara: un tubo de 2 píxeles sale de 11. */
const TRIM = COMMON + /* wgsl */ `
@group(0) @binding(1) var depths: texture_2d<u32>;
@group(0) @binding(5) var<storage, read_write> out: array<u32>;

fn one(p: vec2i) -> u32 {
  if (p.x >= job.size.x) { return 0u; }
  var far = textureLoad(depths, p, 0).r;
  if (far == 0u) { return 0u; }
  // El número guardado baja con la distancia: el menor de alrededor es lo de atrás.
  for (var y = -4; y <= 4; y++) {
    for (var x = -4; x <= 4; x++) {
      if (x * x + y * y > 18) { continue; }
      let v = textureLoad(depths, clamp(p + vec2i(x, y), vec2i(0), job.size - 1), 0).r;
      if (v != 0u && v < far) { far = v; }
    }
  }
  return far;
}

@compute @workgroup_size(8, 8)
fn trim(@builtin(global_invocation_id) id: vec3u) {
  let p = vec2i(i32(id.x) * 2, i32(id.y));
  if (p.x >= job.stride || p.y >= job.size.y) { return; }
  out[(p.y * job.stride + p.x) / 2] = one(p) | (one(p + vec2i(1, 0)) << 16u);
}
`;

/** Una distancia de cada tantas, para no traer la foto entera. */
const PICK = /* wgsl */ `
@group(0) @binding(0) var<uniform> job: vec4i;
@group(0) @binding(1) var depths: texture_2d<u32>;
@group(0) @binding(2) var<storage, read_write> out: array<u32>;

@compute @workgroup_size(8, 8)
fn pick(@builtin(global_invocation_id) id: vec3u) {
  let p = vec2i(id.xy);
  if (any(p >= job.xy)) { return; }
  out[p.y * job.x + p.x] = textureLoad(depths, p * job.z + job.z / 2, 0).r;
}
`;

/** Lado de un bloque del volumen, en celdas. */
export const BRICK = 64;
/** Bloques que se llenan a la vez: dos arreglos de 64 MB. Cualquier tarjeta acepta hasta 128 MB en uno solo. */
const BATCH = 64;

/**
 * Suma lo que dice una foto a los bloques que ve: a qué distancia de la superficie está cada celda (positivo, aire), y aparte, para lo
 * fino (dense-thin.js), si ve algo justo ahí o si ve más lejos.
 */
const FUSE = /* wgsl */ `
struct Fuse { size: vec2i, focal: f32, trunc: f32, lo: f32, hi: f32, voxel: f32, band: f32, a: vec4f, b: vec4f, c: vec4f }
@group(0) @binding(0) var<uniform> job: Fuse;
@group(0) @binding(1) var depths: texture_2d<u32>;
@group(0) @binding(2) var<storage, read> bricks: array<vec4f>;
@group(0) @binding(3) var<storage, read> list: array<u32>;
@group(0) @binding(4) var<storage, read_write> cells: array<u32>;
// Fotos que ven algo en la celda (los 16 bits de abajo) y fotos que ven más lejos (los de arriba).
@group(0) @binding(5) var<storage, read_write> votes: array<u32>;
@group(0) @binding(6) var trimmed: texture_2d<u32>;

// Hasta cuántas veces \`trunc\` detrás de lo medido se cuenta como lleno: con menos, una pared fina deja ver su otro lado.
const DEEP = 9.0;

fn metres(v: u32) -> f32 {
  if (v == 0u) { return 0.0; }
  return 1.0 / (f32(v - 1u) / 65533.0 * (1.0 / job.lo - 1.0 / job.hi) + 1.0 / job.hi);
}

fn depth(p: vec2i) -> f32 {
  return metres(textureLoad(depths, clamp(p, vec2i(0), job.size - 1), 0).r);
}

@compute @workgroup_size(4, 4, 4)
fn fuse(@builtin(global_invocation_id) id: vec3u) {
  let brick = list[id.z / ${BRICK}u];
  let q = vec3u(id.xy, id.z % ${BRICK}u);
  let X = bricks[brick].xyz + vec3f(q) * job.voxel;
  let z = dot(job.c.xyz, X) + job.c.w;
  if (z < 0.3) { return; }
  let p = vec2i(floor(vec2f(dot(job.a.xyz, X) + job.a.w, dot(job.b.xyz, X) + job.b.w) / z * job.focal + 0.5 * vec2f(job.size)));
  if (any(p < vec2i(0)) || any(p >= job.size)) { return; }
  let at = brick * ${BRICK ** 3}u + q.x + ${BRICK}u * (q.y + ${BRICK}u * q.z);
  let thin = metres(textureLoad(trimmed, p, 0).r);
  if (thin > z + job.band) { votes[at] += 65536u; } else if (thin >= z - job.band) { votes[at] += 1u; }
  let far = depth(p);
  let d = far - z;
  if (far == 0.0 || d < -DEEP * job.trunc) { return; }
  if (d > job.trunc) {
    // Al lado de una orilla no se sabe bien de quién es el píxel: que un rayo que pasa rozando no se coma el borde del techo.
    for (var i = 0; i < 4; i++) {
      let side = depth(p + array<vec2i, 4>(vec2i(2, 0), vec2i(-2, 0), vec2i(0, 2), vec2i(0, -2))[i]);
      if (side > 0.0 && side - z < job.trunc) { return; }
    }
  }
  let old = unpack2x16float(cells[at]);
  // Lo visto de cerca es más fino.
  var w = min(16.0, 100.0 / (z * z));
  // Más adentro de lo que se midió todavía es sólido, pero cada vez menos seguro: sin esto, a una pared lisa, donde las fotos no se
  // ponen de acuerdo por unos centímetros, las pocas que se pasan de largo le abren un hueco.
  if (d < -job.trunc) { w *= 0.35 * (DEEP + d / job.trunc) / (DEEP - 1.0); }
  cells[at] = pack2x16float(vec2f((old.x * old.y + clamp(d / job.trunc, -1.0, 1.0) * w) / (old.y + w), min(old.y + w, 60000.0)));
}
`;

/** Pasa el volumen a un byte por celda: -127 a 127, y -128 donde ninguna foto llegó. En `thin`, el voto de cada celda de lo fino. */
const SQUEEZE = /* wgsl */ `
@group(0) @binding(0) var<storage, read> cells: array<u32>;
@group(0) @binding(1) var<storage, read_write> out: array<u32>;
@group(0) @binding(2) var<uniform> least: vec4f;
@group(0) @binding(3) var<storage, read> votes: array<u32>;
@group(0) @binding(4) var<storage, read_write> thin: array<u32>;

@compute @workgroup_size(4, 4, 4)
fn squeeze(@builtin(global_invocation_id) id: vec3u) {
  let at = id.x + ${BRICK / 4}u * (id.y + ${BRICK}u * id.z);
  var word = 0u;
  var fine = 0u;
  for (var i = 0u; i < 4u; i++) {
    let c = unpack2x16float(cells[at * 4u + i]);
    // Para saber que hay aire basta con menos fotos que para poner una superficie.
    let v = select(-128, i32(round(clamp(c.x, -1.0, 1.0) * 127.0)), c.y > select(least.x, least.y, c.x > 0.9));
    word |= (u32(v) & 255u) << (8u * i);
    let n = votes[at * 4u + i];
    let hits = f32(n & 65535u);
    let share = hits / max(1.0, hits + f32(n >> 16u));
    // Aire según todas las fotos juntas, pero varias ven algo justo ahí. Para empezar un pedazo hacen falta más.
    if (v > 30 && hits >= least.z && share >= least.w) {
      fine |= (min(127u, u32(share * 254.0)) | select(0u, 128u, hits >= 1.6 * least.z && share >= 2.0 * least.w)) << (8u * i);
    }
  }
  out[at] = word;
  thin[at] = fine;
}
`;

/** Cuánto se achica la foto en colores que sirve para emparejar los tonos (dos veces: esta, y cuatro veces más). */
const TINY = 4;

/** Endereza la foto (le quita la curva del lente) y la reduce, y hace las copias más chicas. */
const FLATTEN = /* wgsl */ `${SLID}${PHOTO}
struct Lens { size: vec2f, focal: f32, k1: f32, f: f32, cx: f32, cy: f32, k2: f32, p1: f32, p2: f32, w: f32, h: f32, slide: vec4f, plane: vec4f, planar: f32 }
@group(0) @binding(0) var<uniform> lens: Lens;
@group(0) @binding(1) var photo: texture_2d<f32>;
@group(0) @binding(2) var smooth_: sampler;
@group(0) @binding(3) var blue: texture_2d<f32>;
@group(0) @binding(4) var red: texture_2d<f32>;

@vertex fn whole(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(f32(i32(i & 1u) * 4 - 1), f32(i32(i >> 1u) * 4 - 1), 0.0, 1.0);
}

fn tone(p: vec2f) -> f32 {
  let q = slid((p - 0.5 * lens.size) / lens.focal, lens.slide, lens.plane, lens.cy / lens.f, lens.h / lens.f);
  let r = dot(q, q);
  let d = 1.0 + r * (lens.k1 + r * lens.k2);
  let x = q.x * d + 2.0 * lens.p1 * q.x * q.y + lens.p2 * (r + 2.0 * q.x * q.x);
  let y = q.y * d + lens.p1 * (r + 2.0 * q.y * q.y) + 2.0 * lens.p2 * q.x * q.y;
  let at = vec2f((x * lens.f + lens.cx) / lens.w, (y * lens.f + lens.cy) / lens.h);
  // Lo que la cámara no alcanzó a ver queda negro parejo, que no casa con nada.
  if (any(at < vec2f(0.0)) || any(at > vec2f(1.0))) { return 0.0; }
  return grayOf(photo, smooth_, at, lens.planar);
}

@fragment fn flatten(@builtin(position) p: vec4f) -> @location(0) vec4f {
  var sum = 0.0;
  for (var i = 0; i < 9; i++) { sum += tone(p.xy + (vec2f(f32(i % 3), f32(i / 3)) - 1.0) / 3.0); }
  return vec4f(sum / 9.0);
}

/** La foto en colores, chica; transparente donde la cámara no vio. */
@fragment fn shrink(@builtin(position) p: vec4f) -> @location(0) vec4f {
  var sum = vec4f(0.0);
  for (var i = 0; i < 64; i++) {
    let q = slid(((p.xy + (vec2f(f32(i % 8), f32(i / 8)) - 3.5) / 8.0) * ${TINY}.0 - 0.5 * lens.size) / lens.focal, lens.slide, lens.plane, lens.cy / lens.f, lens.h / lens.f);
    let r = dot(q, q);
    let d = 1.0 + r * (lens.k1 + r * lens.k2);
    let x = q.x * d + 2.0 * lens.p1 * q.x * q.y + lens.p2 * (r + 2.0 * q.x * q.x);
    let y = q.y * d + lens.p1 * (r + 2.0 * q.y * q.y) + 2.0 * lens.p2 * q.x * q.y;
    let at = vec2f((x * lens.f + lens.cx) / lens.w, (y * lens.f + lens.cy) / lens.h);
    if (all(at > vec2f(0.0)) && all(at < vec2f(1.0))) { sum += vec4f(colorOf(photo, blue, red, smooth_, at, lens.planar), 1.0); }
  }
  return sum / 64.0;
}

@fragment fn quarter(@builtin(position) p: vec4f) -> @location(0) vec4f {
  let size = vec2f(textureDimensions(photo));
  var sum = vec4f(0.0);
  for (var i = 0; i < 16; i++) { sum += textureSampleLevel(photo, smooth_, (p.xy * 4.0 + (vec2f(f32(i % 4), f32(i / 4)) - 1.5) * 2.0) / size, 0.0); }
  return sum / 16.0;
}

/** Qué tan verde es, de 0 a 1, sin importar qué tan claro: 0.5 es gris. */
@fragment fn greener(@builtin(position) p: vec4f) -> @location(0) vec4f {
  let c = textureSampleLevel(photo, smooth_, p.xy / vec2f(textureDimensions(photo)), 0.0).rgb;
  return vec4f(0.5 + (2.0 * c.g - c.r - c.b) / (c.r + c.g + c.b + 0.15));
}

@fragment fn halve(@builtin(position) p: vec4f) -> @location(0) vec4f {
  return vec4f(textureSampleLevel(photo, smooth_, p.xy * 2.0 / vec2f(textureDimensions(photo)), 0.0).r);
}
`;

/** Cómo ve la foto B lo que ve la A: X_b = R X_a + t. */
export function between(A, B) {
  const out = new Float32Array(12);
  const d = [A.C[0] - B.C[0], A.C[1] - B.C[1], A.C[2] - B.C[2]];
  for (let i = 0; i < 3; i += 1) {
    for (let j = 0; j < 3; j += 1) out[i * 4 + j] = B.R[i * 3] * A.R[j * 3] + B.R[i * 3 + 1] * A.R[j * 3 + 1] + B.R[i * 3 + 2] * A.R[j * 3 + 2];
    out[i * 4 + 3] = B.R[i * 3] * d[0] + B.R[i * 3 + 1] * d[1] + B.R[i * 3 + 2] * d[2];
  }
  return out;
}

/**
 * `width`, `height`, `focal`: el tamaño y el foco de las fotos ya derechas; `lo`, `hi`: las distancias que se pueden guardar (m).
 */
export async function createStereo({ device }, { width, height, focal, lo, hi }) {
  const T = GPUTextureUsage;
  const B = GPUBufferUsage;
  /** Las filas de una textura se copian de a 256 bytes. */
  const stride = Math.ceil(width / 128) * 128;
  const smooth = device.createSampler({ magFilter: "linear", minFilter: "linear", mipmapFilter: "nearest", addressModeU: "clamp-to-edge", addressModeV: "clamp-to-edge" });
  const compute = (code) => {
    const module = device.createShaderModule({ code });
    return (entryPoint, constants) => device.createComputePipelineAsync({ layout: "auto", compute: { module, entryPoint, constants } });
  };
  const [stereo, packing, checking] = [compute(STEREO), compute(PACK), compute(CHECK)];
  const flattening = device.createShaderModule({ code: FLATTEN });
  const draw = (entryPoint, format = GRAY) => device.createRenderPipelineAsync({ layout: "auto", vertex: { module: flattening, entryPoint: "whole" }, fragment: { module: flattening, entryPoint, targets: [{ format }] }, primitive: { topology: "triangle-list" } });
  const [start, enlarge, improve, sharpen, pack, check, trimming, picking, fusing, squeezing, flatten, halve, shrink, quarter, greener] = await Promise.all([stereo("start"), stereo("enlarge"), stereo("improve"), compute(SHARP)("sharpen", { STEP: 1 }), packing("pack"), checking("check"), compute(TRIM)("trim"), compute(PICK)("pick"), compute(FUSE)("fuse"), compute(SQUEEZE)("squeeze"), draw("flatten"), draw("halve"), draw("shrink", "rgba8unorm"), draw("quarter", "rgba8unorm"), draw("greener", "r8unorm")]);

  const stack = device.createTexture({ size: [width, height, VIEWS + 1], mipLevelCount: LEVELS, format: GRAY, usage: T.TEXTURE_BINDING | T.COPY_DST });
  const deep = device.createTexture({ size: [width, height, VIEWS + 1], format: "r16uint", usage: T.TEXTURE_BINDING | T.COPY_DST });
  const planes = [0, 1].map(() => device.createBuffer({ size: width * height * 16, usage: B.STORAGE | B.COPY_SRC }));
  const costs = device.createBuffer({ size: width * height * 4, usage: B.STORAGE | B.COPY_SRC });
  const chosen = device.createBuffer({ size: width * height * 4, usage: B.STORAGE });
  const packed = device.createBuffer({ size: stride * height * 2, usage: B.STORAGE | B.COPY_SRC });
  const photos = new Map();
  /** Cada foto en colores, 16 veces más chica: su tono sin los detalles. */
  const tones = new Map();
  const greens = new Map();
  const depths = new Map();
  const checked = new Map();
  /** Las mismas distancias sin la orilla de más, para lo fino. */
  const trimmed = new Map();
  const spare = [];

  /** `photo`: como la da createOpeners. */
  function setPhoto(id, photo, { lens, size: [w, h], slide }) {
    const full = photoOnCard(device, photo);
    const uniform = device.createBuffer({ size: 96, usage: B.UNIFORM | B.COPY_DST });
    device.queue.writeBuffer(uniform, 0, new Float32Array([width, height, focal, lens[3], lens[0], lens[1], lens[2], lens[4], lens[5], lens[6], w, h, ...slide, full.planar]));
    const texture = device.createTexture({ size: [width, height], mipLevelCount: LEVELS, format: GRAY, usage: T.TEXTURE_BINDING | T.RENDER_ATTACHMENT | T.COPY_SRC });
    const encoder = device.createCommandEncoder();
    const [first, blue, red] = full.views;
    /** Sin `from`, sale de la foto. */
    const paint = (pipeline, to, from = null) => {
      const entries = [{ binding: 1, resource: from ?? first }, { binding: 2, resource: smooth }];
      if (!from) entries.push({ binding: 0, resource: { buffer: uniform } });
      if (pipeline === shrink) entries.push({ binding: 3, resource: blue }, { binding: 4, resource: red });
      const pass = encoder.beginRenderPass({ colorAttachments: [{ view: to, loadOp: "clear", storeOp: "store" }] });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries }));
      pass.draw(3);
      pass.end();
    };
    const mip = (level) => texture.createView({ baseMipLevel: level, mipLevelCount: 1 });
    for (let level = 0; level < LEVELS; level += 1) paint(level ? halve : flatten, mip(level), level ? mip(level - 1) : null);
    const colors = (by, format = "rgba8unorm") => device.createTexture({ size: [Math.ceil(width / by), Math.ceil(height / by)], format, usage: T.TEXTURE_BINDING | T.RENDER_ATTACHMENT });
    const [middle, tone, green] = [colors(TINY), colors(TINY * 4), colors(TINY, "r8unorm")];
    paint(shrink, middle.createView());
    paint(quarter, tone.createView(), middle.createView());
    paint(greener, green.createView(), middle.createView());
    device.queue.submit([encoder.finish()]);
    middle.destroy();
    tones.get(id)?.destroy();
    tones.set(id, tone);
    greens.get(id)?.destroy();
    greens.set(id, green);
    full.destroy();
    uniform.destroy();
    photos.set(id, texture);
  }

  /** Los datos de una vuelta. `poses`: la foto y sus vecinas. */
  function jobBuffer({ poses, level = 0, near = lo, far = hi, seed = 0, color = 0, grain = 0.6 }) {
    const raw = new ArrayBuffer(64 + VIEWS * 48);
    const [i, u, f] = [new Int32Array(raw), new Uint32Array(raw), new Float32Array(raw)];
    i.set([width >> level, height >> level, stride]);
    f.set([level, focal / 2 ** level, near, far], 3);
    u.set([seed, poses.length - 1, color], 7);
    f.set([lo, hi, grain], 10);
    poses.slice(1).forEach((pose, k) => f.set(between(poses[0], pose), 16 + k * 12));
    const buffer = device.createBuffer({ size: raw.byteLength, usage: B.UNIFORM | B.COPY_DST });
    device.queue.writeBuffer(buffer, 0, raw);
    spare.push(buffer);
    return buffer;
  }

  function run(encoder, pipeline, entries, w, h) {
    const pass = encoder.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: entries.map(([binding, resource]) => ({ binding, resource })) }));
    pass.dispatchWorkgroups(Math.ceil(w / 8), Math.ceil(h / 8));
    pass.end();
  }

  const keep = (encoder, into, id) => {
    const texture = device.createTexture({ size: [width, height], format: "r16uint", usage: T.TEXTURE_BINDING | T.COPY_DST | T.COPY_SRC });
    encoder.copyBufferToTexture({ buffer: packed, bytesPerRow: stride * 2 }, { texture }, [width, height]);
    into.get(id)?.destroy();
    into.set(id, texture);
  };
  const clean = () => {
    for (const buffer of spare.splice(0)) buffer.destroy();
  };

  /**
   * Mide la foto `ids[0]` contra las demás, con lo que hay entre `near` y `far` metros. `poses`, en el mismo orden; `grain`: el ruido
   * que se le supone. Con menos, las manchas leves de una pared pintada alcanzan para medirla.
   */
  async function measure(ids, poses, near, far, grain = 0.6, turns = [8, 4, 3, 2]) {
    let encoder = device.createCommandEncoder();
    ids.forEach((id, layer) => {
      for (let level = 0; level < LEVELS; level += 1) encoder.copyTextureToTexture({ texture: photos.get(id), mipLevel: level }, { texture: stack, mipLevel: level, origin: [0, 0, layer] }, [width >> level, height >> level]);
    });
    device.queue.submit([encoder.finish()]);
    let now = 0;
    let seed = 1;
    const view = stack.createView({ dimension: "2d-array" });
    for (let level = LEVELS - 1; level >= 0; level -= 1) {
      const [w, h] = [width >> level, height >> level];
      const common = (extra) => [[0, { buffer: jobBuffer({ poses, level, near, far, grain, seed: seed++, ...extra }) }], [1, view], [2, smooth], [3, { buffer: planes[now] }], [4, { buffer: costs }], [6, { buffer: chosen }]];
      encoder = device.createCommandEncoder();
      if (level === LEVELS - 1) run(encoder, start, common(), w, h);
      else {
        now = 1 - now;
        run(encoder, enlarge, [...common(), [5, { buffer: planes[1 - now] }]], w, h);
      }
      device.queue.submit([encoder.finish()]);
      for (let turn = 0; turn < turns[LEVELS - 1 - level]; turn += 1) {
        for (const color of [0, 1]) {
          encoder = device.createCommandEncoder();
          run(encoder, improve, common({ color }), w / 2, h);
          device.queue.submit([encoder.finish()]);
        }
      }
      if (level) continue;
      for (const color of [0, 1]) {
        encoder = device.createCommandEncoder();
        run(encoder, sharpen, common({ color }), w / 2, h);
        device.queue.submit([encoder.finish()]);
      }
    }
    encoder = device.createCommandEncoder();
    run(encoder, pack, [[0, { buffer: jobBuffer({ poses }) }], [3, { buffer: planes[now] }], [4, { buffer: costs }], [5, { buffer: packed }]], stride / 2, height);
    keep(encoder, depths, ids[0]);
    device.queue.submit([encoder.finish()]);
    await device.queue.onSubmittedWorkDone();
    clean();
  }

  /** Quita de la foto `ids[0]` lo que las demás no confirman. */
  async function confirm(ids, poses) {
    const encoder = device.createCommandEncoder();
    ids.forEach((id, layer) => encoder.copyTextureToTexture({ texture: depths.get(id) }, { texture: deep, origin: [0, 0, layer] }, [width, height]));
    run(encoder, check, [[0, { buffer: jobBuffer({ poses }) }], [1, deep.createView({ dimension: "2d-array" })], [5, { buffer: packed }]], stride / 2, height);
    keep(encoder, checked, ids[0]);
    device.queue.submit([encoder.finish()]);
    await device.queue.onSubmittedWorkDone();
    clean();
  }

  /** Prepara las distancias de una foto para buscar lo fino. Hace falta antes de `fuse`. */
  async function trim(id) {
    const encoder = device.createCommandEncoder();
    run(encoder, trimming, [[0, { buffer: jobBuffer({ poses: [] }) }], [1, checked.get(id).createView()], [5, { buffer: packed }]], stride / 2, height);
    keep(encoder, trimmed, id);
    device.queue.submit([encoder.finish()]);
    await device.queue.onSubmittedWorkDone();
    clean();
  }

  /** Las distancias de una foto como salen de la tarjeta, en filas de `stride` números. */
  async function raw(id, from = checked) {
    const back = device.createBuffer({ size: stride * 2 * height, usage: B.MAP_READ | B.COPY_DST });
    const encoder = device.createCommandEncoder();
    encoder.copyTextureToBuffer({ texture: from.get(id) }, { buffer: back, bytesPerRow: stride * 2 }, [width, height]);
    device.queue.submit([encoder.finish()]);
    await back.mapAsync(GPUMapMode.READ);
    const out = new Uint16Array(back.getMappedRange()).slice();
    back.destroy();
    return out;
  }
  /** A cuántos metros queda cada número de los que guarda la tarjeta. */
  const table = Float32Array.from({ length: 65536 }, (_, v) => 1 / (((v - 1) / 65533) * (1 / lo - 1 / hi) + 1 / hi));
  const metres = (v) => table[v];

  /** Las distancias de una foto en metros (0 donde no se sabe). */
  async function read(id, from = checked) {
    const d = await raw(id, from);
    const out = new Float32Array(width * height);
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (d[y * stride + x]) out[y * width + x] = metres(d[y * stride + x]);
    return out;
  }

  /** Los puntos medidos de una foto, uno de cada `step` píxeles, en metros: [x, y, z, x, y, z…]. */
  async function points(id, { R, C }, step) {
    const [w, h] = [width, height].map((v) => Math.floor((v - (step >> 1) - 1) / step) + 1);
    const [job, some, back] = [[16, B.UNIFORM | B.COPY_DST], [w * h * 4, B.STORAGE | B.COPY_SRC], [w * h * 4, B.MAP_READ | B.COPY_DST]].map(([size, usage]) => device.createBuffer({ size, usage }));
    device.queue.writeBuffer(job, 0, new Int32Array([w, h, step, 0]));
    const encoder = device.createCommandEncoder();
    run(encoder, picking, [[0, { buffer: job }], [1, checked.get(id).createView()], [2, { buffer: some }]], w, h);
    encoder.copyBufferToBuffer(some, 0, back, 0, w * h * 4);
    device.queue.submit([encoder.finish()]);
    await back.mapAsync(GPUMapMode.READ);
    const d = new Uint32Array(back.getMappedRange());
    const out = new Float32Array(w * h * 3);
    let n = 0;
    for (let v = 0, i = 0; v < h; v += 1) {
      const y = v * step + (step >> 1);
      for (let u = 0; u < w; u += 1, i += 1) {
        if (!d[i]) continue;
        const z = metres(d[i]);
        const a = ((u * step + (step >> 1) + 0.5 - width / 2) / focal) * z;
        const b = ((y + 0.5 - height / 2) / focal) * z;
        for (let c = 0; c < 3; c += 1, n += 1) out[n] = R[c] * a + R[3 + c] * b + R[6 + c] * z + C[c];
      }
    }
    for (const buffer of [job, some, back]) buffer.destroy();
    return out.slice(0, n);
  }

  /** Suelta las texturas de una de las listas. */
  function forget(list) {
    for (const texture of list.values()) texture.destroy();
    list.clear();
  }

  function destroy() {
    for (const list of [photos, tones, greens, depths, checked, trimmed]) forget(list);
    for (const b of [stack, deep, ...planes, costs, chosen, packed]) b.destroy();
  }

  /**
   * Une las distancias de todas las fotos en los bloques `bricks` ([x, y, z] de su primera celda, en metros). `views`:
   * [{id, pose}]; `thin`: {hits, share, band}, lo que hace falta para contar una celda de lo fino. Llama a `done(i, Int8Array,
   * Uint32Array)` con cada bloque ya lleno y sus celdas de lo fino, cada una `celda << 8 | voto`.
   */
  async function fuse(bricks, views, voxel, trunc, least, thin, done, stop = () => false) {
    const cells = device.createBuffer({ size: BATCH * BRICK ** 3 * 4, usage: B.STORAGE | B.COPY_DST });
    const votes = device.createBuffer({ size: BATCH * BRICK ** 3 * 4, usage: B.STORAGE | B.COPY_DST });
    const [small, fine] = [0, 1].map(() => device.createBuffer({ size: BATCH * BRICK ** 3, usage: B.STORAGE | B.COPY_SRC }));
    // Dos juegos de lo que se trae: mientras se guarda una tanda, la tarjeta ya va llenando la que sigue.
    const backs = [0, 1].map(() => [0, 1].map(() => device.createBuffer({ size: BATCH * BRICK ** 3, usage: B.MAP_READ | B.COPY_DST })));
    const where = device.createBuffer({ size: BATCH * 16, usage: B.STORAGE | B.COPY_DST });
    const limit = device.createBuffer({ size: 16, usage: B.UNIFORM | B.COPY_DST });
    device.queue.writeBuffer(limit, 0, new Float32Array([least, least * 0.4, thin.hits, thin.share]));
    const half = (BRICK * voxel) / 2;
    const radius = half * Math.sqrt(3);
    const slope = Math.hypot(1, width / 2 / focal);
    const rise = Math.hypot(1, height / 2 / focal);
    let before = Promise.resolve();
    try {
      for (let first = 0; first < bricks.length && !stop(); first += BATCH) {
        const [back, fineBack] = backs[(first / BATCH) % 2];
        const mine = bricks.slice(first, first + BATCH);
        device.queue.writeBuffer(where, 0, new Float32Array(mine.flatMap(([x, y, z]) => [x, y, z, 0])));
        let encoder = device.createCommandEncoder();
        encoder.clearBuffer(cells);
        encoder.clearBuffer(votes);
        for (const { id, pose: { R, C } } of views) {
          const seen = [];
          mine.forEach(([x, y, z], i) => {
            const d = [x + half - C[0], y + half - C[1], z + half - C[2]];
            const [u, v, w] = [0, 3, 6].map((r) => R[r] * d[0] + R[r + 1] * d[1] + R[r + 2] * d[2]);
            if (w > -radius && Math.abs(u) < (w * width) / 2 / focal + radius * slope && Math.abs(v) < (w * height) / 2 / focal + radius * rise) seen.push(i);
          });
          if (!seen.length) continue;
          const raw = new ArrayBuffer(80);
          new Int32Array(raw).set([width, height]);
          new Float32Array(raw).set([focal, trunc, lo, hi, voxel, Math.max(thin.band, voxel)], 2);
          for (let r = 0; r < 3; r += 1) new Float32Array(raw).set([R[r * 3], R[r * 3 + 1], R[r * 3 + 2], -(R[r * 3] * C[0] + R[r * 3 + 1] * C[1] + R[r * 3 + 2] * C[2])], 8 + r * 4);
          const uniform = device.createBuffer({ size: 80, usage: B.UNIFORM | B.COPY_DST });
          const list = device.createBuffer({ size: seen.length * 4, usage: B.STORAGE | B.COPY_DST });
          device.queue.writeBuffer(uniform, 0, raw);
          device.queue.writeBuffer(list, 0, new Uint32Array(seen));
          spare.push(uniform, list);
          const pass = encoder.beginComputePass();
          pass.setPipeline(fusing);
          pass.setBindGroup(0, device.createBindGroup({ layout: fusing.getBindGroupLayout(0), entries: [{ buffer: uniform }, checked.get(id).createView(), { buffer: where }, { buffer: list }, { buffer: cells }, { buffer: votes }, trimmed.get(id).createView()].map((resource, binding) => ({ binding, resource })) }));
          pass.dispatchWorkgroups(BRICK / 4, BRICK / 4, (BRICK / 4) * seen.length);
          pass.end();
          device.queue.submit([encoder.finish()]);
          encoder = device.createCommandEncoder();
        }
        const pass = encoder.beginComputePass();
        pass.setPipeline(squeezing);
        pass.setBindGroup(0, device.createBindGroup({ layout: squeezing.getBindGroupLayout(0), entries: [{ buffer: cells }, { buffer: small }, { buffer: limit }, { buffer: votes }, { buffer: fine }].map((resource, binding) => ({ binding, resource })) }));
        pass.dispatchWorkgroups(BRICK / 16, BRICK / 4, (BRICK / 4) * mine.length);
        pass.end();
        const long = mine.length * BRICK ** 3;
        encoder.copyBufferToBuffer(small, 0, back, 0, long);
        encoder.copyBufferToBuffer(fine, 0, fineBack, 0, long);
        device.queue.submit([encoder.finish()]);
        const mapped = Promise.all([back, fineBack].map((buffer) => buffer.mapAsync(GPUMapMode.READ, 0, long)));
        const old = spare.splice(0);
        const mineDone = before.then(() => mapped).then(() => {
          const all = new Int8Array(back.getMappedRange(0, long));
          const marks = fineBack.getMappedRange(0, long);
          mine.forEach((_, i) => done(first + i, all.slice(i * BRICK ** 3, (i + 1) * BRICK ** 3), marked(new Uint32Array(marks, i * BRICK ** 3, BRICK ** 3 / 4))));
          back.unmap();
          fineBack.unmap();
          for (const buffer of old) buffer.destroy();
        });
        const last = before;
        before = mineDone;
        await last;
      }
      await before;
    } finally {
      await before.catch(() => {});
      for (const b of [cells, votes, small, fine, ...backs.flat(), where, limit]) b.destroy();
    }
  }

  return { setPhoto, measure, confirm, trim, read, points, forget, destroy, fuse, photos, tones, greens, depths, checked, trimmed, stride };
}

/** Las celdas con voto de un bloque (cuatro por palabra), cada una `celda << 8 | voto`. */
function marked(words) {
  const out = [];
  for (let w = 0; w < words.length; w += 1) {
    if (!words[w]) continue;
    for (let k = 0; k < 4; k += 1) {
      const vote = (words[w] >>> (8 * k)) & 255;
      if (vote) out.push(((w * 4 + k) << 8) | vote);
    }
  }
  return Uint32Array.from(out);
}
