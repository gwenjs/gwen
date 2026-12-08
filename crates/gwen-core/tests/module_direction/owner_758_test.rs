//! Known exceptions that issue #758 removes. Data only: edit this list and nothing else.

use super::{DirectionException, Rule};

pub const ENTRIES: &[DirectionException] = &[
    DirectionException::exception(Rule::SurfaceRef, "bulk_ops.rs", 3, "#758"),
    DirectionException::exception(Rule::SurfaceRef, "bulk_ops_physics2d.rs", 2, "#758"),
    DirectionException::exception(Rule::SurfaceRef, "physics_common/bulk.rs", 1, "#758"),
];
