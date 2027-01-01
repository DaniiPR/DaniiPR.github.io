// Pega las fotos originales sobre la malla, en la tarjeta gráfica: qué fotos ven cada triángulo sin nada delante, y la imagen
// grande (el atlas) con el pedazo de foto que le toca a cada parte.
import { steadied } from "./dense-paint.js?v=20270101a";
import { SLID } from "./dense.js?v=20261231e";
import { codesFor, JPEG_SHADER, jpegOf, shaderTables, WORDS } from "./jpeg.js?v=20261229g";
import { PHOTO, photoOnCard } from "./photo-texture.js?v=20261229g";

/** Fotos que se recuerdan por triángulo, la mejor primero. */
export const BEST = 6;

const VIEW = /* wgsl */ `
struct View { size: vec2f, focal: f32, photo: u32, a: vec4f, b: vec4f, c: vec4f, half: vec4f, span: vec4f }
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
@group(0) @binding(7) var ranges: texture_2d<u32>;

/** Lo que esta foto midió en p, en metros, o 0 si no se supo. */
fn measured(p: vec2f) -> f32 {
  let v = f32(textureLoad(ranges, vec2i(p), 0).r);
  return select(0.0, 1.0 / ((v - 1.0) / 65533.0 * (1.0 / view.span.x - 1.0 / view.span.y) + 1.0 / view.span.y), v > 0.0);
}

// Cuánto fiarse de lo que esta foto ve en q, a z metros de fondo: poco si pasa pegada a algo que queda delante. Las hojas se mueven y
// la malla no las tiene completas, así que ahí la foto suele traer hoja y no lo que hay detrás. Lo que la foto misma midió dice dónde
// estaba la hoja en ese momento.
fn clear(q: vec2f, z: f32) -> f32 {
  let mine = measured(q);
  if (mine > 0.0 && mine < z - 0.15) { return 0.05; }
  let r = 0.2 * view.focal / z;
  for (var i = 0; i < 16; i++) {
    let a = f32(i) * 0.785398;
    let p = q + vec2f(cos(a), sin(a)) * r * select(0.5, 1.0, i < 8);
    if (any(p < vec2f(0.0)) || any(p >= view.size)) { continue; }
    if (0.3 / max(textureLoad(depth, vec2i(p), 0), 1e-6) < z - 0.6) { return 0.15; }
    let there = measured(p);
    if (there > 0.0 && there < z - 0.6) { return 0.15; }
  }
  return select(0.7, 1.0, mine > 0.0);
}

fn corner(i: u32) -> vec3f { return vec3f(position[i * 3u], position[i * 3u + 1u], position[i * 3u + 2u]); }

/** Qué parte de un triángulo grande tiene algo delante, mirando 15 puntos: en un techo liso cabe una hoja entre las esquinas. */
fn behind(p: array<vec3f, 3>, mid: vec3f) -> f32 {
  var bad = 0.0;
  for (var a = 0; a < 5; a++) {
    for (var b = 0; b < 5 - a; b++) {
      let X = mix(p[0] + (p[1] - p[0]) * f32(a) * 0.25 + (p[2] - p[0]) * f32(b) * 0.25, mid, 0.05);
      let Y = inside(X);
      let q = Y.xy / Y.z * view.focal + 0.5 * view.size;
      let mine = measured(q);
      let near = 0.3 / max(textureLoad(depth, vec2i(q), 0), 1e-6);
      if ((mine > 0.0 && mine < Y.z - 0.15) || Y.z > near * 1.003 + 0.05) { bad += 1.0; } else if (mine == 0.0) { bad += 0.3; }
    }
  }
  return bad / 15.0;
}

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
    if (any(abs(q - 0.5 * view.size) > view.half.xy)) { return; }
    let near = 0.3 / max(textureLoad(depth, vec2i(q), 0), 1e-6);
    if (Y.z > near * 1.003 + 0.05) { return; }
    if (i == 0) { at = q; }
  }
  var free = 1.0;
  if (max(length(p[1] - p[0]), max(length(p[2] - p[1]), length(p[0] - p[2]))) > 0.1) { free = max(0.02, pow(1.0 - behind(p, mid), 4.0)); }
  let off = length((at - 0.5 * view.size) / (0.5 * view.size));
  let tone = textureLoad(photo, vec2i(at) / 4, 2).r;
  // Donde la foto salió quemada no hay detalle que copiar.
  let burnt = 1.0 - 0.75 * smoothstep(0.93, 0.99, tone);
  let s = u32(clamp(view.focal / far * pow(slant, 1.3) * (1.0 - 0.25 * off) * burnt * view.span.z * free * clear(at, inside(mid).z) * 64.0, 1.0, 65535.0));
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

/**
 * El tono de cada vértice según todas las fotos que lo ven, sin escalones: cada foto pesa menos hacia su orilla, de lado y donde
 * salió quemada. Y para cada vértice del atlas, el tono que tiene en la foto que le tocó.
 */
const TONES = VIEW + /* wgsl */ `
@group(0) @binding(1) var<storage, read> position: array<f32>;
@group(0) @binding(2) var<storage, read> normal: array<vec4f>;
@group(0) @binding(3) var<storage, read_write> sums: array<vec4f>;
@group(0) @binding(4) var depth: texture_depth_2d;
@group(0) @binding(5) var small: texture_2d<f32>;
@group(0) @binding(6) var smooth_: sampler;
@group(0) @binding(7) var<storage, read> corners: array<vec2u>;
@group(0) @binding(8) var<storage, read_write> own: array<vec4f>;
@group(0) @binding(9) var ranges: texture_2d<u32>;

