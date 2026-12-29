// La página de blancos sin la pantalla: coordenadas, datos de cada foto, comprobaciones, archivos y hojas.
// Correr con: node --test mini4pro/test/gcp.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { codeOf, mirrorTarget } from "../cct.js";
import {
  DROPPED,
  SURE,
  TO_REVIEW,
  dotForGsd,
  expectedPixel,
  isPhoto,
  jpegInfo,
  judgeReadings,
  judgeWork,
  linkTargets,
  looksMirrored,
  dotSize,
  missionsWithPoints,
  otherTargets,
  pageWarnings,
  parseNumbers,
  parsePoints,
  photoCamera,
  photoSites,
  pixelGround,
  pngInfo,
  printSheets,
  sameObject,
  targetFromName,
  targetPath,
  targetsAround,
  toOdmList,
  toReadingsCsv,
  unrotatedHead,
  weighReadings,
  withoutCopies,
} from "../gcp-photos.js";
import { sheetSvg } from "../gcp-print.js";
import { MapPlanner, PhotoCoverage, droneCamera } from "../planner.js";

const ORIGIN = [18.18, -65.82];
const at = (east, north) => [ORIGIN[0] + north / 111194.93, ORIGIN[1] + east / (111194.93 * Math.cos((ORIGIN[0] * Math.PI) / 180))];
const point = (target, more = {}) => ({ name: `GCP${target}`, position: at(target, 0), x: null, y: null, elevation: 10, check: false, target, ...more });
const camera = (more = {}) => ({ position: ORIGIN, altitude: 40, yaw: 0, pitch: -90, width: 4032, height: 3024, focal: 2808, known: true, ...more });
let nextId = 1;
const reading = (target, photo, more = {}) => ({ id: nextId++, target, photo, x: 100.5, y: 200.5, confirmed: false, ...more });
const judge = (points, readings, cameras = new Map(), twins) => {
  const problems = judgeReadings(points, readings, cameras, twins);
  return readings.map((r) => problems.get(r.id));
};

// ---------- Coordenadas ----------

test("lee el CSV de la app, en cualquier orden y en español o en inglés", () => {
  const first = parsePoints("name,lat,lon,elevation,check,target\nGCP1,18.18,-65.82,12.5,0,7\nCHK1,18.181,-65.821,,1,20\n");
  assert.deepEqual(first.points, [
    { name: "GCP1", position: [18.18, -65.82], x: null, y: null, elevation: 12.5, check: false, target: 7 },
    { name: "CHK1", position: [18.181, -65.821], x: null, y: null, elevation: null, check: true, target: 20 },
  ]);
  assert.equal(first.projected, false);
  const second = parsePoints("\uFEFFBlanco;Longitud;Latitud;Elevación;Nombre;Comprobación\n7;-65,82;18,18;12,5;\"Muro; norte\";sí\n");
  assert.deepEqual(second.points, [{ name: "Muro; norte", position: [18.18, -65.82], x: null, y: null, elevation: 12.5, check: true, target: 7 }]);
});

test("sin encabezado toma el orden de siempre, y el número sale del nombre", () => {
  const { points } = parsePoints("target 12,18.18,-65.82,3\nMuelle,18.19,-65.83,4\n");
  assert.deepEqual(points.map((p) => [p.name, p.target]), [["target 12", 12], ["Muelle", null]]);
  assert.deepEqual(["target 12", "Blanco 3", "012", "t5", "GCP1", "162", "0"].map(targetFromName), [12, 3, 12, 5, null, null, null]);
});

test("acepta coordenadas proyectadas con sus encabezados, y no las confunde con latitud y longitud", () => {
  const { points, projected } = parsePoints("nombre\teste\tnorte\tz\ttarget\nA\t440000.5\t4470000.25\t5\t3\n");
  assert.equal(projected, true);
  assert.deepEqual(points, [{ name: "A", position: null, x: 440000.5, y: 4470000.25, elevation: 5, check: false, target: 3 }]);
  // Las de Puerto Rico se convierten solas.
  const island = parsePoints("nombre,este,norte\nA,200000.5,2010000.25\n");
  assert.equal(island.projected, false);
  assert.ok(Math.abs(island.points[0].position[0] - 18.16) < 0.01 && Math.abs(island.points[0].position[1] + 65.836) < 0.01);
  assert.throws(() => parsePoints("name,lat,lon\nA,4470000,440000\n"), /no son latitud y longitud/);
  assert.throws(() => parsePoints("nombre,color,forma,tamaño\nA,rojo,redondo,grande\n"), /No encuentro las columnas/);
  assert.throws(() => parsePoints("\n\n"), /vacío/);
});

test("un CSV de receptor GNSS: las dos alturas, y un nombre que es un número no es un blanco", () => {
  const text = "ID,Remarks,Latitude,Longitude,Elevation,Ortho Height\n1.0,,18.2,-65.9,-14.5,27.9\n2.0,target 31,18.2001,-65.9,-14.4,28\n";
  const { points, height } = parsePoints(text);
  assert.equal(height, "ellipsoid");
  assert.deepEqual(points.map((p) => [p.name, p.target, p.elevation, p.heights]), [
    ["1", null, -14.5, { ellipsoid: -14.5, sea: 27.9 }],
    ["2", 31, -14.4, { ellipsoid: -14.4, sea: 28 }],
  ]);
});

