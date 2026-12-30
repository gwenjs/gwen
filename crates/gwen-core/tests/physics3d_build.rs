//! `Physics3DLink`: the checks of the 3D build buffer (`check_bodies`) and the build of its
//! bodies with their colliders (`build_bodies`).
#![cfg(feature = "physics3d")]
#![allow(
    clippy::bool_assert_comparison,
    reason = "diff hygiene rejects a new assert! line"
)]

use gwen_core::ecs::entity::{EntityId, EntityManager};
use gwen_core::link::Physics3DLink;
use gwen_core::physics3d::body_record::*;
use gwen_core::physics3d::world::{MAX_COLLIDER_MAGNITUDE, MAX_WORLD_EXTENT};
use gwen_core::physics3d::{
    BodyRecordReject as Reject, InvalidColliderReason as Value, Physics3DError, PhysicsWorld3D,
};
use gwen_core::physics_common::body_record as shared;
use gwen_core::transform3d::{Quat, Transform3D, TransformSystem3D, Vec3};

type Outcome = Result<(), Box<dyn std::error::Error>>;
type Verdicts = [(f32, Option<Reject>)];
const ALL: u32 = u32::MAX;
const SIZE: u32 = BODY_WORDS as u32;

fn ready() -> Physics3DLink {
    let mut link = Physics3DLink::new();
    link.init(0.0, 0.0, 0.0);
    link
}

/// Reserves and writes the records; returns the address and the word count.
fn write(link: &mut Physics3DLink, records: &[Vec<u32>]) -> (*const u32, u32) {
    let words = records.concat();
    let address = link.reserve_body_buffer(words.len() as u32);
    link.body_buffer_mut().copy_from_slice(&words);
    (address, words.len() as u32)
}

fn check(link: &mut Physics3DLink, records: &[Vec<u32>]) -> Result<(), Physics3DError> {
    let (_, words) = write(link, records);
    link.check_bodies(words)
}

fn refused(index: u32, reason: Reject) -> Result<(), Physics3DError> {
    Err(Physics3DError::InvalidBodyRecord { index, reason })
}

fn set(words: &mut [u32], index: usize, value: f32) {
    words[index] = value.to_bits();
}

/// A dynamic body record with no collider and no pose.
fn body(slot: u32) -> Vec<u32> {
    let mut words = vec![0; BODY_WORDS];
    words[BODY_SLOT] = slot;
    words[BODY_KIND] = 1;
    set(&mut words, BODY_GRAVITY_SCALE, 1.0);
    words
}

/// The record with a pose: at the origin, not turned.
fn posed(mut words: Vec<u32>) -> Vec<u32> {
    words[BODY_FLAGS] |= BODY_FLAG_POSE;
    set(&mut words, BODY_ROTATION_W, 1.0);
    words
}

/// Appends a collider of `kind` whose three sizes are 1.
fn with(mut words: Vec<u32>, kind: u32) -> Vec<u32> {
    let mut part = vec![0; COLLIDER_WORDS];
    part[COLLIDER_KIND] = kind;
    (part[COLLIDER_MEMBERSHIP], part[COLLIDER_FILTER]) = (ALL, ALL);
    for field in [COLLIDER_A, COLLIDER_B, COLLIDER_C, COLLIDER_DENSITY] {
        set(&mut part, field, 1.0);
    }
    set(&mut part, COLLIDER_FRICTION, 0.5);
    words[BODY_COLLIDERS] += 1;
    words.extend(part);
    words
}

#[test]
fn layout_words() {
    let body_words = [
        BODY_SLOT,
        BODY_KIND,
        BODY_FLAGS,
        BODY_COLLIDERS,
        BODY_X,
        BODY_Y,
        BODY_MASS,
        BODY_GRAVITY_SCALE,
        BODY_LINEAR_DAMPING,
        BODY_ANGULAR_DAMPING,
        BODY_VX,
        BODY_VY,
        BODY_SOLVER_ITERATIONS,
        BODY_Z,
        BODY_ROTATION_X,
        BODY_ROTATION_Y,
        BODY_ROTATION_Z,
        BODY_ROTATION_W,
        BODY_VZ,
        BODY_ANGULAR_X,
        BODY_ANGULAR_Y,
        BODY_ANGULAR_Z,
    ];
    assert_eq!(body_words.to_vec(), (0..BODY_WORDS).collect::<Vec<_>>());
    let collider_words = [
        COLLIDER_KIND,
        COLLIDER_FLAGS,
        COLLIDER_A,
        COLLIDER_B,
        COLLIDER_OFFSET_X,
        COLLIDER_OFFSET_Y,
        COLLIDER_FRICTION,
        COLLIDER_RESTITUTION,
        COLLIDER_DENSITY,
        COLLIDER_MEMBERSHIP,
        COLLIDER_FILTER,
        COLLIDER_C,
        COLLIDER_OFFSET_Z,
    ];
    assert_eq!(
        collider_words.to_vec(),
        (0..COLLIDER_WORDS).collect::<Vec<_>>()
    );
    assert_eq!((BODY_WORDS, COLLIDER_WORDS), (22, 13));
    // The 2D sizes stay in the shared file, with its indexes and flag bits.
    assert_eq!((shared::BODY_WORDS, shared::COLLIDER_WORDS), (13, 11));
    assert_eq!(
        (shared::BODY_SOLVER_ITERATIONS, shared::COLLIDER_FILTER),
        (BODY_SOLVER_ITERATIONS, COLLIDER_FILTER)
    );
    let flags = [
        BODY_FLAG_POSE,
        BODY_FLAG_FIXED_ROTATION,
        BODY_FLAG_CCD_SET,
        BODY_FLAG_CCD_ON,
        COLLIDER_FLAG_SENSOR,
        COLLIDER_FLAG_ONE_WAY,
    ];
    assert_eq!(flags, [1, 2, 4, 8, 1, 2]);
}

#[test]
fn buffer_reuse() -> Outcome {
    let mut link = ready();
    let mut bad = body(1);
    bad[BODY_KIND] = 3;
    let (address, words) = write(&mut link, &[body(0), bad]);
    assert_eq!(link.reserve_body_buffer(words), address);
    assert_eq!(
        link.check_bodies(words),
        refused(1, Reject::UnknownBodyKind)
    );
    // A smaller check reads no word past its count.
    assert_eq!(link.check_bodies(SIZE), Ok(()));
    assert_eq!(link.check_bodies(SIZE - 1), refused(0, Reject::Cut));
    // A smaller size keeps the address and drops the old words.
    assert_eq!(link.reserve_body_buffer(SIZE), address);
    assert_eq!(link.check_bodies(words), refused(1, Reject::Cut));
    assert_eq!(link.check_bodies(ALL), refused(1, Reject::Cut));
    let mut other = ready();
    let mut broken = body(0);
    broken[BODY_KIND] = 3;
    let (elsewhere, _) = write(&mut other, &[broken]);
    assert_ne!(elsewhere, address);
    assert_eq!(link.check_bodies(SIZE), Ok(()));
    assert_eq!(
        other.check_bodies(SIZE),
        refused(0, Reject::UnknownBodyKind)
    );
    Ok(())
}

