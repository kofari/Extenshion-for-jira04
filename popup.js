const $ = id => document.getElementById(id);
const { defaults } = jiraDarkSettings;
let pattern;
let key = "site:";
let common;
let site;

function renderSettings() {
  const values = site || common;
  $("custom").checked = Boolean(site);
  $("applies").textContent = site
    ? "Оформление ниже действует только на этом сайте."
    : "Оформление общее для сайтов без своих настроек.";
  for (const name of Object.keys(defaults)) {
    const field = $(name);
    if (field.type === "checkbox") field.checked = values[name];
    else field.value = values[name];
  }
  $("font").disabled = !values.readable;
}

function report(error) {
  $("error").textContent = "Не удалось изменить настройки. Откройте расширение ещё раз.";
  console.error(error);
}

async function renderSites() {
  const { origins = [] } = await chrome.permissions.getAll();
  const sites = origins.filter(origin => /^https?:\/\//.test(origin));
  const granted = sites.includes(pattern);
  $("site-on").checked = granted;
  $("site-on").disabled = !pattern;
  $("scope").hidden = !granted;
  if (!granted) site = null;
  if (!pattern) $("hint").textContent = "Откройте Jira, чтобы разрешить доступ.";
  else $("hint").textContent = granted
    ? "При отключении настройки этого сайта удалятся."
    : "Браузер запросит доступ ко всем страницам сайта.";
  $("sites").replaceChildren();
  $("no-sites").hidden = sites.length > 0;
  for (const origin of sites) {
    const row = document.createElement("li");
    const button = document.createElement("button");
    button.textContent = "Убрать";
    button.addEventListener("click", () => changeAccess(origin, false));
    row.append(origin.replace(/\/\*$/, ""), button);
    $("sites").append(row);
  }
  renderSettings();
}

async function changeAccess(origin, allow) {
  $("error").textContent = "";
  $("site-on").disabled = true;
  try {
    const request = { origins: [origin] };
    if (allow) await chrome.permissions.request(request);
    else await chrome.permissions.remove(request);
    await renderSites();
  } catch (error) {
    report(error);
    await renderSites();
  }
}

async function start() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (/^https?:\/\//.test(tab?.url)) {
    const url = new URL(tab.url);
    pattern = url.protocol + "//" + url.hostname + "/*";
    key = jiraDarkSettings.siteKey(url);
    $("site").textContent = url.hostname;
  }

  const settings = await jiraDarkSettings.read(key);
  common = settings.common;
  site = settings.site;
  $("enabled").checked = settings.enabled;
  $("enabled").disabled = false;
  await renderSites();
}

$("site-on").onchange = event => changeAccess(pattern, event.target.checked);
$("enabled").onchange = event =>
  chrome.storage.local.set({ enabled: event.target.checked }).catch(report);
$("custom").onchange = async event => {
  try {
    if (event.target.checked) {
      await chrome.storage.local.set({ [key]: common });
      site = { ...common };
    } else {
      await chrome.storage.local.remove(key);
      site = null;
    }
  } catch (error) {
    report(error);
  }
  renderSettings();
};

for (const [name, initial] of Object.entries(defaults)) {
  $(name).onchange = event => {
    const field = event.target;
    let value = field.value;
    if (typeof initial === "boolean") value = field.checked;
    if (typeof initial === "number") value = Number(value);
    const values = site || common;
    values[name] = value;
    chrome.storage.local.set(site ? { [key]: site } : { [name]: value }).catch(report);
    renderSettings();
  };
}

start().catch(report);
