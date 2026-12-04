# ReelStore para escritorio (Windows y Linux)

El reproductor de ReelStore para un PC: abre en una ventana normal (o a pantalla completa, si lo eliges en los ajustes), guarda su propia copia del contenido y lo reproduce en bucle
con las mismas reglas que la app de Android (nunca espera a la red, transiciones suaves, el servidor decide qué se ve, transmisión
prioritaria, PIN para los ajustes). Está hecho en Rust con **libmpv** (vídeo y transmisiones, con decodificación por hardware) y
**egui** (ajustes), con la misma identidad visual que el panel y las apps.

> Estado: probado en Linux con una pantalla virtual (Xvfb) contra el servidor real. **Windows se compila en CI pero no se ha
> probado en un equipo real**, ni tampoco en una pantalla física, ni la decodificación por hardware ni el inicio automático.

## Qué necesita

- **libmpv** instalado: en Windows va junto al programa (`libmpv-2.dll`, ya viene en el `.zip` de las versiones); en Linux
  `sudo apt install libmpv2` (Debian/Ubuntu) o el paquete equivalente. Si falta, el programa abre igual, muestra imágenes y avisa
  en pantalla que no puede reproducir vídeos.
- OpenGL 3.1 o superior (cualquier tarjeta de los últimos 10 años; en máquinas virtuales sin aceleración también funciona, más lento).
- Un servidor ReelStore al que llegue por la red.

## Instalar en Linux

El `.tar.gz` trae el programa (`reelstore-player`), los iconos y la entrada del menú de aplicaciones. Para instalarlo para tu usuario
(no pide permisos de administrador):

```bash
tar xzf reelstore-desktop-linux-x86_64.tar.gz
cd reelstore-desktop
./install.sh
```

Después aparece **ReelStore** en el menú de aplicaciones, con su logo, y puedes anclarlo al panel o al dock. `./install.sh --uninstall`
lo quita (tus ajustes y el contenido descargado se conservan). Para instalarlo para todos los usuarios: `sudo ./install.sh --prefix /usr/local`.
Funciona en X11 y en Wayland; el nombre de la aplicación (`net.reelstore.player`) es lo que el escritorio usa para unir la ventana con su icono.
Si falta libmpv, el instalador lo avisa y dice qué paquete instalar.

## Primer arranque

1. Abre el programa. Sin servidor configurado muestra el salvapantallas con «Sin servidor configurado».
2. Abre los **ajustes**: cinco clics en la esquina superior derecha de la pantalla, o la tecla **F10**.
3. En **Conexión** escribe la dirección del servidor (por ejemplo `192.168.1.10:8080`) y pulsa **Vincular con el panel**:
   aparece un código de 6 dígitos. En el panel, **Pantallas → Vincular pantalla**, escribe el código y elige las playlists.
   El token llega solo; no hay que copiarlo.
4. En **Dispositivo** activa **Iniciar al encender el equipo** si es una pantalla dedicada.
5. En **Seguridad** pon un **PIN** (4 a 8 dígitos): los ajustes y el cierre de la aplicación lo piden.

Los cambios no se aplican hasta **Guardar cambios**; **Descartar** los deshace.

## Teclas

| Tecla | Qué hace |
|---|---|
| F10 (o 5 clics en la esquina superior derecha) | Abre los ajustes (con PIN, si lo hay) |
| F11 | Alterna entre pantalla completa y ventana normal, solo por esta vez (cómo arranca se elige en Ajustes → Dispositivo → **Iniciar en pantalla completa**) |
| Puntero en el borde superior (a pantalla completa) | Aparecen arriba a la izquierda los botones: salir de pantalla completa, minimizar y cerrar (el cierre pide el PIN si hay uno) |
| Ctrl+Q, Alt+F4 | Cierra la aplicación (con PIN, si lo hay) |
| Clic en la pantalla | Muestra anterior / pausa / siguiente, si **Mostrar controles** está activo |

## Pantalla dedicada (kiosko)

La aplicación no puede impedir que el sistema operativo salga de ella; para una pantalla pública combina:

- **Windows**: una cuenta de usuario solo para la pantalla con inicio de sesión automático, y *Acceso asignado* (modo quiosco)
  o la app en el arranque de esa cuenta. El interruptor **Iniciar al encender el equipo** escribe la clave `Run` del usuario.
- **Linux**: un usuario con inicio de sesión automático y un entorno mínimo (por ejemplo un gestor de sesión que abra solo la app).
  El interruptor crea `~/.config/autostart/net.reelstore.player.desktop`.
- Un PIN, para que cerrar o cambiar los ajustes no esté al alcance de cualquiera.

Los ajustes se guardan en la carpeta de configuración del usuario (`~/.config/ReelStore` en Linux, `%APPDATA%\reelstore\ReelStore`
en Windows) y el contenido descargado en la de datos.

## Si algo no se ve

- Pantalla negra con vídeos: arranca desde una terminal con `REELSTORE_MPV_LOG=1` para ver los mensajes de libmpv, y prueba en
  **Dispositivo → Decodificación de video → Procesador** (se aplica al reiniciar).
- `REELSTORE_DEBUG=1` imprime cada segundo el estado de la sincronización y de las dos capas.

## Para quien lo desarrolla

```bash
cd desktop
cargo test                      # lógica, sincronización contra el servidor real (necesita node), libmpv si está
cargo build                     # compila el reproductor
node e2e/display.e2e.cjs        # el reproductor en una pantalla virtual: dibujo, orientación, transición, push, PIN
cargo build --release           # binario optimizado en target/release/reelstore-desktop
```

La prueba de pantalla necesita `Xvfb`, `ffmpeg` y `libmpv`; para el teclado y el ratón usa `xdotool` o, si no está,
`pip install python-xlib`. Opciones de línea de comandos (para pruebas): `--server`, `--token`, `--window 1280x720`,
`--hwdec no`, `--data-dir`, `--settings`, `--open-settings`.

La lógica pura (`src/core`) es la misma que la de `app/src/core` (TypeScript) y `native/.../core` (Kotlin): los tres leen los
casos de `contract/`. **Se cambian juntos.**
