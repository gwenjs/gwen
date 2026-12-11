use super::*;

impl ChunkStore {
    pub(super) fn copy_intersection(&mut self, src: RowAt, dst: RowAt) -> bool {
        let mut ids = [0u32; TYPE_SLOTS];
        let count = {
            let Some(arch) = self.archetypes.get(src.arch) else {
                return false;
            };
            if arch.types.len() > TYPE_SLOTS {
                return false;
            }
            let Some(copied) = ids.get_mut(..arch.types.len()) else {
                return false;
            };
            copied.copy_from_slice(&arch.types);
            arch.types.len()
        };
        for type_id in ids.iter().take(count).copied() {
            if self.arch_has(dst.arch, type_id) && !self.copy_type(src, dst, type_id) {
                return false;
            }
        }
        true
    }

    fn copy_type(&mut self, src: RowAt, dst: RowAt, type_id: u32) -> bool {
        let Some((src_start, src_end)) = self.lane_range(src.arch, type_id) else {
            return false;
        };
        let Some((dst_start, _)) = self.lane_range(dst.arch, type_id) else {
            return false;
        };
        let count = src_end.saturating_sub(src_start);
        for offset in 0..count {
            let Some(cell) = self.read_cell(src.chunk, src_start + offset, src.row) else {
                return false;
            };
            if !self.write_cell(dst.chunk, dst_start + offset, dst.row, &cell) {
                return false;
            }
        }
        true
    }

    pub(super) fn write_type(
        &mut self,
        arch: usize,
        chunk_id: u32,
        row: u16,
        type_id: u32,
        data: &[u8],
    ) -> bool {
        let Some((start, end)) = self.lane_range(arch, type_id) else {
            return false;
        };
        let mut offset = 0usize;
        for lane in start..end {
            let Some(size) = self
                .archetypes
                .get(arch)
                .and_then(|item| item.lane_sizes.get(lane))
                .map(|size| usize::from(*size))
            else {
                return false;
            };
            let Some(next) = offset.checked_add(size) else {
                return false;
            };
            let Some(src) = data.get(offset..next) else {
                return false;
            };
            let mut cell = [0u8; 8];
            let Some(dst) = cell.get_mut(..size) else {
                return false;
            };
            dst.copy_from_slice(src);
            if !self.write_cell(chunk_id, lane, row, &cell) {
                return false;
            }
            offset = next;
        }
        offset == data.len()
    }

    pub(super) fn read_cell(&self, chunk_id: u32, lane: usize, row: u16) -> Option<[u8; 8]> {
        let chunk = self.chunk_ref(chunk_id)?;
        let lane = chunk.lanes.get(lane)?;
        let size = lane.lane_size;
        if size > 8 {
            return None;
        }
        let start = usize::from(row).checked_mul(size)?;
        let end = start.checked_add(size)?;
        let bytes = lane.bytes()?;
        let src = bytes.get(start..end)?;
        let mut cell = [0u8; 8];
        cell.get_mut(..size)?.copy_from_slice(src);
        Some(cell)
    }

    fn write_cell(&mut self, chunk_id: u32, lane: usize, row: u16, cell: &[u8; 8]) -> bool {
        let Some(chunk) = self.chunk_mut(chunk_id) else {
            return false;
        };
        let Some(lane) = chunk.lanes.get_mut(lane) else {
            return false;
        };
        let size = lane.lane_size;
        if size > 8 {
            return false;
        }
        let start = match usize::from(row).checked_mul(size) {
            Some(start) => start,
            None => return false,
        };
        let end = match start.checked_add(size) {
            Some(end) => end,
            None => return false,
        };
        let Some(bytes) = lane.bytes_mut() else {
            return false;
        };
        let Some(dst) = bytes.get_mut(start..end) else {
            return false;
        };
        let Some(src) = cell.get(..size) else {
            return false;
        };
        dst.copy_from_slice(src);
        true
    }

    pub(super) fn swap_rows(&mut self, chunk_id: u32, a: u16, b: u16) -> bool {
        if a == b {
            return true;
        }
        let lane_count = match self.chunk_ref(chunk_id) {
            Some(chunk) => chunk.lanes.len(),
            None => return false,
        };
        for lane in 0..lane_count {
            let Some(left) = self.read_cell(chunk_id, lane, a) else {
                return false;
            };
            let Some(right) = self.read_cell(chunk_id, lane, b) else {
                return false;
            };
            if !self.write_cell(chunk_id, lane, a, &right)
                || !self.write_cell(chunk_id, lane, b, &left)
            {
                return false;
            }
        }
        let (entity_a, entity_b) = {
            let Some(chunk) = self.chunk_mut(chunk_id) else {
                return false;
            };
            let Some(index_a) = chunk.entity_index.get(a as usize).copied() else {
                return false;
            };
            let Some(index_b) = chunk.entity_index.get(b as usize).copied() else {
                return false;
            };
            let Some(generation_a) = chunk.entity_generation.get(a as usize).copied() else {
                return false;
            };
            let Some(generation_b) = chunk.entity_generation.get(b as usize).copied() else {
                return false;
            };
            if let Some(slot) = chunk.entity_index.get_mut(a as usize) {
                *slot = index_b;
            } else {
                return false;
            }
            if let Some(slot) = chunk.entity_index.get_mut(b as usize) {
                *slot = index_a;
            } else {
                return false;
            }
            if let Some(slot) = chunk.entity_generation.get_mut(a as usize) {
                *slot = generation_b;
            } else {
                return false;
            }
            if let Some(slot) = chunk.entity_generation.get_mut(b as usize) {
                *slot = generation_a;
            } else {
                return false;
            }
            (index_a, index_b)
        };
        self.note(entity_a, chunk_id, b) && self.note(entity_b, chunk_id, a)
    }

    pub(super) fn move_row(&mut self, src: u32, src_row: u16, dst: u32, dst_row: u16) -> bool {
        let lane_count = match self.chunk_ref(src) {
            Some(chunk) => chunk.lanes.len(),
            None => return false,
        };
        for lane in 0..lane_count {
            let Some(cell) = self.read_cell(src, lane, src_row) else {
                return false;
            };
            if !self.write_cell(dst, lane, dst_row, &cell) {
                return false;
            }
        }
        let (entity, generation) = {
            let Some(chunk) = self.chunk_ref(src) else {
                return false;
            };
            let Some(entity) = chunk.entity_index.get(src_row as usize).copied() else {
                return false;
            };
            let Some(generation) = chunk.entity_generation.get(src_row as usize).copied() else {
                return false;
            };
            (entity, generation)
        };
        let wrote = {
            let Some(chunk) = self.chunk_mut(dst) else {
                return false;
            };
            let Some(slot) = chunk.entity_index.get_mut(dst_row as usize) else {
                return false;
            };
            *slot = entity;
            let Some(slot) = chunk.entity_generation.get_mut(dst_row as usize) else {
                return false;
            };
            *slot = generation;
            true
        };
        wrote && self.note(entity, dst, dst_row)
    }
}
