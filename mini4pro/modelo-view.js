// El modelo en 3D: se gira con el ratón o el dedo, se marcan los techos encima y se tiñe cada objeto que da sombra.
import {
  WebGLRenderer, Scene, PerspectiveCamera, Group, Mesh, BufferGeometry, BufferAttribute, ShaderMaterial, CanvasTexture, Color,
  Vector2, Vector3, LinearMipmapLinearFilter, DoubleSide, OrbitControls, LineSegments2, LineSegmentsGeometry, LineMaterial, Sprite, SpriteMaterial,
  WebGLRenderTarget,
} from "./vendor/three-lite.js?v=20261229d";

const VERTEX = `
varying vec2 at;
varying vec2 where;
varying vec3 spot;
uniform vec4 box;
void main() {
  at = uv;
  spot = position;
  where = (position.xy - box.xy) / box.zw;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const FRAGMENT = `
varying vec2 at;
varying vec2 where;
uniform sampler2D map;
uniform sampler2D over;
uniform float textured;
uniform vec4 tint;
varying vec3 spot;
uniform sampler2D cap;
uniform vec4 capBox;
uniform vec3 capScale;
uniform vec2 span;
// 0: con las fotos; 1: la forma sola; 2: por alturas. heights: desde, hasta, cada cuánto va una curva (m).
uniform float look;
uniform vec3 heights;
// Hacia dónde queda el sol (en cero, sin sol) y lo que él ve: a qué distancia está lo primero que toca.
uniform vec3 sun;
uniform mat4 sunView;
uniform sampler2D seen;
uniform float grain;

vec3 ramp(float t) {
  vec3 c = mix(vec3(0.267, 0.005, 0.329), vec3(0.231, 0.322, 0.545), smoothstep(0.0, 0.25, t));
  c = mix(c, vec3(0.129, 0.569, 0.549), smoothstep(0.25, 0.5, t));
  c = mix(c, vec3(0.369, 0.789, 0.384), smoothstep(0.5, 0.75, t));
  return mix(c, vec3(0.993, 0.906, 0.144), smoothstep(0.75, 1.0, t));
}

// La parte del sol que llega ahí, de 0 a 1.
float lit(vec3 n) {
  float face = dot(n, sun);
  if (face <= 0.0) return 0.0;
  vec4 p = sunView * vec4(spot + n * 0.03 + sun * 0.02, 1.0);
  vec3 q = p.xyz * 0.5 + 0.5;
  if (q.x <= 0.0 || q.y <= 0.0 || q.x >= 1.0 || q.y >= 1.0) return 1.0;
  float sum = 0.0;
  for (int i = -1; i <= 1; i += 1) for (int j = -1; j <= 1; j += 1) {
    vec4 d = textureLod(seen, q.xy + vec2(float(i), float(j)) * grain * 1.3, 0.0);
    sum += step(q.z, dot(d, vec4(1.0, 1.0 / 255.0, 1.0 / 65025.0, 1.0 / 16581375.0)) + 0.0004);
  }
  return sum / 9.0 * smoothstep(0.0, 0.12, face);
}

