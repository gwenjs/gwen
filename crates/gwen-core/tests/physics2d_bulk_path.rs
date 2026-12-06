//! Bulk length and path bounds through the public physics2d exports.
//!
//! Native only. `verify-red` runs this target without `--features physics2d`,
//! so the file is empty in that run.

#![cfg(feature = "physics2d")]

use gwen_core::bindings::Engine;
use gwen_core::physics2d::{PathRequestReject, Physics2DError, MAX_PATH_NODES};
use gwen_core::CoreError;

#[path = "support/pose.rs"]
mod pose;

fn engine() -> Result<Engine, Physics2DError> {
    Engine::new(8).map_err(Physics2DError::Core)
}

fn init(engine: &mut Engine) -> Result<(), Physics2DError> {
    engine.physics_init(0.0, 0.0, 8, None)
}

fn add(engine: &mut Engine, slot: u32, x: f32, y: f32, kind: u8) -> Result<u32, Physics2DError> {
    let (x, y) = (Some(x), Some(y));
    engine.physics_add_rigid_body(slot, x, y, kind, 1.0, 1.0, 0.0, 0.0, 0.0, 0.0, None, None)
}

fn node_at(engine: &Engine, index: usize) -> (f32, f32) {
    let ptr = engine.path_get_result_ptr();
    // SAFETY: `path_get_result_ptr` is this engine's 256-node buffer.
    // `index` is below MAX_PATH_NODES, so the pair sits inside it.
    let floats = unsafe { std::slice::from_raw_parts(ptr, MAX_PATH_NODES * 2) };
    (floats[index * 2], floats[index * 2 + 1])
}

fn prime_path(engine: &mut Engine) -> [(f32, f32); 2] {
    let count = engine.path_find_2d(0.0, 0.0, 1.0, 0.0, None);
    assert_eq!(count, Ok(2));
    [node_at(engine, 0), node_at(engine, 1)]
}

fn refuse(
    start_x: f32,
    start_y: f32,
    end_x: f32,
    end_y: f32,
    reason: PathRequestReject,
) -> Result<(), Physics2DError> {
    let mut engine = engine()?;
    let kept = prime_path(&mut engine);
    assert_eq!(
        engine.path_find_2d(start_x, start_y, end_x, end_y, None),
        Err(Physics2DError::InvalidPathRequest { reason })
    );
    assert_eq!([node_at(&engine, 0), node_at(&engine, 1)], kept);
    Ok(())
}

/// Refuses the request at `cell_size` and keeps the path of `prime_path`.
fn refuse_at(
    from: (f32, f32),
    to: (f32, f32),
    cell_size: f32,
    reason: PathRequestReject,
) -> Result<(), Physics2DError> {
    let mut engine = engine()?;
    let kept = prime_path(&mut engine);
    assert_eq!(
        engine.path_find_2d(from.0, from.1, to.0, to.1, Some(cell_size)),
        Err(Physics2DError::InvalidPathRequest { reason })
    );
    assert_eq!([node_at(&engine, 0), node_at(&engine, 1)], kept);
    Ok(())
}

#[test]
fn mismatched_bulk_step_leaves_both_kinematic_positions() -> Result<(), Physics2DError> {
    let mut first = engine()?;
    init(&mut first)?;
    add(&mut first, 0, 0.0, 0.0, 2)?;
    add(&mut first, 1, 4.0, 6.0, 2)?;
    assert_eq!(
        first.physics_bulk_step_kinematics(&[0, 1], &[10.0, 0.0], &[0.0], 1.0),
        Err(Physics2DError::BufferLengthMismatch {
            buffer: "vy",
            expected: 2,
            actual: 1,
        })
    );
    assert_eq!(
        first.physics_bulk_step_kinematics(&[0, 1], &[10.0], &[0.0, 0.0], 1.0),
        Err(Physics2DError::BufferLengthMismatch {
            buffer: "vx",
            expected: 2,
            actual: 1,
        })
    );
    first.physics_step(1.0 / 60.0)?;
    assert_eq!(pose::of(&mut first, 0)?, vec![0.0, 0.0, 0.0]);
    assert_eq!(pose::of(&mut first, 1)?, vec![4.0, 6.0, 0.0]);

    let mut second = engine()?;
    init(&mut second)?;
    add(&mut second, 0, 3.0, 5.0, 2)?;
    add(&mut second, 1, 8.0, 1.0, 2)?;
    assert_eq!(
        second.physics_bulk_step_kinematics(&[0, 1], &[10.0, 0.0], &[0.0], 1.0),
        Err(Physics2DError::BufferLengthMismatch {
            buffer: "vy",
            expected: 2,
            actual: 1,
        })
    );
    second.physics_step(1.0 / 60.0)?;
    assert_eq!(pose::of(&mut second, 0)?, vec![3.0, 5.0, 0.0]);
    assert_eq!(pose::of(&mut second, 1)?, vec![8.0, 1.0, 0.0]);

    let mut fixed = engine()?;
    init(&mut fixed)?;
    add(&mut fixed, 0, 1.0, 2.0, 0)?;
    assert_eq!(
        fixed.physics_bulk_step_kinematics(&[0], &[1.0, 2.0], &[], 1.0),
        Err(Physics2DError::BufferLengthMismatch {
            buffer: "vx",
            expected: 1,
            actual: 2,
        })
    );
    fixed.physics_step(1.0 / 60.0)?;
    assert_eq!(pose::of(&mut fixed, 0)?, vec![1.0, 2.0, 0.0]);
    Ok(())
}

