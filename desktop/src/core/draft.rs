//! Settings are a draft: nothing is applied until "Guardar cambios", "Descartar" restores, a dot marks the sections with changes
//! (mirrors `app/src/core/draft.ts` and `SettingsDraft.kt`). The draft IS a [`Settings`] value; this says what differs.
use crate::settings::Settings;

/// The settings screen's sections, in the order they are shown.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Section {
    Estado,
    Conexion,
    Contenido,
    Reproduccion,
    Dispositivo,
    Seguridad,
}

pub const SECTIONS: [Section; 6] = [Section::Estado, Section::Conexion, Section::Contenido, Section::Reproduccion, Section::Dispositivo, Section::Seguridad];

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DraftKey {
    ServerUrl,
    Token,
    Orientation,
    CarouselIds,
    AcceptPriority,
    PollSeconds,
    ShowControls,
    Sound,
    ShowDots,
    TransitionMode,
    TransitionMs,
    ImageSeconds,
    Autostart,
    Fullscreen,
    Hwdec,
    Pin,
}

impl DraftKey {
    pub fn section(self) -> Section {
        use DraftKey::*;
        match self {
            ServerUrl | Token => Section::Conexion,
            Orientation | CarouselIds | AcceptPriority | PollSeconds => Section::Contenido,
            ShowControls | Sound | ShowDots | TransitionMode | TransitionMs | ImageSeconds => Section::Reproduccion,
            Autostart | Fullscreen | Hwdec => Section::Dispositivo,
            Pin => Section::Seguridad,
        }
    }
}

/// The settings whose draft value differs from the saved one.
pub fn changed_keys(saved: &Settings, draft: &Settings) -> Vec<DraftKey> {
    use DraftKey::*;
    let mut ids_a = saved.carousel_ids.clone();
    let mut ids_b = draft.carousel_ids.clone();
    ids_a.sort();
    ids_b.sort();
    let checks = [
        (saved.server_url != draft.server_url, ServerUrl),
        (saved.token != draft.token, Token),
        (saved.orientation != draft.orientation, Orientation),
        (ids_a != ids_b, CarouselIds),
        (saved.accept_priority != draft.accept_priority, AcceptPriority),
        (saved.poll_seconds != draft.poll_seconds, PollSeconds),
        (saved.show_controls != draft.show_controls, ShowControls),
        (saved.sound != draft.sound, Sound),
        (saved.show_dots != draft.show_dots, ShowDots),
        (saved.transition_mode != draft.transition_mode, TransitionMode),
        (saved.transition_ms != draft.transition_ms, TransitionMs),
        (saved.image_seconds != draft.image_seconds, ImageSeconds),
        (saved.autostart != draft.autostart, Autostart),
        (saved.fullscreen != draft.fullscreen, Fullscreen),
        (saved.hwdec != draft.hwdec, Hwdec),
        (saved.pin != draft.pin, Pin),
    ];
    checks.into_iter().filter(|(changed, _)| *changed).map(|(_, k)| k).collect()
}

pub fn changed_sections(keys: &[DraftKey]) -> Vec<Section> {
    let mut out: Vec<Section> = Vec::new();
    for k in keys {
        if !out.contains(&k.section()) {
            out.push(k.section());
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn base() -> Settings {
        Settings { server_url: "http://h:8080".into(), token: "t".into(), carousel_ids: vec!["a".into(), "b".into()], ..Settings::default() }
    }

    #[test]
    fn nothing_changed() {
        let b = base();
        assert!(changed_keys(&b, &Settings { carousel_ids: vec!["b".into(), "a".into()], ..b.clone() }).is_empty());
    }

    #[test]
    fn lists_what_changed() {
        let b = base();
        let keys = changed_keys(&b, &Settings { server_url: "http://x".into(), carousel_ids: vec!["a".into()], sound: true, ..b.clone() });
        assert_eq!(keys, vec![DraftKey::ServerUrl, DraftKey::CarouselIds, DraftKey::Sound]);
    }

    #[test]
    fn groups_by_section() {
        let sections = changed_sections(&[DraftKey::ServerUrl, DraftKey::Sound, DraftKey::ShowDots, DraftKey::Pin]);
        assert_eq!(sections, vec![Section::Conexion, Section::Reproduccion, Section::Seguridad]);
    }

    #[test]
    fn every_key_belongs_to_the_section_where_the_person_finds_it() {
        assert_eq!(DraftKey::Hwdec.section(), Section::Dispositivo);
        assert_eq!(DraftKey::Autostart.section(), Section::Dispositivo);
        assert_eq!(DraftKey::PollSeconds.section(), Section::Contenido);
    }
}
