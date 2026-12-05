//! `physics_read_position` and `physics_read_linear_velocity` write into the engine's read scratch.
//!
//! Native only. `verify-red` runs this target without `--features physics2d`,
//! so the file is empty in that run.

#![cfg(feature = "physics2d")]

use gwen_core::bindings::Engine;
use gwen_core::physics2d::Physics2DError;

type Test = Result<(), Physics2DError>;

const DYNAMIC: u8 = 1;
const KINEMATIC: u8 = 2;
const DT: f32 = 1.0 / 60.0;

fn engine() -> Result<Engine, Physics2DError> {
    Engine::new(8).map_err(Physics2DError::Core)
}

/// A world with no gravity, so a body only moves when the test moves it.
fn world() -> Result<Engine, Physics2DError> {
    let mut e = engine()?;
    e.physics_init(0.0, 0.0, 8, None)?;
    Ok(e)
}

fn code<T>(result: Result<T, Physics2DError>) -> &'static str {
    match result {
        Ok(_) => "OK",
        Err(err) => err.code(),
    }
}

fn add(e: &mut Engine, slot: u32, pose: (Option<f32>, Option<f32>), kind: u8) -> Test {
    let (x, y) = pose;
    let added =
        e.physics_add_rigid_body(slot, x, y, kind, 1.0, 1.0, 0.0, 0.0, 0.0, 0.0, None, None);
    added.map(|_| ())
}

fn node(e: &mut Engine, x: f32, y: f32, rot: f32) -> Result<u32, Physics2DError> {
    let id = e.create_entity().map_err(Physics2DError::Core)?;
    e.add_entity_transform(id.index(), x, y, rot, 1.0, 1.0)?;
    Ok(id.index())
}

/// Rounds to 1e-4 so a comparison tolerates the matrix and angle round trips.
fn r4(value: f32) -> f32 {
    (value * 1e4).round() / 1e4
}

/// The three `f32` of the engine's read scratch, rounded.
fn scratch(e: &Engine) -> Vec<f32> {
    // SAFETY: the pointer is this engine's read scratch, three `f32` allocated in `Engine::new`.
    let cells = unsafe { std::slice::from_raw_parts(e.physics_get_read_scratch_ptr(), 3) };
    cells.iter().copied().map(r4).collect()
}

fn vec_pose(e: &Engine, slot: u32) -> Result<Vec<f32>, Physics2DError> {
    Ok(e.physics_get_position(slot)?.into_iter().map(r4).collect())
}

/// The status of a pose read of `slot`, then the scratch `[x, y, rotation]`.
fn pose_of(e: &mut Engine, slot: u32) -> Result<(bool, Vec<f32>), Physics2DError> {
    let found = e.physics_read_position(slot)?;
    Ok((found, scratch(e)))
}

/// The status of a velocity read of `slot`, then the scratch `[vx, vy]`.
fn velocity_of(e: &mut Engine, slot: u32) -> Result<(bool, Vec<f32>), Physics2DError> {
    let found = e.physics_read_linear_velocity(slot)?;
    Ok((found, scratch(e)[..2].to_vec()))
}

#[test]
fn read_position_writes_x_y_rotation() -> Test {
    let mut e = world()?;
    add(&mut e, 1, (Some(0.0), Some(0.0)), KINEMATIC)?;
    e.physics_set_kinematic_position(1, 3.0, -4.0, 0.5)?;
    e.physics_step(DT)?;
    assert_eq!(pose_of(&mut e, 1)?, (true, vec![3.0, -4.0, 0.5]));
    assert_eq!(scratch(&e), vec_pose(&e, 1)?);
    Ok(())
}

#[test]
fn read_position_takes_the_node_pose_while_the_body_is_pending() -> Test {
    let mut e = world()?;
    let from_node = node(&mut e, 1.0, 1.0, 0.25)?;
    let explicit = node(&mut e, 3.0, 3.0, 0.25)?;
    add(&mut e, from_node, (None, None), DYNAMIC)?;
    add(&mut e, explicit, (Some(7.0), Some(8.0)), DYNAMIC)?;
    e.set_entity_local_position(from_node, 2.0, 5.0);
    assert_eq!(pose_of(&mut e, from_node)?, (true, vec![2.0, 5.0, 0.25]));
    assert_eq!(scratch(&e), vec_pose(&e, from_node)?);
    assert_eq!(pose_of(&mut e, explicit)?, (true, vec![7.0, 8.0, 0.25]));
    assert_eq!(scratch(&e), vec_pose(&e, explicit)?);
    Ok(())
}

/// Cell 2 keeps the rotation the pose read wrote. A kinematic step would
/// store `displacement / dt` and ignore `physics_set_linear_velocity`.
#[test]
fn read_linear_velocity_writes_vx_vy() -> Test {
    let mut e = world()?;
    let slot = node(&mut e, 3.0, -4.0, 0.5)?;
    add(&mut e, slot, (None, None), DYNAMIC)?;
    assert_eq!(pose_of(&mut e, slot)?, (true, vec![3.0, -4.0, 0.5]));
    e.physics_set_linear_velocity(slot, 2.5, -1.5)?;
    let found = e.physics_read_linear_velocity(slot)?;
    assert_eq!((found, scratch(&e)), (true, vec![2.5, -1.5, 0.5]));
    Ok(())
}

#[test]
fn a_read_without_a_body_answers_false_and_keeps_the_scratch() -> Test {
    let mut e = world()?;
    add(&mut e, 1, (Some(5.0), Some(6.0)), DYNAMIC)?;
    assert_eq!(pose_of(&mut e, 1)?, (true, vec![5.0, 6.0, 0.0]));
    assert_eq!(pose_of(&mut e, 4)?, (false, vec![5.0, 6.0, 0.0]));
    assert_eq!(velocity_of(&mut e, 4)?, (false, vec![5.0, 6.0]));
    e.physics_remove_rigid_body(1)?;
    assert_eq!(pose_of(&mut e, 1)?, (false, vec![5.0, 6.0, 0.0]));
    assert_eq!(velocity_of(&mut e, 1)?, (false, vec![5.0, 6.0]));
    Ok(())
}

#[test]
fn a_read_without_a_world_returns_not_initialized() -> Test {
    let mut e = engine()?;
    assert_eq!(
        code(e.physics_read_position(1)),
        "PHYSICS2D:NOT_INITIALIZED"
    );
    assert_eq!(
        code(e.physics_read_linear_velocity(1)),
        "PHYSICS2D:NOT_INITIALIZED"
    );
    assert_eq!(scratch(&e), vec![0.0, 0.0, 0.0]);
    Ok(())
}

#[test]
fn two_engines_read_into_two_scratches() -> Test {
    let (mut a, mut b) = (world()?, world()?);
    add(&mut a, 1, (Some(1.0), Some(2.0)), DYNAMIC)?;
    add(&mut b, 1, (Some(-3.0), Some(-4.0)), DYNAMIC)?;
    assert_ne!(
        a.physics_get_read_scratch_ptr(),
        b.physics_get_read_scratch_ptr()
    );
    let read_a = pose_of(&mut a, 1)?;
    let read_b = pose_of(&mut b, 1)?;
    assert_eq!(read_a, (true, vec![1.0, 2.0, 0.0]));
    assert_eq!(read_b, (true, vec![-3.0, -4.0, 0.0]));
    assert_eq!(scratch(&a), vec![1.0, 2.0, 0.0]);
    Ok(())
}