#[test]
fn bulk_step_without_a_world_is_not_a_zero_success() -> Result<(), Physics2DError> {
    let mut engine = engine()?;
    assert_eq!(
        engine.physics_bulk_step_kinematics(&[0], &[1.0], &[1.0], 1.0),
        Err(Physics2DError::WorldNotInitialized)
    );
    assert_eq!(
        engine.physics_bulk_step_kinematics(&[0, 1], &[1.0], &[1.0], 1.0),
        Err(Physics2DError::WorldNotInitialized)
    );
    Ok(())
}

#[test]
fn bulk_step_counts_only_the_kinematic_among_mixed_kinds() -> Result<(), Physics2DError> {
    let mut engine = engine()?;
    init(&mut engine)?;
    add(&mut engine, 0, 1.0, 2.0, 0)?;
    add(&mut engine, 1, 3.0, 4.0, 1)?;
    add(&mut engine, 2, 5.0, 6.0, 2)?;
    assert_eq!(
        engine.physics_bulk_step_kinematics(
            &[0, 1, 2],
            &[9.0, 9.0, 3.0],
            &[9.0, 9.0, -2.0],
            1.0,
        )?,
        1
    );
    Ok(())
}

#[test]
fn kinematic_moves_by_velocity_times_dt_while_fixed_and_dynamic_stay() -> Result<(), Physics2DError>
{
    let mut engine = engine()?;
    init(&mut engine)?;
    add(&mut engine, 0, 1.0, 2.0, 0)?;
    add(&mut engine, 1, 3.0, 4.0, 1)?;
    add(&mut engine, 2, 5.0, 6.0, 2)?;
    let updated = engine.physics_bulk_step_kinematics(
        &[0, 1, 2],
        &[9.0, 9.0, 3.0],
        &[9.0, 9.0, -2.0],
        1.0,
    )?;
    assert_eq!(updated, 1);
    engine.physics_step(1.0 / 60.0)?;
    assert_eq!(pose::of(&mut engine, 0)?, vec![1.0, 2.0, 0.0]);
    assert_eq!(pose::of(&mut engine, 1)?, vec![3.0, 4.0, 0.0]);
    assert_eq!(pose::of(&mut engine, 2)?, vec![8.0, 4.0, 0.0]);
    let again = engine.physics_bulk_step_kinematics(
        &[0, 1, 2],
        &[9.0, 9.0, 3.0],
        &[9.0, 9.0, -2.0],
        1.0,
    )?;
    assert_eq!(again, 1);
    engine.physics_step(1.0 / 60.0)?;
    assert_eq!(pose::of(&mut engine, 0)?, vec![1.0, 2.0, 0.0]);
    assert_eq!(pose::of(&mut engine, 1)?, vec![3.0, 4.0, 0.0]);
    assert_eq!(pose::of(&mut engine, 2)?, vec![11.0, 2.0, 0.0]);
    Ok(())
}

#[test]
fn bulk_step_over_only_fixed_and_dynamic_counts_zero() -> Result<(), Physics2DError> {
    let mut engine = engine()?;
    init(&mut engine)?;
    add(&mut engine, 0, 1.0, 2.0, 0)?;
    add(&mut engine, 1, 3.0, 4.0, 1)?;
    assert_eq!(
        engine.physics_bulk_step_kinematics(&[0, 1], &[8.0, 8.0], &[7.0, 7.0], 1.0)?,
        0
    );
    engine.physics_step(1.0 / 60.0)?;
    assert_eq!(pose::of(&mut engine, 0)?, vec![1.0, 2.0, 0.0]);
    assert_eq!(pose::of(&mut engine, 1)?, vec![3.0, 4.0, 0.0]);
    Ok(())
}

