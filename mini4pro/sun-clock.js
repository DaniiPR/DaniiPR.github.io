// El sol a cualquier hora en un sitio, y cuánto le da a cada celda del techo. Sin DOM.
const RAD = Math.PI / 180;

/**
 * De dónde es el reloj: con la longitud, la hora es la del reloj del sitio (sin horario de verano). Sin ella, Puerto Rico si la latitud
 * es la de aquí; si no, la hora solar, en que el sol está más alto a las 12.
 */
export function placeFor(latitude, longitude = null) {
  const here = longitude ?? (latitude > 17.6 && latitude < 18.8 ? -66.4 : null);
  return { latitude, longitude: here, zone: here === null ? null : Math.round(here / 15) + 0 };
}

/** El día del año, de 1 a 365, del 15 de cada mes (0 es enero): el mismo que usa sunPath. */
export const middleOf = (month) => Math.floor(30.4 * month + 15.5);

/** Los minutos que el reloj va por delante del sol. */
function ahead({ longitude, zone }, day) {
  if (longitude === null) return 0;
  const b = (2 * Math.PI * (day - 81)) / 364;
  return 4 * (15 * zone - longitude) - (9.87 * Math.sin(2 * b) - 7.53 * Math.cos(b) - 1.5 * Math.sin(b));
}

const tiltOf = (day) => 23.45 * RAD * Math.sin((2 * Math.PI * (284 + day)) / 365);

/** Dónde está el sol a ese minuto del día: {azimuth y height en radianes; x (este), y (norte), z (arriba)}, de largo 1. */
export function sunAt(place, day, minute) {
  const [lat, tilt] = [place.latitude * RAD, tiltOf(day)];
  const hour = ((minute - ahead(place, day)) / 4 - 180) * RAD;
  const up = Math.sin(lat) * Math.sin(tilt) + Math.cos(lat) * Math.cos(tilt) * Math.cos(hour);
  const height = Math.asin(Math.max(-1, Math.min(1, up)));
  const azimuth = Math.atan2(-Math.cos(tilt) * Math.sin(hour), Math.cos(lat) * Math.sin(tilt) - Math.sin(lat) * Math.cos(tilt) * Math.cos(hour));
  return { azimuth, height, x: Math.sin(azimuth) * Math.cos(height), y: Math.cos(azimuth) * Math.cos(height), z: up };
}

/** A qué minuto sale y a cuál se pone el sol, [sale, se pone]. */
export function daylight(place, day) {
  const cos = -Math.tan(place.latitude * RAD) * Math.tan(tiltOf(day));
  const half = (Math.acos(Math.max(-1, Math.min(1, cos))) / RAD) * 4;
  const noon = 720 + ahead(place, day);
  return [noon - half, noon + half];
}

/**
 * ¿Le da el sol a cada una de estas celdas? `grid`: {w, h, cell}; `z`: la altura de lo más alto en cada celda. Da un Uint8Array, 1 al sol.
 * Lo que está a menos de `NEAR` celdas no cuenta: es el escalón de la misma celda.
 */
const NEAR = 3;
export function inSun({ w, h, cell }, z, cells, sun, tall = highest(z)) {
  const out = new Uint8Array(cells.length);
  if (sun.z <= 0.01) return out;
  const flat = Math.hypot(sun.x, sun.y);
  // Con el sol justo encima no hay a quién preguntarle.
  if (flat < 1e-3) return out.fill(1);
  const [dx, dy, dz] = [sun.x / flat, sun.y / flat, (sun.z / flat) * cell];
  cells.forEach((c, i) => {
    let height = z[c] + 0.1 + dz * NEAR;
    let x = (c % w) + 0.5 + dx * NEAR;
    let y = Math.floor(c / w) + 0.5 + dy * NEAR;
    while (height < tall && x >= 0 && y >= 0 && x < w && y < h) {
      if (z[Math.floor(y) * w + Math.floor(x)] > height) return;
      x += dx;
      y += dy;
      height += dz;
    }
    out[i] = 1;
  });
  return out;
}

export function highest(z) {
  let tall = -Infinity;
  for (const v of z) if (v > tall) tall = v;
  return tall;
}

/** Las horas de sol directo de cada celda ese día, mirando cada `every` minutos. */
export function sunHours(grid, z, cells, place, day, every = 15) {
  const out = new Float32Array(cells.length);
  const tall = highest(z);
  const [rise, set] = daylight(place, day);
  const n = Math.max(1, Math.round((set - rise) / every));
  const each = (set - rise) / n;
  for (let k = 0; k < n; k += 1) {
    const lit = inSun(grid, z, cells, sunAt(place, day, rise + (k + 0.5) * each), tall);
    for (let i = 0; i < out.length; i += 1) out[i] += (lit[i] * each) / 60;
  }
  return out;
}

/** 10:05 a. m. */
export function clockText(minute) {
  const whole = Math.round(minute);
  const hour = Math.floor(whole / 60) % 24;
  return `${hour % 12 || 12}:${String(whole % 60).padStart(2, "0")} ${hour < 12 ? "a. m." : "p. m."}`;
}

const SIDES = ["norte", "noreste", "este", "sureste", "sur", "suroeste", "oeste", "noroeste"];
export const sideText = ({ azimuth }) => SIDES[(Math.round(azimuth / (Math.PI / 4)) + 8) % 8];
