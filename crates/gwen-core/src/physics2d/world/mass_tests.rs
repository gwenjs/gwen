//! A sensor with its density left out weighs nothing beside a shape that weighs (#1991): the
//! mass, the centre and the inertia are those of a twin without it, at once, after each change.
//! The colliders come from build records, the only way a density is left out.

use super::*;
use crate::physics2d::body_record::*;

type Checked<T = ()> = Result<T, Physics2DError>;

/// The collider flag "density left out", as `physics2d/src/plugin/body-record.ts` writes it.
const LEFT_OUT: u32 = 16;
/// The length units, and no mass then a mass.
const CASES: [(f32, f32); 4] = [(1.0, 0.0), (1.0, 3.0), (50.0, 0.0), (50.0, 3.0)];

/// A box with no density given: flags, half side, centre. Metres.
#[derive(Clone, Copy)]
struct Part(u32, f32, f32, f32);

const CRATE: Part = Part(LEFT_OUT, 0.5, 0.0, 0.0);
const SIDE: Part = Part(LEFT_OUT, 0.25, 1.0, 0.0);
const ZONE: Part = Part(LEFT_OUT | COLLIDER_FLAG_SENSOR, 1.5, 0.0, 2.0);

struct Scene {
    world: PhysicsWorld,
    unit: f32,
    mass: f32,
    slots: u32,
}

impl Scene {
    fn new((unit, mass): (f32, f32)) -> Checked<Self> {
        let world = PhysicsWorld::with_length_unit(0.0, 0.0, unit)?;
        Ok(Self {
            world,
            unit,
            mass,
            slots: 0,
        })
    }

    /// Adds `parts` to the body of `slot` from a build record; their ids count from `first`.
    fn add(&mut self, slot: u32, parts: &[Part], first: u32) -> Checked {
        let mut words = vec![0; parts.len() * COLLIDER_WORDS];
        for (part, record) in parts.iter().zip(words.chunks_mut(COLLIDER_WORDS)) {
            let &Part(flags, half, x, y) = part;
            record[COLLIDER_FLAGS] = flags;
            let numbers = [
                (COLLIDER_A, half * self.unit),
                (COLLIDER_B, half * self.unit),
                (COLLIDER_OFFSET_X, x * self.unit),
                (COLLIDER_OFFSET_Y, y * self.unit),
                (COLLIDER_DENSITY, 1.0),
            ];
            for (word, value) in numbers {
                record[word] = value.to_bits();
            }
            record[COLLIDER_MEMBERSHIP] = u32::MAX;
            record[COLLIDER_FILTER] = u32::MAX;
        }
        let raw = self.world.raw_body_handle(slot)?;
        let end = words.len();
        self.world
            .add_record_colliders(raw, &words, 0..end, end, first, self.mass > 0.0)
    }

    /// A dynamic body with `parts`; its slot.
    fn body(&mut self, parts: &[Part]) -> Checked<u32> {
        let slot = self.slots;
        self.slots += 1;
        let opts = BodyOptions {
            mass: self.mass,
            ..BodyOptions::default()
        };
        self.world
            .add_rigid_body(slot, 0.0, 0.0, BodyType::Dynamic, opts)?;
        self.add(slot, parts, 0)?;
        Ok(slot)
    }

    /// Mass, centre and inertia of the body of `slot`, now, in kilograms and metres.
    fn props(&self, slot: u32) -> Checked<[f32; 4]> {
        let body = self.world.entity_to_body.get(&slot);
        let body = body.and_then(|&handle| self.world.rigid_body_set.get(handle));
        let body = body.ok_or(Physics2DError::BodyNotFound { slot })?;
        let props = &body.mass_properties().local_mprops;
        let unit = self.unit;
        let values = [
            props.mass(),
            props.local_com.x / unit,
            props.local_com.y / unit,
            props.principal_inertia() / (unit * unit),
        ];
        Ok(values.map(|value| (value * 1e3).round() / 1e3 + 0.0))
    }

