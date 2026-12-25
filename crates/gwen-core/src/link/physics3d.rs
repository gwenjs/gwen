//! The 3D physics state of one engine.

mod build;

use crate::ecs::entity::{EntityId, EntityManager};
use crate::ecs::error::CoreError;
use crate::physics3d::pathfinding::NavState3D;
use crate::physics3d::{Physics3DError, PhysicsWorld3D};
use crate::shared_buffer::SharedBuffers;
use crate::transform3d::{Quat, Transform3D, TransformSystem3D, Vec3};

/// 3D physics state of one engine: the world and its navigation state, absent until the first init.
pub struct Physics3DLink {
    pub(crate) world: Option<PhysicsWorld3D>,
    /// Grid and path buffer. Present exactly when `world` is.
    nav: Option<NavState3D>,
    /// The build buffer, at the length last reserved.
    body_words: Vec<u32>,
}

impl Physics3DLink {
    /// A link with no world.
    pub fn new() -> Self {
        Self {
            world: None,
            nav: None,
            body_words: Vec::new(),
        }
    }

    /// Replaces the world and the navigation state: the grid is dropped, the path buffer is new.
    pub fn init(&mut self, gx: f32, gy: f32, gz: f32) {
        self.world = Some(PhysicsWorld3D::new(gx, gy, gz));
        self.nav = Some(NavState3D::new());
    }

    /// Freezes or unfreezes the body in `slot`. No world or no body does nothing.
    pub fn set_body_dormant(&mut self, slot: u32, dormant: bool) {
        if let Some(world) = self.world.as_mut() {
            world.set_body_dormant(slot, dormant);
        }
    }

    /// Mutably borrows the navigation state, or refuses when there is no world.
    fn nav_mut(&mut self) -> Result<&mut NavState3D, Physics3DError> {
        self.nav.as_mut().ok_or(Physics3DError::WorldNotInitialized)
    }

    /// Borrows the navigation state, or refuses when there is no world.
    fn nav(&self) -> Result<&NavState3D, Physics3DError> {
        self.nav.as_ref().ok_or(Physics3DError::WorldNotInitialized)
    }

    /// Uploads a navigation grid. Refused with `WorldNotInitialized` before the grid is checked.
    #[allow(clippy::too_many_arguments, reason = "flat wasm-bindgen ABI")]
    pub(crate) fn init_navgrid(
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
        self.nav_mut()?.init_grid(
            cells, width, height, depth, cell_size, origin_x, origin_y, origin_z,
        )
    }

    /// Finds a path on the uploaded grid and writes it into the path buffer.
    pub(crate) fn find_path(
        &mut self,
        from: (f32, f32, f32),
        to: (f32, f32, f32),
    ) -> Result<usize, Physics3DError> {
        self.nav_mut()?.find_path(from, to)
    }

    /// Waypoints of the last search, three `f32` values per node.
    pub(crate) fn path_buffer(&self) -> Result<&[f32], Physics3DError> {
        Ok(self.nav()?.path_buffer())
    }

    /// Pointer to the path buffer.
    pub(crate) fn path_buffer_ptr(&self) -> Result<*const f32, Physics3DError> {
        Ok(self.nav()?.path_buffer_ptr())
    }

    /// Borrows the world, or refuses when it has not been initialised.
    pub(crate) fn world(&self) -> Result<&PhysicsWorld3D, Physics3DError> {
        self.world
            .as_ref()
            .ok_or(Physics3DError::WorldNotInitialized)
    }

    /// Mutably borrows the world, or refuses when it has not been initialised.
    pub fn world_mut(&mut self) -> Result<&mut PhysicsWorld3D, Physics3DError> {
        self.world
            .as_mut()
            .ok_or(Physics3DError::WorldNotInitialized)
    }

    /// Steps by `delta` seconds: a body built without a pose first takes the world pose of its
    /// node; then each dynamic body writes its pose into an existing 3D node.
    pub fn step(
        &mut self,
        delta: f32,
        nodes: &mut TransformSystem3D,
        entities: &EntityManager,
    ) -> Result<(), Physics3DError> {
        let poses = {
            let world = self.world_mut()?;
            world.place_pending(delta, |slot| {
                let entity = EntityId::from_parts(slot, generation(entities, slot));
                nodes.folded_pose(entity)
            })?;
            world.step(delta)?;
            world.take_filled_dynamic_poses()
        };
        for (index, pose) in &poses {
            let entity = EntityId::from_parts(*index, generation(entities, *index));
            let Some(node) = nodes.get_transform_mut(entity) else {
                continue;
            };
            let rooted = node.parent().is_none();
            node.set_position(Vec3::new(pose[0], pose[1], pose[2]));
            node.set_rotation(Quat::new(pose[3], pose[4], pose[5], pose[6]));
            if rooted {
                nodes.refresh_root(entity);
            }
        }
        if let Some(world) = self.world.as_mut() {
            world.restore_dynamic_pose_scratch(poses);
        }
        Ok(())
    }

