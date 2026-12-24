use super::*;
use crate::physics3d::error::BodyRecordReject;

/// Refuse a joint value that is NaN or infinite.
pub(super) fn check_joint_values(values: &[f32]) -> Result<(), Physics3DError> {
    if values.iter().all(|v| v.is_finite()) {
        Ok(())
    } else {
        Err(non_finite_joint())
    }
}

fn non_finite_joint() -> Physics3DError {
    Physics3DError::InvalidJoint {
        reason: InvalidJointReason::NonFinite,
    }
}

/// Refuse a NaN joint limit when limits are used. An infinite side means no limit on that side
/// and keeps body states finite, so it is accepted. Unused limits are never read.
pub(super) fn check_joint_limits(use_limits: bool, limits: [f32; 2]) -> Result<(), Physics3DError> {
    if use_limits && limits.iter().any(|v| v.is_nan()) {
        return Err(non_finite_joint());
    }
    Ok(())
}

fn invalid_collider(reason: InvalidColliderReason) -> Physics3DError {
    Physics3DError::InvalidCollider { reason }
}

/// Refuse NaN and infinity. A NaN collider parameter makes rapier produce NaN body positions.
pub(super) fn check_collider_coefficient(value: f32) -> Result<(), Physics3DError> {
    if value.is_finite() {
        Ok(())
    } else {
        Err(invalid_collider(InvalidColliderReason::NonFinite))
    }
}

/// Refuse a value that is not finite or whose magnitude exceeds [`MAX_COLLIDER_MAGNITUDE`].
pub(super) fn check_collider_coordinate(value: f32) -> Result<(), Physics3DError> {
    check_collider_coefficient(value)?;
    if value.abs() > MAX_COLLIDER_MAGNITUDE {
        return Err(invalid_collider(InvalidColliderReason::TooLarge));
    }
    Ok(())
}

/// Refuse a size (half extent, radius, half height, scale) that is not finite, negative, or too
/// large. Zero is accepted: it does not panic and keeps body positions finite.
pub(super) fn check_collider_size(value: f32) -> Result<(), Physics3DError> {
    check_collider_coefficient(value)?;
    if value < 0.0 {
        return Err(invalid_collider(InvalidColliderReason::Negative));
    }
    check_collider_coordinate(value)
}

/// Refuse a density that is not finite or is negative. A negative density gives a negative mass
/// and NaN body positions.
pub(super) fn check_collider_density(value: f32) -> Result<(), Physics3DError> {
    check_collider_coefficient(value)?;
    if value < 0.0 {
        return Err(invalid_collider(InvalidColliderReason::Negative));
    }
    Ok(())
}

/// Refuse a character controller skin width that parry asserts on: NaN or negative.
///
/// `KinematicCharacterController::move_shape` loosens an AABB by the skin width, and
/// `Aabb::loosened` asserts `amount >= 0.0` (`parry3d-0.31.1` `src/bounding_volume/aabb.rs:1004`).
/// Positive infinity and huge values do not panic (probe: `physics3d_cc_joint_probe.rs`) and
/// stay accepted.
pub(super) fn check_cc_skin_width(value: f32) -> Result<(), Physics3DError> {
    if value.is_nan() {
        return Err(invalid_collider(InvalidColliderReason::NonFinite));
    }
    if value < 0.0 {
        return Err(invalid_collider(InvalidColliderReason::Negative));
    }
    Ok(())
}

/// Refuse the rotation `[x, y, z, w]` of a build record that cannot be normalized.
pub(super) fn check_rotation(rotation: [f32; 4]) -> Result<(), BodyRecordReject> {
    if !rotation.iter().all(|v| v.is_finite()) {
        return Err(BodyRecordReject::Value(InvalidColliderReason::NonFinite));
    }
    let squared: f32 = rotation.iter().map(|v| v * v).sum();
    if squared == 0.0 || squared.is_infinite() {
        return Err(BodyRecordReject::RotationWithoutLength);
    }
    Ok(())
}

/// Validate the offset and the coefficients shared by every collider export.
pub(super) fn check_collider_params(params: &ColliderParams) -> Result<(), Physics3DError> {
    check_collider_coordinate(params.offset_x)?;
    check_collider_coordinate(params.offset_y)?;
    check_collider_coordinate(params.offset_z)?;
    check_collider_coefficient(params.friction)?;
    check_collider_coefficient(params.restitution)
}

/// Refuse a bulk buffer whose length differs from the slot list.
pub(super) fn check_bulk_len(
    buffer: &'static str,
    expected: usize,
    actual: usize,
) -> Result<(), Physics3DError> {
    if expected == actual {
        Ok(())
    } else {
        Err(buffer_mismatch(buffer, expected, actual))
    }
}

pub(super) fn reject_step_delta(delta: f32) -> Result<(), Physics3DError> {
    if delta.is_nan() {
        return Err(Physics3DError::InvalidStepDelta { delta });
    }
    if delta.is_infinite() || delta < 0.0 || delta > 1.0 {
        return Err(Physics3DError::InvalidStepDelta { delta });
    }
    Ok(())
}

