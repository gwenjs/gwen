//! Physics state linked to one engine, without the JavaScript surface.
//!
//! Each link owns the state of one physics area. It names no JavaScript type, so Rust
//! code and tests can use it directly.

#[cfg(any(feature = "physics2d", feature = "physics3d"))]
mod bulk;

#[cfg(any(feature = "physics2d", feature = "physics3d"))]
pub use bulk::{apply_impulse, rows_bytes, sync_from_rapier, sync_to_rapier};

#[cfg(feature = "physics2d")]
mod bulk_ops_physics2d;

#[cfg(feature = "physics2d")]
pub use bulk_ops_physics2d::{
    physics2d_bulk_apply_impulse, physics2d_bulk_sync_from_rapier, physics2d_bulk_sync_to_rapier,
};

#[cfg(feature = "physics2d")]
mod physics2d;

#[cfg(feature = "physics2d")]
pub use physics2d::Physics2DLink;

#[cfg(feature = "physics3d")]
mod physics3d;

#[cfg(feature = "physics3d")]
pub use physics3d::Physics3DLink;
