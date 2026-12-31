// «Levantar un techo»: los números de techos.json son los mismos que comprueba RoofJobTest.kt en la app.
// Correr con: node --test mini4pro/test/techo.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Geo, MapPlanner, OrbitPlanner, PlanPlanner, cameraFor, newPlan, normalizePlan, projection } from "../planner.js";
import { contains, createBuildings, readBuildings, shifted } from "../buildings.js";
import { RoofJob } from "../roof-job.js";
import { lowestSun, roofSite } from "../roof-site.js";
import { toPlane } from "../lidar-source.js";
import { gridOf } from "./sitio.mjs";

const near = (a, b, e, text = "") => assert.ok(Math.abs(a - b) <= e, `${text} ${a} ≠ ${b}`);
const pr = projection([18.18, -65.82]);
/** Un rectángulo de `w` × `l` m con el lado largo hacia `bearing`, con el centro en (x, y). */
const house = (w, l, bearing, x = 0, y = 0) => {
  const [c, s] = [Math.cos((bearing * Math.PI) / 180), Math.sin((bearing * Math.PI) / 180)];
  return [[-w / 2, -l / 2], [w / 2, -l / 2], [w / 2, l / 2], [-w / 2, l / 2]].map(([a, b]) => pr.toGeo({ x: x + a * c + b * s, y: y - a * s + b * c }));
};
const cases = JSON.parse(readFileSync(new URL("./techos.json", import.meta.url), "utf8"));

/** Lo que se compara con la app. */
export function numbersOf({ roofs, options, drone, place }) {
  const site = place ? roofSite(gridOf(place), roofs) : null;
  const all = { ...RoofJob.defaults(), ...(site ? { roofHeight: site.height } : {}), ...options };
  const design = RoofJob.design(roofs, all, drone, site);
  const frame = RoofJob.frame(roofs);
  const round = (x, n) => Math.round(x * 10 ** n) / 10 ** n;
  const plan = design ? PlanPlanner.plan({ ...newPlan("Techo", design.components, drone), takeoff: design.takeoff }) : null;
  return {
    problem: RoofJob.problem(roofs, all),
    frame: frame && { center: frame.center, length: round(frame.length, 4), width: round(frame.width, 4), direction: frame.direction },
    site: site && { roof: round(site.roof, 3), ground: round(site.ground, 3), height: site.height },
    design: design && {
      takeoff: design.takeoff, base: design.base, cover: design.cover, above: design.above, ringAbove: design.ringAbove,
      whole: design.whole, shade: design.shade, reach: round(design.reach, 2),
    },
    components: (design?.components ?? []).map((c) =>
      c.type === "map"
        ? { name: c.name, boundary: c.boundary, altitude: c.altitude, roofAltitude: c.roofAltitude, targetDistance: c.targetDistance, direction: c.direction, interval: c.minPhotoInterval, ev: c.ev }
        : { name: c.name, center: c.center, altitude: c.altitude, roofAltitude: c.roofAltitude, radius: c.radius, poiAltitude: c.poiAltitude, speed: c.speed, interval: c.photoInterval, ev: c.ev },
    ),
    photos: plan?.photoCount ?? 0,
    seconds: plan ? round(plan.durationSeconds, 3) : 0,
  };
}

/** Una casa de 10 × 14 m en una cuesta, con el techo a 53.4 m, un árbol pegado, otro al sur y una casa al oeste. */
const center = [18.18, -65.82];
const hill = {
  center, half: 100, floor: 50, slope: [0.04, 0.03],
  boxes: [[0, 0, 10, 14, 30, 53.4], [-24, 3, 9, 12, 10, 54.5]],
  trees: [[13, -4, 4, 57], [4, 18, 5, 67]],
};
const siteOf = (place, roofs) => roofSite(gridOf(place), roofs);

test("techo: los mismos números que la app", () => {
  assert.ok(cases.length >= 14);
  for (const { name, expected, ...input } of cases) assert.deepEqual(numbersOf(input), expected, name);
});

test("techo: el rectángulo sigue el lado largo de la casa", () => {
  for (const bearing of [0, 30, 72, 90, 135, 179]) {
    const f = RoofJob.frame([house(10, 14, bearing)]);
    near(f.length, 14, 0.01);
    near(f.width, 10, 0.01);
    near(Math.abs(((f.direction - bearing + 270) % 180) - 90), 0, 0.11, `rumbo ${bearing}`);
    near(Geo.distance(f.center, pr.toGeo({ x: 0, y: 0 })), 0, 0.02);
  }
  // Una casa en L entra entera.
  const ell = [[0, 0], [12, 0], [12, 5], [5, 5], [5, 15], [0, 15]].map(([x, y]) => pr.toGeo({ x, y }));
  const f = RoofJob.frame([ell], 3);
  for (const p of ell) assert.ok(contains(f.corners, p));
});

