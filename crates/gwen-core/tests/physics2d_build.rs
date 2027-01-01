//! `Physics2DLink::build_bodies`: one buffer of 32 bit words builds 1..N bodies, all or none.
#![cfg(feature = "physics2d")]
#![allow(
    clippy::bool_assert_comparison,
    reason = "diff hygiene rejects a new assert! line"
)]

use gwen_core::ecs::entity::{EntityId, EntityManager};
use gwen_core::link::Physics2DLink;
use gwen_core::physics2d::body_record::*;
use gwen_core::physics2d::{
    BodyRecordReject as Reject, ColliderOptions, CollisionGroups, InvalidColliderReason as Value,
    Physics2DError, PhysicsMaterial, PhysicsWorld, MAX_WORLD_EXTENT,
};
use gwen_core::transform::{Transform, TransformSystem};
use gwen_core::transform_math::Vec2;

type Outcome = Result<(), Box<dyn std::error::Error>>;
type States = Result<Vec<Option<[f32; 5]>>, Box<dyn std::error::Error>>;
type Verdicts = [(f32, Option<Reject>)];
const ALL: u32 = u32::MAX;

struct Rig {
    link: Physics2DLink,
    nodes: TransformSystem,
    entities: EntityManager,
}

impl Rig {
    fn new(gravity: f32) -> Result<Self, Physics2DError> {
        let mut link = Physics2DLink::new();
        link.init(0.0, gravity, None)?;
        let (nodes, entities) = (TransformSystem::new(), EntityManager::new(64));
        Ok(Self {
            link,
            nodes,
            entities,
        })
    }

    fn entity(&mut self) -> Result<EntityId, Box<dyn std::error::Error>> {
        Ok(self.entities.create_entity()?)
    }

    fn slot(&mut self) -> Result<u32, Box<dyn std::error::Error>> {
        Ok(self.entity()?.index())
    }

    fn write(&mut self, records: &[Vec<u32>]) -> (*const u32, u32) {
        let words = records.concat();
        let address = self.link.reserve_body_buffer(words.len() as u32);
        self.link.body_buffer_mut().copy_from_slice(&words);
        (address, words.len() as u32)
    }

    fn call(&mut self, words: u32) -> Result<(), Physics2DError> {
        self.link
            .build_bodies(words, &mut self.nodes, &self.entities)
    }

    fn build(&mut self, records: &[Vec<u32>]) -> Result<(), Physics2DError> {
        let (_, words) = self.write(records);
        self.call(words)
    }

    fn world(&mut self) -> Result<&mut PhysicsWorld, Physics2DError> {
        self.link
            .world_mut()
            .ok_or(Physics2DError::WorldNotInitialized)
    }

    fn step(&mut self, frames: u32) -> Result<(), Physics2DError> {
        for _ in 0..frames {
            self.link
                .step(1.0 / 60.0, &mut self.nodes, &self.entities)?;
        }
        Ok(())
    }

    /// `[x, y, rotation, vx, vy]`, or `None` without a body.
    fn state(&self, slot: u32) -> Result<Option<[f32; 5]>, Physics2DError> {
        let pose = self.link.body_pose(slot, &self.nodes, &self.entities)?;
        let velocity = self.link.body_velocity(slot)?;
        Ok(pose
            .zip(velocity)
            .map(|((x, y, r), (vx, vy))| [x, y, r, vx, vy]))
    }
}

/// A dynamic body record with no collider and no pose.
fn body(slot: u32) -> Vec<u32> {
    let mut words = vec![0; BODY_WORDS];
    words[BODY_SLOT] = slot;
    words[BODY_KIND] = 1;
    set(&mut words, BODY_GRAVITY_SCALE, 1.0);
    words
}

fn set(words: &mut [u32], index: usize, value: f32) {
    words[index] = value.to_bits();
}

fn posed(mut words: Vec<u32>, x: f32, y: f32) -> Vec<u32> {
    words[BODY_FLAGS] |= BODY_FLAG_POSE;
    set(&mut words, BODY_X, x);
    set(&mut words, BODY_Y, y);
    words
}

/// Appends a collider; `values` are `(field, value)` pairs over the defaults.
fn with(mut words: Vec<u32>, kind: u32, a: f32, b: f32, values: &[(usize, f32)]) -> Vec<u32> {
    let mut part = vec![0; COLLIDER_WORDS];
    part[COLLIDER_KIND] = kind;
    (part[COLLIDER_MEMBERSHIP], part[COLLIDER_FILTER]) = (ALL, ALL);
    let defaults = [
        (COLLIDER_A, a),
        (COLLIDER_B, b),
        (COLLIDER_FRICTION, 0.5),
        (COLLIDER_DENSITY, 1.0),
    ];
    for &(field, value) in defaults.iter().chain(values) {
        set(&mut part, field, value);
    }
    words[BODY_COLLIDERS] += 1;
    words.extend(part);
    words
}

/// The record through the calls that exist without the buffer.
fn separately(rig: &mut Rig, words: &[u32]) -> Result<(), Physics2DError> {
    let float = |index: usize| f32::from_bits(words[index]);
    let flags = words[BODY_FLAGS];
    let at = (flags & BODY_FLAG_POSE != 0).then(|| (float(BODY_X), float(BODY_Y)));
    let raw = rig.link.add_rigid_body(
        words[BODY_SLOT],
        at.map(|p| p.0),
        at.map(|p| p.1),
        words[BODY_KIND] as u8,
        float(BODY_MASS),
        float(BODY_GRAVITY_SCALE),
        float(BODY_LINEAR_DAMPING),
        float(BODY_ANGULAR_DAMPING),
        float(BODY_VX),
        float(BODY_VY),
        None,
        Some(words[BODY_SOLVER_ITERATIONS] as usize),
        &mut rig.nodes,
        &rig.entities,
    )?;
    let world = rig.world()?;
    if flags & BODY_FLAG_FIXED_ROTATION != 0 {
        world.lock_body_rotation(words[BODY_SLOT], true)?;
    }
    for (id, part) in words[BODY_WORDS..].chunks(COLLIDER_WORDS).enumerate() {
        let float = |index: usize| f32::from_bits(part[index]);
        // A dynamic body with a mass takes colliders that weigh nothing.
        let massed = words[BODY_KIND] == 1 && f32::from_bits(words[BODY_MASS]) > 0.0;
        let opts = ColliderOptions {
            material: PhysicsMaterial {
                friction: float(COLLIDER_FRICTION),
                restitution: float(COLLIDER_RESTITUTION),
            },
            is_sensor: part[COLLIDER_FLAGS] & COLLIDER_FLAG_SENSOR != 0,
            density: if massed { 0.0 } else { float(COLLIDER_DENSITY) },
            density_left_out: false,
            groups: CollisionGroups {
                membership: part[COLLIDER_MEMBERSHIP],
                filter: part[COLLIDER_FILTER],
            },
            collider_id: id as u32,
            offset_x: float(COLLIDER_OFFSET_X),
            offset_y: float(COLLIDER_OFFSET_Y),
            is_one_way: part[COLLIDER_FLAGS] & COLLIDER_FLAG_ONE_WAY != 0,
        };
        let (a, b) = (float(COLLIDER_A), float(COLLIDER_B));
        match part[COLLIDER_KIND] {
            0 => world.add_box_collider(raw, a, b, opts)?,
            1 => world.add_ball_collider(raw, a, opts)?,
            _ => world.add_capsule_collider(raw, a, b, opts)?,
        }
    }
    Ok(())
}

