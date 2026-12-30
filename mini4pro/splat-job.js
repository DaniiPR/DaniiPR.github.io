// Lo que se decide antes de hacer el splat: a qué tamaño entra cada foto, o qué pedazo de ella si solo se quiere una parte, y cómo queda su
// cámara al enderezarla. Sin DOM ni tarjeta gráfica: también corre en las pruebas.

import { within } from "./dense.js?v=20261229g";

/** Píxeles de todas las fotos juntas: con más, ni la memoria de una buena tarjeta alcanza. */
export const PIXELS = 3e8;
const WIDEST = 1536;

const centerOf = ({ R, C }) => [0, 1, 2].map((r) => -(R[r * 3] * C[0] + R[r * 3 + 1] * C[1] + R[r * 3 + 2] * C[2]));

/**
 * Las cámaras enderezadas (sin la curva del lente), con el ancho que cabe: {R, t, f, cx, cy, w, h, imgIdx}. El ancho es múltiplo de 128
 * para que la foto, entera o a la mitad, pase de la tarjeta a su sitio sin dar la vuelta por la memoria de la computadora.
 */
export function pinholes(poses, cameras, room = PIXELS) {
  const area = cameras.reduce((sum, { size: [w, h] }) => sum + h / w, 0);
  const width = Math.min(WIDEST, Math.floor(Math.sqrt(room / area)));
  return poses.map((pose, imgIdx) => {
    const { lens, size } = cameras[imgIdx];
    const w = Math.max(128, Math.floor(Math.min(width, size[0]) / 128) * 128);
    const h = Math.round((w * size[1]) / size[0] / 2) * 2;
    return { R: pose.R, t: centerOf(pose), f: (lens[0] * w) / size[0], cx: w / 2, cy: h / 2, w, h, imgIdx };
  });
}

/** Lo más ancho y lo más alto de una foto recortada. */
const MOST = [2560, 1536];
/** Lo que se deja alrededor del área en cada foto, como parte de su tamaño, y lo menos que debe verse de ella (parte de la foto). */
const [EDGE, SEEN] = [0.04, 0.02];

/** Lo más alto de la nube, como parte de sus puntos: ahí hay antenas y también errores, que flotan sin otros dos a menos de esto (m). */
const [TOPMOST, COMPANY] = [0.995, 1];

/** Los puntos de la nube que quedan dentro de `outline`, de abajo hacia arriba y sin los que flotan solos por encima de todo. */
function standing(outline, points) {
  const inside = within(outline);
  const found = [];
  for (let i = 0; i < points.length; i += 3) if (inside(points[i], points[i + 1])) found.push([points[i], points[i + 1], points[i + 2]]);
  found.sort((a, b) => a[2] - b[2]);
  const from = Math.floor((found.length - 1) * TOPMOST) + 1;
  const near = found.filter(([, , z]) => z > found[from - 1][2] - COMPANY);
  // Cada uno también se encuentra a sí mismo.
  return found.filter((p, i) => i < from || near.filter((q) => q.every((v, k) => Math.abs(v - p[k]) < COMPANY)).length > 2);
}

/** Los puntos que encierran el área `outline`, [[x, y], ...], del suelo a lo más alto que tiene la nube ahí. */
export function boundsOf(outline, points, found = standing(outline, points)) {
  if (!found.length) return [];
  return [found[Math.round((found.length - 1) * 0.02)][2] - 0.3, found.at(-1)[2] + 0.5].flatMap((height) => outline.map(([x, y]) => [x, y, height]));
}

/** Los metros cuadrados que gastan todas las gotas, y la parte de ellas que lleva hasta el área más chica. */
const [FULL, FEWEST] = [550, 0.5];

/** Las gotas que hacen falta para el área `outline`, de las `most` que lleva un vuelo entero: con más no se ve mejor y tarda más. */
export function enoughFor(outline, most) {
  const twice = outline.reduce((sum, [x, y], i) => {
    const [u, v] = outline[(i + 1) % outline.length];
    return sum + x * v - y * u;
  }, 0);
  return Math.round(most * Math.min(1, Math.max(FEWEST, Math.abs(twice) / 2 / FULL)));
}

