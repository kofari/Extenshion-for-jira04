const SCRIPT_ID = "jira-dark-theme";
const files = ["settings.js", "content.js"];
let pending = Promise.resolve();

// Последовательно обрабатываем изменения разрешений, включая быстрые переключения.
function sync() {
  pending = pending.then(async () => {
    const { origins = [] } = await chrome.permissions.getAll();
    const matches = origins.filter(origin => /^https?:\/\//.test(origin));
    const filter = { ids: [SCRIPT_ID] };
    const [existing] = await chrome.scripting.getRegisteredContentScripts(filter);
    if (!matches.length) {
      if (existing) await chrome.scripting.unregisterContentScripts(filter);
      return;
    }
    const script = {
      id: SCRIPT_ID, matches, css: ["theme.css"], js: files,
      runAt: "document_start", allFrames: true, persistAcrossSessions: true
    };
    if (existing) await chrome.scripting.updateContentScripts([script]);
    else await chrome.scripting.registerContentScripts([script]);
  }).catch(error => console.error("Не удалось обновить регистрацию темы", error));
  return pending;
}

async function applyToTab(tabId) {
  // Чужой фрейм может быть недоступен. В таком случае оформляем основную страницу.
  for (const allFrames of [true, false]) {
    const target = { tabId, allFrames };
    try {
      await chrome.scripting.insertCSS({ target, files: ["theme.css"] });
      await chrome.scripting.executeScript({ target, files });
      return;
    } catch (error) {
      if (!allFrames) console.warn("Тема недоступна в этой вкладке", error);
    }
  }
}

chrome.permissions.onAdded.addListener(async ({ origins = [] }) => {
  await sync();
  if (!origins.length) return;
  const tabs = await chrome.tabs.query({ url: origins });
  await Promise.all(tabs.map(tab => applyToTab(tab.id)));
});

chrome.permissions.onRemoved.addListener(async ({ origins = [] }) => {
  await sync();
  if (!origins.length) return;
  // После отзыва доступа поиск по URL недоступен. Каждый фрейм сверяет свой адрес.
  const tabs = await chrome.tabs.query({});
  await Promise.allSettled(tabs.map(tab =>
    chrome.tabs.sendMessage(tab.id, { type: "jira-dark-removed", origins })
  ));
});

chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  await sync();
  if (reason !== "update") return;

  // Удаляем только устаревшие параметры оформления из предыдущих версий.
  const stored = await chrome.storage.local.get(null);
  const obsolete = Object.keys(stored).filter(name =>
    ["font", "readable", "size", "contrast"].includes(name) || name.startsWith("site:")
  );
  if (obsolete.length) await chrome.storage.local.remove(obsolete);
});
chrome.runtime.onStartup.addListener(sync);
