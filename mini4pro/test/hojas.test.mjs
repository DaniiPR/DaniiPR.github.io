import assert from "node:assert/strict";
import test from "node:test";

import { evened, leavesOf, padOf, rimOf, surfaceOf } from "../dense-mesh.js";
import { crownsOf } from "../leaves-gpu.js";

const [N, P, VOXEL] = [64, 66, 0.02];
const NONE = -128;

/** Un campo de bloques seguidos a lo largo de x, con lo que vale cada celda [x, y, z] del campo. */
function fieldOf(size, cell) {
  const [nx, ny, nz] = size;
  const list = [];
  for (let k = 0; k < nz; k += 1) for (let j = 0; j < ny; j += 1) for (let i = 0; i < nx; i += 1) list.push([i, j, k]);
  const blocks = list.map(([i, j, k]) => {
    const block = new Int8Array(N ** 3);
    for (let z = 0, c = 0; z < N; z += 1) for (let y = 0; y < N; y += 1) for (let x = 0; x < N; x += 1, c += 1) block[c] = Math.max(-127, Math.min(127, Math.round(cell(i * N + x, j * N + y, k * N + z))));
    return block;
  });
  return { field: { size, list, at: Int32Array.from(list, (_, b) => b), origin: [0, 0, 0] }, blocks };
}

// Un techo en z = 10 y, a 60 cm de él, una hoja de tres celdas de grueso que cubre de x = 20 a x = 100, en dos bloques.
const leaf = (x, y, z) => (x >= 20 && x <= 100 && y >= 10 && y <= 50 ? (Math.abs(z - 41) - 1.5) * 42 : 127);
const { field, blocks } = fieldOf([2, 1, 1], (x, y, z) => Math.min((z - 10) * 42, leaf(x, y, z)));
const [w, h] = [2 * N, N];
const crown = Float32Array.from({ length: w * h }, (_, c) => (c % w >= 15 && c % w <= 105 ? 10 : NaN));
const top = Float32Array.from({ length: w * h }, (_, c) => (leaf(c % w, Math.floor(c / w), 41) < 0 ? 42.5 : 10));

/** Las celdas emparejadas del bloque b, con lo que hay que quitar en `gone`. */
const evenOf = (b, gone) => evened(padOf(blocks[b], rimOf(field, blocks, b)), leavesOf(crown, w, h, VOXEL, field.list[b]), null, gone && padOf(gone[b] ?? new Int8Array(N ** 3), rimOf(field, gone, b, 0)));
const cell = (out, x, y, z) => out[x + 1 + P * (y + 1 + P * (z + 1))];
/** Lo que quita `throughLeaves` si a través de `where(x, y, z)`, en celdas del bloque, se ve el techo. */
const holes = (where) => {
  const out = new Int8Array(N ** 3);
  for (let z = 0, c = 0; z < N; z += 1) for (let y = 0; y < N; y += 1) for (let x = 0; x < N; x += 1, c += 1) if (where(x, y, z)) out[c] = 127;
  return out;
};

test("se sabe en qué bloques hay hojas, desde qué altura y qué techo queda atrás", () => {
  const found = crownsOf(field, blocks, crown, { top, w, h }, VOXEL);
  assert.deepEqual(found.list, [0, 1]);
  assert.equal(found.from(0)[30 * N + 30], 10 + 0.4 / VOXEL, "la hoja empieza 40 cm sobre el techo");
  assert.equal(found.from(0)[30 * N + 5], Infinity, "donde no hay copa no se toca nada");
  assert.ok(Math.abs(found.top - 43.5 * VOXEL) < 1e-6);
  assert.deepEqual([found.W, found.H], [32, 16]);
  for (const v of found.high) assert.ok(Math.abs(v - 10 * VOXEL) < 1e-6, "detrás de la copa está el techo, no la hoja");
  // Una copa que ya no tiene nada, o un campo sin copas, no da trabajo.
  assert.deepEqual(crownsOf(field, blocks.map(() => new Int8Array(N ** 3).fill(127)), crown, { top, w, h }, VOXEL).list, []);
  assert.deepEqual(crownsOf(field, blocks, crown.map(() => NaN), { top, w, h }, VOXEL).list, []);
  const unknown = crownsOf(field, blocks, crown.map(() => NaN), { top: top.map(() => NaN), w, h }, VOXEL);
  assert.ok(unknown.high.every((v) => v === -999), "lo que no se sabe se dice");
});

test("donde se ve el techo a través no queda hoja, y la de al lado sigue entera", () => {
  const before = evenOf(0);
  assert.ok(cell(before, 40, 30, 41) < 0 && cell(before, 50, 30, 41) < 0);
  // Una ranura de cuatro celdas.
  const after = evenOf(0, [holes((x) => x >= 40 && x < 44)]);
  for (let z = 32; z < 52; z += 1) assert.ok(cell(after, 41, 30, z) > 0, `la ranura queda abierta en z = ${z}`);
  for (const x of [38, 39, 44, 45]) assert.equal(cell(after, x, 30, 41), cell(before, x, 30, 41), `la hoja no cambia en x = ${x}`);
});

test("el techo y lo que está pegado a él no se quitan aunque una foto diga que sí", () => {
  const before = evenOf(0);
  const after = evenOf(0, [holes(() => true)]);
  for (let z = 0; z < 30; z += 1) assert.equal(cell(after, 30, 30, z), cell(before, 30, 30, z));
  for (let z = 0; z < N; z += 1) assert.equal(cell(after, 5, 30, z), cell(before, 5, 30, z), "fuera de la copa tampoco");
  assert.ok(cell(after, 30, 30, 41) > 0);
});

test("lo que ninguna foto vio sigue sin verse", () => {
  const pad = padOf(blocks[0], rimOf(field, blocks, 0));
  pad.fill(NONE);
  assert.ok(evened(pad, leavesOf(crown, w, h, VOXEL, [0, 0, 0]), null, new Int8Array(pad.length).fill(127)).every((v) => v === NONE));
});

test("un hueco que cruza de un bloque a otro no deja una rendija entre los dos", () => {
  const gone = [holes((x) => x >= 60), holes((x) => x < 6)];
  const parts = [0, 1].map((b) => surfaceOf(evenOf(b, gone), field.list[b], field.size));
  // Los vértices de la orilla salen dos veces, una por bloque, y tienen que caer en el mismo sitio.
  const places = parts.map(({ key, position }) => new Map(Array.from(key, (k, v) => [k, [...position.slice(v * 3, v * 3 + 3)]]).filter(([k]) => k >= 0)));
  let shared = 0;
  for (const [key, place] of places[0]) {
    if (!places[1].has(key)) continue;
    shared += 1;
    assert.deepEqual(places[1].get(key), place);
  }
  assert.ok(shared > 50, `comparten ${shared}`);
  // Con el hueco en un solo bloque, el otro también se entera.
  const one = evenOf(1, [gone[0]]);
  assert.ok(one[0 + P * (30 + 1 + P * (41 + 1))] > 0, "la celda de más que trae del vecino ya no es hoja");
  assert.ok(cell(one, 3, 30, 41) < 0, "y las suyas siguen siendo hoja");
});
