// El informe de la misión: junta en un solo JSON todo lo que sale en el papel (resumen, mapa,
// componentes, alturas, puntos de control, revisión y lo volado). Sin pantalla ni red: igual que
// MissionReport.kt de la app, y report-view.js lo convierte en páginas en los dos lados. Los números
// son los mismos que ya enseña el planificador.
import {
  COMMAND_TYPES, CorridorPlanner, Exclusions, FACADE_PATTERNS, FlightCompare, FlightPreview, Geo, MAP_PATTERNS, MapPlanner,
  ORBIT_HEADINGS, PANO_TYPES, PHOTO_FORMATS, PHOTO_TYPES, PlanPlanner, RoofAltitude, RouteCheck, Scene3d, Sun, TerrainFollow, TerrainMissingError,
  VIDEO_RESOLUTIONS, WaypointRuns, Weather, ZonePlanner, cameraFor, captureInterval, compass, componentName, droneOf, formatDuration,
  highestAltitude, isKnown, lowestAltitude, neverFlies, num, photoSizeLabel, projection, targetOf, transitPath, typeName, zoneHeights,
} from "./planner.js?v=20261229e";
import { FaaCeiling } from "./faa.js?v=20261229e";
import { GroundControl } from "./ground-control.js?v=20261229e";

const KMH = 3.6;
const MB = 1e6;
/** Las coordenadas van con 7 decimales (un centímetro). */
const degrees = (value) => Math.round(value * 1e7) / 1e7;
const place = ([lat, lon]) => [degrees(lat), degrees(lon)];
const labelOf = (choices, key) => choices.find(([k]) => k === key)?.[1] ?? "";
const lengthText = (meters) => (meters >= 1000 ? `${num(meters / 1000, 2)} km` : `${num(meters)} m`);
const speedKmh = (metersPerSecond) => `${num(metersPerSecond * KMH, 1)} km/h`;
const trimmed = (value) => num(value, value % 1 ? 1 : 0);
/** Con palabras: "NO" de noroeste se lee como un no. */
const TOWARDS = { N: "norte", NE: "noreste", E: "este", SE: "sureste", S: "sur", SO: "suroeste", O: "oeste", NO: "noroeste" };
const towards = (heading) => `Al ${TOWARDS[compass(heading)]}`;
/** Hacia dónde mira mientras vuela, dicho para quien no usa la app. */
const FACING = { forward: "Hacia adelante", left: "A la izquierda", right: "A la derecha" };
const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);
const plural = (n, one, many) => `${num(n)} ${n === 1 ? one : many}`;

export const MissionReport = {
  /** Lo que ocupa una foto en la tarjeta (bytes por píxel), por lo alto. */
  JPEG_BYTES: 0.5,
  RAW_BYTES: 2,
  /** El video, a lo más que graban estos drones: 150 megabits por segundo. */
  VIDEO_BYTES: (150 * MB) / 8,
  /** De cada batería se usan tres cuartas partes, para volver con margen (como al volar la misión). */
  BATTERY_USE: 0.75,
  /** Puntos de la gráfica de altura. */
  SAMPLES: 480,
  /** La ruta volada se dibuja con esto como mucho. */
  TRACK: 1500,
  /** Celdas por lado para no contar dos veces lo que cubren dos mapas. */
  GRID: 240,

  /**
   * El informe de `plan`. `extras`, todo opcional: `now` (ms), `terrain` ({elevation(punto)}),
   * `faaTile` (baldosa → la cuadrícula bajada o null), `hours` (el pronóstico) y `when` (la hora para
   * la que se mira el sol y el tiempo), y `flown` ({at, seconds, photos, planned, result, samples}),
   * lo que se sabe del vuelo que ya se hizo. Lo que falta sale como null o como "no se pudo revisar".
   */
  of(plan, extras = {}) {
    const now = extras.now ?? Date.now();
    const when = extras.when ?? now;
    const result = PlanPlanner.plan(plan);
    const timeline = FlightPreview.timeline(plan);
    const ref = reference(extras.terrain, timeline.takeoff);
    return {
      name: plan.name,
      folder: plan.folder ?? null,
      drone: droneOf(plan.drone).label,
      at: now,
      summary: summaryOf(plan, result, timeline),
      map: mapOf(plan, result, timeline),
      // Los puntos de control van aparte, en su tabla.
      components: result.items.filter(({ component }) => component.enabled && component.type !== "gcp").map((item) => ({
        number: item.number,
        name: componentName(item.component),
        type: typeName(item.component),
        flies: !!item.result,
        rows: rowsOf(item.component, item.result),
      })),
      profile: profileOf(plan, timeline, ref),
      control: plan.components.filter((c) => c.type === "gcp" && c.enabled).flatMap((c) => c.points).map((p) => ({
        name: p.name,
        position: place(p.position),
        elevation: p.elevation ?? null,
        check: !!p.check,
        target: p.target ?? null,
      })),
      checks: checksOf(plan, result, timeline, ref, extras, now, when),
      sun: sunOf(timeline, when),
      flown: flownOf(timeline, extras.flown ?? null),
    };
  },
};

