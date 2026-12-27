// Poner el modelo a nivel con el gimbal. Corre con: node --test mini4pro/test/nivel.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { levelOf, turned, uprightTurn } from "../level.js";
import { poseOf, project } from "../align.js";

/** Números al azar que salen siempre iguales. */
function dice(seed) {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

/**
 * Un vuelo alineado que quedó inclinado: «arriba» es `up` (mm por metro). El gimbal dice que mira recto hacia abajo, pero la cámara
 * mira `bias` de lado, y después de cada vuelta tarda en asentarse.
 */
function flight({ up, bias, headings, lines = 6, each = 14, step = 5 }) {
  const any = dice(3);
  const model = uprightTurn([up[0] / 1000, up[1] / 1000, 1]);
  const photos = [];
  let time = 0;
  for (let line = 0; line < lines; line += 1) {
    const yaw = headings[line % headings.length];
    for (let k = 0; k < each; k += 1) {
      time += step;
      const lag = 20 * Math.exp((-k * step) / 8);
      const { R } = poseOf({ center: [0, 0, 0], yaw, pitch: -90 });
      // La cámara de verdad: lo que dice el gimbal, más su error, visto desde el modelo inclinado.
      const [bx, by] = [bias[0] + lag + (any() - 0.5) * 4, bias[1] + (any() - 0.5) * 4].map((v) => v / 1000);
      const true_ = [0, 1, 2].map((c) => [R[c] - bx * R[6 + c], R[3 + c] - by * R[6 + c], R[6 + c] + bx * R[c] + by * R[3 + c]]);
      const world = [0, 1, 2].map((r) => true_.map((column) => column[r]));
      const pose = { R: Float64Array.from(world.flatMap((row) => [0, 1, 2].map((c) => row[0] * model[c] + row[1] * model[3 + c] + row[2] * model[6 + c]))), C: Float64Array.of(line * 4, k * 3, 15) };
      photos.push({ pose, yaw, pitch: -90, time });
    }
  }
  return photos;
}

const miss = (level, up) => Math.hypot(level.up[0] * 1000 - up[0], level.up[1] * 1000 - up[1]);

test("volando en dos rumbos se sabe la inclinación aunque no se conozca la cámara", () => {
  const up = [-11, 6];
  const level = levelOf(flight({ up, bias: [14, -9], headings: [30, 210] }));
  assert.ok(miss(level, up) < 1.5, `falta ${miss(level, up)}`);
  assert.ok(level.error < 2.5, `${level.error}`);
});

test("con un solo rumbo hace falta conocer la cámara; si no, se queda como la dejó el GPS", () => {
  const up = [-11, 6];
  const photos = flight({ up, bias: [-22.5, 11.5], headings: [150] });
  assert.ok(miss(levelOf(photos, "FC8482"), up) < 2.5);
  const blind = levelOf(photos, "otra");
  assert.ok(Math.hypot(...blind.up.slice(0, 2)) < 0.002 && blind.error > 6, JSON.stringify(blind));
});

test("sin fotos hacia abajo no se inventa el nivel", () => {
  assert.equal(levelOf(flight({ up: [0, 0], bias: [0, 0], headings: [0] }).map((p) => ({ ...p, pitch: -45 }))), null);
  assert.equal(levelOf([]), null);
});

test("al enderezar, cada foto sigue viendo lo mismo en el mismo sitio", () => {
  const up = [-0.02, 0.03, 1];
  const Q = uprightTurn(up);
  const long = Math.hypot(...up);
  const [x, y, z] = [0, 3, 6].map((r) => (Q[r] * up[0] + Q[r + 1] * up[1] + Q[r + 2] * up[2]) / long);
  assert.ok(Math.abs(x) < 1e-12 && Math.abs(y) < 1e-12 && Math.abs(z - 1) < 1e-12);
  const pose = poseOf({ center: [3, -2, 15], yaw: 40, pitch: -60 });
  const points = Float64Array.of(4, 5, 0.5, -3, 6, 2);
  const after = turned({ poses: [pose], points }, Q, [1, 1, 12]);
  const lens = Float64Array.of(1485, 1008, 756, 0.06, -0.05, 0, 0);
  for (let i = 0; i < 6; i += 3) {
    const [a, b] = [project(pose, lens, points.slice(i, i + 3)), project(after.poses[0], lens, after.points.slice(i, i + 3))];
    assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-6);
  }
});