test("techo: el traslape se cumple en el techo y las líneas van a lo largo", () => {
  const [map] = RoofJob.components([house(10, 14, 30)], { roofHeight: 6.5, above: 10, from: "ground" });
  assert.equal(map.altitude, 16.5);
  const plan = MapPlanner.plan(map);
  const [across, along] = MapPlanner.footprint(cameraFor(map), 10);
  near(100 * (1 - plan.lineSpacing / across), RoofJob.SIDE_OVERLAP, 1e-9);
  near(100 * (1 - plan.photoSpacing / along), RoofJob.FRONT_OVERLAP, 1e-9);
  near(plan.gsdCmPerPx, MapPlanner.gsd(cameraFor(map), 10), 1e-12);
  const leg = plan.legs[0];
  near(Geo.bearing(leg.start, leg.end) % 180, 30, 0.2);
});

/** Cada foto de una órbita, como función: ¿sale el punto (x al este, y al norte, z sobre el despegue)? */
function photosOf(orbit, origin) {
  const camera = cameraFor(orbit);
  const [wide, tall] = [camera.sensorWidthMm / camera.focalLengthMm / 2, camera.sensorHeightMm / camera.focalLengthMm / 2];
  const pitch = (-OrbitPlanner.gimbalPitch(orbit) * Math.PI) / 180;
  const { photoCount } = OrbitPlanner.plan(orbit);
  const c = origin.toLocal(orbit.center);
  return Array.from({ length: photoCount }, (_, k) => {
    const a = (2 * Math.PI * k) / photoCount;
    const [px, py] = [c.x + orbit.radius * Math.cos(a), c.y + orbit.radius * Math.sin(a)];
    return (x, y, z) => {
      const ahead = -(x - px) * Math.cos(a) - (y - py) * Math.sin(a);
      const side = (x - px) * Math.sin(a) - (y - py) * Math.cos(a);
      const down = orbit.altitude - z;
      const depth = ahead * Math.cos(pitch) + down * Math.sin(pitch);
      const up = ahead * Math.sin(pitch) - down * Math.cos(pitch);
      return depth > 0 && Math.abs(side) <= wide * depth && Math.abs(up) <= tall * depth;
    };
  });
}

test("techo: la propiedad entera sale en cada foto de la órbita lejana, y la casa con sus paredes en la cercana", () => {
  for (const [w, l, roofHeight, extra] of [[8, 10, 3.5, {}], [10, 14, 3.5, { ringAbove: 12 }], [13, 20, 6.5, { from: "ground" }], [30, 45, 9.5, {}], [10, 14, 25, {}], [10, 14, 3.5, { centered: false, cover: { center: pr.toGeo({ x: 6, y: -9 }), radius: 35 } }]]) {
    const roof = house(w, l, 20);
    const d = RoofJob.design([roof], { roofHeight, ...extra });
    assert.ok(d.whole);
    const [, near2, far] = d.components;
    assert.ok(far.radius >= near2.radius + 5 && far.radius >= d.cover.radius + RoofJob.FAR_PAST);
    const ground = d.base - roofHeight;
    const photos = photosOf(near2, pr);
    assert.ok(photos.length >= 20 && photos.length <= 60, `${photos.length} fotos`);
    for (const sees of photos) for (const p of roof.map(pr.toLocal)) for (const z of [ground, d.base]) assert.ok(sees(p.x, p.y, z), `${w}×${l}: una esquina a ${z} m no sale en la cercana`);
    const c = pr.toLocal(d.cover.center);
    for (const sees of photosOf(far, pr)) {
      for (let a = 0; a < 360; a += 5) {
        const [x, y] = [c.x + d.cover.radius * Math.cos((a * Math.PI) / 180), c.y + d.cover.radius * Math.sin((a * Math.PI) / 180)];
        for (const z of [ground, d.base]) assert.ok(sees(x, y, z), `${w}×${l}: el borde a ${a}° y ${z} m no sale en la lejana`);
      }
    }
    for (const c of [near2, far]) assert.ok(c.photoInterval >= 2 && c.speed >= 1 && c.speed <= 4);
  }
});

