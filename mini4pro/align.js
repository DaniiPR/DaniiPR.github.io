// Alinear las fotos: dónde estaba el dron y hacia dónde miraba en cada una, con precisión de píxel, y la nube ligera de
// puntos. Parte del GPS y la cámara que apunta el dron en cada foto. Sin DOM: corre en el hilo de trabajo y en las pruebas.
//
// Una foto: {center: [este, norte, arriba] en metros, yaw, pitch, roll en grados, width, height, focal en píxeles}.
// Una pose: R (9 números, por filas: derecha, abajo y al frente de la foto en este-norte-arriba) y C (el centro).
// Un lente: Float64Array [f, cx, cy, k1, k2, p1, p2, lectura], en píxeles. Las fotos llevan todas el mismo; los cuadros de video, otro.
//
// La lectura es lo que tarda la cámara en leer la foto, de la fila de arriba a la de abajo (segundos; en un video, cuadros). El dron no
// se detiene mientras tanto: a 2 m/s avanza unos 4 cm, y si no se cuenta, las fotos no casan del todo unas con otras. La pose es la de
// la fila del medio, y cada foto lleva su `speed`, [este, norte, arriba] por segundo (o por cuadro), si se sabe.

const rad = (d) => (d * Math.PI) / 180;

export function poseOf({ center, yaw = 0, pitch = -90, roll = 0 }) {
  const [sy, cy, sp, cp] = [Math.sin(rad(yaw)), Math.cos(rad(yaw)), Math.sin(rad(pitch)), Math.cos(rad(pitch))];
  const [sr, cr] = [Math.sin(rad(roll)), Math.cos(rad(roll))];
  const right = [cy, -sy, 0];
  const down = [sp * sy, sp * cy, -cp];
  return { R: Float64Array.from([...right.map((v, i) => v * cr + down[i] * sr), ...down.map((v, i) => v * cr - right[i] * sr), cp * sy, cp * cy, sp]), C: Float64Array.from(center) };
}

/** Lo contrario de poseOf: hacia dónde mira, en grados. */
export function anglesOf({ R }) {
  const deg = (r) => (r * 180) / Math.PI;
  const pitch = deg(Math.asin(Math.max(-1, Math.min(1, R[8]))));
  // Recto hacia abajo, girar el dron o ladear la cámara es lo mismo: todo se le apunta al dron.
  if (R[8] < -0.9998) return { yaw: deg(Math.atan2(-R[3], -R[4])), pitch, roll: 0 };
  return { yaw: deg(Math.atan2(R[6], R[7])), pitch, roll: deg(Math.atan2(-R[2], -R[5])) };
}

/**
 * Dónde sale el punto en la foto, o null si queda detrás o tan de lado que la fórmula de la distorsión ya no vale: más allá
 * de cierto ángulo se devuelve, y un punto que está fuera parecería caer dentro de la foto.
 */
export function project({ R, C }, lens, [X, Y, Z], out = [0, 0]) {
  const [dx, dy, dz] = [X - C[0], Y - C[1], Z - C[2]];
  const c = R[6] * dx + R[7] * dy + R[8] * dz;
  if (!(c > 0.1)) return null;
  const x = (R[0] * dx + R[1] * dy + R[2] * dz) / c;
  const y = (R[3] * dx + R[4] * dy + R[5] * dz) / c;
  const r = x * x + y * y;
  if (1 + r * (3 * lens[3] + 5 * r * lens[4]) <= 0) return null;
  const d = 1 + r * (lens[3] + r * lens[4]);
  out[0] = lens[0] * (x * d + 2 * lens[5] * x * y + lens[6] * (r + 2 * x * x)) + lens[1];
  out[1] = lens[0] * (y * d + lens[5] * (r + 2 * y * y) + 2 * lens[6] * x * y) + lens[2];
  return out;
}

/** La pose de la cámara cuando leía la fila `v`. Lo que da la alineación de una foto: {pose, lens, speed, tall (su alto)}. */
export function poseAtRow({ pose: { R, C }, lens, speed, tall }, v) {
  const late = speed ? (v / tall - 0.5) * (lens[7] || 0) : 0;
  return late ? { R, C: [C[0] + speed[0] * late, C[1] + speed[1] * late, C[2] + speed[2] * late] } : { R, C };
}

/** Dónde sale el punto en una foto que se leyó mientras el dron avanzaba, o null. */
export function projectMoving(photo, place) {
  const about = project(photo.pose, photo.lens, place);
  return about && project(poseAtRow(photo, about[1]), photo.lens, place);
}

/** El rayo (x, y, 1) de un píxel, sin la distorsión del lente. */
export function unproject(lens, u, v) {
  const [a, b] = [(u - lens[1]) / lens[0], (v - lens[2]) / lens[0]];
  let [x, y] = [a, b];
  for (let i = 0; i < 6; i += 1) {
    const r = x * x + y * y;
    const d = 1 + r * (lens[3] + r * lens[4]);
    [x, y] = [(a - 2 * lens[5] * x * y - lens[6] * (r + 2 * x * x)) / d, (b - lens[5] * (r + 2 * y * y) - 2 * lens[6] * x * y) / d];
  }
  return [x, y];
}

// ---------- Qué fotos se comparan ----------

/** El centro y el radio de lo que ve cada foto en el suelo. `ground`: la altura del suelo, desde el despegue. */
function footprint(photo, pose, ground) {
  const f = [pose.R[6], pose.R[7], pose.R[8]];
  const tall = Math.max(3, photo.center[2] - ground);
  const t = Math.min(tall / Math.max(0.2, -f[2]), tall * 3);
  return { x: photo.center[0] + f[0] * t, y: photo.center[1] + f[1] * t, r: (t * Math.hypot(photo.width, photo.height)) / 2 / photo.focal, f };
}

/** ¿Miran hacia el mismo lado, como para comparar las fotos tal como están? Si no, se comparan como vistas desde arriba. */
export const alike = (A, B) => A.R[6] * B.R[6] + A.R[7] * B.R[7] + A.R[8] * B.R[8] > 0.9;

/**
 * Cuánto se parece lo que ven dos fotos que miran distinto, de 0 a 1: en una cuadrícula de la primera, la parte que también sale
 * en la segunda, y vista casi desde el mismo lado. Que las dos vean el mismo techo no basta si lo ven de frente y de lado. Un cuadro
 * de video casi siempre mira más de lado que las fotos, y ya se sabe dónde estaba: se le aceptan ángulos más abiertos.
 */
function overlap(photo, pose, other, otherPose, ground) {
  const widest = photo.video ? 1.4 : 0.8;
  const lens = [photo.focal, photo.width / 2, photo.height / 2, 0, 0, 0, 0];
  const second = [other.focal, other.width / 2, other.height / 2, 0, 0, 0, 0];
  let sum = 0;
  for (let gy = 0; gy < 6; gy += 1) {
    for (let gx = 0; gx < 6; gx += 1) {
      const [x, y] = unproject(lens, ((gx + 0.5) / 6) * photo.width, ((gy + 0.5) / 6) * photo.height);
      const { R, C } = pose;
      const d = [0, 1, 2].map((k) => R[k] * x + R[3 + k] * y + R[6 + k]);
      if (d[2] > -0.1) continue;
      const t = (ground - C[2]) / d[2];
      const X = [C[0] + d[0] * t, C[1] + d[1] * t, ground];
      const at = t > 0 && project(otherPose, second, X);
      if (!at || at[0] < 0 || at[1] < 0 || at[0] > other.width || at[1] > other.height) continue;
      const e = X.map((v, k) => v - otherPose.C[k]);
      const [m, n] = [Math.hypot(...d), Math.hypot(...e)];
      const angle = Math.acos(Math.min(1, (d[0] * e[0] + d[1] * e[1] + d[2] * e[2]) / (m * n)));
      const size = (m * t) / n;
      sum += Math.max(0, 1 - angle / widest) * Math.min(size, 1 / size);
    }
  }
  return sum / 36;
}

/** Pares [i, j] de fotos que ven lo mismo: las más cercanas primero, hasta `most` que miran igual y `others` que no. */
export function pairsOf(photos, poses, { ground = 0, most = 10, others = 18 } = {}) {
  const seen = photos.map((p, i) => footprint(p, poses[i], ground));
  const chosen = new Set();
  // Las que miran distinto se buscan desde las inclinadas, que casi siempre son las menos.
  const level = (p) => p.R[8] < -0.94;
  photos.forEach((photo, i) => {
    const near = seen
      .map((b, j) => {
        const a = seen[i];
        const away = Math.hypot(a.x - b.x, a.y - b.y) / (a.r + b.r);
        const size = Math.max(a.r / b.r, b.r / a.r);
        return { j, same: alike(poses[i], poses[j]), away: j === i || size > 5 || away > 0.75 ? Infinity : away + (size - 1) * 0.1 };
      })
      .filter((q) => Number.isFinite(q.away))
      .sort((p, q) => p.away - q.away);
    const apart = level(poses[i])
      ? []
      : photos
          .map((q, j) => ({ j, like: j === i || alike(poses[i], poses[j]) ? 0 : overlap(photo, poses[i], q, poses[j], ground) }))
          .filter((q) => q.like > 0.02)
          .sort((p, q) => q.like - p.like);
    // Un cuadro de video se amarra a las fotos: tienen su cupo, porque los otros cuadros siempre se le parecen más.
    const tied = photo.video ? [...apart.filter((q) => !photos[q.j].video).slice(0, others), ...apart.filter((q) => photos[q.j].video).slice(0, others / 3)] : apart.slice(0, others);
    for (const { j } of [...near.filter((q) => q.same).slice(0, most), ...tied]) chosen.add(Math.min(i, j) * photos.length + Math.max(i, j));
  });
  return [...chosen].map((c) => [Math.floor(c / photos.length), c % photos.length]);
}

/**
 * Unos pocos pares de fotos vecinas para medir primero a qué altura está lo que se ve: el despegue puede ser en un techo, y
 * el terreno, una loma. Con eso se sabe dónde buscar en todos los demás.
 */
