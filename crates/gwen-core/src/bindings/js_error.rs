//! JS error conversion of the engine errors. Only the export surface names JS types.

use crate::ecs::error::CoreError;
#[cfg(feature = "physics2d")]
use crate::physics2d::Physics2DError;
#[cfg(feature = "physics3d")]
use crate::physics3d::Physics3DError;

#[wasm_bindgen::prelude::wasm_bindgen]
extern "C" {
    /// A JS `Error` that carries the stable engine error `code`.
    #[wasm_bindgen(extends = js_sys::Error, js_name = Error)]
    type CodedError;

    #[wasm_bindgen(constructor, js_class = "Error")]
    fn new(message: &str) -> CodedError;

    #[wasm_bindgen(method, setter, structural)]
    fn set_code(this: &CodedError, code: &str);
}

/// Builds the JS `Error` with its `message` and its `code`.
fn coded_error(message: &str, code: &str) -> wasm_bindgen::JsValue {
    let error = CodedError::new(message);
    error.set_code(code);
    wasm_bindgen::JsValue::from(error)
}

impl From<CoreError> for wasm_bindgen::JsValue {
    fn from(err: CoreError) -> Self {
        coded_error(&err.to_string(), err.code())
    }
}

#[cfg(feature = "physics2d")]
impl From<Physics2DError> for wasm_bindgen::JsValue {
    fn from(err: Physics2DError) -> Self {
        coded_error(&err.to_string(), err.code())
    }
}

#[cfg(feature = "physics3d")]
impl From<Physics3DError> for wasm_bindgen::JsValue {
    fn from(err: Physics3DError) -> Self {
        coded_error(&err.to_string(), err.code())
    }
}
