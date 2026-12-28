//! Observable physics2d export behaviour through `Engine`.
//!
//! Native only. `verify-red` runs this target without `--features physics2d`,
//! so the file is empty in that run.

#![cfg(feature = "physics2d")]
#![allow(
    clippy::bool_assert_comparison,
    reason = "diff hygiene rejects a new assert! line"
)]

use gwen_core::bindings::Engine;
use gwen_core::physics2d::{Physics2DError, PhysicsCollisionEvent};

#[path = "support/pose.rs"]
mod pose;
#[path = "support/velocity.rs"]
mod velocity;

fn engine() -> Result<Engine, Physics2DError> {
    Engine::new(8).map_err(Physics2DError::Core)
}

fn code<T>(result: Result<T, Physics2DError>) -> &'static str {
    match result {
        Ok(_) => "OK",
        Err(err) => err.code(),
    }
}

fn init(engine: &mut Engine) -> Result<(), Physics2DError> {
    engine.physics_init(0.0, -9.81, 8, None)
}

fn add(engine: &mut Engine, slot: u32, x: f32, y: f32, kind: u8) -> Result<u32, Physics2DError> {
    let (x, y) = (Some(x), Some(y));
    engine.physics_add_rigid_body(slot, x, y, kind, 1.0, 1.0, 0.0, 0.0, 0.0, 0.0, None, None)
}

#[test]
fn second_add_rigid_body_keeps_the_first_translation() -> Result<(), Physics2DError> {
    let mut engine = engine()?;
    init(&mut engine)?;
    let _first = add(&mut engine, 1, 3.0, 4.0, 0)?;
    let second = add(&mut engine, 1, 9.0, 9.0, 1);
    assert_eq!(code(second), "PHYSICS2D:BODY_ALREADY_EXISTS");
    assert_eq!(pose::of(&mut engine, 1)?, vec![3.0, 4.0, 0.0]);
    Ok(())
}

#[test]
fn unknown_body_kind_inserts_no_body() -> Result<(), Physics2DError> {
    let mut engine = engine()?;
    init(&mut engine)?;
    let refused = add(&mut engine, 1, 1.0, 2.0, 9);
    assert_eq!(code(refused), "PHYSICS2D:INVALID_BODY_KIND");
    assert_eq!(pose::of(&mut engine, 1)?, Vec::<f32>::new());
    Ok(())
}

#[test]
fn kind_one_inserts_a_body_at_the_requested_position() -> Result<(), Physics2DError> {
    let mut engine = engine()?;
    init(&mut engine)?;
    let _handle = add(&mut engine, 1, 1.0, 2.0, 1)?;
    assert_eq!(pose::of(&mut engine, 1)?, vec![1.0, 2.0, 0.0]);
    Ok(())
}

#[test]
fn second_tilemap_load_keeps_the_first_origin() -> Result<(), Physics2DError> {
    let mut engine = engine()?;
    init(&mut engine)?;
    let pseudo = 7_u32 | 0x8000_0000;
    let _first = engine.physics_load_tilemap_chunk_body(7, pseudo, 1.0, 2.0)?;
    let second = engine.physics_load_tilemap_chunk_body(7, pseudo, 8.0, 9.0);
    assert_eq!(code(second), "PHYSICS2D:TILEMAP_CHUNK_ALREADY_LOADED");
    assert_eq!(pose::of(&mut engine, pseudo)?, vec![1.0, 2.0, 0.0]);
    Ok(())
}

#[test]
fn add_without_a_world_returns_not_initialized() -> Result<(), Physics2DError> {
    let mut engine = engine()?;
    let refused = add(&mut engine, 1, 3.0, 4.0, 0);
    assert_eq!(code(refused), "PHYSICS2D:NOT_INITIALIZED");
    init(&mut engine)?;
    assert_eq!(pose::of(&mut engine, 1)?, Vec::<f32>::new());
    Ok(())
}

#[test]
fn step_and_quality_without_a_world_return_not_initialized() -> Result<(), Physics2DError> {
    let mut engine = engine()?;
    assert_eq!(
        code(engine.physics_step(0.016)),
        "PHYSICS2D:NOT_INITIALIZED"
    );
    assert_eq!(
        code(engine.physics_set_quality(0)),
        "PHYSICS2D:NOT_INITIALIZED"
    );
    init(&mut engine)?;
    assert_eq!(pose::of(&mut engine, 1)?, Vec::<f32>::new());
    Ok(())
}

#[test]
fn set_linear_velocity_on_a_missing_slot_returns_body_not_found() -> Result<(), Physics2DError> {
    let mut engine = engine()?;
    init(&mut engine)?;
    let refused = engine.physics_set_linear_velocity(4, 1.0, 2.0);
    assert_eq!(code(refused), "PHYSICS2D:BODY_NOT_FOUND");
    assert_eq!(pose::of(&mut engine, 4)?, Vec::<f32>::new());
    Ok(())
}

#[test]
fn set_linear_velocity_returns_one_and_the_velocity() -> Result<(), Physics2DError> {
    let mut engine = engine()?;
    engine.physics_init(0.0, 0.0, 8, None)?;
    let _handle = add(&mut engine, 1, 0.0, 0.0, 1)?;
    assert_eq!(engine.physics_set_linear_velocity(1, 3.0, 4.0)?, 1);
    assert_eq!(velocity::of(&mut engine, 1)?, vec![3.0, 4.0]);
    Ok(())
}

#[test]
fn missing_slot_get_position_and_velocity_are_empty() -> Result<(), Physics2DError> {
    let mut engine = engine()?;
    init(&mut engine)?;
    assert_eq!(pose::of(&mut engine, 3)?, Vec::<f32>::new());
    assert_eq!(velocity::of(&mut engine, 3)?, Vec::<f32>::new());
    Ok(())
}

#[test]
fn get_position_without_a_world_returns_not_initialized() -> Result<(), Physics2DError> {
    let mut engine = engine()?;
    assert_eq!(code(pose::of(&mut engine, 1)), "PHYSICS2D:NOT_INITIALIZED");
    assert_eq!(
        code(velocity::of(&mut engine, 1)),
        "PHYSICS2D:NOT_INITIALIZED"
    );
    Ok(())
}

#[test]
fn collider_on_an_unknown_handle_returns_stale_body_handle() -> Result<(), Physics2DError> {
    let mut engine = engine()?;
    engine.physics_init(0.0, 0.0, 8, None)?;
    let _handle = add(&mut engine, 1, 0.0, 0.0, 0)?;
    let box_refused = engine.physics_add_box_collider(
        999,
        0.5,
        0.5,
        0.0,
        0.5,
        0,
        Some(1.0),
        0xFFFF,
        0xFFFF,
        None,
        None,
        None,
        None,
    );
    let ball_refused = engine.physics_add_ball_collider(
        998,
        0.5,
        0.0,
        0.5,
        0,
        Some(1.0),
        0xFFFF,
        0xFFFF,
        None,
        None,
        None,
    );
    assert_eq!(code(box_refused), "PHYSICS2D:STALE_BODY_HANDLE");
    assert_eq!(code(ball_refused), "PHYSICS2D:STALE_BODY_HANDLE");
    engine.physics_step(1.0 / 60.0)?;
    assert_eq!(
        engine.physics_query_radius(0.0, 0.0, 1.0, 0xFFFF, 0xFFFF)?,
        Vec::<u32>::new()
    );
    assert_eq!(pose::of(&mut engine, 1)?, vec![0.0, 0.0, 0.0]);
    Ok(())
}

#[test]
fn unload_of_an_unknown_chunk_returns_not_loaded() -> Result<(), Physics2DError> {
    let mut engine = engine()?;
    init(&mut engine)?;
    let pseudo = 7_u32 | 0x8000_0000;
    let _handle = engine.physics_load_tilemap_chunk_body(7, pseudo, 1.0, 2.0)?;
    assert_eq!(
        code(engine.physics_unload_tilemap_chunk_body(8)),
        "PHYSICS2D:TILEMAP_CHUNK_NOT_LOADED"
    );
    assert_eq!(pose::of(&mut engine, pseudo)?, vec![1.0, 2.0, 0.0]);
    engine.physics_unload_tilemap_chunk_body(7)?;
    assert_eq!(pose::of(&mut engine, pseudo)?, Vec::<f32>::new());
    assert_eq!(
        code(engine.physics_unload_tilemap_chunk_body(7)),
        "PHYSICS2D:TILEMAP_CHUNK_NOT_LOADED"
    );
    Ok(())
}

#[test]
fn remove_of_a_missing_slot_leaves_the_other_body() -> Result<(), Physics2DError> {
    let mut engine = engine()?;
    init(&mut engine)?;
    let _handle = add(&mut engine, 1, 3.0, 4.0, 0)?;
    assert_eq!(
        code(engine.physics_remove_rigid_body(2)),
        "PHYSICS2D:BODY_NOT_FOUND"
    );
    assert_eq!(pose::of(&mut engine, 1)?, vec![3.0, 4.0, 0.0]);
    Ok(())
}

