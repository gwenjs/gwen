//! Reads the records of a build buffer (`body_record`): every check, then one body at a time.

use super::mass;
use super::shapes::{capsule_shape, primitive_shape};
use super::validate::{check_collider_density, check_rotation};
use super::*;
use crate::physics3d::body_record::*;
use crate::physics3d::error::BodyRecordReject as Reject;
use crate::transform3d::{Quat, Vec3};

impl PhysicsWorld3D {
    /// Checks the records of the first `count` words, changing nothing; refuses the first bad one.
    pub(crate) fn check_body_records(
        &self,
        words: &[u32],
        count: usize,
    ) -> Result<(), Physics3DError> {
        let given = &words[..count.min(words.len())];
        let mut slots = FxHashSet::default();
        let (mut at, mut index) = (0, 0);
        while at < count {
            at = self
                .check_body_record(given, at, &mut slots)
                .map_err(|reason| Physics3DError::InvalidBodyRecord { index, reason })?;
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
        if self.has_body(head[BODY_SLOT]) {
            return Err(Reject::SlotTaken);
        }
        if head[BODY_KIND] > 2 {
            return Err(Reject::UnknownBodyKind);
        }
        check_body_values(head)?;
        for part in words[start..end].as_chunks::<COLLIDER_WORDS>().0 {
            drop(record_collider(part, 0)?);
        }
        if !slots.insert(head[BODY_SLOT]) {
            return Err(Reject::SlotRepeated);
        }
        Ok(end)
    }

    /// Builds the body of a record `check_body_records` accepted, with its collider words; the
    /// id of a collider is its index. Returns the start position and rotation of the body.
    pub(crate) fn add_record_body(
        &mut self,
        head: &[u32; BODY_WORDS],
        colliders: &[u32],
    ) -> Result<(Vec3, Quat), Physics3DError> {
        let float = |word: usize| f32::from_bits(head[word]);
        let (slot, kind, flags) = (head[BODY_SLOT], head[BODY_KIND] as u8, head[BODY_FLAGS]);
        let posed = flags & BODY_FLAG_POSE != 0;
        // Without the pose flag the body waits for its node at the origin, not turned.
        let [x, y, z, qx, qy, qz] = [
            BODY_X,
            BODY_Y,
            BODY_Z,
            BODY_ROTATION_X,
            BODY_ROTATION_Y,
            BODY_ROTATION_Z,
        ]
        .map(|word| if posed { float(word) } else { 0.0 });
        let qw = if posed { float(BODY_ROTATION_W) } else { 1.0 };
        let mass = float(BODY_MASS);
        let linear = float(BODY_LINEAR_DAMPING);
        let angular = float(BODY_ANGULAR_DAMPING);
        self.add_body(slot, x, y, z, kind, mass, linear, angular);
        let [vx, vy, vz] = [BODY_VX, BODY_VY, BODY_VZ].map(float);
        let [ax, ay, az] = [BODY_ANGULAR_X, BODY_ANGULAR_Y, BODY_ANGULAR_Z].map(float);
        self.set_body_state(slot, x, y, z, qx, qy, qz, qw, vx, vy, vz, ax, ay, az);
        self.set_gravity_scale(slot, float(BODY_GRAVITY_SCALE));
        if flags & BODY_FLAG_CCD_SET != 0 {
            self.set_ccd_enabled(slot, flags & BODY_FLAG_CCD_ON != 0);
        }
        if flags & BODY_FLAG_FIXED_ROTATION != 0 {
            self.lock_rotations(slot, true, true, true);
        }
        self.set_body_solver_iterations(slot, head[BODY_SOLVER_ITERATIONS]);
        // After `set_body_state`, which ends the wait.
        if !posed {
            self.pending_poses.insert(slot);
        }
        let handle = self.require_body(slot)?;
        let total_mass = kind == 1 && mass > 0.0;
        if let Some(body) = self.rigid_body_set.get_mut(handle).filter(|_| total_mass) {
            body.user_data = TOTAL_MASS;
        }
        for (id, part) in colliders.as_chunks::<COLLIDER_WORDS>().0.iter().enumerate() {
            // Checked by `check_body_records`, so no record is refused here.
            if let Ok((mut shape, params)) = record_collider(part, id as u32) {
                // A given 0 counts as left out on a body with a mass: a zone at 0 changes nothing.
                let zero = total_mass && f32::from_bits(part[COLLIDER_DENSITY]) == 0.0;
                if zero || part[COLLIDER_FLAGS] & COLLIDER_FLAG_DENSITY_LEFT_OUT != 0 {
                    shape.user_data = mass::LEFT_OUT;
                }
                self.insert_collider(slot, params, shape)?;
            }
        }
        // Rapier counts a body's own mass at the next step: count it now.
        if let Some(body) = self.rigid_body_set.get_mut(handle).filter(|_| total_mass) {
            body.recompute_mass_properties_from_colliders(&self.collider_set);
        }
        let turn = Quat::new(qx, qy, qz, qw);
        Ok((Vec3::new(x, y, z), turn))
    }
}

/// The reason of a collider check, as the reason of a record.
fn value_reject<T>(checked: Result<T, Physics3DError>) -> Result<T, Reject> {
    checked.map_err(|error| match error {
        Physics3DError::InvalidCollider { reason } => Reject::Value(reason),
        // The collider checks raise no other error; one would still refuse the record.
        _ => Reject::Value(InvalidColliderReason::NonFinite),
    })
}

/// The numbers of one body record. Without the pose flag, position and rotation are not read.
fn check_body_values(head: &[u32; BODY_WORDS]) -> Result<(), Reject> {
    let float = |word: usize| f32::from_bits(head[word]);
    for word in [BODY_MASS, BODY_LINEAR_DAMPING, BODY_ANGULAR_DAMPING] {
        value_reject(check_collider_density(float(word)))?;
    }
    let free = [BODY_GRAVITY_SCALE, BODY_VX, BODY_VY, BODY_VZ];
    let spin = [BODY_ANGULAR_X, BODY_ANGULAR_Y, BODY_ANGULAR_Z];
    for &word in free.iter().chain(&spin) {
        value_reject(check_collider_coefficient(float(word)))?;
    }
    if head[BODY_FLAGS] & BODY_FLAG_POSE == 0 {
        return Ok(());
    }
    let position = [BODY_X, BODY_Y, BODY_Z].map(float);
    for value in position {
        value_reject(check_collider_coefficient(value))?;
    }
    let [x, y, z] = position;
    if translation_leaves_world(x, y, z) {
        return Err(Reject::Value(InvalidColliderReason::TooLarge));
    }
    let turn = [
        BODY_ROTATION_X,
        BODY_ROTATION_Y,
        BODY_ROTATION_Z,
        BODY_ROTATION_W,
    ];
    check_rotation(turn.map(float))
}

/// The shape and the params of one collider record. A ball reads one size, a capsule two, a box
/// three.
fn record_collider(
    part: &[u32; COLLIDER_WORDS],
    collider_id: u32,
) -> Result<(ColliderBuilder, ColliderParams), Reject> {
    let float = |word: usize| f32::from_bits(part[word]);
    let sizes = [COLLIDER_A, COLLIDER_B, COLLIDER_C].map(float);
    let mut shape = value_reject(primitive_shape(part[COLLIDER_KIND], sizes))?;
    let axis = match part[COLLIDER_FLAGS] & (COLLIDER_FLAG_AXIS_X | COLLIDER_FLAG_AXIS_Z) {
        COLLIDER_FLAG_AXIS_X => 1,
        COLLIDER_FLAG_AXIS_Z => 2,
        _ => 0,
    };
    // Only a capsule has an axis.
    if part[COLLIDER_KIND] == 2 {
        shape = value_reject(capsule_shape(axis, sizes[0], sizes[1]))?;
    }
    let params = ColliderParams {
        offset_x: float(COLLIDER_OFFSET_X),
        offset_y: float(COLLIDER_OFFSET_Y),
        offset_z: float(COLLIDER_OFFSET_Z),
        is_sensor: part[COLLIDER_FLAGS] & COLLIDER_FLAG_SENSOR != 0,
        friction: float(COLLIDER_FRICTION),
        restitution: float(COLLIDER_RESTITUTION),
        layer_bits: part[COLLIDER_MEMBERSHIP],
        mask_bits: part[COLLIDER_FILTER],
        collider_id,
    };
    value_reject(check_collider_params(&params))?;
    let density = float(COLLIDER_DENSITY);
    value_reject(check_collider_density(density))?;
    let hooks = if part[COLLIDER_FLAGS] & COLLIDER_FLAG_ONE_WAY != 0 {
        ActiveHooks::MODIFY_SOLVER_CONTACTS
    } else {
        ActiveHooks::empty()
    };
    let builder = ColliderBuilder::new(shape).density(density);
    Ok((builder.active_hooks(hooks), params))
}