#[test]
fn one_record_builds_a_body_and_three_colliders() -> Outcome {
    let mut rig = Rig::new(0.0)?;
    let (one, two, three) = (rig.entity()?, rig.entity()?, rig.entity()?);
    let at = Transform {
        position: Vec2::new(7.0, 8.0),
        rotation: 0.0,
        scale: Vec2::new(1.0, 1.0),
    };
    rig.nodes.add_transform(two, at);
    let parts = with(
        posed(body(one.index()), 10.0, 4.0),
        0,
        0.5,
        0.5,
        &[(COLLIDER_OFFSET_X, -2.0)],
    );
    let parts = with(parts, 2, 0.5, 1.0, &[(COLLIDER_OFFSET_X, 2.0)]);
    let mut parts = with(parts, 1, 0.3, 0.0, &[(COLLIDER_OFFSET_Y, -3.0)]);
    let flags = parts.len() - COLLIDER_WORDS + COLLIDER_FLAGS;
    parts[flags] = COLLIDER_FLAG_SENSOR;
    // A ball over the third collider: a solid one would push it away.
    let guest = rig.slot()?;
    let ball = with(posed(body(guest), 10.4, 1.0), 1, 0.2, 0.0, &[]);
    rig.build(&[parts, body(two.index()), body(three.index()), ball])?;
    assert_eq!(rig.nodes.get_transform(one).is_some(), true);
    assert_eq!(rig.nodes.get_transform(three).is_some(), true);
    rig.step(10)?;
    assert_eq!(rig.state(guest)?, Some([10.4, 1.0, 0.0, 0.0, 0.0]));
    assert_eq!(rig.state(two.index())?, Some([7.0, 8.0, 0.0, 0.0, 0.0]));
    // Per collider: a point inside only its shape, then points just outside it.
    type Probe = ((f32, f32), &'static [(f32, f32)]);
    let probes: [Probe; 3] = [
        ((7.55, 4.45), &[(7.45, 4.0)]),
        ((12.0, 5.45), &[(12.45, 5.45), (12.65, 4.0)]),
        ((10.0, 0.75), &[(10.25, 0.75)]),
    ];
    for (id, (inside, outside)) in probes.into_iter().enumerate() {
        let hit = |rig: &mut Rig, (x, y): (f32, f32)| -> Result<bool, Physics2DError> {
            Ok(rig
                .world()?
                .point_query(x, y, ALL, ALL)
                .contains(&one.index()))
        };
        for &point in outside {
            assert_eq!(hit(&mut rig, point)?, false, "collider {id} at {point:?}");
        }
        assert_eq!(hit(&mut rig, inside)?, true);
        rig.world()?.remove_collider(one.index(), id as u32)?;
        rig.step(1)?;
        assert_eq!(hit(&mut rig, inside)?, false);
    }
    Ok(())
}

#[test]
fn a_record_acts_as_the_separate_calls() -> Outcome {
    /// A tumbling box and a locked one on a floor, a box outside the floor's groups, a fixed
    /// one-way platform and a sensor with a ball going up, and a kinematic shelf under a ball.
    fn run(records: bool, unset: Option<usize>) -> States {
        let mut rig = Rig::new(-9.81)?;
        let slots = (0..9).map(|_| rig.slot()).collect::<Result<Vec<_>, _>>()?;
        let high = |mut words: Vec<u32>, groups: u32| {
            let part = words.len() - COLLIDER_WORDS;
            (
                words[part + COLLIDER_MEMBERSHIP],
                words[part + COLLIDER_FILTER],
            ) = (groups, groups);
            words
        };
        let material = [
            (COLLIDER_FRICTION, 0.9),
            (COLLIDER_RESTITUTION, 0.8),
            (COLLIDER_DENSITY, 2.0),
            (COLLIDER_OFFSET_X, 0.5),
        ];
        let mut moved = posed(body(slots[1]), -8.0, 1.0);
        for (field, value) in [
            (BODY_MASS, 3.0),
            (BODY_GRAVITY_SCALE, 0.5),
            (BODY_LINEAR_DAMPING, 0.7),
            (BODY_ANGULAR_DAMPING, 0.4),
            (BODY_VX, 2.0),
            (BODY_VY, 1.0),
        ] {
            set(&mut moved, field, value);
        }
        moved[BODY_SOLVER_ITERATIONS] = 4;
        let mut locked = posed(moved.clone(), 0.0, 1.0);
        (locked[BODY_SLOT], locked[BODY_FLAGS]) =
            (slots[2], BODY_FLAG_POSE | BODY_FLAG_FIXED_ROTATION);
        if let Some(field) = unset {
            moved[field] = if field == BODY_GRAVITY_SCALE {
                1f32.to_bits()
            } else {
                0
            };
        }
        let fixed = |slot: u32, x: f32, y: f32| {
            let mut words = posed(body(slot), x, y);
            words[BODY_KIND] = 0;
            words
        };
        let mut shelf = posed(body(slots[7]), 24.0, 1.0);
        shelf[BODY_KIND] = 2;
        let mut one_way = with(fixed(slots[4], 16.0, 3.0), 0, 2.0, 0.2, &[]);
        let flags = one_way.len() - COLLIDER_WORDS + COLLIDER_FLAGS;
        one_way[flags] = COLLIDER_FLAG_ONE_WAY;
        let mut sensor = with(fixed(slots[5], 16.0, 2.5), 0, 2.0, 0.2, &[]);
        let flags = sensor.len() - COLLIDER_WORDS + COLLIDER_FLAGS;
        sensor[flags] = COLLIDER_FLAG_SENSOR;
        let mut riser = posed(body(slots[6]), 16.0, 1.5);
        set(&mut riser, BODY_VY, 9.0);
        let scene = [
            high(
                with(fixed(slots[0], 0.0, -0.5), 0, 14.0, 0.5, &[]),
                0x8000_0000,
            ),
            high(with(moved, 0, 1.0, 0.25, &material), 0x8000_0000),
            high(with(locked, 0, 1.0, 0.25, &material), 0x8000_0000),
            high(with(posed(body(slots[3]), 8.0, 1.0), 0, 1.0, 0.25, &[]), 2),
            one_way,
            sensor,
            with(riser, 1, 0.3, 0.0, &[]),
            with(shelf, 0, 1.0, 0.2, &[]),
            with(posed(body(slots[8]), 24.0, 2.0), 1, 0.3, 0.0, &[]),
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
    // Each value shows in the scene: its default gives another run.
    for field in [
        BODY_MASS,
        BODY_GRAVITY_SCALE,
        BODY_LINEAR_DAMPING,
        BODY_ANGULAR_DAMPING,
    ] {
        assert_eq!(run(false, Some(field))? != reference, true, "word {field}");
    }
    Ok(())
}

#[test]
fn the_build_writes_back_each_body_handle() -> Outcome {
    let mut rig = Rig::new(0.0)?;
    // Three entities with no body: a raw body handle is then not the slot.
    for _ in 0..3 {
        rig.entity()?;
    }
    let (first, second) = (rig.slot()?, rig.slot()?);
    rig.build(&[posed(body(first), 0.0, 0.0), posed(body(second), 10.0, 0.0)])?;
    let words = rig.link.body_buffer_mut();
    let handles = [words[BODY_SLOT], words[BODY_WORDS + BODY_SLOT]];
    assert_eq!(([first, second], handles), ([3, 4], [0, 1]));
    let ball = ColliderOptions {
        density: 1.0,
        groups: CollisionGroups {
            membership: ALL,
            filter: ALL,
        },
        ..ColliderOptions::default()
    };
    rig.world()?.add_ball_collider(handles[1], 0.5, ball)?;
    rig.step(1)?;
    assert_eq!(rig.world()?.point_query(10.0, 0.0, ALL, ALL), [second]);
    Ok(())
}

#[test]
fn a_bad_record_builds_nothing() -> Outcome {
    type Spoil = fn(&mut Vec<u32>, u32, u32);
    let cases: [(Reject, &str, Spoil); 8] = [
        (
            Reject::UnknownBodyKind,
            "the body kind is outside 0, 1, and 2",
            |w, _, _| w[BODY_KIND] = 3,
        ),
        (
            Reject::Value(Value::UnknownShapeKind),
            "the shape kind is outside 0, 1, 2, 3, and 4",
            |w, _, _| {
                w[BODY_WORDS + COLLIDER_KIND] = 5;
            },
        ),
        (
            Reject::Value(Value::NonFinite),
            "a value is not finite",
            |w, _, _| set(w, BODY_VX, f32::NAN),
        ),
        (
            Reject::Value(Value::Negative),
            "a value must not be negative",
            |w, _, _| set(w, BODY_MASS, -1.0),
        ),
        (
            Reject::Value(Value::TooLarge),
            "a value is larger than the accepted magnitude",
            |w, _, _| {
                *w = posed(std::mem::take(w), 0.0, 2.0e7);
            },
        ),
        (
            Reject::SlotTaken,
            "the slot already has a body",
            |w, taken, _| w[BODY_SLOT] = taken,
        ),
        (
            Reject::SlotRepeated,
            "the slot is twice in the buffer",
            |w, _, first| w[BODY_SLOT] = first,
        ),
        (
            Reject::Cut,
            "the record is cut by the end of the buffer",
            |w, _, _| w[BODY_COLLIDERS] = ALL,
        ),
    ];
    for (reason, text, spoil) in cases {
        // A slot cannot repeat at the first record.
        for bad in u32::from(reason == Reject::SlotRepeated)..3 {
            let mut rig = Rig::new(0.0)?;
            let taken = rig.slot()?;
            rig.build(&[body(taken)])?;
            let entities = [rig.entity()?, rig.entity()?, rig.entity()?];
            let good = entities.map(|id| with(posed(body(id.index()), 5.0, 5.0), 1, 1.0, 0.0, &[]));
            let mut records = good.clone();
            spoil(&mut records[bad as usize], taken, entities[0].index());
            let error = rig
                .build(&records)
                .err()
                .ok_or("the bad record was built")?;
            assert_eq!(
                error,
                Physics2DError::InvalidBodyRecord { index: bad, reason }
            );
            assert_eq!(error.code(), "PHYSICS2D:INVALID_BODY_RECORD");
            assert_eq!(error.to_string(), format!("body record {bad}: {text}"));
            rig.step(1)?;
            for id in entities {
                assert_eq!(rig.state(id.index())?, None);
                assert_eq!(rig.nodes.get_transform(id).is_none(), true);
            }
            assert_eq!(
                rig.world()?.point_query(5.0, 5.0, ALL, ALL),
                Vec::<u32>::new()
            );
            rig.build(&good)?;
            for id in entities {
                assert_eq!(rig.state(id.index())?.is_some(), true);
            }
        }
    }
    Ok(())
}

#[test]
fn room_bounds_hold() -> Outcome {
    let mut rig = Rig::new(0.0)?;
    let slots = [rig.slot()?, rig.slot()?, rig.slot()?, rig.slot()?];
    let [a, b, c, d] = slots;
    let bodies = |rig: &Rig| -> Result<[bool; 4], Physics2DError> {
        let mut found = [false; 4];
        for (found, slot) in found.iter_mut().zip(slots) {
            *found = rig.state(slot)?.is_some();
        }
        Ok(found)
    };
    let (address, words) = rig.write(&[body(a), body(b), body(c)]);
    rig.call(words)?;
    for slot in [a, b, c] {
        rig.link.remove_rigid_body(slot)?;
    }
    let (same, words) = rig.write(&[body(d)]);
    assert_eq!(same, address);
    rig.call(words)?;
    assert_eq!(bodies(&rig)?, [false, false, false, true]);
    rig.link.remove_rigid_body(d)?;

    let size = BODY_WORDS as u32;
    let cut = |rig: &mut Rig, index: u32, words: u32| -> Outcome {
        let reason = Reject::Cut;
        assert_eq!(
            rig.call(words),
            Err(Physics2DError::InvalidBodyRecord { index, reason })
        );
        assert_eq!(bodies(rig)?, [false; 4]);
        Ok(())
    };
    rig.write(&[body(a)]);
    cut(&mut rig, 0, size - 1)?;
    cut(&mut rig, 1, size + 1)?;
    cut(&mut rig, 1, ALL)?;
    rig.write(&[body(a), body(b)]);
    assert_eq!(rig.link.reserve_body_buffer(size), address);
    cut(&mut rig, 1, 2 * size)?;
    let mut endless = body(a);
    endless[BODY_COLLIDERS] = ALL;
    rig.write(&[endless]);
    cut(&mut rig, 0, size)?;
    rig.call(0)?;
    assert_eq!(bodies(&rig)?, [false; 4]);
    let mut bare = Physics2DLink::new();
    let none = bare.build_bodies(0, &mut rig.nodes, &rig.entities);
    assert_eq!(none, Err(Physics2DError::WorldNotInitialized));
    Ok(())
}

#[test]
fn record_bounds() -> Outcome {
    const MAX: f32 = MAX_WORLD_EXTENT;
    let past = MAX.next_up();
    let (huge, inf, nan) = (f32::MAX, f32::INFINITY, f32::NAN);
    let (negative, large, finite) = (
        Some(Reject::Value(Value::Negative)),
        Some(Reject::Value(Value::TooLarge)),
        Some(Reject::Value(Value::NonFinite)),
    );
    /// The verdict on one posed record with one collider of `kind`, `index` set to `value`.
    fn verdict(
        kind: u32,
        index: usize,
        value: f32,
    ) -> Result<Option<Reject>, Box<dyn std::error::Error>> {
        let mut rig = Rig::new(0.0)?;
        let slot = rig.slot()?;
        let mut words = with(posed(body(slot), 0.0, 0.0), kind, 1.0, 1.0, &[]);
        set(&mut words, index, value);
        match rig.build(&[words]) {
            Ok(()) => Ok(None),
            Err(Physics2DError::InvalidBodyRecord { reason, .. }) => Ok(Some(reason)),
            Err(other) => Err(other.into()),
        }
    }
    let size = [
        (0.0, None),
        (MAX, None),
        (past, large),
        (-1.0, negative),
        (nan, finite),
    ];
    let position = [
        (0.0, None),
        (MAX, None),
        (-MAX, None),
        (past, large),
        (-past, large),
        (nan, finite),
    ];
    let weight = [
        (0.0, None),
        (huge, None),
        (-1.0, negative),
        (-inf, finite),
        (inf, finite),
        (nan, finite),
    ];
    let other = [(2.0e7, None), (-2.0e7, None), (inf, finite), (nan, finite)];
    let part = |field: usize| BODY_WORDS + field;
    let table: [(&Verdicts, &[usize]); 4] = [
        (&size, &[part(COLLIDER_A), part(COLLIDER_B)]),
        (&position, &[BODY_X, BODY_Y]),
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
                part(COLLIDER_FRICTION),
                part(COLLIDER_RESTITUTION),
                part(COLLIDER_OFFSET_X),
                part(COLLIDER_OFFSET_Y),
            ],
        ),
    ];
    for (values, fields) in table {
        for &index in fields {
            for &(value, want) in values {
                assert_eq!(verdict(0, index, value)?, want, "word {index} = {value}");
            }
        }
    }
    // A ball and a capsule read the same sizes; a ball ignores the second.
    assert_eq!(verdict(1, part(COLLIDER_A), past)?, large);
    assert_eq!(verdict(1, part(COLLIDER_B), nan)?, None);
    assert_eq!(verdict(2, part(COLLIDER_B), past)?, large);
    Ok(())
}

#[test]
fn refusal_keeps_end_events() -> Outcome {
    let mut rig = Rig::new(0.0)?;
    let (zone, visitor) = (rig.slot()?, rig.slot()?);
    let mut sensor = with(posed(body(zone), 0.0, 0.0), 0, 1.0, 1.0, &[]);
    sensor[BODY_KIND] = 0;
    sensor[BODY_WORDS + COLLIDER_FLAGS] = COLLIDER_FLAG_SENSOR;
    rig.build(&[
        sensor,
        with(posed(body(visitor), 0.0, 0.0), 0, 0.5, 0.5, &[]),
    ])?;
    rig.step(1)?;
    assert_eq!(rig.world()?.collision_event_count(), 1);
    rig.world()?.remove_collider(visitor, 0)?;
    assert_eq!(rig.build(&[body(zone)]).is_err(), true);
    rig.step(1)?;
    assert_eq!(rig.world()?.collision_event_count(), 1);
    Ok(())
}

/// `BODY_FLAG_ADD`.
const ADD: u32 = 16;
/// `BODY_FIRST_COLLIDER`.
const FIRST: usize = 12;

/// An add record for `slot`: its first collider takes the id `first`.
fn add_to(slot: u32, first: u32) -> Vec<u32> {
    let mut words = body(slot);
    words[BODY_FLAGS] = ADD;
    words[FIRST] = first;
    words
}

/// Appends a solid box, a one-way ball and a sensor capsule, apart from the body.
fn three_more(words: Vec<u32>) -> Vec<u32> {
    let material = [
        (COLLIDER_FRICTION, 0.9),
        (COLLIDER_RESTITUTION, 0.8),
        (COLLIDER_OFFSET_X, -3.0),
    ];
    let mut words = with(words, 0, 0.5, 0.25, &material);
    let filter = words.len() - COLLIDER_WORDS + COLLIDER_FILTER;
    words[filter] = ALL & !2;
    let mut words = with(words, 1, 0.5, 0.0, &[(COLLIDER_OFFSET_X, 3.0)]);
    let flags = words.len() - COLLIDER_WORDS + COLLIDER_FLAGS;
    words[flags] = COLLIDER_FLAG_ONE_WAY;
    let mut words = with(words, 2, 0.25, 0.5, &[(COLLIDER_OFFSET_Y, 3.0)]);
    let flags = words.len() - COLLIDER_WORDS + COLLIDER_FLAGS;
    words[flags] = COLLIDER_FLAG_SENSOR;
    words
}

/// A ball of radius 0.2 at `at`, going at `velocity`.
fn probe(slot: u32, at: (f32, f32), velocity: (f32, f32)) -> Vec<u32> {
    let mut words = posed(body(slot), at.0, at.1);
    set(&mut words, BODY_VX, velocity.0);
    set(&mut words, BODY_VY, velocity.1);
    with(words, 1, 0.2, 0.0, &[])
}

#[test]
fn an_add_record_acts_as_one_build() -> Outcome {
    /// Five balls meet a body of four colliders. `unset` is one word of the three added ones.
    fn run(split: bool, unset: Option<(usize, u32)>) -> States {
        let mut rig = Rig::new(0.0)?;
        // Three slots with no body: the raw handle of the body is then not its slot.
        let slots = (0..9).map(|_| rig.slot()).collect::<Result<Vec<_>, _>>()?;
        let mut main = with(posed(body(slots[3]), 0.0, 0.0), 0, 0.5, 0.5, &[]);
        set(&mut main, BODY_VX, 0.5);
        let mut grouped = probe(slots[5], (-3.0, -1.5), (0.5, 3.0));
        let part = grouped.len() - COLLIDER_WORDS;
        // One side of a pair is enough: this ball lists nothing, so the other side alone says.
        (
            grouped[part + COLLIDER_MEMBERSHIP],
            grouped[part + COLLIDER_FILTER],
        ) = (2, 0);
        let mut scene = vec![
            probe(slots[4], (-6.0, 1.5), (9.0, -3.0)),
            grouped,
            probe(slots[6], (3.0, 1.5), (0.0, -3.0)),
            probe(slots[7], (6.0, -0.4), (-2.0, 0.0)),
            probe(slots[8], (0.0, 4.5), (0.0, -2.0)),
        ];
        let mut more = three_more(if split {
            add_to(slots[3], 1)
        } else {
            main.clone()
        });
        if let Some((word, value)) = unset {
            let added = more.len() - 3 * COLLIDER_WORDS;
            more[added + word] = value;
        }
        if split {
            scene.push(main);
            rig.build(&scene)?;
            let at = 5 * (BODY_WORDS + COLLIDER_WORDS) + BODY_SLOT;
            let handle = rig.link.body_buffer_mut()[at];
            assert_eq!(rig.build(&[more]), Ok(()));
            assert_eq!(
                (handle, rig.link.body_buffer_mut()[BODY_SLOT], slots[3]),
                (5, 5, 3)
            );
        } else {
            scene.push(more);
            rig.build(&scene)?;
        }
        rig.step(75)?;
        Ok(slots[3..]
            .iter()
            .map(|&slot| rig.state(slot))
            .collect::<Result<_, _>>()?)
    }
    let reference = run(false, None)?;
    assert_eq!(run(true, None)?, reference);
    let velocity = |ball: usize| reference[ball].map(|state| (state[3], state[4]));
    // The filtered ball and the ball from the open side fly on; the held one does not.
    assert_eq!(velocity(2), Some((0.5, 3.0)));
    assert_eq!(velocity(4), Some((-2.0, 0.0)));
    assert_eq!(velocity(3) != Some((0.0, -3.0)), true);
    // Sensor, one-way, groups, friction, restitution and offset each show in the scene.
    let unsets = [
        (2 * COLLIDER_WORDS + COLLIDER_FLAGS, 0),
        (COLLIDER_WORDS + COLLIDER_FLAGS, 0),
        (COLLIDER_FILTER, ALL),
        (COLLIDER_FRICTION, 0),
        (COLLIDER_RESTITUTION, 0),
        (COLLIDER_OFFSET_X, 0),
    ];
    for unset in unsets {
        assert_eq!(
            run(false, Some(unset))? != reference,
            true,
            "word {unset:?}"
        );
    }

    // Each added id removes its collider.
    let mut rig = Rig::new(0.0)?;
    let slot = rig.slot()?;
    rig.build(&[with(posed(body(slot), 0.0, 0.0), 0, 0.5, 0.5, &[])])?;
    assert_eq!(rig.build(&[three_more(add_to(slot, 7))]), Ok(()));
    rig.step(1)?;
    for (id, (x, y)) in [(7, (-3.0, 0.0)), (8, (3.0, 0.0)), (9, (0.0, 3.0))] {
        assert_eq!(rig.world()?.point_query(x, y, ALL, ALL), [slot], "id {id}");
        assert_eq!(rig.world()?.remove_collider(slot, id), Ok(()));
        rig.step(1)?;
        assert_eq!(
            rig.world()?.point_query(x, y, ALL, ALL),
            Vec::<u32>::new(),
            "id {id}"
        );
    }
    Ok(())
}

#[test]
fn an_add_record_keeps_the_total_mass() -> Outcome {
    /// The mass that answers an impulse of 6, on a body built with a box of mass 1 and the total
    /// mass `built`, after an add record of a box of mass 3 with `add` as `(kind, mass)`.
    fn mass(built: f32, add: Option<(u32, f32)>) -> Result<f32, Box<dyn std::error::Error>> {
        let mut rig = Rig::new(0.0)?;
        let slot = rig.slot()?;
        let mut words = with(posed(body(slot), 0.0, 0.0), 0, 0.5, 0.5, &[]);
        set(&mut words, BODY_MASS, built);
        rig.build(&[words])?;
        rig.step(1)?;
        if let Some((kind, total)) = add {
            let values = [(COLLIDER_DENSITY, 3.0), (COLLIDER_OFFSET_X, 2.0)];
            let mut words = with(add_to(slot, 1), 0, 0.5, 0.5, &values);
            words[BODY_KIND] = kind;
            set(&mut words, BODY_MASS, total);
            assert_eq!(rig.build(&[words]), Ok(()));
            rig.step(1)?;
        }
        assert_eq!(rig.world()?.apply_impulse(slot, 6.0, 0.0), true);
        let velocity = rig.state(slot)?.ok_or("no body")?[3];
        Ok((6.0 / velocity * 1000.0).round() / 1000.0)
    }
    // With a total mass the added box weighs nothing; only a dynamic record gives one.
    let cases = [
        (2.0, None, 2.0),
        (2.0, Some((1, 5.0)), 2.0),
        (2.0, Some((1, 0.0)), 5.0),
        (0.0, None, 1.0),
        (0.0, Some((1, 5.0)), 1.0),
        (0.0, Some((1, 0.0)), 4.0),
        (0.0, Some((2, 5.0)), 4.0),
    ];
    for (built, add, want) in cases {
        assert_eq!(mass(built, add)?, want, "built {built}, add {add:?}");
    }
    Ok(())
}

#[test]
fn an_add_record_moves_nothing() -> Outcome {
    let mut rig = Rig::new(0.0)?;
    let [fast, loose, locked, free, aimed] = [
        rig.entity()?,
        rig.entity()?,
        rig.entity()?,
        rig.entity()?,
        rig.entity()?,
    ];
    let ids = [fast, loose, locked, free, aimed];
    let slots = ids.map(|id| id.index());
    let ccd = |slot: u32, y: f32, flags: u32| {
        let mut words = probe(slot, (0.0, y), (300.0, 0.0));
        words[BODY_FLAGS] |= flags;
        words
    };
    let boxed = |slot: u32, x: f32, flags: u32| {
        let mut words = with(posed(body(slot), x, 20.0), 0, 0.5, 0.5, &[]);
        words[BODY_FLAGS] |= flags;
        words
    };
    // CCD shows against a dynamic body only: one thin heavy wall for each fast ball.
    let walls = [rig.slot()?, rig.slot()?];
    let wall = |slot: u32, y: f32| {
        let mut words = posed(body(slot), 7.5, y);
        set(&mut words, BODY_MASS, 100.0);
        set(&mut words, BODY_VX, -1.0);
        with(words, 0, 0.05, 2.0, &[])
    };
    let mut shelf = with(posed(body(slots[4]), 30.0, 0.0), 0, 0.5, 0.5, &[]);
    shelf[BODY_KIND] = 2;
    rig.build(&[
        wall(walls[0], 0.0),
        wall(walls[1], 10.0),
        ccd(slots[0], 0.0, BODY_FLAG_CCD_SET | BODY_FLAG_CCD_ON),
        ccd(slots[1], 10.0, BODY_FLAG_CCD_SET),
        boxed(slots[2], 10.0, BODY_FLAG_FIXED_ROTATION),
        boxed(slots[3], 20.0, 0),
        shelf,
    ])?;
    assert_eq!(
        rig.world()?
            .set_kinematic_position(slots[4], 31.0, 1.0, 0.0),
        true
    );

    // Every word the add record does not read says something else than the build did.
    let other = |slot: u32, flags: u32, offset: f32| {
        let mut words = with(add_to(slot, 1), 1, 0.2, 0.0, &[(COLLIDER_OFFSET_X, offset)]);
        words[BODY_FLAGS] |= BODY_FLAG_POSE | flags;
        words[BODY_KIND] = 0;
        for field in [BODY_X, BODY_Y, BODY_VX, BODY_VY, BODY_GRAVITY_SCALE] {
            set(&mut words, field, -40.0);
        }
        for field in [BODY_LINEAR_DAMPING, BODY_ANGULAR_DAMPING] {
            set(&mut words, field, 50.0);
        }
        words
    };
    let before = slots.map(|slot| rig.state(slot));
    let nodes = |rig: &Rig| {
        ids.map(|id| {
            rig.nodes
                .get_transform(id)
                .map(|node| (node.position(), node.rotation()))
        })
    };
    let placed = nodes(&rig);
    assert_eq!(
        rig.build(&[
            other(slots[0], BODY_FLAG_CCD_SET, 0.0),
            other(slots[1], BODY_FLAG_CCD_SET | BODY_FLAG_CCD_ON, 0.0),
            other(slots[2], 0, 1.0),
            other(slots[3], BODY_FLAG_FIXED_ROTATION, 1.0),
            other(slots[4], 0, 1.0),
        ]),
        Ok(())
    );
    assert_eq!(slots.map(|slot| rig.state(slot)), before);
    assert_eq!(nodes(&rig), placed);

    // A ball falls on the added collider of each box, off its centre.
    let balls = [(11.2, 2), (21.2, 3)];
    for (x, _) in balls {
        let ball = probe(rig.slot()?, (x, 21.0), (0.0, -3.0));
        rig.build(&[ball])?;
    }
    rig.step(30)?;
    let at = |rig: &Rig, body: usize| {
        rig.state(slots[body])?
            .ok_or(Physics2DError::BodyNotFound { slot: slots[body] })
    };
    // CCD: the fast body still stops at its wall, the loose one still passes it.
    let x = |slot: u32| Ok::<_, Physics2DError>(rig.state(slot)?.map(|state| state[0]));
    assert_eq!(x(slots[0])? < x(walls[0])?, true);
    assert_eq!(x(slots[1])? > x(walls[1])?, true);
    // The rotation lock: kept on one box, still off on the other.
    assert_eq!(at(&rig, 2)?[2], 0.0);
    assert_eq!(at(&rig, 3)?[2] != 0.0, true);
    assert_eq!(at(&rig, 4)?[..3], [31.0, 1.0, 0.0]);
    Ok(())
}

#[test]
fn an_add_record_keeps_a_dormant_body_frozen() -> Outcome {
    let mut rig = Rig::new(0.0)?;
    let (slot, first, second) = (rig.slot()?, rig.slot()?, rig.slot()?);
    let mut words = with(posed(body(slot), 0.0, 0.0), 0, 0.5, 0.5, &[]);
    set(&mut words, BODY_VX, 0.5);
    rig.build(&[words])?;
    rig.link.set_body_dormant(slot, true);
    rig.step(1)?;
    let frozen = rig.state(slot)?;
    let added = with(add_to(slot, 1), 0, 0.5, 0.25, &[(COLLIDER_OFFSET_X, 3.0)]);
    assert_eq!(rig.build(&[added]), Ok(()));
    rig.build(&[probe(first, (3.0, 2.0), (0.0, -2.0))])?;
    rig.step(90)?;
    assert_eq!(rig.state(slot)?, frozen);
    let velocity = |rig: &Rig, slot: u32| Ok::<_, Physics2DError>(rig.state(slot)?.map(|s| s[4]));
    assert_eq!(velocity(&rig, first)?, Some(-2.0));

    rig.link.set_body_dormant(slot, false);
    rig.build(&[probe(second, (3.2, 2.0), (0.0, -2.0))])?;
    rig.step(60)?;
    assert_eq!(velocity(&rig, second)? != Some(-2.0), true);
    Ok(())
}

#[test]
fn a_bad_add_record_changes_nothing() -> Outcome {
    let mut rig = Rig::new(0.0)?;
    // `kept` and `other` have a body; `new` and `none` have no body.
    let (kept, other, new, none) = (rig.slot()?, rig.slot()?, rig.slot()?, rig.slot()?);
    rig.build(&[body(kept), body(other)])?;
    let add = |slot: u32| with(add_to(slot, 1), 1, 0.5, 0.0, &[]);
    let built = |slot: u32| with(posed(body(slot), 5.0, 5.0), 1, 0.5, 0.0, &[]);
    let mut spoiled = add(other);
    spoiled[BODY_WORDS + COLLIDER_KIND] = 5;
    let refused = |index: u32, reason: Reject| Physics2DError::InvalidBodyRecord { index, reason };
    let repeated = refused(3, Reject::SlotRepeated);
    let cases = [
        (vec![add(none)], Physics2DError::BodyNotFound { slot: none }),
        (vec![add(other), add(other)], repeated),
        (vec![built(none), add(none)], repeated),
        (vec![add(other), built(other)], repeated),
        (
            vec![spoiled],
            refused(2, Reject::Value(Value::UnknownShapeKind)),
        ),
    ];
    for (bad, want) in cases {
        let mut records = vec![add(kept), built(new)];
        records.extend(bad);
        assert_eq!(rig.build(&records), Err(want));
        for slot in [kept, other] {
            let collider_id = 1;
            assert_eq!(
                rig.world()?.remove_collider(slot, collider_id),
                Err(Physics2DError::ColliderNotFound { slot, collider_id })
            );
        }
        assert_eq!((rig.state(new)?, rig.state(none)?), (None, None));
    }
    assert_eq!(rig.build(&[add(kept), built(new)]), Ok(()));
    assert_eq!(rig.world()?.remove_collider(kept, 1), Ok(()));
    Ok(())
}

#[test]
fn an_add_record_bounds_the_collider_ids() -> Outcome {
    let too_large = Err(Physics2DError::InvalidBodyRecord {
        index: 0,
        reason: Reject::Value(Value::TooLarge),
    });
    let cases = [
        (ALL - 1, 1, Ok(())),
        (ALL - 3, 3, Ok(())),
        (ALL, 0, Ok(())),
        (ALL, 1, too_large),
        (ALL - 1, 2, too_large),
        (ALL - 2, 3, too_large),
        (ALL, 2, too_large),
    ];
    for (first, colliders, want) in cases {
        let mut rig = Rig::new(0.0)?;
        let slot = rig.slot()?;
        rig.build(&[body(slot)])?;
        let mut words = add_to(slot, first);
        for _ in 0..colliders {
            words = with(words, 1, 0.5, 0.0, &[]);
        }
        assert_eq!(rig.build(&[words]), want, "{colliders} from {first}");
        // The last id of a taken record is there; a refused record leaves no id.
        let last = first.wrapping_add(colliders).wrapping_sub(1);
        let found = rig.world()?.remove_collider(slot, last).is_ok();
        assert_eq!(
            found,
            want.is_ok() && colliders > 0,
            "{colliders} from {first}"
        );
    }
    Ok(())
}

#[test]
fn an_add_record_on_a_frozen_body_counts_at_the_wake() -> Outcome {
    /// `vx` after an impulse of 6 in the frame of the wake. The body has a box of mass 1 and one
    /// the caller disabled, then takes a box of mass 3 in an add record of total mass `total`.
    fn run(
        built: f32,
        total: f32,
        stepped: bool,
        frozen: bool,
    ) -> Result<f32, Box<dyn std::error::Error>> {
        let mut rig = Rig::new(0.0)?;
        let slot = rig.slot()?;
        let words = with(posed(body(slot), 0.0, 0.0), 0, 0.5, 0.5, &[]);
        let mut words = with(words, 0, 0.5, 0.5, &[(COLLIDER_OFFSET_X, -2.0)]);
        set(&mut words, BODY_MASS, built);
        rig.build(&[words])?;
        rig.step(1)?;
        rig.world()?.set_collider_enabled(slot, 1, false)?;
        rig.step(1)?;
        rig.link.set_body_dormant(slot, frozen);
        rig.step(1)?;
        let values = [(COLLIDER_DENSITY, 3.0), (COLLIDER_OFFSET_X, 2.0)];
        let mut words = with(add_to(slot, 2), 0, 0.5, 0.5, &values);
        set(&mut words, BODY_MASS, total);
        assert_eq!(rig.build(&[words]), Ok(()));
        if stepped {
            rig.step(1)?;
        }
        rig.link.set_body_dormant(slot, false);
        assert_eq!(rig.world()?.apply_impulse(slot, 6.0, 0.0), true);
        rig.step(1)?;
        // The box the caller disabled is still out, the two others are there.
        for (x, there) in [(-2.0, false), (0.0, true), (2.0, true)] {
            let hit = rig.world()?.point_query(x, 0.0, ALL, ALL);
            assert_eq!(hit.contains(&slot), there, "box at {x}");
        }
        Ok(rig.state(slot)?.ok_or("no body")?[3])
    }
    for built in [0.0, 2.0] {
        for total in [0.0, 5.0] {
            for stepped in [true, false] {
                assert_eq!(
                    run(built, total, stepped, true)?,
                    run(built, total, stepped, false)?,
                    "built {built}, add {total}, stepped {stepped}"
                );
            }
        }
    }

    // No recount on a frozen body: before the wake it answers as before the add.
    let mut rig = Rig::new(0.0)?;
    let slot = rig.slot()?;
    rig.build(&[with(posed(body(slot), 0.0, 0.0), 0, 0.5, 0.5, &[])])?;
    rig.step(1)?;
    rig.link.set_body_dormant(slot, true);
    rig.step(1)?;
    let mut words = with(add_to(slot, 1), 0, 0.5, 0.5, &[]);
    set(&mut words, BODY_MASS, 5.0);
    assert_eq!(rig.build(&[words]), Ok(()));
    assert_eq!(rig.world()?.apply_impulse(slot, 6.0, 0.0), true);
    assert_eq!(rig.state(slot)?.map(|state| state[3]), Some(6.0));
    Ok(())
}

/// A convex polygon over points, closed.
const POLYGON: u32 = 3;
/// A polyline over points, open.
const POLYLINE: u32 = 4;

type Points = Vec<(f32, f32)>;

/// Writes `records`, then each set of points, and builds. The colliders of kind 3 and 4 take the
/// sets in order.
fn shaped(
    rig: &mut Rig,
    records: &[Vec<u32>],
    sets: &[&[(f32, f32)]],
) -> Result<(), Physics2DError> {
    let mut words = records.concat();
    let count = words.len();
    let mut sets = sets.iter();
    let mut at = 0;
    for record in records {
        for part in 0..record[BODY_COLLIDERS] as usize {
            let start = at + BODY_WORDS + part * COLLIDER_WORDS;
            if !matches!(words[start + COLLIDER_KIND], POLYGON | POLYLINE) {
                continue;
            }
            let Some(set) = sets.next() else { continue };
            words[start + COLLIDER_A] = words.len() as u32;
            words[start + COLLIDER_B] = set.len() as u32;
            words.extend(set.iter().flat_map(|&(x, y)| [x.to_bits(), y.to_bits()]));
        }
        at += record.len();
    }
    rig.link.reserve_body_buffer(words.len() as u32);
    rig.link.body_buffer_mut().copy_from_slice(&words);
    rig.call(count as u32)
}

/// A fixed body at the origin.
fn still(slot: u32) -> Vec<u32> {
    let mut words = posed(body(slot), 0.0, 0.0);
    words[BODY_KIND] = 0;
    words
}

/// Sets the flags of the last collider.
fn flagged(mut words: Vec<u32>, flags: u32) -> Vec<u32> {
    let at = words.len() - COLLIDER_WORDS + COLLIDER_FLAGS;
    words[at] = flags;
    words
}

/// The mass that answers an impulse.
fn weigh(rig: &mut Rig, slot: u32) -> Result<f32, Box<dyn std::error::Error>> {
    rig.step(1)?;
    assert_eq!(rig.world()?.apply_impulse(slot, 6.0, 0.0), true);
    Ok(6.0 / rig.state(slot)?.ok_or("no body")?[3])
}

fn near(got: &[f32], want: &[f32], slack: f32) -> bool {
    got.iter().zip(want).all(|(g, w)| (g - w).abs() <= slack)
}

/// `[distance, normal x, normal y, point x, point y]` of a hit.
fn hit(words: Option<[u32; 7]>) -> Result<[f32; 5], &'static str> {
    let [_, _, hit @ ..] = words.ok_or("no hit")?;
    Ok(hit.map(f32::from_bits))
}