test("qué blanco es cada punto, por dónde salen en las fotos", () => {
  const spot = (x, y) => [18.2 + y / 111194.93, -65.9 + x / 111194.93 / Math.cos((18.2 * Math.PI) / 180)];
  const places = [[0, 0], [9, 0.5], [1, 9], [8, 16], [17, 11]];
  const point = (i, target = null) => ({ name: `${i + 1}`, position: spot(...places[i]), elevation: 3, check: false, target });
  const points = places.map((_, i) => point(i));
  const real = [31, 1, 125, 5, 159];
  // Doce fotos con el GPS corrido unos 3 m para el mismo lado y el rumbo un poco torcido.
  const cameras = new Map();
  const readings = [];
  for (let n = 0; n < 12; n++) {
    const [x, y] = [(n % 4) * 6, Math.floor(n / 4) * 7];
    const wobble = ((n * 7) % 5) - 2;
    const camera = { position: spot(x, y), altitude: 20, yaw: 30 * n, pitch: -90, width: 4032, height: 3024, focal: 2800, known: true };
    cameras.set(`f${n}`, { ...camera, position: spot(x + 1.1 + wobble * 0.2, y - 2.8 + wobble * 0.3), yaw: camera.yaw + wobble });
    real.forEach((target, i) => {
      const at = expectedPixel(camera, points[i].position);
      if (at && at[0] > 0 && at[1] > 0 && at[0] < 4032 && at[1] < 3024) readings.push({ id: readings.length, photo: `f${n}`, target, x: at[0], y: at[1] });
    });
  }
  const numbers = (list) => linkTargets(list, readings, cameras).map((l) => [list[l.point].name, l.target]);
  assert.deepEqual(numbers(points), real.map((t, i) => [`${i + 1}`, t]));
  // Aunque sobre un punto que no se marcó y falte otro.
  assert.deepEqual(numbers([...points.slice(1), { ...points[0], name: "lejos", position: spot(60, 60) }]), [["2", 1], ["3", 125], ["4", 5], ["5", 159]]);
  // Dos puntos a menos de un metro no se distinguen, y con dos blancos no basta.
  assert.deepEqual(numbers([...points, { ...points[4], name: "pegado", position: spot(17.6, 11) }]).map(([, t]) => t), [31, 1, 125, 5]);
  assert.deepEqual(linkTargets(points, readings.filter((r) => [31, 1].includes(r.target)), cameras), []);
  // En una fila de puntos iguales, tres blancos seguidos pueden ser unos u otros: se deja a la persona.
  const row = [0, 1, 2, 3].map((i) => ({ name: `${i}`, position: spot(i * 6, 0), target: null }));
  const line = [0, 1, 2].map((i) => ({ id: i, photo: "a", target: 10 + i, x: 2016 + (i * 6 - 6) * 140, y: 1512 }));
  assert.deepEqual(linkTargets(row, line, new Map([["a", { position: spot(6, 0), altitude: 20, yaw: 0, pitch: -90, width: 4032, height: 3024, focal: 2800, known: true }]])), []);

  const none = new Map(readings.map((r) => [r.id, "sin coordenadas"]));
  const kinds = (list) => pageWarnings({ points: list, readings, problems: none, links: linkTargets(list, readings, cameras) }).map((w) => w.kind);
  assert.deepEqual(kinds(points).slice(0, 1), ["enlazar"]);
  assert.ok(!kinds(points).includes("sin número"));
  assert.deepEqual(kinds(places.map((_, i) => point(i, [31, 125, 1, 5, 159][i]))).slice(0, 1), ["cambiados"]);
  assert.ok(!kinds(places.map((_, i) => point(i, real[i]))).some((k) => ["enlazar", "cambiados"].includes(k)));
});

test("un blanco que no existe y una línea sin coordenadas se dicen, sin perder lo demás", () => {
  const { points, problems } = parsePoints("name,lat,lon,target\nA,18.18,-65.82,200\nB,,,3\nC,18.18,-65.82,4\n");
  assert.deepEqual(points.map((p) => [p.name, p.target]), [["A", null], ["C", 4]]);
  assert.equal(problems.length, 2);
  assert.match(problems.join(" "), /blanco 200 no existe.*Una línea no se entendió/);
});

test("saca los puntos de control de las misiones guardadas, y lo dañado no estorba", () => {
  const gcp = (points, more) => ({ type: "gcp", points, ...more });
  const saved = JSON.stringify({
    missions: {
      a: { id: "a", name: "Vieja", updatedAt: 1, components: [gcp([{ name: "P1", position: [18, -66], elevation: 3, check: true, target: 9 }, { name: "roto" }])] },
      b: { id: "b", name: "Nueva", updatedAt: 2, components: [{ type: "map" }, gcp([{ position: [18, -66], target: 999 }]), gcp([{ name: "apagado", position: [1, 1] }], { enabled: false })] },
      c: { id: "c", name: "Sin puntos", updatedAt: 3, components: [gcp([])] },
      d: null,
    },
  });
  assert.deepEqual(missionsWithPoints(saved), [
    { id: "b", name: "Nueva", points: [{ name: "GCP1", position: [18, -66], x: null, y: null, elevation: null, check: false, target: null }] },
    { id: "a", name: "Vieja", points: [{ name: "P1", position: [18, -66], x: null, y: null, elevation: 3, check: true, target: 9 }] },
  ]);
  for (const bad of [null, "", "{", "[]", '{"missions":7}']) assert.deepEqual(missionsWithPoints(bad), []);
});

// ---------- Fotos ----------

