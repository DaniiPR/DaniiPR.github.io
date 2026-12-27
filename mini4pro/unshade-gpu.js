// Los rayos hacia el sol y la textura sin sombras (unshade.js), en la tarjeta gráfica con WebGPU.

import { BOUNCE } from "./unshade.js?v=20261227h";

const RAYS = /* wgsl */ `
struct Node { lo: vec3f, a: u32, hi: vec3f, b: u32 }
struct Tri { p: vec3f, mark: u32, e1: vec3f, x: f32, e2: vec3f, y: f32 }
@group(0) @binding(0) var<storage, read> nodes: array<Node>;
@group(0) @binding(1) var<storage, read> tris: array<Tri>;

/** Si algo tapa el rayo que sale de \`o\` hacia \`d\`. */
fn blocked(o: vec3f, d: vec3f) -> bool {
  let inv = 1.0 / select(d, vec3f(1e-12), abs(d) < vec3f(1e-12));
  var stack: array<u32, 64>;
  var top = 1u;
  stack[0] = 0u;
  loop {
    if (top == 0u) { break; }
    top -= 1u;
    let me = stack[top];
    let q = nodes[me];
    let t0 = (q.lo - o) * inv;
    let t1 = (q.hi - o) * inv;
    let a = min(t0, t1);
    let b = max(t0, t1);
    if (max(max(a.x, a.y), max(a.z, 0.0)) > min(b.x, min(b.y, b.z))) { continue; }
    if (q.b == 0u) {
      if (top < 62u) {
        stack[top] = q.a;
        stack[top + 1u] = me + 1u;
        top += 2u;
      }
      continue;
    }
    for (var i = q.a; i < q.a + q.b; i++) {
      let t = tris[i];
      let h = cross(d, t.e2);
      let det = dot(t.e1, h);
      if (abs(det) < 1e-12) { continue; }
      let s = o - t.p;
      let u = dot(s, h) / det;
      if (u < 0.0 || u > 1.0) { continue; }
      let c = cross(s, t.e1);
      let v = dot(d, c) / det;
      if (v < 0.0 || u + v > 1.0) { continue; }
      if (dot(t.e2, c) / det > 1e-4) { return true; }
    }
  }
  return false;
}
`;

const SHINE = RAYS + /* wgsl */ `
struct Job { first: u32, count: u32, suns: u32, pad: u32 }
@group(0) @binding(2) var<storage, read> points: array<vec4f>;
@group(0) @binding(3) var<storage, read> suns: array<vec4f>;
@group(0) @binding(4) var<storage, read_write> bits: array<atomic<u32>>;
@group(0) @binding(5) var<uniform> job: Job;
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let n = id.x + id.y * 4194240u;
  if (n >= job.count) { return; }
  let ray = job.first + n;
  if (!blocked(points[ray / job.suns].xyz, suns[ray % job.suns].xyz)) { atomicOr(&bits[n >> 5u], 1u << (n & 31u)); }
}`;

const SHEET = /* wgsl */ `
struct Job { sun: vec4f, size: vec2f, cell: f32, amount: f32, origin: vec4f, grid: vec4u }
struct Corner { @builtin(position) at: vec4f, @location(0) world: vec3f, @location(1) @interpolate(flat) normal: vec3f, @location(2) @interpolate(flat) chart: u32 }
@group(0) @binding(2) var<storage, read> position: array<f32>;
@group(0) @binding(3) var<storage, read> uv: array<f32>;
@group(0) @binding(4) var<storage, read> index: array<u32>;
@group(0) @binding(5) var<storage, read> chart: array<u32>;
@group(0) @binding(6) var<uniform> job: Job;
fn corner(e: u32) -> vec3f { let v = index[e] * 3u; return vec3f(position[v], position[v + 1u], position[v + 2u]); }
@vertex fn place(@builtin(vertex_index) e: u32) -> Corner {
  let t = e / 3u;
  let v = index[e] * 2u;
  let a = corner(t * 3u);
  let n = cross(corner(t * 3u + 1u) - a, corner(t * 3u + 2u) - a);
  return Corner(vec4f(uv[v] * 2.0 - 1.0, 1.0 - uv[v + 1u] * 2.0, 0.0, 1.0), corner(e), n / max(length(n), 1e-12), chart[t]);
}
fn noise(p: vec2u, k: u32) -> f32 {
  var h = p.x * 374761393u + p.y * 668265263u + k * 2246822519u;
  h = (h ^ (h >> 13u)) * 1274126177u;
  return f32((h ^ (h >> 16u)) & 65535u) / 65536.0;
}
`;

