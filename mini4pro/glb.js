// Lee y escribe modelos GLB (glTF 2.0 binario), como los que exporta Metashape. Solo lo que hace falta para el techo y la
// sombra: triángulos, coordenadas de textura y las imágenes tal como vienen, sin volver a comprimirlas.

const JSON_CHUNK = 0x4e4f534a;
const BIN_CHUNK = 0x004e4942;
const ARRAYS = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
const SIZES = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };

export function readGlb(buffer) {
  const view = new DataView(buffer);
  if (buffer.byteLength < 20 || view.getUint32(0, true) !== 0x46546c67) throw new Error("Ese archivo no es un GLB. En Metashape: Exportar modelo > Binary glTF (*.glb).");
  let json = null;
  let bin = null;
  for (let at = 12; at + 8 <= buffer.byteLength; ) {
    const length = view.getUint32(at, true);
    const type = view.getUint32(at + 4, true);
    if (type === JSON_CHUNK) json = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, at + 8, length)));
    if (type === BIN_CHUNK && !bin) bin = new Uint8Array(buffer, at + 8, Math.min(length, buffer.byteLength - at - 8));
    at += 8 + length;
  }
  if (!json || !bin) throw new Error("El GLB está incompleto.");
  const packed = (json.extensionsRequired || []).find((e) => /draco|meshopt|quantization|basisu/i.test(e));
  if (packed) throw new Error("El GLB está comprimido (" + packed + "). Expórtalo sin compresión.");
  return { json, bin };
}

/** Un accessor como arreglo seguido, aunque en el archivo venga con huecos (byteStride). */
export function readAccessor({ json, bin }, index) {
  const a = json.accessors[index];
  const Type = ARRAYS[a.componentType];
  const n = SIZES[a.type];
  if (!Type || !n || a.bufferView === undefined) throw new Error("El GLB trae datos que esta página no sabe leer.");
  const v = json.bufferViews[a.bufferView];
  const start = bin.byteOffset + (v.byteOffset || 0) + (a.byteOffset || 0);
  const tight = n * Type.BYTES_PER_ELEMENT;
  const stride = v.byteStride || tight;
  if (stride === tight) return new Type(bin.buffer.slice(start, start + a.count * tight));
  const out = new Uint8Array(a.count * tight);
  const from = new Uint8Array(bin.buffer);
  for (let i = 0; i < a.count; i += 1) out.set(from.subarray(start + i * stride, start + i * stride + tight), i * tight);
  return new Type(out.buffer);
}

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

