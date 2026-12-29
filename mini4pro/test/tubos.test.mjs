// Los tubos del techo: encontrarlos en lo que ven las fotos, dejar el techo plano debajo y guardarlos aparte. node --test mini4pro/test/tubos.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { CUT, CUTS, bareRoof, cutsOf, flattenUnder, lineMap, pipesFrom, probesOn, sunFrom, traceLines, tryLines, tubesOf } from "../dense-pipes.js";
import { TUBES, readGlb, readModel, rejoined, withoutTubes, writeGlb } from "../glb.js";
import { sizedGlb } from "../model-size.js";
import { outlinesDxf } from "../roof-outline.js";
import { roofPlan } from "../roof-plan.js";

const near = (a, b, most, what) => assert.ok(Math.abs(a - b) <= most, `${what}: ${a} y debía ser ${b}`);

/** Una serie de números al azar que siempre es la misma. */
const random = (seed) => () => {
  seed = (seed * 16807) % 2147483647;
  return seed / 2147483647;
};
const SUN = [0.5, -0.7];
const across = (angle) => -Math.sin(angle) * SUN[0] + Math.cos(angle) * SUN[1];

/**
 * Los puntos de una línea de `long` metros como los dan `probesOn` y `cutsOf`, vistos por 16 fotos. `roof(at, off)`: el brillo del techo a
 * `at` metros del principio y `off` a su izquierda. `pipe`: {r, gap, lit, dim} o null.
 */
function lineOf({ long, angle = 0.4, from = [2, 3], roof, pipe = null, shadow = true, seed = 7 }) {
  const next = random(seed);
  const tans = Float32Array.from({ length: 16 }, (_, i) => -0.55 + (1.1 * i) / 15);
  const sun = across(angle);
  const fine = 4;
  const spots = [];
  for (let at = 0; at <= long; at += 0.12) {
    const cuts = new Float32Array(16 * CUTS);
    tans.forEach((tan, i) => {
      for (let k = 0; k < CUTS; k += 1) {
        let sum = 0;
        for (let q = 0; q < fine; q += 1) {
          const off = -CUT.across + (k + (q + 0.5) / fine - 0.5) * CUT.step;
          let light = roof(at, off);
          if (pipe) {
            const { r, gap, lit, dim } = pipe;
            const h = r + gap;
            const width = (t) => r / Math.cos(Math.atan(t));
            if (shadow && Math.abs(off + h * sun) < width(sun)) light *= 0.55;
            const x = off + h * tan;
            if (Math.abs(x) < width(tan)) {
              // Hacia dónde mira ese pedazo del tubo, desde arriba, y si le da el sol.
              const turn = Math.asin(x / width(tan)) + Math.atan(tan);
              light = Math.abs(turn - Math.atan(sun)) < Math.PI / 2 ? lit : dim;
            }
          }
          sum += light / fine;
        }
        cuts[i * CUTS + k] = sum + 0.006 * (next() - 0.5);
      }
    });
    const [x, y] = [from[0] + at * Math.cos(angle), from[1] + at * Math.sin(angle)];
    spots.push({ line: 0, x, y, z: 1, angle, rim: false, views: cutsOf(tans, new Float32Array(16).fill(0.008), cuts) });
  }
  return spots;
}

/** Los tubos de unas líneas, con los pasos de dense-pipes-worker.js. */
function found(spots) {
  const { few, runs } = tryLines(spots);
  const sun = few.length ? sunFrom(few) : null;
  return pipesFrom(runs(sun), spots, sun);
}

