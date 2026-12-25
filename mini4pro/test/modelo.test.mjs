// La sombra del techo: un vecindario de cajas con medidas conocidas, sin navegador.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readGlb, readModel, writeGlb } from "../glb.js";
import { buildBvh, crossed, traceCpu } from "../bvh.js";
import { close, components, dilate, erode, maximum, median, minimumDisk, outlines, rectangle, ringArea } from "../grid.js";
import { buildingOf, describe, findObjects, findRoofs, heightMap, labelTriangles, perimeter, reachOf, roofPoints, summarize, sunPath } from "../shade.js";

/** Triángulos de una caja (x al este, y al norte, z arriba) en el marco del GLB: y arriba, norte en -Z. */
function box(list, [x0, y0, z0], [x1, y1, z1]) {
  const p = (x, y, z) => [x, z, -y];
  const face = (a, b, c, d) => list.push(...a, ...b, ...c, ...a, ...c, ...d);
  const [a, b, c, d] = [p(x0, y0, z1), p(x1, y0, z1), p(x1, y1, z1), p(x0, y1, z1)];
  const [e, f, g, h] = [p(x0, y0, z0), p(x1, y0, z0), p(x1, y1, z0), p(x0, y1, z0)];
  face(a, b, c, d);
  face(e, f, b, a);
  face(f, g, c, b);
  face(g, h, d, c);
  face(h, e, a, d);
}

/** Un GLB con una malla por lista, y un traslado en el nodo como los de verdad. */
async function glb(lists, translation = [100, 50, -200]) {
  const chunks = [];
  const json = { asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: lists.map((_, i) => i) }], nodes: [], meshes: [], accessors: [], bufferViews: [], buffers: [{}] };
  let at = 0;
  lists.forEach((list, i) => {
    const data = new Uint8Array(Float32Array.from(list).buffer);
    json.bufferViews.push({ buffer: 0, byteOffset: at, byteLength: data.length });
    json.accessors.push({ bufferView: i, componentType: 5126, count: list.length / 3, type: "VEC3" });
    json.meshes.push({ primitives: [{ attributes: { POSITION: i } }] });
    json.nodes.push({ mesh: i, translation });
    chunks.push(data);
    at += data.length;
  });
  json.buffers[0].byteLength = at;
  let text = JSON.stringify(json);
  while (text.length % 4) text += " ";
  const head = Buffer.alloc(20);
  [0x46546c67, 2, 28 + text.length + at, text.length, 0x4e4f534a].forEach((n, i) => head.writeUInt32LE(n, i * 4));
  const mid = Buffer.alloc(8);
  mid.writeUInt32LE(at, 0);
  mid.writeUInt32LE(0x004e4942, 4);
  const all = Buffer.concat([head, Buffer.from(text), mid, ...chunks]);
  return all.buffer.slice(all.byteOffset, all.byteOffset + all.byteLength);
}

/** Un patio de 40 × 40 m, la casa de 10 × 8 × 3 en el centro y lo que se le ponga alrededor. */
function yard(...others) {
  const list = [];
  box(list, [-20, -20, -0.2], [20, 20, 0]);
  box(list, [-5, -4, 0], [5, 4, 3]);
  for (const [a, b] of others) box(list, a, b);
  return list;
}

const NEIGHBOR = [[8, -4, 0], [16, 4, 9]];

async function solve(list, latitude = 18.2) {
  const model = readModel(await glb([list]));
  const grid = heightMap(model);
  const rgb = new Uint8Array(grid.w * grid.h * 3).fill(150);
  const roofs = findRoofs(grid, rgb);
  const building = buildingOf(grid, roofs, roofs.suggested);
  const suns = sunPath(latitude);
  const found = findObjects(grid, rgb, building, suns);
  const label = labelTriangles(model, grid, building, found);
  const bvh = buildBvh(model.position, model.index, label);
  const masks = traceCpu(bvh, roofPoints(grid, building.points), suns);
  return { model, grid, rgb, roofs, building, suns, found, label, bvh, masks, sum: summarize(masks, building.points.length, suns, found.objects) };
}