#[test]
#[cfg_attr(miri, ignore = "frames of Rapier alone, too long for the Miri job")]
fn ball_rolls_down_slope() -> Outcome {
    // A wedge: its slope is y = |x| / 2, up to |x| = 10 on the `side` side.
    for side in [1.0_f32, -1.0] {
        let wedge = [(0.0, 0.0), (10.0 * side, 0.0), (10.0 * side, 5.0)];
        let back: Points = wedge.iter().rev().copied().collect();
        for points in [&wedge[..], &back[..]] {
            let mut rig = Rig::new(-9.81)?;
            let (ground, ball, held) = (rig.slot()?, rig.slot()?, rig.slot()?);
            // The ball of radius 0.5 touches the slope at |x| = 6; a box with friction is above.
            let out = 0.51 / 5.0_f32.sqrt();
            let records = [
                with(still(ground), POLYGON, 0.0, 0.0, &[]),
                with(
                    posed(body(ball), side * (6.0 - out), 3.0 + 2.0 * out),
                    1,
                    0.5,
                    0.0,
                    &[],
                ),
                with(
                    posed(body(held), side * 8.0, 4.5),
                    0,
                    0.25,
                    0.25,
                    &[(COLLIDER_FRICTION, 1.0)],
                ),
            ];
            assert_eq!(shaped(&mut rig, &records, &[points]), Ok(()));
            rig.step(60)?;
            let [x, y, rotation, ..] = rig.state(ball)?.ok_or("no ball")?;
            let gap = (2.0 * y - side * x) / 5.0_f32.sqrt();
            assert_eq!(side * x < 5.0, true, "side {side}: x {x}");
            assert_eq!(near(&[gap], &[0.5], 0.05), true, "side {side}: gap {gap}");
            assert_eq!(
                side * rotation > 1.0,
                true,
                "side {side}: rotation {rotation}"
            );
            let [x, y, ..] = rig.state(held)?.ok_or("no box")?;
            let gap = (2.0 * y - side * x) / 5.0_f32.sqrt();
            assert_eq!(side * x > 7.0, true, "side {side}: box at {x}");
            assert_eq!(near(&[gap], &[0.25], 0.05), true, "side {side}: box {gap}");
        }
    }
    Ok(())
}

