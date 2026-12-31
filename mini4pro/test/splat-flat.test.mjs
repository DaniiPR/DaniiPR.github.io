import test from "node:test";
import assert from "node:assert/strict";
import { flatsOf, flatten } from "../splat-flat.js";
import { HIDDEN, STRIDE } from "../splat-ply.js";

const AREA = [[-9, -8], [9, -8], [9, 8], [-9, 8]];
/** Puntos cada `step` m en un rectángulo, a la altura `z(x, y)` y con el error de una nube de verdad (unos 3 cm). */
const sheet = (x0, y0, x1, y1, z, step = 0.4) => {
  const points = [];
  for (let x = x0; x <= x1; x += step) for (let y = y0; y <= y1; y += step) points.push(x, y, z(x, y) + 0.03 * Math.sin(17 * x + 29 * y));
  return points;
};
/** Un techo a 3 m con una consola encima, su pared del este y el suelo de alrededor. */
const CLOUD = Float32Array.from([
  ...sheet(-5, -4, 5, 4, () => 3),
  ...sheet(-3, -1, -2, 0, () => 3.6, 0.2),
  ...sheet(5.4, -8, 9, 8, () => 0),
  ...sheet(-9, -8, -5.4, 8, () => 0),
  ...Array.from({ length: 120 }, (_, i) => [5.1, -4 + (i % 12) * 0.7, 0.2 + Math.floor(i / 12) * 0.3]).flat(),
]);

/** Una gota: su centro, lo que mide en cada eje, su opacidad y su giro (w, x, y, z). */
const drop = ([x, y, z], sizes, opacity = 0.2, turn = [1, 0, 0, 0]) => [x, y, z, ...sizes.map(Math.log), ...turn, 0, 0, 0, Math.log(opacity / (1 - opacity)), 0, 0];
/** El centro y la covarianza de la gota `i`. */
function shapeOf(data, i) {
  const at = i * STRIDE;
  const long = Math.hypot(...data.subarray(at + 6, at + 10));
  const [w, x, y, z] = [6, 7, 8, 9].map((k) => data[at + k] / long);
  const R = [[1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y)], [2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x)], [2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)]];
  const wide = (a, b) => [0, 1, 2].reduce((sum, k) => sum + R[a][k] * R[b][k] * Math.exp(2 * data[at + 3 + k]), 0);
  return { center: [...data.subarray(at, at + 3)], wide, hidden: data[at + 13] === HIDDEN };
}
const after = (drops, cloud = CLOUD, low = -0.3, late = false) => {
  const data = Float32Array.from(drops.flat());
  flatten(data, drops.length, AREA, flatsOf(cloud, low), late);
  return { before: Float32Array.from(drops.flat()), data };
};
const near = (a, b, far = 1e-3) => assert.ok(Math.abs(a - b) < far, `${a} no es ${b}`);
/** Hasta dónde se ve hacia arriba. */
const topOf = ({ center, wide }) => center[2] + 2 * Math.sqrt(wide(2, 2));

test("la niebla de un techo liso baja hasta él y desde arriba se ve igual", () => {
  const tilted = [Math.cos(0.4), Math.sin(0.4) * 0.6, Math.sin(0.4) * 0.8, 0];
  const { before, data } = after([
    drop([1, 1, 2.95], [0.4, 0.3, 0.25]),
    drop([2, -1, 3.1], [0.5, 0.2, 0.3], 0.2, tilted),
    // Atraviesa el techo desde abajo, y flota sin nada al lado.
    drop([0, 2, 2.4], [0.3, 0.3, 0.6], 0.8),
    drop([2, 2, 3.8], [0.3, 0.4, 0.1]),
  ]);
  for (let i = 0; i < 4; i += 1) {
    const [old, now] = [shapeOf(before, i), shapeOf(data, i)];
    assert.ok(topOf(old) > 3.4 && topOf(now) < 3.16, `la ${i} llega a ${topOf(now)}`);
    for (const k of [0, 1]) near(now.center[k], old.center[k], 0.02);
    for (const [a, b] of [[0, 0], [0, 1], [1, 1]]) near(now.wide(a, b), old.wide(a, b), 0.01);
  }
});

test("lo que está debajo del suelo se esconde, también bajo la casa, y lo que se hunde se recoge", () => {
  const { data } = after([drop([7, 0, -0.6], [0.4, 0.4, 0.2], 0.8), drop([0, 0, -0.6], [0.4, 0.4, 0.2], 0.8), drop([7, 2, -0.05], [0.4, 0.4, 0.5], 0.8)]);
  assert.deepEqual([0, 1, 2].map((i) => shapeOf(data, i).hidden), [true, true, false]);
  const { center, wide } = shapeOf(data, 2);
  assert.ok(center[2] - 2 * Math.sqrt(wide(2, 2)) > -0.3);
});

test("las paredes, los equipos, las gotas chicas y lo de fuera del área se quedan como estaban", () => {
  const { before, data } = after([
    // La pared, fina de este a oeste, que sube hasta el techo.
    drop([5.1, 0.2, 2.6], [0.03, 0.5, 0.2], 0.9),
    // El lado de la consola.
    drop([-2, -0.5, 3.3], [0.02, 0.4, 0.2], 0.9),
    drop([-2.5, -0.5, 3.62], [0.3, 0.3, 0.02], 0.9),
    drop([1, 1, 3.3], [0.05, 0.05, 0.05], 0.9),
    drop([12, 0, 0], [0.5, 0.5, 0.5]),
  ]);
  assert.deepEqual([...data], [...before]);
});

