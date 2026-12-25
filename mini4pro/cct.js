// Lee los blancos circulares codificados de 12 bits (los de Metashape) en una foto en gris: qué blanco
// es y en qué píxel está su centro. Sin pantalla ni archivos: se prueba en Node y corre en un Web Worker.
//
// Lo más importante es no leer nunca un blanco que no es. El código solo no protege (casi la mitad de
// los dibujos de 12 sectores al azar son un número válido), así que lo que decide es la forma: se
// dibuja el blanco que se cree ver, con su inclinación y su desenfoque, y se compara con la foto
// píxel por píxel. Si no se parecen mucho, o algún sector no es claramente negro o blanco, no se lee.
//
// Las coordenadas de píxel cuentan desde la esquina de arriba a la izquierda de la foto: el centro del
// primer píxel es (0.5, 0.5), como en Metashape. OpenDroneMap lo cuenta como (0, 0): ver gcp-photos.js.

/** Sectores del anillo, de 30° cada uno. */
export const SECTORS = 12;
const FULL = (1 << SECTORS) - 1;
const TAU = Math.PI * 2;
const STEP = TAU / SECTORS;

// ---------- Códigos ----------

const rotate = (code, k) => ((code >> k) | (code << (SECTORS - k))) & FULL;

/** El blanco puede estar girado: su código es el menor de sus 12 giros. */
export function minRotation(code) {
  let best = code;
  for (let k = 1; k < SECTORS; k++) best = Math.min(best, rotate(code, k));
  return best;
}

/** Cuántos sectores son negros. */
export const popcount = (code) => {
  let n = 0;
  for (let c = code; c; c &= c - 1) n++;
  return n;
};

/**
 * Los 161 códigos en el orden de Metashape: un número par de sectores negros, el menor de sus giros
 * y desde el 71 (los de antes y el anillo entero no se usan). El blanco 1 es el 71 y el 161, el 2015.
 */
export const CODES = (() => {
  const list = [];
  for (let c = 71; c < FULL; c++) if (popcount(c) % 2 === 0 && minRotation(c) === c) list.push(c);
  return list;
})();

const NUMBERS = new Map(CODES.map((code, i) => [code, i + 1]));

/** El número de blanco («target 12» → 12) de unos sectores leídos en cualquier giro, o null. */
export const targetOf = (bits) => NUMBERS.get(minRotation(bits & FULL)) ?? null;

/** El código de un número de blanco (1 a 161), o null. */
export const codeOf = (target) => CODES[target - 1] ?? null;

/** Los mismos sectores contados en el otro sentido (el dibujo visto en un espejo). */
export function mirrorBits(bits) {
  let out = 0;
  for (let s = 0; s < SECTORS; s++) if ((bits >> s) & 1) out |= 1 << (SECTORS - 1 - s);
  return out;
}

/** El número que se leería si los sectores contaran en el otro sentido; el mismo si el dibujo es simétrico. */
export const mirrorTarget = (target) => {
  const code = codeOf(target);
  return code === null ? null : targetOf(mirrorBits(code));
};

// ---------- Límites del detector ----------

export const LIMITS = {
  /** El círculo central más pequeño que se intenta leer (píxeles de diámetro). */
  minDiameter: 5.2,
  /** El anillo del código, en radios del círculo central: dónde empieza y cuánto mide de ancho. */
  ringIn: [1.82, 2.62],
  ringWidth: [0.92, 1.2],
  /** Lo más inclinado: el lado corto de la elipse entre el largo (0.55 son unos 56°). */
  minAxisRatio: 0.55,
  /** Diferencia mínima entre el blanco y el negro (de 255). */
  minContrast: 28,
  /** Primer vistazo al anillo: lo parejo de los sectores por dentro y el salto entre negros y blancos. */
  minEven: 0.72,
  minJump: 0.2,
  /** Parecido mínimo con el dibujo sin ajustar y a medio ajustar, para seguir (1 = idénticos). */
  minStart: 0.7,
  minFirst: 0.84,
  /**
   * Parecido mínimo con el dibujo ya ajustado (sin contar el ruido de la foto) según el diámetro del
   * círculo central: cuanto más grande sale el blanco, mejor tiene que calzar. Los de menos de 7 píxeles
   * también piden más, porque con tan poco dibujo cualquier mancha se parece.
   */
  minFit: [[6, 0.98], [7, 0.976], [14, 0.984], [24, 0.989]],
  /** Lo más que se puede apartar un pedazo del blanco (en partes de la tinta), según el diámetro. */
  maxZone: [[6, 0.085], [8, 0.07], [14, 0.062]],
  /**
   * Lo más que un corte entre blanco y negro se puede apartar de su sitio (grados), según el diámetro. En fotos reales
   * se apartan 2.4° en los de 6 píxeles y 1° en los de 11; en una rueda de 8, 10 o 14 sectores, de 3° a 12°.
   */
  maxTurn: [[6, 2.8], [7, 2.6], [8, 2], [10, 1.5], [12, 1.3], [24, 1]],
  /** Los dibujos fáciles de imitar (ver lookalike) piden más parecido. */
  minFitEasy: 0.99,
  minPatternEasy: 0.94,
  /** Y su anillo tiene que empezar donde en los dos dibujos conocidos, con esta holgura y más si es pequeño. */
  knownRings: [2, 2.5],
  ringSlack: 0.08,
  /** Con menos evidencia que esto (ver evidence) ni siquiera se propone: lo que se sabe del trabajo no la salvaría. */
  minEvidence: -6,
  /** Con un sector más cerca del gris que esto no se propone ningún número. */
  minGuess: 0.2,
  /** Cuánto mejor que un aro parejo tiene que ser el dibujo con sus sectores. */
  minPattern: 0.89,
  /** Lo lejos que queda el sector más dudoso del gris del medio (1 = negro o blanco perfecto). */
  minMargin: 0.8,
  /** El halo más fuerte que deja la nitidez de una cámara, y desde qué tamaño se cuenta con él. */
  maxHalo: 0.8,
  minCamera: 8,
  /** Lo más que el sol se come del borde de la tinta, y lo más que la tinta se corre al imprimir (píxeles). */
  maxEaten: 1.3,
  maxSpread: 0.6,
  /** A un blanco grande que de más lejos se lee bien se le perdona pasarse esto de los límites de arriba. */
  almostZone: 1.15,
  almostFit: 0.01,
  /** De los 12 lados, cuántos tienen que tener papel blanco por fuera del anillo. */
  minSides: 8,
  /**
   * Con las medidas exactas de Metashape (ver METASHAPE) el dibujo ya no puede estirarse para parecerse a otra
   * cosa. Por eso se le perdona más a la foto, que nunca calza como un dibujo: la cámara le quita el ruido, la afila y
   * la comprime, y en un círculo de 7 píxeles eso se nota. Medido en fotos reales de un Mini 4 Pro.
   */
  exact: {
    minFit: [[6, 0.963], [8, 0.957], [11, 0.963], [16, 0.98], [24, 0.988]],
    maxZone: [[6, 0.19], [12, 0.19], [24, 0.08]],
    minPattern: 0.85,
    minMargin: 0.6,
    /** Lo más negros que pueden verse los arcos, comparados con el círculo. */
    maxInk: 1.6,
    /**
     * Cuánta orilla se come el sol, en píxeles: desde nada (se ve algo de más si la foto está movida) hasta un píxel. En
     * los dibujos fáciles de imitar, nunca menos que nada.
     */
    eaten: [-0.25, 1.2],
    eatenEasy: -0.05,
    /** Si el anillo suelto calza mucho mejor, el dibujo no es el de Metashape. */
    worse: 0.01,
  },
};

/**
 * El dibujo de los blancos de 12 bits de Metashape, medido en fotos reales de cerca: el anillo va de 2.25 a 3.5 radios
 * del círculo central (en la foto, un poco más: ver `eaten`). Los otros dos dibujos que se conocen son 2 a 3 y 2.5 a 3.5.
 */
export const METASHAPE = [2.25, 3.5];

/** Valor de una tabla [[tamaño, valor], …] para un tamaño cualquiera. */
function bySize(table, size) {
  if (size <= table[0][0]) return table[0][1];
  for (let i = 1; i < table.length; i++) {
    const [a, u] = table[i - 1];
    const [b, v] = table[i];
    if (size <= b) return u + ((v - u) * (size - a)) / (b - a);
  }
  return table[table.length - 1][1];
}

/** Tamaños que busca en cada nivel (diámetro del círculo central, en píxeles de ese nivel). */
const LEVEL_MIN = 9;
const LEVEL_MAX = 24;
const TILE = 8;
/** Dónde queda el corte entre oscuro y claro, entre lo más oscuro y lo más claro de los alrededores. */
const CUTS = [0.33, 0.5];
/**
 * Con una sombra encima, el papel en sombra queda más cerca de la tinta que del papel al sol: hace falta un
 * corte más bajo. Solo donde hay tanto contraste como entre el papel al sol y la tinta.
 */
const SHADE_CUT = 0.2;
const SHADE_CONTRAST = 130;

// ---------- Imagen ----------

/** La foto a la mitad: cada píxel es el promedio de cuatro. */
function half(src, w, h) {
  const W = w >> 1;
  const H = h >> 1;
  const out = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    let i = 2 * y * w;
    let j = i + w;
    const o = y * W;
    for (let x = 0; x < W; x++, i += 2, j += 2) out[o + x] = (src[i] + src[i + 1] + src[j] + src[j + 1] + 2) >> 2;
  }
  return { data: out, w: W, h: H };
}

/** Valor en un punto cualquiera, mezclando los cuatro píxeles de alrededor. */
function sample(img, x, y) {
  const { data, w, h } = img;
  let fx = x - 0.5;
  let fy = y - 0.5;
  if (fx < 0) fx = 0;
  else if (fx > w - 1.001) fx = w - 1.001;
  if (fy < 0) fy = 0;
  else if (fy > h - 1.001) fy = h - 1.001;
  const x0 = fx | 0;
  const y0 = fy | 0;
  const ax = fx - x0;
  const ay = fy - y0;
  const i = y0 * w + x0;
  return (data[i] * (1 - ax) + data[i + 1] * ax) * (1 - ay) + (data[i + w] * (1 - ax) + data[i + w + 1] * ax) * ay;
}

/**
 * Los cortes de cada cuadro de 8×8 píxeles: el mínimo y el máximo de los 5×5 cuadros de alrededor
 * y el punto entre los dos. Donde no hay contraste, 0 (nada es oscuro).
 */
