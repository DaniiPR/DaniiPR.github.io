// Pega las fotos originales sobre la malla, en la tarjeta gráfica: qué fotos ven cada triángulo sin nada delante, y la imagen
// grande (el atlas) con el pedazo de foto que le toca a cada parte.

/** Fotos que se recuerdan por triángulo, la mejor primero. */
export const BEST = 4;

const VIEW = /* wgsl */ `
struct View { size: vec2f, focal: f32, photo: u32, a: vec4f, b: vec4f, c: vec4f }
@group(0) @binding(0) var<uniform> view: View;
fn inside(X: vec3f) -> vec3f {
  return vec3f(dot(view.a.xyz, X) + view.a.w, dot(view.b.xyz, X) + view.b.w, dot(view.c.xyz, X) + view.c.w);
}
`;

/** Lo más cercano que se ve en cada píxel (guardado como 0.3 / distancia). */
const DEPTH = VIEW + /* wgsl */ `
@vertex fn place(@location(0) X: vec3f) -> @builtin(position) vec4f {
  let Y = inside(X);
  return vec4f(2.0 * view.focal * Y.x / view.size.x, -2.0 * view.focal * Y.y / view.size.y, 0.3, Y.z);
}
`;

const SCORE = VIEW + /* wgsl */ `
@group(0) @binding(1) var<storage, read> position: array<f32>;
@group(0) @binding(2) var<storage, read> index: array<u32>;
@group(0) @binding(3) var<storage, read> normal: array<vec4f>;
@group(0) @binding(4) var<storage, read_write> best: array<vec2u>;
@group(0) @binding(5) var depth: texture_depth_2d;
@group(0) @binding(6) var photo: texture_2d<f32>;

fn corner(i: u32) -> vec3f { return vec3f(position[i * 3u], position[i * 3u + 1u], position[i * 3u + 2u]); }

@compute @workgroup_size(64)
fn score(@builtin(global_invocation_id) id: vec3u) {
  let t = id.x + id.y * 4194240u;
  if (t >= arrayLength(&index) / 3u) { return; }
  let p = array<vec3f, 3>(corner(index[t * 3u]), corner(index[t * 3u + 1u]), corner(index[t * 3u + 2u]));
  let mid = (p[0] + p[1] + p[2]) / 3.0;
  let C = -(view.a.xyz * view.a.w + view.b.xyz * view.b.w + view.c.xyz * view.c.w);
  let away = C - mid;
  let far = length(away);
  let slant = dot(away, normal[t].xyz) / far;
  if (slant < 0.12 || dot(away, cross(p[1] - p[0], p[2] - p[0])) <= 0.0) { return; }
  var at = vec2f(0.0);
  for (var i = 0; i < 4; i++) {
    // El centro, y los tres rincones metidos un poco hacia adentro.
    var X = mid;
    if (i > 0) { X = mix(p[i - 1], mid, 0.1); }
    let Y = inside(X);
    if (Y.z < 0.3) { return; }
    let q = Y.xy / Y.z * view.focal + 0.5 * view.size;
    if (any(q < vec2f(8.0)) || any(q > view.size - 8.0)) { return; }
    let near = 0.3 / max(textureLoad(depth, vec2i(q), 0), 1e-6);
    if (Y.z > near * 1.003 + 0.05) { return; }
    if (i == 0) { at = q; }
  }
  let off = length((at - 0.5 * view.size) / (0.5 * view.size));
  let s = u32(clamp(view.focal / far * pow(slant, 1.3) * (1.0 - 0.25 * off) * 64.0, 1.0, 65535.0));
  let tone = textureLoad(photo, vec2i(at) / 4, 2).r;
  var mine = vec2u((s << 16u) | (view.photo + 1u), u32(tone * 65535.0));
  for (var k = 0u; k < ${BEST}u; k++) {
    let old = best[t * ${BEST}u + k];
    if ((mine.x >> 16u) > (old.x >> 16u)) {
      best[t * ${BEST}u + k] = mine;
      mine = old;
    }
  }
}
`;

