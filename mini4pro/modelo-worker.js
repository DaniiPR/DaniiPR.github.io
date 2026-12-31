// El trabajo pesado de la página «Sombra del techo», en otro hilo para que no se trabe: abrir el GLB, encontrar techos y objetos,
// seguir el sol con la tarjeta gráfica (o el procesador) y escribir el GLB por objetos.
import { dilate } from "./grid.js?v=20261229g";
import { imageBlob, readModel, rejoined, splitByPart, withoutTubes, writeGlb } from "./glb.js?v=20261229h";
import { buildBvh, traceCpu } from "./bvh.js?v=20261225a";
import { openGpu, traceGpu } from "./bvh-gpu.js?v=20261227f";
import { buildingOf, colorMap, describe, findObjects, findRoofs, heightMap, labelTriangles, LEAST, perimeter, reachOf, roofPoints, summarize, sunPath, wireShade } from "./shade.js?v=20261229h";
import { heightGrid, outlinesDxf, roofOutlines } from "./roof-outline.js?v=20261231f";
import { contoursOf, reliefOf, shores, waterOf } from "./roof-relief.js?v=20261231f";
import { volumeOf } from "./roof-measure.js?v=20261227g";
import { geoTiff } from "./geotiff.js?v=20261227g";
import { MeshoptSimplifier } from "./vendor/meshopt-simplifier.js?v=1.3";

let model = null;
/** El modelo sin los tubos del techo ni los cables: de ahí salen los techos, el relieve y las medidas, que no son cosa de ellos. */
let bare = null;
let tubes = null;
let grid = null;
let rgb = null;
let roofs = null;
let result = null;
/** Los últimos contornos y su relieve, para calcular el agua otra vez cuando se marca un desagüe. */
let land = null;
/** Las alturas del modelo antes de aligerarlo, si lo hizo la página. */
let tops = null;
const gpu = openGpu();

const say = (text, part) => self.postMessage({ type: "progress", text, part });

async function pixels(blob, side) {
  const bitmap = await createImageBitmap(blob, { resizeWidth: side, resizeHeight: side, resizeQuality: "medium", colorSpaceConversion: "none" });
  const canvas = new OffscreenCanvas(side, side);
  const context = canvas.getContext("2d", { willReadFrequently: true });
  context.drawImage(bitmap, 0, 0);
  bitmap.close();
  return { width: side, height: side, data: context.getImageData(0, 0, side, side).data };
}

async function open(file, full) {
  model = bare = tubes = grid = rgb = roofs = result = land = null;
  say("Abriendo el modelo", 0.05);
  model = readModel(await file.arrayBuffer());
  ({ bare, tubes } = withoutTubes(model));
  tops = full && { ...full, x0: full.x0 - model.origin[0], y0: full.y0 - model.origin[1], z: full.z.map((v) => v - model.origin[2]) };
  const [wide, deep] = model.size;
  if (Math.max(wide, deep) > 2000 || Math.max(wide, deep) < 3) {
    throw new Error("El modelo mide " + wide.toFixed(1) + " × " + deep.toFixed(1) + ": no parece estar en metros. En Metashape ponle escala (con GCP o el GPS) y expórtalo otra vez.");
  }
  say("Mirándolo desde arriba", 0.3);
  grid = heightMap(bare);
  const used = new Set(model.parts.filter((p) => p.textured).map((p) => p.image));
  const images = [];
  const blobs = [];
  for (const i of used) {
    blobs[i] = imageBlob(model.glb, i);
    images[i] = await pixels(blobs[i], 2048);
  }
  rgb = colorMap(grid, bare, images);
  say("Buscando los techos", 0.7);
  roofs = findRoofs(grid, rgb);
  const { position, uv, index, parts, size, triangles, origin } = model;
  const { w, h, cell, x0, y0, z } = grid;
  const copy = { position: position.slice(), uv: uv.slice(), index: index.slice(), z: z.slice(), roofLabel: roofs.label.slice() };
  self.postMessage(
    {
      type: "opened", ...copy, parts, size, triangles, origin, pipes: model.pipes, wires: model.wires.length, blobs, textured: used.size > 0,
      grid: { w, h, cell, x0, y0 }, roofs: roofs.roofs, suggested: roofs.suggested, gpu: (await gpu)?.name ?? null,
    },
    Object.values(copy).map((a) => a.buffer),
  );
}