#[test]
fn no_world_and_no_words() -> Outcome {
    let mut bare = Physics3DLink::new();
    let none = Err(Physics3DError::WorldNotInitialized);
    assert_eq!(bare.check_bodies(0), none);
    assert_eq!(check(&mut bare, &[body(0)]), none);
    let mut link = ready();
    assert_eq!(link.check_bodies(0), Ok(()));
    let good = with(posed(body(0)), 0);
    assert_eq!(check(&mut link, std::slice::from_ref(&good)), Ok(()));
    // No body was added: the slot is free.
    let (mut nodes, entities) = (TransformSystem3D::new(), EntityManager::new(8));
    let added = link.add_body(0, 0.0, 0.0, 0.0, 1, 0.0, 0.0, 0.0, &mut nodes, &entities);
    assert_eq!(added, Ok(true));
    assert_eq!(check(&mut link, &[good]), refused(0, Reject::SlotTaken));
    Ok(())
}

#[test]
fn bad_record_3d() -> Outcome {
    type Spoil = fn(&mut Vec<u32>);
    let cases: [(Reject, &str, Spoil); 8] = [
        (
            Reject::UnknownBodyKind,
            "the body kind is outside 0, 1, and 2",
            |w| w[BODY_KIND] = 3,
        ),
        (
            Reject::Value(Value::UnknownShapeKind),
            "the shape kind is outside 0, 1, and 2",
            |w| w[BODY_WORDS + COLLIDER_KIND] = 3,
        ),
        (
            Reject::Value(Value::NonFinite),
            "a value is not finite",
            |w| set(w, BODY_VZ, f32::NAN),
        ),
        (
            Reject::Value(Value::Negative),
            "a value must not be negative",
            |w| set(w, BODY_MASS, -1.0),
        ),
        (
            Reject::Value(Value::TooLarge),
            "a value is larger than the accepted magnitude",
            |w| set(w, BODY_Z, 2.0e7),
        ),
        (Reject::SlotTaken, "the slot already has a body", |w| {
            w[BODY_SLOT] = 9
        }),
        (
            Reject::SlotRepeated,
            "the slot is twice in the buffer",
            |w| w[BODY_SLOT] = 0,
        ),
        (
            Reject::Cut,
            "the record is cut by the end of the buffer",
            |w| w[BODY_COLLIDERS] = ALL,
        ),
    ];
    let good = [0, 1, 2].map(|slot| with(posed(body(slot)), 1));
    for (reason, text, spoil) in cases {
        // A slot cannot repeat at the first record.
        for bad in u32::from(reason == Reject::SlotRepeated)..3 {
            let mut link = ready();
            let (mut nodes, entities) = (TransformSystem3D::new(), EntityManager::new(16));
            link.add_body(9, 0.0, 0.0, 0.0, 1, 0.0, 0.0, 0.0, &mut nodes, &entities)?;
            let mut records = good.clone();
            spoil(&mut records[bad as usize]);
            let error = check(&mut link, &records)
                .err()
                .ok_or("the bad record passed")?;
            assert_eq!(Err(error), refused(bad, reason));
            assert_eq!(error.code(), "PHYSICS3D:INVALID_BODY_RECORD");
            assert_eq!(error.to_string(), format!("body record {bad}: {text}"));
            assert_eq!(check(&mut link, &good), Ok(()));
        }
    }
    Ok(())
}

#[test]
fn bounds_3d() {
    const FAR: f32 = MAX_WORLD_EXTENT;
    const BIG: f32 = MAX_COLLIDER_MAGNITUDE;
    assert_eq!((FAR, BIG), (1.0e7, 1.0e9));
    let (huge, inf, nan) = (f32::MAX, f32::INFINITY, f32::NAN);
    let (negative, large, finite) = (
        Some(Reject::Value(Value::Negative)),
        Some(Reject::Value(Value::TooLarge)),
        Some(Reject::Value(Value::NonFinite)),
    );
    let mut link = ready();
    // The verdict on one posed record with one collider of `kind`, word `index` set to `value`.
    let mut verdict = |kind: u32, index: usize, value: f32| {
        let mut words = with(posed(body(0)), kind);
        set(&mut words, index, value);
        match check(&mut link, &[words]) {
            Err(Physics3DError::InvalidBodyRecord { index: 0, reason }) => Some(reason),
            other => other.err().map(|_| Reject::Cut),
        }
    };
    let position = [
        (0.0, None),
        (FAR, None),
        (-FAR, None),
        (FAR.next_up(), large),
        (-FAR.next_up(), large),
        (nan, finite),
        (inf, finite),
    ];
    let size = [
        (0.0, None),
        (BIG, None),
        (BIG.next_up(), large),
        (-1.0, negative),
        (nan, finite),
        (inf, finite),
    ];
    let offset = [
        (0.0, None),
        (BIG, None),
        (-BIG, None),
        (BIG.next_up(), large),
        (-BIG.next_up(), large),
        (nan, finite),
        (inf, finite),
    ];
    let weight = [
        (0.0, None),
        (huge, None),
        (-1.0, negative),
        (nan, finite),
        (inf, finite),
        (-inf, finite),
    ];
    let other = [
        (0.0, None),
        (huge, None),
        (-huge, None),
        (nan, finite),
        (inf, finite),
    ];
    let part = |field: usize| BODY_WORDS + field;
    let table: [(&Verdicts, &[usize]); 5] = [
        (&position, &[BODY_X, BODY_Y, BODY_Z]),
        (
            &size,
            &[part(COLLIDER_A), part(COLLIDER_B), part(COLLIDER_C)],
        ),
        (
            &offset,
            &[
                part(COLLIDER_OFFSET_X),
                part(COLLIDER_OFFSET_Y),
                part(COLLIDER_OFFSET_Z),
            ],
        ),
        (
            &weight,
            &[
                BODY_MASS,
                BODY_LINEAR_DAMPING,
                BODY_ANGULAR_DAMPING,
                part(COLLIDER_DENSITY),
            ],
        ),
        (
            &other,
            &[
                BODY_GRAVITY_SCALE,
                BODY_VX,
                BODY_VY,
                BODY_VZ,
                BODY_ANGULAR_X,
                BODY_ANGULAR_Y,
                BODY_ANGULAR_Z,
                part(COLLIDER_FRICTION),
                part(COLLIDER_RESTITUTION),
            ],
        ),
    ];
    for (values, fields) in table {
        for &index in fields {
            for &(value, want) in values {
                assert_eq!(verdict(0, index, value), want, "word {index} = {value}");
            }
        }
    }
    // A ball reads A alone; a capsule reads A and B.
    for (kind, field, want) in [
        (1, COLLIDER_A, large),
        (1, COLLIDER_B, None),
        (1, COLLIDER_C, None),
        (2, COLLIDER_A, large),
        (2, COLLIDER_B, large),
        (2, COLLIDER_C, None),
    ] {
        let got = verdict(kind, part(field), BIG.next_up());
        assert_eq!(got, want, "kind {kind} word {field}");
        if want.is_none() {
            assert_eq!(verdict(kind, part(field), nan), None, "kind {kind}");
        }
    }
}

