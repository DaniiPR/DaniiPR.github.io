/**
 * Las coordenadas con las que trabaja un agrimensor en Puerto Rico, pasadas a latitud y longitud y al
 * revés: State Plane (en metros y en pies) y UTM 19N y 20N, sobre el elipsoide GRS80 (el de NAD83).
 * Los mismos números que Geodesy.kt en la app, comprobados con PROJ al décimo de milímetro.
 *
 * Aquí no se cambia de datum: NAD83 y WGS84 se tratan igual. En Puerto Rico hay unos 60 cm entre uno y
 * otro (y casi 2 m de altura), así que los puntos y las fotos tienen que venir del mismo: el de la base.
 */

/** GRS80: el radio mayor en metros y el achatamiento. */
const A = 6378137;
const F = 1 / 298.257222101;
const E = Math.sqrt(F * (2 - F));
/** El pie de agrimensura de EE. UU. en metros. */
export const US_FOOT = 1200 / 3937;

const rad = (degrees) => (degrees * Math.PI) / 180;
const deg = (radians) => (radians * 180) / Math.PI;

/** Los metros que mide un grado de longitud y uno de latitud en esa latitud: [este, norte]. La Tierra no es una esfera: cambia un 0.5 %. */
export function metresPerDegree(latitude) {
  const s = 1 - (E * Math.sin(rad(latitude))) ** 2;
  return [rad(1) * (A / Math.sqrt(s)) * Math.cos(rad(latitude)), rad(1) * ((A * (1 - E * E)) / s ** 1.5)];
}

/**
 * Los sistemas que se entienden. unit: metros por unidad (0 = grados). decimals: con cuántos decimales
 * se escriben para no perder ni un milímetro.
 */
export const COORDINATE_SYSTEMS = [
  { key: "geo", label: "Latitud y longitud", detail: "NAD83 o WGS84, en grados", unit: 0, decimals: 9 },
  { key: "pr_m", label: "Puerto Rico State Plane, metros", detail: "NAD83, EPSG:32161 o 6566", unit: 1, decimals: 4 },
  { key: "pr_ft", label: "Puerto Rico State Plane, pies", detail: "NAD83, pies de agrimensura (US ft)", unit: US_FOOT, decimals: 4 },
  { key: "utm19", label: "UTM zona 19 norte, metros", detail: "NAD83 o WGS84, EPSG:26919 o 32619", unit: 1, decimals: 4 },
  { key: "utm20", label: "UTM zona 20 norte, metros", detail: "NAD83 o WGS84, EPSG:26920 o 32620", unit: 1, decimals: 4 },
];

export const coordinateSystem = (key) => COORDINATE_SYSTEMS.find((system) => system.key === key) ?? COORDINATE_SYSTEMS[0];

/** Cónica conforme de Lambert con dos paralelos (Snyder, 1987): la del State Plane de Puerto Rico. */
class Lambert {
  constructor(parallel1, parallel2, latitude0, longitude0, falseEast, falseNorth) {
    const [p1, p2] = [rad(parallel1), rad(parallel2)];
    this.n = (Math.log(this.#m(p1)) - Math.log(this.#m(p2))) / (Math.log(this.#t(p1)) - Math.log(this.#t(p2)));
    this.f = this.#m(p1) / (this.n * this.#t(p1) ** this.n);
    this.rho0 = this.#rho(rad(latitude0));
    this.lon0 = rad(longitude0);
    this.falseEast = falseEast;
    this.falseNorth = falseNorth;
  }

  #m(phi) {
    return Math.cos(phi) / Math.sqrt(1 - (E * Math.sin(phi)) ** 2);
  }

  #t(phi) {
    const s = E * Math.sin(phi);
    return Math.tan(Math.PI / 4 - phi / 2) / ((1 - s) / (1 + s)) ** (E / 2);
  }

  #rho(phi) {
    return A * this.f * this.#t(phi) ** this.n;
  }

  forward(latitude, longitude) {
    const rho = this.#rho(rad(latitude));
    const theta = this.n * (rad(longitude) - this.lon0);
    return { north: this.falseNorth + this.rho0 - rho * Math.cos(theta), east: this.falseEast + rho * Math.sin(theta) };
  }

  inverse(north, east) {
    const x = east - this.falseEast;
    const y = this.rho0 - (north - this.falseNorth);
    const t = (Math.hypot(x, y) / (A * this.f)) ** (1 / this.n);
    let phi = Math.PI / 2 - 2 * Math.atan(t);
    for (let i = 0; i < 12; i++) {
      const s = E * Math.sin(phi);
      phi = Math.PI / 2 - 2 * Math.atan(t * ((1 - s) / (1 + s)) ** (E / 2));
    }
    return [deg(phi), deg(this.lon0 + Math.atan2(x, y) / this.n)];
  }
}