async function calculate({ chosen, latitude }) {
  result = null;
  say("Buscando lo que se atraviesa", 0.1);
  const card = await gpu;
  const building = buildingOf(grid, roofs, chosen, card ? 0.3 : 0.5);
  if (building.points.length < 10) throw new Error("Ese techo es muy pequeño o irregular para calcular su sombra.");
  const suns = sunPath(latitude);
  const found = findObjects(grid, rgb, building, suns);
  const label = labelTriangles(model, grid, building, found);
  label.fill(0, bare.triangles);
  const points = roofPoints(grid, building.points);
  let low = Infinity;
  for (let i = 2; i < points.length; i += 3) low = Math.min(low, points[i]);
  const { position, index } = model;
  const above = (t) => t < bare.triangles && (position[index[t * 3] * 3 + 2] > low || position[index[t * 3 + 1] * 3 + 2] > low || position[index[t * 3 + 2] * 3 + 2] > low);
  say("Siguiendo el sol del año", 0.45);
  const bvh = buildBvh(position, index, label, above);
  let masks = null;
  let engine = "cpu";
  const started = performance.now();
  if (card) {
    try {
      masks = await traceGpu(card, bvh, points, suns, (p) => say("Siguiendo el sol del año", 0.6 + 0.35 * p));
      engine = "gpu";
    } catch (error) {
      console.warn("La tarjeta gráfica no pudo:", error);
    }
  }
  if (!masks) masks = traceCpu(bvh, points, suns, (p) => say("Siguiendo el sol del año", 0.6 + 0.35 * p));
  const time = performance.now() - started;
  // Un cable no tapa el sol entero: va aparte, con la parte que tapa.
  const wired = model.wires.length ? wireShade(model.wires, points, suns, masks) : null;
  const sum = summarize(masks, building.points.length, suns, found.objects, wired);
  const kept = sum.objects.filter((o) => o.year >= LEAST).sort((a, b) => b.year - a.year);
  const ids = new Set(kept.map((o) => o.id));
  // Lo que casi no da sombra vuelve a ser parte del terreno.
  for (let t = 0; t < label.length; t += 1) if (!ids.has(label[t])) label[t] = 0;
  const border = perimeter(grid, building, found.label, [...ids]);
  const count = {};
  const objects = kept.map(({ cells, ...o }) => {
    count[o.kind] = (count[o.kind] || 0) + 1;
    return { ...o, name: o.kind + " " + count[o.kind], ...describe(grid, building, { cells }, undefined) };
  });
  result = { label, border, objects, building };
  self.postMessage({
    type: "calculated", label: label.slice(), inside: building.inside, area: building.area, objects, total: sum.total, own: sum.own, wires: sum.wires,
    rings: border.rings, borderArea: border.area, reach: reachOf(grid, building, suns),
    points, lost: sum.points, engine, time, rays: masks.length,
  });
}

/** Los contornos de los techos escogidos, con un mapa de alturas mucho más fino que el de la sombra. */
async function outline({ chosen }) {
  const { w, h, cell, x0, y0 } = grid;
  const ids = new Set(chosen);
  const box = [Infinity, Infinity, -Infinity, -Infinity];
  roofs.label.forEach((id, i) => {
    if (!ids.has(id)) return;
    const [x, y] = [x0 + (i % w) * cell, y0 + Math.floor(i / w) * cell];
    box[0] = Math.min(box[0], x - 5);
    box[1] = Math.min(box[1], y - 5);
    box[2] = Math.max(box[2], x + 5);
    box[3] = Math.max(box[3], y + 5);
  });
  const [wide, deep] = [box[2] - box[0], box[3] - box[1]];
  const options = {
    ours: (x, y) => {
      const id = roofs.label[Math.floor((y - y0) / cell) * w + Math.floor((x - x0) / cell)];
      return id && x >= x0 && x < x0 + w * cell ? (ids.has(id) ? 1 : -1) : 0;
    },
  };
  const fine = { cell: Math.max(0.02, Math.sqrt((wide * deep) / 5e6)), box };
  say("Sacando los contornos", 0.2);
  const first = roofOutlines(heightGrid(bare, fine), { ...options, draft: true });
  say("Sacando los contornos", 0.6);
  // Otra vez, ya sin las copas que tapan la orilla.
  const seen = first.under && heightGrid(bare, { ...fine, under: first.under });
  const found = seen ? roofOutlines(seen, options) : { areas: [], buildings: [] };
  if (!found.buildings.length) throw new Error("No encontré una superficie plana en los techos marcados.");
  const { areas, buildings } = found;
  say("Mirando el relieve", 0.9);
  const relief = reliefOf(seen, found, { full: tops });
  // Los tubos que van por estos techos, aunque una punta se salga.
  const pipes = model.pipes.filter(({ points }) => points.filter(([x, y]) => options.ours(x, y) === 1).length > points.length / 2);
  land = { found, relief, contours: contoursOf(relief), pipes };
  const under = { w: seen.w, h: seen.h, cell: seen.cell, x0: seen.x0, y0: seen.y0, under: first.under };
  self.postMessage({ type: "outlined", areas, buildings, relief, contours: land.contours, pipes, under, ...wet([]) });
}

