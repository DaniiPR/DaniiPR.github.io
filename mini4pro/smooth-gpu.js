// Lo que más tarda de alisar una malla (dense-smooth.js), hecho en la tarjeta gráfica: las direcciones de los triángulos (lo de `guided`)
// y mover los vértices para que cuadren con ellas (lo de `smoothMesh`).

/** Triángulos por grupo: con estos caben 16 millones en una vuelta. */
const GROUP = 256;

const BLEND = /* wgsl */ `
struct Job { n: u32, guided: u32, wide: f32, pad: f32 }
@group(0) @binding(0) var<uniform> job: Job;
@group(0) @binding(1) var<storage, read> near: array<i32>;
@group(0) @binding(2) var<storage, read> area: array<f32>;
@group(0) @binding(3) var<storage, read> before: array<f32>;
@group(0) @binding(4) var<storage, read> guide: array<f32>;
@group(0) @binding(5) var<storage, read_write> after: array<f32>;

@compute @workgroup_size(${GROUP}) fn blend(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x * 3u;
  if (id.x >= job.n) { return; }
  let mine = vec3f(guide[i], guide[i + 1u], guide[i + 2u]);
  var sum = vec3f(before[i], before[i + 1u], before[i + 2u]) * area[id.x];
  for (var e = i; e < i + 3u; e++) {
    if (near[e] < 0) { continue; }
    let o = u32(near[e]);
    let j = o * 3u;
    let d = mine - vec3f(guide[j], guide[j + 1u], guide[j + 2u]);
    sum += vec3f(before[j], before[j + 1u], before[j + 2u]) * area[o] * select(1.0, exp(-dot(d, d) * job.wide), job.guided == 1u);
  }
  let long = length(sum);
  sum /= select(1.0, long, long > 0.0);
  after[i] = sum.x;
  after[i + 1u] = sum.y;
  after[i + 2u] = sum.z;
}
`;

/** Lo mismo que `guided`: {normal, area} de `facing` y las vecinas de cada triángulo. Da un Float32Array, tres por triángulo. */
export async function guidedOn({ device }, { normal, area }, near, passes) {
  const n = area.length;
  const B = GPUBufferUsage;
  const pipeline = await device.createComputePipelineAsync({ layout: "auto", compute: { module: device.createShaderModule({ code: BLEND }), entryPoint: "blend" } });
  const made = [];
  const buffer = (size, usage) => made[made.push(device.createBuffer({ size, usage })) - 1];
  const filled = (data) => {
    const out = buffer(data.byteLength, B.STORAGE | B.COPY_DST);
    device.queue.writeBuffer(out, 0, data);
    return out;
  };
  try {
    const [first, sizes, beside] = [filled(normal), filled(area), filled(near instanceof Int32Array ? near : Int32Array.from(near))];
    const spare = [0, 1, 2].map(() => buffer(n * 12, B.STORAGE | B.COPY_SRC));
    const encoder = device.createCommandEncoder();
    const blend = (from, guide, wide) => {
      const to = spare.find((b) => b !== from && b !== guide);
      const job = buffer(16, B.UNIFORM | B.COPY_DST);
      const raw = new ArrayBuffer(16);
      new Uint32Array(raw).set([n, guide ? 1 : 0]);
      new Float32Array(raw)[2] = wide;
      device.queue.writeBuffer(job, 0, raw);
      const pass = encoder.beginComputePass();
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [job, beside, sizes, from, guide || first, to].map((b, binding) => ({ binding, resource: { buffer: b } })) }));
      pass.dispatchWorkgroups(Math.ceil(n / GROUP));
      pass.end();
      return to;
    };
    let guide = first;
    for (let k = 0; k < 3; k += 1) guide = blend(guide, null, 0);
    for (const [turns, sharp] of passes) {
      let now = first;
      for (let r = 0; r < turns; r += 1) now = blend(now, guide, 1 / (2 * sharp * sharp));
      guide = now;
    }
    const back = buffer(n * 12, B.MAP_READ | B.COPY_DST);
    encoder.copyBufferToBuffer(guide, 0, back, 0, n * 12);
    device.queue.submit([encoder.finish()]);
    await back.mapAsync(GPUMapMode.READ);
    return new Float32Array(back.getMappedRange()).slice();
  } finally {
    for (const b of made) b.destroy();
  }
}