#[test]
fn rotation_words() -> Outcome {
    let fields = [
        BODY_ROTATION_X,
        BODY_ROTATION_Y,
        BODY_ROTATION_Z,
        BODY_ROTATION_W,
    ];
    let turned = |rotation: [f32; 4]| {
        let mut words = posed(body(0));
        for (field, value) in fields.into_iter().zip(rotation) {
            set(&mut words, field, value);
        }
        words
    };
    let mut link = ready();
    let not_finite = refused(0, Reject::Value(Value::NonFinite));
    for axis in 0..4 {
        for value in [f32::NAN, f32::INFINITY, f32::NEG_INFINITY] {
            let mut rotation = [0.0, 0.0, 0.0, 1.0];
            rotation[axis] = value;
            assert_eq!(check(&mut link, &[turned(rotation)]), not_finite);
        }
        for (value, want) in [
            (2.0, Ok(())),
            (-1.0, Ok(())),
            (1.0e30, refused(0, Reject::RotationWithoutLength)),
            (1.0e-30, refused(0, Reject::RotationWithoutLength)),
        ] {
            let mut rotation = [0.0; 4];
            rotation[axis] = value;
            assert_eq!(check(&mut link, &[turned(rotation)]), want, "{rotation:?}");
        }
    }
    let error = check(&mut link, &[turned([0.0; 4])])
        .err()
        .ok_or("a rotation with no length passed")?;
    assert_eq!(Err(error), refused(0, Reject::RotationWithoutLength));
    assert_eq!(
        error.to_string(),
        "body record 0: the rotation has no length"
    );
    // Without the pose flag the position and rotation words are not read.
    let mut unposed = turned([f32::NAN; 4]);
    unposed[BODY_FLAGS] = 0;
    for field in [BODY_X, BODY_Y, BODY_Z] {
        set(&mut unposed, field, f32::NAN);
    }
    assert_eq!(check(&mut link, &[unposed]), Ok(()));
    Ok(())
}

const HALF: f32 = std::f32::consts::FRAC_1_SQRT_2;

struct Rig {
    link: Physics3DLink,
    nodes: TransformSystem3D,
    entities: EntityManager,
}

impl Rig {
    fn new(gravity: f32) -> Self {
        let mut link = Physics3DLink::new();
        link.init(0.0, gravity, 0.0);
        let (nodes, entities) = (TransformSystem3D::new(), EntityManager::new(64));
        Self {
            link,
            nodes,
            entities,
        }
    }

    fn entity(&mut self) -> Result<EntityId, Box<dyn std::error::Error>> {
        Ok(self.entities.create_entity()?)
    }

    fn slots<const N: usize>(&mut self) -> Result<[u32; N], Box<dyn std::error::Error>> {
        let mut slots = [0; N];
        for slot in &mut slots {
            *slot = self.entity()?.index();
        }
        Ok(slots)
    }

    fn call(&mut self, words: u32) -> Result<(), Physics3DError> {
        self.link
            .build_bodies(words, &mut self.nodes, &self.entities)
    }

    fn build(&mut self, records: &[Vec<u32>]) -> Result<(), Physics3DError> {
        let (_, words) = write(&mut self.link, records);
        self.call(words)
    }

    fn world(&mut self) -> Result<&mut PhysicsWorld3D, Physics3DError> {
        self.link.world_mut()
    }

    fn step(&mut self, frames: u32) -> Result<(), Physics3DError> {
        for _ in 0..frames {
            self.link
                .step(1.0 / 60.0, &mut self.nodes, &self.entities)?;
        }
        Ok(())
    }

    /// Position, rotation, linear then angular velocity; empty without a body.
    fn state(&mut self, slot: u32) -> Result<Vec<f32>, Physics3DError> {
        Ok(self.world()?.get_body_state(slot))
    }

    /// The slots of the colliders around the point, as of the last step.
    fn hits(&mut self, [x, y, z]: [f32; 3]) -> Result<Vec<u32>, Physics3DError> {
        let mut out = [0; 8];
        let found = self.world()?.overlap_shape(
            x,
            y,
            z,
            0.0,
            0.0,
            0.0,
            1.0,
            1,
            0.01,
            0.0,
            0.0,
            ALL,
            ALL,
            &mut out,
            u32::MAX,
        );
        Ok(out[..found as usize].to_vec())
    }

    /// The x speed an `impulse` gives the body from rest.
    fn push(&mut self, slot: u32, impulse: f32) -> Result<f32, Physics3DError> {
        let world = self.world()?;
        world.set_linear_velocity(slot, 0.0, 0.0, 0.0);
        world.apply_impulse(slot, impulse, 0.0, 0.0);
        Ok(world.get_linear_velocity(slot).first().map_or(0.0, |&v| v))
    }

    fn node(&mut self, id: EntityId, at: [f32; 3], turn: Quat, scale: Vec3) {
        let [x, y, z] = at;
        let local = Transform3D::new(Vec3::new(x, y, z), turn, scale);
        self.nodes.add_transform(id, local);
    }

    /// The world pose cached in the node of `id`.
    fn node_pose(&self, id: EntityId) -> Option<(Vec3, Quat)> {
        let node = self.nodes.get_transform(id)?;
        Some((node.world_position(), node.world_rotation()))
    }
}

/// The values to four decimals.
fn near(values: &[f32]) -> Vec<i64> {
    values.iter().map(|v| (v * 1.0e4).round() as i64).collect()
}

/// Writes consecutive float words from `first`.
fn fill<const N: usize>(words: &mut [u32], first: usize, values: [f32; N]) {
    for (index, value) in (first..).zip(values) {
        set(words, index, value);
    }
}

/// The record with a pose at `(x, y, z)`, not turned.
fn at(words: Vec<u32>, [x, y, z]: [f32; 3]) -> Vec<u32> {
    let mut words = posed(words);
    fill(&mut words, BODY_X, [x, y]);
    set(&mut words, BODY_Z, z);
    words
}

/// Appends a collider of `kind`; `values` are `(field, value)` pairs over the sizes of 1.
fn shaped(words: Vec<u32>, kind: u32, values: &[(usize, f32)]) -> Vec<u32> {
    let mut words = with(words, kind);
    let part = words.len() - COLLIDER_WORDS;
    for &(field, value) in values {
        set(&mut words, part + field, value);
    }
    words
}

/// Sets the flags of the last collider.
fn flag(words: &mut [u32], flags: u32) {
    let index = words.len() - COLLIDER_WORDS + COLLIDER_FLAGS;
    words[index] = flags;
}

/// A cube of half size `half`.
fn cube(words: Vec<u32>, half: f32) -> Vec<u32> {
    let sizes = [COLLIDER_A, COLLIDER_B, COLLIDER_C].map(|field| (field, half));
    shaped(words, 0, &sizes)
}

#[test]
fn build_without_world_or_words() -> Outcome {
    let mut bare = Rig::new(0.0);
    bare.link = Physics3DLink::new();
    let none = Err(Physics3DError::WorldNotInitialized);
    assert_eq!(bare.build(&[]), none);
    assert_eq!(bare.build(&[body(0)]), none);
    let mut rig = Rig::new(0.0);
    let id = rig.entity()?;
    let (_, words) = write(&mut rig.link, &[posed(body(id.index()))]);
    assert_eq!(rig.call(0), Ok(()));
    assert_eq!(rig.state(id.index())?, Vec::<f32>::new());
    assert_eq!(rig.node_pose(id), None);
    assert_eq!(rig.call(words), Ok(()));
    assert_eq!(rig.state(id.index())?.len(), 13);
    Ok(())
}

#[test]
fn car_box_and_four_spheres() -> Outcome {
    let mut rig = Rig::new(0.0);
    let [car] = rig.slots()?;
    let chassis = [(COLLIDER_A, 0.5), (COLLIDER_B, 0.25), (COLLIDER_C, 1.0)];
    let mut words = shaped(at(body(car), [10.0, 0.0, 0.0]), 0, &chassis);
    let wheels = [[1.0, 1.5], [-1.0, 1.5], [1.0, -1.5], [-1.0, -1.5]];
    for [x, z] in wheels {
        let wheel = [
            (COLLIDER_A, 0.2),
            (COLLIDER_OFFSET_X, x),
            (COLLIDER_OFFSET_Y, -0.5),
            (COLLIDER_OFFSET_Z, z),
        ];
        words = shaped(words, 1, &wheel);
    }
    rig.build(&[words])?;
    rig.step(1)?;
    // By id, a point inside that collider alone.
    let mut inside = vec![[10.0, 0.0, 0.0]];
    inside.extend(wheels.map(|[x, z]| [10.0 + x, -0.5, z]));
    for (id, &point) in inside.iter().enumerate() {
        assert_eq!(rig.hits(point)?, [car], "collider {id}");
    }
    for id in 0..inside.len() {
        rig.world()?.remove_collider(car, id as u32)?;
        rig.step(1)?;
        for (other, &point) in inside.iter().enumerate() {
            let held = rig.hits(point)? == [car];
            assert_eq!(held, other > id, "removed {id}, point {other}");
        }
    }
    assert_eq!(rig.world()?.has_body(car), true);
    Ok(())
}

#[test]
fn box_capsule_sensor_act() -> Outcome {
    let mut rig = Rig::new(0.0);
    let [zone, under, over, through] = rig.slots()?;
    let mut walls = posed(body(zone));
    walls[BODY_KIND] = 0;
    let floor = [(COLLIDER_B, 0.2), (COLLIDER_OFFSET_X, -4.0)];
    let walls = shaped(walls, 0, &floor);
    let walls = shaped(walls, 2, &[(COLLIDER_A, 0.3), (COLLIDER_B, 1.0)]);
    let mut walls = shaped(walls, 0, &[(COLLIDER_OFFSET_X, 4.0)]);
    flag(&mut walls, COLLIDER_FLAG_SENSOR | COLLIDER_FLAG_ONE_WAY);
    let ball = |slot: u32, position: [f32; 3], vy: f32| {
        let mut words = shaped(at(body(slot), position), 1, &[(COLLIDER_A, 0.2)]);
        set(&mut words, BODY_VY, vy);
        words
    };
    rig.build(&[
        walls,
        ball(under, [-4.0, -2.0, 0.0], 5.0),
        ball(over, [0.0, 3.0, 0.0], -5.0),
        ball(through, [4.0, 3.0, 0.0], -5.0),
    ])?;
    assert_eq!(rig.state(through)?.len(), 13);
    rig.step(30)?;
    assert_eq!(rig.state(under)?[1] < -0.3, true);
    // Along Y the capsule ends at 1.3: its half height of 1 and its radius.
    assert_eq!(rig.state(over)?[1] > 1.4, true);
    // The sensor, at id 2, counts the third ball and lets it go on.
    assert_eq!(rig.state(through)?[8], -5.0);
    let world = rig.world()?;
    let seen = [0, 1, 2].map(|id| world.get_sensor_state(zone, id));
    assert_eq!(seen, [0, 0, 1 | (1 << 32)]);
    Ok(())
}

#[test]
fn one_way_flag_3d() -> Outcome {
    let mut rig = Rig::new(0.0);
    let [flat, first, last] = rig.slots()?;
    let [under, over, stopped] = rig.slots()?;
    let [down_a, up_a, down_b, up_b] = rig.slots()?;
    // A one-way box and its plain sibling.
    let mut ground = posed(body(flat));
    ground[BODY_KIND] = 0;
    let mut ground = shaped(ground, 0, &[(COLLIDER_B, 0.2), (COLLIDER_OFFSET_X, -4.0)]);
    flag(&mut ground, COLLIDER_FLAG_ONE_WAY);
    let ground = shaped(ground, 0, &[(COLLIDER_B, 0.2), (COLLIDER_OFFSET_X, 4.0)]);
    // A one-way box turned a quarter turn about Z: its local +Y is -X.
    let turned = |slot: u32, z: f32| {
        let mut words = at(body(slot), [0.0, 0.0, z]);
        words[BODY_KIND] = 0;
        set(&mut words, BODY_ROTATION_Z, HALF);
        set(&mut words, BODY_ROTATION_W, HALF);
        let mut words = shaped(words, 0, &[(COLLIDER_B, 0.2)]);
        flag(&mut words, COLLIDER_FLAG_ONE_WAY);
        words
    };
    let ball = |slot: u32, position: [f32; 3], velocity: [f32; 2]| {
        let mut words = at(body(slot), position);
        fill(&mut words, BODY_VX, velocity);
        // Turned about X, across the axis of the platforms: its own frame says nothing of theirs.
        set(&mut words, BODY_ROTATION_X, HALF);
        set(&mut words, BODY_ROTATION_W, HALF);
        shaped(words, 1, &[(COLLIDER_A, 0.2)])
    };
    // The platform is built before its balls at z = 10, and after them at z = -10.
    rig.build(&[
        ground,
        ball(under, [-4.0, -1.0, 0.0], [0.0, 5.0]),
        ball(over, [-4.0, 1.0, 0.7], [0.0, -5.0]),
        ball(stopped, [4.0, -1.0, 0.0], [0.0, 5.0]),
        turned(first, 10.0),
        ball(down_a, [-1.0, 0.0, 10.0], [5.0, 0.0]),
        ball(up_a, [1.0, 0.6, 10.0], [-5.0, 0.0]),
        ball(down_b, [-1.0, 0.0, -10.0], [5.0, 0.0]),
        ball(up_b, [1.0, 0.6, -10.0], [-5.0, 0.0]),
        turned(last, -10.0),
    ])?;
    rig.step(30)?;
    assert_eq!(rig.state(under)?[1] > 0.4, true);
    assert_eq!(rig.state(over)?[1] > 0.3, true);
    assert_eq!(rig.state(stopped)?[1] < -0.3, true);
    // Along the platform's +Y, which is -X: stopped at 0.4 before it, or gone past it.
    for (from_above, from_below) in [(down_a, up_a), (down_b, up_b)] {
        assert_eq!(near(&rig.state(from_above)?[..1])[0] / 100, -40);
        assert_eq!(rig.state(from_below)?[0] < -1.0, true);
    }
    Ok(())
}

