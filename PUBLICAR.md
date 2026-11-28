# Publicar una versión nueva

Las versiones se publican en **GitHub Releases**. La app instalada con el instalador las busca al arrancar
y cada 6 horas, las descarga sola y las instala al cerrarse (o al pulsar el aviso «Reiniciar y actualizar»).
El ejecutable portable no se actualiza solo.

## Una sola vez

1. Configurar el repositorio (ya hecho si `package.json` tiene `build.publish`):

   ```powershell
   node scripts/set-repo.js TU_USUARIO visor-amenazas
   ```

2. Crear el repositorio **público** y vacío en <https://github.com/new> con ese nombre
   (sin README, sin .gitignore, sin licencia).

3. Subir el código (se abre el navegador para iniciar sesión en GitHub la primera vez):

   ```powershell
   git remote add origin https://github.com/TU_USUARIO/visor-amenazas.git
   git push -u origin main
   ```

## Cada versión

1. Subir el número en `package.json` (`version`), por ejemplo de 3.2.0 a 3.3.0.
2. Generar los archivos:

   ```powershell
   npm test
   npm run dist
   ```

3. En GitHub → **Releases → Draft a new release**:
   - Etiqueta: `v3.3.0` (la misma versión con una «v» delante).
   - Título: `Visor de Amenazas 3.3.0` y una lista de cambios.
   - Adjuntar desde `dist/` estos **tres** archivos:
     - `Visor-de-Amenazas-Setup-3.3.0.exe`
     - `Visor-de-Amenazas-Setup-3.3.0.exe.blockmap`
     - `latest.yml` (sin él, las apps instaladas no detectan la versión nueva)
   - Opcional: `Visor-de-Amenazas-3.3.0-portable.exe` para quien no quiera instalar.
   - **Publish release**.

4. Guardar el cambio en git y subirlo:

   ```powershell
   git commit -am "Versión 3.3.0"
   git push
   ```

### Alternativa automática

Con un token de GitHub (Settings → Developer settings → Fine-grained token con permiso
*Contents: Read and write* sobre el repositorio), el paso 3 se hace solo:

```powershell
$env:GH_TOKEN = "tu_token"
npm run release
```

El token es personal: no lo guardes en archivos del proyecto ni lo compartas.