/** Lo que esta foto midió en p, en metros, o 0 si no se supo. */
fn measured(p: vec2f) -> f32 {
  let v = f32(textureLoad(ranges, vec2i(p), 0).r);
  return select(0.0, 1.0 / ((v - 1.0) / 65533.0 * (1.0 / view.span.x - 1.0 / view.span.y) + 1.0 / view.span.y), v > 0.0);
}

// Cuánto fiarse de lo que esta foto ve en q, a z metros de fondo: poco si pasa pegada a algo que queda delante. Las hojas se mueven y
// la malla no las tiene completas, así que ahí la foto suele traer hoja y no lo que hay detrás. Lo que la foto misma midió dice dónde
// estaba la hoja en ese momento.
fn clear(q: vec2f, z: f32) -> f32 {
  let mine = measured(q);
  if (mine > 0.0 && mine < z - 0.15) { return 0.05; }
  let r = 0.2 * view.focal / z;
  for (var i = 0; i < 16; i++) {
    let a = f32(i) * 0.785398;
    let p = q + vec2f(cos(a), sin(a)) * r * select(0.5, 1.0, i < 8);
    if (any(p < vec2f(0.0)) || any(p >= view.size)) { continue; }
    if (0.3 / max(textureLoad(depth, vec2i(p), 0), 1e-6) < z - 0.6) { return 0.15; }
    let there = measured(p);
    if (there > 0.0 && there < z - 0.6) { return 0.15; }
  }
  return select(0.7, 1.0, mine > 0.0);
}

fn vertexAt(v: u32) -> vec3f { return vec3f(position[v * 3u], position[v * 3u + 1u], position[v * 3u + 2u]); }

