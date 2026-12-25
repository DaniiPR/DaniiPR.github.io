// Los límites de altura de la FAA cerca de los aeropuertos: la cuadrícula "UAS Facility Map" con la
// altura máxima que aprueba al instante (LAANC) en el espacio aéreo controlado. Aquí va solo la
// lógica, sin red ni pantalla: igual que FaaCeiling.kt de la app. Lo que falta o no se entiende nunca
// cuenta como "todo bien": se dice que no se pudo comprobar.
import { Geo, MotionTimes, TerrainFollow, num, projection } from "./planner.js?v=20261225y";

const FEET = 0.3048;
const METERS_PER_DEG = 111320;
const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

/** "24 dic 2026", con el mes de 0 a 11. */
const dayText = (day, month, year) => `${day} ${MONTHS[month]} ${year}`;

/** El día de `ms` en la hora de aquí: "24 dic 2026". */
export function faaDateText(ms) {
  const date = new Date(ms);
  return dayText(date.getDate(), date.getMonth(), date.getFullYear());
}

/**
 * Las baldosas de 0.1° (unos 11 km) en las que se baja y se guarda la cuadrícula. Una baldosa se
 * nombra "fila_columna" (la latitud y la longitud por 10, hacia abajo) y es {at, cells}: cuándo se
 * bajó (ms) y las celdas que la tocan. Una baldosa bajada y sin celdas dice que ahí no hay zonas
 * controladas; una que falta no dice nada.
 */
