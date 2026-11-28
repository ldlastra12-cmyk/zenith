// Servidor local del Visor de Amenazas Naturales.
// Sirve los archivos estáticos y hace de proxy para NASA FIRMS (que no permite CORS).
// Uso:  node server.js            (puerto 8000)
//       set FIRMS_MAP_KEY=tu_clave & node server.js   (opcional: clave por defecto)
const http = require("http");
const https = require("https");
const fs = require("fs");
const path = require("path");
const { URL } = require("url");
const { fetchWarnings } = require("./lib/tsunami-feed");
const chile = require("./lib/chile");
const csnCache = new Map();
// Descarga un texto identificando la app (tsunami.gov rechaza peticiones anónimas).
const getText = (url) => new Promise((ok, ko) => {
  https.get(url, { timeout: 20000, headers: { "User-Agent": "VisorDeAmenazas/2.1 (web local)" } }, (up) => {
    if (up.statusCode !== 200) { up.resume(); return ko(new Error(`HTTP ${up.statusCode}`)); }
    let b = ""; up.setEncoding("utf8");
    up.on("data", (c) => (b += c));
    up.on("end", () => ok(b));
  }).on("error", ko).on("timeout", function () { this.destroy(new Error("tiempo agotado")); });
});

const PORT = Number(process.env.PORT) || 8000;
const ROOT = path.join(__dirname, "src");
const ENV_KEY = (process.env.FIRMS_MAP_KEY || "").trim();
const SOURCES = new Set(["VIIRS_SNPP_NRT", "VIIRS_NOAA20_NRT", "VIIRS_NOAA21_NRT", "MODIS_NRT"]);
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
};

const cache = new Map(); // url -> {t, body}
const CACHE_MS = 10 * 60 * 1000;

function send(res, code, body, type = "text/plain; charset=utf-8") {
  res.writeHead(code, { "Content-Type": type, "Cache-Control": "no-store" });
  res.end(body);
}

function firms(req, res, u) {
  const key = (u.searchParams.get("key") || ENV_KEY).replace(/[^A-Za-z0-9]/g, "");
  if (!key) return send(res, 400, "Falta la MAP_KEY de NASA FIRMS.");
  const source = u.searchParams.get("source") || "VIIRS_SNPP_NRT";
  if (!SOURCES.has(source)) return send(res, 400, "Fuente FIRMS no válida.");
  const days = Math.min(5, Math.max(1, parseInt(u.searchParams.get("days") || "1", 10) || 1));
  const bbox = (u.searchParams.get("bbox") || "world")
    .split(",").map(Number);
  const area = bbox.length === 4 && bbox.every(Number.isFinite)
    ? bbox.map((n) => n.toFixed(3)).join(",")
    : "world";
  const target = `https://firms.modaps.eosdis.nasa.gov/api/area/csv/${key}/${source}/${area}/${days}`;
  const hit = cache.get(target);
  if (hit && Date.now() - hit.t < CACHE_MS) return send(res, 200, hit.body, "text/csv; charset=utf-8");

  https.get(target, { timeout: 60000 }, (up) => {
    let body = "";
    up.setEncoding("utf8");
    up.on("data", (c) => (body += c));
    up.on("end", () => {
      const ok = up.statusCode === 200 && body.startsWith("latitude");
      if (ok) cache.set(target, { t: Date.now(), body });
      send(res, ok ? 200 : 502, ok ? body : `FIRMS respondió: ${body.slice(0, 300)}`,
        ok ? "text/csv; charset=utf-8" : undefined);
    });
  }).on("error", (e) => send(res, 502, "No se pudo contactar a FIRMS: " + e.message))
    .on("timeout", function () { this.destroy(new Error("tiempo agotado")); });
}

http.createServer((req, res) => {
  const u = new URL(req.url, `http://${req.headers.host}`);
  if (u.pathname === "/api/firms") return firms(req, res, u);
  const json = (p) => p.then((data) => send(res, 200, JSON.stringify({ ok: true, ...data }), "application/json"))
    .catch((e) => send(res, 502, JSON.stringify({ ok: false, error: e.message }), "application/json"));
  if (u.pathname === "/api/tsunami-warnings") return json(fetchWarnings(getText).then((entries) => ({ entries })));
  if (u.pathname === "/api/chile/csn") return json(chile.fetchCsn(Number(u.searchParams.get("days")) || 1, getText, csnCache).then((quakes) => ({ quakes })));
  if (u.pathname === "/api/chile/dmc") return json(chile.fetchDmc(getText).then((alerts) => ({ alerts })));
  if (u.pathname === "/api/config") return send(res, 200, JSON.stringify({ firmsKey: !!ENV_KEY }), "application/json");

  const rel = decodeURIComponent(u.pathname === "/" ? "/index.html" : u.pathname);
  const file = path.normalize(path.join(ROOT, rel));
  if (!file.startsWith(ROOT) || path.basename(file) === "server.js") return send(res, 403, "Prohibido");
  fs.readFile(file, (err, data) => {
    if (err) return send(res, 404, "No encontrado");
    send(res, 200, data, TYPES[path.extname(file)] || "application/octet-stream");
  });
}).listen(PORT, () => {
  console.log(`Visor de amenazas en http://localhost:${PORT}`);
  console.log(ENV_KEY ? "FIRMS: usando FIRMS_MAP_KEY del entorno." : "FIRMS: introduce tu MAP_KEY en la interfaz.");
});
