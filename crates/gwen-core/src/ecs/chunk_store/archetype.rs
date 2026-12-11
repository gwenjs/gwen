use super::*;

impl ChunkStore {
    pub(super) fn mask_of(&self, types: &[u32]) -> Option<BitSet128> {
        let mut mask = BitSet128::new();
        for type_id in types {
            let bit = self.live_layout(*type_id)?.bit;
            if !mask.set(bit) {
                return None;
            }
        }
        Some(mask)
    }

    pub(super) fn find_archetype(&self, mask: BitSet128) -> Option<usize> {
        self.archetypes.iter().position(|arch| arch.mask == mask)
    }

    /// First retired slot. A cleared mask with an empty type list can be reused.
    fn reusable_archetype(&self) -> Option<usize> {
        self.archetypes
            .iter()
            .position(|arch| arch.mask.is_empty() && arch.types.is_empty())
    }

    pub(super) fn can_add_archetype(&self) -> bool {
        self.archetypes.len() < MAX_ARCHETYPES as usize || self.reusable_archetype().is_some()
    }

    pub(super) fn arch_has(&self, arch: usize, type_id: u32) -> bool {
        self.archetypes
            .get(arch)
            .is_some_and(|arch| arch.types.binary_search(&type_id).is_ok())
    }

    pub(super) fn create_archetype(&mut self, mask: BitSet128, types: &[u32]) -> Option<usize> {
        let mut lane_sizes = Vec::new();
        let mut lane_at = Vec::new();
        for type_id in types {
            let layout = self.live_layout(*type_id)?;
            let start = u16::try_from(lane_sizes.len()).ok()?;
            lane_at.push(start);
            for lane in &layout.lanes {
                let size = lane_size(lane.0)?;
                lane_sizes.push(u8::try_from(size).ok()?);
            }
        }
        let mut stored = Vec::new();
        stored.extend_from_slice(types);
        if let Some(index) = self.reusable_archetype() {
            let id = u32::try_from(index).ok()?;
            let arch = self.archetypes.get_mut(index)?;
            arch.id = id;
            arch.mask = mask;
            arch.types = stored;
            arch.lane_at = lane_at;
            arch.lane_sizes = lane_sizes;
            arch.chunks.clear();
            return Some(index);
        }
        if self.archetypes.len() >= MAX_ARCHETYPES as usize {
            return None;
        }
        let id = u32::try_from(self.archetypes.len()).ok()?;
        self.archetypes.push(Archetype {
            id,
            mask,
            types: stored,
            lane_at,
            lane_sizes,
            chunks: Vec::new(),
        });
        Some(self.archetypes.len() - 1)
    }

    pub(super) fn lane_range(&self, arch: usize, type_id: u32) -> Option<(usize, usize)> {
        let archetype = self.archetypes.get(arch)?;
        let pos = archetype.types.binary_search(&type_id).ok()?;
        let start = usize::from(*archetype.lane_at.get(pos)?);
        let width = self.live_layout(type_id)?.lanes.len();
        Some((start, start + width))
    }

    pub(super) fn chunk_ref(&self, id: u32) -> Option<&Chunk> {
        self.chunks.get(id as usize)?.data.as_ref()
    }

    pub(super) fn chunk_mut(&mut self, id: u32) -> Option<&mut Chunk> {
        self.chunks.get_mut(id as usize)?.data.as_mut()
    }

    fn make_chunk(&self, arch_index: usize) -> Option<Chunk> {
        let archetype = self.archetypes.get(arch_index)?;
        let mut lanes = Vec::new();
        for size in &archetype.lane_sizes {
            lanes.push(LaneBuf::allocate(usize::from(*size))?);
        }
        let archetype_id = u32::try_from(arch_index).ok()?;
        Some(Chunk {
            archetype: archetype_id,
            len: 0,
            awake: 0,
            entity_index: vec![0; CHUNK_ROWS],
            entity_generation: vec![0; CHUNK_ROWS],
            lanes,
        })
    }

    fn alloc_chunk(&mut self, arch_index: usize) -> Option<u32> {
        let data = self.make_chunk(arch_index)?;
        let id = if let Some(id) = self.free_chunks.pop() {
            self.chunks.get_mut(id as usize)?.data = Some(data);
            id
        } else {
            let id = u32::try_from(self.chunks.len()).ok()?;
            self.chunks.push(ChunkSlot { data: Some(data) });
            id
        };
        self.archetypes.get_mut(arch_index)?.chunks.push(id);
        Some(id)
    }

    pub(super) fn retire_archetype(&mut self, index: usize) {
        let mut chunk_ids = Vec::new();
        if let Some(arch) = self.archetypes.get_mut(index) {
            chunk_ids.append(&mut arch.chunks);
            arch.mask.clear();
            arch.types.clear();
            arch.lane_at.clear();
            arch.lane_sizes.clear();
        }
        for chunk_id in chunk_ids {
            let live = match self.chunks.get(chunk_id as usize) {
                Some(slot) => slot.data.is_some(),
                None => false,
            };
            if live {
                self.free_chunk(chunk_id);
            }
        }
    }

    pub(super) fn free_chunk(&mut self, id: u32) {
        if let Some(slot) = self.chunks.get_mut(id as usize) {
            slot.data = None;
        }
        self.free_chunks.push(id);
    }

    pub(super) fn ensure_room(&mut self, arch_index: usize) -> bool {
        let needs_new = match self.archetypes.get(arch_index) {
            None => true,
            Some(arch) => {
                let mut room = false;
                for id in &arch.chunks {
                    let Some(slot) = self.chunks.get(*id as usize) else {
                        continue;
                    };
                    let Some(chunk) = slot.data.as_ref() else {
                        continue;
                    };
                    if (chunk.len as usize) < CHUNK_ROWS {
                        room = true;
                        break;
                    }
                }
                !room
            }
        };
        if needs_new {
            self.alloc_chunk(arch_index).is_some()
        } else {
            true
        }
    }

    /// Chunk that should receive the next row: a partial live chunk, or the
    /// empty chunk kept for this archetype.
    pub(super) fn append_chunk_id(&self, arch_index: usize) -> Option<u32> {
        let arch = self.archetypes.get(arch_index)?;
        let mut partial = None;
        let mut spare = None;
        for id in &arch.chunks {
            let Some(slot) = self.chunks.get(*id as usize) else {
                continue;
            };
            let Some(chunk) = slot.data.as_ref() else {
                continue;
            };
            if chunk.len == 0 {
                if spare.is_none() {
                    spare = Some(*id);
                }
            } else if (chunk.len as usize) < CHUNK_ROWS {
                partial = Some(*id);
            }
        }
        partial.or(spare)
    }
}