export const FaaTiles = {
  /** Las celdas hasta esto (grados, unos 55 m) fuera de la baldosa también son suyas: así junto al borde no falta ninguna. */
  PAD: 0.0005,
  /** Alrededor de la ruta también se bajan, para no pedir de nuevo al mover un poco la misión. */
  MARGIN_METERS: 500,
  /** Una ruta que toca más baldosas que esto es demasiado extendida: lo demás queda sin comprobar. */
  MAX_ROUTE: 200,
  /** Baldosas por lado en cada consulta, como mucho. */
  BLOCK: 10,
  /** Lo más que da el servidor en una consulta. */
  PAGE: 2000,
  MAX_PAGES: 20,
  /** Más viejo que esto se vuelve a bajar; sin conexión se usa igual, diciendo la fecha. */
  FRESH_MS: 7 * 24 * 3600 * 1000,

  key: (row, col) => `${row}_${col}`,
  keyOf: ([lat, lon]) => FaaTiles.key(Math.floor(lat * 10), Math.floor(lon * 10)),
  place: (key) => key.split("_").map(Number),

  fresh: (tile, now) => !!tile && Math.abs(now - tile.at) < FaaTiles.FRESH_MS,

  /** El recuadro de una baldosa, en grados. */
  bounds(key) {
    const [row, col] = FaaTiles.place(key);
    return { south: row / 10, west: col / 10, north: (row + 1) / 10, east: (col + 1) / 10 };
  },

  /** Las baldosas que tocan un recuadro, sin las de lugares que la FAA no cubre. */
  covering({ south, west, north, east }) {
    const keys = [];
    for (let row = Math.floor(south * 10); row <= Math.floor(north * 10); row++) {
      for (let col = Math.floor(west * 10); col <= Math.floor(east * 10); col++) {
        const box = { south: row / 10, west: col / 10, north: (row + 1) / 10, east: (col + 1) / 10 };
        if (FaaCeiling.COVERED.some((c) => c.south <= box.north && c.north >= box.south && c.west <= box.east && c.east >= box.west)) keys.push(FaaTiles.key(row, col));
      }
    }
    return keys;
  },

  /** Las baldosas alrededor de toda la ruta: componentes, tránsitos y regreso. `timeline`: FlightPreview.timeline. */
  ofRoute(timeline) {
    const keys = new Set();
    for (const { from, to } of timeline.segments) {
      const a = from.position;
      const b = to.position;
      const lat = FaaTiles.MARGIN_METERS / METERS_PER_DEG;
      const lon = lat / Math.cos((a[0] * Math.PI) / 180);
      const box = { south: Math.min(a[0], b[0]) - lat, west: Math.min(a[1], b[1]) - lon, north: Math.max(a[0], b[0]) + lat, east: Math.max(a[1], b[1]) + lon };
      // Un tramo de cientos de kilómetros no es un vuelo: ni se cuentan sus baldosas.
      if (box.north - box.south > 2 || box.east - box.west > 2) continue;
      for (const key of FaaTiles.covering(box)) {
        if (keys.size >= FaaTiles.MAX_ROUTE) return [...keys];
        keys.add(key);
      }
    }
    return [...keys];
  },

  /**
   * Las baldosas juntas en rectángulos, para pedirlas en pocas consultas: [{south, west, north, east}]
   * en filas y columnas, con los dos extremos incluidos.
   */
  blocks(keys) {
    const rows = new Map();
    for (const key of keys) {
      const [row, col] = FaaTiles.place(key);
      if (!rows.has(row)) rows.set(row, []);
      rows.get(row).push(col);
    }
    const blocks = [];
    for (const row of [...rows.keys()].sort((a, b) => a - b)) {
      const runs = [];
      for (const col of rows.get(row).sort((a, b) => a - b)) {
        const last = runs.at(-1);
        if (last && col === last.east + 1 && col - last.west < FaaTiles.BLOCK) last.east = col;
        else runs.push({ west: col, east: col });
      }
      for (const run of runs) {
        const below = blocks.find((b) => b.north === row - 1 && b.west === run.west && b.east === run.east && row - b.south < FaaTiles.BLOCK);
        if (below) below.north = row;
        else blocks.push({ south: row, west: run.west, north: row, east: run.east });
      }
    }
    return blocks;
  },

  /** La consulta de un bloque. A la FAA solo se le manda el recuadro. */
  url(block, offset = 0) {
    const pad = FaaTiles.PAD;
    const box = [block.west / 10 - pad, block.south / 10 - pad, (block.east + 1) / 10 + pad, (block.north + 1) / 10 + pad].map((v) => v.toFixed(4)).join(",");
    return (
      "https://services6.arcgis.com/ssFJjBXIUyZDrSYZ/ArcGIS/rest/services/FAA_UAS_FacilityMap_Data/FeatureServer/0/query" +
      `?where=1%3D1&geometry=${box}&geometryType=esriGeometryEnvelope&inSR=4326&spatialRel=esriSpatialRelIntersects` +
      "&outFields=CEILING,MAP_EFF,APT1_FAAID,APT1_ICAO,APT1_NAME,APT1_LAANC,APT1_Enabled,APT2_NAME,APT2_LAANC,AIRSPACE_1" +
      `&returnGeometry=true&outSR=4326&f=geojson${offset > 0 ? `&resultOffset=${offset}` : ""}`
    );
  },

  /**
   * Baja un bloque entero, página por página, con `getJson(url)`: {baldosa: celdas}. Si algo no
   * cuadra (un error del servidor, una celda sin lugar, páginas que se repiten) lanza un error: a
   * medias podría parecer que no hay zona donde sí la hay.
   */
  async read(block, getJson) {
    const cells = [];
    const seen = new Set();
    let offset = 0;
    for (let page = 0; page < FaaTiles.MAX_PAGES; page++) {
      const result = FaaCeiling.parse(await getJson(FaaTiles.url(block, offset)));
      if (result.skipped) throw new Error("Hay celdas sin lugar en el mapa de la FAA");
      const ids = new Set(result.cells.map((c) => c.id).filter((id) => id !== null));
      for (const id of ids) {
        if (seen.has(id)) throw new Error("Las páginas del mapa de la FAA se repiten");
        seen.add(id);
      }
      cells.push(...result.cells);
      if (!result.more) return FaaTiles.split(block, cells);
      if (!result.count) throw new Error("El mapa de la FAA llegó incompleto");
      offset += result.count;
    }
    throw new Error("El mapa de la FAA trae demasiadas celdas");
  },

  /** Reparte las celdas de un bloque en sus baldosas (una celda del borde va en las dos). */
  split(block, cells) {
    const tiles = {};
    for (let row = block.south; row <= block.north; row++) {
      for (let col = block.west; col <= block.east; col++) {
        const key = FaaTiles.key(row, col);
        const box = FaaTiles.bounds(key);
        const pad = FaaTiles.PAD;
        tiles[key] = cells.filter((c) => c.south <= box.north + pad && c.north >= box.south - pad && c.west <= box.east + pad && c.east >= box.west - pad);
      }
    }
    return tiles;
  },

  /** Una baldosa para guardarla, corta: cada celda es una fila de valores. */
  encode: (tile) => ({
    at: tile.at,
    cells: tile.cells.map((c) => [
      ...[c.south, c.west, c.north, c.east].map((v) => Math.round(v * 1e7) / 1e7),
      c.ceiling, c.place, c.airspace, c.laanc, c.part107, c.recreational, c.effective,
    ]),
  }),

  /** Una baldosa guardada; null si está dañada (se vuelve a bajar). */
  decode(json) {
    if (typeof json?.at !== "number" || !Array.isArray(json.cells)) return null;
    const cells = [];
    for (const row of json.cells) {
      if (!Array.isArray(row) || !row.slice(0, 4).every((v) => typeof v === "number") || row.length < 11) return null;
      const flag = (v) => (typeof v === "boolean" ? v : null);
      const text = (v) => (typeof v === "string" && v ? v : null);
      cells.push({
        id: null,
        south: row[0], west: row[1], north: row[2], east: row[3],
        ceiling: typeof row[4] === "number" ? row[4] : null,
        place: text(row[5]) ?? FaaCeiling.SOMEWHERE,
        airspace: text(row[6]),
        laanc: flag(row[7]), part107: flag(row[8]), recreational: flag(row[9]),
        effective: text(row[10]),
      });
    }
    return { at: json.at, cells };
  },
};

