use super::*;

impl ChunkStore {
    pub(super) fn plan_add(
        &self,
        index: u32,
        type_id: u32,
        target: &mut [u32; TYPE_SLOTS],
    ) -> Result<AddPlan, CoreError> {
        let Some((chunk_id, row, arch)) = self.row_of(index)? else {
            let Some(slot) = target.first_mut() else {
                return Err(CoreError::ComponentTypeLimitReached {
                    max: MAX_COMPONENT_TYPES,
                });
            };
            *slot = type_id;
            return Ok(AddPlan {
                count: 1,
                dormant: false,
                source: None,
            });
        };
        let dormant = match self.row_is_dormant(chunk_id, row)? {
            Some(dormant) => dormant,
            // The chunk was live in `row_of`. Kept.
            None => {
                return Ok(AddPlan {
                    count: 0,
                    dormant: false,
                    source: None,
                });
            }
        };
        let count = {
            let Some(current) = self.archetypes.get(arch).map(|item| &item.types) else {
                return Err(inconsistent(17));
            };
            match insert_sorted(current, type_id, target) {
                Some(count) => count,
                None => {
                    return Err(CoreError::ComponentTypeLimitReached {
                        max: MAX_COMPONENT_TYPES,
                    });
                }
            }
        };
        Ok(AddPlan {
            count,
            dormant,
            source: Some(RowAt {
                arch,
                chunk: chunk_id,
                row,
            }),
        })
    }

    /// Moves one entity onto `dest`.
    ///
    /// The source row and the fresh bytes are checked before [`Self::reserve`].
    /// `false` before the reserve reserves nothing. `false` after the reserve
    /// would mean a copy, a write, the entity assign, the awake swap, or the
    /// source fill failed. Those later failures need a lane or a chunk to
    /// disappear after the checks, which this call does not do. The
    /// destination archetype is not the source archetype, so the reserve does
    /// not change the source row.
    pub(super) fn migrate(
        &mut self,
        index: u32,
        generation: u32,
        dest: usize,
        dormant: bool,
        source: Option<RowAt>,
        fresh: Option<(u32, &[u8])>,
    ) -> bool {
        if let Some(src) = source {
            if src.arch == dest || !self.can_fill(src.arch, src.chunk, src.row) {
                return false;
            }
        }
        if let Some((type_id, data)) = fresh {
            if !self.type_fits(dest, type_id, data) {
                return false;
            }
        }
        let Some(reserved) = self.reserve(dest, dormant) else {
            return false;
        };
        let dest_row = RowAt {
            arch: dest,
            chunk: reserved.chunk_id,
            row: reserved.row,
        };
        if let Some(src) = source {
            if !self.copy_intersection(src, dest_row) {
                return false;
            }
        }
        if let Some((type_id, data)) = fresh {
            if !self.write_type(dest, reserved.chunk_id, reserved.row, type_id, data) {
                return false;
            }
        }
        if !self.assign(reserved.chunk_id, reserved.row, index, generation) {
            return false;
        }
        if !self.finish(reserved) {
            return false;
        }
        if let Some(src) = source {
            // After the reserve. A later miss stays `false`.
            if !matches!(self.fill_hole(src.arch, src.chunk, src.row), Ok(true)) {
                return false;
            }
        }
        true
    }

    fn reserve(&mut self, arch_index: usize, dormant: bool) -> Option<Reserved> {
        if !self.ensure_room(arch_index) {
            return None;
        }
        let chunk_id = self.append_chunk_id(arch_index)?;
        let chunk = self.chunk_mut(chunk_id)?;
        if chunk.len as usize >= CHUNK_ROWS {
            return None;
        }
        let row = chunk.len;
        chunk.len = chunk.len.saturating_add(1);
        if dormant {
            Some(Reserved {
                chunk_id,
                row,
                swap_with: None,
            })
        } else if chunk.awake == row {
            chunk.awake = chunk.awake.saturating_add(1);
            Some(Reserved {
                chunk_id,
                row,
                swap_with: None,
            })
        } else {
            Some(Reserved {
                chunk_id,
                row,
                swap_with: Some(chunk.awake),
            })
        }
    }

    fn finish(&mut self, reserved: Reserved) -> bool {
        let Some(boundary) = reserved.swap_with else {
            return true;
        };
        if !self.swap_rows(reserved.chunk_id, reserved.row, boundary) {
            return false;
        }
        let Some(chunk) = self.chunk_mut(reserved.chunk_id) else {
            return false;
        };
        chunk.awake = chunk.awake.saturating_add(1);
        true
    }

    fn assign(&mut self, chunk_id: u32, row: u16, entity: u32, generation: u32) -> bool {
        let wrote = {
            let Some(chunk) = self.chunk_mut(chunk_id) else {
                return false;
            };
            let Some(slot) = chunk.entity_index.get_mut(row as usize) else {
                return false;
            };
            *slot = entity;
            let Some(slot) = chunk.entity_generation.get_mut(row as usize) else {
                return false;
            };
            *slot = generation;
            true
        };
        wrote && self.note(entity, chunk_id, row)
    }

    pub(super) fn note(&mut self, entity: u32, chunk_id: u32, row: u16) -> bool {
        let Some(slot) = self.slots.get_mut(entity as usize) else {
            return false;
        };
        slot.chunk = chunk_id;
        slot.row = row;
        true
    }

    pub(super) fn clear_loc(&mut self, entity: u32) -> bool {
        let Some(slot) = self.slots.get_mut(entity as usize) else {
            return false;
        };
        slot.chunk = NO_CHUNK;
        slot.row = 0;
        true
    }
}

fn insert_sorted(current: &[u32], type_id: u32, out: &mut [u32; TYPE_SLOTS]) -> Option<usize> {
    if current.len() >= TYPE_SLOTS {
        return None;
    }
    let mut count = 0usize;
    let mut placed = false;
    for id in current {
        if !placed && type_id < *id {
            *out.get_mut(count)? = type_id;
            count += 1;
            placed = true;
        }
        *out.get_mut(count)? = *id;
        count += 1;
    }
    if !placed {
        *out.get_mut(count)? = type_id;
        count += 1;
    }
    Some(count)
}
