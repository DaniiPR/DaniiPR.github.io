// Planificador de misiones para el DJI Mini 4 Pro: la versión de PC del editor de la app Mini4Pro.
// Una misión es un plan con componentes en fila (mapas, corredores, órbitas, waypoints, fotos y panorámicas),
// como en Dronelink. Se guardan en este navegador y, si hay token, en GitHub para que las lea el teléfono.
import {
  CAPTURE_MODES,
  CAPTURE_PRIORITIES,
  COLOR_PROFILES,
  COMMAND_TYPES,
  EV_VALUES,
  EXPOSURE_MODES,
  FACADE_FACES,
  FACADE_PATTERNS,
  FACADE_SIDES,
  FINISH_ACTIONS,
  FOCUS_MODES,
  FRAME_RATES,
  HEADING_REFERENCES,
  Hyperlapse,
  ISO_VALUES,
  MAP_HEADINGS,
  TRAVEL_HEADINGS,
  MAP_PATTERNS,
  ORBIT_HEADINGS,
  PANO_DESCRIPTIONS,
  PANO_TYPES,
  PHOTO_FORMATS,
  PHOTO_RATIOS,
  PHOTO_SIZES,
  PHOTO_TYPES,
  DEFAULT_DRONE,
  DRONES,
  SHUTTER_VALUES,
  SPACING_MODES,
  VIDEO_RESOLUTIONS,
  WAYPOINT_ACTIONS,
  WHITE_BALANCES,
  ZONE_SHAPES,
  CorridorPlanner,
  FacadePlanner,
  Geo,
  LENS_DEGREES,
  LOCALE,
  MapPlanner,
  OrbitPlanner,
  PanoPlan,
  PhotoPace,
  PhotoPoints,
  PlanPlanner,
  ZonePlanner,
  anchorOf,
  cameraFor,
  captureInterval,
  RoofAltitude,
  captureDistance,
  MissionSplit,
  minPhotoInterval,
  droneOf,
  droneName,
  hasPhotoSizes,
  photoSizeLabel,
  setPlanDrone,
  switchedInterval,
  commandAltitudes,
  commandsCaptureMode,
  compass,
  componentName,
  componentSummary,
  copyComponent,
  duplicatePlan,
  endAltitude,
  formatDuration,
  hasGeometry,
  isKnown,
  neverFlies,
  newCommand,
  newCommandsComponent,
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
  normalizePlan,
  num,
  importKml as readKmlText,
  importDronelink,
  exportDronelink,
  dronelinkFileName,
  FlightActions,
  FlightPreview,
  Scene3d,
  MissionParts,
  exportKml,
  planPoints,
  componentPoints,
  projection,
  startAltitude,
  summary,
  takeoffOf,
  transitPath,
  typeName,
  waypointHeading,
  WaypointRuns,
  WaypointTexts,
  targetOf,
  zoneHeights,
  TerrainFollow,
  MotionTimes,
  RouteCheck,
  Sun,
  Weather,
  TerrainMissingError,
  FlightCompare,
  parseFlightLog,
  HemisphereScan,
  PlanTransform,
  exportGpx,
  exportGeoJson,
  importGpx,
  importLitchiCsv,
  PhotoCoverage,
} from "./planner.js?v=20261229e";
import { editedAt, foldersOf, moveToFolder, stampAfter } from "./folders.js?v=20261226a";
import { createFolders, createTemplates } from "./library.js?v=20261229e";
import { GitHubSync, TOKEN_HELP_URL, adoptState, readState, restored, syncAll } from "./sync.js?v=20261231b";
import { syncTemplates } from "./templates.js?v=20261229e";
import { createTimeline } from "./timeline.js?v=20261229e";
import { createExclusionEditor, exclusionLayers } from "./exclusions-ui.js?v=20261229e";
import { ensureTerrain, terrain, terrainLoading } from "./terrain.js?v=20261229e";
import { FaaCeiling, FaaTiles } from "./faa.js?v=20261229e";
import { createFaaSource } from "./faa-source.js?v=20261229e";
import { createFaaLayer } from "./faa-layer.js?v=20261229e";
import { createControlPoints } from "./control-points.js?v=20261229e";
import { createRoofJob } from "./roof-ui.js?v=20261231t";
import { keepOffline } from "./keep.js?v=20261229e";

const $ = (id) => document.getElementById(id);
const STATE_KEY = "mini4pro.state.v1";
/** Lo guardado que no se pudo leer, tal cual, por si hace falta rescatar una misión. */
const DAMAGED_KEY = "mini4pro.state.danado";
const TOKEN_KEY = "mini4pro.githubToken";
const LABELS_KEY = "mini4pro.labels";
const BASE_KEY = "mini4pro.baseLayer";
/** El último dron elegido en una misión: las nuevas son para él. */
const DRONE_KEY = "mini4pro.drone";
const lastDrone = () => droneOf(storage.get(DRONE_KEY) || DEFAULT_DRONE).key;
const DEFAULT_VIEW = { center: [18.2, -66.45], zoom: 9 };
const ACCENT = "#2f9bff";
/** Las zonas restringidas y lo que entra en ellas. */
const DANGER = "#ff453a";
/** Más líneas que esto es un área demasiado grande para un vuelo; no se dibuja la ruta. */
const MAX_LEGS = MapPlanner.MAX_LEGS;
/** Las velocidades se guardan en m/s y se muestran en km/h, como en Dronelink. */
const KMH = 3.6;
/** Largo en pantalla del abanico de la cámara del punto abierto, y distancia de su flecha. */
const CONE_PX = 60;

const storage = {
  get(key) {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key, value) {
    try {
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
      return true;
    } catch {
      // Sin almacenamiento (ventana privada) o sin espacio: la página sigue funcionando, solo no recuerda nada.
      return false;
    }
  },
};

/** Los límites de altura de la FAA, para la revisión y la capa del mapa. */
const faaSource = createFaaSource({ storage });

// ---------- Estado ----------

/** missions: planes por id · shas: versión sincronizada · dirty: por subir · deleted: por borrar en GitHub */
const state = (() => {
  const { state: saved, damaged } = readState(storage.get(STATE_KEY));
  // Lo que no se pudo leer se aparta entero, para no guardar encima.
  if (damaged) storage.set(DAMAGED_KEY, damaged);
  return saved;
})();

let storageFull = false;
function persist() {
  const saved = storage.set(STATE_KEY, JSON.stringify(state));
  // Se avisa una vez: al cerrar la página se perdería lo que no esté en GitHub.
  if (!saved && !storageFull) toast(`Este navegador no pudo guardar tus misiones (sin espacio o sin permiso). ${token ? "Se guardan solo en GitHub" : "Conecta el teléfono o exporta la misión para no perderla"}`, true);
  storageFull = !saved;
}
let token = storage.get(TOKEN_KEY) || "";

/** Plan abierto en el editor (una copia); null en la lista. */
let current = null;
/** Componente abierto dentro del plan; null = la vista del plan. */
let selectedId = null;
/** Waypoint abierto del componente abierto; null = la lista de puntos. */
let selectedPoint = null;
/** Última ruta calculada del plan abierto (PlanPlanner.plan). */
let planResult = null;
/** Lo que de esa ruta entra en las zonas restringidas (ZonePlanner.violations). */
let zoneViolations = [];
let undoStack = [];
let redoStack = [];
const clone = (value) => structuredClone(value);
const round7 = (x) => Math.round(x * 1e7) / 1e7;
const toPoint = (latlng) => [round7(latlng.lat), round7(latlng.lng)];
const rad = (d) => (d * Math.PI) / 180;

const selected = () => current?.components.find((c) => c.id === selectedId) ?? null;
const selectedItem = () => planResult?.items.find((item) => item.component.id === selectedId) ?? null;
const TYPE_ICONS = {
  map: "grid",
  corridor: "corridor",
  orbit: "orbit",
  waypoints: "waypoints",
  photo: "camera",
  pano: "pano",
  facade: "facade",
  commands: "commands",
  zone: "zone",
  gcp: "gcp",
};
const COMMAND_ICONS = { wait: "pause", photo: "camera", videoStart: "video", videoStop: "stop", gimbal: "down", heading: "heading", altitude: "altitude", zoom: "search" };
const WAYPOINT_ICONS = { photo: "camera", hover: "pause", videoStart: "video", videoStop: "stop" };
const COMMAND_DETAILS = {
  wait: "Se queda quieto unos segundos",
  photo: "Una foto hacia donde mira",
  videoStart: "Empieza a grabar video",
  videoStop: "Deja de grabar",
  gimbal: "Sube o baja la cámara",
  heading: "Gira el dron hacia un rumbo",
  altitude: "Sube o baja sin moverse",
  zoom: "Acerca la imagen, de 1x a 4x",
};
const typeIcon = (component) => (component.type === "facade" && component.face !== "line" ? "inspection" : TYPE_ICONS[component.type] ?? "plan");
const isPointType = (component) => component?.type === "photo" || component?.type === "pano";

// ---------- Mapa ----------

const map = L.map("map", { zoomControl: false, maxZoom: 21, worldCopyJump: true, attributionControl: true });

/** Imágenes de Bing: los mosaicos se piden por "quadkey" en vez de z/x/y. */
const bingUrl = (z, x, y) => {
  let quadkey = "";
  for (let i = z; i > 0; i--) {
    const mask = 1 << (i - 1);
    quadkey += ((x & mask) ? 1 : 0) + ((y & mask) ? 2 : 0);
  }
  // Más cerca que 19 no hay en todos lados: con n=z, donde falta no llega nada en vez de un cartel.
  return `https://ecn.t${(x + y) % 4}.tiles.virtualearth.net/tiles/a${quadkey}.jpeg?g=14000${z > 19 ? "&n=z" : ""}`;
};
const BingLayer = L.TileLayer.extend({
  getTileUrl: ({ z, x, y }) => bingUrl(z, x, y),
});

const baseLayers = {
  esri: L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", {
    maxZoom: 21,
    maxNativeZoom: 19,
    attribution: "Imágenes © Esri, Maxar, Earthstar Geographics",
  }),
  bing: new BingLayer("", { maxZoom: 21, maxNativeZoom: 19, attribution: "Imágenes © Microsoft Bing" }),
};
const labels = L.tileLayer(
  "https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}",
  { maxZoom: 21, maxNativeZoom: 19 },
);
L.control.zoom({ position: "bottomright" }).addTo(map);
map.attributionControl.setPrefix(false);
// Lo que ve la cámara va debajo de las rutas.
map.createPane("cones").style.zIndex = 390;
map.getPane("cones").style.pointerEvents = "none";

const listLayer = L.layerGroup().addTo(map);
const shapeLayer = L.layerGroup();
const handleLayer = L.layerGroup();
// Los puntos de las fotos van sobre las rutas y debajo de los marcadores. Se dibujan en lienzos:
// un mapa grande puede tener miles. Las fotos ya tomadas en la vista previa van encima de las que faltan.
map.createPane("photoDots").style.zIndex = 440;
map.getPane("photoDots").style.pointerEvents = "none";
map.createPane("photos").style.zIndex = 450;
map.getPane("photos").style.pointerEvents = "none";
const photoRenderer = L.canvas({ padding: 0.3, pane: "photos" });
const PHOTO_COLOR = "#ffd60a";

/**
 * Los puntos de las fotos del editor, todos en un solo lienzo y sin una capa por foto: con miles de
 * fotos, un circleMarker por foto trababa los deslizadores.
 */
const PhotoDots = L.Canvas.extend({
  /** `dots`: [{ position, big, dim }]. */
  setDots(dots) {
    this._dots = dots;
    if (this._map) this._redraw();
  },

  _draw() {
    L.Canvas.prototype._draw.call(this);
    if (!this._dots?.length) return;
    // Un trazo por estilo: tenues debajo y, encima, los del componente abierto.
    const paths = new Map();
    const { min, max } = this._bounds;
    for (const dot of this._dots) {
      const radius = dot.big ? 4.5 : 3;
      const p = this._map.latLngToLayerPoint(dot.position);
      if (p.x < min.x - radius || p.y < min.y - radius || p.x > max.x + radius || p.y > max.y + radius) continue;
      const key = `${dot.dim ? 0 : 1}${dot.big ? 1 : 0}`;
      if (!paths.has(key)) paths.set(key, new Path2D());
      const path = paths.get(key);
      path.moveTo(p.x + radius, p.y);
      path.arc(p.x, p.y, radius, 0, Math.PI * 2);
    }
    const ctx = this._ctx;
    ctx.save();
    ctx.fillStyle = PHOTO_COLOR;
    ctx.strokeStyle = "#000";
    ctx.lineWidth = 1;
    for (const key of [...paths.keys()].sort()) {
      const dim = key[0] === "0";
      ctx.globalAlpha = dim ? 0.35 : 1;
      ctx.fill(paths.get(key));
      ctx.globalAlpha = dim ? 0.25 : 0.6;
      ctx.stroke(paths.get(key));
    }
    ctx.restore();
  },
});
const photoDots = new PhotoDots({ padding: 0.3, pane: "photoDots" });
// Se ven en cuanto se abre una misión, para ver cómo cambian mientras se ajustan los parámetros sin
// correr la vista previa. El botón de la cámara los esconde y eso se recuerda en este navegador.
const HIDE_PHOTOS_KEY = "mini4pro.hidePhotoMarkers";
/** Si se ven los puntos de las fotos. */
let photoMarkers = storage.get(HIDE_PHOTOS_KEY) !== "1";

/** Espacio que tapa el panel, para centrar la misión en la parte visible del mapa. */
/** Dónde terminan los paneles a la izquierda (el del plan y, al lado, el del componente). */
function panelsRight() {
  return Math.max(0, ...[...document.querySelectorAll(".panel")].filter((el) => el.getClientRects().length).map((el) => el.getBoundingClientRect().right));
}

function fitPadding() {
  const padding =
    window.innerWidth <= 760
      ? // En el teléfono la vista previa esconde el panel.
        { paddingTopLeft: [24, 72], paddingBottomRight: [24, document.body.classList.contains("previewing") ? 24 : window.innerHeight * 0.52 + 32] }
      : { paddingTopLeft: [panelsRight() + 48, 80], paddingBottomRight: [80, 60] };
  // Con la vista previa abierta, tampoco debajo de su barra.
  const bar = $("preview-bar");
  if (!bar.hidden) padding.paddingBottomRight[1] = Math.max(padding.paddingBottomRight[1], window.innerHeight - bar.getBoundingClientRect().top + 24);
  return padding;
}

function fitTo(points, maxZoom = 19) {
  if (points.length === 0) return;
  if (points.length === 1) {
    map.setView(points[0], Math.max(map.getZoom(), 17));
    return;
  }
  map.fitBounds(L.latLngBounds(points), { ...fitPadding(), maxZoom });
}

function divIcon(className, size, html = "") {
  return L.divIcon({ className: "", html: `<div class="${className}">${html}</div>`, iconSize: [size, size], iconAnchor: [size / 2, size / 2] });
}

function arrow(at, bearing) {
  return L.marker(at, {
    icon: L.divIcon({ className: "", html: `<div class="route-arrow" style="transform: rotate(${bearing}deg)"></div>`, iconSize: [14, 14], iconAnchor: [7, 7] }),
    interactive: false,
    keyboard: false,
  });
}

const PIN_PATH = "M14 1C6.8 1 1 6.7 1 13.9 1 23.6 14 35 14 35s13-11.4 13-21.1C27 6.7 21.2 1 14 1z";
const altitudeText = (meters) => `${num(meters)} m`;

/** Pin como los de Dronelink: azul con el número del componente, o azul oscuro (H) para el despegue. */
function pinIcon(kind, text, label) {
  return L.divIcon({
    className: "",
    html: `<div class="pin ${kind}"><span class="pin-halo"></span><svg viewBox="0 0 28 36"><path d="${PIN_PATH}" /></svg><span class="pin-text">${text}</span>${
      label ? `<span class="pin-label">${label}</span>` : ""
    }</div>`,
    iconSize: [28, 36],
    iconAnchor: [14, 36],
  });
}

function startPin(item, draggable = false) {
  const off = item.component.enabled ? "" : " off";
  return L.marker(item.result.path[0], {
    icon: pinIcon(`start${off}${draggable ? " draggable" : ""}`, String(item.number), altitudeText(startAltitude(RoofAltitude.over(item.component)))),
    draggable,
    interactive: draggable,
    keyboard: false,
    zIndexOffset: draggable ? 1500 : 400,
  });
}

function endMarker(item) {
  const label = altitudeText(endAltitude(RoofAltitude.over(item.component)));
  return L.marker(item.result.path.at(-1), {
    icon: L.divIcon({ className: "", html: `<div class="end-dot"></div><span class="end-label">${label}</span>`, iconSize: [12, 12], iconAnchor: [6, 6] }),
    interactive: false,
    keyboard: false,
    zIndexOffset: 300,
  });
}

/**
 * Abanico de lo que ve la cámara desde `at` hacia `heading` (0 = norte), de `span`° (360 = un
 * círculo) y `radius` px, del mismo tamaño con cualquier acercamiento.
 */
function viewCone(at, heading, span, radius, dim) {
  const r = radius - 1;
  let shape;
  if (span >= 359) {
    shape = `<circle cx="${radius}" cy="${radius}" r="${r}" />`;
  } else {
    const end = (bearing) => [radius + r * Math.sin(rad(bearing)), radius - r * Math.cos(rad(bearing))].map((v) => v.toFixed(1)).join(",");
    shape = `<path d="M${radius},${radius} L${end(heading - span / 2)} A${r},${r} 0 ${span > 180 ? 1 : 0} 1 ${end(heading + span / 2)} Z" />`;
  }
  const size = radius * 2;
  return L.marker(at, {
    icon: L.divIcon({
      className: "",
      html: `<svg class="view-cone${dim ? " dim" : ""}" style="width: ${size}px; height: ${size}px" viewBox="0 0 ${size} ${size}">${shape}</svg>`,
      iconSize: [size, size],
      iconAnchor: [radius, radius],
    }),
    pane: "cones",
    interactive: false,
    keyboard: false,
  });
}

/** Puntito de un waypoint o del punto de una foto, para tocarlo desde el plan o verlo en la lista. */
function dot(at, color, interactive, off) {
  return L.circleMarker(at, { radius: 4.5, color: "#fff", weight: 2, fillColor: off ? "#a7b0b8" : color, fillOpacity: 1, interactive });
}

/**
 * Área y ruta de un componente. Uno apagado (que no se vuela) va gris y punteado. Con `editing`
 * (el componente abierto) no lleva lo que el editor pone encima para arrastrarlo, y `focusPoint`
 * es el waypoint abierto, con su abanico grande.
 */
function drawComponent({ component, result }, { faded, dim, arrows, interactive, editing = false, focusPoint = null }) {
  const layers = [];
  const off = !component.enabled;
  const route = {
    color: off ? "#a7b0b8" : ACCENT,
    weight: faded || dim ? 2.5 : 3.5,
    opacity: faded ? 0.75 : dim ? 0.65 : 1,
    lineJoin: "round",
    dashArray: off ? "4 7" : null,
    interactive,
  };
  if (component.type === "map") {
    if (component.boundary.length >= 2) {
      layers.push(
        L.polygon(component.boundary, {
          color: "#ffffff",
          weight: dim ? 1.5 : 2.5,
          opacity: faded || dim ? 0.7 : 1,
          fillColor: "#ffffff",
          fillOpacity: faded || dim ? 0.08 : 0.16,
          interactive,
        }),
      );
    }
    layers.push(...exclusionLayers(component, { faded, dim, interactive }));
    // Un área enorme (marcada con el mapa muy alejado) no se dibuja: serían miles de líneas.
    if (result && result.legs.length <= MAX_LEGS) {
      layers.push(L.polyline(result.path, route));
      if (arrows) {
        for (const leg of result.legs) {
          const mid = [(leg.start[0] + leg.end[0]) / 2, (leg.start[1] + leg.end[1]) / 2];
          layers.push(arrow(mid, Geo.bearing(leg.start, leg.end)));
        }
      }
    }
  } else if (component.type === "corridor") {
    const outline = CorridorPlanner.outline(component);
    if (outline.length >= 3) {
      layers.push(
        L.polygon(outline, {
          color: "#ffffff",
          weight: dim ? 1.5 : 2.5,
          opacity: faded || dim ? 0.7 : 1,
          fillColor: "#ffffff",
          fillOpacity: faded || dim ? 0.08 : 0.16,
          interactive,
        }),
      );
    }
    // La línea del centro, punteada, para ver lo que se dibujó.
    if (component.path.length >= 2 && !faded) {
      layers.push(L.polyline(component.path, { color: "#ffffff", weight: 1.5, opacity: dim ? 0.6 : 0.9, dashArray: "5 5", interactive }));
    }
    if (result) {
      layers.push(L.polyline(result.path, route));
      if (arrows) {
        for (const pass of result.passes) {
          pass.slice(1).forEach((to, i) => {
            const from = pass[i];
            if (Geo.distance(from, to) > 15) layers.push(arrow([(from[0] + to[0]) / 2, (from[1] + to[1]) / 2], Geo.bearing(from, to)));
          });
        }
      }
    }
  } else if (component.type === "orbit" && result) {
    layers.push(L.polyline(result.path, route));
    if (arrows) {
      const step = Math.max(1, Math.round(result.path.length / (8 * component.rotations)));
      for (let i = step; i < result.path.length - 1; i += step) layers.push(arrow(result.path[i], Geo.bearing(result.path[i], result.path[i + 1])));
    }
    if (faded || dim) layers.push(L.circleMarker(component.center, { radius: 4, color: "#fff", weight: 2, fillColor: "#3ddc84", fillOpacity: 1, interactive }));
  } else if (component.type === "waypoints" && result) {
    if (!faded) {
      // Lo que ve la cámara en los puntos con foto o con rumbo propio, y en el abierto, más grande.
      component.points.forEach((point, i) => {
        const open = editing && i === focusPoint;
        if (open || targetOf(component) || point.action === "photo" || (point.heading !== null && point.heading !== undefined)) {
          layers.push(viewCone(point.position, waypointHeading(component, i), LENS_DEGREES, open ? CONE_PX : 24, dim));
        }
      });
    }
    // Simplificando menos la línea: las curvas se verían con esquinas.
    layers.push(L.polyline(result.path, { ...route, smoothFactor: 0.5 }));
    // En curva, la ruta no pasa justo por los puntos: se dibujan donde están.
    const points = component.points.map((p) => p.position);
    if (arrows) {
      points.slice(1).forEach((to, i) => {
        const from = points[i];
        if (Geo.distance(from, to) > 8) layers.push(arrow([(from[0] + to[0]) / 2, (from[1] + to[1]) / 2], Geo.bearing(from, to)));
      });
    }
    if (!editing) points.forEach((at) => layers.push(dot(at, ACCENT, interactive, off)));
    // El punto al que mira; en el componente abierto se arrastra (lo pone drawWaypointHandles).
    if (targetOf(component) && !editing && !faded) {
      layers.push(L.marker(targetOf(component), { icon: divIcon("look-at small", 22, '<svg><use href="#i-eye" /></svg>'), interactive, opacity: dim ? 0.7 : 1 }));
    }
  } else if (component.type === "facade") {
    // La cara: una pared gruesa (un lado) o la planta de la estructura.
    const shape = FacadePlanner.points(component);
    const outline = { color: "#ffffff", opacity: faded || dim ? 0.7 : 1, interactive };
    if (component.face === "line" && shape.length >= 2) {
      layers.push(L.polyline(shape, { ...outline, weight: dim ? 3 : 5, lineCap: "square", lineJoin: "miter" }));
    } else if (component.face !== "line" && shape.length >= 2) {
      layers.push(L.polygon(shape, { ...outline, weight: dim ? 1.5 : 2.5, fillColor: "#ffffff", fillOpacity: faded || dim ? 0.08 : 0.16 }));
    }
    if (result) {
      layers.push(L.polyline(result.path, route));
      // Hacia dónde mira la cámara en la primera parada.
      if (editing) layers.push(viewCone(result.stations[0].position, result.stations[0].heading, LENS_DEGREES, 30, dim));
      // Las columnas: donde se detiene a tomar las fotos.
      if (!faded) {
        const seen = new Set();
        for (const { position } of result.stations) {
          const key = position.join();
          if (!seen.has(key)) layers.push(dot(position, ACCENT, interactive, off));
          seen.add(key);
        }
      }
    }
  } else if (component.type === "zone") {
    // En rojo, por debajo de todo; apagada, punteada.
    const outline = ZonePlanner.outline(component);
    const zone = { color: DANGER, weight: dim ? 1.5 : 2.5, opacity: faded || dim ? 0.7 : 1, dashArray: off ? "4 7" : null, interactive };
    if (outline.length >= 3) layers.push(L.polygon(outline, { ...zone, fillColor: DANGER, fillOpacity: off ? 0.06 : faded || dim ? 0.14 : 0.24 }));
    else if (outline.length === 2) layers.push(L.polyline(outline, zone));
  } else if (component.type === "gcp") {
    if (!editing) layers.push(...controlPoints.markers(component, { faded, dim, interactive }));
  } else if (component.type === "commands" && component.position) {
    if (!editing) layers.push(dot(component.position, "#12b76a", interactive, off));
  } else if (isPointType(component) && component.position) {
    const span = component.type === "pano" ? PanoPlan.coverage(component.panoType) : LENS_DEGREES;
    // Más largo que el pin del componente, para que se vea por debajo de él.
    layers.push(viewCone(component.position, component.heading, span, editing ? CONE_PX : faded ? 18 : 34, dim || faded));
    if (!editing) layers.push(dot(component.position, "#12b76a", interactive, off));
  }
  return layers;
}

/**
 * Dibuja un plan: cada componente, los tránsitos entre ellos en blanco (despegue → componentes →
 * regreso), un pin con el número y la altura donde empieza cada uno y un punto rojo donde termina.
 * En el editor, el componente abierto va resaltado y los demás se pueden tocar para abrirlos.
 */
function drawPlan(plan, group, { faded = false, interactive = false, selectedId = null, editing = false, focusPoint = null, onSelect = null } = {}) {
  const result = PlanPlanner.plan(plan);
  const isZone = (item) => item.component.type === "zone";
  // Las zonas van debajo de los tránsitos, que pueden pasar rozándolas.
  result.items.filter(isZone).forEach(drawItem);
  for (const t of result.transits) {
    group.addLayer(
      L.polyline(transitPath(t), {
        color: "#ffffff",
        weight: faded ? 1.5 : 2,
        opacity: faded ? 0.55 : 0.9,
        dashArray: t.kind === "home" ? "6 6" : null,
        lineJoin: "round",
        interactive: false,
      }),
    );
  }
  result.items.filter((item) => !isZone(item)).forEach(drawItem);
  return result;

  function drawItem(item) {
    const isSelected = item.component.id === selectedId;
    const dim = selectedId !== null && !isSelected;
    const clickable = interactive || (Boolean(onSelect) && !isSelected);
    const layers = drawComponent(item, {
      faded,
      dim,
      arrows: editing && (selectedId === null || isSelected),
      interactive: clickable,
      editing: editing && isSelected,
      focusPoint: isSelected ? focusPoint : null,
    });
    for (const layer of layers) {
      if (onSelect && !isSelected) {
        layer.on("click", (event) => {
          L.DomEvent.stop(event);
          onSelect(item.component.id);
        });
      }
      group.addLayer(layer);
    }
    if (item.result && !faded && !(item.result.legs?.length > MAX_LEGS)) {
      // El pin del componente abierto se arrastra: lo pone drawHandles. Unos comandos sin punto no
      // tienen qué arrastrar: el pin dice dónde se hacen.
      const floating = item.component.type === "commands" && !item.component.position;
      if (!(editing && isSelected) || floating) group.addLayer(startPin(item));
      // Una órbita de vueltas completas termina donde empezó: basta con el pin.
      const closed = Geo.distance(item.result.path[0], item.result.path.at(-1)) < 5 && endAltitude(item.component) === startAltitude(item.component);
      // En los waypoints abiertos, el último punto ya dice su altura.
      const editingPoints = editing && isSelected && item.component.type === "waypoints";
      if (!closed && !editingPoints) group.addLayer(endMarker(item));
    }
  }
}

// ---------- Lista ----------

const relative = new Intl.RelativeTimeFormat(LOCALE, { numeric: "auto" });

function whenText(time) {
  const minutes = Math.round((time - Date.now()) / 60000);
  if (minutes === 0) return "Editada hace un momento";
  if (minutes > -60) return `Editada ${relative.format(minutes, "minute")}`;
  const hours = Math.round(minutes / 60);
  if (hours > -24) return `Editada ${relative.format(hours, "hour")}`;
  return `Editada el ${new Date(time).toLocaleDateString(LOCALE, { day: "numeric", month: "short", year: "numeric" })}`;
}

/** El resumen para la lista: primero cuánto dura y las fotos, que es lo que se busca al ojear, y después de qué está hecha. */
function cardText(plan) {
  const parts = summary(plan).split(" · ");
  const time = parts.findLastIndex((part) => /^[\d:]+ (min|h)$/.test(part));
  return [...parts.slice(Math.max(0, time)), ...parts.slice(0, Math.max(0, time))].join(" · ");
}

function sortedPlans() {
  return Object.values(state.missions).sort((a, b) => editedAt(b) - editedAt(a));
}

/** Cambia la carpeta de esas misiones. No cuenta como edición: conservan su fecha en la lista. */
function moveMissions(plans, folder) {
  for (const { id } of plans) {
    const plan = state.missions[id];
    const moved = plan ? moveToFolder(plan, folder) : plan;
    if (moved === plan) continue;
    state.missions[id] = moved;
    state.dirty[id] = true;
  }
  persist();
  scheduleSync();
  if (!current) renderList();
}

const folderList = createFolders({
  list: $("mission-list"),
  search: $("list-search"),
  layer: listLayer,
  storage,
  toolDialog,
  toggleMenu: toggleAddMenu,
  toast,
  move: moveMissions,
});

const planIcon = (plan) => (plan.components.length === 1 ? typeIcon(plan.components[0]) : "plan");

function renderList() {
  const plans = folderList.start(sortedPlans());
  listLayer.clearLayers();
  $("list-empty").hidden = plans.length > 0;

  for (const plan of plans) {
    const card = document.createElement("div");
    card.className = "mission-card";
    card.innerHTML = `
      <div class="type"><svg><use href="#i-${planIcon(plan)}" /></svg></div>
      <div class="body"><div class="name"></div><div class="facts"><span class="meta"></span><span class="when"></span></div></div>
      <div class="card-actions">
        <button class="icon-button card-action" type="button" title="Duplicar" aria-label="Duplicar"><svg><use href="#i-copy" /></svg></button>
        <button class="icon-button card-action move" type="button" title="Mover a carpeta" aria-label="Mover a carpeta"><svg><use href="#i-folder" /></svg></button>
        <button class="icon-button card-action delete" type="button" title="Borrar" aria-label="Borrar"><svg><use href="#i-delete" /></svg></button>
      </div>`;
    card.querySelector(".name").textContent = plan.name;
    const meta = card.querySelector(".meta");
    meta.textContent = meta.title = cardText(plan);
    const when = card.querySelector(".when");
    when.title = whenText(editedAt(plan));
    // El año solo si no es este.
    when.textContent = when.title.replace(/^Editada (el )?/, "").replace(new RegExp(` (de )?${new Date().getFullYear()}$`), "");
    card.addEventListener("click", () => openPlan(plan.id));
    card.querySelector(".card-action").addEventListener("click", (event) => {
      event.stopPropagation();
      const copy = duplicateMission(plan);
      renderList();
      toast(`Copia creada: «${copy.name}»`);
    });
    card.querySelector(".move").addEventListener("click", (event) => {
      event.stopPropagation();
      folderList.moveDialog(plan, foldersOf(plans));
    });
    card.querySelector(".delete").addEventListener("click", (event) => {
      event.stopPropagation();
      deleteFromList(plan.id);
    });

    const group = L.featureGroup().addTo(listLayer);
    folderList.add(plan, card, group);
    drawPlan(plan, group, { faded: true, interactive: true });
    // Como texto: Leaflet toma lo que se le da por HTML, y el nombre puede venir de un archivo ajeno.
    const title = document.createElement("span");
    title.textContent = plan.name;
    group.bindTooltip(title, { sticky: true, className: "mission-tooltip", direction: "top" });
    group.on("click", () => openPlan(plan.id));
    group.on("mouseover", () => card.classList.add("hover"));
    group.on("mouseout", () => card.classList.remove("hover"));
    card.addEventListener("mouseenter", () => group.eachLayer((l) => l.setStyle?.({ weight: 4 })));
    card.addEventListener("mouseleave", () => group.eachLayer((l) => l.setStyle?.({ weight: 2.5 })));
  }
  folderList.finish();
}

function fitAll() {
  const points = sortedPlans().flatMap(planPoints);
  if (points.length) fitTo(points, 17);
}

// ---------- Editor ----------

/** Abre un plan; con `componentId`, directo en ese componente. */
function openPlan(id, plan = null, componentId = null) {
  const source = plan ?? state.missions[id];
  if (!source) return;
  roofJob.close(false);
  current = clone(source);
  if (comparison && comparison.planId !== current.id) clearComparison();
  if (coverage && coverage.planId !== current.id) clearCoverage();
  undoStack = [];
  redoStack = [];
  $("list-view").hidden = true;
  $("edit-tools").hidden = false;
  map.removeLayer(listLayer);
  shapeLayer.addTo(map);
  photoDots.addTo(map);
  handleLayer.addTo(map);
  map.doubleClickZoom.disable();
  showView(componentId);
  const points = planPoints(current);
  if (points.length) fitTo(points);
  // Lo que se quedó sin medir la otra vez, por ejemplo sin internet.
  roofsFollow();
}

/** Muestra el plan (null) o uno de sus componentes. */
function showView(componentId) {
  document.activeElement?.blur?.();
  closePreview();
  // Lo que se tocó en la capa de la FAA era de antes.
  map.closePopup();
  const next = current.components.some((c) => c.id === componentId) ? componentId : null;
  if (next !== selectedId) {
    exclusionEditor.leave();
    selectedPoint = null;
  }
  selectedId = next;
  // Un deshacer puede quitar el punto abierto.
  if (selectedPoint !== null && !selected()?.points?.[selectedPoint]) selectedPoint = null;
  // El plan queda a la vista; el componente se abre en su panel (al lado, si cabe).
  $("plan-view").hidden = false;
  $("component-view").hidden = selectedId === null;
  document.body.classList.toggle("component-open", selectedId !== null);
  $("add-menu")?.remove();
  // Las ayudas del panel anterior son de otro componente: buildPanel arma las nuevas.
  helpUpdaters.length = 0;
  history.replaceState(null, "", selectedId ? `#m/${current.id}/${selectedId}` : `#m/${current.id}`);
  refresh();
  buildPanel();
}

function closeEditor() {
  if (!current) return;
  closePreview();
  exclusionEditor.leave();
  document.activeElement?.blur?.();
  // Una misión nueva sin área ni centro no se guarda.
  if (!hasGeometry(current) && !state.shas[current.id] && state.missions[current.id]) {
    delete state.missions[current.id];
    delete state.dirty[current.id];
    persist();
  }
  current = null;
  selectedId = null;
  selectedPoint = null;
  planResult = null;
  clearComparison();
  clearCoverage();
  shapeLayer.clearLayers();
  handleLayer.clearLayers();
  map.removeLayer(shapeLayer);
  photoDots.setDots([]);
  map.removeLayer(photoDots);
  map.removeLayer(handleLayer);
  listLayer.addTo(map);
  map.doubleClickZoom.enable();
  $("plan-view").hidden = true;
  $("component-view").hidden = true;
  document.body.classList.remove("component-open");
  $("list-view").hidden = false;
  $("edit-tools").hidden = true;
  $("map-hint").hidden = true;
  $("zone-warning").hidden = true;
  zoneViolations = [];
  history.replaceState(null, "", location.pathname);
  renderList();
}

/** Guarda el plan abierto (en este navegador y, en un momento, en GitHub). */
function save() {
  current.updatedAt = stampAfter(Math.max(current.updatedAt, state.missions[current.id]?.updatedAt ?? 0));
  state.missions[current.id] = clone(current);
  state.dirty[current.id] = true;
  persist();
  scheduleSync();
}