/** Copia rectángulos de la foto original (con la curva del lente) a su lugar en el atlas. */
const COPY = /* wgsl */ `
struct Lens { size: vec2f, focal: f32, k1: f32, f: f32, cx: f32, cy: f32, k2: f32, p1: f32, p2: f32, w: f32, h: f32, atlas: f32, gain: f32, a: f32, b: f32 }
@group(0) @binding(0) var<uniform> lens: Lens;
@group(0) @binding(1) var photo: texture_2d<f32>;
@group(0) @binding(2) var smooth_: sampler;
struct Out { @builtin(position) at: vec4f, @location(0) p: vec2f }

@vertex fn place(@builtin(vertex_index) i: u32, @location(0) to: vec4f, @location(1) origin: vec4f) -> Out {
  let c = vec2f(f32(i & 1u), f32(i >> 1u));
  let q = (to.xy + c * to.zw) / lens.atlas * 2.0 - 1.0;
  return Out(vec4f(q.x, -q.y, 0.0, 1.0), origin.xy + c * origin.zw);
}

fn tone(p: vec2f) -> vec3f {
  let q = (p - 0.5 * lens.size) / lens.focal;
  let r = dot(q, q);
  let d = 1.0 + r * (lens.k1 + r * lens.k2);
  let x = q.x * d + 2.0 * lens.p1 * q.x * q.y + lens.p2 * (r + 2.0 * q.x * q.x);
  let y = q.y * d + lens.p1 * (r + 2.0 * q.y * q.y) + 2.0 * lens.p2 * q.x * q.y;
  return textureSampleLevel(photo, smooth_, vec2f((x * lens.f + lens.cx) / lens.w, (y * lens.f + lens.cy) / lens.h), 0.0).rgb;
}

@fragment fn copy(@location(0) p: vec2f) -> @location(0) vec4f {
  let dx = dpdx(p);
  let dy = dpdy(p);
  var sum = vec3f(0.0);
  for (var i = 0; i < 4; i++) { sum += tone(p + (f32(i & 1) - 0.5) * 0.5 * dx + (f32(i >> 1) - 0.5) * 0.5 * dy); }
  return vec4f(sum * 0.25 * lens.gain, 1.0);
}
`;

