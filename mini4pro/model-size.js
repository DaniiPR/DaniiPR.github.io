// Darle al modelo su tamaño de verdad con una medida tomada en el sitio. La forma sale bien de las fotos; el tamaño lo pone el GPS del
// dron, que falla hasta 1 %, y un solo número lo arregla. Sin DOM.

/** Más que esto no lo falla el GPS: es otro punto, otra unidad o un número mal escrito. */
export const MOST = 0.1;

const UNITS = { m: 1, cm: 0.01, ft: 0.3048, pies: 0.3048, "'": 0.3048 };

/** Los metros de lo que se escribió: «12.45», «12,45 m», «1245 cm», «40.8 ft», «40' 10 1/2"», «40'-10 1/2"». Sin unidad, pies si `feet`. null si no se entiende. */
export function lengthFrom(text, feet = false) {
  const said = text.trim().toLowerCase().replace(/[’′]/g, "'").replace(/[”″]|''/g, '"').replace(/(\d),(\d)/g, "$1.$2");
  const plain = /^(\d+(?:\.\d+)?|\.\d+)\s*(m|cm|ft|pies|')?$/.exec(said);
  let metres = plain ? Number(plain[1]) * UNITS[plain[2] ?? (feet ? "ft" : "m")] : null;
  const both = !plain && /^(\d+)\s*(?:'|ft|pies)\s*-?\s*(?:(\d+(?:\.\d+)?)(?:\s+(\d+)\/(\d+))?|(\d+)\/(\d+))\s*(?:"|in|pulg)?$/.exec(said);
  if (both) {
    const [, foot, inch = 0, over = both[5] ?? 0, under = both[6] ?? 1] = both;
    metres = (Number(foot) + (Number(inch) + Number(over) / Number(under)) / 12) * 0.3048;
  }
  return metres > 0 && Number.isFinite(metres) ? metres : null;
}

/** El GLB (Blob) `k` veces más grande alrededor de su origen. Solo cambia el encabezado: la malla y las fotos quedan como estaban. */
export async function sizedGlb(blob, k) {
  const head = new DataView(await blob.slice(0, 20).arrayBuffer());
  if (head.getUint32(0, true) !== 0x46546c67) throw new Error("El archivo no es un GLB.");
  const end = 20 + head.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(await blob.slice(20, end).arrayBuffer()));
  for (const i of json.scenes?.[json.scene || 0]?.nodes ?? json.nodes.map((_, n) => n)) {
    const node = json.nodes[i];
    // Por columnas: todo menos la última fila.
    if (node.matrix) node.matrix = node.matrix.map((v, n) => (n % 4 === 3 ? v : v * k));
    else {
      node.scale = (node.scale ?? [1, 1, 1]).map((v) => v * k);
      if (node.translation) node.translation = node.translation.map((v) => v * k);
    }
  }
  // Los tubos del techo y los cables van en metros, en listas aparte.
  for (const { extras } of json.scenes ?? []) for (const one of [...(extras?.pipes ?? []), ...(extras?.wires ?? [])]) {
    one.points = one.points.map((q) => q.map((v) => v * k));
    for (const size of ["diameter", "clearance", "length"]) if (size in one) one[size] *= k;
  }
  const text = new TextEncoder().encode(JSON.stringify(json));
  const long = Math.ceil(text.length / 4) * 4;
  const start = new Uint8Array(20 + long).fill(0x20);
  const view = new DataView(start.buffer);
  view.setUint32(0, 0x46546c67, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, start.length + blob.size - end, true);
  view.setUint32(12, long, true);
  view.setUint32(16, 0x4e4f534a, true);
  start.set(text, 20);
  return new Blob([start, blob.slice(end)], { type: "model/gltf-binary" });
}

/** Las alturas de photos-model.js (`tops`), del mismo tamaño que el modelo. */
export function sizedTops(tops, k) {
  return tops && { ...tops, cell: tops.cell * k, x0: tops.x0 * k, y0: tops.y0 * k, z: tops.z.map((v) => v * k) };
}

/** La alineación (`again`), para que otra parte del mismo vuelo salga también con el tamaño corregido. */
export function sizedAgain(again, k) {
  if (!again) return again;
  const { job } = again;
  return {
    ...again,
    area: again.area?.map(([x, y]) => [x * k, y * k]),
    job: { ...job, poses: job.poses.map(({ R, C }) => ({ R, C: C.map((v) => v * k) })), cloud: { ...job.cloud, points: job.cloud.points.map((v) => v * k) } },
  };
}
