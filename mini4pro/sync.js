// Sincronización con GitHub: un archivo JSON por misión en la rama "misiones" de DaniiPR/mini4pro-app,
// la misma que lee la app del teléfono. El token se guarda solo en este navegador.
import { normalizePlan, serializePlan } from "./planner.js?v=20261225rdron";

export const REPO = "DaniiPR/mini4pro-app";
export const BRANCH = "misiones";
export const FOLDER = "missions";
const API = "https://api.github.com";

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
  /** `repo`: otro repositorio solo para pruebas; la web y el teléfono usan siempre REPO. */
  constructor(token, repo = REPO) {
    this.token = token;
    this.repo = repo;
  }

  async request(path, options = {}) {
    let response;
    try {
      response = await fetch(`${API}${path}`, {
        ...options,
        cache: "no-store",
        headers: {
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
   */
  async list(known = {}) {
    let entries;
    try {
      entries = await this.request(`/repos/${this.repo}/contents/${FOLDER}?ref=${BRANCH}`);
    } catch (error) {
      if (error.status === 404) return [];
      throw error;
    }
    const files = entries.filter((entry) => entry.type === "file" && entry.name.endsWith(".json"));
    return Promise.all(
      files.map(async (file) => {
        const id = file.name.slice(0, -".json".length);
        if (known[id] === file.sha) return { id, sha: file.sha, mission: undefined };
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
    const result = await this.request(`/repos/${this.repo}/contents/${FOLDER}/${mission.id}.json`, {
      method: "PUT",
      body: JSON.stringify(body),
    });
    return result.content.sha;
  }

  async remove(id, sha, name) {
    await this.request(`/repos/${this.repo}/contents/${FOLDER}/${id}.json`, {
      method: "DELETE",
      body: JSON.stringify({ message: `Borra misión: ${name}`, sha, branch: BRANCH }),
    });
  }
}

/**
 * Junta las misiones de este navegador con las de GitHub.
 * - state.missions: { id: misión } en este navegador
 * - state.shas: { id: sha } de la última versión sincronizada de cada misión
 * - state.dirty: { id: true } misiones cambiadas aquí que faltan por subir
 * - state.deleted: { id: nombre } misiones borradas aquí que faltan por borrar en GitHub
 * Si la misma misión cambió en los dos lados, gana la que se editó más recientemente.
 */
export async function syncAll(sync, state) {
  // Las que ya están aquí con el mismo sha no se vuelven a descargar.
  const known = Object.fromEntries(Object.entries(state.shas).filter(([id]) => state.missions[id]));
  const remote = await sync.list(known);
  const remoteIds = new Set();

  for (const { id, sha, mission } of remote) {
    // Un archivo dañado cuenta como que existe (así no se borra la copia de aquí), pero no se usa.
    remoteIds.add(id);
    const local = state.missions[id];
    if (id in state.deleted) {
      await sync.remove(id, sha, state.deleted[id]);
      delete state.deleted[id];
      delete state.shas[id];
    } else if (local && state.shas[id] === sha) {
      if (state.dirty[id]) await upload(sync, state, local, sha);
    } else if (!mission) {
      continue;
    } else if (!local) {
      state.missions[id] = mission;
      state.shas[id] = sha;
    } else if (state.dirty[id] && local.updatedAt > mission.updatedAt) {
      await upload(sync, state, local, sha);
    } else {
      state.missions[id] = mission;
      state.shas[id] = sha;
      delete state.dirty[id];
    }
  }

  for (const id of Object.keys(state.missions)) {
    if (remoteIds.has(id)) continue;
    if (state.shas[id] && !state.dirty[id]) {
      // Estaba sincronizada y ya no está en GitHub: se borró desde el teléfono.
      delete state.missions[id];
      delete state.shas[id];
    } else {
      await upload(sync, state, state.missions[id]);
    }
  }
  for (const id of Object.keys(state.deleted)) if (!remoteIds.has(id)) delete state.deleted[id];
}

/** Sube una misión. Si se editó otra vez mientras subía, queda pendiente para la próxima vuelta. */
async function upload(sync, state, mission, sha) {
  const newSha = await sync.save(mission, sha);
  state.shas[mission.id] = newSha;
  if (state.missions[mission.id]?.updatedAt === mission.updatedAt) delete state.dirty[mission.id];
}
