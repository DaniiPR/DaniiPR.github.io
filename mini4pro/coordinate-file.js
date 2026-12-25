/**
 * Lee y escribe los puntos de control como los manda un agrimensor: un CSV o un TXT con el nombre, el
 * norte, el este y la elevación (o la latitud y la longitud), con o sin encabezado, en español o en
 * inglés, separado por comas, punto y coma, tabuladores o espacios. Igual que CoordinateFile.kt en la app.
 *
 * Lo que el archivo no dice (el sistema, si va primero el norte o el este) se saca de los números: solo
 * hay una manera de que caigan en Puerto Rico o cerca de la misión. En parte de la isla el norte y el
 * este del State Plane se parecen y las dos sirven: ahí queda ambiguous, y la pantalla lo pregunta.
 */
import { Geodesy, US_FOOT, coordinateSystem } from "./geodesy.js?v=20261225w";

/** Hasta cuántos puntos se leen de un archivo. */
export const MAX_POINTS = 500;
/** Los blancos codificados de 12 bits de Metashape van del 1 al 161. */
export const MAX_TARGET = 161;
/** Un archivo de coordenadas más grande que esto (en bytes) es otra cosa. */
export const MAX_BYTES = 2_000_000;
const NAME_LENGTH = 40;

/** Lo que cae aquí es de Puerto Rico o las Islas Vírgenes. */
const REGION = { south: 17.5, north: 18.7, west: -68.1, east: -64.2 };
const EARTH_RADIUS = 6371000;

/** Códigos EPSG que pueden venir en el archivo, para saber el sistema sin adivinar. */
const EPSG = {
  geo: [4326, 4269, 4152, 4759, 6318, 4979, 6319],
  pr_m: [32161, 6566, 2866, 4437, 6307],
  utm19: [32619, 26919, 6348, 3749, 3726],
  utm20: [32620, 26920],
};
/** Los de antes (NAD27 y Puerto Rico 1940): se separan de los de hoy por decenas de metros o más. */
const OLD_EPSG = [3991, 3992, 3920, 4139, 4267, 26719, 26720];

const plain = (text) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();

const ROLES = [
  ["latitude", ["lat", "latitude", "latitud"]],
  ["longitude", ["lon", "long", "lng", "longitude", "longitud"]],
  ["north", ["north", "northing", "norte", "n"]],
  ["east", ["east", "easting", "este", "e"]],
  ["north", ["y"]],
  ["east", ["x"]],
  ["elevation", ["elevation", "elev", "elevacion", "z", "cota", "altura", "height", "h", "altitude", "altitud", "alt"]],
  ["ellipsoid", ["ellipsoidal height", "ellipsoid height", "ellipsoidal elevation", "altura elipsoidal", "elevacion elipsoidal"]],
  ["sea", ["orthometric height", "ortho height", "orthometric elevation", "altura ortometrica", "elevacion ortometrica", "msl", "elevation msl"]],
  ["check", ["check", "checkpoint", "check point", "comprobacion", "punto de comprobacion", "chequeo", "verificacion", "tipo", "type", "rol", "role", "uso"]],
  ["target", ["target", "blanco", "diana", "marker id", "target id", "numero de blanco"]],
  ["description", ["description", "descripcion", "desc", "d", "code", "codigo", "nota", "notas", "note", "notes", "comment", "comments", "comentario", "comentarios", "remark", "remarks", "observacion", "observaciones"]],
  ["name", ["name", "nombre", "punto", "pto", "point", "pt", "p", "pnt", "id", "label", "etiqueta", "marker", "marcador", "gcp", "station", "estacion", "point name", "point id", "feature name", "nombre del punto", "no", "num", "numero", "number"]],
];

const FEET = /(^|[^a-z])(us ?ft|ft ?us|us survey feet|us survey foot|sft|feet|foot|pies|pie|ft)(?![a-z])/;
const METERS = /(^|[^a-z])(m|mts|metros|metro|meters|meter|metres)(?![a-z])/;