#[test]
fn apply_impulse_on_a_missing_slot_leaves_the_other_velocity() -> Result<(), Physics2DError> {
    let mut engine = engine()?;
    engine.physics_init(0.0, 0.0, 8, None)?;
    let _handle = add(&mut engine, 1, 0.0, 0.0, 1)?;
    assert_eq!(engine.physics_set_linear_velocity(1, 5.0, 0.0)?, 1);
    assert_eq!(
        code(engine.physics_apply_impulse(2, 9.0, 9.0)),
        "PHYSICS2D:BODY_NOT_FOUND"
    );
    assert_eq!(velocity::of(&mut engine, 1)?, vec![5.0, 0.0]);
    Ok(())
}

#[test]
fn set_linear_damping_on_a_missing_slot_leaves_the_velocity() -> Result<(), Physics2DError> {
    let mut engine = engine()?;
    engine.physics_init(0.0, 0.0, 8, None)?;
    let _handle = add(&mut engine, 1, 0.0, 0.0, 1)?;
    assert_eq!(engine.physics_set_linear_velocity(1, 5.0, 0.0)?, 1);
    assert_eq!(
        code(engine.physics_set_linear_damping(2, 100.0)),
        "PHYSICS2D:BODY_NOT_FOUND"
    );
    engine.physics_step(0.1)?;
    let velocity = velocity::of(&mut engine, 1)?;
    assert_eq!(velocity, vec![5.0, 0.0]);
    Ok(())
}

#[test]
fn set_kinematic_position_on_a_missing_slot_leaves_the_other_body() -> Result<(), Physics2DError> {
    let mut engine = engine()?;
    init(&mut engine)?;
    let _handle = add(&mut engine, 1, 1.0, 2.0, 2)?;
    assert_eq!(
        code(engine.physics_set_kinematic_position(2, 9.0, 9.0, 0.0)),
        "PHYSICS2D:BODY_NOT_FOUND"
    );
    assert_eq!(pose::of(&mut engine, 1)?, vec![1.0, 2.0, 0.0]);
    assert_eq!(engine.physics_set_kinematic_position(1, 6.0, 7.0, 0.0)?, 1);
    Ok(())
}

#[test]
fn fixed_rotation_without_a_world_is_not_initialized() -> Result<(), Physics2DError> {
    let mut engine = engine()?;
    assert_eq!(
        code(engine.physics_set_fixed_rotation(1, true)),
        "PHYSICS2D:NOT_INITIALIZED"
    );
    Ok(())
}

#[test]
fn fixed_rotation_of_an_unknown_slot_is_body_not_found() -> Result<(), Physics2DError> {
    let mut engine = engine()?;
    init(&mut engine)?;
    let _handle = add(&mut engine, 1, 0.0, 0.0, 1)?;
    assert_eq!(
        code(engine.physics_set_fixed_rotation(9, true)),
        "PHYSICS2D:BODY_NOT_FOUND"
    );
    assert_eq!(pose::of(&mut engine, 1)?, vec![0.0, 0.0, 0.0]);
    Ok(())
}

#[test]
fn queries_without_a_world_return_not_initialized() -> Result<(), Physics2DError> {
    let engine = engine()?;
    assert_eq!(
        code(engine.physics_query_radius(0.0, 0.0, 1.0, 1, 1)),
        "PHYSICS2D:NOT_INITIALIZED"
    );
    assert_eq!(
        code(engine.physics_query_rect(0.0, 0.0, 1.0, 1.0, 1, 1)),
        "PHYSICS2D:NOT_INITIALIZED"
    );
    assert_eq!(
        code(engine.physics_point_query(0.0, 0.0, 1, 1)),
        "PHYSICS2D:NOT_INITIALIZED"
    );
    Ok(())
}

#[test]
fn query_with_a_world_and_no_hit_is_empty() -> Result<(), Physics2DError> {
    let mut engine = engine()?;
    init(&mut engine)?;
    assert_eq!(
        engine.physics_query_radius(0.0, 0.0, 1.0, 1, 1)?,
        Vec::<u32>::new()
    );
    Ok(())
}

// ─── Ray cast ────────────────────────────────────────────────────────────────

/// Every membership bit, and no body to skip.
const EVERY: u32 = u32::MAX;
const NOBODY: u32 = u32::MAX;
const EXTENT: f32 = 1.0e7;
const ORIGIN: (f32, f32) = (0.0, 0.0);
const EAST: (f32, f32) = (1.0, 0.0);

/// A world with no gravity.
fn still() -> Result<Engine, Physics2DError> {
    let mut engine = engine()?;
    engine.physics_init(0.0, 0.0, 8, None)?;
    Ok(engine)
}

fn boxed(engine: &mut Engine, handle: u32, half: (f32, f32)) -> Result<(), Physics2DError> {
    engine.physics_add_box_collider(
        handle,
        half.0,
        half.1,
        0.0,
        0.5,
        0,
        Some(1.0),
        EVERY,
        EVERY,
        None,
        None,
        None,
        None,
    )
}

/// A fixed body in `slot` with a box collider of half extents `half`.
fn block(
    engine: &mut Engine,
    slot: u32,
    at: (f32, f32),
    half: (f32, f32),
) -> Result<(), Physics2DError> {
    let handle = add(engine, slot, at.0, at.1, 0)?;
    boxed(engine, handle, half)
}

/// A ball collider of radius 0.5 with these groups, `offset` along x from its body.
fn ball(
    engine: &mut Engine,
    handle: u32,
    groups: (u32, u32),
    id: u32,
    offset: f32,
    sensor: u32,
) -> Result<(), Physics2DError> {
    let (member, filter, offset) = (groups.0, groups.1, Some(offset));
    engine.physics_add_ball_collider(
        handle,
        0.5,
        0.0,
        0.5,
        sensor,
        Some(1.0),
        member,
        filter,
        Some(id),
        offset,
        None,
    )
}

/// The 7 words of an answer: none for a miss.
fn words(answer: Result<*const u32, Physics2DError>) -> Result<Vec<u32>, Physics2DError> {
    let ptr = answer?;
    if ptr.is_null() {
        return Ok(Vec::new());
    }
    // SAFETY: a non-null answer is the query buffer of a live engine, 7 words.
    Ok(unsafe { std::slice::from_raw_parts(ptr, 7) }.to_vec())
}

/// Writes `bits` in the query words, from word 0 on, as JavaScript does.
fn fill(engine: &mut Engine, bits: &[u32]) {
    let words = engine.physics_get_query_buffer_ptr();
    // SAFETY: the query buffer of a live engine is 17 words, and no reference to it is held.
    let words = unsafe { std::slice::from_raw_parts_mut(words, 17) };
    words[..bits.len()].copy_from_slice(bits);
}

fn write(engine: &mut Engine, numbers: &[f32]) {
    let bits: Vec<u32> = numbers.iter().map(|number| number.to_bits()).collect();
    fill(engine, &bits);
}

/// `physics_cast_ray` after `x`, `y`, `dx`, `dy` and `max_dist` are written.
fn cast_ray(
    engine: &mut Engine,
    numbers: [f32; 5],
    groups: u32,
    ignore: u32,
    solid: bool,
) -> Result<*const u32, Physics2DError> {
    write(engine, &numbers);
    engine.physics_cast_ray(groups, ignore, solid)
}

/// `physics_cast_shape` after `a`, `b`, `x`, `y`, `angle`, `dx`, `dy` and `max_dist` are written.
fn cast_shape(
    engine: &mut Engine,
    kind: u32,
    numbers: [f32; 8],
    groups: u32,
    ignore: u32,
) -> Result<*const u32, Physics2DError> {
    write(engine, &numbers);
    engine.physics_cast_shape(kind, groups, ignore)
}

/// `physics_overlap_shape` after `a`, `b`, `x`, `y` and `angle` are written.
fn overlap_shape(
    engine: &mut Engine,
    kind: u32,
    numbers: [f32; 5],
    groups: u32,
    ignore: u32,
) -> Result<*const u32, Physics2DError> {
    write(engine, &numbers);
    engine.physics_overlap_shape(kind, groups, ignore)
}

/// A solid ray that sees every collider.
fn ray(
    engine: &mut Engine,
    from: (f32, f32),
    dir: (f32, f32),
    max: f32,
) -> Result<Vec<u32>, Physics2DError> {
    words(cast_ray(
        engine,
        [from.0, from.1, dir.0, dir.1, max],
        EVERY,
        NOBODY,
        true,
    ))
}

fn distance(hit: &[u32]) -> f32 {
    hit.get(2).map_or(f32::NAN, |&bits| f32::from_bits(bits))
}