/** El suelo con el despegue como altura 0, o null si no se sabe el del despegue. */
function reference(terrain, takeoff) {
  if (!terrain || !takeoff) return null;
  const base = terrain.elevation(takeoff);
  return base === null || base === undefined ? null : TerrainFollow.reference(terrain, base);
}

// ---- El resumen ----

function summaryOf(plan, result, timeline) {
  const flying = result.items.filter(({ component, result: route }) => component.enabled && route);
  const { batteryMinutes } = droneOf(plan.drone);
  const usable = batteryMinutes * MissionReport.BATTERY_USE;
  const recorded = timeline.videos.reduce((sum, { t0, t1 }) => sum + (t1 - t0), 0);
  const follows = flying.filter(({ component }) => TerrainFollow.follows(component)).length;
  return {
    seconds: result.durationSeconds,
    batteries: flying.length ? Math.max(1, Math.ceil(result.durationSeconds / 60 / usable)) : 0,
    batteryMinutes: usable,
    meters: result.lengthMeters,
    photos: result.photoCount,
    recorded,
    bytes: flying.reduce((sum, { component, result: route }) => sum + route.photoCount * photoBytes(component), 0) + recorded * MissionReport.VIDEO_BYTES,
    hectares: hectaresOf(flying),
    altitude: flying.length
      ? {
          low: Math.min(...flying.map(({ component }) => lowestAltitude(component))),
          high: Math.max(...flying.map(({ component }) => highestAltitude(component))),
          // Sobre el despegue, sobre el suelo de cada punto, o unos componentes de una forma y otros de otra.
          from: follows === 0 ? "takeoff" : follows === flying.length ? "ground" : "both",
        }
      : null,
    gsd: range(flying.filter(({ component }) => component.captureMode !== "none").map(({ result: route }) => route.gsdCmPerPx).filter((v) => v !== undefined)),
    overlap: overlapOf(flying),
  };
}

const range = (values) => (values.length ? [Math.min(...values), Math.max(...values)] : null);

function photoBytes(c) {
  const camera = cameraFor(c);
  const each = { raw: MissionReport.RAW_BYTES, jpeg_raw: MissionReport.JPEG_BYTES + MissionReport.RAW_BYTES }[c.photoFormat] ?? MissionReport.JPEG_BYTES;
  return camera.imageWidthPx * camera.imageHeightPx * each;
}

/** El traslape de una foto con la siguiente y de una línea con la de al lado: [adelante, a los lados]. */
function mapOverlap(c, route) {
  if (c.type === "corridor" || c.spacing !== "distance") return [c.frontOverlap, c.sideOverlap];
  const [side, front] = MapPlanner.flownOverlap(c, route);
  return [Math.max(0, front), Math.max(0, side)];
}

