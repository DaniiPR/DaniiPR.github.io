// Lo que un asistente de IA (Claude, ChatGPT, Copilot…) puede hacer con las misiones del planificador
// por MCP: verlas, crearlas, cambiarlas y estimarlas, con los mismos cálculos de la web y del teléfono
// (planner.js). Como el conector de Dronelink, no puede borrar misiones ni volar.
import {
  CAPTURE_MODES,
  CAPTURE_PRIORITIES,
  COLOR_PROFILES,
  COMMAND_TYPES,
  EV_VALUES,
  EXPOSURE_MODES,
  Exclusions,
  FACADE_FACES,
  FACADE_PATTERNS,
  FACADE_SIDES,
  FINISH_ACTIONS,
  FOCUS_MODES,
  FRAME_RATES,
  Geo,
  HEADING_REFERENCES,
  Hyperlapse,
  ISO_VALUES,
  MAP_HEADINGS,
  MAP_PATTERNS,
  MapPlanner,
  ORBIT_HEADINGS,
  PANO_DESCRIPTIONS,
  PANO_TYPES,
  PHOTO_FORMATS,
  PHOTO_RATIOS,
  PHOTO_SIZES,
  PHOTO_TYPES,
  PlanPlanner,
  RoofAltitude,
  SHUTTER_VALUES,
  SPACING_MODES,
  TRAVEL_HEADINGS,
  VIDEO_RESOLUTIONS,
  WAYPOINT_ACTIONS,
  WaypointRuns,
  WHITE_BALANCES,
  ZONE_SHAPES,
  ZonePlanner,
  anchorOf,
  componentName,
  componentPoints,
  componentSummary,
  droneName,
  duplicatePlan,
  formatDuration,
  highestAltitude,
  importDronelink,
  importKml,
  isKnown,
  minPhotoInterval,
  neverFlies,
  newCommand,
  newCommandsComponent,
  newControlPoint,
  newCorridorComponent,
  newFacadeComponent,
  newGcpComponent,
  newMapComponent,
  newOrbitComponent,
  newPanoComponent,
  newPhotoComponent,
  newPlan,
  newWaypoint,
  newWaypointsComponent,
  newZoneComponent,
  normalizeComponent,
  normalizePlan,
  photoSizeLabel,
  projection,
  serializePlan,
  takeoffOf,
  typeName,
} from "../planner.js";
import { editedAt, folderNamed, foldersOf, moveToFolder, plain, stampAfter } from "../folders.js";
import { GroundControl } from "../ground-control.js";
import { ToolError } from "./rpc.mjs";
import { isMissionId } from "./store.mjs";

/** Dónde se abre el planificador web. */
export const SITE = "https://daniipr.github.io/mini4pro/";

/** Versión del conector: súbela al cambiar algo y vuelve a empaquetar (node mini4pro/mcp/pack.mjs). */
export const VERSION = "1.0.19";

/** Lo que dura una batería normal del Mini 4 Pro y cuánto se usa de ella (como MissionRunner en la app). */
const BATTERY_MINUTES = 28;
const BATTERY_USABLE = 0.75;
/** El límite de altura de la FAA (y el de fábrica del dron en EE. UU.). */
const FAA_LIMIT = 120;
/** Más lejos que esto del despegue, seguramente una coordenada está mal (y no se vería el dron). */
const FAR_METERS = 2000;
/** Una misión nueva a más de esto de todas las demás seguramente tiene las coordenadas al revés. */
const FAR_FROM_OTHERS = 500000;
const MAX_COMPONENTS = 50;
const MAX_POINTS = 1000;
const MAX_CONTROL_POINTS = 500;
const MAX_POLYGONS = 100;