export function probesOf(photos, poses, most = 20) {
  const out = [];
  for (let n = 0; n < most; n += 1) {
    const i = Math.floor((n * photos.length) / most);
    let best = -1;
    let least = Infinity;
    photos.forEach((q, j) => {
      const base = Math.hypot(...q.center.map((v, k) => v - photos[i].center[k]));
      if (j !== i && alike(poses[i], poses[j]) && base > 0.08 * Math.max(5, photos[i].center[2]) && base < least) [best, least] = [j, base];
    });
    if (best >= 0 && !out.some(([a, b]) => (a === i && b === best) || (a === best && b === i))) out.push([i, best]);
  }
  return out;
}

/** Hasta dónde buscar en los pares de prueba: de 40 m por debajo del despegue a casi tocar el dron. */
export const PROBE = { low: -40, high: Infinity, band: 260 };

/** Lo que dicen las alturas de los pares de prueba: {ground, low, high (m desde el despegue), band (px)}. */
export function reachOf(heights, photos) {
  const z = Float64Array.from(heights).sort();
  const at = (p) => z[Math.floor((z.length - 1) * p)];
  const tall = photos.map((p) => p.center[2]).sort((a, b) => a - b)[photos.length >> 1];
  if (z.length < 100) return { ground: 0, low: -10, high: 8, band: 200 };
  const ground = at(0.5);
  const spare = 2 + 0.08 * Math.max(5, tall - ground);
  // El GPS se corre hasta metro y medio entre pasadas: de cerca, eso son muchos píxeles.
  const band = Math.min(320, Math.max(120, (photos[0].focal * 1.5) / Math.max(4, tall - ground)));
  return { ground, low: at(0.02) - 2 * spare, high: at(0.98) + spare, band };
}

/**
 * Una foto inclinada como se vería mirando recto hacia abajo desde el mismo sitio. Así el suelo y los techos salen con la misma
 * forma que en las fotos de arriba y se pueden emparejar. {gray, width, height, pose, lens, back(x, y), warp} o null si ya mira
 * abajo. `gray` se hace la primera vez que se pide: con `warp`, la tarjeta gráfica la hace por su cuenta.
 */
export function lookDown(gray, width, height, pose, lens) {
  const { R, C } = pose;
  if (R[8] < -0.94 || R[8] > -0.3) return null;
  // Arriba en la foto nueva es hacia donde mira el dron.
  const n = Math.hypot(R[6], R[7]);
  const [fx, fy] = [R[6] / n, R[7] / n];
  const down = { R: Float64Array.of(fy, -fx, 0, -fx, -fy, 0, 0, 0, -1), C };
  const f = lens[0] * 0.8;
  // Hasta 58 grados de la vertical: más lejos todo sale estirado.
  const most = 1.6;
  const box = [Infinity, Infinity, -Infinity, -Infinity];
  for (let k = 0; k <= 40; k += 1) {
    for (const [u, v] of [[(k * width) / 40, 0], [(k * width) / 40, height], [0, (k * height) / 40], [width, (k * height) / 40]]) {
      const [a, b] = unproject(lens, u, v);
      const d = [R[0] * a + R[3] * b + R[6], R[1] * a + R[4] * b + R[7], R[2] * a + R[5] * b + R[8]];
      const z = Math.max(0.05, -d[2]);
      const [x, y] = [(d[0] * fy - d[1] * fx) / z, -(d[0] * fx + d[1] * fy) / z];
      box[0] = Math.min(box[0], Math.max(-most, x));
      box[1] = Math.min(box[1], Math.max(-most, y));
      box[2] = Math.max(box[2], Math.min(most, x));
      box[3] = Math.max(box[3], Math.min(most, y));
    }
  }
  const [w, h] = [Math.floor((box[2] - box[0]) * f), Math.floor((box[3] - box[1]) * f)];
  if (!(w > 200 && h > 200)) return null;
  const plain = Float64Array.of(f, -box[0] * f, -box[1] * f, 0, 0, 0, 0);
  const back = (x, y, o) => {
    const [a, b] = [(x - plain[1]) / f, (y - plain[2]) / f];
    return project(pose, lens, [C[0] + a * fy - b * fx, C[1] - a * fx - b * fy, C[2] - 1], o);
  };
  const make = () => {
    const out = new Uint8Array(w * h);
    const o = [0, 0];
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        if (((x + 0.5 - plain[1]) / f) ** 2 + ((y + 0.5 - plain[2]) / f) ** 2 > most * most || !back(x + 0.5, y + 0.5, o)) continue;
        const u = o[0] - 0.5;
        const v = o[1] - 0.5;
        const i = Math.floor(u);
        const j = Math.floor(v);
        if (i < 0 || j < 0 || i >= width - 1 || j >= height - 1) continue;
        const at = j * width + i;
        const s = u - i;
        const t = v - j;
        out[y * w + x] = (gray[at] * (1 - s) + gray[at + 1] * s) * (1 - t) + (gray[at + width] * (1 - s) + gray[at + width + 1] * s) * t + 0.5;
      }
    }
    return out;
  };
  let made = null;
  return {
    get gray() {
      return (made ??= make());
    },
    width: w,
    height: h,
    pose: down,
    lens: plain,
    back,
    warp: { width: w, height: h, most, lens: Array.from(lens), R: Array.from(R), plain: Array.from(plain), toward: [fx, fy] },
  };
}

// ---------- Emparejar los puntos de dos fotos ----------

const CELL = 32;

/** Los puntos de la foto por cuadros de 32 píxeles, para buscar solo donde hace falta. */
export function indexFeatures(features, width, height) {
  const [w, h] = [Math.ceil(width / CELL), Math.ceil(height / CELL)];
  const start = new Uint32Array(w * h + 1);
  const box = new Uint32Array(features.count);
  for (let i = 0; i < features.count; i += 1) {
    box[i] = Math.min(h - 1, Math.floor(features.y[i] / CELL)) * w + Math.min(w - 1, Math.floor(features.x[i] / CELL));
    start[box[i] + 1] += 1;
  }
  for (let i = 0; i < w * h; i += 1) start[i + 1] += start[i];
  const next = start.slice();
  const list = new Uint32Array(features.count);
  for (let i = 0; i < features.count; i += 1) list[next[box[i]]++] = i;
  return { ...features, w, h, start, list };
}

/**
 * El mejor parecido de cada punto de `a` en `b`, buscando solo cerca de la línea donde puede salir según las poses:
 * a `band` píxeles o menos, para alturas entre `low` y `high`. -1 si no hay uno claro. `only`: los que hacen falta, o null.
 */
function best(a, b, poseA, poseB, lensA, lensB, { band, low, high, turn, ratio, only = null }) {
  const out = new Int32Array(a.count).fill(-1);
  const [ax, ay] = [a.code, b.code];
  const visited = new Uint32Array(b.w * b.h);
  const p = [0, 0];
  const q = [0, 0];
  for (let i = 0; i < a.count; i += 1) {
    if (only && !only[i]) continue;
    const [x, y] = unproject(lensA, a.x[i], a.y[i]);
    const R = poseA.R;
    const d = [R[0] * x + R[3] * y + R[6], R[1] * x + R[4] * y + R[7], R[2] * x + R[5] * y + R[8]];
    const away = (z) => (d[2] < -0.02 ? (z - poseA.C[2]) / d[2] : 1e3);
    const far = Math.min(away(low), 200);
    let near = Math.min(Math.max(1.5, away(high)), far * 0.98);
    const at = (t, o) => project(poseB, lensB, [poseA.C[0] + d[0] * t, poseA.C[1] + d[1] * t, poseA.C[2] + d[2] * t], o);
    if (!at(far, p)) continue;
    // Lo que queda muy cerca de una foto se sale de la otra: se empieza desde donde ya cabe en las dos.
    while (!at(near, q) && near < far * 0.98) near = Math.min(near * 1.2, far * 0.98);
    if (!at(near, q)) continue;
    // Cuánto más grande debe salir en B, según lo lejos que queda en cada una.
    const deep = (t) => (((d[0] * t + poseA.C[0] - poseB.C[0]) * poseB.R[6] + (d[1] * t + poseA.C[1] - poseB.C[1]) * poseB.R[7] + (d[2] * t + poseA.C[2] - poseB.C[2]) * poseB.R[8]) * lensA[0]) / (t * lensB[0]);
    const [g0, g1] = [1 / deep(far), 1 / deep(near)];
    const small = Math.min(g0, g1) / 1.8;
    const large = Math.max(g0, g1) * 1.8;
    const [sx, sy] = [q[0] - p[0], q[1] - p[1]];
    const long = Math.hypot(sx, sy);
    const steps = Math.min(400, Math.ceil(long / CELL));
    let first = 0;
    let second = 0;
    let who = -1;
    const reach = Math.ceil(band / CELL);
    for (let s = 0; s <= steps; s += 1) {
      const u = p[0] + (steps ? (sx * s) / steps : 0);
      const v = p[1] + (steps ? (sy * s) / steps : 0);
      if (u < -band || v < -band || u > b.w * CELL + band || v > b.h * CELL + band) continue;
      const [cu, cv] = [Math.floor(u / CELL), Math.floor(v / CELL)];
      for (let gy = Math.max(0, cv - reach); gy <= Math.min(b.h - 1, cv + reach); gy += 1) {
        for (let gx = Math.max(0, cu - reach); gx <= Math.min(b.w - 1, cu + reach); gx += 1) {
          const c = gy * b.w + gx;
          if (visited[c] === i + 1) continue;
          visited[c] = i + 1;
          for (let k = b.start[c]; k < b.start[c + 1]; k += 1) {
            const j = b.list[k];
            const size = b.size[j] / a.size[i];
            if (size > large || size < small) continue;
            if (turn !== null) {
              let e = b.angle[j] - a.angle[i] - turn;
              e -= Math.round(e / (2 * Math.PI)) * 2 * Math.PI;
              if (e > 0.6 || e < -0.6) continue;
            }
            const [ex, ey] = [b.x[j] - p[0], b.y[j] - p[1]];
            const t = long > 1 ? Math.max(0, Math.min(1, (ex * sx + ey * sy) / (long * long))) : 0;
            if ((ex - t * sx) ** 2 + (ey - t * sy) ** 2 > band * band) continue;
            let sum = 0;
            const [m, n] = [i * 128, j * 128];
            for (let o = 0; o < 128; o += 4) sum += ax[m + o] * ay[n + o] + ax[m + o + 1] * ay[n + o + 1] + ax[m + o + 2] * ay[n + o + 2] + ax[m + o + 3] * ay[n + o + 3];
            if (sum > first) {
              // El mismo sitio con otro giro no es un rival.
              if (who < 0 || Math.abs(b.x[who] - b.x[j]) + Math.abs(b.y[who] - b.y[j]) > 2) second = first;
              first = sum;
              who = j;
            } else if (sum > second && Math.abs(b.x[who] - b.x[j]) + Math.abs(b.y[who] - b.y[j]) > 2) second = sum;
          }
        }
      }
    }
    // Distancias entre firmas de largo 512: d² = 2 · (512² − parecido).
    const far1 = Math.max(0, 262144 - first);
    if (who >= 0 && far1 < 262144 * 0.3 && far1 < ratio * ratio * (262144 - second)) out[i] = who;
  }
  return out;
}