#[test]
fn two_engines_count_the_same_slot_by_their_own_body_kind() -> Result<(), Physics2DError> {
    let mut kinematic = engine()?;
    init(&mut kinematic)?;
    add(&mut kinematic, 4, 0.0, 0.0, 2)?;
    let mut fixed = engine()?;
    init(&mut fixed)?;
    add(&mut fixed, 4, 1.0, 2.0, 0)?;
    assert_eq!(
        kinematic.physics_bulk_step_kinematics(&[4], &[3.0], &[0.0], 1.0)?,
        1
    );
    assert_eq!(
        fixed.physics_bulk_step_kinematics(&[4], &[3.0], &[0.0], 1.0)?,
        0
    );
    kinematic.physics_step(1.0 / 60.0)?;
    fixed.physics_step(1.0 / 60.0)?;
    assert_eq!(pose::of(&mut kinematic, 4)?, vec![3.0, 0.0, 0.0]);
    assert_eq!(pose::of(&mut fixed, 4)?, vec![1.0, 2.0, 0.0]);
    Ok(())
}

#[test]
fn sync_from_rapier_mismatch_is_not_an_empty_read() -> Result<(), CoreError> {
    let mut engine = Engine::new(8)?;
    let type_id = engine.register_component(&[0])?;
    let id = engine.create_entity()?;
    assert_eq!(
        engine.add_component(id.index(), id.generation(), type_id, &[1, 2, 3, 4]),
        Ok(true)
    );
    let before = engine.get_component_raw(id.index(), id.generation(), type_id);
    let mut slots = [7u32];
    let mut gens = [7u32, 9];
    let mut buf = [9u8; 8];
    assert_eq!(
        engine.physics2d_bulk_sync_from_rapier(type_id, &mut slots, &mut gens, &mut buf),
        Err(CoreError::BufferLengthMismatch {
            buffer: "gens",
            expected: 1,
            actual: 2,
        })
    );
    assert_eq!(slots, [7]);
    assert_eq!(gens, [7, 9]);
    assert_eq!(buf, [9; 8]);
    assert_eq!(
        engine.get_component_raw(id.index(), id.generation(), type_id),
        before
    );

    let mut read_slots = [7u32];
    let mut read_gens = [7u32];
    let mut read_buf = [9u8; 8];
    assert_eq!(
        engine.physics2d_bulk_sync_from_rapier(
            type_id,
            &mut read_slots,
            &mut read_gens,
            &mut read_buf
        ),
        Ok(vec![1, 4])
    );
    assert_eq!(&read_buf[..4], &[1, 2, 3, 4]);

    let mut other = Engine::new(8)?;
    let other_type = other.register_component(&[0])?;
    let other_id = other.create_entity()?;
    assert_eq!(
        other.add_component(
            other_id.index(),
            other_id.generation(),
            other_type,
            &[5, 6, 7, 8]
        ),
        Ok(true)
    );
    let mut other_slots = [3u32];
    let mut other_gens = [3u32, 4];
    let mut other_buf = [1u8; 8];
    assert_eq!(
        other.physics2d_bulk_sync_from_rapier(
            other_type,
            &mut other_slots,
            &mut other_gens,
            &mut other_buf,
        ),
        Err(CoreError::BufferLengthMismatch {
            buffer: "gens",
            expected: 1,
            actual: 2,
        })
    );
    assert_eq!(
        other.get_component_raw(other_id.index(), other_id.generation(), other_type),
        Ok(vec![5, 6, 7, 8])
    );
    Ok(())
}

