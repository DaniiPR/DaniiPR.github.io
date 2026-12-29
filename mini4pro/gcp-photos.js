// Lo que rodea a la lectura de los blancos (cct.js): las coordenadas medidas, los datos de cada foto
// (tamaño, posición, hacia dónde miraba), las comprobaciones, los archivos que se descargan y el tamaño
// para imprimirlos. Sin pantalla: los cálculos se prueban en Node.
// Los puntos son [latitud, longitud]; las distancias en metros; los píxeles cuentan desde la esquina
// de arriba a la izquierda (el centro del primer píxel es 0.5, 0.5), sin el giro del EXIF.
import { CODES, METASHAPE, SECTORS, codeOf, lookalike, mirrorTarget } from "./cct.js?v=20261226a";
import { CoordinateFile } from "./coordinate-file.js?v=20261227g";

const rad = (d) => (d * Math.PI) / 180;
const EARTH_RADIUS = 6371000;
/** Fotos en que debe salir un punto para ubicarlo bien. */
export const MIN_PHOTOS = 3;
export const GEOGRAPHIC = "EPSG:4326";

// ---------- Coordenadas de los blancos ----------

const plain = (text) => String(text ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();

const COLUMNS = {
  name: ["name", "nombre", "label", "punto", "point", "id", "gcp", "marker"],
  lat: ["lat", "latitude", "latitud"],
  lon: ["lon", "lng", "long", "longitude", "longitud"],
  x: ["x", "east", "easting", "este"],
  y: ["y", "north", "northing", "norte"],
  elevation: ["elevation", "elevacion", "elev", "z", "alt", "altitude", "altura", "cota", "height"],
  check: ["check", "checkpoint", "comprobacion", "comprobar"],
  target: ["target", "blanco", "numero", "codigo", "target number"],
};

const YES = new Set(["1", "true", "si", "yes", "x", "y", "s", "check", "checkpoint", "comprobacion"]);

/** El número de blanco de un nombre como «target 12», «Blanco 12» o «12»; null si no lo dice. */
export function targetFromName(name) {
  const m = /^(?:target|blanco|marker|t)?[\s_#-]*0*(\d{1,3})$/.exec(plain(name));
  const n = m ? Number(m[1]) : NaN;
  return codeOf(n) === null || !Number.isInteger(n) ? null : n;
}

/** Parte una línea de CSV, con comillas. */
function splitLine(line, separator) {
  if (separator === " ") return line.trim().split(/\s+/);
  const out = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (line[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === separator) {
      out.push(cell.trim());
      cell = "";
    } else cell += c;
  }
  out.push(cell.trim());
  return out;
}

/**
 * Las coordenadas de un archivo: las lee CoordinateFile, como en los Puntos de control de una misión, y salen en
 * latitud y longitud. Si no reconoce el sistema pero el encabezado dice este y norte, se quedan como vienen
 * (`projected`) y la persona escribe el EPSG. `near`: por dónde se tomaron las fotos. Da {points, projected,
 * problems, height}; si el archivo trae las dos alturas, `height` es la que se tomó («ellipsoid» o «sea») y cada
 * punto las tiene en `heights`.
 */
export function parsePoints(text, near = null) {
  const read = CoordinateFile.read(String(text), { near });
  if (!read.points.length || !read.system || read.ambiguous) return parseProjected(text);
  const other = read.height && CoordinateFile.read(String(text), { near, height: read.height === "sea" ? "ellipsoid" : "sea" }).points;
  return {
    points: read.points.map((p, i) => ({
      name: p.name,
      position: p.position,
      x: null,
      y: null,
      elevation: p.elevation,
      check: p.check,
      target: p.target ?? targetOfPoint(p.name),
      ...(other ? { heights: { [read.height]: p.elevation, [read.height === "sea" ? "ellipsoid" : "sea"]: other[i].elevation } } : {}),
    })),
    projected: false,
    problems: read.notes,
    height: read.height,
  };
}

/** Un nombre que solo es un número suele ser el orden en que se midió, no el blanco: 3 no es el blanco 3. */
const targetOfPoint = (name) => (/^\d+$/.test(name) ? null : targetFromName(name));

/** El este y el norte de un sistema que la app no conoce, con sus encabezados en cualquier orden. */
function parseProjected(text) {
  const lines = String(text).replace(/^\uFEFF/, "").split(/\r?\n/).filter((l) => l.trim() && !l.trim().startsWith("#"));
  if (!lines.length) throw new Error("El archivo está vacío.");
  const separator = [";", "\t", ","].find((s) => lines[0].includes(s)) ?? " ";
  const number = (value) => {
    if (value === undefined || value === "") return null;
    const v = Number(separator === "," ? value : value.replace(",", "."));
    return Number.isFinite(v) ? v : null;
  };
  const head = splitLine(lines[0], separator).map(plain);
  const at = {};
  for (const [key, names] of Object.entries(COLUMNS)) at[key] = head.findIndex((h) => names.includes(h));
  const titled = (at.lat >= 0 && at.lon >= 0) || (at.x >= 0 && at.y >= 0);
  if (!titled) {
    if (head.filter((h) => /[a-z]/.test(h)).length > 2) throw new Error("No encuentro las columnas de latitud y longitud (o este y norte).");
    Object.assign(at, { name: 0, lat: 1, lon: 2, elevation: 3, check: 4, target: 5, x: -1, y: -1 });
  }
  const projected = at.lat < 0 || at.lon < 0;
  const points = [];
  const problems = [];
  lines.slice(titled ? 1 : 0).forEach((line, i) => {
    const v = splitLine(line, separator);
    const name = (at.name >= 0 && v[at.name]) || `GCP${points.length + 1}`;
    const a = number(v[projected ? at.y : at.lat]);
    const b = number(v[projected ? at.x : at.lon]);
    if (a === null || b === null) {
      problems.push(`Línea ${i + 1 + (titled ? 1 : 0)}: sin coordenadas, se saltó.`);
      return;
    }
    if (!projected && (Math.abs(a) > 90 || Math.abs(b) > 180)) {
      throw new Error("Esas coordenadas no son latitud y longitud. Pon los encabezados «este» y «norte» y escribe el sistema (EPSG), o impórtalas en los Puntos de control de una misión, que las convierte.");
    }
    const n = at.target >= 0 ? number(v[at.target]) : null;
    if (n !== null && codeOf(n) === null) problems.push(`«${name}»: el blanco ${n} no existe (van del 1 al ${CODES.length}).`);
    points.push({
      name,
      position: projected ? null : [a, b],
      x: projected ? b : null,
      y: projected ? a : null,
      elevation: number(v[at.elevation]),
      check: YES.has(plain(v[at.check])),
      target: n !== null ? (codeOf(n) === null ? null : n) : targetOfPoint(name),
    });
  });
  if (!points.length) throw new Error("El archivo no trae puntos con coordenadas.");
  return { points, projected, problems, height: null };
}

/** Un punto leído de una misión guardada, tolerando datos raros; null si no tiene posición. */
function missionPoint(p, i) {
  if (!p || !Array.isArray(p.position) || !p.position.slice(0, 2).every(Number.isFinite)) return null;
  return {
    name: typeof p.name === "string" && p.name.trim() ? p.name.trim() : `GCP${i + 1}`,
    position: [p.position[0], p.position[1]],
    x: null,
    y: null,
    elevation: Number.isFinite(p.elevation) ? p.elevation : null,
    check: p.check === true,
    target: codeOf(p.target) === null ? null : p.target,
  };
}

/**
 * Las misiones guardadas en este navegador que tienen puntos de control (componente `gcp`), de la más
 * nueva a la más vieja: [{id, name, points}]. `saved`: el texto guardado por el planificador.
 */
export function missionsWithPoints(saved) {
  let missions;
  try {
    missions = Object.values(JSON.parse(saved)?.missions ?? {});
  } catch {
    return [];
  }
  return missions
    .map((m) => ({
      id: m?.id,
      name: m?.name || "Misión",
      updatedAt: Number(m?.updatedAt) || 0,
      points: (Array.isArray(m?.components) ? m.components : [])
        .filter((c) => c?.type === "gcp" && c.enabled !== false && Array.isArray(c.points))
        .flatMap((c) => c.points)
        .map(missionPoint)
        .filter(Boolean),
    }))
    .filter((m) => m.points.length)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .map(({ id, name, points }) => ({ id, name, points }));
}

// ---------- Datos de cada foto ----------

/** Cuánto del comienzo de una foto hace falta para sus datos. */
export const HEAD_BYTES = 256 * 1024;

/**
 * Lo que dice el comienzo de un JPEG: tamaño, giro del EXIF (1 = derecha) y en qué byte está, modelo de la cámara,
 * largo focal equivalente y el texto del XMP. null si no es un JPEG.
 */
export function jpegInfo(buffer) {
  const v = new DataView(buffer);
  if (v.byteLength < 4 || v.getUint16(0) !== 0xffd8) return null;
  const info = { width: null, height: null, orientation: 1, orientationAt: null, focal35: null, model: "", xmp: "" };
  let p = 2;
  while (p + 4 <= v.byteLength) {
    if (v.getUint8(p) !== 0xff) break;
    const marker = v.getUint8(p + 1);
    if (marker === 0xff) {
      p++;
      continue;
    }
    if (marker === 0xda || marker === 0xd9) break;
    const length = v.getUint16(p + 2);
    const start = p + 4;
    const end = Math.min(v.byteLength, p + 2 + length);
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker) && start + 5 <= v.byteLength) {
      info.height = v.getUint16(start + 1);
      info.width = v.getUint16(start + 3);
    } else if (marker === 0xe1) {
      if (start + 14 <= end && v.getUint32(start) === 0x45786966 && v.getUint16(start + 4) === 0) readExif(v, start + 6, end, info);
      else {
        const text = new TextDecoder("latin1").decode(new Uint8Array(buffer, start, Math.max(0, end - start)));
        if (text.includes("drone-dji") || text.includes("xmpmeta")) info.xmp += text;
      }
    }
    p += 2 + length;
  }
  return info;
}

