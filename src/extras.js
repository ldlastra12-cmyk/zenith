/* Visor de Amenazas · extras
 * Segundo plano (icono junto al reloj, inicio con Windows), sonido de alerta, historial de alertas,
 * guía de bienvenida, privacidad y licencias, aviso de actualización y registro de errores.
 */
(() => {
  "use strict";
  const VA = window.VA;
  const { $, store, desktop, toast, esc, fmtDate } = VA;

  // =====================================================================
  // Registro de errores (se guarda en el equipo; Ayuda → Abrir registro de errores)
  // =====================================================================
  const logErr = (msg) => { try { desktop?.log(msg); } catch { /* nada */ } };
  window.addEventListener("error", (e) => logErr(`${e.message} @ ${e.filename?.split("/").pop()}:${e.lineno}`));
  window.addEventListener("unhandledrejection", (e) => logErr(`promesa: ${e.reason?.stack || e.reason}`));
  const setCount = VA.setCount;
  VA.setCount = (layer, val, err) => { if (err) logErr(`fuente ${layer}: ${err}`); setCount(layer, val, err); };

  // =====================================================================
  // Segundo plano
  // =====================================================================
  function syncBg(s) {
    $("bg-tray").checked = s.closeToTray;
    $("bg-login").checked = s.startWithWindows;
    $("bg-login").disabled = !s.canAutostart;
    $("bg-hint").textContent = s.canAutostart
      ? "Para cerrar la app del todo: clic derecho en su icono junto al reloj → Salir."
      : "«Iniciar con Windows» se activa en la versión instalada (no en modo desarrollo).";
  }
  if (desktop) {
    desktop.getBg().then(syncBg);
    desktop.onBg(syncBg);
    $("bg-tray").addEventListener("change", async () => syncBg(await desktop.setBg({ closeToTray: $("bg-tray").checked })));
    $("bg-login").addEventListener("change", async () => syncBg(await desktop.setBg({ startWithWindows: $("bg-login").checked })));
  } else {
    $("bg-group").hidden = true;
  }

  // =====================================================================
  // Sonido de alerta (generado, sin archivos): dos tonos; tres para las graves
  // =====================================================================
  let audio;
  function playAlert(grave) {
    if (!$("a-sound").checked) return;
    try {
      audio ||= new AudioContext();
      const t0 = audio.currentTime + 0.02;
      const tones = grave ? [880, 660, 880] : [740, 988];
      tones.forEach((f, i) => {
        const o = audio.createOscillator(), g = audio.createGain();
        o.type = "sine"; o.frequency.value = f;
        const t = t0 + i * 0.22;
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(0.25, t + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.19);
        o.connect(g).connect(audio.destination);
        o.start(t); o.stop(t + 0.2);
      });
    } catch { /* sin audio */ }
  }
  $("a-sound").checked = store.get("a-sound") !== "0";
  $("a-sound").addEventListener("change", () => { store.set("a-sound", $("a-sound").checked ? "1" : "0"); if ($("a-sound").checked) playAlert(false); });

  // =====================================================================
  // Historial de alertas (campana)
  // =====================================================================
  let history = store.json("alert-history", []);
  let unread = Number(store.get("alert-unread") || 0);
  function saveHistory() { store.set("alert-history", JSON.stringify(history.slice(0, 200))); store.set("alert-unread", String(unread)); }
  function renderBell() {
    $("bell-count").hidden = !unread;
    $("bell-count").textContent = unread > 9 ? "9+" : String(unread);
    const ol = $("bell-list");
    ol.textContent = "";
    if (!history.length) {
      const li = document.createElement("li"); li.className = "empty";
      li.textContent = "Aún no hay alertas. Actívalas en Ajustes → Alertas de escritorio.";
      ol.append(li); return;
    }
    for (const h of history.slice(0, 60)) {
      const li = document.createElement("li");
      const b = document.createElement("button");
      const badge = document.createElement("span");
      badge.className = "ev-badge"; badge.style.background = h.grave ? VA.css("--red") : VA.css("--accent");
      badge.append(VA.hzIcon(h.type || "quakes"));
      const txt = document.createElement("span"); txt.className = "ev-text";
      const t = document.createElement("div"); t.className = "ev-title"; t.textContent = h.title;
      const m = document.createElement("div"); m.className = "ev-meta"; m.textContent = `${fmtDate.format(h.time)} · ${h.body.split("\n")[0]}`;
      const w = document.createElement("span"); w.className = "ev-when"; w.dataset.time = String(h.time);
      txt.append(t, m); b.append(badge, txt, w);
      if (Number.isFinite(h.lat)) b.addEventListener("click", () => { closeBell(); VA.map.flyTo({ center: [h.lng, h.lat], zoom: Math.max(VA.map.getZoom(), 6), duration: 1400 }); });
      li.append(b); ol.append(li);
    }
  }
  const typeOf = (title) => /tsunami/i.test(title) ? "tsunami" : /incendio/i.test(title) ? "fires" : /inundaci/i.test(title) ? "floods"
    : /volc/i.test(title) ? "volcanoes" : /cicl/i.test(title) ? "cyclones" : /meteorol/i.test(title) ? "cyclones" : "quakes";
  VA.on("alert", (a) => {
    // posición: se busca el evento por su id (etiqueta) en los datos cargados
    const ev = VA.LAYERS.flatMap((k) => VA.events[k]).find((e) => e.id === a.tag);
    history.unshift({ title: a.title, body: a.body, time: a.time, grave: a.grave || /tsunami/i.test(a.title), type: ev?.type || typeOf(a.title), lat: ev?.lat, lng: ev?.lng });
    unread++;
    saveHistory(); renderBell();
    playAlert(a.grave || /tsunami/i.test(a.title));
  });
  function closeBell() { $("bell-panel").hidden = true; $("bell-btn").setAttribute("aria-expanded", "false"); }
  $("bell-btn").addEventListener("click", (e) => {
    e.stopPropagation();
    const open = $("bell-panel").hidden;
    $("bell-panel").hidden = !open;
    $("bell-btn").setAttribute("aria-expanded", String(open));
    if (open) { unread = 0; saveHistory(); renderBell(); }
  });
  $("bell-clear").addEventListener("click", () => { history = []; unread = 0; saveHistory(); renderBell(); });
  document.addEventListener("click", (e) => { if (!$("bell-panel").hidden && !e.target.closest(".bell-wrap")) closeBell(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeBell(); });
  renderBell();

  // =====================================================================
  // Modales (guía y privacidad)
  // =====================================================================
  let lastFocus = null;
  function openModal(id) {
    lastFocus = document.activeElement;
    $(id).hidden = false;
    setTimeout(() => $(id).querySelector("button, input")?.focus(), 30);
  }
  function closeModal(id) { $(id).hidden = true; lastFocus?.focus?.(); }
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    if (!$("legal").hidden) closeModal("legal");
    else if (!$("onboarding").hidden) finishOnboarding(false);
  });
  $("legal").addEventListener("click", (e) => { if (e.target.id === "legal") closeModal("legal"); });
  $("legal-close").addEventListener("click", () => closeModal("legal"));
  $("open-legal").addEventListener("click", () => openModal("legal"));
  desktop?.onLegal(() => openModal("legal"));

  // ---------- guía de bienvenida ----------
  let step = 1;
  function showStep(n) {
    step = n;
    document.querySelectorAll(".ob-step").forEach((s) => (s.hidden = Number(s.dataset.step) !== n));
    document.querySelectorAll(".ob-steps i").forEach((d, i) => d.classList.toggle("on", i < n));
    $("ob-back").hidden = n === 1;
    $("ob-next").textContent = n === 1 ? "Empezar" : n === 3 ? "Listo" : "Siguiente";
    if (n === 2) setTimeout(() => $("ob-q").focus(), 30);
  }
  async function finishOnboarding(apply) {
    if (apply) {
      if ($("ob-alerts").checked && !$("a-on").checked) {
        $("a-on").checked = true;
        $("a-on").dispatchEvent(new Event("change"));
      }
      if (desktop) syncBg(await desktop.setBg({ closeToTray: $("ob-tray").checked, startWithWindows: $("ob-login").checked }));
      toast("Todo listo. Puedes cambiar estas opciones en Ajustes.");
    }
    store.set("onboarded", "1");
    closeModal("onboarding");
  }
  $("ob-next").addEventListener("click", () => (step < 3 ? showStep(step + 1) : finishOnboarding(true)));
  $("ob-back").addEventListener("click", () => showStep(step - 1));
  $("ob-skip").addEventListener("click", () => finishOnboarding(false));
  $("ob-search").addEventListener("submit", async (e) => {
    e.preventDefault();
    const q = $("ob-q").value.trim();
    if (q.length < 2) return;
    const ul = $("ob-results");
    ul.innerHTML = '<li class="msg">Buscando…</li>';
    try {
      let res;
      if (desktop) { const r = await desktop.geocode(q); if (!r.ok) throw new Error(r.error); res = r.results; }
      else res = await VA.getJSON(`https://nominatim.openstreetmap.org/search?${new URLSearchParams({ q, format: "jsonv2", limit: "5", "accept-language": "es" })}`, 15000, { cache: false });
      ul.textContent = "";
      if (!res.length) { ul.innerHTML = '<li class="msg">Sin resultados. Prueba con otro nombre.</li>'; return; }
      for (const r of res) {
        const li = document.createElement("li");
        const b = document.createElement("button");
        b.type = "button";
        const [name, ...rest] = r.display_name.split(", ");
        b.innerHTML = `<b>${esc(name)}</b><small>${esc(rest.join(", "))}</small>`;
        b.addEventListener("click", () => {
          VA.setHome({ lat: Number(r.lat), lng: Number(r.lon) });
          VA.map.flyTo({ center: [Number(r.lon), Number(r.lat)], zoom: 6, duration: 1500 });
          $("ob-zone").textContent = `Tu zona: ${name}. Puedes cambiarla cuando quieras en «Mi zona».`;
          ul.textContent = "";
          showStep(3);
        });
        li.append(b); ul.append(li);
      }
    } catch {
      ul.innerHTML = '<li class="msg">No se pudo buscar. Revisa la conexión o sáltate este paso.</li>';
    }
  });
  function openOnboarding() { showStep(1); openModal("onboarding"); }
  $("open-onboarding").addEventListener("click", openOnboarding);
  desktop?.onOnboarding(openOnboarding);
  if (store.get("onboarded") !== "1") VA.on("ready", () => setTimeout(openOnboarding, 600));

  // =====================================================================
  // Actualización lista para instalar
  // =====================================================================
  desktop?.onUpdate((version) => {
    toast(`Versión ${version} descargada. Pulsa aquí para reiniciar y actualizar.`, { badge: "↑", sub: "Se instalará al cerrar la app si no lo haces ahora.", onClick: () => desktop.installUpdate(), ttl: 60000 });
  });

  window.lucide?.createIcons({ icons: window.lucide.icons, attrs: { "aria-hidden": "true" } });
})();
