// Las cuentas del modelo 3D denso que no necesitan la tarjeta gráfica: con qué vecinas se compara cada foto y entre qué
// distancias se busca.

/**
 * Las mejores vecinas de cada foto: las que ven los mismos puntos desde un ángulo que deja medir bien (ni casi desde el mismo sitio,
 * ni de lado), y tres de más cerca, que son las que alcanzan a ver la copa de un árbol o un techo alto desde el mismo lado.
 * `cloud`: {points, start, photo} de la alineación. Da una lista de índices por foto.
 */
export function partnersOf(poses, { points, start, photo }, most = 8) {
  const n = poses.length;
  const score = new Float32Array(n * n);
  const close = new Float32Array(n * n);
  const rays = [];
  for (let p = 0; p + 1 < start.length; p += 1) {
    rays.length = 0;
    for (let o = start[p]; o < start[p + 1]; o += 1) {
      const { C } = poses[photo[o]];
      const d = [points[p * 3] - C[0], points[p * 3 + 1] - C[1], points[p * 3 + 2] - C[2]];
      const long = Math.hypot(...d);
      rays.push([photo[o], d[0] / long, d[1] / long, d[2] / long, long]);
    }
    for (let i = 0; i < rays.length; i += 1) {
      for (let j = 0; j < i; j += 1) {
        const [a, b] = [rays[i], rays[j]];
        const angle = (Math.acos(Math.min(1, a[1] * b[1] + a[2] * b[2] + a[3] * b[3])) * 180) / Math.PI;
        const size = Math.min(a[4] / b[4], b[4] / a[4]);
        const good = Math.exp(-(((angle - 14) / (angle < 14 ? 6 : 12)) ** 2)) * size;
        const small = Math.exp(-(((angle - 7) / 3) ** 2)) * size;
        for (const at of [a[0] * n + b[0], b[0] * n + a[0]]) {
          score[at] += good;
          close[at] += small;
        }
      }
    }
  }
  return poses.map((_, i) => {
    const pick = (value, count, not) => poses.map((_, j) => j).filter((j) => value[i * n + j] > 3 && !not.includes(j)).sort((a, b) => value[i * n + b] - value[i * n + a]).slice(0, count);
    const wide = pick(score, most, []);
    const near = pick(close, 3, wide.slice(0, most - 3));
    return [...new Set([...wide.slice(0, most - 3), ...near, ...wide])].slice(0, most);
  });
}

/** Entre qué distancias está lo que ve cada foto (m): [cerca, lejos, en medio], con un margen. */
export function rangesOf(poses, { points, start, photo }) {
  const seen = poses.map(() => []);
  for (let p = 0; p + 1 < start.length; p += 1) {
    for (let o = start[p]; o < start[p + 1]; o += 1) {
      const { R, C } = poses[photo[o]];
      seen[photo[o]].push(R[6] * (points[p * 3] - C[0]) + R[7] * (points[p * 3 + 1] - C[1]) + R[8] * (points[p * 3 + 2] - C[2]));
    }
  }
  return seen.map((list) => {
    if (list.length < 20) return null;
    list.sort((a, b) => a - b);
    return [Math.max(0.8, list[Math.floor(list.length * 0.003)] * 0.6), list[Math.floor(list.length * 0.99)] * 1.3, list[list.length >> 1]];
  });
}

/**
 * A qué tamaño se trabaja: la foto entera casi no mejora la malla, y muchas fotos no caben en la tarjeta. `distances`: lo lejos que
 * está lo que ve cada foto; `widest`: lo más ancho que aguanta la tarjeta. Una celda mide dos píxeles vistos a esa distancia,
 * entre 2 y 8 cm.
 */
export function sizeFor(count, lensWidth, lensFocal, distances, widest = 2016) {
  const width = Math.min(widest, count <= 130 ? 2016 : count <= 320 ? 1344 : 1008);
  const focal = (lensFocal * width) / lensWidth;
  const middle = Float64Array.from(distances).sort()[Math.floor(distances.length / 2)];
  return { width, height: (width * 3) / 4, focal, voxel: Math.min(0.08, Math.max(0.02, Math.round((2000 * middle) / focal) / 1000)) };
}