@compute @workgroup_size(64)
fn gather(@builtin(global_invocation_id) id: vec3u) {
  let v = id.x + id.y * 4194240u;
  if (v >= arrayLength(&sums)) { return; }
  let X = vertexAt(v);
  let Y = inside(X);
  if (Y.z < 0.3) { return; }
  let off = Y.xy / Y.z * view.focal;
  let q = off + 0.5 * view.size;
  if (any(abs(off) > view.half.xy)) { return; }
  let near = 0.3 / max(textureLoad(depth, vec2i(q), 0), 1e-6);
  if (Y.z > near * 1.003 + 0.05) { return; }
  let C = -(view.a.xyz * view.a.w + view.b.xyz * view.b.w + view.c.xyz * view.c.w);
  let far = length(C - X);
  let slant = dot(C - X, normal[v].xyz) / far;
  if (slant < 0.1) { return; }
  let c = textureSampleLevel(small, smooth_, q / view.size, 0.0);
  if (c.a < 0.6) { return; }
  let color = c.rgb / c.a;
  let rim = min(vec2f(1.0), (1.0 - abs(off) / view.half.xy) * 4.0);
  let burnt = smoothstep(0.85, 0.99, max(color.r, max(color.g, color.b)));
  let w = pow(view.focal / far * 0.02 * slant, 2.0) * rim.x * rim.y * (1.0 - 0.9 * burnt) * view.span.z * clear(q, Y.z);
  sums[v] += vec4f(color * view.half.z, 1.0) * w;
}

@compute @workgroup_size(64)
fn compare(@builtin(global_invocation_id) id: vec3u) {
  let k = id.x + id.y * 4194240u;
  if (k >= arrayLength(&corners) || corners[k].y != view.photo + 1u) { return; }
  let Y = inside(vertexAt(corners[k].x));
  let q = Y.xy / Y.z * view.focal + 0.5 * view.size;
  let c = textureSampleLevel(small, smooth_, q / view.size, 0.0);
  // Cuánto cambia la foto a 5 y 10 cm de ahí: al lado de una franja negra, con que la malla esté corrida un par de centímetros, las
  // demás fotos dicen otro tono.
  let gray = vec3f(0.299, 0.587, 0.114);
  var low = 9.0;
  var high = 0.0;
  for (var i = 0; i < 16; i++) {
    let a = f32(i) * 0.785398;
    let s = textureSampleLevel(small, smooth_, (q + vec2f(cos(a), sin(a)) * select(0.05, 0.1, i < 8) * view.focal / Y.z) / view.size, 0.0);
    if (s.a < 0.6) { continue; }
    let light = dot(s.rgb / s.a, gray);
    low = min(low, light);
    high = max(high, light);
  }
  let change = select(log((high + 0.03) / (low + 0.03)) / 0.1, 9.0, low > high);
  own[k] = vec4f(c.rgb / max(c.a, 0.01), max(0.002, 1.0 / (1.0 + change * change * change * change)));
}
`;

/** Por cuánto se multiplica la foto en cada vértice del atlas para que quede con el tono de todas, y cuánto fiarse (0, si ninguna lo vio). */
const RATIO = /* wgsl */ `
@group(0) @binding(0) var<storage, read> sums: array<vec4f>;
@group(0) @binding(1) var<storage, read> corners: array<vec2u>;
@group(0) @binding(2) var<storage, read_write> own: array<vec4f>;
@compute @workgroup_size(64)
fn ratio(@builtin(global_invocation_id) id: vec3u) {
  let k = id.x + id.y * 4194240u;
  if (k >= arrayLength(&corners) || corners[k].y == 0u) { return; }
  let all = sums[corners[k].x];
  let mine = own[k];
  if (all.w < 1e-9) { own[k] = vec4f(1.0, 1.0, 1.0, 0.0); return; }
  let want = all.rgb / all.w;
  // La claridad cambia lo que haga falta; el color, poco: en lo oscuro un error chico lo volvería morado.
  let gray = vec3f(0.299, 0.587, 0.114);
  let light = clamp((dot(want, gray) + 0.03) / (dot(mine.rgb, gray) + 0.03), 0.4, 2.2);
  let hue = (want + 0.06) / (mine.rgb + 0.06) / ((dot(want, gray) + 0.06) / (dot(mine.rgb, gray) + 0.06));
  own[k] = vec4f(light * clamp(hue, vec3f(0.88), vec3f(1.14)), mine.w);
}
`;

/** Copia cada triángulo de la foto original (con la curva del lente) a su lugar en el atlas. */
const COPY = /* wgsl */ `${SLID}${PHOTO}
struct Lens { size: vec2f, focal: f32, k1: f32, f: f32, cx: f32, cy: f32, k2: f32, p1: f32, p2: f32, w: f32, h: f32, slide: vec4f, plane: vec4f, atlas: vec2f, planar: f32, b: f32 }
@group(0) @binding(0) var<uniform> lens: Lens;
@group(0) @binding(1) var photo: texture_2d<f32>;
@group(0) @binding(2) var smooth_: sampler;
@group(0) @binding(3) var<storage, read> spots: array<vec4f>;
@group(0) @binding(4) var<storage, read> tints: array<vec4f>;
@group(0) @binding(5) var<storage, read> index: array<u32>;
@group(0) @binding(6) var blue: texture_2d<f32>;
@group(0) @binding(7) var red: texture_2d<f32>;
struct Out { @builtin(position) at: vec4f, @location(0) p: vec2f, @location(1) tint: vec3f }

