// Lo que se hizo para tardar menos tiene que dar lo mismo que hacerlo despacio.
import assert from "node:assert/strict";
import { test } from "node:test";
import { bunchesOf, gathered, strongest } from "../align-gpu.js";
import { within } from "../dense.js";
import { changesOf, closeStack, rowsOf, smoothed } from "../cell-kernels.js";
import { piecesOf, topOf } from "../dense-mesh.js";
import { choose, finer, joined } from "../dense-paint.js";
import { openingOrder } from "../dense-photos.js";
import { codesFor, countsOf, jpegOf, stepsOf, stripOf, WORDS, ZIGZAG } from "../jpeg.js";
import { colorsIn, colorsOf, grayOf, smallOf } from "../photo-pixels.js";
import { fans } from "../smooth-gpu.js";

let seed = 11;
const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

test("Las fotos se abren en un orden en que cada una se mide en cuanto están las que la acompañan", () => {
  const use = [0, 1, 2, 3, 5];
  const partners = { 0: [0, 3], 1: [1, 0], 2: [2, 1, 3], 3: [3, 5], 5: [5, 2] };
  const { line, turns } = openingOrder(use, (i) => partners[i]);
  assert.deepEqual([...line].sort(), [0, 1, 2, 3, 5]);
  assert.deepEqual(turns.map(([, i]) => i).sort(), use);
  for (const [opened, i] of turns) {
    const open = line.slice(0, opened);
    assert.ok(partners[i].every((j) => open.includes(j)), `la ${i}`);
    assert.ok(!partners[i].every((j) => line.slice(0, opened - 1).includes(j)), `la ${i} esperó de más`);
  }
  assert.deepEqual(turns.map(([n]) => n), turns.map(([n]) => n).sort((a, b) => a - b));
});

test("Adentro o afuera de un polígono, mirando por cuadros, es lo mismo que mirar punto por punto", () => {
  const ring = [[0, 0], [21.3, -2], [19, 9.7], [10, 5.2], [8.4, 14], [-3, 11]];
  const fast = within(ring);
  const slow = (x, y) => ring.reduce((odd, a, i) => {
    const b = ring[(i + ring.length - 1) % ring.length];
    return a[1] > y !== b[1] > y && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0] ? !odd : odd;
  }, false);
  for (let k = 0; k < 20000; k += 1) {
    const [x, y] = [random() * 30 - 6, random() * 22 - 5];
    assert.equal(fast(x, y), slow(x, y), `${x}, ${y}`);
  }
});

test("Partir solo los lados de más de tanto es lo mismo que decirlo en la pregunta", () => {
  const [n, position, index] = [10, [], []];
  for (let y = 0; y <= n; y += 1) for (let x = 0; x <= n; x += 1) position.push(x * (1 + x / 9), y, random() * 0.3);
  for (let y = 0; y < n; y += 1) for (let x = 0; x < n; x += 1) {
    const a = y * (n + 1) + x;
    index.push(a, a + 1, a + n + 2, a, a + n + 2, a + n + 1);
  }
  const mesh = () => ({ position: Float32Array.from(position), index: Uint32Array.from(index) });
  const close = (a) => Math.hypot(a[0] - 6, a[1] - 6) < 3;
  const long = (a, b) => Math.hypot(...a.map((v, k) => v - b[k])) > 0.6;
  const [one, two] = [finer(mesh(), close, { over: 0.6 }), finer(mesh(), (a, b) => long(a, b) && close(a))];
  assert.deepEqual(one.position, two.position);
  assert.deepEqual(one.index, two.index);
  assert.ok(one.index.length > index.length);
});

test("Cada montón de puntos queda entero dentro de su círculo", () => {
  const count = 70;
  const list = (k) => Float32Array.from({ length: count }, () => random() * k);
  const points = { count, x: list(4000), y: list(3000), size: list(9) };
  const out = bunchesOf(points);
  assert.equal(out.length, Math.ceil(count / 16) * 8);
  for (let i = 0; i < count; i += 1) {
    const [u, v, reach, least, most] = out.subarray((i >> 4) * 8);
    assert.ok(Math.hypot(points.x[i] - u, points.y[i] - v) <= reach);
    assert.ok(points.size[i] >= least && points.size[i] <= most);
  }
});