function cutTiles(img) {
  const { data, w, h } = img;
  const tw = Math.ceil(w / TILE);
  const th = Math.ceil(h / TILE);
  let lo = new Uint8Array(tw * th).fill(255);
  let hi = new Uint8Array(tw * th);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    const t0 = ((y / TILE) | 0) * tw;
    for (let t = 0; t < tw; t++) {
      let a = lo[t0 + t];
      let b = hi[t0 + t];
      const end = Math.min(w, (t + 1) * TILE) + row;
      for (let i = row + t * TILE; i < end; i++) {
        const v = data[i];
        if (v < a) a = v;
        if (v > b) b = v;
      }
      lo[t0 + t] = a;
      hi[t0 + t] = b;
    }
  }
  const spread = (src, pick) => {
    const mid = new Uint8Array(tw * th);
    for (let y = 0; y < th; y++) {
      for (let x = 0; x < tw; x++) {
        let v = src[y * tw + x];
        for (let k = Math.max(0, x - 2); k <= Math.min(tw - 1, x + 2); k++) v = pick(v, src[y * tw + k]);
        mid[y * tw + x] = v;
      }
    }
    const out = new Uint8Array(tw * th);
    for (let y = 0; y < th; y++) {
      for (let x = 0; x < tw; x++) {
        let v = mid[y * tw + x];
        for (let k = Math.max(0, y - 2); k <= Math.min(th - 1, y + 2); k++) v = pick(v, mid[k * tw + x]);
        out[y * tw + x] = v;
      }
    }
    return out;
  };
  lo = spread(lo, Math.min);
  hi = spread(hi, Math.max);
  const cuts = [...CUTS.map((f) => [f, LIMITS.minContrast]), [SHADE_CUT, SHADE_CONTRAST]].map(([f, least]) => {
    const out = new Uint8Array(tw * th);
    for (let i = 0; i < out.length; i++) {
      const range = hi[i] - lo[i];
      out[i] = range < least ? 0 : Math.round(lo[i] + range * f);
    }
    return out;
  });
  return { tw, cuts, hi };
}

/**
 * Las manchas oscuras de una imagen, de una pasada: cada fila son tramos, y los que se tocan con la
 * fila de arriba son la misma mancha. Las terminadas se entregan a [found] con sus sumas (para su
 * centro y su elipse) y su sitio se vuelve a usar, así que la memoria no crece con la foto.
 */
function darkBlobs(img, cut, tw, minArea, maxArea, found) {
  const { data, w, h } = img;
  const cap = w + 4;
  let pStart = new Int32Array(cap);
  let pEnd = new Int32Array(cap);
  let pLab = new Int32Array(cap);
  let cStart = new Int32Array(cap);
  let cEnd = new Int32Array(cap);
  let cLab = new Int32Array(cap);
  let pn = 0;
  const ids = 2 * cap;
  const parent = new Int32Array(ids);
  const n = new Float64Array(ids);
  const sx = new Float64Array(ids);
  const sy = new Float64Array(ids);
  const sxx = new Float64Array(ids);
  const syy = new Float64Array(ids);
  const sxy = new Float64Array(ids);
  const last = new Int32Array(ids);
  const top = new Int32Array(ids);
  const free = new Int32Array(ids);
  let nf = ids;
  for (let i = 0; i < ids; i++) free[i] = i;
  const merged = new Int32Array(ids);
  const find = (i) => {
    while (parent[i] !== i) i = parent[i];
    return i;
  };
  for (let y = 0; y <= h; y++) {
    let cn = 0;
    if (y < h) {
      const row = y * w;
      const t0 = ((y / TILE) | 0) * tw;
      let open = false;
      for (let t = 0; t < tw; t++) {
        const c = cut[t0 + t];
        const x0 = t * TILE;
        const x1 = Math.min(w, x0 + TILE);
        if (c === 0) {
          if (open) {
            cEnd[cn++] = x0;
            open = false;
          }
          continue;
        }
        for (let x = x0; x < x1; x++) {
          if (data[row + x] < c) {
            if (!open) {
              cStart[cn] = x;
              open = true;
            }
          } else if (open) {
            cEnd[cn++] = x;
            open = false;
          }
        }
      }
      if (open) cEnd[cn++] = w;
    }
    let nm = 0;
    let p = 0;
    for (let c = 0; c < cn; c++) {
      const a = cStart[c];
      const b = cEnd[c];
      while (p < pn && pEnd[p] <= a) p++;
      let lab = -1;
      for (let q = p; q < pn && pStart[q] < b; q++) {
        const r = find(pLab[q]);
        if (lab < 0) lab = r;
        else if (r !== lab) {
          parent[r] = lab;
          n[lab] += n[r];
          sx[lab] += sx[r];
          sy[lab] += sy[r];
          sxx[lab] += sxx[r];
          syy[lab] += syy[r];
          sxy[lab] += sxy[r];
          if (top[r] < top[lab]) top[lab] = top[r];
          merged[nm++] = r;
        }
      }
      if (lab < 0) {
        lab = free[--nf];
        parent[lab] = lab;
        n[lab] = sx[lab] = sy[lab] = sxx[lab] = syy[lab] = sxy[lab] = 0;
        top[lab] = y;
      }
      cLab[c] = lab;
      // Sumas de un tramo de píxeles seguidos [a, b), con la fila contada desde el comienzo de la mancha.
      const len = b - a;
      const s1 = ((a + b - 1) * len) / 2;
      const s2 = ((b - 1) * b * (2 * b - 1) - (a - 1) * a * (2 * a - 1)) / 6;
      n[lab] += len;
      sx[lab] += s1;
      sxx[lab] += s2;
      sy[lab] += y * len;
      syy[lab] += y * y * len;
      sxy[lab] += y * s1;
      last[lab] = y;
    }
    for (let c = 0; c < cn; c++) {
      const r = find(cLab[c]);
      cLab[c] = r;
      last[r] = y;
    }
    for (let q = 0; q < pn; q++) {
      const r = find(pLab[q]);
      if (last[r] === y || last[r] < 0) continue;
      last[r] = -1;
      if (n[r] >= minArea && n[r] <= maxArea) found(n[r], sx[r], sy[r], sxx[r], syy[r], sxy[r]);
      merged[nm++] = r;
    }
    for (let i = 0; i < nm; i++) free[nf++] = merged[i];
    [pStart, cStart] = [cStart, pStart];
    [pEnd, cEnd] = [cEnd, pEnd];
    [pLab, cLab] = [cLab, pLab];
    pn = cn;
  }
}

// ---------- Del círculo central a una elipse ----------

/** La elipse (semiejes y giro) de unas varianzas, o null si no lo es. */
function axes(vxx, vyy, vxy) {
  const mean = (vxx + vyy) / 2;
  const diff = Math.hypot((vxx - vyy) / 2, vxy);
  const l1 = mean + diff;
  const l2 = mean - diff;
  if (!(l2 > 0)) return null;
  return { a: 2 * Math.sqrt(l1), b: 2 * Math.sqrt(l2), angle: 0.5 * Math.atan2(2 * vxy, vxx - vyy) };
}

const RAY_COS = Array.from({ length: 16 }, (_, i) => Math.cos((i * TAU) / 16));
const RAY_SIN = Array.from({ length: 16 }, (_, i) => Math.sin((i * TAU) / 16));
const ringLight = new Float64Array(16);

/**
 * Prueba rápida de una mancha: ¿tiene alrededor un anillo claro entero? Descarta casi todo lo que
 * no es un blanco. Da los niveles de negro y de blanco, o null.
 */
function whiteRing(img, e, at) {
  const { cx, cy, a, b, angle } = e;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const reach = at * a + 1;
  if (cx - reach < 0 || cy - reach < 0 || cx + reach >= img.w || cy + reach >= img.h) return null;
  let dark = 0;
  for (let i = 0; i < 16; i += 4) {
    const u = 0.4 * a * RAY_COS[i];
    const v = 0.4 * b * RAY_SIN[i];
    dark += img.data[((cy + u * s + v * c) | 0) * img.w + ((cx + u * c - v * s) | 0)];
  }
  dark /= 4;
  let min = 255;
  let max = 0;
  let sum = 0;
  for (let i = 0; i < 16; i++) {
    const u = at * a * RAY_COS[i];
    const v = at * b * RAY_SIN[i];
    const value = sample(img, cx + u * c - v * s, cy + u * s + v * c);
    ringLight[i] = value;
    if (value < min) min = value;
    if (value > max) max = value;
    sum += value;
  }
  const white = sum / 16;
  if (white - dark < LIMITS.minContrast * 0.6) return null;
  // Una sombra deja un lado al sol y otro oscuro: al dar la vuelta, la luz cambia dos veces y no más.
  const middle = (min + max) / 2;
  let changes = 0;
  for (let i = 0; i < 16; i++) if (ringLight[i] > middle !== ringLight[(i + 1) % 16] > middle) changes++;
  const uneven = max > 1.2 * min && changes === 2;
  if (min - dark >= 0.42 * (white - dark)) return { dark, white, uneven };
  // Con una sombra dura el lado oscuro del papel sigue siendo mucho más claro que la tinta.
  return uneven && min - dark > 18 && min > 1.4 * dark ? { dark, white, uneven, harsh: true } : null;
}

/** El más claro ([flip] 0) o el más oscuro (255) de los píxeles hasta [R] a cada lado, en un cuadro. */
function spreadLight(src, w, h, R, flip) {
  const mid = new Uint8Array(w * h);
  const out = new Uint8Array(w * h);
  const line = new Uint8Array(Math.max(w, h));
  const queue = new Int32Array(line.length);
  // Cola de candidatos en orden: cada píxel entra y sale una vez.
  const run = (from, to, base, step, len) => {
    for (let i = 0; i < len; i++) line[i] = from[base + i * step] ^ flip;
    let head = 0;
    let tail = 0;
    for (let i = 0; i < len + R; i++) {
      if (i < len) {
        while (tail > head && line[queue[tail - 1]] <= line[i]) tail--;
        queue[tail++] = i;
      }
      const c = i - R;
      if (c < 0) continue;
      while (queue[head] < c - R) head++;
      to[base + c * step] = line[queue[head]] ^ flip;
    }
  };
  for (let y = 0; y < h; y++) run(src, mid, y * w, 1, w);
  for (let x = 0; x < w; x++) run(mid, out, x, w, h);
  return out;
}

/**
 * El pedazo de foto alrededor de un blanco con la luz pareja: cada píxel se compara con el papel más
 * claro que tiene cerca (se quita lo oscuro más angosto que [r], que es la tinta, y queda solo la luz
 * con sus sombras). Así una sombra que cruza el blanco no cambia lo leído.
 */
function evenLight(img, cx, cy, reach, r) {
  const x0 = Math.max(0, Math.floor(cx - reach));
  const y0 = Math.max(0, Math.floor(cy - reach));
  const w = Math.min(img.w, Math.ceil(cx + reach)) - x0;
  const h = Math.min(img.h, Math.ceil(cy + reach)) - y0;
  if (w < 12 || h < 12) return null;
  const src = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) src.set(img.data.subarray((y0 + y) * img.w + x0, (y0 + y) * img.w + x0 + w), y * w);
  const R = Math.max(2, Math.round(r));
  const light = spreadLight(spreadLight(src, w, h, R, 0), w, h, R, 255);
  const data = new Uint8Array(w * h);
  for (let i = 0; i < data.length; i++) data[i] = Math.min(255, Math.round((200 * src[i]) / Math.max(1, light[i])));
  return { data, w, h, x0, y0, src, light };
}

// ---------- Sombras ----------

/**
 * Una sombra que cruza el blanco, buscada en la luz de [patch]: una línea con un lado al sol y otro más
 * oscuro. Da [ángulo hacia la sombra, distancia al centro, penumbra, luz que queda en la sombra], o null si la luz
 * no se parece a eso.
 */