/** El comienzo de un JPEG con EXIF (giro y lente), XMP de DJI y tamaño. */
function jpegHead({ orientation = 1, focal35 = 24, width = 8064, height = 6048, xmp = "" }) {
  const u16 = (v) => [v >> 8, v & 255];
  const u32 = (v) => [0, 0, v >> 8, v & 255];
  const entry = (tag, type, count, value) => [...u16(tag), ...u16(type), ...u32(count), ...value];
  const tiff = [
    ...[0x4d, 0x4d, 0, 42], ...u32(8),
    ...u16(2), ...entry(0x0112, 3, 1, [...u16(orientation), 0, 0]), ...entry(0x8769, 4, 1, u32(38)), ...u32(0),
    ...u16(1), ...entry(0xa405, 3, 1, [...u16(focal35), 0, 0]), ...u32(0),
  ];
  const text = (t) => [...new TextEncoder().encode(t)];
  const segment = (marker, body) => [0xff, marker, ...u16(body.length + 2), ...body];
  return new Uint8Array([
    0xff, 0xd8,
    ...segment(0xe1, [...text("Exif"), 0, 0, ...tiff]),
    ...segment(0xe1, [...text("http://ns.adobe.com/xap/1.0/"), 0, ...text(`<x:xmpmeta>${xmp}</x:xmpmeta>`)]),
    ...segment(0xc0, [8, ...u16(height), ...u16(width), 3]),
    ...segment(0xda, [0]),
  ]).buffer;
}

test("lee del JPEG el tamaño, el giro, la lente y el XMP de DJI", () => {
  const xmp = `<rdf:Description drone-dji:GpsLatitude="+18.18" drone-dji:GpsLongitude="-65.82" drone-dji:RelativeAltitude="+40.10" drone-dji:GimbalYawDegree="-12.5" drone-dji:GimbalPitchDegree="-90.00"/>`;
  const head = jpegHead({ orientation: 6, xmp });
  const info = jpegInfo(head);
  assert.deepEqual([info.width, info.height, info.orientation, info.focal35], [8064, 6048, 6, 24]);
  const c = photoCamera(info, PhotoCoverage.fromXmp(info.xmp), 0.7);
  assert.deepEqual([c.position, c.altitude, c.yaw, c.pitch, c.known], [[18.18, -65.82], 40.1, -12.5, -90, true]);
  // 24 mm equivalentes son unos 0.69 anchos de foto.
  assert.ok(Math.abs(c.focal / 8064 - 0.693) < 0.001);
  // Sin el giro, y sin tocar nada más.
  const fixed = unrotatedHead(head, info);
  assert.equal(jpegInfo(fixed).orientation, 1);
  assert.equal(new Uint8Array(fixed).filter((v, i) => v !== new Uint8Array(head)[i]).length, 1);
  assert.equal(unrotatedHead(head, { ...info, orientation: 1 }), null);
  assert.equal(jpegInfo(new Uint8Array([1, 2, 3, 4]).buffer), null);
  assert.equal(photoCamera(info, null, 0.7), null);
  // A cuánto iba: DJI lo da al norte, al este y hacia abajo.
  assert.equal(c.speed, null);
  const moving = { ...info, xmp: `${info.xmp} drone-dji:FlightXSpeed="+1.5" drone-dji:FlightYSpeed="-0.3" drone-dji:FlightZSpeed="+0.2"` };
  assert.deepEqual(photoCamera(moving, PhotoCoverage.fromXmp(moving.xmp), 0.7).speed, [-0.3, 1.5, -0.2]);
  // Un archivo cortado no la rompe.
  for (let n = 0; n < head.byteLength; n += 7) jpegInfo(head.slice(0, n));
});

test("abre también los PNG, que son los cuadros sacados de un video", () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0x0f, 0, 0, 0, 0x08, 0x70, 8, 2, 0, 0, 0]);
  const info = pngInfo(png.buffer);
  assert.deepEqual([info.width, info.height, info.orientation, info.xmp], [3840, 2160, 1, ""]);
  assert.equal(pngInfo(new Uint8Array(40).buffer), null);
  assert.equal(pngInfo(png.buffer.slice(0, 20)), null);
  assert.equal(jpegInfo(png.buffer), null);
  assert.deepEqual(["a.JPG", "b.jpeg", "frame000010.png", "._a.JPG", "a.DNG", "rsmeta.db", "a.MP4"].filter(isPhoto), ["a.JPG", "b.jpeg", "frame000010.png"]);
});

test("una foto copiada en otra subcarpeta entra una sola vez, y dos distintas con el mismo nombre se quedan", async () => {
  const bytes = (seed) => Uint8Array.from({ length: 200000 }, (_, i) => (i * seed) % 251);
  const item = (folder, name, seed, lastModified = 1) => ({ folder, file: new File([bytes(seed)], name, { lastModified }) });
  const first = item("Obra", "DJI_0001.JPG", 3);
  const list = [
    first,
    item("Obra/PPK", "DJI_0001.JPG", 3),
    // Copiada otro día: cambia la fecha, no lo que trae.
    item("Obra/copia", "DJI_0001.JPG", 3, 2),
    item("Obra/video 1", "frame000001.png", 5),
    item("Obra/video 2", "frame000001.png", 7, 2),
  ];
  assert.deepEqual((await withoutCopies(list)).map((i) => i.folder), ["Obra", "Obra/video 1", "Obra/video 2"]);
  assert.deepEqual((await withoutCopies(list, [first])).map((i) => i.folder), ["Obra/video 1", "Obra/video 2"]);
  assert.deepEqual(await withoutCopies(list, list), []);
});

test("sabe en qué píxel debería salir un punto, y de vuelta", () => {
  // Mirando al norte: lo que está al este sale a la derecha y lo que está al norte, arriba.
  const [x, y] = expectedPixel(camera(), at(10, 5));
  assert.ok(Math.abs(x - (2016 + (10 / 40) * 2808)) < 0.5 && Math.abs(y - (1512 - (5 / 40) * 2808)) < 0.5, `${x}, ${y}`);
  // Mirando al este, el este queda arriba.
  const [ex, ey] = expectedPixel(camera({ yaw: 90 }), at(10, 0));
  assert.ok(Math.abs(ex - 2016) < 0.5 && ey < 1512);
  for (const pose of [{}, { yaw: 37, pitch: -60 }, { yaw: -120, pitch: -75 }]) {
    const c = camera(pose);
    const back = expectedPixel(c, pixelGround(c, 700, 2500));
    assert.ok(Math.abs(back[0] - 700) < 0.05 && Math.abs(back[1] - 2500) < 0.05, JSON.stringify(back));
  }
  assert.equal(expectedPixel(camera({ pitch: 0 }), at(0, -20)), null);
  assert.equal(pixelGround(camera({ pitch: 0 }), 2016, 100), null);
});

