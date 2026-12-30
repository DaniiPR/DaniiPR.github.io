import test from "node:test";
import assert from "node:assert/strict";
import { around, boundsOf, columnsOf, cropped, enoughFor, halved, pinholes, placed, screenCamera } from "../splat-job.js";
import { HIDDEN, STRIDE, frameOf, hideFog, hideOutside, readPly } from "../splat-ply.js";
import { gaussiansToPly } from "../vendor/splatjs/io/ply.js";

/** Una cámara a 10 m de alto que mira hacia abajo, con el norte arriba en la foto. */
const down = (x, y) => ({ R: [1, 0, 0, 0, -1, 0, 0, 0, -1], C: [x, y, 10] });
const camera = { lens: [1000, 1010, 740, 0.06, -0.05, 0, 0], size: [2000, 1500] };

test("las fotos entran al tamaño que cabe y con el mismo ángulo de vista", () => {
  const small = pinholes([down(0, 0), down(3, 0)], [camera, camera]);
  assert.deepEqual([small[0].w, small[0].h, small[0].f], [1536, 1152, 768]);
  const many = pinholes(Array(100).fill(down(0, 0)), Array(100).fill(camera), 1e7);
  const pixels = many.reduce((sum, { w, h }) => sum + w * h, 0);
  assert.ok(pixels <= 1.01e7 && pixels > 0.45e7, String(pixels));
  // Así pasa de la tarjeta a su sitio sin copias.
  assert.equal(many[0].w % 128, 0);
  assert.equal(many[0].h % 2, 0);
  assert.ok(Math.abs(many[0].f / many[0].w - 0.5) < 1e-9);
  // Una captura chica no se agranda.
  assert.equal(pinholes([down(0, 0)], [{ ...camera, size: [1280, 720] }])[0].w, 1280);
});

test("cada punto cae donde se ve", () => {
  const cams = pinholes([down(0, 0), down(100, 0)], [camera, camera]);
  const [u, v] = placed(cams[0], [1, 2, 0]);
  assert.ok(Math.abs(u - 844.8) < 1e-6 && Math.abs(v - 422.4) < 1e-6, u + " " + v);
  assert.equal(placed(cams[0], [1, 2, 11]), null);
  assert.equal(placed(cams[1], [1, 2, 0]), null);
  // A mitad de tamaño cae en el mismo sitio de la foto.
  const [x, y] = placed(halved(cams)[0], [1, 2, 0]);
  assert.ok(Math.abs(x - u / 2) < 1e-9 && Math.abs(y - v / 2) < 1e-9);
});

/** Una casa de 6 x 4 m y 3 de alto, con el suelo alrededor. */
const HOUSE = [[-3, -2], [3, -2], [3, 2], [-3, 2]];
const CLOUD = Array.from({ length: 41 * 41 }, (_, i) => [(i % 41) - 20, Math.floor(i / 41) - 20]).flatMap(([x, y]) => [x / 2, y / 2, Math.abs(x) < 6 && Math.abs(y) < 4 ? 3 : 0]);

/** Hasta dónde suben en (x, y) las columnas cuyas caras son `faces`. */
function topAt(faces, x, y) {
  let top = -Infinity;
  for (let i = 0; i < faces.length; i += 18) {
    const at = (k) => Array.from({ length: 6 }, (_, p) => faces[i + p * 3 + k]);
    const [xs, ys, zs] = [at(0), at(1), at(2)];
    if (Math.max(...zs) === Math.min(...zs) && Math.min(...xs) <= x && x <= Math.max(...xs) && Math.min(...ys) <= y && y <= Math.max(...ys)) top = Math.max(top, zs[0]);
  }
  return top;
}

test("lo más alto es una antena y no un error que flota solo", () => {
  const top = (extra) => boundsOf(HOUSE, [...CLOUD, ...extra]).at(-1)[2];
  const roof = top([]);
  assert.ok(Math.abs(top([0, 0, 9]) - roof) < 1e-6);
  const mast = [0, 0, 4.6, 0, 0.1, 5.2, 0.1, 0, 5.4];
  assert.ok(Math.abs(top([...mast, 1, 1, 12]) - 5.9) < 1e-6, String(top(mast)));
  assert.ok(Math.abs(topAt(columnsOf(HOUSE, [...CLOUD, ...mast]).faces, 0.1, 0.1) - 5.8) < 1e-5);
});

test("un área chica lleva menos gotas", () => {
  const square = (side) => [[0, 0], [side, 0], [side, side], [0, side]];
  assert.equal(enoughFor(square(10), 600000), 300000);
  assert.equal(enoughFor(square(20), 600000), Math.round((600000 * 400) / 550));
  assert.equal(enoughFor(square(40).reverse(), 600000), 600000);
});