const NEW = {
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
const TYPES = Object.keys(NEW);

const TYPE_HELP = {
  map: "Mapa (fotogrametría): líneas en zigzag sobre un área, con fotos que se traslapan. Como «Map» en Dronelink.",
  corridor: "Corredor: pasadas a lo largo de una línea (camino, río, cerca, costa). Con ancho 0 vuela solo la línea (video).",
  orbit: "Órbita: vueltas alrededor de un centro, o espiral si cambian la altura o el radio. Como «Orbit» en Dronelink.",
  waypoints: "Waypoints: recorrido por puntos, cada uno con su altura y acción (foto o esperar).",
  photo: "Foto: va a un punto, mira hacia un rumbo con la cámara inclinada y toma una foto (o AEB).",
  pano: "Panorama: fotos desde un punto para unirlas después (esfera, 180°, angular o vertical).",
  facade: "Fachada: fotos frente a una pared (face line) o alrededor de una estructura (circle o polygon), en columnas o filas.",
  commands: "Comandos: va a un punto (o se queda donde terminó lo anterior) y hace una lista: esperar, foto, grabar, gimbal, girar, altura.",
  zone: "Zona restringida: un área donde el dron no entra. No se vuela; los tránsitos y los mapas la rodean y la misión no se deja volar si otra ruta entra.",
  gcp: "Puntos de control (GCP): los blancos en el suelo con coordenadas medidas, para fotogrametría precisa. No se vuelan. Uno por misión, con todos los puntos. No inventes coordenadas ni elevaciones: son de un agrimensor o de un GPS de precisión.",
};

// ---------- Los campos de cada componente: tipo, rango y para qué sirven ----------

const num = (min, max, unit, desc, extra = {}) => ({ kind: "number", min, max, unit, desc, ...extra });
const choice = (options, desc, extra = {}) => ({ kind: "enum", options: options.map(([value]) => value), labels: options, desc, ...extra });
const bool = (desc) => ({ kind: "bool", desc });
const point = (desc, extra = {}) => ({ kind: "point", desc, ...extra });
const points = (min, desc) => ({ kind: "points", min, desc });
const polygons = (desc) => ({ kind: "polygons", min: 3, desc });

const COMMON = {
  name: { kind: "text", nullable: true, desc: "Nombre en la lista (null = el del tipo)" },
  enabled: bool("Si se vuela (false = se salta y no cuenta)"),
};
const altitude = (min = 5) => num(min, 120, "m", "Altura sobre el despegue (o sobre el suelo con terrainFollow)");
const roofAltitude = num(
  -RoofAltitude.REACH,
  RoofAltitude.REACH,
  "m",
  "Para volar a tantos metros sobre un techo: a qué altura está ese techo sobre el despegue (0 = se despega de él; null = no se usa). altitude sigue siendo sobre el despegue: a 15 m sobre un techo de 11 m, altitude 26 y roofAltitude 11. El editor muestra 15 m sobre el techo, y el GSD y la separación salen de esos 15 m",
  { nullable: true },
);
const terrainFollow = bool("La altura es sobre el suelo de cada punto (datos de terreno), no sobre el despegue");
const captureMode = choice(CAPTURE_MODES, "Qué graba: fotos, video o nada");
const photoSize = choice(PHOTO_SIZES, "48 MP (lo más seguido: una foto cada 5 s) o 12 MP (cada 2 s)");
const photoType = choice(PHOTO_TYPES, "Una foto o AEB de 3 o 5 exposiciones (HDR) en cada punto");
const interval = (desc) => num(2, 60, "s", `${desc}. Nunca menos de 5 s con 48 MP ni de 2 s con 12 MP`);
const hyperlapse = num(
  Hyperlapse.MIN_SECONDS,
  Hyperlapse.MAX_SECONDS,
  "s",
  `Hyperlapse: segundos que debe durar el video que se arma después con las fotos, a ${Hyperlapse.FPS} por segundo (null = no es un hyperlapse; lo normal son ${Hyperlapse.DEFAULT_SECONDS}). ` +
    "La velocidad y las fotos salen solas: no des speed, captureMode, photoInterval ni photoSize. Queda mejor con exposición manual y balance de blancos fijo, y mirando siempre a un punto",
  { nullable: true },
);
const targetDistance = num(1, 500, "m", "De la cámara a lo fotografiado (por ejemplo hasta un techo), para el GSD y la separación; null = la altura", {
  nullable: true,
});
const overlap = (desc) => num(10, 95, "%", desc);
const pitch = (max) => num(-90, max, "°", "Inclinación de la cámara: 0 = horizonte, -90 = hacia abajo");
const bearing = (desc, extra = {}) => num(0, 359, "°", `${desc} (0 = norte, 90 = este)`, extra);

const CAMERA = {
  photoFormat: choice(PHOTO_FORMATS, "Formato de foto", { nullable: true, camera: true }),
  photoRatio: choice(PHOTO_RATIOS, "Proporción de la foto", { nullable: true, camera: true }),
  exposureMode: choice(EXPOSURE_MODES, "Exposición automática o manual", { nullable: true, camera: true }),
  ev: choice(EV_VALUES, "Compensación de exposición (automática)", { nullable: true, camera: true }),
  iso: choice(ISO_VALUES, "ISO (manual)", { nullable: true, camera: true }),
  shutter: choice(SHUTTER_VALUES, "Obturador (manual), como \"1/1000\"", { nullable: true, camera: true }),
  whiteBalance: choice(WHITE_BALANCES, "Balance de blancos", { nullable: true, camera: true }),
  whiteBalanceKelvin: num(2000, 10000, "K", "Temperatura con whiteBalance custom", { nullable: true, camera: true }),
  focusMode: choice(FOCUS_MODES, "Enfoque", { nullable: true, camera: true }),
  videoResolution: choice(VIDEO_RESOLUTIONS, "Resolución de video", { nullable: true, camera: true }),
  frameRate: choice(FRAME_RATES, "Cuadros por segundo del video", { nullable: true, camera: true }),
  colorProfile: choice(COLOR_PROFILES, "Perfil de color del video", { nullable: true, camera: true }),
};

/** Ayudas de geometría: no se guardan, se convierten en boundary. */
const RECTANGLE = {
  kind: "rectangle",
  helper: true,
  desc: "Ayuda: {center: [lat, lon], width: m de este a oeste, length: m de norte a sur, rotation: ° en sentido horario} en vez de boundary",
};
const CIRCLE = { kind: "circle", helper: true, desc: "Ayuda: {center: [lat, lon], radius: m} en vez de boundary" };

export const SPEC = {
  map: {
    ...COMMON,
    boundary: points(3, "Esquinas del área, [[lat, lon], …], en orden alrededor"),
    rectangle: RECTANGLE,
    exclusions: polygons(
      "Zonas excluidas dentro del área (una laguna, una casa): el dron las rodea y no toma fotos ahí. Un polígono de al menos 3 esquinas por zona; [] = ninguna. Para un obstáculo que tampoco se debe cruzar al ir y volver, usa un componente zone",
    ),
    altitude: altitude(),
    terrainFollow,
    roofAltitude,
    targetDistance,
    frontOverlap: overlap("Traslape entre fotos seguidas"),
    sideOverlap: overlap("Traslape entre líneas"),
    spacing: choice(SPACING_MODES, "Separación por traslape (%) o por distancia (m)"),
    frontDistance: num(0.5, 200, "m", "Metros entre fotos con spacing distance"),
    sideDistance: num(1, 200, "m", "Metros entre líneas con spacing distance"),
    direction: bearing("Rumbo de las líneas"),
    pattern: choice(MAP_PATTERNS, "normal = una pasada; grid = cruzado (dos pasadas a 90°); oblique = una abajo y cuatro inclinadas (modelos 3D)"),
    obliquePitch: num(-80, -20, "°", "Inclinación de la cámara en las cuatro pasadas oblicuas"),
    gridPhotos: bool("En grid: fotos en los cruces de las líneas"),
    start: point("Cerca de dónde empieza la primera pasada (null = lo más cerca de donde viene el dron)", { nullable: true }),
    gimbalPitch: pitch(0),
    maxSpeed: num(0.8, 15, "m/s", "Velocidad máxima en las líneas (baja sola si la cámara no da abasto)"),
    minPhotoInterval: interval("Lo más seguido que toma fotos"),
    captureMode,
    photoSize,
    capturePriority: choice(CAPTURE_PRIORITIES, "distance = foto al llegar a cada punto; time = cada N s a velocidad fija (si el mapa rodea una zona excluida o restringida, las fotos van por distancia)"),
    photoType,
    captureSpeed: num(0, 15, "m/s", "Velocidad fija al fotografiar (0 = se detiene en cada foto; null = automática)", { nullable: true }),
    heading: choice(MAP_HEADINGS, "Hacia dónde mira el dron en las líneas"),
    headingAngle: bearing("Ángulo con heading custom"),
    headingReference: choice(HEADING_REFERENCES, "Con heading custom: el ángulo es respecto a la ruta o al norte"),
    headingSpacing: bool("Con el dron de lado: separar las líneas para la foto girada"),
    verifyFileCreated: bool("Comprobar que cada foto se guardó"),
    highWindTolerance: bool("Más tolerancia al viento (vuela más lento en las curvas)"),
    ...CAMERA,
  },
  corridor: {
    ...COMMON,
    path: points(2, "La línea del centro, [[lat, lon], …], en orden"),
    width: num(0, 500, "m", "Ancho que se cubre, la mitad a cada lado (0 = solo la línea)"),
    altitude: altitude(),
    terrainFollow,
    targetDistance,
    frontOverlap: overlap("Traslape entre fotos seguidas"),
    sideOverlap: overlap("Traslape entre pasadas"),
    gimbalPitch: pitch(0),
    maxSpeed: num(0.8, 15, "m/s", "Velocidad máxima"),
    minPhotoInterval: interval("Lo más seguido que toma fotos"),
    captureMode,
    photoSize,
    photoType,
    captureSpeed: num(0, 15, "m/s", "Velocidad fija al fotografiar (0 = se detiene; null = automática)", { nullable: true }),
    ...CAMERA,
  },
  orbit: {
    ...COMMON,
    center: point("Centro de la órbita"),
    radius: num(5, 500, "m", "Radio"),
    altitude: altitude(),
    roofAltitude,
    finalRadius: num(5, 500, "m", "Radio al terminar, para una espiral (null = igual)", { nullable: true }),
    finalAltitude: num(5, 120, "m", "Altura al terminar, para una espiral (null = igual)", { nullable: true }),
    clockwise: bool("Sentido horario"),
    rotations: num(0.05, 10, "vueltas", "Vueltas (0.5 = media vuelta)"),
    startBearing: bearing("Dónde empieza, visto desde el centro", { nullable: true, desc: "Dónde empieza, visto desde el centro (0 = norte; null = lo más cerca de donde viene el dron)" }),
    speed: num(0.8, 12, "m/s", "Velocidad"),
    heading: choice(ORBIT_HEADINGS, "Hacia dónde mira el dron"),
    headingAngle: bearing("Rumbo con heading custom"),
    poiAltitude: num(-50, 120, "m", "Altura del punto que mira la cámara en el centro (null = usa gimbalPitch)", { nullable: true }),
    gimbalPitch: pitch(30),
    captureMode,
    photoInterval: interval("Una foto cada tantos segundos"),
    photoSize,
    hyperlapse,
    ...CAMERA,
  },
  waypoints: {
    ...COMMON,
    points: {
      kind: "waypoints",
      min: 1,
      desc: "Los puntos en orden: [lat, lon] (a la altura del componente) o {position: [lat, lon], altitude, heading, gimbalPitch, action, hoverSeconds, speed, curve, zoom}. Cambiarla reemplaza la lista entera",
    },
    altitude: altitude(),
    terrainFollow,
    speed: num(0.8, 15, "m/s", "Velocidad entre puntos"),
    curve: num(0, WaypointRuns.MAX_CURVE, "m", "Curvas: a cuántos metros de cada punto empieza a doblar para pasarlo sin detenerse (0 = se detiene en cada punto). Donde hay acción o rumbo propio se detiene igual"),
    smooth: bool("Giro y cámara graduales: el rumbo y la inclinación van cambiando poco a poco de un punto al siguiente, en vez de cambiar al llegar"),
    heading: choice(TRAVEL_HEADINGS, "Hacia dónde mira entre puntos (left/right = de lado, toma travelling; poi = siempre al punto de poi)"),
    poi: point("Con heading poi: el punto al que mira el dron durante todo el recorrido (null = sin poner)", { nullable: true }),
    poiAltitude: num(-50, 200, "m", "Con heading poi: altura del punto sobre el despegue, para que la cámara también le apunte sola (null = la cámara va por los puntos)", { nullable: true }),
    gimbalPitch: pitch(30),
    zoom: num(1, WaypointRuns.MAX_ZOOM, "x", "Zoom digital de todo el recorrido (null = sin cambiar). El Mini 4 Pro llega a 2x en fotos de 12 MP, 1x en 48 MP, 3x en 4K y 4x en Full HD", { nullable: true }),
    captureMode,
    photoInterval: interval("Con captureMode photo: una foto cada tantos segundos"),
    photoSize,
    hyperlapse,
    ...CAMERA,
  },
  photo: {
    ...COMMON,
    position: point("Dónde se toma la foto"),
    altitude: altitude(),
    terrainFollow,
    heading: bearing("Hacia dónde mira"),
    gimbalPitch: pitch(30),
    photoSize,
    photoType,
    ...CAMERA,
  },
  pano: {
    ...COMMON,
    position: point("Desde dónde se toma"),
    altitude: altitude(),
    terrainFollow,
    panoType: choice(PANO_TYPES, Object.entries(PANO_DESCRIPTIONS).map(([k, v]) => `${k}: ${v}`).join(" ")),
    heading: bearing("Hacia dónde queda el centro de la panorámica"),
    gimbalPitch: pitch(0),
    photoSize,
    ...CAMERA,
  },
  facade: {
    ...COMMON,
    face: choice(FACADE_FACES, "line = una pared; circle = alrededor de algo redondo; polygon = alrededor de una estructura con esquinas"),
    boundary: points(2, "line: los dos extremos de la pared; circle: [centro, un punto del borde]; polygon: el contorno"),
    rectangle: RECTANGLE,
    circle: CIRCLE,
    side: choice(FACADE_SIDES, "Con face line: de qué lado de la pared vuela, yendo del primer punto al segundo"),
    distance: num(3, 100, "m", "Distancia a la pared"),
    altitude: altitude(2),
    finalAltitude: num(2, 120, "m", "Altura de la última fila"),
    pattern: choice(FACADE_PATTERNS, "vertical = columnas (sube y baja); horizontal = filas"),
    spacing: choice(SPACING_MODES, "Separación por traslape (%) o por distancia (m)"),
    horizontalOverlap: overlap("Traslape de lado a lado"),
    verticalOverlap: overlap("Traslape de arriba a abajo"),
    horizontalDistance: num(0.5, 100, "m", "Metros entre columnas con spacing distance"),
    verticalDistance: num(0.5, 100, "m", "Metros entre filas con spacing distance"),
    gimbalPitch: pitch(30),
    speed: num(0.3, 10, "m/s", "Velocidad entre fotos"),
    captureMode,
    photoSize,
    photoType,
    ...CAMERA,
  },
  commands: {
    ...COMMON,
    position: point("A dónde va antes de los comandos (null = se queda donde terminó lo anterior)", { nullable: true }),
    altitude: altitude(2),
    gimbalPitch: pitch(30),
    commands: {
      kind: "commands",
      desc: `Lista en orden, [{type, value}]: ${COMMAND_TYPES.map(([key, label, unit]) => `${key} (${label}${unit ? `, value en ${unit}` : ""})`).join(", ")}`,
    },
    photoSize,
    ...CAMERA,
  },
  zone: {
    ...COMMON,
    shape: choice(ZONE_SHAPES, "polygon = con esquinas; circle = redonda"),
    boundary: points(2, "polygon: el contorno; circle: [centro, un punto del borde]"),
    rectangle: RECTANGLE,
    circle: CIRCLE,
    minAltitude: num(0, 500, "m", "Desde qué altura cuenta (null = desde el suelo)", { nullable: true }),
    maxAltitude: num(1, 500, "m", "Hasta qué altura cuenta (null = sin límite)", { nullable: true }),
  },
  gcp: {
    name: COMMON.name,
    enabled: bool("Si cuentan (false = se quedan guardados)"),
    points: { kind: "controlPoints", desc: "Los blancos: {position, name, elevation, check, target}" },
  },
};

const WAYPOINT_SPEC = {
  position: point("Dónde está el punto"),
  altitude: altitude(),
  heading: bearing("Hacia dónde mira en el punto", { nullable: true, desc: "Hacia dónde mira en el punto (null = hacia donde vuela)" }),
  gimbalPitch: num(-90, 30, "°", "Cámara en el punto (null = la del componente)", { nullable: true }),
  action: choice(WAYPOINT_ACTIONS, "Qué hace al llegar"),
  hoverSeconds: num(1, 600, "s", "Segundos que espera con action hover"),
  speed: num(0.8, 15, "m/s", "Velocidad del tramo que sale de este punto (null = la del componente)", { nullable: true }),
  curve: num(0, WaypointRuns.MAX_CURVE, "m", "Curva en este punto (null = la del componente; 0 = se detiene aquí)", { nullable: true }),
  zoom: num(1, WaypointRuns.MAX_ZOOM, "x", "Zoom desde este punto (null = el que traía)", { nullable: true }),
};

const CONTROL_POINT_SPEC = {
  position: point("Dónde está el blanco, con todos los decimales que tenga"),
  name: { kind: "text", desc: "Nombre del punto (sin él, GCP1, GCP2…)" },
  elevation: num(-500, 9000, "m", "Elevación medida, tal como venga (null = no se sabe)", { nullable: true }),
  check: bool("true = punto de comprobación: no entra en el ajuste, sirve para medir el error"),
  target: num(1, 161, "", "Número del blanco codificado de 12 bits (null = no es codificado)", { nullable: true }),
};

const COMMAND_RANGES = {
  wait: [0, 600],
  gimbal: [-90, 30],
  heading: [0, 359],
  altitude: [2, 120],
  zoom: [1, WaypointRuns.MAX_ZOOM],
};

const PLAN_SPEC = {
  nombre: { kind: "text", desc: "Nombre de la misión" },
  al_terminar: choice(FINISH_ACTIONS, "Al terminar: HOVER = se queda en el aire, GO_HOME = vuelve a casa, LAND = aterriza ahí"),
  despegue: point("Dónde despega (null = automático, 20 m al sur del primer componente)", { nullable: true }),
  velocidad_traslado: num(0.8, 15, "m/s", "Velocidad entre componentes y hacia el primero"),
  carpeta: { kind: "text", nullable: true, desc: "La carpeta de la lista donde se ve (null = sin carpeta); si no existe, se crea" },
};

// ---------- Leer lo que manda el asistente ----------

const round = (value, decimals) => Math.round(value * 10 ** decimals) / 10 ** decimals;
const asNumber = (value) => (typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : NaN);
const describeRange = (spec) => `${spec.min} a ${spec.max}${spec.unit ? ` ${spec.unit}` : ""}`;

function readPoint(value, where, decimals = 7) {
  let lat;
  let lon;
  if (Array.isArray(value) && value.length === 2) [lat, lon] = value.map(asNumber);
  else if (value && typeof value === "object") {
    lat = asNumber(value.lat ?? value.latitude);
    lon = asNumber(value.lon ?? value.lng ?? value.longitude);
  }
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) throw new ToolError(`${where}: un punto es [latitud, longitud] en grados decimales`);
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) {
    throw new ToolError(`${where}: [${lat}, ${lon}] no es una coordenada válida. Los puntos van como [latitud, longitud], no [longitud, latitud] como en GeoJSON`);
  }
  return [round(lat, decimals), round(lon, decimals)];
}

