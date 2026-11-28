/* Visor de Amenazas · amenazas
 * Sismos en tiempo real (canal en vivo del EMSC + USGS cada minuto + CSN de Chile), ShakeMap,
 * incendios (EONET o FIRMS), inundaciones, tsunamis (boletines oficiales, avisos del USGS y
 * registro histórico opcional), volcanes y ciclones. Todo como capas vectoriales de MapLibre.
 */
(() => {
  "use strict";
  const VA = window.VA;
  const { map, $, esc, css, store, toast, popupHTML, getJSON, viaMain, desktop, fmtNum, fmtDate, fmtDay, ago, distKm, DAY, titleCase, fc } = VA;

  const alertColor = (lvl) => ({ Red: css("--red"), Orange: css("--orange"), Green: css("--green") }[lvl] || css("--flood"));
  const alertEs = (lvl) => ({ Red: "roja", Orange: "naranja", Green: "verde" }[lvl] || lvl);
  const pt = (lng, lat, props) => ({ type: "Feature", properties: props, geometry: { type: "Point", coordinates: [lng, lat] } });

  // =====================================================================
  // SISMOS
  // =====================================================================
  const FEED_DAYS = { all_hour: 1 / 24, all_day: 1, "2.5_day": 1, "2.5_week": 7, "4.5_week": 7, "4.5_month": 30, significant_month: 30 };
  const FEED_MIN = { all_hour: 0, all_day: 0, "2.5_day": 2.5, "2.5_week": 2.5, "4.5_week": 4.5, "4.5_month": 4.5, significant_month: 6 };
  const CHILE_BOX = { s: -57, n: -16.5, w: -80, e: -65 };
  const inChile = (lat, lng) => lat >= CHILE_BOX.s && lat <= CHILE_BOX.n && lng >= CHILE_BOX.w && lng <= CHILE_BOX.e;
  const qColor = (m) => (m >= 7 ? css("--q5") : m >= 6 ? css("--q4") : m >= 5 ? css("--q3") : m >= 4 ? css("--q2") : css("--q1"));
  const NET = { usgs: "USGS", csn: "Centro Sismológico Nacional", emsc: "EMSC (preliminar)" };

  // Sismo normalizado: { id, net, mag, magType, place, time, lat, lng, depth, url, tsunami, detail, types, felt, mmi, alert }
  let usgs = [], csn = [], emsc = new Map();
  let quakes = [];
  const seen = new Set();
  let primed = false; // tras la primera carga, lo nuevo se anuncia como «en vivo»

  const feed = () => $("q-feed").value;
  function fromUSGS(f) {
    const p = f.properties, [lng, lat, depth] = f.geometry.coordinates;
    return { id: f.id, net: "usgs", mag: p.mag, magType: p.magType, place: p.place || "Sin ubicación", time: p.time, lat, lng, depth,
      url: p.url, tsunami: p.tsunami, detail: p.detail, types: p.types || "", felt: p.felt, mmi: p.mmi, alert: p.alert };
  }
  async function loadUSGS() {
    const d = await getJSON(`https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/${feed()}.geojson`, 30000);
    usgs = d.features.filter((f) => f.geometry && f.properties.mag !== null).map(fromUSGS);
  }
  async function loadCSN() {
    if (!$("q-csn").checked) { csn = []; return; }
    const days = Math.max(1, Math.min(7, Math.ceil(FEED_DAYS[feed()] || 1)));
    const rows = await viaMain(`csn:${days}`, () => desktop.csn(days), `/api/chile/csn?days=${days}`, "quakes");
    csn = rows.map((q) => ({ id: q.id, net: "csn", mag: q.mag, magType: q.magType, place: q.place, time: q.time, lat: q.lat, lng: q.lon, depth: q.depth, url: q.url, tsunami: 0, types: "" }));
  }
  const same = (a, b) => Math.abs(a.time - b.time) < 120000 && distKm([a.lat, a.lng], [b.lat, b.lng]) < 150;

  function merge() {
    const since = Date.now() - (FEED_DAYS[feed()] || 1) * DAY;
    const min = Math.max(FEED_MIN[feed()] ?? 0, 0);
    let list = usgs.slice();
    const local = csn.filter((q) => q.time >= since && q.mag >= min);
    if (local.length) list = list.filter((q) => !inChile(q.lat, q.lng) || !local.some((c) => same(c, q))).concat(local);
    // EMSC: solo lo que aún no publicó otra fuente (llega antes que el USGS y el CSN).
    for (const q of emsc.values()) {
      if (q.time < since || q.mag < min) { if (q.time < Date.now() - 2 * DAY) emsc.delete(q.id); continue; }
      if (!list.some((o) => same(o, q))) list.push(q);
    }
    quakes = list;
  }

  async function loadQuakes() {
    VA.setCount("quakes", quakes.length ? quakes.length : "…");
    const [u, c] = await Promise.allSettled([loadUSGS(), loadCSN()]);
    if (u.status === "rejected" && !usgs.length && !csn.length && !emsc.size) {
      VA.setCount("quakes", 0, u.reason?.message);
      toast("No se pudieron cargar los sismos. Se reintentará en un minuto.");
      return;
    }
    if (c.status === "rejected" && $("q-csn").checked) console.warn("CSN:", c.reason?.message);
    VA.touchLive();
    merge();
    drawQuakes();
  }
  $("q-feed").addEventListener("change", () => { store.set("q-feed", feed()); primed = false; loadQuakes(); });
  $("q-csn").addEventListener("change", () => { store.set("q-csn", $("q-csn").checked ? "1" : "0"); loadQuakes(); });
  $("q-min").addEventListener("input", () => { $("q-min-out").textContent = $("q-min").value; drawQuakes(); });
  $("q-min").addEventListener("change", () => store.set("q-min", $("q-min").value));

  // ---------- canal en vivo del EMSC (WebSocket) ----------
  let ws = null, wsRetry = 2000, wsTimer = 0;
  function connectEMSC() {
    clearTimeout(wsTimer);
    if (!$("q-live").checked) { VA.setLive("off"); return; }
    try { ws = new WebSocket("wss://www.seismicportal.eu/standing_order/websocket"); } catch { scheduleRetry(); return; }
    ws.onopen = () => { wsRetry = 2000; VA.setLive("on"); };
    ws.onmessage = (m) => {
      try {
        const d = JSON.parse(m.data);
        const p = d.data.properties;
        const q = {
          id: "emsc-" + (p.unid || d.data.id), net: "emsc", mag: Number(p.mag), magType: p.magtype, time: Date.parse(p.time),
          place: titleCase(p.flynn_region || "Sin ubicación"), lat: Number(p.lat), lng: Number(p.lon), depth: Number(p.depth) || 0,
          url: `https://www.seismicportal.eu/eventdetails.html?unid=${encodeURIComponent(p.unid || "")}`, tsunami: 0, types: "",
        };
        if (![q.mag, q.time, q.lat, q.lng].every(Number.isFinite)) return;
        emsc.set(q.id, q);
        VA.touchLive();
        merge();
        drawQuakes();
      } catch { /* mensaje no válido */ }
    };
    ws.onclose = () => { VA.setLive(navigator.onLine ? "off" : "offline"); scheduleRetry(); };
    ws.onerror = () => ws.close();
  }
  function scheduleRetry() {
    if (!$("q-live").checked) return;
    wsTimer = setTimeout(connectEMSC, wsRetry);
    wsRetry = Math.min(wsRetry * 2, 60000);
  }
  $("q-live").addEventListener("change", () => {
    store.set("q-live", $("q-live").checked ? "1" : "0");
    if ($("q-live").checked) connectEMSC(); else { ws?.close(); ws = null; VA.setLive("off"); }
  });
  window.addEventListener("online", () => { if (!ws || ws.readyState > 1) connectEMSC(); });

  // ---------- capas ----------
  const MAG_R = ["interpolate", ["exponential", 1.7], ["get", "mag"], 0, 3.2, 3, 5, 5, 9, 6, 13, 7, 18.5, 8.5, 28];
  // Radio que crece con el zoom; F es un factor opcional (la línea de tiempo lo usa para el destello).
  const quakeRadius = (F = 1) => ["interpolate", ["linear"], ["zoom"], 1, ["*", 0.72, MAG_R, F], 5, ["*", MAG_R, F], 9, ["*", 1.5, MAG_R, F]];
  const quakeColor = () => ["step", ["get", "mag"], css("--q1"), 4, css("--q2"), 5, css("--q3"), 6, css("--q4"), 7, css("--q5")];
  const QUAKE_OPACITY = ["case", ["==", ["get", "fresh"], 1], 0.92, 0.62];
  function quakePaint() {
    if (!map.getLayer("va-quakes")) return;
    map.setPaintProperty("va-quakes", "circle-color", quakeColor());
    map.setPaintProperty("va-quakes", "circle-stroke-color", VA.isDark() ? "rgba(255,255,255,0.75)" : "rgba(255,255,255,0.95)");
    map.setPaintProperty("va-quakes-glow", "circle-color", quakeColor());
  }

  let tsuQuakeMarkers = [];
  function drawQuakes() {
    const min = Number($("q-min").value);
    const shown = quakes.filter((q) => q.mag >= min);
    const now = Date.now();
    VA.setData("va-quakes", fc(shown.map((q) => pt(q.lng, q.lat, {
      id: q.id, mag: q.mag, time: q.time, net: q.net, fresh: now - q.time < 3600e3 ? 1 : 0,
    }))));
    // nuevos desde la última carga → aviso en vivo
    const fresh = [];
    for (const q of shown) {
      if (!seen.has(q.id)) {
        seen.add(q.id);
        if (primed && now - q.time < 3 * 3600e3) fresh.push(q);
      }
    }
    primed = true;
    const list = shown.map((q) => ({
      id: q.id, type: "quakes", title: q.place, time: q.time, sev: Math.min(1, q.mag / 8),
      badge: q.mag.toFixed(1), color: qColor(q.mag), lat: q.lat, lng: q.lng, zoom: 7,
      meta: `${q.depth.toFixed(0)} km prof. · ${q.net === "csn" ? "CSN" : q.net === "emsc" ? "EMSC" : "USGS"}`,
      tag: q.tsunami === 1 ? "posible tsunami" : "", popup: () => quakePopup(q), net: q.net,
    }));
    VA.setCount("quakes", shown.length);
    VA.updateEvents("quakes", list);
    fresh.sort((a, b) => a.time - b.time).slice(-3).forEach((q) => VA.live(list.find((e) => e.id === q.id)));
    checkQuakeAlerts(fresh);
    // Sismos marcados por el USGS como posible tsunami: anillo pulsante.
    tsuQuakeMarkers.forEach((m) => m.remove());
    tsuQuakeMarkers = quakes.filter((q) => q.tsunami === 1).map((q) => pulseMarker(q.lng, q.lat, css("--tsu"), 46, () => quakePopup(q)));
    VA.applyVisibility("tsunami");
    renderTsuSummary();
    quakeById = new Map(quakes.map((q) => [q.id, q]));
    VA.emit("timeline-data");
    startPulse();
  }
  let quakeById = new Map();

  function quakePopup(q) {
    const warn = q.tsunami === 1 ? '<p class="warn">El USGS indica posible tsunami. Consulta los avisos oficiales.</p>' : "";
    const links = [[q.url, q.net === "csn" ? "Informe CSN" : q.net === "emsc" ? "Ficha EMSC" : "Ficha USGS"]];
    if (q.tsunami === 1) links.push(["https://www.tsunami.gov/", "tsunami.gov"]);
    if (q.net === "csn") links.push(["https://www.shoa.cl/", "SHOA"]);
    const shake = q.net === "usgs" && /,shakemap,/.test(q.types) && VA.safeUrl(q.detail)
      ? `<button class="btn btn-ghost shake-btn" type="button" data-shake="${esc(q.detail)}" data-title="${esc(`M${q.mag.toFixed(1)} · ${q.place}`)}">Ver intensidad sentida (ShakeMap)</button>` : "";
    return popupHTML(`Sismo · ${NET[q.net]}`, `M${q.mag.toFixed(1)} · ${q.place}`, [
      ["Hora local", fmtDate.format(q.time)],
      ["Hace", ago(q.time).replace("hace ", "")],
      ["Profundidad", `${q.depth.toFixed(1)} km`],
      ["Tipo de magnitud", q.magType],
      ["Intensidad (MMI)", q.mmi ? q.mmi.toFixed(1) : null],
      ["Alerta PAGER", { green: "verde", yellow: "amarilla", orange: "naranja", red: "roja" }[q.alert] || q.alert],
      ["Lo sintieron", q.felt ? `${fmtNum.format(q.felt)} personas` : null],
    ], { extra: warn, links, after: shake });
  }

  // Destello de los sismos de la última hora.
  let pulseRaf = 0;
  function startPulse() {
    if (pulseRaf || !map.getLayer("va-quakes-glow")) return;
    const t0 = performance.now();
    const step = (t) => {
      const ph = ((t - t0) % 1800) / 1800;
      if (map.getLayer("va-quakes-glow") && map.getLayoutProperty("va-quakes-glow", "visibility") !== "none") {
        map.setPaintProperty("va-quakes-glow", "circle-radius", quakeRadius(1 + ph * 1.6));
        map.setPaintProperty("va-quakes-glow", "circle-opacity", 0.45 * (1 - ph));
      }
      pulseRaf = requestAnimationFrame(step);
    };
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches) pulseRaf = requestAnimationFrame(step);
  }

  // ---------- alertas de sismos ----------
  function checkQuakeAlerts(fresh) {
    if (!VA.canNotify()) return;
    const min = Number($("a-min").value);
    const home = VA.home;
    const nearOnly = $("a-near").checked && home;
    for (const q of fresh) {
      if (VA.alerted.has(q.id)) continue;
      if (!(q.mag >= min || q.tsunami === 1)) continue;
      if (nearOnly && q.tsunami !== 1 && distKm([home.lat, home.lng], [q.lat, q.lng]) > VA.radius) continue;
      VA.alerted.add(q.id);
      const far = home ? ` · a ${fmtNum.format(Math.round(distKm([home.lat, home.lng], [q.lat, q.lng])))} km de tu zona` : "";
      VA.notify(q.tsunami === 1 ? `Posible tsunami · M${q.mag.toFixed(1)}` : `Sismo M${q.mag.toFixed(1)}`,
        `${q.place}\n${fmtDate.format(q.time)}${far}`, q.id, () => VA.focusEvent({ lat: q.lat, lng: q.lng, zoom: 6, popup: () => quakePopup(q) }));
    }
    VA.saveAlerted();
  }
  $("a-test").addEventListener("click", async () => {
    if (!(await VA.ensurePermission())) return toast("Las notificaciones están bloqueadas.");
    const top = [...quakes].sort((a, b) => b.mag - a.mag)[0];
    new Notification(top ? `Sismo M${top.mag.toFixed(1)}` : "Visor de Amenazas", { body: top ? top.place : "Las notificaciones funcionan." });
  });

  // ---------- ShakeMap ----------
  const MMI_ROMAN = ["", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII"];
  async function showShakeMap(detailUrl, title) {
    try {
      toast("Cargando ShakeMap…", { ttl: 2500 });
      const det = await getJSON(detailUrl, 30000);
      const url = det.properties.products.shakemap?.[0]?.contents?.["download/cont_mmi.json"]?.url;
      if (!VA.safeUrl(url)) throw new Error("sin contornos");
      const geo = await getJSON(url, 30000);
      geo.features.forEach((f) => {
        const v = Math.round(f.properties.value);
        f.properties.label = MMI_ROMAN[v] || String(v);
        if (!/^#[0-9a-f]{6}$/i.test(f.properties.color || "")) f.properties.color = css("--q3");
      });
      VA.setData("va-shake", geo);
      $("shake-text").textContent = `ShakeMap · ${title}`;
      $("shake-chip").hidden = false;
      document.querySelector(".maplibregl-popup")?.remove();
      map.fitBounds(VA.bboxOf(geo.features.map((f) => f.geometry.coordinates)), { padding: 70, maxZoom: 8, duration: 1200 });
    } catch {
      toast("El USGS aún no publicó el ShakeMap de este sismo o no está disponible sin conexión.");
    }
  }
  $("shake-close").addEventListener("click", () => { VA.setData("va-shake", fc([])); $("shake-chip").hidden = true; });
  VA.on("popup", (el) => {
    const b = el.querySelector("[data-shake]");
    b?.addEventListener("click", () => showShakeMap(b.dataset.shake, b.dataset.title));
  });

  // =====================================================================
  // INCENDIOS
  // =====================================================================
  let firePoints = [];
  let firmsReq = 0;
  let hasKey = false;
  let firmsKey = desktop ? "" : store.get("firms-key") || "";
  const fireMode = () => document.querySelector('input[name="f-mode"]:checked').value;
  const RX = /prescribed|\bRX\b|pile burn|controlled burn/i;

  function syncFireUI() {
    const firms = fireMode() === "firms";
    $("firms-opts").hidden = !firms;
    $("eonet-opts").hidden = firms;
    $("firms-need-key").hidden = !(firms && !hasKey && !firmsKey);
    $("f-srcline").textContent = firms ? "NASA FIRMS · anomalías térmicas por satélite" : "NASA EONET · incidentes reportados";
  }
  const loadFires = () => { syncFireUI(); return fireMode() === "firms" ? loadFirms() : loadEonetFires(); };

  async function loadEonetFires() {
    VA.setCount("fires", "…");
    try {
      const d = await getJSON("https://eonet.gsfc.nasa.gov/api/v3/events?category=wildfires&status=open&days=30");
      if (fireMode() !== "eonet") return;
      const hideRx = $("f-norx").checked;
      const fire = css("--fire");
      const list = [];
      for (const ev of d.events) {
        if (hideRx && RX.test(ev.title)) continue;
        const geo = ev.geometry[ev.geometry.length - 1];
        if (!geo || geo.type !== "Point") continue;
        const [lng, lat] = geo.coordinates;
        const t = Date.parse(geo.date);
        const ha = geo.magnitudeUnit === "acres" && geo.magnitudeValue ? geo.magnitudeValue * 0.404686 : null;
        const title = ev.title.replace(/^Wildfire\s*/i, "").trim();
        const popup = () => popupHTML(RX.test(ev.title) ? "Quema prescrita · EONET" : "Incendio forestal · EONET", title, [
          ["Actualizado", `${fmtDate.format(t)} (${ago(t)})`],
          ["Superficie", ha ? `${fmtNum.format(Math.round(ha))} ha` : null],
          ["Fuente", ev.sources.map((s) => s.id).join(", ")],
        ], { links: [[ev.sources[0]?.url, "Fuente original"]] });
        list.push({
          id: ev.id, type: "fires", title, time: t, sev: ha ? Math.min(1, Math.log10(1 + ha) / 5) : 0.15,
          badge: ha ? (ha >= 1000 ? `${Math.round(ha / 1000)}k` : `${Math.round(ha)}`) : "–", color: fire, lat, lng, zoom: 10,
          meta: `${ha ? fmtNum.format(Math.round(ha)) + " ha" : "superficie sin dato"}`, popup, ha: ha || 0, sticky: true,
        });
      }
      VA.setData("va-fires", fc(list.map((e) => pt(e.lng, e.lat, { id: e.id, ha: e.ha }))));
      VA.setData("va-firms", fc([]));
      fireIndex = new Map(list.map((e) => [e.id, e]));
      firePoints = list.map((e) => ({ lat: e.lat, lng: e.lng }));
      VA.setCount("fires", list.length);
      VA.updateEvents("fires", list);
      VA.checkNearbyNew("fires");
    } catch (e) {
      VA.setCount("fires", 0, e.message);
    }
  }
  let fireIndex = new Map();

  function viewBbox() {
    const b = map.getBounds();
    const w = Math.max(-180, b.getWest()), e = Math.min(180, b.getEast());
    const s = Math.max(-90, b.getSouth()), n = Math.min(90, b.getNorth());
    if (e - w >= 300 || map.getZoom() < 2.5) return "world";
    return [w, s, e, n].map((x) => x.toFixed(2)).join(",");
  }
  function parseCSV(text) {
    const lines = text.trim().split(/\r?\n/);
    const head = lines.shift().split(",");
    const ix = (k) => head.indexOf(k);
    const iLat = ix("latitude"), iLon = ix("longitude"), iFrp = ix("frp"), iConf = ix("confidence"), iDate = ix("acq_date"), iTime = ix("acq_time"), iDN = ix("daynight"), iSat = ix("satellite");
    return lines.map((l) => {
      const c = l.split(",");
      return { lat: +c[iLat], lng: +c[iLon], frp: +c[iFrp] || 0, conf: c[iConf], date: c[iDate], time: (c[iTime] || "").padStart(4, "0"), dn: c[iDN], sat: c[iSat] };
    }).filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng));
  }
  const confLabel = (c) => ({ l: "baja", n: "nominal", h: "alta" }[c] || (Number(c) >= 80 ? "alta" : Number(c) >= 30 ? "nominal" : c ? "baja" : "—"));
  let firmsPts = [];
  async function loadFirms() {
    if (!hasKey && !firmsKey) {
      VA.setData("va-firms", fc([])); VA.setData("va-fires", fc([]));
      firePoints = []; VA.setCount("fires", "sin clave"); VA.updateEvents("fires", []);
      return;
    }
    const req = ++firmsReq;
    VA.setCount("fires", "…");
    const params = { source: $("f-src").value, days: $("f-days").value, bbox: viewBbox() };
    try {
      const text = await VA.withCache(`firms:${params.source}:${params.days}:${params.bbox}`, async () => {
        VA.busy(1);
        try {
          if (desktop) { const r = await desktop.firms(params); if (!r.ok) throw new Error(r.error); return r.csv; }
          const qs = new URLSearchParams(params);
          if (firmsKey) qs.set("key", firmsKey);
          const r = await fetch("/api/firms?" + qs);
          const body = await r.text();
          if (!r.ok) throw new Error(body);
          return body;
        } finally { VA.busy(-1); }
      });
      if (req !== firmsReq || fireMode() !== "firms") return;
      let pts = parseCSV(text);
      if ($("f-hiconf").checked) pts = pts.filter((p) => confLabel(p.conf) !== "baja");
      firmsPts = pts;
      VA.setData("va-firms", fc(pts.map((p, i) => pt(p.lng, p.lat, { i, frp: p.frp }))));
      VA.setData("va-fires", fc([]));
      firePoints = pts.map((p) => ({ lat: p.lat, lng: p.lng }));
      const hot = css("--fire");
      VA.updateEvents("fires", [...pts].sort((a, b) => b.frp - a.frp).slice(0, 200).map((p, i) => ({
        id: `firms-${p.date}-${p.time}-${p.lat}-${p.lng}`, type: "fires", title: `Foco de calor ${VA.fmtCoord(p.lat, p.lng)}`,
        time: Date.parse(`${p.date}T${p.time.slice(0, 2)}:${p.time.slice(2)}:00Z`), sev: Math.min(1, Math.log10(1 + p.frp) / 3),
        badge: Math.round(p.frp) + "", color: hot, lat: p.lat, lng: p.lng, zoom: 11, meta: `${p.frp.toFixed(0)} MW · confianza ${confLabel(p.conf)}`,
        popup: () => firmsPopup(p),
      })));
      VA.setCount("fires", pts.length);
    } catch (e) {
      if (req !== firmsReq) return;
      VA.setCount("fires", 0, e.message);
      toast(/key/i.test(e.message) ? "La clave de NASA FIRMS no es válida. Revísala en Ajustes." : "FIRMS no respondió. Prueba con menos días o un área más pequeña.");
    }
  }
  const firmsPopup = (p) => popupHTML("Foco de calor · NASA FIRMS", VA.fmtCoord(p.lat, p.lng), [
    ["Detección (UTC)", `${p.date} ${p.time.slice(0, 2)}:${p.time.slice(2)}`],
    ["Potencia radiativa", `${p.frp.toFixed(1)} MW`],
    ["Confianza", confLabel(p.conf)],
    ["Paso", p.dn === "D" ? "diurno" : "nocturno"],
    ["Satélite", p.sat],
  ]);
  let moveTimer;
  map.on("moveend", () => {
    if (fireMode() !== "firms" || !VA.layerOn("fires")) return;
    clearTimeout(moveTimer); moveTimer = setTimeout(loadFirms, 800);
  });
  document.querySelectorAll('input[name="f-mode"]').forEach((r) => r.addEventListener("change", () => { store.set("f-mode", fireMode()); loadFires(); }));
  ["f-src", "f-days"].forEach((id) => $(id).addEventListener("change", () => { store.set(id, $(id).value); loadFires(); }));
  ["f-norx", "f-hiconf"].forEach((id) => $(id).addEventListener("change", () => { store.set(id, $(id).checked ? "1" : "0"); loadFires(); }));

  function syncKeyStatus() {
    const saved = hasKey || !!firmsKey;
    $("f-key").placeholder = saved ? "Clave guardada · escribe otra para cambiarla" : "32 caracteres";
    $("key-where").textContent = saved ? (desktop ? "Clave guardada y cifrada en este equipo." : "Clave guardada en este navegador.") : (desktop ? "Se guarda cifrada en este equipo." : "Se guarda solo en este navegador.");
    $("key-where").className = saved ? "key-ok" : "";
    $("f-key-clear").hidden = !saved;
    syncFireUI();
  }
  async function saveKey(value) {
    value = value.replace(/[^A-Za-z0-9]/g, "");
    if (desktop) hasKey = await desktop.setFirmsKey(value);
    else { firmsKey = value; store.set("firms-key", value); }
    $("f-key").value = "";
    syncKeyStatus();
    toast(value ? "Clave de NASA FIRMS guardada." : "Clave de NASA FIRMS eliminada.");
    if (fireMode() === "firms") loadFires();
  }
  $("f-key-save").addEventListener("click", () => { if ($("f-key").value.trim()) saveKey($("f-key").value.trim()); });
  $("f-key").addEventListener("keydown", (e) => { if (e.key === "Enter") $("f-key-save").click(); });
  $("f-key-clear").addEventListener("click", () => saveKey(""));
  $("go-key").addEventListener("click", () => { VA.selectTab("settings"); setTimeout(() => $("f-key").focus(), 50); });

  // =====================================================================
  // INUNDACIONES
  // =====================================================================
  const geomCache = new Map();
  let floodRaw = { gdacs: [], eonet: [] };
  let floodGen = 0;
  async function loadFloods() {
    VA.setCount("floods", "…");
    const [gd, eo] = await Promise.allSettled([
      getJSON("https://www.gdacs.org/gdacsapi/api/events/geteventlist/SEARCH?eventlist=FL"),
      getJSON("https://eonet.gsfc.nasa.gov/api/v3/events?category=floods&status=open"),
    ]);
    if (gd.status === "rejected" && eo.status === "rejected") { VA.setCount("floods", 0, gd.reason?.message); return; }
    floodRaw = { gdacs: gd.status === "fulfilled" ? gd.value.features || [] : floodRaw.gdacs, eonet: eo.status === "fulfilled" ? eo.value.events || [] : floodRaw.eonet };
    drawFloods();
  }
  const keepByAge = (p, age) => age === "current" ? p.iscurrent === "true" : Date.now() - Date.parse(p.todate) <= Number(age) * DAY;
  function drawFloods() {
    const gen = ++floodGen;
    const age = $("fl-age").value;
    const feats = floodRaw.gdacs.filter((f) => keepByAge(f.properties, age));
    const list = [], polys = [];
    for (const f of feats) {
      const p = f.properties, [lng, lat] = f.geometry.coordinates;
      const current = p.iscurrent === "true", to = Date.parse(p.todate), from = Date.parse(p.fromdate);
      const key = `${p.eventid}-${p.episodeid}`;
      const popup = () => popupHTML("Inundación · GDACS", p.name || "Inundación", [
        ["Alerta", alertEs(p.alertlevel)], ["País", p.country],
        ["Periodo", `${fmtDay.format(from)} – ${fmtDay.format(to)}`], ["Estado", current ? "en curso" : "finalizada"], ["Modelo", p.source],
      ], { links: [[p.url?.report, "Informe GDACS"]] });
      list.push({ id: "gdacs-" + key, type: "floods", title: p.name || "Inundación", time: current ? Date.now() : to, sev: (p.alertscore || 1) / 3,
        badge: "≈", color: alertColor(p.alertlevel), lat, lng, zoom: 6, level: p.alertlevel, sticky: current,
        meta: `Alerta ${alertEs(p.alertlevel)} · ${current ? "en curso" : "hasta " + fmtDay.format(to)}`, popup, key, url: p.url?.geometry });
    }
    for (const ev of floodRaw.eonet) {
      const geo = ev.geometry[ev.geometry.length - 1];
      if (!geo || geo.type !== "Point") continue;
      const [lng, lat] = geo.coordinates, t = Date.parse(geo.date);
      list.push({ id: ev.id, type: "floods", title: ev.title, time: t, sev: 0.4, badge: "≈", color: css("--flood"), lat, lng, zoom: 7, sticky: true,
        meta: "EONET · evento abierto", popup: () => popupHTML("Inundación · EONET", ev.title, [["Actualizado", `${fmtDate.format(t)} (${ago(t)})`], ["Fuente", ev.sources.map((s) => s.id).join(", ")]], { links: [[ev.sources[0]?.url, "Fuente original"]] }) });
    }
    floodIndex = new Map(list.map((e) => [e.id, e]));
    const draw = () => {
      VA.setData("va-floods-pts", fc(list.map((e) => pt(e.lng, e.lat, { id: e.id, color: e.color }))));
      VA.setData("va-floods-poly", fc(polys));
    };
    draw();
    VA.setCount("floods", list.length);
    VA.updateEvents("floods", list);
    VA.checkNearbyNew("floods");
    // polígonos de área afectada en segundo plano
    (async () => {
      for (const e of list.filter((x) => x.url)) {
        if (gen !== floodGen) return;
        try {
          if (!geomCache.has(e.key)) geomCache.set(e.key, (await getJSON(e.url, 25000)).features.filter((x) => /Poly_Affected/.test(x.properties.Class)));
        } catch { geomCache.set(e.key, []); }
        for (const g of geomCache.get(e.key)) polys.push({ type: "Feature", properties: { id: e.id, color: e.color }, geometry: g.geometry });
        if (gen === floodGen) draw();
      }
    })();
  }
  let floodIndex = new Map();
  $("fl-age").addEventListener("change", () => { store.set("fl-age", $("fl-age").value); drawFloods(); });

  // =====================================================================
  // TSUNAMIS
  // =====================================================================
  const CAT_ES = { warning: "Alerta", advisory: "Advertencia", watch: "Vigilancia", threat: "Amenaza", information: "Informativo" };
  const catKey = (c) => Object.keys(CAT_ES).find((k) => String(c).toLowerCase().includes(k)) || "information";
  let warnMarkers = [], warnEvents = [], histEvents = [], tsuRaw = [], tsuFrom = null;

  function pulseMarker(lng, lat, color, size, popupFn) {
    const el = document.createElement("div");
    el.className = "mk-pulse"; el.style.setProperty("--c", color); el.style.setProperty("--s", size + "px");
    const m = new maplibregl.Marker({ element: el }).setLngLat([lng, lat]).addTo(map);
    if (popupFn) {
      el.style.pointerEvents = "auto"; el.style.cursor = "pointer";
      el.addEventListener("click", (ev) => { ev.stopPropagation(); VA.openPopup([lng, lat], popupFn()); });
    }
    return m;
  }
  async function loadTsunamiWarnings() {
    let entries = [];
    try { entries = await viaMain("tsunami-warnings", () => desktop.tsunamiWarnings(), "/api/tsunami-warnings", "entries"); } catch { /* sin servidor */ }
    const now = Date.now();
    warnMarkers.forEach((m) => m.remove());
    warnEvents = entries.filter((w) => w.lat !== null && now - Date.parse(w.updated) < 3 * DAY).map((w) => {
      const k = catKey(w.category), serious = k !== "information", t = Date.parse(w.updated);
      const popup = () => popupHTML(`Boletín de tsunami · ${w.center}`, `${CAT_ES[k]} · ${titleCase(w.region)}`, [
        ["Emitido", `${fmtDate.format(t)} (${ago(t)})`], ["Magnitud preliminar", w.magnitude],
        ["Significado", { warning: "Se espera un tsunami peligroso: evacuar zonas costeras.", advisory: "Corrientes fuertes y oleaje peligroso cerca de la costa.", watch: "Posible tsunami: estar preparados.", threat: "Amenaza de tsunami para costas cercanas al epicentro.", information: "Sin amenaza de tsunami o evaluación en curso." }[k]],
      ], { extra: serious ? '<p class="warn">Sigue las instrucciones de las autoridades locales.</p>' : "", links: [[w.bulletin, "Boletín completo"], ["https://www.tsunami.gov/", "tsunami.gov"]] });
      return { id: `tw-${w.center}-${w.updated}-${w.region}`, type: "tsunami", title: `${CAT_ES[k]}: ${titleCase(w.region)}`, time: t,
        sev: serious ? 0.97 : 0.5, badge: serious ? "!" : "i", color: serious ? css("--red") : css("--tsu"), lat: w.lat, lng: w.lon, zoom: 5,
        meta: "Boletín oficial", tag: serious ? "aviso oficial" : "", official: k, popup };
    });
    warnMarkers = warnEvents.map((e) => {
      const color = e.official !== "information" ? css("--red") : css("--tsu");
      const el = document.createElement("div");
      el.className = "mk-warn"; el.title = e.title;
      const ring = document.createElement("div");
      ring.className = "mk-pulse"; ring.style.setProperty("--c", color); ring.style.setProperty("--s", (e.official !== "information" ? 64 : 48) + "px");
      const badge = document.createElement("div");
      badge.className = "mk-badge"; badge.style.setProperty("--c", color); badge.append(VA.hzIcon("tsunami"));
      el.append(ring, badge);
      el.addEventListener("click", (ev) => { ev.stopPropagation(); VA.openPopup([e.lng, e.lat], e.popup()); });
      return new maplibregl.Marker({ element: el }).setLngLat([e.lng, e.lat]).addTo(map);
    });
    // aviso de escritorio para alertas, advertencias y vigilancias nuevas
    for (const e of warnEvents) {
      if (e.official === "information" || VA.alerted.has(e.id) || now - e.time > 12 * 3600e3) continue;
      VA.alerted.add(e.id);
      VA.notify(`Tsunami · ${e.title}`, "Boletín oficial de tsunami.gov. Sigue las instrucciones de las autoridades locales.", e.id, () => VA.focusEvent(e), true);
      VA.live(e);
    }
    VA.saveAlerted();
    VA.applyVisibility("tsunami");
    publishTsunami();
  }
  async function loadTsunamiHistory(force) {
    if (!$("ts-hist").checked) { histEvents = []; VA.setData("va-tsu-hist", fc([])); VA.setData("va-tsu-halo", fc([])); publishTsunami(); return; }
    const from = $("ts-from").value;
    if (force || tsuFrom !== from || !tsuRaw.length) {
      VA.setCount("tsunami", "…");
      const url = `https://www.ngdc.noaa.gov/hazel/hazard-service/api/v1/tsunamis/events?minYear=${from}`;
      try {
        const first = await getJSON(url, 45000);
        const rest = await Promise.all(Array.from({ length: Math.max(0, first.totalPages - 1) }, (_, i) => getJSON(`${url}&page=${i + 2}`, 45000).catch(() => ({ items: [] }))));
        tsuRaw = [first, ...rest].flatMap((d) => d.items).filter((e) => Number.isFinite(e.latitude) && Number.isFinite(e.longitude) && e.eventValidity >= 3);
        tsuFrom = from;
      } catch (e) { VA.setCount("tsunami", 0, e.message); return; }
    }
    const minH = Number($("ts-min").value);
    const items = tsuRaw.filter((e) => (minH === 0 ? true : (e.maxWaterHeight || 0) >= minH));
    const tsu = css("--tsu");
    const CAUSE = { 1: "sismo", 2: "sismo dudoso", 3: "sismo y deslizamiento", 4: "volcán", 5: "volcán y sismo", 6: "volcán, sismo y deslizamiento", 7: "volcán y deslizamiento", 8: "deslizamiento", 9: "meteorológica", 10: "explosión", 11: "astronómica" };
    histEvents = items.map((e) => {
      const h = e.maxWaterHeight;
      const place = e.locationName ? `${titleCase(e.locationName)}, ${titleCase(e.country || "")}` : titleCase(e.country || "");
      const date = [e.year, e.month, e.day].filter(Boolean).map((x) => String(x).padStart(2, "0")).join("-");
      return { id: "tsu-" + e.id, type: "tsunami", title: place, time: Date.UTC(e.year, (e.month || 1) - 1, e.day || 1),
        sev: Math.min(0.7, 0.35 * Math.min(1, Math.log2(1 + (h || 0)) / 6) + 0.35 * Math.min(1, Math.log10(1 + (e.deathsTotal || 0)) / 4)),
        badge: h ? `${h >= 10 ? Math.round(h) : Math.round(h * 10) / 10}m` : "?", color: tsu, lat: e.latitude, lng: e.longitude, zoom: 6, h: h || 0,
        meta: `${e.year} · ${e.eqMagnitude ? "sismo M" + e.eqMagnitude : CAUSE[e.causeCode] || ""}${e.deathsTotal ? " · " + fmtNum.format(e.deathsTotal) + " víctimas" : ""}`,
        popup: () => popupHTML("Tsunami registrado · NOAA", place, [
          ["Fecha", date], ["Ola máxima", h ? `${h} m` : "sin dato"], ["Sismo de origen", e.eqMagnitude ? `M${e.eqMagnitude}` : null],
          ["Puntos de llegada", e.numRunups], ["Víctimas mortales", e.deathsTotal ? fmtNum.format(e.deathsTotal) : null], ["Causa", CAUSE[e.causeCode]],
        ], { links: [[`https://www.ngdc.noaa.gov/hazel/view/hazards/tsunami/event-more-info/${encodeURIComponent(e.id)}`, "Ficha NOAA"]] }) };
    });
    tsuIndex = new Map(histEvents.map((e) => [e.id, e]));
    VA.setData("va-tsu-hist", fc(histEvents.map((e) => pt(e.lng, e.lat, { id: e.id, h: e.h }))));
    VA.setData("va-tsu-halo", fc(histEvents.filter((e) => e.h >= 1).map((e) => {
      const c = VA.circle([e.lng, e.lat], Math.min(350, 30 + 50 * Math.log2(1 + e.h)), 48);
      c.properties = { h: e.h }; return c;
    })));
    publishTsunami();
  }
  let tsuIndex = new Map();
  function publishTsunami() {
    VA.setCount("tsunami", warnEvents.length + histEvents.length + quakes.filter((q) => q.tsunami === 1).length);
    VA.updateEvents("tsunami", [...warnEvents, ...histEvents]);
  }
  function renderTsuSummary() { VA.renderSummary(); }
  VA.setSummary("tsunami", () => {
    const official = warnEvents.filter((e) => e.official !== "information").length;
    const possible = quakes.filter((q) => q.tsunami === 1).length;
    return { n: official + possible + (warnEvents.length - official), hot: official > 0,
      x: official ? `${official} aviso${official > 1 ? "s" : ""} oficial${official > 1 ? "es" : ""}` : possible ? `${possible} posible${possible > 1 ? "s" : ""}` : warnEvents.length ? `${warnEvents.length} boletín informativo` : "sin avisos",
      title: "Boletines oficiales de tsunami.gov (3 días) y sismos marcados por el USGS" };
  });
  $("ts-hist").addEventListener("change", () => {
    store.set("ts-hist", $("ts-hist").checked ? "1" : "0");
    $("ts-hist-opts").hidden = !$("ts-hist").checked;
    loadTsunamiHistory();
  });
  $("ts-from").addEventListener("change", () => { store.set("ts-from", $("ts-from").value); loadTsunamiHistory(); });
  $("ts-min").addEventListener("change", () => { store.set("ts-min", $("ts-min").value); loadTsunamiHistory(); });

  // =====================================================================
  // VOLCANES
  // =====================================================================
  VA.image("va-volcano", () => {
    const s = 64, c = document.createElement("canvas"); c.width = c.height = s;
    const g = c.getContext("2d");
    g.fillStyle = "#fff"; g.strokeStyle = "#fff"; g.lineCap = "round"; g.lineJoin = "round";
    // cono con cráter y tres chorros de lava (misma forma que el icono hz-volcanoes)
    const u = s / 24;
    g.beginPath(); g.moveTo(2 * u, 22 * u); g.lineTo(8.6 * u, 12 * u); g.lineTo(10.6 * u, 13.6 * u); g.lineTo(12 * u, 12.4 * u);
    g.lineTo(13.4 * u, 13.6 * u); g.lineTo(15.4 * u, 12 * u); g.lineTo(22 * u, 22 * u); g.closePath(); g.fill();
    g.lineWidth = 2.2 * u; g.beginPath();
    g.moveTo(12 * u, 9.6 * u); g.lineTo(12 * u, 4 * u);
    g.moveTo(9 * u, 10.2 * u); g.lineTo(6.8 * u, 6.4 * u);
    g.moveTo(15 * u, 10.2 * u); g.lineTo(17.2 * u, 6.4 * u); g.stroke();
    return { data: g.getImageData(0, 0, s, s), opts: { sdf: true, pixelRatio: 2 } };
  });
  let volcRaw = { gdacs: [], eonet: [] };
  async function loadVolcanoes() {
    VA.setCount("volcanoes", "…");
    const [gd, eo] = await Promise.allSettled([
      getJSON("https://www.gdacs.org/gdacsapi/api/events/geteventlist/SEARCH?eventlist=VO"),
      getJSON("https://eonet.gsfc.nasa.gov/api/v3/events?category=volcanoes&status=open"),
    ]);
    if (gd.status === "rejected" && eo.status === "rejected") { VA.setCount("volcanoes", 0, gd.reason?.message); return; }
    volcRaw = { gdacs: gd.status === "fulfilled" ? gd.value.features || [] : volcRaw.gdacs, eonet: eo.status === "fulfilled" ? eo.value.events || [] : volcRaw.eonet };
    drawVolcanoes();
  }
  function drawVolcanoes() {
    const age = $("vo-age").value;
    const list = [];
    for (const f of volcRaw.gdacs.filter((f) => keepByAge(f.properties, age))) {
      const p = f.properties, [lng, lat] = f.geometry.coordinates;
      const from = Date.parse(p.fromdate), to = Date.parse(p.todate), current = p.iscurrent === "true";
      const name = (p.eventname || p.name || "Volcán").replace(/^Eruption\s*/i, "").trim();
      list.push({ id: `vo-${p.eventid}`, type: "volcanoes", title: `${name}, ${p.country || ""}`.replace(/, $/, ""), time: current ? Date.now() : to,
        sev: 0.3 + 0.2 * (p.alertscore || 1), badge: "▲", color: alertColor(p.alertlevel), lat, lng, zoom: 9, level: p.alertlevel, sticky: true,
        meta: `Alerta ${alertEs(p.alertlevel)} · ${current ? "en curso" : ago(to)}`, big: p.alertlevel === "Red" ? 1 : 0,
        popup: () => popupHTML("Volcán · GDACS", name, [["Alerta", alertEs(p.alertlevel)], ["País", p.country],
          ["Actividad", `${fmtDay.format(from)} – ${current ? "en curso" : fmtDay.format(to)}`], ["Detalle", p.severitydata?.severitytext]],
          { links: [[p.url?.report, "Informe GDACS"], ["https://volcano.si.edu/", "Smithsonian GVP"], ["https://rnvv.sernageomin.cl/", "SERNAGEOMIN (Chile)"]] }) });
    }
    const volc = css("--volc");
    for (const ev of volcRaw.eonet) {
      const geo = ev.geometry[ev.geometry.length - 1];
      if (!geo || geo.type !== "Point") continue;
      const [lng, lat] = geo.coordinates;
      if (list.some((v) => distKm([v.lat, v.lng], [lat, lng]) < 25)) continue;
      const t = Date.parse(geo.date), name = ev.title.replace(/\s*Volcano.*$/i, "").trim();
      list.push({ id: ev.id, type: "volcanoes", title: name, time: t, sev: 0.35, badge: "▲", color: volc, lat, lng, zoom: 9, sticky: true, big: 0,
        meta: `En erupción · reporte ${ago(t)}`,
        popup: () => popupHTML("Volcán en erupción · EONET", ev.title, [["Último reporte", `${fmtDate.format(t)} (${ago(t)})`], ["Fuente", ev.sources.map((s) => s.id).join(", ")]], { links: [[ev.sources[0]?.url, "Fuente original"]] }) });
    }
    volcIndex = new Map(list.map((e) => [e.id, e]));
    VA.setData("va-volc", fc(list.map((e) => pt(e.lng, e.lat, { id: e.id, color: e.color, big: e.big }))));
    VA.setCount("volcanoes", list.length);
    VA.updateEvents("volcanoes", list);
    VA.checkNearbyNew("volcanoes");
  }
  let volcIndex = new Map();
  $("vo-age").addEventListener("change", () => { store.set("vo-age", $("vo-age").value); drawVolcanoes(); });
  VA.setSummary("volcanoes", () => {
    const hot = VA.events.volcanoes.filter((e) => e.level === "Red" || e.level === "Orange").length;
    return { n: VA.events.volcanoes.length, x: hot ? `${hot} en alerta` : VA.events.volcanoes.length ? "activos" : "", hot: hot > 0 };
  });

  // =====================================================================
  // CICLONES
  // =====================================================================
  const cycGeom = new Map();
  let cycRaw = [], cycMarkers = [], cycGen = 0;
  async function loadCyclones() {
    VA.setCount("cyclones", "…");
    try { cycRaw = (await getJSON("https://www.gdacs.org/gdacsapi/api/events/geteventlist/SEARCH?eventlist=TC")).features || []; drawCyclones(); }
    catch (e) { VA.setCount("cyclones", 0, e.message); }
  }
  function drawCyclones() {
    const gen = ++cycGen;
    const feats = cycRaw.filter((f) => keepByAge(f.properties, $("cy-age").value));
    cycMarkers.forEach((m) => m.remove());
    const list = [], areas = [], lines = [];
    for (const f of feats) {
      const p = f.properties, [lng, lat] = f.geometry.coordinates, current = p.iscurrent === "true", to = Date.parse(p.todate);
      const color = p.alertlevel === "Red" ? css("--red") : p.alertlevel === "Orange" ? css("--orange") : css("--cyc");
      const name = (p.eventname || p.name || "Ciclón").replace(/^Tropical Cyclone\s*/i, "");
      const sev = p.severitydata?.severitytext || "", kmh = Number((sev.match(/(\d+)\s*km\/h/) || [])[1]) || null;
      const popup = () => popupHTML("Ciclón tropical · GDACS", name, [["Alerta", alertEs(p.alertlevel)], ["Viento máximo", kmh ? `${kmh} km/h` : null],
        ["Categoría", sev.replace(/\(.*\)/, "").trim() || null], ["Países", (p.affectedcountries || []).map((c) => c.countryname).join(", ") || p.country],
        ["Estado", current ? "activo" : `finalizado ${fmtDay.format(to)}`]], { links: [[p.url?.report, "Informe GDACS"]] });
      const e = { id: `tc-${p.eventid}`, type: "cyclones", title: name, time: current ? Date.now() : to, sev: 0.45 + 0.17 * (p.alertscore || 1),
        badge: kmh ? String(kmh) : "≋", color, lat, lng, zoom: 5, level: p.alertlevel, sticky: current, current,
        meta: `${kmh ? kmh + " km/h · " : ""}alerta ${alertEs(p.alertlevel)} · ${current ? "activo" : ago(to)}`, popup };
      list.push(e);
      const el = document.createElement("div");
      el.className = "mk-cyc" + (current ? "" : " past"); el.title = name;
      el.style.setProperty("--c", color);
      el.style.width = el.style.height = (current ? 32 : 24) + "px";
      el.append(VA.hzIcon("cyclones"));
      el.addEventListener("click", (ev) => { ev.stopPropagation(); VA.openPopup([lng, lat], popup()); });
      cycMarkers.push(new maplibregl.Marker({ element: el }).setLngLat([lng, lat]).addTo(map));
      const key = `${p.eventid}-${p.episodeid}`;
      (async () => {
        try { if (!cycGeom.has(key)) cycGeom.set(key, (await getJSON(p.url.geometry, 25000)).features); } catch { return; }
        if (gen !== cycGen) return;
        const W = { Poly_Red: "red", Poly_Orange: "orange", Poly_Green: "green" };
        for (const ft of cycGeom.get(key)) {
          const cls = ft.properties.Class || "";
          if ($("cy-cone").checked && cls === "Poly_Cones") areas.push({ type: "Feature", properties: { kind: "cone", color }, geometry: ft.geometry });
          else if ($("cy-cone").checked && W[cls]) areas.push({ type: "Feature", properties: { kind: W[cls], color: css("--" + W[cls]) }, geometry: ft.geometry });
          else if (/^Line_Line/.test(cls)) lines.push({ type: "Feature", properties: { color }, geometry: ft.geometry });
        }
        VA.setData("va-cyc-areas", fc(areas));
        VA.setData("va-cyc-lines", fc(lines));
      })();
    }
    VA.setData("va-cyc-areas", fc([])); VA.setData("va-cyc-lines", fc([]));
    VA.applyVisibility("cyclones");
    VA.setCount("cyclones", list.length);
    VA.updateEvents("cyclones", list);
    VA.checkNearbyNew("cyclones");
  }
  $("cy-age").addEventListener("change", () => { store.set("cy-age", $("cy-age").value); drawCyclones(); });
  $("cy-cone").addEventListener("change", () => { store.set("cy-cone", $("cy-cone").checked ? "1" : "0"); drawCyclones(); });
  VA.setSummary("cyclones", () => {
    const now = VA.events.cyclones.filter((e) => e.current).length;
    const max = VA.events.cyclones.reduce((m, e) => Math.max(m, Number(e.badge) || 0), 0);
    return { n: VA.events.cyclones.length, x: max ? `máx. ${max} km/h` : now ? `${now} activos` : "ninguno", hot: max >= 118 };
  });

  // =====================================================================
  // Resúmenes de sismos, incendios e inundaciones
  // =====================================================================
  VA.setSummary("quakes", () => {
    const max = quakes.reduce((m, q) => Math.max(m, q.mag), 0);
    const lastHour = quakes.filter((q) => Date.now() - q.time < 3600e3).length;
    return { n: VA.events.quakes.length, x: quakes.length ? `máx. M${max.toFixed(1)}` : "", hot: max >= 6, title: lastHour ? `${lastHour} en la última hora` : "" };
  });
  VA.setSummary("fires", () => ({ n: fireMode() === "firms" && !hasKey && !firmsKey ? null : fireMode() === "firms" ? firePoints.length : VA.events.fires.length, x: fireMode() === "firms" ? "focos de calor" : "activos" }));
  VA.setSummary("floods", () => {
    const reds = VA.events.floods.filter((e) => e.level === "Red").length;
    return { n: VA.events.floods.length, x: reds ? `${reds} roja${reds > 1 ? "s" : ""}` : VA.events.floods.length ? "en curso" : "ninguna", hot: reds > 0 };
  });

  // =====================================================================
  // Capas del mapa
  // =====================================================================
  function addLayers() {
    const s = (id) => { if (!map.getSource(id)) map.addSource(id, { type: "geojson", data: fc([]) }); };
    ["va-cyc-areas", "va-cyc-lines", "va-floods-poly", "va-floods-pts", "va-tsu-halo", "va-tsu-hist", "va-firms", "va-fires", "va-volc", "va-quakes", "va-shake"].forEach(s);

    // bajo las etiquetas del mapa base
    VA.addLayer({ id: "va-cyc-areas", type: "fill", source: "va-cyc-areas", paint: { "fill-color": ["get", "color"], "fill-opacity": ["case", ["==", ["get", "kind"], "cone"], 0.08, 0.14] } }, { below: true });
    VA.addLayer({ id: "va-cyc-areas-line", type: "line", source: "va-cyc-areas", filter: ["==", ["get", "kind"], "cone"], paint: { "line-color": ["get", "color"], "line-width": 1.2, "line-dasharray": [3, 2] } }, { below: true });
    VA.addLayer({ id: "va-floods-poly", type: "fill", source: "va-floods-poly", paint: { "fill-color": ["get", "color"], "fill-opacity": 0.26 } }, { below: true });
    VA.addLayer({ id: "va-floods-poly-line", type: "line", source: "va-floods-poly", paint: { "line-color": ["get", "color"], "line-width": 1.2 } }, { below: true });
    VA.addLayer({ id: "va-tsu-halo", type: "fill", source: "va-tsu-halo", paint: { "fill-color": css("--tsu"), "fill-opacity": 0.07, "fill-outline-color": css("--tsu") } }, { below: true });
    VA.addLayer({ id: "va-firms-heat", type: "heatmap", source: "va-firms", maxzoom: 8,
      paint: {
        "heatmap-weight": ["interpolate", ["linear"], ["get", "frp"], 0, 0.2, 50, 0.7, 300, 1],
        "heatmap-intensity": ["interpolate", ["linear"], ["zoom"], 0, 0.8, 7, 2],
        "heatmap-radius": ["interpolate", ["linear"], ["zoom"], 0, 3, 4, 10, 8, 18],
        "heatmap-color": ["interpolate", ["linear"], ["heatmap-density"], 0, "rgba(255,90,31,0)", 0.2, "rgba(255,120,40,0.45)", 0.5, "rgba(255,80,20,0.75)", 0.8, "rgba(255,200,60,0.9)", 1, "rgba(255,250,200,1)"],
        "heatmap-opacity": ["interpolate", ["linear"], ["zoom"], 6, 1, 8, 0],
      } }, { below: true });

    // sobre las etiquetas
    VA.addLayer({ id: "va-cyc-lines", type: "line", source: "va-cyc-lines", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": ["get", "color"], "line-width": 2.4 } });
    VA.addLayer({ id: "va-floods-pts", type: "circle", source: "va-floods-pts", paint: { "circle-color": ["get", "color"], "circle-radius": 6, "circle-stroke-color": "#fff", "circle-stroke-width": 1.5 } });
    VA.addLayer({ id: "va-tsu-hist", type: "circle", source: "va-tsu-hist", paint: { "circle-color": css("--tsu"), "circle-radius": ["case", [">=", ["get", "h"], 1], 4.5, 3], "circle-opacity": 0.85, "circle-stroke-color": "#fff", "circle-stroke-width": 0.8 } });
    VA.addLayer({ id: "va-firms-pts", type: "circle", source: "va-firms", minzoom: 6,
      paint: { "circle-color": ["case", [">=", ["get", "frp"], 50], "#ffd23f", css("--fire")], "circle-radius": ["interpolate", ["linear"], ["zoom"], 6, 2.5, 10, 5], "circle-opacity": ["interpolate", ["linear"], ["zoom"], 6, 0, 7, 0.9] } });
    VA.addLayer({ id: "va-fires", type: "circle", source: "va-fires", paint: { "circle-color": css("--fire"), "circle-radius": ["case", [">", ["get", "ha"], 1000], 8, 6], "circle-stroke-color": "#fff", "circle-stroke-width": 1.6 } });
    VA.addLayer({ id: "va-volc", type: "symbol", source: "va-volc",
      layout: { "icon-image": "va-volcano", "icon-size": ["case", ["==", ["get", "big"], 1], 0.95, 0.72], "icon-allow-overlap": true, "icon-anchor": "bottom" },
      paint: { "icon-color": ["get", "color"], "icon-halo-color": "#ffffff", "icon-halo-width": 1.6, "icon-halo-blur": 0.2 } });
    VA.addLayer({ id: "va-quakes-glow", type: "circle", source: "va-quakes", filter: ["==", ["get", "fresh"], 1],
      paint: { "circle-color": quakeColor(), "circle-radius": quakeRadius(1.4), "circle-opacity": 0.3, "circle-blur": 0.4, "circle-pitch-alignment": "map" } });
    VA.addLayer({ id: "va-quakes", type: "circle", source: "va-quakes",
      layout: { "circle-sort-key": ["get", "mag"] },
      paint: { "circle-color": quakeColor(), "circle-radius": quakeRadius(), "circle-opacity": QUAKE_OPACITY,
        "circle-stroke-color": "rgba(255,255,255,0.9)", "circle-stroke-width": ["case", ["==", ["get", "fresh"], 1], 1.5, 0.6], "circle-pitch-alignment": "map" } });
    VA.addLayer({ id: "va-shake", type: "line", source: "va-shake", paint: { "line-color": ["get", "color"], "line-width": 2.4 } });
    VA.addLayer({ id: "va-shake-label", type: "symbol", source: "va-shake",
      layout: { "symbol-placement": "line", "text-field": ["get", "label"], "text-font": ["Noto Sans Bold"], "text-size": 12, "symbol-spacing": 220 },
      paint: { "text-color": ["get", "color"], "text-halo-color": "rgba(0,0,0,0.65)", "text-halo-width": 1.4 } });

    VA.registerLayer("quakes", ["va-quakes", "va-quakes-glow", "va-shake", "va-shake-label"]);
    VA.registerLayer("fires", ["va-firms-heat", "va-firms-pts", "va-fires"]);
    VA.registerLayer("floods", ["va-floods-poly", "va-floods-poly-line", "va-floods-pts"]);
    VA.registerLayer("tsunami", ["va-tsu-halo", "va-tsu-hist"], () => [...warnMarkers, ...tsuQuakeMarkers]);
    VA.registerLayer("volcanoes", ["va-volc"]);
    VA.registerLayer("cyclones", ["va-cyc-areas", "va-cyc-areas-line", "va-cyc-lines"], () => cycMarkers);

    // clics (prioridad: lo puntual antes que las áreas)
    const byId = (index) => (f) => index.get(f.properties.id)?.popup();
    VA.clickable("va-quakes", (f) => { const q = quakeById.get(f.properties.id); return q && quakePopup(q); }, 10);
    VA.clickable("va-volc", byId({ get: (id) => volcIndex.get(id) }), 9);
    VA.clickable("va-fires", byId({ get: (id) => fireIndex.get(id) }), 8);
    VA.clickable("va-firms-pts", (f) => firmsPopup(firmsPts[f.properties.i]), 8);
    VA.clickable("va-floods-pts", byId({ get: (id) => floodIndex.get(id) }), 7);
    VA.clickable("va-tsu-hist", byId({ get: (id) => tsuIndex.get(id) }), 6);
    VA.clickable("va-floods-poly", byId({ get: (id) => floodIndex.get(id) }), 2);
    VA.hoverable("va-quakes", (f) => {
      const q = quakeById.get(f.properties.id);
      return q ? `<b>M${q.mag.toFixed(1)}</b> · ${esc(q.place)} · ${esc(ago(q.time))}` : "";
    });
    VA.hoverable("va-volc", (f) => esc(volcIndex.get(f.properties.id)?.title || ""));
    VA.hoverable("va-fires", (f) => esc(fireIndex.get(f.properties.id)?.title || ""));
  }

  // Análisis de actividad en un radio
  VA.on("analyze", (ll) => {
    const radius = 300, c = [ll.lat, ll.lng];
    const near = (arr) => arr.map((e) => ({ e, d: distKm(c, [e.lat, e.lng]) })).filter((x) => x.d <= radius).sort((a, b) => a.d - b.d);
    const qs = near(quakes), fs = near(firePoints), fl = near(VA.events.floods), vo = near(VA.events.volcanoes), cy = near(VA.events.cyclones);
    const ts = near(tsuRaw.map((t) => ({ lat: t.latitude, lng: t.longitude, h: t.maxWaterHeight || 0 })));
    const maxMag = qs.reduce((m, x) => Math.max(m, x.e.mag), 0), maxH = ts.reduce((m, x) => Math.max(m, x.e.h), 0);
    const red = fl.some((x) => x.e.level === "Red"), tsuNow = qs.some((x) => x.e.tsunami === 1);
    const voHot = vo.some((x) => x.e.level === "Red" || x.e.level === "Orange"), cyHot = cy.some((x) => x.e.current);
    let level = "baja", color = css("--green");
    if (maxMag >= 6 || tsuNow || red || maxH >= 5 || fs.length >= 50 || voHot || cyHot) { level = "alta"; color = css("--red"); }
    else if (maxMag >= 4.5 || fl.length || fs.length || maxH >= 1 || vo.length || cy.length) { level = "media"; color = css("--orange"); }
    const row = (col, label, val, note) => `<li><i style="background:${col}"></i><span>${esc(label)}</span><b>${esc(val)}</b>${note ? `<small>${esc(note)}</small>` : ""}</li>`;
    const html = `<div class="pop zone"><div class="pop-kind">Actividad en un radio de ${radius} km</div><h3>${esc(VA.fmtCoord(ll.lat, ll.lng))}</h3>
      <span class="level" style="background:${color}">Actividad ${level}</span><ul>
      ${row(css("--q3"), "Sismos (periodo actual)", qs.length, qs.length ? `máx. M${maxMag.toFixed(1)} · el más cercano a ${Math.round(qs[0].d)} km` : "")}
      ${row(css("--fire"), fireMode() === "firms" ? "Focos de calor" : "Incendios activos", fs.length, fs.length ? `el más cercano a ${Math.round(fs[0].d)} km` : "")}
      ${row(css("--flood"), "Inundaciones", fl.length, red ? "incluye alerta roja" : fl.length ? `la más cercana a ${Math.round(fl[0].d)} km` : "")}
      ${row(css("--volc"), "Volcanes activos", vo.length, vo.length ? `${vo[0].e.title} a ${Math.round(vo[0].d)} km` : "")}
      ${row(css("--cyc"), "Ciclones", cy.length, cy.length ? `${cy[0].e.title} a ${Math.round(cy[0].d)} km` : "")}
      ${tsuRaw.length ? row(css("--tsu"), `Tsunamis desde ${tsuFrom}`, ts.length, ts.length ? `ola máx. ${maxH ? maxH + " m" : "sin dato"}` : "") : ""}
      </ul><p class="hint">Resumen de los datos cargados, no una evaluación oficial de riesgo.</p></div>`;
    const zone = VA.circle([ll.lng, ll.lat], radius);
    VA.setData("va-zone", zone);
    if (!map.getLayer("va-zone")) {
      VA.addLayer({ id: "va-zone", type: "fill", source: "va-zone", paint: { "fill-color": css("--accent"), "fill-opacity": 0.06 } }, { below: true });
      VA.addLayer({ id: "va-zone-line", type: "line", source: "va-zone", paint: { "line-color": css("--accent"), "line-width": 1.5, "line-dasharray": [3, 2] } }, { below: true });
    }
    map.fitBounds(VA.bboxOf(zone.geometry.coordinates), { padding: 50, duration: 900 });
    map.once("moveend", () => VA.openPopup([ll.lng, ll.lat], html).once("close", () => VA.setData("va-zone", VA.fc([]))));
  });

  VA.on("restyle", () => {
    quakePaint();
    if (map.getLayer("va-fires")) map.setPaintProperty("va-fires", "circle-color", css("--fire"));
    if (map.getLayer("va-tsu-hist")) { map.setPaintProperty("va-tsu-hist", "circle-color", css("--tsu")); map.setPaintProperty("va-tsu-halo", "fill-color", css("--tsu")); }
  });

  // API para la línea de tiempo y Mi zona
  Object.assign(VA, { quakeRadius, quakeColor, QUAKE_OPACITY });
  // getters vivos (Object.assign copiaría solo el valor del momento)
  Object.defineProperties(VA, {
    quakes: { get: () => quakes, configurable: true },
    firePoints: { get: () => firePoints, configurable: true },
    tsuRaw: { get: () => tsuRaw, configurable: true },
  });

  // =====================================================================
  // Arranque
  // =====================================================================
  const restoreSelect = (id) => { const v = store.get(id); if (v !== null && [...$(id).options].some((o) => o.value === v)) $(id).value = v; };
  ["q-feed", "f-src", "f-days", "fl-age", "ts-from", "ts-min", "vo-age", "cy-age"].forEach(restoreSelect);
  const qMin = store.get("q-min"); if (qMin !== null) $("q-min").value = qMin;
  $("q-min-out").textContent = $("q-min").value;
  const fm = store.get("f-mode"); if (fm) { const r = document.querySelector(`input[name="f-mode"][value="${fm}"]`); if (r) r.checked = true; }
  [["f-norx", true], ["f-hiconf", false], ["q-csn", true], ["q-live", true], ["ts-hist", false], ["cy-cone", true]].forEach(([id, def]) => {
    const v = store.get(id); $(id).checked = v === null ? def : v === "1";
  });
  $("ts-hist-opts").hidden = !$("ts-hist").checked;

  VA.on("ready", async () => {
    addLayers();
    if (desktop) hasKey = await desktop.hasFirmsKey();
    else if (location.protocol !== "file:") { try { hasKey = !!(await getJSON("/api/config", 4000, { cache: false })).firmsKey; } catch { /* sin servidor */ } }
    syncKeyStatus();
    connectEMSC();
  });

  // Frecuencias de actualización (tiempo real)
  VA.task("sismos", loadQuakes, 60e3);
  VA.task("incendios", loadFires, 10 * 60e3);
  VA.task("inundaciones", loadFloods, 30 * 60e3);
  VA.task("tsunamis", () => Promise.all([loadTsunamiWarnings(), loadTsunamiHistory()]), 2 * 60e3);
  VA.task("volcanes", loadVolcanoes, 30 * 60e3);
  VA.task("ciclones", loadCyclones, 30 * 60e3);
})();
