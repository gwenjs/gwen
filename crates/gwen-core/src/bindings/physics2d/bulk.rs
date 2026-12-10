use super::super::{CoreError, Engine};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
impl Engine {
    // ─── Bulk physics 2D API (Tier 2) ─────────────────────────────────────────

    /// Bulk-sync Rapier physics2D → ECS transforms.
    ///
    /// One WASM boundary crossing per frame instead of N per-entity crossings.
    /// Only available when compiled with `features = ["physics2d"]`.
    ///
    /// See [`crate::link::physics2d_bulk_sync_from_rapier`] for details.
    ///
    /// # Errors
    /// Propagates [`CoreError`] from that function. A length mismatch writes nothing.
    #[wasm_bindgen]
    pub fn physics2d_bulk_sync_from_rapier(
        &mut self,
        transform_type_id: u32,
        out_slots: &mut [u32],
        out_gens: &mut [u32],
        out_buf: &mut [u8],
    ) -> Result<Vec<u32>, CoreError> {
        let (count, bytes) = crate::link::physics2d_bulk_sync_from_rapier(
            &mut self.core,
            transform_type_id,
            out_slots,
            out_gens,
            out_buf,
        )?;
        Ok(vec![count, bytes])
    }

    /// Bulk-sync ECS transforms → Rapier physics2D.
    ///
    /// One WASM boundary crossing per frame.
    /// Only available when compiled with `features = ["physics2d"]`.
    ///
    /// See [`crate::link::physics2d_bulk_sync_to_rapier`] for details.
    ///
    /// # Errors
    /// Propagates [`CoreError`] from that function. A length mismatch writes nothing.
    #[wasm_bindgen]
    pub fn physics2d_bulk_sync_to_rapier(
        &mut self,
        slots: &[u32],
        gens: &[u32],
        transform_type_id: u32,
        data: &[u8],
    ) -> Result<(), CoreError> {
        crate::link::physics2d_bulk_sync_to_rapier(
            &mut self.core,
            slots,
            gens,
            transform_type_id,
            data,
        )
    }

    /// Bulk-apply impulses to physics2D entities.
    ///
    /// One WASM boundary crossing per frame.
    /// Only available when compiled with `features = ["physics2d"]`.
    ///
    /// See [`crate::link::physics2d_bulk_apply_impulse`] for details.
    ///
    /// # Errors
    /// Propagates [`CoreError`] from that function. A length mismatch writes nothing.
    #[wasm_bindgen]
    pub fn physics2d_bulk_apply_impulse(
        &mut self,
        slots: &[u32],
        gens: &[u32],
        rigidbody_type_id: u32,
        impulse_data: &[u8],
    ) -> Result<(), CoreError> {
        crate::link::physics2d_bulk_apply_impulse(
            &mut self.core,
            slots,
            gens,
            rigidbody_type_id,
            impulse_data,
        )
    }
}
