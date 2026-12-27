// El hilo del splat: endereza las fotos con la tarjeta gráfica, entrena las gotas (vendor/splatjs) y las dibuja en el lienzo de la página
// mientras aprende. También abre un splat ya hecho. Todo queda en este navegador.
import { createGpu } from "./vendor/splatjs/gpu/context.js";
import { initGaussians } from "./vendor/splatjs/gs/init.js";
import { GSTrainer } from "./vendor/splatjs/gs/trainer.js";
import { bakeOpacityCompensation, gaussiansToPly } from "./vendor/splatjs/io/ply.js";
import { PIXELS, colorists, pinholes } from "./splat-job.js?v=20261226g";
import { frameOf, readPly, STRIDE } from "./splat-ply.js?v=20261226g";

/** Lo más que se dibuja de una vez. */
const VIEW = [2560, 1440];
/** Cada cuántas vueltas se mudan las gotas que no se ven y se añaden otras, y desde cuál. */
const REFINE = 2500;
const REFINE_FROM = 1500;
/** Con menos opacidad no se ve: solo haría más pesado el archivo. */
const INVISIBLE = Math.log(1 / 254);

let canvas = null;
let screen = null;
let gpu = null;
let trainer = null;
let camera = null;
let dirty = false;
let training = false;
/** El trabajo en curso: si cambia, el anterior se deja. */
let turn = 0;

const say = (type, data = {}, move = []) => postMessage({ type, ...data }, move);

const FLATTEN = /* wgsl */ `
struct Lens { size: vec2f, focal: f32, k1: f32, f: f32, cx: f32, cy: f32, k2: f32, p1: f32, p2: f32, w: f32, h: f32, grid: f32 }
@group(0) @binding(0) var<uniform> lens: Lens;
@group(0) @binding(1) var photo: texture_2d<f32>;
@group(0) @binding(2) var smooth_: sampler;

@vertex fn whole(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(f32(i32(i & 1u) * 4 - 1), f32(i32(i >> 1u) * 4 - 1), 0.0, 1.0);
}

// Cada píxel promedia los de la foto que le tocan. Lo que la cámara no alcanzó a ver sale con 0 y no cuenta.
@fragment fn flatten(@builtin(position) p: vec4f) -> @location(0) vec4f {
  var sum = vec3f(0.0);
  let n = i32(lens.grid);
  for (var i = 0; i < n * n; i++) {
    let q = (floor(p.xy) + (vec2f(f32(i % n), f32(i / n)) + 0.5) / lens.grid - 0.5 * lens.size) / lens.focal;
    let r = dot(q, q);
    let d = 1.0 + r * (lens.k1 + r * lens.k2);
    let x = q.x * d + 2.0 * lens.p1 * q.x * q.y + lens.p2 * (r + 2.0 * q.x * q.x);
    let y = q.y * d + lens.p1 * (r + 2.0 * q.y * q.y) + 2.0 * lens.p2 * q.x * q.y;
    let at = vec2f((x * lens.f + lens.cx) / lens.w, (y * lens.f + lens.cy) / lens.h);
    if (any(at < vec2f(0.0)) || any(at > vec2f(1.0))) { return vec4f(0.0); }
    sum += textureSampleLevel(photo, smooth_, at, 0.0).rgb;
  }
  return vec4f(sum / f32(n * n), 1.0);
}`;

