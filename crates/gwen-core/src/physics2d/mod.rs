//! Physics 2D module — Rapier2D integration.
//!
//! **Enabled by:** `physics2d` feature flag.
//! **Mutually exclusive with:** `physics3d`.
//!
//! This module is only compiled when `--features physics2d` is passed to
//! `wasm-pack build`. It is **not** available in the light variant or the
//! physics3d variant.
//!
//! This module is only active when the `physics2d` feature is enabled.

pub mod components;
pub mod error;
pub mod events;
pub mod pathfinding;
pub mod pose;
pub mod world;

/// The 2D build buffer. A build writes each raw body handle back in its `BODY_SLOT` word:
/// write it again to reuse.
pub use crate::physics_common::body_record;
pub use components::*;
pub use error::{BodyRecordReject, InvalidColliderReason, PathRequestReject, Physics2DError};
pub use events::*;
pub use pathfinding::*;
pub use world::*;
