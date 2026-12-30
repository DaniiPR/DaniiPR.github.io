import assert from "node:assert/strict";
import test from "node:test";

import { failedOf, floating, leave, offModel, pathOf, piecesOf, PLACES, placesOn, sighted, straightLines, thickness, wiresFrom, within } from "../dense-wires.js";
import { tubesOf } from "../dense-pipes.js";
import { readGlb, readModel, rejoined, TUBES, WIRES, withoutTubes, writeGlb } from "../glb.js";
import { sizedGlb } from "../model-size.js";
import { summarize, wireShade } from "../shade.js";

const near = (value, wanted, by, what) => assert.ok(Math.abs(value - wanted) <= by, `${what}: ${value}, y debía dar ${wanted}`);
const SIZE = { width: 1344, height: 1008, focal: 990 };

/** Una cámara en C que mira hacia `at`. */
function camera(C, at) {
  const unit = (v) => v.map((x) => x / Math.hypot(...v));
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const front = unit(at.map((v, k) => v - C[k]));
  const right = unit(cross(front, [0.01, 1, 0]));
  return { R: [...right, ...cross(front, right), ...front], C };
}

/** Lo que cada foto ve de unas curvas [[x, y, z], ...] con el suelo (z = 0) detrás: pedazos de recta, como los da `straightLines`. */
const linesOf = (poses, curves) => poses.map(({ R, C }) => {
  const { width, height, focal } = SIZE;
  const project = (P) => {
    const d = P.map((v, k) => v - C[k]);
    const [x, y, z] = [0, 3, 6].map((r) => R[r] * d[0] + R[r + 1] * d[1] + R[r + 2] * d[2]);
    return [width / 2 + (focal * x) / z, height / 2 + (focal * y) / z];
  };
  const ground = ([x, y]) => {
    const [p, q] = [(x - width / 2) / focal, (y - height / 2) / focal];
    return -C[2] / (R[2] * p + R[5] * q + R[8]);
  };
  const out = [];
  for (const curve of curves) for (let k = 1; k < curve.length; k += 1) {
    const [a, b] = [project(curve[k - 1]), project(curve[k])];
    if ([a, b].some(([x, y]) => x < 5 || y < 5 || x > width - 5 || y > height - 5) || Math.hypot(a[0] - b[0], a[1] - b[1]) < 40) continue;
    const back = ground([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
    out.push([...a, ...b, -0.2, back, back]);
  }
  return out;
});

const search = (poses, curves, parts = 3) => {
  const all = sighted(linesOf(poses, curves), poses, SIZE);
  const each = (job) => Array.from({ length: parts }, (_, part) => job({ part, parts })).flat();
  leave(all, each((mine) => floating(all, mine)));
  const pieces = each((mine) => piecesOf(all, mine));
  return wiresFrom(all, pieces, each((mine) => failedOf(all, pieces, mine)));
};

const above = [];
for (const y of [-9, -5, -1, 3, 7, 11]) for (const x of [-7, -3, 1, 5, 9]) above.push(camera([x, y, 13], [x + 0.2 * (1 - x), y + 0.25 * (1 - y), 0]));
/** Un cable que cuelga 40 cm entre dos postes a 14 m. */
const height = (u) => 5.5 - 0.5 * u - 1.6 * u * (1 - u);
const cable = (steps) => Array.from({ length: steps + 1 }, (_, k) => [-6 + (14 * k) / steps, 0.5 + (2 * k) / steps, height(k / steps)]);
/** Las rayas de un estacionamiento. */
const stripes = Array.from({ length: 9 }, (_, k) => [[-6 + 1.5 * k, -4, 0], [-6 + 1.5 * k, 0, 0], [-6 + 1.5 * k, 4, 0]]);

test("un cable sale de las fotos con su curva, y las rayas del suelo no", () => {
  const wires = search(above, [cable(9), ...stripes]);
  assert.equal(wires.length, 1);
  const [wire] = wires;
  near(wire.length, Math.hypot(14, 2), 1, "largo");
  for (const [x, y, z] of pathOf(wire)) {
    const u = (x + 6) / 14;
    near(y, 0.5 + 2 * u, 0.03, "a un lado");
    near(z, height(u), 0.06, "altura");
  }
});

test("dos cables a 40 cm uno del otro salen los dos, y ninguno más", () => {
  const other = cable(9).map(([x, y, z]) => [x, y + 0.4, z + 0.1]);
  const wires = search(above, [cable(9), other]);
  assert.equal(wires.length, 2);
  const sides = wires.map((wire) => pathOf(wire)[8]).map(([x, y]) => y - 0.5 - (2 * (x + 6)) / 14).sort((a, b) => a - b);
  near(sides[0], 0, 0.04, "el primero");
  near(sides[1], 0.4, 0.04, "el otro");
});

test("lo que todas las fotos miran del mismo lado no se da por cable", () => {
  // Las cámaras van por el mismo plano que el cable: cualquier altura les cuadra.
  const beside = Array.from({ length: 14 }, (_, k) => camera([-6 + k, -6 + (2 * k) / 14 + 0.02 * (k % 3), 13], [-6 + k, 1 + (2 * k) / 14, 5]));
  assert.deepEqual(search(beside, [cable(9)]), []);
});

test("las rectas de una foto salen de sus puntos, y las rayas cortas no", () => {
  const [w, h] = [400, 300];
  const points = [];
  const put = (x, y, angle) => points.push(Math.round(x * 16) + Math.round(y * 16) * 65536, Math.round((angle / Math.PI) * 256) + (60 << 8) + (90 << 16), 1000 + 2000 * 65536);
  const angle = Math.atan2(60, 200);
  for (let k = 0; k <= 200; k += 1) if (k < 90 || k > 94) put(50 + k, 80 + 0.3 * k, angle);
  for (let k = 0; k <= 20; k += 1) put(300 + k, 200, 0);
  const last = new Int32Array(w * h);
  const lines = straightLines(Uint32Array.from(points), w, h, (code) => code / 100, last);
  assert.equal(lines.length, 1);
  const [x0, y0, x1, y1] = lines[0][0] < lines[0][2] ? lines[0] : [lines[0][2], lines[0][3], lines[0][0], lines[0][1]];
  [[x0, 50], [y0, 80], [x1, 250], [y1, 140]].forEach(([v, wanted]) => near(v, wanted, 1.5, "punta"));
  assert.deepEqual([lines[0][5], lines[0][6]].sort((a, b) => a - b), [10, 20]);
  assert.ok(last.every((v) => v === 0));
});

/** Un cable de `from` a `to` como los de `wiresFrom`, derecho y a 3 m. */
const straight = (x0, x1, y, z = 3) => ({ o: [0, y], e: [1, 0], z: [z, 0, 0], from: x0, to: x1 });

test("un cable que ya está en la malla no va dos veces", () => {
  const position = Float32Array.from([0, 0, 3, 10, 0, 3, 10, 0.1, 3, 0, 5, 0, 10, 5, 0, 10, 9, 0]);
  const wires = [straight(0, 10, 0.05), straight(0, 10, 0.05, 3.3), straight(1, 9, 6)];
  assert.deepEqual(offModel(wires, { position, index: Uint32Array.from([0, 1, 2, 3, 4, 5]) }), wires.slice(1));
  assert.deepEqual(offModel([], { position, index: Uint32Array.from([0, 1, 2]) }), []);
});

test("del cable queda lo que cae dentro del modelo", () => {
  const cut = within(straight(-5, 20, 7), [2, 1, 1], [10, 10]);
  assert.deepEqual(pathOf(cut, 100), [[0, 6, 2], [10, 6, 2]]);
  assert.equal(within(straight(-5, 20, 30), [2, 1, 1], [10, 10]), null);
  assert.equal(pathOf(straight(0, 3, 0)).length, 7);
});

test("el grueso sale de los cortes, sin lo que pone el borrón de la foto", () => {
  const [step, half] = [0.005, 28];
  const across = (width, blur, count = 6) => {
    const cut = Float32Array.from({ length: 2 * half + 1 }, (_, k) => {
      let covered = 0;
      for (let q = 0; q < 200; q += 1) {
        const x = ((q + 0.5) / 200 - 0.5) * width;
        covered += Math.exp(-(((k - half) * step - x) ** 2) / (2 * blur * blur)) / 200;
      }
      return 0.6 - 0.3 * covered + 0.002 * Math.sin(k * 7);
    });
    const n = PLACES * count;
    return { first: Uint32Array.from({ length: PLACES + 1 }, (_, k) => k * count), tans: new Float32Array(n), blurs: new Float32Array(n).fill(blur), cuts: Float32Array.from(Array.from({ length: n }, () => [...cut]).flat()) };
  };
  near(thickness(1, across(0.03, 0.006), step)[0], 0.03, 0.006, "3 cm");
  near(thickness(1, across(0.05, 0.006), step)[0], 0.05, 0.006, "5 cm");
  // Más fino que el borrón: lo menos que se pone. Y sin fotos que lo vean, lo usual.
  assert.equal(thickness(1, across(0.002, 0.008), step)[0], 0.01);
  assert.equal(thickness(1, { first: new Uint32Array(PLACES + 1), tans: new Float32Array(0), blurs: new Float32Array(0), cuts: new Float32Array(0) }, step)[0], 0.015);
  assert.equal(placesOn([straight(0, 8, 1)]).length, PLACES * 4);
});

test("la sombra de un cable es la parte del sol que tapa", () => {
  const sun = { x: 0, y: 0, z: 1, weight: 1, month: 0 };
  const wire = (z, diameter) => ({ points: [[-5, 0, z], [0, 0, z], [5, 0, z]], diameter });
  const at = (wires, x, y, s = sun) => wireShade(wires, Float32Array.from([x, y, 0]), [s], new Uint32Array(1))[0];
  // A 10 m el sol mide 9.3 cm: un cable de 2 cm tapa una franja de una quinta parte de ancho, por el medio.
  near(at([wire(10, 0.02)], 0, 0), (4 / Math.PI) * (0.01 / 0.0465), 0.005, "en el centro");
  assert.equal(at([wire(10, 0.02)], 0, 0.06), 0);
  assert.equal(at([wire(10, 0.02)], 5.5, 0), 0);
  // Y uno de 2 cm a un metro, lo tapa entero.
  assert.equal(at([wire(1, 0.02)], 0, 0), 1);
  // El cable de abajo no da sombra, y donde algo ya tapa el sol, no se suma.
  assert.equal(at([wire(-1, 0.02)], 0, 0), 0);
  assert.equal(wireShade([wire(1, 0.02)], Float32Array.from([0, 0, 0]), [sun], Uint32Array.from([1]))[0], 0);
  // Con el sol inclinado la sombra se corre, y con el cable colgando también.
  const low = { x: 0, y: Math.SQRT1_2, z: Math.SQRT1_2 };
  const v = 0.015 / (3 * Math.SQRT2 * 0.00465);
  near(at([wire(3, 0.03)], 1, -3, low), (2 / Math.PI) * (v * Math.sqrt(1 - v * v) + Math.asin(v)), 0.005, "sol a 45 grados");
  assert.equal(at([{ points: [[-5, 0, 3], [0, 0, 2.5], [5, 0, 3]], diameter: 0.03 }], 0, -3, low), 0);
  assert.ok(at([{ points: [[-5, 0, 3], [0, 0, 2.5], [5, 0, 3]], diameter: 0.03 }], 0, -2.5, low) > 0.6);
});

test("los cables suman a la sombra total y van aparte", () => {
  const suns = [{ weight: 0.25, month: 0 }, { weight: 0.25, month: 5 }, { weight: 0.5, month: 5 }];
  const { total, wires } = summarize(Uint32Array.from([0, 0, 2, 0, 0, 0]), 2, suns, [], Float32Array.from([0.5, 0, 0, 0, 0, 0.25]));
  const plain = summarize(Uint32Array.from([0, 0, 2, 0, 0, 0]), 2, suns, []);
  near(wires.year, ((0.25 * 0.5 + 0.5 * 0.25) / 2) * 100, 1e-6, "cables");
  near(total.year - plain.total.year, wires.year, 1e-6, "total");
  assert.equal(plain.wires, null);
});

test("los cables van en el GLB como un objeto aparte de los tubos, y vuelven al abrirlo", async () => {
  const [pipe, wire] = [{ points: [[1, 1, 1], [3, 1, 1]], diameter: 0.03, clearance: 0, length: 2, tones: [0, 0.3] }, { points: [[0, 0, 4], [4, 3, 4.2]], diameter: 0.012, length: 5 }];
  const pieces = [{ position: Float32Array.from([0, 0, 1, 4, 0, 1, 4, 3, 1, 0, 3, 1]), index: [0, 1, 2, 0, 2, 3] }, tubesOf([pipe]), tubesOf([{ ...wire, clearance: -wire.diameter / 2, tones: [0, 0] }], null, 6)];
  const groups = [];
  const [position, index] = [[], []];
  pieces.forEach((piece, k) => {
    const [first, from] = [position.length / 3, index.length / 3];
    position.push(...piece.position);
    index.push(...Array.from(piece.index, (v) => v + first));
    groups.push({ name: ["Modelo", TUBES, WIRES][k], triangles: Uint32Array.from({ length: piece.index.length / 3 }, (_, t) => from + t) });
  });
  const model = {
    glb: { json: { images: [] }, bin: new Uint8Array(0) }, parts: [{ textured: false, image: null, firstTriangle: 0, triangles: index.length / 3 }],
    position: Float32Array.from(position), uv: new Float32Array((position.length / 3) * 2), index: Uint32Array.from(index), origin: [10, 20, 5], pipes: [pipe], wires: [wire],
  };
  const blob = writeGlb(model, groups);
  const { json } = readGlb(await blob.arrayBuffer());
  assert.deepEqual(json.nodes.map((n) => n.name), ["Modelo", TUBES, WIRES]);
  assert.deepEqual(json.scenes[0].extras.wires[0].points[1], [14, 23, 9.2]);
  // El eje del tubo va por los puntos del cable.
  near(pieces[2].position.reduce((sum, v, k) => sum + (k % 3 === 2 ? v : 0), 0) / (pieces[2].position.length / 3), 4.1, 1e-4, "altura del eje");
  const opened = readModel(await blob.arrayBuffer());
  const { bare, tubes } = withoutTubes(opened);
  assert.equal(bare.triangles, 2);
  const { model: whole, groups: loose } = rejoined(bare, tubes);
  assert.deepEqual(loose.map((g) => g.name), [TUBES, WIRES]);
  const again = readModel(await writeGlb(whole, [{ name: "Modelo", corners: [[0, bare.index]] }, ...loose]).arrayBuffer());
  assert.deepEqual([again.triangles, again.pipes.length, again.wires.length], [opened.triangles, 1, 1]);
  const { wires: [bigger] } = readGlb(await (await sizedGlb(blob, 1.02)).arrayBuffer()).json.scenes[0].extras;
  near(bigger.points[1][2], 9.2 * 1.02, 1e-6, "altura");
  assert.deepEqual(Object.keys(bigger).sort(), ["diameter", "length", "points"]);
  near(bigger.diameter, 0.012 * 1.02, 1e-9, "grueso");
});
