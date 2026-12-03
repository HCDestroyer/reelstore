//! Every string the person reads, in Spanish (code and comments are in English). Same words as the Android apps.
use crate::player::director::SaverMessage;

pub const APP_NAME: &str = "ReelStore";
pub const PREVIOUS: &str = "Anterior";
pub const NEXT: &str = "Siguiente";
pub const PAUSE: &str = "Pausar";
pub const PLAY: &str = "Reanudar";
pub const WINDOW_LEAVE_FULLSCREEN: &str = "Salir de pantalla completa (F11)";
pub const FULLSCREEN_ENTER: &str = "Pantalla completa (F11)";
pub const PIN_BACKSPACE: &str = "Borrar el último dígito";
pub const SECRET_SHOW: &str = "Mostrar";
pub const SECRET_HIDE: &str = "Ocultar";
pub const COPY: &str = "Copiar";
pub const WINDOW_MINIMIZE: &str = "Minimizar";
pub const WINDOW_CLOSE: &str = "Cerrar";

pub fn saver(message: &SaverMessage) -> String {
    match message {
        SaverMessage::NoServer => "Sin servidor configurado".into(),
        SaverMessage::Downloading { done, total } => format!("Descargando {done} de {total}"),
        SaverMessage::Offline => "Sin conexión con el servidor".into(),
        SaverMessage::Empty => "El servidor no tiene carruseles activos para esta pantalla".into(),
        SaverMessage::Waiting => "Esperando contenido".into(),
    }
}

pub fn video_unavailable(why: &str) -> String {
    format!("No se pueden reproducir vídeos: {why}")
}

// ---- settings
use crate::core::draft::Section;

pub fn section_label(s: Section) -> &'static str {
    match s {
        Section::Estado => "Estado",
        Section::Conexion => "Conexión",
        Section::Contenido => "Contenido",
        Section::Reproduccion => "Reproducción",
        Section::Dispositivo => "Dispositivo",
        Section::Seguridad => "Seguridad",
    }
}

pub fn section_help(s: Section) -> &'static str {
    match s {
        Section::Estado => "Cómo va la sincronización de esta pantalla.",
        Section::Conexion => "A qué servidor se conecta y con qué token.",
        Section::Contenido => "Qué se reproduce: formato, playlists y transmisiones prioritarias.",
        Section::Reproduccion => "Cómo se ve y se oye la reproducción.",
        Section::Dispositivo => "Comportamiento del equipo al encender.",
        Section::Seguridad => "Quién puede abrir los ajustes y acciones que borran datos.",
    }
}

pub const SETTINGS_TITLE: &str = "Ajustes";
pub const BACK_TO_PLAYER: &str = "Volver al reproductor";
pub const CANCEL: &str = "Cancelar";
pub const DISCARD: &str = "Descartar";
pub const SAVE_CHANGES: &str = "Guardar cambios";
pub const SAVED: &str = "Cambios guardados";
pub const UNSAVED_HELP: &str = "Se aplican al guardar";
pub const LEAVE_TITLE: &str = "Hay cambios sin guardar";
pub const LEAVE_BODY: &str = "Si vuelves ahora se perderán. ¿Qué quieres hacer?";
pub const LEAVE_STAY: &str = "Seguir editando";
pub const LEAVE_DISCARD: &str = "Salir sin guardar";
pub const LEAVE_SAVE: &str = "Guardar y salir";

pub fn unsaved(n: usize) -> String {
    if n == 1 { "1 cambio sin guardar".into() } else { format!("{n} cambios sin guardar") }
}

// estado
pub const SYNC: &str = "Sincronización";
pub const SYNC_IDLE: &str = "Sin sincronizar";
pub const SYNC_SYNCING: &str = "Sincronizando";
pub const SYNC_ONLINE: &str = "Al día";
pub const SYNC_OFFLINE: &str = "Sin conexión";
pub const LIVE_NOTICES: &str = "Avisos en vivo (WebSocket)";
pub const CONNECTED: &str = "Conectado";
pub const DISCONNECTED: &str = "Desconectado";
pub const LAST_SYNC: &str = "Última sincronización";
pub const NEVER: &str = "Nunca";
pub const STORED: &str = "Contenido guardado";
pub const SYNC_NOW: &str = "Sincronizar ahora";
pub const PRIORITY_STREAM: &str = "Transmisión prioritaria";

pub fn ago(seconds: u64) -> String {
    match seconds {
        0..=4 => "Ahora mismo".into(),
        5..=59 => format!("Hace {seconds} segundos"),
        60..=3599 => format!("Hace {} min", seconds / 60),
        _ => format!("Hace {} h", seconds / 3600),
    }
}

pub fn stored_value(files: usize, bytes: u64) -> String {
    format!("{files} archivo(s), {}", size(bytes))
}

