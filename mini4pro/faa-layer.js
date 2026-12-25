// La capa del mapa con los límites de altura de la FAA: la cuadrícula coloreada según el techo, con
// el número en cada celda. Va en un lienzo debajo de las rutas y no recibe clics, así que no estorba
// al editar. Donde faltan los datos lo dice, para que un lugar vacío no parezca libre.
import { FaaCeiling, FaaTiles, faaDateText } from "./faa.js?v=20261225u";

const LAYER_KEY = "mini4pro.faaLayer";
/** Más lejos que esto las celdas no se distinguen y la consulta sería enorme. */
const MIN_ZOOM = 11;
const MAX_TILES = 400;
/** El color de cada techo, igual que en FaaLayer.kt. El número es lo que manda; el color solo ayuda. */
const COLORS = [
  [0, "#e5432f"],
  [50, "#f0742b"],
  [100, "#f5a524"],
  [200, "#f7dc4a"],
  [300, "#8ed6c0"],
  [Infinity, "#14b8a6"],
];
const UNKNOWN_COLOR = "#b8c0c8";

export const faaColor = (cell) => (cell.ceiling === null ? UNKNOWN_COLOR : COLORS.find(([top]) => cell.ceiling <= top)[1]);

/**
 * `insets()`: lo que tapan los paneles {left, top, right, bottom} (px), para poner los números donde
 * se vean. `canTap()`: si un clic en el mapa no es para editar.
 */
