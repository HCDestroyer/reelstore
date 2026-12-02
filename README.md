# ReelStore

Publicidad en pantallas: un **servidor de contenido** donde subes videos e imágenes y armas carruseles, y una **app Android**
que se conecta a él, guarda el contenido en el dispositivo y lo reproduce a pantalla completa, en bucle y sin cortes.

- Los videos y carruseles se gestionan en el servidor; la app se actualiza sola (aviso en vivo por WebSocket).
- El contenido se guarda en el dispositivo: la reproducción no depende de la red y, si la pantalla arranca sin internet,
  reproduce lo último que descargó.
- Cada pantalla pide su formato, **vertical u horizontal**, y el servidor le manda solo los carruseles de ese formato.
- Transiciones configurables (desvanecer, deslizar, zoom, ninguna) por carrusel, por elemento, o impuestas desde la app.
- Controles opcionales: apagados, la pantalla queda limpia.

## Instalar el servidor

En un Linux con systemd (Debian/Ubuntu, Fedora/RHEL, Alpine sin servicio), como root:

```bash
curl -fsSL https://raw.githubusercontent.com/HCDestroyer/reelstore/main/server/install.sh | sudo bash
```

No hay que hacer nada más: instala Node.js si falta, deja el servidor en `/opt/reelstore`, crea el servicio `reelstore`
(arranca solo con el equipo) y muestra la dirección y los dos tokens. Estos quedan guardados en `/etc/reelstore/reelstore.env`.

| | |
| --- | --- |
| Otro puerto | `... \| sudo PORT=9000 bash` (por defecto 8080) |
| Actualizar | ejecutar el mismo comando otra vez; conserva videos, carruseles y tokens |
| Estado y registros | `systemctl status reelstore` y `journalctl -u reelstore -f` |
| Desinstalar | `sudo bash install.sh --uninstall` (añade `--purge` para borrar también los datos) |

Los datos están en `/var/lib/reelstore` (`media/` y `db.json`).

## Subir contenido y crear un carrusel

Con el token de administrador que mostró el instalador:

```bash
ADMIN=<token-admin>; SERVER=http://IP:8080

# subir (mp4, webm, mkv, mov, m4v, jpg, png, webp, gif)
curl -X PUT -H "Authorization: Bearer $ADMIN" --data-binary @promo.mp4 "$SERVER/api/admin/media?name=promo.mp4"
curl -X PUT -H "Authorization: Bearer $ADMIN" --data-binary @oferta.png "$SERVER/api/admin/media?name=oferta.png"

# crear un carrusel horizontal con los ids devueltos
curl -X POST -H "Authorization: Bearer $ADMIN" -H "Content-Type: application/json" "$SERVER/api/admin/carousels" -d '{
  "name": "Tienda",
  "orientation": "landscape",
  "active": true,
  "transition": { "type": "fade", "durationMs": 600 },
  "items": [
    { "mediaId": "<id-del-video>" },
    { "mediaId": "<id-de-la-imagen>", "durationMs": 8000, "transition": { "type": "slide-left", "durationMs": 400 } }
  ]
}'
```

- `orientation`: `landscape`, `portrait` o `any` (para cualquier pantalla).
- `active: false` retira el carrusel de las pantallas sin borrarlo.
- Las imágenes duran `durationMs` (o lo que diga la app); los videos se reproducen completos.
- Transiciones: `none`, `fade`, `slide-left`, `slide-up`, `zoom`.
- Otras rutas: `GET /api/admin/media`, `DELETE /api/admin/media/<id>`, `GET|PUT|DELETE /api/admin/carousels/<id>`.

En cuanto guardas un cambio, las pantallas conectadas lo reciben sin tocar nada.

## La app (Android)

1. Compila el APK en GitHub (Actions → *Android APK* → artefacto `reelstore-debug-apk`) o en local con `npm run android:debug`.
2. Al abrirla por primera vez muestra los **Ajustes**: escribe la dirección del servidor (`192.168.1.10:8080`), el
   **token del reproductor**, elige el formato de la pantalla y pulsa *Guardar*. *Probar conexión* comprueba ambos.
3. Vuelve al reproductor: descarga el contenido y empieza a reproducir.

Para volver a los ajustes: **5 toques seguidos en la esquina superior derecha** (pide el PIN si lo configuraste).
La pantalla no se apaga y el Android queda en modo inmersivo.

Ajustes disponibles: servidor y token, formato (vertical/horizontal), mostrar controles (anterior/pausa/siguiente al tocar),
silenciar videos, transición (según el servidor o una fija para todos), segundos por imagen, frecuencia de revisión, PIN y tema.

## Estructura

```
server/   servidor de contenido (Node, solo depende de ws) + install.sh
app/      reproductor: React + HeroUI + Tailwind + Capacitor (web y Android)
  src/core/     lógica pura y probada: playlist, sincronización, caché, manifiesto, WebSocket
  src/player/   reproductor a pantalla completa con doble capa (actual + siguiente precargada)
  src/pages/    ajustes y PIN
CLAUDE.md reglas de producto y de diseño del proyecto
```

## Desarrollo

```bash
cd server && npm install && npm test         # 12 pruebas contra un servidor real
cd app && npm install && npm test            # pruebas de la lógica
npm run dev                                  # http://localhost:5173
npm run build && npm run e2e                 # servidor + videos + navegador de verdad (Playwright y ffmpeg)
```

## Qué está verificado y qué no

- Verificado: pruebas del servidor y de la lógica, y la prueba de extremo a extremo en un navegador (descarga, reproducción
  desde el almacenamiento local, actualización en vivo, borrado de lo que ya no se usa, arranque sin servidor, controles y
  gesto de ajustes). El instalador se probó instalando, ejecutando, actualizando y desinstalando.
- **No verificado**: el APK en un dispositivo real (aquí no hay Android SDK; lo compila GitHub Actions), y el instalador
  bajo systemd (se probó en un entorno sin systemd, donde se instala pero no crea el servicio).
- Limitaciones conocidas: el almacenamiento local usa la Cache API del WebView (suficiente para decenas de videos; para
  bibliotecas muy grandes convendría pasar a archivos nativos); la app no arranca sola al encender el dispositivo (Android 10+
  lo restringe; en pantallas dedicadas se resuelve con modo quiosco/MDM); no hay panel web de administración todavía, solo la API.
