//! Entries for issue #787. Data only: edit this list and nothing else.

use super::{DirectionException, Kind, Rule};

pub const ENTRIES: &[DirectionException] = &[DirectionException {
    kind: Kind::Allowed,
    ..DirectionException::exception(Rule::JsName, "physics3d/debug_warn.rs", 0, "")
}];
