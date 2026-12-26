(() => {
  if (window.__jiraDarkLoaded) return;
  window.__jiraDarkLoaded = true;

  const root = document.documentElement;
  const MIN_CONTRAST = 4.5;
  const pattern = location.protocol + "//" + location.hostname + "/*";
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
    if (contrast(visible, background) < MIN_CONTRAST) {
      const target = contrast(white, background) >= contrast(black, background) ? white : black;
      if (!hasHue(color) && contrast(palette.text, background) >= MIN_CONTRAST) {
        result = rgb(palette.text);
      } else {
        let low = 0;
        let high = 1;
        for (let i = 0; i < 8; i++) {
          const mid = (low + high) / 2;
          if (contrast(mix(color, target, mid), background) >= MIN_CONTRAST) high = mid;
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
    if (light <= 0.15) return null;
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

  const isQueueList = table => /\/projects\/[^/]+\/queues(?:\/|$)/i.test(location.pathname) ||
    Boolean(table.closest(".sd-queue, .jsd-queue, .queue-view, .queue-table, .sd-queue-table"));

  const gridSelector = '[role="grid"]:not(table), [role="table"]:not(table)';
  const columnSelector = ":scope > th:not([scope=row]), :scope > [role=columnheader], :scope > .colHeader, :scope > [aria-sort]";
  const issueList = ".issue-table, #issuetable, .issueTable, .navigator";
  const ignoredTables = ".confluenceTable, .user-content-block, .action-body, .activity-comment, [role=presentation], [contenteditable=true]";

  function isList(table) {
    if (table.matches(issueList + ", table.aui, .grid, [role=grid]")) return true;
    if (table.rows.length < 2) return false;
    const first = table.rows[0];
    if (table.rows[1].matches(".issuerow, [data-issue-id]")) return true;
    if (isQueueList(table) && !table.closest(ignoredTables)) {
      if (table.tHead || first.matches(".rowHeader, .headerrow") || first.querySelector(columnSelector)) return true;
    }
    if (!classic) return false;
    return first.cells.length >= 2 && (table.tHead || first.querySelector(":scope > th") ||
      first.matches(".rowHeader, .headerrow, .rowNormal, .rowAlternate, .issuerow") ||
      (table.rows.length >= 3 && first.cells.length === table.rows[1].cells.length &&
       table.rows[2].cells.length === first.cells.length));
  }

  // Шапки распознаём по структуре таблицы, без чтения текста заявок.
  const headerQueue = new Set();
  const headers = new WeakMap();

  function findHeader(table, lists) {
    if (table.closest(ignoredTables)) return null;
    if (!(table instanceof HTMLTableElement)) {
      if (!isQueueList(table)) return null;
      const column = table.querySelector("[role=columnheader]");
      const row = column?.closest("[role=row]");
      if (!row || row.closest("table, [role=grid], [role=table]") !== table) return null;
      const group = row.parentElement;
      return group.matches("[role=rowgroup]") && group.childElementCount === 1 ? group : row;
    }
    if (!lists.has(table) && !table.hasAttribute("data-jd-list")) return null;
    if (table.closest(".table-wrap") && !table.matches(issueList) && !isQueueList(table)) return null;
    const first = table.rows[0];
    if (!first || table.rows.length < 2) return null;
    if (table.tHead?.rows.length) {
      return table.rows.length > table.tHead.rows.length ? table.tHead : null;
    }
    // В старой Jira заголовок часто находится в первой строке tbody.
    if (first.cells.length < 2 || first.parentElement.tagName !== "TBODY") return null;
    if (first.matches(".rowHeader, .headerrow")) return first;
    const columns = first.querySelectorAll(columnSelector);
    return columns.length >= 2 ? first : null;
  }

  // overflow-x: auto и overflow: hidden перехватывают sticky, даже если
  // по вертикали прокручивается внешний контейнер или вся страница.
  const nestedHeaders = new Map();
  let offsetFrame = null;

  function scrollContext(table, panelHeight) {
    let wrapper = null;
    for (let parent = table.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
      const overflow = getComputedStyle(parent).overflowY;
      if (overflow === "visible" || overflow === "clip") continue;
      if (overflow !== "hidden" && parent.scrollHeight > parent.clientHeight) {
        return { wrapper, scroller: parent, panelHeight: 0 };
      }
      if (!wrapper) wrapper = parent;
    }
    return { wrapper, scroller: null, panelHeight };
  }

  function headerOffset({ wrapper, scroller, panelHeight }) {
    if (!wrapper) return panelHeight;
    const top = scroller ? scroller.getBoundingClientRect().top + scroller.clientTop : panelHeight;
    return Math.max(0, top - wrapper.getBoundingClientRect().top - wrapper.clientTop);
  }

  function updateOffsets() {
    offsetFrame = null;
    const changes = [];
    for (const [header, context] of nestedHeaders) {
      if (!header.isConnected) {
        nestedHeaders.delete(header);
        continue;
      }
      const top = headerOffset(context) + "px";
      if (top !== header.style.getPropertyValue("--jd-head-top")) changes.push({ header, top });
    }
    for (const { header, top } of changes) header.style.setProperty("--jd-head-top", top);
    if (changes.length) observer.takeRecords();
    if (!nestedHeaders.size) watchNestedHeaders();
  }

  function scheduleOffsets() {
    if (!offsetFrame) offsetFrame = requestAnimationFrame(updateOffsets);
  }

  function watchNestedHeaders() {
    if (nestedHeaders.size && settings.stickyHeaders) {
      window.addEventListener("scroll", scheduleOffsets, { capture: true, passive: true });
    } else {
      window.removeEventListener("scroll", scheduleOffsets, true);
      cancelAnimationFrame(offsetFrame);
      offsetFrame = null;
    }
  }

  function panelOffset() {
    let height = 0;
    for (const bar of document.querySelectorAll("#header, #jira-header, .aui-header, [role=banner], .aui-page-header")) {
      const style = getComputedStyle(bar);
      if (!["fixed", "sticky"].includes(style.position) || style.top === "auto") continue;
      if (bar.offsetHeight) height = Math.max(height, parseFloat(style.top) + bar.offsetHeight);
    }
    return height;
  }

  function updatePin(button) {
    const pinned = settings.stickyHeaders;
    if (button.getAttribute("aria-pressed") === String(pinned)) return;
    button.setAttribute("aria-pressed", String(pinned));
    button.textContent = pinned ? "Шапка закреплена" : "Закрепить шапку";
  }

  function togglePin(event) {
    if (!event.isTrusted) return;
    event.stopPropagation();
    chrome.storage.local.set({ stickyHeaders: !settings.stickyHeaders });
  }

  function removeHeader(header) {
    nestedHeaders.delete(header);
    header.removeAttribute("data-jd-head");
    header.style.removeProperty("--jd-head-top");
  }

  // Размещаем кнопку очереди вне таблицы, чтобы стили сайта для caption её не скрывали.
  const queuePins = new Map();

  function removeQueuePin(table) {
    queuePins.get(table)?.remove();
    queuePins.delete(table);
  }

  function syncHeader({ table, header, offset, context }) {
    const previous = headers.get(table);
    if (previous && previous !== header) removeHeader(previous);
    const queue = isQueueList(table);
    const captionButton = table.caption?.querySelector(":scope > button[data-jd-pin]");
    if (!header || !queue) removeQueuePin(table);
    if (!header || queue) {
      captionButton?.remove();
      if (table.caption?.hasAttribute("data-jd-caption") && !table.caption.hasChildNodes()) {
        table.caption.remove();
      }
    }
    if (!header) {
      headers.delete(table);
      return;
    }

    headers.set(table, header);
    if (context.wrapper) nestedHeaders.set(header, context);
    else nestedHeaders.delete(header);
    header.setAttribute("data-jd-head", "");
    header.style.setProperty("--jd-head-top", offset + "px");
    let button = queue ? queuePins.get(table) : captionButton;
    if (!button) {
      button = document.createElement("button");
      button.type = "button";
      button.setAttribute("data-jd-pin", "");
      button.title = "Закрепление шапок на всех разрешённых сайтах";
      if (queue) {
        queuePins.set(table, button);
      } else {
        if (!table.caption) table.createCaption().setAttribute("data-jd-caption", "");
        table.caption.append(button);
      }
    }
    if (queue && table.previousElementSibling !== button) table.before(button);
    button.addEventListener("click", togglePin);
    updatePin(button);
  }

  function measureHeaders(lists) {
    const updates = [];
    if (!headerQueue.size) return updates;
    const panelHeight = panelOffset();
    for (const table of headerQueue) {
      if (!table.isConnected) continue;
      const header = findHeader(table, lists);
      const context = header && scrollContext(table, panelHeight);
      const offset = context && headerOffset(context);
      updates.push({ table, header, offset, context });
    }
    headerQueue.clear();
    return updates;
  }

  function setPinned(pinned) {
    settings.stickyHeaders = pinned;
    root.classList.toggle("jd-sticky", pinned);
    document.querySelectorAll("button[data-jd-pin]").forEach(updatePin);
    watchNestedHeaders();
    if (pinned && nestedHeaders.size) scheduleOffsets();
  }

  function queueHeader(table) {
    if (!active || !table) return;
    headerQueue.add(table);
    if (!frame) frame = requestAnimationFrame(flush);
  }

  function onResize() {
    document.querySelectorAll("table[data-jd-list], " + gridSelector).forEach(queueHeader);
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
  const excluded = "[data-jd-pin], script, style, link, template, noscript, video, canvas, iframe, object, embed, svg, br, [contenteditable]:not([contenteditable=false])";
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
      if (element instanceof HTMLTableElement || (element.hasAttribute("role") && element.matches(gridSelector))) {
        headerQueue.add(element);
      }
      const result = inspect(element, backgrounds, lists);
      if (result) results.push(result);
    }
    const headerUpdates = measureHeaders(lists);
    results.forEach(apply);
    headerUpdates.forEach(syncHeader);
    if (headerUpdates.length) watchNestedHeaders();
    observer.takeRecords();
    if (walker || pending.size) frame = requestAnimationFrame(flush);
  }

  const legacy = "table[bgcolor], tr[bgcolor], td[bgcolor], font[color], table[background], .rowNormal, .rowAlternate, tr.rowHeader, tr.headerrow";
  const observer = new MutationObserver(records => {
    for (const [table, button] of queuePins) {
      if (!table.isConnected) removeQueuePin(table);
      else if (!button.isConnected) queueHeader(table);
    }
    const hadNestedHeaders = nestedHeaders.size > 0;
    for (const header of nestedHeaders.keys()) {
      if (!header.isConnected) nestedHeaders.delete(header);
    }
    if (hadNestedHeaders && !nestedHeaders.size) watchNestedHeaders();
    for (const record of records) {
      if (record.type === "attributes") {
        enqueue(record.target);
        if (record.target.matches("tr:first-child, tr:first-child > th, tr:first-child > td")) {
          queueHeader(record.target.closest("table"));
        }
        if (record.attributeName === "role") queueHeader(record.target.closest(gridSelector));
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
        if (!table && record.target.matches("[role=grid], [role=table], [role=rowgroup], [role=row]")) {
          queueHeader(record.target.closest(gridSelector));
        }
        if (table && !table.hasAttribute("data-jd-list") && isList(table)) enqueue(table);
        else if (record.target.matches("table, thead, tbody, tr:first-child, caption")) queueHeader(table);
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
    window.removeEventListener("resize", onResize);
    headerQueue.clear();
    nestedHeaders.clear();
    watchNestedHeaders();
    document.removeEventListener("load", onImageLoad, true);
    for (const name of interactionEvents) document.removeEventListener(name, onInteraction, true);
    cancelAnimationFrame(frame);
    frame = null;
    walker = null;
    pending.clear();
    active = false;
  }

  function clearTheme() {
    root.classList.remove("jd-on", "jd-classic", "jd-stripes", "jd-sticky");
    document.querySelectorAll("[data-jd-head]").forEach(removeHeader);
    document.querySelectorAll("button[data-jd-pin]").forEach(button => button.remove());
    queuePins.clear();
    document.querySelectorAll("caption[data-jd-caption]:empty").forEach(caption => caption.remove());
    root.removeAttribute("data-jd-palette");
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
    root.classList.toggle("jd-classic", classic);
    root.classList.toggle("jd-stripes", settings.stripes);
    setPinned(settings.stickyHeaders);
    root.setAttribute("data-jd-palette", settings.palette);
    if (!document.body || document.readyState === "loading" || document.designMode === "on") return;
    readPalette();
    observer.observe(document.body, {
      childList: true, subtree: true, attributes: true,
      attributeFilter: ["class", "style", "bgcolor", "background", "color", "aria-selected", "role"]
    });
    window.addEventListener("resize", onResize);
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
    const values = await chrome.storage.local.get(jiraDarkDefaults);
    if (request !== revision) return;
    settings = values;
    refresh();
  }

  function onChange(changes, area) {
    if (area !== "local") return;
    const names = Object.keys(changes).filter(name => Object.hasOwn(jiraDarkDefaults, name));
    if (!names.length) return;
    // Переключение шапок не требует повторного расчёта цветов всех строк.
    if (active && names.length === 1 && changes.stickyHeaders) {
      setPinned(changes.stickyHeaders.newValue ?? jiraDarkDefaults.stickyHeaders);
    } else {
      load();
    }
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