test("De cada fila se sabe si es toda sin ver, toda aire o de todo", () => {
  // Dentro de otro arreglo, como llegan de la tarjeta.
  const all = new Int8Array(64 ** 3 + 64).fill(127);
  const block = all.subarray(64);
  block.fill(-128, 0, 64);
  block.fill(-127, 64, 128);
  block[3 * 64 + 63] = 126;
  block[4 * 64] = -128;
  const rows = rowsOf(block);
  assert.deepEqual([...rows.subarray(0, 6)], [1, 0, 2, 0, 0, 2]);
  assert.equal(rows.length, 4096);
});

test("La altura de lo más alto no cambia si no se saltan filas", () => {
  const field = { origin: [0, 0, 0], size: [1, 1, 2], list: [[0, 0, 0], [0, 0, 1]], at: Int32Array.of(0, 1), voxel: 0.1 };
  const height = (x, y) => 40 + 20 * Math.sin(x / 9) + 15 * Math.cos(y / 7) + (x > 30 && y > 30 ? 30 : 0);
  const blocks = [0, 1].map((k) => Int8Array.from({ length: 64 ** 3 }, (_, c) => {
    const [x, y, z] = [c % 64, (c >> 6) % 64, (c >> 12) + 64 * k];
    const away = (z - height(x, y)) / 3;
    return away < -1 || (x < 5 && y < 5) ? -128 : Math.min(127, Math.round(away * 127));
  }));
  const { top } = topOf(field, blocks);
  assert.deepEqual(top, topOf(field, blocks, blocks.map(() => new Uint8Array(4096))).top);
  top.forEach((v, c) => (c % 64 < 5 && c >> 6 < 5 ? assert.ok(Number.isNaN(v)) : assert.ok(Math.abs(v - height(c % 64, c >> 6)) < 0.05, `${c}: ${v}`)));
});

/** Un bloque con una losa de aire arriba, macizo abajo y sin ver entre medio, distinto en cada columna. */
function stackOfTwo() {
  const blocks = [0, 1].map(() => new Int8Array(64 ** 3));
  const at = (x, y, z) => (z >> 6 ? blocks[1] : blocks[0])[(z & 63) * 4096 + y * 64 + x];
  for (let c = 0; c < 4096; c += 1) {
    const [low, high] = [20 + Math.floor(random() * 30), 60 + Math.floor(random() * 40)];
    for (let z = 0; z < 128; z += 1) blocks[z >> 6][(z & 63) * 4096 + c] = z < low ? -127 : z < high ? -128 : 127;
  }
  return { blocks, at, stack: blocks.map((block) => ({ block, rows: rowsOf(block) })) };
}

test("De una pila de bloques salen todos los cambios de cada columna, de arriba hacia abajo", () => {
  const { at, stack } = stackOfTwo();
  const { many, words } = changesOf(stack);
  const seen = Array.from({ length: 4096 }, () => []);
  for (let e = 0; e < many; e += 1) seen[words[e * 2] & 4095].push([words[e * 2] >>> 16, (words[e * 2] >>> 12) & 15]);
  for (let c = 0; c < 4096; c += 1) {
    const expected = [];
    let before = 3;
    for (let z = 127; z >= 0; z -= 1) {
      const v = at(c & 63, c >> 6, z);
      const kind = v === -128 ? 3 : v > 0 ? 1 : 2;
      if (kind !== before) expected.push([z, kind]);
      before = kind;
    }
    assert.deepEqual(seen[c], expected);
  }
});

test("Lo que nadie vio queda macizo debajo del techo y aire arriba, y lo medido no cambia", () => {
  const { blocks, stack } = stackOfTwo();
  const old = blocks.map((block) => block.slice());
  closeStack(stack, 8, ({ top, floor, roof, site, plain }) => {
    top.fill(80);
    floor.fill(10);
    roof.fill(80);
    site.fill(1);
    // Ningún atajo: que mire celda por celda.
    for (let y = 0; y < 64; y += 1) plain.set([1, 1000, -1000, 1000, -1000], y * 5);
  });
  for (let z = 0; z < 128; z += 1) {
    for (let c = 0; c < 4096; c += 1) {
      const [was, now] = [old, blocks].map((list) => list[z >> 6][(z & 63) * 4096 + c]);
      if (was !== -128) assert.equal(now, was);
      else if (z > 82) assert.ok(now > 0, `aire a ${z}`);
    }
  }
});