/** Guarda una copia para deshacer. */
function remember(snapshot = clone(current)) {
  undoStack.push(snapshot);
  if (undoStack.length > 100) undoStack.shift();
  redoStack = [];
}

function undo() {
  // En la lista, lo que se puede deshacer es lo que dice el aviso.
  if (!current) return toastUndo?.();
  if (!undoStack.length) return;
  redoStack.push(clone(current));
  current = undoStack.pop();
  afterHistoryJump();
}

function redo() {
  if (!current || !redoStack.length) return;
  undoStack.push(clone(current));
  current = redoStack.pop();
  afterHistoryJump();
}

function afterHistoryJump() {
  save();
  showView(selectedId);
  roofsFollow();
}

/** Cambio en el mapa (esquinas, centro, despegue): se puede deshacer y redibuja todo. */
function editGeometry(change) {
  remember();
  change();
  save();
  refresh();
}

function refresh() {
  loadTerrain();
  redrawShapes();
  drawHandles();
  updateHint();
}

/** Redibuja la ruta y actualiza los números del panel. Sirve también mientras se arrastra. */
function redrawShapes() {
  shapeLayer.clearLayers();
  // Los puntos de control van dentro de las áreas: con ellos abiertos, el clic pone un blanco en vez de abrir el mapa.
  const onSelect = selected()?.type === "gcp" || exclusionEditor.drawing ? null : (id) => showView(id);
  planResult = drawPlan(current, shapeLayer, { selectedId, editing: true, focusPoint: selectedPoint, onSelect });
  zoneViolations = ZonePlanner.violations(current, planResult);
  // Un anillo rojo donde la ruta entra en una zona.
  for (const { at } of zoneViolations) shapeLayer.addLayer(L.circleMarker(at, { radius: 9, color: DANGER, weight: 3, fill: false, interactive: false }));
  photoDots.setDots(photoMarkers ? photoDotsOf(planResult) : []);
  renderZoneWarning();
  renderStats();
  helpUpdaters.forEach((update) => update());
  $("tool-undo").disabled = undoStack.length === 0;
  $("tool-redo").disabled = redoStack.length === 0;
  const component = selected();
  $("tool-clear").disabled = !component || !anchorOf(component);
}

/**
 * Un punto amarillo donde se toma cada foto (más grande donde se toman varias: AEB, panorámica,
 * comandos); los de los otros componentes, tenues.
 */
function photoDotsOf(result) {
  return result.items.flatMap((item) => {
    const dim = selectedId !== null && item.component.id !== selectedId;
    return PhotoPoints.of(item.component, item.result).map((p) => ({ position: p.position, big: p.shots > 1, dim }));
  });
}

function setPhotoMarkers(on, redraw = true) {
  photoMarkers = on;
  storage.set(HIDE_PHOTOS_KEY, on ? null : "1");
  $("tool-photos").classList.toggle("active", on);
  $("tool-photos").title = on ? "Esconder los puntos de las fotos" : "Ver dónde se toma cada foto";
  if (redraw && current) redrawShapes();
}

/**
 * El aviso rojo sobre el mapa cuando algo de la misión entra en una zona restringida: así el
 * teléfono no la deja volar. Al tocarlo se abre la zona, que dice todo lo que entra.
 */
function renderZoneWarning() {
  const el = $("zone-warning");
  const first = zoneViolations[0];
  el.hidden = !first;
  el.classList.remove("partial");
  if (!first) return exclusionEditor.renderWarning(el);
  const more = zoneViolations.length - 1;
  el.querySelector("span").textContent = first.message + (more > 0 ? `  ·  +${more}` : "");
  el.title = `${zoneViolations.map((v) => `${v.message}.`).join("\n")}\nAsí no se deja volar: mueve la ruta o la zona, cambia sus alturas o apágala con el ojo.`;
  el.onclick = () => {
    if (selectedId !== first.zone.id) showView(first.zone.id);
  };
}

function distanceText(meters) {
  return meters >= 1000 ? `${num(meters / 1000, 2)} km` : `${num(meters)} m`;
}

/** Los cuadros con las cifras. Van como texto: el tipo de un componente desconocido viene del archivo. */
function showStats(box, stats) {
  box.replaceChildren(
    ...stats.map((pair) => {
      const stat = document.createElement("div");
      stat.className = "stat";
      pair.forEach((text, i) => {
        const el = document.createElement("div");
        el.className = "kv"[i];
        el.textContent = text;
        stat.append(el);
      });
      return stat;
    }),
  );
}

function renderStats() {
  renderPlanStats();
  const component = selected();
  if (component) renderComponentStats(component);
}

function renderPlanStats() {
  const r = planResult;
  const n = current.components.length;
  const parts = [`${n} ${n === 1 ? "componente" : "componentes"}`];
  if (r.flown === 0) parts.push("sin área todavía");
  else parts.push(`${formatDuration(r.durationSeconds)} en total`);
  $("plan-summary").textContent = n === 0 ? "Sin componentes: añade uno" : parts.join(" · ");
  showStats($("plan-stats"), [
    ["Duración", r.flown ? formatDuration(r.durationSeconds) : "—"],
    ["Distancia", r.flown ? distanceText(r.lengthMeters) : "—"],
    ["Fotos", r.photoCount ? String(r.photoCount) : "—"],
  ]);
}

function renderComponentStats(component) {
  $("component-summary").textContent = componentSummary(component);
  const result = selectedItem()?.result;
  let stats;
  if (component.type === "map") {
    const info = result ?? MapPlanner.plan(component);
    stats = [
      ["Duración", result ? formatDuration(result.durationSeconds) : "—"],
      component.captureMode === "photo"
        ? ["Fotos", result ? String(result.photoCount) : "—"]
        : ["Captura", component.captureMode === "video" ? "Video" : "Nada"],
      ["Distancia", result ? distanceText(result.lengthMeters) : "—"],
      ["Área", info.areaHectares ? `${num(info.areaHectares, 2)} ha` : "—"],
      ["GSD", `${num(info.gsdCmPerPx, 2)} cm/px`],
      ["Líneas", result ? String(result.legs.length) : "—"],
    ];
  } else if (component.type === "corridor") {
    stats = [
      ["Duración", result ? formatDuration(result.durationSeconds) : "—"],
      component.captureMode === "photo"
        ? ["Fotos", result ? String(result.photoCount) : "—"]
        : ["Captura", component.captureMode === "video" ? "Video" : "Nada"],
      ["Distancia", result ? distanceText(result.lengthMeters) : "—"],
      ["Largo", result ? distanceText(result.centerMeters) : "—"],
      ["GSD", `${num(MapPlanner.gsd(cameraFor(component), component.altitude), 2)} cm/px`],
      ["Pasadas", result ? String(result.passes.length) : "—"],
    ];
  } else if (isPointType(component)) {
    stats = [
      ["Duración", result ? formatDuration(result.durationSeconds) : "—"],
      ["Fotos", result ? String(result.photoCount) : "—"],
      ["Altura", altitudeText(component.altitude)],
    ];
  } else if (component.type === "facade") {
    stats = [
      ["Duración", result ? formatDuration(result.durationSeconds) : "—"],
      component.captureMode === "photo"
        ? ["Fotos", result ? String(result.photoCount) : "—"]
        : ["Captura", component.captureMode === "video" ? "Video" : "Nada"],
      ["Distancia", result ? distanceText(result.lengthMeters) : "—"],
      ["Columnas", result ? String(result.columns) : "—"],
      ["Filas", result ? String(result.rows) : "—"],
      ["GSD", `${num(MapPlanner.gsd(cameraFor(component), component.distance), 2)} cm/px`],
    ];
  } else if (component.type === "commands") {
    stats = [
      ["Duración", result ? formatDuration(result.durationSeconds) : "—"],
      ["Comandos", String(component.commands.length)],
      ["Fotos", result?.photoCount ? String(result.photoCount) : "—"],
    ];
  } else if (component.type === "zone") {
    const shaped = ZonePlanner.hasShape(component);
    const hits = zoneViolations.filter((v) => v.zone.id === component.id).length;
    const heights = zoneHeights(component);
    stats = [
      ["Alturas", heights[0].toUpperCase() + heights.slice(1)],
      component.shape === "circle"
        ? ["Radio", shaped ? `${num(Geo.distance(component.boundary[0], component.boundary[1]))} m` : "—"]
        : ["Área", shaped ? `${num(Geo.area(component.boundary) / 10000, 2)} ha` : "—"],
      ["Entra", !component.enabled ? "No cuenta" : hits === 0 ? "Nada" : `${hits} ${hits === 1 ? "cosa" : "cosas"}`],
    ];
  } else if (component.type === "gcp") {
    stats = controlPoints.stats(component);
  } else if (!isKnown(component)) {
    stats = [["Tipo", component.type]];
  } else {
    stats = [
      ["Duración", result ? formatDuration(result.durationSeconds) : "—"],
      ["Distancia", result ? distanceText(result.lengthMeters) : "—"],
      ["Fotos", result?.photoCount ? String(result.photoCount) : "—"],
    ];
  }
  showStats($("component-stats"), stats);
}

/** La pista de abajo del mapa. Dice cuánto ocupa, para que el aviso de las zonas quede encima. */
function updateHint() {
  showHint();
  document.body.style.setProperty("--hint-height", `${$("map-hint").offsetHeight}px`);
}

function showHint() {
  const hint = $("map-hint");
  if (exclusionEditor.hint()) {
    hint.hidden = true;
    return;
  }
  const component = selected();
  if (!component) {
    hint.textContent = current.components.length
      ? "Haz clic en un componente para editarlo · arrastra la H para mover el despegue"
      : "Añade un componente a la misión: un mapa, un corredor, una órbita, waypoints, una foto, una panorámica, una fachada, comandos, una zona restringida o puntos de control";
  } else if (component.type === "map") {
    const n = component.boundary.length;
    hint.textContent =
      selectedItem()?.result?.legs.length > MAX_LEGS
        ? "El área es demasiado grande para un vuelo: acércate en el mapa y márcala de nuevo"
        : n === 0
          ? "Haz clic en el mapa para marcar las esquinas del área"
          : n < 3
            ? "Sigue marcando esquinas: hacen falta al menos 3"
            : "Arrastra el centro para mover el área · las esquinas para cambiarla · el + para agregar otra · el pin para empezar en otra esquina";
  } else if (component.type === "corridor") {
    const n = component.path.length;
    hint.textContent =
      n === 0
        ? "Haz clic en el mapa donde empieza el corredor: vas a marcar la línea de su centro"
        : n === 1
          ? "Sigue haciendo clic por el centro del corredor, punto por punto"
          : "Haz clic en el mapa para alargar la línea · arrastra un punto o un + para cambiarla, o el centro para mover todo · clic en un punto para quitarlo";
  } else if (component.type === "orbit") {
    hint.textContent = component.center
      ? "Arrastra el centro para mover la órbita · el cuadrito para cambiar el radio · el pin para cambiar dónde empieza"
      : "Haz clic en el mapa para poner el centro de la órbita";
  } else if (component.type === "waypoints") {
    const n = component.points.length;
    hint.textContent =
      component.heading === "poi" && !component.poi
        ? "Haz clic en el mapa donde está lo que el dron va a mirar"
        : n === 0
          ? "Haz clic en el mapa para poner el primer punto"
          : selectedPoint !== null
            ? `Haz clic en el mapa para poner un punto después del ${selectedPoint + 1} · arrastra un punto para moverlo o la flecha para cambiar hacia dónde mira`
            : n === 1
              ? "Haz clic en el mapa para poner el siguiente punto"
              : "Haz clic en un punto para editarlo, en el mapa para poner otro al final o en un + para meter uno en medio · arrastra un punto para moverlo";
  } else if (isPointType(component)) {
    const what = component.type === "pano" ? "la panorámica" : "la foto";
    hint.textContent = !component.position
      ? `Haz clic en el mapa donde quieres tomar ${what}`
      : component.type === "pano" && component.panoType === "sphere"
        ? "Arrastra el punto para moverlo"
        : "Arrastra el punto para moverlo o la flecha para cambiar hacia dónde mira la cámara";
  } else if (component.type === "facade") {
    hint.textContent = facadeHint(component);
  } else if (component.type === "commands") {
    hint.textContent = component.position
      ? "Arrastra el punto para moverlo"
      : "Sin punto, hace los comandos donde terminó el componente anterior · haz clic en el mapa para ponerle un punto";
  } else if (component.type === "zone") {
    const n = component.boundary.length;
    hint.textContent =
      component.shape === "circle"
        ? n < 2
          ? "Haz clic en el mapa en el centro de la zona"
          : "Arrastra el centro para mover la zona o el cuadrito para cambiar su tamaño"
        : n === 0
          ? "Haz clic en el mapa en las esquinas de la zona donde el dron no debe entrar"
          : n < 3
            ? "Sigue marcando esquinas: hacen falta al menos 3"
            : "Arrastra el centro para mover la zona · las esquinas para cambiarla · el + para agregar otra · clic en una esquina para quitarla";
  } else if (component.type === "gcp") {
    hint.textContent = controlPoints.hint(component);
  } else {
    hint.textContent = "Este componente es de una versión más nueva: aquí no se puede editar";
  }
  hint.hidden = false;
}

function facadeHint(component) {
  const n = component.boundary.length;
  if (FacadePlanner.hasShape(component) && !selectedItem()?.result) {
    return "Es demasiado grande para un vuelo (más de 3000 paradas): acércate en el mapa y márcala de nuevo";
  }
  if (component.face === "line") {
    if (n === 0) return "Haz clic en el mapa en un extremo de la pared que vas a fotografiar";
    if (n === 1) return "Haz clic en el otro extremo de la pared; si dobla en una esquina, marca también la esquina antes";
    return "La línea azul es por donde vuela; el lado se cambia en el panel · arrastra un punto, un + o el centro para cambiar la pared · clic en un punto para quitarlo";
  }
  if (component.face === "circle") {
    return n < 2
      ? "Haz clic en el mapa en el centro de la estructura: una torre, un tanque, un árbol"
      : "Arrastra el centro para mover la estructura o el cuadrito para cambiar su tamaño";
  }
  if (n === 0) return "Haz clic en el mapa en las esquinas de la estructura (el borde del techo)";
  if (n < 3) return "Sigue marcando esquinas: hacen falta al menos 3";
  return "Arrastra el centro para mover la estructura · las esquinas para cambiarla · el + para agregar otra · clic en una esquina para quitarla";
}

map.on("click", (event) => {
  const component = selected();
  if (!component) return;
  const point = toPoint(event.latlng);
  if (exclusionEditor.click(point)) return;
  if (component.type === "map") {
    editGeometry(() => (component.boundary = Geo.insertIntoPolygon(component.boundary, point)));
  } else if (component.type === "corridor") {
    editGeometry(() => component.path.push(point));
  } else if (component.type === "orbit") {
    if (!component.center) editGeometry(() => (component.center = point));
  } else if (component.type === "facade") {
    if (component.face === "line") editGeometry(() => component.boundary.push(point));
    else if (component.face === "polygon") editGeometry(() => (component.boundary = Geo.insertIntoPolygon(component.boundary, point)));
    // Redonda: empieza con 10 m de radio; el cuadrito lo cambia (y aparece en el panel).
    else if (component.boundary.length < 2) {
      editGeometry(() => (component.boundary = [point, projection(point).toGeo({ x: 10, y: 0 }).map(round7)]));
      buildPanel();
    }
  } else if (component.type === "zone") {
    if (component.shape === "polygon") editGeometry(() => (component.boundary = Geo.insertIntoPolygon(component.boundary, point)));
    // Redonda: empieza con 15 m de radio.
    else if (component.boundary.length < 2) {
      editGeometry(() => (component.boundary = [point, projection(point).toGeo({ x: 15, y: 0 }).map(round7)]));
      buildPanel();
    }
  } else if (component.type === "commands") {
    if (!component.position) {
      editGeometry(() => (component.position = point));
      buildPanel();
    }
  } else if (component.type === "waypoints" && component.heading === "poi" && !component.poi) {
    editGeometry(() => (component.poi = point));
    buildPanel();
  } else if (component.type === "waypoints") {
    insertWaypoint(component, selectedPoint !== null ? selectedPoint + 1 : component.points.length, point);
  } else if (component.type === "gcp") {
    controlPoints.add(component, point);
  } else if (isPointType(component) && !component.position) {
    editGeometry(() => {
      component.position = point;
      component.heading = facingFrom(point) ?? component.heading;
    });
    buildPanel();
  }
});

// La flecha del rumbo va a una distancia fija en pantalla: se acomoda al acercar o alejar.
map.on("zoomend", () => {
  if (current) followHandles(null);
});

/** Al poner una foto o una panorámica, mira hacia afuera: en la dirección en que llega desde el despegue. */
function facingFrom(point) {
  const from = takeoffOf(current);
  if (!from || Geo.distance(from, point) < 5) return null;
  return Math.round(Geo.bearing(from, point)) % 360;
}

/** Agrega un waypoint en `index` a la altura del anterior (o la del componente) y lo abre. */
function insertWaypoint(component, index, at) {
  const before = component.points[index - 1];
  const after = component.points[index];
  const altitude = before && after ? Math.round((before.altitude + after.altitude) / 2) : (before?.altitude ?? component.altitude);
  // Partir un tramo no le cambia la velocidad.
  const point = { ...newWaypoint(at, altitude), speed: (after && before?.speed) ?? null };
  editGeometry(() => component.points.splice(index, 0, point));
  selectPoint(index);
}

/** Abre el waypoint `index` del componente abierto (null vuelve a la lista de puntos). */
function selectPoint(index) {
  document.activeElement?.blur?.();
  selectedPoint = index;
  refresh();
  buildPanel();
  const point = index === null ? null : selected()?.points?.[index];
  if (point && !map.getBounds().contains(point.position)) map.panTo(point.position);
}

// ---------- Puntos que se arrastran ----------

/** Cada punto arrastrable con la función que dice dónde va, para moverlos juntos mientras se arrastra otro. */
let handles = [];

function addHandle(marker, at) {
  handles.push({ marker, at });
  handleLayer.addLayer(marker);
}

function followHandles(dragged) {
  for (const { marker, at } of handles) {
    if (marker === dragged) continue;
    const point = at();
    if (point) marker.setLatLng(point);
  }
}

/** Conecta un punto arrastrable: guarda para deshacer al empezar, aplica `move` al moverlo y guarda al soltarlo. */
function draggable(marker, move, { follow = true, done } = {}) {
  marker.on("dragstart", () => remember());
  marker.on("drag", () => {
    move(toPoint(marker.getLatLng()));
    redrawShapes();
    if (follow) followHandles(marker);
  });
  marker.on("dragend", () => {
    save();
    refresh();
    done?.();
  });
}

function drawHandles() {
  handleLayer.clearLayers();
  handles = [];
  const component = selected();
  // Dibujando una zona excluida solo se ven sus esquinas: un toque no cambia otra cosa sin querer.
  if (exclusionEditor.drawing) return exclusionEditor.drawHandles(component);
  drawTakeoffHandle();
  if (component?.type === "map") drawAreaHandles(component);
  else if (component?.type === "corridor") drawCorridorHandles(component);
  else if (component?.type === "orbit" && component.center) drawOrbitHandles(component);
  else if (component?.type === "waypoints") drawWaypointHandles(component);
  else if (isPointType(component) && component.position) drawPointHandles(component);
  else if (component?.type === "facade") drawFacadeHandles(component);
  else if (component?.type === "commands" && component.position) drawPointHandles(component);
  else if (component?.type === "zone") drawZoneHandles(component);
  else if (component?.type === "gcp") controlPoints.drawHandles(component);
}

/** La H: dónde despega el dron. Sin marcarla, va en el centro del primer componente. */
function drawTakeoffHandle() {
  const at = () => takeoffOf(current);
  if (!at()) return;
  const marker = L.marker(at(), {
    icon: pinIcon("takeoff draggable", "H", current.takeoff ? "Despegue" : "Despegue (auto)"),
    draggable: true,
    zIndexOffset: 1400,
    title: "Despegue: arrástralo a donde vas a despegar",
  });
  const wasAuto = !current.takeoff;
  const before = at();
  draggable(marker, (point) => (current.takeoff = point), {
    done() {
      if (wasAuto && !selectedId) buildPanel();
      roofsFollow(before);
    },
  });
  addHandle(marker, at);
}

function drawAreaHandles(component) {
  const count = component.boundary.length;
  const edgeCount = count >= 3 ? count : count - 1;
  const midpointOf = (i) => {
    const a = component.boundary[i];
    const b = component.boundary[(i + 1) % component.boundary.length];
    return a && b ? [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] : null;
  };

  // Un + a mitad de cada lado: al tocarlo o arrastrarlo se agrega una esquina.
  for (let i = 0; i < edgeCount; i++) {
    const marker = L.marker(midpointOf(i), {
      icon: divIcon("mid-handle", 16, "+"),
      draggable: true,
      zIndexOffset: 500,
      title: "Arrastra o toca para agregar una esquina",
    });
    let inserted = -1;
    marker.on("dragstart", () => {
      remember();
      inserted = i + 1;
      component.boundary.splice(inserted, 0, toPoint(marker.getLatLng()));
    });
    marker.on("drag", () => {
      component.boundary[inserted] = toPoint(marker.getLatLng());
      redrawShapes();
    });
    marker.on("dragend", () => {
      save();
      refresh();
    });
    marker.on("click", (event) => {
      L.DomEvent.stop(event);
      editGeometry(() => component.boundary.splice(i + 1, 0, midpointOf(i)));
    });
    addHandle(marker, () => midpointOf(i));
  }

  component.boundary.forEach((point, i) => {
    const marker = L.marker(point, { icon: divIcon("vertex-handle", 20), draggable: true, zIndexOffset: 1000, title: "Arrastra para mover · clic para quitar" });
    draggable(marker, (p) => (component.boundary[i] = p));
    const removeVertex = (event) => {
      L.DomEvent.stop(event);
      editGeometry(() => component.boundary.splice(i, 1));
    };
    marker.on("click", removeVertex);
    marker.on("contextmenu", removeVertex);
    addHandle(marker, () => component.boundary[i]);
  });

  exclusionEditor.drawHandles(component);

  // El círculo del centro mueve toda el área (y con ella sus zonas excluidas y la esquina de inicio).
  if (count >= 3) {
    const at = () => Geo.centroid(component.boundary);
    const marker = L.marker(at(), {
      icon: divIcon("move-handle", 32, '<svg><use href="#i-move" /></svg>'),
      draggable: true,
      zIndexOffset: 1100,
      title: "Arrastra para mover toda el área",
    });
    let from = null;
    let boundary = null;
    let start = null;
    let exclusions = [];
    marker.on("dragstart", () => {
      from = at();
      boundary = component.boundary;
      exclusions = component.exclusions;
      start = component.start;
    });
    const roundPoint = ([lat, lon]) => [round7(lat), round7(lon)];
    draggable(marker, (to) => {
      component.boundary = Geo.translate(boundary, from, to).map(roundPoint);
      component.exclusions = exclusions.map((polygon) => Geo.translate(polygon, from, to).map(roundPoint));
      if (start) component.start = roundPoint(Geo.translate([start], from, to)[0]);
    });
    addHandle(marker, at);
  }

  // El pin azul de inicio se arrastra a otra esquina para empezar por ahí.
  const item = selectedItem();
  if (item?.result && item.result.legs.length <= MAX_LEGS) {
    const marker = startPin(item, true);
    marker.options.title = "Arrastra a otra esquina para empezar por ahí";
    const wasAuto = component.start === null;
    draggable(marker, (point) => (component.start = point), { follow: false, done: () => wasAuto && buildPanel() });
    addHandle(marker, () => selectedItem()?.result?.path[0]);
  }
}

/**
 * La línea del centro de un corredor: sus puntos se arrastran para cambiarla y se quitan con clic,
 * un + entre dos mete otro en medio y el círculo del centro la mueve entera.
 */
function drawCorridorHandles(component) {
  const midpointOf = (i) => {
    const a = component.path[i];
    const b = component.path[i + 1];
    return a && b ? [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] : null;
  };

  for (let i = 0; i < component.path.length - 1; i++) {
    const marker = L.marker(midpointOf(i), {
      icon: divIcon("mid-handle", 16, "+"),
      draggable: true,
      zIndexOffset: 500,
      title: "Arrastra o toca para agregar un punto",
    });
    let inserted = -1;
    marker.on("dragstart", () => {
      remember();
      inserted = i + 1;
      component.path.splice(inserted, 0, toPoint(marker.getLatLng()));
    });
    marker.on("drag", () => {
      component.path[inserted] = toPoint(marker.getLatLng());
      redrawShapes();
    });
    marker.on("dragend", () => {
      save();
      refresh();
    });
    marker.on("click", (event) => {
      L.DomEvent.stop(event);
      editGeometry(() => component.path.splice(i + 1, 0, midpointOf(i)));
    });
    addHandle(marker, () => midpointOf(i));
  }

  component.path.forEach((point, i) => {
    const marker = L.marker(point, { icon: divIcon("vertex-handle", 20), draggable: true, zIndexOffset: 1000, title: "Arrastra para mover · clic para quitar" });
    draggable(marker, (p) => (component.path[i] = p));
    const removeVertex = (event) => {
      L.DomEvent.stop(event);
      editGeometry(() => component.path.splice(i, 1));
    };
    marker.on("click", removeVertex);
    marker.on("contextmenu", removeVertex);
    addHandle(marker, () => component.path[i]);
  });

  if (component.path.length >= 2) {
    const at = () => Geo.centroid(component.path);
    const marker = L.marker(at(), {
      icon: divIcon("move-handle", 32, '<svg><use href="#i-move" /></svg>'),
      draggable: true,
      zIndexOffset: 1100,
      title: "Arrastra para mover todo el corredor",
    });
    let from = null;
    let path = null;
    marker.on("dragstart", () => {
      from = at();
      path = component.path;
    });
    draggable(marker, (to) => (component.path = Geo.translate(path, from, to).map(([lat, lon]) => [round7(lat), round7(lon)])));
    addHandle(marker, at);
  }

  // El pin de inicio: empieza en el extremo (y el lado) más cerca de donde viene el dron.
  const item = selectedItem();
  if (item?.result) {
    const marker = startPin(item);
    addHandle(marker, () => selectedItem()?.result?.path[0]);
  }
}

/** La cara de una fachada: un lado, la planta con esquinas o la redonda. */
function drawFacadeHandles(component) {
  const closed = component.face === "polygon";
  drawShapeHandles(component, {
    circle: component.face === "circle",
    closed,
    complete: FacadePlanner.hasShape(component),
    icon: "inspection",
    what: component.face === "line" ? "la pared" : "la estructura",
    radiusKey: "structureRadius",
  });

  // El pin de inicio: la columna más cerca de donde viene el dron.
  const item = selectedItem();
  if (item?.result) addHandle(startPin(item), () => selectedItem()?.result?.path[0]);
}

/** Una zona restringida: con esquinas o redonda. */
function drawZoneHandles(component) {
  drawShapeHandles(component, {
    circle: component.shape === "circle",
    closed: true,
    complete: ZonePlanner.hasShape(component),
    icon: "zone",
    what: "la zona",
    radiusKey: "zoneRadius",
  });
}

/**
 * Los puntos de una forma marcada en `component.boundary`. Una línea o con esquinas (`closed`): sus
 * puntos se arrastran y se quitan con clic, un + mete otro en medio y el círculo del centro la
 * mueve entera (ya `complete`). Redonda (`circle`, [centro, borde]): el centro la mueve y el
 * cuadrito cambia el radio, que se ve en el campo `radiusKey` del panel. `what` es "la zona".
 * `css` es una clase más para sus puntos, y `keep` dice si la forma no puede perder una esquina.
 */
function drawShapeHandles(component, { circle, closed, complete, icon, what, radiusKey, css = "", keep = null }) {
  const roundPoint = ([lat, lon]) => [round7(lat), round7(lon)];
  const moveHandle = (at, markerIcon, title) => {
    const marker = L.marker(at(), { icon: markerIcon, draggable: true, zIndexOffset: 1100, title });
    let from = null;
    let boundary = null;
    marker.on("dragstart", () => {
      from = at();
      boundary = component.boundary;
    });
    draggable(marker, (to) => (component.boundary = Geo.translate(boundary, from, to).map(roundPoint)));
    addHandle(marker, at);
  };

  if (circle) {
    if (component.boundary.length < 2) return;
    moveHandle(() => component.boundary[0], divIcon("orbit-center", 34, `<svg><use href="#i-${icon}" /></svg>`), `Arrastra para mover ${what}`);
    const radius = L.marker(component.boundary[1], { icon: divIcon("radius-handle", 16), draggable: true, zIndexOffset: 1000, title: "Arrastra para cambiar el tamaño" });
    draggable(radius, (point) => {
      if (Geo.distance(component.boundary[0], point) < 1) return;
      component.boundary[1] = point;
      fieldSetters[radiusKey]?.(Math.round(Geo.distance(component.boundary[0], point) * 10) / 10);
    });
    addHandle(radius, () => component.boundary[1]);
    return;
  }

  const count = component.boundary.length;
  const midpointOf = (i) => {
    const a = component.boundary[i];
    const b = closed && component.boundary.length >= 3 ? component.boundary[(i + 1) % component.boundary.length] : component.boundary[i + 1];
    return a && b ? [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] : null;
  };
  const edges = closed && count >= 3 ? count : count - 1;
  for (let i = 0; i < edges; i++) {
    const marker = L.marker(midpointOf(i), { icon: divIcon(`mid-handle${css}`, 16, "+"), draggable: true, zIndexOffset: 500, title: "Arrastra o toca para agregar un punto" });
    let inserted = -1;
    marker.on("dragstart", () => {
      remember();
      inserted = i + 1;
      component.boundary.splice(inserted, 0, toPoint(marker.getLatLng()));
    });
    marker.on("drag", () => {
      component.boundary[inserted] = toPoint(marker.getLatLng());
      redrawShapes();
    });
    marker.on("dragend", () => {
      save();
      refresh();
    });
    marker.on("click", (event) => {
      L.DomEvent.stop(event);
      editGeometry(() => component.boundary.splice(i + 1, 0, midpointOf(i)));
    });
    addHandle(marker, () => midpointOf(i));
  }
  component.boundary.forEach((point, i) => {
    const marker = L.marker(point, { icon: divIcon(`vertex-handle${css}`, 20), draggable: true, zIndexOffset: 1000, title: "Arrastra para mover · clic para quitar" });
    draggable(marker, (p) => (component.boundary[i] = p));
    const removeVertex = (event) => {
      L.DomEvent.stop(event);
      if (keep?.()) return;
      editGeometry(() => component.boundary.splice(i, 1));
    };
    marker.on("click", removeVertex);
    marker.on("contextmenu", removeVertex);
    addHandle(marker, () => component.boundary[i]);
  });
  if (complete) {
    moveHandle(() => Geo.centroid(component.boundary), divIcon("move-handle", 32, '<svg><use href="#i-move" /></svg>'), `Arrastra para mover toda ${what}`);
  }
}

function drawOrbitHandles(component) {
  const effectiveBearing = () => selectedItem()?.result?.startBearing ?? 180;
  const onCircle = (bearing) => {
    const b = rad(bearing);
    return projection(component.center).toGeo({ x: component.radius * Math.sin(b), y: component.radius * Math.cos(b) });
  };

  const center = L.marker(component.center, {
    icon: divIcon("orbit-center", 34, '<svg><use href="#i-orbit" /></svg>'),
    draggable: true,
    zIndexOffset: 1000,
    title: "Arrastra para mover la órbita",
  });
  draggable(center, (point) => (component.center = point));
  addHandle(center, () => component.center);

  // El cuadrito, en el lado opuesto al inicio, cambia el radio.
  const radius = L.marker(onCircle(effectiveBearing() + 180), {
    icon: divIcon("radius-handle", 16),
    draggable: true,
    zIndexOffset: 1000,
    title: "Arrastra para cambiar el radio",
  });
  draggable(radius, (point) => {
    component.radius = Math.min(500, Math.max(5, Math.round(Geo.distance(component.center, point))));
    fieldSetters.radius?.(component.radius);
  });
  addHandle(radius, () => onCircle(effectiveBearing() + 180));

  // El pin azul se arrastra por el círculo para cambiar dónde empieza.
  const item = selectedItem();
  if (item?.result) {
    const marker = startPin(item, true);
    marker.options.title = "Arrastra por el círculo para cambiar dónde empieza";
    const wasAuto = component.startBearing === null;
    draggable(
      marker,
      (point) => {
        component.startBearing = Math.round(Geo.bearing(component.center, point)) % 360;
        fieldSetters.startBearing?.(component.startBearing);
      },
      { done: () => wasAuto && buildPanel() },
    );
    addHandle(marker, () => selectedItem()?.result?.start);
  }
}

/** El punto a CONE_PX de `at` en la dirección `heading`, en la pantalla. */
function headingTip(at, heading) {
  const p = map.latLngToLayerPoint(at);
  return toPoint(map.layerPointToLatLng(L.point(p.x + CONE_PX * Math.sin(rad(heading)), p.y - CONE_PX * Math.cos(rad(heading)))));
}

function headingIcon(heading) {
  return divIcon("heading-handle", 26, `<span style="transform: rotate(${heading}deg)"></span>`);
}

/**
 * La flecha al final del abanico: se arrastra alrededor de `at()` para cambiar hacia dónde mira
 * el dron, y `onTurn` recibe el rumbo nuevo.
 */
function drawHeadingHandle(at, heading, onTurn) {
  const tip = () => {
    const point = at();
    const value = heading();
    return point && value !== null && value !== undefined ? headingTip(point, value) : null;
  };
  if (!tip()) return;
  const marker = L.marker(tip(), { icon: headingIcon(heading()), draggable: true, zIndexOffset: 1600, title: "Arrastra para cambiar hacia dónde mira" });
  draggable(marker, (point) => {
    const value = Math.round(Geo.bearing(at(), point)) % 360;
    onTurn(value);
    // Durante el arrastre no se cambia el ícono (Leaflet perdería el arrastre): solo se gira la flecha.
    const arrowEl = marker.getElement()?.querySelector(".heading-handle span");
    if (arrowEl) arrowEl.style.transform = `rotate(${value}deg)`;
  });
  addHandle(marker, tip);
}

/** El punto de una foto, una panorámica o unos comandos, y la flecha de hacia dónde mira la foto o la panorámica (no la esfera). */
function drawPointHandles(component) {
  const center = L.marker(component.position, {
    icon: divIcon("orbit-center", 34, `<svg><use href="#i-${typeIcon(component)}" /></svg>`),
    draggable: true,
    zIndexOffset: 1000,
    title: "Arrastra para mover el punto",
  });
  draggable(center, (point) => (component.position = point));
  addHandle(center, () => component.position);
  if (component.type === "commands" || (component.type === "pano" && component.panoType === "sphere")) return;
  drawHeadingHandle(
    () => component.position,
    () => component.heading,
    (value) => {
      component.heading = value;
      fieldSetters.heading?.(value);
    },
  );
}

/** Un waypoint: círculo azul con su número y la altura debajo; con rumbo propio, un triángulo hacia donde mira. */
function waypointIcon(number, point, open, enabled) {
  const hasHeading = point.heading !== null && point.heading !== undefined;
  const arrowHtml = hasHeading ? `<span class="wp-arrow" style="transform: rotate(${point.heading}deg)"></span>` : "";
  return L.divIcon({
    className: "",
    html: `<div class="wp${open ? " open" : ""}${enabled ? "" : " off"}">${arrowHtml}<span class="wp-n">${number}</span><span class="wp-label">${altitudeText(point.altitude)}</span></div>`,
    iconSize: [26, 26],
    iconAnchor: [13, 13],
  });
}

/**
 * Los waypoints: cada uno se abre con un clic y se arrastra para moverlo; un + entre dos mete
 * otro en medio. El abierto lleva la flecha para cambiar hacia dónde mira.
 */
