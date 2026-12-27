// Puntos de detalle de una foto (SIFT: Lowe, 2004) para reconocer el mismo sitio en otra. Cada punto lleva su lugar, su
// tamaño, su giro y una firma de 128 números. Sin DOM: corre en el hilo de trabajo y en las pruebas.

const LAYERS = 3;
const SIGMA = 1.6;
const BORDER = 8;

function kernel(sigma) {
  const r = Math.max(1, Math.ceil(sigma * 3.2));
  const k = new Float32Array(r + 1);
  let sum = 0;
  for (let i = 0; i <= r; i += 1) {
    k[i] = Math.exp((-i * i) / (2 * sigma * sigma));
    sum += i ? 2 * k[i] : k[i];
  }
  return k.map((v) => v / sum);
}

/** Desenfoque gaussiano, por filas y luego por columnas. */
export function blur(source, w, h, sigma, out = new Float32Array(w * h), aside = new Float32Array(w * h)) {
  const k = kernel(sigma);
  const r = k.length - 1;
  const line = new Float32Array(w + 2 * r);
  for (let y = 0; y < h; y += 1) {
    const at = y * w;
    line.set(source.subarray(at, at + w), r);
    line.fill(source[at], 0, r);
    line.fill(source[at + w - 1], r + w);
    for (let x = 0; x < w; x += 1) {
      const c = x + r;
      let sum = k[0] * line[c];
      for (let i = 1; i <= r; i += 1) sum += k[i] * (line[c - i] + line[c + i]);
      aside[at + x] = sum;
    }
  }
  for (let y = 0; y < h; y += 1) {
    const at = y * w;
    for (let x = 0; x < w; x += 1) out[at + x] = k[0] * aside[at + x];
    for (let i = 1; i <= r; i += 1) {
      const up = Math.max(0, y - i) * w;
      const down = Math.min(h - 1, y + i) * w;
      const g = k[i];
      for (let x = 0; x < w; x += 1) out[at + x] += g * (aside[up + x] + aside[down + x]);
    }
  }
  return out;
}

function half(image, w, h) {
  const [W, H] = [w >> 1, h >> 1];
  const out = new Float32Array(W * H);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) out[y * W + x] = image[2 * y * w + 2 * x];
  return [out, W, H];
}

/** El extremo con más precisión que el píxel, o null si es una orilla o un ruido. */
function refine(dog, w, h, layer, x, y, least) {
  for (let turn = 0; turn < 5; turn += 1) {
    const i = y * w + x;
    const [a, b, c] = [dog[layer - 1], dog[layer], dog[layer + 1]];
    const v = b[i];
    const dx = (b[i + 1] - b[i - 1]) / 2;
    const dy = (b[i + w] - b[i - w]) / 2;
    const ds = (c[i] - a[i]) / 2;
    const xx = b[i + 1] + b[i - 1] - 2 * v;
    const yy = b[i + w] + b[i - w] - 2 * v;
    const ss = c[i] + a[i] - 2 * v;
    const xy = (b[i + w + 1] - b[i + w - 1] - b[i - w + 1] + b[i - w - 1]) / 4;
    const xs = (c[i + 1] - c[i - 1] - a[i + 1] + a[i - 1]) / 4;
    const ys = (c[i + w] - c[i - w] - a[i + w] + a[i - w]) / 4;
    const A = yy * ss - ys * ys;
    const B = xs * ys - xy * ss;
    const C = xy * ys - xs * yy;
    const det = xx * A + xy * B + xs * C;
    if (Math.abs(det) < 1e-12) return null;
    const ox = -(A * dx + B * dy + C * ds) / det;
    const oy = -(B * dx + (xx * ss - xs * xs) * dy + (xy * xs - xx * ys) * ds) / det;
    const os = -(C * dx + (xy * xs - xx * ys) * dy + (xx * yy - xy * xy) * ds) / det;
    if (Math.abs(ox) < 0.6 && Math.abs(oy) < 0.6 && Math.abs(os) < 0.6) {
      const strength = Math.abs(v + (dx * ox + dy * oy + ds * os) / 2);
      const trace = xx + yy;
      const flat = xx * yy - xy * xy;
      if (strength < least || flat <= 0 || trace * trace * 10 >= 121 * flat) return null;
      return { x, y, layer, ox, oy, os, strength };
    }
    x += Math.round(ox);
    y += Math.round(oy);
    layer += Math.round(os);
    if (layer < 1 || layer > LAYERS || x < BORDER || y < BORDER || x >= w - BORDER || y >= h - BORDER) return null;
  }
  return null;
}

const TURN = 2 * Math.PI;

/** atan2 con un centésimo de grado de error: aquí se usa cientos de millones de veces. */
function direction(y, x) {
  const ax = x < 0 ? -x : x;
  const ay = y < 0 ? -y : y;
  const big = ax > ay ? ax : ay;
  if (big === 0) return 0;
  const a = (ax < ay ? ax : ay) / big;
  const s = a * a;
  let q = ((-0.0464964749 * s + 0.15931422) * s - 0.327622764) * s * a + a;
  if (ay > ax) q = Math.PI / 2 - q;
  if (x < 0) q = Math.PI - q;
  return y < 0 ? -q : q;
}

