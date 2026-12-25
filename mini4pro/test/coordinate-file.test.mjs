// Leer y escribir las coordenadas de un agrimensor: los mismos archivos y números que CoordinateFileTest.kt.
// Las latitudes y longitudes que se esperan salen de PROJ.
// Correr con: node --test mini4pro/test/coordinate-file.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { CoordinateFile, MAX_POINTS } from "../coordinate-file.js";

/** San Juan: ahí el norte y el este del State Plane se parecen y sirven al revés. */
const SAN_JUAN = [18.4655394, -66.1057355];
const point = (name, position, elevation = null, check = false, target = null) => ({ name, position, elevation, check, target });

test("el CSV de esta app: se lee igual que se escribió", () => {
  const points = [
    point("GCP1", [18.220833333, -66.590149111], 100.5, false, 5),
    point('Casa, "vieja"', [18.221833333, -66.591149111], null, true),
    point("GCP3", [18.222833333, -66.592149111], -0.25),
  ];
  const text = CoordinateFile.write(points);
  assert.equal(
    text,
    'name,lat,lon,elevation,check,target\nGCP1,18.220833333,-66.590149111,100.5,0,5\n"Casa, ""vieja""",18.221833333,-66.591149111,,1,\nGCP3,18.222833333,-66.592149111,-0.25,0,\n',
  );
  const read = CoordinateFile.read(text);
  assert.deepEqual(read.points, points);
  assert.equal(read.system, "geo");
  assert.equal(read.order, "ne");
  assert.equal(read.header, true);
  assert.equal(read.ambiguous, false);
  assert.deepEqual(read.notes, []);
});

test("en cada sistema vuelve al mismo sitio, a la décima de milímetro", () => {
  const points = [point("A", SAN_JUAN, 12.3456, false, 161), point("B", [18.466441237, -66.104787047], 0, true)];
  for (const system of ["geo", "pr_m", "pr_ft", "utm19", "utm20"]) {
    for (const style of ["names", "metashape"]) {
      const read = CoordinateFile.read(CoordinateFile.write(points, { system, style }), { system });
      read.points.forEach((p, i) => {
        assert.ok(Math.abs(p.position[0] - points[i].position[0]) < 2e-9, `${system} ${style}: ${p.position}`);
        assert.ok(Math.abs(p.position[1] - points[i].position[1]) < 2e-9, `${system} ${style}: ${p.position}`);
        assert.ok(Math.abs(p.elevation - points[i].elevation) < 1e-4, `${system} ${style}: ${p.elevation}`);
      });
    }
  }
  assert.equal(
    CoordinateFile.write(points, { system: "pr_ft" }),
    "name,north_ftus,east_ftus,elevation_ftus,check,target\nA,885840.9303,769690.4513,40.5039,0,161\nB,886169.0138,770018.5346,0,1,\n",
  );
  assert.equal(CoordinateFile.write(points, { system: "utm19", style: "metashape" }), "label,x,y,z\ntarget 161,805685.0039,2044139.1622,12.3456\nB,805783.6458,2044240.6509,0\n");
});

test("sin encabezado: P, N, E, Z, D de un agrimensor, en pies y en metros", () => {
  const feet = CoordinateFile.read("1,840855.1705,372996.3846,41.01,GCP BLANCO 7\n2,840955.1705,373096.3846,41.52,CHECK POINT\n");
  assert.equal(feet.system, "pr_ft");
  assert.equal(feet.order, "ne");
  assert.equal(feet.elevationUnit, "ft");
  assert.equal(feet.ambiguous, false);
  assert.deepEqual(feet.points, [point("1", [18.3402, -67.2499], 12.499873, false, 7), point("2", [18.340476605, -67.249612923], 12.655321, true)]);
  const utm = CoordinateFile.read("GCP1\t754854.557\t2016294.498\t100.10\r\nGCP2\t754954.557\t2016394.498\t99.90\r\n");
  assert.equal(utm.system, "utm19");
  assert.equal(utm.order, "en");
  assert.deepEqual(utm.points, [point("GCP1", [18.220833331, -66.590149115], 100.1), point("GCP2", [18.221724484, -66.589191711], 99.9)]);
});

