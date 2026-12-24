//! The build buffer of one engine: 1..N body records with their colliders.

use super::Physics3DLink;
use crate::physics3d::Physics3DError;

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
}
