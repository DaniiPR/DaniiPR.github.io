// El conector por internet, para claude.ai y la app de Claude en el teléfono: el mismo servidor MCP
// (rpc.mjs y tools.mjs) por HTTP, con su propia entrada (OAuth 2.1). No depende de dónde se aloja: recibe
// un Request y devuelve un Response. worker.mjs lo pone en Cloudflare.
//
// Quién entra: solo quien pegue un token de GitHub que pueda escribir en el repositorio de las misiones,
// que es privado. El servidor no guarda ese token: va cifrado dentro de las llaves que recibe Claude, y la
// clave para abrirlas nunca sale de aquí. Ni las llaves solas ni el servidor solo sirven para nada. Borrar
// el token en GitHub corta todas las conexiones.
import { GitHubSync, REPO } from "../sync.js";
import { PROTOCOL_VERSIONS, createMcpServer } from "./rpc.mjs";
import { GitHubStore } from "./store.mjs";
import { INSTRUCTIONS, SITE, VERSION, createTools } from "./tools.mjs";

const MCP_PATH = "/mcp";
/** El cliente que se le da a quien se registra: es público (sin secreto), así que uno sirve para todos. */
const CLIENT_ID = "mini4pro";
/** Los únicos sitios a los que se devuelve a alguien con permiso: Claude, y Claude Code en la propia PC. */
const CALLBACKS = ["https://claude.ai/api/mcp/auth_callback", "https://claude.com/api/mcp/auth_callback"];
const CLIENT_HOSTS = ["claude.ai", "claude.com"];
const LOOPBACK = ["localhost", "127.0.0.1", "[::1]"];

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const CODE_LIFE = MINUTE;
const ACCESS_LIFE = 60 * MINUTE;
/** Una conexión que nadie usa en este tiempo se cierra sola. */
const SESSION_LIFE = 90 * DAY;
const MAX_BODY = 2_000_000;
/** GitHub rechaza los pedidos sin User-Agent, y aquí no hay navegador que lo ponga. */
const GITHUB_HEADERS = { "User-Agent": "mini4pro-mission-planner-mcp" };
/** Cloudflare gratis deja 50 pedidos hacia fuera por llamada: con estas quedan para lo demás. */
const MISSIONS_AT_ONCE = 40;

// ---------- Texto, cifrado y respuestas ----------

const encoder = new TextEncoder();
const toBase64Url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromBase64Url = (text) => Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const random = (bytes = 32) => toBase64Url(crypto.getRandomValues(new Uint8Array(bytes)));
const escapeHtml = (text) => String(text).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Cierra y abre las llaves (AES-256-GCM). `kind` va firmado: una llave de renovar no sirve para entrar. */
async function sealer(keyBytes) {
  const key = await crypto.subtle.importKey("raw", keyBytes, "AES-GCM", false, ["encrypt", "decrypt"]);
  return {
    async seal(kind, data) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const sealed = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: encoder.encode(kind) }, key, encoder.encode(JSON.stringify(data)));
      return `${toBase64Url(iv)}.${toBase64Url(sealed)}`;
    },
    /** Lo que lleva dentro, o null si no la cerró este servidor, es de otra clase o la cambiaron. */
    async open(kind, text) {
      try {
        const [iv, sealed] = text.split(".").map(fromBase64Url);
        const data = await crypto.subtle.decrypt({ name: "AES-GCM", iv, additionalData: encoder.encode(kind) }, key, sealed);
        return JSON.parse(new TextDecoder().decode(data));
      } catch {
        return null;
      }
    },
  };
}

const json = (value, status = 200, headers = {}) =>
  new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...headers } });
