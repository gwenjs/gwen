//! Engine state without the JavaScript surface.
//!
//! [`EngineCore`] holds the entity, component, transform and shared-buffer state of
//! one engine. It names no JavaScript type, so Rust code and tests can use it directly.

pub(crate) mod history;

mod bulk;
mod entity;
mod transform2d;
mod transform3d;

use crate::ecs::chunk_store::ChunkStore;
use crate::ecs::entity::EntityManager;
use crate::ecs::error::{CoreError, MAX_ENTITIES_LIMIT};
use crate::shared_buffer::SharedBuffers;
use crate::transform::TransformSystem;
use crate::transform3d::TransformSystem3D;
use history::TransformHistory;

/// State of one engine: entities, component rows, transforms and shared buffers.
#[allow(
    dead_code,
    reason = "the transform and query fields have no reader until their methods move here"
)]
pub struct EngineCore {
    pub(crate) entity_manager: EntityManager,
    pub(crate) storage: ChunkStore,
    /// Entity ids from the last successful query. Length is `max_entities`.
    pub(crate) query_result_buffer: Vec<u32>,
    /// Hierarchical 2D transforms.
    pub(crate) transform_system: TransformSystem,
    /// Two 2D world-pose buffers. Empty until the first history commit.
    pub(crate) transform_history: TransformHistory,
    /// Hierarchical 3D transforms.
    pub(crate) transform3d_system: TransformSystem3D,
    /// Two 3D world-pose buffers. Empty until the first 3D history commit.
    pub(crate) transform3d_history: TransformHistory,
    /// Live `alloc_shared_buffer` allocations. Dropping the core frees them.
    pub(crate) shared_buffers: SharedBuffers,
}

impl EngineCore {
    /// Create the state of one engine.
    ///
    /// # Errors
    ///
    /// Returns [`CoreError::InvalidMaxEntities`] when `max_entities` is outside
    /// `[1, 2_000_000]`. Nothing is allocated in that case.
    pub fn new(max_entities: u32) -> Result<Self, CoreError> {
        if !(1..=MAX_ENTITIES_LIMIT).contains(&max_entities) {
            return Err(CoreError::InvalidMaxEntities {
                value: max_entities,
                max: MAX_ENTITIES_LIMIT,
            });
        }
        Ok(Self {
            entity_manager: EntityManager::new(max_entities),
            storage: ChunkStore::new(max_entities)?,
            query_result_buffer: vec![0u32; max_entities as usize],
            transform_system: TransformSystem::new(),
            transform_history: TransformHistory::new(),
            transform3d_system: TransformSystem3D::new(),
            transform3d_history: TransformHistory::new(),
            shared_buffers: SharedBuffers::new(),
        })
    }

    /// Allocate a zeroed buffer of `byte_length` bytes with 8-byte alignment.
    ///
    /// Returns the address, or **0** for a zero-size request, a refused layout or an
    /// allocation failure.
    pub fn alloc_shared_buffer(&mut self, byte_length: usize) -> usize {
        self.shared_buffers.alloc(byte_length)
    }

    /// Release a buffer allocated by [`Self::alloc_shared_buffer`].
    ///
    /// `ptr == 0` or `byte_length == 0` does nothing.
    ///
    /// # Errors
    ///
    /// Returns [`CoreError::InvalidSharedBuffer`] when `ptr` is unknown to this core,
    /// already freed, or `byte_length` is not the recorded length. Nothing is freed then.
    pub fn free_shared_buffer(&mut self, ptr: usize, byte_length: usize) -> Result<(), CoreError> {
        self.shared_buffers.free(ptr, byte_length)
    }
}