    /// Adds a body, then a root node when the entity is alive and has none.
    /// Refused with `WorldNotInitialized`, `InvalidBodyKind`, `BodyAlreadyExists`, in that order;
    /// a refusal creates no node.
    #[allow(clippy::too_many_arguments, reason = "flat wasm-bindgen ABI")]
    pub fn add_body(
        &mut self,
        entity_index: u32,
        x: f32,
        y: f32,
        z: f32,
        kind: u8,
        mass: f32,
        linear_damping: f32,
        angular_damping: f32,
        nodes: &mut TransformSystem3D,
        entities: &EntityManager,
    ) -> Result<bool, Physics3DError> {
        let Some(world) = self.world.as_mut() else {
            return Err(Physics3DError::WorldNotInitialized);
        };
        check_kind(kind)?;
        if world.has_body(entity_index) {
            return Err(Physics3DError::BodyAlreadyExists { slot: entity_index });
        }
        world.add_body(
            entity_index,
            x,
            y,
            z,
            kind,
            mass,
            linear_damping,
            angular_damping,
        );
        let position = Vec3::new(x, y, z);
        add_node(entity_index, position, Quat::IDENTITY, nodes, entities);
        Ok(true)
    }

    /// Writes the entity indices that overlap a shape into the shared allocation at `out_ptr`;
    /// returns how many. The check runs before the slice is built.
    #[allow(clippy::too_many_arguments, reason = "flat wasm-bindgen ABI")]
    pub(crate) fn overlap_shape(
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
        buffers: &mut SharedBuffers,
    ) -> Result<u32, Physics3DError> {
        let Some(world) = self.world.as_ref() else {
            return Err(Physics3DError::WorldNotInitialized);
        };
        let out = buffers
            .u32_slots_mut(out_ptr as usize, max_results)
            .map_err(Physics3DError::Core)?;
        Ok(world.overlap_shape(
            pos_x, pos_y, pos_z, rot_x, rot_y, rot_z, rot_w, shape_type, p0, p1, p2, layers, mask,
            out, ignore,
        ))
    }

    /// Checks that `ptr` starts a live shared allocation of at least `count` `u32` slots.
    /// The refusal `len` is 0 for a bad start, else the recorded byte length.
    pub(crate) fn check_shared_u32_slots(
        &self,
        ptr: usize,
        count: u32,
        buffers: &SharedBuffers,
    ) -> Result<(), Physics3DError> {
        let Some((len, _)) = buffers.recorded(ptr) else {
            return Err(Physics3DError::Core(CoreError::InvalidSharedBuffer {
                ptr,
                len: 0,
            }));
        };
        if u64::from(count) * 4 > len as u64 {
            return Err(Physics3DError::Core(CoreError::InvalidSharedBuffer {
                ptr,
                len,
            }));
        }
        Ok(())
    }
}

/// Adds a root node at the pose when the entity of `slot` is alive and has none.
fn add_node(
    slot: u32,
    position: Vec3,
    rotation: Quat,
    nodes: &mut TransformSystem3D,
    entities: &EntityManager,
) {
    let entity = EntityId::from_parts(slot, generation(entities, slot));
    if entities.is_alive(entity) {
        nodes.add_transform(entity, Transform3D::new(position, rotation, Vec3::ONE));
    }
}

/// Refuses a body kind that is not 0 (fixed), 1 (dynamic) or 2 (kinematic).
fn check_kind(kind: u8) -> Result<(), Physics3DError> {
    if kind > 2 {
        return Err(Physics3DError::InvalidBodyKind { kind });
    }
    Ok(())
}

/// Generation of `slot`, as `get_entity_generation` answers it.
fn generation(entities: &EntityManager, slot: u32) -> u32 {
    entities.get_generation(slot).unwrap_or(u32::MAX)
}

impl Default for Physics3DLink {
    fn default() -> Self {
        Self::new()
    }
}