/** Cuánto gira la foto B respecto a la A, para dos fotos que miran más o menos hacia el mismo sitio. */
function turnBetween(A, B) {
  // El eje «derecha» de A visto en B.
  const x = B.R[0] * A.R[0] + B.R[1] * A.R[1] + B.R[2] * A.R[2];
  const y = B.R[3] * A.R[0] + B.R[4] * A.R[1] + B.R[5] * A.R[2];
  return Math.atan2(y, x);
}

/** Pares de puntos [i de a, j de b, i, j...] que son el mejor parecido en los dos sentidos. */
export function matchPair(a, b, poseA, poseB, lensA, lensB, { band, low, high, ratio = 0.85 }) {
  const turn = turnBetween(poseA, poseB);
  const same = alike(poseA, poseB);
  const go = best(a, b, poseA, poseB, lensA, lensB, { band, low, high, ratio, turn: same ? turn : null });
  // De vuelta, solo los que alguien escogió.
  const only = new Uint8Array(b.count);
  for (const j of go) if (j >= 0) only[j] = 1;
  const back = best(b, a, poseB, poseA, lensB, lensA, { band, low, high, ratio, only, turn: same ? -turn : null });
  return agreed(a, b, go, back);
}

/** Los pares en que `go` (el de b para cada uno de a) y `back` (al revés) coinciden: [i, j, i, j...]. */
export function agreed(a, b, go, back) {
  const out = [];
  const used = new Set();
  go.forEach((j, i) => {
    if (j < 0 || back[j] < 0) return;
    const k = back[j];
    if (k !== i && Math.abs(a.x[k] - a.x[i]) + Math.abs(a.y[k] - a.y[i]) > 1) return;
    const place = Math.round(a.x[i]) * 65536 + Math.round(a.y[i]);
    if (used.has(place)) return;
    used.add(place);
    out.push(i, j);
  });
  return Uint32Array.from(out);
}

/**
 * Los puntos de la foto tal como está y, si es inclinada, también los de su vista desde arriba: {count, x, y, plain, down}. `find`:
 * findFeatures o la de align-gpu.js.
 */
export async function readFeatures(gray, width, height, pose, lens, find, { plain: first = null, down: known = null } = {}) {
  const plain = await (first ?? find(gray, width, height));
  const view = known ?? lookDown(gray, width, height, pose, lens);
  const down = known?.seen ?? (view && (await (find.warped ? find.warped(gray, width, height, view.warp, { limit: 3000 }) : find(view.gray, view.width, view.height, { limit: 3000 }))));
  const count = plain.count + (down?.count ?? 0);
  const x = new Float32Array(count);
  const y = new Float32Array(count);
  x.set(plain.x);
  y.set(plain.y);
  for (let i = 0; i < (down?.count ?? 0); i += 1) {
    const [u, v] = view.back(down.x[i], down.y[i], [0, 0]) ?? [-1, -1];
    x[plain.count + i] = u;
    y[plain.count + i] = v;
  }
  return { count, x, y, plain: { ...plain, width, height, pose, lens, from: 0 }, down: down && { ...down, width: view.width, height: view.height, pose: view.pose, lens: view.lens, from: plain.count } };
}

/** La altura de cada par de `list`, con las poses del dron. */
export function heightsOf(a, b, list) {
  const out = [];
  for (let k = 0; k < list.length; k += 2) {
    const place = intersect([[a.plain.pose, a.x[list[k]], a.y[list[k]], 1], [b.plain.pose, b.x[list[k + 1]], b.y[list[k + 1]], 1, b.plain.lens]], a.plain.lens);
    if (place) out.push(place[2]);
  }
  return out;
}

/** Los pares de dos fotos que cumplen, en los números de `readFeatures`: {list, count, total}. `reach`: lo de reachOf. */
export function comparePhotos(a, b, focal, reach = PROBE) {
  const [p, q] = facing(a, b);
  for (const f of [p, q]) if (!f.start) Object.assign(f, indexFeatures(f, f.width, f.height));
  return checked(a, b, p, q, matchPair(p, q, p.pose, q.pose, p.lens, q.lens, reach), focal);
}

/** Lo mismo que comparePhotos, con los parecidos que busca la tarjeta gráfica (`match`, de align-gpu.js). */
export async function comparePhotosWith(match, a, b, focal, reach = PROBE) {
  const [p, q] = facing(a, b);
  const { go, back } = await match(p.key, q.key, { a: p, b: q, ...reach, turn: alike(p.pose, q.pose) ? turnBetween(p.pose, q.pose) : null });
  return checked(a, b, p, q, agreed(p, q, go, back), focal);
}

/** Las vistas de dos fotos que se comparan: como están si miran hacia el mismo lado y, si no, desde arriba. */
const facing = (a, b) => (alike(a.plain.pose, b.plain.pose) ? [a.plain, b.plain] : [a.down ?? a.plain, b.down ?? b.plain]);

/** De los pares `found`, los que son de verdad. */
function checked(a, b, p, q, found, focal) {
  const rays = new Float64Array(found.length * 2);
  for (let k = 0; k < found.length; k += 2) {
    const [i, j] = [found[k] + p.from, found[k + 1] + q.from];
    rays.set(unproject(a.plain.lens, a.x[i], a.y[i]), k * 2);
    rays.set(unproject(b.plain.lens, b.x[j], b.y[j]), k * 2 + 2);
  }
  const { inside, count, R } = verifyPair(rays, a.plain.pose, b.plain.pose, focal);
  const list = new Uint32Array(count * 2);
  let n = 0;
  inside.forEach((yes, k) => {
    if (!yes) return;
    list[n++] = found[k * 2] + p.from;
    list[n++] = found[k * 2 + 1] + q.from;
  });
  return { list, count, total: found.length / 2, R };
}

/** ¿Bastan estos pares para fiarse de que las dos fotos ven lo mismo? */
export const trusted = ({ count, total }) => count >= 20 && count > 0.3 * total;

// ---------- Álgebra ----------

/** Quita a las filas i e i + 1 lo que ya se resolvió en `side`, de a dos columnas. */
function reduce(A, side, n, to, wide, i) {
  const two = i + 1 < n;
  const q0 = (i - to) * wide;
  const q1 = two ? q0 + wide : q0;
  const r0 = i * n;
  const r1 = r0 + n;
  for (let j = to; j <= i; j += 2) {
    const p0 = (j - to) * wide;
    const p1 = j + 1 < n ? p0 + wide : p0;
    let a = 0;
    let c = 0;
    let d = 0;
    let e = 0;
    for (let k = 0; k < wide; k += 1) {
      const s = side[q0 + k];
      const t = side[q1 + k];
      const u = side[p0 + k];
      const v = side[p1 + k];
      a += s * u;
      c += s * v;
      d += t * u;
      e += t * v;
    }
    A[r0 + j] -= a;
    if (j < i) A[r0 + j + 1] -= c;
    if (two) {
      A[r1 + j] -= d;
      A[r1 + j + 1] -= e;
    }
  }
}

/** Las filas que se resuelven de una vez: las que caben en la memoria rápida del procesador. */
const BLOCK = 48;

/**
 * Resuelve A x = b (simétrica y positiva, n × n por filas) en el sitio. false si no se puede. Va por bloques y de a cuatro
 * filas: con cientos de fotos es donde se va casi todo el tiempo.
 */
export function solve(A, b, n) {
  const side = new Float64Array(n * BLOCK);
  for (let from = 0; from < n; from += BLOCK) {
    const to = Math.min(n, from + BLOCK);
    // Las filas del bloque, con lo que ya se resolvió a la izquierda.
    for (let i = from; i < to; i += 1) {
      const ri = i * n;
      for (let j = from; j <= i; j += 1) {
        const rj = j * n;
        let sum = A[ri + j];
        for (let k = from; k < j; k += 1) sum -= A[ri + k] * A[rj + k];
        if (i === j) {
          if (!(sum > 0)) return false;
          A[ri + i] = Math.sqrt(sum);
        } else A[ri + j] = sum / A[rj + j];
      }
    }
    for (let i = to; i < n; i += 1) {
      const ri = i * n;
      for (let j = from; j < to; j += 1) {
        const rj = j * n;
        let sum = A[ri + j];
        for (let k = from; k < j; k += 1) sum -= A[ri + k] * A[rj + k];
        A[ri + j] = sum / A[rj + j];
      }
    }
    // Y lo que este bloque les quita a las filas de abajo. Las suyas van juntas en `side`, para leerlas seguidas.
    const wide = to - from;
    for (let i = to; i < n; i += 1) for (let k = 0; k < wide; k += 1) side[(i - to) * wide + k] = A[i * n + from + k];
    for (let i = to; i < n; i += 2) reduce(A, side, n, to, wide, i);
  }
  for (let i = 0; i < n; i += 1) {
    let sum = b[i];
    for (let k = 0; k < i; k += 1) sum -= A[i * n + k] * b[k];
    b[i] = sum / A[i * n + i];
  }
  for (let i = n - 1; i >= 0; i -= 1) {
    b[i] /= A[i * n + i];
    for (let k = 0; k < i; k += 1) b[k] -= A[i * n + k] * b[i];
  }
  return true;
}

