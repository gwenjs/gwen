use super::super::{Engine, Physics3DError, PhysicsWorld3D};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
impl Engine {
    // ─── Physics 3D — Spatial queries (RFC-07) ────────────────────────────────

    /// Cast a ray and return the first hit.
    ///
    /// `ignore` is an entity slot whose body is skipped; `u32::MAX` skips nothing.
    ///
    /// # Returns
    /// 9 floats on hit `[1.0, entity, toi, nx, ny, nz, px, py, pz]`, or `[0.0]` on miss.
    ///
    /// # Errors
    /// `WorldNotInitialized` when `physics3d_init` has not run.
    /// `InvalidQuery` (`PHYSICS3D:INVALID_QUERY`) when the origin is not finite or sits outside
    /// `±1e7`, the direction is not finite or is zero, or `max_dist` is not finite or is negative.
    #[allow(clippy::too_many_arguments, reason = "flat wasm-bindgen ABI")]
    pub fn physics3d_cast_ray(
        &self,
        ox: f32,
        oy: f32,
        oz: f32,
        dx: f32,
        dy: f32,
        dz: f32,
        max_dist: f32,
        layers: u32,
        mask: u32,
        solid: bool,
        ignore: u32,
    ) -> Result<Vec<f32>, Physics3DError> {
        let world = self.world3d()?;
        PhysicsWorld3D::reject_cast_ray(ox, oy, oz, dx, dy, dz, max_dist)?;
        Ok(world.cast_ray(
            ox, oy, oz, dx, dy, dz, max_dist, layers, mask, solid, ignore,
        ))
    }

    /// Cast a shape along a direction and return the first collision.
    ///
    /// `ignore` is an entity slot whose body is skipped; `u32::MAX` skips nothing.
    ///
    /// # Returns
    /// 15 floats on hit or `[0.0]` on miss. See [`PhysicsWorld3D::cast_shape`].
    ///
    /// # Errors
    /// `WorldNotInitialized` when `physics3d_init` has not run.
    /// `InvalidCollider` (`PHYSICS3D:INVALID_COLLIDER`) when the pose or a box, ball or capsule
    /// size is refused.
    /// `InvalidQuery` (`PHYSICS3D:INVALID_QUERY`) when the direction or `max_dist` is refused.
    #[allow(clippy::too_many_arguments, reason = "flat wasm-bindgen ABI")]
    pub fn physics3d_cast_shape(
        &self,
        pos_x: f32,
        pos_y: f32,
        pos_z: f32,
        rot_x: f32,
        rot_y: f32,
        rot_z: f32,
        rot_w: f32,
        dir_x: f32,
        dir_y: f32,
        dir_z: f32,
        shape_type: u32,
        p0: f32,
        p1: f32,
        p2: f32,
        max_dist: f32,
        layers: u32,
        mask: u32,
        ignore: u32,
    ) -> Result<Vec<f32>, Physics3DError> {
        let world = self.world3d()?;
        PhysicsWorld3D::reject_cast_shape(
            pos_x, pos_y, pos_z, dir_x, dir_y, dir_z, shape_type, p0, p1, p2, max_dist,
        )?;
        Ok(world.cast_shape(
            pos_x, pos_y, pos_z, rot_x, rot_y, rot_z, rot_w, dir_x, dir_y, dir_z, shape_type, p0,
            p1, p2, max_dist, layers, mask, ignore,
        ))
    }

    /// Find all colliders overlapping a shape, writing entity indices to a WASM memory pointer.
    ///
    /// `ignore` is an entity slot whose body is skipped; `u32::MAX` skips nothing.
    /// The skipped body takes no place in `max_results`.
    ///
    /// `out_ptr` must be the start of a live [`Self::alloc_shared_buffer`] allocation of at
    /// least `max_results * 4` bytes. The check runs before the output slice is built.
    ///
    /// # Returns
    /// Number of overlapping entities written to `out_ptr`.
    ///
    /// # Errors
    /// `WorldNotInitialized` when `physics3d_init` has not run.
    /// `Core(InvalidSharedBuffer)` (`CORE:INVALID_SHARED_BUFFER`) when `out_ptr` is null, is not
    /// the start of a live shared allocation of this engine, or the allocation is shorter than
    /// `max_results * 4` bytes. A refusal writes nothing.
    #[allow(clippy::too_many_arguments, reason = "flat wasm-bindgen ABI")]
    pub fn physics3d_overlap_shape(
        &mut self,
        pos_x: f32,
        pos_y: f32,
        pos_z: f32,
        rot_x: f32,
        rot_y: f32,
        rot_z: f32,
        rot_w: f32,
        shape_type: u32,
        p0: f32,
        p1: f32,
        p2: f32,
        layers: u32,
        mask: u32,
        out_ptr: u32,
        max_results: u32,
        ignore: u32,
    ) -> Result<u32, Physics3DError> {
        self.physics3d.overlap_shape(
            pos_x,
            pos_y,
            pos_z,
            rot_x,
            rot_y,
            rot_z,
            rot_w,
            shape_type,
            p0,
            p1,
            p2,
            layers,
            mask,
            out_ptr,
            max_results,
            ignore,
            &mut self.core.shared_buffers,
        )
    }

    /// Project a world-space point onto the nearest collider.
    ///
    /// # Returns
    /// 6 floats on hit `[1.0, entity, px, py, pz, is_inside]`, or `[0.0]` on miss.
    ///
    /// # Errors
    /// `WorldNotInitialized` when `physics3d_init` has not run.
    /// `InvalidQuery` (`PHYSICS3D:INVALID_QUERY`) when the point is not finite or sits outside
    /// `±1e7`.
    pub fn physics3d_project_point(
        &self,
        px: f32,
        py: f32,
        pz: f32,
        layers: u32,
        mask: u32,
        solid: bool,
    ) -> Result<Vec<f32>, Physics3DError> {
        let world = self.world3d()?;
        PhysicsWorld3D::reject_project_point(px, py, pz)?;
        Ok(world.project_point(px, py, pz, layers, mask, solid))
    }
}
