// Hyperlapse: una órbita o unos waypoints que se vuelan despacio tomando fotos parejas, para armar
// después un video acelerado con ellas («Armar hyperlapse»). Se dice cuánto debe durar el video
// (`hyperlapse`, en segundos) y de ahí salen las fotos y la velocidad. Igual que Hyperlapse.kt en la
// app. No importa nada: planner.js le pasa sus herramientas, para que los dos no se importen uno al otro.

/** Los cuadros por segundo del video: cada foto es un cuadro. */
export const HYPERLAPSE_FPS = 25;
/** Lo más lento que vuela el piloto automático (m/s): con menos no avanza parejo. */
const MIN_SPEED = 0.3;

/** Lo más lento que se calcula (m/s): un hyperlapse puede ir más despacio que lo demás. */
export const slowestSpeed = (c) => ((c.hyperlapse ?? null) !== null ? MIN_SPEED : 0.5);

export function hyperlapseTools({ OrbitPlanner, PointsPlanner, WaypointRuns, MotionTimes, droneOf, minPhotoInterval, targetOf, newOrbitComponent, newWaypointsComponent, captureModes }) {
  const PHOTO_SIZE = "12mp";
  /** Lo que se usa de una batería: el resto es para volver y aterrizar, como en la revisión antes de volar. */
  const BATTERY_USABLE = 0.75;
  const KMH = 3.6;
  /** La velocidad se redondea hacia arriba a este paso (m/s): así salen las fotos justas y no una de más. */
  const SPEED_STEP = 10000;
  // Los del piloto automático (Autopilot.kt): lo más que se inclina en un círculo (m/s²), lo que gira
  // (rad/s) y lo que sube a la vez (m/s).
  const MAX_CENTRIPETAL = 2;
  const MAX_ANGULAR_RATE = 0.6;
  const STEADY_CLIMB = 2.4;

  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
  const secondsOf = (c) => (c.type === "orbit" || c.type === "waypoints" ? (c.hyperlapse ?? null) : null);

  /** Lo más rápido que puede ir (m/s): lo que vuela el dron y, en una órbita, lo que deja el círculo. */
  function fastest(c) {
    const drone = Math.min(MotionTimes.MAX_SPEED, droneOf(c.drone).maxSpeed);
    if (c.type !== "orbit") return drone;
    const radius = Math.max(1, Math.min(c.radius, c.finalRadius ?? c.radius));
    const climb = Math.abs((c.finalAltitude ?? c.altitude) - c.altitude);
    const radians = (360 * c.rotations * Math.PI) / 180;
    const circle = Math.min(Math.sqrt(MAX_CENTRIPETAL * radius), MAX_ANGULAR_RATE * radius, climb > 0 ? (STEADY_CLIMB * radians * radius) / climb : Infinity);
    return Math.max(MIN_SPEED, Math.min(drone, circle));
  }

  const n = (value, decimals = 1) => {
    const text = value.toFixed(decimals);
    return decimals > 0 ? text.replace(/0+$/, "").replace(/\.$/, "") : text;
  };
  const kmh = (metersPerSecond) => `${n(metersPerSecond * KMH)} km/h`;
  const intervalOf = (c) => minPhotoInterval(PHOTO_SIZE, c.drone);
  const ready = (route) => Boolean(route) && route.lengthMeters > 0 && route.photoCount > 1;

  /** Los sitios de un recorrido donde el video daría un salto. */
  function jumps(c) {
    const list = [];
    const stops = c.points.map((_, i) => i).filter((i) => i > 0 && i < c.points.length - 1 && !WaypointRuns.passes(c, i));
    if (stops.length) {
      const busy = stops.some((i) => c.points[i].action !== "none" || (c.points[i].heading ?? null) !== null);
      list.push(
        `Se detiene en ${stops.length} ${stops.length === 1 ? "punto" : "puntos"} y ahí el video da un salto. ${
          c.curve > 0 && busy ? "Quita ahí lo que hace al llegar y el rumbo propio, para que pase sin detenerse." : "Pon «Curvas» para que pase sin detenerse."
        }`,
      );
    }
    const local = WaypointRuns.local(c);
    const climbs =
      !c.terrainFollow &&
      WaypointRuns.runs(c).some(
        (run) =>
          !run.curved &&
          Math.hypot(local[run.to].x - local[run.from].x, local[run.to].y - local[run.from].y) > MotionTimes.ARRIVAL &&
          MotionTimes.climb(c.points[run.to].altitude - c.points[run.from].altitude) > 0,
      );
    if (climbs) list.push("Entre puntos a distinta altura sube o baja sin avanzar: enciende «Giro y cámara graduales» para que lo haga en el camino.");
    if (!c.smooth) {
      // En el último punto ya se acabó el recorrido.
      const along = c.points.slice(0, -1);
      const aimed = targetOf(c) !== null && (c.poiAltitude ?? null) !== null;
      const pitches = aimed ? 1 : new Set(along.map((p) => p.gimbalPitch ?? c.gimbalPitch)).size;
      const zooms = new Set(WaypointRuns.zooms(c).slice(0, -1).map((zoom) => zoom ?? 1)).size;
      if (pitches > 1 || zooms > 1) list.push("La cámara o el zoom cambian de golpe en algún punto: enciende «Giro y cámara graduales».");
    }
    return list;
  }

  function lengthWarning(c, wanted, video) {
    if (Math.abs(video - wanted) <= Math.max(0.5, wanted * 0.05)) return null;
    const orbit = c.type === "orbit";
    if (video < wanted && c.speed <= MIN_SPEED) {
      return `No alcanza para ${n(wanted)} s: aun a lo más lento que vuela (${kmh(c.speed)}), el video sale de ${n(video)} s. ${
        orbit ? "Agranda el radio, da más vueltas o pide menos segundos." : "Alarga el recorrido o pide menos segundos."
      }`;
    }
    if (video > wanted && c.speed >= fastest(c)) {
      return `No cabe en ${n(wanted)} s: aun a lo más rápido que puede ir (${kmh(c.speed)}), el video sale de ${n(video)} s. ${
        orbit ? "Achica el radio, da menos vueltas o pide más segundos." : "Acorta el recorrido o pide más segundos."
      }`;
    }
    return `El video sale de ${n(video)} s, no de ${n(wanted)} s, por las fotos que toma al frenar, subir o detenerse.`;
  }

  const Hyperlapse = {
    FPS: HYPERLAPSE_FPS,
    MIN_SECONDS: 2,
    MAX_SECONDS: 60,
    DEFAULT_SECONDS: 10,
    MIN_SPEED,
    PHOTO_SIZE,

    /** Lo que se escoge en «Durante la órbita» y en «Mientras vuela»: lo de siempre o un hyperlapse. */
    CHOICES: [...captureModes.filter(([key]) => key !== "none"), ["hyperlapse", "Hyperlapse"], ...captureModes.filter(([key]) => key === "none")],

    /** Los segundos guardados, o null si no valen. */
    clean: (seconds) => (Number.isFinite(seconds) && seconds >= 2 && seconds <= 60 ? seconds : null),

    /** Lo que debe durar el video, o null si el componente no es un hyperlapse. */
    secondsOf,
    fastest,

    /**
     * Deja el componente como de verdad se vuela: fotos normales lo más seguido que las toma el dron,
     * todo a la misma velocidad. Así, para todo lo demás (planificador, vista previa, exportar), es
     * uno con fotos cada tantos segundos. Lo llama bindDrone. Sin hyperlapse no cambia nada.
     */
    apply(c) {
      const seconds = secondsOf(c);
      if (seconds === null) return c;
      const interval = intervalOf(c);
      c.captureMode = "photo";
      c.photoSize = PHOTO_SIZE;
      c.photoInterval = interval;
      if (c.type === "waypoints") for (const point of c.points) if ((point.speed ?? null) !== null) point.speed = null;
      // El largo no depende de la velocidad.
      const length = (c.type === "orbit" ? OrbitPlanner.plan(c) : PointsPlanner.waypoints(c))?.lengthMeters ?? 0;
      if (length > 0) c.speed = clamp(Math.ceil((length / (seconds * HYPERLAPSE_FPS * interval)) * SPEED_STEP + 0.5) / SPEED_STEP, MIN_SPEED, fastest(c));
      return c;
    },

    // ---- Lo que se escoge en el editor ----

    choiceOf: (c) => (secondsOf(c) !== null ? "hyperlapse" : c.captureMode),

    /**
     * Pone en el componente lo que se escogió. Al dejar de ser un hyperlapse vuelve a la velocidad de
     * uno nuevo: la del hyperlapse sería demasiado lenta para lo demás.
     */
    choose(c, choice) {
      const was = secondsOf(c);
      if (choice === "hyperlapse") {
        c.hyperlapse = was ?? Hyperlapse.DEFAULT_SECONDS;
        return Hyperlapse.apply(c);
      }
      c.hyperlapse = null;
      c.captureMode = choice;
      if (was !== null) c.speed = (c.type === "orbit" ? newOrbitComponent() : newWaypointsComponent()).speed;
      return c;
    },

    // ---- Los textos, los mismos que en la app ----

    /** "8 min 20 s", "45 s". */
    time(seconds) {
      const s = Math.round(seconds);
      if (s < 60) return `${s} s`;
      return s % 60 ? `${Math.trunc(s / 60)} min ${s % 60} s` : `${s / 60} min`;
    },

    /** "hyperlapse de 10 s", para el resumen de un componente; null si no lo es. */
    short: (c) => (secondsOf(c) === null ? null : `hyperlapse de ${n(secondsOf(c))} s`),

    /** Lo que hay que saber al pasarlo a Dronelink, que no guarda cada cuánto van las fotos. */
    dronelinkNote: (c) => `es un hyperlapse; en Dronelink pon una foto cada ${n(intervalOf(c))} s y la velocidad en ${kmh(c.speed)}.`,

    /** Lo que dura de verdad el video (s) con las fotos de `route`. */
    videoSeconds: (route) => route.photoCount / HYPERLAPSE_FPS,

    /** Lo que resulta: "250 fotos, una cada 2 s · 8 min 20 s de vuelo · a 1.4 km/h". */
    result(c, route) {
      if (!ready(route)) return "Al marcarlo en el mapa sale aquí cuántas fotos son y cuánto vuela";
      return `${route.photoCount} fotos, una cada ${n(intervalOf(c))} s · ${Hyperlapse.time(route.durationSeconds)} de vuelo · a ${kmh(c.speed)}`;
    },

    /** Lo que hay que saber antes de volarlo: si no dura lo pedido, si no cabe en una batería o si el video va a dar saltos. */
    warnings(c, route) {
      const wanted = secondsOf(c);
      if (wanted === null || !ready(route)) return [];
      const usable = droneOf(c.drone).batteryMinutes * BATTERY_USABLE;
      return [
        lengthWarning(c, wanted, Hyperlapse.videoSeconds(route)),
        route.durationSeconds / 60 > usable
          ? `Son ${Hyperlapse.time(route.durationSeconds)} de vuelo y no cabe en una batería: se usan unos ${n(usable, 0)} min de cada una, para que le quede con qué volver. ${
              c.speed < fastest(c) ? "Pide un video más corto." : c.type === "orbit" ? "Achica el radio o da menos vueltas." : "Acorta el recorrido."
            }`
          : null,
        ...(c.type === "waypoints" ? jumps(c) : []),
      ].filter(Boolean);
    },

    /** Consejos para que el video salga parejo; vacío si ya está todo puesto. */
    tips(c) {
      if (secondsOf(c) === null) return [];
      const light = [c.exposureMode !== "manual" ? "exposición manual" : null, (c.whiteBalance ?? "auto") === "auto" ? "balance de blancos fijo" : null].filter(Boolean);
      return [
        c.photoFormat === "raw" ? "Con las fotos solo en RAW la web no puede armar el video: pon JPEG en el formato." : null,
        light.length ? `Para que la luz no cambie de una foto a otra, pon ${light.join(" y ")} en los ajustes de cámara, más abajo.` : null,
        c.type === "orbit" && c.heading !== "center" ? "Se ve mejor con la mirada fija en algo: en «El dron mira» escoge «Mirando al centro»." : null,
        c.type === "waypoints" && targetOf(c) === null ? "Se ve mejor con la mirada fija en algo: en «El dron mira» escoge «A un punto»." : null,
      ].filter(Boolean);
    },
  };
  return Hyperlapse;
}