/// The hit is of `slot` and `id`, and its distance, normal and point are `expected` within 1e-3.
fn check(hit: &[u32], slot: u32, id: u32, expected: [f32; 5], what: &str) {
    assert_eq!(hit.len(), 7, "{what}: a hit is 7 words");
    assert_eq!((hit[0], hit[1]), (slot, id), "{what}: slot and collider id");
    let got: Vec<f32> = hit[2..].iter().map(|&bits| f32::from_bits(bits)).collect();
    let near = got
        .iter()
        .zip(expected)
        .all(|(got, expected)| (got - expected).abs() < 1e-3);
    assert_eq!(
        near, true,
        "{what}: distance, normal, point {got:?}, expected {expected:?}"
    );
}

#[test]
fn casts_hit_turned_wall() -> Result<(), Physics2DError> {
    let mut engine = still()?;
    let angle = 0.4_f32;
    let wall = add(&mut engine, 1, 5.0, 1.0, 2)?;
    engine.physics_add_box_collider(
        wall,
        0.5,
        4.0,
        0.0,
        0.5,
        0,
        Some(1.0),
        EVERY,
        EVERY,
        Some(7),
        Some(1.0),
        None,
        None,
    )?;
    // A body behind the origin, one behind the wall, and a tilemap chunk below.
    block(&mut engine, 2, (-3.0, 0.0), (0.5, 0.5))?;
    block(&mut engine, 3, (10.0, 0.0), (0.5, 0.5))?;
    let pseudo = 7_u32 | 0x8000_0000;
    let chunk = engine.physics_load_tilemap_chunk_body(7, pseudo, 0.0, -6.0)?;
    boxed(&mut engine, chunk, (0.5, 0.5))?;
    engine.physics_set_kinematic_position(1, 5.0, 1.0, angle)?;
    engine.physics_step(0.1)?;
    engine.physics_step(0.1)?;

    // The face of the wall that looks back at the origin: its normal, then where the ray meets
    // it, from the centre of the wall.
    let normal = (-angle.cos(), -angle.sin());
    let centre = (5.0 + angle.cos(), 1.0 + angle.sin());
    let along = (0.5 + centre.0 * normal.0 + centre.1 * normal.1) / normal.0;
    let hit = ray(&mut engine, ORIGIN, EAST, 100.0)?;
    check(&hit, 1, 7, [along, normal.0, normal.1, along, 0.0], "wall");

    let hit = ray(&mut engine, ORIGIN, (0.0, -1.0), 100.0)?;
    check(&hit, pseudo, u32::MAX, [5.5, 0.0, 1.0, 0.0, -5.5], "chunk");
    Ok(())
}

#[test]
fn casts_are_mirrored() -> Result<(), Physics2DError> {
    let mut engine = still()?;
    let sides = [(1.0_f32, 0.0_f32), (-1.0, 0.0), (0.0, 1.0), (0.0, -1.0)];
    for (slot, side) in (1..).zip(sides) {
        block(&mut engine, slot, (4.0 * side.0, 4.0 * side.1), (0.5, 0.5))?;
    }
    engine.physics_step(0.1)?;
    for (slot, (dx, dy)) in (1..).zip(sides) {
        let hit = ray(&mut engine, ORIGIN, (dx, dy), 10.0)?;
        let expected = [3.5, -dx, -dy, 3.5 * dx, 3.5 * dy];
        check(&hit, slot, u32::MAX, expected, "side");
    }
    Ok(())
}

#[test]
fn cast_filters() -> Result<(), Physics2DError> {
    let mut engine = still()?;
    let near = add(&mut engine, 1, 3.0, 0.0, 0)?;
    // Filter 0: only the membership of a collider is read.
    ball(&mut engine, near, (1, 0), 1, 0.0, 0)?;
    ball(&mut engine, near, (1, 0), 2, 0.5, 0)?;
    let far = add(&mut engine, 2, 6.0, 0.0, 0)?;
    ball(&mut engine, far, (2, EVERY), 3, 0.0, 0)?;
    engine.physics_step(0.1)?;

    let cases = [
        (EVERY, NOBODY, Some(1)),
        (1, NOBODY, Some(1)),
        (2, NOBODY, Some(2)),
        (0, NOBODY, None),
        (EVERY, 1, Some(2)),
        (EVERY, 9, Some(1)),
    ];
    for (groups, ignore, slot) in cases {
        let answer = cast_ray(
            &mut engine,
            [0.0, 0.0, 1.0, 0.0, 20.0],
            groups,
            ignore,
            true,
        );
        let hit = words(answer)?.first().copied();
        assert_eq!(hit, slot, "groups {groups}, ignore {ignore}");
    }

    // A tilemap chunk may sit at slot `u32::MAX`: ignoring `u32::MAX` still skips nothing.
    let chunk = engine.physics_load_tilemap_chunk_body(9, u32::MAX, 1.0, 0.0)?;
    boxed(&mut engine, chunk, (0.2, 0.2))?;
    engine.physics_step(0.1)?;
    let hit = ray(&mut engine, ORIGIN, EAST, 20.0)?;
    assert_eq!(hit.first().copied(), Some(u32::MAX));
    Ok(())
}

#[test]
fn inside_follows_solid() -> Result<(), Physics2DError> {
    let mut engine = still()?;
    block(&mut engine, 1, (0.0, 0.0), (1.0, 1.0))?;
    let round = add(&mut engine, 2, 10.0, 0.0, 0)?;
    engine.physics_add_ball_collider(
        round,
        1.0,
        0.0,
        0.5,
        0,
        Some(1.0),
        EVERY,
        EVERY,
        None,
        None,
        None,
    )?;
    let pill = add(&mut engine, 3, 20.0, 0.0, 0)?;
    engine.physics_add_capsule_collider(
        pill,
        0.5,
        0.5,
        0.0,
        0.5,
        0,
        Some(1.0),
        EVERY,
        EVERY,
        None,
        None,
        None,
        None,
    )?;
    engine.physics_step(0.1)?;

    // The start, and the distance to the far side along +x.
    let cases = [
        (1, (0.0, 0.0), 1.0),
        (1, (0.5, 0.25), 0.5),
        (2, (10.0, 0.0), 1.0),
        (3, (20.0, 0.0), 0.5),
    ];
    for (slot, (x, y), out) in cases {
        for max in [0.0, 5.0] {
            let hit = ray(&mut engine, (x, y), EAST, max)?;
            check(&hit, slot, u32::MAX, [0.0, 0.0, 0.0, x, y], "solid");
        }
        let answer = cast_ray(&mut engine, [x, y, 1.0, 0.0, 5.0], EVERY, NOBODY, false);
        let far = [out, 1.0, 0.0, x + out, y];
        check(&words(answer)?, slot, u32::MAX, far, "hollow");
    }

    // In contact with the left side of each shape, looking away from it.
    for (slot, edge) in [(1, -1.0_f32), (2, 9.0), (3, 19.5)] {
        let hit = ray(&mut engine, (edge, 0.0), (-1.0, 0.0), 0.0)?;
        check(&hit, slot, u32::MAX, [0.0, 0.0, 0.0, edge, 0.0], "contact");
    }

    // From outside, a hollow ray keeps the normal of the side it enters.
    let answer = cast_ray(
        &mut engine,
        [-5.0, 0.0, 1.0, 0.0, 9.0],
        EVERY,
        NOBODY,
        false,
    );
    let entry = [4.0, -1.0, 0.0, -1.0, 0.0];
    check(&words(answer)?, 1, u32::MAX, entry, "entry");

    // Across a ball: from the point a first ray hit, which rounding puts just outside it.
    let mut engine = still()?;
    let round = add(&mut engine, 4, 5.0, 0.0, 0)?;
    engine.physics_add_ball_collider(
        round,
        0.69,
        0.0,
        0.5,
        0,
        Some(1.0),
        EVERY,
        EVERY,
        None,
        None,
        None,
    )?;
    engine.physics_step(0.1)?;
    let slope = (1.0, -0.06);
    let first = ray(&mut engine, ORIGIN, slope, 100.0)?;
    check(
        &first,
        4,
        u32::MAX,
        [4.3694, -0.925_497, -0.378_756, 4.3615, -0.2617],
        "near side",
    );
    let point = (f32::from_bits(first[5]), f32::from_bits(first[6]));
    let answer = cast_ray(
        &mut engine,
        [point.0, point.1, slope.0, slope.1, 5.0],
        EVERY,
        NOBODY,
        false,
    );
    let far = [1.2433, 0.873_304, -0.487_182, 5.6026, -0.3362];
    check(&words(answer)?, 4, u32::MAX, far, "far side");
    Ok(())
}

