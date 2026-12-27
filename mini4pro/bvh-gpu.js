// La misma cuenta de bvh.js, en la tarjeta gráfica con WebGPU.

const SHADER = /* wgsl */ `
struct Node { lo: vec3f, a: u32, hi: vec3f, b: u32 }
struct Tri { p: vec3f, mark: u32, e1: vec3f, x: f32, e2: vec3f, y: f32 }
struct Job { first: u32, count: u32, suns: u32, pad: u32 }
@group(0) @binding(0) var<storage, read> nodes: array<Node>;
@group(0) @binding(1) var<storage, read> tris: array<Tri>;
@group(0) @binding(2) var<storage, read> points: array<vec4f>;
@group(0) @binding(3) var<storage, read> suns: array<vec4f>;
@group(0) @binding(4) var<storage, read_write> masks: array<u32>;
@group(0) @binding(5) var<uniform> job: Job;

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let n = id.x + id.y * 4194240u;
  if (n >= job.count) { return; }
  let ray = job.first + n;
  let o = points[ray / job.suns].xyz;
  let d = suns[ray % job.suns].xyz;
  let inv = 1.0 / select(d, vec3f(1e-12), abs(d) < vec3f(1e-12));
  var stack: array<u32, 64>;
  var top = 1u;
  stack[0] = 0u;
  var mask = 0u;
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
      let bit = 1u << t.mark;
      if ((mask & bit) != 0u) { continue; }
      let h = cross(d, t.e2);
      let det = dot(t.e1, h);
      if (abs(det) < 1e-12) { continue; }
      let s = o - t.p;
      let u = dot(s, h) / det;
      if (u < 0.0 || u > 1.0) { continue; }
      let c = cross(s, t.e1);
      let v = dot(d, c) / det;
      if (v < 0.0 || u + v > 1.0) { continue; }
      if (dot(t.e2, c) / det > 1e-4) { mask |= bit; }
    }
  }
  masks[n] = mask;
}`;

/** Abre la tarjeta gráfica, o null si este navegador no la presta. */
export async function openGpu(scope = globalThis) {
  try {
    const adapter = await scope.navigator?.gpu?.requestAdapter({ powerPreference: "high-performance" });
    if (!adapter || adapter.info?.isFallbackAdapter) return null;
    const { maxStorageBufferBindingSize, maxBufferSize, maxTextureDimension2D } = adapter.limits;
    const device = await adapter.requestDevice({ requiredLimits: { maxStorageBufferBindingSize, maxBufferSize, maxTextureDimension2D } });
    const name = [adapter.info?.vendor, adapter.info?.architecture, adapter.info?.description].filter(Boolean).join(" ");
    return { device, name };
  } catch {
    return null;
  }
}

export async function traceGpu({ device }, bvh, points, suns, progress = () => {}) {
  const n = points.length / 3;
  const rays = n * suns.length;
  const make = (data, usage) => {
    const buffer = device.createBuffer({ size: Math.max(16, data.byteLength), usage: usage | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(buffer, 0, data);
    return buffer;
  };
  const four = (count, of) => {
    const a = new Float32Array(count * 4);
    for (let i = 0; i < count; i += 1) a.set(of(i), i * 4);
    return a;
  };
  device.pushErrorScope("validation");
  device.pushErrorScope("out-of-memory");
  const STORAGE = GPUBufferUsage.STORAGE;
  // Por tandas, para que Windows no crea que la tarjeta se trabó.
  const batch = Math.min(rays, 1 << 18);
  const buffers = [
    make(bvh.nodes, STORAGE),
    make(bvh.triangles, STORAGE),
    make(four(n, (i) => points.subarray(i * 3, i * 3 + 3)), STORAGE),
    make(four(suns.length, (i) => [suns[i].x, suns[i].y, suns[i].z]), STORAGE),
    device.createBuffer({ size: batch * 4, usage: STORAGE | GPUBufferUsage.COPY_SRC }),
    device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }),
  ];
  const back = device.createBuffer({ size: batch * 4, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  try {
    const pipeline = await device.createComputePipelineAsync({ layout: "auto", compute: { module: device.createShaderModule({ code: SHADER }), entryPoint: "main" } });
    const group = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: buffers.map((buffer, binding) => ({ binding, resource: { buffer } })) });
    const out = new Uint32Array(rays);
    for (let first = 0; first < rays; first += batch) {
      const count = Math.min(batch, rays - first);
      device.queue.writeBuffer(buffers[5], 0, new Uint32Array([first, count, suns.length, 0]));
      const encoder = device.createCommandEncoder();
      const pass = encoder.beginComputePass();
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, group);
      pass.dispatchWorkgroups(Math.ceil(count / 64));
      pass.end();
      encoder.copyBufferToBuffer(buffers[4], 0, back, 0, count * 4);
      device.queue.submit([encoder.finish()]);
      await back.mapAsync(GPUMapMode.READ, 0, count * 4);
      out.set(new Uint32Array(back.getMappedRange(0, count * 4)), first);
      back.unmap();
      progress((first + count) / rays);
    }
    const memory = await device.popErrorScope();
    const wrong = await device.popErrorScope();
    if (memory || wrong) throw new Error((memory || wrong).message);
    return out;
  } finally {
    for (const b of [...buffers, back]) b.destroy();
  }
}
