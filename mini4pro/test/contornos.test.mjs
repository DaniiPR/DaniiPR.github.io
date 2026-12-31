// Los contornos del techo: una casa inventada con pretil, dos niveles, un tanque y una palma encima de la orilla.
import assert from "node:assert/strict";
import { test } from "node:test";
import { settle, sidesOf } from "../roof-lines.js";
import { areaOf, heightGrid, outlinesDxf, rings, roofOutlines, straighten } from "../roof-outline.js";

const TURN = 0.06;
const turned = ([x, y]) => [x * Math.cos(TURN) - y * Math.sin(TURN), x * Math.sin(TURN) + y * Math.cos(TURN)];

/** Una malla de cajas giradas 3.4 grados. Cada caja: [x0, y0, x1, y1, arriba], con las paredes hasta el suelo. */
function model(boxes) {
  const position = [];
  const index = [];
  const quad = (...p) => {
    const at = position.length / 3;
    for (const [x, y, z] of p) position.push(...turned([x, y]), z);
    index.push(at, at + 1, at + 2, at, at + 2, at + 3);
  };
  for (const [x0, y0, x1, y1, z, low = 0] of boxes) {
    quad([x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z]);
    for (const [a, b] of [[[x0, y0], [x1, y0]], [[x1, y0], [x1, y1]], [[x1, y1], [x0, y1]], [[x0, y1], [x0, y0]]]) quad([...a, low], [...b, low], [...b, z], [...a, z]);
  }
  return { position: Float32Array.from(position), index: Uint32Array.from(index) };
}

/** El pretil de un cuarto: cuatro cajas por dentro de la orilla. */
const parapet = (x0, y0, x1, y1, z, t) => [[x0, y0, x1, y0 + t, z], [x0, y1 - t, x1, y1, z], [x0, y0, x0 + t, y1, z], [x1 - t, y0, x1, y1, z]];

const GROUND = [-16, -14, 16, 14, 0, -1];
// 12 × 8 m a 3 m de alto, con pretil de 20 cm de ancho y 30 de alto; al lado, 5 × 8 m a 3.6 m, con el suyo.
const HOUSE = [[-8, -4, 4, 4, 3], ...parapet(-8, -4, 4, 4, 3.3, 0.2), [4, -4, 9, 4, 3.6], ...parapet(4, -4, 9, 4, 3.9, 0.2)];
const TANK = [-5, 0, -3.5, 1.5, 4.4];
const BOX = [-15, -13, 13, 13];
const run = (boxes, options) => {
  const m = model(boxes);
  const { under } = roofOutlines(heightGrid(m, { cell: 0.035, box: BOX }), { ...options, draft: true });
  return under ? roofOutlines(heightGrid(m, { cell: 0.035, box: BOX, under }), options) : { areas: [], buildings: [] };
};
const near = (a, b, most, what) => assert.ok(Math.abs(a - b) <= most, what + ": " + a.toFixed(3) + " y debía ser " + b);
const lengths = (o) => o.map(([x, y], i) => Math.hypot(o[(i + 1) % o.length][0] - x, o[(i + 1) % o.length][1] - y));

test("borde exterior, pie del pretil por dentro, dos niveles y el tanque", () => {
  const { areas, buildings } = run([GROUND, ...HOUSE, TANK]);
  assert.equal(buildings.length, 1);
  const [house] = buildings;
  assert.equal(house.outline.length, 4);
  near(house.size, 17 * 8, 0.6, "exterior");
  lengths(house.outline).sort((a, b) => a - b).forEach((v, i) => near(v, [8, 8, 17, 17][i], 0.03, "lado"));
  assert.equal(areas.length, 2);
  const [low, high] = areas.sort((a, b) => a.height - b.height);
  near(low.size, 11.6 * 7.6, 0.5, "nivel bajo");
  near(high.size, 4.6 * 7.6, 0.3, "nivel alto");
  near(low.height, 3, 0.005, "altura");
  near(high.height, 3.6, 0.005, "altura");
  near(high.lip, 0.3, 0.02, "pretil");
  assert.equal(low.outline.length, 4);
  assert.ok(low.slope < 0.2);
  assert.equal(low.holes.length, 1);
  near(low.holes[0].size, 2.25, 0.12, "tanque");
  assert.deepEqual(house.areas.slice().sort(), areas.map((a) => a.id).sort());
});

