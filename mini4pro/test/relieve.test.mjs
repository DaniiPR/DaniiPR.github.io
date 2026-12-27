// El relieve del techo, sus curvas de nivel y el agua. Corre con: node --test mini4pro/test/relieve.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { outlinesDxf } from "../roof-outline.js";
import { contoursOf, fallOf, levelLines, reliefOf, shores, spans, stepFor, waterOf } from "../roof-relief.js";

const near = (a, b, most, what) => assert.ok(Math.abs(a - b) <= most, `${what}: ${a} y debía ser ${b}`);

/** Un techo de 10 × 6 m que baja 1 % hacia el oeste, con pretil de 30 cm (o sin él al oeste) y un bajío redondo de 4 cm. */
function roof({ parapet = true, open = false, noise = 0, dip = [2, 0] } = {}) {
  const cell = 0.025;
  const [x0, y0] = [-6, -4];
  const [w, h] = [Math.round(12 / cell), Math.round(8 / cell)];
  let s = 7;
  const any = () => (s = (s * 16807) % 2147483647) / 2147483647 - 0.5;
  const z = new Float32Array(w * h).fill(NaN);
  for (let i = 0; i < z.length; i += 1) {
    const [x, y] = [x0 + ((i % w) + 0.5) * cell, y0 + (Math.floor(i / w) + 0.5) * cell];
    if (Math.abs(x) > 5.2 || Math.abs(y) > 3.2) continue;
    const wall = Math.abs(x) > 5 || Math.abs(y) > 3;
    if (wall && parapet && !(open && x < -5)) z[i] = 3.4;
    else if (!wall || open) z[i] = 3 + x * 0.01 - 0.04 * Math.exp(-((x - dip[0]) ** 2 + (y - dip[1]) ** 2) / (2 * 0.4 ** 2)) + any() * noise;
  }
  const outline = [[-5, -3], [5, -3], [5, 3], [-5, 3]];
  const areas = [{ outline, holes: [], plane: { a: 0.01, b: 0, c: 3 }, height: 3, lip: parapet ? 0.4 : 0 }];
  const buildings = [{ outline: open ? [[-5, -3.2], [5.2, -3.2], [5.2, 3.2], [-5, 3.2]] : [[-5.2, -3.2], [5.2, -3.2], [5.2, 3.2], [-5.2, 3.2]] }];
  return { grid: { w, h, cell, x0, y0, z }, areas, buildings };
}

test("el agua se queda en un bajío, aunque el desagüe esté en lo más bajo", () => {
  const { grid, areas, buildings } = roof({ noise: 0.012 });
  const relief = reliefOf(grid, { areas, buildings });
  const water = waterOf(relief, areas);
  assert.equal(water.drains.length, 1);
  assert.ok(water.drains[0].supposed && water.drains[0].at[0] < -4.7, JSON.stringify(water.drains));
  assert.equal(water.ponds.length, 1, JSON.stringify(water.ponds));
  const [pond] = water.ponds;
  near(pond.at[0], 1.9, 0.25, "dónde");
  near(pond.at[1], 0, 0.2, "dónde");
  // Con 1 % de pendiente se llena hasta el borde de abajo, no los 4 cm enteros.
  assert.ok(pond.deep > 0.026 && pond.deep < 0.036, `hondo ${pond.deep}`);
  assert.ok(pond.sure && pond.litres > 6 && pond.litres < 25, JSON.stringify(pond));
  assert.ok(shores(relief, water.depth).some((l) => l.closed));
});

test("un desagüe en el bajío lo vacía, y uno solo lejos deja el resto lleno hasta su altura", () => {
  const { grid, areas, buildings } = roof();
  const relief = reliefOf(grid, { areas, buildings });
  const dry = waterOf(relief, areas, { drains: [[2, 0], [-4.9, 0]] });
  assert.equal(dry.ponds.length, 0, JSON.stringify(dry.ponds));
  assert.ok(dry.drains.every((d) => !d.supposed));
  // El único desagüe está arriba: todo lo que queda más bajo es un charco.
  const [big] = waterOf(relief, areas, { drains: [[4.8, 2]] }).ponds;
  near(big.deep, 0.098, 0.01, "hondo");
  assert.ok(big.size > 50, `${big.size}`);
  // Uno marcado fuera del techo no cuenta.
  assert.ok(waterOf(relief, areas, { drains: [[30, 30]] }).drains[0].supposed);
});