function findShadow({ light, w, h }, cx, cy, r) {
  const step = Math.max(1, Math.round((r * 1.77) / 24));
  const xs = [];
  const ys = [];
  const vs = [];
  let sum = 0;
  let sum2 = 0;
  for (let y = Math.max(0, Math.floor(cy - r)); y < Math.min(h, cy + r); y += step) {
    for (let x = Math.max(0, Math.floor(cx - r)); x < Math.min(w, cx + r); x += step) {
      const dx = x + 0.5 - cx;
      const dy = y + 0.5 - cy;
      if (dx * dx + dy * dy > r * r) continue;
      const v = light[y * w + x];
      xs.push(dx);
      ys.push(dy);
      vs.push(v);
      sum += v;
      sum2 += v * v;
    }
  }
  const n = vs.length;
  const total = sum2 - (sum * sum) / n;
  if (n < 30 || Math.sqrt(total / n) < 0.05 * (sum / n)) return null;
  const BINS = 24;
  let best = null;
  const count = new Float64Array(BINS);
  const add = new Float64Array(BINS);
  for (let k = 0; k < 16; k++) {
    const t = (k * Math.PI) / 16;
    const c = Math.cos(t);
    const s = Math.sin(t);
    count.fill(0);
    add.fill(0);
    for (let i = 0; i < n; i++) {
      const b = Math.min(BINS - 1, (((xs[i] * c + ys[i] * s) / r + 1) * 0.5 * BINS) | 0);
      count[b]++;
      add[b] += vs[i];
    }
    let n0 = 0;
    let s0 = 0;
    for (let b = 1; b < BINS; b++) {
      n0 += count[b - 1];
      s0 += add[b - 1];
      if (n0 < 0.04 * n || n - n0 < 0.04 * n) continue;
      const between = (s0 * s0) / n0 + ((sum - s0) * (sum - s0)) / (n - n0) - (sum * sum) / n;
      if (best && between <= best.between) continue;
      best = { between, t, d: ((2 * b) / BINS - 1) * r, before: s0 / n0, after: (sum - s0) / (n - n0) };
    }
  }
  if (!best || best.between < 0.7 * total) return null;
  const flipped = best.before < best.after;
  const ratio = Math.min(best.before, best.after) / Math.max(best.before, best.after);
  if (ratio > 0.88 || ratio < 0.12) return null;
  return [flipped ? best.t + Math.PI : best.t, flipped ? -best.d : best.d, 1, ratio];
}

/** Afina la sombra para que [value] ≈ escala · [plain] · sombra (Levenberg-Marquardt). */
function adjustShadow(n, dx, dy, value, plain, start, rounds) {
  const run = (q, res) => {
    let a = 0;
    let b = 0;
    const c = Math.cos(q[0]);
    const s = Math.sin(q[0]);
    for (let i = 0; i < n; i++) {
      const m = plain[i] * (1 - (1 - q[3]) * edge((dx[i] * c + dy[i] * s - q[1]) / q[2]));
      res[i] = m;
      a += m * value[i];
      b += m * m;
    }
    const k = a / b;
    let sum = 0;
    for (let i = 0; i < n; i++) {
      res[i] = value[i] - k * res[i];
      sum += res[i] * res[i];
    }
    return sum;
  };
  let q = [...start];
  let res = new Float64Array(n);
  let sum = run(q, res);
  const trial = new Float64Array(n);
  const J = q.map(() => new Float64Array(n));
  const steps = [0.01, 0.05, 0.05, 0.01];
  const A = new Float64Array(16);
  const d = new Float64Array(4);
  let lambda = 1e-3;
  for (let round = 0; round < rounds; round++) {
    for (let k = 0; k < 4; k++) {
      const moved = [...q];
      moved[k] += steps[k];
      run(moved, trial);
      for (let i = 0; i < n; i++) J[k][i] = (trial[i] - res[i]) / steps[k];
    }
    let better = false;
    for (let attempt = 0; attempt < 5 && !better; attempt++) {
      for (let a = 0; a < 4; a++) {
        let g = 0;
        for (let i = 0; i < n; i++) g -= J[a][i] * res[i];
        d[a] = g;
        for (let b = 0; b <= a; b++) {
          let v = 0;
          for (let i = 0; i < n; i++) v += J[a][i] * J[b][i];
          A[a * 4 + b] = a === b ? v * (1 + lambda) + 1e-9 : v;
        }
      }
      if (solve(A, d, 4)) {
        const next = [q[0] + d[0], q[1] + d[1], Math.min(Math.max(q[2] + d[2], 0.3), 12), Math.min(Math.max(q[3] + d[3], 0.08), 1)];
        const s = run(next, trial);
        if (s < sum) {
          better = s < sum * 0.9999;
          q = next;
          sum = s;
          [res] = [Float64Array.from(trial)];
          lambda /= 5;
          if (!better) return q;
        }
      }
      if (!better) lambda *= 6;
    }
    if (!better) break;
  }
  return q;
}

/**
 * Lee un blanco que cruza una sombra: la busca en la luz del pedazo, la quita y lee. Con lo leído se sabe
 * qué es tinta y qué es papel, así que la sombra se afina con la foto misma y se lee otra vez.
 */
function readShaded(patch, e) {
  const { src, light, w, h, x0, y0 } = patch;
  const cx = e.cx - x0;
  const cy = e.cy - y0;
  const r = 3.4 * e.a;
  const found = findShadow(patch, cx, cy, r);
  if (!found) return null;
  // Los píxeles del blanco, no más de mil.
  const step = Math.max(1, Math.round((r * 1.77) / 32));
  const at = { n: 0, x: [], y: [] };
  const dx = [];
  const dy = [];
  const lit = [];
  const raw = [];
  for (let y = 0; y < h; y += step) {
    for (let x = 0; x < w; x += step) {
      const u = x + 0.5 - cx;
      const v = y + 0.5 - cy;
      if (u * u + v * v > r * r) continue;
      at.x.push(x + 0.5);
      at.y.push(y + 0.5);
      dx.push(u);
      dy.push(v);
      lit.push(light[y * w + x]);
      raw.push(src[y * w + x]);
    }
  }
  at.n = dx.length;
  const black = new Float64Array(at.n);
  let q = adjustShadow(at.n, dx, dy, lit, new Float64Array(at.n).fill(1), found, 6);
  let best = null;
  for (let pass = 0; pass < 3; pass++) {
    const clear = { w, h, x0, y0, data: new Uint8Array(w * h) };
    let top = 0;
    for (let i = 0; i < at.n; i++) top = Math.max(top, lit[i]);
    const c = Math.cos(q[0]);
    const s = Math.sin(q[0]);
    for (let y = 0, i = 0; y < h; y++) {
      for (let x = 0; x < w; x++, i++) {
        const left = 1 - (1 - q[3]) * edge(((x + 0.5 - cx) * c + (y + 0.5 - cy) * s - q[1]) / q[2]);
        clear.data[i] = Math.min(255, Math.round((210 * src[i]) / (top * left)));
      }
    }
    const reading = readPatch(clear, e);
    if (!reading?.p) break;
    if (!best || !reading.reason || reading.fit > best.reading.fit) best = { reading, patch: clear };
    if (!reading.reason || reading.fit < 0.6) break;
    draw(reading.p, reading.bits, at, black, false);
    const ink = Math.min(0.97, reading.contrast / 210);
    const plain = Float64Array.from(black, (k) => 1 - ink * k);
    q = adjustShadow(at.n, dx, dy, raw, plain, q, 8);
  }
  return best;
}

/**
 * Afina la elipse del círculo central con los grises del borde: cada píxel pesa lo oscuro que es, así
 * que el área y el centro salen a fracciones de píxel aunque el blanco esté borroso. El desenfoque
 * agranda las varianzas pero no el área: comparando los dos sale cuánto desenfoque hay.
 */
function refineDot(img, e, levels) {
  let { cx, cy, a, b, angle } = e;
  const { data, w } = img;
  let blur = 0.6;
  for (let pass = 0; pass < 3; pass++) {
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    const lim = 1.5;
    // Con círculos pequeños el borde borroso ocupa más: el corte se separa un poco.
    const la = lim * a + 0.35;
    const lb = lim * b + 0.35;
    const R = Math.ceil(la) + 1;
    let m = 0;
    let mx = 0;
    let my = 0;
    let mxx = 0;
    let myy = 0;
    let mxy = 0;
    const span = levels.white - levels.dark;
    const x0 = Math.max(0, Math.floor(cx - R));
    const x1 = Math.min(img.w - 1, Math.ceil(cx + R));
    const y0 = Math.max(0, Math.floor(cy - R));
    const y1 = Math.min(img.h - 1, Math.ceil(cy + R));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const dx = x + 0.5 - cx;
        const dy = y + 0.5 - cy;
        const u = (dx * c + dy * s) / la;
        const v = (-dx * s + dy * c) / lb;
        if (u * u + v * v > 1) continue;
        let k = (levels.white - data[y * w + x]) / span;
        if (k <= 0.06) continue;
        // Una marca clara en el centro (algunos blancos la traen) cuenta como negro.
        if (k > 1 || (u * u + v * v) * lim * lim < 0.12) k = 1;
        m += k;
        mx += k * dx;
        my += k * dy;
        mxx += k * dx * dx;
        myy += k * dy * dy;
        mxy += k * dx * dy;
      }
    }
    if (m < 8) return null;
    mx /= m;
    my /= m;
    const el = axes(mxx / m - mx * mx, myy / m - my * my, mxy / m - mx * my);
    if (!el) return null;
    // Varianzas = semieje²/4 + desenfoque²; semieje × semieje = área/π.
    const l1 = (el.a * el.a) / 4;
    const l2 = (el.b * el.b) / 4;
    const p = (m / Math.PI) ** 2 / 16;
    const mid = (l1 + l2) / 2;
    const root = mid * mid - l1 * l2 + p;
    let v = mid - Math.sqrt(Math.max(0, root));
    v = Math.min(Math.max(v, 0.09), 0.8 * l2);
    a = 2 * Math.sqrt(l1 - v);
    b = 2 * Math.sqrt(l2 - v);
    // El área manda: es lo más estable.
    const fix = Math.sqrt(m / Math.PI / (a * b));
    if (!(fix > 0.7 && fix < 1.4)) return null;
    a *= fix;
    b *= fix;
    angle = el.angle;
    blur = Math.sqrt(v);
    if (Math.hypot(mx, my) > a) return null;
    cx += mx;
    cy += my;
  }
  if (b / a < LIMITS.minAxisRatio * 0.92) return null;
  return { cx, cy, a, b, angle, blur };
}

// ---------- El anillo ----------

const RING_RAYS = 60;
/**
 * A qué distancias se mira, en radios del círculo que se ve: las primeras caen dentro del código en todos los dibujos
 * conocidos. En los blancos pequeños con mucho sol el papel se come la orilla del círculo, que se ve más chico, y
 * el anillo queda más lejos: ahí caen las segundas.
 */
const RING_AT = [[2.6, 2.75, 2.9], [2.95, 3.1, 3.25]];

/**
 * Primera lectura del anillo, rápida: 60 rayos en cada una de las distancias de [RING_AT]. Busca el giro en el que
 * los 12 sectores quedan más parejos por dentro.
 */
function quickRing(img, dot, levels) {
  let best = null;
  for (const at of RING_AT) {
    const ring = ringBits(img, dot, levels, at);
    if (ring && (!best || ring.even > best.even)) best = ring;
  }
  return best;
}