#[test]
#[cfg_attr(miri, ignore = "frames of Rapier alone, too long for the Miri job")]
fn polyline_holds_boxes() -> Outcome {
    // 100 points of hills, every 0.5.
    let line: Points = (0..100)
        .map(|i| (i as f32 * 0.5, (i as f32 * 0.25).sin() * 0.5))
        .collect();
    let under = |x: f32| {
        let at = ((x * 2.0) as usize).min(line.len() - 2);
        let ((x0, y0), (x1, y1)) = (line[at], line[at + 1]);
        y0 + (y1 - y0) * (x - x0) / (x1 - x0)
    };
    let mut rig = Rig::new(-9.81)?;
    let ground = rig.slot()?;
    let mut records = vec![with(still(ground), POLYLINE, 0.0, 0.0, &[])];
    // Over a segment, over a joint, twice each; then a box that slides, without friction.
    let starts = [5.25, 12.0, 18.25, 25.0, 30.25];
    let mut boxes = Vec::new();
    for x in starts {
        let slot = rig.slot()?;
        boxes.push(slot);
        let words = posed(body(slot), x, under(x) + 0.6);
        records.push(with(words, 0, 0.25, 0.25, &[]));
    }
    let slider = boxes[4];
    set(&mut records[5], BODY_VX, 8.0);
    let friction = BODY_WORDS + COLLIDER_FRICTION;
    set(&mut records[5], friction, 0.0);
    assert_eq!(shaped(&mut rig, &records, &[&line]), Ok(()));
    for frame in 0..120 {
        rig.step(1)?;
        for &slot in &boxes {
            let [x, y, ..] = rig.state(slot)?.ok_or("no box")?;
            assert_eq!(y - under(x) > 0.2, true, "frame {frame}: box at {x}, {y}");
        }
    }
    for (&slot, start) in boxes.iter().zip(starts) {
        let [x, y, ..] = rig.state(slot)?.ok_or("no box")?;
        assert_eq!(y - under(x) < 0.6, true, "box of {start} at {x}, {y}");
        if slot == slider {
            assert_eq!(x > start + 5.0, true, "slider at {x}");
        } else {
            assert_eq!((x - start).abs() < 0.5, true, "box of {start} at {x}");
        }
    }
    Ok(())
}

