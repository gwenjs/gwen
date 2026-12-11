use wasm_bindgen::prelude::*;

// ─── build-tools exports ──────────────────────────────────────────────────────

#[wasm_bindgen]
pub fn build_bvh_buffer(vertices_flat: &[f32], indices_flat: &[u32]) -> Result<Vec<u8>, String> {
    crate::build_tools::build_bvh_buffer(vertices_flat, indices_flat)
}

#[wasm_bindgen]
pub fn build_bvh_from_glb(glb_bytes: &[u8], mesh_name: Option<String>) -> Result<Vec<u8>, String> {
    crate::build_tools::build_bvh_from_glb(glb_bytes, mesh_name.as_deref())
}
