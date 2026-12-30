// Busca los cables (dense-wires.js): la tarjeta gráfica saca las líneas finas de cada foto, y unos hilos aparte hacen las cuentas mientras se
// arma lo demás, para no sumarle tiempo al modelo.
import { RIDGE } from "./dense-wires.js?v=20261229h";

const [SMALL, LARGE] = RIDGE.sizes;
const reach = (s) => Math.ceil(3 * s);
/** Los pesos de una línea de medio ancho `s`: lo que hay, su cambio y el cambio del cambio. */
function weights(s) {
  const r = reach(s);
  const g = Array.from({ length: 2 * r + 1 }, (_, i) => Math.exp(-((i - r) ** 2) / 2 / s / s));
  const all = g.reduce((a, b) => a + b, 0);
  const g2 = g.map((v, i) => (((i - r) / s) ** 2 - 1) * (v / all));
  const off = g2.reduce((a, b) => a + b, 0) / g2.length;
  return g.map((v, i) => [v / all, ((i - r) / s) * (v / all), g2[i] - off]);
}
const table = (name, s) => `const ${name} = array<vec3f, ${2 * reach(s) + 1}>(${weights(s).map((w) => `vec3f(${w.map((v) => v.toFixed(8)).join(", ")})`).join(", ")});`;

/** A lo ancho. La foto en logaritmo: así una línea resalta igual al sol que a la sombra. */
const ACROSS = /* wgsl */ `
@group(0) @binding(0) var photo: texture_2d<f32>;
@group(0) @binding(1) var small: texture_storage_2d<rgba16float, write>;
@group(0) @binding(2) var large: texture_storage_2d<rgba16float, write>;
${table("A", SMALL)}
${table("B", LARGE)}
fn light(p: vec2i) -> f32 { return log(textureLoad(photo, clamp(p, vec2i(0), vec2i(textureDimensions(photo)) - 1), 0).r + 0.06); }
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
  let p = vec2i(id.xy);
  if (any(id.xy >= textureDimensions(photo))) { return; }
  var a = vec3f(0.0);
  var b = vec3f(0.0);
  for (var k = -${reach(LARGE)}; k <= ${reach(LARGE)}; k++) {
    let v = light(p + vec2i(k, 0));
    if (abs(k) <= ${reach(SMALL)}) { a += A[k + ${reach(SMALL)}] * v; }
    b += B[k + ${reach(LARGE)}] * v;
  }
  textureStore(small, p, vec4f(a, 0.0));
  textureStore(large, p, vec4f(b, 0.0));
}
`;

/** A lo alto: qué tan fuerte es la línea que pasa por cada píxel y hacia dónde va. */
const DOWN = /* wgsl */ `
@group(0) @binding(0) var small: texture_2d<f32>;
@group(0) @binding(1) var large: texture_2d<f32>;
@group(0) @binding(2) var lines: texture_storage_2d<rgba16float, write>;
${table("A", SMALL)}
${table("B", LARGE)}
/** Lo que cambia a través, sin lo que cambia a lo largo: un punto suelto no es una línea. */
fn line(xx: f32, yy: f32, both: f32) -> vec2f {
  let mean = 0.5 * (xx + yy);
  let apart = 0.5 * (xx - yy);
  let half_ = length(vec2f(apart, both));
  let angle = 0.5 * atan2(both, apart) + select(0.0, 1.5707963, mean > 0.0);
  return vec2f(abs(mean) + half_ - 1.5 * abs(abs(mean) - half_), angle);
}
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
  let size = vec2i(textureDimensions(small));
  let p = vec2i(id.xy);
  if (any(p >= size)) { return; }
  var a = vec3f(0.0);
  var b = vec3f(0.0);
  for (var k = -${reach(LARGE)}; k <= ${reach(LARGE)}; k++) {
    let q = clamp(p + vec2i(0, k), vec2i(0), size - 1);
    if (abs(k) <= ${reach(SMALL)}) {
      let s = textureLoad(small, q, 0).xyz;
      let w = A[k + ${reach(SMALL)}];
      a += vec3f(s.z * w.x, s.x * w.z, s.y * w.y);
    }
    let l = textureLoad(large, q, 0).xyz;
    let w = B[k + ${reach(LARGE)}];
    b += vec3f(l.z * w.x, l.x * w.z, l.y * w.y);
  }
  let u = line(a.x, a.y, a.z);
  let v = line(b.x, b.y, b.z);
  textureStore(lines, p, vec4f(select(v, u, u.x > v.x), 0.0, 0.0));
}
`;