#[test]
fn bad_points_build_nothing() -> Outcome {
    const MAX: f32 = MAX_WORLD_EXTENT;
    type Refusal = Option<(&'static str, &'static str)>;
    let few: Refusal = Some((
        "TooFewPoints",
        "a polygon needs 3 points or more, a polyline 2 different ones",
    ));
    let line: Refusal = Some((
        "PointsOnOneLine",
        "the points of a polygon must not all be on one line",
    ));
    let bent: Refusal = Some((
        "NotConvex",
        "a polygon must be convex and turn once: no dent, no crossing",
    ));
    let finite: Refusal = Some(("NonFinite", "a value is not finite"));
    let large: Refusal = Some(("TooLarge", "a value is larger than the accepted magnitude"));
    let square = vec![(0.0, 0.0), (10.0, 0.0), (10.0, 10.0), (0.0, 10.0)];
    // A point `dent` above the bottom edge of the square. The tolerance there is 1e-5.
    let dented = |dent: f32| {
        let mut points = square.clone();
        points.insert(1, (5.0, dent));
        points
    };
    let star: Points = vec![
        (0.0, 10.0),
        (-6.0, -8.0),
        (9.5, 3.0),
        (-9.5, 3.0),
        (6.0, -8.0),
    ];
    let cases: Vec<(u32, Points, Refusal)> = vec![
        (POLYGON, vec![], few),
        (POLYGON, square[..2].to_vec(), few),
        (POLYGON, square[..3].to_vec(), None),
        (POLYLINE, vec![], few),
        (POLYLINE, square[..1].to_vec(), few),
        (POLYLINE, vec![(1.0, 1.0); 3], few),
        (POLYLINE, square[..2].to_vec(), None),
        (POLYGON, vec![(1.0, 1.0); 4], line),
        (POLYGON, vec![(0.0, 0.0); 3], line),
        (POLYGON, vec![(0.0, 0.0), (5.0, 0.0), (10.0, 0.0)], line),
        (POLYGON, vec![(0.0, 0.0), (0.1, 0.3), (0.3, 0.9)], line),
        (
            POLYGON,
            vec![(0.0, 0.0), (10.0, 0.0), (2.0, 2.0), (0.0, 10.0)],
            bent,
        ),
        (
            POLYGON,
            vec![(0.0, 0.0), (10.0, 10.0), (10.0, 0.0), (0.0, 10.0)],
            bent,
        ),
        (POLYGON, star, bent),
        (POLYGON, square.repeat(2), bent),
        (POLYGON, dented(3.0e-5), bent),
        (POLYGON, dented(3.0e-6), None),
        (POLYGON, dented(-3.0e-6), None),
        (
            POLYGON,
            vec![(0.0, 0.0), (f32::NAN, 0.0), (0.0, 1.0)],
            finite,
        ),
        (POLYLINE, vec![(0.0, 0.0), (0.0, f32::INFINITY)], finite),
        (POLYGON, vec![(0.0, 0.0), (MAX, 0.0), (0.0, MAX)], None),
        (
            POLYGON,
            vec![(0.0, 0.0), (MAX.next_up(), 0.0), (0.0, 1.0)],
            large,
        ),
        (POLYLINE, vec![(0.0, 0.0), (0.0, -MAX.next_up())], large),
    ];
    for (case, (kind, points, want)) in cases.into_iter().enumerate() {
        let mut rig = Rig::new(0.0)?;
        let (first, second) = (rig.slot()?, rig.slot()?);
        let records = [
            with(posed(body(first), 50.0, 50.0), 1, 1.0, 0.0, &[]),
            with(still(second), kind, 0.0, 0.0, &[]),
        ];
        let result = shaped(&mut rig, &records, &[&points]);
        let Some((name, text)) = want else {
            assert_eq!(result, Ok(()), "case {case}");
            continue;
        };
        let Err(error @ Physics2DError::InvalidBodyRecord { index, reason }) = result else {
            assert_eq!(
                result.err().map(|error| error.to_string()),
                Some(text.into()),
                "case {case}"
            );
            continue;
        };
        assert_eq!(
            (index, format!("{reason:?}")),
            (1, format!("Value({name})")),
            "case {case}"
        );
        assert_eq!(error.code(), "PHYSICS2D:INVALID_BODY_RECORD");
        assert_eq!(error.to_string(), format!("body record 1: {text}"));
        assert_eq!((rig.state(first)?, rig.state(second)?), (None, None));
    }
    Ok(())
}

#[test]
fn good_points_keep_shape() -> Outcome {
    // A slanted quad of area 7, away from the origin so that `f32` rounding bends its edges.
    for (dx, dy) in [(0.0, 0.0), (500.3, 300.7)] {
        let corners = [(0.0, 0.0), (3.0, 1.0), (2.0, 3.0), (-1.0, 2.0)];
        let [a, b, c, d] = corners.map(|(x, y): (f32, f32)| (x + dx, y + dy));
        let on = |t: f32| (a.0 + (b.0 - a.0) * t, a.1 + (b.1 - a.1) * t);
        let many: Points = (0..50)
            .map(|i| on(i as f32 / 50.0))
            .chain([b, c, d])
            .collect();
        let shapes: [Points; 7] = [
            vec![a, b, c, d],
            vec![d, c, b, a],
            vec![a, a, b, b, b, c, d, d],
            vec![a, b, c, d, a],
            vec![a, on(0.001), b, c, d],
            vec![on(0.999), b, c, d, a],
            many,
        ];
        for (case, points) in shapes.iter().enumerate() {
            let mut rig = Rig::new(0.0)?;
            let slot = rig.slot()?;
            let records = [with(posed(body(slot), 0.0, 0.0), POLYGON, 0.0, 0.0, &[])];
            assert_eq!(shaped(&mut rig, &records, &[points]), Ok(()), "case {case}");
            let mass = weigh(&mut rig, slot)?;
            assert_eq!(near(&[mass], &[7.0], 0.01), true, "case {case}: {mass}");
        }
    }

    // A repeated point in a polyline makes no hole in it. Miri builds it and runs no frame.
    let mut rig = Rig::new(-9.81)?;
    let (ground, loose) = (rig.slot()?, rig.slot()?);
    let records = [
        with(still(ground), POLYLINE, 0.0, 0.0, &[]),
        with(posed(body(loose), 0.0, 1.0), 0, 0.25, 0.25, &[]),
    ];
    let points = [(-5.0, 0.0), (0.0, 0.0), (0.0, 0.0), (5.0, 0.0)];
    assert_eq!(shaped(&mut rig, &records, &[&points]), Ok(()));
    if !cfg!(miri) {
        rig.step(90)?;
        let [x, y, ..] = rig.state(loose)?.ok_or("no box")?;
        assert_eq!(near(&[x, y], &[0.0, 0.25], 0.05), true, "box at {x}, {y}");
    }

    // A circle of 360 points keeps its corners: each ray meets it at its radius.
    let circle: Points = (0..360)
        .map(|i| {
            let (sin, cos) = (i as f32).to_radians().sin_cos();
            (10.0 * cos, 10.0 * sin)
        })
        .collect();
    let mut rig = Rig::new(0.0)?;
    let slot = rig.slot()?;
    let records = [with(posed(body(slot), 0.0, 0.0), POLYGON, 0.0, 0.0, &[])];
    assert_eq!(shaped(&mut rig, &records, &[&circle]), Ok(()));
    let mass = weigh(&mut rig, slot)?;
    assert_eq!(near(&[mass], &[314.14], 0.1), true, "mass {mass}");
    let mut fresh = Rig::new(0.0)?;
    let slot = fresh.slot()?;
    assert_eq!(
        shaped(
            &mut fresh,
            &[with(still(slot), POLYGON, 0.0, 0.0, &[])],
            &[&circle]
        ),
        Ok(())
    );
    fresh.step(1)?;
    for degrees in [0.5_f32, 33.5, 90.5, 181.5, 275.5] {
        let (sin, cos) = degrees.to_radians().sin_cos();
        let world = fresh.world()?;
        let [distance, nx, ny, ..] =
            hit(world.cast_ray(20.0 * cos, 20.0 * sin, -cos, -sin, 30.0, ALL, ALL, true)?)?;
        assert_eq!(
            near(&[distance, nx, ny], &[10.0, cos, sin], 0.02),
            true,
            "{degrees}"
        );
    }
    Ok(())
}

#[test]
fn point_range_bounds() -> Outcome {
    const WORDS: u32 = (BODY_WORDS + COLLIDER_WORDS) as u32;
    // Point words of the start, point count, buffer length, verdict.
    let taken = None;
    let cut = Some(Reject::Cut);
    let few = Some("Value(TooFewPoints)");
    let cases = [
        (WORDS, 3, WORDS + 6, taken),
        (WORDS + 2, 3, WORDS + 8, taken),
        (WORDS + 1, 3, WORDS + 6, cut),
        (WORDS, 4, WORDS + 6, cut),
        (WORDS - 1, 3, WORDS + 6, cut),
        (0, 0, WORDS + 6, cut),
        (WORDS + 7, 0, WORDS + 6, cut),
        (WORDS, ALL, WORDS + 6, cut),
        (WORDS, 1 << 31, WORDS + 6, cut),
        (ALL, 3, WORDS + 6, cut),
        (ALL, ALL, WORDS + 6, cut),
    ];
    let points: [f32; 6] = [0.0, 0.0, 1.0, 0.0, 0.0, 1.0];
    for kind in [POLYGON, POLYLINE] {
        for (start, count, length, want) in cases {
            let mut rig = Rig::new(0.0)?;
            let slot = rig.slot()?;
            let mut words = with(still(slot), kind, 0.0, 0.0, &[]);
            words[BODY_WORDS + COLLIDER_A] = start;
            words[BODY_WORDS + COLLIDER_B] = count;
            words.resize(length as usize, 0);
            let from = if count == 3 && start <= length - 6 {
                start
            } else {
                WORDS
            };
            for (word, value) in words[from as usize..].iter_mut().zip(points) {
                *word = value.to_bits();
            }
            rig.link.reserve_body_buffer(length);
            rig.link.body_buffer_mut().copy_from_slice(&words);
            let got = match rig.call(WORDS) {
                Ok(()) => None,
                Err(Physics2DError::InvalidBodyRecord { reason, .. }) => Some(reason),
                Err(other) => return Err(other.into()),
            };
            assert_eq!(
                got, want,
                "kind {kind}: {count} points from {start} of {length}"
            );
            assert_eq!(rig.state(slot)?.is_some(), want.is_none());
        }
        // An empty range at the very end is inside the buffer: it is only too short.
        let mut rig = Rig::new(0.0)?;
        let slot = rig.slot()?;
        let result = shaped(&mut rig, &[with(still(slot), kind, 0.0, 0.0, &[])], &[&[]]);
        let reason = match result {
            Err(Physics2DError::InvalidBodyRecord { reason, .. }) => Some(format!("{reason:?}")),
            _ => None,
        };
        assert_eq!(reason.as_deref(), few);
    }
    Ok(())
}

#[test]
fn point_collider_words() -> Outcome {
    let slab = [(-2.0, -0.2), (2.0, -0.2), (2.0, 0.2), (-2.0, 0.2)];
    let edge = [(-2.0, 0.0), (2.0, 0.0)];
    // An add record puts both kinds on a body of one box of mass 1. The polygon of area 1.6 and
    // density 3 weighs 4.8; the polyline weighs nothing.
    let mut rig = Rig::new(0.0)?;
    let slot = rig.slot()?;
    rig.build(&[with(posed(body(slot), 0.0, 0.0), 0, 0.5, 0.5, &[])])?;
    let values = [(COLLIDER_DENSITY, 3.0), (COLLIDER_OFFSET_Y, 5.0)];
    let more = with(add_to(slot, 1), POLYGON, 0.0, 0.0, &values);
    let more = with(more, POLYLINE, 0.0, 0.0, &[(COLLIDER_OFFSET_Y, -5.0)]);
    assert_eq!(shaped(&mut rig, &[more], &[&slab, &edge]), Ok(()));
    let mass = weigh(&mut rig, slot)?;
    assert_eq!(near(&[mass], &[5.8], 0.001), true, "mass {mass}");
    for (id, y) in [(1, 5.0), (2, -5.0)] {
        let x = rig.state(slot)?.ok_or("no body")?[0];
        let found = rig.world()?.query_radius(x + 1.5, y, 0.01, ALL, ALL);
        assert_eq!(found, [slot], "offset {y}");
        assert_eq!(rig.world()?.remove_collider(slot, id), Ok(()));
    }

    // A total mass stands for every collider.
    let mut rig = Rig::new(0.0)?;
    let slot = rig.slot()?;
    let words = with(posed(body(slot), 0.0, 0.0), POLYGON, 0.0, 0.0, &values);
    let mut words = with(words, POLYLINE, 0.0, 0.0, &[]);
    set(&mut words, BODY_MASS, 5.0);
    assert_eq!(shaped(&mut rig, &[words], &[&slab, &edge]), Ok(()));
    let mass = weigh(&mut rig, slot)?;
    assert_eq!(near(&[mass], &[5.0], 0.001), true, "mass {mass}");

    // The rest is frames of Rapier alone, too long for the Miri job.
    if cfg!(miri) {
        return Ok(());
    }

    // A ball from above and one from below meet a surface at its offset. `through` says which
    // of the two keeps its speed: solid, sensor, one-way, and a filter without the ball's group.
    let cases = [
        (0, ALL, [false, false]),
        (COLLIDER_FLAG_SENSOR, ALL, [true, true]),
        (COLLIDER_FLAG_ONE_WAY, ALL, [false, true]),
        (0, ALL & !2, [true, true]),
    ];
    for (kind, points) in [(POLYGON, &slab[..]), (POLYLINE, &edge[..])] {
        for (flags, filter, through) in cases {
            let mut rig = Rig::new(0.0)?;
            let (ground, high, low) = (rig.slot()?, rig.slot()?, rig.slot()?);
            let surface = with(still(ground), kind, 0.0, 0.0, &[(COLLIDER_OFFSET_X, 10.0)]);
            let mut surface = flagged(surface, flags);
            surface[BODY_WORDS + COLLIDER_FILTER] = filter;
            let mut records = [
                surface,
                probe(high, (9.0, 1.5), (0.0, -3.0)),
                probe(low, (11.0, -1.5), (0.0, 3.0)),
            ];
            for ball in &mut records[1..] {
                // One side of a pair is enough: the ball lists nothing, so the surface says.
                ball[BODY_WORDS + COLLIDER_MEMBERSHIP] = 2;
                ball[BODY_WORDS + COLLIDER_FILTER] = 0;
            }
            assert_eq!(shaped(&mut rig, &records, &[points]), Ok(()));
            rig.step(60)?;
            let speed = |slot: u32| Ok::<_, Physics2DError>(rig.state(slot)?.map(|s| s[4]));
            let kept = [speed(high)? == Some(-3.0), speed(low)? == Some(3.0)];
            assert_eq!(kept, through, "kind {kind}, flags {flags}, filter {filter}");
        }
    }
    Ok(())
}

