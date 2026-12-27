// Medir sobre el modelo y los archivos que salen: el plano en PDF y los GeoTIFF. Corre con: node --test mini4pro/test/medir.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { inflateSync } from "node:zlib";
import { areaOf3d, crossed, lineOf, planeOf, volumeOf } from "../roof-measure.js";
import { geoTiff } from "../geotiff.js";
import { createPdf, textWidth } from "../pdf.js";
import { lengthText, paperFor, roomiest, roofPlan } from "../roof-plan.js";
import { contoursOf, reliefOf, shores, waterOf } from "../roof-relief.js";

const near = (a, b, most, what) => assert.ok(Math.abs(a - b) <= most, `${what}: ${a} y debía ser ${b}`);

test("una línea dice lo que mide en planta, por la pendiente y lo que sube", () => {
  const { flat, sloped, rise } = lineOf([[0, 0, 0], [3, 0, 4], [3, 5, 4]]);
  assert.deepEqual([flat, sloped, rise], [8, 10, 4]);
  assert.deepEqual(lineOf([[1, 1, 1]]), { flat: 0, sloped: 0, rise: 0 });
});

test("un área inclinada mide más por la pendiente que en planta", () => {
  const square = [[0, 0, 0], [4, 0, 3], [4, 5, 3], [0, 5, 0]];
  const { flat, sloped, around, plane } = areaOf3d(square);
  near(flat, 20, 1e-9, "planta");
  near(sloped, 25, 1e-9, "pendiente");
  near(around, 20, 1e-9, "alrededor");
  near(plane.a, 0.75, 1e-9, "plano");
  assert.deepEqual(planeOf([[0, 0, 2], [1, 1, 2], [2, 2, 2]]), { a: 0, b: 0, c: 2 });
  assert.ok(!crossed(square) && crossed([square[0], square[2], square[1], square[3]]));
});

test("el volumen es lo que sobresale del plano de su orilla, y lo que se hunde", () => {
  const [w, h, cell] = [200, 200, 0.05];
  // Un techo inclinado con una caja de 2 × 1 × 0.5 m encima y un hueco de 1 × 1 × 0.2.
  const z = Float32Array.from({ length: w * h }, (_, i) => {
    const [x, y] = [((i % w) + 0.5) * cell, (Math.floor(i / w) + 0.5) * cell];
    return 3 + 0.05 * x + (x > 2 && x < 4 && y > 2 && y < 3 ? 0.5 : 0) - (x > 6 && x < 7 && y > 6 && y < 7 ? 0.2 : 0);
  });
  const at = (x, y) => [x, y, 3 + 0.05 * x];
  const got = volumeOf({ w, h, cell, x0: 0, y0: 0, z }, [at(1, 1), at(9, 1), at(9, 9), at(1, 9)]);
  near(got.over, 1, 0.01, "sobresale");
  near(got.under, 0.2, 0.01, "se hunde");
  near(got.high, 0.5, 1e-4, "alto");
  assert.equal(got.seen, 1);
});

/** Lee lo justo de un TIFF para saber si quedó bien. */
async function readTiff(blob) {
  const view = new DataView(await blob.arrayBuffer());
  assert.equal(view.getUint16(0, true), 0x4949);
  const start = view.getUint32(4, true);
  const get = { 2: (o) => view.getUint8(o), 3: (o) => view.getUint16(o, true), 4: (o) => view.getUint32(o, true), 12: (o) => view.getFloat64(o, true) };
  const size = { 2: 1, 3: 2, 4: 4, 12: 8 };
  const tags = {};
  let last = 0;
  for (let k = 0; k < view.getUint16(start, true); k += 1) {
    const at = start + 2 + k * 12;
    const [id, type, n] = [view.getUint16(at, true), view.getUint16(at + 2, true), view.getUint32(at + 4, true)];
    assert.ok(id > last, "las etiquetas van en orden");
    last = id;
    const from = n * size[type] > 4 ? view.getUint32(at + 8, true) : at + 8;
    tags[id] = Array.from({ length: n }, (_, i) => get[type](from + i * size[type]));
  }
  const strips = tags[273].map((from, i) => inflateSync(new Uint8Array(view.buffer, from, tags[279][i])));
  return { tags, bytes: Buffer.concat(strips) };
}

test("los GeoTIFF guardan las alturas, los colores y su sitio", async () => {
  const [width, height] = [70, 150];
  const heights = Float32Array.from({ length: width * height }, (_, i) => (i % 11 ? i / 100 : NaN));
  const place = { west: -66.5, north: 18.25, across: 1e-7, down: 1.1e-7, degrees: true };
  const dem = await readTiff(await geoTiff({ width, height, data: heights, place, about: "Alturas" }));
  const back = new Float32Array(dem.bytes.buffer.slice(dem.bytes.byteOffset, dem.bytes.byteOffset + dem.bytes.length));
  assert.deepEqual(back, heights);
  assert.deepEqual(dem.tags[33922], [0, 0, 0, -66.5, 18.25, 0]);
  assert.deepEqual(dem.tags[33550], [1e-7, 1.1e-7, 0]);
  assert.ok(dem.tags[34735].join().includes("2048,0,1,4326"));
  assert.equal(String.fromCharCode(...dem.tags[270]), "Alturas\0");
  const color = Uint8Array.from({ length: width * height * 4 }, (_, i) => (i * 37) % 256);
  const photo = await readTiff(await geoTiff({ width, height, data: color, place: { west: 0, north: 0, across: 0.01, down: 0.01 } }));
  const undone = Uint8Array.from(photo.bytes);
  for (let y = 0; y < height; y += 1) for (let i = y * width * 4 + 4; i < (y + 1) * width * 4; i += 1) undone[i] += undone[i - 4];
  assert.deepEqual(undone, color);
  assert.ok(photo.tags[34735].join().includes("3072,0,1,32767"));
});