/** De cada punto de la textura: rojo, cuánto sol le da; verde, de qué pedazo es; azul, cuánto cielo ve; opacidad, la mitad si está de lado al sol. */
const SUNNY = RAYS + SHEET + /* wgsl */ `
@fragment fn main(c: Corner) -> @location(0) vec4f {
  let sun = job.sun.xyz;
  if (dot(c.normal, sun) < 0.12) { return vec4f(0.5, f32(c.chart) / 255.0, 1.0, 0.5); }
  let side = normalize(cross(sun, select(vec3f(0.0, 0.0, 1.0), vec3f(1.0, 0.0, 0.0), abs(sun.z) > 0.9)));
  let up = cross(sun, side);
  let pixel = vec2u(c.at.xy);
  let turn = noise(pixel, 1u) * 6.2832;
  var seen = 0.0;
  // El sol mide medio grado, pero la malla y la posición no son exactas: se mira un poco alrededor.
  for (var i = 0u; i < 12u; i++) {
    let r = sqrt((f32(i) + noise(pixel, i + 2u)) / 12.0);
    let a = turn + f32(i) * 2.39996;
    let d = normalize(sun + (side * cos(a) + up * sin(a)) * r * 0.02);
    let o = c.world + c.normal * 0.02 + (side * cos(a * 1.7 + 1.0) + up * sin(a * 1.7 + 1.0)) * r * 0.012;
    if (!blocked(o, d)) { seen += 1.0; }
  }
  if (seen > 11.5) { return vec4f(1.0, f32(c.chart) / 255.0, 1.0, 1.0); }
  var sky = 0.0;
  let across = normalize(cross(c.normal, select(vec3f(0.0, 0.0, 1.0), vec3f(1.0, 0.0, 0.0), abs(c.normal.z) > 0.9)));
  let along = cross(c.normal, across);
  for (var i = 0u; i < 12u; i++) {
    let r = sqrt((f32(i) + noise(pixel, i + 20u)) / 12.0);
    let a = turn + f32(i) * 2.39996;
    let d = across * (r * cos(a)) + along * (r * sin(a)) + c.normal * sqrt(1.0 - r * r);
    if (d.z > 0.0 && !blocked(c.world + c.normal * 0.02, d)) { sky += 1.0; } else { sky += ${BOUNCE}; }
  }
  return vec4f(seen / 12.0, f32(c.chart) / 255.0, sky / 12.0, 1.0);
}`;