#[test]
fn random_points_no_panic() -> Outcome {
    const CASES: u32 = if cfg!(miri) { 60 } else { 900 };
    // Xorshift from a fixed seed.
    let mut seed = 0x2545_f491_u32;
    let mut next = move || {
        seed ^= seed << 13;
        seed ^= seed >> 17;
        seed ^= seed << 5;
        seed
    };
    // Polygons and polylines that were taken, then asked for each of their points.
    let mut checked = [0, 0];
    for case in 0..CASES {
        let kind = [POLYGON, POLYLINE][(case % 2) as usize];
        let drawn = next() % 9;
        let scale = [1.0e-30_f32, 1.0e-3, 1.0, 1.0e6][(next() % 4) as usize];
        // Any bits, a coarse grid full of repeats and lines, both of 0 to 8 points, or 3 to 8
        // corners around a circle, which a polygon takes.
        let count = if case % 6 < 4 { drawn } else { 3 + drawn % 6 };
        let points: Points = (0..count)
            .map(|i| match case % 6 {
                0 | 1 => (f32::from_bits(next()), f32::from_bits(next())),
                2 | 3 => ((next() % 4) as f32 * scale, (next() % 4) as f32 * scale),
                _ => {
                    let turn = (i as f32 + (next() % 8) as f32 / 10.0) / count as f32;
                    let (sin, cos) = (turn * std::f32::consts::TAU).sin_cos();
                    ((cos + 0.5) * scale, sin * scale)
                }
            })
            .collect();
        let mut rig = Rig::new(0.0)?;
        let slot = rig.slot()?;
        let records = [with(still(slot), kind, 0.0, 0.0, &[])];
        if shaped(&mut rig, &records, &[&points]).is_err() {
            continue;
        }
        rig.step(1)?;
        let largest = points
            .iter()
            .fold(0.0_f32, |m, &(x, y)| m.max(x.abs()).max(y.abs()));
        // Parry's overlap test misses at a tiny size: a shape there is only built and stepped.
        if largest < 0.5 {
            continue;
        }
        checked[(case % 2) as usize] += 1;
        let slack = 4.0e-6 * largest + 1.0e-3;
        for &(x, y) in &points {
            let found = rig.world()?.query_radius(x, y, slack, ALL, ALL);
            assert_eq!(found, [slot], "case {case}: {x}, {y} of {points:?}");
        }
    }
    assert_eq!(checked.map(|n| n > CASES / 20), [true, true], "{checked:?}");
    Ok(())
}

#[test]
fn casts_on_points() -> Outcome {
    // A right triangle and an L, both far from their body. The centre of the triangle's box is on
    // its long edge, and the origin of the body is past two of its edges.
    let triangle = [(100.0, 50.0), (104.0, 50.0), (100.0, 53.0)];
    let bend = [(100.0, 50.0), (104.0, 50.0), (104.0, 53.0)];
    // From, direction, distance, normal, point; all in the frame of the body.
    type Ray = ([f32; 2], [f32; 2], f32, [f32; 2], [f32; 2]);
    let outside: [Ray; 3] = [
        ([90.0, 51.0], [1.0, 0.0], 10.0, [-1.0, 0.0], [100.0, 51.0]),
        ([102.0, 40.0], [0.0, 1.0], 10.0, [0.0, -1.0], [102.0, 50.0]),
        ([105.0, 55.5], [-0.6, -0.8], 5.0, [0.6, 0.8], [102.0, 51.5]),
    ];
    let inside: Ray = ([101.0, 51.0], [-1.0, 0.0], 1.0, [-1.0, 0.0], [100.0, 51.0]);
    let sides: [Ray; 4] = [
        ([102.0, 40.0], [0.0, 1.0], 10.0, [0.0, -1.0], [102.0, 50.0]),
        ([102.0, 60.0], [0.0, -1.0], 10.0, [0.0, 1.0], [102.0, 50.0]),
        ([90.0, 51.0], [1.0, 0.0], 14.0, [-1.0, 0.0], [104.0, 51.0]),
        ([110.0, 51.0], [-1.0, 0.0], 6.0, [1.0, 0.0], [104.0, 51.0]),
    ];
    // A ball of radius 0.5 cast on each: the same columns.
    let onto_triangle: [Ray; 1] = [([90.0, 51.0], [1.0, 0.0], 9.5, [-1.0, 0.0], [100.0, 51.0])];
    let onto_bend: [Ray; 2] = [
        ([102.0, 45.0], [0.0, 1.0], 4.5, [0.0, -1.0], [102.0, 50.0]),
        ([102.0, 55.0], [0.0, -1.0], 4.5, [0.0, 1.0], [102.0, 50.0]),
    ];
    for angle in [0.0_f32, 2.5] {
        let (sin, cos) = angle.sin_cos();
        let turn = |[x, y]: [f32; 2]| [x * cos - y * sin, x * sin + y * cos];
        let scene = |kind: u32, points: &[(f32, f32)]| -> Result<Rig, Box<dyn std::error::Error>> {
            let mut rig = Rig::new(0.0)?;
            let slot = rig.slot()?;
            let mut words = with(posed(body(slot), 0.0, 0.0), kind, 0.0, 0.0, &[]);
            words[BODY_KIND] = 2;
            assert_eq!(shaped(&mut rig, &[words], &[points]), Ok(()));
            assert_eq!(
                rig.world()?.set_kinematic_position(slot, 0.0, 0.0, angle),
                true
            );
            rig.step(2)?;
            Ok(rig)
        };
        let check = |got: [f32; 5], (from, _, distance, normal, point): Ray| {
            let ([nx, ny], [px, py]) = (turn(normal), turn(point));
            let want = [distance, nx, ny, px, py];
            assert_eq!(
                near(&got, &want, 0.002),
                true,
                "{angle} from {from:?}: {got:?}"
            );
        };
        let ray = |rig: &mut Rig,
                   (from, to, ..): Ray,
                   solid: bool|
         -> Result<[f32; 5], Box<dyn std::error::Error>> {
            let ([x, y], [dx, dy]) = (turn(from), turn(to));
            let world = rig.world()?;
            Ok(hit(world.cast_ray(x, y, dx, dy, 100.0, ALL, ALL, solid)?)?)
        };
        let ball =
            |rig: &mut Rig, (from, to, ..): Ray| -> Result<[f32; 5], Box<dyn std::error::Error>> {
                let ([x, y], [dx, dy]) = (turn(from), turn(to));
                let world = rig.world()?;
                Ok(hit(world.cast_shape(
                    1, 0.5, 0.0, x, y, 0.0, dx, dy, 100.0, ALL, ALL,
                )?)?)
            };
        let mut solid_shape = scene(POLYGON, &triangle)?;
        for case in outside {
            for solid in [true, false] {
                check(ray(&mut solid_shape, case, solid)?, case);
            }
        }
        check(ray(&mut solid_shape, inside, false)?, inside);
        let [x, y] = turn(inside.0);
        let [distance, nx, ny, px, py] = ray(&mut solid_shape, inside, true)?;
        assert_eq!([distance, nx, ny, px, py], [0.0, 0.0, 0.0, x, y]);
        for case in onto_triangle {
            check(ball(&mut solid_shape, case)?, case);
        }
        let mut open_shape = scene(POLYLINE, &bend)?;
        for case in sides {
            for solid in [true, false] {
                check(ray(&mut open_shape, case, solid)?, case);
            }
        }
        for case in onto_bend {
            check(ball(&mut open_shape, case)?, case);
        }
    }
    Ok(())
}

#[test]
fn record_names_kinds() -> Outcome {
    let mut rig = Rig::new(0.0)?;
    let slot = rig.slot()?;
    for kind in [5, ALL] {
        let result = rig.build(&[with(posed(body(slot), 0.0, 0.0), kind, 1.0, 1.0, &[])]);
        assert_eq!(
            result.err().map(|error| error.to_string()),
            Some("body record 0: the shape kind is outside 0, 1, 2, 3, and 4".into())
        );
    }
    rig.build(&[with(posed(body(slot), 0.0, 0.0), 0, 1.0, 1.0, &[])])?;
    let result = rig.world()?.set_collider_shape(slot, 0, POLYGON, 1.0, 1.0);
    assert_eq!(
        result.err().map(|error| error.to_string()),
        Some("collider refused: the shape kind is outside 0, 1, and 2".into())
    );
    Ok(())
}

/// A box of half 0.25, a ball of radius 0.25 and a capsule of radius 0.25 and half height 0.1:
/// kind, sizes, and the height of the centre over a floor.
const MOVERS: [(u32, f32, f32, f32); 3] = [
    (0, 0.25, 0.25, 0.25),
    (1, 0.25, 0.0, 0.25),
    (2, 0.25, 0.1, 0.35),
];
const SPEEDS: [f32; 4] = [1.0, 3.0, 6.0, 12.0];

/// The index in `MOVERS`, then `x`, `y`, `vx` and `vy`.
type Mover = (usize, f32, f32, f32, f32);

struct Course {
    rig: Rig,
    line: u32,
    movers: Vec<u32>,
}

/// One fixed polyline and movers without friction, which ignore each other. The line is built
/// before the movers, or after them.
fn course(
    gravity: f32,
    points: &[(f32, f32)],
    flags: u32,
    line_last: bool,
    movers: &[Mover],
) -> Result<Course, Box<dyn std::error::Error>> {
    let mut rig = Rig::new(gravity)?;
    let line = rig.slot()?;
    let mut records = Vec::new();
    let mut slots = Vec::new();
    for &(shape, x, y, vx, vy) in movers {
        let (kind, a, b, _) = MOVERS[shape];
        let slot = rig.slot()?;
        slots.push(slot);
        let mut words = posed(body(slot), x, y);
        set(&mut words, BODY_VX, vx);
        set(&mut words, BODY_VY, vy);
        let mut words = with(words, kind, a, b, &[(COLLIDER_FRICTION, 0.0)]);
        words[BODY_WORDS + COLLIDER_MEMBERSHIP] = 2;
        words[BODY_WORDS + COLLIDER_FILTER] = 1;
        records.push(words);
    }
    let ground = with(still(line), POLYLINE, 0.0, 0.0, &[(COLLIDER_FRICTION, 0.0)]);
    let at = if line_last { records.len() } else { 0 };
    records.insert(at, flagged(ground, flags));
    shaped(&mut rig, &records, &[points])?;
    Ok(Course {
        rig,
        line,
        movers: slots,
    })
}

impl Course {
    fn states(&self) -> Result<Vec<[f32; 5]>, Box<dyn std::error::Error>> {
        let state = |&slot: &u32| Ok(self.rig.state(slot)?.ok_or("no mover")?);
        self.movers.iter().map(state).collect()
    }
}

/// Every shape at every speed.
fn every_mover(mover: impl Fn(usize, f32) -> Mover) -> Vec<Mover> {
    (0..MOVERS.len())
        .flat_map(|shape| SPEEDS.map(|speed| (shape, speed)))
        .map(|(shape, speed)| mover(shape, speed))
        .collect()
}

/// A flat line with a point every 1 from `from`.
fn flat(from: f32, count: u32) -> Points {
    (0..count).map(|i| (from + i as f32, 0.0)).collect()
}

#[test]
#[cfg_attr(miri, ignore = "frames of Rapier alone, too long for the Miri job")]
fn polyline_joints_keep_speed() -> Outcome {
    let line = flat(-49.5, 100);
    let back: Points = line.iter().rev().copied().collect();
    let mut bad = Vec::new();
    // Side of the line, its points, and whether it is turned by half a turn and built last.
    for (side, points, turned) in [
        (1.0_f32, &line, false),
        (1.0, &back, false),
        (-1.0, &line, false),
        (-1.0, &back, false),
        (1.0, &line, true),
    ] {
        for height in 0..10 {
            let movers = every_mover(|shape, speed| {
                let up = MOVERS[shape].3 + 0.001 + height as f32 * 0.02;
                (shape, -47.0, side * up, speed, 0.0)
            });
            let mut course = course(-9.81 * side, points, 0, turned, &movers)?;
            if turned {
                let half = std::f32::consts::PI;
                let world = course.rig.world()?;
                assert_eq!(world.set_body_pose(course.line, 0.0, 0.0, half), true);
            }
            course.rig.step(240)?;
            for (&(shape, .., speed, _), [x, y, _, vx, _]) in movers.iter().zip(course.states()?) {
                if vx < 0.99 * speed || side * y > 1.0 || side * y < 0.2 {
                    bad.push((side, turned, height, shape, speed, x, y, vx));
                }
            }
        }
    }
    assert_eq!(bad.first(), None, "{} of 600", bad.len());
    Ok(())
}