/** El agua del último relieve con estos desagües, y el DXF con todo. */
function wet(drains) {
  const { found, relief, contours, pipes } = land;
  const water = waterOf(relief, found.areas, { drains });
  const edges = shores(relief, water.depth);
  return { water, shores: edges, dxf: outlinesDxf(found, { contours, shores: edges, drains: water.drains, pipes }) };
}

const drain = ({ drains, turn }) => land && self.postMessage({ type: "drained", turn, ...wet(drains) });

/** Lo que sobresale y se hunde entre los puntos de un área medida. */
function volume({ points, turn }) {
  const [xs, ys] = [points.map((p) => p[0]), points.map((p) => p[1])];
  const box = [Math.min(...xs), Math.min(...ys), Math.max(...xs) + 0.01, Math.max(...ys) + 0.01];
  const cell = Math.max(0.01, Math.sqrt(((box[2] - box[0]) * (box[3] - box[1])) / 1e6));
  self.postMessage({ type: "volume", turn, ...volumeOf(heightGrid(bare, { cell, box }), points) });
}

/** El mapa de alturas del modelo entero, en GeoTIFF: metros sobre lo más bajo del modelo. `place`: ver placeOf en modelo-app.js. */
async function heights({ cell, box, place, name }) {
  say("Escribiendo las alturas", 0.2);
  const { w, h, z } = heightGrid(model, { cell, box });
  const data = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) data.set(z.subarray((h - 1 - y) * w, (h - y) * w), y * w);
  self.postMessage({ type: "file", name, blob: await geoTiff({ width: w, height: h, data, place, about: "Alturas en metros sobre lo más bajo del modelo" }) });
}

async function photo({ width, height, data, place, name }) {
  say("Escribiendo la ortofoto", 0.5);
  self.postMessage({ type: "file", name, blob: await geoTiff({ width, height, data, place, about: "Ortofoto" }) });
}

/** Cuántos triángulos merece cada objeto; lo que sobra es para el edificio. */
const BUDGET = { "Árbol": (m2) => Math.min(40000, 900 * m2), "Casa vecina": (m2) => 3000 + 130 * m2, "Poste": () => 4000, "Objeto": () => 3000 };

const size = (g) => g.corners.reduce((s, [, c]) => s + c.length / 3, 0);

function reduce(g, goal, error, ...flags) {
  const ratio = goal / size(g);
  if (ratio >= 1) return;
  g.corners = g.corners.map(([p, c]) => [p, c.length ? MeshoptSimplifier.simplify(c, model.position, 3, Math.floor((c.length / 3) * ratio) * 3, error, ["Sparse", "ErrorAbsolute", ...flags])[0] : c]);
}

/** El edificio se queda con casi todo el detalle: de su orilla sale el contorno en Solar Designer. El terreno, con una quinta parte. */
function reduceBuilding(triangles, goal) {
  const { position, index, parts } = model;
  const near = dilate(result.building.inside, grid.w, grid.h, Math.round(0.6 / grid.cell));
  const isNear = triangles.map((t) => {
    const [a, b, c] = [index[t * 3] * 3, index[t * 3 + 1] * 3, index[t * 3 + 2] * 3];
    const u = Math.min(grid.w - 1, Math.max(0, Math.floor(((position[a] + position[b] + position[c]) / 3 - grid.x0) / grid.cell)));
    const v = Math.min(grid.h - 1, Math.max(0, Math.floor(((position[a + 1] + position[b + 1] + position[c + 1]) / 3 - grid.y0) / grid.cell)));
    return near[v * grid.w + u];
  });
  const [house, land] = [1, 0].map((k) => ({ corners: splitByPart(parts, index, triangles.filter((_, i) => isNear[i] === k)) }));
  // La orilla entre los dos no se mueve, para que no quede una raja.
  if (size(land)) reduce(land, Math.min(size(land), Math.max(goal / 5, goal - size(house))), 0.3, "LockBorder");
  if (size(house)) reduce(house, goal - size(land), 0.2, "LockBorder");
  return house.corners.map(([p, c], i) => {
    const other = land.corners[i][1];
    const both = new Uint32Array(c.length + other.length);
    both.set(c);
    both.set(other, c.length);
    return [p, both];
  });
}

