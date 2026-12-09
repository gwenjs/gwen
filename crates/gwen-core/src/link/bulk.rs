//! The bulk copies shared by the physics variants.

pub use crate::physics_common::bulk::*;

/// Reads component rows through [`EngineCore::query_read_bulk`].
///
/// # Errors
/// Returns the [`CoreError`] from that call.
pub fn sync_from_rapier<const STRIDE: usize>(
    engine: &mut crate::engine::EngineCore,
    component_type_id: u32,
    out_slots: &mut [u32],
    out_gens: &mut [u32],
    out_buf: &mut [u8],
) -> Result<(u32, u32), crate::ecs::error::CoreError> {
    let result = engine.query_read_bulk(
        &[component_type_id],
        component_type_id,
        out_slots,
        out_gens,
        out_buf,
    )?;
    let count = result.first().map_or(0, |value| *value);
    let bytes = result.get(1).map_or(0, |value| *value);
    Ok((count, bytes))
}

/// Writes component rows through [`EngineCore::set_components_bulk`].
///
/// # Errors
/// Returns the [`CoreError`] from that call.
pub fn sync_to_rapier<const STRIDE: usize>(
    engine: &mut crate::engine::EngineCore,
    slots: &[u32],
    gens: &[u32],
    component_type_id: u32,
    data: &[u8],
) -> Result<(), crate::ecs::error::CoreError> {
    engine.set_components_bulk(slots, gens, component_type_id, data)
}

/// Writes impulse rows through [`EngineCore::set_components_bulk`].
///
/// # Errors
/// Returns the [`CoreError`] from that call.
pub fn apply_impulse<const STRIDE: usize>(
    engine: &mut crate::engine::EngineCore,
    slots: &[u32],
    gens: &[u32],
    component_type_id: u32,
    impulse_data: &[u8],
) -> Result<(), crate::ecs::error::CoreError> {
    engine.set_components_bulk(slots, gens, component_type_id, impulse_data)
}
