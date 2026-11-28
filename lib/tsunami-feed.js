// Lee los boletines de los centros de alerta de tsunami de EE. UU. (tsunami.gov).
// PHEB: Pacific Tsunami Warning Center (Pacífico, Caribe, internacional).
// PAAQ: National Tsunami Warning Center (EE. UU. continental, Alaska, Canadá).
// Se usa desde el proceso principal (escritorio) y desde server.js (web), porque tsunami.gov no permite CORS.
const FEEDS = [
  { center: "PTWC (Pacífico)", url: "https://www.tsunami.gov/events/xml/PHEBAtom.xml" },
  { center: "NTWC (EE. UU. y Canadá)", url: "https://www.tsunami.gov/events/xml/PAAQAtom.xml" },
];

const pick = (s, re) => (s.match(re) || [])[1]?.trim() ?? "";
const strip = (s) => s.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();

function parseFeed(xml, center) {
  const entries = [];
  for (const m of xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)) {
    const e = m[1];
    const summary = pick(e, /<summary[^>]*>([\s\S]*?)<\/summary>/);
    const field = (label) => strip(pick(summary, new RegExp(`<strong>${label}:?\\s*</strong>([\\s\\S]*?)<br`, "i")));
    const lat = parseFloat(pick(e, /<geo:lat>([^<]+)<\/geo:lat>/));
    const lon = parseFloat(pick(e, /<geo:long>([^<]+)<\/geo:long>/));
    const bulletin = pick(e, /<link[^>]*rel="alternate"[^>]*href="([^"]+)"/);
    entries.push({
      center,
      region: strip(pick(e, /<title>([\s\S]*?)<\/title>/)),
      updated: pick(e, /<updated>([^<]+)<\/updated>/),
      category: field("Category") || "Information",
      magnitude: field("Preliminary Magnitude"),
      lat: Number.isFinite(lat) ? lat : null,
      lon: Number.isFinite(lon) ? lon : null,
      bulletin: bulletin.startsWith("https://") ? bulletin : null,
    });
  }
  return entries;
}

async function fetchWarnings(fetchText) {
  const out = [];
  const errors = [];
  await Promise.all(FEEDS.map(async (f) => {
    try { out.push(...parseFeed(await fetchText(f.url), f.center)); }
    catch (e) { errors.push(`${f.center}: ${e.message}`); }
  }));
  if (!out.length && errors.length) throw new Error(errors.join("; "));
  return out;
}

module.exports = { fetchWarnings, parseFeed };