function readExif(v, tiff, end, info) {
  const order = v.getUint16(tiff);
  if (order !== 0x4949 && order !== 0x4d4d) return;
  const little = order === 0x4949;
  const inside = (o, n) => tiff + o + n <= end;
  const u16 = (o) => v.getUint16(tiff + o, little);
  const u32 = (o) => v.getUint32(tiff + o, little);
  const each = (offset, use) => {
    if (!inside(offset, 2)) return;
    const n = u16(offset);
    for (let i = 0; i < n && inside(offset + 2 + i * 12, 12); i++) use(u16(offset + 2 + i * 12), offset + 2 + i * 12 + 8);
  };
  let exif = null;
  each(u32(4), (tag, at) => {
    if (tag === 0x0112) {
      const value = u16(at);
      if (value >= 1 && value <= 8) info.orientation = value;
      info.orientationAt = { byte: tiff + at, little };
    } else if (tag === 0x0110) {
      const long = u32(at - 4);
      const from = long > 4 ? u32(at) : at;
      if (long < 64 && inside(from, long)) info.model = String.fromCharCode(...new Uint8Array(v.buffer, v.byteOffset + tiff + from, long)).replace(/\0.*$/s, "").trim();
    } else if (tag === 0x8769) exif = u32(at);
  });
  if (exif !== null) {
    each(exif, (tag, at) => {
      if (tag === 0xa405) info.focal35 = u16(at) || null;
      else if (tag === 0x9003 && inside(u32(at), 19)) {
        const text = String.fromCharCode(...new Uint8Array(v.buffer, v.byteOffset + tiff + u32(at), 19));
        const when = text.match(/^(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)$/)?.slice(1).map(Number);
        if (when) info.taken = Date.UTC(when[0], when[1] - 1, ...when.slice(2)) / 1000;
      }
    });
  }
}

/** Lo mismo de un PNG, como los cuadros que se sacan de un video: solo trae el tamaño. null si no es un PNG. */
export function pngInfo(buffer) {
  const v = new DataView(buffer);
  if (v.byteLength < 24 || v.getUint32(0) !== 0x89504e47 || v.getUint32(4) !== 0x0d0a1a0a) return null;
  return { width: v.getUint32(16), height: v.getUint32(20), orientation: 1, orientationAt: null, focal35: null, xmp: "" };
}

/** Las fotos que la página sabe abrir. Las que empiezan con «._» son los datos que macOS guarda al lado. */
export const isPhoto = (name) => /\.(jpe?g|png)$/i.test(name) && !name.startsWith("._");

/** Cuánto se compara de dos archivos que parecen el mismo. */
const SAMPLE = 64 * 1024;

/**
 * Las fotos de `items` ([{file, folder}]) que no están ya en `loaded` ni dos veces en la lista: una carpeta suele traer
 * copias de sus fotos en otra de adentro. Es la misma si se llama y pesa igual y lo del medio del archivo no cambia.
 */
export async function withoutCopies(items, loaded = []) {
  const key = ({ file }) => `${file.name}|${file.size}`;
  const middle = async ({ file }) => {
    const from = Math.max(0, Math.floor((file.size - SAMPLE) / 2));
    return new Uint8Array(await file.slice(from, from + SAMPLE).arrayBuffer());
  };
  const kept = new Map();
  for (const item of loaded) kept.set(key(item), [...(kept.get(key(item)) ?? []), item]);
  const out = [];
  for (const item of items) {
    const alike = kept.get(key(item)) ?? [];
    let copy = alike.some(({ file }) => file.lastModified === item.file.lastModified);
    if (!copy && alike.length) {
      const own = await middle(item);
      for (const other of alike) copy ||= (await middle(other)).every((byte, i) => byte === own[i]);
    }
    if (copy) continue;
    kept.set(key(item), [...alike, item]);
    out.push(item);
  }
  return out;
}

/**
 * El comienzo del archivo con el giro del EXIF puesto en «derecha», para que ningún navegador gire la foto: los
 * píxeles se cuentan como los guardó la cámara, que es como los cuenta WebODM.
 */
export function unrotatedHead(buffer, info) {
  if (!info?.orientationAt || info.orientation === 1) return null;
  const copy = buffer.slice(0);
  new DataView(copy).setUint16(info.orientationAt.byte, 1, info.orientationAt.little);
  return copy;
}

/** A cuánto iba el dron al tomar la foto, [este, norte, arriba] en m/s, o null si no lo dice. DJI lo da al norte, al este y hacia abajo. */
function speedOf(xmp) {
  const [north, east, down] = ["X", "Y", "Z"].map((k) => Number(String(xmp).match(new RegExp(`Flight${k}Speed(?:\\s*=\\s*"|>)([-+\\d.]+)`))?.[1] ?? NaN));
  return Number.isFinite(north + east) ? [east, north, 0 - (down || 0)] : null;
}

/**
 * La cámara de una foto para saber qué suelo ve: {position, altitude, yaw, pitch, width, height, focal (en
 * anchos de foto), speed (a cuánto iba, o null)} o null si no se sabe dónde estaba o a qué altura. `pose`: PhotoCoverage.fromXmp.
 */
