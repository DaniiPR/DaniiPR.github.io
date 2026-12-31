// La lista de vuelos por carpeta, lo que se recuerda de cada uno y sus miniaturas, con carpetas inventadas.
// Correr con: node --test mini4pro/test/vuelos.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { droppedFolders } from "../dropped.js";
import { LOOSE, createLibrary, dayIn, dayText, filesNamed, filesOf, flightsIn, photoKey, readRecord, readable } from "../flight-library.js";
import { fieldIn, fileMark, readSetup, setupOf, wasEdited } from "../gcp-setup.js";
import { shortName } from "../photo-grid.js";
import { previewsIn } from "../photo-preview.js";

const CSV = "name,lat,lon,elevation,target\n1,18.1,-65.9,75.1,125\n2,18.1001,-65.9,75.2,159\n3,18.1001,-65.9001,75.3,31\n";
const LOG = "time,latitude,longitude,elevation\n" + Array.from({ length: 300 }, (_, i) => `${i},${18.1 + i * 1e-6},-65.9,30`).join("\n");

/** Una carpeta como las que da el navegador, en memoria. `permit`: lo que contesta. */
function folder(name, inside = {}, permit = { now: "granted" }) {
  const ask = { queryPermission: async () => permit.now, requestPermission: async () => (permit.now = permit.ask ?? permit.now) };
  const entry = (key, value) => (typeof value === "string" ? { kind: "file", name: key, getFile: async () => new File([value], key), ...ask } : value);
  const self = {
    kind: "directory",
    name,
    inside,
    ...ask,
    async *values() {
      if (inside.gone) throw new Error("no está");
      for (const [key, value] of Object.entries(inside)) yield entry(key, value);
    },
    async getDirectoryHandle(key) {
      if (inside[key]?.kind !== "directory") throw new Error("no está");
      return inside[key];
    },
    getFileHandle: async (key) => entry(key, inside[key]),
    isSameEntry: async (other) => other === self,
    async resolve(other) {
      for (const [key, value] of Object.entries(inside)) {
        if (value === other) return [key];
        const deep = value?.kind === "directory" ? await value.resolve(other) : null;
        if (deep) return [key, ...deep];
      }
      return null;
    },
  };
  return self;
}
const notebook = () => {
  const kept = new Map();
  return { kept, get: async (key) => kept.get(key) ?? null, set: async (key, value) => (value == null ? kept.delete(key) : kept.set(key, value), true) };
};
const photos = (n, text, day) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`DJI_${day}1200${10 + i}_${String(i + 1).padStart(4, "0")}_D.JPG`, text + ".".repeat(i)]));
function flights(permit) {
  const one = folder("Casa Uno", { ...photos(6, "x", "20261103"), "puntos.csv": CSV, "registro.csv": LOG, "nota.txt": "hola", frames: folder("frames", { "a_1.png": "11", "a_2.png": "222" }, permit) }, permit);
  return folder("DJI", { "Casa Uno": one, "Casa Dos": folder("Casa Dos", photos(5, "dos", "20250102"), permit), vacia: folder("vacia", {}, permit), ...photos(1, "suelta", "20240101") }, permit);
}

test("vuelos: cada carpeta es uno, el más nuevo primero, y las vacías no salen", async () => {
  const found = await flightsIn(flights());
  assert.deepEqual(
    found.map(({ name, photos: n, fields, day, loose, path }) => [name, n, fields, day, loose, path.join("/")]),
    [
      ["Casa Uno", 8, 2, "20261103", false, "DJI/Casa Uno"],
      ["Casa Dos", 5, 0, "20250102", false, "DJI/Casa Dos"],
      ["Fotos sueltas", 1, 0, "20240101", true, "DJI"],
    ],
  );
  assert.match((await found[0].cover.getFile()).name, /_0004_D/);
  assert.equal(dayText("20261103"), "3 nov 2026");
  assert.equal(dayIn("DJI_0001.JPG"), null);
  assert.equal(shortName("DJI_20261103120010_0957_D.JPG"), "0957");
  assert.equal(shortName("casa_12.png"), "casa_12");
});

test("vuelos: de una carpeta salen sus fotos y sus CSV, también los de adentro, y las sueltas se buscan por nombre", async () => {
  const root = flights();
  const items = await filesOf(root.inside["Casa Uno"], ["DJI", "Casa Uno"]);
  assert.equal(items.filter((i) => /\.(jpg|png)$/i.test(i.file.name)).length, 8);
  assert.deepEqual(items.filter((i) => i.file.name.endsWith(".csv")).map((i) => i.file.name), ["puntos.csv", "registro.csv"]);
  assert.deepEqual([...new Set(items.map((i) => i.folder))], ["DJI/Casa Uno", "DJI/Casa Uno/frames"]);
  assert.ok(items.every((i) => i.handle));
  assert.deepEqual((await filesNamed(root, new Set(["a_2.png"]))).map((i) => [i.folder, photoKey(i.file)]), [["DJI/Casa Uno/frames", "3|a_2.png"]]);
});

