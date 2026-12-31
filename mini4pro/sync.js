// Sincronización con GitHub: un archivo JSON por misión en la rama "misiones" de DaniiPR/mini4pro-app,
// la misma que lee la app del teléfono. El token se guarda solo en este navegador.
import { editedAt, reconcile, stampAfter } from "./folders.js?v=20261226a";
import { normalizePlan, serializePlan } from "./planner.js?v=20261229e";

export const REPO = "DaniiPR/mini4pro-app";
export const BRANCH = "misiones";
export const FOLDER = "missions";
/**
 * Las plantillas van aparte: las versiones viejas leerían un archivo en `missions` como una misión.
 * La carpeta se llama igual en el teléfono (GitHubSync.kt).
 */
export const LIBRARY_FOLDER = "library";
export const TEMPLATES_FILE = "plantillas.json";
const API = "https://api.github.com";
/** Los archivos de una carpeta que da GitHub como mucho. */
const MAX_LISTED = 1000;
/** Dónde va una misión. El nombre va escapado: un archivo puesto a mano puede tener espacios o un #. */
const missionPath = (id) => `${FOLDER}/${encodeURIComponent(id)}.json`;

export const TOKEN_HELP_URL = "https://github.com/settings/personal-access-tokens/new";

function encodeBase64(text) {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

function decodeBase64(base64) {
  const binary = atob(base64.replace(/\s/g, ""));
  return new TextDecoder().decode(Uint8Array.from(binary, (c) => c.charCodeAt(0)));
}

function errorMessage(status, body) {
  if (status === 401) return "El token no es válido o ya expiró.";
  if (status === 403) return "El token no tiene permiso para escribir en DaniiPR/mini4pro-app (Contents: Read and write).";
  if (status === 404) return "No se encontró el repositorio o la rama de misiones. Revisa que el token incluya DaniiPR/mini4pro-app.";
  return body?.message ? `GitHub respondió: ${body.message}` : `GitHub respondió con el error ${status}.`;
}

export class GitHubSync {
  /**
   * `repo`: otro repositorio solo para pruebas; la web y el teléfono usan siempre REPO.
   * `headers`: cabeceras de más, para donde no hay navegador que las ponga (GitHub pide un User-Agent).
   */
  constructor(token, repo = REPO, headers = {}) {
    this.token = token;
    this.repo = repo;
    this.headers = headers;
  }

  async request(path, options = {}) {
    let response;
    try {
      response = await fetch(`${API}${path}`, {
        ...options,
        cache: "no-store",
        headers: {
          ...this.headers,
          Authorization: `Bearer ${this.token}`,
          Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": "2022-11-28",
          ...(options.body ? { "Content-Type": "application/json" } : {}),
        },
      });
    } catch {
      const error = new Error("Sin conexión con GitHub.");
      error.offline = true;
      throw error;
    }
    if (!response.ok) {
      const body = await response.json().catch(() => null);
      const error = new Error(errorMessage(response.status, body));
      error.status = response.status;
      throw error;
    }
    return response.status === 204 ? null : response.json();
  }

  /** Comprueba que el token puede leer la rama de misiones. */
  async check() {
    await this.request(`/repos/${this.repo}/branches/${BRANCH}`);
  }

  /**
   * Misiones guardadas en GitHub: [{ id, sha, mission }]. El id sale del nombre del archivo, como
   * en el teléfono; `mission` es null si el archivo está dañado (no se puede leer, pero existe).
   * `known`: { id: sha } ya descargados; esos no se vuelven a bajar (mission queda undefined).
   * `limit`: cuántas se bajan como mucho; las que no cupieron vuelven con `pending`.
   */
  async list(known = {}, limit = Infinity) {
    let entries;
    try {
      entries = await this.request(`/repos/${this.repo}/contents/${FOLDER}?ref=${BRANCH}`);
    } catch (error) {
      if (error.status !== 404) throw error;
      // Sin la carpeta no hay misiones, pero lo mismo contesta si el token ya no ve el repositorio o la
      // rama no está: eso es un error, no que se borraron todas.
      await this.check();
      return [];
    }
    // Con mil archivos GitHub corta la lista, y las que faltan parecerían borradas.
    if (entries.length >= MAX_LISTED) throw new Error(`Hay ${MAX_LISTED} misiones o más en GitHub y no da la lista completa: borra las que ya no uses.`);
    const files = entries.filter((entry) => entry.type === "file" && entry.name.endsWith(".json"));
    let downloads = 0;
    return Promise.all(
      files.map(async (file) => {
        const id = file.name.slice(0, -".json".length);
        if (known[id] === file.sha) return { id, sha: file.sha, mission: undefined };
        if (++downloads > limit) return { id, sha: file.sha, mission: undefined, pending: true };
        const blob = await this.request(`/repos/${this.repo}/git/blobs/${file.sha}`);
        try {
          return { id, sha: file.sha, mission: { ...normalizePlan(JSON.parse(decodeBase64(blob.content))), id } };
        } catch {
          return { id, sha: file.sha, mission: null }; // Un archivo dañado no detiene la sincronización.
        }
      }),
    );
  }

  /** Guarda una misión y devuelve el sha nuevo del archivo. */
  async save(mission, sha) {
    const body = {
      message: `Misión: ${mission.name}`,
      content: encodeBase64(serializePlan(mission)),
      branch: BRANCH,
      ...(sha ? { sha } : {}),
    };
    const result = await this.request(`/repos/${this.repo}/contents/${missionPath(mission.id)}`, {
      method: "PUT",
      body: JSON.stringify(body),
    });
    return result.content.sha;
  }

  async remove(id, sha, name) {
    await this.request(`/repos/${this.repo}/contents/${missionPath(id)}`, {
      method: "DELETE",
      body: JSON.stringify({ message: `Borra misión: ${name}`, sha, branch: BRANCH }),
    });
  }

  /**
   * El archivo de las plantillas: { sha, text }. `sha` es null si todavía no existe; `text` queda
   * undefined si es el mismo de `known` (no se vuelve a bajar) y null si no se puede leer.
   */
  async readTemplates(known = null) {
    let entries;
    try {
      entries = await this.request(`/repos/${this.repo}/contents/${LIBRARY_FOLDER}?ref=${BRANCH}`);
    } catch (error) {
      if (error.status === 404) return { sha: null, text: null };
      throw error;
    }
    const file = Array.isArray(entries) ? entries.find((entry) => entry.type === "file" && entry.name === TEMPLATES_FILE) : null;
    if (!file) return { sha: null, text: null };
    if (known === file.sha) return { sha: file.sha, text: undefined };
    const blob = await this.request(`/repos/${this.repo}/git/blobs/${file.sha}`);
    try {
      return { sha: file.sha, text: decodeBase64(blob.content) };
    } catch {
      return { sha: file.sha, text: null };
    }
  }

  /** Guarda el archivo de las plantillas y devuelve su sha nuevo. */
  async saveTemplates(text, sha) {
    const result = await this.request(`/repos/${this.repo}/contents/${LIBRARY_FOLDER}/${TEMPLATES_FILE}`, {
      method: "PUT",
      body: JSON.stringify({ message: "Plantillas de ajustes", content: encodeBase64(text), branch: BRANCH, ...(sha ? { sha } : {}) }),
    });
    return result.content.sha;
  }
}

/**
 * Lee lo que este navegador tiene guardado: { state, damaged }. Una misión que no se puede leer no se
 * lleva a las demás: se olvida su sha para que baje otra vez de GitHub, y `damaged` trae el texto entero
 * como estaba, para apartarlo antes de guardar encima. Es null si todo se leyó.
 */
export function readState(text) {
  const state = { missions: {}, shas: {}, dirty: {}, deleted: {} };
  if (!text) return { state, damaged: null };
  let saved = null;
  try {
    saved = JSON.parse(text);
  } catch {
    // Cortado o dañado: se empieza de cero.
  }
  if (!saved?.missions) return { state, damaged: text };
  Object.assign(state, { ...saved, missions: {} });
  let damaged = null;
  for (const [id, mission] of Object.entries(saved.missions)) {
    try {
      // Las misiones de antes (un solo mapa u órbita, o sin algún parámetro nuevo) se vuelven planes completos.
      state.missions[id] = normalizePlan(mission);
    } catch {
      damaged = text;
      delete state.shas[id];
      delete state.dirty[id];
    }
  }
  return { state, damaged };
}

/**
 * Trae a `state` lo que guardó otra pestaña (`other`): cada una guarda la lista entera, y sin esto la
 * última en guardar borraría las misiones nuevas de la otra. De cada misión queda la más nueva.
 */
export function adoptState(state, other) {
  for (const [id, name] of Object.entries(other.deleted)) {
    if (!state.missions[id] || state.dirty[id]) continue;
    state.deleted[id] = name;
    delete state.missions[id];
  }
  for (const [id, mission] of Object.entries(other.missions)) {
    const mine = state.missions[id];
    if (mine ? mission.updatedAt <= mine.updatedAt : id in state.deleted) continue;
    state.missions[id] = mission;
    for (const key of ["shas", "dirty"]) {
      if (other[key][id]) state[key][id] = other[key][id];
      else delete state[key][id];
    }
  }
}

/**
 * La misión que se borró, de vuelta. Lleva una hora nueva para que otra pestaña o aparato que ya vio el
 * borrado no la borre otra vez, pero no cuenta como edición: queda en su sitio de la lista.
 */
export function restored(plan, now = Date.now()) {
  const at = stampAfter(plan.updatedAt, now);
  return { ...plan, updatedAt: at, folderMove: { at, editedAt: editedAt(plan) } };
}

/**
 * Junta las misiones de este navegador con las de GitHub.
 * - state.missions: { id: misión } en este navegador
 * - state.shas: { id: sha } de la última versión sincronizada de cada misión
 * - state.dirty: { id: true } misiones cambiadas aquí que faltan por subir
 * - state.deleted: { id: nombre } misiones borradas aquí que faltan por borrar en GitHub
 * Si la misma misión cambió en los dos lados, gana la que se editó más recientemente; moverla de
 * carpeta no cuenta como edición (ver reconcile). Si aquí se borró y en otro aparato se editó, vuelve.
 * Devuelve { blocked }: los nombres de las que cambiaron aquí y no se subieron, porque su archivo en
 * GitHub no se entiende (está dañado o es de una versión más nueva) y no se pisa.
 */
export async function syncAll(sync, state) {
  // Las que ya están aquí con el mismo sha no se vuelven a descargar.
  const known = Object.fromEntries(Object.entries(state.shas).filter(([id]) => state.missions[id]));
  const remote = await sync.list(known);
  const remoteIds = new Set();
  const blocked = [];

  for (const { id, sha, mission } of remote) {
    // Un archivo dañado cuenta como que existe (así no se borra la copia de aquí), pero no se usa.
    remoteIds.add(id);
    const local = state.missions[id];
    // Cambió después de lo último que se vio aquí: se borró una versión vieja y no se pierde la nueva.
    if (id in state.deleted && state.shas[id] && state.shas[id] !== sha) {
      delete state.deleted[id];
      delete state.shas[id];
    }
    if (id in state.deleted) {
      await sync.remove(id, sha, state.deleted[id]);
      delete state.deleted[id];
      delete state.shas[id];
    } else if (local && state.shas[id] === sha) {
      if (state.dirty[id]) await upload(sync, state, local, sha);
    } else if (!mission) {
      if (local && state.dirty[id]) blocked.push(local.name);
    } else if (!local) {
      state.missions[id] = mission;
      state.shas[id] = sha;
    } else {
      // Sin saber qué versión se bajó, lo de aquí puede ser un cambio sin subir.
      const winner = state.dirty[id] || !state.shas[id] ? reconcile(local, mission) : mission;
      if (winner === mission) {
        state.missions[id] = mission;
        state.shas[id] = sha;
        delete state.dirty[id];
      } else if (winner === local) {
        await upload(sync, state, local, sha);
      } else {
        await uploadMerged(sync, state, local, winner, sha);
      }
    }
  }

  for (const id of Object.keys(state.missions)) {
    // O se borró aquí mientras subían las de antes.
    if (remoteIds.has(id) || !state.missions[id]) continue;
    if (state.shas[id] && !state.dirty[id]) {
      // Estaba sincronizada y ya no está en GitHub: se borró desde el teléfono.
      delete state.missions[id];
      delete state.shas[id];
    } else {
      await upload(sync, state, state.missions[id]);
      remoteIds.add(id);
    }
  }
  for (const id of Object.keys(state.deleted)) if (!remoteIds.has(id)) delete state.deleted[id];
  return { blocked };
}

/** Sube una misión. Si se editó otra vez o se borró mientras subía, queda pendiente para la próxima vuelta. */
async function upload(sync, state, mission, sha) {
  const newSha = await sync.save(mission, sha);
  state.shas[mission.id] = newSha;
  const latest = state.missions[mission.id];
  if (!latest) state.deleted[mission.id] = mission.name;
  else if (latest.updatedAt === mission.updatedAt) delete state.dirty[mission.id];
}

/**
 * Sube `merged`, que junta lo de aquí (`local`) con lo de GitHub, y la deja también aquí. Si se
 * editó mientras subía no se toca nada: la próxima vuelta la junta otra vez con lo que se subió.
 */
async function uploadMerged(sync, state, local, merged, sha) {
  const newSha = await sync.save(merged, sha);
  if (state.missions[merged.id]?.updatedAt !== local.updatedAt) return;
  state.missions[merged.id] = merged;
  state.shas[merged.id] = newSha;
  delete state.dirty[merged.id];
}
