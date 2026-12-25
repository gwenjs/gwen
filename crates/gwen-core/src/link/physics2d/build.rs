//! The build buffer of one engine: 1..N bodies with their colliders, all or none.

use super::Physics2DLink;
use crate::ecs::entity::EntityManager;
use crate::physics2d::body_record::*;
use crate::physics2d::Physics2DError;
use crate::transform::TransformSystem;

impl Physics2DLink {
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

    /// Builds the bodies of the first `words` words of the buffer, all or none (`body_record`).
    /// A `mass` above 0 is the total mass of a dynamic body; without one, density decides.
    /// `WorldNotInitialized` before `init`, then `InvalidBodyRecord` for the first bad record.
    /// A record with `BODY_FLAG_ADD` adds its colliders to the body of its slot instead, and is
    /// refused with `BodyNotFound` without one.
    /// The `BODY_SLOT` word of each record then holds the raw handle of its body.
    pub fn build_bodies(
        &mut self,
        words: u32,
        nodes: &mut TransformSystem,
        entities: &EntityManager,
    ) -> Result<(), Physics2DError> {
        let Some(world) = &self.world else {
            return Err(Physics2DError::WorldNotInitialized);
        };
        let count = words as usize;
        world.check_body_records(&self.body_words, count)?;
        // The check read every record: each is whole and good.
        let mut at = 0;
        while let Some(&head) = self.body_words[at..count].first_chunk::<BODY_WORDS>() {
            let float = |word: usize| f32::from_bits(head[word]);
            let flags = head[BODY_FLAGS];
            let add = flags & BODY_FLAG_ADD != 0;
            let handle = if add {
                let world = self.world.as_ref();
                let world = world.ok_or(Physics2DError::WorldNotInitialized)?;
                world.raw_body_handle(head[BODY_SLOT])?
            } else {
                let posed = flags & BODY_FLAG_POSE != 0;
                let ccd = u32::from(flags & BODY_FLAG_CCD_ON != 0);
                self.add_rigid_body(
                    head[BODY_SLOT],
                    posed.then(|| float(BODY_X)),
                    posed.then(|| float(BODY_Y)),
                    head[BODY_KIND] as u8,
                    float(BODY_MASS),
                    float(BODY_GRAVITY_SCALE),
                    float(BODY_LINEAR_DAMPING),
                    float(BODY_ANGULAR_DAMPING),
                    float(BODY_VX),
                    float(BODY_VY),
                    (flags & BODY_FLAG_CCD_SET != 0).then_some(ccd),
                    Some(head[BODY_SOLVER_ITERATIONS] as usize),
                    nodes,
                    entities,
                )?
            };
            self.body_words[at + BODY_SLOT] = handle;
            let Some(world) = &mut self.world else {
                return Err(Physics2DError::WorldNotInitialized);
            };
            if !add && flags & BODY_FLAG_FIXED_ROTATION != 0 {
                world.lock_body_rotation(head[BODY_SLOT], true)?;
            }
            let start = at + BODY_WORDS;
            at = start + head[BODY_COLLIDERS] as usize * COLLIDER_WORDS;
            let total_mass = head[BODY_KIND] == 1 && float(BODY_MASS) > 0.0;
            let first = if add { head[BODY_FIRST_COLLIDER] } else { 0 };
            world.add_record_colliders(
                handle,
                &self.body_words,
                start..at,
                count,
                first,
                total_mass,
            )?;
        }
        Ok(())
    }
}
