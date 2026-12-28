//! Reads the records of a build buffer (`body_record`): every check, then the colliders.

use super::colliders::check_capsule;
use super::points::{points_shape, record_points};
use super::*;
use crate::physics2d::body_record::*;
use crate::physics2d::error::{BodyRecordReject as Reject, InvalidColliderReason};

/// The collider kinds over points.
const POLYGON: u32 = 3;
const POLYLINE: u32 = 4;

impl PhysicsWorld {
    /// Checks the records of the first `count` words, changing nothing; refuses the first bad one.
    /// An add record with no body is `BodyNotFound`.
    pub(crate) fn check_body_records(
        &self,
        words: &[u32],
        count: usize,
    ) -> Result<(), Physics2DError> {
        let given = &words[..count.min(words.len())];
        let mut slots = FxHashSet::default();
        let (mut at, mut index) = (0, 0);
        while at < count {
            let next = self
                .check_body_record(words, given, at, &mut slots)
                .map_err(|reason| Physics2DError::InvalidBodyRecord { index, reason })?;
            // After the record's own checks: an add after a build of its slot is `SlotRepeated`.
            let slot = given[at + BODY_SLOT];
            if given[at + BODY_FLAGS] & BODY_FLAG_ADD != 0 && !self.contains_body(slot) {
                return Err(Physics2DError::BodyNotFound { slot });
            }
            (at, index) = (next, index + 1);
        }
        Ok(())
    }

    /// Checks the record at `at` and returns where the next one starts.
    fn check_body_record(
        &self,
        buffer: &[u32],
        words: &[u32],
        at: usize,
        slots: &mut FxHashSet<u32>,
    ) -> Result<usize, Reject> {
        let head = words[at..].first_chunk::<BODY_WORDS>().ok_or(Reject::Cut)?;
        let start = at + BODY_WORDS;
        let end = (head[BODY_COLLIDERS] as usize)
            .checked_mul(COLLIDER_WORDS)
            .and_then(|length| start.checked_add(length))
            .filter(|&end| end <= words.len())
            .ok_or(Reject::Cut)?;
        let add = head[BODY_FLAGS] & BODY_FLAG_ADD != 0;
        // A slot the buffer already has is `SlotRepeated`, below.
        if !add && !slots.contains(&head[BODY_SLOT]) && self.contains_body(head[BODY_SLOT]) {
            return Err(Reject::SlotTaken);
        }
        if head[BODY_KIND] > 2 {
            return Err(Reject::UnknownBodyKind);
        }
        let float = |word: usize| f32::from_bits(head[word]);
        let posed = head[BODY_FLAGS] & BODY_FLAG_POSE != 0;
        let position = [BODY_X, BODY_Y].map(|word| if posed { float(word) } else { 0.0 });
        let damped = [BODY_MASS, BODY_LINEAR_DAMPING, BODY_ANGULAR_DAMPING].map(float);
        let others = [BODY_GRAVITY_SCALE, BODY_VX, BODY_VY].map(float);
        let mut all = damped.iter().chain(&others).chain(&position);
        if all.any(|value| !value.is_finite()) {
            return Err(Reject::Value(InvalidColliderReason::NonFinite));
        }
        if damped.iter().any(|&value| value < 0.0) {
            return Err(Reject::Value(InvalidColliderReason::Negative));
        }
        if position.iter().any(|value| value.abs() > MAX_WORLD_EXTENT) {
            return Err(Reject::Value(InvalidColliderReason::TooLarge));
        }
        // The last id stays under `u32::MAX`, which means "no id".
        if add
            && head[BODY_FIRST_COLLIDER]
                .checked_add(head[BODY_COLLIDERS])
                .is_none()
        {
            return Err(Reject::Value(InvalidColliderReason::TooLarge));
        }
        for part in words[start..end].as_chunks::<COLLIDER_WORDS>().0 {
            drop(record_collider(part, 0, buffer, words.len())?);
        }
        if !slots.insert(head[BODY_SLOT]) {
            return Err(Reject::SlotRepeated);
        }
        Ok(end)
    }

    /// The raw handle of the body of `slot`.
    pub(crate) fn raw_body_handle(&self, slot: u32) -> Result<u32, Physics2DError> {
        let handle = self.entity_to_body.get(&slot);
        let handle = handle.ok_or(Physics2DError::BodyNotFound { slot })?;
        Ok(handle.0.into_raw_parts().0)
    }

