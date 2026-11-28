/* Visor de Amenazas · Chile
 * Avisos, alertas y alarmas meteorológicas de la Dirección Meteorológica de Chile (CAP 1.2):
 * zonas en el mapa, lista en la pestaña Clima, avisos que afectan a «Mi zona» y notificación
 * cuando aparece uno nuevo sobre ella.
 */
(() => {
  "use strict";
  const VA = window.VA;
  const { map, $, css, store, desktop, popupHTML, fmtDate, ago, fc } = VA;
  let alerts = [];
  const RANK = { aviso: 1, alerta: 2, alarma: 3 };
  const levelKey = (l) => (/alarma/i.test(l) ? "alarma" : /alerta/i.test(l) ? "alerta" : "aviso");
  const levelColor = (k) => (k === "alarma" ? css("--red") : k === "alerta" ? css("--orange") : css("--yellow"));

  function contains(al, lat, lng) {
    return al.areas.some((a) => a.polygons.some((poly) => {
      let inside = false;
      for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const [yi, xi] = poly[i], [yj, xj] = poly[j];
        if ((yi > lat) !== (yj > lat) && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
      }
      return inside;
    }));
  }
  VA.chileAlertsAt = (lat, lng) => alerts.filter((a) => contains(a, lat, lng));

  async function load() {
    try {
      const list = await VA.viaMain("dmc-alerts", () => desktop.dmc(), "/api/chile/dmc", "alerts");
      const now = Date.now();
      alerts = list.filter((a) => a.msgType !== "Cancel" && (!a.expires || Date.parse(a.expires) > now))
        .map((a, i) => ({ ...a, key: levelKey(a.level), n: i }))
        .sort((a, b) => RANK[b.key] - RANK[a.key] || Date.parse(a.onset) - Date.parse(b.onset));
    } catch { alerts = []; }
    draw(); renderList(); renderZone(); notifyZone();
  }

  const html = (a) => popupHTML(`${a.level} meteorológico · DMC`, a.event || a.headline, [
    ["Vigencia", a.onset && a.expires ? `${fmtDate.format(Date.parse(a.onset))} – ${fmtDate.format(Date.parse(a.expires))}` : null],
    ["Estado", Date.parse(a.onset) > Date.now() ? `comienza ${ago(Date.parse(a.onset)).replace("hace", "en")}` : "vigente"],
    ["Zonas", a.areas.map((x) => x.desc).join(" · ")],
  ], { extra: a.description ? `<p class="hint" style="margin:0 0 8px">${VA.esc(a.description)}</p>` : "", links: [[a.web, "Ver en meteochile.gob.cl"]] });

  function feature(a) {
    const polys = a.areas.flatMap((x) => x.polygons).filter((p) => p.length > 2).map((p) => [p.map(([lat, lng]) => [lng, lat])]);
    return polys.length ? { type: "Feature", properties: { n: a.n, rank: RANK[a.key], color: levelColor(a.key), future: Date.parse(a.onset) > Date.now() ? 1 : 0 }, geometry: { type: "MultiPolygon", coordinates: polys } } : null;
  }
  function draw() {
    const feats = alerts.map(feature).filter(Boolean).sort((a, b) => a.properties.rank - b.properties.rank);
    VA.setData("va-dmc", fc(feats));
    alerts.forEach((a) => (a.bbox = feature(a) ? VA.bboxOf(feature(a).geometry.coordinates) : null));
    const vis = $("wx-dmc").checked ? "visible" : "none";
    ["va-dmc", "va-dmc-line"].forEach((id) => map.getLayer(id) && map.setLayoutProperty(id, "visibility", vis));
  }

  function item(a) {
    const li = document.createElement("li");
    const b = document.createElement("button");
    const badge = document.createElement("span");
    badge.className = "ev-badge"; badge.style.background = levelColor(a.key);
    if (a.key === "aviso") badge.style.color = "#1d1a10";
    badge.textContent = a.key === "aviso" ? "Av" : a.key === "alerta" ? "Al" : "!";
    const txt = document.createElement("span"); txt.className = "ev-text";
    const t = document.createElement("div"); t.className = "ev-title"; t.textContent = a.headline || a.event;
    const m = document.createElement("div"); m.className = "ev-meta";
    const onset = Date.parse(a.onset), exp = Date.parse(a.expires);
    m.textContent = `${a.level} · ${onset > Date.now() ? "desde " + fmtDate.format(onset) : "hasta " + fmtDate.format(exp)}`;
    txt.append(t, m); b.append(badge, txt, document.createElement("span"));
    b.title = a.areas.map((x) => x.desc).join(" · ");
    b.addEventListener("click", () => focus(a));
    li.append(b);
    return li;
  }
  function focus(a) {
    if (!$("wx-dmc").checked) { $("wx-dmc").checked = true; $("wx-dmc").dispatchEvent(new Event("change")); }
    if (!a.bbox) return;
    map.fitBounds(a.bbox, { padding: 50, maxZoom: 8, duration: 1200 });
    map.once("moveend", () => VA.openPopup(map.getCenter(), html(a)));
  }
  function renderList() {
    const ol = $("dmc-list");
    ol.textContent = "";
    if (!alerts.length) {
      const li = document.createElement("li"); li.className = "empty";
      li.textContent = "No hay avisos meteorológicos vigentes en Chile.";
      ol.append(li); return;
    }
    alerts.forEach((a) => ol.append(item(a)));
  }
  function renderZone() {
    const h = VA.home;
    $("zone-chile").hidden = !(h && h.lat <= -16.5 && h.lat >= -57 && h.lng >= -80 && h.lng <= -65);
    const mine = h ? VA.chileAlertsAt(h.lat, h.lng) : [];
    const us = h && VA.nwsZoneItems ? VA.nwsZoneItems(h.lat, h.lng) : [];
    $("zone-alerts").hidden = !mine.length && !us.length;
    const ol = $("zone-alerts-list");
    ol.textContent = "";
    mine.forEach((a) => ol.append(item(a)));
    us.forEach((li) => ol.append(li));
  }
  function notifyZone() {
    const h = VA.home;
    if (!h) return;
    const seen = new Set(store.json("dmc-seen", []));
    const first = store.get("dmc-seen-init") !== "1";
    const fresh = VA.chileAlertsAt(h.lat, h.lng).filter((a) => !seen.has(a.id));
    fresh.forEach((a) => seen.add(a.id));
    store.set("dmc-seen", JSON.stringify([...seen].slice(-200)));
    store.set("dmc-seen-init", "1");
    if (first || !fresh.length || !$("a-other").checked) return;
    for (const a of fresh.slice(0, 2)) VA.notify(`${a.level} meteorológico en tu zona`, a.headline || a.event, a.id, () => { VA.selectTab("zone"); focus(a); });
  }

  $("wx-dmc").checked = store.get("wx-dmc") !== "0";
  $("wx-dmc").addEventListener("change", () => { store.set("wx-dmc", $("wx-dmc").checked ? "1" : "0"); draw(); });
  VA.on("ready", () => {
    if (!map.getSource("va-dmc")) map.addSource("va-dmc", { type: "geojson", data: fc([]) });
    VA.addLayer({ id: "va-dmc", type: "fill", source: "va-dmc", layout: { "fill-sort-key": ["get", "rank"] }, paint: { "fill-color": ["get", "color"], "fill-opacity": ["match", ["get", "rank"], 1, 0.18, 0.28] } }, { below: true });
    VA.addLayer({ id: "va-dmc-line", type: "line", source: "va-dmc", paint: { "line-color": ["get", "color"], "line-width": 1.2, "line-opacity": 0.9 } }, { below: true });
    VA.clickable("va-dmc", (f) => { const a = alerts.find((x) => x.n === f.properties.n); return a && html(a); }, 1);
  });
  VA.on("restyle", draw);
  VA.on("zone-alerts", renderZone);
  VA.on("home", () => { renderZone(); store.set("dmc-seen-init", ""); notifyZone(); });
  VA.task("avisos-dmc", load, 15 * 60e3);
})();
