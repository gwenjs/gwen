//! Physics state linked to one engine, without the JavaScript surface.
//!
//! Each link owns the state of one physics area. It names no JavaScript type, so Rust
//! code and tests can use it directly.

#[cfg(feature = "physics2d")]
mod physics2d;

#[cfg(feature = "physics2d")]
pub use physics2d::Physics2DLink;
