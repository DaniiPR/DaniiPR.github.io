// Hace el modelo 3D de las fotos ya alineadas, en otro hilo para que la página no se trabe: distancias en la tarjeta gráfica,
// una sola malla cerrada y las fotos originales pegadas encima. Entrega un GLB en metros, con la altura hacia arriba.
import { openGpu } from "./bvh-gpu.js?v=20261227f";
import { createStereo } from "./dense-gpu.js?v=20270101a";
import { areaOf, halfOf, helpful, measuredArea, partnersOf, rangesOf, sizeFor, slidesOf, within } from "./dense.js?v=20261231e";
import { rowsOf } from "./cell-kernels.js?v=20261229g";
import { bricksOf, closeBlocks, crossed, eavesOf, evenRoofs, fillTop, floorsOf, inCrown, leavesOf, piecesOf, press, rimOf, roofsOf, shaded, siteOf, topOf } from "./dense-mesh.js?v=20261229i";
import { BEST, createPainter } from "./paint-gpu.js?v=20270101a";
import { createOpeners, eachPhoto, openingOrder } from "./dense-photos.js?v=20261229g";
import { choose, exposed, finer, gainsOf, hiddenColors, joined, layout, neighbours, smoothNormals, vertexNormals, withoutGhosts } from "./dense-paint.js?v=20270101a";
import { heightGrid } from "./roof-outline.js?v=20261231f";
import { roofCells, surfaceAt, trueHeights } from "./dense-roof.js?v=20261231d";
import { facing, PASSES, smoothMesh, withoutCrumbs } from "./dense-smooth.js?v=20270101a";
import { guidedOn, movedOn } from "./smooth-gpu.js?v=20261229g";
import { addThin, THIN } from "./dense-thin.js?v=20270101a";
import { CUT, flattenUnder, tubesOf } from "./dense-pipes.js?v=20261229g";
import { createLook, pipeWorker, searchPipes } from "./pipes-gpu.js?v=20261229h";
import { offModel, pathOf, placesOn, thickness, within as wireWithin } from "./dense-wires.js?v=20261229h";
import { crownsOf, throughLeaves } from "./leaves-gpu.js?v=20270101a";
import { wireSearch, wireWorkers } from "./wires-gpu.js?v=20261229h";
import { TUBES, WIRES, writeGlb } from "./glb.js?v=20261229h";
import { MeshoptSimplifier } from "./vendor/meshopt-simplifier.js?v=1.3";

/** Avisa por qué paso va (los de model-steps.js) y qué parte del trabajo lleva hecha. */
const say = (step, part) => self.postMessage({ type: "progress", step, part });

/** Los tamaños de foto con que se puede trabajar, del más fino al que cabe en cualquier tarjeta. */
const WIDTHS = [2016, 1344, 1008];
/** Lo que puede tardar la tarjeta en medir todas las fotos (s) antes de pasar a un tamaño más chico, y lo más que se le espera. */
const PATIENCE = 240;
const TOO_SLOW = 1800;
/** En el techo, ningún lado de triángulo más largo que esto (m), ni más triángulos que estos: donde hay muchos techos, son más largos. */
const ROOF_SIDE = 0.2;
const ROOF_MOST = 100000;
/** El color de los cables: gris oscuro. */
const WIRE = 0x383838;
/** Lo visto que hace falta para poner una superficie: una foto a 10 m vale 1; a 30 m, 0.11. */
const SURE = 0.5;
/** Lo más cerca de una foto que se mide (m). */
const NEAREST = 0.8;

/** Los hilos de dense-surface.js. */
const crew = () => Array.from({ length: Math.max(1, (navigator.hardwareConcurrency || 4) - 1) }, () => new Worker(new URL("./dense-surface.js?v=20261229i", import.meta.url), { type: "module" }));

/**
 * Saca la superficie de todos los bloques, repartidos entre varios hilos, y la junta en una sola malla. `from(b)`: {leaves, open} de `evened`;
 * `gone`: lo de `throughLeaves`.
 */