function drawWaypointHandles(component) {
  const points = component.points;
  const midpointOf = (i) => {
    const a = component.points[i]?.position;
    const b = component.points[i + 1]?.position;
    return a && b ? [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] : null;
  };

  // Un + a mitad de cada tramo: con un clic se mete un punto ahí; arrastrándolo, donde se suelte.
  for (let i = 0; i < points.length - 1; i++) {
    const marker = L.marker(midpointOf(i), { icon: divIcon("mid-handle", 16, "+"), draggable: true, zIndexOffset: 500, title: "Clic o arrastra para meter un punto aquí" });
    marker.on("dragstart", () => {
      remember();
      const a = component.points[i];
      const b = component.points[i + 1];
      component.points.splice(i + 1, 0, { ...newWaypoint(toPoint(marker.getLatLng()), Math.round((a.altitude + b.altitude) / 2)), speed: a.speed ?? null });
    });
    marker.on("drag", () => {
      component.points[i + 1].position = toPoint(marker.getLatLng());
      redrawShapes();
    });
    marker.on("dragend", () => {
      save();
      selectPoint(i + 1);
    });
    marker.on("click", (event) => {
      L.DomEvent.stop(event);
      insertWaypoint(component, i + 1, midpointOf(i));
    });
    addHandle(marker, () => midpointOf(i));
  }

  points.forEach((point, i) => {
    const open = i === selectedPoint;
    const marker = L.marker(point.position, {
      icon: waypointIcon(i + 1, point, open, component.enabled),
      draggable: true,
      zIndexOffset: open ? 1300 : 1000,
      title: "Clic para editarlo · arrastra para moverlo · clic derecho para quitarlo",
    });
    draggable(marker, (p) => (component.points[i].position = p));
    marker.on("click", (event) => {
      L.DomEvent.stop(event);
      if (selectedPoint !== i) selectPoint(i);
    });
    marker.on("contextmenu", (event) => {
      L.DomEvent.stop(event);
      removeWaypoint(component, i);
    });
    addHandle(marker, () => component.points[i]?.position);
  });

  // Con tres o más puntos, el círculo del medio mueve el recorrido entero.
  if (points.length >= 3) {
    // Si el punto al que mira queda en medio, el círculo va debajo de él para poder tocar los dos.
    const at = () => {
      const center = Geo.centroid(component.points.map((p) => p.position));
      if (!targetOf(component)) return center;
      const target = map.latLngToContainerPoint(targetOf(component));
      return target.distanceTo(map.latLngToContainerPoint(center)) < 36 ? toPoint(map.containerPointToLatLng(target.add([0, 42]))) : center;
    };
    const marker = L.marker(at(), {
      icon: divIcon("move-handle", 32, '<svg><use href="#i-move" /></svg>'),
      draggable: true,
      zIndexOffset: 1100,
      title: "Arrastra para mover todos los puntos",
    });
    let from = null;
    let original = null;
    let target = null;
    marker.on("dragstart", () => {
      from = at();
      original = component.points.map((p) => p.position);
      target = component.poi ?? null;
    });
    draggable(marker, (to) => {
      const moved = Geo.translate(original, from, to);
      component.points.forEach((p, i) => (p.position = [round7(moved[i][0]), round7(moved[i][1])]));
      // El punto al que mira va con el recorrido.
      if (target) component.poi = Geo.translate([target], from, to)[0].map(round7);
    });
    addHandle(marker, at);
  }

  // El punto al que mira todo el recorrido.
  if (targetOf(component)) {
    const marker = L.marker(component.poi, {
      icon: divIcon("look-at", 30, '<svg><use href="#i-eye" /></svg>'),
      draggable: true,
      zIndexOffset: 1200,
      title: "Arrastra para cambiar a dónde mira",
    });
    draggable(marker, (point) => (component.poi = point));
    addHandle(marker, () => component.poi);
  }

  const open = selectedPoint;
  // Mirando a un punto, el rumbo propio solo cuenta donde se detiene.
  if (open !== null && points[open] && !(targetOf(component) && WaypointRuns.passes(component, open))) {
    drawHeadingHandle(
      () => component.points[open]?.position,
      () => (component.points[open] ? waypointHeading(component, open) : null),
      (value) => {
        component.points[open].heading = value;
        fieldSetters.heading?.(value);
      },
    );
  }
}

function removeWaypoint(component, index) {
  remember();
  component.points.splice(index, 1);
  // El punto abierto sigue abierto; si era el que se quitó, se abre el anterior.
  if (!component.points.length) selectedPoint = null;
  else if (selectedPoint !== null && index <= selectedPoint) selectedPoint = Math.max(0, selectedPoint - 1);
  save();
  refresh();
  buildPanel();
}

// ---------- Panel ----------

const helpUpdaters = [];
const fieldSetters = {};
const fmt = (value, decimals) => value.toLocaleString(LOCALE, { maximumFractionDigits: decimals, useGrouping: false });
const parse = (text) => {
  const value = Number(String(text).trim().replace(",", "."));
  return text.trim() === "" || !Number.isFinite(value) ? null : value;
};

/**
 * Arma los paneles: el del plan siempre y el del componente abierto. Cada uno conserva el desplazamiento
 * mientras muestra lo mismo (al pasar a otro componente vuelve arriba).
 */
function buildPanel() {
  helpUpdaters.length = 0;
  for (const key of Object.keys(fieldSetters)) delete fieldSetters[key];
  fillPanel($("plan-body"), current.id, () => {
    if (document.activeElement !== $("plan-name")) $("plan-name").value = current.name;
    fitName();
    buildPlanBody($("plan-body"));
  });
  const component = selected();
  if (component) {
    const container = $("component-params");
    fillPanel(container, `${current.id}/${selectedId}/${selectedPoint}`, () => {
      buildComponentHeader(component);
      if (selectedPoint === null) partsRow(container, component);
      if (component.type === "map") buildMapParams(container, component);
      else if (component.type === "corridor") buildCorridorParams(container, component);
      else if (component.type === "orbit") buildOrbitParams(container, component);
      else if (component.type === "waypoints" && component.points[selectedPoint]) buildWaypointParams(container, component, selectedPoint);
      else if (component.type === "waypoints") buildWaypointsParams(container, component);
      else if (component.type === "photo") buildPhotoParams(container, component);
      else if (component.type === "pano") buildPanoParams(container, component);
      else if (component.type === "facade") buildFacadeParams(container, component);
      else if (component.type === "commands") buildCommandsParams(container, component);
      else if (component.type === "zone") buildZoneParams(container, component);
      else if (component.type === "gcp") controlPoints.buildPanel(container, component, selectedPoint);
      else buildUnknownParams(container, component);
      if (selectedPoint === null) templates.row(container, component);
    });
  }
  helpUpdaters.forEach((update) => update());
}

function fillPanel(container, shown, build) {
  const scroll = container.dataset.shown === shown ? container.scrollTop : 0;
  container.dataset.shown = shown;
  container.replaceChildren();
  build();
  foldSections(container);
  container.scrollTop = scroll;
}

/** Secciones plegadas (por título), como en Dronelink; se recuerdan en este navegador. */
const FOLDED_KEY = "mini4pro.foldedSections";
const folded = new Set(
  (() => {
    try {
      return JSON.parse(storage.get(FOLDED_KEY) || "[]");
    } catch {
      return [];
    }
  })(),
);

/** Junta lo que sigue a cada título de sección en un bloque que se pliega al tocar el título. */
/** Número y unidad juntos ("75 %", "196 fotos" no se parten) y el punto separador al final de la línea, no al principio. */
function keepTogether(text) {
  return text.replace(/(\d) (?=\S)/g, "$1\u00a0").replace(/ · /g, "\u00a0· ");
}

function foldSections(container) {
  for (const title of [...container.children].filter((el) => el.classList.contains("section-title"))) {
    const body = document.createElement("div");
    body.className = "section-body";
    while (title.nextElementSibling && !title.nextElementSibling.classList.contains("section-title")) body.append(title.nextElementSibling);
    title.after(body);
    const key = title.textContent;
    title.classList.add("foldable");
    title.tabIndex = 0;
    title.setAttribute("role", "button");
    const apply = () => {
      const off = folded.has(key);
      title.classList.toggle("folded", off);
      title.setAttribute("aria-expanded", String(!off));
      title.title = off ? "Mostrar" : "Plegar";
      body.hidden = off;
    };
    const toggle = () => {
      if (folded.has(key)) folded.delete(key);
      else folded.add(key);
      storage.set(FOLDED_KEY, JSON.stringify([...folded]));
      apply();
    };
    title.addEventListener("click", toggle);
    title.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      toggle();
    });
    apply();
  }
}

/** Texto de ayuda suelto dentro de una sección. */
function note(params, text) {
  const el = document.createElement("div");
  el.className = "section-note";
  el.textContent = text;
  params.append(el);
}

function section(params, title) {
  const el = document.createElement("div");
  el.className = "section-title";
  el.textContent = title;
  params.append(el);
}

/** 5 → "5", 0,7 → "0.7": segundos entre fotos. */
const secondsText = (value) => num(value, value % 1 ? 1 : 0);

/** Lo que se gana y lo que tarda la cámara con cada tamaño de foto (ficha de DJI, modo Temporizado). */
const photoSizeHelp = (c) =>
  c.photoSize === "12mp"
    ? `Menos detalle; la cámara puede tomar una foto cada ${secondsText(minPhotoInterval("12mp", c.drone))} s`
    : `Más detalle; la cámara necesita al menos ${secondsText(minPhotoInterval("48mp", c.drone))} s entre fotos`;

/** "en 48 MP no menos de 5 s"; en un dron con un solo tamaño, "no menos de 0.7 s". */
const intervalLimit = (c) =>
  `${hasPhotoSizes(c.drone) ? `en ${photoSizeLabel(c.drone, c.photoSize)} ` : ""}no menos de ${secondsText(minPhotoInterval(c.photoSize, c.drone))} s`;

const capitalize = (text) => text.charAt(0).toUpperCase() + text.slice(1);

/**
 * El tamaño de foto, con los megapíxeles del dron de la misión. Un dron con un solo tamaño (Mavic 3E,
 * Matrice 30…) no tiene la opción. Con `intervalKey` (el tiempo entre fotos del componente), al
 * cambiarlo ese tiempo nunca queda por debajo de lo que aguanta la cámara, y si estaba en lo más
 * rápido del otro tamaño pasa a lo más rápido de este.
 */
function photoSizeParam(params, c, intervalKey = null) {
  if (!hasPhotoSizes(c.drone)) return;
  choiceParam(params, c, {
    key: "photoSize",
    label: "Tamaño de foto",
    options: PHOTO_SIZES.map(([value]) => [value, photoSizeLabel(c.drone, value)]),
    rebuild: intervalKey !== null,
    help: () => photoSizeHelp(c),
    onChange: (value) => {
      if (!intervalKey) return;
      c[intervalKey] = switchedInterval(c[intervalKey], value === "12mp" ? "48mp" : "12mp", value, c.drone);
    },
  });
}

/** El tiempo entre fotos (`key`), desde lo que aguanta la cámara en el tamaño de foto del componente. */
function photoIntervalParam(params, c, { key, label, help }) {
  const min = minPhotoInterval(c.photoSize, c.drone);
  // Uno guardado antes de este límite (o en otra versión) se muestra como de verdad se vuela.
  c[key] = captureInterval(c);
  numberParam(params, c, { key, label, unit: "s", min, max: 60, step: min % 1 ? 0.1 : 0.5, decimals: 1, help });
}

/** Con qué velocidad volará un mapa o un corredor, y por qué, si no es la máxima. */
function paceHelp(c, plan) {
  if (!plan) return "";
  if (plan.cameraStops) {
    const fixes = hasPhotoSizes(c.drone) ? `, baja el traslape frontal o usa ${photoSizeLabel(c.drone, "12mp")}` : " o baja el traslape frontal";
    return `La cámara no alcanza ni a ${num(PhotoPace.MIN_SPEED * KMH, 1)} km/h con una foto cada ${num(plan.photoSpacing, 1)} m: se detendrá en cada foto. Sube la altura${fixes}`;
  }
  const limited = plan.speed < c.maxSpeed - 0.05;
  const interval = captureInterval(c);
  const pace = `Volará a ${num(plan.speed * KMH, 1)} km/h${limited ? `, para dejarle ${num(interval, interval % 1 ? 1 : 0)} s a la cámara entre fotos` : ""}`;
  return plan.speed > droneOf(c.drone).maxSpeed + 0.05 ? `${pace}. ${speedLimit(c.drone)}` : pace;
}

/** El aviso de que el dron de la misión no llega a esa velocidad en modo Normal. */
const speedLimit = (drone) => `El ${droneName(drone)} vuela hasta ${num(droneOf(drone).maxSpeed * KMH)} km/h en modo Normal: irá más lento y tardará más`;

/** La cámara y los límites del dron de la misión. Igual que droneHelp en el editor del teléfono. */
function droneHelp(plan) {
  const drone = droneOf(plan.drone);
  const photo = (size) => `${photoSizeLabel(drone, size)} (una cada ${secondsText(minPhotoInterval(size, drone))} s)`;
  const camera = hasPhotoSizes(drone) ? `Foto de ${photo("48mp")} o ${photo("12mp")}` : `Foto de ${photo("12mp")}`;
  const lines = [`${camera}, hasta ${num(drone.maxSpeed * KMH)} km/h, unos ${num(drone.batteryMinutes)} min por batería`];
  if (!drone.tested) lines.push("Sin probar en vuelo con la app: los datos son de la ficha de DJI. Pruébala primero en el simulador");
  return lines.join(". ");
}

/** Guarda un cambio de un parámetro de opciones; con `rebuild`, redibuja el panel (cambian los campos visibles). */
function setChoice(obj, key, value, { rebuild = false, onChange } = {}) {
  remember();
  obj[key] = value;
  onChange?.(value);
  save();
  if (rebuild) {
    // Puede cambiar también lo que se arrastra en el mapa (la flecha de la panorámica).
    refresh();
    buildPanel();
  } else {
    redrawShapes();
  }
}

/**
 * Un parámetro numérico de `obj` (el componente abierto o el plan). Se aplica mientras se escribe
 * si está dentro de los límites; si no, se avisa en amarillo y al salir del campo se corrige.
 * Con `optional`, vacío vale null. Con `scale`, se muestra el valor guardado multiplicado (por
 * ejemplo m/s × 3,6 = km/h); `min` y `max` van en las unidades que se muestran. Con `handles`,
 * también se redibujan los puntos del mapa (cuando el valor se ve en ellos, como el rumbo). `limits`
 * da [min, max] cuando dependen de otro valor.
 */
function numberParam(params, obj, { key, label, unit = "", min, max, limits, step = 1, decimals = 0, scale = 1, slider = false, optional = false, placeholder = "", help, handles = false }) {
  if (limits) [min, max] = limits();
  const el = document.createElement("div");
  el.className = `param${placeholder.length > 14 ? " long-placeholder" : ""}`;
  el.innerHTML = `
    <div class="param-head">
      <label></label>
      <div class="value-box"><input inputmode="decimal" autocomplete="off" /><span class="unit"></span></div>
    </div>
    ${slider ? `<input type="range" min="${min}" max="${max}" step="${step}" />` : ""}
    <div class="help"></div>`;
  const id = `param-${key}`;
  const input = el.querySelector(".value-box input");
  const box = el.querySelector(".value-box");
  const range = el.querySelector('input[type="range"]');
  const helpEl = el.querySelector(".help");
  el.querySelector("label").textContent = label;
  el.querySelector("label").htmlFor = id;
  input.id = id;
  input.placeholder = placeholder;
  el.querySelector(".unit").textContent = unit;

  let error = null;
  let snapshot = null;
  const shown = (value) => (value === null || value === undefined ? null : value * scale);
  const show = (value) => {
    const display = shown(value);
    input.value = display === null ? "" : fmt(display, decimals);
    if (range) range.value = display ?? min;
  };
  const showHelp = () => {
    const text = error ?? help?.() ?? "";
    helpEl.textContent = text;
    helpEl.hidden = !text;
    helpEl.classList.toggle("warn", Boolean(error));
    box.classList.toggle("invalid", Boolean(error));
  };
  const begin = () => {
    snapshot ??= { plan: clone(current), value: obj[key] };
  };
  const commit = () => {
    if (snapshot && snapshot.value !== obj[key]) remember(snapshot.plan);
    snapshot = null;
    save();
    redrawShapes();
    if (handles) drawHandles();
  };
  const apply = (display) => {
    obj[key] = display === null ? null : display / scale;
    redrawShapes();
    if (handles) drawHandles();
  };

  show(obj[key]);
  fieldSetters[key] = show;
  helpUpdaters.push(showHelp);
  if (limits) {
    helpUpdaters.push(() => {
      [min, max] = limits();
      if (!range || (Number(range.min) === min && Number(range.max) === max)) return;
      Object.assign(range, { min, max });
      range.value = shown(obj[key]) ?? min;
    });
  }

  input.addEventListener("focus", begin);
  input.addEventListener("input", () => {
    begin();
    const value = parse(input.value);
    if (value === null && optional && input.value.trim() === "") {
      error = null;
      apply(null);
    } else if (value !== null && value >= min && value <= max) {
      error = null;
      if (range) range.value = value;
      apply(value);
    } else {
      error = `Escoge entre ${fmt(min, decimals)} y ${fmt(max, decimals)} ${unit}`.trim();
      showHelp();
    }
  });
  input.addEventListener("blur", () => {
    if (!snapshot) return;
    if (error) {
      const value = parse(input.value);
      const fixed = value === null ? obj[key] : Math.min(max, Math.max(min, value)) / scale;
      error = null;
      show(fixed);
      obj[key] = fixed;
    } else {
      show(obj[key]);
    }
    commit();
  });
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") input.blur();
    if (event.key === "Escape") {
      if (snapshot) obj[key] = snapshot.value;
      error = null;
      show(obj[key]);
      snapshot = null;
      redrawShapes();
      input.blur();
      event.stopPropagation();
    }
  });
  range?.addEventListener("pointerdown", begin);
  range?.addEventListener("focus", begin);
  range?.addEventListener("input", () => {
    begin();
    const value = Number(range.value);
    input.value = fmt(value, decimals);
    error = null;
    apply(value);
  });
  range?.addEventListener("change", commit);
  params.append(el);
  return { show };
}

function choiceParam(params, obj, { key, label, options, help, rebuild, onChange }) {
  const el = document.createElement("div");
  el.className = "param";
  el.innerHTML = `<div class="label"></div><div class="segmented"></div><div class="help"></div>`;
  el.querySelector(".label").textContent = label;
  const segmented = el.querySelector(".segmented");
  const helpEl = el.querySelector(".help");
  const showHelp = () => {
    const text = help?.() ?? "";
    helpEl.textContent = text;
    helpEl.hidden = !text;
  };
  const buttons = options.map(([value, text]) => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = text;
    button.classList.toggle("selected", obj[key] === value);
    button.addEventListener("click", () => {
      if (obj[key] === value) return;
      buttons.forEach((b) => b.classList.toggle("selected", b === button));
      setChoice(obj, key, value, { rebuild, onChange });
    });
    segmented.append(button);
    return button;
  });
  helpUpdaters.push(showHelp);
  params.append(el);
}

/** Una lista desplegable, para opciones largas. Con `unset`, la primera opción es "Sin cambiar" (null). */
function selectParam(params, obj, { key, label, options, unset = false, help, rebuild, onChange }) {
  const el = document.createElement("div");
  el.className = "param";
  el.innerHTML = `
    <div class="param-head">
      <label></label>
      <div class="select-box"><select></select></div>
    </div>
    <div class="help"></div>`;
  const select = el.querySelector("select");
  const helpEl = el.querySelector(".help");
  select.id = `param-${key}`;
  el.querySelector("label").textContent = label;
  el.querySelector("label").htmlFor = select.id;
  const all = unset ? [[null, "Sin cambiar"], ...options] : options;
  all.forEach(([value, text], i) => {
    const option = new Option(text, String(i));
    option.selected = obj[key] === value;
    select.append(option);
  });
  el.querySelector(".select-box").classList.toggle("unset", obj[key] === null);
  select.addEventListener("change", () => {
    const value = all[Number(select.value)][0];
    el.querySelector(".select-box").classList.toggle("unset", value === null);
    setChoice(obj, key, value, { rebuild, onChange });
  });
  const showHelp = () => {
    const text = help?.() ?? "";
    helpEl.textContent = text;
    helpEl.hidden = !text;
  };
  helpUpdaters.push(showHelp);
  params.append(el);
}

/** Un interruptor de sí o no. `help` puede ser una función: se actualiza cuando cambia la misión. */
function toggleParam(params, obj, { key, label, help, rebuild = false, onChange, change }) {
  const el = document.createElement("label");
  el.className = "param toggle";
  el.innerHTML = `
    <span class="toggle-text"><span class="label"></span><span class="help"></span></span>
    <input type="checkbox" role="switch" />`;
  el.querySelector(".label").textContent = label;
  const showHelp = () => (el.querySelector(".help").textContent = (typeof help === "function" ? help() : help) ?? "");
  showHelp();
  if (typeof help === "function") helpUpdaters.push(showHelp);
  const input = el.querySelector("input");
  input.id = `param-${key}`;
  input.checked = Boolean(obj[key]);
  input.addEventListener("change", () => (change ? change(input.checked) : setChoice(obj, key, input.checked, { rebuild, onChange })));
  params.append(el);
}

function buttonParam(params, label, onClick) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "button outline small wide param-button";
  button.textContent = label;
  button.addEventListener("click", onClick);
  params.append(button);
  return button;
}

/** Botones uno al lado del otro; los que no tienen acción quedan apagados. */
function buttonRow(params, buttons) {
  const row = document.createElement("div");
  row.className = "button-row";
  for (const [label, onClick] of buttons) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "button outline small";
    button.textContent = label;
    button.disabled = !onClick;
    if (onClick) button.addEventListener("click", onClick);
    row.append(button);
  }
  params.append(row);
}

// ---------- Puntos de control ----------

/** Los puntos de control: sus blancos en el mapa, su panel y sus archivos de coordenadas. */
const controlPoints = createControlPoints({
  map,
  plan: () => current,
  selectedPoint: () => selectedPoint,
  selectPoint,
  editGeometry,
  remember,
  save,
  redrawShapes,
  drawHandles,
  draggable,
  addHandle,
  fitTo,
  distanceText,
  keepTogether,
  debounced,
  toast,
  section,
  note,
  buttonParam,
  buttonRow,
  numberParam,
  choiceParam,
  checkLine,
  toolDialog,
  helpUpdaters,
  fieldSetters,
  /** Guarda un archivo con el nombre de la misión y lo que lleva dentro. */
  download(what, extension, text, type) {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([text], { type }));
    link.download = `${current.name.replace(/[\\/:*?"<>|]+/g, " ").trim() || "Misión"} ${what}.${extension}`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
    toast(`Exportado ${link.download}`);
  },
});

// ---------- Panel del plan ----------

function buildPlanBody(body) {
  if (planResult?.flown) {
    const play = buttonParam(body, "Ver el vuelo", () => openPreview());
    play.className = "button primary small wide preview-button";
    play.insertAdjacentHTML("afterbegin", '<svg><use href="#i-play" /></svg>');
  }
  if (comparison?.planId === current.id) {
    section(body, "PLAN CONTRA VUELO");
    const compare = document.createElement("div");
    compare.className = "review compare";
    body.append(compare);
    helpUpdaters.push(() => scheduleComparison(compare));
  }
  if (coverage?.planId === current.id) {
    section(body, "FOTOS DEL VUELO");
    const box = document.createElement("div");
    box.className = "review compare";
    body.append(box);
    helpUpdaters.push(() => scheduleCoverage(box));
  }
  section(body, "DRON");
  const droneBefore = current.drone;
  selectParam(body, current, {
    key: "drone",
    label: "Dron",
    options: DRONES.map((d) => [d.key, d.label]),
    rebuild: true,
    help: () => droneHelp(current),
    onChange: (value) => {
      // setChoice ya lo puso: se vuelve al anterior para pasar los tiempos entre fotos al nuevo.
      current.drone = droneBefore;
      setPlanDrone(current, value);
      storage.set(DRONE_KEY, value);
    },
  });

  section(body, "COMPONENTES");
  if (current.components.length === 0) {
    note(
      body,
      "La misión está vacía. Añade un mapa (un área para fotografiar), un corredor (franjas a lo largo de un río o un camino), una órbita (un círculo alrededor de algo), waypoints (un recorrido por puntos), una foto o una panorámica.",
    );
  }
  current.components.forEach((component, index) => {
    const card = document.createElement("button");
    card.type = "button";
    card.className = `component-card${component.enabled ? "" : " off"}${component.id === selectedId ? " selected" : ""}`;
    card.innerHTML = `
      <span class="component-icon"><svg><use href="#i-${typeIcon(component)}" /></svg><span class="n">${index + 1}</span></span>
      <span class="body"><span class="name"></span><span class="meta"></span></span>
      <svg class="chevron"><use href="#i-chevron" /></svg>`;
    const meta = card.querySelector(".meta");
    const refreshCard = () => {
      card.querySelector(".name").textContent = componentName(component);
      meta.textContent = keepTogether(componentSummary(component) + (component.enabled || neverFlies(component) ? "" : " · no se vuela"));
    };
    refreshCard();
    helpUpdaters.push(refreshCard);
    card.addEventListener("click", () => showView(component.id));
    body.append(card);
  });

  const add = document.createElement("button");
  add.type = "button";
  add.id = "add-component";
  add.className = "button outline small add-button";
  add.innerHTML = '<svg><use href="#i-add" /></svg>Añadir';
  add.addEventListener("click", (event) => {
    event.stopPropagation();
    toggleAddMenu(add, [
      ["grid", "Mapa", "Un área para fotografiar en líneas", () => addComponent(newMapComponent())],
      ["corridor", "Corredor", "Franjas a lo largo de un río, un camino o una costa", () => addComponent(newCorridorComponent())],
      ["orbit", "Órbita", "Un círculo alrededor de un punto", () => addComponent(newOrbitComponent())],
      ["waypoints", "Waypoints", "Un recorrido por puntos, con foto o espera en cada uno", () => addComponent(newWaypointsComponent())],
      ["camera", "Foto", "Una foto desde un punto, mirando hacia donde quieras", () => addComponent(newPhotoComponent())],
      ["pano", "Panorámica", "Esfera, 180°, angular o vertical desde un punto", () => addComponent(newPanoComponent())],
      ["facade", "Fachada", "Fotos frente a un lado de un edificio, por columnas o filas", () => addComponent(newFacadeComponent())],
      ["inspection", "Inspección", "Alrededor de una torre, un tanque o un edificio", () => addComponent(newFacadeComponent("polygon"))],
      ["commands", "Comandos", "Esperar, fotos, video, gimbal, girar o cambiar de altura, en orden", () => addComponent(newCommandsComponent())],
      ["zone", "Zona restringida", "Por donde el dron no debe pasar: los caminos la rodean", () => addComponent(newZoneComponent())],
      ["gcp", "Puntos de control", "Los blancos en el suelo con coordenadas medidas, para fotogrametría precisa", openControlPoints],
      ["upload", "Desde un archivo", "KML o KMZ de Google Earth, Dronelink o DJI, un plan .dronelink, un GPX o un CSV de Litchi", () => importKml("component")],
    ]);
    $("add-menu")?.scrollIntoView({ block: "nearest" });
  });
  body.append(add);

  section(body, "ESTIMADO");
  const estimate = document.createElement("div");
  estimate.className = "estimate";
  body.append(estimate);
  helpUpdaters.push(() => renderEstimate(estimate));

  section(body, "REVISIÓN ANTES DE VOLAR");
  const review = document.createElement("div");
  review.className = "review";
  body.append(review);
  helpUpdaters.push(() => scheduleReview(review));

  section(body, "AL TERMINAR Y ENTRE COMPONENTES");
  choiceParam(body, current, {
    key: "finishAction",
    label: "Al terminar la misión",
    options: FINISH_ACTIONS,
    help: () =>
      ({
        HOVER: "Se queda en el aire donde terminó",
        GO_HOME: "Vuelve al despegue y aterriza",
        LAND: "Aterriza donde terminó",
      })[current.finishAction],
  });
  numberParam(body, current, {
    key: "transitSpeed",
    label: "Velocidad entre componentes",
    unit: "km/h",
    scale: KMH,
    min: 3,
    max: 54,
    step: 0.5,
    decimals: 1,
    help: () => "Al ir del despegue al primero, de uno al siguiente y al volver",
  });
  note(body, "La H es el despegue: arrástrala a donde vas a despegar. Cada componente empieza en el punto más cerca de donde viene el dron, salvo que muevas su pin.");
  if (current.takeoff) {
    buttonParam(body, "Volver al despegue automático", () => {
      const before = takeoffOf(current);
      editGeometry(() => (current.takeoff = null));
      buildPanel();
      roofsFollow(before);
    }).title = "La H vuelve junto al primer componente";
  }
}

/**
 * Ver el vuelo desde este componente o solo este, como en el teléfono, que además los vuela así
 * (el botón ⟳ de la tarjeta de la misión) y en vuelo puede repetir uno y volver a donde iba.
 */
function partsRow(params, component) {
  const flyable = MissionParts.flyable(current);
  if (flyable.length < 2 || !flyable.some((item) => item.component.id === component.id)) return;
  const from = MissionParts.parts(current, component.id, "from");
  const row = document.createElement("div");
  row.className = "button-row parts-row";
  const add = (label, parts, primary) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `button ${primary ? "primary" : "outline"} small`;
    button.textContent = label;
    if (primary) button.insertAdjacentHTML("afterbegin", '<svg><use href="#i-play" /></svg>');
    button.title = `Ver el vuelo: ${MissionParts.describe(current, parts)}`;
    button.addEventListener("click", () => openPreview(parts));
    row.append(button);
  };
  if (from.length > 1) add("Ver desde aquí", from, true);
  add("Ver solo este", [component.id], from.length === 1);
  if (from.length === 1) row.classList.add("single");
  params.append(row);
}

/** Tiempo de cada tramo del plan, como el "Mission Estimate" de Dronelink. */
function renderEstimate(el) {
  const rows = [];
  const row = (label, seconds, meters, kind = "") => rows.push({ label, seconds, meters, kind });
  for (const item of planResult.items) {
    if (!item.component.enabled || !item.result) continue;
    const name = `${item.number}. ${componentName(item.component)}`;
    if (item.approach) {
      const around = item.approach.via.length ? " (rodea una zona)" : "";
      // El despegue de DJI va en la misma fila que la subida y el tránsito hasta el primer componente.
      const takeoff = item.approach.kind === "takeoff";
      row(`${takeoff ? "Despegue " : ""}→ ${name}${around}`, item.approach.durationSeconds + (takeoff ? planResult.takeoffSeconds : 0), item.approach.lengthMeters, "transit");
    }
    row(name, item.result.durationSeconds, item.result.lengthMeters);
  }
  if (planResult.home) row(`Regreso al despegue${planResult.home.via.length ? " (rodea una zona)" : ""}`, planResult.home.durationSeconds, planResult.home.lengthMeters, "transit");
  if (planResult.landingSeconds) row("Aterrizaje", planResult.landingSeconds, 0, "transit");
  el.innerHTML = rows.length
    ? rows
        .map(
          (r) =>
            `<div class="estimate-row ${r.kind}"><span class="label"></span><span class="dist">${r.meters ? distanceText(r.meters) : ""}</span><span class="time">${formatDuration(r.seconds)}</span></div>`,
        )
        .join("")
    : '<div class="section-note">Marca un área, una órbita o unos puntos para ver el tiempo de vuelo.</div>';
  el.querySelectorAll(".estimate-row .label").forEach((span, i) => (span.textContent = rows[i].label));
}

// ---------- Revisión antes de volar ----------

/** El pronóstico bajado para un lugar (redondeado a ~1 km): {key, hours, at, error}. */
let forecast = null;
let forecastLoading = null;
/** La hora del pronóstico que se mira (ms); null = la de ahora. */
let forecastHour = null;
let reviewTimer = 0;
/** El anillo en el mapa del punto de la revisión que se tocó. */
let reviewMarker = null;
const FORECAST_FRESH_MS = 30 * 60000;
const FORECAST_RETRY_MS = 30000;

/** La revisión se rehace un momento después del último cambio, para no frenar al arrastrar. */
function scheduleReview(el) {
  clearTimeout(reviewTimer);
  reviewTimer = setTimeout(() => renderReview(el), 250);
}

const hourText = (ms) => new Date(ms).toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const CHECK_MARKS = { ok: "✓", warn: "!", block: "✕", bad: "✕", info: "•" };

/** Una línea de la revisión; con `position`, al tocarla se ve ese punto en el mapa. */
function checkLine(level, text, position = null) {
  const row = document.createElement(position ? "button" : "div");
  if (position) {
    row.type = "button";
    row.title = "Ver en el mapa";
    row.addEventListener("click", () => showReviewPoint(position));
  }
  row.className = `check ${level}`;
  row.innerHTML = '<span class="mark" aria-hidden="true"></span><span class="text"></span>';
  row.querySelector(".mark").textContent = CHECK_MARKS[level];
  row.querySelector(".text").textContent = keepTogether(text);
  return row;
}

function showReviewPoint(position) {
  reviewMarker?.remove();
  reviewMarker = L.circleMarker(position, { radius: 14, color: "#ffffff", weight: 3, fill: false, interactive: false, className: "review-ring" }).addTo(map);
  map.setView(position, Math.max(map.getZoom(), 17));
  const marker = reviewMarker;
  setTimeout(() => {
    marker.remove();
    if (reviewMarker === marker) reviewMarker = null;
  }, 4000);
}

/**
 * La revisión antes de volar, como la de Waypoint Studio: la ruta sobre el terreno (lo más bajo,
 * más de 120 m, lomas que tapan la señal, lo más lejos), el pronóstico de Open-Meteo hora por hora
 * a la altura de la misión y la luz del sol.
 */
function renderReview(el) {
  if (!el.isConnected || !current) return;
  const timeline = planResult?.flown ? FlightPreview.timeline(current) : null;
  const takeoff = timeline?.takeoff;
  if (!takeoff) {
    el.replaceChildren(checkLine("info", "Marca la misión en el mapa para revisar la ruta sobre el terreno, el viento y el sol."));
    return;
  }
  const route = document.createElement("div");
  route.className = "checks";
  // Lo más grave primero, sea del terreno o de la FAA.
  const rank = { block: 0, bad: 0, warn: 1, info: 2, ok: 3 };
  const lines = [...routeChecks(timeline), ...faaChecks(timeline)].sort((a, b) => rank[a.level] - rank[b.level]);
  route.append(...lines.map(({ level, text, position }) => checkLine(level, text, position)));
  el.replaceChildren(route, forecastBlock(timeline, takeoff));
}

function routeChecks(timeline) {
  const waiting = () => [{ level: "info", text: terrainLoading() ? "Bajando los datos del terreno de la zona…" : "Sin datos del terreno de esta zona: revisa la conexión a internet" }];
  const base = terrain.elevation(timeline.takeoff);
  if (base === null) return waiting();
  try {
    return RouteCheck.issues(RouteCheck.check(current, timeline, TerrainFollow.reference(terrain, base)));
  } catch (error) {
    if (error instanceof TerrainMissingError) return waiting();
    throw error;
  }
}

/** La ruta contra los límites de altura de la FAA; baja los de la zona si hace falta. */
function faaChecks(timeline) {
  const plan = current;
  const tiles = FaaTiles.ofRoute(timeline);
  faaSource.ensure(tiles, () => current === plan && helpUpdaters.forEach((update) => update()));
  if (faaSource.pending(tiles)) return [{ level: "info", text: "Buscando los límites de altura de la FAA…" }];
  const base = terrain.elevation(timeline.takeoff);
  const ground = base === null ? null : TerrainFollow.reference(terrain, base);
  return FaaCeiling.issues(FaaCeiling.check(current, timeline, ground, faaSource.tile), Date.now());
}