test("un tubo blanco en un techo blanco se reconoce por su lado oscuro y su sombra, con su largo y su grueso", () => {
  const { pipes, sun } = found(lineOf({ long: 3, roof: () => 0.8, pipe: { r: 0.0125, gap: 0, lit: 0.8, dim: 0.35 } }));
  assert.equal(pipes.length, 1);
  near(pipes[0].length, 3, 0.2, "largo");
  near(pipes[0].diameter, 0.025, 0.01, "grueso");
  // El sol sale de una sola línea: solo se sabe cuánto cae a través de ella.
  near(-Math.sin(0.4) * sun[0] + Math.cos(0.4) * sun[1], across(0.4), 0.25, "sol a través");
  for (const [x, y] of pipes[0].points) near(-(x - 2) * Math.sin(0.4) + (y - 3) * Math.cos(0.4), 0, 0.015, "eje");
});

test("con las líneas repartidas en varios montones salen los mismos tubos", () => {
  const lines = [{ long: 3, roof: () => 0.8, pipe: { r: 0.0125, gap: 0, lit: 0.8, dim: 0.35 } }, { long: 2, roof: () => 0.8, pipe: { r: 0.02, gap: 0, lit: 0.8, dim: 0.35 } }];
  const spots = () => lines.flatMap((line, i) => lineOf(line).map((s) => ({ ...s, line: i, x: s.x + i * 4 })));
  const [whole, split] = [spots(), spots()];
  const parts = [1, 0].map((i) => tryLines(split.filter((s) => s.line === i)));
  const sun = sunFrom(parts.flatMap((part) => part.few).sort((a, b) => a.line - b.line));
  const { pipes } = found(whole);
  assert.equal(pipes.length, 2);
  assert.deepEqual(pipesFrom(parts.flatMap((part) => part.runs(sun)), split, sun).pipes, pipes);
});

test("una grieta, una raya pintada o una sombra quieta no son un tubo", () => {
  const crack = (_, off) => (Math.abs(off) < 0.012 ? 0.3 : 0.8);
  const edge = (_, off) => (off < 0 ? 0.35 : 0.8);
  for (const roof of [crack, edge]) assert.deepEqual(found(lineOf({ long: 3, roof })).pipes, []);
});

test("en un techo manchado también sale, aunque no haya sol", () => {
  const next = random(11);
  const stains = Array.from({ length: 40 }, () => Array.from({ length: 60 }, () => 0.35 + 0.45 * next()));
  const roof = (at, off) => stains[Math.min(39, Math.floor(at / 0.12))][Math.floor((off + 0.16) / 0.0055) % 60];
  const pipe = { r: 0.0175, gap: 0, lit: 0.62, dim: 0.15 };
  const { pipes } = found(lineOf({ long: 3, roof, pipe, shadow: false }));
  assert.equal(pipes.length, 1);
  near(pipes[0].length, 3, 0.4, "largo");
  near(pipes[0].diameter, 0.035, 0.012, "grueso");
  assert.deepEqual(found(lineOf({ long: 3, roof })).pipes, []);
});

test("las costillas de un techo de metal no son tubos", () => {
  const pipe = { r: 0.0125, gap: 0, lit: 0.8, dim: 0.35 };
  const rib = (i) => lineOf({ long: 2, angle: 0, from: [2, 3 + 0.4 * i], roof: () => 0.8, pipe }).map((s) => ({ ...s, line: i }));
  assert.equal(found([rib(0), rib(1)].flat()).pipes.length, 2);
  const { pipes } = found([0, 1, 2, 3, 4].flatMap(rib));
  // Las de las orillas no tienen otra a cada lado.
  assert.ok(pipes.length <= 2, String(pipes.length));
});

