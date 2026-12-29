// Los pasos de las fotos al modelo con su tiempo, y el dibujo de lo que va saliendo. node --test mini4pro/test/pasos.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { STEPS, stepClock, stepText, stepsLeft, timeText } from "../model-steps.js";
import { fitting, spacingOf } from "../making-view.js";
import { flownFrom } from "../photos-model.js";

test("el reloj le da a cada paso lo suyo, aunque el aviso llegue muchas veces", () => {
  let now = 1000;
  const clock = stepClock(() => now);
  assert.deepEqual([clock.list(), clock.total()], [[], 0]);
  clock.at("look");
  now += 500;
  clock.at("detail");
  now += 2000;
  clock.at("detail");
  now += 1000;
  assert.deepEqual(clock.list(), [{ id: "look", seconds: 0.5, running: false }, { id: "detail", seconds: 3, running: true }]);
  clock.at("save");
  now += 250;
  clock.end();
  now += 9999;
  clock.at("open");
  clock.end();
  assert.deepEqual(clock.list().at(-1), { id: "save", seconds: 0.25, running: false });
  assert.equal(clock.total(), 3.75);
  assert.equal(clock.list().reduce((s, q) => s + q.seconds, 0), clock.total());
});

test("los pasos que faltan van en orden, y los de las capturas solo salen si se hacen", () => {
  assert.equal(stepsLeft([])[0], "look");
  assert.ok(!stepsLeft([]).includes("locate"));
  assert.deepEqual(stepsLeft([{ id: "detail" }], "adjust"), ["match", "adjust"]);
  assert.equal(stepsLeft([{ id: "locate" }])[0], "measure");
  assert.deepEqual(stepsLeft([{ id: "open" }]), []);
});

test("cada paso que mandan los hilos tiene su texto", () => {
  const read = (name) => readFileSync(new URL("../" + name, import.meta.url), "utf8");
  const sent = [
    ...read("dense-worker.js").matchAll(/\bsay\("([^"]+)"/g),
    ...read("gcp-align.js").matchAll(/\b(?:say|onProgress)\("([^"]+)"/g),
    ...read("photos-model.js").matchAll(/\bonProgress\("([^"]+)"/g),
  ].map((m) => m[1]);
  assert.ok(new Set(sent).size >= 15, String(sent));
  for (const id of sent) assert.ok(STEPS[id]?.length === 2 && stepText(id) !== id, id);
});

test("el tiempo se lee como lo diría uno", () => {
  assert.deepEqual([0.04, 4.24, 9.96, 38.4, 99.4, 99.6, 125, 3599.7].map(timeText), ["0.0 s", "4.2 s", "10 s", "38 s", "99 s", "1:40 min", "2:05 min", "60:00 min"]);
});

test("el vuelo se dibuja con el norte arriba y todas las fotos adentro", () => {
  const camera = (lat, lon) => ({ camera: { position: [lat, lon], yaw: 90 } });
  const flown = flownFrom([camera(10, 20), camera(10.0001, 20), camera(10, 20.0001), camera(10.0001, 20.0001)]);
  assert.ok(Math.abs(flown[1].y - 11.06) < 0.05 && Math.abs(flown[1].x) < 1e-9, JSON.stringify(flown[1]));
  assert.ok(Math.abs(spacingOf(flown) - 10.96) < 0.15, String(spacingOf(flown)));
  const { at } = fitting(flown, 800, 600, 50);
  const spots = flown.map(at);
  for (const [x, y] of spots) assert.ok(x >= 49 && x <= 751 && y >= 49 && y <= 551, `${x}, ${y}`);
  assert.ok(spots[1][1] < spots[0][1] && spots[2][0] > spots[0][0]);
  assert.equal(spacingOf([flown[0]]), 5);
});
