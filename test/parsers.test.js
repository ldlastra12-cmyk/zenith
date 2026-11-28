// Pruebas de los lectores de fuentes oficiales (sin red): npm test
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { parseFeed } = require("../lib/tsunami-feed");
const { parseCsnDay, parseCap, fetchCsn } = require("../lib/chile");
const { parseNws } = require("../src/shared/nws");
const fx = (f) => fs.readFileSync(path.join(__dirname, "fixtures", f), "utf8");

test("tsunami.gov: lee boletines, categoría, magnitud y coordenadas", () => {
  const e = parseFeed(fx("tsunami-atom.xml"), "PTWC");
  assert.equal(e.length, 2);
  assert.deepEqual([e[0].region, e[0].category, e[0].magnitude, e[0].lat, e[0].lon], ["VANUATU REGION", "Information", "6.5(Mwp)", -13.546, 172.279]);
  assert.equal(e[1].category, "Warning");
  assert.match(e[0].bulletin, /^https:\/\//);
  assert.equal(e[1].bulletin, null, "un enlace sin https no se acepta");
});

test("CSN: lee la tabla diaria e ignora filas incompletas", () => {
  const q = parseCsnDay(fx("csn-day.html"));
  assert.equal(q.length, 2);
  assert.deepEqual([q[0].id, q[0].lat, q[0].lon, q[0].depth, q[0].mag, q[0].magType], ["csn394826", -37.311, -73.678, 34, 4, "Mlv"]);
  assert.equal(q[0].time, Date.parse("2026-11-27T17:50:41Z"), "la hora se toma en UTC");
  assert.equal(q[0].place, "33 km al O de Arauco");
  assert.match(q[0].url, /^https:\/\/www\.sismologia\.cl\/sismicidad\/informes\//);
});

test("CSN: un día aún no publicado (403/404) cuenta como vacío", async () => {
  let calls = 0;
  const q = await fetchCsn(1, async () => { calls++; if (calls === 1) throw new Error("HTTP 403"); return fx("csn-day.html"); });
  assert.equal(calls, 2);
  assert.equal(q.length, 2);
});

test("CSN: un error real sin ningún día leído se informa", async () => {
  await assert.rejects(fetchCsn(1, async () => { throw new Error("ECONNRESET"); }), /ECONNRESET/);
});

test("DMC (CAP 1.2): evento, vigencia y polígono lat,lng", () => {
  const a = parseCap(fx("dmc-cap.xml"), "respaldo");
  assert.equal(a.event, "Probables Tormentas Eléctricas");
  assert.equal(a.expires, "2026-11-28T23:59:59-03:00");
  assert.equal(a.areas.length, 1);
  assert.deepEqual(a.areas[0].polygons[0][0], [-32.05, -70.65]);
  assert.equal(a.areas[0].polygons[0].length, 4);
});

test("NWS: solo avisos con área, nivel según gravedad, enlaces seguros", () => {
  const list = parseNws(JSON.parse(fx("nws.json")));
  assert.equal(list.length, 2, "el aviso sin geometría se descarta");
  assert.equal(list[0].level, "alarma"); // Extreme
  assert.equal(list[1].level, "aviso");  // Minor
  assert.equal(list[0].geometry.type, "Polygon");
  assert.match(list[0].web, /^https:\/\//);
});