test("una copa que tapa la orilla no cambia el contorno", () => {
  // Hojas sueltas, de 5.2 a 6.2 m de alto.
  const crown = Array.from({ length: 180 }, (_, i) => [-9 + (i % 18) * 0.1, -1.5 + Math.floor(i / 18) * 0.2, -8.9 + (i % 18) * 0.1, -1.3 + Math.floor(i / 18) * 0.2, 5.2 + ((i * 7919) % 97) / 97, 5]);
  const { buildings } = run([GROUND, ...HOUSE, ...crown]);
  assert.equal(buildings[0].outline.length, 4);
  near(buildings[0].size, 17 * 8, 0.6, "exterior");
});

test("algo recostado del pretil no le hace una muesca al área plana", () => {
  const { areas } = run([GROUND, ...HOUSE, [-1, -3.8, -0.5, -3.4, 4.1], [-2, 1, -1.4, 1.4, 3.7]]);
  const low = areas.sort((a, b) => a.height - b.height)[0];
  assert.equal(low.outline.length, 4);
  near(low.size, 11.6 * 7.6, 0.5, "nivel bajo");
  // La consola del medio sí sale como equipo.
  assert.equal(low.holes.length, 1);
  near(low.holes[0].size, 0.24, 0.05, "consola");
});

test("un marco separado del techo por una ranura es del edificio, y un arbusto a su altura no", () => {
  const frame = [-7, -4.6, 2, -4.4, 3.1];
  const { buildings } = run([GROUND, ...HOUSE, frame]);
  near(buildings[0].size, 17 * 8 + 9 * 0.6, 0.8, "con el marco");
  const bush = Array.from({ length: 120 }, (_, i) => [-6 + (i % 20) * 0.1, 4.2 + Math.floor(i / 20) * 0.1, -5.9 + (i % 20) * 0.1, 4.3 + Math.floor(i / 20) * 0.1, 2.75 + ((i * 7919) % 97) / 97]);
  const other = run([GROUND, ...HOUSE, ...bush]);
  near(other.buildings[0].size, 17 * 8, 0.9, "con el arbusto");
});

test("solo lo escogido: el techo pegado de otro dueño no entra", () => {
  const next = [[9, -4, 12, 4, 3.6]];
  const back = (x, y) => [x * Math.cos(TURN) + y * Math.sin(TURN), -x * Math.sin(TURN) + y * Math.cos(TURN)];
  const ours = (x, y) => {
    const [u, v] = back(x, y);
    return Math.abs(v) > 4 || u < -8 || u > 12 ? 0 : u > 9 ? -1 : 1;
  };
  const { areas, buildings } = run([GROUND, ...HOUSE, ...next], { ours });
  assert.equal(buildings.length, 1);
  assert.equal(areas.length, 2);
  near(buildings[0].size, 17 * 8, 0.6, "exterior");
  assert.equal(run([GROUND, ...HOUSE], { ours: () => 0 }).buildings.length, 0);
});

/** Hojas: cubitos con alturas revueltas entre dos medidas. */
const leaves = (x0, y0, x1, y1, low, high) => {
  const out = [];
  for (let x = x0, k = 1; x < x1; x += 0.1) for (let y = y0; y < y1; y += 0.1, k += 1) out.push([x, y, x + 0.1, y + 0.1, low + ((high - low) * ((k * 7919) % 97)) / 97, low - 0.2]);
  return out;
};

test("un edificio ancho sale en una sola pieza aunque en el medio no se vea suelo cerca", () => {
  const { buildings } = run([GROUND, [-14, -12, 12, 12, 6]]);
  assert.equal(buildings.length, 1);
  assert.equal(buildings[0].outline.length, 4);
  near(buildings[0].size, 26 * 24, 0.8, "exterior");
});

test("una esquina debajo de una mata sale del cruce de los dos lados que se ven", () => {
  for (const [low, high] of [[2.6, 3.9], [3.4, 5.2]]) {
    const { areas, buildings } = run([GROUND, ...HOUSE, ...leaves(-9.2, 2.6, -6.4, 5.2, low, high)]);
    const inner = areas.sort((a, b) => a.height - b.height)[0];
    assert.equal(inner.outline.length, 4, "lados por dentro");
    near(inner.size, 11.6 * 7.6, 0.6, "por dentro");
    assert.equal(buildings[0].outline.length, 4, "lados");
    lengths(buildings[0].outline).sort((a, b) => a - b).forEach((v, i) => near(v, [8, 8, 17, 17][i], 0.05, "lado"));
  }
});

