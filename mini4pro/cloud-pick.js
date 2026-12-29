// La nube de puntos de la alineación en 3D, con las cámaras, para escoger encima qué parte del vuelo se vuelve modelo. Las cuentas del
// área están en cloud-area.js.
import {
  BufferAttribute, BufferGeometry, Color, DoubleSide, Group, LineBasicMaterial, LineMaterial, LineSegments, LineSegments2, LineSegmentsGeometry,
  Mesh, MeshBasicMaterial, OrbitControls, PerspectiveCamera, Points, Scene, ShaderMaterial, Vector3, WebGLRenderer,
} from "./vendor/three-lite.js?v=20261229d";
import { extentOf, pyramids } from "./align-view.js?v=20261229d";
import { dragged, EVERYTHING, handlesOf, keeps, levelsOf, outlineOf } from "./cloud-area.js?v=20261229d";

const YELLOW = "#ffcd44";
const DRONE = "#62b8ff";
/** Las cámaras que no decían dónde estaban. */
const LOOSE = "#ff7ac6";
/** A qué distancia de un punto amarillo todavía se agarra, con el ratón y con el dedo, y a cuál se escoge un punto de la nube (px). */
const [GRAB, GRAB_TOUCH, PICK] = [14, 26, 12];

/** El ancho con que se dibuja cada punto (m), para que casi se toquen donde hay muchos. */
export function dotSize(points, cell = 0.5) {
  const cells = new Map();
  for (let i = 0; i < points.length; i += 3) {
    const key = Math.floor(points[i] / cell) * 100003 + Math.floor(points[i + 1] / cell);
    cells.set(key, (cells.get(key) ?? 0) + 1);
  }
  const most = Float64Array.from(cells.values()).sort();
  return Math.min(0.25, Math.max(0.06, (1.2 * cell) / Math.sqrt(most[Math.floor(most.length * 0.85)] ?? 1)));
}

/** Las paredes que se levantan sobre un contorno: {edges} para las líneas y {faces} para los triángulos. */
export function wallsOf(outline, low, high) {
  const edges = [];
  const faces = [];
  outline.forEach(([x, y], i) => {
    edges.push(x, y, low, x, y, high);
    if (outline.length < 3 && i === outline.length - 1) return;
    const [u, v] = outline[(i + 1) % outline.length];
    edges.push(x, y, low, u, v, low, x, y, high, u, v, high);
    faces.push(x, y, low, u, v, low, u, v, high, x, y, low, u, v, high, x, y, high);
  });
  return { edges, faces };
}

const DOTS = {
  vertexShader: `
attribute vec3 tone;
attribute float used;
uniform float size, scale, least;
varying vec3 shade;
void main() {
  vec4 p = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * p;
  gl_PointSize = clamp(size * scale / -p.z, least, least * 7.0) * (used > 0.5 ? 1.0 : 0.7);
  shade = used > 0.5 ? tone : mix(vec3(dot(tone, vec3(0.3, 0.59, 0.11))) * 0.42, vec3(0.15, 0.26, 0.31), 0.55);
}`,
  fragmentShader: "varying vec3 shade; void main() { gl_FragColor = vec4(shade, 1.0); }",
};

// 0: una esquina o un lado; 1: el que se está usando; 2: el que gira la caja; 3: el que la mueve.
const KNOBS = {
  vertexShader: `
attribute float kind;
uniform float size;
varying float which;
void main() {
  which = kind;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = size * (kind > 0.5 ? 1.35 : 1.0);
}`,
  fragmentShader: `
varying float which;
void main() {
  float r = length(gl_PointCoord - 0.5) * 2.0;
  if (r > 1.0) discard;
  vec3 inner = which > 2.5 ? vec3(1.0) : which > 1.5 ? vec3(0.45, 0.85, 1.0) : which > 0.5 ? vec3(1.0) : vec3(1.0, 0.8, 0.27);
  gl_FragColor = vec4(r > 0.72 ? vec3(0.08, 0.15, 0.18) : inner, 1.0);
}`,
};