/** {kind: "ground" (mapas y corredores) o "facade", front, side} de lo menos a lo más; null sin fotos con traslape. */
function overlapOf(flying) {
  const shot = flying.filter(({ component }) => component.captureMode === "photo");
  const ground = shot.filter(({ component }) => component.type === "map" || component.type === "corridor").map(({ component, result: route }) => mapOverlap(component, route));
  if (ground.length) return { kind: "ground", front: range(ground.map((o) => o[0])), side: range(ground.map((o) => o[1])) };
  const walls = shot.map(({ component }) => component).filter((c) => c.type === "facade" && c.spacing !== "distance");
  if (walls.length) return { kind: "facade", front: range(walls.map((c) => c.verticalOverlap)), side: range(walls.map((c) => c.horizontalOverlap)) };
  return null;
}

/** Las hectáreas que cubren los mapas y los corredores; lo que cubren dos cuenta una sola vez. */
function hectaresOf(flying) {
  const areas = [];
  for (const { component: c } of flying) {
    if (c.captureMode === "none") continue;
    if (c.type === "map") areas.push({ square: Exclusions.freeArea(c), outline: c.boundary, holes: Exclusions.of(c).map((zone) => ZonePlanner.outline(zone)) });
    else if (c.type === "corridor") {
      const outline = CorridorPlanner.outline(c);
      if (outline.length >= 3) areas.push({ square: Geo.area(outline), outline, holes: [] });
    }
  }
  if (!areas.length) return null;
  const total = areas.reduce((sum, area) => sum + area.square, 0);
  return (total * (areas.length > 1 ? onceShare(areas) : 1)) / 10000;
}

/** Qué parte de la suma de las áreas queda al contar una sola vez lo que se encima, mirando una cuadrícula. */
function onceShare(areas) {
  const pr = projection(Geo.centroid(areas.flatMap((area) => area.outline)));
  const local = areas.map(({ outline, holes }) => ({ outline: outline.map((p) => pr.toLocal(p)), holes: holes.map((hole) => hole.map((p) => pr.toLocal(p))) }));
  const all = local.flatMap((area) => area.outline);
  const west = Math.min(...all.map((v) => v.x));
  const south = Math.min(...all.map((v) => v.y));
  const step = Math.max(Math.max(...all.map((v) => v.x)) - west, Math.max(...all.map((v) => v.y)) - south) / MissionReport.GRID;
  let once = 0;
  let every = 0;
  for (let row = 0; row < MissionReport.GRID; row++) {
    for (let col = 0; col < MissionReport.GRID; col++) {
      const x = west + (col + 0.5) * step;
      const y = south + (row + 0.5) * step;
      const count = local.filter(({ outline, holes }) => inside(outline, x, y) && !holes.some((hole) => inside(hole, x, y))).length;
      every += count;
      if (count) once++;
    }
  }
  return every ? once / every : 1;
}

function inside(polygon, x, y) {
  let result = false;
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i];
    const b = polygon[(i + 1) % polygon.length];
    if (a.y > y !== b.y > y && x < a.x + ((b.x - a.x) * (y - a.y)) / (b.y - a.y)) result = !result;
  }
  return result;
}

// ---- El mapa ----

function mapOf(plan, result, timeline) {
  const scene = Scene3d.of(plan, timeline);
  // Las zonas salen en el orden de los componentes: así cada una lleva el número de su tabla.
  const zones = result.items.filter(({ component: c }) => c.type === "zone" && c.enabled && ZonePlanner.outline(c).length >= 3).map(({ number }) => number);
  let zone = 0;
  const shapes = scene.shapes.map((shape) => {
    if (shape.type === "pole") return { type: "target", points: [place(shape.position)] };
    const points = shape.points.map(place);
    if (shape.type === "zone") return { type: "zone", points, number: zones[zone++] };
    if (shape.type === "gcp") return { type: "gcp", points, names: shape.names, checks: shape.checks };
    if (shape.type === "wall") return { type: "wall", points, closed: shape.closed };
    return { type: shape.type, points };
  });
  return {
    takeoff: result.takeoff ? place(result.takeoff) : null,
    // Lo que toma cada componente, en orden, y aparte los tránsitos del despegue, entre ellos y de regreso.
    routes: result.items.filter(({ component, result: route }) => component.enabled && route).map(({ number, result: route }) => ({ number, points: route.path.map(place) })),
    transits: result.transits.map((transit) => transitPath(transit).map(place)),
    shapes,
    labels: scene.labels.map(({ text, position }) => ({ text, position: place(position) })),
  };
}

