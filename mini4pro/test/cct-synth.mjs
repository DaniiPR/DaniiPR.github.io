// Ayudante de las pruebas de blancos: dibuja fotos inventadas (fondos difíciles, blancos inclinados,
// desenfoque, ruido, compresión JPEG) para medir el detector de cct.js. No se publica en la página.
import { CODES, METASHAPE, SECTORS } from "../cct.js";

/** Números al azar que se repiten con la misma semilla. */
export function random(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  next.range = (lo, hi) => lo + (hi - lo) * next();
  next.int = (lo, hi) => Math.floor(next.range(lo, hi + 1));
  next.gauss = () => Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(2 * Math.PI * next());
  next.pick = (list) => list[Math.floor(next() * list.length)];
  return next;
}

export const image = (w, h, value = 128) => ({ w, h, data: new Float32Array(w * h).fill(value) });

// ---------- Fondos ----------

/** Ruido suave de un tamaño (px), de -1 a 1. */
function smooth(rnd, w, h, size) {
  const gw = Math.ceil(w / size) + 2;
  const gh = Math.ceil(h / size) + 2;
  const grid = Float32Array.from({ length: gw * gh }, () => rnd() * 2 - 1);
  const out = new Float32Array(w * h);
  const ease = (t) => t * t * (3 - 2 * t);
  for (let y = 0; y < h; y++) {
    const gy = y / size;
    const j = Math.floor(gy);
    const fy = ease(gy - j);
    for (let x = 0; x < w; x++) {
      const gx = x / size;
      const i = Math.floor(gx);
      const fx = ease(gx - i);
      const k = j * gw + i;
      out[y * w + x] = (grid[k] * (1 - fx) + grid[k + 1] * fx) * (1 - fy) + (grid[k + gw] * (1 - fx) + grid[k + gw + 1] * fx) * fy;
    }
  }
  return out;
}

function layers(rnd, w, h, base, list) {
  const im = image(w, h, base);
  for (const [size, amp] of list) {
    const s = smooth(rnd, w, h, size);
    for (let i = 0; i < s.length; i++) im.data[i] += s[i] * amp;
  }
  return im;
}

/** Pinta una forma ([inside] en px dentro de un cuadro), mezclando el borde. */
export function paint(im, cx, cy, reach, value, inside, alpha = 1) {
  const N = 3;
  for (let y = Math.max(0, Math.floor(cy - reach)); y < Math.min(im.h, Math.ceil(cy + reach)); y++) {
    for (let x = Math.max(0, Math.floor(cx - reach)); x < Math.min(im.w, Math.ceil(cx + reach)); x++) {
      let hit = 0;
      for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) if (inside(x + (i + 0.5) / N - cx, y + (j + 0.5) / N - cy)) hit++;
      if (!hit) continue;
      const k = (hit / N / N) * alpha;
      im.data[y * im.w + x] = im.data[y * im.w + x] * (1 - k) + (typeof value === "function" ? value(x, y) : value) * k;
    }
  }
}

const disc = (r) => (x, y) => x * x + y * y < r * r;

