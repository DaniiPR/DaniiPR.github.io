// «Levantar un techo» en la pantalla: se toca la casa en el mapa y el panel arma la misión completa.
// Las cuentas están en roof-job.js y los contornos de los edificios en buildings.js. Lo mismo que
// ui/RoofJobActivity.kt en la app.
import { Geo, MapPlanner, PlanPlanner, cameraFor, formatDuration, newPlan, num, planPoints, projection } from "./planner.js?v=20261226a";
import { createBuildings, shifted } from "./buildings.js?v=20261228a";
import { RoofJob } from "./roof-job.js?v=20261228a";

const OPTIONS_KEY = "mini4pro.techo";
/** Más lejos que esto las casas no se distinguen: no se piden sus contornos. */
const CLOSE_ZOOM = 17;
const CREDIT = "Edificios © OpenStreetMap";
const ACCENT = "#2f9bff";
/** Con un decimal solo si hace falta: 12 y 3.5. */
const short = (x) => num(x, Math.abs(x - Math.round(x)) < 0.05 ? 0 : 1);
const round7 = (x) => Math.round(x * 1e7) / 1e7;
const $ = (id) => document.getElementById(id);

/**
 * `app`: lo que usa del editor.
 * - map, storage, toast(texto, error)
 * - drone(): el dron de las misiones nuevas · nextName(): el nombre si no se escribe uno
 * - drawPlan(plan, capa, opciones): dibuja la ruta · showStats(caja, cifras)
 * - fitTo(puntos): los encuadra al lado del panel
 * - opened() y closed(): esconder y volver a mostrar la lista · create(plan): guardarla y abrirla
 */
