/* Visor de Amenazas · Mi zona y exportación
 * - Pestaña «Mi zona»: nombre del lugar, tiempo actual y 5 días, actividad dentro del radio.
 * - Exportar la lista de eventos a CSV (Excel).
 * - Informe PDF de mi zona.
 */
(() => {
  "use strict";
  const VA = window.VA;
  if (!VA) return;
  const { map, $, esc, store, toast, fmtNum, fmtDate, fmtCoord, ago, distKm, desktop, DAY } = VA;

  let zoneWx = null;        // último pronóstico de la zona
  let zoneName = store.get("home-name") || "";

  // ---------- nombre del lugar (búsqueda inversa, una vez por zona) ----------
  async function resolveName(h) {
    const key = `${h.lat},${h.lng}`;
    if (store.get("home-name-key") === key && zoneName) return zoneName;
    try {
      let name = "";
      if (desktop) {
        const r = await desktop.reverse(h.lat, h.lng);
        if (r.ok) name = r.name;
      } else {
        const d = await VA.getJSON(`https://nominatim.openstreetmap.org/reverse?${new URLSearchParams({ lat: h.lat, lon: h.lng, format: "jsonv2", zoom: "10", "accept-language": "es" })}`, 15000);
        name = d.display_name || "";
      }
      zoneName = name.split(", ").slice(0, 3).join(", ");
      store.set("home-name", zoneName);
      store.set("home-name-key", key);
    } catch { /* sin conexión: queda solo la coordenada */ }
    return zoneName;
  }

  // ---------- actividad dentro del radio ----------
  function nearby(h, radius) {
    const out = {};
    for (const k of VA.LAYERS) {
      out[k] = VA.events[k]
        .map((e) => ({ e, d: distKm([h.lat, h.lng], [e.lat, e.lng]) }))
        .filter((x) => x.d <= radius)
        .sort((a, b) => a.d - b.d);
    }
    return out;
  }
  const isHistTsunami = (e) => e.type === "tsunami" && !e.official;

  function renderTable(near) {
    const now = Date.now();
    const colors = VA.colors();
    const rows = VA.LAYERS.map((k) => {
      const list = near[k].filter((x) => !isHistTsunami(x.e));
      const d1 = list.filter((x) => now - x.e.time <= DAY).length;
      const d7 = list.filter((x) => now - x.e.time <= 7 * DAY).length;
      const total = k === "tsunami" ? near[k].length : list.length;
      const hot = (k === "quakes" && list.some((x) => Number(x.e.badge) >= 6)) ||
        (k === "floods" && list.some((x) => x.e.level === "Red")) ||
        (k === "tsunami" && list.some((x) => x.e.official && x.e.official !== "information")) ||
        (k === "cyclones" && list.some((x) => /activo/.test(x.e.meta)));
      return `<tr><td><i class="swatch" style="background:${colors[k]}"></i>${esc(VA.labels[k])}</td><td>${d1 || "–"}</td><td>${d7 || "–"}</td><td class="${hot ? "hot" : ""}">${total || "–"}</td></tr>`;
    }).join("");
    $("zone-table").innerHTML = `<thead><tr><th>Tipo</th><th>24 h</th><th>7 días</th><th title="Todo lo cargado (en tsunamis, incluye el registro histórico)">Total</th></tr></thead><tbody>${rows}</tbody>`;
  }

  function renderNearList(near) {
    const ol = $("zone-events");
    ol.textContent = "";
    const list = VA.LAYERS.flatMap((k) => near[k])
      .filter((x) => !isHistTsunami(x.e) || x.e.sev > 0.3)
      .sort((a, b) => b.e.sev - a.e.sev || a.d - b.d)
      .slice(0, 8);
    if (!list.length) {
      const li = document.createElement("li"); li.className = "empty";
      li.textContent = "Nada relevante dentro del radio con los datos cargados.";
      ol.append(li); return;
    }
    for (const { e, d } of list) {
      const li = document.createElement("li");
      const b = document.createElement("button");
      const badge = document.createElement("span");
      badge.className = "ev-badge"; badge.style.background = e.color; VA.fillBadge(badge, e);
      const txt = document.createElement("span"); txt.className = "ev-text";
      const t = document.createElement("div"); t.className = "ev-title"; t.textContent = e.title;
      const m = document.createElement("div"); m.className = "ev-meta"; m.textContent = `a ${fmtNum.format(Math.round(d))} km · ${e.meta}`;
      txt.append(t, m); b.append(badge, txt);
      b.addEventListener("click", () => VA.focusEvent(e));
      li.append(b); ol.append(li);
    }
  }

  let wxReq = 0;
  async function renderWeather(h) {
    const req = ++wxReq;
    try {
      const d = await VA.forecast(h.lat, h.lng);
      if (req !== wxReq) return;
      zoneWx = d;
      $("zone-wx").innerHTML = VA.forecastHTML(d);
    } catch (e) {
      if (req !== wxReq) return;
      $("zone-wx").innerHTML = `<p class="hint">${/429/.test(e.message) ? "Límite de consultas de Open-Meteo alcanzado; se reintentará en un minuto." : "No se pudo cargar el pronóstico."}</p>`;
      if (/429/.test(e.message)) setTimeout(() => VA.home && renderWeather(VA.home), 65000);
    }
  }

  let renderT;
  function render() {
    const h = VA.home;
    $("zone-empty").hidden = !!h;
    $("zone-full").hidden = !h;
    $("tab-zone").classList.toggle("has-home", !!h);
    if (!h) return;
    $("zone-title").textContent = zoneName || "Mi zona";
    $("zone-coords").textContent = fmtCoord(h.lat, h.lng);
    const near = nearby(h, VA.radius);
    renderTable(near);
    renderNearList(near);
  }
  const renderSoon = () => { clearTimeout(renderT); renderT = setTimeout(render, 250); };

  VA.on("home", async (h) => {
    if (!h) { zoneName = ""; store.set("home-name", ""); render(); return; }
    render();
    renderWeather(h);
    await resolveName(h);
    render();
  });
  VA.on("tab", (name) => { if (name === "zone") { render(); if (VA.home && !zoneWx) renderWeather(VA.home); } });
  VA.on("refresh", () => { if (VA.home) renderWeather(VA.home); });
  // Los datos llegan por capas: se repinta la zona cuando cambian los eventos.
  VA.on("events", renderSoon);
  $("a-radius").addEventListener("change", render);

  $("zone-use-center").addEventListener("click", () => { const c = map.getCenter().wrap(); VA.setHome({ lat: c.lat, lng: c.lng }); });
  $("zone-go").addEventListener("click", () => {
    const h = VA.home;
    if (!h) return;
    map.fitBounds(VA.bboxOf(VA.circle([h.lng, h.lat], VA.radius).geometry.coordinates), { padding: 40, duration: 1200 });
  });
  $("zone-clear").addEventListener("click", () => {
    const b = $("zone-clear");
    if (b.dataset.confirm !== "1") {
      b.dataset.confirm = "1"; b.textContent = "Pulsa otra vez para quitarla";
      setTimeout(() => { b.dataset.confirm = ""; b.textContent = "Quitar mi zona"; }, 4000);
      return;
    }
    b.dataset.confirm = ""; b.textContent = "Quitar mi zona";
    VA.setHome(null);
  });

  // ===================================================================
  // Exportar
  // ===================================================================
  const stamp = () => {
    const d = new Date(), p = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
  };
  async function saveFile(name, content, kind) {
    if (desktop) {
      const r = await desktop.save({ name, content, kind });
      if (r.ok) {
        toast(`Guardado: ${r.path}`);
        desktop.reveal(r.path);
      } else if (!r.canceled) toast("No se pudo guardar: " + r.error);
      return;
    }
    if (kind === "pdf") {
      // Versión web: se abre el informe para imprimirlo o guardarlo como PDF desde el navegador.
      const w = window.open("", "_blank");
      if (!w) return toast("Permite las ventanas emergentes para ver el informe.");
      w.document.write(content); w.document.close(); w.focus(); w.print();
      return;
    }
    const blob = new Blob(["﻿" + content], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  const csvCell = (v) => {
    const s = String(v ?? "");
    // Evita que Excel interprete un texto como fórmula (los números negativos se dejan tal cual).
    const safe = /^[=+\-@]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s) ? "'" + s : s;
    return /[";\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  $("ev-export").addEventListener("click", () => {
    const list = VA.eventList;
    if (!list.length) return toast("No hay eventos que exportar con los filtros actuales.");
    const head = ["tipo", "titulo", "fecha_utc", "latitud", "longitud", "valor", "detalle"];
    const lines = [head.join(";")];
    for (const e of list) {
      lines.push([VA.labels[e.type], e.title, new Date(e.time).toISOString(), e.lat.toFixed(4), e.lng.toFixed(4), e.badge, e.meta + (e.tag ? " · " + e.tag : "")]
        .map(csvCell).join(";"));
    }
    saveFile(`eventos-${stamp()}.csv`, lines.join("\r\n"), "csv");
  });

  $("zone-pdf").addEventListener("click", () => {
    const h = VA.home;
    if (!h) return;
    const near = nearby(h, VA.radius);
    const colors = VA.colors();
    const now = Date.now();
    const rows = VA.LAYERS.map((k) => {
      const list = near[k].filter((x) => !isHistTsunami(x.e));
      return `<tr><td><span class="dot" style="background:${colors[k]}"></span>${esc(VA.labels[k])}</td><td>${list.filter((x) => now - x.e.time <= DAY).length}</td><td>${list.filter((x) => now - x.e.time <= 7 * DAY).length}</td><td>${k === "tsunami" ? near[k].length : list.length}</td></tr>`;
    }).join("");
    const top = VA.LAYERS.flatMap((k) => near[k]).filter((x) => !isHistTsunami(x.e) || x.e.sev > 0.3)
      .sort((a, b) => b.e.sev - a.e.sev || a.d - b.d).slice(0, 15)
      .map(({ e, d }) => `<tr><td>${esc(VA.labels[e.type])}</td><td>${esc(e.title)}</td><td>${esc(e.badge)}</td><td>${fmtNum.format(Math.round(d))} km</td><td>${esc(fmtDate.format(e.time))}</td></tr>`).join("");
    let wx = "";
    if (zoneWx) {
      const c = zoneWx.current, dl = zoneWx.daily;
      wx = `<h2>Tiempo</h2><p><b>${Math.round(c.temperature_2m)} °C</b> · ${esc(VA.wxText(c.weather_code))} · viento ${Math.round(c.wind_speed_10m)} km/h (ráfagas ${Math.round(c.wind_gusts_10m)}) · ${Math.round(c.pressure_msl)} hPa</p>
        <table><thead><tr><th>Día</th><th>Cielo</th><th>Máx.</th><th>Mín.</th><th>Lluvia</th></tr></thead><tbody>${dl.time.map((t, i) =>
          `<tr><td>${esc(t)}</td><td>${esc(VA.wxText(dl.weather_code[i]))}</td><td>${Math.round(dl.temperature_2m_max[i])} °C</td><td>${Math.round(dl.temperature_2m_min[i])} °C</td><td>${(dl.precipitation_sum[i] || 0).toFixed(1)} mm</td></tr>`).join("")}</tbody></table>`;
    }
    const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Informe de mi zona</title><style>
      body{font:12px/1.5 "Segoe UI",system-ui,sans-serif;color:#16202a;margin:0}
      h1{font-size:20px;margin:0 0 2px} h2{font-size:13px;text-transform:uppercase;letter-spacing:.06em;color:#5a6876;margin:20px 0 6px}
      .sub{color:#5a6876;margin:0 0 12px} table{width:100%;border-collapse:collapse;margin-top:4px}
      th,td{text-align:left;padding:5px 6px;border-bottom:1px solid #d5dce3;vertical-align:top} th{font-size:10px;text-transform:uppercase;color:#5a6876}
      .dot{display:inline-block;width:9px;height:9px;border-radius:50%;margin-right:6px} .foot{margin-top:24px;color:#5a6876;font-size:10px}
    </style></head><body>
      <h1>Informe de mi zona${zoneName ? " · " + esc(zoneName) : ""}</h1>
      <p class="sub">${esc(fmtCoord(h.lat, h.lng))} · radio ${fmtNum.format(VA.radius)} km · generado el ${esc(fmtDate.format(now))}</p>
      ${wx}
      <h2>Actividad dentro del radio</h2>
      <table><thead><tr><th>Tipo</th><th>24 h</th><th>7 días</th><th>Total cargado</th></tr></thead><tbody>${rows}</tbody></table>
      <h2>Eventos más relevantes</h2>
      ${top ? `<table><thead><tr><th>Tipo</th><th>Evento</th><th>Valor</th><th>Distancia</th><th>Fecha</th></tr></thead><tbody>${top}</tbody></table>` : "<p>Sin eventos relevantes con los datos cargados.</p>"}
      <p class="foot">Fuentes: USGS, EMSC, CSN, NASA EONET/FIRMS, GDACS, NOAA NCEI, tsunami.gov, Dirección Meteorológica de Chile, Open-Meteo. Resumen informativo de los datos disponibles al generar el informe; no es una evaluación oficial de riesgo. Ante una emergencia, sigue las indicaciones de las autoridades locales.</p>
    </body></html>`;
    saveFile(`informe-mi-zona-${stamp()}.pdf`, html, "pdf");
  });

  render();
})();
