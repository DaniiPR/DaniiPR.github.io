// A qué altura queda el techo sobre el despegue, para contar desde él la altura de un mapa o una órbita
// (RoofAltitude en planner.js). Lo mide con el LiDAR del USGS. Las mismas cuentas que RoofLevel.kt de la app.
import { Geo, RoofAltitude, projection } from "./planner.js?v=20261229e";
import { contains } from "./buildings.js?v=20261229e";
import { flatRoof, roofSite } from "./roof-site.js?v=20261229e";
import { loadHeights, remembered, toPlane } from "./lidar-source.js?v=20261228d";

const round1 = (x) => Math.round(x * 10) / 10;
const at = (sorted, share) => sorted[Math.min(sorted.length - 1, Math.floor(share * sorted.length))];
/** Metros hacia el este y hacia el sur desde la esquina noroeste. */
const local = (grid, point) => {
  const [e, n] = toPlane(...point);
  return [e - grid.e0, grid.n0 - n];
};
const flat = (grid, k) => flatRoof(grid, k % grid.width, Math.floor(k / grid.width));
/** Un círculo de `radius` metros como contorno. */
const circle = (center, radius) => {
  const pr = projection(center);
  return Array.from({ length: 16 }, (_, k) => pr.toGeo({ x: radius * Math.sin((k * Math.PI) / 8), y: radius * Math.cos((k * Math.PI) / 8) }));
};

export const RoofLevel = {
  /** Hasta dónde se lee alrededor del centro (m): más lejos son demasiados datos. */
  WIDEST: 180,
  /** Lo que se lee alrededor del despegue (m). */
  AROUND_TAKEOFF: 6,
  /** Las celdas de 1 m planas que hacen falta para que sea un techo: debajo de la H (de unas 12) y juntas en un pedazo. */
  STANDING_CELLS: 6,
  ROOF_CELLS: 12,
  /** Con menos espacio que esto sobre lo más alto que hay debajo (m), se avisa. */
  CLEARANCE: 5,

  /**
   * Dónde se busca el techo: { center, half, outline }. En un mapa, dentro de su área; en una órbita,
   * alrededor de su centro. Null si todavía no está marcado.
   */
  place(c) {
    if (c.type === "map") {
      if (c.boundary.length < 3) return null;
      const [lats, lons] = [c.boundary.map((p) => p[0]), c.boundary.map((p) => p[1])];
      const center = [(Math.min(...lats) + Math.max(...lats)) / 2, (Math.min(...lons) + Math.max(...lons)) / 2];
      const reach = Math.max(...c.boundary.map((p) => Geo.distance(center, p)));
      return { center, half: Math.min(RoofLevel.WIDEST, Math.ceil(reach) + 5), outline: c.boundary };
    }
    if (!c.center) return null;
    const radius = Math.max(c.radius, c.finalRadius ?? 0);
    return { center: c.center, half: Math.min(RoofLevel.WIDEST, Math.ceil(radius) + 10), outline: circle(c.center, Math.min(12, Math.max(4, c.radius / 2))) };
  },

  /** Las celdas de `grid` (sin las del borde) que cumplen `inside(x, y)`, en metros hacia el este y el sur de la esquina. */
  cells(grid, inside) {
    const list = [];
    for (let j = 1; j < grid.height - 1; j++) for (let i = 1; i < grid.width - 1; i++) if (inside(i + 0.5, j + 0.5)) list.push(j * grid.width + i);
    return list;
  },

  /** Dónde queda parado el dron en `point`: { height, onRoof }, la altura sobre el mar y si es un techo. Bajo un árbol cuenta el suelo. */
  standing(grid, point) {
    const [x, y] = local(grid, point);
    const near = (radius) => RoofLevel.cells(grid, (a, b) => Math.hypot(a - x, b - y) <= radius);
    const onRoof = near(2).filter((k) => flat(grid, k)).length >= RoofLevel.STANDING_CELLS;
    const heights = near(1.5).map((k) => (onRoof ? grid.top : grid.floor)[k]).sort((a, b) => a - b);
    return { height: at(heights, 0.5), onRoof };
  },

  /**
   * El techo que se ve dentro de `outline` (m sobre el mar), por su parte alta, o null. Los pedazos planos
   * tienen que ir juntos: en la copa de un árbol también salen algunos, pero sueltos.
   */
  roofIn(grid, outline) {
    const shape = outline.map((p) => local(grid, p));
    const left = new Set(RoofLevel.cells(grid, (x, y) => contains(shape, [x, y])).filter((k) => flat(grid, k)));
    const heights = [];
    for (const first of left) {
      const group = [first];
      left.delete(first);
      for (let q = 0; q < group.length; q++) {
        for (const w of [group[q] - 1, group[q] + 1, group[q] - grid.width, group[q] + grid.width]) if (left.delete(w)) group.push(w);
      }
      if (group.length >= RoofLevel.ROOF_CELLS) heights.push(...group.map((k) => grid.top[k]));
    }
    return heights.length ? at(heights.sort((a, b) => a - b), 0.85) : null;
  },

  /**
   * Lo que dice el LiDAR de un mapa o una órbita: { roof, top, onRoof }, el techo y lo más alto que hay
   * debajo (árboles y postes también) sobre el despegue, que es el de `standing`. `roof` es null si ahí
   * no se ve un techo.
   */
  measure(grid, c, { height, onRoof }) {
    const { center, outline } = RoofLevel.place(c);
    const found = RoofLevel.roofIn(grid, outline);
    const site = found === null ? null : roofSite(grid, [outline]);
    if (!site) return { roof: null, top: null, onRoof };
    const roof = round1(found - height);
    const tallest = c.type === "map" ? site.tallestIn(c.boundary) : site.tallest(center, Math.max(c.radius, c.finalRadius ?? 0) + 5);
    return { roof: Math.abs(roof) < RoofAltitude.SAME ? 0 : roof, top: round1(tallest - height), onRoof };
  },

  /** Los metros que quedan libres sobre lo más alto que hay debajo, si son pocos; si no, null. */
  tight(c, top) {
    if (top === null) return null;
    const free = Math.min(c.altitude, c.finalAltitude ?? c.altitude) - top;
    return free < RoofLevel.CLEARANCE ? round1(free) : null;
  },

  /** A cuántos metros del techo pasaría de verdad, si el que se midió (`roof`) está al menos 1 m más alto que el puesto; si no, null. */
  short(c, roof) {
    if (roof === null || RoofAltitude.of(c) === null || roof - c.roofAltitude < 1) return null;
    return round1(Math.min(c.altitude, c.finalAltitude ?? c.altitude) - roof);
  },
};

/** Mide con el LiDAR y recuerda lo que ya bajó. */
export function createRoofLevel(read = remembered()) {
  const at = async (point) => {
    const grid = await loadHeights(...point, RoofLevel.AROUND_TAKEOFF, read);
    return grid && RoofLevel.standing(grid, point);
  };
  return {
    /** { roof, top, onRoof } de un mapa o una órbita despegando de `takeoff`; null si ahí no hay LiDAR. Error si falla la red. */
    async measure(c, takeoff) {
      const { center, half } = RoofLevel.place(c);
      const [grid, standing] = await Promise.all([loadHeights(...center, half, read), at(takeoff)]);
      return grid && standing ? RoofLevel.measure(grid, c, standing) : null;
    },
    /** Cuánto más alto queda `to` que `from` para el dron (m), o null sin LiDAR. Error si falla la red. */
    async step(from, to) {
      const [a, b] = await Promise.all([at(from), at(to)]);
      return a && b ? round1(b.height - a.height) : null;
    },
  };
}
