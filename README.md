# ReelStore

Publicidad en pantallas: un **servidor de contenido** con **panel web de administración** donde subes videos e imágenes y
armas carruseles, y una **app Android** que se conecta a él, guarda el contenido en el dispositivo y lo reproduce a
pantalla completa, en bucle y sin cortes.

- Todo se gestiona desde el panel web, con **varios usuarios y grupos**: cada persona ve lo suyo y lo que se comparte con sus
  grupos. La app se actualiza sola (aviso en vivo por WebSocket).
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
| Actualizar | `sudo reelstore upgrade` (con respaldo previo y marcha atrás si falla; ver abajo) |
| Cambiar tu contraseña | en el panel, **Mi cuenta** (cierra tus sesiones en los demás dispositivos) |
| Olvidé la contraseña | `sudo reelstore passwd admin` (genera una nueva y la muestra; `sudo reelstore users` lista los usuarios) |
| Ver cómo está | `sudo reelstore status` y, si algo falla, `sudo reelstore doctor` |
| Estado y registros | `systemctl status reelstore` y `journalctl -u reelstore -f` |
| Desinstalar | `sudo bash install.sh --uninstall` (añade `--purge` para borrar también los datos) |

Los datos están en `/var/lib/reelstore` (`media/` y `db.json`).

## Administrar el servidor: el comando `reelstore`

El instalador deja un comando `reelstore` para manejar el servidor sin recordar rutas ni opciones de systemd. Casi todo pide
`sudo`. (`reelstore-admin` sigue funcionando como alias.)

| Comando | Qué hace |
| --- | --- |
| `reelstore status` | servicio, versión instalada, dirección del panel, tamaño de los datos y contadores (archivos, playlists, usuarios, pantallas conectadas) |
| `reelstore start` / `stop` / `restart` | controla el servicio y comprueba que responda |
| `reelstore logs [-f] [-n 200]` | registros del servicio (`-f` para seguirlos) |
| `reelstore doctor` | diagnóstico: Node, servicio, puerto, `/health`, panel, base de datos, permisos de la configuración, espacio en disco, firewall, si hay versión nueva, contraseña inicial olvidada en el archivo |
| `reelstore check-update` | dice si hay una versión nueva de la rama o tag instalados |
| `reelstore upgrade [--ref RAMA_O_TAG] [--force]` | actualiza: respaldo previo → descarga → instala → comprueba que responda; **si algo falla vuelve solo al código y a los datos anteriores** |
| `reelstore rollback` | vuelve al código de antes de la última actualización (los datos no se tocan) |
| `reelstore backup [--media] [--out ARCHIVO]` | respaldo de la base de datos, la clave de sesión y la configuración; con `--media` también los videos e imágenes. Se guarda en `/var/backups/reelstore` |
| `reelstore restore ARCHIVO [--config]` | restaura un respaldo (antes hace uno de seguridad). Rechaza archivos con rutas raras. Con `--config` restaura también la configuración y los tokens |
| `reelstore config` | muestra la configuración (los secretos recortados) |
| `reelstore config set CLAVE VALOR` | cambia `PORT`, `HOST`, `REELSTORE_TRUST_PROXY`, `MAX_UPLOAD_MB`, `FFMPEG_PATH`, `LIVE_MAX_STREAMS`, `LIVE_IDLE_SECONDS` o `PRIORITY_CHECK_SECONDS`, validándolo, y reinicia |
| `reelstore config unset CLAVE` | quita `HOST`, `REELSTORE_TRUST_PROXY`, `MAX_UPLOAD_MB`, `FFMPEG_PATH`, `LIVE_MAX_STREAMS`, `LIVE_IDLE_SECONDS`, `PRIORITY_CHECK_SECONDS` o `REELSTORE_ADMIN_PASSWORD` |
| `reelstore install-ffmpeg` | instala ffmpeg (apt, dnf, yum o apk): hace falta para transmisiones RTMP, SRT, RTSP y UDP |
| `reelstore token rotate player\|admin` | cambia el token compartido de las pantallas o el de administración (scripts) |
| `reelstore users` / `passwd USUARIO [CLAVE]` | lista usuarios del panel / cambia una contraseña (cierra sus sesiones) |
| `reelstore version` | versión instalada |
| `reelstore uninstall [--purge]` | desinstala (con `--purge` borra también datos y configuración) |

