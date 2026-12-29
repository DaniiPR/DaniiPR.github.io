// Dónde estaba el dron en una foto que no lo dice, como un cuadro sacado de un video. Se compara con los puntos de las fotos ya
// alineadas: vista desde arriba, la foto calza sobre el plano de esos puntos con un giro, un tamaño y un corrimiento, y de ahí salen
// el sitio, la altura y hacia dónde miraba. Las cuentas de alinear están en align.js. Sin DOM.
import { lookDown, poseOf, project, turned, unproject } from "./align.js?v=20261227e";
import { solve } from "./solver.js?v=20261229f";

/** Inclinaciones que se prueban (grados): con acertar a unos 15 basta. */
export const PITCHES = [-30, -45, -60, -85];
/** El foco de partida, en anchos de foto: el de los videos del Mini 4 Pro. Se ajusta con cada una. */
const VIDEO_FOCAL = 0.73;
/** Los puntos que deben caer en su sitio (a menos de FITS píxeles) para dar por buena la posición. */
export const ENOUGH = 25;
const FITS = 6;

export const videoLens = (width, height) => Float64Array.of(VIDEO_FOCAL * width, width / 2, height / 2, 0, 0, 0, 0);

/**
 * La vista desde arriba con que se ubicó la foto, contada desde donde de verdad estaba, para no hacerla y buscarle los puntos otra
 * vez. null si no sirve: la inclinación supuesta quedó lejos, o la foto ya miraba casi derecho.
 */
function viewFrom(view, seen, tilted, { R, C }) {
  const T = tilted.R;
  if (!view.warp || R[8] < -0.94 || R[8] > -0.3) return null;
  const V = view.pose.R;
  const turn = new Float64Array(9);
  for (let i = 0; i < 3; i += 1) for (let j = 0; j < 3; j += 1) turn[i * 3 + j] = V[i * 3] * T[j * 3] + V[i * 3 + 1] * T[j * 3 + 1] + V[i * 3 + 2] * T[j * 3 + 2];
  const Q = new Float64Array(9);
  for (let i = 0; i < 3; i += 1) for (let j = 0; j < 3; j += 1) Q[i * 3 + j] = turn[i * 3] * R[j] + turn[i * 3 + 1] * R[3 + j] + turn[i * 3 + 2] * R[6 + j];
  // Tres grados.
  if (Q[8] > -0.9986) return null;
  return { seen, width: view.width, height: view.height, pose: { R: Q, C }, lens: view.lens, back: view.back };
}

/** Los puntos de la alineación (lo de arrange) que más fotos ven, cada uno con su firma: {count, code, at, ground}. */
export function landmarksOf({ points, start, photo, feature }, seen, most = 10000) {
  const size = (p) => start[p + 1] - start[p];
  const chosen = Array.from({ length: start.length - 1 }, (_, p) => p).sort((p, q) => size(q) - size(p)).slice(0, most);
  const code = new Uint8Array(chosen.length * 128);
  const at = new Float64Array(chosen.length * 3);
  let count = 0;
  for (const p of chosen) {
    for (let o = start[p]; o < start[p + 1]; o += 1) {
      const { plain } = seen[photo[o]];
      // La firma de la foto derecha: la que se parece a la vista desde arriba.
      if (feature[o] >= plain.count || plain.pose.R[8] > -0.94) continue;
      code.set(plain.code.subarray(feature[o] * 128, feature[o] * 128 + 128), count * 128);
      at.set(points.subarray(p * 3, p * 3 + 3), count * 3);
      count += 1;
      break;
    }
  }
  const tall = Float64Array.from({ length: count }, (_, i) => at[i * 3 + 2]).sort();
  return { count, code: code.slice(0, count * 128), at: at.slice(0, count * 3), ground: tall[count >> 1] ?? 0 };
}

/** Las firmas resumidas a 32 números, juntando cuadritos vecinos, y el largo de cada una. */
function brief({ code, count }) {
  const short = new Int16Array(count * 32);
  const size = new Int32Array(count);
  for (let i = 0; i < count; i += 1) {
    for (let o = 0; o < 128; o += 1) short[i * 32 + (((o >> 6) & 1) * 2 + ((o >> 4) & 1)) * 8 + (o & 7)] += code[i * 128 + o];
    for (let o = i * 32; o < i * 32 + 32; o += 1) size[i] += short[o] * short[o];
  }
  return { short, size };
}

