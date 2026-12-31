// «Levantar un techo»: de los edificios escogidos en el mapa a una misión completa, con un mapa bajo
// mirando al suelo y dos órbitas para el modelo 3D: una a la casa y otra a la propiedad entera. Solo
// cuentas, sin pantalla ni red. Los mismos números que RoofJob.kt de la app.
import { contains } from "./buildings.js?v=20261229e";
import { DEFAULT_DRONE, Geo, cameraFor, droneOf, minPhotoInterval, newMapComponent, newOrbitComponent, projection } from "./planner.js?v=20261229e";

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

/** Por dónde se mira si la propiedad cabe en la foto: cada 10 grados alrededor. */
const AROUND = Array.from({ length: 36 }, (_, k) => [Math.cos(rad(10 * k)), Math.sin(rad(10 * k))]);

export const RoofJob = {
  /** De la cámara al techo (m) en el mapa, si no se dice otra cosa; con más detalle; y lo que se deja escoger. */
  ABOVE: 15,
  ABOVE_CLOSE: 10,
  MIN_ABOVE: 6,
  MAX_ABOVE: 60,
  MIN_ROOF: 2,
  MAX_ROOF: 60,
  /** Más ancho que esto no es una casa: el mapa normal lo hace mejor. */
  MAX_SIDE: 200,
  FRONT_OVERLAP: 80,
  SIDE_OVERLAP: 75,
  /** Las órbitas, sobre el techo (m). */
  RING_ABOVE: 20,
  /** Lo más parada que va la cámara en la órbita de la casa, en grados: así se ven las paredes. */
  NEAR_ANGLE: 50,
  /** La órbita de la propiedad no se cierra más que esto (m), y pasa por fuera de lo que cubre. */
  FAR_RADIUS: 30,
  FAR_PAST: 6,
  MAX_RADIUS: 150,
  /** Lo que se cubre alrededor de la casa (m) si no se dice otra cosa, y hasta dónde se estira sola por lo que da sombra. */
  YARD: 10,
  SHADE_REACH: 35,
  MIN_COVER: 5,
  MAX_COVER: 60,
  /** Cuánto de la foto se usa para que quepa todo: lo que sobra es para el viento y el GPS. */
  FRAME: 0.93,
  /** Lo que se deja (m) sobre lo más alto que se conoce debajo de la ruta: cables, ramas nuevas y el error del GPS. */
  CLEARANCE: 5,
  /** Desde un techo así de más bajo que el principal (m) se cuenta la diferencia. */
  LOW_LEVEL: 0.7,
  /** Sin medida del sitio, lo que puede haber de alto sobre el techo (m) y que tiene que caber en la foto. */
  UNKNOWN_TREES: 3,
  PHOTOS_PER_RING: 24,
  MIN_SPEED: 1,
  MAX_SPEED: 4,
  /** Un techo sellado de blanco se quema con la exposición automática y sin textura no sale en el modelo. */
  WHITE_EV: -0.7,

  /** Altura de un techo plano (m) por sus pisos, con el pretil: 1 → 3.5, 2 → 6.5, 3 → 9.5. */
  heightOf: (floors) => 0.5 + 3 * floors,

  /**
   * - `roofHeight`: del suelo de la casa al techo (m)
   * - `above` y `ringAbove`: del techo a la cámara, en el mapa y en las órbitas (m)
   * - `from`: de dónde se despega, "roof" o "ground"; `takeoff`: el punto, o null para que salga solo
   * - `cover`: { center, radius } de lo que cubre la órbita de la propiedad, o null para que salga solo
   * - `centered`: el centro del mapa es el de todo, y de `cover` solo cuenta el radio
   */
  defaults: () => ({ roofHeight: RoofJob.heightOf(1), above: RoofJob.ABOVE, ringAbove: RoofJob.RING_ABOVE, rings: true, white: true, from: "roof", takeoff: null, cover: null, centered: true }),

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
  problem(roofs, options) {
    const { roofHeight, above, ringAbove, cover } = { ...RoofJob.defaults(), ...options };
    const frame = RoofJob.frame(roofs);
    if (!frame) return "Escoge un edificio o marca sus esquinas";
    if (frame.length > RoofJob.MAX_SIDE) return `Son ${Math.round(frame.length)} m de largo: para algo tan grande usa un mapa`;
    if (!(roofHeight >= RoofJob.MIN_ROOF && roofHeight <= RoofJob.MAX_ROOF)) return `La altura del techo va de ${RoofJob.MIN_ROOF} a ${RoofJob.MAX_ROOF} m`;
    if (!(above >= RoofJob.MIN_ABOVE && above <= RoofJob.MAX_ABOVE)) return `La altura del mapa va de ${RoofJob.MIN_ABOVE} a ${RoofJob.MAX_ABOVE} m sobre el techo`;
    if (!(ringAbove >= RoofJob.MIN_ABOVE && ringAbove <= RoofJob.MAX_ABOVE)) return `La altura de las órbitas va de ${RoofJob.MIN_ABOVE} a ${RoofJob.MAX_ABOVE} m sobre el techo`;
    if (cover && !(cover.radius >= RoofJob.MIN_COVER)) return `Lo que se cubre va de ${RoofJob.MIN_COVER} m en adelante`;
    return null;
  },

  /**
   * El círculo `cover` después de arrastrar hasta `to` el borde de su lado `[x, y]` (este, oeste, norte o
   * sur). Con el centro fijo solo cambia el tamaño; suelto, el lado contrario se queda quieto y se corre.
   */
  stretch({ center, radius }, [x, y], to, centered) {
    const pr = projection(center);
    const v = pr.toLocal(to);
    const wanted = centered ? Math.hypot(v.x, v.y) : (radius + v.x * x + v.y * y) / 2;
    const size = Math.min(RoofJob.MAX_COVER, Math.max(RoofJob.MIN_COVER, wanted));
    const moved = centered ? 0 : size - radius;
    return { center: moved ? pr.toGeo({ x: x * moved, y: y * moved }).map((d) => round(d, 7)) : center, radius: round(size, 1) };
  },

  /**
   * Lo que le sobra a la foto cuando un círculo de `radius` m se mira desde `distance` m de su centro y
   * `height` m sobre el techo, con la cámara `pitch` grados hacia abajo: 0 = lo justo, negativo = se
   * corta. El círculo va del suelo, `drop` m bajo el techo, hasta `rise` m sobre él.
   */
  spare(camera, { distance, height, radius, drop, rise }, pitch) {
    const [s, c] = [Math.sin(rad(pitch)), Math.cos(rad(pitch))];
    const wide = (RoofJob.FRAME * camera.sensorWidthMm) / camera.focalLengthMm / 2;
    const tall = (RoofJob.FRAME * camera.sensorHeightMm) / camera.focalLengthMm / 2;
    let least = Infinity;
    for (const down of [height + drop, height - rise]) {
      for (const [x, y] of AROUND) {
        const ahead = distance + radius * x;
        const depth = ahead * c + down * s;
        if (depth <= 0) return -Infinity;
        least = Math.min(least, wide - Math.abs(radius * y) / depth, tall - Math.abs(ahead * s - down * c) / depth);
      }
    }
    return least;
  },

  /** La órbita más cerrada, desde `from` m, en la que ese círculo cabe entero en cada foto: { distance, pitch }. */
  fit(camera, view, from) {
    let best = null;
    for (let distance = from; ; distance += 1) {
      best = null;
      for (let pitch = 10; pitch <= 80; pitch++) {
        const spare = RoofJob.spare(camera, { ...view, distance }, pitch);
        if (!best || spare > best.spare + 1e-9) best = { distance, pitch, spare };
      }
      if (best.spare >= 0 || distance >= RoofJob.MAX_RADIUS) return best;
    }
  },

  /**
   * La misión completa. `site` es lo que el LiDAR sabe del lugar (roof-site.js), o null. Devuelve null si
   * no se puede hacer, o { components, takeoff, base, cover, above, ringAbove, whole, shade }:
   * - `base`: del despegue al techo (m), lo que se suma a cada altura
   * - `cover`: lo que cubre la órbita de la propiedad, { center, radius }
   * - `above` y `ringAbove`: lo que quedó, más que lo pedido si algo alto quedaba cerca de la ruta
   * - `whole`: si todo eso cabe en cada foto · `shade`: { count, reach } de lo que da sombra
   * - `reach`: hasta dónde llega la misión desde el centro del techo (m), que es lo que `site` tiene que cubrir
   */
  design(roofs, options, drone = DEFAULT_DRONE, site = null) {
    const all = { ...RoofJob.defaults(), ...options };
    if (RoofJob.problem(roofs, all)) return null;
    const { roofHeight, rings, white, from } = all;
    const { key } = droneOf(drone);
    const bare = RoofJob.frame(roofs);
    const half = Math.hypot(bare.length, bare.width) / 2;
    // El techo sobre el mar. Si se corrigió la altura a mano, manda esa.
    const measured = Boolean(site) && roofHeight === site.height;
    const roof = site && (measured ? site.roof : site.ground + roofHeight);
    const takeoff = all.takeoff ?? site?.spot(from === "roof", bare.center) ?? (from === "roof" ? onRoof(roofs, bare.center) : null);
    let base = roofHeight;
    if (from === "roof") {
      // En un techo de dos niveles se puede despegar del bajo.
      const step = measured && takeoff ? roof - site.surfaceAt(takeoff) : 0;
      base = step >= RoofJob.LOW_LEVEL ? step : 0;
    } else if (site && takeoff) base = Math.max(0, roof - site.groundAt(takeoff));
    /** Lo que hay que subir (m sobre el techo) para pasar por encima de algo que llega a `top`. */
    const over = (top) => (site ? top - roof + RoofJob.CLEARANCE : 0);

    // El mapa, y el camino desde el despegue.
    const wanted = RoofJob.frame(roofs, RoofJob.margin(all.above));
    const above = Math.max(all.above, site ? over(site.tallestIn(takeoff ? around([...wanted.corners, takeoff]) : wanted.corners)) : 0);
    const frame = RoofJob.frame(roofs, RoofJob.margin(above));
    const light = white ? { exposureMode: "auto", ev: RoofJob.WHITE_EV } : {};
    const photoSize = "12mp";
    const interval = minPhotoInterval(photoSize, key);
    const components = [
      {
        ...newMapComponent(frame.corners),
        name: "Techo desde arriba",
        altitude: round(base + above, 1),
        // Se muestra contada desde el techo.
        roofAltitude: round(base, 1),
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
    const shade = site ? site.shade(bare.center, RoofJob.SHADE_REACH) : { count: 0, reach: 0 };
    const cover = {
      center: (!all.centered && all.cover?.center) || bare.center,
      radius: all.cover?.radius ?? round(Math.max(half + RoofJob.YARD, shade.reach + 1), 1),
    };
    const done = { components, takeoff, base: round(base, 1), cover, above: round(above, 1), ringAbove: all.ringAbove, whole: true, shade, reach: Geo.distance(bare.center, frame.corners[0]) };
    if (!rings) return done;

    const camera = cameraFor({ drone: key, photoSize });
    const drop = (center, radius) => (site ? Math.max(0, roof - site.lowest(center, radius)) : roofHeight);
    const house = { center: bare.center, radius: half + 1 };
    // Más lejos hay más que esquivar, y más alto hay que abrirse para que quepa: se repite hasta que cuadra.
    let ringAbove = all.ringAbove;
    let [near, far] = [null, null];
    for (let turn = 0; turn < 8; turn++) {
      const rise = site ? Math.max(0, site.tallest(cover.center, cover.radius) - roof) : RoofJob.UNKNOWN_TREES;
      near = RoofJob.fit(camera, { height: ringAbove, radius: house.radius, drop: drop(house.center, house.radius), rise: 0 }, Math.ceil(ringAbove / Math.tan(rad(RoofJob.NEAR_ANGLE))));
      const least = Math.max(RoofJob.FAR_RADIUS, near.distance + 5, Math.ceil(cover.radius + RoofJob.FAR_PAST));
      far = RoofJob.fit(camera, { height: ringAbove, radius: cover.radius, drop: drop(cover.center, cover.radius), rise }, least);
      const need = site ? over(Math.max(site.tallest(cover.center, far.distance + 5), site.tallest(house.center, near.distance + 5))) : 0;
      if (need <= ringAbove + 0.05) break;
      ringAbove = Math.ceil(need * 10) / 10;
    }
    for (const [name, center, ring] of [["Órbita de la casa", house.center, near], ["Órbita de la propiedad", cover.center, far]]) {
      const circle = 2 * Math.PI * ring.distance;
      const pace = circle / (RoofJob.PHOTOS_PER_RING * interval);
      const speed = Math.floor(Math.min(RoofJob.MAX_SPEED, Math.max(RoofJob.MIN_SPEED, pace)) * 10 + 1e-9) / 10;
      components.push({
        ...newOrbitComponent(center),
        name,
        radius: ring.distance,
        altitude: round(base + ringAbove, 1),
        roofAltitude: round(base, 1),
        speed,
        heading: "center",
        // Apunta a la altura con la que cabe todo, que casi siempre queda bajo el techo.
        poiAltitude: round(base + ringAbove - ring.distance * Math.tan(rad(ring.pitch)), 1),
        captureMode: "photo",
        photoInterval: Math.ceil(Math.max(interval, circle / (speed * RoofJob.PHOTOS_PER_RING)) * 10 - 1e-9) / 10,
        photoSize,
        ...light,
        drone: key,
      });
    }
    return { ...done, ringAbove: round(ringAbove, 1), whole: far.spare >= 0 && near.spare >= 0, reach: Math.max(done.reach, Geo.distance(bare.center, cover.center) + far.distance + 5) };
  },

  /** Solo los componentes. */
  components: (roofs, options, drone, site) => RoofJob.design(roofs, options, drone, site)?.components ?? [],
};

/** El contorno que encierra unos puntos [lat, lon]. */
function around(points) {
  const pr = projection(points[0]);
  return hull(points.map(pr.toLocal)).map(pr.toGeo);
}

/** Un punto del techo: el centro, o el de uno de los techos si el centro cae en el patio. */
function onRoof(roofs, center) {
  const list = roofs.filter((r) => r.length >= 3);
  if (list.some((r) => contains(r, center))) return center;
  return (list.map((r) => Geo.centroid(r).map((v) => round(v, 7))).find((p, i) => contains(list[i], p)) ?? list[0][0]).slice();
}