test("el sol: por el este en la mañana, alto a mediodía y más bajo en diciembre", () => {
  const suns = sunPath(18.2);
  assert.ok(Math.abs(suns.reduce((s, q) => s + q.weight, 0) - 1) < 1e-9);
  const highest = (m) => Math.max(...suns.filter((s) => s.month === m).map((s) => (s.height * 180) / Math.PI));
  assert.ok(Math.abs(highest(11) - 48.4) < 1, String(highest(11)));
  assert.ok(highest(5) > 84);
  const morning = suns.find((s) => s.month === 2);
  assert.ok(morning.x > 0.9 && morning.z > 0);
  const noon = suns.filter((s) => s.month === 11).sort((a, b) => b.height - a.height)[0];
  assert.ok(noon.y < -0.6, "en diciembre el sol de mediodía queda al sur");
});

test("el GLB: nodos movidos, y arriba, y norte en -Z", async () => {
  const model = readModel(await glb([yard()]));
  assert.deepEqual(model.size.map((v) => Math.round(v * 100) / 100), [40, 40, 3.2]);
  assert.deepEqual(model.origin.map((v) => Math.round(v * 100) / 100), [100, 200, 49.8]);
  const grid = heightMap(model);
  const at = (x, y) => grid.z[Math.floor((y - grid.y0) / grid.cell) * grid.w + Math.floor((x - grid.x0) / grid.cell)];
  assert.ok(Math.abs(at(4.5, 3.5) - 3.2) < 1e-3);
  assert.ok(Math.abs(at(6, 0) - 0.2) < 1e-3);
  assert.throws(() => readGlb(new ArrayBuffer(40)), /no es un GLB/);
});

test("operaciones de cuadrícula", () => {
  const [w, h] = [30, 20];
  const mask = new Uint8Array(w * h);
  for (let y = 5; y < 15; y += 1) for (let x = 5; x < 20; x += 1) mask[y * w + x] = 1;
  mask[10 * w + 10] = 0;
  assert.equal(close(mask, w, h, 1).reduce((a, b) => a + b), 150);
  assert.equal(dilate(mask, w, h, 1, true).reduce((a, b) => a + b), 17 * 12);
  assert.equal(erode(close(mask, w, h, 1), w, h, 1, true).reduce((a, b) => a + b), 13 * 8);
  assert.equal(components(mask, w, h).cells.length, 1);
  const z = Float32Array.from({ length: w * h }, (_, i) => i % w);
  assert.equal(maximum(z, w, h, 2)[5 * w + 5], 7);
  assert.equal(minimumDisk(z, w, h, 3)[5 * w + 5], 2);
  assert.equal(median(z, w, h, 1)[5 * w + 5], 5);
  const [ring] = outlines(close(mask, w, h, 1), w, h, 0.5);
  assert.equal(ring.length, 4);
  assert.equal(ringArea(ring), 150);
  const [a, b] = rectangle(components(close(mask, w, h, 1), w, h).cells[0], w);
  assert.ok(Math.abs(a - 9) < 1e-9 && Math.abs(b - 14) < 1e-9);
});

test("el árbol de cajas da lo mismo que mirar todos los triángulos", async () => {
  const { model, bvh, label } = await solve(yard(NEIGHBOR, [[-2, -9, 0], [-1.6, -8.6, 8]]));
  const all = { ...bvh };
  const flat = new Float32Array(8);
  new Uint32Array(flat.buffer).set([0, bvh.count], 3);
  flat.set([-1e3, -1e3, -1e3], 0);
  flat.set([1e3, 1e3, 1e3], 4);
  new Uint32Array(flat.buffer)[3] = 0;
  new Uint32Array(flat.buffer)[7] = bvh.count;
  all.nodes = flat;
  let hits = 0;
  for (let i = 0; i < 400; i += 1) {
    const [a, b] = [i * 0.7, 0.1 + ((i * 37) % 100) / 80];
    const ray = [((i * 13) % 90) / 10 - 4.5, ((i * 29) % 70) / 10 - 3.5, 3.4, Math.sin(a) * Math.cos(b), Math.cos(a) * Math.cos(b), Math.sin(b)];
    const seen = crossed(bvh, ...ray);
    assert.equal(seen, crossed(all, ...ray));
    hits += seen ? 1 : 0;
  }
  assert.ok(hits > 20);
  assert.equal(label.length, model.triangles);
});

