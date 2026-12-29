// Un lugar de mentira para las pruebas: una cuesta con cajas (casas) y árboles, en la misma rejilla que
// da loadHeights. RoofSiteTest.kt de la app lo arma igual.
import { fromPlane, toPlane } from "../lidar-source.js";

/**
 * - `center`: [latitud, longitud] · `half`: metros a cada lado · `floor` y `slope`: el suelo en el centro y lo que sube por metro hacia [este, sur]
 * - `boxes`: [x, y, ancho, largo, giro, arriba] · `trees`: [x, y, radio, arriba], en metros hacia el este y el sur del centro
 * - `rough`: lo que sube y baja la copa de los árboles de una celda a otra, como las de verdad
 */
export function gridOf({ center, half, floor: level, slope, boxes = [], trees = [], rough = 0 }) {
  const [e, n] = toPlane(...center).map(Math.round);
  const size = 2 * half;
  const [top, floor] = [new Float32Array(size * size), new Float32Array(size * size)];
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const [x, y] = [i + 0.5 - half, j + 0.5 - half];
      const ground = level + slope[0] * x + slope[1] * y;
      let z = ground;
      for (const [bx, by, w, l, turn, up] of boxes) {
        const [c, s] = [Math.cos((turn * Math.PI) / 180), Math.sin((turn * Math.PI) / 180)];
        // `turn` es el rumbo del largo, como en un mapa: hacia el sur es y.
        if (Math.abs((x - bx) * c + (y - by) * s) < w / 2 && Math.abs((x - bx) * s - (y - by) * c) < l / 2) z = Math.max(z, up);
      }
      for (const [tx, ty, r, up] of trees) {
        const d = Math.hypot(x - tx, y - ty);
        if (d < r) z = Math.max(z, up - 0.1 * d * d - rough * ((i * 7 + j * 13) % 5));
      }
      floor[j * size + i] = ground;
      top[j * size + i] = z;
    }
  }
  const grid = { width: size, height: size, cell: 1, e0: e - half, n0: n + half, top, floor, missing: 0 };
  return { ...grid, toLatLon: (x, y) => fromPlane(grid.e0 + x, grid.n0 - y) };
}