test("Suavizar de cuatro en cuatro da lo mismo que punto por punto", () => {
  const [w, h, r] = [53, 37, 3];
  const image = Float32Array.from({ length: w * h }, random);
  const pairs = [0, 1].map(() => ({ across: Float32Array.from({ length: 7 }, random), down: Float32Array.from({ length: 7 }, random) }));
  let rows = 0;
  smoothed(image, w, h, pairs, (k, row, y) => {
    rows += 1;
    for (let x = r; x < w - r; x += 1) {
      let sum = 0;
      for (let v = -r; v <= r; v += 1) for (let u = -r; u <= r; u += 1) sum += image[(y + v) * w + x + u] * pairs[k].across[u + r] * pairs[k].down[v + r];
      assert.ok(Math.abs(row[x] - sum) < 1e-4, `${k}: ${x}, ${y}`);
    }
  });
  assert.equal(rows, 2 * (h - 2 * r));
});

test("Los pedazos de una malla llevan cada triángulo una sola vez, en su sitio", () => {
  const position = Float32Array.from({ length: 900 }, () => random() * 23);
  const index = Uint32Array.from({ length: 1500 }, () => Math.floor(random() * 300));
  const pieces = piecesOf({ position, index }, 5);
  const corners = (at, list) => Array.from({ length: list.length / 3 }, (_, t) => [0, 1, 2].flatMap((k) => [...at.subarray(list[t * 3 + k] * 3, list[t * 3 + k] * 3 + 3)]).join()).sort();
  assert.ok(pieces.length > 10);
  assert.deepEqual(pieces.flatMap((p) => corners(p.position, p.index)).sort(), corners(position, index));
  for (const p of pieces) p.from.forEach((v, i) => assert.equal(p.position[i * 3], position[v * 3]));
});

test("Los triángulos de cada vértice salen todos", () => {
  const index = Uint32Array.of(0, 1, 2, 2, 1, 3, 3, 4, 2);
  const { first, around } = fans(index, 5);
  assert.deepEqual([0, 1, 2, 3, 4].map((v) => [...around.subarray(first[v], first[v + 1])]), [[0], [0, 1], [0, 1, 2], [1, 2], [2]]);
});

test("Los puntos más fuertes salen repartidos por la foto, y en el mismo orden aunque la tarjeta los dé revueltos", () => {
  const points = Array.from({ length: 900 }, (_, i) => ({ x: i < 700 ? Math.floor(random() * 100) : Math.floor(random() * 1200), y: i < 700 ? Math.floor(random() * 90) : Math.floor(random() * 900), force: Math.floor(random() * 50) }));
  const run = (list) => {
    const floats = new Float32Array(list.length * 8);
    const ints = new Int32Array(floats.buffer);
    list.forEach(({ x, y, force }, i) => {
      ints.set([x, y, 0], i * 8);
      floats[i * 8 + 6] = force;
    });
    return [...strongest(ints, floats, list.length, 1200, 900, 300)].map((i) => list[i]);
  };
  const out = run(points);
  assert.equal(out.length, 300);
  assert.ok(out.filter((p) => p.x > 100 || p.y > 100).length > 150, "la esquina llena no se lleva todo");
  const again = run([...points].sort((a, b) => a.x * 7 % 13 - (b.x * 7) % 13));
  assert.deepEqual(again.map((p) => [p.x, p.y, p.force]), out.map((p) => [p.x, p.y, p.force]));
});

test("Un punto con dos giros sale dos veces, cada una con su seña", () => {
  const signs = new ArrayBuffer(2 * 16 + 4 * 128);
  new Uint32Array(signs)[0] = 2;
  new Uint32Array(signs)[4] = 1;
  new Float32Array(signs).set([0.5, 1.5], 1);
  new Float32Array(signs)[5] = 2.5;
  new Uint8Array(signs, 32).forEach((_, i, all) => (all[i] = i >> 7));
  const out = gathered({ x: [10, 20], y: [1, 2], size: [3, 4], signs });
  assert.equal(out.count, 3);
  assert.deepEqual([[...out.x], [...out.size], [...out.angle]], [[10, 10, 20], [3, 3, 4], [0.5, 1.5, 2.5]]);
  assert.deepEqual([0, 128, 256].map((i) => out.code[i]), [0, 1, 2]);
});

