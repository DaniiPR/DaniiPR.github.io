// Las direcciones ya alisadas de los triángulos de una malla (lo de `guided`, en dense-smooth.js), hechas en la tarjeta gráfica.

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
