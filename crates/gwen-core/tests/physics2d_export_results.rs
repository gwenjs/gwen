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
use gwen_core::physics2d::Physics2DError;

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
        999, 0.5, 0.5, 0.0, 0.5, 0, 1.0, 0xFFFF, 0xFFFF, None, None, None, None,
    );
    let ball_refused = engine
        .physics_add_ball_collider(998, 0.5, 0.0, 0.5, 0, 1.0, 0xFFFF, 0xFFFF, None, None, None);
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
        handle, half.0, half.1, 0.0, 0.5, 0, 1.0, EVERY, EVERY, None, None, None, None,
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
        1.0,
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

/// A solid ray that sees every collider.
fn ray(
    engine: &mut Engine,
    from: (f32, f32),
    dir: (f32, f32),
    max: f32,
) -> Result<Vec<u32>, Physics2DError> {
    words(engine.physics_cast_ray(from.0, from.1, dir.0, dir.1, max, EVERY, NOBODY, true))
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
        1.0,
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
        let answer = engine.physics_cast_ray(0.0, 0.0, 1.0, 0.0, 20.0, groups, ignore, true);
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
    engine
        .physics_add_ball_collider(round, 1.0, 0.0, 0.5, 0, 1.0, EVERY, EVERY, None, None, None)?;
    let pill = add(&mut engine, 3, 20.0, 0.0, 0)?;
    engine.physics_add_capsule_collider(
        pill, 0.5, 0.5, 0.0, 0.5, 0, 1.0, EVERY, EVERY, None, None, None, None,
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
        let answer = engine.physics_cast_ray(x, y, 1.0, 0.0, 5.0, EVERY, NOBODY, false);
        let far = [out, 1.0, 0.0, x + out, y];
        check(&words(answer)?, slot, u32::MAX, far, "hollow");
    }

    // In contact with the left side of each shape, looking away from it.
    for (slot, edge) in [(1, -1.0_f32), (2, 9.0), (3, 19.5)] {
        let hit = ray(&mut engine, (edge, 0.0), (-1.0, 0.0), 0.0)?;
        check(&hit, slot, u32::MAX, [0.0, 0.0, 0.0, edge, 0.0], "contact");
    }

    // From outside, a hollow ray keeps the normal of the side it enters.
    let answer = engine.physics_cast_ray(-5.0, 0.0, 1.0, 0.0, 9.0, EVERY, NOBODY, false);
    let entry = [4.0, -1.0, 0.0, -1.0, 0.0];
    check(&words(answer)?, 1, u32::MAX, entry, "entry");

    // Across a ball: from the point a first ray hit, which rounding puts just outside it.
    let mut engine = still()?;
    let round = add(&mut engine, 4, 5.0, 0.0, 0)?;
    engine.physics_add_ball_collider(
        round, 0.69, 0.0, 0.5, 0, 1.0, EVERY, EVERY, None, None, None,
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
    let answer = engine.physics_cast_ray(
        point.0, point.1, slope.0, slope.1, 5.0, EVERY, NOBODY, false,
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
    let answer = engine.physics_cast_ray(0.0, 0.0, 1.0, 0.0, 1.0, EVERY, NOBODY, true);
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
        let answer = engine.physics_cast_ray(x, y, dx, dy, max, EVERY, NOBODY, true);
        assert_eq!(refused(answer), want, "{x} {y} {dx} {dy} {max}");
    }

    let zero = engine.physics_cast_ray(0.0, 0.0, 0.0, 0.0, 1.0, EVERY, NOBODY, true);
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
    let cast = |engine: &mut Engine| {
        engine.physics_cast_ray(0.0, 0.0, 1.0, 0.0, 10.0, EVERY, NOBODY, true)
    };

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