/** exp(w) · R */
export function turned(R, wx, wy, wz) {
  const a = Math.hypot(wx, wy, wz);
  const s = a < 1e-9 ? 1 : Math.sin(a) / a;
  const c = a < 1e-9 ? 0.5 : (1 - Math.cos(a)) / (a * a);
  const E = [
    1 - c * (wy * wy + wz * wz), c * wx * wy - s * wz, c * wx * wz + s * wy,
    c * wx * wy + s * wz, 1 - c * (wx * wx + wz * wz), c * wy * wz - s * wx,
    c * wx * wz - s * wy, c * wy * wz + s * wx, 1 - c * (wx * wx + wy * wy),
  ];
  const out = new Float64Array(9);
  for (let i = 0; i < 3; i += 1) for (let j = 0; j < 3; j += 1) out[i * 3 + j] = E[i * 3] * R[j] + E[i * 3 + 1] * R[3 + j] + E[i * 3 + 2] * R[6 + j];
  // Se queda recta aunque se le den mil vueltas.
  const n0 = Math.hypot(out[0], out[1], out[2]);
  for (let j = 0; j < 3; j += 1) out[j] /= n0;
  const d = out[0] * out[3] + out[1] * out[4] + out[2] * out[5];
  for (let j = 0; j < 3; j += 1) out[3 + j] -= d * out[j];
  const n1 = Math.hypot(out[3], out[4], out[5]);
  for (let j = 0; j < 3; j += 1) out[3 + j] /= n1;
  out[6] = out[1] * out[5] - out[2] * out[4];
  out[7] = out[2] * out[3] - out[0] * out[5];
  out[8] = out[0] * out[4] - out[1] * out[3];
  return out;
}

// ---------- Dos fotos: cuáles pares son de verdad ----------

/**
 * Ajusta el giro y la dirección de la foto B respecto a la A con sus pares, partiendo de las poses del dron, y deja solo los
 * pares que cumplen. `rays`: [xa, ya, xb, yb, ...] sin distorsión. Devuelve {R, t, inside: Uint8Array, count}.
 */
export function verifyPair(rays, poseA, poseB, focal, { limit = 3 } = {}) {
  const n = rays.length / 4;
  const [A, B] = [poseA.R, poseB.R];
  let R = new Float64Array(9);
  for (let i = 0; i < 3; i += 1) for (let j = 0; j < 3; j += 1) R[i * 3 + j] = B[i * 3] * A[j * 3] + B[i * 3 + 1] * A[j * 3 + 1] + B[i * 3 + 2] * A[j * 3 + 2];
  const d = [poseA.C[0] - poseB.C[0], poseA.C[1] - poseB.C[1], poseA.C[2] - poseB.C[2]];
  let t = [0, 1, 2].map((i) => B[i * 3] * d[0] + B[i * 3 + 1] * d[1] + B[i * 3 + 2] * d[2]);
  const size = Math.hypot(...t) || 1;
  t = t.map((v) => v / size);
  const H = new Float64Array(25);
  const g = new Float64Array(5);
  const inside = new Uint8Array(n);
  const error = (k, J) => {
    const [xa, ya, xb, yb] = [rays[k], rays[k + 1], rays[k + 2], rays[k + 3]];
    const p = [R[0] * xa + R[1] * ya + R[2], R[3] * xa + R[4] * ya + R[5], R[6] * xa + R[7] * ya + R[8]];
    // l = t × p es la línea en B; la de A sale con la traspuesta.
    const l = [t[1] * p[2] - t[2] * p[1], t[2] * p[0] - t[0] * p[2], t[0] * p[1] - t[1] * p[0]];
    const m = [t[2] * yb - t[1], t[0] - t[2] * xb, t[1] * xb - t[0] * yb];
    const la = [-(R[0] * m[0] + R[3] * m[1] + R[6] * m[2]), -(R[1] * m[0] + R[4] * m[1] + R[7] * m[2])];
    const w = 1 / Math.sqrt(l[0] * l[0] + l[1] * l[1] + la[0] * la[0] + la[1] * la[1] + 1e-12);
    const e = (xb * l[0] + yb * l[1] + l[2]) * w * focal;
    if (J) {
      const tp = t[0] * p[0] + t[1] * p[1] + t[2] * p[2];
      const xp = xb * p[0] + yb * p[1] + p[2];
      const s = w * focal;
      J[0] = (xb * tp - t[0] * xp) * s;
      J[1] = (yb * tp - t[1] * xp) * s;
      J[2] = (tp - t[2] * xp) * s;
      J[3] = (p[1] - p[2] * yb) * s;
      J[4] = (p[2] * xb - p[0]) * s;
      J[5] = (p[0] * yb - p[1] * xb) * s;
    }
    return e;
  };
  const J = new Float64Array(6);
  for (const scale of [60, 60, 40, 40, 25, 25, 12, 12, 6, 6, 3, 3, 2, 2]) {
    // t solo se mueve sobre la esfera: dos direcciones de lado.
    const a = Math.abs(t[0]) < 0.7 ? [1, 0, 0] : [0, 1, 0];
    const u = [t[1] * a[2] - t[2] * a[1], t[2] * a[0] - t[0] * a[2], t[0] * a[1] - t[1] * a[0]];
    const nu = Math.hypot(...u);
    for (let i = 0; i < 3; i += 1) u[i] /= nu;
    const v = [t[1] * u[2] - t[2] * u[1], t[2] * u[0] - t[0] * u[2], t[0] * u[1] - t[1] * u[0]];
    H.fill(0);
    g.fill(0);
    for (let k = 0; k < rays.length; k += 4) {
      const e = error(k, J);
      const w = 1 / (1 + (e / scale) ** 2);
      const row = [J[0], J[1], J[2], J[3] * u[0] + J[4] * u[1] + J[5] * u[2], J[3] * v[0] + J[4] * v[1] + J[5] * v[2]];
      for (let i = 0; i < 5; i += 1) {
        g[i] -= w * w * row[i] * e;
        for (let j = 0; j <= i; j += 1) H[i * 5 + j] += w * w * row[i] * row[j];
      }
    }
    // El dron sabe su giro a un par de grados y su sitio a un metro: eso aguanta lo que los pares no dicen.
    for (let i = 0; i < 5; i += 1) H[i * 6] += i < 3 ? 3 / 0.05 ** 2 : 3 / 0.3 ** 2;
    if (!solve(H, g, 5)) break;
    R = turned(R, g[0], g[1], g[2]);
    t = t.map((c, i) => c + g[3] * u[i] + g[4] * v[i]);
    const s = Math.hypot(...t);
    t = t.map((c) => c / s);
  }
  let count = 0;
  for (let k = 0; k < n; k += 1) {
    if (Math.abs(error(k * 4)) > limit) continue;
    // Delante de las dos cámaras.
    const [xa, ya, xb, yb] = rays.subarray(k * 4, k * 4 + 4);
    const p = [R[0] * xa + R[1] * ya + R[2], R[3] * xa + R[4] * ya + R[5], R[6] * xa + R[7] * ya + R[8]];
    // s·p + t = z·(xb, yb, 1)
    const c1 = [p[0] - p[2] * xb, p[1] - p[2] * yb];
    const c0 = [t[2] * xb - t[0], t[2] * yb - t[1]];
    const s = (c1[0] * c0[0] + c1[1] * c0[1]) / (c1[0] ** 2 + c1[1] ** 2 + 1e-12);
    if (!(s > 0.3) || !(s * p[2] + t[2] > 0.3)) continue;
    inside[k] = 1;
    count += 1;
  }
  return { R, t, inside, count };
}

// ---------- El mismo sitio en varias fotos ----------

/** Junta los pares en puntos: {start, photo, feature} (los de punto p van de start[p] a start[p + 1]). `seen`: los puntos de cada foto. */
export function tracksOf(seen, pairs) {
  const counts = seen.map((f) => f.count);
  const offset = [0];
  for (const c of counts) offset.push(offset.at(-1) + c);
  const all = offset.at(-1);
  const parent = Int32Array.from({ length: all }, (_, i) => i);
  const root = (i) => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  };
  for (const { a, b, list } of pairs) {
    for (let k = 0; k < list.length; k += 2) {
      const [p, q] = [root(offset[a] + list[k]), root(offset[b] + list[k + 1])];
      if (p !== q) parent[Math.max(p, q)] = Math.min(p, q);
    }
  }
  // Cada grupo seguido, con sus puntos en el orden de las fotos. El primero de un grupo es su raíz.
  const size = new Uint32Array(all);
  for (let i = 0; i < all; i += 1) size[(parent[i] = root(i))] += 1;
  const from = new Int32Array(all).fill(-1);
  const first = [];
  let total = 0;
  for (let i = 0; i < all; i += 1) {
    if (parent[i] !== i || size[i] < 2) continue;
    first.push(i);
    from[i] = total;
    total += size[i];
  }
  const [owner, inside] = [new Uint16Array(total), new Uint32Array(total)];
  const put = from.slice();
  counts.forEach((count, k) => {
    for (let i = 0; i < count; i += 1) {
      const r = parent[offset[k] + i];
      if (put[r] < 0) continue;
      owner[put[r]] = k;
      inside[put[r]++] = i;
    }
  });
  const start = [0];
  const [photo, feature] = [new Uint16Array(total), new Uint32Array(total)];
  let n = 0;
  for (const r of first) {
    const base = n;
    let twice = false;
    for (let k = from[r]; k < from[r] + size[r] && !twice; k += 1) {
      // Dos sitios distintos de la misma foto no pueden ser el mismo punto: se deja fuera entero.
      if (n > base && photo[n - 1] === owner[k]) {
        const { x, y } = seen[owner[k]];
        twice = Math.abs(x[feature[n - 1]] - x[inside[k]]) + Math.abs(y[feature[n - 1]] - y[inside[k]]) > 3;
      } else {
        photo[n] = owner[k];
        feature[n++] = inside[k];
      }
    }
    if (twice || n - base < 2) n = base;
    else start.push(n);
  }
  return { start: Uint32Array.from(start), photo: photo.slice(0, n), feature: feature.slice(0, n) };
}

/** El punto más cercano a todos los rayos, o null si salen casi paralelos. `rows`: [[pose, u, v, peso, lente si no es `lens`]]. */
export function intersect(rows, lens = null) {
  const S = new Float64Array(9);
  const b = new Float64Array(3);
  const rays = [];
  for (const [{ R, C }, u, v, w = 1, own = lens] of rows) {
    const [x, y] = unproject(own, u, v);
    const d = [R[0] * x + R[3] * y + R[6], R[1] * x + R[4] * y + R[7], R[2] * x + R[5] * y + R[8]];
    const n = Math.hypot(...d);
    for (let i = 0; i < 3; i += 1) d[i] /= n;
    rays.push(d);
    for (let i = 0; i < 3; i += 1) {
      for (let j = 0; j < 3; j += 1) {
        const m = ((i === j ? 1 : 0) - d[i] * d[j]) * w;
        S[i * 3 + j] += m;
        b[i] += m * C[j];
      }
    }
  }
  let widest = 1;
  for (const p of rays) for (const q of rays) widest = Math.min(widest, p[0] * q[0] + p[1] * q[1] + p[2] * q[2]);
  if (widest > Math.cos(rad(1.5)) || !solve(S, b, 3)) return null;
  return [b[0], b[1], b[2]];
}

