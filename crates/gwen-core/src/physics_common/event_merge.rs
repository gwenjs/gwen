//! The merge of the contact events of one step, for the 2D and the 3D buffers.
//!
//! Per pair of colliders, whatever the side order, it keeps the first event, and the last one
//! when it is of the other kind. A kept event keeps its place among the kept ones and its data.

use rustc_hash::FxHashMap;
use std::collections::hash_map::Entry;

/// Places of the event buffer of one world.
pub const PLACES: usize = 1024;

/// No second event kept.
const NONE: u16 = u16::MAX;

#[derive(Debug, Clone, Copy)]
struct Pair {
    /// The kind of the first event.
    started: bool,
    /// Place of the second kept event, or `NONE`.
    second: u16,
}

/// The value of one world and its table. Off, with nothing allocated, until [`Self::set_on`].
///
/// A dropped event leaves a hole, so that no event moves the others. The places are those of the
/// buffer, then those of `spill`. [`Self::close`] moves the kept events back into the buffer.
#[derive(Default)]
pub struct EventMerge<E> {
    on: bool,
    merged: bool,
    /// One entry per pair whose first event is kept: never more than `PLACES`.
    pairs: FxHashMap<(u64, u64), Pair>,
    spill: Vec<E>,
    /// One bit per place, `2 * PLACES` of them: set for a hole.
    holes: [u64; PLACES / 32],
    hole_count: usize,
}

impl<E: Copy + Default> EventMerge<E> {
    /// Sets the value. The first `true` allocates for `PLACES` events, so that no step does.
    pub fn set_on(&mut self, on: bool) {
        self.on = on;
        if on {
            self.pairs.reserve(PLACES.saturating_sub(self.pairs.len()));
            self.spill.resize(PLACES, E::default());
        }
    }

    /// Whether the events go through [`Self::push`].
    pub fn is_on(&self) -> bool {
        self.on
    }

    /// Whether an event was merged since the last call. [`Self::clear`] keeps it.
    pub fn take_merged(&mut self) -> bool {
        std::mem::take(&mut self.merged)
    }

    /// Empties the table, for a new list of events.
    pub fn clear(&mut self) {
        self.pairs.clear();
        self.forget_holes();
    }

    /// Stores `event`, of the two `colliders` (the raw parts of their handles), by the rule.
    ///
    /// `count` is the number of kept events. An event the rule keeps and a full buffer refuses is
    /// added to `dropped`. Needs [`Self::set_on`], and [`Self::close`] after the last event.
    pub fn push(
        &mut self,
        [a, b]: [(u32, u32); 2],
        started: bool,
        event: E,
        events: &mut [E; PLACES],
        count: &mut usize,
        dropped: &mut u32,
    ) {
        let raw = |(index, generation): (u32, u32)| u64::from(index) << 32 | u64::from(generation);
        let (a, b) = (raw(a), raw(b));
        let key = (a.min(b), a.max(b));
        // Before the table is borrowed: closing rewrites its places. At least `PLACES` holes by
        // then, so one pass for that many events.
        if *count + self.hole_count == 2 * PLACES {
            self.close(events, *count);
        }
        let pair = match self.pairs.entry(key) {
            Entry::Occupied(entry) => entry.into_mut(),
            Entry::Vacant(entry) => {
                // A refused first event leaves no entry: the pair starts over at its next event.
                let at = *count + self.hole_count;
                if append(&mut self.spill, at, event, events, count, dropped).is_some() {
                    let second = NONE;
                    entry.insert(Pair { started, second });
                }
                return;
            }
        };
        let same_kind = pair.started == started;
        let second = std::mem::replace(&mut pair.second, NONE);
        if second != NONE {
            let place = usize::from(second);
            self.holes[place / 64] |= 1 << (place % 64);
            self.hole_count += 1;
            *count -= 1;
        }
        self.merged |= same_kind || second != NONE;
        if same_kind {
            return;
        }
        // The last event of the other kind takes its own place, after those kept since.
        let at = *count + self.hole_count;
        if let Some(place) = append(&mut self.spill, at, event, events, count, dropped) {
            pair.second = place;
        }
    }

    /// Moves the kept events to the first `count` places, in their order.
    pub fn close(&mut self, events: &mut [E; PLACES], count: usize) {
        if self.hole_count == 0 {
            return;
        }
        let mut kept = 0;
        for place in 0..count + self.hole_count {
            if !self.is_hole(place) {
                events[kept] = match events.get(place) {
                    Some(&event) => event,
                    None => self.spill[place - PLACES],
                };
                kept += 1;
            }
        }
        let holes = self.holes;
        for pair in self.pairs.values_mut() {
            if pair.second != NONE {
                pair.second -= holes_below(&holes, usize::from(pair.second));
            }
        }
        self.forget_holes();
    }

    fn is_hole(&self, place: usize) -> bool {
        self.holes[place / 64] & (1 << (place % 64)) != 0
    }

    fn forget_holes(&mut self) {
        if self.hole_count > 0 {
            self.holes = [0; PLACES / 32];
            self.hole_count = 0;
        }
    }
}

/// Writes `event` at the place `at`, after the last one, or gives `None` when the buffer is full.
fn append<E: Copy>(
    spill: &mut [E],
    at: usize,
    event: E,
    events: &mut [E; PLACES],
    count: &mut usize,
    dropped: &mut u32,
) -> Option<u16> {
    if *count >= PLACES {
        *dropped = dropped.saturating_add(1);
        return None;
    }
    match events.get_mut(at) {
        Some(slot) => *slot = event,
        None => spill[at - PLACES] = event,
    }
    *count += 1;
    Some(at as u16)
}

/// The number of holes before `place`.
fn holes_below(holes: &[u64], place: usize) -> u16 {
    let whole: u32 = holes[..place / 64]
        .iter()
        .map(|bits| bits.count_ones())
        .sum();
    let part = holes[place / 64] & ((1 << (place % 64)) - 1);
    (whole + part.count_ones()) as u16
}