function readPoints(value, where, min) {
  if (!Array.isArray(value)) throw new ToolError(`${where}: debe ser una lista de puntos [[lat, lon], …]`);
  if (value.length > MAX_POINTS) throw new ToolError(`${where}: como mucho ${MAX_POINTS} puntos`);
  const out = value.map((p, i) => readPoint(p, `${where}[${i}]`));
  if (out.length < min) throw new ToolError(`${where}: hacen falta al menos ${min} puntos`);
  return out;
}

/** Una lista de polígonos, cada uno con al menos `min` esquinas. */
function readPolygons(value, where, min) {
  if (!Array.isArray(value)) throw new ToolError(`${where}: debe ser una lista de polígonos [[[lat, lon], …], …]`);
  if (value.length > MAX_POLYGONS) throw new ToolError(`${where}: como mucho ${MAX_POLYGONS} polígonos`);
  return value.map((polygon, i) => readPoints(polygon, `${where}[${i}]`, min));
}

function readValue(spec, value, where) {
  if (value === null && spec.nullable) return null;
  if (value === null) throw new ToolError(`${where}: no puede ser null`);
  switch (spec.kind) {
    case "number": {
      const n = asNumber(value);
      if (!Number.isFinite(n)) throw new ToolError(`${where}: debe ser un número (${describeRange(spec)})`);
      if (n < spec.min || n > spec.max) throw new ToolError(`${where}: ${n} está fuera de rango (${describeRange(spec)})`);
      return n;
    }
    case "bool":
      if (typeof value !== "boolean") throw new ToolError(`${where}: debe ser true o false`);
      return value;
    case "text":
      if (typeof value !== "string") throw new ToolError(`${where}: debe ser texto`);
      return value.trim().slice(0, 120) || (spec.nullable ? null : value);
    case "enum": {
      const match = spec.options.find((option) => option === value || (typeof option === "number" && option === asNumber(value)));
      if (match === undefined) throw new ToolError(`${where}: «${value}» no vale; usa uno de: ${spec.options.join(", ")}`);
      return match;
    }
    case "point":
      return readPoint(value, where);
    case "points":
      return readPoints(value, where, spec.min);
    case "polygons":
      return readPolygons(value, where, spec.min);
    default:
      throw new ToolError(`${where}: tipo desconocido`);
  }
}

/** Las esquinas de un rectángulo de `width` × `length` m, girado `rotation` grados en sentido horario. */
export function rectangleBoundary(value, where) {
  if (!value || typeof value !== "object") throw new ToolError(`${where}: debe ser {center, width, length, rotation}`);
  const center = readPoint(value.center, `${where}.center`);
  const size = (key) => readValue(num(1, 20000, "m"), value[key], `${where}.${key}`);
  const width = size("width");
  const length = size(value.length === undefined && value.height !== undefined ? "height" : "length");
  const rotation = value.rotation === undefined ? 0 : readValue(num(-360, 360, "°"), value.rotation, `${where}.rotation`);
  const pr = projection(center);
  const t = (rotation * Math.PI) / 180;
  return [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ].map(([sx, sy]) => {
    const x = (sx * width) / 2;
    const y = (sy * length) / 2;
    return pr.toGeo({ x: x * Math.cos(t) + y * Math.sin(t), y: -x * Math.sin(t) + y * Math.cos(t) }).map((v) => round(v, 7));
  });
}

/** [centro, un punto del borde al este] de un círculo. */
export function circleBoundary(value, where) {
  if (!value || typeof value !== "object") throw new ToolError(`${where}: debe ser {center, radius}`);
  const center = readPoint(value.center, `${where}.center`);
  const radius = readValue(num(0.5, 5000, "m"), value.radius, `${where}.radius`);
  return [center, projection(center).toGeo({ x: radius, y: 0 }).map((v) => round(v, 7))];
}

function readWaypoints(value, where, component) {
  if (!Array.isArray(value)) throw new ToolError(`${where}: debe ser una lista de puntos`);
  if (value.length > MAX_POINTS) throw new ToolError(`${where}: como mucho ${MAX_POINTS} puntos`);
  return value.map((item, i) => {
    const at = `${where}[${i}]`;
    if (Array.isArray(item) || item?.position === undefined) return newWaypoint(readPoint(item, at), component.altitude);
    const unknown = Object.keys(item).filter((key) => !(key in WAYPOINT_SPEC));
    if (unknown.length) throw new ToolError(`${at}: no existe ${unknown.join(", ")}. Campos de un punto: ${Object.keys(WAYPOINT_SPEC).join(", ")}`);
    const waypoint = newWaypoint(readPoint(item.position, `${at}.position`), component.altitude);
    for (const [key, spec] of Object.entries(WAYPOINT_SPEC)) {
      if (key !== "position" && item[key] !== undefined) waypoint[key] = readValue(spec, item[key], `${at}.${key}`);
    }
    return waypoint;
  });
}