    /// Adds the checked collider records of `buffer[colliders]` to the body of `handle`; their
    /// ids count up from `first`. Their points are after the `records` words.
    /// A body with its own `total_mass` takes them at density 0, so they only give it a shape.
    pub(crate) fn add_record_colliders(
        &mut self,
        handle: u32,
        buffer: &[u32],
        colliders: std::ops::Range<usize>,
        records: usize,
        first: u32,
        total_mass: bool,
    ) -> Result<(), Physics2DError> {
        let parts = buffer[colliders].as_chunks::<COLLIDER_WORDS>().0;
        for (index, part) in parts.iter().enumerate() {
            // Checked by `check_body_records`, so no record is refused and no id overflows.
            let id = first + index as u32;
            if let Ok((shape, mut opts, mut bare)) = record_collider(part, id, buffer, records) {
                if total_mass {
                    // A given 0 counts as left out, so that a zone at 0 changes nothing.
                    bare |= opts.density == 0.0;
                    opts.density = 0.0;
                }
                self.insert_collider(handle, shape, opts, bare)?;
            }
        }
        let found = self.handle_by_raw.get(&handle).copied();
        if let Some(body) = found.and_then(|found| self.rigid_body_set.get_mut(found)) {
            if !body.is_enabled() {
                // Rapier hands a body's disabled state to its colliders only when that state
                // changes: change it again, or the new ones touch things before the wake. No
                // recount here, it would skip the disabled colliders: the wake counts the mass.
                body.set_enabled(true);
                body.set_enabled(false);
            } else if total_mass {
                // Rapier counts a body's own mass at the next step: count it now.
                body.recompute_mass_properties_from_colliders(&self.collider_set);
            }
        }
        Ok(())
    }
}

/// The shape and the options of one collider record, and whether it gave no density. A ball does not read its second size; a
/// polygon and a polyline read their two words as where their points are in `buffer`.
fn record_collider(
    part: &[u32],
    collider_id: u32,
    buffer: &[u32],
    records: usize,
) -> Result<(ColliderBuilder, ColliderOptions, bool), Reject> {
    let kind = part[COLLIDER_KIND];
    if kind > POLYLINE {
        return Err(Reject::Value(InvalidColliderReason::UnknownShapeKind));
    }
    let float = |word: usize| f32::from_bits(part[word]);
    let (a, b, points) = match kind {
        POLYGON | POLYLINE => {
            let (start, count) = (part[COLLIDER_A], part[COLLIDER_B]);
            (0.0, 0.0, record_points(buffer, records, start, count)?)
        }
        1 => (float(COLLIDER_A), 0.0, Vec::new()),
        _ => (float(COLLIDER_A), float(COLLIDER_B), Vec::new()),
    };
    let opts = ColliderOptions {
        material: crate::physics2d::components::PhysicsMaterial {
            friction: float(COLLIDER_FRICTION),
            restitution: float(COLLIDER_RESTITUTION),
        },
        is_sensor: part[COLLIDER_FLAGS] & COLLIDER_FLAG_SENSOR != 0,
        density: float(COLLIDER_DENSITY),
        groups: crate::physics2d::components::CollisionGroups {
            membership: part[COLLIDER_MEMBERSHIP],
            filter: part[COLLIDER_FILTER],
        },
        collider_id,
        offset_x: float(COLLIDER_OFFSET_X),
        offset_y: float(COLLIDER_OFFSET_Y),
        is_one_way: part[COLLIDER_FLAGS] & COLLIDER_FLAG_ONE_WAY != 0,
    };
    if let Err(Physics2DError::InvalidCollider { reason }) = check_capsule(a, b, &opts) {
        return Err(Reject::Value(reason));
    }
    let shape = match kind {
        0 => ColliderBuilder::cuboid(a, b),
        1 => ColliderBuilder::ball(a),
        2 => ColliderBuilder::capsule_y(b, a),
        _ => points_shape(kind == POLYGON, points).map_err(Reject::Value)?,
    };
    let left_out = part[COLLIDER_FLAGS] & COLLIDER_FLAG_DENSITY_LEFT_OUT != 0;
    Ok((shape, opts, left_out))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ecs::entity::EntityManager;
    use crate::link::Physics2DLink;
    use crate::transform::TransformSystem;

    #[test]
    fn ccd_word_vs_world() -> Result<(), Physics2DError> {
        let mut link = Physics2DLink::new();
        link.init(0.0, 0.0, None)?;
        let world = link
            .world_mut()
            .ok_or(Physics2DError::WorldNotInitialized)?;
        world.set_global_ccd_enabled(true);
        // Slot 0 says nothing, slot 1 says off, slot 2 says on.
        let flags = [0, BODY_FLAG_CCD_SET, BODY_FLAG_CCD_SET | BODY_FLAG_CCD_ON];
        let mut words = [0; 3 * BODY_WORDS];
        for (slot, record) in words.as_chunks_mut::<BODY_WORDS>().0.iter_mut().enumerate() {
            (record[BODY_SLOT], record[BODY_FLAGS]) = (slot as u32, flags[slot]);
        }
        link.reserve_body_buffer(words.len() as u32);
        link.body_buffer_mut().copy_from_slice(&words);
        let (mut nodes, entities) = (TransformSystem::new(), EntityManager::new(8));
        link.build_bodies(words.len() as u32, &mut nodes, &entities)?;
        let world = link
            .world_mut()
            .ok_or(Physics2DError::WorldNotInitialized)?;
        let ccd = [0, 1, 2].map(|slot| {
            let body = world.entity_to_body.get(&slot);
            body.and_then(|&handle| world.rigid_body_set.get(handle))
                .map(|body| body.is_ccd_enabled())
        });
        assert_eq!(ccd, [Some(true), Some(false), Some(true)]);
        Ok(())
    }
}