const text = (value, status, headers = {}) => new Response(value, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", ...headers } });
const oauthError = (error, description, status = 400) => json({ error, error_description: description }, status);
const rpcError = (message, status) => json({ jsonrpc: "2.0", id: null, error: { code: -32000, message } }, status);

/** Sin permiso: Claude lee de aquí dónde se entra. */
function unauthorized(origin, error) {
  const challenge = `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource${MCP_PATH}"${error ? `, error="${error}"` : ""}`;
  return json({ error: error ?? "unauthorized", error_description: "Conecta Claude con tus misiones para usar este servidor." }, 401, { "WWW-Authenticate": challenge });
}

/** El cuerpo como texto, o null si pasa de MAX_BODY (se deja de leer: lo puede mandar cualquiera). */
async function readBody(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request.body ?? []) {
    size += chunk.length;
    if (size > MAX_BODY) return null;
    chunks.push(chunk);
  }
  return new Blob(chunks).text();
}

const bearer = (request) => request.headers.get("Authorization")?.match(/^Bearer +(\S+)$/i)?.[1] ?? null;

// ---------- Las páginas ----------

const STYLE = `
:root{color-scheme:light dark;--bg:#eef1f5;--card:#fff;--text:#0f172a;--text-2:#475569;--line:rgba(15,23,42,.14);--field:rgba(15,23,42,.05);--accent:#1f6fe0;--error:#b91c1c;--warn:#8a5a00}
@media (prefers-color-scheme:dark){:root{--bg:#0b0e11;--card:#12171c;--text:#fff;--text-2:rgba(255,255,255,.7);--line:rgba(255,255,255,.14);--field:rgba(255,255,255,.07);--accent:#2f80ed;--error:#ffb4ae;--warn:#ffc107}}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:grid;place-items:center;padding:20px;background:var(--bg);color:var(--text);font:15px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{width:100%;max-width:440px;padding:26px;border:1px solid var(--line);border-radius:16px;background:var(--card)}
h1{margin:0 0 10px;font-size:20px;line-height:1.3}
p,ol{margin:0 0 14px;color:var(--text-2)}
ol{padding-left:20px}li{margin-bottom:6px}
b,strong{color:var(--text)}
a{color:var(--accent)}
label{display:block;font-weight:600}
input[type=password]{width:100%;margin:6px 0;padding:11px 12px;border:1px solid var(--line);border-radius:10px;background:var(--field);color:var(--text);font:inherit}
.hint{font-size:13px}
.check{display:flex;gap:10px;align-items:flex-start;margin:0 0 18px;font-weight:400}
.check input{width:18px;height:18px;margin:2px 0 0;accent-color:var(--accent);flex:none}
.check span span{display:block;font-size:13px;color:var(--text-2)}
.actions{display:flex;flex-direction:row-reverse;gap:10px}
button{padding:10px 18px;border:1px solid var(--line);border-radius:10px;background:none;color:var(--text);font:inherit;font-weight:600;cursor:pointer}
button.primary{border-color:transparent;background:var(--accent);color:#fff}
.error{color:var(--error);font-weight:600}
.warn{color:var(--warn)}
code{display:block;padding:11px 12px;border:1px solid var(--line);border-radius:10px;background:var(--field);color:var(--text);font:13px/1.4 ui-monospace,Consolas,monospace;overflow-wrap:anywhere;user-select:all}
`;

