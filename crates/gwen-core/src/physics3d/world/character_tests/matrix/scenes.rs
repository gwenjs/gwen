//! The scenes of the climb matrix, one for each row, built to +x or mirrored to -x.
//!
//! Every turn is a literal quaternion: the last bit of a sine is not the same on every machine.

use super::*;

/// Radius and skin of a round hero: `R` in the matrix.
pub(super) const R: f32 = 0.32;
/// The slope limit of every hero of the matrix, as [`control`] sets it.
const LIMIT_SIN: f32 = 0.719_339_8;
/// The depth of a ledge over which it must be climbed: `R (1 - sin slopeLimit)`, 9 cm. It comes
/// from a calculation. Observed on the base, which needs more: a round hero climbs from 12 to 19 cm
/// deep at 4 m/s, 16 to 25 cm at 3 m/s, and from 20 to 32 cm, or never, at 1 m/s.
pub(super) const LEDGE: f32 = R * (1.0 - LIMIT_SIN);

type Turn = [f32; 4];
const NONE: Turn = [0.0, 0.0, 0.0, 1.0];
/// Turns of 30 degrees about y, and of 20, 27, 44, 45 and 47 degrees about z.
const YAW_30: Turn = [0.0, 0.258_819_05, 0.0, 0.965_925_8];
/// `(turn, sine, cosine)` of a slope.
type Grade = (Turn, f32, f32);
const G20: Grade = (
    [0.0, 0.0, 0.173_648_18, 0.984_807_7],
    0.342_020_15,
    0.939_692_6,
);
pub(super) const G27: Grade = (
    [0.0, 0.0, 0.233_445_36, 0.972_369_9],
    0.453_990_5,
    0.891_006_5,
);
pub(super) const G44: Grade = (
    [0.0, 0.0, 0.374_606_6, 0.927_183_87],
    0.694_658_4,
    0.719_339_8,
);
pub(super) const G45: Grade = (
    [0.0, 0.0, 0.382_683_43, 0.923_879_5],
    0.707_106_77,
    0.707_106_77,
);
pub(super) const G47: Grade = (
    [0.0, 0.0, 0.398_749_08, 0.917_060_1],
    0.731_353_7,
    0.681_998_4,
);
/// Rise of the ramp of a ramp-then-step, over one metre.
const RAMP_UP: f32 = 0.363_970_23;

#[derive(Clone, Copy, Debug, PartialEq)]
pub(super) enum Hero {
    Capsule,
    Ball,
    /// One collider made of two capsules, with the outline of [`Hero::Capsule`].
    Compound,
    Box,
}

impl Hero {
    pub(super) fn shape(self) -> ColliderBuilder {
        match self {
            Hero::Capsule => capsule(),
            Hero::Ball => ColliderBuilder::ball(0.3),
            Hero::Compound => {
                let part = |y| {
                    let at = Pose::from_translation(Vector::Y * y);
                    (at, SharedShape::capsule_y(0.25, 0.3))
                };
                ColliderBuilder::compound(vec![part(0.25), part(-0.25)])
            }
            Hero::Box => ColliderBuilder::cuboid(0.3, 0.8, 0.3),
        }
    }

    /// Height of the centre above the ground.
    pub(super) fn rest(self) -> f32 {
        match self {
            Hero::Ball => 0.32,
            _ => REST,
        }
    }

    /// Height of the top of a resting hero above the ground.
    fn top(self) -> f32 {
        match self {
            Hero::Ball => 0.62,
            _ => 1.62,
        }
    }
}

/// How a hero comes to a step.
#[derive(Clone, Copy, Debug)]
pub(super) enum Way {
    /// At this `(cosine, sine)` from the normal of its face.
    Angle(f32, f32),
    /// Into the inner corner of two steps.
    Corner,
    /// Between two walls, pushed against one.
    Walls,
}