Cómo funciona la actualización: `upgrade` sigue la misma rama o tag con la que instalaste (o la que pases con `--ref`; por ejemplo
`sudo reelstore upgrade --ref v0.2.0`). Antes de tocar nada guarda un respaldo en `/var/backups/reelstore` (se conservan los 10
últimos) y una copia del código actual en `/opt/reelstore.prev`. Después instala la versión nueva y espera a que el servicio
responda; si no responde en 30 s, restaura el código y la base de datos de antes y te lo dice. Los videos y la configuración
no se tocan. El panel muestra la versión instalada a los administradores (*Resumen → Servidor*).

Una vez en marcha, conviene quitar del archivo de configuración la contraseña inicial (solo se usa en el primer arranque):
`sudo reelstore config unset REELSTORE_ADMIN_PASSWORD`. `reelstore doctor` te lo recuerda.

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

Abre `http://IP:8080/admin/` y entra con el usuario `admin` y la contraseña inicial que mostró el instalador (la sesión dura
12 horas; tras 5 intentos fallidos se bloquea unos segundos). **Cámbiala enseguida en *Mi cuenta*.**

El menú está agrupado: *General* (Resumen), *Contenido* (Biblioteca, Transmisiones, Playlists), *Pantallas* y *Equipo* (Grupos,
Usuarios).
Abajo tienes tu cuenta, el tema claro/oscuro y cerrar sesión. En el teléfono quedan cuatro pestañas y **Más** con el resto.

- **Resumen**: archivos, playlists activas, pantallas conectadas en este momento y los datos para conectar una pantalla.
- **Biblioteca**: arrastra videos e imágenes (mp4, webm, mkv, mov, m4v, jpg, png, webp, gif) o elígelos. Puedes **buscar**,
  filtrar por tipo, **ordenar** (recientes, nombre, tamaño) y organizarlos en **categorías** propias (botón *Categorías*: crear,
  renombrar, eliminar; al eliminar una categoría los archivos se conservan sin categoría). Si estás viendo una categoría, lo
  que subas va dentro de ella. Con **Seleccionar** haces acciones en lote: mover a una categoría, compartir con grupos o
  eliminar. Al abrir un archivo ves su vista previa y puedes **renombrarlo** (el nombre visible; el archivo no cambia),
  recategorizarlo, compartirlo con grupos y ver en cuántas playlists se usa.
- **Transmisiones**: fuentes en vivo (cámaras, encoders, canales) que se ponen en una playlist como un elemento más. Ver
  *Transmisiones en vivo* abajo.
- **Playlists**: crear, editar, **duplicar** y eliminar, con **vista previa** que las reproduce en el propio panel (también
  desde el editor, antes de guardar), en un marco con la forma de la pantalla (horizontal o vertical). Cada playlist tiene
  nombre, formato, activa/inactiva, transición por defecto, orden del contenido, segundos por imagen y una transición distinta
  por elemento. Se puede **compartir con grupos**. Busca por nombre y filtra por *Todas / Mías / Compartidas conmigo*.
- **Pantallas**: crea un **token por pantalla** (o por grupo de pantallas) y asígnale las playlists que debe reproducir: todas
  las que ves, o solo las que marques. Ves qué pantallas están conectadas con cada token, puedes cambiar sus playlists en
  cualquier momento (la pantalla lo recibe al instante) y eliminar un token para cortarle el acceso (la pantalla sigue
  mostrando lo que ya tiene guardado, pero deja de recibir cambios).
- **Grupos** y **Usuarios**: ver abajo.
- **Mi cuenta**: tu perfil, tus grupos y el **cambio de contraseña** (mínimo 8 caracteres; al cambiarla se cierran tus sesiones
  en los demás dispositivos).

En cuanto guardas un cambio, las pantallas conectadas lo reciben sin tocar nada.

### Transmisiones en vivo

Una **transmisión** es una fuente en vivo (cámara IP, encoder, canal de otro servidor) que se añade a una playlist como cualquier
archivo: la pantalla la muestra durante los segundos que indiques y pasa al siguiente elemento (una transmisión sola en la
lista no termina nunca).

| Dirección de la fuente | Cómo llega a las pantallas |
| --- | --- |
| `https://…/stream.m3u8` (HLS) o un video por `http(s)` | **Directa**: la pantalla abre la fuente por sí misma. No hace falta nada en el servidor. |
| `rtmp://` / `rtmps://`, `srt://`, `rtsp://` / `rtsps://`, `udp://` | **Por el servidor**: ffmpeg la convierte a HLS y las pantallas leen esa copia. |

