// Las carpetas de fotos que se escogen para el modelo.
import assert from "node:assert/strict";
import { test } from "node:test";
import { droppedFiles } from "../dropped.js";
import { folderOf, foldersOf, inOrder } from "../photo-folders.js";

const photo = (folder, name) => ({ folder, file: { name } });

test("cada carpeta con sus fotos, y los nombres repetidos se distinguen por la de arriba", () => {
  const items = [photo("casa/vuelo", "b.jpg"), photo("casa/vuelo", "a.jpg"), photo("", "suelta.jpg"), photo("casa/video/100MEDIA", "1.png"), photo("casa/tarjeta/100MEDIA", "2.jpg")];
  assert.deepEqual(foldersOf(items), [
    { folder: "", name: "Fotos sueltas", count: 1 },
    { folder: "casa/tarjeta/100MEDIA", name: "tarjeta/100MEDIA", count: 1 },
    { folder: "casa/video/100MEDIA", name: "video/100MEDIA", count: 1 },
    { folder: "casa/vuelo", name: "vuelo", count: 2 },
  ]);
  assert.deepEqual(foldersOf([]), []);
});

test("las capturas quedan en el orden del video aunque los números no tengan ceros", () => {
  const items = ["cuadro 10.png", "cuadro 9.png", "cuadro 100.png"].map((n) => photo("video", n));
  assert.deepEqual(inOrder([...items, photo("aire", "z.jpg")]).map((p) => p.file.name), ["z.jpg", "cuadro 9.png", "cuadro 10.png", "cuadro 100.png"]);
});

test("la carpeta sale de lo que da el navegador", () => {
  assert.equal(folderOf({ name: "a.jpg", webkitRelativePath: "casa/vuelo/a.jpg" }), "casa/vuelo");
  assert.equal(folderOf({ name: "a.jpg", webkitRelativePath: "" }), "");
  assert.equal(folderOf({ name: "a.jpg" }), "");
});

test("lo que se suelta trae también las carpetas de adentro", async () => {
  const one = (name) => ({ isFile: true, name, file: (ok) => ok({ name }) });
  const folder = (name, inside) => ({ name, createReader: () => { const parts = [inside, []]; return { readEntries: (ok) => ok(parts.shift()) }; } });
  const tree = folder("casa", [one("a.jpg"), folder("video", [one("1.png")])]);
  const items = [tree, one("b.jpg")].map((e) => ({ webkitGetAsEntry: () => e }));
  assert.deepEqual(await droppedFiles({ items }), [photo("casa", "a.jpg"), photo("casa/video", "1.png"), photo("", "b.jpg")]);
  assert.deepEqual(await droppedFiles({ items: [], files: [{ name: "c.jpg" }] }), [photo("", "c.jpg")]);
});