test("cuenta cuántos blancos pueden caer en una foto, solo para saber en cuáles buscar primero", () => {
  const points = [point(1), point(2, { position: at(8, 4) }), point(3, { position: at(27, 0) }), point(4, { position: at(300, 0) })];
  assert.equal(targetsAround(points, camera()), 3);
  assert.equal(targetsAround(points, camera({ known: false })), 0);
  assert.equal(targetsAround(points, null), 0);
});

// ---------- Comprobaciones ----------

test("deja fuera lo que no cuadra: repetido, lejos, otro dibujo, dos puntos, sin coordenadas y fotos gemelas", () => {
  const cams = new Map([["a.jpg", camera()], ["b.jpg", camera()]]);
  const center = { x: 2016, y: 1512 };
  const points = [point(1, { position: ORIGIN }), point(2, { position: at(200, 0) }), point(3), point(3, { name: "OTRO" })];
  assert.deepEqual(judge(points, [reading(1, "a.jpg", center)], cams), [null]);
  assert.deepEqual(judge(points, [reading(1, "a.jpg"), reading(1, "a.jpg")]), ["repetido", "repetido"]);
  assert.deepEqual(judge(points, [reading(2, "a.jpg", center)], cams), ["lejos"]);
  // Lo que se revisó a mano no se duda por la posición del dron, que no es exacta.
  assert.deepEqual(judge(points, [reading(2, "a.jpg", { ...center, confirmed: true })], cams), [null]);
  assert.deepEqual(judge(points, [reading(3, "a.jpg")]), ["dos puntos"]);
  assert.deepEqual(judge(points, [reading(4, "a.jpg")]), ["sin coordenadas"]);
  assert.deepEqual(judge(points, [reading(1, "a.jpg", center)], cams, new Set(["a.jpg"])), ["gemelas"]);
  const rings = ["c", "d", "e", "f", "g"].map((p) => reading(1, p, { ring: [2.5, 3.5] }));
  assert.deepEqual(judge(points, [...rings, reading(1, "h", { ring: [2.05, 3.05] })]), [null, null, null, null, null, "dibujo"]);
});

test("los números que una tapa o una rejilla pueden imitar solo valen si algo dice que ahí hay un blanco", () => {
  const cams = new Map([["a.jpg", camera()]]);
  const center = { x: 2016, y: 1512 };
  const known = [point(45, { position: ORIGIN })];
  assert.deepEqual(judge(known, [reading(45, "a.jpg", center)], cams), [null]);
  // Si la lista lo trae, se espera ese número, aunque no se sepa dónde se tomó la foto.
  assert.deepEqual(judge(known, [reading(45, "a.jpg", center)]), [null]);
  assert.deepEqual(judge([...known, point(null, { name: "SIN" })], [reading(45, "b.jpg", center)]), ["común"]);
  assert.deepEqual(judge([], [reading(45, "a.jpg", center)], cams), ["común"]);
  assert.deepEqual(judge([], [reading(45, "a.jpg", { ...center, confirmed: true })], cams), ["sin coordenadas"]);
});

test("de un número fácil de imitar se pregunta una vez por sitio, y confirmarlo en una foto vale para las demás", () => {
  // Tres fotos del mismo blanco desde otros sitios, otra cosa más grande a 15 m y una foto sin posición.
  const cams = new Map([["a", camera()], ["b", camera({ position: at(4, 0) })], ["c", camera({ position: at(0, 4) })]]);
  const seen = (photo, position, a) => {
    const [x, y] = expectedPixel(cams.get(photo), position);
    return reading(31, photo, { x, y, center: { a, b: a, angle: 0 } });
  };
  const list = [seen("a", at(1, 1), 5), seen("b", at(1.5, 1), 5.5), seen("c", at(1, 0.5), 4.8), seen("a", at(-14, 1), 5), seen("b", at(1, 1), 20), reading(31, "x", { center: { a: 6, b: 6, angle: 0 } })];
  assert.deepEqual(sameObject(list, cams).map((g) => g.map((r) => list.indexOf(r))), [[4], [5], [1, 0, 2], [3]]);
  assert.deepEqual(judge([], [list[0], list[1], list[2]], cams), ["común", "común", "común"]);
  assert.deepEqual(judge([], [list[0], { ...list[1], confirmed: true }, list[2], list[3], list[5]], cams), ["repetido", "sin coordenadas", "sin coordenadas", "repetido", "común"]);
  assert.deepEqual(judge([], [list[0], { ...list[1], confirmed: true }, list[2]], cams), ["sin coordenadas", "sin coordenadas", "sin coordenadas"]);
});

// ---------- Confianza y números que se usan ----------

/** Una lectura de la página en un sitio del suelo: el círculo como lo ve la cámara, a menos que se diga otra cosa. */
const seen = (target, photo, cam, spot, evidence, more = {}) => {
  const dot = 0.2;
  const [x, y] = expectedPixel(cam, spot);
  // Dos radios del círculo en el suelo, y de ellos la elipse de la foto.
  const step = (east, north) => expectedPixel(cam, [spot[0] + north / 111194.93, spot[1] + east / (111194.93 * Math.cos((spot[0] * Math.PI) / 180))]);
  const [[ex, ey], [nx, ny]] = [step(dot / 2, 0), step(0, dot / 2)];
  const [a, b, c, d] = [ex - x, nx - x, ey - y, ny - y];
  const [p, q, r] = [a * a + b * b, a * c + b * d, c * c + d * d];
  const [mean, half] = [(p + r) / 2, Math.hypot((p - r) / 2, q)];
  return reading(target, photo, { x, y, center: { a: Math.sqrt(mean + half), b: Math.sqrt(mean - half), angle: Math.atan2(2 * q, p - r) / 2 }, evidence, ...more });
};
const NUMBERS = [1, 5, 31, 125, 159];

