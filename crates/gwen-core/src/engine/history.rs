//! World-pose history buffers of the 2D and 3D transform systems.

use crate::transform::{TRANSFORM3D_STRIDE, TRANSFORM_STRIDE};

/// Two fixed world-pose buffers. `current` is the index last written.
pub(crate) struct TransformHistory {
    pub(crate) buffers: [Vec<u8>; 2],
    pub(crate) current: Option<u32>,
}

impl TransformHistory {
    pub(crate) fn new() -> Self {
        Self {
            buffers: [Vec::new(), Vec::new()],
            current: None,
        }
    }

    /// Writes `packed` into slot `index` of both buffers. A buffer not allocated yet is left.
    pub(crate) fn write_both<const N: usize>(&mut self, index: u32, packed: &[u8; N]) {
        for buffer in &mut self.buffers {
            write_history_slot(buffer, index, packed);
        }
    }
}

/// Byte length of both history buffers, or `None` when the product overflows.
pub(crate) fn history_pair_bytes(max_entities: u32) -> Option<usize> {
    let entities = usize::try_from(max_entities).ok()?;
    entities.checked_mul(2)?.checked_mul(TRANSFORM_STRIDE)
}

pub(crate) fn history_pair_bytes_3d(max_entities: u32) -> Option<usize> {
    let entities = usize::try_from(max_entities).ok()?;
    entities.checked_mul(2)?.checked_mul(TRANSFORM3D_STRIDE)
}

pub(crate) fn write_history_slot<const N: usize>(
    buffer: &mut [u8],
    index: u32,
    packed: &[u8; N],
) -> bool {
    let Ok(slot_index) = usize::try_from(index) else {
        return false;
    };
    let Some(offset) = slot_index.checked_mul(N) else {
        return false;
    };
    let Some(end) = offset.checked_add(N) else {
        return false;
    };
    let Some(dest) = buffer.get_mut(offset..end) else {
        return false;
    };
    dest.copy_from_slice(packed);
    true
}