export function photoCamera(info, pose, fallbackFocal) {
  if (!pose?.position || !(pose.altitude > 1) || !info?.width || !info?.height) return null;
  const { width, height } = info;
  // El equivalente de 35 mm compara las diagonales (43.27 mm).
  const wide = info.focal35 ? info.focal35 / 43.267 / (width / Math.hypot(width, height)) : fallbackFocal;
  return { position: pose.position, altitude: pose.altitude, yaw: pose.yaw ?? 0, pitch: pose.pitch ?? -90, width, height, focal: wide * width, known: pose.yaw !== null, speed: speedOf(info.xmp) };
}

function cameraAxes({ yaw, pitch }) {
  const [sy, cy, sp, cp] = [Math.sin(rad(yaw)), Math.cos(rad(yaw)), Math.sin(rad(pitch)), Math.cos(rad(pitch))];
  // Este, norte, arriba.
  return { forward: [cp * sy, cp * cy, sp], right: [cy, -sy, 0], up: [-sp * sy, -sp * cy, cp] };
}
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** En qué píxel debería salir un punto del suelo (a la altura del despegue), o null si queda detrás. */
export function expectedPixel(camera, position) {
  const { forward, right, up } = cameraAxes(camera);
  const d = [
    rad(position[1] - camera.position[1]) * EARTH_RADIUS * Math.cos(rad(camera.position[0])),
    rad(position[0] - camera.position[0]) * EARTH_RADIUS,
    -camera.altitude,
  ];
  const depth = dot(d, forward);
  if (!(depth > 0.5)) return null;
  return [camera.width / 2 + (dot(d, right) / depth) * camera.focal, camera.height / 2 - (dot(d, up) / depth) * camera.focal];
}

/** Dónde queda en el suelo un píxel de la foto: [lat, lon], o null si mira al cielo o muy lejos. */
export function pixelGround(camera, x, y) {
  const { forward, right, up } = cameraAxes(camera);
  const a = (x - camera.width / 2) / camera.focal;
  const b = (camera.height / 2 - y) / camera.focal;
  const ray = [0, 1, 2].map((i) => forward[i] + a * right[i] + b * up[i]);
  if (!(ray[2] < -0.05)) return null;
  const k = camera.altitude / -ray[2];
  return [
    camera.position[0] + ((ray[1] * k) / EARTH_RADIUS) * (180 / Math.PI),
    camera.position[1] + ((ray[0] * k) / EARTH_RADIUS / Math.cos(rad(camera.position[0]))) * (180 / Math.PI),
  ];
}

function metersBetween(a, b) {
  const x = rad(b[1] - a[1]) * Math.cos(rad((a[0] + b[0]) / 2));
  return Math.hypot(x, rad(b[0] - a[0])) * EARTH_RADIUS;
}

/** Cómo se ven en la foto un metro al este y otro al norte de ese sitio del suelo: [dx, dy, dx, dy] en píxeles, o null si no se ve. */
function groundAxes(camera, [lat, lon]) {
  // Diez centímetros al este y diez al norte.
  const step = (0.1 / EARTH_RADIUS) * (180 / Math.PI);
  const [at, east, north] = [[lat, lon], [lat, lon + step / Math.cos(rad(lat))], [lat + step, lon]].map((p) => expectedPixel(camera, p));
  return at && east && north && [east[0] - at[0], east[1] - at[1], north[0] - at[0], north[1] - at[1]].map((v) => 10 * v);
}

/** Cuántos píxeles mide en la foto un metro del suelo en ese sitio (entre lo largo y lo ancho), o null si no se ve. */
function pixelsPerMeter(camera, position) {
  const m = groundAxes(camera, position);
  return m && Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
}

const median = (list) => {
  const s = [...list].sort((a, b) => a - b);
  return s.length % 2 ? s[s.length >> 1] : (s[(s.length >> 1) - 1] + s[s.length >> 1]) / 2;
};

// ---------- Comprobaciones ----------

/** El GPS del dron, la altura sobre el terreno y la inclinación no son exactos: hasta aquí es normal (m). */
const tolerance = (camera) => Math.max(20, 0.4 * camera.altitude);
/** Entre fotos de un mismo vuelo se equivoca mucho menos: hasta aquí es el mismo sitio (m). */
const sameSpot = (camera) => Math.max(5, 0.35 * camera.altitude);
/** Entre blancos iguales, lo que cambia el tamaño del círculo por la altura del terreno (en logaritmo: un 15 %). */
const SAME_SIZE = 0.15;

/** El diámetro del círculo central de una lectura en el suelo (m), o null si no se sabe. */
function dotOnGround(reading, camera) {
  if (!reading.center || !camera?.known) return null;
  const ground = pixelGround(camera, reading.x, reading.y);
  const scale = ground && pixelsPerMeter(camera, ground);
  return scale ? (2 * Math.sqrt(reading.center.a * reading.center.b)) / scale : null;
}

/** El diámetro del círculo de los blancos de este trabajo en el suelo (m): todos son iguales. null con menos de 3 lecturas. */
export function dotSize(readings, cameras) {
  const sizes = readings.map((r) => dotOnGround(r, cameras.get(r.photo))).filter(Boolean);
  return sizes.length >= 3 ? median(sizes) : null;
}

/**
 * Junta las lecturas del mismo número que están en el mismo sitio del suelo y miden lo mismo: son el mismo objeto, y
 * basta con mirar una. Da los grupos, cada uno con la que se ve más grande primero. Las de una foto que no se sabe
 * dónde se tomó quedan solas.
 */
export function sameObject(readings, cameras) {
  const width = (r) => r.center?.a ?? 0;
  const groups = [];
  for (const r of [...readings].sort((a, b) => width(b) - width(a))) {
    const camera = cameras.get(r.photo);
    const spot = { target: r.target, ground: camera?.known ? pixelGround(camera, r.x, r.y) : null, dot: dotOnGround(r, camera) };
    const group =
      spot.ground &&
      groups.find(
        (g) =>
          g.target === spot.target &&
          g.ground &&
          metersBetween(g.ground, spot.ground) < sameSpot(camera) &&
          (!g.dot || !spot.dot || Math.abs(Math.log(g.dot / spot.dot)) < 0.35),
      );
    if (group) group.readings.push(r);
    else groups.push({ ...spot, readings: [r] });
  }
  return groups.map((g) => g.readings);
}

/** Con esta confianza una lectura se usa sin preguntar. */
export const SURE = 0.9;
/** Con menos que esta se descarta, también sin preguntar. */
const UNLIKELY = 0.15;
/** La evidencia (ver cct.js) con la que una lectura convence solo por cómo se ve. */
const CLEAR = 3;
/** Lo que recupera un número fácil de imitar si es de los que se usan. */
const EXPECTED = 3;
/**
 * Lo que suma caer cerca de su sitio. Es poco porque dice poco: con el GPS y la brújula del dron ese «cerca» es un círculo
 * que ocupa como la quinta parte de la foto, y una mancha también puede caer ahí.
 */
const NEARBY = 1.5;

/** Lo que aplastaría a un círculo del suelo para verse como el de la lectura: 0 si es justo como lo ve la cámara. */
function squash(reading, camera) {
  const ground = reading.center && camera?.known && pixelGround(camera, reading.x, reading.y);
  const m = ground && groundAxes(camera, ground);
  if (!m) return null;
  // Las dos elipses como matrices; lo que hay de una a otra sale de los valores propios de su cociente.
  const [p, q, r] = [m[0] * m[0] + m[2] * m[2], m[0] * m[1] + m[2] * m[3], m[1] * m[1] + m[3] * m[3]];
  const { a, b, angle } = reading.center;
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  const [x, y, z] = [a * a * c * c + b * b * s * s, (a * a - b * b) * c * s, a * a * s * s + b * b * c * c];
  const half = (r * x - 2 * q * y + p * z) / 2;
  const det = (p * r - q * q) * (x * z - y * y);
  if (!(det > 0)) return null;
  return Math.acosh(Math.max(1, half / Math.sqrt(det)));
}