test("una casa más alta al este tapa el sol de la mañana, y solo ella", async () => {
  const { building, roofs, found, sum, grid, suns } = await solve(yard(NEIGHBOR));
  assert.equal(roofs.roofs.length, 2);
  assert.equal(roofs.suggested.length, 1, "la casa del centro");
  assert.ok(Math.abs(building.area - 80) < 3, String(building.area));
  assert.deepEqual(found.objects.map((o) => o.kind), ["Casa vecina"]);
  const [house] = sum.objects;
  assert.ok(Math.abs(house.year - sum.total.year) < 1e-9);
  // La misma cuenta a mano: el sol queda tapado si, al llegar a la pared, va más bajo que los 5.85 m que le faltan.
  let expected = 0;
  let count = 0;
  for (const c of building.points) {
    const x = grid.x0 + ((c % grid.w) + 0.5) * grid.cell;
    const y = grid.y0 + (Math.floor(c / grid.w) + 0.5) * grid.cell;
    count += 1;
    for (const s of suns) {
      if (s.x <= 0) continue;
      let hit = false;
      for (let q = 8; q <= 16 && !hit; q += 0.05) {
        const t = (q - x) / s.x;
        if (Math.abs(y + s.y * t) < 4 && s.z * t < 5.85) hit = true;
      }
      if (hit) expected += s.weight;
    }
  }
  expected = (expected / count) * 100;
  assert.ok(Math.abs(house.year - expected) < 0.3, house.year + " contra " + expected);
  const about = describe(grid, building, found.objects[0]);
  assert.equal(about.side, "este");
  assert.ok(Math.abs(about.over - 6) < 0.1);
  assert.ok(Math.abs(about.distance - 3.4) < 0.4, String(about.distance));
  assert.equal(about.cut, false);
});

test("sin nada alrededor no hay sombra, y una casa más baja no cuenta", async () => {
  assert.equal((await solve(yard())).sum.total.year, 0);
  assert.equal((await solve(yard([[8, -4, 0], [16, 4, 2.6]]))).sum.total.year, 0);
});

test("un poste es un poste", async () => {
  const { found, sum } = await solve(yard([[0, -7.5, 0], [0.5, -7, 9]]));
  assert.deepEqual(found.objects.map((o) => o.kind), ["Poste"]);
  assert.ok(sum.total.year > 0.05 && sum.total.year < 3, String(sum.total.year));
});

test("el perímetro encierra la casa y al vecino en una pieza, y se dice hasta dónde llega el modelo", async () => {
  const { grid, building, found, suns } = await solve(yard(NEIGHBOR));
  const border = perimeter(grid, building, found.label, [1]);
  assert.equal(border.rings.length, 1);
  assert.ok(border.area > 80 + 64 && border.area < 290, String(border.area));
  const alone = perimeter(grid, building, found.label, []);
  assert.ok(Math.abs(alone.area - (13 * 11 - (4 - Math.PI) * 1.5 ** 2)) < 6, String(alone.area));
  const reach = Object.fromEntries(reachOf(grid, building, suns).map((r) => [r.side, r.distance]));
  assert.ok(Math.abs(reach.este - 20) < 2 && Math.abs(reach.oeste - 20) < 2, JSON.stringify(reach));
});

test("el GLB que sale: una malla por objeto, cada una con sus vértices y en el mismo sitio", async () => {
  const { model, label } = await solve(yard(NEIGHBOR));
  const pick = (id) => Uint32Array.from([...label.keys()].filter((t) => label[t] === id));
  const blob = writeGlb(model, [{ name: "Edificio y terreno", triangles: pick(0) }, { name: "Árbol de María", triangles: pick(1) }]);
  const buffer = await blob.arrayBuffer();
  const { json } = readGlb(buffer);
  assert.deepEqual(json.nodes.map((n) => n.name), ["Edificio y terreno", "Árbol de María"]);
  const house = json.accessors[json.meshes[1].primitives[0].attributes.POSITION];
  assert.ok(house.min[0] >= 8 - 1e-3 && house.max[0] <= 16 + 1e-3, "la caja de la casa es solo de la casa");
  const again = readModel(buffer);
  assert.equal(again.triangles, model.triangles);
  again.origin.forEach((v, i) => assert.ok(Math.abs(v - model.origin[i]) < 1e-3));
  again.size.forEach((v, i) => assert.ok(Math.abs(v - model.size[i]) < 1e-3));
});