#[test]
fn a_miss_is_null() -> Result<(), Physics2DError> {
    let mut engine = still()?;
    let none = Vec::<u32>::new();
    engine.physics_step(0.1)?;
    assert_eq!(ray(&mut engine, ORIGIN, EAST, 100.0)?, none, "empty world");

    block(&mut engine, 1, (5.0, 0.0), (0.5, 0.5))?;
    engine.physics_step(0.1)?;
    let exact = distance(&ray(&mut engine, ORIGIN, EAST, 100.0)?);
    assert_eq!(exact, 4.5);
    assert_eq!(distance(&ray(&mut engine, ORIGIN, EAST, exact)?), exact);
    let short = ray(&mut engine, ORIGIN, EAST, exact.next_down())?;
    assert_eq!(short, none, "just short");
    assert_eq!(ray(&mut engine, ORIGIN, EAST, 0.0)?, none, "max_dist 0");
    let away = ray(&mut engine, ORIGIN, (-1.0, 0.0), 100.0)?;
    assert_eq!(away, none, "nothing there");

    engine.physics_remove_rigid_body(1)?;
    assert_eq!(ray(&mut engine, ORIGIN, EAST, 100.0)?, none, "removed body");
    Ok(())
}

#[test]
fn direction_length() -> Result<(), Physics2DError> {
    let mut engine = still()?;
    block(&mut engine, 1, (5.0, 0.0), (0.5, 10.0))?;
    engine.physics_step(0.1)?;
    let expected = 4.5 * 1.0625_f32.sqrt();
    for length in [1.0, 10.0, 1e-30, 1e30] {
        let dir = (length, length * 0.25);
        let along = distance(&ray(&mut engine, ORIGIN, dir, 100.0)?);
        assert_eq!((along - expected).abs() < 1e-3, true, "{length}: {along}");
    }
    Ok(())
}

/// `"OK"`, the refused field of an `InvalidQuery`, or the code of another error.
fn refused(answer: Result<*const u32, Physics2DError>) -> &'static str {
    match answer {
        Err(Physics2DError::InvalidQuery { field, .. }) => field,
        other => code(other),
    }
}

#[test]
fn refusals() -> Result<(), Physics2DError> {
    let mut engine = engine()?;
    let answer = cast_ray(&mut engine, [0.0, 0.0, 1.0, 0.0, 1.0], EVERY, NOBODY, true);
    assert_eq!(refused(answer), "PHYSICS2D:NOT_INITIALIZED");
    init(&mut engine)?;

    let (nan, inf, past) = (f32::NAN, f32::INFINITY, EXTENT.next_up());
    // `x`, `y`, `dx`, `dy`, `max_dist`.
    let rays = [
        ([EXTENT, -EXTENT, 1.0, 0.0, 0.0], "OK"),
        ([-EXTENT, EXTENT, 1.0, 0.0, f32::MAX], "OK"),
        ([past, 0.0, 1.0, 0.0, 1.0], "x"),
        ([nan, 0.0, 1.0, 0.0, 1.0], "x"),
        ([0.0, -past, 1.0, 0.0, 1.0], "y"),
        ([0.0, 0.0, nan, 0.0, 1.0], "dx"),
        ([0.0, 0.0, 1.0, inf, 1.0], "dy"),
        ([0.0, 0.0, 0.0, -0.0, 1.0], "direction"),
        ([0.0, 0.0, 1.0, 0.0, -1.0], "max_dist"),
        ([0.0, 0.0, 1.0, 0.0, nan], "max_dist"),
        ([0.0, 0.0, 1.0, 0.0, inf], "max_dist"),
    ];
    for ([x, y, dx, dy, max], want) in rays {
        let answer = cast_ray(&mut engine, [x, y, dx, dy, max], EVERY, NOBODY, true);
        assert_eq!(refused(answer), want, "{x} {y} {dx} {dy} {max}");
    }

    let zero = cast_ray(&mut engine, [0.0, 0.0, 0.0, 0.0, 1.0], EVERY, NOBODY, true);
    assert_eq!(
        zero.err().map(|error| (error.code(), error.to_string())),
        Some((
            "PHYSICS2D:INVALID_QUERY",
            "physics2d query field direction is 0; the query does not accept it".to_owned()
        ))
    );
    Ok(())
}

/// The slot a ray along +x from the origin hits.
fn seen(engine: &mut Engine) -> Result<Option<u32>, Physics2DError> {
    Ok(ray(engine, ORIGIN, EAST, 20.0)?.first().copied())
}

#[test]
fn disabled_is_missed() -> Result<(), Physics2DError> {
    let mut engine = still()?;
    let row = engine
        .register_component(&[0])
        .map_err(Physics2DError::Core)?;
    let entity = engine.create_entity().map_err(Physics2DError::Core)?;
    let (slot, generation) = (entity.index(), entity.generation());
    engine
        .add_component(slot, generation, row, &[0; 4])
        .map_err(Physics2DError::Core)?;
    // A sensor in front, then a moving body.
    let front = add(&mut engine, slot, 3.0, 0.0, 0)?;
    ball(&mut engine, front, (EVERY, EVERY), 4, 0.0, 1)?;
    let back = add(&mut engine, 9, 6.0, 0.0, 1)?;
    ball(&mut engine, back, (EVERY, EVERY), 5, 0.0, 0)?;
    engine.physics_set_linear_velocity(9, 1.0, 0.0)?;
    engine.physics_step(0.1)?;

    let before = (pose::of(&mut engine, 9)?, velocity::of(&mut engine, 9)?);
    assert_eq!(seen(&mut engine)?, Some(slot), "a sensor is hit");
    let after = (pose::of(&mut engine, 9)?, velocity::of(&mut engine, 9)?);
    assert_eq!(after, before, "a cast moves nothing");

    engine.physics_set_collider_enabled(slot, 4, false)?;
    assert_eq!(seen(&mut engine)?, Some(9), "collider disabled");
    engine.physics_set_collider_enabled(slot, 4, true)?;
    assert_eq!(seen(&mut engine)?, Some(slot), "collider enabled");

    engine
        .set_entity_dormant(slot, generation, true)
        .map_err(Physics2DError::Core)?;
    assert_eq!(seen(&mut engine)?, Some(9), "body dormant");
    Ok(())
}

#[test]
fn buffer_is_fixed() -> Result<(), Physics2DError> {
    let (mut first, mut second) = (still()?, still()?);
    block(&mut first, 1, (3.0, 0.0), (0.5, 0.5))?;
    block(&mut second, 2, (5.0, 0.0), (0.5, 0.5))?;
    first.physics_step(0.1)?;
    second.physics_step(0.1)?;
    let cast =
        |engine: &mut Engine| cast_ray(engine, [0.0, 0.0, 1.0, 0.0, 10.0], EVERY, NOBODY, true);

    let one = cast(&mut first)?;
    let other = cast(&mut second)?;
    assert_eq!(one == other, false, "one buffer per engine");
    let kept = words(Ok(one))?.first().copied();
    assert_eq!(kept, Some(1), "the other engine wrote elsewhere");

    init(&mut first)?;
    block(&mut first, 3, (3.0, 0.0), (0.5, 0.5))?;
    first.physics_step(0.1)?;
    // Read through the new pointer: the cast wrote the buffer, so Miri retires `one`.
    let again = cast(&mut first)?;
    assert_eq!(again, one, "the address outlives the world");
    assert_eq!(words(Ok(again))?.first().copied(), Some(3));
    Ok(())
}

// ─── Shape cast and overlap ──────────────────────────────────────────────────

const BOX: u32 = 0;
const BALL: u32 = 1;
const CAPSULE: u32 = 2;

/// `kind`, `a` and `b` of a moving shape.
type Sized3 = (u32, f32, f32);

/// `x`, `y` and `angle` at the start.
type Start = (f32, f32, f32);

/// A cast of `shape` from `at` along `dir` that sees every collider.
fn sweep(
    engine: &mut Engine,
    shape: Sized3,
    at: Start,
    dir: (f32, f32),
    max: f32,
) -> Result<Vec<u32>, Physics2DError> {
    let (kind, a, b) = shape;
    let numbers = [a, b, at.0, at.1, at.2, dir.0, dir.1, max];
    words(cast_shape(engine, kind, numbers, EVERY, NOBODY))
}

/// The slots of an overlap answer, sorted: word 0 is their number, at most 16.
fn listed(answer: Result<*const u32, Physics2DError>) -> Result<Vec<u32>, Physics2DError> {
    let ptr = answer?;
    assert_eq!(ptr.is_null(), false, "an overlap is never null");
    // SAFETY: an overlap answers the query buffer of a live engine, 17 words.
    let words = unsafe { std::slice::from_raw_parts(ptr, 17) };
    let count = words[0] as usize;
    assert_eq!(count <= 16, true, "word 0 is at most 16, got {count}");
    let mut slots = words[1..=count].to_vec();
    slots.sort_unstable();
    Ok(slots)
}