/** Los fondos: cada uno una pesadilla distinta para el detector. */
export const BACKGROUNDS = {
  /** Césped: hojas finas claras y oscuras en todas direcciones. */
  grass(rnd, w, h) {
    const im = layers(rnd, w, h, 95, [[60, 25], [8, 18], [2, 22]]);
    const n = (w * h) / 40;
    for (let i = 0; i < n; i++) {
      const x = rnd() * w;
      const y = rnd() * h;
      const a = rnd() * Math.PI;
      const len = rnd.range(3, 14);
      const v = rnd() < 0.45 ? rnd.range(10, 60) : rnd.range(120, 215);
      for (let t = 0; t < len; t += 0.7) {
        const px = Math.floor(x + Math.cos(a) * t);
        const py = Math.floor(y + Math.sin(a) * t);
        if (px >= 0 && py >= 0 && px < w && py < h) im.data[py * w + px] = im.data[py * w + px] * 0.3 + v * 0.7;
      }
    }
    return im;
  },
  /** Asfalto: grano fino con piedritas claras y oscuras. */
  asphalt(rnd, w, h) {
    const im = layers(rnd, w, h, 105, [[90, 15], [5, 10], [1.5, 28]]);
    for (let i = 0; i < (w * h) / 60; i++) {
      const r = rnd.range(0.6, 3);
      paint(im, rnd() * w, rnd() * h, r + 1, rnd() < 0.5 ? rnd.range(20, 60) : rnd.range(170, 250), disc(r));
    }
    return im;
  },
  /** Tejas: filas de curvas con sombra. */
  tiles(rnd, w, h) {
    const im = layers(rnd, w, h, 0, [[30, 14], [3, 10]]);
    const px = rnd.range(8, 34);
    const py = px * rnd.range(1, 1.6);
    const a = rnd() * Math.PI;
    const [c, s] = [Math.cos(a), Math.sin(a)];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const u = x * c + y * s;
        const row = Math.floor((-x * s + y * c) / py);
        const v = (-x * s + y * c) / py - row;
        const t = u / px + (row % 2) * 0.5;
        const f = t - Math.floor(t) - 0.5;
        const shade = Math.hypot(f * 1.6, v - 0.9) < 0.75 ? 175 + 60 * f : 60;
        im.data[y * w + x] += shade - (v < 0.12 ? 60 : 0);
      }
    }
    return im;
  },
  /** Grava: piedras redondas de todos los tamaños, con su sombra. */
  gravel(rnd, w, h) {
    const im = layers(rnd, w, h, 60, [[4, 20]]);
    for (let i = 0; i < (w * h) / 70; i++) {
      const r = rnd.range(2, 9);
      const x = rnd() * w;
      const y = rnd() * h;
      const e = rnd.range(0.6, 1);
      const v = rnd.range(40, 245);
      paint(im, x + r * 0.35, y + r * 0.35, r + 2, 25, (dx, dy) => dx * dx + (dy * dy) / e / e < r * r, 0.7);
      paint(im, x, y, r + 2, v, (dx, dy) => dx * dx + (dy * dy) / e / e < r * r);
    }
    return im;
  },
  /** Techos y objetos hechos por gente: círculos, aros, ruedas con rayos, tapas, letras, damas. */
  roof(rnd, w, h) {
    const im = layers(rnd, w, h, 190, [[80, 30], [2, 8]]);
    for (let i = 0; i < (w * h) / 1500; i++) {
      const x = rnd() * w;
      const y = rnd() * h;
      const r = Math.exp(rnd.range(Math.log(2.5), Math.log(30)));
      const v = rnd() < 0.6 ? rnd.range(10, 70) : rnd.range(190, 255);
      const w2 = 265 - v;
      const kind = rnd.int(0, 5);
      if (kind === 0) paint(im, x, y, r + 1, v, disc(r));
      else if (kind === 1) {
        paint(im, x, y, r + 1, w2, disc(r));
        paint(im, x, y, r + 1, v, disc(r * rnd.range(0.25, 0.45)));
        paint(im, x, y, r + 1, v, (dx, dy) => Math.hypot(dx, dy) > r * 0.75 && Math.hypot(dx, dy) < r);
      } else if (kind === 2) {
        // Rueda: centro, aro y rayos. Sin 3 ni 6: con esas proporciones serían un blanco de verdad.
        const n = rnd.pick([4, 5, 7, 8, 9]);
        paint(im, x, y, r + 1, w2, disc(r));
        paint(im, x, y, r + 1, v, disc(r * 0.33));
        paint(im, x, y, r + 1, v, (dx, dy) => {
          const d = Math.hypot(dx, dy) / r;
          return d > 0.62 && d < 1 && Math.sin(Math.atan2(dy, dx) * n) > 0;
        });
      } else if (kind === 3) {
        // Tapa con la sombra a un lado.
        const t0 = rnd() * 6.28;
        paint(im, x, y, r + 1, w2, disc(r));
        paint(im, x, y, r + 1, v, disc(r * 0.3));
        paint(im, x, y, r + 1, v, (dx, dy) => Math.hypot(dx, dy) < r && Math.hypot(dx + Math.cos(t0) * r * 0.35, dy + Math.sin(t0) * r * 0.35) > r * 0.95);
      } else if (kind === 4) {
        const q = Math.max(3, r / 2);
        paint(im, x, y, r * 1.4, v, (dx, dy) => (Math.floor(dx / q) + Math.floor(dy / q)) & 1);
      } else {
        paint(im, x, y, r * 1.5, v, (dx, dy) => Math.abs(dx) < r * 0.2 || (Math.abs(dy) < r * 0.2 && dx > 0) || (Math.abs(dy - r) < r * 0.2 && dx > 0));
      }
    }
    return im;
  },
  /** Manchas blancas y negras al azar, con bordes duros: lo peor posible. */
  blobs(rnd, w, h) {
    const size = rnd.range(2.5, 12);
    const a = smooth(rnd, w, h, size);
    const b = smooth(rnd, w, h, size / 2);
    const im = image(w, h);
    for (let i = 0; i < a.length; i++) im.data[i] = a[i] + b[i] * 0.5 > 0 ? 235 : 35;
    return im;
  },
  /** Hojas y ramas con huecos de luz. */
  leaves(rnd, w, h) {
    const im = layers(rnd, w, h, 45, [[20, 25], [3, 15]]);
    for (let i = 0; i < (w * h) / 60; i++) {
      const r = rnd.range(2, 9);
      const e = rnd.range(0.3, 0.7);
      const t = rnd() * 6.28;
      const [c, s] = [Math.cos(t), Math.sin(t)];
      paint(im, rnd() * w, rnd() * h, r + 1, rnd.range(20, 235), (dx, dy) => (dx * c + dy * s) ** 2 + ((-dx * s + dy * c) / e) ** 2 < r * r);
    }
    return im;
  },
  /** Losas y tableros de damas, inclinados y gastados (también los que se usan como puntos de control). */
  checkers(rnd, w, h) {
    const im = layers(rnd, w, h, 0, [[40, 20], [2, 10]]);
    const q = Math.exp(rnd.range(Math.log(2.5), Math.log(26)));
    const a = rnd() * Math.PI;
    const squash = rnd.range(0.65, 1);
    const [dark, light] = [rnd.range(20, 90), rnd.range(170, 245)];
    const gap = rnd() < 0.3 ? 0.12 : 0;
    const every = rnd() < 0.7 ? 2 : 3;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const u = (x * Math.cos(a) + y * Math.sin(a)) / q;
        const v = (-x * Math.sin(a) + y * Math.cos(a)) / q / squash;
        const joint = u - Math.floor(u) < gap || v - Math.floor(v) < gap;
        im.data[y * w + x] += joint ? 130 : (((Math.floor(u) + Math.floor(v)) % every) + every) % every ? light : dark;
      }
    }
    return im;
  },
  /** Cemento claro con grietas y manchas: donde de verdad se ponen los blancos. */
  concrete(rnd, w, h) {
    return layers(rnd, w, h, 175, [[120, 25], [12, 8], [1.5, 9]]);
  },
};