test("donde el norte y el este sirven al revés decide la misión, y sin misión se pregunta", () => {
  const north = "1,270004.8556,234602.1188,12.34\n2,270104.8556,234702.1188,12.5\n";
  const east = "1,234602.1188,270004.8556,12.34\n2,234702.1188,270104.8556,12.5\n";
  const alone = CoordinateFile.read(north);
  assert.equal(alone.order, "ne");
  assert.equal(alone.ambiguous, true);
  const first = CoordinateFile.read(north, { near: SAN_JUAN });
  assert.equal(first.order, "ne");
  assert.equal(first.ambiguous, false);
  const second = CoordinateFile.read(east, { near: SAN_JUAN });
  assert.equal(second.order, "en");
  assert.equal(second.ambiguous, false);
  assert.deepEqual(second.points, first.points);
  assert.deepEqual(first.points[0].position, SAN_JUAN);
  // Lo que se escoge a mano manda.
  const forced = CoordinateFile.read(north, { near: SAN_JUAN, order: "en" });
  assert.equal(forced.order, "en");
  assert.equal(forced.ambiguous, false);
  assert.deepEqual(forced.points[0].position, [18.14482083, -65.771770852]);
});

test("en español, con punto y coma, coma decimal y unidades en el encabezado", () => {
  const read = CoordinateFile.read("Levantamiento Finca Norte\nPunto;Este (pies);Norte (pies);Cota (pies);Tipo\nBM 1;769690,4513;885840,9303;40,5;Comprobación\nBM 2;769790,4513;885940,9303;41,5;Control\n");
  assert.equal(read.system, "pr_ft");
  assert.equal(read.order, "en");
  assert.equal(read.elevationUnit, "ft");
  assert.deepEqual(read.points, [point("BM 1", [18.4655394, -66.1057355], 12.344425, true), point("BM 2", [18.465814281, -66.105446412], 12.649225, false)]);
  assert.equal(read.skipped, 0);
});

test("grados, minutos y segundos, espacios, comillas y miles", () => {
  assert.deepEqual(CoordinateFile.read("P1,18°13'15.0\"N,66°35'24.5368\"W,30\n").points, [point("P1", [18.220833333, -66.590149111], 30)]);
  assert.deepEqual(CoordinateFile.read("GCP 1   18.2208333  -66.5901491   100.5\nGCP 2   18.2218333  -66.5911491   101.5\n").points, [
    point("GCP 1", [18.2208333, -66.5901491], 100.5),
    point("GCP 2", [18.2218333, -66.5911491], 101.5),
  ]);
  assert.deepEqual(CoordinateFile.read('Pto,Norte,Este,Elev,Desc\n101,"256,293.1685","113,689.5254",12.3,target 9\n').points, [point("101", [18.3402, -67.2499], 12.3, false, 9)]);
  assert.deepEqual(CoordinateFile.read("256293.1685 113689.5254 10.2 GCP1\n").points, [point("GCP1", [18.3402, -67.2499], 10.2)]);
});

test("un CSV de Metashape con su sistema", () => {
  const text =
    '#CoordinateSystem: PROJCS["NAD83 / UTM zone 19N",GEOGCS["NAD83",AUTHORITY["EPSG","4269"]],AUTHORITY["EPSG","26919"]]\n#Label,X/Easting,Y/Northing,Z/Altitude,Error_(m),X_error,Y_error,Z_error\ntarget 12,754854.5574,2016294.4983,100.1,0.02,0.01,0.01,0.01\n#Total Error,0.01\n';
  const read = CoordinateFile.read(text);
  assert.equal(read.system, "utm19");
  assert.equal(read.order, "en");
  assert.deepEqual(read.points, [point("target 12", [18.220833333, -66.590149111], 100.1, false, 12)]);
});

test("las dos alturas de un receptor GNSS: se dice cuál se tomó y se puede cambiar", () => {
  const text = "ID,Remarks,Latitude,Longitude,Elevation,Ortho Height\n1.0,target 125,18.2,-65.9,75.396,117.4\n2.0,,18.2001,-65.9,75.4,117.5\n";
  const read = CoordinateFile.read(text);
  assert.equal(read.height, "ellipsoid");
  assert.deepEqual(read.points.map((p) => [p.name, p.elevation, p.target]), [["1", 75.396, 125], ["2", 75.4, null]]);
  const sea = CoordinateFile.read(text, { height: "sea" });
  assert.equal(sea.height, "sea");
  assert.deepEqual(sea.points.map((p) => p.elevation), [117.4, 117.5]);
  // Donde la otra es la elipsoidal, «Elevation» es la del nivel del mar.
  const other = "Name,Easting,Northing,Elevation,Description,Longitude,Latitude,Ellipsoidal height\nA,200000,2010000,28,blanco 5,-65.9,18.2,-14\n";
  assert.deepEqual([null, "sea", "ellipsoid"].map((height) => CoordinateFile.read(other, { height })).map((r) => [r.height, r.points[0].elevation, r.points[0].target]), [["sea", 28, 5], ["sea", 28, 5], ["ellipsoid", -14, 5]]);
  // Con una sola no hay nada que escoger.
  const one = CoordinateFile.read("name,lat,lon,ortho_height_ft\nA,18.2,-65.9,100\n", { height: "ellipsoid" });
  assert.deepEqual([one.height, one.elevationUnit, one.points[0].elevation], [null, "ft", 30.480061]);
  assert.deepEqual(CoordinateFile.read("name,lat,lon,target\nA,18.2,-65.9,200\nB,18.2,-65.91,0\n").notes, ["El blanco 200 no existe: van del 1 al 161."]);
});

