(() => {
  if (window.__jiraDarkLoaded) return;
  window.__jiraDarkLoaded = true;

  const root = document.documentElement;
  const key = jiraDarkSettings.siteKey(location);
  const pattern = location.protocol + "//" + location.hostname + "/*";
  const { defaults } = jiraDarkSettings;
  let settings;
  let revision = 0;
  let active = false;
  let classic = false;
  const pending = new Set();
  let walker;
  let frame;
  const colors = new Map();
  const pairs = new Map();
  const decorations = ["data-jd-bg", "data-jd-fg", "data-jd-bd", "data-jd-cell", "data-jd-list", "data-jd-icon", "data-jd-accent"];
  const decorated = decorations.map(name => "[" + name + "]").join(",");

  // Вычисленные цвета CSS в sRGB. Учитываем прозрачность фона и текста.
  function parseColor(value) {
    if (colors.has(value)) return colors.get(value);
    const match = /^rgba?\(([^)]+)\)$/.exec(value);
    if (!match) return null;
    const [r, g, b, alpha = 1] = match[1].split(/[\s,\/]+/).filter(Boolean).map(Number);
    const result = { r, g, b, alpha };
    if (colors.size >= 1024) colors.clear();
    colors.set(value, result);
    return result;
  }

  function mix(a, b, weight) {
    return {
      r: Math.round(a.r * (1 - weight) + b.r * weight),
      g: Math.round(a.g * (1 - weight) + b.g * weight),
      b: Math.round(a.b * (1 - weight) + b.b * weight),
      alpha: 1
    };
  }

  const white = parseColor("rgb(255,255,255)");
  const black = parseColor("rgb(0,0,0)");
  const rgb = color => "rgb(" + [color.r, color.g, color.b].join(",") + ")";
  function linear(channel) {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  }

  function luminance({ r, g, b }) {
    return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
  }

  function contrast(first, second) {
    const a = luminance(first) + 0.05;
    const b = luminance(second) + 0.05;
    return Math.max(a, b) / Math.min(a, b);
  }

  function hasHue({ r, g, b }) {
    return Math.max(r, g, b) - Math.min(r, g, b) >= 24;
  }

  // Сохраняем оттенок цветных меток, подбирая ближайшую читаемую яркость.
  function readableColor(value, background) {
    const color = parseColor(value);
    if (!color || !color.alpha) return null;
    const cacheKey = value + "/" + rgb(background);
    if (pairs.has(cacheKey)) return pairs.get(cacheKey);
    const visible = color.alpha === 1 ? color : mix(background, color, color.alpha);
    let result = null;
    if (contrast(visible, background) < settings.contrast) {
      const target = contrast(white, background) >= contrast(black, background) ? white : black;
      if (!hasHue(color) && contrast(palette.text, background) >= settings.contrast) {
        result = rgb(palette.text);
      } else {
        let low = 0;
        let high = 1;
        for (let i = 0; i < 8; i++) {
          const mid = (low + high) / 2;
          if (contrast(mix(color, target, mid), background) >= settings.contrast) high = mid;
          else low = mid;
        }
        result = rgb(mix(color, target, high));
      }
    }
    if (pairs.size >= 2048) pairs.clear();
    pairs.set(cacheKey, result);
    return result;
  }

  let palette;
  function readPalette() {
    const styles = getComputedStyle(root);
    const get = name => {
      const hex = styles.getPropertyValue("--jd-" + name).trim();
      const channels = hex.match(/[a-f\d]{2}/gi);
      return channels && parseColor("rgb(" + channels.map(part => parseInt(part, 16)).join(",") + ")");
    };
    palette = {
      base: get("bg") || black, raised: get("bg-raised") || black,
      overlay: get("bg-overlay") || black, hover: get("bg-hover") || black,
      text: get("text") || white
    };
    pairs.clear();
  }

  function darkBackground(color) {
    const light = luminance(color);
    if (light <= (settings.contrast === 7 ? 0.096 : 0.15)) return null;
    if (!hasHue(color)) {
      if (light > 0.93) return palette.base;
      return light > 0.79 ? palette.raised : palette.overlay;
    }
    // Для цветных статусов уменьшаем яркость, сохраняя соотношение каналов.
    return mix(black, color, Math.sqrt(0.075 / light));
  }

  function hasLightBorder(styles) {
    for (const side of ["Top", "Right", "Bottom", "Left"]) {
      if (!parseFloat(styles["border" + side + "Width"])) continue;
      const color = parseColor(styles["border" + side + "Color"]);
      if (color && color.alpha > 0.3 && luminance(color) > 0.5) return true;
    }
    return false;
  }

  function isList(table) {
    if (table.matches(".issue-table, table.aui, #issuetable, .issueTable, .grid, .navigator, [role=grid]")) return true;
    if (!classic || table.rows.length < 2) return false;
    const first = table.rows[0];
    return first.cells.length >= 2 && (table.tHead || first.querySelector(":scope > th") ||
      first.matches(".rowHeader, .rowNormal, .rowAlternate, .issuerow") ||
      (table.rows.length >= 3 && first.cells.length === table.rows[1].cells.length &&
       table.rows[2].cells.length === first.cells.length));
  }

  function backgroundOf(element, cache) {
    if (!element || element === root) return palette.base;
    if (cache.has(element)) return cache.get(element);
    const color = parseColor(getComputedStyle(element).backgroundColor);
    let background = color;
    if (!color || color.alpha < 1) {
      const parent = backgroundOf(element.parentElement, cache);
      background = color?.alpha ? mix(parent, color, color.alpha) : parent;
    }
    cache.set(element, background);
    return background;
  }

  function inspect(element, backgrounds, lists) {
    if (element.tagName === "IMG") {
      const small = classic && element.width > 0 && element.width <= 24 && element.height <= 24;
      return small ? { element, icon: true } : null;
    }
    if (element.tagName === "TABLE" && isList(element)) lists.add(element);
    const styles = getComputedStyle(element);
    const source = parseColor(styles.backgroundColor);
    const replacement = source && source.alpha > 0.5 ? darkBackground(source) : null;
    const accent = source && source.alpha > 0 && hasHue(source);
    let background = replacement || backgroundOf(element, backgrounds);
    const table = element.tagName === "TD" && element.parentElement?.parentElement?.parentElement;
    const cell = !accent && table && (lists.has(table) || table.hasAttribute("data-jd-list"));
    if (cell && luminance(background) < luminance(palette.hover)) background = palette.hover;
    backgrounds.set(element, background);
    const foreground = readableColor(styles.color, background);
    const border = hasLightBorder(styles);
    const accentRow = accent && element.tagName === "TR";
    const list = lists.has(element);
    if (!replacement && !foreground && !border && !cell && !list && !accentRow) return null;
    return { element, replacement, foreground, border, cell, list, accentRow };
  }

  function clearElement(element) {
    if (element.hasAttribute("data-jd-bg")) element.style.removeProperty("--jd-dyn-bg");
    if (element.hasAttribute("data-jd-fg")) element.style.removeProperty("--jd-dyn-fg");
    for (const name of decorations) element.removeAttribute(name);
  }

  function apply(result) {
    const { element, replacement, foreground, border, cell, list, icon, accentRow } = result;
    if (replacement) {
      element.style.setProperty("--jd-dyn-bg", rgb(replacement));
      element.setAttribute("data-jd-bg", "");
    }
    if (foreground) {
      element.style.setProperty("--jd-dyn-fg", foreground);
      element.setAttribute("data-jd-fg", "");
    }
    if (border) element.setAttribute("data-jd-bd", "");
    if (accentRow) element.setAttribute("data-jd-accent", "");
    if (cell) element.setAttribute("data-jd-cell", "");
    if (list) element.setAttribute("data-jd-list", "");
    if (icon) element.setAttribute("data-jd-icon", "");
  }

  // Обходим дерево постепенно. Исключаем содержимое редакторов и медиаданные.
  const excluded = "script, style, link, template, noscript, video, canvas, iframe, object, embed, svg, br, [contenteditable]:not([contenteditable=false])";
  const filter = {
    acceptNode(node) {
      return node instanceof HTMLElement && !node.matches(excluded)
        ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
    }
  };

  function enqueue(element) {
    if (!active || !(element instanceof HTMLElement) || element.closest(excluded)) return;
    if (pending.has(element.parentElement) || pending.has(document.body)) return;
    pending.add(element);
    if (!frame) frame = requestAnimationFrame(flush);
  }

  function flush() {
    frame = null;
    const batch = new Set();
    while (batch.size < 350 && (walker || pending.size)) {
      if (!walker) {
        const element = pending.values().next().value;
        pending.delete(element);
        if (!element.isConnected) continue;
        walker = document.createTreeWalker(element, NodeFilter.SHOW_ELEMENT, filter);
        if (element !== document.body) batch.add(element);
      }
      const next = walker.nextNode();
      if (!next) walker = null;
      else if (next.isConnected) batch.add(next);
    }
    const backgrounds = new Map();
    const lists = new Set();
    // Отделяем чтение стилей от записи. Свои правки style не ставим в очередь.
    for (const element of batch) {
      if (element.matches(decorated)) clearElement(element);
    }
    const results = [];
    for (const element of batch) {
      const result = inspect(element, backgrounds, lists);
      if (result) results.push(result);
    }
    results.forEach(apply);
    observer.takeRecords();
    if (walker || pending.size) frame = requestAnimationFrame(flush);
  }

  const legacy = "table[bgcolor], tr[bgcolor], td[bgcolor], font[color], table[background], .rowNormal, .rowAlternate";
  const observer = new MutationObserver(records => {
    for (const record of records) {
      if (record.type === "attributes") {
        enqueue(record.target);
      } else {
        for (const node of record.addedNodes) {
          if (!(node instanceof HTMLElement)) continue;
          if (!classic && settings.layout === "auto" && (node.matches(legacy) || node.querySelector(legacy))) {
            refresh();
            return;
          }
          enqueue(node);
        }
        const table = record.target.closest("table");
        if (table && !table.hasAttribute("data-jd-list") && isList(table)) enqueue(table);
      }
    }
  });

  function onImageLoad(event) {
    if (classic && event.target instanceof HTMLImageElement) enqueue(event.target);
  }

  // CSS :hover и :focus могут менять цвета без изменения атрибутов.
  const interactionEvents = ["pointerover", "pointerout", "focusin", "focusout"];
  function onInteraction(event) {
    const control = event.target.closest?.("a, button, input, select, textarea, [role=button], [role=menuitem]");
    if (control && !(event.relatedTarget instanceof Node && control.contains(event.relatedTarget))) enqueue(control);
  }

  function stop() {
    observer.disconnect();
    document.removeEventListener("load", onImageLoad, true);
    for (const name of interactionEvents) document.removeEventListener(name, onInteraction, true);
    cancelAnimationFrame(frame);
    frame = null;
    walker = null;
    pending.clear();
    active = false;
  }

  function clearTheme() {
    root.classList.remove("jd-on", "jd-readable", "jd-classic", "jd-stripes");
    for (const name of ["palette", "font", "size"]) root.removeAttribute("data-jd-" + name);
    root.style.removeProperty("--jd-size");
    document.querySelectorAll(decorated).forEach(clearElement);
  }

  function refresh() {
    if (!settings) return;
    stop();
    if (!settings.enabled || root.getAttribute("data-color-mode") === "dark") {
      clearTheme();
      return;
    }
    active = true;
    classic = settings.layout === "classic" || (settings.layout === "auto" && Boolean(document.querySelector(legacy)));
    root.classList.add("jd-on");
    root.classList.toggle("jd-readable", settings.readable);
    root.classList.toggle("jd-classic", classic);
    root.classList.toggle("jd-stripes", settings.stripes);
    root.setAttribute("data-jd-palette", settings.palette);
    root.setAttribute("data-jd-font", settings.font);
    if ([14, 16, 18, 20].includes(settings.size)) {
      root.setAttribute("data-jd-size", settings.size);
      root.style.setProperty("--jd-size", settings.size + "px");
    } else {
      root.removeAttribute("data-jd-size");
      root.style.removeProperty("--jd-size");
    }
    if (!document.body || document.readyState === "loading" || document.designMode === "on") return;
    readPalette();
    observer.observe(document.body, {
      childList: true, subtree: true, attributes: true,
      attributeFilter: ["class", "style", "bgcolor", "background", "color", "aria-selected"]
    });
    document.addEventListener("load", onImageLoad, true);
    for (const name of interactionEvents) document.addEventListener(name, onInteraction, true);
    enqueue(document.body);
  }

  const rootObserver = new MutationObserver(() => {
    const shouldRun = settings?.enabled && root.getAttribute("data-color-mode") !== "dark";
    if (shouldRun !== active || (active && (!root.classList.contains("jd-on") ||
        root.getAttribute("data-jd-palette") !== settings.palette))) refresh();
  });

  async function load() {
    const request = ++revision;
    const { enabled, common, site } = await jiraDarkSettings.read(key);
    if (request !== revision) return;
    settings = { ...common, ...site, enabled };
    refresh();
  }

  function onChange(changes, area) {
    if (area === "local" && Object.keys(changes).some(name =>
      name === "enabled" || name === key || Object.hasOwn(defaults, name))) load();
  }

  function onMessage(message) {
    if (message.type !== "jira-dark-removed" || !message.origins.includes(pattern)) return;
    revision++;
    rootObserver.disconnect();
    document.removeEventListener("DOMContentLoaded", refresh);
    chrome.storage.onChanged.removeListener(onChange);
    chrome.runtime.onMessage.removeListener(onMessage);
    stop();
    clearTheme();
    delete window.__jiraDarkLoaded;
  }

  rootObserver.observe(root, { attributes: true, attributeFilter: ["data-color-mode", "class", "data-jd-palette"] });
  document.addEventListener("DOMContentLoaded", refresh, { once: true });
  chrome.storage.onChanged.addListener(onChange);
  chrome.runtime.onMessage.addListener(onMessage);
  load();
})();
