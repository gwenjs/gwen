use super::*;

impl ChunkStore {
    pub(super) fn can_fill(&self, arch_index: usize, chunk_id: u32, row: u16) -> bool {
        let Some(chunk) = self.chunk_ref(chunk_id) else {
            return false;
        };
        if chunk.archetype as usize != arch_index {
            return false;
        }
        if usize::from(row) >= usize::from(chunk.len) {
            return false;
        }
        self.last_live(arch_index).is_some()
    }

    pub(super) fn type_fits(&self, arch_index: usize, type_id: u32, data: &[u8]) -> bool {
        if !self.arch_has(arch_index, type_id) {
            return false;
        }
        match self.live_layout(type_id) {
            Some(layout) => data.len() == usize::from(layout.row_bytes),
            None => false,
        }
    }

    fn last_live(&self, arch_index: usize) -> Option<(u32, u16)> {
        let arch = self.archetypes.get(arch_index)?;
        for id in arch.chunks.iter().rev() {
            let slot = self.chunks.get(*id as usize)?;
            let chunk = slot.data.as_ref()?;
            if chunk.len > 0 {
                return Some((*id, chunk.len - 1));
            }
        }
        None
    }

    fn keeps_another_empty(&self, arch_index: usize, chunk_id: u32) -> bool {
        let Some(arch) = self.archetypes.get(arch_index) else {
            return false;
        };
        arch.chunks.iter().any(|&id| {
            id != chunk_id
                && self
                    .chunks
                    .get(id as usize)
                    .and_then(|slot| slot.data.as_ref())
                    .is_some_and(|chunk| chunk.len == 0)
        })
    }

    pub(super) fn last_row(&self, arch_index: usize) -> Option<(u32, u16)> {
        self.last_live(arch_index)
    }

    pub(super) fn pop_last(&mut self, arch_index: usize) -> bool {
        let Some((chunk_id, _)) = self.last_live(arch_index) else {
            return false;
        };
        let now_empty = {
            let Some(chunk) = self.chunk_mut(chunk_id) else {
                return false;
            };
            if chunk.len == 0 {
                return false;
            }
            let last = chunk.len - 1;
            let was_awake = last < chunk.awake;
            chunk.len -= 1;
            if was_awake {
                chunk.awake -= 1;
            }
            chunk.len == 0
        };
        if now_empty && self.keeps_another_empty(arch_index, chunk_id) {
            if let Some(arch) = self.archetypes.get_mut(arch_index) {
                if let Some(pos) = arch.chunks.iter().position(|id| *id == chunk_id) {
                    arch.chunks.remove(pos);
                }
            }
            self.free_chunk(chunk_id);
        }
        true
    }

    pub(super) fn repair(&mut self, chunk_id: u32, row: u16, was_dormant: bool) -> bool {
        let Some(awake) = self.chunk_ref(chunk_id).map(|chunk| chunk.awake) else {
            return false;
        };
        let in_awake = row < awake;
        if was_dormant && in_awake {
            if awake == 0 {
                return false;
            }
            if !self.swap_rows(chunk_id, row, awake - 1) {
                return false;
            }
            let Some(chunk) = self.chunk_mut(chunk_id) else {
                return false;
            };
            chunk.awake -= 1;
            return true;
        }
        if !was_dormant && !in_awake {
            if !self.swap_rows(chunk_id, row, awake) {
                return false;
            }
            let Some(chunk) = self.chunk_mut(chunk_id) else {
                return false;
            };
            chunk.awake = chunk.awake.saturating_add(1);
        }
        true
    }
}