- **Por el servidor** también se puede forzar para una fuente HLS (por ejemplo para ocultar su dirección y contraseña a las
  pantallas, o si la fuente no permite CORS). Las pantallas solo conocen la dirección del servidor, nunca la de la fuente.
- La conversión **solo corre mientras alguna pantalla (o la vista previa) la mira**: arranca con la primera petición, se mantiene
  con cada una y se detiene a los 30 s sin nadie. Si la fuente se cae, la siguiente petición la reconecta. Se pueden convertir
  hasta 4 fuentes a la vez (`LIVE_MAX_STREAMS`). Por omisión se copia el video tal cual y se recodifica el audio a AAC; la
  opción **Recodificar a H.264** sirve para fuentes con otro códec (H.265...) y gasta CPU.
- Requiere **ffmpeg** en el servidor para las fuentes RTMP, SRT, RTSP y UDP: `sudo reelstore install-ffmpeg` (o instalar con
  `REELSTORE_INSTALL_FFMPEG=1`). Sin ffmpeg, el panel avisa y solo admite HLS directo. En Fedora/RHEL el ffmpeg completo está en
  RPM Fusion.
- **Probar conexión** lee la fuente una vez desde el servidor y dice si responde o por qué no. **Vista previa** la reproduce en el
  panel (la primera vez, una fuente convertida tarda unos segundos en arrancar).
- **Una fuente caída no frena el bucle**: la pantalla espera unos segundos, la deja fuera durante un minuto y sigue con el
  resto; si es lo único que hay, muestra el salvapantallas con el motivo, y se recupera sola cuando la fuente vuelve.
- Solo los **administradores** añaden y editan transmisiones (son infraestructura: el servidor abre las direcciones que se le
  dan). Se comparten con grupos como los archivos; quien solo puede usarla la ve **sin usuario ni contraseña** en la dirección.
  Las direcciones se aceptan solo con los esquemas `http(s)`, `rtmp(s)`, `rtsp(s)`, `srt` y `udp`: nada que pueda leer archivos del
  servidor. Las **apps antiguas** (anteriores a las transmisiones) no reciben transmisiones; siguen viendo solo los archivos.
- Las direcciones **directas** (HLS/http) llegan a las pantallas tal cual, con su contraseña si la tienen; si eso no te sirve,
  usa «Por el servidor».

### Transmisión prioritaria

Cualquier transmisión se puede **designar prioritaria** desde el panel (*Transmisiones → Editar → Prioridad*). Mientras lo sea,
las pantallas la muestran **por encima de sus playlists** y, cuando termina, **la playlist continúa**. No hace falta ponerla en
ninguna playlist.

- **Cuándo**: *Solo cuando la fuente esté en vivo* (el servidor comprueba la fuente cada 15 s —`PRIORITY_CHECK_SECONDS`— y las
  pantallas vuelven a su playlist en cuanto se corta; una falla suelta no cuenta, hacen falta dos seguidas) o *Siempre*.
- **Cómo entra**: *Inmediatamente* (corta lo que se esté mostrando) o *al terminar el elemento actual*.
- **Nivel 1 a 9**: si hay varias prioritarias a la vez gana la de nivel más alto (a igualdad, la más antigua).
- **Pantallas**: todas, o solo las de ciertos tokens (así una cámara de la entrada solo interrumpe esas pantallas).
- Se empuja por WebSocket: las pantallas cambian en cuanto el servidor lo decide. El servidor solo comprueba fuentes mientras
  haya pantallas conectadas.
- **Si no se puede reproducir** (la fuente no arranca en unos segundos o se congela) la pantalla vuelve a su playlist y lo
  intenta de nuevo al minuto; nunca se queda en negro.
- En la app, **Ajustes → Aceptar transmisión prioritaria** (activado por omisión) permite que una pantalla concreta la ignore.
  Las apps anteriores a esta función no la reciben y siguen igual.
- Al arrancar sin red, la pantalla muestra su contenido guardado, nunca una transmisión prioritaria.
- Por ahora no hay horarios (p. ej. «de 9 a 11»): se activa y desactiva a mano o por la señal de la fuente.

### Overlays y animaciones (gráficos para OBS, Camerafi Live, Prism Live, Switcher Studio…)