async function surface(field, blocks, voxel, from, pool, gone) {
  const parts = new Array(blocks.length);
  const some = crossed(field, blocks);
  const [nx, ny] = field.size;
  // Si a este bloque o a alguno de los de al lado hay que quitarle algo.
  const beside = (b) => {
    const [i, j, k] = field.list[b];
    for (let n = 0; n < 27; n += 1) {
      const [x, y, z] = [i + (n % 3) - 1, j + (Math.floor(n / 3) % 3) - 1, k + Math.floor(n / 9) - 1];
      if (x >= 0 && y >= 0 && z >= 0 && x < nx && y < ny && gone[field.at[x + nx * (y + ny * z)]]) return true;
    }
    return false;
  };
  let next = 0;
  let done = 0;
  await Promise.all(pool.map((worker) => new Promise((ok, fail) => {
    const feed = () => {
      while (next < blocks.length) {
        const b = next;
        next += 1;
        done += 1;
        if (!some[b]) continue;
        // Aquí se junta lo menos posible, porque los demás hilos esperan por este: cada uno arma su bloque.
        const [block, rim] = [blocks[b].slice(), rimOf(field, blocks, b)];
        const holes = beside(b) ? { block: gone[b]?.slice() ?? new Int8Array(64 ** 3), rim: rimOf(field, gone, b, 0) } : null;
        worker.postMessage({ b, block, rim, gone: holes, ...from(b), place: field.list[b], size: field.size, voxel, error: voxel * 0.25 }, [block.buffer, rim.buffer, ...(holes ? [holes.block.buffer, holes.rim.buffer] : [])]);
        return;
      }
      ok();
    };
    worker.onmessage = ({ data }) => {
      if (data.index.length) parts[data.b] = data;
      if (done % 40 === 0) say("surface", 0.61 + (0.09 * done) / blocks.length);
      feed();
    };
    worker.onerror = (event) => fail(new Error(event.message || "Falló un hilo"));
    feed();
  })));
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

/** Los m² de cada triángulo. */
function areas({ position, index }) {
  return Float32Array.from({ length: index.length / 3 }, (_, t) => {
    const [a, b, c] = [index[t * 3] * 3, index[t * 3 + 1] * 3, index[t * 3 + 2] * 3];
    const [u, v] = [b, c].map((o) => [0, 1, 2].map((k) => position[o + k] - position[a + k]));
    return Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2;
  });
}

/** Deja solo los vértices que se usan. */
function compact(position, index) {
  const to = new Int32Array(position.length / 3).fill(-1);
  const out = new Float32Array(position.length);
  const next = new Uint32Array(index.length);
  let n = 0;
  for (let i = 0; i < next.length; i += 1) {
    const v = index[i];
    if (to[v] < 0) {
      to[v] = n;
      out[n * 3] = position[v * 3];
      out[n * 3 + 1] = position[v * 3 + 1];
      out[n * 3 + 2] = position[v * 3 + 2];
      n += 1;
    }
    next[i] = to[v];
  }
  return { position: out.slice(0, n * 3), index: next };
}

/** Deja pasar lo que llegó de otros hilos mientras se hacía una cuenta larga. */
const breathe = () => new Promise((ok) => {
  const { port1, port2 } = new MessageChannel();
  port1.onmessage = () => ok(port1.close());
  port2.postMessage(0);
});

/**
 * Aligera la malla hasta `most` triángulos. Uno solo para toda tarda mucho: primero cada hilo de `pool` aligera un pedazo, casi todo lo que
 * hace falta, sin tocar su orilla, y al final se aligera entera, que ya es poco. Con `about`, sin eso último: quedan más o menos `most`.
 */
async function lighter(mesh, most, pool, about = false) {
  if (mesh.index.length <= most * 3) return mesh;
  const pieces = piecesOf(mesh, 5).sort((a, b) => b.index.length - a.index.length);
  const share = (list, ask, move = () => []) => {
    let next = 0;
    const out = new Array(list.length);
    return Promise.all(pool.map((worker) => new Promise((ok, fail) => {
      let mine = -1;
      const feed = () => {
        mine = next;
        next += 1;
        if (mine >= list.length) return ok();
        const { position, index } = list[mine];
        worker.postMessage({ position, index, ...ask(list[mine]) }, move(list[mine]));
      };
      worker.onmessage = ({ data }) => {
        out[mine] = data;
        feed();
      };
      worker.onerror = (event) => fail(new Error(event.message || "Falló un hilo"));
      feed();
    }))).then(() => out);
  };
  // Cuánto hay que moverla para que queden esas: lo dicen unos pedazos de muestra.
  const some = pieces.filter((_, i) => i % Math.ceil(pieces.length / pool.length) === 0);
  const tried = await share(some, ({ index }) => ({ target: Math.floor((index.length * most) / mesh.index.length) * 3, error: 1 }));
  const error = (about ? 1 : 0.7) * tried.map((p) => p.moved).sort((a, b) => a - b)[tried.length >> 1];
  const done = await share(pieces, () => ({ target: 0, error }), ({ position, index }) => [position.buffer, index.buffer]);
  const index = new Uint32Array(done.reduce((a, p) => a + p.index.length, 0));
  let n = 0;
  done.forEach((p, i) => {
    for (const v of p.index) index[n++] = pieces[i].from[v];
  });
  const less = compact(mesh.position, index);
  if (about) return less;
  await MeshoptSimplifier.ready;
  return compact(less.position, MeshoptSimplifier.simplify(less.index, less.position, 3, Math.min(index.length, most * 3), 1, ["ErrorAbsolute", "Prune"])[0]);
}

/**
 * La malla con lo llano a la altura de `heights` y el techo (`roof`, una marca por celda) en triángulos parejos y chicos. Primero se deja
 * en pocos, para quitar los finitos que quedan donde se juntan dos bloques, y después se parten: la altura de cada punta sale de `heights`.
 */
function trueRoof(mesh, grid, heights, roof) {
  const { w, h, cell } = grid;
  const area = roof.reduce((a, b) => a + b, 0) * cell * cell;
  const at = surfaceAt(grid, heights);
  const on = ([x, y, z]) => roof[Math.min(h - 1, Math.max(0, Math.floor(y / cell))) * w + Math.min(w - 1, Math.max(0, Math.floor(x / cell)))] && !Number.isNaN(at(x, y, z));
  const mine = Uint8Array.from({ length: mesh.position.length / 3 }, (_, v) => (on(mesh.position.subarray(v * 3, v * 3 + 3)) ? 1 : 0));
  // Lo demás se va juntando al principio, y los del techo, al final.
  const index = new Uint32Array(mesh.index.length);
  let [n, from] = [0, index.length];
  for (let e = 0; e < index.length; e += 3) {
    const whole = mine[mesh.index[e]] && mine[mesh.index[e + 1]] && mine[mesh.index[e + 2]];
    if (whole) from -= 3;
    const o = whole ? from : n;
    for (let k = 0; k < 3; k += 1) index[o + k] = mesh.index[e + k];
    if (!whole) n += 3;
  }
  if (n === index.length) return mesh;
  const [few] = MeshoptSimplifier.simplify(index.slice(n), mesh.position, 3, 0, 0.01, ["LockBorder", "ErrorAbsolute", "RegularizeLight"]);
  index.set(few, n);
  const out = finer(compact(mesh.position, index.slice(0, n + few.length)), (p, q) => on(p.map((v, k) => (v + q[k]) / 2)), { over: Math.max(ROOF_SIDE, Math.sqrt((8 * area) / ROOF_MOST)) });
  for (let v = 0; v < out.position.length; v += 3) {
    const z = at(out.position[v], out.position[v + 1], out.position[v + 2]);
    if (!Number.isNaN(z)) out.position[v + 2] = z;
  }
  return out;
}

/** Agrega `more` ({position, index}) al final de la malla. */
function together(mesh, more) {
  const position = new Float32Array(mesh.position.length + more.position.length);
  position.set(mesh.position);
  position.set(more.position, mesh.position.length);
  const index = new Uint32Array(mesh.index.length + more.index.length);
  index.set(mesh.index);
  index.set(more.index.map((v) => v + mesh.position.length / 3), mesh.index.length);
  return { position, index };
}

/**
 * Para que la tarjeta no se quede esperando el próximo encargo: `send(job)` lo manda y solo espera si ya hay `most` sin terminar.
 * `send()` espera a que terminen todos.
 */
function inFlight(most) {
  const sent = [];
  return async (job) => {
    if (job) sent.push(job());
    while (sent.length > (job ? most - 1 : 0)) await sent.shift();
  };
}

/** Cuánto tarda esta tarjeta en medir una foto de `WIDTHS.at(-1)` de ancho (s). */
async function speed(gpu, open, files, poses, cameras, ranges, ids) {
  const [width, height] = [WIDTHS.at(-1), (WIDTHS.at(-1) * 3) / 4];
  const trial = await createStereo(gpu, { width, height, focal: (cameras[0].lens[0] * width) / cameras[0].size[0], lo: NEAREST, hi: ranges[ids[0]][1] * 1.05 });
  await eachPhoto(ids.map((i) => files[i]), cameras[0].size, open, (photo, k) => trial.setPhoto(ids[k], photo, cameras[ids[k]]));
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
 * `files`, `poses` ({R, C}) y `cameras` ({lens, size: [ancho, alto] en que vale el lente, loose: true si es de un video, speed: a cuánto iba el dron}) van en el
 * mismo orden, primero las del vuelo; `cloud`: {points, start, photo} de la alineación. `faces`: triángulos del resultado. `area`: el
 * polígono [[x, y], ...] en metros de lo único que se quiere; si no se da, todo lo que cubre el vuelo. `open`: el de createOpeners.
 */
async function build(gpu, { files, open, poses, cameras: given, cloud, area, faces = 600000 }, widest, using, check) {
  const started = performance.now();
  const times = {};
  const lap = (name) => {
    times[name] = Math.round(performance.now() - started);
  };
  say("measure", 0);
  // Si la tarjeta no pudo con las fotos grandes, escoger unas pocas no gana nada.
  const chosen = new Set(widest < WIDTHS[0] ? poses.keys() : helpful(poses, given, cloud, area ? within(area) : () => true));
  const partners = partnersOf(poses, cloud, 8, (i) => chosen.has(i));
  const ranges = rangesOf(poses, cloud);
  const slides = slidesOf(poses, given, cloud);
  const cameras = given.map((c, i) => ({ ...c, slide: slides[i] }));
  const use = poses.map((_, i) => i).filter((i) => chosen.has(i) && ranges[i] && partners[i].length > 1);
  if (use.length < 3) throw new Error("Hacen falta por lo menos 3 fotos que vean lo mismo.");
  const usable = new Set(use);
  const group = (i) => [i, ...partners[i].filter((j) => usable.has(j))];
  const one = await speed(gpu, open, files, poses, cameras, ranges, group(use[0]));
  check();
  const main = cameras[0];
  const last = WIDTHS.at(-1);
  if (one * use.length > TOO_SLOW) throw new Error("La tarjeta gráfica de este equipo es muy lenta para tantas fotos. Prueba con menos, o en otra computadora.");
  const fits = WIDTHS.find((w) => w <= widest && one * (w / last) ** 2 * use.length < PATIENCE) ?? last;
  const { width, height, focal, voxel } = sizeFor(use.length, main.size[0], main.lens[0], use.filter((i) => !cameras[i].loose).map((i) => ranges[i][2]), fits);
  using(width);
  const far = Math.max(...use.map((i) => ranges[i][1])) * 1.05;
  const stereo = await createStereo(gpu, { width, height, focal, lo: NEAREST, hi: far });
  // Cada foto se mide en cuanto están abiertas ella y las que la acompañan: la tarjeta no espera a que se abran todas.
  const { line, turns } = openingOrder(use, group);
  let ready = 0;
  let wake = null;
  const opening = eachPhoto(line.map((i) => files[i]), main.size, open, (photo, k) => {
    check();
    stereo.setPhoto(line[k], photo, cameras[line[k]]);
    ready = k + 1;
    wake?.();
  });
  const measuring = async () => {
    const send = inFlight(2);
    for (const [k, [needed, i]] of turns.entries()) {
      while (ready < needed) await new Promise((ok) => (wake = ok));
      const ids = group(i);
      // El video ya viene alisado por la cámara: trae menos ruido que las fotos.
      await send(() => stereo.measure(ids, ids.map((j) => poses[j]), ranges[i][0], ranges[i][1], cameras[i].loose ? 0.15 : 0.6));
      if (k % 4 === 0) say("measure", 0.02 + (0.3 * k) / use.length);
      check();
    }
    await send();
  };
  await Promise.all([opening, measuring()]);
  const [counting, spinning] = [pipeWorker(), wireWorkers()];
  const send = inFlight(8);
  for (const i of use) {
    const ids = group(i);
    await send(() => stereo.confirm(ids, ids.map((j) => poses[j])));
  }
  await send();
  stereo.forget(stereo.depths);
  for (const i of use) await send(() => stereo.trim(i));
  await send();
  lap("trim");
  const wiring = await wireSearch(gpu, spinning, { width, height, focal, lo: NEAREST, hi: far }, poses);
  for (const i of use) await send(() => wiring.add(i, stereo.photos.get(i), stereo.checked.get(i)));
  await send();
  // Las cuentas siguen aparte mientras se hace lo demás.
  const strung = wiring.found().catch((error) => {
    console.warn("No se pudieron buscar los cables:", error);
    return null;
  }).finally(wiring.stop);
  check();
  lap("measure");
  const [measured, step] = [[], 8];
  // De a ocho: mientras unas llegan de la tarjeta, se sacan los puntos de otras.
  for (let k = 0; k < use.length; k += 8) {
    say("fuse", 0.32 + (0.05 * k) / use.length);
    measured.push(...(await Promise.all(use.slice(k, k + 8).map((i) => stereo.points(i, poses[i], step)))));
  }
  // Los puntos que pide cada cuadro de medio metro son los que hacen falta para que haya superficie (`SURE`), con margen.
  const inside = measuredArea(measured, area ? within(area) : areaOf(cloud, cameras.map((c) => !c.loose)), (0.7 * SURE * 0.25 * focal ** 2) / (100 * step ** 2));
  const field = bricksOf((add) => {
    for (const p of measured) for (let k = 0; k < p.length; k += 3) if (inside(p[k], p[k + 1])) add(p[k], p[k + 1], p[k + 2]);
  }, voxel, 960 / step ** 2);
  if (!field) throw new Error("No se pudo medir la altura con estas fotos.");
  if (field.list.length > 9000) throw new Error("El terreno es muy grande para hacerlo de una vez. Escoge las fotos de una parte.");
  measured.length = 0;
  const [blocks, rows, thin] = [[], [], []];
  await stereo.fuse(field.list.map((b) => b.map((v, c) => field.origin[c] + v * 64 * voxel)), use.map((id) => ({ id, pose: poses[id] })), voxel, 2 * voxel, SURE, THIN, (i, block, cells) => {
    blocks[i] = block;
    rows[i] = rowsOf(block);
    thin[i] = cells;
    if (i % 64 === 0) say("fuse", 0.37 + (0.05 * i) / field.list.length);
  });
  stereo.forget(stereo.trimmed);
  check();
  lap("fuse");
  say("fill", 0.42);
  const top = topOf(field, blocks, rows);
  const site = siteOf(top, voxel);
  if (area) for (let c = 0; c < site.length; c += 1) if (site[c] && !inside(field.origin[0] + (c % top.w) * voxel, field.origin[1] + Math.floor(c / top.w) * voxel)) site[c] = 0;
  const roofs = roofsOf(top, voxel);
  // Los tubos también. Las capturas no sirven para eso: son borrosas.
  const sharp = use.filter((i) => !cameras[i].loose);
  const search = searchPipes(gpu, counting, { width, height, focal }, sharp.map((i) => ({ pose: poses[i], gray: stereo.photos.get(i) })), field.origin, { roofs, top: top.top, site, w: top.w, h: top.h, voxel }).catch((error) => {
    console.warn("No se pudieron buscar los tubos del techo:", error);
    return null;
  });
  await breathe();
  const floors = floorsOf(top, voxel, roofs);
  await breathe();
  const filled = fillTop(top, voxel, floors, roofs, top.stand);
  await breathe();
  const shade = shaded(filled, top.w, top.h, voxel, 0.8, 1.5);
  const pressed = evenRoofs({ roofs, floors, fill: filled.fill, shade }, top.w, top.h, voxel);
  await breathe();
  closeBlocks(field, blocks, filled, site, top.w, floors, roofs, rows);
  rows.length = 0;
  await breathe();
  press(field, blocks, pressed.filter((c) => site[c]), roofs, top.w);
  await breathe();
  lap("fill");
  const { pieces, joined: posts, has } = addThin(field, blocks, thin, voxel, shaded(filled, top.w, top.h, voxel), shade, top.top);
  thin.length = 0;
  await breathe();
  lap("thin");
  // Solo lo que está justo encima o debajo de una copa: engordar la pared de al lado la movería.
  const crown = shaded(filled, top.w, top.h, voxel, 0.1, 1.5);
  const lookers = sharp.map((i) => ({ pose: poses[i], gray: stereo.photos.get(i), green: stereo.greens.get(i), ranges: stereo.checked.get(i) }));
  const gone = await throughLeaves(gpu, { width, height, focal, lo: NEAREST, hi: far }, lookers, crownsOf(field, blocks, crown, top, voxel), field, voxel);
  stereo.forget(stereo.greens);
  check();
  lap("leaves");
  const eaves = eavesOf(roofs, top.w, top.h, voxel);
  const over = (ground, b, m) => leavesOf(ground, top.w, top.h, voxel, field.list[b], m);
  say("surface", 0.61);
  const pool = crew();
  let mesh = await surface(field, blocks, voxel, (b) => ({ leaves: over(crown, b), open: over(eaves, b, 0) }), pool, gone);
  blocks.length = 0;
  lap("surface");
  say("pipes", 0.71);
  const found = await search;
  check();
  const pipes = found?.pipes ?? [];
  if (pipes.length) flattenUnder(mesh.position, pipes, found.bare);
  lap("pipes");
  // Al aligerarla, la malla queda en triángulos grandes que en un techo plano suben o bajan hasta medio centímetro: el relieve sale de aquí.
  const tops = heightGrid(mesh, { cell: voxel, box: [0, 0, top.w * voxel, top.h * voxel] });
  lap("tops");
  say("light", 0.72);
  mesh = await lighter(mesh, Math.floor(faces * 2.5), pool, true);
  lap("lighter");
  mesh = compact(mesh.position, withoutCrumbs(mesh.position, mesh.index, { keep: (x, y, z) => has(Math.round(x / voxel), Math.round(y / voxel), Math.round(z / voxel)) }));
  const beside = neighbours(mesh.index);
  // Una hoja es tan fina que moverla dos celdas la encoge.
  const limit = Float32Array.from({ length: mesh.position.length / 3 }, (_, v) => (inCrown(crown, top.w, top.h, voxel, ...[0, 1, 2].map((c) => mesh.position[v * 3 + c] / voxel)) ? voxel : 2 * voxel));
  const toward = await guidedOn(gpu, facing(mesh.position, mesh.index), beside, PASSES);
  mesh.position = await movedOn(gpu, mesh, toward, limit);
  smoothMesh(mesh.position, mesh.index, beside, { moves: 0, most: 2 * voxel, limit, normal: toward });
  lap("smooth");
  // El techo vuelve a la altura medida, que al alisar se corrió, y con triángulos chicos que la sigan de cerca.
  const heights = trueHeights(tops, heightGrid(mesh, { cell: voxel, box: [0, 0, top.w * voxel, top.h * voxel] }).z);
  const roof = roofCells(tops, heights);
  mesh = await lighter(mesh, faces, pool);
  for (const worker of pool) worker.terminate();
  await MeshoptSimplifier.ready;
  mesh = trueRoof(mesh, tops, heights, roof);
  lap("roof");
  // El techo y el suelo debajo de una copa, no la copa.
  const leafy = ([x, y, z]) => Math.abs(z / voxel - shade[Math.min(top.h - 1, Math.max(0, Math.floor(y / voxel))) * top.w + Math.min(top.w - 1, Math.max(0, Math.floor(x / voxel)))]) < 0.2 / voxel;
  mesh = finer(mesh, (p, q) => leafy(p) || leafy(q) || leafy(p.map((v, k) => (v + q[k]) / 2)), { over: 0.2 });
  // Los tubos van al final, cada uno con su forma, en vez del bulto que dejaban en el techo.
  const roofed = mesh.index.length / 3;
  const tubes = tubesOf(pipes, found?.sun);
  // Y los cables, que la malla no alcanza a tener: son más finos que una celda. Los que sí tiene, como la baranda de una verja, no van dos veces.
  const strings = offModel((await strung)?.map((wire) => wireWithin(wire, field.origin, [top.w * voxel, top.h * voxel])).filter(Boolean) ?? [], mesh);
  const cuts = strings.length ? await createLook(gpu, { width, height, focal }, sharp.map((i) => ({ pose: poses[i], gray: stereo.photos.get(i) })), field.origin).across(placesOn(strings)) : null;
  const wide = cuts ? thickness(strings.length, cuts, CUT.step) : [];
  const cables = strings.map((wire, k) => ({ points: pathOf(wire), diameter: wide[k], length: wire.to - wire.from }));
  if (pipes.length) mesh = together(mesh, tubes);
  const piped = mesh.index.length / 3;
  if (cables.length) mesh = together(mesh, tubesOf(cables.map((c) => ({ ...c, clearance: -c.diameter / 2, tones: [0, 0] })), null, 6));
  lap("wires");
  for (let i = 0; i < mesh.position.length; i += 1) mesh.position[i] += field.origin[i % 3];
  lap("simplify");
  say("choose", 0.8);
  const near = neighbours(mesh.index);
  const painter = await createPainter(gpu, { width, height, focal, lo: NEAREST, hi: far });
  const normal = smoothNormals(mesh.position, mesh.index, near);
  const views = use.map((i) => ({ pose: poses[i], gray: stereo.photos.get(i), tone: stereo.tones.get(i), ranges: stereo.checked.get(i), trust: cameras[i].loose ? 0.6 : 1, half: halfOf(cameras[i], { width, height, focal }) }));
  const rated = await painter.rate({ ...mesh, normal }, views);
  stereo.forget(stereo.photos);
  check();
  const gains = exposed(gainsOf(rated, BEST, use.length), rated, BEST, use.map((i) => !cameras[i].loose), areas(mesh));
  const fair = withoutGhosts(rated, BEST, gains);
  const label = joined(choose(fair, near, BEST), fair, near, BEST);
  // Un tubo mide dos o tres píxeles de ancho: con un pedazo de foto en cada lado sale a parches. Va de un color, con su lado en sombra.
  label.fill(-1, roofed);
  const project = (photo, v) => {
    const { R, C } = poses[use[photo]];
    const [x, y, z] = [mesh.position[v * 3] - C[0], mesh.position[v * 3 + 1] - C[1], mesh.position[v * 3 + 2] - C[2]];
    const w = R[6] * x + R[7] * y + R[8] * z;
    return [((R[0] * x + R[1] * y + R[2] * z) / w) * focal + width / 2, ((R[3] * x + R[4] * y + R[5] * z) / w) * focal + height / 2];
  };
  // La definición de las fotos, si cabe: a lo ancho, 8192; a lo alto, lo que deje la tarjeta, si no se quedó corta de memoria antes.
  const [side, high] = [8192, widest < WIDTHS[0] ? 8192 : Math.min(16384, gpu.device.limits.maxTextureDimension2D)];
  const toned = views.map((v, i) => ({ ...v, gain: gains[i] }));
  const seen = await painter.gather({ ...mesh, normal: vertexNormals(normal, mesh.index, mesh.position.length / 3) }, toned);
  stereo.forget(stereo.checked);
  check();
  const colors = hiddenColors(seen.colors, mesh.index, label);
  tubes.shade.forEach((light, i) => {
    const c = colors[roofed + i];
    colors[roofed + i] = [16, 8, 0].reduce((all, k) => all + (Math.round((((c >> k) & 255) * light) / 4) * 4) * 2 ** k, 0);
  });
  colors.fill(WIRE, piped);
  const plan = layout({ index: mesh.index, near, label, project, colors }, side, (main.size[0] * 2) / width, high);
  lap("layout");
  const corners = new Uint32Array(plan.vertex.length * 2);
  plan.vertex.forEach((v, i) => corners.set([v, plan.photo[i]], i * 2));
  const tints = await painter.match(seen, corners, plan.index);
  stereo.forget(stereo.tones);
  check();
  const atlas = painter.atlas(plan.size, plan.spots, tints);
  const painted = [...plan.lists.keys()].sort((a, b) => a - b);
  await eachPhoto(painted.map((p) => files[use[p]]), main.size, open, (photo, k) => {
    atlas.add(photo, cameras[use[painted[k]]], new Uint32Array(plan.lists.get(painted[k])));
    say("paste", 0.9 + (0.06 * k) / painted.length);
  });
  atlas.dab(plan.palette);
  await gpu.device.queue.onSubmittedWorkDone();
  check();
  say("save", 0.97);
  const jpeg = new Uint8Array(await (await atlas.save()).arrayBuffer());
  const position = new Float32Array(plan.vertex.length * 3);
  plan.vertex.forEach((v, i) => position.set(mesh.position.subarray(v * 3, v * 3 + 3), i * 3));
  const triangles = plan.index.length / 3;
  const placed = (points) => points.map((p) => p.map((v, k) => v + field.origin[k]));
  const model = {
    glb: { json: { images: [{ bufferView: 0, mimeType: "image/jpeg" }], bufferViews: [{ byteLength: jpeg.length }] }, bin: jpeg },
    parts: [{ textured: true, image: 0, firstTriangle: 0, triangles }],
    position, uv: plan.uv, index: plan.index, origin: [0, 0, 0],
    pipes: pipes.map(({ points, diameter, clearance, length }) => ({ points: placed(points), diameter, clearance, length })),
    wires: cables.map(({ points, ...cable }) => ({ points: placed(points), ...cable })),
  };
  const range = (from, to) => Uint32Array.from({ length: to - from }, (_, i) => from + i);
  const blob = writeGlb(model, [{ name: "Modelo", triangles: range(0, roofed) }, { name: TUBES, triangles: range(roofed, piped) }, { name: WIRES, triangles: range(piped, triangles) }]);
  lap("total");
  self.postMessage({ type: "done", blob, tops: { ...tops, z: tops.z.map((z) => z + field.origin[2]), x0: field.origin[0], y0: field.origin[1] }, info: { speed: one, triangles, photos: use.length, voxel, width, charts: plan.charts, scale: plan.scale, atlas: plan.size, bricks: field.list.length, thin: pieces, posts, times, gpu: gpu.name } });
}

self.addEventListener("message", ({ data }) => {
  const openers = createOpeners();
  make({ ...data, open: openers.open }).finally(openers.stop).catch((error) => {
    console.error(error);
    const memory = error instanceof RangeError || /allocation|out of memory/i.test(error?.message || "");
    self.postMessage({ type: "error", message: memory ? "No alcanza la memoria para tantas fotos. Escoge menos." : error?.message || String(error) });
  });
});