function ringBits(img, dot, levels, distances) {
  const c = Math.cos(dot.angle);
  const s = Math.sin(dot.angle);
  const reach = (distances[2] + 0.05) * dot.a + 1;
  if (dot.cx - reach < 0 || dot.cy - reach < 0 || dot.cx + reach >= img.w || dot.cy + reach >= img.h) return null;
  const span = levels.white - levels.dark;
  const v = new Float64Array(RING_RAYS);
  let sum = 0;
  for (let i = 0; i < RING_RAYS; i++) {
    const t = ((i + 0.5) * TAU) / RING_RAYS;
    // En el papel los ángulos van en sentido antihorario; en la foto la y crece hacia abajo.
    const u = Math.cos(t);
    const q = Math.sin(t);
    const at = (r) => {
      const x = r * dot.a * u;
      const y = -r * dot.b * q;
      return sample(img, dot.cx + x * c - y * s, dot.cy + x * s + y * c);
    };
    let value = 0;
    for (const r of distances) value += at(r);
    // Cada rayo se compara con el papel de su propio lado: la luz puede cambiar de uno a otro.
    v[i] = (value / distances.length - levels.dark) / Math.max(at(1.5) - levels.dark, 0.3 * span);
    sum += v[i];
  }
  const mean = sum / RING_RAYS;
  let total = 0;
  for (let i = 0; i < RING_RAYS; i++) total += (v[i] - mean) ** 2;
  if (total / RING_RAYS < 0.02) return null;
  const per = RING_RAYS / SECTORS;
  let best = null;
  for (let shift = 0; shift < per; shift++) {
    let inside = 0;
    const means = [];
    for (let k = 0; k < SECTORS; k++) {
      let m = 0;
      for (let j = 0; j < per; j++) m += v[(k * per + j + shift) % RING_RAYS];
      m /= per;
      means.push(m);
      for (let j = 0; j < per; j++) inside += (v[(k * per + j + shift) % RING_RAYS] - m) ** 2;
    }
    if (!best || inside < best.inside) best = { inside, shift, means };
  }
  const even = 1 - best.inside / total;
  if (even < LIMITS.minEven) return null;
  // El corte entre sectores negros y blancos: el salto más grande cerca del medio.
  const sorted = [...best.means].sort((x, y) => x - y);
  let cut = 0;
  let jump = 0;
  for (let i = 1; i < SECTORS; i++) {
    if (sorted[i] - sorted[i - 1] > jump) {
      jump = sorted[i] - sorted[i - 1];
      cut = (sorted[i] + sorted[i - 1]) / 2;
    }
  }
  if (jump < LIMITS.minJump || cut < 0.15 || cut > 0.9) return null;
  let bits = 0;
  best.means.forEach((m, k) => {
    if (m < cut) bits |= 1 << k;
  });
  return { bits, phase: (best.shift * TAU) / RING_RAYS, even };
}

// ---------- Dibujar el blanco y compararlo ----------

/** Un borde borroso: de 0 a 1 según a cuántos desenfoques queda del borde. En tabla, que es más rápido. */
const EDGE = Float64Array.from({ length: 386 }, (_, i) => 1 / (1 + Math.exp((-1.702 * (i - 192)) / 32)));
function edge(d) {
  if (d >= 6) return 1;
  if (d <= -6) return 0;
  const t = d * 32 + 192;
  const i = t | 0;
  return EDGE[i] + (EDGE[i + 1] - EDGE[i]) * (t - i);
}

/**
 * Parámetros del dibujo: centro (0, 1), cómo caen en la foto los ejes del papel (2 a 5: derecha y
 * arriba, por un radio del círculo central), dónde empieza el anillo (6), su ancho (7), el
 * desenfoque (8), la perspectiva (9 y 10: cuánto se achica hacia cada eje; 0 desde lejos), el halo de la
 * nitidez de la cámara (11, su fuerza, y 12, su ancho en píxeles) y cuánto se come el papel brillante del
 * borde de la tinta (13, en radios).
 * Esta función va de un punto de la foto al papel, en radios del círculo central.
 */
function toPaper(p) {
  const det = p[2] * p[5] - p[4] * p[3];
  return (x, y) => {
    const dx = x - p[0];
    const dy = y - p[1];
    const qx = (p[5] * dx - p[4] * dy) / det;
    const qy = (-p[3] * dx + p[2] * dy) / det;
    const k = 1 / (1 - p[9] * qx - p[10] * qy);
    return [qx * k, qy * k];
  };
}

/** De un punto del papel a la foto. */
function toPhoto(p, qx, qy) {
  const k = 1 / (1 + p[9] * qx + p[10] * qy);
  return [p[0] + (qx * p[2] + qy * p[4]) * k, p[1] + (qx * p[3] + qy * p[5]) * k];
}

/** Resuelve un sistema simétrico pequeño (Cholesky, en el sitio); false si no se puede. */
function solve(A, b, n) {
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let sum = A[i * n + j];
      for (let k = 0; k < j; k++) sum -= A[i * n + k] * A[j * n + k];
      if (i === j) {
        if (!(sum > 1e-12)) return false;
        A[i * n + i] = Math.sqrt(sum);
      } else A[i * n + j] = sum / A[j * n + j];
    }
  }
  for (let i = 0; i < n; i++) {
    let sum = b[i];
    for (let k = 0; k < i; k++) sum -= A[i * n + k] * b[k];
    b[i] = sum / A[i * n + i];
  }
  for (let i = n - 1; i >= 0; i--) {
    let sum = b[i];
    for (let k = i + 1; k < n; k++) sum -= A[k * n + i] * b[k];
    b[i] = sum / A[i * n + i];
  }
  return true;
}

let halo = new Float64Array(2048);

/**
 * Lo negro que es cada píxel de la muestra en el dibujo [p] (0 blanco, 1 negro). Con [dotOnly], solo el
 * círculo. La cámara afila la foto al guardarla: junto a la tinta el papel sale más claro (menos que 0) y
 * el borde de la tinta, más oscuro. Donde la foto ya está en el tope no se nota.
 */
function draw(p, bits, px, out, dotOnly) {
  drawPlain(p, p[8], bits, px, out, dotOnly);
  const h = p[11];
  if (!(h > 0)) return;
  if (halo.length < px.n) halo = new Float64Array(px.n);
  drawPlain(p, Math.hypot(p[8], p[12]), bits, px, halo, dotOnly);
  for (let i = 0; i < px.n; i++) {
    const v = (1 + h) * out[i] - h * halo[i];
    const seen = px.value ? px.value[i] : 128;
    out[i] = v < 0 && seen >= 253 ? 0 : v > 1 && seen <= 3 ? 1 : v;
  }
}

function drawPlain(p, blur, bits, px, out, dotOnly) {
  const det = p[2] * p[5] - p[4] * p[3];
  const i11 = p[5] / det;
  const i12 = -p[4] / det;
  const i21 = -p[3] / det;
  const i22 = p[2] / det;
  const inv = 1 / blur;
  const hx = p[9];
  const hy = p[10];
  const eaten = p[13] || 0;
  const { n, x, y } = px;
  for (let i = 0; i < n; i++) {
    const dx = x[i] - p[0];
    const dy = y[i] - p[1];
    let qx = i11 * dx + i12 * dy;
    let qy = i21 * dx + i22 * dy;
    const k = 1 / (1 - hx * qx - hy * qy);
    qx *= k;
    qy *= k;
    const r = Math.sqrt(qx * qx + qy * qy) + 1e-9;
    const ux = qx / r;
    const uy = qy / r;
    // Píxeles por unidad de radio, en ángulo recto con el borde (exacto en una elipse).
    const gx = ux * i11 + uy * i21;
    const gy = ux * i12 + uy * i22;
    const g = inv / Math.sqrt(gx * gx + gy * gy);
    let black = edge((1 - eaten - r) * g);
    if (!dotOnly && r > 1.2) {
      const wide = -eaten / r;
      const radial = edge((r - p[6] - eaten) * g) - edge((r - p[6] - p[7] + eaten) * g);
      if (radial > 1e-4) {
        const tx = uy * i11 - ux * i21;
        const ty = uy * i12 - ux * i22;
        const gt = (r * inv) / Math.sqrt(tx * tx + ty * ty);
        let t = Math.atan2(qy, qx);
        if (t < 0) t += TAU;
        const s = (t / STEP) | 0;
        const f = t - s * STEP;
        const here = (bits >> (s % SECTORS)) & 1;
        const before = (bits >> ((s + SECTORS - 1) % SECTORS)) & 1;
        const after = (bits >> ((s + 1) % SECTORS)) & 1;
        let a = here;
        if (before !== here) a += (before - here) * edge(((before - here) * wide - f) * gt);
        if (after !== here) a += (after - here) * edge((f - STEP + (after - here) * wide) * gt);
        black += radial * a;
      }
    }
    out[i] = black;
  }
}

/**
 * Ajusta la luz (un plano: el sol y las sombras suaves cambian de un lado a otro) y la tinta para que
 * el dibujo se parezca lo más posible a la foto. Da lo que sobra, y en [res] píxel por píxel.
 */
const LIGHT = 6;
const lightA = new Float64Array(LIGHT * LIGHT);
const lightB = new Float64Array(LIGHT);
function fitLight(px, black, res) {
  const { n, u, v, value } = px;
  lightA.fill(0);
  lightB.fill(0);
  const row = [1, 0, 0, 0, 0, 0];
  for (let i = 0; i < n; i++) {
    const k = black[i];
    row[1] = u[i];
    row[2] = v[i];
    row[3] = k;
    row[4] = k * u[i];
    row[5] = k * v[i];
    for (let a = 0; a < LIGHT; a++) {
      lightB[a] += row[a] * value[i];
      for (let b = 0; b <= a; b++) lightA[a * LIGHT + b] += row[a] * row[b];
    }
  }
  for (let a = 0; a < LIGHT; a++) lightA[a * LIGHT + a] += 1e-6 * n;
  if (!solve(lightA, lightB, LIGHT)) return Infinity;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const w = lightB[0] + lightB[1] * u[i] + lightB[2] * v[i];
    const k = lightB[3] + lightB[4] * u[i] + lightB[5] * v[i];
    const d = value[i] - w - k * black[i];
    res[i] = d;
    sum += d * d;
  }
  return sum;
}

