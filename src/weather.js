/* Visor de Amenazas · clima (MapLibre)
 * Malla de pronóstico de Open-Meteo del área visible (ahora → +48 h): mapa de color como imagen
 * reproyectada, isobaras con etiquetas sobre la línea, centros A/B, viento con partículas que siguen
 * al mapa, radar de RainViewer y pronóstico de 5 días en cualquier punto.
 */
(() => {
  "use strict";
  const VA = window.VA;
  const { map, $, esc, css, store, toast, getJSON, fmtDate, fmtCoord, fc } = VA;
  // Open-Meteo gratuito: cada punto cuenta como una consulta (600/min, 5.000/h, 10.000/día por equipo).
  const MAXPTS = 280;
  const HOURS = 49;
  const STEPS = [0.25, 0.5, 1, 2, 2.5, 5, 7.5, 10, 15];

  // ===================================================================
  // Malla de datos
  // ===================================================================
  let grid = null, gridReq = 0, limitedUntil = 0;
  function specForView() {
    const b = map.getBounds();
    const padLat = (b.getNorth() - b.getSouth()) * 0.4, padLng = (b.getEast() - b.getWest()) * 0.4;
    let s = Math.max(-78, b.getSouth() - padLat), n = Math.min(84, b.getNorth() + padLat);
    let w = b.getWest() - padLng, e = b.getEast() + padLng;
    if (e - w >= 360 || map.getZoom() < 2.2) { w = -180; e = 180; s = -78; n = 84; }
    const area = (n - s) * (e - w);
    const step = STEPS.find((st) => area / (st * st) <= MAXPTS) || 15;
    s = Math.floor(s / step) * step; n = Math.ceil(n / step) * step;
    w = Math.floor(w / step) * step; e = Math.ceil(e / step) * step;
    return { w, e, s, n, step, nx: Math.round((e - w) / step) + 1, ny: Math.round((n - s) / step) + 1 };
  }
  function covers(g, sp) {
    if (!g || Date.now() - g.at > 3600e3) return false;
    const b = map.getBounds();
    const inside = (g.e - g.w >= 360 || (b.getWest() >= g.w && b.getEast() <= g.e)) && b.getSouth() >= Math.max(g.s, -78) - 1 && b.getNorth() <= Math.min(g.n, 84) + 1;
    const i = STEPS.indexOf(g.step), j = STEPS.indexOf(sp.step);
    return inside && (i >= j ? i - j <= 2 : j - i <= 1);
  }
  const normLon = (x) => ((((x + 180) % 360) + 360) % 360) - 180;

  async function ensureGrid() {
    const sp = specForView();
    if (covers(grid, sp)) return grid;
    if (Date.now() < limitedUntil) {
      if (grid) return grid;
      throw new Error("en espera");
    }
    const req = ++gridReq;
    const lats = [], lons = [];
    for (let y = 0; y < sp.ny; y++) for (let x = 0; x < sp.nx; x++) {
      lats.push(+(sp.n - y * sp.step).toFixed(3));
      lons.push(+normLon(sp.w + x * sp.step).toFixed(3));
    }
    $("wx-status").textContent = "Cargando pronóstico…";
    const url = "https://api.open-meteo.com/v1/forecast?" + new URLSearchParams({
      latitude: lats.join(","), longitude: lons.join(","),
      hourly: "pressure_msl,temperature_2m,wind_speed_10m,wind_direction_10m,precipitation,cloud_cover",
      forecast_hours: String(HOURS), timezone: "GMT", wind_speed_unit: "kmh",
    });
    try {
      const raw = await getJSON(url, 45000, { cache: false });
      if (req !== gridReq) return grid;
      grid = buildGrid(sp, raw, Date.now());
      VA.cachePut("wx-last", { sp, raw });
      syncHourLabel();
      $("wx-status").textContent = `Malla de ${sp.step}° · ${VA.fmtNum.format(grid.N)} puntos · modelo de ${fmtDate.format(grid.times[0])}`;
      return grid;
    } catch (e) {
      const transient = /429|5\d\d|overloaded|tiempo/i.test(e.message);
      if (transient) { limitedUntil = Date.now() + 60000; setTimeout(sync, 61000); }
      const msg = /429/.test(e.message) ? "Límite de consultas de Open-Meteo alcanzado"
        : /5\d\d|overloaded/i.test(e.message) ? "Open-Meteo está sobrecargado en este momento"
        : navigator.onLine ? "No se pudo cargar el pronóstico" : "Sin conexión";
      if (!grid) {
        // último pronóstico guardado (también sirve sin conexión)
        const c = await VA.cacheGet("wx-last");
        if (c && Date.now() - c.t < 12 * 3600e3) {
          grid = buildGrid(c.v.sp, c.v.raw, c.t);
          syncHourLabel();
          $("wx-status").textContent = `${msg}. Se muestra el pronóstico guardado a las ${VA.fmtTime.format(c.t)}${transient ? "; se reintentará en un minuto" : ""}.`;
          return grid;
        }
      }
      $("wx-status").textContent = `${msg}.${transient ? " Se reintentará en un minuto." : ""}`;
      if (grid) return grid;
      throw e;
    }
  }
  function buildGrid(sp, raw, at) {
      const arr = Array.isArray(raw) ? raw : [raw];
      const N = sp.nx * sp.ny, T = arr[0].hourly.time.length;
      const mk = () => new Float32Array(T * N);
      const v = { p: mk(), t: mk(), ws: mk(), pr: mk(), cc: mk(), u: mk(), vv: mk() };
      arr.forEach((loc, i) => {
        const h = loc.hourly;
        for (let k = 0; k < T; k++) {
          const o = k * N + i, ws = h.wind_speed_10m[k] ?? 0, rad = ((h.wind_direction_10m[k] ?? 0) * Math.PI) / 180;
          v.p[o] = h.pressure_msl[k] ?? NaN; v.t[o] = h.temperature_2m[k] ?? NaN; v.ws[o] = ws;
          v.pr[o] = h.precipitation[k] ?? 0; v.cc[o] = h.cloud_cover[k] ?? 0;
          v.u[o] = -ws * Math.sin(rad); v.vv[o] = -ws * Math.cos(rad);
        }
      });
      return { ...sp, N, times: arr[0].hourly.time.map((t) => Date.parse(t + "Z")), vars: v, at };
  }
  const hourIdx = () => Math.min(Number($("wx-hour").value), (grid?.times.length || 1) - 1);
  function sample(arr, lat, lng, k = hourIdx()) {
    const g = grid;
    let x = lng;
    while (x < g.w) x += 360;
    while (x > g.e) x -= 360;
    const fx = (x - g.w) / g.step, fy = (g.n - lat) / g.step;
    if (fx < 0 || fy < 0 || fx > g.nx - 1 || fy > g.ny - 1) return NaN;
    const x0 = Math.floor(fx), y0 = Math.floor(fy), x1 = Math.min(x0 + 1, g.nx - 1), y1 = Math.min(y0 + 1, g.ny - 1);
    const tx = fx - x0, ty = fy - y0, o = k * g.N;
    const a = arr[o + y0 * g.nx + x0], b = arr[o + y0 * g.nx + x1], c = arr[o + y1 * g.nx + x0], d = arr[o + y1 * g.nx + x1];
    return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
  }

  // ===================================================================
  // Hora del pronóstico
  // ===================================================================
  const fmtWhen = new Intl.DateTimeFormat("es", { weekday: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
  function syncHourLabel() {
    const h = Number($("wx-hour").value);
    const t = grid ? grid.times[Math.min(h, grid.times.length - 1)] : Date.now() + h * 3600e3;
    $("wx-hour-out").textContent = h === 0 ? `Ahora · ${fmtWhen.format(t)}` : `+${h} h · ${fmtWhen.format(t)}`;
  }
  let hourT;
  $("wx-hour").addEventListener("input", () => { syncHourLabel(); clearTimeout(hourT); hourT = setTimeout(redrawAll, 60); });

  // ===================================================================
  // Mapa de color (imagen reproyectada a Mercator)
  // ===================================================================
  const RAMPS = {
    temp: { unit: "°C", stops: [[-30, [110, 40, 160, .6]], [-15, [45, 90, 205, .55]], [0, [120, 190, 235, .5]], [10, [110, 200, 140, .5]], [20, [240, 220, 90, .55]], [30, [240, 130, 40, .6]], [40, [190, 30, 40, .65]]], ticks: [-30, -15, 0, 15, 30, 40], v: "t" },
    precip: { unit: "mm/h", stops: [[0, [0, 0, 0, 0]], [0.1, [120, 180, 255, .35]], [1, [40, 110, 240, .6]], [4, [130, 60, 220, .7]], [10, [220, 40, 160, .8]]], ticks: [0, 1, 4, 10], v: "pr" },
    cloud: { unit: "%", stops: null, ticks: [0, 50, 100], v: "cc" },
    wind: { unit: "km/h", stops: [[0, [80, 160, 220, .08]], [20, [90, 190, 200, .4]], [40, [120, 200, 90, .5]], [60, [240, 200, 60, .6]], [90, [230, 90, 50, .65]], [120, [170, 30, 120, .7]]], ticks: [0, 30, 60, 90, 120], v: "ws" },
    pressure: { unit: "hPa", stops: [[970, [190, 40, 60, .5]], [995, [230, 120, 110, .3]], [1013, [200, 200, 200, .05]], [1025, [110, 150, 230, .3]], [1040, [40, 90, 200, .5]]], ticks: [970, 990, 1013, 1030, 1040], v: "p" },
  };
  const cloudStops = () => VA.isDark()
    ? [[0, [0, 0, 0, 0]], [30, [200, 210, 220, .12]], [100, [235, 240, 245, .55]]]
    : [[0, [0, 0, 0, 0]], [30, [90, 100, 115, .12]], [100, [70, 80, 95, .5]]];
  const stopsOf = (key) => (key === "cloud" ? cloudStops() : RAMPS[key].stops);
  function rampColor(stops, v) {
    if (!(v === v)) return null;
    if (v <= stops[0][0]) return stops[0][1];
    for (let i = 1; i < stops.length; i++) {
      if (v <= stops[i][0]) {
        const [v0, c0] = stops[i - 1], [v1, c1] = stops[i], t = (v - v0) / (v1 - v0);
        return [c0[0] + (c1[0] - c0[0]) * t, c0[1] + (c1[1] - c0[1]) * t, c0[2] + (c1[2] - c0[2]) * t, c0[3] + (c1[3] - c0[3]) * t];
      }
    }
    return stops[stops.length - 1][1];
  }
  function renderLegend() {
    const key = $("wx-field").value;
    $("wx-legend").hidden = key === "none";
    if (key === "none") return;
    const st = stopsOf(key), lo = st[0][0], hi = st[st.length - 1][0];
    $("wx-ramp").style.background = `linear-gradient(90deg, ${st.map(([v, c]) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${Math.max(c[3], 0.15)}) ${((v - lo) / (hi - lo)) * 100}%`).join(",")})`;
    $("wx-ramp-labels").textContent = "";
    for (const t of RAMPS[key].ticks) {
      const s = document.createElement("span");
      s.textContent = `${t}${t === RAMPS[key].ticks.at(-1) ? " " + RAMPS[key].unit : ""}`;
      $("wx-ramp-labels").append(s);
    }
  }
  const mercY = (lat) => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
  const invMercY = (y) => (Math.atan(Math.sinh(y)) * 180) / Math.PI;
  let fieldUrl = null;
  async function drawField() {
    const key = $("wx-field").value;
    if (!grid || key === "none") { if (map.getLayer("va-wx-field")) map.setLayoutProperty("va-wx-field", "visibility", "none"); return; }
    const g = grid, n = Math.min(g.n, 84), s = Math.max(g.s, -84);
    const W = Math.max(256, Math.min(1400, Math.round(((g.e - g.w) / g.step) * 12)));
    const H = Math.max(128, Math.min(1400, Math.round((W * (mercY(n) - mercY(s))) / (((g.e - g.w) * Math.PI) / 180))));
    const cv = document.createElement("canvas"); cv.width = W; cv.height = H;
    const ctx = cv.getContext("2d"), img = ctx.createImageData(W, H);
    const arr = g.vars[RAMPS[key].v], st = stopsOf(key), k = hourIdx();
    const yN = mercY(n), yS = mercY(s);
    const lats = Array.from({ length: H }, (_, y) => invMercY(yN - ((yN - yS) * (y + 0.5)) / H));
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const c = rampColor(st, sample(arr, lats[y], g.w + ((g.e - g.w) * (x + 0.5)) / W, k));
        if (!c) continue;
        const o = (y * W + x) * 4;
        img.data[o] = c[0]; img.data[o + 1] = c[1]; img.data[o + 2] = c[2]; img.data[o + 3] = c[3] * 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    const blob = await new Promise((r) => cv.toBlob(r));
    const url = URL.createObjectURL(blob);
    const coordinates = [[g.w, n], [g.e, n], [g.e, s], [g.w, s]];
    const src = map.getSource("va-wx-field");
    if (src) src.updateImage({ url, coordinates });
    else map.addSource("va-wx-field", { type: "image", url, coordinates });
    VA.addLayer({ id: "va-wx-field", type: "raster", source: "va-wx-field", paint: { "raster-opacity": 0.9, "raster-fade-duration": 0, "raster-resampling": "linear" } }, { below: true });
    map.setLayoutProperty("va-wx-field", "visibility", "visible");
    if (fieldUrl) setTimeout(((u) => () => URL.revokeObjectURL(u))(fieldUrl), 3000);
    fieldUrl = url;
  }

  // ===================================================================
  // Isobaras y centros de presión
  // ===================================================================
  const cr = (p0, p1, p2, p3, t) => 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (-p0 + 3 * p1 - 3 * p2 + p3) * t * t * t);
  function upsample(vals, nx, ny, U) {
    const NX = (nx - 1) * U + 1, NY = (ny - 1) * U + 1, out = new Float64Array(NX * NY);
    const at = (i, j) => vals[Math.min(ny - 1, Math.max(0, j)) * nx + Math.min(nx - 1, Math.max(0, i))];
    for (let Y = 0; Y < NY; Y++) {
      const gy = Y / U, j = Math.min(Math.floor(gy), ny - 2), ty = gy - j;
      for (let X = 0; X < NX; X++) {
        const gx = X / U, i = Math.min(Math.floor(gx), nx - 2), tx = gx - i;
        const r = [-1, 0, 1, 2].map((m) => cr(at(i - 1, j + m), at(i, j + m), at(i + 1, j + m), at(i + 2, j + m), tx));
        out[Y * NX + X] = cr(r[0], r[1], r[2], r[3], ty);
      }
    }
    return { out, NX, NY };
  }
  function drawIsobars() {
    const show = grid && $("wx-isobars").checked;
    ["va-wx-iso", "va-wx-iso-label", "va-wx-hl"].forEach((id) => map.getLayer(id) && map.setLayoutProperty(id, "visibility", show ? "visible" : "none"));
    if (!show) return;
    const g = grid, k = hourIdx(), p = g.vars.p.subarray(k * g.N, (k + 1) * g.N);
    if (p.some((v) => !(v === v))) return;
    const U = g.nx * g.ny > 250 ? 3 : 4;
    const { out, NX, NY } = upsample(p, g.nx, g.ny, U);
    let lo = Infinity, hi = -Infinity;
    for (const v of out) { if (v < lo) lo = v; if (v > hi) hi = v; }
    const levels = [];
    for (let l = Math.ceil(lo / 4) * 4; l <= hi; l += 4) levels.push(l);
    const contours = d3.contours().size([NX, NY]).thresholds(levels)(Array.from(out));
    const toLL = ([cx, cy]) => [g.w + ((cx - 0.5) / U) * g.step, g.n - ((cy - 0.5) / U) * g.step];
    const onEdge = ([cx, cy]) => cx <= 0 || cy <= 0 || cx >= NX || cy >= NY;
    const lines = [];
    for (const c of contours) {
      const pieces = [];
      for (const poly of c.coordinates) for (const ring of poly) {
        let cur = [];
        for (const q of ring) {
          if (onEdge(q)) { if (cur.length > 1) pieces.push(cur); cur = []; continue; }
          cur.push(toLL(q));
        }
        if (cur.length > 1) pieces.push(cur);
      }
      if (pieces.length) lines.push({ type: "Feature", properties: { value: c.value, major: c.value % 8 === 0 || c.value === 1012 ? 1 : 0, ref: c.value === 1012 ? 1 : 0 }, geometry: { type: "MultiLineString", coordinates: pieces } });
    }
    const R = Math.max(1, Math.round(6 / g.step)), centers = [];
    for (let y = 1; y < g.ny - 1; y++) for (let x = 1; x < g.nx - 1; x++) {
      const v = p[y * g.nx + x];
      let isMax = true, isMin = true, sum = 0, n = 0;
      for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
        if (!dx && !dy) continue;
        const yy = y + dy, xx = x + dx;
        if (yy < 0 || xx < 0 || yy >= g.ny || xx >= g.nx) continue;
        const o = p[yy * g.nx + xx];
        if (o >= v) isMax = false;
        if (o <= v) isMin = false;
        sum += o; n++;
      }
      const mean = sum / n;
      const kind = isMax && v >= 1015 && v - mean >= 1 ? "A" : isMin && v <= 1010 && mean - v >= 1 ? "B" : null;
      if (kind) centers.push({ type: "Feature", properties: { kind, value: Math.round(v) }, geometry: { type: "Point", coordinates: [g.w + x * g.step, g.n - y * g.step] } });
    }
    VA.setData("va-wx-iso", fc(lines));
    VA.setData("va-wx-hl", fc(centers));
    isoPaint();
  }
  function isoPaint() {
    if (!map.getLayer("va-wx-iso")) return;
    const ink = VA.isDark() ? "rgba(230,236,242,0.75)" : "rgba(25,40,55,0.7)";
    const halo = VA.isDark() ? "rgba(10,15,20,0.85)" : "rgba(255,255,255,0.9)";
    map.setPaintProperty("va-wx-iso", "line-color", ink);
    map.setPaintProperty("va-wx-iso-label", "text-color", ink);
    map.setPaintProperty("va-wx-iso-label", "text-halo-color", halo);
    map.setPaintProperty("va-wx-hl", "text-color", ["match", ["get", "kind"], "A", css("--hi"), css("--lo")]);
    map.setPaintProperty("va-wx-hl", "text-halo-color", halo);
  }

  // ===================================================================
  // Viento animado (partículas en coordenadas geográficas)
  // ===================================================================
  const cv = $("wind-canvas"), ctx = cv.getContext("2d");
  const wind = { parts: [], raf: 0, running: false, w: 0, h: 0 };
  function sizeCanvas() {
    const r = $("map-wrap").getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
    wind.w = r.width; wind.h = r.height;
    cv.width = r.width * dpr; cv.height = r.height * dpr;
    cv.style.width = r.width + "px"; cv.style.height = r.height + "px";
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const n = Math.min(3500, Math.round((r.width * r.height) / 330));
    wind.parts = Array.from({ length: n }, () => ({ ll: null, age: 0 }));
  }
  function spawn(p) {
    const x = Math.random() * wind.w, y = Math.random() * wind.h;
    const ll = map.unproject([x, y]);
    const back = map.project(ll);
    if (Math.abs(back.x - x) > 2 || Math.abs(back.y - y) > 2) { p.ll = null; return; } // fuera del globo
    p.ll = [ll.lng, ll.lat]; p.age = Math.floor(Math.random() * 60);
  }
  function windFrame() {
    if (!wind.running || !grid) return;
    ctx.save();
    ctx.globalCompositeOperation = "destination-in";
    ctx.fillStyle = "rgba(0,0,0,0.9)";
    ctx.fillRect(0, 0, wind.w, wind.h);
    ctx.restore();
    const k = hourIdx(), z = map.getZoom(), dtH = Math.min(3, 0.33 * Math.pow(2, 3 - z));
    const globe = store.get("proj") !== "mercator" && z < 5;
    const c = map.getCenter();
    const buckets = [[], [], [], []];
    for (const p of wind.parts) {
      if (!p.ll || ++p.age > 90) { spawn(p); continue; }
      const [lng, lat] = p.ll;
      const u = sample(grid.vars.u, lat, lng, k), v = sample(grid.vars.vv, lat, lng, k);
      if (!(u === u) || !(v === v)) { p.ll = null; continue; }
      const cos = Math.max(0.15, Math.cos((lat * Math.PI) / 180));
      const nlat = lat + (v * dtH) / 111.32, nlng = lng + (u * dtH) / (111.32 * cos);
      if (globe && VA.distKm([c.lat, c.lng], [lat, lng]) > 8500) { p.ll = null; continue; }
      const a = map.project([lng, lat]), b = map.project([nlng, nlat]);
      if (b.x < 0 || b.y < 0 || b.x > wind.w || b.y > wind.h) { p.ll = null; continue; }
      const sp = Math.hypot(u, v);
      buckets[sp < 15 ? 0 : sp < 35 ? 1 : sp < 60 ? 2 : 3].push(a.x, a.y, b.x, b.y);
      p.ll = [nlng, nlat];
    }
    const cols = VA.isDark()
      ? ["rgba(255,255,255,0.32)", "rgba(255,255,255,0.58)", "rgba(255,236,170,0.85)", "rgba(255,160,110,0.95)"]
      : ["rgba(15,35,60,0.28)", "rgba(15,35,60,0.52)", "rgba(130,55,15,0.75)", "rgba(175,20,45,0.9)"];
    ctx.lineWidth = 1.15;
    buckets.forEach((bk, i) => {
      if (!bk.length) return;
      ctx.strokeStyle = cols[i];
      ctx.beginPath();
      for (let j = 0; j < bk.length; j += 4) { ctx.moveTo(bk[j], bk[j + 1]); ctx.lineTo(bk[j + 2], bk[j + 3]); }
      ctx.stroke();
    });
    wind.raf = requestAnimationFrame(windFrame);
  }
  function startWind() {
    cancelAnimationFrame(wind.raf);
    wind.running = !!(grid && $("wx-wind").checked && !document.hidden);
    if (!wind.running) { ctx.clearRect(0, 0, wind.w, wind.h); return; }
    if (!wind.parts.length) sizeCanvas();
    wind.raf = requestAnimationFrame(windFrame);
  }
  map.on("move", () => { if (wind.running) ctx.clearRect(0, 0, wind.w, wind.h); });
  window.addEventListener("resize", () => { sizeCanvas(); });
  map.on("resize", sizeCanvas);
  document.addEventListener("visibilitychange", startWind);

  // ===================================================================
  // Radar (RainViewer)
  // ===================================================================
  const radar = { frames: [], host: "", idx: -1, timer: 0, ids: [] };
  const fmtRadar = new Intl.DateTimeFormat("es", { hour: "2-digit", minute: "2-digit" });
  function clearRadar() {
    for (const id of radar.ids) { if (map.getLayer(id)) map.removeLayer(id); if (map.getSource(id)) map.removeSource(id); }
    radar.ids = [];
  }
  async function loadRadar() {
    try {
      const d = await getJSON("https://api.rainviewer.com/public/weather-maps.json", 15000);
      clearRadar();
      radar.host = d.host;
      radar.frames = d.radar?.past || [];
      if (!radar.frames.length) throw new Error("sin imágenes");
      showRadar(radar.frames.length - 1);
      $("radar-ctl").hidden = false;
    } catch {
      toast("No se pudo cargar el radar de lluvia.");
      $("wx-radar").checked = false;
    }
  }
  function ensureRadar(i) {
    const id = "va-radar-" + radar.frames[i].time;
    if (!map.getSource(id)) {
      map.addSource(id, { type: "raster", tiles: [`${radar.host}${radar.frames[i].path}/256/{z}/{x}/{y}/2/1_1.png`], tileSize: 256, maxzoom: 7, attribution: "Radar © RainViewer" });
      VA.addLayer({ id, type: "raster", source: id, paint: { "raster-opacity": 0, "raster-fade-duration": 0, "raster-opacity-transition": { duration: 0 } } }, { below: true });
      radar.ids.push(id);
    }
    return id;
  }
  function showRadar(i) {
    radar.idx = i;
    const cur = ensureRadar(i);
    if (i + 1 < radar.frames.length) ensureRadar(i + 1);
    for (const id of radar.ids) map.setPaintProperty(id, "raster-opacity", id === cur ? 0.78 : 0);
    $("radar-time").textContent = `${fmtRadar.format(radar.frames[i].time * 1000)}${i === radar.frames.length - 1 ? " (última)" : ""}`;
  }
  function radarPlay(onP) {
    clearInterval(radar.timer);
    $("radar-play").lastChild.textContent = onP ? "Pausar" : "Animar";
    if (onP) radar.timer = setInterval(() => showRadar(radar.idx + 1 >= radar.frames.length ? 0 : radar.idx + 1), 650);
  }
  $("wx-radar").addEventListener("change", () => {
    store.set("wx-radar", $("wx-radar").checked ? "1" : "0");
    if ($("wx-radar").checked) loadRadar(); else { radarPlay(false); clearRadar(); $("radar-ctl").hidden = true; }
  });
  $("radar-play").addEventListener("click", () => radarPlay(!radar.timer || $("radar-play").textContent.includes("Animar")));

  // ===================================================================
  // Orquestación
  // ===================================================================
  const anyGrid = () => $("wx-isobars").checked || $("wx-wind").checked || $("wx-field").value !== "none";
  function redrawAll() {
    if (!grid) return;
    drawField();
    drawIsobars();
    if ($("wx-wind").checked) { ctx.clearRect(0, 0, wind.w, wind.h); startWind(); }
  }
  async function sync() {
    if (!anyGrid()) {
      drawField(); drawIsobars(); wind.running = false; startWind();
      $("wx-status").textContent = "Activa una capa para cargar el pronóstico del área visible.";
      return;
    }
    try { await ensureGrid(); } catch { return; }
    redrawAll();
    if (!$("wx-wind").checked) { wind.running = false; startWind(); }
  }
  let moveT;
  map.on("moveend", () => { if (!anyGrid()) return; clearTimeout(moveT); moveT = setTimeout(sync, 1200); });
  ["wx-isobars", "wx-wind"].forEach((id) => $(id).addEventListener("change", () => { store.set(id, $(id).checked ? "1" : "0"); sync(); }));
  $("wx-field").addEventListener("change", () => { store.set("wx-field", $("wx-field").value); renderLegend(); sync(); });
  VA.on("restyle", () => { renderLegend(); isoPaint(); if ($("wx-field").value === "cloud") drawField(); });
  VA.on("refresh", async () => {
    if (grid && Date.now() - grid.at > 30 * 60000) { grid.at = 0; await sync(); }
    if ($("wx-radar").checked) loadRadar();
  });
  VA.on("ready", () => {
    for (const id of ["va-wx-iso", "va-wx-hl"]) if (!map.getSource(id)) map.addSource(id, { type: "geojson", data: fc([]) });
    VA.addLayer({ id: "va-wx-iso", type: "line", source: "va-wx-iso", layout: { "line-join": "round", "line-cap": "round" },
      paint: { "line-color": "rgba(25,40,55,0.7)", "line-width": ["case", ["==", ["get", "ref"], 1], 1.8, ["==", ["get", "major"], 1], 1.25, 0.75] } }, { below: true });
    VA.addLayer({ id: "va-wx-iso-label", type: "symbol", source: "va-wx-iso",
      layout: { "symbol-placement": "line", "text-field": ["to-string", ["get", "value"]], "text-font": ["Noto Sans Regular"], "text-size": 10.5, "symbol-spacing": 320, "text-keep-upright": true },
      paint: { "text-halo-width": 1.6 } });
    VA.addLayer({ id: "va-wx-hl", type: "symbol", source: "va-wx-hl",
      layout: { "text-field": ["format", ["get", "kind"], { "font-scale": 1.9 }, "\n", {}, ["to-string", ["get", "value"]], { "font-scale": 0.85 }],
        "text-font": ["Noto Sans Bold"], "text-size": 13, "text-line-height": 1.0, "text-allow-overlap": false },
      paint: { "text-halo-width": 2 } });
    isoPaint();
    // El lienzo del viento va justo encima del mapa y debajo de marcadores y popups.
    map.getCanvasContainer().insertBefore(cv, map.getCanvas().nextSibling);
    sizeCanvas();
    renderLegend();
    syncHourLabel();
    sync();
    if ($("wx-radar").checked) loadRadar();
  });

  // ===================================================================
  // Pronóstico de un punto
  // ===================================================================
  const WMO = {
    0: ["Despejado", "sun"], 1: ["Mayormente despejado", "sun"], 2: ["Parcialmente nublado", "partly"], 3: ["Cubierto", "cloud"],
    45: ["Niebla", "fog"], 48: ["Niebla con escarcha", "fog"], 51: ["Llovizna ligera", "drizzle"], 53: ["Llovizna", "drizzle"], 55: ["Llovizna intensa", "drizzle"],
    56: ["Llovizna helada", "drizzle"], 57: ["Llovizna helada", "drizzle"], 61: ["Lluvia ligera", "rain"], 63: ["Lluvia", "rain"], 65: ["Lluvia fuerte", "rain"],
    66: ["Lluvia helada", "rain"], 67: ["Lluvia helada fuerte", "rain"], 71: ["Nieve ligera", "snow"], 73: ["Nieve", "snow"], 75: ["Nevada fuerte", "snow"], 77: ["Granos de nieve", "snow"],
    80: ["Chubascos", "rain"], 81: ["Chubascos fuertes", "rain"], 82: ["Chubascos violentos", "rain"], 85: ["Chubascos de nieve", "snow"], 86: ["Chubascos de nieve fuertes", "snow"],
    95: ["Tormenta", "storm"], 96: ["Tormenta con granizo", "storm"], 99: ["Tormenta con granizo fuerte", "storm"],
  };
  const ICONS = {
    sun: '<circle cx="12" cy="12" r="4.5" fill="#f2b630"/><g stroke="#f2b630" stroke-width="2" stroke-linecap="round"><path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8"/></g>',
    partly: '<circle cx="9" cy="9" r="4" fill="#f2b630"/><path d="M8 19h9a4 4 0 0 0 0-8 5 5 0 0 0-9.6 1.6A3.2 3.2 0 0 0 8 19Z" fill="#a9b6c3"/>',
    cloud: '<path d="M7 19h10a4.5 4.5 0 0 0 .3-9A6 6 0 0 0 6 11.5 3.8 3.8 0 0 0 7 19Z" fill="#8f9eac"/>',
    fog: '<path d="M7 13h10a4 4 0 0 0 0-8 5.5 5.5 0 0 0-10.4 2A3 3 0 0 0 7 13Z" fill="#a9b6c3"/><g stroke="#8f9eac" stroke-width="2" stroke-linecap="round"><path d="M4 16h16M6 19.5h12"/></g>',
    drizzle: '<path d="M7 14h10a4 4 0 0 0 0-8 5.5 5.5 0 0 0-10.4 2A3 3 0 0 0 7 14Z" fill="#8f9eac"/><g fill="#3d8bfd"><circle cx="8" cy="18" r="1.1"/><circle cx="12" cy="20" r="1.1"/><circle cx="16" cy="18" r="1.1"/></g>',
    rain: '<path d="M7 13h10a4 4 0 0 0 0-8 5.5 5.5 0 0 0-10.4 2A3 3 0 0 0 7 13Z" fill="#7d8d9c"/><g stroke="#2a7de1" stroke-width="2" stroke-linecap="round"><path d="M8 16l-1 4M12 16l-1 4M16 16l-1 4"/></g>',
    snow: '<path d="M7 13h10a4 4 0 0 0 0-8 5.5 5.5 0 0 0-10.4 2A3 3 0 0 0 7 13Z" fill="#a9b6c3"/><g fill="#7fb2e5"><circle cx="8" cy="17" r="1.4"/><circle cx="12" cy="20" r="1.4"/><circle cx="16" cy="17" r="1.4"/></g>',
    storm: '<path d="M7 13h10a4 4 0 0 0 0-8 5.5 5.5 0 0 0-10.4 2A3 3 0 0 0 7 13Z" fill="#6b7886"/><path d="M12.5 13 9 18.5h3l-1.5 4.5 5-6.5h-3l1.5-3.5Z" fill="#f2b630"/>',
  };
  const wxIcon = (code, cls = "wxi") => `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[(WMO[code] || ["", "cloud"])[1]]}</svg>`;
  const wxText = (code) => (WMO[code] || ["Sin dato"])[0];
  const dirTxt = (deg) => ["N", "NE", "E", "SE", "S", "SO", "O", "NO"][Math.round((deg % 360) / 45) % 8];
  async function forecast(lat, lng) {
    const url = "https://api.open-meteo.com/v1/forecast?" + new URLSearchParams({
      latitude: lat.toFixed(3), longitude: lng.toFixed(3),
      current: "temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,wind_gusts_10m,wind_direction_10m,pressure_msl,precipitation",
      daily: "weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,wind_speed_10m_max",
      timezone: "auto", forecast_days: "5", wind_speed_unit: "kmh",
    });
    return getJSON(url, 20000);
  }
  const fmtDow = new Intl.DateTimeFormat("es", { weekday: "short" });
  function forecastHTML(d) {
    const c = d.current, dl = d.daily;
    const days = dl.time.map((t, i) => {
      const rain = dl.precipitation_sum[i] >= 0.5 ? `${Math.round(dl.precipitation_sum[i])} mm` : dl.precipitation_probability_max?.[i] >= 30 ? `${dl.precipitation_probability_max[i]}%` : "";
      return `<div class="day" title="${esc(wxText(dl.weather_code[i]))}"><b>${i === 0 ? "Hoy" : esc(fmtDow.format(new Date(t + "T12:00:00")))}</b>${wxIcon(dl.weather_code[i])}<span class="tmax">${Math.round(dl.temperature_2m_max[i])}°</span><span class="tmin">${Math.round(dl.temperature_2m_min[i])}°</span><span class="rain">${esc(rain)}</span></div>`;
    }).join("");
    return `<div class="zone-wx"><div class="now"><span class="now-t">${Math.round(c.temperature_2m)}°</span><span class="now-d">${esc(wxText(c.weather_code))}</span>
      <span class="now-m">Sensación ${Math.round(c.apparent_temperature)}° · humedad ${c.relative_humidity_2m}% · ${Math.round(c.pressure_msl)} hPa<br>Viento ${Math.round(c.wind_speed_10m)} km/h ${dirTxt(c.wind_direction_10m)} · ráfagas ${Math.round(c.wind_gusts_10m)} km/h</span>
      </div><div class="days">${days}</div></div>`;
  }
  VA.on("forecast", async (ll) => {
    const pop = VA.openPopup([ll.lng, ll.lat], '<div class="pop"><div class="pop-kind">Pronóstico</div><p class="hint">Cargando…</p></div>');
    try {
      const d = await forecast(ll.lat, ll.lng);
      if (pop.isOpen()) pop.setHTML(`<div class="pop" style="min-width:300px"><div class="pop-kind">Pronóstico · ${esc(fmtCoord(ll.lat, ll.lng))}</div>${forecastHTML(d)}<p class="hint" style="margin-top:8px">Open-Meteo · hora local ${esc(d.timezone_abbreviation || "")}</p></div>`);
    } catch (e) {
      if (pop.isOpen()) pop.setHTML(`<div class="pop"><div class="pop-kind">Pronóstico</div><p class="hint">${/429/.test(e.message) ? "Se alcanzó el límite de consultas gratuitas de Open-Meteo. Vuelve a intentarlo en un minuto." : "No se pudo cargar el pronóstico de este punto."}</p></div>`);
    }
  });
  Object.assign(VA, { forecast, forecastHTML, wxText, wxIcon });

  $("wx-isobars").checked = store.get("wx-isobars") === "1";
  $("wx-wind").checked = store.get("wx-wind") === "1";
  const f = store.get("wx-field");
  if (f && [...$("wx-field").options].some((o) => o.value === f)) $("wx-field").value = f;
  $("wx-radar").checked = store.get("wx-radar") === "1";
})();