// ---------- El blanco ----------

/** La cámara del Mini 4 Pro en 48 MP: distancia focal en píxeles. */
const FOCAL_PX = (6.72 / 9.65) * 8064;

/**
 * Pinta un blanco. `dot`: diámetro del círculo central en la foto (px); `tilt`: inclinación (°) hacia
 * `azimuth`; `turn`: giro en el papel; `ring`: dónde empieza y acaba el anillo (en radios del
 * círculo); `margin`: papel blanco por fuera; `sectors`: 12, u otro número para blancos ajenos.
 */
export function drawTarget(im, o) {
  const { x, y, code, dot, tilt = 0, azimuth = 0, turn = 0, ring = [2.5, 3.5], margin = 0.5, black = 45, white = 235, sectors = SECTORS, mirror = false, inverted = false, mark = false, focal = FOCAL_PX } = o;
  const r = dot / 2;
  const Z = focal / r;
  const rad = Math.PI / 180;
  const [ca, sa, ct, st, cr, sr] = [Math.cos(azimuth * rad), Math.sin(azimuth * rad), Math.cos(tilt * rad), Math.sin(tilt * rad), Math.cos(turn * rad), Math.sin(turn * rad)];
  // De la foto al papel: el rayo de cada píxel corta el plano inclinado del papel.
  const toSheet = (dx, dy) => {
    const u = dx / focal;
    const v = -dy / focal;
    // Plano por (0, 0, Z) con ejes e1 = (ca, sa, 0) y e2 = (-sa·ct, ca·ct, st); normal = e1 × e2.
    const nx = sa * st;
    const ny = -ca * st;
    const nz = ct;
    const k = (Z * nz) / (u * nx + v * ny + nz);
    const [px, py, pz] = [u * k, v * k, k - Z];
    const a = px * ca + py * sa;
    const b = px * -sa * ct + py * ca * ct + pz * st;
    // e1 y e2 van girados con el azimut: se deshace para que `turn` sea el giro del papel.
    const X = a * ca - b * sa;
    const Y = a * sa + b * ca;
    return [X * cr + Y * sr, -X * sr + Y * cr];
  };
  const out = ring[1];
  const paper = out + margin;
  const reach = paper * r * 1.45 + 3;
  const N = dot < 60 ? 5 : 3;
  const ink = inverted ? white : black;
  const sheet = inverted ? black : white;
  for (let py = Math.max(0, Math.floor(y - reach)); py < Math.min(im.h, Math.ceil(y + reach)); py++) {
    for (let px = Math.max(0, Math.floor(x - reach)); px < Math.min(im.w, Math.ceil(x + reach)); px++) {
      let sum = 0;
      let cover = 0;
      for (let j = 0; j < N; j++) {
        for (let i = 0; i < N; i++) {
          const [X, Y] = toSheet(px + (i + 0.5) / N - x, py + (j + 0.5) / N - y);
          // Hoja cuadrada, o redonda recortada justo si no hay margen.
          if (margin > 0 ? Math.max(Math.abs(X), Math.abs(Y)) > paper : Math.hypot(X, Y) > paper) continue;
          cover++;
          const d = Math.hypot(X, Y);
          let isBlack = d < 1 && !(mark && d < 0.12);
          if (d >= ring[0] && d < out) {
            let t = Math.atan2(mirror ? -Y : Y, X);
            if (t < 0) t += 2 * Math.PI;
            isBlack = ((code >> Math.floor((t / (2 * Math.PI)) * sectors)) & 1) === 1;
          }
          sum += isBlack ? ink : sheet;
        }
      }
      if (!cover) continue;
      const k = cover / N / N;
      im.data[py * im.w + px] = im.data[py * im.w + px] * (1 - k) + (sum / cover) * k;
    }
  }
}

