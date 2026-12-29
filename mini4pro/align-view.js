// La nube ligera de las fotos alineadas: los puntos con su color, dónde estaba el dron en cada foto y los blancos.
import { BufferAttribute, BufferGeometry, Color, LineBasicMaterial, LineSegments, OrbitControls, PerspectiveCamera, Points, PointsMaterial, Scene, Vector3, WebGLRenderer } from "./vendor/three-lite.js?v=20261229d";

const DRONE = "#4da3ff";
/** Las cámaras que no decían dónde estaban. */
const LOOSE = "#ff7ac6";
const TARGET = "#ffd60a";

/** Lo que abarcan los puntos sin contar los pocos que quedan lejos: {middle, reach}. */
export function extentOf(points) {
  const axis = (k) => {
    const list = new Float32Array(points.length / 3);
    for (let i = 0; i < list.length; i += 1) list[i] = points[i * 3 + k];
    list.sort();
    return [list[Math.floor(list.length * 0.02)] ?? 0, list[Math.floor(list.length * 0.98)] ?? 0];
  };
  const [x, y, z] = [axis(0), axis(1), axis(2)];
  return { middle: [(x[0] + x[1]) / 2, (y[0] + y[1]) / 2, z[0]], reach: Math.max(x[1] - x[0], y[1] - y[0], 1) };
}

/**
 * Cada cámara como en Metashape: una pirámide con la punta en el dron y la base hacia donde miraba. Pares de puntos para dibujar
 * las líneas. `cameras`: [{pose, lens}]; `size`: el largo de la pirámide (m).
 */
export function pyramids(cameras, size) {
  const out = [];
  for (const { pose: { R, C }, lens } of cameras) {
    const [w, h] = [lens[1] / lens[0], lens[2] / lens[0]];
    const corners = [[-w, -h], [w, -h], [w, h], [-w, h]].map(([x, y]) => [0, 1, 2].map((k) => C[k] + size * (x * R[k] + y * R[3 + k] + R[6 + k])));
    corners.forEach((corner, i) => out.push(...C, ...corner, ...corner, ...corners[(i + 1) % 4]));
  }
  return Float32Array.from(out);
}

/** Los puntos en un PLY, que abren Metashape, CloudCompare y MeshLab. En metros: x al este, y al norte, z desde el despegue. */
export function toPly({ points, color }) {
  const count = points.length / 3;
  const head = new TextEncoder().encode(`ply\nformat binary_little_endian 1.0\nelement vertex ${count}\nproperty float x\nproperty float y\nproperty float z\nproperty uchar red\nproperty uchar green\nproperty uchar blue\nend_header\n`);
  const out = new Uint8Array(head.length + count * 15);
  out.set(head);
  const view = new DataView(out.buffer, head.length);
  for (let i = 0; i < count; i += 1) {
    for (let k = 0; k < 3; k += 1) {
      view.setFloat32(i * 15 + k * 4, points[i * 3 + k], true);
      view.setUint8(i * 15 + 12 + k, color[i * 3 + k]);
    }
  }
  return out;
}

/** Dibuja en `box`. `labels`: donde van los letreros de los blancos. */
export function createCloudView(box, labels) {
  const renderer = new WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(2, devicePixelRatio || 1));
  box.prepend(renderer.domElement);
  const scene = new Scene();
  const camera = new PerspectiveCamera(45, 1, 0.1, 5000);
  camera.up.set(0, 0, 1);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.maxPolarAngle = Math.PI * 0.55;
  let shown = [];
  let targets = [];
  let place = { middle: [0, 0, 0], reach: 10 };
  let waiting = false;

  const spot = new Vector3();
  function draw() {
    waiting = false;
    renderer.render(scene, camera);
    const [w, h] = [box.clientWidth, box.clientHeight];
    targets.forEach(({ at }, i) => {
      spot.set(...at).project(camera);
      const label = labels.children[i];
      label.hidden = spot.z > 1;
      label.style.transform = `translate(${Math.round(((spot.x + 1) / 2) * w)}px, ${Math.round(((1 - spot.y) / 2) * h)}px) translate(-50%, -130%)`;
    });
  }
  const later = () => {
    if (waiting) return;
    waiting = true;
    requestAnimationFrame(draw);
  };
  controls.addEventListener("change", later);

  function resize() {
    const [w, h] = [box.clientWidth, box.clientHeight];
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    later();
  }
  new ResizeObserver(resize).observe(box);

  function dots(points, options, color = null) {
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new BufferAttribute(Float32Array.from(points), 3));
    if (color) {
      // Los colores del JPG, pasados a luz lineal como los pide el dibujo.
      const linear = new Float32Array(color.length);
      for (let i = 0; i < color.length; i += 1) linear[i] = (color[i] / 255) ** 2.2;
      geometry.setAttribute("color", new BufferAttribute(linear, 3));
    }
    const mesh = new Points(geometry, new PointsMaterial({ ...options, vertexColors: Boolean(color) }));
    mesh.frustumCulled = false;
    scene.add(mesh);
    shown.push(mesh);
  }

  function outlines(cameras, size, color) {
    if (!cameras.length) return;
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new BufferAttribute(pyramids(cameras, size), 3));
    const mesh = new LineSegments(geometry, new LineBasicMaterial({ color: new Color(color) }));
    mesh.frustumCulled = false;
    scene.add(mesh);
    shown.push(mesh);
  }

  /** `cloud`: {points, color}; `cameras`: [{pose, lens, loose}]; `marks`: [{name, at}]. */
  function show({ cloud, cameras, marks }) {
    for (const mesh of shown) {
      scene.remove(mesh);
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
    shown = [];
    place = extentOf(cloud.points);
    // Que quepan también las cámaras de una órbita, que quedan más afuera que los puntos.
    for (const { pose } of cameras) place.reach = Math.max(place.reach, ...[0, 1].map((k) => 2.5 * Math.abs(pose.C[k] - place.middle[k])));
    dots(cloud.points, { size: 2.2, sizeAttenuation: false }, cloud.color);
    outlines(cameras.filter((c) => !c.loose), place.reach / 45, DRONE);
    outlines(cameras.filter((c) => c.loose), place.reach / 45, LOOSE);
    dots(marks.flatMap((m) => m.at), { size: 9, sizeAttenuation: false, color: new Color(TARGET), depthTest: false });
    targets = marks;
    labels.replaceChildren(
      ...marks.map(({ name }) => {
        const e = document.createElement("span");
        e.textContent = name;
        return e;
      }),
    );
    resize();
    from(0.9);
  }

  /** `tilt`: 0 desde arriba, 1 casi de lado. */
  function from(tilt) {
    // En una pantalla más alta que ancha hay que alejarse más para que quepa.
    const away = (place.reach / 2 / Math.tan((camera.fov * Math.PI) / 360) / Math.min(1, camera.aspect)) * 1.25;
    controls.target.set(...place.middle);
    camera.position.set(place.middle[0], place.middle[1] - Math.sin(tilt) * away - 0.001, place.middle[2] + Math.cos(tilt) * away);
    controls.update();
    later();
  }
  return { show, fromAbove: () => from(0), fromSide: () => from(0.9), resize };
}
