// El lector de blancos de 12 bits: los números de Metashape, cuánto lee según el tamaño y que no lea lo que no es.
// Las fotos son sintéticas (cct-synth.mjs): las reales no pueden ir en el repositorio. REAL_SCENE las imita, con las
// medidas y la luz de unos blancos de Metashape fotografiados con un Mini 4 Pro a 10 y 15 m.
// Correr con: node --test mini4pro/test/cct.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { CODES, METASHAPE, SECTORS, centerNear, codeOf, detectTargets, lookalike, minRotation, mirrorTarget, popcount, suggestTargets, targetOf } from "../cct.js";
import { BACKGROUNDS, REAL_SCENE, drawTarget, image, random, randomScene, shadow, shoot } from "./cct-synth.mjs";

/** Los códigos de los blancos de 12 bits de Metashape en su orden, de la tabla publicada. */
const PUBLISHED = [
  71, 75, 77, 83, 85, 89, 95, 99, 101, 105, 111, 113, 119, 123, 125, 135, 139, 141, 147, 149, 153, 159, 163, 165, 169, 175, 177, 183,
  187, 189, 195, 197, 201, 207, 209, 215, 219, 221, 231, 235, 237, 243, 245, 249, 255, 275, 277, 281, 287, 291, 293, 297, 303, 311, 315,
  317, 325, 329, 335, 343, 347, 349, 359, 363, 365, 371, 373, 377, 383, 399, 407, 411, 413, 423, 427, 429, 435, 437, 441, 447, 455, 459,
  461, 467, 469, 473, 479, 485, 489, 495, 503, 507, 509, 585, 591, 599, 603, 605, 615, 619, 621, 627, 629, 639, 663, 667, 669, 679, 683,
  685, 691, 693, 703, 715, 717, 723, 725, 735, 751, 759, 763, 765, 819, 821, 831, 845, 853, 863, 879, 887, 891, 893, 927, 943, 951, 955,
  957, 975, 983, 987, 989, 1003, 1005, 1013, 1023, 1365, 1375, 1391, 1399, 1403, 1455, 1463, 1467, 1495, 1499, 1535, 1755, 1791, 1919,
  1983, 2015,
];

test("los 161 números salen de la regla y coinciden con la tabla publicada", () => {
  assert.deepEqual(CODES, PUBLISHED);
  assert.equal(targetOf(71), 1);
  assert.equal(targetOf(2015), 161);
  assert.equal(codeOf(0), null);
  assert.equal(codeOf(162), null);
});

test("un código girado es el mismo blanco, y con un sector cambiado no es ninguno", () => {
  for (const [i, code] of CODES.entries()) {
    for (let k = 0; k < SECTORS; k++) {
      const turned = ((code >> k) | (code << (SECTORS - k))) & 4095;
      assert.equal(targetOf(turned), i + 1);
      assert.equal(targetOf(turned ^ 1), null);
    }
  }
});

// Los 161 en los 12 giros tardan unos dos minutos: así solo con BLANCOS_TODO=1. Sin eso, cada blanco va en uno.
test("los 161 blancos se leen bien en cualquier giro", () => {
  const all = Boolean(process.env.BLANCOS_TODO);
  const size = 76;
  const wrong = [];
  CODES.forEach((code, i) => {
    for (let k = all ? 0 : i % SECTORS; k < (all ? SECTORS : (i % SECTORS) + 1); k++) {
      const im = image(size, size, 225);
      drawTarget(im, { x: size / 2 + (i % 7) / 7, y: size / 2 + (i % 5) / 5, code, dot: 12, turn: 30 * k + (i % 30), ring: i % 2 ? [2, 3] : [2.5, 3.5] });
      const got = detectTargets(shoot(random(i), im, { sigma: 0.7, noise: 1.5, quality: 95 }), size, size);
      if (got.length !== 1 || got[0].target !== i + 1 || got[0].code !== code) wrong.push([i + 1, k, got.map((r) => r.target)]);
    }
  });
  assert.deepEqual(wrong, []);
});

