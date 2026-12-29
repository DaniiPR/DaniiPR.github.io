// La vista previa del vuelo en 3D: el relieve con la imagen de satélite, la ruta a su altura, el dron
// y lo que ve su cámara. La usan la web (app.js) y la app (en un WebView, assets/view3d/): este
// archivo es el mismo en los dos repositorios y no depende de ninguno.
//
// La escena llega armada por Scene3d (planner.js y Scene3d.kt) y cada cuadro por FlightPreview.at.
import {
  WebGLRenderer, Scene, PerspectiveCamera, Group, Mesh, Points, Sprite, LineSegments, BufferGeometry, Float32BufferAttribute,
  MeshBasicMaterial, ShaderMaterial, PointsMaterial, SpriteMaterial, LineBasicMaterial, CanvasTexture, SphereGeometry,
  BoxGeometry, CylinderGeometry, CircleGeometry, RingGeometry, Vector2, Vector3, ShapeUtils, SRGBColorSpace,
  LinearMipmapLinearFilter, BackSide, DoubleSide, OrbitControls, LineSegments2, LineSegmentsGeometry, LineMaterial,
} from "./vendor/three-lite.js?v=20261229d";

const rad = (d) => (d * Math.PI) / 180;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const lerp = (a, b, k) => a + (b - a) * k;

const METERS_PER_DEGREE = 6371000 * rad(1);
const TILE = 256;
/** Zoom de los mosaicos de altura (unos 9 m por píxel), como TerrariumTiles. */
const ELEVATION_ZOOM = 14;
/** Si el relieve no llega en este tiempo, se dibuja plano (ms). */
const ELEVATION_WAIT = 8000;
/** Celdas del suelo de lejos y, como mucho, del de cerca. */
const FAR_CELLS = 96;
const NEAR_CELLS = 192;
/** Ángulo de la cámara en las vistas libres, en grados. */
const VIEW_FOV = 50;
/** Siguiendo el terreno, los tránsitos pasan a esto del suelo más alto, como TerrainFollow. */
const TRANSIT_CLEARANCE = 30;
const COMPASS = ["N", "NE", "E", "SE", "S", "SO", "O", "NO"];
/** Las cámaras: «free» se mueve a mano, «follow» va con el dron y «camera» es lo que ve el dron. */
const MODES = ["free", "follow", "camera"];
/** Cuántos puntos de control se dibujan como mucho: cada uno lleva su propia imagen con el nombre. */
const MAX_TARGETS = 100;
/** Lugar para la línea de datos de arriba, en píxeles. */
const INFO_SPACE = 44;
/** Lo que tarda en traer al dron de vuelta a la vista (ms). */
const PAN_TIME = 450;

/** Hasta dónde se dibujan los edificios y los árboles, en metros a cada lado; en un teléfono, menos. */
const AROUND = 400;
const AROUND_SMALL = 250;
/** Hacia el borde de esa parte, su suelo se funde en estos metros con el de siempre. */
const AROUND_EDGE = 25;

const COLORS = { route: 0x2f9bff, transit: 0xe8eef4, flown: 0xffffff, danger: 0xff453a };

const STYLE = `
.v3 { position: absolute; inset: 0; overflow: hidden; background: #c9d6df; touch-action: none; user-select: none; -webkit-user-select: none; font-family: Inter, system-ui, sans-serif; }
.v3 canvas { position: absolute; inset: 0; display: block; outline: none; }
.v3-top { position: absolute; display: flex; justify-content: center; pointer-events: none; }
.v3-info { box-sizing: border-box; padding: 6px 12px; border-radius: 10px; background: rgba(18, 22, 28, 0.7); color: #fff; font-size: 12px; line-height: 1.35; text-align: center; font-variant-numeric: tabular-nums; }
.v3-info:empty { display: none; }
.v3-foot { position: absolute; display: flex; flex-direction: column; align-items: flex-end; gap: 4px; pointer-events: none; }
.v3-note { padding: 4px 9px; border-radius: 8px; background: rgba(18, 22, 28, 0.7); color: #fff; font-size: 11px; line-height: 1.35; text-align: right; white-space: pre-line; }
.v3-note:empty { display: none; }
.v3-credit { padding: 1px 6px; border-radius: 4px; background: rgba(18, 22, 28, 0.5); color: rgba(255, 255, 255, 0.85); font-size: 10px; }
.v3-frame { position: absolute; border: 2px solid rgba(255, 255, 255, 0.9); border-radius: 4px; box-shadow: 0 0 0 9999px rgba(0, 0, 0, 0.45); pointer-events: none; }
.v3-frame.shot { animation: v3-shot 0.35s ease-out; }
@keyframes v3-shot { 0% { background: rgba(255, 255, 255, 0.4); } 100% { background: rgba(255, 255, 255, 0); } }
`;

/** Posición en píxeles del mundo (Mercator) a `zoom`. */
function worldPixel(lat, lon, zoom) {
  const n = TILE * 2 ** zoom;
  const a = rad(clamp(lat, -85, 85));
  return [((lon + 180) / 360) * n, ((1 - Math.log(Math.tan(a) + 1 / Math.cos(a)) / Math.PI) / 2) * n];
}

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(url));
    image.src = url;
  });
}

/** Las alturas del suelo alrededor de una caja [sur, oeste, norte, este], de mosaicos Terrarium. */
async function loadElevation(box, url) {
  let zoom = ELEVATION_ZOOM;
  let range;
  for (; ; zoom--) {
    const [x0, y0] = worldPixel(box[2], box[1], zoom).map((v) => Math.floor(v / TILE));
    const [x1, y1] = worldPixel(box[0], box[3], zoom).map((v) => Math.floor(v / TILE));
    range = { x0, y0, x1, y1 };
    if ((x1 - x0 + 1) * (y1 - y0 + 1) <= 16 || zoom <= 8) break;
  }
  const tiles = new Map();
  const jobs = [];
  for (let x = range.x0; x <= range.x1; x++) {
    for (let y = range.y0; y <= range.y1; y++) {
      jobs.push(
        (async () => {
          const response = await fetch(url(zoom, x, y));
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          // Sin corrección de color: cada píxel es un número.
          const bitmap = await createImageBitmap(await response.blob(), { colorSpaceConversion: "none", premultiplyAlpha: "none" });
          const canvas = document.createElement("canvas");
          canvas.width = canvas.height = TILE;
          const context = canvas.getContext("2d", { willReadFrequently: true });
          context.drawImage(bitmap, 0, 0);
          bitmap.close();
          const { data } = context.getImageData(0, 0, TILE, TILE);
          const heights = new Float32Array(TILE * TILE);
          // El mar cuenta como 0: los datos traen la profundidad del fondo.
          for (let i = 0; i < heights.length; i++) heights[i] = Math.max(0, data[4 * i] * 256 + data[4 * i + 1] + data[4 * i + 2] / 256 - 32768);
          tiles.set(`${x}/${y}`, heights);
        })().catch(() => null),
      );
    }
  }
  await Promise.race([Promise.all(jobs), new Promise((resolve) => setTimeout(resolve, ELEVATION_WAIT))]);
  const at = (x, y) => tiles.get(`${Math.floor(x / TILE)}/${Math.floor(y / TILE)}`)?.[(((y % TILE) + TILE) % TILE) * TILE + (((x % TILE) + TILE) % TILE)];
  /** Metros sobre el mar, o null si falta el mosaico. */
  return (lat, lon) => {
    const [px, py] = worldPixel(lat, lon, zoom);
    const fx = px - 0.5;
    const fy = py - 0.5;
    const x = Math.floor(fx);
    const y = Math.floor(fy);
    const [a, b, c, d] = [at(x, y), at(x + 1, y), at(x, y + 1), at(x + 1, y + 1)];
    if (a === undefined || b === undefined || c === undefined || d === undefined) return null;
    return lerp(lerp(a, b, fx - x), lerp(c, d, fx - x), fy - y);
  };
}