const CLEAN = SHEET + /* wgsl */ `
@group(0) @binding(7) var before: texture_2d<f32>;
@group(0) @binding(8) var sunny: texture_2d<f32>;
@group(0) @binding(9) var<storage, read> light: array<vec4f>;
fn bright(c: vec3f) -> vec3f { return select(pow((c + 0.055) / 1.055, vec3f(2.4)), c / 12.92, c <= vec3f(0.04045)); }
fn dim(c: vec3f) -> vec3f { return select(1.055 * pow(c, vec3f(1.0 / 2.4)) - 0.055, c * 12.92, c <= vec3f(0.0031308)); }
fn gray(c: vec3f) -> f32 { return dot(c, vec3f(0.2126, 0.7152, 0.0722)); }
fn daylight(p: vec3f) -> vec3f {
  let size = vec3f(job.grid.xyz);
  let q = clamp((p - job.origin.xyz) / job.cell - 0.5, vec3f(0.0), size - 1.0);
  let a = floor(q);
  let f = q - a;
  var sum = vec3f(0.0);
  for (var i = 0u; i < 8u; i++) {
    let o = vec3f(f32(i & 1u), f32((i >> 1u) & 1u), f32(i >> 2u));
    let c = vec3u(min(a + o, size - 1.0));
    let w = mix(1.0 - f, f, o);
    sum += w.x * w.y * w.z * light[c.x + job.grid.x * (c.y + job.grid.y * c.z)].rgb;
  }
  return sum;
}
@fragment fn main(c: Corner) -> @location(0) vec4f {
  // Los píxeles que hay en un metro de esta superficie.
  let scale = 1.0 / max(1e-4, 0.5 * (length(dpdx(c.world)) + length(dpdy(c.world))));
  let here = vec2i(c.at.xy);
  let own = textureLoad(before, here, 0);
  let color = bright(own.rgb);
  let front = dot(c.normal, job.sun.xyz);
  if (front < 0.12) { return own; }
  let seen = textureLoad(sunny, here, 0);
  var lit = vec4f(0.0);
  var dark = vec4f(0.0);
  var close = select(1.0, 0.0, seen.r > 0.01 && seen.r < 0.99);
  let turn = noise(vec2u(here), 7u) * 6.2832;
  var sky = vec2f(seen.b, 1.0) * 0.1;
  for (var i = 0u; i < 96u; i++) {
    let far = 0.02 * pow(100.0, (f32(i) + 0.5) / 96.0);
    let a = turn + f32(i) * 2.39996;
    let q = here + vec2i(round(vec2f(cos(a), sin(a)) * far * scale));
    if (any(q < vec2i(0)) || any(q >= vec2i(job.size))) { continue; }
    let s = textureLoad(sunny, q, 0);
    if (s.a == 0.0 || abs(s.g - seen.g) > 0.001 || s.a < 0.75) { continue; }
    if (abs(s.r - seen.r) > 0.3) { close = min(close, far); }
    let w = 1.0 / (0.05 + far);
    if (s.r > 0.99) { lit += vec4f(bright(textureLoad(before, q, 0).rgb), 1.0) * w; }
    if (s.r < 0.99 && far < 0.4) { sky += vec2f(s.b, 1.0); }
    if (s.r < 0.01) { dark += vec4f(bright(textureLoad(before, q, 0).rgb), 1.0) * w; }
  }
  if ((seen.r > 0.99 && close > 0.12) || sky.x < 0.31 * sky.y) { return own; }
  // Entre 0, con sol, y 1, en sombra. Cerca de la orilla y dentro de la sombra manda la foto: si esto se ve como lo de al lado que
  // tiene sol, o como lo que no, con el cambio de color que da el sol. La forma y el sol no salen tan exactos.
  // Lo que está debajo de un techo se queda como se ve: ahí casi no llega cielo.
  let open = sky.x / sky.y;
  let step = log(1.0 + daylight(c.world) * front / open) * smoothstep(0.3, 0.5, open);
  var shade = 1.0 - seen.r;
  let floor = vec3f(0.006);
  var change = vec3f(0.0);
  var guess = shade;
  if (lit.w > 25.0) {
    change = log((color + floor) / (lit.rgb / lit.w + floor));
    guess = -dot(change, step) / dot(step, step);
    change += guess * step;
  } else if (dark.w > 25.0) {
    change = log((color + floor) / (dark.rgb / dark.w + floor));
    let less = dot(change, step) / dot(step, step);
    guess = 1.0 - less;
    change -= less * step;
  }
  let sure = exp(-dot(change, change) / 0.25) * select(1.0, smoothstep(0.12, 0.06, close), seen.r > 0.5);
  shade = mix(shade, clamp(guess, 0.0, 1.0), sure);
  // Cerca de la orilla nada queda mucho más claro que lo de al lado que tiene sol.
  if (lit.w > 25.0 && close < 0.4) { shade = min(shade, max(0.0, log(1.15 * (gray(lit.rgb / lit.w) + 0.006) / (gray(color) + 0.006)) / gray(step))); }
  return vec4f(dim(min(color * exp(step * shade * job.amount), vec3f(1.0))), own.a);
}`;

