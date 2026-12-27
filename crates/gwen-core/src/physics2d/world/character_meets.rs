//! The list of `physics_move_character`: the bodies the hero meets.

use super::queries::CHUNK_SLOT_BIT;
use super::*;

const ROOM: usize = 16;

/// Slot, collider id, own collider id, the bits of the normal x and y, `touched`.
type Meet = [u32; 6];

/// One entry per entity, in groups: each group is sorted by slot, then cut at the room left.
pub(crate) struct Meets {
    pub(crate) list: [Meet; ROOM],
    /// An entry moves only the entries of its own group: cut back to `len` to forget the later
    /// groups.
    pub(crate) len: usize,
    /// Where the group that is filled starts.
    from: usize,
}

/// The entry of `other`, met by `own`. A chunk has no entity: none.
fn meet(other: &Collider, own: &Collider, normal: Vector, touched: bool) -> Option<Meet> {
    let (slot, _) = unpack_collider_user_data(other.user_data);
    // The collider id is the low half of the user data.
    let (id, own) = (other.user_data as u32, own.user_data as u32);
    let (x, y) = (normal.x.to_bits(), normal.y.to_bits());
    let entry = [slot, id, own, x, y, u32::from(touched)];
    (slot & CHUNK_SLOT_BIT == 0).then_some(entry)
}

impl Meets {
    pub(super) fn new() -> Self {
        Self {
            list: [[0; 6]; ROOM],
            len: 0,
            from: 0,
        }
    }

    /// The entries to come are after those listed.
    pub(super) fn group(&mut self) {
        self.from = self.len;
    }

    fn place(&self, slot: u32) -> Option<usize> {
        self.list[..self.len]
            .iter()
            .position(|entry| entry[0] == slot)
    }

    /// Adds `other` to the group. An entity already listed stays as it was first found.
    pub(super) fn add(&mut self, other: &Collider, own: &Collider, normal: Vector, touched: bool) {
        let Some(mut entry) = meet(other, own, normal, touched) else {
            return;
        };
        if self.place(entry[0]).is_some() {
            return;
        }
        for held in self.list.iter_mut().take(self.len).skip(self.from) {
            if held[0] > entry[0] {
                std::mem::swap(held, &mut entry);
            }
        }
        if let Some(free) = self.list.get_mut(self.len) {
            *free = entry;
            self.len += 1;
        }
    }

    /// The ground of words 0 and 1: its collider and normal replace those found first, and it is
    /// never cut.
    pub(super) fn ground(&mut self, other: &Collider, own: &Collider, normal: Vector) {
        let Some(entry) = meet(other, own, normal, true) else {
            return;
        };
        let at = self.place(entry[0]).unwrap_or(self.len.min(ROOM - 1));
        if let Some(held) = self.list.get_mut(at) {
            *held = entry;
            self.len = self.len.max(at + 1);
        }
    }
}