/** spots: dónde va cada vértice en el atlas y dónde está en la foto (px). */
fn put(at: vec2f, p: vec2f, tint: vec3f) -> Out {
  let q = at / lens.atlas * 2.0 - 1.0;
  return Out(vec4f(q.x, -q.y, 0.0, 1.0), p, tint);
}

@vertex fn place(@builtin(vertex_index) i: u32) -> Out {
  let v = index[i];
  return put(spots[v].xy, spots[v].zw, tints[v].rgb);
}

/** El mismo triángulo un par de píxeles más grande, para que en las orillas no se vea una raya. */
@vertex fn wider(@builtin(vertex_index) i: u32) -> Out {
  let t = i / 3u * 3u;
  let v = index[i];
  let middle = (spots[index[t]] + spots[index[t + 1u]] + spots[index[t + 2u]]) / 3.0;
  let d = spots[v] - middle;
  let more = 1.8 / max(length(d.xy), 0.5);
  let out = middle + d * (1.0 + more);
  return put(out.xy, out.zw, tints[v].rgb);
}

fn tone(p: vec2f) -> vec3f {
  let q = slid((p - 0.5 * lens.size) / lens.focal, lens.slide, lens.plane, lens.cy / lens.f, lens.h / lens.f);
  let r = dot(q, q);
  let d = 1.0 + r * (lens.k1 + r * lens.k2);
  let x = q.x * d + 2.0 * lens.p1 * q.x * q.y + lens.p2 * (r + 2.0 * q.x * q.x);
  let y = q.y * d + lens.p1 * (r + 2.0 * q.y * q.y) + 2.0 * lens.p2 * q.x * q.y;
  return colorOf(photo, blue, red, smooth_, vec2f((x * lens.f + lens.cx) / lens.w, (y * lens.f + lens.cy) / lens.h), lens.planar);
}