function readControlPoints(value, where) {
  if (!Array.isArray(value)) throw new ToolError(`${where}: debe ser una lista de puntos`);
  if (value.length > MAX_CONTROL_POINTS) throw new ToolError(`${where}: como mucho ${MAX_CONTROL_POINTS} puntos`);
  return value.map((item, i) => {
    const at = `${where}[${i}]`;
    const name = `GCP${i + 1}`;
    if (Array.isArray(item) || item?.position === undefined) return newControlPoint(name, readPoint(item, at, 9));
    const unknown = Object.keys(item).filter((key) => !(key in CONTROL_POINT_SPEC));
    if (unknown.length) throw new ToolError(`${at}: no existe ${unknown.join(", ")}. Campos de un punto: ${Object.keys(CONTROL_POINT_SPEC).join(", ")}`);
    const control = newControlPoint(name, readPoint(item.position, `${at}.position`, 9));
    for (const [key, spec] of Object.entries(CONTROL_POINT_SPEC)) {
      if (key !== "position" && item[key] !== undefined) control[key] = readValue(spec, item[key], `${at}.${key}`);
    }
    if (!control.name.trim()) control.name = name;
    if (control.target !== null && !Number.isInteger(control.target)) throw new ToolError(`${at}.target: debe ser un número entero`);
    return control;
  });
}

function readCommands(value, where) {
  if (!Array.isArray(value)) throw new ToolError(`${where}: debe ser una lista [{type, value}]`);
  if (value.length > 200) throw new ToolError(`${where}: como mucho 200 comandos`);
  return value.map((item, i) => {
    const at = `${where}[${i}]`;
    const type = typeof item === "string" ? item : item?.type;
    const known = COMMAND_TYPES.find(([key]) => key === type);
    if (!known) throw new ToolError(`${at}: type «${type}» no vale; usa uno de: ${COMMAND_TYPES.map(([key]) => key).join(", ")}`);
    const range = COMMAND_RANGES[type];
    const raw = typeof item === "object" ? item.value : undefined;
    if (!range || raw === undefined || raw === null) return newCommand(type);
    return newCommand(type, readValue(num(range[0], range[1], known[2]), raw, `${at}.value`));
  });
}

/** Qué le falta a un componente para que se pueda volar (null = nada). */
function missingGeometry(c) {
  switch (c.type) {
    case "map":
      return c.boundary.length < 3 ? "boundary (al menos 3 esquinas) o rectangle" : null;
    case "corridor":
      return c.path.length < 2 ? "path (al menos 2 puntos)" : null;
    case "orbit":
      return c.center ? null : "center";
    case "waypoints":
      return c.points.length ? null : "points (al menos 1)";
    case "photo":
    case "pano":
      return c.position ? null : "position";
    case "facade":
      if (c.face === "line") return c.boundary.length === 2 ? null : "boundary con los 2 extremos de la pared";
      if (c.face === "circle") return c.boundary.length === 2 ? null : "circle {center, radius} o boundary [centro, borde]";
      return c.boundary.length >= 3 ? null : "boundary (al menos 3 esquinas) o rectangle";
    case "zone":
      if (c.shape === "circle") return c.boundary.length === 2 ? null : "circle {center, radius} o boundary [centro, borde]";
      return c.boundary.length >= 3 ? null : "boundary (al menos 3 esquinas), rectangle o circle";
    case "gcp":
      return c.points.length ? null : "points (al menos 1)";
    default:
      return null;
  }
}

/** Lo que un hyperlapse calcula solo: si el asistente lo da a la vez, se le dice que no cuenta. */
function readHyperlapse(component, input, existing, notes) {
  const was = existing ? Hyperlapse.secondsOf(existing) : null;
  if (was !== null && input.hyperlapse === undefined && input.captureMode !== undefined && input.captureMode !== "photo") {
    component.hyperlapse = null;
    notes.push("dejó de ser un hyperlapse, porque captureMode ya no es photo");
  }
  if (Hyperlapse.secondsOf(component) === null) {
    // La del hyperlapse es demasiado lenta para lo demás.
    if (was !== null && input.speed === undefined) component.speed = NEW[component.type]().speed;
    return;
  }
  const ignored = ["speed", "captureMode", "photoInterval", "photoSize"].filter((key) => input[key] !== undefined && !(key === "captureMode" && input[key] === "photo"));
  if (component.type === "waypoints" && component.points.some((p) => p.speed !== null)) ignored.push("speed de los puntos");
  Hyperlapse.apply(component);
  if (ignored.length) notes.push(`con hyperlapse no cuenta ${ignored.join(", ")}: la velocidad y las fotos salen de los segundos del video`);
}

/**
 * Un componente nuevo (existing = null) o uno cambiado, a partir de lo que mandó el asistente.
 * Revisa cada campo (nombre, rango, opciones) para que un error vuelva con una explicación en vez de
 * guardarse mal. notes: lo que se ajustó solo, para contárselo.
 */
export function buildComponent(input, existing = null, where = "componente") {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new ToolError(`${where}: debe ser un objeto con type y sus campos`);
  const type = existing ? existing.type : input.type;
  if (existing && input.type !== undefined && input.type !== existing.type) {
    throw new ToolError(`${where}: no se puede cambiar el tipo (${existing.type}). Quita el componente y agrega uno nuevo`);
  }
  if (!TYPES.includes(type)) {
    if (existing) throw new ToolError(`${where}: este componente (${type}) es de una versión más nueva y no se puede cambiar aquí`);
    throw new ToolError(`${where}: type debe ser uno de: ${TYPES.join(", ")}`);
  }
  const spec = SPEC[type];
  const unknown = Object.keys(input).filter((key) => key !== "type" && key !== "id" && !(key in spec));
  if (unknown.length) {
    throw new ToolError(`${where}: ${type} no tiene ${unknown.join(", ")}. Sus campos: ${Object.keys(spec).join(", ")}. Detalles con describir_componentes`);
  }
  if (input.id !== undefined && existing && input.id !== existing.id) throw new ToolError(`${where}: el id no se puede cambiar`);

  const component = existing ? structuredClone(existing) : NEW[type]();
  const notes = [];
  // Primero lo simple; la altura antes de los waypoints, que la usan para los puntos sin altura.
  for (const [key, field] of Object.entries(spec)) {
    if (input[key] === undefined || field.helper || field.kind === "waypoints" || field.kind === "commands" || field.kind === "controlPoints") continue;
    component[key] = readValue(field, input[key], `${where}.${key}`);
  }
  if (input.points !== undefined) {
    component.points = type === "gcp" ? readControlPoints(input.points, `${where}.points`) : readWaypoints(input.points, `${where}.points`, component);
  }
  if (input.commands !== undefined) component.commands = readCommands(input.commands, `${where}.commands`);
  if (input.rectangle !== undefined) {
    if (input.boundary !== undefined) throw new ToolError(`${where}: usa boundary o rectangle, no los dos`);
    component.boundary = rectangleBoundary(input.rectangle, `${where}.rectangle`);
    if (type === "map" && input.direction === undefined) {
      // Líneas a lo largo del lado más largo: menos vueltas.
      const { width, length, height, rotation = 0 } = input.rectangle;
      const long = asNumber(length ?? height) >= asNumber(width) ? 0 : 90;
      component.direction = (((Math.round(asNumber(rotation) || 0) + long) % 360) + 360) % 360;
      if (component.direction) notes.push(`direction quedó en ${component.direction}°: las líneas van a lo largo del lado más largo`);
    }
    if (type === "facade") component.face = "polygon";
    if (type === "zone") component.shape = "polygon";
  }
  if (input.circle !== undefined) {
    if (input.boundary !== undefined || input.rectangle !== undefined) throw new ToolError(`${where}: usa boundary, rectangle o circle, solo uno`);
    component.boundary = circleBoundary(input.circle, `${where}.circle`);
    if (type === "facade") component.face = "circle";
    if (type === "zone") component.shape = "circle";
  }

  if (type === "orbit" || type === "waypoints") readHyperlapse(component, input, existing, notes);

  // Como en el editor: nunca más fotos de las que aguanta la cámara.
  for (const key of ["minPhotoInterval", "photoInterval"]) {
    if (key in component && component[key] < minPhotoInterval(component.photoSize, component.drone)) {
      component[key] = minPhotoInterval(component.photoSize, component.drone);
      if (input[key] !== undefined || input.photoSize !== undefined) {
        notes.push(`${key} quedó en ${component[key]} s: es lo más seguido que toma fotos el ${droneName(component.drone)} con ${photoSizeLabel(component.drone, component.photoSize)}`);
      }
    }
  }
  if (type === "waypoints" && input.poi && input.heading === undefined && component.heading !== "poi") {
    component.heading = "poi";
    notes.push("heading quedó en poi: el dron mira al punto de poi durante todo el recorrido");
  }
  if (type === "orbit" && component.finalAltitude === component.altitude) component.finalAltitude = null;
  if (type === "facade" && input.finalAltitude === undefined && !existing && input.altitude !== undefined && component.finalAltitude < component.altitude) {
    component.finalAltitude = component.altitude;
  }
  if (type === "zone" && component.minAltitude !== null && component.maxAltitude !== null && component.maxAltitude <= component.minAltitude) {
    throw new ToolError(`${where}: maxAltitude debe ser mayor que minAltitude`);
  }

  if (input.roofAltitude !== undefined) component.roofFrom = null;
  if (Number.isFinite(component.roofAltitude)) {
    if (component.terrainFollow) {
      if (input.terrainFollow && input.roofAltitude) throw new ToolError(`${where}: usa terrainFollow o roofAltitude, no los dos`);
      component[input.roofAltitude !== undefined ? "terrainFollow" : "roofAltitude"] = input.roofAltitude !== undefined ? false : null;
    }
    if (Number.isFinite(component.roofAltitude) && component.altitude <= component.roofAltitude) {
      throw new ToolError(`${where}: altitude es sobre el despegue y debe pasar de roofAltitude (${component.roofAltitude} m): a 15 m sobre ese techo son ${component.roofAltitude + 15} m`);
    }
    if (Number.isFinite(component.roofAltitude) && input.targetDistance) notes.push("con roofAltitude no cuenta targetDistance: es la altura sobre el techo");
  }

  const missing = missingGeometry(component);
  if (missing) throw new ToolError(`${where}: a ${type} le falta ${missing}`);
  return { component: normalizeComponent(component), notes };
}

