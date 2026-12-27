// Poner el modelo a nivel con lo que midió el gimbal. El GPS del dron se corre medio metro de altura durante un vuelo, y alineado solo
// con él un modelo sale inclinado hasta 2 cm por metro: las pendientes y el agua del techo salen mal. Cada foto dice cómo estaba la
// cámara contra la vertical; juntas, y sin el error fijo de la cámara, dejan 2 mm por metro. Sin DOM: también corre en las pruebas.

const rad = (d) => (d * Math.PI) / 180;

/**
 * Cuánto mira de lado la cámara cuando el gimbal dice que mira recto hacia abajo (mm por metro, hacia la derecha y hacia abajo de la
 * foto). En seis vuelos de un mismo Mini 4 Pro salió igual, a 1 mm; en otro dron puede ser distinto, y volando en dos rumbos se mide.
 */
const BIAS = { FC8482: [-22.5, 11.5] };
const BIAS_ERROR = 3;
/** Lo que puede estar inclinado un modelo hecho con el GPS, y lo que se equivoca el gimbal en cada foto (mm por metro). */
const GPS_ERROR = 10;
const PHOTO_ERROR = 3;
/** Las fotos seguidas se equivocan parecido: tantas valen por una. */
const ALIKE = 8;
/** Al terminar una vuelta el gimbal tarda en asentarse (s). */
const SETTLE = 25;

/** Resuelve A·x = b, simétrica, y da también la inversa. */
function solve(A, b) {
  const n = b.length;
  const M = A.map((row, i) => [...row, ...row.map((_, j) => (i === j ? 1 : 0))]);
  for (let i = 0; i < n; i += 1) {
    let top = i;
    for (let k = i + 1; k < n; k += 1) if (Math.abs(M[k][i]) > Math.abs(M[top][i])) top = k;
    [M[i], M[top]] = [M[top], M[i]];
    const by = M[i][i];
    M[i] = M[i].map((v) => v / by);
    for (let k = 0; k < n; k += 1) if (k !== i && M[k][i]) M[k] = M[k].map((v, j) => v - M[k][i] * M[i][j]);
  }
  const inverse = M.map((row) => row.slice(n));
  return { x: inverse.map((row) => row.reduce((s, v, j) => s + v * b[j], 0)), inverse };
}

/** De las fotos que miran hacia abajo, en el orden en que se tomaron, las que ya llevan `wait` segundos en el mismo rumbo. */
function settled(photos, wait) {
  const list = photos.filter((p) => p.pitch <= -85).sort((a, b) => a.time - b.time);
  let start = 0;
  return list.filter((p, i) => {
    const before = list[i - 1];
    const turn = before && Math.abs(((((p.yaw - before.yaw + 180) % 360) + 360) % 360) - 180);
    if (!before || turn > 6 || p.time - before.time > 40) start = p.time;
    return p.time - start >= wait;
  });
}

/**
 * Hacia dónde queda «arriba» en un modelo alineado con el GPS: {up: [x, y, 1], error (mm por metro), used (fotos)}, o null si las
 * fotos no alcanzan para saberlo. `photos`: [{pose, yaw, pitch (los del gimbal, en grados), time (s)}]; `model`: el de la cámara.
 */
export function levelOf(photos, model = "") {
  let used = [];
  for (const wait of [SETTLE, SETTLE / 2, 0]) if (used.length < 12) used = settled(photos, wait);
  if (used.length < 5) return null;
  // Para cada foto, R·arriba es lo que midió el gimbal más el error fijo de la cámara: dos ecuaciones y cuatro incógnitas en total.
  const rows = used.flatMap(({ pose: { R }, pitch }) => {
    const tilt = rad(pitch);
    // «Arriba» visto por la cámara, según el gimbal.
    const seen = [0, Math.cos(tilt) / Math.sin(tilt)];
    return [0, 1].map((k) => ({ a: [R[k * 3], R[k * 3 + 1], k ? 0 : -1, k ? -1 : 0], b: (seen[k] - R[k * 3 + 2]) * 1000, w: 1 }));
  });
  const bias = BIAS[model];
  const trust = [1 / GPS_ERROR ** 2, 1 / GPS_ERROR ** 2, ...[0, 1].map(() => (bias ? 1 / BIAS_ERROR ** 2 : 1e-6))];
  const start = [0, 0, ...(bias ?? [0, 0])];
  const each = 1 / (ALIKE * PHOTO_ERROR ** 2);
  let found = null;
  for (let round = 0; round < 30; round += 1) {
    const A = trust.map((t, i) => trust.map((_, j) => (i === j ? t : 0)));
    const b = trust.map((t, i) => t * start[i]);
    for (const r of rows) for (let i = 0; i < 4; i += 1) {
      b[i] += each * r.w * r.a[i] * r.b;
      for (let j = 0; j < 4; j += 1) A[i][j] += each * r.w * r.a[i] * r.a[j];
    }
    found = solve(A, b);
    for (const r of rows) r.w = 1 / (1 + ((r.b - r.a.reduce((s, v, i) => s + v * found.x[i], 0)) / 2.5) ** 2);
  }
  const { x, inverse } = found;
  return { up: [x[0] / 1000, x[1] / 1000, 1], error: Math.sqrt((inverse[0][0] + inverse[1][1]) / 2), used: used.length };
}

/** El giro que pone `up` derecho hacia arriba, por filas. */
export function uprightTurn(up) {
  const long = Math.hypot(...up);
  const [x, y, z] = up.map((v) => v / long);
  const k = 1 / (1 + z);
  return [1 - k * x * x, -k * x * y, -x, -k * x * y, 1 - k * y * y, -y, x, y, z];
}

const times = (Q, [x, y, z]) => [0, 3, 6].map((r) => Q[r] * x + Q[r + 1] * y + Q[r + 2] * z);

/** Gira cámaras y puntos con `Q` alrededor de `center`: cada foto sigue viendo lo mismo en el mismo píxel. */
export function turned({ poses, points }, Q, center) {
  const move = (p) => times(Q, p.map((v, k) => v - center[k])).map((v, k) => v + center[k]);
  const out = points.slice();
  for (let i = 0; i + 2 < points.length; i += 3) out.set(move([points[i], points[i + 1], points[i + 2]]), i);
  return {
    points: out,
    poses: poses.map(({ R, C }) => ({ R: Float64Array.from([0, 3, 6].flatMap((r) => times(Q, [R[r], R[r + 1], R[r + 2]]))), C: Float64Array.from(move([...C])) })),
  };
}
