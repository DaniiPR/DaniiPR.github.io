// Las gotas (gaussian splats) de un .ply como los que guarda cualquier programa, pasadas al orden de vendor/splatjs, y dónde está lo que se
// ve en ellas. Sin DOM: también corre en las pruebas.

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