test("lo que no convence se pregunta, y lo que casi seguro es otra cosa se descarta sin preguntar", () => {
  const readings = [reading(20, "a", { evidence: 12 }), reading(20, "b", { evidence: 0 }), reading(20, "c", { evidence: -4 })];
  assert.deepEqual(judge([], readings), ["sin coordenadas", "dudoso", "descartado"]);
  // Lo puesto o confirmado a mano no se duda.
  readings[2].confirmed = true;
  assert.deepEqual(judge([], [...readings, reading(20, "d")]), ["sin coordenadas", "dudoso", "sin coordenadas", "sin coordenadas"]);
  // Lo dudoso no cuenta como repetido si ese blanco ya se leyó en la misma foto.
  const twice = [reading(20, "a", { evidence: 12 }), reading(20, "a", { evidence: 1 })];
  assert.deepEqual(judge([], twice), ["sin coordenadas", "descartado"]);
});

test("la forma tiene que ser la de un círculo en el suelo según el ángulo de la cámara", () => {
  for (const [pitch, yaw] of [[-90, 0], [-60, 30], [-45, 200]]) {
    const cam = camera({ pitch, yaw });
    const cameras = new Map([["a", cam]]);
    const spot = pixelGround(cam, 1500, 1300);
    const flat = (more) => weighReadings([], [seen(20, "a", cam, spot, 0, more)], cameras).values().next().value;
    const good = flat();
    assert.ok(good > 0.7, `a ${pitch}° la forma buena da ${good}`);
    const { a, b, angle } = seen(20, "a", cam, spot, 0).center;
    // Aplastado casi a la mitad, como la mancha que se confundió con el 31 mirando recto hacia abajo.
    assert.ok(flat({ center: { a, b: 0.55 * b, angle } }) < 0.02, `a ${pitch}° acepta uno aplastado`);
    assert.ok(flat({ center: { a: 1.05 * a, b, angle } }) > 0.6, `a ${pitch}° no deja ni un 5 % de diferencia`);
  }
  // En una foto inclinada, un círculo redondo no está acostado en el suelo.
  const cam = camera({ pitch: -45 });
  const round = seen(20, "a", cam, pixelGround(cam, 1500, 1300), 0, { center: { a: 7, b: 7, angle: 0 } });
  assert.ok(weighReadings([], [round], new Map([["a", cam]])).get(round.id) < 0.5);
});

test("el tamaño de los demás blancos y el sitio también cuentan", () => {
  const cam = camera();
  const names = ["a", "b", "c", "d", "e"];
  const cameras = new Map(names.map((n) => [n, cam]));
  const good = names.slice(0, 4).map((n) => seen(20, n, cam, at(5, 5), 12));
  const confidence = (r, points = []) => weighReadings(points, [...good, r], cameras).get(r.id);
  const there = seen(20, "e", cam, at(5, 5), 0);
  const { a, b, angle } = there.center;
  assert.ok(confidence(there) >= SURE);
  assert.ok(confidence(seen(20, "e", cam, at(5, 5), 0, { center: { a: 2.5 * a, b: 2.5 * b, angle } })) < 0.5);
  // Lejos de donde sale en las otras fotos, o de sus coordenadas: la que no convence se descarta, y la clara se pregunta.
  assert.ok(confidence(seen(20, "e", cam, at(-19, -15), -3)) < 0.05);
  assert.equal(confidence(seen(20, "e", cam, at(-19, -15), 0)), 0.15);
  const placed = (position) => [point(20, { position }), ...NUMBERS.map((t) => point(t))];
  assert.ok(confidence(there, placed(at(5, 5))) >= SURE);
  // Sola contra sus coordenadas pierde; con otras cuatro fotos de acuerdo, lo que está mal es la lista.
  assert.ok(weighReadings(placed(at(-19, -15)), [there], cameras).get(there.id) < 0.5);
  assert.ok(confidence(there, placed(at(-19, -15))) >= SURE);
  assert.deepEqual(judge(placed(at(-19, -15)), [...good, there], cameras), Array(5).fill("no coincide"));
  assert.deepEqual(judge(placed(at(-19, -15)), good.slice(0, 2), cameras), ["lejos", "lejos"]);
});

test("de los números que se usan basta con menos, y los demás se descartan", () => {
  // Con cinco números es difícil que una mancha salga justo con uno; con los 161, no tanto.
  const one = [reading(125, "a", { evidence: 0 })];
  const confidence = (numbers) => weighReadings([], one, new Map(), numbers).get(one[0].id);
  assert.ok(confidence(null) < SURE && confidence(NUMBERS) >= SURE);
  assert.ok(confidence(Array.from({ length: 100 }, (_, i) => i + 60)) < SURE);
  // Si las coordenadas traen el número de todos los puntos, son esos.
  assert.ok(weighReadings(NUMBERS.map((t) => point(t)), one, new Map()).get(one[0].id) >= SURE);

  const readings = [reading(125, "a", { evidence: 12 }), reading(16, "a", { evidence: 1 }), reading(20, "a", { evidence: 12 }), reading(20, "b", { evidence: 12 }), reading(14, "b", { evidence: 9 }), reading(77, "b")];
  const problems = judgeReadings([], readings, new Map(), new Set(), { numbers: NUMBERS });
  // El 77 se puso a mano: se queda aunque no esté en la lista.
  assert.deepEqual(readings.map((r) => problems.get(r.id)), ["sin coordenadas", "descartado", "otro", "otro", "otro", "sin coordenadas"]);
  assert.ok(DROPPED.has("otro") && DROPPED.has("descartado"));
  assert.deepEqual(otherTargets(readings, problems), [{ target: 20, photos: 2 }, { target: 14, photos: 1 }]);
  // El que sale en varias fotos se avisa: quizás falta en la lista. El que sale en una, no.
  const [others] = pageWarnings({ points: [], readings, numbers: NUMBERS, problems });
  assert.deepEqual([others.kind, others.targets], ["otros", [20]]);
  assert.match(others.text, /^El 20 se lee bien en 2 fotos, pero no está/);
  // Al añadirlo vuelve, sin buscar otra vez.
  assert.equal(judgeReadings([], readings, new Map(), new Set(), { numbers: [...NUMBERS, 20] }).get(readings[2].id), "sin coordenadas");
});

