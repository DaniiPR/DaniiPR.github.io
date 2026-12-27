// Hojas de PDF a escala: una foto de fondo y encima líneas y letras que no se ven borrosas al acercarse ni al imprimir. Sin DOM.

/** Los puntos de PDF (1/72 de pulgada) que hay en un milímetro. */
export const POINT = 72 / 25.4;
/** El ancho de cada letra de Helvetica, en milésimas del tamaño, desde el espacio (32) hasta la tilde (126). */
const WIDTHS = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
  1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
  333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];
const plain = (s) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
/** Lo que ocupa un texto de lado, en la misma medida que `size`. */
export const textWidth = (s, size) => ([...plain(s)].reduce((w, c) => w + (WIDTHS[c.charCodeAt(0) - 32] ?? 556), 0) / 1000) * size;

const n = (v) => String(Math.round(v * 1000) / 1000);
const ink = (hex) => [1, 3, 5].map((k) => n(parseInt(hex.slice(k, k + 2), 16) / 255)).join(" ");
/** Las letras en WinAnsi; lo que no existe ahí sale como «?». */
const letters = (s) => [...s].map((c) => {
  const code = c.charCodeAt(0);
  if ("()\\".includes(c)) return "\\" + c;
  return code < 127 ? c : code >= 160 && code <= 255 ? "\\" + code.toString(8) : "?";
}).join("");

/** Un PDF vacío: `page(ancho, alto)` da una hoja para dibujar, en milímetros, y `save(título)` el archivo en un Blob. */
export function createPdf() {
  const sheets = [];
  const page = (width, height) => {
    const sheet = createSheet(width, height);
    sheets.push(sheet);
    return sheet;
  };
  return { page, save: (title = "Plano") => write(sheets, title) };
}

/** Una hoja en blanco, con el origen arriba a la izquierda. Lo que se pone queda encima de lo anterior. */
function createSheet(width, height) {
  const work = [];
  const images = [];
  const clear = new Map();
  const X = (x) => n(x * POINT);
  const Y = (y) => n((height - y) * POINT);
  const path = (points, closed) => points.map(([x, y], i) => X(x) + " " + Y(y) + (i ? " l" : " m")).join(" ") + (closed ? " h" : "");
  const alpha = (v) => {
    if (!clear.has(v)) clear.set(v, "G" + clear.size);
    return "/" + clear.get(v) + " gs";
  };
  return {
    /** Una foto JPEG (Uint8Array) de `px` × `py` píxeles. */
    image(jpeg, [px, py], [x, y, w, h]) {
      images.push({ jpeg, px, py });
      work.push(`q ${X(w)} 0 0 ${n(h * POINT)} ${X(x)} ${Y(y + h)} cm /I${images.length - 1} Do Q`);
    },
    line(points, { color = "#000000", width: thick = 0.25, closed = false, dash = null, fill = null, opacity = 1 } = {}) {
      if (points.length < 2) return;
      const style = `${ink(color)} RG ${n(thick * POINT)} w 1 j 1 J ${dash ? `[${dash.map(X).join(" ")}] 0 d` : "[] 0 d"}`;
      work.push(`q ${alpha(opacity)} ${style} ${fill ? ink(fill) + " rg " : ""}${path(points, closed)} ${fill ? (thick ? "B" : "f") : "S"} Q`);
    },
    /** `size`: alto de la letra en milímetros; `align`: 0 empieza en el punto, 0.5 queda centrada y 1 termina ahí; `turn` en grados; `halo`: color del borde. */
    text(s, [x, y], { size = 3, color = "#000000", align = 0, turn = 0, halo = null, bold = false } = {}) {
      const a = (turn * Math.PI) / 180;
      const back = textWidth(s, size) * align * (bold ? 1.06 : 1);
      const [px, py] = [x - Math.cos(a) * back, y + Math.sin(a) * back];
      const at = `1 0 0 1 0 0 cm BT /${bold ? "B" : "F"} ${n(size * POINT)} Tf ${n(Math.cos(a))} ${n(Math.sin(a))} ${n(-Math.sin(a))} ${n(Math.cos(a))} ${X(px)} ${Y(py)} Tm`;
      if (halo) work.push(`q ${alpha(1)} ${ink(halo)} RG ${n(size * 0.28 * POINT)} w 1 j 1 Tr ${at} (${letters(s)}) Tj ET Q`);
      work.push(`q ${alpha(1)} ${ink(color)} rg 0 Tr ${at} (${letters(s)}) Tj ET Q`);
    },
    parts: { width, height, work, images, clear },
  };
}

function write(sheets, title) {
  const parts = [];
  const offsets = [];
  let size = 0;
  const add = (piece) => {
    const bytes = typeof piece === "string" ? Uint8Array.from(piece, (c) => c.charCodeAt(0) & 255) : piece;
    parts.push(bytes);
    size += bytes.length;
  };
  const object = (body, stream = null) => {
    offsets.push(size);
    add(`${offsets.length} 0 obj\n<< ${body}${stream ? ` /Length ${stream.length}` : ""} >>\n`);
    if (stream) {
      add("stream\n");
      add(stream);
      add("\nendstream\n");
    }
    add("endobj\n");
    return offsets.length;
  };
  // El catálogo y la lista de hojas van primero y nombran a las demás: cada hoja ocupa su objeto, lo dibujado y sus fotos.
  let next = 5;
  const at = sheets.map(({ parts: { images } }) => (next += 2 + images.length) - 2 - images.length);
  add("%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n");
  object("/Type /Catalog /Pages 2 0 R");
  object(`/Type /Pages /Kids [${at.map((o) => o + " 0 R").join(" ")}] /Count ${sheets.length}`);
  for (const face of ["Helvetica", "Helvetica-Bold"]) object(`/Type /Font /Subtype /Type1 /BaseFont /${face} /Encoding /WinAnsiEncoding`);
  sheets.forEach(({ parts: { width, height, work, images, clear } }, k) => {
    const states = [...clear].map(([v, name]) => `/${name} << /ca ${n(v)} /CA ${n(v)} >>`).join(" ");
    const pictures = images.map((_, i) => `/I${i} ${at[k] + 2 + i} 0 R`).join(" ");
    object(`/Type /Page /Parent 2 0 R /MediaBox [0 0 ${n(width * POINT)} ${n(height * POINT)}] /Contents ${at[k] + 1} 0 R /Resources << /Font << /F 3 0 R /B 4 0 R >> /ExtGState << ${states} >> /XObject << ${pictures} >> >>`);
    object("", Uint8Array.from(work.join("\n"), (c) => c.charCodeAt(0) & 255));
    for (const { jpeg, px, py } of images) object(`/Type /XObject /Subtype /Image /Width ${px} /Height ${py} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode`, jpeg);
  });
  const info = object(`/Title (${letters(title)}) /Producer (Planificador Mini 4 Pro)`);
  const start = size;
  add(`xref\n0 ${offsets.length + 1}\n0000000000 65535 f \n${offsets.map((o) => String(o).padStart(10, "0") + " 00000 n \n").join("")}`);
  add(`trailer\n<< /Size ${offsets.length + 1} /Root 1 0 R /Info ${info} 0 R >>\nstartxref\n${start}\n%%EOF\n`);
  return new Blob(parts, { type: "application/pdf" });
}