/** Los píxeles del blanco (hasta [reach] radios del centro), saltando algunos si son demasiados. */
function gather(img, p, reach, limit, keep = null) {
  const hx = reach * Math.hypot(p[2], p[4]);
  const hy = reach * Math.hypot(p[3], p[5]);
  const x0 = Math.max(0, Math.floor(p[0] - hx));
  const x1 = Math.min(img.w - 1, Math.ceil(p[0] + hx));
  const y0 = Math.max(0, Math.floor(p[1] - hy));
  const y1 = Math.min(img.h - 1, Math.ceil(p[1] + hy));
  const area = Math.PI * hx * hy;
  const step = Math.max(1, Math.round(Math.sqrt(area / limit)));
  const paper = toPaper(p);
  const cap = (Math.ceil((x1 - x0 + 1) / step) + 1) * (Math.ceil((y1 - y0 + 1) / step) + 1);
  const scale = 1 / Math.max(hx, hy);
  const px = { n: 0, step, scale, x0: p[0], y0: p[1], x: new Float64Array(cap), y: new Float64Array(cap), u: new Float64Array(cap), v: new Float64Array(cap), value: new Float64Array(cap) };
  for (let y = y0; y <= y1; y += step) {
    for (let x = x0; x <= x1; x += step) {
      const [qx, qy] = paper(x + 0.5, y + 0.5);
      const r = Math.sqrt(qx * qx + qy * qy);
      // El centro no cuenta: algunos blancos traen una marca clara.
      if (r > reach || r < 0.25) continue;
      if (keep && !keep(qx, qy, r)) continue;
      const i = px.n++;
      px.x[i] = x + 0.5;
      px.y[i] = y + 0.5;
      px.u[i] = (x + 0.5 - p[0]) * scale;
      px.v[i] = (y + 0.5 - p[1]) * scale;
      px.value[i] = img.data[y * img.w + x];
    }
  }
  return px;
}

/**
 * Mueve el dibujo hasta que mejor calza con la foto (mínimos cuadrados, Levenberg-Marquardt).
 * [free] dice qué parámetros se mueven. Da {p, sum} con lo que sobra.
 */
function adjust(px, bits, start, free, { rounds = 12, dotOnly = false } = {}) {
  const n = px.n;
  const m = free.length;
  let p = Float64Array.from(start);
  let black = new Float64Array(n);
  let res = new Float64Array(n);
  const trial = new Float64Array(n);
  const J = free.map(() => new Float64Array(n));
  draw(p, bits, px, black, dotOnly);
  let sum = fitLight(px, black, res);
  const size = Math.sqrt(Math.abs(p[2] * p[5] - p[3] * p[4]));
  const steps = [0.02, 0.02, 0.02, 0.02, 0.02, 0.02, 0.02 / size, 0.02 / size, 0.02, 0.002, 0.002, 0.02, 0.05, 0.02 / size];
  let lambda = 1e-3;
  const A = new Float64Array(m * m);
  const B = new Float64Array(m * m);
  const g = new Float64Array(m);
  const d = new Float64Array(m);
  const tmp = new Float64Array(n);
  for (let round = 0; round < rounds; round++) {
    for (let k = 0; k < m; k++) {
      const q = Float64Array.from(p);
      q[free[k]] += steps[free[k]];
      draw(q, bits, px, tmp, dotOnly);
      fitLight(px, tmp, trial);
      const jk = J[k];
      const f = 1 / steps[free[k]];
      for (let i = 0; i < n; i++) jk[i] = (trial[i] - res[i]) * f;
    }
    for (let a = 0; a < m; a++) {
      let s = 0;
      for (let i = 0; i < n; i++) s += J[a][i] * res[i];
      g[a] = -s;
      for (let b = 0; b <= a; b++) {
        s = 0;
        for (let i = 0; i < n; i++) s += J[a][i] * J[b][i];
        A[a * m + b] = s;
      }
    }
    let better = false;
    for (let attempt = 0; attempt < 6; attempt++) {
      B.set(A);
      d.set(g);
      for (let a = 0; a < m; a++) B[a * m + a] = A[a * m + a] * (1 + lambda) + 1e-9;
      if (solve(B, d, m)) {
        const q = Float64Array.from(p);
        for (let k = 0; k < m; k++) q[free[k]] += d[k];
        q[8] = Math.min(Math.max(q[8], 0.3), size);
        q[6] = Math.min(Math.max(q[6], 1.4), 3.2);
        q[7] = Math.min(Math.max(q[7], 0.4), 1.8);
        q[9] = Math.min(Math.max(q[9], -0.08), 0.08);
        q[10] = Math.min(Math.max(q[10], -0.08), 0.08);
        if (q[11] > 0) {
          q[11] = Math.min(Math.max(q[11], 0.01), LIMITS.maxHalo);
          q[12] = Math.min(Math.max(q[12], 0.6), Math.max(2, 0.45 * size));
          q[13] = Math.min(Math.max(q[13], -0.15), 0.15);
        } else if (q[13]) q[13] = Math.min(Math.max(q[13], -0.12), 0.3);
        draw(q, bits, px, tmp, dotOnly);
        const s = fitLight(px, tmp, trial);
        if (s < sum) {
          const gain = (sum - s) / sum;
          p = q;
          sum = s;
          [black, res] = [Float64Array.from(tmp), Float64Array.from(trial)];
          lambda = Math.max(1e-7, lambda / 5);
          better = gain > 1e-4;
          break;
        }
      }
      lambda *= 6;
    }
    if (!better) break;
  }
  draw(p, bits, px, black, dotOnly);
  sum = fitLight(px, black, res);
  return { p, sum, res, light: Float64Array.from(lightB) };
}

/** Cuánto varían los píxeles si no hubiera dibujo, solo la luz: con esto se compara lo que sobra. */
function flatSum(px) {
  const zero = new Float64Array(px.n);
  return fitLight(px, zero, new Float64Array(px.n));
}

/**
 * Cuánta tinta tiene cada sector por separado, mirando a la vez los 12 (así el desenfoque de un
 * vecino no engaña): 0 es blanco y 1 es tan negro como el círculo central.
 */
function sectorInk(px, p) {
  const n = px.n;
  const K = SECTORS + 4; // luz (3), círculo central y sectores
  const cols = [];
  const buf = () => new Float64Array(n);
  cols.push(new Float64Array(n).fill(1), px.u, px.v);
  const dot = buf();
  draw(p, 0, px, dot, false);
  cols.push(dot);
  for (let k = 0; k < SECTORS; k++) {
    const c = buf();
    draw(p, 1 << k, px, c, false);
    for (let i = 0; i < n; i++) c[i] -= dot[i];
    cols.push(c);
  }
  const A = new Float64Array(K * K);
  const b = new Float64Array(K);
  for (let r = 0; r < K; r++) {
    for (let c = 0; c <= r; c++) {
      let s = 0;
      for (let i = 0; i < n; i++) s += cols[r][i] * cols[c][i];
      A[r * K + c] = s;
    }
    let s = 0;
    for (let i = 0; i < n; i++) s += cols[r][i] * px.value[i];
    b[r] = s;
    A[r * K + r] += 1e-6 * n;
  }
  if (!solve(A, b, K)) return null;
  const ink = -b[3];
  if (!(ink > 0)) return null;
  return { ink, white: b[0], sectors: Array.from({ length: SECTORS }, (_, k) => -b[4 + k] / ink) };
}

/**
 * Lo que sobra si en vez del código hubiera un aro parejo todo alrededor (una tapa, un tanque, una
 * goma): el dibujo con sectores tiene que explicar la foto mucho mejor que eso.
 */
function plainRing(px, p) {
  const n = px.n;
  const dot = new Float64Array(n);
  const all = new Float64Array(n);
  draw(p, 0, px, dot, false);
  draw(p, FULL, px, all, false);
  const cols = [new Float64Array(n).fill(1), px.u, px.v, dot, all.map((v, i) => v - dot[i])];
  const K = cols.length;
  const A = new Float64Array(K * K);
  const b = new Float64Array(K);
  for (let r = 0; r < K; r++) {
    for (let c = 0; c <= r; c++) for (let i = 0; i < n; i++) A[r * K + c] += cols[r][i] * cols[c][i];
    for (let i = 0; i < n; i++) b[r] += cols[r][i] * px.value[i];
    A[r * K + r] += 1e-6 * n;
  }
  if (!solve(A, b, K)) return 0;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    let v = px.value[i];
    for (let k = 0; k < K; k++) v -= b[k] * cols[k][i];
    sum += v * v;
  }
  return sum;
}

/**
 * El ruido de la foto en este blanco (desviación, en grises): la diferencia entre lo que sobra en
 * píxeles vecinos. La mediana no se entera de los bordes mal dibujados, que son pocos.
 */
function noiseOf(px, res) {
  const d = [];
  for (let i = 1; i < px.n; i++) if (px.y[i] === px.y[i - 1] && px.x[i] - px.x[i - 1] === px.step) d.push(Math.abs(res[i] - res[i - 1]));
  d.sort((a, b) => a - b);
  return d.length ? d[d.length >> 1] / 0.954 : 0;
}

/**
 * El peor resto por zonas: el dibujo se parte en pedazos (más finos cuanto más grande sale el blanco) y se
 * mira cuánto se aparta la foto en cada uno. Algo que tapa un pedazo (una hoja, tierra, una sombra)
 * puede fingir otro código, pero casi siempre deja su zona más clara o más oscura que el resto del
 * papel o de la tinta. En partes de la tinta (0 = perfecto).
 */
function worstZone(px, p, res, ink, noise) {
  const paper = toPaper(p);
  // Píxeles de la muestra por radio del círculo central.
  const unit = Math.sqrt(Math.abs(p[2] * p[5] - p[4] * p[3])) / px.step;
  const fine = Math.min(3, Math.max(1, Math.round(unit / 4)));
  const A = SECTORS * fine;
  const bands = 2 + 2 * fine;
  const cells = A * bands;
  const sum = new Float64Array(cells);
  const n = new Float64Array(cells);
  for (let i = 0; i < px.n; i++) {
    const [qx, qy] = paper(px.x[i], px.y[i]);
    const r = Math.sqrt(qx * qx + qy * qy);
    let t = Math.atan2(qy, qx) / STEP;
    if (t < 0) t += SECTORS;
    let band;
    if (r < 1) band = 0;
    else if (r < p[6]) band = 1 + Math.floor(((r - 1) / (p[6] - 1)) * fine);
    else if (r < p[6] + p[7]) band = 1 + fine + Math.floor(((r - p[6]) / p[7]) * fine);
    // Pegado al borde de afuera; más lejos ya puede acabarse el papel.
    else if (r < p[6] + p[7] + 0.2) band = 1 + 2 * fine;
    else continue;
    // El círculo central es pequeño: sus pedazos son de 30°.
    const a = band ? Math.floor(t * fine) % A : (Math.floor(t) % SECTORS) * fine;
    const z = band * A + a;
    sum[z] += res[i];
    n[z]++;
  }
  let worst = 0;
  for (let z = 0; z < cells; z++) {
    if (n[z] < 3) continue;
    // Con pocos píxeles el ruido también mueve el promedio: se descuenta.
    worst = Math.max(worst, (Math.abs(sum[z]) / n[z] - (3 * noise) / Math.sqrt(n[z])) / ink);
  }
  return worst;
}

/**
 * Dónde empieza el anillo y cuánto mide de ancho, para arrancar el ajuste: los dos dibujos publicados, y el de Metashape
 * como se ve con la orilla poco y muy comida por el sol.
 */
const STARTS = [[2, 1], [2.5, 1], [2.45, 1.22], [2.85, 1.18]];

