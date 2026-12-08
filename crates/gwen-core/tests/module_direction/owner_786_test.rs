//! Known exceptions that issue #786 removes. Data only: edit this list and nothing else.

use super::{DirectionException, Rule};

pub const ENTRIES: &[DirectionException] = &[
    DirectionException::exception(Rule::JsName, "ecs/error.rs", 6, "#786"),
    DirectionException::exception(Rule::JsName, "physics2d/error.rs", 6, "#786"),
    DirectionException::exception(Rule::JsName, "physics3d/error.rs", 6, "#786"),
    DirectionException::exception(Rule::JsName, "lib.rs", 1, "#786"),
];