/**
 * Qué dice la cuadrícula de una misión. Una celda es {south, west, north, east (grados), ceiling (pies
 * sobre el suelo, null si no se sabe), place (el aeropuerto), airspace ("C"…), laanc (si aprueban al
 * instante), part107 y recreational (para quién), effective (desde cuándo vale el mapa)}; en las tres
 * del medio null es que no se sabe.
 */
export const FaaCeiling = {
  /** Cada cuántos metros de ruta se mira la celda. */
  STEP: 10,
  /**
   * Una celda cuenta si la ruta pasa a menos de esto (m): más de la mitad de STEP, para que no se
   * escape una esquina entre dos puntos, y porque el dron se puede ir unos metros con el viento.
   */
  MARGIN: 6,
  FEET,
  SOMEWHERE: "un aeropuerto",
  /** Dónde la FAA publica la cuadrícula: Estados Unidos, Alaska, Hawái, Puerto Rico y las Vírgenes, Guam y Samoa. */
  COVERED: [
    { south: 24, west: -125, north: 49.5, east: -66.5 },
    { south: 51, west: -180, north: 72, east: -129.5 },
    { south: 51, west: 172, north: 54, east: 180 },
    { south: 18.5, west: -161, north: 22.7, east: -154 },
    { south: 17.5, west: -68, north: 18.8, east: -64.3 },
    { south: 13, west: 144, north: 21, east: 146.5 },
    { south: -14.8, west: -171.3, north: -10.8, east: -168 },
  ],

  covered: ([lat, lon]) => FaaCeiling.COVERED.some((c) => lat >= c.south && lat <= c.north && lon >= c.west && lon <= c.east),

  /**
   * Lee una respuesta del servidor: {cells, count (cuántas venían), skipped (cuántas no se sabe dónde
   * van), more (faltan páginas)}. Lanza un error si no es una lista de celdas: ArcGIS contesta sus
   * errores como si todo estuviera bien.
   */
  parse(json) {
    if (json?.type !== "FeatureCollection" || !Array.isArray(json.features)) throw new Error(json?.error?.message || "El mapa de la FAA no contestó con celdas");
    const cells = [];
    let skipped = 0;
    for (const feature of json.features) {
      const boxes = polygonsOf(feature?.geometry).map(boxOf);
      if (!boxes.length || boxes.some((b) => !b)) {
        skipped++;
        continue;
      }
      const p = feature.properties ?? {};
      const info = {
        id: feature.id ?? null,
        ceiling: feetOf(p.CEILING),
        place: placeOf(p),
        airspace: textOf(p.AIRSPACE_1),
        laanc: laancOf(p),
        ...enabledOf(p.APT1_Enabled),
        effective: effectiveOf(p.MAP_EFF),
      };
      for (const box of boxes) cells.push({ ...info, ...box });
    }
    const count = json.features.length;
    const more = json.properties?.exceededTransferLimit === true || json.exceededTransferLimit === true || count >= FaaTiles.PAGE;
    return { cells, count, skipped, more };
  },

  /** Las celdas de `cells` que tienen `point` dentro o a menos de `margin` metros. */
  near(cells, [lat, lon], margin = 0) {
    // Los bordes vienen con errores de centímetros: sin esto, justo en la raya no habría celda.
    const dLat = margin / METERS_PER_DEG + 1e-6;
    const dLon = margin / (METERS_PER_DEG * Math.cos((lat * Math.PI) / 180)) + 1e-6;
    return cells.filter((c) => lat >= c.south - dLat && lat <= c.north + dLat && lon >= c.west - dLon && lon <= c.east + dLon);
  },

  /** La celda que hay en un punto; en la raya entre dos, la del techo más bajo. null si no hay. */
  at(cells, point) {
    const height = (c) => c.ceiling ?? Infinity;
    return FaaCeiling.near(cells, point).reduce((best, c) => (best === null || height(c) < height(best) ? c : best), null);
  },

  /**
   * Recorre la ruta como RouteCheck y dice, por celda, lo más alto SOBRE EL SUELO que llega.
   * `timeline`: FlightPreview.timeline(plan). `ref`: TerrainFollow.reference con el suelo del
   * despegue, o null sin datos del terreno (entonces se mide sobre el despegue y `measured` es
   * false). `tile(baldosa)`: la baldosa bajada o null. `homeAltitude`: a qué altura regresa el dron
   * (el valor puesto en él), si se sabe.
   *
   * Da {hits: [{cell, agl, position, label, measured}], unknown, foreign, home, savedAt} o null sin
   * ruta. `unknown`: el primer lugar sin datos; `foreign`: el primero fuera de lo que cubre la FAA;
   * `home`: la celda de techo más bajo por la que regresa, si no se sabe a qué altura; `savedAt`: de
   * cuándo es lo más viejo que se usó.
   */
  check(plan, timeline, ref, tile, homeAltitude = null) {
    if (!timeline.takeoff || !timeline.segments.length) return null;
    // Siguiendo el terreno, el piloto automático va de un componente a otro 30 m sobre lo más alto.
    const terrainPlan = TerrainFollow.needed(plan);
    const hits = new Map();
    const result = { hits: [], unknown: null, foreign: null, home: null, savedAt: null };
    const ground = (point) => {
      const elevation = ref?.terrain.elevation(point) ?? null;
      return elevation === null ? null : elevation - ref.takeoffGround;
    };

    /** `from`: desde dónde se mide `altitude`: "takeoff", "ground" o "guess" (calculada sin saber el suelo). */
    const look = (label, position, altitude, from, homing = false) => {
      if (!FaaCeiling.covered(position)) {
        result.foreign ??= { position, label };
        return;
      }
      const data = tile(FaaTiles.keyOf(position));
      if (!data) {
        result.unknown ??= { position, label };
        return;
      }
      if (result.savedAt === null || data.at < result.savedAt) result.savedAt = data.at;
      const cells = FaaCeiling.near(data.cells, position, FaaCeiling.MARGIN);
      if (!cells.length) return;
      let agl = altitude;
      let measured = from === "ground";
      if (from === "takeoff") {
        const height = ground(position);
        measured = height !== null;
        if (measured) agl = altitude - height;
      }
      for (const cell of cells) {
        const id = `${cell.south.toFixed(6)} ${cell.west.toFixed(6)} ${cell.ceiling} ${cell.place}`;
        const hit = hits.get(id);
        if (!hit) hits.set(id, { cell, agl, position, label, measured });
        else {
          if (agl > hit.agl + 1e-6) Object.assign(hit, { agl, position, label });
          hit.measured &&= measured;
        }
        if (homing && homeAltitude === null && cell.ceiling !== null && FaaCeiling.verdict({ cell, agl: 0 }) !== "none") {
          if (!result.home || cell.ceiling < result.home.cell.ceiling) result.home = { cell, position, label };
        }
      }
    };

    /** Un tramo recto, con la altura en cada punto (`altitude(f)`, de 0 a 1). */
    const walk = (segment, altitude, from, homing = false) => {
      const a = segment.from.position;
      const n = Math.max(1, Math.ceil(Geo.distance(a, segment.to.position) / FaaCeiling.STEP - 1e-9));
      const proj = projection(a);
      const end = proj.toLocal(segment.to.position);
      for (let k = 0; k <= n; k++) look(segment.label, proj.toGeo({ x: (end.x * k) / n, y: (end.y * k) / n }), altitude(k / n), from, homing);
    };
    const still = (segment) => Geo.distance(segment.from.position, segment.to.position) < 0.5;
    const topOf = (segment) => Math.max(segment.from.altitude, segment.to.altitude);
    /** El regreso de DJI: el único tránsito que avanza sin velocidad de crucero del piloto automático. */
    const isHoming = (segment) => !still(segment) && segment.cruise === undefined;
    const follows = (segment) => !!segment.component && TerrainFollow.follows(segment.component);
    /** La altura sobre el despegue en un extremo de un componente; null si lo sigue y falta el suelo. */
    const overTakeoff = (segment, point) => {
      if (!follows(segment)) return point.altitude;
      const height = ground(point.position);
      return height === null ? null : point.altitude + height;
    };

    const { segments } = timeline;
    let i = 0;
    while (i < segments.length) {
      const segment = segments[i];
      if (segment.kind !== "transit") {
        const from = follows(segment) ? "ground" : "takeoff";
        // Subiendo o bajando en el lugar cuenta lo más alto.
        if (still(segment)) look(segment.label, segment.from.position, topOf(segment), from);
        else walk(segment, (f) => segment.from.altitude + (segment.to.altitude - segment.from.altitude) * f, from);
        i++;
        continue;
      }
      // Los tránsitos seguidos: el despegue y la ida al primero, de uno a otro, o el regreso.
      let end = i;
      while (end < segments.length && segments[end].kind === "transit") end++;
      const run = segments.slice(i, end);
      const before = segments[i - 1] ?? null;
      const after = segments[end] ?? null;
      i = end;
      if (!terrainPlan) {
        for (const s of run) {
          // Despegando y aterrizando cuenta lo más alto, no el metro que está en el suelo. El
          // regreso sube a su altura al salir: se cuenta entero a esa altura.
          if (still(s)) look(s.label, s.to.position, topOf(s), "takeoff");
          else if (isHoming(s)) walk(s, () => Math.max(topOf(s), homeAltitude ?? 0), "takeoff", true);
          else walk(s, () => topOf(s), "takeoff");
        }
        continue;
      }
      const start = before ? overTakeoff(before, before.to) : run[0].from.altitude;
      const beforeAltitude = before ? before.to.altitude : run[0].from.altitude;
      if (after) {
        const a = run[0].from.position;
        const b = run.at(-1).to.position;
        const arrival = overTakeoff(after, after.from);
        let clearance = null;
        if (start !== null && arrival !== null && ref) {
          try {
            clearance = TerrainFollow.highestGround(ref, a, b) + TerrainFollow.TRANSIT_CLEARANCE;
          } catch {
            // Falta el suelo de una parte del camino.
          }
        }
        // Sin el suelo se sabe lo menos que sube, no lo más: queda como medido sin terreno.
        const [cruise, from] =
          clearance === null
            ? [Math.max(beforeAltitude, after.from.altitude, TerrainFollow.TRANSIT_CLEARANCE), "guess"]
            : [Math.max(start, arrival, clearance), "takeoff"];
        const { label } = run.at(-1);
        look(label, a, cruise, from);
        for (const s of run) if (!still(s)) walk(s, () => cruise, from);
        look(label, b, cruise, from);
        continue;
      }
      for (const s of run) {
        const homing = isHoming(s);
        const back = homing ? (homeAltitude ?? MotionTimes.RTH_ALTITUDE) : 0;
        if (still(s)) {
          if (start !== null) look(s.label, s.from.position, start, "takeoff");
        } else if (start === null) walk(s, () => Math.max(beforeAltitude, back), "guess", homing);
        else walk(s, () => Math.max(start, back), "takeoff", homing);
      }
    }
    result.hits = [...hits.values()];
    return result;
  },

  /**
   * Qué pasa en una celda: "none" (no hay aprobación al instante), "over" (la ruta pasa el techo),
   * "unknown" (no se sabe el techo), "unsure" (no se sabe si aprueban al instante) o "under".
   */
  verdict({ cell, agl }) {
    if (cell.ceiling === 0 || cell.laanc === false || (cell.part107 === false && cell.recreational === false)) return "none";
    if (cell.ceiling === null) return "unknown";
    if (agl > cell.ceiling * FEET + 1e-6) return "over";
    return cell.laanc === null ? "unsure" : "under";
  },

  /**
   * Lo que dice la revisión: [{level ok|warn|bad, text, position}], lo más grave primero. Solo da un
   * "ok" cuando toda la ruta se comprobó con datos recientes y queda fuera de las celdas.
   */
  issues(result, now) {
    if (!result) return [];
    const { hits, unknown, foreign, home, savedAt } = result;
    const saved = savedAt !== null && !FaaTiles.fresh({ at: savedAt }, now) ? faaDateText(savedAt) : null;
    // Una línea por aeropuerto y por lo que pasa; pasándose del techo, una por cada techo.
    const groups = new Map();
    for (const hit of hits) {
      const kind = FaaCeiling.verdict(hit);
      const { place, laanc, part107, recreational, ceiling } = hit.cell;
      const key = [kind, place, laanc, part107, recreational, kind === "over" ? ceiling : kind === "none" ? ceiling === 0 : ""].join("|");
      const group = groups.get(key);
      const room = (h) => (h.cell.ceiling ?? 0) * FEET - h.agl;
      if (!group) groups.set(key, { kind, hit });
      else if (room(hit) < room(group.hit)) group.hit = hit;
    }
    const list = [...groups.values()].map(({ kind, hit }) => ({
      level: kind === "none" || kind === "over" ? "bad" : "warn",
      text: hitText(kind, hit),
      position: hit.position,
    }));
    if (home) {
      list.push({ level: "warn", text: `El regreso a casa sube a la altura puesta en el dron: en este espacio controlado que no pase de ${ceilingText(home.cell.ceiling)}`, position: home.position });
    }
    if (unknown) {
      const text =
        savedAt === null
          ? "No se pudo comprobar el límite de altura de la FAA: sin conexión o sin datos de esta zona"
          : `No se pudo comprobar toda la ruta con el mapa de la FAA: faltan datos en «${unknown.label}»`;
      list.push({ level: "warn", text, position: unknown.position });
    }
    if (foreign) {
      list.push({ level: "warn", text: "No se pudo comprobar el límite de altura: el mapa de la FAA solo cubre Estados Unidos y sus territorios", position: foreign.position });
    }
    if (hits.length && saved) {
      list.push({ level: "warn", text: `Los límites de la FAA son los guardados el ${saved} y pueden haber cambiado: conéctate a internet para actualizarlos` });
    } else if (!hits.length && !unknown && !foreign) {
      list.push(
        saved
          ? { level: "warn", text: `No se pudo comprobar con datos recientes: en el mapa de la FAA guardado el ${saved} la ruta queda fuera de las zonas controladas` }
          : { level: "ok", text: "Fuera de las zonas controladas del mapa de la FAA. No incluye restricciones temporales (TFR) ni otras zonas" },
      );
    }
    const rank = { bad: 0, warn: 1, ok: 2 };
    return list.sort((a, b) => rank[a.level] - rank[b.level]);
  },

  /** El número de una celda en el mapa: "200 ft / 61 m". */
  label: (cell) => (cell.ceiling === null ? "Techo sin datos" : `${cell.ceiling} ft / ${num(cell.ceiling * FEET)} m`),

  /** Lo que se lee al tocar una celda: {title, lines}. `at`: cuándo se bajó. */
  info(cell, at, now) {
    const lines = [cell.airspace ? `${cell.place}. Espacio aéreo controlado, clase ${cell.airspace}.` : `${cell.place}. Espacio aéreo controlado.`];
    const kind = FaaCeiling.verdict({ cell, agl: 0 });
    if (kind === "none") lines.push(`${NO_INSTANT(cell)}: hay que pedirla con tiempo en FAADroneZone.`);
    else if (kind === "unknown") lines.push("Hace falta autorización y no se sabe hasta qué altura la aprueban al instante.");
    else if (kind === "unsure") lines.push(`Hace falta autorización. El techo es ${ceilingText(cell.ceiling)} sobre el suelo, pero no se sabe si la aprueban al instante.`);
    else lines.push(`Con autorización LAANC aprueban al instante hasta ${ceilingText(cell.ceiling)} sobre el suelo.${whoText(cell)}`);
    if (cell.effective) lines.push(`Mapa vigente desde el ${cell.effective}.`);
    if (!FaaTiles.fresh({ at }, now)) lines.push(`Datos guardados el ${faaDateText(at)}: pueden haber cambiado.`);
    return { title: `Límite de la FAA: ${FaaCeiling.label(cell)}`, lines };
  },
};

