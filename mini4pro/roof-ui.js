// «Levantar un techo» en la pantalla: se toca la casa en el mapa y el panel arma la misión completa.
// Las cuentas están en roof-job.js y los contornos de los edificios en buildings.js. Lo mismo que
// ui/RoofJobActivity.kt en la app.
import { Geo, MapPlanner, cameraFor, formatDuration, newPlan, num, planPoints, projection, takeoffOf } from "./planner.js?v=20261229e";
import { contains, createBuildings, shifted } from "./buildings.js?v=20261229e";
import { RoofJob } from "./roof-job.js?v=20261231t";

const OPTIONS_KEY = "mini4pro.techo.2";
/** Más lejos que esto las casas no se distinguen: no se piden sus contornos. */
const CLOSE_ZOOM = 17;
const CREDIT = "Edificios © OpenStreetMap";
const ACCENT = "#2f9bff";
const COVER = "#ffd36b";
/** Cuánto se lee del LiDAR a cada lado (m): primero lo justo para la altura y después todo lo que rodean las órbitas. */
const CLOSE_LOOK = 30;
const WIDE_LOOK = 100;
const WIDEST_LOOK = 180;
/** Cuánto se puede correr la casa sin volver a leer (m). */
const SAME_PLACE = 25;
/** Con un decimal solo si hace falta: 12 y 3.5. */
const short = (x) => num(x, Math.abs(x - Math.round(x)) < 0.05 ? 0 : 1);
const round7 = (x) => Math.round(x * 1e7) / 1e7;
const $ = (id) => document.getElementById(id);