/** Da una función que endereza una foto y devuelve sus píxeles, 4 bytes cada uno. */
function straightener(device) {
  const module = device.createShaderModule({ code: FLATTEN });
  const pipeline = device.createRenderPipeline({ layout: "auto", vertex: { module, entryPoint: "whole" }, fragment: { module, entryPoint: "flatten", targets: [{ format: "rgba8unorm" }] } });
  const sampler = device.createSampler({ magFilter: "linear", minFilter: "linear" });
  const [T, B] = [GPUTextureUsage, GPUBufferUsage];
  return async (bitmap, { lens, size }, { w, h, f }) => {
    const photo = device.createTexture({ size: [bitmap.width, bitmap.height], format: "rgba8unorm", usage: T.TEXTURE_BINDING | T.COPY_DST | T.RENDER_ATTACHMENT });
    device.queue.copyExternalImageToTexture({ source: bitmap }, { texture: photo }, [bitmap.width, bitmap.height]);
    const grid = Math.max(1, Math.round(bitmap.width / w / 1.5));
    const uniform = device.createBuffer({ size: 64, usage: B.UNIFORM | B.COPY_DST });
    device.queue.writeBuffer(uniform, 0, new Float32Array([w, h, f, lens[3], lens[0], lens[1], lens[2], lens[4], lens[5], lens[6], size[0], size[1], grid]));
    const flat = device.createTexture({ size: [w, h], format: "rgba8unorm", usage: T.RENDER_ATTACHMENT | T.COPY_SRC });
    const bytesPerRow = 256 * Math.ceil(w / 64);
    const back = device.createBuffer({ size: bytesPerRow * h, usage: B.COPY_DST | B.MAP_READ });
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginRenderPass({ colorAttachments: [{ view: flat.createView(), loadOp: "clear", storeOp: "store" }] });
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: uniform } }, { binding: 1, resource: photo.createView() }, { binding: 2, resource: sampler }] }));
    pass.draw(3);
    pass.end();
    encoder.copyTextureToBuffer({ texture: flat }, { buffer: back, bytesPerRow }, [w, h]);
    device.queue.submit([encoder.finish()]);
    await back.mapAsync(GPUMapMode.READ);
    const rows = new Uint8Array(back.getMappedRange());
    const pixels = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y += 1) pixels.set(rows.subarray(y * bytesPerRow, y * bytesPerRow + w * 4), y * w * 4);
    for (const x of [photo, flat, back, uniform]) x.destroy();
    return pixels;
  };
}

async function openCard() {
  trainer = null;
  gpu?.dispose();
  gpu = await createGpu();
  const mine = gpu;
  mine.onLost = () => mine === gpu && fail(new Error("La tarjeta gráfica se reinició. Cierra otros programas que la usen y prueba otra vez."));
  screen.configure({ device: gpu.device, format: navigator.gpu.getPreferredCanvasFormat(), alphaMode: "opaque" });
}

function fail(error) {
  console.error(error);
  turn += 1;
  training = false;
  say("error", { message: error.message || String(error) });
}

function draw() {
  if (!trainer || !camera || !dirty) return;
  dirty = false;
  const { w, h } = camera;
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  trainer.renderView(camera, screen);
}

const breath = () => new Promise((ok) => setTimeout(ok, 0));

async function make({ job, turns, splats }) {
  const mine = (turn += 1);
  training = true;
  await openCard();
  const { device } = gpu;
  const { files, poses, cameras, cloud } = job;
  const cams = pinholes(poses, cameras, Math.min(PIXELS, device.limits.maxStorageBufferBindingSize / 4));
  const lists = colorists(cloud, cams);
  const seeds = cloud.start.length - 1;
  const points = Array.from({ length: seeds }, (_, i) => ({ X: Array.from(cloud.points.slice(i * 3, i * 3 + 3)), rgb: [0.5, 0.5, 0.5] }));
  const copies = Math.min(24, Math.max(2, Math.round(Math.min(250000, Math.max(60000, seeds * 8)) / seeds) - 1));
  const model = initGaussians(points, copies, splats);
  trainer = await GSTrainer.create({ gpu, maxIters: turns, maxSplats: splats });
  // El entrenador pide todas las fotos de una vez. Se le da una en blanco para todas, y cada una entra en su sitio según se endereza.
  const blank = new Uint8Array(Math.max(...cams.map((c) => c.w * c.h)) * 4);
  trainer.setup(model, cams, cams.map(({ w, h }) => ({ tw: w, th: h, rgba: blank.subarray(0, w * h * 4) })), ...VIEW, model.radius);
  trainer.excluded = new Set();
  trainer.holdout = -1;
  say("frame", frameOf(model.data, model.n, -Infinity));

  const straight = straightener(device);
  const open = (i) => createImageBitmap(files[i], { colorSpaceConversion: "none", imageOrientation: "none" });
  const ahead = 6;
  const waiting = files.slice(0, ahead).map((_, i) => open(i));
  const logit = (v) => Math.log(v / (1 - v));
  for (let i = 0; i < files.length; i += 1) {
    const bitmap = await waiting[i];
    waiting[i] = null;
    if (i + ahead < files.length) waiting[i + ahead] = open(i + ahead);
    const pixels = await straight(bitmap, cameras[i], cams[i]);
    bitmap.close();
    if (mine !== turn) return;
    trainer._writePicture(trainer.camMeta[i], pixels, null);
    for (let k = 0; k < lists[i].length; k += 2) {
      const color = [0, 1, 2].map((c) => logit(Math.min(0.98, Math.max(0.02, pixels[lists[i][k + 1] * 4 + c] / 255))));
      for (let c = 0; c <= copies; c += 1) {
        const g = lists[i][k] * (copies + 1) + c;
        if (g < trainer.n) model.data.set(color, g * STRIDE + 10);
      }
    }
    say("progress", { text: "Enderezando las fotos", part: 0.15 * ((i + 1) / files.length) });
  }
  device.queue.writeBuffer(trainer.bufParams, 0, model.data.buffer, model.data.byteOffset, trainer.n * STRIDE * 4);
  await train(mine, turns);
}