/** `target`: a dónde puede llevar el formulario, además de aquí mismo. */
function page(title, content, { status = 200, target = "" } = {}) {
  const nonce = random(16);
  const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title><style nonce="${nonce}">${STYLE}</style></head><body><main>${content}</main></body></html>`;
  return new Response(html, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Content-Security-Policy": `default-src 'none'; style-src 'nonce-${nonce}'; form-action 'self' ${target}; frame-ancestors 'none'; base-uri 'none'`,
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "X-Robots-Tag": "noindex",
    },
  });
}

const homePage = (origin) =>
  page(
    "Conector Mini4Pro",
    `<h1>Conector Mini4Pro</h1>
<p>Conecta Claude, en el teléfono y en la web, con las misiones del <a href="${SITE}">planificador</a>. Es privado: hace falta el token de GitHub de la sincronización.</p>
<ol>
<li>En <a href="https://claude.ai/customize/connectors">claude.ai → Personalizar → Conectores</a> (Customize → Connectors), añade un <b>conector personalizado</b>.</li>
<li>Ponle un nombre y pega esta dirección:<code>${escapeHtml(origin + MCP_PATH)}</code></li>
<li>Pulsa <b>Conectar</b> y pega el token cuando esta página lo pida.</li>
</ol>
<p class="hint">Hazlo una vez en la computadora: queda también en la app de Claude del teléfono.</p>`,
  );

const errorPage = (message) =>
  page("No se puede conectar", `<h1>No se puede conectar</h1><p>${escapeHtml(message)}</p><p>Vuelve a Claude y pulsa <b>Conectar</b> otra vez.</p>`, { status: 400 });

/** La página que pide el token. `asked` es lo que mandó Claude (ver readAuthorization). */
function consentPage(asked, { error = "", write = true } = {}) {
  const target = new URL(asked.redirect_uri);
  // «Conectar» va primero en el HTML (y a la derecha en la página): es el botón que pulsa Enter.
  const local = LOOPBACK.includes(target.hostname);
  const hidden = Object.entries(asked)
    .map(([name, value]) => `<input type="hidden" name="${name}" value="${escapeHtml(value)}">`)
    .join("");
  return page(
    "Conectar con tus misiones",
    `<h1>Conectar ${local ? "un programa de esta computadora" : "Claude"} con tus misiones</h1>
<p>Al conectar, vuelves a <b>${escapeHtml(target.host)}</b>. Podrá ver y estimar tus misiones; no puede borrarlas ni volar.</p>
${local ? '<p class="warn">Sigue solo si acabas de conectar Claude Code en esta computadora: la dirección no dice qué programa lo pide.</p>' : "<p>Sigue solo si acabas de pulsar <b>Conectar</b> en Claude.</p>"}
<form method="post" action="/authorize">${hidden}
${error ? `<p class="error" role="alert">${escapeHtml(error)}</p>` : ""}
<label for="token">Token de GitHub</label>
<input id="token" name="github_token" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" required autofocus>
<p class="hint">El mismo de la sincronización: en <a href="${SITE}#asistentes" target="_blank" rel="noopener">el planificador → Asistentes de IA</a>, «Copiar mi token». Este servidor no lo guarda.</p>
<label class="check"><input type="checkbox" name="cambios" value="si"${write ? " checked" : ""}><span>Permitir cambios<span>Crear y cambiar misiones. Apagado, solo las ve y las estima.</span></span></label>
<div class="actions"><button class="primary" name="accion" value="conectar">Conectar</button><button name="accion" value="cancelar" formnovalidate>Cancelar</button></div>
</form>`,
    { status: error ? 400 : 200, target: target.origin },
  );
}

// ---------- Lo que se contesta sin saber quién pregunta ----------

/**
 * Lo público: la portada, los datos de cómo entrar, y el "no" a quien llega sin llave. Devuelve null si el
 * pedido necesita el estado del servidor (/authorize, /token y /mcp con llave).
 */
export function publicResponse(request) {
  const url = new URL(request.url);
  const { origin, pathname } = url;
  if (url.protocol === "http:" && !LOOPBACK.includes(url.hostname)) {
    return request.method === "GET" ? Response.redirect(`https://${url.host}${pathname}${url.search}`, 301) : text("Usa https", 403);
  }
  const only = (method, answer) => (request.method === method || (method === "GET" && request.method === "HEAD") ? answer() : text("Método no permitido", 405, { Allow: method }));
  switch (pathname) {
    case "/":
      return only("GET", () => homePage(origin));
    case "/.well-known/oauth-protected-resource":
    case `/.well-known/oauth-protected-resource${MCP_PATH}`:
      return only("GET", () =>
        json({ resource: origin + MCP_PATH, resource_name: "Mini4Pro", authorization_servers: [origin], bearer_methods_supported: ["header"] }),
      );
    case "/.well-known/oauth-authorization-server":
      return only("GET", () =>
        json({
          issuer: origin,
          authorization_endpoint: `${origin}/authorize`,
          token_endpoint: `${origin}/token`,
          registration_endpoint: `${origin}/register`,
          response_types_supported: ["code"],
          grant_types_supported: ["authorization_code", "refresh_token"],
          code_challenge_methods_supported: ["S256"],
          token_endpoint_auth_methods_supported: ["none"],
          client_id_metadata_document_supported: true,
          authorization_response_iss_parameter_supported: true,
        }),
      );
    case "/register":
      return only("POST", () => register(request));
    case "/authorize":
      return request.method === "GET" || request.method === "POST" ? null : text("Método no permitido", 405, { Allow: "GET, POST" });
    case "/token":
      return request.method === "POST" ? null : text("Método no permitido", 405, { Allow: "POST" });
    case MCP_PATH:
      // Primero la llave: sin ella no se dice nada más. Con ella solo POST (no hay avisos del servidor).
      if (!bearer(request)) return unauthorized(origin);
      return request.method === "POST" ? null : text("Método no permitido", 405, { Allow: "POST" });
    default:
      return text("No existe", 404);
  }
}

