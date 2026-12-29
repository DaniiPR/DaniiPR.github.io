// Las fotos en la tarjeta gráfica. Un JPEG guarda el brillo aparte y el color a la mitad del tamaño: así pesa 2.7 veces menos que
// con sus tres colores, y mandarlo es lo que más tarda. Los colores se sacan allá, al leerlo.
import { HEAD_BYTES, jpegInfo } from "./gcp-photos.js?v=20261227g";

/**
 * Los planos de un JPEG tal como vienen: {all, layout, across, down (cuánto más chico es el color), width, height}. null si no es un
 * JPEG, si pide girarse o si este navegador no los da; entonces se abre como imagen.
 */
export async function openPlanes(file) {
  if (typeof ImageDecoder === "undefined" || !/jpe?g$/i.test(file.type || file.name || "")) return null;
  let decoder;
  let frame;
  try {
    const data = await file.arrayBuffer();
    if (jpegInfo(data.slice(0, HEAD_BYTES))?.orientation > 1) return null;
    decoder = new ImageDecoder({ data, type: "image/jpeg", colorSpaceConversion: "none" });
    ({ image: frame } = await decoder.decode());
    const { width, height, x, y } = frame.visibleRect;
    const [, across, down] = { I420: [0, 2, 2], I422: [0, 2, 1], I444: [0, 1, 1] }[frame.format] ?? [];
    // Un JPEG lleva los colores siempre de la misma manera; si no lo dice, mejor no adivinar.
    if (!across || x || y || !frame.colorSpace.fullRange || frame.colorSpace.matrix !== "smpte170m") return null;
    const all = new Uint8Array(frame.allocationSize());
    return { all, layout: await frame.copyTo(all), across, down, width, height };
  } catch {
    return null;
  } finally {
    frame?.close();
    decoder?.close();
  }
}

/** Pone en la tarjeta una foto, sea lo de openPlanes o un ImageBitmap: {views (las tres de PHOTO), planar (1 si son planos), destroy()}. */
export function photoOnCard(device, photo) {
  const { width, height } = photo;
  const usage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST;
  if (!photo.layout) {
    const texture = device.createTexture({ size: [width, height], format: "rgba8unorm", usage: usage | GPUTextureUsage.RENDER_ATTACHMENT });
    device.queue.copyExternalImageToTexture({ source: photo }, { texture }, [width, height]);
    const view = texture.createView();
    return { views: [view, view, view], planar: 0, destroy: () => texture.destroy() };
  }
  const textures = photo.layout.map(({ offset, stride }, i) => {
    const size = i ? [Math.ceil(width / photo.across), Math.ceil(height / photo.down)] : [width, height];
    const texture = device.createTexture({ size, format: "r8unorm", usage });
    device.queue.writeTexture({ texture }, photo.all, { offset, bytesPerRow: stride, rowsPerImage: size[1] }, size);
    return texture;
  });
  return { views: textures.map((t) => t.createView()), planar: 1, destroy: () => textures.forEach((t) => t.destroy()) };
}

/** En WGSL: los colores o el gris de la foto en `at` (de 0 a 1). `planar`: el de photoOnCard. */
export const PHOTO = /* wgsl */ `
fn colorOf(photo: texture_2d<f32>, blue: texture_2d<f32>, red: texture_2d<f32>, smooth_: sampler, at: vec2f, planar: f32) -> vec3f {
  let first = textureSampleLevel(photo, smooth_, at, 0.0);
  if (planar == 0.0) { return first.rgb; }
  let u = textureSampleLevel(blue, smooth_, at, 0.0).r - 128.0 / 255.0;
  let v = textureSampleLevel(red, smooth_, at, 0.0).r - 128.0 / 255.0;
  return clamp(vec3f(first.r + 1.402 * v, first.r - 0.344136 * u - 0.714136 * v, first.r + 1.772 * u), vec3f(0.0), vec3f(1.0));
}
fn grayOf(photo: texture_2d<f32>, smooth_: sampler, at: vec2f, planar: f32) -> f32 {
  let first = textureSampleLevel(photo, smooth_, at, 0.0);
  return select(first.r, dot(first.rgb, vec3f(0.299, 0.587, 0.114)), planar == 0.0);
}
`;
