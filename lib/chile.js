// Fuentes oficiales de Chile. Se usan desde el proceso principal (escritorio) y server.js (web),
// porque estos sitios no permiten peticiones directas desde la página (CORS).
//
// - Centro Sismológico Nacional (CSN, Universidad de Chile): catálogo diario de sismos.
//   https://www.sismologia.cl/sismicidad/catalogo/AAAA/MM/AAAAMMDD.html
// - Dirección Meteorológica de Chile (DMC): avisos, alertas y alarmas en formato CAP 1.2,
//   el canal registrado por la DMC ante la OMM (WMO Register of Alerting Authorities).
//   https://archivos.meteochile.gob.cl/portaldmc/rss/rss.php

const strip = (s) => String(s || "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
const pad = (n) => String(n).padStart(2, "0");

// ---------- CSN ----------
function csnDayUrl(d) {
  const y = d.getUTCFullYear(), m = pad(d.getUTCMonth() + 1), dd = pad(d.getUTCDate());
  return `https://www.sismologia.cl/sismicidad/catalogo/${y}/${m}/${y}${m}${dd}.html`;
}

function parseCsnDay(html) {
  const out = [];
  const table = (html.match(/<table class="sismologia detalle">([\s\S]*?)<\/table>/) || [])[1] || "";
  for (const row of table.matchAll(/<tr>([\s\S]*?)<\/tr>/g)) {
    const cells = [...row[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) => m[1]);
    if (cells.length < 5) continue;
    const href = (cells[0].match(/href="([^"]+)"/) || [])[1] || "";
    const place = strip(cells[0].split(/<br\s*\/?>/i)[1]);
    const utc = strip(cells[1]);
    const [lat, lon] = strip(cells[2]).split(/\s+/).map(Number);
    const depth = parseFloat(strip(cells[3]));
    const magTxt = strip(cells[4]);
    const mag = parseFloat(magTxt);
    const time = Date.parse(utc.replace(" ", "T") + "Z");
    if (![lat, lon, mag, time].every(Number.isFinite)) continue;
    const id = (href.match(/(\d+)\.html$/) || [])[1] || `${time}`;
    out.push({
      id: "csn" + id, time, lat, lon, depth: Number.isFinite(depth) ? depth : 0, mag,
      magType: (magTxt.match(/[A-Za-z]+\w*$/) || [""])[0], place,
      url: href ? new URL(href, "https://www.sismologia.cl/").href : "https://www.sismologia.cl/",
    });
  }
  return out;
}

// Fecha de hoy en Chile (el CSN publica un archivo por día local).
function chileToday() {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "America/Santiago", year: "numeric", month: "2-digit", day: "2-digit" })
    .formatToParts(new Date()).map((p) => [p.type, p.value]));
  return new Date(Date.UTC(+parts.year, +parts.month - 1, +parts.day));
}

// days: 1..7 (se pide un día más para cubrir 24 h completas). Los días pasados no cambian y se
// guardan en caché. Un día que aún no existe (el servidor responde 403/404) cuenta como vacío.
async function fetchCsn(days, fetchText, cache = new Map()) {
  const n = Math.min(8, Math.max(2, (days | 0) + 1));
  const today = chileToday();
  const all = [];
  const errors = [];
  let ok = 0;
  for (let i = 0; i < n; i++) { // en serie, para no cargar el servidor del CSN
    const d = new Date(today.getTime() - i * 86400000);
    const url = csnDayUrl(d);
    const isPast = i >= 2; // hoy y ayer pueden recibir sismos nuevos
    try {
      let rows = isPast ? cache.get(url) : null;
      if (!rows) {
        rows = parseCsnDay(await fetchText(url));
        if (isPast) cache.set(url, rows);
      }
      all.push(...rows);
      ok++;
    } catch (e) {
      if (/\b(403|404)\b/.test(e.message)) { ok++; continue; } // día sin publicar
      errors.push(e.message);
    }
  }
  if (!ok && errors.length) throw new Error(errors[0]);
  return all;
}

// ---------- DMC (CAP) ----------
const tag = (s, t) => strip((s.match(new RegExp(`<${t}>([\\s\\S]*?)</${t}>`)) || [])[1]);

function parseCap(xml, fallbackTitle) {
  const info = (xml.match(/<info>([\s\S]*?)<\/info>/) || [])[1] || "";
  const areas = [...info.matchAll(/<area>([\s\S]*?)<\/area>/g)].map((m) => ({
    desc: tag(m[1], "areaDesc"),
    polygons: [...m[1].matchAll(/<polygon>([\s\S]*?)<\/polygon>/g)].map((p) =>
      p[1].trim().split(/\s+/).map((pt) => pt.split(",").map(Number)).filter((c) => c.length === 2 && c.every(Number.isFinite))),
  }));
  return {
    id: tag(xml, "identifier"),
    sent: tag(xml, "sent"),
    msgType: tag(xml, "msgType"),
    event: tag(info, "event"),
    headline: tag(info, "headline") || fallbackTitle,
    description: tag(info, "description"),
    severity: tag(info, "severity"),
    urgency: tag(info, "urgency"),
    onset: tag(info, "onset"),
    expires: tag(info, "expires"),
    web: tag(info, "web"),
    areas,
  };
}

async function fetchDmc(fetchText) {
  const rss = await fetchText("https://archivos.meteochile.gob.cl/portaldmc/rss/rss.php");
  const items = [...rss.matchAll(/<item>([\s\S]*?)<\/item>/g)].map((m) => ({
    title: tag(m[1], "title"), link: tag(m[1], "link"), category: tag(m[1], "category"), pubDate: tag(m[1], "pubDate"),
  })).filter((i) => i.link.startsWith("https://archivos.meteochile.gob.cl/"));
  const out = [];
  const list = items.slice(0, 25);
  for (let i = 0; i < list.length; i += 4) { // de 4 en 4: rápido sin saturar el servidor
    await Promise.all(list.slice(i, i + 4).map(async (it) => {
      try {
        const cap = parseCap(await fetchText(it.link), it.title);
        out.push({ ...cap, level: it.category || "Aviso", title: it.title, pubDate: it.pubDate });
      } catch { /* un aviso ilegible no impide el resto */ }
    }));
  }
  return out;
}

module.exports = { fetchCsn, parseCsnDay, fetchDmc, parseCap };
