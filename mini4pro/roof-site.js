// Lo que el LiDAR del USGS sabe de una casa y de lo que tiene alrededor, para «Levantar un techo»: a
// qué altura está el techo, el suelo, dónde se puede despegar, qué le puede dar sombra y hasta dónde
// llegan los árboles y las casas que el dron tiene que pasar por encima. Solo cuentas, sin pantalla ni
// red. Las mismas que RoofSite.kt de la app.
import { contains } from "./buildings.js?v=20261229e";
import { fromPlane, toPlane } from "./lidar-source.js?v=20261228d";

const RAD = Math.PI / 180;
/** Lo que mide menos que esto sobre el suelo no es un techo (carros, verjas), en metros. */
const LOWEST = 2;
/** Cuánto se aparta de un plano un pedazo de techo de 3 × 3 m, y su inclinación máxima. */
const FLAT = 0.12;
const STEEP = 1;
/** Un techo se mide por su parte alta: así en uno de dos niveles o a dos aguas manda lo que queda más cerca del dron. */
const HIGH_PART = 0.85;
/** La sombra se busca desde su parte baja, que es la que más cosas tapan. */
const LOW_PART = 0.15;
/** Una celda sola así de alta sobre lo que tiene al lado y sobre el suelo es un pájaro o ruido, no un poste. */
const SPIKE = 20;
const SPIKE_GROUND = 35;
/** Lo que da sombra: más alto que el techo por esto (m), y no una celda suelta (postes y cables). */
const SHADE_OVER = 0.5;
const SHADE_CELLS = 3;
/** El sol que cuenta: de 8 a 4, hora solar (grados desde el mediodía). */
const SUN_HOURS = 60;
const TILT = 23.44;

const at = (sorted, share) => sorted[Math.min(sorted.length - 1, Math.floor(share * sorted.length))];

/** Lo más bajo que pasa el sol en el año por cada rumbo (de 5 en 5 grados), entre las 8 y las 4. Infinito si nunca pasa. */
export function lowestSun(latitude) {
  const lowest = new Array(72).fill(Infinity);
  const [s, c] = [Math.sin(latitude * RAD), Math.cos(latitude * RAD)];
  for (let step = -12; step <= 12; step++) {
    const [ds, dc] = [Math.sin((TILT * step * RAD) / 12), Math.cos((TILT * step * RAD) / 12)];
    for (let hour = -SUN_HOURS; hour <= SUN_HOURS; hour++) {
      const [hs, hc] = [Math.sin(hour * RAD), Math.cos(hour * RAD)];
      const height = Math.asin(s * ds + c * dc * hc) / RAD;
      const bearing = (Math.atan2(-dc * hs, ds * c - dc * hc * s) / RAD + 360) % 360;
      const k = Math.floor(bearing / 5) % 72;
      lowest[k] = Math.min(lowest[k], height);
    }
  }
  return lowest;
}

/** Lo que se aparta de un plano la ventana de 3 × 3 alrededor de una celda, y su inclinación. */
function plane({ top, width }, i, j) {
  const z0 = top[j * width + i];
  let [s, sx, sy, ss] = [0, 0, 0, 0];
  for (let b = -1; b <= 1; b++) {
    for (let a = -1; a <= 1; a++) {
      const z = top[(j + b) * width + i + a] - z0;
      s += z;
      sx += a * z;
      sy += b * z;
      ss += z * z;
    }
  }
  const [gx, gy] = [sx / 6, sy / 6];
  return { error: Math.sqrt(Math.max(0, (ss - (s * s) / 9 - (gx * gx + gy * gy) * 6) / 9)), slope: Math.hypot(gx, gy) };
}

/** Si una celda (que no sea del borde) está alta y plana, como un techo. */
export function flatRoof(grid, i, j) {
  const k = j * grid.width + i;
  if (grid.top[k] - grid.floor[k] <= LOWEST) return false;
  const { error, slope } = plane(grid, i, j);
  return error < FLAT && slope < STEEP;
}

/**
 * Lo que hay en `grid` (las alturas de loadHeights, en celdas de 1 m) alrededor de `roofs`, los
 * contornos de los techos. Null si ahí no se ve ningún techo. Las alturas son sobre el mar.
 */