/** exp(-v) para v de 0 a 8, por tabla. */
const FALL = Float32Array.from({ length: 2049 }, (_, i) => Math.exp(-i / 256));

const BINS = 36;
const histogram = new Float32Array(BINS);
const smooth = new Float32Array(BINS);

/** Hacia dónde cambia más la luz alrededor del punto: uno o dos giros, en radianes. */
function turns(image, w, h, x, y, sigma) {
  const s = 1.5 * sigma;
  const r = Math.round(3 * s);
  const fall = 256 / (2 * s * s);
  histogram.fill(0);
  for (let v = -r; v <= r; v += 1) {
    const q = y + v;
    if (q < 1 || q >= h - 1) continue;
    for (let u = -r; u <= r; u += 1) {
      const p = x + u;
      if (p < 1 || p >= w - 1) continue;
      const i = q * w + p;
      const dx = image[i + 1] - image[i - 1];
      const dy = image[i + w] - image[i - w];
      const bin = Math.round((direction(dy, dx) / TURN) * BINS + BINS) % BINS;
      const far = (u * u + v * v) * fall;
      if (far < 2048) histogram[bin] += Math.sqrt(dx * dx + dy * dy) * FALL[far | 0];
    }
  }
  for (let turn = 0; turn < 2; turn += 1) {
    for (let i = 0; i < BINS; i += 1) smooth[i] = (histogram[(i + BINS - 1) % BINS] + histogram[i] * 2 + histogram[(i + 1) % BINS]) / 4;
    histogram.set(smooth);
  }
  const top = Math.max(...histogram);
  const found = [];
  for (let i = 0; i < BINS; i += 1) {
    const [a, b, c] = [histogram[(i + BINS - 1) % BINS], histogram[i], histogram[(i + 1) % BINS]];
    if (b > a && b >= c && b >= 0.8 * top) found.push([b, ((i + (0.5 * (a - c)) / (a - 2 * b + c)) / BINS) * 2 * Math.PI]);
  }
  return found.sort((p, q) => q[0] - p[0]).slice(0, 2).map((f) => f[1]);
}

const cells = new Float32Array(6 * 6 * 9);

/** La firma: 4 × 4 cuadros de 8 direcciones, girados con el punto, en raíz (RootSIFT) y en un byte. */
function signature(image, w, h, x, y, sigma, angle, out, at) {
  const cell = 3 * sigma;
  const r = Math.min(Math.round(cell * Math.SQRT2 * 2.5), 60);
  const cos = Math.cos(angle) / cell;
  const sin = Math.sin(angle) / cell;
  const px = Math.round(x);
  const py = Math.round(y);
  cells.fill(0);
  for (let v = -r; v <= r; v += 1) {
    const q = py + v;
    if (q < 1 || q >= h - 1) continue;
    for (let u = -r; u <= r; u += 1) {
      const p = px + u;
      if (p < 1 || p >= w - 1) continue;
      const du = p - x;
      const dv = q - y;
      const a = cos * du + sin * dv;
      const b = cos * dv - sin * du;
      const cx = a + 1.5;
      const cy = b + 1.5;
      if (cx <= -1 || cx >= 4 || cy <= -1 || cy >= 4) continue;
      const i = q * w + p;
      const dx = image[i + 1] - image[i - 1];
      const dy = image[i + w] - image[i - w];
      const m = Math.sqrt(dx * dx + dy * dy) * FALL[((a * a + b * b) * 32) | 0];
      let o = ((direction(dy, dx) - angle) / TURN) * 8;
      if (o < 0) o += 8;
      if (o < 0) o += 8;
      if (o >= 8) o -= 8;
      const ix = (cx + 1) | 0;
      const iy = (cy + 1) | 0;
      const io = o | 0;
      const tx = cx + 1 - ix;
      const ty = cy + 1 - iy;
      const to = o - io;
      const base = (iy * 6 + ix) * 9 + io;
      const m1 = m * ty;
      const m0 = m - m1;
      const m11 = m1 * tx;
      const m01 = m0 * tx;
      const m10 = m1 - m11;
      const m00 = m0 - m01;
      cells[base] += m00 * (1 - to);
      cells[base + 1] += m00 * to;
      cells[base + 9] += m01 * (1 - to);
      cells[base + 10] += m01 * to;
      cells[base + 54] += m10 * (1 - to);
      cells[base + 55] += m10 * to;
      cells[base + 63] += m11 * (1 - to);
      cells[base + 64] += m11 * to;
    }
  }
  let norm = 0;
  for (let j = 0; j < 4; j += 1) {
    for (let i = 0; i < 4; i += 1) {
      const base = ((j + 1) * 6 + i + 1) * 9;
      cells[base] += cells[base + 8];
      for (let o = 0; o < 8; o += 1) norm += cells[base + o] ** 2;
    }
  }
  const cap = 0.2 * Math.sqrt(norm);
  let sum = 1e-9;
  for (let j = 0; j < 4; j += 1) for (let i = 0; i < 4; i += 1) for (let o = 0; o < 8; o += 1) sum += Math.min(cap, cells[((j + 1) * 6 + i + 1) * 9 + o]);
  let k = at;
  for (let j = 0; j < 4; j += 1) for (let i = 0; i < 4; i += 1) for (let o = 0; o < 8; o += 1, k += 1) out[k] = Math.min(255, Math.round(512 * Math.sqrt(Math.min(cap, cells[((j + 1) * 6 + i + 1) * 9 + o]) / sum)));
}