/// The slots `shape` at `at` overlaps, among every collider.
fn overlap(engine: &mut Engine, shape: Sized3, at: Start) -> Result<Vec<u32>, Physics2DError> {
    let (kind, a, b) = shape;
    let numbers = [a, b, at.0, at.1, at.2];
    listed(overlap_shape(engine, kind, numbers, EVERY, NOBODY))
}

/// The point of `shape`, turned by `angle`, that is the farthest along the unit vector `to`.
fn farthest(shape: Sized3, angle: f32, to: (f32, f32)) -> (f32, f32) {
    let (kind, a, b) = shape;
    let (sin, cos) = angle.sin_cos();
    let turn = |x: f32, y: f32| (cos * x - sin * y, sin * x + cos * y);
    let local = (cos * to.0 + sin * to.1, cos * to.1 - sin * to.0);
    match kind {
        BOX => turn(a * local.0.signum(), b * local.1.signum()),
        BALL => (a * to.0, a * to.1),
        _ => {
            let end = turn(0.0, b * local.1.signum());
            (end.0 + a * to.0, end.1 + a * to.1)
        }
    }
}

#[test]
fn shape_casts_hit_turned_wall() -> Result<(), Physics2DError> {
    let mut engine = still()?;
    let tilt = 0.4_f32;
    let wall = add(&mut engine, 1, 5.0, 1.0, 2)?;
    engine.physics_add_box_collider(
        wall,
        0.5,
        4.0,
        0.0,
        0.5,
        0,
        Some(1.0),
        EVERY,
        EVERY,
        Some(7),
        Some(1.0),
        None,
        None,
    )?;
    engine.physics_set_kinematic_position(1, 5.0, 1.0, tilt)?;
    engine.physics_step(0.1)?;
    engine.physics_step(0.1)?;

    // Into the face of the wall that looks back at the origin, and how far along it the face is.
    let into = (tilt.cos(), tilt.sin());
    let face = (5.0 + into.0) * into.0 + (1.0 + into.1) * into.1 - 0.5;
    let shapes = [
        ((BOX, 0.3, 0.5), 0.9_f32),
        ((BOX, 0.3, 0.5), 0.0),
        ((BALL, 0.4, 0.0), 0.9),
        ((CAPSULE, 0.2, 0.6), 0.9),
        ((CAPSULE, 0.2, 0.6), 0.0),
    ];
    for (shape, angle) in shapes {
        let lead = farthest(shape, angle, into);
        let along = (face - lead.0 * into.0 - lead.1 * into.1) / into.0;
        let expected = [along, -into.0, -into.1, along + lead.0, lead.1];
        let hit = sweep(&mut engine, shape, (0.0, 0.0, angle), EAST, 100.0)?;
        check(&hit, 1, 7, expected, &format!("{shape:?} turned {angle}"));
    }

    // A ball on a ball, far away: the normal stays unit and the point stays on the collider.
    let mut engine = still()?;
    let round = add(&mut engine, 2, 200.0, 0.0, 0)?;
    ball(&mut engine, round, (EVERY, EVERY), 3, 0.0, 0)?;
    engine.physics_step(0.1)?;
    for y in [-0.45, -0.3, -0.15, 0.15, 0.3, 0.45] {
        let hit = sweep(&mut engine, (BALL, 0.1, 0.0), (0.0, y, 0.0), EAST, 300.0)?;
        assert_eq!(hit.len(), 7, "from y {y}: a hit is 7 words");
        let [nx, ny, px, py] = [3, 4, 5, 6].map(|word| f32::from_bits(hit[word]));
        let length = nx.hypot(ny);
        assert_eq!((length - 1.0).abs() < 1e-5, true, "{y}: normal {length}");
        let radius = (px - 200.0).hypot(py);
        assert_eq!((radius - 0.5).abs() < 1e-4, true, "{y}: point {radius}");
    }
    Ok(())
}

#[test]
fn shape_casts_are_mirrored() -> Result<(), Physics2DError> {
    let mut engine = still()?;
    let sides = [(1.0_f32, 0.0_f32), (-1.0, 0.0), (0.0, 1.0), (0.0, -1.0)];
    for (slot, side) in (1..).zip(sides) {
        block(&mut engine, slot, (4.0 * side.0, 4.0 * side.1), (0.5, 0.5))?;
    }
    engine.physics_step(0.1)?;
    // A ball, and a box turned to lead with a corner: each touches a face at one point.
    let diagonal = std::f32::consts::FRAC_PI_4;
    let shapes = [
        ((BALL, 0.25, 0.0), 0.0, 0.25),
        ((BOX, 0.25, 0.25), diagonal, 0.25 * 2.0_f32.sqrt()),
    ];
    for (shape, angle, ahead) in shapes {
        for (slot, (dx, dy)) in (1..).zip(sides) {
            let hit = sweep(&mut engine, shape, (0.0, 0.0, angle), (dx, dy), 10.0)?;
            let expected = [3.5 - ahead, -dx, -dy, 3.5 * dx, 3.5 * dy];
            check(&hit, slot, u32::MAX, expected, &format!("{shape:?}"));
        }
    }
    Ok(())
}

/// Slot 1 at x 3 with the sensors 1 and 2 of group 1, slot 2 at x 6 with the ball 3 of group 2.
fn pair() -> Result<Engine, Physics2DError> {
    let mut engine = still()?;
    let near = add(&mut engine, 1, 3.0, 0.0, 0)?;
    ball(&mut engine, near, (1, 0), 1, 0.0, 1)?;
    ball(&mut engine, near, (1, 0), 2, 0.5, 1)?;
    let far = add(&mut engine, 2, 6.0, 0.0, 0)?;
    ball(&mut engine, far, (2, EVERY), 3, 0.0, 0)?;
    engine.physics_step(0.1)?;
    Ok(engine)
}

#[test]
fn shape_cast_filters() -> Result<(), Physics2DError> {
    let mut engine = pair()?;
    let mover = (BALL, 0.25, 0.0);
    let start = (0.0, 0.0, 0.0);
    let cases = [
        (EVERY, NOBODY, Some(1)),
        (1, NOBODY, Some(1)),
        (2, NOBODY, Some(2)),
        (0, NOBODY, None),
        (EVERY, 1, Some(2)),
        (EVERY, 9, Some(1)),
    ];
    for (groups, ignore, slot) in cases {
        let answer = cast_shape(
            &mut engine,
            BALL,
            [0.25, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 20.0],
            groups,
            ignore,
        );
        let hit = words(answer)?.first().copied();
        assert_eq!(hit, slot, "groups {groups}, ignore {ignore}");
    }

    let exact = distance(&sweep(&mut engine, mover, start, EAST, 20.0)?);
    assert_eq!((exact - 2.25).abs() < 1e-3, true, "distance {exact}");
    for (max, slot) in [
        (exact, Some(1)),
        (exact.next_up(), Some(1)),
        (exact - 1e-3, None),
    ] {
        let hit = sweep(&mut engine, mover, start, EAST, max)?;
        assert_eq!(hit.first().copied(), slot, "max_dist {max}");
    }

    let seen = |engine: &mut Engine| -> Result<Option<u32>, Physics2DError> {
        let hit = sweep(engine, mover, start, EAST, 20.0)?;
        Ok(hit.get(1).copied())
    };
    engine.physics_set_collider_enabled(1, 1, false)?;
    assert_eq!(seen(&mut engine)?, Some(2), "collider 1 disabled");
    engine.physics_set_collider_enabled(1, 2, false)?;
    assert_eq!(seen(&mut engine)?, Some(3), "both disabled");
    engine.physics_set_collider_enabled(1, 1, true)?;
    assert_eq!(seen(&mut engine)?, Some(1), "enabled again");
    engine.physics_remove_rigid_body(1)?;
    assert_eq!(seen(&mut engine)?, Some(3), "body removed");
    engine.physics_remove_rigid_body(2)?;
    assert_eq!(seen(&mut engine)?, None, "nothing left");
    Ok(())
}

