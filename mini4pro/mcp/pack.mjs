// Arma la extensión de Claude Desktop (mini4pro.mcpb, un zip con manifest.json) y version.json, que
// la web publica para descargarla. Correr después de cambiar algo de SOURCES (planner.js, sync.js, mcp/…):
//   node mini4pro/mcp/pack.mjs
// Si el contenido cambió, sube solo la versión (el último número) para que el conector instalado
// avise que hay una nueva. Sin dependencias: el zip se escribe aquí mismo.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { deflateRawSync, inflateRawSync } from "node:zlib";

const MCP = fileURLToPath(new URL(".", import.meta.url));
const ROOT = fileURLToPath(new URL("..", import.meta.url));

/** Lo que va en la extensión, con su ruta dentro del zip (la misma que en el repositorio, desde mini4pro/). */
export const SOURCES = [
  "planner.js",
  "exclusions.js",
  "folders.js",
  "ground-control.js",
  "waypoints.js",
  "hyperlapse.js",
  "sync.js",
  "mcp/rpc.mjs",
  "mcp/store.mjs",
  "mcp/tools.mjs",
  "mcp/server.mjs",
  "mcp/README.md",
];
export const BUNDLE = `${MCP}mini4pro.mcpb`;
export const VERSION_FILE = `${MCP}version.json`;

/** Una huella del código de la extensión: cambia si cambia cualquier archivo. */
export function sourceHash() {
  const hash = createHash("sha256");
  for (const path of SOURCES) hash.update(`${path}\0`).update(readFileSync(`${ROOT}${path}`)).update("\0");
  return hash.digest("hex").slice(0, 16);
}

export function manifest(version, tools) {
  return {
    manifest_version: "0.3",
    name: "mini4pro",
    display_name: "Mini4Pro: misiones del Mini 4 Pro",
    version,
    description: "Ver, crear, cambiar y estimar las misiones del planificador Mini 4 Pro (web y app) desde Claude.",
    long_description:
      "Conecta Claude con el planificador de misiones del DJI Mini 4 Pro (https://daniipr.github.io/mini4pro/). Las misiones se guardan en GitHub, en la misma rama que sincronizan la web y la app del teléfono, así lo que crea Claude aparece en los dos. Usa los mismos cálculos de la web para la duración, las fotos, el GSD y los avisos. No puede borrar misiones ni volar.",
    author: { name: "DaniiPR", url: "https://github.com/DaniiPR" },
    homepage: "https://daniipr.github.io/mini4pro/",
    icon: "icon.png",
    server: {
      type: "node",
      entry_point: "mini4pro/mcp/server.mjs",
      mcp_config: {
        command: "node",
        args: ["${__dirname}/mini4pro/mcp/server.mjs"],
        env: { GITHUB_TOKEN: "${user_config.github_token}", PERMITIR_CAMBIOS: "${user_config.permitir_cambios}" },
      },
    },
    tools: tools.map(({ name, description }) => ({ name, description: description.split("\n")[0] })),
    keywords: ["dji", "mini 4 pro", "drone", "misiones", "fotogrametría", "dronelink"],
    compatibility: { platforms: ["win32", "darwin", "linux"], runtimes: { node: ">=18.0.0" } },
    user_config: {
      github_token: {
        type: "string",
        title: "Token de GitHub",
        description:
          "El mismo de «Conectar teléfono» en la web (botón «Copiar token» en Asistentes de IA): fine-grained, solo DaniiPR/mini4pro-app, Contents: Read and write.",
        sensitive: true,
        required: true,
      },
      permitir_cambios: {
        type: "boolean",
        title: "Permitir cambios",
        description: "Apagado, Claude solo puede ver y estimar misiones (no crear ni cambiar).",
        default: true,
        required: false,
      },
    },
  };
}

// ---------- Zip ----------

