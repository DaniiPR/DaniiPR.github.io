// Los retoques de una malla ya hecha: lo que ofrece la página y el hilo que los aplica (mesh-tools-worker.js). Sin DOM.

/** clave: {name, ask: qué es la medida, choices: [[valor, texto], ...], usual: la que sale escogida, help: qué hace}. */
export const TOOLS = {
  shade: {
    name: "Quitar sombras", ask: "Cuánto se aclaran", choices: [[1, "Del todo"], [0.7, "Casi del todo"], [0.4, "Un poco"]], usual: 1,
    help: "Aclara en la textura las sombras que había durante el vuelo, para ver el techo parejo en la ortofoto y el plano. La forma no cambia.",
  },
  holes: {
    name: "Cerrar huecos", ask: "Los que miden hasta", choices: [[0.5, "50 cm"], [1, "1 m"], [2, "2 m"], [5, "5 m"]], usual: 1,
    help: "Tapa los huecos de la malla con el color de su borde. La orilla de afuera no se toca.",
  },
  smooth: {
    name: "Suavizar", ask: "Lo más que se mueve un punto", choices: [[0.005, "5 mm"], [0.01, "1 cm"], [0.02, "2 cm"], [0.04, "4 cm"]], usual: 0.01,
    help: "Alisa paredes y techos y conserva los bordes. Si vas a medir pendientes o agua empozada, usa 1 cm o menos.",
  },
  clean: {
    name: "Quitar pedazos sueltos", ask: "Los que miden menos de", choices: [[0.3, "30 cm"], [0.5, "50 cm"], [1, "1 m"], [2, "2 m"]], usual: 0.5,
    help: "Quita lo que quedó en el aire, como hojas sueltas. La casa y el terreno se quedan siempre.",
  },
  less: {
    name: "Reducir triángulos", ask: "Dejar", choices: [[300000, "300 mil"], [150000, "150 mil"], [75000, "75 mil"]], usual: 150000,
    help: "Aligera el modelo para una tableta o un teléfono. Los planos llevan menos triángulos y los detalles se conservan hasta donde se pueda.",
  },
  texture: {
    name: "Reducir la textura", ask: "Lado más largo", choices: [[8192, "8192 píxeles"], [4096, "4096 píxeles"], [2048, "2048 píxeles"]], usual: 4096,
    help: "Baja el peso del archivo. Las fotos pegadas al modelo pierden definición.",
  },
};

const count = (n) => n.toLocaleString("en-US");
const decimal = (v) => v.toLocaleString("es-PR", { maximumFractionDigits: 1 });
const metres = (v) => (v < 1 ? Math.round(v * 100) + " cm" : decimal(v) + " m");

/** Lo que tiene la malla, en una o dos líneas. `facts`: lo de mesh-tools.js. */
export function factsText({ triangles, area, pieces, holes, textures, pixel }) {
  // Los colores de los huecos cerrados van en una imagen chica: no se cuenta.
  const seen = textures.filter(Boolean).filter(([w]) => w > 600);
  return [
    count(triangles) + " triángulos y " + count(Math.round(area)) + " m² de superficie.",
    seen.length ? "Textura de " + seen.map(([w, h]) => w + " × " + h).join(" y ") + (pixel ? ", a " + decimal(pixel * 1000) + " mm por píxel en los techos." : ".") : "Sin textura.",
    holes.length ? (holes.length === 1 ? "1 hueco" : count(holes.length) + " huecos") + ", el mayor de " + metres(holes[0]) + "." : "Sin huecos.",
    pieces > 1 ? count(pieces - 1) + (pieces === 2 ? " pedazo suelto." : " pedazos sueltos.") : "",
  ].filter(Boolean).join(" ");
}

/** Aplica `tool` al GLB `file`, o solo cuenta lo que tiene si no se da: {facts, said, why, blob}. Sin `blob` si no había nada que cambiar. */
export function retouch(file, tool, amount, onProgress = () => {}) {
  const worker = new Worker(new URL("./mesh-tools-worker.js?v=20261229h", import.meta.url), { type: "module" });
  return new Promise((resolve, reject) => {
    worker.onmessage = ({ data }) => {
      if (data.type === "progress") onProgress(data.part);
      else if (data.type === "error") reject(new Error(data.message));
      else resolve(data);
    };
    worker.onerror = (e) => reject(new Error(e.message || "El retoque se interrumpió."));
    worker.postMessage({ file, tool, amount });
  }).finally(() => worker.terminate());
}