/** El pronóstico para el despegue (lo baja si hace falta) y la luz del sol a esa hora. */
function forecastBlock(timeline, takeoff) {
  const box = document.createElement("div");
  box.className = "forecast";
  const key = takeoff.map((v) => v.toFixed(2)).join(",");
  const fresh = forecast?.key === key && Date.now() - forecast.at < (forecast.error ? FORECAST_RETRY_MS : FORECAST_FRESH_MS);
  if (!fresh) loadForecast(takeoff, key);
  const now = Date.now();
  const hours = forecast?.key === key ? forecast.hours.filter((h) => h.time + 3600000 > now).slice(0, 24) : [];
  const altitude = Math.round(Weather.altitudeOf(timeline));
  const chosen = (forecastHour !== null && Weather.hourAt(hours, forecastHour)) || hours[0] || null;
  const when = chosen ? Math.max(chosen.time, now) : now;
  if (hours.length) {
    const strip = document.createElement("div");
    strip.className = "forecast-hours";
    strip.setAttribute("role", "group");
    strip.setAttribute("aria-label", "Pronóstico hora por hora");
    for (const hour of hours) {
      const cell = document.createElement("button");
      cell.type = "button";
      const wind = Weather.windAt(hour, altitude);
      cell.className = `hour ${Weather.level(hour, altitude, current?.drone)}${hour === chosen ? " selected" : ""}`;
      cell.title = Weather.issues(hour, altitude, current?.drone).map((i) => i.text).join("\n");
      cell.innerHTML = '<span class="t"></span><span class="w"></span><span class="g"></span><span class="r"></span>';
      cell.querySelector(".t").textContent = hour.time <= now ? "Ahora" : hourText(hour.time);
      cell.querySelector(".w").textContent = num(wind, 1);
      cell.querySelector(".g").textContent = hour.gust === null ? "" : num(hour.gust, 1);
      cell.querySelector(".r").textContent = hour.rain === null ? "" : `${num(hour.rain)} %`;
      cell.addEventListener("click", () => {
        forecastHour = hour.time;
        box.replaceWith(forecastBlock(timeline, takeoff));
      });
      strip.append(cell);
    }
    box.append(strip);
    const legend = document.createElement("div");
    legend.className = "forecast-legend";
    legend.textContent = `Viento a ${num(altitude)} m (lo más alto de la misión), ráfagas en m/s y probabilidad de lluvia, de Open-Meteo`;
    box.append(legend);
  }
  const checks = document.createElement("div");
  checks.className = "checks";
  if (chosen) {
    const at = chosen.time <= now ? "Ahora" : `A las ${hourText(chosen.time)}`;
    checks.append(...Weather.issues(chosen, altitude, current?.drone).map(({ level, text }, i) => checkLine(level, i === 0 ? `${at}: ${text.charAt(0).toLowerCase()}${text.slice(1)}` : text)));
  } else if (forecast?.key === key && forecast.error) {
    const row = checkLine("info", "Sin pronóstico del tiempo: revisa la conexión a internet");
    checks.append(row);
  } else {
    checks.append(checkLine("info", "Bajando el pronóstico del tiempo…"));
  }
  checks.append(...sunChecks(takeoff, when));
  box.append(checks);
  return box;
}

/** La luz del sol el día de `time`, y si a esa hora ya es de noche (la FAA pide luz anticolisión). */
function sunChecks(position, time) {
  const sun = Sun.times(time, position);
  const lines = [];
  const phase = Sun.phase(sun, time);
  if (phase !== "day") {
    lines.push({ level: "warn", text: `${phase === "night" ? "De noche" : "En el crepúsculo"}: la FAA pide una luz anticolisión visible a 3 millas` });
  }
  if (sun.sunrise !== null && sun.sunset !== null) {
    const day = new Date(time).toDateString() === new Date().toDateString() ? "Hoy" : new Date(time).toLocaleDateString(LOCALE, { weekday: "long" });
    lines.push({
      level: "info",
      text: `${day.charAt(0).toUpperCase()}${day.slice(1)} el sol sale a las ${hourText(sun.sunrise)} y se pone a las ${hourText(sun.sunset)}; hora dorada desde las ${hourText(sun.goldenEvening)}, luz hasta las ${hourText(sun.dusk)}`,
    });
  }
  return lines.map(({ level, text }) => checkLine(level, text));
}

async function loadForecast(position, key) {
  if (forecastLoading === key) return;
  forecastLoading = key;
  try {
    const response = await fetch(Weather.url(position));
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    forecast = { key, hours: Weather.parse(await response.json()), at: Date.now(), error: null };
    if (!forecast.hours.length) forecast.error = "vacío";
  } catch (error) {
    forecast = { key, hours: [], at: Date.now(), error: String(error) };
  } finally {
    forecastLoading = null;
  }
  helpUpdaters.forEach((update) => update());
}

/** Las horas del pronóstico en el despegue, para el informe: las que ya están o, si no, las baja. */
async function loadHours(takeoff) {
  const key = takeoff.map((v) => v.toFixed(2)).join(",");
  if (forecast?.key !== key || forecast.error || Date.now() - forecast.at > FORECAST_FRESH_MS) await loadForecast(takeoff, key);
  // Si la revisión ya las estaba bajando, se espera por esas.
  while (forecastLoading === key) await new Promise((resolve) => setTimeout(resolve, 200));
  return forecast?.key === key ? forecast.hours : [];
}

// ---------- Plan contra vuelo real ----------

/** El vuelo cargado para comparar con el plan abierto: {planId, name, log, result}; null si no hay. */
let comparison = null;
let compareTimer = 0;
const compareLayer = L.layerGroup();
const BAND_COLORS = { near: "#3ddc84", fair: "#ffc107", far: "#ff9500", away: "#9aa0a6" };
const MISSED_COLOR = "#ff453a";
const LOG_SOURCES = {
  Mini4Pro: "registro de la app Mini4Pro",
  AirData: "AirData",
  Litchi: "Litchi",
  FlightReader: "FlightReader o PhantomHelp",
  CSV: "CSV",
  GPX: "GPX",
};

function pickFlightLog() {
  $("flight-file").click();
}

$("flight-file").addEventListener("change", async (event) => {
  const file = event.target.files[0];
  event.target.value = "";
  if (!file || !current) return;
  let log = null;
  try {
    log = parseFlightLog(await file.text());
  } catch {
    log = null;
  }
  const located = log?.samples.filter((s) => s.position && !(s.position[0] === 0 && s.position[1] === 0)) ?? [];
  if (located.length < 2) {
    toast("Ese archivo no parece un registro de vuelo con posiciones (CSV de la app, AirData, Litchi, FlightReader o GPX)", true);
    return;
  }
  comparison = { planId: current.id, name: file.name, log, result: null };
  computeComparison();
  buildPanel();
  fitTo([...planPoints(current), ...located.map((s) => s.position)]);
  if (!comparison.result) toast("El vuelo no pasa cerca de esta misión", true);
});

function clearComparison() {
  clearTimeout(compareTimer);
  comparison = null;
  compareLayer.clearLayers();
  map.removeLayer(compareLayer);
}

function computeComparison() {
  if (!comparison || !current) return;
  const timeline = planResult?.flown ? FlightPreview.timeline(current) : null;
  comparison.result = timeline ? FlightCompare.compare(timeline, comparison.log.samples) : null;
  drawComparison();
}

/** El recorrido volado, de color según lo lejos que pasó de la ruta, y lo que faltó en rojo. */
function drawComparison() {
  compareLayer.clearLayers();
  const result = comparison?.result;
  if (!result) {
    map.removeLayer(compareLayer);
    return;
  }
  for (const run of result.missed) {
    if (run.length > 1) L.polyline(run, { color: MISSED_COLOR, weight: 6, opacity: 0.9, dashArray: "2 8", lineCap: "round", interactive: false }).addTo(compareLayer);
    else L.circleMarker(run[0], { radius: 4, color: MISSED_COLOR, weight: 2, fillOpacity: 0.9, interactive: false }).addTo(compareLayer);
  }
  // Un trazo por tramo del mismo color, cada uno empieza donde termina el anterior.
  let points = [];
  let band = null;
  const flush = () => {
    if (points.length > 1) {
      L.polyline(points, {
        color: BAND_COLORS[band],
        weight: band === "away" ? 2 : 3,
        opacity: 0.95,
        dashArray: band === "away" ? "4 6" : null,
        interactive: false,
      }).addTo(compareLayer);
    }
  };
  for (const point of result.track) {
    const next = FlightCompare.band(point.offset);
    if (next !== band && points.length) {
      points.push(point.position);
      flush();
      points = [point.position];
    } else {
      points.push(point.position);
    }
    band = next;
  }
  flush();
  compareLayer.addTo(map);
}

function scheduleComparison(el) {
  clearTimeout(compareTimer);
  compareTimer = setTimeout(() => {
    computeComparison();
    renderComparison(el);
  }, 250);
}

function renderComparison(el) {
  if (!el.isConnected || !comparison) return;
  const { log, result, name } = comparison;
  const rows = document.createElement("div");
  rows.className = "checks";
  const when = log.start ? `${new Date(log.start).toLocaleDateString(LOCALE, { day: "numeric", month: "short", year: "numeric" })}, ${hourText(log.start)} · ` : "";
  rows.append(checkLine("info", `${when}${LOG_SOURCES[log.source] ?? log.source}: ${name}`));
  if (!result) {
    rows.append(checkLine("warn", planResult?.flown ? "El vuelo no pasa cerca de esta misión: ¿es el registro de otra?" : "Marca la misión en el mapa para compararla con el vuelo."));
    el.replaceChildren(rows, compareButtons());
    return;
  }
  const photos = log.photos !== null && planResult?.photoCount ? { taken: log.photos, planned: planResult.photoCount } : null;
  const lines = FlightCompare.lines(result, photos);
  // Lo que falta y lo más lejos se ven en el mapa al tocarlos.
  const longest = result.missed.reduce((best, run) => (run.length > (best?.length ?? 0) ? run : best), null);
  const farthest = result.track.reduce((best, p) => (p.offset !== null && p.offset > (best?.offset ?? -1) ? p : best), null);
  lines.forEach((line, i) => {
    let position = null;
    if (i === 0 && line.level === "warn" && longest) position = longest[Math.floor(longest.length / 2)];
    if (i === 1 && line.level === "warn" && farthest) position = farthest.position;
    rows.append(checkLine(line.level, line.text, position));
  });
  const legend = document.createElement("div");
  legend.className = "compare-legend";
  for (const [color, text, dashed] of [
    [BAND_COLORS.near, "a menos de 3 m"],
    [BAND_COLORS.fair, "de 3 a 8 m"],
    [BAND_COLORS.far, "más lejos"],
    [BAND_COLORS.away, "fuera de la ruta", true],
    [MISSED_COLOR, "faltó", true],
  ]) {
    const item = document.createElement("span");
    item.innerHTML = `<i class="${dashed ? "dashed" : ""}" style="--c: ${color}"></i>`;
    item.append(text);
    legend.append(item);
  }
  el.replaceChildren(rows, legend, compareButtons());
}

function compareButtons() {
  const row = document.createElement("div");
  buttonRow(row, [
    ["Otro vuelo", () => pickFlightLog()],
    [
      "Quitar",
      () => {
        clearComparison();
        buildPanel();
      },
    ],
  ]);
  return row.firstChild;
}


// ---------- Fotos del vuelo: cobertura y huecos ----------

/** Las fotos cargadas para el plan abierto: {planId, names, photos, result}; null si no hay. */
let coverage = null;
let coverageTimer = 0;
const coverageLayer = L.layerGroup();
const coverageRenderer = L.canvas({ padding: 0.3 });
const GAP_COLOR = "#ff453a";
/** Lo que se lee de cada JPEG: el XMP de DJI va al principio. */
const XMP_BYTES = 256 * 1024;

function pickPhotos() {
  $("photo-file").click();
}

$("photo-file").addEventListener("change", async (event) => {
  const files = [...event.target.files];
  event.target.value = "";
  if (!files.length || !current) return;
  const photos = [];
  let jpegs = 0;
  let unread = 0;
  for (const file of files) {
    try {
      if (/\.jpe?g$/i.test(file.name)) {
        jpegs++;
        const head = new TextDecoder("latin1").decode(await file.slice(0, XMP_BYTES).arrayBuffer());
        const photo = PhotoCoverage.fromXmp(head);
        if (photo) photos.push(photo);
        else unread++;
      } else {
        const list = PhotoCoverage.parseLog(await file.text());
        if (list) photos.push(...list);
        else unread++;
      }
    } catch {
      unread++;
    }
  }
  if (!photos.some((p) => p.position)) {
    toast(
      jpegs
        ? "Esas fotos no traen la posición del dron (hacen falta las fotos originales del dron DJI)"
        : "Ese archivo no parece un registro de fotos de la app (en el teléfono: Vuelos > Compartir > Fotos para PPK)",
      true,
    );
    return;
  }
  const result = PhotoCoverage.check(current, photos);
  if (!result) {
    toast("Esta misión no tiene mapas con fotos para revisar", true);
    return;
  }
  coverage = { planId: current.id, names: files.map((f) => f.name), photos, result, unread };
  drawCoverage();
  buildPanel();
  fitTo([...planPoints(current), ...photos.filter((p) => p.position).map((p) => p.position)]);
});

function clearCoverage() {
  clearTimeout(coverageTimer);
  coverage = null;
  coverageLayer.clearLayers();
  map.removeLayer(coverageLayer);
}

function computeCoverage() {
  if (!coverage || !current) return;
  coverage.result = planResult?.flown ? PhotoCoverage.check(current, coverage.photos) : null;
  drawCoverage();
}

/** Las celdas con pocas fotos en rojo y, alrededor de cada hueco, el área de la misión para repetirlo. */
function drawCoverage() {
  coverageLayer.clearLayers();
  const result = coverage?.result;
  if (!result) {
    map.removeLayer(coverageLayer);
    return;
  }
  for (const m of result.maps) {
    const half = m.cell / 2;
    for (const [lat, lon] of m.gapCells) {
      const dLat = half / 111320;
      const dLon = half / (111320 * Math.cos((lat * Math.PI) / 180));
      L.rectangle(
        [
          [lat - dLat, lon - dLon],
          [lat + dLat, lon + dLon],
        ],
        { renderer: coverageRenderer, stroke: false, fillColor: GAP_COLOR, fillOpacity: 0.45, interactive: false },
      ).addTo(coverageLayer);
    }
    for (const region of m.regions) {
      L.polygon(region.corners, { color: GAP_COLOR, weight: 2, dashArray: "6 6", fill: false, interactive: false }).addTo(coverageLayer);
    }
  }
  coverageLayer.addTo(map);
}

function scheduleCoverage(el) {
  clearTimeout(coverageTimer);
  coverageTimer = setTimeout(() => {
    computeCoverage();
    renderCoverage(el);
  }, 250);
}

function renderCoverage(el) {
  if (!el.isConnected || !coverage) return;
  const { result, names, unread } = coverage;
  const rows = document.createElement("div");
  rows.className = "checks";
  rows.append(checkLine("info", names.length === 1 ? names[0] : `${num(names.length)} archivos`));
  if (unread) rows.append(checkLine("warn", `${num(unread)} ${unread === 1 ? "archivo no se pudo leer" : "archivos no se pudieron leer"}`));
  if (!result) {
    rows.append(checkLine("warn", "Marca la misión en el mapa para revisar las fotos."));
    el.replaceChildren(rows, coverageButtons(false));
    return;
  }
  PhotoCoverage.lines(result).forEach((line) => {
    // Tocar un hueco lo muestra en el mapa (el más grande del mapa).
    const map = result.maps.find((m) => line.text.startsWith(`«${m.name}»`));
    const region = line.level === "warn" ? map?.regions[0] : null;
    const position = region ? [(region.corners[0][0] + region.corners[2][0]) / 2, (region.corners[0][1] + region.corners[2][1]) / 2] : null;
    rows.append(checkLine(line.level, line.text, position));
  });
  const legend = document.createElement("div");
  legend.className = "compare-legend";
  for (const [text, dashed] of [
    [`menos de ${PhotoCoverage.MIN_PHOTOS} fotos`, false],
    ["misión para repetirlo", true],
  ]) {
    const item = document.createElement("span");
    item.innerHTML = `<i class="${dashed ? "dashed" : ""}" style="--c: ${GAP_COLOR}"></i>`;
    item.append(text);
    legend.append(item);
  }
  el.replaceChildren(rows, legend, coverageButtons(result.maps.some((m) => m.regions.length)));
}

function coverageButtons(gaps) {
  const holder = document.createElement("div");
  if (gaps) {
    const make = buttonParam(holder, "Crear misión para los huecos", () => reflyGaps());
    make.className = "button primary small wide";
  }
  buttonRow(holder, [
    ["Otras fotos", () => pickPhotos()],
    [
      "Quitar",
      () => {
        clearCoverage();
        buildPanel();
      },
    ],
  ]);
  return holder;
}

/** Una misión nueva con un mapa por hueco y los ajustes de los mapas originales. */
function reflyGaps() {
  const result = coverage?.result;
  if (!current || !result) return;
  const refly = PhotoCoverage.reflyPlan(current, result);
  if (!refly) return;
  saveNewPlans([refly]);
  clearCoverage();
  openPlan(refly.id);
  toast(`Lista «${refly.name}»: ${refly.components.length === 1 ? "un mapa" : `${refly.components.length} mapas`} con los ajustes del original`);
}

/** Menú de opciones debajo de `after` (o de `anchor`); se cierra al tocar fuera. */
function toggleAddMenu(anchor, items, after = anchor) {
  if ($("add-menu")) {
    $("add-menu").remove();
    return;
  }
  const menu = document.createElement("div");
  menu.id = "add-menu";
  menu.className = "add-menu";
  for (const [icon, title, detail, action, { danger = false } = {}] of items) {
    const button = document.createElement("button");
    button.type = "button";
    if (danger) button.className = "danger";
    button.innerHTML = `<svg><use href="#i-${icon}" /></svg><span><b></b><small></small></span>`;
    button.querySelector("b").textContent = title;
    button.querySelector("small").textContent = detail;
    button.addEventListener("click", () => {
      menu.remove();
      action();
    });
    menu.append(button);
  }
  after.after(menu);
}

document.addEventListener("click", (event) => {
  const menu = $("add-menu");
  if (menu && !menu.contains(event.target)) menu.remove();
});

const templates = createTemplates({
  storage,
  toolDialog,
  toggleMenu: toggleAddMenu,
  toast,
  drone: () => current.drone,
  find: (id) => current?.components.find((c) => c.id === id),
  replace: (id, component) =>
    changePlan(() => {
      current.components = current.components.map((c) => (c.id === id ? component : c));
    }),
  changed: () => scheduleSync(),
});

function addComponent(fresh) {
  const component = templates.born(fresh, current.drone);
  remember();
  current.components.push(component);
  save();
  showView(component.id);
  const points = componentPoints(component);
  if (points.length) fitTo(points);
}

/** Los puntos de control van todos en un componente: si la misión ya lo tiene, se abre ese. */
function openControlPoints() {
  const existing = current.components.find((c) => c.type === "gcp");
  if (existing) return showView(existing.id);
  addComponent(newGcpComponent());
  // Con el panel abierto, que se vea entero lo que se va a fotografiar.
  fitTo(planPoints(current));
}

// ---------- Panel del componente ----------

function buildComponentHeader(component) {
  const index = current.components.indexOf(component);
  const badge = $("component-badge");
  badge.querySelector("use").setAttribute("href", `#i-${typeIcon(component)}`);
  badge.querySelector(".n").textContent = String(index + 1);
  badge.classList.toggle("off", !component.enabled);
  $("component-name").value = component.name ?? "";
  $("component-name").placeholder = componentName({ ...component, name: null });
  $("comp-enabled").querySelector("use").setAttribute("href", component.enabled ? "#i-eye" : "#i-eye-off");
  const zone = component.type === "zone";
  const gcp = component.type === "gcp";
  $("comp-enabled").title = zone
    ? component.enabled
      ? "Dejar de usar esta zona (se queda guardada)"
      : "Volver a usar esta zona"
    : gcp
      ? component.enabled
        ? "Dejar de usar estos puntos (se quedan guardados)"
        : "Volver a usar estos puntos"
      : component.enabled
        ? "No volar este componente (se queda guardado)"
        : "Volver a volar este componente";
  $("comp-enabled").classList.toggle("active", !component.enabled);
  $("comp-off-note").hidden = component.enabled;
  $("comp-off-note").textContent = zone ? "No cuenta" : gcp ? "No cuentan" : "No se vuela";
  // Todos los puntos de control van en un solo componente.
  $("comp-duplicate").hidden = gcp;
  $("comp-up").disabled = index === 0;
  $("comp-down").disabled = index === current.components.length - 1;
}

/** Cambia el plan desde los botones del componente y vuelve a dibujar todo. */
function changePlan(change, view = selectedId) {
  remember();
  change();
  save();
  showView(view);
}

$("comp-enabled").addEventListener("click", () => {
  const component = selected();
  if (component) changePlan(() => (component.enabled = !component.enabled));
});

function moveSelected(delta) {
  const index = current.components.findIndex((c) => c.id === selectedId);
  const to = index + delta;
  if (index < 0 || to < 0 || to >= current.components.length) return;
  changePlan(() => {
    const [component] = current.components.splice(index, 1);
    current.components.splice(to, 0, component);
  });
}

$("comp-up").addEventListener("click", () => moveSelected(-1));
$("comp-down").addEventListener("click", () => moveSelected(1));

$("comp-duplicate").addEventListener("click", () => {
  const component = selected();
  if (!component) return;
  // Una zona excluida a medio dibujar no pasa a la copia.
  exclusionEditor.leave();
  const copy = copyComponent(component);
  if (copy.name) copy.name = `${copy.name} (copia)`;
  changePlan(() => current.components.splice(current.components.indexOf(component) + 1, 0, copy), copy.id);
  toast(
    component.type === "waypoints"
      ? "Duplicado al lado"
      : isPointType(component) || component.type === "commands"
        ? "Duplicado al lado: arrastra su punto para moverlo"
        : "Duplicado al lado: arrastra su centro para moverlo",
  );
});

$("comp-delete").addEventListener("click", () => {
  const component = selected();
  if (!component || !confirm(`¿Quitar «${componentName(component)}» de la misión?`)) return;
  // Al deshacer no vuelve con una zona excluida a medio dibujar.
  exclusionEditor.leave();
  changePlan(() => current.components.splice(current.components.indexOf(component), 1), null);
});

$("component-name").addEventListener("input", (event) => {
  const component = selected();
  if (!component) return;
  component.name = event.target.value.trim() || null;
  save();
});
$("component-name").addEventListener("keydown", (event) => {
  if (event.key === "Enter") event.target.blur();
});
/** Atrás: del waypoint a sus puntos, y del componente al plan. */
function componentBack() {
  if (selectedPoint !== null) selectPoint(null);
  else showView(null);
}

$("component-back").addEventListener("click", componentBack);
$("component-done").addEventListener("click", () => showView(null));

/**
 * Ayuda de "Separar las líneas según el rumbo": qué hace y cuántas líneas, tiempo y fotos da cada
 * opción, para escoger la que conviene.
 */
function headingSpacingHelp(c) {
  if (!MapPlanner.sideways(c)) return "Con este rumbo la foto no queda de lado: las líneas no cambian";
  // Llegando de donde viene el dron, como lo que dice el componente arriba.
  const from = selectedItem()?.approach?.from ?? null;
  const now = MapPlanner.plan(c, from);
  const other = MapPlanner.plan({ ...c, headingSpacing: !c.headingSpacing }, from);
  const summary = (plan) => `${plan.legs.length} líneas · ${formatDuration(plan.durationSeconds)}` + (plan.photoCount ? ` · ${plan.photoCount} fotos` : "");
  let what;
  if (c.headingSpacing) {
    what = "Líneas más juntas para la foto de lado: mantiene el traslape";
  } else {
    const [side, front] = MapPlanner.flownOverlap(c, now);
    what =
      `Mismas líneas que mirando adelante: de lado el traslape real queda en ${num(side)} % lateral y ${num(front)} % frontal` +
      (side < 0 ? " (¡quedan huecos entre líneas!)" : "");
  }
  return `${what}\nAsí: ${summary(now)}\n${c.headingSpacing ? "Sin separar" : "Separadas"}: ${summary(other)}`;
}

function buildMapParams(params, c) {
  const plan = () => selectedItem()?.result ?? MapPlanner.plan(c);
  const photos = c.captureMode === "photo";
  // Las fotos en los cruces van siempre por distancia.
  const crossings = c.pattern === "grid" && c.gridPhotos === true;
  const byDistance = photos && (c.capturePriority !== "time" || crossings);

  section(params, "VUELO");
  terrainToggle(params, c);
  roofToggle(params, c);
  numberParam(params, shownAltitudes(c), {
    key: "altitude",
    label: altitudeLabel(c),
    unit: "m",
    limits: () => altitudeLimits(c),
    slider: true,
    help: () => {
      const [w, h] = MapPlanner.footprint(cameraFor(c), captureDistance(c));
      return withTerrain(c, `GSD ${num(plan().gsdCmPerPx, 2)} cm/px · cada foto cubre ${num(w)} × ${num(h)} m${targetNote(c)}`);
    },
  });
  roofParam(params, c);
  terrainChart(params, c);
  numberParam(params, c, {
    key: "maxSpeed",
    label: "Velocidad máxima",
    unit: "km/h",
    scale: KMH,
    min: 3,
    max: 54,
    step: 0.5,
    decimals: 1,
    help: () => (photos ? paceHelp(c, plan()) : ""),
  });

  section(params, "CAPTURA");
  choiceParam(params, c, { key: "captureMode", label: "Durante las líneas", options: CAPTURE_MODES, rebuild: true });
  if (photos) {
    photoSizeParam(params, c, "minPhotoInterval");
    if (!crossings) {
      choiceParam(params, c, {
        key: "capturePriority",
        label: "Tomar las fotos por",
        options: CAPTURE_PRIORITIES,
        rebuild: true,
        help: () =>
          c.capturePriority === "time"
            ? `Una foto cada cierto tiempo a velocidad fija; arranca antes del área para tomar velocidad${exclusionEditor.timeHelp(plan())}`
            : "La foto se toma al llegar a cada punto: traslape exacto aunque haya viento",
      });
    }
    photoIntervalParam(params, c, {
      key: "minPhotoInterval",
      label: byDistance ? "Tiempo mínimo entre fotos" : "Foto cada",
      help: () => `${capitalize(intervalLimit(c))}: lo que la cámara necesita entre una foto y otra`,
    });
    if (byDistance) {
      choiceParam(params, c, {
        key: "photoType",
        label: "Tipo de foto",
        options: PHOTO_TYPES,
        help: () => (c.photoType === "single" ? "" : "Varias fotos con distinta exposición en cada punto, para HDR. Tardan más en guardarse: si se salta fotos, sube el tiempo mínimo entre fotos"),
      });
      numberParam(params, c, {
        key: "captureSpeed",
        label: "Velocidad al tomar la foto",
        unit: "km/h",
        scale: KMH,
        min: 0,
        max: 54,
        step: 0.5,
        decimals: 1,
        optional: true,
        placeholder: "Sin frenar",
        help: () =>
          c.captureSpeed === null
            ? "Déjalo vacío para no frenar; 0 = se detiene en cada foto"
            : c.captureSpeed === 0
              ? "Se detiene en cada foto: más nítidas, vuelo más largo"
              : "Frena en cada foto: más nítidas, vuelo más largo",
      });
      toggleParam(params, c, { key: "verifyFileCreated", label: "Comprobar cada foto", help: "Si una foto no se guardó, la repite antes de seguir" });
    }
  }

  section(params, "ESPACIADO");
  choiceParam(params, c, {
    key: "spacing",
    label: "Separar por",
    options: SPACING_MODES,
    rebuild: true,
    onChange: (value) => {
      if (value !== "distance") return;
      // Empieza con la separación que daba el traslape.
      const before = MapPlanner.plan({ ...c, spacing: "overlap" });
      c.frontDistance = Math.round(before.photoSpacing * 10) / 10;
      c.sideDistance = Math.round(before.lineSpacing * 10) / 10;
    },
  });
  if (c.spacing === "distance") {
    numberParam(params, c, { key: "frontDistance", label: "Entre fotos", unit: "m", min: 0.5, max: 200, step: 0.5, decimals: 1 });
    numberParam(params, c, { key: "sideDistance", label: "Entre líneas", unit: "m", min: 1, max: 200, step: 0.5, decimals: 1 });
  } else {
    numberParam(params, c, {
      key: "frontOverlap",
      label: "Traslape frontal",
      unit: "%",
      min: 10,
      max: 95,
      slider: true,
      help: () => `Una foto cada ${num(plan().photoSpacing, 1)} m`,
    });
    numberParam(params, c, {
      key: "sideOverlap",
      label: "Traslape lateral",
      unit: "%",
      min: 10,
      max: 95,
      slider: true,
      help: () => `Líneas separadas ${num(plan().lineSpacing, 1)} m`,
    });
  }
  targetDistanceParam(params, c);

  section(params, "CUADRÍCULA");
  choiceParam(params, c, {
    key: "pattern",
    label: "Patrón",
    options: MAP_PATTERNS,
    rebuild: true,
    help: () =>
      ({
        normal: "",
        grid: "Dos pasadas a 90°: mejor modelo 3D, el doble de tiempo",
        oblique:
          "Una pasada mirando abajo y cuatro con la cámara inclinada hacia cada lado, para modelos 3D con las paredes. Unas 5 veces el tiempo: usa la reanudación al cambiar la batería",
      })[c.pattern],
  });
  if (c.pattern === "grid" && photos) {
    toggleParam(params, c, {
      key: "gridPhotos",
      label: "Fotos en los cruces",
      rebuild: true,
      help: "Una foto en cada cruce de líneas y otras repartidas entre cruce y cruce (al menos a la mitad); cada cruce una sola vez, sin fotos casi en el mismo sitio",
    });
  }
  if (c.pattern === "oblique") {
    numberParam(params, c, {
      key: "obliquePitch",
      label: "Inclinación oblicua",
      unit: "°",
      min: -80,
      max: -20,
      slider: true,
      help: () =>
        `Cada pasada de lado vuela ${num(MapPlanner.obliqueShift(RoofAltitude.over(c).altitude, MapPlanner.obliquePitch(c)))} m hacia atrás para que la cámara mire al área`,
    });
  }
  const direction = numberParam(params, c, {
    key: "direction",
    label: "Dirección de las líneas",
    unit: "°",
    min: 0,
    max: 359,
    slider: true,
    help: () => "0° = norte-sur · 90° = este-oeste",
  });
  const setDirection = (value) => {
    remember();
    c.direction = value;
    direction.show(value);
    save();
    redrawShapes();
  };
  buttonParam(params, "Alinear con el lado más largo", () => {
    const best = MapPlanner.longestEdgeDirection(c.boundary);
    if (best === null) toast("Primero marca el área en el mapa");
    else setDirection(best);
  });
  buttonParam(params, "Girar 90°", () => setDirection((Math.round(c.direction) + 90) % 360));
  if (c.start) {
    note(params, "Empieza en la esquina donde pusiste el pin azul.");
    buttonParam(params, "Empezar en la esquina más cercana (automático)", () => {
      editGeometry(() => (c.start = null));
      buildPanel();
    });
  } else {
    note(params, "Empieza en la esquina más cerca de donde viene el dron. Para escoger otra, arrastra el pin azul hasta ella.");
  }

  exclusionEditor.buildParams(params, c);

  section(params, "RUMBO Y GIMBAL");
  choiceParam(params, c, {
    key: "heading",
    label: "El dron mira",
    options: MAP_HEADINGS,
    rebuild: true,
    help: () =>
      ({
        forward: "Hacia donde vuela; gira en cada línea",
        left: "A la izquierda de la primera línea; no gira entre líneas",
        right: "A la derecha de la primera línea; no gira entre líneas",
        custom: "",
      })[c.heading],
  });
  if (c.heading === "custom") {
    numberParam(params, c, { key: "headingAngle", label: "Ángulo", unit: "°", min: 0, max: 359, slider: true });
    choiceParam(params, c, {
      key: "headingReference",
      label: "Medido",
      options: HEADING_REFERENCES,
      help: () =>
        c.headingReference === "north"
          ? "Mismo rumbo en todas las líneas (0° = norte)"
          : "Desde la primera línea (0° = adelante, 90° = derecha); no gira entre líneas",
    });
  }
  if (c.heading !== "forward" && c.spacing !== "distance") {
    toggleParam(params, c, {
      key: "headingSpacing",
      label: "Separar las líneas según el rumbo",
      help: () => headingSpacingHelp(c),
      rebuild: true,
    });
  }
  numberParam(params, c, {
    key: "gimbalPitch",
    label: c.pattern === "oblique" ? "Inclinación en la pasada vertical" : "Inclinación del gimbal",
    unit: "°",
    min: -90,
    max: 0,
    slider: true,
    help: () => (c.gimbalPitch <= -89 ? "-90° = mirando hacia abajo" : "Fotos oblicuas, útiles para fachadas y modelos 3D"),
  });

  if (c.captureMode !== "none") cameraSettingsParams(params, c, { photo: photos });

  section(params, "SEGURIDAD");
  toggleParam(params, c, { key: "highWindTolerance", label: "Tolerancia a viento fuerte", help: "Corrige más fuerte cuando el viento lo saca de la línea" });

  section(params, "DIVIDIR");
  buttonParam(params, "Dividir en partes", () => splitMapDialog(c));
  note(params, "Partes que conservan las líneas del mapa, en esta misión o en misiones nuevas, como en Dronelink.");
}

/** La ayuda de "Distancia al objetivo" (Target Distance de Dronelink), igual que en el teléfono. */
const TARGET_DISTANCE_HELP =
  "De la cámara a lo que fotografías. Para un techo 8 m más alto que el despegue volando a 30 m: 22 m. Vacía = la altura. Cambia el GSD y, con traslape, la separación de fotos y líneas";

/** Lo que dice la ayuda de la altura cuando hay distancia al objetivo. */
const targetNote = (c) => (c.targetDistance > 0 && RoofAltitude.of(c) === null ? ` (a ${num(c.targetDistance, 1)} m del objetivo)` : "");

function targetDistanceParam(params, c) {
  // Contando la altura desde el techo, es esa altura.
  if (RoofAltitude.of(c) !== null) return;
  numberParam(params, c, {
    key: "targetDistance",
    label: "Distancia al objetivo",
    unit: "m",
    min: 1,
    max: 500,
    step: 0.5,
    decimals: 1,
    optional: true,
    placeholder: "La altura",
    help: () => TARGET_DISTANCE_HELP,
  });
}

function buildCorridorParams(params, c) {
  const plan = () => selectedItem()?.result ?? CorridorPlanner.plan(c);
  const photos = c.captureMode === "photo";

  section(params, "CORREDOR");
  numberParam(params, c, {
    key: "width",
    label: "Ancho",
    unit: "m",
    min: 0,
    max: 500,
    slider: true,
    help: () => {
      const spacing = CorridorPlanner.spacing(c);
      const passes = CorridorPlanner.passCount(c.width, spacing.line);
      if (passes === 1) return `Una sola pasada por el centro${c.width < 1 ? " (0 = solo la línea, útil para video)" : ""}`;
      return `${passes} pasadas separadas ${num(spacing.line, 1)} m, la mitad a cada lado de la línea`;
    },
  });
  note(params, "Empieza en el extremo más cerca de donde viene el dron y va y vuelve por pasadas paralelas a la línea, mirando hacia adelante.");

  section(params, "VUELO");
  terrainToggle(params, c);
  numberParam(params, c, {
    key: "altitude",
    label: altitudeLabel(c),
    unit: "m",
    min: 5,
    max: 120,
    slider: true,
    help: () => {
      const [w, h] = MapPlanner.footprint(cameraFor(c), captureDistance(c));
      return withTerrain(c, `GSD ${num(MapPlanner.gsd(cameraFor(c), captureDistance(c)), 2)} cm/px · cada foto cubre ${num(w)} × ${num(h)} m${targetNote(c)}`);
    },
  });
  terrainChart(params, c);
  numberParam(params, c, {
    key: "maxSpeed",
    label: "Velocidad máxima",
    unit: "km/h",
    scale: KMH,
    min: 3,
    max: 54,
    step: 0.5,
    decimals: 1,
    help: () => (photos ? paceHelp(c, plan()) : `Volará a ${num(c.maxSpeed * KMH, 1)} km/h`),
  });

  section(params, "CAPTURA");
  choiceParam(params, c, { key: "captureMode", label: "Durante las pasadas", options: CAPTURE_MODES, rebuild: true });
  if (photos) {
    photoSizeParam(params, c, "minPhotoInterval");
    photoIntervalParam(params, c, {
      key: "minPhotoInterval",
      label: "Tiempo mínimo entre fotos",
      help: () => `${capitalize(intervalLimit(c))}: lo que la cámara necesita entre una foto y otra`,
    });
    choiceParam(params, c, {
      key: "photoType",
      label: "Tipo de foto",
      options: PHOTO_TYPES,
      help: () => (c.photoType === "single" ? "" : "Varias fotos con distinta exposición en cada punto, para HDR. Tardan más en guardarse: si se salta fotos, sube el tiempo mínimo entre fotos"),
    });
    numberParam(params, c, {
      key: "captureSpeed",
      label: "Velocidad al tomar la foto",
      unit: "km/h",
      scale: KMH,
      min: 0,
      max: 54,
      step: 0.5,
      decimals: 1,
      optional: true,
      placeholder: "Sin frenar",
      help: () =>
        c.captureSpeed === null
          ? "Déjalo vacío para no frenar; 0 = se detiene en cada foto"
          : c.captureSpeed === 0
            ? "Se detiene en cada foto: más nítidas, vuelo más largo"
            : "Frena en cada foto: más nítidas, vuelo más largo",
    });
  }

  section(params, "TRASLAPE");
  if (photos) {
    numberParam(params, c, {
      key: "frontOverlap",
      label: "Traslape frontal",
      unit: "%",
      min: 10,
      max: 95,
      slider: true,
      help: () => `Una foto cada ${num(CorridorPlanner.spacing(c).photo, 1)} m`,
    });
  }
  numberParam(params, c, {
    key: "sideOverlap",
    label: "Traslape lateral",
    unit: "%",
    min: 10,
    max: 95,
    slider: true,
    help: () => `Pasadas separadas ${num(CorridorPlanner.spacing(c).line, 1)} m`,
  });
  targetDistanceParam(params, c);

  section(params, "GIMBAL");
  numberParam(params, c, {
    key: "gimbalPitch",
    label: "Inclinación del gimbal",
    unit: "°",
    min: -90,
    max: 0,
    slider: true,
    help: () => (c.gimbalPitch <= -89 ? "-90° = mirando hacia abajo" : "Mirando hacia adelante a lo largo de la línea"),
  });

  if (c.captureMode !== "none") cameraSettingsParams(params, c, { photo: photos });
}

