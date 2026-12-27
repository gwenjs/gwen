//! The sides of the chunk boxes that another chunk covers (#1987). Rapier reads each box alone,
//! so a body sliding over two chunks would stop at the side of the next one, under the surface.

use super::*;

/// The `user_data` of the body of a chunk.
pub(super) const CHUNK_BODY: u128 = 1;
/// In metres: how far apart two sides are still flush. Far below a tile.
pub(super) const FLUSH: f32 = 0.01;
/// A component of a contact normal under this is none.
const ALONG: f32 = 1.0e-3;

/// The chunk boxes that can cover a side, by place: a lookup costs the same on any size of map.
#[derive(Default)]
pub(super) struct ChunkBoxes {
    /// Cell size bits, column, row.
    cells: FxHashMap<(u32, i32, i32), Vec<ColliderHandle>>,
    sizes: Vec<f32>,
    /// The size of cell and the box each one was put with.
    places: FxHashMap<ColliderHandle, (f32, Aabb)>,
}

/// The power of two above the longest side of `place`: a box is in 4 cells at most.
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
        self.places.insert(handle, (cell, place));
    }

    /// Forgets a collider. One that is not a chunk box does nothing.
    pub(super) fn remove(&mut self, handle: ColliderHandle) {
        let Some((cell, place)) = self.places.remove(&handle) else {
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

    /// Takes out of a contact with a chunk box what faces a covered part of its sides.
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
        let rigid = context.rigid_mut();
        let Some(rigid) = rigid.filter(|rigid| !rigid.solver_contacts.is_empty()) else {
            return false;
        };
        let out = if first { *rigid.normal } else { -*rigid.normal };
        let side = Side {
            boxes: self,
            colliders,
            own,
            body,
            place: own.compute_aabb(),
            flush,
        };
        let deep = rigid.solver_contacts.iter().all(|c| c.dist < -flush); // More than a touch.
        let mut bare = out;
        for axis in 0..2 {
            let points = rigid.solver_contacts.iter();
            let points = points.map(|c| if first { c.anchor1 } else { c.anchor2 });
            if side.covers(axis, out[axis], points, deep) {
                bare[axis] = 0.0;
            }
        }
        if bare == out {
            return false;
        }
        // What does not touch yet is the neighbour's: a turning body meets a corner too soon.
        rigid.solver_contacts.retain(|c| c.dist <= 0.0);
        // A corner, a contact also on the bare side, is turned to it. Else a body that overlaps
        // the box goes out by the nearest way, or a buried one would lose every contact.
        let axis = usize::from(bare.x.abs() <= ALONG);
        let level = side.level(axis, bare[axis]);
        let mut points = rigid.solver_contacts.iter();
        let corner = bare.abs().max_element() > ALONG
            && points
                .all(|c| (if first { c.anchor1 } else { c.anchor2 }[axis] - level).abs() <= flush);
        let (up, buried) = if corner {
            (Vector::AXES[axis] * bare[axis].signum(), None)
        } else {
            let (depth, up, ends) = side.way_out();
            (up, Some((depth, ends)))
        };
        let axis = usize::from(up.x == 0.0);
        let level = side.level(axis, up[axis]);
        let count = rigid.solver_contacts.len();
        for (index, contact) in rigid.solver_contacts.iter_mut().enumerate() {
            let (on_box, on_body) = if first {
                (&mut contact.anchor1, &mut contact.anchor2)
            } else {
                (&mut contact.anchor2, &mut contact.anchor1)
            };
            // A buried body is held at its deepest: under its middle, or at its two ends.
            if let Some((depth, ends)) = buried {
                on_body[axis] = level - up[axis] * depth;
                on_body[1 - axis] = ends[if count == 1 { 2 } else { index }];
            }
            *on_box = *on_body;
            on_box[axis] = level;
            contact.dist = (on_body[axis] - level) * up[axis];
        }
        *rigid.normal = if first { up } else { -up };
        rigid.solver_contacts.is_empty()
    }
}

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
        [self.place.mins, self.place.maxs][usize::from(towards > 0.0)][axis]
    }

    /// The box of a neighbour that would hold the body. One-way ones are not kept. `any` takes its
    /// own chunk too: that one covers no touch, but a body deep in it goes out through it.
    fn holding(&self, handle: ColliderHandle, any: bool) -> Option<Aabb> {
        let next = self.colliders.get(handle)?;
        let holds = (any || next.parent() != self.own.parent())
            && next.is_enabled()
            && !next.is_sensor()
            && next.collision_groups().test(self.body.collision_groups());
        holds.then(|| next.compute_aabb())
    }

    /// Whether all `points` are on the side of `axis` facing `out`, covered where they are.
    fn covers(&self, axis: usize, out: f32, of: impl Iterator<Item = Vector>, any: bool) -> bool {
        if out.abs() <= ALONG {
            return false;
        }
        let level = self.level(axis, out);
        let along = 1 - axis;
        let (mut from, mut to) = (f32::MAX, f32::MIN);
        for point in of {
            if (point[axis] - level).abs() > self.flush {
                return false;
            }
            from = from.min(point[along]);
            to = to.max(point[along]);
        }
        self.covered(axis, level, out, [from, to], any).is_some()
    }

    /// The side of the nearest way out: the depth in this box, the side, the body's ends and
    /// middle. A covered side leads on through its neighbours, of any chunk, to their far faces.
    fn way_out(&self) -> (f32, Vector, [f32; 3]) {
        let body = self.body.compute_aabb();
        let mut ways = [Vector::X, -Vector::X, Vector::Y, -Vector::Y].map(|up| {
            let (axis, along) = if up.x == 0.0 { (1, 0) } else { (0, 1) };
            let from = body.mins[along].max(self.place.mins[along]);
            let to = body.maxs[along].min(self.place.maxs[along]);
            let inner = if up[axis] > 0.0 { body.mins } else { body.maxs };
            let level = self.level(axis, up[axis]);
            let depth = (level - inner[axis]) * up[axis];
            let middle = body.center()[along].max(from).min(to);
            (depth, level, axis, up, depth, [from, to, middle])
        });
        // The shortest way goes one face further, until it ends in the open.
        loop {
            ways.sort_by(|a, b| a.0.total_cmp(&b.0));
            let (past, level, axis, up, depth, ends) = ways[0];
            let Some(far) = self.covered(axis, level, up[axis], [ends[0], ends[1]], true) else {
                return (depth, up, ends);
            };
            (ways[0].0, ways[0].1) = (past + (far - level) * up[axis], far);
        }
    }

    /// The nearest far face of the neighbours, if they cover `span` of `level` towards `out`.
    fn covered(&self, axis: usize, level: f32, out: f32, span: [f32; 2], any: bool) -> Option<f32> {
        let [from, to] = span;
        let along = 1 - axis;
        let mut probe = Vector::ZERO;
        probe[axis] = level + out.signum() * self.flush;
        probe[along] = from;
        let mut nearest = f32::MAX;
        loop {
            let holding = self.boxes.at(probe).filter_map(|h| self.holding(h, any));
            let reached = holding
                .filter(|next| {
                    // Strictly in it: its far face is then past `level`, so a walk ends.
                    next.mins[axis] < probe[axis]
                        && probe[axis] < next.maxs[axis]
                        && next.mins[along] - self.flush <= probe[along]
                        && probe[along] <= next.maxs[along] + self.flush
                })
                .fold(f32::MIN, |reached, next| {
                    let far = if out > 0.0 { next.maxs } else { next.mins };
                    nearest = nearest.min((far[axis] - level) * out.signum());
                    reached.max(next.maxs[along])
                })
                + self.flush;
            if reached >= to || reached <= probe[along] {
                return (reached >= to).then(|| level + nearest * out.signum());
            }
            probe[along] = reached;
        }
    }
}