test("el PDF dice bien dónde empieza cada cosa", async () => {
  const pdf = createPdf();
  const page = pdf.page(200, 100);
  page.line([[10, 10], [50, 10], [50, 40]], { color: "#ff0000", closed: true });
  page.image(new Uint8Array([255, 216, 255, 217]), [1, 1], [0, 0, 10, 10]);
  page.text("Área (1) ñ", [20, 20], { halo: "#ffffff" });
  pdf.page(50, 50).text("2", [5, 5]);
  const bytes = Buffer.from(await pdf.save("Año").arrayBuffer());
  const text = bytes.toString("latin1");
  const table = Number(text.match(/startxref\n(\d+)/)[1]);
  assert.equal(text.slice(table, table + 4), "xref");
  const offsets = [...text.slice(table).matchAll(/(\d{10}) 00000 n/g)].map((m) => Number(m[1]));
  offsets.forEach((o, i) => assert.ok(text.slice(o).startsWith(`${i + 1} 0 obj`), `el objeto ${i + 1}`));
  assert.ok(text.includes("(\\301rea \\(1\\) \\361)"));
  assert.ok(textWidth("ii", 10) < textWidth("WW", 10));
});

test("los largos se escriben en metros o en pies y pulgadas", () => {
  assert.equal(lengthText(12.345), "12.35 m");
  assert.equal(lengthText(3.048, true), `10'-0"`);
  assert.equal(lengthText(3.6449, true), `11'-11 1/2"`);
  assert.equal(lengthText(3.657, true), `12'-0"`);
  assert.equal(lengthText(0.0127, true), `0'-0 1/2"`);
});

test("la escala es la más grande en que cabe el techo", () => {
  const small = paperFor([0, 0, 12, 9]);
  assert.deepEqual([small.name, small.scale], ["carta", 75]);
  for (const [w, h] of [[12, 9], [9, 30], [45, 38], [140, 90]]) {
    const { scale, map } = paperFor([0, 0, w, h]);
    assert.ok((w * 1000) / scale <= map[0] && (h * 1000) / scale <= map[1], `${w} × ${h}`);
  }
});

test("el nombre de un área cae adentro, lejos de los equipos", () => {
  const outline = [[0, 0], [10, 0], [10, 2], [2, 2], [2, 10], [0, 10]];
  const [x, y] = roomiest({ outline, holes: [{ outline: [[0.2, 0.2], [1.8, 0.2], [1.8, 1.8], [0.2, 1.8]] }] });
  assert.ok((x > 2 && y < 2) || (x < 2 && y > 2), `${x}, ${y}`);
});

test("el plano trae dos hojas, con las medidas y con el agua", async () => {
  const cell = 0.05;
  const [w, h] = [260, 180];
  const z = Float32Array.from({ length: w * h }, (_, i) => {
    const [x, y] = [((i % w) + 0.5) * cell - 1, (Math.floor(i / w) + 0.5) * cell - 1];
    if (x < 0 || y < 0 || x > 10.4 || y > 6.4) return NaN;
    if (x < 0.2 || y < 0.2 || x > 10.2 || y > 6.2) return 3.4;
    return 3 + x * 0.01 - 0.04 * Math.exp(-((x - 7) ** 2 + (y - 3) ** 2) / 0.32);
  });
  const outline = [[0.2, 0.2], [10.2, 0.2], [10.2, 6.2], [0.2, 6.2]];
  const edge = [[0, 0], [10.4, 0], [10.4, 6.4], [0, 6.4]];
  const outlines = {
    areas: [{ outline, holes: [], plane: { a: 0.01, b: 0, c: 3 }, height: 3, lip: 0.4, size: 60 }],
    buildings: [{ outline: edge, size: 66.6, sides: edge.map((a, i) => ({ a, b: edge[(i + 1) % 4], seen: i ? 1 : 0 })) }],
  };
  const relief = reliefOf({ w, h, cell, x0: -1, y0: -1, z }, outlines);
  const water = waterOf(relief, outlines.areas);
  const { blob, scale, pages } = roofPlan({ outlines, relief: { contours: contoursOf(relief), water, shores: shores(relief, water.depth) }, title: "Casa", notes: ["Escala del GPS."] });
  assert.equal(pages, 2);
  assert.equal(scale, 75);
  const text = Buffer.from(await blob.arrayBuffer()).toString("latin1");
  assert.ok(text.includes("/Count 2") && text.includes("(10.40 m)") && text.includes("(6.00 m)") && text.includes("(1. "));
  const feet = Buffer.from(await roofPlan({ outlines, title: "Casa", feet: true }).blob.arrayBuffer()).toString("latin1");
  assert.ok(feet.includes(`(34'-1 1/2")`) && feet.includes("/Count 1"));
});
