// «Levantar un techo»: de los edificios escogidos en el mapa a una misión completa, con un mapa bajo
// mirando al suelo y dos vueltas mirando al techo para el modelo 3D. Solo cuentas, sin pantalla ni
// red. Los mismos números que RoofJob.kt de la app.
import { DEFAULT_DRONE, Geo, droneOf, minPhotoInterval, newMapComponent, newOrbitComponent, projection } from "./planner.js?v=20261226a";

const rad = (d) => (d * Math.PI) / 180;
const deg = (r) => (r * 180) / Math.PI;
const round = (x, places) => Math.round(x * 10 ** places) / 10 ** places;

/** Envolvente convexa de puntos {x, y}, en sentido contrario al reloj (Andrew). */
function hull(points) {
  const sorted = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  const cross = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const half = (list) => {
    const out = [];
    for (const p of list) {
      while (out.length >= 2 && cross(out.at(-2), out.at(-1), p) <= 0) out.pop();
      out.push(p);
    }
    return out.slice(0, -1);
  };
  return [...half(sorted), ...half(sorted.reverse())];
}

export const RoofJob = {
  /** De la cámara al techo (m), si no se dice otra cosa, y lo que se deja escoger. */
  ABOVE: 12,
  MIN_ABOVE: 6,
  MAX_ABOVE: 60,
  MIN_ROOF: 2,
  MAX_ROOF: 60,
  /** Más ancho que esto no es una casa: el mapa normal lo hace mejor. */
  MAX_SIDE: 200,
  FRONT_OVERLAP: 80,
  SIDE_OVERLAP: 75,
  /** Las vueltas, en grados sobre el horizonte del techo: la primera se parece a las fotos de arriba y la segunda ve las paredes. */
  RINGS: [55, 30],
  PHOTOS_PER_RING: 24,
  /** Ninguna vuelta va más baja que esto sobre el despegue, ni sobre el techo: postes, cables y palmas. */
  RING_ALTITUDE: 15,
  RING_CLEARANCE: 8,
  MIN_SPEED: 1,
  MAX_SPEED: 4,
  /** Un techo sellado de blanco se quema con la exposición automática y sin textura no sale en el modelo. */
  WHITE_EV: -0.7,

  /** Altura de un techo plano (m) por sus pisos, con el pretil: 1 → 3.5, 2 → 6.5, 3 → 9.5. */
  heightOf: (floors) => 0.5 + 3 * floors,

  defaults: () => ({ roofHeight: RoofJob.heightOf(1), above: RoofJob.ABOVE, rings: true, white: true }),

  /** Lo que sobra alrededor del techo (m), para que sus bordes salgan en tantas fotos como el centro. */
  margin: (above) => Math.max(3, round(0.3 * above, 1)),

  /**
   * El rectángulo más pequeño que cubre los techos: { center, corners, length, width, direction }.
   * `direction` es el rumbo del lado largo (0 a 180) y `corners` van a `margin` metros por fuera. Null si
   * no hay de qué sacarlo.
   */
  frame(roofs, margin = 0) {
    const all = roofs.filter((r) => r.length >= 3).flat();
    if (all.length < 3) return null;
    const pr = projection(Geo.centroid(all));
    const points = hull(all.map(pr.toLocal));
    if (points.length < 3) return null;
    let best = null;
    points.forEach((a, i) => {
      const b = points[(i + 1) % points.length];
      const size = Math.hypot(b.x - a.x, b.y - a.y);
      if (size < 1e-6) return;
      const u = { x: (b.x - a.x) / size, y: (b.y - a.y) / size };
      const along = points.map((p) => p.x * u.x + p.y * u.y);
      const across = points.map((p) => p.y * u.x - p.x * u.y);
      const box = [Math.min(...along), Math.max(...along), Math.min(...across), Math.max(...across)];
      const area = (box[1] - box[0]) * (box[3] - box[2]);
      // Con un empate (un rectángulo tiene cuatro lados) queda el primero, no el que gane por un decimal.
      if (!best || area < best.area - 1e-6) best = { area, u, box };
    });
    if (!best || best.area < 1e-6) return null;
    const { u, box } = best;
    const geo = (s, t) => pr.toGeo({ x: s * u.x - t * u.y, y: s * u.y + t * u.x }).map((v) => round(v, 7));
    const sides = [box[1] - box[0], box[3] - box[2]];
    const bearing = deg(Math.atan2(u.x, u.y)) + (sides[1] > sides[0] ? 90 : 0);
    const m = margin;
    return {
      center: geo((box[0] + box[1]) / 2, (box[2] + box[3]) / 2),
      corners: [geo(box[0] - m, box[2] - m), geo(box[1] + m, box[2] - m), geo(box[1] + m, box[3] + m), geo(box[0] - m, box[3] + m)],
      length: Math.max(...sides),
      width: Math.min(...sides),
      direction: round(((bearing % 180) + 180) % 180, 1) % 180,
    };
  },

  /** Por qué no se puede hacer la misión con esto, o null. */
  problem(roofs, { roofHeight, above }) {
    const frame = RoofJob.frame(roofs);
    if (!frame) return "Escoge un edificio o marca sus esquinas";
    if (frame.length > RoofJob.MAX_SIDE) return `Son ${Math.round(frame.length)} m de largo: para algo tan grande usa un mapa`;
    if (!(roofHeight >= RoofJob.MIN_ROOF && roofHeight <= RoofJob.MAX_ROOF)) return `La altura del techo va de ${RoofJob.MIN_ROOF} a ${RoofJob.MAX_ROOF} m`;
    if (!(above >= RoofJob.MIN_ABOVE && above <= RoofJob.MAX_ABOVE)) return `La distancia al techo va de ${RoofJob.MIN_ABOVE} a ${RoofJob.MAX_ABOVE} m`;
    return null;
  },

  /**
   * Los componentes: el mapa, con las líneas a lo largo del edificio y el traslape contado en el
   * techo (contado en el suelo saldría menos del que dice, porque el techo queda más cerca), y con
   * `rings` las vueltas, de la más parada a la más baja, apuntando al centro del techo.
   */
  components(roofs, options, drone = DEFAULT_DRONE) {
    const { roofHeight, above, rings, white } = { ...RoofJob.defaults(), ...options };
    if (RoofJob.problem(roofs, { roofHeight, above })) return [];
    const { key } = droneOf(drone);
    const light = white ? { exposureMode: "auto", ev: RoofJob.WHITE_EV } : {};
    const photoSize = "12mp";
    const interval = minPhotoInterval(photoSize, key);
    const frame = RoofJob.frame(roofs, RoofJob.margin(above));
    const list = [
      {
        ...newMapComponent(frame.corners),
        name: "Techo desde arriba",
        altitude: round(roofHeight + above, 1),
        targetDistance: round(above, 1),
        frontOverlap: RoofJob.FRONT_OVERLAP,
        sideOverlap: RoofJob.SIDE_OVERLAP,
        direction: frame.direction,
        // Sin girar entre una línea y otra: el rumbo es el de la primera.
        heading: "custom",
        headingReference: "path",
        headingAngle: 0,
        minPhotoInterval: interval,
        photoSize,
        ...light,
        drone: key,
      },
    ];
    if (!rings) return list;
    // Que quepa el edificio entero: la media diagonal con aire, y no más cerca que las fotos de arriba.
    const reach = Math.max(1.2 * above, 0.8 * Math.hypot(frame.length, frame.width));
    const lowest = Math.max(RoofJob.RING_ALTITUDE, roofHeight + RoofJob.RING_CLEARANCE);
    for (const elevation of RoofJob.RINGS) {
      const distance = Math.max(reach, (lowest - roofHeight) / Math.sin(rad(elevation)));
      const radius = round(distance * Math.cos(rad(elevation)), 1);
      const circle = 2 * Math.PI * radius;
      const pace = circle / (RoofJob.PHOTOS_PER_RING * interval);
      const speed = Math.floor(Math.min(RoofJob.MAX_SPEED, Math.max(RoofJob.MIN_SPEED, pace)) * 10 + 1e-9) / 10;
      list.push({
        ...newOrbitComponent(frame.center),
        name: `Vuelta a ${elevation}°`,
        radius,
        altitude: round(roofHeight + distance * Math.sin(rad(elevation)), 1),
        speed,
        heading: "center",
        poiAltitude: round(roofHeight, 1),
        captureMode: "photo",
        photoInterval: Math.ceil(Math.max(interval, circle / (speed * RoofJob.PHOTOS_PER_RING)) * 10 - 1e-9) / 10,
        photoSize,
        ...light,
        drone: key,
      });
    }
    return list;
  },
};