#[derive(Clone, Copy, Debug)]
pub(super) enum Scene {
    Step(f32),
    /// Five stairs of `(rise, tread)`.
    Stairs(f32, f32),
    /// A ledge of `(height, depth)` with a wall behind.
    Ledge(f32, f32),
    /// A step of `height`, the ceiling `gap` over the top of the hero on it.
    Ceiling(f32, f32),
    Way(f32, Way),
    /// A 20 degree ramp, a flat, then a step.
    RampStep(f32),
    /// A 20 degree ramp walked along a ledge of this height.
    RampLedge(f32),
    Turned(f32),
    /// A step on a still kinematic body.
    Kinematic(f32),
    /// A step on a platform that carries the hero at `(vx, vy)`.
    Platform(f32, f32, f32),
    /// A dynamic crate of this height.
    Crate(f32),
    Slope(Grade),
    /// A flat floor of this half size, a box or a triangle mesh.
    Floor(f32, bool),
    /// A 5 cm step under a ceiling one skin over the hero's top.
    LowCeiling,
    /// A step with a wall 0.2 m past its face.
    WallBehind(f32),
    /// Into a step, then back.
    Back(f32),
    /// Down off a ledge.
    Off(f32),
    SlopeDown(Grade),
    /// `(height, speed)`: a very slow walk into a step.
    Slow(f32, f32),
    /// A step on a platform that comes back at the hero.
    PlatformBack(f32),
}

/// A static box of half sizes `half` at `at`, mirrored by `dir`.
fn cube(dir: f32, at: [f32; 3], half: [f32; 3], turn: Turn) -> ColliderBuilder {
    let [qx, qy, qz, qw] = turn;
    let turn = Rotation::from_xyzw(qx, qy * dir, qz * dir, qw);
    let at = Vector::new(at[0] * dir, at[1], at[2]);
    ColliderBuilder::cuboid(half[0], half[1], half[2]).position(Pose::from_parts(at, turn))
}

/// How far the blocks of a scene reach: the base sinks into a longer box, which [`Scene::Floor`]
/// measures on its own.
const FAR: f32 = 9.0;

/// A box from `x0` to `x1`, from `y0` to `y1`, 10 m across.
fn span(dir: f32, (x0, x1): (f32, f32), (y0, y1): (f32, f32)) -> ColliderBuilder {
    let at = [(x0 + x1) / 2.0, (y0 + y1) / 2.0, 0.0];
    cube(dir, at, [(x1 - x0) / 2.0, (y1 - y0) / 2.0, 5.0], NONE)
}

fn step_block(dir: f32, height: f32) -> ColliderBuilder {
    span(dir, (1.0, FAR), (0.0, height))
}

/// A slope of half length `half` that leaves the floor at `x = 1` and goes up.
fn ramp(dir: f32, (turn, sin, cos): Grade, half: f32) -> ColliderBuilder {
    let at = [1.0 + half * cos + 0.5 * sin, half * sin - 0.5 * cos, 0.0];
    cube(dir, at, [half, 0.5, 5.0], turn)
}

/// Height of the centre of a hero that rests on [`ramp`] at `x`.
fn on_ramp(hero: Hero, x: f32, (_, sin, cos): Grade) -> f32 {
    let tan = sin / cos;
    match hero {
        Hero::Ball => R / cos + (x - 1.0) * tan,
        Hero::Box => REST + (x - 0.7) * tan,
        _ => 0.5 + R / cos + (x - 1.0) * tan,
    }
}

fn mesh_floor(half: f32) -> Checked<ColliderBuilder> {
    let corner = |x, z| Vector::new(x * half, 0.0, z * half);
    let points = vec![
        corner(-1.0, -1.0),
        corner(1.0, -1.0),
        corner(1.0, 1.0),
        corner(-1.0, 1.0),
    ];
    ColliderBuilder::trimesh(points, vec![[0, 2, 1], [0, 3, 2]]).map_err(|_| {
        Physics3DError::InvalidCollider {
            reason: InvalidColliderReason::UnknownShapeKind,
        }
    })
}

