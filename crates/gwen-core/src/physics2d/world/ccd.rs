//! Continuous collision detection (CCD) of the bodies that say nothing about it.

use super::*;

impl PhysicsWorld {
    /// Sets the CCD value of the bodies created after this call.
    pub fn set_global_ccd_enabled(&mut self, enabled: bool) {
        self.global_ccd_enabled = enabled;
    }
}
