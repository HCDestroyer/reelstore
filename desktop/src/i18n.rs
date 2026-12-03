//! Every string the person reads, in Spanish (code and comments are in English). Same words as the Android apps.
use crate::player::director::SaverMessage;

pub const APP_NAME: &str = "ReelStore";
pub const PREVIOUS: &str = "Anterior";
pub const NEXT: &str = "Siguiente";
pub const PAUSE: &str = "Pausar";
pub const PLAY: &str = "Reanudar";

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
