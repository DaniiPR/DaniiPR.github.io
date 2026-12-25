// Las hojas de blancos para imprimir: qué números, de qué tamaño según el vuelo, y cómo se parten en varias
// hojas carta cuando no caben en una. Cada hoja es un dibujo en milímetros.
import { DRONES, MapPlanner, droneCamera, hasPhotoSizes, photoSizeLabel } from "./planner.js?v=20261225y";
import { suggestTargets } from "./cct.js?v=20261225y";
import { CAPTION, DOT_PIXELS, LETTER, PRINT_MARGIN, PRINT_RING, dotForGsd, parseNumbers, printSheets, skippedNumbers, targetPath } from "./gcp-photos.js?v=20261225y";

const $ = (id) => document.getElementById(id);
const PRINT_KEY = "mini4pro.gcp.print.v1";
/** El círculo más grande que cabe entero en una hoja (mm). */
const ONE_SHEET = Math.floor((LETTER.width - 2 * LETTER.edge) / (PRINT_RING[1] + PRINT_MARGIN) / 5) * 5;
const BOX = { w: LETTER.width - 2 * LETTER.edge, h: LETTER.height - 2 * LETTER.edge };

/**
 * Dónde poner el centro a lo largo de [count] hojas de [size] mm: en el medio, o lo más cerca del medio
 * que deje el círculo central ([r]) entero en una hoja, para que ninguna unión lo cruce. `lo` y `hi`:
 * hasta dónde se puede mover sin que el blanco se salga.
 */
function clearOfJoints(count, size, r, lo, hi) {
  const middle = Math.min(Math.max((count * size) / 2, lo), hi);
  const spots = [middle];
  for (let j = 1; j < count; j++) spots.push(j * size - r - 4, j * size + r + 4);
  const clear = (c) => c >= lo && c <= hi && Array.from({ length: count - 1 }, (_, j) => Math.abs((j + 1) * size - c)).every((d) => d >= r + 3.9);
  return spots.filter(clear).sort((a, b) => Math.abs(a - middle) - Math.abs(b - middle))[0] ?? middle;
}

/** Una hoja de un blanco: el pedazo que le toca del dibujo entero. */
export function sheetSvg(target, dotMm, col, row) {
  const { cols, rows, side } = printSheets(dotMm);
  const many = cols * rows > 1;
  const cx = clearOfJoints(cols, BOX.w, dotMm / 2, side / 2, cols * BOX.w - side / 2);
  const cy = many ? clearOfJoints(rows, BOX.h, dotMm / 2, side / 2, rows * BOX.h - side / 2 - CAPTION) : (BOX.h - CAPTION) / 2;
  const below = cy + side / 2;
  // El número, entero en una hoja aunque la unión pase por el medio.
  const joint = Math.round(cx / BOX.w) * BOX.w;
  const split = many && joint > 0 && joint < cols * BOX.w && Math.abs(joint - cx) < 20;
  // Girado un poco, ningún sector termina justo en una unión. El giro no cambia el número.
  const turn = many ? " rotate(15)" : "";
  const { width, height, edge } = LETTER;
  const foot = height - edge / 2;
  // Las marcas de corte van por fuera de lo que se usa, en las cuatro esquinas.
  const corners = [
    [edge, edge, -1, -1],
    [width - edge, edge, 1, -1],
    [edge, height - edge, -1, 1],
    [width - edge, height - edge, 1, 1],
  ];
  const cuts = many ? corners.map(([x, y, h, v]) => `M${x + h * 1} ${y}h${h * 4}M${x} ${y + v * 1}v${v * 4}`).join("") : "";
  const id = `hoja-${target}-${row}-${col}`;
  const where = many ? `Blanco ${target} · hoja ${row * cols + col + 1} de ${cols * rows} (fila ${row + 1}, columna ${col + 1})` : `Círculo de ${dotMm} mm`;
  return `<svg class="gcp-sheet" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg">
    <clipPath id="${id}"><rect x="${edge}" y="${edge}" width="${BOX.w}" height="${BOX.h}" /></clipPath>
    <g clip-path="url(#${id})"><g transform="translate(${edge - col * BOX.w} ${edge - row * BOX.h})">
      <path transform="translate(${cx} ${cy})${turn}" d="${targetPath(target, dotMm / 2)}" fill="#000" />
      <text x="${split ? joint + 10 : cx}" y="${below + 14}" font-size="13" font-weight="700" text-anchor="${split ? "start" : "middle"}">${target}</text>
    </g></g>
    <path d="${cuts}" stroke="#000" stroke-width="0.25" fill="none" />
    <path d="M${edge + 8} ${foot - 1.5}v3M${edge + 8} ${foot}h100M${edge + 108} ${foot - 1.5}v3" stroke="#000" stroke-width="0.25" fill="none" />
    <text x="${edge + 110}" y="${foot + 1}" font-size="3">100 mm</text>
    <text x="${width - edge - 8}" y="${foot + 1}" font-size="3" text-anchor="end">${where}</text>
  </svg>`;
}

