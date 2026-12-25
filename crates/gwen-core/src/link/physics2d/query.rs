//! The casts and the overlap, answered in one buffer of 32-bit words.

use super::Physics2DLink;
use crate::physics2d::Physics2DError;

impl Physics2DLink {
    /// The address of the 7 words of the hit, null on a miss.
    #[allow(clippy::too_many_arguments, reason = "flat wasm-bindgen ABI")]
    pub(crate) fn cast_ray(
        &mut self,
        x: f32,
        y: f32,
        dx: f32,
        dy: f32,
        max_dist: f32,
        groups: u32,
        ignore: u32,
        solid: bool,
    ) -> Result<*const u32, Physics2DError> {
        let Some(world) = self.world.as_ref() else {
            return Err(Physics2DError::WorldNotInitialized);
        };
        let Some(hit) = world.cast_ray(x, y, dx, dy, max_dist, groups, ignore, solid)? else {
            return Ok(std::ptr::null());
        };
        Ok(self.write_hit(hit))
    }

    /// The address of the 7 words of the hit, null on a miss.
    #[allow(clippy::too_many_arguments, reason = "flat wasm-bindgen ABI")]
    pub(crate) fn cast_shape(
        &mut self,
        kind: u32,
        a: f32,
        b: f32,
        x: f32,
        y: f32,
        angle: f32,
        dx: f32,
        dy: f32,
        max_dist: f32,
        groups: u32,
        ignore: u32,
    ) -> Result<*const u32, Physics2DError> {
        let Some(world) = self.world.as_ref() else {
            return Err(Physics2DError::WorldNotInitialized);
        };
        let hit = world.cast_shape(kind, a, b, x, y, angle, dx, dy, max_dist, groups, ignore)?;
        let Some(hit) = hit else {
            return Ok(std::ptr::null());
        };
        Ok(self.write_hit(hit))
    }

    /// The address of the 17 words of the overlap.
    #[allow(clippy::too_many_arguments, reason = "flat wasm-bindgen ABI")]
    pub(crate) fn overlap_shape(
        &mut self,
        kind: u32,
        a: f32,
        b: f32,
        x: f32,
        y: f32,
        angle: f32,
        groups: u32,
        ignore: u32,
    ) -> Result<*const u32, Physics2DError> {
        let Some(world) = self.world.as_ref() else {
            return Err(Physics2DError::WorldNotInitialized);
        };
        let words = &mut self.query_words;
        world.overlap_shape(kind, a, b, x, y, angle, groups, ignore, words)?;
        Ok(self.query_words.as_ptr())
    }

    fn write_hit(&mut self, hit: [u32; 7]) -> *const u32 {
        self.query_words[..7].copy_from_slice(&hit);
        self.query_words.as_ptr()
    }
}
