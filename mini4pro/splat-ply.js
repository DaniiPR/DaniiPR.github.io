// Las gotas (gaussian splats) de un .ply como los que guarda cualquier programa, pasadas al orden de vendor/splatjs, y dónde está lo que se
// ve en ellas. Sin DOM: también corre en las pruebas.

import { within } from "./dense.js?v=20261231e";

/** Números por gota: posición 3, escala 3 (logaritmo), giro 4 (w, x, y, z), color 3, opacidad 1 (logit) y 2 de relleno. */
export const STRIDE = 16;
const PLACE = { x: 0, y: 1, z: 2, scale_0: 3, scale_1: 4, scale_2: 5, rot_0: 6, rot_1: 7, rot_2: 8, rot_3: 9, f_dc_0: 10, f_dc_1: 11, f_dc_2: 12, opacity: 13 };
const HEADER = 65536;

/** {data, n, sh, shK, dc: "sh"} de un .ply de gotas en binario. */
export function readPly(buffer) {
  const head = new TextDecoder("latin1").decode(new Uint8Array(buffer, 0, Math.min(HEADER, buffer.byteLength)));
  const end = head.indexOf("end_header");
  if (!head.startsWith("ply") || end < 0) throw new Error("Ese archivo no es un .ply.");
  const lines = head.slice(0, end).split(/\r?\n/);
  const n = Number(lines.find((l) => l.startsWith("element vertex"))?.split(/\s+/)[2]);
  const props = lines.filter((l) => l.startsWith("property")).map((l) => l.trim().split(/\s+/));
  const names = props.map((p) => p.at(-1));
  if (!names.includes("scale_0") || !names.includes("f_dc_0")) throw new Error(names.includes("packed_position") ? "Ese .ply está comprimido. Guárdalo sin comprimir." : "Ese .ply no trae un splat: es una nube de puntos o una malla.");
  if (!lines.some((l) => l.startsWith("format binary_little_endian")) || props.some((p) => p[1] !== "float" && p[1] !== "float32")) throw new Error("Ese .ply viene en un formato que la página no lee.");
  const from = head.indexOf("\n", end) + 1;
  const wide = names.length;
  if (!(n > 0) || buffer.byteLength < from + n * wide * 4) throw new Error("Ese .ply está incompleto.");
  // Los números pueden caer en cualquier byte: una copia los deja alineados.
  const raw = new Float32Array(buffer.slice(from, from + n * wide * 4));
  const rest = names.filter((name) => name.startsWith("f_rest_")).length;
  const shK = [0, 9, 24, 45].includes(rest) ? rest / 3 : 0;
  const data = new Float32Array(n * STRIDE);
  const sh = shK ? new Float32Array(n * shK * 3) : null;
  const moves = names.map((name, i) => [i, PLACE[name]]).filter(([, to]) => to !== undefined);
  const first = names.indexOf("f_rest_0");
  for (let i = 0; i < n; i += 1) {
    for (const [a, b] of moves) data[i * STRIDE + b] = raw[i * wide + a];
    if (sh) sh.set(raw.subarray(i * wide + first, i * wide + first + shK * 3), i * shK * 3);
  }
  return { data, n, sh, shK, dc: "sh" };
}

/** La opacidad (logit) de una gota escondida: no se dibuja ni se guarda. */
export const HIDDEN = -20;

/** Lo que una gota se puede salir del área sin que parezca una mancha en el borde, lo que puede quedar por debajo del suelo y de qué tamaño es niebla si flota sobre lo que hay (m). */
const OVER = 0.3;
const UNDER = 1;
const FOG = 0.15;
/** Lo que puede asomarse una gota grande sobre lo que hay (m). */
const RISE = 0.6;
/** Y mientras aprende (m): menos, para que al final casi no haya que quitar nada y el techo quede parejo. */
const EARLY = 0.3;
/** Hasta dónde se ve una gota, en veces su tamaño, y hacia dónde se mira si se sale. */
const REACH = 3;
const AROUND = Array.from({ length: 8 }, (_, i) => [Math.cos((i * Math.PI) / 4), Math.sin((i * Math.PI) / 4)]);