test("una línea fina del techo se sigue de punta a punta, y se mira cada 12 cm", () => {
  const [w, h, cell] = [300, 200, 0.01];
  const image = new Float32Array(w * h).fill(0.8);
  for (let x = 30; x < 270; x += 1) for (let y = -1; y <= 1; y += 1) image[(Math.round(60 + x * 0.3) + y) * w + x] = 0.4;
  const lines = traceLines(lineMap(image, w, h), w, h, { high: 0.03, low: 0.012, least: 40 });
  assert.equal(lines.length, 1);
  const [a, b] = [lines[0][0], lines[0].at(-1)].sort((p, q) => p[0] - q[0]);
  near(a[0], 30, 8, "de");
  near(b[0], 270, 8, "a");
  const voxel = 0.02;
  const [W, H] = [150, 100];
  const flat = new Float32Array(W * H).fill(50);
  const bare = bareRoof({ roofs: flat, fill: flat }, W, H, voxel);
  const spots = probesOn(lines, { x0: 0, y0: 0, cell, w, h, z: image }, bare);
  assert.ok(spots.length >= 18 && spots.length <= 24, String(spots.length));
  for (const s of spots) {
    near(s.z, 1, 1e-6, "altura");
    near(Math.abs(Math.tan(s.angle)), 0.3, 0.08, "rumbo");
  }
});

const PIPE = { points: [[1, 1, 1], [2, 1, 1], [3, 1.2, 1]], diameter: 0.03, clearance: 0.01, length: 2.02 };

test("debajo y al lado del tubo el techo queda plano, y lo demás no se toca", () => {
  const [W, H, voxel] = [200, 100, 0.02];
  const flat = new Float32Array(W * H).fill(50);
  const bare = bareRoof({ roofs: flat, fill: flat }, W, H, voxel);
  const position = [];
  // Una loma de 2 cm a lo largo del tubo, un mueble encima y techo lejos.
  for (let x = 1.1; x < 1.9; x += 0.05) for (let y = 0.7; y < 1.3; y += 0.02) position.push(x, y, 1 + 0.02 * Math.exp(-(((y - 1) / 0.06) ** 2)));
  const box = position.length;
  position.push(1.5, 1, 1.4, 1.5, 2, 1.02);
  const mesh = Float32Array.from(position);
  assert.ok(flattenUnder(mesh, [PIPE], bare) > 100);
  for (let i = 0; i < box; i += 3) assert.ok(Math.abs(mesh[i + 2] - 1) < 0.001, `${mesh[i]}, ${mesh[i + 1]}: ${mesh[i + 2]}`);
  near(mesh[box + 2], 1.4, 1e-6, "el mueble");
  near(mesh[box + 5], 1.02, 1e-6, "lo lejos");
});