// ---- Una tabla por componente ----

/** "Hacia abajo", "Al horizonte" o "45° hacia abajo". */
function cameraText(pitch) {
  if (pitch === -90) return "Hacia abajo";
  if (pitch === 0) return "Al horizonte";
  return `${num(Math.abs(pitch))}° hacia ${pitch < 0 ? "abajo" : "arriba"}`;
}

function heightText(c, from, to) {
  const meters = (less) => `${from === to ? num(from - less) : `${num(from - less)} a ${num(to - less)}`} m sobre el`;
  if (TerrainFollow.follows(c)) return `${meters(0)} suelo`;
  const roof = RoofAltitude.of(c);
  return `${roof === null ? "" : `${meters(roof)} techo, `}${meters(0)} despegue`;
}
const routeText = (route) => (route.lengthMeters >= 1 ? `${formatDuration(route.durationSeconds)}, ${lengthText(route.lengthMeters)}` : formatDuration(route.durationSeconds));

/** Si el componente graba video en algún momento. */
const records = (c) =>
  c.captureMode === "video" ||
  // Con fotos mientras vuela (también en un hyperlapse) los puntos no graban.
  (c.type === "waypoints" && c.captureMode !== "photo" && c.points.some((p) => p.action === "videoStart")) ||
  (c.type === "commands" && c.commands.some((command) => command.type === "videoStart"));

/** "120 fotos de 48 MP, JPEG + RAW", "Video 4K a 30 cuadros por segundo" o "Sin fotos ni video". */
function captureText(c, route) {
  const parts = [];
  if (route.photoCount > 0) {
    const type = c.photoType && c.photoType !== "single" ? `, ${labelOf(PHOTO_TYPES, c.photoType)}` : "";
    const format = c.photoFormat ? `, ${labelOf(PHOTO_FORMATS, c.photoFormat)}` : "";
    parts.push(`${plural(route.photoCount, "foto", "fotos")} de ${photoSizeLabel(c.drone, c.photoSize)}${type}${format}`);
  }
  if (records(c)) {
    const size = c.videoResolution ? ` ${labelOf(VIDEO_RESOLUTIONS, c.videoResolution)}` : "";
    const rate = c.frameRate ? ` a ${num(c.frameRate)} cuadros por segundo` : "";
    parts.push(`${parts.length ? "video" : "Video"}${size}${rate}`);
  }
  return parts.length ? parts.join(" y ") : "Sin fotos ni video";
}

