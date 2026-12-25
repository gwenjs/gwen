//! The casts and the overlap: one buffer of 32-bit words takes their numbers, then their answer.

use super::Physics2DLink;
use crate::physics2d::Physics2DError;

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
