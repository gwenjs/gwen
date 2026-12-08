//! The debug warning of the 3D physics: the only place of physics that names the browser console.

/// Log a debug warning message to the browser console.
/// Active only in debug builds AND in WASM context; zero cost in release or native tests.
#[cfg(all(debug_assertions, target_arch = "wasm32"))]
macro_rules! debug_warn {
    ($($arg:tt)*) => {{
        let msg = format!("[gwen-physics3d] {}", format!($($arg)*));
        web_sys::console::warn_1(&wasm_bindgen::JsValue::from_str(&msg));
    }};
}

/// Disabled in release builds or non-WASM contexts — compiles to nothing.
#[cfg(not(all(debug_assertions, target_arch = "wasm32")))]
macro_rules! debug_warn {
    ($($arg:tt)*) => {};
}