export function createFaaLayer({ map, source, storage, insets, canTap, L = window.L }) {
  map.createPane("faa").style.zIndex = 350;
  map.getPane("faa").style.pointerEvents = "none";

  const status = document.createElement("div");
  status.className = "faa-status";
  status.setAttribute("role", "status");
  status.hidden = true;
  document.body.append(status);

  let enabled = storage.get(LAYER_KEY) === "1";
  let timer = 0;
  /** Las baldosas que se ven ahora. */
  let visible = [];
  /** Muy de lejos: no se piden ni se dibujan. */
  let tooFar = false;

  const Cells = L.Canvas.extend({
    _draw() {
      L.Canvas.prototype._draw.call(this);
      if (!visible.length || tooFar) return;
      const ctx = this._ctx;
      const box = (b) => {
        const a = map.latLngToLayerPoint([b.north, b.west]);
        const c = map.latLngToLayerPoint([b.south, b.east]);
        return { x: a.x, y: a.y, w: c.x - a.x, h: c.y - a.y };
      };
      // Los números van en la parte de cada celda que no tapan los paneles ni el aviso de esta capa.
      const size = map.getSize();
      const hidden = insets();
      const notice = status.hidden ? 0 : status.getBoundingClientRect().bottom + 6;
      const from = map.containerPointToLayerPoint([hidden.left, Math.max(hidden.top, notice)]);
      const to = map.containerPointToLayerPoint([size.x - hidden.right, size.y - hidden.bottom]);
      ctx.save();
      const cells = new Map();
      for (const key of visible) {
        const tile = source.tile(key);
        if (tile) for (const c of tile.cells) cells.set(`${c.south.toFixed(6)} ${c.west.toFixed(6)} ${c.ceiling} ${c.place}`, c);
        else if (!source.loading([key])) drawMissing(ctx, box(FaaTiles.bounds(key)), from, to);
      }
      // Los techos más bajos encima, por si dos celdas se tocan.
      const sorted = [...cells.values()].sort((a, b) => (b.ceiling ?? 0) - (a.ceiling ?? 0));
      for (const cell of sorted) drawCell(ctx, cell, box(cell));
      for (const cell of sorted) drawNumber(ctx, cell, box(cell), from, to);
      ctx.restore();
    },
  });
  const cells = new Cells({ padding: 0.2, pane: "faa" });

  function drawCell(ctx, cell, b) {
    const color = faaColor(cell);
    ctx.fillStyle = color;
    ctx.globalAlpha = 0.24;
    ctx.fillRect(b.x, b.y, b.w, b.h);
    ctx.globalAlpha = 0.9;
    ctx.strokeStyle = color;
    ctx.lineWidth = b.w > 40 ? 1.5 : 1;
    ctx.strokeRect(b.x + 0.5, b.y + 0.5, b.w - 1, b.h - 1);
    ctx.globalAlpha = 1;
  }

  /** El número de la celda, más completo mientras más cerca: "200", "200 ft" y "61 m" o todo en una línea. */
  function drawNumber(ctx, cell, b, from, to) {
    if (b.w < 24) return;
    if (b.w < 44) return drawText(ctx, [cell.ceiling === null ? "?" : String(cell.ceiling)], b, from, to, 10);
    const full = FaaCeiling.label(cell) + (cell.laanc === false && cell.ceiling ? " · sin LAANC" : "");
    drawText(ctx, b.w < 92 ? FaaCeiling.label(cell).split(" / ") : [full], b, from, to, b.w < 92 ? 11 : 13);
  }

  function drawText(ctx, lines, b, from, to, px) {
    // Una celda grande lleva el número arriba a la izquierda, lejos de la ruta; una pequeña, en el centro.
    const big = b.w > 260;
    const left = Math.max(b.x, from.x);
    const top = Math.max(b.y, from.y);
    const right = Math.min(b.x + b.w, to.x);
    const bottom = Math.min(b.y + b.h, to.y);
    ctx.font = `700 ${px}px Inter, system-ui, sans-serif`;
    ctx.textBaseline = "middle";
    ctx.textAlign = big ? "left" : "center";
    const width = Math.max(...lines.map((l) => ctx.measureText(l).width));
    const height = px * 1.2 * lines.length;
    // Si solo se ve una orilla de la celda, mejor sin número que cortado.
    if (big && (right - left < width + 20 || bottom - top < height + 16)) return;
    // Media celda debajo de un panel: el número va en lo que se ve. Cortado, "300 ft" parecería "0 ft".
    if (right - left < Math.min(b.w, width + 6) || bottom - top < Math.min(b.h, height + 4)) return;
    const x = big ? left + 10 : (left + right) / 2;
    const y = big ? top + 10 + px / 2 : (top + bottom) / 2 - ((lines.length - 1) * px * 1.2) / 2;
    ctx.lineJoin = "round";
    ctx.lineWidth = 3;
    ctx.strokeStyle = "rgba(0, 0, 0, 0.75)";
    ctx.fillStyle = "#ffffff";
    lines.forEach((line, i) => {
      ctx.strokeText(line, x, y + i * px * 1.2);
      ctx.fillText(line, x, y + i * px * 1.2);
    });
  }

  /** Una baldosa sin datos: rayada, para que no parezca un lugar libre. */
  function drawMissing(ctx, b, from, to) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(b.x, b.y, b.w, b.h);
    ctx.clip();
    ctx.strokeStyle = "rgba(255, 255, 255, 0.28)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    // Solo las rayas que caen en el lienzo: de cerca, la baldosa mide miles de píxeles.
    const { min, max } = cells._bounds;
    for (let d = Math.floor((min.x + min.y) / 14) * 14; d <= max.x + max.y; d += 14) {
      ctx.moveTo(d - min.y, min.y);
      ctx.lineTo(d - max.y, max.y);
    }
    ctx.stroke();
    ctx.restore();
    if (b.w > 120) drawText(ctx, ["Sin datos de la FAA"], b, from, to, 12);
  }

  function draw() {
    showStatus();
    if (enabled) cells._ctx && cells._redraw();
  }

  function showStatus() {
    let text = null;
    if (enabled && tooFar) text = "Límites de la FAA: acércate en el mapa para verlos";
    else if (enabled && !visible.length) text = "Límites de la FAA: solo hay datos de Estados Unidos y sus territorios";
    else if (enabled && source.loading(visible)) text = "Límites de la FAA: cargando…";
    else if (enabled) {
      const tiles = visible.map(source.tile);
      const old = tiles.filter((t) => t && !FaaTiles.fresh(t, Date.now()));
      if (tiles.includes(null)) text = "Límites de la FAA: no se pudieron cargar aquí. Revisa la conexión";
      else if (old.length) text = `Límites de la FAA: sin conexión, guardados el ${faaDateText(Math.min(...old.map((t) => t.at)))}`;
    }
    status.textContent = text ?? "";
    status.hidden = text === null;
  }

  /** Pide lo que se ve (con un margen) cuando el mapa se queda quieto un momento. */
  function refresh() {
    clearTimeout(timer);
    if (!enabled) return showStatus();
    tooFar = map.getZoom() < MIN_ZOOM;
    visible = [];
    if (!tooFar) {
      const bounds = map.getBounds().pad(0.15);
      visible = FaaTiles.covering({ south: bounds.getSouth(), west: bounds.getWest(), north: bounds.getNorth(), east: bounds.getEast() });
      // En una pantalla enorme caben demasiadas: mejor ninguna que dejar una parte sin dibujar.
      tooFar = visible.length > MAX_TILES;
    }
    if (tooFar) {
      visible = [];
      return draw();
    }
    timer = setTimeout(() => {
      source.ensure(visible, draw);
      draw();
    }, 250);
  }

  map.on("moveend zoomend", refresh);

  map.on("click", (event) => {
    if (!enabled || tooFar || !canTap()) return;
    const point = [event.latlng.lat, event.latlng.lng];
    const tile = source.tile(FaaTiles.keyOf(point));
    const cell = tile && FaaCeiling.at(tile.cells, point);
    if (!cell) return;
    const { title, lines } = FaaCeiling.info(cell, tile.at, Date.now());
    const box = document.createElement("div");
    const heading = document.createElement("b");
    heading.textContent = title;
    box.append(heading, ...lines.map((line) => Object.assign(document.createElement("p"), { textContent: line })));
    const hidden = insets();
    L.popup({
      className: "faa-popup",
      maxWidth: 280,
      autoPanPaddingTopLeft: [hidden.left + 12, hidden.top - 24],
      autoPanPaddingBottomRight: [hidden.right + 12, hidden.bottom + 12],
    })
      .setLatLng(event.latlng)
      .setContent(box)
      .openOn(map);
  });

  /** Cierra lo que dice la celda que se tocó. Devuelve si estaba abierto. */
  function closeInfo() {
    if (!document.querySelector(".faa-popup")) return false;
    map.closePopup();
    return true;
  }

  function setEnabled(on) {
    enabled = on;
    storage.set(LAYER_KEY, on ? "1" : null);
    if (on) cells.addTo(map);
    else {
      map.removeLayer(cells);
      map.closePopup();
    }
    refresh();
  }

  // El lienzo necesita que el mapa ya tenga dónde está: al abrir la página todavía no.
  map.whenReady(() => setEnabled(enabled));

  return {
    get enabled() {
      return enabled;
    },
    setEnabled,
    closeInfo,
    refresh,
  };
}
