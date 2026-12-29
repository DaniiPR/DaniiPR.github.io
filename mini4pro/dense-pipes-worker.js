// Las cuentas de pipes-gpu.js, en un hilo aparte: el techo pelado, las líneas que se ven en él y cuáles son tubos.
import { bareRoof, cutsOf, leveled, lineMap, pipesFrom, probesOn, searchArea, traceLines } from "./dense-pipes.js?v=20261229d";

/** Con las fotos más lejos que esto, un tubo mide menos de un píxel y no se distingue (metros por píxel). */
const COARSEST = 0.022;

let [bare, area, spots] = [null, null, null];

const steps = {
  area({ roofs, top, site, w, h, voxel, eyes, focal }) {
    bare = bareRoof({ roofs, fill: top }, w, h, voxel);
    const heights = bare.z.filter((v) => v === v).sort();
    if (!heights.length) return null;
    const pixel = (eyes.sort((a, b) => a - b)[eyes.length >> 1] - heights[heights.length >> 1]) / focal;
    if (pixel > COARSEST) return null;
    area = searchArea({ fill: top, site }, w, h, voxel, bare, pixel);
    return area;
  },
  lines({ image }) {
    const { w, h, cell } = area;
    const lines = traceLines(lineMap(leveled(image, w, h, Math.round(0.25 / cell)), w, h), w, h, { high: 0.03, low: 0.012, least: Math.round(0.4 / cell) });
    spots = probesOn(lines, area, bare);
    return Float32Array.from(spots.flatMap((s) => [s.x, s.y, s.z, s.angle]));
  },
  roof: () => ({ bare }),
  pipes({ first, tans, blurs, cuts }) {
    spots.forEach((s, i) => {
      s.views = cutsOf(tans.subarray(first[i], first[i + 1]), blurs.subarray(first[i], first[i + 1]), cuts, first[i]);
    });
    return { ...pipesFrom(spots), bare };
  },
};

self.addEventListener("message", ({ data }) => self.postMessage(steps[data.step](data)));