Un **overlay** es una página con fondo transparente que tu app de transmisión carga como «fuente de navegador». Cada overlay tiene
dos enlaces secretos: el de **salida** (`/o/…`, solo lee: es el que pegas en la app) y el de **control** (`/c/…`, manda comandos desde el
teléfono, sin cuenta). Se diseña en **Overlays** (capas, zonas, horarios) y se maneja en vivo desde la página de control.

Las **animaciones** (menú *Contenido → Animaciones*) son gráficos animados que se **eligen** en la zona de un overlay, como una foto o un video:

- **Galería**: más de 65 diseños listos. Marcadores (fútbol, estilo copa con bloques con punta, segmentos inclinados, baloncesto, tenis y voleibol, tanda de penales, medio tiempo, tabla…), avisos de
  partido (gol, tarjetas, cambio, VAR…), tercios inferiores (nombres, cargos, última hora, cita, y para eventos: moda, desfiles, exposiciones, conciertos,
  inauguraciones, actividades públicas), alineaciones, pantallas de espera, de carga y salvapantallas, contadores y logos. «Usar» copia el diseño a
  *Mis animaciones*, donde es tuyo.
- **En el overlay**: en una zona de tipo *Animación* eliges una y rellenas **Ajustes de este uso** (nombres, colores, imágenes, el equipo). Esos
  ajustes se guardan con el overlay y no cambian la animación original. La vista previa del diseñador la dibuja antes de guardar.
- **En el control**: la animación añade sus propios botones (+1 gol, iniciar reloj, un aviso…). El marcador y el reloj los lleva el servidor, así que
  todas las salidas coinciden.
- **Equipos** (menú *Contenido → Equipos*): nombre, escudo, colores y jugadores (se puede pegar una lista: «9 Ana Ruiz, Delantera»). Un marcador se llena
  eligiendo el equipo; las alineaciones usan sus jugadores.
- **Crear o editar** (*Nueva en blanco* o *Editar*): elementos (recuadro, texto, imagen), un movimiento ya hecho por elemento (entrar desde un lado, rebote,
  pulso…), eventos, parámetros, reglas («si sube el marcador → gol») y botones del control, con vista previa en vivo. Los puntos clave (tiempo, valor y curva)
  se editan en un formulario por elemento; no hay una línea de tiempo para arrastrarlos.
- **Teléfonos justos de potencia**: el enlace de salida para Camerafi (`?para=camerafi`, o `?ligero=1`) dibuja unas 12 imágenes por segundo en vez de 60.
  Cada animación dice si es ligera, media o pesada.
- **Desde fuera** (un script, una hoja de cálculo, un marcador físico, Stream Deck): en *Enlaces → Disparadores* hay direcciones para sumar a una variable
  (`/c/…/do/var/local.goles?delta=1`), fijarla (`?value=FALTA`), manejar un reloj (`/do/clock/reloj/start`, `/stop`, `/reset`, `/set?seconds=600`) y disparar un evento
  (`/do/event/gol`). Son secretas como el enlace de control; no hay todavía un webhook ni una hoja que se consulte sola.
- **Panel en vivo de cada animación**: en la página de control, un marcador (u otra animación con botones) tiene un botón **Panel ▸** que abre su propio panel: goles con + y −,
  el reloj (iniciar/detener, Sube/Baja, 20/30/45/90 min, ±1 min y ±10 s, ampliar el tiempo, teclado numérico para escribir el tiempo, periodos como 1T/2T/prórroga), eventos,
  nombres de equipos (a mano o de una lista corta que eliges en el diseñador del overlay), colores, **Deshacer** y **Guardar como predeterminado**. Los cambios en vivo se quedan
  aunque se reinicie el servidor. En ordenador: espacio = reloj, flechas ← → = gol del primer/segundo marcador.
- **Enlace del anotador** (*Enlaces*): para quien solo lleva el marcador. Abre directamente el panel de la animación y no puede mostrar ni ocultar capas ni cambiar nada más. Es secreto
  como los otros y se puede regenerar solo.
- Todo tiene dueño y se comparte por grupos igual que los archivos. Un overlay solo usa animaciones, equipos e imágenes que su editor puede ver.

### Usuarios, grupos y quién ve qué

- Los **administradores** ven y gestionan todo, y crean usuarios y grupos. Siempre hay al menos uno activo.
- Los **usuarios** solo ven lo suyo (archivos, categorías, playlists, tokens) y lo que otros comparten con los grupos a los que
  pertenecen. No ven el token compartido ni los usuarios.
