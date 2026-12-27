// Los contornos de los edificios de OpenStreetMap, para escoger una casa tocándola en vez de marcar
// sus esquinas. Sin pantalla: baja los de un cuadro del mapa y recuerda los que ya bajó. Igual que
// Buildings.kt de la app.
import { Geo, projection } from "./planner.js?v=20261226a";

/** Los servidores públicos de Overpass, en orden: si uno no contesta se prueba el otro. */
const SERVERS = ["https://overpass-api.de/api/interpreter", "https://overpass.private.coffee/api/interpreter"];
/** Más grande que esto (grados de alto) son demasiados edificios para una consulta: hay que acercarse. */
const MAX_SPAN = 0.02;
const TIMEOUT = 15_000;
/** Cuánto se espera al primero antes de preguntarle también al otro (ms). */
const PATIENCE = 2500;

const inside = (outer, inner) => outer[0] <= inner[0] && outer[1] <= inner[1] && outer[2] >= inner[2] && outer[3] >= inner[3];

/** Si `point` cae dentro del contorno. */
export function contains(outline, [lat, lon]) {
  let hit = false;
  for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
    const [a, b] = [outline[i], outline[j]];
    if (a[0] > lat !== b[0] > lat && lon < ((b[1] - a[1]) * (lat - a[0])) / (b[0] - a[0]) + a[1]) hit = !hit;
  }
  return hit;
}

const positive = (text) => {
  const value = Number.parseFloat(String(text ?? "").replace(",", "."));
  return value > 0 ? value : null;
};

/** Los edificios de una respuesta de Overpass: [{ id, outline, area, floors, height }], del más pequeño al más grande. */
export function readBuildings(json) {
  const list = [];
  const add = (id, geometry, tags) => {
    const outline = (geometry ?? []).filter(Boolean).map(({ lat, lon }) => [lat, lon]);
    // OpenStreetMap repite el primer punto al final.
    if (outline.length > 1 && outline[0][0] === outline.at(-1)[0] && outline[0][1] === outline.at(-1)[1]) outline.pop();
    if (outline.length < 3) return;
    list.push({ id, outline, area: Geo.area(outline), floors: positive(tags?.["building:levels"]), height: positive(tags?.height) });
  };
  for (const e of json?.elements ?? []) {
    if (!e.tags?.building || e.tags.building === "no") continue;
    if (e.type === "way") add(`w${e.id}`, e.geometry, e.tags);
    // Un edificio con patio: su contorno de afuera, si viene en una sola pieza.
    else if (e.type === "relation") {
      const outer = (e.members ?? []).filter((m) => m.type === "way" && m.role === "outer");
      if (outer.length === 1) add(`r${e.id}`, outer[0].geometry, e.tags);
    }
  }
  // Así, al tocar una casa dentro de un contorno más grande, gana la casa.
  return list.sort((a, b) => a.area - b.area);
}

export const queryFor = ([south, west, north, east]) =>
  `[out:json][timeout:10];(way[building](${[south, west, north, east].map((v) => v.toFixed(5)).join(",")});relation[building](${[south, west, north, east].map((v) => v.toFixed(5)).join(",")}););out tags geom;`;

export function createBuildings({ fetch = globalThis.fetch.bind(globalThis), servers = SERVERS } = {}) {
  const byId = new Map();
  let loaded = [];
  let waiting = null;

  async function from(server, box, signal) {
    const response = await fetch(server, {
      method: "POST",
      body: new URLSearchParams({ data: queryFor(box) }),
      signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT)]),
    });
    if (!response.ok) throw new Error(`Overpass ${response.status}`);
    return readBuildings(await response.json());
  }

  /** Son servidores gratis y a veces uno está lleno: si el primero falla o tarda, se pide también al otro y gana el que llegue. */
  function ask(box, signal) {
    const done = new AbortController();
    const both = AbortSignal.any([signal, done.signal]);
    const tries = servers.reduce((list, server, i) => {
      const before = list.at(-1);
      list.push(
        i === 0
          ? from(server, box, both)
          : Promise.race([before.then(() => new Promise(() => {}), () => {}), new Promise((resolve) => setTimeout(resolve, PATIENCE * i))]).then(() => from(server, box, both)),
      );
      return list;
    }, []);
    return Promise.any(tries)
      .catch((error) => {
        throw signal.aborted ? new DOMException("Se pidió otro cuadro", "AbortError") : error.errors[0];
      })
      .finally(() => done.abort());
  }

  return {
    /** Los que ya se bajaron, del más pequeño al más grande. */
    all: () => [...byId.values()].sort((a, b) => a.area - b.area),
    at: (point) => [...byId.values()].filter((b) => contains(b.outline, point)).sort((a, b) => a.area - b.area)[0] ?? null,
    /**
     * Trae los de `box` ([sur, oeste, norte, este]) con aire alrededor. Devuelve true si llegó algo
     * nuevo, false si ya estaban o el cuadro es muy grande. Pedir otro cuadro deja de esperar el anterior.
     */
    async load(box) {
      if (box[2] - box[0] > MAX_SPAN || loaded.some((b) => inside(b, box))) return false;
      const [h, w] = [(box[2] - box[0]) / 3, (box[3] - box[1]) / 3];
      const wide = [box[0] - h, box[1] - w, box[2] + h, box[3] + w];
      waiting?.abort();
      const mine = (waiting = new AbortController());
      const found = await ask(wide, mine.signal);
      for (const b of found) byId.set(b.id, b);
      loaded = [...loaded.slice(-20), wide];
      return true;
    },
  };
}

/** Corre un contorno `x` metros al este y `y` al norte. */
export function shifted(outline, { x, y }) {
  if (!x && !y) return outline;
  const pr = projection(outline[0]);
  return outline.map((p) => {
    const v = pr.toLocal(p);
    return pr.toGeo({ x: v.x + x, y: v.y + y });
  });
}
