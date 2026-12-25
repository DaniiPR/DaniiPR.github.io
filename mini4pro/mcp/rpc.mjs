// El protocolo MCP (Model Context Protocol) sobre JSON-RPC 2.0, sin dependencias: recibe un mensaje
// ya leído y devuelve la respuesta (o null si era una notificación). No sabe nada del transporte,
// así sirve igual por stdio (Claude Desktop, Claude Code) que por HTTP más adelante.

/** Las versiones del protocolo que entiende, de la más nueva a la más vieja. */
export const PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

export const ERRORS = {
  PARSE: -32700,
  INVALID_REQUEST: -32600,
  METHOD_NOT_FOUND: -32601,
  INVALID_PARAMS: -32602,
  INTERNAL: -32603,
};

/** Un error que el asistente debe leer y corregir (un campo mal puesto, una misión que no existe…). */
export class ToolError extends Error {}

/**
 * - info: { name, title, version }
 * - instructions: texto para el asistente sobre cómo usar las herramientas
 * - tools: { definitions(): [herramienta], call(name, args): Promise<resultado> }
 *   El resultado es cualquier objeto: se manda como texto JSON. Un ToolError (o cualquier error
 *   con mensaje) se manda como resultado con isError, para que el asistente lo lea y lo corrija.
 * - log: (texto) => void, para lo que no es respuesta (stderr en stdio)
 */
export function createMcpServer({ info, instructions, tools, log = () => {} }) {
  const result = (id, value) => ({ jsonrpc: "2.0", id, result: value });
  const failure = (id, code, message) => ({ jsonrpc: "2.0", id, error: { code, message } });

  async function handleOne(message) {
    if (!message || typeof message !== "object" || message.jsonrpc !== "2.0") {
      return failure(message?.id ?? null, ERRORS.INVALID_REQUEST, "Se esperaba un mensaje JSON-RPC 2.0");
    }
    const { id, method, params = {} } = message;
    const isNotification = id === undefined || id === null;
    // Respuestas a algo que pidió el servidor (no pide nada) o notificaciones: no se contestan.
    if (typeof method !== "string") {
      return isNotification || "result" in message || "error" in message ? null : failure(id, ERRORS.INVALID_REQUEST, "Falta method");
    }
    if (isNotification) return null;

    switch (method) {
      case "initialize": {
        const asked = params?.protocolVersion;
        return result(id, {
          protocolVersion: PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0],
          capabilities: { tools: { listChanged: false } },
          serverInfo: info,
          instructions,
        });
      }
      case "ping":
        return result(id, {});
      case "tools/list":
        return result(id, { tools: tools.definitions() });
      case "tools/call": {
        const name = params?.name;
        const args = params?.arguments ?? {};
        if (!tools.definitions().some((tool) => tool.name === name)) {
          return failure(id, ERRORS.INVALID_PARAMS, `No existe la herramienta ${name}`);
        }
        if (typeof args !== "object" || Array.isArray(args)) return failure(id, ERRORS.INVALID_PARAMS, "arguments debe ser un objeto");
        try {
          const value = await tools.call(name, args);
          return result(id, { content: [{ type: "text", text: toText(value) }] });
        } catch (error) {
          if (!(error instanceof ToolError)) log(`${name}: ${error?.stack ?? error}`);
          const text = error instanceof ToolError || error?.message ? error.message : String(error);
          return result(id, { content: [{ type: "text", text }], isError: true });
        }
      }
      // Sin recursos ni prompts: listas vacías para los clientes que preguntan igual.
      case "resources/list":
        return result(id, { resources: [] });
      case "resources/templates/list":
        return result(id, { resourceTemplates: [] });
      case "prompts/list":
        return result(id, { prompts: [] });
      default:
        return failure(id, ERRORS.METHOD_NOT_FOUND, `Método no soportado: ${method}`);
    }
  }

  return async function handle(message) {
    if (Array.isArray(message)) {
      // Lotes (versiones viejas del protocolo): una respuesta por cada pedido.
      if (!message.length) return failure(null, ERRORS.INVALID_REQUEST, "Lote vacío");
      const responses = (await Promise.all(message.map(handleOne))).filter(Boolean);
      return responses.length ? responses : null;
    }
    return handleOne(message);
  };
}

/**
 * JSON legible pero corto: con sangría, y los puntos [lat, lon] en una sola línea para que una
 * lista de esquinas no ocupe cientos de líneas.
 */
export function toText(value) {
  if (typeof value === "string") return value;
  return JSON.stringify(value, null, 1).replace(/\[\s*(-?[\d.e+-]+),\s*(-?[\d.e+-]+)\s*\]/g, "[$1, $2]");
}