/** "61 m (200 pies)". */
const ceilingText = (feet, decimals = 0) => `${num(feet * FEET, decimals)} m (${feet} pies)`;

/** Por qué no hay aprobación al instante. */
const NO_INSTANT = (cell) =>
  cell.ceiling === 0 ? "Aquí no hay aprobación automática (techo de 0 pies)" : cell.laanc === false ? "Este aeropuerto no usa LAANC y no hay aprobación automática" : "Aquí no hay aprobación automática";

/** Para quién es la aprobación al instante, solo si no es para todos. */
function whoText(cell) {
  if (cell.part107 === true && cell.recreational === false) return " Al instante solo con Parte 107, no por recreación.";
  if (cell.recreational === true && cell.part107 === false) return " Al instante solo por recreación, no con Parte 107.";
  return "";
}

function hitText(kind, { cell, agl, label, measured }) {
  const over = measured ? "sobre el suelo" : "sobre el despegue (sin datos del terreno para medirla sobre el suelo)";
  // Con los mismos números redondeados parecería que no se pasa: se muestran con decimales.
  let decimals = 0;
  if (kind === "over") while (decimals < 2 && num(agl, decimals) === num(cell.ceiling * FEET, decimals)) decimals++;
  const reaches = `${num(Math.max(0, agl), decimals)} m ${over}`;
  const who = whoText(cell).trimEnd().replace(/\.$/, "");
  const extra = who ? `.${who}` : "";
  switch (kind) {
    case "none": {
      const why = NO_INSTANT(cell);
      return `«${label}» entra en espacio aéreo controlado de ${cell.place}. ${why}: hay que pedirla con tiempo en FAADroneZone`;
    }
    case "over":
      return `La misión llega a ${reaches} en «${label}» y aquí, por ${cell.place}, la FAA solo aprueba al instante hasta ${ceilingText(cell.ceiling, decimals)}: baja la altura o pide la autorización con tiempo${extra}`;
    case "unknown":
      return `Espacio aéreo controlado de ${cell.place}: necesitas autorización. No se pudo comprobar hasta qué altura la aprueban al instante`;
    case "unsure":
      return `Espacio aéreo controlado de ${cell.place}: necesitas autorización. El techo es ${ceilingText(cell.ceiling)} y la misión llega a ${reaches}, pero no se pudo comprobar si la aprueban al instante`;
    default:
      return `Espacio aéreo controlado de ${cell.place}: necesitas autorización LAANC. Aquí aprueban al instante hasta ${ceilingText(cell.ceiling)} y la misión llega a ${reaches}${extra}`;
  }
}

