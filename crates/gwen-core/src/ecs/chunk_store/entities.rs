use super::*;

impl ChunkStore {
    /// Inserts `type_id` or overwrites it in place.
    ///
    /// `Ok(false)` is a stale generation: nothing changes. A new row is awake.
    /// A row that already had components keeps its dormancy across the move.
    /// On `Err`, nothing has been written.
    ///
    /// The source row, when there is one, and the new bytes are checked
    /// before a destination row is reserved. Reserving that row is the first
    /// write of the move. A `false` return after the reserve does not occur
    /// on a public call: the destination archetype is a different mask, the
    /// bytes already matched the layout, and the source hole was checked.
    /// Copying kept lanes, writing the new lanes, storing the entity index,
    /// finishing the awake swap, or filling the source hole would fail only
    /// if a lane or the chunk disappeared during this call.
    pub fn add(
        &mut self,
        index: u32,
        generation: u32,
        type_id: u32,
        data: &[u8],
    ) -> Result<bool, CoreError> {
        self.check_index(index)?;
        if !self.generation_matches(index, generation) {
            return Ok(false);
        }
        let row_bytes = match self.live_layout(type_id) {
            Some(layout) => layout.row_bytes as usize,
            None => return Err(layout_error(type_id, LAYOUT_REASON_UNREGISTERED_TYPE)),
        };
        if data.len() != row_bytes {
            return Err(layout_error(type_id, LAYOUT_REASON_BAD_LEN));
        }
        if self.row_has_type(index, type_id)? {
            self.write_in_place(index, type_id, data)?;
            return Ok(true);
        }
        let mut target = [0u32; TYPE_SLOTS];
        let plan = self.plan_add(index, type_id, &mut target)?;
        let mask = match self.mask_of(&target[..plan.count]) {
            Some(mask) => mask,
            None => return Err(layout_error(type_id, LAYOUT_REASON_UNREGISTERED_TYPE)),
        };
        let existing = self.find_archetype(mask);
        if existing.is_none() && !self.can_add_archetype() {
            return Err(CoreError::ArchetypeLimitReached {
                max: MAX_ARCHETYPES,
            });
        }
        let arch = match existing {
            Some(arch) => arch,
            None => match self.create_archetype(mask, &target[..plan.count]) {
                Some(arch) => arch,
                None => {
                    return Err(CoreError::ArchetypeLimitReached {
                        max: MAX_ARCHETYPES,
                    });
                }
            },
        };
        if !self.migrate(
            index,
            generation,
            arch,
            plan.dormant,
            plan.source,
            Some((type_id, data)),
        ) {
            return Ok(false);
        }
        self.bump();
        Ok(true)
    }

    /// Drops `type_id`. `Ok(false)` means the entity does not have it, or the
    /// generation is stale. Those paths leave the store unchanged.
    ///
    /// Dropping the last component checks the row before clearing its
    /// location. A failed fill after that check does not occur: the chunk is
    /// still live and the row is inside `len`. A move onto another archetype
    /// checks the source row before reserving the destination. A `false`
    /// return after that reserve does not occur, for the same reason as
    /// [`ChunkStore::add`].
    pub fn remove(&mut self, index: u32, generation: u32, type_id: u32) -> Result<bool, CoreError> {
        self.check_index(index)?;
        if !self.generation_matches(index, generation) {
            return Ok(false);
        }
        let Some((chunk_id, row, arch)) = self.row_of(index)? else {
            return Ok(false);
        };
        if !self.arch_has(arch, type_id) {
            return Ok(false);
        }
        let type_count = match self.archetypes.get(arch) {
            Some(archetype) => archetype.types.len(),
            // `arch_has` just found this record. A miss here is not a state
            // a public call can build, and it is not reachable by corrupting
            // one field without failing `arch_has` first. Kept as `Ok(false)`.
            None => return Ok(false),
        };
        if type_count <= 1 {
            if !self.can_fill(arch, chunk_id, row) {
                return Err(inconsistent(14));
            }
            if !self.clear_loc(index) {
                return Ok(false);
            }
            if !self.fill_hole(arch, chunk_id, row)? {
                return Ok(false);
            }
            self.bump();
            return Ok(true);
        }
        let dormant = match self.row_is_dormant(chunk_id, row)? {
            Some(dormant) => dormant,
            // The chunk was live in `row_of`. Kept.
            None => return Ok(false),
        };
        let mut target = [0u32; TYPE_SLOTS];
        let count = {
            let Some(current) = self.archetypes.get(arch).map(|item| &item.types) else {
                return Ok(false);
            };
            match remove_sorted(current, type_id, &mut target) {
                Some(count) => count,
                None => return Ok(false),
            }
        };
        let mask = match self.mask_of(&target[..count]) {
            Some(mask) => mask,
            None => return Ok(false),
        };
        let existing = self.find_archetype(mask);
        if existing.is_none() && !self.can_add_archetype() {
            return Err(CoreError::ArchetypeLimitReached {
                max: MAX_ARCHETYPES,
            });
        }
        let dest = match existing {
            Some(dest) => dest,
            None => match self.create_archetype(mask, &target[..count]) {
                Some(dest) => dest,
                None => {
                    return Err(CoreError::ArchetypeLimitReached {
                        max: MAX_ARCHETYPES,
                    });
                }
            },
        };
        if !self.migrate(
            index,
            generation,
            dest,
            dormant,
            Some(RowAt {
                arch,
                chunk: chunk_id,
                row,
            }),
            None,
        ) {
            return Ok(false);
        }
        self.bump();
        Ok(true)
    }

