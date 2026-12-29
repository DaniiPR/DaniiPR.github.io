import assert from "node:assert/strict";
import { test } from "node:test";
import { photosSeeing } from "../point-photos.js";

/** Una cámara que mira derecho hacia abajo desde (x, y, z). */
const down = (x, y, z) => ({ R: [1, 0, 0, 0, -1, 0, 0, 0, -1], C: [x, y, z] });
const lens = (width, height, focal) => [focal, width / 2, height / 2, 0, 0, 0, 0, 0, 0];
const camera = (by = 1) => ({ lens: lens(2000 / by, 1500 / by, 1500 / by), size: [2000 / by, 1500 / by], by });
const up = [0, 0, 1];
const yes = () => true;

test("Primero la foto que lo ve con más detalle, y el punto cae en su sitio", () => {
  const job = { poses: [down(0, 0, 40), down(0, 0, 20), down(3, 0, 20)], cameras: [camera(), camera(), camera()] };
  const found = photosSeeing(job, [0, 0, 5], up, yes);
  assert.deepEqual(found.map((f) => f.i), [1, 2, 0]);
  assert.ok(Math.abs(found[0].scale - 100) < 1e-6 && Math.abs(found[0].away - 15) < 1e-9 && found[0].tilt < 1e-4);
  assert.ok(Math.abs(found[0].x - 1000) <= 1 && Math.abs(found[0].y - 750) <= 1);
  // La de 3 m al este lo ve 300 píxeles a la izquierda del centro.
  assert.ok(Math.abs(found[1].x - 700) <= 1);
});

test("Con la foto alineada a la mitad de su tamaño, el sitio sale en los píxeles de la foto entera", () => {
  const point = [2, 1, 5];
  const [whole] = photosSeeing({ poses: [down(0, 0, 20)], cameras: [camera()] }, point, up, yes);
  const [half] = photosSeeing({ poses: [down(0, 0, 20)], cameras: [camera(2)] }, point, up, yes);
  assert.ok(Math.abs(whole.x - half.x) < 1.01 && Math.abs(whole.y - half.y) < 1.01);
  assert.ok(Math.abs(whole.scale - half.scale) < 1e-6);
});

test("No salen las fotos que lo tienen fuera, detrás, de canto o tapado", () => {
  const job = { poses: [down(0, 0, 20), down(60, 0, 20), down(0, 0, 2), down(1, 0, 20)], cameras: Array.from({ length: 4 }, () => camera()) };
  assert.deepEqual(photosSeeing(job, [0, 0, 5], up, yes).map((f) => f.i), [0, 3]);
  assert.deepEqual(photosSeeing(job, [0, 0, 5], [1, 0, 0], yes), []);
  assert.deepEqual(photosSeeing(job, [0, 0, 5], up, ([x]) => x === 1).map((f) => f.i), [3]);
  assert.equal(photosSeeing(job, [0, 0, 5], up, yes, 1).length, 1);
});