#[test]
fn sync_to_rapier_mismatch_leaves_the_component() -> Result<(), CoreError> {
    let mut engine = Engine::new(8)?;
    let type_id = engine.register_component(&[0])?;
    let id = engine.create_entity()?;
    assert_eq!(
        engine.add_component(id.index(), id.generation(), type_id, &[1, 2, 3, 4]),
        Ok(true)
    );
    let before = engine.get_component_raw(id.index(), id.generation(), type_id);
    assert_eq!(
        engine.physics2d_bulk_sync_to_rapier(
            &[id.index()],
            &[id.generation(), 9],
            type_id,
            &[9, 9, 9, 9],
        ),
        Err(CoreError::BufferLengthMismatch {
            buffer: "gens",
            expected: 1,
            actual: 2,
        })
    );
    assert_eq!(
        engine.physics2d_bulk_sync_to_rapier(&[id.index()], &[id.generation()], type_id, &[9]),
        Err(CoreError::BufferLengthMismatch {
            buffer: "data",
            expected: 4,
            actual: 1,
        })
    );
    assert_eq!(
        engine.get_component_raw(id.index(), id.generation(), type_id),
        before
    );

    let mut other = Engine::new(8)?;
    let other_type = other.register_component(&[0])?;
    let other_id = other.create_entity()?;
    assert_eq!(
        other.add_component(
            other_id.index(),
            other_id.generation(),
            other_type,
            &[5, 6, 7, 8]
        ),
        Ok(true)
    );
    assert_eq!(
        other.physics2d_bulk_sync_to_rapier(
            &[other_id.index()],
            &[other_id.generation(), 3],
            other_type,
            &[1, 1, 1, 1],
        ),
        Err(CoreError::BufferLengthMismatch {
            buffer: "gens",
            expected: 1,
            actual: 2,
        })
    );
    assert_eq!(
        other.get_component_raw(other_id.index(), other_id.generation(), other_type),
        Ok(vec![5, 6, 7, 8])
    );
    Ok(())
}

#[test]
fn apply_impulse_mismatch_leaves_the_component() -> Result<(), CoreError> {
    let mut engine = Engine::new(8)?;
    let type_id = engine.register_component(&[0])?;
    let id = engine.create_entity()?;
    assert_eq!(
        engine.add_component(id.index(), id.generation(), type_id, &[1, 2, 3, 4]),
        Ok(true)
    );
    let before = engine.get_component_raw(id.index(), id.generation(), type_id);
    assert_eq!(
        engine.physics2d_bulk_apply_impulse(
            &[id.index()],
            &[id.generation(), 9],
            type_id,
            &[9, 9, 9, 9],
        ),
        Err(CoreError::BufferLengthMismatch {
            buffer: "gens",
            expected: 1,
            actual: 2,
        })
    );
    assert_eq!(
        engine.get_component_raw(id.index(), id.generation(), type_id),
        before
    );

    let mut other = Engine::new(8)?;
    let other_type = other.register_component(&[0])?;
    let other_id = other.create_entity()?;
    assert_eq!(
        other.add_component(
            other_id.index(),
            other_id.generation(),
            other_type,
            &[5, 6, 7, 8]
        ),
        Ok(true)
    );
    assert_eq!(
        other.physics2d_bulk_apply_impulse(
            &[other_id.index()],
            &[other_id.generation(), 3],
            other_type,
            &[1, 1, 1, 1],
        ),
        Err(CoreError::BufferLengthMismatch {
            buffer: "gens",
            expected: 1,
            actual: 2,
        })
    );
    assert_eq!(
        other.get_component_raw(other_id.index(), other_id.generation(), other_type),
        Ok(vec![5, 6, 7, 8])
    );
    Ok(())
}

#[test]
fn nan_path_is_refused() -> Result<(), Physics2DError> {
    refuse(f32::NAN, 0.0, 1.0, 0.0, PathRequestReject::NonFinite)?;
    refuse(0.0, f32::NAN, 1.0, 0.0, PathRequestReject::NonFinite)?;
    refuse(0.0, 0.0, f32::NAN, 0.0, PathRequestReject::NonFinite)?;
    refuse(0.0, 0.0, 1.0, f32::NAN, PathRequestReject::NonFinite)?;
    Ok(())
}

#[test]
fn infinite_path_is_refused() -> Result<(), Physics2DError> {
    refuse(f32::INFINITY, 0.0, 0.0, 0.0, PathRequestReject::NonFinite)?;
    refuse(
        f32::NEG_INFINITY,
        0.0,
        0.0,
        0.0,
        PathRequestReject::NonFinite,
    )?;
    refuse(0.0, 0.0, f32::INFINITY, 0.0, PathRequestReject::NonFinite)?;
    refuse(
        0.0,
        0.0,
        f32::NEG_INFINITY,
        0.0,
        PathRequestReject::NonFinite,
    )?;
    Ok(())
}

#[test]
fn coord_past_the_bound_is_refused() -> Result<(), Physics2DError> {
    refuse(
        16_777_216.0,
        0.0,
        16_777_216.0,
        0.0,
        PathRequestReject::CoordOutOfRange,
    )?;
    refuse(
        -16_777_216.0,
        0.0,
        0.0,
        0.0,
        PathRequestReject::CoordOutOfRange,
    )?;
    Ok(())
}