/** Fecha fija (2026-01-01) para que el mismo contenido dé el mismo zip. */
const DOS_TIME = 0;
const DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1;

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** files: [[nombre, Buffer]] → Buffer del zip (deflate). */
export function writeZip(files) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, data] of files) {
    const nameBytes = Buffer.from(name, "utf8");
    const compressed = deflateRawSync(data, { level: 9 });
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // nombres en UTF-8
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    locals.push(local, nameBytes, compressed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(0x031e, 4); // hecho en Unix, versión 3.0
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(DOS_TIME, 12);
    central.writeUInt16LE(DOS_DATE, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE((0o100644 << 16) >>> 0, 38); // -rw-r--r--
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBytes);
    offset += 30 + nameBytes.length + compressed.length;
  }
  const centralSize = centrals.reduce((sum, b) => sum + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, ...centrals, end]);
}

/** Lee un zip escrito por writeZip (o cualquiera sin zip64): Map nombre → Buffer. */
export function readZip(buffer) {
  const end = buffer.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = buffer.readUInt16LE(end + 10);
  let at = buffer.readUInt32LE(end + 16);
  const files = new Map();
  for (let i = 0; i < count; i++) {
    const method = buffer.readUInt16LE(at + 10);
    const size = buffer.readUInt32LE(at + 20);
    const nameLength = buffer.readUInt16LE(at + 28);
    const extraLength = buffer.readUInt16LE(at + 30);
    const commentLength = buffer.readUInt16LE(at + 32);
    const local = buffer.readUInt32LE(at + 42);
    const name = buffer.toString("utf8", at + 46, at + 46 + nameLength);
    const start = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
    const data = buffer.subarray(start, start + size);
    files.set(name, method === 8 ? inflateRawSync(data) : Buffer.from(data));
    at += 46 + nameLength + extraLength + commentLength;
  }
  return files;
}

// ---------- Armar ----------

const bump = (version) => version.replace(/(\d+)$/, (n) => String(Number(n) + 1));
const newer = (a, b) => {
  const [pa, pb] = [a, b].map((v) => v.split(".").map(Number));
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] > pb[i];
  return false;
};

async function pack() {
  const toolsFile = `${MCP}tools.mjs`;
  const previous = (() => {
    try {
      return JSON.parse(readFileSync(VERSION_FILE, "utf8"));
    } catch {
      return null;
    }
  })();
  let { VERSION } = await import(pathToFileURL(toolsFile).href);
  if (previous && previous.hash !== sourceHash() && !newer(VERSION, previous.version)) {
    // Cambió el contenido: versión nueva, para que el conector instalado avise.
    const next = bump(previous.version);
    writeFileSync(toolsFile, readFileSync(toolsFile, "utf8").replace(/export const VERSION = "[^"]+";/, `export const VERSION = "${next}";`));
    VERSION = next;
  }
  // Lo vuelve a leer por si cambió la versión.
  const { createTools } = await import(`${pathToFileURL(toolsFile).href}?v=${VERSION}`);
  const { MemoryStore } = await import(pathToFileURL(`${MCP}store.mjs`).href);
  const tools = createTools({ store: new MemoryStore() }).definitions();

  const files = [
    ["manifest.json", Buffer.from(`${JSON.stringify(manifest(VERSION, tools), null, 2)}\n`)],
    ["icon.png", readFileSync(`${MCP}icon.png`)],
    // Los .js del planificador son módulos ES.
    ["mini4pro/package.json", Buffer.from(`${JSON.stringify({ type: "module", private: true }, null, 2)}\n`)],
    ...SOURCES.map((path) => [`mini4pro/${path}`, readFileSync(`${ROOT}${path}`)]),
  ];
  writeFileSync(BUNDLE, writeZip(files));
  const info = { version: VERSION, hash: sourceHash() };
  writeFileSync(VERSION_FILE, `${JSON.stringify(info, null, 2)}\n`);
  console.log(`mini4pro.mcpb ${VERSION} (${Math.round(readFileSync(BUNDLE).length / 1024)} KB, ${files.length} archivos)`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await pack();
