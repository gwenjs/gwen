use super::*;

impl ChunkStore {
    /// Storage generation. A lane write does not change it.
    pub fn generation(&self) -> u32 {
        self.generation
    }

    /// `Some(true)` when the live row is dormant.
    pub fn is_dormant(&self, index: u32, generation: u32) -> Result<Option<bool>, CoreError> {
        let Some(slot) = self.slots.get(index as usize) else {
            return Ok(None);
        };
        if slot.generation != generation || slot.chunk == NO_CHUNK {
            return Ok(None);
        }
        let Some(chunk) = self.chunk_ref(slot.chunk) else {
            return Err(inconsistent(2));
        };
        if chunk.awake > chunk.len {
            return Err(inconsistent(4));
        }
        if slot.row >= chunk.len {
            return Err(inconsistent(3));
        }
        Ok(Some(slot.row >= chunk.awake))
    }

    /// Copies one component row into `out`.
    pub fn copy_row(
        &self,
        index: u32,
        generation: u32,
        type_id: u32,
        out: &mut [u8],
    ) -> Result<bool, CoreError> {
        let Some(width) = self
            .live_layout(type_id)
            .map(|layout| layout.row_bytes as usize)
        else {
            return Ok(false);
        };
        if out.len() != width {
            return Ok(false);
        }
        let Some(slot) = self.slots.get(index as usize) else {
            return Ok(false);
        };
        if slot.generation != generation || slot.chunk == NO_CHUNK {
            return Ok(false);
        }
        let chunk_id = slot.chunk;
        let row = slot.row;
        let Some(chunk) = self.chunk_ref(chunk_id) else {
            return Err(inconsistent(8));
        };
        if chunk.awake > chunk.len {
            return Err(inconsistent(10));
        }
        if row >= chunk.len {
            return Err(inconsistent(9));
        }
        let arch = chunk.archetype as usize;
        let Some((start, end)) = self.lane_range(arch, type_id) else {
            return Ok(false);
        };
        let mut offset = 0usize;
        for lane in start..end {
            let Some(cell) = self.read_cell(chunk_id, lane, row) else {
                return Err(inconsistent(11));
            };
            let Some(size) = self
                .chunk_ref(chunk_id)
                .and_then(|chunk| chunk.lanes.get(lane))
                .map(|lane| lane.lane_size)
            else {
                // `read_cell` just found this lane. Kept.
                return Ok(false);
            };
            let Some(next) = offset.checked_add(size) else {
                return Ok(false);
            };
            let Some(dst) = out.get_mut(offset..next) else {
                return Ok(false);
            };
            let Some(src) = cell.get(..size) else {
                return Ok(false);
            };
            dst.copy_from_slice(src);
            offset = next;
        }
        Ok(offset == out.len())
    }

    /// Row of a live entity, if it has any component.
    pub fn location(&self, index: u32) -> Option<EntityLocation> {
        let slot = self.slots.get(index as usize)?;
        if slot.chunk == NO_CHUNK {
            return None;
        }
        Some(EntityLocation {
            chunk: slot.chunk,
            row: slot.row,
        })
    }

    /// Awake prefix of a live chunk.
    pub fn chunk_awake(&self, chunk: u32) -> Option<u16> {
        Some(self.chunk_ref(chunk)?.awake)
    }

    /// Rows in use in a live chunk.
    pub fn chunk_len(&self, chunk: u32) -> Option<u16> {
        Some(self.chunk_ref(chunk)?.len)
    }

    /// Entity index and generation stored at one row.
    pub fn chunk_entity(&self, chunk: u32, row: u16) -> Option<(u32, u32)> {
        let data = self.chunk_ref(chunk)?;
        if row >= data.len {
            return None;
        }
        let index = *data.entity_index.get(row as usize)?;
        let generation = *data.entity_generation.get(row as usize)?;
        Some((index, generation))
    }

    /// Chunk slots allocated, including slots whose chunk was freed.
    pub fn chunk_slot_count(&self) -> u32 {
        u32::try_from(self.chunks.len()).unwrap_or_default()
    }

    /// Address of one lane buffer. Stable until that chunk is freed.
    pub fn lane_ptr(&self, chunk: u32, lane: usize) -> Option<usize> {
        let data = self.chunk_ref(chunk)?;
        let buf = data.lanes.get(lane)?;
        Some(buf.words.as_ptr() as usize)
    }

    /// Address of the chunk's entity-index column.
    pub fn entity_index_ptr(&self, chunk: u32) -> Option<usize> {
        Some(self.chunk_ref(chunk)?.entity_index.as_ptr() as usize)
    }

    /// Live archetypes. A retired slot has an empty mask and is not counted.
    pub fn archetype_count(&self) -> u32 {
        let mut live = 0usize;
        for arch in &self.archetypes {
            if !arch.mask.is_empty() {
                live = live.saturating_add(1);
            }
        }
        u32::try_from(live).unwrap_or_default()
    }

    /// Layouts registered so far.
    pub fn layout_count(&self) -> u32 {
        u32::try_from(self.layouts.len()).unwrap_or_default()
    }

    /// Generation of one entity slot.
    pub fn slot_generation(&self, index: u32) -> Option<u32> {
        Some(self.slots.get(index as usize)?.generation)
    }

