//! Bulk transfer methods of [`EngineCore`].

use super::EngineCore;
use crate::ecs::chunk_store::LAYOUT_REASON_UNREGISTERED_TYPE;
use crate::ecs::entity::EntityId;
use crate::ecs::error::{bulk_len_u32, CoreError};
use crate::transform::{Transform, FLAG_HAS_TRANSFORM, TRANSFORM_STRIDE};
use crate::transform_math::Vec2;

/// Writes `value` as little-endian `f32` at `offset` of one transform slot.
fn write_f32(slot: &mut [u8; TRANSFORM_STRIDE], offset: usize, value: f32) {
    slot[offset..offset + 4].copy_from_slice(&value.to_le_bytes());
}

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

    /// Query entities that have ALL given component types and bulk-read one component type.
    ///
    /// The match set is the awake rows of the chunk store. One call selects
    /// the rows and packs one component type into `out_buf`.
    ///
    /// # Arguments
    /// * `component_type_ids` – Entity must possess ALL of these component type IDs.
    ///   An empty slice returns `Ok(vec![0, 0])` when `out_slots` and `out_gens`
    ///   have the same length, and writes nothing. A length mismatch is an
    ///   error even when the type list is empty.
    /// * `read_type_id`       – The component type whose bytes are packed into `out_buf`.
    /// * `out_slots`          – Caller-provided buffer. Same length as `out_gens`.
    ///   Filled with matching entity slot indices on return.
    /// * `out_gens`           – Caller-provided buffer (same length as `out_slots`).
    ///   Filled with matching entity generation counters on return.
    /// * `out_buf`            – Caller-provided buffer for packed component data.
    ///
    /// # Errors
    ///
    /// Returns [`CoreError::BufferLengthMismatch`] before the empty-type
    /// shortcut when `out_gens` differs in length from `out_slots`.
    /// Nothing is written.
    /// The buffer name is `"gens"`, `expected` is the `out_slots` length, and
    /// `actual` is the `out_gens` length.
    ///
    /// # Returns
    /// `Ok` of a two-element `Vec<u32>` `[entity_count, bytes_written]`.  After the call,
    /// `out_slots[0..entity_count]` and `out_gens[0..entity_count]` identify the matched
    /// entities, and `out_buf[0..bytes_written]` contains their packed component data.
    ///
    /// When the two output slices have the same length, `entity_count` is
    /// `min(matches, out_slots.len())`. A shorter equal-length pair truncates
    /// the result. A shorter `out_buf` stops the component copy. There is no
    /// fixed 10_000 cap.
    pub fn query_read_bulk(
        &mut self,
        component_type_ids: &[u32],
        read_type_id: u32,
        out_slots: &mut [u32],
        out_gens: &mut [u32],
        out_buf: &mut [u8],
    ) -> Result<Vec<u32>, CoreError> {
        if out_slots.len() != out_gens.len() {
            return Err(CoreError::BufferLengthMismatch {
                buffer: "gens",
                expected: bulk_len_u32(out_slots.len()),
                actual: bulk_len_u32(out_gens.len()),
            });
        }

        if component_type_ids.is_empty() {
            return Ok(vec![0, 0]);
        }

        let written = self
            .storage
            .write_awake(component_type_ids, out_slots, out_gens)?;
        if written == 0 {
            return Ok(vec![0, 0]);
        }
        let bytes = self.get_components_bulk(
            &out_slots[..written],
            &out_gens[..written],
            read_type_id,
            out_buf,
        )?;
        Ok(vec![written as u32, bytes])
    }

    /// Write back component data for a previously-queried entity set.
    ///
    /// Pass the `out_slots` and `out_gens` filled by [`EngineCore::query_read_bulk`]
    /// together with updated packed component bytes. Dead entities (stale
    /// generation) are silently skipped.
    ///
    /// # Arguments
    /// * `slots`          – Entity slot indices (from a prior `query_read_bulk` call).
    /// * `gens`           – Per-slot generation counters (from a prior `query_read_bulk` call).
    /// * `write_type_id`  – Component type ID to write.
    /// * `data`           – Packed component bytes; total length must equal
    ///   `slots.len() × component_size_bytes`.
    ///
    /// # Errors
    ///
    /// Same as [`EngineCore::set_components_bulk`]: [`CoreError::BufferLengthMismatch`]
    /// when `gens` or `data` has the wrong length, before any write.
    pub fn query_write_bulk(
        &mut self,
        slots: &[u32],
        gens: &[u32],
        write_type_id: u32,
        data: &[u8],
    ) -> Result<(), CoreError> {
        self.set_components_bulk(slots, gens, write_type_id, data)
    }

    /// Destroys the entities at `indices`, each at its current generation.
    ///
    /// An index that is dead, never created or out of bounds is skipped.
    /// An empty slice does nothing.
    ///
    /// # Errors
    ///
    /// Returns the [`CoreError`] of [`EngineCore::delete_entity`].
    pub fn bulk_destroy(&mut self, indices: &[u32]) -> Result<(), CoreError> {
        for &index in indices {
            let gen = self.get_entity_generation(index);
            if self.is_alive(index, gen) {
                self.delete_entity(index, gen)?;
            }
        }
        Ok(())
    }

    /// Creates N entities, each with a transform, and returns their indices.
    ///
    /// `positions` is `[x0, y0, x1, y1, ...]` and must hold `2 * N` values.
    /// `rotations` is `[r0, r1, ...]` and must hold `N` values. Each entity gets
    /// the position and the rotation at its index, and scale `(1, 1)`. The
    /// indices come back in the order of `positions`. Both slices empty
    /// returns an empty list and creates nothing.
    ///
    /// # Errors
    ///
    /// Returns [`CoreError::BufferLengthMismatch`] before any entity is created
    /// when `positions` has an odd length (`expected` is the next even length)
    /// or when `rotations.len()` is not `N`. Returns
    /// [`CoreError::EntityLimitReached`] when N is greater than the remaining
    /// entity capacity. Nothing is created in these cases.
    pub fn bulk_spawn_with_transforms(
        &mut self,
        positions: &[f32],
        rotations: &[f32],
    ) -> Result<Vec<u32>, CoreError> {
        if !positions.len().is_multiple_of(2) {
            let expected = match positions.len().checked_add(1) {
                Some(len) => bulk_len_u32(len),
                None => u32::MAX,
            };
            return Err(CoreError::BufferLengthMismatch {
                buffer: "positions",
                expected,
                actual: bulk_len_u32(positions.len()),
            });
        }
        let count = positions.len() / 2;
        if rotations.len() != count {
            return Err(CoreError::BufferLengthMismatch {
                buffer: "rotations",
                expected: bulk_len_u32(count),
                actual: bulk_len_u32(rotations.len()),
            });
        }
        if count > self.entity_manager.remaining_capacity() as usize {
            let max = self.entity_manager.max_entities();
            return Err(CoreError::EntityLimitReached { max });
        }

        let mut indices = Vec::with_capacity(count);

        for i in 0..count {
            let id = self.create_entity()?;
            let index = id.index();
            let x = positions[i * 2];
            let y = positions[i * 2 + 1];
            let rotation = rotations[i];

            let entity = EntityId::from_parts(index, self.get_entity_generation(index));
            self.transform_system.add_transform(
                entity,
                Transform {
                    position: Vec2::new(x, y),
                    rotation,
                    scale: Vec2::one(),
                },
            );

            indices.push(index);
        }

        Ok(indices)
    }

    /// Copies world transforms from the hierarchy into a live shared buffer.
    ///
    /// `ptr` must be the start of a live [`EngineCore::alloc_shared_buffer`]
    /// allocation whose length is at least `max_entities * 32`. Dirty transforms
    /// are propagated first. Each slot is 32 bytes: world x, y, rotation, scale
    /// x, scale y, then flags (bit 0 = the slot has a transform, every other
    /// bit 0) and 8 reserved zero bytes. A slot with no transform is 32 zero
    /// bytes.
    ///
    /// # Errors
    ///
    /// Returns [`CoreError::InvalidMaxEntities`] when `max_entities` is above
    /// this core's capacity, or [`CoreError::InvalidSharedBuffer`] when `ptr`
    /// is unknown or the allocation is too short. Neither case writes a slot.
    pub fn sync_transforms_to_buffer(
        &mut self,
        ptr: usize,
        max_entities: u32,
    ) -> Result<(), CoreError> {
        let cap = self.entity_manager.max_entities();
        if max_entities > cap {
            return Err(CoreError::InvalidMaxEntities {
                value: max_entities,
                max: cap,
            });
        }
        let needed = (max_entities as usize).saturating_mul(TRANSFORM_STRIDE);
        let bytes = self.shared_buffers.bytes_mut(ptr, needed)?;
        self.transform_system.update();
        let (slots, _) = bytes.as_chunks_mut::<TRANSFORM_STRIDE>();
        for (idx, slot) in slots.iter_mut().enumerate() {
            let mut packed = [0u8; TRANSFORM_STRIDE];
            let index = idx as u32;
            let generation = self
                .entity_manager
                .get_generation(index)
                .unwrap_or(u32::MAX);
            let entity = EntityId::from_parts(index, generation);
            if let Some(node) = self.transform_system.get_transform(entity) {
                let position = node.world_position();
                let scale = node.world_scale();
                write_f32(&mut packed, 0, position.x);
                write_f32(&mut packed, 4, position.y);
                write_f32(&mut packed, 8, node.world_rotation());
                write_f32(&mut packed, 12, scale.x);
                write_f32(&mut packed, 16, scale.y);
                packed[20..24].copy_from_slice(&FLAG_HAS_TRANSFORM.to_le_bytes());
            }
            *slot = packed;
        }
        Ok(())
    }
}