/** Los ajustes que importan de un componente: [[qué, cuánto]]. */
function rowsOf(c, route) {
  if (!isKnown(c)) return [["Ruta", "No se vuela con esta versión"]];
  if (c.type === "zone") {
    const rows = [["Alturas", capital(zoneHeights(c))]];
    if (!ZonePlanner.hasShape(c)) rows.push(["Área", "Sin terminar"]);
    else if (c.shape === "circle") rows.push(["Radio", `${num(Geo.distance(c.boundary[0], c.boundary[1]))} m`]);
    else rows.push(["Área", `${num(Geo.area(c.boundary) / 10000, 2)} ha`]);
    return [...rows, ["Ruta", "El dron no entra aquí"]];
  }
  if (!route) return [["Ruta", "Sin terminar: no se vuela"]];

  const rows = [];
  const add = (label, text) => rows.push([label, text]);
  if (c.type === "map") {
    const holes = Exclusions.own(c).length;
    add("Área", `${num(route.areaHectares, 2)} ha${holes ? `, sin contar ${plural(holes, "zona excluida", "zonas excluidas")}` : ""}`);
    add("Altura", heightText(c, c.altitude, c.altitude));
    add("Patrón", `${labelOf(MAP_PATTERNS, c.pattern) || "Normal"}, líneas cada ${num(route.lineSpacing, 1)} m`);
  } else if (c.type === "corridor") {
    add("Franja", `${lengthText(route.centerMeters)} de largo${c.width > 0 ? ` y ${num(c.width)} m de ancho` : ""}`);
    add("Altura", heightText(c, c.altitude, c.altitude));
    add("Patrón", `${plural(route.passes.length, "pasada", "pasadas")}${route.passes.length > 1 ? ` cada ${num(route.lineSpacing, 1)} m` : ""}`);
  } else if (c.type === "facade") {
    add("Altura", heightText(c, c.altitude, c.finalAltitude));
    add("Distancia", `A ${num(c.distance)} m de la pared`);
    add("Patrón", `${labelOf(FACADE_PATTERNS, c.pattern)}: ${plural(route.columns, "columna", "columnas")} y ${plural(route.rows, "fila", "filas")}`);
  } else if (c.type === "orbit") {
    add("Altura", heightText(c, c.altitude, c.finalAltitude ?? c.altitude));
    const last = c.finalRadius ?? c.radius;
    add("Radio", `${last === c.radius ? num(c.radius) : `${num(c.radius)} a ${num(last)}`} m`);
    add("Giro", `${num(c.rotations * 360)}° en sentido ${c.clockwise ? "horario" : "antihorario"}`);
    add("El dron mira", c.heading === "custom" ? towards(c.headingAngle) : labelOf(ORBIT_HEADINGS, c.heading).replace("Mirando al", "Al"));
  } else if (c.type === "waypoints") {
    add("Altura", heightText(c, lowestAltitude(c), highestAltitude(c)));
    add("Puntos", `${num(c.points.length)}${c.points.some((_, i) => WaypointRuns.passes(c, i)) ? ", pasando en curva" : ""}`);
    add("El dron mira", targetOf(c) ? "A un punto" : FACING[c.heading] ?? FACING.forward);
  } else if (c.type === "photo") {
    add("Altura", heightText(c, c.altitude, c.altitude));
    add("El dron mira", towards(c.heading));
  } else if (c.type === "pano") {
    add("Altura", heightText(c, c.altitude, c.altitude));
    add("Tipo", labelOf(PANO_TYPES, c.panoType));
  } else if (c.type === "commands") {
    add("Altura", heightText(c, lowestAltitude(c), highestAltitude(c)));
    add("Pasos", c.commands.map(commandText).join(", ") || "Ninguno");
  }

  if (c.type === "map" || c.type === "corridor") {
    if (c.type === "map" && c.heading !== "forward") add("El dron mira", c.heading === "custom" ? `A ${num(c.headingAngle)}° ${c.headingReference === "path" ? "de la ruta" : "del norte"}` : FACING[c.heading] ?? FACING.forward);
    if (c.captureMode === "photo") {
      const [front, side] = mapOverlap(c, route);
      add("Traslape", `${num(front)} % adelante y ${num(side)} % a los lados`);
    }
    if (c.captureMode !== "none") add("Detalle", `${num(route.gsdCmPerPx, 2)} cm por píxel`);
    add("Cámara", c.type === "map" && c.pattern === "oblique" ? `${cameraText(c.gimbalPitch)}, y a los lados ${cameraText(c.obliquePitch).toLowerCase()}` : cameraText(c.gimbalPitch));
  } else if (c.type === "facade") {
    if (c.captureMode === "photo") {
      add("Traslape", c.spacing === "distance" ? `Fotos cada ${num(c.horizontalDistance, 1)} × ${num(c.verticalDistance, 1)} m` : `${num(c.verticalOverlap)} % vertical y ${num(c.horizontalOverlap)} % horizontal`);
    }
    if (c.captureMode !== "none") add("Detalle", `${num(route.gsdCmPerPx, 2)} cm por píxel`);
    add("Cámara", c.gimbalPitch === 0 ? "De frente a la pared" : cameraText(c.gimbalPitch));
  } else if (c.type === "orbit") add("Cámara", c.poiAltitude !== null && c.poiAltitude !== undefined ? "Apunta al centro" : cameraText(c.gimbalPitch));
  else if (c.type === "waypoints" || c.type === "photo") {
    add("Cámara", c.type === "waypoints" && targetOf(c) && c.poiAltitude !== null && c.poiAltitude !== undefined ? "Apunta al mismo punto" : cameraText(c.gimbalPitch));
  }
  const every = (c.type === "orbit" || c.type === "waypoints") && c.captureMode === "photo" ? `, una cada ${trimmed(captureInterval(c))} s` : "";
  add("Captura", captureText(c, route) + every);
  const speed = { map: route.speed, corridor: route.speed, orbit: c.speed, waypoints: c.speed, facade: c.speed }[c.type];
  if (speed !== undefined) add("Velocidad", speedKmh(speed));
  add("Recorrido", routeText(route));
  return rows;
}

