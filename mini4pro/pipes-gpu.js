// Busca los tubos del techo (dense-pipes.js) con las fotos que ya están en la tarjeta gráfica, mientras un hilo aparte hace las cuentas:
// así no se suma tiempo al modelo.
import { CUT, CUTS, VIEWS } from "./dense-pipes.js?v=20261229g";

const LOOK = /* wgsl */ `
struct View { a: vec4f, b: vec4f, c: vec4f, eye: vec4f, size: vec2f, focal: f32, most: f32, first: u32, count: u32, wide: u32, cell: f32, x0: f32, y0: f32 }
@group(0) @binding(0) var<uniform> view: View;
@group(0) @binding(1) var photo: texture_2d<f32>;
@group(0) @binding(2) var smooth_: sampler;

/** Lo que esta foto ve en X, de 0 a 1, o -1 si no lo ve. */
fn look(X: vec3f) -> f32 {
  let Y = vec3f(dot(view.a.xyz, X) + view.a.w, dot(view.b.xyz, X) + view.b.w, dot(view.c.xyz, X) + view.c.w);
  let p = Y.xy / Y.z * view.focal + 0.5 * view.size;
  if (Y.z <= 0.0 || any(p < vec2f(8.0)) || any(p > view.size - 8.0)) { return -1.0; }
  let v = textureSampleLevel(photo, smooth_, p / view.size, 0.0).r;
  return select(-1.0, v, v > 0.004);
}
`;

/** El techo visto desde arriba: suma lo que ve cada foto en cada celda. */
const ABOVE = LOOK + /* wgsl */ `
@group(0) @binding(3) var<storage, read> z: array<f32>;
@group(0) @binding(4) var<storage, read_write> sum: array<vec2f>;
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
  let c = id.y * view.wide + id.x;
  if (id.x >= view.wide || c >= arrayLength(&z) || z[c] < -1e8) { return; }
  let X = vec3f(view.x0 + (f32(id.x) + 0.5) * view.cell, view.y0 + (f32(id.y) + 0.5) * view.cell, z[c]);
  if (distance(X.xy, view.eye.xy) > view.most * (view.eye.z - X.z)) { return; }
  let v = look(X);
  if (v >= 0.0) { sum[c] += vec2f(v, 1.0); }
}
`;

/** El corte a través de una línea, en cada punto y cada foto, sobre el techo. */
const ACROSS = LOOK + /* wgsl */ `
@group(0) @binding(3) var<storage, read> spots: array<vec4f>;
@group(0) @binding(4) var<storage, read> pairs: array<u32>;
@group(0) @binding(5) var<storage, read_write> cuts: array<f32>;
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= view.count * ${CUTS}u) { return; }
  let pair = view.first + id.x / ${CUTS}u;
  let k = id.x % ${CUTS}u;
  let s = spots[pairs[pair]];
  let along = vec2f(cos(s.w), sin(s.w));
  let middle = s.xy + vec2f(-along.y, along.x) * (f32(k) * ${CUT.step} - ${CUT.across});
  var sum = 0.0;
  for (var m = -${Math.round(CUT.along / CUT.every)}; m <= ${Math.round(CUT.along / CUT.every)}; m++) {
    let v = look(vec3f(middle + along * f32(m) * ${CUT.every}, s.z));
    if (v < 0.0) { sum = -1e6; break; }
    sum += v;
  }
  cuts[pair * ${CUTS}u + k] = sum / ${2 * Math.round(CUT.along / CUT.every) + 1}.0;
}
`;

/** Hasta qué inclinación sirve una foto: para ver el techo desde arriba, y para medir lo que sobresale (metros a un lado por metro de alto). */
const [STEEP, SLANT] = [0.75, 1.3];

/**
 * `views`: [{pose: {R, C}, gray: la foto derecha de createStereo}]; `origin`: la esquina del campo. Da {above(area), across(spots)}: lo
 * que ven las fotos, juntas, en cada celda de `area` (la de `searchArea`), y los cortes de cada punto (los de `probesOn`).
 */