function multiply(a, b) {
  const out = new Array(16).fill(0);
  for (let c = 0; c < 4; c += 1) for (let r = 0; r < 4; r += 1) for (let k = 0; k < 4; k += 1) out[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
  return out;
}

function nodeMatrix(node) {
  if (node.matrix) return node.matrix;
  const [x, y, z, w] = node.rotation || [0, 0, 0, 1];
  const [a, b, c] = node.scale || [1, 1, 1];
  const [tx, ty, tz] = node.translation || [0, 0, 0];
  return [
    (1 - 2 * (y * y + z * z)) * a, 2 * (x * y + z * w) * a, 2 * (x * z - y * w) * a, 0,
    2 * (x * y - z * w) * b, (1 - 2 * (x * x + z * z)) * b, 2 * (y * z + x * w) * b, 0,
    2 * (x * z + y * w) * c, 2 * (y * z - x * w) * c, (1 - 2 * (x * x + y * y)) * c, 0,
    tx, ty, tz, 1,
  ];
}

/** El objeto con los tubos del techo, que va aparte de la malla: así el techo queda plano, y no se toman por una loma. */
export const TUBES = "Tubos";
/** El de los cables, que van por el aire: no son parte del terreno ni de ningún techo. */
export const WIRES = "Cables";

/**
 * Todos los triángulos en un solo marco: x al este, y al norte, z hacia arriba, en metros desde `origin`.
 * En el GLB de Metashape el norte es -Z y arriba es +Y. `pipes` y `wires`: los tubos del techo y los cables, si el modelo los trae (ver `writeGlb`).
 */
export function readModel(buffer) {
  const glb = readGlb(buffer);
  const { json } = glb;
  const parts = [];
  const walk = (i, parent) => {
    const node = json.nodes[i];
    const m = multiply(parent, nodeMatrix(node));
    if (node.mesh !== undefined) {
      for (const p of json.meshes[node.mesh].primitives) {
        if (p.mode !== undefined && p.mode !== 4) continue;
        const local = readAccessor(glb, p.attributes.POSITION);
        const count = local.length / 3;
        const index = p.indices === undefined ? Uint32Array.from({ length: count }, (_, k) => k) : Uint32Array.from(readAccessor(glb, p.indices));
        const uv = p.attributes.TEXCOORD_0 === undefined ? null : readAccessor(glb, p.attributes.TEXCOORD_0);
        const material = json.materials?.[p.material];
        const texture = material?.pbrMetallicRoughness?.baseColorTexture ?? material?.emissiveTexture;
        const image = texture ? (json.textures[texture.index].source ?? null) : null;
        const { name } = json.meshes[node.mesh];
        const tube = name === TUBES || name === WIRES ? name : "";
        parts.push({ local, m, index, uv: uv instanceof Float32Array ? uv : null, material: p.material ?? null, image, tube });
      }
    }
    for (const c of node.children || []) walk(c, m);
  };
  for (const i of json.scenes?.[json.scene || 0]?.nodes ?? json.nodes.map((_, k) => k)) walk(i, IDENTITY);
  parts.sort((a, b) => Boolean(a.tube) - Boolean(b.tube));
  const vertices = parts.reduce((s, p) => s + p.local.length / 3, 0);
  const triangles = parts.reduce((s, p) => s + Math.floor(p.index.length / 3), 0);
  if (!triangles) throw new Error("El GLB no tiene triángulos: es una nube de puntos o está vacío. Hace falta una malla.");
  const world = new Float64Array(vertices * 3);
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  let v = 0;
  for (const p of parts) {
    p.firstVertex = v;
    const { m, local } = p;
    for (let k = 0; k < local.length; k += 3, v += 1) {
      const [x, y, z] = [local[k], local[k + 1], local[k + 2]];
      const q = [m[0] * x + m[4] * y + m[8] * z + m[12], -(m[2] * x + m[6] * y + m[10] * z + m[14]), m[1] * x + m[5] * y + m[9] * z + m[13]];
      for (let c = 0; c < 3; c += 1) {
        world[v * 3 + c] = q[c];
        if (q[c] < lo[c]) lo[c] = q[c];
        if (q[c] > hi[c]) hi[c] = q[c];
      }
    }
  }
  const origin = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, lo[2]];
  const position = new Float32Array(vertices * 3);
  for (let i = 0; i < world.length; i += 1) position[i] = world[i] - origin[i % 3];
  const index = new Uint32Array(triangles * 3);
  const uv = new Float32Array(vertices * 2);
  let t = 0;
  for (const p of parts) {
    p.firstTriangle = t;
    p.triangles = Math.floor(p.index.length / 3);
    for (let k = 0; k < p.triangles * 3; k += 1) index[t * 3 + k] = p.index[k] + p.firstVertex;
    if (p.uv) uv.set(p.uv, p.firstVertex * 2);
    t += p.triangles;
    delete p.local;
    delete p.index;
  }
  const size = [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]];
  const extras = json.scenes?.[json.scene || 0]?.extras;
  const [pipes, wires] = [extras?.pipes, extras?.wires].map((list) => (list ?? []).map((one) => ({ ...one, points: one.points.map((q) => q.map((c, k) => c - origin[k])) })));
  return { glb, parts: parts.map(({ uv: u, m, ...p }) => ({ ...p, textured: Boolean(u) && p.image !== null })), position, index, uv, origin, size, vertices, triangles, pipes, wires };
}

