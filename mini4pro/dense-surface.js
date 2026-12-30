// Un hilo que saca la superficie de un bloque del volumen y la aligera, o que aligera un pedazo de la malla entera (lo usa dense-worker.js).
import { evened, padOf, surfaceOf } from "./dense-mesh.js?v=20261229i";
import { MeshoptSimplifier } from "./vendor/meshopt-simplifier.js?v=1.3";

const work = new Int32Array(66 ** 3);
const [pad, holes] = [0, 1].map(() => new Int8Array(70 ** 3));

/** Aligera un pedazo de `piecesOf` hasta `target` esquinas o hasta moverlo `error` m, lo que pase primero. Da también lo que lo movió. */
function lighten({ position, index, target, error }) {
  const [less, moved] = MeshoptSimplifier.simplify(index, position, 3, target, error, ["LockBorder", "ErrorAbsolute"]);
  self.postMessage({ index: less, moved }, [less.buffer]);
}

self.addEventListener("message", async ({ data }) => {
  await MeshoptSimplifier.ready;
  if (!data.block) return lighten(data);
  const { b, block, rim, place, size, voxel, error, leaves, open, gone } = data;
  const { position, key, index } = surfaceOf(evened(padOf(block, rim, pad), leaves, open, gone && padOf(gone.block, gone.rim, holes)), place, size, work);
  if (!index.length) return self.postMessage({ b, index });
  // Desde la esquina del bloque, para no perder decimales. La orilla no se mueve: la comparten dos bloques.
  const local = Float32Array.from(position, (v, i) => (v - place[i % 3] * 64) * voxel);
  const less = MeshoptSimplifier.simplify(index, local, 3, Math.floor(index.length / 24) * 3, error, ["LockBorder", "ErrorAbsolute"])[0];
  const from = new Int32Array(key.length).fill(-1);
  const kept = [];
  const out = Uint32Array.from(less, (v) => {
    if (from[v] < 0) from[v] = kept.push(v) - 1;
    return from[v];
  });
  const at = Float32Array.from({ length: kept.length * 3 }, (_, i) => position[kept[Math.floor(i / 3)] * 3 + (i % 3)] * voxel);
  const keys = Float64Array.from(kept, (v) => key[v]);
  self.postMessage({ b, position: at, key: keys, index: out }, [at.buffer, keys.buffer, out.buffer]);
});
