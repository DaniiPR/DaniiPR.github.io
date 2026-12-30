// Qué le da sombra a un techo durante el año. Del modelo 3D sale un mapa de alturas visto desde arriba; con él se
// encuentran los techos, lo que se atraviesa entre el techo y el sol, y el perímetro que hay que conservar.
import { close, components, dilate, erode, fillHoles, maximum, mean, median, minimum, minimumDisk, nearest, open, outlines, quantile, rectangle, ringArea } from "./grid.js?v=20261229g";

const RAD = Math.PI / 180;
/** Lo que se deja fuera por quitar menos sol que esto, en % del año. */
export const LEAST = 0.05;
export const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const SIDES = ["norte", "noreste", "este", "sureste", "sur", "suroeste", "oeste", "noroeste"];

/**
 * El sol de un día típico de cada mes, cada 10 minutos: hacia dónde queda (x este, y norte, z arriba), y cuánto pesa su luz
 * directa sobre un techo plano. Los pesos suman 1.
 */
export function sunPath(latitude) {
  const lat = latitude * RAD;
  const suns = [];
  for (let month = 0; month < 12; month += 1) {
    const day = Math.floor(30.4 * month + 15.5);
    const tilt = 23.45 * RAD * Math.sin((2 * Math.PI * (284 + day)) / 365);
    for (let minute = 5; minute < 1440; minute += 10) {
      const hour = (minute / 4 - 180) * RAD;
      const up = Math.sin(lat) * Math.sin(tilt) + Math.cos(lat) * Math.cos(tilt) * Math.cos(hour);
      const height = Math.asin(up);
      if (height < 4 * RAD) continue;
      const azimuth = Math.atan2(-Math.cos(tilt) * Math.sin(hour), Math.cos(lat) * Math.sin(tilt) - Math.sin(lat) * Math.cos(tilt) * Math.cos(hour));
      const air = 1 / (up + 0.50572 * (height / RAD + 6.07995) ** -1.6364);
      const weight = 0.7 ** (air ** 0.678) * up;
      suns.push({ month, azimuth, height, weight, x: Math.sin(azimuth) * Math.cos(height), y: Math.cos(azimuth) * Math.cos(height), z: up });
    }
  }
  const total = suns.reduce((s, q) => s + q.weight, 0);
  for (const s of suns) s.weight /= total;
  return suns;
}

/** El modelo visto desde arriba: la altura de lo más alto en cada celda y el triángulo que la da. NaN donde no hay modelo. */
export function heightMap({ position, index, size }) {
  let cell = 0.1;
  while ((size[0] / cell) * (size[1] / cell) > 3e6) cell += 0.05;
  const w = Math.ceil(size[0] / cell) + 1;
  const h = Math.ceil(size[1] / cell) + 1;
  const x0 = -size[0] / 2;
  const y0 = -size[1] / 2;
  const z = new Float32Array(w * h).fill(NaN);
  const triangle = new Int32Array(w * h).fill(-1);
  const put = (c, height, t) => {
    if (!(z[c] >= height)) {
      z[c] = height;
      triangle[c] = t;
    }
  };
  for (let t = 0; t < index.length / 3; t += 1) {
    const [a, b, c] = [index[t * 3] * 3, index[t * 3 + 1] * 3, index[t * 3 + 2] * 3];
    const ax = (position[a] - x0) / cell - 0.5;
    const ay = (position[a + 1] - y0) / cell - 0.5;
    const bx = (position[b] - x0) / cell - 0.5;
    const by = (position[b + 1] - y0) / cell - 0.5;
    const cx = (position[c] - x0) / cell - 0.5;
    const cy = (position[c + 1] - y0) / cell - 0.5;
    const u0 = Math.max(0, Math.ceil(Math.min(ax, bx, cx)));
    const u1 = Math.min(w - 1, Math.floor(Math.max(ax, bx, cx)));
    const v0 = Math.max(0, Math.ceil(Math.min(ay, by, cy)));
    const v1 = Math.min(h - 1, Math.floor(Math.max(ay, by, cy)));
    const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    let hit = false;
    if (Math.abs(area) > 1e-9) {
      for (let v = v0; v <= v1; v += 1) {
        for (let u = u0; u <= u1; u += 1) {
          const q = ((bx - u) * (cy - v) - (by - v) * (cx - u)) / area;
          const r = ((cx - u) * (ay - v) - (cy - v) * (ax - u)) / area;
          const s = 1 - q - r;
          if (q < -1e-6 || r < -1e-6 || s < -1e-6) continue;
          put(v * w + u, q * position[a + 2] + r * position[b + 2] + s * position[c + 2], t);
          hit = true;
        }
      }
    }
    if (!hit && u1 - u0 < 2 && v1 - v0 < 2) {
      const u = Math.min(w - 1, Math.max(0, Math.round((ax + bx + cx) / 3)));
      const v = Math.min(h - 1, Math.max(0, Math.round((ay + by + cy) / 3)));
      put(v * w + u, (position[a + 2] + position[b + 2] + position[c + 2]) / 3, t);
    }
  }
  return { w, h, cell, x0, y0, z, triangle };
}

