// egui 0.38 deprecates `Id::new` in favour of salts that do not fit fixed dialog names; the old call is exactly what is needed here.
#![allow(deprecated)]

pub mod theme;
pub mod widgets;
pub mod pin_dialog;
pub mod settings;
pub mod icons;
