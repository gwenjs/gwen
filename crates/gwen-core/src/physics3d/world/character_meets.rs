//! The list of a 3D character move: the bodies the hero meets. The rules are those of 2D.

use super::*;
use rapier3d::control::CharacterCollision;

const ROOM: usize = 16;
/// In gaps. A body this near is against the hero: listed `touched` 1.
const TOUCH: f32 = 1.25;
/// In metres, past [`TOUCH`]. A body this near at the end of the move stays listed: it may have
/// left by one step of 2 m/s at 60 Hz.
const NEAR: f32 = 0.05;
/// In metres. The gap of a hero with less skin.
const MIN_GAP: f32 = 0.01;

/// Slot, collider id, own collider id, the bits of the normal x, y and z, `touched`.
type Meet = [u32; 7];

/// One entry per entity, in groups: each group is sorted by slot, then cut at the room left.
/// JavaScript reads the count and the entries.
#[repr(C)]
pub(super) struct MeetList {
    pub(super) count: u32,
    list: [Meet; ROOM],
    /// Where the group that is filled starts.
    from: usize,
}

impl MeetList {
    pub(super) const EMPTY: Self = Self {
        count: 0,
        list: [[0; 7]; ROOM],
        from: 0,
    };

    /// The entries to come are after those listed.
    fn group(&mut self) {
        self.from = self.count as usize;
    }

    fn place(&self, slot: u32) -> Option<usize> {
        let listed = &self.list[..self.count as usize];
        listed.iter().position(|entry| entry[0] == slot)
    }

    /// Adds `entry` to the group. An entity already listed stays as it was first found.
    fn add(&mut self, entry: Option<Meet>) {
        let Some(mut entry) = entry.filter(|entry| self.place(entry[0]).is_none()) else {
            return;
        };
        let listed = self.list.iter_mut().take(self.count as usize);
        for held in listed.skip(self.from) {
            if held[0] > entry[0] {
                std::mem::swap(held, &mut entry);
            }
        }
        if let Some(free) = self.list.get_mut(self.count as usize) {
            *free = entry;
            self.count += 1;
        }
    }

    /// The ground of the 5 words: it replaces what was found first, and it is never cut.
    fn ground(&mut self, entry: Meet) {
        let last = (self.count as usize).min(ROOM - 1);
        let at = self.place(entry[0]).unwrap_or(last);
        if let Some(held) = self.list.get_mut(at) {
            *held = entry;
            self.count = self.count.max(at as u32 + 1);
        }
    }
}

/// What a listening move looks around with, after its casts.
pub(super) struct Lookout<'a> {
    pub(super) queries: QueryPipeline<'a>,
    pub(super) entities: &'a FxHashMap<RigidBodyHandle, u32>,
    pub(super) shape: &'a dyn Shape,
    /// The collider id of the hero.
    pub(super) own: u32,
    pub(super) skin: f32,
}

impl Lookout<'_> {
    /// The normal toward the hero at `pose` of its contact with `other` within `reach`.
    fn contact(&self, pose: &Pose, other: &Collider, reach: f32) -> Option<Vector> {
        let mut between = pose.inv_mul(other.position());
        // Parry's normal can be noise when the shapes just touch: asked from a hair out.
        let out = between.translation.normalize_or_zero();
        between.translation += out * (0.1 * MIN_GAP);
        let dispatcher = self.queries.dispatcher;
        // An unsupported pair of shapes gives no contact: it is not met.
        let found = dispatcher.contact(&between, self.shape, other.shape(), reach);
        let normal = found.ok().flatten()?.normal1;
        Some(Vector::ZERO - pose.rotation * normal)
    }

    /// The entry of `other`. A collider without an entity, or that is off, has none.
    fn entry(&self, other: &Collider, normal: Vector, touched: bool) -> Option<Meet> {
        let body = other.parent()?;
        let slot = *self.entities.get(&body)?;
        // A body disabled since the last step is still in the broad phase.
        let body = self.queries.bodies.get(body);
        let on = other.is_enabled() && body.is_some_and(RigidBody::is_enabled);
        let [x, y, z] = [normal.x, normal.y, normal.z].map(f32::to_bits);
        // The collider id is the low half of the user data.
        let id = other.user_data as u32;
        on.then_some([slot, id, self.own, x, y, z, u32::from(touched)])
    }

    /// Lists what is within `reach` of the hero at `pose`.
    fn near(&self, pose: &Pose, reach: f32, touched: bool, meets: &mut MeetList) {
        let area = self.shape.compute_aabb(pose).loosened(reach);
        for (_, other) in self.queries.intersect_aabb_conservative(area) {
            let normal = self.contact(pose, other, reach);
            meets.add(normal.and_then(|n| self.entry(other, n, touched)));
        }
    }

    /// Lists a move from `start` to `end` that hit `hits`, was pushed by `comers` and stands on
    /// `ground`.
    pub(super) fn list(
        &self,
        meets: &mut MeetList,
        [start, end]: [&Pose; 2],
        hits: &[CharacterCollision],
        comers: &[(ColliderHandle, Vector)],
        ground: Option<(ColliderHandle, Vector)>,
    ) {
        let gap = self.skin.max(MIN_GAP);
        let touch = TOUCH * gap;
        meets.group();
        self.near(start, touch, true, meets);
        for hit in hits {
            meets.group();
            if let Some(other) = self.queries.colliders.get(hit.handle) {
                // A contact where the cast stops is truer than the normal of the cast.
                let contact = self.contact(&hit.character_pos, other, 2.0 * gap);
                meets.add(self.entry(other, contact.unwrap_or(hit.hit.normal1), true));
            }
            self.near(&hit.character_pos, touch, true, meets);
        }
        // The cast of a push leaves its body out, and `end` can be past its reach.
        for &(handle, normal) in comers {
            meets.group();
            let other = self.queries.colliders.get(handle);
            meets.add(other.and_then(|other| self.entry(other, normal, true)));
        }
        if let Some((handle, normal)) = ground {
            let other = self.queries.colliders.get(handle);
            if let Some(entry) = other.and_then(|other| self.entry(other, normal, true)) {
                meets.ground(entry);
            }
        }
        meets.group();
        self.near(end, touch + NEAR, false, meets);
    }
}