/** El color de cada celda, sacado de la textura. `images[i]` = { width, height, data } o null. */
export function colorMap(grid, model, images) {
  const { w, h, cell, x0, y0, triangle } = grid;
  const { position, index, uv, parts } = model;
  const rgb = new Uint8Array(w * h * 3).fill(150);
  const partOf = (t) => parts.find((p) => t >= p.firstTriangle && t < p.firstTriangle + p.triangles);
  for (let i = 0; i < triangle.length; i += 1) {
    const t = triangle[i];
    if (t < 0) continue;
    const part = partOf(t);
    const image = part.textured ? images[part.image] : null;
    if (!image) continue;
    const [a, b, c] = [index[t * 3], index[t * 3 + 1], index[t * 3 + 2]];
    const x = x0 + ((i % w) + 0.5) * cell;
    const y = y0 + (Math.floor(i / w) + 0.5) * cell;
    const [ax, ay, bx, by, cx, cy] = [position[a * 3], position[a * 3 + 1], position[b * 3], position[b * 3 + 1], position[c * 3], position[c * 3 + 1]];
    const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    let q = 1 / 3;
    let r = 1 / 3;
    if (Math.abs(area) > 1e-9) {
      q = Math.min(1, Math.max(0, ((bx - x) * (cy - y) - (by - y) * (cx - x)) / area));
      r = Math.min(1 - q, Math.max(0, ((cx - x) * (ay - y) - (cy - y) * (ax - x)) / area));
    }
    const s = 1 - q - r;
    const wrap = (n) => n - Math.floor(n);
    const u = q * uv[a * 2] + r * uv[b * 2] + s * uv[c * 2];
    const v = q * uv[a * 2 + 1] + r * uv[b * 2 + 1] + s * uv[c * 2 + 1];
    const px = Math.min(image.width - 1, Math.floor((u === 1 ? 1 : wrap(u)) * image.width));
    const py = Math.min(image.height - 1, Math.floor((v === 1 ? 1 : wrap(v)) * image.height));
    const k = (py * image.width + px) * 4;
    rgb[i * 3] = image.data[k];
    rgb[i * 3 + 1] = image.data[k + 1];
    rgb[i * 3 + 2] = image.data[k + 2];
  }
  return rgb;
}

/** Lo verde de cada celda: más de 0.06 suele ser una planta. */
function greenness(rgb) {
  const out = new Float32Array(rgb.length / 3);
  for (let i = 0; i < out.length; i += 1) {
    const [r, g, b] = [rgb[i * 3] + 1, rgb[i * 3 + 1] + 1, rgb[i * 3 + 2] + 1];
    out[i] = (2 * g - r - b) / (r + g + b);
  }
  return out;
}

const filled = (z, value) => Float32Array.from(z, (v) => (Number.isFinite(v) ? v : value));
const share = (cells, test) => cells.reduce((s, c) => s + (test(c) ? 1 : 0), 0) / (cells.length || 1);
const cellsOf = (label, id) => {
  const out = [];
  for (let i = 0; i < label.length; i += 1) if (label[i] === id) out.push(i);
  return out;
};

/**
 * Los techos que hay en el modelo: superficies parejas, de 4 m² o más, por encima de lo que las rodea. `label` dice a cuál
 * pertenece cada celda y `suggested` los que parecen ser de la propiedad (el edificio más al centro y lo que está pegado).
 */