function buildFacadeParams(params, c) {
  const plan = () => selectedItem()?.result ?? FacadePlanner.plan(c);
  const photos = c.captureMode === "photo";
  const line = c.face === "line";
  const before = c.face;

  section(params, line ? "FACHADA" : "ESTRUCTURA");
  choiceParam(params, c, {
    key: "face",
    label: "Forma",
    options: FACADE_FACES,
    rebuild: true,
    help: () =>
      ({
        line: "Un lado: marca la pared con una línea (puede doblar en las esquinas)",
        circle: "Una torre, un tanque o un árbol: da la vuelta completa mirando al centro",
        polygon: "Un edificio o una casa: marca sus esquinas y da la vuelta completa",
      })[c.face],
    onChange: (face) => (c.boundary = facadeShape(c.boundary, before, face)),
  });
  if (line) {
    choiceParam(params, c, {
      key: "side",
      label: "El dron vuela a la",
      options: FACADE_SIDES,
      help: () => "Yendo del primer punto de la línea al último; la línea azul muestra por dónde",
    });
    note(params, "Si despegas del otro lado de la pared, llega dándole la vuelta por el extremo más cercano, sin cruzarla.");
  }
  if (c.face === "circle" && c.boundary.length >= 2) {
    // El radio no se guarda aparte: es la distancia del centro al segundo punto.
    const size = {
      get structureRadius() {
        return Math.round(Geo.distance(c.boundary[0], c.boundary[1]) * 10) / 10;
      },
      set structureRadius(value) {
        const b = rad(Geo.bearing(c.boundary[0], c.boundary[1]));
        c.boundary[1] = projection(c.boundary[0]).toGeo({ x: value * Math.sin(b), y: value * Math.cos(b) }).map(round7);
      },
    };
    numberParam(params, size, { key: "structureRadius", label: "Radio de la estructura", unit: "m", min: 1, max: 300, step: 0.5, decimals: 1, handles: true });
  }
  numberParam(params, c, {
    key: "distance",
    label: "Distancia a la cara",
    unit: "m",
    min: 3,
    max: 100,
    step: 0.5,
    decimals: 1,
    slider: true,
    help: () => {
      const [w, h] = MapPlanner.footprint(cameraFor(c), c.distance);
      return `GSD ${num(MapPlanner.gsd(cameraFor(c), c.distance), 2)} cm/px · cada foto cubre ${num(w)} × ${num(h)} m de la cara`;
    },
  });

  section(params, "ALTURA");
  numberParam(params, c, {
    key: "altitude",
    label: "Primera fila",
    unit: "m",
    min: 2,
    max: 120,
    slider: true,
    help: () => "Sobre el despegue. Empieza por aquí: puede ser la más baja o la más alta",
  });
  numberParam(params, c, {
    key: "finalAltitude",
    label: "Última fila",
    unit: "m",
    min: 2,
    max: 120,
    slider: true,
    help: () => {
      const r = plan();
      return r ? `${r.rows} ${r.rows === 1 ? "fila" : "filas"} separadas ${num(r.verticalSpacing, 1)} m` : "";
    },
  });
  choiceParam(params, c, {
    key: "pattern",
    label: "Recorrido",
    options: FACADE_PATTERNS,
    help: () =>
      c.pattern === "vertical"
        ? "Sube y baja frente a la cara, columna por columna"
        : line
          ? "Recorre la cara de lado a lado a cada altura"
          : "Da una vuelta completa a cada altura",
  });

  section(params, "ESPACIADO");
  choiceParam(params, c, {
    key: "spacing",
    label: "Separar por",
    options: SPACING_MODES,
    rebuild: true,
    onChange: (value) => {
      if (value !== "distance") return;
      // Empieza con la separación que daba el traslape.
      const [h, v] = FacadePlanner.spacing({ ...c, spacing: "overlap" });
      c.horizontalDistance = Math.round(h * 10) / 10;
      c.verticalDistance = Math.round(v * 10) / 10;
    },
  });
  if (c.spacing === "distance") {
    numberParam(params, c, { key: "horizontalDistance", label: "Entre columnas", unit: "m", min: 0.5, max: 100, step: 0.5, decimals: 1 });
    numberParam(params, c, { key: "verticalDistance", label: "Entre filas", unit: "m", min: 0.5, max: 100, step: 0.5, decimals: 1 });
  } else {
    numberParam(params, c, {
      key: "horizontalOverlap",
      label: "Traslape horizontal",
      unit: "%",
      min: 10,
      max: 95,
      slider: true,
      help: () => `Columnas separadas ${num(FacadePlanner.spacing(c)[0], 1)} m (o menos, para que queden parejas)`,
    });
    numberParam(params, c, {
      key: "verticalOverlap",
      label: "Traslape vertical",
      unit: "%",
      min: 10,
      max: 95,
      slider: true,
      help: () => `Filas separadas ${num(FacadePlanner.spacing(c)[1], 1)} m (o menos)`,
    });
  }

  section(params, "VUELO Y GIMBAL");
  numberParam(params, c, {
    key: "speed",
    label: "Velocidad entre paradas",
    unit: "km/h",
    scale: KMH,
    min: 1,
    max: 36,
    step: 0.5,
    decimals: 1,
    help: () => `Se detiene en cada parada mirando a la cara; sube y baja a ${num(MotionTimes.CLIMB_SPEED * KMH)} km/h`,
  });
  numberParam(params, c, {
    key: "gimbalPitch",
    label: "Inclinación del gimbal",
    unit: "°",
    min: -90,
    max: 30,
    slider: true,
    help: () =>
      Math.abs(c.gimbalPitch) < 1
        ? "0° = de frente a la cara"
        : `Se para a ${num(FacadePlanner.standoff(c), 1)} m de la cara en el suelo para mantener la distancia por donde mira`,
  });
  note(params, "Revisa que no haya cables, ramas ni postes entre el dron y la cara: vuela a la distancia marcada sin desviarse.");

  section(params, "CAPTURA");
  choiceParam(params, c, {
    key: "captureMode",
    label: "Durante el recorrido",
    options: CAPTURE_MODES,
    rebuild: true,
    help: () => ({ photo: "Una foto en cada parada", video: "Graba todo el recorrido", none: "" })[c.captureMode],
  });
  if (photos) {
    photoSizeParam(params, c);
    choiceParam(params, c, {
      key: "photoType",
      label: "Tipo de foto",
      options: PHOTO_TYPES,
      help: () => (c.photoType === "single" ? "" : "Varias fotos con distinta exposición en cada parada, para HDR"),
    });
  }
  if (c.captureMode !== "none") cameraSettingsParams(params, c, { photo: photos });
}

/**
 * La cara marcada al cambiar de forma: la línea y las esquinas se pasan tal cual; a redonda, el
 * círculo que las encierra; de redonda a otra, hay que marcarla de nuevo.
 */
function facadeShape(boundary, from, to) {
  if (from === to) return boundary;
  if (from === "circle") return [];
  if (to === "circle") {
    if (boundary.length < 2) return [];
    const center = Geo.centroid(boundary);
    const far = boundary.reduce((best, p) => (Geo.distance(center, p) > Geo.distance(center, best) ? p : best));
    return [center.map(round7), far];
  }
  return boundary;
}

/** Cambia la lista de comandos de `c` (se puede deshacer) y vuelve a armar el panel. */
function editCommands(c, change) {
  remember();
  change(c.commands);
  save();
  refresh();
  buildPanel();
}

function buildCommandsParams(params, c) {
  const photos = c.commands.some((command) => command.type === "photo");

  section(params, "PUNTO");
  if (!c.position) {
    note(params, "Sin punto: hace los comandos donde terminó el componente anterior. Haz clic en el mapa para que vaya a un punto.");
  } else {
    buttonParam(params, "Hacerlos donde terminó lo anterior", () => {
      editGeometry(() => (c.position = null));
      buildPanel();
    });
  }
  numberParam(params, c, {
    key: "altitude",
    label: "Altura al llegar",
    unit: "m",
    min: 2,
    max: 120,
    slider: true,
    help: () => "Sobre el despegue. Llega a esta altura antes del primer comando",
  });
  numberParam(params, c, {
    key: "gimbalPitch",
    label: "Inclinación del gimbal al llegar",
    unit: "°",
    min: -90,
    max: 30,
    slider: true,
    help: () => "Hasta que un comando «Mover el gimbal» la cambie · 0° = horizonte · -90° = hacia abajo",
  });

  section(params, "COMANDOS");
  if (!c.commands.length) note(params, "Añade lo que hace el dron al llegar, en orden.");
  c.commands.forEach((command, i) => {
    const [, label] = COMMAND_TYPES.find(([key]) => key === command.type);
    const card = document.createElement("button");
    card.type = "button";
    card.className = `component-card${c.enabled ? "" : " off"}`;
    card.innerHTML = `
      <span class="component-icon"><svg><use href="#i-${COMMAND_ICONS[command.type]}" /></svg><span class="n">${i + 1}</span></span>
      <span class="body"><span class="name"></span><span class="meta">Clic para subirlo, bajarlo o quitarlo</span></span>`;
    card.querySelector(".name").textContent = label;
    card.addEventListener("click", (event) => {
      event.stopPropagation();
      // Con el menú de otro comando abierto, se cierra ese y se abre este.
      if ($("add-menu") && $("add-menu").previousElementSibling !== card) $("add-menu").remove();
      const move = (to) => editCommands(c, (list) => list.splice(to, 0, ...list.splice(i, 1)));
      toggleAddMenu(card, [
        ...(i > 0 ? [["up", "Subir", "Lo hace antes", () => move(i - 1)]] : []),
        ...(i < c.commands.length - 1 ? [["down", "Bajar", "Lo hace después", () => move(i + 1)]] : []),
        ["delete", "Quitar", "Lo saca de la lista", () => editCommands(c, (list) => list.splice(i, 1))],
      ]);
    });
    params.append(card);

    const field = {
      wait: { label: "Segundos", min: 0, max: 600, decimals: 1 },
      gimbal: { label: "Inclinación", min: -90, max: 30, help: () => "0° = horizonte · -90° = hacia abajo" },
      heading: { label: "Rumbo", min: 0, max: 359, help: () => `Mira al ${compass(command.value)} · 0° = norte · 90° = este` },
      altitude: { label: "Altura", min: 2, max: 120, help: () => "Sube o baja sin moverse, sobre el despegue" },
      zoom: { label: "Zoom", min: 1, max: WaypointRuns.MAX_ZOOM, decimals: 1, step: 0.1, help: () => WaypointTexts.ZOOM },
    }[command.type];
    if (!field) return;
    // Cada comando con su propia clave, para que los campos no se confundan entre sí.
    const key = `command${i}`;
    const holder = {
      get [key]() {
        return command.value;
      },
      set [key](value) {
        command.value = value;
      },
    };
    numberParam(params, holder, { key, unit: COMMAND_TYPES.find(([type]) => type === command.type)[2] ?? "", step: 1, ...field });
  });
  const add = buttonParam(params, "Añadir comando", (event) => {
    event.stopPropagation();
    toggleAddMenu(
      add,
      COMMAND_TYPES.map(([type, label]) => [
        COMMAND_ICONS[type],
        label,
        COMMAND_DETAILS[type],
        // Una altura nueva empieza en la que tiene en ese momento.
        () => editCommands(c, (list) => list.push(newCommand(type, type === "altitude" ? commandAltitudes(c).at(-1) : null))),
      ]),
    );
  });
  add.insertAdjacentHTML("afterbegin", '<svg><use href="#i-add" /></svg>');
  note(params, "Si no gira antes, la foto sale hacia donde llegó mirando. Para tomar una foto deja de grabar, y si al terminar los comandos sigue grabando, para.");

  if (photos) {
    section(params, "CAPTURA");
    photoSizeParam(params, c);
  }
  if (commandsCaptureMode(c) !== "none") cameraSettingsParams(params, c, { photo: photos });
}

function buildZoneParams(params, c) {
  const before = c.shape;
  if (!c.enabled) note(params, "Esta zona está apagada: se queda en la misión pero no cuenta. Toca el ojo para volver a usarla.");

  section(params, "ZONA");
  note(
    params,
    `El dron no debe entrar aquí: los caminos entre componentes y el regreso a casa la rodean a ${ZonePlanner.MARGIN} m y las líneas de los mapas la esquivan. Si la ruta de otro componente entra, el teléfono no deja volar la misión.`,
  );
  choiceParam(params, c, {
    key: "shape",
    label: "Forma",
    options: ZONE_SHAPES,
    rebuild: true,
    onChange: (shape) => (c.boundary = facadeShape(c.boundary, before, shape)),
  });
  if (c.shape === "circle" && c.boundary.length >= 2) {
    // El radio no se guarda aparte: es la distancia del centro al segundo punto.
    const size = {
      get zoneRadius() {
        return Math.round(Geo.distance(c.boundary[0], c.boundary[1]) * 10) / 10;
      },
      set zoneRadius(value) {
        const b = rad(Geo.bearing(c.boundary[0], c.boundary[1]));
        c.boundary[1] = projection(c.boundary[0]).toGeo({ x: value * Math.sin(b), y: value * Math.cos(b) }).map(round7);
      },
    };
    numberParam(params, size, { key: "zoneRadius", label: "Radio", unit: "m", min: 1, max: 2000, step: 0.5, decimals: 1, handles: true });
  }

  section(params, "ALTURAS");
  numberParam(params, c, {
    key: "minAltitude",
    label: "Desde",
    unit: "m",
    min: 0,
    max: 500,
    optional: true,
    placeholder: "El suelo",
    help: () => (c.minAltitude === null ? "Vacío: desde el suelo" : "Sobre el despegue; por debajo se puede pasar"),
  });
  numberParam(params, c, {
    key: "maxAltitude",
    label: "Hasta",
    unit: "m",
    min: 1,
    max: 500,
    optional: true,
    placeholder: "Todas",
    help: () =>
      c.maxAltitude === null ? "Vacío: a todas las alturas, hay que rodearla" : "Sobre el despegue; por encima se puede pasar. Deja unos metros de más sobre lo más alto",
  });

  section(params, "LO QUE ENTRA");
  const status = document.createElement("div");
  status.className = "section-note";
  params.append(status);
  helpUpdaters.push(() => {
    const hits = zoneViolations.filter((v) => v.zone.id === c.id);
    status.textContent = !ZonePlanner.hasShape(c)
      ? "Marca la zona en el mapa."
      : !c.enabled
        ? "Está apagada: no se revisa."
        : hits.length
          ? hits.map((v) => `• ${v.message}`).join("\n")
          : "Nada de la misión entra en esta zona.";
    status.classList.toggle("zone-status", hits.length > 0);
  });
  note(params, "Si el dron regresa a casa solo (batería baja o sin señal), va en línea recta y no rodea las zonas.");
}

/** «Durante la órbita» y «Mientras vuela»: fotos, video, un hyperlapse o nada. */
function captureChoice(params, c, label, help) {
  const choice = {
    get value() {
      return Hyperlapse.choiceOf(c);
    },
    set value(value) {
      Hyperlapse.choose(c, value);
    },
  };
  choiceParam(params, choice, { key: "value", label, options: Hyperlapse.CHOICES, rebuild: true, help });
}

/** Lo de un hyperlapse: cuánto dura el video, lo que resulta y lo que hay que saber antes de volarlo. */
function hyperlapseParams(params, c) {
  const result = () => selectedItem()?.result ?? null;
  numberParam(params, c, {
    key: "hyperlapse",
    label: "Duración del video",
    unit: "s",
    min: Hyperlapse.MIN_SECONDS,
    max: Hyperlapse.MAX_SECONDS,
    decimals: 1,
    help: () => Hyperlapse.result(c, result()),
  });
  const lines = (className, texts) => {
    const el = document.createElement("div");
    el.className = `section-note hyperlapse-note ${className}`;
    const show = () => {
      const list = texts();
      el.textContent = list.length > 1 ? list.map((text) => `• ${text}`).join("\n") : (list[0] ?? "");
      el.hidden = !list.length;
    };
    helpUpdaters.push(show);
    show();
    params.append(el);
  };
  lines("warn", () => Hyperlapse.warnings(c, result()));
  lines("", () => Hyperlapse.tips(c));
  note(params, "El dron solo toma las fotos. Después del vuelo cópialas a la computadora y arma el video aquí:");
  buttonParam(params, "Armar hyperlapse", () => window.open("hyperlapse.html", "_blank", "noopener"));
}

function buildOrbitParams(params, c) {
  section(params, "ÓRBITA");
  numberParam(params, c, { key: "radius", label: "Radio", unit: "m", min: 5, max: 500, slider: true });
  roofToggle(params, c);
  numberParam(params, shownAltitudes(c), { key: "altitude", label: altitudeLabel(c), unit: "m", limits: () => altitudeLimits(c), slider: true });
  roofParam(params, c);
  choiceParam(params, c, {
    key: "clockwise",
    label: "Sentido",
    options: [
      [true, "Horario"],
      [false, "Antihorario"],
    ],
  });
  numberParam(params, c, {
    key: "rotations",
    label: "Vueltas",
    min: 0.05,
    max: 10,
    step: 0.05,
    decimals: 2,
    help: () => `Recorre ${num(c.rotations * 360)}° alrededor del centro`,
  });
  // En un hyperlapse la velocidad sale de lo que debe durar el video.
  if (Hyperlapse.secondsOf(c) === null) {
    numberParam(params, c, {
      key: "speed",
      label: "Velocidad",
      unit: "km/h",
      scale: KMH,
      min: 3,
      max: 43,
      step: 0.5,
      decimals: 1,
      help: () => `${num(OrbitPlanner.angularSpeed(c.radius, c.speed), 1)}° por segundo alrededor del centro`,
    });
  }
  numberParam(params, c, {
    key: "startBearing",
    label: "Empieza en el rumbo",
    unit: "°",
    min: 0,
    max: 359,
    optional: true,
    placeholder: "Automático",
    help: () =>
      c.startBearing === null
        ? "Vacío: en el punto del círculo más cerca de donde viene el dron. También puedes arrastrar el pin azul."
        : "0° = al norte del centro · 90° = al este. Bórralo para que sea automático.",
  });

  section(params, "ESPIRAL (OPCIONAL)");
  numberParam(params, shownAltitudes(c), { key: "finalAltitude", label: "Altura final", unit: "m", limits: () => altitudeLimits(c), optional: true, placeholder: "Igual" });
  numberParam(params, c, { key: "finalRadius", label: "Radio final", unit: "m", min: 5, max: 500, optional: true, placeholder: "Igual" });

  section(params, "RUMBO Y GIMBAL");
  selectParam(params, c, { key: "heading", label: "El dron mira", options: ORBIT_HEADINGS, rebuild: true });
  if (c.heading === "custom") {
    numberParam(params, c, { key: "headingAngle", label: "Rumbo", unit: "°", min: 0, max: 359, slider: true, help: () => "0° = norte · 90° = este" });
  }
  numberParam(params, shownAltitudes(c), {
    key: "poiAltitude",
    label: "Altura del objetivo",
    unit: "m",
    min: -50,
    max: 120,
    optional: true,
    placeholder: "Sin objetivo",
    help: () =>
      c.poiAltitude === null
        ? "Con un objetivo en el centro, el gimbal lo sigue solo"
        : `El gimbal apunta al objetivo: ${num(OrbitPlanner.gimbalPitch(c))}°${RoofAltitude.of(c) === null ? "" : ". 0 m es el techo; más abajo, con el signo menos"}`,
  });
  numberParam(params, c, {
    key: "gimbalPitch",
    label: "Inclinación del gimbal",
    unit: "°",
    min: -90,
    max: 30,
    slider: true,
    help: () => (c.poiAltitude === null ? "0° = al horizonte · -90° = hacia abajo" : "No se usa: el gimbal apunta al objetivo"),
  });

  section(params, "CAPTURA");
  captureChoice(params, c, "Durante la órbita");
  if (Hyperlapse.secondsOf(c) !== null) {
    hyperlapseParams(params, c);
  } else if (c.captureMode === "photo") {
    photoSizeParam(params, c, "photoInterval");
    photoIntervalParam(params, c, {
      key: "photoInterval",
      label: "Foto cada",
      help: () => `Unas ${selectedItem()?.result?.photoCount ?? 0} fotos · ${intervalLimit(c)}`,
    });
  }
  if (c.captureMode !== "none") cameraSettingsParams(params, c, { photo: c.captureMode === "photo" });

  section(params, "ESCANEO 3D");
  note(params, "Cambia esta órbita por anillos a varias alturas que miran al centro, más una foto desde arriba: para un modelo 3D o Gaussian Splatting.");
  buttonParam(params, "Hacer escaneo 3D", () => (c.center ? scanDialog(c) : toast("Primero marca el centro en el mapa", true)));
}

function buildWaypointsParams(params, c) {
  const photoPoints = c.points.filter((p) => p.action === "photo").length;
  const records = c.captureMode === "none" && c.points.some((p) => p.action === "videoStart");

  section(params, "PUNTOS");
  if (!c.points.length) {
    note(params, "Haz clic en el mapa para poner los puntos en el orden en que se vuelan. En cada uno puedes cambiar la altura, hacia dónde mira, la cámara y si toma una foto o espera.");
  }
  c.points.forEach((point, i) => {
    const card = document.createElement("button");
    card.type = "button";
    card.className = `component-card${c.enabled ? "" : " off"}`;
    card.innerHTML = `
      <span class="component-icon"><svg><use href="#i-${(WaypointTexts.arrival(c, i) && WAYPOINT_ICONS[point.action]) || "waypoints"}" /></svg><span class="n">${i + 1}</span></span>
      <span class="body"><span class="name"></span><span class="meta"></span></span>
      <svg class="chevron"><use href="#i-chevron" /></svg>`;
    card.querySelector(".name").textContent = `Punto ${i + 1}`;
    // Si pasa en curva o se detiene depende también de lo que se escoge más abajo.
    const showMeta = () => {
      if (c.points[i] !== point) return;
      card.querySelector(".meta").textContent = [
        altitudeText(point.altitude),
        point.heading !== null ? `mira al ${compass(point.heading)}` : null,
        point.gimbalPitch !== null ? `cámara ${num(point.gimbalPitch)}°` : null,
        WaypointTexts.arrival(c, i),
        ...WaypointTexts.card(c, i),
      ]
        .filter(Boolean)
        .join(" · ");
    };
    helpUpdaters.push(showMeta);
    showMeta();
    card.addEventListener("click", () => selectPoint(i));
    params.append(card);
  });
  if (c.points.length >= 2) {
    buttonParam(params, "Invertir el orden", () => {
      editGeometry(() => (c.points = WaypointRuns.reversed(c.points)));
      buildPanel();
    });
  }

  section(params, "VUELO");
  // En un hyperlapse la velocidad sale de lo que debe durar el video.
  if (Hyperlapse.secondsOf(c) === null) {
    numberParam(params, c, {
      key: "speed",
      label: "Velocidad",
      unit: "km/h",
      scale: KMH,
      min: 3,
      max: 54,
      step: 0.5,
      decimals: 1,
      help: () => WaypointTexts.speed(c),
    });
  }
  numberParam(params, c, {
    key: "curve",
    label: "Curvas",
    unit: "m",
    min: 0,
    max: WaypointRuns.MAX_CURVE,
    decimals: 1,
    slider: true,
    help: () => WaypointTexts.curves(c),
  });
  choiceParam(params, c, {
    key: "heading",
    label: "El dron mira",
    options: TRAVEL_HEADINGS,
    rebuild: true,
    help: () => WaypointTexts.heading(c),
  });
  if (targetOf(c)) {
    numberParam(params, c, {
      key: "poiAltitude",
      label: "Altura del punto",
      unit: "m",
      min: -50,
      max: 200,
      optional: true,
      placeholder: "—",
      help: () => WaypointTexts.targetAltitude(c),
    });
    buttonParam(params, "Quitar el punto al que mira", () => {
      editGeometry(() => (c.poi = null));
      buildPanel();
    });
  }
  toggleParam(params, c, { key: "smooth", label: "Giro y cámara graduales", help: () => WaypointTexts.smooth(c) });
  terrainToggle(params, c);
  numberParam(params, c, {
    key: "altitude",
    label: "Altura de los puntos nuevos",
    unit: "m",
    min: 5,
    max: 120,
    help: () =>
      withTerrain(c, `${c.terrainFollow ? "Sobre el suelo de cada punto" : "Sobre el despegue"}. Cada punto nuevo toma la del anterior; el primero, esta.`),
  });
  if (c.points.length >= 2) {
    buttonParam(params, "Poner todos los puntos a esa altura", () => {
      editGeometry(() => c.points.forEach((p) => (p.altitude = c.altitude)));
      buildPanel();
    });
  }
  terrainChart(params, c);

  section(params, "GIMBAL");
  numberParam(params, c, {
    key: "gimbalPitch",
    label: "Inclinación del gimbal",
    unit: "°",
    min: -90,
    max: 30,
    slider: true,
    help: () =>
      targetOf(c) && (c.poiAltitude ?? null) !== null
        ? "La cámara apunta sola al punto; esta no se usa"
        : "En los puntos que no tienen una propia · 0° = horizonte · -90° = hacia abajo",
  });
  numberParam(params, c, {
    key: "zoom",
    label: "Zoom",
    unit: "x",
    min: 1,
    max: WaypointRuns.MAX_ZOOM,
    decimals: 1,
    optional: true,
    placeholder: "—",
    help: () => `${c.zoom === null ? "Vacío: no lo cambia. " : ""}${WaypointTexts.ZOOM}`,
  });

  section(params, "CAPTURA");
  captureChoice(params, c, "Mientras vuela", () => WaypointTexts.capture(c));
  const photos = c.captureMode === "photo" || (c.captureMode === "none" && photoPoints > 0);
  const hyperlapse = Hyperlapse.secondsOf(c) !== null;
  if (hyperlapse) hyperlapseParams(params, c);
  else if (photos) photoSizeParam(params, c, c.captureMode === "photo" ? "photoInterval" : null);
  if (c.captureMode === "photo" && !hyperlapse) {
    photoIntervalParam(params, c, {
      key: "photoInterval",
      label: "Foto cada",
      help: () => `Unas ${selectedItem()?.result?.photoCount ?? 0} fotos en total · ${intervalLimit(c)}`,
    });
  }
  if (photos || records || c.captureMode === "video") cameraSettingsParams(params, c, { photo: photos });
}

/** Un waypoint: su altura, lo que hace al llegar, hacia dónde mira y la cámara. */
function buildWaypointParams(params, c, index) {
  const point = c.points[index];
  const count = c.points.length;
  section(params, `PUNTO ${index + 1} DE ${count}`);
  buttonRow(params, [
    ["‹ Anterior", index > 0 ? () => selectPoint(index - 1) : null],
    ["Siguiente ›", index < count - 1 ? () => selectPoint(index + 1) : null],
  ]);
  numberParam(params, point, { key: "altitude", label: altitudeLabel(c), unit: "m", min: 5, max: 120, slider: true, handles: true });
  selectParam(params, point, {
    key: "action",
    label: "Al llegar",
    options: WAYPOINT_ACTIONS,
    rebuild: true,
    help: () => WaypointTexts.action(c, index),
  });
  if (point.action === "hover") numberParam(params, point, { key: "hoverSeconds", label: "Esperar", unit: "s", min: 1, max: 600 });
  // El último punto no sale hacia ningún lado, y en las puntas no hay curva. Un hyperlapse va parejo.
  if (index < count - 1 && Hyperlapse.secondsOf(c) === null) {
    numberParam(params, point, {
      key: "speed",
      label: "Velocidad desde aquí",
      unit: "km/h",
      scale: KMH,
      min: 3,
      max: 54,
      step: 0.5,
      decimals: 1,
      optional: true,
      placeholder: "—",
      help: () => (point.speed === null ? `Vacía: ${num(c.speed * KMH, 1)} km/h hasta el punto ${index + 2}, como el resto` : `Hasta el punto ${index + 2}`),
    });
  }
  if (index > 0 && index < count - 1) {
    numberParam(params, point, {
      key: "curve",
      label: "Curva aquí",
      unit: "m",
      min: 0,
      max: WaypointRuns.MAX_CURVE,
      decimals: 1,
      optional: true,
      placeholder: "—",
      help: () => WaypointTexts.curve(c, index),
    });
  }

  section(params, "RUMBO Y GIMBAL");
  numberParam(params, point, {
    key: "heading",
    label: "Rumbo",
    unit: "°",
    min: 0,
    max: 359,
    optional: true,
    placeholder: targetOf(c) ? "Hacia el punto" : "Hacia donde vuela",
    handles: true,
    help: () =>
      targetOf(c)
        ? "Mira siempre al punto marcado. Un rumbo propio solo cuenta si se detiene aquí"
        : point.heading === null
          ? "Vacío: mira hacia donde llega volando. También puedes arrastrar la flecha en el mapa."
          : "0° = norte · 90° = este. Bórralo para que mire hacia donde vuela.",
  });
  numberParam(params, point, {
    key: "gimbalPitch",
    label: "Inclinación del gimbal",
    unit: "°",
    min: -90,
    max: 30,
    optional: true,
    placeholder: "La del componente",
    help: () =>
      targetOf(c) && (c.poiAltitude ?? null) !== null
        ? "La cámara apunta sola al punto. Una inclinación propia solo cuenta si se detiene aquí"
        : point.gimbalPitch === null
          ? `Vacío: ${num(c.gimbalPitch)}° como el resto de los puntos`
          : "0° = horizonte · -90° = hacia abajo",
  });
  numberParam(params, point, {
    key: "zoom",
    label: "Zoom",
    unit: "x",
    min: 1,
    max: WaypointRuns.MAX_ZOOM,
    decimals: 1,
    optional: true,
    placeholder: "—",
    help: () => (point.zoom === null ? "Vacío: sigue con el que traía" : WaypointTexts.ZOOM),
  });

  section(params, "PUNTO");
  const remove = buttonParam(params, "Quitar este punto", () => removeWaypoint(c, index));
  remove.className = "button danger-outline small wide param-button";
}

function buildPhotoParams(params, c) {
  section(params, "FOTO");
  if (!c.position) note(params, "Haz clic en el mapa donde quieres tomar la foto.");
  terrainToggle(params, c);
  numberParam(params, c, { key: "altitude", label: altitudeLabel(c), unit: "m", min: 5, max: 120, slider: true, help: () => withTerrain(c, "") });
  numberParam(params, c, {
    key: "heading",
    label: "Rumbo",
    unit: "°",
    min: 0,
    max: 359,
    slider: true,
    handles: true,
    help: () => `Mira al ${compass(c.heading)} · también puedes arrastrar la flecha en el mapa`,
  });
  numberParam(params, c, { key: "gimbalPitch", label: "Inclinación del gimbal", unit: "°", min: -90, max: 30, slider: true, help: () => "0° = horizonte · -90° = hacia abajo" });
  choiceParam(params, c, {
    key: "photoType",
    label: "Tipo de foto",
    options: PHOTO_TYPES,
    help: () => (c.photoType === "single" ? "" : "Varias fotos con distinta exposición, para unirlas en HDR"),
  });
  photoSizeParam(params, c);
  cameraSettingsParams(params, c, { photo: true });
}

function buildPanoParams(params, c) {
  const shots = () => PanoPlan.shots(c.panoType, c.heading, c.gimbalPitch);
  section(params, "PANORÁMICA");
  if (!c.position) note(params, "Haz clic en el mapa donde quieres tomar la panorámica.");
  choiceParam(params, c, {
    key: "panoType",
    label: "Tipo",
    options: PANO_TYPES,
    rebuild: true,
    help: () => `${PANO_DESCRIPTIONS[c.panoType]} Toma ${shots().length} fotos.`,
  });
  terrainToggle(params, c);
  numberParam(params, c, { key: "altitude", label: altitudeLabel(c), unit: "m", min: 5, max: 120, slider: true, help: () => withTerrain(c, "") });
  if (c.panoType !== "sphere") {
    numberParam(params, c, {
      key: "heading",
      label: "Rumbo del centro",
      unit: "°",
      min: 0,
      max: 359,
      slider: true,
      handles: true,
      help: () => `Mira al ${compass(c.heading)} · también puedes arrastrar la flecha en el mapa`,
    });
  }
  if (c.panoType === "wide" || c.panoType === "vertical") {
    numberParam(params, c, {
      key: "gimbalPitch",
      label: "Inclinación del centro",
      unit: "°",
      min: -90,
      max: 0,
      slider: true,
      help: () => {
        const pitches = shots().map((s) => s.pitch);
        return `La cámara va de ${num(Math.max(...pitches))}° a ${num(Math.min(...pitches))}°`;
      },
    });
  }
  photoSizeParam(params, c);
  note(params, "Quieto en el punto, gira el dron y la cámara y toma las fotos una por una. Se guardan por separado: únelas en la computadora, por ejemplo con Hugin o Lightroom.");
  cameraSettingsParams(params, c, { photo: true });
}

// ---------- Seguir el terreno ----------

/** No se pudo bajar parte del suelo (sin internet o sin datos). */
let terrainFailed = false;

/** Baja el suelo de la zona (para seguirlo y para revisar la ruta); al llegar, actualiza las ayudas, el perfil y la revisión. */
function loadTerrain() {
  if (!current || !hasGeometry(current)) return;
  const plan = current;
  ensureTerrain(planPoints(plan)).then((failed) => {
    terrainFailed = failed > 0;
    if (current === plan) helpUpdaters.forEach((update) => update());
  });
}

/** El interruptor "Seguir el terreno", como en Dronelink: la altura pasa a medirse sobre el suelo de cada punto. */
function terrainToggle(params, c) {
  toggleParam(params, c, {
    key: "terrainFollow",
    label: "Seguir el terreno",
    help: c.terrainFollow
      ? "Usa el suelo sin árboles ni edificios (datos cada 10 m): deja margen para lo que haya encima"
      : "Sube y baja con el suelo para mantener siempre la misma altura sobre él",
    rebuild: true,
    // Es sobre el suelo o sobre el techo, no las dos.
    onChange: () => RoofAltitude.of(c) !== null && RoofAltitude.set(c, null),
  });
}

const altitudeLabel = (c) => (c.terrainFollow ? "Altura sobre el suelo" : RoofAltitude.of(c) !== null ? "Altura sobre el techo" : "Altura sobre el despegue");

// ---------- Altura sobre el techo ----------

