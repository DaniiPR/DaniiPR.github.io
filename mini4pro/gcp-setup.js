// Las coordenadas de los blancos y lo que se escogió con ellas, para guardarlas con cada vuelo y volverlas a poner. Sin DOM.
import { codeOf } from "./cct.js?v=20261226a";
import { parsePoints } from "./gcp-photos.js?v=20261229g";
import { CoordinateFile } from "./coordinate-file.js?v=20261227g";

/** Más puntos que estos no son blancos: es el registro de un vuelo o un levantamiento. */
const MOST = 200;

const text = (v) => (typeof v === "string" ? v : "");
const numeric = (v) => (Number.isFinite(v) ? v : null);

/** Lo que está puesto en la página, como se guarda. `flight`: de qué vuelo son. */
export const setupOf = ({ numbers, points, projected, crs, pointsFrom, height, inverted, clockwise, pointsFile, flight }) => ({
  numbers, points, projected, crs, from: pointsFrom, height, inverted, clockwise, file: pointsFile, flight,
});

/** Lo guardado, revisado. Lo que no sirve queda vacío; null si no hay nada que poner. */
export function readSetup(saved) {
  if (!saved || typeof saved !== "object") return null;
  const { file } = saved;
  return {
    numbers: text(saved.numbers),
    projected: saved.projected === true,
    points: (Array.isArray(saved.points) ? saved.points : [])
      .filter((p) => p && typeof p === "object")
      .map((p) => ({
        name: String(p.name ?? ""),
        position: Array.isArray(p.position) && p.position.every(Number.isFinite) && p.position.length === 2 ? p.position : null,
        x: numeric(p.x),
        y: numeric(p.y),
        elevation: numeric(p.elevation),
        check: p.check === true,
        target: codeOf(p.target) === null ? null : p.target,
        ...(p.heights ? { heights: { ellipsoid: numeric(p.heights.ellipsoid), sea: numeric(p.heights.sea) } } : {}),
      })),
    height: ["ellipsoid", "sea"].includes(saved.height) ? saved.height : null,
    crs: text(saved.crs),
    pointsFrom: text(saved.from),
    inverted: saved.inverted === true,
    clockwise: saved.clockwise === true,
    pointsFile: file && typeof file === "object" && text(file.name) ? { name: file.name, size: numeric(file.size), modified: numeric(file.modified), handle: file.handle ?? null, where: text(file.where) } : null,
    flight: text(saved.flight),
  };
}

/** Lo que se guarda de un archivo para encontrarlo otra vez. `where`: su carpeta, si está en la de los vuelos. */
export const fileMark = (file, handle = null, where = "") => ({ name: file.name, size: file.size, modified: file.lastModified, handle, where });

/** ¿Cambió el archivo desde que se leyeron sus puntos? */
export const wasEdited = (mark, file) => mark.size !== file.size || mark.modified !== file.lastModified;

/** Los puntos de un CSV: lo de parsePoints. `near`: dónde se tomó una de las fotos. */
export const pointsIn = async (file, near = null) => parsePoints(CoordinateFile.decode(new Uint8Array(await file.arrayBuffer())), near);

/**
 * El CSV de los blancos entre los de la carpeta de un vuelo ([{file, folder, handle}]): {item, ...parsePoints}. Solo si hay uno y nada más que
 * uno que lo parezca; con dos, escoge la persona.
 */
export async function fieldIn(items, near = null) {
  const good = [];
  for (const item of items) {
    if (item.file.size > 200000) continue;
    try {
      const read = await pointsIn(item.file, near);
      if (read.points.length && read.points.length <= MOST) good.push({ item, ...read });
    } catch {
      // Un CSV de otra cosa.
    }
  }
  return good.length === 1 ? good[0] : null;
}
