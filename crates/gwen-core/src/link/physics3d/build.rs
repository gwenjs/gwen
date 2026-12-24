//! The build buffer of one engine: 1..N body records with their colliders.

use super::{add_node, Physics3DLink};
use crate::ecs::entity::EntityManager;
use crate::physics3d::body_record::*;
use crate::physics3d::Physics3DError;
use crate::transform3d::TransformSystem3D;

impl Physics3DLink {
    /// Makes the build buffer `words` long and returns its address. A size already reserved
    /// moves nothing. Returns null when the room cannot be made; the old buffer is kept.
    pub fn reserve_body_buffer(&mut self, words: u32) -> *const u32 {
        let words = words as usize;
        let more = words.saturating_sub(self.body_words.len());
        if self.body_words.try_reserve_exact(more).is_err() {
            return std::ptr::null();
        }
        self.body_words.resize(words, 0);
        self.body_words.as_ptr()
    }

    /// The reserved words.
    pub fn body_buffer_mut(&mut self) -> &mut [u32] {
        &mut self.body_words
    }

    /// Checks the records of the first `words` words of the buffer (`body_record`); builds no
    /// body. `WorldNotInitialized` before `init`, then `InvalidBodyRecord` for the first bad one.
    pub fn check_bodies(&self, words: u32) -> Result<(), Physics3DError> {
        self.world()?
            .check_body_records(&self.body_words, words as usize)
    }

    /// Builds the bodies of the first `words` words of the buffer, all or none (`body_record`),
    /// then a root node for each live entity that has none. A `mass` above 0 is the total mass
    /// of a dynamic body; without one, density decides. A body without a pose takes the world
    /// pose of its node before its first step.
    /// `WorldNotInitialized` before `init`, then `InvalidBodyRecord` for the first bad record.
    pub fn build_bodies(
        &mut self,
        words: u32,
        nodes: &mut TransformSystem3D,
        entities: &EntityManager,
    ) -> Result<(), Physics3DError> {
        let Some(world) = self.world.as_mut() else {
            return Err(Physics3DError::WorldNotInitialized);
        };
        let count = words as usize;
        world.check_body_records(&self.body_words, count)?;
        // The check read every record: each is whole and good.
        let mut at = 0;
        while let Some(&head) = self.body_words[at..count].first_chunk::<BODY_WORDS>() {
            let start = at + BODY_WORDS;
            at = start + head[BODY_COLLIDERS] as usize * COLLIDER_WORDS;
            let (position, rotation) = world.add_record_body(&head, &self.body_words[start..at])?;
            add_node(head[BODY_SLOT], position, rotation, nodes, entities);
        }
        Ok(())
    }
}
