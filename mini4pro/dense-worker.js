// Hace el modelo 3D de las fotos ya alineadas, en otro hilo para que la página no se trabe: distancias en la tarjeta gráfica,
// una sola malla cerrada y las fotos originales pegadas encima. Entrega un GLB en metros, con la altura hacia arriba.
import { openGpu } from "./bvh-gpu.js?v=20261225a";
import { createStereo } from "./dense-gpu.js?v=20261226c";
import { partnersOf, rangesOf, sizeFor } from "./dense.js?v=20261226c";
import { bricksOf, closeBlocks, fillTop, padded, siteOf, topOf } from "./dense-mesh.js?v=20261226c";
import { BEST, createPainter } from "./paint-gpu.js?v=20261226c";
import { choose, gainsOf, layout, neighbours, smoothNormals } from "./dense-paint.js?v=20261226c";
import { writeGlb } from "./glb.js?v=20261225a";
import { MeshoptSimplifier } from "./vendor/meshopt-simplifier.js?v=1.3";

const say = (text, part) => self.postMessage({ type: "progress", text, part });

/** Los tamaños de foto con que se puede trabajar, del más fino al que cabe en cualquier tarjeta. */
const WIDTHS = [2016, 1344, 1008];
/** Lo que puede tardar la tarjeta en medir todas las fotos (s) antes de pasar a un tamaño más chico, y lo más que se le espera. */
const PATIENCE = 240;
const TOO_SLOW = 1800;

/** Va abriendo fotos por adelantado, de a pocas para no llenar la memoria, y las entrega en orden. */
async function eachPhoto(files, dims, use) {
  const ahead = Math.max(2, Math.min(8, Math.round(4e8 / (dims[0] * dims[1] * 16))));
  const open = (i) => createImageBitmap(files[i], { colorSpaceConversion: "none", imageOrientation: "none" });
  const waiting = files.slice(0, ahead).map((_, i) => open(i));
  for (let i = 0; i < files.length; i += 1) {
    const bitmap = await waiting[i];
    if (i + ahead < files.length) waiting[i + ahead] = open(i + ahead);
    use(bitmap, i);
    bitmap.close();
  }
}

/** Saca la superficie de todos los bloques, repartidos entre varios hilos, y la junta en una sola malla. */
async function surface(field, blocks, voxel) {
  const threads = Math.max(1, Math.min(10, (navigator.hardwareConcurrency || 4) - 1));
  const pool = Array.from({ length: threads }, () => new Worker(new URL("./dense-surface.js?v=20261226c", import.meta.url), { type: "module" }));
  const parts = new Array(blocks.length);
  let next = 0;
  let done = 0;
  try {
    await Promise.all(pool.map((worker) => new Promise((ok, fail) => {
      const feed = () => {
        while (next < blocks.length) {
          const b = next;
          next += 1;
          const pad = padded(field, blocks, b);
          done += 1;
          if (!pad) continue;
          worker.postMessage({ b, pad, place: field.list[b], size: field.size, voxel, error: voxel * 0.25 }, [pad.buffer]);
          return;
        }
        ok();
      };
      worker.onmessage = ({ data }) => {
        if (data.index.length) parts[data.b] = data;
        if (done % 40 === 0) say("Sacando la superficie", 0.55 + (0.12 * done) / blocks.length);
        feed();
      };
      worker.onerror = (event) => fail(new Error(event.message || "Falló un hilo"));
      feed();
    })));
  } finally {
    for (const worker of pool) worker.terminate();
  }
  const [vertices, corners] = parts.reduce(([v, c], p) => [v + p.key.length, c + p.index.length], [0, 0]);
  const position = new Float32Array(vertices * 3);
  const index = new Uint32Array(corners);
  const border = new Map();
  let [v, c] = [0, 0];
  for (const p of parts) {
    if (!p) continue;
    const to = Uint32Array.from(p.key, (key, i) => {
      if (key >= 0 && border.has(key)) return border.get(key);
      position.set(p.position.subarray(i * 3, i * 3 + 3), v * 3);
      if (key >= 0) border.set(key, v);
      v += 1;
      return v - 1;
    });
    for (let k = 0; k < p.index.length; k += 1) index[c + k] = to[p.index[k]];
    c += p.index.length;
  }
  return { position: position.slice(0, v * 3), index };
}

/** Deja solo los vértices que se usan. */
function compact(position, index) {
  const to = new Int32Array(position.length / 3).fill(-1);
  const out = new Float32Array(position.length);
  let n = 0;
  const next = Uint32Array.from(index, (v) => {
    if (to[v] < 0) {
      to[v] = n;
      out.set(position.subarray(v * 3, v * 3 + 3), n * 3);
      n += 1;
    }
    return to[v];
  });
  return { position: out.slice(0, n * 3), index: next };
}