/** Los más fuertes, pero repartidos: cada cuadro de la foto tiene su cupo y lo que sobra se da a los demás. */
export function spread(points, w, h, limit) {
  if (points.length <= limit) return points;
  const [nx, ny] = [12, 9];
  const boxes = Array.from({ length: nx * ny }, () => []);
  for (const p of points) boxes[Math.min(ny - 1, Math.floor((p.Y / h) * ny)) * nx + Math.min(nx - 1, Math.floor((p.X / w) * nx))].push(p);
  boxes.forEach((b) => b.sort((p, q) => q.strength - p.strength));
  boxes.sort((a, b) => a.length - b.length);
  const out = [];
  boxes.forEach((b, i) => out.push(...b.slice(0, Math.ceil((limit - out.length) / (boxes.length - i)))));
  return out;
}

/**
 * Los puntos de una foto en gris (0 a 255): {count, x, y, size, angle, code}, con x, y en píxeles de esa foto (el centro del
 * primer píxel es 0.5, 0.5) y `code` de 128 bytes por punto.
 */
export function findFeatures(gray, width, height, { limit = 4000, least = 1.7 / LAYERS } = {}) {
  let [w, h] = [width, height];
  const aside = new Float32Array(w * h);
  let base = blur(Float32Array.from(gray), w, h, Math.sqrt(SIGMA ** 2 - 0.5 ** 2), undefined, aside);
  const step = 2 ** (1 / LAYERS);
  const found = [];
  const pyramid = [];
  for (let octave = 0; octave < 5 && Math.min(w, h) > 60; octave += 1) {
    const images = [base];
    for (let i = 1; i < LAYERS + 3; i += 1) images.push(blur(images[i - 1], w, h, SIGMA * step ** (i - 1) * Math.sqrt(step ** 2 - 1), undefined, aside));
    const dog = [];
    for (let i = 0; i < LAYERS + 2; i += 1) {
      const [a, b] = [images[i], images[i + 1]];
      const d = new Float32Array(w * h);
      for (let k = 0; k < d.length; k += 1) d[k] = b[k] - a[k];
      dog.push(d);
    }
    pyramid.push({ images, w, h });
    const scale = 2 ** octave;
    for (let layer = 1; layer <= LAYERS; layer += 1) {
      const [a, b, c] = [dog[layer - 1], dog[layer], dog[layer + 1]];
      for (let y = BORDER; y < h - BORDER; y += 1) {
        for (let x = BORDER; x < w - BORDER; x += 1) {
          const i = y * w + x;
          const v = b[i];
          if (v > -least * 0.8 && v < least * 0.8) continue;
          if (v > 0) {
            if (v < b[i - 1] || v < b[i + 1] || v < b[i - w] || v < b[i + w] || v < a[i] || v < c[i]) continue;
          } else if (v > b[i - 1] || v > b[i + 1] || v > b[i - w] || v > b[i + w] || v > a[i] || v > c[i]) continue;
          let top = true;
          for (let q = -w; q <= w && top; q += w) {
            for (let p = q - 1; p <= q + 1; p += 1) {
              const j = i + p;
              if (v > 0 ? a[j] > v || c[j] > v || b[j] > v : a[j] < v || c[j] < v || b[j] < v) {
                top = false;
                break;
              }
            }
          }
          if (!top) continue;
          const f = refine(dog, w, h, layer, x, y, least);
          if (!f) continue;
          f.octave = octave;
          f.sigma = SIGMA * step ** (f.layer + f.os);
          f.X = (f.x + f.ox) * scale + 0.5;
          f.Y = (f.y + f.oy) * scale + 0.5;
          found.push(f);
        }
      }
    }
    [base, w, h] = half(images[LAYERS], w, h);
  }
  const kept = spread(found, width, height, limit);
  const points = [];
  for (const f of kept) {
    const { images, w: W, h: H } = pyramid[f.octave];
    for (const angle of turns(images[f.layer], W, H, f.x, f.y, f.sigma)) points.push({ f, angle });
  }
  const count = points.length;
  const out = { count, x: new Float32Array(count), y: new Float32Array(count), size: new Float32Array(count), angle: new Float32Array(count), code: new Uint8Array(count * 128) };
  points.forEach(({ f, angle }, i) => {
    const { images, w: W, h: H } = pyramid[f.octave];
    out.x[i] = f.X;
    out.y[i] = f.Y;
    out.size[i] = f.sigma * 2 ** f.octave;
    out.angle[i] = angle;
    signature(images[f.layer], W, H, f.x + f.ox, f.y + f.oy, f.sigma, angle, out.code, i * 128);
  });
  return out;
}