function readPlanFields(input, plan) {
  if (input.nombre !== undefined) {
    const name = readValue(PLAN_SPEC.nombre, input.nombre, "nombre");
    if (!name.trim()) throw new ToolError("nombre: no puede quedar vacío");
    plan.name = name;
  }
  if (input.al_terminar !== undefined) plan.finishAction = readValue(PLAN_SPEC.al_terminar, String(input.al_terminar).toUpperCase(), "al_terminar");
  if (input.despegue !== undefined) {
    const before = takeoffOf(plan);
    plan.takeoff = readValue(PLAN_SPEC.despegue, input.despegue, "despegue");
    RoofAltitude.moved(plan, before);
  }
  if (input.velocidad_traslado !== undefined) plan.transitSpeed = readValue(PLAN_SPEC.velocidad_traslado, input.velocidad_traslado, "velocidad_traslado");
}

function readComponents(list) {
  if (list === undefined) return { components: [], notes: [] };
  if (!Array.isArray(list)) throw new ToolError("componentes: debe ser una lista");
  if (list.length > MAX_COMPONENTS) throw new ToolError(`componentes: como mucho ${MAX_COMPONENTS}`);
  const notes = [];
  const components = list.map((input, i) => {
    const built = buildComponent(input, null, `componentes[${i}]`);
    notes.push(...built.notes.map((note) => `componente ${i + 1}: ${note}`));
    return built.component;
  });
  return { components, notes };
}

// ---------- Lo que se le cuenta al asistente ----------

/** Lo que dura, cuánto recorre, cuántas fotos y qué revisar, con los cálculos de la web y del teléfono. */
export function estimate(plan) {
  const result = PlanPlanner.plan(plan);
  const minutes = result.durationSeconds / 60;
  const batteries = result.flown ? Math.max(1, Math.ceil(minutes / (BATTERY_MINUTES * BATTERY_USABLE))) : 0;
  const warnings = [];
  const covered = Exclusions.covered(result).map((item) => item.component);
  const components = result.items.map((item) => {
    const c = item.component;
    const r = item.result;
    const label = `«${componentName(c)} ${item.number}»`;
    if (!isKnown(c)) warnings.push(`${label} es de una versión más nueva: esta versión no lo vuela`);
    else if (c.enabled && !neverFlies(c) && !r && !covered.includes(c)) warnings.push(`${label} no tiene ${missingGeometry(c) ?? "ruta"} todavía: no se vuela`);
    if (c.enabled && r?.tooLarge) {
      warnings.push(`${label} es demasiado grande para un vuelo (más de ${MapPlanner.MAX_LEGS} líneas): la app no lo vuela. Hazlo más pequeño, más alto o con menos traslape`);
    }
    const out = {
      numero: item.number,
      id: c.id,
      tipo: c.type,
      nombre: componentName(c),
      activo: c.enabled,
      resumen: componentSummary(c),
    };
    if (c.enabled && r) {
      out.duracion = formatDuration(r.durationSeconds);
      out.fotos = r.photoCount;
      out.distancia_m = Math.round(r.lengthMeters);
      if (r.gsdCmPerPx) out.gsd_cm_px = round(r.gsdCmPerPx, 2);
      if (r.areaHectares) out.area_ha = round(r.areaHectares, 2);
      if (r.legs) out.lineas = r.legs.length;
      if (r.unreached) out.lineas_sin_volar = r.unreached;
      if (r.lineSpacing) out.entre_lineas_m = round(r.lineSpacing, 1);
      if (r.photoSpacing) out.entre_fotos_m = round(r.photoSpacing, 1);
      if (r.speed) out.velocidad_m_s = round(r.speed, 1);
      if (item.approach) out.llegada = formatDuration(item.approach.durationSeconds);
      if (c.type === "waypoints" && WaypointRuns.flows(c)) out.pasa_sin_detenerse = `${c.points.filter((_, i) => WaypointRuns.passes(c, i)).length} de ${c.points.length} puntos`;
    }
    if (c.enabled && r && Hyperlapse.secondsOf(c) !== null) {
      out.hyperlapse = Hyperlapse.result(c, r);
      out.video_s = round(Hyperlapse.videoSeconds(r), 1);
      for (const text of [...Hyperlapse.warnings(c, r), ...Hyperlapse.tips(c)]) warnings.push(`${label}: ${text}`);
    }
    if (c.enabled && c.type === "waypoints") {
      if (c.heading === "poi" && !c.poi) warnings.push(`${label} mira a un punto, pero falta poi: mientras tanto mira hacia donde vuela`);
      if (c.captureMode === "photo" && c.points.some((p) => p.action === "videoStart")) warnings.push(`${label} toma fotos cada tantos segundos: videoStart y videoStop no graban. Usa captureMode none`);
    }
    return out;
  });

  for (const warning of Exclusions.warnings(result)) warnings.push(warning.message);
  if (!result.flown && !covered.length) {
    const off = plan.components.some((c) => !c.enabled && !neverFlies(c));
    warnings.push(
      !plan.components.length
        ? "La misión no tiene componentes todavía"
        : off
          ? "No hay nada que volar: los componentes están apagados (enabled false)"
          : "Todavía no hay nada que volar: falta marcar el área, la línea o los puntos de algún componente",
    );
  }
  for (const { component: c, number } of result.items) {
    if (c.enabled && c.roofFrom) warnings.push(`«${componentName(c)} ${number}» cuenta su altura desde un techo y el despegue cambió: pon altitude y roofAltitude desde el nuevo, o abre la misión en la web para que lo mida`);
  }
  for (const violation of ZonePlanner.violations(plan, result)) warnings.push(`${violation.message}: la app no la deja volar así`);
  warnings.push(...GroundControl.review(plan).warnings);
  const flown = plan.components.filter((c) => c.enabled && isKnown(c) && !neverFlies(c));
  const highest = flown.length ? Math.max(...flown.map(highestAltitude)) : 0;
  if (highest > FAA_LIMIT) warnings.push(`Sube a ${Math.round(highest)} m: más de los ${FAA_LIMIT} m que permite la FAA`);
  if (batteries > 1) {
    warnings.push(
      `Dura ${formatDuration(result.durationSeconds)}: hacen falta unas ${batteries} baterías (${BATTERY_MINUTES} min cada una, dejando 25 % de reserva). ` +
        "En la app se reanuda donde quedó al cambiar la batería, o se divide con «Dividir por tiempo de vuelo» en la web",
    );
  }
  const takeoff = result.takeoff;
  if (takeoff) {
    const far = Math.max(0, ...plan.components.filter((c) => c.enabled).flatMap(componentPoints).map((p) => Geo.distance(takeoff, p)));
    if (far > FAR_METERS) warnings.push(`Llega a ${round(far / 1000, 1)} km del despegue: revisa las coordenadas y que el dron se vea siempre`);
  }

  return {
    duracion: result.flown ? formatDuration(result.durationSeconds) : null,
    duracion_s: Math.round(result.durationSeconds),
    distancia_m: Math.round(result.lengthMeters),
    fotos: result.photoCount,
    baterias: batteries,
    despegue: takeoff?.map((v) => round(v, 7)) ?? null,
    despegue_automatico: !plan.takeoff,
    al_terminar: plan.finishAction,
    componentes: components,
    avisos: warnings,
  };
}

export const missionLink = (id, componentId = null) => `${SITE}#m/${id}${componentId ? `/${componentId}` : ""}`;

/** La misión como se guarda (sin campos vacíos), con las coordenadas a 7 decimales (1 cm). */
function storedForm(plan) {
  const text = serializePlan({ ...plan, folderMove: null });
  const form = JSON.parse(text, (key, value) => (typeof value === "number" && !Number.isInteger(value) ? round(value, 7) : value));
  // Los puntos de control van enteros: 7 decimales son 1 cm y ellos están medidos mejor que eso.
  JSON.parse(text).components.forEach((c, i) => {
    if (c.type === "gcp") form.components[i] = c;
  });
  return form;
}

function describeMission(plan, full = true) {
  return {
    mision_id: plan.id,
    nombre: plan.name,
    ...(plan.folder ? { carpeta: plan.folder } : {}),
    actualizada: new Date(editedAt(plan)).toISOString(),
    enlace: missionLink(plan.id),
    estimado: estimate(plan),
    ...(full ? { mision: storedForm(plan) } : {}),
  };
}

/** La ficha de los campos de un tipo, para describir_componentes. */
function fieldDocs(spec) {
  return Object.fromEntries(
    Object.entries(spec)
      .filter(([, field]) => !field.camera)
      .map(([key, field]) => {
        const doc = { descripcion: field.desc };
        if (field.kind === "number") doc.rango = describeRange(field);
        if (field.kind === "enum") doc.opciones = field.labels.map(([value, label]) => (String(value) === label ? value : `${value} (${label})`));
        if (field.kind === "bool") doc.tipo = "true | false";
        if (field.kind === "point") doc.tipo = "[lat, lon]";
        if (field.kind === "points") doc.tipo = `[[lat, lon], …] (al menos ${field.min})`;
        if (field.kind === "polygons") doc.tipo = `[[[lat, lon], …], …] (al menos ${field.min} esquinas en cada uno)`;
        if (field.nullable) doc.puede_ser_null = true;
        return [key, doc];
      }),
  );
}