#[test]
fn coord_at_the_bound_is_accepted() -> Result<(), Physics2DError> {
    let mut engine = engine()?;
    assert_eq!(
        engine.path_find_2d(16_777_215.0, 0.0, 16_777_215.0, 0.0, None),
        Ok(1)
    );
    assert_eq!(node_at(&engine, 0), (16_777_215.0, 0.0));
    assert_eq!(
        engine.path_find_2d(-16_777_215.0, 0.0, -16_777_215.0, 0.0, None),
        Ok(1)
    );
    assert_eq!(node_at(&engine, 0), (-16_777_215.0, 0.0));
    Ok(())
}

#[test]
fn distance_past_the_bound_is_refused() -> Result<(), Physics2DError> {
    refuse(0.0, 0.0, 256.0, 0.0, PathRequestReject::DistanceOutOfRange)?;
    Ok(())
}

#[test]
fn distance_at_the_bound_is_accepted() -> Result<(), Physics2DError> {
    let mut engine = engine()?;
    assert_eq!(
        engine.path_find_2d(0.0, 0.0, 255.0, 0.0, None),
        Ok(MAX_PATH_NODES as u32)
    );
    assert_eq!(node_at(&engine, 0), (0.0, 0.0));
    assert_eq!(node_at(&engine, MAX_PATH_NODES - 1), (255.0, 0.0));
    Ok(())
}

#[test]
fn i32_scale_coordinate_is_refused() -> Result<(), Physics2DError> {
    refuse(
        2_147_483_648.0,
        0.0,
        2_147_483_648.0,
        0.0,
        PathRequestReject::CoordOutOfRange,
    )?;
    refuse(
        -2_147_483_648.0,
        0.0,
        0.0,
        0.0,
        PathRequestReject::CoordOutOfRange,
    )?;
    Ok(())
}

#[test]
fn path_find_2d_refuses_the_same_nan() -> Result<(), Physics2DError> {
    let mut first = engine()?;
    let mut second = engine()?;
    let count = first.path_find_2d(0.0, 0.0, 1.0, 0.0, None)?;
    assert_eq!(count, 2);
    let kept = [node_at(&first, 0), node_at(&first, 1)];
    assert_eq!(
        first.path_find_2d(f32::NAN, 0.0, 1.0, 0.0, None),
        Err(Physics2DError::InvalidPathRequest {
            reason: PathRequestReject::NonFinite,
        })
    );
    assert_eq!(
        second.path_find_2d(0.0, 0.0, 16_777_216.0, 0.0, None),
        Err(Physics2DError::InvalidPathRequest {
            reason: PathRequestReject::CoordOutOfRange,
        })
    );
    assert_eq!(
        first.path_find_2d(0.0, 0.0, 256.0, 0.0, None),
        Err(Physics2DError::InvalidPathRequest {
            reason: PathRequestReject::DistanceOutOfRange,
        })
    );
    assert_eq!([node_at(&first, 0), node_at(&first, 1)], kept);
    assert_eq!(first.path_find_2d(0.0, 0.0, 1.0, 0.0, None)?, 2);
    Ok(())
}

#[test]
fn cell_size_none_is_one_unit_per_cell() -> Result<(), Physics2DError> {
    let mut engine = engine()?;
    assert_eq!(engine.path_find_2d(0.0, 0.0, 5.0, 0.0, None), Ok(6));
    assert_eq!(node_at(&engine, 5), (5.0, 0.0));
    Ok(())
}

#[test]
fn cell_size_scales_the_nodes_and_the_bounds() -> Result<(), Physics2DError> {
    let mut engine = engine()?;
    assert_eq!(engine.path_find_2d(0.0, 0.0, 250.0, 0.0, Some(50.0)), Ok(6));
    assert_eq!(node_at(&engine, 5), (250.0, 0.0));
    assert_eq!(
        engine.path_find_2d(0.0, 0.0, 12_750.0, 0.0, Some(50.0)),
        Ok(MAX_PATH_NODES as u32)
    );
    assert_eq!(node_at(&engine, MAX_PATH_NODES - 1), (12_750.0, 0.0));
    assert_eq!(
        engine.path_find_2d(0.0, 0.0, 12_800.0, 0.0, Some(50.0)),
        Err(Physics2DError::InvalidPathRequest {
            reason: PathRequestReject::DistanceOutOfRange,
        })
    );
    Ok(())
}