// Lo mínimo de aciertos por diámetro del círculo central, en píxeles, y cuántas fotos se prueban: pocas de
// las grandes, que tardan más.
for (const [dot, least, total] of [[6, 0.85, 40], [8, 0.93, 40], [10, 0.95, 40], [12, 0.95, 40], [15, 0.95, 20], [25, 0.95, 12], [50, 0.95, 8]]) {
  test(`con el círculo de ${dot} px, inclinado hasta 30°, sobre fondos difíciles: ninguno equivocado`, () => {
    const rnd = random(500 + dot);
    const errors = [];
    for (let i = 0; i < total; i++) {
      const s = randomScene(rnd, { dot, maxTilt: 30 });
      for (const r of detectTargets(s.gray, s.w, s.h)) {
        const off = Math.hypot(r.x - s.truth.x, r.y - s.truth.y);
        assert.ok(off < 0.5 && r.target === s.truth.target, `leyó el ${r.target} y era el ${s.truth.target}, a ${off.toFixed(2)} px (${s.truth.kind})`);
        errors.push(off);
      }
    }
    assert.ok(errors.length >= least * total, `leyó ${errors.length} de ${total}`);
    errors.sort((a, b) => a - b);
    assert.ok(errors[errors.length >> 1] < 0.1, `error del centro ${errors[errors.length >> 1]} px`);
  });
}

test("inclinado 45° también se lee", () => {
  const rnd = random(45);
  let read = 0;
  for (let i = 0; i < 20; i++) {
    const s = randomScene(rnd, { dot: 14, maxTilt: 45 });
    const [r, ...more] = detectTargets(s.gray, s.w, s.h);
    assert.equal(more.length, 0);
    if (r) assert.equal(r.target, s.truth.target);
    if (r) read++;
  }
  assert.ok(read >= 19, `leyó ${read} de 20`);
});

test("en fondos sin blancos no lee ninguno", () => {
  const rnd = random(2024);
  for (let i = 0; i < 54; i++) {
    const kind = Object.keys(BACKGROUNDS)[i % 9];
    const w = 256;
    const gray = shoot(rnd, BACKGROUNDS[kind](rnd, w, w), { sigma: rnd.range(0.4, 1.4), noise: rnd.range(0, 6), quality: rnd.int(70, 98) });
    assert.deepEqual(detectTargets(gray, w, w, { inverted: i % 5 === 4 }), [], `${kind} ${i}`);
  }
});

test("unas manchas que se parecen a un blanco pero sin papel alrededor no se leen", () => {
  const im = image(120, 120, 60);
  // El dibujo está entero, pero recortado por el borde del anillo sobre algo oscuro.
  drawTarget(im, { x: 60, y: 60, code: codeOf(1), dot: 16, margin: 0 });
  const doubtful = [];
  assert.deepEqual(detectTargets(shoot(random(3), im, { sigma: 0.7, noise: 2, quality: 92 }), 120, 120, { doubtful }), []);
  assert.deepEqual(doubtful.map((d) => [d.guess, d.reason]), [[1, "orilla"]]);
});

test("la evidencia separa los blancos de lo que se les parece", () => {
  const rnd = random(515);
  const good = [];
  const bad = [];
  for (let i = 0; i < 30; i++) {
    const { gray, w, h, truth } = randomScene(rnd, { dot: [10, 14, 20][i % 3] });
    for (const r of detectTargets(gray, w, h)) if (r.target === truth.target) good.push(r.evidence);
    const kind = Object.keys(BACKGROUNDS)[i % Object.keys(BACKGROUNDS).length];
    const doubtful = [];
    const read = detectTargets(shoot(rnd, BACKGROUNDS[kind](rnd, 400, 400), { sigma: 0.7, noise: 3, quality: 90 }), 400, 400, { doubtful });
    for (const r of [...read, ...doubtful]) bad.push(r.evidence);
  }
  good.sort((a, b) => a - b);
  assert.ok(good.length >= 25 && good[Math.floor(good.length / 10)] > 5, `blancos: ${good.slice(0, 5)}`);
  assert.ok(bad.every((e) => e < 3), `otras cosas: ${bad.sort((a, b) => b - a).slice(0, 5)}`);
});

