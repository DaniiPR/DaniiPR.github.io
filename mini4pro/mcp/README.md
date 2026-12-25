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

Necesitan el conector en un servidor de internet (no en la PC). El protocolo ya está separado del transporte
(`rpc.mjs`), así que falta solo la parte HTTP y dónde alojarlo.

## Para cambiarlo

- `rpc.mjs`: el protocolo MCP (JSON-RPC 2.0), sin dependencias.
- `tools.mjs`: las herramientas, los campos de cada componente (`SPEC`, con los mismos rangos que el editor de la web) y
  la estimación con los avisos.
- `store.mjs`: dónde se guardan las misiones (GitHub o memoria).
- `server.mjs`: el arranque por stdio.
- `pack.mjs`: arma `mini4pro.mcpb` y `version.json`. Hay que correrlo (`node mini4pro/mcp/pack.mjs`) después de cambiar
  `planner.js`, `folders.js`, `sync.js` o algo de aquí; si el contenido cambió, sube la versión solo. `test/mcp.test.mjs` falla si el
  `.mcpb` quedó viejo.