/** Lee el blanco alrededor de un círculo central ya medido. Da la lectura, o {reason} si no convence. */
function readTarget(img, dot, levels, quick) {
  const c = Math.cos(dot.angle);
  const s = Math.sin(dot.angle);
  // Los ejes del papel en la foto: con el giro de la primera lectura.
  const cp = Math.cos(quick.phase);
  const sp = Math.sin(quick.phase);
  const ex = [dot.a * c, dot.a * s];
  const ey = [dot.b * s, -dot.b * c];
  const axis = [ex[0] * cp + ey[0] * sp, ex[1] * cp + ey[1] * sp, -ex[0] * sp + ey[0] * cp, -ex[1] * sp + ey[1] * cp];
  const bits = quick.bits;
  const px = gather(img, [dot.cx, dot.cy, ...axis, 2, 1, 1, 0, 0, 0], 3.05, 500);
  if (px.n < 60) return { reason: "borde" };
  const flat = flatSum(px);
  let best = null;
  // Los radios del anillo no son iguales en todos los blancos: se prueban los dos conocidos y se afina.
  // Una vuelta basta para descartar casi todo lo que no es un blanco, que es donde se va el tiempo.
  for (const [ring, width] of STARTS) {
    const start = [dot.cx, dot.cy, ...axis, ring, width, Math.max(0.5, dot.blur), 0, 0, 0];
    if (1 - adjust(px, bits, start, [], { rounds: 0 }).sum / flat < LIMITS.minStart) continue;
    const fit = adjust(px, bits, start, [6, 8], { rounds: 1 });
    if (!best || fit.sum < best.sum) best = fit;
  }
  if (!best || 1 - best.sum / flat < LIMITS.minFirst) return { reason: "forma" };
  best = { px, fit: adjust(px, bits, best.p, [6, 8], { rounds: 2 }) };
  let reading = settle(img, best, bits);
  // Si se parece mucho pero no pasa, se intenta otra vez contando con lo que hace la cámara. En los
  // pequeños casi no se nota y solo daría más formas de equivocarse.
  const retry = (options) => {
    const p = Float64Array.from({ length: 15 }, (_, k) => reading.p[k] ?? 0);
    if (options.camera) {
      p[7] = 1;
      p[11] = 0.2;
      p[12] = 1.5;
    }
    const again = settle(img, { px, fit: { p, light: best.fit.light } }, reading.bits, options);
    if (again.p && (!again.reason || again.fit > reading.fit)) reading = again;
  };
  // Con las medidas exactas de Metashape. Si calza casi igual que con el anillo suelto, es ese dibujo.
  if (reading.p && reading.fit > 0.88 && reading.target !== null) {
    const exact = settle(img, { px, fit: { p: asMetashape(reading.p), light: best.fit.light } }, reading.bits, { exact: true, perspective: reading.size >= 14 });
    const close = exact.fit > reading.fit - LIMITS.exact.worse;
    if (exact.p && close && (reading.reason ? !exact.reason || exact.fit > reading.fit : !exact.reason && exact.fit > reading.fit - 0.003)) reading = exact;
  }
  const close = () => !reading.exact && reading.reason && reading.p && reading.fit > 0.9 && reading.target !== null;
  if (close() && reading.size >= 9) retry({ perspective: true });
  if (close() && reading.size >= LIMITS.minCamera) retry({ camera: true, perspective: reading.size >= 14 });
  return reading;
}

/**
 * El dibujo de Metashape que se vería como [p]. Lo que se ve de la tinta es más chico que lo impreso: con sol el papel
 * se come la orilla, y la curva con que la cámara aclara los grises hace lo mismo con el borde borroso. En los dos
 * casos el círculo se achica, el hueco hasta el anillo crece y el anillo adelgaza, todo a la vez y en lo mismo: se
 * ajusta un solo número, lo comido, en vez de dejar sueltas las medidas del anillo.
 */
function asMetashape(p) {
  const q = new Float64Array(14);
  q.set(p.subarray(0, 11));
  const eaten = Math.min(Math.max((p[6] - METASHAPE[0]) / (1 + p[6]), 0.01), 0.25);
  for (const k of [2, 3, 4, 5]) q[k] /= 1 - eaten;
  q[6] = METASHAPE[0];
  q[7] = METASHAPE[1] - METASHAPE[0];
  q[13] = eaten;
  return q;
}

/**
 * Afina el dibujo del todo, decidiendo otra vez los sectores en cada vuelta, y lo juzga. Con [perspective], el
 * lado de allá puede salir más chico; con [camera], se cuenta con el halo de la nitidez, con que el sol se come el
 * borde de la tinta y con que el círculo puede traer una marca clara en el medio.
 */
function settle(img, start, bits, { perspective = false, camera = false, exact = false } = {}) {
  let { px, fit } = start;
  let { p } = fit;
  let ink;
  for (let pass = 0; pass < 3; pass++) {
    const out = p[6] + p[7];
    if (outside(img, p, out + 0.05)) return { reason: "borde" };
    // Por fuera del anillo solo cuentan los lados con papel blanco: el blanco puede estar recortado
    // justo. En los otros lados no se mira ni el borde, que ya mezcla lo de afuera.
    const margin = whiteMargin(img, p, bits, px, fit.light);
    const tight = out - (1.2 * p[8]) / Math.sqrt(Math.abs(p[2] * p[5] - p[3] * p[4]));
    const cut = margin.filter(Boolean).length < 4;
    px = gather(img, p, out + 0.3, 1400, (qx, qy, r) => {
      if (camera && r < 0.45) return false;
      if (r <= tight) return true;
      let t = Math.atan2(qy, qx);
      if (t < 0) t += TAU;
      return margin[((t / STEP) | 0) % SECTORS];
    });
    // Recortado justo no se ve dónde acaba el anillo: en los dibujos conocidos mide un radio de ancho.
    if (cut && !exact) p[7] = 1;
    const free = [0, 1, 2, 3, 4, 5, 8];
    if (!exact) free.push(6);
    if (exact) free.push(13);
    else if (camera) free.push(11, 12, 13);
    else if (!cut) free.push(7);
    if (perspective) free.push(9, 10);
    fit = adjust(px, bits, p, free, { rounds: pass ? 8 : 5 });
    p = fit.p;
    // Si a estas alturas no se parece, no vale la pena seguir.
    if (!(1 - fit.sum / flatSum(px) > 0.85)) return { reason: "forma" };
    ink = sectorInk(px, p);
    if (!ink) return { reason: "forma" };
    let next = 0;
    ink.sectors.forEach((v, k) => {
      if (v > 0.5) next |= 1 << k;
    });
    const same = next === bits;
    bits = next;
    if (pass && same) break;
  }
  return judge(img, { p, bits, ink, px, fit, flat: flatSum(px), exact });
}

/**
 * Si el dibujo se parece a cosas comunes: casi un aro cerrado (10 sectores negros o más, o todos los
 * negros seguidos) como una tapa o un tanque, o igual a sí mismo al girarlo, como un tablero de damas, un
 * ventilador o una rueda.
 */
export function lookalike(bits) {
  return arcsOf(bits) < 2 || popcount(bits) >= 10 || rotate(bits, 6) === bits || rotate(bits, 4) === bits;
}

/** En cuántos arcos negros separados está el anillo. */
function arcsOf(bits) {
  let arcs = 0;
  for (let k = 0; k < SECTORS; k++) if ((bits >> k) & 1 && !((bits >> ((k + 1) % SECTORS)) & 1)) arcs++;
  return arcs;
}

/** Si el anillo se sale de la foto. */
function outside(img, p, r) {
  const hx = r * Math.hypot(p[2], p[4]);
  const hy = r * Math.hypot(p[3], p[5]);
  return !(p[0] - hx >= 0 && p[1] - hy >= 0 && p[0] + hx <= img.w && p[1] + hy <= img.h);
}

/** Por fuera del anillo, qué lados tienen papel blanco: tan claro como dice el dibujo con esa luz. */
function whiteMargin(img, p, bits, px, light) {
  const per = 6;
  const n = SECTORS * per;
  const at = { n, x: new Float64Array(n), y: new Float64Array(n) };
  const r = p[6] + p[7] + 0.3;
  for (let i = 0; i < n; i++) {
    const t = ((i + 0.5) * STEP) / per;
    [at.x[i], at.y[i]] = toPhoto(p, r * Math.cos(t), r * Math.sin(t));
  }
  const black = new Float64Array(n);
  draw(p, bits, at, black, false);
  const result = new Array(SECTORS).fill(true);
  for (let i = 0; i < n; i++) {
    const u = (at.x[i] - px.x0) * px.scale;
    const v = (at.y[i] - px.y0) * px.scale;
    const ink = light[3] + light[4] * u + light[5] * v;
    const expected = light[0] + light[1] * u + light[2] * v + ink * black[i];
    if (sample(img, at.x[i], at.y[i]) < expected + 0.4 * ink) result[(i / per) | 0] = false;
  }
  return result;
}

/**
 * Cuánto se aparta de su sitio cada corte entre un sector negro y uno blanco, en grados. En un blanco de 12 sectores
 * caen cada 30°; en una rueda de 10 o de 14 no, aunque lo que se parece a ella sea un número que existe. Cada corte se
 * mira solo, con el pedazo de anillo que tiene a los lados y su propia luz, y se mueve hasta que calza.
 */
function cutTurns(px, p, bits) {
  const paper = toPaper(p);
  const eaten = p[13] || 0;
  // Desenfoques por radio del círculo.
  const scale = Math.sqrt(Math.abs(p[2] * p[5] - p[3] * p[4])) / p[8];
  const near = Array.from({ length: SECTORS }, () => []);
  for (let i = 0; i < px.n; i++) {
    const [qx, qy] = paper(px.x[i], px.y[i]);
    const r = Math.sqrt(qx * qx + qy * qy);
    const ring = edge((r - p[6] - eaten) * scale) - edge((r - p[6] - p[7] + eaten) * scale);
    if (ring < 0.05) continue;
    const t = Math.atan2(qy, qx) / STEP;
    const k = Math.round(t);
    near[(k + SECTORS) % SECTORS].push([px.value[i], ring, r * STEP * scale, t - k, eaten / (r * STEP)]);
  }
  const turns = [];
  for (let k = 0; k < SECTORS; k++) {
    const here = (bits >> k) & 1;
    if (here === ((bits >> ((k + SECTORS - 1) % SECTORS)) & 1)) continue;
    const side = here ? 1 : -1;
    let turn = 0;
    let [light, ink] = [255, -128];
    const A = new Float64Array(9);
    const b = new Float64Array(3);
    for (let round = 0; round < 7; round++) {
      A.fill(0);
      b.fill(0);
      for (const [value, ring, unit, t, bite] of near[k]) {
        const d = side * (t - turn) * unit - bite * unit;
        const black = ring * edge(d);
        // En la primera vuelta solo la luz y la tinta: sin ellas no se sabe hacia dónde moverlo.
        const slope = round ? (-side * ink * ring * unit * (edge(d + 0.15) - edge(d - 0.15))) / 0.3 : 0;
        const row = [1, black, slope];
        const rest = value - light - ink * black;
        for (let i = 0; i < 3; i++) {
          b[i] += row[i] * rest;
          for (let j = 0; j <= i; j++) A[i * 3 + j] += row[i] * row[j];
        }
      }
      for (let i = 0; i < 3; i++) A[i * 4] += 1e-6 * (1 + A[i * 4]);
      if (!solve(A, b, 3)) break;
      light += b[0];
      ink += b[1];
      turn = Math.min(Math.max(turn + b[2], -0.6), 0.6);
    }
    turns.push(Math.abs(turn) * 30);
  }
  return turns;
}