/** Una sombra con borde recto y penumbra: a un lado de la línea por (x, y) la luz baja a [light]. */
export function shadow(im, x, y, angle, light, soft = 1) {
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  for (let j = 0; j < im.h; j++) {
    for (let i = 0; i < im.w; i++) {
      const d = (i + 0.5 - x) * c + (j + 0.5 - y) * s;
      const k = 1 / (1 + Math.exp((-4 * d) / soft));
      im.data[j * im.w + i] *= 1 - k * (1 - light);
    }
  }
}

// ---------- La cámara ----------

export function blur(im, sigma) {
  if (!(sigma > 0)) return im;
  const R = Math.ceil(sigma * 3);
  const k = Array.from({ length: 2 * R + 1 }, (_, i) => Math.exp(-((i - R) ** 2) / 2 / sigma / sigma));
  const total = k.reduce((a, b) => a + b, 0);
  const { w, h, data } = im;
  const tmp = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let i = -R; i <= R; i++) s += k[i + R] * data[y * w + Math.min(w - 1, Math.max(0, x + i))];
      tmp[y * w + x] = s / total;
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let i = -R; i <= R; i++) s += k[i + R] * tmp[Math.min(h - 1, Math.max(0, y + i)) * w + x];
      data[y * w + x] = s / total;
    }
  }
  return im;
}