/** Los píxeles de la orilla de cada pedazo, que ningún triángulo cubre, cambian igual que el más cercano que sí. */
const EDGE = /* wgsl */ `
@group(0) @binding(0) var before: texture_2d<f32>;
@group(0) @binding(1) var sunny: texture_2d<f32>;
@group(0) @binding(2) var now: texture_2d<f32>;
@group(0) @binding(3) var<uniform> top: vec4u;
@vertex fn whole(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f { return vec4f(f32(i32(i & 1u) * 4 - 1), f32(i32(i >> 1u) * 4 - 1), 0.0, 1.0); }
@fragment fn main(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let here = vec2i(at.xy) + vec2i(0, i32(top.x));
  let size = vec2i(textureDimensions(before));
  let own = textureLoad(before, min(here, size - 1), 0);
  if (any(here >= size)) { return own; }
  if (textureLoad(sunny, here, 0).a > 0.0) { return textureLoad(now, here, 0); }
  var best = 1000;
  var close = here;
  for (var y = -4; y <= 4; y++) {
    for (var x = -4; x <= 4; x++) {
      let q = here + vec2i(x, y);
      if (x * x + y * y >= best || any(q < vec2i(0)) || any(q >= size) || textureLoad(sunny, q, 0).a == 0.0) { continue; }
      best = x * x + y * y;
      close = q;
    }
  }
  if (best == 1000) { return own; }
  return vec4f(min(own.rgb * (textureLoad(now, close, 0).rgb + 0.004) / (textureLoad(before, close, 0).rgb + 0.004), vec3f(1.0)), own.a);
}`;