void main() {
  if (capScale.x > 0.0) {
    vec2 q = (spot.xy - capBox.xy) / capBox.zw;
    vec4 h = texture2D(cap, vec2(q.x, 1.0 - q.y));
    if (q.x > 0.0 && q.y > 0.0 && q.x < 1.0 && q.y < 1.0 && spot.z > (h.r * 65280.0 + h.g * 255.0) * capScale.x + capScale.y) discard;
  }
  vec3 c = textured > 0.5 ? texture2D(map, vec2(at.x, at.y)).rgb : vec3(0.72);
  // La cara del triángulo, siempre hacia quien mira.
  vec3 n = normalize(cross(dFdx(spot), dFdy(spot)));
  if (look > 1.5) {
    c = ramp(clamp((spot.z - heights.x) / max(0.01, heights.y - heights.x), 0.0, 1.0));
    float f = spot.z / heights.z;
    float w = fwidth(f);
    c *= 1.0 - 0.45 * (1.0 - smoothstep(0.6, 1.6, abs(fract(f - 0.5) - 0.5) / max(w, 1e-5))) * step(w, 0.35);
  } else if (look > 0.5) c = vec3(0.86, 0.87, 0.89);
  if (look > 0.5 && dot(sun, sun) < 0.5) c *= 0.42 + 0.58 * max(0.0, dot(n, normalize(vec3(-0.5, 0.45, 0.8))));
  vec4 o = texture2D(over, where);
  c = mix(c, o.rgb, o.a * step(span.x, spot.z) * step(spot.z, span.y));
  c = mix(c, tint.rgb, tint.a);
  if (dot(sun, sun) > 0.5) {
    float warm = smoothstep(0.55, 0.05, sun.z);
    vec3 bright = mix(vec3(1.0), vec3(1.06, 0.93, 0.76), warm) * (look > 0.5 ? 0.8 + 0.3 * max(0.0, dot(n, sun)) : 1.0);
    c *= mix(vec3(0.36, 0.41, 0.52), bright, lit(n));
  }
  gl_FragColor = vec4(c, 1.0);
}`;

/** Lo que ve el sol: la distancia, repartida en los cuatro colores. */
const DEEP = {
  vertexShader: "void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
  fragmentShader: `