export function findRoofs(grid, rgb) {
  const { w, h, cell } = grid;
  const z = median(filled(grid.z, -99), w, h, 1);
  const top = maximum(z, w, h, 2);
  const low = minimum(z, w, h, 2);
  const flat = Uint8Array.from(z, (v, i) => (v > -90 && top[i] - low[i] < 0.75 * (cell * 4) ? 1 : 0));
  const green = mean(Float32Array.from(greenness(rgb), (g) => (g > 0.06 ? 1 : 0)), w, h, 3);
  const { cells } = components(flat, w, h);
  const label = new Int32Array(w * h);
  const roofs = [];
  const reach = Math.round(2 / cell);
  for (const mine of cells) {
    const area = mine.length * cell * cell;
    if (area < 4 || share(mine, (c) => green[c] > 0.5) > 0.5) continue;
    // Una franja de 2 m alrededor de la mancha: si queda más abajo, es un techo y no el patio.
    const [x0, x1, y0, y1] = mine.reduce(([a, b, c, d], i) => [Math.min(a, i % w), Math.max(b, i % w), Math.min(c, Math.floor(i / w)), Math.max(d, Math.floor(i / w))], [w, 0, h, 0]);
    const [bx, by] = [Math.max(0, x0 - reach - 1), Math.max(0, y0 - reach - 1)];
    const [bw, bh] = [Math.min(w, x1 + reach + 2) - bx, Math.min(h, y1 + reach + 2) - by];
    const box = new Uint8Array(bw * bh);
    for (const c of mine) box[(Math.floor(c / w) - by) * bw + (c % w) - bx] = 1;
    const wide = dilate(box, bw, bh, reach);
    const around = [];
    wide.forEach((on, i) => {
      const v = z[(Math.floor(i / bw) + by) * w + (i % bw) + bx];
      if (on && !box[i] && v > -90) around.push(v);
    });
    if (around.length < 20) continue;
    const height = quantile(mine.map((c) => z[c]), 0.5);
    const over = height - quantile(around, 0.1);
    if (over < 1.8) continue;
    const id = roofs.length + 1;
    for (const c of mine) label[c] = id;
    const center = mine.reduce((s, c) => [s[0] + (c % w), s[1] + Math.floor(c / w)], [0, 0]).map((s) => s / mine.length);
    roofs.push({ id, area, height, over, center });
  }
  // La orilla de cada techo no salió pareja: se le devuelve mientras siga a su altura.
  for (let step = 0; step < 3; step += 1) {
    const add = [];
    for (let y = 1; y < h - 1; y += 1) {
      for (let x = 1; x < w - 1; x += 1) {
        const i = y * w + x;
        if (label[i] || z[i] < -90) continue;
        for (const n of [i - 1, i + 1, i - w, i + w]) {
          if (label[n] && Math.abs(z[n] - z[i]) < 0.3) {
            add.push([i, label[n]]);
            break;
          }
        }
      }
    }
    for (const [i, id] of add) label[i] = id;
  }
  const suggested = suggestRoofs(roofs, label, w, h, cell);
  return { roofs, label, suggested };
}

function suggestRoofs(roofs, label, w, h, cell) {
  const middle = Math.hypot(w, h) / 2;
  const score = (r) => Math.min(r.area, 150) * (1 - Math.hypot(r.center[0] - w / 2, r.center[1] - h / 2) / middle) ** 2;
  const first = roofs.slice().sort((a, b) => score(b) - score(a))[0];
  if (!first) return [];
  const chosen = new Set([first.id]);
  for (let grew = true; grew; ) {
    grew = false;
    const near = dilate(Uint8Array.from(label, (v) => (chosen.has(v) ? 1 : 0)), w, h, Math.round(0.5 / cell));
    const touch = new Map();
    near.forEach((on, i) => {
      if (on && label[i] && !chosen.has(label[i])) touch.set(label[i], (touch.get(label[i]) || 0) + 1);
    });
    for (const [id, n] of touch) {
      if (n * cell * cell < 0.5) continue;
      chosen.add(id);
      grew = true;
    }
  }
  return [...chosen];
}

/** El edificio que forman los techos escogidos, su altura en cada celda y los puntos del techo desde donde se mira el sol. */
export function buildingOf(grid, { label }, chosen, spacing = 0.5) {
  const { w, h, cell } = grid;
  const ids = new Set(chosen);
  const roof = Uint8Array.from(label, (v) => (ids.has(v) ? 1 : 0));
  const pad = Math.round(1.2 / cell);
  // Con un margen, para que cerrar los huecos no se pegue al borde del modelo.
  const [W, H] = [w + 2 * pad, h + 2 * pad];
  const wide = new Uint8Array(W * H);
  roof.forEach((v, i) => {
    if (v) wide[(Math.floor(i / w) + pad) * W + (i % w) + pad] = 1;
  });
  const shut = fillHoles(close(wide, W, H, Math.round(1 / cell)), W, H);
  const inside = Uint8Array.from(roof, (_, i) => shut[(Math.floor(i / w) + pad) * W + (i % w) + pad]);
  const z = median(filled(grid.z, -99), w, h, 1);
  const from = nearest(roof, w, h);
  const level = median(Float32Array.from(from, (c) => (c < 0 ? 0 : z[c])), w, h, 2);
  const flat = maximum(z, w, h, 2).map((v, i) => v - minimumAt(z, w, h, i));
  const usable = open(Uint8Array.from(erode(inside, w, h, Math.round(0.4 / cell), true), (v, i) => (v && roof[i] && flat[i] < 0.3 ? 1 : 0)), w, h, Math.round(0.4 / cell), true);
  const step = Math.max(1, Math.round(spacing / cell));
  const points = [];
  usable.forEach((v, i) => {
    if (v && (i % w) % step === 0 && Math.floor(i / w) % step === 0) points.push(i);
  });
  return { inside, roof, level, points, area: inside.reduce((s, v) => s + v, 0) * cell * cell };
}