test("Los colores de una foto salen iguales vengan juntos o con el brillo aparte", () => {
  const [w, h] = [16, 8];
  const [r, g, b] = [200, 120, 40];
  const together = { all: new Uint8Array(w * h * 4), offset: 0, stride: w * 4, red: 0 };
  for (let i = 0; i < w * h; i += 1) together.all.set([r, g, b, 255], i * 4);
  const Y = 0.299 * r + 0.587 * g + 0.114 * b;
  const [U, V] = [128 + (b - Y) / 1.772, 128 + (r - Y) / 1.402].map(Math.round);
  const spots = Float32Array.of(0, 0, 9, 5, 100, 100);
  const near = (list) => list.forEach((v, i) => assert.ok(Math.abs(v - [r, g, b][i % 3]) <= 2, `${list}`));
  near([...colorsOf(together, w, h, spots)]);
  near([...smallOf(together, w, h)]);
  assert.ok(grayOf(together, 3, 2, 4, 4).every((v) => Math.abs(v - Y) <= 1));
  for (const [format, across, down] of [["I420", 2, 2], ["I422", 2, 1], ["I444", 1, 1]]) {
    const size = (w / across) * (h / down);
    const all = new Uint8Array(w * h + 2 * size).fill(Math.round(Y), 0, w * h).fill(U, w * h, w * h + size).fill(V, w * h + size);
    const layout = [{ offset: 0, stride: w }, { offset: w * h, stride: w / across }, { offset: w * h + size, stride: w / across }];
    near([...colorsIn({ all, layout }, format, w, h, spots)]);
  }
});

test("Escoger la foto sin volver a mirar lo que ya está quieto da lo mismo que mirarlo todo", () => {
  // Una tira de triángulos, cada uno pegado al anterior y al siguiente.
  const [n, best, love] = [4000, 6, 0.3];
  const near = Int32Array.from({ length: n * 3 }, (_, e) => [Math.floor(e / 3) - 1, Math.floor(e / 3) + 1 < n ? Math.floor(e / 3) + 1 : -1, -1][e % 3]);
  const rated = new Uint32Array(n * best * 2);
  for (let t = 0; t < n; t += 1) for (let k = 0; k < 3; k += 1) rated[(t * best + k) * 2] = ((20000 + Math.floor(random() * 9000)) << 16) | (1 + ((Math.floor(t / 40) + k) % 9));
  const label = new Int32Array(n);
  const score = (t, k) => rated[(t * best + k) * 2] >>> 16;
  const photo = (t, k) => (rated[(t * best + k) * 2] & 65535) - 1;
  const first = (t) => [0, 1, 2].reduce((a, k) => (score(t, k) > score(t, a) ? k : a), 0);
  for (let t = 0; t < n; t += 1) label[t] = photo(t, first(t));
  for (let r = 0, moved = n; r < 12 && moved >= n * 0.001; r += 1) {
    moved = 0;
    for (let t = 0; t < n; t += 1) {
      const value = (k) => score(t, k) / score(t, first(t)) + love * [near[t * 3], near[t * 3 + 1]].filter((o) => o >= 0 && label[o] === photo(t, k)).length;
      const pick = photo(t, [0, 1, 2].reduce((a, k) => (value(k) > value(a) ? k : a), 0));
      if (pick !== label[t]) moved += 1;
      label[t] = pick;
    }
  }
  const out = choose(rated, near, best);
  assert.deepEqual(out, label);
  const seams = (list) => list.reduce((a, v, t) => a + (t > 0 && v !== list[t - 1]), 0);
  assert.ok(seams(joined(out, rated, near, best, 10)) < seams(out));
});

