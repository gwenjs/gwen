//! Reads the records of a build buffer (`body_record`): every check, then the colliders.

use super::colliders::check_capsule;
use super::*;
use crate::physics2d::body_record::*;
use crate::physics2d::error::{BodyRecordReject as Reject, InvalidColliderReason};

impl PhysicsWorld {
    /// Checks the records of the first `count` words, changing nothing; refuses the first bad one.
    pub(crate) fn check_body_records(
        &self,
        words: &[u32],
        count: usize,
    ) -> Result<(), Physics2DError> {
        let given = &words[..count.min(words.len())];
        let mut slots = FxHashSet::default();
        let (mut at, mut index) = (0, 0);
        while at < count {
            at = self
                .check_body_record(given, at, &mut slots)
                .map_err(|reason| Physics2DError::InvalidBodyRecord { index, reason })?;
            index += 1;
        }
        Ok(())
    }

    /// Checks the record at `at` and returns where the next one starts.
    fn check_body_record(
        &self,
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
        if self.contains_body(head[BODY_SLOT]) {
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
        for part in words[start..end].as_chunks::<COLLIDER_WORDS>().0 {
            drop(record_collider(part, 0)?);
        }
        if !slots.insert(head[BODY_SLOT]) {
            return Err(Reject::SlotRepeated);
        }
        Ok(end)
    }

    /// Adds checked collider records to the body of `handle`; the id of a collider is its index.
    /// A body with its own `total_mass` takes them at density 0, so they only give it a shape.
    pub(crate) fn add_record_colliders(
        &mut self,
        handle: u32,
        words: &[u32],
        total_mass: bool,
    ) -> Result<(), Physics2DError> {
        for (id, part) in words.as_chunks::<COLLIDER_WORDS>().0.iter().enumerate() {
            // Checked by `check_body_records`, so no record is refused here.
            if let Ok((shape, mut opts)) = record_collider(part, id as u32) {
                if total_mass {
                    opts.density = 0.0;
                }
                self.insert_collider(handle, shape, opts)?;
            }
        }
        // Rapier counts a body's own mass at the next step: count it now.
        let body = self.handle_by_raw.get(&handle).filter(|_| total_mass);
        if let Some(body) = body.and_then(|&found| self.rigid_body_set.get_mut(found)) {
            body.recompute_mass_properties_from_colliders(&self.collider_set);
        }
        Ok(())
    }
}

/// The shape and the options of one collider record. A ball does not read its second size.
fn record_collider(
    part: &[u32],
    collider_id: u32,
) -> Result<(ColliderBuilder, ColliderOptions), Reject> {
    let kind = part[COLLIDER_KIND];
    if kind > 2 {
        return Err(Reject::Value(InvalidColliderReason::UnknownShapeKind));
    }
    let float = |word: usize| f32::from_bits(part[word]);
    let a = float(COLLIDER_A);
    let b = if kind == 1 { 0.0 } else { float(COLLIDER_B) };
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
        _ => ColliderBuilder::capsule_y(b, a),
    };
    Ok((shape, opts))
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
