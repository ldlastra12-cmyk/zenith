// Proceso principal de Electron: ventana, menú, ajustes persistentes y proxy de NASA FIRMS.
const { app, BrowserWindow, Menu, ipcMain, shell, dialog, nativeTheme, safeStorage, net, screen, nativeImage } = require("electron");
const path = require("path");
const fs = require("fs");

const APP_ID = "app.visoramenazas.desktop";
const LOGO = path.join(__dirname, "src", "assets", "logo-256.png");
const isDev = !app.isPackaged;
let win = null;

// ---------- instancia única ----------
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });
}
app.setAppUserModelId(APP_ID); // necesario para notificaciones nativas en Windows

// ---------- ajustes en disco ----------
const file = (name) => path.join(app.getPath("userData"), name);
function readJSON(name, fallback) {
  try { return { ...fallback, ...JSON.parse(fs.readFileSync(file(name), "utf8")) }; } catch { return { ...fallback }; }
}
function writeJSON(name, data) {
  try { fs.writeFileSync(file(name), JSON.stringify(data, null, 2)); } catch (e) { console.error(e); }
}
const settings = readJSON("settings.json", { theme: "system", firmsKeyEnc: null, firmsKeyPlain: null });

function getFirmsKey() {
  if (process.env.FIRMS_MAP_KEY) return process.env.FIRMS_MAP_KEY.trim();
  try {
    if (settings.firmsKeyEnc && safeStorage.isEncryptionAvailable()) {
      return safeStorage.decryptString(Buffer.from(settings.firmsKeyEnc, "base64"));
    }
  } catch { /* clave ilegible */ }
  return settings.firmsKeyPlain || "";
}
function setFirmsKey(key) {
  key = String(key || "").replace(/[^A-Za-z0-9]/g, "");
  settings.firmsKeyEnc = null; settings.firmsKeyPlain = null;
  if (key) {
    if (safeStorage.isEncryptionAvailable()) settings.firmsKeyEnc = safeStorage.encryptString(key).toString("base64");
    else settings.firmsKeyPlain = key;
  }
  writeJSON("settings.json", settings);
  return !!key;
}

// ---------- estado de la ventana ----------
function loadWindowState() {
  const s = readJSON("window-state.json", { width: 1400, height: 880, maximized: false });
  const visible = s.x !== undefined && screen.getAllDisplays().some(({ workArea: a }) =>
    s.x >= a.x - 50 && s.y >= a.y - 50 && s.x < a.x + a.width && s.y < a.y + a.height);
  if (!visible) { delete s.x; delete s.y; }
  return s;
}
function trackWindowState(w) {
  let t;
  const save = () => {
    clearTimeout(t);
    t = setTimeout(() => {
      if (w.isDestroyed()) return;
      const b = w.getNormalBounds();
      writeJSON("window-state.json", { ...b, maximized: w.isMaximized() });
    }, 400);
  };
  ["resize", "move", "maximize", "unmaximize"].forEach((ev) => w.on(ev, save));
  w.on("close", () => {
    const b = w.getNormalBounds();
    writeJSON("window-state.json", { ...b, maximized: w.isMaximized() });
  });
}

// ---------- ventana ----------
function createWindow() {
  const s = loadWindowState();
  win = new BrowserWindow({
    x: s.x, y: s.y, width: s.width, height: s.height,
    minWidth: 900, minHeight: 600,
    title: "Visor de Amenazas",
    icon: LOGO,
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#0d1318" : "#eef1f4",
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  if (s.maximized) win.maximize();
  trackWindowState(win);
  win.once("ready-to-show", () => win.show());
  win.webContents.on("console-message", (e) => { if (isDev && e.level === "error") console.error("[interfaz]", e.message); });

  // Prueba de humo en desarrollo: VISOR_SCREENSHOT=ruta.png guarda una captura a los 15 s y cierra.
  if (isDev && process.env.VISOR_SCREENSHOT) {
    win.webContents.once("did-finish-load", () => setTimeout(async () => {
      if (process.env.VISOR_SMOKE_JS) {
        try { console.log("[smoke]", await win.webContents.executeJavaScript(process.env.VISOR_SMOKE_JS)); }
        catch (e) { console.error("[smoke] error:", e.message); }
        await new Promise((r) => setTimeout(r, Number(process.env.VISOR_SMOKE_WAIT) || 3500));
      }
      const img = await win.webContents.capturePage();
      fs.writeFileSync(process.env.VISOR_SCREENSHOT, img.toPNG());
      app.quit();
    }, 15000));
  }
  win.loadFile(path.join(__dirname, "src", "index.html"));

  // Los enlaces externos se abren en el navegador del sistema; la app nunca navega fuera.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://")) shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (e, url) => {
    if (!url.startsWith("file://")) {
      e.preventDefault();
      if (url.startsWith("https://")) shell.openExternal(url);
    }
  });
  win.on("closed", () => (win = null));
}

