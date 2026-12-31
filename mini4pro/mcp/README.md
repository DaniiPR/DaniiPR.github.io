# Conector MCP del planificador Mini 4 Pro

Con este conector, un asistente de IA (Claude, y cualquier cliente que hable MCP) puede ver, crear, cambiar y estimar
las misiones del planificador, como el conector de Dronelink. Las misiones se guardan en GitHub, en la rama `misiones`
de `DaniiPR/mini4pro-app`, la misma que sincronizan la web y la app del teléfono: lo que crea el asistente aparece en
las dos. La duración, las fotos, el GSD y los avisos salen de los mismos cálculos de la web (`planner.js`).

No puede borrar misiones ni volar: eso se hace en la web o en el teléfono.

## Herramientas

| Herramienta | Qué hace |
| --- | --- |
| `listar_misiones` | Las misiones guardadas, con su carpeta, duración y fotos |
| `ver_mision` | Una misión completa, su estimación y sus avisos |
| `crear_mision` | Una misión nueva con sus componentes |
| `cambiar_mision` | Nombre, carpeta, al terminar, despegue, velocidad de traslado, orden |
| `agregar_componente`, `cambiar_componente`, `quitar_componente` | Los componentes de una misión |
| `duplicar_mision` | Una copia para probar cambios |
| `estimar_mision` | Duración, fotos, GSD, baterías y avisos sin guardar |
| `describir_componentes` | Los campos de cada tipo, con rangos y opciones |
| `importar_archivo` | Desde el texto de un KML o de un `.dronelink` |
| `buscar_lugar` | Coordenadas y contorno de un lugar (OpenStreetMap) |

Con «Permitir cambios» apagado quedan solo las que leen.

## Claude Desktop (Windows o Mac)

1. Descarga [`mini4pro.mcpb`](https://daniipr.github.io/mini4pro/mcp/mini4pro.mcpb) (también en la web: menú de capas →
   «Asistentes de IA»).
2. Ábrelo con doble clic, o arrástralo a la ventana de Claude, o en Claude: Ajustes → Extensiones → Configuración
   avanzada → Instalar extensión.
3. Pega el token de GitHub: el mismo de «Conectar teléfono» en la web (en «Asistentes de IA» hay un botón para copiarlo).
   Es un token fine-grained solo para `DaniiPR/mini4pro-app` con Contents: Read and write. Claude Desktop lo guarda en
   el llavero del sistema.

Claude Desktop trae su propio Node.js, no hay que instalar nada más. Cuando sale una versión nueva, el conector lo dice
la primera vez que se usa: se descarga e instala encima.

## Claude Code, VS Code y otros clientes MCP

Con Node.js 18 o más nuevo y este repositorio (o el `.mcpb` descomprimido, que es un zip):

```bash
claude mcp add mini4pro --env GITHUB_TOKEN=<token> -- node <carpeta>/mini4pro/mcp/server.mjs
```

En cualquier cliente que use `mcpServers` en JSON:

```json
{ "mcpServers": { "mini4pro": { "command": "node", "args": ["<carpeta>/mini4pro/mcp/server.mjs"], "env": { "GITHUB_TOKEN": "<token>" } } } }
```

Variables: `GITHUB_TOKEN` (obligatoria), `PERMITIR_CAMBIOS=false` (solo leer), `MINI4PRO_ALMACEN=memoria` (probar sin
GitHub: no se guarda nada).

## Teléfono y claude.ai

El mismo conector por internet (`remote.mjs`), alojado gratis en Cloudflare Workers (`worker.mjs` y `wrangler.jsonc`, en la
raíz del repositorio). Se conecta una vez en la computadora y queda también en la app de Claude del teléfono:

1. En [claude.ai → Personalizar → Conectores](https://claude.ai/customize/connectors), añade un conector personalizado con la
   dirección `https://mini4pro.<cuenta>.workers.dev/mcp` (abrir la dirección sin `/mcp` la enseña completa).
2. Pulsa Conectar y pega el token de GitHub, el mismo de la sincronización.

### Quién puede usarlo

La dirección es pública, pero solo entra quien pegue un token que pueda escribir en `DaniiPR/mini4pro-app`, que es privado; se
comprueba con GitHub al entrar y cada vez que se renueva el permiso.

- El token de GitHub no se guarda en el servidor: va cifrado (AES-256-GCM) dentro de las llaves que recibe Claude. La clave para
  abrirlas la inventa el servidor la primera vez y nunca sale de él. No hay secretos que configurar ni en el repositorio.
- La llave de entrar dura una hora. La de renovar cambia en cada uso; si aparece una vieja, la conexión se cierra. Sin usarse, vence
  a los 90 días.
- El permiso solo se devuelve a Claude (`claude.ai`, `claude.com`) o a un programa de la propia PC (Claude Code), con PKCE. Para otro
  asistente habría que añadir su dirección en `CALLBACKS` y `CLIENT_HOSTS`.
- Para cortarlo: quitar el conector en Claude, o borrar el token en GitHub (corta también la web y el teléfono).

### Publicarlo

En [Cloudflare → Workers & Pages](https://dash.cloudflare.com/?to=/:account/workers-and-pages): Create application → GitHub →
este repositorio, con el nombre `mini4pro` (tiene que ser el de `wrangler.jsonc`) y lo demás como viene. Desde ahí cada cambio de
`main` se publica solo. A mano: `npx wrangler deploy` en la raíz. La dirección que da va en `AI_ADDRESS` (`app.js`), y con eso la
ventana «Asistentes de IA» enseña los pasos.

El plan gratis alcanza: deja 100,000 pedidos al día. Las misiones se bajan de 40 en 40, porque deja 50 pedidos a GitHub por llamada.

## Para cambiarlo

- `rpc.mjs`: el protocolo MCP (JSON-RPC 2.0), sin dependencias.
- `tools.mjs`: las herramientas, los campos de cada componente (`SPEC`, con los mismos rangos que el editor de la web) y
  la estimación con los avisos.
- `store.mjs`: dónde se guardan las misiones (GitHub o memoria).
- `server.mjs`: el arranque por stdio.
- `remote.mjs`: el arranque por HTTP, con la entrada (OAuth 2.1) y sus páginas; no depende de Cloudflare. `worker.mjs` lo pone allí.
  Pruebas en `test/remoto.test.mjs`.
- `pack.mjs`: arma `mini4pro.mcpb` y `version.json`. Hay que correrlo (`node mini4pro/mcp/pack.mjs`) después de cambiar
  `planner.js`, `folders.js`, `sync.js` o algo de aquí; si el contenido cambió, sube la versión solo. `test/mcp.test.mjs` falla si el
  `.mcpb` quedó viejo.