function minimumAt(z, w, h, i) {
  const [x, y] = [i % w, Math.floor(i / w)];
  let low = Infinity;
  for (let v = Math.max(0, y - 2); v <= Math.min(h - 1, y + 2); v += 1) for (let u = Math.max(0, x - 2); u <= Math.min(w - 1, x + 2); u += 1) low = Math.min(low, z[v * w + u]);
  return low;
}

/** Dónde está cada punto del techo, 15 cm por encima, en metros: [x, y, z, x, y, z…]. */
export function roofPoints(grid, points) {
  const out = new Float32Array(points.length * 3);
  points.forEach((c, k) => {
    out[k * 3] = grid.x0 + ((c % grid.w) + 0.5) * grid.cell;
    out[k * 3 + 1] = grid.y0 + (Math.floor(c / grid.w) + 0.5) * grid.cell;
    out[k * 3 + 2] = grid.z[c] + 0.15;
  });
  return out;
}

/** Cuánto sol tapa cada celda que no es del edificio. Sirve para saber qué objetos vale la pena mirar. */
function blockingCells(grid, building, suns, z, tall) {
  const { w, h, cell } = grid;
  const score = new Float32Array(w * h);
  const own = dilate(building.inside, w, h, 3, true);
  const external = Uint8Array.from(z, (v, i) => (!own[i] || (building.inside[i] && v > building.level[i] + 1.5) ? 1 : 0));
  const every = Math.max(1, Math.floor(building.points.length / 700));
  const points = building.points.filter((_, i) => i % every === 0);
  for (const s of suns) {
    const flat = Math.cos(s.height);
    const [dx, dy, dz] = [s.x / flat, s.y / flat, (s.z / flat) * cell];
    for (const c of points) {
      let height = z[c] + 0.15 + dz * 3;
      let x = (c % w) + 0.5 + dx * 3;
      let y = Math.floor(c / w) + 0.5 + dy * 3;
      while (height < tall && x >= 0 && y >= 0 && x < w && y < h) {
        const n = Math.floor(y) * w + Math.floor(x);
        if (external[n] && z[n] > height) score[n] += s.weight / points.length;
        x += dx;
        y += dy;
        height += dz;
      }
    }
  }
  return score;
}

/**
 * Parte lo que se atraviesa entre el techo y el sol en objetos con nombre: casas vecinas, árboles, postes y otros.
 * Devuelve `label` (0 = el edificio y el terreno), los objetos y el nivel del suelo debajo de cada uno.
 */
