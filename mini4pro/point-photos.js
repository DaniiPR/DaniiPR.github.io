// Las fotos en que se ve un punto del modelo, de la que lo ve mejor a la que lo ve peor, y su recorte. Las cuentas no usan la página.
import { project } from "./align.js?v=20261229g";

/** Cuántas se enseñan, y lo ancho del recorte (m) en el sitio. */
export const SHOWN = 8;
export const WIDE = 1.6;

/**
 * `job`: el de denseJob (photos-model.js). `point`: [x, y, z] en los metros de las cámaras; `normal`: hacia dónde mira esa superficie.
 * `clear(desde)`: si no hay nada en medio. Da [{i (cuál foto), x, y (en sus píxeles), scale (píxeles por metro), away (m), tilt (grados
 * entre la superficie y la foto: 0 es de frente)}].
 */
export function photosSeeing({ poses, cameras }, point, normal, clear, most = SHOWN) {
  const all = [];
  poses.forEach((pose, i) => {
    const { lens, size: [w, h], by = 1 } = cameras[i];
    const at = project(pose, lens, point);
    if (!at || at[0] < 0.02 * w || at[1] < 0.02 * h || at[0] > 0.98 * w || at[1] > 0.98 * h) return;
    const way = pose.C.map((v, k) => v - point[k]);
    const away = Math.hypot(...way);
    const face = way.reduce((s, v, k) => s + v * normal[k], 0) / away;
    if (face < 0.1) return;
    const scale = (lens[0] * by) / away;
    all.push({ i, x: (at[0] + 0.5) * by - 0.5, y: (at[1] + 0.5) * by - 0.5, scale, away, tilt: (Math.acos(Math.min(1, face)) * 180) / Math.PI, worth: scale * face });
  });
  all.sort((a, b) => b.worth - a.worth);
  // Mirar si algo la tapa cuesta: solo hasta tener las que se enseñan.
  const out = [];
  for (const { worth, ...one } of all) {
    if (out.length >= most) break;
    if (clear(poses[one.i].C)) out.push(one);
  }
  return out;
}

/** El recorte de una foto alrededor del punto, en un canvas de `side` píxeles. */
export async function cropOf(file, { x, y, scale }, side, wide = WIDE) {
  const bitmap = await createImageBitmap(file, { imageOrientation: "none" });
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = side;
  const span = wide * scale;
  const to = canvas.getContext("2d");
  to.imageSmoothingQuality = "high";
  to.drawImage(bitmap, x - span / 2, y - span / 2, span, span, 0, 0, side, side);
  bitmap.close();
  // El punto, en el centro.
  to.lineWidth = side / 90;
  to.strokeStyle = "#ffcd44";
  to.beginPath();
  to.arc(side / 2, side / 2, side / 14, 0, 2 * Math.PI);
  to.stroke();
  return canvas;
}
