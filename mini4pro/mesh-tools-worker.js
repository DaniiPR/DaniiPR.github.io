// Aplica un retoque (mesh-tools.js) a un GLB, en otro hilo, y entrega el GLB completo, la copia ligera para el diseño y lo que tiene.
import { readModel, rejoined, withoutTubes, writeGlb } from "./glb.js?v=20261229h";
import { byPart, closeHoles, facts, imageBytes, imageSize, smoothed, withImages, withoutPieces } from "./mesh-tools.js?v=20261231e";
import { buildBvh } from "./bvh.js?v=20261225a";
import { openGpu } from "./bvh-gpu.js?v=20261227f";
import { charts, colorsOf, daylight, matches, openness, scatter, skies } from "./unshade.js?v=20261227h";
import { createUnshader } from "./unshade-gpu.js?v=20261227h";
import { MeshoptSimplifier } from "./vendor/meshopt-simplifier.js?v=1.3";

const count = (n) => n.toLocaleString("es-PR");
const plural = (n, one, many) => `${count(n)} ${n === 1 ? one : many}`;

/** Las imágenes del modelo tal como están: [{bytes, mimeType}]. */
const images = ({ glb }) => (glb.json.images || []).map((image, i) => ({ bytes: imageBytes(glb, i), mimeType: image.mimeType || "image/jpeg" }));

async function drawn({ bytes, mimeType }, width, height) {
  const bitmap = await createImageBitmap(new Blob([bytes], { type: mimeType }), { resizeWidth: width, resizeHeight: height, resizeQuality: "high" });
  const canvas = new OffscreenCanvas(width, height);
  const pen = canvas.getContext("2d", { willReadFrequently: width < 2000 });
  pen.drawImage(bitmap, 0, 0);
  bitmap.close();
  return { canvas, pen };
}

/** Los triángulos que tapan huecos no tienen foto: cada uno lleva el color de la textura en sus esquinas, en una imagen chica aparte. */
async function paint(model, added) {
  const shots = new Map();
  for (const p of model.parts) {
    if (!p.textured || shots.has(p.image)) continue;
    const image = images(model)[p.image];
    const [w, h] = imageSize(image.bytes);
    const [width, height] = [w, h].map((v) => Math.max(1, Math.round(v / 8)));
    const { pen } = await drawn(image, width, height);
    shots.set(p.image, { width, height, data: pen.getImageData(0, 0, width, height).data });
  }
  const { parts, uv } = model;
  const colorOf = (v) => {
    let p = parts.length - 1;
    while (p > 0 && v < parts[p].firstVertex) p -= 1;
    const shot = parts[p].textured && shots.get(parts[p].image);
    if (!shot) return [191, 191, 191];
    const [x, y] = [Math.floor(uv[v * 2] * shot.width), Math.floor(uv[v * 2 + 1] * shot.height)];
    const i = (Math.min(shot.height - 1, Math.max(0, y)) * shot.width + Math.min(shot.width - 1, Math.max(0, x))) * 4;
    return [shot.data[i], shot.data[i + 1], shot.data[i + 2]];
  };
  const shades = new Map();
  const spot = added.map((t) => {
    const color = t.map(colorOf).reduce((s, c) => s.map((v, k) => v + c[k] / 3), [0, 0, 0]).map((v) => Math.min(255, Math.round(v / 4) * 4));
    const key = color.join();
    if (!shades.has(key)) shades.set(key, shades.size);
    return shades.get(key);
  });
  const [DAB, across] = [4, Math.ceil(Math.sqrt(shades.size))];
  const canvas = new OffscreenCanvas(across * DAB, across * DAB);
  const pen = canvas.getContext("2d");
  for (const [key, i] of shades) {
    pen.fillStyle = `rgb(${key})`;
    pen.fillRect((i % across) * DAB, Math.floor(i / across) * DAB, DAB, DAB);
  }
  const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: "image/png" })).arrayBuffer());
  const old = model.position.length / 3;
  const position = new Float32Array(model.position.length + added.length * 9);
  const coords = new Float32Array(uv.length + added.length * 6);
  position.set(model.position);
  coords.set(uv);
  added.forEach((t, i) => t.forEach((v, k) => {
    position.set(model.position.subarray(v * 3, v * 3 + 3), (old + i * 3 + k) * 3);
    coords.set([(spot[i] % across + 0.5) / across, (Math.floor(spot[i] / across) + 0.5) / across], (old + i * 3 + k) * 2);
  }));
  const list = images(model);
  return {
    ...model, position, uv: coords, glb: withImages([...list, { bytes, mimeType: "image/png" }]),
    parts: [...parts, { firstVertex: old, textured: true, image: list.length }],
    extra: Uint32Array.from({ length: added.length * 3 }, (_, i) => old + i),
  };
}

const lighter = (index, position, corners, error) => MeshoptSimplifier.simplify(index, position, 3, Math.min(index.length, Math.floor(corners / 3) * 3), error, ["ErrorAbsolute"])[0];