test("el tubo es una malla cerrada, de su grueso y a su altura", () => {
  const { position, index, shade } = tubesOf([PIPE], SUN);
  assert.equal(shade.length, index.length / 3);
  assert.ok(shade.every((v) => v > 0.2 && v <= 1));
  const edges = new Map();
  for (let t = 0; t < index.length; t += 3) for (let k = 0; k < 3; k += 1) {
    const [a, b] = [index[t + k], index[t + ((k + 1) % 3)]];
    edges.set(`${a},${b}`, (edges.get(`${a},${b}`) ?? 0) + 1);
  }
  for (const [edge, n] of edges) assert.ok(n === 1 && edges.has(edge.split(",").reverse().join()), "borde abierto o al revés " + edge);
  const up = Array.from({ length: position.length / 3 }, (_, i) => position[i * 3 + 2]);
  near(Math.min(...up), 1.01, 0.002, "por debajo");
  near(Math.max(...up), 1.04, 0.002, "por encima");
  // Las caras miran hacia afuera: el volumen sale positivo.
  let volume = 0;
  const at = (i) => [0, 1, 2].map((c) => position[index[i] * 3 + c]);
  for (let t = 0; t < index.length; t += 3) {
    const [a, b, c] = [at(t), at(t + 1), at(t + 2)];
    volume += (a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
  }
  near(volume, 2 * Math.SQRT2 * 0.015 ** 2 * 2.02, 5e-5, "volumen");
});

/** Un techo de dos triángulos y un tubo, en un GLB como el de dense-worker.js. */
function sample() {
  const tube = tubesOf([PIPE]);
  const roof = [0, 0, 1, 4, 0, 1, 4, 3, 1, 0, 3, 1];
  const model = {
    glb: { json: { images: [] }, bin: new Uint8Array(0) }, parts: [{ textured: false, image: null, firstTriangle: 0, triangles: 2 + tube.index.length / 3 }],
    position: Float32Array.from([...roof, ...tube.position]), uv: new Float32Array((roof.length + tube.position.length) / 1.5),
    index: Uint32Array.from([0, 1, 2, 0, 2, 3, ...tube.index.map((v) => v + 4)]), origin: [10, 20, 5], pipes: [PIPE],
  };
  const range = (a, b) => Uint32Array.from({ length: b - a }, (_, i) => a + i);
  return { tube, blob: writeGlb(model, [{ name: "Modelo", triangles: range(0, 2) }, { name: TUBES, triangles: range(2, 2 + tube.index.length / 3) }]) };
}

test("los tubos van en el GLB como un objeto aparte, con su lista, y vuelven al abrirlo", async () => {
  const { tube, blob } = sample();
  const buffer = await blob.arrayBuffer();
  const { json } = readGlb(buffer);
  assert.deepEqual(json.nodes.map((n) => n.name), ["Modelo", TUBES]);
  assert.deepEqual(json.scenes[0].extras.pipes[0].points[0], [11, 21, 6]);
  const model = readModel(buffer);
  model.pipes[0].points.forEach((p, i) => p.forEach((v, k) => near(v + model.origin[k], PIPE.points[i][k] + [10, 20, 5][k], 1e-4, "punto")));
  const { bare, tubes } = withoutTubes(model);
  assert.equal(bare.triangles, 2);
  assert.ok(bare.index.every((v) => v < 4));
  // Después de quitarle un triángulo al techo, los tubos vuelven enteros.
  const { model: whole, groups } = rejoined({ ...bare, index: bare.index.subarray(0, 3) }, tubes);
  const again = readModel(await writeGlb(whole, [{ name: "Modelo", corners: [[0, bare.index.subarray(0, 3)]] }, ...groups]).arrayBuffer());
  assert.equal(again.triangles, 1 + tube.index.length / 3);
  assert.equal(again.pipes.length, 1);
  assert.equal(withoutTubes(again).bare.triangles, 1);
});

test("al corregir el tamaño, los tubos crecen con el modelo", async () => {
  const { blob } = sample();
  const { pipes: [pipe] } = readGlb(await (await sizedGlb(blob, 1.02)).arrayBuffer()).json.scenes[0].extras;
  near(pipe.points[0][0], 11 * 1.02, 1e-6, "punto");
  for (const key of ["diameter", "clearance", "length"]) near(pipe[key], PIPE[key] * 1.02, 1e-9, key);
  // Un modelo sin tubos se queda como estaba.
  assert.deepEqual(withoutTubes({ parts: [{}], index: new Uint32Array(3) }).tubes, null);
});

test("el DXF y el plano en PDF marcan los tubos", async () => {
  const outline = [[0, 0], [4, 0], [4, 3], [0, 3]];
  const plane = { a: 0, b: 0, c: 1 };
  const found = {
    areas: [{ outline, plane, holes: [], size: 12, height: 1, lip: 0 }],
    buildings: [{ outline, up: [1, 1, 1, 1], size: 12, sides: outline.map((a, i) => ({ a, b: outline[(i + 1) % 4], seen: 1 })) }],
  };
  const dxf = outlinesDxf(found, { pipes: [PIPE] });
  assert.equal(dxf.match(/POLYLINE\r\n8\r\nTUBERIA/g).length, 1);
  assert.match(dxf, /T1 D=3\.0cm L=2\.02m/);
  assert.doesNotMatch(outlinesDxf(found), /TUBERIA/);
  const [plain, marked] = await Promise.all([{}, { pipes: [PIPE] }].map((more) => roofPlan({ outlines: { ...found, ...more }, title: "Plano" }).blob.arrayBuffer()));
  assert.ok(marked.byteLength > plain.byteLength);
});
