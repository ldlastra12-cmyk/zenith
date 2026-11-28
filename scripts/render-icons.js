// Genera el logotipo y los iconos de la app a partir de build/logo-fuente.png (globo en pixel art):
// quita el fondo claro (relleno desde los bordes), recorta el globo, lo centra en un cuadrado
// transparente y exporta todos los tamaños.
// Uso: npm run icons   (o: npx electron scripts/render-icons.js [vista-previa.png])
const { app, BrowserWindow } = require("electron");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const src = "data:image/png;base64," + fs.readFileSync(path.join(root, "build", "logo-fuente.png")).toString("base64");
const preview = process.argv.find((a) => a.endsWith(".png") && !a.includes("logo-fuente"));

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { offscreen: true } });
  await win.loadURL("data:text/html,<meta charset=utf-8><body style='margin:0'>");
  const out = await win.webContents.executeJavaScript(`(async () => {
    const img = new Image(); img.src = ${JSON.stringify(src)}; await img.decode();
    const W = img.width, H = img.height;
    const c = document.createElement("canvas"); c.width = W; c.height = H;
    const g = c.getContext("2d"); g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, W, H), px = d.data;

    // 1) Fondo: relleno desde los bordes por píxeles claros y poco saturados (crema + cuadrícula + sombra suave).
    const isBg = (i) => {
      const r = px[i], gg = px[i + 1], b = px[i + 2];
      const max = Math.max(r, gg, b), min = Math.min(r, gg, b);
      return max > 200 && max - min < 34;
    };
    const seen = new Uint8Array(W * H), stack = [];
    for (let x = 0; x < W; x++) stack.push(x, (H - 1) * W + x);
    for (let y = 0; y < H; y++) stack.push(y * W, y * W + W - 1);
    while (stack.length) {
      const p = stack.pop();
      if (seen[p]) continue;
      seen[p] = 1;
      if (!isBg(p * 4)) continue;
      px[p * 4 + 3] = 0;
      const x = p % W, y = (p / W) | 0;
      if (x > 0) stack.push(p - 1); if (x < W - 1) stack.push(p + 1);
      if (y > 0) stack.push(p - W); if (y < H - 1) stack.push(p + W);
    }
    // 2) Borde suave: los píxeles claros que tocan el fondo pierden algo de opacidad (sin halo crema).
    for (let p = 0; p < W * H; p++) {
      if (px[p * 4 + 3] === 0) continue;
      const x = p % W, y = (p / W) | 0;
      const nb = [p - 1, p + 1, p - W, p + W].filter((q) => q >= 0 && q < W * H && Math.abs((q % W) - x) <= 1);
      if (nb.some((q) => px[q * 4 + 3] === 0) && isBg(p * 4)) px[p * 4 + 3] = 90;
    }
    g.putImageData(d, 0, 0);

    // 3) Recorte al contenido visible.
    let x0 = W, y0 = H, x1 = 0, y1 = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (px[(y * W + x) * 4 + 3] > 40) {
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1;

    // 4) Cuadrado transparente con margen; exporta tamaños (suavizado al reducir).
    const square = (size, pad) => {
      const s = document.createElement("canvas"); s.width = s.height = size;
      const sg = s.getContext("2d");
      sg.imageSmoothingEnabled = true; sg.imageSmoothingQuality = "high";
      const k = (size * (1 - 2 * pad)) / Math.max(bw, bh);
      const dw = bw * k, dh = bh * k;
      // paso intermedio para reducciones grandes (más nítido que reducir de una vez)
      let srcC = c, sx = x0, sy = y0, sw = bw, sh = bh;
      while (sw * k < sw / 2) {
        const t = document.createElement("canvas"); t.width = Math.ceil(sw / 2); t.height = Math.ceil(sh / 2);
        const tg = t.getContext("2d"); tg.imageSmoothingQuality = "high";
        tg.drawImage(srcC, sx, sy, sw, sh, 0, 0, t.width, t.height);
        srcC = t; sx = 0; sy = 0; k2 = 0; sw = t.width; sh = t.height;
        var k2;
        const kk = (size * (1 - 2 * pad)) / Math.max(sw, sh);
        if (sw * kk >= sw / 2) break;
      }
      const kf = (size * (1 - 2 * pad)) / Math.max(sw, sh);
      sg.drawImage(srcC, sx, sy, sw, sh, (size - sw * kf) / 2, (size - sh * kf) / 2, sw * kf, sh * kf);
      return s.toDataURL("image/png");
    };
    const res = { box: [x0, y0, bw, bh], icon1024: square(1024, 0.04), logo512: square(512, 0.03), logo256: square(256, 0.03), logo64: square(64, 0.02) };
    // hoja de vista previa: 16 → 256 sobre claro y oscuro
    const sizes = [16, 24, 32, 48, 64, 128, 256];
    const PW = sizes.reduce((a, s) => a + s + 16, 16), PH = 288;
    const pv = document.createElement("canvas"); pv.width = PW * 2; pv.height = PH;
    const pg = pv.getContext("2d");
    pg.fillStyle = "#e8ecf0"; pg.fillRect(0, 0, PW, PH); pg.fillStyle = "#0a0f14"; pg.fillRect(PW, 0, PW, PH);
    const big = new Image(); big.src = res.icon1024; await big.decode();
    for (const off of [0, PW]) { let x = off + 16; for (const s of sizes) { pg.imageSmoothingQuality = "high"; pg.drawImage(big, x, (PH - s) / 2, s, s); x += s + 16; } }
    res.preview = pv.toDataURL("image/png");
    return res;
  })()`);
  const save = (file, dataUrl) => fs.writeFileSync(file, Buffer.from(dataUrl.split(",")[1], "base64"));
  save(path.join(root, "build", "icon.png"), out.icon1024);
  save(path.join(root, "src", "assets", "logo.png"), out.logo512);
  save(path.join(root, "src", "assets", "logo-256.png"), out.logo256);
  save(path.join(root, "src", "assets", "logo-64.png"), out.logo64);
  if (preview) save(preview, out.preview);
  console.log("logotipo recortado en", out.box.join(" × "), "→ iconos generados");
  app.quit();
});
