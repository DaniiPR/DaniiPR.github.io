import assert from "node:assert/strict";
import { test } from "node:test";
import { clockText, daylight, inSun, middleOf, placeFor, sideText, sunAt, sunHours } from "../sun-clock.js";
import { sunPath } from "../shade.js";

const degrees = (v) => (v * 180) / Math.PI;

test("A la hora solar el sol es el mismo de las cuentas de todo el año", () => {
  const place = { latitude: 18.2, longitude: null, zone: null };
  const year = sunPath(18.2);
  for (let month = 0; month < 12; month += 1) {
    // El primero de ese mes en la lista: el minuto sale de probar los mismos que ella.
    const first = year.find((s) => s.month === month);
    let best = Infinity;
    for (let minute = 5; minute < 720; minute += 10) {
      const sun = sunAt(place, middleOf(month), minute);
      best = Math.min(best, Math.hypot(sun.x - first.x, sun.y - first.y, sun.z - first.z));
    }
    assert.ok(best < 1e-9, `mes ${month + 1}: ${best}`);
  }
});

test("Con el reloj de Puerto Rico el sol sale y se pone a la hora de los almanaques", () => {
  const place = placeFor(18.2);
  assert.deepEqual([place.longitude, place.zone], [-66.4, -4]);
  // Los almanaques cuentan desde que asoma el borde: unos 4 minutos antes al salir y 4 después al ponerse.
  for (const [month, rise, set] of [[0, 7 * 60 - 1, 18 * 60 + 12], [5, 5 * 60 + 50, 19 * 60 + 3], [11, 6 * 60 + 49, 17 * 60 + 53]]) {
    const [a, b] = daylight(place, middleOf(month));
    assert.ok(Math.abs(a - 4 - rise) < 5 && Math.abs(b + 4 - set) < 5, `${month + 1}: ${clockText(a)} y ${clockText(b)}`);
    for (const minute of [a, b]) assert.ok(Math.abs(degrees(sunAt(place, middleOf(month), minute).height)) < 0.01);
  }
  // En junio el sol de mediodía de aquí queda al norte; en diciembre, al sur.
  assert.equal(sideText(sunAt(place, middleOf(5), 750)), "norte");
  assert.equal(sideText(sunAt(place, middleOf(11), 733)), "sur");
  assert.equal(sideText(sunAt(place, middleOf(2), 420)), "este");
  assert.equal(sideText(sunAt(place, middleOf(2), 1080)), "oeste");
  assert.deepEqual([clockText(0), clockText(605.4), clockText(719.7), clockText(1005)], ["12:00 a. m.", "10:05 a. m.", "12:00 p. m.", "4:45 p. m."]);
});

test("Fuera de Puerto Rico y sin longitud, la hora es la solar", () => {
  const place = placeFor(40);
  assert.equal(place.zone, null);
  const [rise, set] = daylight(place, 81);
  assert.ok(Math.abs(rise + set - 1440) < 1e-9);
  assert.equal(placeFor(40, -3.7).zone, 0);
});

/** Un techo llano de 10 × 10 m, en celdas de 10 cm, con un muro de 2 m de alto a lo largo de x = 5. */
function wall() {
  const [w, h, cell] = [100, 100, 0.1];
  const z = new Float32Array(w * h).fill(3);
  for (let y = 0; y < h; y += 1) for (let x = 50; x < 52; x += 1) z[y * w + x] = 5;
  return { grid: { w, h, cell }, z };
}

test("La sombra de un muro mide lo que dice la altura del sol", () => {
  const { grid, z } = wall();
  // El sol al este, a 45°: la sombra cae al oeste y mide lo mismo que el muro.
  const sun = { x: Math.SQRT1_2, y: 0, z: Math.SQRT1_2 };
  const row = Uint32Array.from({ length: 100 }, (_, x) => 50 * 100 + x);
  const lit = inSun(grid, z, row, sun);
  const dark = [...lit.keys()].filter((x) => !lit[x]);
  assert.ok(Math.abs(dark.length - 19) <= 2, String(dark.length));
  assert.ok(dark.every((x) => x < 50 && x >= 30));
  // De noche no hay sol; con el sol encima, lo hay en todas.
  assert.ok(inSun(grid, z, row, { x: 0.9, y: 0, z: -0.1 }).every((v) => v === 0));
  assert.ok(inSun(grid, z, row, { x: 0, y: 0, z: 1 }).every((v) => v === 1));
});

test("Pegado al muro se pierde sol solo una parte del día, y lejos ninguna", () => {
  const { grid, z } = wall();
  const place = placeFor(18.2);
  const cells = Uint32Array.of(50 * 100 + 45, 50 * 100 + 56, 50 * 100 + 99);
  const [rise, set] = daylight(place, middleOf(2));
  const [west, east, far] = sunHours(grid, z, cells, place, middleOf(2));
  assert.ok(west < 0.8 * ((set - rise) / 60) && west > 0.4 * ((set - rise) / 60), String(west));
  assert.ok(Math.abs(west - east) < 1.5, `${west} ${east}`);
  assert.ok(far > west + 1, String(far));
});