/// What a scene puts in a world, before the hero.
pub(super) struct Set {
    pub(super) world: PhysicsWorld3D,
    /// The velocity of body 5, the platform.
    pub(super) platform: Option<Vector>,
}

impl Scene {
    pub(super) fn set(self, dir: f32) -> Checked<Set> {
        let mut world = new_world();
        let mut platform = None;
        let floor = !matches!(
            self,
            Scene::Floor(..) | Scene::Platform(..) | Scene::PlatformBack(_)
        );
        if floor {
            solid(
                &mut world,
                cube(dir, [0.0, -0.5, 0.0], [8.0, 0.5, 8.0], NONE),
            );
        }
        for shape in self.solids(dir)? {
            solid(&mut world, shape);
        }
        let moving = match self {
            Scene::Kinematic(height) => Some((height, 0.0, 0.0)),
            Scene::Platform(height, vx, vy) => Some((height, vx, vy)),
            Scene::PlatformBack(height) => Some((height, -1.0, 0.0)),
            _ => None,
        };
        if let Some((height, vx, vy)) = moving {
            body(&mut world, 5, KINEMATIC, 0.0, -0.5);
            if floor {
                let block = span(dir, (1.0, FAR), (0.5, 0.5 + height));
                attach(&mut world, 5, block);
            } else {
                attach(&mut world, 5, ColliderBuilder::cuboid(8.0, 0.5, 2.0));
                let block = span(dir, (1.0, 8.0), (0.5, 0.5 + height));
                attach(&mut world, 5, block);
                platform = Some(Vector::new(vx * dir, vy, 0.0));
            }
        }
        if let Scene::Crate(height) = self {
            body(&mut world, 4, DYNAMIC, 1.2 * dir, height / 2.0);
            attach(
                &mut world,
                4,
                ColliderBuilder::cuboid(0.2, height / 2.0, 1.0),
            );
            let handle = world.entity_handles[&4];
            world.rigid_body_set[handle].lock_rotations(true, true);
        }
        Ok(Set { world, platform })
    }

    fn solids(self, dir: f32) -> Checked<Vec<ColliderBuilder>> {
        let wall = |x0: f32| span(dir, (x0, x0 + 0.5), (0.0, 3.0));
        Ok(match self {
            Scene::Step(h) | Scene::Slow(h, _) | Scene::Back(h) => vec![step_block(dir, h)],
            Scene::Off(h) => vec![step_block(dir, h)],
            Scene::Stairs(rise, tread) => (0..5u8)
                .map(|k| {
                    let x = 1.0 + tread * f32::from(k);
                    let end = if k == 4 { FAR } else { x + tread };
                    span(dir, (x, end), (0.0, rise * f32::from(k + 1)))
                })
                .collect(),
            Scene::Ledge(h, depth) => {
                vec![span(dir, (1.0, 1.0 + depth), (0.0, h)), wall(1.0 + depth)]
            }
            Scene::WallBehind(h) => vec![span(dir, (1.0, 1.2), (0.0, h)), wall(1.2)],
            // The ceiling is over the hero of the shape that asks: see `ceiling`.
            Scene::Ceiling(h, _) => vec![step_block(dir, h)],
            Scene::LowCeiling => vec![step_block(dir, 0.05)],
            Scene::Way(h, Way::Angle(..)) => vec![step_block(dir, h)],
            Scene::Way(h, Way::Corner) => vec![
                step_block(dir, h),
                cube(dir, [-2.0, h / 2.0, 2.8], [3.0, h / 2.0, 2.2], NONE),
            ],
            Scene::Way(h, Way::Walls) => {
                let side = |z| cube(dir, [0.0, 1.5, z], [FAR, 1.5, 0.2], NONE);
                vec![step_block(dir, h), side(0.56), side(-0.56)]
            }
            Scene::RampStep(h) => {
                let ramped = ramp(dir, G20, 0.532_089);
                let flat = span(dir, (2.0, 2.7), (0.0, RAMP_UP));
                let step = span(dir, (2.7, FAR), (0.0, RAMP_UP + h));
                vec![ramped, flat, step]
            }
            Scene::RampLedge(h) => {
                let ledge = cube(dir, [4.0, h / 2.0, 1.33], [4.0, h / 2.0, 1.0], NONE);
                vec![ramp(dir, G20, 4.0), ledge]
            }
            // Its near face crosses `z = 0` at `x = 1`.
            Scene::Turned(h) => vec![cube(
                dir,
                [3.309_401, h / 2.0, 0.0],
                [2.0, h / 2.0, 2.0],
                YAW_30,
            )],
            Scene::Slope(grade) | Scene::SlopeDown(grade) => vec![ramp(dir, grade, 5.0)],
            Scene::Floor(half, false) => {
                vec![cube(dir, [0.0, -0.5, 0.0], [half, 0.5, half], NONE)]
            }
            Scene::Floor(half, true) => vec![mesh_floor(half)?],
            Scene::Kinematic(_) | Scene::Platform(..) | Scene::PlatformBack(_) => vec![],
            Scene::Crate(_) => vec![],
        })
    }

