//! The 2D physics state of one engine.

mod build;
mod bulk;
mod joint;
mod query;

pub use bulk::{
    physics2d_bulk_apply_impulse, physics2d_bulk_sync_from_rapier, physics2d_bulk_sync_to_rapier,
};

use crate::ecs::entity::{EntityId, EntityManager};
use crate::physics2d::world::PairMeet;
use crate::physics2d::{
    pathfinding::{PathNode, MAX_PATH_NODES},
    pose::{world_pose, PoseBook},
    BodyOptions, BodyType, Physics2DError, PhysicsWorld,
};
use crate::transform::{Transform, TransformSystem};
use crate::transform_math::Vec2;

/// The 17 words of the casts, then the two lists of `physics_move_character`, in one allocation.
#[repr(C)]
struct QueryBuffer {
    words: [u32; 17],
    meets: [[u32; 6]; 16],
    pairs: [PairMeet; 32],
}

/// 2D physics state of one engine: the world, the pose book and three fixed buffers.
pub struct Physics2DLink {
    /// Absent until the first init.
    pub(crate) world: Option<PhysicsWorld>,
    pub(crate) pose_book: PoseBook,
    /// 2D path waypoints. Allocated once in [`Physics2DLink::new`].
    pub(crate) path_buffer: Box<[PathNode; MAX_PATH_NODES]>,
    /// Last 2D body read: `[x, y, rotation]` or `[vx, vy, _]`. Boxed once in
    /// [`Physics2DLink::new`], so its address is fixed for the life of the engine.
    pub(crate) read_scratch: Box<[f32; 3]>,
    /// The numbers of a cast or overlap, then its answer. Boxed once, like `read_scratch`.
    query: Box<QueryBuffer>,
    /// The build buffer, at the length last reserved.
    body_words: Vec<u32>,
    /// The last joint id, kept by `init`: an id comes back only after 2^32 adds.
    last_joint: u32,
}

impl Physics2DLink {
    /// A link with no world, an empty pose book and the fixed buffers allocated.
    pub fn new() -> Self {
        Self {
            world: None,
            pose_book: PoseBook::default(),
            path_buffer: Box::new([PathNode::default(); MAX_PATH_NODES]),
            read_scratch: Box::new([0.0; 3]),
            query: Box::new(QueryBuffer {
                words: [0; 17],
                meets: [[0; 6]; 16],
                pairs: [PairMeet::default(); 32],
            }),
            body_words: Vec::new(),
            last_joint: 0,
        }
    }
}

impl Physics2DLink {
    /// The world, for Rust code that reads or edits colliders. `None` before `init`.
    pub fn world_mut(&mut self) -> Option<&mut PhysicsWorld> {
        self.world.as_mut()
    }

    /// Replaces the world. The checks switch is kept; the pose book is otherwise reset.
    pub fn init(
        &mut self,
        grav_x: f32,
        grav_y: f32,
        length_unit: Option<f32>,
    ) -> Result<(), Physics2DError> {
        let world = PhysicsWorld::with_length_unit(grav_x, grav_y, length_unit.unwrap_or(1.0))?;
        self.world = Some(world);
        let checks = self.pose_book.checks;
        self.pose_book = PoseBook::default();
        self.pose_book.checks = checks;
        Ok(())
    }

    /// Steps by `delta` seconds: pending bodies take their start pose, then bodies write their node.
    pub fn step(
        &mut self,
        delta: f32,
        nodes: &mut TransformSystem,
        entities: &EntityManager,
    ) -> Result<(), Physics2DError> {
        let Some(world) = self.world.as_mut() else {
            return Err(Physics2DError::WorldNotInitialized);
        };
        crate::physics2d::world::reject_step_delta(delta)?;
        self.pose_book.resolve_pending(world, nodes, entities);
        world.prepare_joints();
        world.step(delta)?;
        let mut poses = world.take_filled_poses(self.pose_book.checks);
        self.pose_book.write_back(&mut poses, nodes, entities);
        world.restore_pose_scratch(poses);
        Ok(())
    }

    /// Dev check for a node written under its body.
    pub fn set_transform_checks(&mut self, enabled: u32) {
        self.pose_book.set_checks(enabled != 0);
    }