/** Quita las sombras de las texturas (unshade.js). `amount`: 1, del todo. */
async function unshade(model, amount, progress) {
  const gpu = await openGpu();
  if (!gpu) throw new Error("Para quitar las sombras hace falta la tarjeta gráfica (WebGPU). Prueba con Chrome o Edge al día, en una computadora.");
  let failure = null;
  gpu.device.addEventListener("uncapturederror", ({ error }) => {
    console.warn(error.message);
    failure ||= error.message;
  });
  try {
    const { position, index, uv, parts } = model;
    const list = images(model);
    const shots = new Map();
    for (const p of parts) {
      if (!p.textured || shots.has(p.image)) continue;
      const [width, height] = imageSize(list[p.image].bytes).map((v) => Math.max(1, Math.round(v / 4)));
      const { pen } = await drawn(list[p.image], width, height);
      shots.set(p.image, { width, height, data: pen.getImageData(0, 0, width, height).data });
    }
    if (!shots.size) return null;
    progress(0.1);
    const unshader = createUnshader(gpu, buildBvh(position, index, new Uint8Array(index.length / 3)));
    const spots = scatter(model, 300000);
    const color = colorsOf(spots, parts.map((p) => (p.textured ? shots.get(p.image) : null)));
    const lifted = spots.point.map((v, i) => v + spots.normal[i] * 0.02);
    // Para buscar el sol bastan unos miles de puntos.
    const some = Array.from({ length: 15000 }, (_, i) => i * 20);
    const pick = (list3) => Float32Array.from({ length: some.length * 3 }, (_, i) => list3[some[Math.floor(i / 3)] * 3 + (i % 3)]);
    const [few, fewColors, fewLifted] = [spots.point, color, lifted].map(pick);
    let sun = null;
    let best = 0;
    const DEGREE = Math.PI / 180;
    for (const suns of [() => skies(4 * DEGREE), () => skies(DEGREE, sun, 5 * DEGREE), () => skies(0.25 * DEGREE, sun, 1.25 * DEGREE)]) {
      const tried = suns();
      const score = matches(few, fewColors, tried.length, await unshader.shine(fewLifted, tried));
      const top = score.reduce((m, v, i) => (v > score[m] ? i : m), 0);
      if (score[top] > best) [best, sun] = [score[top], tried[top]];
      if (failure) throw new Error(failure);
    }
    // Con sol de verdad pasa de 0.5; con nubes, o si ya se quitaron, no llega a 0.3.
    if (best < 0.35) return null;
    progress(0.3);
    // Con sol o en sombra de verdad: igual mirando un poco alrededor.
    const around = skies(1.2 * DEGREE, sun, 1.2 * DEGREE);
    const lit = await unshader.shine(lifted, around);
    const sunny = Float32Array.from({ length: spots.part.length }, (_, i) => around.reduce((s, _d, k) => s + lit(i, k), 0) / around.length);
    const ways = skies(20 * DEGREE);
    const light = daylight(spots, color, sunny, openness(spots, ways, await unshader.shine(lifted, ways)), sun);
    if (!light || light.usual < 0.7) return null;
    const chart = charts(index, position.length / 3);
    for (const [i, image] of list.entries()) {
      const mine = parts.map((p, k) => (p.textured && p.image === i ? k : -1)).filter((k) => k >= 0);
      // Los colores de los huecos cerrados son puntos sueltos, no un dibujo.
      if (!mine.length || imageSize(image.bytes)[0] < 256) continue;
      const own = byPart(parts, index);
      const corners = mine.length === parts.length ? index : Uint32Array.from(mine.flatMap((k) => Array.from(own[k][1])));
      const bitmap = await createImageBitmap(new Blob([image.bytes], { type: image.mimeType }), { colorSpaceConversion: "none" });
      const canvas = await unshader.clean(bitmap, { position, uv, index: corners, chart: corners === index ? chart : charts(corners, position.length / 3) }, sun, light, amount, (part) => progress(0.4 + 0.5 * part));
      bitmap.close();
      if (failure) throw new Error(failure);
      list[i] = { bytes: new Uint8Array(await (await canvas.convertToBlob({ type: "image/jpeg", quality: 0.93 })).arrayBuffer()), mimeType: "image/jpeg" };
    }
    return { glb: withImages(list), sun };
  } catch (error) {
    if (failure) throw new Error("La tarjeta gráfica no pudo con esta textura. Redúcela primero y prueba otra vez.");
    throw error;
  } finally {
    gpu.device.destroy();
  }
}

