// Las cuentas de pipes-gpu.js, en un hilo aparte: el techo pelado, las líneas que se ven en él y cuáles son tubos.
import { bareRoof, CUTS, cutsOf, leveled, lineMap, pipesFrom, probesOn, searchArea, sunFrom, traceLines, tryLines } from "./dense-pipes.js?v=20261229d";

/** Con las fotos más lejos que esto, un tubo mide menos de un píxel y no se distingue (metros por píxel). */
const COARSEST = 0.022;

let [bare, area, spots, trial] = [null, null, null, null];

// Las líneas se prueban entre varios: este hilo y unos ayudantes, que son este mismo archivo.
const helpers = self.name === "helper" ? [] : Array.from({ length: Math.min(5, (navigator.hardwareConcurrency >> 2) - 1) }, () => new Worker(self.location.href, { type: "module", name: "helper" }));

/** Le da a cada ayudante lo de `messages` que le toca (y a este hilo, lo último) y junta lo que contestan, en ese orden. */
const all = (messages) => Promise.all(messages.map(({ step, ...rest }, i) => {
  if (i === messages.length - 1) return steps[step](rest);
  return new Promise((ok, fail) => {
    helpers[i].onmessage = ({ data }) => ok(data);
    helpers[i].onerror = (event) => fail(new Error(event.message || "Falló un hilo"));
    helpers[i].postMessage({ step, ...rest });
  });
}));

/** Reparte las líneas en `parts` montones con más o menos los mismos puntos: de cada uno, en qué lugar de `spots` está cada punto. */
function dealt(parts) {
  const lines = new Map();
  spots.forEach((s, i) => (lines.get(s.line) ?? lines.set(s.line, []).get(s.line)).push(i));
  const out = Array.from({ length: parts }, () => []);
  for (const line of [...lines.values()].sort((a, b) => b.length - a.length)) out.reduce((a, b) => (b.length < a.length ? b : a)).push(...line);
  return out;
}

const steps = {
  area({ roofs, top, site, w, h, voxel, eyes, focal }) {
    bare = bareRoof({ roofs, fill: top }, w, h, voxel, true);
    const heights = bare.z.filter((v) => v === v).sort();
    if (!heights.length) return null;
    const pixel = (eyes.sort((a, b) => a - b)[eyes.length >> 1] - heights[heights.length >> 1]) / focal;
    if (pixel > COARSEST) return null;
    area = searchArea({ fill: top, site }, w, h, voxel, bare, pixel);
    return area;
  },
  lines({ image }) {
    const { w, h, cell } = area;
    const low = 0.012;
    const lines = traceLines(lineMap(leveled(image, w, h, Math.round(0.25 / cell)), w, h, { least: low }), w, h, { high: 0.03, low, least: Math.round(0.4 / cell) });
    spots = probesOn(lines, area, bare);
    return Float32Array.from(spots.flatMap((s) => [s.x, s.y, s.z, s.angle]));
  },
  roof: () => ({ bare }),
  /** Lo de unas líneas: sus puntos, con los cortes de cada uno. Da los que sirven para buscar el sol. */
  look({ mine, first, tans, blurs, cuts }) {
    mine.forEach((s, i) => {
      s.views = cutsOf(tans.subarray(first[i], first[i + 1]), blurs.subarray(first[i], first[i + 1]), cuts, first[i]);
    });
    trial = tryLines(mine);
    return { few: trial.few, stills: mine.map((s) => s.still) };
  },
  /** De esas líneas, los tramos que parecen tubos. */
  runs({ sun }) {
    return trial.runs(sun).map((run) => ({ ...run, spots: run.spots.map(({ views, table, ...rest }) => rest) }));
  },
  async pipes({ first, tans, blurs, cuts }) {
    const parts = dealt(helpers.length + 1);
    const looked = await all(parts.map((part) => {
      // Solo lo suyo, todo seguido.
      const from = new Uint32Array(part.length + 1);
      part.forEach((s, i) => (from[i + 1] = from[i] + first[s + 1] - first[s]));
      const [mine, blur, cut] = [new Float32Array(from.at(-1)), new Float32Array(from.at(-1)), new Float32Array(from.at(-1) * CUTS)];
      part.forEach((s, i) => {
        mine.set(tans.subarray(first[s], first[s + 1]), from[i]);
        blur.set(blurs.subarray(first[s], first[s + 1]), from[i]);
        cut.set(cuts.subarray(first[s] * CUTS, first[s + 1] * CUTS), from[i] * CUTS);
      });
      return { step: "look", mine: part.map((s) => spots[s]), first: from, tans: mine, blurs: blur, cuts: cut };
    }));
    looked.forEach(({ stills }, k) => stills.forEach((still, i) => (spots[parts[k][i]].still = still)));
    const few = looked.flatMap((part) => part.few).sort((a, b) => a.line - b.line);
    const sun = few.length ? sunFrom(few) : null;
    const runs = (await all(parts.map(() => ({ step: "runs", sun })))).flat();
    return { ...pipesFrom(runs, spots, sun), bare };
  },
};

self.addEventListener("message", async ({ data }) => self.postMessage(await steps[data.step](data)));