/** De cuánto a cuánto va la altura que se ve. */
const altitudeLimits = (c) => (RoofAltitude.of(c) === null ? [5, 120] : RoofAltitude.range(c.roofAltitude));

/** Las alturas de un mapa o una órbita como se ven, contadas desde el techo si está encendido. */
function shownAltitudes(c) {
  if (RoofAltitude.of(c) === null) return c;
  const property = (key) => ({ get: () => RoofAltitude.over(c)[key], set: (value) => RoofAltitude.write(c, key, value) });
  return Object.defineProperties({}, Object.fromEntries(["altitude", "finalAltitude", "poiAltitude"].map((key) => [key, property(key)])));
}

/** Lo que mide el techo con el LiDAR se trae la primera vez que hace falta. Recuerda lo que ya bajó. */
let roofLevel = null;
function roofLevelOf() {
  roofLevel ??= import("./roof-level.js?v=20261229e").then(({ RoofLevel, createRoofLevel }) => ({ rules: RoofLevel, ...createRoofLevel() }));
  roofLevel.catch(() => (roofLevel = null));
  return roofLevel;
}

/** Lo que dijo el LiDAR de cada mapa u órbita: id → { key, state, roof, top, onRoof, done }. */
const roofLooks = new Map();

/** Lo último que se midió del techo de `c` desde el despegue de ahora; si algo se movió, lo mide otra vez. */
function roofLook(c) {
  const takeoff = takeoffOf(current);
  const place = clone({ type: c.type, boundary: c.boundary, center: c.center, radius: c.radius, finalRadius: c.finalRadius });
  const key = JSON.stringify([place, takeoff]);
  const last = roofLooks.get(c.id);
  if (last?.key === key) return last;
  const mine = { key, state: "loading", roof: null, top: null, onRoof: false };
  roofLooks.set(c.id, mine);
  mine.done = (async () => {
    // Mientras se arrastra algo no se pide en cada paso.
    if (last) await new Promise((resolve) => setTimeout(resolve, 600));
    if (roofLooks.get(c.id) !== mine) return;
    try {
      const { measure, rules } = await roofLevelOf();
      const found = await measure(place, takeoff);
      Object.assign(mine, found, { rules, state: !found ? "none" : found.roof === null ? "unseen" : "ready" });
    } catch (error) {
      console.warn("LiDAR:", error);
      mine.state = "failed";
    }
    if (roofLooks.get(c.id) === mine) helpUpdaters.forEach((update) => update());
  })();
  return mine;
}

/** El mapa o la órbita que espera la medida para encender la opción. */
let roofWaiting = null;

/** Enciende «Contar la altura desde el techo»: primero lo mide, y si no se puede pone uno de una planta para corregirlo. */
async function roofOn(c) {
  if (c.type === "map" ? c.boundary.length < 3 : !c.center) {
    toast(c.type === "map" ? "Primero marca el área en el mapa" : "Primero marca el centro en el mapa", true);
    return buildPanel();
  }
  const id = c.id;
  const plan = current.id;
  if (roofLooks.get(id)?.state === "failed") roofLooks.delete(id);
  roofWaiting = id;
  roofLook(c);
  buildPanel();
  const here = () => (current?.id === plan ? current.components.find((other) => other.id === id) : null);
  let look = null;
  while (roofWaiting === id && here() && (look = roofLook(here())).state === "loading") await look.done;
  if (roofWaiting !== id) return;
  roofWaiting = null;
  const target = here();
  if (!target) return;
  remember();
  // El techo se mide desde la H: queda fija para que se vea desde dónde.
  current.takeoff ??= takeoffOf(current);
  RoofAltitude.set(target, look.state === "ready" ? look.roof : RoofAltitude.GUESS);
  save();
  refresh();
  buildPanel();
}

function roofToggle(params, c) {
  const on = RoofAltitude.of(c) !== null;
  toggleParam(params, { roof: on || roofWaiting === c.id }, {
    key: "roof",
    label: "Contar la altura desde el techo",
    help: () => {
      if (roofWaiting === c.id) return "Midiendo el techo con el LiDAR…";
      return on ? `Vuela a ${num(c.altitude)} m sobre el despegue` : "15 m son 15 m sobre el techo, no sobre donde despegas";
    },
    change(value) {
      if (value) return roofOn(c);
      const waiting = roofWaiting === c.id;
      roofWaiting = null;
      if (waiting) return buildPanel();
      remember();
      RoofAltitude.set(c, null);
      save();
      refresh();
      buildPanel();
    },
  });
}

/** A qué altura queda el techo sobre el despegue, lo que dice el LiDAR y si algo queda muy cerca del dron. */
function roofParam(params, c) {
  if (RoofAltitude.of(c) === null) return;
  const KEYS = ["altitude", "finalAltitude", "poiAltitude", "roofAltitude"].filter((key) => key in c);
  const now = () => Object.fromEntries(KEYS.map((key) => [key, c[key]]));
  let start = now();
  let left = JSON.stringify(start);
  const field = {
    get roofAltitude() {
      return c.roofAltitude;
    },
    // Siempre desde como estaba: al escribir «100» no se pierde la altura por los límites de cada paso.
    set roofAltitude(value) {
      if (JSON.stringify(now()) !== left) start = now();
      RoofAltitude.set(Object.assign(c, start), value);
      left = JSON.stringify(now());
      for (const key of KEYS.slice(0, -1)) fieldSetters[key]?.(RoofAltitude.over(c)[key]);
    },
  };
  const said = (look) => `${num(look.roof, 1)} m con la H ${look.onRoof ? "en un techo" : "en el suelo"}`;
  const differs = (look) => look.state === "ready" && Math.abs(look.roof - c.roofAltitude) >= 0.25;
  numberParam(params, field, {
    key: "roofAltitude",
    label: "Techo sobre el despegue",
    unit: "m",
    min: -RoofAltitude.REACH,
    max: RoofAltitude.REACH,
    step: 0.1,
    decimals: 1,
    help: () => {
      const look = roofLook(c);
      return {
        loading: "Midiendo el techo con el LiDAR…",
        ready: differs(look) ? `El LiDAR dice ${said(look)}` : `Medido con el LiDAR, con la H ${look.onRoof ? "en un techo" : "en el suelo"}. Si despegas de otro sitio, mueve la H`,
        unseen: "El LiDAR no ve un techo ahí: escribe su altura",
        none: "Aquí no hay LiDAR: escribe la altura del techo",
        failed: "No se pudo leer el LiDAR: escribe la altura del techo o mide otra vez",
      }[look.state];
    },
  });
  const again = buttonParam(params, "", () => {
    const look = roofLook(c);
    if (look.state !== "ready") {
      roofLooks.delete(c.id);
      return roofsFollow();
    }
    editGeometry(() => RoofAltitude.set(c, look.roof));
    buildPanel();
  });
  const warning = document.createElement("div");
  warning.className = "section-note warn";
  params.append(warning);
  helpUpdaters.push(() => {
    const look = roofLook(c);
    const moved = Boolean(c.roofFrom);
    again.hidden = moved && roofsBusy ? true : !(moved || differs(look) || look.state === "failed");
    again.textContent = look.state === "ready" ? `Usar ${num(look.roof, 1)} m` : "Medir otra vez";
    const short = look.rules?.short(c, look.roof) ?? null;
    const free = look.rules?.tight(c, look.top) ?? null;
    let text = "";
    if (moved) {
      text = roofsBusy ? "Moviste la H: midiendo el despegue nuevo…" : "Moviste la H y falta medir desde ahí: escribe a qué altura queda el techo antes de volar";
    } else if (short !== null) {
      text = `El LiDAR ve el techo ${num(look.roof - c.roofAltitude, 1)} m más alto: ${short > 0 ? `pasarías a ${num(short, 1)} m de él` : "el vuelo quedaría por debajo de él"}`;
    } else if (["unseen", "none", "failed"].includes(look.state) && c.roofAltitude === RoofAltitude.GUESS) {
      text = `Sin medirlo puse ${num(RoofAltitude.GUESS, 1)} m, un techo de una planta: escribe su altura de verdad antes de volar`;
    } else if (free !== null) {
      text =
        free > 0
          ? `Pasa a ${num(free, 1)} m de lo más alto que hay ahí: un árbol, un poste u otro techo. Súbelo o revísalo`
          : `Hay algo ${num(-free, 1)} m más alto que el vuelo: un árbol, un poste u otro techo. Súbelo`;
    }
    warning.textContent = text;
    warning.hidden = !text;
  });
}

/** Se está midiendo cuánto más alto o más bajo quedó la H. */
let roofsBusy = false;
let roofsTurn = 0;

/**
 * La H se movió (estaba en `before`): los techos quedan más altos o más bajos que el despegue, y el vuelo
 * sube o baja lo mismo. Lo que no se pueda medir queda apuntado en la misión (`roofFrom`), con un aviso,
 * y se intenta otra vez al abrirla.
 */
async function roofsFollow(before = null) {
  const plan = current;
  const waiting = () => plan.components.filter((c) => c.roofFrom);
  if (before && plan.components.some((c) => RoofAltitude.of(c) !== null)) {
    RoofAltitude.moved(plan, before);
    save();
  }
  const turn = ++roofsTurn;
  roofsBusy = waiting().length > 0;
  helpUpdaters.forEach((update) => update());
  if (!roofsBusy) return;
  const after = takeoffOf(plan);
  let steps = new Map();
  try {
    const { step } = await roofLevelOf();
    steps = new Map(await Promise.all(waiting().map(async (c) => [c.id, await step(c.roofFrom, after)])));
  } catch (error) {
    console.warn("LiDAR:", error);
  }
  // Se movió otra vez, se deshizo o se abrió otra misión.
  if (turn !== roofsTurn) return;
  roofsBusy = false;
  if (current !== plan || Geo.distance(takeoffOf(plan) ?? [0, 0], after) > 0.1) return;
  const known = waiting().filter((c) => Number.isFinite(steps.get(c.id)));
  if (!known.length) {
    helpUpdaters.forEach((update) => update());
    return toast("Moviste la H y no se pudo medir desde ahí: revisa a qué altura queda el techo", true, 6000);
  }
  const step = steps.get(known[0].id);
  for (const c of known) RoofAltitude.follow(c, steps.get(c.id));
  save();
  refresh();
  buildPanel();
  if (!step) return;
  const meters = `${num(Math.abs(step), 1)} m`;
  toast(step < 0 ? `Despegas ${meters} más abajo: el vuelo sube lo mismo para seguir igual sobre el techo` : `Despegas ${meters} más alto: el vuelo baja lo mismo para seguir igual sobre el techo`, false, 5000);
}

/**
 * El suelo bajo la ruta del componente y la altura del dron, sobre el despegue: {profile} cada
 * 5 m, {message} si faltan los datos, o null si todavía no hay ruta.
 */
function terrainProfile(component) {
  const route = planResult?.items.find((item) => item.component.id === component.id)?.result;
  const path = route?.path;
  const takeoff = takeoffOf(current);
  if (!path?.length || !takeoff) return null;
  const message = terrainLoading()
    ? "Bajando los datos del terreno de la zona…"
    : terrainFailed
      ? "Sin datos del terreno: revisa la conexión a internet"
      : "Sin datos del terreno de esta zona";
  const base = terrain.elevation(takeoff);
  if (base === null) return { message };
  try {
    const ref = TerrainFollow.reference(terrain, base);
    return { profile: TerrainFollow.alongRoute(ref, path, TerrainFollow.aglAlong(component, path, route)) };
  } catch {
    return { message };
  }
}

/** `text` y, siguiendo el terreno, cuánto cambia el suelo y entre qué alturas sobre el despegue vuela. */
function withTerrain(c, text) {
  if (!TerrainFollow.follows(c)) return text;
  const result = terrainProfile(c);
  if (!result) return text;
  let line = result.message;
  if (result.profile) {
    const p = result.profile;
    const low = Math.min(...p.map((s) => s.altitude));
    const high = Math.max(...p.map((s) => s.altitude));
    if (p.length === 1) {
      const ground = p[0].ground;
      line = `El suelo ahí está ${num(Math.abs(ground))} m ${ground >= 0 ? "por encima" : "por debajo"} del despegue: el dron queda a ${num(high)} m sobre el despegue`;
    } else {
      const rise = Math.max(...p.map((s) => s.ground)) - Math.min(...p.map((s) => s.ground));
      line = `El suelo cambia ${num(rise)} m bajo la ruta: vuela entre ${num(low)} y ${num(high)} m sobre el despegue`;
    }
  }
  return text ? `${text}\n${line}` : line;
}

const CHART_DRONE = "#2b8ff2";
const CHART_GROUND = "#b5792a";
const chartSurface = () => getComputedStyle(document.documentElement).getPropertyValue("--panel-solid").trim() || "#12171c";
const SVG_NS = "http://www.w3.org/2000/svg";

/** Números redondos para el eje: unos 4 entre `low` y `high`. */
function niceTicks(low, high) {
  const raw = (high - low) / 4;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((k) => k * power).find((k) => k >= raw);
  const ticks = [];
  // + 0 convierte el -0 en 0.
  for (let i = Math.ceil(low / step); i * step <= high + 1e-9; i++) ticks.push(i * step + 0);
  return ticks;
}

function svgEl(name, attributes) {
  const el = document.createElementNS(SVG_NS, name);
  for (const [key, value] of Object.entries(attributes)) el.setAttribute(key, value);
  return el;
}

/**
 * El perfil de la ruta como en Dronelink: el suelo y el dron a lo largo del recorrido, con una
 * línea que sigue al puntero y la misma información en una tabla.
 */
function terrainChart(params, c) {
  if (!c.terrainFollow) return;
  const box = document.createElement("div");
  box.className = "terrain-chart";
  box.hidden = true;
  params.append(box);
  helpUpdaters.push(() => renderTerrainChart(box, c));
}

function renderTerrainChart(box, c) {
  const profile = terrainProfile(c)?.profile;
  box.hidden = !profile || profile.length < 2;
  if (box.hidden) {
    box.replaceChildren();
    return;
  }
  const width = Math.max(240, box.clientWidth || 320);
  const height = 132;
  const pad = { left: 36, right: 8, top: 8, bottom: 20 };
  const total = profile.at(-1).distance;
  const grounds = profile.map((s) => s.ground);
  const altitudes = profile.map((s) => s.altitude);
  let low = Math.min(0, ...grounds);
  let high = Math.max(0, ...altitudes);
  const margin = Math.max(5, (high - low) * 0.08);
  low -= margin;
  high += margin;
  const ticks = niceTicks(low, high);
  low = Math.min(low, ticks[0]);
  high = Math.max(high, ticks.at(-1));
  const x = (d) => pad.left + (d / total) * (width - pad.left - pad.right);
  const y = (h) => pad.top + ((high - h) / (high - low)) * (height - pad.top - pad.bottom);
  const line = (key) => profile.map((s, i) => `${i ? "L" : "M"}${x(s.distance).toFixed(1)},${y(s[key]).toFixed(1)}`).join("");

  const head = document.createElement("div");
  head.className = "terrain-chart-head";
  head.innerHTML = `
    <span class="key"><i style="background:${CHART_DRONE}"></i>Dron</span>
    <span class="key"><i style="background:${CHART_GROUND}"></i>Suelo</span>
    <span class="unit">m sobre el despegue</span>`;

  const svg = svgEl("svg", { viewBox: `0 0 ${width} ${height}`, width, height, tabindex: 0, role: "img" });
  svg.setAttribute("aria-label", `Perfil de la ruta: ${num(total)} m; el dron vuela entre ${num(Math.min(...altitudes))} y ${num(Math.max(...altitudes))} m sobre el despegue`);
  for (const t of ticks) {
    svg.append(svgEl("line", { x1: pad.left, x2: width - pad.right, y1: y(t), y2: y(t), class: t === 0 ? "grid zero" : "grid" }));
    const label = svgEl("text", { x: pad.left - 6, y: y(t) + 4, class: "tick", "text-anchor": "end" });
    label.textContent = num(t);
    svg.append(label);
  }
  for (const [d, anchor] of [[0, "start"], [total, "end"]]) {
    const label = svgEl("text", { x: x(d), y: height - 4, class: "tick", "text-anchor": anchor });
    label.textContent = distanceText(d);
    svg.append(label);
  }
  const bottom = y(low);
  svg.append(svgEl("path", { d: `${line("ground")}L${x(total).toFixed(1)},${bottom}L${x(0).toFixed(1)},${bottom}Z`, fill: CHART_GROUND, "fill-opacity": 0.14 }));
  svg.append(svgEl("path", { d: line("ground"), class: "series", stroke: CHART_GROUND }));
  svg.append(svgEl("path", { d: line("altitude"), class: "series", stroke: CHART_DRONE }));

  // La línea que sigue al puntero (o a las flechas del teclado) y lo que hay en ese punto.
  const cursor = svgEl("line", { y1: pad.top, y2: height - pad.bottom, class: "cursor", visibility: "hidden" });
  const groundDot = svgEl("circle", { r: 4, fill: CHART_GROUND, stroke: chartSurface(), "stroke-width": 2, visibility: "hidden" });
  const droneDot = svgEl("circle", { r: 4, fill: CHART_DRONE, stroke: chartSurface(), "stroke-width": 2, visibility: "hidden" });
  svg.append(cursor, groundDot, droneDot);
  const tip = document.createElement("div");
  tip.className = "terrain-tip";
  tip.hidden = true;
  let shown = -1;
  const show = (index) => {
    shown = Math.max(0, Math.min(profile.length - 1, index));
    const s = profile[shown];
    const px = x(s.distance);
    cursor.setAttribute("x1", px);
    cursor.setAttribute("x2", px);
    groundDot.setAttribute("cx", px);
    groundDot.setAttribute("cy", y(s.ground));
    droneDot.setAttribute("cx", px);
    droneDot.setAttribute("cy", y(s.altitude));
    for (const el of [cursor, groundDot, droneDot]) el.setAttribute("visibility", "visible");
    tip.replaceChildren();
    for (const [value, label, color] of [
      [s.altitude, "dron", CHART_DRONE],
      [s.ground, "suelo", CHART_GROUND],
    ]) {
      const row = document.createElement("div");
      row.innerHTML = `<i style="background:${color}"></i><strong></strong> <span></span>`;
      row.querySelector("strong").textContent = `${num(value)} m`;
      row.querySelector("span").textContent = label;
      tip.append(row);
    }
    const foot = document.createElement("div");
    foot.className = "foot";
    foot.textContent = `a ${distanceText(s.distance)} · ${num(s.altitude - s.ground)} m sobre el suelo`;
    tip.append(foot);
    tip.hidden = false;
    // Del lado contrario al puntero, para no taparlo.
    const left = px > width / 2;
    tip.style.left = left ? "" : `${px + 10}px`;
    tip.style.right = left ? `${width - px + 10}px` : "";
  };
  const hide = () => {
    shown = -1;
    tip.hidden = true;
    for (const el of [cursor, groundDot, droneDot]) el.setAttribute("visibility", "hidden");
  };
  const nearest = (d) => {
    let best = 0;
    for (let i = 1; i < profile.length; i++) if (Math.abs(profile[i].distance - d) < Math.abs(profile[best].distance - d)) best = i;
    return best;
  };
  svg.addEventListener("pointermove", (event) => {
    const bounds = svg.getBoundingClientRect();
    const px = ((event.clientX - bounds.left) / bounds.width) * width;
    show(nearest(((px - pad.left) / (width - pad.left - pad.right)) * total));
  });
  svg.addEventListener("pointerleave", hide);
  svg.addEventListener("blur", hide);
  svg.addEventListener("keydown", (event) => {
    const step = Math.max(1, Math.round(profile.length / 40));
    if (event.key === "ArrowRight") show(shown < 0 ? 0 : shown + step);
    else if (event.key === "ArrowLeft") show(shown < 0 ? profile.length - 1 : shown - step);
    else return;
    event.preventDefault();
  });

  // Lo mismo en una tabla, unas 10 filas a lo largo de la ruta.
  const details = document.createElement("details");
  details.className = "terrain-table";
  details.innerHTML = `<summary>Ver como tabla</summary><table><thead><tr><th>Distancia</th><th>Suelo</th><th>Dron</th><th>Sobre el suelo</th></tr></thead><tbody></tbody></table>`;
  const body = details.querySelector("tbody");
  const rows = new Set(Array.from({ length: 11 }, (_, i) => nearest((total * i) / 10)));
  for (const i of rows) {
    const s = profile[i];
    const tr = document.createElement("tr");
    for (const text of [distanceText(s.distance), `${num(s.ground)} m`, `${num(s.altitude)} m`, `${num(s.altitude - s.ground)} m`]) {
      const td = document.createElement("td");
      td.textContent = text;
      tr.append(td);
    }
    body.append(tr);
  }
  const open = box.querySelector("details")?.open ?? false;
  details.open = open;

  const plot = document.createElement("div");
  plot.className = "terrain-plot";
  plot.append(svg, tip);
  box.replaceChildren(head, plot, details);
}

function buildUnknownParams(params, c) {
  section(params, "COMPONENTE NUEVO");
  note(
    params,
    `Este componente («${c.type}») se hizo con una versión más nueva de la app o del planificador. Se guarda tal cual, pero esta versión no lo puede editar ni volar: la misión se lo salta. Recarga la página para tener la versión nueva.`,
  );
}

/** Ajustes que el componente pone en la cámara al empezar. "Sin cambiar" deja lo que tenga la cámara. */
function cameraSettingsParams(params, c, { photo }) {
  section(params, "AJUSTES DE CÁMARA");
  note(params, "“Sin cambiar” deja el ajuste que ya tenga la cámara.");
  if (photo) {
    selectParam(params, c, { key: "photoFormat", label: "Formato", options: PHOTO_FORMATS, unset: true });
    selectParam(params, c, { key: "photoRatio", label: "Relación de aspecto", options: PHOTO_RATIOS, unset: true });
  } else {
    selectParam(params, c, { key: "videoResolution", label: "Resolución", options: VIDEO_RESOLUTIONS, unset: true });
    selectParam(params, c, { key: "frameRate", label: "Cuadros por segundo", options: FRAME_RATES, unset: true });
    selectParam(params, c, { key: "colorProfile", label: "Perfil de color", options: COLOR_PROFILES, unset: true });
  }
  selectParam(params, c, { key: "exposureMode", label: "Exposición", options: EXPOSURE_MODES, unset: true, rebuild: true });
  if (c.exposureMode === "auto") {
    selectParam(params, c, { key: "ev", label: "Compensación (EV)", options: EV_VALUES, unset: true });
  } else if (c.exposureMode === "manual") {
    selectParam(params, c, { key: "iso", label: "ISO", options: ISO_VALUES, unset: true });
    selectParam(params, c, { key: "shutter", label: "Obturador", options: SHUTTER_VALUES, unset: true });
  }
  selectParam(params, c, {
    key: "whiteBalance",
    label: "Balance de blancos",
    options: WHITE_BALANCES,
    unset: true,
    rebuild: true,
    onChange: (value) => {
      if (value === "custom" && c.whiteBalanceKelvin === null) c.whiteBalanceKelvin = 5500;
    },
  });
  if (c.whiteBalance === "custom") {
    numberParam(params, c, { key: "whiteBalanceKelvin", label: "Temperatura", unit: "K", min: 2000, max: 10000, step: 100, slider: true });
  }
  selectParam(params, c, {
    key: "focusMode",
    label: "Enfoque",
    options: FOCUS_MODES,
    unset: true,
    help: () => (c.focusMode === "infinity" ? "Enfoque fijo al infinito: bueno para mapas a más de 10 m" : ""),
  });
}

// ---------- Crear, importar y borrar ----------

/** "Órbita 3": el nombre del tipo de `component` (o del tipo dado) y cuántas misiones empiezan con uno así. */
function nextName(component) {
  const name = typeName(typeof component === "string" ? { type: component } : component);
  const count = Object.values(state.missions).filter((m) => m.components[0] && typeName(m.components[0]) === name).length;
  return `${name} ${count + 1}`;
}

/** Una misión nueva con un solo componente, abierta en él. */
function newMission(fresh) {
  const component = templates.born(fresh, lastDrone());
  openPlan(null, newPlan(nextName(component), [component], lastDrone()), component.id);
}

$("new-map").addEventListener("click", () => newMission(newMapComponent()));
$("new-orbit").addEventListener("click", () => newMission(newOrbitComponent()));

$("new-more").addEventListener("click", (event) => {
  event.stopPropagation();
  toggleAddMenu(
    $("new-more"),
    [
      ["corridor", "Corredor", "Franjas a lo largo de un río, un camino o una costa", () => newMission(newCorridorComponent())],
      ["waypoints", "Waypoints", "Un recorrido por puntos, con foto o espera en cada uno", () => newMission(newWaypointsComponent())],
      ["camera", "Foto", "Una foto desde un punto, mirando hacia donde quieras", () => newMission(newPhotoComponent())],
      ["pano", "Panorámica", "Esfera, 180°, angular o vertical desde un punto", () => newMission(newPanoComponent())],
      ["facade", "Fachada", "Fotos frente a un lado de un edificio, por columnas o filas", () => newMission(newFacadeComponent())],
      ["inspection", "Inspección", "Alrededor de una torre, un tanque o un edificio", () => newMission(newFacadeComponent("polygon"))],
      ["commands", "Comandos", "Esperar, fotos, video, gimbal, girar o cambiar de altura, en orden", () => newMission(newCommandsComponent())],
    ],
    $("new-more").parentElement,
  );
});

/** «Levantar un techo» (roof-ui.js): se toca la casa y sale la misión completa. */
const roofJob = createRoofJob({
  map,
  storage,
  toast,
  drone: lastDrone,
  nextName: () => `Techo ${Object.values(state.missions).filter((m) => /^techo\b/i.test(m.name)).length + 1}`,
  drawPlan,
  showStats,
  fitTo,
  takeoffIcon: (text) => pinIcon("takeoff draggable", "H", text),
  opened() {
    $("list-view").hidden = true;
    map.removeLayer(listLayer);
  },
  closed(back) {
    listLayer.addTo(map);
    if (back) $("list-view").hidden = false;
  },
  create(plan) {
    keepPlan(plan);
    openPlan(plan.id);
    toast("Misión creada. Mírala en 3D con «Ver el vuelo»", false, 4500);
  },
});
$("new-roof").addEventListener("click", () => roofJob.start());

/** Guarda una misión recién hecha y la deja por subir. */
function keepPlan(plan) {
  state.missions[plan.id] = plan;
  state.dirty[plan.id] = true;
  persist();
  scheduleSync();
}

/** Dónde va el área del próximo KML: una misión nueva ("plan") o un componente del plan abierto. */
let kmlTarget = "plan";

function importKml(target) {
  kmlTarget = target;
  $("kml-file").click();
}

$("import-kml").addEventListener("click", () => importKml("plan"));
$("kml-file").addEventListener("change", async (event) => {
  const file = event.target.files[0];
  event.target.value = "";
  if (!file) return;
  try {
    const text = await readKml(file);
    // Un .dronelink trae el plan entero de Dronelink; un GPX o un CSV de Litchi, waypoints; si no, es un KML.
    const result = text ? importDronelink(text) ?? importGpx(text) ?? importLitchiCsv(text) ?? readKmlText(text) : null;
    const imported = result?.plan?.components ?? result?.components ?? [];
    if (!imported.length) {
      toast("Ese archivo no tiene áreas, líneas ni puntos que se puedan usar", true);
      return;
    }
    if (kmlTarget === "component" && current) {
      // Se añaden a la misión abierta; uno que repita el identificador de otro recibe uno nuevo.
      const ids = new Set(current.components.map((c) => c.id));
      const added = imported.map((c) => (ids.has(c.id) ? { ...c, id: newMapComponent().id } : c));
      changePlan(() => current.components.push(...added), added.length === 1 ? added[0].id : null);
    } else {
      const plan = result.plan ? { ...result.plan, id: newPlan().id, updatedAt: Date.now(), folder: null } : newPlan(result.name || file.name.replace(/\.(km[lz]|dronelink|gpx|csv)$/i, ""), imported, lastDrone());
      keepPlan(plan);
      openPlan(plan.id, null, plan.components.length === 1 ? plan.components[0].id : null);
    }
    const message = result.plan ? `Misión importada: ${imported.length} ${imported.length === 1 ? "componente" : "componentes"}` : `Importado: ${importedText(imported)}`;
    const skipped = skippedText(result.skipped ?? []);
    toast(skipped ? `${message}. ${skipped}` : message);
  } catch (error) {
    toast(`No se pudo leer el archivo: ${error.message}`, true);
  }
});