test("un techo que baja hacia dos lados lleva dos desagües supuestos, uno en cada bajo", () => {
  const { grid, areas, buildings } = roof({ dip: [40, 0] });
  // Una loma en el medio: a cada lado se juntarían 7 cm, aunque el otro se vacíe.
  grid.z = grid.z.map((v, i) => (v < 3.3 ? 3.07 - 0.014 * Math.abs(grid.x0 + ((i % grid.w) + 0.5) * grid.cell) : v));
  areas[0].plane = { a: 0, b: 0, c: 3.035 };
  const { drains, ponds } = waterOf(reliefOf(grid, { areas, buildings }), areas);
  assert.equal(drains.length, 2, JSON.stringify(drains));
  assert.ok(drains.every((d) => d.supposed && Math.abs(d.at[0]) > 4.7) && drains[0].at[0] * drains[1].at[0] < 0, JSON.stringify(drains));
  assert.equal(ponds.length, 0, JSON.stringify(ponds));
});

test("sin desagüe marcado se supone solo por un pretil que dé afuera", () => {
  // Dos techos con un pretil entre ellos, y cada uno baja hacia ese pretil: por ahí no se puede sacar el agua.
  const [cell, w, h, x0, y0] = [0.05, 460, 200, -11.5, -5];
  const build = (thick) => {
    const z = new Float32Array(w * h).fill(NaN);
    for (let i = 0; i < z.length; i += 1) {
      const [x, y] = [x0 + ((i % w) + 0.5) * cell, y0 + (Math.floor(i / w) + 0.5) * cell];
      if (Math.abs(x) > 10 + thick || Math.abs(y) > 3 + thick) continue;
      z[i] = Math.abs(x) > 10 || Math.abs(y) > 3 || Math.abs(x) < 0.1 ? 3.6 : 3 + 0.01 * Math.abs(x) + (x > 0 ? 0.1 : 0);
    }
    const area = (a, b, slope, c) => ({ outline: [[a, -3], [b, -3], [b, 3], [a, 3]], holes: [], plane: { a: slope, b: 0, c }, height: c, lip: 0.5 });
    const areas = [area(-10, -0.1, -0.01, 3), area(0.1, 10, 0.01, 3.1)];
    const buildings = [{ outline: [[-10 - thick, -3 - thick], [10 + thick, -3 - thick], [10 + thick, 3 + thick], [-10 - thick, 3 + thick]] }];
    return waterOf(reliefOf({ w, h, cell, x0, y0, z }, { areas, buildings }), areas);
  };
  const thin = build(0.2);
  assert.equal(thin.drains.length, 2);
  assert.deepEqual(thin.unknown, []);
  for (const d of thin.drains) assert.ok(d.supposed && Math.abs(d.at[1]) > 2.9 && Math.abs(d.at[0]) < 1, JSON.stringify(d));
  // Con un pretil de 1 m no llega ningún tubo: no se supone nada, y se dice.
  const wide = build(1);
  assert.equal(wide.drains.length, 0);
  assert.deepEqual([...wide.unknown].sort(), [0, 1]);
  assert.equal(wide.ponds.length, 0);
});

test("un desagüe pegado al pretil recibe el agua, aunque ahí la malla suba en curva", () => {
  const { grid, areas, buildings } = roof({ dip: [40, 0] });
  // La curva: 3 cm al pie del pretil, que se acaban a unos 30 cm de él.
  grid.z = grid.z.map((v, i) => {
    const [x, y] = [grid.x0 + ((i % grid.w) + 0.5) * grid.cell, grid.y0 + (Math.floor(i / grid.w) + 0.5) * grid.cell];
    return v < 3.3 ? v + 0.03 * Math.exp(-(Math.min(5 - Math.abs(x), 3 - Math.abs(y)) ** 2) / 0.02) : v;
  });
  const relief = reliefOf(grid, { areas, buildings });
  const low = waterOf(relief, areas, { drains: [[-4.97, 0.5]] });
  assert.equal(low.ponds.length, 0, JSON.stringify(low.ponds));
  near(low.drains[0].z, 2.95, 0.006, "la boca");
  // Puesto donde el techo está más alto, no baja con él: el resto se queda lleno hasta el piso que tiene al lado.
  const [pond] = waterOf(relief, areas, { drains: [[4.97, 0.5]] }).ponds;
  near(pond.deep, 0.095, 0.006, "hondo");
});