#[test]
fn cell_size_refused_before_the_coordinates() -> Result<(), Physics2DError> {
    let mut engine = engine()?;
    assert_eq!(
        engine.path_find_2d(f32::NAN, 0.0, 1.0, 0.0, Some(0.0)),
        Err(Physics2DError::InvalidPathRequest {
            reason: PathRequestReject::InvalidCellSize,
        })
    );
    Ok(())
}

#[test]
fn refused_cell_size_does_not_write_the_buffer() -> Result<(), Physics2DError> {
    let rows = [0.0, -1.0, f32::NAN, f32::INFINITY, f32::NEG_INFINITY];
    let mut outcomes = Vec::new();
    for cell_size in rows {
        let mut engine = engine()?;
        assert_eq!(engine.path_find_2d(7.0, 0.0, 8.0, 0.0, None), Ok(2));
        let result = engine.path_find_2d(0.0, 0.0, 0.0, 0.0, Some(cell_size));
        outcomes.push(([node_at(&engine, 0), node_at(&engine, 1)], result));
    }
    assert_eq!(
        outcomes,
        rows.map(|_| (
            [(7.0, 0.0), (8.0, 0.0)],
            Err(Physics2DError::InvalidPathRequest {
                reason: PathRequestReject::InvalidCellSize,
            })
        ))
    );
    Ok(())
}

#[test]
fn two_engines_keep_their_own_path_after_different_cell_sizes() -> Result<(), Physics2DError> {
    let mut first = engine()?;
    let mut second = engine()?;
    assert_eq!(first.path_find_2d(0.0, 0.0, 100.0, 0.0, Some(50.0)), Ok(3));
    assert_eq!(second.path_find_2d(0.0, 0.0, 2.0, 0.0, Some(1.0)), Ok(3));
    let first_nodes = [node_at(&first, 0), node_at(&first, 1), node_at(&first, 2)];
    let second_nodes = [
        node_at(&second, 0),
        node_at(&second, 1),
        node_at(&second, 2),
    ];
    assert_eq!(first_nodes, [(0.0, 0.0), (50.0, 0.0), (100.0, 0.0)]);
    assert_eq!(second_nodes, [(0.0, 0.0), (1.0, 0.0), (2.0, 0.0)]);
    Ok(())
}

#[test]
fn a_node_that_overflows_f32_is_refused_before_the_write() -> Result<(), Physics2DError> {
    // At cell size 2e38, 2.9e38 is cell 1 (node 2e38, fits) and 3.3e38 is cell 2 (node 4e38,
    // past f32::MAX).
    let mut engine = engine()?;
    assert_eq!(
        engine.path_find_2d(2.9e38, 0.0, 2.9e38, 0.0, Some(2.0e38)),
        Ok(1)
    );
    assert_eq!(node_at(&engine, 0), (2.0e38, 0.0));
    // At cell size f32::MAX, f32::MAX is cell 1: its node is exactly f32::MAX, the last that fits.
    assert_eq!(
        engine.path_find_2d(f32::MAX, 0.0, f32::MAX, 0.0, Some(f32::MAX)),
        Ok(1)
    );
    assert_eq!(node_at(&engine, 0), (f32::MAX, 0.0));
    // Each refusal puts exactly one end coordinate past f32: start.x, goal.x, start.y, goal.y.
    let over = PathRequestReject::CoordOutOfRange;
    refuse_at((3.3e38, 0.0), (0.0, 0.0), 2.0e38, over)?;
    refuse_at((0.0, 0.0), (-3.3e38, 0.0), 2.0e38, over)?;
    refuse_at((0.0, 3.3e38), (0.0, 0.0), 2.0e38, over)?;
    refuse_at((0.0, 0.0), (0.0, -3.3e38), 2.0e38, over)?;
    Ok(())
}

#[test]
fn a_cell_size_so_small_that_the_quotient_overflows_is_refused_as_a_coordinate(
) -> Result<(), Physics2DError> {
    let over = PathRequestReject::CoordOutOfRange;
    // 1 / 1e-30 is 1e30 cells; 1 / 1e-45 (a subnormal) is infinite.
    refuse_at((1.0, 0.0), (1.0, 0.0), 1.0e-30, over)?;
    refuse_at((0.0, 0.0), (0.0, -1.0), 1.0e-45, over)?;
    let mut engine = engine()?;
    assert_eq!(
        engine.path_find_2d(0.0, 0.0, 0.0, 0.0, Some(1.0e-30)),
        Ok(1)
    );
    Ok(())
}