/** "Esperar 5 s", "Girar 90°" o "Tomar foto". */
function commandText({ type, value }) {
  const [, label, unit] = COMMAND_TYPES.find(([key]) => key === type) ?? [];
  if (!label) return "";
  return unit ? `${label} ${trimmed(value)}${unit === "°" ? "" : " "}${unit}` : label;
}

// ---- La altura durante el vuelo ----

/**
 * {seconds, from, samples: [[segundos, altura, suelo]], marks: [[segundos, número]]}. Las alturas son
 * sobre el despegue ("takeoff"); si toda la misión sigue el terreno y no se sabe el suelo, sobre el
 * suelo de cada punto ("ground"). null donde no se sabe: la vista lo une con una raya punteada.
 */
function profileOf(plan, timeline, ref) {
  if (!timeline.segments.length) return null;
  const terrainPlan = TerrainFollow.needed(plan);
  const parts = timeline.segments.filter((s) => s.kind !== "transit" && s.component);
  const overGround = !ref && parts.length > 0 && parts.every((s) => TerrainFollow.follows(s.component));
  const ground = (position) => {
    if (!ref) return null;
    const elevation = ref.terrain.elevation(position);
    return elevation === null || elevation === undefined ? null : elevation - ref.takeoffGround;
  };
  const samples = [];
  for (let k = 0; k <= MissionReport.SAMPLES; k++) {
    const time = (timeline.duration * k) / MissionReport.SAMPLES;
    const state = FlightPreview.at(timeline, time);
    const under = ground(state.position);
    let altitude = state.altitude;
    if (state.kind === "transit") {
      // Siguiendo el terreno, el piloto automático decide en el aire a qué altura va de uno a otro.
      if (terrainPlan) altitude = null;
    } else if (state.component && TerrainFollow.follows(state.component)) altitude = overGround ? altitude : under === null ? null : altitude + under;
    samples.push([time, altitude, under]);
  }
  const marks = [];
  const numbers = new Map(plan.components.map((c, i) => [c.id, i + 1]));
  for (const segment of parts) {
    const number = numbers.get(segment.component.id);
    if (marks.at(-1)?.[1] !== number) marks.push([segment.t0, number]);
  }
  return { seconds: timeline.duration, from: overGround ? "ground" : "takeoff", samples, marks };
}

// ---- La revisión antes de volar ----

/**
 * [{topic, level, text}]: "ok" lo que está bien, "warn" lo que hay que mirar, "bad" lo que no se debe
 * volar así, "block" lo que no deja volar y "unknown" lo que no se pudo revisar.
 */