/// A direction is unit-less. Each component must be finite, and the three
/// together must not be zero. There is no [`MAX_WORLD_EXTENT`] bound.
///
/// `large_finite_directions_do_not_panic` sent `1e8`, `1e20`, `1e30`,
/// `f32::MAX` and `(f32::MAX, f32::MAX, 0)` through `cast_ray` and `cast_shape`
/// on a floor plus a mesh. None panicked.
pub(super) fn reject_query_direction(dx: f32, dy: f32, dz: f32) -> Result<(), Physics3DError> {
    if !dx.is_finite() {
        return Err(Physics3DError::InvalidQuery {
            field: "dx",
            value: dx,
        });
    }
    if !dy.is_finite() {
        return Err(Physics3DError::InvalidQuery {
            field: "dy",
            value: dy,
        });
    }
    if !dz.is_finite() {
        return Err(Physics3DError::InvalidQuery {
            field: "dz",
            value: dz,
        });
    }
    if dx == 0.0 && dy == 0.0 && dz == 0.0 {
        return Err(Physics3DError::InvalidQuery {
            field: "direction",
            value: 0.0,
        });
    }
    Ok(())
}

pub(super) fn reject_query_max_dist(max_dist: f32) -> Result<(), Physics3DError> {
    if !max_dist.is_finite() || max_dist < 0.0 {
        return Err(Physics3DError::InvalidQuery {
            field: "max_dist",
            value: max_dist,
        });
    }
    Ok(())
}

pub(super) fn translation_leaves_world(x: f32, y: f32, z: f32) -> bool {
    x.abs() > MAX_WORLD_EXTENT || y.abs() > MAX_WORLD_EXTENT || z.abs() > MAX_WORLD_EXTENT
}

pub(super) fn predicted_position_leaves_world(x: f32, y: f32, z: f32) -> bool {
    translation_leaves_world(x, y, z)
}

fn axis_is_zero(value: f32) -> bool {
    value.to_bits() == 0 || value.to_bits() == (-0.0f32).to_bits()
}

fn component_over_largest(value: f32, largest: f32) -> f32 {
    if axis_is_zero(value) {
        0.0
    } else {
        value / largest
    }
}

pub(super) fn linear_speed_exceeds(vx: f32, vy: f32, vz: f32, max_speed: f32) -> bool {
    let largest = vx.abs().max(vy.abs()).max(vz.abs());
    if axis_is_zero(largest) {
        return false;
    }
    let nx = component_over_largest(vx, largest);
    let ny = component_over_largest(vy, largest);
    let nz = component_over_largest(vz, largest);
    let norm = (nx * nx + ny * ny + nz * nz).sqrt();
    largest * norm > max_speed
}

/// Scales `(vx, vy, vz)` onto the sphere of radius `max_speed`.
///
/// The larger component divides every axis first, so a huge finite triple does
/// not overflow to infinity and collapse to zero.
pub(super) fn scale_linvel(vx: f32, vy: f32, vz: f32, max_speed: f32) -> (f32, f32, f32) {
    let largest = vx.abs().max(vy.abs()).max(vz.abs());
    if axis_is_zero(largest) {
        return (0.0, 0.0, 0.0);
    }
    let nx = component_over_largest(vx, largest);
    let ny = component_over_largest(vy, largest);
    let nz = component_over_largest(vz, largest);
    let norm = (nx * nx + ny * ny + nz * nz).sqrt();
    let scaled = max_speed / norm;
    (nx * scaled, ny * scaled, nz * scaled)
}

/// Orders the `[slot, reason]` pairs appended since `start` by ascending slot.
///
/// Insertion sort. No allocation. Called only when this step disabled a body.
pub(super) fn sort_disabled_pairs_by_slot(slots: &mut [u32], start: usize) {
    let mut index = start.saturating_add(2);
    while index + 1 < slots.len() {
        let mut cursor = index;
        while cursor >= start + 2 && slots[cursor] < slots[cursor - 2] {
            slots.swap(cursor - 2, cursor);
            slots.swap(cursor - 1, cursor + 1);
            cursor -= 2;
        }
        index += 2;
    }
}

pub(super) fn disable_recorded(
    rigid_body_set: &mut RigidBodySet,
    disabled_slots: &mut Vec<u32>,
    handle: RigidBodyHandle,
    slot: u32,
    reason: u32,
) {
    if let Some(body) = rigid_body_set.get_mut(handle) {
        body.set_enabled(false);
    }
    disabled_slots.push(slot);
    disabled_slots.push(reason);
}

pub(super) fn buffer_mismatch(
    buffer: &'static str,
    expected: usize,
    actual: usize,
) -> Physics3DError {
    Physics3DError::BufferLengthMismatch {
        buffer,
        expected: bulk_len_u32(expected),
        actual: bulk_len_u32(actual),
    }
}

pub(super) fn reject_query_coordinate(
    field: &'static str,
    value: f32,
) -> Result<(), Physics3DError> {
    if !value.is_finite() {
        return Err(Physics3DError::InvalidQuery { field, value });
    }
    if value.abs() > MAX_WORLD_EXTENT {
        return Err(Physics3DError::InvalidQuery { field, value });
    }
    Ok(())
}

pub(super) fn linear_state_is_non_finite(
    tx: f32,
    ty: f32,
    tz: f32,
    vx: f32,
    vy: f32,
    vz: f32,
) -> bool {
    !tx.is_finite()
        || !ty.is_finite()
        || !tz.is_finite()
        || !vx.is_finite()
        || !vy.is_finite()
        || !vz.is_finite()
}
