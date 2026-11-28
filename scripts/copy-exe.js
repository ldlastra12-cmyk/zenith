// Tras compilar, deja una copia del ejecutable portable en la raíz del proyecto
// como «Visor de Amenazas.exe», para abrir la app con doble clic sin instalar nada.
const fs = require("fs");
const path = require("path");
const root = path.join(__dirname, "..");
const { version } = require(path.join(root, "package.json"));
const src = path.join(root, "dist", `Visor-de-Amenazas-${version}-portable.exe`);
const dst = path.join(root, "Visor de Amenazas.exe");
if (!fs.existsSync(src)) {
  console.error(`No se encontró ${path.basename(src)}. Ejecuta primero «npm run dist».`);
  process.exit(1);
}
try {
  fs.copyFileSync(src, dst);
  console.log(`Listo: ${dst}`);
} catch (e) {
  console.error(e.code === "EBUSY" || e.code === "EPERM"
    ? "No se pudo reemplazar «Visor de Amenazas.exe»: ciérralo si está abierto y vuelve a intentarlo."
    : e.message);
  process.exit(1);
}