function defaults(type) {
  const base = NEW[type]();
  for (const key of ["id", "name", "enabled", "boundary", "path", "points", "center", "position"]) delete base[key];
  return Object.fromEntries(Object.entries(base).filter(([key, value]) => value !== null && !(key in CAMERA)));
}

// ---------- Las herramientas ----------

const POINT_SCHEMA = { type: "array", items: { type: "number" }, minItems: 2, maxItems: 2, description: "[latitud, longitud]" };

/** Los campos principales de cada tipo, para la descripción de las herramientas. */
const MAIN_FIELDS = {
  map: ["boundary", "rectangle", "exclusions", "altitude", "frontOverlap", "sideOverlap", "direction", "pattern", "gimbalPitch", "maxSpeed", "photoSize", "terrainFollow", "roofAltitude"],
  corridor: ["path", "width", "altitude", "frontOverlap", "sideOverlap", "gimbalPitch"],
  orbit: ["center", "radius", "altitude", "roofAltitude", "finalAltitude", "finalRadius", "rotations", "clockwise", "speed", "heading", "gimbalPitch", "captureMode", "photoInterval", "hyperlapse"],
  waypoints: ["points", "altitude", "speed", "curve", "heading", "poi", "gimbalPitch", "captureMode", "hyperlapse"],
  photo: ["position", "altitude", "heading", "gimbalPitch", "photoType"],
  pano: ["position", "altitude", "panoType", "heading"],
  facade: ["face", "boundary", "circle", "rectangle", "side", "distance", "altitude", "finalAltitude", "pattern"],
  commands: ["position", "altitude", "commands"],
  zone: ["shape", "boundary", "rectangle", "circle", "minAltitude", "maxAltitude"],
  gcp: ["points"],
};

function fieldHint(key, field) {
  if (field.kind === "number") return `${key} ${describeRange(field)}`;
  if (field.kind === "enum") return `${key} ${field.options.join("|")}`;
  if (field.kind === "point") return `${key} [lat, lon]`;
  if (field.kind === "bool") return `${key} true|false`;
  if (field.kind === "points") return `${key} [[lat, lon]…]`;
  if (field.kind === "polygons") return `${key} [[[lat, lon]…]…]`;
  if (field.kind === "rectangle") return "rectangle {center, width, length, rotation}";
  if (field.kind === "circle") return "circle {center, radius}";
  if (field.kind === "waypoints") return `points [[lat, lon] o {position, altitude, action ${WAYPOINT_ACTIONS.map(([key]) => key).join("|")}, heading, gimbalPitch, speed, curve, zoom}…]`;
  if (field.kind === "controlPoints") return "points [{position [lat, lon], name, elevation, check true|false, target 1 a 161}…]";
  if (field.kind === "commands") return `commands [{type ${COMMAND_TYPES.map(([key]) => key).join("|")}, value}]`;
  return key;
}

const COMPONENT_GUIDE = TYPES.map((type) => `- ${type}: ${MAIN_FIELDS[type].map((key) => fieldHint(key, SPEC[type][key])).join(", ")}`).join("\n");

const COMPONENT_SCHEMA = {
  type: "object",
  description: "Un componente: {type, name?, …campos}. Los campos que no se dan quedan con el valor por defecto de la web. Campos principales en crear_mision; todos en describir_componentes.",
  properties: {
    type: { type: "string", enum: TYPES },
    name: { type: "string", description: "Nombre en la lista (opcional)" },
  },
  required: ["type"],
  additionalProperties: true,
};

const MISSION_ID = { type: "string", description: "El mision_id que da listar_misiones" };

const PLAN_PROPERTIES = {
  nombre: { type: "string", description: "Nombre de la misión" },
  al_terminar: { type: "string", enum: FINISH_ACTIONS.map(([key]) => key), description: PLAN_SPEC.al_terminar.desc },
  despegue: { ...POINT_SCHEMA, type: ["array", "null"], description: PLAN_SPEC.despegue.desc },
  velocidad_traslado: { type: "number", minimum: 0.8, maximum: 15, description: "m/s entre componentes (por defecto 8)" },
  carpeta: { type: ["string", "null"], maxLength: 60, description: PLAN_SPEC.carpeta.desc },
};

const READ = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const WRITE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };

const DEFINITIONS = [
  {
    name: "listar_misiones",
    title: "Listar misiones",
    description: "Las misiones guardadas (las mismas de la web y del teléfono): id, nombre, carpeta, componentes, duración y fotos estimadas.",
    inputSchema: {
      type: "object",
      properties: {
        buscar: { type: "string", description: "Solo las que tienen este texto en el nombre (opcional)" },
        carpeta: { type: ["string", "null"], description: "Solo las de esta carpeta; null = solo las que no tienen carpeta (opcional)" },
      },
    },
    annotations: READ,
  },
  {
    name: "ver_mision",
    title: "Ver una misión",
    description: "Una misión completa: sus componentes con todos los campos, la estimación (duración, fotos, GSD, baterías) y los avisos.",
    inputSchema: { type: "object", properties: { mision_id: MISSION_ID }, required: ["mision_id"] },
    annotations: READ,
  },
  {
    name: "crear_mision",
    title: "Crear una misión",
    description:
      `Crea una misión nueva y la guarda; aparece en la web y en el teléfono al sincronizar. Devuelve el id, el enlace para abrirla en la web, la estimación y los avisos. Puntos como [latitud, longitud]. Campos principales de cada tipo de componente:\n${COMPONENT_GUIDE}`,
    inputSchema: {
      type: "object",
      properties: { ...PLAN_PROPERTIES, componentes: { type: "array", items: COMPONENT_SCHEMA, description: "En el orden en que se vuelan" } },
      required: ["nombre", "componentes"],
    },
    annotations: WRITE,
    write: true,
  },
  {
    name: "cambiar_mision",
    title: "Cambiar una misión",
    description: "Cambia el nombre, la carpeta, qué hace al terminar, el despegue, la velocidad de traslado o el orden de los componentes de una misión.",
    inputSchema: {
      type: "object",
      properties: {
        mision_id: MISSION_ID,
        ...PLAN_PROPERTIES,
        orden: { type: "array", items: { type: "string" }, description: "Los id de todos los componentes en el orden nuevo" },
      },
      required: ["mision_id"],
    },
    annotations: { ...WRITE, idempotentHint: true },
    write: true,
  },
  {
    name: "agregar_componente",
    title: "Agregar un componente",
    description: "Agrega un componente (mapa, órbita, waypoints…) a una misión, al final o en la posición indicada.",
    inputSchema: {
      type: "object",
      properties: {
        mision_id: MISSION_ID,
        componente: COMPONENT_SCHEMA,
        posicion: { type: "integer", minimum: 1, description: "1 = el primero (por defecto al final)" },
      },
      required: ["mision_id", "componente"],
    },
    annotations: WRITE,
    write: true,
  },
  {
    name: "cambiar_componente",
    title: "Cambiar un componente",
    description:
      "Cambia campos de un componente de una misión (altura, traslape, área, radio…). Solo los campos que se mandan; null vuelve a automático donde se puede. Para cambiar el tipo, quítalo y agrega otro.",
    inputSchema: {
      type: "object",
      properties: {
        mision_id: MISSION_ID,
        componente_id: { type: "string", description: "El id del componente (de ver_mision), o su número (1 = el primero)" },
        cambios: { type: "object", additionalProperties: true, description: "Los campos que cambian, como en componente (sin type)" },
      },
      required: ["mision_id", "componente_id", "cambios"],
    },
    annotations: { ...WRITE, idempotentHint: true },
    write: true,
  },
  {
    name: "quitar_componente",
    title: "Quitar un componente",
    description: "Quita un componente de una misión. La misión en sí no se puede borrar desde aquí.",
    inputSchema: {
      type: "object",
      properties: { mision_id: MISSION_ID, componente_id: { type: "string", description: "El id del componente, o su número (1 = el primero)" } },
      required: ["mision_id", "componente_id"],
    },
    annotations: { ...WRITE, destructiveHint: true },
    write: true,
  },
  {
    name: "duplicar_mision",
    title: "Duplicar una misión",
    description: "Hace una copia de una misión para probar cambios sin tocar la original.",
    inputSchema: {
      type: "object",
      properties: { mision_id: MISSION_ID, nombre: { type: "string", description: "Nombre de la copia (por defecto «… (copia)»)" } },
      required: ["mision_id"],
    },
    annotations: WRITE,
    write: true,
  },
  {
    name: "estimar_mision",
    title: "Estimar sin guardar",
    description:
      "Calcula duración, fotos, GSD, baterías y avisos de una misión sin guardarla: de una guardada (mision_id) o de una propuesta con los mismos campos que crear_mision. Sirve para comparar opciones antes de crear o cambiar.",
    inputSchema: {
      type: "object",
      properties: {
        mision_id: { ...MISSION_ID, description: "Una misión guardada (o usa los campos de abajo para una propuesta)" },
        ...PLAN_PROPERTIES,
        componentes: { type: "array", items: COMPONENT_SCHEMA },
      },
    },
    annotations: READ,
  },
  {
    name: "describir_componentes",
    title: "Campos de los componentes",
    description: "Qué hace cada tipo de componente y todos sus campos: unidades, rangos, opciones y valores por defecto. Sin tipo, la lista de tipos.",
    inputSchema: { type: "object", properties: { tipo: { type: "string", enum: TYPES } } },
    annotations: READ,
  },
  {
    name: "importar_archivo",
    title: "Importar KML o Dronelink",
    description:
      "Crea una misión (o agrega a una con mision_id) desde el texto de un KML (Google Earth, Dronelink, DJI WPML) o de un archivo .dronelink. Un KMZ es un zip: hay que pasar el doc.kml de adentro.",
    inputSchema: {
      type: "object",
      properties: {
        contenido: { type: "string", description: "El texto completo del archivo" },
        nombre: { type: "string", description: "Nombre de la misión nueva (por defecto el del archivo)" },
        mision_id: { ...MISSION_ID, description: "Agregar los componentes a esta misión en vez de crear una" },
      },
      required: ["contenido"],
    },
    annotations: WRITE,
    write: true,
  },
  {
    name: "buscar_lugar",
    title: "Buscar un lugar",
    description:
      "Busca un lugar o dirección en OpenStreetMap y da sus coordenadas y su caja; con contorno, también el borde de parques, fincas o edificios (para usarlo como boundary).",
    inputSchema: {
      type: "object",
      properties: {
        consulta: { type: "string", description: "Lugar o dirección, por ejemplo «Castillo San Felipe del Morro, San Juan»" },
        contorno: { type: "boolean", description: "Incluir el contorno del lugar si tiene (por defecto false)" },
      },
      required: ["consulta"],
    },
    annotations: { ...READ, openWorldHint: true },
  },
];

