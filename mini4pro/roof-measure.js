// Medir sobre el modelo: distancias, áreas y volúmenes entre los puntos que se tocan, [x, y, z] en metros. Sin DOM.

/** Las tres medidas de una línea de varios puntos: { flat (en planta), sloped (por la pendiente), rise (del primero al último) }. */
export function lineOf(points) {
  let [flat, sloped] = [0, 0];
  for (let i = 1; i < points.length; i += 1) {
    const [a, b] = [points[i - 1], points[i]];
    const run = Math.hypot(b[0] - a[0], b[1] - a[1]);
    flat += run;
    sloped += Math.hypot(run, b[2] - a[2]);
  }
  return { flat, sloped, rise: points.length > 1 ? points[points.length - 1][2] - points[0][2] : 0 };
}

/** El plano que mejor pasa por unos puntos: { a, b, c }, con z = a·x + b·y + c. Si están en línea, a nivel. */
export function planeOf(points) {
  const n = points.length;
  const mean = [0, 1, 2].map((k) => points.reduce((s, p) => s + p[k], 0) / n);
  let [xx, xy, yy, xz, yz] = [0, 0, 0, 0, 0];
  for (const p of points) {
    const [x, y, z] = [p[0] - mean[0], p[1] - mean[1], p[2] - mean[2]];
    xx += x * x;
    xy += x * y;
    yy += y * y;
    xz += x * z;
    yz += y * z;
  }
  const det = xx * yy - xy * xy;
  const [a, b] = det > 1e-6 * (xx + yy) ** 2 ? [(xz * yy - yz * xy) / det, (yz * xx - xz * xy) / det] : [0, 0];
  return { a, b, c: mean[2] - a * mean[0] - b * mean[1] };
}

/** Si dos lados de la vuelta se cruzan, su área no dice nada. */
export function crossed(points) {
  const side = (a, b, c) => Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
  const n = points.length;
  for (let i = 0; i < n; i += 1) {
    for (let j = i + 2; j < n; j += 1) {
      if (i === 0 && j === n - 1) continue;
      const [a, b, c, d] = [points[i], points[i + 1], points[j], points[(j + 1) % n]];
      if (side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0) return true;
    }
  }
  return false;
}

/** El área de una vuelta cerrada: { flat (en planta), sloped (sobre el plano que pasa por sus puntos), around, plane }. */
export function areaOf3d(points) {
  const flat = Math.abs(points.reduce((s, [x, y], i) => s + x * points[(i + 1) % points.length][1] - points[(i + 1) % points.length][0] * y, 0)) / 2;
  const plane = planeOf(points);
  return { flat, sloped: flat * Math.hypot(plane.a, plane.b, 1), around: lineOf([...points, points[0]]).sloped, plane };
}

/**
 * Lo que sobresale y lo que se hunde del plano que pasa por los puntos: { over, under } en m³, `seen` (la parte del área que tiene
 * modelo) y `high` y `low`, lo más que se aparta. `grid`: heightGrid alrededor de los puntos.
 */
export function volumeOf(grid, points) {
  const { w, h, cell, x0, y0, z } = grid;
  const { a, b, c } = planeOf(points);
  let [over, under, seen, all, high, low] = [0, 0, 0, 0, 0, 0];
  for (let v = 0; v < h; v += 1) {
    const y = y0 + (v + 0.5) * cell;
    const cuts = [];
    points.forEach(([ax, ay], i) => {
      const [bx, by] = points[(i + 1) % points.length];
      if (ay > y !== by > y) cuts.push(ax + ((y - ay) * (bx - ax)) / (by - ay));
    });
    cuts.sort((p, q) => p - q);
    for (let k = 0; k + 1 < cuts.length; k += 2) {
      for (let u = Math.max(0, Math.ceil((cuts[k] - x0) / cell - 0.5)); u < w && x0 + (u + 0.5) * cell < cuts[k + 1]; u += 1) {
        all += 1;
        const up = z[v * w + u];
        if (!Number.isFinite(up)) continue;
        seen += 1;
        const d = up - (a * (x0 + (u + 0.5) * cell) + b * y + c);
        if (d > 0) over += d;
        else under -= d;
        high = Math.max(high, d);
        low = Math.min(low, d);
      }
    }
  }
  return { over: over * cell * cell, under: under * cell * cell, seen: all ? seen / all : 0, high, low };
}