/// The record through the calls that exist without the buffer, at mass 0 and density 1.
fn separately(rig: &mut Rig, words: &[u32]) -> Result<(), Physics3DError> {
    let float = |index: usize| f32::from_bits(words[index]);
    let (slot, kind) = (words[BODY_SLOT], words[BODY_KIND] as u8);
    let [x, y, z] = [BODY_X, BODY_Y, BODY_Z].map(float);
    let damping = [BODY_LINEAR_DAMPING, BODY_ANGULAR_DAMPING].map(float);
    rig.link.add_body(
        slot,
        x,
        y,
        z,
        kind,
        0.0,
        damping[0],
        damping[1],
        &mut rig.nodes,
        &rig.entities,
    )?;
    let world = rig.world()?;
    let [qx, qy, qz, qw] = [
        BODY_ROTATION_X,
        BODY_ROTATION_Y,
        BODY_ROTATION_Z,
        BODY_ROTATION_W,
    ]
    .map(float);
    let [vx, vy, vz] = [BODY_VX, BODY_VY, BODY_VZ].map(float);
    let [ax, ay, az] = [BODY_ANGULAR_X, BODY_ANGULAR_Y, BODY_ANGULAR_Z].map(float);
    world.set_body_state(slot, x, y, z, qx, qy, qz, qw, vx, vy, vz, ax, ay, az);
    world.set_gravity_scale(slot, float(BODY_GRAVITY_SCALE));
    if words[BODY_FLAGS] & BODY_FLAG_FIXED_ROTATION != 0 {
        world.lock_rotations(slot, true, true, true);
    }
    world.set_body_solver_iterations(slot, words[BODY_SOLVER_ITERATIONS]);
    for (id, part) in words[BODY_WORDS..].chunks(COLLIDER_WORDS).enumerate() {
        let float = |index: usize| f32::from_bits(part[index]);
        let [a, b, c] = [COLLIDER_A, COLLIDER_B, COLLIDER_C].map(float);
        let [ox, oy, oz] = [COLLIDER_OFFSET_X, COLLIDER_OFFSET_Y, COLLIDER_OFFSET_Z].map(float);
        let sensor = part[COLLIDER_FLAGS] & COLLIDER_FLAG_SENSOR != 0;
        let [friction, restitution] = [COLLIDER_FRICTION, COLLIDER_RESTITUTION].map(float);
        let (member, filter) = (part[COLLIDER_MEMBERSHIP], part[COLLIDER_FILTER]);
        let id = id as u32;
        match part[COLLIDER_KIND] {
            0 => world.add_box_collider(
                slot,
                a,
                b,
                c,
                ox,
                oy,
                oz,
                sensor,
                friction,
                restitution,
                member,
                filter,
                id,
            )?,
            1 => world.add_sphere_collider(
                slot,
                a,
                ox,
                oy,
                oz,
                sensor,
                friction,
                restitution,
                member,
                filter,
                id,
            )?,
            _ => world.add_capsule_collider(
                slot,
                a,
                b,
                ox,
                oy,
                oz,
                sensor,
                friction,
                restitution,
                member,
                filter,
                id,
                None,
            )?,
        }
    }
    Ok(())
}

#[test]
fn record_acts_as_separate_calls() -> Outcome {
    type States = Result<Vec<Vec<f32>>, Box<dyn std::error::Error>>;
    /// A tumbling box and a locked one on a floor, walls of two other groups on the way of the
    /// first, and a kinematic shelf under a ball, beside a capsule with a ball.
    fn run(records: bool, unset: Option<usize>) -> States {
        let mut rig = Rig::new(-9.81);
        let slots: [u32; 8] = rig.slots()?;
        let kind = |mut words: Vec<u32>, kind: u32| {
            words[BODY_KIND] = kind;
            words
        };
        let groups = |mut words: Vec<u32>, member: u32, filter: u32| {
            let part = words.len() - COLLIDER_WORDS;
            words[part + COLLIDER_MEMBERSHIP] = member;
            words[part + COLLIDER_FILTER] = filter;
            words
        };
        let slab = [(COLLIDER_A, 14.0), (COLLIDER_B, 0.5), (COLLIDER_C, 14.0)];
        let wall = [(COLLIDER_A, 0.2), (COLLIDER_B, 2.0), (COLLIDER_C, 4.0)];
        let fixed = |slot: u32, position: [f32; 3]| kind(at(body(slot), position), 0);
        let mut moved = at(body(slots[1]), [-8.0, 1.2, 0.3]);
        fill(&mut moved, BODY_ROTATION_X, [0.1, 0.2, 0.3, 0.9]);
        set(&mut moved, BODY_GRAVITY_SCALE, 0.5);
        fill(&mut moved, BODY_LINEAR_DAMPING, [0.7, 0.4]);
        fill(&mut moved, BODY_VX, [2.0, 1.0]);
        fill(&mut moved, BODY_VZ, [0.3, 1.0, 2.0, 3.0]);
        moved[BODY_SOLVER_ITERATIONS] = 4;
        let tumbling = [
            (COLLIDER_B, 0.25),
            (COLLIDER_C, 0.5),
            (COLLIDER_FRICTION, 0.9),
            (COLLIDER_RESTITUTION, 0.8),
            (COLLIDER_OFFSET_X, 0.5),
            (COLLIDER_OFFSET_Y, 0.1),
            (COLLIDER_OFFSET_Z, 0.2),
        ];
        // Its groups pass both walls, and each of the two words left at `ALL` meets one.
        let mut moved = groups(shaped(moved, 0, &tumbling), 1, 1);
        let mut locked = moved.clone();
        locked[BODY_SLOT] = slots[2];
        locked[BODY_FLAGS] |= BODY_FLAG_FIXED_ROTATION;
        set(&mut locked, BODY_X, 0.0);
        if let Some(word) = unset {
            let part = BODY_WORDS;
            moved[word] = match word {
                BODY_GRAVITY_SCALE | BODY_ROTATION_W => 1.0f32.to_bits(),
                _ if word == part + COLLIDER_MEMBERSHIP || word == part + COLLIDER_FILTER => ALL,
                _ => 0,
            };
        }
        let rider = shaped(at(body(slots[6]), [8.0, 2.0, 0.0]), 1, &[(COLLIDER_A, 0.3)]);
        let capsule = [(COLLIDER_A, 0.2), (COLLIDER_B, 0.5)];
        let capsule = shaped(at(body(slots[7]), [11.0, 1.0, 0.0]), 2, &capsule);
        let head = [
            (COLLIDER_A, 0.3),
            (COLLIDER_OFFSET_X, 0.4),
            (COLLIDER_OFFSET_Y, 0.9),
        ];
        let scene = [
            shaped(fixed(slots[0], [0.0, -0.5, 0.0]), 0, &slab),
            moved,
            locked,
            groups(shaped(fixed(slots[3], [-5.5, 1.0, 0.0]), 0, &wall), 2, 2),
            groups(shaped(fixed(slots[4], [-5.5, 1.0, 0.0]), 0, &wall), 4, 4),
            kind(cube(at(body(slots[5]), [8.0, 1.0, 0.0]), 0.5), 2),
            rider,
            shaped(capsule, 1, &head),
        ];
        if records {
            rig.build(&scene)?;
        } else {
            for words in &scene {
                separately(&mut rig, words)?;
            }
        }
        rig.step(90)?;
        Ok(slots
            .iter()
            .map(|&slot| rig.state(slot))
            .collect::<Result<_, _>>()?)
    }
    let reference = run(false, None)?;
    assert_eq!(run(true, None)?, reference);
    // Each compared word shows in the scene: its default gives another run.
    let body_words = [
        BODY_X,
        BODY_Y,
        BODY_Z,
        BODY_ROTATION_X,
        BODY_ROTATION_Y,
        BODY_ROTATION_Z,
        BODY_ROTATION_W,
        BODY_GRAVITY_SCALE,
        BODY_LINEAR_DAMPING,
        BODY_ANGULAR_DAMPING,
        BODY_VX,
        BODY_VY,
        BODY_VZ,
        BODY_ANGULAR_X,
        BODY_ANGULAR_Y,
        BODY_ANGULAR_Z,
        BODY_SOLVER_ITERATIONS,
    ];
    let collider_words = [
        COLLIDER_FRICTION,
        COLLIDER_RESTITUTION,
        COLLIDER_OFFSET_X,
        COLLIDER_OFFSET_Y,
        COLLIDER_OFFSET_Z,
        COLLIDER_MEMBERSHIP,
        COLLIDER_FILTER,
    ]
    .map(|field| BODY_WORDS + field);
    // The sweep proves the scene, not memory safety: Miri is too slow for its runs.
    let swept = if cfg!(miri) { 0 } else { usize::MAX };
    for word in body_words.into_iter().chain(collider_words).take(swept) {
        assert_eq!(run(false, Some(word))? != reference, true, "word {word}");
    }
    Ok(())
}

#[test]
fn total_mass_holds() -> Outcome {
    let mut rig = Rig::new(0.0);
    let [heavy] = rig.slots()?;
    let mut words = posed(body(heavy));
    set(&mut words, BODY_MASS, 2.0);
    let words = shaped(words, 0, &[(COLLIDER_OFFSET_X, -2.0)]);
    rig.build(&[shaped(words, 0, &[(COLLIDER_OFFSET_X, 2.0)])])?;
    // A mass of 2 takes a speed of 1 from an impulse of 2.
    assert_eq!(rig.push(heavy, 2.0)?, 1.0, "at once");
    rig.world()?.remove_collider(heavy, 0)?;
    assert_eq!(rig.push(heavy, 2.0)?, 1.0, "after a removal");
    rig.step(1)?;
    assert_eq!(rig.push(heavy, 2.0)?, 1.0, "after a removal and a step");
    rig.world()?.add_box_collider(
        heavy, 1.0, 1.0, 1.0, 0.0, 3.0, 0.0, false, 0.5, 0.0, ALL, ALL, 7,
    )?;
    assert_eq!(rig.push(heavy, 2.0)?, 1.0, "with a late box");
    rig.step(1)?;
    assert_eq!(rig.push(heavy, 2.0)?, 1.0, "with a late box and a step");
    let points = [0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0];
    rig.world()?.add_convex_collider(
        heavy, &points, 0.0, -3.0, 0.0, false, 0.5, 0.0, 5.0, ALL, ALL, 8,
    )?;
    assert_eq!(rig.push(heavy, 2.0)?, 1.0, "with a late convex");
    rig.step(1)?;
    assert_eq!(rig.push(heavy, 2.0)?, 1.0, "with a late convex and a step");
    // A push beside the centre turns it.
    let world = rig.world()?;
    world.add_force_at_point(heavy, 0.0, 0.0, 10.0, 2.0, 0.0, 0.0);
    rig.step(1)?;
    assert_eq!(rig.state(heavy)?[11] < 0.0, true);
    Ok(())
}

#[test]
fn density_decides_without_mass() -> Outcome {
    let mut rig = Rig::new(0.0);
    let [light, dense, driven] = rig.slots()?;
    // A half size of 0.5 makes a volume of 1: the mass is the density.
    let weighted = |slot: u32, x: f32, density: f32| {
        let mut words = cube(at(body(slot), [x, 0.0, 0.0]), 0.5);
        set(&mut words, BODY_WORDS + COLLIDER_DENSITY, density);
        words
    };
    // A mass on a kinematic record is no total.
    let mut kinematic = weighted(driven, 10.0, 4.0);
    kinematic[BODY_KIND] = 2;
    set(&mut kinematic, BODY_MASS, 9.0);
    rig.build(&[
        weighted(light, 0.0, 2.0),
        weighted(dense, 5.0, 4.0),
        kinematic,
    ])?;
    assert_eq!(rig.push(light, 4.0)?, 2.0);
    assert_eq!(rig.push(dense, 4.0)?, 1.0);
    rig.world()?.set_body_kind(driven, 1);
    rig.step(1)?;
    assert_eq!(rig.push(driven, 4.0)?, 1.0);
    Ok(())
}

#[test]
fn reused_slot_adds_mass() -> Outcome {
    let mut rig = Rig::new(0.0);
    let [slot] = rig.slots()?;
    let mut words = cube(posed(body(slot)), 0.5);
    set(&mut words, BODY_MASS, 2.0);
    rig.build(&[words])?;
    assert_eq!(rig.push(slot, 4.0)?, 2.0);
    rig.world()?.remove_body(slot);
    let (nodes, entities) = (&mut rig.nodes, &rig.entities);
    rig.link
        .add_body(slot, 0.0, 0.0, 0.0, 1, 3.0, 0.0, 0.0, nodes, entities)?;
    rig.world()?.add_box_collider(
        slot, 0.5, 0.5, 0.5, 0.0, 0.0, 0.0, false, 0.5, 0.0, ALL, ALL, 0,
    )?;
    rig.step(1)?;
    // Its own 3 and the 1 of the box.
    assert_eq!(rig.push(slot, 4.0)?, 1.0);
    Ok(())
}