/** El modelo sin los tubos ni los cables (sus vértices se quedan, pero ningún triángulo los usa), y ellos aparte, para `rejoined`. */
export function withoutTubes(model) {
  const { parts, index } = model;
  const k = parts.findIndex((p) => p.tube);
  if (k < 0) return { bare: model, tubes: null };
  const triangles = parts[k].firstTriangle;
  const corners = ({ firstTriangle, triangles: n }) => index.subarray(firstTriangle * 3, (firstTriangle + n) * 3);
  return { bare: { ...model, parts: parts.slice(0, k), index: index.subarray(0, triangles * 3), triangles }, tubes: parts.slice(k).map((part) => ({ part, corners: corners(part) })) };
}

/** El modelo de `withoutTubes`, aunque ya haya cambiado, con sus tubos y cables de vuelta: {model, groups}, lo que se le añade a los de `writeGlb`. */
export function rejoined(model, tubes) {
  if (!tubes) return { model, groups: [] };
  const n = model.parts.length;
  return { model: { ...model, parts: [...model.parts, ...tubes.map((t) => t.part)] }, groups: tubes.map((t, i) => ({ name: t.part.tube, corners: [[n + i, t.corners]] })) };
}

/** Los bytes de una imagen del GLB, para abrirla con createImageBitmap. */
export function imageBlob({ json, bin }, i) {
  const image = json.images[i];
  if (image.bufferView === undefined) throw new Error("El GLB trae la textura en un archivo aparte. Expórtalo con la textura adentro.");
  const v = json.bufferViews[image.bufferView];
  return new Blob([bin.slice(v.byteOffset || 0, (v.byteOffset || 0) + v.byteLength)], { type: image.mimeType || "image/jpeg" });
}

/**
 * Escribe un GLB con una malla por objeto. Cada una lleva sus propios vértices: Solar Designer mide la caja de cada malla
 * con todos los suyos. `groups`: [{ name, triangles: Uint32Array de números de triángulo }]. `extra` cambia los índices de un
 * grupo ya reducido: { index: Uint32Array de vértices, part }.
 *
 * Los tubos del techo (`model.pipes`) van en `extras.pipes` de la escena: [{points: [[este, norte, alto], ...], diameter, clearance, length}],
 * en metros y en las coordenadas del modelo. Los puntos son del techo justo debajo del eje; `clearance`, lo que queda libre debajo del tubo.
 * Los cables (`model.wires`), en `extras.wires`: [{points, diameter, length}], con puntos del eje a lo largo, igual de separados vistos desde arriba.
 */