// ---------- El lente ----------

// Lentes medidos con las fotos de varios trabajos (el foco y el centro, en anchos de foto). El foco cambia menos de 1 % entre
// uno y otro, pero en un vuelo que solo mira hacia abajo no se puede medir: se confunde con la altura.
const LENSES = { FC8482: [0.7365, 0.0015, 0.0007, 0.0625, -0.049] };
/** Lo que tarda en leer la foto cada cámara, medido igual. */
const READING = { FC8482: 0.018 };

/** El lente de partida de una cámara: el medido, si se conoce el modelo, o el del EXIF. */
export function firstLens({ width, height, focal, model = "" }) {
  const known = width * 3 === height * 4 ? LENSES[model] : null;
  if (!known) return { lens: Float64Array.of(focal, width / 2, height / 2, 0, 0, 0, 0, READING[model] ?? 0), known: false };
  const [f, cx, cy, k1, k2] = known;
  return { lens: Float64Array.of(f * width, width / 2 + cx * width, height / 2 + cy * width, k1, k2, 0, 0, READING[model] ?? 0), known: true };
}

/**
 * Cuánto se puede mover el lente. Sin fotos inclinadas, el foco se queda donde se sabe que está; la curva sí se deja acomodar un
 * poco (0.003): si se clava, el terreno entero sale abombado, unos centímetros en 15 metros.
 */
function lensRoom(lens0, known, tilted) {
  const f = lens0[0];
  if (known && !tilted) return [f * 1e-6, f * 0.01, f * 0.01, 0.003, 1e-7, 0.01, 0.01, 0.01];
  return known ? [f * 0.02, f * 0.01, f * 0.01, 0.05, 0.05, 0.01, 0.01, 0.01] : [f * 0.03, f * 0.02, f * 0.02, 0.1, 0.1, 0.01, 0.01, 0.05];
}

// ---------- Todas a la vez ----------

const LENS = 8;

/** Los lentes de `lens`, uno por uno (comparten la memoria). */
export const lensesOf = ({ lens }) => Array.from({ length: lens.length / LENS }, (_, i) => lens.subarray(i * LENS, (i + 1) * LENS));

/**
 * Una parte de los puntos del ajuste, con sus vistas: {start, photo, uv, points, own (dónde empieza el lente de cada foto), n
 * (fotos), L (números de los lentes), scale, speed (lo que avanzaba cada foto, de a tres), tall (el alto de las fotos de cada
 * lente)}. Se puede repartir entre hilos, porque lo que suman los puntos no depende del orden.
 */
