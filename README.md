# Zenith

**Visor de amenazas naturales en tiempo real.**

Aplicación de escritorio para Windows que reúne en un solo mapa, **en tiempo real**, las amenazas naturales y el tiempo.

**Versión 3**: mapa vectorial con **globo 3D** (MapLibre GL + OpenFreeMap), sismos que llegan **segundos después de ocurrir**
por el canal en vivo del EMSC, indicador «EN VIVO», pestaña «En vivo» con tiempos relativos que se actualizan solos,
avisos en pantalla de cada sismo nuevo e iconos Lucide. Por defecto se muestra solo lo que está ocurriendo ahora
(últimas 24 h, inundaciones y volcanes en curso, ciclones activos); los históricos son opcionales.

**Frecuencia de actualización**: sismos al instante (EMSC) y cada minuto (USGS), CSN cada minuto, boletines de
tsunami cada 2 minutos, incendios cada 10 minutos, avisos meteorológicos de Chile cada 15, inundaciones, volcanes y
ciclones cada 30.

**Amenazas**

- **Sismos recientes**: USGS, con **ShakeMap** (intensidad sentida) en los sismos que lo tienen.
- **Incendios activos**: NASA EONET (sin clave) o NASA FIRMS (focos satelitales, requiere MAP_KEY gratuita).
- **Zonas de inundación**: GDACS (áreas afectadas por nivel de alerta) y NASA EONET.
- **Tsunamis**: registro histórico de NOAA NCEI, **boletines oficiales** de tsunami.gov (PTWC y NTWC) y sismos que el USGS marca como posible tsunami.
- **Volcanes activos**: GDACS y NASA EONET (Smithsonian GVP).
- **Ciclones tropicales**: GDACS, con trayectoria, cono de pronóstico y áreas de viento.

**Clima** (pestaña Clima)

- **Isobaras** cada 4 hPa con centros de **alta (A) y baja (B) presión**.
- **Viento animado** con partículas.
- **Mapa de color**: temperatura, precipitación prevista, nubosidad, velocidad del viento o presión.
- **Momento del pronóstico**: de ahora a +48 h.
- **Radar de lluvia** de las últimas 2 horas, con animación.
- **Pronóstico de 5 días** en cualquier punto (clic derecho → «Pronóstico del tiempo aquí»).

**Chile**

- **Centro Sismológico Nacional (CSN)**: catálogo oficial de sismos de los últimos 7 días, combinado con el USGS
  (en Chile se usa el dato del CSN y se quitan los duplicados). Se puede desactivar en la capa de sismos.
- **EE. UU.**: avisos oficiales del NWS (warning, watch y advisory) con sus polígonos.
- **Dirección Meteorológica de Chile**: avisos, alertas y alarmas vigentes con sus zonas en el mapa (pestaña Clima),
  los que afectan a «Mi zona» y notificación cuando aparece uno nuevo sobre ella. Se leen del canal CAP que la DMC
  registró ante la Organización Meteorológica Mundial; se consulta cada 15 minutos.
- Enlaces directos a SENAPRED, SHOA, CSN, DMC, SERNAGEOMIN y CONAF (Ayuda → Chile y pestaña Mi zona).
- No integrados por no tener datos abiertos: SENAPRED (servicio privado con inicio de sesión), SERNAGEOMIN
  (su API exige clave) y SHOA. Los volcanes chilenos llegan igualmente por GDACS y EONET.

**Mi zona**

- Nombre del lugar, tiempo actual y 5 días, actividad dentro del radio (24 h, 7 días, total) y eventos más cercanos.
- **Informe PDF** de la zona.
- Alertas de Windows para sismos fuertes, boletines oficiales de tsunami y, si quieres, incendios, inundaciones,
  volcanes y ciclones nuevos dentro de tu zona.

**Otras funciones**

- **Resumen** con una cifra por amenaza; **Eventos**: lista única con filtros, orden por gravedad o fecha y
  **exportación a CSV** (se abre en Excel).
- **Buscador de lugares** (Ctrl+K) con OpenStreetMap Nominatim.
- **Línea de tiempo de sismos** (Ctrl+T) con histograma por magnitud y modos «Rastro» o «Acumulado».
- **Funciona sin conexión** con la última copia descargada de cada capa; la barra de estado indica de qué hora son los datos.
- Clic derecho en el mapa: pronóstico, análisis de actividad en 300 km, fijar mi zona, copiar coordenadas.
- Tema claro/oscuro/sistema, actualización automática configurable y memoria de ventana, vista, capas y filtros.
- La clave de FIRMS se guarda cifrada con el almacén de credenciales del sistema.

Atajos: F5 actualizar · Ctrl+K buscar lugar · Ctrl+F filtrar eventos · Ctrl+T línea de tiempo (Espacio reproduce,
Esc cierra) · Ctrl+1…6 capas · Ctrl+0 vista mundial · Ctrl+B panel · F11 pantalla completa.