test("un cable a la altura del techo, un carro y una persona en la orilla no le sacan picos al borde", () => {
  const { buildings } = run([GROUND, ...HOUSE, [-2, 4.3, -1.7, 6, 3.2, 3.1], [1, 4.4, 5, 6.2, 1.5], [6, 3.7, 6.4, 4.3, 5.3, 3.6]]);
  assert.equal(buildings[0].outline.length, 4);
  near(buildings[0].size, 17 * 8, 0.6, "exterior");
});

test("una losa pegada casi a la misma altura es del edificio; un patio más abajo, no", () => {
  const back = (x, y) => [x * Math.cos(TURN) + y * Math.sin(TURN), -x * Math.sin(TURN) + y * Math.cos(TURN)];
  const ours = (x, y) => (Math.abs(back(x, y)[1]) < 4 && back(x, y)[0] > -8 && back(x, y)[0] < 9 ? 1 : 0);
  near(run([GROUND, ...HOUSE, [9, -4, 12, 0, 3.4]], { ours }).buildings[0].size, 17 * 8 + 12, 0.7, "con la losa");
  near(run([GROUND, ...HOUSE, [9, -4, 12, 0, 2]], { ours }).buildings[0].size, 17 * 8, 0.6, "sin el patio");
});

test("las vueltas de una mancha con hueco, y los lados rectos de un borde con ruido", () => {
  const inside = new Uint8Array(100);
  for (let y = 2; y < 8; y += 1) for (let x = 1; x < 9; x += 1) if (!(x === 4 && y === 4)) inside[y * 10 + x] = 1;
  assert.deepEqual(rings(inside, 10, 10).map(areaOf).sort((a, b) => a - b), [-1, 48]);
  let seed = 7;
  const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 0.05;
  const corners = [[0, 0], [10, 0], [10, 4], [6, 4], [6, 7], [0, 7]].map(turned);
  const ring = corners.flatMap(([x, y], i) => {
    const [u, v] = corners[(i + 1) % corners.length];
    const n = Math.round(Math.hypot(u - x, v - y) / 0.02);
    return Array.from({ length: n }, (_, k) => [x + ((u - x) * k) / n + noise(), y + ((v - y) * k) / n + noise()]);
  });
  const sides = straighten(ring);
  assert.equal(sides.length, 6);
  for (const c of corners) assert.ok(Math.min(...sides.map((s) => Math.hypot(s.a[0] - c[0], s.a[1] - c[1]))) < 0.02);
});

test("el DXF trae cada contorno en su capa y las medidas de los lados", () => {
  const dxf = outlinesDxf(run([GROUND, ...HOUSE, TANK]));
  assert.ok(dxf.startsWith("0\r\nSECTION") && dxf.endsWith("EOF\r\n"));
  assert.equal(dxf.split("POLYLINE\r\n8\r\nBORDE_EXTERIOR").length - 1, 1);
  assert.equal(dxf.split("POLYLINE\r\n8\r\nAREA_PLANA").length - 1, 2);
  assert.equal(dxf.split("POLYLINE\r\n8\r\nEQUIPOS").length - 1, 1);
  assert.match(dxf, /MEDIDAS_EXTERIOR(\r\n[^\r]*)*?\r\n1\r\n(17\.0|16\.9)\d/);
});

test('dos lados casi paralelos hacen un escalón en su esquina, nunca un pico lejos de la casa',()=>{
  const line=(x,y,angle)=>({center:[x,y],angle});
  // El lado de abajo son dos rectas a 1.5° una de la otra; la segunda se ve 10 cm más afuera.
  const [first,second]=[line(2.5,0,0),line(7.5,0,.026)],right=line(10,3,Math.PI/2),top=line(5,6,0),left=line(0,3,Math.PI/2);
  const square=[[0,0],[5,0],[10,0],[10,6],[0,6]],lines=[first,second,right,top,left];
  const sides=lines.map((l,i)=>({line:l,a:square[i],b:square[(i+1)%5]}));
  const found=settle(sides,([x,y])=>y<1&&x>5.1&&x<9.9?.1:0);
  assert.equal(found.length,6);
  for(const {a,b} of found)for(const [x,y] of [a,b])assert.ok(x>-.3&&x<10.3&&y>-.5&&y<6.3,`${x}, ${y}`);
  found.forEach((s,i)=>assert.deepEqual(s.b,found[(i+1)%found.length].a));
  assert.equal(found.filter(s=>!s.seen).length,1);
});