export function createShare({ start, photo, uv, points: given, own, n, L, scale, speed = new Float64Array(n * 3), tall = [1] }) {
  const N = 6 * n + L;
  const P = start.length - 1;
  const W = new Float64Array(photo.length * 18);
  const WK = new Float64Array(P * L * 3);
  const VI = new Float64Array(P * 6);
  const GP = new Float64Array(P * 3);
  const Rs = new Float64Array(n * 9);
  const Cs = new Float64Array(n * 3);
  const flat = (poses) => {
    for (let i = 0; i < n; i += 1) {
      Rs.set(poses[i].R, i * 9);
      Cs.set(poses[i].C, i * 3);
    }
  };
  /** Cuándo se leyó la fila de cada vista: de -0.5, arriba, a 0.5. */
  const when = Float64Array.from(photo, (cam, o) => uv[o * 2 + 1] / (tall[own[cam] / LENS] ?? 1) - 0.5);
  let points = given;
  let next = given;
  return {
    /** Lo que falta para que cada punto caiga donde se vio. */
    cost(poses, lens, at = points) {
      flat(poses);
      const wide = scale * scale;
      let sum = 0;
      for (let p = 0; p < P; p += 1) {
        const [X, Y, Z] = [at[p * 3], at[p * 3 + 1], at[p * 3 + 2]];
        for (let o = start[p]; o < start[p + 1]; o += 1) {
          const cam = photo[o];
          const l0 = own[cam];
          const [r9, c3] = [cam * 9, cam * 3];
          const late = when[o] * lens[l0 + 7];
          const dx = X - Cs[c3] - speed[c3] * late;
          const dy = Y - Cs[c3 + 1] - speed[c3 + 1] * late;
          const dz = Z - Cs[c3 + 2] - speed[c3 + 2] * late;
          const c = Rs[r9 + 6] * dx + Rs[r9 + 7] * dy + Rs[r9 + 8] * dz;
          let e = 1e8;
          if (c > 0.1) {
            const x = (Rs[r9] * dx + Rs[r9 + 1] * dy + Rs[r9 + 2] * dz) / c;
            const y = (Rs[r9 + 3] * dx + Rs[r9 + 4] * dy + Rs[r9 + 5] * dz) / c;
            const r = x * x + y * y;
            const [k1, k2, p1, p2] = [lens[l0 + 3], lens[l0 + 4], lens[l0 + 5], lens[l0 + 6]];
            if (1 + r * (3 * k1 + 5 * r * k2) > 0) {
              const d = 1 + r * (k1 + r * k2);
              const ru = lens[l0] * (x * d + 2 * p1 * x * y + p2 * (r + 2 * x * x)) + lens[l0 + 1] - uv[o * 2];
              const rv = lens[l0] * (y * d + p1 * (r + 2 * y * y) + 2 * p2 * x * y) + lens[l0 + 2] - uv[o * 2 + 1];
              e = ru * ru + rv * rv;
            }
          }
          sum += Math.log1p(e / wide);
        }
      }
      return sum * wide;
    },
    /** Lo que estos puntos suman a las ecuaciones de las cámaras: {S, rhs}, con S hasta la diagonal. */
    gather(poses, lens, damp) {
      flat(poses);
      const S = new Float64Array(N * N);
      const rhs = new Float64Array(N);
      // Lo de cada cámara consigo misma y con su lente se suma aparte, y se pone en S al final.
      const own6 = new Float64Array(n * 36);
      const ownK = new Float64Array(n * LENS * 6);
      const KK = new Float64Array(L * LENS);
      const jc = new Float64Array(12);
      const jk = new Float64Array(16);
      jk[1] = 1;
      jk[10] = 1;
      WK.fill(0);
      const more = 1 + damp;
      for (let p = 0; p < P; p += 1) {
        let [v00, v01, v02, v11, v12, v22, g0, g1, g2] = [0, 0, 0, 0, 0, 0, 0, 0, 0];
        const [X, Y, Z] = [points[p * 3], points[p * 3 + 1], points[p * 3 + 2]];
        const wk = p * L * 3;
        const [first, last] = [start[p], start[p + 1]];
        for (let o = first; o < last; o += 1) {
          const cam = photo[o];
          const l0 = own[cam];
          const [r9, c3, q] = [cam * 9, cam * 3, o * 18];
          const f = lens[l0];
          const [k1, k2, p1, p2] = [lens[l0 + 3], lens[l0 + 4], lens[l0 + 5], lens[l0 + 6]];
          const [r0, r1, r2, r3, r4, r5, r6, r7, r8] = [Rs[r9], Rs[r9 + 1], Rs[r9 + 2], Rs[r9 + 3], Rs[r9 + 4], Rs[r9 + 5], Rs[r9 + 6], Rs[r9 + 7], Rs[r9 + 8]];
          const [s0, s1, s2] = [speed[c3] * when[o], speed[c3 + 1] * when[o], speed[c3 + 2] * when[o]];
          const dx = X - Cs[c3] - s0 * lens[l0 + 7];
          const dy = Y - Cs[c3 + 1] - s1 * lens[l0 + 7];
          const dz = Z - Cs[c3 + 2] - s2 * lens[l0 + 7];
          const a = r0 * dx + r1 * dy + r2 * dz;
          const b = r3 * dx + r4 * dy + r5 * dz;
          const c = r6 * dx + r7 * dy + r8 * dz;
          if (!(c > 0.1)) {
            W.fill(0, q, q + 18);
            continue;
          }
          const x = a / c;
          const y = b / c;
          const r = x * x + y * y;
          const d = 1 + r * (k1 + r * k2);
          const e = 2 * k1 + 4 * r * k2;
          const xd = x * d + 2 * p1 * x * y + p2 * (r + 2 * x * x);
          const yd = y * d + p1 * (r + 2 * y * y) + 2 * p2 * x * y;
          const ru = f * xd + lens[l0 + 1] - uv[o * 2];
          const rv = f * yd + lens[l0 + 2] - uv[o * 2 + 1];
          const w = 1 / (1 + (ru * ru + rv * rv) / (scale * scale));
          const xx = (f * (d + x * x * e + 2 * p1 * y + 6 * p2 * x)) / c;
          const xy = (f * (x * y * e + 2 * p1 * x + 2 * p2 * y)) / c;
          const yy = (f * (d + y * y * e + 6 * p1 * y + 2 * p2 * x)) / c;
          const lu = -(xx * x + xy * y);
          const lv = -(xy * x + yy * y);
          const u0 = xx * r0 + xy * r3 + lu * r6;
          const u1 = xx * r1 + xy * r4 + lu * r7;
          const u2 = xx * r2 + xy * r5 + lu * r8;
          const h0 = xy * r0 + yy * r3 + lv * r6;
          const h1 = xy * r1 + yy * r4 + lv * r7;
          const h2 = xy * r2 + yy * r5 + lv * r8;
          jc[0] = b * lu - c * xy;
          jc[1] = c * xx - a * lu;
          jc[2] = a * xy - b * xx;
          jc[3] = -u0;
          jc[4] = -u1;
          jc[5] = -u2;
          jc[6] = b * lv - c * yy;
          jc[7] = c * xy - a * lv;
          jc[8] = a * yy - b * xy;
          jc[9] = -h0;
          jc[10] = -h1;
          jc[11] = -h2;
          jk[0] = xd;
          jk[3] = f * x * r;
          jk[4] = f * x * r * r;
          jk[5] = f * 2 * x * y;
          jk[6] = f * (r + 2 * x * x);
          jk[7] = -(u0 * s0 + u1 * s1 + u2 * s2);
          jk[8] = yd;
          jk[11] = f * y * r;
          jk[12] = f * y * r * r;
          jk[13] = f * (r + 2 * y * y);
          jk[14] = f * 2 * x * y;
          jk[15] = -(h0 * s0 + h1 * s1 + h2 * s2);
          v00 += w * (u0 * u0 + h0 * h0);
          v01 += w * (u0 * u1 + h0 * h1);
          v02 += w * (u0 * u2 + h0 * h2);
          v11 += w * (u1 * u1 + h1 * h1);
          v12 += w * (u1 * u2 + h1 * h2);
          v22 += w * (u2 * u2 + h2 * h2);
          g0 -= w * (u0 * ru + h0 * rv);
          g1 -= w * (u1 * ru + h1 * rv);
          g2 -= w * (u2 * ru + h2 * rv);
          for (let i = 0; i < 6; i += 1) {
            const s = w * jc[i];
            const t = w * jc[i + 6];
            rhs[cam * 6 + i] -= s * ru + t * rv;
            const at = cam * 36 + i * 6;
            for (let j = 0; j <= i; j += 1) own6[at + j] += s * jc[j] + t * jc[j + 6];
            W[q + i * 3] = s * u0 + t * h0;
            W[q + i * 3 + 1] = s * u1 + t * h1;
            W[q + i * 3 + 2] = s * u2 + t * h2;
          }
          for (let i = 0; i < LENS; i += 1) {
            const s = w * jk[i];
            const t = w * jk[i + 8];
            rhs[6 * n + l0 + i] -= s * ru + t * rv;
            const at = (cam * LENS + i) * 6;
            ownK[at] += s * jc[0] + t * jc[6];
            ownK[at + 1] += s * jc[1] + t * jc[7];
            ownK[at + 2] += s * jc[2] + t * jc[8];
            ownK[at + 3] += s * jc[3] + t * jc[9];
            ownK[at + 4] += s * jc[4] + t * jc[10];
            ownK[at + 5] += s * jc[5] + t * jc[11];
            for (let j = 0; j <= i; j += 1) KK[(l0 + i) * LENS + j] += s * jk[j] + t * jk[j + 8];
            const k = wk + (l0 + i) * 3;
            WK[k] += s * u0 + t * h0;
            WK[k + 1] += s * u1 + t * h1;
            WK[k + 2] += s * u2 + t * h2;
          }
        }
        v00 = v00 * more + 1e-9;
        v11 = v11 * more + 1e-9;
        v22 = v22 * more + 1e-9;
        const m0 = v11 * v22 - v12 * v12;
        const m1 = v02 * v12 - v01 * v22;
        const m2 = v01 * v12 - v02 * v11;
        const det = 1 / (v00 * m0 + v01 * m1 + v02 * m2);
        const i00 = m0 * det;
        const i01 = m1 * det;
        const i02 = m2 * det;
        const i11 = (v00 * v22 - v02 * v02) * det;
        const i12 = (v01 * v02 - v00 * v12) * det;
        const i22 = (v00 * v11 - v01 * v01) * det;
        VI[p * 6] = i00;
        VI[p * 6 + 1] = i01;
        VI[p * 6 + 2] = i02;
        VI[p * 6 + 3] = i11;
        VI[p * 6 + 4] = i12;
        VI[p * 6 + 5] = i22;
        GP[p * 3] = g0;
        GP[p * 3 + 1] = g1;
        GP[p * 3 + 2] = g2;
        // W · V⁻¹, y lo que eso le quita a las filas de las cámaras anteriores del punto (las fotos de un punto van en orden).
        for (let o = first; o < last; o += 1) {
          const row = photo[o] * 6;
          for (let i = 0; i < 6; i += 1) {
            const q = o * 18 + i * 3;
            const [a, b, c] = [W[q], W[q + 1], W[q + 2]];
            const y0 = a * i00 + b * i01 + c * i02;
            const y1 = a * i01 + b * i11 + c * i12;
            const y2 = a * i02 + b * i12 + c * i22;
            rhs[row + i] -= y0 * g0 + y1 * g1 + y2 * g2;
            const line = (row + i) * N;
            for (let m = first; m <= o; m += 1) {
              const at = line + photo[m] * 6;
              const k = m * 18;
              S[at] -= y0 * W[k] + y1 * W[k + 1] + y2 * W[k + 2];
              S[at + 1] -= y0 * W[k + 3] + y1 * W[k + 4] + y2 * W[k + 5];
              S[at + 2] -= y0 * W[k + 6] + y1 * W[k + 7] + y2 * W[k + 8];
              S[at + 3] -= y0 * W[k + 9] + y1 * W[k + 10] + y2 * W[k + 11];
              S[at + 4] -= y0 * W[k + 12] + y1 * W[k + 13] + y2 * W[k + 14];
              S[at + 5] -= y0 * W[k + 15] + y1 * W[k + 16] + y2 * W[k + 17];
            }
          }
        }
        for (let i = 0; i < L; i += 1) {
          const [a, b, c] = [WK[wk + i * 3], WK[wk + i * 3 + 1], WK[wk + i * 3 + 2]];
          if (a === 0 && b === 0 && c === 0) continue;
          const y0 = a * i00 + b * i01 + c * i02;
          const y1 = a * i01 + b * i11 + c * i12;
          const y2 = a * i02 + b * i12 + c * i22;
          rhs[6 * n + i] -= y0 * g0 + y1 * g1 + y2 * g2;
          const line = (6 * n + i) * N;
          for (let m = first; m < last; m += 1) {
            const at = line + photo[m] * 6;
            for (let j = 0, k = m * 18; j < 6; j += 1, k += 3) S[at + j] -= y0 * W[k] + y1 * W[k + 1] + y2 * W[k + 2];
          }
          for (let j = 0; j <= i; j += 1) S[line + 6 * n + j] -= y0 * WK[wk + j * 3] + y1 * WK[wk + j * 3 + 1] + y2 * WK[wk + j * 3 + 2];
        }
      }
      for (let cam = 0; cam < n; cam += 1) {
        const at = cam * 6;
        for (let i = 0; i < 6; i += 1) for (let j = 0; j <= i; j += 1) S[(at + i) * N + at + j] += own6[cam * 36 + i * 6 + j];
        for (let i = 0; i < LENS; i += 1) for (let j = 0; j < 6; j += 1) S[(6 * n + own[cam] + i) * N + at + j] += ownK[(cam * LENS + i) * 6 + j];
      }
      for (let i = 0; i < L; i += 1) for (let j = 0; j <= i % LENS; j += 1) S[(6 * n + i) * N + 6 * n + i - (i % LENS) + j] += KK[i * LENS + j];
      return { S, rhs };
    },
    /** Mueve los puntos con lo que se movieron las cámaras, sin quedarse todavía con eso, y da lo que falta entonces. */
    move(step, poses, lens) {
      next = new Float64Array(points.length);
      for (let p = 0; p < P; p += 1) {
        let [s0, s1, s2] = [GP[p * 3], GP[p * 3 + 1], GP[p * 3 + 2]];
        for (let o = start[p]; o < start[p + 1]; o += 1) {
          for (let i = 0, k = o * 18; i < 6; i += 1, k += 3) {
            const d = step[photo[o] * 6 + i];
            s0 -= W[k] * d;
            s1 -= W[k + 1] * d;
            s2 -= W[k + 2] * d;
          }
        }
        for (let i = 0, k = p * L * 3; i < L; i += 1, k += 3) {
          const d = step[6 * n + i];
          s0 -= WK[k] * d;
          s1 -= WK[k + 1] * d;
          s2 -= WK[k + 2] * d;
        }
        const q = p * 6;
        next[p * 3] = points[p * 3] + VI[q] * s0 + VI[q + 1] * s1 + VI[q + 2] * s2;
        next[p * 3 + 1] = points[p * 3 + 1] + VI[q + 1] * s0 + VI[q + 3] * s1 + VI[q + 4] * s2;
        next[p * 3 + 2] = points[p * 3 + 2] + VI[q + 2] * s0 + VI[q + 4] * s1 + VI[q + 5] * s2;
      }
      return this.cost(poses, lens, next);
    },
    accept() {
      points = next;
    },
    points: () => points,
  };
}

/** Reparte los puntos en `count` partes que cuestan más o menos lo mismo: [[desde, hasta], ...]. */
export function cutPoints(start, count) {
  const P = start.length - 1;
  const cost = (p) => (start[p + 1] - start[p]) * (start[p + 1] - start[p] + 8);
  let all = 0;
  for (let p = 0; p < P; p += 1) all += cost(p);
  const out = [];
  let from = 0;
  let sum = 0;
  for (let p = 0; p < P; p += 1) {
    sum += cost(p);
    if (sum >= (all * (out.length + 1)) / count || p === P - 1) {
      out.push([from, p + 1]);
      from = p + 1;
    }
  }
  return out;
}

/** Los mismos números que createShare, con cada parte en otro hilo. `helpers`: funciones que piden algo a un hilo. */
async function shareOut({ start, photo, uv, points, own, n, L, scale, speed, tall }, helpers) {
  // Cada parte guarda una tabla de las cámaras: con muchas fotos no caben tantas.
  const most = Math.max(1, Math.floor(6e8 / ((6 * n + L) ** 2 * 8)));
  const cuts = cutPoints(start, Math.min(helpers.length, most));
  const crew = helpers.slice(0, cuts.length);
  const all = (make) => Promise.all(crew.map((ask, i) => ask(make(i))));
  const total = (list) => list.reduce((s, v) => s + v, 0);
  await all((i) => {
    const [p0, p1] = cuts[i];
    const [o0, o1] = [start[p0], start[p1]];
    return { step: "open", share: { start: start.slice(p0, p1 + 1).map((o) => o - o0), photo: photo.slice(o0, o1), uv: uv.slice(o0 * 2, o1 * 2), points: points.slice(p0 * 3, p1 * 3), own, n, L, scale, speed, tall } };
  });
  return {
    cost: async (poses, lens) => total(await all(() => ({ step: "cost", poses, lens }))),
    async gather(poses, lens, damp) {
      const [first, ...rest] = await all(() => ({ step: "gather", poses, lens, damp }));
      const N = first.rhs.length;
      for (const { S, rhs } of rest) {
        for (let i = 0; i < N; i += 1) {
          first.rhs[i] += rhs[i];
          for (let k = i * N; k <= i * N + i; k += 1) first.S[k] += S[k];
        }
      }
      return first;
    },
    move: async (step, poses, lens) => total(await all(() => ({ step: "move", moved: step, poses, lens }))),
    accept: () => all(() => ({ step: "accept" })),
    async points() {
      const out = new Float64Array(points.length);
      (await all(() => ({ step: "points" }))).forEach((part, i) => out.set(part, cuts[i][0] * 3));
      return out;
    },
  };
}

