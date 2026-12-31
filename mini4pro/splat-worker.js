// El hilo del splat: endereza las fotos con la tarjeta gráfica, entrena las gotas (vendor/splatjs) y las dibuja en el lienzo de la página
// mientras aprende. También abre un splat ya hecho. Todo queda en este navegador.
import { createGpu } from "./vendor/splatjs/gpu/context.js";
import { initGaussians } from "./vendor/splatjs/gs/init.js";
import { GSTrainer } from "./vendor/splatjs/gs/trainer.js";
import { bakeOpacityCompensation, gaussiansToPly } from "./vendor/splatjs/io/ply.js";
import { SLID, slidesOf, within } from "./dense.js?v=20261231e";
import { flatsOf, flatten } from "./splat-flat.js?v=20261231e";
import { PIXELS, around, boundsOf, columnsOf, cropped, enoughFor, halved, pinholes } from "./splat-job.js?v=20261231e";
import { frameOf, hideFog, hideOutside, readPly, STRIDE } from "./splat-ply.js?v=20261231e";

/** Lo más que se dibuja de una vez. */
const VIEW = [2560, 1440];
/** Cada cuántas vueltas nacen gotas y se mudan las que no se ven. */
const REFINE = 500;
/** La primera parte se aprende con las fotos a mitad de tamaño: da igual de bien y tarda menos. */
const HALVES = 0.25;
/** Con menos fotos que vean el área no hay de dónde aprenderla. */
const LEAST = 3;
/** Fotos que la CPU va abriendo a la vez mientras la tarjeta trabaja. */
const AHEAD = 6;
/** Cómo aprende: compara también el dibujo de la foto y no solo el color, y las gotas nuevas van donde más se equivoca. */
const LEARN = { tileSsim: 0.2, errDonors: true };
/** Lo más que mide una gota cuando se hace un área (m): sin tope crecen hacia donde ninguna foto cuenta, y dibujarlas lo pone lento. */
const BIGGEST = 1;
/**
 * Con un área, en qué partes del entrenamiento se quitan las gotas que flotan y se aplastan contra los techos y el suelo las que se levantan.
 * Si se deja para el final, el techo se apoya en ellas y sale con manchas.
 */
const CLEAN = [0.25, 0.5, 0.75, 0.9, 0.97];
/** Desde qué parte del entrenamiento se aplasta más: apretar todo al final quita parecido con las fotos. */
const LATE = 0.7;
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
struct Lens { center: vec2f, focal: f32, grid: f32, f: f32, cx: f32, cy: f32, k1: f32, k2: f32, p1: f32, p2: f32, w: f32, h: f32, slide: vec4f, plane: vec4f }
@group(0) @binding(0) var<uniform> lens: Lens;
@group(0) @binding(1) var photo: texture_2d<f32>;
@group(0) @binding(2) var smooth_: sampler;
${SLID}
@vertex fn whole(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(f32(i32(i & 1u) * 4 - 1), f32(i32(i >> 1u) * 4 - 1), 0.0, 1.0);
}

// Con un área escogida se pintan solo los píxeles que miran a través de sus columnas: los demás quedan en 0. Todas las caras van a la misma
// profundidad para que cada píxel se saque una sola vez.
struct Eye { x: vec4f, y: vec4f, z: vec4f }
@group(0) @binding(3) var<uniform> eye: Eye;
@vertex fn columns(@location(0) at: vec3f) -> @builtin(position) vec4f {
  let p = vec4f(at, 1.0);
  let z = dot(eye.z, p);
  return vec4f(dot(eye.x, p), dot(eye.y, p), z * 0.5, z);
}

