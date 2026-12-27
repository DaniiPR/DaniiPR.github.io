// Lo que se decide antes de hacer el splat: a qué tamaño entra cada foto, cómo queda su cámara al enderezarla y de qué color empieza cada
// punto. Sin DOM ni tarjeta gráfica: también corre en las pruebas.

/** Píxeles de todas las fotos juntas: con más, ni la memoria de una buena tarjeta alcanza. */
export const PIXELS = 3e8;
const WIDEST = 1600;

/** Las cámaras enderezadas (sin la curva del lente), con el ancho que cabe: {R, t, f, cx, cy, w, h, imgIdx}. */
export function pinholes(poses, cameras, room = PIXELS) {
  const area = cameras.reduce((sum, { size: [w, h] }) => sum + h / w, 0);
  const width = Math.min(WIDEST, Math.floor(Math.sqrt(room / area)));
  return poses.map(({ R, C }, imgIdx) => {
    const { lens, size } = cameras[imgIdx];
    const w = Math.min(width, size[0]);
    const h = Math.round((w * size[1]) / size[0]);
    const t = [0, 1, 2].map((r) => -(R[r * 3] * C[0] + R[r * 3 + 1] * C[1] + R[r * 3 + 2] * C[2]));
    return { R, t, f: (lens[0] * w) / size[0], cx: w / 2, cy: h / 2, w, h, imgIdx };
  });
}

/** Dónde cae el punto `p` en la foto de `cam`, en píxeles, o null si queda detrás o fuera. */
export function placed({ R, t, f, cx, cy, w, h }, p) {
  const at = (r) => R[r * 3] * p[0] + R[r * 3 + 1] * p[1] + R[r * 3 + 2] * p[2] + t[r];
  const z = at(2);
  if (z <= 0.05) return null;
  const [u, v] = [(f * at(0)) / z + cx, (f * at(1)) / z + cy];
  return u >= 0 && v >= 0 && u < w && v < h ? [u, v] : null;
}

/** Los puntos de la alineación repartidos entre las fotos que les darán su color: por cada foto, [punto, píxel, ...]. */
export function colorists({ points, start, photo }, cams) {
  const lists = cams.map(() => []);
  for (let i = 0; i + 1 < start.length; i += 1) {
    const p = points.slice(i * 3, i * 3 + 3);
    for (let o = start[i]; o < start[i + 1]; o += 1) {
      const cam = cams[photo[o]];
      const at = cam && placed(cam, p);
      if (!at) continue;
      lists[photo[o]].push(i, Math.floor(at[1]) * cam.w + Math.floor(at[0]));
      break;
    }
  }
  return lists;
}

/** La cámara de la pantalla: `axes` son los ejes derecha, arriba y atrás, y `eye` dónde está. */
export function screenCamera(axes, eye, fov, w, h) {
  const [x, y, z] = axes;
  const R = [...x, ...y.map((v) => -v), ...z.map((v) => -v)];
  const t = [0, 1, 2].map((r) => -(R[r * 3] * eye[0] + R[r * 3 + 1] * eye[1] + R[r * 3 + 2] * eye[2]));
  return { R, t, f: h / 2 / Math.tan((fov * Math.PI) / 360), cx: w / 2, cy: h / 2, w, h };
}
