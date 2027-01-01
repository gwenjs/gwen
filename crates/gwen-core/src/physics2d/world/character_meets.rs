//! The lists of `physics_move_character`: the bodies the hero meets, and the pairs of colliders.

use super::hit::{side_of, velocity_at};
use super::queries::CHUNK_SLOT_BIT;
use super::*;

const ROOM: usize = 16;
const PAIR_ROOM: usize = 32;

/// Slot, collider id, own collider id, the bits of the normal x and y, `touched`.
type Meet = [u32; 6];

/// One pair of colliders of `physics_move_character`, 11 words.
#[repr(C)]
#[derive(Clone, Copy, Debug, Default)]
pub(crate) struct PairMeet {
    /// Of the other one. Bit 31: a tilemap chunk.
    slot: u32,
    /// Theirs.
    collider_id: u32,
    /// Of the character.
    own_id: u32,
    /// Toward the character.
    normal: [f32; 2],
    /// 0: near enough to stay, not to start.
    touched: u32,
    /// On the other one, in world units.
    point: [f32; 2],
    /// Theirs minus the velocity given to `move()`.
    velocity: [f32; 2],
    /// Of the character: 1 top, 2 bottom, 3 left, 4 right.
    side: u32,
}

/// What a move met: their collider, the one of the hero, the normal toward the hero and the point
/// on theirs.
pub(super) struct Met<'a> {
    pub(super) other: &'a Collider,
    pub(super) own: &'a Collider,
    pub(super) normal: Vector,
    pub(super) point: Vector,
}

/// The slot of an entry, then, for a pair, the places of its colliders: their order in the set.
type Key = [usize; 3];

/// Entries in groups: each group is sorted by key, then cut at the room left.
pub(crate) struct List<E, const N: usize> {
    pub(crate) entries: [E; N],
    /// An entry moves only the entries of its own group: cut back to `len` to forget the later
    /// groups.
    pub(crate) len: usize,
    /// Where the group that is filled starts.
    from: usize,
    keys: [Key; N],
}

impl<E: Copy + Default, const N: usize> List<E, N> {
    fn new() -> Self {
        Self {
            entries: [E::default(); N],
            len: 0,
            from: 0,
            keys: [[0; 3]; N],
        }
    }

    fn place(&self, key: Key) -> Option<usize> {
        self.keys[..self.len].iter().position(|&held| held == key)
    }

    /// Adds an entry to the group. One already listed stays as it was first found.
    fn add(&mut self, mut key: Key, mut entry: E) {
        if self.place(key).is_some() {
            return;
        }
        let held = self.keys.iter_mut().zip(&mut self.entries);
        for (held_key, held) in held.take(self.len).skip(self.from) {
            if *held_key > key {
                std::mem::swap(held_key, &mut key);
                std::mem::swap(held, &mut entry);
            }
        }
        if let (Some(free_key), Some(free)) =
            (self.keys.get_mut(self.len), self.entries.get_mut(self.len))
        {
            (*free_key, *free) = (key, entry);
            self.len += 1;
        }
    }

    /// Sorts the entries from `from` on as one group, whatever groups they came in.
    fn regroup(&mut self, from: usize) {
        let end = self.len;
        (self.from, self.len) = (from, from);
        for at in from..end {
            self.add(self.keys[at], self.entries[at]);
        }
    }

    /// An entry that replaces the one of its key, and is never cut.
    fn ground(&mut self, key: Key, entry: E) {
        let at = self.place(key).unwrap_or(self.len.min(N - 1));
        if let (Some(held_key), Some(held)) = (self.keys.get_mut(at), self.entries.get_mut(at)) {
            (*held_key, *held) = (key, entry);
            self.len = self.len.max(at + 1);
        }
    }
}

/// The lists a move asked for.
pub(crate) struct Meets {
    /// One entry per entity. A chunk has no entity: none.
    pub(crate) bodies: Option<List<Meet, ROOM>>,
    /// One entry per pair of colliders, chunks included.
    pub(crate) pairs: Option<List<PairMeet, PAIR_ROOM>>,
    /// The velocity given to `move()`.
    velocity: Vector,
    /// [`PhysicsWorld::top`].
    top: f32,
}