pub fn size(bytes: u64) -> String {
    const UNITS: [&str; 4] = ["B", "KB", "MB", "GB"];
    let mut value = bytes as f64;
    let mut unit = 0;
    while value >= 1024.0 && unit < UNITS.len() - 1 {
        value /= 1024.0;
        unit += 1;
    }
    if unit == 0 { format!("{bytes} B") } else { format!("{value:.0} {}", UNITS[unit]) }
}

pub fn next_try(seconds: u64) -> String {
    format!("en {seconds} s")
}

// conexión
pub const SERVER_URL: &str = "Dirección del servidor";
pub const SERVER_URL_HELP: &str = "Por ejemplo 192.168.1.10:8080";
pub const SERVER_URL_INVALID: &str = "Escribe una dirección válida, por ejemplo 192.168.1.10:8080";
pub const TOKEN: &str = "Token del reproductor";
pub const PAIR_TITLE: &str = "Vincular con el panel";
pub const PAIR_HELP: &str = "Solo escribe la dirección del servidor. Esta pantalla muestra un código y lo confirmas en el panel; no hace falta escribir el token.";
pub const PAIR_DIALOG_TITLE: &str = "Vincula esta pantalla";
pub const PAIR_STEPS: &str = "En el panel abre «Pantallas» → «Vincular pantalla» y escribe este código.";
pub const PAIR_STARTING: &str = "Pidiendo un código…";
pub const PAIR_WAITING: &str = "Esperando que lo confirmes en el panel…";
pub const PAIR_NEED_SERVER: &str = "Primero escribe la dirección del servidor.";
pub const PAIR_UNSUPPORTED: &str = "Este servidor no admite vincular con código: actualízalo, o escribe el token a mano.";
pub const PAIR_TOO_MANY: &str = "Hay demasiadas pantallas esperando. Se reintenta solo.";

pub fn pair_error(why: &str) -> String {
    format!("No se pudo pedir el código: {why}. Se reintenta solo.")
}

pub const TEST_CONNECTION: &str = "Probar conexión";
pub const TESTING: &str = "Probando…";
pub const TEST_AUTH: &str = "El servidor rechazó el token.";

pub fn test_ok(carousels: usize, items: usize) -> String {
    format!("Conectado: {carousels} carruseles, {items} elementos.")
}

pub fn test_fail(why: &str) -> String {
    format!("No se pudo conectar: {why}")
}

// contenido
pub const ORIENTATION: &str = "Formato de esta pantalla";
pub const ORIENTATION_HELP: &str = "El servidor envía solo los carruseles pensados para este formato.";
pub const LANDSCAPE: &str = "Horizontal";
pub const PORTRAIT: &str = "Vertical";
pub const PLAYLIST: &str = "Playlist";
pub const PLAYLIST_ALL: &str = "Todas las del servidor para este formato";
pub const PLAYLIST_HELP: &str = "Elige qué playlists reproduce esta pantalla. Sin selección se reproducen todas las que el servidor tenga para este formato (o las asignadas al token).";
pub const CHOOSE_PLAYLISTS: &str = "Elegir playlists";
pub const PLAYLIST_LOADING: &str = "Cargando…";
pub const PLAYLIST_NONE: &str = "El servidor no tiene playlists activas para este formato.";

pub fn playlist_selected(n: usize) -> String {
    format!("{n} seleccionada(s)")
}

pub fn playlist_items(n: usize) -> String {
    format!("{n} elemento(s)")
}

pub const ACCEPT_PRIORITY: &str = "Aceptar transmisión prioritaria";
pub const ACCEPT_PRIORITY_HELP: &str = "Permite que el servidor tome la pantalla con una transmisión (en vivo o un aviso) por encima de la lista. Al terminar, la lista continúa.";
pub const POLL_SECONDS: &str = "Revisar el servidor cada (segundos)";
pub const POLL_HELP: &str = "Además del aviso inmediato por WebSocket.";

// reproducción
pub const SHOW_CONTROLS: &str = "Mostrar controles";
pub const SHOW_CONTROLS_HELP: &str = "Al hacer clic en la pantalla aparecen anterior, pausa y siguiente. Apagado: pantalla limpia, sin botones.";
pub const SOUND: &str = "Sonido en los videos";
pub const SOUND_HELP: &str = "Apagado: los videos se reproducen en silencio.";
pub const SHOW_DOTS: &str = "Mostrar puntos de posición";
pub const SHOW_DOTS_HELP: &str = "Puntos al pie de la pantalla que indican en qué elemento de la lista va.";
pub const TRANSITION: &str = "Transición entre elementos";
pub const TRANSITION_HELP: &str = "«Según el servidor» respeta lo configurado en cada carrusel; otra opción la impone a todos.";
pub const TRANSITION_MS: &str = "Duración de la transición (ms)";
pub const IMAGE_SECONDS: &str = "Segundos por imagen";
pub const IMAGE_SECONDS_HELP: &str = "Se usa si el servidor no indica duración.";
pub const TRANSITIONS: [(&str, &str); 5 + 1] = [("server", "Según el servidor"), ("none", "Sin transición"), ("fade", "Desvanecer"), ("slide-left", "Deslizar a la izquierda"), ("slide-up", "Deslizar hacia arriba"), ("zoom", "Zoom")];

