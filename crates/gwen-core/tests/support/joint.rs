//! Scenes of 2D joints through a real `Engine`, in metres: `unit` scales them to world units.
//! A test file includes this with `#[path = "support/joint.rs"] mod joint;`.

use gwen_core::bindings::Engine;
use gwen_core::physics2d::Physics2DError;

#[path = "pose.rs"]
mod pose;

pub type Fallible = Result<(), Physics2DError>;

pub const DT: f32 = 1.0 / 60.0;
pub const FIXED: u32 = 0;
pub const REVOLUTE: u32 = 1;
pub const PRISMATIC: u32 = 2;
pub const DISTANCE: u32 = 3;
pub const SPRING: u32 = 4;
pub const REMOVE: u32 = 0;
pub const ENABLE: u32 = 1;
pub const DISABLE: u32 = 2;
pub const VELOCITY: u32 = 3;
pub const POSITION: u32 = 4;
pub const STILL: u8 = 0;
pub const DYNAMIC: u8 = 1;
pub const KINEMATIC: u8 = 2;

const INF: f32 = f32::INFINITY;
pub const NO_LIMIT: [f32; 2] = [-INF, INF];
/// Prismatic numbers without limits, along x.
pub const ALONG_X: [f32; 4] = [1.0, 0.0, -INF, INF];
/// Both anchors at the origin of their body.
pub const CENTRES: [f32; 4] = [0.0; 4];
/// The anchors of a pendulum: `a` at its origin, `b` 1 m to its left.
pub const PIVOT: [f32; 4] = [0.0, 0.0, -1.0, 0.0];

pub struct Scene {
    pub engine: Engine,
    unit: f32,
}

impl Scene {
    pub fn new(gravity_y: f32, unit: f32) -> Result<Self, Physics2DError> {
        let mut engine = Engine::new(16).map_err(Physics2DError::Core)?;
        engine.physics_init(0.0, gravity_y * unit, 16, Some(unit))?;
        Ok(Self { engine, unit })
    }

    /// A body of `kind` at `(x, 0)`, with `mass` over that of its sensor ball of radius 0.5:
    /// joined bodies do not push each other.
    pub fn body(&mut self, slot: u32, kind: u8, x: f32, mass: f32) -> Fallible {
        let (at, radius) = (Some(x * self.unit), 0.5 * self.unit);
        #[rustfmt::skip]
        let handle = self.engine.physics_add_rigid_body(
            slot, at, Some(0.0), kind, mass, 1.0, 0.0, 0.0, 0.0, 0.0, None, None)?;
        let all = u32::MAX;
        self.engine.physics_add_ball_collider(
            handle,
            radius,
            0.0,
            0.5,
            1,
            Some(1.0),
            all,
            all,
            None,
            None,
            None,
        )
    }

    /// A still body in slot 0 at the origin and a dynamic one in slot 1 at `(x, 0)`.
    pub fn pair(gravity_y: f32, x: f32) -> Result<Self, Physics2DError> {
        let mut scene = Self::new(gravity_y, 1.0)?;
        scene.body(0, STILL, 0.0, 1.0)?;
        scene.body(1, DYNAMIC, x, 1.0)?;
        Ok(scene)
    }

    /// Writes `words` from word 0 of the query buffer.
    pub fn words(&mut self, words: &[f32]) {
        let buffer = self.engine.physics_get_query_buffer_ptr();
        // SAFETY: the query buffer of a live engine is 17 words, and no reference to it is held.
        let buffer = unsafe { std::slice::from_raw_parts_mut(buffer, 17) };
        for (word, number) in buffer.iter_mut().zip(words) {
            *word = number.to_bits();
        }
    }

    /// Adds a joint: `anchors` in metres, `numbers` as written.
    pub fn add(
        &mut self,
        kind: u32,
        (a, b): (u32, u32),
        anchors: [f32; 4],
        numbers: &[f32],
    ) -> Result<u32, Physics2DError> {
        let mut words = anchors.map(|anchor| anchor * self.unit).to_vec();
        words.extend_from_slice(numbers);
        self.words(&words);
        self.engine.physics_add_joint(kind, a, b)
    }

    pub fn change(
        &mut self,
        id: u32,
        change: u32,
        numbers: &[f32],
    ) -> Result<bool, Physics2DError> {
        self.words(numbers);
        self.engine.physics_change_joint(id, change)
    }

    pub fn step(&mut self, frames: u32) -> Fallible {
        for _ in 0..frames {
            self.engine.physics_step(DT)?;
        }
        Ok(())
    }

    /// `[x, y, angle]` of the body of `slot`, the place in metres.
    pub fn pose(&mut self, slot: u32) -> Result<[f32; 3], Physics2DError> {
        let Ok([x, y, angle]) = <[f32; 3]>::try_from(pose::of(&mut self.engine, slot)?) else {
            return Err(Physics2DError::BodyNotFound { slot });
        };
        Ok([x / self.unit, y / self.unit, angle])
    }

    /// The speed of the pose of `slot` over one more frame, per second.
    pub fn speed(&mut self, slot: u32) -> Result<[f32; 3], Physics2DError> {
        let before = self.pose(slot)?;
        self.step(1)?;
        let after = self.pose(slot)?;
        let turn = after[2] - before[2];
        Ok([
            (after[0] - before[0]) / DT,
            (after[1] - before[1]) / DT,
            turn.sin().atan2(turn.cos()) / DT,
        ])
    }
}

/// Fails with `what` unless `ok`.
#[track_caller]
#[allow(
    clippy::bool_assert_comparison,
    reason = "diff hygiene rejects a new assert! line"
)]
pub fn check(ok: bool, what: impl std::fmt::Debug) {
    assert_eq!(ok, true, "{what:?}");
}

/// Fails unless `value` is within `tolerance` of `wanted`.
#[track_caller]
pub fn close(value: f32, wanted: f32, tolerance: f32, what: impl std::fmt::Debug) {
    check((value - wanted).abs() <= tolerance, (what, value, wanted));
}
