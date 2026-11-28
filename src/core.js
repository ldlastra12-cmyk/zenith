/* Visor de Amenazas · núcleo
 * Mapa vectorial (MapLibre GL + OpenFreeMap) con globo 3D, registro de capas que sobrevive a los
 * cambios de estilo, popups y tooltips, lista «En vivo», resumen, avisos en pantalla, búsqueda,
 * menú contextual, Mi zona, caché sin conexión y tareas periódicas.
 * Expone window.VA para hazards.js, timeline.js, weather.js, zone.js y chile.js.
 */
(() => {
  "use strict";

  // =====================================================================
  // Utilidades
  // =====================================================================
  const desktop = window.desktop || null;
  const $ = (id) => document.getElementById(id);
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const safeUrl = (u) => (typeof u === "string" && u.startsWith("https://") ? u : null);
  const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const fmtNum = new Intl.NumberFormat("es");
  const fmtDate = new Intl.DateTimeFormat("es", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
  const fmtDay = new Intl.DateTimeFormat("es", { day: "2-digit", month: "short", year: "numeric" });
  const fmtTime = new Intl.DateTimeFormat("es", { hour: "2-digit", minute: "2-digit" });
  const DAY = 86400000;
  function ago(t, short) {
    const s = Math.max(0, Math.round((Date.now() - t) / 1000));
    if (s < 60) return short ? `${s} s` : `hace ${s} s`;
    const m = Math.round(s / 60);
    if (m < 60) return short ? `${m} min` : `hace ${m} min`;
    const h = Math.round(m / 60);
    if (h < 48) return short ? `${h} h` : `hace ${h} h`;
    const d = Math.round(h / 24);
    return d < 365 ? (short ? `${d} d` : `hace ${d} d`) : fmtDay.format(t);
  }
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch { /* sin almacenamiento */ } },
    json(k, fb) { try { return JSON.parse(localStorage.getItem(k)) ?? fb; } catch { return fb; } },
  };
  function distKm(a, b) {
    const R = 6371, rad = Math.PI / 180;
    const dLat = (b[0] - a[0]) * rad, dLon = (b[1] - a[1]) * rad;
    const s = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(s));
  }
  const fmtCoord = (lat, lng) => `${Math.abs(lat).toFixed(3)}° ${lat >= 0 ? "N" : "S"}, ${Math.abs(lng).toFixed(3)}° ${lng >= 0 ? "E" : "O"}`;
  const norm = (s) => String(s).normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
  const KEEP_LOWER = new Set(["de", "del", "la", "las", "los", "el", "y", "of", "the", "and", "al"]);
  const ACRONYMS = new Set(["USA", "UK", "UAE", "PNG", "DRC", "SSE", "SSW", "NNE", "NNW", "ENE", "ESE", "WNW", "WSW"]);
  function titleCase(s) {
    return String(s).split(/(\s+|,|\(|\)|-)/).map((w) => {
      if (!/\p{L}/u.test(w)) return w;
      if ((w.length <= 2 || ACRONYMS.has(w)) && w === w.toUpperCase() && !KEEP_LOWER.has(w.toLowerCase())) return w;
      const l = w.toLowerCase();
      return KEEP_LOWER.has(l) ? l : l.charAt(0).toUpperCase() + l.slice(1);
    }).join("").replace(/^\p{Ll}/u, (c) => c.toUpperCase());
  }
  // Polígono de un círculo geodésico (para radios en km sobre el mapa).
  function circle([lng, lat], km, steps = 72) {
    const R = 6371, d = km / R, la = (lat * Math.PI) / 180, lo = (lng * Math.PI) / 180, ring = [];
    for (let i = 0; i <= steps; i++) {
      const b = (i / steps) * 2 * Math.PI;
      const la2 = Math.asin(Math.sin(la) * Math.cos(d) + Math.cos(la) * Math.sin(d) * Math.cos(b));
      const lo2 = lo + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(la), Math.cos(d) - Math.sin(la) * Math.sin(la2));
      ring.push([(lo2 * 180) / Math.PI, (la2 * 180) / Math.PI]);
    }
    return { type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [ring] } };
  }
  function bboxOf(coords) {
    let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
    const walk = (c) => { if (typeof c[0] === "number") { w = Math.min(w, c[0]); e = Math.max(e, c[0]); s = Math.min(s, c[1]); n = Math.max(n, c[1]); } else c.forEach(walk); };
    walk(coords);
    return [[w, s], [e, n]];
  }

  // Icono de amenaza (del juego integrado en index.html).
  function hzIcon(type) {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("class", "hz"); svg.setAttribute("aria-hidden", "true");
    const use = document.createElementNS(ns, "use");
    use.setAttribute("href", "#hz-" + type);
    svg.append(use);
    return svg;
  }
  // Insignia: número si lo hay (magnitud, km/h, ha); si no, el icono del tipo.
  function fillBadge(el, e) {
    if (/\d/.test(e.badge || "") || !e.type) el.textContent = e.badge || "";
    else el.append(hzIcon(e.type));
  }

  // ---------- indicador de carga ----------
  let pending = 0;
  function busy(delta) {
    pending = Math.max(0, pending + delta);
    $("loadbar").hidden = pending === 0;
    $("refresh").classList.toggle("spin", pending > 0);
  }

  // ---------- caché sin conexión (IndexedDB) ----------
  let dbPromise;
  const cacheDB = () => (dbPromise ||= new Promise((ok) => {
    try {
      const r = indexedDB.open("visor-cache", 1);
      r.onupgradeneeded = () => r.result.createObjectStore("r");
      r.onsuccess = () => ok(r.result);
      r.onerror = () => ok(null);
    } catch { ok(null); }
  }));
  async function cachePut(key, value) {
    const db = await cacheDB();
    if (!db) return;
    try { db.transaction("r", "readwrite").objectStore("r").put({ t: Date.now(), v: value }, key); } catch { /* sin espacio */ }
  }
  async function cacheGet(key) {
    const db = await cacheDB();
    if (!db) return null;
    return new Promise((ok) => {
      try {
        const q = db.transaction("r").objectStore("r").get(key);
        q.onsuccess = () => ok(q.result || null);
        q.onerror = () => ok(null);
      } catch { ok(null); }
    });
  }
  async function cachePrune(maxAgeMs = 7 * DAY) {
    const db = await cacheDB();
    if (!db) return;
    try {
      const cur = db.transaction("r", "readwrite").objectStore("r").openCursor();
      cur.onsuccess = () => {
        const c = cur.result;
        if (!c) return;
        if (Date.now() - (c.value?.t || 0) > maxAgeMs) c.delete();
        c.continue();
      };
    } catch { /* nada */ }
  }
  const stale = new Map();
  function syncNet() {
    const net = $("net");
    if (stale.size) {
      const oldest = Math.min(...stale.values());
      net.classList.add("off");
      $("net-text").textContent = `${navigator.onLine ? "Algunos datos" : "Sin conexión"} · copia de ${fmtDate.format(oldest)}`;
      return;
    }
    net.classList.toggle("off", !navigator.onLine);
    $("net-text").textContent = navigator.onLine ? "En línea" : "Sin conexión";
  }
  async function withCache(key, fn) {
    try {
      const v = await fn();
      cachePut(key, v);
      if (stale.delete(key)) syncNet();
      return v;
    } catch (e) {
      const c = await cacheGet(key);
      if (!c) throw e;
      stale.set(key, c.t);
      syncNet();
      return c.v;
    }
  }
  async function getJSON(url, timeout = 30000, { cache = true } = {}) {
    const run = async () => {
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), timeout);
      busy(1);
      try {
        const r = await fetch(url, { signal: ctl.signal });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return await r.json();
      } catch (e) {
        throw new Error(e.name === "AbortError" ? "tiempo de espera agotado" : e.message);
      } finally { clearTimeout(t); busy(-1); }
    };
    return cache ? withCache(url, run) : run();
  }
  // Datos que pasan por el proceso principal (escritorio) o por server.js (web).
  async function viaMain(cacheKey, ipc, webPath, field) {
    return withCache(cacheKey, async () => {
      busy(1);
      try {
        if (desktop) {
          const r = await ipc();
          if (!r.ok) throw new Error(r.error);
          return r[field];
        }
        const r = await fetch(webPath);
        const d = await r.json();
        if (!d.ok) throw new Error(d.error);
        return d[field];
      } finally { busy(-1); }
    });
  }

  // ---------- avisos en pantalla ----------
  function toast(msg, { badge, type, color, sub, onClick, ttl = 6000 } = {}) {
    const box = $("toasts");
    const el = document.createElement("div");
    el.className = "toast" + (onClick ? " click" : "");
    el.setAttribute("role", "status");
    if (badge) {
      const b = document.createElement("span");
      b.className = "ev-badge"; b.style.background = color || css("--accent");
      fillBadge(b, { badge, type });
      el.append(b);
    }
    const t = document.createElement("div");
    t.textContent = msg;
    if (sub) { const s = document.createElement("small"); s.textContent = sub; t.append(s); }
    el.append(t);
    if (onClick) el.addEventListener("click", () => { onClick(); el.remove(); });
    box.append(el);
    while (box.children.length > 4) box.firstElementChild.remove();
    setTimeout(() => el.remove(), ttl);
    return el;
  }

  function popupHTML(kind, title, rows, { extra = "", links = [], after = "" } = {}) {
    const dl = rows.filter(([, v]) => v !== undefined && v !== null && v !== "")
      .map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("");
    const ls = links.filter(([u]) => safeUrl(u)).map(([u, t]) => `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(t)} ↗</a>`).join("");
    return `<div class="pop"><div class="pop-kind">${esc(kind)}</div><div class="pop-title">${esc(title)}</div>${extra}<dl>${dl}</dl>${ls ? `<div class="pop-links">${ls}</div>` : ""}${after}</div>`;
  }

  const LAYERS = ["quakes", "fires", "floods", "tsunami", "volcanoes", "cyclones"];
  const labels = { quakes: "Sismos", fires: "Incendios", floods: "Inundaciones", tsunami: "Tsunamis", volcanoes: "Volcanes", cyclones: "Ciclones" };
  const layerTimes = {};
  function setCount(layer, val, err) {
    const el = $("c-" + layer);
    if (!el) return;
    el.textContent = err ? "error" : typeof val === "number" ? fmtNum.format(val) : val;
    el.classList.toggle("err", !!err);
    el.title = err ? String(err) : "";
    if (typeof val === "number" || err) {
      layerTimes[layer] = err ? "error" : fmtTime.format(Date.now());
      $("layer-times").textContent = Object.entries(layerTimes).map(([k, v]) => `${labels[k] || k} ${v}`).join("  ·  ");
    }
  }

  // =====================================================================
  // Hooks entre módulos
  // =====================================================================
  const hooks = { tab: [], home: [], forecast: [], restyle: [], refresh: [], popup: [], analyze: [], timeline: [], ready: [], events: [] };
  const on = (name, fn) => (hooks[name] ||= []).push(fn);
  const emit = (name, ...a) => (hooks[name] || []).forEach((fn) => { try { fn(...a); } catch (e) { console.error(name, e); } });

  // =====================================================================
  // Tema y mapa base
  // =====================================================================
  const mqDark = matchMedia("(prefers-color-scheme: dark)");
  let theme = store.get("theme") || "system";
  let basemap = store.get("basemap") || "auto";
  const isDark = () => theme === "dark" || (theme === "system" && mqDark.matches);
  const styleUrl = () => `https://tiles.openfreemap.org/styles/${basemap === "liberty" ? "liberty" : isDark() ? "dark" : "positron"}`;

  function applyTheme(value, fromMenu) {
    theme = value;
    store.set("theme", value);
    if (value === "system") document.documentElement.removeAttribute("data-theme");
    else document.documentElement.setAttribute("data-theme", value);
    const radio = document.querySelector(`input[name="theme"][value="${value}"]`);
    if (radio) radio.checked = true;
    if (desktop && !fromMenu) desktop.setTheme(value);
    setTimeout(() => { setStyle(); emit("restyle"); }, 60);
  }
  document.querySelectorAll('input[name="theme"]').forEach((r) => r.addEventListener("change", () => applyTheme(r.value)));
  mqDark.addEventListener?.("change", () => { if (theme === "system") { setStyle(); emit("restyle"); } });
  $("theme-btn").addEventListener("click", () => applyTheme(isDark() ? "light" : "dark"));
  $("basemap").addEventListener("change", () => { basemap = $("basemap").value; store.set("basemap", basemap); setStyle(); });

  // =====================================================================
  // Mapa (MapLibre GL)
  // =====================================================================
  const view = store.json("view", null);
  const map = new maplibregl.Map({
    container: "map",
    style: styleUrl(),
    center: view && Number.isFinite(view.lng) ? [view.lng, view.lat] : [-60, -10],
    zoom: view && Number.isFinite(view.z) ? view.z : 2,
    attributionControl: false,
    maxPitch: 60,
    fadeDuration: 150,
  });
  let currentStyle = styleUrl();
  map.addControl(new maplibregl.AttributionControl({ compact: true, customAttribution: "Datos: USGS · EMSC · CSN · NASA · GDACS · NOAA · Open-Meteo · RainViewer" }), "bottom-right");
  map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), "bottom-right");
  map.addControl(new maplibregl.ScaleControl({ unit: "metric", maxWidth: 110 }), "bottom-left");
  map.dragRotate.enable();
  map.touchZoomRotate.enableRotation();

  let projection = store.get("proj") || "globe";
  function applyProjection() {
    try { map.setProjection({ type: projection }); } catch { /* versión sin globo */ }
    $("proj-btn").setAttribute("aria-pressed", String(projection === "globe"));
    $("proj-btn").title = projection === "globe" ? "Cambiar a mapa plano" : "Cambiar a globo 3D";
  }
  $("proj-btn").addEventListener("click", () => { projection = projection === "globe" ? "mercator" : "globe"; store.set("proj", projection); applyProjection(); });
  map.on("style.load", applyProjection);

  // Cambio de estilo conservando nuestras fuentes y capas (prefijo «va-»). Las capas marcadas
  // como «va:below» se colocan bajo las etiquetas del mapa base.
  function setStyle() {
    const url = styleUrl();
    if (url === currentStyle) return;
    currentStyle = url;
    map.setStyle(url, {
      transformStyle: (prev, next) => {
        if (!prev) return next;
        const sources = { ...next.sources };
        for (const [k, v] of Object.entries(prev.sources)) if (k.startsWith("va-")) sources[k] = v;
        const mine = prev.layers.filter((l) => l.id.startsWith("va-"));
        const below = mine.filter((l) => l.metadata?.["va:below"]);
        const above = mine.filter((l) => !l.metadata?.["va:below"]);
        const layers = [...next.layers];
        const firstSym = layers.findIndex((l) => l.type === "symbol");
        layers.splice(firstSym < 0 ? layers.length : firstSym, 0, ...below);
        layers.push(...above);
        return { ...next, sources, layers };
      },
    });
  }
  // Imágenes propias (iconos): se regeneran si el estilo nuevo no las tiene.
  const images = new Map();
  function image(name, make) {
    images.set(name, make);
    if (map.loaded() && !map.hasImage(name)) { const im = make(); map.addImage(name, im.data, im.opts); }
  }
  map.on("styleimagemissing", (e) => {
    const make = images.get(e.id);
    if (make && !map.hasImage(e.id)) { const im = make(); map.addImage(e.id, im.data, im.opts); }
  });

  function firstLabelId() {
    const l = map.getStyle().layers.find((x) => x.type === "symbol" && !x.id.startsWith("va-"));
    return l?.id;
  }
  function addLayer(spec, { below = false } = {}) {
    if (map.getLayer(spec.id)) return;
    if (below) spec.metadata = { ...(spec.metadata || {}), "va:below": true };
    map.addLayer(spec, below ? firstLabelId() : undefined);
  }
  function setData(id, data) {
    const src = map.getSource(id);
    if (src) src.setData(data);
    else map.addSource(id, { type: "geojson", data });
  }
  const fc = (features) => ({ type: "FeatureCollection", features });

  // Visibilidad por capa de amenaza: ids de capas del mapa y marcadores HTML.
  const layerIds = Object.fromEntries(LAYERS.map((k) => [k, new Set()]));
  const markerSets = Object.fromEntries(LAYERS.map((k) => [k, () => []]));
  const layerOn = (k) => $("t-" + k)?.checked ?? true;
  function registerLayer(key, ids, markers) {
    ids.forEach((id) => layerIds[key].add(id));
    if (markers) markerSets[key] = markers;
    applyVisibility(key);
  }
  function applyVisibility(key) {
    const vis = layerOn(key) ? "visible" : "none";
    for (const id of layerIds[key]) if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", vis);
    for (const m of markerSets[key]()) m.getElement().style.display = vis === "none" ? "none" : "";
  }

  // ---------- popups, clics y tooltips ----------
  const popupObj = new maplibregl.Popup({ maxWidth: "360px", closeButton: true, focusAfterOpen: false, offset: 10 });
  function openPopup(lngLat, html) {
    popupObj.setLngLat(lngLat).setHTML(html).addTo(map);
    const el = popupObj.getElement();
    if (el) emit("popup", el);
    return popupObj;
  }
  const clickables = [];   // { id, fn, prio }
  const hoverables = new Map(); // id → fn(feature) → html
  function clickable(id, fn, prio = 0) { clickables.push({ id, fn, prio }); clickables.sort((a, b) => b.prio - a.prio); }
  function hoverable(id, fn) { hoverables.set(id, fn); }
  const liveIds = (list) => list.filter((id) => map.getLayer(id));
  map.on("click", (e) => {
    hideCtx();
    const ids = liveIds(clickables.map((c) => c.id));
    if (!ids.length) return;
    const feats = map.queryRenderedFeatures([[e.point.x - 3, e.point.y - 3], [e.point.x + 3, e.point.y + 3]], { layers: ids });
    if (!feats.length) return;
    // prioridad de capa; dentro de la misma, el punto más grande (sismo de mayor magnitud)
    feats.sort((a, b) => {
      const pa = clickables.find((c) => c.id === a.layer.id).prio, pb = clickables.find((c) => c.id === b.layer.id).prio;
      return pb - pa || (b.properties.mag || 0) - (a.properties.mag || 0);
    });
    const f = feats[0];
    const html = clickables.find((c) => c.id === f.layer.id).fn(f, e.lngLat);
    if (html) openPopup(f.geometry.type === "Point" ? f.geometry.coordinates : e.lngLat, html);
  });
  let hoverRaf = 0;
  map.on("mousemove", (e) => {
    const { lat, lng } = e.lngLat.wrap();
    $("coords").textContent = fmtCoord(lat, lng);
    if (hoverRaf) return;
    hoverRaf = requestAnimationFrame(() => {
      hoverRaf = 0;
      const ids = liveIds([...new Set([...clickables.map((c) => c.id), ...hoverables.keys()])]);
      const feats = ids.length ? map.queryRenderedFeatures(e.point, { layers: ids }) : [];
      map.getCanvas().style.cursor = feats.length ? "pointer" : "";
      const tip = $("tooltip");
      const f = feats.find((x) => hoverables.has(x.layer.id));
      const html = f && hoverables.get(f.layer.id)(f);
      if (!html) { tip.hidden = true; return; }
      tip.innerHTML = html;
      tip.style.left = e.point.x + "px";
      tip.style.top = e.point.y + "px";
      tip.hidden = false;
    });
  });
  map.getCanvas().addEventListener("mouseleave", () => { $("tooltip").hidden = true; $("coords").textContent = "—"; });
  map.on("movestart", () => ($("tooltip").hidden = true));

  map.on("moveend", () => {
    const c = map.getCenter().wrap();
    store.set("view", JSON.stringify({ lat: +c.lat.toFixed(4), lng: +c.lng.toFixed(4), z: +map.getZoom().toFixed(2) }));
    if ($("ev-inview").checked) renderEvents();
  });

  function focusEvent(e) {
    map.flyTo({ center: [e.lng, e.lat], zoom: Math.max(map.getZoom(), e.zoom || 6), duration: 1400, essential: true });
    if (e.popup) map.once("moveend", () => openPopup([e.lng, e.lat], e.popup()));
  }

  // =====================================================================
  // Registro de eventos, resumen y lista «En vivo»
  // =====================================================================
  // {id, type, title, time, sev (0..1), badge, color, lat, lng, meta, tag, popup(), zoom}
  const events = Object.fromEntries(LAYERS.map((k) => [k, []]));
  const summaryFns = {};
  function setSummary(key, fn) { summaryFns[key] = fn; }
  function renderSummary() {
    for (const k of LAYERS) {
      const r = summaryFns[k]?.() || { n: events[k].length, x: "" };
      $("s-" + k).textContent = r.n === null ? "–" : fmtNum.format(r.n);
      $("sx-" + k).textContent = r.x || "";
      $("sx-" + k).classList.toggle("hot", !!r.hot);
      $("sx-" + k).title = r.title || "";
    }
    document.querySelectorAll(".sum").forEach((b) => b.classList.toggle("off", !layerOn(b.dataset.layer)));
    emit("events");
  }
  function updateEvents(key, list) {
    events[key] = list;
    renderSummary();
    renderEvents();
  }

  let evTypes = new Set(store.json("ev-types3", LAYERS));
  function syncTypeChips() {
    document.querySelectorAll(".tchip").forEach((c) => {
      const onT = evTypes.has(c.dataset.type);
      c.classList.toggle("on", onT); c.setAttribute("aria-pressed", String(onT));
    });
    document.querySelectorAll(".sum").forEach((b) => b.classList.toggle("filtered", evTypes.size === 1 && evTypes.has(b.dataset.layer)));
    store.set("ev-types3", JSON.stringify([...evTypes]));
  }
  document.querySelectorAll(".tchip").forEach((c) => c.addEventListener("click", (e) => {
    const t = c.dataset.type;
    if (e.ctrlKey || e.metaKey) evTypes = new Set([t]);
    else if (evTypes.has(t)) evTypes.delete(t); else evTypes.add(t);
    syncTypeChips(); renderEvents();
  }));
  document.querySelectorAll(".sum").forEach((b) => b.addEventListener("click", () => {
    const k = b.dataset.layer;
    if (!layerOn(k)) { $("t-" + k).checked = true; $("t-" + k).dispatchEvent(new Event("change")); }
    evTypes = evTypes.size === 1 && evTypes.has(k) ? new Set(LAYERS) : new Set([k]); // segundo clic: todos
    syncTypeChips(); selectTab("live"); renderEvents();
  }));
  let evTimer;
  $("ev-q").addEventListener("input", () => { clearTimeout(evTimer); evTimer = setTimeout(renderEvents, 150); });
  $("ev-sort").addEventListener("change", () => { store.set("ev-sort", $("ev-sort").value); renderEvents(); });
  $("ev-inview").addEventListener("change", renderEvents);
  document.querySelectorAll('input[name="ev-period"]').forEach((r) => r.addEventListener("change", () => { store.set("ev-period", r.value); renderEvents(); }));

  let lastEventList = [];
  let shownIds = null;
  function renderEvents() {
    const q = norm($("ev-q").value.trim());
    const period = Number(document.querySelector('input[name="ev-period"]:checked').value);
    const bounds = $("ev-inview").checked ? map.getBounds() : null;
    let list = LAYERS.filter((k) => evTypes.has(k) && layerOn(k)).flatMap((k) => events[k]);
    if (period) list = list.filter((e) => Date.now() - e.time <= period * DAY || e.sticky);
    if (q) list = list.filter((e) => norm(e.title).includes(q));
    if (bounds) list = list.filter((e) => bounds.contains([e.lng, e.lat]));
    const bySev = $("ev-sort").value === "sev";
    list.sort((a, b) => (bySev ? b.sev - a.sev || b.time - a.time : b.time - a.time));
    lastEventList = list;
    const total = list.length;
    $("ev-badge").textContent = total ? fmtNum.format(total) : "";
    $("ev-count").textContent = total > 250 ? `${fmtNum.format(total)} eventos · se muestran los 250 primeros` : `${fmtNum.format(total)} evento${total === 1 ? "" : "s"}`;
    const ol = $("events");
    ol.textContent = "";
    if (!total) {
      const li = document.createElement("li"); li.className = "empty";
      li.textContent = q || bounds ? "No hay eventos que coincidan con el filtro." : "Sin eventos en este periodo.";
      ol.append(li); return;
    }
    const prev = shownIds;
    shownIds = new Set();
    const frag = document.createDocumentFragment();
    for (const e of list.slice(0, 250)) {
      shownIds.add(e.id);
      frag.append(eventItem(e, prev && !prev.has(e.id)));
    }
    ol.append(frag);
  }
  function eventItem(e, fresh) {
    const li = document.createElement("li");
    if (fresh) li.className = "fresh";
    const b = document.createElement("button");
    const badge = document.createElement("span");
    badge.className = "ev-badge"; badge.style.background = e.color;
    fillBadge(badge, e);
    const txt = document.createElement("span"); txt.className = "ev-text";
    const t = document.createElement("div"); t.className = "ev-title"; t.textContent = e.title;
    const m = document.createElement("div"); m.className = "ev-meta"; m.textContent = e.meta;
    if (e.tag) { const tag = document.createElement("span"); tag.className = "tag"; tag.textContent = " · " + e.tag; m.append(tag); }
    const w = document.createElement("span");
    w.className = "ev-when"; w.dataset.time = String(e.time);
    txt.append(t, m); b.append(badge, txt, w);
    b.addEventListener("click", () => focusEvent(e));
    li.append(b);
    return li;
  }
  // Tiempos relativos que se actualizan solos.
  function tickTimes() {
    document.querySelectorAll(".ev-when[data-time]").forEach((w) => {
      const t = Number(w.dataset.time);
      w.textContent = ago(t, true);
      w.classList.toggle("now", Date.now() - t < 3600e3);
    });
    if (lastLive) $("live-ago").textContent = `dato ${ago(lastLive)}`;
  }
  setInterval(tickTimes, 5000);
  new MutationObserver(() => requestAnimationFrame(tickTimes)).observe($("events"), { childList: true });

  // ---------- tiempo real ----------
  let lastLive = 0;
  function setLive(state) {
    const el = $("live");
    el.classList.toggle("on", state === "on");
    el.classList.toggle("off", state === "off");
    $("live-label").textContent = state === "on" ? "EN VIVO" : state === "off" ? "CADA 1 MIN" : state === "offline" ? "SIN CONEXIÓN" : "CONECTANDO";
    el.title = state === "on" ? "Conectado al canal en vivo del EMSC: los sismos aparecen segundos después de ocurrir."
      : "Sin canal en vivo; los datos se consultan cada minuto.";
  }
  function touchLive() { lastLive = Date.now(); tickTimes(); }
  // Un evento nuevo en tiempo real: aviso en pantalla y resaltado en la lista.
  function live(e) {
    touchLive();
    if (!$("live-toast").checked) return;
    if (e.type === "quakes" && Number(e.badge) < Number($("live-min").value)) return;
    toast(e.title, { badge: e.badge, type: e.type, color: e.color, sub: `${labels[e.type]} · ${e.meta}`, onClick: () => focusEvent(e), ttl: 12000 });
  }

  // =====================================================================
  // Pestañas y panel
  // =====================================================================
  const TABS = ["live", "layers", "weather", "zone", "settings"];
  function selectTab(name) {
    TABS.forEach((t) => {
      const sel = t === name;
      $("tab-" + t).setAttribute("aria-selected", String(sel));
      $("tab-" + t).tabIndex = sel ? 0 : -1;
      $("pane-" + t).hidden = !sel;
    });
    $("app").classList.remove("panel-hidden");
    $("panel-btn").setAttribute("aria-expanded", "true");
    store.set("tab", name);
    emit("tab", name);
  }
  TABS.forEach((t, i) => {
    $("tab-" + t).addEventListener("click", () => selectTab(t));
    $("tab-" + t).addEventListener("keydown", (e) => {
      if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
      const n = TABS[(i + (e.key === "ArrowRight" ? 1 : TABS.length - 1)) % TABS.length];
      selectTab(n); $("tab-" + n).focus();
    });
  });
  function togglePanel() {
    const hidden = $("app").classList.toggle("panel-hidden");
    $("panel-btn").setAttribute("aria-expanded", String(!hidden));
    setTimeout(() => map.resize(), 30);
  }
  $("panel-btn").addEventListener("click", togglePanel);

  // Interruptores de capa
  LAYERS.forEach((k) => {
    const cb = $("t-" + k);
    const saved = store.get("layer:" + k);
    if (saved !== null) cb.checked = saved === "1";
    cb.addEventListener("change", () => {
      store.set("layer:" + k, cb.checked ? "1" : "0");
      applyVisibility(k);
      renderSummary(); renderEvents();
    });
  });

  // =====================================================================
  // Búsqueda de lugares (Nominatim, al pulsar Enter)
  // =====================================================================
  let results = [], resIdx = -1, lastQ = "";
  const resList = $("search-results");
  function showResults(msg) {
    resList.textContent = "";
    if (msg) { const li = document.createElement("li"); li.className = "msg"; li.textContent = msg; resList.append(li); }
    results.forEach((r, i) => {
      const li = document.createElement("li");
      li.setAttribute("role", "option"); li.setAttribute("aria-selected", String(i === resIdx));
      const [name, ...rest] = r.display_name.split(", ");
      li.textContent = name;
      const small = document.createElement("small"); small.textContent = rest.join(", "); li.append(small);
      li.addEventListener("mousedown", (e) => { e.preventDefault(); pickResult(i); });
      resList.append(li);
    });
    resList.hidden = !msg && !results.length;
  }
  function pickResult(i) {
    const r = results[i];
    if (!r) return;
    const [s, n, w, e] = r.boundingbox.map(Number);
    map.fitBounds([[w, s], [e, n]], { maxZoom: 10, padding: 40, duration: 1400 });
    $("search-q").value = r.display_name.split(", ")[0];
    $("search-q").blur();
    resList.hidden = true;
  }
  $("search").addEventListener("submit", async (e) => {
    e.preventDefault();
    const q = $("search-q").value.trim();
    if (q.length < 2) return;
    lastQ = q;
    results = []; resIdx = -1; showResults("Buscando…");
    try {
      if (desktop) {
        const res = await desktop.geocode(q);
        if (!res.ok) throw new Error(res.error);
        results = res.results;
      } else {
        results = await getJSON(`https://nominatim.openstreetmap.org/search?${new URLSearchParams({ q, format: "jsonv2", limit: "6", "accept-language": "es" })}`, 15000, { cache: false });
      }
      resIdx = results.length ? 0 : -1;
      showResults(results.length ? "" : "Sin resultados. Prueba con otro nombre.");
    } catch {
      results = []; showResults("No se pudo buscar. Revisa la conexión.");
    }
  });
  $("search-q").addEventListener("keydown", (e) => {
    if (resList.hidden || !results.length) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      resIdx = (resIdx + (e.key === "ArrowDown" ? 1 : results.length - 1)) % results.length;
      showResults();
    } else if (e.key === "Enter" && resIdx >= 0 && e.target.value.trim() === lastQ) {
      e.preventDefault(); pickResult(resIdx);
    } else if (e.key === "Escape") resList.hidden = true;
  });
  $("search-q").addEventListener("input", () => { results = []; resList.hidden = true; });
  $("search-q").addEventListener("blur", () => setTimeout(() => (resList.hidden = true), 150));

  // =====================================================================
  // Menú contextual y Mi zona
  // =====================================================================
  const ctx = $("ctxmenu");
  let ctxLngLat = null;
  map.on("contextmenu", (e) => {
    e.preventDefault();
    ctxLngLat = e.lngLat.wrap();
    const r = $("map").getBoundingClientRect();
    ctx.hidden = false;
    ctx.style.left = Math.min(e.point.x, r.width - ctx.offsetWidth - 8) + "px";
    ctx.style.top = Math.min(e.point.y, r.height - ctx.offsetHeight - 8) + "px";
    ctx.querySelector("button").focus();
  });
  function hideCtx() { ctx.hidden = true; }
  map.on("movestart", hideCtx);
  ctx.addEventListener("click", async (e) => {
    const act = e.target.closest("button")?.dataset.act;
    if (!act || !ctxLngLat) return;
    hideCtx();
    const ll = { lat: ctxLngLat.lat, lng: ctxLngLat.lng };
    if (act === "forecast") emit("forecast", ll);
    if (act === "analyze") emit("analyze", ll);
    if (act === "home") setHome(ll);
    if (act === "copy") {
      const txt = `${ll.lat.toFixed(5)}, ${ll.lng.toFixed(5)}`;
      try { await navigator.clipboard.writeText(txt); toast(`Copiado: ${txt}`); } catch { toast(txt); }
    }
  });

  let home = store.json("home", null);
  let homeMarker = null;
  function drawHome() {
    homeMarker?.remove();
    homeMarker = null;
    if (!home) { $("home-text").textContent = "Sin zona definida. Defínela en la pestaña «Mi zona»."; emit("home", null); return; }
    const el = document.createElement("div");
    el.className = "mk-home"; el.title = "Mi zona";
    el.innerHTML = `<svg viewBox="0 0 26 34"><path d="M13 33c-1-3.2-11-11.4-11-19.5a11 11 0 0 1 22 0C24 21.6 14 29.8 13 33Z" fill="${css("--accent")}" stroke="#fff" stroke-width="2"/><circle cx="13" cy="13" r="4.3" fill="#fff"/></svg>`;
    el.addEventListener("click", (ev) => { ev.stopPropagation(); selectTab("zone"); });
    homeMarker = new maplibregl.Marker({ element: el, anchor: "bottom" }).setLngLat([home.lng, home.lat]).addTo(map);
    $("home-text").textContent = `Mi zona: ${fmtCoord(home.lat, home.lng)}. Cámbiala en la pestaña «Mi zona».`;
    emit("home", home);
  }
  function setHome(ll) {
    home = ll ? { lat: +ll.lat.toFixed(4), lng: +ll.lng.toFixed(4) } : null;
    store.set("home", JSON.stringify(home));
    if (home) LAYERS.forEach((t) => store.set("seen-init-" + t, "")); // lo existente no genera avisos
    drawHome();
    if (home) LAYERS.forEach((t) => t !== "quakes" && checkNearbyNew(t));
    toast(home ? "Zona guardada. Mira la pestaña «Mi zona»." : "Zona eliminada.");
  }

  // =====================================================================
  // Notificaciones de escritorio
  // =====================================================================
  const alerted = new Set(store.json("alerted", []));
  const saveAlerted = () => store.set("alerted", JSON.stringify([...alerted].slice(-500)));
  async function ensurePermission() {
    if (!("Notification" in window)) { toast("Este entorno no admite notificaciones."); return false; }
    if (Notification.permission === "granted") return true;
    return (await Notification.requestPermission()) === "granted";
  }
  function canNotify() { return $("a-on").checked && "Notification" in window && Notification.permission === "granted"; }
  function notify(title, body, tag, onClick, sticky) {
    if (!canNotify()) return;
    const n = new Notification(title, { body, tag, requireInteraction: !!sticky, silent: true });
    n.onclick = () => { window.focus(); desktop?.focus(); onClick?.(); };
    emit("alert", { title, body, tag, time: Date.now(), grave: !!sticky, onClick });
  }
  // Amenazas nuevas dentro de mi zona; la primera carga de cada tipo solo memoriza.
  const NEAR_LABEL = { fires: "Incendio", floods: "Inundación", volcanoes: "Volcán", cyclones: "Ciclón" };
  function checkNearbyNew(type) {
    const list = events[type];
    if (!NEAR_LABEL[type] || !list?.length) return;
    const initKey = "seen-init-" + type;
    const first = store.get(initKey) !== "1";
    const near = home ? list.filter((e) => distKm([home.lat, home.lng], [e.lat, e.lng]) <= Number($("a-radius").value)) : [];
    const fresh = near.filter((e) => !alerted.has(e.id));
    fresh.forEach((e) => alerted.add(e.id));
    if (fresh.length) saveAlerted();
    if (home) store.set(initKey, "1");
    if (first || !fresh.length || !$("a-other").checked) return;
    for (const e of fresh.slice(0, 2)) {
      const d = Math.round(distKm([home.lat, home.lng], [e.lat, e.lng]));
      notify(`${NEAR_LABEL[type]} a ${fmtNum.format(d)} km de tu zona`, `${e.title}\n${e.meta}`, e.id, () => focusEvent(e));
    }
  }
  $("a-on").addEventListener("change", async () => {
    if ($("a-on").checked && !(await ensurePermission())) {
      $("a-on").checked = false;
      toast("Las notificaciones están bloqueadas. Actívalas en la configuración de Windows.");
    }
    store.set("a-on", $("a-on").checked ? "1" : "0");
  });
  ["a-near", "a-other", "live-toast"].forEach((id) => $(id).addEventListener("change", () => store.set(id, $(id).checked ? "1" : "0")));
  ["a-min", "a-radius", "live-min"].forEach((id) => $(id).addEventListener("change", () => store.set(id, $(id).value)));

  // =====================================================================
  // Tareas periódicas
  // =====================================================================
  const tasks = []; // { name, fn, every }
  function task(name, fn, every) { tasks.push({ name, fn, every }); }
  async function loadAll() {
    busy(1);
    try { await Promise.allSettled(tasks.map((t) => t.fn())); } finally { busy(-1); }
    emit("refresh");
  }
  function startTasks() {
    for (const t of tasks) if (t.every) setInterval(() => { if (navigator.onLine && !document.hidden) t.fn(); }, t.every);
  }
  $("refresh").addEventListener("click", loadAll);
  window.addEventListener("online", () => { syncNet(); toast("Conexión recuperada. Actualizando datos."); loadAll(); });
  window.addEventListener("offline", () => { syncNet(); setLive("offline"); toast("Sin conexión. Se muestran los últimos datos guardados."); });
  document.addEventListener("visibilitychange", () => { if (!document.hidden && navigator.onLine) loadAll(); });

  // ---------- teclado ----------
  document.addEventListener("keydown", (e) => {
    const k = e.key.toLowerCase();
    if (e.key === "Escape") hideCtx();
    if ((e.ctrlKey || e.metaKey) && k === "k") { e.preventDefault(); $("search-q").focus(); $("search-q").select(); }
    if ((e.ctrlKey || e.metaKey) && k === "f") { e.preventDefault(); selectTab("live"); $("ev-q").focus(); }
    if (!desktop && e.key === "F5") { e.preventDefault(); loadAll(); }
    if (!desktop && (e.ctrlKey || e.metaKey) && k === "b") { e.preventDefault(); togglePanel(); }
    if (!desktop && (e.ctrlKey || e.metaKey) && k === "t") { e.preventDefault(); emit("timeline"); }
  });

  $("reset-prefs").addEventListener("click", () => {
    const b = $("reset-prefs");
    if (b.dataset.confirm !== "1") {
      b.dataset.confirm = "1"; b.textContent = "Pulsa otra vez para confirmar";
      setTimeout(() => { b.dataset.confirm = ""; b.textContent = "Restablecer preferencias"; }, 4000);
      return;
    }
    try { localStorage.clear(); } catch { /* nada */ }
    if (desktop) desktop.setTheme("system");
    location.reload();
  });

  if (desktop) {
    desktop.onRefresh(() => loadAll());
    desktop.onToggleLayer((k) => { const cb = $("t-" + k); if (cb) { cb.checked = !cb.checked; cb.dispatchEvent(new Event("change")); } });
    desktop.onTogglePanel(togglePanel);
    desktop.onWorld(() => map.flyTo({ center: [-40, 10], zoom: 1.6, duration: 1500 }));
    desktop.onFirmsKey(() => { selectTab("settings"); setTimeout(() => $("f-key").focus(), 60); });
    desktop.onTheme((v) => applyTheme(v, true));
    desktop.onSearch(() => { $("search-q").focus(); $("search-q").select(); });
    desktop.onTimeline(() => emit("timeline"));
  }

  // =====================================================================
  // API compartida
  // =====================================================================
  window.VA = {
    map, desktop, $, esc, safeUrl, css, store, toast, popupHTML, busy, getJSON, withCache, viaMain, cacheGet, cachePut,
    fmtNum, fmtDate, fmtDay, fmtTime, fmtCoord, ago, distKm, isDark, DAY, titleCase, norm, circle, bboxOf, fc,
    events, LAYERS, labels, layerOn, setCount, selectTab, focusEvent, openPopup, updateEvents, renderSummary, renderEvents, setSummary,
    addLayer, setData, image, registerLayer, applyVisibility, clickable, hoverable, task, live, setLive, touchLive, notify, canNotify,
    alerted, saveAlerted, checkNearbyNew, ensurePermission, on, emit,
    get home() { return home; }, setHome, hzIcon, fillBadge,
    get radius() { return Number($("a-radius").value); },
    get eventList() { return lastEventList; },
    colors: () => ({ quakes: css("--q3"), fires: css("--fire"), floods: css("--flood"), tsunami: css("--tsu"), volcanoes: css("--volc"), cyclones: css("--cyc") }),
  };

  // =====================================================================
  // Arranque
  // =====================================================================
  const restoreSelect = (id) => {
    const v = store.get(id);
    if (v !== null && $(id) && [...$(id).options].some((o) => o.value === v)) $(id).value = v;
  };
  ["ev-sort", "a-min", "a-radius", "live-min", "basemap"].forEach(restoreSelect);
  [["a-on", false], ["a-near", false], ["a-other", true], ["live-toast", true]].forEach(([id, def]) => {
    const v = store.get(id); $(id).checked = v === null ? def : v === "1";
  });
  const per = store.get("ev-period");
  if (per !== null) { const r = document.querySelector(`input[name="ev-period"][value="${per}"]`); if (r) r.checked = true; }

  window.lucide?.createIcons({ icons: window.lucide.icons, attrs: { "aria-hidden": "true" } });

  (async () => {
    if (document.readyState === "loading") await new Promise((r) => document.addEventListener("DOMContentLoaded", r, { once: true }));
    cachePrune();
    if (desktop) {
      const [info, th] = await Promise.all([desktop.info(), desktop.getTheme()]);
      theme = th; store.set("theme", th);
      $("version").textContent = "v" + info.version;
    }
    if (theme === "system") document.documentElement.removeAttribute("data-theme");
    else document.documentElement.setAttribute("data-theme", theme);
    const radio = document.querySelector(`input[name="theme"][value="${theme}"]`);
    if (radio) radio.checked = true;
    if (styleUrl() !== currentStyle) setStyle();
    syncTypeChips();
    selectTab(TABS.includes(store.get("tab")) ? store.get("tab") : "live");
    syncNet();
    setLive("connecting");
    if (!map.loaded()) await new Promise((r) => map.once("load", r));
    if (!map.isStyleLoaded()) await Promise.race([new Promise((r) => map.once("style.load", r)), new Promise((r) => setTimeout(r, 3000))]);
    applyProjection();
    emit("ready");
    LAYERS.forEach(applyVisibility);
    drawHome();
    renderSummary();
    renderEvents();
    await loadAll();
    startTasks();
  })();
})();
