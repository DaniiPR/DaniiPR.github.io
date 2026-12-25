// Las coordenadas de topografía: los mismos números que GeodesyTest.kt de la app.
// Correr con: node --test mini4pro/test/geodesy.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { COORDINATE_SYSTEMS, Geodesy, US_FOOT, coordinateSystem } from "../geodesy.js";

/** Sacados de PROJ 9.8.1 (EPSG:32161, el mismo en pies de agrimensura, EPSG:26919 y EPSG:26920): [norte, este]. */
const REFERENCE = [
  ["Rincón", [18.3402, -67.2499], { pr_m: [256293.168546, 113689.525395], pr_ft: [840855.170472, 372996.384566], utm19: [2028713.536083, 684934.876644], utm20: [2033075.510715, 50632.303675] }],
  ["Ponce", [18.0110789, -66.6140616], { pr_m: [219682.412434, 180861.147521], pr_ft: [720741.381461, 593375.281491], utm19: [1993038.327319, 752625.371138], utm20: [1995147.551318, 117223.154674] }],
  ["San Juan", [18.4655394, -66.1057355], { pr_m: [270004.855572, 234602.118769], pr_ft: [885840.930322, 769690.451328], utm19: [2044139.16222, 805685.003934], utm20: [2044510.197867, 171962.941561] }],
  ["Vieques", [18.1262854, -65.4401], { pr_m: [232709.199777, 305112.260517], pr_ft: [763480.0996, 1001022.474713], utm19: [2007802.358687, 876788.02217], utm20: [2005868.579174, 241805.745134] }],
  ["Mona", [18.0866, -67.8893], { pr_m: [228644.39638, 45883.371438], pr_ft: [750144.157124, 150535.694458], utm19: [2000120.367827, 617530.067249], utm20: [2006638.116614, -17851.757481] }],
  ["Culebra", [18.3161111, -65.2869444], { pr_m: [253813.825752, 321188.73854], pr_ft: [832720.859989, 1053766.719694], utm19: [2029161.058713, 892589.511481], utm20: [2026675.999689, 258281.252355] }],
];

const near = (actual, expected, tolerance, text) => assert.ok(Math.abs(actual - expected) <= tolerance, `${text}: ${actual} y no ${expected}`);

test("los mismos números que PROJ, a menos de una milésima de milímetro, de ida y de vuelta", () => {
  for (const [name, position, systems] of REFERENCE) {
    for (const [key, [north, east]] of Object.entries(systems)) {
      const at = Geodesy.toSystem(key, position);
      near(at.north, north, 1e-6, `${name} ${key} norte`);
      near(at.east, east, 1e-6, `${name} ${key} este`);
      const back = Geodesy.fromSystem(key, north, east);
      near(back[0], position[0], 1e-11, `${name} ${key} latitud`);
      near(back[1], position[1], 1e-11, `${name} ${key} longitud`);
    }
  }
});

test("el origen del State Plane cae en 200 000 justos", () => {
  const at = Geodesy.toSystem("pr_m", [17 + 50 / 60, -(66 + 26 / 60)]);
  near(at.north, 200000, 1e-6, "norte");
  near(at.east, 200000, 1e-6, "este");
});

test("ida y vuelta por todo Puerto Rico e Islas Vírgenes sin perder ni una centésima de milímetro", () => {
  for (const { key } of COORDINATE_SYSTEMS) {
    for (let latitude = 17.6; latitude < 18.75; latitude += 0.115) {
      for (let longitude = -68; longitude < -64.3; longitude += 0.37) {
        const { north, east } = Geodesy.toSystem(key, [latitude, longitude]);
        const back = Geodesy.fromSystem(key, north, east);
        near(back[0], latitude, 1e-10, `${key} latitud`);
        near(back[1], longitude, 1e-10, `${key} longitud`);
      }
    }
  }
});

test("los pies son los de agrimensura, no los internacionales", () => {
  assert.equal(US_FOOT, 1200 / 3937);
  const meters = Geodesy.toSystem("pr_m", [18.4655394, -66.1057355]);
  const feet = Geodesy.toSystem("pr_ft", [18.4655394, -66.1057355]);
  near((feet.east * 1200) / 3937, meters.east, 1e-9, "este");
  // Con el pie internacional este punto quedaría a medio metro.
  assert.ok(Math.abs(feet.east * 0.3048 - meters.east) > 0.4);
});

test("en latitud y longitud no se toca nada", () => {
  assert.deepEqual(Geodesy.toSystem("geo", [18.2, -66.5]), { north: 18.2, east: -66.5 });
  assert.deepEqual(Geodesy.fromSystem("geo", 18.2, -66.5), [18.2, -66.5]);
  assert.equal(coordinateSystem("otro").key, "geo");
});
