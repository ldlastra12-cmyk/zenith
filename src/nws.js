/* Visor de Amenazas · avisos meteorológicos oficiales de EE. UU. (NWS)
 * Polígonos del servicio de mapas de NOAA (WWA), colores oficiales del NWS por significado,
 * lista en la pestaña Clima, avisos que afectan a «Mi zona» y notificación de los nuevos.
 */
(() => {
  "use strict";
  const VA = window.VA, NWS = window.NWS;
  if (!VA || !NWS) return;
  const { map, $, css, store, popupHTML, fmtDate, fc } = VA;
  let alerts = [];
  const color = (lvl) => (lvl === "alarma" ? css("--red") : lvl === "alerta" ? css("--orange") : css("--yellow"));
  const LABEL = { alarma: "Aviso (warning)", alerta: "Vigilancia (watch)", aviso: "Advertencia (advisory)" };

  async function load() {
    if (!$("wx-nws").checked) { draw(); return; }
    try {
      const raw = await VA.getJSON(NWS.URL_WWA, 45000);
      alerts = NWS.parseNws(raw, { includeMarine: $("wx-nws-marine").checked });
    } catch { alerts = []; }
    draw(); renderList(); VA.emit("zone-alerts"); notifyZone();
  }
  const html = (a) => popupHTML(`${LABEL[a.level]} · NWS`, a.event, [
    ["Original", a.original],
    ["Emitido", a.issued ? fmtDate.format(Date.parse(a.issued)) : null],
    ["Vence", a.expires ? fmtDate.format(Date.parse(a.expires)) : null],
  ], { links: [[a.web, "Pronóstico y avisos del NWS"]] });

  function draw() {
    const on = $("wx-nws").checked;
    VA.setData("va-nws", fc(on ? alerts.map((a, i) => ({ type: "Feature", properties: { i, rank: { alarma: 3, alerta: 2, aviso: 1 }[a.level], color: color(a.level) }, geometry: a.geometry })).reverse() : []));
  }
  function item(a) {
    const li = document.createElement("li");
    const b = document.createElement("button");
    const badge = document.createElement("span");
    badge.className = "ev-badge"; badge.style.background = color(a.level);
    if (a.level === "aviso") badge.style.color = "#1d1a10";
    badge.textContent = a.level === "alarma" ? "!" : a.level === "alerta" ? "W" : "A";
    const txt = document.createElement("span"); txt.className = "ev-text";
    const t = document.createElement("div"); t.className = "ev-title"; t.textContent = a.event;
    const m = document.createElement("div"); m.className = "ev-meta";
    m.textContent = `EE. UU. · hasta ${a.expires ? fmtDate.format(Date.parse(a.expires)) : "—"}`;
    txt.append(t, m); b.append(badge, txt, document.createElement("span"));
    b.addEventListener("click", () => focus(a));
    li.append(b);
    return li;
  }
  function focus(a) {
    map.fitBounds(VA.bboxOf(a.geometry.coordinates), { padding: 60, maxZoom: 8, duration: 1200 });
    map.once("moveend", () => VA.openPopup([a.lng, a.lat], html(a)));
  }
  function renderList() {
    const ol = $("nws-list");
    ol.textContent = "";
    $("nws-count").textContent = $("wx-nws").checked ? `${VA.fmtNum.format(alerts.length)} vigentes` : "";
    if (!$("wx-nws").checked) return;
    const top = alerts.filter((a) => a.level !== "aviso").slice(0, 40);
    if (!top.length) { const li = document.createElement("li"); li.className = "empty"; li.textContent = "Sin avisos ni vigilancias; solo advertencias menores."; ol.append(li); return; }
    top.forEach((a) => ol.append(item(a)));
  }

  // Avisos sobre «Mi zona» (punto dentro del polígono)
  function inside(geom, lat, lng) {
    const polys = geom.type === "Polygon" ? [geom.coordinates] : geom.type === "MultiPolygon" ? geom.coordinates : [];
    return polys.some((rings) => {
      let inn = false;
      const r = rings[0];
      for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
        const [xi, yi] = r[i], [xj, yj] = r[j];
        if ((yi > lat) !== (yj > lat) && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inn = !inn;
      }
      return inn;
    });
  }
  VA.nwsZoneItems = (lat, lng) => alerts.filter((a) => inside(a.geometry, lat, lng)).map(item);
  function notifyZone() {
    const h = VA.home;
    if (!h) return;
    const mine = alerts.filter((a) => a.level !== "aviso" && inside(a.geometry, h.lat, h.lng));
    const seen = new Set(store.json("nws-seen", []));
    const first = store.get("nws-seen-init") !== "1";
    const fresh = mine.filter((a) => !seen.has(a.id));
    fresh.forEach((a) => seen.add(a.id));
    store.set("nws-seen", JSON.stringify([...seen].slice(-300)));
    store.set("nws-seen-init", "1");
    if (first || !fresh.length || !$("a-other").checked) return;
    for (const a of fresh.slice(0, 2)) VA.notify(`${a.event} en tu zona`, `Servicio Meteorológico Nacional de EE. UU. · hasta ${fmtDate.format(Date.parse(a.expires))}`, a.id, () => focus(a), a.level === "alarma");
  }

  $("wx-nws").checked = store.get("wx-nws") !== "0";
  $("wx-nws-marine").checked = store.get("wx-nws-marine") === "1";
  $("wx-nws").addEventListener("change", () => { store.set("wx-nws", $("wx-nws").checked ? "1" : "0"); load(); });
  $("wx-nws-marine").addEventListener("change", () => { store.set("wx-nws-marine", $("wx-nws-marine").checked ? "1" : "0"); load(); });
  VA.on("ready", () => {
    if (!map.getSource("va-nws")) map.addSource("va-nws", { type: "geojson", data: fc([]) });
    VA.addLayer({ id: "va-nws", type: "fill", source: "va-nws", layout: { "fill-sort-key": ["get", "rank"] }, paint: { "fill-color": ["get", "color"], "fill-opacity": ["match", ["get", "rank"], 1, 0.16, 0.28] } }, { below: true });
    VA.addLayer({ id: "va-nws-line", type: "line", source: "va-nws", paint: { "line-color": ["get", "color"], "line-width": 1, "line-opacity": 0.85 } }, { below: true });
    VA.clickable("va-nws", (f) => { const a = alerts[f.properties.i]; return a && html(a); }, 1);
  });
  VA.on("restyle", draw);
  VA.on("home", () => { store.set("nws-seen-init", ""); notifyZone(); });
  VA.task("avisos-nws", load, 15 * 60e3);
})();
