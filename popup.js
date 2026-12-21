const $ = id => document.getElementById(id);
let pattern;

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
  if (!pattern) $("hint").textContent = "Откройте Jira, чтобы разрешить доступ.";
  else $("hint").textContent = granted
    ? "Доступ действует на всех страницах сайта."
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
    $("site").textContent = url.hostname;
  }

  const settings = await chrome.storage.local.get(jiraDarkDefaults);
  for (const [name, value] of Object.entries(settings)) {
    const field = $(name);
    if (field.type === "checkbox") field.checked = value;
    else field.value = value;
    field.disabled = false;
    field.onchange = () => {
      const current = field.type === "checkbox" ? field.checked : field.value;
      chrome.storage.local.set({ [name]: current }).catch(report);
    };
  }
  await renderSites();
}

$("site-on").onchange = event => changeAccess(pattern, event.target.checked);
start().catch(report);
