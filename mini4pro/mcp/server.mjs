#!/usr/bin/env node
// Servidor MCP del planificador Mini 4 Pro por stdio: lo arrancan Claude Desktop (como extensión
// .mcpb), Claude Code, VS Code y otros clientes MCP en la PC.
//   GITHUB_TOKEN        el mismo token de la sincronización (Contents: Read and write en DaniiPR/mini4pro-app)
//   PERMITIR_CAMBIOS    "false" para que el asistente solo pueda ver y estimar
//   MINI4PRO_ALMACEN    "memoria" para probar sin GitHub (nada se guarda)
//   MINI4PRO_REPO       otro repositorio, solo para pruebas
import { createInterface } from "node:readline";
import { webcrypto } from "node:crypto";
import { ToolError, createMcpServer } from "./rpc.mjs";
import { GitHubStore, MemoryStore } from "./store.mjs";
import { INSTRUCTIONS, SITE, VERSION, createTools } from "./tools.mjs";

globalThis.crypto ??= webcrypto;

const env = process.env;
const log = (text) => process.stderr.write(`[mini4pro] ${text}\n`);

/** Un valor de la configuración que quedó sin poner (Claude Desktop deja "${user_config.x}" tal cual). */
const unset = (value) => !value || /^\$\{.*\}$/.test(value.trim());
const token = [env.GITHUB_TOKEN, env.MINI4PRO_GITHUB_TOKEN].find((value) => !unset(value))?.trim();
const changes = env.PERMITIR_CAMBIOS ?? env.MINI4PRO_PERMITIR_CAMBIOS;
const readOnly = !unset(changes) && /^(false|0|no|off)$/i.test(changes.trim());

const missingToken = () => {
  throw new ToolError(
    "Falta el token de GitHub del conector: ponlo en Claude > Ajustes > Extensiones > Mini4Pro (es el mismo de «Conectar teléfono» en la web, con Contents: Read and write en DaniiPR/mini4pro-app).",
  );
};

let store;
if (env.MINI4PRO_ALMACEN === "memoria") store = new MemoryStore();
else if (token) store = new GitHubStore(token, unset(env.MINI4PRO_REPO) ? undefined : env.MINI4PRO_REPO);
else store = { list: missingToken, get: missingToken, save: missingToken };

/** Compara "1.2.3" con "1.10.0" número por número. */
const newer = (a, b) => {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  return false;
};

/** Si en la web hay una versión más nueva del conector, se avisa una vez. */
async function notice() {
  if (env.MINI4PRO_ALMACEN === "memoria") return null;
  const response = await fetch(`${SITE}mcp/version.json`, { cache: "no-store", signal: AbortSignal.timeout(4000) });
  if (!response.ok) return null;
  const { version } = await response.json();
  if (typeof version !== "string" || !newer(version, VERSION)) return null;
  return `Hay una versión nueva del conector Mini4Pro (${version}; esta es ${VERSION}). Descárgala en ${SITE}#asistentes e instálala encima. Díselo al usuario.`;
}

const handle = createMcpServer({
  info: { name: "mini4pro", title: "Mini4Pro (planificador de misiones)", version: VERSION },
  instructions: INSTRUCTIONS,
  tools: createTools({ store, readOnly, notice }),
  log,
});

const write = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);
let pending = 0;
let closed = false;

createInterface({ input: process.stdin, crlfDelay: Infinity })
  .on("line", async (line) => {
    if (!line.trim()) return;
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      write({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "JSON inválido" } });
      return;
    }
    pending++;
    try {
      const response = await handle(message);
      if (response) write(response);
    } catch (error) {
      log(error?.stack ?? String(error));
      if (message?.id !== undefined && message?.id !== null) write({ jsonrpc: "2.0", id: message.id, error: { code: -32603, message: "Error interno" } });
    } finally {
      pending--;
      if (closed && pending === 0) process.exit(0);
    }
  })
  .on("close", () => {
    closed = true;
    if (pending === 0) process.exit(0);
  });

log(`v${VERSION} listo (${store instanceof MemoryStore ? "en memoria" : token ? "GitHub" : "sin token"}${readOnly ? ", solo lectura" : ""})`);