test("junto a un equipo la niebla baja al techo, y lo opaco no sube más que el equipo o la pared", () => {
  // Un petril de 60 cm en el borde oeste y un punto malo encima de la consola.
  const cloud = Float32Array.from([...CLOUD, ...sheet(-5, -4, -4.9, 4, () => 3.3, 0.2), ...sheet(-5, -4, -4.9, 4, () => 3.6, 0.2), -2.4, -0.5, 4.6]);
  const { before, data } = after([
    drop([-2.5, -0.5, 3.4], [0.4, 0.4, 0.5]),
    drop([-2.5, -0.5, 3.4], [0.4, 0.4, 0.5], 0.9),
    drop([-4.95, 0, 3.3], [0.03, 0.4, 0.15], 0.9),
    drop([-4.95, 0, 3.3], [0.03, 0.4, 0.6], 0.9),
    // Dos láminas de dentro de la casa, que en la nube no están, y una pata larga y fina.
    drop([2, 0, 2.5], [0.6, 0.05, 0.7], 0.9),
    drop([2, 0, 1.2], [0.6, 0.05, 1.2], 0.9),
    drop([3, 0, 3.5], [0.02, 0.02, 0.4], 0.9),
  ], cloud);
  const tops = [0, 1, 2, 3, 4, 5, 6].map((i) => topOf(shapeOf(data, i)));
  for (const i of [1, 3]) assert.ok(tops[i] > 3.6 && tops[i] < 3.8, `la ${i} llega a ${tops[i]}`);
  for (const i of [0, 4, 5]) assert.ok(tops[i] < 3.16, `la ${i} llega a ${tops[i]}`);
  for (const i of [2, 6]) assert.deepEqual([...data.subarray(i * STRIDE, (i + 1) * STRIDE)], [...before.subarray(i * STRIDE, (i + 1) * STRIDE)]);
});

test("las hojas que cuelgan sobre el techo se quedan, y la grama que se levanta no", () => {
  const green = (one) => one.map((v, k) => [-0.5, 0.6, -0.8][k - 10] ?? v);
  const drops = [drop([2, 2, 3.6], [0.3, 0.2, 0.2]), drop([2, 2, 3], [0.3, 0.2, 0.2], 0.9), drop([7, 0, 0.1], [0.4, 0.4, 0.3])].map(green);
  const { before, data } = after(drops, CLOUD, -0.3, true);
  assert.deepEqual([...data.subarray(0, 2 * STRIDE)], [...before.subarray(0, 2 * STRIDE)]);
  assert.ok(topOf(shapeOf(data, 2)) < 0.12);
  // Un blanco que se pasa del límite no es una hoja, aunque el verde se pase más.
  const white = drop([2, 2, 2.9], [0.4, 0.4, 0.9], 0.3).map((v, k) => [6, 9, 7][k - 10] ?? v);
  assert.ok(topOf(shapeOf(after([white], CLOUD, -0.3, true).data, 0)) < 3.12);
});

test("en la última parte queda menos margen, y las medianas también se aplastan", () => {
  const drops = [drop([1, 1, 3], [0.4, 0.3, 0.25]), drop([2, 1, 3.05], [0.07, 0.07, 0.07])];
  const [early, last] = [false, true].map((late) => [0, 1].map((i) => topOf(shapeOf(after(drops, CLOUD, -0.3, late).data, i)) - 3));
  assert.ok(early[0] > 0.08 && early[0] < 0.16 && early[1] > 0.18, `${early}`);
  assert.ok(last.every((v) => v < 0.1), `${last}`);
});

test("en un techo inclinado se aplastan a lo largo de su pendiente", () => {
  const slope = (x) => 3 + 0.4 * x;
  const { data } = after([drop([1, 0, slope(1)], [0.3, 0.3, 0.3])], Float32Array.from([...sheet(-4, -4, 4, 4, slope), ...sheet(5, -8, 9, 8, () => 0)]));
  const { wide } = shapeOf(data, 0);
  const n = [-0.4, 0, 1].map((v) => v / Math.hypot(0.4, 1));
  const along = (v) => Math.sqrt([0, 1, 2].reduce((sum, a) => sum + [0, 1, 2].reduce((part, b) => part + v[a] * v[b] * wide(a, b), 0), 0));
  assert.ok(along(n) < 0.08);
  near(along([n[2], 0, -n[0]]), 0.3);
  near(along([0, 1, 0]), 0.3);
});

test("ni una copa ni una cerca son un llano", () => {
  const crown = Array.from({ length: 900 }, (_, i) => [2 * Math.sin(i * 1.7) * Math.cos(i * 0.9), 2 * Math.sin(i * 2.3), 2 + ((i * 0.618) % 1) * 3]).flat();
  const fence = Array.from({ length: 80 }, (_, i) => [-7 + i * 0.1, 6.5, 2]).flat();
  const flats = flatsOf(Float32Array.from([...crown, ...fence]), -9);
  assert.deepEqual(flats.at(0, 0), []);
  assert.deepEqual(flats.at(-5, 6.5), []);
  assert.equal(flats.floor(0, 0), -Infinity);
  // Unos pocos puntos casi en un plano tampoco: las hojas de alrededor son muchas más.
  const palm = Array.from({ length: 90 }, (_, i) => [1.6 * Math.sin(i * 1.7), 1.6 * Math.sin(i * 2.3), 4 + ((i * 0.618) % 1) * 3]).flat();
  const leaf = Array.from({ length: 10 }, (_, i) => [-0.9 + i * 0.2, Math.sin(i * 2), 5.5 + 0.5 * (-0.9 + i * 0.2)]).flat();
  assert.deepEqual(flatsOf(Float32Array.from([...palm, ...leaf]), -9).at(0, 0), []);
});