/// Where `met` goes in each list.
fn keys(met: &Met<'_>) -> (u32, Key, Key) {
    let (slot, _) = unpack_collider_user_data(met.other.user_data);
    let place = |collider: &Collider| std::ptr::from_ref(collider).addr();
    let of = slot as usize;
    (slot, [of, 0, 0], [of, place(met.other), place(met.own)])
}

/// The entry of the list of bodies.
fn body_entry(slot: u32, met: &Met<'_>, touched: bool) -> Meet {
    // The collider id is the low half of the user data.
    let (id, own) = (met.other.user_data as u32, met.own.user_data as u32);
    let (x, y) = (met.normal.x.to_bits(), met.normal.y.to_bits());
    [slot, id, own, x, y, u32::from(touched)]
}

impl Meets {
    /// The lists that word 6, `bits`, asks for: 2 for the bodies, 4 for the pairs. `None` with
    /// neither.
    pub(super) fn new(bits: u32, velocity: Vector, top: f32) -> Option<Self> {
        (bits & 6 != 0).then(|| Self {
            bodies: (bits & 2 != 0).then(List::new),
            pairs: (bits & 4 != 0).then(List::new),
            velocity,
            top,
        })
    }

    /// The entries to come are after those listed.
    pub(super) fn group(&mut self) {
        if let Some(list) = &mut self.bodies {
            list.from = list.len;
        }
        if let Some(list) = &mut self.pairs {
            list.from = list.len;
        }
    }

    /// What the move hit since `mark` is one group of the pairs, though each cast added its own.
    /// The bodies stay in the order of the casts.
    pub(super) fn end_hits(&mut self, (_, mark): (usize, usize)) {
        if let Some(list) = &mut self.pairs {
            list.regroup(mark);
        }
    }

    /// How far each list goes, to give back to [`Self::cut`] or [`Self::end_hits`].
    pub(super) fn mark(&self) -> (usize, usize) {
        let bodies = self.bodies.as_ref().map_or(0, |list| list.len);
        (bodies, self.pairs.as_ref().map_or(0, |list| list.len))
    }

    /// Forgets what was added since `mark`.
    pub(super) fn cut(&mut self, (bodies, pairs): (usize, usize)) {
        if let Some(list) = &mut self.bodies {
            list.len = bodies;
        }
        if let Some(list) = &mut self.pairs {
            list.len = pairs;
        }
    }

    fn pair(&self, world: &PhysicsWorld, slot: u32, met: &Met<'_>, touched: bool) -> PairMeet {
        let theirs = velocity_at(&world.rigid_body_set, met.other, met.point);
        PairMeet {
            slot,
            collider_id: met.other.user_data as u32,
            own_id: met.own.user_data as u32,
            normal: met.normal.into(),
            touched: u32::from(touched),
            point: met.point.into(),
            velocity: (theirs - self.velocity).into(),
            side: u32::from(side_of(-met.normal, self.top)),
        }
    }

    /// Adds `met` to the group of each list.
    pub(super) fn add(&mut self, world: &PhysicsWorld, met: Met<'_>, touched: bool) {
        let (slot, body_key, pair_key) = keys(&met);
        let pair = self
            .pairs
            .is_some()
            .then(|| self.pair(world, slot, &met, touched));
        if let Some(list) = self.bodies.as_mut().filter(|_| slot & CHUNK_SLOT_BIT == 0) {
            list.add(body_key, body_entry(slot, &met, touched));
        }
        if let (Some(list), Some(pair)) = (&mut self.pairs, pair) {
            list.add(pair_key, pair);
        }
    }

    /// The ground of words 0 and 1: its collider and normal replace those found first, and it is
    /// never cut.
    pub(super) fn ground(&mut self, world: &PhysicsWorld, met: Met<'_>) {
        let (slot, body_key, pair_key) = keys(&met);
        let pair = self
            .pairs
            .is_some()
            .then(|| self.pair(world, slot, &met, true));
        if let Some(list) = self.bodies.as_mut().filter(|_| slot & CHUNK_SLOT_BIT == 0) {
            list.ground(body_key, body_entry(slot, &met, true));
        }
        if let (Some(list), Some(pair)) = (&mut self.pairs, pair) {
            list.ground(pair_key, pair);
        }
    }
}