export function createLook({ device }, { width, height, focal }, views, origin) {
  const { GPUBufferUsage: B } = globalThis;
  const smooth = device.createSampler({ magFilter: "linear", minFilter: "linear" });
  const pipeline = (code) => device.createComputePipeline({ layout: "auto", compute: { module: device.createShaderModule({ code }), entryPoint: "main" } });
  const eyes = views.map(({ pose: { C } }) => C.map((v, k) => v - origin[k]));
  const uniform = (i, most, { first = 0, count = 0, wide = 0, cell = 0, x0 = 0, y0 = 0 }) => {
    const { R } = views[i].pose;
    const data = new ArrayBuffer(112);
    const row = (r) => [R[r], R[r + 1], R[r + 2], -(R[r] * eyes[i][0] + R[r + 1] * eyes[i][1] + R[r + 2] * eyes[i][2])];
    new Float32Array(data, 0, 20).set([...row(0), ...row(3), ...row(6), ...eyes[i], 0, width, height, focal, most].slice(0, 20));
    new Uint32Array(data, 80, 3).set([first, count, wide]);
    new Float32Array(data, 92, 3).set([cell, x0, y0]);
    const buffer = device.createBuffer({ size: 112, usage: B.UNIFORM | B.COPY_DST });
    device.queue.writeBuffer(buffer, 0, data);
    return buffer;
  };
  const filled = (data, usage = B.STORAGE | B.COPY_DST) => {
    const buffer = device.createBuffer({ size: Math.max(16, data.byteLength), usage });
    device.queue.writeBuffer(buffer, 0, data);
    return buffer;
  };
  const back = async (encoder, from, size) => {
    const copy = device.createBuffer({ size, usage: B.COPY_DST | B.MAP_READ });
    encoder.copyBufferToBuffer(from, 0, copy, 0, size);
    device.queue.submit([encoder.finish()]);
    await copy.mapAsync(globalThis.GPUMapMode.READ);
    const out = new Float32Array(copy.getMappedRange().slice(0));
    copy.destroy();
    return out;
  };
  const run = (encoder, shader, i, buffers, uniforms, groups) => {
    const pass = encoder.beginComputePass();
    pass.setPipeline(shader);
    const entries = [{ buffer: uniforms }, views[i].gray.createView(), smooth, ...buffers.map((buffer) => ({ buffer }))].map((resource, binding) => ({ binding, resource }));
    pass.setBindGroup(0, device.createBindGroup({ layout: shader.getBindGroupLayout(0), entries }));
    pass.dispatchWorkgroups(...groups);
    pass.end();
  };

  async function above({ x0, y0, cell, w, h, z }) {
    const shader = pipeline(ABOVE);
    const heights = filled(z.map((v) => (v === v ? v : -1e9)));
    const sum = device.createBuffer({ size: w * h * 8, usage: B.STORAGE | B.COPY_SRC });
    const encoder = device.createCommandEncoder();
    const uniforms = views.map((_, i) => uniform(i, STEEP, { wide: w, cell, x0, y0 }));
    uniforms.forEach((u, i) => run(encoder, shader, i, [heights, sum], u, [Math.ceil(w / 8), Math.ceil(h / 8)]));
    const both = await back(encoder, sum, w * h * 8);
    for (const buffer of [heights, sum, ...uniforms]) buffer.destroy();
    return Float32Array.from({ length: w * h }, (_, c) => (both[c * 2 + 1] > 2 ? both[c * 2] / both[c * 2 + 1] : NaN));
  }

  /** Da {first, tans, blurs, cuts}: los de cada punto `s` van de first[s] a first[s + 1]. */
  async function across(spots) {
    const count = spots.length / 4;
    const chosen = views.map(() => []);
    const first = new Uint32Array(count + 1);
    const list = [];
    for (let s = 0; s < count; s += 1) {
      const [x, y, z, angle] = spots.subarray(s * 4, s * 4 + 4);
      const some = [];
      views.forEach(({ pose: { R } }, i) => {
        const [a, b, c] = [x - eyes[i][0], y - eyes[i][1], z - eyes[i][2]];
        if (Math.hypot(a, b) > -SLANT * c) return;
        const depth = R[6] * a + R[7] * b + R[8] * c;
        const [u, v] = [((R[0] * a + R[1] * b + R[2] * c) / depth) * focal, ((R[3] * a + R[4] * b + R[5] * c) / depth) * focal];
        const rim = 10 + ((CUT.across + CUT.along) * focal) / depth;
        if (Math.abs(u) > width / 2 - rim || Math.abs(v) > height / 2 - rim) return;
        some.push({ i, tan: (Math.sin(angle) * a - Math.cos(angle) * b) / -c, blur: (0.7 * depth) / focal });
      });
      // Repartidas entre las que lo ven de un lado y las que lo ven del otro.
      some.sort((p, q) => p.tan - q.tan);
      const n = Math.min(VIEWS, some.length);
      for (let k = 0; k < n; k += 1) list.push({ s, ...some[Math.floor(((k + 0.5) * some.length) / n)] });
      first[s + 1] = list.length;
    }
    if (!list.length) return { first, tans: new Float32Array(0), blurs: new Float32Array(0), cuts: new Float32Array(0) };
    list.forEach((p, k) => chosen[p.i].push(k));
    const order = chosen.flat();
    const shader = pipeline(ACROSS);
    const size = list.length * CUTS * 4;
    const [where, pairs] = [filled(spots), filled(Uint32Array.from(order, (k) => list[k].s))];
    const out = device.createBuffer({ size, usage: B.STORAGE | B.COPY_SRC });
    const encoder = device.createCommandEncoder();
    const uniforms = [];
    let from = 0;
    chosen.forEach((mine, i) => {
      if (!mine.length) return;
      uniforms.push(uniform(i, SLANT, { first: from, count: mine.length }));
      run(encoder, shader, i, [where, pairs, out], uniforms.at(-1), [Math.ceil((mine.length * CUTS) / 64)]);
      from += mine.length;
    });
    const mixed = await back(encoder, out, size);
    for (const buffer of [where, pairs, out, ...uniforms]) buffer.destroy();
    const cuts = new Float32Array(mixed.length);
    order.forEach((k, at) => cuts.set(mixed.subarray(at * CUTS, at * CUTS + CUTS), k * CUTS));
    return { first, tans: Float32Array.from(list, (p) => p.tan), blurs: Float32Array.from(list, (p) => p.blur), cuts };
  }

  return { above, across };
}