- Un **grupo** es un conjunto de usuarios, creado por un administrador. Con él se **comparten archivos y playlists**:
  - Los miembros pueden *usar* un archivo compartido en sus playlists, pero solo su dueño lo renombra, mueve o elimina.
  - Los miembros pueden *editar el contenido* de una playlist compartida, pero solo su dueño cambia con quién se comparte o
    la elimina. Quien edita una playlist compartida puede previsualizar también archivos que no están en su biblioteca; y si
    la duplica, la copia solo incluye los que ya puede ver.
  - Solo puedes compartir con grupos a los que perteneces. Si dejas de compartir una playlist, desaparece de las pantallas
    (tokens) de quienes ya no tienen acceso.
  - Eliminar un grupo deja de compartir lo que se había compartido con él; no borra nada.
- Al **eliminar un usuario**, sus archivos, playlists, tokens y categorías pasan al administrador que lo elimina, para que las
  pantallas sigan funcionando. Un usuario **desactivado** no puede entrar pero conserva sus datos.

### Dos formas de decidir qué reproduce cada pantalla

1. **Desde el servidor, con un token por pantalla** (lo más cómodo con muchas pantallas): en *Pantallas* creas el token,
   marcas sus playlists y lo escribes en los ajustes de esa pantalla. Quien tenga ese token solo puede recibir esas playlists,
   aunque toque los ajustes de la app.
2. **Desde la propia pantalla**: en los ajustes de la app, sección *Playlist*, se marcan las que debe reproducir (sin marcar =
   todas las que el servidor le ofrezca). Si la pantalla usa un token con playlists asignadas, la lista solo muestra esas.

El token compartido (el que muestra *Resumen* a los administradores) da acceso a **todas** las playlists de todos; sirve para
empezar rápido. Con varios usuarios conviene que cada uno cree sus propios tokens en *Pantallas*.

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

Con el token de administrador se actúa como el primer administrador. Otras rutas: `GET /api/admin/status`, `GET /api/admin/me`,
`POST /api/admin/me/password`, usuarios (`/users`), grupos (`/groups`), categorías (`/categories`), `PUT /api/admin/media/<id>`
(nombre, categoría, grupos), `POST /api/admin/carousels/<id>/duplicate`, `GET|DELETE /api/admin/media[/id]`, `GET|PUT|DELETE /api/admin/carousels/<id>`,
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

Los ajustes están ordenados en bloques, de lo que se mira a lo que se toca poco: **Estado**, **Conexión** (servidor, token,
probar), **Contenido** (formato, playlist, transmisión prioritaria, frecuencia de revisión), **Reproducción** (transición,
segundos por imagen, sonido, puntos de posición, controles), **Dispositivo** (inicio automático y superposición, solo Android),
**Seguridad** (PIN, tema) y, al final, una **zona de riesgo** con *Borrar contenido guardado* y *Restablecer ajustes*; las dos
piden confirmación y dicen qué se pierde.

**Dispositivo** (solo dentro de la app de Android):
- **Iniciar al encender el dispositivo**: la app se abre sola cuando el equipo arranca, y se muestra sobre la pantalla de
  bloqueo y enciende la pantalla. Pensado para pantallas dedicadas.
- **Mostrar sobre otras apps** (superposición): Android 10 o superior **exige** este permiso para que una app pueda abrirse
  sola desde segundo plano. En los Ajustes aparece su estado y un botón *Conceder permiso* que abre la pantalla del sistema; al
  volver a la app el estado se actualiza. Si el inicio automático está activado pero falta el permiso, la app lo avisa.
- Algunos fabricantes añaden restricciones propias (ahorro de batería, «inicio automático» por app): si tras reiniciar no se
  abre, revisa esos ajustes del equipo.

Cuando no hay nada que reproducir (sin contenido, sin conexión al arrancar por primera vez, o un archivo que no se puede
reproducir) la pantalla muestra un **salvapantallas**: el logo se mueve despacio y cambia de color, con el motivo en letra
pequeña. Así no parece un video dañado y no se marcan las pantallas OLED.

### App nativa (Kotlin + ExoPlayer)