test("los blancos con otra cantidad de sectores o con un código que no existe no se leen", () => {
  const rnd = random(8);
  for (const [sectors, code] of [[10, 0b1011000110], [14, 0b10110011100101], [16, 0b1010110011110001], [20, 0b10110100111000101101], [12, 0b000000001111 ^ 1], [12, 0b000000111101 ^ 2]]) {
    for (const dot of [10, 18]) {
      const im = BACKGROUNDS.concrete(rnd, 160, 160);
      drawTarget(im, { x: 80, y: 80, code, sectors, dot, turn: rnd.range(0, 360) });
      assert.deepEqual(detectTargets(shoot(rnd, im, { sigma: 0.7, noise: 2, quality: 92 }), 160, 160), [], `${sectors} sectores`);
    }
  }
});

test("un blanco con un pedazo tapado no se lee como otro: se propone para revisar", () => {
  const rnd = random(31);
  let proposed = 0;
  for (let i = 0; i < 20; i++) {
    const target = 1 + i * 8;
    const im = BACKGROUNDS.grass(rnd, 180, 180);
    drawTarget(im, { x: 90, y: 90, code: codeOf(target), dot: 14, turn: rnd.range(0, 360) });
    // Una hoja gris encima del anillo.
    const at = rnd.range(0, 2 * Math.PI);
    for (let y = 0; y < 180; y++) for (let x = 0; x < 180; x++) if (Math.hypot(x - 90 - 20 * Math.cos(at), y - 90 - 20 * Math.sin(at)) < 4) im.data[y * 180 + x] = 135;
    const doubtful = [];
    for (const r of detectTargets(shoot(rnd, im, { sigma: 0.7, noise: 2, quality: 92 }), 180, 180, { doubtful })) assert.equal(r.target, target);
    if (doubtful.some((d) => d.guess === target)) proposed++;
  }
  // Si el sector tapado queda a medias no se sabe cuál es, y no se propone ninguno.
  assert.ok(proposed >= 8, `propuso ${proposed} de 20`);
});

test("con la nitidez de la cámara muy fuerte y mucho sol se siguen leyendo", () => {
  const rnd = random(77);
  let right = 0;
  for (let i = 0; i < 24; i++) {
    const camera = { sharp: rnd.range(0.4, 2), sharpRadius: rnd.range(1, 4), sigma: rnd.range(0.5, 1), exposure: rnd.range(0.9, 1.4) };
    const { gray, w, h, truth } = randomScene(rnd, { dot: [10, 14, 20, 30][i % 4], camera: () => camera });
    for (const r of detectTargets(gray, w, h)) {
      assert.equal(r.target, truth.target);
      assert.ok(Math.hypot(r.x - truth.x, r.y - truth.y) < 0.2);
      right++;
    }
  }
  assert.ok(right >= 21, `solo se leyeron ${right} de 24`);
});

test("los de Metashape con el papel quemado por el sol se leen casi todos desde 7 píxeles, y ninguno mal", () => {
  const rnd = random(1015);
  for (const [dot, least] of [[7, 0.75], [8, 0.9], [11, 0.95], [20, 0.9]]) {
    const errors = [];
    const total = 24;
    for (let i = 0; i < total; i++) {
      const s = randomScene(rnd, { dot, maxTilt: 25, ...REAL_SCENE });
      for (const r of detectTargets(s.gray, s.w, s.h)) {
        assert.equal(r.target, s.truth.target, `${dot} px, ${s.truth.kind}`);
        errors.push(Math.hypot(r.x - s.truth.x, r.y - s.truth.y));
      }
    }
    assert.ok(errors.length >= least * total, `a ${dot} px leyó ${errors.length} de ${total}`);
    errors.sort((a, b) => a - b);
    assert.ok(errors[errors.length >> 1] < 0.05 && errors[errors.length - 1] < 0.3, `a ${dot} px, error del centro hasta ${errors[errors.length - 1]} px`);
  }
});

