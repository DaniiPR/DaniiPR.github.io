/**
 * Los puntos de control en la pantalla: los blancos en el mapa, su panel, y los diálogos para importar
 * y exportar sus coordenadas. Los cálculos están en ground-control.js y las conversiones en
 * coordinate-file.js y geodesy.js; aquí solo se muestran.
 *
 * `editor` son las piezas del editor (app.js) que usa: el mapa, los puntos que se arrastran y los
 * campos del panel.
 */
import { Geo, compass, componentPoints, neverFlies, newControlPoint, nextControlName, num } from "./planner.js?v=20261225v";
import { CoordinateFile, MAX_BYTES, MAX_TARGET, trimmed } from "./coordinate-file.js?v=20261225v";
import { COORDINATE_SYSTEMS, Geodesy, coordinateSystem } from "./geodesy.js?v=20261225v";
import { GroundControl } from "./ground-control.js?v=20261225v";

/** Más lejos que esto, los nombres se encimarían: se quitan, y más lejos todavía el blanco se encoge. */
const NAMES_ZOOM = 16;
const SMALL_ZOOM = 14;
/** Unas coordenadas a más de esto de la misión casi siempre son del sistema equivocado. */
const FAR_METERS = 5000;
/** Cuántos puntos se enseñan antes de importarlos. */
const PREVIEW_ROWS = 6;

const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};
const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
/** Con 9 decimales una coordenada escrita o importada conserva las décimas de milímetro. */
const round9 = (x) => Math.round(x * 1e9) / 1e9;
/** Donde sirve el State Plane de Puerto Rico. */
const inPuertoRico = ([lat, lon]) => lat > 17.6 && lat < 18.7 && lon > -68.1 && lon < -65;

/** Un campo con una lista desplegable, para los diálogos. */
function selectField(label, options, value, onChange) {
  const field = el("label", "field");
  const select = el("select");
  for (const [key, text] of options) select.append(new Option(text, key, false, key === value));
  select.addEventListener("change", () => onChange(select.value));
  field.append(el("span", "", label), select);
  return field;
}