test("un bordillo bajo dentro del área aguanta el agua, menos por donde está abierto", () => {
  // Sin pretil: a los 10 × 6 m los rodea un bordillo de 5 cm de alto y 20 de ancho, y el contorno del área va por fuera de él.
  const build = (gap) => {
    const { grid, buildings } = roof({ parapet: false, open: true, dip: [40, 0], noise: 0.006 });
    grid.z = grid.z.map((v, i) => {
      const [x, y] = [grid.x0 + ((i % grid.w) + 0.5) * grid.cell, grid.y0 + (Math.floor(i / grid.w) + 0.5) * grid.cell];
      return (Math.abs(x) > 5 || Math.abs(y) > 3) && !(gap && x < -5 && Math.abs(y - 1) < 0.1) ? v + 0.05 : v;
    });
    const outline = [[-5.2, -3.2], [5.2, -3.2], [5.2, 3.2], [-5.2, 3.2]];
    const areas = [{ outline, holes: [], plane: { a: 0.01, b: 0, c: 3 }, height: 3, lip: 0 }];
    buildings[0].outline = outline;
    return { areas, relief: reliefOf(grid, { areas, buildings }) };
  };
  const { areas, relief } = build(false);
  // El único desagüe está arriba: el agua sube hasta que pasa por encima del bordillo de abajo.
  const [pond] = waterOf(relief, areas, { drains: [[4.8, 2]] }).ponds;
  near(pond.deep, 0.05, 0.008, "hondo");
  // Sin ninguno marcado, se supone uno por el bordillo de abajo.
  const [drain] = waterOf(relief, areas).drains;
  assert.ok(drain.supposed && drain.at[0] < -4.6, JSON.stringify(drain));
  near(drain.z, 2.95, 0.006, "la boca");
  // El bordillo no cuenta como piso: ni en las alturas del área ni en las curvas de nivel.
  near(spans(relief)[0][1], 3.05, 0.004, "lo más alto");
  assert.ok(contoursOf(relief).lines.every((l) => l.points.every(([x, y]) => Math.abs(x) < 5.03 && Math.abs(y) < 3.03)));
  const open = build(true);
  assert.equal(waterOf(open.relief, open.areas, { drains: [[4.8, 2]] }).ponds.length, 0);
});

test("el relieve sale del mapa completo, menos donde encima hay otra cosa", () => {
  const { grid, areas, buildings } = roof({ dip: [40, 0] });
  const plain = reliefOf(grid, { areas, buildings });
  // El completo: 1 cm más alto en todas partes, y una copa encima de una esquina.
  const full = { ...grid, z: grid.z.map((v, i) => v + (grid.x0 + (i % grid.w) * grid.cell > 3 && Math.floor(i / grid.w) * grid.cell > 5 ? 2 : 0.01)) };
  const fine = reliefOf(grid, { areas, buildings }, { full });
  const at = (r, x, y) => r.z[Math.floor((y - r.y0) / r.cell) * r.w + Math.floor((x - r.x0) / r.cell)];
  near(at(fine, -2, 0) - at(plain, -2, 0), 0.01, 1e-3, "sin nada encima");
  near(at(fine, 4, 2) - at(plain, 4, 2), 0, 1e-3, "debajo de la copa");
});

test("por una orilla sin pretil el agua cae y no hace falta desagüe", () => {
  const { grid, areas, buildings } = roof({ open: true, dip: [40, 0] });
  const water = waterOf(reliefOf(grid, { areas, buildings }), areas);
  assert.equal(water.drains.length, 0);
  assert.equal(water.ponds.length, 0, JSON.stringify(water.ponds));
});

test("un charco que se vacía con dos milímetros por metro no es seguro", () => {
  const { grid, areas, buildings } = roof({ dip: [40, 0] });
  // Casi a nivel: baja 0.5 mm por metro hacia el oeste y el desagüe está al este.
  grid.z = grid.z.map((v, i) => (v < 3.3 ? 3 + (grid.x0 + ((i % grid.w) + 0.5) * grid.cell) * 0.0011 : v));
  areas[0].plane = { a: 0.0011, b: 0, c: 3 };
  const [pond] = waterOf(reliefOf(grid, { areas, buildings }), areas, { drains: [[4.9, 0]] }).ponds;
  assert.ok(pond && !pond.sure, JSON.stringify(pond));
});