async function save({ names, crop, limit }) {
  say("Escribiendo el GLB", 0.1);
  const { position, index, parts } = model;
  const { w, h, cell, x0, y0 } = grid;
  const inside = (x, y) => {
    const [u, v] = [Math.floor((x - x0) / cell), Math.floor((y - y0) / cell)];
    return u >= 0 && v >= 0 && u < w && v < h && result.border.mask[v * w + u];
  };
  // Los tubos y los cables, cada uno en su objeto, como vinieron.
  const loose = (tubes ?? []).map(({ part }) => ({ ...part, list: [] }));
  const lists = new Map([[0, []], ...result.objects.map((o) => [o.id, []])]);
  for (let t = 0; t < result.label.length; t += 1) {
    const [a, b, c] = [index[t * 3] * 3, index[t * 3 + 1] * 3, index[t * 3 + 2] * 3];
    if (crop && !result.label[t] && !inside((position[a] + position[b] + position[c]) / 3, (position[a + 1] + position[b + 1] + position[c + 1]) / 3)) continue;
    (t < bare.triangles ? lists.get(result.label[t]) : loose.find((p) => t < p.firstTriangle + p.triangles).list).push(t);
  }
  const groups = [{ id: 0, name: "Edificio y terreno" }, ...result.objects.map((o) => ({ id: o.id, name: names[o.id] || o.name, kind: o.kind, area: o.area }))]
    .map((g) => ({ ...g, triangles: Uint32Array.from(lists.get(g.id)) }))
    .filter((g) => g.triangles.length);
  const before = groups.reduce((s, g) => s + g.triangles.length, 0);
  if (limit && before > limit) {
    await MeshoptSimplifier.ready;
    let left = limit;
    for (const g of [...groups.slice(1), groups[0]]) {
      g.goal = Math.min(g.triangles.length, g.id ? Math.round(BUDGET[g.kind](g.area)) : Math.max(left, limit / 3));
      left -= g.goal;
    }
    groups.forEach((g, i) => {
      say("Reduciendo la malla", 0.2 + (0.6 * i) / groups.length);
      if (g.id) {
        g.corners = splitByPart(parts, index, g.triangles);
        // Un árbol aguanta más error que un techo.
        reduce(g, g.goal, g.kind === "Árbol" ? 0.4 : 0.1);
      } else g.corners = reduceBuilding(g.triangles, g.goal);
      delete g.triangles;
    });
  }
  for (const { tube, list } of loose) if (list.length) groups.push({ name: tube, triangles: Uint32Array.from(list) });
  const [pipes, wires] = [model.pipes, model.wires].map((all) => all.filter(({ points }) => !crop || points.some(([x, y]) => inside(x, y))));
  const blob = writeGlb({ ...model, pipes, wires }, groups);
  const after = groups.reduce((s, g) => s + (g.corners ? size(g) : g.triangles.length), 0);
  self.postMessage({ type: "saved", blob, triangles: after, before });
}

/**
 * El modelo entero en una sola malla, con unos `limit` triángulos: lo parejo se queda con pocos y las orillas con casi todos. Nada se
 * mueve más de 3 cm; si así quedan muchos de más, 6 cm, y ahí para: con más se daña el contorno del techo.
 */
async function lighten({ limit }) {
  say("Aligerando el modelo", 0.2);
  await MeshoptSimplifier.ready;
  const corners = splitByPart(bare.parts, bare.index, Uint32Array.from({ length: bare.triangles }, (_, t) => t));
  const { model: all, groups } = rejoined(bare, tubes);
  let whole = null;
  for (const most of [0.03, 0.06]) {
    whole = { name: "Modelo", corners };
    reduce(whole, limit, most);
    if (size(whole) <= limit * 1.05) break;
  }
  self.postMessage({ type: "saved", blob: writeGlb(all, [whole, ...groups]), triangles: size(whole), before: model.triangles, whole: true });
}

const jobs = { open: ({ file, tops: full }) => open(file, full), calculate, outline, drain, volume, heights, photo, save, lighten };
let queue = Promise.resolve();

self.addEventListener("message", ({ data }) => {
  queue = queue.then(() => jobs[data.type](data)).catch((error) => {
    console.error(error);
    const memory = error instanceof RangeError || /allocation|memory/i.test(error?.message || "");
    self.postMessage({ type: "error", during: data.type, message: memory ? "No alcanza la memoria para este modelo. Expórtalo con menos triángulos o con una textura más pequeña." : error?.message || String(error) });
  });
});