    /// Frees the slot when `generation` matches.
    ///
    /// An index past the table or a stale generation returns `false` and
    /// changes nothing. When the entity has a row, that row is checked
    /// before the slot is cleared. The check fails only when the row is
    /// already outside `len` or the archetype has no live row. Public calls
    /// do not build that state, and a failure leaves the slot as it was.
    /// Filling the hole after the check does not fail: the chunk is still
    /// live, the row is inside `len`, and clearing the slot does not drop
    /// the chunk. The storage generation bumps only when a row was removed.
    /// The slot generation always bumps on success, so the next occupant of
    /// this index is a new entity and is not dormant.
    pub fn delete_entity(&mut self, index: u32, generation: u32) -> Result<bool, CoreError> {
        if index >= self.max_entities {
            return Ok(false);
        }
        if !self.generation_matches(index, generation) {
            return Ok(false);
        }
        let saved = self.row_of(index)?;
        if let Some((chunk_id, row, arch)) = saved {
            if !self.can_fill(arch, chunk_id, row) {
                return Err(inconsistent(13));
            }
            // `awake` past `len` is site 16. A row past `len` already failed
            // `can_fill` (site 13).
            let _dormant = self.row_is_dormant(chunk_id, row)?;
        }
        // The index was checked against `max_entities`, and the slot table is
        // that long. A miss is not reachable by corrupting one field.
        let Some(slot) = self.slots.get_mut(index as usize) else {
            return Ok(false);
        };
        slot.generation = slot.generation.wrapping_add(1);
        slot.chunk = NO_CHUNK;
        slot.row = 0;
        if let Some((chunk_id, row, arch)) = saved {
            // `can_fill` already required a live row inside `len`. A miss
            // after that is not reachable by corrupting one field.
            if !self.fill_hole(arch, chunk_id, row)? {
                return Ok(false);
            }
            self.bump();
        }
        Ok(true)
    }

    /// Moves the row across its chunk's awake boundary.
    ///
    /// `Ok(false)` is a stale generation, or an entity with no row. An entity
    /// with no components has no row, so this returns `Ok(false)` and changes
    /// nothing. Removing the last component drops the row and forgets
    /// dormancy. The next [`ChunkStore::add`] of that index is awake.
    /// The same state again is `Ok(true)` and does not bump `generation`.
    /// An index past the table is [`CoreError::InvalidMaxEntities`].
    ///
    /// Sleeping a row while `awake` is 0 does not occur: every row is already
    /// dormant, and the same-state check has returned. A boundary swap whose
    /// entity has no slot returns [`CoreError::StorageInconsistent`] site 21.
    pub fn set_dormant(
        &mut self,
        index: u32,
        generation: u32,
        dormant: bool,
    ) -> Result<bool, CoreError> {
        self.check_index(index)?;
        if !self.generation_matches(index, generation) {
            return Ok(false);
        }
        let Some((chunk_id, row, _)) = self.row_of(index)? else {
            return Ok(false);
        };
        let Some(chunk) = self.chunk_ref(chunk_id) else {
            // `row_of` already required this chunk. Kept.
            return Ok(false);
        };
        if chunk.awake > chunk.len {
            return Err(inconsistent(20));
        }
        if row >= chunk.len {
            return Err(inconsistent(19));
        }
        let awake = chunk.awake;
        let is_dormant = row >= awake;
        if is_dormant == dormant {
            return Ok(true);
        }
        if dormant {
            // `row < awake` here, so `awake` is not 0. Kept.
            if awake == 0 {
                return Ok(false);
            }
            let boundary = awake - 1;
            if !self.swap_rows(chunk_id, row, boundary) {
                return Err(inconsistent(21));
            }
            let Some(chunk) = self.chunk_mut(chunk_id) else {
                return Ok(false);
            };
            chunk.awake -= 1;
        } else {
            if !self.swap_rows(chunk_id, row, awake) {
                return Err(inconsistent(21));
            }
            let Some(chunk) = self.chunk_mut(chunk_id) else {
                return Ok(false);
            };
            chunk.awake = chunk.awake.saturating_add(1);
        }
        self.bump();
        Ok(true)
    }

    fn write_in_place(&mut self, index: u32, type_id: u32, data: &[u8]) -> Result<(), CoreError> {
        // `row_has_type` just found this row. A second miss is not a separate site.
        if let Some((chunk_id, row, arch)) = self.row_of(index)? {
            if !self.write_type(arch, chunk_id, row, type_id, data) {
                return Err(inconsistent(18));
            }
        }
        Ok(())
    }
}

fn remove_sorted(current: &[u32], type_id: u32, out: &mut [u32; TYPE_SLOTS]) -> Option<usize> {
    let mut count = 0usize;
    let mut found = false;
    for id in current {
        if *id == type_id {
            found = true;
            continue;
        }
        *out.get_mut(count)? = *id;
        count += 1;
    }
    if found {
        Some(count)
    } else {
        None
    }
}
