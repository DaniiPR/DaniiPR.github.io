// Guarda el planificador en el navegador para abrirlo enseguida y sin internet (ver service-worker.js).

/** Lo que se carga al usarlo (la vista 3D, el informe y la altura de los techos) y conviene tener también sin internet: con las mismas versiones que en app.js, report-app.js y roof-ui.js. */
const LATER = ["./report-app.js?v=20261229e", "./view3d.js?v=20261229d", "./lidar-source.js?v=20261228d", "./roof-site.js?v=20261229e", "./roof-level.js?v=20261229e"];
const STYLES = ["report.css?v=20261226a"];

export async function keepOffline() {
  const local = ["localhost", "127.0.0.1"].includes(location.hostname);
  // En una copia de trabajo los archivos cambian sin cambiar de versión: ahí se pide con ?guardar.
  if (!("serviceWorker" in navigator) || (local && !location.search.includes("guardar"))) return;
  if (document.readyState !== "complete") await new Promise((resolve) => window.addEventListener("load", resolve, { once: true }));
  // Primero que la página quede lista: esto no corre prisa.
  await new Promise((resolve) => setTimeout(resolve, 3000));
  try {
    await navigator.serviceWorker.register("service-worker.js");
    const { active } = await navigator.serviceWorker.ready;
    await Promise.allSettled(LATER.map((path) => import(path)));
    active.postMessage({ type: "keep", urls: [...performance.getEntriesByType("resource").map((entry) => entry.name), ...STYLES.map((path) => new URL(path, import.meta.url).href)] });
  } catch {
    // Una ventana privada o sin espacio: el planificador sigue igual, pero necesita internet.
  }
}