void main() {
  vec4 d = fract(gl_FragCoord.z * vec4(1.0, 255.0, 65025.0, 16581375.0));
  gl_FragColor = d - d.yzww * vec4(1.0 / 255.0, 1.0 / 255.0, 1.0 / 255.0, 0.0);
}`,
};

/** Lo más que mide de lado un pedazo de la ortofoto, y la cuadrícula con que se dibuja encima del modelo. */
const TILE = 2048;
const FINEST = 4096;
/** THREE.NearestFilter, que three-lite.js no trae con nombre. */
const NEAREST = 1003;

export function createModelView(box, { onPick, onMove }) {
  const renderer = new WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(2, devicePixelRatio || 1));
  box.append(renderer.domElement);
  const canvas = renderer.domElement;
  const scene = new Scene();
  const camera = new PerspectiveCamera(35, 1, 0.5, 3000);
  camera.up.set(0, 0, 1);
  const controls = new OrbitControls(camera, canvas);
  controls.maxPolarAngle = Math.PI * 0.495;
  controls.zoomToCursor = true;
  const world = new Group();
  const lines = new Group();
  const overlay = document.createElement("canvas");
  let overTexture = null;
  let model = null;
  let textures = [];
  let shared = [];
  let meshes = [];
  let frame = 0;
  /** De qué altura a qué altura se pinta el dibujo de encima. */
  const span = new Vector2(-1e6, 1e6);
  /** Cuántos píxeles del dibujo de encima lleva cada celda del modelo. */
  let fine = 1;
  /** Cómo se ve el modelo y dónde está el sol: lo mismo para todas las mallas. */
  const looks = { look: { value: 0 }, heights: { value: new Vector3(0, 1, 1) }, sun: { value: new Vector3() }, sunView: { value: camera.projectionMatrix.clone() }, seen: { value: null }, grain: { value: 1 } };
  const heaven = new Group();
  let [shade, deep, stale, disc] = [null, null, false, null];
  scene.add(world, lines, heaven);

  const draw = () => {
    if (!frame) {
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (stale) lookFromSun();
        renderer.render(scene, camera);
        onMove();
      });
    }
  };
  controls.addEventListener("change", draw);
  const resize = () => {
    const { clientWidth: w, clientHeight: h } = box;
    if (!w || !h) return;
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    for (const l of [...lines.children, ...heaven.children]) if (l.material.resolution) l.material.resolution = new Vector2(w, h);
    draw();
  };
  new ResizeObserver(resize).observe(box);

  // Un toque escoge; arrastrar mueve.
  let down = null;
  canvas.addEventListener("pointerdown", (e) => (down = [e.clientX, e.clientY]));
  canvas.addEventListener("pointerup", (e) => {
    if (!down || !model || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 5) return;
    const at = locate(e.clientX, e.clientY);
    if (at) onPick(at, () => touch(e.clientX, e.clientY));
  });

  let touched = 0;
  /** El punto exacto del modelo que se ve ahí, [x, y, z], o null: mira todos los triángulos, que en una computadora son milésimas. */
  function touch(x, y) {
    const r = canvas.getBoundingClientRect();
    const { x: dx, y: dy, z: dz } = new Vector3(((x - r.left) / r.width) * 2 - 1, 1 - ((y - r.top) / r.height) * 2, 0.5).unproject(camera).sub(camera.position).normalize();
    const { x: ox, y: oy, z: oz } = camera.position;
    const { d, t } = hit([ox, oy, oz], [dx, dy, dz]);
    if (t < 0) return null;
    touched = t;
    return [ox + dx * d, oy + dy * d, oz + dz * d];
  }

  /** Hacia dónde mira lo último que se tocó, [x, y, z] de largo 1, del lado de quien mira. */
  function facing() {
    const { position: P, index } = model;
    const [a, b, c] = [0, 1, 2].map((k) => new Vector3(...P.subarray(index[touched * 3 + k] * 3, index[touched * 3 + k] * 3 + 3)));
    const n = b.clone().sub(a).cross(c.clone().sub(a)).normalize();
    if (n.dot(camera.position.clone().sub(a)) < 0) n.multiplyScalar(-1);
    return [n.x, n.y, n.z];
  }

  /** ¿Se ve `point` desde `from`, sin nada en medio? */
  function clear3d(from, point) {
    const way = new Vector3(...point).sub(new Vector3(...from));
    const far = way.length();
    way.multiplyScalar(1 / far);
    return hit(from, [way.x, way.y, way.z], far - Math.max(0.08, far * 0.004)).t < 0;
  }

  /** Lo primero que toca un rayo antes de `limit` metros: {d (a qué distancia), t (el triángulo, o -1)}. */
  function hit([ox, oy, oz], [dx, dy, dz], limit = Infinity) {
    const { position: P, index } = model;
    let best = limit;
    let found = -1;
    for (let t = 0; t < index.length; t += 3) {
      const [a, b, c] = [index[t] * 3, index[t + 1] * 3, index[t + 2] * 3];
      const [ax, ay, az] = [P[a], P[a + 1], P[a + 2]];
      const [ux, uy, uz, vx, vy, vz] = [P[b] - ax, P[b + 1] - ay, P[b + 2] - az, P[c] - ax, P[c + 1] - ay, P[c + 2] - az];
      const [px, py, pz] = [dy * vz - dz * vy, dz * vx - dx * vz, dx * vy - dy * vx];
      const det = ux * px + uy * py + uz * pz;
      if (Math.abs(det) < 1e-12) continue;
      const [sx, sy, sz] = [ox - ax, oy - ay, oz - az];
      const u = (sx * px + sy * py + sz * pz) / det;
      if (u < 0 || u > 1) continue;
      const [qx, qy, qz] = [sy * uz - sz * uy, sz * ux - sx * uz, sx * uy - sy * ux];
      const v = (dx * qx + dy * qy + dz * qz) / det;
      if (v < 0 || u + v > 1) continue;
      const d = (vx * qx + vy * qy + vz * qz) / det;
      if (d > 0 && d < best) [best, found] = [d, t / 3];
    }
    return { d: best, t: found };
  }

  /** La celda del modelo que se ve en ese punto de la pantalla. */
  function locate(x, y) {
    const r = canvas.getBoundingClientRect();
    const ray = new Vector3(((x - r.left) / r.width) * 2 - 1, 1 - ((y - r.top) / r.height) * 2, 0.5).unproject(camera).sub(camera.position).normalize();
    const { grid, z, size } = model;
    const p = camera.position.clone();
    if (p.z > size[2] + 1 && ray.z < 0) p.addScaledVector(ray, (size[2] + 1 - p.z) / ray.z);
    const step = grid.cell / 2;
    for (let d = 0; d < 1500 && p.z > -1; d += step) {
      const u = Math.floor((p.x - grid.x0) / grid.cell);
      const v = Math.floor((p.y - grid.y0) / grid.cell);
      if (u >= 0 && v >= 0 && u < grid.w && v < grid.h && z[v * grid.w + u] >= p.z) return v * grid.w + u;
      p.addScaledVector(ray, step);
    }
    return null;
  }

  function clear() {
    for (const m of meshes) {
      m.geometry.dispose();
      m.material.dispose();
    }
    for (const l of lines.children) l.geometry.dispose();
    world.clear();
    lines.clear();
    meshes = [];
  }

  /** El lado más grande con que se enseña una textura. Con una tarjeta gráfica propia, toda la definición que trae el modelo. */
  function finest() {
    const gl = renderer.getContext();
    const most = renderer.capabilities.maxTextureSize;
    if (matchMedia("(max-width: 760px)").matches) return Math.min(most, 2048);
    const info = gl.getExtension("WEBGL_debug_renderer_info");
    const own = /NVIDIA|GeForce|Quadro|Radeon (RX|Pro)|Apple M\d/i.test(String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER)));
    return Math.min(most, own && !(navigator.deviceMemory < 8) ? 16384 : 8192);
  }

  /** Enseña un modelo. `stay`: desde donde ya se estaba mirando, para comparar. */
  async function show(next, stay = false) {
    clear();
    for (const t of textures) t?.dispose();
    overTexture?.dispose();
    model = next;
    textures = [];
    const side = finest();
    for (const [i, blob] of Object.entries(next.blobs)) {
      if (!blob) continue;
      let bitmap = await createImageBitmap(blob);
      const less = side / Math.max(bitmap.width, bitmap.height);
      if (less < 1) {
        const whole = bitmap;
        bitmap = await createImageBitmap(whole, { resizeWidth: Math.round(whole.width * less), resizeHeight: Math.round(whole.height * less), resizeQuality: "high" });
        whole.close();
      }
      const t = new CanvasTexture(bitmap);
      t.flipY = false;
      t.minFilter = LinearMipmapLinearFilter;
      t.anisotropy = 8;
      textures[i] = t;
    }
    fine = Math.max(1, Math.min(6, Math.floor(FINEST / Math.max(next.grid.w, next.grid.h))));
    overlay.width = next.grid.w * fine;
    overlay.height = next.grid.h * fine;
    overTexture = new CanvasTexture(overlay);
    const position = new BufferAttribute(next.position, 3);
    const uv = new BufferAttribute(next.uv, 2);
    shared = next.parts.map((p) => ({ position, uv, part: p }));
    paint(null, []);
    if (!stay) fromAbove();
  }

  /** Reparte los triángulos por objeto. `label` por triángulo, `colors[id]` = color de cada objeto. */
  function paint(label, colors) {
    clear();
    const { grid, index } = model;
    const box4 = [grid.x0, grid.y0, grid.w * grid.cell, grid.h * grid.cell];
    for (const { position, uv, part } of shared) {
      const by = new Map();
      const end = part.firstTriangle + part.triangles;
      const sizes = new Map();
      for (let t = part.firstTriangle; t < end; t += 1) sizes.set(label ? label[t] : 0, (sizes.get(label ? label[t] : 0) || 0) + 3);
      for (const [id, n] of sizes) by.set(id, { list: new Uint32Array(n), at: 0 });
      for (let t = part.firstTriangle; t < end; t += 1) {
        const b = by.get(label ? label[t] : 0);
        b.list[b.at] = index[t * 3];
        b.list[b.at + 1] = index[t * 3 + 1];
        b.list[b.at + 2] = index[t * 3 + 2];
        b.at += 3;
      }
      for (const [id, { list }] of by) {
        const geometry = new BufferGeometry();
        geometry.setAttribute("position", position);
        geometry.setAttribute("uv", uv);
        geometry.setIndex(new BufferAttribute(list, 1));
        const c = new Color(colors[id] || "#000000");
        const [r, g, b] = [1, 3, 5].map((k) => parseInt((colors[id] || "#000000").slice(k, k + 2), 16) / 255);
        const material = new ShaderMaterial({
          vertexShader: VERTEX, fragmentShader: FRAGMENT, side: DoubleSide,
          uniforms: {
            map: { value: textures[part.image] ?? null }, over: { value: overTexture }, textured: { value: part.textured ? 1 : 0 },
            tint: { value: { x: r, y: g, z: b, w: 0, isVector4: true } }, box: { value: { x: box4[0], y: box4[1], z: box4[2], w: box4[3], isVector4: true } },
            span: { value: span }, cap: { value: null }, capBox: { value: { x: 0, y: 0, z: 1, w: 1, isVector4: true } }, capScale: { value: new Vector3() }, ...looks,
          },
        });
        material.userData = { color: c };
        const mesh = new Mesh(geometry, material);
        mesh.frustumCulled = false;
        mesh.userData = { id };
        meshes.push(mesh);
        world.add(mesh);
      }
    }
    stale = Boolean(shade);
    tint(true);
  }

  /** Cómo se ve: "photo", "shape" o "heights", con las alturas de los colores y cada cuánto va una curva (m). */
  function setLook(name, { low = 0, high = 1, every = 1 } = {}) {
    looks.look.value = { photo: 0, shape: 1, heights: 2 }[name];
    looks.heights.value.set(low, high, every);
    draw();
  }

  /** Pone el sol en `at` ({x, y, z}), con su sombra, y dibuja por dónde pasa ese día ([{x, y, z}, ...]). Con null lo quita. */
  function setSun(at, path = []) {
    heaven.clear();
    looks.sun.value.set(at?.x ?? 0, at?.y ?? 0, at?.z ?? 0);
    stale = Boolean(at);
    if (at) {
      const far = 0.46 * Math.hypot(model.size[0], model.size[1]);
      const place = (s) => [s.x * far, s.y * far, s.z * far + model.size[2] * 0.3];
      const list = path.flatMap((s, i) => (i ? [...place(path[i - 1]), ...place(s)] : []));
      const geometry = new LineSegmentsGeometry();
      geometry.setPositions(list);
      const material = new LineMaterial({ color: "#ffb020", linewidth: 2.5, transparent: true, opacity: 0.8 });
      material.resolution = new Vector2(box.clientWidth, box.clientHeight);
      const line = new LineSegments2(geometry, material);
      line.frustumCulled = false;
      disc ??= new Sprite(new SpriteMaterial({ map: glow(), transparent: true, depthWrite: false }));
      disc.position.set(...place(at));
      disc.scale.set(far * 0.16, far * 0.16, 1);
      heaven.add(line, disc);
    }
    draw();
  }

  function glow() {
    const picture = document.createElement("canvas");
    picture.width = picture.height = 128;
    const to = picture.getContext("2d");
    const light = to.createRadialGradient(64, 64, 0, 64, 64, 64);
    for (const [at, color] of [[0, "#fff7d6"], [0.3, "#ffd45e"], [0.36, "rgba(255, 196, 64, 0.55)"], [1, "rgba(255, 176, 32, 0)"]]) light.addColorStop(at, color);
    to.fillStyle = light;
    to.fillRect(0, 0, 128, 128);
    return new CanvasTexture(picture);
  }

  /** Dibuja el modelo como lo ve el sol, para saber qué queda en sombra. */
  function lookFromSun() {
    stale = false;
    const side = Math.min(renderer.capabilities.maxTextureSize, matchMedia("(max-width: 760px)").matches ? 2048 : 4096);
    shade ??= new WebGLRenderTarget(side, side, { minFilter: NEAREST, magFilter: NEAREST });
    deep ??= new ShaderMaterial({ ...DEEP, side: DoubleSide });
    const [w, h, tall] = model.size;
    const to = looks.sun.value;
    const reach = Math.hypot(w, h, tall);
    const eye = new PerspectiveCamera();
    eye.up.set(0, Math.abs(to.z) > 0.99 ? 1 : 0, Math.abs(to.z) > 0.99 ? 0 : 1);
    eye.position.set(to.x * reach, to.y * reach, tall / 2 + to.z * reach);
    eye.lookAt(new Vector3(0, 0, tall / 2));
    eye.updateMatrixWorld();
    const seen = [-1, 1].flatMap((i) => [-1, 1].flatMap((j) => [0, 1].map((k) => new Vector3((i * w) / 2, (j * h) / 2, k * tall).applyMatrix4(eye.matrixWorldInverse))));
    const ends = (pick) => [Math.min(...seen.map(pick)) - 0.2, Math.max(...seen.map(pick)) + 0.2];
    const [[x0, x1], [y0, y1], [z0, z1]] = [ends((q) => q.x), ends((q) => q.y), ends((q) => q.z)];
    eye.projectionMatrix.makeOrthographic(x0, x1, y1, y0, -z1, -z0);
    eye.projectionMatrixInverse.copy(eye.projectionMatrix).invert();
    looks.sunView.value = eye.projectionMatrix.clone().multiply(eye.matrixWorldInverse);
    looks.seen.value = null;
    looks.grain.value = 1 / side;
    lines.visible = heaven.visible = false;
    scene.overrideMaterial = deep;
    renderer.setClearColor(0xffffff, 1);
    renderer.setRenderTarget(shade);
    renderer.render(scene, eye);
    renderer.setRenderTarget(null);
    renderer.setClearColor(0x000000, 0);
    scene.overrideMaterial = null;
    lines.visible = heaven.visible = true;
    looks.seen.value = shade.texture;
  }

  function tint(on, only = null) {
    for (const m of meshes) m.material.uniforms.tint.value.w = m.userData.id && on ? (only === null || only === m.userData.id ? 0.55 : 0.15) : 0;
    draw();
  }

  /** `color(celda)` → [r, g, b, a] de 0 a 255, o null. */
  function drape(color) {
    const { w, h } = model.grid;
    const small = document.createElement("canvas");
    small.width = w;
    small.height = h;
    const image = small.getContext("2d").createImageData(w, h);
    for (let i = 0; i < w * h; i += 1) {
      const c = color(i);
      if (c) image.data.set(c, ((h - 1 - Math.floor(i / w)) * w + (i % w)) * 4);
    }
    small.getContext("2d").putImageData(image, 0, 0);
    span.set(-1e6, 1e6);
    const context = overlay.getContext("2d");
    context.clearRect(0, 0, overlay.width, overlay.height);
    context.imageSmoothingEnabled = false;
    context.drawImage(small, 0, 0, overlay.width, overlay.height);
    overTexture.needsUpdate = true;
    draw();
  }

  /** Pone encima del modelo un dibujo (canvas) que ocupa `box`, [x0, y0, x1, y1] en metros, con el norte arriba, entre dos alturas. */
  function lay(picture, [x0, y0, x1, y1], low, high) {
    span.set(low, high);
    const { grid } = model;
    const k = fine / grid.cell;
    const context = overlay.getContext("2d");
    context.imageSmoothingEnabled = true;
    context.drawImage(picture, (x0 - grid.x0) * k, overlay.height - (y1 - grid.y0) * k, (x1 - x0) * k, (y1 - y0) * k);
    overTexture.needsUpdate = true;
    draw();
  }

  /**
   * La ortofoto: el modelo visto desde arriba sin perspectiva, en un canvas con `cell` metros por píxel y el norte arriba. `box`: [x0, y0,
   * x1, y1]. `under` (el de roofOutlines, con su cuadrícula: {w, h, cell, x0, y0, under}) quita las copas que tapan el techo.
   */
  function ortho({ box: [x0, y0, x1, y1], cell, under = null }) {
    const [w, h] = [Math.round((x1 - x0) / cell), Math.round((y1 - y0) / cell)];
    const out = document.createElement("canvas");
    out.width = w;
    out.height = h;
    const to = out.getContext("2d");
    const top = model.size[2] + 5;
    const flat = new PerspectiveCamera();
    flat.position.set(0, 0, top);
    flat.updateMatrixWorld();
    const cap = under && capOf(under);
    for (const m of meshes) {
      const u = m.material.uniforms;
      Object.assign(m.userData, { tint: u.tint.value.w, over: u.over.value });
      u.tint.value.w = 0;
      u.over.value = null;
      if (cap) {
        u.cap.value = cap.texture;
        Object.assign(u.capBox.value, cap.box);
        u.capScale.value.set(cap.step, cap.low, 0);
      }
    }
    // En la ortofoto van las fotos, sin el sol ni las alturas.
    const [was, sun] = [looks.look.value, looks.sun.value.clone()];
    looks.look.value = 0;
    looks.sun.value.set(0, 0, 0);
    lines.visible = heaven.visible = false;
    const ratio = renderer.getPixelRatio();
    renderer.setPixelRatio(1);
    try {
      for (let v = 0; v < h; v += TILE) {
        for (let u = 0; u < w; u += TILE) {
          const [tw, th] = [Math.min(TILE, w - u), Math.min(TILE, h - v)];
          renderer.setSize(tw, th, false);
          flat.projectionMatrix.makeOrthographic(x0 + u * cell, x0 + (u + tw) * cell, y1 - v * cell, y1 - (v + th) * cell, 0.1, top + 50);
          flat.projectionMatrixInverse.copy(flat.projectionMatrix).invert();
          renderer.render(scene, flat);
          to.drawImage(canvas, 0, 0, tw, th, u, v, tw, th);
        }
      }
    } finally {
      for (const m of meshes) {
        const u = m.material.uniforms;
        u.tint.value.w = m.userData.tint;
        u.over.value = m.userData.over;
        u.cap.value = null;
        u.capScale.value.set(0, 0, 0);
      }
      cap?.texture.dispose();
      looks.look.value = was;
      looks.sun.value.copy(sun);
      lines.visible = heaven.visible = true;
      renderer.setPixelRatio(ratio);
      resize();
    }
    return out;
  }

  /** La altura hasta la que se mira en cada celda, guardada en los colores de una imagen: dos bytes por celda. */
  function capOf({ w, h, cell, x0, y0, under }) {
    let [low, high] = [Infinity, -Infinity];
    for (const v of under) if (Number.isFinite(v)) (low = Math.min(low, v)), (high = Math.max(high, v));
    const step = Math.max(1e-6, (high - low) / 65000);
    const picture = document.createElement("canvas");
    picture.width = w;
    picture.height = h;
    const context = picture.getContext("2d");
    const image = context.createImageData(w, h);
    for (let i = 0; i < under.length; i += 1) {
      const n = Number.isFinite(under[i]) ? Math.round((under[i] - low) / step) : 65535;
      image.data.set([n >> 8, n & 255, 0, 255], ((h - 1 - Math.floor(i / w)) * w + (i % w)) * 4);
    }
    context.putImageData(image, 0, 0);
    const texture = new CanvasTexture(picture);
    texture.flipY = false;
    texture.generateMipmaps = false;
    texture.minFilter = texture.magFilter = NEAREST;
    // Lo que no tiene límite queda por encima de todo.
    return { texture, step, low, box: { x: x0, y: y0, z: w * cell, w: h * cell } };
  }

  function heightAt(x, y) {
    const { grid, z } = model;
    const u = Math.min(grid.w - 1, Math.max(0, Math.floor((x - grid.x0) / grid.cell)));
    const v = Math.min(grid.h - 1, Math.max(0, Math.floor((y - grid.y0) / grid.cell)));
    const q = z[v * grid.w + u];
    return Number.isFinite(q) ? q : 0;
  }

  /** Una línea cerrada sobre el modelo, en metros. */
  function ring(points, color, width) {
    const path = [];
    points.forEach(([x, y], i) => {
      const [u, v] = points[(i + 1) % points.length];
      const n = Math.max(1, Math.ceil(Math.hypot(u - x, v - y) / 0.5));
      for (let k = 0; k < n; k += 1) path.push([x + ((u - x) * k) / n, y + ((v - y) * k) / n]);
    });
    // Por el suelo y sin saltos: la altura del medio entre las vecinas, sin contar lo que cae fuera del modelo.
    const around = (values, i, reach) => Array.from({ length: 2 * reach + 1 }, (_, k) => values[(i + k - reach + values.length * reach) % values.length]);
    const raw = path.map(([x, y]) => heightAt(x, y));
    const middle = raw.map((_, i) => {
      const near = around(raw, i, 8).filter((v) => v > 0).sort((a, b) => a - b);
      return near.length ? near[near.length >> 1] : 0;
    });
    const line3 = path.map(([x, y], i) => [x, y, around(middle, i, 4).reduce((s, v) => s + v, 0) / 9 + 0.15]);
    loop(line3, color, width);
  }

  /** Una línea cerrada que pasa por estos puntos, [x, y, z] en metros, o solo los lados que diga `only(i)`. */
  function loop(points, color, width, only = () => true) {
    segments(points.flatMap((q, i) => (only(i) ? [...q, ...points[(i + 1) % points.length]] : [])), color, width);
  }

  function segments(list, color, width) {
    if (!list.length) return;
    const geometry = new LineSegmentsGeometry();
    geometry.setPositions(list);
    const material = new LineMaterial({ color, linewidth: width, depthTest: false, transparent: true });
    material.resolution = new Vector2(box.clientWidth, box.clientHeight);
    const line = new LineSegments2(geometry, material);
    line.frustumCulled = false;
    lines.add(line);
    draw();
  }

  /** Muchas líneas del mismo color de una vez: [{ points: [[x, y, z], ...], closed }]. */
  function strokes(paths, color, width) {
    const list = [];
    for (const { points, closed } of paths) points.forEach((q, i) => (closed || i + 1 < points.length) && list.push(...q, ...points[(i + 1) % points.length]));
    segments(list, color, width);
  }

  /** `area`: el pedazo que se quiere llenar, [x0, y0, x1, y1]; sin él, el modelo entero. */
  function fit(tilt, area = null) {
    const [x0, y0, x1, y1] = area ?? [-model.size[0] / 2, -model.size[1] / 2, model.size[0] / 2, model.size[1] / 2];
    const [w, h, up] = [x1 - x0, y1 - y0, model.size[2]];
    const [mx, my] = [(x0 + x1) / 2, (y0 + y1) / 2];
    const target = new Vector3(mx, my, up * 0.3);
    const half = Math.tan((camera.fov * Math.PI) / 360);
    const away = Math.max(h / 2 / half, w / 2 / half / camera.aspect) * 1.12 + up * 0.7;
    controls.target.copy(target);
    camera.position.set(mx, my - Math.sin(tilt) * away, target.z + Math.cos(tilt) * away);
    camera.near = Math.max(0.2, away / 200);
    camera.far = away * 12;
    camera.updateProjectionMatrix();
    controls.update();
    draw();
  }
  const fromAbove = (area) => fit(0.0001, area);
  const fromSide = (area) => fit(0.95, area);

  /** Dónde cae en la pantalla un punto del modelo. */
  function project(x, y, z) {
    const p = new Vector3(x, y, z).project(camera);
    return p.z < 1 ? [((p.x + 1) / 2) * box.clientWidth, ((1 - p.y) / 2) * box.clientHeight] : null;
  }

  /** Lo que se ve ahora, como imagen. */
  function snapshot() {
    if (stale) lookFromSun();
    renderer.render(scene, camera);
    const copy = document.createElement("canvas");
    copy.width = canvas.width;
    copy.height = canvas.height;
    copy.getContext("2d").drawImage(canvas, 0, 0);
    return copy;
  }

  return { show, paint, tint, setLook, setSun, facing, clear: clear3d, drape, lay, ortho, ring, loop, strokes, clearLines: () => (lines.clear(), draw()), fromAbove, fromSide, project, heightAt, snapshot, resize };
}
