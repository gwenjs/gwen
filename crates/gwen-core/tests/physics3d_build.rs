//! `Physics3DLink::check_bodies`: the checks of the 3D build buffer. Nothing is built.
#![cfg(feature = "physics3d")]

use gwen_core::ecs::entity::EntityManager;
use gwen_core::link::Physics3DLink;
use gwen_core::physics3d::body_record::*;
use gwen_core::physics3d::world::{MAX_COLLIDER_MAGNITUDE, MAX_WORLD_EXTENT};
use gwen_core::physics3d::{
    BodyRecordReject as Reject, InvalidColliderReason as Value, Physics3DError,
};
use gwen_core::physics_common::body_record as shared;
use gwen_core::transform3d::TransformSystem3D;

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
    assert_eq!(elsewhere != address, true);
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
    let added = link.add_body(0, 0.0, 0.0, 0.0, 1, 0.0, 0.0, 0.0, &mut nodes, &entities)?;
    assert_eq!(added, true);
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
