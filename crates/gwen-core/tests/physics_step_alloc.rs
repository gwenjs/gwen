//! `physics_step` allocates at most one 64-byte block after the pose scratch has been warmed up.
//!
//! Native only, and only with `physics2d`. `verify-red` runs this target
//! without that feature, so the file is empty in that run.

#![cfg(not(target_arch = "wasm32"))]
#![cfg(feature = "physics2d")]
#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::unreachable,
    clippy::todo,
    clippy::unimplemented,
    clippy::bool_assert_comparison,
    reason = "test-only code"
)]

use std::alloc::{GlobalAlloc, Layout, System};
use std::cell::Cell;
use std::sync::Mutex;

use gwen_core::bindings::Engine;
use gwen_core::physics2d::{
    BodyOptions, BodyType, ColliderOptions, Physics2DError, PhysicsMaterial, PhysicsWorld,
};

struct CountingAlloc;

static LOCK: Mutex<()> = Mutex::new(());

thread_local! {
    /// Allocations made by this thread. `Cell<usize>` has no destructor and a `const`
    /// initializer, so reading or writing it never allocates inside the allocator.
    static ALLOCS: Cell<usize> = const { Cell::new(0) };
    /// Largest layout size seen since the last reset. Same `const` init as `ALLOCS`.
    static MAX_LAYOUT: Cell<usize> = const { Cell::new(0) };
}

fn note_layout(bytes: usize) {
    ALLOCS.with(|count| count.set(count.get() + 1));
    MAX_LAYOUT.with(|max_bytes| {
        if bytes > max_bytes.get() {
            max_bytes.set(bytes);
        }
    });
}

fn hold_lock() -> std::sync::MutexGuard<'static, ()> {
    match LOCK.lock() {
        Ok(guard) => guard,
        Err(poison) => poison.into_inner(),
    }
}

// SAFETY: forwards to the system allocator and only counts calls. The test process is the only user.
unsafe impl GlobalAlloc for CountingAlloc {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        note_layout(layout.size());
        // SAFETY: `layout` is the layout the caller passed to this allocator.
        unsafe { System.alloc(layout) }
    }

    unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
        // SAFETY: `ptr` and `layout` are the pair this allocator returned.
        unsafe { System.dealloc(ptr, layout) }
    }

    unsafe fn realloc(&self, ptr: *mut u8, layout: Layout, new_size: usize) -> *mut u8 {
        note_layout(new_size);
        // SAFETY: `ptr` and `layout` are the pair this allocator returned.
        unsafe { System.realloc(ptr, layout, new_size) }
    }
}

#[global_allocator]
static GLOBAL: CountingAlloc = CountingAlloc;

fn allocs_during(body: impl FnOnce()) -> (usize, usize) {
    ALLOCS.with(|count| count.set(0));
    MAX_LAYOUT.with(|max_bytes| max_bytes.set(0));
    body();
    (ALLOCS.with(Cell::get), MAX_LAYOUT.with(Cell::get))
}

const BODIES: u32 = 8;

fn world_with_dynamic_bodies() -> Result<Engine, Physics2DError> {
    let mut engine = Engine::new(BODIES).map_err(Physics2DError::Core)?;
    engine.physics_init(0.0, -9.81, BODIES, None)?;
    engine.physics_set_transform_checks(1);
    for index in 0..BODIES {
        let id = engine.create_entity().map_err(Physics2DError::Core)?;
        engine.add_entity_transform(id.index(), 0.0, 10.0, 0.0, 1.0, 1.0)?;
        let (kind, x, y) = (1 + (index % 2) as u8, Some(0.0), Some(10.0));
        engine
            .physics_add_rigid_body(index, x, y, kind, 1.0, 1.0, 0.0, 0.0, 0.0, 0.0, None, None)?;
    }
    Ok(engine)
}