@fragment fn copy(@location(0) p: vec2f, @location(1) tint: vec3f) -> @location(0) vec4f {
  let dx = dpdx(p);
  let dy = dpdy(p);
  var sum = vec3f(0.0);
  for (var i = 0; i < 4; i++) { sum += tone(p + (f32(i & 1) - 0.5) * 0.5 * dx + (f32(i >> 1) - 0.5) * 0.5 * dy); }
  return vec4f(sum * 0.25 * tint, 1.0);
}
`;

/** Cada copia del atlas, a la mitad de la anterior, sin contar lo que quedó vacío; y el atlas con lo vacío lleno de lo que tiene al lado. */
const FILL = /* wgsl */ `
@group(0) @binding(0) var full: texture_2d<f32>;
@group(0) @binding(1) var<uniform> top: vec4u;
@vertex fn whole(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(f32(i32(i & 1u) * 4 - 1), f32(i32(i >> 1u) * 4 - 1), 0.0, 1.0);
}
@fragment fn halve(@builtin(position) p: vec4f) -> @location(0) vec4f {
  var sum = vec4f(0.0);
  for (var i = 0; i < 4; i++) {
    let c = textureLoad(full, vec2i(p.xy) * 2 + vec2i(i & 1, i >> 1), 0);
    if (c.a > 0.5) { sum += vec4f(c.rgb, 1.0); }
  }
  return select(vec4f(0.0), vec4f(sum.rgb / max(sum.a, 1.0), 1.0), sum.a > 0.0);
}
@fragment fn fill(@builtin(position) p: vec4f) -> @location(0) vec4f {
  let at = vec2u(p.xy) + top.xy;
  for (var l = 0u; l < textureNumLevels(full); l++) {
    let c = textureLoad(full, at >> vec2u(l), l);
    if (c.a > 0.5) { return vec4f(c.rgb, 1.0); }
  }
  return vec4f(0.5, 0.5, 0.5, 1.0);
}
`;

/** `width`, `height`, `focal`, `lo` y `hi`: los de las fotos derechas (createStereo de dense-gpu.js). */
export async function createPainter({ device }, { width, height, focal, lo, hi }) {
  const T = GPUTextureUsage;
  const B = GPUBufferUsage;
  const module = (code) => device.createShaderModule({ code });
  const [deep, copying, toning] = [module(DEPTH), module(COPY), module(TONES)];
  const compute = (from, entryPoint) => device.createComputePipelineAsync({ layout: "auto", compute: { module: from, entryPoint } });
  const pasting = (entryPoint) => device.createRenderPipelineAsync({
    layout: "auto",
    vertex: { module: copying, entryPoint },
    fragment: { module: copying, entryPoint: "copy", targets: [{ format: "rgba8unorm" }] },
    primitive: { topology: "triangle-list" },
  });
  const filling = module(FILL);
  const sweep = (entryPoint) => device.createRenderPipelineAsync({ layout: "auto", vertex: { module: filling, entryPoint: "whole" }, fragment: { module: filling, entryPoint, targets: [{ format: "rgba8unorm" }] }, primitive: { topology: "triangle-list" } });
  const [drawing, scoring, gathering, comparing, dividing, wider, exact, halve, fill, squares] = await Promise.all([
    device.createRenderPipelineAsync({
      layout: "auto",
      vertex: { module: deep, entryPoint: "place", buffers: [{ arrayStride: 12, attributes: [{ shaderLocation: 0, offset: 0, format: "float32x3" }] }] },
      primitive: { topology: "triangle-list" },
      depthStencil: { format: "depth32float", depthWriteEnabled: true, depthCompare: "greater" },
    }),
    compute(module(SCORE), "score"), compute(toning, "gather"), compute(toning, "compare"), compute(module(RATIO), "ratio"), pasting("wider"), pasting("place"), sweep("halve"), sweep("fill"), compute(module(JPEG_SHADER), "main"),
  ]);
  const smooth = device.createSampler({ magFilter: "linear", minFilter: "linear", addressModeU: "clamp-to-edge", addressModeV: "clamp-to-edge" });
  const filled = (data, usage) => {
    const buffer = device.createBuffer({ size: data.byteLength, usage: usage | B.COPY_DST });
    device.queue.writeBuffer(buffer, 0, data);
    return buffer;
  };

  const bind = (pipeline, resources) => device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: resources.map(([binding, resource]) => ({ binding, resource })) });
  const viewOf = ({ pose: { R, C }, half, trust = 1 }, photo, gain = 1) => {
    const raw = new ArrayBuffer(96);
    new Float32Array(raw).set([width, height, focal]);
    new Uint32Array(raw)[3] = photo;
    for (let r = 0; r < 3; r += 1) new Float32Array(raw).set([R[r * 3], R[r * 3 + 1], R[r * 3 + 2], -(R[r * 3] * C[0] + R[r * 3 + 1] * C[1] + R[r * 3 + 2] * C[2])], 4 + r * 4);
    new Float32Array(raw).set([half[0] - 8, half[1] - 8, gain, 0, lo, hi, trust], 16);
    return filled(raw, B.UNIFORM);
  };
  /** Lo que tapa a lo demás desde una foto. */
  const cover = (encoder, uniform, depth, position, index, count) => {
    const draw = encoder.beginRenderPass({ colorAttachments: [], depthStencilAttachment: { view: depth.createView(), depthClearValue: 0, depthLoadOp: "clear", depthStoreOp: "store" } });
    draw.setPipeline(drawing);
    draw.setBindGroup(0, bind(drawing, [[0, { buffer: uniform }]]));
    draw.setVertexBuffer(0, position);
    draw.setIndexBuffer(index, "uint32");
    draw.drawIndexed(count);
    draw.end();
  };
  const each = (pass, pipeline, resources, count) => {
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, bind(pipeline, resources));
    pass.dispatchWorkgroups(Math.min(65535, Math.ceil(count / 64)), Math.ceil(count / 4194240));
  };

  /**
   * Las mejores fotos de cada triángulo: Uint32Array con BEST parejas [nota << 16 | foto + 1, tono]. `views`: [{pose, gray, half,
   * ranges, trust}], con la foto gris ya derecha, lo que midió (`checked` de createStereo), cuánto fiarse de ella (de 0 a 1) y [medio
   * ancho, medio alto] de lo que en ella es foto.
   */
  async function rate({ position, index, normal }, views) {
    const triangles = index.length / 3;
    const buffers = [filled(position, B.STORAGE | B.VERTEX), filled(index, B.STORAGE | B.INDEX), filled(normal, B.STORAGE)];
    const best = device.createBuffer({ size: triangles * BEST * 8, usage: B.STORAGE | B.COPY_SRC });
    const back = device.createBuffer({ size: best.size, usage: B.MAP_READ | B.COPY_DST });
    const depth = device.createTexture({ size: [width, height], format: "depth32float", usage: T.RENDER_ATTACHMENT | T.TEXTURE_BINDING });
    const uniforms = views.map((v, photo) => viewOf(v, photo));
    views.forEach(({ gray, ranges }, photo) => {
      const encoder = device.createCommandEncoder();
      cover(encoder, uniforms[photo], depth, buffers[0], buffers[1], index.length);
      const pass = encoder.beginComputePass();
      each(pass, scoring, [{ buffer: uniforms[photo] }, ...buffers.map((buffer) => ({ buffer })), { buffer: best }, depth.createView(), gray.createView(), ranges.createView()].map((r, i) => [i, r]), triangles);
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

  /**
   * El tono de cada vértice según todas las fotos que lo ven. `normal`: el de cada vértice (xyz_); `views`: [{pose, half, tone, gain, ranges,
   * trust}].
   * Da {colors: [r, g, b, peso] por vértice, sumados; y lo que usa `match`}.
   */
  async function gather({ position, index, normal }, views) {
    const vertices = position.length / 3;
    const [place, list, facing] = [filled(position, B.STORAGE | B.VERTEX), filled(index, B.INDEX), filled(normal, B.STORAGE)];
    const sums = device.createBuffer({ size: vertices * 16, usage: B.STORAGE | B.COPY_SRC });
    const back = device.createBuffer({ size: sums.size, usage: B.MAP_READ | B.COPY_DST });
    const depth = device.createTexture({ size: [width, height], format: "depth32float", usage: T.RENDER_ATTACHMENT | T.TEXTURE_BINDING });
    const uniforms = views.map((v, photo) => viewOf(v, photo, v.gain));
    views.forEach((v, photo) => {
      const encoder = device.createCommandEncoder();
      cover(encoder, uniforms[photo], depth, place, list, index.length);
      const pass = encoder.beginComputePass();
      each(pass, gathering, [[0, { buffer: uniforms[photo] }], [1, { buffer: place }], [2, { buffer: facing }], [3, { buffer: sums }], [4, depth.createView()], [5, v.tone.createView()], [6, smooth], [9, v.ranges.createView()]], vertices);
      pass.end();
      device.queue.submit([encoder.finish()]);
    });
    const encoder = device.createCommandEncoder();
    encoder.copyBufferToBuffer(sums, 0, back, 0, sums.size);
    device.queue.submit([encoder.finish()]);
    await back.mapAsync(GPUMapMode.READ);
    const colors = new Float32Array(back.getMappedRange().slice(0));
    for (const b of [list, facing, back, depth]) b.destroy();
    return { colors, sums, place, uniforms, views };
  }

  /**
   * Por cuánto se multiplica cada foto en el atlas. `corners`: [vértice, foto + 1] de cada vértice del atlas (0 si no le tocó foto);
   * `index`: sus triángulos. Da un arreglo en la tarjeta que usa `atlas`.
   */
  async function match({ sums, place, uniforms, views }, corners, index) {
    const count = corners.length / 2;
    const which = filled(corners, B.STORAGE);
    const own = device.createBuffer({ size: count * 16, usage: B.STORAGE | B.COPY_SRC | B.COPY_DST });
    const back = device.createBuffer({ size: own.size, usage: B.MAP_READ | B.COPY_DST });
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    views.forEach((v, photo) => each(pass, comparing, [[0, { buffer: uniforms[photo] }], [1, { buffer: place }], [5, v.tone.createView()], [6, smooth], [7, { buffer: which }], [8, { buffer: own }]], count));
    each(pass, dividing, [[0, { buffer: sums }], [1, { buffer: which }], [2, { buffer: own }]], count);
    pass.end();
    encoder.copyBufferToBuffer(own, 0, back, 0, own.size);
    device.queue.submit([encoder.finish()]);
    await back.mapAsync(GPUMapMode.READ);
    device.queue.writeBuffer(own, 0, steadied(new Float32Array(back.getMappedRange()), index, corners, views.map((v) => v.gain)));
    for (const b of [back, which, sums, place, ...uniforms]) b.destroy();
    return own;
  }

  /**
   * El atlas, de `side` × `tall`. `spots`: por vértice, [x, y] en el atlas y [x, y] en su foto derecha (px); `tints`: de `match`.
   * `add(foto, cámara, triángulos)` pega los triángulos (índices de vértices) de una foto.
   */
  function atlas([side, tall], spots, tints) {
    const levels = 9;
    const texture = device.createTexture({ size: [side, tall], mipLevelCount: levels, format: "rgba8unorm", usage: T.RENDER_ATTACHMENT | T.TEXTURE_BINDING | T.COPY_DST });
    const level = (baseMipLevel) => texture.createView({ baseMipLevel, mipLevelCount: 1 });
    const where = filled(spots, B.STORAGE);
    let fresh = true;
    return {
      add(photo, { lens, size: [w, h], slide }, triangles) {
        const full = photoOnCard(device, photo);
        const uniform = filled(new Float32Array([width, height, focal, lens[3], lens[0], lens[1], lens[2], lens[4], lens[5], lens[6], w, h, ...slide, side, tall, full.planar, 0]), B.UNIFORM);
        const list = filled(triangles, B.STORAGE);
        const encoder = device.createCommandEncoder();
        const pass = encoder.beginRenderPass({ colorAttachments: [{ view: level(0), loadOp: fresh ? "clear" : "load", clearValue: [0, 0, 0, 0], storeOp: "store" }] });
        fresh = false;
        for (const pipeline of [wider, exact]) {
          pass.setPipeline(pipeline);
          pass.setBindGroup(0, bind(pipeline, [{ buffer: uniform }, full.views[0], smooth, { buffer: where }, { buffer: tints }, { buffer: list }, full.views[1], full.views[2]].map((r, i) => [i, r])));
          pass.draw(triangles.length);
        }
        pass.end();
        device.queue.submit([encoder.finish()]);
        for (const b of [full, uniform, list]) b.destroy();
      },
      /** Los colores de lo que ninguna foto vio: {x, y, side, data (RGBA)}. Va después de las fotos. */
      dab({ x, y, side: n, data }) {
        if (n) device.queue.writeTexture({ texture, origin: [x, y] }, data, { bytesPerRow: n * 4 }, [n, n]);
      },
      /** Como imagen JPEG, de esa calidad (de 50 a 100). */
      async save(quality = 93) {
        const rows = 512;
        const strips = Math.ceil(tall / rows);
        const sizeOf = (k) => (side / 16) * (Math.min(rows, Math.ceil((tall - k * rows) / 16) * 16) / 16) * 6 * WORDS * 4;
        const strip = device.createTexture({ size: [side, rows], format: "rgba8unorm", usage: T.RENDER_ATTACHMENT | T.TEXTURE_BINDING });
        const blocks = device.createBuffer({ size: sizeOf(0), usage: B.STORAGE | B.COPY_SRC });
        const backs = Array.from({ length: Math.min(3, strips) }, () => device.createBuffer({ size: sizeOf(0), usage: B.MAP_READ | B.COPY_DST }));
        const tables = filled(shaderTables(quality), B.STORAGE);
        const top = filled(new Uint32Array(4), B.UNIFORM);
        const pass = (encoder, pipeline, view, resources) => {
          const draw = encoder.beginRenderPass({ colorAttachments: [{ view, loadOp: "clear", storeOp: "store" }] });
          draw.setPipeline(pipeline);
          draw.setBindGroup(0, bind(pipeline, resources));
          draw.draw(3);
          draw.end();
        };
        const smaller = device.createCommandEncoder();
        for (let l = 1; l < levels; l += 1) pass(smaller, halve, level(l), [[0, level(l - 1)]]);
        device.queue.submit([smaller.finish()]);
        // Los hilos cuentan primero cuánto sale cada símbolo, y con las cuentas de todos se escogen los códigos más cortos.
        const threads = Array.from({ length: Math.min(strips, Math.max(1, (navigator.hardwareConcurrency || 4) - 2)) }, () => new Worker(new URL("./jpeg-worker.js?v=20261229g", import.meta.url), { type: "module" }));
        const answers = (key) => new Promise((ok, fail) => {
          const list = new Array(strips);
          let left = strips;
          for (const thread of threads) {
            thread.onmessage = ({ data }) => {
              list[data.strip] = data[key];
              left -= 1;
              if (!left) ok(list);
            };
            thread.onerror = (event) => fail(new Error(event.message || "Falló un hilo"));
          }
        });
        try {
          const counting = answers("counts");
          const free = backs.map(() => Promise.resolve());
          for (let k = 0; k < strips; k += 1) {
            const [turn, size] = [k % backs.length, sizeOf(k)];
            await free[turn];
            device.queue.writeBuffer(top, 0, new Uint32Array([0, k * rows, 0, 0]));
            const encoder = device.createCommandEncoder();
            pass(encoder, fill, strip.createView(), [[0, texture.createView()], [1, { buffer: top }]]);
            const count = encoder.beginComputePass();
            count.setPipeline(squares);
            count.setBindGroup(0, bind(squares, [[0, strip.createView()], [1, { buffer: tables }], [2, { buffer: blocks }]]));
            count.dispatchWorkgroups(side / 16, size / (side / 16) / 6 / WORDS / 4);
            count.end();
            encoder.copyBufferToBuffer(blocks, 0, backs[turn], 0, size);
            device.queue.submit([encoder.finish()]);
            free[turn] = backs[turn].mapAsync(GPUMapMode.READ, 0, size).then(() => {
              const data = backs[turn].getMappedRange(0, size).slice(0);
              backs[turn].unmap();
              threads[k % threads.length].postMessage({ strip: k, blocks: data }, [data]);
            });
          }
          await Promise.all(free);
          const counts = await counting;
          const codes = [0, 1, 2, 3].map((i) => codesFor(counts.reduce((sum, one) => sum.map((v, s) => v + one[i][s]), new Float64Array(256))));
          const writing = answers("bytes");
          for (const thread of threads) thread.postMessage({ codes });
          return new Blob(jpegOf({ width: side, height: tall, rows, quality, codes, strips: await writing }), { type: "image/jpeg" });
        } finally {
          for (const thread of threads) thread.terminate();
          for (const b of [...backs, blocks, strip, tables, top, texture, where, tints]) b.destroy();
        }
      },
    };
  }

  return { rate, gather, match, atlas };
}
