//! The ray cast, answered in one buffer of 32-bit words.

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
        *self.query_words = hit;
        Ok(self.query_words.as_ptr())
    }
}
