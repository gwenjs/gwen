//! Bulk copies for physics2d.
//!
//! [`EngineCore`] validates lengths from the registered row width and returns
//! [`CoreError::BufferLengthMismatch`]. `STRIDE` is the documented per-entity
//! width (12 for a transform, 8 for an impulse) used by
//! [`rows_bytes`]. `STRIDE` is not checked by `sync_from_rapier`,
//! `sync_to_rapier`, or `apply_impulse` (the engine checks the registered
//! row width); only `rows_bytes` reads it.

#[cfg(doc)]
use crate::ecs::error::CoreError;
#[cfg(doc)]
use crate::engine::EngineCore;

/// Byte size of `rows` entities, to size caller buffers.
pub const fn rows_bytes<const STRIDE: usize>(rows: usize) -> usize {
    rows.saturating_mul(STRIDE)
}