test("lo que viene raro se arregla y se dice", () => {
  const swapped = CoordinateFile.read("name,lat,lon\nX,-66.59,18.22\n");
  assert.deepEqual(swapped.points, [point("X", [18.22, -66.59])]);
  assert.match(swapped.notes[0], /cambiados el norte y el este/);
  const unsigned = CoordinateFile.read("Pt,Lat,Long\nX,18.22,66.59\n");
  assert.deepEqual(unsigned.points, [point("X", [18.22, -66.59])]);
  assert.match(unsigned.notes[0], /se tomó como oeste/);
  const repeated = CoordinateFile.read("A,18.22,-66.59,1\na,18.23,-66.58,2\n,18.24,-66.57,3\nfin del archivo\n");
  assert.deepEqual(repeated.points.map((p) => p.name), ["A", "a (2)", "GCP3"]);
  assert.deepEqual(repeated.notes, ["Había un nombre repetido: se le puso un número.", "Una línea no se entendió y se saltó."]);
  assert.match(CoordinateFile.read("# EPSG:3991\nP,N,E\nA,200000,500000\n").notes[0], /sistema antiguo/);
  const many = CoordinateFile.read(Array.from({ length: MAX_POINTS + 5 }, (_, i) => `P${i},18.2,-66.5`).join("\n"));
  assert.equal(many.points.length, MAX_POINTS);
  assert.equal(many.notes.length, 1);
});

test("lo que no son coordenadas no se inventa", () => {
  for (const text of ["", "hola\nmundo\n", "a,b\nc,d\n", "P1,200,5000,3\nP2,210,5100,3\n"]) {
    const read = CoordinateFile.read(text);
    assert.equal(read.system, null, text);
    assert.deepEqual(read.points, []);
  }
  // Fuera de Puerto Rico, la latitud y la longitud sí.
  const florida = CoordinateFile.read("P1,28.5,-81.4,30\n");
  assert.equal(florida.system, "geo");
  assert.deepEqual(florida.points, [point("P1", [28.5, -81.4], 30)]);
});

test("juntar con los que ya había: el mismo nombre se actualiza sin perder lo que el archivo no trae", () => {
  const before = [point("GCP1", [18.2, -66.5], null, false, 3), point("GCP2", [18.21, -66.51], 5, true)];
  const read = CoordinateFile.read("name,lat,lon,elevation\ngcp1,18.2000001,-66.5000001,10\nNuevo,18.22,-66.52,11\n");
  const merged = CoordinateFile.merge(before, read);
  assert.deepEqual(merged, {
    points: [point("GCP1", [18.2000001, -66.5000001], 10, false, 3), point("GCP2", [18.21, -66.51], 5, true), point("Nuevo", [18.22, -66.52], 11)],
    updated: 1,
    added: 1,
  });
});

test("los acentos llegan bien en UTF-8, en UTF-16 y en la codificación de Windows; un .xlsx se dice", () => {
  const text = "Señal 1,18.2,-66.5\n";
  const utf16 = (little) => {
    const bytes = [0xfeff, ...[...text].map((c) => c.charCodeAt(0))].flatMap((n) => (little ? [n & 255, n >> 8] : [n >> 8, n & 255]));
    return Uint8Array.from(bytes);
  };
  assert.equal(CoordinateFile.decode(new TextEncoder().encode(text)), text);
  assert.equal(CoordinateFile.decode(utf16(true)), text);
  assert.equal(CoordinateFile.decode(utf16(false)), text);
  assert.equal(CoordinateFile.decode(Uint8Array.from([...text].map((c) => c.charCodeAt(0)))), text);
  assert.equal(CoordinateFile.read(text).points[0].name, "Señal 1");
  const excel = CoordinateFile.read("PK\u0003\u0004 1,18.2,-66.5\n");
  assert.equal(excel.points.length, 0);
  assert.deepEqual(excel.notes, ["Es un libro de Excel: ábrelo y guárdalo como CSV."]);
});