export const INSTRUCTIONS = `Planificador de misiones para el DJI Mini 4 Pro: el mismo de la web ${SITE} y de la app Mini4Pro del teléfono. Las misiones se guardan en GitHub y aparecen en la web y en el teléfono al sincronizar.
- Coordenadas siempre [latitud, longitud] en grados decimales (no [lon, lat] como GeoJSON). Distancias y alturas en metros, velocidades en m/s, ángulos en grados (rumbo 0 = norte, 90 = este; cámara 0 = horizonte, -90 = abajo).
- La altura es sobre el despegue (o sobre el suelo con terrainFollow). Si piden metros sobre un techo, suma la altura del techo sobre el despegue y ponla también en roofAltitude. La FAA permite hasta 120 m.
- Una misión es una lista de componentes que se vuelan en orden: map, corridor, orbit, waypoints, photo, pano, facade, commands, zone y gcp (los dos últimos no se vuelan). Usa describir_componentes para los campos.
- Para un área sin coordenadas, pídelas al usuario o usa buscar_lugar (con contorno para el borde de un parque o una finca). rectangle {center, width, length, rotation} arma un área rectangular.
- Antes de crear algo grande, estimar_mision compara opciones sin guardar. Después de crear o cambiar, lee "avisos" y cuéntaselos al usuario, con el enlace para abrir la misión en la web.
- Las misiones se ordenan en carpetas: carpeta en listar_misiones, crear_mision y cambiar_mision. Las carpetas existen mientras tengan alguna misión.
- No se pueden borrar misiones ni volar desde aquí: eso se hace en la web o en el teléfono.
- El usuario habla español.`;

/**
 * - store: GitHubStore o MemoryStore
 * - readOnly: sin las herramientas que guardan (como "Allow changes" apagado en Dronelink)
 * - fetch: para buscar_lugar (se cambia en las pruebas)
 * - notice: () => Promise<string|null>, un aviso para la primera respuesta (por ejemplo, versión nueva)
 */