function checksOf(plan, result, timeline, ref, extras, now, when) {
  const list = [];
  const add = (topic, issues) => {
    for (const { level, text } of issues) list.push({ topic, level: level !== "ok" && text.startsWith("No se pudo") ? "unknown" : level, text });
  };
  const route = [];
  if (!result.flown) route.push({ level: "block", text: "La misión todavía no tiene una ruta que volar" });
  for (const { component: c, number, result: path } of result.items) {
    if (!c.enabled || neverFlies(c)) continue;
    const name = `${componentName(c)} ${number}`;
    // Los que tapan enteros sus zonas excluidas ya se dicen aparte.
    if (!isKnown(c)) route.push({ level: "warn", text: `${name} no se vuela con esta versión` });
    else if (!path && !Exclusions.covered(result).some((it) => it.number === number)) route.push({ level: "warn", text: `${name} está sin terminar y no se vuela` });
    else if (path?.tooLarge) route.push({ level: "block", text: `${name} es demasiado grande para un vuelo` });
  }
  route.push(...Exclusions.warnings(result).map(({ message }) => ({ level: "warn", text: message })));
  add("Ruta", route);

  const zones = ZonePlanner.active(plan);
  const violations = ZonePlanner.violations(plan, result);
  add("Zonas", violations.length ? violations.map(({ message }) => ({ level: "block", text: message })) : zones.length && result.flown ? [{ level: "ok", text: "La ruta no entra en las zonas restringidas" }] : []);
  if (!result.flown || !timeline.takeoff) return list;

  let terrain = [{ level: "unknown", text: "No se pudo revisar la altura sobre el suelo: faltan los datos del terreno de esta zona" }];
  if (ref) {
    try {
      terrain = RouteCheck.issues(RouteCheck.check(plan, timeline, ref));
    } catch (error) {
      if (!(error instanceof TerrainMissingError)) throw error;
    }
  }
  add("Terreno", terrain);
  add("FAA", FaaCeiling.issues(FaaCeiling.check(plan, timeline, ref, extras.faaTile ?? (() => null)), now));
  add("Puntos de control", GroundControl.review(plan).warnings.map((text) => ({ level: "warn", text })));
  if (Sun.phase(Sun.times(when, timeline.takeoff), when) !== "day") add("Luz", [{ level: "warn", text: "A esa hora no hay luz de día: la FAA pide una luz anticolisión visible a 3 millas" }]);
  const hour = Weather.hourAt(extras.hours ?? [], when);
  add("Tiempo", hour ? Weather.issues(hour, Math.round(Weather.altitudeOf(timeline)), plan.drone) : [{ level: "unknown", text: "No se pudo ver el pronóstico: míralo antes de salir" }]);
  return list;
}

/** El sol del día en el despegue: {at, sunrise, sunset, golden, dusk} en ms; null sin despegue. */
function sunOf(timeline, when) {
  if (!timeline.takeoff) return null;
  const { sunrise, sunset, goldenEvening, dusk } = Sun.times(when, timeline.takeoff);
  const ms = (value) => (value === null ? null : Math.round(value));
  return { at: when, sunrise: ms(sunrise), sunset: ms(sunset), golden: ms(goldenEvening), dusk: ms(dusk) };
}

// ---- Lo volado ----

function flownOf(timeline, flown) {
  if (!flown) return null;
  const planned = flown.planned ?? timeline.photoCount;
  const taken = flown.photos ?? null;
  const compared = flown.samples?.length ? FlightCompare.compare(timeline, flown.samples) : null;
  const seconds = flown.seconds ?? compared?.flownSeconds ?? null;
  if (seconds === null && taken === null && !compared) return null;
  const track = compared?.track ?? [];
  const step = Math.max(1, Math.ceil(track.length / MissionReport.TRACK));
  return {
    at: flown.at ?? null,
    seconds,
    photos: taken,
    planned,
    result: flown.result ?? null,
    lines: compared ? FlightCompare.lines(compared, taken === null ? null : { taken, planned }) : [],
    missed: (compared?.missed ?? []).map((path) => path.map(place)),
    // [latitud, longitud, qué tan cerca pasó de la ruta]
    track: track.filter((_, i) => i % step === 0 || i === track.length - 1).map(({ position, offset }) => [...place(position), FlightCompare.band(offset)]),
  };
}
