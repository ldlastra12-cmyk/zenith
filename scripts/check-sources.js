// Comprueba en vivo que todas las fuentes de datos responden: npm run check-sources
// (Nominatim no se consulta para respetar su política de uso.)
const UA = { "User-Agent": "VisorDeAmenazas/check (comprobacion de fuentes)" };
const chile = require("../lib/chile");
const { fetchWarnings } = require("../lib/tsunami-feed");
const { URL_WWA, parseNws } = require("../src/shared/nws");

const text = async (u) => { const r = await fetch(u, { headers: UA }); if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.text(); };
const json = async (u) => JSON.parse(await text(u));
const checks = [
  ["USGS sismos", async () => `${(await json("https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_day.geojson")).features.length} sismos en 24 h`],
  ["EMSC tiempo real", () => new Promise((ok, ko) => {
    const ws = new WebSocket("wss://www.seismicportal.eu/standing_order/websocket");
    const t = setTimeout(() => { ws.close(); ko(new Error("sin conexión en 15 s")); }, 15000);
    ws.onopen = () => { clearTimeout(t); ws.close(); ok("canal en vivo conectado"); };
    ws.onerror = () => { clearTimeout(t); ko(new Error("error de conexión")); };
  })],
  ["CSN Chile", async () => `${(await chile.fetchCsn(1, text)).length} sismos`],
  ["NASA EONET", async () => `${(await json("https://eonet.gsfc.nasa.gov/api/v3/events?status=open&limit=50")).events.length} eventos abiertos`],
  ["GDACS", async () => `${(await json("https://www.gdacs.org/gdacsapi/api/events/geteventlist/SEARCH?eventlist=TC")).features.length} ciclones listados`],
  ["NOAA tsunamis", async () => `${(await json("https://www.ngdc.noaa.gov/hazel/hazard-service/api/v1/tsunamis/events?minYear=2020")).totalItems} registros`],
  ["tsunami.gov", async () => `${(await fetchWarnings(text)).length} boletines`],
  ["DMC Chile", async () => `${(await chile.fetchDmc(text)).length} avisos vigentes`],
  ["NWS EE. UU.", async () => `${parseNws(await json(URL_WWA)).length} avisos terrestres vigentes`],
  ["Open-Meteo", async () => `${(await json("https://api.open-meteo.com/v1/forecast?latitude=-33.45&longitude=-70.66&current=temperature_2m")).current.temperature_2m} °C en Santiago`],
  ["RainViewer", async () => `${(await json("https://api.rainviewer.com/public/weather-maps.json")).radar.past.length} imágenes de radar`],
  ["OpenFreeMap", async () => `${(await json("https://tiles.openfreemap.org/styles/positron")).layers.length} capas de estilo`],
];

(async () => {
  let fails = 0;
  for (const [name, fn] of checks) {
    const t0 = Date.now();
    try {
      const msg = await fn();
      console.log(`  OK     ${name.padEnd(18)} ${String(Date.now() - t0).padStart(6)} ms   ${msg}`);
    } catch (e) {
      fails++;
      console.log(`  FALLA  ${name.padEnd(18)} ${String(Date.now() - t0).padStart(6)} ms   ${e.message}`);
    }
  }
  console.log(fails ? `\n${fails} fuente(s) con problemas.` : "\nTodas las fuentes responden.");
  process.exitCode = fails ? 1 : 0;
})();