export function createTools({ store, readOnly = false, fetch = globalThis.fetch, notice = async () => null }) {
  const definitions = DEFINITIONS.filter((tool) => !readOnly || !tool.write).map(({ write, ...tool }) => tool);
  let noticeShown = false;

  async function load(id) {
    if (!isMissionId(id)) throw new ToolError("mision_id no es válido: usa el que da listar_misiones");
    const found = await store.get(id);
    if (!found) throw new ToolError(`No existe la misión ${id}. Usa listar_misiones para ver los id`);
    return found;
  }

  /** Cambia una misión guardada: si cambió en otro lado mientras tanto, lo intenta otra vez con la nueva. */
  async function update(id, change) {
    for (let attempt = 0; ; attempt++) {
      const { sha, mission } = await load(id);
      const extra = change(mission) ?? {};
      // Moverla de carpeta ya puso su hora y no cuenta como edición. Con el reloj atrasado, igual queda
      // más nueva que la que había: así llega a los demás aparatos.
      if (!extra.moved) mission.updatedAt = stampAfter(mission.updatedAt);
      const plan = normalizePlan(JSON.parse(serializePlan(mission)));
      try {
        await store.save(plan, sha);
        return { plan, extra };
      } catch (error) {
        if (attempt === 0 && (error.status === 409 || error.status === 422)) continue;
        throw error;
      }
    }
  }

  /**
   * La carpeta que pide el asistente (`carpeta`, o `folder` como en el archivo): undefined si no la
   * dice. Una que ya existe se usa aunque la escriba con otros acentos o mayúsculas.
   */
  async function readFolder({ folder, carpeta = folder }) {
    if (carpeta === undefined) return undefined;
    const name = readValue(PLAN_SPEC.carpeta, carpeta, "carpeta");
    if (name === null) return null;
    return folderNamed(name, foldersOf((await store.list()).filter((e) => e.mission).map((e) => e.mission)));
  }

  function findComponent(plan, ref) {
    const key = String(ref ?? "").trim();
    const index = plan.components.findIndex((c) => c.id === key);
    if (index >= 0) return index;
    const n = Number(key);
    if (Number.isInteger(n) && n >= 1 && n <= plan.components.length) return n - 1;
    throw new ToolError(`No hay componente ${key} en «${plan.name}». Los id: ${plan.components.map((c) => c.id).join(", ") || "(ninguno)"}`);
  }

  // Sin la misión entera (ver_mision la da): la respuesta queda corta.
  const saved = (plan, notes = []) => ({
    guardada: true,
    ...describeMission(plan, false),
    ...(notes.length ? { notas: notes } : {}),
  });

  /**
   * Un aviso si la misión queda lejísimos de las demás (o cerca de un polo sin otras con qué
   * comparar): casi siempre son coordenadas al revés, [lon, lat] en vez de [lat, lon].
   */
  async function placeCheck(plan, result) {
    const here = plan.components.map(anchorOf).find(Boolean);
    if (!here) return result;
    const others = (await store.list().catch(() => []))
      .filter((e) => e.mission && e.id !== plan.id)
      .map((e) => e.mission.components.map(anchorOf).find(Boolean))
      .filter(Boolean);
    let warning = null;
    if (others.length) {
      const nearest = Math.min(...others.map((p) => Geo.distance(here, p)));
      if (nearest > FAR_FROM_OTHERS) warning = `Queda a ${Math.round(nearest / 1000)} km de las otras misiones`;
    } else if (Math.abs(here[0]) > 60) {
      warning = `Queda en latitud ${round(here[0], 2)}°`;
    }
    if (warning) result.estimado.avisos.unshift(`${warning}: revisa que los puntos sean [latitud, longitud] y no [longitud, latitud]`);
    return result;
  }

  const handlers = {
    async listar_misiones({ buscar, carpeta }) {
      const text = typeof buscar === "string" ? buscar.trim().toLowerCase() : "";
      const entries = await store.list();
      const folders = foldersOf(entries.filter(({ mission }) => mission !== null).map(({ mission }) => mission));
      const missions = entries
        .filter(({ mission }) => mission !== null)
        .filter(({ mission }) => !text || mission.name.toLowerCase().includes(text))
        .filter(({ mission }) => carpeta === undefined || plain(mission.folder).trim() === plain(carpeta).trim())
        .sort((a, b) => editedAt(b.mission) - editedAt(a.mission))
        .map(({ id, mission }) => {
          const e = estimate(mission);
          return {
            mision_id: id,
            nombre: mission.name,
            ...(mission.folder ? { carpeta: mission.folder } : {}),
            actualizada: new Date(editedAt(mission)).toISOString(),
            componentes: mission.components.map(componentName),
            duracion: e.duracion,
            fotos: e.fotos,
            enlace: missionLink(id),
          };
        });
      const damaged = entries.filter(({ mission }) => mission === null).length;
      return {
        total: missions.length,
        ...(folders.length ? { carpetas: folders } : {}),
        misiones: missions,
        ...(damaged ? { archivos_dañados: damaged } : {}),
        // Por internet se bajan por tandas (ver GitHubStore).
        ...(store.pending ? { faltan: `Hay ${store.pending} misiones más que todavía no se leyeron: llama otra vez a listar_misiones para traerlas` } : {}),
      };
    },

    async ver_mision({ mision_id }) {
      const { mission } = await load(mision_id);
      return describeMission(mission);
    },

    async crear_mision(args) {
      const plan = newPlan("Misión", []);
      readPlanFields(args, plan);
      if (args.nombre === undefined) throw new ToolError("Falta nombre");
      const { components, notes } = readComponents(args.componentes);
      plan.components = components;
      plan.folder = (await readFolder(args)) ?? null;
      plan.updatedAt = Date.now();
      const final = normalizePlan(JSON.parse(serializePlan(plan)));
      await store.save(final);
      return placeCheck(final, saved(final, notes));
    },

    async cambiar_mision(args) {
      const folder = await readFolder(args);
      const edits = Object.keys(args).some((key) => !["mision_id", "carpeta", "folder"].includes(key) && args[key] !== undefined);
      const { plan } = await update(args.mision_id, (mission) => {
        if (folder !== undefined && !edits) {
          Object.assign(mission, moveToFolder(mission, folder));
          return { moved: true };
        }
        if (folder !== undefined) mission.folder = folder;
        readPlanFields(args, mission);
        if (args.orden !== undefined) {
          if (!Array.isArray(args.orden)) throw new ToolError("orden: debe ser la lista de id de los componentes");
          const ids = mission.components.map((c) => c.id);
          const order = args.orden.map(String);
          if (order.length !== ids.length || new Set(order).size !== ids.length || !order.every((id) => ids.includes(id))) {
            throw new ToolError(`orden: tiene que tener todos los id una vez: ${ids.join(", ")}`);
          }
          mission.components = order.map((id) => mission.components.find((c) => c.id === id));
        }
      });
      return saved(plan);
    },

    async agregar_componente({ mision_id, componente, posicion }) {
      const { plan, extra } = await update(mision_id, (mission) => {
        if (mission.components.length >= MAX_COMPONENTS) throw new ToolError(`Una misión tiene como mucho ${MAX_COMPONENTS} componentes`);
        const { component, notes } = buildComponent(componente);
        while (mission.components.some((c) => c.id === component.id)) component.id = NEW[component.type]().id;
        const at = posicion === undefined ? mission.components.length : readValue(num(1, mission.components.length + 1), posicion, "posicion") - 1;
        mission.components.splice(Math.trunc(at), 0, component);
        return { notes, id: component.id };
      });
      return placeCheck(plan, { ...saved(plan, extra.notes), componente_id: extra.id, enlace: missionLink(plan.id, extra.id) });
    },

    async cambiar_componente({ mision_id, componente_id, cambios }) {
      const { plan, extra } = await update(mision_id, (mission) => {
        const index = findComponent(mission, componente_id);
        const { component, notes } = buildComponent(cambios, mission.components[index], "cambios");
        mission.components[index] = component;
        return { notes, id: component.id };
      });
      return { ...saved(plan, extra.notes), componente_id: extra.id, enlace: missionLink(plan.id, extra.id) };
    },

    async quitar_componente({ mision_id, componente_id }) {
      const { plan, extra } = await update(mision_id, (mission) => {
        const index = findComponent(mission, componente_id);
        const [removed] = mission.components.splice(index, 1);
        return { removed: `${componentName(removed)} (${removed.id})` };
      });
      return { ...saved(plan), quitado: extra.removed };
    },

    async duplicar_mision({ mision_id, nombre }) {
      const { mission } = await load(mision_id);
      const names = (await store.list()).filter((e) => e.mission).map((e) => e.mission.name);
      const copy = duplicatePlan(mission, names);
      if (nombre !== undefined) readPlanFields({ nombre }, copy);
      await store.save(copy);
      return saved(copy);
    },

    async estimar_mision(args) {
      const plan = args.mision_id !== undefined ? (await load(args.mision_id)).mission : newPlan("Propuesta", []);
      // Primero el despegue: los componentes que se mandan ya cuentan sus alturas desde él.
      readPlanFields(args, plan);
      if (args.componentes !== undefined) plan.components = readComponents(args.componentes).components;
      return { guardada: false, nombre: plan.name, estimado: estimate(plan) };
    },

    async describir_componentes({ tipo }) {
      if (tipo === undefined || tipo === null || tipo === "") {
        return {
          tipos: Object.fromEntries(TYPES.map((type) => [type, `${typeName(NEW[type]())}. ${TYPE_HELP[type]}`])),
          mision: fieldDocs(PLAN_SPEC),
          ajustes_de_camara: `Todos menos zone y gcp aceptan (null = sin cambiar): ${Object.keys(CAMERA).join(", ")}. Opciones con describir_componentes y un tipo.`,
        };
      }
      if (!TYPES.includes(tipo)) throw new ToolError(`tipo debe ser uno de: ${TYPES.join(", ")}`);
      const docs = {
        tipo,
        nombre: typeName(NEW[tipo]()),
        que_hace: TYPE_HELP[tipo],
        campos: fieldDocs(SPEC[tipo]),
        por_defecto: defaults(tipo),
      };
      if (tipo === "waypoints") docs.campos_de_un_punto = fieldDocs(WAYPOINT_SPEC);
      if (tipo === "gcp") docs.campos_de_un_punto = fieldDocs(CONTROL_POINT_SPEC);
      if (tipo !== "zone" && tipo !== "gcp") docs.ajustes_de_camara = Object.fromEntries(Object.entries(CAMERA).map(([key, field]) => [key, field.options ?? describeRange(field)]));
      return docs;
    },

    async importar_archivo({ contenido, nombre, mision_id }) {
      if (typeof contenido !== "string" || !contenido.trim()) throw new ToolError("contenido: el texto del archivo");
      if (contenido.startsWith("PK")) throw new ToolError("Eso parece un KMZ (zip): pasa el texto del doc.kml que trae adentro");
      let result = null;
      try {
        result = importDronelink(contenido) ?? importKml(contenido);
      } catch {
        result = null;
      }
      const imported = result?.plan?.components ?? result?.components ?? [];
      if (!imported.length) throw new ToolError("Ese archivo no tiene áreas, líneas ni puntos que se puedan usar");
      const skipped = result.skipped?.length ? { no_importado: result.skipped } : {};
      if (mision_id !== undefined) {
        const { plan } = await update(mision_id, (mission) => {
          const ids = new Set(mission.components.map((c) => c.id));
          if (mission.components.length + imported.length > MAX_COMPONENTS) throw new ToolError(`Una misión tiene como mucho ${MAX_COMPONENTS} componentes`);
          mission.components.push(...imported.map((c) => (ids.has(c.id) ? { ...c, id: NEW[c.type]?.().id ?? `${c.id}b` } : c)));
        });
        return { ...saved(plan), importados: imported.length, ...skipped };
      }
      const base = result.plan ? { ...result.plan, id: newPlan().id, folder: null } : newPlan(result.name || "Importada", imported);
      if (nombre !== undefined) readPlanFields({ nombre }, base);
      base.updatedAt = Date.now();
      const plan = normalizePlan(JSON.parse(serializePlan(base)));
      await store.save(plan);
      return { ...saved(plan), importados: imported.length, ...skipped };
    },

    async buscar_lugar({ consulta, contorno }) {
      if (typeof consulta !== "string" || !consulta.trim()) throw new ToolError("consulta: el lugar o la dirección");
      const outline = contorno === true;
      const params = new URLSearchParams({ q: consulta.trim(), format: "jsonv2", limit: "5", addressdetails: "0" });
      if (outline) {
        params.set("polygon_geojson", "1");
        // Simplifica el borde a unos 2 m para que no traiga miles de puntos.
        params.set("polygon_threshold", "0.00002");
      }
      let response;
      try {
        response = await fetch(`https://nominatim.openstreetmap.org/search?${params}`, {
          headers: { "User-Agent": "mini4pro-mission-planner-mcp/1.0", "Accept-Language": "es" },
          signal: AbortSignal.timeout(15000),
        });
      } catch {
        throw new ToolError("No se pudo conectar con OpenStreetMap para buscar el lugar");
      }
      if (!response.ok) throw new ToolError(`OpenStreetMap respondió con el error ${response.status}`);
      const places = await response.json();
      return {
        lugares: places.map((place) => {
          const out = {
            nombre: place.display_name,
            tipo: [place.category ?? place.class, place.type].filter(Boolean).join("/"),
            punto: [round(Number(place.lat), 7), round(Number(place.lon), 7)],
          };
          if (Array.isArray(place.boundingbox)) {
            const [south, north, west, east] = place.boundingbox.map(Number);
            out.caja = { suroeste: [south, west], noreste: [north, east] };
            out.caja_m = {
              ancho: Math.round(Geo.distance([south, west], [south, east])),
              largo: Math.round(Geo.distance([south, west], [north, west])),
            };
          }
          if (outline) {
            const ring = outerRing(place.geojson);
            if (ring) {
              out.contorno = ring;
              out.area_ha = round(Geo.area(ring) / 10000, 2);
            }
          }
          return out;
        }),
        fuente: "© colaboradores de OpenStreetMap",
      };
    },
  };

  return {
    definitions: () => definitions,
    async call(name, args) {
      if (readOnly && DEFINITIONS.find((tool) => tool.name === name)?.write) {
        throw new ToolError("Los cambios están apagados en la configuración del conector: solo se pueden ver y estimar misiones");
      }
      const value = await handlers[name](args ?? {});
      if (!noticeShown) {
        noticeShown = true;
        const text = await notice().catch(() => null);
        if (text && value && typeof value === "object") value.aviso_del_conector = text;
      }
      return value;
    },
  };
}

/** El borde exterior más grande de un Polygon o MultiPolygon de GeoJSON, como [[lat, lon], …]; null si no es un área. */
export function outerRing(geojson) {
  let rings = [];
  if (geojson?.type === "Polygon") rings = [geojson.coordinates[0]];
  else if (geojson?.type === "MultiPolygon") rings = geojson.coordinates.map((polygon) => polygon[0]);
  const candidates = rings
    .filter((ring) => Array.isArray(ring) && ring.length >= 4)
    .map((ring) => ring.slice(0, -1).map(([lon, lat]) => [round(lat, 7), round(lon, 7)]))
    .filter((ring) => ring.length >= 3 && ring.length <= MAX_POINTS);
  if (!candidates.length) return null;
  return candidates.reduce((best, ring) => (Geo.area(ring) > Geo.area(best) ? ring : best));
}
