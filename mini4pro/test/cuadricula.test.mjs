import assert from "node:assert/strict";
import { test } from "node:test";
import { components, dilate, marks, maximum, maximumDisk, minimumDisk, nearest, quick } from "../grid.js";

let seed = 7;
const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const inDisk = (r) => (dx, dy) => Math.abs(dy) <= r && Math.abs(dx) <= Math.round(Math.sqrt(r * r - dy * dy));

/** Lo mismo, mirando cada vecina una por una. */
function slowly(a, w, h, r, near, better, none) {
  return Float32Array.from({ length: w * h }, (_, c) => {
    let best = none;
    for (let y = -r; y <= r; y += 1) {
      for (let x = -r; x <= r; x += 1) {
        const [u, v] = [(c % w) + x, Math.floor(c / w) + y];
        if (near(x, y) && u >= 0 && v >= 0 && u < w && v < h && better(a[v * w + u], best)) best = a[v * w + u];
      }
    }
    return best;
  });
}

test("El navegador (y Node) aceptan la función rápida", () => assert.equal(quick, true));

test("Lo mayor y lo menor de alrededor, en cuadrículas de cualquier ancho y con huecos", () => {
  for (const [w, h, r] of [[1, 1, 0], [7, 5, 1], [30, 21, 3], [65, 18, 8], [18, 40, 19], [131, 9, 2]]) {
    const a = Float32Array.from({ length: w * h }, () => (random() < 0.15 ? NaN : random() < 0.05 ? Infinity : random() * 20 - 10));
    const [more, less] = [(v, b) => v > b, (v, b) => v < b];
    assert.deepEqual(maximumDisk(a, w, h, r), slowly(a, w, h, r, inDisk(r), more, -Infinity), `disco ${w} × ${h}, ${r}`);
    assert.deepEqual(minimumDisk(a, w, h, r), slowly(a, w, h, r, inDisk(r), less, Infinity), `disco ${w} × ${h}, ${r}`);
    assert.deepEqual(maximum(a, w, h, r), slowly(a, w, h, r, () => true, more, -Infinity), `cuadro ${w} × ${h}, ${r}`);
    const mask = Uint8Array.from(a, (v) => (v > 8 ? 1 : 0));
    assert.deepEqual([...dilate(mask, w, h, r)], [...slowly(mask, w, h, r, inDisk(r), more, 0)], `mancha ${w} × ${h}, ${r}`);
  }
});

test("Una cuadrícula grande después de una chica, y otra vez chica, no se mezclan", () => {
  const big = new Float32Array(900 * 700).fill(4);
  assert.ok(maximumDisk(big, 900, 700, 6).every((v) => v === 4));
  assert.deepEqual([...maximumDisk(Float32Array.of(1, NaN, NaN, NaN), 4, 1, 1)], [1, 1, -Infinity, -Infinity]);
});

test("La marcada más cercana de cada celda", () => {
  const [w, h] = [60, 45];
  const mask = marks(new Uint8Array(w * h), () => random() < 0.01);
  const seeds = [...mask.keys()].filter((c) => mask[c]);
  const away = (a, b) => Math.hypot((a % w) - (b % w), Math.floor(a / w) - Math.floor(b / w));
  const from = nearest(mask, w, h);
  let wrong = 0;
  from.forEach((s, c) => {
    assert.ok(mask[s]);
    if (away(c, s) > Math.min(...seeds.map((o) => away(c, o))) + 1e-9) wrong += 1;
  });
  assert.ok(wrong < 0.01 * from.length, String(wrong));
  // Con `inside`, solo esas; y sin ninguna marcada, ninguna.
  const left = marks(mask, (_, c) => c % w < 10);
  assert.ok(nearest(mask, w, h, left).every((s, c) => left[c] || mask[c] || s === -1));
  assert.ok(nearest(new Uint8Array(w * h), w, h).every((s) => s === -1));
});

test("Las manchas que solo se tocan por la esquina son una o dos, según se pida", () => {
  const mask = Uint8Array.of(1, 0, 0, 0, 1, 1, 0, 0, 0);
  assert.equal(components(mask, 3, 3).cells.length, 2);
  assert.equal(components(mask, 3, 3, true).cells.length, 1);
});
