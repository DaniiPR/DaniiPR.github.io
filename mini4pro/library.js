// Las pantallas de las plantillas y de las carpetas. Qué hace cada cosa está en templates.js y
// folders.js; aquí solo se dibujan las listas y los diálogos, con las piezas que les pasa app.js.
import { cleanFolder, folderNamed, groupByFolder, matchesWords } from "./folders.js?v=20261225x";
import { componentName, typeName } from "./planner.js?v=20261225x";
import {
  applyTemplate,
  changedSettings,
  defaultTemplate,
  deleteTemplate,
  hasTemplates,
  renameTemplate,
  saveTemplate,
  setDefaultTemplate,
  settingsOf,
  templateNamed,
  templateStore,
  templateSummary,
  templatesOf,
  updateTemplate,
} from "./templates.js?v=20261225x";

const TEMPLATES_KEY = "mini4pro.templates";
const FOLDED_KEY = "mini4pro.foldedFolders";
/** Desde cuántas misiones se ve el campo para buscar en la lista. */
const SEARCH_FROM = 7;

const el = (tag, className = "", text = undefined) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

const iconButton = (icon, title, onClick) => {
  const button = el("button", "icon-button");
  button.type = "button";
  button.title = title;
  button.setAttribute("aria-label", title);
  button.innerHTML = `<svg><use href="#i-${icon}" /></svg>`;
  button.addEventListener("click", (event) => {
    event.stopPropagation();
    onClick(event);
  });
  return button;
};

/** Abre un menú debajo de `after`; si había otro abierto en otra fila, lo cierra. */
const openMenu = (toggleMenu, anchor, items, after) => {
  const open = document.getElementById("add-menu");
  if (open && open.previousElementSibling !== after) open.remove();
  toggleMenu(anchor, items, after);
  document.getElementById("add-menu")?.scrollIntoView({ block: "nearest" });
};

const counted = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** En un diálogo, Enter hace lo mismo que el botón de confirmar (sin esto, el de cancelar). */
function confirmOnEnter(body) {
  body.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || event.target.tagName !== "INPUT") return;
    event.preventDefault();
    body.closest("dialog").querySelector(".confirm").click();
  });
}

/** Un campo de texto para un diálogo. */
function textField(label, value, placeholder = "") {
  const field = el("label", "field");
  const input = el("input");
  Object.assign(input, { type: "text", maxLength: 60, value, placeholder, autocomplete: "off", spellcheck: false });
  field.append(el("span", "", label), input);
  return { field, input };
}

// ---------- Plantillas ----------

/**
 * - storage: { get, set } de este navegador
 * - toolDialog, toggleMenu y toast: los de app.js
 * - drone(): el dron de la misión abierta
 * - find(id): el componente como está ahora en la misión abierta
 * - replace(id, component): pone los ajustes en la misión abierta (se puede deshacer)
 * - changed(): hay algo que subir a GitHub
 */