Además de la app basada en WebView hay una **app nativa** (`native/`) pensada para equipos con Android viejo o con un WebView
que no se puede actualizar (por ejemplo una tablet Android 7 sin Play Store): no usa WebView, así que no depende de él.
Reproduce con ExoPlayer (Media3), descarga con OkHttp y habla el mismo protocolo con el servidor (manifiesto, WebSocket,
transmisiones en vivo, transmisión prioritaria, `?carousels=`, `caps=`), así que el servidor no cambia. Mismo comportamiento: la
pantalla nunca espera a la red, doble capa (la actual y la siguiente ya cargada), transiciones, la lista no se reinicia al
actualizar, una cámara caída se salta, salvapantallas cuando no hay nada.

- **Se instala al lado de la otra** (`net.reelstore.nativeplayer`, otro id): puedes probarla sin tocar la que ya tienes.
  Usa la misma clave de depuración, así que las versiones nuevas se instalan encima.
- **Descarga**: en el *release* aparece `reelstore-native-vX.Y.Z-debug.apk` junto al otro APK; cada cambio en `native/` también
  la compila (*Actions → Native player → artefacto `reelstore-native-debug-apk`*).
- Los ajustes están en el mismo orden (Estado, Conexión, Contenido, Reproducción, Dispositivo, Seguridad) y se abren igual:
  5 toques en la esquina superior derecha.
- Local: `cd native && ./gradlew testDebugUnitTest assembleDebug` (JDK 17+ y Android SDK 35).
- **Verificado**: la lógica (manifiesto, lista, relocalización, prioridad, URLs, reintentos) con pruebas JVM y que el APK compila.
  **No verificado**: la app nativa **no se ha ejecutado en ningún dispositivo ni emulador**; hay que probarla en la tablet y
  contarme qué falla (reproducción, transiciones, inicio automático, ajustes).

### ¿Y una versión de escritorio (Windows, Linux)?

El reproductor web ya corre en un navegador de escritorio, así que lo que falta es **empaquetarlo como programa** y darle
comportamiento de pantalla dedicada:

1. **Envoltorio con Electron** (recomendado): una ventana a pantalla completa y sin marcos que carga la app de `app/`, con
   instaladores `.exe`/`.msi` para Windows y `.deb`/`.AppImage` para Linux. Chromium va incluido y actualizado, así que no hay
   problema de versiones como en Android. Tauri es más ligero pero usa el WebView del sistema (en Linux depende de WebKitGTK,
   que reproduce peor video y HLS); para video conviene Electron.
2. **Almacenamiento**: el contenido hoy se guarda en la Cache API; en escritorio conviene una carpeta en disco (sin límite de
   cuota del navegador) con la misma regla por sha256. Es el único cambio en `app/src/core/media.ts` y `cache.ts`.
3. **Inicio automático**: Windows (carpeta de inicio o servicio/tarea programada al iniciar sesión) y Linux (`systemd --user` o
   entrada de autostart), más «no suspender pantalla» (el equivalente al *keep awake*), ocultar el cursor y cerrar solo con una
   combinación de teclas protegida por el PIN.
4. **Ajustes**: no hay 5 toques en una esquina; se abren con una combinación de teclas (p. ej. Ctrl+Shift+S) o con el mismo gesto
   si la pantalla es táctil.
5. **Códecs**: Electron incluye H.264 en sus compilaciones oficiales en Windows y Linux; HLS ya funciona con hls.js.
6. **Distribución y firma**: sin firma, Windows muestra SmartScreen; para evitarlo hace falta un certificado de firma de código.
   El actualizador automático (electron-updater) puede apuntar a los *releases* de GitHub.
7. **Un solo CI**: añadir al `release.yml` un trabajo que compile los instaladores y los adjunte al mismo *release*.

Estimación: un envoltorio mínimo (ventana, pantalla completa, almacenamiento en disco, inicio automático, instaladores) es un
trabajo pequeño porque la lógica ya es común; lo costoso es probarlo en máquinas reales (Windows y Linux).

## Estructura

```
server/   servidor de contenido (Node, solo depende de ws) + install.sh
  public/admin/  panel ya compilado (se versiona para que el instalador no necesite compilar)
admin/    código del panel web: React + HeroUI + Tailwind
app/      reproductor: React + HeroUI + Tailwind + Capacitor (web y Android)
native/   reproductor Android nativo: Kotlin + ExoPlayer, sin WebView (lógica en core/, con pruebas JVM)
  src/core/     lógica pura y probada: playlist, sincronización, caché, manifiesto, WebSocket
  src/player/   reproductor a pantalla completa con doble capa (actual + siguiente precargada)
  src/pages/    ajustes y PIN
CLAUDE.md reglas de producto y de diseño del proyecto
```