export function findObjects(grid, rgb, building, suns) {
  const { w, h, cell } = grid;
  const r = (m) => Math.max(1, Math.round(m / cell));
  const area = (cells) => cells.length * cell * cell;
  const { inside, level, points } = building;
  const z = filled(grid.z, -99);
  const tall = z.reduce((m, v) => Math.max(m, v), -99);
  const score = blockingCells(grid, building, suns, z, tall);
  const shade = greenness(rgb);
  const rough = median(z, w, h, 2).map((v, i) => Math.abs(z[i] - v));
  const low = quantile(points.map((c) => z[c]), 0.02);
  const base = minimumDisk(Float32Array.from(z, (v) => (v < -90 ? 99 : v)), w, h, r(1.2));
  const soft = median(z, w, h, 1);
  const slope = maximum(soft, w, h, 1);
  const bottom = minimum(soft, w, h, 1);
  for (let i = 0; i < slope.length; i += 1) slope[i] -= bottom[i];
  const high = Uint8Array.from(z, (v, i) => (v > low + 0.25 && (!inside[i] || v > level[i] + 0.3) ? 1 : 0));
  const green = mean(Float32Array.from(shade, (g) => (g > 0.06 ? 1 : 0)), w, h, 3).map((v) => (v > 0.5 ? 1 : 0));
  const bumpy = mean(rough, w, h, 3);
  const near = dilate(Uint8Array.from(score, (v) => (v > 1e-6 ? 1 : 0)), w, h, r(2));
  const own = dilate(inside, w, h, r(0.2));
  const label = new Int32Array(w * h);
  const kinds = [];
  const harmless = new Uint8Array(w * h);
  const grow = (cells, m) => {
    const mask = new Uint8Array(w * h);
    for (const c of cells) mask[c] = 1;
    return dilate(mask, w, h, r(m));
  };
  const mark = (test, kind) => {
    kinds.push(kind);
    for (let i = 0; i < label.length; i += 1) if (test(i)) label[i] = kinds.length;
  };
  const shades = (cells) => cells.some((c) => score[c] >= 1e-6);

  // Partes planas de 5 m² o más: los techos de al lado.
  for (const cells of components(open(Uint8Array.from(high, (v, i) => (v && slope[i] < 2 * cell && !inside[i] ? 1 : 0)), w, h, r(0.25)), w, h).cells) {
    if (area(cells) < 5 || share(cells, (c) => green[c]) > 0.6) continue;
    const wide = grow(cells, 0.4);
    if (!shades(cells)) {
      wide.forEach((v, i) => {
        if (v && !green[i]) harmless[i] = 1;
      });
    } else mark((i) => wide[i] && high[i] && !label[i] && !own[i], "Casa vecina");
  }

  // Lo demás: lo ancho es un árbol o un equipo; lo fino, un poste o un cable.
  const taken = dilate(Uint8Array.from(label, (v) => (v ? 1 : 0)), w, h, 1);
  const rest = Uint8Array.from(high, (v, i) => (v && !harmless[i] && !taken[i] && (!own[i] || green[i] || bumpy[i] > 0.12) ? 1 : 0));
  const core = dilate(open(rest, w, h, r(0.35)), w, h, r(0.6));
  const bush = Uint8Array.from(rest, (v, i) => (v && core[i] ? 1 : 0));
  const thin = Uint8Array.from(rest, (v, i) => (v && !core[i] ? 1 : 0));
  for (const [mask, isBush, join] of [[bush, true, 0.5], [thin, false, 0.8]]) {
    const near2 = Uint8Array.from(mask, (v, i) => (v && near[i] ? 1 : 0));
    for (const group of components(dilate(near2, w, h, r(join)), w, h, true).cells) {
      const cells = group.filter((c) => near2[c]);
      if (area(cells) < 0.15 || !shades(cells)) continue;
      const [, long] = rectangle(cells, w).map((v) => v * cell);
      const up = quantile(cells.map((c) => z[c] - base[c]), 0.9);
      const leafy = share(cells, (c) => green[c]);
      if (isBush && share(cells, (c) => own[c]) > 0.8 && !leafy && quantile(cells.map((c) => z[c] - level[c]), 0.9) < 1.5) continue; // tanques y consolas del propio techo
      let kind = "Árbol";
      if (isBush && area(cells) < 3 && leafy < 0.3) kind = up > 3 ? "Poste" : "Objeto";
      if (!isBush) kind = long > 2.5 ? "Cable" : up > 3 ? "Poste" : "Objeto";
      const mine = new Set(cells);
      mark((i) => mine.has(i), kind);
    }
  }

  // Un árbol se queda solo con lo verde; una chimenea o un poste que lo toca es otro objeto.
  const leaf = mean(Float32Array.from(shade, (g) => (g > 0.04 ? 1 : 0)), w, h, 2);
  for (let id = 1, n = kinds.length; id <= n; id += 1) {
    if (kinds[id - 1] !== "Árbol") continue;
    let cells = cellsOf(label, id);
    if (share(cells, (c) => green[c]) <= 0.3) continue;
    const mine = new Set(cells);
    for (const group of components(grow(cells, 0.15), w, h, true).cells) {
      const part = group.filter((c) => mine.has(c));
      if (part.length && share(part, (c) => green[c]) < 0.15) for (const c of part) label[c] = 0;
    }
    cells = cells.filter((c) => label[c] === id);
    const dry = new Uint8Array(w * h);
    for (const c of cells) if (leaf[c] < 0.15) dry[c] = 1;
    for (const part of components(open(dry, w, h, r(0.3)), w, h).cells) {
      const [a, b] = rectangle(part, w).map((v) => v * cell + cell);
      if (area(part) <= 0.5 || area(part) >= 6 || area(part) / Math.max(a * b, 0.01) <= 0.6 || quantile(part.map((c) => z[c] - base[c]), 0.9) <= 3) continue;
      const wide = grow(part, 0.2);
      mark((i) => wide[i] && label[i] === id, "Poste");
    }
  }

  // Los pedazos de una misma casa, y las franjas de su orilla, son un solo objeto.
  for (let id = 1; id <= kinds.length; id += 1) {
    const kind = kinds[id - 1];
    const cells = cellsOf(label, id);
    if (!cells.length || kind === "Cable") continue;
    if (kind !== "Casa vecina" && (share(cells, (c) => green[c]) > 0.3 || area(cells) > 8)) continue;
    const touch = new Set();
    grow(cells, 0.5).forEach((v, i) => {
      if (v && label[i] && label[i] !== id && kinds[label[i] - 1] === "Casa vecina") touch.add(label[i]);
    });
    if (!touch.size) continue;
    const into = kind === "Casa vecina" ? Math.min(id, ...touch) : [...touch][0];
    const gone = new Set(kind === "Casa vecina" ? [id, ...touch] : [id]);
    for (let i = 0; i < label.length; i += 1) if (gone.has(label[i])) label[i] = into;
  }
  kinds.forEach((kind, k) => {
    if (kind !== "Casa vecina") return;
    const cells = cellsOf(label, k + 1);
    if (!cells.length) return;
    const mask = new Uint8Array(w * h);
    for (const c of cells) mask[c] = 1;
    close(mask, w, h, r(0.6)).forEach((v, i) => {
      if (v && high[i] && !label[i] && !own[i]) label[i] = k + 1;
    });
  });

  // El suelo debajo de un objeto es el que tiene alrededor.
  const ground = Float32Array.from(base, (v) => (v > 90 ? low - 3 : v));
  const objects = [];
  kinds.forEach((kind, k) => {
    const cells = cellsOf(label, k + 1);
    if (!cells.length) return;
    const wide = grow(cells, 1.8);
    const around = [];
    wide.forEach((v, i) => {
      if (v && !label[i] && !inside[i] && z[i] > -90) around.push(z[i]);
    });
    const floor = around.length ? quantile(around, 0.3) : Infinity;
    for (const c of cells) ground[c] = Math.min(ground[c], floor);
    if (kind === "Cable") {
      // Un cable es más fino que la malla: lo que quedó de él no se cuenta. Los que se encontraron en las fotos van aparte, en `wireShade`.
      for (const c of cells) label[c] = 0;
      return;
    }
    objects.push({ id: k + 1, kind, cells });
  });
  // Del que más puede tapar al que menos, con números seguidos.
  objects.sort((a, b) => b.cells.reduce((s, c) => s + score[c], 0) - a.cells.reduce((s, c) => s + score[c], 0));
  const kept = objects.slice(0, 30);
  label.fill(0);
  kept.forEach((o, i) => {
    o.id = i + 1;
    for (const c of o.cells) label[c] = o.id;
  });
  return { label, objects: kept, ground: median(ground, w, h, 2) };
}

