// Avisos meteorológicos oficiales de EE. UU. (NWS) desde el servicio de mapas de NOAA
// (WWA watch_warn_adv), que publica los avisos vigentes ya con su polígono.
// Se usa en la app (window.NWS) y en las pruebas (require).
(function (root) {
  "use strict";
  const URL_WWA = "https://mapservices.weather.noaa.gov/eventdriven/rest/services/WWA/watch_warn_adv/MapServer/1/query?" +
    "where=1%3D1&outFields=prod_type,sig,phenom,expiration,issuance,url&returnGeometry=true&maxAllowableOffset=0.02&geometryPrecision=3&f=geojson";

  const MARINE = /Small Craft|Gale|Freezing Spray|Hazardous Seas|Marine|^Storm (Warning|Watch)|Brisk Wind|Low Water|Hurricane Force Wind/i;
  const ES = {
    "Tornado Warning": "Aviso de tornado", "Tornado Watch": "Vigilancia de tornado",
    "Severe Thunderstorm Warning": "Tormenta severa", "Severe Thunderstorm Watch": "Vigilancia de tormenta severa",
    "Flash Flood Warning": "Inundación repentina", "Flash Flood Watch": "Vigilancia de inundación repentina",
    "Flood Warning": "Inundación", "Flood Watch": "Vigilancia de inundación", "Flood Advisory": "Advertencia de inundación",
    "Coastal Flood Warning": "Inundación costera", "Coastal Flood Watch": "Vigilancia de inundación costera", "Coastal Flood Advisory": "Advertencia de inundación costera",
    "Hurricane Warning": "Huracán", "Hurricane Watch": "Vigilancia de huracán", "Tropical Storm Warning": "Tormenta tropical", "Tropical Storm Watch": "Vigilancia de tormenta tropical",
    "Storm Surge Warning": "Marejada ciclónica", "Storm Surge Watch": "Vigilancia de marejada ciclónica",
    "Tsunami Warning": "Tsunami", "Tsunami Advisory": "Advertencia de tsunami", "Tsunami Watch": "Vigilancia de tsunami",
    "Blizzard Warning": "Ventisca", "Winter Storm Warning": "Tormenta invernal", "Winter Storm Watch": "Vigilancia de tormenta invernal",
    "Winter Weather Advisory": "Advertencia invernal", "Ice Storm Warning": "Tormenta de hielo", "Lake Effect Snow Warning": "Nevada por efecto lago",
    "Extreme Cold Warning": "Frío extremo", "Extreme Cold Watch": "Vigilancia de frío extremo", "Cold Weather Advisory": "Advertencia de frío",
    "Wind Chill Warning": "Sensación térmica extrema", "Wind Chill Advisory": "Advertencia de sensación térmica", "Freeze Warning": "Helada", "Frost Advisory": "Advertencia de escarcha",
    "Excessive Heat Warning": "Calor extremo", "Extreme Heat Warning": "Calor extremo", "Heat Advisory": "Advertencia de calor", "Extreme Heat Watch": "Vigilancia de calor extremo",
    "High Wind Warning": "Viento fuerte", "High Wind Watch": "Vigilancia de viento fuerte", "Wind Advisory": "Advertencia de viento",
    "Red Flag Warning": "Peligro de incendio (bandera roja)", "Fire Weather Watch": "Vigilancia de incendio",
    "Dense Fog Advisory": "Niebla densa", "Dust Storm Warning": "Tormenta de polvo", "Blowing Dust Advisory": "Advertencia de polvo",
    "High Surf Warning": "Oleaje alto", "High Surf Advisory": "Advertencia de oleaje alto", "Rip Current Statement": "Corrientes de resaca",
    "Air Quality Alert": "Calidad del aire", "Avalanche Warning": "Avalancha", "Special Weather Statement": "Comunicado especial",
  };
  // Colores oficiales del NWS por significado: W = warning (rojo), A = watch (naranja), Y/S = advisory/statement (amarillo)
  const LEVEL = { W: "alarma", A: "alerta", Y: "aviso", S: "aviso" };

  function centroid(geom) {
    let sx = 0, sy = 0, n = 0;
    const walk = (c) => { if (typeof c[0] === "number") { sx += c[0]; sy += c[1]; n++; } else c.forEach(walk); };
    walk(geom.coordinates);
    return n ? [sx / n, sy / n] : [0, 0];
  }

  function parseNws(fc, { includeMarine = false, now = Date.now() } = {}) {
    const out = [];
    (fc.features || []).forEach((f, i) => {
      const p = f.properties || {};
      if (!f.geometry || !p.prod_type) return;
      if (!includeMarine && MARINE.test(p.prod_type)) return;
      const exp = Date.parse(p.expiration);
      if (Number.isFinite(exp) && exp < now) return;
      const [lng, lat] = centroid(f.geometry);
      out.push({
        id: "nws-" + (p.url ? p.url.split("/").pop() : i),
        event: ES[p.prod_type] || p.prod_type,
        original: p.prod_type,
        level: LEVEL[p.sig] || "aviso",
        issued: p.issuance, expires: p.expiration,
        lat, lng,
        geometry: f.geometry,
        web: `https://forecast.weather.gov/MapClick.php?lat=${lat.toFixed(3)}&lon=${lng.toFixed(3)}`,
      });
    });
    const rank = { alarma: 3, alerta: 2, aviso: 1 };
    return out.sort((a, b) => rank[b.level] - rank[a.level]);
  }

  const api = { URL_WWA, parseNws, MARINE };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.NWS = api;
})(typeof window !== "undefined" ? window : globalThis);
