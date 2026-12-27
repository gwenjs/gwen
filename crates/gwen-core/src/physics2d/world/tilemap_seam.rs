//! The sides of the chunk boxes that another chunk covers (#1987).
//!
//! Rapier reads each box alone: a body that slides over the seam of two chunks meets the side of
//! the next one, just under the surface, and stops. The boxes of the chunks are kept by place,
//! and the step takes out of a contact what faces a covered part of a side.

use super::*;

/// The `user_data` of the body of a chunk.
pub(super) const CHUNK_BODY: u128 = 1;
/// In metres: how far apart two sides are still flush. Far below a tile.
pub(super) const FLUSH: f32 = 0.01;
/// A component of a contact normal under this is none.
const ALONG: f32 = 1.0e-3;

/// The chunk boxes that can cover a side, in a grid per size of box: finding the ones at a point
/// costs the same whatever the size of the map.
#[derive(Default)]
pub(super) struct ChunkBoxes {
    /// Cell size bits, column, row.
    cells: FxHashMap<(u32, i32, i32), Vec<ColliderHandle>>,
    /// The sizes of cell in use.
    sizes: Vec<f32>,
    /// The box each one was put at.
    places: FxHashMap<ColliderHandle, Aabb>,
}

/// The power of two above the longest side of `place`, so a box is in 4 cells at most.
/// `None` for a box with no usable size.
fn cell_size(place: &Aabb) -> Option<f32> {
    let longest = (place.maxs - place.mins).max_element();
    let usable = longest > 0.0 && longest <= MAX_WORLD_EXTENT;
    usable.then(|| f32::from_bits(((longest.to_bits() >> 23) + 1) << 23))
}

fn cell_of(cell: f32, point: Vector) -> (u32, i32, i32) {
    let at = |value: f32| (value / cell).floor() as i32;
    (cell.to_bits(), at(point.x), at(point.y))
}

fn cells_of(cell: f32, place: Aabb) -> impl Iterator<Item = (u32, i32, i32)> {
    let (bits, left, top) = cell_of(cell, place.mins);
    let (_, right, bottom) = cell_of(cell, place.maxs);
    (left..=right).flat_map(move |x| (top..=bottom).map(move |y| (bits, x, y)))
}

impl ChunkBoxes {
    pub(super) fn insert(&mut self, handle: ColliderHandle, place: Aabb) {
        let Some(cell) = cell_size(&place) else {
            return;
        };
        if !self.sizes.contains(&cell) {
            self.sizes.push(cell);
        }
        for key in cells_of(cell, place) {
            self.cells.entry(key).or_default().push(handle);
        }
        self.places.insert(handle, place);
    }

    /// Forgets a collider. One that is not a chunk box does nothing.
    pub(super) fn remove(&mut self, handle: ColliderHandle) {
        let Some(place) = self.places.remove(&handle) else {
            return;
        };
        let Some(cell) = cell_size(&place) else {
            return;
        };
        for key in cells_of(cell, place) {
            if let Some(boxes) = self.cells.get_mut(&key) {
                boxes.retain(|&other| other != handle);
                if boxes.is_empty() {
                    self.cells.remove(&key);
                }
            }
        }
    }