/** Cuánto se parece la firma resumida que empieza en `m` a cada una de las otras: deja el resultado en `out`. */
function likeness(p, m, q, size, out) {
  for (let j = 0; j < size.length; j += 1) {
    const n = j * 32;
    let sum = 0;
    for (let o = 0; o < 32; o += 4) sum += p[m + o] * q[n + o] + p[m + o + 1] * q[n + o + 1] + p[m + o + 2] * q[n + o + 2] + p[m + o + 3] * q[n + o + 3];
    out[j] = 2 * sum - size[j];
  }
}

/** Los candidatos que se miran con la firma completa. */
const CLOSEST = 16;

/** El punto que más se le parece a cada detalle, si el segundo queda lejos: [[detalle, punto]]. */
export function lookAlikes(a, b, ratio = 0.85) {
  const [p, q] = [brief(a), brief(b)];
  const like = new Float64Array(b.count);
  const who = new Int32Array(CLOSEST);
  const value = new Float64Array(CLOSEST);
  const out = [];
  for (let i = 0; i < a.count; i += 1) {
    likeness(p.short, i * 32, q.short, q.size, like);
    value.fill(-Infinity);
    for (let j = 0; j < b.count; j += 1) {
      if (like[j] <= value[CLOSEST - 1]) continue;
      let k = CLOSEST - 1;
      for (; k > 0 && value[k - 1] < like[j]; k -= 1) [value[k], who[k]] = [value[k - 1], who[k - 1]];
      [value[k], who[k]] = [like[j], j];
    }
    let [first, second, best] = [0, 0, -1];
    for (let k = 0; k < Math.min(CLOSEST, b.count); k += 1) {
      let sum = 0;
      for (let o = 0; o < 128; o += 1) sum += a.code[i * 128 + o] * b.code[who[k] * 128 + o];
      if (sum > first) [second, first, best] = [first, sum, who[k]];
      else if (sum > second) second = sum;
    }
    const away = Math.max(0, 262144 - first);
    if (best >= 0 && away < 262144 * 0.3 && away < ratio * ratio * (262144 - second)) out.push([i, best]);
  }
  return out;
}

/**
 * El giro, el tamaño y el corrimiento que más pares [x, y, X, Y] cumplen a menos de `limit` metros, probando de a dos. (x, y) va
 * en alturas del dron, así que el tamaño es la altura. {count, turn (rad), tall, x, y} o null.
 */
export function planFit(pairs, { rounds = 4000, limit = 1.2 } = {}) {
  if (pairs.length < 8) return null;
  // Al azar, pero siempre igual.
  let seed = 9;
  const any = () => pairs[Math.floor(((seed = (seed * 16807) % 2147483647) / 2147483647) * pairs.length)];
  let best = null;
  for (let r = 0; r < rounds; r += 1) {
    const [a, b] = [any(), any()];
    const [dx, dy, ex, ey] = [b[0] - a[0], b[1] - a[1], b[2] - a[2], b[3] - a[3]];
    const long = dx * dx + dy * dy;
    if (long < 0.01) continue;
    const [c, s] = [(dx * ex + dy * ey) / long, (dx * ey - dy * ex) / long];
    const tall = Math.hypot(c, s);
    if (tall < 3 || tall > 150) continue;
    const [x, y] = [a[2] - c * a[0] + s * a[1], a[3] - s * a[0] - c * a[1]];
    let count = 0;
    for (const p of pairs) if ((c * p[0] - s * p[1] + x - p[2]) ** 2 + (s * p[0] + c * p[1] + y - p[3]) ** 2 < limit * limit) count += 1;
    if (!best || count > best.count) best = { count, turn: Math.atan2(s, c), tall, x, y };
  }
  return best;
}