/** Los cuadros de una tira de JPEG, leídos como lo haría cualquier programa. */
function readStrip(bytes, codes, count) {
  const tables = codes.map(({ lengths, symbols }) => {
    const out = new Map();
    let [code, k] = [0, 0];
    lengths.forEach((many, i) => {
      for (let j = 0; j < many; j += 1, k += 1, code += 1) out.set((1 << (i + 1)) | code, symbols[k]);
      code *= 2;
    });
    return out;
  });
  let at = 0;
  const bit = () => {
    const byte = Math.floor(at / 8);
    at += 1;
    return (bytes[byte] >> (7 - ((at - 1) & 7))) & 1;
  };
  const symbol = (table) => {
    let code = 1;
    while (!table.has(code)) code = code * 2 + bit();
    return table.get(code);
  };
  const value = (size) => {
    let v = 0;
    for (let i = 0; i < size; i += 1) v = v * 2 + bit();
    return size && v < 1 << (size - 1) ? v - (1 << size) + 1 : v;
  };
  const last = [0, 0, 0];
  return Array.from({ length: count }, (_, b) => {
    const part = Math.max(0, (b % 6) - 3);
    const table = part ? 2 : 0;
    const out = new Array(64).fill(0);
    last[part] += value(symbol(tables[table]));
    out[0] = last[part];
    for (let i = 1; i < 64; i += 1) {
      const s = symbol(tables[table + 1]);
      if (!s) break;
      i += s >> 4;
      out[i] = value(s & 15);
    }
    return out;
  });
}

test("Lo que se escribe en el JPEG se lee igual", () => {
  const count = 6 * 40;
  const values = Array.from({ length: count }, (_, b) => Array.from({ length: 64 }, (_, i) => (b % 7 === 3 || random() < i / 50 ? 0 : Math.round((random() - 0.5) * (i ? 900 / i : 1000)) + 0)));
  const blocks = new Uint32Array(count * WORDS);
  values.forEach((list, b) => {
    new Int16Array(blocks.buffer, (b * WORDS + 2) * 4, 64).set(list);
    list.forEach((v, i) => (blocks[b * WORDS + (i >> 5)] |= v ? 1 << (i & 31) : 0));
  });
  const codes = countsOf(blocks).map(codesFor);
  for (const { lengths } of codes) assert.ok(lengths.reduce((a, many, i) => a + many / 2 ** (i + 1), 0) < 1, "queda libre el código de puros unos");
  const bytes = stripOf(blocks, codes);
  // Después de cada 255 va un cero.
  const plain = [...bytes].filter((v, i) => {
    if (i && bytes[i - 1] === 255) assert.equal(v, 0);
    return !(i && bytes[i - 1] === 255);
  });
  assert.deepEqual(readStrip(plain, codes, count), values);
});

test("Los códigos del JPEG no pasan de 16 bits aunque unos símbolos salgan millones de veces más que otros", () => {
  const counts = Float64Array.from({ length: 256 }, (_, i) => (i < 40 ? 1.7 ** i : 0));
  const { lengths, symbols } = codesFor(counts);
  assert.equal(lengths.length, 16);
  assert.equal(lengths.reduce((a, b) => a + b), 40);
  assert.deepEqual([...symbols].sort((a, b) => a - b), Array.from({ length: 40 }, (_, i) => i));
  assert.equal(symbols[0], 39);
  assert.ok(lengths.reduce((a, many, i) => a + many / 2 ** (i + 1), 0) < 1);
});

test("El JPEG dice su tamaño, y entre tira y tira va su marca", () => {
  assert.deepEqual([...ZIGZAG.subarray(0, 6)], [0, 1, 8, 16, 9, 2]);
  assert.equal(stepsOf(100)[0].every((v) => v === 1), true);
  const codes = Array.from({ length: 4 }, () => codesFor([5, 3]));
  const parts = jpegOf({ width: 8192, height: 1100, rows: 512, quality: 93, codes, strips: [1, 2, 3].map((v) => Uint8Array.of(v)) });
  const [head, ...rest] = parts.map((p) => [...p]);
  assert.deepEqual(rest, [[1], [255, 0xd0], [2], [255, 0xd1], [3], [255, 0xd9]]);
  const mark = (m) => head.findIndex((v, i) => v === 255 && head[i + 1] === m);
  assert.deepEqual(head.slice(mark(0xc0) + 5, mark(0xc0) + 9), [1100 >> 8, 1100 & 255, 32, 0]);
  assert.deepEqual(head.slice(mark(0xdd) + 4, mark(0xdd) + 6), [(512 * 32) >> 8, 0]);
});
