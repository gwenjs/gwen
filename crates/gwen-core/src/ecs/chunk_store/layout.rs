use super::*;

impl ChunkStore {
    /// Records a layout and returns its type id.
    ///
    /// A free id is taken only after the lane bytes pass. With no free id,
    /// the 129th call returns [`CoreError::ComponentTypeLimitReached`] before
    /// the lane bytes are checked. A layout error leaves the table unchanged.
    pub fn register(&mut self, lane_kinds: &[u8]) -> Result<u32, CoreError> {
        let reused = self.free_types.last().copied();
        let type_id = if let Some(type_id) = reused {
            type_id
        } else if self.layouts.len() >= TYPE_SLOTS {
            return Err(CoreError::ComponentTypeLimitReached {
                max: MAX_COMPONENT_TYPES,
            });
        } else {
            match u32::try_from(self.layouts.len()) {
                Ok(type_id) => type_id,
                Err(_) => {
                    return Err(CoreError::ComponentTypeLimitReached {
                        max: MAX_COMPONENT_TYPES,
                    });
                }
            }
        };
        if lane_kinds.len() > MAX_LANES {
            return Err(layout_error(type_id, LAYOUT_REASON_TOO_MANY_LANES));
        }
        let mut row_bytes: usize = 0;
        for kind in lane_kinds {
            let Some(size) = lane_size(*kind) else {
                return Err(layout_error(type_id, LAYOUT_REASON_UNKNOWN_LANE));
            };
            row_bytes = match row_bytes.checked_add(size) {
                Some(sum) => sum,
                None => return Err(layout_error(type_id, LAYOUT_REASON_ROW_TOO_BIG)),
            };
        }
        if row_bytes > MAX_ROW_BYTES {
            return Err(layout_error(type_id, LAYOUT_REASON_ROW_TOO_BIG));
        }
        let Ok(row_bytes) = u16::try_from(row_bytes) else {
            return Err(layout_error(type_id, LAYOUT_REASON_ROW_TOO_BIG));
        };
        let Ok(bit) = u8::try_from(type_id) else {
            return Err(CoreError::ComponentTypeLimitReached {
                max: MAX_COMPONENT_TYPES,
            });
        };
        let mut lanes = Vec::new();
        lanes.extend(lane_kinds.iter().copied().map(LaneKind));
        if reused.is_some() {
            let Some(slot) = self.layouts.get_mut(type_id as usize) else {
                return Err(layout_error(type_id, LAYOUT_REASON_UNREGISTERED_TYPE));
            };
            slot.type_id = type_id;
            slot.bit = bit;
            slot.lanes = lanes;
            slot.row_bytes = row_bytes;
            slot.free = false;
            match self.free_types.pop() {
                Some(_) => return Ok(type_id),
                None => return Err(layout_error(type_id, LAYOUT_REASON_UNREGISTERED_TYPE)),
            }
        }
        self.layouts.push(ComponentLayout {
            type_id,
            bit,
            lanes,
            row_bytes,
            free: false,
        });
        Ok(type_id)
    }

    /// Frees `type_id` when no row still stores it.
    ///
    /// An unknown id, or an id that is already free, returns `Ok(())`.
    /// A chunk with `len > 0` on a mask that holds the bit, or a live query
    /// that lists the type, returns [`CoreError::ComponentTypeInUse`] and
    /// writes nothing. Otherwise every archetype that held the bit is retired:
    /// its chunks are freed, its mask and type list are cleared, the layout
    /// slot is tombstoned so the id reads as unregistered, and the next
    /// [`ChunkStore::register`] can reuse it. The generation bumps.
    pub fn release(&mut self, type_id: u32) -> Result<(), CoreError> {
        let Some(bit) = self.live_layout(type_id).map(|layout| layout.bit) else {
            return Ok(());
        };
        for query in self.queries.iter().flatten() {
            if query.types.contains(&type_id) {
                return Err(CoreError::ComponentTypeInUse { type_id });
            }
        }
        let mut matched = Vec::new();
        for (index, arch) in self.archetypes.iter().enumerate() {
            if arch.mask.contains(bit) {
                matched.push(index);
            }
        }
        for index in &matched {
            let Some(arch) = self.archetypes.get(*index) else {
                continue;
            };
            for chunk_id in &arch.chunks {
                let Some(chunk) = self.chunk_ref(*chunk_id) else {
                    continue;
                };
                if chunk.len > 0 {
                    return Err(CoreError::ComponentTypeInUse { type_id });
                }
            }
        }
        for index in matched {
            self.retire_archetype(index);
        }
        if let Some(layout) = self.layouts.get_mut(type_id as usize) {
            layout.lanes.clear();
            layout.row_bytes = 0;
            layout.free = true;
        }
        self.free_types.push(type_id);
        self.bump();
        Ok(())
    }
}
