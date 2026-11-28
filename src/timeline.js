/* Visor de Amenazas · línea de tiempo de sismos
 * Reproduce el periodo cargado. El filtrado y el desvanecimiento se hacen con expresiones de
 * MapLibre (en la GPU): «Rastro» destella y desvanece; «Acumulado» deja todo a la vista.
 */
(() => {
  "use strict";
  const VA = window.VA;
  const { map, $, fmtNum, DAY } = VA;
  const tl = { on: false, playing: false, t: 0, t0: 0, t1: 1, raf: 0, last: 0 };
  const mode = () => document.querySelector('input[name="tl-mode"]:checked').value;
  const fmtDay = new Intl.DateTimeFormat("es", { day: "numeric", month: "short" });
  const fmtHour = new Intl.DateTimeFormat("es", { hour: "2-digit", minute: "2-digit" });
  const fmtFull = new Intl.DateTimeFormat("es", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

  function bounds() {
    const times = VA.events.quakes.map((e) => e.time);
    tl.t1 = Date.now();
    tl.t0 = times.length ? Math.min(...times) : tl.t1 - DAY;
    tl.t0 -= (tl.t1 - tl.t0) * 0.01;
    tl.t = Math.min(Math.max(tl.t, tl.t0), tl.t1);
  }

  function apply() {
    if (!map.getLayer("va-quakes")) return;
    const t = tl.t, span = tl.t1 - tl.t0, trail = span / 8, flash = span / 50;
    const age = ["-", t, ["get", "time"]];
    map.setFilter("va-quakes", ["<=", ["get", "time"], t]);
    const F = ["interpolate", ["linear"], age, 0, 1.9, flash, 1];
    map.setPaintProperty("va-quakes", "circle-radius", VA.quakeRadius(F));
    map.setPaintProperty("va-quakes", "circle-opacity", mode() === "trail"
      ? ["interpolate", ["linear"], age, 0, 0.95, trail, 0.07]
      : ["interpolate", ["linear"], age, 0, 0.95, flash, 0.62]);
    map.setPaintProperty("va-quakes", "circle-stroke-width", ["interpolate", ["linear"], age, 0, 2.5, flash, 0.5]);
    const vis = VA.events.quakes.filter((e) => e.time <= t);
    const maxM = vis.reduce((m, e) => Math.max(m, Number(e.badge)), 0);
    const latest = vis.reduce((a, e) => (!a || e.time > a.time ? e : a), null);
    $("tl-range").value = String(Math.round(((t - tl.t0) / span) * 1000));
    $("tl-date").textContent = fmtFull.format(t);
    $("tl-stats").textContent = vis.length
      ? `${fmtNum.format(vis.length)} sismo${vis.length === 1 ? "" : "s"} hasta aquí · máx. M${maxM.toFixed(1)} · último: ${latest.title}`
      : "Aún sin sismos en este periodo";
    drawHist();
  }
  function restore() {
    if (!map.getLayer("va-quakes")) return;
    map.setFilter("va-quakes", null);
    map.setPaintProperty("va-quakes", "circle-radius", VA.quakeRadius());
    map.setPaintProperty("va-quakes", "circle-opacity", VA.QUAKE_OPACITY);
    map.setPaintProperty("va-quakes", "circle-stroke-width", ["case", ["==", ["get", "fresh"], 1], 1.5, 0.6]);
  }

  function drawHist() {
    const cv = $("tl-hist");
    const dpr = window.devicePixelRatio || 1, w = cv.clientWidth, h = cv.clientHeight;
    if (!w || !h) return;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
    const g = cv.getContext("2d");
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    const span = tl.t1 - tl.t0, nb = Math.max(20, Math.min(160, Math.floor(w / 7)));
    const count = new Array(nb).fill(0), maxMag = new Array(nb).fill(0);
    for (const e of VA.events.quakes) {
      const b = Math.min(nb - 1, Math.max(0, Math.floor(((e.time - tl.t0) / span) * nb)));
      count[b]++; maxMag[b] = Math.max(maxMag[b], Number(e.badge));
    }
    const peak = Math.max(1, ...count), bw = w / nb, cut = ((tl.t - tl.t0) / span) * w;
    const q = (m) => VA.css(m >= 7 ? "--q5" : m >= 6 ? "--q4" : m >= 5 ? "--q3" : m >= 4 ? "--q2" : "--q1");
    g.fillStyle = VA.css("--line"); g.fillRect(0, h - 1, w, 1);
    for (let i = 0; i < nb; i++) {
      if (!count[i]) continue;
      const bh = Math.max(2, Math.sqrt(count[i] / peak) * (h - 4));
      g.globalAlpha = i * bw + bw / 2 <= cut ? 1 : 0.25;
      g.fillStyle = q(maxMag[i]);
      g.fillRect(i * bw + 0.5, h - 1 - bh, Math.max(1, bw - 1.5), bh);
    }
    g.globalAlpha = 1;
  }
  function drawAxis() {
    const ax = $("tl-axis");
    ax.textContent = "";
    const span = tl.t1 - tl.t0, fmt = span <= 2 * DAY ? fmtHour : fmtDay;
    for (let i = 0; i <= 4; i++) {
      const s = document.createElement("span");
      s.style.left = `${i * 25}%`;
      s.textContent = i === 4 ? "Ahora" : fmt.format(tl.t0 + (span * i) / 4);
      ax.append(s);
    }
  }

  function frame(now) {
    if (!tl.playing) return;
    const dt = now - tl.last;
    tl.last = now;
    tl.t += ((tl.t1 - tl.t0) * dt) / (Number($("tl-speed").value) * 1000);
    if (tl.t >= tl.t1) { tl.t = tl.t1; apply(); pause(); return; }
    apply();
    tl.raf = requestAnimationFrame(frame);
  }
  function play() {
    if (tl.t >= tl.t1 - 1) tl.t = tl.t0;
    tl.playing = true;
    $("timeline").classList.add("playing");
    $("tl-play").setAttribute("aria-label", "Pausar");
    tl.last = performance.now();
    tl.raf = requestAnimationFrame(frame);
  }
  function pause() {
    tl.playing = false;
    cancelAnimationFrame(tl.raf);
    $("timeline").classList.remove("playing");
    $("tl-play").setAttribute("aria-label", "Reproducir");
  }
  function open() {
    if (tl.on) return;
    if (!VA.events.quakes.length) return VA.toast("No hay sismos cargados para reproducir.");
    if (!VA.layerOn("quakes")) { $("t-quakes").checked = true; $("t-quakes").dispatchEvent(new Event("change")); }
    tl.on = true;
    tl.t = Date.now();
    $("timeline").hidden = false;
    $("tl-open").setAttribute("aria-expanded", "true");
    $("map-wrap").classList.add("tl-on");
    if (map.getLayer("va-quakes-glow")) map.setLayoutProperty("va-quakes-glow", "visibility", "none");
    bounds(); drawAxis(); apply();
    $("tl-play").focus();
  }
  function close() {
    if (!tl.on) return;
    pause();
    tl.on = false;
    $("timeline").hidden = true;
    $("tl-open").setAttribute("aria-expanded", "false");
    $("map-wrap").classList.remove("tl-on");
    restore();
    VA.applyVisibility("quakes");
  }

  $("tl-open").addEventListener("click", () => (tl.on ? close() : open()));
  $("tl-close").addEventListener("click", close);
  $("tl-play").addEventListener("click", () => (tl.playing ? pause() : play()));
  $("tl-range").addEventListener("input", () => {
    pause();
    tl.t = tl.t0 + (Number($("tl-range").value) / 1000) * (tl.t1 - tl.t0);
    apply();
  });
  document.querySelectorAll('input[name="tl-mode"]').forEach((r) => r.addEventListener("change", () => { VA.store.set("tl-mode", r.value); if (tl.on) apply(); }));
  $("tl-speed").addEventListener("change", () => VA.store.set("tl-speed", $("tl-speed").value));
  window.addEventListener("resize", () => tl.on && drawHist());
  document.addEventListener("keydown", (e) => {
    if (!tl.on) return;
    const a = document.activeElement;
    const typing = a && /^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName) && a.type !== "range" && a.type !== "radio";
    if (e.key === "Escape" && $("ctxmenu").hidden) close();
    if (e.key === " " && !typing && a?.tagName !== "BUTTON") { e.preventDefault(); tl.playing ? pause() : play(); }
  });
  VA.on("timeline", () => (tl.on ? close() : open()));
  VA.on("timeline-data", () => { if (tl.on) { bounds(); drawAxis(); apply(); } });

  const sp = VA.store.get("tl-speed");
  if (sp && [...$("tl-speed").options].some((o) => o.value === sp)) $("tl-speed").value = sp;
  const md = VA.store.get("tl-mode");
  if (md) { const r = document.querySelector(`input[name="tl-mode"][value="${md}"]`); if (r) r.checked = true; }
})();