async function train(mine, turns) {
  const { device } = gpu;
  const fences = [];
  let batch = 15;
  let drawn = 0;
  let refined = 0;
  const started = performance.now();
  while (mine === turn && trainer.iter < turns) {
    const t0 = performance.now();
    for (let k = 0; k < batch; k += 1) trainer.stepOnce();
    if (trainer.iter > REFINE_FROM && trainer.iter - refined >= REFINE) {
      refined = trainer.iter;
      await trainer.refine();
      if (mine !== turn) return;
    }
    // Lo que se mira manda: si se mueve la vista se dibuja enseguida, y si no, de vez en cuando para ver cómo aprende.
    if (dirty || t0 - drawn > 700) {
      drawn = t0;
      dirty = true;
      draw();
    }
    fences.push(device.queue.onSubmittedWorkDone());
    if (fences.length > 3) await fences.shift();
    await breath();
    batch = Math.max(2, Math.min(48, Math.round(batch * 0.7 + 0.3 * batch * (60 / Math.max(4, performance.now() - t0)))));
    say("progress", { text: "Aprendiendo de las fotos", part: 0.15 + 0.85 * (trainer.iter / turns) });
  }
  if (mine !== turn) return;
  await Promise.all(fences);
  training = false;
  dirty = true;
  draw();
  const mse = await trainer.readLoss();
  say("made", { splats: trainer.n, seconds: (performance.now() - started) / 1000, match: mse > 0 ? -10 * Math.log10(mse) : null });
}

async function open({ file }) {
  const mine = (turn += 1);
  training = false;
  say("progress", { text: "Abriendo " + file.name, part: 0.3 });
  const { data, n, sh, shK, dc } = readPly(await file.arrayBuffer());
  await openCard();
  if (mine !== turn) return;
  // Los otros programas no compensan la opacidad: se dibuja como ellos.
  trainer = await GSTrainer.create({ gpu, maxSplats: n, capMult: 1, mipComp: false, shDeg: { 0: 0, 3: 1, 8: 2, 15: 3 }[shK] });
  const frame = frameOf(data, n);
  trainer.setup({ data, n, dc }, [], [], ...VIEW, frame.radius);
  if (sh) gpu.device.queue.writeBuffer(trainer.bufSH, 0, sh);
  say("frame", frame);
  say("opened", { splats: n });
}

/** El .ply de siempre, el que abre cualquier visor. */
async function save() {
  const { data, n, sh, shK, dc } = await trainer.readGaussians();
  const eyes = Float32Array.from(trainer.camMeta.flatMap(({ R, t }) => [0, 1, 2].map((k) => -(R[k] * t[0] + R[3 + k] * t[1] + R[6 + k] * t[2]))));
  const baked = trainer.camMeta.length ? bakeOpacityCompensation(data, n, trainer.camMeta[0].f, eyes, trainer.dilate) : data;
  let kept = 0;
  for (let i = 0; i < n; i += 1) {
    if (baked[i * STRIDE + 13] <= INVISIBLE) continue;
    baked.copyWithin(kept * STRIDE, i * STRIDE, (i + 1) * STRIDE);
    sh?.copyWithin(kept * shK * 3, i * shK * 3, (i + 1) * shK * 3);
    kept += 1;
  }
  say("saved", { blob: gaussiansToPly(baked, kept, sh, shK, dc), splats: kept });
}

const jobs = {
  canvas({ surface }) {
    canvas = surface;
    screen = canvas.getContext("webgpu");
  },
  make,
  open,
  save,
  stop() {
    turn += 1;
    training = false;
  },
  camera({ view }) {
    camera = view;
    dirty = true;
    if (!training) draw();
  },
};

onmessage = async ({ data }) => {
  try {
    await jobs[data.type](data);
  } catch (error) {
    fail(error);
  }
};