test("un número fácil de imitar gana menos por estar en la lista, y sin ella vale si mide lo que los demás", () => {
  const cam = camera();
  const cameras = new Map(["a", "b"].map((n) => [n, cam]));
  const gain = (target) => {
    const one = [reading(target, "a", { evidence: -3 })];
    return weighReadings([], one, new Map(), [16]).get(one[0].id) - weighReadings([], one, new Map(), [target]).get(one[0].id);
  };
  assert.ok(gain(159) < 0 && gain(125) < gain(159));
  const others = [seen(125, "a", cam, at(5, 5), 12), seen(125, "b", cam, at(5, 5), 12), seen(1, "a", cam, at(-8, 0), 12)];
  const real = seen(159, "a", cam, at(0, -9), 9);
  const { a, b, angle } = real.center;
  const cover = seen(159, "b", cam, at(0, 9), 9, { center: { a: 1.3 * a, b: 1.3 * b, angle } });
  assert.deepEqual(judge([], [...others, real, cover], cameras).slice(3), ["sin coordenadas", "común"]);
});

/** Un trabajo entero: cuatro fotos desde las esquinas de sus blancos, todos leídos en todas. */
const job = (prefix, center, targets, { spread = 12, evidence = 12 } = {}) => {
  const from = (east, north) => [center[0] + north / 111194.93, center[1] + east / (111194.93 * Math.cos((center[0] * Math.PI) / 180))];
  const spots = targets.map((t, i) => [t, from(spread * Math.cos((2 * Math.PI * i) / targets.length), spread * Math.sin((2 * Math.PI * i) / targets.length))]);
  const cameras = new Map([[2, 2], [-2, 2], [2, -2], [-2, -2]].map(([e, n], i) => [`${prefix}${i}.jpg`, camera({ position: from(e, n) })]));
  const readings = [...cameras].flatMap(([photo, cam]) => spots.map(([t, spot]) => seen(t, photo, cam, spot, evidence)));
  return { cameras, readings, points: spots.map(([t, position]) => point(t, { position })) };
};
const FAR = [18.24, -65.88];
const counts = (work, readings) => readings.reduce((sum, r) => ((sum[work.problems.get(r.id)] = (sum[work.problems.get(r.id)] ?? 0) + 1), sum), {});

test("con las coordenadas de otro trabajo no duda de los blancos: avisa una vez y no las usa", () => {
  const [mine, other] = [job("a", ORIGIN, NUMBERS), job("b", FAR, NUMBERS)];
  const right = judgeWork({ points: mine.points, ...mine });
  assert.deepEqual([counts(right, mine.readings), right.away.size, right.sites.map((s) => s.points)], [{ null: 20 }, 0, [5]]);
  const wrong = judgeWork({ ...mine, points: other.points });
  assert.deepEqual([counts(wrong, mine.readings), wrong.away.size], [{ "otro sitio": 20 }, 5]);
  assert.equal(toOdmList(other.points, mine.readings, wrong.problems), null);
  assert.match(toReadingsCsv(other.points, mine.readings, wrong.problems), /\na0\.jpg,1,target 1,/);
  const warnings = pageWarnings({ ...wrong, points: other.points, readings: mine.readings, from: "Otro.csv" });
  assert.deepEqual(warnings.map((w) => w.kind), ["otro trabajo"]);
  assert.match(warnings[0].text, /^Las coordenadas \(«Otro\.csv»\) son de otro sitio: quedan a 9\.\d km/);
  // Lo flojo tampoco se duda por eso, ni lo confirmado se va con esas coordenadas.
  mine.readings[0].confirmed = true;
  assert.equal(judgeWork({ ...mine, points: other.points }).problems.get(mine.readings[0].id), "otro sitio");
  // Un solo punto lejos no estropea los demás.
  const [lost, ...rest] = mine.points;
  const partly = judgeWork({ ...mine, points: [{ ...lost, position: FAR }, ...rest] });
  assert.deepEqual(counts(partly, mine.readings), { "otro sitio": 4, null: 16 });
  assert.match(pageWarnings({ ...partly, points: [{ ...lost, position: FAR }, ...rest], readings: mine.readings })[0].text, /^Un punto queda lejos de las fotos y no se usa: GCP1, a 9\.\d km\.$/);
});