test("techo: con LiDAR, los árboles y las casas de la propiedad también salen enteros en cada foto", () => {
  const roofs = [house(10, 14, 30)];
  const grid = gridOf(hill);
  const site = roofSite(grid, roofs);
  for (const from of ["roof", "ground"]) {
    const d = RoofJob.design(roofs, { roofHeight: site.height, from }, undefined, site);
    const zero = site.roof - d.base;
    const photos = photosOf(d.components[2], pr);
    let looked = 0;
    for (let k = 0; k < grid.top.length; k += 3) {
      const p = pr.toLocal(grid.toLatLon((k % grid.width) + 0.5, Math.floor(k / grid.width) + 0.5));
      const c = pr.toLocal(d.cover.center);
      if (Math.hypot(p.x - c.x, p.y - c.y) > d.cover.radius) continue;
      looked++;
      for (const sees of photos) for (const z of [grid.top[k], grid.floor[k]]) assert.ok(sees(p.x, p.y, z - zero), `(${p.x.toFixed(0)}, ${p.y.toFixed(0)}) a ${z.toFixed(1)} m`);
    }
    assert.ok(looked > 300);
  }
});

test("techo: el LiDAR dice la altura, lo que da sombra y de dónde se puede despegar", () => {
  const roofs = [house(10, 14, 30)];
  const site = siteOf(hill, roofs);
  near(site.roof, 53.4, 0.01);
  near(site.height, 3.4, 0.1);
  // Los dos árboles tapan el sol; la casa del oeste es apenas más alta y queda lejos.
  const shade = site.shade(center, RoofJob.SHADE_REACH);
  assert.ok(shade.count === 2 && shade.reach > 14 && shade.reach < 24, JSON.stringify(shade));
  assert.deepEqual(siteOf({ ...hill, trees: [], boxes: [hill.boxes[0]] }, roofs).shade(center, 35), { count: 0, reach: 0 });
  const up = site.spot(true, center);
  assert.ok(contains(roofs[0], up) && site.onRoof(up));
  near(site.surfaceAt(up), 53.4, 0.01);
  const down = site.spot(false, center);
  assert.ok(!site.onRoof(down));
  near(site.surfaceAt(down), site.groundAt(down), 0.2);
  assert.ok(Geo.distance(center, down) < 25);
  // Donde no hay casa no hay altura.
  assert.equal(siteOf({ ...hill, boxes: [], trees: [] }, roofs), null);
  assert.equal(roofSite(gridOf(hill), []), null);
});

test("techo: el sol más bajo del año pasa por el sur a mediodía en diciembre", () => {
  const sun = lowestSun(18.2);
  near(sun[36], 90 - 18.2 - 23.44, 0.6);
  assert.equal(sun[2], Infinity);
  assert.ok(sun[24] < 30);
});

test("techo: las alturas cuentan desde donde se despega", () => {
  const roofs = [house(10, 14, 30)];
  const site = siteOf(hill, roofs);
  const make = (extra) => RoofJob.design(roofs, { roofHeight: site.height, ...extra }, undefined, site);
  const roof = make({});
  assert.equal(roof.base, 0);
  const ground = make({ from: "ground" });
  near(ground.base, site.roof - site.groundAt(ground.takeoff), 0.05);
  roof.components.forEach((c, i) => near(ground.components[i].altitude - c.altitude, ground.base, 0.11, c.name));
  // Más abajo en la cuesta, el techo queda más alto.
  const low = pr.toGeo({ x: -30, y: 20 });
  near(make({ from: "ground", takeoff: low }).base, 53.4 - (50 - 0.04 * 30 - 0.03 * 20), 0.1);
  // Corregida a mano manda lo escrito.
  near(make({ from: "ground", takeoff: low, roofHeight: 6.4 }).base, 50 + 6.4 - (50 - 1.2 - 0.6), 0.1);
  // Sin LiDAR, lo que diga la altura del techo.
  assert.equal(RoofJob.design(roofs, { roofHeight: 6.5, from: "ground" }).base, 6.5);
  assert.equal(RoofJob.design(roofs, { roofHeight: 6.5 }).base, 0);
  // Desde el techo del primer piso, los tres metros se suman.
  const two = [house(16, 14, 0)];
  const steps = siteOf({ center, half: 100, floor: 50, slope: [0, 0], boxes: [[0, 0, 16, 14, 0, 53], [4, 0, 8, 14, 0, 56]] }, two);
  assert.equal(steps.height, 6);
  assert.equal(RoofJob.design(two, { roofHeight: 6, takeoff: pr.toGeo({ x: -4, y: 0 }) }, undefined, steps).base, 3);
  assert.equal(RoofJob.design(two, { roofHeight: 6, takeoff: pr.toGeo({ x: 4, y: 0 }) }, undefined, steps).base, 0);
});

