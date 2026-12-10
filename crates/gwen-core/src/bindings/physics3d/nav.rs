use super::super::{Engine, Physics3DError};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
impl Engine {
    // ─── Physics 3D — Pathfinding (RFC pathfinding-3d) ───────────────────────

    /// Upload a voxel navigation grid for 3D A* pathfinding.
    ///
    /// `cells` is moved into the world's grid. The function does not copy those bytes.
    /// The world is checked first. The dimensions and the byte length are checked by
    /// `init_navgrid_3d`, which this export forwards to.
    ///
    /// # Arguments
    /// * `cells`     — Flat `u8` cell array. Its length must equal `width * height * depth`.
    /// * `width`     — Cell count along X.
    /// * `height`    — Cell count along Y.
    /// * `depth`     — Cell count along Z.
    /// * `cell_size` — World-space size of one cubic cell in metres.
    /// * `origin_x`  — World-space X origin of the first cell.
    /// * `origin_y`  — World-space Y origin of the first cell.
    /// * `origin_z`  — World-space Z origin of the first cell.
    ///
    /// # Errors
    /// `WorldNotInitialized` when `physics3d_init` has not run. It wins over `InvalidNavGrid`.
    /// `InvalidNavGrid` when a dimension is zero, the cell count overflows, the cell count is
    /// above `MAX_NAVGRID_CELLS`, or the number of cell bytes differs from the cell count.
    /// A dimension error wins over a length error. A refusal keeps the grid that was uploaded before.
    #[allow(clippy::too_many_arguments, reason = "flat wasm-bindgen ABI")]
    pub fn physics3d_init_navgrid_3d(
        &mut self,
        cells: Vec<u8>,
        width: u32,
        height: u32,
        depth: u32,
        cell_size: f32,
        origin_x: f32,
        origin_y: f32,
        origin_z: f32,
    ) -> Result<(), Physics3DError> {
        let world = self.world3d_mut()?;
        crate::physics3d::pathfinding::init_navgrid_3d(
            world.nav_grid_mut(),
            Some(cells),
            width,
            height,
            depth,
            cell_size,
            origin_x,
            origin_y,
            origin_z,
        )
    }

    /// Find a path in the uploaded 3D voxel grid using A*.
    ///
    /// Returns the number of waypoints written to this world's path buffer.
    /// Read the results via [`physics3d_get_path_buffer_ptr_3d`].
    ///
    /// # Arguments
    /// * `from_x/from_y/from_z` — World-space start position.
    /// * `to_x/to_y/to_z`       — World-space goal position.
    ///
    /// # Returns
    /// Waypoint count.
    ///
    /// # Errors
    /// `WorldNotInitialized` when `physics3d_init` has not run.
    /// `NavGridNotInitialized` when no grid has been uploaded.
    /// `InvalidPathRequest` when a rounded cell coordinate is not finite or is past
    /// `MAX_PATH_COORD`. A refusal does not write the path buffer.
    pub fn physics3d_find_path_3d(
        &mut self,
        from_x: f32,
        from_y: f32,
        from_z: f32,
        to_x: f32,
        to_y: f32,
        to_z: f32,
    ) -> Result<u32, Physics3DError> {
        let world = self.world3d_mut()?;
        world
            .find_path((from_x, from_y, from_z), (to_x, to_y, to_z))
            .map(|count| count as u32)
    }

    /// Returns the WASM linear-memory pointer to this world's 3D path buffer.
    ///
    /// Each waypoint is three consecutive `f32` values `(x, y, z)`.
    /// The buffer is allocated once in [`PhysicsWorld3D::new`].
    /// Wrap the pointer in a `Float32Array` view over WASM linear memory.
    ///
    /// # Errors
    /// `WorldNotInitialized` when `physics3d_init` has not run.
    pub fn physics3d_get_path_buffer_ptr_3d(&mut self) -> Result<u32, Physics3DError> {
        let world = self.world3d()?;
        Ok(world.path_buffer_ptr() as u32)
    }
}