/** `size`: [ancho, alto] y `focal` de las fotos derechas (las de dense-gpu.js). */
export async function createPainter({ device }, { width, height, focal }) {
  const T = GPUTextureUsage;
  const B = GPUBufferUsage;
  const module = (code) => device.createShaderModule({ code });
  const [deep, copying] = [module(DEPTH), module(COPY)];
  const rect = (shaderLocation, offset) => ({ shaderLocation, offset, format: "float32x4" });
  const [drawing, scoring, copy] = await Promise.all([
    device.createRenderPipelineAsync({
      layout: "auto",
      vertex: { module: deep, entryPoint: "place", buffers: [{ arrayStride: 12, attributes: [{ shaderLocation: 0, offset: 0, format: "float32x3" }] }] },
      primitive: { topology: "triangle-list" },
      depthStencil: { format: "depth32float", depthWriteEnabled: true, depthCompare: "greater" },
    }),
    device.createComputePipelineAsync({ layout: "auto", compute: { module: module(SCORE), entryPoint: "score" } }),
    device.createRenderPipelineAsync({
      layout: "auto",
      vertex: { module: copying, entryPoint: "place", buffers: [{ arrayStride: 32, stepMode: "instance", attributes: [rect(0, 0), rect(1, 16)] }] },
      fragment: { module: copying, entryPoint: "copy", targets: [{ format: "rgba8unorm" }] },
      primitive: { topology: "triangle-strip" },
    }),
  ]);
  const smooth = device.createSampler({ magFilter: "linear", minFilter: "linear", addressModeU: "clamp-to-edge", addressModeV: "clamp-to-edge" });
  const filled = (data, usage) => {
    const buffer = device.createBuffer({ size: data.byteLength, usage: usage | B.COPY_DST });
    device.queue.writeBuffer(buffer, 0, data);
    return buffer;
  };

  /**
   * Las mejores fotos de cada triángulo: Uint32Array con BEST parejas [nota << 16 | foto + 1, tono]. `views`: [{pose, gray}],
   * con la foto gris ya derecha.
   */
  async function rate({ position, index, normal }, views) {
    const triangles = index.length / 3;
    const buffers = [filled(position, B.STORAGE | B.VERTEX), filled(index, B.STORAGE | B.INDEX), filled(normal, B.STORAGE)];
    const best = device.createBuffer({ size: triangles * BEST * 8, usage: B.STORAGE | B.COPY_SRC });
    const back = device.createBuffer({ size: best.size, usage: B.MAP_READ | B.COPY_DST });
    const depth = device.createTexture({ size: [width, height], format: "depth32float", usage: T.RENDER_ATTACHMENT | T.TEXTURE_BINDING });
    const uniforms = [];
    views.forEach(({ pose: { R, C }, gray }, photo) => {
      const raw = new ArrayBuffer(64);
      new Float32Array(raw).set([width, height, focal]);
      new Uint32Array(raw)[3] = photo;
      for (let r = 0; r < 3; r += 1) new Float32Array(raw).set([R[r * 3], R[r * 3 + 1], R[r * 3 + 2], -(R[r * 3] * C[0] + R[r * 3 + 1] * C[1] + R[r * 3 + 2] * C[2])], 4 + r * 4);
      const uniform = filled(raw, B.UNIFORM);
      uniforms.push(uniform);
      const group = (pipeline, resources) => device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: resources.map((resource, binding) => ({ binding, resource })) });
      const encoder = device.createCommandEncoder();
      const draw = encoder.beginRenderPass({ colorAttachments: [], depthStencilAttachment: { view: depth.createView(), depthClearValue: 0, depthLoadOp: "clear", depthStoreOp: "store" } });
      draw.setPipeline(drawing);
      draw.setBindGroup(0, group(drawing, [{ buffer: uniform }]));
      draw.setVertexBuffer(0, buffers[0]);
      draw.setIndexBuffer(buffers[1], "uint32");
      draw.drawIndexed(index.length);
      draw.end();
      const pass = encoder.beginComputePass();
      pass.setPipeline(scoring);
      pass.setBindGroup(0, group(scoring, [{ buffer: uniform }, ...buffers.map((buffer) => ({ buffer })), { buffer: best }, depth.createView(), gray.createView()]));
      pass.dispatchWorkgroups(Math.min(65535, Math.ceil(triangles / 64)), Math.ceil(triangles / 4194240));
      pass.end();
      device.queue.submit([encoder.finish()]);
    });
    const encoder = device.createCommandEncoder();
    encoder.copyBufferToBuffer(best, 0, back, 0, best.size);
    device.queue.submit([encoder.finish()]);
    await back.mapAsync(GPUMapMode.READ);
    const out = new Uint32Array(back.getMappedRange().slice(0));
    for (const b of [...buffers, best, back, depth, ...uniforms]) b.destroy();
    return out;
  }

  /** El atlas, de `side` × `side`. `add(bitmap, lente, [w, h], ganancia, rectángulos)` copia los pedazos de una foto. */
  function atlas(side) {
    const texture = device.createTexture({ size: [side, side], format: "rgba8unorm", usage: T.RENDER_ATTACHMENT | T.COPY_SRC });
    let fresh = true;
    return {
      add(bitmap, lens, [w, h], gain, rects) {
        const photo = device.createTexture({ size: [bitmap.width, bitmap.height], format: "rgba8unorm", usage: T.TEXTURE_BINDING | T.COPY_DST | T.RENDER_ATTACHMENT });
        device.queue.copyExternalImageToTexture({ source: bitmap }, { texture: photo }, [bitmap.width, bitmap.height]);
        const uniform = filled(new Float32Array([width, height, focal, lens[3], lens[0], lens[1], lens[2], lens[4], lens[5], lens[6], w, h, side, gain, 0, 0]), B.UNIFORM);
        const list = filled(rects, B.VERTEX);
        const encoder = device.createCommandEncoder();
        const pass = encoder.beginRenderPass({ colorAttachments: [{ view: texture.createView(), loadOp: fresh ? "clear" : "load", clearValue: [0.5, 0.5, 0.5, 1], storeOp: "store" }] });
        fresh = false;
        pass.setPipeline(copy);
        pass.setBindGroup(0, device.createBindGroup({ layout: copy.getBindGroupLayout(0), entries: [{ buffer: uniform }, photo.createView(), smooth].map((resource, binding) => ({ binding, resource })) }));
        pass.setVertexBuffer(0, list);
        pass.draw(4, rects.length / 8);
        pass.end();
        device.queue.submit([encoder.finish()]);
        for (const b of [photo, uniform, list]) b.destroy();
      },
      /** Como imagen JPEG. */
      async save(quality = 0.88) {
        const canvas = new OffscreenCanvas(side, side);
        const context = canvas.getContext("2d");
        const rows = 1024;
        const back = device.createBuffer({ size: side * 4 * rows, usage: B.MAP_READ | B.COPY_DST });
        for (let y = 0; y < side; y += rows) {
          const encoder = device.createCommandEncoder();
          encoder.copyTextureToBuffer({ texture, origin: [0, y] }, { buffer: back, bytesPerRow: side * 4 }, [side, rows]);
          device.queue.submit([encoder.finish()]);
          await back.mapAsync(GPUMapMode.READ);
          context.putImageData(new ImageData(new Uint8ClampedArray(back.getMappedRange().slice(0)), side, rows), 0, y);
          back.unmap();
        }
        back.destroy();
        texture.destroy();
        return canvas.convertToBlob({ type: "image/jpeg", quality });
      },
    };
  }

  return { rate, atlas };
}