#[test]
#[cfg_attr(miri, ignore = "frames of Rapier alone, too long for the Miri job")]
fn polyline_rounded_slopes_keep_speed() -> Outcome {
    let mut bad = Vec::new();
    // The slope in degrees and the space of the points. `f32` rounds them off the straight line.
    for (degrees, every) in [
        (30.0_f32, 0.3_f32),
        (30.0, 0.1),
        (133.0, 0.3),
        (133.0, 0.1),
        (90.0, 0.3),
    ] {
        let turn = degrees.to_radians();
        let (sin, cos) = turn.sin_cos();
        let line: Points = (-100..=200)
            .map(|i| i as f32 * every)
            .map(|at| (at * cos, at * sin))
            .collect();
        for height in 0..10 {
            // Thrown along the line, and a little onto it.
            let movers = every_mover(|shape, speed| {
                let up = MOVERS[shape].3 + 0.001 + height as f32 * 0.02;
                let (vx, vy) = (speed * cos + 0.5 * sin, speed * sin - 0.5 * cos);
                (shape, -up * sin, up * cos, vx, vy)
            });
            let mut course = course(0.0, &line, 0, false, &movers)?;
            for (&slot, &(_, x, y, ..)) in course.movers.iter().zip(&movers) {
                let world = course.rig.world()?;
                assert_eq!(world.set_body_pose(slot, x, y, turn), true);
            }
            course.rig.step(90)?;
            for (&(shape, ..), (speed, [.., vx, vy])) in movers
                .iter()
                .zip(SPEEDS.into_iter().cycle().zip(course.states()?))
            {
                let along = vx * cos + vy * sin;
                if along < 0.99 * speed {
                    bad.push((degrees, every, height, shape, speed, along));
                }
            }
        }
    }
    assert_eq!(bad.first(), None, "{} of 600", bad.len());
    Ok(())
}

#[test]
#[cfg_attr(miri, ignore = "frames of Rapier alone, too long for the Miri job")]
fn polyline_arch_and_bowl() -> Outcome {
    let energy = |s: [f32; 5]| (s[3] * s[3] + s[4] * s[4]) / 2.0 + 9.81 * s[1];
    // The bend of `y = bend * x * x / 1000`, and where the ball starts.
    for (bend, from) in [(-1.0_f32, -1.0_f32), (1.0, -20.0)] {
        let points: Points = (0..100)
            .map(|i| i as f32 - 49.5)
            .map(|x| (x, bend * x * x / 1000.0))
            .collect();
        let slope = bend * from / 500.0;
        let long = slope.hypot(1.0);
        let movers = SPEEDS.map(|speed| {
            let x = from - 0.25 * slope / long;
            let y = bend * from * from / 1000.0 + 0.25 / long;
            (1, x, y, speed / long, speed * slope / long)
        });
        let mut course = course(-9.81, &points, 0, false, &movers)?;
        course.rig.step(20)?;
        let first: Vec<f32> = course.states()?.into_iter().map(energy).collect();
        for frame in 0..160 {
            course.rig.step(1)?;
            for ((state, first), speed) in course.states()?.into_iter().zip(&first).zip(SPEEDS) {
                let moved = (energy(state) - first) / (speed * speed / 2.0);
                assert_eq!(
                    moved.abs() <= 0.1,
                    true,
                    "bend {bend}, speed {speed}, frame {frame}: {moved}"
                );
            }
        }
    }
    Ok(())
}

#[test]
#[cfg_attr(miri, ignore = "frames of Rapier alone, too long for the Miri job")]
fn polyline_closed_joint() -> Outcome {
    // The first point is the last one: the joint at (0, 0) closes the outline.
    let outline = [
        (0.0, 0.0),
        (10.0, 0.0),
        (10.0, 20.0),
        (-10.0, 20.0),
        (-10.0, 0.0),
        (0.0, 0.0),
    ];
    let mut bad = Vec::new();
    // Inside on the floor, then outside under it.
    for side in [1.0_f32, -1.0] {
        for height in 0..10 {
            let movers = every_mover(|shape, speed| {
                let up = MOVERS[shape].3 + 0.001 + height as f32 * 0.02;
                (shape, -6.0, side * up, speed, 0.0)
            });
            let mut course = course(-9.81 * side, &outline, 0, false, &movers)?;
            // The speed of each mover when it is first at x = 6.
            let mut there = vec![None; movers.len()];
            for _ in 0..780 {
                course.rig.step(1)?;
                for (there, [x, _, _, vx, _]) in there.iter_mut().zip(course.states()?) {
                    if x >= 6.0 {
                        there.get_or_insert(vx);
                    }
                }
                if there.iter().all(Option::is_some) {
                    break;
                }
            }
            for (&(shape, .., speed, _), there) in movers.iter().zip(there) {
                if there.is_none_or(|vx| vx < 0.99 * speed) {
                    bad.push((side, height, shape, speed, there));
                }
            }
        }
    }
    assert_eq!(bad.first(), None, "{} of 240", bad.len());
    Ok(())
}

#[test]
#[cfg_attr(miri, ignore = "frames of Rapier alone, too long for the Miri job")]
fn polyline_ends() -> Outcome {
    let line = flat(0.0, 11);
    // From beyond an end, without gravity: the movers at one height, at both ends.
    for offset in [0.0_f32, 0.1, -0.1, 0.2, -0.2] {
        let mut movers = every_mover(|shape, speed| (shape, -1.0, offset, speed, 0.0));
        movers.extend(every_mover(|shape, speed| {
            (shape, 11.0, offset, -speed, 0.0)
        }));
        let mut course = course(0.0, &line, 0, false, &movers)?;
        for frame in 0..150 {
            course.rig.step(1)?;
            for (&(shape, .., vx, _), state) in movers.iter().zip(course.states()?) {
                let speed = state[3].hypot(state[4]);
                assert_eq!(
                    speed <= 1.01 * vx.abs(),
                    true,
                    "offset {offset}, shape {shape}, {vx}, frame {frame}: {state:?}"
                );
            }
        }
        for (&(shape, from, .., vx, _), [x, y, _, out, up]) in movers.iter().zip(course.states()?) {
            let case = format!("offset {offset}, shape {shape}, {vx}: {x}, {y}, {out}, {up}");
            if offset == 0.0 {
                // It stops at the tip: the end of the line, less its half width.
                let tip = if from < 0.0 { -0.25 } else { 10.25 };
                assert_eq!(near(&[x, out, up], &[tip, 0.0, 0.0], 0.05), true, "{case}");
            } else {
                // It leaves the tip on the side of its offset, or rides onto the line there.
                assert_eq!((y - offset) * offset.signum() > 0.1, true, "{case}");
            }
        }
    }

    // Sliding off an end, to each side.
    let movers: Vec<Mover> = [1.0_f32, -1.0]
        .into_iter()
        .flat_map(|way| {
            every_mover(move |shape, speed| (shape, 5.0, MOVERS[shape].3 + 0.001, way * speed, 0.0))
        })
        .collect();
    let mut course = course(-9.81, &line, 0, false, &movers)?;
    let mut fell = vec![None; movers.len()];
    for _ in 0..420 {
        course.rig.step(1)?;
        for (fell, [_, y, _, vx, _]) in fell.iter_mut().zip(course.states()?) {
            if y < -1.0 {
                fell.get_or_insert(vx);
            }
        }
    }
    for (&(shape, .., speed, _), fell) in movers.iter().zip(fell) {
        assert_eq!(
            fell.is_some_and(|vx| vx / speed >= 0.99),
            true,
            "shape {shape}, {speed}: {fell:?}"
        );
    }
    Ok(())
}

#[test]
#[cfg_attr(miri, ignore = "frames of Rapier alone, too long for the Miri job")]
fn polyline_peaks_and_fast() -> Outcome {
    // Peaks and valleys: a point every 0.5, up to 0.8.
    let zigzag: Points = (0..41)
        .map(|i| (i as f32 * 0.5 - 10.0, (i % 2) as f32 * 0.8))
        .collect();
    let under = |x: f32| {
        let at = ((x + 10.0) * 2.0).clamp(0.0, 39.0) as usize;
        let ((x0, y0), (x1, y1)) = (zigzag[at], zigzag[at + 1]);
        y0 + (y1 - y0) * (x - x0) / (x1 - x0)
    };
    for side in [1.0_f32, -1.0] {
        for x in [-3.1, 0.0, 2.25, 4.5] {
            for thrown in [0.0, 1.0, 3.0, 6.0, 12.0, 30.0, 100.0] {
                let movers: [Mover; 3] = std::array::from_fn(|shape| {
                    let y = if side > 0.0 { 1.6 } else { -0.8 };
                    (shape, x, y, 0.0, -side * thrown)
                });
                let mut course = course(-9.81 * side, &zigzag, 0, false, &movers)?;
                for frame in 0..90 {
                    course.rig.step(1)?;
                    for (shape, [x, y, ..]) in course.states()?.into_iter().enumerate() {
                        assert_eq!(
                            side * (y - under(x)) > 0.0,
                            true,
                            "side {side}, shape {shape}, {thrown}, frame {frame}: {x}, {y}"
                        );
                    }
                }
            }
        }
    }

    // A real corner of 30 degrees. Without gravity, what runs off it goes straight on: the
    // face of the next segment does not reach before the corner.
    let kink = [(-5.0, 0.0), (0.0, 0.0), (5.0, -2.887)];
    let movers = every_mover(|shape, speed| (shape, -1.0, MOVERS[shape].3, speed, 0.0));
    let mut off = course(0.0, &kink, 0, false, &movers)?;
    off.rig.step(90)?;
    for (&(shape, .., speed, _), [_, y, _, vx, vy]) in movers.iter().zip(off.states()?) {
        assert_eq!(
            near(&[y, vx, vy], &[MOVERS[shape].3, speed, 0.0], 0.01),
            true,
            "shape {shape}, {speed}: {y}, {vx}, {vy}"
        );
    }
    // Thrown up over the top of a roof, it flies on: the corner does not pull it onto a face.
    let roof = [(-5.0, -2.887), (0.0, 0.0), (5.0, -2.887)];
    let movers: [Mover; 3] = std::array::from_fn(|shape| {
        let y = MOVERS[shape].3 + 0.001;
        (shape, -0.3, y, 1.5, 0.866)
    });
    let mut over = course(-9.81, &roof, 0, false, &movers)?;
    over.rig.step(20)?;
    for (shape, [x, _, _, vx, _]) in over.states()?.into_iter().enumerate() {
        assert_eq!(vx > 1.25, true, "shape {shape}: {x}, {vx}");
    }

    // Head-on at the tip of a line that turns back on itself.
    for spike in [
        [(0.0, 0.0), (5.0, 0.0), (0.0, 0.0)],
        [(0.0, 0.0), (5.0, 0.0), (2.0, 0.0)],
    ] {
        let movers = every_mover(|shape, speed| (shape, 6.0, 0.0, -speed, 0.0));
        let mut course = course(0.0, &spike, 0, false, &movers)?;
        for frame in 0..90 {
            course.rig.step(1)?;
            for (&(shape, .., speed, _), [x, ..]) in movers.iter().zip(course.states()?) {
                assert_eq!(
                    x > 5.0,
                    true,
                    "{spike:?}, shape {shape}, {speed}, frame {frame}: {x}"
                );
            }
        }
    }

    // Fast over a flat line, falling on it.
    let line = flat(-5.0, 120);
    for fall in [3.0, 12.0, 40.0] {
        let movers: Vec<Mover> = (0..MOVERS.len())
            .flat_map(|shape| [12.0, 30.0, 100.0].map(|speed| (shape, 0.0, 1.0, speed, -fall)))
            .collect();
        let mut course = course(-9.81, &line, 0, false, &movers)?;
        for frame in 0..60 {
            course.rig.step(1)?;
            for (&(shape, .., speed, _), [x, y, _, vx, _]) in movers.iter().zip(course.states()?) {
                assert_eq!(
                    y > 0.0 && vx >= 0.99 * speed,
                    true,
                    "fall {fall}, shape {shape}, {speed}, frame {frame}: {x}, {y}, {vx}"
                );
            }
        }
    }
    Ok(())
}

/// The two entities, the two collider ids, started, and the normal.
type Seen = ([u32; 4], bool, [f32; 2]);

/// The events of one step.
fn events(rig: &mut Rig) -> Result<Vec<Seen>, Physics2DError> {
    rig.step(1)?;
    let world = rig.world()?;
    let count = world.collision_event_count() as usize;
    // SAFETY: the pointer is this world's event buffer and its first `count` events are written.
    let events = unsafe { std::slice::from_raw_parts(world.collision_events_ptr(), count) };
    let row = events.iter().map(|e| {
        let ids = [e.entity_a, e.entity_b, e.collider_a_id, e.collider_b_id];
        (ids, e.flags & 1 == 1, e.normal)
    });
    Ok(row.collect())
}