export function createControlPoints(editor) {
  const { map, section, note, buttonParam, buttonRow, numberParam, choiceParam, checkLine, toolDialog, toast, keepTogether } = editor;
  const plan = () => editor.plan();

  // ---------- En el mapa ----------

  const zoomed = () => {
    map.getContainer().classList.toggle("gcp-far", map.getZoom() < NAMES_ZOOM);
    map.getContainer().classList.toggle("gcp-small", map.getZoom() < SMALL_ZOOM);
  };
  map.on("zoomend", zoomed);
  map.whenReady(zoomed);

  /** El blanco: un tablero blanco y negro, cuadrado si es de control y redondo si es de comprobación. */
  function board(point, classes = "") {
    return el("span", `gcp${point.check ? " round" : ""}${classes}`);
  }

  function icon(point, classes, named = true) {
    const node = board(point, classes);
    if (named) node.append(el("span", "gcp-label", point.name));
    return L.divIcon({ className: "", html: node, iconSize: [22, 22], iconAnchor: [11, 11] });
  }

  /** Los blancos sin arrastrar: en la lista de misiones, en la vista previa o con otro componente abierto. */
  function markers(component, { faded, dim, interactive }) {
    const classes = `${component.enabled ? "" : " off"}${faded ? " faded" : dim ? " dim" : ""}`;
    return component.points.map((point) => L.marker(point.position, { icon: icon(point, classes, !faded), interactive, keyboard: false, zIndexOffset: -500 }));
  }

  function drawHandles(component) {
    component.points.forEach((point, i) => {
      const open = i === editor.selectedPoint();
      const marker = L.marker(point.position, {
        icon: icon(point, `${open ? " open" : ""}${component.enabled ? "" : " off"}`),
        draggable: true,
        zIndexOffset: open ? 1300 : 1000,
        title: "Clic para editarlo · arrastra para moverlo · clic derecho para quitarlo",
      });
      editor.draggable(
        marker,
        (at) => {
          component.points[i].position = at;
          if (editor.selectedPoint() !== i) return;
          editor.fieldSetters.latitude?.(at[0]);
          editor.fieldSetters.longitude?.(at[1]);
        },
        {
          done() {
            // Con elevación es un punto medido: moverlo sin querer dañaría el trabajo de campo.
            if (point.elevation !== null) toast(`Moviste ${point.name}: sus coordenadas ya no son las medidas. Ctrl+Z para deshacerlo`, true, 7000);
          },
        },
      );
      marker.on("click", (event) => {
        L.DomEvent.stop(event);
        if (editor.selectedPoint() !== i) editor.selectPoint(i);
      });
      marker.on("contextmenu", (event) => {
        L.DomEvent.stop(event);
        remove(component, i);
      });
      editor.addHandle(marker, () => component.points[i]?.position);
    });
  }

  /** Un clic en el mapa pone otro blanco y lo abre. */
  function add(component, at) {
    editor.editGeometry(() => component.points.push(newControlPoint(nextControlName(component.points), at)));
    editor.selectPoint(component.points.length - 1);
  }

  function remove(component, index) {
    const open = editor.selectedPoint();
    editor.editGeometry(() => component.points.splice(index, 1));
    // El punto abierto sigue abierto; si era el que se quitó, se vuelve a la lista.
    editor.selectPoint(open === null || open === index ? null : open > index ? open - 1 : open);
  }

  function hint(component) {
    if (!component.points.length) return "Haz clic en el mapa donde va cada blanco, o toca «Proponer puntos» en el panel";
    return editor.selectedPoint() !== null
      ? "Arrastra el blanco para moverlo · haz clic en el mapa para poner otro"
      : "Haz clic en un blanco para editarlo o en el mapa para poner otro · arrástralo para moverlo · cuadrado = control, redondo = comprobación";
  }

  function stats(component) {
    const check = component.points.filter((p) => p.check).length;
    const review = component.enabled ? GroundControl.review(plan()) : null;
    const well = review?.points.filter((p) => p.componentId === component.id && p.good >= GroundControl.MIN_PHOTOS).length;
    return [
      ["Control", String(component.points.length - check)],
      ["Comprobación", String(check)],
      ["En fotos", component.points.length && review?.photos ? `${well} de ${component.points.length}` : "—"],
    ];
  }

  // ---------- Panel ----------

  /** Cuántas fotos ven un blanco: las que cuentan son las que lo tienen lejos del borde. */
  const photosText = ({ good }) => (good === 0 ? "ninguna foto lo ve bien" : count(good, "foto", "fotos"));

  function buildPanel(params, component, index) {
    if (component.points[index]) buildPoint(params, component, index);
    else buildList(params, component);
  }

  function buildList(params, component) {
    const points = component.points;
    if (!component.enabled) note(params, "Estos puntos están apagados: se quedan en la misión pero no cuentan. Toca el ojo para volver a usarlos.");

    // Primero lo que hay que corregir: debajo de quince puntos no se vería.
    const checks = el("div", "checks");
    if (points.length && component.enabled) {
      section(params, "REVISIÓN DE LOS PUNTOS");
      const review = el("div", "review");
      review.append(checks);
      params.append(review);
    }

    section(params, "PUNTOS");
    if (!points.length) note(params, "Los blancos que pones en el suelo y mides con GPS de precisión. Haz clic en el mapa donde va cada uno, deja que se propongan los sitios o importa las coordenadas ya medidas.");
    else if (component.enabled) note(params, "El número de fotos es el de las que ven el blanco lejos del borde.");
    buttonParam(params, "Proponer puntos", () => propose(component));
    buttonRow(params, [
      ["Importar coordenadas", () => importDialog(component)],
      ["Exportar", points.length ? () => exportDialog(component) : null],
    ]);
    const metas = points.map((point, i) => {
      const card = el("button", `component-card${component.enabled ? "" : " off"}`);
      card.type = "button";
      const badge = el("span", "component-icon");
      badge.append(board(point));
      const body = el("span", "body");
      const meta = el("span", "meta");
      body.append(el("span", "name", point.name), meta);
      card.append(badge, body);
      card.insertAdjacentHTML("beforeend", '<svg class="chevron"><use href="#i-chevron" /></svg>');
      card.addEventListener("click", () => editor.selectPoint(i));
      params.append(card);
      return meta;
    });

    section(params, "TAMAÑO DE LOS BLANCOS");
    const size = el("div", "section-note");
    params.append(size);
    const targets = el("a", "button outline small wide param-button", "Imprimir o leer los blancos");
    Object.assign(targets, { href: "gcp.html", target: "_blank", title: "Se abre en otra pestaña" });
    params.append(targets);

    editor.helpUpdaters.push(() => {
      const result = GroundControl.review(plan());
      const own = new Map(result.points.filter((p) => p.componentId === component.id).map((p) => [p.index, p]));
      metas.forEach((meta, i) => {
        const point = component.points[i];
        if (!point) return;
        const seen = result.photos ? own.get(i) : null;
        meta.textContent = keepTogether([point.check ? "Comprobación" : "Control", point.target === null ? null : `blanco ${point.target}`, seen ? photosText(seen) : null].filter(Boolean).join(" · "));
        meta.classList.toggle("warn", Boolean(seen) && seen.good < GroundControl.MIN_PHOTOS);
      });
      const lines = result.warnings.map((text) => checkLine("warn", text));
      if (!result.photos) lines.unshift(checkLine("info", "La misión todavía no toma fotos: añade un mapa o un corredor para saber cuáles se ven."));
      else if (!lines.length) lines.push(checkLine("ok", "Todos se ven bien en 3 fotos o más y están bien repartidos."));
      checks.replaceChildren(...lines);
      size.textContent = keepTogether(GroundControl.targetText(plan()) ?? "Marca un mapa o un corredor para saber de qué tamaño hacerlos.");
    });

    section(params, "SOBRE LAS COORDENADAS");
    note(params, "Las elevaciones quedan tal como las midieron: no se convierten entre altura sobre el mar y altura del elipsoide.");
    note(params, "Tampoco se convierte entre NAD83 y WGS84, que en Puerto Rico se separan unos 60 cm: usa en todo el trabajo el sistema de tu base o de tu agrimensor.");
  }

  /** El nombre, que se cambia mientras se escribe; vacío vuelve al que tenía. */
  function nameParam(params, point) {
    const param = el("div", "param wide-value");
    param.innerHTML = '<div class="param-head"><label for="param-gcp-name">Nombre</label><div class="value-box"><input id="param-gcp-name" type="text" maxlength="40" spellcheck="false" autocomplete="off" /></div></div>';
    const input = param.querySelector("input");
    input.value = point.name;
    let before = null;
    const show = (name) => {
      point.name = name;
      editor.redrawShapes();
      editor.drawHandles();
    };
    input.addEventListener("focus", () => (before = { plan: structuredClone(plan()), name: point.name }));
    // Borrado letra por letra también vuelve al que tenía, no a la última letra.
    input.addEventListener("input", () => show(input.value.trim() || (before?.name ?? point.name)));
    input.addEventListener("blur", () => {
      if (!before) return;
      const changed = before.name !== point.name;
      if (changed) editor.remember(before.plan);
      before = null;
      input.value = point.name;
      if (changed) editor.save();
    });
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") input.blur();
      if (event.key !== "Escape") return;
      event.stopPropagation();
      if (before) show(before.name);
      input.blur();
    });
    params.append(param);
  }

  function buildPoint(params, component, index) {
    const point = component.points[index];
    const total = component.points.length;
    section(params, `PUNTO ${index + 1} DE ${total}`);
    buttonRow(params, [
      ["‹ Anterior", index > 0 ? () => editor.selectPoint(index - 1) : null],
      ["Siguiente ›", index < total - 1 ? () => editor.selectPoint(index + 1) : null],
    ]);
    nameParam(params, point);
    choiceParam(params, point, {
      key: "check",
      label: "Para qué se usa",
      options: [
        [false, "Control"],
        [true, "Comprobación"],
      ],
      rebuild: true,
      help: () => (point.check ? "No entra en el ajuste: sirve para medir cuánto error tiene el modelo" : "Ajusta el modelo a las coordenadas medidas"),
    });
    const fields = {
      get latitude() {
        return point.position[0];
      },
      set latitude(value) {
        point.position = [round9(value), point.position[1]];
      },
      get longitude() {
        return point.position[1];
      },
      set longitude(value) {
        point.position = [point.position[0], round9(value)];
      },
      get target() {
        return point.target;
      },
      set target(value) {
        point.target = value === null ? null : Math.round(value);
      },
    };
    numberParam(params, fields, {
      key: "target",
      label: "Número de blanco",
      min: 1,
      max: MAX_TARGET,
      optional: true,
      placeholder: "Ninguno",
      help: () => (point.target === null ? "Si es un blanco codificado de 12 bits, el número que lleva impreso. Vacío si es de tablero o de cruz." : "El blanco codificado de 12 bits que va en este punto"),
    });

    section(params, "COORDENADAS");
    const wide = () => params.lastElementChild.classList.add("wide-value");
    numberParam(params, fields, { key: "latitude", label: "Latitud", unit: "°", min: -85, max: 85, decimals: 9, handles: true });
    wide();
    numberParam(params, fields, {
      key: "longitude",
      label: "Longitud",
      unit: "°",
      min: -180,
      max: 180,
      decimals: 9,
      handles: true,
      help: () => {
        if (!inPuertoRico(point.position)) return "";
        const at = Geodesy.toSystem("pr_m", point.position);
        return `State Plane de Puerto Rico: norte ${num(at.north, 3)} m, este ${num(at.east, 3)} m`;
      },
    });
    wide();
    numberParam(params, point, {
      key: "elevation",
      label: "Elevación",
      unit: "m",
      min: -500,
      max: 9000,
      decimals: 4,
      optional: true,
      placeholder: "Sin medir",
      help: () => "Tal como la midieron: no se convierte",
    });
    wide();

    section(params, "FOTOS");
    const photos = el("div", "section-note");
    params.append(photos);
    editor.helpUpdaters.push(() => {
      if (!GroundControl.hasPhotos(plan())) {
        photos.textContent = "La misión todavía no toma fotos.";
        return;
      }
      const { seen, good } = GroundControl.photos(plan(), point.position);
      photos.classList.toggle("warn", good < GroundControl.MIN_PHOTOS);
      photos.textContent = keepTogether(
        seen === 0
          ? "No sale en ninguna foto: está fuera de lo que cubre la misión."
          : `Sale en ${count(seen, "foto", "fotos")} y en ${good} se ve bien, lejos del borde.${good < GroundControl.MIN_PHOTOS ? ` Hacen falta ${GroundControl.MIN_PHOTOS} o más: ponlo más adentro del área.` : ""}`,
      );
    });

    section(params, "PUNTO");
    buttonParam(params, "Quitar este punto", () => remove(component, index)).className = "button danger-outline small wide param-button";
  }

  // ---------- Proponer, importar y exportar ----------

  function propose(component) {
    const points = GroundControl.propose(plan());
    if (!points.length) return toast("Primero marca un mapa o un corredor: los puntos se reparten en su área", true);
    if (component.points.length && !confirm(`¿Cambiar ${component.points.length === 1 ? "el punto que hay" : `los ${component.points.length} puntos que hay`} por ${points.length} nuevos? Se puede deshacer.`)) return;
    editor.editGeometry(() => (component.points = points));
    editor.selectPoint(null);
    editor.fitTo(points.map((p) => p.position));
    const check = points.filter((p) => p.check).length;
    toast(`${points.length - check} de control y ${check} de comprobación. Mueve los que caigan donde no se puede poner un blanco`, false, 6000);
  }

  /** Por dónde queda lo que se vuela, para saber si unas coordenadas caen cerca. */
  function missionCenter() {
    const points = plan()
      .components.filter((c) => !neverFlies(c))
      .flatMap(componentPoints);
    if (points.length) return Geo.centroid(points);
    return plan().takeoff ?? null;
  }

  function importDialog(component) {
    const near = missionCenter();
    const chosen = { system: null, order: null, elevationUnit: null, height: null };
    let text = "";
    let result = null;
    let replace = false;
    toolDialog({
      title: "Importar coordenadas",
      confirm: "Importar",
      build(body, ready) {
        const file = el("input");
        file.type = "file";
        file.accept = ".csv,.txt,.tsv,.pnt,.pts,.asc,.xyz,text/plain,text/csv";
        file.hidden = true;
        const pick = el("button", "button outline small wide", "Escoger un archivo CSV o TXT");
        pick.type = "button";
        pick.addEventListener("click", () => file.click());
        const paste = el("label", "field");
        const area = el("textarea");
        Object.assign(area, { rows: 4, spellcheck: false, placeholder: "GCP1, 243210.512, 233410.807, 38.215\nGCP2, 243155.041, 233512.330, 40.102" });
        paste.append(el("span", "", "O pega aquí las líneas: nombre, norte, este y elevación, o latitud y longitud"), area);
        const out = el("div");
        body.append(file, pick, paste, out);

        const load = (value) => {
          text = value;
          Object.assign(chosen, { system: null, order: null, elevationUnit: null, height: null });
          update();
        };
        file.addEventListener("change", async () => {
          const [chosenFile] = file.files;
          if (!chosenFile) return;
          file.value = "";
          if (chosenFile.size > MAX_BYTES) return toast("Ese archivo es demasiado grande para ser una lista de puntos", true);
          const value = CoordinateFile.decode(new Uint8Array(await chosenFile.arrayBuffer()));
          pick.textContent = chosenFile.name;
          area.value = value;
          load(value);
        });
        area.addEventListener("input", editor.debounced(() => load(area.value)));

        const update = () => {
          out.replaceChildren();
          result = null;
          ready(false);
          if (!text.trim()) return;
          const read = CoordinateFile.read(text, { near, ...chosen });
          if (!read.points.length && !chosen.system && !chosen.order) {
            out.append(checkLine("warn", "No se encontraron coordenadas. Cada línea tiene que traer un punto con dos números: norte y este, o latitud y longitud."));
            out.append(...read.notes.map((line) => checkLine("info", line)));
            return;
          }
          const geo = read.system === "geo";
          const change = (key) => (value) => {
            chosen[key] = value;
            // Con otro sistema, el orden y la unidad se vuelven a averiguar.
            if (key === "system") Object.assign(chosen, { order: null, elevationUnit: null });
            update();
          };
          const undecided = read.ambiguous && !chosen.order;
          const grid = el("div", "tool-grid");
          const system = selectField("Sistema de coordenadas", [...(read.system ? [] : [["", "Escógelo"]]), ...COORDINATE_SYSTEMS.map((s) => [s.key, s.label])], read.system ?? "", change("system"));
          system.classList.add("whole");
          grid.append(
            system,
            selectField(
              "Va primero",
              [
                ...(undecided ? [["", "Escógelo"]] : []),
                ["ne", geo ? "La latitud" : "El norte"],
                ["en", geo ? "La longitud" : "El este"],
              ],
              undecided ? "" : read.order,
              change("order"),
            ),
            selectField(
              "Elevación en",
              [
                ["m", "Metros"],
                ["ft", "Pies US"],
              ],
              read.elevationUnit,
              change("elevationUnit"),
            ),
          );
          if (read.height) {
            const height = selectField(
              "Altura",
              [
                ["ellipsoid", "Sobre el elipsoide (la del GPS)"],
                ["sea", "Sobre el nivel del mar"],
              ],
              read.height,
              change("height"),
            );
            height.classList.add("whole");
            grid.append(height);
          }
          out.append(grid);
          if (read.height) out.append(el("p", "fine", "El archivo trae las dos alturas y se diferencian por decenas de metros: usa la misma en todo el trabajo."));
          if (read.system) out.append(el("p", "fine", coordinateSystem(read.system).detail));
          // Sin saber cuál va primero, los puntos que saldrían pueden no ser los del archivo.
          if (read.points.length && !undecided) {
            out.append(el("p", "tool-result", `${count(read.points.length, "punto", "puntos")}. Compáralos con el archivo:`), table(read.points));
          }

          const checks = el("div", "checks");
          if (!read.system) checks.append(checkLine("warn", "No se reconoció el sistema: escógelo arriba. Si no lo sabes, pregúntale a quien midió los puntos."));
          else if (!read.points.length) checks.append(checkLine("warn", "Con ese sistema no se puede leer ningún punto."));
          if (undecided) checks.append(checkLine("warn", "En esta parte de la isla el norte y el este se parecen y las dos maneras de leerlos sirven: escoge arriba cuál va primero."));
          if (read.points.length && near && !undecided) {
            const center = Geo.centroid(read.points.map((p) => p.position));
            const meters = Geo.distance(near, center);
            const where = `a ${editor.distanceText(meters)} al ${compass(Geo.bearing(near, center))} del centro de la misión`;
            if (meters > FAR_METERS) checks.append(checkLine("warn", `Quedan ${where}: revisa el sistema y cuál va primero.`));
            else checks.append(checkLine("ok", meters < 20 ? "Quedan en el centro de la misión." : `Quedan ${where}.`));
          }
          checks.append(...read.notes.map((line) => checkLine("info", line)));
          if (read.points.length && !read.has.elevation) checks.append(checkLine("info", "El archivo no trae elevaciones."));
          out.append(checks);

          if (component.points.length && read.points.length) {
            const merged = CoordinateFile.merge(component.points, read);
            const have = count(component.points.length, "punto", "puntos");
            out.append(
              selectField(
                `Con ${component.points.length === 1 ? "el" : "los"} ${have} que ya hay`,
                [
                  ["merge", `Juntar: cambia ${merged.updated} con el mismo nombre y añade ${merged.added}`],
                  ["replace", "Quitarlos y dejar solo los del archivo"],
                ],
                replace ? "replace" : "merge",
                (value) => (replace = value === "replace"),
              ),
            );
          }
          result = read;
          ready(read.points.length > 0 && !undecided);
        };
        update();
      },
      onConfirm() {
        const merged = CoordinateFile.merge(replace ? [] : component.points, result);
        editor.editGeometry(() => (component.points = merged.points));
        editor.selectPoint(null);
        editor.fitTo(merged.points.map((p) => p.position));
        toast(merged.updated ? `${count(merged.updated, "punto actualizado", "puntos actualizados")} y ${count(merged.added, "nuevo", "nuevos")}` : `Importados ${count(merged.added, "punto", "puntos")}`);
      },
    });
  }

  function table(points) {
    const node = el("table", "gcp-table");
    const row = (tag, cells) => {
      const tr = el("tr");
      tr.append(...cells.map((text) => el(tag, "", text)));
      return tr;
    };
    node.append(row("th", ["Punto", "Latitud", "Longitud", "Elevación"]));
    for (const p of points.slice(0, PREVIEW_ROWS)) {
      node.append(row("td", [p.check ? `${p.name} (comp.)` : p.name, p.position[0].toFixed(7), p.position[1].toFixed(7), p.elevation === null ? "—" : `${trimmed(p.elevation, 3)} m`]));
    }
    if (points.length <= PREVIEW_ROWS) return node;
    const more = row("td", [`y ${points.length - PREVIEW_ROWS} más`]);
    more.firstChild.colSpan = 4;
    node.append(more);
    return node;
  }

  function exportDialog(component) {
    const chosen = { style: "names", system: "geo" };
    let text = "";
    toolDialog({
      title: "Exportar puntos de control",
      confirm: "Descargar",
      build(body, ready) {
        const help = el("p", "fine");
        const sample = el("pre", "gcp-sample");
        const update = () => {
          text = CoordinateFile.write(component.points, chosen);
          const lines = text.trimEnd().split("\n");
          sample.textContent = lines.slice(0, PREVIEW_ROWS + 1).join("\n") + (lines.length > PREVIEW_ROWS + 1 ? `\ny ${lines.length - PREVIEW_ROWS - 1} más` : "");
          const check = component.points.filter((p) => p.check).map((p) => p.name);
          const { label, detail } = coordinateSystem(chosen.system);
          help.textContent = keepTogether(
            [
              `${label}: ${detail}.`,
              chosen.style === "metashape"
                ? "En Metashape se abre en Reference, Import; escoge ahí el mismo sistema. El que tiene número de blanco sale como «target 5», igual que Metashape llama a los que detecta."
                : "Con el nombre de cada columna. Se puede volver a importar aquí.",
              chosen.style === "metashape" && check.length ? `Metashape no lee cuáles son de comprobación: quítales la marca a ${check.join(", ")}.` : null,
            ]
              .filter(Boolean)
              .join(" "),
          );
          ready(true);
        };
        const change = (key) => (value) => {
          chosen[key] = value;
          update();
        };
        body.append(
          selectField(
            "Para",
            [
              ["names", "Agrimensura, otras apps o guardarlo (CSV)"],
              ["metashape", "Metashape (CSV: label, x, y, z)"],
            ],
            chosen.style,
            change("style"),
          ),
          selectField(
            "Sistema de coordenadas",
            COORDINATE_SYSTEMS.map((s) => [s.key, s.label]),
            chosen.system,
            change("system"),
          ),
          help,
          sample,
        );
        update();
      },
      onConfirm() {
        editor.download(`GCP${chosen.style === "metashape" ? " Metashape" : ""}`, "csv", text, "text/csv");
      },
    });
  }

  return { markers, drawHandles, add, hint, stats, buildPanel };
}
