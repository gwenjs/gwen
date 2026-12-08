//! JS error conversion of the engine errors. Only the export surface names JS types.

use crate::ecs::error::CoreError;
#[cfg(feature = "physics2d")]
use crate::physics2d::Physics2DError;
#[cfg(feature = "physics3d")]
use crate::physics3d::Physics3DError;

impl From<CoreError> for wasm_bindgen::JsValue {
    fn from(err: CoreError) -> Self {
        let js_error = js_sys::Error::new(&err.to_string());
        let _ = js_sys::Reflect::set(
            &js_error,
            &wasm_bindgen::JsValue::from_str("code"),
            &wasm_bindgen::JsValue::from_str(err.code()),
        );
        wasm_bindgen::JsValue::from(js_error)
    }
}

#[cfg(feature = "physics2d")]
impl From<Physics2DError> for wasm_bindgen::JsValue {
    fn from(err: Physics2DError) -> Self {
        let js_error = js_sys::Error::new(&err.to_string());
        let _ = js_sys::Reflect::set(
            &js_error,
            &wasm_bindgen::JsValue::from_str("code"),
            &wasm_bindgen::JsValue::from_str(err.code()),
        );
        wasm_bindgen::JsValue::from(js_error)
    }
}

#[cfg(feature = "physics3d")]
impl From<Physics3DError> for wasm_bindgen::JsValue {
    fn from(err: Physics3DError) -> Self {
        let js_error = js_sys::Error::new(&err.to_string());
        let _ = js_sys::Reflect::set(
            &js_error,
            &wasm_bindgen::JsValue::from_str("code"),
            &wasm_bindgen::JsValue::from_str(err.code()),
        );
        wasm_bindgen::JsValue::from(js_error)
    }
}