    /// Archetype of an entity that has a row.
    pub fn entity_archetype(&self, index: u32) -> Result<Option<u32>, CoreError> {
        let Some(slot) = self.slots.get(index as usize) else {
            return Ok(None);
        };
        if slot.chunk == NO_CHUNK {
            return Ok(None);
        }
        let Some(chunk) = self.chunk_ref(slot.chunk) else {
            return Err(inconsistent(12));
        };
        Ok(Some(chunk.archetype))
    }

    /// Chunks the archetype still holds, including one kept empty chunk.
    pub fn archetype_chunk_count(&self, archetype: u32) -> Option<u32> {
        let count = self.archetypes.get(archetype as usize)?.chunks.len();
        u32::try_from(count).ok()
    }

    /// Layout recorded for `type_id`.
    ///
    /// A released id has no layout until [`ChunkStore::register`] reuses it.
    pub fn layout(&self, type_id: u32) -> Option<&ComponentLayout> {
        self.live_layout(type_id)
    }

    /// Every lookup of a layout goes through here, so a free id reads as
    /// unregistered.
    pub(super) fn live_layout(&self, type_id: u32) -> Option<&ComponentLayout> {
        self.layouts
            .get(type_id as usize)
            .filter(|layout| !layout.free)
    }

    /// Address of the chunk's entity-generation column.
    pub fn entity_generation_ptr(&self, chunk: u32) -> Option<usize> {
        Some(self.chunk_ref(chunk)?.entity_generation.as_ptr() as usize)
    }

    /// The live row holds `type_id` and the generation matches.
    pub fn has(&self, index: u32, generation: u32, type_id: u32) -> Result<bool, CoreError> {
        let Some(slot) = self.slots.get(index as usize) else {
            return Ok(false);
        };
        if slot.generation != generation || slot.chunk == NO_CHUNK {
            return Ok(false);
        }
        let Some(chunk) = self.chunk_ref(slot.chunk) else {
            return Err(inconsistent(5));
        };
        if chunk.awake > chunk.len {
            return Err(inconsistent(7));
        }
        if slot.row >= chunk.len {
            return Err(inconsistent(6));
        }
        Ok(self.arch_has(chunk.archetype as usize, type_id))
    }

    /// Awake rows whose archetype holds every type in `types`.
    pub fn count_awake(&self, types: &[u32]) -> Result<usize, CoreError> {
        if types.is_empty() {
            return Ok(0);
        }
        let mut total = 0usize;
        for index in 0..self.archetypes.len() {
            if !self.arch_has_types(index, types) {
                continue;
            }
            let chunks = self
                .archetypes
                .get(index)
                .map(|arch| arch.chunks.len())
                .unwrap_or(0);
            for cursor in 0..chunks {
                let Some(chunk_id) = self
                    .archetypes
                    .get(index)
                    .and_then(|arch| arch.chunks.get(cursor))
                    .copied()
                else {
                    continue;
                };
                let awake = self.listed_awake(chunk_id)?;
                total = total.saturating_add(usize::from(awake));
            }
        }
        Ok(total)
    }

    /// `awake` of a chunk an archetype still lists.
    pub(super) fn listed_awake(&self, chunk_id: u32) -> Result<u16, CoreError> {
        let Some(chunk) = self.chunk_ref(chunk_id) else {
            return Err(inconsistent(22));
        };
        if chunk.awake > chunk.len {
            return Err(inconsistent(23));
        }
        Ok(chunk.awake)
    }

    /// Writes awake `(index, generation)` pairs into the two buffers.
    ///
    /// The number written is the smaller of the match count and the buffer lengths.
    pub fn write_awake(
        &self,
        types: &[u32],
        slots: &mut [u32],
        gens: &mut [u32],
    ) -> Result<usize, CoreError> {
        if types.is_empty() {
            return Ok(0);
        }
        let cap = slots.len().min(gens.len());
        let mut written = 0usize;
        for index in 0..self.archetypes.len() {
            if written >= cap {
                break;
            }
            if !self.arch_has_types(index, types) {
                continue;
            }
            let chunks = self
                .archetypes
                .get(index)
                .map(|arch| arch.chunks.len())
                .unwrap_or(0);
            for cursor in 0..chunks {
                if written >= cap {
                    break;
                }
                let Some(chunk_id) = self
                    .archetypes
                    .get(index)
                    .and_then(|arch| arch.chunks.get(cursor))
                    .copied()
                else {
                    continue;
                };
                let awake = usize::from(self.listed_awake(chunk_id)?);
                let Some(chunk) = self.chunk_ref(chunk_id) else {
                    // `listed_awake` just required this chunk. Kept.
                    continue;
                };
                for row in 0..awake {
                    if written >= cap {
                        break;
                    }
                    let Some(entity) = chunk.entity_index.get(row).copied() else {
                        continue;
                    };
                    let Some(generation) = chunk.entity_generation.get(row).copied() else {
                        continue;
                    };
                    let Some(slot) = slots.get_mut(written) else {
                        break;
                    };
                    *slot = entity;
                    let Some(gen) = gens.get_mut(written) else {
                        break;
                    };
                    *gen = generation;
                    written += 1;
                }
            }
        }
        Ok(written)
    }
}