/** "1 mapa, 2 corredores y 1 recorrido de 12 puntos". */
function importedText(components) {
  const count = (type) => components.filter((c) => c.type === type).length;
  const parts = [];
  const add = (n, one, many) => n && parts.push(`${n} ${n === 1 ? one : many}`);
  add(count("map"), "mapa", "mapas");
  add(count("corridor"), "corredor", "corredores");
  add(count("orbit"), "órbita", "órbitas");
  add(count("facade"), "fachada", "fachadas");
  add(count("zone"), "zona restringida", "zonas restringidas");
  add(components.filter((c) => c.type === "gcp").reduce((sum, c) => sum + c.points.length, 0), "punto de control", "puntos de control");
  for (const c of components.filter((c) => c.type === "waypoints")) parts.push(`un recorrido de ${c.points.length} puntos`);
  return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} y ${parts.at(-1)}` : parts[0];
}

/**
 * "No se importó: Facade y 2 Commands" con los componentes de Dronelink que el planificador no
 * tiene; null si no faltó ninguno. Igual que MissionFormat.skipped en la app.
 */
function skippedText(types) {
  if (!types.length) return null;
  const counts = new Map();
  for (const type of types) counts.set(type, (counts.get(type) ?? 0) + 1);
  const parts = [...counts].map(([type, n]) => (n === 1 ? type : `${n} ${type}`));
  return `No se importó: ${parts.length > 1 ? `${parts.slice(0, -1).join(", ")} y ${parts.at(-1)}` : parts[0]}`;
}

/** JSZip se carga solo cuando hace falta (para leer o crear un KMZ). */
async function loadJsZip() {
  if (window.JSZip) return window.JSZip;
  await new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js";
    script.onload = resolve;
    script.onerror = () => reject(new Error("no se pudo cargar el lector de KMZ"));
    document.head.append(script);
  });
  return window.JSZip;
}

/**
 * Guarda la misión como KMZ (o KML) para Google Earth. Con internet, las alturas van sobre el nivel
 * del mar con los datos del suelo; sin ellos, sobre el suelo.
 */
async function exportPlan(kmz) {
  const plan = current;
  if (!plan || !hasGeometry(plan)) return toast("La misión todavía no tiene nada que exportar", true);
  let ground = null;
  const takeoff = takeoffOf(plan);
  if (takeoff) {
    await ensureTerrain(planPoints(plan));
    const base = terrain.elevation(takeoff);
    if (base !== null) ground = TerrainFollow.reference(terrain, base);
  }
  let kml;
  try {
    kml = exportKml(plan, ground);
  } catch {
    // Falta el suelo en parte de la ruta: mejor todo sobre el suelo que a medias.
    ground = null;
    kml = exportKml(plan);
  }
  const name = plan.name.replace(/[\\/:*?"<>|]+/g, " ").trim() || "Misión";
  let blob;
  if (kmz) {
    const JSZip = await loadJsZip();
    const zip = new JSZip();
    zip.file("doc.kml", kml);
    blob = await zip.generateAsync({ type: "blob", mimeType: "application/vnd.google-earth.kmz", compression: "DEFLATE" });
  } else {
    blob = new Blob([kml], { type: "application/vnd.google-earth.kml+xml" });
  }
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = `${name}.${kmz ? "kmz" : "kml"}`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
  toast(ground ? `Exportado ${link.download}` : `Exportado ${link.download} (sin datos del terreno: alturas sobre el suelo)`);
}

/** La ruta en GPX o la misión en GeoJSON. */
function exportText(format) {
  const plan = current;
  if (!plan || !planResult?.flown) return toast("La misión todavía no tiene nada que exportar", true);
  const text = format === "gpx" ? exportGpx(plan) : exportGeoJson(plan);
  const name = plan.name.replace(/[\\/:*?"<>|]+/g, " ").trim() || "Misión";
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([text], { type: format === "gpx" ? "application/gpx+xml" : "application/geo+json" }));
  link.download = `${name}.${format}`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
  toast(`Exportado ${link.download}`);
}

/** Guarda la misión como archivo .dronelink, para importarla en Dronelink. Avisa lo que no pasa igual. */
function exportDronelinkFile() {
  const plan = current;
  const takeoff = plan && hasGeometry(plan) && plan.components.some((c) => c.enabled) ? takeoffOf(plan) : null;
  if (!takeoff) return toast("La misión todavía no tiene nada que exportar", true);
  let result;
  try {
    result = exportDronelink(plan, takeoff);
  } catch (error) {
    return toast(`No se pudo exportar: ${error.message}`, true);
  }
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([result.text], { type: "application/octet-stream" }));
  link.download = dronelinkFileName(plan.name);
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
  if (result.notes.length) toast(`Exportado ${link.download}. ${result.notes.join(" ")}`, false, 9000);
  else toast(`Exportado ${link.download}`);
}

/**
 * Un KMZ es un ZIP con el KML adentro (DJI lo guarda en wpmz/template.kml). Las rutas de DJI Fly
 * (y las que exporta la app del teléfono) traen los puntos solo en waylines.wpml.
 */
async function readKml(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!(bytes[0] === 0x50 && bytes[1] === 0x4b)) return new TextDecoder().decode(bytes);
  const zip = await (await loadJsZip()).loadAsync(bytes);
  const files = Object.values(zip.files);
  const entries = files.filter((f) => f.name.toLowerCase().endsWith(".kml"));
  const doc = entries.find((f) => /(^|\/)doc\.kml$/i.test(f.name));
  if (doc) return doc.async("string");
  const found = entries[0] ? await entries[0].async("string") : null;
  const waylines = files.find((f) => f.name.toLowerCase().endsWith(".wpml"));
  if (!found?.includes("<Placemark") && waylines) return waylines.async("string");
  return found;
}

/** Guarda una copia de `plan` como otra misión (otro id), lista para subir a GitHub. */
// ---------- Dividir y unir (como Split y Join de Dronelink) ----------

/**
 * Un diálogo con `title`, lo que arme `build(body, ready)` y Cancelar / `confirm`. `ready(true)`
 * habilita el botón; al tocarlo se cierra y corre `onConfirm`.
 */
function toolDialog({ title, confirm, build, onConfirm, onCancel = null, modal = true }) {
  const dialog = document.createElement("dialog");
  dialog.className = `dialog tool-dialog${modal ? "" : " floating"}`;
  dialog.innerHTML = `
    <form method="dialog">
      <header><h2></h2></header>
      <div class="tool-body"></div>
      <div class="dialog-actions">
        <span class="spacer"></span>
        <button class="button text" value="cancel" type="submit" formnovalidate>Cancelar</button>
        <button class="button primary confirm" type="button"></button>
      </div>
    </form>`;
  dialog.querySelector("h2").textContent = title;
  const button = dialog.querySelector(".confirm");
  button.textContent = confirm;
  build(dialog.querySelector(".tool-body"), (on) => (button.disabled = !on));
  let confirmed = false;
  button.addEventListener("click", () => {
    if (button.disabled) return;
    confirmed = true;
    dialog.close();
    onConfirm();
  });
  dialog.addEventListener("close", () => {
    dialog.remove();
    if (!confirmed) onCancel?.();
  });
  document.body.append(dialog);
  // Sin modal se puede mover el mapa con la ventana abierta.
  if (modal) dialog.showModal();
  else dialog.show();
  dialog.querySelector(".tool-body input")?.select();
  return dialog;
}

/** Mover, girar o escalar la misión entera; se ve en el mapa mientras escribes y se puede deshacer. */
function transformDialog() {
  if (!current || !PlanTransform.pivot(current)) return toast("Primero marca la misión en el mapa", true);
  const original = { components: clone(current.components), takeoff: clone(current.takeoff ?? null) };
  const base = { ...current, ...clone(original) };
  const pivot = PlanTransform.pivot(base);
  let change = { east: 0, north: 0, rotate: 0, scale: 1 };
  const show = (plan) => {
    current.components = plan.components;
    current.takeoff = plan.takeoff;
    refresh();
  };
  toolDialog({
    title: "Mover, girar o escalar la misión",
    confirm: "Aplicar",
    modal: false,
    build(body, ready) {
      body.innerHTML = `
        <div class="tool-grid">
          <label class="field"><span>Al este (m)</span><input data-key="east" inputmode="decimal" autocomplete="off" value="0" /></label>
          <label class="field"><span>Al norte (m)</span><input data-key="north" inputmode="decimal" autocomplete="off" value="0" /></label>
          <label class="field"><span>Girar a la derecha (°)</span><input data-key="rotate" inputmode="decimal" autocomplete="off" value="0" /></label>
          <label class="field"><span>Tamaño (%)</span><input data-key="scale" inputmode="decimal" autocomplete="off" value="100" /></label>
        </div>
        <button class="button outline small wide" type="button" data-center>Llevar al centro del mapa</button>
        <p class="fine">Negativo es al oeste o al sur. Gira y escala alrededor del centro, con el despegue; las alturas quedan igual. El mapa se puede mover con esto abierto.${
          base.components.some((c) => c.type === "gcp" && c.points.length) ? " Los puntos de control también se mueven: dejan de estar en sus coordenadas medidas." : ""
        }</p>
        <p class="tool-result"></p>`;
      const out = body.querySelector(".tool-result");
      const inputs = [...body.querySelectorAll("input[data-key]")];
      const update = () => {
        const v = Object.fromEntries(inputs.map((input) => [input.dataset.key, Number(input.value.replace(",", ".") || 0)]));
        if (!Object.values(v).every(Number.isFinite) || !(v.scale >= PlanTransform.MIN_SCALE * 100 && v.scale <= PlanTransform.MAX_SCALE * 100) || Math.hypot(v.east, v.north) > 50000) {
          out.textContent = "Escribe números: el tamaño va de 10 a 1000 % y se mueve hasta 50 km";
          return ready(false);
        }
        change = { east: v.east, north: v.north, rotate: v.rotate, scale: v.scale / 100 };
        show(PlanTransform.apply(base, change, pivot));
        const moved = Math.hypot(change.east, change.north);
        out.textContent = keepTogether(
          [moved >= 0.5 ? `Se mueve ${distanceText(moved)} hacia el ${compass(Geo.normalize((Math.atan2(change.east, change.north) * 180) / Math.PI))}` : null,
            change.rotate % 360 ? `gira ${num(change.rotate, 0)}°` : null,
            change.scale !== 1 ? `queda al ${num(change.scale * 100, 0)} %` : null]
            .filter(Boolean)
            .join(", ") || "Sin cambios",
        );
        ready(moved >= 0.01 || change.rotate % 360 !== 0 || change.scale !== 1);
      };
      body.addEventListener("input", debounced(update, 120));
      body.querySelector("[data-center]").addEventListener("click", () => {
        const c = map.getCenter();
        const offset = PlanTransform.offsetTo(base, [c.lat, c.lng]);
        inputs[0].value = String(Math.round(offset.east * 10) / 10);
        inputs[1].value = String(Math.round(offset.north * 10) / 10);
        update();
      });
      update();
    },
    onCancel() {
      show({ components: clone(original.components), takeoff: clone(original.takeoff) });
    },
    onConfirm() {
      const result = PlanTransform.apply(base, change, pivot);
      current.components = clone(original.components);
      current.takeoff = clone(original.takeoff);
      changePlan(() => {
        current.components = result.components;
        current.takeoff = result.takeoff;
      });
      const roofs = current.components.some((c) => RoofAltitude.of(c) !== null);
      toast(roofs ? "Misión movida. El techo de ahí puede estar a otra altura: ábrelo y revísalo" : "Misión movida: puedes deshacerlo (Ctrl+Z)", false, roofs ? 5000 : 2500);
    },
  });
}

/** Corre `work` un momento después del último cambio (para no recalcular con cada tecla). */
function debounced(work, ms = 200) {
  let timer = null;
  return () => {
    clearTimeout(timer);
    timer = setTimeout(work, ms);
  };
}

/** Guarda misiones nuevas en la lista (y en GitHub, en un momento). */
function saveNewPlans(plans) {
  for (const plan of plans) {
    state.missions[plan.id] = clone(plan);
    state.dirty[plan.id] = true;
  }
  persist();
  scheduleSync();
}

/** Dividir la misión en varias de un tiempo máximo cada una (una por batería). */
function splitPlanDialog() {
  if (!current || !planResult?.flown) return toast("Primero marca la misión en el mapa", true);
  const plan = clone(current);
  let split = null;
  toolDialog({
    title: `Dividir «${plan.name}»`,
    confirm: "Dividir",
    build(body, ready) {
      body.innerHTML = `
        <label class="field"><span>Tiempo máximo de vuelo de cada misión (min)</span><input inputmode="decimal" autocomplete="off" /></label>
        <p class="fine">Cuenta el despegue, el regreso y el aterrizaje. Con la batería normal el ${droneName(plan.drone)} vuela unos ${num(droneOf(plan.drone).batteryMinutes)} min: deja reserva. Los componentes van en orden y el mapa que no cabe se corta entre dos líneas.</p>
        <p class="tool-result"></p>`;
      const input = body.querySelector("input");
      const out = body.querySelector(".tool-result");
      input.value = String(MissionSplit.DEFAULT_MINUTES);
      const update = () => {
        const minutes = Number(input.value.replace(",", "."));
        if (!(minutes >= 1)) {
          split = null;
          out.textContent = "Escribe los minutos (1 o más)";
          return ready(false);
        }
        split = MissionSplit.splitPlan(plan, minutes * 60);
        ready(split.plans.length > 1);
        out.replaceChildren();
        if (split.plans.length <= 1) {
          out.textContent = `Cabe entera: ${formatDuration(PlanPlanner.plan(plan).durationSeconds)}. No hace falta dividirla.`;
          return;
        }
        const line = (text, className = "") => {
          const el = document.createElement("span");
          el.className = className;
          el.textContent = text;
          out.append(el);
        };
        line(`Quedan ${split.plans.length} misiones nuevas; la más larga, ${formatDuration(split.longest)}.`);
        split.plans.forEach((p, i) => line(`${p.name}: ${p.components.filter((c) => !neverFlies(c)).map(componentName).join(", ")} · ${formatDuration(split.seconds[i])}`, "tool-row"));
        if (split.over > 0) line(`${split.over} pasan del tiempo: una línea sola es muy larga, está muy lejos del despegue o un componente no se puede cortar.`, "tool-warn");
        line("Esta misión queda igual.", "tool-note");
      };
      input.addEventListener("input", debounced(update));
      update();
    },
    onConfirm() {
      if (!split || split.plans.length < 2) return;
      saveNewPlans(split.plans);
      toast(`Quedaron ${split.plans.length} misiones nuevas en la lista («${split.plans[0].name}»…); esta quedó igual`, false, 5000);
    },
  });
}

/** Escaneo 3D: la órbita se cambia por anillos a varias alturas mirando al centro (se puede deshacer). */
function scanDialog(orbit) {
  const options = HemisphereScan.defaults(orbit, current.drone);
  const drone = droneOf(current.drone);
  const sizeText = (size) => `${photoSizeLabel(drone, size)}: una foto cada ${num(minPhotoInterval(size, drone), minPhotoInterval(size, drone) % 1 ? 1 : 0)} s`;
  let components = null;
  toolDialog({
    title: "Escaneo 3D en hemisferio",
    confirm: "Crear anillos",
    build(body, ready) {
      body.innerHTML = `
        <label class="field"><span>Distancia al centro del objeto (m)</span><input data-key="distance" inputmode="decimal" autocomplete="off" /></label>
        <label class="field"><span>Altura del centro del objeto sobre el despegue (m)</span><input data-key="height" inputmode="decimal" autocomplete="off" /></label>
        <label class="field"><span>Anillos (1 a ${HemisphereScan.MAX_RINGS})</span><input data-key="rings" inputmode="numeric" autocomplete="off" /></label>
        <label class="field"><span>Fotos por anillo</span><input data-key="photos" inputmode="numeric" autocomplete="off" /></label>
        <div class="tool-choices">
          <label${drone.large ? "" : " hidden"}><input type="radio" name="scan-size" value="12mp" /> ${sizeText("12mp")}, más fotos por vuelta</label>
          <label${drone.large ? "" : " hidden"}><input type="radio" name="scan-size" value="48mp" /> ${sizeText("48mp")}, más detalle</label>
          <label><input type="checkbox" name="scan-top" /> Una foto desde arriba, mirando hacia abajo</label>
        </div>
        <p class="fine">Los anillos van de ${HemisphereScan.MIN_ELEVATION}° a ${HemisphereScan.MAX_ELEVATION}° sobre el horizonte del objeto, todos a la misma distancia, y el gimbal apunta solo al centro. Revisa que no haya árboles ni cables en el camino.</p>
        <p class="tool-result"></p>`;
      const out = body.querySelector(".tool-result");
      const inputs = [...body.querySelectorAll("input[data-key]")];
      inputs.forEach((input) => (input.value = String(options[input.dataset.key])));
      body.querySelector(`input[name="scan-size"][value="${options.photoSize}"]`).checked = true;
      body.querySelector('input[name="scan-top"]').checked = options.top;
      const update = () => {
        for (const input of inputs) options[input.dataset.key] = Number(input.value.replace(",", "."));
        options.photoSize = body.querySelector('input[name="scan-size"]:checked').value;
        options.top = body.querySelector('input[name="scan-top"]').checked;
        const problem =
          !(options.distance >= 5 && options.distance <= 300) ? "La distancia va de 5 a 300 m" :
          !(options.height >= -50 && options.height <= 115) ? "La altura del centro va de −50 a 115 m" :
          !(Number.isInteger(options.rings) && options.rings >= 1 && options.rings <= HemisphereScan.MAX_RINGS) ? `Escribe de 1 a ${HemisphereScan.MAX_RINGS} anillos` :
          !(Number.isInteger(options.photos) && options.photos >= 4 && options.photos <= 120) ? "Escribe de 4 a 120 fotos por anillo" : null;
        if (problem) {
          components = null;
          out.textContent = problem;
          return ready(false);
        }
        components = HemisphereScan.components(options);
        const result = PlanPlanner.plan({ ...current, components: current.components.flatMap((c) => (c.id === orbit.id ? components : [c])) });
        ready(true);
        const rings = components.filter((c) => c.type === "orbit");
        const line = (text, className = "") => {
          const el = document.createElement("span");
          el.className = className;
          el.textContent = keepTogether(text);
          return el;
        };
        out.replaceChildren(
          ...rings.map((c) => line(`${c.name}: radio ${num(c.radius, 1)} m a ${num(c.altitude, 1)} m de altura · ${num(c.speed * KMH, 1)} km/h · foto cada ${num(c.photoInterval, 1)} s`, "tool-row")),
          line(`La misión queda en ${formatDuration(result.durationSeconds)} con unas ${num(result.photoCount)} fotos.`),
          line("Puedes deshacerlo (Ctrl+Z).", "tool-note"),
        );
      };
      body.addEventListener("input", debounced(update));
      update();
    },
    onConfirm() {
      if (!components) return;
      changePlan(() => {
        current.components = current.components.flatMap((c) => (c.id === orbit.id ? components : [c]));
      }, null);
      toast(`Escaneo 3D: ${components.filter((c) => c.type === "orbit").length} anillos${components.some((c) => c.type === "photo") ? " y la foto de arriba" : ""}`);
    },
  });
}

/** Dividir un mapa en partes, en esta misión (se puede deshacer) o en misiones nuevas. */
function splitMapDialog(map) {
  const maxParts = MissionSplit.maxParts(map);
  if (maxParts < 2) return toast(map.boundary.length < 3 ? "Primero marca el área en el mapa" : "El mapa tiene una sola línea", true);
  let parts = 2;
  let apart = false;
  toolDialog({
    title: `Dividir «${componentName(map)}»`,
    confirm: "Dividir",
    build(body, ready) {
      body.innerHTML = `
        <label class="field"><span>Partes (2 a ${maxParts})</span><input inputmode="numeric" autocomplete="off" value="2" /></label>
        <div class="tool-choices">
          <label><input type="radio" name="split-where" value="here" checked /> En esta misión, una parte detrás de otra</label>
          <label><input type="radio" name="split-where" value="apart" /> En misiones nuevas (una por parte, con lo demás igual)</label>
        </div>
        <p class="fine">Cada parte conserva las líneas del mapa, con el mismo número de líneas en cada una.</p>
        <p class="tool-result"></p>`;
      const input = body.querySelector("input");
      const out = body.querySelector(".tool-result");
      body.querySelectorAll('input[name="split-where"]').forEach((radio) => radio.addEventListener("change", () => (apart = radio.value === "apart" && radio.checked)));
      const update = () => {
        const n = Number(input.value);
        if (!Number.isInteger(n) || n < 2 || n > maxParts) {
          out.textContent = `Escribe de 2 a ${maxParts} partes (una por línea como mucho)`;
          return ready(false);
        }
        parts = n;
        ready(true);
        out.replaceChildren(
          ...MissionSplit.splitMap(map, n).map((piece) => {
            const route = MapPlanner.plan(piece);
            const el = document.createElement("span");
            el.className = "tool-row";
            el.textContent = `${piece.name}: ${route.legs.length} líneas · ${formatDuration(route.durationSeconds)}`;
            return el;
          }),
        );
      };
      input.addEventListener("input", debounced(update));
      update();
    },
    onConfirm() {
      if (apart) {
        const plans = MissionSplit.splitMapIntoPlans(current, map.id, parts);
        saveNewPlans(plans);
        toast(`Quedaron ${plans.length} misiones nuevas en la lista; esta quedó igual`, false, 5000);
        return;
      }
      const before = new Set(current.components.map((c) => c.id));
      const split = MissionSplit.splitMapInPlan(current, map.id, parts);
      const first = split.components.find((c) => !before.has(c.id));
      changePlan(() => {
        current.components = split.components;
        current.takeoff = split.takeoff;
      }, first?.id ?? null);
      toast("Dividido en partes: puedes deshacerlo (Ctrl+Z)");
    },
  });
}

/** Unir esta misión con otras en una nueva, empezando por la de despegue más cercano. */
function joinDialog() {
  if (!current) return;
  const home = takeoffOf(current);
  const others = MissionSplit.joinOrder(
    current,
    Object.values(state.missions).filter((p) => p.id !== current.id && p.components.length > 0),
  );
  if (others.length === 0) return toast("No hay otras misiones con componentes", true);
  const chosen = new Set();
  toolDialog({
    title: `Unir «${current.name}» con…`,
    confirm: "Unir",
    build(body, ready) {
      body.innerHTML = `
        <div class="tool-choices tool-list"></div>
        <p class="fine">Queda una misión nueva con los componentes de esta y después los de las que escojas, empezando por la que despega más cerca. Despega donde esta y usa sus ajustes. Las alturas siguen siendo sobre el despegue: si otra despegaba más alto o más bajo, revisa sus alturas. Las originales quedan igual.</p>`;
      const list = body.querySelector(".tool-list");
      for (const other of others) {
        const at = takeoffOf(other);
        const label = document.createElement("label");
        label.innerHTML = '<input type="checkbox" /> <span class="name"></span> <span class="dist"></span>';
        label.querySelector(".name").textContent = other.name;
        const away = home && at ? Geo.distance(home, at) : null;
        label.querySelector(".dist").textContent = away === null ? "" : away < 5 ? "mismo despegue" : `a ${distanceText(away)}`;
        label.querySelector("input").addEventListener("change", (event) => {
          if (event.target.checked) chosen.add(other.id);
          else chosen.delete(other.id);
          ready(chosen.size > 0);
        });
        list.append(label);
      }
      ready(false);
    },
    onConfirm() {
      const picked = others.filter((p) => chosen.has(p.id));
      if (!picked.length) return;
      const joined = MissionSplit.join(clone(current), picked);
      saveNewPlans([joined]);
      closeEditor();
      openPlan(joined.id);
      toast(`Ahora editas «${joined.name}»: las originales quedaron igual`, false, 5000);
    },
  });
}

function duplicateMission(plan) {
  const copy = duplicatePlan(plan, Object.values(state.missions).map((m) => m.name));
  state.missions[copy.id] = clone(copy);
  state.dirty[copy.id] = true;
  persist();
  scheduleSync();
  return copy;
}

/** Cambia la carpeta de la misión abierta; se puede deshacer. */
function moveCurrent() {
  if (!current) return;
  folderList.moveDialog(current, foldersOf(Object.values(state.missions)), (folder) => {
    remember();
    Object.assign(current, moveToFolder(current, folder));
    state.missions[current.id] = clone(current);
    state.dirty[current.id] = true;
    persist();
    scheduleSync();
    refresh();
    toast(folder ? `Ahora está en «${folder}»` : "Quedó sin carpeta");
  });
}

function duplicateCurrent() {
  if (!current) return;
  if (!hasGeometry(current)) return toast("Primero marca la misión en el mapa", true);
  // Los cambios ya están guardados: se sigue editando la copia y la original queda como está.
  const copy = duplicateMission(current);
  closeEditor();
  openPlan(copy.id);
  toast(`Ahora editas «${copy.name}»: la original quedó igual`);
}

/** Quita una misión de aquí y la deja por borrar en GitHub, y con eso del teléfono. Devuelve la misión, o undefined si ya no estaba. */
function removeMission(id) {
  const plan = state.missions[id];
  if (!plan) return undefined;
  if (state.shas[id]) state.deleted[id] = plan.name;
  delete state.missions[id];
  delete state.dirty[id];
  persist();
  scheduleSync();
  return plan;
}

function deleteCurrent() {
  if (!current || !confirm(`¿Borrar «${current.name}»? También se borra del teléfono.`)) return;
  removeMission(current.id);
  current = { ...current, components: [] }; // Para que closeEditor no la vuelva a guardar.
  closeEditor();
}

/** Las que se borraron de la lista con el aviso a la vista: «Deshacer» las devuelve todas. */
let justDeleted = [];
let deletedAt = -Infinity;
// La lista sube al borrar: el segundo clic de un doble clic caería en la misión siguiente.
$("mission-list").addEventListener("click", (event) => event.timeStamp - deletedAt < 500 && event.stopPropagation(), true);

/** Borra una misión desde la lista, sin preguntar: el aviso deja deshacerlo. */
function deleteFromList(id) {
  const plan = removeMission(id);
  if (!plan) return;
  deletedAt = performance.now();
  justDeleted = toastUndo === restoreDeleted ? [...justDeleted, plan] : [plan];
  renderList();
  const what = justDeleted.length === 1 ? `Se borró «${plan.name}»` : `Se borraron ${justDeleted.length} misiones`;
  toast(token ? `${what}, también del teléfono` : what, false, 8000, restoreDeleted);
}

/** Devuelve las que se acaban de borrar, aunque ya se hayan borrado en GitHub: se suben otra vez. */
function restoreDeleted() {
  for (const plan of justDeleted) {
    delete state.deleted[plan.id];
    // Pudo volver sola, si otro aparato la había editado.
    if (state.missions[plan.id]) continue;
    state.missions[plan.id] = restored(plan);
    state.dirty[plan.id] = true;
  }
  persist();
  scheduleSync();
  if (!current) renderList();
  toast(justDeleted.length === 1 ? `«${justDeleted[0].name}» está de vuelta` : `Las ${justDeleted.length} misiones están de vuelta`);
}

/** Lo que en Dronelink está en el "…" del plan: dividir, unir, duplicar, exportar y borrar. */
function planMenuItems() {
  const shaped = hasGeometry(current);
  const needsShape = (action) => () => (shaped ? action() : toast("Primero marca la misión en el mapa", true));
  return [
    ["split", "Dividir por tiempo de vuelo", "Varias misiones que caben cada una en una batería, con este despegue", () => (planResult?.flown ? splitPlanDialog() : toast("Primero marca la misión en el mapa", true))],
    ["join", "Unir con otras misiones", "Una sola con los componentes de varias, por cercanía", () => joinDialog()],
    ["copy", "Duplicar misión", "Una copia aparte para probar otros parámetros; esta queda igual", () => duplicateCurrent()],
    ["folder", "Mover a carpeta", current.folder ? `Está en «${current.folder}»` : "Para ordenar la lista de misiones, aquí y en el teléfono", () => moveCurrent()],
    ["fit", "Mover, girar o escalar", "Toda la misión y el despegue juntos, por ejemplo a otro lugar del mapa", needsShape(() => transformDialog())],
    ["upload", "Comparar con un vuelo", "El registro de la app, AirData, Litchi, FlightReader o un GPX: dónde se desvió y qué faltó", needsShape(() => pickFlightLog())],
    ["camera", "Revisar fotos tomadas", "Las fotos del dron (JPEG) o su registro de la app (Fotos para PPK): dónde quedaron pocas y una misión para repetirlas", needsShape(() => pickPhotos())],
    ["plan", "Informe en PDF", "Para imprimir o mandar al cliente: el mapa, el resumen, los ajustes y la revisión", () => openReport()],
    ["download", "Exportar KMZ", "Para verla en 3D en Google Earth; trae la misión entera", needsShape(() => exportPlan(true))],
    ["download", "Exportar KML", "Lo mismo sin comprimir: al importarlo aquí o en el teléfono queda igual", needsShape(() => exportPlan(false))],
    ["download", "Exportar a Dronelink", "Un archivo .dronelink: en la web de Dronelink usa Importar", needsShape(() => exportDronelinkFile())],
    ["download", "Exportar GPX", "La ruta con la altura sobre el despegue, para otras apps de mapas", needsShape(() => exportText("gpx"))],
    ["download", "Exportar GeoJSON", "Las áreas, la ruta en 3D y las fotos, para QGIS o geojson.io", needsShape(() => exportText("geojson"))],
    ["delete", "Borrar misión", "También se borra del teléfono", () => deleteCurrent(), { danger: true }],
  ];
}

/** El informe para imprimir (report-app.js, que se carga la primera vez que se usa), con lo que ya se sabe de la misión. */
async function openReport() {
  const plan = current;
  const layer = map.hasLayer(baseLayers.esri) ? baseLayers.esri : baseLayers.bing;
  const flight = comparison?.planId === plan.id && comparison.result ? comparison.log : null;
  try {
    const { openReportView } = await import("./report-app.js?v=20261229e");
    if (current !== plan) return;
    await openReportView(plan, {
      terrain,
      ensureTerrain,
      faaSource,
      loadHours,
      when: forecastHour,
      flown: flight && { at: flight.start, photos: flight.photos, samples: flight.samples },
      storage,
      imagery: (z, x, y) => (layer === baseLayers.bing ? bingUrl(z, x, y) : L.Util.template(layer._url, { z, x, y })),
      maxImageryZoom: layer === baseLayers.bing ? 20 : 19,
      credit: layer.getAttribution(),
    });
  } catch (error) {
    console.warn("Informe:", error);
    toast("No se pudo abrir el informe: revisa la conexión a internet", true);
  }
}

$("plan-more").addEventListener("click", (event) => {
  event.stopPropagation();
  if (current) toggleAddMenu($("plan-more"), planMenuItems(), $("plan-more").closest("header"));
});

/** Un nombre que no cabe al lado de los botones baja a su propia línea, para verlo entero. */
function fitName() {
  const input = $("plan-name");
  input.title = input.value;
  input.classList.remove("long");
  input.classList.toggle("long", input.scrollWidth > input.clientWidth);
}
window.addEventListener("resize", fitName);

$("plan-name").addEventListener("input", (event) => {
  fitName();
  const name = event.target.value.trim();
  if (!current || !name) return;
  current.name = name;
  save();
});
$("plan-name").addEventListener("keydown", (event) => {
  if (event.key === "Enter") event.target.blur();
});
$("plan-back").addEventListener("click", closeEditor);
$("plan-done").addEventListener("click", closeEditor);

// ---------- Herramientas del mapa ----------

$("tool-undo").addEventListener("click", undo);
$("tool-redo").addEventListener("click", redo);
$("tool-clear").addEventListener("click", () => {
  const component = selected();
  if (!component) return;
  if (exclusionEditor.drawing) return exclusionEditor.cancel();
  editGeometry(() => {
    if (component.type === "map") {
      component.boundary = [];
      component.start = null;
    } else if (component.type === "corridor") {
      component.path = [];
    } else if (component.type === "orbit") {
      component.center = null;
    } else if (component.type === "waypoints" || component.type === "gcp") {
      component.points = [];
      if (component.type === "waypoints") component.poi = null;
      selectedPoint = null;
    } else if (isPointType(component)) {
      component.position = null;
    } else if (component.type === "facade" || component.type === "zone") {
      component.boundary = [];
    } else if (component.type === "commands") {
      component.position = null;
    }
  });
  buildPanel();
});
$("tool-fit").addEventListener("click", () => {
  if (roofJob.isOpen()) return roofJob.fit();
  if (!current) return fitAll();
  const component = selected();
  fitTo(component ? componentPoints(component) : planPoints(current));
});
$("tool-locate").addEventListener("click", () => {
  if (!navigator.geolocation) return toast("Este navegador no da la ubicación", true);
  navigator.geolocation.getCurrentPosition(
    (position) => map.setView([position.coords.latitude, position.coords.longitude], 18),
    () => toast("No se pudo obtener tu ubicación", true),
    { enableHighAccuracy: true, timeout: 10000 },
  );
});

// Capas: imágenes de Esri o de Bing, y nombres de lugares encima.
function setBase(key) {
  for (const [name, layer] of Object.entries(baseLayers)) {
    if (name === key) layer.addTo(map).bringToBack();
    else map.removeLayer(layer);
  }
  document.querySelectorAll("#layer-menu [data-base]").forEach((b) => b.classList.toggle("selected", b.dataset.base === key));
  storage.set(BASE_KEY, key);
}

function setLabels(on) {
  if (on) labels.addTo(map);
  else map.removeLayer(labels);
  $("layer-labels").classList.toggle("selected", on);
  storage.set(LABELS_KEY, on ? "1" : "0");
}

$("tool-photos").addEventListener("click", () => setPhotoMarkers(!photoMarkers));
setPhotoMarkers(photoMarkers, false);

$("tool-layers").addEventListener("click", (event) => {
  event.stopPropagation();
  $("layer-menu").hidden = !$("layer-menu").hidden;
});
document.querySelectorAll("#layer-menu [data-base]").forEach((button) =>
  button.addEventListener("click", () => setBase(button.dataset.base)),
);
$("layer-labels").addEventListener("click", () => setLabels(!map.hasLayer(labels)));
document.addEventListener("click", (event) => {
  if (!$("layer-menu").contains(event.target)) $("layer-menu").hidden = true;
});
setBase(baseLayers[storage.get(BASE_KEY)] ? storage.get(BASE_KEY) : "bing");
setLabels(storage.get(LABELS_KEY) !== "0");

// Los límites de altura de la FAA. Un clic en una celda dice cuál es, salvo editando un componente.
const faaLayer = createFaaLayer({
  map,
  source: faaSource,
  storage,
  insets: () =>
    window.innerWidth <= 760
      ? { left: 0, top: 96, right: 60, bottom: document.body.classList.contains("previewing") ? 0 : window.innerHeight * 0.52 }
      : { left: panelsRight(), top: 96, right: 60, bottom: 24 },
  canTap: () => !selected() && !document.body.classList.contains("previewing"),
});
function setFaaLayer(on) {
  faaLayer.setEnabled(on);
  showFaaButton();
}

function showFaaButton() {
  $("layer-faa").classList.toggle("selected", faaLayer.enabled);
  $("layer-faa").setAttribute("aria-pressed", String(faaLayer.enabled));
}

showFaaButton();
$("layer-faa").addEventListener("click", () => setFaaLayer(!faaLayer.enabled));
// Al volver la conexión se pide enseguida lo que no se pudo bajar.
window.addEventListener("online", () => {
  faaSource.retry();
  faaLayer.refresh();
  helpUpdaters.forEach((update) => update());
});

/** Tema de la web, como en Dronelink: el del sistema (por defecto), claro u oscuro. */
const THEME_KEY = "mini4pro.theme";
const THEMES = { system: "Sistema", light: "Claro", dark: "Oscuro" };
const darkQuery = matchMedia("(prefers-color-scheme: dark)");
const themeChoice = () => (THEMES[storage.get(THEME_KEY)] ? storage.get(THEME_KEY) : "system");

function applyTheme() {
  const choice = themeChoice();
  const dark = choice === "dark" || (choice === "system" && darkQuery.matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", dark ? "#0b0e11" : "#eef1f5");
  document.querySelectorAll("#layer-menu [data-theme-choice]").forEach((b) => b.classList.toggle("selected", b.dataset.themeChoice === choice));
}

function setTheme(choice) {
  storage.set(THEME_KEY, choice);
  applyTheme();
  // La gráfica del terreno toma sus colores al dibujarse.
  if (current) buildPanel();
}

document.querySelectorAll("#layer-menu [data-theme-choice]").forEach((button) => button.addEventListener("click", () => setTheme(button.dataset.themeChoice)));
darkQuery.addEventListener("change", applyTheme);
applyTheme();

document.addEventListener("keydown", (event) => {
  // Con una ventana abierta, el teclado es de ella: Escape la cierra sin salir también de lo de atrás.
  if (document.querySelector("dialog:modal")) return;
  const active = document.activeElement;
  // Una barra deslizante no es para escribir: ahí siguen andando los atajos.
  const typing = ["INPUT", "TEXTAREA", "SELECT"].includes(active?.tagName) && active.type !== "range";
  const mod = event.ctrlKey || event.metaKey;
  if (mod && !typing && event.key.toLowerCase() === "z") {
    event.preventDefault();
    if (event.shiftKey) redo();
    else undo();
  } else if (mod && !typing && event.key.toLowerCase() === "y") {
    event.preventDefault();
    redo();
  } else if (event.key === "Escape" && !$("layer-menu").hidden) {
    $("layer-menu").hidden = true;
  } else if (event.key === "Escape" && $("add-menu")) {
    $("add-menu").remove();
  } else if (event.key === "Escape" && !typing && faaLayer.closeInfo()) {
    event.preventDefault();
  } else if (preview.timeline && event.key === "Escape") {
    closePreview();
  } else if (preview.timeline && event.key === " " && !typing) {
    event.preventDefault();
    togglePreview();
  } else if (event.key === "Escape" && !typing && exclusionEditor.drawing && !document.querySelector("dialog[open]")) {
    exclusionEditor.cancel();
  } else if (event.key === "Escape" && !typing && current && !$("sync-dialog").open) {
    if (selectedId) componentBack();
    else closeEditor();
  }
});

/** Las zonas excluidas de los mapas (exclusions-ui.js). */
const exclusionEditor = createExclusionEditor({
  selected,
  planResult: () => planResult,
  editGeometry,
  save,
  refresh,
  buildPanel,
  showView,
  fitTo,
  drawShapeHandles,
  helpUpdaters,
  section,
  note,
  buttonParam,
  buttonRow,
  toast,
});

// ---------- Vista previa del vuelo ----------

/**
 * La vista previa animada, como la de Dronelink: el dron recorre la misión en tiempo real (×1) o a
 * ×10, ×30 o ×100, y destella en cada foto, que queda marcada donde se tomó.
 */
const preview = {
  timeline: null,
  time: 0,
  speed: 30,
  playing: false,
  frame: 0,
  last: 0,
  layer: L.layerGroup(),
  drone: null,
  trail: [],
  footprint: null,
  // Las fotos ya tomadas, una marca por cada una.
  shots: L.layerGroup(),
  shown: 0,
  // "map" (desde arriba), o la cámara de la vista 3D: "free", "follow" o "camera".
  view: "map",
  view3d: null,
  scene: null,
  // Los edificios y los árboles de la vista 3D (lidar-source.js), que se pueden apagar.
  buildings: true,
  around: null,
  // La línea de tiempo abierta debajo de los controles, en vez de la gráfica de altura sola.
  actions: true,
};
const PREVIEW_SPEED_KEY = "mini4pro.previewSpeed";
preview.speed = Number(storage.get(PREVIEW_SPEED_KEY)) || 30;
const PREVIEW_VIEW_KEY = "mini4pro.previewView";
const PREVIEW_VIEWS = [...document.querySelectorAll("#preview-views [data-view]")].map((b) => b.dataset.view);
if (PREVIEW_VIEWS.includes(storage.get(PREVIEW_VIEW_KEY))) preview.view = storage.get(PREVIEW_VIEW_KEY);

const PREVIEW_BUILDINGS_KEY = "mini4pro.previewBuildings";
preview.buildings = storage.get(PREVIEW_BUILDINGS_KEY) !== "no";
const PREVIEW_ACTIONS_KEY = "mini4pro.previewActions";
preview.actions = storage.get(PREVIEW_ACTIONS_KEY) !== "no";
/** En una ventana de este tamaño no cabe la línea de tiempo (en styles.css, donde se esconde su botón). */
const smallWindow = window.matchMedia("(max-width: 760px), (max-height: 520px)");

const clock = (seconds) => {
  const s = Math.max(0, Math.round(seconds));
  return s >= 3600 ? `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

/** La vista previa de la misión, o solo de `parts` (los ids de los componentes que se vuelan). */
function openPreview(parts = null) {
  if (!current) return;
  closePreview();
  if (exclusionEditor.drawing) {
    exclusionEditor.leave();
    refresh();
    buildPanel();
  }
  const flown = MissionParts.restrict(current, parts);
  const timeline = FlightPreview.timeline(flown);
  if (!timeline.segments.length) return toast("La misión todavía no tiene nada que volar", true);
  if (parts) toast(`Vista previa: ${MissionParts.describe(current, parts)} · ${clock(timeline.duration)}`);
  preview.timeline = timeline;
  preview.scene = Scene3d.of(flown, timeline);
  preview.time = 0;
  const path = [timeline.segments[0].from.position, ...timeline.segments.map((s) => s.to.position)];
  // Toda la ruta tenue y lo ya volado en blanco, que se distinga de las líneas de los componentes.
  L.polyline(path, { color: "#fff", weight: 2, opacity: 0.4, dashArray: "4 6", interactive: false }).addTo(preview.layer);
  preview.trail = [
    L.polyline([], { color: "#000", weight: 7, opacity: 0.3, interactive: false }),
    L.polyline([], { color: "#fff", weight: 3.5, opacity: 1, interactive: false }),
  ];
  preview.trail.forEach((line) => line.addTo(preview.layer));
  preview.footprint = L.polygon([], { color: "#fff", weight: 1.5, fillColor: ACCENT, fillOpacity: 0.18, interactive: false }).addTo(preview.layer);
  preview.shots.clearLayers();
  preview.shots.addTo(preview.layer);
  preview.shown = 0;
  preview.drone = L.marker(path[0], {
    icon: L.divIcon({
      className: "",
      html: `<div class="preview-drone"><span class="flash"></span><svg class="cone" viewBox="0 0 120 120"><path d="M60,60 L${60 + 58 * Math.sin(rad(-LENS_DEGREES / 2))},${60 - 58 * Math.cos(rad(-LENS_DEGREES / 2))} A58,58 0 0 1 ${60 + 58 * Math.sin(rad(LENS_DEGREES / 2))},${60 - 58 * Math.cos(rad(LENS_DEGREES / 2))} Z" /></svg><span class="body"><svg viewBox="0 0 24 24"><path d="M12,3 L19,20 L12,16 L5,20 Z" /></svg></span></div>`,
      iconSize: [120, 120],
      iconAnchor: [60, 60],
    }),
    interactive: false,
    keyboard: false,
    zIndexOffset: 2000,
  }).addTo(preview.layer);
  preview.layer.addTo(map);
  $("map-hint").hidden = true;
  $("preview-bar").hidden = false;
  $("preview-views").hidden = false;
  document.body.classList.add("previewing");
  $("preview-total").textContent = clock(timeline.duration);
  drawPreviewProfile(timeline);
  previewTimeline.show(FlightActions.of(timeline), $("preview-graph").cloneNode(true), $("preview-highest").textContent);
  placeTimeline();
  document.querySelectorAll("#preview-bar [data-speed]").forEach((b) => b.classList.toggle("selected", Number(b.dataset.speed) === preview.speed));
  fitTo(planPoints(current));
  showPreviewFrame();
  playPreview(true);
  setPreviewView(preview.view);
}

