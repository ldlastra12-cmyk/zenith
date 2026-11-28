// Genera los PNG del icono de la app a partir de build/icon.svg usando el motor de Electron.
// Uso: npx electron scripts/render-icons.js [ruta-de-vista-previa.png]
const { app, BrowserWindow } = require("electron");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const svg = fs.readFileSync(path.join(root, "build", "icon.svg"), "utf8");
const preview = process.argv.find((a) => a.endsWith(".png"));

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { offscreen: true } });
  await win.loadURL("data:text/html,<meta charset=utf-8><body style='margin:0'>");
  const render = (size, sheet) => win.webContents.executeJavaScript(`(async () => {
    const img = new Image();
    img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(${JSON.stringify(svg)});
    await img.decode();
    const sizes = ${JSON.stringify(sheet || [size])};
    const W = ${sheet ? "sizes.reduce((a, s) => a + s + 16, 16)" : size}, H = ${sheet ? "Math.max(...sizes) + 32" : size};
    const c = document.createElement("canvas"); c.width = W; c.height = H;
    const g = c.getContext("2d");
    g.imageSmoothingQuality = "high";
    ${sheet ? `g.fillStyle = "#e8ecf0"; g.fillRect(0, 0, W / 2, H); g.fillStyle = "#0a0f14"; g.fillRect(W / 2, 0, W / 2, H);
      let x = 16; for (const s of sizes) { g.drawImage(img, x, (H - s) / 2, s, s); x += s + 16; }` : "g.drawImage(img, 0, 0, W, H);"}
    return c.toDataURL("image/png");
  })()`);
  const save = (file, dataUrl) => fs.writeFileSync(file, Buffer.from(dataUrl.split(",")[1], "base64"));
  save(path.join(root, "build", "icon.png"), await render(1024));
  save(path.join(root, "src", "assets", "logo-256.png"), await render(256));
  if (preview) save(preview, await render(0, [16, 24, 32, 48, 64, 128, 256]));
  console.log("iconos generados");
  app.quit();
});