/** Los puntos de las líneas: el lomo, si resalta para el mismo lado de lo que tiene a izquierda y a derecha, con lo que hay detrás. */
const PICK = /* wgsl */ `
@group(0) @binding(0) var photo: texture_2d<f32>;
@group(0) @binding(1) var lines: texture_2d<f32>;
@group(0) @binding(2) var depths: texture_2d<u32>;
@group(0) @binding(3) var<storage, read_write> count: atomic<u32>;
@group(0) @binding(4) var<storage, read_write> list: array<u32>;
@group(0) @binding(5) var smooth_: sampler;
fn light(p: vec2f) -> f32 {
  let v = textureSampleLevel(photo, smooth_, p / vec2f(textureDimensions(photo)), 0.0).r;
  return select(-99.0, log(v + 0.06), v > 0.004);
}
fn behind(p: vec2f, size: vec2i) -> u32 {
  let q = vec2i(floor(p));
  if (any(q < vec2i(0)) || any(q >= size)) { return 0u; }
  return textureLoad(depths, q, 0).r;
}
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
  let size = vec2i(textureDimensions(photo));
  let p = vec2i(id.xy);
  if (any(p < vec2i(15)) || any(p >= size - 15)) { return; }
  let l = textureLoad(lines, p, 0).xy;
  if (l.x < ${RIDGE.low}) { return; }
  let n = vec2f(-sin(l.y), cos(l.y));
  let d = vec2i(round(n));
  let up = textureLoad(lines, p + d, 0).x;
  let down = textureLoad(lines, p - d, 0).x;
  if (l.x < up || l.x < down) { return; }
  let off = clamp(0.5 * (up - down) / max(1e-6, 2.0 * l.x - up - down), -0.5, 0.5) * length(vec2f(d));
  let c = vec2f(p) + 0.5 + n * off;
  let here = light(c);
  let left = here - (light(c + 4.0 * n) + light(c + 5.0 * n) + light(c + 6.0 * n)) / 3.0;
  let right = here - (light(c - 4.0 * n) + light(c - 5.0 * n) + light(c - 6.0 * n)) / 3.0;
  if (left * right <= 0.0 || min(abs(left), abs(right)) < ${RIDGE.stands} || max(abs(left), abs(right)) > 9.0) { return; }
  // Una línea sigue: la mancha suelta, que es casi todo lo que hay en el monte y el asfalto, se descarta aquí.
  let along = vec2f(cos(l.y), sin(l.y));
  var goes = 0;
  for (var k = -3; k <= 3; k++) {
    if (k == 0) { continue; }
    var found = 0;
    for (var m = -1; m <= 1; m++) {
      let q = textureLoad(lines, vec2i(floor(c + along * f32(k) * 4.0 + n * f32(m))), 0).xy;
      if (q.x >= ${RIDGE.low} && abs(cos(q.y - l.y)) > 0.95) { found = 1; }
    }
    goes += found;
  }
  if (goes < 5) { return; }
  let at = atomicAdd(&count, 1u);
  if ((at + 1u) * 3u > arrayLength(&list)) { return; }
  let angle = u32(round(fract(l.y / 3.14159265) * 256.0)) & 255u;
  let stands = u32(clamp(min(abs(left), abs(right)) * 100.0, 0.0, 127.0)) | select(0u, 128u, left > 0.0);
  let force = u32(clamp(l.x * 500.0, 0.0, 255.0));
  list[at * 3u] = u32(c.x * 16.0) | (u32(c.y * 16.0) << 16u);
  list[at * 3u + 1u] = angle | (stands << 8u) | (force << 16u);
  list[at * 3u + 2u] = behind(c + 14.0 * n, size) | (behind(c - 14.0 * n, size) << 16u);
}
`;

/** Lo más que se guarda de una foto (puntos). */
const MOST = 220000;

