// Dónde guarda las misiones el servidor MCP: en GitHub, en la misma rama "misiones" que usan la web
// y el teléfono (así lo que crea el asistente aparece en los dos al sincronizar), o en memoria para
// las pruebas.
import { normalizePlan } from "../planner.js";
import { BRANCH, FOLDER, GitHubSync, REPO } from "../sync.js";

/** Un id de misión es el nombre de su archivo: nada de barras ni puntos sueltos. */
export const isMissionId = (id) => typeof id === "string" && /^[\w-]{1,80}$/.test(id);

function decodeBase64(base64) {
  const binary = atob(base64.replace(/\s/g, ""));
  return new TextDecoder().decode(Uint8Array.from(binary, (c) => c.charCodeAt(0)));
}

/**
 * Las misiones en GitHub. list() recuerda las que ya bajó por su sha, así listar otra vez solo baja
 * las que cambiaron (en la web, en el teléfono o aquí).
 * - headers: cabeceras de más para GitHub (ver GitHubSync)
 * - limit: cuántas misiones baja list() de una vez, donde los pedidos por llamada tienen tope. Las que
 *   faltan se cuentan en `pending` y llegan en las próximas llamadas.
 */
export class GitHubStore {
  constructor(token, repo = REPO, { headers, limit } = {}) {
    this.sync = new GitHubSync(token, repo, headers);
    this.limit = limit;
    this.cache = {};
    this.pending = 0;
  }

  /** [{ id, sha, mission }]; mission es null si el archivo está dañado. */
  async list() {
    const known = Object.fromEntries(Object.entries(this.cache).map(([id, entry]) => [id, entry.sha]));
    const listed = await this.sync.list(known, this.limit);
    const entries = listed.filter((entry) => !entry.pending);
    this.pending = listed.length - entries.length;
    const cache = {};
    for (const { id, sha, mission } of entries) cache[id] = mission === undefined ? this.cache[id] : { sha, mission };
    this.cache = cache;
    return entries.map(({ id }) => ({ id, ...cache[id] }));
  }

  /** { sha, mission } de una misión, o null si no existe. */
  async get(id) {
    if (!isMissionId(id)) return null;
    let file;
    try {
      file = await this.sync.request(`/repos/${this.sync.repo}/contents/${FOLDER}/${id}.json?ref=${BRANCH}`);
    } catch (error) {
      if (error.status === 404) return null;
      throw error;
    }
    // Los archivos de más de 1 MB vienen sin contenido: se bajan por su blob.
    const content = file.content || (await this.sync.request(`/repos/${this.sync.repo}/git/blobs/${file.sha}`)).content;
    let mission;
    try {
      mission = { ...normalizePlan(JSON.parse(decodeBase64(content))), id };
    } catch {
      throw new Error(`El archivo de la misión ${id} está dañado y no se puede leer.`);
    }
    this.cache[id] = { sha: file.sha, mission };
    return { sha: file.sha, mission };
  }

  /** Guarda (sha = la versión que se cambió; sin sha, una misión nueva) y devuelve el sha nuevo. */
  async save(mission, sha) {
    const newSha = await this.sync.save(mission, sha);
    this.cache[mission.id] = { sha: newSha, mission };
    return newSha;
  }
}

/** Las misiones en memoria, para las pruebas y para probar el servidor sin GitHub. */
export class MemoryStore {
  constructor(missions = []) {
    this.files = new Map();
    this.counter = 0;
    for (const mission of missions) this.files.set(mission.id, { sha: this.nextSha(), mission: structuredClone(mission) });
  }

  nextSha() {
    return `sha${++this.counter}`;
  }

  async list() {
    return [...this.files].map(([id, { sha, mission }]) => ({ id, sha, mission: structuredClone(mission) }));
  }

  async get(id) {
    const file = this.files.get(id);
    return file ? { sha: file.sha, mission: structuredClone(file.mission) } : null;
  }

  async save(mission, sha) {
    const current = this.files.get(mission.id);
    // Como GitHub: cambiar una versión que ya no es la última es un conflicto.
    if ((current && current.sha !== sha) || (!current && sha)) {
      const error = new Error("La misión cambió mientras tanto");
      error.status = 409;
      throw error;
    }
    const next = this.nextSha();
    this.files.set(mission.id, { sha: next, mission: structuredClone(mission) });
    return next;
  }
}