/** El ancho de cada columna de `columnsOf`, lo que se deja sobre lo más alto de cada una (m) y las más que puede haber. */
const [COLUMN, SPARE, MANY] = [0.5, 0.4, 40000];

/**
 * Lo que hay en el área `outline` hecho columnas, que suben del suelo a lo más alto que tiene la nube ahí y al lado. El píxel de una foto que
 * no mira a través de ninguna enseña otra cosa: la calle, las casas de al lado. Da sus caras en triángulos, [x, y, z, ...], sus puntas, el
 * suelo `low` y hasta dónde llega lo que hay en cada sitio, `top(x, y)`.
 */
export function columnsOf(outline, points) {
  const found = standing(outline, points);
  const spots = boundsOf(outline, points, found);
  if (!spots.length) return { faces: new Float32Array(0), tips: [], low: 0, top: () => 0 };
  const [low, high] = [spots[0][2], spots.at(-1)[2]];
  const inside = within(outline);
  const from = [0, 1].map((k) => Math.min(...outline.map((p) => p[k])));
  const wide = [0, 1].map((k) => Math.max(...outline.map((p) => p[k])) - from[k]);
  const cell = Math.max(COLUMN, Math.sqrt((wide[0] * wide[1]) / MANY));
  const [w, h] = wide.map((v) => Math.max(1, Math.ceil(v / cell)));
  const cellOf = (x, y) => Math.min(h - 1, Math.floor((y - from[1]) / cell)) * w + Math.min(w - 1, Math.floor((x - from[0]) / cell));
  let tops = new Float32Array(w * h).fill(-Infinity);
  for (const [x, y, z] of found) {
    const at = cellOf(x, y);
    tops[at] = Math.max(tops[at], z);
  }
  // Cada una sube como la más alta de sus vecinas, y donde no hay puntos, como en un techo liso, se copia de las más cercanas.
  const spread = (old, all) => old.map((v, at) => {
    if (!all && v > -Infinity) return v;
    const [i, j] = [at % w, Math.floor(at / w)];
    let top = v;
    for (let b = Math.max(0, j - 1); b <= Math.min(h - 1, j + 1); b += 1) for (let a = Math.max(0, i - 1); a <= Math.min(w - 1, i + 1); a += 1) top = Math.max(top, old[b * w + a]);
    return top;
  });
  tops = spread(tops, true);
  while (tops.includes(-Infinity)) tops = spread(tops, false);
  const corner = (i, j) => [from[0] + i * cell, from[1] + j * cell];
  const used = tops.map((top, at) => {
    const [i, j] = [at % w, Math.floor(at / w)];
    return [[0.5, 0.5], [0, 0], [1, 0], [0, 1], [1, 1]].some(([a, b]) => inside(...corner(i + a, j + b))) ? Math.min(high, top + SPARE) : low;
  });
  const faces = [];
  const tips = [];
  const quad = (a, b, c, d) => faces.push(...a, ...b, ...c, ...a, ...c, ...d);
  for (let j = 0; j < h; j += 1) for (let i = 0; i < w; i += 1) {
    const top = used[j * w + i];
    if (top <= low) continue;
    const ring = [corner(i, j), corner(i + 1, j), corner(i + 1, j + 1), corner(i, j + 1)];
    quad(...ring.map((p) => [...p, top]));
    [[i, j - 1], [i + 1, j], [i, j + 1], [i - 1, j]].forEach(([a, b], k) => {
      const next = a < 0 || b < 0 || a >= w || b >= h ? low : used[b * w + a];
      if (next >= top) return;
      const [p, q] = [ring[k], ring[(k + 1) % 4]];
      quad([...p, next], [...q, next], [...q, top], [...p, top]);
      if (next <= low) tips.push([...p, low], [...q, low]);
    });
    tips.push([...ring[0], top], [...ring[2], top]);
  }
  return { faces: Float32Array.from(faces), tips, low, top: (x, y) => Math.min(high, tops[cellOf(x, y)] + SPARE) };
}

/** Dónde mirar para ver completos los puntos de `boundsOf`: el medio, y lo que queda más lejos de él en planta. */
export function around(spots) {
  const center = [0, 1, 2].map((k) => spots.reduce((sum, p) => sum + p[k], 0) / spots.length);
  return { center, radius: Math.max(...spots.map(([x, y]) => Math.hypot(x - center[0], y - center[1]))) };
}