/** Cuánto tarda esta tarjeta en medir una foto de `WIDTHS.at(-1)` de ancho (s). */
async function speed(gpu, files, poses, dims, lens, ranges, ids) {
  const [width, height] = [WIDTHS.at(-1), (WIDTHS.at(-1) * 3) / 4];
  const trial = await createStereo(gpu, { width, height, focal: (lens[0] * width) / dims[0], lo: 0.8, hi: ranges[ids[0]][1] * 1.05 });
  await eachPhoto(ids.map((i) => files[i]), dims, (bitmap, k) => trial.setPhoto(ids[k], bitmap, lens, dims));
  await gpu.device.queue.onSubmittedWorkDone();
  const started = performance.now();
  await trial.measure(ids, ids.map((i) => poses[i]), ranges[ids[0]][0], ranges[ids[0]][1]);
  const time = (performance.now() - started) / 1000;
  trial.destroy();
  return time;
}

/** Hace el modelo; si la tarjeta no puede con el tamaño fino, prueba con el que sigue. */
async function make(job) {
  let widest = WIDTHS[0];
  for (;;) {
    const gpu = await openGpu();
    if (!gpu) throw new Error("Este navegador no deja usar la tarjeta gráfica (WebGPU). Prueba con Chrome o Edge al día, en una computadora.");
    let failure = null;
    let used = widest;
    gpu.device.lost.then(({ message, reason }) => {
      if (reason !== "destroyed") failure ||= message || "se reinició";
    });
    gpu.device.addEventListener("uncapturederror", ({ error }) => {
      failure ||= error.message;
    });
    try {
      return await build(gpu, job, widest, (width) => (used = width), () => {
        if (failure) throw new Error(failure);
      });
    } catch (error) {
      if (!failure) throw error;
      console.warn("La tarjeta gráfica no pudo:", failure);
      const next = WIDTHS.find((w) => w < used);
      if (!next) throw new Error("La tarjeta gráfica no pudo con este trabajo. Cierra otros programas que la usen, o prueba con menos fotos.");
      widest = next;
    } finally {
      gpu.device.destroy();
    }
  }
}

/**
 * `files`, `poses` ({R, C}) y `dims` ([ancho, alto] en que vale el lente) van en el mismo orden; `cloud`: {points, start, photo}
 * de la alineación. `faces`: triángulos del resultado.
 */
