// Los cálculos de «Armar hyperlapse»: el orden de las fotos, el movimiento y la luz de una a otra, y el
// encuadre de cada cuadro. Con dibujos hechos aquí mismo, moviéndolos lo que se quiere medir.
// Correr con: node --test mini4pro/test/hyperlapse-video.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_ZOOM, SMALL, compare, cropSize, flightsOf, framing, prepare, smooth, sortByName, sortByTime, videoMegabytes } from "../hyperlapse-video.js";

const near = (actual, expected, tolerance, text = "") => assert.ok(Math.abs(actual - expected) <= tolerance, `${text} ${actual} en vez de ${expected}`);
const names = (photos) => photos.map((p) => p.name.replace(/\.JPG$/, ""));
const files = (...list) => list.map((name) => ({ name: `${name}.JPG` }));

/** Números al azar que salen siempre iguales. */
function dice(seed) {
  return () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
}

const roll = dice(7);
const spots = Array.from({ length: 300 }, () => [roll() * 700 - 94, roll() * 700 - 94, 5 + roll() * 22, roll() * 150 - 75]);
/** Un paisaje de manchas corrido (dx, dy) píxeles, `gain` veces más claro y con algo de ruido. */
function scene(dx = 0, dy = 0, gain = 1, seed = 3) {
  const noise = dice(seed);
  const out = new Float32Array(SMALL * SMALL).fill(110);
  for (const [x, y, r, value] of spots) {
    const [cx, cy] = [x + dx, y + dy];
    for (let j = Math.max(0, Math.ceil(cy - 2 * r)); j < Math.min(SMALL, cy + 2 * r); j++) {
      for (let i = Math.max(0, Math.ceil(cx - 2 * r)); i < Math.min(SMALL, cx + 2 * r); i++) {
        out[j * SMALL + i] += value * Math.exp((-2 * ((i - cx) ** 2 + (j - cy) ** 2)) / (r * r));
      }
    }
  }
  return prepare(out.map((v) => Math.min(255, Math.max(0, v * gain + (noise() - 0.5) * 6))));
}

test("el contador de DJI pasa de 0999 a 0001", () => {
  assert.deepEqual(names(sortByName(files("DJI_0002", "DJI_0998", "DJI_0001", "DJI_0999", "DJI_0997"))), ["DJI_0997", "DJI_0998", "DJI_0999", "DJI_0001", "DJI_0002"]);
  // Sin llegar al final del contador, por orden aunque falten.
  assert.deepEqual(names(sortByName(files("DJI_0500", "DJI_0003", "DJI_0002"))), ["DJI_0002", "DJI_0003", "DJI_0500"]);
  const whole = Array.from({ length: 999 }, (_, i) => `DJI_${String(i + 1).padStart(4, "0")}`);
  assert.deepEqual(names(sortByName(files(...whole).reverse())), whole);
  // Los nombres nuevos traen la hora; en el mismo segundo decide el contador.
  assert.deepEqual(names(sortByName(files("DJI_20261225140502_0001_D", "DJI_20261225140502_0999_D", "DJI_20261225140500_0998_D"))), [
    "DJI_20261225140500_0998_D", "DJI_20261225140502_0999_D", "DJI_20261225140502_0001_D",
  ]);
  // Una carpeta después de la otra, y los nombres de otras cámaras por su número.
  const folders = [["102MEDIA", "DJI_0001"], ["101MEDIA", "DJI_0999"], ["101MEDIA", "DJI_0998"]].map(([folder, name]) => ({ folder, name: `${name}.JPG` }));
  assert.deepEqual(names(sortByName(folders)), ["DJI_0998", "DJI_0999", "DJI_0001"]);
  assert.deepEqual(names(sortByName(files("IMG_10", "IMG_9"))), ["IMG_9", "IMG_10"]);
});

test("por la hora, y las del mismo segundo por el nombre", () => {
  const photos = [["DJI_0001", 4000], ["DJI_0999", 4000], ["DJI_0998", 2000], ["DJI_0997", 0]].map(([name, time]) => ({ name: `${name}.JPG`, time }));
  assert.deepEqual(names(sortByTime(photos)), ["DJI_0997", "DJI_0998", "DJI_0999", "DJI_0001"]);
});

test("separa las fotos de vuelos distintos", () => {
  const at = (...seconds) => seconds.map((s) => ({ time: s * 1000 }));
  assert.deepEqual(flightsOf(at(0, 2, 4, 6)), [[0, 4]]);
  assert.deepEqual(flightsOf(at(0, 2, 4, 3600, 3602)), [[0, 3], [3, 5]]);
  // Una foto que falta no corta el vuelo, y sin la hora no se sabe.
  assert.deepEqual(flightsOf(at(0, 2, 4, 10, 12)), [[0, 5]]);
  assert.deepEqual(flightsOf([{ time: 0 }, { time: null }]), [[0, 2]]);
});

test("mide cuánto se movió la foto y cuánto cambió la luz", () => {
  const still = scene();
  for (const [dx, dy, gain] of [[0, 0, 1], [3.3, -2.7, 1.1], [0.4, 0.2, 0.8], [40.25, -18.6, 1.2], [-90, 60.5, 0.9]]) {
    const { move, light } = compare(still, scene(dx, dy, gain, 11));
    near(move.x * SMALL, dx, 0.06, "x");
    near(move.y * SMALL, dy, 0.06, "y");
    near(Math.exp(light), gain, 0.01, "luz");
  }
});