/**
 * Mueve las poses, el lente y los puntos hasta que cada punto caiga donde se vio (ajuste de haces, con el complemento de
 * Schur). `work`: {poses, lens (los lentes, uno tras otro), camera (qué lente lleva cada foto), points: Float64Array, start, photo,
 * uv: Float64Array, priors: [{C}, o null si no se sabe dónde estaba], lens0}. Cambia `work`. `helpers`: otros
 * hilos que hacen una parte (ver shareOut).
 */
export async function adjust(work, { scale = 2, turns: most = 10, lensSigma = new Array(work.lens.length).fill(1e-7), sigma = [1.5, 0.5], progress = null, enough = 1e-4, helpers = null } = {}) {
  const { start, photo, uv, priors, lens0 } = work;
  const n = work.poses.length;
  // Los números de todos los lentes, y dónde empiezan los de cada foto.
  const L = work.lens.length;
  const own = Uint16Array.from(work.camera ?? new Uint8Array(n), (c) => c * LENS);
  const N = 6 * n + L;
  const whole = { start, photo, uv, points: work.points, own, n, L, scale, speed: work.speed, tall: work.tall };
  const share = helpers?.length ? await shareOut(whole, helpers) : createShare(whole);
  const pull = (poses, lens) => {
    let sum = 0;
    poses.forEach(({ C }, i) => {
      const o = priors[i];
      if (o) sum += scale * scale * (Math.log1p(((C[0] - o.C[0]) ** 2 + (C[1] - o.C[1]) ** 2) / sigma[0] ** 2) + Math.log1p((C[2] - o.C[2]) ** 2 / sigma[1] ** 2));
    });
    for (let k = 0; k < L; k += 1) sum += ((lens[k] - lens0[k]) / lensSigma[k]) ** 2;
    return sum;
  };
  let now = pull(work.poses, work.lens) + (await share.cost(work.poses, work.lens));
  const first = now;
  let damp = 1e-4;
  for (let turn = 0; turn < most; turn += 1) {
    progress?.(turn / most);
    const { poses, lens } = work;
    const { S, rhs } = await share.gather(poses, lens, damp);
    for (let i = 0; i < n; i += 1) {
      const o = priors[i];
      if (!o) continue;
      const { C } = poses[i];
      const level = 1 / (1 + ((C[0] - o.C[0]) ** 2 + (C[1] - o.C[1]) ** 2) / sigma[0] ** 2);
      const tall = 1 / (1 + (C[2] - o.C[2]) ** 2 / sigma[1] ** 2);
      for (let k = 0; k < 3; k += 1) {
        const w = (scale * scale * (k < 2 ? level : tall)) / sigma[k < 2 ? 0 : 1] ** 2;
        const at = 6 * i + 3 + k;
        S[at * N + at] += w;
        rhs[at] -= w * (C[k] - o.C[k]);
      }
    }
    for (let k = 0; k < L; k += 1) {
      const at = 6 * n + k;
      S[at * N + at] += 1 / lensSigma[k] ** 2;
      rhs[at] -= (lens[k] - lens0[k]) / lensSigma[k] ** 2;
    }
    for (let i = 0; i < N; i += 1) S[i * N + i] = S[i * N + i] * (1 + damp) + 1e-9;
    if (!solve(S, rhs, N)) {
      damp *= 100;
      if (damp > 1e6) break;
      continue;
    }
    const nextPoses = poses.map(({ R, C }, i) => ({ R: turned(R, rhs[i * 6], rhs[i * 6 + 1], rhs[i * 6 + 2]), C: Float64Array.from(C, (v, k) => v + rhs[i * 6 + 3 + k]) }));
    const nextLens = Float64Array.from(lens, (v, k) => v + rhs[6 * n + k]);
    const then = pull(nextPoses, nextLens) + (await share.move(rhs, nextPoses, nextLens));
    if (then < now) {
      Object.assign(work, { poses: nextPoses, lens: nextLens });
      await share.accept();
      const gain = (now - then) / now;
      now = then;
      damp = Math.max(1e-9, damp / 8);
      if (gain < enough) break;
    } else {
      damp *= 10;
      if (damp > 1e6) break;
    }
  }
  work.points = await share.points();
  return { before: first, after: now };
}

/** De dónde se leyó la fila `v` de la foto `i` de `work`. */
function centerAt({ poses, speed, tall, camera }, lens, i, v) {
  const { C } = poses[i];
  const kind = camera?.[i] ?? 0;
  const late = speed ? (v / tall[kind] - 0.5) * (lens[kind * LENS + 7] || 0) : 0;
  return late ? [C[0] + speed[i * 3] * late, C[1] + speed[i * 3 + 1] * late, C[2] + speed[i * 3 + 2] * late] : [C[0], C[1], C[2]];
}

/**
 * Pone cada punto en el cruce de sus rayos y quita las vistas que caen a más de `limit` píxeles, y los puntos que se quedan sin dos.
 * Son cientos de miles de vistas: todo va en listas de números, sin un arreglo por cada una.
 */
export function rebuild(work, tracks, seen, limit) {
  const { poses, camera, lens } = work;
  const all = tracks.photo.length;
  const most = tracks.start.reduce((m, s, i) => Math.max(m, i ? s - tracks.start[i - 1] : 0), 0);
  const start = new Uint32Array(tracks.start.length);
  const [photo, uv, feature, points] = [new Uint16Array(all), new Float64Array(all * 2), new Uint32Array(all), new Float64Array((tracks.start.length - 1) * 3)];
  // Las vistas del punto: el centro, el rayo, y su lugar en la lista.
  const [rows, rays] = [new Float64Array(most * 3), new Float64Array(most * 3)];
  const [which, errors] = [new Uint32Array(most), new Float64Array(most)];
  const near = Math.cos(rad(1.5));
  let [P, n] = [0, 0];
  for (let p = 0; p + 1 < tracks.start.length; p += 1) {
    let m = 0;
    for (let o = tracks.start[p]; o < tracks.start[p + 1]; o += 1, m += 1) {
      const i = tracks.photo[o];
      const { R } = poses[i];
      const l0 = (camera?.[i] ?? 0) * LENS;
      const [u, v] = [seen[i].x[tracks.feature[o]], seen[i].y[tracks.feature[o]]];
      const [k1, k2, p1, p2] = [lens[l0 + 3], lens[l0 + 4], lens[l0 + 5], lens[l0 + 6]];
      const a = (u - lens[l0 + 1]) / lens[l0];
      const b = (v - lens[l0 + 2]) / lens[l0];
      let x = a;
      let y = b;
      for (let k = 0; k < 6; k += 1) {
        const r = x * x + y * y;
        const d = 1 + r * (k1 + r * k2);
        const nx = (a - 2 * p1 * x * y - p2 * (r + 2 * x * x)) / d;
        y = (b - p1 * (r + 2 * y * y) - 2 * p2 * x * y) / d;
        x = nx;
      }
      const [d0, d1, d2] = [R[0] * x + R[3] * y + R[6], R[1] * x + R[4] * y + R[7], R[2] * x + R[5] * y + R[8]];
      const long = Math.sqrt(d0 * d0 + d1 * d1 + d2 * d2);
      rays[m * 3] = d0 / long;
      rays[m * 3 + 1] = d1 / long;
      rays[m * 3 + 2] = d2 / long;
      const C = centerAt(work, lens, i, v);
      rows[m * 3] = C[0];
      rows[m * 3 + 1] = C[1];
      rows[m * 3 + 2] = C[2];
      which[m] = o;
    }
    let good = false;
    let [X, Y, Z] = [0, 0, 0];
    for (let turn = 0; turn < 4 && m >= 2; turn += 1) {
      // Si todas miran casi por el mismo lado, no se sabe a qué distancia queda.
      let apart = false;
      for (let i = 1; i < m && !apart; i += 1) for (let j = 0; j < i && !apart; j += 1) apart = rays[i * 3] * rays[j * 3] + rays[i * 3 + 1] * rays[j * 3 + 1] + rays[i * 3 + 2] * rays[j * 3 + 2] <= near;
      if (!apart) break;
      let [s00, s01, s02, s11, s12, s22, b0, b1, b2] = [0, 0, 0, 0, 0, 0, 0, 0, 0];
      for (let i = 0; i < m; i += 1) {
        const [d0, d1, d2] = [rays[i * 3], rays[i * 3 + 1], rays[i * 3 + 2]];
        const [c0, c1, c2] = [rows[i * 3], rows[i * 3 + 1], rows[i * 3 + 2]];
        const along = d0 * c0 + d1 * c1 + d2 * c2;
        s00 += 1 - d0 * d0;
        s01 -= d0 * d1;
        s02 -= d0 * d2;
        s11 += 1 - d1 * d1;
        s12 -= d1 * d2;
        s22 += 1 - d2 * d2;
        b0 += c0 - d0 * along;
        b1 += c1 - d1 * along;
        b2 += c2 - d2 * along;
      }
      const [m0, m1, m2] = [s11 * s22 - s12 * s12, s02 * s12 - s01 * s22, s01 * s12 - s02 * s11];
      const det = s00 * m0 + s01 * m1 + s02 * m2;
      if (!(det > 0)) break;
      X = (m0 * b0 + m1 * b1 + m2 * b2) / det;
      Y = (m1 * b0 + (s00 * s22 - s02 * s02) * b1 + (s01 * s02 - s00 * s12) * b2) / det;
      Z = (m2 * b0 + (s01 * s02 - s00 * s12) * b1 + (s00 * s11 - s01 * s01) * b2) / det;
      let worst = 0;
      for (let i = 0; i < m; i += 1) {
        const o = which[i];
        errors[i] = missed(poses[tracks.photo[o]].R, rows[i * 3], rows[i * 3 + 1], rows[i * 3 + 2], lens, (camera?.[tracks.photo[o]] ?? 0) * LENS, X, Y, Z, seen[tracks.photo[o]].x[tracks.feature[o]], seen[tracks.photo[o]].y[tracks.feature[o]]);
        worst = Math.max(worst, errors[i]);
      }
      if (worst <= limit) {
        good = true;
        break;
      }
      // Fuera las peores, de a poco: una mala mueve el punto y hace ver mal a las buenas.
      const keep = Math.max(limit, worst * 0.6);
      let k = 0;
      for (let i = 0; i < m; i += 1) {
        if (!(errors[i] <= keep)) continue;
        rows.copyWithin(k * 3, i * 3, i * 3 + 3);
        rays.copyWithin(k * 3, i * 3, i * 3 + 3);
        which[k++] = which[i];
      }
      m = k;
    }
    if (!good) continue;
    for (let i = 0; i < m; i += 1, n += 1) {
      const o = which[i];
      photo[n] = tracks.photo[o];
      feature[n] = tracks.feature[o];
      uv[n * 2] = seen[photo[n]].x[feature[n]];
      uv[n * 2 + 1] = seen[photo[n]].y[feature[n]];
    }
    points[P * 3] = X;
    points[P * 3 + 1] = Y;
    points[P * 3 + 2] = Z;
    start[++P] = n;
  }
  return Object.assign(work, { start: start.slice(0, P + 1), photo: photo.slice(0, n), uv: uv.slice(0, n * 2), points: points.slice(0, P * 3), feature: feature.slice(0, n) });
}