const byHand = (r) => r.confirmed || r.evidence === undefined;

/** Dónde queda en el suelo cada lectura: un Map de id a [lat, lon], sin las que no se sabe. */
function groundOf(readings, cameras, twins = new Set()) {
  const grounds = new Map();
  for (const r of readings) {
    const camera = cameras.get(r.photo);
    const ground = camera?.known && !twins.has(r.photo) ? pixelGround(camera, r.x, r.y) : null;
    if (ground) grounds.set(r.id, ground);
  }
  return grounds;
}

/**
 * Dónde sale cada blanco según las fotos: el medio de sus lecturas, si la mayoría cae junta. Un Map de número a
 * {ground, photos (cuántas lo dicen)}.
 */
function seenSpots(readings, grounds, cameras) {
  const all = new Map();
  for (const r of readings) if (grounds.has(r.id)) all.set(r.target, [...(all.get(r.target) ?? []), { ground: grounds.get(r.id), limit: sameSpot(cameras.get(r.photo)) }]);
  const spots = new Map();
  for (const [target, list] of all) {
    const middle = [median(list.map((o) => o.ground[0])), median(list.map((o) => o.ground[1]))];
    const near = list.filter((o) => metersBetween(o.ground, middle) < o.limit).length;
    if (near >= 2 && near > list.length / 2) spots.set(target, { ground: middle, photos: near });
  }
  return spots;
}

/** Si las fotos ponen un blanco lejos de donde dicen sus coordenadas: con 3 o más de acuerdo, lo que está mal es la lista. */
const contradicts = (seen, measured, camera) => Boolean(camera && measured && seen?.photos >= 3 && metersBetween(seen.ground, measured) > tolerance(camera));

/**
 * Qué tan segura es cada lectura, de 0 a 1: un Map de id a confianza. A lo que dice la foto (`evidence`, de cct.js) le
 * suma lo que se sabe del trabajo:
 * - si se usan pocos números, es difícil que una mancha salga justo con uno de ellos;
 * - si el círculo se ve como uno acostado en el suelo, según hacia dónde miraba la cámara;
 * - si mide lo mismo que los demás blancos;
 * - si está donde sus coordenadas, o donde sale en las otras fotos.
 * Los números que otra cosa puede imitar (ver lookalike) empiezan con menos evidencia, y recuperan parte si se usan. Los
 * pesos no pasan de lo que cada cosa puede fallar: el GPS se corre, el techo está más alto y el papel, inclinado. El sitio
 * pesa poco a favor (ver NEARBY), y nunca descarta sin preguntar algo que se ve claro.
 * `numbers`: los que se usan, o null si pueden ser todos. Las que se pusieron o confirmaron a mano valen 1.
 */
export function weighReadings(points, readings, cameras, numbers = null) {
  const known = pointsByTarget(points);
  const used = usedTargets(points, numbers);
  const rare = used.length ? Math.log(CODES.length / used.length) : 0;
  const easy = (r) => lookalike(codeOf(r.target));
  const dot = dotSize(readings.filter((r) => byHand(r) || (r.evidence >= CLEAR && !easy(r) && (!numbers || numbers.includes(r.target)))), cameras);
  const grounds = groundOf(readings, cameras);

  const weigh = (r, spots) => {
    const camera = cameras.get(r.photo);
    const by = (sum) => 1 / (1 + Math.exp(-sum));
    let sum = r.evidence;
    if (used.includes(r.target)) sum += easy(r) ? Math.min(rare, EXPECTED) : rare;
    const flat = squash(r, camera);
    if (flat !== null) sum += Math.max(-8, 1 - 40 * flat ** 2);
    const size = dot && dotOnGround(r, camera);
    if (size) sum += Math.max(-4, 1.5 - 12 * Math.log(size / dot) ** 2);
    const [measured, seen] = [known.get(r.target)?.position, spots.get(r.target)];
    const place = measured && !contradicts(seen, measured, camera) ? measured : seen?.ground;
    if (grounds.has(r.id) && place) {
      const off = metersBetween(grounds.get(r.id), place);
      if (off < sameSpot(camera)) sum += NEARBY;
      else if (off > tolerance(camera)) return Math.max(by(sum - 6), by(sum) >= SURE ? UNLIKELY : 0);
    }
    return by(sum);
  };
  const weighAll = (spots) => new Map(readings.map((r) => [r.id, byHand(r) ? 1 : weigh(r, spots)]));
  // Primero cada una por su cuenta, y después con el sitio donde salen las que convencen.
  const alone = weighAll(new Map());
  return weighAll(seenSpots(readings.filter((r) => alone.get(r.id) >= SURE), grounds, cameras));
}

/** Los números que se esperan: los escritos o, si las coordenadas traen el de todos los puntos, esos. [] si pueden ser todos. */
function usedTargets(points, numbers) {
  return numbers ?? (points.length && points.every((p) => p.target !== null) ? points.map((p) => p.target) : []);
}

/**
 * Revisa cada lectura. `readings`: [{id, photo, target, x, y, ring, center, evidence, confirmed}] (`photo` es el nombre
 * del archivo); `cameras`: Map de nombre a photoCamera; `twins`: los nombres que tienen dos fotos distintas; `numbers`:
 * los números que se usan, o null; `confidence`: lo de weighReadings.
 * Da un Map de id a por qué no se usa, o null si está bien:
 * - «gemelas»: hay otra foto con el mismo nombre y no se sabría de cuál es;
 * - «descartado»: casi seguro es otra cosa;
 * - «otro»: se lee bien, pero no es de los números que se usan;
 * - «dudoso»: puede ser, pero no convence;
 * - «repetido»: el mismo número dos veces en una foto;
 * - «dibujo»: su anillo tiene otras medidas que los demás, y no está donde sale ese blanco;
 * - «lejos»: sale donde no puede estar ese blanco;
 * - «alineadas»: lo pone la página, no esta función: con las fotos alineadas, las demás lo ponen en otro sitio;
 * - «no coincide»: las fotos lo ponen siempre en el mismo sitio, lejos de sus coordenadas: lo que está mal es la lista;
 * - «común»: es de los números que una tapa, una rejilla o una rueda pueden imitar (ver lookalike), y no hay nada que
 *   diga que es un blanco: ni se espera ese número, ni mide lo que los demás, ni se confirmó en otra foto;
 * - «dos puntos»: dos puntos medidos tienen ese número;
 * - «sin coordenadas»: ningún punto lo tiene.
 * Las que se confirmaron, movieron o pusieron a mano no se dudan por lejos, por común ni por dibujo, y valen para las
 * demás fotos del mismo objeto.
 */