test("vuelos: la carpeta se encuentra otra vez, y dice si falta el permiso o si ya no está", async () => {
  const permit = { now: "granted", ask: "granted" };
  const root = flights(permit);
  const memory = notebook();
  const library = createLibrary(memory);
  await library.setRoot(root);
  assert.deepEqual(await library.add(root.inside["Casa Uno"].inside.frames), ["DJI", "Casa Uno", "frames"]);
  assert.equal((await library.find(["DJI", "Casa Dos"])).folder.name, "Casa Dos");
  assert.equal((await library.find(["DJI"])).loose, true);
  assert.equal((await library.find(["DJI", "Otra"])).state, "gone");
  // Dos carpetas de otro sitio con el mismo nombre no se confunden, y la misma no se guarda dos veces.
  const [a, b] = [folder("100MEDIA", photos(1, "a", "20260101")), folder("100MEDIA", photos(2, "b", "20260101"))];
  assert.deepEqual([await library.add(a), await library.add(b), await library.add(a)], [["100MEDIA"], ["100MEDIA (2)"], ["100MEDIA"]]);
  assert.equal((await library.find(["100MEDIA (2)"])).folder, b);
  // Al volver otro día el navegador pide permiso.
  permit.now = "prompt";
  const later = createLibrary(memory);
  assert.equal((await later.find(["DJI", "Casa Uno"])).state, "ask");
  assert.equal((await later.find(["DJI", "Casa Uno"], true)).state, "ready");
  root.inside["Casa Uno"].inside.gone = "1";
  assert.equal((await later.find(["DJI", "Casa Uno"])).state, "gone");
  assert.equal(await readable({}), false);
});

test("vuelos: cada página guarda su parte y no borra la de la otra", async () => {
  const library = createLibrary(notebook());
  const path = ["DJI", "Casa Uno"];
  library.remember(path, { off: ["3|a.JPG"], photos: 8 });
  library.remember(path, { points: { numbers: "1-5" } });
  library.remember(path, { off: ["3|a.JPG", "4|b.JPG"], skip: ["DJI/Casa Uno/frames"] });
  assert.deepEqual(await library.recall(path), { folders: [], skip: ["DJI/Casa Uno/frames"], photos: 8, off: ["3|a.JPG", "4|b.JPG"], loose: [], points: { numbers: "1-5" } });
  assert.equal(await library.last(), null);
  await library.setLast(LOOSE);
  assert.deepEqual(await library.last(), LOOSE);
  // Lo que no sirve se deja fuera.
  assert.deepEqual(readRecord({ folders: [["A"], [], [3], "x"], skip: [4], photos: -4, off: ["sin tamaño", 4, "5|b.jpg"], loose: "x", points: 3 }), { folders: [["A"]], skip: [], photos: 0, off: ["5|b.jpg"], loose: [], points: null });
  assert.deepEqual(readRecord(null), { folders: [], skip: [], photos: 0, off: [], loose: [], points: null });
});

test("vuelos: sin donde guardar, no recuerda nada y no falla", async () => {
  const library = createLibrary();
  await library.setRoot(flights());
  await library.remember(["DJI"], { off: ["1|a"] });
  assert.equal((await library.recall(["DJI"])).off.length, 0);
  assert.equal(await library.last(), null);
  assert.equal((await library.find(["DJI", "Casa Dos"])).state, "ready");
});

test("vuelos: lo soltado separa las carpetas que se pueden recordar de los archivos", async () => {
  const kept = folder("Casa Dos");
  const file = { isFile: true, name: "b.csv", file: (ok) => ok({ name: "b.csv" }) };
  const handle = { kind: "file", name: "b.csv" };
  const tree = { isDirectory: true, name: "vieja", createReader: () => { const parts = [[{ isFile: true, name: "a.jpg", file: (ok) => ok({ name: "a.jpg" }) }], []]; return { readEntries: (ok) => ok(parts.shift()) }; } };
  const items = [
    { webkitGetAsEntry: () => ({ isDirectory: true, name: "Casa Dos" }), getAsFileSystemHandle: async () => kept },
    { webkitGetAsEntry: () => file, getAsFileSystemHandle: async () => handle },
    // Un navegador que no deja recordarla, o una carpeta que Chrome no permite.
    { webkitGetAsEntry: () => tree, getAsFileSystemHandle: async () => { throw new Error("no se puede"); } },
  ];
  assert.deepEqual(await droppedFolders({ items }), { folders: [kept], items: [{ file: { name: "b.csv" }, folder: "", source: handle }, { file: { name: "a.jpg" }, folder: "vieja" }] });
  assert.deepEqual(await droppedFolders({ items: [], files: [{ name: "c.jpg" }] }), { folders: [], items: [{ file: { name: "c.jpg" }, folder: "" }] });
});