export function createTemplates({ storage, toolDialog, toggleMenu, toast, drone, find, replace, changed }) {
  const store = templateStore(storage, TEMPLATES_KEY);
  const edit = (change) => {
    const items = store.edit(change);
    changed();
    return items;
  };
  // Una fachada y una inspección comparten plantillas: cambia la forma, no los ajustes.
  const kind = ({ type }) => (type === "facade" ? "fachada e inspección" : typeName({ type }).toLowerCase());

  function apply({ id }, template) {
    // Mientras la lista estaba abierta pudo llegar un cambio del teléfono.
    const component = find(id);
    if (!component) return;
    const next = applyTemplate(component, template, drone());
    const n = changedSettings(component, next);
    if (!n) return toast(`Ya tiene los ajustes de «${template.name}»`);
    replace(id, next);
    toast(`«${template.name}»: ${n === 1 ? "cambió" : "cambiaron"} ${counted(n, "ajuste", "ajustes")}. Puedes deshacerlo (Ctrl+Z)`, false, 4000);
  }

  function saveDialog(component) {
    let input;
    let asDefault;
    toolDialog({
      title: "Guardar como plantilla",
      confirm: "Guardar",
      build(body, ready) {
        confirmOnEnter(body);
        const name = textField("Nombre", component.name ?? "", "Por ejemplo: Techos a 40 m");
        input = name.input;
        const settings = { type: component.type, drone: drone(), settings: settingsOf(component) };
        const choices = el("div", "tool-choices");
        const label = el("label");
        asDefault = el("input");
        asDefault.type = "checkbox";
        label.append(asDefault, el("span", "", `Usar en los nuevos componentes de ${kind(component)}`));
        choices.append(label);
        const status = el("p", "tool-result");
        body.append(el("p", "", templateSummary(settings)), name.field, choices, status);
        body.append(el("p", "fine", "Guarda la altura, la velocidad, el traslape, la cámara y los demás ajustes. No guarda el sitio: ni el área, ni los puntos, ni el nombre."));
        let touched = false;
        asDefault.addEventListener("change", () => (touched = true));
        const update = () => {
          const existing = templateNamed(store.read().items, component.type, input.value);
          if (!touched) asDefault.checked = existing?.default === true;
          status.textContent = existing ? `Ya existe «${existing.name}»: quedará con estos ajustes.` : "";
          ready(cleanFolder(input.value) !== null);
        };
        input.addEventListener("input", update);
        update();
      },
      onConfirm() {
        const { value } = input;
        const items = edit((before) => {
          const after = saveTemplate(before, component, value, drone());
          const saved = templateNamed(after, component.type, value);
          return (saved.default === true) === asDefault.checked ? after : setDefaultTemplate(after, saved.id, asDefault.checked);
        });
        toast(`Plantilla «${templateNamed(items, component.type, value).name}» guardada`);
      },
    });
  }

  function renameDialog(template, done) {
    let input;
    toolDialog({
      title: "Cambiar nombre",
      confirm: "Guardar",
      build(body, ready) {
        confirmOnEnter(body);
        const name = textField("Nombre de la plantilla", template.name);
        input = name.input;
        const status = el("p", "tool-result");
        body.append(name.field, status);
        const update = () => {
          const taken = templateNamed(store.read().items, template.type, input.value, template.id);
          status.textContent = taken ? `Ya hay otra que se llama «${taken.name}»` : "";
          ready(cleanFolder(input.value) !== null && !taken);
        };
        input.addEventListener("input", update);
        update();
      },
      onConfirm() {
        edit((items) => renameTemplate(items, template.id, input.value));
        done();
      },
      onCancel: done,
    });
  }

  function listDialog(component) {
    const dialog = el("dialog", "dialog tool-dialog");
    dialog.innerHTML = `
      <form method="dialog">
        <header><h2></h2></header>
        <div class="template-list"></div>
        <div class="dialog-actions"><button class="button outline small save" type="button">Guardar como plantilla</button><span class="spacer"></span><button class="button text" value="cancel" type="submit">Cerrar</button></div>
      </form>`;
    dialog.querySelector("h2").textContent = `Plantillas de ${kind(component)}`;
    const list = dialog.querySelector(".template-list");
    const show = () => {
      const templates = templatesOf(store.read().items, component.type);
      list.replaceChildren(...templates.map(row));
      if (!templates.length) {
        list.append(
          el("p", "", `Todavía no tienes plantillas de ${kind(component)}.`),
          el("p", "fine", "Una plantilla guarda los ajustes de un componente (altura, velocidad, traslape, cámara) con un nombre, para usarlos en otra misión o en todos los nuevos. Ajusta uno a tu gusto y toca «Guardar como plantilla». Se sincronizan con el teléfono."),
        );
      }
    };
    const row = (template) => {
      const node = el("div", "template-row");
      const main = el("button", "template-main");
      main.type = "button";
      const name = el("span", "name", template.name);
      if (template.default) name.append(el("span", "template-default", "en los nuevos"));
      main.append(name, el("span", "meta", templateSummary(template)));
      main.title = "Usar estos ajustes aquí";
      main.addEventListener("click", () => {
        dialog.close();
        apply(component, template);
      });
      const more = iconButton("more", "Cambiar o borrar esta plantilla", () => openMenu(toggleMenu, more, menu(template), node));
      node.append(main, more);
      return node;
    };
    const after = (change) => {
      edit(change);
      show();
    };
    const menu = (template) => [
      ["edit", "Cambiar nombre", "", () => {
        dialog.close();
        renameDialog(template, () => listDialog(component));
      }],
      template.default
        ? ["star", "No usar en los nuevos", "Los componentes nuevos vuelven a nacer con los ajustes de siempre", () => after((items) => setDefaultTemplate(items, template.id, false))]
        : ["star", "Usar en los nuevos", `Cada componente nuevo de ${kind(component)} nace con estos ajustes`, () => after((items) => setDefaultTemplate(items, template.id, true))],
      ["sync", "Actualizar con los ajustes de aquí", `Quedará con: ${templateSummary({ type: component.type, drone: drone(), settings: settingsOf(component) })}`, () => {
        after((items) => updateTemplate(items, template.id, component, drone()));
      }],
      ["delete", "Borrar plantilla", "También se borra del teléfono. Los componentes que la usaron no cambian", () => after((items) => deleteTemplate(items, template.id)), { danger: true }],
    ];
    dialog.querySelector(".save").addEventListener("click", () => {
      dialog.close();
      saveDialog(component);
    });
    // Escape cierra primero el menú de una plantilla y después la ventana.
    dialog.addEventListener("keydown", (event) => {
      const open = document.getElementById("add-menu");
      if (event.key !== "Escape" || !open) return;
      event.preventDefault();
      open.remove();
    });
    dialog.addEventListener("close", () => dialog.remove());
    document.body.append(dialog);
    show();
    dialog.showModal();
  }

  return {
    store,
    /** La fila de botones al final del panel de un componente. */
    row(params, component) {
      if (!hasTemplates(component)) return;
      const box = el("div", "button-row template-buttons");
      const add = (label, onClick) => {
        const button = el("button", "button outline small", label);
        button.type = "button";
        button.addEventListener("click", onClick);
        box.append(button);
      };
      add("Usar plantilla", () => listDialog(component));
      add("Guardar como plantilla", () => saveDialog(component));
      params.append(el("div", "section-title", "PLANTILLAS"), box);
    },
    /** Un componente nuevo con los ajustes de la plantilla marcada «en los nuevos», si hay una. */
    born(component, droneKey) {
      const template = hasTemplates(component) ? defaultTemplate(store.read().items, component.type) : null;
      if (!template) return component;
      toast(`Nace con los ajustes de «${template.name}»`);
      return applyTemplate(component, template, droneKey);
    },
  };
}