export function createUnshader({ device }, bvh) {
  const [B, T] = [GPUBufferUsage, GPUTextureUsage];
  const filled = (data, usage) => {
    const buffer = device.createBuffer({ size: Math.max(16, Math.ceil(data.byteLength / 4) * 4), usage: usage | B.COPY_DST });
    device.queue.writeBuffer(buffer, 0, data);
    return buffer;
  };
  const tree = [filled(bvh.nodes, B.STORAGE), filled(bvh.triangles, B.STORAGE)];
  const bind = (pipeline, list) => device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: list.map(([binding, resource]) => ({ binding, resource: resource instanceof GPUBuffer ? { buffer: resource } : resource })) });
  let shining = null;

  /** A cuáles puntos les da cada sol: `lit(i, s)`. Los puntos ya vienen un poco separados de la superficie. */
  async function shine(points, suns) {
    shining ??= await device.createComputePipelineAsync({ layout: "auto", compute: { module: device.createShaderModule({ code: SHINE }), entryPoint: "main" } });
    const four = (list, n) => Float32Array.from({ length: n * 4 }, (_, i) => (i % 4 < 3 ? list[Math.floor(i / 4) * 3 + (i % 4)] : 0));
    const [n, m] = [points.length / 3, suns.length];
    const rays = n * m;
    const batch = 1 << 22;
    const buffers = [filled(four(points, n), B.STORAGE), filled(four(suns.flat(), m), B.STORAGE), device.createBuffer({ size: batch / 8, usage: B.STORAGE | B.COPY_SRC | B.COPY_DST }), device.createBuffer({ size: 16, usage: B.UNIFORM | B.COPY_DST })];
    const back = device.createBuffer({ size: batch / 8, usage: B.MAP_READ | B.COPY_DST });
    const group = bind(shining, [...tree, ...buffers].map((b, i) => [i, b]));
    const out = new Uint32Array(Math.ceil(rays / batch) * (batch / 32));
    for (let first = 0; first < rays; first += batch) {
      const count = Math.min(batch, rays - first);
      device.queue.writeBuffer(buffers[3], 0, new Uint32Array([first, count, m, 0]));
      const encoder = device.createCommandEncoder();
      encoder.clearBuffer(buffers[2]);
      const pass = encoder.beginComputePass();
      pass.setPipeline(shining);
      pass.setBindGroup(0, group);
      const groups = Math.ceil(count / 64);
      pass.dispatchWorkgroups(Math.min(groups, 65535), Math.ceil(groups / 65535));
      pass.end();
      encoder.copyBufferToBuffer(buffers[2], 0, back, 0, batch / 8);
      device.queue.submit([encoder.finish()]);
      await back.mapAsync(GPUMapMode.READ);
      out.set(new Uint32Array(back.getMappedRange()), first / 32);
      back.unmap();
    }
    for (const b of [...buffers, back]) b.destroy();
    return (i, s) => (out[(i * m + s) >>> 5] >>> ((i * m + s) & 31)) & 1;
  }

  /** La textura sin sombras, como lienzo. `sheet`: {position, uv, index, chart}; `light`: de `daylight`. */
  async function clean(bitmap, { position, uv, index, chart }, sun, light, amount, progress = () => {}) {
    const [width, height] = [bitmap.width, bitmap.height];
    const make = (format, usage) => device.createTexture({ size: [width, height], format, usage: usage | T.TEXTURE_BINDING | T.RENDER_ATTACHMENT });
    const [before, sunny, now] = [make("rgba8unorm", T.COPY_DST), make("rgba8unorm", 0), make("rgba8unorm", 0)];
    device.queue.copyExternalImageToTexture({ source: bitmap }, { texture: before }, [width, height]);
    const job = new ArrayBuffer(64);
    new Float32Array(job).set([...sun, 0, width, height, light.cell, amount, ...light.origin, 0]);
    new Uint32Array(job).set([...light.size, 0], 12);
    const sheet = [filled(position, B.STORAGE), filled(uv, B.STORAGE), filled(index, B.STORAGE), filled(chart, B.STORAGE), filled(job, B.UNIFORM)];
    const grid = filled(light.data, B.STORAGE);
    const pipe = (code) => {
      const module = device.createShaderModule({ code });
      return device.createRenderPipelineAsync({ layout: "auto", vertex: { module, entryPoint: code === EDGE ? "whole" : "place" }, fragment: { module, entryPoint: "main", targets: [{ format: "rgba8unorm" }] } });
    };
    const [first, second, third] = await Promise.all([SUNNY, CLEAN, EDGE].map(pipe));
    // Por franjas, para que Windows no crea que la tarjeta se trabó.
    const rows = 512;
    const draw = async (pipeline, texture, group, part) => {
      for (let y = 0; y < height; y += rows) {
        const encoder = device.createCommandEncoder();
        const pass = encoder.beginRenderPass({ colorAttachments: [{ view: texture.createView(), loadOp: y ? "load" : "clear", clearValue: [0, 0, 0, 0], storeOp: "store" }] });
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, group);
        pass.setScissorRect(0, y, width, Math.min(rows, height - y));
        pass.draw(index.length);
        pass.end();
        device.queue.submit([encoder.finish()]);
        await device.queue.onSubmittedWorkDone();
        progress(part + (0.4 * y) / height);
      }
    };
    await draw(first, sunny, bind(first, [...tree, ...sheet].map((b, i) => [i, b])), 0);
    await draw(second, now, bind(second, [...sheet.map((b, i) => [i + 2, b]), [7, before.createView()], [8, sunny.createView()], [9, grid]]), 0.4);
    const canvas = new OffscreenCanvas(width, height);
    const pen = canvas.getContext("2d");
    const wide = Math.ceil((width * 4) / 256) * 256;
    const strip = device.createTexture({ size: [width, rows], format: "rgba8unorm", usage: T.RENDER_ATTACHMENT | T.COPY_SRC });
    const back = device.createBuffer({ size: wide * rows, usage: B.MAP_READ | B.COPY_DST });
    const top = device.createBuffer({ size: 16, usage: B.UNIFORM | B.COPY_DST });
    const group = bind(third, [[0, before.createView()], [1, sunny.createView()], [2, now.createView()], [3, top]]);
    for (let y = 0; y < height; y += rows) {
      device.queue.writeBuffer(top, 0, new Uint32Array([y, 0, 0, 0]));
      const encoder = device.createCommandEncoder();
      const pass = encoder.beginRenderPass({ colorAttachments: [{ view: strip.createView(), loadOp: "clear", storeOp: "store" }] });
      pass.setPipeline(third);
      pass.setBindGroup(0, group);
      pass.draw(3);
      pass.end();
      encoder.copyTextureToBuffer({ texture: strip }, { buffer: back, bytesPerRow: wide }, [width, rows]);
      device.queue.submit([encoder.finish()]);
      await back.mapAsync(GPUMapMode.READ);
      const all = new Uint8ClampedArray(back.getMappedRange());
      const data = new Uint8ClampedArray(width * rows * 4);
      if (wide === width * 4) data.set(all);
      else for (let r = 0; r < rows; r += 1) data.set(all.subarray(r * wide, r * wide + width * 4), r * width * 4);
      for (let i = 3; i < data.length; i += 4) data[i] = 255;
      back.unmap();
      pen.putImageData(new ImageData(data, width, rows), 0, y);
      progress(0.8 + (0.2 * y) / height);
    }
    for (const b of [before, sunny, now, strip, back, top, grid, ...sheet]) b.destroy();
    return canvas;
  }
  return { shine, clean };
}