    /// The boxes put in a cell of `point`.
    fn at(&self, point: Vector) -> impl Iterator<Item = ColliderHandle> + '_ {
        let cells = self.sizes.iter().map(move |&cell| cell_of(cell, point));
        cells
            .filter_map(|key| self.cells.get(&key))
            .flatten()
            .copied()
    }

    /// Takes out of a contact with a chunk box what faces a covered part of its sides. A contact
    /// with a side is dropped. A contact with a corner keeps the other side of the corner.
    /// Returns whether no contact is left of some.
    pub(super) fn uncover(&self, context: &mut ContactModificationContext, flush: f32) -> bool {
        let (one, two) = (context.collider1, context.collider2);
        let first = self.places.contains_key(&one);
        if !first && !self.places.contains_key(&two) {
            return false;
        }
        let (own, other) = if first { (one, two) } else { (two, one) };
        let colliders = context.colliders;
        let (Some(own), Some(body)) = (colliders.get(own), colliders.get(other)) else {
            return false;
        };
        let Some(rigid) = context.rigid_mut() else {
            return false;
        };
        if rigid.solver_contacts.is_empty() {
            return false;
        }
        let out = if first { *rigid.normal } else { -*rigid.normal };
        let side = Side {
            boxes: self,
            colliders,
            own,
            body,
            place: own.compute_aabb(),
            flush,
        };
        let mut bare = out;
        for axis in 0..2 {
            let points = rigid.solver_contacts.iter();
            let points = points.map(|c| if first { c.anchor1 } else { c.anchor2 });
            if side.covers(axis, out[axis], points) {
                bare[axis] = 0.0;
            }
        }
        if bare == out {
            return false;
        }
        if bare.abs().max_element() <= ALONG {
            rigid.solver_contacts.clear();
            return true;
        }
        // A corner, turned to the side that is bare: the surface still holds what overlaps it.
        // What does not touch yet is left to the neighbour, whose surface it is over: a turning
        // body would meet the corner before it meets that surface.
        let axis = usize::from(bare.x.abs() <= ALONG);
        let mut up = Vector::ZERO;
        up[axis] = bare[axis].signum();
        let level = side.level(axis, up[axis]);
        rigid.solver_contacts.retain(|c| c.dist <= 0.0);
        for contact in rigid.solver_contacts.iter_mut() {
            let (on_box, on_body) = if first {
                (&mut contact.anchor1, contact.anchor2)
            } else {
                (&mut contact.anchor2, contact.anchor1)
            };
            *on_box = on_body;
            on_box[axis] = level;
            contact.dist = (on_body[axis] - level) * up[axis];
        }
        *rigid.normal = if first { up } else { -up };
        rigid.solver_contacts.is_empty()
    }
}

/// The sides of one chunk box, as a body meets them.
struct Side<'a> {
    boxes: &'a ChunkBoxes,
    colliders: &'a ColliderSet,
    own: &'a Collider,
    body: &'a Collider,
    place: Aabb,
    flush: f32,
}

impl Side<'_> {
    /// Where the side of `axis` that faces `towards` is.
    fn level(&self, axis: usize, towards: f32) -> f32 {
        if towards > 0.0 {
            self.place.maxs[axis]
        } else {
            self.place.mins[axis]
        }
    }

    /// The box of a neighbour that would hold the body: of another chunk, solid and enabled, in
    /// groups that accept the body. A one-way box is not kept at all.
    fn holding(&self, handle: ColliderHandle) -> Option<Aabb> {
        let next = self.colliders.get(handle)?;
        let holds = next.parent() != self.own.parent()
            && next.is_enabled()
            && !next.is_sensor()
            && next.collision_groups().test(self.body.collision_groups());
        holds.then(|| next.compute_aabb())
    }

    /// Whether every one of `points` is on the side of `axis` that faces `out`, and neighbours
    /// cover that side all the way from the first of them to the last.
    fn covers(&self, axis: usize, out: f32, points: impl Iterator<Item = Vector>) -> bool {
        if out.abs() <= ALONG {
            return false;
        }
        let level = self.level(axis, out);
        let along = 1 - axis;
        let (mut from, mut to) = (f32::MAX, f32::MIN);
        for point in points {
            if (point[axis] - level).abs() > self.flush {
                return false;
            }
            from = from.min(point[along]);
            to = to.max(point[along]);
        }
        // Just past the side, one neighbour after the other.
        let mut probe = Vector::ZERO;
        probe[axis] = level + out.signum() * self.flush;
        probe[along] = from;
        loop {
            let holding = self.boxes.at(probe).filter_map(|h| self.holding(h));
            let reached = holding
                .filter(|next| {
                    next.mins[axis] <= probe[axis]
                        && probe[axis] <= next.maxs[axis]
                        && next.mins[along] - self.flush <= probe[along]
                        && probe[along] <= next.maxs[along] + self.flush
                })
                .fold(f32::MIN, |reached, next| reached.max(next.maxs[along]))
                + self.flush;
            if reached >= to {
                return true;
            }
            if reached <= probe[along] {
                return false;
            }
            probe[along] = reached;
        }
    }
}