    /// The body of `slot` next to a new body with `parts`.
    fn pair(&mut self, slot: u32, parts: &[Part]) -> Checked<([f32; 4], [f32; 4])> {
        let twin = self.body(parts)?;
        Ok((self.props(slot)?, self.props(twin)?))
    }
}

/// The body of `slot` has the mass, the centre and the inertia of a body with `parts`.
macro_rules! same {
    ($scene:ident, $slot:ident, $parts:expr, $case:ident, $step:literal) => {
        let (got, twin) = $scene.pair($slot, $parts)?;
        assert_eq!(got, twin, "{} at (unit, mass) {:?}", $step, $case);
    };
}

#[test]
fn enable_recounts() -> Checked {
    for case in CASES {
        let mut scene = Scene::new(case)?;
        let slot = scene.body(&[CRATE, SIDE, ZONE])?;
        scene.world.set_collider_enabled(slot, 1, false)?;
        same!(scene, slot, &[CRATE], case, "a solid off");
        scene.world.set_collider_enabled(slot, 1, true)?;
        same!(scene, slot, &[CRATE, SIDE], case, "a solid on");
        scene.world.set_collider_enabled(slot, 2, false)?;
        scene.world.set_collider_enabled(slot, 2, true)?;
        same!(scene, slot, &[CRATE, SIDE], case, "the zone off and on");
    }
    Ok(())
}

#[test]
fn new_shape_recounts() -> Checked {
    for case in CASES {
        let mut scene = Scene::new(case)?;
        let slot = scene.body(&[CRATE, SIDE, ZONE])?;
        let half = 0.75 * case.0;
        scene.world.set_collider_shape(slot, 1, 0, half, half)?;
        let wide = Part(LEFT_OUT, 0.75, 1.0, 0.0);
        same!(scene, slot, &[CRATE, wide], case, "a new solid shape");
        scene.world.set_collider_shape(slot, 2, 0, half, half)?;
        same!(scene, slot, &[CRATE, wide], case, "a new zone shape");
    }
    Ok(())
}

#[test]
fn wake_recounts() -> Checked {
    for case in CASES {
        let mut scene = Scene::new(case)?;
        let zoned = scene.body(&[CRATE])?;
        scene.world.set_body_dormant(zoned, true);
        scene.add(zoned, &[ZONE], 1)?;
        scene.world.set_body_dormant(zoned, false);
        same!(scene, zoned, &[CRATE], case, "a zone added in a freeze");

        let filled = scene.body(&[ZONE])?;
        scene.world.set_body_dormant(filled, true);
        scene.add(filled, &[CRATE], 1)?;
        scene.world.set_body_dormant(filled, false);
        same!(scene, filled, &[CRATE], case, "a solid added in a freeze");
    }
    Ok(())
}

#[test]
fn removal_recounts() -> Checked {
    for case in CASES {
        let mut scene = Scene::new(case)?;
        let slot = scene.body(&[CRATE, SIDE, ZONE])?;
        scene.world.remove_collider(slot, 1)?;
        same!(scene, slot, &[CRATE], case, "a solid removed");
        scene.world.remove_collider(slot, 0)?;
        same!(scene, slot, &[ZONE], case, "the last solid removed");
        scene.add(slot, &[CRATE], 3)?;
        same!(scene, slot, &[CRATE], case, "a solid added again");
    }
    Ok(())
}

#[test]
fn order_does_not_count() -> Checked {
    for case in CASES {
        let mut scene = Scene::new(case)?;
        let zone_first = scene.body(&[ZONE, CRATE])?;
        same!(scene, zone_first, &[CRATE], case, "zone then crate");
        let crate_first = scene.body(&[CRATE, ZONE])?;
        same!(scene, crate_first, &[CRATE], case, "crate then zone");

        let late_crate = scene.body(&[ZONE])?;
        scene.add(late_crate, &[CRATE], 1)?;
        same!(scene, late_crate, &[CRATE], case, "a late crate");
        let late_zone = scene.body(&[CRATE])?;
        scene.add(late_zone, &[ZONE], 1)?;
        same!(scene, late_zone, &[CRATE], case, "a late zone");
    }
    Ok(())
}