// Cada píxel promedia los de la foto que le tocan. Lo que la cámara no alcanzó a ver sale con 0 y no cuenta.
@fragment fn flatten(@builtin(position) p: vec4f) -> @location(0) vec4f {
  var sum = vec3f(0.0);
  let n = i32(lens.grid);
  for (var i = 0; i < n * n; i++) {
    let ray = (floor(p.xy) + (vec2f(f32(i % n), f32(i / n)) + 0.5) / lens.grid - lens.center) / lens.focal;
    let q = slid(ray, lens.slide, lens.plane, lens.cy / lens.f, lens.h / lens.f);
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

/** Lo que multiplica a un punto para ponerlo en la pantalla de la cámara: tres filas de cuatro. */
function eyeOf({ R, t, f, cx, cy, w, h }) {
  const [x, y, z] = [0, 1, 2].map((r) => [R[r * 3], R[r * 3 + 1], R[r * 3 + 2], t[r]]);
  return new Float32Array([...x.map((v, k) => (2 * f * v) / w + ((2 * cx) / w - 1) * z[k]), ...y.map((v, k) => (-2 * f * v) / h - ((2 * cy) / h - 1) * z[k]), ...z]);
}

/**
 * Las fotos que el entrenador tiene a mano, en la memoria de la tarjeta. Da una función que pone ahí lo que ven unas cámaras de una foto,
 * enderezado: put(foto abierta, su lente, lo que se movió el dron al tomarla, [cámara, píxel donde empieza] ...). Con `faces`, las caras de
 * `columnsOf`, solo entra lo que se ve a través de ellas.
 */
function shelf(gpu, trainer, faces) {
  const { device } = gpu;
  const [T, B] = [GPUTextureUsage, GPUBufferUsage];
  const module = device.createShaderModule({ code: FLATTEN });
  const fragment = { module, entryPoint: "flatten", targets: [{ format: "rgba8unorm" }] };
  const DEPTH = "depth24plus";
  const pipeline = device.createRenderPipeline(faces ? {
    layout: "auto",
    vertex: { module, entryPoint: "columns", buffers: [{ arrayStride: 12, attributes: [{ shaderLocation: 0, offset: 0, format: "float32x3" }] }] },
    fragment,
    depthStencil: { format: DEPTH, depthWriteEnabled: true, depthCompare: "less" },
  } : { layout: "auto", vertex: { module, entryPoint: "whole" }, fragment });
  const sampler = device.createSampler({ magFilter: "linear", minFilter: "linear" });
  const corners = faces && device.createBuffer({ size: faces.byteLength, usage: B.VERTEX | B.COPY_DST });
  if (faces) device.queue.writeBuffer(corners, 0, faces);
  const uniformOf = (values) => {
    const buffer = device.createBuffer({ size: values.byteLength, usage: B.UNIFORM | B.COPY_DST });
    device.queue.writeBuffer(buffer, 0, values);
    return buffer;
  };
  return (bitmap, { lens, size }, slide, places) => {
    const photo = device.createTexture({ size: [bitmap.width, bitmap.height], format: "rgba8unorm", usage: T.TEXTURE_BINDING | T.COPY_DST | T.RENDER_ATTACHMENT });
    device.queue.copyExternalImageToTexture({ source: bitmap }, { texture: photo }, [bitmap.width, bitmap.height]);
    const encoder = device.createCommandEncoder();
    const used = [photo];
    for (const [id, offset] of places) {
      const meta = trainer.camMeta[id];
      const { w, h, f, cx, cy } = meta;
      const grid = Math.max(1, Math.round(((lens[0] / f) * bitmap.width) / size[0] / 1.5));
      const flat = device.createTexture({ size: [w, h], format: "rgba8unorm", usage: T.RENDER_ATTACHMENT | T.COPY_SRC });
      const uniforms = [uniformOf(new Float32Array([cx, cy, f, grid, ...lens.slice(0, 7), ...size, 0, 0, 0, ...slide]))];
      const colorAttachments = [{ view: flat.createView(), loadOp: "clear", storeOp: "store" }];
      let depthStencilAttachment;
      if (faces) {
        uniforms.push(uniformOf(eyeOf(meta)));
        const depth = device.createTexture({ size: [w, h], format: DEPTH, usage: T.RENDER_ATTACHMENT });
        depthStencilAttachment = { view: depth.createView(), depthClearValue: 1, depthLoadOp: "clear", depthStoreOp: "discard" };
        used.push(depth);
      }
      const resources = [{ buffer: uniforms[0] }, photo.createView(), sampler, ...uniforms.slice(1).map((buffer) => ({ buffer }))];
      const pass = encoder.beginRenderPass({ colorAttachments, depthStencilAttachment });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: resources.map((resource, binding) => ({ binding, resource })) }));
      if (faces) pass.setVertexBuffer(0, corners);
      pass.draw(faces ? faces.length / 3 : 3);
      pass.end();
      encoder.copyTextureToBuffer({ texture: flat }, { buffer: trainer.bufTarget, offset: offset * 4, bytesPerRow: w * 4 }, [w, h]);
      used.push(flat, ...uniforms);
      meta.offset = offset;
      trainer.camUniforms[id] = trainer._camUniform(meta, 1, offset, id);
    }
    device.queue.submit([encoder.finish()]);
    for (const x of used) x.destroy();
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

/** Va abriendo las fotos, varias a la vez, y le da cada una a `use` en orden. Se detiene si `use` da false. */
async function openEach(files, use) {
  const open = (file) => createImageBitmap(file, { colorSpaceConversion: "none", imageOrientation: "none" });
  const waiting = files.slice(0, AHEAD).map(open);
  for (let k = 0; k < files.length; k += 1) {
    const bitmap = await waiting[k];
    waiting[k] = null;
    if (k + AHEAD < files.length) waiting.push(open(files[k + AHEAD]));
    const more = await use(bitmap, k);
    bitmap.close();
    if (more === false) {
      for (const rest of waiting) rest?.then((b) => b.close(), () => {});
      return;
    }
  }
}

/** `area`: el contorno [[x, y], ...] de lo único que se quiere, en los metros de la alineación. Sin él se hace todo. */
async function make({ job, turns, splats, area = null }) {
  const mine = (turn += 1);
  training = true;
  await openCard();
  const { device } = gpu;
  const { poses, cameras, cloud } = job;
  // Las mitades ocupan una cuarta parte más.
  const most = Math.min(PIXELS, device.limits.maxStorageBufferBindingSize / 5.2);
  const spots = area && boundsOf(area, cloud.points);
  const columns = area && columnsOf(area, cloud.points);
  const views = area ? cropped(poses, cameras, columns.tips, most) : pinholes(poses, cameras, most);
  // Las fotos que no ven el área no entran.
  const used = views.map((_, i) => i).filter((i) => views[i]);
  if (used.length < LEAST) throw new Error("Casi ninguna foto ve el área escogida. Hazla más grande o escoge otra.");
  const cams = used.map((i) => views[i]);
  const count = cams.length;
  // Con un área se empieza solo de lo que hay en ella: las gotas son para eso y no para la calle ni las casas de al lado.
  const inside = area ? within(area) : () => true;
  const points = Array.from({ length: cloud.start.length - 1 }, (_, i) => ({ X: Array.from(cloud.points.slice(i * 3, i * 3 + 3)), rgb: Array.from(cloud.color.slice(i * 3, i * 3 + 3), (v) => v / 255) })).filter(({ X }) => inside(X[0], X[1]));
  const seeds = points.length;
  const copies = Math.min(24, Math.max(2, Math.round(Math.min(250000, Math.max(60000, seeds * 8)) / seeds) - 1));
  const room = area ? enoughFor(area, splats) : splats;
  const model = initGaussians(points, copies, room);
  trainer = await GSTrainer.create({ gpu, maxIters: turns, maxSplats: room, capMult: Infinity, ...LEARN, ...(area && { maxScale: BIGGEST / model.radius, randomBg: true }) });
  // Las cámaras: primero las fotos y después las mismas a la mitad.
  const all = [...cams, ...halved(cams)].map((cam, imgIdx) => ({ ...cam, imgIdx }));
  const places = count + Math.ceil(count / 4);
  const budget = 4 * (places + 0.5) * Math.max(...cams.map(({ w, h }) => w * h));
  trainer.setup(model, all, all.map(({ w, h }) => ({ tw: w, th: h, file: true, budget })), ...VIEW, model.radius);
  trainer.whole = count;
  trainer.excluded = new Set();
  trainer.holdout = -1;
  say("frame", area ? around(spots) : frameOf(model.data, model.n, -Infinity));

  const put = shelf(gpu, trainer, columns?.faces);
  const { slotPx } = trainer;
  const slides = slidesOf(poses, cameras, cloud);
  await openEach(used.map((i) => job.files[i]), async (bitmap, k) => {
    // En un sitio cabe una foto entera o cuatro a la mitad.
    put(bitmap, cameras[used[k]], slides[used[k]], [[k, k * slotPx], [count + k, (count + (k >> 2)) * slotPx + (k & 3) * (slotPx >> 2)]]);
    // Sin esperar por la tarjeta, las fotos abiertas llenan su memoria.
    if (k % 4 === 3) await device.queue.onSubmittedWorkDone();
    say("progress", { text: "Enderezando las fotos", part: 0.05 * ((k + 1) / count) });
    return mine === turn;
  });
  if (mine !== turn) return;
  // De aquí escoge el entrenador la foto de cada vuelta.
  trainer.slots = cams.map((_, i) => count + i);
  const growing = growth(mine);
  const cleaning = area ? [...CLEAN] : [];
  const flats = area && flatsOf(cloud.points, columns.low);
  const meanwhile = async () => {
    if (trainer.slots[0] === count && trainer.iter >= HALVES * turns) trainer.slots = cams.map((_, i) => i);
    if (trainer.iter >= cleaning[0] * turns) {
      cleaning.shift();
      await growing.settled();
      if (mine === turn) {
        await amend((data, n) => {
          flatten(data, n, area, flats, trainer.iter >= LATE * turns);
          hideFog(data, n, area, columns);
        });
      }
    }
    if (mine === turn) growing.next();
  };
  const clear = (data, n) => {
    flatten(data, n, area, flats, true);
    return hideOutside(data, n, area, columns);
  };
  const finish = area ? () => amend(clear) : () => trainer.n;
  await train(mine, turns, { meanwhile, settled: growing.settled, finish });
}

/**
 * Añadir gotas y mudar las que no se ven, mientras entrena: la tarjeta no espera por la cuenta, que se saca en la CPU. `next()` empieza otra
 * ronda si le toca, y `settled()` espera por la última.
 */
function growth(mine) {
  let last = 0;
  let round = null;
  const next = () => {
    if (round || trainer.iter < last + REFINE) return;
    last = trainer.iter;
    round = trainer.refine().catch((error) => mine === turn && fail(error)).finally(() => { round = null; });
  };
  return { next, settled: () => round };
}

async function train(mine, turns, { meanwhile, settled, finish }) {
  const { device } = gpu;
  const fences = [];
  let batch = 15;
  let drawn = 0;
  const started = performance.now();
  while (mine === turn && trainer.iter < turns) {
    const t0 = performance.now();
    await meanwhile();
    if (mine !== turn) return;
    for (let k = 0; k < batch; k += 1) trainer.stepOnce();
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
    say("progress", { text: "Aprendiendo de las fotos", part: 0.05 + 0.95 * (trainer.iter / turns) });
  }
  if (mine !== turn) return;
  await Promise.all(fences);
  await settled();
  if (mine !== turn) return;
  // Lo de alrededor hacía falta para aprender: es lo que se ve detrás en las fotos.
  const kept = await finish();
  if (mine !== turn) return;
  training = false;
  dirty = true;
  draw();
  const mse = await trainer.readLoss();
  say("made", { splats: kept, seconds: (performance.now() - started) / 1000, match: mse > 0 ? -10 * Math.log10(mse) : null });
}

/** Trae las gotas de la tarjeta, las cambia con `change` y las devuelve. Da lo que diga `change`. */
async function amend(change) {
  // Mientras se leen se puede empezar otro splat.
  const own = trainer;
  const { data, n } = await own.readGaussians();
  const said = change(data, n);
  if (own === trainer) gpu.device.queue.writeBuffer(own.bufParams, 0, data, 0, n * STRIDE);
  return said;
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
  trainer.whole = 0;
  if (sh) gpu.device.queue.writeBuffer(trainer.bufSH, 0, sh);
  say("frame", frame);
  say("opened", { splats: n });
}

/** El .ply de siempre, el que abre cualquier visor. */
async function save() {
  const { data, n, sh, shK, dc } = await trainer.readGaussians();
  // Las fotos a la mitad miran desde el mismo sitio que las enteras.
  const whole = trainer.camMeta.slice(0, trainer.whole);
  const eyes = Float32Array.from(whole.flatMap(({ R, t }) => [0, 1, 2].map((k) => -(R[k] * t[0] + R[3 + k] * t[1] + R[6 + k] * t[2]))));
  // Con el área escogida cada pedazo tiene su aumento: vale el del medio.
  const focal = whole.map(({ f }) => f).sort((a, b) => a - b)[whole.length >> 1];
  const baked = whole.length ? bakeOpacityCompensation(data, n, focal, eyes, trainer.dilate) : data;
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