/// Rapier 0.36.1 builds one `Vec` of `num_workers` `PaddedCursor` values
/// (`#[repr(align(64))]`) on every step.
///
/// `rapier2d-0.36.1` `src/dynamics/solver/staged_island_solver/init.rs:618` calls
/// `StageSync::new`. The `Vec` is `sync.rs:60-62`. Without `parallel`, `init.rs:659`
/// keeps `num_workers == 1`, so the block is 64 bytes. The same lines are in
/// `rapier3d-0.36.1`.
///
/// Debug builds also clone solver-graph tables.
/// `geometry/narrow_phase/solver_graph.rs:149` calls `debug_validate_body_qualify_info`,
/// whose `body_qualify_info.clone` is at `:706`. `force_event_pairs.clone` is at `:386`.
/// Both functions are `#[cfg(debug_assertions)]` (`:365` and `:704`). The same lines are in
/// `rapier3d-0.36.1`. This test is ignored while `debug_assertions` is on, so that clone is
/// not counted. Any other per-step allocation still fails.
///
/// Maintainer figure (D-RAP-3), 2026-10-27: 15 ns malloc+free against 4.6 µs per step (about 0.3 %).
/// Explicit maintainer override D-RAP-3. The threshold returns to 0 only from a measured
/// run on a Rapier release without the allocation.
#[test]
#[cfg_attr(
    debug_assertions,
    ignore = "debug builds clone solver-graph tables (rapier solver_graph.rs:386 and :706); release allows one block of at most 64 bytes"
)]
fn physics_step_allocates_at_most_one_small_block_per_worker_after_warmup(
) -> Result<(), Physics2DError> {
    let _guard = hold_lock();
    let mut engine = world_with_dynamic_bodies()?;
    engine.physics_step(0.1)?;
    // The measured step moves every kinematic body and finds one foreign write.
    for index in (1..BODIES).step_by(2) {
        engine.physics_set_kinematic_position(index, 1.0, 1.0, 0.0)?;
    }
    engine.set_entity_local_position(1, 9.0, 9.0);
    let mut stepped = 0u8;
    let (allocations, max_layout) = allocs_during(|| {
        stepped = u8::from(engine.physics_step(0.1).is_ok());
    });
    assert_eq!(stepped, 1);
    assert_eq!(engine.physics_take_transform_conflicts(), vec![1]);
    assert_eq!(
        allocations <= 1,
        true,
        "allocations {allocations}, max layout {max_layout}"
    );
    assert_eq!(
        max_layout <= 64,
        true,
        "allocations {allocations}, max layout {max_layout}"
    );
    Ok(())
}

const DT: f32 = 1.0 / 60.0;

/// A world with no gravity and 40 balls of radius 0.1, 20 apart, made with `opts`.
fn ball_world(ccd: bool, opts: fn(u32) -> BodyOptions) -> Result<PhysicsWorld, Physics2DError> {
    let mut world = PhysicsWorld::new(0.0, 0.0);
    world.set_global_ccd_enabled(ccd);
    for slot in 0..40 {
        let x = slot as f32 * 20.0;
        let handle = world.add_rigid_body(slot, x, 0.0, BodyType::Dynamic, opts(slot))?;
        world.add_ball_collider(handle, 0.1, ColliderOptions::default())?;
    }
    Ok(world)
}

/// 39 fast balls with their own CCD and one slow ball with none.
fn one_slow_among_own(slot: u32) -> BodyOptions {
    let own = slot < 39;
    BodyOptions {
        initial_velocity: (0.0, if own { 50.0 } else { 1.0 }),
        ccd_enabled: own.then_some(true),
        ..BodyOptions::default()
    }
}

/// Balls with no CCD option that all slow below 3, half their thickness a step, at once.
fn slowing(_slot: u32) -> BodyOptions {
    BodyOptions {
        linear_damping: 5.0,
        initial_velocity: (0.0, 4.5),
        ..BodyOptions::default()
    }
}

fn step_allocations(world: &mut PhysicsWorld) -> Result<usize, Physics2DError> {
    let mut stepped = Ok(());
    let (allocations, _) = allocs_during(|| stepped = world.step(DT));
    stepped.map(|()| allocations)
}

/// Whether a ball at 300 passes a thin dynamic wall with no option, in a world with the value on.
fn ball_passes_wall() -> Result<bool, Physics2DError> {
    let mut world = PhysicsWorld::new(0.0, 0.0);
    world.set_global_ccd_enabled(true);
    let fast = BodyOptions {
        initial_velocity: (300.0, 0.0),
        ..BodyOptions::default()
    };
    let ball = world.add_rigid_body(1, 0.0, 0.0, BodyType::Dynamic, fast)?;
    world.add_ball_collider(ball, 0.1, ColliderOptions::default())?;
    let wall = world.add_rigid_body(2, 7.5, 0.0, BodyType::Dynamic, BodyOptions::default())?;
    world.add_box_collider(wall, 0.05, 2.0, ColliderOptions::default())?;
    for _ in 0..4 {
        world.step(DT)?;
    }
    let x = |slot| world.get_position(slot).map(|pose| pose.0);
    Ok(x(1) > x(2))
}

