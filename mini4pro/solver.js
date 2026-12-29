// Resuelve A·x = b, con A simétrica y positiva (Cholesky por bloques). El ajuste de la alineación lo hace unas quince veces con seis
// incógnitas por foto, y el trabajo crece con el cubo: con 300 fotos son 2400 millones de multiplicaciones cada vez.

/** Columnas que se resuelven de una vez: lo que cabe en la memoria rápida del procesador. */
const BLOCK = 48;
/** Con menos incógnitas no se gana nada. */
const LARGE = 200;

/** Resuelve A·x = b en su sitio (A de n × n, de la que se usa hasta la diagonal). Da false si A no es positiva. */
export function solve(A, b, n) {
  if (n >= LARGE && take) return solveLarge(A, b, n);
  const side = new Float64Array(n * BLOCK);
  for (let from = 0; from < n; from += BLOCK) {
    const to = Math.min(n, from + BLOCK);
    // Las filas del bloque, con lo que ya se resolvió a la izquierda.
    if (!corner(A, n, from, to)) return false;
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
  finish(A, b, n, n);
  return true;
}

/** El cuadro de la diagonal, de `from` a `to`. */
function corner(A, row, from, to) {
  for (let i = from; i < to; i += 1) {
    const ri = i * row;
    for (let j = from; j <= i; j += 1) {
      const rj = j * row;
      let sum = A[ri + j];
      for (let k = from; k < j; k += 1) sum -= A[ri + k] * A[rj + k];
      if (i === j) {
        if (!(sum > 0)) return false;
        A[ri + i] = Math.sqrt(sum);
      } else A[ri + j] = sum / A[rj + j];
    }
  }
  return true;
}

/** Con A ya en triángulo, saca x. */
function finish(A, b, n, row) {
  for (let i = 0; i < n; i += 1) {
    let sum = b[i];
    for (let k = 0; k < i; k += 1) sum -= A[i * row + k] * b[k];
    b[i] = sum / A[i * row + i];
  }
  for (let i = n - 1; i >= 0; i -= 1) {
    b[i] /= A[i * row + i];
    for (let k = 0; k < i; k += 1) b[k] -= A[i * row + k] * b[i];
  }
}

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

/**
 * take(dst, row, p, q, many, deep), en WebAssembly: en cuadros de 4 × 4 seguidos hace dst[r][c] -= suma de p[k][r] · q[k][c], con k
 * hasta `deep`. `row`: los bytes de una fila de dst; q sigue de un cuadro al otro. Es casi todo el trabajo, y así el procesador hace
 * dos multiplicaciones de una vez.
 */
const take = (() => {
  const [DST, ROW, P, Q, MANY, DEEP, AT, END, D1, S, U, V, SUM] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 11, 12, 13, 14];
  const get = (i) => [0x20, i];
  const set = (i) => [0x21, i];
  const tee = (i) => [0x22, i];
  const add = 0x6a;
  const number = (v) => [0x41, v];
  const pair = (op, offset) => [0xfd, op, op === 10 ? 3 : 4, offset]; // 0: leer dos, 10: leer uno y repetirlo, 11: guardar dos
  const [TIMES, MINUS] = [[0xfd, 0xf2, 1], [0xfd, 0xf1, 1]];
  const line = (r) => (r ? D1 + r - 1 : DST);
  const each = (make) => [0, 1, 2, 3].flatMap((r) => [0, 1].flatMap((h) => make(r, h, SUM + r * 2 + h)));
  const code = [
    ...get(DEEP), ...number(5), 0x74, ...set(DEEP),
    0x03, 0x40, // por cada cuadro
    ...[0, 1, 2].flatMap((r) => [...get(line(r)), ...get(ROW), add, ...set(line(r + 1))]),
    ...each((r, h, sum) => [...get(line(r)), ...pair(0, h * 16), ...set(sum)]),
    ...get(P), ...set(AT), ...get(Q), ...get(DEEP), add, ...set(END),
    0x03, 0x40, // por cada k
    ...get(Q), ...pair(0, 0), ...set(U), ...get(Q), ...pair(0, 16), ...set(V),
    ...each((r, h, sum) => [...(h ? [] : [...get(AT), ...pair(10, r * 8), ...set(S)]), ...get(sum), ...get(S), ...get(h ? V : U), ...TIMES, ...MINUS, ...set(sum)]),
    ...get(AT), ...number(32), add, ...set(AT),
    ...get(Q), ...number(32), add, ...tee(Q), ...get(END), 0x49, 0x0d, 0, 0x0b,
    ...each((r, h, sum) => [...get(line(r)), ...get(sum), ...pair(11, h * 16)]),
    ...get(DST), ...number(32), add, ...set(DST),
    ...get(MANY), ...number(1), 0x6b, ...tee(MANY), 0x0d, 0, 0x0b, 0x0b,
  ];
  const size = (n) => (n < 128 ? [n] : [(n & 127) | 128, n >> 7]);
  const part = (id, bytes) => [id, ...size(bytes.length), ...bytes];
  const body = [2, 5, 0x7f, 11, 0x7b, ...code]; // cinco enteros más y once pares
  const module = Uint8Array.from([
    0, 0x61, 0x73, 0x6d, 1, 0, 0, 0,
    ...part(1, [1, 0x60, 6, 0x7f, 0x7f, 0x7f, 0x7f, 0x7f, 0x7f, 0]),
    ...part(3, [1, 0]),
    ...part(5, [1, 0, 0]),
    ...part(7, [2, 3, 0x6d, 0x65, 0x6d, 2, 0, 4, 0x74, 0x61, 0x6b, 0x65, 0, 0]),
    ...part(10, [1, ...size(body.length), ...body]),
  ]);
  try {
    return new WebAssembly.Instance(new WebAssembly.Module(module)).exports;
  } catch {
    return null;
  }
})();