test('dos esquinas que caen en el mismo sitio quedan en una, y la vuelta sigue cerrada',()=>{
  const line=(x,y,angle)=>({center:[x,y],angle});
  // Entre el lado de abajo y el de la derecha hay un ladito de 4 mm.
  const at=[[0,0],[9.996,0],[10,.002],[10,6],[0,6]],lines=[line(5,0,0),line(9.998,.001,Math.PI/4),line(10,3,Math.PI/2),line(5,6,0),line(0,3,Math.PI/2)];
  const found=settle(lines.map((l,i)=>({line:l,a:at[i],b:at[(i+1)%5]})),()=>null);
  assert.equal(found.length,4);
  found.forEach((s,i)=>{assert.deepEqual(s.b,found[(i+1)%4].a);assert.ok(Math.hypot(s.b[0]-s.a[0],s.b[1]-s.a[1])>5);});
});

test('pidiendo solo los edificios, el borde de afuera es el mismo que con las áreas',()=>{
  const grid=heightGrid(model([GROUND,...HOUSE,TANK]),{cell:.04,box:BOX}),ours=(x,y)=>Math.abs(x)<14&&Math.abs(y)<12,all=roofOutlines(grid,{ours}),fast=roofOutlines(grid,{ours,inner:false});
  assert.ok(all.areas.length>1);assert.equal(fast.areas.length,0);assert.equal(all.buildings.length,fast.buildings.length);
  all.buildings.forEach((b,i)=>{assert.deepEqual(fast.buildings[i].outline,b.outline);assert.equal(fast.buildings[i].size,b.size);});
});

test('un lado largo no se pierde cuando junto a su esquina hay un pedacito de otra recta',()=>{
  // El borde de abajo va por la primera recta; a 8 cm de la esquina, una celda queda sobre la segunda, que va 2 cm más arriba.
  const cell=.02,[wide,high]=[300,200],line=(x,y,angle)=>({center:[x,y],angle});
  const lines=[line(3,0,0),line(3,.02,0),line(6,2,Math.PI/2),line(3,4,0),line(0,2,Math.PI/2)],ring=[];
  for(let x=0;x<wide;x++)ring.push([x,x===4||x===5?1:0]);
  for(let y=0;y<high;y++)ring.push([wide,y]);
  for(let x=wide;x>0;x--)ring.push([x,high]);
  for(let y=high;y>0;y--)ring.push([0,y]);
  const sides=sidesOf(ring,{cell,x0:0,y0:0},lines);
  assert.deepEqual(sides.map(s=>lines.indexOf(s.line)).sort(),[0,2,3,4]);
  const {a,b}=sides.find(s=>s.line===lines[0]);assert.ok(Math.abs(Math.hypot(b[0]-a[0],b[1]-a[1])-6)<.05);
});

test("si a la vuelta le falta la recta de un lado entero, no se cierra con las otras", () => {
  const cell = 0.02;
  const line = (x, y, angle) => ({ center: [x, y], angle });
  const ring = [];
  for (let x = 0; x < 300; x += 1) ring.push([x, 0]);
  for (let y = 0; y < 200; y += 1) ring.push([300, y]);
  for (let x = 300; x > 0; x -= 1) ring.push([x, 200]);
  for (let y = 200; y > 0; y -= 1) ring.push([0, y]);
  const lines = [line(3, 0, 0), line(6, 2, Math.PI / 2), line(3, 4, 0), line(0, 2, Math.PI / 2)];
  assert.equal(sidesOf(ring, { cell, x0: 0, y0: 0 }, lines).length, 4);
  assert.deepEqual(sidesOf(ring, { cell, x0: 0, y0: 0 }, lines.slice(0, 3)), []);
});

test("si el modelo se acaba a mitad de un techo, el edificio sale con su borde medido y no se pierde", () => {
  // Techo de 6 m de fondo; por la derecha no hay modelo desde una línea ondulada, y de ahí no sale ninguna recta.
  const [cell, w, h] = [0.04, 450, 300];
  const grid = { w, h, cell, x0: -7, y0: -6, z: new Float32Array(w * h) };
  for (let i = 0; i < grid.z.length; i += 1) {
    const [x, y] = [grid.x0 + ((i % w) + 0.5) * cell, grid.y0 + (Math.floor(i / w) + 0.5) * cell];
    const inside = Math.abs(y) < 3 && x > -4;
    grid.z[i] = inside && x < 3 + 0.5 * Math.sin(y * 4) ? 3 : inside && x < 4 ? NaN : 0;
  }
  const { buildings, areas } = roofOutlines(grid);
  assert.equal(buildings.length, 1);
  near(buildings[0].size, 7 * 6, 1, "el edificio");
  near(areas[0].size, 7 * 6, 1, "el área");
});