export function judgeReadings(points, all, cameras, twins = new Set(), { numbers = null, confidence = weighReadings(points, all, cameras, numbers) } = {}) {
  const byTarget = pointsByTarget(points);
  const twice = new Set(repeatedTargets(points));
  const used = new Set(usedTargets(points, numbers));
  const result = new Map();
  const sure = (r) => confidence.get(r.id) >= SURE;
  const same = (r) => `${r.photo}\n${r.target}`;
  const count = new Map();
  for (const r of all) if (sure(r)) count.set(same(r), (count.get(same(r)) || 0) + 1);
  // Lo que no puede ser no cuenta para nada más. Tampoco lo dudoso, si ese blanco ya se leyó en la misma foto.
  const readings = [];
  for (const r of all) {
    if (numbers && !byHand(r) && !numbers.includes(r.target)) result.set(r.id, sure(r) ? "otro" : "descartado");
    else if (confidence.get(r.id) < UNLIKELY || (!sure(r) && count.has(same(r)))) result.set(r.id, "descartado");
    else readings.push(r);
  }
  const grounds = groundOf(readings, cameras, twins);
  const spots = seenSpots(readings.filter(sure), grounds, cameras);
  // Con mirar un blanco en una foto basta: en las demás es el mismo objeto.
  const objects = sameObject(readings, cameras);
  const vouched = new Set(objects.filter((g) => g.some((r) => r.confirmed)).flatMap((g) => g.map((r) => r.id)));
  // Todos los blancos salen de la misma impresora: las medidas de su anillo deben ser iguales.
  const rings = readings.filter((r) => r.ring).map((r) => r.ring[0]);
  const ring = rings.length >= 5 ? median(rings) : null;
  // Y su círculo también: una tapa que imita el dibujo no mide justo lo que ellos.
  const dot = dotSize(readings.filter((r) => sure(r) && !lookalike(codeOf(r.target))), cameras);
  const fitting = new Set();
  for (const g of dot === null ? [] : objects) {
    const sizes = g.map((r) => dotOnGround(r, cameras.get(r.photo))).filter(Boolean);
    if (sizes.length && Math.abs(Math.log(median(sizes) / dot)) < SAME_SIZE) for (const r of g) fitting.add(r.id);
  }

  /** Si está donde debe: «casa», «lejos», «no coincide» o null si no se sabe. */
  const whereabouts = (r) => {
    const ground = grounds.get(r.id);
    if (!ground) return null;
    const camera = cameras.get(r.photo);
    const [measured, seen] = [byTarget.get(r.target)?.position, spots.get(r.target)];
    const off = (place) => metersBetween(ground, place);
    if (measured) {
      if (off(measured) <= tolerance(camera)) return off(measured) < sameSpot(camera) ? "casa" : null;
      return contradicts(seen, measured, camera) && off(seen.ground) < sameSpot(camera) ? "no coincide" : "lejos";
    }
    if (seen) return off(seen.ground) < sameSpot(camera) ? "casa" : off(seen.ground) > tolerance(camera) ? "lejos" : null;
    return null;
  };
  for (const r of readings) {
    let problem = null;
    const where = whereabouts(r);
    const placed = grounds.has(r.id) && byTarget.get(r.target)?.position;
    if (twins.has(r.photo)) problem = "gemelas";
    else if (count.get(same(r)) > 1) problem = "repetido";
    else if (!vouched.has(r.id) && !r.confirmed) {
      if (where === "lejos" || where === "no coincide") problem = where;
      else if (ring !== null && r.ring && Math.abs(r.ring[0] - ring) > 0.3 && where !== "casa") problem = "dibujo";
      else if (!placed && !used.has(r.target) && lookalike(codeOf(r.target)) && !fitting.has(r.id)) problem = "común";
    }
    if (!problem && !vouched.has(r.id) && !sure(r)) problem = "dudoso";
    if (!problem && twice.has(r.target)) problem = "dos puntos";
    if (!problem && !byTarget.has(r.target)) problem = "sin coordenadas";
    result.set(r.id, problem);
  }
  return result;
}

/** Una foto a más de esto de todas las demás es de otro sitio, y un punto a más de esto de todas las fotos, también (m). */
const SITE = 500;

/**
 * Los sitios donde se tomaron las fotos, el que tiene más primero: [{photos: Set de nombres, positions}]. Dos trabajos
 * cargados a la vez salen aparte. Las fotos sin posición no están en ninguno.
 */
export function photoSites(cameras) {
  const cells = new Map();
  let lat0 = null;
  for (const [name, { position }] of cameras) {
    lat0 ??= position[0];
    const cell = [rad(position[0]) * EARTH_RADIUS, rad(position[1]) * Math.cos(rad(lat0)) * EARTH_RADIUS].map((v) => Math.floor(v / SITE));
    const key = cell.join();
    if (!cells.has(key)) cells.set(key, { cell, photos: [] });
    cells.get(key).photos.push([name, position]);
  }
  const sites = [];
  for (const [key, first] of cells) {
    cells.delete(key);
    const photos = [];
    const queue = [first];
    // Los cuadros de 500 m que se tocan son el mismo sitio.
    while (queue.length) {
      const { cell, photos: more } = queue.pop();
      photos.push(...more);
      for (const i of [-1, 0, 1]) {
        for (const j of [-1, 0, 1]) {
          const near = `${cell[0] + i},${cell[1] + j}`;
          if (cells.has(near)) queue.push(cells.get(near));
          cells.delete(near);
        }
      }
    }
    sites.push({ photos: new Set(photos.map(([name]) => name)), positions: photos.map(([, position]) => position) });
  }
  return sites.sort((a, b) => b.photos.size - a.photos.size);
}

/** A cuántos metros queda un punto de la foto más cercana de un sitio. */
const metersTo = (site, position) => Math.min(...site.positions.map((p) => metersBetween(p, position)));

/**
 * Todo lo que se piensa de las lecturas, cada sitio por su cuenta: así las coordenadas de un trabajo no hacen dudar de las
 * fotos de otro. Da {confidence, problems, links} (ver weighReadings, judgeReadings y linkTargets; aquí también hay
 * «otro sitio»: el punto con ese número no es de donde se tomó la foto) y:
 * - `sites`: los de photoSites, con `points`: cuántos puntos caen en él;
 * - `away`: los lugares en la lista de los puntos que no caen en ningún sitio, y a cuántos metros quedan: un Map;
 * - `moved`: los números que no coinciden con sus coordenadas, y a cuántos metros salen: un Map.
 * `searching`: mientras no se miran todas las fotos no se sabe bien dónde cae cada blanco, y no se enlaza ninguno.
 */
export function judgeWork({ points, readings, cameras, twins = new Set(), numbers = null, searching = false }) {
  const sites = photoSites(cameras).map((site) => ({ ...site, points: 0 }));
  const confidence = new Map();
  const problems = new Map();
  const links = [];
  const away = new Map();
  const moved = new Map();
  const here = sites.map(() => new Set());
  points.forEach((p, i) => {
    if (!p.position || !sites.length) return;
    const meters = sites.map((site) => metersTo(site, p.position));
    const least = Math.min(...meters);
    if (least > SITE) away.set(i, least);
    else {
      here[meters.indexOf(least)].add(i);
      sites[meters.indexOf(least)].points++;
    }
  });
  const judge = (list, has) => {
    // Un punto de otro sitio dice qué número se usa, pero no dónde está.
    const local = points.map((p, i) => (!p.position || has(i) ? p : { ...p, position: null }));
    const weights = weighReadings(local, list, cameras, numbers);
    const found = judgeReadings(local, list, cameras, twins, { numbers, confidence: weights });
    const elsewhere = new Set([...pointsByTarget(points)].filter(([, p]) => p.position && !has(points.indexOf(p))).map(([target]) => target));
    for (const r of list) {
      const problem = found.get(r.id);
      confidence.set(r.id, weights.get(r.id));
      problems.set(r.id, problem === null && elsewhere.has(r.target) ? "otro sitio" : problem);
    }
    const off = list.filter((r) => found.get(r.id) === "no coincide");
    const [byTarget, grounds] = [pointsByTarget(local), groundOf(off, cameras)];
    for (const target of new Set(off.map((r) => r.target))) moved.set(target, median(off.filter((r) => r.target === target).map((r) => metersBetween(grounds.get(r.id), byTarget.get(target).position))));
    if (searching) return;
    const clear = list.filter((r) => !DROPPED.has(problems.get(r.id)) && !["gemelas", "repetido", "dibujo", "dudoso"].includes(problems.get(r.id)));
    links.push(...linkTargets(local, clear, cameras));
  };
  if (sites.length < 2) judge(readings, (i) => !away.has(i));
  else {
    sites.forEach((site, s) => judge(readings.filter((r) => site.photos.has(r.photo)), (i) => here[s].has(i)));
    // De las que no traen posición no se sabe el sitio: no se les pone ninguna coordenada.
    judge(readings.filter((r) => !cameras.has(r.photo)), () => false);
  }
  return { confidence, problems, links, sites, away, moved };
}