// ---------- menú ----------
const send = (channel, ...args) => win?.webContents.send(channel, ...args);
function buildMenu() {
  const themeItem = (label, value) => ({
    label, type: "radio", checked: settings.theme === value,
    click: () => { setTheme(value); send("theme:changed", value); },
  });
  const layer = (label, id, accel) => ({ label, accelerator: accel, click: () => send("menu:toggle-layer", id) });
  const template = [
    {
      label: "&Archivo",
      submenu: [
        { label: "Actualizar datos", accelerator: "F5", click: () => send("menu:refresh") },
        { label: "Buscar lugar…", accelerator: "CmdOrCtrl+K", click: () => send("menu:search") },
        { label: "Clave de NASA FIRMS…", click: () => send("menu:firms-key") },
        { type: "separator" },
        { label: "Salir", role: "quit", accelerator: "Alt+F4" },
      ],
    },
    {
      label: "&Capas",
      submenu: [
        layer("Sismos recientes", "quakes", "CmdOrCtrl+1"),
        layer("Incendios activos", "fires", "CmdOrCtrl+2"),
        layer("Zonas de inundación", "floods", "CmdOrCtrl+3"),
        layer("Áreas de tsunami", "tsunami", "CmdOrCtrl+4"),
        layer("Volcanes activos", "volcanoes", "CmdOrCtrl+5"),
        layer("Ciclones tropicales", "cyclones", "CmdOrCtrl+6"),
        { type: "separator" },
        { label: "Vista mundial", accelerator: "CmdOrCtrl+0", click: () => send("menu:world") },
      ],
    },
    {
      label: "&Ver",
      submenu: [
        { label: "Tema", submenu: [themeItem("Según el sistema", "system"), themeItem("Claro", "light"), themeItem("Oscuro", "dark")] },
        { label: "Mostrar u ocultar panel", accelerator: "CmdOrCtrl+B", click: () => send("menu:toggle-panel") },
        { label: "Línea de tiempo de sismos", accelerator: "CmdOrCtrl+T", click: () => send("menu:timeline") },
        { type: "separator" },
        { label: "Aumentar texto", role: "zoomIn", accelerator: "CmdOrCtrl+=" },
        { label: "Reducir texto", role: "zoomOut" },
        { label: "Tamaño normal", role: "resetZoom" },
        { type: "separator" },
        { label: "Pantalla completa", role: "togglefullscreen", accelerator: "F11" },
        ...(isDev ? [{ type: "separator" }, { label: "Herramientas de desarrollo", role: "toggleDevTools" }, { label: "Recargar interfaz", role: "forceReload" }] : []),
      ],
    },
    {
      label: "Ay&uda",
      submenu: [
        { label: "USGS · Sismos", click: () => shell.openExternal("https://earthquake.usgs.gov/earthquakes/map/") },
        { label: "NASA FIRMS · Incendios", click: () => shell.openExternal("https://firms.modaps.eosdis.nasa.gov/") },
        { label: "NASA EONET · Eventos naturales", click: () => shell.openExternal("https://eonet.gsfc.nasa.gov/") },
        { label: "GDACS · Inundaciones", click: () => shell.openExternal("https://www.gdacs.org/") },
        { label: "NOAA · Tsunamis", click: () => shell.openExternal("https://www.ngdc.noaa.gov/hazard/tsu_db.shtml") },
        { label: "Avisos oficiales de tsunami (tsunami.gov)", click: () => shell.openExternal("https://www.tsunami.gov/") },
        {
          label: "Chile",
          submenu: [
            { label: "SENAPRED · Alertas y emergencias", click: () => shell.openExternal("https://senapred.cl/alertas/") },
            { label: "SHOA · Alarma de tsunami", click: () => shell.openExternal("https://www.shoa.cl/") },
            { label: "Centro Sismológico Nacional", click: () => shell.openExternal("https://www.sismologia.cl/") },
            { label: "Dirección Meteorológica · Avisos y alertas", click: () => shell.openExternal("https://www.meteochile.gob.cl/") },
            { label: "SERNAGEOMIN · Red de vigilancia volcánica", click: () => shell.openExternal("https://rnvv.sernageomin.cl/") },
            { label: "CONAF · Incendios forestales", click: () => shell.openExternal("https://www.conaf.cl/") },
          ],
        },
        { type: "separator" },
        {
          label: "Acerca de Visor de Amenazas",
          click: () => dialog.showMessageBox(win, {
            type: "none", title: "Acerca de", message: `Visor de Amenazas ${app.getVersion()}`,
            icon: nativeImage.createFromPath(LOGO).resize({ width: 96, height: 96, quality: "best" }),
            detail: "Sismos, incendios, inundaciones, tsunamis, volcanes, ciclones y el tiempo en un solo mapa, en tiempo real.\n\n" +
              "Datos: USGS, EMSC, Centro Sismológico Nacional, NASA EONET y FIRMS, GDACS, NOAA NCEI, tsunami.gov, " +
              "Dirección Meteorológica de Chile, Open-Meteo y RainViewer.\n" +
              "Mapa: OpenFreeMap y colaboradores de OpenStreetMap.\n\n" +
              "Herramienta informativa. Ante una emergencia, sigue siempre los avisos de las autoridades de protección civil.",
          }),
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// ---------- IPC ----------
const SOURCES = new Set(["VIIRS_SNPP_NRT", "VIIRS_NOAA20_NRT", "VIIRS_NOAA21_NRT", "MODIS_NRT"]);
const firmsCache = new Map();

function setTheme(value) {
  if (!["system", "light", "dark"].includes(value)) return;
  settings.theme = value;
  nativeTheme.themeSource = value;
  writeJSON("settings.json", settings);
  buildMenu(); // mantiene marcada la opción correcta en Ver → Tema
}
ipcMain.handle("theme:get", () => settings.theme);
ipcMain.handle("theme:set", (_e, value) => setTheme(value));
ipcMain.handle("app:focus", () => { if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); } });

// Búsqueda de lugares con Nominatim (OpenStreetMap). Su política pide identificar la aplicación
// y no hacer más de una petición por segundo.
let lastGeo = 0;
ipcMain.handle("geo:search", async (_e, q) => {
  q = String(q || "").slice(0, 200).trim();
  if (q.length < 2) return { ok: true, results: [] };
  const wait = 1100 - (Date.now() - lastGeo);
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastGeo = Date.now();
  try {
    const url = "https://nominatim.openstreetmap.org/search?" +
      new URLSearchParams({ q, format: "jsonv2", limit: "6", "accept-language": "es" });
    const r = await net.fetch(url, { headers: { "User-Agent": `VisorDeAmenazas/${app.getVersion()} (aplicación de escritorio)` } });
    if (!r.ok) return { ok: false, error: `HTTP ${r.status}` };
    const data = await r.json();
    return { ok: true, results: data.map(({ display_name, lat, lon, boundingbox }) => ({ display_name, lat, lon, boundingbox })) };
  } catch (e) {
    return { ok: false, error: e.message };
  }
});

ipcMain.handle("geo:reverse", async (_e, { lat, lng }) => {
  if (![lat, lng].every(Number.isFinite)) return { ok: false, error: "Coordenadas no válidas" };
  const wait = 1100 - (Date.now() - lastGeo);
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastGeo = Date.now();
  try {
    const url = "https://nominatim.openstreetmap.org/reverse?" +
      new URLSearchParams({ lat: String(lat), lon: String(lng), format: "jsonv2", zoom: "10", "accept-language": "es" });
    const r = await net.fetch(url, { headers: { "User-Agent": `VisorDeAmenazas/${app.getVersion()} (aplicación de escritorio)` } });
    if (!r.ok) return { ok: false, error: `HTTP ${r.status}` };
    const d = await r.json();
    return { ok: true, name: d.display_name || "" };
  } catch (e) {
    return { ok: false, error: e.message };
  }
});

// Avisos oficiales de tsunami (tsunami.gov no permite peticiones desde la página).
const { fetchWarnings } = require("./lib/tsunami-feed");
ipcMain.handle("tsunami:warnings", async () => {
  try {
    const entries = await fetchWarnings(async (url) => {
      const r = await net.fetch(url, { headers: { "User-Agent": `VisorDeAmenazas/${app.getVersion()} (aplicación de escritorio)` } });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.text();
    });
    return { ok: true, entries };
  } catch (e) {
    return { ok: false, error: e.message };
  }
});

// Fuentes oficiales de Chile (CSN y Dirección Meteorológica), sin CORS.
const chile = require("./lib/chile");
const UA = () => `VisorDeAmenazas/${app.getVersion()} (aplicación de escritorio)`;
async function fetchText(url) {
  const r = await net.fetch(url, { headers: { "User-Agent": UA() } });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.text();
}
const csnCache = new Map();
let dmcCache = { t: 0, data: null };
ipcMain.handle("chile:csn", async (_e, days) => {
  try { return { ok: true, quakes: await chile.fetchCsn(days, fetchText, csnCache) }; }
  catch (e) { return { ok: false, error: e.message }; }
});
ipcMain.handle("chile:dmc", async () => {
  if (dmcCache.data && Date.now() - dmcCache.t < 10 * 60 * 1000) return { ok: true, alerts: dmcCache.data };
  try {
    dmcCache = { t: Date.now(), data: await chile.fetchDmc(fetchText) };
    return { ok: true, alerts: dmcCache.data };
  } catch (e) { return { ok: false, error: e.message }; }
});

// Exportar: CSV (texto) o PDF (se genera desde HTML en una ventana oculta).
ipcMain.handle("export:save", async (_e, { name, content, kind }) => {
  const isPdf = kind === "pdf";
  // En desarrollo, VISOR_EXPORT_DIR permite probar la exportación sin el diálogo.
  const devDir = isDev && process.env.VISOR_EXPORT_DIR;
  const { canceled, filePath } = devDir ? { canceled: false, filePath: path.join(devDir, String(name)) } : await dialog.showSaveDialog(win, {
    title: isPdf ? "Guardar informe" : "Exportar eventos",
    defaultPath: path.join(app.getPath("documents"), String(name || "visor").replace(/[\\/:*?"<>|]/g, "-")),
    filters: isPdf ? [{ name: "PDF", extensions: ["pdf"] }] : [{ name: "CSV (Excel)", extensions: ["csv"] }],
  });
  if (canceled || !filePath) return { ok: false, canceled: true };
  try {
    if (isPdf) {
      const pdfWin = new BrowserWindow({ show: false, webPreferences: { sandbox: true, javascript: false } });
      await pdfWin.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(content));
      const pdf = await pdfWin.webContents.printToPDF({ pageSize: "A4", printBackground: true, margins: { marginType: "default" } });
      pdfWin.destroy();
      fs.writeFileSync(filePath, pdf);
    } else {
      fs.writeFileSync(filePath, "﻿" + content, "utf8"); // BOM para que Excel lea bien los acentos
    }
    return { ok: true, path: filePath };
  } catch (e) {
    return { ok: false, error: e.message };
  }
});
ipcMain.handle("export:reveal", (_e, p) => { if (!process.env.VISOR_EXPORT_DIR && typeof p === "string" && fs.existsSync(p)) shell.showItemInFolder(p); });

ipcMain.handle("firms:has-key", () => !!getFirmsKey());
ipcMain.handle("firms:set-key", (_e, key) => setFirmsKey(key));
ipcMain.handle("app:info", () => ({ version: app.getVersion(), desktop: true }));
ipcMain.handle("firms:fetch", async (_e, { source, days, bbox }) => {
  const key = getFirmsKey();
  if (!key) return { ok: false, error: "Falta la MAP_KEY de NASA FIRMS." };
  if (!SOURCES.has(source)) return { ok: false, error: "Fuente FIRMS no válida." };
  const d = Math.min(5, Math.max(1, parseInt(days, 10) || 1));
  const parts = String(bbox || "world").split(",").map(Number);
  const area = parts.length === 4 && parts.every(Number.isFinite) ? parts.map((n) => n.toFixed(3)).join(",") : "world";
  const url = `https://firms.modaps.eosdis.nasa.gov/api/area/csv/${encodeURIComponent(key)}/${source}/${area}/${d}`;
  const hit = firmsCache.get(url);
  if (hit && Date.now() - hit.t < 10 * 60 * 1000) return { ok: true, csv: hit.csv };
  try {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 60000);
    const r = await net.fetch(url, { signal: ctl.signal });
    clearTimeout(timer);
    const text = await r.text();
    if (r.ok && text.startsWith("latitude")) {
      firmsCache.set(url, { t: Date.now(), csv: text });
      return { ok: true, csv: text };
    }
    return { ok: false, error: `FIRMS respondió: ${text.slice(0, 200)}` };
  } catch (e) {
    return { ok: false, error: "No se pudo contactar a FIRMS: " + e.message };
  }
});

// ---------- ciclo de vida ----------
app.whenReady().then(() => {
  nativeTheme.themeSource = settings.theme;
  buildMenu();
  createWindow();
  app.on("activate", () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });
});
app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });
