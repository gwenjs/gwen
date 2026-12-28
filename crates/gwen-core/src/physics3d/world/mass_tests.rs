//! A sensor of a build record with its density left out weighs nothing beside a shape that weighs
//! (#2009): the mass, the centre and the inertia are those of a twin without it, at once.

use super::*;
use crate::physics3d::body_record::*;

type Checked<T = ()> = Result<T, Physics3DError>;

/// The collider flag "density left out", as `physics3d/src/plugin/body-record.ts` writes it.
const LEFT_OUT: u32 = 16;
/// No mass of its own, then a total mass.
const MASSES: [f32; 2] = [0.0, 3.0];
const DT: f32 = 1.0 / 60.0;
const EVERY: u32 = u32::MAX;

/// A box with no density given: flags, half side, x of its centre.
#[derive(Clone, Copy)]
struct Part(u32, f32, f32);

const CRATE: Part = Part(LEFT_OUT, 0.5, 0.0);
const SIDE: Part = Part(LEFT_OUT, 0.25, 1.0);
const ZONE: Part = Part(LEFT_OUT | COLLIDER_FLAG_SENSOR, 0.75, 2.0);

struct Scene {
    world: PhysicsWorld3D,
    mass: f32,
    slots: u32,
}

impl Scene {
    fn new(mass: f32) -> Self {
        let world = PhysicsWorld3D::new(0.0, 0.0, 0.0);
        let slots = 0;
        Self { world, mass, slots }
    }

    /// A body of `kind` built from a record with `parts`; its slot.
    fn body(&mut self, kind: u32, parts: &[Part]) -> Checked<u32> {
        let slot = self.slots;
        self.slots += 1;
        let mut head = [0; BODY_WORDS];
        (head[BODY_SLOT], head[BODY_KIND]) = (slot, kind);
        (head[BODY_FLAGS], head[BODY_MASS]) = (BODY_FLAG_POSE, self.mass.to_bits());
        head[BODY_ROTATION_W] = 1.0f32.to_bits();
        let mut words = vec![0; parts.len() * COLLIDER_WORDS];
        for (&Part(flags, half, x), record) in parts.iter().zip(words.chunks_mut(COLLIDER_WORDS)) {
            record[COLLIDER_FLAGS] = flags;
            for word in [COLLIDER_A, COLLIDER_B, COLLIDER_C] {
                record[word] = half.to_bits();
            }
            record[COLLIDER_OFFSET_X] = x.to_bits();
            record[COLLIDER_DENSITY] = 1.0f32.to_bits();
            (record[COLLIDER_MEMBERSHIP], record[COLLIDER_FILTER]) = (EVERY, EVERY);
        }
        self.world.add_record_body(&head, &words)?;
        Ok(slot)
    }

    /// Adds `part` as a solid by the export.
    fn solid(&mut self, slot: u32, Part(_, half, x): Part, id: u32) -> Checked {
        let world = &mut self.world;
        world.add_box_collider(
            slot, half, half, half, x, 0.0, 0.0, false, 0.5, 0.0, EVERY, EVERY, id,
        )
    }

    fn rigid(&self, slot: u32) -> Checked<&RigidBody> {
        let body = self
            .world
            .rigid_body_set
            .get(self.world.require_body(slot)?);
        body.ok_or(Physics3DError::BodyNotFound { slot })
    }

    /// Mass, centre and inertia of the body of `slot`, now.
    fn props(&self, slot: u32) -> Checked<[f32; 7]> {
        let props = &self.rigid(slot)?.mass_properties().local_mprops;
        let (com, inertia) = (props.local_com, props.reconstruct_inertia_matrix());
        let diagonal = [inertia.x_axis.x, inertia.y_axis.y, inertia.z_axis.z];
        let [x, y, z] = diagonal;
        let values = [props.mass(), com.x, com.y, com.z, x, y, z];
        Ok(values.map(|value| (value * 1e3).round() / 1e3 + 0.0))
    }
}

/// The body of `slot` has the mass, the centre and the inertia of a body with `parts`.
macro_rules! same {
    ($scene:ident, $slot:ident, $parts:expr, $step:literal) => {
        let twin = $scene.body(1, $parts)?;
        let got = ($scene.props($slot)?, $scene.mass);
        assert_eq!(got, ($scene.props(twin)?, $scene.mass), $step);
    };
}

#[test]
fn any_order() -> Checked {
    for mass in MASSES {
        let mut scene = Scene::new(mass);
        for parts in [[ZONE, CRATE], [CRATE, ZONE]] {
            let slot = scene.body(1, &parts)?;
            same!(scene, slot, &[CRATE], "a record");
        }
        let slot = scene.body(1, &[ZONE])?;
        scene.solid(slot, CRATE, 1)?;
        same!(scene, slot, &[CRATE], "a late solid");
    }
    Ok(())
}

#[test]
fn enable() -> Checked {
    for mass in MASSES {
        let mut scene = Scene::new(mass);
        let slot = scene.body(1, &[CRATE, SIDE, ZONE])?;
        scene.world.set_collider_enabled(slot, 1, false)?;
        same!(scene, slot, &[CRATE], "a solid off");
        scene.world.set_collider_enabled(slot, 1, true)?;
        same!(scene, slot, &[CRATE, SIDE], "a solid on");
        scene.world.set_collider_enabled(slot, 2, false)?;
        scene.world.set_collider_enabled(slot, 2, true)?;
        same!(scene, slot, &[CRATE, SIDE], "the zone off and on");
        scene.world.remove_collider(slot, 1)?;
        same!(scene, slot, &[CRATE], "a solid removed");
    }
    Ok(())
}

