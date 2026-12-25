//! The casts and the overlap: one buffer of 32-bit words takes their numbers, then their answer.

use super::Physics2DLink;
use crate::ecs::entity::EntityManager;
use crate::physics2d::Physics2DError;
use crate::transform::TransformSystem;
use rapier2d::prelude::Vector;

impl Physics2DLink {
    /// The address of the 17 query words. They are boxed once: it lasts as long as the engine.
    pub(crate) fn query_buffer_ptr(&mut self) -> *mut u32 {
        self.query_words.as_mut_ptr()
    }

    /// The address of the 7 words of the hit, null on a miss.
    pub(crate) fn cast_ray(
        &mut self,
        groups: u32,
        ignore: u32,
        solid: bool,
    ) -> Result<*const u32, Physics2DError> {
        let [x, y, dx, dy, max_dist] = self.query_numbers();
        let Some(world) = self.world.as_ref() else {
            return Err(Physics2DError::WorldNotInitialized);
        };
        let Some(hit) = world.cast_ray(x, y, dx, dy, max_dist, groups, ignore, solid)? else {
            return Ok(std::ptr::null());
        };
        Ok(self.write_hit(hit))
    }

    pub(crate) fn cast_shape(
        &mut self,
        kind: u32,
        groups: u32,
        ignore: u32,
    ) -> Result<*const u32, Physics2DError> {
        let [a, b, x, y, angle, dx, dy, max_dist] = self.query_numbers();
        let Some(world) = self.world.as_ref() else {
            return Err(Physics2DError::WorldNotInitialized);
        };
        let hit = world.cast_shape(kind, a, b, x, y, angle, dx, dy, max_dist, groups, ignore)?;
        Ok(hit.map_or(std::ptr::null(), |hit| self.write_hit(hit)))
    }

    pub(crate) fn overlap_shape(
        &mut self,
        kind: u32,
        groups: u32,
        ignore: u32,
    ) -> Result<*const u32, Physics2DError> {
        let [a, b, x, y, angle] = self.query_numbers();
        let Some(world) = self.world.as_ref() else {
            return Err(Physics2DError::WorldNotInitialized);
        };
        let words = &mut self.query_words;
        world.overlap_shape(kind, a, b, x, y, angle, groups, ignore, words)?;
        Ok(self.query_words.as_ptr())
    }

    /// The address of the 6 words. It starts where `physics_read_position` says the body is.
    pub(crate) fn move_character(
        &mut self,
        slot: u32,
        nodes: &TransformSystem,
        entities: &EntityManager,
    ) -> Result<*const u32, Physics2DError> {
        let numbers = self.query_numbers();
        let pose = self.body_pose(slot, nodes, entities)?;
        let (Some(world), Some(pose)) = (self.world.as_ref(), pose) else {
            return Err(Physics2DError::BodyNotFound { slot });
        };
        let (words, target) = world.move_character(slot, Vector::new(pose.0, pose.1), numbers)?;
        if let Some(at) = target {
            self.set_kinematic_position(slot, at.x, at.y, pose.2)?;
        }
        self.query_words[..words.len()].copy_from_slice(&words);
        Ok(self.query_words.as_ptr())
    }

    /// The query words from 0 on, read as `f32` bits: every word is a number. Copied, as the
    /// answer is written over them.
    fn query_numbers<const N: usize>(&self) -> [f32; N] {
        std::array::from_fn(|word| f32::from_bits(self.query_words[word]))
    }

    fn write_hit(&mut self, hit: [u32; 7]) -> *const u32 {
        self.query_words[..7].copy_from_slice(&hit);
        self.query_words.as_ptr()
    }
}
