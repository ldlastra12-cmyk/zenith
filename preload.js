// Puente seguro entre la interfaz y el proceso principal.
const { contextBridge, ipcRenderer } = require("electron");

const on = (channel) => (fn) => {
  const handler = (_e, ...args) => fn(...args);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
};

contextBridge.exposeInMainWorld("desktop", {
  info: () => ipcRenderer.invoke("app:info"),
  firms: (params) => ipcRenderer.invoke("firms:fetch", params),
  hasFirmsKey: () => ipcRenderer.invoke("firms:has-key"),
  setFirmsKey: (key) => ipcRenderer.invoke("firms:set-key", key),
  getTheme: () => ipcRenderer.invoke("theme:get"),
  setTheme: (value) => ipcRenderer.invoke("theme:set", value),
  geocode: (q) => ipcRenderer.invoke("geo:search", q),
  reverse: (lat, lng) => ipcRenderer.invoke("geo:reverse", { lat, lng }),
  tsunamiWarnings: () => ipcRenderer.invoke("tsunami:warnings"),
  csn: (days) => ipcRenderer.invoke("chile:csn", days),
  dmc: () => ipcRenderer.invoke("chile:dmc"),
  save: (opts) => ipcRenderer.invoke("export:save", opts),
  reveal: (p) => ipcRenderer.invoke("export:reveal", p),
  focus: () => ipcRenderer.invoke("app:focus"),
  onTheme: on("theme:changed"),
  onSearch: on("menu:search"),
  onTimeline: on("menu:timeline"),
  onRefresh: on("menu:refresh"),
  onToggleLayer: on("menu:toggle-layer"),
  onTogglePanel: on("menu:toggle-panel"),
  onWorld: on("menu:world"),
  onFirmsKey: on("menu:firms-key"),
});
