// Las zonas excluidas de un mapa en la pantalla: la sección del panel, los toques que ponen sus
// esquinas, lo que se arrastra y cómo se ven. Las cuentas están en exclusions.js y planner.js. Lo mismo
// que ui/ExclusionEditor.kt en la app.
import { Exclusions, Geo, num } from "./planner.js?v=20261225u";

const COLOR = "#ff453a";
const STRIPES = "exclusion-stripes";
/** Menos esquinas que esto no encierran nada: la zona no cuenta. */
const MIN_CORNERS = 3;

/**
 * Las rayas del relleno. Van en un SVG aparte que no ocupa lugar: uno escondido con display: none no
 * se pinta en todos los navegadores.
 */
document.body.insertAdjacentHTML(
  "beforeend",
  `<svg aria-hidden="true" style="position: absolute; width: 0; height: 0"><defs>
    <pattern id="${STRIPES}" width="9" height="9" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
      <rect width="9" height="9" fill="${COLOR}" fill-opacity="0.16" /><rect width="3" height="9" fill="${COLOR}" fill-opacity="0.5" />
    </pattern>
  </defs></svg>`,
);

/** Las zonas excluidas de un mapa para dibujarlo: a rayas y con borde punteado. Una a medias, solo su línea. */
export function exclusionLayers(component, { faded, dim, interactive }) {
  const soft = faded || dim;
  const line = { color: COLOR, weight: soft ? 1.5 : 2.5, opacity: soft ? 0.7 : 1, dashArray: "3 6", interactive };
  return (component.exclusions ?? [])
    .filter((polygon) => polygon.length >= 2)
    .map((polygon) =>
      polygon.length < MIN_CORNERS
        ? L.polyline(polygon, line)
        : L.polygon(polygon, { ...line, fillColor: `url(#${STRIPES})`, fillOpacity: soft ? 0.55 : 1 }),
    );
}

const areaText = (polygon) => {
  const area = Geo.area(polygon);
  return area >= 10000 ? `${num(area / 10000, 2)} ha` : `${num(area, area < 10 ? 1 : 0)} m²`;
};

/**
 * El editor de las zonas excluidas del mapa abierto. `app` son las piezas del editor (app.js) que
 * usa: lo que está abierto, cómo se guarda un cambio y las piezas del panel.
 */