    /// Drains the slots whose node was written under their body.
    pub fn take_transform_conflicts(&mut self) -> Vec<u32> {
        self.pose_book.take_conflicts()
    }

    /// Adds a body, then a root node when the entity is alive and has none.
    /// Refused with `WorldNotInitialized`, `InvalidBodyKind`, `BodyAlreadyExists`, in that order;
    /// a refusal creates no node.
    #[allow(clippy::too_many_arguments, reason = "flat wasm-bindgen ABI")]
    pub fn add_rigid_body(
        &mut self,
        slot: u32,
        x: Option<f32>,
        y: Option<f32>,
        body_type: u8,
        mass: f32,
        gravity_scale: f32,
        linear_damping: f32,
        angular_damping: f32,
        vx: f32,
        vy: f32,
        ccd_enabled: Option<u32>,
        extra_solver_iters: Option<usize>,
        nodes: &mut TransformSystem,
        entities: &EntityManager,
    ) -> Result<u32, Physics2DError> {
        let Some(world) = self.world.as_mut() else {
            return Err(Physics2DError::WorldNotInitialized);
        };
        let b_type = match body_type {
            0 => BodyType::Fixed,
            1 => BodyType::Dynamic,
            2 => BodyType::Kinematic,
            _ => return Err(Physics2DError::InvalidBodyKind { kind: body_type }),
        };
        let opts = BodyOptions {
            mass,
            gravity_scale,
            linear_damping,
            angular_damping,
            initial_velocity: (vx, vy),
            ccd_enabled: ccd_enabled.map(|v| v != 0),
            additional_solver_iterations: extra_solver_iters,
        };
        let explicit = x.zip(y);
        let (x, y) = explicit.unwrap_or((0.0, 0.0));
        let handle = world.add_rigid_body(slot, x, y, b_type, opts)?;
        self.pose_book.mark_pending(slot, explicit.is_none());
        // The node is created after the add succeeded, so a refusal leaves the hierarchy untouched.
        let entity = EntityId::from_parts(slot, generation(entities, slot));
        if entities.is_alive(entity) && nodes.get_transform(entity).is_none() {
            nodes.add_transform(
                entity,
                Transform {
                    position: Vec2::new(x, y),
                    rotation: 0.0,
                    scale: Vec2::new(1.0, 1.0),
                },
            );
        }
        Ok(handle)
    }

    /// Removes the body in `slot` and its pose record; its node stays.
    pub fn remove_rigid_body(&mut self, slot: u32) -> Result<(), Physics2DError> {
        let Some(world) = self.world.as_mut() else {
            return Err(Physics2DError::WorldNotInitialized);
        };
        if !world.contains_body(slot) {
            return Err(Physics2DError::BodyNotFound { slot });
        }
        world.remove_rigid_body(slot);
        self.pose_book.forget(slot);
        Ok(())
    }

    /// Freezes or unfreezes the body in `slot`. No world or no body does nothing.
    pub fn set_body_dormant(&mut self, slot: u32, dormant: bool) {
        if let Some(world) = self.world.as_mut() {
            world.set_body_dormant(slot, dormant);
        }
    }

    /// Writes `[x, y, rotation]` into the read scratch; `false` means no body.
    pub fn read_position(
        &mut self,
        slot: u32,
        nodes: &TransformSystem,
        entities: &EntityManager,
    ) -> Result<bool, Physics2DError> {
        let Some((x, y, rot)) = self.body_pose(slot, nodes, entities)? else {
            return Ok(false);
        };
        *self.read_scratch = [x, y, rot];
        Ok(true)
    }

    /// Writes `[vx, vy]` into the first two cells of the read scratch; `false` means no body.
    pub fn read_linear_velocity(&mut self, slot: u32) -> Result<bool, Physics2DError> {
        let Some((vx, vy)) = self.body_velocity(slot)? else {
            return Ok(false);
        };
        self.read_scratch[0] = vx;
        self.read_scratch[1] = vy;
        Ok(true)
    }

    /// Address of the read scratch. It does not move for the life of the link.
    pub fn read_scratch_ptr(&self) -> *const f32 {
        self.read_scratch.as_ptr()
    }