test("lo que ninguna foto vio se supone parejo", () => {
  const { grid, areas, buildings } = roof({ dip: [40, 0] });
  grid.z = grid.z.map((v, i) => (Math.hypot(grid.x0 + (i % grid.w) * grid.cell, grid.y0 + Math.floor(i / grid.w) * grid.cell) < 0.8 ? NaN : v));
  const relief = reliefOf(grid, { areas, buildings });
  const at = (x, y) => Math.floor((y - relief.y0) / relief.cell) * relief.w + Math.floor((x - relief.x0) / relief.cell);
  assert.ok(relief.guess[at(0, 0)] && !relief.guess[at(3, 0)]);
  near(relief.z[at(0, 0)], 3, 0.002, "altura");
  assert.equal(waterOf(relief, areas).ponds.length, 0);
});

test("las curvas de nivel salen derechas, separadas y numeradas desde lo más bajo", () => {
  const { grid, areas, buildings } = roof({ noise: 0.006, dip: [40, 0] });
  const relief = reliefOf(grid, { areas, buildings });
  assert.equal(stepFor(relief), 0.01);
  const { step, lines } = contoursOf(relief);
  const long = lines.filter((l) => l.points.length > 80);
  assert.equal(step, 0.01);
  assert.ok(long.length >= 8 && long.length <= 11, `${long.length} curvas`);
  for (const l of long) {
    const xs = l.points.map((p) => p[0]);
    assert.ok(Math.max(...xs) - Math.min(...xs) < 0.6, `la de ${l.level} se tuerce ${Math.max(...xs) - Math.min(...xs)}`);
  }
  // Un círculo se cierra.
  const [w, h] = [60, 60];
  const cone = Float32Array.from({ length: w * h }, (_, i) => Math.hypot((i % w) - 30, Math.floor(i / w) - 30) / 10);
  const [ring] = levelLines({ w, h, cell: 0.1, x0: 0, y0: 0, z: cone }, { step: 1, levels: [2] });
  assert.ok(ring.closed && ring.points.every(([x, y]) => Math.abs(Math.hypot(x - 3.05, y - 3.05) - 2) < 0.02));
});

test("la pendiente dice hacia dónde baja", () => {
  assert.deepEqual(fallOf({ plane: { a: 0.01, b: 0 } }), { percent: 1, way: "oeste" });
  assert.equal(fallOf({ plane: { a: -0.02, b: -0.02 } }).way, "noreste");
  assert.equal(fallOf({ plane: { a: 0, b: 0.02 } }).way, "sur");
});

test("el DXF trae las curvas a su altura, las orillas de los charcos y los desagües", () => {
  const { grid, areas, buildings } = roof();
  const relief = reliefOf(grid, { areas, buildings });
  const water = waterOf(relief, areas);
  const marked = waterOf(relief, areas, { drains: [[-4.9, 0]] }).drains;
  const contours = contoursOf(relief);
  const sides = buildings.map((b) => ({ ...b, up: b.outline.map(() => 3.4) }));
  const lines = outlinesDxf({ areas, buildings: sides }, { contours, shores: shores(relief, water.depth), drains: [...water.drains, ...marked] }).trim().split("\r\n");
  assert.equal(lines.length % 2, 0);
  const layers = {};
  const heights = new Set();
  let [kind, layer] = ["", ""];
  for (let i = 0; i < lines.length; i += 2) {
    const [code, value] = [Number(lines[i]), lines[i + 1]];
    if (code === 0) kind = value;
    if (code === 8) (layer = value), kind === "POLYLINE" || kind === "CIRCLE" ? (layers[layer] = (layers[layer] ?? 0) + 1) : 0;
    if (code === 30 && kind === "VERTEX" && layer === "CURVAS_DE_NIVEL") heights.add(value);
    if (code >= 10 && code < 60) assert.ok(Number.isFinite(Number(value)), `${code} ${value}`);
  }
  assert.equal(layers.CURVAS_DE_NIVEL, contours.lines.length);
  assert.equal(layers.DESAGUES, 1);
  assert.equal(layers.DESAGUES_POSIBLES, 1);
  assert.ok(layers.AGUA >= 1);
  assert.ok([...heights].every((v) => v > 2.9 && v < 3.1) && heights.size > 5, [...heights].join(" "));
});