test("vuelos: el CSV de los blancos se reconoce entre los demás de la carpeta, si hay uno solo", async () => {
  const items = (await filesOf(flights().inside["Casa Uno"])).filter((i) => i.file.name.endsWith(".csv"));
  const found = await fieldIn(items);
  assert.equal(found.item.file.name, "puntos.csv");
  assert.deepEqual(found.points.map((p) => p.target), [125, 159, 31]);
  assert.equal(await fieldIn([...items, { file: new File([CSV], "otros.csv") }]), null);
  assert.equal(await fieldIn([]), null);
});

test("vuelos: las coordenadas y lo que se escogió vuelven como estaban, y se sabe si el archivo cambió", () => {
  const file = new File([CSV], "puntos.csv", { lastModified: 5000 });
  const handle = { kind: "file" };
  const state = {
    numbers: "1-5",
    points: [{ name: "1", position: [18.1, -65.9], x: null, y: null, elevation: 33.1, check: true, target: 125, heights: { ellipsoid: 75.1, sea: 33.1 } }],
    projected: false,
    crs: "",
    pointsFrom: "puntos.csv",
    height: "sea",
    inverted: true,
    clockwise: true,
    pointsFile: fileMark(file, handle, "DJI/Casa Uno"),
    flight: "DJI/Casa Uno",
  };
  assert.deepEqual(readSetup(setupOf(state)), state);
  assert.equal(wasEdited(state.pointsFile, file), false);
  assert.equal(wasEdited(state.pointsFile, new File([CSV + "\n"], "puntos.csv", { lastModified: 5000 })), true);
  // Lo que guardaban las versiones de antes: sin archivo, sin vuelo y sin tipo de blanco.
  const old = readSetup({ numbers: "7", points: [{ name: "A", position: [18, "x"], target: 999 }, null], projected: true, crs: "32619", from: "a.csv", height: "otra" });
  assert.deepEqual(old, { numbers: "7", projected: true, points: [{ name: "A", position: null, x: null, y: null, elevation: null, check: false, target: null }], height: null, crs: "32619", pointsFrom: "a.csv", inverted: false, clockwise: false, pointsFile: null, flight: "" });
  assert.equal(readSetup(null), null);
  assert.deepEqual(readSetup({}).points, []);
});

test("vuelos: la miniatura sale de la foto sin abrirla entera, y una sin copias no da error", () => {
  const bytes = new Uint8Array(400);
  const v = new DataView(bytes.buffer);
  v.setUint16(0, 0xffd8);
  // Un EXIF con el giro en la primera tabla y la copia de 160 en la segunda.
  v.setUint16(2, 0xffe1);
  v.setUint16(4, 200);
  v.setUint32(6, 0x45786966);
  const tiff = 12;
  v.setUint16(tiff, 0x4949);
  v.setUint32(tiff + 4, 8, true);
  v.setUint16(tiff + 8, 1, true);
  v.setUint16(tiff + 10, 0x112, true);
  v.setUint16(tiff + 18, 1, true);
  v.setUint32(tiff + 22, 30, true);
  v.setUint16(tiff + 30, 2, true);
  v.setUint16(tiff + 32, 0x201, true);
  v.setUint32(tiff + 40, 80, true);
  v.setUint16(tiff + 44, 0x202, true);
  v.setUint32(tiff + 52, 50, true);
  assert.deepEqual(previewsIn(bytes.buffer), { small: { at: tiff + 80, bytes: 50 }, big: null, turned: false });
  v.setUint16(tiff + 18, 6, true);
  assert.equal(previewsIn(bytes.buffer).turned, true);
  for (const other of [new Uint8Array(0), new Uint8Array(10), bytes.slice(0, 60)]) assert.equal(previewsIn(other.buffer).small, null);
});

test("vuelos: las tres páginas usan la misma lista y la misma versión de cada archivo", () => {
  const read = (name) => readFileSync(new URL("../" + name, import.meta.url), "utf8");
  const used = new Map();
  for (const name of ["modelo-app.js", "splat-app.js", "gcp-app.js", "flights.js", "photo-grid.js", "gcp-setup.js", "modelo.html", "splat.html", "gcp.html"]) {
    for (const [, file, version] of read(name).matchAll(/["'](?:\.\/)?(flights\.js|flights\.css|flight-library\.js|photo-grid\.js|photo-preview\.js|photo-folders\.js|dropped\.js|gcp-setup\.js|gcp-photos\.js)\?v=(\w+)["']/g)) used.set(file, new Set([...(used.get(file) ?? []), version]));
  }
  for (const [file, versions] of used) assert.equal(versions.size, 1, file);
  for (const name of ["modelo-app.js", "splat-app.js", "gcp-app.js"]) assert.match(read(name), /createFlights\(\$\("flights"\)/);
});
