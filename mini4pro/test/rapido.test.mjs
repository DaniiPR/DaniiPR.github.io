// Lo que se hizo para tardar menos tiene que dar lo mismo que hacerlo despacio.
import assert from "node:assert/strict";
import { test } from "node:test";
import { bunchesOf } from "../align-gpu.js";
import { within } from "../dense.js";
import { rowsOf } from "../cell-kernels.js";
import { topOf } from "../dense-mesh.js";
import { finer } from "../dense-paint.js";
import { openingOrder } from "../dense-photos.js";

let seed = 11;
const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

test("Las fotos se abren en un orden en que cada una se mide en cuanto están las que la acompañan", () => {
  const use = [0, 1, 2, 3, 5];
  const partners = { 0: [0, 3], 1: [1, 0], 2: [2, 1, 3], 3: [3, 5], 5: [5, 2] };
  const { line, turns } = openingOrder(use, (i) => partners[i]);
  assert.deepEqual([...line].sort(), [0, 1, 2, 3, 5]);
  assert.deepEqual(turns.map(([, i]) => i).sort(), use);
  for (const [opened, i] of turns) {
    const open = line.slice(0, opened);
    assert.ok(partners[i].every((j) => open.includes(j)), `la ${i}`);
    assert.ok(!partners[i].every((j) => line.slice(0, opened - 1).includes(j)), `la ${i} esperó de más`);
  }
  assert.deepEqual(turns.map(([n]) => n), turns.map(([n]) => n).sort((a, b) => a - b));
});

test("Adentro o afuera de un polígono, mirando por cuadros, es lo mismo que mirar punto por punto", () => {
  const ring = [[0, 0], [21.3, -2], [19, 9.7], [10, 5.2], [8.4, 14], [-3, 11]];
  const fast = within(ring);
  const slow = (x, y) => ring.reduce((odd, a, i) => {
    const b = ring[(i + ring.length - 1) % ring.length];
    return a[1] > y !== b[1] > y && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0] ? !odd : odd;
  }, false);
  for (let k = 0; k < 20000; k += 1) {
    const [x, y] = [random() * 30 - 6, random() * 22 - 5];
    assert.equal(fast(x, y), slow(x, y), `${x}, ${y}`);
  }
});

test("Partir solo los lados de más de tanto es lo mismo que decirlo en la pregunta", () => {
  const [n, position, index] = [10, [], []];
  for (let y = 0; y <= n; y += 1) for (let x = 0; x <= n; x += 1) position.push(x * (1 + x / 9), y, random() * 0.3);
  for (let y = 0; y < n; y += 1) for (let x = 0; x < n; x += 1) {
    const a = y * (n + 1) + x;
    index.push(a, a + 1, a + n + 2, a, a + n + 2, a + n + 1);
  }
  const mesh = () => ({ position: Float32Array.from(position), index: Uint32Array.from(index) });
  const close = (a) => Math.hypot(a[0] - 6, a[1] - 6) < 3;
  const long = (a, b) => Math.hypot(...a.map((v, k) => v - b[k])) > 0.6;
  const [one, two] = [finer(mesh(), close, { over: 0.6 }), finer(mesh(), (a, b) => long(a, b) && close(a))];
  assert.deepEqual(one.position, two.position);
  assert.deepEqual(one.index, two.index);
  assert.ok(one.index.length > index.length);
});

test("Cada montón de puntos queda entero dentro de su círculo", () => {
  const count = 70;
  const list = (k) => Float32Array.from({ length: count }, () => random() * k);
  const points = { count, x: list(4000), y: list(3000), size: list(9) };
  const out = bunchesOf(points);
  assert.equal(out.length, Math.ceil(count / 16) * 8);
  for (let i = 0; i < count; i += 1) {
    const [u, v, reach, least, most] = out.subarray((i >> 4) * 8);
    assert.ok(Math.hypot(points.x[i] - u, points.y[i] - v) <= reach);
    assert.ok(points.size[i] >= least && points.size[i] <= most);
  }
});

test("De cada fila se sabe si es toda sin ver, toda aire o de todo", () => {
  // Dentro de otro arreglo, como llegan de la tarjeta.
  const all = new Int8Array(64 ** 3 + 64).fill(127);
  const block = all.subarray(64);
  block.fill(-128, 0, 64);
  block.fill(-127, 64, 128);
  block[3 * 64 + 63] = 126;
  block[4 * 64] = -128;
  const rows = rowsOf(block);
  assert.deepEqual([...rows.subarray(0, 6)], [1, 0, 2, 0, 0, 2]);
  assert.equal(rows.length, 4096);
});

test("La altura de lo más alto no cambia si no se saltan filas", () => {
  const field = { origin: [0, 0, 0], size: [1, 1, 2], list: [[0, 0, 0], [0, 0, 1]], at: Int32Array.of(0, 1), voxel: 0.1 };
  const height = (x, y) => 40 + 20 * Math.sin(x / 9) + 15 * Math.cos(y / 7) + (x > 30 && y > 30 ? 30 : 0);
  const blocks = [0, 1].map((k) => Int8Array.from({ length: 64 ** 3 }, (_, c) => {
    const [x, y, z] = [c % 64, (c >> 6) % 64, (c >> 12) + 64 * k];
    const away = (z - height(x, y)) / 3;
    return away < -1 || (x < 5 && y < 5) ? -128 : Math.min(127, Math.round(away * 127));
  }));
  const { top } = topOf(field, blocks);
  assert.deepEqual(top, topOf(field, blocks, blocks.map(() => new Uint8Array(4096))).top);
  top.forEach((v, c) => (c % 64 < 5 && c >> 6 < 5 ? assert.ok(Number.isNaN(v)) : assert.ok(Math.abs(v - height(c % 64, c >> 6)) < 0.05, `${c}: ${v}`)));
});