/** A qué objeto pertenece cada triángulo: 0 es el edificio y el terreno. */
export function labelTriangles(model, grid, building, found) {
  const { position, index } = model;
  const { w, h, cell, x0, y0 } = grid;
  const wide = found.label.slice();
  // 30 cm alrededor, para llevarse las orillas y las paredes.
  const from = nearest(Uint8Array.from(found.label, (v) => (v ? 1 : 0)), w, h);
  const reach = (0.3 / cell) ** 2;
  from.forEach((c, i) => {
    if (c >= 0 && !wide[i] && ((c % w) - (i % w)) ** 2 + (Math.floor(c / w) - Math.floor(i / w)) ** 2 <= reach + 1e-6) wide[i] = found.label[c];
  });
  const out = new Uint8Array(index.length / 3);
  for (let t = 0; t < out.length; t += 1) {
    const [a, b, c] = [index[t * 3] * 3, index[t * 3 + 1] * 3, index[t * 3 + 2] * 3];
    const u = Math.min(w - 1, Math.max(0, Math.floor(((position[a] + position[b] + position[c]) / 3 - x0) / cell)));
    const v = Math.min(h - 1, Math.max(0, Math.floor(((position[a + 1] + position[b + 1] + position[c + 1]) / 3 - y0) / cell)));
    const i = v * w + u;
    if (!wide[i]) continue;
    const z = (position[a + 2] + position[b + 2] + position[c + 2]) / 3;
    if (z >= (building.inside[i] ? building.level[i] : found.ground[i]) + 0.25) out[t] = wide[i];
  }
  return out;
}

/** Lo que mide el sol visto desde aquí, del centro a la orilla (rad). */
const SUN = 0.00465;
/** Qué parte del disco del sol queda de un lado de una raya que pasa a `v` radios del centro. */
const side = (v) => (v <= -1 ? 0 : v >= 1 ? 1 : 0.5 + (v * Math.sqrt(1 - v * v) + Math.asin(v)) / Math.PI);

/**
 * Qué parte del sol tapan los cables, de 0 a 1, para cada punto del techo y cada posición del sol; donde algo ya lo tapa entero (`masks`), 0.
 * `wires`: [{points, diameter}], derechos vistos desde arriba y con puntos igual de separados. Un cable a más de un par de metros nunca tapa
 * el sol completo: mide menos que él.
 */