test("las columnas suben en cada sitio solo hasta lo que hay ahí", () => {
  const yard = [[-6, -6], [6, -6], [6, 6], [-6, 6]];
  // El techo, liso: solo se le ven puntos en la orilla.
  const cloud = CLOUD.filter((_, i) => { const [x, y] = CLOUD.slice(i - (i % 3)); return !(Math.abs(x) < 2 && Math.abs(y) < 1); });
  const { faces, tips } = columnsOf(yard, cloud);
  assert.ok(Math.abs(topAt(faces, 0.1, 0.1) - 3.4) < 1e-5 && Math.abs(topAt(faces, 2.6, -1.6) - 3.4) < 1e-5, topAt(faces, 0.1, 0.1) + " " + topAt(faces, 2.6, -1.6));
  assert.ok(Math.abs(topAt(faces, 5.1, 5.1) - 0.4) < 1e-5, String(topAt(faces, 5.1, 5.1)));
  assert.equal(topAt(faces, 9, 0), -Infinity);
  // Las puntas encierran todas las caras: con ellas se recorta la foto.
  for (const k of [0, 1, 2]) {
    const all = Array.from(faces).filter((_, i) => i % 3 === k);
    const some = tips.map((p) => p[k]);
    assert.ok(Math.abs(Math.min(...all) - Math.min(...some)) < 1e-5 && Math.abs(Math.max(...all) - Math.max(...some)) < 1e-5);
  }
  assert.equal(columnsOf([[90, 90], [91, 90], [91, 91]], CLOUD).faces.length, 0);
});

test("con un área escogida, de cada foto entra solo el pedazo donde se ve, a más tamaño", () => {
  const spots = boundsOf(HOUSE, CLOUD);
  assert.equal(spots.length, 8);
  assert.deepEqual([Math.min(...spots.map((p) => p[2])), Math.max(...spots.map((p) => p[2]))], [-0.3, 3.5]);
  assert.deepEqual(around(spots), { center: [0, 0, 1.6], radius: Math.hypot(3, 2) });
  const real = { ...camera, by: 2 };
  const [over, away, inside] = cropped([down(0, 0), down(60, 0), { R: [1, 0, 0, 0, 0, -1, 0, 1, 0], C: [0, 0, 1] }], [real, real, real], spots);
  // La que no la ve no entra, y la que tiene parte detrás entra completa.
  assert.equal(away, null);
  const [whole] = pinholes([down(0, 0)], [real]);
  assert.ok(Math.abs(inside.w / inside.f - whole.w / whole.f) < 0.1, String(inside.w / inside.f));
  for (const p of spots) assert.ok(placed(over, p), "fuera: " + p);
  assert.ok(over.f > 1.05 * whole.f && over.f <= 2000, String(over.f));
  assert.ok(over.w % 128 === 0 && over.h % 2 === 0);
  // El mismo punto cae en el mismo sitio de la foto.
  const [a, b] = [placed(over, [1, 1, 2]), placed(whole, [1, 1, 2])];
  assert.ok(Math.abs((a[0] - over.cx) / over.f - (b[0] - whole.cx) / whole.f) < 1e-9);
  // Muchas fotos se reparten la memoria.
  const many = cropped(Array(100).fill(down(0, 0)), Array(100).fill(real), spots, 1e7);
  assert.ok(many.reduce((sum, { w, h }) => sum + w * h, 0) <= 1.1e7);
});

test("lo que queda fuera del área se esconde", () => {
  // [x, y, z, largo, giro en planta, si se queda]
  const drops = [
    [0, 0, 0, 0.1, 0, true],
    [5, 0, 0, 0.1, 0, false],
    [2.9, -1.9, 0, 0.1, 0, true],
    // Alargadas junto a la orilla del este: la que la cruza se sale, la que va a lo largo no.
    [2.5, 0, 0, 0.5, 0, false],
    [2.5, 0, 0, 0.5, Math.PI / 2, true],
    // Muy por debajo del suelo, y sobre el techo: una niebla y una antena fina.
    [0, 0, -4, 0.1, 0, false],
    [0, 0, 8, 0.4, 0, false],
    [0, 0, 8, 0.1, 0, true],
  ];
  const data = Float32Array.from(drops.flatMap(([x, y, z, size, turn]) => [x, y, z, Math.log(size), -5, -5, Math.cos(turn / 2), 0, 0, Math.sin(turn / 2), ...Array(STRIDE - 10).fill(0)]));
  assert.equal(hideOutside(data, drops.length, HOUSE, { low: -0.3, top: () => 3.4 }), 4);
  assert.deepEqual(drops.map((_, i) => data[i * STRIDE + 13] !== HIDDEN), drops.map((d) => d[5]));
});

test("mientras aprende se quita lo que flota debajo y encima de la casa, y no lo de alrededor", () => {
  const mast = [-1, 0, 5, -1, 0.1, 5.5, -1.1, 0, 5.8];
  const space = columnsOf(HOUSE, [...CLOUD, ...mast]);
  // [x, y, z, si flota, si está parada]. Miden 0.5 m a lo largo y casi nada a lo ancho.
  const drops = [[0, 0, 0], [0, 0, -1], [1, 1, -3, true], [8, 0, -3], [2, 0, 5, true], [-1, 0, 5], [8, 0, 5], [2, 0, 3], [2, 0, 3, true, true], [2, 0, 1, false, true]];
  const data = Float32Array.from(drops.flatMap(([x, y, z, , up]) => [x, y, z, Math.log(0.5), -5, -5, ...(up ? [Math.SQRT1_2, 0, Math.SQRT1_2, 0] : [1, 0, 0, 0]), ...Array(STRIDE - 10).fill(0)]));
  assert.equal(hideFog(data, drops.length, HOUSE, space), 7);
  assert.deepEqual(drops.map((_, i) => data[i * STRIDE + 13] === HIDDEN), drops.map((d) => Boolean(d[3])));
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
