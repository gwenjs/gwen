//! Bulk transfer methods of [`EngineCore`].

use super::EngineCore;
use crate::ecs::chunk_store::LAYOUT_REASON_UNREGISTERED_TYPE;
use crate::ecs::entity::EntityId;
use crate::ecs::error::{bulk_len_u32, CoreError};

impl EngineCore {
    /// Reads one component row per entity into `out_buf`, packed in `slots` order.
    ///
    /// A dead or stale entity, or one without the component, leaves its row
    /// zero and the next row stays aligned. A shorter `out_buf` stops the copy
    /// at the last whole row. No heap allocation.
    ///
    /// # Errors
    ///
    /// [`CoreError::BufferLengthMismatch`] with buffer `"gens"` when `gens`
    /// and `slots` differ in length. Nothing is written.
    ///
    /// # Returns
    /// The bytes written, always `<= out_buf.len()`. `Ok(0)` when `slots` or
    /// `out_buf` is empty.
    pub fn get_components_bulk(
        &self,
        slots: &[u32],
        gens: &[u32],
        component_type_id: u32,
        out_buf: &mut [u8],
    ) -> Result<u32, CoreError> {
        if slots.len() != gens.len() {
            return Err(CoreError::BufferLengthMismatch {
                buffer: "gens",
                expected: bulk_len_u32(slots.len()),
                actual: bulk_len_u32(gens.len()),
            });
        }

        let n = slots.len();
        if n == 0 || out_buf.is_empty() {
            return Ok(0);
        }

        let width = self
            .storage
            .layout(component_type_id)
            .map(|layout| usize::from(layout.row_bytes))
            .unwrap_or(0);
        let mut bytes_written: usize = 0;

        for i in 0..n {
            let slot = slots[i];
            let gen = gens[i];

            let copied = if width > 0
                && self
                    .entity_manager
                    .is_alive(EntityId::from_parts(slot, gen))
            {
                let dst_start = bytes_written;
                let dst_end = dst_start + width;
                if dst_end > out_buf.len() {
                    break;
                }
                match out_buf.get_mut(dst_start..dst_end) {
                    Some(dst) => self.storage.copy_row(slot, gen, component_type_id, dst)?,
                    None => false,
                }
            } else {
                false
            };

            if copied {
                bytes_written += width;
            } else if width > 0 {
                // Dead or missing: leave the caller-zeroed slot and advance
                // by the registered row width so the next row stays aligned.
                let Some(next) = bytes_written.checked_add(width) else {
                    break;
                };
                if next > out_buf.len() {
                    break;
                }
                bytes_written = next;
            }
        }

        Ok(bytes_written as u32)
    }

    /// Writes one component row per entity from `data`, packed in `slots` order.
    ///
    /// Dead or stale entities are skipped. `data` must be `slots.len() x row_bytes`.
    ///
    /// # Errors
    ///
    /// [`CoreError::BufferLengthMismatch`] with buffer `"gens"` when `gens`
    /// and `slots` differ in length, or with buffer `"data"` when `data` has
    /// the wrong length. [`CoreError::ComponentLayoutInvalid`] with reason 3
    /// when the type was never registered. No row changes in these cases.
    pub fn set_components_bulk(
        &mut self,
        slots: &[u32],
        gens: &[u32],
        component_type_id: u32,
        data: &[u8],
    ) -> Result<(), CoreError> {
        if slots.len() != gens.len() {
            return Err(CoreError::BufferLengthMismatch {
                buffer: "gens",
                expected: bulk_len_u32(slots.len()),
                actual: bulk_len_u32(gens.len()),
            });
        }

        let n = slots.len();
        if n == 0 {
            return Ok(());
        }

        let Some(layout) = self.storage.layout(component_type_id) else {
            return Err(CoreError::ComponentLayoutInvalid {
                type_id: component_type_id,
                reason: LAYOUT_REASON_UNREGISTERED_TYPE,
            });
        };
        let row_bytes = usize::from(layout.row_bytes);
        let Some(expected_len) = n.checked_mul(row_bytes) else {
            return Err(CoreError::BufferLengthMismatch {
                buffer: "data",
                expected: u32::MAX,
                actual: bulk_len_u32(data.len()),
            });
        };
        if data.len() != expected_len {
            return Err(CoreError::BufferLengthMismatch {
                buffer: "data",
                expected: bulk_len_u32(expected_len),
                actual: bulk_len_u32(data.len()),
            });
        }
        if row_bytes == 0 {
            for i in 0..n {
                let slot = slots[i];
                let gen = gens[i];
                if !self
                    .entity_manager
                    .is_alive(EntityId::from_parts(slot, gen))
                {
                    continue;
                }
                let _ = self.storage.add(slot, gen, component_type_id, &[])?;
            }
            return Ok(());
        }

        for i in 0..n {
            let slot = slots[i];
            let gen = gens[i];
            if !self
                .entity_manager
                .is_alive(EntityId::from_parts(slot, gen))
            {
                continue;
            }
            let src_start = i * row_bytes;
            let src_end = src_start + row_bytes;
            let Some(slice) = data.get(src_start..src_end) else {
                return Err(CoreError::BufferLengthMismatch {
                    buffer: "data",
                    expected: bulk_len_u32(expected_len),
                    actual: bulk_len_u32(data.len()),
                });
            };
            let _ = self.storage.add(slot, gen, component_type_id, slice)?;
        }
        Ok(())
    }
}