export function setupPrint({ segmented, pick, number, plural, escape }) {
  const options = { numbers: suggestTargets(10).join(", "), mode: "flight", drone: DRONES[0].key, photo: "48mp", altitude: 40, dot: ONE_SHEET };
  try {
    const saved = JSON.parse(localStorage.getItem(PRINT_KEY)) ?? {};
    for (const key of Object.keys(options)) if (typeof saved[key] === typeof options[key]) options[key] = saved[key];
  } catch {
    // Lo guardado no sirve: quedan los valores de siempre.
  }
  if (!DRONES.some((d) => d.key === options.drone)) options.drone = DRONES[0].key;

  $("print-numbers").value = options.numbers;
  $("print-altitude").value = options.altitude;
  $("print-dot").value = options.dot;
  $("print-drone").innerHTML = DRONES.map((d) => `<option value="${d.key}">${escape(d.label)}</option>`).join("");
  $("print-drone").value = options.drone;
  pick("print-mode", options.mode);

  const camera = () => droneCamera(options.drone, options.photo);
  const dotMm = () => (options.mode === "hand" ? options.dot : dotForGsd(MapPlanner.gsd(camera(), options.altitude)));
  /** Lo más alto que se puede volar para que el círculo mida bastantes píxeles. */
  const highest = (dot) => Math.floor(dot / 10 / DOT_PIXELS / MapPlanner.gsd(camera(), 1));

  function render() {
    try {
      localStorage.setItem(PRINT_KEY, JSON.stringify(options));
    } catch {
      // Sin permiso para guardar, no se recuerda.
    }
    const flight = options.mode === "flight";
    $("print-hand").hidden = flight;
    $("print-altitude").closest(".field").hidden = !flight;
    // Con un solo tamaño de foto no hay nada que escoger.
    $("print-photo").hidden = !hasPhotoSizes(options.drone);
    $("print-photo").innerHTML = ["48mp", "12mp"].map((v) => `<button type="button" data-value="${v}">${photoSizeLabel(options.drone, v)}</button>`).join("");
    pick("print-photo", options.photo);

    const targets = parseNumbers(options.numbers);
    const skipped = skippedNumbers(options.numbers);
    $("print-skipped").hidden = !skipped.length;
    $("print-skipped").textContent = `No se imprime ${skipped.map((t) => `«${t}»`).join(", ")}: los blancos van del 1 al 161.`;
    const dot = dotMm();
    const { cols, rows } = printSheets(dot);
    const each = cols * rows;
    const total = targets.length * each;
    const gsd = MapPlanner.gsd(camera(), options.altitude);
    const size = `El círculo del centro mide ${number(dot)} mm y el blanco entero, ${number(dot * PRINT_RING[1])} mm.`;
    const why = flight
      ? `A ${number(options.altitude)} m cada píxel son ${number(gsd, 2)} cm en el suelo: así el círculo sale de ${DOT_PIXELS} píxeles o más.`
      : `Con esa cámara se lee bien volando a ${number(highest(dot))} m o menos (${DOT_PIXELS} píxeles).`;
    const paper = each > 1 ? ` Cada blanco va en ${each} hojas (${cols} de ancho por ${rows} de alto): corta por las marcas y pégalas sobre algo plano.` : " Cabe en una hoja carta.";
    $("print-note").textContent = `${size} ${why}${paper}`;
    $("print-one").hidden = each === 1;
    $("print-one").textContent = `Que quepa en una hoja (${ONE_SHEET} mm, hasta ${highest(ONE_SHEET)} m)`;
    $("print-button").disabled = !total;
    $("print-button").querySelector("span").textContent = total ? `Imprimir ${plural(total, "hoja", "hojas")}` : "Escribe qué números";

    const sheets = [];
    for (const t of targets) for (let row = 0; row < rows; row++) for (let col = 0; col < cols; col++) sheets.push(sheetSvg(t, dot, col, row));
    $("sheets").style.setProperty("--cols", cols);
    $("sheets").classList.toggle("tiled", each > 1);
    $("sheets").innerHTML = targets.length
      ? targets.map((t, i) => `<section class="gcp-set"><h2>Blanco ${t}</h2><div class="gcp-tiles">${sheets.slice(i * each, (i + 1) * each).join("")}</div></section>`).join("")
      : `<p class="gcp-empty">Escribe los números de los blancos, por ejemplo 1-10.</p>`;
  }

  const onInput = (id, read) =>
    $(id).addEventListener("input", (event) => {
      if (read(event.target) !== false) render();
    });
  onInput("print-numbers", (el) => void (options.numbers = el.value));
  onInput("print-drone", (el) => void (options.drone = el.value));
  onInput("print-altitude", (el) => (el.valueAsNumber >= 5 && el.valueAsNumber <= 120 ? void (options.altitude = el.valueAsNumber) : false));
  onInput("print-dot", (el) => (el.valueAsNumber >= 10 && el.valueAsNumber <= 400 ? void (options.dot = el.valueAsNumber) : false));
  segmented("print-mode", (value) => {
    if (value === "hand") options.dot = $("print-dot").valueAsNumber = dotMm();
    options.mode = value;
    render();
  });
  segmented("print-photo", (value) => {
    options.photo = value;
    render();
  });
  $("print-suggest").addEventListener("click", () => {
    options.numbers = $("print-numbers").value = suggestTargets(10).join(", ");
    render();
  });
  $("print-one").addEventListener("click", () => {
    options.dot = $("print-dot").valueAsNumber = ONE_SHEET;
    options.mode = "hand";
    pick("print-mode", "hand");
    render();
  });
  $("print-button").addEventListener("click", () => print());
  render();
}
