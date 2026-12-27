// Para que el planificador abra enseguida y también sin internet: guarda en el navegador sus archivos
// (los que keep.js dice que usó la página) y los entrega de ahí. La página misma se pide primero a la
// red, para que un cambio publicado se vea al abrir; si la red tarda o no hay, sale la guardada.
//
// Solo toca la página del planificador y archivos con versión (?v=…) o de fuera que no cambian. Las
// fotos, los modelos, las misiones, los mapas y las demás páginas pasan de largo.

const CACHE = "mini4pro-1";
const BASE = new URL("./", self.location.href).href;
/** La página recién publicada, hasta que también estén guardados sus archivos: sin ellos no abriría sin internet. */
const NEXT = `${BASE}?nueva`;
/** Cuánto se espera a la red por la página antes de abrir la guardada (ms). */
const PATIENCE = 1500;

const isPage = (request) => request.mode === "navigate" && [BASE, `${BASE}index.html`].includes(request.url.split(/[?#]/)[0]);

/** Los archivos que se guardan: los del planificador con su versión, Leaflet y la letra. */
function keeps(address) {
  const url = new URL(address);
  if (url.href.startsWith(BASE)) return /\.(js|css)$/.test(url.pathname) && url.searchParams.has("v");
  return url.hostname === "fonts.googleapis.com" || url.hostname === "fonts.gstatic.com" || (url.hostname === "unpkg.com" && /@\d/.test(url.pathname));
}

const stored = (key) => caches.open(CACHE).then((cache) => cache.match(key, { ignoreVary: true }));

async function store(key, response) {
  if (response.ok) await (await caches.open(CACHE)).put(key, response);
}

/** La página: la de la red si llega a tiempo, y si no la guardada. */
async function page(event) {
  // Sin la copia de 10 minutos del navegador: lo recién publicado se ve al abrir.
  const network = fetch(BASE, { cache: "no-cache" }).then((response) => {
    event.waitUntil(store(NEXT, response.clone()));
    return response;
  });
  event.waitUntil(network.catch(() => {}));
  const kept = await stored(BASE);
  if (!kept) return network;
  const late = new Promise((resolve) => setTimeout(resolve, PATIENCE, kept));
  return Promise.race([network.catch(() => kept), late]);
}

/** Baja un archivo para guardarlo; error si no llega bien. */
async function download(url) {
  const response = await fetch(url, { cache: "no-cache" });
  if (!response.ok) throw new Error(`${response.status} ${url}`);
  return response;
}

/** Los archivos con versión que nombra la página, y los que nombran ellos: Map(dirección → respuesta). Error si falta uno. */
async function filesOf(response) {
  const files = new Map();
  const follow = async (text) => {
    const urls = [...text.matchAll(/["'`]([\w./-]+\.(?:js|css)\?v=\w+)["'`]/g)].map(([, path]) => new URL(path, BASE).href).filter((url) => keeps(url) && !files.has(url));
    for (const url of urls) files.set(url, null);
    await Promise.all(
      [...new Set(urls)].map(async (url) => {
        const file = await download(url);
        files.set(url, file);
        await follow(await file.clone().text());
      }),
    );
  };
  await follow(await response.clone().text());
  return files;
}

/** Guarda la página más nueva con todo lo que usa, y borra lo de la anterior. Si algo no llega, queda la que había completa. */
async function keep(urls) {
  const used = [...new Set(urls)].filter(keeps);
  // Leaflet y la letra.
  await Promise.all(used.filter((url) => !url.startsWith(BASE)).map((url) => download(url).then((response) => store(url, response), () => {})));
  try {
    const next = (await stored(NEXT)) ?? (await download(BASE));
    const files = await filesOf(next);
    const names = new Set([...files.keys()].map((url) => url.split("?")[0]));
    for (const url of used) if (url.startsWith(BASE) && !names.has(url.split("?")[0])) files.set(url, await download(url));
    for (const [url, file] of files) await store(url, file);
    await store(BASE, next);
    const cache = await caches.open(CACHE);
    for (const { url } of await cache.keys()) if (url.startsWith(BASE) && url !== BASE && !files.has(url)) await cache.delete(url);
  } catch {
    // Sin red a la mitad: la próxima vez se intenta otra vez.
  }
}

self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) if (name.startsWith("mini4pro-") && name !== CACHE) await caches.delete(name);
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("message", (event) => {
  if (event.data?.type === "keep") event.waitUntil(keep(event.data.urls));
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  if (isPage(request)) event.respondWith(page(event));
  else if (keeps(request.url)) event.respondWith(stored(request.url).then((kept) => kept ?? fetch(request)));
});