export function createExclusionEditor(app) {
  /**
   * La zona que se está dibujando: {id: su mapa, index: su lugar en la lista, before: como estaba, o
   * null si es nueva}. Con null, tocar el mapa hace lo de siempre.
   */
  let drawing = null;

  const bar = document.createElement("div");
  bar.className = "draw-bar";
  bar.hidden = true;
  bar.setAttribute("role", "status");
  bar.innerHTML = `<span></span><button class="button outline small" type="button">Cancelar</button><button class="button primary small" type="button">Listo</button>`;
  bar.querySelectorAll("button")[0].addEventListener("click", cancel);
  bar.querySelectorAll("button")[1].addEventListener("click", finish);
  document.body.append(bar);

  /** El mapa donde se dibuja, o null si no se está dibujando. */
  function component() {
    const c = drawing && app.selected();
    if (!c || c.id !== drawing.id) return null;
    // Deshacer puede quitar la zona que se dibujaba, o las de antes: ahí se deja de dibujar.
    if (c.exclusions.length < drawing.index || (drawing.before && !c.exclusions[drawing.index])) {
      drawing = null;
      return null;
    }
    return c;
  }

  /** Empieza a dibujar una zona nueva, o sigue la `index` que quedó a medias. */
  function start(index = null) {
    const c = app.selected();
    if (c?.type !== "map" || component()) return;
    if (c.boundary.length < MIN_CORNERS) return app.toast("Primero marca el área en el mapa");
    drawing = index === null ? { id: c.id, index: c.exclusions.length, before: null } : { id: c.id, index, before: [...c.exclusions[index]] };
    show();
  }

  /** Listo: la zona queda. Con menos de tres esquinas no encierra nada, así que no se guarda. */
  function finish() {
    const c = component();
    const polygon = c?.exclusions[drawing.index];
    const unfinished = polygon && polygon.length < MIN_CORNERS;
    const { index } = drawing ?? {};
    drawing = null;
    if (unfinished) {
      app.editGeometry(() => c.exclusions.splice(index, 1));
      app.toast("Una zona excluida necesita al menos 3 esquinas", true);
      rebuildPanel();
    } else {
      show();
    }
  }

  /** Cancela: la zona vuelve a como estaba antes de dibujar (una nueva se quita). */
  function cancel() {
    const c = component();
    const { index, before } = drawing ?? {};
    drawing = null;
    if (c?.exclusions[index]) {
      app.editGeometry(() => c.exclusions.splice(index, 1, ...(before ? [before] : [])));
      rebuildPanel();
    } else {
      show();
    }
  }

  /** Al salir del mapa sin tocar Listo: lo dibujado queda, menos una zona a medias. */
  function leave() {
    const c = component();
    const polygon = c?.exclusions[drawing.index];
    if (polygon && polygon.length < MIN_CORNERS && !drawing.before) {
      c.exclusions.splice(drawing.index, 1);
      app.save();
    }
    drawing = null;
    bar.hidden = true;
  }

  function show() {
    app.refresh();
    rebuildPanel();
  }

  /** Vuelve a armar el panel sin que la sección se mueva de donde está. */
  function rebuildPanel() {
    const panel = document.getElementById("component-params");
    const top = panel.scrollTop;
    app.buildPanel();
    panel.scrollTop = top;
  }

  /** Un toque en el mapa mientras se dibuja: pone una esquina. Devuelve si era para esto. */
  function click(point) {
    const c = component();
    if (!c) return false;
    app.editGeometry(() => {
      const polygon = c.exclusions[drawing.index] ?? [];
      c.exclusions[drawing.index] = Geo.insertIntoPolygon(polygon, point);
    });
    rebuildPanel();
    return true;
  }

  /** El mensaje de arriba mientras se dibuja. Devuelve si se ve (y entonces la pista del mapa sobra). */
  function hint() {
    const c = component();
    if (!c) {
      bar.hidden = true;
      return false;
    }
    const count = c.exclusions[drawing.index]?.length ?? 0;
    bar.querySelector("span").textContent =
      count === 0
        ? "Marca las esquinas de la zona"
        : count < MIN_CORNERS
          ? "Marca al menos 3 esquinas"
          : "Marca más esquinas o termina con Listo";
    bar.querySelectorAll("button")[1].disabled = count < MIN_CORNERS;
    bar.hidden = false;
    return true;
  }

  /** Las esquinas que se arrastran y los puntos medios, de todas las zonas o solo de la que se dibuja. */
  function drawHandles(c) {
    c.exclusions.forEach((_, i) => {
      if (component() && drawing.index !== i) return;
      // La zona, con la forma que espera drawShapeHandles (la misma de las zonas restringidas).
      const shape = {
        get boundary() {
          return c.exclusions[i];
        },
        set boundary(polygon) {
          c.exclusions[i] = polygon;
        },
      };
      app.drawShapeHandles(shape, {
        circle: false,
        closed: true,
        complete: false,
        css: " excluded",
        // Quitar la tercera esquina dejaría de excluirla sin decirlo: para eso está borrar.
        keep: () => {
          if (component() || c.exclusions[i].length !== MIN_CORNERS) return false;
          app.toast("Una zona excluida necesita al menos 3 esquinas. Para quitarla, bórrala en el panel");
          return true;
        },
      });
    });
  }

  function remove(c, index) {
    app.editGeometry(() => c.exclusions.splice(index, 1));
    rebuildPanel();
  }

  /** La sección «ZONAS EXCLUIDAS» del panel del mapa. */
  function buildParams(params, c) {
    app.section(params, "ZONAS EXCLUIDAS");
    app.note(params, "Una laguna, una casa o un sitio donde no quieres volar: el dron lo rodea y no toma fotos ahí.");
    c.exclusions.forEach((polygon, i) => {
      const current = component() && drawing.index === i;
      if (!polygon.length && !current) return;
      const row = document.createElement("div");
      row.className = `component-card exclusion-row${current ? " selected" : ""}`;
      row.innerHTML = `
        <button class="exclusion-main" type="button">
          <span class="component-icon exclusion-icon"><svg><use href="#i-zone" /></svg></span>
          <span class="body"><span class="name">Zona excluida ${i + 1}</span><span class="meta"></span></span>
        </button>
        <button class="icon-button" type="button" title="Borrar" aria-label="Borrar la zona excluida ${i + 1}"><svg><use href="#i-delete" /></svg></button>`;
      const meta = row.querySelector(".meta");
      app.helpUpdaters.push(() => {
        const now = c.exclusions[i] ?? [];
        meta.textContent = Exclusions.counts(now) ? areaText(now) : now.length < MIN_CORNERS ? "A medias: le faltan esquinas" : "Sin área: no cuenta";
      });
      row.title = polygon.length < MIN_CORNERS ? "Seguir marcando esquinas" : "Ver en el mapa";
      row.addEventListener("click", () => {
        if (current) return;
        if (c.exclusions[i].length < MIN_CORNERS) start(i);
        else app.fitTo(c.exclusions[i]);
      });
      const trash = row.querySelector(".icon-button");
      trash.addEventListener("click", (event) => {
        event.stopPropagation();
        if (current) cancel();
        else if (!component()) remove(c, i);
      });
      // Mientras se dibuja otra no se borra: cambiarían los lugares en la lista.
      trash.disabled = Boolean(component()) && !current;
      params.append(row);
    });
    if (component()) {
      app.buttonRow(params, [
        ["Cancelar", cancel],
        ["Listo", (c.exclusions[drawing.index]?.length ?? 0) < MIN_CORNERS ? null : finish],
      ]);
    } else {
      const add = app.buttonParam(params, "Añadir zona excluida", () => start());
      add.insertAdjacentHTML("afterbegin", '<svg><use href="#i-add" /></svg>');
    }
    const status = document.createElement("div");
    status.className = "section-note";
    params.append(status);
    app.helpUpdaters.push(() => {
      const problems = warnings().filter((w) => w.component.id === c.id);
      status.textContent = problems.length
        ? problems.map((w) => `${w.message}.`).join("\n")
        : c.avoid?.length
          ? "También rodea las zonas restringidas de la misión."
          : "";
      status.hidden = !status.textContent;
      status.classList.toggle("zone-status", problems.length > 0);
    });
    app.note(params, "Si es un obstáculo que tampoco se debe cruzar al ir y volver, usa «Zona restringida» en vez de esto.");
  }

  const warnings = () => (app.planResult() ? Exclusions.warnings(app.planResult()) : []);

  /** El aviso sobre el mapa cuando un mapa no se vuela entero, si no hay otro más grave (zone-warning). */
  function renderWarning(el) {
    const all = warnings();
    el.classList.toggle("partial", all.length > 0);
    el.hidden = !all.length;
    if (!all.length) return;
    el.querySelector("span").textContent = all[0].message + (all.length > 1 ? `  ·  +${all.length - 1}` : "");
    el.title = all.map((w) => `${w.message}.`).join("\n");
    el.onclick = () => app.showView(all[0].component.id);
  }

  /** Lo que añade a la ayuda de «Tomar las fotos por» tiempo. */
  const timeHelp = (route) => (route?.cut ? ". Como este mapa rodea zonas, las fotos van por distancia" : "");

  return {
    get drawing() {
      return component() !== null;
    },
    start,
    click,
    cancel,
    leave,
    hint,
    drawHandles,
    buildParams,
    renderWarning,
    timeHelp,
  };
}