/** Cambia entre el mapa y la vista 3D (view3d.js, que se carga la primera vez que se usa). */
async function setPreviewView(view) {
  preview.view = view;
  document.querySelectorAll("#preview-views [data-view]").forEach((b) => {
    b.classList.toggle("selected", b.dataset.view === view);
    b.setAttribute("aria-pressed", String(b.dataset.view === view));
  });
  showBuildingsButton();
  if (view === "map") {
    close3d();
    if (preview.timeline) fitTo(planPoints(current));
    return;
  }
  if (preview.view3d) return preview.view3d.setMode(view);
  try {
    const [{ createView3d }, { nearby }] = await Promise.all([import("./view3d.js?v=20261229d"), import("./lidar-source.js?v=20261228d")]);
    // Mientras cargaba se pudo cerrar la vista previa o volver al mapa.
    if (!preview.timeline || preview.view === "map" || preview.view3d) return;
    const layer = map.hasLayer(baseLayers.esri) ? baseLayers.esri : baseLayers.bing;
    $("view3d").hidden = false;
    document.body.classList.add("preview3d");
    preview.view3d = createView3d($("view3d"), {
      mode: preview.view,
      imagery: (z, x, y) => (layer === baseLayers.bing ? bingUrl(z, x, y) : L.Util.template(layer._url, { z, x, y })),
      maxImageryZoom: layer === baseLayers.bing ? 20 : 19,
      elevation: (z, x, y) => `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`,
      credit: layer.getAttribution(),
      around: (preview.around ??= nearby()),
      buildings: preview.buildings,
    });
    place3d();
    preview.view3d.setScene(preview.scene);
    showPreviewFrame();
  } catch (error) {
    console.warn("Vista 3D:", error);
    close3d();
    if (!preview.timeline) return;
    toast("Este navegador no puede mostrar la vista 3D", true);
    setPreviewView("map");
  }
}

function close3d() {
  preview.view3d?.dispose();
  preview.view3d = null;
  $("view3d").hidden = true;
  $("view3d").replaceChildren();
  document.body.classList.remove("preview3d");
}

/** El botón de los edificios, que solo hace falta en 3D. */
function showBuildingsButton() {
  const button = $("preview-buildings");
  button.hidden = preview.view === "map";
  button.setAttribute("aria-pressed", String(preview.buildings));
  button.title = preview.buildings ? "Ocultar los edificios y los árboles" : "Mostrar los edificios y los árboles";
}

function toggleBuildings() {
  preview.buildings = !preview.buildings;
  storage.set(PREVIEW_BUILDINGS_KEY, preview.buildings ? "yes" : "no");
  showBuildingsButton();
  preview.view3d?.setBuildings(preview.buildings);
}

/** Lo que tapan los paneles y las barras sobre la vista 3D. */
function place3d() {
  if (!preview.view3d) return;
  preview.view3d.setInsets({
    left: panelsRight(),
    top: $("preview-views").getBoundingClientRect().bottom,
    bottom: window.innerHeight - $("preview-bar").getBoundingClientRect().top,
  });
}
window.addEventListener("resize", place3d);

const previewTimeline = createTimeline($("preview-timeline"), { describe: componentSummary, clock, seek: seekPreview });

/** Abre o cierra la línea de tiempo según lo elegido y lo que cabe. */
function placeTimeline() {
  const open = preview.actions && !smallWindow.matches;
  $("preview-timeline").hidden = !open;
  $("preview-bar").classList.toggle("actions", open);
  $("preview-actions").setAttribute("aria-pressed", String(open));
  document.body.style.setProperty("--bar-height", `${open ? $("preview-bar").offsetHeight : 0}px`);
}

/** Después de abrirla o cerrarla cambia lo que queda libre para ver el vuelo. */
function toggleTimeline() {
  preview.actions = !preview.actions;
  storage.set(PREVIEW_ACTIONS_KEY, preview.actions ? "yes" : "no");
  placeTimeline();
  showPreviewFrame(true);
  if (preview.view3d) place3d();
  else fitTo(planPoints(current));
}
smallWindow.addEventListener("change", () => {
  if (!preview.timeline) return;
  placeTimeline();
  showPreviewFrame();
});
// Al abrir o cerrar un panel cambia la parte libre.
const panelObserver = new ResizeObserver(place3d);
document.querySelectorAll(".panel").forEach((panel) => panelObserver.observe(panel));
document.querySelectorAll("#preview-views [data-view]").forEach((button) =>
  button.addEventListener("click", () => {
    storage.set(PREVIEW_VIEW_KEY, button.dataset.view);
    setPreviewView(button.dataset.view);
  }),
);

function closePreview() {
  if (!preview.timeline) return;
  playPreview(false);
  close3d();
  preview.timeline = null;
  preview.scene = null;
  preview.layer.clearLayers();
  map.removeLayer(preview.layer);
  $("preview-bar").hidden = true;
  $("preview-views").hidden = true;
  document.body.classList.remove("previewing");
  document.body.style.removeProperty("--bar-height");
  if (current) updateHint();
}

function playPreview(on) {
  preview.playing = on;
  cancelAnimationFrame(preview.frame);
  const button = $("preview-play");
  button.querySelector("use").setAttribute("href", on ? "#i-pause" : "#i-play");
  button.title = on ? "Pausar (espacio)" : "Reproducir (espacio)";
  button.setAttribute("aria-label", on ? "Pausar" : "Reproducir");
  if (!on) return;
  // Al final, vuelve a empezar.
  if (preview.time >= preview.timeline.duration) preview.time = 0;
  preview.last = performance.now();
  const step = (now) => {
    if (!preview.playing || !preview.timeline) return;
    preview.time = Math.min(preview.timeline.duration, preview.time + ((now - preview.last) / 1000) * preview.speed);
    preview.last = now;
    showPreviewFrame(true);
    if (preview.time >= preview.timeline.duration) playPreview(false);
    else preview.frame = requestAnimationFrame(step);
  };
  preview.frame = requestAnimationFrame(step);
}

const togglePreview = () => playPreview(!preview.playing);

/** Se para en el momento `time`. */
function seekPreview(time) {
  playPreview(false);
  preview.time = time;
  showPreviewFrame(true);
}

/** La altura a lo largo del vuelo, como PreviewProfileView de la app: tenue lo que falta, en azul lo ya volado. */
function drawPreviewProfile(timeline) {
  const { segments, duration } = timeline;
  const highest = Math.max(1, ...segments.map((s) => Math.max(s.from.altitude, s.to.altitude)));
  // Dentro de cada tramo la altura cambia a ritmo parejo.
  const point = (t, altitude) => `${((1000 * t) / duration).toFixed(2)},${(100 - (100 * Math.max(0, altitude)) / highest).toFixed(1)}`;
  const line = `M${segments.map((s) => `${point(s.t0, s.from.altitude)}L${point(s.t1, s.to.altitude)}`).join("L")}`;
  document.querySelectorAll("#preview-graph .line").forEach((path) => path.setAttribute("d", line));
  document.querySelectorAll("#preview-graph .area").forEach((path) => path.setAttribute("d", `${line}L1000,100L0,100Z`));
  $("preview-highest").textContent = `${Math.round(highest)} m`;
}

/** Pone el dron, su rastro y lo que ve en el momento `preview.time`. Con `follow`, mueve el mapa si se sale. */
function showPreviewFrame(follow = false) {
  const { timeline } = preview;
  const state = FlightPreview.at(timeline, preview.time);
  if (!state) return;
  preview.drone.setLatLng(state.position);
  const el = preview.drone.getElement()?.querySelector(".preview-drone");
  if (el) {
    el.style.setProperty("--heading", `${state.heading}deg`);
    // En un mapa o un corredor la cámara mira hacia abajo: se ve lo que cubre la foto, no un abanico.
    const c = state.component;
    const down = state.kind === "route" && (c?.type === "map" || c?.type === "corridor") && c.gimbalPitch <= -60;
    el.classList.toggle("down", down || state.kind === "transit");
  }
  const done = timeline.segments.slice(0, state.index).map((s) => s.from.position);
  const flown = [...done, timeline.segments[state.index].from.position, state.position];
  preview.trail.forEach((line) => line.setLatLngs(flown));

  const c = state.component;
  if (state.kind === "route" && (c?.type === "map" || c?.type === "corridor") && c.gimbalPitch <= -60) {
    const [w, h] = MapPlanner.footprint(cameraFor(c), Math.max(1, state.altitude - (RoofAltitude.of(c) ?? 0)));
    const local = projection(state.position);
    const a = rad(state.heading);
    const corner = (x, y) => local.toGeo({ x: x * Math.cos(a) + y * Math.sin(a), y: -x * Math.sin(a) + y * Math.cos(a) });
    preview.footprint.setLatLngs([corner(-w / 2, -h / 2), corner(w / 2, -h / 2), corner(w / 2, h / 2), corner(-w / 2, h / 2)]);
  } else {
    preview.footprint.setLatLngs([]);
  }

  showPreviewShots(state.photos, el);

  $("preview-label").textContent = state.label;
  $("preview-stats").textContent = FlightPreview.stats(timeline, state);
  $("preview-time").textContent = clock(preview.time);
  const share = preview.time / timeline.duration;
  $("preview-scrub").value = String(Math.round(share * 1000));
  $("preview-scrub").setAttribute("aria-valuetext", `${clock(preview.time)}, a ${Math.round(state.altitude)} m`);
  // Solo la que se ve: cambiarlo recalcula los estilos de lo que tiene adentro.
  if ($("preview-timeline").hidden) $("preview-profile").style.setProperty("--done", `${(share * 100).toFixed(2)}%`);
  else previewTimeline.at(preview.time, preview.playing);
  if (preview.view3d) preview.view3d.setState({ ...state, time: preview.time, playing: preview.playing });
  else if (follow) keepInView(state.position);
}

/**
 * Marca las fotos tomadas hasta ahora (`count`) donde se tomaron y, si se acaba de tomar una
 * avanzando, hace destellar al dron (`el`).
 */
function showPreviewShots(count, el) {
  const { shots } = preview.timeline;
  if (count < preview.shown) {
    preview.shots.clearLayers();
    preview.shown = 0;
  }
  const fresh = count > preview.shown;
  for (let i = preview.shown; i < count; i++) {
    // Varias en el mismo punto (AEB, panorámica) son una sola marca.
    if (i > 0 && Geo.distance(shots[i].position, shots[i - 1].position) < 0.05) continue;
    preview.shots.addLayer(
      // Blancas con borde amarillo: se distinguen de los puntos de las fotos que faltan.
      L.circleMarker(shots[i].position, { renderer: photoRenderer, radius: 4.5, color: PHOTO_COLOR, weight: 2, opacity: 1, fillColor: "#fff", fillOpacity: 1, interactive: false }),
    );
  }
  preview.shown = count;
  if (fresh && preview.playing && el) {
    // Vuelve a empezar la animación aunque ya estuviera destellando.
    el.classList.remove("shot");
    void el.offsetWidth;
    el.classList.add("shot");
  }
}

/** Mientras el mapa se mueve (al encuadrar la misión o al arrastrarlo) no se sabe bien qué se ve. */
let mapMoving = false;
map.on("movestart", () => (mapMoving = true));
map.on("moveend", () => (mapMoving = false));

/** Si el dron se sale de lo que se ve (fuera del panel y de la barra), centra el mapa en él. */
function keepInView(position) {
  if (mapMoving) return;
  const {
    paddingTopLeft: [left, top],
    paddingBottomRight: [right, bottom],
  } = fitPadding();
  const size = map.getSize();
  const box = { left: left - 40, top: top - 40, right: size.x - right + 40, bottom: size.y - bottom + 20 };
  const p = map.latLngToContainerPoint(position);
  if (p.x > box.left && p.x < box.right && p.y > box.top && p.y < box.bottom) return;
  map.panBy([p.x - (box.left + box.right) / 2, p.y - (box.top + box.bottom) / 2], { animate: true, duration: 0.4 });
}

$("preview-play").addEventListener("click", togglePreview);
$("preview-close").addEventListener("click", closePreview);
$("preview-actions").addEventListener("click", toggleTimeline);
$("preview-buildings").addEventListener("click", toggleBuildings);
$("preview-scrub").addEventListener("input", (event) => {
  if (preview.timeline) seekPreview((Number(event.target.value) / 1000) * preview.timeline.duration);
});
document.querySelectorAll("#preview-bar [data-speed]").forEach((button) =>
  button.addEventListener("click", () => {
    preview.speed = Number(button.dataset.speed);
    storage.set(PREVIEW_SPEED_KEY, String(preview.speed));
    document.querySelectorAll("#preview-bar [data-speed]").forEach((b) => b.classList.toggle("selected", b === button));
  }),
);

// ---------- Buscador (Ctrl+K): misiones, componentes, acciones y lugares ----------

/**
 * Como el Ctrl+K de la web nueva de Dronelink: un solo cuadro para abrir una misión o un componente,
 * hacer algo (nueva misión, ver el vuelo, exportar, tema, capas…) o ir a un lugar o a unas coordenadas.
 */
let searchTimer = null;
let searchResults = [];
let searchActive = 0;
let placeResults = [];
const searchInput = $("search-input");
const resultsBox = $("search-results");
const plain = (text) =>
  String(text ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform);
$("search-kbd").textContent = IS_MAC ? "⌘K" : "Ctrl K";

/** Las acciones que tienen sentido ahora: [ícono, nombre, palabras extra, acción]. */
function searchActions() {
  const actions = [];
  const add = (icon, label, words, run) => actions.push({ group: "Acciones", icon, label, words, run });
  const fresh = (component) => () => {
    if (current) closeEditor();
    newMission(component());
  };
  add("roof", "Levantar un techo", "casa edificio mision paneles modelo 3d mapa orbita crear nuevo", () => {
    if (current) closeEditor();
    roofJob.start();
  });
  if (current) {
    if (planResult?.flown) add("play", "Ver el vuelo", "vista previa animacion reproducir simular", () => openPreview());
    for (const [icon, title, detail, action] of planMenuItems()) add(icon, title, detail, action);
    add("undo", "Deshacer", "atras ctrl z", () => undo());
    add("redo", "Rehacer", "ctrl y", () => redo());
    const component = selected();
    if (component?.type === "map") add("split", "Dividir el mapa en partes", "partes baterias cortar", () => splitMapDialog(component));
    if (current && hasGeometry(current)) add("fit", "Mover, girar o escalar la misión", "trasladar rotar escalar mover todo otro lugar", () => transformDialog());
    const area = component?.type === "map" ? component : current.components.find((c) => c.type === "map" && c.boundary.length >= 3);
    if (area) {
      add("zone", `Añadir zona excluida en «${componentName(area)}»`, "laguna casa antena rodear hueco sin fotos dibujar", () => {
        showView(area.id);
        exclusionEditor.start();
      });
    }
    if (component?.type === "orbit" && component.center) add("orbit", "Escaneo 3D de la órbita", "hemisferio anillos modelo 3d gaussian splatting fotogrametria", () => scanDialog(component));
    add("back", "Volver a la lista de misiones", "cerrar salir listo", () => closeEditor());
    const kinds = [
      ["grid", "Mapa", newMapComponent],
      ["corridor", "Corredor", newCorridorComponent],
      ["orbit", "Órbita", newOrbitComponent],
      ["waypoints", "Waypoints", newWaypointsComponent],
      ["camera", "Foto", newPhotoComponent],
      ["pano", "Panorámica", newPanoComponent],
      ["facade", "Fachada", newFacadeComponent],
      ["inspection", "Inspección", () => newFacadeComponent("polygon")],
      ["commands", "Comandos", newCommandsComponent],
      ["zone", "Zona restringida", newZoneComponent],
    ];
    for (const [icon, name, make] of kinds) add(icon, `Añadir ${name.toLowerCase()} a esta misión`, "componente nuevo agregar", () => addComponent(make()));
    add("gcp", "Puntos de control de esta misión", "gcp blancos topografia fotogrametria metashape ppk coordenadas anadir componente nuevo", () => openControlPoints());
  }
  add("grid", "Nuevo mapa", "mision area fotos crear", fresh(newMapComponent));
  add("orbit", "Nueva órbita", "mision circulo crear", fresh(newOrbitComponent));
  add("corridor", "Nuevo corredor", "mision rio camino crear", fresh(newCorridorComponent));
  add("waypoints", "Nuevos waypoints", "mision puntos recorrido crear", fresh(newWaypointsComponent));
  add("camera", "Nueva foto", "mision crear", fresh(newPhotoComponent));
  add("pano", "Nueva panorámica", "mision crear", fresh(newPanoComponent));
  add("facade", "Nueva fachada", "mision edificio crear", fresh(newFacadeComponent));
  add("inspection", "Nueva inspección", "mision torre tanque crear", fresh(() => newFacadeComponent("polygon")));
  add("upload", "Importar KML, KMZ, Dronelink, GPX o Litchi", "archivo abrir google earth csv ymapper", () => {
    if (current) closeEditor();
    importKml("plan");
  });
  add("cloud", "Sincronización con el teléfono", "github token qr conectar", () => $("sync-chip").click());
  add("ai", "Asistentes de IA (Claude)", "mcp claude chatgpt inteligencia artificial conector extension", () => openAiDialog());
  add("fit", current ? "Ver toda la misión" : "Ver todas las misiones", "encuadrar zoom", () => $("tool-fit").click());
  add("gps", "Ir a mi ubicación", "gps donde estoy", () => $("tool-locate").click());
  add("camera", photoMarkers ? "Esconder los puntos de las fotos" : "Ver los puntos de las fotos", "fotos marcas", () => setPhotoMarkers(!photoMarkers));
  for (const [key, name] of Object.entries(THEMES)) {
    if (key !== themeChoice()) add(key === "light" ? "sun" : key === "dark" ? "moon" : "theme", `Tema: ${name.toLowerCase()}`, "apariencia modo color claro oscuro sistema", () => setTheme(key));
  }
  add("labels", "Imágenes de Bing", "capa mapa satelite", () => setBase("bing"));
  add("labels", "Imágenes de Esri", "capa mapa satelite world imagery", () => setBase("esri"));
  add("labels", map.hasLayer(labels) ? "Esconder los nombres de lugares" : "Ver los nombres de lugares", "capa etiquetas", () => setLabels(!map.hasLayer(labels)));
  add("labels", faaLayer.enabled ? "Esconder los límites de la FAA" : "Ver los límites de la FAA", "capa laanc aeropuerto altura maxima techo espacio aereo controlado", () => setFaaLayer(!faaLayer.enabled));
  add("gps", "PPK: posición corregida de las fotos", "ppk rinex emlid", () => (location.href = "ppk.html"));
  add("video", "Armar hyperlapse con las fotos", "timelapse video acelerado mp4", () => (location.href = "hyperlapse.html"));
  add("cct", "Blancos: leerlos o imprimirlos", "gcp puntos de control marcadores metashape webodm 12 bits", () => (location.href = "gcp.html"));
  add("folder", "Ordenar las fotos de la tarjeta por trabajo", "copiar carpetas sd descargar dcim computadora", () => (location.href = "ordenar.html"));
  add("cube", "Sombra del techo con el modelo 3D", "glb metashape solar designer paneles arbol perimetro sol año", () => (location.href = "modelo.html"));
  return actions;
}

function searchItems(query) {
  const words = plain(query).split(/\s+/).filter(Boolean);
  const matches = (...texts) => {
    const haystack = plain(texts.join(" "));
    return words.every((word) => haystack.includes(word));
  };
  const items = [];
  if (current) {
    current.components.forEach((component, index) => {
      if (!matches(componentName(component), typeName(component), componentSummary(component))) return;
      items.push({
        group: "En esta misión",
        icon: typeIcon(component),
        label: `${index + 1}. ${componentName(component)}`,
        detail: componentSummary(component),
        run: () => {
          showView(component.id);
          const points = componentPoints(component);
          if (points.length) fitTo(points);
        },
      });
    });
  }
  // Al empezar a escribir, las carpetas antes que sus misiones.
  for (const folder of words.length ? foldersOf(Object.values(state.missions)).filter((name) => matches(name, "carpeta")).slice(0, 5) : []) {
    const inside = Object.values(state.missions).filter((plan) => plan.folder === folder).length;
    items.push({
      group: "Carpetas",
      icon: "folder",
      label: folder,
      detail: `${inside} ${inside === 1 ? "misión" : "misiones"}`,
      run: () => {
        if (current) closeEditor();
        folderList.reveal(folder);
      },
    });
  }
  const plans = sortedPlans().filter((plan) => plan.id !== current?.id && matches(plan.name, plan.folder ?? "", summary(plan)));
  for (const plan of plans.slice(0, words.length ? 8 : 5)) {
    items.push({
      group: "Misiones",
      icon: planIcon(plan),
      label: plan.name,
      detail: plan.folder ? `${plan.folder} · ${summary(plan)}` : summary(plan),
      run: () => {
        if (current) closeEditor();
        openPlan(plan.id);
      },
    });
  }
  const actions = searchActions().filter((action) => matches(action.label, action.words));
  items.push(...actions.slice(0, words.length ? 10 : 6));
  return items;
}

function renderSearch() {
  const query = searchInput.value.trim();
  searchResults = [...searchItems(query), ...placeResults];
  searchActive = Math.min(searchActive, Math.max(0, searchResults.length - 1));
  const nodes = [];
  let group = null;
  searchResults.forEach((item, index) => {
    if (item.group !== group) {
      group = item.group;
      const title = document.createElement("div");
      title.className = "search-group";
      title.textContent = group;
      nodes.push(title);
    }
    const button = document.createElement("button");
    button.type = "button";
    button.className = `search-item${index === searchActive ? " active" : ""}${item.place ? " place" : ""}`;
    button.innerHTML = `<svg><use href="#i-${item.icon ?? "search"}" /></svg><span><b></b><small></small></span>`;
    button.querySelector("b").textContent = item.label;
    button.querySelector("small").textContent = item.detail ?? "";
    button.addEventListener("mousedown", (event) => event.preventDefault());
    button.addEventListener("click", () => runSearch(item));
    button.addEventListener("mousemove", () => {
      if (searchActive === index) return;
      searchActive = index;
      resultsBox.querySelectorAll(".search-item").forEach((b, i) => b.classList.toggle("active", i === index));
    });
    nodes.push(button);
  });
  if (!nodes.length && query) {
    const empty = document.createElement("div");
    empty.className = "search-empty";
    empty.textContent = query.length < 3 ? "Escribe un poco más para buscar lugares" : "Buscando lugares…";
    nodes.push(empty);
  }
  resultsBox.replaceChildren(...nodes);
  resultsBox.hidden = nodes.length === 0;
}

function closeSearch() {
  clearTimeout(searchTimer);
  searchInput.value = "";
  placeResults = [];
  searchActive = 0;
  resultsBox.hidden = true;
  searchInput.blur();
}

function runSearch(item) {
  closeSearch();
  if (item.run) item.run();
  else goToResult(item);
}

function goToResult(result) {
  if (result.bounds) map.fitBounds(result.bounds, { ...fitPadding(), maxZoom: 18 });
  else map.setView(result.center, 18);
}

function searchPlaces(query) {
  clearTimeout(searchTimer);
  placeResults = [];
  if (query.length < 3) return;
  const coords = query.match(/^(-?\d+(?:[.,]\d+)?)\s*[,;\s]\s*(-?\d+(?:[.,]\d+)?)$/);
  if (coords) {
    const lat = Number(coords[1].replace(",", "."));
    const lon = Number(coords[2].replace(",", "."));
    if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180) placeResults = [{ group: "Lugares", icon: "gps", place: true, label: `Ir a ${lat}, ${lon}`, center: [lat, lon] }];
    return;
  }
  searchTimer = setTimeout(async () => {
    try {
      const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&accept-language=es&q=${encodeURIComponent(query)}`;
      const results = await (await fetch(url)).json();
      if (searchInput.value.trim() !== query) return;
      placeResults = results.map((r) => ({
        group: "Lugares",
        icon: "search",
        place: true,
        label: r.display_name,
        center: [Number(r.lat), Number(r.lon)],
        bounds: r.boundingbox && [
          [Number(r.boundingbox[0]), Number(r.boundingbox[2])],
          [Number(r.boundingbox[1]), Number(r.boundingbox[3])],
        ],
      }));
    } catch {
      placeResults = [];
    }
    if (document.activeElement === searchInput) renderSearch();
  }, 450);
}

searchInput.addEventListener("input", () => {
  searchActive = 0;
  searchPlaces(searchInput.value.trim());
  renderSearch();
});
searchInput.addEventListener("focus", () => renderSearch());
searchInput.addEventListener("keydown", (event) => {
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    if (!searchResults.length) return;
    searchActive = (searchActive + (event.key === "ArrowDown" ? 1 : -1) + searchResults.length) % searchResults.length;
    renderSearch();
    resultsBox.querySelector(".search-item.active")?.scrollIntoView({ block: "nearest" });
  } else if (event.key === "Enter") {
    event.preventDefault();
    if (searchResults[searchActive]) runSearch(searchResults[searchActive]);
  } else if (event.key === "Escape") {
    event.stopPropagation();
    closeSearch();
  }
});
searchInput.addEventListener("blur", () => setTimeout(() => {
  if (document.activeElement !== searchInput) resultsBox.hidden = true;
}, 150));
document.addEventListener("click", (event) => {
  if (!$("map-search").contains(event.target)) resultsBox.hidden = true;
});
document.addEventListener("keydown", (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
    event.preventDefault();
    searchInput.focus();
    searchInput.select();
    renderSearch();
  }
});

// ---------- Avisos ----------

let toastTimer = null;
/** Lo que hace «Deshacer» en el aviso que se ve; null si no lo tiene. */
let toastUndo = null;
function toast(message, error = false, duration = error ? 5000 : 2500, undo = null) {
  const el = $("toast");
  el.textContent = message;
  toastUndo = undo;
  if (undo) {
    const button = document.createElement("button");
    button.className = "toast-undo";
    button.type = "button";
    button.textContent = "Deshacer";
    button.addEventListener("click", undo);
    el.append(button);
  }
  el.classList.toggle("error", error);
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.hidden = true;
    toastUndo = null;
  }, duration);
}

// ---------- Sincronización ----------

let syncTimer = null;
let syncing = false;
let syncAgain = false;
let lastSync = 0;
let lastError = "";
/** { id, componentId } de un enlace #m/… a una misión que llega con la próxima sincronización. */
let pendingLink = null;

function setChip(kind, label) {
  const chip = $("sync-chip");
  chip.dataset.state = kind;
  chip.querySelector(".label").textContent = label;
  chip.title = kind === "error" ? lastError : "Sincronización con el teléfono";
}

function scheduleSync(delay = 1500) {
  if (!token) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(runSync, delay);
}

/** Pinta lo que llegó de GitHub o de otra pestaña: la lista, o la misión abierta si es la que cambió. */
function showLatest(message) {
  if (!current) return renderList();
  const latest = state.missions[current.id];
  // Con otra hora vino de afuera: lo de aquí se guarda con cada cambio.
  if (!latest || latest.updatedAt === current.updatedAt) return;
  current = clone(latest);
  undoStack = [];
  redoStack = [];
  showView(selectedId);
  toast(message);
}

window.addEventListener("storage", (event) => {
  if (event.key !== STATE_KEY || !event.newValue) return;
  adoptState(state, readState(event.newValue).state);
  showLatest("La misión se actualizó con cambios de otra pestaña");
});

let blockedWarning = "";

/** Las que cambiaron aquí y no se pudieron subir porque su archivo en GitHub no se entiende. */
function warnBlocked(names) {
  const message = names.length ? `No se subió ${names.map((name) => `«${name}»`).join(", ")}: su archivo en GitHub está dañado o es de una versión más nueva. Aquí sigue guardada.` : "";
  if (message) $("sync-chip").title = message;
  // Se avisa una vez, no cada minuto.
  if (message && message !== blockedWarning) toast(message, true);
  blockedWarning = message;
}

async function runSync() {
  if (!token) return setChip("off", "Conectar teléfono");
  if (syncing) {
    syncAgain = true;
    return;
  }
  syncing = true;
  setChip("busy", "Sincronizando…");
  try {
    const { blocked } = await syncAll(new GitHubSync(token), state);
    persist();
    lastSync = Date.now();
    lastError = "";
    setChip("ok", "Sincronizado");
    if (pendingLink) {
      // La misión de un enlace (del asistente de IA o del teléfono) que todavía no estaba aquí.
      const { id, componentId } = pendingLink;
      pendingLink = null;
      if (state.missions[id]) {
        if (current) closeEditor();
        openPlan(id, null, componentId);
      } else {
        toast("No se encontró la misión del enlace", true);
      }
    }
    showLatest("La misión se actualizó con cambios del teléfono");
    warnBlocked(blocked);
    await syncTemplatesToo();
  } catch (error) {
    lastError = error.message;
    setChip("error", error.offline ? "Sin conexión" : "Error al sincronizar");
    // El botón de arriba ya lo dice: el aviso no tapa un «Deshacer» que todavía se puede usar.
    if (!toastUndo && (error.status === 401 || error.status === 403 || error.status === 404)) toast(error.message, true);
  } finally {
    syncing = false;
    if (syncAgain) {
      syncAgain = false;
      scheduleSync(300);
    }
  }
}

let templatesError = "";

/** Las plantillas van después de las misiones: si fallan, las misiones ya quedaron sincronizadas. */
async function syncTemplatesToo() {
  try {
    await syncTemplates(new GitHubSync(token), templates.store);
    templatesError = "";
  } catch (error) {
    const message = `Las misiones se sincronizaron, pero las plantillas no. ${error.message}`;
    $("sync-chip").title = message;
    // Se avisa una vez, no cada minuto; sin conexión se intenta otra vez solo.
    if (!error.offline && message !== templatesError) toast(message, true);
    templatesError = message;
  }
}

const dialog = $("sync-dialog");
$("token-link").href = TOKEN_HELP_URL;
$("sync-chip").addEventListener("click", () => {
  $("token-input").value = token;
  $("token-remove").hidden = !token;
  $("sync-error").hidden = !lastError;
  $("sync-error").textContent = lastError;
  updateQrButton();
  dialog.showModal();
});

// ---------- QR del token, para pasarlo al teléfono sin escribirlo ----------

let qrLibrary = null;

/** Carga el generador de QR solo cuando hace falta. */
function loadQrLibrary() {
  qrLibrary ??= new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "vendor/qrcode.js?v=1.4.4";
    script.onload = () => resolve(window.qrcode);
    script.onerror = () => {
      qrLibrary = null;
      script.remove();
      reject(new Error("No se pudo cargar el generador de QR. Revisa la conexión."));
    };
    document.head.append(script);
  });
  return qrLibrary;
}

/** El texto como QR en SVG, con fondo blanco y margen para que la cámara lo lea bien. */
function qrSvg(qrcode, text) {
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();
  const count = qr.getModuleCount();
  const margin = 4;
  const size = count + margin * 2;
  let path = "";
  for (let row = 0; row < count; row++) {
    for (let col = 0; col < count; col++) {
      if (qr.isDark(row, col)) path += `M${col + margin} ${row + margin}h1v1h-1z`;
    }
  }
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges" role="img" aria-label="QR del token">` +
    `<rect width="${size}" height="${size}" fill="#fff"/><path d="${path}" fill="#000"/></svg>`
  );
}

function hideQr() {
  $("token-qr").hidden = true;
  $("token-qr-code").innerHTML = "";
  $("token-qr-button").querySelector("span").textContent = "Mostrar QR para el teléfono";
}

function updateQrButton() {
  $("token-qr-button").hidden = !$("token-input").value.trim();
  hideQr();
}

$("token-input").addEventListener("input", updateQrButton);
dialog.addEventListener("close", hideQr);
$("token-qr-button").addEventListener("click", async () => {
  if (!$("token-qr").hidden) return hideQr();
  const text = $("token-input").value.trim();
  if (!text) return;
  try {
    $("token-qr-code").innerHTML = qrSvg(await loadQrLibrary(), text);
    $("token-qr").hidden = false;
    $("token-qr").scrollIntoView({ block: "nearest" });
    $("token-qr-button").querySelector("span").textContent = "Ocultar QR";
    $("sync-error").hidden = true;
  } catch (error) {
    $("sync-error").textContent = error.message;
    $("sync-error").hidden = false;
  }
});
$("token-save").addEventListener("click", async () => {
  const candidate = $("token-input").value.trim();
  if (!candidate) return;
  const button = $("token-save");
  button.disabled = true;
  button.textContent = "Probando…";
  try {
    await new GitHubSync(candidate).check();
    token = candidate;
    storage.set(TOKEN_KEY, token);
    dialog.close();
    toast("Conectado. Las misiones se sincronizan con el teléfono.");
    runSync();
  } catch (error) {
    $("sync-error").textContent = error.message;
    $("sync-error").hidden = false;
  } finally {
    button.disabled = false;
    button.textContent = "Conectar";
  }
});
$("token-remove").addEventListener("click", () => {
  token = "";
  storage.set(TOKEN_KEY, null);
  lastError = "";
  dialog.close();
  setChip("off", "Conectar teléfono");
});

// Trae los cambios del teléfono al volver a esta pestaña y cada minuto.
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && Date.now() - lastSync > 15000) scheduleSync(0);
});
setInterval(() => {
  if (document.visibilityState === "visible") scheduleSync(0);
}, 60000);

// ---------- Asistentes de IA (el conector MCP de mcp/) ----------

const aiDialog = $("ai-dialog");
/** El conector por internet (mcp/remote.mjs en Cloudflare), para el teléfono y claude.ai. Vacío mientras no esté publicado. */
const AI_ADDRESS = "";

function openAiDialog() {
  for (const open of document.querySelectorAll("dialog[open]")) open.close();
  $("layer-menu").hidden = true;
  $("ai-remote").hidden = !AI_ADDRESS;
  $("ai-no-remote").hidden = Boolean(AI_ADDRESS);
  for (const button of aiDialog.querySelectorAll(".ai-copy-token")) button.hidden = !token;
  for (const hint of aiDialog.querySelectorAll(".ai-no-token")) hint.hidden = Boolean(token);
  aiDialog.showModal();
  // El botón con el foco está al final: en el teléfono abriría ya bajado.
  aiDialog.scrollTo(0, 0);
  fetch("mcp/version.json", { cache: "no-store" })
    .then((response) => (response.ok ? response.json() : null))
    .then((info) => ($("ai-version").textContent = info?.version ? `versión ${info.version}` : ""))
    .catch(() => {});
}

$("layer-ai").addEventListener("click", () => openAiDialog());
const copyForAi = (text, done) =>
  navigator.clipboard.writeText(text).then(
    () => toast(done),
    () => toast("No se pudo copiar", true),
  );
$("ai-copy-address").addEventListener("click", () => copyForAi(AI_ADDRESS, "Dirección copiada: pégala en Claude"));
for (const button of aiDialog.querySelectorAll(".ai-copy-token")) button.addEventListener("click", () => copyForAi(token, "Token copiado: pégalo cuando lo pida"));
for (const link of aiDialog.querySelectorAll(".ai-connect")) {
  link.addEventListener("click", (event) => {
    event.preventDefault();
    aiDialog.close();
    $("sync-chip").click();
  });
}

/**
 * Lo que pide la dirección: #m/<misión>[/<componente>] (los enlaces que da el asistente de IA) o
 * #asistentes. Una misión que todavía no está aquí se abre al terminar de sincronizar.
 */
function openFromHash() {
  if (location.hash === "#asistentes") {
    history.replaceState(null, "", current ? `#m/${current.id}` : location.pathname);
    openAiDialog();
    return true;
  }
  const [, id, componentId] = location.hash.match(/^#m\/([^/]+)(?:\/(.+))?$/) ?? [];
  if (!id) return false;
  if (state.missions[id]) {
    if (current?.id === id) showView(componentId ?? null);
    else {
      if (current) closeEditor();
      openPlan(id, null, componentId);
    }
    return true;
  }
  if (!token) {
    toast("Esa misión no está en este navegador: conecta el teléfono para traerla de GitHub", true);
    return false;
  }
  pendingLink = { id, componentId };
  return false;
}

window.addEventListener("hashchange", () => {
  if (!openFromHash() && pendingLink) scheduleSync(0);
});

// ---------- Inicio ----------

renderList();
map.setView(DEFAULT_VIEW.center, DEFAULT_VIEW.zoom);
if (!openFromHash() && Object.keys(state.missions).length) fitAll();
if (token) runSync();
else setChip("off", "Conectar teléfono");
keepOffline();
