// El área que se escoge sobre la nube de puntos. Corre con: node --test mini4pro/test/nube.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { dragged, EVERYTHING, firstBox, handlesOf, keeps, levelsOf, outlineOf, squareMetres } from "../cloud-area.js";
import { dotSize, wallsOf } from "../cloud-pick.js";

const near = (a, b, e = 1e-9) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) <= e, `${a} / ${b}`));
const box = { kind: "box", x: 10, y: 5, z: -3, wide: 8, long: 4, turn: Math.PI / 6 };
const spot = (area, key) => handlesOf(area).find((h) => h.key === key).at;
/** Números al azar que salen siempre iguales. */
function dice(seed) {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

test("una caja da su contorno, su tamaño y lo que queda adentro", () => {
  const outline = outlineOf(box);
  assert.equal(outline.length, 4);
  assert.ok(Math.abs(squareMetres(outline) - 32) < 1e-9);
  const inside = keeps(box);
  assert.ok(inside(10, 5) && inside(13, 6.9) && !inside(13, 3) && !inside(20, 5));
  assert.deepEqual(outlineOf(EVERYTHING), []);
  assert.ok(keeps(EVERYTHING)(1e6, 1e6));
  assert.ok(keeps({ kind: "corners", points: [[0, 0, 0], [1, 0, 0]] })(50, 50), "dos esquinas no dejan nada fuera");
});

test("la esquina o el lado que se arrastra va con el ratón y el de enfrente se queda", () => {
  const other = spot(box, "c0");
  const target = [spot(box, "c2")[0] + 2, spot(box, "c2")[1] + 3];
  const bigger = dragged(box, "c2", target);
  near(spot(bigger, "c2"), [...target, -3]);
  near(spot(bigger, "c0"), other);
  assert.equal(bigger.turn, box.turn);
  // Un lado solo se mueve de frente.
  const side = spot(box, "s0");
  const wider = dragged(box, "s0", [side[0] + Math.cos(box.turn) * 3, side[1] + Math.sin(box.turn) * 3]);
  assert.ok(Math.abs(wider.wide - 11) < 1e-9);
  assert.equal(wider.long, 4);
  near(spot(wider, "s2"), spot(box, "s2"));
  assert.equal(dragged(box, "s0", other).wide, 2, "nunca se voltea");
  near(spot(dragged(box, "move", [1, 2]), "move"), [1, 2, -3]);
  assert.ok(Math.abs(dragged(box, "turn", [10, 20]).turn) < 1e-9);
});

test("la esquina de un contorno se mueve sola y guarda su altura", () => {
  const area = { kind: "corners", points: [[0, 0, 1], [5, 0, 2], [5, 5, 3]] };
  assert.deepEqual(dragged(area, "p1", [6, -1]).points, [[0, 0, 1], [6, -1, 2], [5, 5, 3]]);
  assert.deepEqual(handlesOf(area).map((h) => h.key), ["p0", "p1", "p2"]);
  assert.deepEqual(handlesOf(EVERYTHING), []);
});

test("la primera caja escoge la casa que voló el dron, girada como sus paredes, y no la de al lado", () => {
  // Dos casas a 3 m, con una verja entre ellas y el patio en cuesta, en una calle girada 20 grados.
  const a = (20 * Math.PI) / 180;
  const points = [];
  const put = (u, v, z) => points.push(u * Math.cos(a) - v * Math.sin(a), u * Math.sin(a) + v * Math.cos(a), z);
  const any = dice(5);
  const home = (u, v) => [[-7, 7, -5, 5], [-7, 7, 8, 18]].some(([u0, u1, v0, v1]) => u > u0 && u < u1 && v > v0 && v < v1);
  for (let i = 0; i < 60000; i += 1) {
    const [u, v] = [any() * 60 - 30, any() * 60 - 25];
    // El techo blanco de la casa del medio tiene un punto por cada diez del patio.
    if (!home(u, v)) put(u, v, u * 0.04);
    else if (v > 6 || any() < 0.1) put(u, v, 3);
  }
  for (let v = 5; v < 8; v += 0.02) put(6.9, v, 2.4);
  for (let u = -7; u < 7; u += 0.02) for (const v of [-5, 5]) put(u, v, 3.3);
  for (let v = -5; v < 5; v += 0.02) for (const u of [-7, 7]) put(u, v, 3.3);
  const eyes = [];
  for (let x = -12; x <= 12; x += 4) for (let y = -12; y <= 12; y += 4) eyes.push([x, y, 20]);
  const first = firstBox(new Float64Array(points), eyes);
  assert.ok(Math.hypot(first.x, first.y) < 1, JSON.stringify(first));
  assert.ok(Math.abs(first.turn - a) < 0.04, `giro ${first.turn}`);
  assert.ok(Math.abs(first.wide - 17) < 1.6 && Math.abs(first.long - 13) < 1.6, `${first.wide} x ${first.long}`);
  // Un vuelo sobre un solar vacío también da una caja para empezar.
  const empty = firstBox(new Float64Array(Array.from({ length: 3000 }, (_, i) => (i % 3 === 2 ? 0 : any() * 40 - 20))), eyes);
  assert.ok(empty.kind === "box" && empty.wide >= 8 && empty.long >= 8);
});

test("la palma, los tanques y la gente sobre el techo no le ganan a las paredes al girar la primera caja", () => {
  const a = (4 * Math.PI) / 180;
  const [any, points] = [dice(11), []];
  const put = (u, v, z) => points.push(u * Math.cos(a) - v * Math.sin(a), u * Math.sin(a) + v * Math.cos(a), z);
  for (let i = 0; i < 40000; i += 1) {
    const [u, v] = [any() * 50 - 25, any() * 50 - 25];
    if (Math.abs(u) > 9 || Math.abs(v) > 6) put(u, v, 0);
    else if (any() < 0.25) put(u, v, 3);
  }
  for (let u = -9; u < 9; u += 0.04) for (const v of [-6, 6]) put(u, v, 3.3);
  for (let v = -6; v < 6; v += 0.04) for (const u of [-9, 9]) put(u, v, 3.3);
  // Montones apretados que quedan en fila a 20 grados, no a los 4 de la casa.
  for (const s of [-6, -3, 0, 3, 6]) {
    const [x, y] = [s * Math.cos((20 * Math.PI) / 180), s * Math.sin((20 * Math.PI) / 180)];
    for (let i = 0; i < 600; i += 1) points.push(...[x, y].map((c) => c + (any() + any() + any() - 1.5) * 0.6), 4);
  }
  const eyes = [];
  for (let x = -12; x <= 12; x += 4) for (let y = -12; y <= 12; y += 4) eyes.push([x, y, 20]);
  const { turn } = firstBox(new Float64Array(points), eyes);
  assert.ok(Math.abs(turn - a) < 0.04, `giro ${((turn * 180) / Math.PI).toFixed(0)} grados`);
});

test("las paredes del área y el tamaño de los puntos salen de la nube", () => {
  assert.equal(wallsOf([[0, 0]], -1, 2).faces.length, 0);
  assert.equal(wallsOf([[0, 0], [1, 0]], -1, 2).faces.length, 18);
  assert.equal(wallsOf([[0, 0], [1, 0], [1, 1]], -1, 2).faces.length, 3 * 18);
  const every = (step) => {
    const out = [];
    for (let x = 0; x < 20; x += step) for (let y = 0; y < 20; y += step) out.push(x, y, x / 10);
    return out;
  };
  assert.ok(dotSize(every(0.1)) >= 0.06 && dotSize(every(0.1)) < dotSize(every(0.6)) && dotSize(every(0.6)) <= 0.25);
  const { ground, low, high } = levelsOf(every(0.1));
  assert.ok(low < ground && ground < 0.4 && high > 1.8);
});