/** Lo mismo que `solve`, con todo en la memoria de `take`, de a cuatro filas y cuatro columnas. */
function solveLarge(A, b, n) {
  const m = Math.ceil(n / 4) * 4;
  const row = m * 8;
  // A, y los dos paquetes que se multiplican.
  const [below, turn] = [m * row, m * row + m * BLOCK * 8];
  const bytes = turn + BLOCK * BLOCK * 8;
  const { mem } = take;
  if (mem.buffer.byteLength < bytes) mem.grow(Math.ceil((bytes - mem.buffer.byteLength) / 65536));
  const M = new Float64Array(mem.buffer, 0, m * m);
  for (let i = 0; i < n; i += 1) M.set(A.subarray(i * n, i * n + i + 1), i * m);
  for (let i = n; i < m; i += 1) M.fill(0, i * m, i * m + i)[i * m + i] = 1;
  const L = new Float64Array(mem.buffer, below, m * BLOCK);
  const I = new Float64Array(mem.buffer, turn, BLOCK * BLOCK);
  const inverse = new Float64Array(BLOCK * BLOCK);
  /** Las filas de abajo, de a cuatro, con el signo cambiado o no. */
  const packed = (from, to, wide, sign) => {
    for (let i = to; i < m; i += 1) {
      let at = ((i - to) >> 2) * wide * 4 + (i & 3);
      for (let k = i * m + from; k < i * m + to; k += 1, at += 4) L[at] = sign * M[k];
    }
  };
  for (let from = 0; from < m; from += BLOCK) {
    const to = Math.min(m, from + BLOCK);
    const wide = to - from;
    if (!corner(M, m, from, to)) return false;
    if (to === m) break;
    // Lo contrario del cuadro de la diagonal: con él, las filas de abajo salen multiplicando.
    I.fill(0);
    for (let j = 0; j < wide; j += 1) {
      for (let i = j; i < wide; i += 1) {
        let sum = i === j ? 1 : 0;
        for (let k = j; k < i; k += 1) sum -= M[(from + i) * m + from + k] * inverse[k * BLOCK + j];
        inverse[i * BLOCK + j] = sum / M[(from + i) * m + from + i];
        I[(i >> 2) * wide * 4 + j * 4 + (i & 3)] = inverse[i * BLOCK + j];
      }
    }
    packed(from, to, wide, -1);
    for (let i = to; i < m; i += 1) M.fill(0, i * m + from, i * m + to);
    const strip = (i) => below + (i - to) * wide * 8;
    for (let i = to; i < m; i += 4) take.take((i * m + from) * 8, row, strip(i), turn, wide / 4, wide);
    // Y lo que este bloque les quita a las columnas que faltan.
    packed(from, to, wide, 1);
    for (let i = to; i < m; i += 4) take.take((i * m + to) * 8, row, strip(i), below, (i - to) / 4 + 1, wide);
  }
  finish(M, b, n, m);
  return true;
}