    /// The ceiling of the scene for `hero`, when it has one.
    pub(super) fn ceiling(self, hero: Hero, dir: f32) -> Option<ColliderBuilder> {
        let under = match self {
            Scene::Ceiling(h, gap) => hero.top() + h + gap,
            Scene::LowCeiling => hero.top() + 0.02,
            _ => return None,
        };
        Some(span(dir, (-5.0, FAR), (under, under + 1.0)))
    }

    /// Where the hero starts, `(x, y, z)` with `x` toward the walk at `dir = 1`. `start` is 0, 1
    /// or 2: how far from the step.
    pub(super) fn start(self, hero: Hero, start: usize) -> Vector {
        let rest = hero.rest();
        if let Scene::Floor(..) = self {
            return Vector::new(-1.9 + 0.097 * start as f32, rest, 0.0);
        }
        let x = 1.0 - R - [0.01, 0.1, 0.3][start];
        let aside = 0.013 * [0.0, 1.0, 2.0][start];
        match self {
            Scene::Way(_, Way::Corner) => Vector::new(x - 0.2, rest, -0.1),
            Scene::Off(h) => Vector::new(1.1 + aside, rest + h, 0.0),
            Scene::SlopeDown(grade) => {
                let x = 2.5 + aside;
                Vector::new(x, on_ramp(hero, x, grade), 0.0)
            }
            Scene::WallBehind(_) | Scene::LowCeiling => Vector::new(0.6 - aside, rest, 0.0),
            Scene::Back(_) | Scene::Slow(..) => Vector::new(0.66 - aside, rest, 0.0),
            _ => Vector::new(x, rest, 0.0),
        }
    }

    /// The `(x, z)` the hero walks to, at `dir = 1`.
    pub(super) fn heading(self) -> (f32, f32) {
        match self {
            Scene::Way(_, Way::Angle(cos, sin)) => (cos, sin),
            Scene::Way(_, Way::Corner | Way::Walls) => (0.707_106_77, 0.707_106_77),
            // Into the side of the ledge all the way.
            Scene::RampLedge(_) => (1.0, 0.3),
            Scene::Floor(..) => (0.7, 0.31),
            Scene::Back(_) | Scene::Off(_) | Scene::SlopeDown(_) => (-1.0, 0.0),
            _ => (1.0, 0.0),
        }
    }

    /// Metres of walk the scene needs.
    pub(super) fn length(self) -> f32 {
        match self {
            Scene::Stairs(_, tread) => 4.0 * tread + 1.0,
            Scene::Way(_, Way::Angle(cos, _)) => 0.6 / cos,
            Scene::Way(..) => 1.4,
            Scene::RampStep(_) => 2.7,
            Scene::RampLedge(_) => 2.0,
            Scene::Turned(_) | Scene::Crate(_) => 1.2,
            Scene::Slope(_) => 2.5,
            _ => 0.75,
        }
    }

