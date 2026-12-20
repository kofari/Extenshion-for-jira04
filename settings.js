// Один набор значений для окна настроек и всех вкладок, включая старые профили.
globalThis.jiraDarkSettings = {
  defaults: {
    palette: "atlassian", readable: false, font: "segoe", size: 0,
    layout: "auto", contrast: 4.5, stripes: true
  },
  siteKey(url) {
    return "site:" + url.protocol + "//" + url.hostname;
  },
  async read(key) {
    const data = await chrome.storage.local.get([...Object.keys(this.defaults), "enabled", key]);
    const { enabled = true, [key]: site, ...common } = data;
    return { enabled, common: { ...this.defaults, ...common }, site };
  }
};
