//! Known exceptions that issue #787 removes. Data only: edit this list and nothing else.

use super::{DirectionException, Rule};

pub const ENTRIES: &[DirectionException] = &[DirectionException::exception(
    Rule::JsName,
    "physics3d/world.rs",
    1,
    "#787",
)];