/** Transversa de Mercator con las series de Krüger hasta n⁶ (Karney, 2011): la de UTM. */
class Utm {
  static SCALE = 0.9996;
  static FALSE_EAST = 500000;
  static N = F / (2 - F);
  static RADIUS = (A / (1 + Utm.N)) * (1 + Utm.N ** 2 / 4 + Utm.N ** 4 / 64 + Utm.N ** 6 / 256);
  static ALPHA = Utm.series([
    [1 / 2, -2 / 3, 5 / 16, 41 / 180, -127 / 288, 7891 / 37800],
    [13 / 48, -3 / 5, 557 / 1440, 281 / 630, -1983433 / 1935360],
    [61 / 240, -103 / 140, 15061 / 26880, 167603 / 181440],
    [49561 / 161280, -179 / 168, 6601661 / 7257600],
    [34729 / 80640, -3418889 / 1995840],
    [212378941 / 319334400],
  ]);
  static BETA = Utm.series([
    [1 / 2, -2 / 3, 37 / 96, -1 / 360, -81 / 512, 96199 / 604800],
    [1 / 48, 1 / 15, -437 / 1440, 46 / 105, -1118711 / 3870720],
    [17 / 480, -37 / 840, -209 / 4480, 5569 / 90720],
    [4397 / 161280, -11 / 504, -830251 / 7257600],
    [4583 / 161280, -108847 / 3991680],
    [20648693 / 638668800],
  ]);

  /** Cada fila empieza en la potencia de n de su número: la primera en n, la segunda en n². */
  static series(rows) {
    return rows.map((row, j) => row.reduce((sum, k, i) => sum + k * Utm.N ** (j + 1 + i), 0));
  }

  constructor(zone) {
    this.lon0 = rad(zone * 6 - 183);
  }

  forward(latitude, longitude) {
    const tau = Math.tan(rad(latitude));
    const lambda = rad(longitude) - this.lon0;
    const t = conformal(tau);
    const xi = Math.atan2(t, Math.cos(lambda));
    const eta = Math.asinh(Math.sin(lambda) / Math.hypot(t, Math.cos(lambda)));
    let x = xi;
    let y = eta;
    Utm.ALPHA.forEach((a, i) => {
      const k = 2 * (i + 1);
      x += a * Math.sin(k * xi) * Math.cosh(k * eta);
      y += a * Math.cos(k * xi) * Math.sinh(k * eta);
    });
    return { north: Utm.SCALE * Utm.RADIUS * x, east: Utm.FALSE_EAST + Utm.SCALE * Utm.RADIUS * y };
  }

  inverse(north, east) {
    const xi = north / (Utm.SCALE * Utm.RADIUS);
    const eta = (east - Utm.FALSE_EAST) / (Utm.SCALE * Utm.RADIUS);
    let x = xi;
    let y = eta;
    Utm.BETA.forEach((b, i) => {
      const k = 2 * (i + 1);
      x -= b * Math.sin(k * xi) * Math.cosh(k * eta);
      y -= b * Math.cos(k * xi) * Math.sinh(k * eta);
    });
    const t = Math.sin(x) / Math.hypot(Math.sinh(y), Math.cos(x));
    let tau = t / (1 - E * E);
    for (let i = 0; i < 6; i++) {
      const at = conformal(tau);
      tau += (((t - at) / Math.sqrt(1 + at * at)) * (1 + (1 - E * E) * tau * tau)) / ((1 - E * E) * Math.sqrt(1 + tau * tau));
    }
    return [deg(Math.atan(tau)), deg(this.lon0 + Math.atan2(Math.sinh(y), Math.cos(x)))];
  }
}

/** La tangente de la latitud conforme, a partir de la tangente de la latitud. */
function conformal(tau) {
  const sigma = Math.sinh(E * Math.atanh((E * tau) / Math.sqrt(1 + tau * tau)));
  return tau * Math.sqrt(1 + sigma * sigma) - sigma * Math.sqrt(1 + tau * tau);
}

const PUERTO_RICO = new Lambert(18 + 26 / 60, 18 + 2 / 60, 17 + 50 / 60, -(66 + 26 / 60), 200000, 200000);
const PROJECTIONS = { pr_m: PUERTO_RICO, pr_ft: PUERTO_RICO, utm19: new Utm(19), utm20: new Utm(20) };

export const Geodesy = {
  /** De [latitud, longitud] a {north, east} en las unidades del sistema (en «geo», los mismos grados). */
  toSystem(key, [latitude, longitude]) {
    if (!PROJECTIONS[key]) return { north: latitude, east: longitude };
    const { north, east } = PROJECTIONS[key].forward(latitude, longitude);
    const { unit } = coordinateSystem(key);
    return { north: north / unit, east: east / unit };
  },

  /** De norte y este, en las unidades del sistema, a [latitud, longitud]. */
  fromSystem(key, north, east) {
    if (!PROJECTIONS[key]) return [north, east];
    const { unit } = coordinateSystem(key);
    return PROJECTIONS[key].inverse(north * unit, east * unit);
  },
};