/** Los contornos de una celda: uno, o varios si viene en partes. */
function polygonsOf(geometry) {
  if (geometry?.type === "Polygon") return [geometry.coordinates?.[0]];
  if (geometry?.type === "MultiPolygon" && Array.isArray(geometry.coordinates)) return geometry.coordinates.map((p) => p?.[0]);
  return [];
}

/** El recuadro de un contorno (las celdas son cuadrados), o null si no se entiende. */
function boxOf(ring) {
  if (!Array.isArray(ring) || ring.length < 4) return null;
  if (!ring.every((p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]) && Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90)) return null;
  const lons = ring.map((p) => p[0]);
  const lats = ring.map((p) => p[1]);
  const box = { south: Math.min(...lats), west: Math.min(...lons), north: Math.max(...lats), east: Math.max(...lons) };
  return box.north > box.south && box.east > box.west ? box : null;
}

function textOf(value) {
  const text = typeof value === "string" ? value.trim() : "";
  return text || null;
}

/** El techo en pies; null si falta o no es un número. */
function feetOf(value) {
  const feet = typeof value === "number" ? value : textOf(value) === null ? NaN : Number(value);
  return Number.isFinite(feet) && feet >= 0 ? Math.round(feet) : null;
}

/** "Luis Munoz Marin Intl (SJU)", con el segundo aeropuerto si lo hay. */
function placeOf(p) {
  const name = textOf(p.APT1_NAME);
  const code = textOf(p.APT1_FAAID) ?? textOf(p.APT1_ICAO);
  const first = name && code ? `${name} (${code})` : (name ?? code);
  const second = textOf(p.APT2_NAME);
  return [first, second === name ? null : second].filter(Boolean).join(" / ") || FaaCeiling.SOMEWHERE;
}

