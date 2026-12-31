// Las fotos de un vuelo a la vista: cuáles se usan, cuáles se ignoran y, si hace falta, cada una en grande. Ignorar no toca el archivo.
import { photoKey } from "./flight-library.js?v=20261231a";
import { foldersOf } from "./photo-folders.js?v=20261226j";
import { previewOf } from "./photo-preview.js?v=20261231a";

const number = (n) => n.toLocaleString("en-US");
const AT_ONCE = 6;

/** El número que le pone el dron, que es como se busca en la carpeta; si no lo trae, el nombre sin la extensión. */
export const shortName = (name) => /^DJI_\d{14}_(\d{4})/i.exec(name)?.[1] ?? name.replace(/\.\w+$/, "");

/**
 * `onOff(off)`: las claves que quedan sin usar, cada vez que la persona cambia alguna. `onRemove(folder)`: quita una carpeta de la lista.
 * `onOpen(item)`: la página abre una foto en uso a su manera; sin él sale en grande aquí. `note(item)`: lo que se dice debajo de una
 * foto en uso, {text, kind: "good" | "warn" | "bad" | ""}, o null para su número.
 */
export function mountPhotoGrid(host, { onOff, onRemove, onOpen = null, note = () => null, help = "Desmarca las que no quieras usar. Con Mayúsculas cambias varias seguidas.", preview = previewOf }) {
  const doc = host.ownerDocument;
  const win = doc.defaultView;
  const URLs = win.URL;
  host.innerHTML = `<div class="shots-top"><div class="segmented shots-tabs" role="group" aria-label="Qué fotos se ven"></div><p class="shots-help"></p></div><div data-grid="groups"></div>`;
  host.querySelector(".shots-help").textContent = help;
  const tabs = host.querySelector(".shots-tabs");
  const groups = host.querySelector("[data-grid=groups]");
  let items = [];
  let off = new Set();
  let lost = new Set();
  let filter = "all";
  let busy = false;
  let last = null;
  let cards = new Map();
  let turn = 0;
  let said = "";

  // Cada vista pequeña se queda mientras su foto esté en la lista.
  const pictures = new Map();
  const waiting = [];
  let working = 0;
  function next() {
    while (working < AT_ONCE && waiting.length) {
      const { card, now } = waiting.shift();
      if (now !== turn || card.picture || !card.wanted) continue;
      working += 1;
      const wide = card.image.clientWidth * (win.devicePixelRatio || 1);
      preview(card.item.file, wide > 200 ? 960 : 160)
        .then((blob) => {
          if (now !== turn) return;
          if (!blob) {
            card.node.classList.add("shot-broken");
            return;
          }
          const url = URLs.createObjectURL(blob);
          pictures.set(card.key, url);
          card.picture = true;
          card.image.src = url;
        })
        .finally(() => {
          working -= 1;
          next();
        });
    }
  }
  const watcher =
    win.IntersectionObserver &&
    new win.IntersectionObserver(
      (seen) => {
        for (const { target, isIntersecting } of seen) {
          const card = cards.get(target.dataset.key);
          if (!card) continue;
          card.wanted = isIntersecting;
          if (isIntersecting && !card.picture) waiting.push({ card, now: turn });
        }
        next();
      },
      { rootMargin: "250px", scrollMargin: "250px" },
    );

  const shows = (key) => filter === "all" || (filter === "off" ? off.has(key) : filter === "lost" ? lost.has(key) && !off.has(key) : !off.has(key));
  const make = (tag, className = "", text = "") => {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    if (tag === "button") node.type = "button";
    return node;
  };

  function change(keys, use) {
    if (busy) return;
    const after = new Set(off);
    for (const key of keys) if (use) after.delete(key); else after.add(key);
    off = after;
    paint();
    onOff(off);
  }

  function build() {
    turn += 1;
    waiting.length = 0;
    watcher?.disconnect();
    last = null;
    const live = new Set(items.map((i) => photoKey(i.file)));
    for (const [key, url] of pictures) {
      if (live.has(key)) continue;
      URLs.revokeObjectURL(url);
      pictures.delete(key);
    }
    cards = new Map();
    groups.replaceChildren();
    for (const { folder, name, count } of foldersOf(items)) {
      const box = make("section", "shots-box");
      const top = make("div", "shots-folder");
      const all = make("label");
      const check = make("input");
      const label = make("span");
      const grid = make("div", "shots-grid");
      const remove = make("button", "button outline small", "Quitar");
      remove.title = "Quita esta carpeta de la lista. No borra nada.";
      check.type = "checkbox";
      check.setAttribute("aria-label", "Usar todas las fotos de " + name);
      const own = items.filter((i) => i.folder === folder).map((item) => ({ item, key: photoKey(item.file) }));
      check.onchange = () => change(own.map((c) => c.key).filter(shows), check.checked);
      remove.onclick = () => !busy && onRemove(folder);
      all.append(check, label);
      top.append(all, remove);
      box.append(top, grid);
      groups.append(box);
      for (const one of own) {
        const node = make("figure", "shot");
        const see = make("button", "shot-see");
        const image = make("img");
        const use = make("input");
        const mark = make("label", "shot-use");
        const caption = make("figcaption");
        node.dataset.key = one.key;
        node.title = one.item.file.name;
        see.setAttribute("aria-label", "Ver en grande " + one.item.file.name);
        image.alt = "";
        image.decoding = "async";
        see.append(image);
        use.type = "checkbox";
        use.setAttribute("aria-label", "Usar " + one.item.file.name);
        mark.append(use);
        const card = { ...one, node, image, use, caption, picture: pictures.has(one.key), wanted: false };
        if (card.picture) image.src = pictures.get(one.key);
        see.onclick = () => (onOpen && !off.has(one.key) ? onOpen(one.item) : open(one.key));
        use.onclick = (event) => {
          const visible = [...cards.values()].filter((c) => shows(c.key));
          const from = visible.findIndex((c) => c.key === last);
          const to = visible.indexOf(card);
          const some = event.shiftKey && from >= 0 && to >= 0 ? visible.slice(Math.min(from, to), Math.max(from, to) + 1) : [card];
          last = card.key;
          change(some.map((c) => c.key), use.checked);
        };
        node.append(see, mark, caption);
        grid.append(node);
        cards.set(one.key, card);
        watcher?.observe(node);
      }
      box.paint = () => {
        const used = own.filter((c) => !off.has(c.key)).length;
        check.checked = used > 0;
        check.indeterminate = used > 0 && used < count;
        check.disabled = remove.disabled = busy;
        label.textContent = name + " · " + (used === count ? number(count) + (count === 1 ? " foto" : " fotos") : number(used) + " de " + number(count) + " en uso");
        box.hidden = !own.some((c) => shows(c.key));
      };
    }
    paint();
  }

  function paint() {
    const ignored = [...cards.keys()].filter((k) => off.has(k)).length;
    const missing = [...cards.keys()].filter((k) => lost.has(k) && !off.has(k)).length;
    if ((filter === "off" && !ignored) || (filter === "lost" && !missing)) filter = "all";
    // Siempre están: si salieran con la primera ignorada, las demás fotos se moverían debajo del puntero.
    const choices = [["all", "Todas", cards.size], ["on", "En uso", cards.size - ignored], ["off", "Ignoradas", ignored]];
    if (missing) choices.push(["lost", "Sin alinear", missing]);
    // Mientras se busca, esto se repite dos veces por segundo: los botones se cambian solo si dicen otra cosa.
    const now = filter + JSON.stringify(choices);
    if (now !== said) tabs.replaceChildren(
      ...choices.map(([key, text, n]) => {
        const b = make("button", filter === key ? "selected" : "", text + " " + number(n));
        b.dataset.filter = key;
        b.disabled = !n;
        b.setAttribute("aria-pressed", String(filter === key));
        b.onclick = () => {
          filter = key;
          paint();
          tabs.querySelector('[data-filter="' + key + '"]')?.focus();
        };
        return b;
      }),
    );
    said = now;
    for (const card of cards.values()) {
      const no = off.has(card.key);
      const gone = lost.has(card.key) && !no;
      const words = no ? { text: "Ignorada", kind: "off" } : note(card.item) ?? (gone ? { text: "Sin alinear", kind: "warn" } : { text: shortName(card.item.file.name), kind: "" });
      card.node.hidden = !shows(card.key);
      card.use.checked = !no;
      card.use.disabled = busy;
      card.node.classList.toggle("shot-off", no);
      card.node.classList.toggle("shot-lost", gone);
      if (card.caption.textContent !== words.text) card.caption.textContent = words.text;
      card.caption.title = card.item.file.name + ": " + words.text;
      if (card.caption.className !== words.kind) card.caption.className = words.kind;
    }
    for (const box of groups.children) box.paint();
    if (viewing) paintLarge();
  }

  // Una foto en grande: primero la copia que trae adentro y después la foto entera.
  const large = make("div", "shot-large");
  large.hidden = true;
  large.setAttribute("role", "dialog");
  large.setAttribute("aria-label", "Foto del vuelo");
  large.innerHTML = `<img alt=""><div><span data-large="name"></span><button type="button" data-large="use"></button><button type="button" data-large="before" aria-label="La foto anterior">‹</button><button type="button" data-large="after" aria-label="La foto siguiente">›</button><button type="button" data-large="close" aria-label="Cerrar la foto">✕</button></div>`;
  doc.body.append(large);
  const part = (key) => large.querySelector('[data-large="' + key + '"]');
  const picture = large.querySelector("img");
  let viewing = null;
  let order = [];
  let address = [];
  function paintLarge() {
    const card = cards.get(viewing);
    if (!card) return close();
    const no = off.has(viewing);
    const at = order.indexOf(viewing);
    part("name").textContent = card.item.file.name + " · " + number(at + 1) + " de " + number(order.length) + (no ? " · ignorada" : lost.has(viewing) ? " · sin alinear" : "");
    part("use").textContent = no ? "Volver a usarla" : "No usar esta foto";
    part("use").disabled = busy;
    part("before").disabled = at <= 0;
    part("after").disabled = at >= order.length - 1;
    large.classList.toggle("shot-large-off", no);
  }
  async function see(key) {
    viewing = key;
    paintLarge();
    const { file } = cards.get(key).item;
    const own = address;
    address = [];
    const put = (blob) => {
      const url = URLs.createObjectURL(blob);
      address.push(url);
      return url;
    };
    const quick = await preview(file, 960);
    if (viewing !== key) return;
    if (quick) picture.src = put(quick);
    for (const url of own) URLs.revokeObjectURL(url);
    const whole = new win.Image();
    whole.src = put(file);
    try {
      await whole.decode();
      if (viewing === key) picture.src = whole.src;
    } catch {
      // Se queda la copia pequeña.
    }
  }
  function open(key) {
    order = [...cards.values()].filter((c) => shows(c.key)).map((c) => c.key);
    large.hidden = false;
    see(key);
    part("use").focus();
  }
  function close() {
    if (!viewing) return;
    const key = viewing;
    viewing = null;
    large.hidden = true;
    picture.removeAttribute("src");
    for (const url of address) URLs.revokeObjectURL(url);
    address = [];
    cards.get(key)?.node.querySelector("button").focus();
  }
  const step = (by) => {
    const key = order[order.indexOf(viewing) + by];
    if (key) see(key);
  };
  part("before").onclick = () => step(-1);
  part("after").onclick = () => step(1);
  part("close").onclick = close;
  part("use").onclick = () => change([viewing], off.has(viewing));
  large.onclick = (event) => {
    if (event.target === large || event.target === picture) close();
  };
  doc.addEventListener(
    "keydown",
    (event) => {
      if (!viewing) return;
      const act = { Escape: close, ArrowLeft: () => step(-1), ArrowRight: () => step(1), Delete: () => change([viewing], off.has(viewing)) }[event.key];
      if (!act) return;
      event.preventDefault();
      event.stopPropagation();
      act();
    },
    true,
  );

  return {
    /** `list`: [{file, folder}]; `off` y `lost`: claves de photoKey. */
    show(list, { off: no = off, lost: gone = lost } = {}) {
      off = new Set(no);
      lost = new Set(gone);
      if (list === items) paint();
      else {
        items = list;
        build();
      }
    },
    /** Pone al día lo que se dice debajo de cada foto. */
    paint,
    setBusy(value) {
      if (busy === value) return;
      busy = value;
      paint();
    },
    close,
  };
}
