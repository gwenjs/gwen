use super::*;

impl PhysicsWorld3D {
    // ── Kinematic body control ────────────────────────────────────────────────

    /// Set the target position and orientation of a kinematic body.
    ///
    /// Rapier interpolates between the current and next position to compute
    /// velocity, ensuring smooth collision response for kinematic bodies.
    /// Has no effect on Fixed or Dynamic bodies.
    ///
    /// # Arguments
    /// * `entity_index`    — ECS entity slot index.
    /// * `px/py/pz`        — Target world-space position.
    /// * `qx/qy/qz/qw`    — Target orientation (unit quaternion, xyzw order).
    ///
    /// # Returns
    /// `true` on success, `false` if the entity has no registered body.
    #[allow(clippy::too_many_arguments, reason = "flat wasm-bindgen ABI")]
    pub fn set_kinematic_position(
        &mut self,
        entity_index: u32,
        px: f32,
        py: f32,
        pz: f32,
        qx: f32,
        qy: f32,
        qz: f32,
        qw: f32,
    ) -> bool {
        let Some(&handle) = self.entity_handles.get(&entity_index) else {
            return false;
        };
        let Some(body) = self.rigid_body_set.get_mut(handle) else {
            return false;
        };
        let rotation = Rotation::from_xyzw(qx, qy, qz, qw).normalize();
        let iso = Pose::from_parts(Vector::new(px, py, pz), rotation);
        // Rapier writes a kinematic target alone: only there does it replace the node pose.
        if body.is_kinematic() {
            self.pending_poses.remove(&entity_index);
        }
        body.set_next_kinematic_position(iso);
        true
    }

    /// Integrate the positions of N 3D kinematic bodies in one pass.
    ///
    /// For each body `i`, computes:
    /// `new_pos = current_pos + (vx[i], vy[i], vz[i]) * dt`
    /// The current orientation is preserved unchanged.
    ///
    /// Lengths of `slots`, `vx`, `vy`, and `vz` must be equal. A mismatch returns before any
    /// body moves. Bodies not found by their slot index are silently skipped.
    ///
    /// # Arguments
    /// * `slots` — Entity indices. Must have the same length as `vx`, `vy`, `vz`.
    /// * `vx`, `vy`, `vz` — Desired velocity components in m/s.
    /// * `dt` — Delta time in seconds.
    ///
    /// # Returns
    /// Number of bodies actually updated.
    ///
    /// # Errors
    /// Returns [`Physics3DError::BufferLengthMismatch`] when `vx`, `vy` or `vz` has a different
    /// length from `slots`. They are checked in that order.
    pub fn bulk_step_kinematics(
        &mut self,
        slots: &[u32],
        vx: &[f32],
        vy: &[f32],
        vz: &[f32],
        dt: f32,
    ) -> Result<u32, Physics3DError> {
        check_bulk_len("vx", slots.len(), vx.len())?;
        check_bulk_len("vy", slots.len(), vy.len())?;
        check_bulk_len("vz", slots.len(), vz.len())?;
        let mut updated = 0u32;
        for i in 0..slots.len() {
            let Some(&handle) = self.entity_handles.get(&slots[i]) else {
                continue;
            };
            let Some(body) = self.rigid_body_set.get_mut(handle) else {
                continue;
            };
            let pos = *body.position();
            let iso = Pose::from_parts(
                Vector::new(
                    pos.translation.x + vx[i] * dt,
                    pos.translation.y + vy[i] * dt,
                    pos.translation.z + vz[i] * dt,
                ),
                pos.rotation,
            );
            body.set_next_kinematic_position(iso);
            updated += 1;
        }
        Ok(updated)
    }

    /// Integrate the orientations of N 3D kinematic bodies in one pass.
    ///
    /// Applies first-order quaternion integration:
    /// `dq = 0.5 * [wx, wy, wz, 0] * q * dt`, then normalises.
    /// The current position is preserved unchanged.
    ///
    /// Lengths of `slots`, `wx`, `wy`, and `wz` must be equal. A mismatch returns before any
    /// body moves. Bodies not found by their slot index are silently skipped.
    ///
    /// # Arguments
    /// * `slots` — Entity indices.
    /// * `wx`, `wy`, `wz` — Angular velocity components in rad/s (world-space).
    /// * `dt` — Delta time in seconds.
    ///
    /// # Returns
    /// Number of bodies actually updated.
    ///
    /// # Errors
    /// Returns [`Physics3DError::BufferLengthMismatch`] when `wx`, `wy` or `wz` has a different
    /// length from `slots`. They are checked in that order.
    pub fn bulk_step_kinematic_rotations(
        &mut self,
        slots: &[u32],
        wx: &[f32],
        wy: &[f32],
        wz: &[f32],
        dt: f32,
    ) -> Result<u32, Physics3DError> {
        check_bulk_len("wx", slots.len(), wx.len())?;
        check_bulk_len("wy", slots.len(), wy.len())?;
        check_bulk_len("wz", slots.len(), wz.len())?;
        let mut updated = 0u32;
        for i in 0..slots.len() {
            let Some(&handle) = self.entity_handles.get(&slots[i]) else {
                continue;
            };
            let Some(body) = self.rigid_body_set.get_mut(handle) else {
                continue;
            };
            let pos = *body.position();
            let q = pos.rotation;
            let hdt = 0.5 * dt;
            let nqx = q.x + hdt * (wx[i] * q.w + wy[i] * q.z - wz[i] * q.y);
            let nqy = q.y + hdt * (-wx[i] * q.z + wy[i] * q.w + wz[i] * q.x);
            let nqz = q.z + hdt * (wx[i] * q.y - wy[i] * q.x + wz[i] * q.w);
            let nqw = q.w + hdt * (-wx[i] * q.x - wy[i] * q.y - wz[i] * q.z);
            let rotation = Rotation::from_xyzw(nqx, nqy, nqz, nqw).normalize();
            let iso = Pose::from_parts(pos.translation, rotation);
            body.set_next_kinematic_position(iso);
            updated += 1;
        }
        Ok(updated)
    }
}