test("fotos de dos trabajos con los mismos números no se mezclan", () => {
  const [mine, other] = [job("a", ORIGIN, NUMBERS), job("b", FAR, NUMBERS.slice(0, 4))];
  const readings = [...mine.readings, ...other.readings];
  const cameras = new Map([...mine.cameras, ...other.cameras]);
  assert.deepEqual(photoSites(cameras).map((s) => s.photos.size), [4, 4]);
  const none = judgeWork({ points: [], readings, cameras });
  assert.deepEqual(counts(none, readings), { "sin coordenadas": 36 });
  assert.match(pageWarnings({ ...none, points: [], readings })[0].text, /^Hay fotos de 2 sitios \(4 y 4 fotos\), a 9\.\d km uno de otro/);
  const work = judgeWork({ points: mine.points, readings, cameras });
  assert.deepEqual([counts(work, mine.readings), counts(work, other.readings)], [{ null: 20 }, { "otro sitio": 16 }]);
  const lines = toOdmList(mine.points, readings, work.problems).trim().split("\n").slice(1);
  assert.ok(lines.length === 20 && lines.every((l) => /\ta\d\.jpg\t/.test(l)));
  assert.match(pageWarnings({ ...work, points: mine.points, readings })[0].text, /^4 fotos son de otro sitio, a 9\.\d km de las demás/);
  // De una foto sin posición no se sabe el sitio: no se le pone ninguna coordenada.
  const blind = reading(125, "x.jpg", { evidence: 12 });
  assert.equal(judgeWork({ points: mine.points, readings: [...readings, blind], cameras }).problems.get(blind.id), "otro sitio");
  assert.equal(judgeWork({ points: mine.points, readings: [...mine.readings, blind], cameras: mine.cameras }).problems.get(blind.id), null);
});

test("si las fotos ponen los blancos lejos de sus coordenadas, avisa de la lista y no pregunta por cada uno", () => {
  const mine = job("a", ORIGIN, NUMBERS);
  const points = mine.points.map((p) => (p.target === 125 ? { ...p, position: at(60, 0) } : p));
  const work = judgeWork({ ...mine, points });
  assert.deepEqual(counts(work, mine.readings), { null: 16, "no coincide": 4 });
  assert.deepEqual([...work.moved.keys()], [125]);
  const [warning] = pageWarnings({ ...work, points, readings: mine.readings });
  assert.deepEqual([warning.kind, warning.targets], ["no coincide", [125]]);
  assert.match(warning.text, /el 125 \(GCP125\) sale a \d\d m de donde dicen\. No va en el archivo/);
  assert.doesNotMatch(toOdmList(points, mine.readings, work.problems), /GCP125/);
  // Dos números cambiados entre sí se arreglan con un toque.
  const swapped = mine.points.map((p) => ({ ...p, target: { 1: 125, 125: 1 }[p.target] ?? p.target }));
  const again = judgeWork({ ...mine, points: swapped });
  const kinds = pageWarnings({ ...again, points: swapped, readings: mine.readings }).map((w) => w.kind);
  assert.ok(kinds[0] === "cambiados" && !kinds.includes("no coincide"));
  assert.ok(mine.readings.every((r) => !TO_REVIEW.has(again.problems.get(r.id))));
});

test("si los sectores se cuentan al revés, avisa eso en vez de ofrecer números que no son", () => {
  // Los que en espejo son otro número: los simétricos no dicen nada.
  const numbers = Array.from({ length: 40 }, (_, i) => i + 1).filter((t) => mirrorTarget(t) > 40).slice(0, 4);
  const readings = numbers.flatMap((t) => ["a", "b"].map((p) => reading(mirrorTarget(t), p, { evidence: 12 })));
  assert.equal(readings.length, 8);
  const problems = judgeReadings([], readings, new Map(), new Set(), { numbers });
  assert.deepEqual(pageWarnings({ points: [], readings, numbers, problems }).map((w) => w.kind), ["espejo"]);
});

test("el tamaño de los blancos sale de tres lecturas o más", () => {
  const cams = new Map(["a", "b", "c"].map((p) => [p, camera()]));
  const small = (p) => reading(5, p, { center: { a: 5, b: 5, angle: 0 } });
  assert.ok(dotSize(["a", "b", "c"].map(small), cams) > 0);
  assert.equal(dotSize([small("a")], cams), null);
});

test("la posición del dron ni aprueba una mancha ni descarta sola un blanco claro", () => {
  // Un número fácil de imitar que se ve dudoso: caer cerca de sus coordenadas no basta para usarlo sin preguntar.
  const cams = new Map([["a", camera()]]);
  const near = reading(31, "a", { evidence: -4.5 });
  const [x, y] = expectedPixel(camera(), at(3, 0));
  const there = [point(31, { position: at(3, 0) })];
  const doubt = { ...near, x, y };
  assert.equal(judgeReadings(there, [doubt], cams, new Set(), { numbers: [31] }).get(doubt.id), "dudoso");
  // Uno que se ve claro y cae muy lejos de sus coordenadas se pregunta: el GPS solo no lo descarta.
  const far = [point(5, { position: at(60, 0) })];
  for (const evidence of [0, 3, 12]) {
    const clear = reading(5, "a", { evidence });
    assert.equal(judgeReadings(far, [clear], cams, new Set(), { numbers: [5] }).get(clear.id), "lejos", `${evidence}`);
  }
});

test("un número sin coordenadas que sale lejos de las otras fotos tampoco convence", () => {
  const cams = new Map([["a", camera()], ["b", camera()], ["c", camera({ position: at(300, 0) })]]);
  const center = { x: 2016, y: 1512 };
  assert.deepEqual(judge([], ["a", "b", "c"].map((p) => reading(5, p, center)), cams), ["sin coordenadas", "sin coordenadas", "lejos"]);
});

test("nota cuando los sectores parecen contados al revés", () => {
  const points = [1, 2, 3].map((t) => point(t));
  assert.equal(looksMirrored(points, [12, 1, 2, 3]), false);
  assert.equal(looksMirrored(points, [12]), true);
  assert.equal(looksMirrored(points, [1, 2, 3]), false);
  assert.equal(looksMirrored([], [12]), false);
});