/** El hilo que hace las cuentas. Conviene abrirlo antes: no arranca mientras el que lo pide está ocupado. */
export const pipeWorker = () => new Worker(new URL("./dense-pipes-worker.js?v=20261229g", import.meta.url), { type: "module" });

/**
 * Busca los tubos, y cierra `worker` (el de `pipeWorker`). `columns`: {roofs, top, site, w, h, voxel}, lo de `roofsOf`, `topOf` y `siteOf`. Da {pipes, bare}, en metros desde
 * `origin` (`bare`: el techo sin lo que tiene encima, de `bareRoof`), o null si no hay techo donde buscar o las fotos se tomaron de muy lejos.
 */
export async function searchPipes(gpu, worker, { width, height, focal }, views, origin, columns) {
  const ask = (message, move) => new Promise((ok, fail) => {
    worker.onmessage = ({ data }) => ok(data);
    worker.onerror = (event) => fail(new Error(event.message || "Falló un hilo"));
    worker.postMessage(message, move);
  });
  try {
    const eyes = views.map(({ pose }) => pose.C[2] - origin[2]);
    const area = await ask({ step: "area", ...columns, eyes, focal });
    if (!area) return null;
    const look = createLook(gpu, { width, height, focal }, views, origin);
    const image = await look.above(area);
    const spots = await ask({ step: "lines", image }, [image.buffer]);
    if (!spots.length) return { pipes: [], ...(await ask({ step: "roof" })) };
    const { first, tans, blurs, cuts } = await look.across(spots);
    return await ask({ step: "pipes", first, tans, blurs, cuts }, [cuts.buffer]);
  } finally {
    worker.terminate();
  }
}