/** Si a esa dirección se puede volver con permiso. En la PC, Claude Code usa un puerto distinto cada vez. */
function isCallback(uri) {
  if (CALLBACKS.includes(uri)) return true;
  try {
    const url = new URL(uri);
    return url.protocol === "http:" && LOOPBACK.includes(url.hostname) && url.pathname === "/callback" && !url.username && !url.password && !url.search && !url.hash;
  } catch {
    return false;
  }
}

/** El cliente que da /register, o la ficha que publica Claude de sí mismo (Client ID Metadata Document). */
function isClient(id) {
  if (id === CLIENT_ID) return true;
  try {
    const url = new URL(id);
    return url.protocol === "https:" && CLIENT_HOSTS.includes(url.host) && !url.username && !url.password;
  } catch {
    return false;
  }
}

async function register(request) {
  let asked = null;
  try {
    asked = JSON.parse(await readBody(request));
  } catch {
    // Se contesta abajo.
  }
  const uris = asked?.redirect_uris;
  if (!Array.isArray(uris) || !uris.length || !uris.every(isCallback)) return oauthError("invalid_redirect_uri", "Este servidor solo se conecta con Claude.");
  return json(
    {
      client_id: CLIENT_ID,
      client_name: typeof asked.client_name === "string" ? asked.client_name.slice(0, 100) : "Claude",
      redirect_uris: uris,
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    },
    201,
  );
}

const AUTHORIZATION_FIELDS = ["response_type", "client_id", "redirect_uri", "code_challenge", "code_challenge_method", "state", "resource"];

/**
 * Revisa lo que pide Claude al entrar: { asked } si está bien; { page } si no se puede confiar en a dónde
 * volver; { error, description } si se puede volver a Claude a decírselo.
 */
function readAuthorization(params, resource) {
  const asked = Object.fromEntries(AUTHORIZATION_FIELDS.filter((name) => params.get(name)).map((name) => [name, String(params.get(name))]));
  if (!isCallback(asked.redirect_uri)) return { page: errorPage("Este servidor solo se conecta con Claude, y el enlace pide volver a otro sitio.") };
  if (!isClient(asked.client_id)) return { page: errorPage("Este servidor solo se conecta con Claude.") };
  if (asked.response_type !== "code") return { asked, error: "unsupported_response_type", description: "Solo response_type=code" };
  if (asked.code_challenge_method !== "S256" || !/^[\w-]{43}$/.test(asked.code_challenge ?? "")) return { asked, error: "invalid_request", description: "Falta PKCE con S256" };
  if (asked.resource && !sameResource(asked.resource, resource)) return { asked, error: "invalid_target", description: "Es la dirección de otro servidor" };
  return { asked };
}

const sameResource = (a, b) => a.replace(/\/$/, "").toLowerCase() === b.toLowerCase();

// ---------- El servidor ----------

/** Lanza un error con `status` si ese token no puede escribir en el repositorio de las misiones. */
async function checkRepository(github) {
  const sync = new GitHubSync(github, REPO, GITHUB_HEADERS);
  const repository = await sync.request(`/repos/${REPO}`);
  // Si algún día el repositorio fuera público, cualquier token lo podría leer: eso no basta para entrar.
  if (!repository.permissions?.push) throw Object.assign(new Error("Ese token no es de alguien que pueda cambiar las misiones."), { status: 403 });
  return sync;
}