#[test]
fn new_shape() -> Checked {
    for mass in MASSES {
        let mut scene = Scene::new(mass);
        let slot = scene.body(1, &[CRATE, SIDE, ZONE])?;
        scene
            .world
            .set_collider_shape(slot, 1, 0, 0.75, 0.75, 0.75)?;
        let wide = Part(LEFT_OUT, 0.75, 1.0);
        same!(scene, slot, &[CRATE, wide], "a new solid shape");
        scene.world.set_collider_shape(slot, 2, 0, 0.5, 0.5, 0.5)?;
        same!(scene, slot, &[CRATE, wide], "a new zone shape");
    }
    Ok(())
}

#[test]
fn wake() -> Checked {
    for mass in MASSES {
        let mut scene = Scene::new(mass);
        for (parts, late) in [(&[ZONE][..], true), (&[CRATE, ZONE][..], false)] {
            let slot = scene.body(1, parts)?;
            scene.world.set_body_dormant(slot, true);
            scene.world.step(DT)?;
            if late {
                scene.solid(slot, CRATE, 1)?;
            }
            scene.world.set_body_dormant(slot, false);
            same!(scene, slot, &[CRATE], "after a freeze");
        }
    }
    Ok(())
}

#[test]
fn body_kind() -> Checked {
    let mut scene = Scene::new(0.0);
    let zoned = scene.body(2, &[CRATE, ZONE])?;
    let alone = scene.body(2, &[CRATE])?;
    scene.world.step(DT)?;
    for slot in [zoned, alone] {
        scene.world.set_body_kind(slot, 1);
    }
    assert_eq!(scene.props(zoned)?, scene.props(alone)?);
    Ok(())
}

#[test]
fn mesh_zone() -> Checked {
    // A closed cube of side 1, each face turned out.
    let corners: Vec<f32> = (0..8u8)
        .flat_map(|i| [i & 1, (i >> 1) & 1, i >> 2].map(|bit| f32::from(bit) - 0.5))
        .collect();
    let faces = [
        0, 2, 3, 0, 3, 1, 4, 5, 7, 4, 7, 6, 0, 1, 5, 0, 5, 4, 2, 6, 7, 2, 7, 3, 0, 4, 6, 0, 6, 2,
        1, 3, 7, 1, 7, 5,
    ];
    for mass in MASSES {
        let mut scene = Scene::new(mass);
        let slot = scene.body(1, &[CRATE])?;
        scene.world.add_mesh_collider(
            slot, &corners, &faces, 2.0, 0.0, 0.0, true, 0.5, 0.0, EVERY, EVERY, 1,
        )?;
        // No export leaves a density out: set the bit, then count again.
        scene.world.collider_mut(slot, 1)?.user_data |= 1 << 64;
        scene.world.set_collider_enabled(slot, 1, false)?;
        scene.world.set_collider_enabled(slot, 1, true)?;
        same!(scene, slot, &[CRATE], "a mesh zone");
    }
    Ok(())
}

/// The bits of the mass, the centre and the inertia of `body`.
fn bits(body: &RigidBody) -> [u32; 7] {
    let props = &body.mass_properties().local_mprops;
    let (com, inertia) = (props.local_com, props.principal_inertia());
    let values = [props.mass(), com.x, com.y, com.z, inertia.x, inertia.y];
    let [m, x, y, z, i, j] = values;
    [m, x, y, z, i, j, inertia.z].map(f32::to_bits)
}

#[test]
fn no_wake() -> Checked {
    for mass in MASSES {
        let mut scene = Scene::new(mass);
        let slot = scene.body(1, &[CRATE, ZONE])?;
        scene.world.step(DT)?;
        let handle = scene.world.require_body(slot)?;
        if let Some(body) = scene.world.rigid_body_set.get_mut(handle) {
            body.sleep();
        }
        scene.world.set_collider_enabled(slot, 1, false)?;
        scene.world.set_collider_enabled(slot, 1, true)?;
        scene.world.step(DT)?;
        let asleep = scene.rigid(slot)?.is_sleeping();
        assert_eq!((asleep, scene.props(slot)?[1]), (true, 0.0), "mass {mass}");

        // With no sensor: bit for bit what Rapier counts on its own.
        let slot = scene.body(1, &[CRATE, SIDE])?;
        scene.world.set_collider_enabled(slot, 1, false)?;
        scene.world.set_collider_enabled(slot, 1, true)?;
        scene.world.step(DT)?;
        let (mut bodies, mut colliders) = (RigidBodySet::new(), ColliderSet::new());
        let raw = bodies.insert(RigidBodyBuilder::dynamic().additional_mass(mass));
        for Part(_, half, x) in [CRATE, SIDE] {
            let shape = ColliderBuilder::cuboid(half, half, half)
                .translation(Vector::new(x, 0.0, 0.0))
                .density(if mass > 0.0 { 0.0 } else { 1.0 });
            colliders.insert_with_parent(shape, raw, &mut bodies);
        }
        if let Some(body) = bodies.get_mut(raw) {
            body.recompute_mass_properties_from_colliders(&colliders);
        }
        let raw = bodies.get(raw).map(bits);
        assert_eq!(Some(bits(scene.rigid(slot)?)), raw, "mass {mass}");
    }
    Ok(())
}
