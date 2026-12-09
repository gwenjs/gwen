//! The 2D physics state of one engine.

use crate::physics2d::{
    pathfinding::{PathNode, MAX_PATH_NODES},
    pose::PoseBook,
    PhysicsWorld,
};

/// 2D physics state of one engine: the world, the pose book and two fixed buffers.
pub struct Physics2DLink {
    /// Absent until the first init.
    pub(crate) world: Option<PhysicsWorld>,
    pub(crate) pose_book: PoseBook,
    /// 2D path waypoints. Allocated once in [`Physics2DLink::new`].
    pub(crate) path_buffer: Box<[PathNode; MAX_PATH_NODES]>,
    /// Last 2D body read: `[x, y, rotation]` or `[vx, vy, _]`. Boxed once in
    /// [`Physics2DLink::new`], so its address is fixed for the life of the engine.
    pub(crate) read_scratch: Box<[f32; 3]>,
}

impl Physics2DLink {
    /// A link with no world, an empty pose book and both buffers allocated.
    pub fn new() -> Self {
        Self {
            world: None,
            pose_book: PoseBook::default(),
            path_buffer: Box::new([PathNode::default(); MAX_PATH_NODES]),
            read_scratch: Box::new([0.0; 3]),
        }
    }
}

impl Default for Physics2DLink {
    fn default() -> Self {
        Self::new()
    }
}