/** Lo que mide la gota que empieza en `at`: [xx, xy, yy, zz] de su covarianza. */
function spreadOf(data, at) {
  const long = Math.hypot(data[at + 6], data[at + 7], data[at + 8], data[at + 9]) || 1;
  const [w, x, y, z] = [6, 7, 8, 9].map((k) => data[at + k] / long);
  const east = [1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y)];
  const north = [2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x)];
  const up = [2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)];
  const wide = [3, 4, 5].map((k) => Math.exp(2 * data[at + k]));
  const sum = (a, b) => wide.reduce((total, v, k) => total + v * a[k] * b[k], 0);
  return [sum(east, east), sum(east, north), sum(north, north), sum(up, up)];
}

const sizeOf = (data, at) => Math.exp(Math.max(data[at + 3], data[at + 4], data[at + 5]));

/** Si una gota flota: está por debajo del suelo `low`, o es grande y está o se asoma sobre lo que hay ahí, que llega hasta `top(x, y)`. */
function floats(data, at, { low, top }, rise) {
  const z = data[at + 2];
  if (z < low - UNDER) return true;
  if (sizeOf(data, at) <= FOG) return false;
  const over = z - top(data[at], data[at + 1]);
  return over > 0 || over + REACH * Math.sqrt(spreadOf(data, at)[3]) > rise;
}

/**
 * Esconde las gotas que quedan fuera del contorno `outline`, [[x, y], ...], las que se salen de él por ser grandes y las que flotan (`space`:
 * {low, top}, de `columnsOf`). Dice cuántas se siguen viendo.
 */
export function hideOutside(data, n, outline, space) {
  const inside = within(outline);
  const stays = (at) => {
    const [x, y] = [data[at], data[at + 1]];
    const size = sizeOf(data, at);
    if (!inside(x, y) || floats(data, at, space, RISE)) return false;
    if (size * REACH <= OVER) return true;
    const [xx, xy, yy] = spreadOf(data, at);
    return AROUND.every(([a, b]) => {
      const long = Math.sqrt(a * a * xx + 2 * a * b * xy + b * b * yy) || 1;
      const [dx, dy] = [(REACH * (a * xx + b * xy)) / long, (REACH * (a * xy + b * yy)) / long];
      const part = Math.max(0, 1 - OVER / (Math.hypot(dx, dy) || 1));
      return inside(x + dx * part, y + dy * part);
    });
  };
  return hide(data, n, stays);
}

/** Esconde solo las que flotan dentro del contorno: lo de alrededor hace falta mientras aprende. Dice cuántas se siguen viendo. */
export function hideFog(data, n, outline, space, rise = EARLY) {
  const inside = within(outline);
  return hide(data, n, (at) => !inside(data[at], data[at + 1]) || !floats(data, at, space, rise));
}

function hide(data, n, stays) {
  let kept = 0;
  for (let i = 0; i < n; i += 1) {
    if (stays(i * STRIDE)) kept += 1;
    else data[i * STRIDE + 13] = HIDDEN;
  }
  return kept;
}

/** Dónde mirar: el medio de las gotas que tapan algo (las de opacidad mayor que `least`) y cuánto ocupan, sin contar las sueltas de lejos. */
export function frameOf(data, n, least = 0) {
  const step = Math.max(1, Math.floor(n / 40000));
  const seen = [];
  for (let i = 0; i < n; i += step) if (data[i * STRIDE + 13] > least) seen.push(i * STRIDE);
  if (!seen.length) return { center: [0, 0, 0], radius: 10 };
  const middle = (k) => seen.map((i) => data[i + k]).sort((a, b) => a - b)[seen.length >> 1];
  const center = [middle(0), middle(1), middle(2)];
  const far = seen.map((i) => Math.hypot(data[i] - center[0], data[i + 1] - center[1], data[i + 2] - center[2])).sort((a, b) => a - b);
  return { center, radius: Math.max(0.1, far[Math.floor(far.length * 0.7)]) };
}