test("aunque el sol se coma la orilla, da las medidas del dibujo impreso y el círculo como se ve", () => {
  const im = image(120, 120, 235);
  drawTarget(im, { x: 60, y: 60, code: codeOf(5), dot: 12, ring: METASHAPE, margin: 2, black: 40, white: 250 });
  const [r] = detectTargets(shoot(random(3), im, { real: true, sigma: 1, exposure: 1.8, noise: 1, quality: 95 }), 120, 120);
  assert.equal(r.target, 5);
  assert.equal(r.exact, true);
  assert.deepEqual(r.ring, METASHAPE);
  assert.ok(2 * r.center.a > 9.8 && 2 * r.center.a < 11.5, `el círculo se ve de ${(2 * r.center.a).toFixed(2)} px`);
  assert.ok(Math.abs(2 * Math.hypot(r.axes[0], r.axes[1]) - 12) < 0.25, `y se imprimió de ${(2 * Math.hypot(r.axes[0], r.axes[1])).toFixed(2)}`);
});

test("con mucho sol tampoco lee lo que no es: ni los fondos ni las ruedas de otros sectores", () => {
  const rnd = random(516);
  for (let i = 0; i < 36; i++) {
    const kind = Object.keys(BACKGROUNDS)[i % 9];
    assert.deepEqual(detectTargets(shoot(rnd, BACKGROUNDS[kind](rnd, 256, 256), REAL_SCENE.camera(rnd)), 256, 256), [], `${kind} ${i}`);
  }
  for (const [sectors, code] of [[8, 0b10101010], [8, 0b01010100], [8, 0b11010010], [10, 0b1100010011], [10, 0b0101110100], [10, 0b1011000110], [14, 0b00101111111100], [14, 0b10110011100101], [16, 0b1010110011110001]]) {
    for (const dot of [7, 10, 14]) {
      const im = BACKGROUNDS.concrete(rnd, 160, 160);
      drawTarget(im, { x: 80, y: 80, code, sectors, dot, turn: rnd.range(0, 360), ring: METASHAPE, margin: 2 });
      assert.deepEqual(detectTargets(shoot(rnd, im, REAL_SCENE.camera(rnd)), 160, 160), [], `${sectors} sectores a ${dot} px`);
    }
  }
});

test("un aro con un solo corte (el 45 y el 145), quemado por el sol y pequeño, se propone pero no se da por leído", () => {
  const im = image(120, 120, 235);
  drawTarget(im, { x: 60, y: 60, code: codeOf(45), dot: 8, ring: METASHAPE, margin: 2 });
  const doubtful = [];
  assert.deepEqual(detectTargets(shoot(random(3), im, { real: true, sigma: 1, exposure: 1.8, noise: 1, quality: 95 }), 120, 120, { doubtful }), []);
  assert.deepEqual(doubtful.map((d) => [d.guess, d.reason]), [[45, "común"]]);
});

test("con la orilla de una sombra encima lee bastantes y ninguno mal", () => {
  const rnd = random(78);
  let right = 0;
  for (let i = 0; i < 24; i++) {
    const dirty = (r, im, t) => shadow(im, t.x + r.range(-1.6, 1.6) * t.dot, t.y + r.range(-1.6, 1.6) * t.dot, r.range(0, 6.28), r.range(0.3, 0.6), r.range(0.5, 4));
    const { gray, w, h, truth } = randomScene(rnd, { dot: [10, 14, 20][i % 3], dirty });
    for (const r of detectTargets(gray, w, h)) {
      assert.equal(r.target, truth.target);
      right++;
    }
  }
  assert.ok(right >= 10, `solo se leyeron ${right} de 24`);
});

test("en espejo no es el mismo blanco, y contando los sectores al revés sí", () => {
  const target = CODES.findIndex((c, i) => mirrorTarget(i + 1) !== i + 1) + 1;
  assert.equal(mirrorTarget(1), 12);
  assert.equal(mirrorTarget(mirrorTarget(target)), target);
  const im = image(120, 120, 225);
  drawTarget(im, { x: 60, y: 60, code: codeOf(target), dot: 16, mirror: true });
  const gray = shoot(random(3), im, { sigma: 0.7, noise: 2, quality: 92 });
  assert.equal(detectTargets(gray, 120, 120)[0].target, mirrorTarget(target));
  assert.equal(detectTargets(gray, 120, 120, { clockwise: true })[0].target, target);
});