    /// Aims the kinematic body in `slot`. A body pending its first step keeps this aim then.
    /// Refused with `WorldNotInitialized`, `BodyNotFound`, in that order.
    pub fn set_kinematic_position(
        &mut self,
        slot: u32,
        x: f32,
        y: f32,
        angle: f32,
    ) -> Result<(), Physics2DError> {
        let Some(world) = self.world.as_mut() else {
            return Err(Physics2DError::WorldNotInitialized);
        };
        if !world.set_kinematic_position(slot, x, y, angle) {
            return Err(Physics2DError::BodyNotFound { slot });
        }
        self.pose_book.mark_aimed(slot);
        Ok(())
    }

    /// Moves the body and its node to `(x, y)` at once; rotation and velocity are kept.
    /// Refused with `WorldNotInitialized`, `InvalidPosition`, `BodyNotFound`, in that order.
    pub fn teleport_body(
        &mut self,
        slot: u32,
        x: f32,
        y: f32,
        nodes: &mut TransformSystem,
        entities: &EntityManager,
    ) -> Result<(), Physics2DError> {
        let Some(world) = self.world.as_mut() else {
            return Err(Physics2DError::WorldNotInitialized);
        };
        let rot = world.teleport_body(slot, x, y)?;
        self.pose_book.place(slot, (x, y, rot), nodes, entities);
        Ok(())
    }

    /// Finds a path into the path buffer and returns the number of nodes.
    pub fn path_find(
        &mut self,
        from_x: f32,
        from_y: f32,
        to_x: f32,
        to_y: f32,
        cell_size: Option<f32>,
    ) -> Result<u32, Physics2DError> {
        crate::physics2d::pathfinding::find_path_2d(
            self.path_buffer.as_mut(),
            from_x,
            from_y,
            to_x,
            to_y,
            cell_size.unwrap_or(1.0),
        )
        .map(|count| count as u32)
    }

    /// Address of the path buffer. It does not move for the life of the link.
    pub fn path_result_ptr(&self) -> *const f32 {
        self.path_buffer.as_ptr().cast()
    }

    /// `(x, y, rotation)` of the body in `slot`, `None` without one. While the body is
    /// pending its first step, the rotation and, for a body placed from its node, the
    /// position come from the node's world pose.
    pub fn body_pose(
        &self,
        slot: u32,
        nodes: &TransformSystem,
        entities: &EntityManager,
    ) -> Result<Option<(f32, f32, f32)>, Physics2DError> {
        let Some(world) = self.world.as_ref() else {
            return Err(Physics2DError::WorldNotInitialized);
        };
        let Some((mut x, mut y, mut rot)) = world.get_position(slot) else {
            return Ok(None);
        };
        if let Some(from_node) = self.pose_book.pending_from_node(slot) {
            let entity = EntityId::from_parts(slot, generation(entities, slot));
            if let Some((nx, ny, nrot)) = world_pose(nodes, entity) {
                (x, y) = if from_node { (nx, ny) } else { (x, y) };
                rot = nrot;
            }
        }
        Ok(Some((x, y, rot)))
    }

    /// `(vx, vy)` of the body in `slot`, `None` without one.
    pub fn body_velocity(&self, slot: u32) -> Result<Option<(f32, f32)>, Physics2DError> {
        let Some(world) = self.world.as_ref() else {
            return Err(Physics2DError::WorldNotInitialized);
        };
        Ok(world.get_linear_velocity(slot))
    }

    /// Whether the body in `slot` sleeps.
    /// Refused with `WorldNotInitialized`, `BodyNotFound`, in that order.
    pub fn is_body_sleeping(&self, slot: u32) -> Result<bool, Physics2DError> {
        let Some(world) = self.world.as_ref() else {
            return Err(Physics2DError::WorldNotInitialized);
        };
        let sleeping = world.is_body_sleeping(slot);
        sleeping.ok_or(Physics2DError::BodyNotFound { slot })
    }

    /// Reads `is_enabled` for the body in `slot`. A missing world or slot is `false`.
    pub fn is_body_enabled(&self, slot: u32) -> bool {
        let Some(world) = self.world.as_ref() else {
            return false;
        };
        world.is_body_enabled(slot)
    }
}

/// Generation of `slot`, as `get_entity_generation` answers it.
fn generation(entities: &EntityManager, slot: u32) -> u32 {
    entities.get_generation(slot).unwrap_or(u32::MAX)
}

impl Default for Physics2DLink {
    fn default() -> Self {
        Self::new()
    }
}