/** Dibuja en `box`. `onArea(área, listo)`: cada vez que la persona la cambia, con `listo` cuando suelta. */
export function createCloudPicker(box, { onArea }) {
  const renderer = new WebGLRenderer({ antialias: true });
  const ratio = Math.min(2, devicePixelRatio || 1);
  renderer.setPixelRatio(ratio);
  const canvas = renderer.domElement;
  box.prepend(canvas);
  const scene = new Scene();
  scene.background = new Color("#14262e");
  const camera = new PerspectiveCamera(45, 1, 0.1, 5000);
  camera.up.set(0, 0, 1);

  const dots = new ShaderMaterial({ uniforms: { size: { value: 0.1 }, scale: { value: 1 }, least: { value: 2 * ratio } }, ...DOTS });
  const knobs = new ShaderMaterial({ uniforms: { size: { value: 18 * ratio } }, transparent: true, depthTest: false, depthWrite: false, ...KNOBS });
  const edge = new LineMaterial({ color: YELLOW, linewidth: 2.5, transparent: true, depthTest: false, depthWrite: false });
  const wall = new MeshBasicMaterial({ color: YELLOW, transparent: true, opacity: 0.1, side: DoubleSide, depthWrite: false });
  const [own, loose] = [DRONE, LOOSE].map((color) => new LineBasicMaterial({ color, transparent: true, opacity: 0.8 }));
  const still = new Group();
  const over = new Group();
  scene.add(still, over);

  let points = new Float32Array(0);
  let used = new Float32Array(0);
  let cloud = null;
  let levels = null;
  let reach = null;
  let place = { middle: [0, 0, 0], reach: 10 };
  let area = EVERYTHING;
  /** El punto amarillo que se lleva agarrado, y el que está debajo del ratón. */
  let held = null;
  let hover = null;
  /** Dónde se tocó, mientras parezca un toque y no un arrastre. */
  let press = null;
  let frame = 0;

  const draw = () => {
    frame ||= requestAnimationFrame(() => {
      frame = 0;
      renderer.render(scene, camera);
    });
  };
  const flat = (list) => new BufferGeometry().setAttribute("position", new BufferAttribute(Float32Array.from(list), 3));
  const empty = (group) => {
    for (const child of [...group.children]) {
      child.geometry.dispose();
      child.removeFromParent();
    }
  };

  /** Apaga los puntos que quedan fuera y dibuja el área. */
  function paint() {
    const inside = keeps(area);
    for (let i = 0; i < used.length; i += 1) used[i] = inside(points[i * 3], points[i * 3 + 1]) ? 1 : 0;
    if (cloud) cloud.geometry.attributes.used.needsUpdate = true;
    outline();
  }
  function outline() {
    empty(over);
    draw();
    if (area.kind === "all" || !levels) return;
    const { edges, faces } = wallsOf(outlineOf(area), levels.low, levels.high);
    const add = (thing, order) => {
      thing.renderOrder = order;
      thing.frustumCulled = false;
      over.add(thing);
    };
    if (faces.length) add(new Mesh(flat(faces), wall), 1);
    if (edges.length) add(new LineSegments2(new LineSegmentsGeometry().setPositions(edges), edge), 2);
    const spots = handlesOf(area);
    if (!spots.length) return;
    const geometry = flat(spots.flatMap((s) => s.at));
    const kind = (key) => (key === held || key === hover ? 1 : key === "turn" ? 2 : key === "move" ? 3 : 0);
    geometry.setAttribute("kind", new BufferAttribute(Float32Array.from(spots, (s) => kind(s.key)), 1));
    add(new Points(geometry, knobs), 3);
  }
  function change(next, done) {
    area = next;
    paint();
    onArea(area, done);
  }

  const v = new Vector3();
  /** Dónde se ve un punto del vuelo, en píxeles de la página. */
  function onScreen(at, r) {
    v.set(...at).project(camera);
    return v.z > -1 && v.z < 1 ? [((v.x + 1) / 2) * r.width + r.left, ((1 - v.y) / 2) * r.height + r.top] : null;
  }
  /** El sitio del vuelo que queda debajo del ratón a la altura `z`, o null si el ratón está sobre el horizonte. */
  function under(e, z) {
    const r = canvas.getBoundingClientRect();
    v.set(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2, 0.5).unproject(camera);
    const eye = camera.position;
    const down = v.z - eye.z;
    const t = (z - eye.z) / down;
    return down < -1e-6 && t > 0 ? [eye.x + (v.x - eye.x) * t, eye.y + (v.y - eye.y) * t] : null;
  }
  function handleAt(e) {
    const r = canvas.getBoundingClientRect();
    let best = e.pointerType === "touch" ? GRAB_TOUCH : GRAB;
    let key = null;
    for (const spot of handlesOf(area)) {
      const at = onScreen(spot.at, r);
      const far = at ? Math.hypot(at[0] - e.clientX, at[1] - e.clientY) : Infinity;
      if (far < best) [best, key] = [far, spot.key];
    }
    return key;
  }
  /** El punto de la nube que se ve debajo del ratón o, si ahí no hay, el suelo. */
  function pointAt(e) {
    const r = canvas.getBoundingClientRect();
    camera.updateMatrixWorld();
    // Con la matriz a mano, porque son como cien mil puntos.
    const m = camera.projectionMatrix.clone().multiply(camera.matrixWorldInverse).elements;
    const [tx, ty] = [((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2];
    let best = Infinity;
    let found = null;
    for (let i = 0; i < points.length; i += 3) {
      const [x, y, z] = [points[i], points[i + 1], points[i + 2]];
      const w = m[3] * x + m[7] * y + m[11] * z + m[15];
      if (w <= 0) continue;
      const dx = (((m[0] * x + m[4] * y + m[8] * z + m[12]) / w - tx) * r.width) / 2;
      const dy = (((m[1] * x + m[5] * y + m[9] * z + m[13]) / w - ty) * r.height) / 2;
      const far = (dx * dx + dy * dy) / (PICK * PICK);
      // Gana el más cercano al ojo, si no está mucho más lejos del ratón.
      if (far < 1 && w * (1 + far * 0.15) < best) [best, found] = [w * (1 + far * 0.15), [x, y, z]];
    }
    if (found) return found;
    const ground = under(e, levels.ground);
    return ground && [...ground, levels.ground];
  }

  const cursor = () => (canvas.style.cursor = hover ? "grab" : area.kind === "corners" ? "crosshair" : "");
  // Se registran antes que los de la cámara, para que no gire mientras se mueve un punto amarillo.
  canvas.addEventListener("pointerdown", (e) => {
    if (held || !cloud) return;
    press = e.isPrimary ? [e.clientX, e.clientY] : null;
    const key = e.button ? null : handleAt(e);
    if (!key) return;
    held = key;
    press = null;
    controls.enabled = false;
    canvas.setPointerCapture(e.pointerId);
    outline();
  });
  canvas.addEventListener("pointermove", (e) => {
    if (press && Math.hypot(e.clientX - press[0], e.clientY - press[1]) > 6) press = null;
    if (!held) {
      if (e.pointerType === "touch" || e.buttons) return;
      const key = handleAt(e);
      if (key === hover) return;
      hover = key;
      cursor();
      return outline();
    }
    const at = under(e, handlesOf(area).find((s) => s.key === held).at[2]);
    // Cerca del horizonte un píxel son muchos metros: no pasa del borde de la nube.
    if (at) change(dragged(area, held, at.map((c, k) => Math.min(reach[k + 2], Math.max(reach[k], c)))), false);
  });
  const release = (e) => {
    if (held) {
      held = null;
      controls.enabled = true;
      change(area, true);
    } else if (e.type === "pointerup" && press && !e.button && area.kind === "corners" && area.points.length < 100) {
      const at = pointAt(e);
      if (at) change({ ...area, points: [...area.points, at] }, true);
    }
    press = null;
  };
  canvas.addEventListener("pointerup", release);
  canvas.addEventListener("pointercancel", release);

  const controls = new OrbitControls(camera, canvas);
  controls.maxPolarAngle = Math.PI * 0.495;
  controls.zoomToCursor = true;
  controls.addEventListener("change", draw);

  function resize() {
    const { clientWidth: w, clientHeight: h } = box;
    if (!w || !h) return;
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    dots.uniforms.scale.value = (h * ratio) / 2 / Math.tan((camera.fov * Math.PI) / 360);
    edge.resolution.set(w, h);
    draw();
  }
  const watcher = new ResizeObserver(resize);
  watcher.observe(box);

  /** `job`: lo que da la alineación (photos-model.js). `first`: el área con que se empieza. */
  function show({ cloud: { points: list, color }, poses, cameras }, first) {
    empty(still);
    points = list;
    levels = levelsOf(points);
    place = extentOf(points);
    used = new Float32Array(points.length / 3);
    const geometry = flat(points);
    geometry.setAttribute("tone", new BufferAttribute(Uint8Array.from(color), 3, true));
    geometry.setAttribute("used", new BufferAttribute(used, 1));
    cloud = new Points(geometry, dots);
    cloud.frustumCulled = false;
    still.add(cloud);
    dots.uniforms.size.value = dotSize(points);
    reach = [Infinity, Infinity, -Infinity, -Infinity];
    for (let i = 0; i < points.length; i += 3) {
      for (const k of [0, 1]) {
        reach[k] = Math.min(reach[k], points[i + k]);
        reach[k + 2] = Math.max(reach[k + 2], points[i + k]);
      }
    }
    for (const [material, yes] of [[own, false], [loose, true]]) {
      const some = cameras.map((c, i) => ({ pose: poses[i], lens: c.lens, loose: c.loose })).filter((c) => c.loose === yes);
      if (some.length) still.add(new LineSegments(new BufferGeometry().setAttribute("position", new BufferAttribute(pyramids(some, Math.min(1.2, Math.max(0.4, place.reach / 45))), 3)), material));
    }
    resize();
    set(first);
    from(0.75);
  }
  function set(next) {
    held = hover = press = null;
    area = next;
    cursor();
    paint();
  }
  /** `tilt`: 0 desde arriba, 1 casi de lado. */
  function from(tilt) {
    // El área escogida con bastante alrededor o, si no hay, toda la nube.
    let { middle: [x, y, z], reach: wide } = place;
    const outline = outlineOf(area);
    if (outline.length > 2) {
      const [us, vs] = [0, 1].map((k) => outline.map((q) => q[k]));
      const ends = (list) => [Math.min(...list), Math.max(...list)];
      const [[x0, x1], [y0, y1]] = [ends(us), ends(vs)];
      [x, y, wide] = [(x0 + x1) / 2, (y0 + y1) / 2, Math.min(wide, 1.5 * Math.max(x1 - x0, y1 - y0))];
    }
    // En una pantalla más alta que ancha hay que alejarse más para que quepa.
    const away = (wide / 2 / Math.tan((camera.fov * Math.PI) / 360) / Math.min(1, camera.aspect)) * 1.1;
    controls.target.set(x, y, z);
    camera.position.set(x, y - Math.sin(tilt) * away - 0.001, z + Math.cos(tilt) * away);
    camera.near = away / 500;
    camera.far = away * 20;
    camera.updateProjectionMatrix();
    controls.update();
    draw();
  }

  return {
    show,
    set,
    fromAbove: () => from(0),
    fromSide: () => from(0.75),
    /** Suelta la tarjeta gráfica, que hace falta para hacer el modelo. */
    dispose() {
      cancelAnimationFrame(frame);
      watcher.disconnect();
      controls.dispose();
      empty(still);
      empty(over);
      for (const m of [dots, knobs, edge, wall, own, loose]) m.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
    },
  };
}
