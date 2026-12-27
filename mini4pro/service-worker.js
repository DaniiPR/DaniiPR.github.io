// Para que el planificador abra enseguida y también sin internet: guarda en el navegador sus archivos
// (los que keep.js dice que usó la página) y los entrega de ahí. La página misma se pide primero a la
// red, para que un cambio publicado se vea al abrir; si la red tarda o no hay, sale la guardada.
//
// Solo toca la página del planificador y archivos con versión (?v=…) o de fuera que no cambian. Las
// fotos, los modelos, las misiones, los mapas y las demás páginas pasan de largo.

const CACHE = "mini4pro-1";
const BASE = new URL("./", self.location.href).href;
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
    event.waitUntil(store(BASE, response.clone()));
    return response;
  });
  event.waitUntil(network.catch(() => {}));
  const kept = await stored(BASE);
  if (!kept) return network;
  const late = new Promise((resolve) => setTimeout(resolve, PATIENCE, kept));
  return Promise.race([network.catch(() => kept), late]);
}

/** Guarda lo que usó la página, comprobando si cambió, y borra las versiones anteriores de esos archivos. */
async function keep(urls) {
  const wanted = [...new Set(urls)].filter(keeps);
  await Promise.all(
    wanted.map((url) =>
      fetch(url, { cache: "no-cache" })
        .then((response) => store(url, response))
        .catch(() => {}),
    ),
  );
  if (!(await stored(BASE))) await fetch(BASE).then((response) => store(BASE, response), () => {});
  const cache = await caches.open(CACHE);
  const current = new Map(wanted.map((url) => [url.split("?")[0], url]));
  for (const { url } of await cache.keys()) {
    const now = current.get(url.split("?")[0]);
    if (url.startsWith(BASE) && now && now !== url) await cache.delete(url);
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