    /// Whether the hero must end on the obstacle. `None`: the scene asks no such thing.
    pub(super) fn wanted(self, limit: f32) -> Option<bool> {
        let fits = |h: f32| h <= limit + 0.001_1;
        Some(match self {
            Scene::Step(h) | Scene::Way(h, _) | Scene::Turned(h) | Scene::Kinematic(h) => fits(h),
            Scene::Platform(h, ..) | Scene::RampStep(h) => fits(h),
            Scene::Stairs(rise, _) => rise <= limit,
            Scene::Ledge(_, depth) => depth > LEDGE,
            Scene::Ceiling(_, gap) => gap > 0.0,
            Scene::RampLedge(_) => true,
            Scene::Crate(_) => false,
            Scene::Slope((_, sin, _)) => sin <= LIMIT_SIN,
            _ => return None,
        })
    }

    /// Whether a hero at `at` is on the obstacle. `x` is toward the walk.
    pub(super) fn reached(self, hero: Hero, at: Vector) -> bool {
        let on = |h: f32| at.y >= hero.rest() + h - 0.01;
        match self {
            Scene::Step(h) | Scene::Ceiling(h, _) | Scene::Turned(h) => on(h) && at.x > 1.0,
            Scene::Kinematic(h) | Scene::Platform(h, ..) => on(h) && at.x > 1.0,
            Scene::Way(h, Way::Corner) => on(h) && (at.x > 1.0 || at.z > 0.6),
            Scene::Way(h, _) => on(h) && at.x > 1.0,
            Scene::Stairs(rise, tread) => on(5.0 * rise) && at.x > 1.0 + 4.0 * tread,
            // The axis stays before the face: a round hero rests on the edge.
            Scene::Ledge(h, depth) if hero != Hero::Box => {
                on(h - R + (depth * (2.0 * R - depth)).sqrt())
            }
            Scene::Ledge(h, _) => on(h),
            Scene::RampStep(h) => on(RAMP_UP + h) && at.x > 2.7,
            Scene::RampLedge(_) => on(RAMP_UP - 0.02) && at.x >= 2.0,
            Scene::Slope((_, sin, _)) if sin <= LIMIT_SIN => on(0.45) && at.x >= 1.5,
            Scene::Slope(_) => at.y > hero.rest() + 0.1,
            Scene::Crate(_) => at.y > hero.rest() + 0.02,
            _ => false,
        }
    }

    /// The highest the scene asks the hero to be at `at`, above the rest height.
    pub(super) fn ceiling_of_walk(self, limit: f32, at: Vector) -> f32 {
        let climbed = |h: f32| match self.wanted(limit) {
            Some(true) => h,
            _ => 0.0,
        };
        match self {
            Scene::Step(h) | Scene::Ceiling(h, _) | Scene::Way(h, _) => climbed(h),
            Scene::Turned(h) | Scene::Kinematic(h) | Scene::Platform(h, ..) => climbed(h),
            Scene::Ledge(h, _) => climbed(h),
            // A round hero rests on the edge of a stair once their skin reaches its face.
            Scene::Stairs(rise, tread) => {
                let reached = |k: &u8| at.x + R + 0.001 >= 1.0 + tread * f32::from(k - 1);
                climbed(rise * f32::from((1..=5).rev().find(reached).unwrap_or(0)))
            }
            // The ramp carries them up to its flat, then the step does from its face.
            Scene::RampStep(h) if at.x + R + 0.001 >= 2.7 => RAMP_UP + climbed(h),
            Scene::RampStep(_) => ((at.x - 0.68).max(0.0) * RAMP_UP).min(RAMP_UP) + 0.03,
            Scene::RampLedge(_) => (at.x - 0.68).max(0.0) * RAMP_UP + 0.03,
            Scene::Slope((_, sin, cos)) if sin <= LIMIT_SIN => {
                (at.x - 0.68).max(0.0) * sin / cos + 0.05
            }
            _ => 0.0,
        }
    }
}