// dispositivo
pub const AUTOSTART: &str = "Iniciar al encender el equipo";
pub const AUTOSTART_HELP: &str = "La app se abre sola cuando inicias sesión. Pensado para pantallas dedicadas: configura también el inicio de sesión automático del sistema.";
pub const FULLSCREEN: &str = "Iniciar en pantalla completa";
pub const FULLSCREEN_HELP: &str = "Al abrir la aplicación: sin bordes ni barra de título, como una pantalla de señalización. Apagado: una ventana normal que se puede mover, ajustar y maximizar. Con F11 se cambia en cualquier momento, sin guardarlo.";
pub const HWDEC: &str = "Decodificación de video";
pub const HWDEC_HELP: &str = "«Automática» usa el decodificador de la tarjeta gráfica cuando es seguro; «Procesador» funciona siempre. Se aplica al reiniciar la app.";
pub const HWDEC_OPTIONS: [(&str, &str); 3] = [("auto-safe", "Automática (recomendada)"), ("auto", "Automática (todas)"), ("no", "Procesador")];
pub const RESTART_NEEDED: &str = "Se aplica al reiniciar la app.";

// seguridad
pub const PIN_ON: &str = "Protegido con PIN";
pub const PIN_OFF: &str = "Sin PIN";
pub const PIN_OFF_HELP: &str = "Sin PIN: cualquiera que haga clic 5 veces en la esquina superior derecha puede abrir los ajustes.";
pub const PIN_SET: &str = "Poner un PIN";
pub const PIN_CHANGE: &str = "Cambiar PIN";
pub const PIN_REMOVE: &str = "Quitar PIN";
pub const PIN_TITLE: &str = "Ajustes protegidos";
pub const PIN_HELP: &str = "Introduce el PIN para abrir los ajustes.";
pub const PIN_OPEN: &str = "Abrir";
pub const PIN_NEW_TITLE: &str = "Nuevo PIN";
pub const PIN_NEW_HELP: &str = "Elige de 4 a 8 dígitos. Se aplica al guardar los cambios.";
pub const PIN_USE: &str = "Usar este PIN";
pub const PIN_HINT: &str = "De 4 a 8 dígitos";
pub const PIN_WRONG_LAST: &str = "PIN incorrecto. Te queda 1 intento.";
pub const PIN_OK: &str = "PIN correcto";

pub fn pin_wrong(tries: u32) -> String {
    format!("PIN incorrecto. Te quedan {tries} intentos.")
}

pub fn pin_locked(seconds: u64) -> String {
    format!("Demasiados intentos. Espera {seconds} s para volver a probar.")
}

pub const DANGER_TITLE: &str = "Zona de riesgo";
pub const DANGER_HELP: &str = "Estas acciones se aplican al momento y piden confirmación. No pasan por «Guardar cambios».";
pub const CLEAR_CONTENT: &str = "Borrar contenido guardado";
pub const CLEAR_CONTENT_HELP: &str = "Elimina los archivos descargados. La pantalla mostrará el salvapantallas hasta volver a descargarlos.";
pub const RESET_SETTINGS: &str = "Restablecer ajustes";
pub const RESET_SETTINGS_HELP: &str = "Vuelve a los valores de fábrica, incluida la dirección del servidor y el PIN. El contenido descargado se conserva.";
pub const RESET_CONFIRM: &str = "Se borrarán la dirección del servidor, el token, el PIN y el resto de ajustes. ¿Continuar?";
pub const QUIT_APP: &str = "Cerrar la aplicación";
pub const QUIT_APP_HELP: &str = "Cierra el reproductor. Con el inicio automático activado volverá a abrirse al iniciar sesión.";
pub const ABOUT: &str = "Acerca de";
pub const CONFIRM: &str = "Continuar";

pub fn clear_confirm(size_text: &str) -> String {
    format!("Se borrarán los archivos guardados en este equipo ({size_text}). Se volverán a descargar desde el servidor. ¿Continuar?")
}

pub fn about(version: &str) -> String {
    format!("ReelStore {version} (escritorio)")
}

pub fn number_invalid(min: u64, max: u64) -> String {
    format!("Escribe un número entre {min} y {max}.")
}
