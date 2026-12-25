//! The `keep` mask of the two 3D velocity setters.
//!
//! Native only. Run with `--features physics3d`. Bit 0 = x, bit 1 = y, bit 2 = z:
//! a set bit keeps the value the body has now.

#![cfg(feature = "physics3d")]

use gwen_core::bindings::Engine;
use gwen_core::physics3d::Physics3DError;

const DYNAMIC: u8 = 1;
const SLOT: u32 = 0;
/// A second body: a kept axis must not come from it.
const OTHER_SLOT: u32 = 1;
const NO_BODY_SLOT: u32 = 5;

const BEFORE: [f32; 3] = [1.0, 2.0, 3.0];
const GIVEN: [f32; 3] = [10.0, 20.0, 30.0];
const OTHER: [f32; 3] = [-4.0, -5.0, -6.0];

/// A mask, then the velocity it leaves. A bit above 2 names no axis.
const CASES: [(u32, [f32; 3]); 9] = [
    (0, [10.0, 20.0, 30.0]),
    (1, [1.0, 20.0, 30.0]),
    (2, [10.0, 2.0, 30.0]),
    (4, [10.0, 20.0, 3.0]),
    (3, [1.0, 2.0, 30.0]),
    (5, [1.0, 20.0, 3.0]),
    (6, [10.0, 2.0, 3.0]),
    (7, [1.0, 2.0, 3.0]),
    (8, [10.0, 20.0, 30.0]),
];

type Set = fn(&mut Engine, u32, f32, f32, f32, u32) -> Result<bool, Physics3DError>;
type Get = fn(&Engine, u32) -> Result<Vec<f32>, Physics3DError>;

const LINEAR: (Set, Get) = (
    Engine::physics3d_set_linear_velocity,
    Engine::physics3d_get_linear_velocity,
);
const ANGULAR: (Set, Get) = (
    Engine::physics3d_set_angular_velocity,
    Engine::physics3d_get_angular_velocity,
);

/// A world with a dynamic body in `SLOT` and in `OTHER_SLOT`.
fn bodies() -> Result<Engine, Physics3DError> {
    let mut engine = Engine::new(8).map_err(Physics3DError::Core)?;
    engine.physics3d_init(0.0, 0.0, 0.0, 8);
    for slot in [SLOT, OTHER_SLOT] {
        engine.physics3d_add_body(slot, 0.0, 0.0, 0.0, DYNAMIC, 1.0, 0.0, 0.0)?;
    }
    Ok(engine)
}

fn write(
    engine: &mut Engine,
    set: Set,
    slot: u32,
    [x, y, z]: [f32; 3],
    keep: u32,
) -> Result<bool, Physics3DError> {
    set(engine, slot, x, y, z, keep)
}

fn each_mask_keeps_its_axes((set, get): (Set, Get)) -> Result<(), Physics3DError> {
    let mut engine = bodies()?;
    write(&mut engine, set, OTHER_SLOT, OTHER, 0)?;
    for (keep, expected) in CASES {
        write(&mut engine, set, SLOT, BEFORE, 0)?;
        assert!(write(&mut engine, set, SLOT, GIVEN, keep)?);
        assert_eq!(get(&engine, SLOT)?, expected, "keep = {keep}");
    }
    assert_eq!(get(&engine, OTHER_SLOT)?, OTHER);
    // Every axis kept writes nothing, and a slot with no body is still an error.
    assert_eq!(
        write(&mut engine, set, NO_BODY_SLOT, GIVEN, 7).map_err(|err| err.code()),
        Err("PHYSICS3D:BODY_NOT_FOUND")
    );
    Ok(())
}

#[test]
fn linear_keep_mask() -> Result<(), Physics3DError> {
    each_mask_keeps_its_axes(LINEAR)
}

#[test]
fn angular_keep_mask() -> Result<(), Physics3DError> {
    each_mask_keeps_its_axes(ANGULAR)
}

#[test]
fn nan_only_on_a_free_axis() -> Result<(), Physics3DError> {
    let mut engine = bodies()?;
    for (set, get) in [LINEAR, ANGULAR] {
        for axis in 0..3 {
            let bit = 1 << axis;
            let mut given = GIVEN;
            given[axis] = f32::NAN;

            write(&mut engine, set, SLOT, BEFORE, 0)?;
            write(&mut engine, set, SLOT, given, bit)?;
            let mut ignored = GIVEN;
            ignored[axis] = BEFORE[axis];
            assert_eq!(get(&engine, SLOT)?, ignored, "kept axis {axis}");

            write(&mut engine, set, SLOT, BEFORE, 0)?;
            write(&mut engine, set, SLOT, given, 7 & !bit)?;
            let written = get(&engine, SLOT)?;
            for (at, value) in written.into_iter().enumerate() {
                if at == axis {
                    assert!(value.is_nan(), "free axis {axis} holds {value}");
                } else {
                    assert_eq!(value.to_bits(), BEFORE[at].to_bits(), "kept axis {at}");
                }
            }
        }
    }
    Ok(())
}