/** Un pin redondo con un texto, como los del mapa. */
function pinTexture(text, color) {
  const size = 96;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const g = canvas.getContext("2d");
  g.beginPath();
  g.arc(size / 2, size / 2, size / 2 - 6, 0, 2 * Math.PI);
  g.fillStyle = color;
  g.fill();
  g.lineWidth = 7;
  g.strokeStyle = "#fff";
  g.stroke();
  g.fillStyle = "#fff";
  g.font = `700 ${text.length > 2 ? 34 : 46}px Inter, system-ui, sans-serif`;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(text, size / 2, size / 2 + 3);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

/** Un punto de control: el tablero blanco y negro del mapa (redondo si es de comprobación) con su nombre debajo. */
function targetTexture(name, check) {
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const g = canvas.getContext("2d");
  const [middle, half] = [size / 2, 26];
  // Un WebView viejo no redondea esquinas: van rectas.
  const box = (x, y, w, h, radius) => (g.roundRect ? g.roundRect(x, y, w, h, radius) : g.rect(x, y, w, h));
  const shape = (grow) => {
    g.beginPath();
    if (check) g.arc(middle, middle, half + grow, 0, 2 * Math.PI);
    else box(middle - half - grow, middle - half - grow, 2 * (half + grow), 2 * (half + grow), 6 + grow);
  };
  shape(9);
  g.fillStyle = "rgba(0, 0, 0, 0.6)";
  g.fill();
  shape(6);
  g.fillStyle = "#fff";
  g.fill();
  g.save();
  shape(0);
  g.clip();
  g.fillStyle = "#111";
  g.fillRect(middle, middle - half, half, half);
  g.fillRect(middle - half, middle, half, half);
  g.restore();
  g.font = "700 30px Inter, system-ui, sans-serif";
  let text = name;
  while (text.length > 1 && g.measureText(text).width > size - 28) text = `${text.slice(0, text.endsWith("…") ? -2 : -1)}…`;
  const width = g.measureText(text).width + 24;
  g.fillStyle = "rgba(0, 0, 0, 0.62)";
  g.beginPath();
  box(middle - width / 2, middle + half + 16, width, 42, 12);
  g.fill();
  g.fillStyle = "#fff";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(text, middle, middle + half + 38);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

/** Una foto ya tomada: blanca con borde amarillo, como en el mapa. */
function photoTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 64;
  const g = canvas.getContext("2d");
  g.beginPath();
  g.arc(32, 32, 22, 0, 2 * Math.PI);
  g.fillStyle = "#fff";
  g.fill();
  g.lineWidth = 12;
  g.strokeStyle = "#ffd60a";
  g.stroke();
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

/**
 * Pone la vista 3D dentro de `container`.
 *
 * `imagery(z, x, y)` y `elevation(z, x, y)` dan la dirección de cada mosaico (satélite y altura del
 * suelo en formato Terrarium), `maxImageryZoom` el más cercano que puede haber (donde falta se usa uno más lejano) y `credit` de quién son.
 * `around(lat, lon, half)` da los edificios y los árboles (`nearby` de lidar-source.js) o null donde no hay; se piden solo si se quieren ver
 * (`buildings`, y después `setBuildings`), y la escena se ve mientras llegan.
 * Los botones para cambiar de cámara (`setMode`) y para apagar los edificios los pone quien la usa. Lanza un error si el navegador no tiene WebGL.
 */
export function createView3d(container, { imagery, elevation, around = null, buildings: firstBuildings = true, maxImageryZoom = 19, credit = "", mode: firstMode = "free" }) {
  const root = document.createElement("div");
  root.className = "v3";
  root.innerHTML = `<style>${STYLE}</style><div class="v3-frame" hidden></div><div class="v3-top"><div class="v3-info"></div></div><div class="v3-foot"><div class="v3-note" role="status"></div><div class="v3-credit"></div></div>`;
  const small = window.matchMedia?.("(pointer: coarse)").matches ?? false;
  const renderer = new WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  root.prepend(renderer.domElement);
  container.append(root);
  const el = (name) => root.querySelector(`.v3-${name}`);
  el("credit").textContent = credit;

  const scene = new Scene();
  const camera = new PerspectiveCamera(VIEW_FOV, 1, 0.5, 30000);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.12;
  controls.maxPolarAngle = rad(88);
  controls.screenSpacePanning = false;
  controls.minDistance = 4;

  // El cielo: azul arriba y bruma en el horizonte, del mismo color con el que se desvanece el suelo.
  const sky = new Mesh(
    new SphereGeometry(1, 24, 16),
    new ShaderMaterial({
      side: BackSide,
      depthWrite: false,
      depthTest: false,
      vertexShader: "varying vec3 v; void main() { v = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
      fragmentShader: `varying vec3 v; void main() { float k = smoothstep(0.0, 0.55, normalize(v).y); gl_FragColor = vec4(mix(vec3(0.788, 0.839, 0.875), vec3(0.31, 0.525, 0.722), k), 1.0); }`,
    }),
  );
  sky.renderOrder = -10;
  sky.scale.setScalar(1000);
  scene.add(sky);

  let disposed = false;
  let dirty = true;
  let frame = 0;
  let mode = MODES.includes(firstMode) ? firstMode : "free";
  let insets = { left: 0, top: 0, right: 0, bottom: 0 };
  let size = { width: 1, height: 1 };
  let world = null;
  let state = null;
  /** El lugar de la escena: sus medidas, su relieve y su imagen, que sirven también para dibujarla otra vez con los edificios. */
  let site = null;
  let buildings = firstBuildings;
  let zoom = 1;
  let shown = 0;
  /** Cada escena nueva deja sin efecto lo que se estaba bajando para la anterior. */
  let version = 0;
  const redraw = () => {
    dirty = true;
  };
  controls.addEventListener("change", redraw);

  // ---------- Tamaño y encuadre ----------

  /** La parte de la pantalla que no tapan los paneles. */
  const free = () => ({
    left: insets.left,
    top: insets.top,
    width: Math.max(40, size.width - insets.left - insets.right),
    height: Math.max(40, size.height - insets.top - insets.bottom),
  });

  /** En un teléfono acostado falta alto y sobra ancho: los datos van en la esquina y no arriba de todo. */
  const low = () => free().height < 320 && free().width > 640;
  const infoSpace = () => (low() ? 8 : INFO_SPACE);

  /** El recuadro de la foto (4:3), lo más grande que cabe en la parte libre. */
  function photoFrame() {
    const area = free();
    const ratio = world ? world.lens[0] / world.lens[1] : 4 / 3;
    const top = infoSpace();
    const width = Math.min(area.width - 24, (area.height - top - 12) * ratio);
    const height = width / ratio;
    return { left: area.left + (area.width - width) / 2, top: area.top + top + (area.height - top - 12 - height) / 2, width, height };
  }

  function layout() {
    const { clientWidth: width, clientHeight: height } = root;
    if (!width || !height) return;
    if (width !== size.width || height !== size.height) {
      size = { width, height };
      renderer.setSize(width, height, false);
      renderer.domElement.style.width = `${width}px`;
      renderer.domElement.style.height = `${height}px`;
    }
    const area = free();
    el("info").style.maxWidth = "";
    camera.aspect = width / height;
    let center = [area.left + area.width / 2, area.top + area.height / 2];
    const box = el("frame");
    box.hidden = mode !== "camera" || !world;
    if (mode === "camera" && world) {
      const f = photoFrame();
      center = [f.left + f.width / 2, f.top + f.height / 2];
      Object.assign(box.style, { left: `${f.left}px`, top: `${f.top}px`, width: `${f.width}px`, height: `${f.height}px` });
      // En la esquina, sin meterse en la foto.
      if (low()) el("info").style.maxWidth = `${Math.max(120, f.left - area.left - 20)}px`;
      camera.fov = (2 * Math.atan(((height / f.height) * world.lens[1]) / (2 * zoom)) * 180) / Math.PI;
    } else {
      camera.fov = VIEW_FOV;
    }
    // El centro de la imagen va al centro de la parte libre.
    camera.setViewOffset(width, height, width / 2 - center[0], height / 2 - center[1], width, height);
    camera.updateProjectionMatrix();
    Object.assign(el("top").style, { alignItems: "flex-start", left: `${area.left}px`, width: `${area.width}px`, top: `${area.top + 6}px`, justifyContent: low() ? "flex-start" : "center", paddingLeft: low() ? "8px" : "0", boxSizing: "border-box" });
    Object.assign(el("foot").style, { left: `${area.left + 6}px`, right: `${insets.right + 6}px`, bottom: `${insets.bottom + 4}px` });
    // Al girar el teléfono o abrir un panel, todo otra vez a la vista si no se movió a mano.
    if (mode === "free" && !moved) fit();
    redraw();
  }

  /** Cuántos metros mide un píxel a `distance` metros de la cámara. */
  const metersPerPixel = (distance) => (2 * distance * Math.tan(rad(camera.fov) / 2)) / size.height;

  // ---------- La escena ----------

  /** Quita la escena. Las imágenes de `keep` siguen en la tarjeta gráfica para la próxima. */
  function clear(keep = null) {
    if (!world) return;
    scene.remove(world.group);
    world.group.traverse((object) => {
      object.geometry?.dispose();
      for (const material of [object.material].flat()) {
        if (!keep?.has(material?.map)) material?.map?.dispose();
        material?.dispose();
      }
    });
    world = null;
    shown = 0;
  }

  /** Líneas de grosor en píxeles. `points` y `colors`: dos puntos (y dos colores) por tramo. */
  function fatLines(points, { color = 0xffffff, colors = null, width = 2, opacity = 1, order = 0, onTop = false }) {
    const geometry = new LineSegmentsGeometry();
    geometry.setPositions(points);
    if (colors) geometry.setColors(colors);
    const material = new LineMaterial({ color, linewidth: width, vertexColors: Boolean(colors), transparent: true, opacity, depthTest: !onTop, depthWrite: false });
    const line = new LineSegments2(geometry, material);
    line.renderOrder = order;
    line.frustumCulled = false;
    return line;
  }

  async function setScene(data) {
    const mine = ++version;
    clear();
    site = null;
    el("note").textContent = "";
    layout();
    if (!data.segments.length) return;

    // Metros hacia el este (x), arriba (y) y hacia el sur (z), desde el centro de la ruta.
    const all = data.segments.flatMap((s) => [s[2], s[3]]).concat(data.shapes.flatMap((s) => (s.points ?? [s.position]).map((p) => [p[0], p[1], 0])));
    const lats = all.map((p) => p[0]);
    const lons = all.map((p) => p[1]);
    const [south, north, west, east] = [Math.min(...bounds(lats)), Math.max(...bounds(lats)), Math.min(...bounds(lons)), Math.max(...bounds(lons))];
    const origin = [(south + north) / 2, (west + east) / 2];
    const perLon = METERS_PER_DEGREE * Math.cos(rad(origin[0]));
    const toX = (lon) => (lon - origin[1]) * perLon;
    const toZ = (lat) => (origin[0] - lat) * METERS_PER_DEGREE;
    const toLat = (z) => origin[0] - z / METERS_PER_DEGREE;
    const toLon = (x) => origin[1] + x / perLon;
    const reach = Math.max(toX(east), toZ(south), 40);
    const corners = (half, zoom) => [worldPixel(toLat(-half), toLon(-half), zoom), worldPixel(toLat(half), toLon(half), zoom)];
    /** El satélite más cercano con el que un cuadrado de `half` metros a cada lado no pasa de `maxPixels`. */
    function zoomFor(half, maxPixels) {
      let zoom = maxImageryZoom;
      for (; zoom > 3; zoom--) {
        const [[ax, ay], [bx, by]] = corners(half, zoom);
        if (Math.max(bx - ax, by - ay) <= maxPixels) break;
      }
      return zoom;
    }

    // Dos suelos: uno detallado alrededor de la misión y otro grande y sencillo para el horizonte.
    const farHalf = clamp(reach * 6, 1500, 14000);
    const cell = (2 * farHalf) / FAR_CELLS;
    const nearPixels = Math.min(small ? 3072 : 4096, renderer.capabilities.maxTextureSize - 2 * TILE);
    const farPixels = Math.min(small ? 1536 : 3072, renderer.capabilities.maxTextureSize - 2 * TILE);
    const least = Math.min(FAR_CELLS / 2 - 1, Math.ceil((reach * 1.1 + 45) / cell));
    let nearCellsFar = least;
    // Si con la misma nitidez entra más, el detallado se agranda: lo borroso queda más lejos.
    while (nearCellsFar < Math.min(FAR_CELLS / 2 - 1, least * 1.7) && zoomFor((nearCellsFar + 1) * cell, nearPixels) === zoomFor(least * cell, nearPixels)) nearCellsFar++;
    const nearHalf = nearCellsFar * cell;

    el("info").textContent = "Cargando el relieve…";
    const margin = farHalf * 1.02;
    const height = await loadElevation([toLat(margin), toLon(-margin), toLat(-margin), toLon(margin)], elevation);
    if (disposed || mine !== version) return;
    el("info").textContent = "";
    const first = data.segments[0][2];
    const base = height(...(data.takeoff ?? first)) ?? 0;
    /** El suelo sobre el despegue en un punto de la escena. Sin datos, plano. */
    const coarseGround = (x, z) => (height(toLat(z), toLon(x)) ?? base) - base;
    site = { mine, data, origin, reach, toX, toZ, toLat, toLon, corners, zoomFor, farHalf, nearHalf, nearCellsFar, cell, nearPixels, farPixels, coarseGround, textures: new Map() };
    build(site);
    loadAround();
  }

  /** Pide los edificios y los árboles del lugar, si se quieren ver y todavía no se pidieron, y los añade a la escena. */
  async function loadAround() {
    const asked = site;
    if (!around || !buildings || !asked || asked.around) return;
    asked.around = "loading";
    showNote();
    let near = null;
    try {
      near = await around(...asked.origin, Math.min(asked.nearHalf, small ? AROUND_SMALL : AROUND));
      asked.around = near ? "ready" : "none";
      asked.source = near?.credit;
    } catch (error) {
      console.warn("Edificios:", error);
      asked.around = "failed";
    }
    if (disposed || asked !== site) return;
    if (near) buildAround(asked, near);
    showNote();
  }

  /** Arma la escena con lo de alrededor. Si no se puede (sin memoria, por ejemplo), sigue como sin edificios. */
  function buildAround(where, near) {
    try {
      build(where, near);
    } catch (error) {
      console.warn("Edificios:", error);
      where.around = "failed";
      build(where);
    }
  }

  /** Qué son los edificios que se ven y qué les falta, o por qué no hay. */
  function showNote() {
    const notes = {
      loading: "Cargando los edificios…",
      ready: `${site?.rise ? `Despega de un techo, a ${Math.round(site.rise)} m del suelo\n` : ""}Edificios y árboles: ${site?.source}. No salen postes ni cables.`,
      none: "Aquí no hay edificios en 3D",
      failed: "No se pudieron cargar los edificios",
    };
    el("note").textContent = (buildings && notes[site?.around]) || "";
  }

  /** Enseña u oculta los edificios y los árboles. Si la vez anterior no llegaron, los pide otra vez. */
  function setBuildings(on) {
    const changed = on !== buildings;
    buildings = on;
    if (on && site?.around === "failed") site.around = null;
    // Despegando de un techo cambia la altura de todo: sin edificios, el vuelo vuelve a salir del suelo.
    if (changed && site?.near) buildAround(site, site.near);
    for (const part of world?.solids ?? []) part.visible = on;
    showNote();
    loadAround();
    redraw();
  }

  /**
   * Dibuja la escena de `where` (el `site` de setScene). Con `near`, lo que da `around`, la dibuja
   * otra vez sin mover la cámara: el suelo de cerca es el del LiDAR y encima van los edificios y los árboles.
   */
  function build(where, near = null) {
    const { mine, data, reach, toX, toZ, toLat, toLon, corners, zoomFor, farHalf, nearHalf, nearCellsFar, cell, nearPixels, farPixels, coarseGround, textures } = where;
    const last = world && { at: world.at, shown };
    clear(new Set([...textures.values()].map((texture) => texture.map)));
    const plot = near && nearbyPlot(near, coarseGround, toX, toZ, data.takeoff ?? data.segments[0][2]);
    // Las alturas de la misión se miden desde donde despega: si es un techo, el 0 es el techo y el suelo queda más abajo.
    where.rise = data.takeoff && plot ? plot.rise : 0;
    where.near = where.rise ? near : null;
    const lift = buildings ? where.rise : 0;
    /** El suelo que se ve. La ruta que sigue el terreno va sobre `coarseGround`, que es con el que vuela el dron. */
    const ground = (x, z) => (plot?.ground ?? coarseGround)(x, z) - lift;
    /** Dónde hay un techo, su altura; si no, null. Sin edificios a la vista no cuenta ninguno. */
    const roof = (x, z) => {
      const y = buildings && plot ? plot.roof(x, z) : null;
      return y === null ? null : y - lift;
    };
    /** Lo que hay debajo de un punto: un techo o el suelo. */
    const below = (x, z) => roof(x, z) ?? ground(x, z);

    const group = new Group();
    const lens = data.lens;
    world = { group, ground, below, roof, coarseGround, toX, toZ, lens, data, reach, nearHalf, farHalf };

    // ----- Suelo -----
    const coarse = [];
    for (let j = 0; j <= FAR_CELLS; j++) for (let i = 0; i <= FAR_CELLS; i++) coarse.push(coarseGround(-farHalf + i * cell, -farHalf + j * cell) - lift);
    const coarseAt = (x, z) => {
      const fx = clamp((x + farHalf) / cell, 0, FAR_CELLS - 1e-6);
      const fz = clamp((z + farHalf) / cell, 0, FAR_CELLS - 1e-6);
      const i = Math.floor(fx);
      const j = Math.floor(fz);
      const at = (a, b) => coarse[b * (FAR_CELLS + 1) + a];
      return lerp(lerp(at(i, j), at(i + 1, j), fx - i), lerp(at(i, j + 1), at(i + 1, j + 1), fx - i), fz - j);
    };
    const terrain = (half, cells, heightAt, { hole = 0, maxPixels, fade = false }) => {
      if (!textures.has(half)) textures.set(half, groundTexture(half, maxPixels));
      const texture = textures.get(half);
      const positions = [];
      const uvs = [];
      const colors = [];
      const step = (2 * half) / cells;
      const heights = [];
      for (let j = 0; j <= cells; j++) for (let i = 0; i <= cells; i++) heights.push(heightAt(-half + i * step, -half + j * step, i === 0 || j === 0 || i === cells || j === cells));
      const h = (i, j) => heights[clamp(j, 0, cells) * (cells + 1) + clamp(i, 0, cells)];
      for (let j = 0; j <= cells; j++) {
        for (let i = 0; i <= cells; i++) {
          const x = -half + i * step;
          const z = -half + j * step;
          positions.push(x, h(i, j), z);
          uvs.push(...texture.uv(x, z));
          // El sol, del noroeste: las laderas que miran hacia allá, más claras.
          const nx = (h(i - 1, j) - h(i + 1, j)) / (2 * step);
          const nz = (h(i, j - 1) - h(i, j + 1)) / (2 * step);
          const light = clamp(0.94 + (0.3 * (-nx - nz)) / Math.sqrt(nx * nx + nz * nz + 1), 0.6, 1.12);
          const edge = fade ? clamp((1 - Math.hypot(x, z) / half) / 0.35, 0, 1) : 1;
          colors.push(light, light, light, edge);
        }
      }
      const index = [];
      for (let j = 0; j < cells; j++) {
        for (let i = 0; i < cells; i++) {
          const x = -half + (i + 0.5) * step;
          const z = -half + (j + 0.5) * step;
          if (Math.abs(x) < hole && Math.abs(z) < hole) continue;
          const a = j * (cells + 1) + i;
          index.push(a, a + cells + 1, a + 1, a + 1, a + cells + 1, a + cells + 2);
        }
      }
      const geometry = new BufferGeometry();
      geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
      geometry.setAttribute("uv", new Float32BufferAttribute(uvs, 2));
      geometry.setAttribute("color", new Float32BufferAttribute(colors, 4));
      geometry.setIndex(index);
      const mesh = new Mesh(geometry, new MeshBasicMaterial({ map: texture.map, vertexColors: true, transparent: fade, polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 2 }));
      mesh.renderOrder = fade ? -5 : -4;
      return mesh;
    };

    /** El mosaico, o si no lo hay (muy cerca, o sin internet) el pedazo de uno más lejano, `up` niveles arriba. */
    const tiles = new Map();
    async function closest(zoom, x, y) {
      for (let up = 0; ; up++) {
        const url = imagery(zoom - up, x >> up, y >> up);
        if (!tiles.has(url)) tiles.set(url, loadImage(url));
        try {
          return { image: await tiles.get(url), up };
        } catch (error) {
          if (up === 4 || zoom - up <= 1) throw error;
        }
      }
    }

    /** La imagen de satélite de un cuadrado de `half` metros a cada lado, que se va completando. */
    function groundTexture(half, maxPixels) {
      const zoom = zoomFor(half, maxPixels);
      const [[ax, ay], [bx, by]] = corners(half, zoom);
      const x0 = Math.floor(ax / TILE);
      const y0 = Math.floor(ay / TILE);
      const x1 = Math.floor(bx / TILE);
      const y1 = Math.floor(by / TILE);
      const canvas = document.createElement("canvas");
      canvas.width = (x1 - x0 + 1) * TILE;
      canvas.height = (y1 - y0 + 1) * TILE;
      const g = canvas.getContext("2d");
      g.fillStyle = "#5d6b58";
      g.fillRect(0, 0, canvas.width, canvas.height);
      const map = new CanvasTexture(canvas);
      map.colorSpace = SRGBColorSpace;
      map.minFilter = LinearMipmapLinearFilter;
      map.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
      let timer = 0;
      const refresh = () => {
        timer = 0;
        if (disposed || mine !== version) return;
        map.needsUpdate = true;
        redraw();
      };
      for (let x = x0; x <= x1; x++) {
        for (let y = y0; y <= y1; y++) {
          closest(zoom, x, y).then(({ image, up }) => {
            if (disposed || mine !== version) return;
            const [parts, side] = [2 ** up, image.width / 2 ** up];
            g.drawImage(image, (x % parts) * side, (y % parts) * side, side, side, (x - x0) * TILE, (y - y0) * TILE, TILE, TILE);
            // Subir la imagen entera cuesta: de a varios mosaicos.
            timer ||= setTimeout(refresh, 250);
          }, () => {});
        }
      }
      return {
        map,
        uv: (x, z) => {
          const [px, py] = worldPixel(toLat(z), toLon(x), zoom);
          return [(px - x0 * TILE) / canvas.width, 1 - (py - y0 * TILE) / canvas.height];
        },
      };
    }

    /** Lo que está de verdad en el lugar, o hace falta ver desde la cámara: el suelo, las áreas y las paredes. */
    const scenery = new Set();
    const addScenery = (...parts) => {
      for (const part of parts) scenery.add(part);
      group.add(...parts);
    };
    addScenery(terrain(farHalf, FAR_CELLS, coarseAt, { hole: nearHalf, maxPixels: farPixels, fade: true }));
    const nearCells = 2 * nearCellsFar * Math.max(1, Math.floor(NEAR_CELLS / (2 * nearCellsFar)));
    // En el borde, la misma altura que el suelo de lejos: que no quede una rendija.
    const detail = plot ? Math.max(nearCells, Math.min(small ? 256 : 400, Math.round(nearHalf))) : nearCells;
    addScenery(terrain(nearHalf, detail, (x, z, border) => (border ? coarseAt(x, z) : ground(x, z)), { maxPixels: nearPixels }));
    if (plot) {
      world.solids = solids(near, plot, textures.get(nearHalf), lift);
      for (const part of world.solids) part.visible = buildings;
      addScenery(...world.solids);
    }

    // ----- Ruta -----
    const heights = routeHeights(data.segments, (p) => coarseGround(toX(p[1]), toZ(p[0])));
    const place = ([lat, lon], y) => [toX(lon), y, toZ(lat)];
    const route = [];
    const colors = [];
    const shadow = [];
    /** Cuántos pedazos de línea hay antes de cada tramo. */
    const before = [];
    const tint = (hex) => [((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255].map((v) => v ** 2.2);
    const routeColor = tint(COLORS.route);
    const transitColor = tint(COLORS.transit);
    data.segments.forEach(([, , from, to, transit, follows], k) => {
      before.push(route.length / 6);
      const flat = Math.hypot(toX(to[1]) - toX(from[1]), toZ(to[0]) - toZ(from[0]));
      if (flat < 0.05 && Math.abs(heights.at(k, 1) - heights.at(k, 0)) < 0.05) return;
      // Sobre el terreno la línea sube y baja con él: se corta cada 5 m.
      const pieces = follows ? clamp(Math.ceil(flat / 5), 1, 200) : 1;
      for (let n = 0; n < pieces; n++) {
        const at = (f) => place([lerp(from[0], to[0], f), lerp(from[1], to[1], f)], heights.at(k, f));
        route.push(...at(n / pieces), ...at((n + 1) / pieces));
        const color = transit ? transitColor : routeColor;
        colors.push(...color, ...color);
      }
      drape(shadow, from, to);
    });
    before.push(route.length / 6);

    /** Pega al suelo la línea de `a` a `b`, cortada para seguir el relieve. */
    function drape(target, a, b, step = 10, lift = 0.4) {
      const [ax, az, bx, bz] = [toX(a[1]), toZ(a[0]), toX(b[1]), toZ(b[0])];
      const length = Math.hypot(bx - ax, bz - az);
      if (length < 0.05) return;
      const n = clamp(Math.ceil(length / step), 1, 400);
      for (let i = 0; i < n; i++) {
        for (const f of [i / n, (i + 1) / n]) {
          const x = lerp(ax, bx, f);
          const z = lerp(az, bz, f);
          target.push(x, ground(x, z) + lift, z);
        }
      }
    }

    if (shadow.length) group.add(fatLines(shadow, { color: 0x000000, width: 3, opacity: 0.28, order: 1 }));
    if (route.length) {
      group.add(fatLines(route, { colors, width: 2.5, opacity: 0.95, order: 3 }));
      world.flown = fatLines(route, { color: COLORS.flown, width: 4, order: 4 });
      world.flown.geometry.instanceCount = 0;
      world.flown.userData.empty = true;
      group.add(world.flown);
      world.step = fatLines([0, 0, 0, 0, 0, 0], { color: COLORS.flown, width: 4, order: 4 });
      group.add(world.step);
    }
    // Lo que tiene que quedar a la vista: la ruta y, en el suelo, el despegue y las áreas.
    const framed = [...route];
    for (const p of [data.takeoff, ...data.shapes.filter((s) => s.type !== "zone" && s.type !== "gcp" && s.type !== "exclusion").flatMap((s) => s.points ?? [s.position])]) {
      if (p) framed.push(toX(p[1]), below(toX(p[1]), toZ(p[0])), toZ(p[0]));
    }
    Object.assign(world, { heights, before, route, framed });

    // ----- Formas de la misión -----
    const outline = [];
    const excluded = [];
    const poles = [];
    for (const shape of data.shapes) {
      if (shape.type === "area") {
        shape.points.forEach((p, i) => drape(outline, p, shape.points[(i + 1) % shape.points.length], 6, 0.5));
      } else if (shape.type === "exclusion") {
        // Una zona que el mapa rodea: su borde en el suelo.
        shape.points.forEach((p, i) => drape(excluded, p, shape.points[(i + 1) % shape.points.length], 6, 0.6));
      } else if (shape.type === "pole") {
        const [x, , z] = place(shape.position, 0);
        const y = below(x, z);
        poles.push(x, y, z, x, Math.max(y + 2, shape.top), z);
        const ring = new Mesh(new RingGeometry(1.4, 2, 32), new MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, side: DoubleSide, depthTest: false }));
        ring.rotation.x = -Math.PI / 2;
        ring.position.set(x, y + 0.4, z);
        ring.renderOrder = 2;
        group.add(ring);
      } else if (shape.type === "wall") {
        addScenery(...prism(shape.points, { closed: shape.closed, bottom: null, top: shape.top, color: 0xffffff, opacity: 0.2, cap: shape.closed }));
      } else if (shape.type === "zone") {
        addScenery(...prism(shape.points, { closed: true, bottom: shape.bottom > 0 ? shape.bottom : null, top: shape.top, color: COLORS.danger, opacity: 0.22, cap: true }));
      }
    }
    // Los blancos van con la escena: en la vista de la cámara se ve si salen en la foto.
    world.targets = [];
    for (const shape of data.shapes.filter((s) => s.type === "gcp")) {
      shape.points.slice(0, MAX_TARGETS).forEach((p, i) => {
        const [x, , z] = place(p, 0);
        const target = new Sprite(new SpriteMaterial({ map: targetTexture(shape.names[i], shape.checks[i]), sizeAttenuation: false, depthTest: false, transparent: true }));
        target.position.set(x, below(x, z), z);
        target.renderOrder = 6;
        addScenery(target);
        world.targets.push(target);
      });
    }
    if (outline.length) addScenery(fatLines(outline, { width: 2.5, order: 2 }));
    if (excluded.length) addScenery(fatLines(excluded, { color: COLORS.danger, width: 2.5, order: 2 }));

    /** Paredes sobre un contorno, desde el suelo (`bottom` null) o desde una altura, y su tapa. */
    function prism(points, { closed, bottom, top, color, opacity, cap }) {
      const base3 = points.map((p) => place(p, 0)).map(([x, , z]) => [x, bottom ?? ground(x, z), z]);
      const roof = Math.max(top, ...base3.map((p) => p[1] + 1));
      const walls = [];
      const edges = [];
      for (let i = 0; i < points.length - (closed ? 0 : 1); i++) {
        const a = base3[i];
        const b = base3[(i + 1) % points.length];
        const A = [a[0], roof, a[2]];
        const B = [b[0], roof, b[2]];
        walls.push(...a, ...b, ...A, ...A, ...b, ...B);
        edges.push(...a, ...b, ...A, ...B, ...a, ...A);
        if (!closed && i === points.length - 2) edges.push(...b, ...B);
      }
      if (cap && points.length >= 3) {
        for (const triangle of ShapeUtils.triangulateShape(base3.map((p) => new Vector2(p[0], p[2])), [])) {
          for (const i of triangle) walls.push(base3[i][0], roof, base3[i][2]);
        }
      }
      const geometry = new BufferGeometry();
      geometry.setAttribute("position", new Float32BufferAttribute(walls, 3));
      const mesh = new Mesh(geometry, new MeshBasicMaterial({ color, transparent: true, opacity, side: DoubleSide, depthWrite: false }));
      mesh.renderOrder = 2;
      return [mesh, fatLines(edges, { color, width: 1.8, opacity: 0.9, order: 2 })];
    }

    // ----- Pines y fotos -----
    world.pins = [];
    const addPin = (text, position, y, color) => {
      const [x, , z] = place(position, 0);
      const pin = new Sprite(new SpriteMaterial({ map: pinTexture(text, color), sizeAttenuation: false, depthTest: false, transparent: true }));
      pin.position.set(x, y, z);
      pin.center.set(0.5, -0.1);
      pin.renderOrder = 8;
      group.add(pin);
      world.pins.push(pin);
      const floor = below(x, z);
      if (y - floor > 1) poles.push(x, floor, z, x, y, z);
    };
    if (data.takeoff) addPin("H", data.takeoff, 0, "#1e40af");
    for (const label of data.labels) {
      const [x, , z] = place(label.position, 0);
      addPin(label.text, label.position, label.follows ? coarseGround(x, z) + label.altitude : label.altitude, "#2563eb");
    }
    if (poles.length) group.add(fatLines(poles, { width: 1.5, opacity: 0.75, order: 2 }));

    if (data.shots.length) {
      const positions = [];
      let k = 0;
      for (const [time, lat, lon] of data.shots) {
        while (k < data.segments.length - 1 && data.segments[k][1] < time - 1e-6) k++;
        const [t0, t1] = data.segments[k];
        const [x, , z] = place([lat, lon], 0);
        const [, , from, to, , follows] = data.segments[k];
        const f = clamp((time - t0) / Math.max(1e-6, t1 - t0), 0, 1);
        positions.push(x, follows ? coarseGround(x, z) + lerp(from[2], to[2], f) : heights.at(k, f), z);
      }
      const geometry = new BufferGeometry();
      geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
      geometry.setDrawRange(0, 0);
      world.photos = new Points(geometry, new PointsMaterial({ map: photoTexture(), size: 11, sizeAttenuation: false, transparent: true, alphaTest: 0.3, depthWrite: false }));
      world.photos.renderOrder = 5;
      world.photos.frustumCulled = false;
      world.photos.userData.empty = true;
      group.add(world.photos);
    }

    world.drone = droneModel();
    group.add(world.drone);
    world.drop = fatLines([0, 0, 0, 0, 1, 0], { width: 1.5, opacity: 0.8, order: 5 });
    group.add(world.drop);
    world.spot = new Mesh(new CircleGeometry(1, 32), new MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.4, depthTest: false, depthWrite: false }));
    world.spot.rotation.x = -Math.PI / 2;
    world.spot.renderOrder = 2;
    group.add(world.spot);
    world.cone = viewCone();
    group.add(world.cone.group);

    world.marks = group.children.filter((part) => !scenery.has(part));
    scene.add(group);
    controls.maxDistance = farHalf * 1.2;
    if (last) {
      world.at = last.at;
      shown = last.shown;
    } else {
      setMode(mode, true);
      fit();
    }
    // La primera vez, setState pone la cámara detrás del dron si se eligió «Seguir».
    if (state) setState(state);
    layout();
  }

  /** Pasa el recorte del LiDAR a metros de la escena, con el 0 en el suelo del despegue (`spot`); hacia su borde, el suelo se funde con `coarseGround`. */
  function nearbyPlot({ grid, roofAt }, coarseGround, toX, toZ, spot) {
    const [w, h] = [grid.width * grid.cell, grid.height * grid.cell];
    const at = (x, y) => {
      const [lat, lon] = grid.toLatLon(x, y);
      return [toX(lon), toZ(lat)];
    };
    const [o, a, b] = [at(0, 0), at(w, 0), at(0, h)];
    const [ax, az, bx, bz] = [(a[0] - o[0]) / w, (a[1] - o[1]) / w, (b[0] - o[0]) / h, (b[1] - o[1]) / h];
    const det = ax * bz - bx * az;
    const inverse = (x, z) => [((x - o[0]) * bz - (z - o[1]) * bx) / det, ((z - o[1]) * ax - (x - o[0]) * az) / det];
    const forward = (gx, gy) => [o[0] + ax * gx + bx * gy, o[1] + az * gx + bz * gy];
    const floorAt = (gx, gy) => {
      const [fx, fy] = [clamp(gx / grid.cell - 0.5, 0, grid.width - 1.001), clamp(gy / grid.cell - 0.5, 0, grid.height - 1.001)];
      const [i, j] = [Math.floor(fx), Math.floor(fy)];
      const k = j * grid.width + i;
      return lerp(lerp(grid.floor[k], grid.floor[k + 1], fx - i), lerp(grid.floor[k + grid.width], grid.floor[k + grid.width + 1], fx - i), fy - j);
    };
    /** Cuánto cuenta el LiDAR en un punto: 1 adentro, 0 en el borde y afuera. */
    const inner = (gx, gy) => clamp(Math.min(gx, gy, w - gx, h - gy) / AROUND_EDGE, 0, 1);
    const [sx, sy] = inverse(toX(spot[1]), toZ(spot[0]));
    let zero = floorAt(sx, sy);
    if (inner(sx, sy) === 0) {
      // Despega fuera del recorte: el 0 es el que mejor junta los dos suelos.
      const gaps = [];
      for (let j = 0.5; j < 20; j++) for (let i = 0.5; i < 20; i++) gaps.push(floorAt((i * w) / 20, (j * h) / 20) - coarseGround(...forward((i * w) / 20, (j * h) / 20)));
      zero = gaps.sort((p, q) => p - q)[gaps.length >> 1];
    }
    const blended = (gx, gy, x, z) => {
      const k = inner(gx, gy);
      return k ? lerp(coarseGround(x, z), floorAt(gx, gy) - zero, k) : coarseGround(x, z);
    };
    /** Una altura del recorte en la escena. Cerca del borde sube o baja con el suelo. */
    const level = (gx, gy, x, z, height) => (inner(gx, gy) === 1 ? height - zero : height - floorAt(gx, gy) + blended(gx, gy, x, z));
    const under = roofAt(sx, sy);
    return {
      /** Un punto del recorte en la escena. */
      place: (gx, gy, height) => {
        const [x, z] = forward(gx, gy);
        return [x, level(gx, gy, x, z, height), z];
      },
      turn: Math.atan2(az, ax),
      ground: (x, z) => blended(...inverse(x, z), x, z),
      /** El techo que hay en un punto de la escena, o null. */
      roof: (x, z) => {
        const [gx, gy] = inverse(x, z);
        const height = roofAt(gx, gy);
        return height === null ? null : level(gx, gy, x, z, height);
      },
      /** Lo que mide el techo del que despega, desde el suelo. 0 si despega del suelo. */
      rise: under === null ? 0 : Math.max(0, under - floorAt(sx, sy)),
    };
  }

  /** Los edificios y las copas, con la foto de satélite por encima y las paredes de un color liso. */
  function solids({ buildings: houses, trees }, { place, turn }, texture, lift) {
    const put = (gx, gy, height) => place(gx, gy, height - lift);
    const build = (triangles, shade, map) => {
      const n = triangles.length / 3;
      const positions = new Float32Array(3 * n);
      const colors = new Float32Array(3 * n);
      const uvs = map ? new Float32Array(2 * n) : null;
      for (let i = 0; i < n; i += 3) {
        const p = [0, 1, 2].map((k) => put(triangles[3 * (i + k)], triangles[3 * (i + k) + 1], triangles[3 * (i + k) + 2]));
        const [u, v] = [[0, 1, 2].map((k) => p[1][k] - p[0][k]), [0, 1, 2].map((k) => p[2][k] - p[0][k])];
        const normal = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
        const size = Math.hypot(...normal) || 1;
        for (let k = 0; k < 3; k++) {
          positions.set(p[k], 3 * (i + k));
          colors.set(shade(i + k, normal.map((c) => c / size)), 3 * (i + k));
          if (map) uvs.set(texture.uv(p[k][0], p[k][2]), 2 * (i + k));
        }
      }
      const geometry = new BufferGeometry();
      geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
      geometry.setAttribute("color", new Float32BufferAttribute(colors, 3));
      if (map) geometry.setAttribute("uv", new Float32BufferAttribute(uvs, 2));
      const mesh = new Mesh(geometry, new MeshBasicMaterial({ map: map ? texture.map : null, vertexColors: true, side: DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }));
      mesh.renderOrder = -3;
      return mesh;
    };
    // El mismo sol del noroeste que el del suelo.
    const lit = ([x, y, z], low, high) => {
      const up = y < 0 ? -1 : 1;
      return clamp(0.94 + 0.3 * up * (-x - z), low, high);
    };
    const all = (key) => houses.flatMap((b) => b[key]);
    const parts = [];
    const roof = all("roof");
    if (roof.length) parts.push(build(roof, (i, normal) => Array(3).fill(lit(normal, 0.6, 1.15)), true));
    const [wall, facing] = [all("wall"), all("facing")];
    const paint = [0.74, 0.7, 0.62];
    if (wall.length) {
      parts.push(
        build(wall, (i) => {
          const a = facing[i] + turn;
          const light = 0.72 - 0.26 * (Math.cos(a) + Math.sin(a)) * 0.75;
          // Más oscura abajo: asienta la casa en el suelo.
          return paint.map((c) => c * light * ([0, 1, 4].includes(i % 6) ? 0.62 : 1));
        }, false),
      );
    }
    const edges = [];
    for (const { edge } of houses) for (let i = 0; i < edge.length; i += 3) edges.push(...put(edge[i], edge[i + 1], edge[i + 2] + 0.03));
    if (edges.length) {
      const geometry = new BufferGeometry();
      geometry.setAttribute("position", new Float32BufferAttribute(edges, 3));
      const line = new LineSegments(geometry, new LineBasicMaterial({ color: 0x20242a, transparent: true, opacity: 0.35, depthWrite: false }));
      line.renderOrder = -2;
      parts.push(line);
    }
    // Un poco de verde: la copa no siempre cae justo sobre el árbol de la foto.
    const leaf = (light) => [0.72 * light, 0.95 * light, 0.55 * light];
    if (trees.top.length) parts.push(build(trees.top, (i, normal) => leaf(lit(normal, 0.55, 1.2)), true));
    if (trees.skirt.length) parts.push(build(trees.skirt, (i) => leaf([1, 2, 4].includes(i % 6) ? 0.16 : 0.6), true));
    return parts;
  }

  /** Los extremos de una lista larga sin pasarle miles de argumentos a Math.min. */
  function bounds(values) {
    let lo = Infinity;
    let hi = -Infinity;
    for (const v of values) {
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    return [lo, hi];
  }

  /**
   * La altura (sobre el despegue) en cada tramo: `at(k, f)`. Los que siguen el terreno van sobre el
   * suelo de cada punto; un tránsito que llega o sale de uno, por encima de lo más alto del camino.
   */
  function routeHeights(segments, groundAt) {
    const from = segments.map((s) => s[2][2]);
    const to = segments.map((s) => s[3][2]);
    const above = (point) => groundAt(point) + point[2];
    for (let a = 0; a < segments.length; a++) {
      if (!segments[a][4]) continue;
      let b = a;
      while (segments[b + 1]?.[4]) b++;
      const leaves = segments[a - 1]?.[5] ?? false;
      const arrives = segments[b + 1]?.[5] ?? false;
      if (leaves || arrives) {
        const start = leaves ? above(segments[a][2]) : from[a];
        const end = arrives ? above(segments[b][3]) : to[b];
        let top = Math.max(start, end);
        for (let k = a; k <= b; k++) {
          const [, , p, q] = segments[k];
          if (p[0] === q[0] && p[1] === q[1]) continue;
          for (let i = 0; i <= 8; i++) top = Math.max(top, groundAt([lerp(p[0], q[0], i / 8), lerp(p[1], q[1], i / 8)]) + TRANSIT_CLEARANCE);
        }
        for (let k = a; k <= b; k++) {
          from[k] = k === a ? start : top;
          to[k] = k === b ? end : top;
        }
      }
      a = b;
    }
    return {
      at: (k, f) => {
        const s = segments[k];
        if (!s[5]) return lerp(from[k], to[k], f);
        return groundAt([lerp(s[2][0], s[3][0], f), lerp(s[2][1], s[3][1], f)]) + lerp(s[2][2], s[3][2], f);
      },
      time: (k, time) => {
        const s = segments[k];
        return lerp(from[k], to[k], clamp((time - s[0]) / Math.max(1e-6, s[1] - s[0]), 0, 1));
      },
    };
  }

  /** El dron, de unos 30 cm, mirando hacia el norte (−z). Se agranda para que se vea de lejos. */
  function droneModel() {
    const drone = new Group();
    const add = (geometry, color, [x, y, z], extra = {}) => {
      const mesh = new Mesh(geometry, new MeshBasicMaterial({ color, ...extra }));
      mesh.position.set(x, y, z);
      mesh.renderOrder = 6;
      drone.add(mesh);
      return mesh;
    };
    add(new BoxGeometry(0.1, 0.07, 0.2), 0xe9edf1, [0, 0, 0]);
    add(new BoxGeometry(0.09, 0.02, 0.17), 0xc3ccd4, [0, 0.045, 0.005]);
    add(new BoxGeometry(0.05, 0.045, 0.05), 0x22272d, [0, -0.02, -0.12]);
    drone.rotors = [];
    for (const [x, z] of [
      [-0.15, -0.13],
      [0.15, -0.13],
      [-0.15, 0.13],
      [0.15, 0.13],
    ]) {
      const arm = add(new BoxGeometry(Math.hypot(x, z) * 0.95, 0.022, 0.026), 0xaab4bd, [x / 2, 0.015, z / 2]);
      arm.rotation.y = -Math.atan2(z, x);
      add(new CylinderGeometry(0.018, 0.018, 0.05, 10), 0x4b535b, [x, 0.03, z]);
      // Adelante, azul: así se ve hacia dónde mira.
      add(new CylinderGeometry(0.11, 0.11, 0.004, 24), z < 0 ? COLORS.route : 0xffffff, [x, 0.06, z], { transparent: true, opacity: z < 0 ? 0.75 : 0.5 });
    }
    return drone;
  }

  /** Lo que ve la cámara: una pirámide desde el dron hasta el suelo. */
  function viewCone() {
    const cone = new Group();
    const sides = new BufferGeometry();
    sides.setAttribute("position", new Float32BufferAttribute(new Float32Array(12 * 3), 3));
    const floor = new BufferGeometry();
    floor.setAttribute("position", new Float32BufferAttribute(new Float32Array(6 * 3), 3));
    const edges = new BufferGeometry();
    edges.setAttribute("position", new Float32BufferAttribute(new Float32Array(16 * 3), 3));
    const fill = (geometry, opacity, depthTest) => {
      const mesh = new Mesh(geometry, new MeshBasicMaterial({ color: COLORS.route, transparent: true, opacity, side: DoubleSide, depthWrite: false, depthTest }));
      mesh.frustumCulled = false;
      mesh.renderOrder = 5;
      return mesh;
    };
    const lines = new LineSegments(edges, new LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85 }));
    lines.frustumCulled = false;
    lines.renderOrder = 5;
    cone.add(fill(sides, 0.1, true), fill(floor, 0.28, false), lines);
    return { group: cone, sides, floor, edges };
  }

  const direction = new Vector3();

  /** Dónde toca el suelo o un techo un rayo desde `p`, o a `limit` metros si no lo toca. */
  function hit(p, dir, limit) {
    let near = 0;
    const step = Math.max(1, limit / 120);
    for (let t = step; t <= limit; t += step) {
      if (p.y + dir.y * t < world.below(p.x + dir.x * t, p.z + dir.z * t)) {
        let far = t;
        for (let i = 0; i < 8; i++) {
          const mid = (near + far) / 2;
          if (p.y + dir.y * mid < world.below(p.x + dir.x * mid, p.z + dir.z * mid)) far = mid;
          else near = mid;
        }
        return far;
      }
      near = t;
    }
    return limit;
  }

  function aimCone(p, heading, pitch, zoom) {
    const { sides, floor, edges } = world.cone;
    const above = Math.max(1, p.y - world.below(p.x, p.z));
    const limit = clamp(above * 3, 20, 250);
    const corners = [
      [-1, 1],
      [1, 1],
      [1, -1],
      [-1, -1],
    ].map(([u, v]) => {
      direction.set((u * world.lens[0]) / (2 * zoom), (v * world.lens[1]) / (2 * zoom), -1).normalize();
      direction.applyAxisAngle(X_AXIS, rad(pitch)).applyAxisAngle(Y_AXIS, -rad(heading));
      const t = hit(p, direction, limit);
      return [p.x + direction.x * t, p.y + direction.y * t, p.z + direction.z * t];
    });
    const apex = [p.x, p.y, p.z];
    const write = (geometry, values) => {
      geometry.attributes.position.array.set(values);
      geometry.attributes.position.needsUpdate = true;
    };
    write(sides, corners.flatMap((c, i) => [...apex, ...c, ...corners[(i + 1) % 4]]));
    write(floor, [corners[0], corners[1], corners[2], corners[0], corners[2], corners[3]].flat());
    write(edges, corners.flatMap((c, i) => [...apex, ...c, ...c, ...corners[(i + 1) % 4]]));
  }

  // ---------- Cada cuadro ----------

  /**
   * Pone el dron donde va: {index, time, position: [lat, lon], altitude, heading, pitch, zoom, photos},
   * de FlightPreview.at. Con la cámara en «Seguir» o «Cámara», la vista va con él.
   */
  function setState(next) {
    state = next;
    if (!world) return;
    const { index, time, position, altitude, heading, pitch, photos } = next;
    const segment = world.data.segments[index];
    if (!segment) return;
    const x = world.toX(position[1]);
    const z = world.toZ(position[0]);
    const floor = world.below(x, z);
    const y = segment[5] ? world.coarseGround(x, z) + altitude : world.heights.time(index, time);
    const previous = world.at;
    world.at = new Vector3(x, y, z);
    world.drone.position.copy(world.at);
    world.drone.rotation.y = -rad(heading);
    if (world.flown) {
      // Los tramos completos, y el que va volando hasta donde está el dron.
      const flat = segment[5] ? Math.hypot(world.toX(segment[3][1]) - world.toX(segment[2][1]), world.toZ(segment[3][0]) - world.toZ(segment[2][0])) : 0;
      const pieces = world.before[index + 1] - world.before[index];
      const walked = flat > 0 ? Math.hypot(x - world.toX(segment[2][1]), z - world.toZ(segment[2][0])) / flat : 0;
      const done = world.before[index] + (pieces > 1 ? Math.min(pieces - 1, Math.floor(walked * pieces)) : 0);
      world.flown.geometry.instanceCount = done;
      world.flown.userData.empty = done === 0;
      const start = done < world.route.length / 6 && pieces ? world.route.slice(done * 6, done * 6 + 3) : [x, y, z];
      world.step.geometry.setPositions([...start, x, y, z]);
    }
    world.drop.geometry.setPositions([x, floor, z, x, Math.max(floor + 0.01, y), z]);
    world.spot.position.set(x, floor + 0.3, z);
    aimCone(world.at, heading, pitch, next.zoom ?? 1);
    if ((next.zoom ?? 1) !== zoom) {
      zoom = next.zoom ?? 1;
      if (mode === "camera") layout();
    }
    if (world.photos) {
      world.photos.geometry.setDrawRange(0, photos);
      world.photos.userData.empty = photos === 0;
    }
    if (photos > shown && next.playing) flash();
    shown = photos;

    if (mode === "follow") {
      if (previous) shift(world.at.clone().sub(previous));
      else chase();
    } else if (mode === "free" && previous) {
      keepInView();
    }
    const side = COMPASS[Math.round(heading / 45) % 8];
    el("info").textContent = `Mira al ${side} · cámara ${Math.round(pitch)}°${zoom < 1.05 ? "" : ` · zoom ${Math.round(zoom * 10) / 10}x`} · ${Math.max(0, Math.round(y - floor))} m sobre el ${world.roof(x, z) === null ? "suelo" : "techo"}`.replace("-", "−");
    redraw();
  }

  /** Mueve la vista sin girarla. */
  function shift(move) {
    camera.position.add(move);
    controls.target.add(move);
  }

  /** Si el dron se sale de la parte libre, trae la vista hasta él, como en el mapa. */
  function keepInView() {
    // Con todo a la vista no hace falta.
    if (!moved || pan || touching) return;
    camera.updateMatrixWorld();
    const p = world.at.clone().project(camera);
    const [px, py] = [((p.x + 1) / 2) * size.width, ((1 - p.y) / 2) * size.height];
    const area = free();
    const [mx, my] = [Math.min(48, area.width / 5), Math.min(72, area.height / 5)];
    const inside = p.z < 1 && px > area.left + mx && px < area.left + area.width - mx && py > area.top + my && py < area.top + area.height - my;
    if (!inside) pan = { move: world.at.clone().sub(controls.target), start: performance.now(), done: 0 };
  }
  let pan = null;
  let touching = false;
  /** La vista ya no es la que puso fit(): no se vuelve a encuadrar sola. */
  let moved = false;
  controls.addEventListener("start", () => {
    touching = moved = true;
    pan = null;
  });
  controls.addEventListener("end", () => {
    touching = false;
  });

  /** El destello de una foto. */
  function flash() {
    world.flash = performance.now();
    if (mode === "camera") {
      const box = el("frame");
      box.classList.remove("shot");
      void box.offsetWidth;
      box.classList.add("shot");
    }
  }

  /** Pone la cámara detrás y encima del dron, mirándolo. */
  function chase() {
    if (!world?.at || !state) return;
    const distance = clamp((world.at.y - world.below(world.at.x, world.at.z)) * 1.6, 35, 220);
    const back = rad(state.heading);
    controls.target.copy(world.at);
    camera.position.set(world.at.x - Math.sin(back) * distance, world.at.y + distance * 0.55, world.at.z + Math.cos(back) * distance);
  }

  /** Toda la ruta a la vista, desde el sur y un poco de lado. */
  function fit() {
    if (!world) return;
    moved = false;
    const area = free();
    // Lo que se ve a cada lado del centro a 1 m, sin contar un margen ni, arriba, los datos y los números.
    const unit = Math.tan(rad(VIEW_FOV) / 2) / (size.height / 2);
    const [above, below] = [infoSpace() + 40, 24];
    const across = Math.max(30, area.width / 2 - 36) * unit;
    const half = Math.max(30, (area.height - above - below) / 2) * unit;
    const [azimuth, tilt] = [rad(-22), rad(42)];
    const back = new Vector3(Math.sin(azimuth) * Math.cos(tilt), Math.sin(tilt), Math.cos(azimuth) * Math.cos(tilt));
    const right = new Vector3(Math.cos(azimuth), 0, -Math.sin(azimuth));
    const up = new Vector3().crossVectors(back, right);
    // De lejos y al centro, y de ahí se corrige: lo de adelante se ve más grande que lo de atrás.
    const target = new Vector3();
    let distance = world.reach * 4;
    // Un poco más abajo que el medio de la pantalla: arriba van los datos.
    const middle = (-(above - below) / 2) * unit;
    const p = new Vector3();
    for (let n = 0; n < 12; n++) {
      const seen = [Infinity, Infinity, -Infinity, -Infinity];
      for (let i = 0; i < world.framed.length; i += 3) {
        p.fromArray(world.framed, i).sub(target);
        const depth = Math.max(1, distance - p.dot(back));
        const [x, y] = [p.dot(right) / depth, p.dot(up) / depth];
        seen[0] = Math.min(seen[0], x);
        seen[1] = Math.min(seen[1], y);
        seen[2] = Math.max(seen[2], x);
        seen[3] = Math.max(seen[3], y);
      }
      if (!Number.isFinite(seen[0])) break;
      target.addScaledVector(right, ((seen[0] + seen[2]) / 2) * distance).addScaledVector(up, ((seen[1] + seen[3]) / 2 - middle) * distance);
      distance = Math.max(25, distance * Math.max((seen[2] - seen[0]) / (2 * across), (seen[3] - seen[1]) / (2 * half)));
    }
    controls.target.copy(target);
    camera.position.copy(target).addScaledVector(back, distance);
    controls.update();
    redraw();
  }

  /** Desde dónde se miraba en «free» si se movió a mano, para volver ahí. Si no, se encuadra todo. */
  let kept = null;

  function setMode(next, quiet = false) {
    const last = mode;
    if (last === "free" && next !== last) kept = moved ? { position: camera.position.clone(), target: controls.target.clone() } : null;
    mode = next;
    controls.enabled = mode !== "camera";
    controls.enablePan = mode === "free";
    layout();
    if (quiet) return;
    pan = null;
    if (mode === "follow") chase();
    if (mode === "free") {
      // Elegirla otra vez vuelve a encuadrar todo.
      if (kept && last !== mode) {
        camera.position.copy(kept.position);
        controls.target.copy(kept.target);
        moved = true;
      } else {
        fit();
      }
    }
    redraw();
  }

  function render(now) {
    if (disposed) return;
    frame = requestAnimationFrame(render);
    if (pan) {
      const t = Math.min(1, (now - pan.start) / PAN_TIME);
      const eased = t > 0 ? 1 - (1 - t) ** 3 : 0;
      shift(pan.move.clone().multiplyScalar(eased - pan.done));
      pan = t < 1 ? { ...pan, done: eased } : null;
      redraw();
    }
    if (controls.enabled) controls.update();
    const flashing = world?.flash && now - world.flash < 500;
    if (!dirty && !flashing) return;
    dirty = false;
    if (world?.at) {
      const inside = mode === "camera";
      if (inside) {
        camera.position.copy(world.at);
        camera.rotation.set(rad(state.pitch), -rad(state.heading), 0, "YXZ");
      } else {
        // Que la cámara no se meta debajo del suelo.
        const floor = world.ground(camera.position.x, camera.position.z) + 1.5;
        if (camera.position.y < floor) {
          camera.position.y = floor;
          camera.lookAt(controls.target);
        }
      }
      // Desde la cámara del dron no se ven ni las líneas ni el dron: solo lo que saldría en la foto.
      // Lo que todavía está vacío no se dibuja: WebGL avisa en cada cuadro.
      for (const part of world.marks) part.visible = !inside && !part.userData.empty;
      const distance = camera.position.distanceTo(world.at);
      const scale = Math.max(1, (metersPerPixel(distance) * 46) / 0.5);
      world.drone.scale.setScalar(scale * (flashing ? 1.25 : 1));
      world.spot.scale.setScalar(Math.max(0.3, scale * 0.16));
      const pin = (2 * Math.tan(rad(camera.fov) / 2) * 30) / size.height;
      for (const sprite of world.pins) sprite.scale.set(pin, pin, 1);
      for (const sprite of world.targets) sprite.scale.set(pin * 3.4, pin * 3.4, 1);
      camera.near = inside ? 0.3 : clamp(camera.position.distanceTo(controls.target) / 200, 0.2, 8);
      camera.far = world.farHalf * 4;
      camera.updateProjectionMatrix();
    }
    sky.position.copy(camera.position);
    renderer.render(scene, camera);
  }

  const observer = new ResizeObserver(layout);
  observer.observe(root);
  setMode(mode, true);
  frame = requestAnimationFrame(render);

  return {
    setScene,
    setState,
    setMode: (next) => setMode(next),
    get mode() {
      return mode;
    },
    fit,
    setBuildings,
    /** Lo que tapan los paneles en cada borde, en píxeles. */
    setInsets(next) {
      insets = { ...insets, ...next };
      layout();
    },
    dispose() {
      disposed = true;
      version++;
      cancelAnimationFrame(frame);
      observer.disconnect();
      controls.dispose();
      clear();
      sky.geometry.dispose();
      sky.material.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      root.remove();
    },
  };
}

const X_AXIS = new Vector3(1, 0, 0);
const Y_AXIS = new Vector3(0, 1, 0);