/**
 * `app`: lo que usa del editor.
 * - map, storage, toast(texto, error)
 * - drone(): el dron de las misiones nuevas · nextName(): el nombre si no se escribe uno
 * - drawPlan(plan, capa, opciones): dibuja la ruta · showStats(caja, cifras)
 * - fitTo(puntos): los encuadra al lado del panel · takeoffIcon(texto): la H del despegue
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
  const covered = L.polygon([], { color: COVER, weight: 2, dashArray: "6 6", opacity: 0.9, fillColor: COVER, fillOpacity: 0.06, interactive: false });
  const handles = L.layerGroup();

  let open = false;
  /** Los edificios escogidos, por id, y las esquinas marcadas a mano. */
  let picked = new Set();
  let corners = [];
  /** Cuánto se corrieron los contornos (m) para que caigan sobre la foto del mapa. */
  let offset = { x: 0, y: 0 };
  let options = RoofJob.defaults();
  /** Los pisos escogidos con los botones; null si la altura se midió o se escribió. */
  let floors = null;
  /** De dónde salió la altura del techo: "lidar", "map" (OpenStreetMap), "hand" o null si todavía no se sabe. */
  let source = null;
  /** Lo leído del LiDAR: { state: "loading" | "near" | "ready" | "none" | "failed", center, grid }. "near": ya se sabe la altura, faltan los alrededores. */
  let look = null;
  let site = null;
  let design = null;
  let plan = null;
  let status = "";
  let timer = null;
  /** Si ya se encuadró la misión de esta casa. */
  let fitted = false;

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
    changed();
  }

  function drawBuildings() {
    const all = buildings.all();
    outlines.setLatLngs(all.filter((b) => !picked.has(b.id)).map((b) => [shifted(b.outline, offset)]));
    chosen.setLatLngs(all.filter((b) => picked.has(b.id)).map((b) => [shifted(b.outline, offset)]).concat(corners.length >= 3 ? [[corners]] : []));
    sketch.setLatLngs(corners.length === 2 ? corners : []);
  }

  // ---------- La altura, con el LiDAR ----------

  /** El LiDAR se trae la primera vez que hace falta. Recuerda lo que ya bajó. */
  let reader = null;
  const readerOf = () =>
    (reader ??= Promise.all([import("./roof-site.js?v=20261229e"), import("./lidar-source.js?v=20261228d")]).then(([{ roofSite }, { loadHeights, remembered }]) => {
      const read = remembered();
      return { roofSite, load: (center, half) => loadHeights(...center, half, read) };
    }));

  /** Lee las alturas de donde está la casa escogida, si no son las que ya se tienen. */
  async function measure() {
    const frame = RoofJob.frame(roofs());
    if (!frame) return forget();
    if (look && look.state !== "failed" && Geo.distance(look.center, frame.center) < SAME_PLACE) return void readSite();
    const mine = (look = { state: "loading", center: frame.center, grid: null });
    site = null;
    if (source === "lidar") source = null;
    try {
      const { roofSite, load } = await readerOf();
      mine.roofSite = roofSite;
      for (const [half, state] of [[Math.min(WIDE_LOOK, CLOSE_LOOK + frame.length / 2), "near"], [WIDE_LOOK, "ready"]]) {
        const grid = await load(frame.center, half);
        if (look !== mine) return;
        Object.assign(mine, { grid, half, state: grid ? state : "none" });
        readSite();
        update();
        if (!grid) return;
      }
    } catch (error) {
      if (look !== mine) return;
      console.warn("LiDAR:", error);
      // Si llegó la altura pero no lo de alrededor, la altura sirve igual.
      mine.state = "failed";
      mine.grid = null;
      site = null;
      reader = null;
      update();
    }
  }

  /** Con una propiedad grande la órbita se sale de lo leído: se lee más lejos. */
  async function lookFarther() {
    if (!site || !design || look.half >= WIDEST_LOOK) return;
    const reach = design.reach + Geo.distance(look.center, RoofJob.frame(roofs()).center);
    if (reach <= look.half) return;
    const [mine, half] = [look, Math.min(WIDEST_LOOK, Math.ceil(reach) + 15)];
    mine.state = "near";
    try {
      const { load } = await readerOf();
      const grid = await load(mine.center, half);
      if (look !== mine) return;
      if (grid) Object.assign(mine, { grid, half });
    } catch (error) {
      console.warn("LiDAR:", error);
      if (look !== mine) return;
      // Se queda con lo que ya se sabía de más cerca.
      mine.half = WIDEST_LOOK;
      mine.short = true;
    }
    mine.state = "ready";
    readSite();
    update();
  }

  /** La altura y los alrededores de los techos escogidos, con lo ya leído. */
  function readSite() {
    if (!look?.grid) return;
    const found = look.roofSite(look.grid, roofs());
    // Mientras faltan los alrededores solo vale la altura.
    site = look.state === "ready" ? found : null;
    look.height = found && Math.min(RoofJob.MAX_ROOF, Math.max(RoofJob.MIN_ROOF, found.height));
    if (look.height && source !== "hand") {
      options.roofHeight = look.height;
      floors = null;
      source = "lidar";
    } else if (!look.height && source === "lidar") source = null;
  }

  function forget() {
    look = null;
    site = null;
    source = null;
    floors = null;
    options.takeoff = null;
    options.cover = null;
  }
  /** Se está leyendo algo que cambia la misión. */
  const measuring = () => (look?.state === "loading" || look?.state === "near") && source !== "hand";

  // ---------- Mapa ----------

  function pick(building) {
    // La primera casa dice su altura, si OpenStreetMap la sabe. El LiDAR, si contesta, manda sobre esto.
    if (!picked.size && source !== "hand") {
      if (building.floors) setFloors(Math.min(19, Math.max(1, Math.round(building.floors))), "map");
      else if (building.height >= RoofJob.MIN_ROOF) setHeight(Math.min(RoofJob.MAX_ROOF, building.height), "map");
    }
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
    changed();
  }

  /** Cambió lo que se escogió: se mide y, la primera vez que hay misión, se encuadra para ver por dónde pasa el dron. */
  function changed() {
    if (!RoofJob.frame(roofs())) forget();
    fitted &&= Boolean(plan);
    measure();
    update();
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

  const icon = (className, size, html = "", anchor = size / 2) => L.divIcon({ className: "", html: `<div class="${className}">${html}</div>`, iconSize: [size, size], iconAnchor: [anchor, anchor] });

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
      marker.on("dragend", changed);
      marker.on("click", (event) => {
        L.DomEvent.stop(event);
        corners.splice(i, 1);
        changed();
      });
      handles.addLayer(marker);
    });
    const frame = picked.size ? RoofJob.frame(roofs()) : null;
    if (!frame) return;
    // En la esquina de la derecha: en el centro va la H.
    const side = frame.corners.reduce((a, b) => (b[1] > a[1] ? b : a));
    const mover = L.marker(side, {
      icon: icon("move-handle", 32, '<svg><use href="#i-move" /></svg>'),
      draggable: true,
      title: "Arrástralo si el contorno no cae justo sobre la casa",
      zIndexOffset: 1200,
    });
    const from = { ...offset };
    mover.on("drag", () => {
      const { lat, lng } = mover.getLatLng();
      const v = projection(side).toLocal([lat, lng]);
      offset = { x: from.x + v.x, y: from.y + v.y };
      drawBuildings();
      drawRoute();
    });
    mover.on("dragend", changed);
    handles.addLayer(mover);
  }

  /** La H y los bordes de la propiedad, cuando ya hay misión. */
  function drawMissionHandles() {
    if (!design) return;
    const at = takeoffOf(plan);
    if (at) {
      const h = L.marker(at, { icon: app.takeoffIcon(options.takeoff ? "Despegue" : "Despegue (auto)"), draggable: true, zIndexOffset: 1400, title: "Arrástrala a donde vas a poner el dron" });
      const place = () => {
        const { lat, lng } = h.getLatLng();
        options.takeoff = [round7(lat), round7(lng)];
        options.from = roofs().some((r) => contains(r, options.takeoff)) ? "roof" : "ground";
      };
      h.on("drag", () => {
        place();
        drawRoute();
        renderPanel();
      });
      h.on("dragend", () => {
        remember();
        update();
      });
      handles.addLayer(h);
    }
    if (!options.rings) return;
    // Un punto en cada lado del círculo, y el candado entre dos de ellos.
    const before = design.cover;
    const spots = [];
    const put = (side, settings) => {
      const marker = L.marker(edgeOf(before, side), settings);
      spots.push({ side, marker });
      handles.addLayer(marker);
      return marker;
    };
    for (const side of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const edge = put(side, { icon: icon("cover-handle", 16), draggable: true, title: "Arrástralo para cubrir más o menos de la propiedad", zIndexOffset: 900 });
      edge.on("drag", () => {
        const { lat, lng } = edge.getLatLng();
        options.cover = RoofJob.stretch(before, side, [lat, lng], options.centered);
        drawRoute();
        // Los demás siguen al círculo mientras se arrastra.
        for (const other of spots) if (other.marker !== edge) other.marker.setLatLng(edgeOf(options.cover, other.side));
        renderPanel();
      });
      edge.on("dragend", update);
    }
    // Por fuera del círculo, para que no tape los puntos cuando es pequeño.
    const lock = put([Math.SQRT1_2, -Math.SQRT1_2], {
      icon: icon(`lock-handle${options.centered ? "" : " open"}`, 28, `<svg><use href="#i-${options.centered ? "lock" : "unlock"}" /></svg>`, 3),
      title: options.centered ? "Centro fijo en el del mapa: tócalo para soltarlo" : "Centro suelto: tócalo para fijarlo en el del mapa",
      zIndexOffset: 950,
    });
    lock.on("click", (event) => {
      L.DomEvent.stop(event);
      setCentered(!options.centered);
    });
  }

  /** El punto del borde del círculo hacia `[x, y]`. */
  const edgeOf = ({ center, radius }, [x, y]) => projection(center).toGeo({ x: x * radius, y: y * radius });

  /** Cierra o abre el candado. Al abrirlo el círculo se queda donde está; al cerrarlo vuelve al centro del mapa con su tamaño. */
  function setCentered(on) {
    if (options.cover && design) options.cover = design.cover;
    options.centered = on;
    remember();
    update();
  }

  // ---------- Misión ----------

  function drawRoute() {
    route.clearLayers();
    // Sin saber la altura no hay misión que enseñar: saldría una que no es.
    design = source ? RoofJob.design(roofs(), options, app.drone(), site) : null;
    plan = design && { ...newPlan($("roof-name").value.trim() || app.nextName(), design.components, app.drone()), takeoff: design.takeoff };
    const result = plan ? app.drawPlan(plan, route, { faded: true }) : null;
    const shown = design && options.rings ? projection(design.cover.center) : null;
    covered.setLatLngs(shown ? Array.from({ length: 72 }, (_, k) => shown.toGeo({ x: design.cover.radius * Math.cos((k * Math.PI) / 36), y: design.cover.radius * Math.sin((k * Math.PI) / 36) })) : []);
    app.showStats($("roof-stats"), [
      ["Duración", result ? formatDuration(result.durationSeconds) : "—"],
      ["Fotos", result ? String(result.photoCount) : "—"],
      ["Detalle", design ? `${num(MapPlanner.gsd(cameraFor(design.components[0]), design.above) * 10, 1)} mm/px` : "—"],
    ]);
    return result;
  }

  function update() {
    drawBuildings();
    drawRoute();
    lookFarther();
    drawHandles();
    drawMissionHandles();
    renderPanel();
    renderHint();
    if (plan && !fitted && !measuring()) {
      fitted = true;
      fit();
    }
  }

  /** De dónde salió la altura del techo, o qué falta para saberla. */
  function heightText() {
    if (!look) return "Toca la casa y se mide sola";
    const credit = "LiDAR del USGS, 2023 a 2025";
    if (source === "hand") return `Del suelo de la casa al techo${look.height ? `. El LiDAR mide ${short(look.height)} m` : ""}`;
    if (source === "lidar") return `Medida del suelo al techo (${credit}). Corrígela si la casa cambió`;
    if (look.state === "loading") return `Midiendo el techo con el ${credit}…`;
    const rest = source === "map" ? "Según OpenStreetMap: revísala" : "Escoge los pisos o escríbela";
    return look.state === "failed" ? `No se pudo medir: falló la conexión. ${rest}` : `Aquí no hay medida del techo. ${rest}`;
  }

  function renderPanel() {
    const list = roofs();
    const frame = RoofJob.frame(list);
    const problem = list.length ? RoofJob.problem(list, options) : null;
    const size = frame && `${short(frame.length)} × ${short(frame.width)} m`;
    const what = list.length > 1 ? `${list.length} techos en ${size}` : `Techo de ${size}`;
    const step = measuring() ? (look.state === "near" ? "mirando los árboles y las casas de alrededor…" : "midiendo la altura…") : source ? "" : "falta la altura";
    $("roof-summary").textContent = problem ?? (frame ? (step ? `${what} · ${step}` : what) : "Todavía sin casa");
    $("roof-summary").classList.toggle("warn", Boolean(problem) || Boolean(frame && !source && !measuring()));
    $("roof-create").disabled = !plan || measuring();
    $("roof-create").textContent = frame && measuring() ? "Midiendo…" : "Crear misión";
    $("roof-clear").hidden = !picked.size && !corners.length;

    const field = (id, value) => document.activeElement !== $(id) && ($(id).value = value);
    const mark = (id, key, value) => document.querySelectorAll(`#${id} button`).forEach((b) => b.classList.toggle("selected", b.dataset[key] === String(value)));
    field("roof-height", source ? short(options.roofHeight) : "");
    $("roof-height").disabled = !frame;
    $("roof-height-help").textContent = heightText();
    // Con la medida del LiDAR los pisos sobran.
    $("roof-floors").hidden = !frame || Boolean(look?.height) || look?.state === "loading";
    mark("roof-floors", "floors", floors);
    $("roof-measured").hidden = !(source === "hand" && look?.height && Math.abs(look.height - options.roofHeight) > 0.05);
    $("roof-measured").textContent = look?.height ? `Usar ${short(look.height)} m` : "";

    mark("roof-from", "from", options.from);
    $("roof-from-help").textContent =
      options.from === "roof"
        ? `Pon la H en el lugar del techo de donde va a salir${design?.base ? `: queda ${short(design.base)} m más bajo que la parte alta` : ""}`
        : `Arrastra la H hasta donde lo vas a poner${design ? `: el techo queda ${short(design.base)} m más alto` : ""}`;

    field("roof-above", short(options.above));
    mark("roof-detail", "above", options.above);
    const tell = (id, wanted, real, text) => {
      const raised = design && real > wanted + 0.05;
      $(id).textContent = raised ? `Sube a ${short(real)} m para pasar ${RoofJob.CLEARANCE} m por encima de lo más alto que hay debajo` : text;
      $(id).classList.toggle("raised", Boolean(raised));
    };
    tell("roof-above-help", options.above, design?.above, design ? `Vuela a ${short(design.base + design.above)} m sobre el despegue` : "Más cerca da más detalle y más fotos");

    $("roof-rings").checked = options.rings;
    document.querySelectorAll(".roof-ring").forEach((e) => (e.hidden = !options.rings));
    field("roof-ring-above", short(options.ringAbove));
    const orbits = design?.components.slice(1) ?? [];
    const seen = !design || (site && !look.short);
    tell("roof-ring-help", options.ringAbove, design?.ringAbove, orbits.length ? `A ${short(orbits[0].radius)} y ${short(orbits[1].radius)} m del centro, con la cámara ya apuntada` : "Más altas ven más alrededor");
    if (!seen && !measuring()) $("roof-ring-help").textContent += `. ${site ? "No se pudo medir hasta tan lejos" : "Sin medida de los alrededores"}: mira tú que pasen por encima de árboles y casas`;
    field("roof-cover", design ? short(design.cover.radius) : "");
    $("roof-cover").disabled = !design;
    const { count = 0, reach = 0 } = design?.shade ?? {};
    const shade = count ? ` Hay ${count === 1 ? "una cosa que le puede dar sombra" : `${count} cosas que le pueden dar sombra`} al techo, hasta a ${short(reach)} m del centro.` : "";
    $("roof-cover-help").textContent = design
      ? `${design.whole ? "El círculo amarillo cabe entero, del suelo al techo, en cada foto de la órbita lejana." : "El círculo amarillo es muy grande y se corta en algunas fotos."} Arrastra sus bordes para cubrir más o menos.${shade}`
      : "Lo que tiene que caber entero en cada foto de la órbita lejana";
    $("roof-cover-help").classList.toggle("raised", Boolean(design && !design.whole));
    $("roof-centered").checked = options.centered;
    $("roof-centered-help").textContent = options.centered
      ? "El círculo amarillo y las dos órbitas usan el centro del mapa: al arrastrar un borde solo cambia el tamaño"
      : "Al arrastrar un borde el lado contrario se queda quieto: así el círculo se corre hacia un lado";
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
          ? plan
            ? "Arrastra la H hasta donde vas a despegar y los puntos amarillos hasta cubrir la propiedad · toca otra casa para sumarla"
            : "Toca otra casa para sumarla o la misma para quitarla · arrastra las flechas si el contorno no cae sobre el techo"
          : corners.length
            ? "Arrastra una esquina para moverla o tócala para quitarla · toca el mapa para poner otra"
            : map.getZoom() < CLOSE_ZOOM
              ? "Busca la dirección arriba o acércate hasta ver las casas"
              : "Toca la casa · si no tiene contorno, marca las esquinas del techo con clics");
    hint.hidden = false;
  }

  function setHeight(value, from) {
    options.roofHeight = value;
    source = from;
    floors = null;
  }
  function setFloors(n, from) {
    setHeight(RoofJob.heightOf(n), from);
    floors = n;
  }
  const KEPT = ["above", "ringAbove", "rings", "white", "from", "centered"];
  const remember = () => app.storage.set(OPTIONS_KEY, JSON.stringify(Object.fromEntries(KEPT.map((key) => [key, options[key]]))));

  // ---------- Panel ----------

  document.querySelectorAll("#roof-floors button").forEach((button) =>
    button.addEventListener("click", () => {
      setFloors(Number(button.dataset.floors), "hand");
      update();
    }),
  );
  document.querySelectorAll("#roof-detail button").forEach((button) =>
    button.addEventListener("click", () => {
      options.above = Number(button.dataset.above);
      remember();
      update();
    }),
  );
  document.querySelectorAll("#roof-from button").forEach((button) =>
    button.addEventListener("click", () => {
      if (options.from === button.dataset.from) return;
      options.from = button.dataset.from;
      // La H de antes quedaba en el otro lado: se busca un lugar nuevo.
      options.takeoff = null;
      remember();
      update();
    }),
  );
  $("roof-measured").addEventListener("click", () => {
    source = "lidar";
    options.roofHeight = look.height;
    floors = null;
    update();
  });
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
      input.value = get() === null ? "" : short(get());
      input.closest(".value-box").classList.remove("invalid");
      update();
    });
    input.addEventListener("keydown", (event) => event.key === "Enter" && input.blur());
  }
  number($("roof-height"), RoofJob.MIN_ROOF, RoofJob.MAX_ROOF, () => (source ? options.roofHeight : null), (value) => setHeight(value, "hand"));
  for (const [id, key] of [["roof-above", "above"], ["roof-ring-above", "ringAbove"]]) {
    number($(id), RoofJob.MIN_ABOVE, RoofJob.MAX_ABOVE, () => options[key], (value) => {
      options[key] = value;
      remember();
    });
  }
  number($("roof-cover"), RoofJob.MIN_COVER, RoofJob.MAX_COVER, () => design?.cover.radius ?? null, (value) => {
    if (design && value !== design.cover.radius) options.cover = { center: design.cover.center, radius: value };
  });
  for (const key of ["rings", "white"]) {
    $(`roof-${key}`).addEventListener("change", (event) => {
      options[key] = event.target.checked;
      remember();
      update();
    });
  }
  $("roof-centered").addEventListener("change", (event) => setCentered(event.target.checked));
  $("roof-clear").addEventListener("click", () => {
    picked = new Set();
    corners = [];
    offset = { x: 0, y: 0 };
    fitted = false;
    forget();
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
    if (!plan || measuring()) return;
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
      for (const key of ["above", "ringAbove"]) if (saved[key] >= RoofJob.MIN_ABOVE && saved[key] <= RoofJob.MAX_ABOVE) options[key] = saved[key];
      if (saved.from === "ground") options.from = "ground";
      for (const key of ["rings", "white", "centered"]) if (typeof saved[key] === "boolean") options[key] = saved[key];
    } catch {
      // Guardado a medias: quedan los de siempre.
    }
    fitted = false;
    forget();
    $("roof-name").value = "";
    $("roof-name").placeholder = app.nextName();
    app.opened();
    $("roof-view").hidden = false;
    for (const l of [outlines, covered, route, chosen, hovered, sketch, handles]) layer.addLayer(l);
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
    // Lo que venga del LiDAR ya no es para nadie.
    look = null;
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