/**
 * Decide si lo leído es de verdad un blanco. Todo tiene que cuadrar; ante la duda, no. Da la lectura, con
 * `reason` si no pasa: «forma» (no se parece bastante), «sectores» (alguno no es claramente
 * negro ni blanco), «tapado» (algo cubre un pedazo), «orilla» (no se ve papel por fuera del anillo),
 * «común» (cualquier aro cortado se ve igual), «código» (no es uno de los 161) o «contraste».
 */
function judge(img, { p, bits, ink, px, fit, flat, exact }) {
  const el = ellipseOf(p);
  const noise = Math.min(noiseOf(px, fit.res), 0.1 * ink.ink + 2);
  const fitness = 1 - Math.max(0, fit.sum - px.n * noise * noise) / flat;
  const pattern = 1 - fit.sum / plainRing(px, p);
  // La distancia del peor sector al gris del medio, y que ninguno sea mucho más negro que la tinta.
  // Con mucho sol la luz de alrededor aclara más el círculo, que está solo, que los arcos: entonces el negro es el de
  // los arcos.
  const blacks = ink.sectors.filter((v) => v > 0.5).sort((a, b) => a - b);
  const top = exact ? Math.min(Math.max(1, blacks[blacks.length >> 1] ?? 1), LIMITS.exact.maxInk) : 1;
  let margin = 1;
  for (const s of ink.sectors) {
    const v = s / top;
    margin = Math.min(margin, Math.abs(v - 0.5) * 2, 2.4 - Math.abs(v - 0.5) * 2);
  }
  const zone = worstZone(px, p, fit.res, ink.ink, noise);
  // Si casi todo alrededor hay papel pero junto a un sector negro no, algo oscuro lo tapa.
  const rim = whiteMargin(img, p, bits, px, fit.light);
  const sides = rim.filter(Boolean).length;
  const covered = sides >= 4 && rim.some((white, k) => !white && (bits >> k) & 1);
  // Lo que se ve del círculo: lo comido por el sol no.
  const seen = 1 - (p[13] || 0);
  el.a *= seen;
  el.b *= seen;
  const size = 2 * Math.sqrt(el.a * el.b);
  const limits = exact ? LIMITS.exact : LIMITS;
  const reading = { p, el, exact, size, bits, target: targetOf(bits), fit: fitness, pattern, margin, zone, contrast: ink.ink, sides };
  const fail = (reason) => ({ ...reading, reason });
  if (el.b / el.a < LIMITS.minAxisRatio || size < LIMITS.minDiameter) return fail("forma");
  // Con mucho sol lo blanco se come el borde de lo negro (menos de medio píxel): en los pequeños se nota.
  // Si el dibujo ya cuenta con eso (p[13]), no hace falta holgura.
  const eaten = p[11] > 0 ? 0 : 1 / size;
  const bite = ((p[13] || 0) * size) / 2 / seen;
  if (exact) {
    if (bite < (lookalike(bits) ? limits.eatenEasy : limits.eaten[0]) || bite > limits.eaten[1]) return fail("forma");
  } else if (p[6] < LIMITS.ringIn[0] || p[6] > LIMITS.ringIn[1] + eaten || p[7] < LIMITS.ringWidth[0] - eaten / 2 || p[7] > LIMITS.ringWidth[1]) return fail("forma");
  if (!exact && (bite > LIMITS.maxEaten || bite < -LIMITS.maxSpread)) return fail("forma");
  if (ink.ink < LIMITS.minContrast) return fail("contraste");
  if (pattern < limits.minPattern) return fail("forma");
  if (margin < limits.minMargin) return fail("sectores");
  if (reading.target === null) return fail("código");
  const dirty = zone / bySize(limits.maxZone, size);
  const short = bySize(limits.minFit, size) - fitness;
  // Le falta muy poco: si de más lejos se lee bien y sale el mismo número, vale (ver detect).
  reading.almost = !covered && dirty < LIMITS.almostZone && short < LIMITS.almostFit;
  if (covered || dirty > 1) return fail("tapado");
  if (short > 0) return fail("forma");
  // En otros dibujos (ruedas, ventiladores, blancos de otra marca) los cortes no caen cada 30°.
  if (Math.max(...cutTurns(px, p, bits)) > bySize(LIMITS.maxTurn, size)) {
    reading.almost = false;
    return fail("forma");
  }
  if (!exact && lookalike(bits)) {
    const off = Math.min(...LIMITS.knownRings.map((r) => Math.abs(p[6] - r)));
    if (fitness < LIMITS.minFitEasy || pattern < LIMITS.minPatternEasy || off > LIMITS.ringSlack + 1.6 * eaten) return fail("forma");
  }
  // Sin papel blanco por fuera del anillo, unas manchas al azar pueden parecer un blanco pequeño.
  if (sides < LIMITS.minSides) return fail("orilla");
  // Un solo arco (los blancos 45 y 145) es también un aro cualquiera con algo encima: con el borde comido por el sol
  // no se distinguen, así que lo decide quien mira.
  if (exact && arcsOf(bits) < 2) return fail("común");
  return reading;
}

/** Semiejes y giro del círculo central en la foto, a partir de los ejes del papel. */
function ellipseOf(p) {
  const el = axes((p[2] * p[2] + p[4] * p[4]) / 4, (p[3] * p[3] + p[5] * p[5]) / 4, (p[2] * p[3] + p[4] * p[5]) / 4);
  return el ?? { a: 1, b: 0, angle: 0 };
}

/**
 * El centro final, solo con el borde del círculo central y en la foto original: así no lo mueve la
 * perspectiva (que corre un poco los anillos grandes).
 */
function refineCenter(img, p) {
  const px = gather(img, p, 1.55, 2500);
  const fit = adjust(px, 0, p, [0, 1, 2, 3, 5, 8], { rounds: 8, dotOnly: true });
  return fit.p;
}

// ---------- Todo junto ----------

/**
 * Los blancos de una foto en gris (Uint8Array de w × h). Da
 * [{x, y, code, target, bits, center: {a, b, angle}, evidence, exact, fit, margin, contrast, ring, axes}]
 * con el centro en píxeles (el centro del primer píxel es 0.5, 0.5), los semiejes del círculo central como se ve,
 * dónde empieza y acaba el anillo (en radios del círculo), cómo cayó el dibujo en la foto (codeAxes) y si se
 * leyó con las medidas exactas de Metashape (`exact`).
 * Opciones: `inverted` (blanco sobre negro), `clockwise` (los sectores se cuentan en sentido
 * horario: otros programas), `doubtful` (una lista donde dejar lo que parece un blanco pero no se
 * pudo leer con seguridad, de más a menos parecido: {x, y, center, reason, guess (el número que
 * parece, o null), evidence, fit, ring, axes}) y `stats` (un objeto donde contar el trabajo, para medir).
 */
export function detectTargets(gray, width, height, { inverted = false, clockwise = false, doubtful = null, stats = null } = {}) {
  if (inverted) flip(gray);
  try {
    return detect({ data: gray, w: width, h: height }, clockwise, doubtful, stats);
  } finally {
    if (inverted) flip(gray);
  }
}

function flip(gray) {
  for (let i = 0; i < gray.length; i++) gray[i] = 255 - gray[i];
}

/** Lee el blanco en un pedazo de foto con la luz arreglada, a partir de la mancha del original. */
function readPatch(patch, e) {
  const local = { ...e, cx: e.cx - patch.x0, cy: e.cy - patch.y0 };
  const flat = whiteRing(patch, local, 1.6);
  const spot = flat && !flat.harsh && refineDot(patch, local, flat);
  const ring = spot && whiteRing(patch, spot, 1.5);
  const code = ring && quickRing(patch, spot, ring);
  return code && readTarget(patch, spot, ring, code);
}

/**
 * De una mancha con papel blanco alrededor a una lectura; null si el anillo no parece un código. Si la
 * luz cambia dentro del blanco y así no se lee, se intenta otra vez con la luz pareja, y quitando la
 * sombra si la hay.
 */
function tryDot(img, e, levels) {
  const dot = refineDot(img, e, levels) ?? (levels.harsh ? { ...e, blur: 0.7 } : null);
  if (!dot) return null;
  const again = whiteRing(img, dot, 1.5);
  const quick = again && quickRing(img, dot, again);
  const reading = quick && !again.harsh ? readTarget(img, dot, again, quick) : null;
  const settled = (r) => r && (!r.reason || r.reason === "código" || r.reason === "borde");
  if (settled(reading)) return reading;
  // La sombra puede cruzar cerca del círculo o solo el anillo: entonces se nota en el papel de afuera.
  if (!levels.uneven && !again?.uneven && !(quick && whiteRing(img, dot, 3.75)?.uneven)) return reading;
  const patch = evenLight(img, e.cx, e.cy, 4.2 * e.a + 3, 1.35 * e.a);
  if (!patch) return reading;
  let best = reading;
  const keep = (other, from) => {
    if (!other?.p || (best?.p && other.reason && other.fit <= best.fit)) return;
    const p = Float64Array.from(other.p);
    p[0] += from.x0;
    p[1] += from.y0;
    best = { ...other, p, shaded: true };
  };
  if (quick && again.uneven) keep(readPatch(patch, e), patch);
  if (!settled(best)) {
    const { reading: other, patch: clear } = readShaded(patch, e) ?? {};
    if (other) keep(other, clear);
  }
  return best;
}