#[test]
fn shape_starts_in_contact_or_empty() -> Result<(), Physics2DError> {
    let mut engine = still()?;
    block(&mut engine, 1, (0.0, 0.0), (1.0, 1.0))?;
    let round = add(&mut engine, 2, 10.0, 0.0, 0)?;
    engine.physics_add_ball_collider(
        round,
        1.0,
        0.0,
        0.5,
        0,
        Some(1.0),
        EVERY,
        EVERY,
        None,
        None,
        None,
    )?;
    let pill = add(&mut engine, 3, 20.0, 0.0, 0)?;
    engine.physics_add_capsule_collider(
        pill,
        0.5,
        0.5,
        0.0,
        0.5,
        0,
        Some(1.0),
        EVERY,
        EVERY,
        None,
        None,
        None,
        None,
    )?;
    engine.physics_step(0.1)?;

    let shapes = [(BOX, 0.5, 0.5), (BALL, 0.5, 0.0), (CAPSULE, 0.5, 0.5)];
    // Each start overlaps the target, or touches its left side.
    let starts = [
        (1, 0.0),
        (1, -1.25),
        (1, -1.5),
        (2, 8.75),
        (2, 8.5),
        (3, 19.5),
        (3, 19.0),
    ];
    for shape in shapes {
        for (slot, x) in starts {
            let what = format!("{shape:?} from {x}");
            let at = (x, 0.0, 0.0);
            assert_eq!(overlap(&mut engine, shape, at)?, [slot], "{what}");
            for dir in [EAST, (0.0, 1.0), (-1.0, 0.0)] {
                for max in [0.0, 5.0] {
                    let hit = sweep(&mut engine, shape, at, dir, max)?;
                    check(&hit, slot, u32::MAX, [0.0, 0.0, 0.0, x, 0.0], &what);
                }
            }
        }
    }

    // A size of 0 hits as a ray does, is listed inside a collider and nowhere else.
    let mut engine = still()?;
    block(&mut engine, 1, (4.0, 0.0), (0.5, 0.5))?;
    engine.physics_step(0.1)?;
    for kind in [BOX, BALL, CAPSULE] {
        let shape = (kind, 0.0, 0.0);
        let hit = sweep(&mut engine, shape, (0.0, 0.0, 0.0), EAST, 10.0)?;
        check(&hit, 1, u32::MAX, [3.5, -1.0, 0.0, 3.5, 0.0], "size 0");
        assert_eq!(overlap(&mut engine, shape, (4.0, 0.0, 0.0))?, [1], "{kind}");
        let outside = overlap(&mut engine, shape, (0.0, 0.0, 0.0))?;
        assert_eq!(outside, Vec::<u32>::new(), "{kind}");
    }
    Ok(())
}

/// The code of a refusal, then its field or its reason.
fn why(answer: Result<*const u32, Physics2DError>) -> String {
    match answer {
        Err(error @ Physics2DError::InvalidQuery { field, .. }) => {
            format!("{} {field}", error.code())
        }
        Err(error @ Physics2DError::InvalidCollider { reason }) => {
            format!("{} {reason:?}", error.code())
        }
        other => code(other).to_owned(),
    }
}

#[test]
fn shape_queries_refuse_bad_values() -> Result<(), Physics2DError> {
    let mut engine = engine()?;
    let cast = |engine: &mut Engine, shape: Sized3, at: Start, dir: (f32, f32), max: f32| {
        let (kind, a, b) = shape;
        let numbers = [a, b, at.0, at.1, at.2, dir.0, dir.1, max];
        why(cast_shape(engine, kind, numbers, EVERY, NOBODY))
    };
    let list = |engine: &mut Engine, shape: Sized3, at: Start| {
        let (kind, a, b) = shape;
        let numbers = [a, b, at.0, at.1, at.2];
        why(overlap_shape(engine, kind, numbers, EVERY, NOBODY))
    };
    let (unit, zero) = ((BOX, 1.0, 1.0), (0.0, 0.0, 0.0));
    let missing = "PHYSICS2D:NOT_INITIALIZED";
    assert_eq!(cast(&mut engine, unit, zero, EAST, 1.0), missing);
    assert_eq!(list(&mut engine, unit, zero), missing);
    init(&mut engine)?;

    let (nan, inf, past) = (f32::NAN, f32::INFINITY, EXTENT.next_up());
    let kind = "PHYSICS2D:INVALID_COLLIDER UnknownShapeKind";
    let finite = "PHYSICS2D:INVALID_COLLIDER NonFinite";
    let negative = "PHYSICS2D:INVALID_COLLIDER Negative";
    let large = "PHYSICS2D:INVALID_COLLIDER TooLarge";
    let shapes = [
        ((3, 1.0, 1.0), kind),
        ((BOX, nan, 1.0), finite),
        ((BOX, 1.0, inf), finite),
        ((BOX, -1.0, 1.0), negative),
        ((CAPSULE, 1.0, -1.0), negative),
        ((BOX, past, 1.0), large),
        ((CAPSULE, 1.0, past), large),
        ((BOX, EXTENT, EXTENT), "OK"),
        ((BALL, 1.0, nan), "OK"),
        ((BALL, 1.0, -1.0), "OK"),
    ];
    for (shape, want) in shapes {
        assert_eq!(cast(&mut engine, shape, zero, EAST, 1.0), want, "{shape:?}");
        assert_eq!(list(&mut engine, shape, zero), want, "{shape:?}");
    }

    let starts = [
        ((EXTENT, -EXTENT, f32::MAX), "OK"),
        ((past, 0.0, 0.0), "PHYSICS2D:INVALID_QUERY x"),
        ((nan, 0.0, 0.0), "PHYSICS2D:INVALID_QUERY x"),
        ((0.0, -past, 0.0), "PHYSICS2D:INVALID_QUERY y"),
        ((0.0, 0.0, nan), "PHYSICS2D:INVALID_QUERY angle"),
        ((0.0, 0.0, -inf), "PHYSICS2D:INVALID_QUERY angle"),
    ];
    for (at, want) in starts {
        assert_eq!(cast(&mut engine, unit, at, EAST, 1.0), want, "{at:?}");
        assert_eq!(list(&mut engine, unit, at), want, "{at:?}");
    }

    let moves = [
        ((1.0, 0.0), f32::MAX, "OK"),
        ((1.0, 0.0), 0.0, "OK"),
        ((nan, 0.0), 1.0, "PHYSICS2D:INVALID_QUERY dx"),
        ((1.0, inf), 1.0, "PHYSICS2D:INVALID_QUERY dy"),
        ((0.0, -0.0), 1.0, "PHYSICS2D:INVALID_QUERY direction"),
        ((1.0, 0.0), -1.0, "PHYSICS2D:INVALID_QUERY max_dist"),
        ((1.0, 0.0), nan, "PHYSICS2D:INVALID_QUERY max_dist"),
        ((1.0, 0.0), inf, "PHYSICS2D:INVALID_QUERY max_dist"),
    ];
    for (dir, max, want) in moves {
        assert_eq!(
            cast(&mut engine, unit, zero, dir, max),
            want,
            "{dir:?} {max}"
        );
    }
    Ok(())
}

#[test]
fn overlap_lists_at_most_16() -> Result<(), Physics2DError> {
    let mut engine = still()?;
    let probe = (BALL, 1.0, 0.0);
    let start = (0.0, 0.0, 0.0);
    engine.physics_step(0.1)?;
    let none = overlap(&mut engine, probe, start)?;
    assert_eq!(none, Vec::<u32>::new(), "0 entities");

    block(&mut engine, 1, (0.0, 0.0), (0.5, 0.5))?;
    engine.physics_step(0.1)?;
    assert_eq!(overlap(&mut engine, probe, start)?, [1], "1 entity");

    for slot in 2..=16 {
        block(&mut engine, slot, (0.0, 0.0), (0.5, 0.5))?;
    }
    engine.physics_step(0.1)?;
    let all: Vec<u32> = (1..=16).collect();
    assert_eq!(overlap(&mut engine, probe, start)?, all, "16 entities");

    block(&mut engine, 17, (0.0, 0.0), (0.5, 0.5))?;
    engine.physics_step(0.1)?;
    // Which 16 of the 17, and their order, are not specified.
    let mut kept = overlap(&mut engine, probe, start)?;
    assert_eq!(kept.len(), 16, "17 entities");
    kept.dedup();
    assert_eq!(kept.len(), 16, "no slot twice");
    assert_eq!(kept.iter().all(|slot| (1..=17).contains(slot)), true);
    Ok(())
}

#[test]
fn overlap_counts_entities_only() -> Result<(), Physics2DError> {
    let mut engine = still()?;
    let probe = (BALL, 1.0, 0.0);
    let start = (0.0, 0.0, 0.0);
    let twice = add(&mut engine, 1, 0.0, 0.0, 0)?;
    boxed(&mut engine, twice, (0.5, 0.5))?;
    boxed(&mut engine, twice, (0.2, 0.2))?;
    let pseudo = 7_u32 | 0x8000_0000;
    let chunk = engine.physics_load_tilemap_chunk_body(7, pseudo, 0.0, 0.0)?;
    boxed(&mut engine, chunk, (0.5, 0.5))?;
    engine.physics_step(0.1)?;
    assert_eq!(overlap(&mut engine, probe, start)?, [1], "one entity");

    for slot in 2..=16 {
        block(&mut engine, slot, (0.0, 0.0), (0.5, 0.5))?;
    }
    engine.physics_step(0.1)?;
    let all: Vec<u32> = (1..=16).collect();
    assert_eq!(overlap(&mut engine, probe, start)?, all, "16 and a chunk");
    Ok(())
}

#[test]
fn overlap_reads_the_turned_shape() -> Result<(), Physics2DError> {
    let mut engine = still()?;
    let diagonal = std::f32::consts::FRAC_PI_4;
    let beam = add(&mut engine, 1, 0.0, 0.0, 2)?;
    boxed(&mut engine, beam, (2.0, 0.1))?;
    engine.physics_set_kinematic_position(1, 0.0, 0.0, diagonal)?;
    block(&mut engine, 2, (10.0, 0.0), (0.1, 0.1))?;
    engine.physics_step(0.1)?;
    engine.physics_step(0.1)?;

    let probe = (BALL, 0.1, 0.0);
    let on = overlap(&mut engine, probe, (1.0, 1.0, 0.0))?;
    assert_eq!(on, [1], "on the beam");
    let corner = overlap(&mut engine, probe, (1.2, -1.2, 0.0))?;
    assert_eq!(corner, Vec::<u32>::new(), "in the bounds only");

    // The moving shape is turned as well: its bounds hold slot 2, its beam may not.
    let long = (BOX, 2.0, 0.1);
    let along = overlap(&mut engine, long, (9.0, -1.0, diagonal))?;
    assert_eq!(along, [2], "the beam reaches slot 2");
    let across = overlap(&mut engine, long, (9.0, 1.0, diagonal))?;
    assert_eq!(across, Vec::<u32>::new(), "in the bounds only");
    Ok(())
}

#[test]
fn overlap_filters() -> Result<(), Physics2DError> {
    let mut engine = pair()?;
    // A box over both entities.
    let cases = [
        (EVERY, NOBODY, vec![1, 2]),
        (1, NOBODY, vec![1]),
        (2, NOBODY, vec![2]),
        (0, NOBODY, vec![]),
        (EVERY, 1, vec![2]),
        (EVERY, 9, vec![1, 2]),
    ];
    for (groups, ignore, slots) in cases {
        let answer = overlap_shape(&mut engine, BOX, [3.0, 1.0, 4.0, 0.0, 0.0], groups, ignore);
        assert_eq!(listed(answer)?, slots, "groups {groups}, ignore {ignore}");
    }

    let over = |engine: &mut Engine| overlap(engine, (BOX, 3.0, 1.0), (4.0, 0.0, 0.0));
    engine.physics_set_collider_enabled(1, 1, false)?;
    assert_eq!(over(&mut engine)?, [1, 2], "one collider of two disabled");
    engine.physics_set_collider_enabled(1, 2, false)?;
    assert_eq!(over(&mut engine)?, [2], "both disabled");
    engine.physics_set_collider_enabled(1, 2, true)?;
    assert_eq!(over(&mut engine)?, [1, 2], "enabled again");
    engine.physics_remove_rigid_body(1)?;
    assert_eq!(over(&mut engine)?, [2], "body removed");
    Ok(())
}

#[test]
fn shape_queries_share_one_buffer() -> Result<(), Physics2DError> {
    let (mut first, mut second) = (still()?, still()?);
    block(&mut first, 1, (3.0, 0.0), (0.5, 0.5))?;
    block(&mut second, 2, (5.0, 0.0), (0.5, 0.5))?;
    first.physics_step(0.1)?;
    second.physics_step(0.1)?;
    let cast = |engine: &mut Engine| {
        cast_shape(
            engine,
            BALL,
            [0.25, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 10.0],
            EVERY,
            NOBODY,
        )
    };

    let one = cast(&mut first)?;
    let other = cast(&mut second)?;
    assert_eq!(one == other, false, "one buffer per engine");
    let kept = words(Ok(one))?.first().copied();
    assert_eq!(kept, Some(1), "the other engine wrote elsewhere");

    // Read through the newest pointer: each call wrote the buffer, so Miri retires the others.
    let ray = cast_ray(&mut first, [0.0, 0.0, 1.0, 0.0, 10.0], EVERY, NOBODY, true)?;
    assert_eq!(ray, one, "the ray and the cast");
    let list = overlap_shape(&mut first, BALL, [1.0, 0.0, 3.0, 0.0, 0.0], EVERY, NOBODY)?;
    assert_eq!(list, one, "the overlap and the cast");
    assert_eq!(listed(Ok(list))?, [1]);
    Ok(())
}

// ─── Query buffer ────────────────────────────────────────────────────────────

const RAY: [f32; 5] = [0.0, 0.1, 1.0, 0.0, 20.0];
const SWEEP: [f32; 8] = [0.25, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 20.0];
const OVER: [f32; 5] = [3.0, 1.0, 4.0, 0.0, 0.0];

#[test]
fn query_buffer_ptr_is_the_answer_buffer() -> Result<(), Physics2DError> {
    let (mut first, mut second) = (engine()?, still()?);
    let early = first.physics_get_query_buffer_ptr();
    init(&mut first)?;
    assert_eq!(
        first.physics_get_query_buffer_ptr(),
        early,
        "physics_init keeps it"
    );
    let other = second.physics_get_query_buffer_ptr();
    assert_eq!(other == early, false, "one per engine");

    block(&mut first, 1, (3.0, 0.0), (0.5, 0.5))?;
    first.physics_step(0.1)?;
    let ray = cast_ray(&mut first, RAY, EVERY, NOBODY, true)?;
    assert_eq!(
        ray,
        first.physics_get_query_buffer_ptr().cast_const(),
        "ray"
    );
    let cast = cast_shape(&mut first, BALL, SWEEP, EVERY, NOBODY)?;
    assert_eq!(
        cast,
        first.physics_get_query_buffer_ptr().cast_const(),
        "cast"
    );
    let list = overlap_shape(&mut first, BOX, OVER, EVERY, NOBODY)?;
    assert_eq!(
        list,
        first.physics_get_query_buffer_ptr().cast_const(),
        "list"
    );
    Ok(())
}

#[test]
fn queries_read_only_their_own_words() -> Result<(), Physics2DError> {
    // Each expected answer comes from an engine that no query has written in.
    let ray = words(cast_ray(&mut pair()?, RAY, EVERY, NOBODY, true))?;
    let cast = words(cast_shape(&mut pair()?, BALL, SWEEP, EVERY, NOBODY))?;
    let list = listed(overlap_shape(&mut pair()?, BOX, OVER, EVERY, NOBODY))?;
    assert_eq!((ray.first(), cast.first()), (Some(&1), Some(&1)));
    assert_eq!(list, [1, 2]);

    let mut used = pair()?;
    let stale = [f32::NAN.to_bits(); 17];
    fill(&mut used, &stale);
    let got = words(cast_ray(&mut used, RAY, EVERY, NOBODY, true))?;
    assert_eq!(got, ray, "ray over 17 stale words");
    fill(&mut used, &stale);
    let got = words(cast_shape(&mut used, BALL, SWEEP, EVERY, NOBODY))?;
    assert_eq!(got, cast, "cast over 17 stale words");
    fill(&mut used, &stale);
    let got = listed(overlap_shape(&mut used, BOX, OVER, EVERY, NOBODY))?;
    assert_eq!(got, list, "overlap over 17 stale words");

    // A cast, an overlap, then a cast again: no word of the one is read by the other.
    let before = words(cast_shape(&mut used, BALL, SWEEP, EVERY, NOBODY))?;
    let between = listed(overlap_shape(&mut used, BOX, OVER, EVERY, NOBODY))?;
    let after = words(cast_shape(&mut used, BALL, SWEEP, EVERY, NOBODY))?;
    assert_eq!((before, between, after), (cast.clone(), list, cast));
    Ok(())
}

/// The export `which` (0 to 2) on the words as they are.
fn unwritten(engine: &mut Engine, which: u32, kind: u32, solid: bool) -> &'static str {
    let answer = match which {
        0 => engine.physics_cast_ray(EVERY, NOBODY, solid),
        1 => engine.physics_cast_shape(kind, EVERY, NOBODY),
        _ => engine.physics_overlap_shape(kind, EVERY, NOBODY),
    };
    code(answer)
}