const MOVE = /* wgsl */ `
@group(0) @binding(0) var<storage, read> index: array<u32>;
@group(0) @binding(1) var<storage, read> normal: array<f32>;
// Los triángulos de cada vértice: los de v van de first[v] a first[v + 1].
@group(0) @binding(2) var<storage, read> first: array<u32>;
@group(0) @binding(3) var<storage, read> around: array<u32>;
@group(0) @binding(4) var<storage, read> start: array<f32>;
@group(0) @binding(5) var<storage, read> limit: array<f32>;
@group(0) @binding(6) var<storage, read> before: array<f32>;
@group(0) @binding(7) var<storage, read_write> after: array<f32>;

fn at(v: u32) -> vec3f { return vec3f(before[v * 3u], before[v * 3u + 1u], before[v * 3u + 2u]); }

@compute @workgroup_size(${GROUP}) fn slide(@builtin(global_invocation_id) id: vec3u) {
  let v = id.x;
  if (v >= arrayLength(&limit)) { return; }
  let here = at(v);
  let home = vec3f(start[v * 3u], start[v * 3u + 1u], start[v * 3u + 2u]);
  var push = vec3f(0.0);
  for (var k = first[v]; k < first[v + 1u]; k++) {
    let t = around[k] * 3u;
    let n = vec3f(normal[t], normal[t + 1u], normal[t + 2u]);
    // Desde el mismo vértice, que lejos del cero los decimales no alcanzan.
    let middle = ((at(index[t]) - here) + (at(index[t + 1u]) - here) + (at(index[t + 2u]) - here)) / 3.0;
    push += n * dot(n, middle);
  }
  let gone = here - home + push / max(1.0, f32(first[v + 1u] - first[v]));
  let far = length(gone);
  let there = home + gone * select(1.0, limit[v] / far, far > limit[v]);
  after[v * 3u] = there.x;
  after[v * 3u + 1u] = there.y;
  after[v * 3u + 2u] = there.z;
}
`;

/** Los triángulos que tocan cada vértice, seguidos: {first, around}. */
export function fans(index, count) {
  const first = new Uint32Array(count + 1);
  for (let e = 0; e < index.length; e += 1) first[index[e] + 1] += 1;
  for (let v = 0; v < count; v += 1) first[v + 1] += first[v];
  const next = first.slice();
  const around = new Uint32Array(index.length);
  for (let e = 0; e < index.length; e += 1) around[next[index[e]]++] = Math.floor(e / 3);
  return { first, around };
}

/** Las vueltas de `smoothMesh`: los vértices ya movidos. `limit`: lo más que se aleja cada uno. */
export async function movedOn({ device }, { position, index }, normal, limit, moves = 12) {
  const B = GPUBufferUsage;
  const pipeline = await device.createComputePipelineAsync({ layout: "auto", compute: { module: device.createShaderModule({ code: MOVE }), entryPoint: "slide" } });
  const { first, around } = fans(index, limit.length);
  const made = [];
  const buffer = (size, usage) => made[made.push(device.createBuffer({ size, usage })) - 1];
  try {
    const fixed = [index, normal, first, around, position, limit].map((data) => {
      const out = buffer(data.byteLength, B.STORAGE | B.COPY_DST | B.COPY_SRC);
      device.queue.writeBuffer(out, 0, data);
      return out;
    });
    const spare = [0, 1].map(() => buffer(position.byteLength, B.STORAGE | B.COPY_SRC));
    const encoder = device.createCommandEncoder();
    let now = fixed[4];
    for (let r = 0; r < moves; r += 1) {
      const to = spare[r % 2];
      const pass = encoder.beginComputePass();
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [...fixed, now, to].map((b, binding) => ({ binding, resource: { buffer: b } })) }));
      pass.dispatchWorkgroups(Math.ceil(limit.length / GROUP));
      pass.end();
      now = to;
    }
    const back = buffer(position.byteLength, B.MAP_READ | B.COPY_DST);
    encoder.copyBufferToBuffer(now, 0, back, 0, position.byteLength);
    device.queue.submit([encoder.finish()]);
    await back.mapAsync(GPUMapMode.READ);
    return new Float32Array(back.getMappedRange()).slice();
  } finally {
    for (const b of made) b.destroy();
  }
}