/** Ajusta la pose y el foco a los pares {at: [x, y, z], u, v}, sin hacerles caso a los malos: {pose, lens, inside}. */
export function resect({ R, C }, lens, pairs) {
  let pose = { R, C: Float64Array.from(C) };
  const now = Float64Array.from(lens);
  const soft = lens[0] * 0.05;
  for (const scale of [120, 60, 30, 12, 5, 3]) {
    for (let turn = 0; turn < 8; turn += 1) {
      const S = new Float64Array(49);
      const g = new Float64Array(7);
      const [Q, f] = [pose.R, now[0]];
      for (const { at, u, v } of pairs) {
        const d = [at[0] - pose.C[0], at[1] - pose.C[1], at[2] - pose.C[2]];
        const [a, b, c] = [0, 3, 6].map((k) => Q[k] * d[0] + Q[k + 1] * d[1] + Q[k + 2] * d[2]);
        if (c < 0.5) continue;
        const miss = [f * (a / c) + now[1] - u, f * (b / c) + now[2] - v];
        const w = 1 / (1 + (miss[0] ** 2 + miss[1] ** 2) / (scale * scale)) ** 2;
        for (let row = 0; row < 2; row += 1) {
          const [gx, gy, gz] = row ? [0, f / c, (-f * b) / (c * c)] : [f / c, 0, (-f * a) / (c * c)];
          const J = [b * gz - c * gy, c * gx - a * gz, a * gy - b * gx, 0, 0, 0, (row ? b : a) / c];
          for (let k = 0; k < 3; k += 1) J[3 + k] = -(gx * Q[k] + gy * Q[3 + k] + gz * Q[6 + k]);
          for (let i = 0; i < 7; i += 1) {
            g[i] -= w * J[i] * miss[row];
            for (let j = 0; j <= i; j += 1) S[i * 7 + j] += w * J[i] * J[j];
          }
        }
      }
      // El foco no se aleja mucho del que se espera.
      S[48] += 9 / soft ** 2;
      g[6] -= (9 * (f - lens[0])) / soft ** 2;
      for (let i = 0; i < 7; i += 1) S[i * 8] = S[i * 8] * 1.0001 + 1e-9;
      if (!solve(S, g, 7)) return null;
      pose = { R: turned(Q, g[0], g[1], g[2]), C: pose.C.map((q, k) => q + g[3 + k]) };
      now[0] += g[6];
      if (Math.hypot(g[3], g[4], g[5]) < 1e-3) break;
    }
  }
  const out = [0, 0];
  const inside = pairs.filter(({ at, u, v }) => project(pose, now, at, out) && Math.hypot(out[0] - u, out[1] - v) < FITS).length;
  return { pose, lens: now, inside };
}

/**
 * Busca de dónde se tomó la foto (en gris), probando cada inclinación de `pitches`. `find` y `alike`: findFeatures
 * y lookAlikes, o las de align-gpu.js. Da {pose, lens, inside,
 * pitch} con la mejor, o null si ninguna llega a ENOUGH.
 */
export async function locate(gray, width, height, landmarks, find, { pitches = PITCHES, alike = lookAlikes, lens = videoLens(width, height) } = {}) {
  let best = null;
  for (const pitch of pitches) {
    const tilted = poseOf({ center: [0, 0, 0], pitch });
    const view = lookDown(gray, width, height, tilted, lens) ?? { gray, width, height, lens, back: (x, y) => [x, y] };
    const seen = await (view.warp && find.warped ? find.warped(gray, width, height, view.warp, { limit: 3000 }) : find(view.gray, view.width, view.height, { limit: 3000 }));
    const pairs = (await alike(seen, landmarks)).map(([i, j]) => {
      const [x, y] = unproject(view.lens, seen.x[i], seen.y[i]);
      return [x, -y, landmarks.at[j * 3], landmarks.at[j * 3 + 1], i, j];
    });
    const plan = planFit(pairs);
    if (!plan) continue;
    const start = poseOf({ center: [plan.x, plan.y, landmarks.ground + plan.tall], yaw: (-plan.turn * 180) / Math.PI, pitch });
    const spots = [];
    for (const [, , , , i, j] of pairs) {
      const at = view.back(seen.x[i], seen.y[i], [0, 0]);
      if (at) spots.push({ at: landmarks.at.subarray(j * 3, j * 3 + 3), u: at[0], v: at[1] });
    }
    const found = resect(start, lens, spots);
    if (found && found.inside > (best?.inside ?? ENOUGH - 1)) best = { ...found, pitch, down: viewFrom(view, seen, tilted, found.pose) };
    // Con muchos en su sitio no hace falta probar otra.
    if (best?.inside >= ENOUGH * 2) break;
  }
  return best;
}