#[test]
fn bad_record_builds_nothing() -> Outcome {
    let mut rig = Rig::new(0.0);
    let [taken] = rig.slots()?;
    rig.build(&[posed(body(taken))])?;
    let ids = [rig.entity()?, rig.entity()?, rig.entity()?];
    let good = ids.map(|id| {
        let mut words = shaped(at(body(id.index()), [5.0, 5.0, 5.0]), 1, &[]);
        words[BODY_KIND] = 0;
        words
    });
    let cases = [
        (Reject::UnknownBodyKind, BODY_KIND, 3),
        (Reject::Value(Value::NonFinite), BODY_VZ, f32::NAN.to_bits()),
        (Reject::SlotTaken, BODY_SLOT, taken),
    ];
    for (reason, word, value) in cases {
        // The bad record is the last: the two before it are good.
        let mut records = good.clone();
        records[2][word] = value;
        assert_eq!(rig.build(&records), refused(2, reason));
        rig.step(1)?;
        for id in ids {
            assert_eq!(rig.state(id.index())?, Vec::<f32>::new(), "{reason:?}");
            assert_eq!(rig.node_pose(id), None, "{reason:?}");
        }
        assert_eq!(rig.hits([5.0, 5.0, 5.0])?, Vec::<u32>::new());
    }
    assert_eq!(rig.build(&good), Ok(()));
    rig.step(1)?;
    assert_eq!(rig.hits([5.0, 5.0, 5.0])?.len(), 3);
    assert_eq!(rig.build(&good), refused(0, Reject::SlotTaken));
    rig.step(1)?;
    assert_eq!(rig.hits([5.0, 5.0, 5.0])?.len(), 3);
    Ok(())
}

#[test]
fn start_motion_and_locks() -> Outcome {
    let mut rig = Rig::new(0.0);
    let [moving, free, locked] = rig.slots()?;
    let mut words = at(body(moving), [1.0, 2.0, 3.0]);
    fill(&mut words, BODY_ROTATION_Z, [3.0, 3.0]);
    fill(&mut words, BODY_VX, [1.0, 2.0]);
    fill(&mut words, BODY_VZ, [3.0, 4.0, 5.0, 6.0]);
    let mut stiff = cube(at(body(locked), [10.0, 0.0, 0.0]), 0.5);
    stiff[BODY_FLAGS] |= BODY_FLAG_FIXED_ROTATION;
    rig.build(&[words, cube(at(body(free), [5.0, 0.0, 0.0]), 0.5), stiff])?;
    let started = [
        1.0, 2.0, 3.0, 0.0, 0.0, HALF, HALF, 1.0, 2.0, 3.0, 4.0, 5.0, 6.0,
    ];
    assert_eq!(near(&rig.state(moving)?), near(&started));
    for slot in [free, locked] {
        rig.world()?.apply_angular_impulse(slot, 1.0, 1.0, 1.0);
    }
    // A cube of mass 1 and side 1 has an inertia of 1/6 on each axis.
    assert_eq!(near(&rig.state(free)?[10..]), near(&[6.0, 6.0, 6.0]));
    assert_eq!(near(&rig.state(locked)?[10..]), near(&[0.0, 0.0, 0.0]));
    Ok(())
}

#[test]
fn ccd_stops_at_kinematic_wall() -> Outcome {
    let mut rig = Rig::new(0.0);
    let [wall, unset, off, on, not_set] = rig.slots()?;
    let thin = [(COLLIDER_A, 0.05), (COLLIDER_B, 2.0), (COLLIDER_C, 5.0)];
    let mut records = vec![shaped(at(body(wall), [4.2, 0.0, 0.0]), 0, &thin)];
    records[0][BODY_KIND] = 2;
    let balls = [
        (unset, -3.0, 0),
        (off, -1.0, BODY_FLAG_CCD_SET),
        (on, 1.0, BODY_FLAG_CCD_SET | BODY_FLAG_CCD_ON),
        // The on bit says nothing without the set bit.
        (not_set, 3.0, BODY_FLAG_CCD_ON),
    ];
    for (slot, z, flags) in balls {
        let ball = [(COLLIDER_A, 0.1)];
        let mut words = shaped(at(body(slot), [0.0, 0.0, z]), 1, &ball);
        words[BODY_FLAGS] |= flags;
        set(&mut words, BODY_VX, 100.0);
        records.push(words);
    }
    rig.build(&records)?;
    rig.step(10)?;
    let mut crossed = Vec::new();
    assert_eq!(rig.world()?.has_body(wall), true);
    for (slot, ..) in balls {
        crossed.push(rig.state(slot)?[0] > 4.2);
    }
    assert_eq!(crossed, [true, true, false, true]);
    Ok(())
}

#[test]
fn solver_iterations_capped() -> Outcome {
    /// A heavy box on a light one on a floor: each iteration moves the result.
    fn stack(iterations: u32) -> Result<Vec<f32>, Box<dyn std::error::Error>> {
        let mut rig = Rig::new(-9.81);
        let [floor, light, heavy] = rig.slots()?;
        let mut ground = cube(at(body(floor), [0.0, -5.0, 0.0]), 5.0);
        ground[BODY_KIND] = 0;
        let mut records = vec![ground];
        for (slot, y, density) in [(light, 0.5, 1.0), (heavy, 1.45, 100.0)] {
            let mut words = cube(at(body(slot), [0.0, y, 0.0]), 0.5);
            words[BODY_SOLVER_ITERATIONS] = iterations;
            set(&mut words, BODY_WORDS + COLLIDER_DENSITY, density);
            records.push(words);
        }
        rig.build(&records)?;
        rig.step(10)?;
        Ok([rig.state(light)?, rig.state(heavy)?].concat())
    }
    let sixteen = stack(16)?;
    assert_ne!(stack(15)?, sixteen);
    assert_eq!(stack(17)?, sixteen);
    assert_eq!(stack(u32::MAX)?, sixteen);
    Ok(())
}

#[test]
fn build_keeps_words_per_engine() -> Outcome {
    let (mut rig, mut other) = (Rig::new(0.0), Rig::new(0.0));
    let slots: [u32; 3] = rig.slots()?;
    let records = slots.map(|slot| {
        let position = [5.0 * slot as f32, 0.0, 0.0];
        shaped(at(body(slot), position), 1, &[])
    });
    assert_eq!(rig.build(&records), Ok(()));
    assert_eq!(rig.link.body_buffer_mut(), records.concat().as_slice());
    rig.step(1)?;
    other.step(1)?;
    for slot in slots {
        assert_eq!(rig.state(slot)?.len(), 13);
        assert_eq!(other.state(slot)?, Vec::<f32>::new());
    }
    assert_eq!(other.hits([0.0, 0.0, 0.0])?, Vec::<u32>::new());
    for slot in slots {
        rig.world()?.remove_body(slot);
    }
    rig.build(&records[..1])?;
    let world = rig.world()?;
    assert_eq!(slots.map(|slot| world.has_body(slot)), [true, false, false]);
    Ok(())
}

