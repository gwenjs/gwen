//! One run of the matrix: a hero, a scene, a walk, frame by frame.

use super::scenes::*;
use super::*;

/// One crossing of a row.
#[derive(Clone, Copy, Debug)]
pub(super) struct Cross {
    pub(super) hero: Hero,
    pub(super) speed: f32,
    pub(super) hz: f32,
    pub(super) vy: f32,
    pub(super) dir: f32,
    pub(super) start: usize,
}

pub(super) const fn cross(
    hero: Hero,
    speed: f32,
    hz: f32,
    vy: f32,
    (dir, start): (f32, usize),
) -> Cross {
    Cross {
        hero,
        speed,
        hz,
        vy,
        dir,
        start,
    }
}

/// A row of a family: a scene and the step height of the hero.
#[derive(Clone, Debug)]
pub(super) struct Row {
    pub(super) name: String,
    pub(super) scene: Scene,
    pub(super) limit: f32,
}

/// What a run did. Heights are above the rest height, `x` toward the walk at `dir = 1`.
#[derive(Clone, Copy, Debug, Default)]
pub(super) struct Seen {
    /// Metres along the walk, from the origin of the scene.
    pub(super) along: f32,
    pub(super) at: [f32; 3],
    /// Deepest the hero was in a solid.
    pub(super) depth: f32,
    /// Biggest rise, drop and step back in one frame.
    pub(super) rise: f32,
    pub(super) drop: f32,
    pub(super) back: f32,
    /// What failed: [`VERDICT`], [`SOLID`], [`HIGH`], [`BACK`].
    pub(super) failed: u8,
}

/// Not on an obstacle that must be climbed, or on one that must not.
pub(super) const VERDICT: u8 = 1;
/// More than 1 mm in a solid. On a floor, more than 1 cm.
pub(super) const SOLID: u8 = 2;
/// Higher than the scene asks.
pub(super) const HIGH: u8 = 4;
/// Back along the walk by more than 1 mm in a frame.
pub(super) const BACK: u8 = 8;

/// How deep the shape of the hero is in any other collider.
fn inside(world: &PhysicsWorld3D) -> f32 {
    let body = &world.rigid_body_set[world.entity_handles[&0]];
    let pose = *body.position();
    let shape = world.collider_set[body.colliders()[0]].shared_shape();
    let reach = shape.compute_aabb(&pose);
    let others = world.collider_set.iter();
    others
        .filter(|(handle, _)| !body.colliders().contains(handle))
        // A contact costs far more than this: most frames touch nothing.
        .filter(|(_, other)| other.compute_aabb().intersects(&reach))
        .filter_map(|(_, other)| {
            let found = rapier3d::parry::query::contact(
                &pose,
                shape.as_ref(),
                other.position(),
                other.shape(),
                0.0,
            );
            found.ok().flatten()
        })
        .fold(0.0, |deepest, contact| deepest.max(-contact.dist))
}

/// Seconds that walk `length` metres at `speed`, a whole count of frames at 30, 60, 144, 480 Hz.
fn seconds(length: f32, speed: f32) -> f32 {
    ((length / speed + 0.25) * 6.0).ceil() / 6.0
}

/// A hero in the scene of a row, and where its platform is.
struct Stage {
    set: Set,
    cross: Cross,
}

impl Stage {
    fn place(&self) -> Vector {
        let carried = match self.set.platform {
            Some(_) => pos(&self.set.world, 5) + Vector::Y * 0.5,
            None => Vector::ZERO,
        };
        let at = pos(&self.set.world, 0) - carried;
        Vector::new(at.x * self.cross.dir, at.y, at.z)
    }

    fn frame(&mut self, (x, z): (f32, f32), vy: f32) -> Checked {
        let dt = 1.0 / self.cross.hz;
        let world = &mut self.set.world;
        if let Some(velocity) = self.set.platform {
            let handle = world.entity_handles[&5];
            let body = &mut world.rigid_body_set[handle];
            body.set_next_kinematic_translation(body.translation() + velocity * dt);
        }
        let speed = self.cross.speed;
        world.character_controller_move(0, x * speed * self.cross.dir, vy, z * speed, dt)?;
        world.step(dt)
    }

