//! The shipped `gwen_core` WASM: a `cdylib`-only link of `gwen-core`, so that cargo applies LTO.

pub use gwen_core::*;
