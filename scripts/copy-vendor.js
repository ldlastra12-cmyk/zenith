// Copia las librerías y fuentes a src/vendor para que la app funcione sin CDN.
const fs = require("fs");
const path = require("path");
const root = path.join(__dirname, "..");
const out = path.join(root, "src", "vendor");
const nm = (...p) => path.join(root, "node_modules", ...p);
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, "fonts"), { recursive: true });
const copy = (from, to) => fs.copyFileSync(nm(...from), path.join(out, to));
copy(["maplibre-gl", "dist", "maplibre-gl.js"], "maplibre-gl.js");
copy(["maplibre-gl", "dist", "maplibre-gl.css"], "maplibre-gl.css");
copy(["lucide", "dist", "umd", "lucide.min.js"], "lucide.min.js");
copy(["d3-array", "dist", "d3-array.min.js"], "d3-array.min.js");
copy(["d3-contour", "dist", "d3-contour.min.js"], "d3-contour.min.js");
const fonts = [
  ["@fontsource/inter", "inter-latin-400-normal.woff2"],
  ["@fontsource/inter", "inter-latin-500-normal.woff2"],
  ["@fontsource/inter", "inter-latin-600-normal.woff2"],
  ["@fontsource/space-grotesk", "space-grotesk-latin-500-normal.woff2"],
  ["@fontsource/space-grotesk", "space-grotesk-latin-700-normal.woff2"],
  ["@fontsource/jetbrains-mono", "jetbrains-mono-latin-400-normal.woff2"],
  ["@fontsource/jetbrains-mono", "jetbrains-mono-latin-600-normal.woff2"],
];
for (const [pkg, file] of fonts) fs.copyFileSync(nm(pkg, "files", file), path.join(out, "fonts", file));
console.log("vendor copiado en src/vendor");