/**
 * Como `pinholes`, pero de cada foto solo el pedazo donde caen los puntos `spots`, tan grande como quepa sin pasar de su tamaño real. Da
 * null en las fotos que no los ven.
 */
export function cropped(poses, cameras, spots, room = PIXELS) {
  const views = poses.map(({ R, C }, i) => {
    const { lens, size } = cameras[i];
    const half = [size[0] / 2 / lens[0], size[1] / 2 / lens[0]];
    const box = [[Infinity, -Infinity], [Infinity, -Infinity]];
    let behind = false;
    for (const p of spots) {
      const [x, y, z] = [0, 1, 2].map((r) => R[r * 3] * (p[0] - C[0]) + R[r * 3 + 1] * (p[1] - C[1]) + R[r * 3 + 2] * (p[2] - C[2]));
      if (z < 0.5) behind = true;
      else [x / z, y / z].forEach((v, k) => { box[k] = [Math.min(box[k][0], v), Math.max(box[k][1], v)]; });
    }
    if (box[0][0] === Infinity) return null;
    // Con parte del área detrás de la cámara no se sabe hasta dónde llega en la foto: entra toda.
    const view = box.map(([lo, hi], k) => (behind ? [-half[k], half[k]] : [Math.max(-half[k], lo - 2 * EDGE * half[k]), Math.min(half[k], hi + 2 * EDGE * half[k])]));
    const [wide, tall] = view.map(([lo, hi]) => hi - lo);
    return wide > 0 && tall > 0 && wide * tall > SEEN * 4 * half[0] * half[1] ? { view, wide, tall } : null;
  });
  const share = Math.min((WIDEST * WIDEST * 3) / 4, room / Math.max(1, views.filter(Boolean).length)) / 1.1;
  return views.map((seen, imgIdx) => {
    if (!seen) return null;
    const { lens, by = 1 } = cameras[imgIdx];
    const { view, wide, tall } = seen;
    const f = Math.min(lens[0] * by, Math.sqrt(share / (wide * tall)), MOST[0] / wide, MOST[1] / tall);
    const [w, h] = [Math.max(1, Math.round((wide * f) / 128)) * 128, Math.max(1, Math.round((tall * f) / 2)) * 2];
    return { R: poses[imgIdx].R, t: centerOf(poses[imgIdx]), f, cx: w / 2 - ((view[0][0] + view[0][1]) / 2) * f, cy: h / 2 - ((view[1][0] + view[1][1]) / 2) * f, w, h, imgIdx };
  });
}

/** Las mismas cámaras a mitad de tamaño: al principio, cuando todo está por acomodar, enseñan lo mismo en menos tiempo. */
export function halved(cams) {
  return cams.map((cam) => ({ ...cam, f: cam.f / 2, cx: cam.cx / 2, cy: cam.cy / 2, w: cam.w / 2, h: cam.h / 2 }));
}

/** Dónde cae el punto `p` en la foto de `cam`, en píxeles, o null si queda detrás o fuera. */
export function placed({ R, t, f, cx, cy, w, h }, p) {
  const at = (r) => R[r * 3] * p[0] + R[r * 3 + 1] * p[1] + R[r * 3 + 2] * p[2] + t[r];
  const z = at(2);
  if (z <= 0.05) return null;
  const [u, v] = [(f * at(0)) / z + cx, (f * at(1)) / z + cy];
  return u >= 0 && v >= 0 && u < w && v < h ? [u, v] : null;
}

/** La cámara de la pantalla: `axes` son los ejes derecha, arriba y atrás, y `eye` dónde está. */
export function screenCamera(axes, eye, fov, w, h) {
  const [x, y, z] = axes;
  const R = [...x, ...y.map((v) => -v), ...z.map((v) => -v)];
  const t = [0, 1, 2].map((r) => -(R[r * 3] * eye[0] + R[r * 3 + 1] * eye[1] + R[r * 3 + 2] * eye[2]));
  return { R, t, f: h / 2 / Math.tan((fov * Math.PI) / 360), cx: w / 2, cy: h / 2, w, h };
}