/// The CCD rule of the world value, with no contact, step by step against the value off.
///
/// Its own buffer is sized when a body is added, so no step allocates more for it. A step where
/// bodies gain or lose CCD writes on them, and Rapier empties its list of modified bodies at
/// each step (`rapier2d-0.36.1` `rigid_body_set.rs:113` and `:307`): that list grows again.
/// Maintainer exception, 2026-12-25: at most 5 more for 40 bodies in that step.
#[test]
#[cfg_attr(
    debug_assertions,
    ignore = "debug builds clone solver-graph tables (rapier solver_graph.rs:386 and :706)"
)]
fn world_ccd_step_allocations() -> Result<(), Physics2DError> {
    let _guard = hold_lock();
    let mut on = ball_world(true, one_slow_among_own)?;
    let mut off = ball_world(false, one_slow_among_own)?;
    for step in 1..=12 {
        let (with, without) = (step_allocations(&mut on)?, step_allocations(&mut off)?);
        assert_eq!(
            with <= without,
            true,
            "own balls, step {step}: {with} allocations on, {without} off"
        );
    }

    let mut on = ball_world(true, slowing)?;
    let mut off = ball_world(false, slowing)?;
    let mut losing = None;
    for step in 1..=12 {
        let speed = on.get_linear_velocity(0).map(|velocity| velocity.1);
        if losing.is_none() && speed <= Some(3.0) {
            losing = Some(step);
        }
        let allowed = if losing == Some(step) { 5 } else { 0 };
        let (with, without) = (step_allocations(&mut on)?, step_allocations(&mut off)?);
        assert_eq!(
            with <= without + allowed,
            true,
            "slowing balls, step {step}: {with} allocations on, {without} off"
        );
    }
    assert_eq!(losing.is_some(), true, "the balls never slowed below 3");

    assert_eq!(ball_passes_wall()?, false);
    Ok(())
}

/// 340 lanes, 20 apart in y, of the scene of #1796: two walls, a thin sensor and a fast ball.
fn merge_lanes() -> Result<PhysicsWorld, Physics2DError> {
    let mut world = PhysicsWorld::new(0.0, 0.0);
    let material = PhysicsMaterial {
        restitution: 1.0,
        ..PhysicsMaterial::default()
    };
    let opts = |is_sensor| ColliderOptions {
        is_sensor,
        material,
        ..ColliderOptions::default()
    };
    for lane in 0..340 {
        let y = lane as f32 * 20.0;
        for (part, x, hw, sensor) in [
            (0, -0.5, 0.05, false),
            (1, 0.5, 0.05, false),
            (2, 0.25, 0.02, true),
        ] {
            let slot = lane * 4 + part;
            let body = world.add_rigid_body(slot, x, y, BodyType::Fixed, BodyOptions::default())?;
            world.add_box_collider(body, hw, 5.0, opts(sensor))?;
        }
        let fast = BodyOptions {
            initial_velocity: (220.0, 0.0),
            ..BodyOptions::default()
        };
        let ball = world.add_rigid_body(lane * 4 + 3, 0.0, y, BodyType::Dynamic, fast)?;
        world.add_ball_collider(ball, 0.1, opts(false))?;
    }
    Ok(world)
}

#[test]
#[cfg_attr(
    debug_assertions,
    ignore = "debug builds clone solver-graph tables (rapier solver_graph.rs:386 and :706)"
)]
fn no_step_allocates_more_with_the_merge_on() -> Result<(), Physics2DError> {
    let _guard = hold_lock();
    let mut on = merge_lanes()?;
    on.set_event_coalescing(true);
    let mut off = merge_lanes()?;
    for step in 0..6 {
        let (with, without) = (step_allocations(&mut on)?, step_allocations(&mut off)?);
        assert_eq!(
            with <= without,
            true,
            "step {step}: {with} allocations on, {without} off"
        );
        let merged = on.take_events_merged();
        if step == 1 {
            // Two new pairs a lane enter the table at once.
            assert_eq!(off.collision_event_count(), 680);
            assert_eq!(merged, false);
        }
        if step == 2 {
            assert_eq!(merged, true, "step 2 merges");
        }
    }
    Ok(())
}