#[test]
fn any_words_never_trap() -> Result<(), Physics2DError> {
    let mut engine = pair()?;
    let mut seen = std::collections::BTreeSet::new();
    // A left answer: each export reads the answer of each, with nothing written since.
    for left in 0..3 {
        for which in 0..3 {
            for kind in [BOX, BALL, CAPSULE] {
                match left {
                    0 => cast_ray(&mut engine, RAY, EVERY, NOBODY, true)?,
                    1 => cast_shape(&mut engine, BALL, SWEEP, EVERY, NOBODY)?,
                    _ => overlap_shape(&mut engine, BOX, OVER, EVERY, NOBODY)?,
                };
                seen.insert(unwritten(&mut engine, which, kind, true));
            }
        }
    }

    // Any words: every limit, what is past it, and the small integers of an answer.
    let any = [
        0,
        1,
        2,
        u32::MAX,
        (-0.0_f32).to_bits(),
        0.5_f32.to_bits(),
        1.0_f32.to_bits(),
        (-1.0_f32).to_bits(),
        1e-30_f32.to_bits(),
        1e30_f32.to_bits(),
        EXTENT.to_bits(),
        (-EXTENT).to_bits(),
        EXTENT.next_up().to_bits(),
        f32::MAX.to_bits(),
        f32::MIN.to_bits(),
        f32::INFINITY.to_bits(),
        f32::NEG_INFINITY.to_bits(),
        f32::NAN.to_bits(),
    ];
    // Xorshift from a fixed seed: the same words at each run.
    let mut state = 0x9E37_79B9_u32;
    let mut next = || {
        state ^= state << 13;
        state ^= state >> 17;
        state ^= state << 5;
        state as usize
    };
    for round in 0..3000_u32 {
        for which in 0..3 {
            let bits: [u32; 17] = std::array::from_fn(|_| any[next() % any.len()]);
            fill(&mut engine, &bits);
            let kind = [BOX, BALL, CAPSULE, 3, u32::MAX][next() % 5];
            seen.insert(unwritten(&mut engine, which, kind, round % 2 == 0));
        }
    }
    let answers: Vec<&str> = seen.into_iter().collect();
    assert_eq!(
        answers,
        [
            "OK",
            "PHYSICS2D:INVALID_COLLIDER",
            "PHYSICS2D:INVALID_QUERY"
        ]
    );
    Ok(())
}

// ─── Sleep read ──────────────────────────────────────────────────────────────

/// Thirty steps of 0.1 s: past the 2 s of rest after which the world puts a body to sleep.
fn rest(engine: &mut Engine) -> Result<(), Physics2DError> {
    for _ in 0..30 {
        engine.physics_step(0.1)?;
    }
    Ok(())
}

#[test]
fn a_resting_body_sleeps_until_an_impulse() -> Result<(), Physics2DError> {
    let mut engine = still()?;
    let _handle = add(&mut engine, 1, 0.0, 0.0, 1)?;
    engine.physics_step(0.1)?;
    assert_eq!(
        engine.physics_is_body_sleeping(1)?,
        false,
        "awake at speed 0"
    );
    rest(&mut engine)?;
    assert_eq!(engine.physics_is_body_sleeping(1)?, true, "at rest");
    assert_eq!(
        engine.physics_is_body_sleeping(1)?,
        true,
        "a read wakes nothing"
    );
    engine.physics_apply_impulse(1, 1.0, 0.0)?;
    assert_eq!(
        engine.physics_is_body_sleeping(1)?,
        false,
        "after an impulse"
    );
    Ok(())
}

#[test]
fn sleep_read_without_a_body_or_world_is_refused() -> Result<(), Physics2DError> {
    let mut engine = engine()?;
    let early = engine.physics_is_body_sleeping(1);
    assert_eq!(code(early), "PHYSICS2D:NOT_INITIALIZED");
    init(&mut engine)?;
    let empty = engine.physics_is_body_sleeping(1);
    assert_eq!(code(empty), "PHYSICS2D:BODY_NOT_FOUND", "empty slot");
    let _handle = add(&mut engine, 1, 0.0, 0.0, 1)?;
    engine.physics_remove_rigid_body(1)?;
    let removed = engine.physics_is_body_sleeping(1);
    assert_eq!(code(removed), "PHYSICS2D:BODY_NOT_FOUND", "removed body");
    Ok(())
}

#[test]
fn two_engines_do_not_share_sleep() -> Result<(), Physics2DError> {
    let (mut first, mut second) = (still()?, still()?);
    let _first = add(&mut first, 1, 0.0, 0.0, 1)?;
    let _second = add(&mut second, 1, 0.0, 0.0, 1)?;
    rest(&mut first)?;
    second.physics_step(0.1)?;
    let read = (
        first.physics_is_body_sleeping(1)?,
        second.physics_is_body_sleeping(1)?,
    );
    assert_eq!(read, (true, false));
    Ok(())
}

// ── Event merge ──────────────────────────────────────────────────────────────

/// Entities, collider ids, flags and the normal as bits of one contact event.
type Contact = (u32, u32, u32, u32, u8, [u32; 2]);

/// Two walls, a thin sensor and a fast ball, built through the exports on `engine`: the scene of
/// #1796, in which a pair starts and ends more than once in a step. A collider id is its entity.
fn crossing(mut engine: Engine) -> Result<Engine, Physics2DError> {
    engine.physics_init(0.0, 0.0, 8, None)?;
    let all = u32::MAX;
    for (slot, x, hw, sensor) in [(1, -0.5, 0.05, 0), (2, 0.5, 0.05, 0), (3, 0.25, 0.02, 1)] {
        let body = add(&mut engine, slot, x, 0.0, 0)?;
        let id = Some(slot);
        engine.physics_add_box_collider(
            body,
            hw,
            5.0,
            1.0,
            0.0,
            sensor,
            Some(1.0),
            all,
            all,
            id,
            None,
            None,
            None,
        )?;
    }
    let ball = add(&mut engine, 4, 0.0, 0.0, 1)?;
    engine.physics_add_ball_collider(
        ball,
        0.1,
        1.0,
        0.0,
        0,
        Some(1.0),
        all,
        all,
        Some(4),
        None,
        None,
    )?;
    engine.physics_set_linear_velocity(4, 220.0, 0.0)?;
    Ok(engine)
}

fn contacts(engine: &Engine) -> Vec<Contact> {
    let len = engine.physics_get_collision_event_count() as usize;
    let ptr = engine.physics_get_collision_events_ptr() as *const PhysicsCollisionEvent;
    // SAFETY: the engine has a world, so `ptr` is its event buffer, which holds `len` events.
    let events = unsafe { std::slice::from_raw_parts(ptr, len) };
    let row = |e: &PhysicsCollisionEvent| {
        let normal = e.normal.map(f32::to_bits);
        let (ca, cb) = (e.collider_a_id, e.collider_b_id);
        (e.entity_a, e.entity_b, ca, cb, e.flags, normal)
    };
    events.iter().map(row).collect()
}

/// Per pair of colliders, the first event, and the last one when it is of the other kind.
fn merged_of(all: &[Contact]) -> Vec<Contact> {
    let pair = |c: &Contact| {
        let (a, b) = ((c.0, c.2), (c.1, c.3));
        (a.min(b), a.max(b))
    };
    let kept = |(index, row): (usize, &Contact)| {
        let same = |other: &Contact| pair(other) == pair(row);
        let first = all.iter().position(same)?;
        let last = all.iter().rposition(same)?;
        let other_kind = all[first].4 & 1 != row.4 & 1;
        (index == first || (index == last && other_kind)).then_some(*row)
    };
    all.iter().enumerate().filter_map(kept).collect()
}

#[test]
fn the_2d_export_turns_the_merge_on_and_off() -> Result<(), Physics2DError> {
    // Any value but 0 turns it on.
    let mut on = crossing(engine()?)?;
    on.physics_set_event_coalescing(2);
    let mut off = crossing(engine()?)?;
    off.physics_set_event_coalescing(1);
    off.physics_set_event_coalescing(0);
    // Asked before its world: nothing happens, and the world it then gets is off.
    let mut early = engine()?;
    early.physics_set_event_coalescing(1);
    let mut early = crossing(early)?;
    let mut duplicates = 0;
    for step in 0..4 {
        on.physics_step(1.0 / 60.0)?;
        off.physics_step(1.0 / 60.0)?;
        early.physics_step(1.0 / 60.0)?;
        let all = contacts(&early);
        let expected = merged_of(&all);
        duplicates += all.len() - expected.len();
        assert_eq!(contacts(&on), expected, "step {step}");
        assert_eq!(contacts(&off), all, "step {step}");
    }
    assert_ne!(duplicates, 0, "the scene has no duplicate");
    Ok(())
}

#[test]
fn the_metrics_word_says_merged() -> Result<(), Physics2DError> {
    let mut on = crossing(engine()?)?;
    on.physics_set_event_coalescing(1);
    let mut off = crossing(engine()?)?;
    let none = vec![0, 0, 0, 0];
    assert_eq!(on.physics_consume_event_metrics(), none, "before a step");
    let mut merges = 0;
    for step in 0..4 {
        on.physics_step(1.0 / 60.0)?;
        off.physics_step(1.0 / 60.0)?;
        let fewer =
            on.physics_get_collision_event_count() < off.physics_get_collision_event_count();
        let merged = u32::from(fewer);
        merges += merged;
        let word = vec![0, 0, 0, merged];
        assert_eq!(on.physics_consume_event_metrics(), word, "step {step}");
        assert_eq!(on.physics_consume_event_metrics(), none, "read twice");
        assert_eq!(off.physics_consume_event_metrics(), none, "step {step}");
    }
    assert_ne!(merges, 0, "no step merged an event");
    Ok(())
}