const LUMA = [
  16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62, 18, 22, 37, 56, 68,
  109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99,
];
const COS = Array.from({ length: 64 }, (_, i) => Math.cos((((i & 7) * 2 + 1) * (i >> 3) * Math.PI) / 16) * ((i >> 3) === 0 ? Math.SQRT1_2 : 1) * 0.5);

/** Lo que le hace la compresión JPEG al gris: cada cuadro de 8×8 pierde detalle según la calidad. */
export function jpeg(gray, w, h, q) {
  const scale = q < 50 ? 5000 / q : 200 - 2 * q;
  const table = LUMA.map((v) => Math.min(255, Math.max(1, Math.floor((v * scale + 50) / 100))));
  const b = new Float64Array(64);
  const t = new Float64Array(64);
  for (let by = 0; by + 8 <= h; by += 8) {
    for (let bx = 0; bx + 8 <= w; bx += 8) {
      for (let i = 0; i < 64; i++) b[i] = gray[(by + (i >> 3)) * w + bx + (i & 7)] - 128;
      for (let r = 0; r < 8; r++) for (let u = 0; u < 8; u++) { let s = 0; for (let x = 0; x < 8; x++) s += b[r * 8 + x] * COS[u * 8 + x]; t[r * 8 + u] = s; }
      for (let u = 0; u < 8; u++) for (let v = 0; v < 8; v++) { let s = 0; for (let y = 0; y < 8; y++) s += t[y * 8 + u] * COS[v * 8 + y]; const k = v * 8 + u; b[k] = Math.round(s / table[k]) * table[k]; }
      for (let u = 0; u < 8; u++) for (let y = 0; y < 8; y++) { let s = 0; for (let v = 0; v < 8; v++) s += b[v * 8 + u] * COS[v * 8 + y]; t[y * 8 + u] = s; }
      for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) { let s = 0; for (let u = 0; u < 8; u++) s += t[y * 8 + u] * COS[u * 8 + x]; gray[(by + y) * w + bx + x] = Math.min(255, Math.max(0, Math.round(s + 128))); }
    }
  }
  return gray;
}

/** La foto movida: [length] píxeles hacia [angle], porque el dron no se para. */
export function motion(im, length, angle) {
  if (!(length > 0.1)) return im;
  const { w, h } = im;
  const src = im.data.slice();
  const n = Math.max(3, Math.ceil(length * 3));
  const at = (x, y) => {
    const cx = Math.min(w - 1.001, Math.max(0, x));
    const cy = Math.min(h - 1.001, Math.max(0, y));
    const [i, j] = [cx | 0, cy | 0];
    const [a, b] = [cx - i, cy - j];
    const k = j * w + i;
    return (src[k] * (1 - a) + src[k + 1] * a) * (1 - b) + (src[k + w] * (1 - a) + src[k + w + 1] * a) * b;
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let k = 0; k < n; k++) {
        const d = ((k + 0.5) / n - 0.5) * length;
        s += at(x + d * Math.cos(angle), y + d * Math.sin(angle));
      }
      im.data[y * w + x] = s / n;
    }
  }
  return im;
}

/** La nitidez que añade la cámara al guardar el JPEG: deja un halo a los lados de cada borde. */
export function sharpen(im, amount, radius = 1.2) {
  if (!(amount > 0)) return im;
  const soft = blur({ w: im.w, h: im.h, data: im.data.slice() }, radius);
  for (let i = 0; i < im.data.length; i++) im.data[i] += (im.data[i] - soft.data[i]) * amount;
  return im;
}

