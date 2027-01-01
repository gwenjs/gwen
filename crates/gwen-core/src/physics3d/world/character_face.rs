//! The turn a hero is asked for, given to its body at the first step where it fits.

use super::character_hull::{turned_off, Hull};
use super::*;

impl PhysicsWorld3D {
    /// Asks the hero of `entity_index` to look along `(x, z)`, its front being +Z. The next step
    /// turns its body, or the first one where the turn fits. `(0, 0)` asks nothing, and leaves a
    /// wish that waits.
    ///
    /// # Errors
    /// [`Physics3DError::CharacterControllerNotFound`] without a controller,
    /// [`Physics3DError::InvalidQuery`] when `x` or `z` is not finite. A refusal changes nothing.
    pub fn character_face(
        &mut self,
        entity_index: u32,
        x: f32,
        z: f32,
    ) -> Result<(), Physics3DError> {
        let missing = Physics3DError::CharacterControllerNotFound { slot: entity_index };
        let character = self.cc_controllers.get_mut(&entity_index).ok_or(missing)?;
        for (field, value) in [("x", x), ("z", z)] {
            if !value.is_finite() {
                return Err(Physics3DError::InvalidQuery { field, value });
            }
        }
        if x != 0.0 || z != 0.0 {
            character.facing = Some(Rotation::from_rotation_y(x.atan2(z)));
        }
        Ok(())
    }

    /// Drops the wish of the hero of `entity_index`, if it has one.
    pub(crate) fn forget_face(&mut self, entity_index: u32) {
        if let Some(character) = self.cc_controllers.get_mut(&entity_index) {
            character.facing = None;
        }
    }

    /// Before the pipeline: gives each wish that fits to the next pose of its body, place kept.
    /// A look is at where the others go at this step: of two heroes that would turn into each
    /// other, one turns and the other waits.
    pub(super) fn turn_characters(&mut self) {
        let PhysicsWorld3D {
            cc_controllers,
            entity_handles,
            rigid_body_set,
            collider_set,
            ..
        } = self;
        for (slot, character) in cc_controllers {
            let Some(facing) = character.facing else {
                continue;
            };
            let Some(&handle) = entity_handles.get(slot) else {
                continue;
            };
            if !fits(rigid_body_set, collider_set, handle, facing) {
                continue;
            }
            if let Some(body) = rigid_body_set.get_mut(handle) {
                body.set_next_kinematic_rotation(facing);
            }
            character.facing = None;
        }
    }
}

/// Says whether the hull of `handle`, turned to `facing` at the next place of its body, overlaps
/// no static or kinematic solid, at its next place too, that the hull does not overlap where both
/// are now. A lift that has its hero on it then holds no turn. Sensors, dynamic bodies and
/// excluded groups do not count. Every collider of the world is looked at, not the broad phase:
/// that one does not know a wall made or moved since the last step.
fn fits(
    bodies: &RigidBodySet,
    colliders: &ColliderSet,
    handle: RigidBodyHandle,
    facing: Rotation,
) -> bool {
    let Some(body) = bodies.get(handle) else {
        return true;
    };
    let now = *body.position();
    let mut next = *body.next_position();
    // A hero that keeps its direction asks the world nothing.
    if next.rotation == facing {
        return true;
    }
    let Some(hull) = Hull::first(colliders, body.colliders()) else {
        return true;
    };
    // Nor does a round one that stands upright: its turn moves no point of it.
    if now.rotation.x == 0.0 && now.rotation.z == 0.0 && hull.is_round_about_y() {
        return true;
    }
    next.rotation = facing;
    let unseen = QueryFilterFlags::EXCLUDE_SENSORS | QueryFilterFlags::EXCLUDE_DYNAMIC;
    let filter = QueryFilter::from(unseen)
        .exclude_rigid_body(handle)
        .groups(hull.groups());
    let area = hull.bounds(&next);
    !colliders.iter().any(|(other, collider)| {
        let parent = collider.parent().and_then(|h| bodies.get(h));
        if !filter.test(bodies, other, collider)
            || turned_off(collider)
            || parent.is_some_and(|body| !body.is_enabled())
        {
            return false;
        }
        // From the body: the collider of a body that was moved follows at the step only.
        let held = parent.zip(collider.position_wrt_parent());
        let alone = *collider.position();
        let here = held.map_or(alone, |(body, local)| body.position() * local);
        // The hero is looked at where it goes, so the others are too.
        let there = held.map_or(alone, |(body, local)| body.next_position() * local);
        let shape = collider.shape();
        area.intersects(&shape.compute_aabb(&there))
            && hull.overlaps(&next, (&there, shape))
            && !hull.overlaps(&now, (&here, shape))
    })
}