/**
 * - storage: { get, put, delete, list({ prefix }) → Map }, como el de un Durable Object. Guarda la clave de
 *   cifrar y una ficha por conexión, sin el token de GitHub.
 * - now, log: se cambian en las pruebas
 */
export function createRemote({ storage, now = Date.now, log = (line) => console.error(line) }) {
  let sealing = null;
  /** Permisos recién dados que Claude todavía no recogió: solo en memoria, un minuto y para una vez. */
  const codes = new Map();
  /** Las misiones ya bajadas, para no pedirlas en cada llamada. De un token a la vez. */
  let cached = null;

  const seals = () =>
    (sealing ??= (async () => {
      let key = await storage.get("key");
      if (!key) {
        key = crypto.getRandomValues(new Uint8Array(32));
        await storage.put("key", key);
      }
      return sealer(key);
    })().catch((error) => {
      sealing = null;
      throw error;
    }));

  /** Las dos llaves de una conexión: la de entrar (una hora) y la de renovar. */
  async function tokens(resource, id, session, github) {
    const { seal } = await seals();
    const data = { session: id, github, write: session.write };
    return json({
      access_token: await seal(`access ${resource}`, { ...data, expires: now() + ACCESS_LIFE }),
      token_type: "Bearer",
      expires_in: ACCESS_LIFE / 1000,
      refresh_token: await seal(`refresh ${resource}`, { ...data, turn: session.turn, expires: now() + SESSION_LIFE }),
    });
  }

  async function authorize(request, { origin, searchParams }) {
    const resource = origin + MCP_PATH;
    let form = null;
    if (request.method === "POST") {
      const body = await readBody(request);
      if (body === null) return errorPage("El pedido es demasiado grande.");
      form = new URLSearchParams(body);
    }
    const { asked, page: failure, error, description } = readAuthorization(form ?? searchParams, resource);
    if (failure) return failure;
    const back = (params) => {
      const url = new URL(asked.redirect_uri);
      for (const [name, value] of Object.entries({ ...params, state: asked.state, iss: origin })) if (value !== undefined) url.searchParams.set(name, value);
      return new Response(null, { status: 302, headers: { Location: url.href, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
    };
    if (error) return back({ error, error_description: description });
    if (!form) return consentPage(asked);
    if (form.get("accion") === "cancelar") return back({ error: "access_denied" });

    const github = (form.get("github_token") ?? "").trim();
    const write = form.get("cambios") === "si";
    const retry = (message) => consentPage(asked, { error: message, write });
    if (!/^[\w-]{20,255}$/.test(github)) return retry("Eso no parece un token de GitHub: cópialo otra vez del planificador.");
    try {
      await (await checkRepository(github)).check();
    } catch (problem) {
      return retry(problem.message);
    }
    for (const [code, { expires }] of codes) if (expires < now()) codes.delete(code);
    const code = random();
    codes.set(code, { github, write, client: asked.client_id, redirect: asked.redirect_uri, challenge: asked.code_challenge, expires: now() + CODE_LIFE });
    return back({ code });
  }

  async function exchangeCode(form, resource) {
    const code = codes.get(form.get("code"));
    // Una sola vez, aunque lo demás no cuadre.
    codes.delete(form.get("code"));
    if (!code || code.expires < now()) return oauthError("invalid_grant", "El permiso venció o ya se usó.");
    const verifier = form.get("code_verifier") ?? "";
    const challenge = toBase64Url(await crypto.subtle.digest("SHA-256", encoder.encode(verifier)));
    if (challenge !== code.challenge || form.get("redirect_uri") !== code.redirect || (form.get("client_id") ?? code.client) !== code.client) {
      return oauthError("invalid_grant", "El permiso no es para este pedido.");
    }
    for (const [key, { used }] of await storage.list({ prefix: "session:" })) if (used < now() - SESSION_LIFE) await storage.delete(key);
    const id = random(16);
    const session = { write: code.write, turn: random(16), previous: null, created: now(), used: now() };
    await storage.put(`session:${id}`, session);
    return tokens(resource, id, session, code.github);
  }

  /**
   * Cada renovación cambia la llave de renovar. La anterior sirve hasta que se use la nueva, por si la
   * respuesta no llegó o dos pedidos salieron a la vez; una más vieja solo la tendría quien la copió, y
   * entonces se cierra la conexión.
   */
  async function refresh(form, resource) {
    const closed = oauthError("invalid_grant", "La conexión se cerró: conéctala otra vez.");
    const data = await (await seals()).open(`refresh ${resource}`, form.get("refresh_token") ?? "");
    if (!data || data.expires < now()) return closed;
    const key = `session:${data.session}`;
    try {
      await checkRepository(data.github);
    } catch (error) {
      // El token ya no existe o ya no ve el repositorio. Si GitHub no contesta, la conexión sigue.
      if (error.status === 401 || error.status === 404) {
        await storage.delete(key);
        return closed;
      }
    }
    const session = await storage.get(key);
    if (!session) return closed;
    if (data.turn === session.turn) {
      Object.assign(session, { previous: session.turn, turn: random(16), used: now() });
      await storage.put(key, session);
    } else if (data.turn !== session.previous) {
      await storage.delete(key);
      return closed;
    }
    return tokens(resource, data.session, session, data.github);
  }

  async function token(request, { origin }) {
    const body = await readBody(request);
    const form = new URLSearchParams(body ?? "");
    const resource = origin + MCP_PATH;
    if (form.get("resource") && !sameResource(form.get("resource"), resource)) return oauthError("invalid_target", "Es la dirección de otro servidor.");
    switch (form.get("grant_type")) {
      case "authorization_code":
        return exchangeCode(form, resource);
      case "refresh_token":
        return refresh(form, resource);
      default:
        return oauthError("unsupported_grant_type", "Solo authorization_code y refresh_token.");
    }
  }

  async function mcp(request, { origin }) {
    const data = await (await seals()).open(`access ${origin + MCP_PATH}`, bearer(request) ?? "");
    if (!data || data.expires < now() || !(await storage.get(`session:${data.session}`))) return unauthorized(origin, "invalid_token");

    // Un cliente más nuevo prueba primero con su versión y, con este 400, vuelve a empezar con initialize.
    const version = request.headers.get("MCP-Protocol-Version");
    if (version && !PROTOCOL_VERSIONS.includes(version)) return rpcError(`Versión del protocolo no soportada: ${version}`, 400);
    const body = await readBody(request);
    if (body === null) return rpcError("El mensaje es demasiado grande", 413);
    let message;
    try {
      message = JSON.parse(body);
    } catch {
      return json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "JSON inválido" } }, 400);
    }

    if (cached?.github !== data.github) cached = { github: data.github, store: new GitHubStore(data.github, REPO, { headers: GITHUB_HEADERS, limit: MISSIONS_AT_ONCE }) };
    const handle = createMcpServer({
      info: { name: "mini4pro", title: "Mini4Pro (planificador de misiones)", version: VERSION, websiteUrl: SITE, icons: [{ src: `${SITE}mcp/icon.png`, mimeType: "image/png" }] },
      instructions: INSTRUCTIONS,
      tools: createTools({ store: cached.store, readOnly: !data.write }),
      log,
    });
    const response = await handle(message);
    return response ? json(response) : new Response(null, { status: 202 });
  }

  return async function handle(request) {
    const known = publicResponse(request);
    if (known) return known;
    const url = new URL(request.url);
    try {
      if (url.pathname === "/authorize") return await authorize(request, url);
      if (url.pathname === "/token") return await token(request, url);
      return await mcp(request, url);
    } catch (error) {
      log(`${url.pathname}: ${error?.stack ?? error}`);
      return url.pathname === "/authorize" ? errorPage("Algo falló en el conector.") : json({ error: "server_error", error_description: "Algo falló en el conector." }, 500);
    }
  };
}
