import test from "node:test";
import assert from "node:assert/strict";
import { colorists, pinholes, placed, screenCamera } from "../splat-job.js";
import { STRIDE, frameOf, readPly } from "../splat-ply.js";
import { gaussiansToPly } from "../vendor/splatjs/io/ply.js";

/** Una cámara a 10 m de alto que mira hacia abajo, con el norte arriba en la foto. */
const down = (x, y) => ({ R: [1, 0, 0, 0, -1, 0, 0, 0, -1], C: [x, y, 10] });
const camera = { lens: [1000, 1010, 740, 0.06, -0.05, 0, 0], size: [2000, 1500] };

test("las fotos entran al tamaño que cabe y con el mismo ángulo de vista", () => {
  const small = pinholes([down(0, 0), down(3, 0)], [camera, camera]);
  assert.deepEqual([small[0].w, small[0].h, small[0].f], [1600, 1200, 800]);
  const many = pinholes(Array(100).fill(down(0, 0)), Array(100).fill(camera), 1e7);
  const pixels = many.reduce((sum, { w, h }) => sum + w * h, 0);
  assert.ok(pixels <= 1.01e7 && pixels > 0.98e7, String(pixels));
  assert.ok(Math.abs(many[0].f / many[0].w - 0.5) < 1e-9);
  // Una captura chica no se agranda.
  assert.equal(pinholes([down(0, 0)], [{ ...camera, size: [1280, 720] }])[0].w, 1280);
});

test("cada punto cae donde se ve y toma el color de la primera foto que lo alcanza", () => {
  const cams = pinholes([down(0, 0), down(100, 0)], [camera, camera]);
  const [u, v] = placed(cams[0], [1, 2, 0]);
  assert.ok(Math.abs(u - 880) < 1e-6 && Math.abs(v - 440) < 1e-6, u + " " + v);
  assert.equal(placed(cams[0], [1, 2, 11]), null);
  assert.equal(placed(cams[1], [1, 2, 0]), null);
  // El segundo punto dice que lo ve la primera foto, pero cae fuera de ella.
  const lists = colorists({ points: [1, 2, 0, 101, 0, 0], start: [0, 2, 4], photo: [0, 1, 0, 1] }, cams);
  assert.deepEqual(lists, [[0, 440 * 1600 + 880], [1, 600 * 1600 + 880]]);
});

test("la cámara de la pantalla mira hacia atrás de su eje z, con la y hacia abajo", () => {
  // Desde el sur, a la altura del suelo, mirando al norte.
  const view = screenCamera([[1, 0, 0], [0, 0, 1], [0, -1, 0]], [0, -5, 0], 90, 800, 600);
  assert.ok(Math.abs(view.f - 300) < 1e-9);
  const [u, v] = placed(view, [1, 5, 2]);
  assert.ok(Math.abs(u - 430) < 1e-6 && Math.abs(v - 240) < 1e-6, u + " " + v);
});

test("un splat guardado se abre igual", async () => {
  const n = 5;
  const data = Float32Array.from({ length: n * STRIDE }, (_, i) => Math.sin(i * 1.7));
  for (let i = 0; i < n; i += 1) {
    const q = Math.hypot(...data.subarray(i * STRIDE + 6, i * STRIDE + 10));
    for (let k = 6; k < 10; k += 1) data[i * STRIDE + k] /= q;
    data[i * STRIDE + 14] = data[i * STRIDE + 15] = 0;
  }
  const sh = Float32Array.from({ length: n * 45 }, (_, i) => Math.cos(i));
  const back = readPly(await gaussiansToPly(data, n, sh, 15, "sh").arrayBuffer());
  assert.deepEqual([back.n, back.shK, back.dc], [n, 15, "sh"]);
  assert.deepEqual(back.sh, sh);
  back.data.forEach((v, i) => assert.ok(Math.abs(v - data[i]) < 1e-6, String(i)));
  const plain = readPly(await gaussiansToPly(data, n, null, 0, "sh").arrayBuffer());
  assert.equal(plain.sh, null);
});

test("lo que no es un splat se rechaza con su razón", () => {
  const file = (text) => new TextEncoder().encode(text).buffer;
  assert.throws(() => readPly(file("hola")), /no es un .ply/);
  assert.throws(() => readPly(file("ply\nformat binary_little_endian 1.0\nelement vertex 3\nproperty float x\nend_header\n")), /no trae un splat/);
  const head = ["x", "scale_0", "f_dc_0"].map((p) => "property float " + p).join("\n");
  assert.throws(() => readPly(file("ply\nformat binary_little_endian 1.0\nelement vertex 3\n" + head + "\nend_header\n1234")), /incompleto/);
  assert.throws(() => readPly(file("ply\nformat ascii 1.0\nelement vertex 1\n" + head + "\nend_header\n1 2 3\n")), /formato/);
});

test("la vista apunta a lo que tapa algo, aunque haya gotas sueltas lejos", () => {
  const spots = [...Array.from({ length: 80 }, (_, i) => [10 + (i % 9) - 4, 20 + (i % 7) - 3, 2, 3]), ...Array.from({ length: 10 }, () => [900, 900, 900, 3]), ...Array.from({ length: 200 }, () => [-500, 0, 0, -4])];
  const data = new Float32Array(spots.length * STRIDE);
  spots.forEach(([x, y, z, opacity], i) => data.set([x, y, z, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, opacity], i * STRIDE));
  const { center, radius } = frameOf(data, spots.length);
  assert.ok(Math.hypot(center[0] - 10, center[1] - 20, center[2] - 2) < 1.5, String(center));
  assert.ok(radius > 2 && radius < 8, String(radius));
  assert.deepEqual(frameOf(new Float32Array(STRIDE), 1), { center: [0, 0, 0], radius: 10 });
});