function detect(photo, clockwise, doubtful, stats) {
  const found = [];
  const unsure = [];
  let img = photo;
  for (let level = 0, zoom = 1; Math.min(img.w, img.h) >= 32; level++, zoom *= 2) {
    if (level) img = half(img.data, img.w, img.h);
    const { tw, cuts, hi } = cutTiles(img);
    const minD = level ? LEVEL_MIN : LIMITS.minDiameter;
    const minArea = (Math.PI / 4) * minD * minD * 0.5;
    const maxArea = (Math.PI / 4) * LEVEL_MAX * LEVEL_MAX;
    const seen = new Map();
    for (const cut of cuts) {
      darkBlobs(img, cut, tw, minArea, maxArea, (n, sx, sy, sxx, syy, sxy) => {
        if (stats) stats.blobs = (stats.blobs || 0) + 1;
        const mx = sx / n;
        const my = sy / n;
        const el = axes(sxx / n - mx * mx + 1 / 12, syy / n - my * my + 1 / 12, sxy / n - mx * my);
        if (!el || el.b / el.a < 0.45 || el.a > LEVEL_MAX * 0.8) return;
        // El área de una elipse con esas varianzas; una mancha de otra forma ocupa menos.
        if (n / (Math.PI * el.a * el.b) < 0.85) return;
        const e = { cx: mx + 0.5, cy: my + 0.5, ...el };
        const levels = whiteRing(img, e, 1.6);
        if (!levels) return;
        // El corte bajo es para lo que está en sombra: lo demás ya salió con los otros.
        const low = cut === cuts[2];
        if (low && !levels.uneven && levels.white > 0.8 * hi[((e.cy / TILE) | 0) * tw + ((e.cx / TILE) | 0)]) return;
        // La misma mancha con otro corte: con leerla una vez basta.
        const key = Math.round(e.cx / 2) * 100000 + Math.round(e.cy / 2);
        if (seen.get(key) || (low && seen.has(key))) return;
        seen.set(key, false);
        if (stats) stats.rings = (stats.rings || 0) + 1;
        const reading = tryDot(img, e, levels);
        if (!reading) return;
        seen.set(key, Boolean(reading.p));
        if (stats) stats.fits = (stats.fits || 0) + 1;
        if (stats?.log && reading.p) stats.log.push({ ...reading, level, x: reading.p[0] * zoom, y: reading.p[1] * zoom });
        if (!reading.p) return;
        const p = Float64Array.from(reading.p);
        if (zoom > 1) for (const k of [0, 1, 2, 3, 4, 5, 8, 12]) if (k < p.length) p[k] *= zoom;
        (reading.reason ? unsure : found).push({ ...reading, p, zoom });
      });
    }
  }
  // Un mismo blanco puede salir en dos tamaños: queda el que mejor calza.
  found.sort((a, b) => b.fit - a.fit);
  const kept = [];
  for (const r of found) {
    const near = kept.find((k) => Math.hypot(k.p[0] - r.p[0], k.p[1] - r.p[1]) < 4 * Math.max(k.el.a * k.zoom, r.el.a * r.zoom));
    if (!near) kept.push(r);
    // Dos lecturas distintas del mismo sitio: ninguna es de fiar.
    else if (near.target !== r.target) near.conflict = true;
  }
  const result = [];
  for (const r of kept) {
    // Con la foto más grande se veía algo raro: que en pequeño parezca bien no lo arregla. Si solo eran los
    // bordes rotos de la impresora y el número es el mismo, sí.
    const odd = (k) => k.zoom < r.zoom && k.size >= 8 && k.fit > 0.9 && !(k.almost && k.target === r.target);
    const doubt = unsure.find((k) => odd(k) && Math.hypot(k.p[0] - r.p[0], k.p[1] - r.p[1]) < r.el.a * r.zoom);
    if (doubt) continue;
    const bits = clockwise ? mirrorBits(r.bits) : r.bits;
    const item = {
      ...finalDot(photo, r),
      code: minRotation(bits),
      target: targetOf(bits),
      bits,
      ring: [r.p[6], r.p[6] + r.p[7]],
      axes: codeAxes(r, clockwise),
      evidence: evidence(r),
      exact: Boolean(r.exact),
      fit: r.fit,
      margin: r.margin,
      contrast: r.contrast,
    };
    if (r.conflict) unsure.push({ ...r, reason: "sectores" });
    else result.push(item);
  }
  if (doubtful) {
    unsure.sort((a, b) => evidence(b) - evidence(a));
    for (const r of unsure) {
      if (evidence(r) < LIMITS.minEvidence || r.size < LIMITS.minDiameter || r.reason === "contraste") continue;
      // Un número que no existe con todo lo demás perfecto es otro tipo de blanco o un dibujo: tampoco.
      const [x, y] = r.p;
      const a = r.el.a * r.zoom;
      if (result.some((k) => Math.hypot(k.x - x, k.y - y) < 4 * Math.max(a, k.center.a))) continue;
      if (doubtful.some((k) => Math.hypot(k.x - x, k.y - y) < 4 * Math.max(a, k.center.a))) continue;
      const guess = r.reason === "código" || r.margin < LIMITS.minGuess ? null : clockwise ? targetOf(mirrorBits(r.bits)) : r.target;
      doubtful.push({ ...finalDot(photo, r), ring: [r.p[6], r.p[6] + r.p[7]], axes: codeAxes(r, clockwise), evidence: evidence(r), reason: r.reason, guess, fit: r.fit });
    }
  }
  return result.sort((a, b) => a.target - b.target || a.x - b.x);
}

/**
 * Cómo cayó en la foto el dibujo impreso: a dónde van su derecha y su arriba, por un radio del círculo
 * central [dx, dy, dx, dy]. Sirve para dibujar al lado del recorte el blanco que se cree ver.
 */
function codeAxes({ p, bits }, clockwise) {
  const seen = clockwise ? mirrorBits(bits) : bits;
  const code = minRotation(seen);
  let k = 0;
  while (rotate(seen, k) !== code) k++;
  const c = Math.cos(k * STEP);
  const s = (clockwise ? -1 : 1) * Math.sin(k * STEP);
  return [c * p[2] + s * p[4], c * p[3] + s * p[5], c * p[4] - s * p[2], c * p[5] - s * p[3]];
}

/** El círculo central como se ve en la foto original: {x, y, center: {a, b, angle}}. */
function finalDot(photo, r) {
  const p = r.el.a * r.zoom >= 5.5 && !r.shaded ? refineCenter(photo, r.p) : r.p;
  // El centro afinado no puede irse lejos del de todo el dibujo.
  const q = Math.hypot(p[0] - r.p[0], p[1] - r.p[1]) < 0.12 * r.el.a * r.zoom + 0.5 ? p : r.p;
  const el = ellipseOf(q);
  // El dibujo exacto lo mide como se imprimió, y el sol le come la orilla.
  const seen = 1 - (q[13] || 0);
  return { x: q[0], y: q[1], center: { a: el.a * seen, b: el.b * seen, angle: el.angle } };
}

/**
 * Cuánto pesa cada cosa en la evidencia. Salen de comparar 261 blancos de verdad en fotos de un Mini 4 Pro y 5 700
 * sintéticos con 5 000 cosas que se les parecen: grava, tableros de damas, tapas, hojas y otras de esas mismas fotos.
 * Lo que más los separa es el papel blanco alrededor y lo bien que calza el dibujo.
 */
const EVIDENCE = { base: -30, fit: 5, pattern: 0.6, side: 1.33, common: 7, passed: 3 };

/**
 * Cuánto dice la foto a favor de que esto sea un blanco, en logaritmo de la ventaja: 0 es mitad y mitad; 3, 20 a 1; −3,
 * 1 a 20. Es solo por cómo se ve: lo que se sabe del trabajo (los números que se usan, la cámara, los demás blancos) lo
 * suma gcp-photos.js.
 */
function evidence(r) {
  const nines = (v) => -Math.log(Math.max(1e-4, 1 - v));
  return (
    EVIDENCE.base +
    EVIDENCE.fit * nines(r.fit) +
    EVIDENCE.pattern * nines(r.pattern) +
    EVIDENCE.side * r.sides -
    (lookalike(r.bits) ? EVIDENCE.common : 0) +
    (r.reason ? 0 : EVIDENCE.passed)
  );
}

// ---------- A mano ----------

/**
 * El centro del círculo oscuro que hay en (x, y) o al lado, para ayudar a marcar a mano: {x, y, center} o
 * null. No hace falta que se lea el código: basta un círculo limpio con papel claro alrededor. Si lo
 * cruza una sombra, se busca otra vez con la luz pareja.
 */
export function centerNear(gray, width, height, x, y, { inverted = false } = {}) {
  if (inverted) flip(gray);
  try {
    const photo = { data: gray, w: width, h: height };
    const dot = nearestDot(photo, x, y) ?? shadedDot(photo, x, y);
    return dot && { x: dot.p[0], y: dot.p[1], center: ellipseOf(dot.p) };
  } finally {
    if (inverted) flip(gray);
  }
}

/** Lo que se tiene que parecer a un círculo limpio lo que se marca solo. */
const CLEAN_DOT = 0.95;

function nearestDot(photo, x, y, sizes = [0, Infinity]) {
  let img = photo;
  let best = null;
  for (let zoom = 1; Math.min(img.w, img.h) >= 32; zoom *= 2) {
    if (zoom > 1) img = half(img.data, img.w, img.h);
    const { tw, cuts } = cutTiles(img);
    for (const cut of cuts) {
      darkBlobs(img, cut, tw, 9, Math.PI * LEVEL_MAX * LEVEL_MAX, (n, sx, sy, sxx, syy, sxy) => {
        const mx = sx / n;
        const my = sy / n;
        const el = axes(sxx / n - mx * mx + 1 / 12, syy / n - my * my + 1 / 12, sxy / n - mx * my);
        if (!el || el.b / el.a < 0.4 || n / (Math.PI * el.a * el.b) < 0.85 || el.a * zoom < sizes[0] || el.a * zoom > sizes[1]) return;
        const e = { cx: mx + 0.5, cy: my + 0.5, ...el };
        if (Math.hypot(e.cx - x / zoom, e.cy - y / zoom) > 1.3 * el.a + 3 / zoom) return;
        const levels = whiteRing(img, e, 1.6);
        if (!levels || levels.harsh) return;
        // En la foto entera, para no perder fineza.
        const dot = refineDot(photo, { cx: e.cx * zoom, cy: e.cy * zoom, a: e.a * zoom, b: e.b * zoom, angle: e.angle }, levels);
        if (!dot) return;
        const c = Math.cos(dot.angle);
        const s = Math.sin(dot.angle);
        const start = [dot.cx, dot.cy, dot.a * c, dot.a * s, dot.b * s, -dot.b * c, 2.5, 1, Math.max(0.5, dot.blur), 0, 0, 0];
        const px = gather(photo, start, 1.55, 2500);
        if (px.n < 12) return;
        const { p, sum } = adjust(px, 0, start, [0, 1, 2, 3, 5, 8], { rounds: 8, dotOnly: true });
        const fit = 1 - sum / flatSum(px);
        const off = Math.hypot(p[0] - x, p[1] - y);
        if (fit < CLEAN_DOT || off > 1.3 * dot.a + 3) return;
        if (!best || fit > best.fit) best = { p, fit };
      });
    }
  }
  return best;
}

/** Con una sombra encima el círculo se junta con lo oscuro: se empareja la luz para cada tamaño posible. */
function shadedDot(photo, x, y) {
  let best = null;
  for (let a = 4; a < 80; a *= 1.5) {
    const patch = evenLight(photo, x, y, 4.5 * a + 3, 1.35 * a);
    const dot = patch && nearestDot(patch, x - patch.x0, y - patch.y0, [0.7 * a, 1.25 * a]);
    if (!dot || (best && dot.fit <= best.fit)) continue;
    const p = Float64Array.from(dot.p);
    p[0] += patch.x0;
    p[1] += patch.y0;
    best = { p, fit: dot.fit };
  }
  return best;
}

// ---------- Cuáles usar ----------

/** En cuántos sectores se diferencian dos códigos, en el giro en que más se parecen. */
function distance(a, b) {
  let least = SECTORS;
  for (let k = 0; k < SECTORS; k++) least = Math.min(least, popcount(a ^ rotate(b, k)));
  return least;
}

/**
 * Los blancos que menos se confunden, de los primeros a los últimos por escoger: no se parecen a cosas
 * comunes, ninguno es el espejo de otro (así se nota si algún programa los lee al revés) y, mientras
 * alcanza, se diferencian en 4 sectores o más. Da [count] en orden, o menos si no hay tantos.
 */
export function suggestTargets(count) {
  const list = [];
  for (const apart of [4, 2]) {
    for (let n = 1; n <= CODES.length && list.length < count; n++) {
      const code = codeOf(n);
      const back = minRotation(mirrorBits(code));
      if (lookalike(code) || back === code || list.includes(n)) continue;
      if (list.every((m) => distance(code, codeOf(m)) >= apart && distance(back, codeOf(m)) >= apart)) list.push(n);
    }
  }
  return list.sort((a, b) => a - b);
}
