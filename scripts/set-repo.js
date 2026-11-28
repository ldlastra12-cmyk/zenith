// Configura el repositorio de GitHub donde se publican las versiones (y desde donde la app se actualiza).
// Uso: node scripts/set-repo.js <usuario> [nombre-del-repositorio]
const fs = require("fs");
const path = require("path");
const [owner, repo = "visor-amenazas"] = process.argv.slice(2);
if (!owner || !/^[A-Za-z0-9-]+$/.test(owner) || !/^[A-Za-z0-9._-]+$/.test(repo)) {
  console.error("Uso: node scripts/set-repo.js <usuario-de-github> [nombre-del-repositorio]");
  process.exit(1);
}
const file = path.join(__dirname, "..", "package.json");
const p = JSON.parse(fs.readFileSync(file, "utf8"));
p.repository = { type: "git", url: `https://github.com/${owner}/${repo}.git` };
p.homepage = `https://github.com/${owner}/${repo}`;
p.build.publish = [{ provider: "github", owner, repo, releaseType: "release" }];
fs.writeFileSync(file, JSON.stringify(p, null, 2) + "\n");
console.log(`Repositorio configurado: https://github.com/${owner}/${repo}`);
