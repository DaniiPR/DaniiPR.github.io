// Cálculos de misiones: los mismos que la app del teléfono (mission/Planner.kt y Geo.kt).
// Los puntos son [latitud, longitud]; las distancias en metros, velocidades en m/s y ángulos en grados.
import { CLEARANCE, cellsOf, centeredPhotos, coveredArea, freePieces, linker, minimumPiece, orderCells } from "./exclusions.js?v=20261226a";
import { LAST_TIME, cleanFolder, folderMoveOf } from "./folders.js?v=20261226a";
import { hyperlapseTools, slowestSpeed } from "./hyperlapse.js?v=20261226a";
import { waypointTools } from "./waypoints.js?v=20261226a";

const EARTH_RADIUS = 6371000;
const METERS_PER_DEG = 111320;
const rad = (d) => (d * Math.PI) / 180;
const deg = (r) => (r * 180) / Math.PI;

/** Español de Puerto Rico: punto decimal, como en el teléfono. */
export const LOCALE = "es-PR";

/** DJI Mini 4 Pro en modo de 48 MP (los mismos datos que usa Dronelink). */
export const MINI_4_PRO = {
  name: "Mini 4 Pro (48 MP)",
  sensorWidthMm: 9.65,
  sensorHeightMm: 7.24,
  focalLengthMm: 6.72,
  imageWidthPx: 8064,
  imageHeightPx: 6048,
};

/** El mismo sensor en modo de 12 MP: píxeles más grandes, menos detalle, guarda más rápido. */
export const MINI_4_PRO_12MP = { ...MINI_4_PRO, name: "Mini 4 Pro (12 MP)", imageWidthPx: 4032, imageHeightPx: 3024 };

const cameraSpec = (name, sensorWidthMm, sensorHeightMm, focalLengthMm, imageWidthPx, imageHeightPx) => ({
  name,
  sensorWidthMm,
  sensorHeightMm,
  focalLengthMm,
  imageWidthPx,
  imageHeightPx,
});

/**
 * Los drones de DJI que el SDK móvil v5 sabe volar, con su cámara principal (la ancha) y sus
 * límites, para que los cálculos de una misión (GSD, traslape, tiempo entre fotos, baterías) sean
 * los de ese dron. El Mini 4 Pro es el único probado en vuelo; los demás usan las fichas de DJI.
 * Igual que DroneModel en Drones.kt (ahí están las fuentes):
 * - `large`: la foto grande (48 MP), o null si la cámara tiene un solo tamaño; `largeInterval` y
 *   `standardInterval`: lo más seguido que toma cada una (s);
 * - `maxSpeed`: modo Normal (m/s); `batteryMinutes`: con la batería normal y margen (ficha × 28/34);
 * - `tested`: volado con la app.
 */
export const DRONES = [
  { key: "mini4pro", label: "DJI Mini 4 Pro", large: MINI_4_PRO, largeInterval: 5, standard: MINI_4_PRO_12MP, standardInterval: 2, maxSpeed: 12, batteryMinutes: 28, tested: true },
  {
    key: "mini3pro", label: "DJI Mini 3 Pro",
    large: cameraSpec("Mini 3 Pro (48 MP)", 9.65, 7.24, 6.72, 8064, 6048), largeInterval: 5,
    standard: cameraSpec("Mini 3 Pro (12 MP)", 9.65, 7.24, 6.72, 4032, 3024), standardInterval: 2,
    maxSpeed: 10, batteryMinutes: 28, tested: false,
  },
  {
    key: "mini3", label: "DJI Mini 3",
    large: cameraSpec("Mini 3 (48 MP)", 9.65, 7.24, 6.72, 8064, 6048), largeInterval: 5,
    standard: cameraSpec("Mini 3 (12 MP)", 9.65, 7.24, 6.72, 4032, 3024), standardInterval: 2,
    maxSpeed: 10, batteryMinutes: 31, tested: false,
  },
  {
    key: "m3e", label: "DJI Mavic 3E",
    large: null, largeInterval: 0.7,
    standard: cameraSpec("Mavic 3E (20 MP)", 17.3, 13.0, 12.29, 5280, 3956), standardInterval: 0.7,
    maxSpeed: 15, batteryMinutes: 37, tested: false,
  },
  {
    key: "m3t", label: "DJI Mavic 3T",
    large: cameraSpec("Mavic 3T (48 MP)", 6.4, 4.8, 4.4, 8000, 6000), largeInterval: 3,
    standard: cameraSpec("Mavic 3T (12 MP)", 6.4, 4.8, 4.4, 4000, 3000), standardInterval: 2,
    maxSpeed: 15, batteryMinutes: 37, tested: false,
  },
  {
    key: "m3m", label: "DJI Mavic 3M",
    large: null, largeInterval: 0.7,
    standard: cameraSpec("Mavic 3M (20 MP)", 17.3, 13.0, 12.29, 5280, 3956), standardInterval: 0.7,
    maxSpeed: 15, batteryMinutes: 35, tested: false,
  },
  {
    key: "m30", label: "DJI Matrice 30",
    large: null, largeInterval: 2,
    standard: cameraSpec("Matrice 30 (12 MP)", 6.4, 4.8, 4.5, 4000, 3000), standardInterval: 2,
    maxSpeed: 15, batteryMinutes: 34, tested: false,
  },
  {
    key: "m4e", label: "DJI Matrice 4E",
    large: null, largeInterval: 0.5,
    standard: cameraSpec("Matrice 4E (20 MP)", 17.3, 13.0, 12.29, 5280, 3956), standardInterval: 0.5,
    maxSpeed: 15, batteryMinutes: 40, tested: false,
  },
  {
    key: "m4t", label: "DJI Matrice 4T",
    large: null, largeInterval: 0.7,
    standard: cameraSpec("Matrice 4T (48 MP)", 9.65, 7.24, 6.72, 8064, 6048), standardInterval: 0.7,
    maxSpeed: 15, batteryMinutes: 40, tested: false,
  },
];

/** Sin el campo `drone`, una misión es para el Mini 4 Pro (así las de siempre quedan iguales). */
export const DEFAULT_DRONE = "mini4pro";

/** El dron de ese key (o el mismo dron); sin dato o de una versión más nueva, el Mini 4 Pro. */
export const droneOf = (drone) => (drone && typeof drone === "object" ? drone : DRONES.find((d) => d.key === drone) ?? DRONES[0]);

/** "DJI Mini 3 Pro" → "Mini 3 Pro". */
export const droneName = (drone) => droneOf(drone).label.replace(/^DJI /, "");

/**
 * El tiempo que aguanta el dron (fichas de DJI, igual que DroneModel): `windLimit` (m/s, nivel 5 en
 * los Mini y 12 en los demás), `coldest` y `hottest` (°C) y `rainproof` (solo el Matrice 30, IP55).
 */
export function droneWeather(drone) {
  const { key } = droneOf(drone);
  return {
    windLimit: ["mini4pro", "mini3pro", "mini3"].includes(key) ? 10.7 : 12,
    coldest: key === "m30" ? -20 : -10,
    hottest: key === "m30" ? 50 : 40,
    rainproof: key === "m30",
  };
}

/** Si se puede elegir entre foto grande y normal. */
export const hasPhotoSizes = (drone) => droneOf(drone).large !== null;

/** Megapíxeles como los cuenta DJI (hacia abajo): 8064 × 6048 → 48, 5280 × 3956 → 20. */
export const megapixels = (camera) => Math.floor((camera.imageWidthPx * camera.imageHeightPx) / 1e6);

/** La cámara de `photoSize` en `drone`: sin foto grande, siempre la normal. Igual que DroneModel.camera. */
export const droneCamera = (drone, photoSize) => {
  const d = droneOf(drone);
  return photoSize === "12mp" ? d.standard : d.large ?? d.standard;
};

/** "48 MP", "12 MP" o "20 MP". */
export const photoSizeLabel = (drone, photoSize) => `${megapixels(droneCamera(drone, photoSize))} MP`;

/** La cámara de un componente: la de su dron (el de su misión, ver bindDrone) y su tamaño de foto. */
export const cameraFor = (c) => droneCamera(c.drone, c.photoSize);

/**
 * Lo más seguido que toma fotos de `photoSize` (s). En el Mini 4 Pro, los mínimos del modo
 * «Temporizado» en la ficha de DJI (5 s en 48 MP, 2 s en 12 MP). Igual que DroneModel.minInterval.
 */
export const minPhotoInterval = (photoSize, drone = DEFAULT_DRONE) => {
  const d = droneOf(drone);
  return photoSize !== "12mp" && d.large ? d.largeInterval : d.standardInterval;
};

/**
 * Los segundos entre fotos que de verdad se usan: el tiempo mínimo entre fotos (mapa y corredor) o
 * la foto cada tantos segundos (órbita y waypoints), pero nunca menos de lo que aguanta la cámara.
 */
export const captureInterval = (c) => Math.max(c.minPhotoInterval ?? c.photoInterval, minPhotoInterval(c.photoSize, c.drone));

/**
 * El tiempo entre fotos al cambiar de tamaño (`fromSize` → `toSize`) o de dron: si estaba en lo más
 * rápido de antes pasa a lo más rápido de ahora, y nunca queda por debajo. Igual que
 * DroneModel.switchedInterval.
 */
export function switchedInterval(interval, fromSize, toSize, fromDrone, toDrone = fromDrone) {
  const before = minPhotoInterval(fromSize, fromDrone);
  const now = minPhotoInterval(toSize, toDrone);
  return interval <= before || interval < now ? now : interval;
}

/**
 * Pone el dron de la misión en cada componente (no se guarda en ellos), para sus cálculos de cámara. A
 * un hyperlapse, además, la velocidad y las fotos que le tocan (ver hyperlapse.js).
 */
export function bindDrone(plan) {
  const key = droneOf(plan.drone).key;
  for (const c of plan.components) {
    if (c.drone !== key) c.drone = key;
    Hyperlapse.apply(c);
  }
  Exclusions.bind(plan);
  return plan;
}

/**
 * Cambia la misión a otro dron. Un tiempo entre fotos que estaba en lo más rápido del anterior pasa
 * a lo más rápido del nuevo (y nunca queda por debajo), como al cambiar de 48 a 12 MP. Igual que
 * Plan.forDrone.
 */
export function setPlanDrone(plan, key) {
  const before = droneOf(plan.drone);
  const next = droneOf(key);
  if (before.key !== next.key) {
    for (const c of plan.components) {
      if (!("photoSize" in c)) continue;
      if (c.type === "map" || c.type === "corridor") c.minPhotoInterval = switchedInterval(c.minPhotoInterval, c.photoSize, c.photoSize, before, next);
      if (c.type === "orbit" || c.type === "waypoints") c.photoInterval = switchedInterval(c.photoInterval, c.photoSize, c.photoSize, before, next);
    }
  }
  plan.drone = next.key;
  return bindDrone(plan);
}

/**
 * De la cámara a lo que se fotografía en un mapa o un corredor: hasta el techo si la altura se cuenta
 * desde ahí, la distancia al objetivo ("Target Distance" de Dronelink) o, sin ella, la altura.
 */
export const captureDistance = (c) => (RoofAltitude.of(c) !== null ? c.altitude - c.roofAltitude : c.targetDistance > 0 ? c.targetDistance : c.altitude);

const cm = (x) => Math.round(x * 100) / 100;

/**
 * La altura contada desde un techo, en los mapas y las órbitas: 15 m son 15 m sobre el techo y no sobre
 * donde se despega. `roofAltitude` es a qué altura queda ese techo sobre el despegue (0 = se despega de
 * él, null = apagado). `altitude` sigue siendo sobre el despegue, que es lo que se vuela; solo cambia
 * cómo se muestra y se escribe. `roofFrom` solo está cuando se movió la H y todavía no se midió el
 * despegue nuevo: es la H desde la que vale `roofAltitude`. Igual que RoofAltitude.kt de la app.
 */
export const RoofAltitude = {
  TYPES: ["map", "orbit"],
  /** Lo más bajo y lo más alto que vuela, sobre el despegue (m), y lo más cerca que pasa del techo. */
  LOWEST: 5,
  HIGHEST: 120,
  CLOSEST: 5,
  /** Hasta dónde puede quedar un techo por debajo o por encima del despegue (m). */
  REACH: 100,
  /** El despegue y el techo a menos de esto son el mismo techo (m). */
  SAME: 0.7,
  /** Sin medida, un techo de una planta despegando del suelo (m). */
  GUESS: 3.5,

  of: (c) => (RoofAltitude.TYPES.includes(c.type) && Number.isFinite(c.roofAltitude) ? c.roofAltitude : null),

  /** De cuánto a cuánto puede ir la altura sobre un techo que está `roof` m sobre el despegue. */
  range: (roof) => [cm(Math.max(RoofAltitude.CLOSEST, RoofAltitude.LOWEST - roof)), cm(RoofAltitude.HIGHEST - roof)],

  /** El componente con sus alturas contadas desde el techo, para mostrarlas; el mismo si está apagado. */
  over(c) {
    const roof = RoofAltitude.of(c);
    if (!roof) return c;
    const shown = { ...c, altitude: cm(c.altitude - roof) };
    for (const key of ["finalAltitude", "poiAltitude"]) if (Number.isFinite(c[key])) shown[key] = cm(c[key] - roof);
    return shown;
  },

  /** El componente con los números que se ven y sin el techo, para llevar sus ajustes a otro sitio. */
  bare: (c) => (RoofAltitude.of(c) === null ? c : { ...RoofAltitude.over(c), roofAltitude: null, roofFrom: null, ...("targetDistance" in c ? { targetDistance: null } : {}) }),

  /** Escribe una altura como se ve, contada desde el techo si está encendido. Cambia `c`. */
  write(c, key, shown) {
    c[key] = shown === null ? null : cm(shown + (RoofAltitude.of(c) ?? 0));
    return RoofAltitude.sync(c);
  },

  /**
   * Pone el techo a `roof` m sobre el despegue, o apaga la opción con null. Los números que se ven se
   * quedan: al encenderla, 15 m pasan a ser 15 m sobre el techo; al corregirla, el dron sube o baja con
   * él; al apagarla, vuelven a ser sobre el despegue. El objetivo de una órbita es un sitio: al
   * encenderla o apagarla no se mueve. Cambia `c` y lo devuelve.
   */
  set(c, roof) {
    const before = RoofAltitude.of(c);
    const next = roof === null ? null : cm(Math.min(RoofAltitude.REACH, Math.max(-RoofAltitude.REACH, roof)));
    const [low, high] = next === null ? [RoofAltitude.LOWEST, RoofAltitude.HIGHEST] : RoofAltitude.range(next);
    for (const key of ["altitude", "finalAltitude"]) {
      if (Number.isFinite(c[key])) c[key] = cm(Math.min(high, Math.max(low, c[key] - (before ?? 0))) + (next ?? 0));
    }
    if (before !== null && next !== null && Number.isFinite(c.poiAltitude)) c.poiAltitude = cm(c.poiAltitude + next - before);
    c.roofAltitude = next;
    c.roofFrom = null;
    if (next !== null && "terrainFollow" in c) c.terrainFollow = false;
    if ("targetDistance" in c && (next !== null || before !== null)) c.targetDistance = null;
    return RoofAltitude.sync(c);
  },

  /** Se despega `step` m más arriba: el techo queda eso más abajo, y el vuelo también. Cambia `c`. */
  follow(c, step) {
    const roof = c.roofAltitude - step;
    return RoofAltitude.set(c, Math.abs(roof) < RoofAltitude.SAME ? 0 : roof);
  },

  /**
   * La H de `plan` estaba en `before` y se movió: hasta medir el despegue nuevo no se sabe a qué altura
   * quedan los techos, y se apunta desde dónde valen. Si volvió a su sitio, valen otra vez.
   */
  moved(plan, before) {
    const now = takeoffOf(plan);
    for (const c of plan.components) {
      if (RoofAltitude.of(c) === null) continue;
      const from = c.roofFrom ?? before;
      c.roofFrom = from && now && Geo.distance(from, now) > 0.1 ? from : null;
    }
  },

  /** La distancia al objetivo de un mapa, que las versiones de antes usan para la separación de las fotos. */
  sync(c) {
    if (c.type === "map" && RoofAltitude.of(c) !== null) c.targetDistance = cm(c.altitude - c.roofAltitude);
    return c;
  },

  /** Un componente leído de un archivo: sin techo si no se entiende, si sigue el terreno o si volaría por debajo de él. */
  clean(c) {
    if (!Number.isFinite(c.roofAltitude) || Math.abs(c.roofAltitude) > RoofAltitude.REACH || c.terrainFollow === true || c.altitude <= c.roofAltitude) c.roofAltitude = null;
    c.roofFrom = c.roofAltitude === null ? null : pointFrom(c.roofFrom);
    return RoofAltitude.sync(c);
  },
};

// Opciones de cada parámetro: [valor en el JSON, texto]. Son las mismas que los enum de Mission.kt.

/**
 * Patrón del mapa: líneas en una dirección, cruzadas (dos pasadas a 90°) como "Grid" en Dronelink,
 * u oblicuo (una pasada mirando abajo y cuatro con la cámara inclinada hacia cada lado, para modelos
 * 3D con las paredes).
 */
export const MAP_PATTERNS = [
  ["normal", "Normal"],
  ["grid", "Cruzado"],
  ["oblique", "Oblicuo"],
];

export const FINISH_ACTIONS = [
  ["HOVER", "Quedarse"],
  ["GO_HOME", "Volver a casa"],
  ["LAND", "Aterrizar"],
];

export const CAPTURE_MODES = [
  ["photo", "Fotos"],
  ["video", "Video"],
  ["none", "Nada"],
];

export const PHOTO_SIZES = [
  ["48mp", "48 MP"],
  ["12mp", "12 MP"],
];

/** Distancia: la foto se toma al llegar a cada punto. Tiempo: cada N segundos a velocidad fija. */
export const CAPTURE_PRIORITIES = [
  ["distance", "Distancia"],
  ["time", "Tiempo"],
];

/** Fotos por punto: una, o varias con distinta exposición (AEB) para HDR. */
export const PHOTO_TYPES = [
  ["single", "Simple"],
  ["aeb3", "AEB 3"],
  ["aeb5", "AEB 5"],
];

export const SPACING_MODES = [
  ["overlap", "Traslape"],
  ["distance", "Distancia"],
];

export const MAP_HEADINGS = [
  ["forward", "Adelante"],
  ["left", "Izquierda"],
  ["right", "Derecha"],
  ["custom", "Otro"],
];

/**
 * Hacia dónde mira el dron al volar entre waypoints; de lado es una toma "travelling" ("Trucking
 * Shot" de Dronelink).
 */
export const TRAVEL_HEADINGS = [
  ["forward", "Adelante"],
  ["left", "Izquierda"],
  ["right", "Derecha"],
  // Siempre hacia `poi`; sin punto puesto, hacia adelante.
  ["poi", "A un punto"],
];

/** Grados respecto a hacia donde vuela. */
export const travelOffset = (heading) => ({ left: -90, right: 90 })[heading] ?? 0;

export const HEADING_REFERENCES = [
  ["path", "Respecto a la ruta"],
  ["north", "Respecto al norte"],
];

export const ORBIT_HEADINGS = [
  ["center", "Mirando al centro"],
  ["forward", "Hacia adelante"],
  ["backward", "Hacia atrás"],
  ["outward", "Hacia afuera"],
  ["custom", "Rumbo fijo"],
];

/** Qué hace el dron al llegar a un waypoint. */
export const WAYPOINT_ACTIONS = [
  ["none", "Nada"],
  ["photo", "Foto"],
  ["hover", "Esperar"],
  ["videoStart", "Empezar a grabar"],
  ["videoStop", "Parar de grabar"],
];

/** Las panorámicas de DJI Fly (PanoType en Panorama.kt). */
/** Fachada: un lado (una línea) o todo alrededor de una estructura. */
export const FACADE_FACES = [
  ["line", "Un lado"],
  ["circle", "Redonda"],
  ["polygon", "Con esquinas"],
];

/** De qué lado de la línea vuela el dron, yendo del primer punto al último. */
export const FACADE_SIDES = [
  ["left", "Izquierda"],
  ["right", "Derecha"],
];

/** Columnas: sube y baja frente a la cara. Filas: la recorre de lado a lado a cada altura. */
export const FACADE_PATTERNS = [
  ["vertical", "Columnas"],
  ["horizontal", "Filas"],
];

/** Lo que hace un comando: [clave, nombre, unidad de su número (null = no lleva), valor por defecto] (CommandType en Kotlin). */
export const COMMAND_TYPES = [
  ["wait", "Esperar", "s", 5],
  ["photo", "Tomar foto", null, 0],
  ["videoStart", "Empezar a grabar", null, 0],
  ["videoStop", "Parar de grabar", null, 0],
  ["gimbal", "Mover el gimbal", "°", -90],
  ["heading", "Girar", "°", 0],
  ["altitude", "Cambiar de altura", "m", 30],
  ["zoom", "Cambiar el zoom", "x", 1],
];

/** Forma de una zona restringida. */
export const ZONE_SHAPES = [
  ["polygon", "Con esquinas"],
  ["circle", "Redonda"],
];

export const PANO_TYPES = [
  ["sphere", "Esfera"],
  ["180", "180°"],
  ["wide", "Angular"],
  ["vertical", "Vertical"],
];

export const PANO_DESCRIPTIONS = {
  sphere: "Todo alrededor y hacia abajo, para verla como una esfera de 360°.",
  180: "Media vuelta de horizonte, de un lado al otro de lo que ves.",
  wide: "Más ancha y más alta que una foto, centrada en lo que ves.",
  vertical: "Del horizonte hacia abajo, en una columna.",
};

// Ajustes de cámara de la misión. null = "Sin cambiar": se usa lo que tenga la cámara.

export const PHOTO_FORMATS = [
  ["jpeg", "JPEG"],
  ["raw", "RAW"],
  ["jpeg_raw", "JPEG + RAW"],
];

export const PHOTO_RATIOS = [
  ["4:3", "4:3"],
  ["16:9", "16:9"],
];

export const EXPOSURE_MODES = [
  ["auto", "Automática"],
  ["manual", "Manual"],
];

/** Compensación de exposición, de -3 a +3 en tercios. */
export const EV_VALUES = Array.from({ length: 19 }, (_, i) => Math.round(((i - 9) / 3) * 10) / 10).map((v) => [
  v,
  `${v > 0 ? "+" : ""}${v.toLocaleString(LOCALE, { minimumFractionDigits: 1 })}`,
]);

export const ISO_VALUES = [100, 200, 400, 800, 1600, 3200, 6400].map((v) => [v, String(v)]);

export const SHUTTER_VALUES = [
  "1/8000", "1/6400", "1/5000", "1/4000", "1/3200", "1/2500", "1/2000", "1/1600", "1/1250", "1/1000",
  "1/800", "1/640", "1/500", "1/400", "1/320", "1/240", "1/200", "1/160", "1/120", "1/100", "1/80",
  "1/60", "1/50", "1/40", "1/30", "1/25", "1/20", "1/15", "1/10", "1/8", "1/5", "1/4", "1/3", "1/2",
  "1", "2",
].map((v) => [v, v.includes("/") ? `${v} s` : `${v} s`]);

export const WHITE_BALANCES = [
  ["auto", "Automático"],
  ["sunny", "Soleado"],
  ["cloudy", "Nublado"],
  ["incandescent", "Incandescente"],
  ["fluorescent", "Fluorescente"],
  ["custom", "Temperatura fija"],
];

export const FOCUS_MODES = [
  ["afc", "AF continuo"],
  ["af", "AF una vez"],
  ["infinity", "Infinito"],
];

export const VIDEO_RESOLUTIONS = [
  ["4k", "4K"],
  ["2.7k", "2.7K"],
  ["1080p", "1080p"],
];

export const FRAME_RATES = [24, 25, 30, 48, 50, 60, 100].map((v) => [v, `${v} fps`]);

export const COLOR_PROFILES = [
  ["normal", "Normal"],
  ["hlg", "HLG"],
  ["dlogm", "D-Log M"],
];

/** Ajustes de cámara que una misión puede fijar al empezar. */
export const CAMERA_SETTING_KEYS = [
  "photoFormat",
  "photoRatio",
  "exposureMode",
  "ev",
  "iso",
  "shutter",
  "whiteBalance",
  "whiteBalanceKelvin",
  "focusMode",
  "videoResolution",
  "frameRate",
  "colorProfile",
];

/**
 * Cómo se toman las fotos a lo largo de las líneas de un mapa o un corredor sin pedirle a la cámara
 * fotos más seguidas de las que aguanta, igual que PhotoPace en Planner.kt.
 */
export const PhotoPace = {
  /** Lo más lento que el piloto automático vuela una línea (m/s); si hace falta menos, se detiene en cada foto. */
  MIN_SPEED: 0.3,
  /** Aceleración típica del Mini 4 Pro para frenar y arrancar en cada foto (m/s²). */
  ACCELERATION: 2,
  /** Segundos quieto en cada foto al detenerse, antes de disparar. */
  STOP_SECONDS: 1,

  /** Velocidad para una foto cada `spacing` m con `interval` s entre fotos como mínimo, sin pasar de `maxSpeed`. */
  speed: (maxSpeed, spacing, interval) => Math.max(PhotoPace.MIN_SPEED, Math.min(maxSpeed, spacing / interval)),

  /** Si ni a MIN_SPEED le da tiempo a la cámara: entonces se detiene en cada foto. */
  mustStop: (spacing, interval) => spacing / interval < PhotoPace.MIN_SPEED - 1e-9,

  /**
   * Segundos de más por foto al frenar a `captureSpeed` (0 = detenerse) volando a `speed`: frenar
   * y arrancar, y detenido, esperar a que la cámara esté lista para la siguiente.
   */
  stopSeconds(speed, captureSpeed, spacing, interval) {
    if (captureSpeed === null || captureSpeed === undefined || captureSpeed >= speed) return 0;
    const brake = (speed - captureSpeed) / PhotoPace.ACCELERATION;
    if (captureSpeed > 0) return brake;
    const wait = Math.max(0, interval - (spacing / speed + brake + PhotoPace.STOP_SECONDS));
    return brake + PhotoPace.STOP_SECONDS + wait;
  },
};

/**
 * Cuánto tarda el piloto automático (Autopilot.kt) en cada movimiento, para que el tiempo estimado
 * y la vista previa sean lo que de verdad vuela. Igual que MotionTimes en Planner.kt.
 */
export const MotionTimes = {
  // Como Control: acelera y frena a 1.5 m/s², arranca a 1 m/s, gira a 45°/s y sube a 3 m/s.
  ACCELERATION: 1.5,
  START_SPEED: 1,
  YAW_RATE: 45,
  CLIMB_SPEED: 3,
  MAX_SPEED: 12,
  /** Lo que tarda en quedarse quieto al final de un tramo. */
  SETTLE_SECONDS: 0.8,
  /** Un giro de hasta estos grados lo hace volando; uno mayor, quieto antes de seguir. */
  TURN_IN_FLIGHT: 20,
  /** Lo que tarda en afinar el rumbo al final de un giro. */
  TURN_EXTRA: 0.5,
  /** Lo que tarda en afinar la altura al final de una subida o bajada. */
  CLIMB_EXTRA: 1,
  /** Detenido en una foto: lo que espera a que la cámara la guarde antes de seguir. */
  CAMERA_DONE: 1,
  /** Más cerca que esto, el punto ya se dio por alcanzado (Control.ARRIVAL). */
  ARRIVAL: 0.8,

  /** Un tramo recto de `length` m a `speed` m/s, desde quieto hasta quieto. */
  straight(length, speed) {
    if (length <= 0) return 0;
    const a = MotionTimes.ACCELERATION;
    const v = Math.min(MotionTimes.MAX_SPEED, Math.max(0.3, speed));
    const v0 = Math.min(MotionTimes.START_SPEED, v);
    const up = (v * v - v0 * v0) / (2 * a);
    const down = (v * v) / (2 * a);
    let moving;
    if (length >= up + down) {
      moving = (v - v0) / a + v / a + (length - up - down) / v;
    } else {
      const peak = Math.sqrt((2 * a * length + v0 * v0) / 2);
      moving = (peak - v0) / a + peak / a;
    }
    return moving + MotionTimes.settle(v);
  },

  /** Lo que tarda en quedarse quieto al final de un tramo a `speed` m/s: casi nada si va lento. */
  settle: (speed) => MotionTimes.SETTLE_SECONDS * Math.min(1, Math.max(0, (speed - 2) / 2)),

  /** Cuándo pasa por `distance` m de un tramo recto de `length` m a `speed` m/s que empieza quieto. */
  timeAt(distance, length, speed) {
    if (length <= 0) return 0;
    const a = MotionTimes.ACCELERATION;
    const v = Math.min(MotionTimes.MAX_SPEED, Math.max(0.3, speed));
    const v0 = Math.min(MotionTimes.START_SPEED, v);
    const peak = length >= (2 * v * v - v0 * v0) / (2 * a) ? v : Math.sqrt((2 * a * length + v0 * v0) / 2);
    const up = (peak * peak - v0 * v0) / (2 * a);
    const down = length - (peak * peak) / (2 * a);
    const d = Math.min(length, Math.max(0, distance));
    if (d <= up) return (Math.sqrt(v0 * v0 + 2 * a * d) - v0) / a;
    if (d <= down) return (peak - v0) / a + (d - up) / peak;
    return (peak - v0) / a + (down - up) / peak + (peak - Math.sqrt(Math.max(0, peak * peak - 2 * a * (d - down)))) / a;
  },

  /**
   * Dónde va y a qué velocidad a los `time` segundos de un tramo recto de `length` m a `speed` m/s
   * que empieza y acaba quieto (como `straight`): [metros desde el inicio, m/s].
   */
  along(time, length, speed) {
    if (length <= 0) return [0, 0];
    const a = MotionTimes.ACCELERATION;
    const v = Math.min(MotionTimes.MAX_SPEED, Math.max(0.3, speed));
    const v0 = Math.min(MotionTimes.START_SPEED, v);
    const peak = length >= (2 * v * v - v0 * v0) / (2 * a) ? v : Math.sqrt((2 * a * length + v0 * v0) / 2);
    const up = (peak * peak - v0 * v0) / (2 * a);
    const down = length - (peak * peak) / (2 * a);
    const accelerating = (peak - v0) / a;
    const braking = accelerating + (down - up) / peak;
    const t = Math.max(0, time);
    if (t <= accelerating) return [v0 * t + (a * t * t) / 2, v0 + a * t];
    if (t <= braking) return [up + peak * (t - accelerating), peak];
    if (t <= braking + peak / a) {
      const s = t - braking;
      return [down + peak * s - (a * s * s) / 2, peak - a * s];
    }
    return [length, 0];
  },

  /** Girar `degrees` grados quieto (los giros pequeños los hace volando: 0). */
  turn: (degrees) => (Math.abs(degrees) <= MotionTimes.TURN_IN_FLIGHT ? 0 : Math.abs(degrees) / MotionTimes.YAW_RATE + MotionTimes.TURN_EXTRA),

  /** Subir (o bajar) `meters` m quieto. */
  climb: (meters) => (Math.abs(meters) < 0.4 ? 0 : Math.abs(meters) / MotionTimes.CLIMB_SPEED + MotionTimes.CLIMB_EXTRA),

  // ---- Lo que vuela DJI, no el piloto automático ----
  // Medido en los registros de vuelos reales (2026-10-30 y la misión "Efrain" del 2026-11-03,
  // batería estándar): el despegue, el regreso a casa y el aterrizaje.

  /** El despegue automático de DJI hasta `TAKEOFF_ALTITUDE` m (3 s) y tomar el control (1 s). */
  TAKEOFF: 4,
  /** Hasta dónde sube el despegue automático de DJI (m); de ahí sube el piloto automático. */
  TAKEOFF_ALTITUDE: 1.2,
  /** Soltar el control al terminar, hasta que DJI empieza a regresar o a aterrizar. */
  RELEASE: 2,
  /** El regreso de DJI: antes de salir gira quieto hacia casa. */
  RTH_TURN: 3,
  /** El regreso de DJI sube al menos hasta aquí (la altura mínima de regreso de DJI; el 2026-11-03 subió de 15 a 20.9 m). */
  RTH_ALTITUDE: 20,
  /** Más cerca de casa que esto, suponemos que DJI ya no gira ni sube: solo aterriza (sin medir). */
  RTH_NEAR: 5,
  /** El regreso de DJI arranca desde quieto y acelera y frena más suave que el piloto automático (m/s²). */
  RTH_ACCELERATION: 1,
  /** Al llegar sobre casa, gira y se acomoda antes de bajar. */
  LANDING_ALIGN: 3,
  /** El aterrizaje de DJI baja a unos 1.5 m/s (en promedio) hasta `LANDING_SLOW_HEIGHT` m… */
  LANDING_SPEED: 1.5,
  LANDING_SLOW_HEIGHT: 3,
  /** …y los últimos metros los baja despacio, revisando el suelo (14 a 20 s en los vuelos medidos). */
  LANDING_SLOW_SECONDS: 17,

  /** El regreso de DJI en línea recta: `length` m a `speed` m/s, desde quieto hasta quieto. */
  rthFlight(length, speed) {
    if (length <= 0) return 0;
    const a = MotionTimes.RTH_ACCELERATION;
    const v = Math.min(MotionTimes.MAX_SPEED, Math.max(0.3, speed));
    return length >= (v * v) / a ? length / v + v / a : 2 * Math.sqrt(length / a);
  },

  /**
   * El regreso a casa de DJI desde `length` m y `altitude` m: suelta el control, gira hacia casa
   * y vuelve mientras sube a su altura de regreso (sin el aterrizaje, que es `landing`).
   */
  goHome(length, altitude, speed) {
    if (length < MotionTimes.RTH_NEAR) return MotionTimes.RELEASE;
    return (
      MotionTimes.RELEASE +
      MotionTimes.RTH_TURN +
      Math.max(MotionTimes.rthFlight(length, speed), MotionTimes.climb(Math.max(0, MotionTimes.RTH_ALTITUDE - altitude)))
    );
  },

  /** La altura sobre casa al terminar `goHome`. */
  homeAltitude: (length, altitude) => (length < MotionTimes.RTH_NEAR ? altitude : Math.max(altitude, MotionTimes.RTH_ALTITUDE)),

  /** El aterrizaje automático de DJI desde `height` m hasta que paran los motores. */
  landing(height) {
    if (height <= 0) return 0;
    return (
      Math.max(0, height - MotionTimes.LANDING_SLOW_HEIGHT) / MotionTimes.LANDING_SPEED +
      MotionTimes.LANDING_SLOW_SECONDS * Math.min(1, height / MotionTimes.LANDING_SLOW_HEIGHT)
    );
  },
};

/** Diferencia más corta entre dos rumbos, de -180 a 180. */
const angleDifference = (from, to) => {
  let d = Geo.normalize(to) - Geo.normalize(from);
  if (d > 180) d -= 360;
  if (d < -180) d += 360;
  return d;
};

/** Proyección plana alrededor de un origen: x hacia el este, y hacia el norte. */
export function projection(origin) {
  const [lat0, lon0] = origin;
  const mLat = METERS_PER_DEG;
  const mLon = METERS_PER_DEG * Math.cos(rad(lat0));
  return {
    toLocal: ([lat, lon]) => ({ x: (lon - lon0) * mLon, y: (lat - lat0) * mLat }),
    toGeo: ({ x, y }) => [lat0 + y / mLat, lon0 + x / mLon],
  };
}

export const Geo = {
  distance(a, b) {
    const dLat = rad(b[0] - a[0]);
    const dLon = rad(b[1] - a[1]);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLon / 2) ** 2;
    return 2 * EARTH_RADIUS * Math.asin(Math.sqrt(Math.min(1, Math.max(0, h))));
  },

  /** Rumbo de a hacia b, 0 = norte, sentido horario. */
  bearing(a, b) {
    const v = projection(a).toLocal(b);
    return Geo.normalize(deg(Math.atan2(v.x, v.y)));
  },

  normalize: (d) => ((d % 360) + 360) % 360,

  centroid(points) {
    const n = points.length;
    return [points.reduce((s, p) => s + p[0], 0) / n, points.reduce((s, p) => s + p[1], 0) / n];
  },

  /** Área del polígono en m². */
  area(polygon) {
    if (polygon.length < 3) return 0;
    const pr = projection(Geo.centroid(polygon));
    const v = polygon.map(pr.toLocal);
    let sum = 0;
    for (let i = 0; i < v.length; i++) {
      const a = v[i];
      const b = v[(i + 1) % v.length];
      sum += a.x * b.y - b.x * a.y;
    }
    return Math.abs(sum) / 2;
  },

  /** Mueve los puntos como un bloque, de `from` a `to`, sin deformarlos. */
  translate(points, from, to) {
    const a = projection(from);
    const b = projection(to);
    return points.map((p) => b.toGeo(a.toLocal(p)));
  },

  pathLength(path) {
    let total = 0;
    for (let i = 1; i < path.length; i++) total += Geo.distance(path[i - 1], path[i]);
    return total;
  },

  /** Agrega el punto entre los dos vértices donde menos alarga el perímetro, para no cruzar el área. */
  insertIntoPolygon(polygon, point) {
    if (polygon.length < 3) return [...polygon, point];
    let best = 0;
    let bestCost = Infinity;
    polygon.forEach((a, i) => {
      const b = polygon[(i + 1) % polygon.length];
      const cost = Geo.distance(a, point) + Geo.distance(point, b) - Geo.distance(a, b);
      if (cost < bestCost) {
        bestCost = cost;
        best = i;
      }
    });
    const result = [...polygon];
    result.splice(best + 1, 0, point);
    return result;
  },
};

export const MapPlanner = {
  /** Más líneas que esto es un área demasiado grande para un vuelo: ni se dibuja la ruta ni se vuela. Igual que en Planner.kt. */
  MAX_LEGS: 400,

  /** Resolución en el suelo, en cm por píxel. */
  gsd: (camera, altitude) => (camera.sensorWidthMm * altitude * 100) / (camera.focalLengthMm * camera.imageWidthPx),

  /** Huella de una foto: [ancho perpendicular al vuelo, alto a lo largo del vuelo]. */
  footprint: (camera, altitude) => [
    (camera.sensorWidthMm * altitude) / camera.focalLengthMm,
    (camera.sensorHeightMm * altitude) / camera.focalLengthMm,
  ],

  /**
   * Ángulo entre el frente del dron (y de la cámara) y las líneas con rumbo `direction`: 0 = mira
   * hacia adelante, ±90 = de lado.
   */
  headingOffset(mission, direction) {
    switch (mission.heading) {
      case "left":
        return -90;
      case "right":
        return 90;
      case "custom":
        return mission.headingReference === "path" ? mission.headingAngle : mission.headingAngle - direction;
      default:
        return 0;
    }
  },

  /** Si el dron va de lado en las líneas con rumbo `direction`: la foto queda girada respecto a ellas. */
  sideways(mission, direction = mission.direction) {
    const offset = Math.abs(Geo.normalize(MapPlanner.headingOffset(mission, direction)) % 180);
    return offset > 45 && offset < 135;
  },

  /**
   * El traslape lateral y frontal (en %) con que de verdad salen las fotos de la primera pasada de
   * `plan`: con el dron de lado la foto va girada respecto a las líneas. Devuelve [lateral, frontal].
   */
  flownOverlap(mission, plan) {
    let [across, along] = MapPlanner.footprint(cameraFor(mission), captureDistance(mission));
    if (MapPlanner.sideways(mission)) [across, along] = [along, across];
    return [100 * (1 - plan.lineSpacing / across), 100 * (1 - plan.photoSpacing / along)];
  },

  /**
   * Separación entre líneas con rumbo `direction` y entre fotos. "El dron mira" no cambia las líneas
   * (se separan con la foto mirando hacia adelante), salvo con `headingSpacing`.
   */
  spacing(mission, direction) {
    if (mission.spacing === "distance") return { line: mission.sideDistance, photo: mission.frontDistance };
    let [footWidth, footHeight] = MapPlanner.footprint(cameraFor(mission), captureDistance(mission));
    // Separadas según el rumbo: con el dron de lado, el lado largo de la foto queda a lo largo de la línea.
    if (mission.headingSpacing === true && MapPlanner.sideways(mission, direction)) [footWidth, footHeight] = [footHeight, footWidth];
    return {
      line: Math.max(1, footWidth * (1 - mission.sideOverlap / 100)),
      photo: Math.max(0.5, footHeight * (1 - mission.frontOverlap / 100)),
    };
  },

  /**
   * Las pasadas del mapa: una, dos cruzadas, o la vertical y cuatro oblicuas. Cada una tiene líneas
   * con rumbo `direction`; en las oblicuas la cámara mira siempre a `facing`, inclinada `pitch`.
   */
  passes(mission) {
    if (mission.pattern === "grid") return [{ direction: mission.direction }, { direction: mission.direction + 90 }];
    if (mission.pattern !== "oblique") return [{ direction: mission.direction }];
    const pitch = MapPlanner.obliquePitch(mission);
    return [{ direction: mission.direction }].concat(
      [0, 1, 2, 3].map((k) => ({ direction: mission.direction, facing: Geo.normalize(mission.direction + 90 * k), pitch })),
    );
  },

  obliquePitch: (mission) => Math.min(-20, Math.max(-80, mission.obliquePitch ?? -45)),

  /**
   * Cuánto se corre una pasada oblicua hacia atrás para que la cámara, inclinada `pitch`, mire al
   * área desde `altitude` metros: lo que hay entre el dron y donde apunta en el suelo.
   */
  obliqueShift: (altitude, pitch) => altitude / Math.tan(rad(Math.abs(pitch))),

  /**
   * Separación de una pasada oblicua: entre líneas, con la huella vista de lejos (más ancha que
   * mirando abajo); entre fotos, la misma de la pasada vertical (`nadir`).
   */
  obliqueSpacing(mission, pass, nadir) {
    if (mission.spacing === "distance") return nadir;
    const slant = captureDistance(mission) / Math.sin(rad(Math.abs(pass.pitch ?? -90)));
    const [footWidth, footHeight] = MapPlanner.footprint(cameraFor(mission), slant);
    // Mirando de lado respecto a las líneas, el lado corto de la foto queda entre una línea y otra.
    const offset = Geo.normalize((pass.facing ?? pass.direction) - pass.direction) % 180;
    const across = offset > 45 && offset < 135 ? footHeight : footWidth;
    return { line: Math.max(1, across * (1 - mission.sideOverlap / 100)), photo: nadir.photo };
  },

  /** El área corrida `meters` metros hacia el rumbo `bearing`. */
  shifted(boundary, bearing, meters) {
    if (boundary.length === 0) return boundary;
    const pr = projection(Geo.centroid(boundary));
    const dx = Math.sin(rad(bearing)) * meters;
    const dy = Math.cos(rad(bearing)) * meters;
    return boundary.map((p) => {
      const v = pr.toLocal(p);
      return pr.toGeo({ x: v.x + dx, y: v.y + dy });
    });
  },

  /** `from`: de dónde viene el dron (despegue o fin del componente anterior), para empezar cerca. */
  plan(mission, from = null) {
    const camera = cameraFor(mission);
    let photos = mission.captureMode === "photo";
    const passes = MapPlanner.passes(mission);
    const nadir = MapPlanner.spacing(mission, mission.direction);
    const spacings = passes.map((pass) =>
      pass.facing === undefined ? MapPlanner.spacing(mission, pass.direction) : MapPlanner.obliqueSpacing(mission, pass, nadir),
    );
    const crossings = photos && mission.pattern === "grid" && mission.gridPhotos === true;
    // Con las fotos en los cruces, cada tramo entre cruces se parte en partes iguales: al menos en
    // dos (una foto a la mitad) y en más si el traslape frontal lo pide.
    const divisions = crossings ? spacings.map((sp, p) => MapPlanner.crossingDivisions(spacings[1 - p].line, sp.photo)) : [];
    const photoSpacing = crossings
      ? Math.min(...spacings.map((sp, p) => spacings[1 - p].line / divisions[p]))
      : Math.min(...spacings.map((sp) => sp.photo));
    // La cámara no puede tomar fotos más seguidas que el tiempo mínimo entre fotos: se vuela más
    // lento y, si ni así alcanza, se detiene en cada foto.
    const interval = captureInterval(mission);
    const cameraStops = photos && PhotoPace.mustStop(photoSpacing, interval);
    const speed = photos ? PhotoPace.speed(mission.maxSpeed, photoSpacing, interval) : mission.maxSpeed;
    // Las fotos en los cruces van siempre por distancia.
    let byTime = photos && mission.capturePriority === "time" && !cameraStops && !crossings;

    let legs = [];
    let positions = 0;
    // Las líneas enteras de cada pasada, por si hay que cortarlas (zonas excluidas).
    const uncut = [];
    if (mission.boundary.length >= 3) {
      const byPass = [];
      passes.forEach((it, pass) => {
        // Las pasadas oblicuas se corren hacia atrás para que la cámara mire al área.
        const oblique = it.facing !== undefined;
        const aim = RoofAltitude.of(mission) === null ? mission.altitude : captureDistance(mission);
        const area = oblique ? MapPlanner.shifted(mission.boundary, it.facing, -MapPlanner.obliqueShift(aim, it.pitch)) : mission.boundary;
        let passLegs = MapPlanner.gridLegs(area, it.direction, spacings[pass].line);
        if (oblique) passLegs = passLegs.map((leg) => ({ ...leg, heading: it.facing, gimbalPitch: it.pitch }));
        uncut.push(passLegs);
        // La primera pasada empieza donde se puso el inicio (o lo más cerca de donde viene el dron);
        // las demás, cerca de donde acabó la anterior.
        const near = pass === 0 ? (mission.start ?? from) : legs.at(-1)?.end;
        if (near) passLegs = startNearest(near, passLegs);
        positions += passLegs.reduce((sum, leg) => sum + Math.floor(Geo.distance(leg.start, leg.end) / spacings[pass].photo) + 1, 0);
        legs = legs.concat(passLegs);
        byPass.push(passLegs);
      });
      if (crossings && legs.length <= MapPlanner.MAX_LEGS) {
        legs = MapPlanner.crossingPhotos(
          mission.boundary,
          passes.map((it) => it.direction),
          spacings.map((sp) => sp.line),
          divisions,
          byPass[0],
          byPass[1],
        );
        positions = legs.reduce((sum, leg) => sum + (leg.photos?.length ?? 0), 0);
      }
    }
    // Un área enorme (casi siempre, marcada con el mapa muy alejado): sin fotos, que serían millones
    // y congelarían la página.
    const tooLarge = legs.length > MapPlanner.MAX_LEGS;
    if (tooLarge) photos = false;
    // Con prioridad por tiempo, el dron arranca antes del área para llegar a velocidad.
    let runUp = byTime ? Math.max(3, speed * 2) : 0;
    if (runUp > 0) legs = legs.map((leg) => extendLeg(leg, runUp));
    // Si la ruta toca una zona excluida, las líneas se cortan y se ordenan de nuevo, con las fotos
    // por distancia. Si no toca ninguna, el mapa queda como si no hubiera zonas.
    const cut = !tooLarge && Exclusions.touched(mission, mapPath(legs));
    let unreached = 0;
    if (cut) {
      const grid = crossings ? { directions: passes.map((it) => it.direction), lines: spacings.map((sp) => sp.line), divisions } : null;
      ({ legs, unreached } = Exclusions.cutLegs(mission, uncut, passes, photos ? photoSpacing : null, grid, from));
      positions = legs.length;
      byTime = false;
      runUp = 0;
    }
    const path = mapPath(legs);
    const length = Geo.pathLength(path);
    // AEB solo por distancia (la cámara se pone en AEB así).
    const byDistance = photos && (mission.capturePriority !== "time" || crossings);
    // Cortado con prioridad por tiempo, las fotos van por distancia pero sin AEB ni frenar.
    const captureSpeed = cameraStops ? 0 : byDistance ? mission.captureSpeed : null;
    const draft = {
      legs,
      path,
      lineSpacing: spacings[0].line,
      photoSpacing,
      speed,
      positions: photos ? positions : 0,
      photoCount: 0,
      lengthMeters: length,
      durationSeconds: 0,
      gsdCmPerPx: MapPlanner.gsd(camera, captureDistance(mission)),
      areaHectares: Exclusions.freeArea(mission) / 10000,
      runUp,
      byTime,
      captureSpeed,
      cameraStops,
      // Más de MAX_LEGS líneas: demasiado grande para un vuelo, sin fotos calculadas.
      tooLarge,
      // Si alguna zona excluida corta las líneas, y cuántos pedazos de línea no se vuelan por quedar
      // encerrados entre zonas.
      cut,
      unreached,
    };
    // Las fotos que de verdad toma el piloto automático en cada tramo.
    if (photos) positions = legs.reduce((sum, leg) => sum + MapPlanner.photoDistances(draft, leg).length, 0);
    draft.positions = photos ? positions : 0;
    // Llega mirando hacia donde vuela desde `from`.
    const arrival = from && legs.length && Geo.distance(from, legs[0].start) > 1 ? Geo.bearing(from, legs[0].start) : null;
    const timing = MapPlanner.timing(mission, draft, arrival);
    return {
      ...draft,
      photoCount: photos ? positions * (byDistance ? shotsOf(mission.photoType) : 1) : 0,
      durationSeconds: timing.segments.reduce((a, b) => a + b, 0),
      // Segundos de cada parte de `path` (tramo, cambio de línea, tramo…) como los vuela el piloto.
      segmentSeconds: timing.segments,
      // Cuándo toma cada foto, en segundos desde que empieza el mapa, en el orden de PhotoPoints.
      photoSeconds: timing.photos,
      // Los segundos que gira quieto antes de cada tramo (incluidos en segmentSeconds).
      turnSeconds: timing.turns,
    };
  },

  /**
   * Hacia dónde mira el dron en cada tramo de `legs`, según "El dron mira": hacia adelante gira en
   * cada línea; a un lado o con otro ángulo no gira entre líneas, con el rumbo medido desde la
   * primera línea de la pasada (o desde el norte). Con patrón cruzado gira una vez, al empezar la
   * segunda pasada. Los tramos oblicuos traen su propio rumbo.
   */
  headings(mission, legs) {
    const firstLine = new Map();
    return legs.map((leg) => {
      const bearing = Geo.bearing(leg.start, leg.end);
      // Con patrón cruzado, los tramos de la segunda pasada van a 90° de la dirección.
      const off = Math.abs(angleDifference(bearing % 180, mission.direction % 180));
      const secondPass = Math.min(off, 180 - off) > 45;
      if (leg.heading !== null && leg.heading !== undefined) return leg.heading;
      if (!firstLine.has(secondPass)) firstLine.set(secondPass, bearing);
      return mapHeading(mission, bearing, firstLine.get(secondPass));
    });
  },

  /** Dónde toma las fotos el piloto automático en `leg`, en metros desde su inicio. */
  photoDistances(plan, leg) {
    if (!plan.positions) return [];
    const length = Geo.distance(leg.start, leg.end);
    if (leg.photos) return leg.photos.map((f) => f * length);
    const count = Math.floor((length - 2 * plan.runUp) / plan.photoSpacing) + 1;
    return Array.from({ length: Math.max(0, count) }, (_, k) => plan.runUp + k * plan.photoSpacing);
  },

  /**
   * Cuánto tarda el mapa, como lo vuela el piloto automático (FlightCompiler.mapSteps): cada tramo
   * arranca y frena; antes de cada uno gira quieto hacia su rumbo (de lado a lado de una línea a la
   * siguiente da media vuelta) y vuela el cambio de línea a la velocidad máxima; deteniéndose en las
   * fotos, entre una y otra pasa al menos el tiempo mínimo de la cámara. `arrival`: el rumbo con el
   * que llega al primer tramo (null = ya mirando hacia él). Devuelve {segments, photos, turns}: los
   * segundos de cada parte de `path`, cuándo toma cada foto y cuánto gira quieto antes de cada tramo.
   * Si para llegar a un tramo rodea una zona, ese giro ya va en el propio tramo (como en el primero).
   */
  timing(mission, plan, arrival) {
    const segments = [];
    const photos = [];
    const turns = [];
    let clock = 0;
    let heading = arrival;
    const interval = captureInterval(mission);
    const stops = plan.captureSpeed === 0;
    const headings = MapPlanner.headings(mission, plan.legs);
    plan.legs.forEach((leg, i) => {
      const legHeading = headings[i];
      // Rodeando una zona: trozo a trozo, girando quieto hacia donde vuela en cada esquina.
      const around = leg.via?.length ? [plan.legs[i - 1].end, ...leg.via, leg.start] : [];
      for (let k = 1; k < around.length; k++) {
        const gap = Geo.distance(around[k - 1], around[k]);
        let hop = 0;
        if (gap > MotionTimes.ARRIVAL) {
          const bearing = Geo.bearing(around[k - 1], around[k]);
          hop = (heading === null || heading === undefined ? 0 : MotionTimes.turn(angleDifference(heading, bearing))) + MotionTimes.straight(gap, mission.maxSpeed);
          heading = bearing;
        }
        segments.push(hop);
        clock += hop;
      }
      let seconds = heading === null || heading === undefined ? 0 : MotionTimes.turn(angleDifference(heading, legHeading));
      turns.push(seconds);
      heading = legHeading;
      if (i > 0 && !around.length) {
        const gap = Geo.distance(plan.legs[i - 1].end, leg.start);
        if (gap > MotionTimes.ARRIVAL) seconds += MotionTimes.straight(gap, mission.maxSpeed);
        segments.push(seconds);
        clock += seconds;
        seconds = 0;
      }
      const length = Geo.distance(leg.start, leg.end);
      const distances = MapPlanner.photoDistances(plan, leg);
      if (stops && distances.length) {
        // De foto en foto: frena, dispara cuando la cámara puede, espera a que guarde y sigue.
        let previous = 0;
        distances.forEach((d, k) => {
          const hop = d - previous > MotionTimes.ARRIVAL ? MotionTimes.straight(d - previous, plan.speed) : 0;
          seconds += k === 0 ? hop : Math.max(interval, hop + MotionTimes.CAMERA_DONE);
          photos.push(clock + seconds);
          previous = d;
        });
        seconds += MotionTimes.CAMERA_DONE;
        if (length - previous > MotionTimes.ARRIVAL) seconds += MotionTimes.straight(length - previous, plan.speed);
      } else {
        // Sin detenerse: con velocidad al pasar por cada foto, frena y vuelve a acelerar en cada una.
        const slow = PhotoPace.stopSeconds(plan.speed, plan.captureSpeed, plan.photoSpacing, interval);
        distances.forEach((d, k) => photos.push(clock + seconds + MotionTimes.timeAt(d, length, plan.speed) + k * slow));
        seconds += MotionTimes.straight(length, plan.speed) + distances.length * slow;
      }
      segments.push(seconds);
      clock += seconds;
    });
    return { segments, photos, turns };
  },

  /** Rumbo del lado más largo (0 a 179°): volar paralelo a él da menos líneas y giros. */
  longestEdgeDirection(boundary) {
    if (boundary.length < 2) return null;
    let best = 0;
    let bestLength = -1;
    boundary.forEach((a, i) => {
      const d = Geo.distance(a, boundary[(i + 1) % boundary.length]);
      if (d > bestLength) {
        bestLength = d;
        best = i;
      }
    });
    return Math.round(Geo.bearing(boundary[best], boundary[(best + 1) % boundary.length])) % 180;
  },

  /** Líneas paralelas con rumbo `direction`, separadas `spacing` m, recortadas al área y en sentidos alternos. */
  gridLegs(boundary, direction, spacing) {
    const pr = projection(Geo.centroid(boundary));
    const polygon = boundary.map(pr.toLocal);
    const t = rad(direction);
    const along = { x: Math.sin(t), y: Math.cos(t) };
    const across = { x: Math.cos(t), y: -Math.sin(t) };
    const dot = (a, b) => a.x * b.x + a.y * b.y;

    const [firstOffset, lineCount] = lineLayout(polygon, across, spacing);

    const legs = [];
    for (let i = 0; i < lineCount; i++) {
      const c = firstOffset + i * spacing;
      const hits = [];
      for (let j = 0; j < polygon.length; j++) {
        const a = polygon[j];
        const b = polygon[(j + 1) % polygon.length];
        const sa = dot(a, across) - c;
        const sb = dot(b, across) - c;
        if (sa < 0 !== sb < 0) {
          const k = sa / (sa - sb);
          hits.push(dot({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k }, along));
        }
      }
      if (hits.length < 2) continue;
      hits.sort((p, q) => p - q);
      let from = hits[0];
      let to = hits[hits.length - 1];
      if (legs.length % 2 === 1) [from, to] = [to, from];
      const base = { x: across.x * c, y: across.y * c };
      const at = (s) => pr.toGeo({ x: base.x + along.x * s, y: base.y + along.y * s });
      legs.push({ start: at(from), end: at(to) });
    }
    return legs;
  },

  /**
   * En cuántas partes se divide el tramo entre dos cruces (`crossing` m, la separación de las
   * líneas de la otra pasada) para que entre foto y foto no haya más de `photo` m: al menos dos.
   */
  crossingDivisions: (crossing, photo) => Math.max(2, Math.ceil(crossing / photo - 1e-9)),

  /**
   * Fotos en los cruces del patrón cruzado: cada línea de una pasada toma una foto donde la cruza
   * cada línea de la otra y `divisions` - 1 más repartidas entre cruce y cruce (y siguiendo igual
   * hasta los bordes). La segunda pasada no repite los cruces que ya fotografió la primera, así no
   * quedan dos fotos en el mismo sitio. Cada tramo lleva `photos`: dónde toma cada foto, en orden y
   * como fracción del tramo (0 = start, 1 = end).
   *
   * `directions`, `lines` y `divisions`: el rumbo, la separación entre líneas y las partes entre
   * cruces de cada pasada; `first` y `second`, los tramos de cada una ya ordenados.
   */
  crossingPhotos(boundary, directions, lines, divisions, first, second) {
    const pr = projection(Geo.centroid(boundary));
    const polygon = boundary.map(pr.toLocal);
    const dot = (a, b) => a.x * b.x + a.y * b.y;
    const alongs = directions.map((d) => ({ x: Math.sin(rad(d)), y: Math.cos(rad(d)) }));
    const acrosses = directions.map((d) => ({ x: Math.cos(rad(d)), y: -Math.sin(rad(d)) }));
    const firsts = directions.map((d, i) => lineLayout(polygon, acrosses[i], lines[i])[0]);
    // Los cruces que fotografía la primera pasada: por línea, de qué foto a qué foto (contadas
    // desde la primera línea de la otra pasada) en cada pedazo de la línea.
    const shot = new Map();

    const photos = (pass, leg) => {
      const other = 1 - pass;
      const a = pr.toLocal(leg.start);
      const b = pr.toLocal(leg.end);
      // A lo largo de esta línea, las de la otra pasada están en first + j·separación (en su eje).
      const sign = dot(alongs[pass], acrosses[other]);
      const step = lines[other] / divisions[pass];
      const ua = dot(a, alongs[pass]);
      const va = ua * sign;
      const vb = dot(b, alongs[pass]) * sign;
      const from = Math.ceil((Math.min(va, vb) - firsts[other]) / step - 1e-6);
      const to = Math.floor((Math.max(va, vb) - firsts[other]) / step + 1e-6);
      const line = Math.round((dot(a, acrosses[pass]) - firsts[pass]) / lines[pass]);
      const length = Math.hypot(b.x - a.x, b.y - a.y);
      const fractions = [];
      for (let k = from; k <= to; k++) {
        if (pass === 1 && k % divisions[1] === 0) {
          // Un cruce con la línea k / divisiones de la primera pasada: si ya tiene foto, no se repite.
          const crossing = line * divisions[0];
          if (shot.get(k / divisions[1])?.some((range) => crossing >= range[0] && crossing <= range[1])) continue;
        }
        const u = (firsts[other] + k * step) / sign;
        fractions.push(length > 0 ? Math.min(1, Math.abs(u - ua) / length) : 0);
      }
      if (pass === 0) shot.set(line, [...(shot.get(line) ?? []), [from, to]]);
      return { ...leg, photos: fractions.sort((p, q) => p - q) };
    };

    return first.map((leg) => photos(0, leg)).concat(second.map((leg) => photos(1, leg)));
  },
};

/**
 * Hacia dónde mira el dron en un tramo del mapa con rumbo `legBearing`, según "El dron mira": solo
 * hacia adelante sigue el tramo; los demás se miden desde `firstLine`, el rumbo de la primera línea
 * de la pasada, y no giran entre líneas (FlightCompiler.mapHeading).
 */
export function mapHeading(mission, legBearing, firstLine) {
  switch (mission.heading) {
    case "left":
      return Geo.normalize(firstLine - 90);
    case "right":
      return Geo.normalize(firstLine + 90);
    case "custom":
      return Geo.normalize(mission.headingReference === "path" ? firstLine + mission.headingAngle : mission.headingAngle);
    default:
      return Geo.normalize(legBearing);
  }
}

/** Las líneas que cruzan el área (de lado a lado según `across`): [la primera, cuántas], centradas en su ancho. */
function lineLayout(polygon, across, spacing) {
  const offsets = polygon.map((p) => p.x * across.x + p.y * across.y);
  const minOffset = Math.min(...offsets);
  const maxOffset = Math.max(...offsets);
  const lineCount = Math.max(1, Math.ceil((maxOffset - minOffset) / spacing));
  // Centra las líneas dentro del ancho del área.
  return [minOffset + (maxOffset - minOffset - (lineCount - 1) * spacing) / 2, lineCount];
}

/**
 * Ordena los tramos para empezar en la esquina más cercana a `point`: la cuadrícula puede
 * recorrerse al derecho o al revés, y cada tramo en un sentido u otro.
 */
function startNearest(point, legs) {
  if (legs.length === 0) return legs;
  const flipped = legs.map((leg) => ({ ...leg, start: leg.end, end: leg.start }));
  const options = [legs, flipped, [...legs].reverse(), [...flipped].reverse()];
  return options.reduce((best, option) =>
    Geo.distance(point, option[0].start) < Geo.distance(point, best[0].start) ? option : best,
  );
}

/** El camino de los tramos de un mapa: cada uno con lo que rodea para llegar a él (`via`). */
const mapPath = (legs) => legs.flatMap((leg) => [...(leg.via ?? []), leg.start, leg.end]);

/** Alarga un tramo `meters` metros por cada extremo. */
function extendLeg(leg, meters) {
  const pr = projection(leg.start);
  const a = pr.toLocal(leg.start);
  const b = pr.toLocal(leg.end);
  const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const ux = (b.x - a.x) / length;
  const uy = (b.y - a.y) / length;
  return {
    ...leg,
    start: pr.toGeo({ x: a.x - ux * meters, y: a.y - uy * meters }),
    end: pr.toGeo({ x: b.x + ux * meters, y: b.y + uy * meters }),
  };
}

// ---- Corredor ----

/** Una esquina por fuera que haría una punta más larga que esto (en veces la distancia) se corta. */
const MITER_LIMIT = 2;
/** Puntos más cerca que esto (m) cuentan como uno. */
const SAME_POINT = 0.5;

const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y });
const add = (a, b) => ({ x: a.x + b.x, y: a.y + b.y });
const scale = (a, k) => ({ x: a.x * k, y: a.y * k });
const dotV = (a, b) => a.x * b.x + a.y * b.y;
const cross = (a, b) => a.x * b.y - a.y * b.x;
const lengthV = (a) => Math.hypot(a.x, a.y);

function dedupe(points) {
  const out = [];
  for (const p of points) if (!out.length || lengthV(sub(p, out.at(-1))) >= SAME_POINT) out.push(p);
  return out;
}

/** Dónde se unen dos tramos corridos: en la esquina donde se cruzan, o cortada si haría mucha punta. */
function joinEdges(a, b, d) {
  const turn = cross(a.dir, b.dir);
  const cos = dotV(a.dir, b.dir);
  if (Math.abs(turn) < 1e-9) return cos > 0 ? [a.end] : [a.end, b.start];
  // Gira a la derecha (turn < 0) con la línea a la derecha (d > 0): esa esquina queda por dentro.
  const inside = turn < 0 === d > 0;
  if (!inside && 1 / Math.sqrt((1 + cos) / 2) > MITER_LIMIT) return [a.end, b.start];
  const t = cross(sub(b.start, a.start), b.dir) / turn;
  return [add(a.start, scale(a.dir, t))];
}

/** Las pasadas de un corredor, igual que CorridorPlanner en Kotlin. */
export const CorridorPlanner = {
  /** Separación entre pasadas y entre fotos; el dron mira hacia donde vuela. */
  spacing(c) {
    const [footWidth, footHeight] = MapPlanner.footprint(cameraFor(c), captureDistance(c));
    return {
      line: Math.max(1, footWidth * (1 - c.sideOverlap / 100)),
      photo: Math.max(0.5, footHeight * (1 - c.frontOverlap / 100)),
    };
  },

  /** Cuántas pasadas cubren `width` metros con pasadas cada `line` metros (como las líneas de un mapa). */
  passCount: (width, line) => Math.max(1, Math.ceil(width / line - 1e-9)),

  /**
   * La línea `points` (en metros) corrida `d` metros a la derecha según el sentido en que va
   * (negativo: a la izquierda). Por fuera de una curva cerrada corta la esquina; por dentro, los
   * tramos que quedarían al revés se quitan para no hacer un rizo.
   */
  offset(points, d) {
    const line = dedupe(points);
    if (line.length < 2 || Math.abs(d) < 1e-9) return line;
    const edges = [];
    for (let i = 1; i < line.length; i++) {
      const v = sub(line[i], line[i - 1]);
      const dir = scale(v, 1 / lengthV(v));
      const normal = { x: dir.y, y: -dir.x };
      edges.push({ start: add(line[i - 1], scale(normal, d)), end: add(line[i], scale(normal, d)), dir });
    }
    for (;;) {
      const joins = edges.slice(0, -1).map((edge, i) => joinEdges(edge, edges[i + 1], d));
      const entries = edges.map((edge, i) => (i === 0 ? edge.start : joins[i - 1].at(-1)));
      const exits = edges.map((edge, i) => (i === edges.length - 1 ? edge.end : joins[i][0]));
      const reversed = edges.findIndex((edge, i) => dotV(sub(exits[i], entries[i]), edge.dir) < 0);
      if (reversed < 0 || edges.length === 1) return dedupe([entries[0], ...joins.flat(), exits.at(-1)]);
      edges.splice(reversed, 1);
    }
  },

  /** `from`: de dónde viene el dron, para empezar en el extremo más cercano. */
  plan(c, from = null) {
    if (c.path.length < 2) return null;
    const pr = projection(Geo.centroid(c.path));
    const center = dedupe(c.path.map(pr.toLocal));
    if (center.length < 2) return null;
    const photos = c.captureMode === "photo";
    const spacing = CorridorPlanner.spacing(c);
    // La cámara no puede tomar fotos más seguidas que el tiempo mínimo entre fotos: se vuela más
    // lento y, si ni así alcanza, se detiene en cada foto.
    const interval = captureInterval(c);
    const cameraStops = photos && PhotoPace.mustStop(spacing.photo, interval);
    const speed = photos ? PhotoPace.speed(c.maxSpeed, spacing.photo, interval) : c.maxSpeed;
    const count = CorridorPlanner.passCount(c.width, spacing.line);
    let passes = [];
    for (let i = 0; i < count; i++) {
      // De izquierda a derecha, en sentidos alternos.
      const line = CorridorPlanner.offset(center, (i - (count - 1) / 2) * spacing.line);
      passes.push((i % 2 === 0 ? line : [...line].reverse()).map(pr.toGeo));
    }
    if (from) {
      const flipped = passes.map((pass) => [...pass].reverse());
      const options = [passes, flipped, [...passes].reverse(), [...flipped].reverse()];
      passes = options.reduce((best, option) => (Geo.distance(from, option[0][0]) < Geo.distance(from, best[0][0]) ? option : best));
    }
    const positions = passes.reduce((sum, pass) => sum + Math.floor(Geo.pathLength(pass) / spacing.photo + 1e-9) + 1, 0);
    const path = passes.flat();
    const length = Geo.pathLength(path);
    const captureSpeed = cameraStops ? 0 : photos ? c.captureSpeed : null;
    // Llega mirando hacia donde vuela desde `from`.
    const arrival = from && Geo.distance(from, passes[0][0]) > 1 ? Geo.bearing(from, passes[0][0]) : null;
    const segments = CorridorPlanner.timing(c, passes, speed, photos ? spacing.photo : null, captureSpeed, interval, arrival);
    return {
      passes,
      path,
      lineSpacing: spacing.line,
      photoSpacing: spacing.photo,
      speed,
      positions: photos ? positions : 0,
      photoCount: photos ? positions * shotsOf(c.photoType) : 0,
      lengthMeters: length,
      durationSeconds: segments.reduce((a, b) => a + b, 0),
      gsdCmPerPx: MapPlanner.gsd(cameraFor(c), captureDistance(c)),
      centerMeters: Geo.pathLength(c.path),
      captureSpeed,
      cameraStops,
      // Segundos de cada parte de `path` (cada tramo de una pasada y cada cambio de pasada) como los
      // vuela el piloto automático.
      segmentSeconds: segments,
    };
  },

  /**
   * Las fotos de un tramo que va de `start` a `end` metros desde el inicio de su pasada, una cada
   * `spacing` m contados desde ese inicio, en metros desde el inicio del tramo. Una foto justo en
   * la esquina va en el tramo que empieza ahí, salvo al final de la pasada (`last`). Igual que en
   * Corridor.kt y en el piloto automático del teléfono.
   */
  segmentPhotos(start, end, spacing, last) {
    const first = Math.ceil(start / spacing - 1e-9);
    const final = last ? Math.floor(end / spacing + 1e-9) : Math.ceil(end / spacing - 1e-9) - 1;
    const out = [];
    for (let k = first; k <= final; k++) out.push(k * spacing - start);
    return out;
  },

  /**
   * Cuánto tarda cada parte del recorrido, como lo vuela el piloto automático del teléfono
   * (FlightCompiler.corridorSteps): cada tramo de una pasada arranca y frena, mirando hacia donde
   * va (si cambia de rumbo, gira quieto antes); de una pasada a la siguiente va de lado a la
   * velocidad máxima, ya mirando hacia donde sigue. Las fotos, como en el mapa: frenando a
   * `captureSpeed` en cada una, o deteniéndose (0) y disparando cuando la cámara puede.
   * `spacing`: metros entre fotos (null = sin fotos); `arrival`: rumbo con el que llega.
   */
  timing(c, passes, speed, spacing, captureSpeed, interval, arrival) {
    const turn = (from, to) => (from === null || to === null ? 0 : MotionTimes.turn(angleDifference(from, to)));
    const segments = [];
    let heading = arrival;
    let clock = 0;
    let lastShot = null;
    const slow = spacing !== null ? PhotoPace.stopSeconds(speed, captureSpeed, spacing, interval) : 0;
    passes.forEach((pass, p) => {
      if (p > 0) {
        let seconds = 0;
        const gap = Geo.distance(passes[p - 1].at(-1), pass[0]);
        if (gap > MotionTimes.ARRIVAL) {
          const k = pass.findIndex((a, i) => i < pass.length - 1 && Geo.distance(a, pass[i + 1]) > 2);
          const ahead = k >= 0 ? Geo.bearing(pass[k], pass[k + 1]) : null;
          seconds += turn(heading, ahead) + MotionTimes.straight(gap, c.maxSpeed);
          if (ahead !== null) heading = ahead;
        }
        segments.push(seconds);
        clock += seconds;
      }
      let walked = 0;
      for (let i = 0; i < pass.length - 1; i++) {
        const length = Geo.distance(pass[i], pass[i + 1]);
        const bearing = length > 2 ? Geo.bearing(pass[i], pass[i + 1]) : null;
        let seconds = turn(heading, bearing);
        if (bearing !== null) heading = bearing;
        const photos = spacing !== null ? CorridorPlanner.segmentPhotos(walked, walked + length, spacing, i === pass.length - 2) : [];
        if (captureSpeed === 0 && photos.length) {
          // De foto en foto: frena, dispara cuando la cámara puede, espera a que guarde y sigue.
          let previous = 0;
          for (const d of photos) {
            const hop = d - previous > MotionTimes.ARRIVAL ? MotionTimes.straight(d - previous, speed) : 0;
            const shot = Math.max(clock + seconds + hop, lastShot === null ? 0 : lastShot + interval);
            seconds = shot - clock + MotionTimes.CAMERA_DONE;
            lastShot = shot;
            previous = d;
          }
          if (length - previous > MotionTimes.ARRIVAL) seconds += MotionTimes.straight(length - previous, speed);
        } else {
          seconds += MotionTimes.straight(length, speed) + photos.length * slow;
        }
        segments.push(seconds);
        clock += seconds;
        walked += length;
      }
    });
    return segments;
  },

  /** El borde del corredor (el lado izquierdo de ida y el derecho de vuelta), o vacío sin ancho. */
  outline(c) {
    if (c.path.length < 2 || c.width < 1) return [];
    const pr = projection(Geo.centroid(c.path));
    const center = dedupe(c.path.map(pr.toLocal));
    if (center.length < 2) return [];
    const left = CorridorPlanner.offset(center, -c.width / 2);
    const right = CorridorPlanner.offset(center, c.width / 2);
    return [...left, ...right.reverse()].map(pr.toGeo);
  },
};

// ---- Fachada ----

const bearingOfV = (v) => Geo.normalize(deg(Math.atan2(v.x, v.y)));
const unitV = (bearing) => ({ x: Math.sin(rad(bearing)), y: Math.cos(rad(bearing)) });
const pathLengthV = (points) => points.slice(1).reduce((sum, p, i) => sum + lengthV(sub(p, points[i])), 0);

/** Si el tramo p–q cruza el tramo a–b (tocarlo en un extremo no cuenta). */
function segmentsCross(p, q, a, b) {
  const d1 = cross(sub(q, p), sub(a, p));
  const d2 = cross(sub(q, p), sub(b, p));
  const d3 = cross(sub(b, a), sub(p, a));
  const d4 = cross(sub(b, a), sub(q, a));
  return d1 * d2 < 0 && d3 * d4 < 0;
}

/**
 * Columnas a lo largo de `path` (cada tramo dividido en partes iguales de `spacing` o menos), con
 * el rumbo de cada tramo y, en las esquinas, el del medio. Cerrado: el último punto es el primero.
 */
function spreadColumns(path, headings, spacing, closed) {
  const columns = [];
  const segments = path.length - 1;
  for (let k = 0; k < segments; k++) {
    const a = path[k];
    const v = sub(path[k + 1], a);
    const parts = Math.max(1, Math.ceil(lengthV(v) / spacing - 1e-9));
    // Cada tramo pone su esquina de inicio y las de adentro; la del final es el inicio del siguiente.
    for (let j = 0; j < parts; j++) {
      const corner = j === 0 && (k > 0 || closed);
      const before = headings[(k - 1 + segments) % segments];
      const heading = corner ? Geo.normalize(before + angleDifference(before, headings[k]) / 2) : headings[k];
      columns.push({ position: add(a, scale(v, j / parts)), heading });
    }
  }
  if (!closed) columns.push({ position: path.at(-1), heading: headings.at(-1) });
  return columns;
}

/** El contorno (antihorario) corrido `d` metros hacia afuera; las puntas muy agudas se cortan. */
function facadeOutline(points, d) {
  const n = points.length;
  const dirs = points.map((p, i) => {
    const v = sub(points[(i + 1) % n], p);
    return scale(v, 1 / lengthV(v));
  });
  const out = [];
  for (let i = 0; i < n; i++) {
    const before = dirs[(i - 1 + n) % n];
    const after = dirs[i];
    const n1 = { x: before.y, y: -before.x };
    const n2 = { x: after.y, y: -after.x };
    const turn = cross(before, after);
    const cos = dotV(before, after);
    const p = points[i];
    if (Math.abs(turn) < 1e-9) {
      out.push(add(p, scale(n2, d)));
    } else if (turn > 0 && 1 / Math.sqrt((1 + cos) / 2) > MITER_LIMIT) {
      // Esquina por fuera muy aguda: dos puntos en vez de una punta larga.
      out.push(add(p, scale(n1, d)), add(p, scale(n2, d)));
    } else {
      // Donde se cruzan las dos orillas corridas.
      const a = add(p, scale(n1, d));
      const b = add(p, scale(n2, d));
      out.push(add(a, scale(before, cross(sub(b, a), after) / turn)));
    }
  }
  return dedupe(out);
}

/** Un lado: la línea corrida hacia el lado del dron; si viene del otro lado, entra pasando el extremo. */
function facadeLine(c, pr, spacing, standoff, from) {
  const points = dedupe(c.boundary.map(pr.toLocal));
  if (points.length < 2) return null;
  const right = c.side === "right";
  const path = CorridorPlanner.offset(points, right ? standoff : -standoff);
  if (path.length < 2) return null;
  // La cara queda a la derecha del dron si vuela por la izquierda de la línea, y al revés.
  const headings = path.slice(1).map((b, i) => Geo.normalize(bearingOfV(sub(b, path[i])) + (right ? -90 : 90)));
  let columns = spreadColumns(path, headings, spacing, false);
  const reversed = from !== null && lengthV(sub(columns.at(-1).position, from)) < lengthV(sub(columns[0].position, from));
  if (reversed) columns = columns.reverse();
  const crosses = from !== null && points.slice(1).some((b, i) => segmentsCross(from, columns[0].position, points[i], b));
  let entry = null;
  if (crosses) {
    // En la prolongación de la pared, a la misma distancia del extremo que el dron de la cara.
    const end = reversed ? points.at(-1) : points[0];
    const next = reversed ? points.at(-2) : points[1];
    const out = sub(end, next);
    entry = add(end, scale(scale(out, 1 / lengthV(out)), standoff));
  }
  return { columns, meters: pathLengthV(points), entry };
}

/** Redonda: columnas repartidas alrededor del círculo, mirando al centro. */
function facadeCircle(c, pr, spacing, standoff, from) {
  const radius = lengthV(pr.toLocal(c.boundary[1]));
  if (radius < SAME_POINT) return null;
  const flown = radius + standoff;
  const count = Math.max(4, Math.ceil((2 * Math.PI * radius) / spacing - 1e-9));
  const start = from && lengthV(from) > 1 ? bearingOfV(from) : 180;
  const columns = Array.from({ length: count }, (_, k) => {
    const bearing = Geo.normalize(start + (360 * k) / count);
    return { position: scale(unitV(bearing), flown), heading: Geo.normalize(bearing + 180) };
  });
  return { columns, meters: 2 * Math.PI * radius, entry: null };
}

/** Con esquinas: el contorno corrido hacia afuera, con columnas en cada esquina, empezando por la más cercana. */
function facadePolygon(c, pr, spacing, standoff, from) {
  let points = dedupe(c.boundary.map(pr.toLocal));
  if (points.length > 2 && lengthV(sub(points[0], points.at(-1))) < SAME_POINT) points = points.slice(0, -1);
  if (points.length < 3) return null;
  // Siempre en sentido antihorario (visto desde arriba): así "afuera" es a la derecha.
  const area = points.reduce((sum, p, i) => sum + cross(p, points[(i + 1) % points.length]), 0) / 2;
  if (Math.abs(area) < 1) return null;
  if (area < 0) points = [...points].reverse();
  const loop = facadeOutline(points, standoff);
  // Mirando hacia adentro: a la izquierda del sentido en que va.
  const headings = loop.map((a, i) => Geo.normalize(bearingOfV(sub(loop[(i + 1) % loop.length], a)) - 90));
  let columns = spreadColumns([...loop, loop[0]], headings, spacing, true);
  if (from) {
    let nearest = 0;
    columns.forEach((column, i) => {
      if (lengthV(sub(column.position, from)) < lengthV(sub(columns[nearest].position, from))) nearest = i;
    });
    columns = [...columns.slice(nearest), ...columns.slice(0, nearest)];
  }
  return { columns, meters: pathLengthV([...points, points[0]]), entry: null };
}

/** Las paradas de una fachada, igual que FacadePlanner en Kotlin. */
export const FacadePlanner = {
  /**
   * Quieto en la parada antes de disparar (PanoramaMotion en el teléfono): en la primera espera
   * además a que el gimbal llegue a su ángulo; en las demás ya está ahí.
   */
  FIRST_PHOTO_WAIT: 2,
  PHOTO_WAIT: 1,
  /** Después de disparar, lo que espera a que la cámara guarde la foto antes de seguir. */
  PHOTO_SAVE: 1.2,
  /** Más paradas que esto no caben en un vuelo (una cara marcada con el mapa muy alejado). */
  MAX_STATIONS: 3000,

  /** Ya tiene la cara marcada: dos puntos de una línea o de un círculo, o tres esquinas. */
  hasShape: (c) => c.boundary.length >= (c.face === "polygon" ? 3 : 2),

  /** Metros entre columnas y entre filas en la cara. */
  spacing(c) {
    if (c.spacing === "distance") return [Math.max(0.5, c.horizontalDistance), Math.max(0.5, c.verticalDistance)];
    const [width, height] = MapPlanner.footprint(cameraFor(c), c.distance);
    return [Math.max(0.5, width * (1 - c.horizontalOverlap / 100)), Math.max(0.5, height * (1 - c.verticalOverlap / 100))];
  },

  /** Distancia en el suelo: con la cámara inclinada, la distancia hasta la cara se mide por donde mira. */
  standoff: (c) => Math.max(1, c.distance * Math.cos(rad(c.gimbalPitch))),

  /** Las alturas de las filas, de la primera a la última. */
  levels(c, vertical) {
    const span = c.finalAltitude - c.altitude;
    if (Math.abs(span) < 0.01) return [c.altitude];
    const count = Math.max(1, Math.ceil(Math.abs(span) / vertical - 1e-9));
    return Array.from({ length: count + 1 }, (_, i) => c.altitude + (span * i) / count);
  },

  /** `from`: de dónde viene el dron, para empezar en el extremo (o el punto del contorno) más cercano. */
  plan(c, from = null) {
    if (c.boundary.length < 2) return null;
    const pr = projection(c.face === "circle" ? c.boundary[0] : Geo.centroid(c.boundary));
    const [horizontal, vertical] = FacadePlanner.spacing(c);
    const standoff = FacadePlanner.standoff(c);
    const here = from ? pr.toLocal(from) : null;
    const shape = c.face === "circle" ? facadeCircle : c.face === "polygon" ? facadePolygon : facadeLine;
    const face = shape(c, pr, horizontal, standoff, here);
    if (!face) return null;
    const { columns } = face;
    const closed = c.face !== "line";
    const levels = FacadePlanner.levels(c, vertical);
    if (columns.length * levels.length > FacadePlanner.MAX_STATIONS) return null;

    const order = [];
    if (c.pattern === "horizontal") {
      levels.forEach((_, j) => {
        // Alrededor de una estructura cada fila da la vuelta en el mismo sentido; en un lado, va y viene.
        const cols = columns.map((_, i) => i);
        if (!closed && j % 2 === 1) cols.reverse();
        cols.forEach((i) => order.push([i, j]));
      });
    } else {
      columns.forEach((_, i) => {
        const rows = levels.map((_, j) => j);
        if (i % 2 === 1) rows.reverse();
        rows.forEach((j) => order.push([i, j]));
      });
    }
    const stations = order.map(([i, j]) => ({ position: pr.toGeo(columns[i].position), altitude: levels[j], heading: columns[i].heading, column: i, row: j }));

    let length = 0;
    if (face.entry) length += lengthV(sub(columns[order[0][0]].position, face.entry));
    for (let k = 1; k < order.length; k++) {
      const [a, b] = [order[k - 1], order[k]];
      length += lengthV(sub(columns[b[0]].position, columns[a[0]].position)) + Math.abs(levels[b[1]] - levels[a[1]]);
    }
    const photos = c.captureMode === "photo";
    // Llega mirando hacia donde vuela desde `from`.
    const target = face.entry ?? columns[order[0][0]].position;
    const arrival = here && lengthV(sub(target, here)) > 1 ? bearingOfV(sub(target, here)) : null;
    const timing = FacadePlanner.timing(
      c,
      order.map(([i, j]) => [columns[i].position, levels[j]]),
      order.map(([i]) => columns[i].heading),
      face.entry,
      arrival,
      photos,
    );
    const entry = face.entry ? pr.toGeo(face.entry) : null;
    const path = [];
    for (const p of [...(entry ? [entry] : []), ...stations.map((s) => s.position)]) {
      if (!path.length || Geo.distance(path.at(-1), p) > 0.01) path.push(p);
    }
    return {
      stations,
      entry,
      path,
      columns: columns.length,
      rows: levels.length,
      horizontalSpacing: horizontal,
      verticalSpacing: vertical,
      standoff,
      faceMeters: face.meters,
      photoCount: photos ? stations.length * shotsOf(c.photoType) : 0,
      lengthMeters: length,
      durationSeconds: timing.moves.reduce((a, b) => a + b, 0) + timing.stops.reduce((a, b) => a + b, 0),
      gsdCmPerPx: MapPlanner.gsd(cameraFor(c), c.distance),
      // Segundos de cada movimiento (de la entrada a la primera parada, si la hay, y de parada en
      // parada) y quieto en cada parada para la foto, como los vuela el piloto automático.
      moveSeconds: timing.moves,
      stopSeconds: timing.stops,
    };
  },

  /**
   * Cuánto tarda cada movimiento y cada foto, como lo vuela el piloto automático del teléfono
   * (FlightCompiler.facadeSteps): de una parada a la siguiente, si hay que cambiar de altura sube
   * o baja primero donde está, gira hacia la cara si cambia y va de lado arrancando y frenando
   * (encima de la anterior, sube y gira a la vez). En cada parada espera quieto, dispara cuando la
   * cámara puede (nunca antes del tiempo mínimo desde la anterior) y espera a que guarde.
   * `stops`: [posición en el plano local, altura] de cada parada en orden; `entry`: de dónde llega
   * a la primera; `arrival`: el rumbo con el que llega. Igual que FacadePlanner.timing en Facade.kt.
   */
  timing(c, stops, headings, entry, arrival, photos) {
    const moves = [];
    const waits = [];
    const interval = minPhotoInterval(c.photoSize, c.drone);
    let clock = 0;
    let lastShot = null;
    const firstTurn = arrival !== null ? MotionTimes.turn(angleDifference(arrival, headings[0])) : 0;
    if (entry) {
      moves.push(firstTurn + MotionTimes.straight(lengthV(sub(stops[0][0], entry)), c.speed));
      clock += moves.at(-1);
    }
    stops.forEach(([position, altitude], i) => {
      if (i > 0) {
        const [from, fromAltitude] = stops[i - 1];
        const h = lengthV(sub(position, from));
        const v = Math.abs(altitude - fromAltitude);
        const turn = MotionTimes.turn(angleDifference(headings[i - 1], headings[i]));
        moves.push(h > MotionTimes.ARRIVAL ? MotionTimes.climb(v) + turn + MotionTimes.straight(h, c.speed) : Math.max(MotionTimes.climb(v), turn));
        clock += moves.at(-1);
      }
      // Sin entrada, el primer giro hacia la cara lo hace en la parada.
      const turn = i === 0 && !entry ? firstTurn : 0;
      if (photos) {
        const shot = Math.max(clock + turn + (i === 0 ? FacadePlanner.FIRST_PHOTO_WAIT : FacadePlanner.PHOTO_WAIT), lastShot === null ? 0 : lastShot + interval);
        waits.push(shot + FacadePlanner.PHOTO_SAVE - clock);
        lastShot = shot;
      } else {
        waits.push(turn);
      }
      clock += waits.at(-1);
    });
    return { moves, stops: waits };
  },

  /** El círculo de una estructura redonda, para dibujarla. */
  circleOutline(c, steps = 48) {
    if (c.face !== "circle" || c.boundary.length < 2) return [];
    const pr = projection(c.boundary[0]);
    const radius = lengthV(pr.toLocal(c.boundary[1]));
    return Array.from({ length: steps }, (_, i) => pr.toGeo(scale(unitV((360 * i) / steps), radius)));
  },

  /** Lo más alto que vuela. */
  highest: (c) => Math.max(c.altitude, c.finalAltitude),

  /** Lo que se dibujó: la línea, el contorno o el círculo. */
  points: (c) => (c.face === "circle" ? (FacadePlanner.circleOutline(c).length ? FacadePlanner.circleOutline(c) : c.boundary) : c.boundary),
};

export const OrbitPlanner = {
  /**
   * Rumbo desde el centro donde empieza: el que se escogió, o el punto del círculo más cercano a
   * `from` (de donde viene el dron). Sin ninguno de los dos, al sur.
   */
  startBearing(mission, from = null) {
    if (mission.startBearing !== null && mission.startBearing !== undefined) return mission.startBearing;
    if (from && mission.center && Geo.distance(mission.center, from) > 1) return Geo.bearing(mission.center, from);
    return 180;
  },

  plan(mission, from = null) {
    if (!mission.center) return null;
    const pr = projection(mission.center);
    const startBearing = OrbitPlanner.startBearing(mission, from);
    const totalDegrees = 360 * mission.rotations;
    const steps = Math.max(8, Math.trunc(totalDegrees / 5));
    const startRadius = mission.radius;
    const endRadius = mission.finalRadius ?? mission.radius;
    const sign = mission.clockwise ? 1 : -1;
    const path = [];
    for (let i = 0; i <= steps; i++) {
      const f = i / steps;
      const r = startRadius + (endRadius - startRadius) * f;
      // Empieza en el rumbo startBearing desde el centro (180 = al sur); el ángulo es un rumbo (0 = norte).
      const b = rad(startBearing + sign * totalDegrees * f);
      path.push(pr.toGeo({ x: r * Math.sin(b), y: r * Math.cos(b) }));
    }
    const horizontal = Geo.pathLength(path);
    const climb = (mission.finalAltitude ?? mission.altitude) - mission.altitude;
    const length = Math.sqrt(horizontal ** 2 + climb ** 2);
    const duration = length / Math.max(slowestSpeed(mission), mission.speed);
    const photoCount = mission.captureMode === "photo" ? Math.floor(duration / captureInterval(mission)) + 1 : 0;
    return { path, start: path[0], startBearing, lengthMeters: length, durationSeconds: duration, photoCount };
  },

  /** Inclinación del gimbal: apunta al punto de interés si lo hay; si no, la fija. */
  gimbalPitch(mission) {
    if (mission.poiAltitude === null || mission.poiAltitude === undefined) return mission.gimbalPitch;
    return -deg(Math.atan2(mission.altitude - mission.poiAltitude, Math.max(1, mission.radius)));
  },

  /** Grados por segundo para recorrer el círculo a `speed` m/s. */
  angularSpeed: (radius, speed) => (speed / (2 * Math.PI * radius)) * 360,
};

// ---- Componentes de puntos: waypoints, foto y panorámica (Panorama.kt y PointsPlanner) ----

/** Segundos para girar, apuntar la cámara, disparar y guardar una foto en un punto. */
const PHOTO_SECONDS = 4;
/** Segundos para girar hacia el rumbo de un punto. */
const TURN_SECONDS = 2;
/** Segundos por foto de una panorámica (igual que PanoramaMotion). */
const PANO_SECONDS_PER_PHOTO = 4.5;
/** Segundos por foto en un punto: nunca menos de lo que la cámara necesita entre una foto y otra. */
export const photoSeconds = (photoSize, drone) => Math.max(PHOTO_SECONDS, minPhotoInterval(photoSize, drone));
/** Segundos por foto de una panorámica, igual que PanoramaMotion. */
const panoSeconds = (photoSize, drone) => Math.max(PANO_SECONDS_PER_PHOTO, minPhotoInterval(photoSize, drone));

const shotsOf = (photoType) => (photoType === "aeb5" ? 5 : photoType === "aeb3" ? 3 : 1);

export const PanoPlan = {
  LOWEST: -90,

  /**
   * Las fotos de cada panorámica: {heading, pitch}. `heading` y `pitch` son hacia dónde miran el
   * dron y la cámara en el centro de la toma. Fila por fila, cada una en sentido contrario.
   */
  shots(type, heading, pitch) {
    const ring = (count) => Array.from({ length: count }, (_, i) => (360 * i) / count);
    const fan = (count, step) => Array.from({ length: count }, (_, i) => (i - (count - 1) / 2) * step);
    const rows = (list) =>
      list.flatMap(([rowPitch, offsets], i) =>
        (i % 2 === 0 ? offsets : [...offsets].reverse()).map((offset) => ({ heading: Geo.normalize(heading + offset), pitch: rowPitch })),
      );
    switch (type) {
      case "180":
        return rows([0, -30, -60].map((p) => [p, fan(5, 45)]));
      case "wide": {
        const top = Math.min(0, pitch + 25);
        return rows([top, top - 25, top - 50].map((p) => [Math.max(PanoPlan.LOWEST, p), fan(3, 40)]));
      }
      case "vertical": {
        const top = Math.min(0, pitch + 35);
        return [top, top - 35, top - 70].map((p) => ({ heading, pitch: Math.max(PanoPlan.LOWEST, p) }));
      }
      default:
        return [
          ...rows([
            [0, ring(8)],
            [-30, ring(8)],
            [-60, ring(6)],
          ]),
          { heading, pitch: PanoPlan.LOWEST },
        ];
    }
  },

  /** Cuánto del horizonte cubre cada una, para dibujarla. */
  coverage: (type) => ({ sphere: 360, 180: 180, wide: 120, vertical: 70 })[type] ?? 360,
};

/** Ancho de lo que ve la cámara del Mini 4 Pro en 4:3, en grados. */
export const LENS_DEGREES = 70;

/**
 * Hacia dónde mira el dron en el waypoint `i`: su rumbo propio o, si no tiene, como llega volando
 * (hacia adelante o de lado, según `heading`). En el primero, `arrival` (de donde viene el dron) o
 * el del primer tramo; de lado, siempre el del primer tramo. Mirando a un punto, hacia él (el rumbo
 * propio solo cuenta donde se detiene).
 */
export function waypointHeading(component, i, arrival = null) {
  const points = component.points;
  const target = targetOf(component);
  const aim = target && Geo.distance(points[i].position, target) > 1 ? target : null;
  if (points[i].heading !== null && points[i].heading !== undefined && (!aim || !WaypointRuns.passes(component, i))) return points[i].heading;
  if (aim) return Geo.bearing(points[i].position, aim);
  const offset = travelOffset(component.heading);
  const leg = (from) => {
    const a = points[from];
    const b = points[from + 1];
    if (!a || !b || Geo.distance(a.position, b.position) <= 1) return null;
    return Geo.normalize(Geo.bearing(a.position, b.position) + offset);
  };
  return leg(i - 1) ?? (i === 0 && !offset ? arrival : null) ?? leg(i) ?? 0;
}

export const { WaypointRuns, WaypointPlanner, WaypointImport, WaypointTexts, waypointPath, targetOf } = waypointTools({
  Geo,
  projection,
  MotionTimes,
  angleDifference,
  travelOffset,
  waypointHeading,
  photoSeconds,
  captureInterval,
  slowestSpeed,
  TURN_SECONDS,
});

/** El modo en que empieza la cámara en unos waypoints: el de la ruta o, sin él, el de la primera foto o grabación. */
export function waypointsCaptureMode(c) {
  if (c.captureMode !== "none") return c.captureMode;
  const first = c.points.find((p) => p.action === "photo" || p.action === "videoStart");
  return first?.action === "photo" ? "photo" : first?.action === "videoStart" ? "video" : "none";
}

export const PointsPlanner = {
  waypoints(c) {
    if (!c.points.length) return null;
    if (WaypointRuns.flows(c)) return WaypointPlanner.plan(c);
    let horizontal = 0;
    let flying = 0;
    // Como lo vuela el piloto automático: sube antes y baja después de cada tramo, gira quieto si el
    // tramo va hacia otro lado, arranca y frena.
    let moving = 0;
    let heading = null;
    let stops = 0;
    let photos = 0;
    c.points.forEach((point, i) => {
      if (i > 0) {
        const previous = c.points[i - 1];
        const meters = Geo.distance(previous.position, point.position);
        const climb = point.altitude - previous.altitude;
        horizontal += meters;
        flying += meters / Math.max(slowestSpeed(c), c.speed) + Math.abs(climb) / VERTICAL_SPEED;
        moving += MotionTimes.climb(Math.max(0, climb)) + MotionTimes.climb(Math.max(0, -climb));
        if (meters > MotionTimes.ARRIVAL) {
          const bearing = Geo.normalize(Geo.bearing(previous.position, point.position) + travelOffset(c.heading));
          moving += (heading === null ? 0 : MotionTimes.turn(angleDifference(heading, bearing))) + MotionTimes.straight(meters, Math.max(slowestSpeed(c), c.speed));
          heading = bearing;
        }
      }
      const pointHeading = point.heading !== null && point.heading !== undefined;
      if (pointHeading || (point.action === "photo" && c.captureMode !== "video")) heading = waypointHeading(c, i);
      if (pointHeading) stops += TURN_SECONDS;
      if (point.action === "photo") {
        stops += photoSeconds(c.photoSize, c.drone);
        if (c.captureMode !== "video") photos++;
      } else if (point.action === "hover") {
        stops += point.hoverSeconds;
      }
    });
    if (c.captureMode === "photo" && flying > 0) photos += Math.floor(flying / captureInterval(c)) + 1;
    return {
      path: c.points.map((p) => p.position),
      altitudes: c.points.map((p) => p.altitude),
      lengthMeters: horizontal,
      durationSeconds: moving + stops,
      photoCount: photos,
    };
  },

  photo(c) {
    if (!c.position) return null;
    return { path: [c.position], altitudes: [c.altitude], lengthMeters: 0, durationSeconds: photoSeconds(c.photoSize, c.drone) + TURN_SECONDS, photoCount: shotsOf(c.photoType) };
  },

  pano(c) {
    if (!c.position) return null;
    const shots = PanoPlan.shots(c.panoType, c.heading, c.gimbalPitch).length;
    return { path: [c.position], altitudes: [c.altitude], lengthMeters: 0, durationSeconds: shots * panoSeconds(c.photoSize, c.drone), photoCount: shots };
  },

  /** Comandos: en su punto o, sin punto, donde terminó lo anterior (`from`). */
  commands(c, from = null) {
    const position = c.position ?? from;
    if (!position) return null;
    let seconds = 0;
    let photos = 0;
    let altitude = c.altitude;
    for (const command of c.commands) {
      if (command.type === "wait") seconds += Math.max(0, command.value);
      else if (command.type === "photo") {
        seconds += photoSeconds(c.photoSize, c.drone);
        photos++;
      } else if (command.type === "heading") seconds += TURN_SECONDS;
      else if (command.type === "altitude") {
        seconds += Math.abs(command.value - altitude) / VERTICAL_SPEED;
        altitude = command.value;
      }
    }
    return { path: [position], altitudes: [c.altitude], lengthMeters: 0, durationSeconds: seconds, photoCount: photos };
  },
};

export const Hyperlapse = hyperlapseTools({
  OrbitPlanner,
  PointsPlanner,
  WaypointRuns,
  MotionTimes,
  droneOf,
  minPhotoInterval,
  targetOf,
  newOrbitComponent,
  newWaypointsComponent,
  captureModes: CAPTURE_MODES,
});

/** El modo en que empieza la cámara en unos comandos: el de la primera foto o grabación de la lista. */
export function commandsCaptureMode(c) {
  const first = c.commands.find((command) => command.type === "photo" || command.type === "videoStart");
  return first?.type === "photo" ? "photo" : first?.type === "videoStart" ? "video" : "none";
}

/** En qué modo empieza la cámara en un componente; "none" si no toma nada. */
function firstCapture(c) {
  if (c.type === "waypoints") return waypointsCaptureMode(c);
  if (c.type === "commands") return commandsCaptureMode(c);
  return c.type === "photo" || c.type === "pano" ? "photo" : c.captureMode;
}

/** Las alturas por las que pasan unos comandos: la de llegada y la de cada «Cambiar de altura». */
export const commandAltitudes = (c) => [c.altitude, ...c.commands.filter((command) => command.type === "altitude").map((command) => command.value)];

// ---- Planes (formato JSON v2, igual que MissionJson.kt) ----
// Una misión es un plan con varios componentes en fila (mapas, órbitas, waypoints, fotos y
// panorámicas), como en Dronelink:
// el dron despega, vuela cada componente empezando cerca de donde terminó el anterior y al final
// hace lo que diga finishAction.

/** Subida y bajada entre componentes, en m/s (los límites de Dronelink). */
export const VERTICAL_SPEED = 3;

export const uuid = () =>
  globalThis.crypto?.randomUUID?.() ??
  "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
  });

/** Identificador corto de un componente; solo tiene que ser único dentro de su plan. */
const componentId = () => `c${Math.random().toString(36).slice(2, 10)}`;

export function newPlan(name = "Misión", components = [], drone = DEFAULT_DRONE) {
  return bindDrone({
    version: 2,
    id: uuid(),
    name,
    updatedAt: Date.now(),
    finishAction: "GO_HOME",
    takeoff: null,
    transitSpeed: 8,
    // Para qué dron es: su cámara y sus límites dan las fotos y los tiempos.
    drone: droneOf(drone).key,
    // Su carpeta en la lista (null = sin carpeta) y cuándo se movió ahí (ver folders.js).
    folder: null,
    folderMove: null,
    components,
  });
}

/**
 * "Finca (copia)", y si ya existe "Finca (copia 2)", "Finca (copia 3)"… (sin distinguir mayúsculas).
 * La copia de una copia no se alarga: "Finca (copia)" da "Finca (copia 2)". Igual que copyName en
 * Mission.kt.
 */
export function copyName(name, taken) {
  const stripped = name.replace(/\s*\(copia(?: \d+)?\)$/i, "");
  const base = stripped.trim() ? stripped : name.trim();
  const used = new Set(taken.map((t) => t.toLowerCase()));
  for (let n = 1; ; n++) {
    const candidate = n === 1 ? `${base} (copia)` : `${base} (copia ${n})`;
    if (!used.has(candidate.toLowerCase())) return candidate;
  }
}

/**
 * Otra versión de la misión para hacer pruebas: otro id (se sincroniza como una misión aparte),
 * el nombre con «(copia)» y la hora de ahora. Los componentes y el despegue quedan iguales. Igual
 * que Plan.duplicate en Mission.kt.
 */
export function duplicatePlan(plan, takenNames, at = Date.now()) {
  return { ...structuredClone(plan), id: uuid(), name: copyName(plan.name, takenNames), updatedAt: at };
}

export function newMapComponent(boundary = []) {
  return {
    id: componentId(),
    type: "map",
    name: null,
    enabled: true,
    altitude: 30,
    // La altura es sobre el suelo de cada punto (siguiendo el terreno), no sobre el despegue.
    terrainFollow: false,
    // De la cámara a lo que se fotografía (m), para el GSD y la separación; null = la altura.
    targetDistance: null,
    // A qué altura sobre el despegue está el techo desde el que se cuenta la altura (ver RoofAltitude); null = apagado.
    roofAltitude: null,
    roofFrom: null,
    boundary,
    frontOverlap: 75,
    sideOverlap: 70,
    direction: 0,
    pattern: "normal",
    // En el patrón oblicuo: la inclinación de la cámara en las cuatro pasadas de lado (-80 a -20).
    obliquePitch: -45,
    // En el patrón cruzado: las fotos en los cruces de las líneas y repartidas entre cruce y cruce
    // (al menos a la mitad), en lugar de cada tantos metros desde el borde. Cada cruce se fotografía
    // una sola vez.
    gridPhotos: false,
    start: null,
    gimbalPitch: -90,
    maxSpeed: 8,
    minPhotoInterval: 5,
    captureMode: "photo",
    photoSize: "48mp",
    capturePriority: "distance",
    photoType: "single",
    captureSpeed: null,
    spacing: "overlap",
    frontDistance: 10,
    sideDistance: 10,
    heading: "forward",
    headingAngle: 0,
    headingReference: "north",
    // Con el dron de lado, separar las líneas para la foto girada (mantiene el traslape con más líneas).
    headingSpacing: false,
    // Zonas excluidas: polígonos donde no se vuela ni se toman fotos (el dron los rodea).
    exclusions: [],
    verifyFileCreated: false,
    highWindTolerance: false,
    ...emptyCameraSettings(),
  };
}

function emptyCameraSettings() {
  return Object.fromEntries(CAMERA_SETTING_KEYS.map((key) => [key, null]));
}

export function newOrbitComponent(center = null) {
  return {
    id: componentId(),
    type: "orbit",
    name: null,
    enabled: true,
    altitude: 20,
    // A qué altura sobre el despegue está el techo desde el que se cuenta la altura (ver RoofAltitude); null = apagado.
    roofAltitude: null,
    roofFrom: null,
    center,
    radius: 30,
    finalAltitude: null,
    finalRadius: null,
    clockwise: true,
    rotations: 1,
    // null = empieza en el punto del círculo más cercano a donde viene el dron.
    startBearing: null,
    speed: 4,
    heading: "center",
    headingAngle: 0,
    poiAltitude: null,
    gimbalPitch: -20,
    captureMode: "none",
    photoInterval: 5,
    photoSize: "48mp",
    // Segundos que dura el video de un hyperlapse; null = no es un hyperlapse (ver hyperlapse.js).
    hyperlapse: null,
    ...emptyCameraSettings(),
  };
}

/** Un recorrido por puntos, como "Waypoints" en Dronelink y DJI Fly. */
export function newWaypointsComponent(points = []) {
  return {
    id: componentId(),
    type: "waypoints",
    name: null,
    enabled: true,
    // Altura de los puntos nuevos.
    altitude: 30,
    // Las alturas de los puntos son sobre el suelo de cada uno, no sobre el despegue.
    terrainFollow: false,
    points,
    speed: 5,
    // Hacia dónde mira el dron entre un punto y el siguiente.
    heading: "forward",
    // Ángulo de la cámara en los puntos que no tienen uno propio.
    gimbalPitch: -30,
    captureMode: "none",
    photoInterval: 5,
    photoSize: "48mp",
    // A cuántos metros de cada punto empieza la curva para pasarlo sin detenerse; 0 = se detiene.
    curve: 0,
    // El rumbo y la cámara van cambiando poco a poco de un punto al siguiente.
    smooth: false,
    // El punto al que mira con "A un punto", y su altura para que la cámara también le apunte.
    poi: null,
    poiAltitude: null,
    // Zoom de todo el recorrido (1 a 4); null = no lo cambia.
    zoom: null,
    // Segundos que dura el video de un hyperlapse; null = no es un hyperlapse (ver hyperlapse.js).
    hyperlapse: null,
    ...emptyCameraSettings(),
  };
}

/**
 * Un punto de un recorrido. heading y gimbalPitch null: hacia donde vuela y el del componente; speed
 * (del tramo que sale de aquí), curve y zoom null: los del componente.
 */
export function newWaypoint(position, altitude) {
  return { position, altitude, heading: null, gimbalPitch: null, action: "none", hoverSeconds: 3, speed: null, curve: null, zoom: null };
}

/** Una foto desde un punto: el dron va ahí, se gira, apunta la cámara y dispara. */
export function newPhotoComponent(position = null) {
  return {
    id: componentId(),
    type: "photo",
    name: null,
    enabled: true,
    altitude: 30,
    terrainFollow: false,
    position,
    heading: 0,
    gimbalPitch: -30,
    captureMode: "photo",
    photoSize: "48mp",
    photoType: "single",
    ...emptyCameraSettings(),
  };
}

/**
 * Corredor: franjas paralelas a lo largo de una línea (un río, un camino, una costa). Con ancho 0
 * vuela solo la línea, útil para video.
 */
export function newCorridorComponent(path = []) {
  return {
    id: componentId(),
    type: "corridor",
    name: null,
    enabled: true,
    altitude: 30,
    terrainFollow: false,
    // De la cámara a lo que se fotografía (m), para el GSD y la separación; null = la altura.
    targetDistance: null,
    // La línea del centro, en el orden en que se dibujó.
    path,
    // Ancho que se quiere cubrir (m), la mitad a cada lado de la línea.
    width: 40,
    frontOverlap: 75,
    sideOverlap: 70,
    gimbalPitch: -90,
    maxSpeed: 8,
    minPhotoInterval: 5,
    captureMode: "photo",
    photoSize: "48mp",
    photoType: "single",
    captureSpeed: null,
    ...emptyCameraSettings(),
  };
}

/** Panorámica desde un punto, como el componente "Panorama" de Dronelink y las de DJI Fly. */
export function newPanoComponent(position = null) {
  return {
    id: componentId(),
    type: "pano",
    name: null,
    enabled: true,
    altitude: 40,
    terrainFollow: false,
    position,
    panoType: "sphere",
    heading: 0,
    gimbalPitch: 0,
    captureMode: "photo",
    photoSize: "48mp",
    ...emptyCameraSettings(),
  };
}

/**
 * Fachada, como el componente "Facade" de Dronelink: fotos frente a una cara vertical (un lado de
 * un edificio) o alrededor de una estructura, a `distance` metros, en columnas o filas desde
 * `altitude` hasta `finalAltitude`. El dron se detiene en cada foto mirando a la cara.
 */
export function newFacadeComponent(face = "line", boundary = []) {
  return {
    id: componentId(),
    type: "facade",
    name: null,
    enabled: true,
    face,
    // Un lado: el borde de la cara. Redonda: [centro, un punto del borde]. Con esquinas: el contorno.
    boundary,
    side: "left",
    distance: 10,
    // Altura de la primera fila y de la última.
    altitude: 10,
    finalAltitude: 30,
    pattern: "vertical",
    horizontalOverlap: 50,
    verticalOverlap: 50,
    spacing: "overlap",
    horizontalDistance: 5,
    verticalDistance: 5,
    // 0 = mirando de frente a la cara.
    gimbalPitch: 0,
    speed: 3,
    captureMode: "photo",
    photoSize: "48mp",
    photoType: "single",
    ...emptyCameraSettings(),
  };
}

/** Un comando de la lista, con el número que le toca a su tipo. */
export function newCommand(type, value = null) {
  return { type, value: value ?? COMMAND_TYPES.find(([key]) => key === type)?.[3] ?? 0 };
}

/**
 * Comandos, como el componente "Commands" de Dronelink: el dron va a un punto (o se queda donde
 * terminó lo anterior) y hace una lista en orden: esperar, fotos, grabar, gimbal, girar o altura.
 */
export function newCommandsComponent(position = null, commands = [newCommand("wait"), newCommand("photo")]) {
  return {
    id: componentId(),
    type: "commands",
    name: null,
    enabled: true,
    // null = donde terminó el componente anterior.
    position,
    // Altura al llegar, y el ángulo de la cámara hasta que un comando lo cambie.
    altitude: 30,
    gimbalPitch: -30,
    commands,
    photoSize: "48mp",
    ...emptyCameraSettings(),
  };
}

/**
 * Zona restringida, como "Restriction Zone" en Dronelink: un área donde el dron no debe entrar, a
 * todas las alturas o entre minAltitude y maxAltitude (null = sin límite). No se vuela: los
 * tránsitos la rodean y la misión no se deja volar si una ruta entra.
 */
export function newZoneComponent(shape = "polygon", boundary = []) {
  return {
    id: componentId(),
    type: "zone",
    name: null,
    enabled: true,
    shape,
    // Con esquinas: el contorno. Redonda: [centro, un punto del borde].
    boundary,
    minAltitude: null,
    maxAltitude: null,
  };
}

/**
 * Puntos de control (GCP): los blancos en el suelo con coordenadas medidas, para que la fotogrametría
 * salga con centímetros. No se vuelan. Lo que se calcula con ellos está en ground-control.js.
 */
export function newGcpComponent(points = []) {
  return {
    id: componentId(),
    type: "gcp",
    name: null,
    enabled: true,
    points,
  };
}

/**
 * Un blanco: check = de comprobación (no entra en el ajuste, sirve para medir el error), elevation en
 * metros tal como la dio el agrimensor, target = el número del blanco codificado de 12 bits (1 a 161).
 */
export const newControlPoint = (name, position, { elevation = null, check = false, target = null } = {}) => ({ name, position, elevation, check, target });

/** El primer nombre libre: GCP1, GCP2… */
export function nextControlName(points) {
  let n = points.length + 1;
  while (points.some((p) => p.name === `GCP${n}`)) n++;
  return `GCP${n}`;
}

const NEW_COMPONENTS = {
  map: newMapComponent,
  corridor: newCorridorComponent,
  orbit: newOrbitComponent,
  waypoints: newWaypointsComponent,
  photo: newPhotoComponent,
  pano: newPanoComponent,
  facade: newFacadeComponent,
  commands: newCommandsComponent,
  zone: newZoneComponent,
  gcp: newGcpComponent,
};

/** Lo que se queda en el suelo: ni ruta, ni altura, ni tiempo. */
export const neverFlies = (component) => component.type === "zone" || component.type === "gcp";

/** Si esta versión sabe editar y volar el componente (uno de una versión más nueva se guarda tal cual). */
export const isKnown = (component) => Object.hasOwn(NEW_COMPONENTS, component.type);

/** Nada de lo que se guarda (metros, grados, segundos) llega a esto: un número así está dañado. */
const LARGEST = 1e6;
/** El número, también si viene como texto; null si no lo es o es absurdo. */
function optionalNumber(value) {
  const number = typeof value === "string" && value.trim() ? Number(value) : value;
  return Number.isFinite(number) && Math.abs(number) <= LARGEST ? number : null;
}
const finite = (value, fallback) => optionalNumber(value) ?? fallback;
const positive = (value, fallback) => (optionalNumber(value) > 0 ? optionalNumber(value) : fallback);
/** Los campos de `json` que `base` no tiene: son de una versión más nueva y se quedan como están. */
const unknownFields = (json, base) => Object.fromEntries(Object.entries(json).filter(([key]) => !(key in base)));

function normalizeWaypoint(json, altitude) {
  const position = pointFrom(json?.position);
  if (!position) return null;
  const base = newWaypoint(position, finite(json.altitude, altitude));
  const point = { ...base, ...unknownFields(json, base) };
  point.heading = optionalNumber(json.heading);
  point.gimbalPitch = optionalNumber(json.gimbalPitch);
  if (WAYPOINT_ACTIONS.some(([value]) => value === json.action)) point.action = json.action;
  const hover = optionalNumber(json.hoverSeconds);
  if (hover !== null && hover >= 0) point.hoverSeconds = hover;
  point.speed = positive(json.speed, null);
  point.curve = within(json.curve, 0, WaypointRuns.MAX_CURVE);
  point.zoom = within(json.zoom, 1, WaypointRuns.MAX_ZOOM);
  return point;
}

function normalizeControlPoint(json, index) {
  const position = pointFrom(json?.position);
  if (!position) return null;
  const point = newControlPoint(typeof json.name === "string" && json.name.trim() ? json.name.trim() : `GCP${index + 1}`, position, {
    elevation: optionalNumber(json.elevation),
    check: json.check === true,
    target: Number.isInteger(json.target) && json.target >= 1 && json.target <= 161 ? json.target : null,
  });
  return { ...point, ...unknownFields(json, point) };
}

/** Un número entre `min` y `max`, o null si no lo es. */
const within = (value, min, max) => (Number.isFinite(value) && value >= min && value <= max ? value : null);

/** Completa un componente leído de un archivo con los valores por defecto, como en Kotlin. */
export function normalizeComponent(json) {
  const type = json.type === undefined || json.type === "" ? "map" : json.type;
  if (!Object.hasOwn(NEW_COMPONENTS, type)) {
    // De una versión más nueva: se guarda tal cual, con el nombre y el encendido que tenga aquí.
    const unknown = { ...json };
    if (typeof unknown.id !== "string" || !unknown.id) unknown.id = componentId();
    if (typeof unknown.name !== "string" || !unknown.name.trim()) delete unknown.name;
    unknown.enabled = unknown.enabled !== false;
    return unknown;
  }
  const base = NEW_COMPONENTS[type]();
  const component = { ...base, ...json, type };
  if (typeof component.id !== "string" || !component.id) component.id = base.id;
  if (typeof component.name !== "string" || !component.name.trim()) component.name = null;
  component.enabled = component.enabled !== false;
  // Un número que falta o no es un número toma el de siempre; los que pueden faltar quedan en null.
  for (const [key, value] of Object.entries(base)) if (typeof value === "number") component[key] = finite(component[key], value);
  for (const key of ["finalAltitude", "finalRadius", "startBearing", "poiAltitude", "captureSpeed", "targetDistance", "roofAltitude"]) if (key in base) component[key] = optionalNumber(component[key]);
  if ("terrainFollow" in base) component.terrainFollow = component.terrainFollow === true;
  if ("targetDistance" in base && !(component.targetDistance > 0)) component.targetDistance = null;
  if ("roofAltitude" in base) RoofAltitude.clean(component);
  if (type === "map") {
    component.boundary = pointsFrom(json.boundary);
    component.start = pointFrom(component.start);
    for (const key of ["maxSpeed", "minPhotoInterval", "frontDistance", "sideDistance"]) component[key] = positive(component[key], base[key]);
    component.gridPhotos = component.gridPhotos === true;
    component.headingSpacing = component.headingSpacing === true;
    component.exclusions = (Array.isArray(json.exclusions) ? json.exclusions : [])
      .map(pointsFrom)
      .filter((polygon) => polygon.length > 0);
    // Lo pone la misión (bindDrone), no el archivo.
    delete component.avoid;
  }
  if (type === "orbit") {
    component.center = pointFrom(component.center);
    for (const key of ["radius", "rotations", "speed", "photoInterval"]) component[key] = positive(component[key], base[key]);
    if (!(component.finalRadius > 0)) component.finalRadius = null;
  }
  if (type === "orbit" || type === "waypoints") component.hyperlapse = Hyperlapse.clean(json.hyperlapse);
  if (type === "waypoints") {
    component.points = (Array.isArray(json.points) ? json.points : []).map((p) => normalizeWaypoint(p, component.altitude)).filter(Boolean);
    if (!(component.speed > 0)) component.speed = base.speed;
    if (!(component.photoInterval > 0)) component.photoInterval = base.photoInterval;
    component.curve = within(component.curve, 0, WaypointRuns.MAX_CURVE) ?? base.curve;
    component.smooth = component.smooth === true;
    component.poi = pointFrom(component.poi);
    component.zoom = within(component.zoom, 1, WaypointRuns.MAX_ZOOM);
  }
  if (type === "corridor") {
    component.path = pointsFrom(json.path);
    if (!(component.width >= 0)) component.width = base.width;
    if (!(component.maxSpeed > 0)) component.maxSpeed = base.maxSpeed;
    if (!(component.minPhotoInterval > 0)) component.minPhotoInterval = base.minPhotoInterval;
  }
  if (type === "facade") {
    component.boundary = pointsFrom(json.boundary);
    component.finalAltitude = finite(json.finalAltitude, component.altitude);
    for (const key of ["distance", "speed", "horizontalDistance", "verticalDistance"]) if (!(component[key] > 0)) component[key] = base[key];
  }
  if (type === "commands") {
    component.position = pointFrom(component.position);
    // Un comando de un tipo que esta versión no conoce se salta.
    component.commands = (Array.isArray(json.commands) ? json.commands : [])
      .filter((command) => command && COMMAND_TYPES.some(([key]) => key === command.type))
      .map((command) => newCommand(command.type, optionalNumber(command.value)));
    // Lo dice la lista; el teléfono lo escribe pero no lo lee.
    delete component.captureMode;
  }
  if (type === "zone") {
    component.boundary = pointsFrom(json.boundary);
    component.minAltitude = optionalNumber(component.minAltitude);
    component.maxAltitude = optionalNumber(component.maxAltitude);
    delete component.altitude;
    delete component.captureMode;
  }
  if (type === "gcp") {
    component.points = (Array.isArray(json.points) ? json.points : []).map(normalizeControlPoint).filter(Boolean);
    delete component.altitude;
    delete component.captureMode;
  }
  if (type === "photo" || type === "pano") {
    component.position = pointFrom(component.position);
    // Siempre toman fotos.
    component.captureMode = "photo";
  }
  if (component.type === "orbit" && json.captureMode === undefined) {
    // Formato anterior: photoInterval null quería decir "sin fotos".
    component.captureMode = json.photoInterval ? "photo" : "none";
  }
  // Un valor desconocido (de otra versión) vuelve al valor por defecto.
  const choices = {
    pattern: MAP_PATTERNS,
    captureMode: CAPTURE_MODES,
    photoSize: PHOTO_SIZES,
    capturePriority: CAPTURE_PRIORITIES,
    photoType: PHOTO_TYPES,
    spacing: SPACING_MODES,
    headingReference: HEADING_REFERENCES,
    panoType: PANO_TYPES,
  };
  if (type === "facade") Object.assign(choices, { face: FACADE_FACES, side: FACADE_SIDES, pattern: FACADE_PATTERNS });
  if (type === "zone") choices.shape = ZONE_SHAPES;
  // En la foto y la panorámica el rumbo es un número.
  if (type === "map") choices.heading = MAP_HEADINGS;
  if (type === "orbit") choices.heading = ORBIT_HEADINGS;
  if (type === "waypoints") choices.heading = TRAVEL_HEADINGS;
  for (const [key, options] of Object.entries(choices)) {
    if (key in base && !options.some(([value]) => value === component[key])) component[key] = base[key];
  }
  // Los campos de la misión entera no van dentro del componente.
  for (const key of ["version", "updatedAt", "finishAction"]) delete component[key];
  return component;
}

/**
 * [latitud, longitud] sin lo que traiga detrás, o null si no es un punto. El mapa se repite hacia los
 * lados: la longitud puede pasar de 180.
 */
function pointFrom(p) {
  if (!Array.isArray(p)) return null;
  const [latitude, longitude] = [optionalNumber(p[0]), optionalNumber(p[1])];
  return latitude !== null && longitude !== null && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 540 ? [latitude, longitude] : null;
}
/** Una lista de puntos; los que no se entienden se saltan. */
const pointsFrom = (list) => (Array.isArray(list) ? list : []).map(pointFrom).filter(Boolean);

/**
 * Lee un plan guardado. Las misiones del formato anterior (v1: un solo mapa u órbita) se
 * convierten en un plan con ese único componente, igual que en el teléfono.
 */
export function normalizePlan(json) {
  if (!Array.isArray(json.components)) {
    const { version, id, name, updatedAt, finishAction, ...rest } = json;
    // En v1 la órbita siempre empezaba al sur si no decía otra cosa.
    const component = rest.type === "orbit" ? { ...rest, startBearing: rest.startBearing ?? 180 } : rest;
    json = {
      id,
      name,
      updatedAt,
      finishAction: finishAction ?? (rest.type === "orbit" ? "HOVER" : "GO_HOME"),
      components: [{ ...component, id: "c1" }],
    };
  }
  const base = newPlan();
  const plan = { ...base, ...json, version: 2 };
  if (typeof plan.id !== "string" || !plan.id) plan.id = base.id;
  if (typeof plan.name !== "string" || !plan.name.trim()) plan.name = base.name;
  const at = typeof plan.updatedAt === "string" && plan.updatedAt.trim() ? Number(plan.updatedAt) : plan.updatedAt;
  plan.updatedAt = typeof at === "number" && at >= 0 && at <= LAST_TIME ? Math.trunc(at) : base.updatedAt;
  if (!FINISH_ACTIONS.some(([key]) => key === plan.finishAction)) plan.finishAction = base.finishAction;
  plan.takeoff = pointFrom(plan.takeoff);
  plan.transitSpeed = positive(plan.transitSpeed, base.transitSpeed);
  // Uno desconocido (de una versión más nueva) se lee como el Mini 4 Pro, igual que en el teléfono.
  plan.drone = droneOf(typeof plan.drone === "string" ? plan.drone : DEFAULT_DRONE).key;
  plan.folder = cleanFolder(plan.folder);
  plan.folderMove = folderMoveOf(plan);
  const seen = new Set();
  plan.components = json.components
    .filter((c) => c && typeof c === "object" && !Array.isArray(c))
    .map((c) => {
      const component = normalizeComponent(c);
      while (seen.has(component.id)) component.id = componentId();
      seen.add(component.id);
      return component;
    });
  return bindDrone(plan);
}

/** Las curvas y el giro gradual solo se guardan si se usan: las misiones de antes quedan igual. */
function compactWaypoints({ curve, smooth, ...c }) {
  if (curve) c.curve = curve;
  if (smooth) c.smooth = smooth;
  return c;
}

/** El JSON que se guarda: sin campos vacíos, igual que lo escribe el teléfono. */
export function serializePlan(plan) {
  const compact = (object) => Object.fromEntries(Object.entries(object).filter(([, value]) => value !== null && value !== undefined));
  // El dron va en la misión, no en cada componente; y sin el campo es un Mini 4 Pro.
  // Tampoco las zonas que esquiva cada mapa (`avoid`), ni las excluidas si no tiene.
  const component = ({ drone, avoid, ...c }) => {
    if (c.type === "map" && !c.exclusions?.length) delete c.exclusions;
    const fields = c.type === "waypoints" ? compactWaypoints(compact(c)) : compact(c);
    return (c.type === "waypoints" || c.type === "gcp") && Array.isArray(c.points) ? { ...fields, points: c.points.map(compact) } : fields;
  };
  const { drone, components, ...rest } = plan;
  // Después de otra edición ya no importa cuándo se movió de carpeta.
  const fields = compact({ ...rest, folderMove: folderMoveOf(plan) });
  if (drone && drone !== DEFAULT_DRONE) fields.drone = drone;
  return JSON.stringify({ ...fields, components: components.map(component) }, null, 2) + "\n";
}

/**
 * Copia de un componente con otro identificador, para duplicarlo. Va justo al este del original,
 * a `gap` metros, para que no quede encima.
 */
export function copyComponent(component, gap = 10) {
  const copy = { ...structuredClone(component), id: componentId() };
  const anchor = anchorOf(component);
  if (!anchor) return copy;
  const pr = projection(anchor);
  if (copy.type === "map") {
    const xs = copy.boundary.map((p) => pr.toLocal(p).x);
    const to = pr.toGeo({ x: Math.max(...xs) - Math.min(...xs) + gap, y: 0 });
    copy.boundary = Geo.translate(copy.boundary, anchor, to);
    if (copy.start) copy.start = Geo.translate([copy.start], anchor, to)[0];
    if (copy.exclusions?.length) copy.exclusions = copy.exclusions.map((polygon) => Geo.translate(polygon, anchor, to));
    delete copy.avoid;
  } else if (copy.type === "corridor") {
    const xs = copy.path.map((p) => pr.toLocal(p).x);
    copy.path = Geo.translate(copy.path, anchor, pr.toGeo({ x: Math.max(...xs) - Math.min(...xs) + copy.width + gap, y: 0 }));
  } else if (copy.type === "orbit") {
    const radius = Math.max(copy.radius, copy.finalRadius ?? 0);
    copy.center = pr.toGeo({ x: 2 * radius + gap, y: 0 });
  } else if (copy.type === "waypoints" || copy.type === "gcp") {
    const xs = copy.points.map((p) => pr.toLocal(p.position).x);
    const to = pr.toGeo({ x: Math.max(...xs) - Math.min(...xs) + gap, y: 0 });
    const moved = Geo.translate(copy.points.map((p) => p.position), anchor, to);
    copy.points = copy.points.map((p, i) => ({ ...p, position: moved[i] }));
    // El punto al que mira va con ellos, a la misma distancia.
    if (copy.poi) copy.poi = Geo.translate([copy.poi], anchor, to)[0];
  } else if (copy.type === "photo" || copy.type === "pano" || copy.type === "commands") {
    copy.position = pr.toGeo({ x: gap, y: 0 });
  } else if (copy.type === "zone") {
    const xs = ZonePlanner.outline(copy).map((p) => pr.toLocal(p).x);
    copy.boundary = Geo.translate(copy.boundary, anchor, pr.toGeo({ x: Math.max(...xs) - Math.min(...xs) + gap, y: 0 }));
  } else if (copy.type === "facade") {
    const xs = FacadePlanner.points(copy).map((p) => pr.toLocal(p).x);
    copy.boundary = Geo.translate(copy.boundary, anchor, pr.toGeo({ x: Math.max(...xs) - Math.min(...xs) + 2 * FacadePlanner.standoff(copy) + gap, y: 0 }));
  }
  return copy;
}

const TYPE_NAMES = {
  map: "Mapa",
  corridor: "Corredor",
  orbit: "Órbita",
  waypoints: "Waypoints",
  photo: "Foto",
  pano: "Panorama",
  facade: "Fachada",
  commands: "Comandos",
  zone: "Zona restringida",
  gcp: "Puntos de control",
};

/** "Mapa", "Órbita"…: el nombre del tipo de componente. Alrededor de una estructura, la fachada es una inspección. */
export const typeName = (component) =>
  component.type === "facade" && component.face !== "line" ? "Inspección" : TYPE_NAMES[component.type] ?? `Componente nuevo (${component.type})`;

export const componentName = (component) => component.name || typeName(component);

/** Punto de referencia del componente: el centro del área, del corredor o de la órbita, el primer waypoint o el punto. */
export function anchorOf(component) {
  switch (component.type) {
    case "map":
      return component.boundary.length ? Geo.centroid(component.boundary) : null;
    case "corridor":
      return component.path.length ? Geo.centroid(component.path) : null;
    case "orbit":
      return component.center;
    case "waypoints":
      return component.points[0]?.position ?? null;
    case "photo":
    case "pano":
    case "commands":
      return component.position;
    case "facade":
      if (!component.boundary.length) return null;
      return component.face === "circle" ? component.boundary[0] : Geo.centroid(component.boundary);
    case "zone":
      if (!component.boundary.length) return null;
      return component.shape === "circle" ? component.boundary[0] : Geo.centroid(component.boundary);
    case "gcp":
      return component.points.length ? Geo.centroid(component.points.map((p) => p.position)) : null;
    default:
      return null;
  }
}

/** Sin marcarlo, el despegue va a esta distancia al sur del primer componente, para no tapar sus puntos. */
const AUTO_TAKEOFF_METERS = 20;
/** Con waypoints, una foto o una panorámica, el despegue automático va más lejos de su punto. */
const POINT_TAKEOFF_METERS = 40;

/** Despegue automático junto a un componente: al sur del área o de la órbita. */
export function autoTakeoff(component) {
  const anchor = anchorOf(component);
  // Una zona o unos puntos de control no se vuelan: no se despega junto a ellos.
  if (!anchor || neverFlies(component)) return null;
  const pr = projection(anchor);
  if (component.type === "map" || component.type === "corridor") {
    const points = component.type === "map" ? component.boundary : componentPoints(component);
    const south = Math.min(...points.map((p) => pr.toLocal(p).y));
    return pr.toGeo({ x: 0, y: south - AUTO_TAKEOFF_METERS });
  }
  if (component.type === "orbit") {
    const radius = Math.max(component.radius, component.finalRadius ?? 0);
    return pr.toGeo({ x: 0, y: -(radius + AUTO_TAKEOFF_METERS) });
  }
  if (component.type === "facade") {
    // Al sur de la estructura y de por donde vuela alrededor.
    const south = Math.min(...FacadePlanner.points(component).map((p) => pr.toLocal(p).y)) - FacadePlanner.standoff(component);
    return pr.toGeo({ x: 0, y: south - AUTO_TAKEOFF_METERS });
  }
  // Al sur del primer punto, lo bastante lejos para que la H no lo tape.
  return pr.toGeo({ x: 0, y: -POINT_TAKEOFF_METERS });
}

/** Dónde despega el dron: el que se marcó, o junto al primer componente que se vuela. */
export function takeoffOf(plan) {
  if (plan.takeoff) return plan.takeoff;
  const flown = plan.components.filter((c) => c.enabled);
  for (const component of [...flown, ...plan.components]) {
    const point = autoTakeoff(component);
    if (point) return point;
  }
  return null;
}

export function componentPlan(component, from = null) {
  switch (component.type) {
    case "map":
      return MapPlanner.plan(component, from);
    case "corridor":
      return CorridorPlanner.plan(component, from);
    case "orbit":
      return OrbitPlanner.plan(component, from);
    case "waypoints":
      return PointsPlanner.waypoints(component);
    case "photo":
      return PointsPlanner.photo(component);
    case "pano":
      return PointsPlanner.pano(component);
    case "facade":
      return FacadePlanner.plan(component, from);
    case "commands":
      return PointsPlanner.commands(component, from);
    default:
      return null;
  }
}

/** Altura al empezar el componente (los waypoints empiezan a la del primer punto). */
export const startAltitude = (component) =>
  component.type === "waypoints" ? (component.points[0]?.altitude ?? component.altitude) : component.altitude;

/** Altura al terminar el componente (una espiral puede acabar más alta o más baja). */
export function endAltitude(component) {
  if (component.type === "orbit") return component.finalAltitude ?? component.altitude;
  if (component.type === "waypoints") return component.points.at(-1)?.altitude ?? component.altitude;
  // En columnas, termina arriba o abajo según cuántas columnas haya.
  if (component.type === "facade") return FacadePlanner.plan(component)?.stations.at(-1)?.altitude ?? component.altitude;
  if (component.type === "commands") return commandAltitudes(component).at(-1);
  if (neverFlies(component)) return 0;
  return component.altitude;
}

/** Lo más alto del componente (de los waypoints, el punto más alto). */
export function highestAltitude(component) {
  if (component.type === "waypoints") return component.points.length ? Math.max(...component.points.map((p) => p.altitude)) : component.altitude;
  if (component.type === "facade") return FacadePlanner.highest(component);
  if (component.type === "commands") return Math.max(...commandAltitudes(component));
  if (neverFlies(component)) return 0;
  return Math.max(component.altitude, endAltitude(component));
}

/** Lo más bajo del componente (de los waypoints, el punto más bajo). */
export function lowestAltitude(component) {
  if (component.type === "waypoints") return component.points.length ? Math.min(...component.points.map((p) => p.altitude)) : component.altitude;
  if (component.type === "facade") return Math.min(component.altitude, component.finalAltitude);
  if (component.type === "commands") return Math.min(...commandAltitudes(component));
  if (neverFlies(component)) return 0;
  return Math.min(component.altitude, endAltitude(component));
}

export const PlanPlanner = {
  /**
   * Ruta completa del plan: cada componente con su ruta (empezando cerca de donde terminó el
   * anterior), los tránsitos entre ellos y los totales.
   */
  plan(plan) {
    // Cada componente calcula con la cámara del dron de la misión.
    bindDrone(plan);
    const takeoff = takeoffOf(plan);
    const items = [];
    const transits = [];
    let position = takeoff;
    // El piloto automático sube desde donde lo deja el despegue de DJI.
    let altitude = takeoff ? MotionTimes.TAKEOFF_ALTITUDE : 0;
    let flown = 0;
    let durationSeconds = 0;
    let lengthMeters = 0;
    let photoCount = 0;
    const zones = ZonePlanner.active(plan);
    const transit = (from, to, fromAltitude, toAltitude, kind) => {
      // Rodea las zonas que alcanzan su altura de crucero; de regreso a casa, también las de más
      // arriba (DJI puede subir a su altura de regreso).
      const cruise = Math.max(fromAltitude, toAltitude);
      const top = kind === "home" ? Infinity : cruise;
      // via: los puntos por donde pasa para rodear zonas (vacío = derecho).
      const via = ZonePlanner.detour(zones, from, to, cruise, top) ?? [];
      const horizontal = Geo.pathLength([from, ...via, to]);
      const seconds =
        kind === "home"
          ? homeSeconds([from, ...via, to], fromAltitude, plan.transitSpeed)
          : transitSeconds([from, ...via, to], cruise - fromAltitude, cruise - toAltitude, plan.transitSpeed);
      const t = { from, to, fromAltitude, toAltitude, kind, lengthMeters: horizontal, durationSeconds: seconds, via };
      transits.push(t);
      durationSeconds += seconds;
      lengthMeters += horizontal;
      return t;
    };

    plan.components.forEach((component, index) => {
      const result = componentPlan(component, position);
      // approach: el tránsito para llegar al inicio de este componente.
      const item = { component, index, number: index + 1, result: result?.path.length ? result : null, approach: null };
      items.push(item);
      if (!component.enabled || !item.result) return;
      const start = item.result.path[0];
      if (position) item.approach = transit(position, start, altitude, startAltitude(component), flown === 0 ? "takeoff" : "between");
      durationSeconds += item.result.durationSeconds;
      lengthMeters += item.result.lengthMeters;
      photoCount += item.result.photoCount;
      position = item.result.path.at(-1);
      altitude = endAltitude(component);
      flown++;
    });

    let home = null;
    // landingSeconds: el aterrizaje de DJI al final, después del regreso a casa o, con Aterrizar, donde termina.
    let landingSeconds = 0;
    if (flown > 0 && plan.finishAction === "GO_HOME" && takeoff) home = transit(position, takeoff, altitude, 0, "home");
    if (home) landingSeconds = MotionTimes.LANDING_ALIGN + MotionTimes.landing(homeAltitude(transitPath(home), altitude));
    else if (flown > 0 && plan.finishAction === "LAND") landingSeconds = MotionTimes.RELEASE + MotionTimes.landing(altitude);
    // takeoffSeconds: el despegue automático de DJI, antes del primer tránsito.
    const takeoffSeconds = flown > 0 && takeoff ? MotionTimes.TAKEOFF : 0;
    durationSeconds += landingSeconds + takeoffSeconds;
    return { takeoff, items, transits, home, landingSeconds, takeoffSeconds, flown, durationSeconds, lengthMeters, photoCount };
  },
};

/**
 * El regreso a casa al terminar (sin el aterrizaje): DJI vuelve en línea recta, subiendo a su
 * altura de regreso; si hay zonas en medio (`path` con más de dos puntos), el piloto automático
 * vuelve rodeándolas a `altitude` y DJI ya solo aterriza.
 */
export function homeSeconds(path, altitude, speed) {
  if (path.length > 2) return transitLegs(path, speed).reduce((sum, leg) => sum + leg.seconds, 0) + MotionTimes.goHome(0, altitude, speed);
  return MotionTimes.goHome(Geo.distance(path[0], path.at(-1)), altitude, speed);
}

/** La altura sobre casa cuando DJI empieza a aterrizar, después de `homeSeconds`. */
export const homeAltitude = (path, altitude) =>
  path.length > 2 ? altitude : MotionTimes.homeAltitude(Geo.distance(path[0], path.at(-1)), altitude);

/**
 * Un tránsito como lo vuela el piloto automático (FlightCompiler.transit): sube `climb` m donde
 * está, va tramo por tramo por `path` (girando quieto en cada esquina) y baja `descent` m al llegar.
 */
export const transitSeconds = (path, climb, descent, speed) =>
  MotionTimes.climb(climb) + transitLegs(path, speed).reduce((sum, leg) => sum + leg.seconds, 0) + MotionTimes.climb(descent);

/** Los tramos de un tránsito por `path` (sin los de menos de un metro, que no vuela): {from, to, seconds, turn}, con el giro en la esquina de antes. */
export function transitLegs(path, speed) {
  const legs = path
    .slice(1)
    .map((to, i) => [path[i], to])
    .filter(([a, b]) => Geo.distance(a, b) > MotionTimes.ARRIVAL);
  return legs.map(([a, b], i) => {
    const turn = i === 0 ? 0 : MotionTimes.turn(angleDifference(Geo.bearing(legs[i - 1][0], legs[i - 1][1]), Geo.bearing(a, b)));
    // `turn`: los segundos que gira quieto en la esquina de antes.
    return { from: a, to: b, seconds: turn + MotionTimes.straight(Geo.distance(a, b), speed), turn };
  });
}

/** Los puntos de un componente: las esquinas del área, el borde del corredor, el círculo de la órbita o los waypoints. */
export function componentPoints(component) {
  switch (component.type) {
    case "map":
      return component.boundary;
    case "corridor": {
      const outline = CorridorPlanner.outline(component);
      return outline.length ? outline : component.path;
    }
    case "orbit":
      return OrbitPlanner.plan(component)?.path ?? [];
    case "waypoints":
    case "gcp":
      return component.points.map((p) => p.position);
    case "photo":
    case "pano":
    case "commands":
      return component.position ? [component.position] : [];
    case "facade":
      return FacadePlanner.points(component);
    case "zone":
      return ZonePlanner.outline(component);
    default:
      return [];
  }
}

/** Todo el camino de un tránsito: de `from` a `to` pasando por los puntos que rodean zonas. */
export const transitPath = (t) => [t.from, ...(t.via ?? []), t.to];

// ---- Zonas restringidas (Zones.kt) ----

const norm = (v) => Math.sqrt(v.x * v.x + v.y * v.y);

/** Cálculos de geometría plana para las zonas, iguales a ZoneGeometry en Kotlin. */
const ZoneGeometry = {
  /** Si `p` está dentro del polígono (sus puntos en orden, sin repetir el primero). */
  inside(polygon, p) {
    let inside = false;
    for (let i = 0; i < polygon.length; i++) {
      const a = polygon[i];
      const b = polygon[(i + 1) % polygon.length];
      if (a.y > p.y !== b.y > p.y && p.x < a.x + ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y)) inside = !inside;
    }
    return inside;
  },

  /** Distancia de `p` al tramo de `a` a `b`. */
  segmentDistance(p, a, b) {
    const d = sub(b, a);
    const l = dotV(d, d);
    const t = l === 0 ? 0 : Math.min(1, Math.max(0, dotV(sub(p, a), d) / l));
    return norm(sub(add(a, scale(d, t)), p));
  },

  /** Si los tramos se cruzan de verdad (no solo se tocan). */
  segmentsCross(p, q, a, b) {
    const d1 = cross(sub(b, a), sub(p, a));
    const d2 = cross(sub(b, a), sub(q, a));
    const d3 = cross(sub(q, p), sub(a, p));
    const d4 = cross(sub(q, p), sub(b, p));
    return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
  },

  segmentsDistance(p, q, a, b) {
    if (ZoneGeometry.segmentsCross(p, q, a, b)) return 0;
    const sd = ZoneGeometry.segmentDistance;
    return Math.min(Math.min(sd(p, a, b), sd(q, a, b)), Math.min(sd(a, p, q), sd(b, p, q)));
  },
};

/** Una zona restringida en metros, alrededor del origen de una proyección (ZoneArea en Kotlin). */
class ZoneArea {
  constructor(zone, pr) {
    this.zone = zone;
    this.circle = zone.shape === "circle";
    this.low = zone.minAltitude ?? -Infinity;
    this.high = zone.maxAltitude ?? Infinity;
    if (this.circle) {
      this.center = pr.toLocal(zone.boundary[0]);
      this.radius = norm(sub(pr.toLocal(zone.boundary[1]), this.center));
      this.polygon = [];
    } else {
      this.center = { x: 0, y: 0 };
      this.radius = 0;
      this.polygon = zone.boundary.map(pr.toLocal);
    }
    // El rectángulo que la encierra.
    const xs = this.circle ? [this.center.x - this.radius, this.center.x + this.radius] : this.polygon.map((p) => p.x);
    const ys = this.circle ? [this.center.y - this.radius, this.center.y + this.radius] : this.polygon.map((p) => p.y);
    [this.left, this.right, this.bottom, this.top] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  }

  /**
   * Si a simple vista el tramo de `a` a `b` pasa a más de `meters` m de la zona: así, con cien zonas,
   * solo se miran los bordes de las que quedan cerca. Que no lo diga no quiere decir que pase cerca.
   */
  apart(a, b, meters) {
    const gap = Math.max(this.left - Math.max(a.x, b.x), Math.min(a.x, b.x) - this.right, this.bottom - Math.max(a.y, b.y), Math.min(a.y, b.y) - this.top);
    return gap > Math.max(0, meters);
  }

  /** Si la zona alcanza algo que vuela entre `bottom` y `top` m sobre el despegue. */
  reaches(bottom, top) {
    return bottom <= this.high && top >= this.low;
  }

  contains(p) {
    return this.circle ? norm(sub(p, this.center)) < this.radius : ZoneGeometry.inside(this.polygon, p);
  }

  /** Si el tramo de `a` a `b` entra en la zona. */
  crosses(a, b) {
    if (this.circle) return ZoneGeometry.segmentDistance(this.center, a, b) < this.radius;
    if (this.contains(a) || this.contains(b) || this.contains(scale(add(a, b), 0.5))) return true;
    const n = this.polygon.length;
    return this.polygon.some((_, i) => ZoneGeometry.segmentsCross(a, b, this.polygon[i], this.polygon[(i + 1) % n]));
  }

  /** Lo más cerca que pasa el tramo de `a` a `b` del borde de la zona (0 si entra). */
  distance(a, b) {
    if (this.crosses(a, b)) return 0;
    if (this.circle) return ZoneGeometry.segmentDistance(this.center, a, b) - this.radius;
    const n = this.polygon.length;
    return Math.min(...this.polygon.map((_, i) => ZoneGeometry.segmentsDistance(a, b, this.polygon[i], this.polygon[(i + 1) % n])));
  }

  /** Puntos para rodear la zona a `margin` m del borde: en las esquinas que salen y alrededor del círculo. */
  corners(margin) {
    if (this.circle) {
      const sides = ZonePlanner.CIRCLE_SIDES;
      const reach = (this.radius + margin) / Math.cos(Math.PI / sides);
      return Array.from({ length: sides }, (_, k) => {
        const angle = (2 * Math.PI * k) / sides;
        return add(this.center, scale({ x: Math.sin(angle), y: Math.cos(angle) }, reach));
      });
    }
    const polygon = this.polygon;
    const n = polygon.length;
    let area = 0;
    for (let i = 0; i < n; i++) area += cross(polygon[i], polygon[(i + 1) % n]);
    const turnSign = area > 0 ? 1 : -1;
    const out = [];
    for (let i = 0; i < n; i++) {
      const v = polygon[i];
      const d1 = sub(v, polygon[(i + n - 1) % n]);
      const d2 = sub(polygon[(i + 1) % n], v);
      if (norm(d1) < 1e-9 || norm(d2) < 1e-9) continue;
      const e1 = scale(d1, 1 / norm(d1));
      const e2 = scale(d2, 1 / norm(d2));
      if (cross(e1, e2) * turnSign <= 1e-9) continue;
      // Hacia afuera: a la derecha del borde si el contorno va contra reloj, a la izquierda si no.
      const n1 = scale({ x: e1.y, y: -e1.x }, turnSign);
      const n2 = scale({ x: e2.y, y: -e2.x }, turnSign);
      const bisector = add(n1, n2);
      const size = norm(bisector);
      if (size * size >= 2) {
        out.push(add(v, scale(bisector, (2 * margin) / (size * size))));
      } else {
        // Esquina muy aguda: dos puntos, uno pasado cada lado, para no alejarse de más.
        out.push(add(add(v, scale(n1, margin)), scale(e1, margin)));
        out.push(sub(add(v, scale(n2, margin)), scale(e2, margin)));
      }
    }
    return out;
  }
}

/** Zonas restringidas: el camino que las rodea y lo que de la misión entra en ellas (ZonePlanner en Kotlin). */
export const ZonePlanner = {
  /** Metros del borde de la zona por donde pasan los tránsitos que la rodean. */
  MARGIN: 10,
  /** Lados del polígono con que se rodea una zona redonda. */
  CIRCLE_SIDES: 16,

  hasShape: (zone) =>
    zone.shape === "circle" ? zone.boundary.length >= 2 && Geo.distance(zone.boundary[0], zone.boundary[1]) >= 0.5 : zone.boundary.length >= 3,

  /** Las zonas que cuentan: encendidas y ya marcadas. */
  active: (plan) => plan.components.filter((c) => c.type === "zone" && c.enabled && ZonePlanner.hasShape(c)),

  areas: (zones, pr) => zones.map((zone) => new ZoneArea(zone, pr)),

  /** El borde para dibujarla: el contorno, o el círculo cada 5°. */
  outline(zone) {
    if (zone.shape !== "circle") return zone.boundary;
    if (zone.boundary.length < 2) return zone.boundary.slice(0, 1);
    const pr = projection(zone.boundary[0]);
    const radius = norm(pr.toLocal(zone.boundary[1]));
    return Array.from({ length: 72 }, (_, i) => {
      const angle = (2 * Math.PI * i) / 72;
      return pr.toGeo(scale({ x: Math.sin(angle), y: Math.cos(angle) }, radius));
    });
  },

  /**
   * Por dónde ir de `from` a `to` (en metros) sin entrar en las zonas que alcanzan alturas entre
   * `bottom` y `top`: los puntos intermedios (vacío si se puede ir derecho), o null si no hay forma.
   * Es el camino más corto por fuera, a `margin` m de las esquinas. Con `room` (las zonas excluidas
   * de un mapa), tampoco pasa a menos de esos metros de una zona, ni derecho ni por una esquina. En
   * `known` queda lo que no depende de `from` ni de `to`, para preguntar muchas veces por las mismas
   * zonas: siempre con las mismas `areas`, alturas y `room`.
   */
  route(areas, from, to, bottom, top, margin = ZonePlanner.MARGIN, room = 0, known = new Map()) {
    const blocking = areas.filter((area) => area.reaches(bottom, top));
    if (room === 0 && !blocking.some((area) => area.crosses(from, to))) return [];
    if (blocking.some((area) => area.contains(from) || area.contains(to))) return null;
    // Cada tramo pasa al menos a la mitad del margen de las zonas, o a `room` (o tan cerca como ya estén sus puntas).
    const clear = (p) => blocking.reduce((least, area) => (area.apart(p, p, least) ? least : Math.min(least, area.distance(p, p))), Math.max(margin / 2, room));
    let around = known.get(margin);
    if (!around) {
      const corners = blocking
        .flatMap((area) => area.corners(margin))
        .filter((p) => !blocking.some((area) => !area.apart(p, p, room) && (area.contains(p) || (room > 0 && area.distance(p, p) < room))));
      // `seen`, de una esquina a cada otra: 0 = sin mirar, 1 = se puede ir, 2 = no.
      around = { corners, clearance: corners.map(clear), seen: [] };
      known.set(margin, around);
    }
    const { corners, clearance, seen } = around;
    const [clearFrom, clearTo] = [clear(from), clear(to)];
    const free = (a, b, need) =>
      // Si el tramo entra en la zona, la distancia es 0: solo hace falta mirarlo aparte sin margen.
      blocking.every((area) => area.apart(a, b, need) || (area.distance(a, b) >= need && (need > 0 || !area.crosses(a, b))));
    // Dos caminos igual de largos no se deciden por el redondeo: el mapa sale igual en el teléfono.
    const tie = room > 0 ? 1e-6 : 0;

    /** El camino más corto pasando solo por las esquinas `near` (sus índices): {via, length}, o null. */
    const shortest = (near) => {
      const nodes = [from, to, ...near.map((k) => corners[k])];
      const need = [clearFrom, clearTo, ...near.map((k) => clearance[k])];
      const open = (i, j) => {
        const wanted = Math.min(need[i], need[j]) - 1e-6;
        if (i < 2 || j < 2) return free(nodes[i], nodes[j], wanted);
        const row = (seen[near[i - 2]] ??= new Uint8Array(corners.length));
        row[near[j - 2]] ||= free(nodes[i], nodes[j], wanted) ? 1 : 2;
        return row[near[j - 2]] === 1;
      };
      const count = nodes.length;
      const best = new Array(count).fill(Infinity);
      const previous = new Array(count).fill(-1);
      const done = new Array(count).fill(false);
      best[0] = 0;
      for (;;) {
        let u = -1;
        for (let i = 0; i < count; i++) if (!done[i] && best[i] < Infinity && (u < 0 || best[i] < best[u] - tie)) u = i;
        if (u < 0) return null;
        if (u === 1) break;
        done[u] = true;
        for (let v = 0; v < count; v++) {
          if (done[v]) continue;
          const length = best[u] + norm(sub(nodes[v], nodes[u]));
          if (length < best[v] - tie && open(u, v)) {
            best[v] = length;
            previous[v] = u;
          }
        }
      }
      const via = [];
      for (let at = previous[1]; at > 0; at = previous[at]) via.unshift(nodes[at]);
      return { via, length: best[1] };
    };

    // Primero solo con las esquinas de cerca. Si el camino mide menos que `reach`, por las demás sería
    // más largo; si no, se busca otra vez con las de más lejos.
    const detours = corners.map((p) => norm(sub(p, from)) + norm(sub(to, p)));
    for (let reach = 1.5 * norm(sub(to, from)) + 50; ; reach *= 3) {
      const near = corners.map((_, k) => k).filter((k) => detours[k] <= reach);
      const found = shortest(near);
      if (found && found.length < reach - 1e-3) return found.via;
      if (near.length === corners.length) return found?.via ?? null;
    }
  },

  /** `route` con puntos geográficos. */
  detour(zones, from, to, bottom, top) {
    if (!zones.length) return [];
    const pr = projection(from);
    return ZonePlanner.route(ZonePlanner.areas(zones, pr), { x: 0, y: 0 }, pr.toLocal(to), bottom, top)?.map(pr.toGeo) ?? null;
  },

  /** Entre qué alturas vuela un componente; siguiendo el terreno puede ir a cualquiera. */
  band: (component) => (TerrainFollow.follows(component) ? [-Infinity, Infinity] : [lowestAltitude(component), highestAltitude(component)]),

  /**
   * Lo que entra en alguna zona: el despegue, la ruta de un componente, un tránsito (que no pudo
   * rodearla), el regreso a casa o el aterrizaje. {zone, message, at}, en el orden del vuelo.
   */
  violations(plan, result) {
    const zones = ZonePlanner.active(plan);
    const origin = result.takeoff;
    const covered = Exclusions.covered(result);
    if (!zones.length || !origin || (result.flown === 0 && !covered.length)) return [];
    const pr = projection(origin);
    const out = [];
    const home = { x: 0, y: 0 };
    const flown = result.items.filter((item) => item.component.enabled && item.result);
    for (const zone of zones) {
      const area = new ZoneArea(zone, pr);
      const zoneName = `«${componentName(zone)} ${plan.components.indexOf(zone) + 1}»`;
      const push = (message, at) => out.push({ zone, message, at: pr.toGeo(at) });
      // Un mapa que las zonas tapan entero no tiene ruta, pero hay que decir por qué.
      for (const item of covered) {
        const at = area.reaches(...ZonePlanner.band(item.component)) ? Exclusions.overlap(item.component, zone) : null;
        if (at) push(`${componentName(item.component)} ${item.number} no se vuela: queda dentro de ${zoneName}`, pr.toLocal(at));
      }
      if (!flown.length) continue;
      const cruises = [flown[0].approach, result.home].filter(Boolean).map((t) => Math.max(t.fromAltitude, t.toAltitude));
      if (area.contains(home) && area.reaches(0, cruises.length ? Math.max(...cruises) : 0)) push(`El despegue está dentro de ${zoneName}`, home);

      for (const item of flown) {
        const name = `${componentName(item.component)} ${item.number}`;
        if (item.approach) {
          const at = transitHit(area, item.approach, pr);
          if (at) push(`El camino hacia ${name} entra en ${zoneName}`, at);
        }
        const [bottom, top] = ZonePlanner.band(item.component);
        if (area.reaches(bottom, top)) {
          const at = firstInside(area, item.result.path.map(pr.toLocal));
          if (at) push(`La ruta de ${name} entra en ${zoneName}`, at);
        }
      }
      if (result.home) {
        const at = transitHit(area, result.home, pr);
        if (at) push(`El regreso a casa entra en ${zoneName}`, at);
      }
      if (plan.finishAction === "LAND") {
        const last = flown.at(-1);
        const end = pr.toLocal(last.result.path.at(-1));
        if (area.contains(end) && area.reaches(0, endAltitude(last.component))) push(`El aterrizaje está dentro de ${zoneName}`, end);
      }
    }
    return out;
  },
};

/**
 * Lo que un mapa tiene que esquivar: sus zonas excluidas (`exclusions`: polígonos dibujados en el
 * mapa) y las zonas restringidas de la misión que alcanzan su altura (`avoid`, que pone `bind` y no
 * se guarda). Las cuentas están en exclusions.js. Igual que Exclusions en Kotlin.
 */
export const Exclusions = {
  /** Una zona excluida cuenta con tres esquinas y algo de área (m²): antes se está dibujando. */
  MIN_AREA: 0.1,

  counts: (polygon) => polygon.length >= 3 && Geo.area(polygon) >= Exclusions.MIN_AREA,

  /** Las zonas excluidas del mapa que cuentan, como zonas restringidas a cualquier altura. */
  own: (mission) =>
    (mission.exclusions ?? [])
      .filter(Exclusions.counts)
      .map((polygon) => Exclusions.shape({ shape: "polygon", boundary: polygon.filter((p, i) => Geo.distance(p, polygon.at(i - 1)) > 0.01) })),

  /** Solo la figura de una zona, sin su nombre ni su identificador. */
  shape: ({ shape, boundary, minAltitude = null, maxAltitude = null }) => ({ type: "zone", shape, boundary, minAltitude, maxAltitude }),

  /** Todo lo que esquiva el mapa: sus zonas excluidas y las restringidas que lo alcanzan. */
  of: (mission) => [...Exclusions.own(mission), ...(mission.avoid ?? [])],

  /** Le da a cada mapa las zonas restringidas encendidas que alcanzan su altura; siguiendo el terreno, todas. */
  bind(plan) {
    const zones = ZonePlanner.active(plan);
    for (const c of plan.components) {
      if (c.type !== "map") continue;
      const [bottom, top] = ZonePlanner.band(c);
      const avoid = zones.filter((zone) => bottom <= (zone.maxAltitude ?? Infinity) && top >= (zone.minAltitude ?? -Infinity)).map(Exclusions.shape);
      if (avoid.length) c.avoid = avoid;
      else if (c.avoid) delete c.avoid;
    }
  },

  /**
   * Si la ruta `path` del mapa toca lo que tiene que esquivar: pasa a menos de CLEARANCE m de una
   * zona excluida o entra en una restringida.
   */
  touched(mission, path) {
    const own = Exclusions.own(mission);
    const avoid = mission.avoid ?? [];
    if (!path.length || own.length + avoid.length === 0) return false;
    const pr = projection(Geo.centroid(mission.boundary));
    const points = path.map(pr.toLocal);
    const some = (check) => points.some((p, i) => i > 0 && check(points[i - 1], p));
    return (
      ZonePlanner.areas(own, pr).some((area) => some((a, b) => area.distance(a, b) < CLEARANCE)) ||
      ZonePlanner.areas(avoid, pr).some((area) => some((a, b) => area.crosses(a, b)))
    );
  },

  /**
   * Las líneas de un mapa cortadas para no entrar en las zonas, en el orden en que se vuelan:
   * {legs, unreached}. `lines`: las líneas enteras de cada pasada, como salen de gridLegs;
   * `spacing`: metros entre fotos (null = sin fotos); `grid`: con las fotos en los cruces, el rumbo,
   * la separación y las divisiones de cada pasada; `from`: de dónde viene el dron.
   */
  cutLegs(mission, lines, passes, spacing, grid, from) {
    const pr = projection(Geo.centroid(mission.boundary));
    const areas = ZonePlanner.areas(Exclusions.of(mission), pr);
    // Todas estas zonas alcanzan el mapa, también las que empiezan a cierta altura.
    const known = new Map();
    const link = linker(areas, (a, b, margin, room) => ZonePlanner.route(areas, a, b, -Infinity, Infinity, margin, room, known));
    const minimum = minimumPiece(spacing ?? MapPlanner.spacing(mission, mission.direction).photo);
    const start = mission.start ?? from;
    let near = start ? pr.toLocal(start) : null;
    let legs = [];
    let unreached = 0;
    lines.forEach((passLines, pass) => {
      const heading = rad(passes[pass].direction);
      const axis = { x: Math.sin(heading), y: Math.cos(heading) };
      let pieces = passLines.map((line, i) => {
        // gridLegs alterna el sentido de las líneas; aquí todas van hacia el rumbo de la pasada.
        const [first, last] = i % 2 === 1 ? [line.end, line.start] : [line.start, line.end];
        const a = pr.toLocal(first);
        const b = pr.toLocal(last);
        const length = lengthV(sub(b, a));
        const along = length > 0 ? scale(sub(b, a), 1 / length) : axis;
        const at = (u) => add(a, scale(along, u));
        const base = dotV(a, axis);
        return freePieces(areas, a, along, 0, length, minimum)
          .map((it) => ({
            from: base + it.from,
            to: base + it.to,
            cut: it.cut,
            a: at(it.from),
            b: at(it.to),
            leg: it.cut ? { ...line, start: pr.toGeo(at(it.from)), end: pr.toGeo(at(it.to)) } : { ...line, start: first, end: last },
          }))
          // Por si acaso: un pedazo que no quede bien afuera no se vuela.
          .filter((it) => areas.every((area) => area.distance(it.a, it.b) >= CLEARANCE / 2));
      });
      if (grid) pieces = crossingPieces(mission.boundary, grid, pass, legs, pieces);
      else if (spacing) for (const it of pieces.flat()) if (it.cut) it.leg.photos = centeredPhotos(it.to - it.from, spacing);
      const ordered = orderCells(cellsOf(pieces), near, legs.length > 0, link);
      unreached += ordered.unreached;
      legs = legs.concat(
        ordered.legs.map(({ piece: { leg }, flipped, via }) => {
          if (!flipped) return { ...leg, via: via.map(pr.toGeo) };
          const photos = leg.photos ? { photos: leg.photos.map((f) => 1 - f).reverse() } : null;
          return { ...leg, start: leg.end, end: leg.start, ...photos, via: via.map(pr.toGeo) };
        }),
      );
      if (ordered.legs.length) near = ordered.legs.at(-1).end;
    });
    return { legs, unreached };
  },

  /** Los m² del mapa sin lo que tapan las zonas que esquiva. */
  freeArea(mission) {
    const holes = Exclusions.of(mission);
    const area = Geo.area(mission.boundary);
    if (!holes.length || mission.boundary.length < 3) return area;
    const pr = projection(Geo.centroid(mission.boundary));
    const covered = coveredArea(mission.boundary.map(pr.toLocal), holes.map((zone) => ZonePlanner.outline(zone).map(pr.toLocal)));
    return Math.max(0, area - covered);
  },

  /**
   * Las zonas excluidas para exportar el área: `holes`, las que quedan enteras adentro y sin
   * tocarse, que van como huecos del polígono (dando la vuelta al revés que el borde); `apart`, las
   * demás.
   */
  rings(mission) {
    const polygons = Exclusions.own(mission).map((zone) => zone.boundary);
    if (!polygons.length || mission.boundary.length < 3) return { holes: [], apart: polygons };
    const pr = projection(Geo.centroid(mission.boundary));
    const local = polygons.map((polygon) => polygon.map(pr.toLocal));
    const outer = mission.boundary.map(pr.toLocal);
    const touch = (p, q) => p.some((a, i) => q.some((c, j) => ZoneGeometry.segmentsDistance(a, p[(i + 1) % p.length], c, q[(j + 1) % q.length]) === 0));
    const turn = (p) => p.reduce((sum, a, i) => sum + cross(a, p[(i + 1) % p.length]), 0);
    const holes = [];
    const apart = [];
    polygons.forEach((polygon, i) => {
      const own = local[i];
      const alone = local.every((other, j) => j === i || (!touch(own, other) && !ZoneGeometry.inside(other, own[0]) && !ZoneGeometry.inside(own, other[0])));
      if (!alone || touch(own, outer) || !ZoneGeometry.inside(outer, own[0])) apart.push(polygon);
      else holes.push(turn(own) > 0 === turn(outer) > 0 ? [...polygon].reverse() : polygon);
    });
    return { holes, apart };
  },

  /** Un punto del mapa dentro de la zona restringida, o null si no se tocan. */
  overlap(mission, zone) {
    const outline = ZonePlanner.outline(zone);
    const pr = projection(Geo.centroid(mission.boundary));
    if (coveredArea(mission.boundary.map(pr.toLocal), [outline.map(pr.toLocal)]) <= 0) return null;
    const area = new ZoneArea(zone, pr);
    return mission.boundary.find((p) => area.contains(pr.toLocal(p))) ?? Geo.centroid(outline);
  },

  /** Los mapas encendidos que no se vuelan porque lo que tienen que esquivar los tapa enteros. */
  covered: (result) =>
    result.items.filter(
      ({ component: c, result: route }) => c.type === "map" && c.enabled && !route && c.boundary.length >= 3 && Exclusions.of(c).length > 0 && MapPlanner.plan(c).cut,
    ),

  /** Lo que hay que decir de los mapas con zonas excluidas: {component, message}. */
  warnings(result) {
    const out = [];
    for (const { component, number, result: route } of result.items) {
      if (component.type !== "map" || !component.enabled || !route?.unreached) continue;
      out.push({ component, message: `${componentName(component)} ${number}: ${Exclusions.unreachedText(route.unreached)}` });
    }
    for (const { component, number } of Exclusions.covered(result)) {
      // Dentro de una zona restringida ya lo dice ZonePlanner.violations.
      if ((component.avoid ?? []).some((zone) => Exclusions.overlap(component, zone))) continue;
      out.push({ component, message: `${componentName(component)} ${number} no se vuela: sus zonas excluidas lo tapan entero` });
    }
    return out;
  },

  unreachedText: (count) =>
    count === 1
      ? "un pedazo de línea queda encerrado entre zonas excluidas y no se vuela"
      : `${count} pedazos de línea quedan encerrados entre zonas excluidas y no se vuelan`,
};

/**
 * Las fotos en los cruces para los pedazos de una pasada cortada (0 = la primera), en `leg.photos`.
 * `flown`: los tramos de la primera pasada, ya ordenados. Un pedazo tan corto que no tiene ningún
 * cruce lleva una foto a la mitad; uno al que la otra pasada ya le tomó todas no se vuela.
 */
function crossingPieces(boundary, grid, pass, flown, lines) {
  const photosOf = (first, second) =>
    MapPlanner.crossingPhotos(boundary, grid.directions, grid.lines, grid.divisions, first, second).slice(pass === 1 ? first.length : 0);
  const pieces = lines.flat();
  const whole = pieces.map((it) => it.leg);
  const all = pass === 0 ? photosOf(whole, []) : photosOf([], whole);
  const left = pass === 0 ? all : photosOf(flown, whole);
  pieces.forEach((piece, i) => {
    piece.leg = { ...piece.leg, photos: all[i].photos.length ? left[i].photos : [0.5] };
  });
  return lines.map((line) => line.filter((piece) => !piece.cut || piece.leg.photos.length > 0));
}

/**
 * Dónde entra un tránsito en la zona: en su tramo recto a la altura de crucero (el regreso a casa
 * puede ir más alto) o al subir o bajar en sus puntas. null si no entra.
 */
function transitHit(area, transit, pr) {
  const cruise = Math.max(transit.fromAltitude, transit.toAltitude);
  const top = transit.kind === "home" ? Infinity : cruise;
  const points = transitPath(transit).map(pr.toLocal);
  const from = points[0];
  const to = points.at(-1);
  if (area.contains(from) && area.reaches(transit.fromAltitude, top)) return from;
  if (area.reaches(cruise, top)) {
    for (let i = 1; i < points.length; i++) if (area.crosses(points[i - 1], points[i])) return points[i - 1];
  }
  if (transit.kind !== "home" && area.contains(to) && area.reaches(transit.toAltitude, cruise)) return to;
  return null;
}

/** El primer punto de la ruta dentro de la zona, o el inicio del primer tramo que la cruza. */
function firstInside(area, path) {
  if (path.length === 1) return area.contains(path[0]) ? path[0] : null;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1];
    const b = path[i];
    if (area.crosses(a, b)) return area.contains(b) && !area.contains(a) ? b : a;
  }
  return null;
}

/**
 * Todos los puntos del plan, con el despegue aunque sea automático, para encuadrarlo en el mapa y bajar
 * el suelo de la zona. Los puntos de control solo cuentan si no hay nada más: uno mal copiado, que cae a
 * kilómetros, no debe estorbar.
 */
export function planPoints(plan) {
  const flown = plan.components.filter((c) => c.type !== "gcp").flatMap(componentPoints);
  const points = flown.length ? flown : plan.components.flatMap(componentPoints);
  const takeoff = takeoffOf(plan);
  if (takeoff) points.push(takeoff);
  return points;
}

export const hasGeometry = (plan) => plan.components.some((c) => anchorOf(c));

// ---- Seguir el terreno ----

/**
 * Mosaicos de elevación "Terrarium" (AWS Terrain Tiles, libres y sin clave): cada píxel guarda la
 * altura como R·256 + G + B/256 − 32768 metros. A zoom 14 cada píxel mide unos 9 m, como los datos
 * del USGS en Puerto Rico (10 m). Lo mismo que TerrariumTiles en Kotlin.
 */
export const TerrariumTiles = {
  ZOOM: 14,
  SIZE: 256,

  url: (x, y) => `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/14/${x}/${y}.png`,

  /** La altura de un píxel. El mar cuenta como 0: los datos traen la profundidad del fondo. */
  height: (r, g, b) => Math.max(0, r * 256 + g + b / 256 - 32768),

  /** Posición del punto en píxeles del mundo a zoom 14 (x hacia el este, y hacia el sur). */
  worldPixel([lat, lon]) {
    const n = TerrariumTiles.SIZE * 2 ** TerrariumTiles.ZOOM;
    const phi = rad(Math.min(85, Math.max(-85, lat)));
    return [((lon + 180) / 360) * n, ((1 - Math.log(Math.tan(phi) + 1 / Math.cos(phi)) / Math.PI) / 2) * n];
  },

  /** Los mosaicos [x, y] que cubren los puntos con `marginMeters` alrededor. */
  tilesFor(points, marginMeters) {
    if (!points.length) return [];
    const lats = points.map((p) => p[0]);
    const lons = points.map((p) => p[1]);
    const south = Math.min(...lats) - marginMeters / METERS_PER_DEG;
    const north = Math.max(...lats) + marginMeters / METERS_PER_DEG;
    const lonMargin = marginMeters / (METERS_PER_DEG * Math.cos(rad(points[0][0])));
    const [x0, y0] = TerrariumTiles.worldPixel([north, Math.min(...lons) - lonMargin]);
    const [x1, y1] = TerrariumTiles.worldPixel([south, Math.max(...lons) + lonMargin]);
    const size = TerrariumTiles.SIZE;
    const tiles = [];
    for (let x = Math.floor(x0 / size); x <= Math.floor(x1 / size); x++) {
      for (let y = Math.floor(y0 / size); y <= Math.floor(y1 / size); y++) tiles.push([x, y]);
    }
    return tiles;
  },
};

/**
 * El terreno de los mosaicos que haya: `tile(x, y)` da las alturas del mosaico (256 × 256, fila
 * por fila) o null. Interpola entre los cuatro píxeles más cercanos; null si falta alguno.
 */
export function tileTerrain(tile) {
  const size = TerrariumTiles.SIZE;
  const mod = (a, n) => ((a % n) + n) % n;
  const h = (x, y) => {
    const heights = tile(Math.floor(x / size), Math.floor(y / size));
    return heights ? heights[mod(y, size) * size + mod(x, size)] : null;
  };
  return {
    elevation(point) {
      const [px, py] = TerrariumTiles.worldPixel(point);
      // El valor de cada píxel es el de su centro.
      const fx = px - 0.5;
      const fy = py - 0.5;
      const x0 = Math.floor(fx);
      const y0 = Math.floor(fy);
      const tx = fx - x0;
      const ty = fy - y0;
      const a = h(x0, y0);
      const b = h(x0 + 1, y0);
      const c = h(x0, y0 + 1);
      const d = h(x0 + 1, y0 + 1);
      if (a === null || b === null || c === null || d === null) return null;
      return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
    },
  };
}

/** Faltan los datos del terreno donde hacen falta para seguirlo. */
export class TerrainMissingError extends Error {}

/** Seguir el terreno: la altura de un componente se mide sobre el suelo de cada punto, como en Dronelink. */
export const TerrainFollow = {
  /** Cada cuántos metros se mira el suelo. */
  STEP: 5,
  /** En los tránsitos de una misión que sigue el terreno, lo mínimo sobre el suelo más alto del camino. */
  TRANSIT_CLEARANCE: 30,
  MISSING: "Faltan los datos del terreno de esta zona",
  TYPES: ["map", "corridor", "waypoints", "photo", "pano"],

  follows: (component) => TerrainFollow.TYPES.includes(component.type) && component.terrainFollow === true,

  /** Si algún componente que se vuela sigue el terreno. */
  needed: (plan) => plan.components.some((c) => c.enabled && TerrainFollow.follows(c)),

  /**
   * El suelo con el despegue como altura 0: `ground(p)` es la altura del suelo sobre el despegue y
   * `altitude(p, agl)` la del dron para ir `agl` m sobre el suelo. Lanzan TerrainMissingError sin datos.
   */
  reference(terrain, takeoffGround) {
    const ground = (point) => {
      const elevation = terrain.elevation(point);
      if (elevation === null || elevation === undefined) throw new TerrainMissingError(TerrainFollow.MISSING);
      return elevation - takeoffGround;
    };
    return { terrain, takeoffGround, ground, altitude: (point, agl) => agl + ground(point) };
  },

  /**
   * El suelo y la altura del dron a lo largo de `path` cada STEP m: [{distance, ground, altitude, position}],
   * todo sobre el despegue. `agl`: la altura sobre el suelo en cada punto de `path`.
   */
  alongRoute(ref, path, agl) {
    if (!path.length) return [];
    const first = ref.ground(path[0]);
    const points = [{ distance: 0, ground: first, altitude: agl[0] + first, position: path[0] }];
    let walked = 0;
    for (let i = 1; i < path.length; i++) {
      const length = Geo.distance(path[i - 1], path[i]);
      const n = Math.max(1, Math.ceil(length / TerrainFollow.STEP - 1e-9));
      const proj = projection(path[i - 1]);
      const to = proj.toLocal(path[i]);
      for (let k = 1; k <= n; k++) {
        const f = k / n;
        const position = proj.toGeo({ x: to.x * f, y: to.y * f });
        const ground = ref.ground(position);
        points.push({ distance: walked + length * f, ground, altitude: agl[i - 1] + (agl[i] - agl[i - 1]) * f + ground, position });
      }
      walked += length;
    }
    return points;
  },

  /** La altura sobre el suelo en cada punto de la ruta `path` del componente (o de toda su ruta, `route`). */
  aglAlong: (component, path, route = null) =>
    route?.moves
      ? route.altitudes
      : component.type === "waypoints" && component.points.length === path.length
        ? component.points.map((p) => p.altitude)
        : path.map(() => component.altitude),

  /** El suelo más alto (sobre el despegue) en línea recta de `from` a `to`. */
  highestGround(ref, from, to) {
    const proj = projection(from);
    const end = proj.toLocal(to);
    const n = Math.max(1, Math.ceil(Math.hypot(end.x, end.y) / TerrainFollow.STEP - 1e-9));
    let highest = -Infinity;
    for (let i = 0; i <= n; i++) highest = Math.max(highest, ref.ground(proj.toGeo({ x: (end.x * i) / n, y: (end.y * i) / n })));
    return highest;
  },

  /** Los puntos alrededor de los que hacen falta datos del suelo: la ruta de cada componente y el despegue. */
  points(plan) {
    return planPoints(plan);
  },
};

// ---- Revisión antes de volar ----

/**
 * La ruta entera sobre el suelo, como la revisión de Waypoint Studio antes de volar: lo más cerca
 * del suelo que pasa, si sube a más de 120 m sobre él (lo que permite la FAA), si una loma tapa el
 * dron desde el despegue (se puede perder la señal) y lo más lejos que llega. El suelo es el de
 * Terrarium, sin árboles ni edificios. Igual que RouteCheck en Kotlin.
 */
export const RouteCheck = {
  /** Cada cuántos metros de ruta se mira el suelo. */
  STEP: 10,
  /** Cada cuántos metros se mira el suelo entre el despegue y el dron. */
  SIGHT_STEP: 10,
  /** El control, sobre el suelo del despegue (m). */
  PILOT_HEIGHT: 1.5,
  /** Cerca del piloto y del dron el suelo no tapa (los datos son cada 10 m). */
  NEAR: 20,
  /** Más cerca del suelo que esto (m) es poco margen para árboles, postes y edificios. */
  LOW: 10,
  /** 400 pies, el máximo sobre el suelo de la FAA. */
  LEGAL: 121.9,
  /** Más lejos que esto (m) un Mini casi no se ve. */
  FAR: 500,

  /**
   * `timeline`: FlightPreview.timeline(plan), desde su despegue. `ref`: TerrainFollow.reference con
   * el suelo del despegue. Da {lowest, highest, farthest, hidden, length} o null sin despegue; cada
   * uno con `position` y `label` (el tramo); `hidden.length` = metros de ruta tapados. Lanza
   * TerrainMissingError si falta el suelo.
   */
  check(plan, timeline, ref) {
    const pilot = timeline.takeoff;
    if (!pilot) return null;
    // Siguiendo el terreno, el piloto automático va de un componente a otro 30 m sobre lo más alto.
    const terrainPlan = TerrainFollow.needed(plan);
    const sight = projection(pilot);
    let lowest = null;
    let highest = null;
    let farthest = null;
    let hidden = null;
    let length = 0;
    const visible = (v, distance, atl) => {
      const span = distance - 2 * RouteCheck.NEAR;
      if (span <= 0) return true;
      const n = Math.max(1, Math.ceil(span / RouteCheck.SIGHT_STEP - 1e-9));
      for (let j = 0; j <= n; j++) {
        const f = (RouteCheck.NEAR + (span * j) / n) / distance;
        const line = RouteCheck.PILOT_HEIGHT + (atl - RouteCheck.PILOT_HEIGHT) * f;
        if (ref.ground(sight.toGeo({ x: v.x * f, y: v.y * f })) > line) return false;
      }
      return true;
    };
    const look = (segment, position, altitude, weight, follows) => {
      const ground = ref.ground(position);
      const agl = follows ? altitude : altitude - ground;
      const atl = follows ? altitude + ground : altitude;
      const label = segment.label;
      length += weight;
      if (!lowest || agl < lowest.agl) lowest = { agl, position, label };
      if (!highest || agl > highest.agl) highest = { agl, position, label };
      const v = sight.toLocal(position);
      const distance = Math.hypot(v.x, v.y);
      if (!farthest || distance > farthest.distance) farthest = { distance, position, label };
      if (!visible(v, distance, atl)) {
        hidden ??= { length: 0, position, label };
        hidden.length += weight;
      }
    };
    for (const segment of timeline.segments) {
      if (terrainPlan && segment.kind === "transit") continue;
      const { from, to } = segment;
      const follows = segment.kind !== "transit" && !!segment.component && TerrainFollow.follows(segment.component);
      const meters = Geo.distance(from.position, to.position);
      if (meters < 0.5) {
        // Subir o bajar en el lugar (el despegue, el aterrizaje, los tránsitos) se mira en los tramos de al lado.
        if (Math.abs(to.altitude - from.altitude) <= 0.01) look(segment, from.position, from.altitude, 0, follows);
        continue;
      }
      const n = Math.max(1, Math.ceil(meters / RouteCheck.STEP - 1e-9));
      const proj = projection(from.position);
      const end = proj.toLocal(to.position);
      for (let k = 0; k <= n; k++) {
        const f = k / n;
        look(segment, proj.toGeo({ x: end.x * f, y: end.y * f }), from.altitude + (to.altitude - from.altitude) * f, k ? meters / n : 0, follows);
      }
    }
    return lowest ? { lowest, highest, farthest, hidden, length } : null;
  },

  /** Lo que dice la revisión: [{level ok|warn|block, text, position}], lo más grave primero. */
  issues(result) {
    if (!result) return [];
    const { lowest, highest, farthest, hidden } = result;
    const list = [];
    if (lowest.agl < 0) {
      list.push({ level: "block", text: `«${lowest.label}» pasa ${num(-lowest.agl)} m por debajo del suelo: sube la altura`, position: lowest.position });
    } else if (lowest.agl < RouteCheck.LOW) {
      list.push({ level: "warn", text: `«${lowest.label}» pasa a solo ${num(lowest.agl)} m del suelo, y los datos no tienen árboles ni edificios`, position: lowest.position });
    } else {
      list.push({ level: "ok", text: `Lo más bajo: ${num(lowest.agl)} m sobre el suelo, en «${lowest.label}»`, position: lowest.position });
    }
    if (highest.agl > RouteCheck.LEGAL) {
      list.push({ level: "warn", text: `«${highest.label}» llega a ${num(highest.agl)} m sobre el suelo: más de los 120 m (400 pies) que permite la FAA`, position: highest.position });
    }
    if (hidden) {
      const where = hidden.length >= 1 ? ` (${meterText(hidden.length)} de ruta)` : "";
      list.push({ level: "warn", text: `El terreno tapa el dron desde el despegue en «${hidden.label}»${where}: puede perder la señal`, position: hidden.position });
    } else {
      list.push({ level: "ok", text: "El despegue ve toda la ruta (sin contar árboles ni edificios)" });
    }
    if (farthest.distance > RouteCheck.FAR) {
      list.push({ level: "warn", text: `Llega a ${meterText(farthest.distance)} del despegue: tan lejos un Mini casi no se ve, lleva un observador`, position: farthest.position });
    } else {
      list.push({ level: "ok", text: `Lo más lejos: ${meterText(farthest.distance)} del despegue`, position: farthest.position });
    }
    const rank = { block: 0, warn: 1, ok: 2 };
    return list.sort((a, b) => rank[a.level] - rank[b.level]);
  },
};

/** "850 m" o "1.2 km". */
const meterText = (meters) => (meters >= 1000 ? `${num(meters / 1000, 1)} km` : `${num(meters)} m`);

/**
 * Las horas del sol: salida, puesta, crepúsculo civil y hora dorada (sol a menos de 6° del
 * horizonte), con las fórmulas de Astronomy Answers que usa SunCalc. Igual que Sun en Kotlin.
 */
export const Sun = {
  /**
   * Las del día de `time` (ms) en `position`, en ms: {dawn, sunrise, goldenMorning, noon,
   * goldenEvening, sunset, dusk}; null lo que ese día no pasa (cerca de los polos). `sunAlways` y
   * `civilAlways` dicen, cuando no pasa, si el sol (o la luz civil) está todo el día arriba o abajo.
   */
  times(time, [lat, lon]) {
    const DAY = 86400000;
    const J1970 = 2440588;
    const J2000 = 2451545;
    const J0 = 0.0009;
    const tilt = rad(23.4397);
    const lw = rad(-lon);
    const phi = rad(lat);
    const days = time / DAY - 0.5 + J1970 - J2000;
    const cycle = Math.floor(days - J0 - lw / (2 * Math.PI) + 0.5);
    const approx = (hourAngle) => J0 + (hourAngle + lw) / (2 * Math.PI) + cycle;
    const ds = approx(0);
    const M = rad(357.5291 + 0.98560028 * ds);
    const L = M + rad(1.9148 * Math.sin(M) + 0.02 * Math.sin(2 * M) + 0.0003 * Math.sin(3 * M)) + rad(102.9372) + Math.PI;
    const dec = Math.asin(Math.sin(tilt) * Math.sin(L));
    const transit = (j) => J2000 + j + 0.0053 * Math.sin(M) - 0.0069 * Math.sin(2 * L);
    const fromJulian = (j) => (j + 0.5 - J1970) * DAY;
    const noon = transit(ds);
    /** [sube, baja, siempre] cuando el sol pasa por `degrees` sobre el horizonte; si no pasa, siempre = "up" o "down". */
    const crossing = (degrees) => {
      const w = (Math.sin(rad(degrees)) - Math.sin(phi) * Math.sin(dec)) / (Math.cos(phi) * Math.cos(dec));
      if (w < -1) return [null, null, "up"];
      if (w > 1) return [null, null, "down"];
      const set = transit(approx(Math.acos(w)));
      return [fromJulian(noon - (set - noon)), fromJulian(set), null];
    };
    const [sunrise, sunset, sunAlways] = crossing(-0.833);
    const [dawn, dusk, civilAlways] = crossing(-6);
    const [goldenMorning, goldenEvening] = crossing(6);
    return { dawn, sunrise, goldenMorning, noon: fromJulian(noon), goldenEvening, sunset, dusk, sunAlways, civilAlways };
  },

  /** "day", "twilight" (entre la puesta y el fin de la luz civil, o al revés) o "night" a la hora `time`. */
  phase(times, time) {
    if (times.sunAlways === "up" || (times.sunrise !== null && time >= times.sunrise && time <= times.sunset)) return "day";
    if (times.civilAlways === "up" || (times.dawn !== null && time >= times.dawn && time <= times.dusk)) return "twilight";
    return "night";
  },
};

/**
 * El pronóstico del tiempo para volar, de Open-Meteo (libre y sin clave): viento a 10, 80 y 120 m,
 * ráfagas, lluvia y temperatura hora por hora. Igual que Weather en Kotlin.
 */
export const Weather = {
  /** El viento que aguanta el Mini 4 Pro (m/s, nivel 5 de DJI); el de cada dron, droneWeather. */
  LIMIT: 10.7,
  /** Desde aquí (m/s) gasta bastante más batería y le cuesta volver contra el viento. */
  STRONG: 8,
  /** Probabilidad de lluvia (%) que ya merece aviso. */
  RAIN: 50,
  /** Temperaturas en las que vuela el Mini 4 Pro (°C); las de cada dron, droneWeather. */
  COLD: -10,
  HOT: 40,
  HEIGHTS: [10, 80, 120],

  url([lat, lon]) {
    const hourly = "temperature_2m,precipitation_probability,weather_code,wind_speed_10m,wind_speed_80m,wind_speed_120m,wind_direction_10m,wind_gusts_10m";
    return `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(3)}&longitude=${lon.toFixed(3)}&hourly=${hourly}&wind_speed_unit=ms&timeformat=unixtime&timezone=GMT&forecast_days=2`;
  },

  /** Las horas del pronóstico de Open-Meteo: [{time (ms), temperature, rain, code, wind: [10, 80, 120 m], direction, gust}]. */
  parse(json) {
    const h = json?.hourly;
    if (!h || !Array.isArray(h.time)) return [];
    const at = (key, i) => (typeof h[key]?.[i] === "number" ? h[key][i] : null);
    const hours = [];
    h.time.forEach((t, i) => {
      const wind = [at("wind_speed_10m", i), at("wind_speed_80m", i), at("wind_speed_120m", i)];
      if (typeof t !== "number" || wind[0] === null) return;
      hours.push({
        time: t * 1000,
        temperature: at("temperature_2m", i),
        rain: at("precipitation_probability", i),
        code: at("weather_code", i),
        wind,
        direction: at("wind_direction_10m", i),
        gust: at("wind_gusts_10m", i),
      });
    });
    return hours;
  },

  /** El viento a `altitude` m: entre las alturas que da el pronóstico, en línea recta. */
  windAt(hour, altitude) {
    const known = Weather.HEIGHTS.map((height, i) => [height, hour.wind[i]]).filter(([, v]) => v !== null);
    if (altitude <= known[0][0]) return known[0][1];
    for (let i = 1; i < known.length; i++) {
      const [h0, v0] = known[i - 1];
      const [h1, v1] = known[i];
      if (altitude <= h1) return v0 + ((v1 - v0) * (altitude - h0)) / (h1 - h0);
    }
    return known.at(-1)[1];
  },

  /** La hora del pronóstico en la que cae `time` (ms), o null. */
  hourAt(hours, time) {
    return hours.find((h) => time >= h.time && time < h.time + 3600000) ?? null;
  },

  /** Hasta dónde sube la misión (m sobre el despegue), para saber qué viento le toca. */
  altitudeOf(timeline) {
    return timeline.segments.reduce((top, s) => Math.max(top, s.from.altitude, s.to.altitude), 0);
  },

  /** La peor de viento y ráfagas, que es la que cuenta. */
  worst(hour, altitude) {
    return Math.max(Weather.windAt(hour, altitude), hour.gust ?? 0);
  },

  /** ok, warn o bad para esa hora a esa altura, con lo que aguanta `drone`. */
  level(hour, altitude, drone = DEFAULT_DRONE) {
    const limits = droneWeather(drone);
    const worst = Weather.worst(hour, altitude);
    if (worst > limits.windLimit || (hour.code ?? 0) >= 95) return "bad";
    if (worst > Weather.STRONG || (!limits.rainproof && (hour.rain ?? 0) >= Weather.RAIN)) return "warn";
    if (hour.temperature !== null && (hour.temperature < limits.coldest || hour.temperature > limits.hottest)) return "warn";
    return "ok";
  },

  /**
   * Lo que dice el pronóstico de esa hora: [{level ok|warn|bad, text}]. La primera línea es el
   * viento, con la lluvia y la temperatura si están bien; lo que no, va aparte. Con los límites de `drone`.
   */
  issues(hour, altitude, drone = DEFAULT_DRONE) {
    const limits = droneWeather(drone);
    const name = droneName(drone);
    const wind = Weather.windAt(hour, altitude);
    const worst = Weather.worst(hour, altitude);
    const from = hour.direction === null ? "" : ` del ${compass(hour.direction)}`;
    const gust = hour.gust === null ? "" : ` (ráfagas de ${speedText(hour.gust)})`;
    let what = `Viento${from} de ${speedText(wind)} a ${num(altitude)} m${gust}`;
    let level = "ok";
    if (worst > limits.windLimit) {
      level = "bad";
      what += `: más de lo que aguanta el ${name} (${speedText(limits.windLimit)})`;
    } else if (worst > Weather.STRONG) {
      level = "warn";
      what += ": gasta más batería y le cuesta volver contra el viento";
    }
    const parts = [what];
    const more = [];
    if ((hour.code ?? 0) >= 95) more.push({ level: "bad", text: "Tormenta eléctrica en el pronóstico: no vueles" });
    if (hour.rain !== null) {
      if (hour.rain >= Weather.RAIN && !limits.rainproof) more.push({ level: "warn", text: `${num(hour.rain)} % de probabilidad de lluvia: el ${name} no aguanta agua` });
      else parts.push(`${num(hour.rain)} % de lluvia`);
    }
    if (hour.temperature !== null) {
      const t = `${num(hour.temperature)} °C`;
      if (hour.temperature < limits.coldest || hour.temperature > limits.hottest) {
        const degrees = (value) => num(value).replace("-", "−");
        more.push({ level: "warn", text: `${t}: el ${name} vuela entre ${degrees(limits.coldest)} y ${degrees(limits.hottest)} °C` });
      }
      else parts.push(t);
    }
    return [{ level, text: parts.join(" · ") }, ...more];
  },
};

// ---- Escaneo 3D ----

/**
 * Escaneo 3D en hemisferio (idea de DJIGaussianSplat): anillos de órbita a varias alturas, todos a
 * la misma distancia del centro del objeto y con la cámara apuntándole, más una foto desde arriba.
 * Sirve para modelos 3D (fotogrametría) o Gaussian Splatting. Los mismos números que
 * HemisphereScan.kt de la app.
 */
export const HemisphereScan = {
  /** El anillo más bajo y el más alto, en grados sobre el horizonte del objeto. */
  MIN_ELEVATION: 15,
  MAX_ELEVATION: 75,
  MIN_ALTITUDE: 5,
  MAX_ALTITUDE: 120,
  MIN_SPEED: 1,
  MAX_SPEED: 4,
  MAX_RINGS: 8,

  /** Lo que propone la ventana a partir de una órbita: su centro y su radio como distancia. */
  defaults(orbit, drone = orbit.drone ?? DEFAULT_DRONE) {
    return {
      center: orbit.center,
      distance: Math.round(orbit.radius),
      height: Math.round(orbit.poiAltitude ?? 0),
      rings: 4,
      photos: 24,
      top: true,
      photoSize: "12mp",
      drone: droneOf(drone).key,
    };
  },

  /** Los grados sobre el horizonte de cada anillo, de abajo hacia arriba. */
  elevations(rings) {
    const n = Math.max(1, Math.min(HemisphereScan.MAX_RINGS, Math.round(rings)));
    if (n === 1) return [30];
    return Array.from({ length: n }, (_, k) => HemisphereScan.MIN_ELEVATION + ((HemisphereScan.MAX_ELEVATION - HemisphereScan.MIN_ELEVATION) * k) / (n - 1));
  },

  /**
   * Los componentes: un anillo por elevación (de abajo hacia arriba) y, con `top`, una foto mirando
   * hacia abajo sobre el centro. Cada anillo va tan despacio como haga falta para `photos` fotos por
   * vuelta, sin bajar del tiempo mínimo entre fotos de la cámara.
   */
  components({ center, distance, height, rings, photos, top, photoSize, drone = DEFAULT_DRONE }) {
    const clampAlt = (a) => Math.min(HemisphereScan.MAX_ALTITUDE, Math.max(HemisphereScan.MIN_ALTITUDE, a));
    const round1 = (x) => Math.round(x * 10) / 10;
    const key = droneOf(drone).key;
    const minInterval = minPhotoInterval(photoSize, key);
    const perRing = Math.max(4, Math.round(photos));
    const list = HemisphereScan.elevations(rings).map((elevation, k) => {
      const radius = Math.max(5, round1(distance * Math.cos(rad(elevation))));
      const altitude = round1(clampAlt(height + distance * Math.sin(rad(elevation))));
      const circle = 2 * Math.PI * radius;
      const speed = Math.floor(Math.min(HemisphereScan.MAX_SPEED, Math.max(HemisphereScan.MIN_SPEED, circle / (perRing * minInterval))) * 10) / 10;
      const interval = Math.ceil(Math.max(minInterval, circle / (speed * perRing)) * 10 - 1e-9) / 10;
      return {
        ...newOrbitComponent(center),
        name: `Anillo ${k + 1} · ${Math.round(elevation)}°`,
        radius,
        altitude,
        speed,
        heading: "center",
        poiAltitude: height,
        captureMode: "photo",
        photoInterval: interval,
        photoSize,
        drone: key,
      };
    });
    if (top) {
      list.push({
        ...newPhotoComponent(center),
        name: "Desde arriba",
        altitude: round1(clampAlt(height + distance)),
        gimbalPitch: -90,
        photoSize,
        drone: key,
      });
    }
    return list;
  },
};

// ---- Mover, girar y escalar ----

/**
 * Mover, girar o escalar la misión entera (como en Waypoint Studio): todos los componentes y el
 * despegue juntos, alrededor del centro de la misión. Los rumbos fijos giran con ella; las alturas
 * quedan igual. Los mismos números que PlanTransform.kt de la app.
 */
export const PlanTransform = {
  MIN_SCALE: 0.1,
  MAX_SCALE: 10,

  /** Los puntos que se dibujan de cada componente (sin calcular rutas), para el centro. */
  points(plan) {
    const list = [];
    for (const c of plan.components) {
      if (Array.isArray(c.boundary)) list.push(...c.boundary);
      if (Array.isArray(c.path)) list.push(...c.path);
      if (Array.isArray(c.points)) list.push(...c.points.map((p) => p.position));
      if (c.center) list.push(c.center);
      if (c.position) list.push(c.position);
      if (c.start) list.push(c.start);
    }
    return list.filter(Boolean);
  },

  /** El centro del rectángulo que rodea la misión (sin el despegue); null si no tiene nada en el mapa. */
  pivot(plan) {
    const pts = PlanTransform.points(plan);
    if (!pts.length) return null;
    const lats = pts.map((p) => p[0]);
    const lons = pts.map((p) => p[1]);
    return [(Math.min(...lats) + Math.max(...lats)) / 2, (Math.min(...lons) + Math.max(...lons)) / 2];
  },

  /**
   * Una copia de `plan` movida `east` y `north` metros, girada `rotate` grados (a la derecha) y
   * escalada `scale` veces alrededor de `pivot` (o del centro de la misión).
   */
  apply(plan, { east = 0, north = 0, rotate = 0, scale = 1 }, pivot = PlanTransform.pivot(plan)) {
    const copy = structuredClone(plan);
    if (!pivot) return copy;
    const k = Math.min(PlanTransform.MAX_SCALE, Math.max(PlanTransform.MIN_SCALE, scale));
    const proj = projection(pivot);
    const cos = Math.cos(rad(rotate));
    const sin = Math.sin(rad(rotate));
    const r7 = (x) => Math.round(x * 1e7) / 1e7;
    const r6 = (x) => Math.round(x * 1e6) / 1e6;
    // Las coordenadas de un punto de control llevan dos decimales más (0.1 mm).
    const r9 = (x) => Math.round(x * 1e9) / 1e9;
    const move = (p, round = r7) => {
      if (!p) return p;
      const v = proj.toLocal(p);
      const x = (v.x * cos + v.y * sin) * k + east;
      const y = (-v.x * sin + v.y * cos) * k + north;
      const g = proj.toGeo({ x, y });
      return [round(g[0]), round(g[1])];
    };
    const turn = (bearing) => r6((((bearing + rotate) % 360) + 360) % 360);
    const size = (meters) => r6(meters * k);
    for (const c of copy.components) {
      if (c.roofFrom) c.roofFrom = move(c.roofFrom);
      switch (c.type) {
        case "map":
          c.boundary = c.boundary.map((p) => move(p));
          c.start = move(c.start ?? null);
          // Las zonas excluidas se mueven con su mapa.
          if (c.exclusions?.length) c.exclusions = c.exclusions.map((polygon) => polygon.map((p) => move(p)));
          c.direction = turn(c.direction);
          if (c.heading === "custom" && c.headingReference !== "path") c.headingAngle = turn(c.headingAngle);
          break;
        case "corridor":
          c.path = c.path.map((p) => move(p));
          c.width = size(c.width);
          break;
        case "orbit":
          c.center = move(c.center);
          c.radius = size(c.radius);
          if (c.finalRadius !== null && c.finalRadius !== undefined) c.finalRadius = size(c.finalRadius);
          if (c.startBearing !== null && c.startBearing !== undefined) c.startBearing = turn(c.startBearing);
          if (c.heading === "custom") c.headingAngle = turn(c.headingAngle);
          break;
        case "waypoints":
          c.points = c.points.map((p) => ({ ...p, position: move(p.position), heading: p.heading === null || p.heading === undefined ? p.heading : turn(p.heading) }));
          for (const p of c.points) if (p.curve) p.curve = Math.min(size(p.curve), WaypointRuns.MAX_CURVE);
          if (c.curve) c.curve = Math.min(size(c.curve), WaypointRuns.MAX_CURVE);
          if (c.poi) c.poi = move(c.poi);
          break;
        case "photo":
        case "pano":
          c.position = move(c.position);
          c.heading = turn(c.heading);
          break;
        case "facade":
        case "zone":
          c.boundary = c.boundary.map((p) => move(p));
          break;
        case "gcp":
          c.points = c.points.map((p) => ({ ...p, position: move(p.position, r9) }));
          break;
        case "commands":
          c.position = move(c.position);
          c.commands = c.commands.map((cmd) => (cmd.type === "heading" ? { ...cmd, value: turn(cmd.value) } : cmd));
          break;
        default:
          break;
      }
    }
    if (copy.takeoff) copy.takeoff = move(copy.takeoff);
    // Con otro recorrido, un hyperlapse va a otra velocidad.
    return bindDrone(copy);
  },

  /** Los metros al este y al norte que llevan el centro de la misión a `target`. */
  offsetTo(plan, target) {
    const pivot = PlanTransform.pivot(plan);
    if (!pivot || !target) return { east: 0, north: 0 };
    const v = projection(pivot).toLocal(target);
    return { east: v.x, north: v.y };
  },
};

// ---- GPX, GeoJSON y CSV de Litchi ----

/** Los puntos de la ruta (despegue, cada tramo y el regreso) con su altura, sin repetir. */
function flightPathPoints(timeline) {
  const list = [];
  const add = ({ position, altitude }) => {
    const last = list.at(-1);
    if (last && last.position[0] === position[0] && last.position[1] === position[1] && Math.abs(last.altitude - altitude) < 0.05) return;
    list.push({ position, altitude });
  };
  for (const segment of timeline.segments) {
    add(segment.from);
    add(segment.to);
  }
  return list;
}

const fixed7 = (x) => x.toFixed(7);
const fixed1 = (x) => (Math.round(x * 10) / 10).toFixed(1);

/**
 * La ruta de la misión en GPX (para Google Earth, QGIS u otras apps): una traza con la altura
 * sobre el despegue en <ele> (dice "sobre el despegue" en la descripción) y un punto por
 * componente y por el despegue. Igual que PlanExport.gpx de la app.
 */
export function exportGpx(plan) {
  const timeline = FlightPreview.timeline(plan);
  const points = flightPathPoints(timeline);
  const wpts = [];
  if (timeline.takeoff) wpts.push(`<wpt lat="${fixed7(timeline.takeoff[0])}" lon="${fixed7(timeline.takeoff[1])}"><ele>0.0</ele><name>Despegue</name></wpt>`);
  plan.components.forEach((c, i) => {
    if (c.type === "gcp" && c.enabled) {
      for (const p of c.points) wpts.push(`<wpt lat="${p.position[0].toFixed(9)}" lon="${p.position[1].toFixed(9)}"><name>${xmlEscape(p.name)}</name></wpt>`);
    }
    const at = neverFlies(c) || !c.enabled ? null : anchorOf(c);
    if (at) wpts.push(`<wpt lat="${fixed7(at[0])}" lon="${fixed7(at[1])}"><name>${xmlEscape(`${i + 1}. ${componentName(c)}`)}</name></wpt>`);
  });
  const trkpts = points.map((p) => `<trkpt lat="${fixed7(p.position[0])}" lon="${fixed7(p.position[1])}"><ele>${fixed1(p.altitude)}</ele></trkpt>`);
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<gpx version="1.1" creator="Mini4Pro" xmlns="http://www.topografix.com/GPX/1/1">',
    `<metadata><name>${xmlEscape(plan.name)}</name><desc>Alturas en metros sobre el despegue</desc></metadata>`,
    ...wpts,
    `<trk><name>${xmlEscape(plan.name)}</name><desc>Ruta planeada; alturas sobre el despegue</desc><trkseg>`,
    ...trkpts,
    "</trkseg></trk>",
    "</gpx>",
    "",
  ].join("\n");
}

/**
 * La misión en GeoJSON (QGIS, geojson.io, ArcGIS): cada componente con su forma, la ruta en 3D
 * (altura sobre el despegue), las fotos y el despegue. Igual que PlanExport.geoJson de la app.
 */
export function exportGeoJson(plan) {
  const timeline = FlightPreview.timeline(plan);
  const ll = (p) => [Number(fixed7(p[1])), Number(fixed7(p[0]))];
  const features = [];
  const feature = (geometry, properties) => features.push({ type: "Feature", geometry, properties });
  plan.components.forEach((c, i) => {
    const properties = { name: componentName(c), type: c.type, index: i + 1 };
    if (c.altitude !== undefined) properties.altitude = c.altitude;
    const ring = (pts) => [...pts.map(ll), ll(pts[0])];
    switch (c.type) {
      case "map":
        if (c.boundary.length >= 3) {
          // Las zonas excluidas de adentro son huecos del área; las que se salen, polígonos aparte.
          const { holes, apart } = Exclusions.rings(c);
          feature({ type: "Polygon", coordinates: [ring(c.boundary), ...holes.map(ring)] }, properties);
          for (const polygon of apart) feature({ type: "Polygon", coordinates: [ring(polygon)] }, { name: `${properties.name} · zona excluida`, type: "exclusion", index: i + 1 });
        }
        break;
      case "corridor":
        if (c.path.length >= 2) feature({ type: "LineString", coordinates: c.path.map(ll) }, { ...properties, width: c.width });
        break;
      case "orbit":
        if (c.center) feature({ type: "Point", coordinates: ll(c.center) }, { ...properties, radius: c.radius });
        break;
      case "waypoints":
        if (c.points.length >= 2) feature({ type: "LineString", coordinates: c.points.map((p) => ll(p.position)) }, properties);
        else if (c.points.length === 1) feature({ type: "Point", coordinates: ll(c.points[0].position) }, properties);
        if (targetOf(c)) feature({ type: "Point", coordinates: ll(targetOf(c)) }, { name: `${componentName(c)} · punto al que mira`, type: "poi" });
        break;
      case "photo":
      case "pano":
      case "commands":
        if (c.position) feature({ type: "Point", coordinates: ll(c.position) }, properties);
        break;
      case "facade":
        if (c.face !== "line" && c.boundary.length >= 3) feature({ type: "Polygon", coordinates: [ring(c.boundary)] }, properties);
        else if (c.boundary.length >= 2) feature({ type: "LineString", coordinates: c.boundary.map(ll) }, properties);
        break;
      case "zone":
        if (c.shape === "circle" && c.boundary.length >= 2) feature({ type: "Point", coordinates: ll(c.boundary[0]) }, { ...properties, radius: Math.round(Geo.distance(c.boundary[0], c.boundary[1]) * 10) / 10 });
        else if (c.boundary.length >= 3) feature({ type: "Polygon", coordinates: [ring(c.boundary)] }, properties);
        break;
      case "gcp":
        for (const p of c.points) {
          const point = { ...properties, name: p.name, elevation: p.elevation, check: p.check, target: p.target };
          for (const key of ["elevation", "target"]) if (point[key] === null) delete point[key];
          feature({ type: "Point", coordinates: [Number(p.position[1].toFixed(9)), Number(p.position[0].toFixed(9))] }, point);
        }
        break;
      default:
        break;
    }
  });
  const route = flightPathPoints(timeline);
  if (route.length >= 2) {
    feature({ type: "LineString", coordinates: route.map((p) => [...ll(p.position), Number(fixed1(p.altitude))]) }, { name: "Ruta", type: "route", seconds: Math.round(timeline.duration) });
  }
  if (timeline.shots.length) feature({ type: "MultiPoint", coordinates: timeline.shots.map((shot) => ll(shot.position)) }, { name: "Fotos", type: "photos", count: timeline.shots.length });
  if (timeline.takeoff) feature({ type: "Point", coordinates: ll(timeline.takeoff) }, { name: "Despegue", type: "takeoff" });
  return JSON.stringify({ type: "FeatureCollection", name: plan.name, features }, null, 1) + "\n";
}

/** Litchi deja hasta 15 acciones por punto. */
const LITCHI_ACTIONS = 15;
const LITCHI_SKIPPED = "las acciones de video, giro y gimbal de Litchi";
const LITCHI_TARGETS = "los puntos de interés de Litchi (no son el mismo en todos los puntos)";

/**
 * Una misión de Litchi en CSV (también la exportan YMapper y otros planificadores): un componente
 * de waypoints con la altura, el rumbo, el gimbal, la velocidad y las acciones de cada punto (foto o
 * esperar). Da {name, components, skipped} como importKml, o null si no es un CSV de Litchi.
 */
export function importLitchiCsv(text) {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) return null;
  const head = lines[0].split(",").map((h) => h.trim().toLowerCase());
  const col = (name) => head.indexOf(name);
  const lat = col("latitude");
  const lon = col("longitude");
  const alt = col("altitude(m)");
  if (lat < 0 || lon < 0 || alt < 0) return null;
  const heading = col("heading(deg)");
  const gimbalMode = col("gimbalmode");
  const gimbal = col("gimbalpitchangle");
  const altitudeMode = col("altitudemode");
  const speedCol = col("speed(m/s)");
  const curveCol = col("curvesize(m)");
  const poiLat = col("poi_latitude");
  const poiLon = col("poi_longitude");
  const points = [];
  const speeds = [];
  const curves = [];
  const targets = [];
  const aims = [];
  let terrain = false;
  let speed = null;
  const skipped = [];
  for (const line of lines.slice(1)) {
    const v = line.split(",").map((x) => x.trim());
    const n = (i) => fileNumber(v[i]);
    const position = filePosition(v[lat], v[lon]);
    if (!position || n(alt) === null) continue;
    const point = newWaypoint(position, Math.round(n(alt) * 10) / 10);
    const h = n(heading);
    if (h !== null) point.heading = Math.round((((h % 360) + 360) % 360) * 10) / 10;
    // Modo 2 = el gimbal pasa de un ángulo al siguiente entre puntos.
    if (n(gimbalMode) === 2 && n(gimbal) !== null) point.gimbalPitch = Math.max(-90, Math.min(30, n(gimbal)));
    for (let k = 1; k <= LITCHI_ACTIONS; k++) {
      const type = n(col(`actiontype${k}`));
      const param = n(col(`actionparam${k}`));
      const recording = point.action === "videoStart" || point.action === "videoStop";
      if (type === 1 && !recording) point.action = "photo";
      else if ((type === 2 || type === 3) && point.action === "none") point.action = type === 2 ? "videoStart" : "videoStop";
      else if (type === 0 && point.action === "none") {
        point.action = "hover";
        point.hoverSeconds = Math.max(1, Math.round((param ?? 3000) / 1000));
      } else if (type !== null && type >= 1 && !skipped.includes(LITCHI_SKIPPED)) skipped.push(LITCHI_SKIPPED);
    }
    if (n(altitudeMode) === 1) terrain = true;
    const sp = n(speedCol);
    if (speed === null && sp > 0) speed = sp;
    const poi = filePosition(v[poiLat], v[poiLon]);
    // Sin punto de interés, Litchi deja 0,0.
    const target = poi && (poi[0] !== 0 || poi[1] !== 0) ? poi : null;
    // Modo 1 = la cámara apunta al punto de interés; su altura puede ser sobre el suelo, que aquí no se sabe.
    const aim = target && n(gimbalMode) === 1 && !n(col("poi_altitudemode")) ? n(col("poi_altitude(m)")) : null;
    points.push(point);
    speeds.push(sp);
    curves.push(n(curveCol));
    targets.push(target);
    aims.push(aim);
  }
  if (!points.length) return null;
  let component = newWaypointsComponent(points);
  component.altitude = points[0].altitude;
  component.terrainFollow = terrain;
  if (speed !== null) component.speed = Math.max(1, Math.min(15, speed));
  component = WaypointImport.withPoints(component, speeds, curves);
  const target = WaypointImport.common(targets);
  if (target) {
    // Todos miran al mismo punto: el rumbo de cada uno sale solo.
    component.heading = "poi";
    component.poi = target;
    component.poiAltitude = WaypointImport.common(aims);
    for (const p of component.points) p.heading = null;
  } else {
    if (targets.some(Boolean)) skipped.push(LITCHI_TARGETS);
    // En las curvas, Litchi va girando poco a poco de un rumbo al siguiente.
    if (component.curve > 0 || component.points.some((p) => p.curve !== null)) component.smooth = true;
  }
  return { name: null, plan: null, components: [component], skipped };
}

/**
 * Un GPX con una ruta (<rte>), una traza (<trk>, hasta 99 puntos repartidos) o puntos (<wpt>) como
 * waypoints. Las alturas se usan si el archivo dice que son sobre el despegue (como el que exporta
 * esta app); si no, quedan a 30 m. Da {name, components, skipped} o null.
 */
export function importGpx(text) {
  if (!/<gpx\b/i.test(text)) return null;
  const relative = /sobre el despegue/i.test(text);
  const name = text.match(/<metadata>[\s\S]*?<name>([\s\S]*?)<\/name>/i)?.[1]?.trim() ?? text.match(/<name>([\s\S]*?)<\/name>/i)?.[1]?.trim() ?? null;
  const read = (tag) =>
    [...text.matchAll(new RegExp(`<${tag}\\b([^>]*?)(?:/>|>([\\s\\S]*?)</${tag}>)`, "gi"))].map((m) => {
      const position = filePosition(m[1].match(/lat\s*=\s*["']([^"']+)/i)?.[1], m[1].match(/lon\s*=\s*["']([^"']+)/i)?.[1]);
      return { position, ele: fileNumber(m[2]?.match(/<ele>([^<]+)<\/ele>/i)?.[1]) };
    }).filter((p) => p.position);
  // Una ruta; si no, una traza (hasta 99 puntos repartidos); si no, los puntos sueltos.
  let pts = read("rtept");
  if (!pts.length) {
    // El despegue y el aterrizaje de una ruta exportada (en el suelo) no son puntos de la misión.
    const track = read("trkpt").filter((p) => !(relative && p.ele !== null && p.ele < 2));
    const max = 99;
    pts = track.length <= max ? track : Array.from({ length: max }, (_, k) => track[Math.round((k * (track.length - 1)) / (max - 1))]);
  }
  if (!pts.length) pts = read("wpt");
  if (!pts.length) return null;
  const points = pts.map((p) => newWaypoint(p.position, relative && p.ele !== null ? Math.max(5, Math.round(p.ele * 10) / 10) : 30));
  const component = newWaypointsComponent(points);
  component.altitude = points[0].altitude;
  return { name: name ? kmlText(name) : null, plan: null, components: [component], skipped: [] };
}

// ---- Cobertura de fotos ----

/**
 * Después de volar un mapa: dónde quedaron pocas fotos (idea de OpenFlyScan y AeroGrid, sin IA).
 * Cada foto hacia abajo cubre un rectángulo del suelo según la altura, la cámara y hacia dónde
 * miraba; el área del mapa se parte en celdas y cada celda cuenta las fotos que la cubren, las
 * reales y las del plan. Un hueco es una celda con menos de MIN_PHOTOS fotos (o menos de las que
 * daba el plan, en las orillas). De los huecos sale una misión corta para repetirlos. Los mismos
 * números que PhotoCoverage.kt de la app.
 */
export const PhotoCoverage = {
  /** Fotos que necesita cada punto del suelo para un modelo o un mosaico (si el plan las daba). */
  MIN_PHOTOS: 3,
  /** Celdas por mapa, como mucho: con más, las celdas se agrandan. */
  MAX_CELLS: 40000,
  MIN_CELL: 2,
  /** Más inclinada que esto (°), la foto no cuenta para el mapa. */
  NADIR_LIMIT: -60,
  /** Un hueco más chico que esto (m²) no vale una misión. */
  MIN_REGION: 20,
  /** Lo que se agranda cada hueco para la misión de repetirlo (m). */
  MARGIN: 5,

  /**
   * Las fotos de la misión según el plan: [{position, altitude, yaw, pitch, componentId}]. La altura
   * es sobre el despegue (sobre el suelo si el componente sigue el terreno).
   */
  plannedPhotos(timeline) {
    return timeline.shots.map((shot) => {
      const state = FlightPreview.at(timeline, shot.time);
      return { position: shot.position, altitude: state.altitude, yaw: state.heading, pitch: state.pitch, componentId: state.component?.id ?? null };
    });
  },

  /** Cuántas fotos cubren cada celda de `grid`. */
  count(grid, photos, camera, fallbackAltitude) {
    const counts = new Uint16Array(grid.nx * grid.ny);
    const kw = camera.sensorWidthMm / (2 * camera.focalLengthMm);
    const kh = camera.sensorHeightMm / (2 * camera.focalLengthMm);
    let used = 0;
    for (const p of photos) {
      if (!p.position || (p.pitch !== null && p.pitch !== undefined && p.pitch > PhotoCoverage.NADIR_LIMIT)) continue;
      const altitude = p.altitude ?? fallbackAltitude;
      if (!(altitude > 1)) continue;
      used++;
      const c = grid.proj.toLocal(p.position);
      const yaw = rad(p.yaw ?? 0);
      const fx = Math.sin(yaw);
      const fy = Math.cos(yaw);
      const hw = altitude * kw;
      const hh = altitude * kh;
      const reach = Math.hypot(hw, hh);
      const i0 = Math.max(0, Math.floor((c.x - reach - grid.x0) / grid.cell));
      const i1 = Math.min(grid.nx - 1, Math.floor((c.x + reach - grid.x0) / grid.cell));
      const j0 = Math.max(0, Math.floor((c.y - reach - grid.y0) / grid.cell));
      const j1 = Math.min(grid.ny - 1, Math.floor((c.y + reach - grid.y0) / grid.cell));
      for (let j = j0; j <= j1; j++) {
        for (let i = i0; i <= i1; i++) {
          const k = j * grid.nx + i;
          if (!grid.inside[k]) continue;
          const dx = grid.x0 + (i + 0.5) * grid.cell - c.x;
          const dy = grid.y0 + (j + 0.5) * grid.cell - c.y;
          // A lo largo (hacia donde mira, el lado corto de la foto) y de lado (el lado largo).
          if (Math.abs(dx * fx + dy * fy) <= hh && Math.abs(dx * fy - dy * fx) <= hw) counts[k]++;
        }
      }
    }
    return { counts, used };
  },

  /** La cuadrícula del área de un mapa: celdas, cuáles caen adentro (y fuera de `holes`, por donde no vuela) y su tamaño. */
  grid(boundary, holes = []) {
    const proj = projection(boundary[0]);
    const pts = boundary.map((p) => proj.toLocal(p));
    const xs = pts.map((p) => p.x);
    const ys = pts.map((p) => p.y);
    const x0 = Math.min(...xs);
    const y0 = Math.min(...ys);
    const w = Math.max(...xs) - x0;
    const h = Math.max(...ys) - y0;
    const cell = Math.max(PhotoCoverage.MIN_CELL, Math.sqrt((w * h) / PhotoCoverage.MAX_CELLS));
    const nx = Math.max(1, Math.ceil(w / cell));
    const ny = Math.max(1, Math.ceil(h / cell));
    const inside = new Uint8Array(nx * ny);
    const out = ZonePlanner.areas(holes, proj);
    for (let j = 0; j < ny; j++) {
      const y = y0 + (j + 0.5) * cell;
      for (let i = 0; i < nx; i++) {
        const x = x0 + (i + 0.5) * cell;
        let hit = false;
        for (let a = 0, b = pts.length - 1; a < pts.length; b = a++) {
          if (pts[a].y > y !== pts[b].y > y && x < ((pts[b].x - pts[a].x) * (y - pts[a].y)) / (pts[b].y - pts[a].y) + pts[a].x) hit = !hit;
        }
        if (hit && !out.some((area) => area.contains({ x, y }))) inside[j * nx + i] = 1;
      }
    }
    return { proj, x0, y0, cell, nx, ny, inside };
  },

  /**
   * `photos`: [{position, altitude (sobre el despegue o null), yaw (o null), pitch (o null)}] del
   * vuelo. Da {maps: [{id, name, cell, cells, gaps, gapArea, covered, regions: [{corners, area}],
   * gapCells}], used, total} o null si la misión no tiene mapas.
   */
  check(plan, photos) {
    const timeline = FlightPreview.timeline(plan);
    const planned = PhotoCoverage.plannedPhotos(timeline);
    const maps = plan.components.filter((c) => c.type === "map" && c.enabled && c.boundary.length >= 3 && c.captureMode === "photo");
    if (!maps.length) return null;
    let used = 0;
    const results = maps.map((map) => {
      const grid = PhotoCoverage.grid(map.boundary, Exclusions.of(map));
      const camera = cameraFor(map);
      const wanted = PhotoCoverage.count(grid, planned.filter((p) => p.componentId === map.id), camera, map.altitude).counts;
      const real = PhotoCoverage.count(grid, photos, camera, map.altitude);
      used = Math.max(used, real.used);
      const gap = new Uint8Array(grid.nx * grid.ny);
      let cells = 0;
      let gaps = 0;
      for (let k = 0; k < gap.length; k++) {
        if (!grid.inside[k] || wanted[k] === 0) continue;
        cells++;
        if (real.counts[k] < Math.min(PhotoCoverage.MIN_PHOTOS, wanted[k])) {
          gap[k] = 1;
          gaps++;
        }
      }
      // Los huecos juntos (de lado o de arriba abajo) son uno.
      const regions = [];
      const seen = new Uint8Array(gap.length);
      for (let start = 0; start < gap.length; start++) {
        if (!gap[start] || seen[start]) continue;
        let n = 0;
        let i0 = Infinity;
        let i1 = -Infinity;
        let j0 = Infinity;
        let j1 = -Infinity;
        const stack = [start];
        seen[start] = 1;
        while (stack.length) {
          const k = stack.pop();
          const i = k % grid.nx;
          const j = (k - i) / grid.nx;
          n++;
          i0 = Math.min(i0, i);
          i1 = Math.max(i1, i);
          j0 = Math.min(j0, j);
          j1 = Math.max(j1, j);
          for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const a = i + di;
            const b = j + dj;
            if (a < 0 || b < 0 || a >= grid.nx || b >= grid.ny) continue;
            const q = b * grid.nx + a;
            if (gap[q] && !seen[q]) {
              seen[q] = 1;
              stack.push(q);
            }
          }
        }
        const area = n * grid.cell * grid.cell;
        if (area < PhotoCoverage.MIN_REGION) continue;
        const m = PhotoCoverage.MARGIN;
        const xa = grid.x0 + i0 * grid.cell - m;
        const xb = grid.x0 + (i1 + 1) * grid.cell + m;
        const ya = grid.y0 + j0 * grid.cell - m;
        const yb = grid.y0 + (j1 + 1) * grid.cell + m;
        const corner = (x, y) => {
          const g = grid.proj.toGeo({ x, y });
          return [Math.round(g[0] * 1e7) / 1e7, Math.round(g[1] * 1e7) / 1e7];
        };
        regions.push({ corners: [corner(xa, ya), corner(xb, ya), corner(xb, yb), corner(xa, yb)], area });
      }
      regions.sort((a, b) => b.area - a.area);
      const gapCells = [];
      for (let k = 0; k < gap.length && gapCells.length < 5000; k++) {
        if (!gap[k]) continue;
        const i = k % grid.nx;
        const j = (k - i) / grid.nx;
        gapCells.push(grid.proj.toGeo({ x: grid.x0 + (i + 0.5) * grid.cell, y: grid.y0 + (j + 0.5) * grid.cell }));
      }
      return {
        id: map.id,
        name: componentName(map),
        cell: grid.cell,
        cells,
        gaps,
        gapArea: gaps * grid.cell * grid.cell,
        covered: cells ? 1 - gaps / cells : 1,
        regions,
        gapCells,
      };
    });
    return { maps: results, used, total: photos.length };
  },

  /** Lo que dice la revisión: [{level ok|warn|info, text}]. */
  lines(result) {
    const list = [];
    for (const m of result.maps) {
      const pct = Math.floor(m.covered * 1000) / 10;
      if (!m.regions.length) list.push({ level: "ok", text: `«${m.name}»: bien cubierto (${num(pct, 1)} % con ${PhotoCoverage.MIN_PHOTOS} fotos o más)` });
      else {
        const area = m.regions.reduce((sum, r) => sum + r.area, 0);
        const holes = m.regions.length === 1 ? "1 hueco" : `${m.regions.length} huecos`;
        list.push({ level: "warn", text: `«${m.name}»: ${holes} con pocas fotos, ${num(area)} m² (${num(pct, 1)} % bien cubierto)` });
      }
    }
    const skipped = result.total - result.used;
    list.push({ level: "info", text: `Fotos que cuentan: ${num(result.used)} de ${num(result.total)}${skipped ? " (sin posición o inclinadas)" : ""}` });
    return list;
  },

  /** Una misión con un mapa por hueco, con los ajustes del mapa original. Null si no hay huecos. */
  reflyPlan(plan, result) {
    const components = [];
    for (const m of result.maps) {
      const original = plan.components.find((c) => c.id === m.id);
      m.regions.forEach((region, k) => {
        components.push({ ...structuredClone(original), id: componentId(), name: `Hueco ${k + 1} · ${m.name}`, boundary: region.corners, start: null });
      });
    }
    if (!components.length) return null;
    // Las zonas restringidas van también: por ahí no se pasa, ni al ir ni al repetir.
    for (const zone of ZonePlanner.active(plan)) components.push(structuredClone(zone));
    const refly = newPlan(`${plan.name} · huecos`, components, plan.drone);
    refly.takeoff = plan.takeoff ? [...plan.takeoff] : null;
    refly.finishAction = plan.finishAction;
    refly.transitSpeed = plan.transitSpeed;
    refly.folder = plan.folder ?? null;
    return refly;
  },

  /**
   * Las fotos de un registro de fotos de la app (Vuelos > Compartir > Fotos) o null:
   * [{position, altitude, yaw, pitch}].
   */
  parseLog(text) {
    const lines = String(text).replace(/^\uFEFF/, "").split(/\r?\n/).filter((l) => l.trim());
    if (!lines.length || !lines[0].startsWith("# mini4pro-fotos")) return null;
    const head = lines[1]?.split(",") ?? [];
    const col = (name) => head.indexOf(name);
    const at = { lat: col("latitud"), lon: col("longitud"), alt: col("altura_m"), heading: col("rumbo"), pitch: col("gimbal_pitch"), yaw: col("gimbal_yaw") };
    if (at.lat < 0 || at.lon < 0) return null;
    const n = (v) => (v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
    const photos = [];
    for (const line of lines.slice(2)) {
      const v = line.split(",");
      if (v.length !== head.length) continue;
      const lat = n(v[at.lat]);
      const lon = n(v[at.lon]);
      photos.push({
        position: lat !== null && lon !== null && !(lat === 0 && lon === 0) ? [lat, lon] : null,
        altitude: n(v[at.alt]),
        yaw: n(v[at.yaw]) ?? n(v[at.heading]),
        pitch: n(v[at.pitch]),
      });
    }
    return photos;
  },

  /**
   * La foto según el XMP de DJI (lo que va en el JPEG: posición, altura sobre el despegue, gimbal y, si viene,
   * `speed`: a cuánto iba, [este, norte, arriba] en m/s), o null. `text`: el principio del archivo leído como texto.
   */
  fromXmp(text) {
    const tag = (name) => {
      const m = text.match(new RegExp(`drone-dji:${name}\\s*=\\s*"([^"]*)"`)) ?? text.match(new RegExp(`<drone-dji:${name}>([^<]*)<`));
      if (!m) return null;
      const v = Number(m[1].trim().replace(/^\+/, ""));
      return Number.isFinite(v) ? v : null;
    };
    const lat = tag("GpsLatitude") ?? tag("Latitude");
    const lon = tag("GpsLongitude") ?? tag("GpsLongtitude") ?? tag("Longitude");
    if (lat === null || lon === null || (lat === 0 && lon === 0)) return null;
    const photo = { position: [lat, lon], altitude: tag("RelativeAltitude"), yaw: tag("GimbalYawDegree") ?? tag("FlightYawDegree"), pitch: tag("GimbalPitchDegree") };
    // DJI la da al norte, al este y hacia abajo.
    const [north, east, down] = ["X", "Y", "Z"].map((k) => tag(`Flight${k}Speed`));
    return north === null || east === null ? photo : { ...photo, speed: [east, north, -(down ?? 0)] };
  },
};

// ---- Plan contra vuelo real ----

/**
 * Compara la misión con un vuelo de verdad, como "Plan vs. real flight" de Waypoint Studio: qué
 * parte de la ruta voló, qué tan lejos pasó de ella y a qué altura, y dónde se desvió. Solo cuenta
 * la ruta de los componentes: los tránsitos dependen de dónde despegó. Igual que FlightCompare en Kotlin.
 */
export const FlightCompare = {
  /** Cada cuántos metros se mira la ruta planeada. */
  STEP: 2,
  /** Más lejos que esto (m) el dron no estaba volando ese pedazo de la ruta. */
  CAP: 30,
  /** Hasta esta distancia (m) ese pedazo de ruta cuenta como volado. */
  COVER: 10,

  /**
   * `samples`: [{seconds, position, altitude}] del vuelo (altura sobre el despegue o null). Da
   * {plannedLength, covered (0 a 1, del tiempo de los componentes), meanOffset, maxOffset (m de
   * lado), meanHeight, maxHeight (m de más o de menos), flownSeconds, plannedSeconds, missed:
   * [[posiciones]], track: [{position, offset}]} o null si falta la ruta o el vuelo. Cada punto de
   * la ruta se junta con el pedazo del vuelo más cercano en 3D (si se saben las alturas), para no
   * confundir una subida en el lugar con el componente.
   */
  compare(timeline, samples) {
    const flown = samples.filter((s) => s.position && !(s.position[0] === 0 && s.position[1] === 0));
    const planned = FlightCompare.plannedSamples(timeline);
    if (!flown.length || !planned.length) return null;
    const proj = projection(timeline.takeoff ?? flown[0].position);
    const cell = FlightCompare.CAP;
    const pts = flown.map((s) => proj.toLocal(s.position));
    const key = (cx, cy) => `${cx},${cy}`;

    // Los tramos del vuelo en una cuadrícula, para buscar solo los cercanos.
    const segments = pts.length > 1 ? pts.slice(1).map((b, i) => [pts[i], b]) : [[pts[0], pts[0]]];
    const grid = new Map();
    segments.forEach(([a, b], i) => {
      const x0 = Math.floor(Math.min(a.x, b.x) / cell);
      const x1 = Math.floor(Math.max(a.x, b.x) / cell);
      const y0 = Math.floor(Math.min(a.y, b.y) / cell);
      const y1 = Math.floor(Math.max(a.y, b.y) / cell);
      // Un salto enorme es un hueco del registro, no un tramo volado.
      if ((x1 - x0 + 1) * (y1 - y0 + 1) > FlightCompare.MAX_CELLS) return;
      for (let cx = x0; cx <= x1; cx++) for (let cy = y0; cy <= y1; cy++) {
        const k = key(cx, cy);
        if (!grid.has(k)) grid.set(k, []);
        grid.get(k).push(i);
      }
    });

    let total = 0;
    let coveredWeight = 0;
    let offsetSum = 0;
    let offsetCount = 0;
    let maxOffset = 0;
    let heightSum = 0;
    let heightCount = 0;
    let maxHeight = 0;
    const missed = [];
    let run = null;
    for (const q of planned) {
      // Lo que falta de dos componentes son dos pedazos, sin una raya por el tránsito.
      if (q.gap) run = null;
      const p = proj.toLocal(q.position);
      const cx = Math.floor(p.x / cell);
      const cy = Math.floor(p.y / cell);
      const candidates = new Set();
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (const i of grid.get(key(cx + dx, cy + dy)) ?? []) candidates.add(i);
      let best = Infinity;
      let side = Infinity;
      let diff = null;
      for (const i of [...candidates].sort((a, b) => a - b)) {
        const [a, b] = segments[i];
        const ex = b.x - a.x;
        const ey = b.y - a.y;
        const len2 = ex * ex + ey * ey;
        const t = len2 > 0 ? Math.min(1, Math.max(0, ((p.x - a.x) * ex + (p.y - a.y) * ey) / len2)) : 0;
        const d = Math.hypot(p.x - (a.x + ex * t), p.y - (a.y + ey * t));
        const ha = flown[i].altitude;
        const hb = flown[Math.min(i + 1, flown.length - 1)].altitude;
        const dz = q.altitude !== null && ha !== null && hb !== null ? ha + (hb - ha) * t - q.altitude : null;
        const d3 = dz === null ? d : Math.hypot(d, dz);
        if (d3 < best) {
          best = d3;
          side = d;
          diff = dz;
        }
      }
      total += q.seconds;
      if (side <= FlightCompare.COVER) {
        coveredWeight += q.seconds;
        offsetSum += side;
        offsetCount++;
        maxOffset = Math.max(maxOffset, side);
        if (diff !== null) {
          heightSum += Math.abs(diff);
          heightCount++;
          if (Math.abs(diff) > Math.abs(maxHeight)) maxHeight = diff;
        }
        run = null;
      } else {
        if (!run) missed.push((run = []));
        run.push(q.position);
      }
    }
    if (total === 0) {
      total = planned.length;
      coveredWeight = offsetCount;
    }

    // Qué tan lejos de la ruta pasó el dron en cada punto del vuelo (null = lejos, en un tránsito).
    const plannedGrid = new Map();
    const plannedPts = planned.map((q) => proj.toLocal(q.position));
    plannedPts.forEach((p, i) => {
      const k = key(Math.floor(p.x / cell), Math.floor(p.y / cell));
      if (!plannedGrid.has(k)) plannedGrid.set(k, []);
      plannedGrid.get(k).push(i);
    });
    const track = flown.map((s, i) => {
      const p = pts[i];
      const cx = Math.floor(p.x / cell);
      const cy = Math.floor(p.y / cell);
      let best = Infinity;
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
        for (const j of plannedGrid.get(key(cx + dx, cy + dy)) ?? []) best = Math.min(best, Math.hypot(p.x - plannedPts[j].x, p.y - plannedPts[j].y));
      }
      return { position: s.position, offset: best <= FlightCompare.CAP ? best : null };
    });

    return {
      plannedLength: planned.reduce((sum, q) => sum + q.meters, 0),
      covered: coveredWeight / total,
      meanOffset: offsetCount ? offsetSum / offsetCount : null,
      maxOffset: offsetCount ? maxOffset : null,
      meanHeight: heightCount ? heightSum / heightCount : null,
      maxHeight: heightCount ? maxHeight : null,
      flownSeconds: flown.at(-1).seconds - flown[0].seconds,
      plannedSeconds: timeline.duration,
      missed,
      track,
    };
  },

  /** Un tramo de la cuadrícula no puede tocar más celdas que esto (un salto de ~600 m). */
  MAX_CELLS: 400,

  /**
   * La ruta de los componentes cada STEP m: [{position, altitude (sobre el despegue, null si sigue
   * el terreno), meters y seconds (la ruta y el tiempo que representa; quieto, solo tiempo), gap
   * (true en el primero después de un tránsito)}].
   */
  plannedSamples(timeline) {
    const samples = [];
    let gap = true;
    for (const segment of timeline.segments) {
      if (segment.kind === "transit") {
        gap = true;
        continue;
      }
      const first = samples.length;
      const { from, to } = segment;
      const follows = !!segment.component && TerrainFollow.follows(segment.component);
      const meters = Geo.distance(from.position, to.position);
      const seconds = segment.t1 - segment.t0;
      if (meters < 0.5) {
        samples.push({ position: to.position, altitude: follows ? null : to.altitude, meters: 0, seconds, ...(gap ? { gap: true } : {}) });
        gap = false;
        continue;
      }
      const n = Math.max(1, Math.ceil(meters / FlightCompare.STEP - 1e-9));
      const proj = projection(from.position);
      const end = proj.toLocal(to.position);
      for (let k = 0; k <= n; k++) {
        const f = k / n;
        const altitude = from.altitude + (to.altitude - from.altitude) * f;
        samples.push({ position: proj.toGeo({ x: end.x * f, y: end.y * f }), altitude: follows ? null : altitude, meters: k ? meters / n : 0, seconds: k ? seconds / n : 0 });
      }
      if (gap) samples[first].gap = true;
      gap = false;
    }
    return samples;
  },

  /** Lo que dice la comparación: [{level ok|warn|info, text}]. `photos`: {taken, planned} si se saben. */
  lines(result, photos = null) {
    const list = [];
    const pct = Math.round(result.covered * 100);
    list.push(pct >= 98 ? { level: "ok", text: "Voló toda la ruta planeada" } : { level: "warn", text: `Voló el ${pct} % de la ruta: lo que faltó va en rojo en el mapa` });
    if (result.meanOffset !== null) {
      const good = result.meanOffset <= 2 && result.maxOffset <= 5;
      list.push({ level: good ? "ok" : "warn", text: `Pasó a ${num(result.meanOffset, 1)} m de la ruta en promedio (lo más lejos, ${num(result.maxOffset, 1)} m)` });
    }
    if (result.meanHeight !== null) {
      const good = Math.abs(result.maxHeight) <= 3;
      const side = result.maxHeight >= 0 ? "más alto" : "más bajo";
      list.push({ level: good ? "ok" : "warn", text: `Altura: ${num(result.meanHeight, 1)} m de diferencia en promedio (lo más, ${num(Math.abs(result.maxHeight), 1)} m ${side})` });
    }
    if (photos && photos.planned > 0) {
      list.push({ level: photos.taken >= photos.planned ? "ok" : "warn", text: `Fotos: ${num(photos.taken)} de ${num(photos.planned)}` });
    }
    list.push({ level: "info", text: `En el aire ${clockText(result.flownSeconds)}; el estimado era ${clockText(result.plannedSeconds)}` });
    return list;
  },

  /** El color de cada pedazo del vuelo: cerca (≤3 m), regular (≤8 m), lejos (hasta CAP) o fuera de la ruta. */
  band(offset) {
    if (offset === null) return "away";
    if (offset <= 3) return "near";
    if (offset <= 8) return "fair";
    return "far";
  },
};

/** "12:05" o "1:02:03". */
const clockText = (seconds) => {
  const s = Math.max(0, Math.round(seconds));
  const mm = String(Math.floor((s % 3600) / 60));
  const ss = String(s % 60).padStart(2, "0");
  return s >= 3600 ? `${Math.floor(s / 3600)}:${mm.padStart(2, "0")}:${ss}` : `${mm}:${ss}`;
};

/**
 * Lee un registro de vuelo: el CSV de la app (Vuelos), el de AirData, Litchi o FlightReader/
 * PhantomHelp, o un GPX. Da {source, start (ms o null), samples: [{seconds, position, altitude}],
 * photos (o null), timed} o null si no se entiende. Las alturas quedan sobre el despegue.
 */
export function parseFlightLog(text) {
  const trimmed = text.replace(/^\uFEFF/, "").trimStart();
  if (trimmed.startsWith("<")) return parseGpxLog(trimmed);
  const lines = trimmed.split(/\r?\n/).filter((l) => l.trim());
  if (!lines.length) return null;
  let start = null;
  let source = "CSV";
  if (lines[0].startsWith("# mini4pro-vuelo")) {
    source = "Mini4Pro";
    const m = lines[0].match(/inicio=(\d+)/);
    start = m ? Number(m[1]) : null;
    lines.shift();
  }
  const headerIndex = lines.findIndex((l) => /lat/i.test(l) && /lon|lng/i.test(l));
  if (headerIndex < 0) return null;
  const sep = (lines[headerIndex].match(/;/g)?.length ?? 0) > (lines[headerIndex].match(/,/g)?.length ?? 0) ? ";" : ",";
  // Con punto y coma, la coma suele ser la de los decimales.
  const split = (line) => line.split(sep).map((v) => v.trim().replace(/^"(.*)"$/, "$1")).map((v) => (sep === ";" ? v.replace(",", ".") : v));
  const header = split(lines[headerIndex]).map((h) => h.toLowerCase());
  const skip = /home|rc\b|rc[._ ]|app|controller|pilot|takeoff|gimbal|max|min|sea|msl|asl|ground|vps|ultra|gps/;
  const find = (exact, word) => {
    for (const name of exact) {
      const i = header.indexOf(name);
      if (i >= 0) return i;
    }
    return header.findIndex((h) => word.test(h) && !skip.test(h));
  };
  const lat = find(["latitude", "osd.latitude", "lat", "latitud", "latitude(deg)"], /latitud/);
  const lon = find(["longitude", "osd.longitude", "lon", "lng", "longitud", "longitude(deg)"], /longitud/);
  const alt = find(["altura_m", "height_above_takeoff(feet)", "height_above_takeoff(meters)", "osd.height [ft]", "osd.height [m]", "osd.height", "altitude(m)", "altitude(feet)", "relative_altitude"], /height|altitud/);
  if (lat < 0 || lon < 0) return null;
  const feet = alt >= 0 && /feet|\[ft\]|\(ft\)|_ft\b| ft\b/.test(header[alt]);
  const ms = header.findIndex((h) => /millisecond/.test(h));
  const secs = ms >= 0 ? -1 : find(["segundos", "osd.flytime [s]", "osd.flytime", "time(s)", "flytime", "seconds"], /flytime/);
  const photo = header.findIndex((h) => /^(camera\.)?is_?(taking_?)?photo$/.test(h.replace(/\s/g, "")));
  const when = header.findIndex((h) => /^datetime\(utc\)$/.test(h));
  if (source === "CSV") {
    if (header.includes("height_above_takeoff(feet)") || header.includes("height_above_takeoff(meters)")) source = "AirData";
    else if (header.some((h) => h.startsWith("osd."))) source = "FlightReader";
    else if (header.includes("altitude(m)") || header.includes("altitude(feet)")) source = "Litchi";
  }
  const samples = [];
  let photos = photo >= 0 ? 0 : null;
  let previousPhoto = false;
  let first = null;
  lines.slice(headerIndex + 1).forEach((line, row) => {
    const v = split(line);
    const la = Number.parseFloat(v[lat]);
    const lo = Number.parseFloat(v[lon]);
    if (!Number.isFinite(la) || !Number.isFinite(lo) || Math.abs(la) > 90 || Math.abs(lo) > 180) return;
    let height = alt >= 0 ? Number.parseFloat(v[alt]) : NaN;
    if (feet) height *= 0.3048;
    let seconds = row;
    if (ms >= 0) seconds = Number.parseFloat(v[ms]) / 1000;
    else if (secs >= 0) seconds = Number.parseFloat(v[secs]);
    if (!Number.isFinite(seconds)) return;
    if (start === null && when >= 0 && v[when]) {
      const t = Date.parse(`${v[when].replace(" ", "T")}Z`);
      if (Number.isFinite(t)) start = t;
    }
    if (photo >= 0) {
      const on = /^(1|true|yes)$/i.test(v[photo] ?? "");
      if (on && !previousPhoto) photos++;
      previousPhoto = on;
    }
    first ??= seconds;
    samples.push({ seconds: seconds - first, position: [la, lo], altitude: Number.isFinite(height) ? height : null });
  });
  if (!samples.length) return null;
  return { source, start, samples, photos, timed: ms >= 0 || secs >= 0 };
}

/** Un GPX: el de la app trae la altura sobre el despegue; en otros, la altura se cuenta desde el primer punto. */
function parseGpxLog(text) {
  const relative = /<desc>[^<]*sobre el despegue/i.test(text);
  const attr = (tag, name) => tag.match(new RegExp(`\\b${name}\\s*=\\s*["']([^"']+)["']`))?.[1];
  let base = null;
  let t0 = null;
  const samples = [];
  for (const [, tag, body] of text.matchAll(/<trkpt\b([^>]*)>([\s\S]*?)<\/trkpt>/g)) {
    const la = Number.parseFloat(attr(tag, "lat"));
    const lo = Number.parseFloat(attr(tag, "lon"));
    if (!Number.isFinite(la) || !Number.isFinite(lo)) continue;
    const ele = Number.parseFloat(body.match(/<ele>([^<]+)<\/ele>/)?.[1] ?? "");
    const time = Date.parse(body.match(/<time>([^<]+)<\/time>/)?.[1] ?? "");
    if (Number.isFinite(ele) && base === null) base = relative ? 0 : ele;
    if (t0 === null && Number.isFinite(time)) t0 = time;
    samples.push({
      seconds: Number.isFinite(time) && t0 !== null ? (time - t0) / 1000 : samples.length,
      position: [la, lo],
      altitude: Number.isFinite(ele) ? ele - base : null,
    });
  }
  return samples.length ? { source: "GPX", start: t0, samples, photos: null, timed: t0 !== null } : null;
}

// ---- Textos ----

export function formatDuration(seconds) {
  const s = Math.trunc(seconds);
  return `${Math.trunc(s / 60)}:${String(s % 60).padStart(2, "0")} min`;
}

const num = (value, decimals = 0) =>
  value.toLocaleString(LOCALE, { minimumFractionDigits: decimals, maximumFractionDigits: decimals });

/** Una velocidad con un decimal: "4.5 m/s". */
export const speedText = (metersPerSecond) => `${num(metersPerSecond, 1)} m/s`;

/** "N", "NE"… para un rumbo, como en una brújula. */
export function compass(heading) {
  return ["N", "NE", "E", "SE", "S", "SO", "O", "NO"][Math.round(Geo.normalize(heading) / 45) % 8];
}

/** Resumen de un componente, como "10 m | 0.1 ha | Grid | 75% | 70%" en Dronelink. */
export function componentSummary(component) {
  const text = componentDetails(RoofAltitude.over(component));
  const above = TerrainFollow.follows(component) ? " sobre el suelo" : RoofAltitude.of(component) !== null ? " sobre el techo" : "";
  if (!above) return text;
  // Siempre empieza por la altura.
  const altitude = text.split(" · ")[0];
  return `${altitude}${above}${text.slice(altitude.length)}`;
}

function componentDetails(component) {
  if (!isKnown(component)) return "No se vuela con esta versión";
  if (component.type === "waypoints") {
    if (!component.points.length) return `${num(component.altitude)} m · sin puntos`;
    const altitudes = component.points.map((p) => p.altitude);
    const low = Math.min(...altitudes);
    const high = Math.max(...altitudes);
    const n = component.points.length;
    const photos = component.points.filter((p) => p.action === "photo").length;
    return [
      low === high ? `${num(low)} m` : `${num(low)}–${num(high)} m`,
      `${n} ${n === 1 ? "punto" : "puntos"}`,
      photos ? `${photos} con foto` : null,
      component.points.some((_, i) => WaypointRuns.passes(component, i)) ? "en curva" : null,
      targetOf(component) ? "mira a un punto" : travelOffset(component.heading) ? "de lado" : null,
      Hyperlapse.short(component) ?? (component.captureMode === "photo" ? `fotos cada ${num(captureInterval(component), captureInterval(component) % 1 ? 1 : 0)} s` : null),
      component.captureMode === "video" || (component.captureMode === "none" && component.points.some((p) => p.action === "videoStart")) ? "video" : null,
    ]
      .filter(Boolean)
      .join(" · ");
  }
  if (component.type === "photo") {
    if (!component.position) return `${num(component.altitude)} m · sin punto`;
    const type = component.photoType === "single" ? "" : ` · ${PHOTO_TYPES.find(([k]) => k === component.photoType)?.[1] ?? ""}`;
    return `${num(component.altitude)} m · mira al ${compass(component.heading)} · cámara ${num(component.gimbalPitch)}°${type}`;
  }
  if (component.type === "pano") {
    if (!component.position) return `${num(component.altitude)} m · sin punto`;
    const label = PANO_TYPES.find(([k]) => k === component.panoType)?.[1] ?? "";
    return `${num(component.altitude)} m · ${label} · ${PanoPlan.shots(component.panoType, component.heading, component.gimbalPitch).length} fotos`;
  }
  if (component.type === "corridor") {
    if (component.path.length < 2) return `${num(component.altitude)} m · sin línea`;
    const length = Geo.pathLength(component.path);
    const passes = CorridorPlanner.passCount(component.width, CorridorPlanner.spacing(component).line);
    return [
      `${num(component.altitude)} m`,
      length >= 1000 ? `${num(length / 1000, 2)} km` : `${num(length)} m`,
      `${num(component.width)} m de ancho`,
      `${passes} ${passes === 1 ? "pasada" : "pasadas"}`,
    ].join(" · ");
  }
  if (component.type === "facade") {
    if (!FacadePlanner.hasShape(component)) return `${num(component.altitude)} m · ${component.face === "line" ? "sin cara" : "sin estructura"}`;
    const altitude =
      component.finalAltitude !== component.altitude ? `${num(component.altitude)} → ${num(component.finalAltitude)} m` : `${num(component.altitude)} m`;
    const spacing =
      component.spacing === "distance"
        ? `${num(component.horizontalDistance, 1)} × ${num(component.verticalDistance, 1)} m`
        : `${num(component.horizontalOverlap)} % · ${num(component.verticalOverlap)} %`;
    const pattern = FACADE_PATTERNS.find(([k]) => k === component.pattern)?.[1] ?? "";
    return `${altitude} · a ${num(component.distance)} m · ${pattern} · ${spacing}`;
  }
  if (component.type === "commands") {
    const n = component.commands.length;
    const photos = component.commands.filter((command) => command.type === "photo").length;
    return [
      `${num(component.altitude)} m`,
      component.position ? null : "donde terminó lo anterior",
      n ? `${n} ${n === 1 ? "comando" : "comandos"}` : "sin comandos",
      photos ? `${photos} ${photos === 1 ? "foto" : "fotos"}` : null,
      component.commands.some((command) => command.type === "videoStart") ? "video" : null,
    ]
      .filter(Boolean)
      .join(" · ");
  }
  if (component.type === "zone") {
    let size = "sin área";
    if (ZonePlanner.hasShape(component)) {
      size =
        component.shape === "circle"
          ? `radio ${num(Geo.distance(component.boundary[0], component.boundary[1]))} m`
          : `${num(Geo.area(component.boundary) / 10000, 2)} ha`;
    }
    return [zoneHeights(component), size, component.enabled ? null : "no cuenta"].filter(Boolean).join(" · ");
  }
  if (component.type === "gcp") {
    const check = component.points.filter((p) => p.check).length;
    const control = component.points.length - check;
    return [component.points.length ? null : "sin puntos", control ? `${control} de control` : null, check ? `${check} de comprobación` : null, component.enabled ? null : "no cuentan"]
      .filter(Boolean)
      .join(" · ");
  }
  if (component.type === "map") {
    if (component.boundary.length < 3) return `${num(component.altitude)} m · sin área`;
    const area = Exclusions.freeArea(component) / 10000;
    const pattern = MAP_PATTERNS.find(([key]) => key === component.pattern)?.[1] ?? "Normal";
    const spacing =
      component.spacing === "distance"
        ? `${num(component.frontDistance, 1)} × ${num(component.sideDistance, 1)} m`
        : `${num(component.frontOverlap)} % · ${num(component.sideOverlap)} %`;
    return `${num(component.altitude)} m · ${num(area, 2)} ha · ${pattern} · ${spacing}`;
  }
  if (!component.center) return `${num(component.altitude)} m · sin centro`;
  const altitude =
    component.finalAltitude !== null && component.finalAltitude !== component.altitude
      ? `${num(component.altitude)} → ${num(component.finalAltitude)} m`
      : `${num(component.altitude)} m`;
  const radius =
    component.finalRadius !== null && component.finalRadius !== component.radius
      ? `radio ${num(component.radius)} → ${num(component.finalRadius)} m`
      : `radio ${num(component.radius)} m`;
  return [altitude, `${num(component.rotations * 360)}° ${component.clockwise ? "horario" : "antihorario"}`, radius, Hyperlapse.short(component)].filter(Boolean).join(" · ");
}

/** "todas las alturas", "hasta 40 m", "desde 60 m" o "de 60 a 120 m". */
export function zoneHeights(zone) {
  const low = zone.minAltitude;
  const high = zone.maxAltitude;
  const trim = (value) => num(value, value % 1 ? 1 : 0);
  if (low === null && high === null) return "todas las alturas";
  if (low === null) return `hasta ${trim(high)} m`;
  if (high === null) return `desde ${trim(low)} m`;
  return `de ${trim(low)} a ${trim(high)} m`;
}

/** Resumen del plan para la lista: componentes, duración y fotos. */
export function summary(plan) {
  const parts = [plan.components.length ? plan.components.map(componentName).join(" + ") : "Sin componentes"];
  const result = PlanPlanner.plan(plan);
  if (result.flown === 0) {
    parts.push("sin área todavía");
  } else {
    parts.push(formatDuration(result.durationSeconds));
    if (result.photoCount) parts.push(`${result.photoCount} fotos`);
  }
  // El dron solo si no es el Mini 4 Pro, así la lista de siempre se ve igual.
  if (droneOf(plan.drone).key !== DEFAULT_DRONE) parts.push(droneName(plan.drone));
  return parts.join(" · ");
}

export { num };

// ---- Dónde se toma cada foto ----

/** El punto a `f` (de 0 a 1) del camino de `a` a `b`. */
const interpolate = (a, b, f) => [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];

/** El punto a `distance` metros del inicio de `path` (el último si se pasa). */
function pointAlong(path, distance) {
  let left = distance;
  for (let i = 1; i < path.length; i++) {
    const l = Geo.distance(path[i - 1], path[i]);
    if (left <= l) return interpolate(path[i - 1], path[i], l > 0 ? left / l : 0);
    left -= l;
  }
  return path.at(-1);
}

/**
 * Dónde toma las fotos cada componente, para verlas en el mapa y en la vista previa, igual que
 * PhotoPoints.kt: {position, along, shots}, con `along` los metros desde el inicio de la ruta del
 * componente (route.path) y `shots` las fotos en ese punto (varias con AEB, en una panorámica o en
 * varios comandos Foto). Por distancia son los puntos donde dispara el piloto automático; por tiempo
 * (órbita, fotos cada tantos segundos en waypoints, mapa por tiempo), donde caen volando a la
 * velocidad del plan.
 */
export const PhotoPoints = {
  of(component, route) {
    if (!route || !component.enabled) return [];
    const point = (position, along, shots = 1) => ({ position, along, shots });
    switch (component.type) {
      case "map":
        return PhotoPoints.map(component, route);
      case "corridor":
        return PhotoPoints.corridor(component, route);
      case "orbit":
        return PhotoPoints.orbit(component, route);
      case "waypoints":
        if (route.moves) return WaypointPlanner.shots(component, route).map((shot) => point(shot.position, shot.along));
        return PhotoPoints.waypoints(component);
      case "photo":
        return route.path.slice(0, 1).map((p) => point(p, 0, shotsOf(component.photoType)));
      case "pano":
        return route.path.slice(0, 1).map((p) => point(p, 0, route.photoCount));
      case "facade":
        return component.captureMode === "photo" ? route.stations.map((st) => point(st.position, 0, shotsOf(component.photoType))) : [];
      case "commands":
        return route.photoCount > 0 ? route.path.slice(0, 1).map((p) => point(p, 0, route.photoCount)) : [];
      default:
        return [];
    }
  },

  /** Las de todos los componentes que se vuelan, en orden. */
  ofPlan: (result) => result.items.flatMap((item) => PhotoPoints.of(item.component, item.result)),

  /**
   * Una foto cada `photoSpacing` m en cada tramo, desde `runUp` m después de su inicio (por tiempo,
   * pasado el arranque), o donde diga el tramo (fotos en los cruces).
   */
  map(c, plan) {
    if (!plan.positions) return [];
    const shots = plan.byTime ? 1 : shotsOf(c.photoType);
    const points = [];
    let walked = 0;
    plan.legs.forEach((leg, i) => {
      if (i > 0) walked += Geo.pathLength([plan.legs[i - 1].end, ...(leg.via ?? []), leg.start]);
      const length = Geo.distance(leg.start, leg.end);
      for (const d of MapPlanner.photoDistances(plan, leg)) {
        points.push({ position: interpolate(leg.start, leg.end, length > 0 ? d / length : 0), along: walked + d, shots });
      }
      walked += length;
    });
    return points;
  },

  /** Una foto cada `photoSpacing` m desde el inicio de cada pasada. */
  corridor(c, plan) {
    if (!plan.positions) return [];
    const points = [];
    let walked = 0;
    plan.passes.forEach((pass, p) => {
      if (p > 0) walked += Geo.distance(plan.passes[p - 1].at(-1), pass[0]);
      const count = Math.floor(Geo.pathLength(pass) / plan.photoSpacing + 1e-9) + 1;
      for (let k = 0; k < count; k++) {
        const d = k * plan.photoSpacing;
        points.push({ position: pointAlong(pass, d), along: walked + d, shots: shotsOf(c.photoType) });
      }
      walked += Geo.pathLength(pass);
    });
    return points;
  },

  /** Una foto cada tantos segundos, repartidas a lo largo de la vuelta como las cuenta el plan. */
  orbit(c, plan) {
    if (!plan.photoCount || !(plan.durationSeconds > 0)) return [];
    const length = Geo.pathLength(plan.path);
    return Array.from({ length: plan.photoCount }, (_, k) => {
      const d = length * Math.min(1, (k * captureInterval(c)) / plan.durationSeconds);
      return { position: pointAlong(plan.path, d), along: d, shots: 1 };
    });
  },

  /**
   * Las fotos de los puntos con la acción Foto y, con fotos durante el vuelo, una cada tantos
   * segundos contando el tiempo de vuelo como el plan (de lado y subiendo o bajando).
   */
  waypoints(c) {
    if (!c.points.length) return [];
    const path = c.points.map((p) => p.position);
    const lengths = path.slice(1).map((p, i) => Geo.distance(path[i], p));
    const starts = [0];
    for (const l of lengths) starts.push(starts.at(-1) + l);
    const points = [];
    if (c.captureMode !== "video") {
      c.points.forEach((point, i) => {
        if (point.action === "photo") points.push({ position: point.position, along: starts[i], shots: 1 });
      });
    }
    if (c.captureMode === "photo" && lengths.length) {
      const speed = Math.max(slowestSpeed(c), c.speed);
      const times = lengths.map((l, i) => l / speed + Math.abs(c.points[i + 1].altitude - c.points[i].altitude) / VERTICAL_SPEED);
      const flying = times.reduce((a, b) => a + b, 0);
      if (flying > 0) {
        const interval = captureInterval(c);
        let leg = 0;
        let legStart = 0;
        for (let k = 0; k <= Math.floor(flying / interval); k++) {
          const t = k * interval;
          while (leg < times.length - 1 && t > legStart + times[leg]) {
            legStart += times[leg];
            leg++;
          }
          const f = times[leg] > 0 ? Math.min(1, Math.max(0, (t - legStart) / times[leg])) : 0;
          points.push({ position: interpolate(path[leg], path[leg + 1], f), along: starts[leg] + f * lengths[leg], shots: 1 });
        }
      }
    }
    // Ordenadas a lo largo de la ruta (sort es estable: a la misma distancia, las de los puntos primero).
    return points.sort((a, b) => a.along - b.along);
  },
};

// ---- Partes de una misión ----

/**
 * Volar (o ver) solo una parte de una misión: desde un componente hasta el final o uno solo, como
 * MissionParts.kt de la app (que además repite uno en vuelo y vuelve a donde iba).
 */
export const MissionParts = {
  /** Los componentes que se pueden elegir: los que se vuelan (encendidos y con ruta), en orden. */
  flyable(plan) {
    return PlanPlanner.plan(plan).items.filter((item) => item.component.enabled && item.result);
  },

  /** Los ids que se vuelan eligiendo `id` en `mode` ("from": ese y los que siguen; "only" o "repeat": ese). */
  parts(plan, id, mode) {
    if (mode !== "from") return [id];
    const ids = this.flyable(plan).map((item) => item.component.id);
    const index = ids.indexOf(id);
    return index < 0 ? [id] : ids.slice(index);
  },

  /** La misión con solo `parts` encendidos (las zonas y los puntos de control quedan igual); null = la misión entera. */
  restrict(plan, parts) {
    if (!parts) return plan;
    return {
      ...plan,
      components: plan.components.map((c) => (neverFlies(c) || parts.includes(c.id) ? c : { ...c, enabled: false })),
    };
  },

  /** "Mapa 2", "desde Mapa 2 (3 componentes)" o "toda la misión". */
  describe(plan, parts) {
    if (!parts) return "toda la misión";
    const items = this.flyable(this.restrict(plan, parts));
    if (!items.length) return "nada";
    const name = `${componentName(items[0].component)} ${items[0].number}`;
    return items.length === 1 ? name : `desde ${name} (${items.length} componentes)`;
  },
};

// ---- Vista previa ----

/**
 * El vuelo de la misión en el tiempo, para la vista previa animada: tramos con su principio y su
 * fin (posición y altura sobre el despegue), que suman el mismo tiempo que el estimado.
 */
export const FlightPreview = {
  timeline(plan) {
    const result = PlanPlanner.plan(plan);
    const segments = [];
    // Cada foto, en orden: {time, position}.
    const shots = [];
    // Mientras graba: {t0, t1}.
    const videos = [];
    const record = (from) => time > from && videos.push({ t0: from, t1: time });
    let time = 0;
    // El ángulo de la cámara ahora: el piloto automático lo pone antes de ir hacia cada componente.
    let gimbal = 0;
    // El zoom ahora: lo ponen unos waypoints o unos comandos, y sigue así hasta que otro componente capture algo.
    let zoom = 1;
    const push = (from, to, seconds, info) => {
      if (!(seconds > 0)) return;
      segments.push({ t0: time, t1: time + seconds, from, to, pitch: gimbal, zoom, ...info });
      time += seconds;
    };
    /** `count` fotos en `at`, repartidas en el tramo que acaba de terminar (desde `start`); la última al final. */
    const shoot = (count, at, start) => {
      for (let k = 1; k <= count; k++) shots.push({ time: start + ((time - start) * k) / count, position: at });
    };
    // Como los tránsitos del piloto automático: sube donde está, va en línea recta (rodeando las
    // zonas restringidas por `via`) y baja al llegar.
    const transit = (from, to, label, via = []) => {
      const cruise = Math.max(from.altitude, to.altitude);
      const info = { label, kind: "transit" };
      push(from, { ...from, altitude: cruise }, MotionTimes.climb(cruise - from.altitude), info);
      for (const leg of transitLegs([from.position, ...via, to.position], plan.transitSpeed)) {
        // En cada esquina gira quieto y sigue, arrancando y frenando.
        const start = { position: leg.from, altitude: cruise };
        push(start, start, leg.turn, { ...info, spinTo: Geo.bearing(leg.from, leg.to) });
        push(start, { position: leg.to, altitude: cruise }, leg.seconds - leg.turn, { ...info, cruise: plan.transitSpeed });
      }
      push({ ...to, altitude: cruise }, to, MotionTimes.climb(cruise - to.altitude), info);
    };

    let here = result.takeoff ? { position: result.takeoff, altitude: 0 } : null;
    // El despegue automático de DJI, hasta donde lo toma el piloto automático.
    if (here && result.takeoffSeconds > 0) {
      const up = { ...here, altitude: MotionTimes.TAKEOFF_ALTITUDE };
      push(here, up, result.takeoffSeconds, { label: "Despegando", kind: "transit" });
      here = up;
    }
    for (const item of result.items) {
      const { component, result: route } = item;
      if (!component.enabled || !route) continue;
      const label = `${item.number}. ${componentName(component)}`;
      const points = routePoints(component, route);
      gimbal = FlightPreview.initialGimbal(component);
      const zooms = component.type === "waypoints" ? WaypointRuns.zooms(component) : [];
      zoom = zooms[0] ?? (firstCapture(component) !== "none" ? 1 : zoom);
      if (here) transit(here, points[0], `Hacia ${label}`, item.approach?.via ?? []);
      const info = { label, kind: "route", component };
      const arrived = time;
      if (component.type === "facade") {
        // De parada en parada, mirando a la cara, con la foto quieto en cada una y los tiempos con
        // los que lo vuela el piloto automático.
        const shotsEach = component.captureMode === "photo" ? shotsOf(component.photoType) : 0;
        let move = 0;
        if (route.entry && points.length > 1) push(points[0], points[1], route.moveSeconds[move++] ?? 0, { ...info, facing: route.stations[0].heading });
        let previous = null;
        route.stations.forEach((station, i) => {
          const at = { position: station.position, altitude: station.altitude };
          if (previous) push(previous, at, route.moveSeconds[move++] ?? 0, { ...info, facing: station.heading });
          const start = time;
          push(at, at, route.stopSeconds[i] ?? 0, { ...info, kind: shotsEach ? "shot" : "route", facing: station.heading });
          shoot(shotsEach, at.position, start);
          previous = at;
        });
      } else if (route.moves) {
        // Unos waypoints con curvas o algo distinto en un punto: movimiento a movimiento, como se vuela.
        const start = time;
        // Desde cuándo graba (null si no).
        let recording = null;
        for (const move of route.moves) {
          const fly = move.kind === "fly";
          const shot = move.kind === "photo";
          if (move.recording) recording ??= time;
          else if (recording !== null) {
            record(recording);
            recording = null;
          }
          gimbal = move.pitch;
          zoom = move.zoom ?? zoom;
          const extra = { kind: shot ? "shot" : "route" };
          if (fly && move.heading !== null) extra.facing = move.heading;
          if (fly && move.cruise !== null) extra.cruise = move.cruise;
          if (fly && move.cruise === null) extra.sweep = move.turn;
          if (!fly && move.heading !== null && (shot || move.kind === "turn" || move.turn !== 0)) extra.spinTo = move.heading + move.turn;
          if (move.tilt) extra.tilt = move.tilt;
          push(points[move.from], points[move.to], move.seconds, { ...info, ...extra });
        }
        if (recording !== null) record(recording);
        zoom = zooms.at(-1) ?? zoom;
        for (const shot of WaypointPlanner.shots(component, route)) shots.push({ time: start + shot.time, position: shot.position });
      } else if (component.type === "commands") {
        // Uno tras otro, quieto en el punto: espera, fotos, giros y cambios de altura.
        let at = points[0];
        // Desde cuándo graba (null si no). Una foto o el final del componente lo cortan.
        let recording = null;
        const stop = () => {
          if (recording !== null) record(recording);
          recording = null;
        };
        for (const command of component.commands) {
          if (command.type === "wait") push(at, at, Math.max(0, command.value), { ...info, note: "Espera" });
          else if (command.type === "photo") {
            stop();
            const start = time;
            push(at, at, photoSeconds(component.photoSize, component.drone), { ...info, kind: "shot", note: "Foto" });
            shoot(1, at.position, start);
          } else if (command.type === "videoStart") recording ??= time;
          else if (command.type === "videoStop") stop();
          else if (command.type === "gimbal") gimbal = Math.min(30, Math.max(-90, command.value));
          else if (command.type === "zoom") zoom = Math.max(1, command.value);
          else if (command.type === "heading") push(at, at, TURN_SECONDS, { ...info, spinTo: command.value, note: `Gira al ${compass(command.value)}` });
          else if (command.type === "altitude") {
            const to = { ...at, altitude: command.value };
            push(at, to, Math.abs(command.value - at.altitude) / VERTICAL_SPEED, { ...info, note: `${command.value > at.altitude ? "Sube" : "Baja"} a ${num(command.value)} m` });
            at = to;
          }
        }
        stop();
        points[points.length - 1] = at;
      } else if (points.length === 1) {
        // Una foto o una panorámica: quieto en el punto (la panorámica da la vuelta).
        const start = time;
        push(points[0], points[0], route.durationSeconds, { ...info, kind: "shot" });
        shoot(route.photoCount, points[0].position, start);
      } else if (component.type === "map" && route.segmentSeconds?.length === points.length - 1) {
        // Tramo por tramo con lo que tarda el piloto automático: gira quieto si hace falta, arranca
        // y frena en cada cambio de línea, y pasa por cada foto en el segundo en que la toma, mirando
        // como dice "El dron mira".
        const start = time;
        const altitude = component.altitude;
        const photos = PhotoPoints.of(component, route);
        const headings = MapPlanner.headings(component, route.legs);
        let k = 0;
        // Por qué parte de `path` va: un tramo por línea, y de una a otra uno o, rodeando una zona, varios.
        let piece = 0;
        route.legs.forEach((leg, i) => {
          const turn = route.turnSeconds?.[i] ?? 0;
          // En las oblicuas, cada pasada tiene su ángulo.
          gimbal = leg.gimbalPitch ?? component.gimbalPitch;
          const first = { position: leg.start, altitude };
          const around = leg.via?.length ? [route.legs[i - 1].end, ...leg.via, leg.start] : [];
          let facing = headings[i - 1];
          for (let j = 1; j < around.length; j++) {
            // Rodeando una zona: en cada esquina gira quieto hacia donde sigue y vuela mirando adelante.
            const from = { position: around[j - 1], altitude };
            const to = { position: around[j], altitude };
            const gap = Geo.distance(around[j - 1], around[j]);
            const fly = gap > MotionTimes.ARRIVAL ? MotionTimes.straight(gap, component.maxSpeed) : 0;
            if (fly > 0) facing = Geo.bearing(around[j - 1], around[j]);
            push(from, from, route.segmentSeconds[piece++] - fly, { ...info, spinTo: facing });
            push(from, to, fly, { ...info, facing, cruise: component.maxSpeed });
          }
          if (i > 0 && !around.length) {
            const from = { position: route.legs[i - 1].end, altitude };
            const gap = route.segmentSeconds[piece++] - turn;
            // Si no hay cambio de línea que volar, el giro lleva al inicio del tramo.
            push(from, gap > 0 ? from : first, turn, { ...info, spinTo: headings[i] });
            push(from, first, gap, { ...info, facing: headings[i], cruise: component.maxSpeed });
          }
          const end = time + route.segmentSeconds[piece++];
          if (i === 0 || around.length) push(first, first, turn, { ...info, spinTo: headings[i] });
          let at = first;
          const count = MapPlanner.photoDistances(route, leg).length;
          for (let n = 0; n < count; n++, k++) {
            const photo = photos[k];
            const t = start + route.photoSeconds[k];
            const to = { position: photo.position, altitude };
            push(at, to, t - time, { ...info, facing: headings[i] });
            for (let s = 0; s < photo.shots; s++) shots.push({ time: t, position: photo.position });
            at = to;
          }
          // Sin fotos, el tramo entero arranca y frena.
          push(at, { position: leg.end, altitude }, end - time, { ...info, facing: headings[i], ...(count === 0 ? { cruise: route.speed } : {}) });
        });
      } else {
        const lengths = points.slice(1).map((p, i) => Geo.distance(points[i].position, p.position));
        const total = lengths.reduce((a, b) => a + b, 0);
        const start = time;
        // El corredor trae lo que tarda cada tramo; lo demás se recorre a ritmo parejo.
        const seconds =
          component.type === "corridor" && route.segmentSeconds?.length === lengths.length
            ? route.segmentSeconds
            : lengths.map((length) => route.durationSeconds * (total > 0 ? length / total : 1 / lengths.length));
        const starts = [0];
        for (const s of seconds) starts.push(starts.at(-1) + s);
        const waypoints = component.type === "waypoints" && component.points.length === points.length ? component.points : null;
        const sideways = waypoints ? travelOffset(component.heading) : 0;
        lengths.forEach((length, i) => {
          if (waypoints) gimbal = waypoints[i].gimbalPitch ?? component.gimbalPitch;
          // De lado, el rumbo va a 90° de hacia donde vuela.
          const facing = sideways && length > 2 ? { facing: Geo.normalize(Geo.bearing(points[i].position, points[i + 1].position) + sideways) } : {};
          push(points[i], points[i + 1], seconds[i], { ...info, ...facing });
        });
        // Cada foto cuando el dron pasa por su punto (dentro de cada tramo, a ritmo parejo).
        const walked = [0];
        for (const length of lengths) walked.push(walked.at(-1) + length);
        for (const p of PhotoPoints.of(component, route)) {
          let i = walked.findLastIndex((w) => w <= p.along + 1e-6);
          i = Math.min(Math.max(i, 0), Math.max(0, lengths.length - 1));
          const f = (lengths[i] ?? 0) > 0 ? Math.min(1, Math.max(0, (p.along - walked[i]) / lengths[i])) : 0;
          const t = start + (starts[i] ?? 0) + (seconds[i] ?? 0) * f;
          for (let k = 0; k < p.shots; k++) shots.push({ time: t, position: p.position });
        }
      }
      if (component.captureMode === "video" && !route.moves) record(arrived);
      here = points.at(-1);
    }
    // Antes de volver, el piloto automático quita el zoom.
    zoom = 1;
    if (here && result.home) {
      const info = { label: "Regreso al despegue", kind: "transit" };
      const start = time;
      let at = here;
      if (result.home.via.length) {
        // El piloto automático vuelve rodeando las zonas; DJI solo aterriza.
        for (const leg of transitLegs(transitPath(result.home), plan.transitSpeed)) {
          const from = { position: leg.from, altitude: here.altitude };
          push(from, from, leg.turn, { ...info, spinTo: Geo.bearing(leg.from, leg.to) });
          push(from, { position: leg.to, altitude: here.altitude }, leg.seconds - leg.turn, { ...info, cruise: plan.transitSpeed });
        }
        at = { position: result.takeoff, altitude: here.altitude };
        push(at, at, MotionTimes.RELEASE, info);
      } else {
        // DJI: suelta el control, gira hacia casa y vuelve subiendo a su altura de regreso.
        const length = Geo.distance(here.position, result.takeoff);
        push(here, here, MotionTimes.RELEASE, info);
        if (length >= MotionTimes.RTH_NEAR) push(here, here, MotionTimes.RTH_TURN, { ...info, spinTo: Geo.bearing(here.position, result.takeoff) });
        at = { position: result.takeoff, altitude: MotionTimes.homeAltitude(length, here.altitude) };
        push(here, at, result.home.durationSeconds - (time - start), info);
      }
      push(at, { ...at, altitude: 0 }, result.landingSeconds, { ...info, label: "Aterrizando" });
    } else if (here && result.landingSeconds > 0) {
      push(here, { ...here, altitude: 0 }, result.landingSeconds, { label: "Aterrizando", kind: "transit" });
    }

    // Hacia dónde mira en cada tramo: hacia donde va o, quieto, como venía (o girando).
    let heading = 0;
    for (const segment of segments) {
      const c = segment.component;
      if (segment.spinTo !== undefined) {
        segment.heading = heading;
        segment.turn = angleDifference(heading, segment.spinTo);
        heading = segment.spinTo;
        continue;
      }
      if (segment.sweep !== undefined) {
        // Va girando mientras avanza: una curva, o un punto al que mirar.
        segment.heading = segment.facing;
        segment.turn = segment.sweep;
        heading = segment.facing + segment.sweep;
        continue;
      }
      if (segment.facing !== undefined) heading = segment.facing;
      else if (segment.kind === "shot") heading = c.type === "photo" || c.type === "pano" ? c.heading : heading;
      else if (Geo.distance(segment.from.position, segment.to.position) > 0.5) heading = Geo.bearing(segment.from.position, segment.to.position);
      segment.heading = heading;
      // La panorámica (sin ser angular o vertical) gira entera.
      segment.turn = segment.kind === "shot" && c.type === "pano" && c.panoType !== "vertical" ? 360 : 0;
    }
    return { duration: time, segments, photoCount: result.photoCount, takeoff: result.takeoff, shots, videos };
  },

  /** El ángulo con el que la cámara llega a un componente. Igual que initialGimbal en Autopilot.kt. */
  initialGimbal(c) {
    if (c.type === "orbit") return OrbitPlanner.gimbalPitch(c);
    if (c.type === "waypoints") return WaypointRuns.firstPitch(c);
    if (c.type === "pano") return PanoPlan.shots(c.panoType, c.heading, c.gimbalPitch)[0].pitch;
    return c.gimbalPitch ?? 0;
  },

  /** Dónde está el dron a los `time` segundos: posición, altura, rumbo, qué hace y cuántas fotos lleva. */
  at(timeline, time) {
    const { segments } = timeline;
    if (!segments.length) return null;
    const t = Math.min(Math.max(0, time), timeline.duration);
    let lo = 0;
    let hi = segments.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (segments[mid].t1 <= t) lo = mid + 1;
      else hi = mid;
    }
    const segment = segments[lo];
    const seconds = segment.t1 - segment.t0;
    const f = Math.min(1, Math.max(0, (t - segment.t0) / seconds));
    // Por dónde va: acelerando y frenando, o a ritmo parejo.
    const length = Geo.distance(segment.from.position, segment.to.position);
    let along = f;
    let speed = length / seconds;
    if (segment.cruise !== undefined && length > 0) {
      const [d, v] = MotionTimes.along(t - segment.t0, length, segment.cruise);
      along = Math.min(1, d / length);
      speed = v;
    }
    const lerp = (a, b, k = f) => a + (b - a) * k;
    let heading = segment.heading + segment.turn * f;
    const c = segment.component;
    const position = [lerp(segment.from.position[0], segment.to.position[0], along), lerp(segment.from.position[1], segment.to.position[1], along)];
    // En una órbita, según hacia dónde mira (hacia adelante ya es hacia donde va).
    if (c?.type === "orbit" && c.center && segment.kind === "route") {
      if (c.heading === "center") heading = Geo.bearing(position, c.center);
      else if (c.heading === "outward") heading = Geo.bearing(c.center, position);
      else if (c.heading === "backward") heading += 180;
      else if (c.heading === "custom") heading = c.headingAngle;
    }
    const altitude = lerp(segment.from.altitude, segment.to.altitude);
    let pitch = segment.pitch + (segment.tilt ?? 0) * f;
    if (c?.type === "orbit" && c.center && segment.kind === "route" && c.poiAltitude !== null && c.poiAltitude !== undefined) {
      // Apunta al punto de interés aunque el dron cambie de altura o de radio.
      pitch = -deg(Math.atan2(altitude - c.poiAltitude, Math.max(1, Geo.distance(position, c.center))));
    } else if (c?.type === "pano" && segment.kind === "shot") {
      // Foto por foto, como la hace: gira hasta la siguiente y se queda quieto para tomarla.
      const views = PanoPlan.shots(c.panoType, c.heading, c.gimbalPitch);
      const at = f * views.length;
      const k = Math.min(views.length - 1, Math.floor(at));
      const from = views[Math.max(0, k - 1)];
      const u = Math.min(1, (at - k) / PANO_TURN);
      heading = from.heading + angleDifference(from.heading, views[k].heading) * u;
      pitch = lerp(from.pitch, views[k].pitch, u);
    }
    return {
      index: lo,
      position,
      altitude,
      heading: ((heading % 360) + 360) % 360,
      // Inclinación de la cámara: 0 = al horizonte, −90 = hacia abajo.
      pitch,
      // Con 2x se ve la mitad de ancho y de alto que con 1x.
      zoom: segment.zoom,
      label: segment.label,
      kind: segment.kind,
      component: c ?? null,
      photos: FlightPreview.photosBy(timeline, t),
      // Velocidad horizontal y vertical (positiva subiendo), en m/s.
      speed,
      climb: (segment.to.altitude - segment.from.altitude) / seconds,
    };
  },

  /** La altura, la velocidad y las fotos que lleva, como dice la barra de la vista previa. */
  stats(timeline, state) {
    const c = state.component;
    const above = c && TerrainFollow.follows(c) && state.kind !== "transit" ? " sobre el suelo" : "";
    const stats = [`${num(state.altitude)} m${above}`];
    // Al subir o bajar sin avanzar, solo importa la velocidad vertical.
    const climbs = Math.abs(state.climb) >= 0.05;
    if (!climbs || state.speed >= 0.05) stats.push(speedText(state.speed));
    if (climbs) stats.push(`${state.climb > 0 ? "↑" : "↓"} ${speedText(Math.abs(state.climb))}`);
    const zoom = Math.round(state.zoom * 10) / 10;
    if (zoom !== 1) stats.push(`zoom ${zoom}x`);
    if (timeline.photoCount) stats.push(`${state.photos} de ${timeline.photoCount} fotos`);
    return stats.join(" · ");
  },

  /** Cuántas fotos lleva a los `time` segundos. */
  photosBy(timeline, time) {
    const { shots } = timeline;
    let lo = 0;
    let hi = shots.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (shots[mid].time <= time + 1e-9) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  },
};

/**
 * Lo que hace el dron en cada momento de la vista previa, por filas, como la línea de tiempo de
 * «Mission Preview» de Dronelink. Cada bloque va de `t0` a `t1` segundos.
 */
export const FlightActions = {
  of(timeline) {
    const motion = [];
    const heading = [];
    const gimbal = [];
    /** Alarga el último bloque de `row` si sigue lo mismo (`same`) o agrega uno. */
    const extend = (row, segment, same, next) => {
      const last = row.at(-1);
      if (last && last.t1 >= segment.t0 - 1e-6 && same(last)) Object.assign(last, { ...next, t0: last.t0, from: last.from });
      else row.push(next);
    };
    for (const s of timeline.segments) {
      const { t0, t1 } = s;
      const c = s.component ?? null;
      const transit = s.kind === "transit";
      const label = s.note ?? s.label;
      extend(motion, s, (last) => last.label === label && last.component === c, {
        t0,
        t1,
        kind: transit ? "transit" : "route",
        label,
        // En los comandos, de qué componente es cada uno.
        of: s.note ? s.label : null,
        component: c,
        from: s.from.altitude,
        to: s.to.altitude,
      });

      // Hacia dónde mira: quieto en un rumbo, girando en el lugar, o girando mientras vuela.
      const orbit = !transit && c?.type === "orbit";
      const aimed = s.sweep !== undefined && targetOf(c) !== null;
      // En unos waypoints, el giro de una foto es como cualquier otro: solo la panorámica da la vuelta.
      if (orbit || (s.kind === "shot" && c?.type === "pano" && s.turn)) {
        const text = orbit ? { center: "Mira al centro", outward: "Mira hacia afuera", backward: "Mira hacia atrás", custom: `Mira al ${compass(c.headingAngle ?? 0)}` }[c.heading] ?? "Mira adelante" : "Da la vuelta";
        extend(heading, s, (last) => last.component === c && last.kind === "sweep", { t0, t1, kind: "sweep", label: text, component: c });
      } else if (aimed) {
        extend(heading, s, (last) => last.component === c && last.aimed, { t0, t1, kind: "sweep", label: "Mira al punto", component: c, aimed });
      } else if (Math.abs(s.sweep ?? 0) > 0.01) {
        // En una curva o girando poco a poco: un solo bloque hasta donde termina de girar.
        const to = Geo.normalize(s.heading + s.sweep);
        extend(heading, s, (last) => last.component === c && last.curved, { t0, t1, kind: "sweep", label: `Gira a ${headingText(to)}`, component: c, curved: true, to });
      } else if (Math.abs(s.turn) >= 5) {
        const to = Geo.normalize(s.heading + s.turn);
        heading.push({ t0, t1, kind: "turn", label: `Gira a ${headingText(to)}`, to });
      } else {
        const to = Geo.normalize(s.heading);
        extend(heading, s, (last) => last.kind === "hold" && Math.abs(angleDifference(last.to, to)) < 1, { t0, t1, kind: "hold", label: headingText(to), to });
      }

      // El ángulo de la cámara, que en una órbita o una panorámica cambia mientras vuela.
      const at = (t) => FlightPreview.at(timeline, t).pitch;
      const pano = s.kind === "shot" && c?.type === "pano";
      const angles = pano ? PanoPlan.shots(c.panoType, c.heading, c.gimbalPitch).map((shot) => shot.pitch) : [at(t0 + 1e-6), at(t1 - 1e-6)];
      const [from, to] = pano ? [Math.max(...angles), Math.min(...angles)] : angles;
      const steady = Math.abs(from - to) < 0.5 && !s.tilt;
      extend(gimbal, s, (last) => (steady ? last.steady && Math.abs(last.to - to) < 0.5 : !last.steady && last.component === c), { t0, t1, steady, component: c, from, to });
    }
    for (const g of gimbal) g.label = Math.round(g.from) === Math.round(g.to) ? `${num(g.to)}°` : `${num(g.from)}° → ${num(g.to)}°`;

    // Las fotos, juntas por componente: cuántas y cada cuánto.
    const captures = [];
    let k = 0;
    for (const { t0, shots } of motionShots(timeline, motion)) {
      const times = [...new Set(shots.map((shot) => Math.round(shot.time * 100) / 100))];
      const gaps = times.slice(1).map((t, i) => t - times[i]).sort((a, b) => a - b);
      const every = gaps.length > 1 ? gaps[gaps.length >> 1] : null;
      const text = `${shots.length} ${shots.length === 1 ? "foto" : "fotos"}`;
      captures.push({ t0: Math.min(t0, shots[0].time), t1: shots.at(-1).time, kind: "photo", first: k + 1, count: shots.length, every, label: every ? `${text} · cada ${num(every, 1)} s` : text });
      k += shots.length;
    }
    for (const { t0, t1 } of timeline.videos) captures.push({ t0, t1, kind: "video", label: `Video · ${formatDuration(t1 - t0)}` });
    captures.sort((a, b) => a.t0 - b.t0);
    return { duration: timeline.duration, motion, heading, gimbal, captures, shots: timeline.shots.map((shot) => shot.time) };
  },
};

/** Las fotos de cada componente, con el momento en que llega a él. */
function motionShots(timeline, motion) {
  const groups = [];
  let k = 0;
  for (const shot of timeline.shots) {
    // La foto que cae justo entre dos bloques es del componente, no del tramo que llega a él.
    while (k < motion.length - 1 && motion[k].t1 < shot.time + (motion[k].kind === "transit" ? 1e-6 : -1e-6)) k++;
    const last = groups.at(-1);
    if (last && last.component === motion[k].component) last.shots.push(shot);
    else groups.push({ component: motion[k].component, t0: shot.time, shots: [shot] });
  }
  return groups;
}

const headingText = (heading) => `${compass(heading)} ${num(heading)}°`;

/** La parte de cada foto de una panorámica en la que el dron gira; el resto se queda quieto. */
const PANO_TURN = 0.5;

/**
 * Lo que dibuja la vista previa en 3D (view3d.js), sin nada de la web ni de la app: los tramos del
 * vuelo, las fotos y las formas de la misión. Igual que Scene3d en Kotlin. Las alturas son sobre el
 * despegue, o sobre el suelo de cada punto donde `follows` es verdadero.
 */
export const Scene3d = {
  /** Una zona sin tope se dibuja hasta aquí, en metros. */
  ZONE_TOP: 120,

  of(plan, timeline) {
    const point = ({ position, altitude }) => [position[0], position[1], altitude];
    const lens = droneCamera(plan.drone, "48mp");
    const shapes = [];
    const labels = [];
    for (const { component: c, number, result: route } of PlanPlanner.plan(plan).items) {
      if (!c.enabled) continue;
      if (c.type === "zone") {
        const points = ZonePlanner.outline(c);
        if (points.length >= 3) shapes.push({ type: "zone", points, bottom: c.minAltitude ?? 0, top: c.maxAltitude ?? Math.max(Scene3d.ZONE_TOP, (c.minAltitude ?? 0) + 10) });
      }
      if (c.type === "gcp" && c.points.length) {
        shapes.push({ type: "gcp", points: c.points.map((p) => p.position), names: c.points.map((p) => p.name), checks: c.points.map((p) => p.check) });
      }
      if (!route) continue;
      if (c.type === "map") {
        shapes.push({ type: "area", points: c.boundary });
        for (const zone of Exclusions.own(c)) shapes.push({ type: "exclusion", points: zone.boundary });
      }
      else if (c.type === "corridor") {
        const points = CorridorPlanner.outline(c);
        if (points.length >= 3) shapes.push({ type: "area", points });
      } else if (c.type === "orbit") shapes.push({ type: "pole", position: c.center, top: c.poiAltitude ?? 0 });
      else if (c.type === "waypoints" && targetOf(c)) shapes.push({ type: "pole", position: targetOf(c), top: c.poiAltitude ?? 0 });
      else if (c.type === "facade") {
        shapes.push({ type: "wall", points: FacadePlanner.points(c), closed: c.face !== "line", bottom: 0, top: FacadePlanner.highest(c) });
      }
      const start = routePoints(c, route)[0];
      if (start) labels.push({ text: String(number), position: start.position, altitude: start.altitude, follows: TerrainFollow.follows(c) });
    }
    return {
      takeoff: timeline.takeoff ?? null,
      // [desde (s), hasta (s), desde dónde, hasta dónde, si es un tránsito, si va sobre el suelo]
      segments: timeline.segments.map((segment) => {
        const transit = segment.kind === "transit";
        return [segment.t0, segment.t1, point(segment.from), point(segment.to), transit, !transit && segment.component ? TerrainFollow.follows(segment.component) : false];
      }),
      shots: timeline.shots.map((shot) => [shot.time, shot.position[0], shot.position[1]]),
      shapes,
      labels,
      // Lo que ve la cámara del dron de la misión a 1 m, de ancho y de alto.
      lens: [lens.sensorWidthMm / lens.focalLengthMm, lens.sensorHeightMm / lens.focalLengthMm],
    };
  },
};

// ---- KML y KMZ ----

const KML_DEFAULT_ALTITUDE = 30;
/** Hasta cuántos componentes se sacan de un archivo (uno de Google Earth puede traer cientos de cosas). */
const KML_MAX_COMPONENTS = 30;

const kmlTag = (name) => `(?:\\w+:)?${name}`;
const kmlBlocks = (text, name) => [...text.matchAll(new RegExp(`<${kmlTag(name)}\\b[^>]*>([\\s\\S]*?)</${kmlTag(name)}>`, "g"))].map((m) => m[1]);
const kmlFirst = (text, name) => kmlBlocks(text, name)[0] ?? null;

/** La letra de ese código; nada si ninguna lo tiene (un archivo dañado). */
const character = (code) => (code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : "");

/** Un número escrito en un archivo (KML, GPX o CSV); null si no lo es o es absurdo. */
const fileNumber = (text) => (/^\s*[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?\s*$/i.test(text ?? "") ? optionalNumber(text) : null);

/** El punto de un archivo, con 7 decimales; null si no son una latitud y una longitud. */
function filePosition(latitude, longitude) {
  const [lat, lon] = [fileNumber(latitude), fileNumber(longitude)];
  return lat === null || lon === null || Math.abs(lat) > 90 || Math.abs(lon) > 180 ? null : [round7(lat), round7(lon)];
}

/** El texto de un elemento: lo de adentro de CDATA tal cual, o con las entidades de XML convertidas. */
function kmlText(raw) {
  if (raw === null) return null;
  const cdata = [...raw.matchAll(/<!\[CDATA\[([\s\S]*?)\]\]>/g)];
  if (cdata.length) return cdata.map((m) => m[1]).join("");
  return raw
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => character(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => character(parseInt(n, 16)))
    .replace(/&amp;/g, "&")
    .trim();
}

const kmlNumber = (text, name) => fileNumber(kmlText(kmlFirst(text, name)));

/** Los puntos de <coordinates>: [lat, lon] y la altura (o null). */
function kmlCoordinates(text) {
  const raw = kmlFirst(text, "coordinates");
  if (raw === null) return [];
  return raw
    .trim()
    .split(/\s+/)
    .map((tuple) => tuple.split(","))
    .map(([lon, lat, alt]) => ({ position: filePosition(lat, lon), altitude: fileNumber(alt) }))
    .filter((p) => p.position);
}

const round7 = (x) => Math.round(x * 1e7) / 1e7;

/** El KML repite el primer punto al final para cerrar el polígono: sin ese. */
const openRing = (ring) => (ring.length > 1 && ring[0][0] === ring.at(-1)[0] && ring[0][1] === ring.at(-1)[1] ? ring.slice(0, -1) : ring);

/** La velocidad propia de un punto de DJI; null si usa la de todos. */
const wpmlSpeed = (placemark) => (kmlNumber(placemark, "useGlobalSpeed") === 1 ? null : kmlNumber(placemark, "waypointSpeed"));

/** A cuántos metros de un punto de DJI empieza su curva; 0 si se detiene ahí. */
function wpmlCurve(placemark, global) {
  const own = kmlNumber(placemark, "useGlobalTurnParam") === 1 ? null : kmlText(kmlFirst(placemark, "waypointTurnMode"));
  const damping = kmlNumber(placemark, "waypointTurnDampingDist") ?? 0;
  const mode = own ?? global;
  if (mode === "coordinateTurn") return damping;
  if (mode === "toPointAndPassWithContinuityCurvature") return damping >= WaypointRuns.MIN_CURVE ? damping : WaypointImport.PASS_CURVE;
  return 0;
}

/**
 * Lee un KML (de Google Earth, de Dronelink, de DJI o de esta app). Devuelve {name, plan,
 * components}: `plan` si el archivo es de esta app (trae la misión entera); si no, los
 * componentes que salen de él:
 * - cada polígono, un mapa (sus huecos, zonas excluidas);
 * - cada línea, un corredor;
 * - los puntos, un recorrido de waypoints (o, si es uno solo, el centro de una órbita).
 * Los waypoints de DJI (WPML) traen su altura, su velocidad y si se pasan en curva.
 */
export function importKml(text) {
  const withoutPlacemarks = text.replace(new RegExp(`<${kmlTag("Placemark")}\\b[\\s\\S]*?</${kmlTag("Placemark")}>`, "g"), "");
  const name = kmlText(kmlFirst(withoutPlacemarks, "name")) || kmlText(kmlFirst(text, "name")) || null;

  // Una misión de esta app: va entera en los datos del documento.
  const embedded = text.match(/<(?:\w+:)?Data\s+name="mini4pro"\s*>\s*<(?:\w+:)?value>([\s\S]*?)<\/(?:\w+:)?value>/);
  if (embedded) {
    try {
      return { name, plan: normalizePlan(JSON.parse(kmlText(embedded[1]))), components: [] };
    } catch {
      // Si no se puede leer, se toma como un KML cualquiera.
    }
  }

  const wpml = /<wpml:/.test(text);
  const heightMode = kmlText(kmlFirst(text, "heightMode")) ?? kmlText(kmlFirst(text, "executeHeightMode"));
  const globalHeight = kmlNumber(withoutPlacemarks, "globalHeight");
  const speed = kmlNumber(withoutPlacemarks, "autoFlightSpeed") ?? kmlNumber(withoutPlacemarks, "globalTransitionalSpeed");

  const turnMode = kmlText(kmlFirst(withoutPlacemarks, "globalWaypointTurnMode"));

  const components = [];
  const points = [];
  for (const placemark of kmlBlocks(text, "Placemark")) {
    const label = kmlText(kmlFirst(placemark, "name")) || null;
    for (const polygon of kmlBlocks(placemark, "Polygon")) {
      const ring = openRing(kmlCoordinates(kmlFirst(polygon, "outerBoundaryIs") ?? polygon).map((c) => c.position));
      if (ring.length < 3) continue;
      const map = { ...newMapComponent(ring), name: label };
      // Los huecos del polígono son zonas excluidas.
      map.exclusions = kmlBlocks(polygon, "innerBoundaryIs")
        .flatMap((inner) => (kmlBlocks(inner, "LinearRing").length ? kmlBlocks(inner, "LinearRing") : [inner]))
        .map((inner) => openRing(kmlCoordinates(inner).map((c) => c.position)))
        .filter((hole) => hole.length >= 3);
      map.direction = MapPlanner.longestEdgeDirection(ring) ?? 0;
      components.push(map);
    }
    for (const line of kmlBlocks(placemark, "LineString")) {
      const path = kmlCoordinates(line).map((c) => c.position);
      if (path.length >= 2) components.push({ ...newCorridorComponent(path), name: label });
    }
    for (const point of kmlBlocks(placemark, "Point")) {
      const [coordinate] = kmlCoordinates(point);
      if (!coordinate) continue;
      const mode = kmlText(kmlFirst(point, "altitudeMode"));
      let altitude = null;
      if (wpml) {
        const own = kmlNumber(placemark, "useGlobalHeight") === 1 ? null : kmlNumber(placemark, "height") ?? kmlNumber(placemark, "executeHeight");
        altitude = own ?? globalHeight;
      } else if (mode === "relativeToGround") {
        altitude = coordinate.altitude;
      }
      points.push({ position: coordinate.position, altitude: altitude > 0 ? altitude : null, aboveGround: !wpml && mode === "relativeToGround", index: kmlNumber(placemark, "index"), name: label, speed: wpml ? wpmlSpeed(placemark) : null, curve: wpml ? wpmlCurve(placemark, turnMode) : null });
    }
  }

  if (points.length === 1 && !wpml) {
    components.push({ ...newOrbitComponent(points[0].position), name: points[0].name });
  } else if (points.length) {
    // Los de DJI traen su orden; los demás van en el orden del archivo.
    if (points.every((p) => p.index !== null)) points.sort((a, b) => a.index - b.index);
    const waypoints = newWaypointsComponent(points.map((p) => newWaypoint(p.position, p.altitude ?? KML_DEFAULT_ALTITUDE)));
    waypoints.terrainFollow = wpml ? heightMode === "aboveGroundLevel" || heightMode === "realTimeFollowSurface" : points.every((p) => p.aboveGround && p.altitude !== null);
    if (speed > 0) waypoints.speed = Math.min(15, Math.max(1, speed));
    components.push(WaypointImport.withPoints(waypoints, points.map((p) => p.speed), points.map((p) => p.curve)));
  }
  return { name, plan: null, components: components.slice(0, KML_MAX_COMPONENTS) };
}

// ---- Dronelink (.dronelink) ----

/** El radio de la Tierra que usa Dronelink para pasar de desplazamientos a coordenadas. */
const DRONELINK_EARTH_RADIUS = 6378137;
/** La altura máxima de una zona de Dronelink si no trae una (100 pies). */
const DRONELINK_ZONE_MAX_ALTITUDE = 30.48;
// Las mismas constantes que Math.toRadians y Math.toDegrees de Java, para dar los mismos números que la app.
const dlRad = (d) => d * 0.017453292519943295;
const dlDeg = (r) => r * 57.29577951308232;
const roundTo = (x, decimals) => {
  const k = 10 ** decimals;
  return Math.round(x * k) / k;
};
/** Un rumbo en grados, de 0 a 360, con un decimal. */
const dlBearingDegrees = (radians) => roundTo(Geo.normalize(dlDeg(radians)), 1) % 360;

// ---- LZ-UTF8, la compresión de los archivos .dronelink ----
// La librería lzutf8 que usa Dronelink, guardada como texto de 15 bits por letra ("StorageBinaryString").
// Igual que LzUtf8 en Kotlin. LZ-UTF8 deja los bytes de UTF-8 tal cual y cambia lo repetido por
// "110lllll 0ddddddd" (d < 128) o "111lllll 0ddddddd dddddddd": copiar l bytes (4 a 31) de d bytes
// atrás. Como el byte de después de un puntero nunca empieza con 1, no se confunde con una letra de
// varios bytes.

const LZ_MIN_LENGTH = 4;
const LZ_MAX_LENGTH = 31;
const LZ_MAX_DISTANCE = 32767;
/** Cuántos lugares anteriores con los mismos 4 bytes se prueban (los más recientes). */
const LZ_CANDIDATES = 32;
/** La letra con que la versión "Storage" reemplaza el byte 0. */
const LZ_ZERO_STAND_IN = String.fromCharCode(0x8002);
const LZ_BOM = String.fromCharCode(0xfeff);

function lzCompress(input) {
  const output = [];
  const seen = new Map();
  const key = (at) => (input[at] << 24) | (input[at + 1] << 16) | (input[at + 2] << 8) | input[at + 3];
  const remember = (at) => {
    if (at + LZ_MIN_LENGTH > input.length) return;
    const k = key(at);
    const list = seen.get(k);
    if (list) list.push(at);
    else seen.set(k, [at]);
  };
  let i = 0;
  while (i < input.length) {
    let bestLength = 0;
    let bestDistance = 0;
    const before = i + LZ_MIN_LENGTH <= input.length ? seen.get(key(i)) : undefined;
    if (before) {
      for (let k = before.length - 1; k >= 0 && k >= before.length - LZ_CANDIDATES; k--) {
        const from = before[k];
        const distance = i - from;
        if (distance > LZ_MAX_DISTANCE) break;
        let length = 0;
        while (length < LZ_MAX_LENGTH && i + length < input.length && input[from + length] === input[i + length]) length++;
        if (length > bestLength) {
          bestLength = length;
          bestDistance = distance;
          if (length === LZ_MAX_LENGTH) break;
        }
      }
    }
    if (bestLength >= LZ_MIN_LENGTH) {
      if (bestDistance < 128) output.push(0xc0 | bestLength, bestDistance);
      else output.push(0xe0 | bestLength, bestDistance >>> 8, bestDistance & 255);
      for (let at = i; at < i + bestLength; at++) remember(at);
      i += bestLength;
    } else {
      output.push(input[i]);
      remember(i);
      i++;
    }
  }
  return Uint8Array.from(output);
}

/** null si los datos están dañados. */
function lzDecompress(input) {
  let output = new Uint8Array(Math.max(1024, input.length * 4));
  let size = 0;
  const put = (value) => {
    if (size === output.length) {
      const bigger = new Uint8Array(size * 2);
      bigger.set(output);
      output = bigger;
    }
    output[size++] = value;
  };
  let i = 0;
  while (i < input.length) {
    const value = input[i];
    if (value >>> 6 !== 3) {
      put(input[i++]);
      continue;
    }
    const sequence = value >>> 5;
    // Un puntero cortado al final no trae nada útil.
    if (i === input.length - 1 || (i === input.length - 2 && sequence === 7)) break;
    const second = input[i + 1];
    if (second >>> 7 === 1) {
      // El primer byte de una letra de varios bytes, no un puntero.
      put(input[i++]);
      continue;
    }
    const length = value & 31;
    const distance = sequence === 6 ? second : (second << 8) | input[i + 2];
    i += sequence === 6 ? 2 : 3;
    const from = size - distance;
    if (distance <= 0 || from < 0) return null;
    for (let k = 0; k < length; k++) put(output[from + k]);
  }
  return output.subarray(0, size);
}

/** Los bytes como letras de 15 bits; al final, 32768 + (si sobra un byte de relleno). */
function lzEncodeStorage(input) {
  if (!input.length) return "";
  const codes = [];
  let remainder = 0;
  let state = 1;
  for (let i = 0; i < input.length; i += 2) {
    const value = i === input.length - 1 ? input[i] << 8 : (input[i] << 8) | input[i + 1];
    codes.push((remainder << (16 - state)) | (value >>> state));
    remainder = value & ((1 << state) - 1);
    if (state === 15) {
      codes.push(remainder);
      remainder = 0;
      state = 1;
    } else {
      state++;
    }
    if (i >= input.length - 2) codes.push(remainder << (16 - state));
  }
  codes.push(32768 | input.length % 2);
  let text = "";
  for (let i = 0; i < codes.length; i += 8192) text += String.fromCharCode(...codes.slice(i, i + 8192));
  return text.replaceAll("\0", LZ_ZERO_STAND_IN);
}

/** Las letras de 15 bits otra vez como bytes. null si no hay nada. */
function lzDecodeStorage(input) {
  const text = input.replaceAll(LZ_ZERO_STAND_IN, "\0");
  const output = new Uint8Array(text.length * 2 + 2);
  let position = 0;
  let remainder = 0;
  let state = 0;
  for (let i = 0; i < text.length; i++) {
    const value = text.charCodeAt(i);
    if (value >= 32768) {
      // La marca final: 32769 = el último byte era de relleno.
      if (value === 32769) position--;
      state = 0;
      continue;
    }
    if (state === 0) {
      remainder = value;
    } else {
      const pair = (remainder << state) | (value >>> (15 - state));
      output[position++] = pair >>> 8;
      output[position++] = pair & 255;
      remainder = value & ((1 << (15 - state)) - 1);
    }
    state = state === 15 ? 0 : state + 1;
  }
  return position <= 0 ? null : output.subarray(0, position);
}

/** El texto de un .dronelink a partir del JSON. */
export const packDronelink = (json) => lzEncodeStorage(lzCompress(new TextEncoder().encode(json)));

/** El JSON de un .dronelink. null si no se puede leer. */
export function unpackDronelink(text) {
  const bytes = lzDecodeStorage(text);
  const raw = bytes ? lzDecompress(bytes) : null;
  return raw ? new TextDecoder().decode(raw) : null;
}

/** El JSON de un archivo .dronelink: tal cual si no viene comprimido, o descomprimido. null si no es de Dronelink. */
export function decodeDronelink(text) {
  let start = 0;
  while (start < text.length && (text[start] === LZ_BOM || " \t\r\n".includes(text[start]))) start++;
  const trimmed = text.slice(start);
  if (trimmed.startsWith("{")) return trimmed;
  if (!trimmed || trimmed.startsWith("<")) return null;
  const json = unpackDronelink(trimmed);
  return json?.startsWith("{") ? json : null;
}

/** El punto a `meters` de `from` con rumbo `bearing` (radianes), como lo calcula Dronelink. */
export function dronelinkDestination(from, bearing, meters) {
  const delta = meters / DRONELINK_EARTH_RADIUS;
  const phi1 = dlRad(from[0]);
  const lambda1 = dlRad(from[1]);
  const phi2 = Math.asin(Math.sin(phi1) * Math.cos(delta) + Math.cos(phi1) * Math.sin(delta) * Math.cos(bearing));
  let lambda2 = lambda1 + Math.atan2(Math.sin(bearing) * Math.sin(delta) * Math.cos(phi1), Math.cos(delta) - Math.sin(phi1) * Math.sin(phi2));
  if (lambda2 < -Math.PI || lambda2 > Math.PI) lambda2 = ((lambda2 + 3 * Math.PI) % (2 * Math.PI)) - Math.PI;
  return [round7(dlDeg(phi2)), round7(dlDeg(lambda2))];
}

/** Distancia en metros, con el mismo radio de la Tierra que Dronelink. */
export function dronelinkDistance(a, b) {
  const dLat = dlRad(b[0] - a[0]);
  const dLon = dlRad(b[1] - a[1]);
  const h = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(dlRad(a[0])) * Math.cos(dlRad(b[0])) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return DRONELINK_EARTH_RADIUS * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

/** Rumbo en grados de `a` a `b` sobre la esfera (0 = norte). */
export function dronelinkBearing(a, b) {
  const phi1 = dlRad(a[0]);
  const phi2 = dlRad(b[0]);
  const dLon = dlRad(b[1]) - dlRad(a[1]);
  const y = Math.sin(dLon) * Math.cos(phi2);
  const x = Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLon);
  return (dlDeg(Math.atan2(y, x)) + 360) % 360;
}

const dlObjects = (array) => (Array.isArray(array) ? array.filter((x) => x && typeof x === "object" && !Array.isArray(x)) : []);
const dlNumber = (json, name) => optionalNumber(json?.[name]);
const dlPath = (json, ...names) => names.reduce((j, name) => (j && typeof j[name] === "object" && j[name] !== null ? j[name] : null), json);
const dlString = (json, name, fallback = "") => (json && typeof json[name] === "string" ? json[name] : fallback);

/**
 * Lee un archivo .dronelink (Export → .dronelink en Dronelink), igual que DronelinkImport en
 * Kotlin. Devuelve {name, plan, components: [], skipped} o null si no es un plan de Dronelink. Trae
 * el plan entero: nombre, despegue, velocidad de tránsito, qué hacer al final y sus componentes en
 * orden. Se convierten:
 * - Map → mapa (el patrón Linear → corredor);
 * - Orbit → órbita (el radio y el punto de inicio salen de su "Orbit Start");
 * - Waypoints → waypoints, con la altura, el rumbo y el gimbal de cada punto;
 * - Photo → foto y Pano → panorámica;
 * - las zonas restringidas del plan → zonas.
 * Lo demás (Facade, Inspection, Commands…) no se importa y va en `skipped`.
 *
 * El archivo es el plan en JSON comprimido con LZ-UTF8 y guardado como texto, 15 bits por letra (el
 * "StorageBinaryString" de la librería lzutf8 que usa Dronelink). En el JSON las posiciones van como
 * desplazamientos (rumbo en radianes desde el norte y metros) desde el punto del plan, los ángulos
 * en radianes y las velocidades en m/s.
 */
export function importDronelink(text) {
  const json = decodeDronelink(text);
  if (!json) return null;
  let plan;
  try {
    plan = JSON.parse(json);
  } catch {
    return null;
  }
  if (!plan || plan.type !== "PlanComponent") return null;

  const coordinate = (c) => {
    const lat = dlNumber(c, "latitude");
    const lon = dlNumber(c, "longitude");
    if (lat === null || lon === null || (Math.abs(lat) < 1e-6 && Math.abs(lon) < 1e-6)) return null;
    if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
    return [round7(lat), round7(lon)];
  };
  const origin = coordinate(plan.coordinate);
  if (!origin) return null;

  /** Un desplazamiento: [rumbo en radianes, metros]. */
  const vector = (v) => {
    if (!v || typeof v !== "object" || (!("direction" in v) && !("magnitude" in v))) return null;
    return [dlNumber(v, "direction") ?? 0, dlNumber(v, "magnitude") ?? 0];
  };
  const point = (reference, [direction, magnitude]) => dronelinkDestination(reference, direction, magnitude);
  // La altura del suelo sobre el mar en el despegue, para las alturas "msl".
  const elevation = dlObjects(plan.elevations).at(-1)?.altitude;
  const ground = elevation?.system === "msl" ? dlNumber(elevation, "value") : null;
  const speedOf = (j) => {
    const max = dlNumber(dlPath(j, "droneMotionLimits", "position", "x", "velocity"), "max");
    return max !== null && max > 0 ? max : null;
  };
  const planSpeed = speedOf(plan);
  const skipped = [];

  /** El punto desde donde se miden los desplazamientos de un componente. */
  const referenceOf = (j, parent) => {
    const reference = dlPath(j, "reference");
    if (!reference) return parent;
    if (reference.source === "input") return coordinate(dlPath(reference, "input", "coordinate")) ?? parent;
    return origin;
  };
  /** Una altura de Dronelink: sobre el despegue (atl), sobre el suelo (agl) o sobre el mar (msl). */
  const height = (h) => {
    const value = dlNumber(h, "value");
    if (value === null) return null;
    const system = dlString(h, "system", "atl");
    if (system === "agl") return { meters: roundTo(value, 1), aboveGround: true };
    if (system === "msl") return { meters: roundTo(value - (ground ?? 0), 1), aboveGround: false };
    return { meters: roundTo(value, 1), aboveGround: false };
  };
  const componentSpeed = (j, fallback) => roundTo(Math.min(15, Math.max(1, speedOf(j) ?? planSpeed ?? fallback)), 2);
  /** El ángulo del gimbal (grados) del canal 0. */
  const gimbalPitch = (g) => {
    const x = dlNumber(dlPath(g, "0"), "x");
    return x === null ? null : roundTo(dlDeg(x), 1);
  };
  const nameOf = (j) => dlString(dlPath(j, "descriptors"), "name").trim() || null;
  const captureModeOf = (j) => {
    const type = dlObjects(j.cameraCaptureConfigurations)[0]?.captureType;
    return type === "photos" ? "photo" : type === "video" ? "video" : "none";
  };
  const photoTypeOf = (j) => (j.cameraPhotoMode === "aeb" ? "aeb3" : "single");

  function map(j, reference, start, altitude) {
    const boundary = dlObjects(j.boundaryPoints).map((b) => vector(b.offset)).filter(Boolean).map((v) => point(reference, v));
    const imageWidth = dlNumber(dlPath(j, "cameraSpecification", "image"), "width") ?? 8064;
    const photoSize = imageWidth < 6000 ? "12mp" : "48mp";
    const frontOverlap = roundTo((dlNumber(j, "frontOverlap") ?? 0.75) * 100, 1);
    const sideOverlap = roundTo((dlNumber(j, "sideOverlap") ?? 0.7) * 100, 1);
    const gimbal = gimbalPitch(j.gimbalOrientations) ?? -90;
    const cameraMode = dlString(j, "cameraMode", "photo");
    const captureMode = cameraMode === "photo" ? "photo" : cameraMode === "video" ? "video" : "none";
    const speed = componentSpeed(j, 8);
    const captureSpeed = dlNumber(dlPath(j, "captureDroneMotionLimits", "position", "x", "velocity"), "max");
    if (j.pattern === "linear") {
      if (boundary.length < 2) return null;
      const corridor = {
        ...newCorridorComponent(boundary),
        name: nameOf(j),
        altitude: altitude?.meters ?? 30,
        terrainFollow: altitude?.aboveGround ?? false,
        frontOverlap,
        sideOverlap,
        gimbalPitch: gimbal,
        maxSpeed: speed,
        minPhotoInterval: dlNumber(j, "minCaptureInterval") ?? 5,
        captureMode,
        photoSize,
        photoType: photoTypeOf(j),
        captureSpeed: captureSpeed === null ? null : roundTo(captureSpeed, 2),
      };
      // Por número de pasadas: el ancho justo para ese número de pasadas con este traslape
      // (redondeado hacia abajo, para que no salga una pasada de más).
      const passes = dlNumber(j, "mapPatternLinearPassCount");
      corridor.width =
        j.mapPatternLinearStrategy === "passCount" && passes !== null
          ? Math.floor(passes * CorridorPlanner.spacing(corridor).line * 10) / 10
          : roundTo(dlNumber(j, "mapPatternLinearCorridorWidth") ?? 40, 1);
      return corridor;
    }
    if (boundary.length < 3) return null;
    const strategy = dlString(j, "droneOrientationStrategy", "forward");
    const orientation = dlPath(j, "droneOrientation");
    const z = dlNumber(orientation, "z");
    const preferred = vector(j.preferredStartOffset);
    return {
      ...newMapComponent(boundary),
      name: nameOf(j),
      altitude: altitude?.meters ?? 30,
      terrainFollow: altitude?.aboveGround ?? false,
      frontOverlap,
      sideOverlap,
      direction: dlBearingDegrees(dlNumber(j, "direction") ?? 0),
      pattern: j.pattern === "grid" ? "grid" : "normal",
      start: preferred ? point(reference, preferred) : start,
      gimbalPitch: gimbal,
      maxSpeed: speed,
      minPhotoInterval: dlNumber(j, "minCaptureInterval") ?? 5,
      captureMode,
      photoSize,
      capturePriority: j.capturePriority === "time" ? "time" : "distance",
      photoType: photoTypeOf(j),
      captureSpeed: captureSpeed === null ? null : roundTo(captureSpeed, 2),
      spacing: j.spacing === "distance" ? "distance" : "overlap",
      frontDistance: roundTo(dlNumber(j, "frontDistance") ?? 10, 1),
      sideDistance: roundTo(dlNumber(j, "sideDistance") ?? 10, 1),
      heading: MAP_HEADINGS.some(([key]) => key === strategy) ? strategy : "forward",
      headingAngle: z === null ? 0 : dlBearingDegrees(z),
      headingReference: orientation?.zReference === "path" ? "path" : "north",
      verifyFileCreated: j.captureVerifyFileCreated === true,
    };
  }

  function orbit(j, reference, start, altitude) {
    const centerOffset = vector(j.centerOffset);
    const center = centerOffset ? point(reference, centerOffset) : reference;
    const orientation = dlPath(j, "droneOrientation");
    const z = dlNumber(orientation, "z");
    // Sin rumbo propio, Dronelink mira al centro. Respecto a la ruta: 0° adelante, 180° atrás, y
    // hacia afuera es a la izquierda en sentido horario (-90°) y a la derecha en antihorario.
    const clockwise = j.direction !== "counterclockwise";
    const near = (angle) => Math.abs(angleDifference(angle, dlDeg(z))) < 45;
    let heading = "center";
    if (orientation && z !== null) {
      if (orientation.zReference === "north") heading = "custom";
      else if (orientation.zReference === "path" && near(0)) heading = "forward";
      else if (orientation.zReference === "path" && near(180)) heading = "backward";
      else if (orientation.zReference === "path" && near(clockwise ? -90 : 90)) heading = "outward";
    }
    // Sin ángulo del gimbal, Dronelink apunta la cámara al centro, en el suelo.
    const gimbal = gimbalPitch(j.gimbalOrientations);
    const radius = start ? dronelinkDistance(center, start) : 30;
    const finalRadius = dlNumber(j, "finalRadius");
    return {
      ...newOrbitComponent(center),
      name: nameOf(j),
      radius: roundTo(Math.max(1, radius), 1),
      altitude: altitude?.meters ?? 20,
      finalAltitude: height(j.finalAltitude)?.meters ?? null,
      finalRadius: finalRadius === null ? null : roundTo(finalRadius, 1),
      clockwise,
      rotations: roundTo((dlNumber(j, "circumference") ?? 2 * Math.PI) / (2 * Math.PI), 2),
      startBearing: start ? roundTo(dronelinkBearing(center, start), 1) % 360 : null,
      speed: componentSpeed(j, 4),
      heading,
      headingAngle: heading === "custom" ? dlBearingDegrees(z) : 0,
      poiAltitude: gimbal === null && heading === "center" ? 0 : null,
      gimbalPitch: gimbal ?? -20,
      captureMode: captureModeOf(j),
    };
  }

  /** De lado si todos los puntos con rumbo respecto a la ruta miran a 90° a la izquierda o a la derecha. */
  function travelHeading(j) {
    const sides = dlObjects(j.waypoints)
      .map((waypoint) => dlPath(waypoint, "marker", "droneOrientation"))
      .filter((orientation) => dlString(orientation, "zReference") === "path" && dlNumber(orientation, "z") !== null)
      .map((orientation) => (dlNumber(orientation, "z") * 180) / Math.PI);
    if (!sides.length) return "forward";
    const found = TRAVEL_HEADINGS.find(([key]) => sides.every((z) => Math.abs(angleDifference(travelOffset(key), z)) < 45));
    return found ? found[0] : "forward";
  }

  function path(j, reference, altitude) {
    let current = altitude?.meters ?? 30;
    const points = [];
    for (const waypoint of dlObjects(j.waypoints)) {
      const offset = vector(waypoint.offset);
      if (!offset) continue;
      const marker = dlPath(waypoint, "marker");
      const own = height(dlPath(marker, "altitude"));
      if (own) current = own.meters;
      const orientation = dlPath(marker, "droneOrientation");
      const z = dlString(orientation, "zReference", "north") === "north" ? dlNumber(orientation, "z") : null;
      points.push({ ...newWaypoint(point(reference, offset), current), heading: z === null ? null : dlBearingDegrees(z), gimbalPitch: gimbalPitch(dlPath(marker, "gimbalOrientations")) });
    }
    if (!points.length) return null;
    return {
      ...newWaypointsComponent(points),
      name: nameOf(j),
      altitude: altitude?.meters ?? 30,
      terrainFollow: altitude?.aboveGround ?? false,
      speed: componentSpeed(j, 5),
      heading: travelHeading(j),
      captureMode: captureModeOf(j),
    };
  }

  function photo(j, start, altitude) {
    if (!start) return null;
    return {
      ...newPhotoComponent(start),
      name: nameOf(j),
      altitude: altitude?.meters ?? 30,
      terrainFollow: altitude?.aboveGround ?? false,
      heading: dlBearingDegrees(dlNumber(j, "heading") ?? 0),
      gimbalPitch: gimbalPitch(j.gimbalOrientations) ?? -30,
      photoType: photoTypeOf(j),
    };
  }

  /** Las panorámicas de Dronelink son esféricas u horizontales (360°): las dos salen como Esfera. */
  function pano(j, start, altitude) {
    if (!start) return null;
    return {
      ...newPanoComponent(start),
      name: nameOf(j),
      altitude: altitude?.meters ?? 40,
      terrainFollow: altitude?.aboveGround ?? false,
      panoType: "sphere",
      heading: dlBearingDegrees(dlNumber(j, "heading") ?? 0),
    };
  }

  /** Los componentes de un componente de Dronelink (una lista se abre en los suyos). */
  function component(j, parent) {
    const reference = referenceOf(j, parent);
    const approach = dlPath(j, "approachComponent");
    const startOffset = vector(dlPath(approach, "destinationOffset"));
    const start = startOffset ? point(reference, startOffset) : null;
    const altitude = height(dlPath(approach, "altitudeRange", "altitude"));
    const type = dlString(j, "type");
    switch (type) {
      case "ListComponent":
        return dlObjects(j.childComponents).flatMap((child) => component(child, reference));
      case "MapComponent":
        return [map(j, reference, start, altitude)].filter(Boolean);
      case "OrbitComponent":
        return [orbit(j, reference, start, altitude)].filter(Boolean);
      case "PathComponent":
        return [path(j, reference, altitude)].filter(Boolean);
      case "PhotoComponent":
        return [photo(j, start, altitude)].filter(Boolean);
      case "PanoComponent":
        return [pano(j, start, altitude)].filter(Boolean);
      default:
        skipped.push(type.replace(/Component$/, "") || "?");
        return [];
    }
  }

  function zone(restriction) {
    const z = dlPath(restriction, "zone");
    if (!z) return null;
    const reference = referenceOf(z, origin);
    const boundary = dlObjects(z.boundaryPoints).map((b) => vector(b.offset)).filter(Boolean).map((v) => point(reference, v));
    const circle = dlString(z, "shape", "circle") === "circle";
    if ((circle && boundary.length < 2) || (!circle && boundary.length < 3)) return null;
    const min = height(z.minAltitude)?.meters ?? null;
    const max = height(z.maxAltitude)?.meters ?? DRONELINK_ZONE_MAX_ALTITUDE;
    return {
      // Redonda: el primer punto es el centro y el segundo marca el radio.
      ...newZoneComponent(circle ? "circle" : "polygon", circle ? boundary.slice(0, 2) : boundary),
      name: nameOf(restriction),
      minAltitude: min !== null && min > 0 ? min : null,
      // Sin tope en esta app se exporta como 500 m.
      maxAltitude: max < DRONELINK_NO_LIMIT ? max : null,
    };
  }

  const name = dlString(dlPath(plan, "descriptors"), "name").trim() || null;
  const components = [];
  const root = dlPath(plan, "rootComponent");
  if (root) components.push(...component(root, origin));
  for (const restriction of dlObjects(plan.restrictionZones)) {
    const z = zone(restriction);
    if (z) components.push(z);
  }
  const takeoffOffset = vector(plan.takeoffOffset);
  const result = newPlan(name ?? "Misión de Dronelink", components);
  result.takeoff = takeoffOffset ? point(origin, takeoffOffset) : origin;
  const complete = dlString(plan, "completeAction", "returnHome");
  result.finishAction = complete === "none" ? "HOVER" : complete === "autoLand" ? "LAND" : "GO_HOME";
  result.transitSpeed = planSpeed === null ? 8 : roundTo(Math.min(15, Math.max(1, planSpeed)), 2);
  return { name, plan: result, components: [], skipped };
}

// ---- Exportar a Dronelink (.dronelink) ----

/** Una zona sin altura máxima sale con esta (m). */
export const DRONELINK_NO_LIMIT = 500;

/** El nombre de archivo: el de la misión sin caracteres raros, como los KMZ ("Finca.dronelink"). */
export const dronelinkFileName = (name) =>
  (String(name ?? "").replace(/[^\p{L}\p{N} _-]/gu, "").trim().replace(/\s+/g, " ") || "Mision") + ".dronelink";

/** Un objeto sin los campos null. */
const dlObj = (fields) => {
  const json = {};
  for (const [key, value] of Object.entries(fields)) if (value !== null && value !== undefined) json[key] = value;
  return json;
};
const dlTyped = (type, fields = {}) => dlObj({ type, ...fields });
const dlLimits = (max, min) => dlTyped("Limits", { max, min });
const dlMotion = ([vMax, vMin], [aMax, aMin]) => dlTyped("MotionLimits", { velocity: dlLimits(vMax, vMin), acceleration: dlLimits(aMax, aMin) });
/** Solo la velocidad horizontal máxima; lo demás queda como en el plan. */
const dlSpeedLimits = (speed) =>
  speed === null || speed === undefined
    ? dlTyped("MotionLimits6Optional")
    : dlTyped("MotionLimits6Optional", { position: dlTyped("MotionLimits3Optional", { x: dlTyped("MotionLimitsOptional", { velocity: dlLimits(speed, 0) }) }) });
const dlAltitude = (meters, aboveGround) => dlTyped("Altitude", { system: aboveGround ? "agl" : "atl", value: meters });
const dlGimbal = (pitch) => ({ 0: dlTyped("Orientation3Optional", { x: dlRad(pitch), xReference: "horizon", zReference: "north" }) });
const dlCapture = (mode) =>
  mode === "photo"
    ? [dlTyped("CameraCaptureConfiguration", { channel: 0, captureType: "photos" })]
    : mode === "video"
      ? [dlTyped("CameraCaptureConfiguration", { channel: 0, captureType: "video" })]
      : null;
const dlPhotoMode = (photoType) => (photoType === "single" ? "single" : "aeb");
const DL_EXCLUSIONS_NOTE = "Dronelink no tiene zonas excluidas en un mapa, ahí las líneas las cruzan.";
const DL_AEB_NOTE = "Dronelink usa el AEB de la cámara (sale como AEB 3).";

/**
 * Una misión como archivo .dronelink, para abrirla en Dronelink (Importar en la web o en la app de
 * Dronelink). Igual que DronelinkExport en Kotlin, y lo inverso de importDronelink:
 * - mapa → Map; corredor → Map con patrón Linear;
 * - órbita → Orbit, con el "Orbit Start" en el punto de inicio;
 * - waypoints → Waypoints, con la altura, el rumbo y el gimbal de cada punto;
 * - foto → Photo, panorámica → Pano (esférica), zonas → zonas restringidas del plan.
 * Fachada, comandos y lo apagado no pasan; `notes` dice qué cambió o faltó.
 *
 * Cada objeto lleva su "type" y los campos que el kernel de Dronelink exige al leerlo, con la misma
 * forma que un plan exportado por Dronelink. Las posiciones van como desplazamientos (rumbo en
 * radianes desde el norte y metros) desde el despegue, que es el punto del plan.
 *
 * Devuelve {json, notes, text}: `text` es el contenido del archivo, comprimido como lo guarda
 * Dronelink. `ids` da los identificadores nuevos (en las pruebas, unos fijos).
 */
export function exportDronelink(plan, takeoff = takeoffOf(plan), ids = () => crypto.randomUUID()) {
  const origin = takeoff;
  const notes = [];
  const skipped = [];
  /** El desplazamiento de `point` desde el despegue, como lo mide Dronelink. */
  const offset = (point) => dlTyped("Vector2", { direction: dlRad(dronelinkBearing(origin, point)), magnitude: dronelinkDistance(origin, point) });
  const reference = () => dlTyped("SourcedGeoSpatial", { id: ids(), source: "plan" });
  /** Lo que todo componente de Dronelink trae. */
  const base = (type, name) =>
    dlObj({
      id: ids(),
      type,
      coordinate: dlTyped("GeoCoordinate", { latitude: 0, longitude: 0 }),
      descriptors: dlTyped("Descriptors", { name }),
      resetReengagementCommands: false,
      dynamicHomeLocation: false,
      required: true,
      requiredFailureMode: "disengage",
      exclusive: false,
      reference: reference(),
    });
  /** Un componente que vuela: su velocidad y su "Start" (a dónde llega primero y a qué altura). */
  const motionComponent = (type, name, speed, start, height, aboveGround) => {
    const json = base(type, name);
    json.droneMotionLimits = dlSpeedLimits(speed);
    json.droneMotionErrorModelDelayAllowed = false;
    json.restrictionZonesEnabled = true;
    const approach = base("DestinationComponent", null);
    approach.droneMotionLimits = dlSpeedLimits(null);
    approach.droneMotionErrorModelDelayAllowed = false;
    approach.restrictionZonesEnabled = true;
    approach.destinationOffset = offset(start);
    approach.destinationTakeoffCoordinate = false;
    approach.altitudeRange = dlTyped("AltitudeRange", { altitude: dlAltitude(height, aboveGround), range: dlLimits(4.572, -4.572) });
    approach.achievementTime = 4;
    approach.achievementDistance = dlTyped("DistanceTolerance", { horizontal: 4.572, vertical: 3.048 });
    json.approachComponent = approach;
    return json;
  };
  /**
   * La cámara como la guarda Dronelink ("mavicMini4Pro48MP" en un plan suyo). De los otros drones no
   * se sabe su id en Dronelink: va uno propio ("m3e20MP") con los datos de la cámara.
   */
  const camera = (c) => {
    const spec = cameraFor(c);
    const drone = droneOf(c.drone);
    return dlTyped("CameraSpecification", {
      id: drone.key !== DEFAULT_DRONE ? `${drone.key}${megapixels(spec)}MP` : c.photoSize === "12mp" ? "mavicMini4Pro12MP" : "mavicMini4Pro48MP",
      descriptors: dlTyped("Descriptors", { name: spec.name }),
      lens: dlTyped("CameraLensSpecification", { features: { focusMode: false }, focalLength: spec.focalLengthMm }),
      sensor: dlTyped("CameraSensorSpecification", { width: spec.sensorWidthMm, height: spec.sensorHeightMm }),
      image: dlTyped("CameraImageSpecification", { width: spec.imageWidthPx, height: spec.imageHeightPx }),
    });
  };
  const boundary = (points, type) => points.map((p) => dlTyped(type, { id: ids(), offset: offset(p) }));
  const mapFields = (json, c) => {
    // Como en los Map que guarda Dronelink.
    json.droneMotionErrorModelDelayAllowed = true;
    json.cameraSpecification = camera(c);
    json.frontOverlap = c.frontOverlap / 100;
    json.sideOverlap = c.sideOverlap / 100;
    json.cameraMode = c.captureMode === "photo" ? "photo" : c.captureMode === "video" ? "video" : "unknown";
    json.cameraPhotoMode = dlPhotoMode(c.photoType);
    json.cameraFocusMode = "auto";
    json.minCaptureInterval = c.minPhotoInterval;
    json.gimbalOrientations = dlGimbal(c.gimbalPitch);
    json.mapPatternLinearCornering = "rounded";
    json.mapPatternLinearCornerRadius = 6.096;
  };
  const label = (c) => componentName(c);

  function map(c) {
    if (c.boundary.length < 3) return null;
    if (c.pattern === "oblique") notes.push(`${label(c)}: Dronelink no tiene el patrón oblicuo, sale como normal.`);
    if (c.photoType === "aeb5") notes.push(`${label(c)}: ${DL_AEB_NOTE}`);
    if (Exclusions.own(c).length) notes.push(`${label(c)}: ${DL_EXCLUSIONS_NOTE}`);
    const start = c.start ?? c.boundary[0];
    const json = motionComponent("MapComponent", c.name, c.maxSpeed, start, c.altitude, c.terrainFollow);
    mapFields(json, c);
    json.spacing = c.spacing === "distance" ? "distance" : "cameraOverlaps";
    json.frontDistance = c.frontDistance;
    json.sideDistance = c.sideDistance;
    json.direction = dlRad(c.direction);
    json.captureVerifyFileCreated = c.verifyFileCreated;
    json.capturePriority = c.capturePriority === "time" ? "time" : "distance";
    json.captureDroneMotionLimits = dlSpeedLimits(c.captureSpeed);
    json.pattern = c.pattern === "grid" ? "grid" : "normal";
    json.mapPatternLinearStrategy = "passCount";
    json.mapPatternLinearPassCount = 2;
    json.mapPatternLinearCorridorWidth = 76.2;
    json.droneOrientationStrategy = c.heading;
    if (c.heading === "custom") {
      json.droneOrientation = dlTyped("Orientation3Optional", { z: dlRad(c.headingAngle), zReference: c.headingReference === "path" ? "path" : "north" });
    }
    json.boundaryPoints = boundary(c.boundary, "MapComponentBoundaryPoint");
    if (c.start) json.preferredStartOffset = offset(c.start);
    return json;
  }

  /** Un corredor es un Map de Dronelink con patrón Linear sobre la línea del centro. */
  function corridor(c) {
    if (c.path.length < 2) return null;
    if (c.photoType === "aeb5") notes.push(`${label(c)}: ${DL_AEB_NOTE}`);
    const json = motionComponent("MapComponent", c.name, c.maxSpeed, c.path[0], c.altitude, c.terrainFollow);
    mapFields(json, c);
    json.spacing = "cameraOverlaps";
    json.direction = 0;
    json.captureVerifyFileCreated = false;
    json.capturePriority = "distance";
    json.captureDroneMotionLimits = dlSpeedLimits(c.captureSpeed);
    json.pattern = "linear";
    // Ancho 0 = una sola pasada sobre la línea.
    json.mapPatternLinearStrategy = c.width > 0 ? "width" : "passCount";
    json.mapPatternLinearPassCount = c.width > 0 ? 2 : 1;
    json.mapPatternLinearCorridorWidth = c.width > 0 ? c.width : 76.2;
    json.droneOrientationStrategy = "forward";
    json.boundaryPoints = boundary(c.path, "MapComponentBoundaryPoint");
    return json;
  }

  function orbit(c) {
    const center = c.center;
    if (!center) return null;
    // Dronelink saca el radio y el inicio de su "Orbit Start", que va sobre el círculo.
    const bearing = c.startBearing ?? (dronelinkDistance(center, origin) < 0.5 ? 180 : dronelinkBearing(center, origin));
    const start = dronelinkDestination(center, dlRad(bearing), c.radius);
    if (c.poiAltitude !== null && c.poiAltitude !== undefined && c.poiAltitude !== 0) notes.push(`${label(c)}: Dronelink apunta la cámara al centro en el suelo.`);
    if (Hyperlapse.secondsOf(c) !== null) notes.push(`${label(c)}: ${Hyperlapse.dronelinkNote(c)}`);
    const json = motionComponent("OrbitComponent", c.name, c.speed, start, c.altitude, false);
    const capture = dlCapture(c.captureMode);
    if (capture) json.cameraCaptureConfigurations = capture;
    json.centerOffset = offset(center);
    json.direction = c.clockwise ? "clockwise" : "counterclockwise";
    json.circumference = c.rotations * 2 * Math.PI;
    if (c.finalAltitude !== null && c.finalAltitude !== undefined) json.finalAltitude = dlAltitude(c.finalAltitude, false);
    if (c.finalRadius !== null && c.finalRadius !== undefined) json.finalRadius = c.finalRadius;
    // Respecto a la ruta: 0 adelante, π atrás; hacia afuera es a la izquierda en sentido horario.
    const orientation = {
      forward: () => dlTyped("Orientation3Optional", { z: 0, zReference: "path" }),
      backward: () => dlTyped("Orientation3Optional", { z: Math.PI, zReference: "path" }),
      outward: () => dlTyped("Orientation3Optional", { z: c.clockwise ? -Math.PI / 2 : Math.PI / 2, zReference: "path" }),
      custom: () => dlTyped("Orientation3Optional", { z: dlRad(c.headingAngle), zReference: "north" }),
    }[c.heading];
    if (orientation) json.droneOrientation = orientation();
    // Sin ángulo propio del gimbal, Dronelink apunta la cámara al centro.
    if (c.poiAltitude === null || c.poiAltitude === undefined) json.gimbalOrientations = dlGimbal(c.gimbalPitch);
    return json;
  }

  function waypoints(c) {
    const first = c.points[0];
    if (!first) return null;
    if (c.points.some((p) => p.action === "photo" || p.action === "hover")) notes.push(`${label(c)}: las fotos y esperas de los puntos no pasan a Dronelink.`);
    if (Hyperlapse.secondsOf(c) !== null) notes.push(`${label(c)}: ${Hyperlapse.dronelinkNote(c)}`);
    const missing = WaypointImport.missingInDronelink(c);
    if (missing.length) notes.push(`${label(c)}: no pasa a Dronelink: ${missing.join(", ")}.`);
    const target = targetOf(c);
    if (target) notes.push(`${label(c)}: Dronelink mira al punto en cada waypoint y, entre uno y otro, va girando poco a poco.`);
    const system = c.terrainFollow ? "agl" : "atl";
    // Dronelink mira hacia donde vuela y, entre puntos con rumbo, gira poco a poco de uno al otro.
    // Si algún punto tiene rumbo (o vuela de lado), los que no tienen van respecto a la ruta para que no giren de más.
    const side = travelOffset(c.heading);
    const headings = side !== 0 || c.points.some((p) => p.heading !== null && p.heading !== undefined);
    const json = motionComponent("PathComponent", c.name, c.speed, first.position, first.altitude, c.terrainFollow);
    const capture = dlCapture(c.captureMode);
    if (capture) json.cameraCaptureConfigurations = capture;
    json.cornering = "intersect";
    json.waypoints = c.points.map((p, i) => {
      // Mirando a un punto, cada waypoint lleva el rumbo y la cámara con los que lo apunta.
      const heading = target ? waypointHeading(c, i) : (p.heading ?? null);
      const marker = dlTyped("PathComponentMarker", {
        id: ids(),
        distance: 0,
        positioning: "coordinate",
        interpolation: dlTyped("Interpolation", { f: "linear" }),
        componentStartExecutionAfterMotionFinishedEnabled: true,
        altitude: dlTyped("Altitude", { system, value: p.altitude }),
        droneOrientation:
          heading !== null
            ? dlTyped("Orientation3Optional", { z: dlRad(heading), zReference: "north" })
            : headings
              ? dlTyped("Orientation3Optional", { z: dlRad(side), zReference: "path" })
              : null,
        gimbalOrientations: dlGimbal(target ? WaypointRuns.pitchAt(c, i) : (p.gimbalPitch ?? c.gimbalPitch)),
      });
      return dlTyped("PathComponentWaypoint", { id: ids(), descriptors: dlTyped("Descriptors"), offset: offset(p.position), marker });
    });
    return json;
  }

  function photo(c) {
    if (!c.position) return null;
    if (c.photoType === "aeb5") notes.push(`${label(c)}: ${DL_AEB_NOTE}`);
    const json = motionComponent("PhotoComponent", c.name, null, c.position, c.altitude, c.terrainFollow);
    json.cameraPhotoMode = dlPhotoMode(c.photoType);
    json.captureVerifyFileCreated = false;
    json.heading = dlRad(c.heading);
    json.gimbalOrientations = dlGimbal(c.gimbalPitch);
    return json;
  }

  function pano(c) {
    if (!c.position) return null;
    if (c.panoType !== "sphere") notes.push(`${label(c)}: Dronelink solo tiene panorámica esférica u horizontal (sale esférica).`);
    const json = motionComponent("PanoComponent", c.name, null, c.position, c.altitude, c.terrainFollow);
    json.pattern = "spherical";
    json.cameraPhotoMode = "single";
    json.captureVerifyFileCreated = false;
    json.heading = dlRad(c.heading);
    return json;
  }

  function zone(c) {
    const circle = c.shape === "circle";
    if ((circle && c.boundary.length < 2) || (!circle && c.boundary.length < 3)) return null;
    return dlTyped("PlanRestrictionZone", {
      id: ids(),
      descriptors: dlTyped("Descriptors", { name: c.name }),
      zone: dlTyped("Zone", {
        id: ids(),
        reference: reference(),
        shape: circle ? "circle" : "polygon",
        minAltitude: dlAltitude(c.minAltitude ?? 0, false),
        maxAltitude: dlAltitude(c.maxAltitude ?? DRONELINK_NO_LIMIT, false),
        boundaryPoints: boundary(circle ? c.boundary.slice(0, 2) : c.boundary, "ZoneBoundaryPoint"),
      }),
      minApplicableProximity: dlTyped("DistanceTolerance", { horizontal: 1.524, vertical: 1.524 }),
      droneMotionLimits: dlTyped("MotionLimits6Optional"),
    });
  }

  const children = [];
  const zones = [];
  let off = 0;
  for (const c of plan.components) {
    if (!c.enabled) {
      off++;
      continue;
    }
    const writer = { map, corridor, orbit, waypoints, photo, pano }[c.type];
    if (writer) {
      const json = writer(c);
      if (json) children.push(json);
    } else if (c.type === "zone") {
      const json = zone(c);
      if (json) zones.push(json);
    } else {
      skipped.push(componentName(c));
    }
  }
  if (skipped.length) notes.push(`No pasan a Dronelink: ${skipped.join(", ")}.`);
  if (off > 0) notes.push(off === 1 ? "Un componente apagado no se exportó." : `${off} componentes apagados no se exportaron.`);
  if (TerrainFollow.needed(plan)) notes.push("Lo que sigue el terreno va sobre el suelo (AGL): Dronelink baja sus propios datos del terreno.");
  const root = base("ListComponent", null);
  root.childComponents = children;
  const json = dlTyped("PlanComponent", {
    id: ids(),
    coordinate: dlTyped("GeoCoordinate", { latitude: origin[0], longitude: origin[1] }),
    descriptors: dlTyped("Descriptors", { name: plan.name }),
    resetReengagementCommands: false,
    dynamicHomeLocation: false,
    takeoffDistance: dlTyped("DistanceTolerance", { horizontal: 9.144, vertical: 0 }),
    droneMotionLimits: dlTyped("MotionLimits6", {
      position: dlTyped("MotionLimits3", {
        x: dlMotion([plan.transitSpeed, 0], [1.8288, -0.6096]),
        y: dlMotion([0, 0], [0, 0]),
        z: dlMotion([3.048, -3.048], [1.8288, -0.9144]),
      }),
      orientation: dlTyped("MotionLimits3", {
        x: dlMotion([0, 0], [0, 0]),
        y: dlMotion([0, 0], [0, 0]),
        z: dlMotion([0.349066, -0.349066], [0.174533, -0.174533]),
      }),
    }),
    droneMotionErrorTolerance: dlTyped("DistanceTolerance", { horizontal: 22.86, vertical: 7.62 }),
    rootComponent: root,
    restrictionZones: zones.length ? zones : null,
    altitudeContinuity: false,
    executingMetadataUpdatesEnabled: true,
    reengagementRules: dlTyped("PlanReengagementRules"),
    completeAction: plan.finishAction === "LAND" ? "autoLand" : plan.finishAction === "HOVER" ? "none" : "returnHome",
  });
  return { json, notes, text: packDronelink(JSON.stringify(json)) };
}

const xmlEscape = (text) => String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
/** CDATA que aguanta cualquier texto (un "]]>" adentro se parte en dos). */
const cdata = (text) => `<![CDATA[${String(text).replaceAll("]]>", "]]]]><![CDATA[>")}]]>`;
const kmlCoords = (points) => points.map(({ position: [lat, lon], altitude }) => `${round7(lon)},${round7(lat)},${Math.round(altitude * 10) / 10}`).join(" ");

/**
 * Los puntos de la ruta de un componente con su altura sobre el despegue (sin seguir el terreno).
 * La fachada sube y baja en cada columna: van todas sus paradas.
 */
function routePoints(component, route) {
  if (component.type === "facade") {
    const stops = route.stations.map((s) => ({ position: s.position, altitude: s.altitude }));
    return route.entry ? [{ position: route.entry, altitude: stops[0].altitude }, ...stops] : stops;
  }
  const altitudes = routeAltitudes(component, route);
  return route.path.map((position, i) => ({ position, altitude: altitudes[i] }));
}

/** La altura sobre el despegue de cada punto de la ruta de un componente (sin seguir el terreno). */
function routeAltitudes(component, { path, moves, altitudes }) {
  if (moves) return altitudes;
  if (component.type === "waypoints" && component.points.length === path.length) return component.points.map((p) => p.altitude);
  if (component.type === "orbit") {
    const to = component.finalAltitude ?? component.altitude;
    return path.map((_, i) => component.altitude + ((to - component.altitude) * i) / Math.max(1, path.length - 1));
  }
  return path.map(() => component.altitude);
}

/**
 * La misión como KML para Google Earth: la ruta en 3D (tránsitos aparte), las áreas, los puntos y
 * el despegue, y la misión entera adentro para volver a importarla tal cual.
 *
 * `ground`: el suelo (TerrainFollow.reference) para poner las alturas sobre el nivel del mar; sin
 * él van sobre el suelo, que es exacto para lo que sigue el terreno y aproximado para lo demás.
 */
export function exportKml(plan, ground = null) {
  const result = PlanPlanner.plan(plan);
  const base = ground ? ground.takeoffGround : 0;
  const mode = ground ? "absolute" : "relativeToGround";
  const needed = TerrainFollow.needed(plan);
  const placemarks = { route: [], areas: [], points: [] };
  const placemark = (folder, name, style, geometry) =>
    placemarks[folder].push(`<Placemark><name>${xmlEscape(name)}</name><styleUrl>#${style}</styleUrl>${geometry}</Placemark>`);
  const line = (points, extrude = true) =>
    `<LineString><extrude>${extrude ? 1 : 0}</extrude><tessellate>0</tessellate><altitudeMode>${mode}</altitudeMode><coordinates>${kmlCoords(points)}</coordinates></LineString>`;

  // La ruta de cada componente, con la altura de cada punto.
  let previous = null;
  for (const item of result.items) {
    const { component, result: route } = item;
    if (!component.enabled || !route) continue;
    let points;
    if (ground && TerrainFollow.follows(component)) {
      points = TerrainFollow.alongRoute(ground, route.path, TerrainFollow.aglAlong(component, route.path, route)).map((s) => ({ position: s.position, altitude: base + s.altitude }));
    } else {
      points = routePoints(component, route).map((p) => ({ ...p, altitude: base + p.altitude }));
    }
    const start = points[0];
    const from = previous ?? { position: result.takeoff ?? start.position, altitude: base };
    let cruise = Math.max(from.altitude, start.altitude);
    if (ground && needed) cruise = Math.max(cruise, base + TerrainFollow.highestGround(ground, from.position, start.position) + TerrainFollow.TRANSIT_CLEARANCE);
    const name = `${componentName(component)} ${item.number}`;
    const around = (item.approach?.via ?? []).map((position) => ({ position, altitude: cruise }));
    placemark("route", `Hacia ${name}`, "transit", line([from, { ...from, altitude: cruise }, ...around, { ...start, altitude: cruise }, start], false));
    placemark("route", name, "route", line(points));
    previous = points.at(-1);

    // Lo que se dibujó en el mapa.
    if (component.type === "map") {
      // Las zonas excluidas de adentro son huecos del área; las que se salen, polígonos aparte.
      const ring = (points) => `<LinearRing><coordinates>${kmlCoords([...points, points[0]].map((position) => ({ position, altitude: 0 })))}</coordinates></LinearRing>`;
      const { holes, apart } = Exclusions.rings(component);
      const inner = holes.map((hole) => `<innerBoundaryIs>${ring(hole)}</innerBoundaryIs>`).join("");
      placemark("areas", `${name} · área`, "area", `<Polygon><outerBoundaryIs>${ring(component.boundary)}</outerBoundaryIs>${inner}</Polygon>`);
      for (const polygon of apart) placemark("areas", `${name} · zona excluida`, "zone", `<Polygon><outerBoundaryIs>${ring(polygon)}</outerBoundaryIs></Polygon>`);
    } else if (component.type === "corridor") {
      const outline = CorridorPlanner.outline(component);
      const shape = outline.length ? [...outline, outline[0]] : component.path;
      placemark("areas", `${name} · franja`, "area", outline.length ? `<Polygon><outerBoundaryIs><LinearRing><coordinates>${kmlCoords(shape.map((position) => ({ position, altitude: 0 })))}</coordinates></LinearRing></outerBoundaryIs></Polygon>` : `<LineString><tessellate>1</tessellate><coordinates>${kmlCoords(shape.map((position) => ({ position, altitude: 0 })))}</coordinates></LineString>`);
    } else if (component.type === "facade") {
      const shape = FacadePlanner.points(component).map((position) => ({ position, altitude: 0 }));
      placemark("areas", `${name} · ${component.face === "line" ? "pared" : "estructura"}`, "area", component.face === "line" ? `<LineString><tessellate>1</tessellate><coordinates>${kmlCoords(shape)}</coordinates></LineString>` : `<Polygon><outerBoundaryIs><LinearRing><coordinates>${kmlCoords([...shape, shape[0]])}</coordinates></LinearRing></outerBoundaryIs></Polygon>`);
    } else if (component.type === "orbit") {
      placemark("points", `${name} · centro`, "point", `<Point><coordinates>${kmlCoords([{ position: component.center, altitude: 0 }])}</coordinates></Point>`);
    } else if (component.type === "waypoints") {
      component.points.forEach((p, i) =>
        placemark("points", `Punto ${i + 1} · ${num(p.altitude)} m`, "point", `<Point><coordinates>${kmlCoords([{ position: p.position, altitude: 0 }])}</coordinates></Point>`),
      );
      if (targetOf(component)) placemark("points", `${name} · punto al que mira`, "point", `<Point><coordinates>${kmlCoords([{ position: targetOf(component), altitude: 0 }])}</coordinates></Point>`);
    } else if (component.position) {
      placemark("points", name, "point", `<Point><coordinates>${kmlCoords([{ position: component.position, altitude: 0 }])}</coordinates></Point>`);
    }
  }
  if (result.home && previous && result.takeoff) {
    const home = { position: result.takeoff, altitude: base };
    const around = result.home.via.map((position) => ({ position, altitude: previous.altitude }));
    placemark("route", "Regreso al despegue", "transit", line([previous, ...around, { ...home, altitude: previous.altitude }, home], false));
  }
  // Las zonas restringidas, en rojo (no se vuelan).
  plan.components.forEach((component, i) => {
    if (component.type !== "zone" || !ZonePlanner.hasShape(component)) return;
    const shape = ZonePlanner.outline(component).map((position) => ({ position, altitude: 0 }));
    const name = `${componentName(component)} ${i + 1} · ${zoneHeights(component)}${component.enabled ? "" : " (no cuenta)"}`;
    placemark("areas", name, "zone", `<Polygon><outerBoundaryIs><LinearRing><coordinates>${kmlCoords([...shape, shape[0]])}</coordinates></LinearRing></outerBoundaryIs></Polygon>`);
  });
  // Los puntos de control, cada uno con su nombre.
  for (const component of plan.components) {
    if (component.type !== "gcp" || !component.enabled) continue;
    for (const p of component.points) {
      placemark("points", `${p.name}${p.check ? " · comprobación" : ""}`, "gcp", `<Point><coordinates>${p.position[1].toFixed(9)},${p.position[0].toFixed(9)},0</coordinates></Point>`);
    }
  }
  if (result.takeoff) placemark("points", "Despegue", "takeoff", `<Point><coordinates>${kmlCoords([{ position: result.takeoff, altitude: 0 }])}</coordinates></Point>`);

  const folder = (title, items) => (items.length ? `<Folder><name>${title}</name>${items.join("")}</Folder>` : "");
  const style = (id, body) => `<Style id="${id}">${body}</Style>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
<Document>
<name>${xmlEscape(plan.name)}</name>
<description>${xmlEscape(`Misión del Mini 4 Pro · ${summary(plan)}`)}</description>
<ExtendedData><Data name="mini4pro"><value>${cdata(serializePlan(plan))}</value></Data></ExtendedData>
${style("route", "<LineStyle><color>fff28f2b</color><width>3</width></LineStyle><PolyStyle><color>33f28f2b</color></PolyStyle>")}
${style("transit", "<LineStyle><color>ccffffff</color><width>2</width></LineStyle>")}
${style("area", "<LineStyle><color>ffffffff</color><width>2</width></LineStyle><PolyStyle><color>40f28f2b</color></PolyStyle>")}
${style("zone", "<LineStyle><color>ff3a45ff</color><width>2</width></LineStyle><PolyStyle><color>553a45ff</color></PolyStyle>")}
${style("point", "<IconStyle><scale>0.8</scale><Icon><href>http://maps.google.com/mapfiles/kml/shapes/placemark_circle.png</href></Icon></IconStyle>")}
${style("gcp", "<IconStyle><scale>0.8</scale><Icon><href>http://maps.google.com/mapfiles/kml/shapes/target.png</href></Icon></IconStyle>")}
${style("takeoff", "<IconStyle><Icon><href>http://maps.google.com/mapfiles/kml/shapes/heliport.png</href></Icon></IconStyle>")}
${folder("Ruta", placemarks.route)}
${folder("Áreas", placemarks.areas)}
${folder("Puntos", placemarks.points)}
</Document>
</kml>
`;
}

/**
 * Dividir y unir misiones, como "Split" y "Join" de Dronelink (noviembre de 2026): un mapa en
 * partes que conservan sus líneas de vuelo, una misión en varias que caben en un tiempo de vuelo
 * (una batería) y varias misiones en una. Las misiones nuevas despegan donde la original (la H,
 * aunque fuera automática). Igual que MissionSplit en Kotlin.
 */
export const MissionSplit = {
  /** Lo que Dronelink propone de tiempo máximo de vuelo: 20 min (la batería normal da unos 28). */
  DEFAULT_MINUTES: 20,
  /** Un corte queda a la mitad entre dos líneas, un poco hacia dentro de cada parte, para que cada una vuelva a poner sus líneas donde estaban. */
  MARGIN: 0.05,

  /** Las líneas de la primera pasada de un mapa: dónde cae cada una de través (m sobre `pr`). */
  lines(map) {
    if (!map.boundary || map.boundary.length < 3) return null;
    const pr = projection(Geo.centroid(map.boundary));
    const polygon = map.boundary.map(pr.toLocal);
    const t = rad(map.direction);
    const across = { x: Math.cos(t), y: -Math.sin(t) };
    const spacing = MapPlanner.spacing(map, map.direction).line;
    const [first, count] = lineLayout(polygon, across, spacing);
    return { pr, across, offsets: Array.from({ length: count }, (_, i) => first + i * spacing), spacing, count };
  },

  /** La parte de `map` con sus líneas `from`..`to` (desde 0, ambas incluidas); null si no queda área. */
  part(map, lines, from, to) {
    const low = from <= 0 ? null : lines.offsets[from] - lines.spacing / 2 + MissionSplit.MARGIN;
    const high = to >= lines.count - 1 ? null : lines.offsets[to] + lines.spacing / 2 - MissionSplit.MARGIN;
    if (low === null && high === null) return map;
    const polygon = MissionSplit.clip(map.boundary.map(lines.pr.toLocal), lines.across, low, high);
    if (polygon.length < 3) return null;
    return { ...structuredClone(map), id: componentId(), boundary: polygon.map(lines.pr.toGeo), start: null };
  },

  /** `polygon` recortado entre `low` y `high` de través (null = sin ese límite), con Sutherland–Hodgman. */
  clip(polygon, across, low, high) {
    const dot = (p) => p.x * across.x + p.y * across.y;
    const half = (points, side) => {
      const out = [];
      points.forEach((a, i) => {
        const b = points[(i + 1) % points.length];
        const sa = side(a);
        const sb = side(b);
        if (sa >= 0) out.push(a);
        if (sa >= 0 !== sb >= 0) {
          const k = sa / (sa - sb);
          out.push({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k });
        }
      });
      return out;
    };
    let out = polygon;
    if (low !== null) out = half(out, (p) => dot(p) - low);
    if (high !== null) out = half(out, (p) => high - dot(p));
    // Sin puntos repetidos (un vértice justo en el corte sale dos veces).
    const far = (p, q) => Math.hypot(p.x - q.x, p.y - q.y) > 1e-3;
    const clean = [];
    for (const p of out) if (clean.length === 0 || far(p, clean.at(-1))) clean.push(p);
    while (clean.length > 1 && !far(clean[0], clean.at(-1))) clean.pop();
    return clean;
  },

  /** "Mapa · 2 de 3". */
  partName: (component, index, count) => `${componentName(component)} · ${index + 1} de ${count}`,

  /**
   * Si la parte tiene algo que volar: una que queda entera dentro de una zona excluida no va. Cada
   * parte lleva todas las zonas del mapa, aunque no la toquen: son por donde no pasar.
   */
  flies: (map) => Exclusions.of(map).length === 0 || MapPlanner.plan(map).legs.length > 0,

  /** Cuántas partes puede tener un mapa: una por línea de la primera pasada. */
  maxParts: (map) => MissionSplit.lines(map)?.count ?? 1,

  /** `map` en `parts` partes con casi las mismas líneas cada una. */
  splitMap(map, parts) {
    const lines = MissionSplit.lines(map);
    if (!lines) return [map];
    const n = Math.min(Math.max(1, parts), lines.count);
    if (n === 1) return [map];
    const pieces = [];
    for (let i = 0; i < n; i++) {
      const piece = MissionSplit.part(map, lines, Math.floor((i * lines.count) / n), Math.floor(((i + 1) * lines.count) / n) - 1);
      if (piece && MissionSplit.flies(piece)) pieces.push(piece);
    }
    if (!pieces.length) return [map];
    return pieces.map((piece, i) => ({ ...piece, name: MissionSplit.partName(map, i, pieces.length) }));
  },

  /** La misión con el mapa `mapId` cambiado por sus partes, una detrás de otra (una copia; `plan` no cambia). */
  splitMapInPlan(plan, mapId, parts, at = Date.now()) {
    const map = plan.components.find((c) => c.id === mapId && c.type === "map");
    if (!map) return plan;
    const pieces = MissionSplit.splitMap(map, parts);
    return {
      ...structuredClone(plan),
      takeoff: takeoffOf(plan),
      components: plan.components.flatMap((c) => (c.id === mapId ? pieces : [structuredClone(c)])),
      updatedAt: at,
    };
  },

  /** Una misión nueva por cada parte del mapa `mapId`, con los demás componentes iguales (como Dronelink). */
  splitMapIntoPlans(plan, mapId, parts, at = Date.now()) {
    const map = plan.components.find((c) => c.id === mapId && c.type === "map");
    if (!map) return [plan];
    const pieces = MissionSplit.splitMap(map, parts);
    const takeoff = takeoffOf(plan);
    return pieces.map((piece, i) => ({
      ...structuredClone(plan),
      id: uuid(),
      name: `${plan.name} · ${i + 1} de ${pieces.length}`,
      takeoff,
      components: plan.components.map((c) => (c.id === mapId ? piece : structuredClone(c))),
      updatedAt: at,
    }));
  },

  /**
   * La misión dividida en varias de `maxSeconds` o menos cada una (con despegue, regreso y
   * aterrizaje): los componentes en orden y el mapa que no cabe, cortado entre dos líneas. Devuelve
   * { plans, seconds, over, longest }; `over`: cuántas pasan del tiempo porque no se pueden cortar
   * más (una línea sola muy larga o muy lejos, o un componente que no es un mapa).
   */
  splitPlan(plan, maxSeconds, at = Date.now()) {
    bindDrone(plan);
    const takeoff = takeoffOf(plan);
    // Las zonas restringidas van en todas (son por donde no pasar) y los puntos de control también.
    const zones = plan.components.filter(neverFlies);
    const base = { ...plan, takeoff };
    const seconds = (components) => PlanPlanner.plan({ ...base, components: [...zones, ...components] }).durationSeconds;
    const fits = (components) => seconds(components) <= maxSeconds + 1e-6;

    // Lo que se vuela: un componente o un trozo de un mapa (que recuerda el mapa y desde qué línea va).
    const queue = plan.components
      .filter((c) => c.enabled && !neverFlies(c) && componentPlan(c)?.path?.length > 0)
      .map((c) => (c.type === "map" ? { component: c, map: c, lines: MissionSplit.lines(c), from: 0 } : { component: c, map: null, lines: null, from: 0 }));
    const groups = [];
    let current = [];
    // De qué mapa es cada trozo, para nombrarlos "Mapa · 1 de 3" al final.
    const partsOf = new Map();
    const take = (piece, map) => {
      current.push(piece);
      if (map && piece.id !== map.id) {
        if (!partsOf.has(map.id)) partsOf.set(map.id, []);
        partsOf.get(map.id).push(piece.id);
      }
    };
    const close = () => {
      if (current.length) groups.push(current);
      current = [];
    };

    while (queue.length) {
      const piece = queue.shift();
      if (fits([...current, piece.component])) {
        take(piece.component, piece.map);
        continue;
      }
      const { map, lines } = piece;
      const left = lines ? lines.count - piece.from : 0;
      if (map && lines && left > 1) {
        const head = (k) => MissionSplit.part(map, lines, piece.from, piece.from + k - 1);
        const rest = (k) => MissionSplit.part(map, lines, piece.from + k, lines.count - 1);
        const fitsHead = (k) => {
          const h = head(k);
          return h ? fits([...current, h]) : false;
        };
        // Cuántas líneas caben: búsqueda binaria (el tiempo crece con las líneas).
        let lo = 0;
        let hi = left - 1;
        while (lo < hi) {
          const mid = Math.floor((lo + hi + 1) / 2);
          if (fitsHead(mid)) lo = mid;
          else hi = mid - 1;
        }
        // Si ni una línea cabe y no hay nada antes, va sola (pasa del tiempo) y se sigue con las demás.
        const k = lo >= 1 ? lo : current.length === 0 ? 1 : 0;
        if (k >= 1) {
          const h = head(k);
          if (h && MissionSplit.flies(h)) take(h, map);
          close();
          const r = rest(k);
          if (r && MissionSplit.flies(r)) queue.unshift({ component: r, map, lines, from: piece.from + k });
          continue;
        }
      }
      if (current.length === 0) {
        // No cabe ni solo y no se puede cortar: va solo.
        take(piece.component, map);
        close();
        continue;
      }
      close();
      queue.unshift(piece);
    }
    close();

    const names = new Map();
    for (const [mapId, ids] of partsOf) {
      const map = plan.components.find((c) => c.id === mapId);
      if (!map || ids.length === 1) continue;
      ids.forEach((id, i) => names.set(id, MissionSplit.partName(map, i, ids.length)));
    }
    const plans = groups.map((group, i) => ({
      ...structuredClone(plan),
      id: uuid(),
      name: groups.length === 1 ? plan.name : `${plan.name} · ${i + 1} de ${groups.length}`,
      takeoff,
      components: [...zones, ...group].map((c) => ({ ...structuredClone(c), ...(names.has(c.id) ? { name: names.get(c.id) } : {}) })),
      updatedAt: at,
    }));
    const times = plans.map((p) => PlanPlanner.plan(p).durationSeconds);
    return { plans, seconds: times, over: times.filter((t) => t > maxSeconds + 1e-6).length, longest: times.length ? Math.max(...times) : 0 };
  },

  /** `others` en el orden en que se vuelan al unirlas a `first`: la de despegue más cerca primero. */
  joinOrder(first, others) {
    const home = takeoffOf(first);
    if (!home) return [...others];
    const distance = (p) => {
      const t = takeoffOf(p);
      return t ? Geo.distance(home, t) : Number.MAX_VALUE;
    };
    return [...others].sort((a, b) => distance(a) - distance(b));
  },

  /** "Finca + Casa" o "Finca + 2 más". */
  joinName: (first, others) => (others.length === 1 ? `${first.name} + ${others[0].name}` : `${first.name} + ${others.length} más`),

  /**
   * Una misión nueva con los componentes de `first` y luego los de `others` (en `joinOrder`).
   * Despega donde `first`, con sus ajustes; las alturas sobre el despegue no cambian. Las que se
   * cuentan desde un techo quedan apuntadas para medirlas desde el despegue nuevo (ver RoofAltitude.moved).
   */
  join(first, others, at = Date.now()) {
    const ordered = MissionSplit.joinOrder(first, others);
    const used = new Set();
    const components = [first, ...ordered]
      .flatMap((p) => {
        const plan = { ...p, takeoff: takeoffOf(first), components: structuredClone(p.components) };
        RoofAltitude.moved(plan, takeoffOf(p));
        return plan.components;
      })
      .map((copy) => {
        if (used.has(copy.id)) copy.id = componentId();
        used.add(copy.id);
        return copy;
      });
    return { ...structuredClone(first), id: uuid(), name: MissionSplit.joinName(first, ordered), takeoff: takeoffOf(first), components, updatedAt: at };
  },
};