/**
 * De la escena a la foto: movimiento, lente, exposición, ruido, nitidez y JPEG. Da el gris (Uint8Array).
 * Con [real], como una cámara de verdad: el desenfoque mezcla luz, no grises. Lo que pasa del tope se quema y
 * después la curva de la cámara aclara los tonos medios. Por las dos cosas el papel se come la orilla de la tinta.
 */
export function shoot(rnd, im, { sigma = 0.7, noise = 3, quality = 92, move = 0, moveAngle = 0, exposure = 1, sharp = 0, sharpRadius = 1.2, real = false } = {}) {
  if (real) for (let i = 0; i < im.data.length; i++) im.data[i] = 255 * (Math.max(0, im.data[i]) / 255) ** 2.2;
  motion(im, move, moveAngle);
  blur(im, sigma);
  if (exposure !== 1) for (let i = 0; i < im.data.length; i++) im.data[i] *= exposure;
  if (real) for (let i = 0; i < im.data.length; i++) im.data[i] = 255 * Math.min(1, im.data[i] / 255) ** (1 / 2.2);
  sharpen(im, sharp, sharpRadius);
  const out = new Uint8Array(im.w * im.h);
  for (let i = 0; i < out.length; i++) out[i] = Math.min(255, Math.max(0, Math.round(im.data[i] + (noise ? rnd.gauss() * noise : 0))));
  return quality < 100 ? jpeg(out, im.w, im.h, quality) : out;
}

/**
 * Los dibujos del anillo: 1:2:3, el de diámetro total 3.5 veces el del círculo, y el de Metashape, medido en fotos reales
 * de blancos impresos.
 */
export const RINGS = [[2, 3], [2.5, 3.5], METASHAPE];

/**
 * Como salen los blancos de Metashape en un techo blanco al sol, con el dron a 10 o 15 m: papel casi quemado, tinta
 * gris, la orilla comida y la foto algo movida. Se usa con randomScene.
 */
export const REAL_SCENE = {
  ring: METASHAPE,
  margin: [1.2, 2.5],
  camera: (rnd) => ({ real: true, sigma: rnd.range(0.6, 1.2), exposure: rnd.range(0.9, 2), noise: rnd.range(0.5, 2.5), sharp: rnd.range(0, 0.8), sharpRadius: rnd.range(1, 2), move: rnd.range(0, 1.5), moveAngle: rnd.range(0, 3.14) }),
};

/** Un blanco al azar en un fondo al azar, como saldría en un mapa. */
export function randomScene(rnd, { dot, maxTilt = 30, sigma = [0.5, 1], noise = [1, 5], quality = [85, 97], margin = null, ring = null, background = null, camera: extra = () => ({}), dirty = null }) {
  const size = Math.max(120, Math.ceil(dot * 8));
  const kind = background ?? rnd.pick(Object.keys(BACKGROUNDS));
  const im = BACKGROUNDS[kind](rnd, size, size);
  const target = rnd.int(1, CODES.length);
  const truth = {
    x: size / 2 + rnd.range(-4, 4),
    y: size / 2 + rnd.range(-4, 4),
    target,
    code: CODES[target - 1],
    dot,
    tilt: rnd.range(0, maxTilt),
    azimuth: rnd.range(0, 360),
    turn: rnd.range(0, 360),
    ring: ring ?? rnd.pick(RINGS),
    margin: Array.isArray(margin) ? rnd.range(...margin) : margin ?? rnd.range(0.35, 1.2),
    black: rnd.range(25, 70),
    white: rnd.range(195, 252),
    mark: rnd() < 0.3,
    kind,
  };
  drawTarget(im, truth);
  if (dirty) dirty(rnd, im, truth);
  const camera = { sigma: rnd.range(...sigma), noise: rnd.range(...noise), quality: rnd.int(...quality), ...extra(rnd, dot) };
  return { gray: shoot(rnd, im, camera), w: size, h: size, truth, camera };
}