/** Si aprueban al instante: true, false o null si no se sabe. Con dos aeropuertos tienen que coincidir. */
function laancOf(p) {
  const flag = (v) => (v === 1 || v === "1" || v === true ? true : v === 0 || v === "0" || v === false ? false : null);
  const first = flag(p.APT1_LAANC);
  if (!textOf(p.APT2_NAME)) return first;
  return flag(p.APT2_LAANC) === first ? first : null;
}

/** Para quién aprueban al instante, según APT1_Enabled ("107-AA,107-FC,44809-AA"). */
function enabledOf(value) {
  const text = textOf(value);
  if (!text) return { part107: null, recreational: null };
  const codes = text.split(",").map((c) => c.trim().toUpperCase());
  return { part107: codes.includes("107-AA"), recreational: codes.includes("44809-AA") };
}

/** Desde cuándo vale el mapa ("12/24/2026" o milisegundos), como "24 dic 2026"; null si no se entiende. */
function effectiveOf(value) {
  if (typeof value === "number" && Number.isFinite(value)) {
    const date = new Date(value);
    return dayText(date.getUTCDate(), date.getUTCMonth(), date.getUTCFullYear());
  }
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(textOf(value) ?? "");
  if (!match) return null;
  const [, month, day, year] = match.map(Number);
  return month >= 1 && month <= 12 && day >= 1 && day <= 31 ? dayText(day, month - 1, year) : null;
}