test("techo: el mapa y las órbitas pasan por encima de lo más alto", () => {
  const roofs = [house(10, 14, 30)];
  const tall = { ...hill, trees: [[8, -6, 5, 72], [25, 15, 6, 78]] };
  const site = siteOf(tall, roofs);
  const d = RoofJob.design(roofs, { roofHeight: site.height, above: 10 }, undefined, site);
  assert.ok(d.above > 10 && d.ringAbove > 20);
  near(d.above, 72 - 53.4 + RoofJob.CLEARANCE, 0.5);
  near(d.ringAbove, 78 - 53.4 + RoofJob.CLEARANCE, 0.5);
  assert.ok(d.whole);
  for (const c of d.components.slice(1)) assert.ok(site.roof + c.altitude >= site.tallest(c.center, c.radius + 5) + RoofJob.CLEARANCE - 0.1);
  // El traslape se cuenta con la altura que quedó.
  assert.equal(d.components[0].targetDistance, d.above);
  // Con la H lejos, el camino desde ahí también cuenta.
  const away = RoofJob.design(roofs, { roofHeight: site.height, takeoff: pr.toGeo({ x: 40, y: -24 }), from: "ground" }, undefined, site);
  assert.ok(away.above > d.above);
  // Sin nada alto, lo pedido.
  const free = RoofJob.design(roofs, { roofHeight: 3.4 }, undefined, siteOf({ ...hill, trees: [], boxes: [hill.boxes[0]] }, roofs));
  assert.deepEqual([free.above, free.ringAbove], [15, 20]);
});

test("techo: lo que se cubre llega hasta lo que da sombra, y se puede escoger", () => {
  const roofs = [house(10, 14, 30)];
  const site = siteOf(hill, roofs);
  const auto = RoofJob.design(roofs, { roofHeight: site.height }, undefined, site);
  assert.ok(auto.cover.radius >= auto.shade.reach && auto.cover.radius >= Math.hypot(10, 14) / 2 + RoofJob.YARD - 0.1);
  const mine = { center: pr.toGeo({ x: 5, y: 5 }), radius: 12 };
  const small = RoofJob.design(roofs, { roofHeight: site.height, cover: mine, centered: false }, undefined, site);
  assert.deepEqual([small.cover, small.components[2].center], [mine, mine.center]);
  assert.ok(small.components[2].radius <= auto.components[2].radius);
  // Con el centro fijo del círculo solo cuenta el tamaño: el mapa y las dos órbitas tienen un solo centro.
  const fixed = RoofJob.design(roofs, { roofHeight: site.height, cover: mine }, undefined, site);
  const middle = RoofJob.frame(roofs).center;
  assert.deepEqual([fixed.cover, fixed.components[1].center, fixed.components[2].center], [{ center: middle, radius: 12 }, middle, middle]);
  // Demasiado para una foto: se dice.
  assert.equal(RoofJob.design(roofs, { cover: { center, radius: 140 } }).whole, false);
  assert.match(RoofJob.problem(roofs, { cover: { center, radius: 2 } }), /cubre/);
});

test("techo: al arrastrar un borde del círculo", () => {
  const cover = { center, radius: 20 };
  const to = (x, y) => projection(center).toGeo({ x, y });
  // Con el centro fijo el centro no se mueve, se arrastre el lado que se arrastre.
  for (const [side, point] of [[[1, 0], [12, 0]], [[-1, 0], [-12, 0]], [[0, 1], [0, 12]], [[0, -1], [0, -12]]]) {
    assert.deepEqual(RoofJob.stretch(cover, side, to(...point), true), { center, radius: 12 });
  }
  // El círculo pasa por donde está el puntero, aunque se salga del eje.
  assert.equal(RoofJob.stretch(cover, [1, 0], to(18, 24), true).radius, 30);
  // Suelto, el lado contrario se queda quieto.
  const loose = RoofJob.stretch(cover, [1, 0], to(12, 0), false);
  assert.equal(loose.radius, 16);
  near(Geo.distance(loose.center, to(-4, 0)), 0, 0.02);
  // Ni más ni menos de lo que se deja.
  assert.equal(RoofJob.stretch(cover, [1, 0], to(1, 0), true).radius, RoofJob.MIN_COVER);
  assert.equal(RoofJob.stretch(cover, [1, 0], to(500, 0), true).radius, RoofJob.MAX_COVER);
  assert.equal(RoofJob.stretch(cover, [1, 0], to(-90, 0), false).radius, RoofJob.MIN_COVER);
});

