// La vista pequeña de cada foto. Las del dron ya traen dos copias chicas adentro (160 × 120 al principio y 960 × 720 al final): leerlas tarda
// mucho menos que abrir la foto entera. Las capturas de un video no traen ninguna y se reducen aquí. Sin DOM.
const HEAD = 64 * 1024;

/** Dónde están las copias chicas, sacado del comienzo del archivo: {small, big} con {at, bytes}, o null cada una; `turned`: si la foto va girada. */
export function previewsIn(buffer) {
  const v = new DataView(buffer);
  const out = { small: null, big: null, turned: false };
  const end = v.byteLength;
  if (end < 4 || v.getUint16(0) !== 0xffd8) return out;
  const table = (tiff, use) => {
    if (tiff + 8 > end) return;
    const little = v.getUint16(tiff) === 0x4949;
    if (!little && v.getUint16(tiff) !== 0x4d4d) return;
    const u16 = (o) => (tiff + o + 2 <= end ? v.getUint16(tiff + o, little) : 0);
    const u32 = (o) => (tiff + o + 4 <= end ? v.getUint32(tiff + o, little) : 0);
    /** Pasa por una tabla y da dónde empieza la próxima, o 0. */
    const each = (at, one) => {
      const n = at ? u16(at) : 0;
      for (let i = 0; i < n; i++) {
        const e = at + 2 + 12 * i;
        one(u16(e), e, u32(e + 4), u32(e + 8));
      }
      return n ? u32(at + 2 + 12 * n) : 0;
    };
    use({ u16, u32, each, first: u32(4) });
  };
  for (let p = 2; p + 4 <= end && v.getUint8(p) === 0xff; ) {
    const marker = v.getUint8(p + 1);
    const length = v.getUint16(p + 2);
    const start = p + 4;
    if (marker === 0xda || marker === 0xd9 || length < 2) break;
    if (marker === 0xe1 && start + 14 <= end && v.getUint32(start) === 0x45786966) {
      table(start + 6, ({ u16, each, first }) => {
        let at = 0;
        let bytes = 0;
        const next = each(first, (tag, e) => {
          if (tag === 0x112) out.turned = u16(e + 8) > 1;
        });
        each(next, (tag, e, n, value) => {
          if (tag === 0x201) at = value;
          if (tag === 0x202) bytes = value;
        });
        if (at && bytes && start + 6 + at + bytes <= end) out.small = { at: start + 6 + at, bytes };
      });
    }
    if (marker === 0xe2 && start + 12 <= end && v.getUint32(start) === 0x4d504600) {
      table(start + 4, ({ u32, each, first }) => {
        each(first, (tag, e, n, from) => {
          if (tag !== 0xb002) return;
          for (let i = 0; i < Math.min(8, n / 16); i++) {
            const bytes = u32(from + 16 * i + 4);
            const at = u32(from + 16 * i + 8);
            // La primera es la foto misma. Las demás se cuentan desde esta tabla.
            if (at && bytes && bytes < 8e6) out.big = { at: start + 4 + at, bytes };
          }
        });
      });
    }
    p += 2 + length;
  }
  return out;
}

async function reduced(file, side) {
  const image = await createImageBitmap(file, { resizeWidth: side, resizeQuality: "medium" });
  try {
    const canvas = new OffscreenCanvas(image.width, image.height);
    canvas.getContext("2d").drawImage(image, 0, 0);
    return await canvas.convertToBlob({ type: "image/jpeg", quality: 0.8 });
  } finally {
    image.close();
  }
}

/** Una imagen de `file` de `side` píxeles de ancho o algo más: un Blob, o null si no se puede abrir. */
export async function previewOf(file, side = 160) {
  try {
    const { small, big, turned } = previewsIn(await file.slice(0, HEAD).arrayBuffer());
    const from = turned ? null : (side <= 200 && small) || big;
    if (from && from.at + from.bytes <= file.size) {
      const blob = file.slice(from.at, from.at + from.bytes, "image/jpeg");
      // Una copia editada puede conservar la tabla de la original.
      if (new DataView(await blob.slice(0, 2).arrayBuffer()).getUint16(0) === 0xffd8) return blob;
    }
    return await reduced(file, Math.max(side, 320));
  } catch {
    return null;
  }
}