export function wireShade(wires, points, suns, masks) {
  const n = suns.length;
  const out = new Float32Array((points.length / 3) * n);
  for (const { points: path, diameter } of wires) {
    const last = path.length - 1;
    const from = path[0];
    const chord = path[last].map((v, k) => v - from[k]);
    const long = Math.hypot(...chord);
    if (!(long > 0.01)) continue;
    const [ex, ey, ez] = chord.map((v) => v / long);
    // Lo que cuelga por debajo de la recta entre las puntas.
    const sag = path.map((p, k) => p[2] - from[2] - (chord[2] * k) / last);
    for (let s = 0; s < n; s += 1) {
      const { x, y, z } = suns[s];
      // Lo más cerca que pasa el rayo de la recta entre las puntas: `u` a lo largo del cable y `off` a un lado.
      const same = x * ex + y * ey + z * ez;
      const [nx, ny, nz] = [y * ez - z * ey, z * ex - x * ez, x * ey - y * ex];
      const den = nx * nx + ny * ny + nz * nz;
      if (den < 1e-4) continue;
      const size = Math.sqrt(den);
      const [ux, uy, uz] = [(ex - same * x) / den, (ey - same * y) / den, (ez - same * z) / den];
      for (let i = 0, k = s; i < points.length; i += 3, k += n) {
        const [a, b, c] = [points[i] - from[0], points[i + 1] - from[1], points[i + 2] - from[2]];
        const u = a * ux + b * uy + c * uz;
        if (u < -1 || u > long + 1) continue;
        const near = Math.max(0, Math.min(last, (u / long) * last));
        const off = (a * nx + b * ny + (c - sag[Math.round(near)]) * nz) / size;
        if (off > 0.5 || off < -0.5 || masks[k]) continue;
        // Va cerca: ahora con el tramo de cable que le toca.
        let j = Math.min(last - 1, Math.floor(near));
        let part = 0;
        for (let turn = 0; turn < 4; turn += 1) {
          const [p, q] = [path[j], path[j + 1]];
          let [fx, fy, fz] = [q[0] - p[0], q[1] - p[1], q[2] - p[2]];
          const step = Math.hypot(fx, fy, fz);
          [fx, fy, fz] = [fx / step, fy / step, fz / step];
          const [wx, wy, wz] = [points[i] - p[0], points[i + 1] - p[1], points[i + 2] - p[2]];
          const [mx, my, mz] = [y * fz - z * fy, z * fx - x * fz, x * fy - y * fx];
          const wide = mx * mx + my * my + mz * mz;
          const [alike, toCable, toSun] = [x * fx + y * fy + z * fz, wx * fx + wy * fy + wz * fz, wx * x + wy * y + wz * z];
          const at = (toCable - alike * toSun) / wide / step;
          const next = Math.max(0, Math.min(last - 1, j + Math.max(-3, Math.min(3, Math.floor(at)))));
          if (next !== j && turn < 3) {
            j = next;
            continue;
          }
          const away = (alike * toCable - toSun) / wide;
          if (away > 0.01 && at > -0.05 && at < 1.05) {
            // Qué franja del disco del sol tapa: el cable casi siempre es más fino que él.
            const [middle, half] = [Math.abs(wx * mx + wy * my + wz * mz) / Math.sqrt(wide) / away / SUN, diameter / 2 / away / SUN];
            part = side(middle + half) - side(middle - half);
          }
          break;
        }
        if (part) out[k] = Math.min(1, out[k] + part);
      }
    }
  }
  return out;
}

/**
 * `masks[p * suns.length + s]`: qué objetos (bit = número) tapan el sol s en el punto p; `wired`: lo de `wireShade`, que se suma al total y
 * va también aparte. Todo en % del sol directo del año.
 */
export function summarize(masks, count, suns, objects, wired = null) {
  const n = suns.length;
  const monthly = new Array(12).fill(0);
  for (const s of suns) monthly[s.month] += s.weight;
  const by = new Map(objects.map((o) => [o.id, new Array(12).fill(0)]));
  const total = new Array(12).fill(0);
  const wires = new Array(12).fill(0);
  let own = 0;
  const points = new Float32Array(count);
  for (let p = 0; p < count; p += 1) {
    for (let s = 0; s < n; s += 1) {
      const m = masks[p * n + s];
      const { weight, month } = suns[s];
      if (!m) {
        const part = wired?.[p * n + s];
        if (!part) continue;
        wires[month] += weight * part;
        total[month] += weight * part;
        points[p] += weight * part * 100;
        continue;
      }
      if (m & 1) own += weight;
      if (m >>> 1) {
        total[month] += weight;
        points[p] += weight * 100;
        for (const [id, list] of by) if ((m >>> id) & 1) list[month] += weight;
      }
    }
  }
  const pct = (list) => {
    const year = (list.reduce((a, b) => a + b, 0) / count) * 100;
    const months = list.map((v, i) => (monthly[i] ? (v / count / monthly[i]) * 100 : 0));
    return { year, months, worst: months.indexOf(Math.max(...months)) };
  };
  return { total: pct(total), wires: wired && pct(wires), own: (own / count) * 100, points, objects: objects.map((o) => ({ ...o, ...pct(by.get(o.id)) })) };
}