## Desarrollo

```powershell
npm install          # instala dependencias y copia MapLibre, Lucide, d3-contour y fuentes a src/vendor
npm start            # abre la app de escritorio
npm run web          # versión web en http://localhost:8000 (proxy de FIRMS y tsunami.gov incluido)
```

Estructura: `main.js` (ventana, menú, IPC), `preload.js` (puente seguro), `lib/` (tsunami.gov, CSN, DMC),
`src/core.js` (mapa, capas, lista, avisos), `src/hazards.js` (amenazas y tiempo real), `src/timeline.js`,
`src/weather.js` (clima), `src/zone.js` (Mi zona y exportación), `src/chile.js` (avisos DMC).

## Iconos

- Logotipo e icono de la app: `build/icon.svg` (copia en `src/assets/logo.svg`). Tras editarlo, `npm run icons`
  regenera `build/icon.png` (1024 px, del que sale el .ico del ejecutable) y `src/assets/logo-256.png`.
- Iconos de amenazas: `src/assets/hazard-icons.svg` (24×24, trazo 2, estilo Lucide). Están integrados en
  `src/index.html`; si cambias el archivo, copia el bloque <svg> al principio del <body>.
- Iconos de interfaz: Lucide.

## Segundo plano y alertas

- Al cerrar la ventana la app sigue vigilando junto al reloj de Windows (se puede desactivar en Ajustes).
  Para cerrarla del todo: clic derecho en su icono → Salir.
- Opción «Iniciar con Windows» (arranca oculta, solo en la versión instalada).
- Notificaciones de Windows con sonido para sismos fuertes, boletines de tsunami y amenazas o avisos
  meteorológicos nuevos en tu zona. La campana de la barra superior guarda el historial.
- Guía de bienvenida en el primer arranque (zona y alertas); se puede volver a ver en Ayuda.

## Calidad

```powershell
npm test               # pruebas de los lectores de fuentes (sin red)
npm run check-sources  # comprueba en vivo que las 12 fuentes responden
```

Los errores se guardan en `%APPDATA%Zenithlogszenith.log` (Ayuda → Abrir registro de errores).
Control de versiones con git (rama `main`).

## Actualizaciones automáticas

Están preparadas con `electron-updater` y se activan al añadir un destino de publicación en `package.json`
(por ejemplo `"publish": { "provider": "github", "owner": "…", "repo": "…" }`) y publicar con el instalador.
El ejecutable portable no se actualiza solo.

## Privacidad

La app no tiene cuentas ni servidor propio. Preferencias, zona y clave de FIRMS (cifrada) se guardan solo en el equipo.
Cada servicio público consultado recibe la petición como un navegador (IP y zona consultada). Detalle completo en
Ayuda → Privacidad, fuentes y licencias.

## Licencia

Código: todos los derechos reservados (`UNLICENSED`) hasta decidir una licencia. Componentes de terceros:
Electron (MIT), MapLibre GL JS (BSD-3-Clause), Lucide (ISC), d3 (ISC), fuentes Inter, Space Grotesk y JetBrains Mono (OFL).

## Generar el instalador

```powershell
npm run dist
```

Crea en `dist/` el instalador y el ejecutable portable, y copia este último como `Zenith.exe`
en la raíz del proyecto para abrirlo con doble clic.

Si falla con *Cannot create symbolic link*, activa el **Modo de desarrollador** de Windows o extrae a mano la caché
`winCodeSign` en `%LOCALAPPDATA%\electron-builder\Cache\winCodeSign\winCodeSign-2.6.0`.

## Antes de publicar

- **Firma de código**: sin certificado, Windows SmartScreen mostrará "Editor desconocido". Para evitarlo hace falta
  un certificado de firma de código (o publicar en Microsoft Store, que firma por ti).
- **Open-Meteo**: gratis solo para uso **no comercial**, con límite por equipo (600 consultas/min, 5.000/h,
  10.000/día; cada punto de la malla cuenta como una). Para un uso comercial hace falta su plan de pago.
- **RainViewer**: radar gratuito con atribución visible (ya está en el mapa).
- **Mapa base**: OpenFreeMap (gratuito, sin clave, datos de OpenStreetMap); mantén la atribución visible.
- **EMSC**: canal en vivo gratuito del Centro Sismológico Euromediterráneo; datos preliminares que el USGS/CSN confirman después.
- **Nominatim** (búsqueda de lugares): máximo una consulta por segundo e identificación de la app (ya se cumple).
- **Fuentes públicas**: USGS, NASA, GDACS, NOAA y tsunami.gov; mantén la atribución visible.
- **Aviso**: es una herramienta informativa; no sustituye a los avisos oficiales de protección civil.
