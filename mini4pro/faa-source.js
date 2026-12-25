// Baja la cuadrícula de alturas de la FAA y la guarda en este navegador: se pide una vez por lugar,
// dura 7 días y sin conexión se usa lo guardado, aunque esté vencido (la revisión dice la fecha).
// A la FAA solo se le manda el recuadro que se mira. Igual que FaaSource.kt de la app.
import { FaaTiles } from "./faa.js?v=20261225x";

const KEY = "mini4pro.faa.v1";
/** Lo más que ocupa lo guardado (letras): el espacio del navegador es sobre todo para las misiones. */
const MAX_STORED = 500_000;
/** Tras un fallo no se vuelve a pedir hasta después de esto (ms). */
const RETRY_MS = 30_000;
const TIMEOUT_MS = 25_000;

async function fetchJson(url) {
  const response = await fetch(url, { credentials: "omit", referrerPolicy: "no-referrer", signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

/** `storage`: {get(clave), set(clave, valor)}. `getJson` y `now` se cambian en las pruebas. */
export function createFaaSource({ storage, getJson = fetchJson, now = Date.now }) {
  /** baldosa → {at, cells, used (cuándo hizo falta por última vez)} */
  const tiles = new Map();
  /** baldosa → la promesa de su bloque mientras baja */
  const loading = new Map();
  /** baldosa → cuándo falló */
  const failed = new Map();

  try {
    const saved = JSON.parse(storage.get(KEY)) ?? {};
    for (const [key, json] of Object.entries(saved)) {
      const tile = FaaTiles.decode(json);
      if (tile) tiles.set(key, { ...tile, used: json.used ?? tile.at });
    }
  } catch {
    // Lo guardado está dañado: se baja de nuevo.
  }

  /** Guarda primero lo usado hace menos, hasta llenar el espacio. */
  function persist() {
    const saved = {};
    let size = 0;
    for (const [key, tile] of [...tiles].sort((a, b) => b[1].used - a[1].used)) {
      const json = { ...FaaTiles.encode(tile), used: tile.used };
      size += JSON.stringify(json).length + key.length + 4;
      if (size > MAX_STORED) break;
      saved[key] = json;
    }
    storage.set(KEY, JSON.stringify(saved));
  }

  function load(block) {
    const keys = Object.keys(FaaTiles.split(block, []));
    const promise = FaaTiles.read(block, getJson)
      .then((loaded) => {
        const at = now();
        for (const [key, cells] of Object.entries(loaded)) {
          tiles.set(key, { at, cells, used: at });
          failed.delete(key);
        }
        persist();
      })
      .catch((error) => {
        console.warn("Sin los límites de la FAA:", error);
        for (const key of keys) failed.set(key, now());
      })
      .finally(() => keys.forEach((key) => loading.delete(key)));
    keys.forEach((key) => loading.set(key, promise));
  }

  const source = {
    /** La baldosa bajada (aunque sea vieja), o null: es lo que pide FaaCeiling.check. */
    tile: (key) => tiles.get(key) ?? null,

    /**
     * Baja lo que falte o esté viejo de `keys`, sin repetir lo que ya se está bajando ni lo que
     * acaba de fallar. `onDone` llega cuando termina, haya podido o no; no llega si no faltaba nada.
     */
    ensure(keys, onDone = () => {}) {
      const time = now();
      const missing = [];
      for (const key of keys) {
        const tile = tiles.get(key);
        if (tile) tile.used = time;
        if (FaaTiles.fresh(tile, time) || loading.has(key) || time - (failed.get(key) ?? -Infinity) < RETRY_MS) continue;
        missing.push(key);
      }
      FaaTiles.blocks(missing).forEach(load);
      const waiting = new Set(keys.map((key) => loading.get(key)).filter(Boolean));
      if (waiting.size) Promise.all(waiting).then(onDone);
    },

    /** Si alguna de `keys` se está bajando y todavía no hay nada guardado de ella. */
    pending: (keys) => keys.some((key) => !tiles.has(key) && loading.has(key)),
    loading: (keys) => keys.some((key) => loading.has(key)),

    /** Olvida los fallos, para volver a pedir enseguida (por ejemplo, al volver la conexión). */
    retry: () => failed.clear(),
  };
  return source;
}