export function createRoofJob(app) {
  const { map } = app;
  const buildings = createBuildings();
  const layer = L.layerGroup();
  // Los contornos van en un lienzo: son cientos y, en un solo SVG, pintarlos trababa el mapa entero.
  map.createPane("buildings").style.zIndex = 380;
  map.getPane("buildings").style.pointerEvents = "none";
  const outlines = L.polygon([], { renderer: L.canvas({ pane: "buildings", padding: 0.2 }), pane: "buildings", color: "#6cb4ff", weight: 1.5, opacity: 0.9, fill: false, interactive: false });
  const hovered = L.polygon([], { color: ACCENT, weight: 2.5, fillColor: ACCENT, fillOpacity: 0.25, interactive: false });
  const chosen = L.polygon([], { color: ACCENT, weight: 2.5, fillColor: ACCENT, fillOpacity: 0.35, interactive: false });
  const sketch = L.polyline([], { color: ACCENT, weight: 2, dashArray: "4 6", interactive: false });
  const route = L.layerGroup();
  const handles = L.layerGroup();

  let open = false;
  /** Los edificios escogidos, por id, y las esquinas marcadas a mano. */
  let picked = new Set();
  let corners = [];
  /** Cuánto se corrieron los contornos (m) para que caigan sobre la foto del mapa. */
  let offset = { x: 0, y: 0 };
  let options = RoofJob.defaults();
  /** Los pisos escogidos con los botones; null si la altura se escribió. */
  let floors = 1;
  let plan = null;
  let status = "";
  let timer = null;

  const known = () => new Map(buildings.all().map((b) => [b.id, b]));
  function roofs() {
    const all = known();
    const list = [...picked].map((id) => all.get(id)).filter(Boolean).map((b) => shifted(b.outline, offset));
    return corners.length >= 3 ? [...list, corners] : list;
  }
  /** El edificio debajo de un punto del mapa, contando lo que se corrieron los contornos. */
  const buildingAt = (latlng) => {
    const pr = projection([latlng.lat, latlng.lng]);
    return buildings.at(pr.toGeo({ x: -offset.x, y: -offset.y }));
  };

  // ---------- Edificios ----------

  const say = (text) => {
    status = text;
    renderHint();
  };

  async function loadBuildings() {
    if (!open) return;
    if (map.getZoom() < CLOSE_ZOOM) return say("");
    const b = map.getBounds();
    const slow = setTimeout(() => say("Buscando los contornos de las casas…"), 400);
    try {
      if (await buildings.load([b.getSouth(), b.getWest(), b.getNorth(), b.getEast()])) adoptClick();
      say("");
    } catch (error) {
      // Al mover el mapa se deja la búsqueda anterior: no es una falla.
      if (error.name !== "AbortError") say("No llegaron los contornos de las casas: marca las esquinas del techo con clics");
    } finally {
      clearTimeout(slow);
    }
  }

  /** Quien tocó la casa antes de que llegara su contorno quería la casa, no una esquina. */
  function adoptClick() {
    const early = corners.length && corners.length < 3 ? buildingAt({ lat: corners[0][0], lng: corners[0][1] }) : null;
    if (!early) return drawBuildings();
    corners = [];
    pick(early);
    update();
    fit();
  }

  function drawBuildings() {
    const all = buildings.all();
    outlines.setLatLngs(all.filter((b) => !picked.has(b.id)).map((b) => [shifted(b.outline, offset)]));
    chosen.setLatLngs(all.filter((b) => picked.has(b.id)).map((b) => [shifted(b.outline, offset)]).concat(corners.length >= 3 ? [[corners]] : []));
    sketch.setLatLngs(corners.length === 2 ? corners : []);
  }

  // ---------- Mapa ----------

  function pick(building) {
    // La primera casa dice su altura, si OpenStreetMap la sabe.
    if (!picked.size && building.floors) setFloors(Math.min(19, Math.max(1, Math.round(building.floors))));
    else if (!picked.size && building.height >= RoofJob.MIN_ROOF) setHeight(Math.min(RoofJob.MAX_ROOF, building.height));
    picked.add(building.id);
  }

  function onClick(event) {
    const building = buildingAt(event.latlng);
    if (building) {
      if (picked.has(building.id)) picked.delete(building.id);
      else pick(building);
      hovered.setLatLngs([]);
    } else {
      const point = [round7(event.latlng.lat), round7(event.latlng.lng)];
      corners = Geo.insertIntoPolygon(corners, point);
    }
    const first = !plan;
    update();
    // Al escoger la casa se acerca, para ver por dónde pasa el dron.
    if (first && picked.size) fit();
  }

  function onMove(event) {
    const building = buildingAt(event.latlng);
    hovered.setLatLngs(building && !picked.has(building.id) ? [shifted(building.outline, offset)] : []);
    map.getContainer().style.cursor = building ? "pointer" : "crosshair";
  }

  function onView() {
    clearTimeout(timer);
    timer = setTimeout(loadBuildings, 350);
    renderHint();
  }

  const icon = (className, size, html = "") => L.divIcon({ className: "", html: `<div class="${className}">${html}</div>`, iconSize: [size, size], iconAnchor: [size / 2, size / 2] });

  function drawHandles() {
    handles.clearLayers();
    corners.forEach((corner, i) => {
      const marker = L.marker(corner, { icon: icon("vertex-handle", 20), draggable: true, title: "Arrástrala para moverla o tócala para quitarla", zIndexOffset: 1000 });
      marker.on("drag", () => {
        const { lat, lng } = marker.getLatLng();
        corners[i] = [round7(lat), round7(lng)];
        drawBuildings();
        drawRoute();
      });
      marker.on("dragend", update);
      marker.on("click", (event) => {
        L.DomEvent.stop(event);
        corners.splice(i, 1);
        update();
      });
      handles.addLayer(marker);
    });
    const frame = picked.size ? RoofJob.frame(roofs()) : null;
    if (!frame) return;
    const mover = L.marker(frame.center, {
      icon: icon("move-handle", 32, '<svg><use href="#i-move" /></svg>'),
      draggable: true,
      title: "Arrástralo si el contorno no cae justo sobre la casa",
      zIndexOffset: 1200,
    });
    const from = { ...offset };
    mover.on("drag", () => {
      const { lat, lng } = mover.getLatLng();
      const v = projection(frame.center).toLocal([lat, lng]);
      offset = { x: from.x + v.x, y: from.y + v.y };
      drawBuildings();
      drawRoute();
    });
    mover.on("dragend", update);
    handles.addLayer(mover);
  }

  // ---------- Misión ----------

  function drawRoute() {
    route.clearLayers();
    const components = RoofJob.components(roofs(), options, app.drone());
    plan = components.length ? newPlan($("roof-name").value.trim() || app.nextName(), components, app.drone()) : null;
    const result = plan ? app.drawPlan(plan, route, { faded: true }) : null;
    const map0 = components[0];
    app.showStats($("roof-stats"), [
      ["Duración", result ? formatDuration(result.durationSeconds) : "—"],
      ["Fotos", result ? String(result.photoCount) : "—"],
      ["Detalle", map0 ? `${num(MapPlanner.gsd(cameraFor(map0), options.above) * 10, 1)} mm/px` : "—"],
    ]);
    return result;
  }

  function update() {
    drawBuildings();
    drawRoute();
    drawHandles();
    renderPanel();
    renderHint();
  }

  function renderPanel() {
    const list = roofs();
    const frame = RoofJob.frame(list);
    const problem = list.length ? RoofJob.problem(list, options) : null;
    const size = frame && `${short(frame.length)} × ${short(frame.width)} m`;
    const what = list.length > 1 ? `${list.length} techos en ${size}` : `Techo de ${size}`;
    $("roof-summary").textContent = problem ?? (frame ? what : "Todavía sin casa");
    $("roof-summary").classList.toggle("warn", Boolean(problem));
    $("roof-create").disabled = !plan;
    $("roof-clear").hidden = !picked.size && !corners.length;
    document.querySelectorAll("#roof-floors button").forEach((b) => b.classList.toggle("selected", Number(b.dataset.floors) === floors));
    if (document.activeElement !== $("roof-height")) $("roof-height").value = short(options.roofHeight);
    if (document.activeElement !== $("roof-above")) $("roof-above").value = short(options.above);
    $("roof-above-help").textContent = `Vuela a ${short(options.roofHeight + options.above)} m sobre el despegue. Más cerca da más detalle y más fotos`;
    $("roof-rings").checked = options.rings;
    $("roof-white").checked = options.white;
  }

  function renderHint() {
    if (!open) return;
    const hint = $("map-hint");
    const left = 3 - corners.length;
    // Con algo ya marcado importa más el próximo paso que cómo va la búsqueda.
    const waiting = !corners.length && !picked.size ? status : "";
    hint.textContent =
      waiting ||
      (corners.length && left > 0
        ? `Sigue marcando esquinas: ${left === 1 ? "falta 1" : `faltan ${left}`}`
        : picked.size
          ? "Toca otra casa para sumarla o la misma para quitarla · arrastra las flechas si el contorno no cae sobre el techo"
          : corners.length
            ? "Arrastra una esquina para moverla o tócala para quitarla · toca el mapa para poner otra"
            : map.getZoom() < CLOSE_ZOOM
              ? "Busca la dirección arriba o acércate hasta ver las casas"
              : "Toca la casa · si no tiene contorno, marca las esquinas del techo con clics");
    hint.hidden = false;
  }

  function setHeight(value) {
    options.roofHeight = value;
    floors = [1, 2, 3].find((n) => RoofJob.heightOf(n) === value) ?? null;
  }
  function setFloors(n) {
    setHeight(RoofJob.heightOf(n));
  }
  const remember = () => app.storage.set(OPTIONS_KEY, JSON.stringify({ above: options.above, rings: options.rings, white: options.white }));

  // ---------- Panel ----------

  document.querySelectorAll("#roof-floors button").forEach((button) =>
    button.addEventListener("click", () => {
      setFloors(Number(button.dataset.floors));
      update();
    }),
  );
  /** Un campo de número: se aplica mientras se escribe si cabe entre los límites y se corrige al salir. */
  function number(input, min, max, get, set) {
    const read = () => Number.parseFloat(input.value.replace(",", "."));
    input.addEventListener("focus", () => input.select());
    input.addEventListener("input", () => {
      const value = read();
      const good = value >= min && value <= max;
      input.closest(".value-box").classList.toggle("invalid", !good);
      if (!good) return;
      set(value);
      update();
    });
    input.addEventListener("blur", () => {
      const value = read();
      if (Number.isFinite(value)) set(Math.min(max, Math.max(min, value)));
      input.value = short(get());
      input.closest(".value-box").classList.remove("invalid");
      update();
    });
    input.addEventListener("keydown", (event) => event.key === "Enter" && input.blur());
  }
  number($("roof-height"), RoofJob.MIN_ROOF, RoofJob.MAX_ROOF, () => options.roofHeight, setHeight);
  number($("roof-above"), RoofJob.MIN_ABOVE, RoofJob.MAX_ABOVE, () => options.above, (value) => {
    options.above = value;
    remember();
  });
  for (const key of ["rings", "white"]) {
    $(`roof-${key}`).addEventListener("change", (event) => {
      options[key] = event.target.checked;
      remember();
      update();
    });
  }
  $("roof-clear").addEventListener("click", () => {
    picked = new Set();
    corners = [];
    offset = { x: 0, y: 0 };
    update();
  });
  $("roof-back").addEventListener("click", () => close());
  $("roof-create").addEventListener("click", create);
  $("roof-name").addEventListener("keydown", (event) => event.key === "Enter" && event.target.blur());
  document.addEventListener("keydown", (event) => {
    if (!open || event.key !== "Escape" || event.defaultPrevented || document.querySelector("dialog[open]")) return;
    const field = document.activeElement;
    // Escribiendo, Escape solo sale del campo.
    if (field?.tagName === "INPUT" && field.type !== "checkbox") field.blur();
    else close();
  });

  function create() {
    if (!plan) return;
    const name = $("roof-name").value.trim();
    const made = { ...plan, name: name || app.nextName() };
    close(false);
    app.create(made);
  }

  function start() {
    if (open) return;
    open = true;
    picked = new Set();
    corners = [];
    offset = { x: 0, y: 0 };
    options = RoofJob.defaults();
    try {
      const saved = JSON.parse(app.storage.get(OPTIONS_KEY) || "{}");
      if (saved.above >= RoofJob.MIN_ABOVE && saved.above <= RoofJob.MAX_ABOVE) options.above = saved.above;
      for (const key of ["rings", "white"]) if (typeof saved[key] === "boolean") options[key] = saved[key];
    } catch {
      // Guardado a medias: quedan los de siempre.
    }
    setFloors(1);
    $("roof-name").value = "";
    $("roof-name").placeholder = app.nextName();
    app.opened();
    $("roof-view").hidden = false;
    for (const l of [outlines, route, chosen, hovered, sketch, handles]) layer.addLayer(l);
    layer.addTo(map);
    map.attributionControl.addAttribution(CREDIT);
    map.doubleClickZoom.disable();
    map.on("click", onClick);
    map.on("mousemove", onMove);
    map.on("moveend", onView);
    update();
    loadBuildings();
  }

  function close(back = true) {
    if (!open) return;
    open = false;
    clearTimeout(timer);
    status = "";
    layer.remove();
    layer.clearLayers();
    hovered.setLatLngs([]);
    map.attributionControl.removeAttribution(CREDIT);
    map.doubleClickZoom.enable();
    map.off("click", onClick);
    map.off("mousemove", onMove);
    map.off("moveend", onView);
    map.getContainer().style.cursor = "";
    $("roof-view").hidden = true;
    $("map-hint").hidden = true;
    app.closed(back);
  }

  /** Encuadra lo que se va a volar. */
  function fit() {
    if (plan) app.fitTo(planPoints(plan));
  }

  return { start, close, fit, isOpen: () => open };
}