export function writeGlb(model, groups) {
  const { glb, parts, position, index, uv, origin } = model;
  const chunks = [];
  const views = [];
  const accessors = [];
  const meshes = [];
  const nodes = [];
  let size = 0;
  const put = (bytes, target) => {
    const pad = (4 - (size % 4)) % 4;
    if (pad) chunks.push(new Uint8Array(pad));
    size += pad;
    views.push({ buffer: 0, byteOffset: size, byteLength: bytes.byteLength, ...(target ? { target } : {}) });
    chunks.push(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength));
    size += bytes.byteLength;
    return views.length - 1;
  };
  const used = [...new Set(parts.filter((p) => p.textured).map((p) => p.image))];
  const images = used.map((i) => {
    const v = glb.json.bufferViews[glb.json.images[i].bufferView];
    return { bufferView: put(glb.bin.subarray(v.byteOffset || 0, (v.byteOffset || 0) + v.byteLength)), mimeType: glb.json.images[i].mimeType || "image/jpeg" };
  });
  const materials = [
    ...used.map((_, i) => ({ pbrMetallicRoughness: { baseColorTexture: { index: i }, metallicFactor: 0, roughnessFactor: 1 }, doubleSided: true })),
    { pbrMetallicRoughness: { baseColorFactor: [0.75, 0.75, 0.75, 1], metallicFactor: 0, roughnessFactor: 1 }, doubleSided: true },
  ];
  const seen = new Int32Array(position.length / 3).fill(-1);
  for (const g of groups) {
    const primitives = [];
    for (const [p, corners] of g.corners || splitByPart(parts, index, g.triangles)) {
      if (!corners.length) continue;
      const part = parts[p];
      const list = [];
      const out = new Uint32Array(corners.length);
      for (let k = 0; k < corners.length; k += 1) {
        const v = corners[k];
        if (seen[v] < 0) {
          seen[v] = list.length;
          list.push(v);
        }
        out[k] = seen[v];
      }
      const pos = new Float32Array(list.length * 3);
      const tex = new Float32Array(list.length * 2);
      const min = [Infinity, Infinity, Infinity];
      const max = [-Infinity, -Infinity, -Infinity];
      list.forEach((v, k) => {
        const q = [position[v * 3], position[v * 3 + 2], -position[v * 3 + 1]];
        for (let c = 0; c < 3; c += 1) {
          pos[k * 3 + c] = q[c];
          min[c] = Math.min(min[c], pos[k * 3 + c]);
          max[c] = Math.max(max[c], pos[k * 3 + c]);
        }
        tex[k * 2] = uv[v * 2];
        tex[k * 2 + 1] = uv[v * 2 + 1];
        seen[v] = -1;
      });
      const attributes = {};
      accessors.push({ bufferView: put(pos, 34962), componentType: 5126, count: list.length, type: "VEC3", min, max });
      attributes.POSITION = accessors.length - 1;
      if (part.textured) {
        accessors.push({ bufferView: put(tex, 34962), componentType: 5126, count: list.length, type: "VEC2" });
        attributes.TEXCOORD_0 = accessors.length - 1;
      }
      accessors.push({ bufferView: put(out, 34963), componentType: 5125, count: out.length, type: "SCALAR" });
      primitives.push({ attributes, indices: accessors.length - 1, material: part.textured ? used.indexOf(part.image) : used.length });
    }
    if (!primitives.length) continue;
    meshes.push({ name: g.name, primitives });
    nodes.push({ name: g.name, mesh: meshes.length - 1, translation: [origin[0], origin[2], -origin[1]] });
  }
  const extras = {};
  for (const key of ["pipes", "wires"]) if (model[key]?.length) extras[key] = model[key].map((one) => ({ ...one, points: one.points.map((q) => q.map((c, k) => Number((c + origin[k]).toFixed(4)))) }));
  const json = {
    asset: { version: "2.0", generator: "Mini 4 Pro · Modelo 3D" },
    scene: 0,
    scenes: [{ nodes: nodes.map((_, i) => i), ...(Object.keys(extras).length ? { extras } : {}) }],
    nodes,
    meshes,
    materials,
    ...(images.length ? { textures: images.map((_, i) => ({ source: i })), images } : {}),
    accessors,
    bufferViews: views,
    buffers: [{ byteLength: size + ((4 - (size % 4)) % 4) }],
  };
  if (size % 4) chunks.push(new Uint8Array(4 - (size % 4)));
  let text = new TextEncoder().encode(JSON.stringify(json));
  if (text.length % 4) text = new Uint8Array([...text, ...new Array(4 - (text.length % 4)).fill(32)]);
  const head = new DataView(new ArrayBuffer(20));
  const bin = json.buffers[0].byteLength;
  [0x46546c67, 2, 28 + text.length + bin, text.length, JSON_CHUNK].forEach((n, i) => head.setUint32(i * 4, n, true));
  const mid = new DataView(new ArrayBuffer(8));
  mid.setUint32(0, bin, true);
  mid.setUint32(4, BIN_CHUNK, true);
  return new Blob([head.buffer, text, mid.buffer, ...chunks], { type: "model/gltf-binary" });
}

/** Las esquinas de unos triángulos, separadas por la parte (la textura) de donde salen: [[parte, Uint32Array]]. */
export function splitByPart(parts, index, triangles) {
  return parts.map((p, i) => {
    const mine = triangles.filter((t) => t >= p.firstTriangle && t < p.firstTriangle + p.triangles);
    const corners = new Uint32Array(mine.length * 3);
    mine.forEach((t, k) => corners.set(index.subarray(t * 3, t * 3 + 3), k * 3));
    return [i, corners];
  });
}