/// A record with no pose, whose position and rotation words are not numbers.
fn unread(slot: u32, kind: u32) -> Vec<u32> {
    let mut words = body(slot);
    words[BODY_KIND] = kind;
    fill(&mut words, BODY_X, [f32::NAN; 2]);
    fill(&mut words, BODY_Z, [f32::NAN; 5]);
    words
}

#[test]
fn unposed_takes_node_world_pose() -> Outcome {
    let mut rig = Rig::new(0.0);
    let [root, parent] = [rig.entity()?, rig.entity()?];
    let [moving, fixed, bare] = [rig.entity()?, rig.entity()?, rig.entity()?];
    let quarter_z = Quat::new(0.0, 0.0, HALF, HALF);
    let quarter_x = Quat::new(HALF, 0.0, 0.0, HALF);
    let scale = Vec3::new(2.0, 3.0, 1.0);
    rig.node(root, [0.0, 0.0, 0.0], quarter_z, scale);
    rig.node(parent, [1.0, 1.0, 0.0], Quat::IDENTITY, Vec3::ONE);
    rig.nodes.set_parent(parent, Some(root))?;
    for child in [moving, fixed] {
        rig.node(child, [1.0, 0.0, 0.0], quarter_x, Vec3::ONE);
        rig.nodes.set_parent(child, Some(parent))?;
    }
    rig.nodes.update();
    let move_root = |rig: &mut Rig, x: f32| {
        if let Some(node) = rig.nodes.get_transform_mut(root) {
            node.set_position(Vec3::new(x, 0.0, 0.0));
        }
    };
    rig.build(&[
        unread(moving.index(), 1),
        unread(fixed.index(), 0),
        unread(bare.index(), 1),
    ])?;
    assert_eq!(rig.node_pose(bare), Some((Vec3::ZERO, Quat::IDENTITY)));
    let origin = [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0];
    assert_eq!(rig.state(bare.index())?[..7], origin);
    // A refused step leaves the poses to take.
    let refused = rig.link.step(f32::NAN, &mut rig.nodes, &rig.entities);
    assert_eq!(refused.is_err(), true);
    move_root(&mut rig, 20.0);
    rig.step(1)?;
    // The parent is at (20, 0, 0) + the quarter turn of (2, 3, 0); the child adds that of (2, 0, 0).
    let world = [17.0, 4.0, 0.0, 0.5, 0.5, 0.5, 0.5];
    for child in [moving, fixed] {
        assert_eq!(near(&rig.state(child.index())?[..7]), near(&world));
    }
    assert_eq!(rig.state(bare.index())?[..7], origin);
    Ok(())
}

#[test]
fn given_pose_and_node() -> Outcome {
    let mut rig = Rig::new(0.0);
    let [held, made] = [rig.entity()?, rig.entity()?];
    rig.node(held, [1.0, 2.0, 3.0], Quat::IDENTITY, Vec3::ONE);
    let record = |slot: u32| {
        let mut words = at(body(slot), [3.0, 4.0, 5.0]);
        words[BODY_KIND] = 0;
        fill(&mut words, BODY_ROTATION_Z, [2.0, 2.0]);
        words
    };
    // Slot 50 has no live entity: a body, no node.
    rig.build(&[record(held.index()), record(made.index()), record(50)])?;
    let generation = rig.entities.get_generation(50).unwrap_or(u32::MAX);
    assert_eq!(rig.node_pose(EntityId::from_parts(50, generation)), None);
    rig.step(1)?;
    rig.nodes.update();
    let kept = (Vec3::new(1.0, 2.0, 3.0), Quat::IDENTITY);
    assert_eq!(rig.node_pose(held), Some(kept));
    let (position, turn) = rig.node_pose(made).ok_or("no node was created")?;
    assert_eq!(position, Vec3::new(3.0, 4.0, 5.0));
    let turned = [turn.x, turn.y, turn.z, turn.w];
    assert_eq!(near(&turned), near(&[0.0, 0.0, HALF, HALF]));
    let given = [3.0, 4.0, 5.0, 0.0, 0.0, HALF, HALF];
    for slot in [held.index(), made.index(), 50] {
        assert_eq!(near(&rig.state(slot)?[..7]), near(&given));
    }
    Ok(())
}

#[test]
fn written_pose_is_kept() -> Outcome {
    let mut rig = Rig::new(0.0);
    let kinds = [0, 1, 2, 2, 1, 0, 2];
    let mut slots = Vec::new();
    for _ in kinds {
        let id = rig.entity()?;
        rig.node(id, [5.0, 0.0, 0.0], Quat::IDENTITY, Vec3::ONE);
        slots.push(id.index());
    }
    let records: Vec<_> = slots
        .iter()
        .zip(kinds)
        .map(|(&s, k)| unread(s, k))
        .collect();
    rig.build(&records)?;
    let world = rig.world()?;
    let built = slots.iter().filter(|&&slot| world.has_body(slot));
    assert_eq!(built.count(), 7);
    for (index, &slot) in slots[..3].iter().enumerate() {
        let y = index as f32;
        world.set_body_state(
            slot, 1.0, y, 1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0,
        );
    }
    // A target at the origin, where an unposed body is, counts too.
    world.set_kinematic_position(slots[3], 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0);
    for &slot in &slots[4..6] {
        world.set_kinematic_position(slot, 2.0, 2.0, 2.0, 0.0, 0.0, 0.0, 1.0);
    }
    rig.step(1)?;
    let mut positions = Vec::new();
    for slot in slots {
        positions.push(rig.state(slot)?[..3].to_vec());
    }
    let node = [5.0, 0.0, 0.0];
    let kept = [[1.0, 0.0, 1.0], [1.0, 1.0, 1.0], [1.0, 2.0, 1.0], [0.0; 3]];
    assert_eq!(positions[..4], kept);
    // A dynamic or a fixed body has no kinematic target: it takes its node.
    assert_eq!(positions[4..], [node, node, node]);
    Ok(())
}

#[test]
fn removed_body_leaves_no_pose() -> Outcome {
    let mut rig = Rig::new(0.0);
    let id = rig.entity()?;
    let slot = id.index();
    rig.node(id, [5.0, 0.0, 0.0], Quat::IDENTITY, Vec3::ONE);
    rig.build(&[unread(slot, 1)])?;
    assert_eq!(rig.world()?.remove_body(slot), true);
    let (nodes, entities) = (&mut rig.nodes, &rig.entities);
    rig.link
        .add_body(slot, 1.0, 2.0, 3.0, 1, 0.0, 0.0, 0.0, nodes, entities)?;
    rig.step(1)?;
    assert_eq!(rig.state(slot)?[..3], [1.0, 2.0, 3.0]);
    Ok(())
}