#[test]
#[cfg_attr(miri, ignore = "frames of Rapier alone, too long for the Miri job")]
fn polyline_reads_as_one_line() -> Outcome {
    // Casts and overlaps. A ball in the bounds of a bent line, off it, sees no line there.
    let bent = [(0.0, 0.0), (5.0, 0.0), (5.0, 8.0)];
    let square = [(0.0, 0.0), (4.0, 0.0), (4.0, 4.0), (0.0, 4.0), (0.0, 0.0)];
    let mut open = course(0.0, &bent, 0, false, &[])?;
    open.rig.step(1)?;
    let line = open.line;
    let world = open.rig.world()?;
    assert_eq!(world.query_radius(2.0, 3.0, 0.2, ALL, ALL), []);
    assert_eq!(world.query_rect(2.0, 3.0, 0.2, 0.2, ALL, ALL), []);
    assert_eq!(world.query_radius(5.0, 0.0, 0.2, ALL, ALL), [line]);
    let cast = world.cast_shape(1, 0.2, 0.0, 2.0, 3.0, 0.0, 0.0, -1.0, 9.0, ALL, ALL)?;
    let [distance, nx, ny, ..] = hit(cast)?;
    assert_eq!(near(&[distance, nx, ny], &[2.8, 0.0, 1.0], 0.002), true);
    for solid in [true, false] {
        let ray = world.cast_ray(2.0, 3.0, 0.0, -1.0, 9.0, ALL, ALL, solid)?;
        let [distance, nx, ny, ..] = hit(ray)?;
        assert_eq!(near(&[distance, nx, ny], &[3.0, 0.0, 1.0], 0.002), true);
    }
    // On a segment, on a joint and on both ends, then just off.
    for (x, y) in [(2.0, 0.0), (5.0, 0.0), (0.0, 0.0), (5.0, 8.0)] {
        assert_eq!(world.point_query(x, y, ALL, ALL), [line], "{x}, {y}");
    }
    assert_eq!(world.point_query(2.0, 0.001, ALL, ALL), []);
    let mut closed = course(0.0, &square, 0, false, &[])?;
    closed.rig.step(1)?;
    let world = closed.rig.world()?;
    assert_eq!(world.point_query(2.0, 2.0, ALL, ALL), []);
    assert_eq!(world.query_radius(2.0, 2.0, 0.2, ALL, ALL), []);

    // A sensor event starts on touch, with the line or with the ball as the sensor.
    for line_is_sensor in [true, false] {
        let mut course = course(
            0.0,
            &bent,
            if line_is_sensor {
                COLLIDER_FLAG_SENSOR
            } else {
                0
            },
            false,
            &[(1, 2.0, 3.0, 0.0, -3.0)],
        )?;
        if !line_is_sensor {
            let world = course.rig.world()?;
            assert_eq!(world.remove_collider(course.movers[0], 0), Ok(()));
            let mut ball = with(add_to(course.movers[0], 0), 1, 0.25, 0.0, &[]);
            ball[BODY_WORDS + COLLIDER_FLAGS] = COLLIDER_FLAG_SENSOR;
            course.rig.build(&[ball])?;
        }
        let mut started = None;
        for _ in 0..90 {
            if !events(&mut course.rig)?.is_empty() {
                started = started.or(Some(course.states()?[0][1]));
            }
        }
        assert_eq!(
            started.is_some_and(|y| y > 0.15 && y < 0.3),
            true,
            "sensor line {line_is_sensor}: {started:?}"
        );
    }

    // A ball over 20 joints, then off the end: one start and one end.
    let points = flat(0.0, 22);
    for flags in [0, COLLIDER_FLAG_ONE_WAY, COLLIDER_FLAG_SENSOR] {
        let sensor = flags == COLLIDER_FLAG_SENSOR;
        let (gravity, x, y) = if sensor {
            (0.0, -1.0, 0.2)
        } else {
            (-9.81, 0.5, 0.251)
        };
        let mut rig = Rig::new(gravity)?;
        let (ground, ball) = (rig.slot()?, rig.slot()?);
        // The line is collider 1 of its body, after a ball far away.
        let far = with(still(ground), 1, 0.1, 0.0, &[(COLLIDER_OFFSET_Y, -90.0)]);
        let line = with(far, POLYLINE, 0.0, 0.0, &[(COLLIDER_FRICTION, 0.0)]);
        let mut mover = posed(body(ball), x, y);
        set(&mut mover, BODY_VX, 6.0);
        let mover = with(mover, 1, 0.25, 0.0, &[(COLLIDER_FRICTION, 0.0)]);
        shaped(&mut rig, &[flagged(line, flags), mover], &[&points])?;
        let mut seen = Vec::new();
        for _ in 0..300 {
            for (ids, started, [nx, ny]) in events(&mut rig)? {
                // The normal from the line to the ball, whichever side it is on.
                let way = if ids[0] == ground { 1.0 } else { -1.0 };
                let id = if ids[0] == ground { ids[2] } else { ids[3] };
                seen.push((id, started, [way * nx, way * ny]));
            }
        }
        // A sensor reads the boxes: the ball comes from the left of the line.
        let from = if sensor { [-1.0, 0.0] } else { [0.0, 1.0] };
        let want = [(1, true, from), (1, false, [0.0, 0.0])];
        assert_eq!(seen, want, "flags {flags}");
        let [x, ..] = rig.state(ball)?.ok_or("no ball")?;
        assert_eq!(x > 25.0, true, "flags {flags}: ball at {x}");
    }
    Ok(())
}

#[test]
#[cfg_attr(miri, ignore = "frames of Rapier alone, too long for the Miri job")]
fn polyline_one_way_over_joints() -> Outcome {
    const WAY: u32 = COLLIDER_FLAG_ONE_WAY;
    let line = flat(-49.5, 100);
    let back: Points = line.iter().rev().copied().collect();
    for (points, line_last) in [(&line, false), (&back, false), (&line, true)] {
        // A box from above slides over the joints and stays on the line.
        for height in 0..10 {
            let movers: [Mover; 2] = [1.0, 3.0].map(|speed| {
                let y = 0.251 + height as f32 * 0.02;
                (0, -47.0, y, speed, 0.0)
            });
            let mut course = course(-9.81, points, WAY, line_last, &movers)?;
            course.rig.step(240)?;
            for (speed, [x, y, _, vx, _]) in [1.0, 3.0].into_iter().zip(course.states()?) {
                assert_eq!(
                    y > 0.2 && y < 0.6 && vx >= 0.99 * speed,
                    true,
                    "{line_last}, height {height}, speed {speed}: {x}, {y}, {vx}"
                );
            }
        }

        // Boxes that start around a joint, at rest and falling, do not fall through either.
        for (speed, fall) in [(1.0, 0.0), (3.0, 1.0), (-1.0, 3.0)] {
            let movers: [Mover; 20] = std::array::from_fn(|i| {
                let (x, y) = (-1.0 + i as f32 * 0.05, 0.251 + i as f32 * 0.013);
                (0, x, y, speed, -fall)
            });
            let mut course = course(-9.81, points, WAY, line_last, &movers)?;
            course.rig.step(60)?;
            for (i, [_, y, ..]) in course.states()?.into_iter().enumerate() {
                assert_eq!(y > 0.2, true, "{line_last}, {speed}, {fall}, box {i}: {y}");
            }
        }

        // From below a body passes and lands on the line.
        let movers: [Mover; 6] =
            std::array::from_fn(|i| (i % 3, i as f32 * 1.3 - 4.0, -1.0, (i / 3) as f32, 8.0));
        let mut course = course(-9.81, points, WAY, line_last, &movers)?;
        course.rig.step(180)?;
        for (i, [x, y, ..]) in course.states()?.into_iter().enumerate() {
            assert_eq!(y > 0.2 && y < 0.6, true, "{line_last}, mover {i}: {x}, {y}");
        }
    }

    // A jump whose centre barely passes the line falls back, over a joint or between two,
    // straight up or with a sideways speed, as from a line of 2 points. At 5 with a sideways
    // speed, the box lands, as on that line.
    let halves: Points = (-100..=100).map(|i| (i as f32 * 0.5, 0.0)).collect();
    let two = [(-50.0, 0.0), (50.0, 0.0)];
    // A closed outline with its closing joint in the top, where a jump crosses it.
    let closed = [
        (0.5, 0.0),
        (50.0, 0.0),
        (50.0, -30.0),
        (-50.0, -30.0),
        (-50.0, 0.0),
        (0.5, 0.0),
    ];
    for points in [&line[..], &back[..], &halves[..], &two[..], &closed[..]] {
        for (vx, vy) in [0.0, 2.0, 5.0, -5.0]
            .into_iter()
            .flat_map(|vx| [(vx, 4.5), (vx, 5.0)])
        {
            let movers: Vec<Mover> = (0..MOVERS.len())
                .flat_map(|shape| {
                    [-0.55, -0.45, -0.27, 0.0, 0.45].map(|x| (shape, x, -1.0, vx, vy))
                })
                .filter(|&(shape, ..)| vy < 5.0 || shape == 0)
                .collect();
            let mut course = course(-9.81, points, WAY, false, &movers)?;
            // At 4.5 as low as in free fall, so nothing held it on the way down. At 5 the box
            // reaches the top of the line, which may slow it.
            let lands = vy == 5.0 && vx != 0.0;
            for (frames, floor) in [(80, -2.5), (100, -5.0)] {
                course.rig.step(frames)?;
                for (&(shape, from, ..), [_, y, ..]) in movers.iter().zip(course.states()?) {
                    let fell = y < floor || (vy == 5.0 && frames == 80);
                    let landed = frames == 80 || (y > 0.2 && y < 0.3);
                    let joints = points.len();
                    assert_eq!(
                        if lands { landed } else { fell },
                        true,
                        "{joints} points, vx {vx}, vy {vy}, shape {shape} at {from}: {y}"
                    );
                }
            }
        }
    }

    // Boxes that start across a roof of the line, on their way up, fall back: at its joints too.
    let roof: Points = (-50..=50)
        .map(|i| i as f32 * 0.1)
        .map(|x| (x, -x.abs() * 0.5774))
        .collect();
    let movers: [Mover; 3] =
        [(-2.041, 3.5), (-1.904, 3.5), (-1.904, 3.71)].map(|(x, vy)| (0, x, -1.4, 0.0, vy));
    let mut under = course(-9.81, &roof, WAY, false, &movers)?;
    under.rig.step(120)?;
    for (i, [x, y, ..]) in under.states()?.into_iter().enumerate() {
        assert_eq!(y < -8.0, true, "under the roof, box {i}: {x}, {y}");
    }

    // A box that goes through a wall of the line in the air, upright or steep, still lands on
    // its floor.
    let upright = [
        (-10.0, 0.0),
        (0.0, 0.0),
        (0.0, 3.0),
        (0.0, 0.0),
        (10.0, 0.0),
    ];
    let steep = [(-10.0, 0.0), (0.0, 0.0), (0.5, 3.0)];
    for wall in [&upright[..], &steep[..]] {
        let movers: [Mover; 3] =
            std::array::from_fn(|i| (0, 0.55 + i as f32 * 0.05, 0.7, -1.5, 0.0));
        let mut course = course(-9.81, wall, WAY, false, &movers)?;
        course.rig.step(90)?;
        for (i, [x, y, ..]) in course.states()?.into_iter().enumerate() {
            assert_eq!(
                y > 0.2 && y < 0.3,
                true,
                "{} points, box {i}: {x}, {y}",
                wall.len()
            );
        }
    }
    Ok(())
}

#[test]
#[cfg_attr(miri, ignore = "frames of Rapier alone, too long for the Miri job")]
fn polyline_one_way_floor_under_roof() -> Outcome {
    // A floor and a roof in one line. A hop through the roof lands on the floor again: the latch
    // of the roof never reaches it.
    for gap in [0.4, 0.45, 0.55] {
        let four = vec![(-10.0, 0.0), (10.0, 0.0), (10.0, gap), (-10.0, gap)];
        let steps = (0..=40).map(|i| i as f32 * 0.5 - 10.0);
        let halves: Points = steps
            .clone()
            .map(|x| (x, 0.0))
            .chain(steps.rev().map(|x| (x, gap)))
            .collect();
        for points in [&four, &halves] {
            for (vx, vy) in [(0.0, 1.0), (0.0, 2.5), (2.0, 1.0), (-2.0, 2.5)] {
                // Between two points: a capsule across a joint is another matter.
                let movers: [Mover; 3] = std::array::from_fn(|i| {
                    let x = i as f32 * 2.0 - 1.8;
                    (i, x, MOVERS[i].3 + 0.001, vx, vy)
                });
                let mut course = course(-9.81, points, COLLIDER_FLAG_ONE_WAY, false, &movers)?;
                course.rig.step(180)?;
                for (shape, [_, y, ..]) in course.states()?.into_iter().enumerate() {
                    assert_eq!(
                        near(&[y], &[MOVERS[shape].3], 0.05),
                        true,
                        "gap {gap}, {} points, vx {vx}, vy {vy}, shape {shape}: {y}",
                        points.len()
                    );
                }
            }
        }
    }
    Ok(())
}
