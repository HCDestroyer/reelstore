# ReelStore

Publicidad en pantallas: un **servidor de contenido** con **panel web de administración** donde subes videos e imágenes y
armas carruseles, y una **app Android** que se conecta a él, guarda el contenido en el dispositivo y lo reproduce a
pantalla completa, en bucle y sin cortes.

- Todo se gestiona desde el panel web (con usuario y contraseña); la app se actualiza sola (aviso en vivo por WebSocket).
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

No hay que hacer nada más: instala Node.js si falta, deja el servidor y su panel en `/opt/reelstore`, crea el servicio
`reelstore` (arranca solo con el equipo) y al terminar muestra la dirección del panel, el usuario `admin` y una contraseña
generada, además del token que usan las pantallas. Todo queda guardado en `/etc/reelstore/reelstore.env`.

| | |
| --- | --- |
| Otro puerto | `... \| sudo PORT=9000 bash` (por defecto 8080) |
| Actualizar | ejecutar el mismo comando otra vez; conserva videos, carruseles, tokens y contraseña |
| Cambiar la contraseña | editar `REELSTORE_ADMIN_PASSWORD` en `/etc/reelstore/reelstore.env` y `sudo systemctl restart reelstore` |
| Estado y registros | `systemctl status reelstore` y `journalctl -u reelstore -f` |
| Desinstalar | `sudo bash install.sh --uninstall` (añade `--purge` para borrar también los datos) |

Los datos están en `/var/lib/reelstore` (`media/` y `db.json`).

## Detrás de Nginx Proxy Manager (o cualquier proxy inverso)

Sirve para tener HTTPS y un dominio (`https://ads.tudominio.com`), sin puerto. En el *Proxy Host*:

- **Forward:** `http`, la IP del servidor ReelStore y el puerto `8080`.
- **Websockets Support:** activado (las pantallas reciben los cambios al instante por WebSocket).
- **SSL:** certificado de Let's Encrypt y *Force SSL*.
- Pestaña **Advanced**, para poder subir videos grandes:

```nginx
client_max_body_size 0;
proxy_request_buffering off;
proxy_read_timeout 3600s;
proxy_send_timeout 3600s;
```

Y dile al servidor que confíe en el proxy, para que vea la dirección real de cada pantalla (en *Resumen*) y el límite de
intentos del login se cuente por persona y no por proxy:

```bash
echo "REELSTORE_TRUST_PROXY=1" | sudo tee -a /etc/reelstore/reelstore.env
sudo systemctl restart reelstore
```

(O al instalar: `... | sudo REELSTORE_TRUST_PROXY=1 REELSTORE_REF=... bash`.) Actívalo **solo** si el puerto 8080 no es
accesible directamente por los clientes y hay un único proxy delante: el servidor toma la última dirección de
`X-Forwarded-For`, la que añade el proxy. Si el proxy está en la misma máquina, puedes cerrar el acceso directo con
`HOST=127.0.0.1` en ese mismo archivo. En la app de las pantallas escribe `https://ads.tudominio.com` como servidor.

## El panel de administración

Abre `http://IP:8080/admin/` y entra con el usuario y la contraseña que mostró el instalador (la sesión dura 12 horas; tras
5 intentos fallidos se bloquea unos segundos).

- **Resumen**: archivos, carruseles activos, pantallas conectadas en este momento, y los datos para conectar una pantalla
  (dirección y token, con botón para copiarlos).
- **Biblioteca**: arrastra videos e imágenes (mp4, webm, mkv, mov, m4v, jpg, png, webp, gif) o elígelos; ves el progreso, una
  vista previa y en cuántos carruseles se usa cada archivo. Al eliminar uno avisa de dónde está en uso.
- **Pantallas**: crea un **token por pantalla** (o por grupo de pantallas) y asígnale las playlists que debe reproducir: todas,
  o solo las que marques. Ves qué pantallas están conectadas con cada token, puedes cambiar sus playlists en cualquier momento
  (la pantalla lo recibe al instante) y eliminar un token para cortarle el acceso (la pantalla sigue mostrando lo que ya tiene
  guardado, pero deja de recibir cambios). Los tokens se ven y se copian desde ahí.
- **Carruseles**: crea y edita carruseles con nombre, formato (horizontal, vertical o cualquier pantalla), activo/inactivo,
  transición por defecto, orden del contenido, segundos por imagen y una transición distinta para cada elemento. El interruptor
  de cada tarjeta activa o retira el carrusel al instante.

En cuanto guardas un cambio, las pantallas conectadas lo reciben sin tocar nada.

### Dos formas de decidir qué reproduce cada pantalla

1. **Desde el servidor, con un token por pantalla** (lo más cómodo con muchas pantallas): en *Pantallas* creas el token,
   marcas sus playlists y lo escribes en los ajustes de esa pantalla. Quien tenga ese token solo puede recibir esas playlists,
   aunque toque los ajustes de la app.
2. **Desde la propia pantalla**: en los ajustes de la app, sección *Playlist*, se marcan las que debe reproducir (sin marcar =
   todas las que el servidor le ofrezca). Si la pantalla usa un token con playlists asignadas, la lista solo muestra esas.

El token compartido (el que muestra *Resumen*) da acceso a todas las playlists; sirve para empezar rápido.

### Por API (scripts)

Todo lo del panel también está disponible con el token de administrador que mostró el instalador:

```bash
ADMIN=<token-admin>; SERVER=http://IP:8080
curl -X PUT -H "Authorization: Bearer $ADMIN" --data-binary @promo.mp4 "$SERVER/api/admin/media?name=promo.mp4"
curl -X POST -H "Authorization: Bearer $ADMIN" -H "Content-Type: application/json" "$SERVER/api/admin/carousels" -d '{
  "name": "Tienda", "orientation": "landscape", "active": true,
  "transition": { "type": "fade", "durationMs": 600 },
  "items": [ { "mediaId": "<id>" }, { "mediaId": "<id>", "durationMs": 8000, "transition": { "type": "slide-left", "durationMs": 400 } } ]
}'
```

Otras rutas: `GET /api/admin/status`, `GET|DELETE /api/admin/media[/id]`, `GET|PUT|DELETE /api/admin/carousels/<id>`,
`GET|POST /api/admin/tokens` y `PUT|DELETE /api/admin/tokens/<id>` (cuerpo: `{ "name": "Entrada", "carouselIds": ["<id>"] }`;
`carouselIds: null` = todas, `[]` = ninguna).
Transiciones: `none`, `fade`, `slide-left`, `slide-up`, `zoom`.

## La app (Android)

1. Consigue el APK. **Sin firma propia**, igual que el de MediaMTX Panel: GitHub lo compila firmado con la clave de depuración
   de Android, que se instala sin problemas activando «instalar apps desconocidas» (no sirve para publicar en Play Store).
   - Versión: sube un tag (`git tag v0.1.0 && git push origin v0.1.0`) y GitHub crea un *release* en borrador con
     `reelstore-v0.1.0-debug.apk` para que lo revises y publiques. La versión de la app sale del tag.
   - Cada cambio al reproductor también compila uno: *Actions → Android APK → artefacto `reelstore-debug-apk`*.
   - En local: `cd app && npm run android:debug` (necesita JDK 17+ y el Android SDK).
2. Al abrirla por primera vez muestra los **Ajustes**: escribe la dirección del servidor (`192.168.1.10:8080`), el
   **token del reproductor** (lo ves en *Resumen → Conectar una pantalla* del panel), elige el formato de la pantalla y
   pulsa *Guardar*. *Probar conexión* comprueba ambos.
3. Vuelve al reproductor: descarga el contenido y empieza a reproducir.

Para volver a los ajustes: **5 toques seguidos en la esquina superior derecha** (pide el PIN si lo configuraste).
La pantalla no se apaga y el Android queda en modo inmersivo.

Ajustes disponibles: servidor y token, formato (vertical/horizontal), **playlist** a reproducir, mostrar controles
(anterior/pausa/siguiente al tocar), **sonido en los videos** (apagado por defecto), **puntos de posición** (puntos al pie que
indican en qué elemento de la lista va), transición (según el servidor o una fija para todos), segundos por imagen,
frecuencia de revisión, PIN y tema.

Cuando no hay nada que reproducir (sin contenido, sin conexión al arrancar por primera vez, o un archivo que no se puede
reproducir) la pantalla muestra un **salvapantallas**: el logo se mueve despacio y cambia de color, con el motivo en letra
pequeña. Así no parece un video dañado y no se marcan las pantallas OLED.

## Estructura

```
server/   servidor de contenido (Node, solo depende de ws) + install.sh
  public/admin/  panel ya compilado (se versiona para que el instalador no necesite compilar)
admin/    código del panel web: React + HeroUI + Tailwind
app/      reproductor: React + HeroUI + Tailwind + Capacitor (web y Android)
  src/core/     lógica pura y probada: playlist, sincronización, caché, manifiesto, WebSocket
  src/player/   reproductor a pantalla completa con doble capa (actual + siguiente precargada)
  src/pages/    ajustes y PIN
CLAUDE.md reglas de producto y de diseño del proyecto
```

## Desarrollo

```bash
cd server && npm install && npm test         # pruebas contra un servidor real (subidas, Range, login, WebSocket)
cd admin && npm install && npm test          # lógica del panel
cd admin && npm run build                    # compila el panel hacia server/public/admin (hay que versionarlo)
cd app && npm install && npm test            # pruebas de la lógica
npm run dev                                  # http://localhost:5173
npm run build && npm run e2e                 # (en app/ y en admin/) servidor + navegador de verdad (Playwright y ffmpeg)
```

## Qué está verificado y qué no

- Verificado: pruebas del servidor y de la lógica; pruebas de extremo a extremo en un navegador real tanto del reproductor
  (descarga, reproducción local, actualización en vivo, arranque sin servidor, controles, gesto de ajustes) como del panel
  (login, subida, editor de carruseles, interruptor de activo, avisos al borrar, móvil, sesión caducada). El instalador se
  probó instalando, entrando al panel instalado, actualizando desde una versión sin panel y desinstalando.
- **No verificado**: el APK en un dispositivo real (aquí no hay Android SDK; lo compila GitHub Actions), y el instalador
  bajo systemd (se probó en un entorno sin systemd, donde se instala pero no crea el servicio).
- Limitaciones conocidas: el almacenamiento local usa la Cache API del WebView (suficiente para decenas de videos; para
  bibliotecas muy grandes convendría pasar a archivos nativos); la app no arranca sola al encender el dispositivo (Android 10+
  lo restringe; en pantallas dedicadas se resuelve con modo quiosco/MDM); el panel no permite cambiar la contraseña desde la
  interfaz (se edita en el archivo de configuración) ni tiene varios usuarios; sirve por HTTP simple, así que conviene usarlo
  dentro de la red local o detrás de un proxy HTTPS.