/** Parte una línea en campos. Las comillas solo cuentan al principio de un campo: en 18°13'15.0" son segundos. */
function split(line, separator) {
  const fields = [];
  const blank = separator === " ";
  let field = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) {
      if (c !== '"') field += c;
      else if (line[i + 1] === '"') {
        field += '"';
        i++;
      } else quoted = false;
    } else if (c === '"' && !field.trim()) {
      quoted = true;
      field = "";
    } else if (blank ? c === " " || c === "\t" : c === separator) {
      if (!blank || field) fields.push(field.trim());
      field = "";
    } else field += c;
  }
  if (!blank || field) fields.push(field.trim());
  return fields;
}

const ANGLE = /^([NSEWO])?\s*([+-]?\d+(?:[.,]\d+)?)\s*[°º]?\s*(?:(\d+(?:[.,]\d+)?)\s*['′’]\s*)?(?:(\d+(?:[.,]\d+)?)\s*(?:"|″|”|'')?\s*)?([NSEWO])?$/i;
const LOOKS_ANGLE = /[°º]|^[NSEWO]\s*\d+[.,]\d+$|^\d+[.,]\d+\s*[NSEWO]$/i;

/** El número de un campo: con punto o coma decimal, con miles, o un ángulo en grados, minutos y segundos. */
function numberOf(field, separator) {
  const number = readNumber(field, separator);
  // Ninguna coordenada, en ningún sistema, llega a esto: es otra cosa.
  return number !== null && Math.abs(number) < 1e9 ? number : null;
}

function readNumber(field, separator) {
  const text = field.replace("−", "-");
  if (/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(text)) return Number(text);
  if (/^[+-]?\d{1,3}(,\d{3})+\.\d+$/.test(text) || (separator === "," && /^[+-]?\d{1,3}(,\d{3})+$/.test(text))) return Number(text.replaceAll(",", ""));
  if (/^[+-]?\d{1,3}(\.\d{3})+,\d+$/.test(text)) return Number(text.replaceAll(".", "").replace(",", "."));
  if (/^[+-]?\d+,\d+$/.test(text)) return Number(text.replace(",", "."));
  const angle = LOOKS_ANGLE.test(text) ? ANGLE.exec(text) : null;
  if (!angle) return null;
  const [degrees, minutes, seconds] = [angle[2], angle[3], angle[4]].map((part) => (part ? Number(part.replace(",", ".")) : 0));
  const side = (angle[1] ?? angle[5] ?? "").toUpperCase();
  const sign = angle[2].startsWith("-") || side === "S" || side === "W" || side === "O" ? -1 : 1;
  return sign * (Math.abs(degrees) + minutes / 60 + seconds / 3600);
}

/** Qué columna es cada cosa, si la línea es un encabezado con las dos coordenadas; si no, null. */
function headerOf(fields) {
  const columns = {};
  const units = {};
  fields.forEach((field, i) => {
    let text = plain(field.replace(/^#/, "")).replace(/[_\-.:]/g, " ");
    const unit = FEET.test(text) ? "ft" : METERS.test(text) && text !== "m" ? "m" : null;
    if (unit) text = text.replace(unit === "ft" ? FEET : METERS, "$1");
    text = text.replace(/[()[\]°#]/g, " ").replace(/(^| )(dd|deg|degrees|grados|decimal|decimales)(?= |$)/g, " ").replace(/\s+/g, " ").trim();
    const parts = [text, ...text.split("/").map((part) => part.trim())];
    const role = ROLES.find(([, names]) => parts.some((part) => names.includes(part)))?.[0];
    if (!role || columns[role] !== undefined) return;
    columns[role] = i;
    if (unit) units[role] = unit;
  });
  const north = columns.latitude ?? columns.north;
  const east = columns.longitude ?? columns.east;
  if (north === undefined || east === undefined) return null;
  return { columns: { ...columns, north, east }, unit: units.north ?? units.east ?? null, units };
}

/**
 * De qué columna sale la elevación, si el archivo trae las dos alturas: la que solo dice «elevación» es la
 * que falta. wanted: «ellipsoid» o «sea», o null para dejar la de esa columna. Da {role, height}; height es
 * null cuando no hay dos entre las que escoger.
 */
function heightOf({ elevation, ellipsoid, sea }, wanted) {
  const roles = {
    ellipsoid: ellipsoid !== undefined ? "ellipsoid" : elevation !== undefined ? "elevation" : null,
    sea: sea !== undefined ? "sea" : elevation !== undefined ? "elevation" : null,
  };
  if (!roles.ellipsoid || !roles.sea || roles.ellipsoid === roles.sea) return { role: roles.ellipsoid ?? roles.sea ?? "elevation", height: null };
  const height = wanted ?? (roles.sea === "elevation" ? "sea" : "ellipsoid");
  return { role: roles[height], height };
}

const CHECK_TEXT = /(^|[^a-z])(check|chk|comprob|chequeo|verific)/;
const isCheck = (text) => ["1", "true", "t", "si", "s", "yes", "y", "x", "cp"].includes(plain(text)) || CHECK_TEXT.test(plain(text));

const validTarget = (n) => (Number.isInteger(n) && n >= 1 && n <= MAX_TARGET ? n : null);
/** El número de blanco de una columna («12» o «target 12»), o null. */
const targetOf = (text) => validTarget(Number(/^\D*(\d{1,3})(?:\.0+)?$/.exec(text)?.[1] ?? NaN));
/** El que viene escrito en el nombre o la descripción: «target 12», «blanco 12». */
const targetInText = (text) => validTarget(Number(/(?:^|[^a-z])(?:target|blanco|diana)\s*#?\s*(\d{1,3})(?!\d)/.exec(plain(text))?.[1] ?? NaN));

const round = (value, places) => Math.round(value * 10 ** places) / 10 ** places;

/** Metros entre dos lugares (haversine, como Geo.distance en planner.js). */
function distance(a, b) {
  const rad = Math.PI / 180;
  const h = Math.sin(((b[0] - a[0]) * rad) / 2) ** 2 + Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin(((b[1] - a[1]) * rad) / 2) ** 2;
  return 2 * EARTH_RADIUS * Math.asin(Math.sqrt(Math.min(1, h)));
}

const inRegion = ([lat, lon]) => lat >= REGION.south && lat <= REGION.north && lon >= REGION.west && lon <= REGION.east;
const mostly = (count, total) => total > 0 && count >= total * 0.8;

export const CoordinateFile = {
  /** El texto de un archivo (un Uint8Array), venga en UTF-8, en UTF-16 (el «Unicode» de Excel) o en la codificación de Windows. */
  decode(bytes) {
    if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
    if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      return new TextDecoder("windows-1252").decode(bytes);
    }
  },

  /**
   * Los puntos de un archivo. near: por dónde queda la misión ([lat, lon]), para escoger entre dos
   * maneras de leerlo. system, order («ne» = primero el norte o la latitud, «en» = al revés),
   * elevationUnit («m» o «ft») y height («ellipsoid» o «sea», si el archivo trae las dos alturas): lo que la
   * persona cambió a mano, o null para que se averigüe.
   *
   * Devuelve {points, system, order, elevationUnit, height, header, ambiguous, skipped, notes, has}. system es
   * null si no se pudo reconocer; height, si el archivo no trae las dos alturas. has: si el archivo trae elevación, comprobación y número de blanco.
   */
  read(text, { near = null, system = null, order = null, elevationUnit = null, height: wantedHeight = null } = {}) {
    const lines = text.replace(/^\uFEFF/, "").replaceAll("\u00a0", " ").split(/\r\n|\r|\n/).map((line) => line.trim()).filter(Boolean);
    const notes = [];
    const codes = [...text.matchAll(/EPSG\W{1,6}(\d{4,5})/gi)].map((match) => Number(match[1]));
    const hint = codes.map((code) => Object.keys(EPSG).find((key) => EPSG[key].includes(code))).filter(Boolean).at(-1) ?? null;
    if (codes.some((code) => OLD_EPSG.includes(code))) notes.push("El archivo dice que usa un sistema antiguo (NAD27 o Puerto Rico 1940): aquí no se convierte. Pide las coordenadas en NAD83.");

    // El separador con el que más líneas quedan con dos números o más.
    const data = lines.filter((line) => !line.startsWith("#"));
    let separator = "\t";
    let best = 0;
    for (const candidate of ["\t", ";", ",", " "]) {
      const count = data.filter((line) => split(line, candidate).filter((field) => numberOf(field, candidate) !== null).length >= 2).length;
      if (count > best) [separator, best] = [candidate, count];
    }
    const empty = { points: [], system: null, order: "ne", elevationUnit: "m", height: null, header: false, ambiguous: false, skipped: 0, notes, has: { elevation: false, check: false, target: false } };
    // Un .xlsx es un ZIP: empieza con PK.
    if (text.startsWith("PK\u0003\u0004")) return { ...empty, notes: ["Es un libro de Excel: ábrelo y guárdalo como CSV."] };
    if (!best) return empty;

    // El encabezado es la última línea con nombres de columnas antes del primer punto.
    const parsed = lines.map((line) => {
      const fields = split(line, separator);
      return { comment: line.startsWith("#"), fields, numbers: fields.map((field) => numberOf(field, separator)) };
    });
    const isData = (row) => !row.comment && row.numbers.filter((n) => n !== null).length >= 2;
    const first = parsed.findIndex(isData);
    const header = parsed.slice(0, first).map((row) => headerOf(row.fields)).filter(Boolean).at(-1) ?? null;
    const rows = parsed.slice(first).filter((row) => !row.comment);
    const { role: heightRole, height: heightKind } = heightOf(header?.columns ?? {}, wantedHeight);
    const saidUnit = header?.units[heightRole] ?? null;

    // Dónde pueden estar las dos coordenadas: donde dice el encabezado, o dos columnas seguidas de números.
    const places = header
      ? [[Math.min(header.columns.north, header.columns.east), Math.max(header.columns.north, header.columns.east)]]
      : [[1, 2], [0, 1], [2, 3], [3, 4]];
    const said = header ? (header.columns.north < header.columns.east ? "ne" : "en") : null;
    const systems = system ? [system] : hint ? [hint] : header?.unit === "ft" ? ["geo", "pr_ft"] : header?.unit === "m" ? ["geo", "pr_m", "utm19", "utm20"] : ["geo", "pr_m", "pr_ft", "utm19", "utm20"];

    const candidates = [];
    for (const [a, b] of places) {
      const pairs = rows.map((row) => [row.numbers[a] ?? null, row.numbers[b] ?? null]).filter(([p, q]) => p !== null && q !== null);
      if (!mostly(pairs.length, rows.filter(isData).length)) continue;
      for (const key of systems) {
        for (const direction of ["ne", "en"]) {
          const at = pairs.map(([p, q]) => (direction === "ne" ? Geodesy.fromSystem(key, p, q) : Geodesy.fromSystem(key, q, p)));
          // Una longitud de Puerto Rico escrita sin el signo: 66.59 en vez de -66.59.
          const west = key === "geo" && mostly(at.filter(([lat, lon]) => inRegion([lat, -lon])).length, at.length);
          const positions = west ? at.map(([lat, lon]) => [lat, -lon]) : at;
          const sane = positions.filter(([lat, lon]) => Math.abs(lat) <= 90 && Math.abs(lon) <= 180);
          const level = mostly(positions.filter(inRegion).length, positions.length) ? 0 : mostly(sane.filter(([lat]) => Math.abs(lat) <= 72).length, positions.length) ? 1 : 2;
          // Fuera de Puerto Rico solo se reconocen solas la latitud y la longitud; lo demás, si alguien lo dice.
          if (level > 0 && key !== "geo" && !system && !hint) continue;
          if (level === 2 && !system && !hint && !mostly(sane.length, positions.length)) continue;
          const away = near && sane.length ? sane.reduce((sum, p) => sum + distance(near, p), 0) / sane.length : null;
          candidates.push({ a, b, key, order: direction, west, level, away });
        }
      }
    }
    if (!candidates.length) return { ...empty, header: !!header, order: order ?? said ?? "ne", elevationUnit: elevationUnit ?? saidUnit ?? "m", height: heightKind };

    const wanted = order ?? said ?? "ne";
    const rank = (c) => [order && c.order !== order ? 1 : 0, c.level, places.findIndex(([a]) => a === c.a), systems.indexOf(c.key), c.order === wanted ? 0 : 1];
    candidates.sort((x, y) => {
      const [p, q] = [rank(x), rank(y)];
      const i = p.findIndex((value, k) => value !== q[k]);
      return i < 0 ? 0 : p[i] - q[i];
    });
    let chosen = candidates[0];
    let ambiguous = false;
    const twin = candidates.find((c) => c.a === chosen.a && c.key === chosen.key && c.order !== chosen.order);
    if (!order && twin && twin.level === chosen.level) {
      // Sirve de las dos maneras: decide la misión, si una queda en ella y la otra claramente lejos.
      const closer = (one, other) => one.away !== null && other.away !== null && one.away < 20000 && one.away < other.away / 3 && other.away - one.away > 1000;
      if (!header && closer(twin, chosen)) chosen = twin;
      else if (header ? closer(twin, chosen) : !closer(chosen, twin)) ambiguous = true;
    } else if (!order && said && chosen.order !== said) {
      notes.push("El encabezado tiene cambiados el norte y el este (o la latitud y la longitud): se leyeron por los números.");
    }
    if (chosen.west) notes.push("La longitud venía sin el signo menos: se tomó como oeste.");

    const unit = elevationUnit ?? saidUnit ?? (chosen.key === "pr_ft" ? "ft" : "m");
    const columns = header?.columns;
    const points = [];
    const has = { elevation: false, check: columns?.check !== undefined, target: columns?.target !== undefined };
    const inColumn = { ...has };
    let skipped = 0;
    let repeated = 0;
    const unknown = [];
    const used = new Set();
    for (const { fields, numbers } of rows) {
      const p = numbers[chosen.a] ?? null;
      const q = numbers[chosen.b] ?? null;
      const at = p === null || q === null ? null : chosen.order === "ne" ? Geodesy.fromSystem(chosen.key, p, q) : Geodesy.fromSystem(chosen.key, q, p);
      if (!at || !(Math.abs(at[0]) <= 90) || !(Math.abs(at[1]) <= 180)) {
        skipped++;
        continue;
      }
      if (points.length >= MAX_POINTS) {
        notes.push(`El archivo tiene más de ${MAX_POINTS} puntos: se leyeron los primeros ${MAX_POINTS}.`);
        break;
      }
      const height = columns ? numbers[columns[heightRole]] ?? null : numbers[chosen.b + 1] ?? null;
      const rest = columns ? [fields[columns.description] ?? ""] : fields.slice(chosen.b + (height === null ? 1 : 2));
      let name = columns ? fields[columns.name] ?? "" : fields.slice(0, chosen.a).join(" ").trim();
      // Sin nombre al principio puede venir al final: N, E, Z, nombre.
      if (!columns && !chosen.a) name = rest.find((field) => field && numberOf(field, separator) === null) ?? "";
      // Un número de una hoja de cálculo: 3.0 es el 3.
      name = name.replace(/^(\d+)\.0+$/, "$1");
      const words = `${name} ${rest.join(" ")}`;
      const check = inColumn.check ? isCheck(fields[columns.check] ?? "") : CHECK_TEXT.test(plain(words));
      const target = inColumn.target ? targetOf(fields[columns.target] ?? "") : targetInText(words);
      const number = inColumn.target ? numberOf(fields[columns.target] ?? "", separator) : null;
      if (target === null && number > MAX_TARGET) unknown.push(number);
      name = name.slice(0, NAME_LENGTH) || `GCP${points.length + 1}`;
      if (used.has(plain(name))) {
        repeated++;
        let n = 2;
        while (used.has(plain(`${name} (${n})`))) n++;
        name = `${name} (${n})`;
      }
      used.add(plain(name));
      if (height !== null) has.elevation = true;
      if (check) has.check = true;
      if (target !== null) has.target = true;
      points.push({
        name,
        // Nueve decimales: una décima de milímetro.
        position: [round(at[0], 9), round(chosen.west ? -at[1] : at[1], 9)],
        elevation: height === null ? null : round(unit === "ft" ? height * US_FOOT : height, 6),
        check,
        target,
      });
    }
    if (repeated) notes.push(repeated === 1 ? "Había un nombre repetido: se le puso un número." : `Había ${repeated} nombres repetidos: se les puso un número.`);
    if (unknown.length) notes.push(unknown.length === 1 ? `El blanco ${unknown[0]} no existe: van del 1 al ${MAX_TARGET}.` : `${unknown.length} números de blanco no existen: van del 1 al ${MAX_TARGET}.`);
    if (skipped) notes.push(skipped === 1 ? "Una línea no se entendió y se saltó." : `${skipped} líneas no se entendieron y se saltaron.`);
    return { points, system: chosen.key, order: chosen.order, elevationUnit: unit, height: heightKind, header: !!header, ambiguous, skipped, notes, has };
  },

  /**
   * Junta lo leído con los puntos que ya había: el que tiene el mismo nombre toma las coordenadas nuevas
   * (y conserva lo que el archivo no trae) y los demás se agregan al final.
   */
  merge(points, { points: read, has }) {
    const byName = new Map(read.map((point) => [plain(point.name), point]));
    let updated = 0;
    const merged = points.map((point) => {
      const next = byName.get(plain(point.name));
      if (!next) return point;
      byName.delete(plain(point.name));
      updated++;
      return {
        ...point,
        position: next.position,
        elevation: next.elevation ?? point.elevation,
        check: has.check ? next.check : point.check,
        target: has.target ? next.target ?? point.target : point.target,
      };
    });
    return { points: [...merged, ...byName.values()], updated, added: byName.size };
  },

  /**
   * Los puntos en CSV, en el sistema que se escoja. style «names»: con el nombre de cada columna, para
   * leerlo aquí o en otras apps. style «metashape»: label, x, y, z (x es la longitud o el este); el que
   * tiene número de blanco sale como «target 5», que es como Metashape llama al que detecta en las fotos.
   */
  write(points, { system = "geo", style = "names" } = {}) {
    const { key, unit, decimals } = coordinateSystem(system);
    const quote = (text) => (/[",;\n\r]/.test(text) || text !== text.trim() || text.startsWith("#") ? `"${text.replaceAll('"', '""')}"` : text);
    const lines = [
      style === "metashape"
        ? "label,x,y,z"
        : key === "geo"
          ? "name,lat,lon,elevation,check,target"
          : key === "pr_ft"
            ? "name,north_ftus,east_ftus,elevation_ftus,check,target"
            : "name,north,east,elevation,check,target",
    ];
    for (const point of points) {
      const at = Geodesy.toSystem(key, point.position);
      const north = at.north.toFixed(decimals);
      const east = at.east.toFixed(decimals);
      const elevation = point.elevation === null ? "" : trimmed(point.elevation / (key === "pr_ft" ? unit : 1), 4);
      lines.push(
        style === "metashape"
          ? [quote(point.target === null ? point.name : `target ${point.target}`), east, north, elevation].join(",")
          : [quote(point.name), north, east, elevation, point.check ? 1 : 0, point.target ?? ""].join(","),
      );
    }
    return `${lines.join("\n")}\n`;
  },
};

/** Un número con hasta places decimales, sin ceros de más. */
export function trimmed(value, places) {
  const text = value.toFixed(places).replace(/0+$/, "").replace(/\.$/, "");
  return text === "-0" ? "0" : text;
}