/** Da {of(gray, checked)}: los puntos de las líneas de una foto, de a tres números (ver PICK), y {destroy()}. Se pueden pedir varias a la vez. */
export async function createLines({ device }, width, height) {
  const [T, B] = [globalThis.GPUTextureUsage, globalThis.GPUBufferUsage];
  const pipeline = (code) => device.createComputePipelineAsync({ layout: "auto", compute: { module: device.createShaderModule({ code }), entryPoint: "main" } });
  const [across, down, pick] = await Promise.all([ACROSS, DOWN, PICK].map(pipeline));
  const plane = () => device.createTexture({ size: [width, height], format: "rgba16float", usage: T.TEXTURE_BINDING | T.STORAGE_BINDING });
  const [small, large, lines] = [plane(), plane(), plane()];
  const smooth = device.createSampler({ magFilter: "linear", minFilter: "linear" });
  const count = device.createBuffer({ size: 4, usage: B.STORAGE | B.COPY_SRC | B.COPY_DST });
  const list = device.createBuffer({ size: MOST * 12, usage: B.STORAGE | B.COPY_SRC });
  const spare = [];
  return {
    async of(gray, checked) {
      const back = spare.pop() ?? device.createBuffer({ size: 4 + MOST * 12, usage: B.MAP_READ | B.COPY_DST });
      const encoder = device.createCommandEncoder();
      encoder.clearBuffer(count);
      const run = (shader, resources) => {
        const pass = encoder.beginComputePass();
        pass.setPipeline(shader);
        pass.setBindGroup(0, device.createBindGroup({ layout: shader.getBindGroupLayout(0), entries: resources.map((resource, binding) => ({ binding, resource })) }));
        pass.dispatchWorkgroups(Math.ceil(width / 8), Math.ceil(height / 8));
        pass.end();
      };
      const photo = gray.createView();
      run(across, [photo, small.createView(), large.createView()]);
      run(down, [small.createView(), large.createView(), lines.createView()]);
      run(pick, [photo, lines.createView(), checked.createView(), { buffer: count }, { buffer: list }, smooth]);
      encoder.copyBufferToBuffer(count, 0, back, 0, 4);
      encoder.copyBufferToBuffer(list, 0, back, 4, MOST * 12);
      device.queue.submit([encoder.finish()]);
      await back.mapAsync(globalThis.GPUMapMode.READ);
      const all = new Uint32Array(back.getMappedRange());
      const out = all.slice(1, 1 + 3 * Math.min(MOST, all[0]));
      back.unmap();
      spare.push(back);
      return out;
    },
    destroy: () => [small, large, lines, count, list, ...spare].forEach((thing) => thing.destroy()),
  };
}

/** Los hilos que hacen las cuentas. Conviene abrirlos antes: no arrancan mientras el que los pide está ocupado. */
export const wireWorkers = () => Array.from({ length: Math.max(1, Math.min(8, (globalThis.navigator.hardwareConcurrency >> 2) || 1)) }, () => new Worker(new URL("./dense-wires-worker.js?v=20261229h", import.meta.url), { type: "module" }));

/**
 * Busca los cables entre `workers` (los de `wireWorkers`). `poses`: las de todas las fotos. Da {add(i, gray, checked)}, que saca las líneas de la
 * foto `i` (cuando termina, ya no hace falta la foto); {found()}, que con todas las líneas da los cables (`wiresFrom`), en metros del terreno, y {stop()}.
 */
export async function wireSearch(gpu, workers, { width, height, focal, lo, hi }, poses) {
  const turns = workers.map(() => Promise.resolve());
  const ask = (k, message, move) => {
    const answer = turns[k].then(() => new Promise((ok, fail) => {
      workers[k].onmessage = ({ data }) => ok(data);
      workers[k].onerror = (event) => fail(new Error(event.message || "Falló un hilo"));
      workers[k].postMessage(message, move);
    }));
    turns[k] = answer.catch(() => {});
    return answer;
  };
  const source = await createLines(gpu, width, height);
  const lines = poses.map(() => null);
  const pending = [];
  const all = (message) => Promise.all(workers.map((_, k) => ask(k, { ...message, part: k, parts: workers.length })));
  return {
    async add(i, gray, checked) {
      const points = await source.of(gray, checked);
      const job = ask(pending.length % workers.length, { step: "lines", points, width, height, lo, hi }, [points.buffer]).then((found) => (lines[i] = found));
      job.catch(() => {});
      pending.push(job);
    },
    async found() {
      await Promise.all(pending);
      const kept = await all({ step: "floating", lines, poses: poses.map(({ R, C }) => ({ R, C })), width, height, focal });
      const pieces = (await all({ step: "pieces", kept: kept.flat() })).flat();
      const failed = (await all({ step: "failed", pieces })).flat();
      return ask(0, { step: "wires", pieces, failed });
    },
    stop() {
      source.destroy();
      for (const worker of workers) worker.terminate();
    },
  };
}