test("los avisos dicen lo que falta antes de descargar", () => {
  const points = [point(1), point(2), point(7, { elevation: null }), point(20, { check: true }), point(3), point(3, { name: "OTRO" }), point(null, { name: "SIN" })];
  const readings = [...["a", "b", "c"].map((p) => reading(1, p)), reading(2, "a"), reading(99, "a"), reading(7, "a"), reading(7, "b"), reading(7, "c")];
  const problems = judgeReadings(points, readings, new Map());
  const list = pageWarnings({ points, readings, problems, twins: new Set(), turned: 2 });
  assert.deepEqual(list.map((w) => w.kind), ["dos puntos", "sin coordenadas", "sin número", "sin elevación", "no salen", "pocas fotos", "pocos puntos", "giradas"]);
  assert.match(list[0].text, /GCP3 y OTRO tienen el mismo blanco, el 3/);
  assert.match(list[1].text, /^El blanco 99 no tiene coordenadas/);
  assert.match(list[4].text, /20 \(GCP20\)/);
  assert.match(list[5].text, /2 \(GCP2\), 1 foto\./);
  assert.deepEqual(pageWarnings({ points: [], readings: [], problems: new Map() }), []);
  assert.deepEqual(pageWarnings({ points: [], readings: [reading(1, "a")], problems: new Map() }).map((w) => w.kind), ["puntos"]);
});

// ---------- Archivos ----------

test("gcp_list.txt: sistema, tabuladores, longitud primero y el píxel como lo cuenta OpenDroneMap", () => {
  const points = [point(1, { name: "Muro norte", position: [18.18, -65.82], elevation: 12.345 }), point(2, { check: true }), point(3, { elevation: null }), point(4)];
  const readings = [reading(1, "DJI 1.JPG", { x: 1000.5, y: 20.25 }), reading(1, "A.JPG"), reading(2, "A.JPG"), reading(3, "A.JPG"), reading(4, "A.JPG"), reading(4, "A.JPG"), reading(8, "A.JPG")];
  const problems = judgeReadings(points, readings, new Map());
  assert.equal(
    toOdmList(points, readings, problems),
    "EPSG:4326\n" +
      "-65.820000000\t18.180000000\t12.3450\t100.00\t200.00\tA.JPG\tMuro_norte\n" +
      "-65.820000000\t18.180000000\t12.3450\t1000.00\t19.75\tDJI%201.JPG\tMuro_norte\n",
  );
  // Los de comprobación van aparte: si OpenDroneMap los usa para ajustar, ya no comprueban nada.
  const checks = toOdmList(points, readings, problems, { checks: true });
  assert.match(checks, /^EPSG:4326\n-65\.8\d+\t18\.18\d+\t10\.0000\t100\.00\t200\.00\tA\.JPG\tCHK-GCP2\n$/);
  assert.equal(toOdmList([], readings, problems), null);
  const metric = { ...point(1), position: null, x: 200000.5, y: 2010000.25 };
  assert.equal(toOdmList([metric], [readings[1]], new Map(), { crs: "EPSG:32620" }), "EPSG:32620\n200000.5000\t2010000.2500\t10.0000\t100.00\t200.00\tA.JPG\tGCP1\n");
});

test("el CSV lleva todas las lecturas buenas, con el píxel desde la esquina", () => {
  const points = [point(1, { name: "A, B" })];
  const readings = [reading(20, "b.jpg"), reading(1, "a.jpg", { x: 10.1234, y: 20 }), reading(3, "c.jpg"), reading(3, "c.jpg")];
  assert.equal(toReadingsCsv(points, readings, judgeReadings(points, readings, new Map())), 'photo,target,name,x,y\na.jpg,1,"A, B",10.123,20.000\nb.jpg,20,target 20,100.500,200.500\n');
});

// ---------- Imprimir ----------

test("el círculo sale de 12 píxeles o más a la altura del vuelo", () => {
  for (const [size, altitude, dot] of [["48mp", 40, 90], ["48mp", 20, 45], ["12mp", 40, 175], ["48mp", 5, 15]]) {
    const gsd = MapPlanner.gsd(droneCamera("mini4pro", size), altitude);
    assert.equal(dotForGsd(gsd), dot);
    assert.ok(dot / 10 / gsd >= 12 && (dot - 5) / 10 / gsd < 12);
  }
  assert.deepEqual(printSheets(45), { cols: 1, rows: 1, side: 180 });
  assert.deepEqual(printSheets(90), { cols: 2, rows: 2, side: 360 });
  assert.equal(printSheets(175).cols * printSheets(175).rows, 12);
});

test("lee los números que se quieren imprimir", () => {
  assert.deepEqual(parseNumbers("1-5, 8 12;3"), [1, 2, 3, 4, 5, 8, 12]);
  assert.deepEqual(parseNumbers("158 - 200, 0, x, 7"), [7, 158, 159, 160, 161]);
  assert.deepEqual(parseNumbers(""), []);
});

test("el dibujo tiene un arco por cada grupo de sectores negros, y las hojas parten el blanco sin repetirlo", () => {
  // El 1 es el 000001000111: tres sectores seguidos y uno suelto.
  assert.equal(codeOf(1), 0b000001000111);
  assert.equal(targetPath(1, 10).match(/M/g).length, 3);
  assert.equal(targetPath(161, 10).match(/M/g).length, 3);
  assert.equal(targetPath(0, 10), "");
  // El primer sector empieza a las 3 en punto y sube: en el SVG, la y negativa.
  assert.match(targetPath(1, 10), /ZM35 0A35 35 0 0 0 0 -35L0 -22.5/);
  assert.match(sheetSvg(1, 45, 0, 0), /Círculo de 45 mm/);
  const shifts = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([c, r]) => /<g transform="translate\((\S+) (\S+)\)">/.exec(sheetSvg(1, 90, c, r)).slice(1).map(Number));
  assert.deepEqual(shifts.map((s) => s.map((v) => Math.round(v * 10) / 10)), [[10, 10], [-185.9, 10], [10, -249.4], [-185.9, -249.4]]);
});