// ---------- Carpetas ----------

/**
 * La lista de misiones por carpetas, con su campo de búsqueda.
 * - list, search y layer: la lista, el campo y la capa del mapa con las rutas
 * - move(plans, folder): cambia la carpeta de esas misiones y vuelve a dibujar la lista
 */
export function createFolders({ list, search, layer, storage, toolDialog, toggleMenu, toast, move }) {
  /** Las plegadas en este navegador ("" = las que no tienen carpeta). */
  const folded = new Set(
    (() => {
      try {
        return JSON.parse(storage.get(FOLDED_KEY) || "[]");
      } catch {
        return [];
      }
    })(),
  );
  const fold = (folder, on) => {
    if (on) folded.add(folder ?? "");
    else folded.delete(folder ?? "");
    storage.set(FOLDED_KEY, JSON.stringify([...folded]));
  };

  let boxes = [];
  let entries = [];
  let dragged = null;
  let scroll = [0, 0];
  const nothing = el("p", "empty");

  function box(folder, plans) {
    const node = el("div", "folder");
    const header = el("div", "folder-header");
    header.innerHTML = '<button class="folder-toggle" type="button"><svg class="chevron"><use href="#i-chevron" /></svg><svg class="folder-icon"><use href="#i-folder" /></svg><span class="name"></span><span class="count"></span></button>';
    const button = header.querySelector(".folder-toggle");
    header.querySelector(".name").textContent = folder ?? "Sin carpeta";
    if (folder === null) node.classList.add("loose");
    const body = el("div", "folder-body");
    node.append(header, body);
    const entry = {
      folder,
      node,
      body,
      show(count, open) {
        node.hidden = count === 0;
        header.querySelector(".count").textContent = String(count);
        button.setAttribute("aria-expanded", String(open));
        button.setAttribute("aria-label", `${folder ?? "Sin carpeta"}, ${counted(count, "misión", "misiones")}`);
        node.classList.toggle("folded", !open);
        body.hidden = !open;
      },
    };
    const toggle = () => {
      fold(folder, !folded.has(folder ?? ""));
      filter();
    };
    button.addEventListener("click", toggle);
    if (folder !== null) {
      const more = iconButton("more", "Cambiar el nombre o quitar la carpeta", () =>
        openMenu(
          toggleMenu,
          more,
          [
            ["edit", "Cambiar nombre", `A ${plans.length === 1 ? "su misión" : `sus ${plans.length} misiones`} también`, () => renameDialog(folder, plans)],
            ["close", "Quitar la carpeta", "Las misiones quedan sin carpeta; no se borran", () => {
              fold(folder, false);
              move(plans, null);
              toast(`Se quitó la carpeta «${folder}»: ${plans.length === 1 ? "su misión quedó" : "sus misiones quedaron"} sin carpeta`, false, 4000);
            }],
          ],
          header,
        ),
      );
      more.classList.add("card-action");
      header.append(more);
    }
    // Soltar una misión aquí la mueve a esta carpeta.
    const accepts = () => dragged && (dragged.folder ?? null) !== folder;
    node.addEventListener("dragover", (event) => {
      if (!accepts()) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      node.classList.add("drop");
    });
    node.addEventListener("dragleave", (event) => {
      if (!node.contains(event.relatedTarget)) node.classList.remove("drop");
    });
    node.addEventListener("drop", (event) => {
      if (!accepts()) return;
      event.preventDefault();
      const plan = dragged;
      dragged = null;
      moveTo([plan], folder);
    });
    return entry;
  }

  function moveTo(plans, folder) {
    move(plans, folder);
    const what = plans.length === 1 ? `«${plans[0].name}»` : counted(plans.length, "misión", "misiones");
    toast(folder ? `${what} ahora está en «${folder}»` : `${what} quedó sin carpeta`);
  }

  function renameDialog(folder, plans) {
    const others = boxes.map((b) => b.folder).filter((name) => name && name !== folder);
    let input;
    toolDialog({
      title: "Cambiar nombre de la carpeta",
      confirm: "Guardar",
      build(body, ready) {
        confirmOnEnter(body);
        const name = textField("Nombre", folder);
        input = name.input;
        const status = el("p", "tool-result");
        body.append(name.field, status);
        const update = () => {
          const next = folderNamed(input.value, others);
          status.textContent = others.includes(next) ? `Ya existe «${next}»: las misiones se juntan ahí.` : "";
          ready(next !== null && next !== folder);
        };
        input.addEventListener("input", update);
        update();
      },
      onConfirm() {
        const next = folderNamed(input.value, others);
        const wasFolded = folded.has(folder);
        fold(folder, false);
        if (wasFolded && !others.includes(next)) fold(next, true);
        move(plans, next);
      },
    });
  }

  /** Muestra solo lo que coincide con lo escrito (en cualquier carpeta, aunque esté plegada). */
  function filter() {
    const query = search.value.trim();
    let found = 0;
    const counts = new Map();
    for (const { plan, card, group, text } of entries) {
      const on = !query || matchesWords(query, text);
      card.hidden = !on;
      if (on !== layer.hasLayer(group)) layer[on ? "addLayer" : "removeLayer"](group);
      if (!on) continue;
      found++;
      counts.set(plan.folder ?? null, (counts.get(plan.folder ?? null) ?? 0) + 1);
    }
    for (const b of boxes) b.show(counts.get(b.folder) ?? 0, query !== "" || !folded.has(b.folder ?? ""));
    nothing.textContent = `Ninguna misión con «${query}» en el nombre, la carpeta o el tipo.`;
    if (query && !found) list.append(nothing);
    else nothing.remove();
  }
  search.addEventListener("input", filter);
  search.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !search.value) return;
    event.stopPropagation();
    search.value = "";
    filter();
  });

  return {
    /** Empieza la lista: devuelve las misiones en el orden en que se ven. Sin carpetas, la lista de siempre. */
    start(plans) {
      const groups = groupByFolder(plans);
      const used = groups.some(({ folder }) => folder !== null);
      boxes = used ? groups.map(({ folder, plans: inside }) => box(folder, inside)) : [];
      entries = [];
      // En el teléfono se desplaza todo el panel, no la lista.
      scroll = [list.scrollTop, list.parentElement.scrollTop];
      list.replaceChildren(...boxes.map((b) => b.node));
      search.parentElement.hidden = plans.length < SEARCH_FROM;
      if (search.parentElement.hidden) search.value = "";
      return groups.flatMap((g) => g.plans);
    },
    add(plan, card, group) {
      const place = boxes.find((b) => b.folder === (plan.folder ?? null));
      (place?.body ?? list).append(card);
      // «Panorámica» es como se llama en el menú de añadir.
      const types = plan.components.flatMap((c) => [typeName(c), componentName(c), c.type === "pano" ? "Panorámica" : ""]);
      entries.push({ plan, card, group, text: [plan.name, plan.folder ?? "", ...types].join(" ") });
      if (!place) return;
      card.draggable = true;
      card.addEventListener("dragstart", (event) => {
        dragged = plan;
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("text/plain", plan.name);
        card.classList.add("dragging");
      });
      card.addEventListener("dragend", () => {
        dragged = null;
        card.classList.remove("dragging");
        for (const b of boxes) b.node.classList.remove("drop");
      });
    },
    finish() {
      filter();
      // Al sincronizar se dibuja otra vez: se queda donde estaba.
      [list.scrollTop, list.parentElement.scrollTop] = scroll;
    },
    /** Muestra una carpeta en la lista: la abre y baja hasta ella. */
    reveal(folder) {
      search.value = "";
      fold(folder, false);
      filter();
      const node = boxes.find((b) => b.folder === folder)?.node;
      node?.scrollIntoView({ block: "start" });
      node?.querySelector(".folder-toggle").focus({ preventScroll: true });
    },
    /** Escoger la carpeta de `plan` entre `folders`, una nueva o ninguna. */
    moveDialog(plan, folders, onMove = (folder) => moveTo([plan], folder)) {
      const now = plan.folder ?? null;
      let chosen = now;
      let input = null;
      const target = () => (chosen === undefined ? folderNamed(input.value, folders) : chosen);
      toolDialog({
        title: `Mover «${plan.name}» a una carpeta`,
        confirm: "Mover",
        build(body, ready) {
          confirmOnEnter(body);
          const choices = el("div", "tool-choices tool-list");
          const update = () => ready(target() !== now && (chosen !== undefined || target() !== null));
          const option = (label, value) => {
            const row = el("label");
            const radio = el("input");
            Object.assign(radio, { type: "radio", name: "folder", checked: value === now });
            radio.addEventListener("change", () => {
              chosen = value;
              if (value === undefined) input.focus();
              update();
            });
            row.append(radio, label);
            choices.append(row);
            return radio;
          };
          option(el("span", "name", "Sin carpeta"), null);
          for (const folder of folders) option(el("span", "name", folder), folder);
          input = el("input", "folder-name");
          Object.assign(input, { type: "text", maxLength: 60, placeholder: "Nueva carpeta", autocomplete: "off", spellcheck: false });
          input.setAttribute("aria-label", "Nombre de la carpeta nueva");
          input.autofocus = !folders.length;
          const fresh = option(input, undefined);
          const pick = () => {
            fresh.checked = true;
            chosen = undefined;
            update();
          };
          input.addEventListener("focus", pick);
          input.addEventListener("input", pick);
          body.append(choices);
          if (!folders.length) body.append(el("p", "fine", "Las carpetas ordenan la lista de misiones, aquí y en el teléfono. Una carpeta existe mientras tenga alguna misión."));
          update();
        },
        onConfirm: () => onMove(target()),
      });
    },
  };
}