/** Lo más que el GPS del dron corre un vuelo entero (m). */
const MAX_SHIFT = 15;

/**
 * Qué blanco está en cada punto medido, según dónde salen en las fotos: para cuando la lista no trae los números, o
 * los trae cambiados. El GPS del dron se equivoca por metros, pero casi lo mismo en todas las fotos de un vuelo: se
 * busca cómo correr todos los blancos juntos para que cada uno caiga en un punto.
 * Da [{target, point, meters}] (`point`: su lugar en la lista), o [] si no hay una sola manera clara.
 */
export function linkTargets(points, readings, cameras) {
  const seen = new Map();
  const altitudes = [];
  for (const r of readings) {
    const camera = cameras.get(r.photo);
    const ground = camera?.known ? pixelGround(camera, r.x, r.y) : null;
    if (!ground) continue;
    if (!seen.has(r.target)) seen.set(r.target, []);
    seen.get(r.target).push(ground);
    altitudes.push(camera.altitude);
  }
  const placed = points.map((p, point) => ({ point, position: p.position })).filter((p) => p.position);
  if (seen.size < 3 || placed.length < 3) return [];
  const [lat0, lon0] = placed[0].position;
  const meters = ([lat, lon]) => ({ x: rad(lon - lon0) * Math.cos(rad(lat0)) * EARTH_RADIUS, y: rad(lat - lat0) * EARTH_RADIUS });
  const spots = [...seen].map(([target, all]) => ({ target, ...meters([median(all.map((g) => g[0])), median(all.map((g) => g[1]))]) }));
  const marks = placed.map((p) => ({ point: p.point, ...meters(p.position) }));
  // Lo que un blanco puede quedar lejos de su punto después de correrlos: más alto, más se nota la inclinación.
  const limit = Math.max(1.5, 0.05 * median(altitudes));

  /** Con los blancos corridos así, el más cercano con el más cercano, uno a uno. */
  const pairUp = (shift) => {
    const near = [];
    for (const spot of spots) {
      for (const mark of marks) {
        const d = Math.hypot(spot.x + shift.x - mark.x, spot.y + shift.y - mark.y);
        if (d <= limit) near.push({ spot, mark, d });
      }
    }
    const used = new Set();
    return near.sort((a, b) => a.d - b.d).filter(({ spot, mark }) => !used.has(spot) && !used.has(mark) && used.add(spot).add(mark));
  };
  const mean = (list) => list.reduce((sum, v) => sum + v, 0) / list.length;
  const ways = new Map();
  for (const spot of spots) {
    for (const mark of marks) {
      let shift = { x: mark.x - spot.x, y: mark.y - spot.y };
      if (Math.hypot(shift.x, shift.y) > MAX_SHIFT) continue;
      let pairs = pairUp(shift);
      for (let i = 0; i < 3; i++) {
        shift = { x: mean(pairs.map((p) => p.mark.x - p.spot.x)), y: mean(pairs.map((p) => p.mark.y - p.spot.y)) };
        const next = pairUp(shift);
        if (next.length < pairs.length) break;
        pairs = next;
      }
      const key = pairs.map((p) => `${p.spot.target}:${p.mark.point}`).sort().join();
      ways.set(key, { pairs, shift, error: Math.sqrt(mean(pairs.map((p) => p.d ** 2))) });
    }
  }
  const [best, next] = [...ways.values()].sort((a, b) => b.pairs.length - a.pairs.length || a.error - b.error);
  if (!best || best.pairs.length < 3 || best.pairs.length <= Math.min(spots.length, marks.length) / 2) return [];
  if (next && next.pairs.length === best.pairs.length && next.error < best.error + limit / 2) return [];
  return best.pairs
    .filter(({ spot, mark, d }) => marks.every((m) => m === mark || Math.hypot(spot.x + best.shift.x - m.x, spot.y + best.shift.y - m.y) > d + limit))
    .map(({ spot, mark, d }) => ({ target: spot.target, point: mark.point, meters: d }))
    .sort((a, b) => a.point - b.point);
}

/** Problemas que se arreglan mirando la foto: esas lecturas van a «Por revisar». */
export const TO_REVIEW = new Set(["repetido", "dibujo", "lejos", "alineadas", "común", "dudoso"]);
/** Las lecturas buenas: solo las primeras tienen coordenadas con qué ir al archivo de WebODM. */
export const READ = new Set([null, "sin coordenadas", "otro sitio", "no coincide"]);
/** Lo que no se enseña: para la página, como si no se hubiera leído. */
export const DROPPED = new Set(["descartado", "otro"]);

/** Los números que se leen bien y no están entre los que se usan: [{target, photos}], el que sale en más fotos primero. */
export function otherTargets(readings, problems) {
  const photos = new Map();
  for (const r of readings) if (problems.get(r.id) === "otro") photos.set(r.target, (photos.get(r.target) ?? new Set()).add(r.photo));
  return [...photos].map(([target, set]) => ({ target, photos: set.size })).sort((a, b) => b.photos - a.photos || a.target - b.target);
}

/** Los puntos por su número de blanco. Si dos traen el mismo, ninguno: no se sabe cuál es. */
export function pointsByTarget(points) {
  const twice = new Set(repeatedTargets(points));
  return new Map(points.filter((p) => p.target !== null && !twice.has(p.target)).map((p) => [p.target, p]));
}

/** Los números que tienen dos puntos o más. */
export function repeatedTargets(points) {
  const seen = new Set();
  const twice = new Set();
  for (const p of points) {
    if (p.target === null) continue;
    if (seen.has(p.target)) twice.add(p.target);
    seen.add(p.target);
  }
  return [...twice].sort((a, b) => a - b);
}

/**
 * Cuántos blancos pueden caer en una foto, para buscar primero en las que más tienen. Solo sirve para ese orden: con el
 * GPS y la brújula del dron el sitio exacto se equivoca por cientos de píxeles, y no se le puede enseñar a nadie.
 */
export function targetsAround(points, camera) {
  if (!camera?.known) return 0;
  return [...pointsByTarget(points).values()].filter((p) => {
    const at = p.position && expectedPixel(camera, p.position);
    return at && at[0] > 0 && at[1] > 0 && at[0] < camera.width && at[1] < camera.height;
  }).length;
}

/**
 * Si los sectores parecen contados al revés: casi ningún número leído está en las coordenadas ni entre los que se usan
 * (`numbers`), pero sus espejos sí. Pasa con blancos hechos con otro programa, y daría cada blanco con el número de otro.
 */
export function looksMirrored(points, targets, numbers = null) {
  const known = new Set([...pointsByTarget(points).keys(), ...(numbers ?? [])]);
  const read = [...new Set(targets)];
  // Los simétricos dan igual en los dos sentidos: no dicen nada.
  const telling = read.filter((t) => mirrorTarget(t) !== t);
  const direct = telling.filter((t) => known.has(t)).length;
  const mirrored = telling.filter((t) => known.has(mirrorTarget(t))).length;
  return mirrored > 0 && mirrored > 2 * direct;
}