/** Lo que hay que conservar: el edificio con 1.5 m alrededor y cada objeto con 0.6 m, en una sola pieza. En metros. */
export function perimeter(grid, building, label, ids) {
  const { w, h, cell, x0, y0 } = grid;
  const keep = new Set(ids);
  const pad = Math.round(9 / cell);
  const [W, H] = [w + 2 * pad, h + 2 * pad];
  const lift = (mask) => {
    const out = new Uint8Array(W * H);
    for (let i = 0; i < mask.length; i += 1) if (mask[i]) out[(Math.floor(i / w) + pad) * W + (i % w) + pad] = 1;
    return out;
  };
  const a = dilate(lift(building.inside), W, H, Math.round(1.5 / cell));
  const b = dilate(lift(Uint8Array.from(label, (v) => (keep.has(v) ? 1 : 0))), W, H, Math.round(0.6 / cell));
  for (let i = 0; i < a.length; i += 1) a[i] |= b[i];
  let mask = close(a, W, H, Math.round(2 / cell));
  for (let m = 3; m < 9 && components(mask, W, H).cells.length > 1; m += 1) mask = close(a, W, H, Math.round(m / cell));
  const rings = outlines(fillHoles(mask, W, H), W, H, 0.3 / cell).filter((r) => ringArea(r) * cell * cell > 0.5);
  const inner = Uint8Array.from(building.inside, (_, i) => mask[(Math.floor(i / w) + pad) * W + (i % w) + pad]);
  return {
    mask: inner,
    rings: rings.map((r) => r.map(([x, y]) => [x0 + (x - pad) * cell, y0 + (y - pad) * cell])),
    area: rings.reduce((s, r) => s + ringArea(r), 0) * cell * cell,
  };
}

/** De qué lado del techo queda un objeto y a qué distancia, y cuánto de su orilla no tiene modelo. */
export function describe(grid, building, object, label) {
  const { w, h, cell, z } = grid;
  const { cells } = object;
  const mid = (list) => list.reduce((s, c) => [s[0] + (c % w), s[1] + Math.floor(c / w)], [0, 0]).map((v) => v / list.length);
  const [rx, ry] = mid(building.points);
  const [ox, oy] = mid(cells);
  const side = SIDES[((Math.round(Math.atan2(ox - rx, oy - ry) / (45 * RAD)) % 8) + 8) % 8];
  const some = building.points.filter((_, i) => i % 7 === 0);
  let away = Infinity;
  for (let i = 0; i < cells.length; i += 3) for (const p of some) away = Math.min(away, ((cells[i] % w) - (p % w)) ** 2 + (Math.floor(cells[i] / w) - Math.floor(p / w)) ** 2);
  const mask = new Uint8Array(w * h);
  for (const c of cells) mask[c] = 1;
  let edge = 0;
  let empty = 0;
  dilate(mask, w, h, Math.round(0.6 / cell)).forEach((v, i) => {
    if (!v || mask[i]) return;
    edge += 1;
    if (!Number.isFinite(z[i])) empty += 1;
  });
  const onBorder = share(cells, (c) => c % w < 3 || c % w > w - 4 || Math.floor(c / w) < 3 || Math.floor(c / w) > h - 4) > 0.005;
  const roof = quantile(building.points.map((c) => z[c]), 0.5);
  return {
    side,
    distance: Math.sqrt(away) * cell,
    over: quantile(cells.map((c) => z[c]), 0.98) - roof,
    area: cells.length * cell * cell,
    unseen: empty / (edge || 1),
    cut: onBorder || empty / (edge || 1) > 0.3,
    center: [ox, oy],
    label,
  };
}

/**
 * Hasta dónde llega el modelo hacia cada lado por donde pasa el sol. `missed` es cuánto tendría que sobresalir del techo algo
 * que esté más allá para dar sombra con el sol a 10° o más.
 */
export function reachOf(grid, building, suns) {
  const { w, h, cell, z } = grid;
  const some = building.points.filter((_, i) => i % 7 === 0);
  const out = [];
  SIDES.forEach((side, k) => {
    const angle = k * 45 * RAD;
    const here = suns.filter((s) => Math.abs(((s.azimuth - angle + 3 * Math.PI) % (2 * Math.PI)) - Math.PI) < 22.5 * RAD);
    const sun = here.reduce((s, q) => s + q.weight, 0) * 100;
    if (sun < 0.5) return;
    const far = some.map((c) => {
      let gap = 0;
      for (let d = 2; d < 80; d += 0.2) {
        const x = Math.floor((c % w) + 0.5 + (Math.sin(angle) * d) / cell);
        const y = Math.floor(Math.floor(c / w) + 0.5 + (Math.cos(angle) * d) / cell);
        gap = x >= 0 && y >= 0 && x < w && y < h && Number.isFinite(z[y * w + x]) ? 0 : gap + 1;
        if (gap > 10) return d - 2;
      }
      return 80;
    });
    const distance = quantile(far, 0.5);
    out.push({ side, distance, missed: distance * Math.tan(Math.max(10 * RAD, Math.min(...here.map((s) => s.height)))), sun });
  });
  return out;
}