async function build(gpu, { files, poses, dims, lens, cloud, faces = 600000 }, widest, using, check) {
  const started = performance.now();
  const times = {};
  const lap = (name) => {
    times[name] = Math.round(performance.now() - started);
  };
  say("Preparando la tarjeta gráfica", 0);
  const partners = partnersOf(poses, cloud);
  const ranges = rangesOf(poses, cloud);
  const use = poses.map((_, i) => i).filter((i) => ranges[i] && partners[i].length > 1);
  if (use.length < 3) throw new Error("Hacen falta por lo menos 3 fotos que vean lo mismo.");
  const usable = new Set(use);
  const group = (i) => [i, ...partners[i].filter((j) => usable.has(j))];
  const one = await speed(gpu, files, poses, dims, lens, ranges, group(use[0]));
  check();
  const last = WIDTHS.at(-1);
  if (one * use.length > TOO_SLOW) throw new Error("La tarjeta gráfica de este equipo es muy lenta para tantas fotos. Prueba con menos, o en otra computadora.");
  const fits = WIDTHS.find((w) => w <= widest && one * (w / last) ** 2 * use.length < PATIENCE) ?? last;
  const { width, height, focal, voxel } = sizeFor(use.length, dims[0], lens[0], use.map((i) => ranges[i][2]), fits);
  using(width);
  const far = Math.max(...use.map((i) => ranges[i][1])) * 1.05;
  const stereo = await createStereo(gpu, { width, height, focal, lo: 0.8, hi: far });
  await eachPhoto(use.map((i) => files[i]), dims, (bitmap, k) => {
    stereo.setPhoto(use[k], bitmap, lens, dims);
    say("Abriendo las fotos", 0.01 + (0.14 * k) / use.length);
  });
  await gpu.device.queue.onSubmittedWorkDone();
  check();
  lap("photos");
  for (const [k, i] of use.entries()) {
    const ids = group(i);
    await stereo.measure(ids, ids.map((j) => poses[j]), ranges[i][0], ranges[i][1]);
    if (k % 4 === 0) say("Midiendo la altura de cada punto", 0.15 + (0.25 * k) / use.length);
    check();
  }
  for (const i of use) {
    const ids = group(i);
    await stereo.confirm(ids, ids.map((j) => poses[j]));
  }
  stereo.forget(stereo.depths);
  check();
  lap("measure");
  const measured = [];
  for (const [k, i] of use.entries()) {
    measured.push(await stereo.points(i, poses[i], 4));
    if (k % 8 === 0) say("Juntando las medidas", 0.4 + (0.05 * k) / use.length);
  }
  const field = bricksOf((add) => {
    for (const p of measured) for (let k = 0; k < p.length; k += 3) add(p[k], p[k + 1], p[k + 2]);
  }, voxel);
  if (!field) throw new Error("No se pudo medir la altura con estas fotos.");
  if (field.list.length > 9000) throw new Error("El terreno es muy grande para hacerlo de una vez. Escoge las fotos de una parte.");
  measured.length = 0;
  const blocks = [];
  await stereo.fuse(field.list.map((b) => b.map((v, c) => field.origin[c] + v * 64 * voxel)), use.map((id) => ({ id, pose: poses[id] })), voxel, 3 * voxel, 1.2, (i, block) => {
    blocks[i] = block;
    if (i % 64 === 0) say("Juntando las medidas", 0.45 + (0.05 * i) / field.list.length);
  });
  stereo.forget(stereo.checked);
  check();
  lap("fuse");
  say("Tapando lo que ninguna foto vio", 0.5);
  const top = topOf(field, blocks);
  const site = siteOf(top, voxel);
  closeBlocks(field, blocks, fillTop(top, voxel), site, top.w);
  lap("fill");
  let mesh = await surface(field, blocks, voxel);
  blocks.length = 0;
  lap("surface");
  say("Aligerando la malla", 0.67);
  await MeshoptSimplifier.ready;
  const less = MeshoptSimplifier.simplify(mesh.index, mesh.position, 3, faces * 3, 1, ["ErrorAbsolute", "Prune"])[0];
  mesh = compact(mesh.position, less);
  for (let i = 0; i < mesh.position.length; i += 1) mesh.position[i] += field.origin[i % 3];
  lap("simplify");
  say("Escogiendo la foto de cada parte", 0.72);
  const near = neighbours(mesh.index);
  const painter = await createPainter(gpu, { width, height, focal });
  const rated = await painter.rate({ ...mesh, normal: smoothNormals(mesh.position, mesh.index, near) }, use.map((i) => ({ pose: poses[i], gray: stereo.photos.get(i) })));
  stereo.forget(stereo.photos);
  check();
  const gains = gainsOf(rated, BEST, use.length);
  const label = choose(rated, near, BEST);
  const project = (photo, v) => {
    const { R, C } = poses[use[photo]];
    const [x, y, z] = [mesh.position[v * 3] - C[0], mesh.position[v * 3 + 1] - C[1], mesh.position[v * 3 + 2] - C[2]];
    const w = R[6] * x + R[7] * y + R[8] * z;
    return [((R[0] * x + R[1] * y + R[2] * z) / w) * focal + width / 2, ((R[3] * x + R[4] * y + R[5] * z) / w) * focal + height / 2];
  };
  const side = 8192;
  const plan = layout({ index: mesh.index, near, label, project }, side, (dims[0] * 2) / width);
  lap("layout");
  const atlas = painter.atlas(side);
  const painted = [...plan.rects.keys()].sort((a, b) => a - b);
  await eachPhoto(painted.map((p) => files[use[p]]), dims, (bitmap, k) => {
    atlas.add(bitmap, lens, dims, gains[painted[k]], new Float32Array(plan.rects.get(painted[k])));
    say("Pegando las fotos", 0.76 + (0.18 * k) / painted.length);
  });
  await gpu.device.queue.onSubmittedWorkDone();
  check();
  say("Guardando el modelo", 0.95);
  const jpeg = new Uint8Array(await (await atlas.save()).arrayBuffer());
  const position = new Float32Array(plan.vertex.length * 3);
  plan.vertex.forEach((v, i) => position.set(mesh.position.subarray(v * 3, v * 3 + 3), i * 3));
  const triangles = plan.index.length / 3;
  const model = {
    glb: { json: { images: [{ bufferView: 0, mimeType: "image/jpeg" }], bufferViews: [{ byteLength: jpeg.length }] }, bin: jpeg },
    parts: [{ textured: true, image: 0, firstTriangle: 0, triangles }],
    position, uv: plan.uv, index: plan.index, origin: [0, 0, 0],
  };
  const blob = writeGlb(model, [{ name: "Modelo", triangles: Uint32Array.from({ length: triangles }, (_, i) => i) }]);
  lap("total");
  self.postMessage({ type: "done", blob, info: { speed: one, triangles, photos: use.length, voxel, width, charts: plan.charts, scale: plan.scale, bricks: field.list.length, times, gpu: gpu.name } });
}

self.addEventListener("message", ({ data }) => {
  make(data).catch((error) => {
    console.error(error);
    const memory = error instanceof RangeError || /allocation|out of memory/i.test(error?.message || "");
    self.postMessage({ type: "error", message: memory ? "No alcanza la memoria para tantas fotos. Escoge menos." : error?.message || String(error) });
  });
});
