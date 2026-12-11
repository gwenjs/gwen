use super::*;

impl ChunkStore {
    /// Test-only. A consistent store never builds these states.
    pub fn corrupt_slot_chunk_for_test(&mut self, index: u32, chunk: u32) -> bool {
        let Some(slot) = self.slots.get_mut(index as usize) else {
            return false;
        };
        slot.chunk = chunk;
        true
    }

    /// Test-only. Points the slot at a row past `len`.
    pub fn corrupt_slot_row_for_test(&mut self, index: u32, row: u16) -> bool {
        let Some(slot) = self.slots.get_mut(index as usize) else {
            return false;
        };
        slot.row = row;
        true
    }

    /// Test-only. Sets `awake` without moving rows.
    pub fn corrupt_awake_for_test(&mut self, chunk: u32, awake: u16) -> bool {
        let Some(data) = self
            .chunks
            .get_mut(chunk as usize)
            .and_then(|slot| slot.data.as_mut())
        else {
            return false;
        };
        data.awake = awake;
        true
    }

    /// Test-only. Drops lane buffers and leaves the archetype record.
    pub fn corrupt_clear_lanes_for_test(&mut self, chunk: u32) -> bool {
        let Some(data) = self
            .chunks
            .get_mut(chunk as usize)
            .and_then(|slot| slot.data.as_mut())
        else {
            return false;
        };
        data.lanes.clear();
        true
    }

    /// Test-only. Writes an entity index that has no slot.
    pub fn corrupt_row_entity_for_test(&mut self, chunk: u32, row: u16, entity: u32) -> bool {
        let Some(data) = self
            .chunks
            .get_mut(chunk as usize)
            .and_then(|slot| slot.data.as_mut())
        else {
            return false;
        };
        let Some(slot) = data.entity_index.get_mut(row as usize) else {
            return false;
        };
        *slot = entity;
        true
    }

    /// Test-only. Points the chunk at an archetype id that is not in the table.
    pub fn corrupt_chunk_archetype_for_test(&mut self, chunk: u32, archetype: u32) -> bool {
        let Some(data) = self
            .chunks
            .get_mut(chunk as usize)
            .and_then(|slot| slot.data.as_mut())
        else {
            return false;
        };
        data.archetype = archetype;
        true
    }

    /// Test-only. Drops the chunk body. The archetype still lists the id.
    pub fn corrupt_drop_chunk_for_test(&mut self, chunk: u32) -> bool {
        let Some(slot) = self.chunks.get_mut(chunk as usize) else {
            return false;
        };
        if slot.data.is_none() {
            return false;
        }
        slot.data = None;
        true
    }
}