const list = (items) => (items.length > 1 ? `${items.slice(0, -1).join(", ")} y ${items[items.length - 1]}` : String(items[0]));
const several = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const distance = (m) => (m < 950 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(m < 99500 ? 1 : 0)} km`);
const few = (names, max = 4) => (names.length > max ? `${names.slice(0, max).join(", ")} y ${names.length - max} más` : list(names));

/**
 * Lo que hay que saber antes de descargar: [{kind, text, targets}], lo más grave primero. `problems` es lo de
 * judgeReadings; `turned`, cuántas fotos traen un giro en el EXIF; `searched`, si ya se buscó en todas; `links`, `sites`,
 * `away` y `moved`, los de judgeWork; `from`, de dónde salieron las coordenadas.
 */
export function pageWarnings({ points: every, readings: all, numbers = null, problems, links = [], twins = new Set(), turned = 0, searched = true, sites = [], away = new Map(), moved = new Map(), from = "" }) {
  const out = [];
  const points = every.filter((_, i) => !away.has(i));
  const foreign = away.size > 0 && !points.some((p) => p.position);
  const add = (kind, text, more = {}) => out.push({ kind, text, ...more });
  const byTarget = pointsByTarget(points);
  const label = (p) => `${p.target} (${p.name})`;
  const readings = all.filter((r) => !DROPPED.has(problems.get(r.id)));
  const others = otherTargets(all, problems).filter((o) => o.photos > 1);
  const mirrored = looksMirrored(every, all.filter((r) => problems.get(r.id) !== "descartado").map((r) => r.target), numbers);
  if (foreign) {
    add("otro trabajo", `Las coordenadas${from ? ` («${from}»)` : ""} son de otro sitio: quedan a ${distance(Math.min(...away.values()))} de donde se tomaron las fotos. No se usan. Pon las de este vuelo.`);
  } else if (away.size) {
    add("puntos lejos", `${away.size === 1 ? "Un punto queda" : `${away.size} puntos quedan`} lejos de las fotos y no se ${away.size === 1 ? "usa" : "usan"}: ${few([...away].map(([i, m]) => `${every[i].name}, a ${distance(m)}`), 6)}.`);
  }
  if (sites.length > 1) {
    const own = sites.filter((s) => s.points);
    const rest = sites.filter((s) => s !== own[0]).reduce((sum, s) => sum + s.photos.size, 0);
    const apart = distance(Math.min(...sites.slice(1).map((s) => metersTo(sites[0], s.positions[0]))));
    add(
      "varios sitios",
      own.length === 1
        ? `${several(rest, "foto es", "fotos son")} de otro sitio, a ${apart} de las demás. Tus coordenadas no son de ahí: sus blancos no van en el archivo de WebODM.`
        : `Hay fotos de ${sites.length} sitios (${list(sites.map((s) => s.photos.size))} fotos), a ${apart} uno de otro. Deja solo las de un trabajo.`,
    );
  }
  if (others.length && !mirrored) {
    const [one] = others;
    add("otros", others.length === 1 ? `El ${one.target} se lee bien en ${one.photos} fotos, pero no está entre los números que usas.` : `Se leen bien en varias fotos, pero no están entre los números que usas: ${few(others.map((o) => `el ${o.target} (${o.photos} fotos)`), 8)}.`, { targets: others.map((o) => o.target) });
  }
  if (mirrored) {
    add("espejo", "Los números leídos no son los tuyos, pero sí los que salen contando los sectores al revés. Compara un blanco con el número de su hoja y, si no es el mismo, cambia el sentido del código.");
  }
  const fresh = links.filter((l) => every[l.point].target !== l.target);
  if (fresh.length) {
    const wrong = fresh.filter((l) => every[l.point].target !== null);
    const say = (l) => `el ${l.target} es «${every[l.point].name}»`;
    add(
      wrong.length ? "cambiados" : "enlazar",
      wrong.length
        ? `Revisa los números de tu lista: ${few(wrong.map((l) => `«${every[l.point].name}» dice ${every[l.point].target} y en las fotos ahí está el ${l.target}`), 6)}.`
        : `Por dónde salen en las fotos, ${few(fresh.map(say), 8)}.`,
    );
  }
  const linked = new Set(fresh.flatMap((l) => [l.target, every[l.point]]));
  const off = [...moved].filter(([t]) => !linked.has(t)).sort((a, b) => a[0] - b[0]);
  if (off.length) add("no coincide", `Las coordenadas no coinciden con las fotos: ${few(off.map(([t, m]) => `el ${label(byTarget.get(t))} sale a ${distance(m)} de donde dicen`), 6)}. No ${off.length === 1 ? "va" : "van"} en el archivo de WebODM.`, { targets: off.map(([t]) => t) });
  for (const t of repeatedTargets(points)) {
    const names = points.filter((p) => p.target === t).map((p) => p.name);
    add("dos puntos", `${list(names)} tienen el mismo blanco, el ${t}. No se usa hasta que cada uno tenga su número.`);
  }
  if (twins.size) add("gemelas", `Hay fotos distintas con el mismo nombre: ${few([...twins])}. Sus lecturas no se usan, porque no se sabría de cuál son: cámbiales el nombre y vuelve a cargarlas.`);
  if (!every.length) {
    if (readings.length) add("puntos", "Faltan las coordenadas de los blancos: sin ellas solo se puede descargar el CSV de lecturas.");
  } else if (!foreign) {
    const missing = [...new Set(readings.filter((r) => problems.get(r.id) === "sin coordenadas").map((r) => r.target))].filter((t) => !linked.has(t)).sort((a, b) => a - b);
    if (missing.length) add("sin coordenadas", `${missing.length === 1 ? "El blanco" : "Los blancos"} ${list(missing)} no ${missing.length === 1 ? "tiene" : "tienen"} coordenadas en tu lista: no ${missing.length === 1 ? "va" : "van"} en el archivo de WebODM.`);
    const unnumbered = points.filter((p) => p.target === null && !linked.has(p)).map((p) => p.name);
    if (unnumbered.length) add("sin número", `Sin número de blanco: ${few(unnumbered)}. ${readings.length ? "Escríbelo en las coordenadas para poder unirlos con las fotos." : "Al buscar en las fotos se ve cuál es cada uno, si traen la posición del dron; si no, escríbelo en las coordenadas."}`);
    const flat = points.filter((p) => p.target !== null && p.elevation === null).map((p) => p.name);
    if (flat.length) add("sin elevación", `Sin elevación: ${few(flat)}. No ${flat.length === 1 ? "va" : "van"} en el archivo de WebODM, que la necesita.`);
  }
  if (searched && readings.length && !foreign) {
    const photos = new Map();
    for (const r of readings) if (!problems.get(r.id)) photos.set(r.target, (photos.get(r.target) || 0) + 1);
    const unseen = [...byTarget.values()].filter((p) => !photos.has(p.target) && !moved.has(p.target));
    if (unseen.length) add("no salen", `No ${unseen.length === 1 ? "salió" : "salieron"} en ninguna foto: ${few(unseen.map(label), 8)}. Puedes marcarlos a mano abriendo la foto.`);
    const scarce = [...byTarget.values()].filter((p) => photos.has(p.target) && photos.get(p.target) < MIN_PHOTOS);
    if (scarce.length) add("pocas fotos", `Con menos de ${MIN_PHOTOS} fotos: ${few(scarce.map((p) => `${label(p)}, ${several(photos.get(p.target), "foto", "fotos")}`), 8)}. WebODM necesita ${MIN_PHOTOS} o más para ubicarlos bien.`);
    const control = [...byTarget.values()].filter((p) => !p.check && p.elevation !== null && photos.has(p.target)).length;
    if (points.length && control > 0 && control < 5) add("pocos puntos", `${several(control, "punto de control sirve", "puntos de control sirven")} para WebODM, que recomienda 5 o más repartidos por el terreno.`);
  }
  if (turned) add("giradas", `${several(turned, "foto viene", "fotos vienen")} con giro: aquí ${turned === 1 ? "se ve como la guardó" : "se ven como las guardó"} la cámara, porque así cuenta los píxeles WebODM.`);
  return out;
}

// ---------- Archivos de salida ----------

const fixed = (value, digits) => Number(value).toFixed(digits);
const usable = (points, readings, problems) => {
  const byTarget = pointsByTarget(points);
  return readings
    .filter((r) => !problems.get(r.id) && byTarget.has(r.target))
    .map((r) => ({ ...r, point: byTarget.get(r.target) }))
    .sort((a, b) => a.target - b.target || a.photo.localeCompare(b.photo, "en"));
};

/**
 * El gcp_list.txt de WebODM y OpenDroneMap: el sistema de coordenadas y después una línea por punto y foto, con
 * tabuladores: x y z píxelX píxelY archivo nombre. En EPSG:4326, x es la longitud.
 *
 * - Los de comprobación no van: OpenDroneMap usa todos los de este archivo para ajustar, y entonces no
 *   medirían nada. Con `checks` se piden solo esos, para un archivo aparte, con el prefijo CHK- que
 *   entiende el editor de puntos de WebODM.
 * - Un punto sin elevación tampoco va: el formato la exige y un 0 hundiría el mapa.
 * - Aquí el centro del primer píxel es 0, no 0.5 (así lo cuenta OpenSfM por dentro).
 */
export function toOdmList(points, readings, problems, { crs = GEOGRAPHIC, checks = false } = {}) {
  const rows = usable(points, readings, problems).filter((r) => r.point.check === checks && r.point.elevation !== null);
  if (!rows.length) return null;
  const lines = [crs];
  for (const { point, x, y, photo } of rows) {
    const where = point.position ? [fixed(point.position[1], 9), fixed(point.position[0], 9)] : [fixed(point.x, 4), fixed(point.y, 4)];
    const name = `${checks ? "CHK-" : ""}${point.name}`.replace(/\s+/g, "_");
    lines.push([...where, fixed(point.elevation, 4), fixed(x - 0.5, 2), fixed(y - 0.5, 2), photo.replace(/ /g, "%20"), name].join("\t"));
  }
  return lines.join("\n") + "\n";
}

const quote = (text) => (/[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text);

/**
 * CSV simple con todas las lecturas buenas, tengan o no coordenadas: photo,target,name,x,y. Los píxeles como en
 * Metashape (el centro del primer píxel es 0.5).
 */
export function toReadingsCsv(points, readings, problems) {
  const byTarget = pointsByTarget(points);
  const lines = ["photo,target,name,x,y"];
  const good = readings
    .filter((r) => READ.has(problems.get(r.id) ?? null))
    .sort((a, b) => a.target - b.target || a.photo.localeCompare(b.photo, "en"));
  for (const r of good) lines.push([quote(r.photo), r.target, quote((problems.get(r.id) !== "otro sitio" && byTarget.get(r.target)?.name) || `target ${r.target}`), fixed(r.x, 3), fixed(r.y, 3)].join(","));
  return lines.join("\n") + "\n";
}

// ---------- Imprimir ----------

/**
 * El dibujo que se imprime, en radios del círculo central: diámetro total 3.5 veces el del círculo. Es el mismo de
 * Metashape, que es el que mejor se lee cuando el sol quema el papel.
 */
export const PRINT_RING = METASHAPE;
/** Papel blanco por fuera del anillo, en radios. */
export const PRINT_MARGIN = 0.5;
/** Píxeles de diámetro que debe tener el círculo central en la foto. */
export const DOT_PIXELS = 12;
/** Hoja carta (mm) y lo que se deja sin imprimir en cada orilla. */
export const LETTER = { width: 215.9, height: 279.4, edge: 10 };
/** Alto que ocupa el texto debajo del blanco (mm). */
export const CAPTION = 22;

/** Diámetro del círculo central (mm) para ese GSD (cm por píxel), de 5 en 5 hacia arriba. */
export const dotForGsd = (gsdCm) => Math.max(10, Math.ceil((DOT_PIXELS * gsdCm * 10) / 5 - 1e-9) * 5);

/** Lado de un blanco entero con su orilla de papel (mm). */
export const targetSide = (dotMm) => dotMm * (PRINT_RING[1] + PRINT_MARGIN);

/** En cuántas hojas carta cabe: {cols, rows, side}. Con más de una, las hojas se pegan. */
export function printSheets(dotMm) {
  const side = targetSide(dotMm);
  const w = LETTER.width - 2 * LETTER.edge;
  const h = LETTER.height - 2 * LETTER.edge;
  if (side <= w && side + CAPTION <= h) return { cols: 1, rows: 1, side };
  return { cols: Math.ceil(side / w - 1e-9), rows: Math.ceil((side + CAPTION) / h - 1e-9), side };
}

/**
 * Las partes negras de un blanco como un trazo SVG, con el centro en 0, 0 y el radio del círculo central
 * [r]. El sector 0 empieza a las 3 en punto y se cuentan en sentido antihorario ([clockwise]: al revés).
 * [ring]: dónde empieza y acaba el anillo, en radios del círculo.
 */
export function targetPath(target, r, { clockwise = false, ring = PRINT_RING } = {}) {
  const code = codeOf(target);
  if (code === null) return "";
  const n = (v) => String(Math.round(v * 1000) / 1000);
  const [a, b] = ring.map((k) => k * r);
  let d = `M${n(r)} 0A${n(r)} ${n(r)} 0 1 0 ${n(-r)} 0A${n(r)} ${n(r)} 0 1 0 ${n(r)} 0Z`;
  // Los sectores negros seguidos son un solo arco: si no, al imprimir queda una rayita entre ellos.
  for (let s = 0; s < SECTORS; s++) {
    if (!((code >> s) & 1) || (code >> ((s + SECTORS - 1) % SECTORS)) & 1) continue;
    let len = 1;
    while ((code >> ((s + len) % SECTORS)) & 1) len++;
    const sign = clockwise ? 1 : -1;
    const from = sign * rad(30 * s);
    const to = sign * rad(30 * (s + len));
    const at = (radius, t) => `${n(radius * Math.cos(t))} ${n(radius * Math.sin(t))}`;
    const large = len > 6 ? 1 : 0;
    d += `M${at(b, from)}A${n(b)} ${n(b)} 0 ${large} ${clockwise ? 1 : 0} ${at(b, to)}L${at(a, to)}A${n(a)} ${n(a)} 0 ${large} ${clockwise ? 0 : 1} ${at(a, from)}Z`;
  }
  return d;
}

/** «1-5, 8, 12» → [1, 2, 3, 4, 5, 8, 12]; se saltan los que no existen. */
export function parseNumbers(text) {
  const set = new Set();
  for (const part of String(text).replace(/\s*[-–]\s*/g, "-").split(/[\s,;]+/)) {
    const m = /^(\d+)(?:-(\d+))?$/.exec(part);
    if (!m) continue;
    const from = Number(m[1]);
    const to = Math.min(CODES.length, Number(m[2] ?? m[1]));
    for (let n = Math.max(1, from); n <= to; n++) set.add(n);
  }
  return [...set].sort((a, b) => a - b);
}

/** Lo que [parseNumbers] se salta: letras y blancos que no existen. «3-» es un rango a medio escribir. */
export const skippedNumbers = (text) =>
  String(text)
    .replace(/\s*[-–]\s*/g, "-")
    .split(/[\s,;]+/)
    .filter((part) => part && !/^\d+-$/.test(part) && !parseNumbers(part).length);