const TOOLS = {
  async shade(model, amount, progress) {
    const done = await unshade(model, amount, progress);
    if (!done) return { said: null, why: "No se reconocen sombras de sol en esta textura. No se cambió nada." };
    const [x, y, z] = done.sun;
    const degrees = (v) => Math.round((v * 180) / Math.PI);
    return { model: { ...model, glb: done.glb }, said: `Sombras quitadas. El sol estaba a ${degrees(Math.asin(z))}° de altura y ${(degrees(Math.atan2(x, y)) + 360) % 360}° de azimut.` };
  },
  clean(model, size) {
    const { index, removed } = withoutPieces(model.position, model.index, size);
    return { model: { ...model, index }, said: removed ? `Se ${removed === 1 ? "quitó" : "quitaron"} ${plural(removed, "pedazo suelto", "pedazos sueltos")}.` : null };
  },
  async holes(model, size) {
    const { index, added, closed, left } = closeHoles(model.position, model.index, size);
    if (!closed) return { said: null };
    const { extra, ...next } = await paint(model, added);
    const all = new Uint32Array(index.length + extra.length);
    all.set(index);
    all.set(extra, index.length);
    return { model: { ...next, index: all }, said: `Se ${closed === 1 ? "cerró" : "cerraron"} ${plural(closed, "hueco", "huecos")}.${left ? ` ${left === 1 ? "Queda 1 más grande" : `Quedan ${count(left)} más grandes`}.` : ""}` };
  },
  smooth: (model, most) => ({ model: { ...model, position: smoothed(model.position, model.index, most) }, said: `Malla alisada. Ningún punto se movió más de ${(most * 100).toLocaleString("es-PR")} cm.` }),
  async less(model, triangles) {
    if (model.index.length <= triangles * 3) return { said: null };
    const index = lighter(model.index, model.position, triangles * 3, 0.05);
    return { model: { ...model, index }, said: `De ${count(model.index.length / 3)} a ${count(index.length / 3)} triángulos, sin alejarse más de 5 cm de la forma.` };
  },
  async texture(model, side) {
    const list = images(model);
    let changed = false;
    for (const [i, image] of list.entries()) {
      const [w, h] = imageSize(image.bytes) || [0, 0];
      const scale = side / Math.max(w, h);
      if (!(scale < 1)) continue;
      const { canvas } = await drawn(image, Math.round(w * scale), Math.round(h * scale));
      list[i] = { bytes: new Uint8Array(await (await canvas.convertToBlob({ type: "image/jpeg", quality: 0.93 })).arrayBuffer()), mimeType: "image/jpeg" };
      changed = true;
    }
    return changed ? { model: { ...model, glb: withImages(list) }, said: `La textura quedó de ${count(side)} píxeles en su lado más largo.` } : { said: null };
  },
};

/** Los GLB, el completo y el ligero. Cada malla se queda en las coordenadas que traía, y los tubos y cables, como estaban. */
function write(model, tubes) {
  const { origin } = model;
  if (Math.hypot(...origin) < 2000) {
    const position = Float32Array.from(model.position, (v, i) => v + origin[i % 3]);
    const [pipes, wires] = [model.pipes, model.wires].map((list) => list.map((one) => ({ ...one, points: one.points.map((q) => q.map((v, k) => v + origin[k])) })));
    model = { ...model, position, pipes, wires, origin: [0, 0, 0] };
  }
  const { parts, index, position } = model;
  const { model: whole, groups } = rejoined(model, tubes);
  const blob = writeGlb(whole, [{ name: "Modelo", corners: byPart(parts, index) }, ...groups]);
  let liteBlob = blob;
  let liteTriangles = index.length / 3;
  if (liteTriangles > 300000) {
    let less = lighter(index, position, 900000, 0.03);
    if (less.length > 1050000) less = lighter(index, position, 900000, 0.06);
    if (less.length && less.length < index.length) {
      liteTriangles = less.length / 3;
      liteBlob = writeGlb(whole, [{ name: "Modelo", corners: byPart(parts, less) }, ...groups]);
    }
  }
  return { blob, liteBlob, liteTriangles };
}

self.addEventListener("message", async ({ data: { file, tool, amount } }) => {
  try {
    await MeshoptSimplifier.ready;
    // Los retoques son para la malla: un tubo suelto se iría con los pedazos sueltos.
    const { bare: model, tubes } = withoutTubes(readModel(await file.arrayBuffer()));
    if (!tool) return self.postMessage({ type: "done", facts: facts(model) });
    self.postMessage({ type: "progress", part: 0.2 });
    const { model: next, said, why } = await TOOLS[tool](model, amount, (part) => self.postMessage({ type: "progress", part: 0.1 + 0.6 * part }));
    if (!next) return self.postMessage({ type: "done", said, why });
    self.postMessage({ type: "progress", part: 0.7 });
    const { parts, index, position, uv, glb } = next;
    const sorted = byPart(parts, index);
    let at = 0;
    const listed = sorted.map(([p, corners]) => ({ ...parts[p], firstTriangle: (at += corners.length / 3) - corners.length / 3, triangles: corners.length / 3 }));
    const all = new Uint32Array(index.length);
    sorted.reduce((to, [, corners]) => (all.set(corners, to), to + corners.length), 0);
    self.postMessage({ type: "done", said, ...write(next, tubes), facts: facts({ glb, parts: listed, position, index: all, uv }) });
  } catch (error) {
    console.error(error);
    self.postMessage({ type: "error", message: error instanceof RangeError ? "No alcanza la memoria para retocar esta malla." : error?.message || String(error) });
  }
});