test("los blancos en negativo se leen solo con su opción, y la foto queda como estaba", () => {
  const im = image(120, 120, 40);
  drawTarget(im, { x: 60.3, y: 59.8, code: codeOf(20), dot: 16, inverted: true });
  const gray = shoot(random(3), im, { sigma: 0.7, noise: 2, quality: 92 });
  const before = gray.slice();
  assert.deepEqual(detectTargets(gray, 120, 120), []);
  const [r] = detectTargets(gray, 120, 120, { inverted: true });
  assert.equal(r.target, 20);
  assert.ok(Math.hypot(r.x - 60.3, r.y - 59.8) < 0.1);
  assert.deepEqual(gray, before);
});

test("el píxel cuenta desde la esquina: el centro del primer píxel es 0.5, 0.5", () => {
  const im = image(121, 121, 225);
  drawTarget(im, { x: 60.5, y: 60.5, code: codeOf(7), dot: 16 });
  const [r] = detectTargets(shoot(random(3), im, { sigma: 0.6, noise: 0, quality: 98 }), 121, 121);
  // El píxel del medio es el 60; su centro, 60.5.
  assert.ok(Math.abs(r.x - 60.5) < 0.03 && Math.abs(r.y - 60.5) < 0.03, `${r.x}, ${r.y}`);
});

test("`axes` dice cómo cayó el dibujo en la foto", () => {
  const rnd = random(12);
  for (let i = 0; i < 12; i++) {
    const s = randomScene(rnd, { dot: 16, maxTilt: 30, background: "concrete" });
    const [r] = detectTargets(s.gray, s.w, s.h);
    const middle = (r.ring[0] + r.ring[1]) / 2;
    const values = [[], []];
    for (let k = 0; k < SECTORS; k++) {
      const t = ((k + 0.5) * Math.PI) / 6;
      const x = r.x + middle * (Math.cos(t) * r.axes[0] + Math.sin(t) * r.axes[2]);
      const y = r.y + middle * (Math.cos(t) * r.axes[1] + Math.sin(t) * r.axes[3]);
      values[(r.code >> k) & 1].push(s.gray[Math.floor(y) * s.w + Math.floor(x)]);
    }
    assert.ok(Math.max(...values[1]) < Math.min(...values[0]), "los sectores negros caen en lo oscuro");
  }
});

test("al tocar cerca de un círculo encuentra su centro, también con una sombra encima", () => {
  const rnd = random(77);
  for (let i = 0; i < 12; i++) {
    const im = BACKGROUNDS.grass(rnd, 200, 200);
    const [x, y] = [100 + rnd.range(-5, 5), 100 + rnd.range(-5, 5)];
    drawTarget(im, { x, y, code: codeOf(3 + i), dot: 20, tilt: 15, turn: 40 * i });
    if (i % 2) shadow(im, x + 4, y, 0.6 * i, 0.45, 1.2);
    const gray = shoot(rnd, im, { sigma: 0.8, noise: 2.5, quality: 93 });
    const at = centerNear(gray, 200, 200, x + rnd.range(-6, 6), y + rnd.range(-6, 6));
    assert.ok(at && Math.hypot(at.x - x, at.y - y) < (i % 2 ? 0.8 : 0.15), JSON.stringify(at));
  }
  assert.equal(centerNear(new Uint8Array(100 * 100).fill(200), 100, 100, 50, 50), null);
});

test("los números que propone no se parecen a cosas comunes ni son espejos entre sí", () => {
  const list = suggestTargets(20);
  assert.equal(list.length, 20);
  for (const t of list) {
    assert.equal(lookalike(codeOf(t)), false);
    assert.ok(!list.includes(mirrorTarget(t)), `${t} y su espejo`);
  }
  assert.equal(minRotation(0b100000000000), 1);
  assert.equal(popcount(0b1011), 3);
});
