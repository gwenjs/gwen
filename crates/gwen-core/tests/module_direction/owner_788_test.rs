//! Known exceptions that issue #788 removes. Data only: edit this list and nothing else.

use super::{DirectionException, Rule};

pub const ENTRIES: &[DirectionException] = &[
    DirectionException::exception(Rule::SurfaceRef, "physics3d/pathfinding.rs", 3, "#788"),
    DirectionException::exception(Rule::SurfaceRef, "physics3d/world.rs", 1, "#788"),
    DirectionException::exception(Rule::SurfaceRef, "shared_buffer.rs", 1, "#788"),
];
