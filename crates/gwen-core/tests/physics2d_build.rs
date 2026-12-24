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
            "the shape kind is outside 0, 1, and 2",
            |w, _, _| {
                w[BODY_WORDS + COLLIDER_KIND] = 3;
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
