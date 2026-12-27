// El modelo en 3D: se gira con el ratón o el dedo, se marcan los techos encima y se tiñe cada objeto que da sombra.
import {
  WebGLRenderer, Scene, PerspectiveCamera, Group, Mesh, BufferGeometry, BufferAttribute, ShaderMaterial, CanvasTexture, Color,
  Vector2, Vector3, LinearMipmapLinearFilter, DoubleSide, OrbitControls, LineSegments2, LineSegmentsGeometry, LineMaterial,
} from "./vendor/three-lite.js?v=188";

const VERTEX = `
varying vec2 at;
varying vec2 where;
uniform vec4 box;
void main() {
  at = uv;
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
void main() {
  vec3 c = textured > 0.5 ? texture2D(map, vec2(at.x, at.y)).rgb : vec3(0.72);
  vec4 o = texture2D(over, where);
  c = mix(c, o.rgb, o.a);
  c = mix(c, tint.rgb, tint.a);
  gl_FragColor = vec4(c, 1.0);
}`;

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
  scene.add(world, lines);
  const overlay = document.createElement("canvas");
  let overTexture = null;
  let model = null;
  let textures = [];
  let shared = [];
  let meshes = [];
  let frame = 0;

  const draw = () => {
    if (!frame) {
      frame = requestAnimationFrame(() => {
        frame = 0;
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
    for (const l of lines.children) l.material.resolution = new Vector2(w, h);
    draw();
  };
  new ResizeObserver(resize).observe(box);

  // Un toque escoge; arrastrar mueve.
  let down = null;
  canvas.addEventListener("pointerdown", (e) => (down = [e.clientX, e.clientY]));
  canvas.addEventListener("pointerup", (e) => {
    if (!down || !model || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 5) return;
    const at = locate(e.clientX, e.clientY);
    if (at) onPick(at);
  });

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

  async function show(next) {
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
    overlay.width = next.grid.w;
    overlay.height = next.grid.h;
    overTexture = new CanvasTexture(overlay);
    const position = new BufferAttribute(next.position, 3);
    const uv = new BufferAttribute(next.uv, 2);
    shared = next.parts.map((p) => ({ position, uv, part: p }));
    paint(null, []);
    fromAbove();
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
    tint(true);
  }

  function tint(on, only = null) {
    for (const m of meshes) m.material.uniforms.tint.value.w = m.userData.id && on ? (only === null || only === m.userData.id ? 0.55 : 0.15) : 0;
    draw();
  }

  /** `color(celda)` → [r, g, b, a] de 0 a 255, o null. */
  function drape(color) {
    const { w, h } = model.grid;
    const context = overlay.getContext("2d");
    const image = context.createImageData(w, h);
    for (let i = 0; i < w * h; i += 1) {
      const c = color(i);
      if (c) image.data.set(c, ((h - 1 - Math.floor(i / w)) * w + (i % w)) * 4);
    }
    context.putImageData(image, 0, 0);
    overTexture.needsUpdate = true;
    draw();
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
    const list = points.flatMap((q, i) => (only(i) ? [...q, ...points[(i + 1) % points.length]] : []));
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

  function fit(tilt) {
    const [w, h, up] = model.size;
    const target = new Vector3(0, 0, up * 0.3);
    const half = Math.tan((camera.fov * Math.PI) / 360);
    const away = Math.max(h / 2 / half, w / 2 / half / camera.aspect) * 1.12 + up * 0.7;
    controls.target.copy(target);
    camera.position.set(0, -Math.sin(tilt) * away, target.z + Math.cos(tilt) * away);
    camera.near = Math.max(0.2, away / 200);
    camera.far = away * 12;
    camera.updateProjectionMatrix();
    controls.update();
    draw();
  }
  const fromAbove = () => fit(0.0001);
  const fromSide = () => fit(0.95);

  /** Dónde cae en la pantalla un punto del modelo. */
  function project(x, y, z) {
    const p = new Vector3(x, y, z).project(camera);
    return p.z < 1 ? [((p.x + 1) / 2) * box.clientWidth, ((1 - p.y) / 2) * box.clientHeight] : null;
  }

  /** Lo que se ve ahora, como imagen. */
  function snapshot() {
    renderer.render(scene, camera);
    const copy = document.createElement("canvas");
    copy.width = canvas.width;
    copy.height = canvas.height;
    copy.getContext("2d").drawImage(canvas, 0, 0);
    return copy;
  }

  return { show, paint, tint, drape, ring, loop, clearLines: () => (lines.clear(), draw()), fromAbove, fromSide, project, heightAt, snapshot, resize };
}