## Desarrollo

```bash
cd server && npm install && npm test         # pruebas contra un servidor real (subidas, Range, login, usuarios, permisos, WebSocket)
cd admin && npm install && npm test          # lógica del panel
cd admin && npm run build                    # compila el panel hacia server/public/admin (hay que versionarlo)
cd app && npm install && npm test            # pruebas de la lógica
npm run dev                                  # http://localhost:5173
npm run build && npm run e2e                 # (en app/ y en admin/) servidor + navegador de verdad (Playwright y ffmpeg)
```

### Actualizar la app de una pantalla

Desde la v0.1.3 todos los APK se firman con la misma clave de depuración (incluida en el repositorio), así que una versión nueva
**se instala encima de la anterior** y conserva los ajustes de la pantalla. Las versiones 0.1.0 a 0.1.2 estaban firmadas con otra
clave: al pasar a la 0.1.3 hay que desinstalar la app una última vez. Esa clave es solo para pruebas y descargas directas; para
publicar en una tienda haría falta una clave propia.

### Android antiguo (7)

El APK se instala desde Android 6, pero en Android 7 el WebView suele ser viejo (Chrome 74). Desde la v0.1.2 la app se compila
para ese caso (JavaScript y CSS compatibles, con las funciones nuevas que faltan reemplazadas). La pantalla de ajustes puede
verse algo desordenada (separaciones y algunos colores); el reproductor no depende de eso. Si aun así ves la pantalla en blanco,
actualiza *Android System WebView* desde Play Store o dime la versión.

## Qué está verificado y qué no

- Verificado: pruebas del servidor (incluido que un usuario no puede ver, abrir ni modificar lo de otro, comprobado también
  rompiendo a propósito los permisos para ver que las pruebas fallan) y de la lógica; pruebas de extremo a extremo en un
  navegador real tanto del reproductor (descarga, reproducción local, actualización en vivo, arranque sin servidor, controles,
  gesto de ajustes, elección de playlist, salvapantallas) como del panel (login, cambio de contraseña, usuarios, grupos,
  biblioteca con categorías y selección en lote, playlists con vista previa, compartir, un usuario normal viendo solo lo
  suyo, móvil, sesión caducada). El instalador se probó instalando, entrando al panel instalado, usando
  `reelstore` (status, config, backup, restore, doctor, token), actualizando con `upgrade` y volviendo con `rollback`, y
  comprobando que una actualización que falla deja el código y los datos como estaban. Las transmisiones se probaron con ffmpeg real:
  fuentes RTMP, SRT y HLS convertidas por el servidor (los segmentos resultantes se decodifican), una HLS directa y una RTMP
  reproducidas en un navegador, una cámara caída saltada sin frenar el bucle, y el salvapantallas cuando es lo único que hay. La transmisión prioritaria se probó con servidor, ffmpeg y navegador reales: toma
  la pantalla, la devuelve, «solo en vivo» según la señal de la fuente, caída que vuelve a la playlist, y una pantalla que la rechaza.
- **No verificado**: los overlays y las animaciones solo se probaron en Chromium (con capturas de pantalla y con el servidor real); no se han visto en OBS, Camerafi Live, Prism Live ni Switcher Studio, ni en un iPhone; las animaciones se probaron con medidas y capturas, no con una transmisión real. Las transmisiones en un Android real (en navegador sí; el reproductor del WebView usa hls.js, que necesita
  MSE, presente en el WebView de Chrome) ni con cámaras reales concretas (los códecs de cada marca pueden dar sorpresas, por eso
  existe «Recodificar»); el APK en un dispositivo real, y en particular el **inicio automático y el permiso de superposición**
  (el código Java solo lo compila GitHub Actions; no se probó reiniciando un equipo); y el instalador bajo systemd (se probó en
  un entorno sin systemd, donde se instala pero no crea el servicio).
- Limitaciones conocidas: el almacenamiento local usa la Cache API del WebView (suficiente para decenas de videos; para
  bibliotecas muy grandes convendría pasar a archivos nativos); no hay recuperación de contraseña por correo (se restablece con
  `reelstore-admin passwd` en el servidor); las categorías son personales (no se comparten); compartir es por grupos, no por
  usuario suelto; el panel sirve por HTTP simple, así que conviene usarlo dentro de la red local o detrás de un proxy HTTPS.