test("techo: la misión se guarda y se lee igual", () => {
  const plan = newPlan("Techo 1", RoofJob.components([house(10, 14, 30)], {}));
  const back = normalizePlan(JSON.parse(JSON.stringify(plan)));
  assert.deepEqual(back.components, plan.components);
  assert.equal(new Set(plan.components.map((c) => c.id)).size, 3);
});

test("techo: sin vueltas, sin bajar la exposición y lo que no se puede", () => {
  const roofs = [house(10, 14, 30)];
  const only = RoofJob.components(roofs, { rings: false, white: false });
  assert.equal(only.length, 1);
  assert.equal(only[0].ev, null);
  assert.equal(only[0].exposureMode, null);
  assert.match(RoofJob.problem([], RoofJob.defaults()), /Escoge/);
  assert.match(RoofJob.problem([house(10, 300, 0)], RoofJob.defaults()), /300 m/);
  assert.match(RoofJob.problem(roofs, { roofHeight: 1, above: 12 }), /techo/);
  assert.match(RoofJob.problem(roofs, { roofHeight: 3, above: Number.NaN }), /mapa/);
  assert.match(RoofJob.problem(roofs, { ringAbove: 90 }), /órbitas/);
  assert.deepEqual(RoofJob.components(roofs, { above: 2 }), []);
  // Dos esquinas, o todas en una línea, no son un techo.
  assert.equal(RoofJob.frame([roofs[0].slice(0, 2)]), null);
  assert.equal(RoofJob.frame([[[18, -66], [18.0001, -66], [18.0002, -66]]]), null);
});

const way = (id, outline, tags = { building: "yes" }) => ({ type: "way", id, tags, geometry: [...outline, outline[0]].map(([lat, lon]) => ({ lat, lon })) });

test("edificios: se leen los de OpenStreetMap y gana la casa más pequeña", () => {
  const big = house(40, 60, 0);
  const small = house(8, 10, 0);
  const list = readBuildings({
    elements: [
      way(1, big),
      way(2, small, { building: "house", "building:levels": "2", height: "7,5 m" }),
      way(3, small, { building: "no" }),
      way(4, small, { highway: "service" }),
      { type: "relation", id: 5, tags: { building: "yes" }, members: [{ type: "way", role: "outer", geometry: way(0, big).geometry }, { type: "way", role: "inner", geometry: way(0, small).geometry }] },
      { type: "way", id: 6, tags: { building: "yes" } },
    ],
  });
  assert.deepEqual(list.map((b) => b.id), ["w2", "w1", "r5"]);
  assert.deepEqual([list[0].floors, list[0].height, list[0].outline.length], [2, 7.5, 4]);
  near(list[0].area, 80, 0.1);
  assert.deepEqual(readBuildings(null), []);
});

test("edificios: no se piden dos veces, y si un servidor falla contesta el otro", async () => {
  const asked = [];
  const fetch = async (server, { body }) => {
    asked.push(server);
    assert.match(body.get("data"), /way\[building\]/);
    if (server === "malo") return { ok: false, status: 504 };
    return { ok: true, json: async () => ({ elements: [way(7, house(10, 14, 0))] }) };
  };
  const buildings = createBuildings({ fetch, servers: ["malo", "bueno"] });
  const box = [18.179, -65.821, 18.181, -65.819];
  assert.equal(await buildings.load(box), true);
  assert.deepEqual(asked, ["malo", "bueno"]);
  assert.equal(buildings.at(pr.toGeo({ x: 1, y: 2 })).id, "w7");
  assert.equal(buildings.at(pr.toGeo({ x: 9, y: 2 })), null);
  // Un poco al lado sigue dentro de lo que se trajo de más.
  assert.equal(await buildings.load(box.map((v, i) => v + (i % 2 ? 0.0002 : 0.0002))), false);
  assert.equal(await buildings.load([18, -66, 18.1, -65.9]), false);
  assert.equal(asked.length, 2);
  await assert.rejects(createBuildings({ fetch, servers: ["malo"] }).load(box), /504/);
});

test("edificios: correr un contorno lo mueve sin deformarlo", () => {
  const outline = house(10, 14, 30);
  const moved = shifted(outline, { x: 3, y: -4 });
  moved.forEach((p, i) => near(Geo.distance(p, outline[i]), 5, 0.01));
  near(Geo.area(moved), Geo.area(outline), 0.01);
  assert.equal(shifted(outline, { x: 0, y: 0 }), outline);
});