export function roofSite(grid, roofs) {
  const { top, floor, width, height, e0, n0 } = grid;
  const outlines = roofs.filter((r) => r.length >= 3);
  if (!outlines.length) return null;
  // Metros hacia el este y hacia el sur desde la esquina noroeste.
  const local = ([lat, lon]) => {
    const [e, n] = toPlane(lat, lon);
    return [e - e0, n0 - n];
  };
  const geo = (x, y) => fromPlane(e0 + x, n0 - y).map((v) => Math.round(v * 1e7) / 1e7);
  const shapes = outlines.map((r) => r.map(local));
  const inside = (x, y) => shapes.some((s) => contains(s, [x, y]));
  const cellOf = (point) => {
    const [x, y] = local(point);
    const [i, j] = [Math.floor(x), Math.floor(y)];
    return i >= 0 && j >= 0 && i < width && j < height ? j * width + i : -1;
  };

  const [flat, any, ground, spots] = [[], [], [], []];
  for (let j = 1; j < height - 1; j++) {
    for (let i = 1; i < width - 1; i++) {
      if (!inside(i + 0.5, j + 0.5)) continue;
      const k = j * width + i;
      ground.push(floor[k]);
      if (top[k] - floor[k] <= LOWEST) continue;
      any.push(top[k]);
      const { error, slope } = plane(grid, i, j);
      if (error >= FLAT || slope >= STEEP) continue;
      flat.push(top[k]);
      if (slope < 0.2) spots.push(k);
    }
  }
  const cells = flat.length >= 6 ? flat : any;
  if (cells.length < 4) return null;
  cells.sort((a, b) => a - b);
  const roof = at(cells, HIGH_PART);
  const low = at(cells, LOW_PART);
  const base = at(ground.sort((a, b) => a - b), 0.5);

  /** Las celdas a menos de `radius` metros de un punto. */
  function* within(center, radius) {
    const [x, y] = local(center);
    for (let j = Math.max(0, Math.floor(y - radius)); j <= Math.min(height - 1, Math.floor(y + radius)); j++) {
      for (let i = Math.max(0, Math.floor(x - radius)); i <= Math.min(width - 1, Math.floor(x + radius)); i++) {
        if (Math.hypot(i + 0.5 - x, j + 0.5 - y) <= radius) yield j * width + i;
      }
    }
  }
  /** La altura de una celda, sin los pájaros. */
  const solid = (k) => {
    if (top[k] - floor[k] < SPIKE_GROUND) return top[k];
    const [i, j] = [k % width, Math.floor(k / width)];
    let beside = floor[k];
    for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) if ((a || b) && i + a >= 0 && i + a < width && j + b >= 0 && j + b < height) beside = Math.max(beside, top[k + a + b * width]);
    return top[k] - beside > SPIKE ? beside : top[k];
  };

  /** Lo que le puede tapar el sol al techo: cada celda más alta que el sol más bajo que pasa por su rumbo. */
  function shading() {
    const sun = lowestSun(outlines[0][0][0]);
    const mark = new Uint8Array(width * height);
    for (let j = 0; j < height; j++) {
      for (let i = 0; i < width; i++) {
        const k = j * width + i;
        if (solid(k) - low < SHADE_OVER || top[k] - floor[k] < LOWEST) continue;
        const [x, y] = [i + 0.5, j + 0.5];
        if (inside(x, y)) continue;
        // Desde el borde del techo que le queda más cerca.
        let [best, bx, by] = [Infinity, 0, 0];
        for (const s of shapes) {
          for (let q = 0, p = s.length - 1; q < s.length; p = q++) {
            const [ax, ay, dx, dy] = [s[p][0], s[p][1], s[q][0] - s[p][0], s[q][1] - s[p][1]];
            const t = Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / Math.max(1e-9, dx * dx + dy * dy)));
            const [vx, vy] = [x - ax - t * dx, y - ay - t * dy];
            const d = Math.hypot(vx, vy);
            if (d < best) [best, bx, by] = [d, vx, vy];
          }
        }
        // Pegado al techo es el mismo edificio, o su borde.
        if (best < 1.5) continue;
        const bearing = (Math.atan2(bx, -by) / RAD + 360) % 360;
        if (Math.atan((solid(k) - low) / best) / RAD >= sun[Math.floor(bearing / 5) % 72]) mark[k] = 1;
      }
    }
    const things = [];
    for (let k = 0; k < mark.length; k++) {
      if (mark[k] !== 1) continue;
      const group = [k];
      mark[k] = 2;
      for (let q = 0; q < group.length; q++) {
        const [i, j] = [group[q] % width, Math.floor(group[q] / width)];
        for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const w = group[q] + a + b * width;
          if (i + a < 0 || i + a >= width || j + b < 0 || j + b >= height || mark[w] !== 1) continue;
          mark[w] = 2;
          group.push(w);
        }
      }
      if (group.length >= SHADE_CELLS) things.push(group);
    }
    return things;
  }

  /** Dónde despegar: lo más cerca de `center` en lo plano del techo, o en un claro del suelo a unos pasos de la casa. Null si no se ve. */
  function spot(fromRoof, center) {
    const [cx, cy] = local(center);
    let [best, found] = [Infinity, null];
    const offer = (i, j) => {
      const d = Math.hypot(i + 0.5 - cx, j + 0.5 - cy);
      if (d < best - 1e-9) [best, found] = [d, [i, j]];
    };
    if (fromRoof) {
      for (const k of spots) if (Math.abs(top[k] - roof) < 0.5) offer(k % width, Math.floor(k / width));
    } else {
      for (let j = 3; j < height - 3; j++) {
        for (let i = 3; i < width - 3; i++) {
          if (Math.hypot(i + 0.5 - cx, j + 0.5 - cy) >= best) continue;
          let [clear, low, high] = [true, Infinity, -Infinity];
          for (let b = -3; clear && b <= 3; b++) {
            for (let a = -3; a <= 3; a++) {
              const k = (j + b) * width + i + a;
              if (top[k] - floor[k] > 0.5 || inside(i + a + 0.5, j + b + 0.5)) {
                clear = false;
                break;
              }
              if (Math.abs(a) <= 1 && Math.abs(b) <= 1) [low, high] = [Math.min(low, floor[k]), Math.max(high, floor[k])];
            }
          }
          if (clear && high - low < 0.5) offer(i, j);
        }
      }
    }
    return found && geo(found[0] + 0.5, found[1] + 0.5);
  }

  let things = null;
  const shade = () => (things ??= shading());
  return {
    roof,
    ground: base,
    /** Del suelo al techo (m). */
    height: Math.round((roof - base) * 10) / 10,
    onRoof: (point) => outlines.some((r) => contains(r, point)),
    groundAt: (point) => floor[cellOf(point)] ?? base,
    /** La superficie en un punto (techo o suelo): la del medio de las nueve celdas de alrededor. */
    surfaceAt(point) {
      const list = [...within(point, 1.5)].map((k) => top[k]).sort((a, b) => a - b);
      return list.length ? at(list, 0.5) : roof;
    },
    spot,
    /** El suelo más bajo a menos de `radius` metros de `center`. */
    lowest(center, radius) {
      const list = [...within(center, radius)].map((k) => floor[k]).sort((a, b) => a - b);
      return list.length ? at(list, 0.02) : base;
    },
    /** Lo más alto a menos de `radius` metros de `center`: techos, árboles, postes y también la loma. */
    tallest(center, radius) {
      let most = -Infinity;
      for (const k of within(center, radius)) most = Math.max(most, solid(k));
      return Number.isFinite(most) ? most : roof;
    },
    /** Lo más alto adentro de un contorno. */
    tallestIn(outline) {
      const shape = outline.map(local);
      const [xs, ys] = [shape.map((p) => p[0]), shape.map((p) => p[1])];
      let most = -Infinity;
      for (let j = Math.max(0, Math.floor(Math.min(...ys))); j <= Math.min(height - 1, Math.floor(Math.max(...ys))); j++) {
        for (let i = Math.max(0, Math.floor(Math.min(...xs))); i <= Math.min(width - 1, Math.floor(Math.max(...xs))); i++) {
          if (contains(shape, [i + 0.5, j + 0.5])) most = Math.max(most, solid(j * width + i));
        }
      }
      return Number.isFinite(most) ? most : roof;
    },
    /** Lo que le da sombra al techo: cuántas cosas son y hasta qué distancia de `center` llegan (m), sin contar lo que pase de `most`. */
    shade(center, most) {
      const [x, y] = local(center);
      const far = shade().map((group) => group.map((k) => Math.hypot((k % width) + 0.5 - x, Math.floor(k / width) + 0.5 - y)));
      const near = far.flat().filter((d) => d <= most);
      return { count: far.filter((g) => Math.min(...g) <= most).length, reach: near.length ? Math.round(Math.max(...near) * 10) / 10 : 0 };
    },
  };
}
