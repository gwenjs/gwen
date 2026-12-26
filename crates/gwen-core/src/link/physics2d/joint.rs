//! Joints: their numbers come in the query words.

use super::Physics2DLink;
use crate::physics2d::Physics2DError;

impl Physics2DLink {
    /// The id of the new joint. A refused add takes none.
    pub(crate) fn add_joint(
        &mut self,
        kind: u32,
        slot_a: u32,
        slot_b: u32,
    ) -> Result<u32, Physics2DError> {
        let (words, id) = (self.query_numbers(), self.last_joint.wrapping_add(1));
        let world = self.world.as_mut();
        let world = world.ok_or(Physics2DError::WorldNotInitialized)?;
        world.add_joint(id, kind, slot_a, slot_b, words)?;
        self.last_joint = id;
        Ok(id)
    }

    pub(crate) fn change_joint(&mut self, id: u32, change: u32) -> Result<bool, Physics2DError> {
        let words = self.query_numbers();
        let world = self.world.as_mut();
        let world = world.ok_or(Physics2DError::WorldNotInitialized)?;
        world.change_joint(id, change, words)
    }
}