/** A cuántos píxeles de (u, v) cae el punto en una foto. Es la cuenta de project. */
function missed(R, cx, cy, cz, lens, l0, X, Y, Z, u, v) {
  const [dx, dy, dz] = [X - cx, Y - cy, Z - cz];
  const c = R[6] * dx + R[7] * dy + R[8] * dz;
  if (!(c > 0.1)) return Infinity;
  const x = (R[0] * dx + R[1] * dy + R[2] * dz) / c;
  const y = (R[3] * dx + R[4] * dy + R[5] * dz) / c;
  const r = x * x + y * y;
  const [k1, k2, p1, p2] = [lens[l0 + 3], lens[l0 + 4], lens[l0 + 5], lens[l0 + 6]];
  if (1 + r * (3 * k1 + 5 * r * k2) <= 0) return Infinity;
  const d = 1 + r * (k1 + r * k2);
  const ru = lens[l0] * (x * d + 2 * p1 * x * y + p2 * (r + 2 * x * x)) + lens[l0 + 1] - u;
  const rv = lens[l0] * (y * d + p1 * (r + 2 * y * y) + 2 * p2 * x * y) + lens[l0 + 2] - v;
  return Math.sqrt(ru * ru + rv * rv);
}

/** Errores en píxeles de todas las vistas de `work`. */
export function errorsOf(work) {
  const { poses, lens, camera, points, start, photo, uv } = work;
  const list = new Float32Array(photo.length);
  for (let p = 0; p + 1 < start.length; p += 1) {
    for (let o = start[p]; o < start[p + 1]; o += 1) {
      const C = centerAt(work, lens, photo[o], uv[o * 2 + 1]);
      list[o] = missed(poses[photo[o]].R, C[0], C[1], C[2], lens, (camera?.[photo[o]] ?? 0) * LENS, points[p * 3], points[p * 3 + 1], points[p * 3 + 2], uv[o * 2], uv[o * 2 + 1]);
    }
  }
  return list;
}

/** De cada punto, las vistas que entran al ajuste: más no lo mejoran, y el tiempo crece con el cuadrado. */
const VIEWS = 16;

/** Los `most` puntos que se ven en más fotos, con hasta VIEWS de sus vistas, repartidas. */
function longest(tracks, most) {
  const count = tracks.start.length - 1;
  most = Math.min(most, count);
  const size = Uint32Array.from({ length: count }, (_, p) => tracks.start[p + 1] - tracks.start[p]);
  const chosen = Array.from(size, (_, p) => p).sort((p, q) => size[q] - size[p]).slice(0, most);
  const start = new Uint32Array(most + 1);
  chosen.forEach((p, i) => (start[i + 1] = start[i] + Math.min(VIEWS, size[p])));
  const [photo, feature] = [new Uint16Array(start[most]), new Uint32Array(start[most])];
  chosen.forEach((p, i) => {
    const m = start[i + 1] - start[i];
    for (let k = 0; k < m; k += 1) {
      const o = tracks.start[p] + (m === size[p] ? k : Math.floor(((k + 0.5) * size[p]) / m));
      photo[start[i] + k] = tracks.photo[o];
      feature[start[i] + k] = tracks.feature[o];
    }
  });
  return { start, photo, feature };
}

/** Los puntos que dos fotos deben compartir para contar como unidas. */
const TIED = 12;

/**
 * Las fotos del grupo más grande que quedó unido entre sí: 1 si está, 0 si no. Un grupo suelto se queda donde dijo el GPS, a
 * metros de los demás, aunque sus fotos casen entre ellas. Los cuadros de video (`video[i]`) no cuentan para escoger el grupo.
 */
export function mainGroup({ start, photo }, n, video = null) {
  const shared = new Uint32Array(n * n);
  for (let p = 0; p + 1 < start.length; p += 1) {
    for (let i = start[p]; i < start[p + 1]; i += 1) for (let j = start[p]; j < i; j += 1) shared[Math.max(photo[i], photo[j]) * n + Math.min(photo[i], photo[j])] += 1;
  }
  const group = new Int32Array(n).fill(-1);
  const sizes = [];
  for (let first = 0; first < n; first += 1) {
    if (group[first] >= 0) continue;
    const queue = [first];
    group[first] = sizes.length;
    for (let k = 0; k < queue.length; k += 1) {
      for (let j = 0; j < n; j += 1) {
        if (group[j] >= 0 || shared[Math.max(queue[k], j) * n + Math.min(queue[k], j)] < TIED) continue;
        group[j] = sizes.length;
        queue.push(j);
      }
    }
    sizes.push(video ? queue.filter((i) => !video[i]).length : queue.length);
  }
  const main = sizes.indexOf(Math.max(...sizes));
  return Uint8Array.from(group, (g) => (g === main ? 1 : 0));
}

/**
 * La alineación completa, ya con los pares: devuelve {poses, lenses, camera (qué lente lleva cada foto), points, start, photo, uv,
 * views (vistas por foto), error (mediana en píxeles), joined (lo de mainGroup)}. `pairs`: [{a, b, list}] de verifyPair, `seen`:
 * los puntos de cada foto. Para añadir cuadros de video a unas fotos ya alineadas, todas llegan con la `pose` que se sabe, los
 * cuadros con `video` (no hay GPS que los sujete, y su lente es otro) y en `lenses` van los dos lentes. Una foto con `speed` se corrige
 * por lo que avanzó el dron mientras se leía.
 */
export async function arrange({ photos, seen, pairs, model = "", lenses = null, progress = null, helpers = null }) {
  const poses = photos.map((p) => p.pose ?? poseOf(p));
  const priors = photos.map((p) => (p.video ? null : poseOf(p)));
  const camera = Uint8Array.from(photos, (p) => (p.video ? 1 : 0));
  const pitch = photos.filter((p) => !p.video).map((p) => p.pitch).sort((a, b) => a - b);
  const tilted = pitch[Math.floor(pitch.length * 0.95)] - pitch[0] > 15;
  const kinds = [photos.find((p) => !p.video), photos.find((p) => p.video)].filter(Boolean).map((p, i) => ({ height: p.height, ...firstLens({ ...p, model: i ? "" : model }) }));
  const lens = Float64Array.from(kinds.flatMap((k) => [...k.lens]));
  const room = kinds.flatMap((k) => lensRoom(k.lens, k.known, tilted));
  const tracks = tracksOf(seen, pairs);
  const few = longest(tracks, Math.max(2500, photos.length * 20));
  // Para el ajuste fino bastan los que más fotos unen: con el resto solo se tarda más.
  const many = longest(tracks, Math.max(6000, photos.length * 75));
  const speed = new Float64Array(photos.length * 3);
  photos.forEach((p, i) => p.speed && speed.set(p.speed, i * 3));
  const tall = kinds.map((k) => k.height);
  const work = { poses, priors, camera, speed, tall, lens: lenses ? Float64Array.from(lenses.flatMap((l) => Array.from({ length: LENS }, (_, k) => l[k] ?? 0))) : lens.slice(), lens0: lens };
  const rounds = [
    { set: few, limit: 400, scale: 60, turns: 6, enough: 0.01 },
    { set: few, limit: 120, scale: 20, turns: 6, enough: 0.01 },
    { set: few, limit: 40, scale: 8, turns: 8, lensSigma: room, enough: 0.003 },
    { set: few, limit: 12, scale: 3, turns: 15, lensSigma: room, enough: 0.001 },
    { set: many, limit: 4, scale: 1.5, turns: 6, lensSigma: room, enough: 0.001 },
    { set: many, limit: 2.5, scale: 1, turns: 8, lensSigma: room, enough: 0.0005 },
  ].slice(lenses ? 3 : 0);
  for (const [i, { set, limit, ...how }] of rounds.entries()) {
    rebuild(work, set, seen, limit);
    await adjust(work, { ...how, helpers, progress: (part) => progress?.((i + part) / rounds.length) });
  }
  rebuild(work, tracks, seen, 2.5);
  const views = new Uint32Array(photos.length);
  for (const p of work.photo) views[p] += 1;
  const errors = errorsOf(work);
  // Para la mediana basta una parte.
  const each = Math.ceil(errors.length / 60000);
  const sorted = errors.filter((_, i) => i % each === 0).sort();
  return { poses: work.poses, lenses: lensesOf(work).map((l) => l.slice()), camera, points: work.points, start: work.start, photo: work.photo, feature: work.feature, uv: work.uv, views, joined: mainGroup(work, photos.length, camera), error: sorted[sorted.length >> 1] ?? NaN };
}