test("si dos fotos no se parecen no inventa un movimiento", () => {
  const noise = dice(5);
  const other = prepare(Float32Array.from({ length: SMALL * SMALL }, () => noise() * 255));
  assert.equal(compare(scene(), other).move, null);
  const flat = prepare(new Float32Array(SMALL * SMALL).fill(120));
  assert.deepEqual(compare(flat, flat), { move: null, light: 0 });
});

test("suavizar quita los saltos y deja lo que va cambiando poco a poco", () => {
  const line = Array.from({ length: 60 }, (_, i) => 3 + i * 0.5);
  smooth(line).forEach((v, i) => near(v, line[i], 1e-9));
  const noise = dice(9);
  const shaky = line.map((v) => v + (noise() - 0.5) * 2);
  const jump = (values) => Math.max(...values.slice(1).map((v, i) => Math.abs(v - values[i] - 0.5)));
  assert.ok(jump(smooth(shaky)) < jump(shaky) / 10);
  // Un salto justo en la primera foto (de 3 a 13) no se lleva el comienzo del video.
  assert.ok(smooth([13, ...line.slice(1)])[0] < 6);
  assert.deepEqual(smooth([1, 5]), [1, 5]);
});

/** Los cambios de unas fotos que avanzan parejo, con temblor y luz que salta. */
function shaky(count, size, seed = 21) {
  const next = dice(seed);
  const place = Array.from({ length: count }, (_, i) => ({ x: i * 0.004 + (next() - 0.5) * size, y: (next() - 0.5) * size, light: (next() - 0.5) * 0.3 }));
  const changes = place.map((p, i) => (i ? { move: { x: p.x - place[i - 1].x, y: p.y - place[i - 1].y }, light: p.light - place[i - 1].light } : null));
  return { place, changes };
}

test("el encuadre sigue el temblor y no se sale de la foto", () => {
  const { place, changes } = shaky(80, 0.02);
  const { frames, zoom, limited } = framing(changes, { aspect: 4 / 3 });
  assert.equal(limited, 0);
  assert.ok(zoom > 1 && zoom < 1.05, `${zoom}`);
  for (const f of frames) {
    assert.ok(f.x >= 0 && f.y >= 0 && f.x + f.w <= 1 + 1e-12 && f.y + f.h <= 1 + 1e-12);
    near((f.w * 4) / 3 / f.h, 16 / 9, 1e-9);
  }
  // Lo que se ve en el cuadro avanza parejo: lo de la foto menos dónde empieza el recorte.
  const seen = (key) => place.map((p, i) => p[key] - frames[i][key]);
  const shake = (values) => Math.max(...values.slice(2).map((v, i) => Math.abs(v - 2 * values[i + 1] + values[i])));
  for (const key of ["x", "y"]) assert.ok(shake(seen(key)) < shake(place.map((p) => p[key])) / 20, key);
  const light = place.map((p, i) => p.light + Math.log(frames[i].gain));
  assert.ok(shake(light) < shake(place.map((p) => p.light)) / 20);
});

test("sin arreglos la foto va tal cual, con el recorte donde se pide", () => {
  const { changes } = shaky(30, 0.02);
  const plain = (position) => framing(changes, { aspect: 4 / 3, position, steady: false, evenLight: false });
  assert.equal(plain(0.5).zoom, 1);
  for (const [position, y] of [[0, 0], [0.5, 0.125], [1, 0.25]]) {
    for (const f of plain(position).frames) {
      near(f.y, y, 1e-12);
      near(f.x, 0, 1e-12);
      assert.deepEqual([f.w, f.gain], [1, 1]);
    }
  }
  assert.deepEqual(cropSize(16 / 9), { w: 1, h: 1 });
  near(cropSize(2).w, 8 / 9, 1e-12);
  // Arriba del todo también se puede estabilizar: el recorte baja lo justo.
  const top = framing(changes, { aspect: 4 / 3, position: 0 });
  assert.equal(top.limited, 0);
  assert.ok(Math.min(...top.frames.map((f) => f.y)) < 0.001);
});

test("si se mueve demasiado corrige hasta donde se puede y lo dice", () => {
  const { frames, zoom, limited } = framing(shaky(80, 0.5).changes, { aspect: 16 / 9 });
  assert.equal(zoom, MAX_ZOOM);
  assert.ok(limited > 0);
  assert.ok(frames.every((f) => f.x >= 0 && f.x + f.w <= 1 + 1e-12 && f.y >= 0 && f.y + f.h <= 1 + 1e-12));
  // Una foto que no se parece a las demás sigue el movimiento de sus vecinas.
  const { changes } = shaky(20, 0);
  changes[10] = { move: null, light: 0 };
  framing(changes, { aspect: 4 / 3 }).frames.forEach((f) => near(f.x, 0, 1e-9));
});

test("lo que ocupa el video", () => {
  assert.equal(videoMegabytes(250, 25, "1080p"), 25);
  assert.equal(videoMegabytes(250, 25, "4k"), 75);
});