    fn walk(&mut self, heading: (f32, f32), vy: f32, seconds: f32) -> Checked {
        for _ in 0..(seconds * self.cross.hz).round() as usize {
            self.frame(heading, vy)?;
        }
        Ok(())
    }
}

/// Runs one crossing of a row.
pub(super) fn run(row: &Row, mut cross: Cross) -> Checked<Seen> {
    let scene = row.scene;
    match scene {
        Scene::Slow(_, speed) => cross.speed = speed,
        Scene::PlatformBack(_) => cross.hz = 30.0,
        _ => {}
    }
    let hero = cross.hero;
    let mut set = scene.set(cross.dir)?;
    if let Some(ceiling) = scene.ceiling(hero, cross.dir) {
        solid(&mut set.world, ceiling);
    }
    let start = scene.start(hero, cross.start);
    hero_with(
        &mut set.world,
        (start.x * cross.dir, start.y),
        (row.limit, 0.2),
        vec![hero.shape()],
    )?;
    let handle = set.world.entity_handles[&0];
    let aside = Vector::new(start.x * cross.dir, start.y, start.z);
    set.world.rigid_body_set[handle].set_translation(aside, true);
    let mut stage = Stage { set, cross };

    let heading = scene.heading();
    let floor = matches!(scene, Scene::Floor(..));
    let measured = match scene {
        Scene::Back(_) => {
            stage.walk((1.0, 0.0), cross.vy, seconds(0.75, cross.speed).min(2.0))?;
            1.5
        }
        Scene::Off(_) | Scene::SlopeDown(_) | Scene::PlatformBack(_) => {
            stage.walk((0.0, 0.0), -0.5, 1.0 / 6.0)?;
            1.5
        }
        Scene::Slow(..) => 3.0,
        // At 4 m/s, 1.5 s of walk goes past the edge of a floor of half size 5.
        Scene::Floor(half, _) if half <= 5.0 && cross.speed > 1.0 => 1.0,
        Scene::LowCeiling | Scene::WallBehind(_) | Scene::Floor(..) => 1.5,
        _ => seconds(scene.length(), cross.speed),
    };

    let rest = hero.rest();
    let flies = cross.vy > 0.0;
    let mut seen = Seen::default();
    let mut last = stage.place();
    let unit = (heading.0 * heading.0 + heading.1 * heading.1).sqrt();
    for _ in 0..(measured * cross.hz).round() as usize {
        stage.frame(heading, cross.vy)?;
        let at = stage.place();
        let moved = at - last;
        let back = -(moved.x * heading.0 + moved.z * heading.1) / unit;
        seen.rise = seen.rise.max(moved.y);
        seen.drop = seen.drop.max(-moved.y);
        seen.back = seen.back.max(back);
        let depth = if floor {
            rest - at.y
        } else {
            inside(&stage.set.world)
        };
        seen.depth = seen.depth.max(depth);
        let asked = scene.ceiling_of_walk(row.limit, at);
        if !flies && !floor && scene.wanted(row.limit).is_some() && at.y - rest > asked + 0.01 {
            seen.failed |= HIGH;
        }
        last = at;
    }
    seen.at = [last.x, last.y - rest, last.z];
    seen.along = (last.x * heading.0 + last.z * heading.1) / unit;
    if seen.depth > if floor { 0.01 } else { 0.001 } {
        seen.failed |= SOLID;
    }
    if seen.back > 0.001 && !floor {
        seen.failed |= BACK;
    }
    if let Some(wanted) = scene.wanted(row.limit).filter(|_| !flies) {
        let past =
            matches!(scene, Scene::Crate(_)) && last.x > (pos(&stage.set.world, 4).x * cross.dir);
        if (scene.reached(hero, last) || past) != wanted {
            seen.failed |= VERDICT;
        }
    }
    Ok(seen)
}
