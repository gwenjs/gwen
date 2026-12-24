//! Reads the records of a build buffer (`body_record`): every check, nothing is built.

use super::validate::{check_collider_density, check_rotation};
use super::*;
use crate::physics3d::body_record::*;
use crate::physics3d::error::BodyRecordReject as Reject;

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
            check_record_collider(part)?;
        }
        if !slots.insert(head[BODY_SLOT]) {
            return Err(Reject::SlotRepeated);
        }
        Ok(end)
    }
}

/// The reason of a collider check, as the reason of a record.
fn value_reject(checked: Result<(), Physics3DError>) -> Result<(), Reject> {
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

/// The numbers of one collider record. A ball reads one size, a capsule two, a box three.
fn check_record_collider(part: &[u32; COLLIDER_WORDS]) -> Result<(), Reject> {
    let sizes: &[usize] = match part[COLLIDER_KIND] {
        0 => &[COLLIDER_A, COLLIDER_B, COLLIDER_C],
        1 => &[COLLIDER_A],
        2 => &[COLLIDER_A, COLLIDER_B],
        _ => return Err(Reject::Value(InvalidColliderReason::UnknownShapeKind)),
    };
    let float = |word: usize| f32::from_bits(part[word]);
    for &word in sizes {
        value_reject(check_collider_size(float(word)))?;
    }
    value_reject(check_collider_params(&ColliderParams {
        offset_x: float(COLLIDER_OFFSET_X),
        offset_y: float(COLLIDER_OFFSET_Y),
        offset_z: float(COLLIDER_OFFSET_Z),
        is_sensor: part[COLLIDER_FLAGS] & COLLIDER_FLAG_SENSOR != 0,
        friction: float(COLLIDER_FRICTION),
        restitution: float(COLLIDER_RESTITUTION),
        layer_bits: part[COLLIDER_MEMBERSHIP],
        mask_bits: part[COLLIDER_FILTER],
        collider_id: 0,
    }))?;
    value_reject(check_collider_density(float(COLLIDER_DENSITY)))
}
