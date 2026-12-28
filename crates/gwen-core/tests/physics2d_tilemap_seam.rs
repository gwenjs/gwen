//! A body slides across the seam of two tilemap chunks (#1987). A side of a chunk box that
//! another chunk covers holds nothing; a bare one holds as before.
//!
//! Native only. Run with `--features physics2d`. Each scene is placed in a frame of its
//! surface: `u` runs along it, `v` goes into it, and `v = TOP` is the surface.

#![cfg(feature = "physics2d")]
#![allow(
    clippy::bool_assert_comparison,
    reason = "diff hygiene rejects a new assert! line"
)]

use gwen_core::physics2d::{
    BodyOptions, BodyType, ColliderOptions, CollisionGroups, Physics2DError, PhysicsMaterial,
    PhysicsWorld, MAX_WORLD_EXTENT,
};
use std::f32::consts::FRAC_PI_4;

type Res = Result<(), Physics2DError>;

const DT: f32 = 1.0 / 60.0;
const LENGTH_UNIT: f32 = 50.0;
const GRAVITY: f32 = 490.5;
const CHUNK: f32 = 512.0;
/// The surface of the chunks, and the thickness of most of them.
const TOP: f32 = 320.0;
const THICK: f32 = 32.0;
const HALF: f32 = 10.0;
const REST: f32 = TOP - HALF;
/// What a run may differ from the same run on one wide chunk, in world units.
const CLOSE: f32 = 0.5;
/// Over 150 units per second, a box from here stops at the seam of 512 without the fix.
const STUCK_U: f32 = 300.0;
const SPEED: f32 = 150.0;
const PSEUDO: u32 = 0x8000_0000;
/// The one dynamic body of the scenes that have one.
const HERO: u32 = 0;
const GROUND_GROUP: u32 = 1;
const BODY_GROUP: u32 = 2;
const OTHER_GROUP: u32 = 4;

/// Where the surface is, and so where gravity goes.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Side {
    Floor,
    Ceiling,
    Wall,
}

impl Side {
    /// From the frame of the surface to the world, and back: each map is its own inverse.
    fn map(self, u: f32, v: f32) -> (f32, f32) {
        match self {
            Side::Floor => (u, v),
            Side::Ceiling => (u, -v),
            Side::Wall => (v, u),
        }
    }

    fn half(self, hu: f32, hv: f32) -> (f32, f32) {
        match self {
            Side::Wall => (hv, hu),
            _ => (hu, hv),
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum Shape {
    /// A box with its rotation locked.
    Box,
    /// The same, turned 45 degrees: it stands on a corner.
    Turned,
    Ball,
    /// A box that turns.
    Free,
    /// A box of these half width and half height, its rotation locked.
    Upright(f32, f32),
    /// The same, turning.
    Loose(f32, f32),
}

/// A box of a chunk, from `from` to `to` along the surface and `thick` deep under `top`.
#[derive(Clone, Copy)]
struct Slab {
    from: f32,
    to: f32,
    top: f32,
    thick: f32,
}

fn slab(from: f32, to: f32) -> Slab {
    Slab {
        from,
        to,
        top: TOP,
        thick: THICK,
    }
}

fn deep(part: Slab) -> Slab {
    Slab {
        thick: 64.0,
        ..part
    }
}

/// The floor of the chunk `id`, from its left end to its right end.
fn full(id: u32) -> Slab {
    slab(id as f32 * CHUNK, (id + 1) as f32 * CHUNK)
}

fn world(side: Side) -> Result<PhysicsWorld, Physics2DError> {
    let (x, y) = side.map(0.0, GRAVITY);
    PhysicsWorld::with_length_unit(x, y, LENGTH_UNIT)
}

fn material(friction: f32, membership: u32, filter: u32) -> ColliderOptions {
    ColliderOptions {
        material: PhysicsMaterial {
            restitution: 0.0,
            friction,
        },
        groups: CollisionGroups { membership, filter },
        ..ColliderOptions::default()
    }
}

fn ground(friction: f32) -> ColliderOptions {
    material(friction, GROUND_GROUP, u32::MAX)
}

/// Bodies touch the ground only, so many of them run in one world.
fn mover(friction: f32) -> ColliderOptions {
    material(friction, BODY_GROUP, GROUND_GROUP)
}

fn add_slabs(
    world: &mut PhysicsWorld,
    side: Side,
    handle: u32,
    origin: f32,
    slabs: &[Slab],
    opts: ColliderOptions,
) -> Res {
    for (index, part) in slabs.iter().enumerate() {
        let mid = (part.from + part.to) * 0.5 - origin;
        let (offset_x, offset_y) = side.map(mid, part.top + part.thick * 0.5);
        let (hw, hh) = side.half((part.to - part.from) * 0.5, part.thick * 0.5);
        let opts = ColliderOptions {
            offset_x,
            offset_y,
            collider_id: index as u32,
            ..opts
        };
        world.add_box_collider(handle, hw, hh, opts)?;
    }
    Ok(())
}

/// Loads the chunk `id`: its body at the origin of the chunk, its boxes by their offsets.
fn load(
    world: &mut PhysicsWorld,
    side: Side,
    id: u32,
    slabs: &[Slab],
    opts: ColliderOptions,
) -> Res {
    let origin = id as f32 * CHUNK;
    let (x, y) = side.map(origin, 0.0);
    let handle = world.load_tilemap_chunk_body(id, PSEUDO | id, x, y)?;
    add_slabs(world, side, handle, origin, slabs, opts)
}

/// `count` flat chunks side by side, or one chunk as wide as them.
fn flat(world: &mut PhysicsWorld, side: Side, count: u32, wide: bool, friction: f32) -> Res {
    if wide {
        let all = slab(0.0, count as f32 * CHUNK);
        return load(world, side, 0, &[all], ground(friction));
    }
    for id in 0..count {
        load(world, side, id, &[full(id)], ground(friction))?;
    }
    Ok(())
}

fn spawn(
    world: &mut PhysicsWorld,
    side: Side,
    slot: u32,
    (u, v): (f32, f32),
    shape: Shape,
    friction: f32,
) -> Res {
    let (x, y) = side.map(u, v);
    let handle = world.add_rigid_body(slot, x, y, BodyType::Dynamic, BodyOptions::default())?;
    match shape {
        Shape::Ball => world.add_ball_collider(handle, HALF, mover(friction))?,
        Shape::Upright(hw, hh) | Shape::Loose(hw, hh) => {
            let (hw, hh) = side.half(hw, hh);
            world.add_box_collider(handle, hw, hh, mover(friction))?;
        }
        _ => world.add_box_collider(handle, HALF, HALF, mover(friction))?,
    }
    if !matches!(shape, Shape::Free | Shape::Loose(..)) {
        world.lock_body_rotation(slot, true)?;
    }
    if shape == Shape::Turned {
        world.set_body_pose(slot, x, y, FRAC_PI_4);
    }
    Ok(())
}

/// The place of a body in the frame of the surface. A missing body fails every comparison.
fn at(world: &PhysicsWorld, side: Side, slot: u32) -> (f32, f32) {
    let (x, y, _) = world
        .get_position(slot)
        .unwrap_or((f32::NAN, f32::NAN, 0.0));
    side.map(x, y)
}

/// Sets the speed along the surface and keeps the one across it.
fn push(world: &mut PhysicsWorld, side: Side, slot: u32, speed: f32) {
    let (vx, vy) = world.get_linear_velocity(slot).unwrap_or((0.0, 0.0));
    let (_, across) = side.map(vx, vy);
    let (vx, vy) = side.map(speed, across);
    world.set_linear_velocity(slot, vx, vy);
}

/// Pushes the hero while it is before `until`, for `steps` steps. The greatest `u` it had.
fn drive(world: &mut PhysicsWorld, until: f32, steps: u32) -> Result<f32, Physics2DError> {
    let mut far = f32::MIN;
    for _ in 0..steps {
        if at(world, Side::Floor, HERO).0 < until {
            push(world, Side::Floor, HERO, SPEED);
        }
        world.step(DT)?;
        far = far.max(at(world, Side::Floor, HERO).0);
    }
    Ok(far)
}

/// [`drive`] with no fall, so a box goes on over a gap and meets the side past it.
fn hover(world: &mut PhysicsWorld, steps: u32) -> Result<f32, Physics2DError> {
    for _ in 0..steps {
        world.set_linear_velocity(HERO, SPEED, 0.0);
        world.step(DT)?;
    }
    Ok(at(world, Side::Floor, HERO).0)
}

fn near(value: f32, expected: f32) -> bool {
    (value - expected).abs() <= 1.0
}

/// How many of 60 boxes of 20 units, from `300 + 1.7 i` or mirrored going left, pass both seams.
fn pass_count(
    thick: &[f32],
    speed: f32,
    friction: f32,
    left: bool,
) -> Result<usize, Physics2DError> {
    let side = Side::Floor;
    let mut world = world(side)?;
    for (id, &thick) in thick.iter().enumerate() {
        let part = Slab {
            thick,
            ..full(id as u32)
        };
        load(&mut world, side, id as u32, &[part], ground(friction))?;
    }
    for i in 0..60 {
        let from = STUCK_U + i as f32 * 1.7;
        let u = if left { 3.0 * CHUNK - from } else { from };
        spawn(&mut world, side, i, (u, REST), Shape::Box, friction)?;
    }
    let way = if left { -1.0 } else { 1.0 };
    for _ in 0..(900.0 / speed * 60.0) as u32 {
        for i in 0..60 {
            push(&mut world, side, i, way * speed);
        }
        world.step(DT)?;
        let hop = (0..60).find(|&i| at(&world, side, i).1 < REST - CLOSE);
        assert_eq!(hop, None, "a box left the floor");
    }
    let past = |u: f32| {
        if left {
            u < CHUNK - HALF
        } else {
            u > 2.0 * CHUNK + HALF
        }
    };
    Ok((0..60).filter(|&i| past(at(&world, side, i).0)).count())
}

#[test]
fn a_sliding_box_crosses_every_flush_seam() -> Res {
    let mut passed = Vec::new();
    for speed in [150.0, 300.0] {
        for friction in [0.0, 0.5] {
            passed.push(pass_count(&[THICK; 4], speed, friction, false)?);
        }
    }
    assert_eq!(passed, [60; 4]);
    Ok(())
}

#[test]
fn a_sliding_box_crosses_seams_of_unequal_thickness() -> Res {
    let mut passed = Vec::new();
    for thick in [[16.0, 32.0, 16.0, 32.0], [32.0, 16.0, 32.0, 16.0]] {
        for left in [false, true] {
            passed.push(pass_count(&thick, SPEED, 0.5, left)?);
        }
    }
    assert_eq!(passed, [60; 4]);
    Ok(())
}

/// What a slide over two seams did, next to the same slide on one wide chunk.
#[derive(Debug, Default)]
struct Slide {
    /// Bodies that ended past both seams.
    passed: usize,
    /// Bodies seen on the surface at both seams.
    touched: usize,
    /// The greatest gap to the wide run, on either axis, at any step.
    worst: f32,
}

fn slide(side: Side, shape: Shape) -> Result<Slide, Physics2DError> {
    let mut split = world(side)?;
    let mut wide = world(side)?;
    flat(&mut split, side, 4, false, 0.5)?;
    flat(&mut wide, side, 4, true, 0.5)?;
    for i in 0..60 {
        let from = (STUCK_U + i as f32 * 1.7, REST);
        spawn(&mut split, side, i, from, shape, 0.5)?;
        spawn(&mut wide, side, i, from, shape, 0.5)?;
    }
    let mut seen = [[false; 2]; 60];
    let mut out = Slide::default();
    for _ in 0..360 {
        for world in [&mut split, &mut wide] {
            for i in 0..60 {
                push(world, side, i, SPEED);
            }
            world.step(DT)?;
        }
        for i in 0..60 {
            let (u, v) = at(&split, side, i);
            let (wide_u, wide_v) = at(&wide, side, i);
            out.worst = out.worst.max((u - wide_u).abs()).max((v - wide_v).abs());
            for (seam, seen) in [CHUNK, 2.0 * CHUNK].into_iter().zip(&mut seen[i as usize]) {
                *seen |= (u - seam).abs() < 3.0 && (v - REST).abs() < CLOSE;
            }
        }
    }
    let past = |i: u32| at(&split, side, i).0 > 2.0 * CHUNK + HALF;
    out.passed = (0..60).filter(|&i| past(i)).count();
    out.touched = seen.iter().filter(|seen| seen[0] && seen[1]).count();
    Ok(out)
}

fn same_as_wide(out: &Slide) -> bool {
    out.passed == 60 && out.touched == 60 && out.worst <= CLOSE
}

#[test]
fn a_ball_and_a_free_box_cross_floor_seams() -> Res {
    for shape in [Shape::Ball, Shape::Free] {
        let out = slide(Side::Floor, shape)?;
        assert_eq!(same_as_wide(&out), true, "{shape:?}: {out:?}");
    }
    Ok(())
}

#[test]
fn a_box_crosses_ceiling_and_wall_seams() -> Res {
    for side in [Side::Ceiling, Side::Wall] {
        let out = slide(side, Shape::Free)?;
        assert_eq!(same_as_wide(&out), true, "{side:?}: {out:?}");
    }
    Ok(())
}

/// Drives a body over the covered seam of 512 into what stands at `face`, in the third chunk.
/// A crate is lifted and turned just before it. Returns the last `u` and the greatest.
fn into(third: &[Slab], face: f32, crated: bool) -> Result<(f32, f32), Physics2DError> {
    let side = Side::Floor;
    let mut world = world(side)?;
    flat(&mut world, side, 2, false, 0.5)?;
    load(&mut world, side, 2, third, ground(0.5))?;
    let shape = if crated { Shape::Free } else { Shape::Box };
    spawn(&mut world, side, HERO, (STUCK_U, REST), shape, 0.5)?;
    let mut far = f32::MIN;
    if crated {
        let stop = face - 60.0;
        far = drive(&mut world, stop, ((stop - STUCK_U) / 2.5) as u32)?;
        let (u, v) = at(&world, side, HERO);
        world.set_body_pose(HERO, u, v - 8.0, 0.6);
    }
    // No push at the face: the friction of a pushed box would carry it up the face.
    far = far.max(drive(&mut world, face - 30.0, 600)?);
    Ok((at(&world, side, HERO).0, far))
}

/// The same at a length unit of 1: chunks of 16 m, a step of 1 m on the seam, a box of 0.4 m.
fn into_a_step_of_metres() -> Result<(f32, f32), Physics2DError> {
    let side = Side::Floor;
    let mut world = PhysicsWorld::with_length_unit(0.0, 9.81, 1.0)?;
    for (id, top) in [10.0, 10.0, 9.9].into_iter().enumerate() {
        let from = id as f32 * 16.0;
        let handle = world.load_tilemap_chunk_body(id as u32, PSEUDO | id as u32, from, 0.0)?;
        let part = Slab {
            from,
            to: from + 16.0,
            top,
            thick: 11.0 - top,
        };
        add_slabs(&mut world, side, handle, from, &[part], ground(0.5))?;
    }
    let handle = world.add_rigid_body(HERO, 6.0, 9.8, BodyType::Dynamic, BodyOptions::default())?;
    world.add_box_collider(handle, 0.2, 0.2, mover(0.5))?;
    world.lock_body_rotation(HERO, true)?;
    for _ in 0..900 {
        if at(&world, side, HERO).0 < 31.5 {
            push(&mut world, side, HERO, 3.0);
        }
        world.step(DT)?;
    }
    Ok(at(&world, side, HERO))
}

#[test]
fn a_wall_and_a_step_stop_a_body_past_a_covered_seam() -> Res {
    let raised = |from: f32, to: f32, high: f32| Slab {
        from,
        to,
        top: TOP - high,
        thick: high + THICK,
    };
    let step = |from, to| raised(from, to, THICK);
    let wall = |from| raised(from, from + THICK, 2.0 * THICK);
    let seam = 2.0 * CHUNK;
    let past = seam + 176.0;
    let scenes = [
        ("step on the seam", vec![step(seam, 3.0 * CHUNK)], seam),
        (
            "step past the seam",
            vec![slab(seam, past), step(past, 3.0 * CHUNK)],
            past,
        ),
        ("wall on the seam", vec![full(2), wall(seam)], seam),
        ("wall past the seam", vec![full(2), wall(past)], past),
    ];
    for (name, third, face) in &scenes {
        let (end, _) = into(third, *face, false)?;
        assert_eq!(near(end, face - HALF), true, "box, {name}: {end}");
        let (end, far) = into(third, *face, true)?;
        let held = far < *face && end > face - 3.0 * HALF;
        assert_eq!(held, true, "crate, {name}: {end}, {far}");
    }
    let (end, height) = into_a_step_of_metres()?;
    let stopped = (end - 31.8).abs() < 0.05 && (height - 9.8).abs() < 0.05;
    assert_eq!(stopped, true, "metres: {end}, {height}");
    Ok(())
}

/// Drops a body at `u` on the seam, lets it rest, then pushes it over the next seam.
fn dropped(
    side: Side,
    shape: Shape,
    u: f32,
    wide: bool,
) -> Result<[(f32, f32); 2], Physics2DError> {
    let mut world = world(side)?;
    flat(&mut world, side, 4, wide, 0.5)?;
    spawn(&mut world, side, HERO, (u, TOP - 30.0), shape, 0.5)?;
    for _ in 0..120 {
        world.step(DT)?;
    }
    let rest = at(&world, side, HERO);
    for _ in 0..240 {
        push(&mut world, side, HERO, SPEED);
        world.step(DT)?;
    }
    Ok([rest, at(&world, side, HERO)])
}

#[test]
fn a_body_dropped_on_a_seam_is_carried_and_slides_on() -> Res {
    let mut wrong = Vec::new();
    for side in [Side::Floor, Side::Ceiling, Side::Wall] {
        for shape in [Shape::Box, Shape::Ball, Shape::Turned] {
            for u in [CHUNK - 0.01, CHUNK, CHUNK + 0.01] {
                let [rest, end] = dropped(side, shape, u, false)?;
                let [wide_rest, _] = dropped(side, shape, u, true)?;
                let off = (rest.0 - wide_rest.0)
                    .abs()
                    .max((rest.1 - wide_rest.1).abs());
                let on = end.0 > 2.0 * CHUNK + HALF && end.1 < TOP;
                if !(off <= CLOSE && on) {
                    wrong.push((side, shape, u, rest, end));
                }
            }
        }
    }
    assert_eq!(wrong, []);
    Ok(())
}

/// Who owns the boxes of [`under_rows`].
#[derive(Clone, Copy, Debug, PartialEq)]
enum Ground {
    /// One chunk per row and column.
    Rows,
    /// One chunk per column, the rows as its boxes.
    Columns,
    /// One chunk as wide as the four.
    Wide,
}

/// Where a body at `(u, v)` ends in four columns of `rows` (their thicknesses, from the surface
/// down). Without `chunked`, the same boxes hang on ordinary bodies: what Rapier does alone.
fn under_rows(
    side: Side,
    ground_of: Ground,
    chunked: bool,
    rows: &[f32],
    shape: Shape,
    (u, v): (f32, f32),
) -> Result<(f32, f32), Physics2DError> {
    let mut world = world(side)?;
    // The hero has the slot 0.
    let mut id = 1;
    let wide = ground_of == Ground::Wide;
    for column in 0..if wide { 1 } else { 4 } {
        let origin = column as f32 * CHUNK;
        let (x, y) = side.map(origin, 0.0);
        let mut top = TOP;
        let mut handle = None;
        for &thick in rows {
            let part = Slab {
                top,
                thick,
                ..if wide {
                    slab(0.0, 4.0 * CHUNK)
                } else {
                    full(column)
                }
            };
            top += thick;
            if handle.is_none() || ground_of == Ground::Rows {
                handle = Some(if chunked {
                    world.load_tilemap_chunk_body(id, PSEUDO | id, x, y)?
                } else {
                    world.add_rigid_body(id, x, y, BodyType::Fixed, BodyOptions::default())?
                });
                id += 1;
            }
            let handle = handle.unwrap_or_default();
            add_slabs(&mut world, side, handle, origin, &[part], ground(0.5))?;
        }
    }
    spawn(&mut world, side, HERO, (u, v), shape, 0.5)?;
    for _ in 0..600 {
        world.step(DT)?;
    }
    Ok(at(&world, side, HERO))
}

type Case = (Ground, &'static [f32], Shape, f32, f32, bool);

/// A buried body is left to Rapier: it stays in the map, and ends on the surface only if `back`,
/// as on ordinary bodies. Not equal to the bit: a pair without a hook keeps its old contacts.
#[test]
fn a_buried_body_is_left_to_rapier() -> Res {
    use Ground::{Columns, Rows};
    use Shape::{Ball, Box, Free, Loose, Turned};
    let mut cases: Vec<Case> = Vec::new();
    // One floor 64 thick: a shallow one comes out, a deep one stays in.
    for shape in [Box, Ball, Turned, Free] {
        for (off, deep, back) in [(-14.0, 12.0, true), (14.0, 16.0, true), (0.0, 12.0, true)] {
            // On the seam, only the turned shallow one ends the same with and without the hook.
            if off != 0.0 || shape == Turned {
                cases.push((Rows, &[64.0], shape, off, REST + deep, back));
            }
        }
        let deep = [-14.0, -3.0, 0.0, 14.0];
        cases.extend(deep.map(|off| (Rows, &[64.0][..], shape, off, REST + 28.0, false)));
    }
    let under: [(&[f32], f32); 4] = [
        (&[16.0, 512.0], 350.0),
        (&[32.0, 512.0], 370.0),
        (&[16.0, 64.0], 348.0),
        (&[16.0, 512.0, 512.0], 350.0),
    ];
    for (rows, v) in under {
        cases.extend([0.0, 14.0, 200.0].map(|off| (Rows, rows, Box, off, v, false)));
    }
    cases.extend([
        (Columns, &[64.0, 16.0][..], Free, 0.0, 358.0, false),
        (Columns, &[64.0, 16.0], Box, 200.0, 358.0, false),
        (Columns, &[16.0, 16.0], Free, 3.0, 328.0, true),
        (Columns, &[16.0, 16.0], Free, 0.0, 332.0, true),
        (Columns, &[16.0, 16.0], Ball, -9.0, 332.0, false),
        (Columns, &[16.0, 16.0], Box, 200.0, 332.0, false),
        (Rows, &[32.0], Loose(8.0, 24.0), -6.0, 332.0, false),
        (Rows, &[32.0], Loose(8.0, 16.0), -5.1, 335.9, false),
        (Rows, &[16.0, 16.0], Loose(8.0, 16.0), -14.0, 332.0, false),
    ]);
    let mut wrong = Vec::new();
    for side in [Side::Floor, Side::Ceiling, Side::Wall] {
        for &(ground_of, rows, shape, off, v, back) in &cases {
            let from = (2.0 * CHUNK + off, v);
            let end = under_rows(side, ground_of, true, rows, shape, from)?;
            let alone = under_rows(side, ground_of, false, rows, shape, from)?;
            let bottom = TOP + rows.iter().sum::<f32>();
            let held = |v: f32| v < bottom && (v <= REST + CLOSE) == back;
            if !(held(end.1) && held(alone.1)) {
                wrong.push((side, rows, shape, from, end, alone));
            }
        }
    }
    assert_eq!(wrong, []);
    Ok(())
}

#[test]
fn an_upright_box_sunk_on_a_seam_comes_up_as_from_one_chunk() -> Res {
    let mut wrong = Vec::new();
    for (hw, hh) in [(8.0, 16.0), (10.0, 20.0), (9.0, 15.0)] {
        for off in [-9.0, -5.0, -1.0, 0.0, 1.0, 5.0, 9.0] {
            for deep in 1..=13 {
                let from = (2.0 * CHUNK + off, TOP - hh + deep as f32);
                let run = |ground_of, chunked| {
                    let shape = Shape::Upright(hw, hh);
                    under_rows(Side::Floor, ground_of, chunked, &[THICK], shape, from)
                };
                let end = run(Ground::Rows, true)?.1;
                let alone = run(Ground::Rows, false)?.1;
                let wide = run(Ground::Wide, true)?.1;
                // Where Rapier alone ends as from one chunk, so does the hook.
                if (alone - wide).abs() <= CLOSE && (end - wide).abs() > CLOSE {
                    wrong.push((hw, hh, off, deep, end, wide));
                }
            }
        }
    }
    assert_eq!(wrong, []);
    // A turning pole 100 tall, sunk with its middle over the surface, comes out.
    let shape = Shape::Loose(5.0, 50.0);
    let (from, rows) = ((2.0 * CHUNK + 6.0, 316.0), [8.0, 8.0, 512.0]);
    let pole = under_rows(Side::Floor, Ground::Rows, true, &rows, shape, from)?;
    assert_eq!(pole.1 < TOP, true, "pole: {pole:?}");
    Ok(())
}

/// The box of four chunks laid from `corner`, `steps` steps at `speed` from `(u, v)`: its
/// place after them, seen from `corner`.
fn from_corner(
    corner: (f32, f32),
    (u, v): (f32, f32),
    speed: f32,
    steps: u32,
) -> Result<(f32, f32), Physics2DError> {
    let side = Side::Floor;
    let mut world = world(side)?;
    for id in 0..4 {
        let origin = id as f32 * CHUNK;
        let (x, y) = (corner.0 + origin, corner.1);
        let handle = world.load_tilemap_chunk_body(id, PSEUDO | id, x, y)?;
        add_slabs(&mut world, side, handle, origin, &[full(id)], ground(0.5))?;
    }
    let from = (corner.0 + u, corner.1 + v);
    spawn(&mut world, side, HERO, from, Shape::Box, 0.5)?;
    for _ in 0..steps {
        push(&mut world, side, HERO, speed);
        world.step(DT)?;
    }
    let end = at(&world, side, HERO);
    Ok((end.0 - corner.0, end.1 - corner.1))
}

#[test]
fn a_seam_step_ends_at_the_world_limit_and_over_the_speed_cap() -> Res {
    // The last chunk but one ends on the limit. Coordinates there are a whole unit apart,
    // more than the tolerance of a flush side.
    let far = (MAX_WORLD_EXTENT - 3.0 * CHUNK, MAX_WORLD_EXTENT - 1000.0);
    let slid = from_corner(far, (CHUNK * 2.0 - 40.0, REST), SPEED, 30)?;
    assert_eq!(slid.0 > 2.0 * CHUNK + HALF, true, "far, slides: {slid:?}");
    assert_eq!(near(slid.1, REST), true, "far, height: {slid:?}");
    // Buried on a seam, on the limit: left there. Just past it: not stepped at all.
    let on = from_corner(far, (3.0 * CHUNK, REST + 28.0), 0.0, 60)?;
    assert_eq!(near(on.1, REST + 28.0), true, "on the limit: {on:?}");
    let past = (3.0 * CHUNK + 1.0, REST + 28.0);
    assert_eq!(from_corner(far, past, 0.0, 60)?, past);
    // 400 m/s is the cap, and a faster body goes at the cap.
    let cap = 400.0 * LENGTH_UNIT;
    let seam = CHUNK * 2.0;
    let fast = from_corner((0.0, 0.0), (seam - 40.0, REST), cap, 3)?;
    let faster = from_corner((0.0, 0.0), (seam - 40.0, REST), 2.0 * cap, 3)?;
    assert_eq!(fast.0 > seam + HALF, true, "at the cap: {fast:?}");
    assert_eq!(near(fast.1, REST), true, "at the cap, height: {fast:?}");
    assert_eq!(faster, fast);
    Ok(())
}

/// A box from [`STUCK_U`] over three chunks, the second one `second`.
fn three_chunks(second: Slab) -> Result<PhysicsWorld, Physics2DError> {
    let side = Side::Floor;
    let mut world = world(side)?;
    for (id, part) in [(0, full(0)), (1, second), (2, full(2))] {
        load(&mut world, side, id, &[deep(part)], ground(0.5))?;
    }
    spawn(&mut world, side, HERO, (STUCK_U, REST), Shape::Box, 0.5)?;
    Ok(world)
}

#[test]
fn a_neighbour_change_counts_from_the_next_step() -> Res {
    let seam = 2.0 * CHUNK;
    let mut world = three_chunks(slab(CHUNK, seam - 64.0))?;
    let end = hover(&mut world, 360)?;
    assert_eq!(near(end, seam - HALF), true, "loaded with a hole: {end}");
    world.unload_tilemap_chunk_body(1)?;
    load(&mut world, Side::Floor, 1, &[deep(full(1))], ground(0.5))?;
    let end = hover(&mut world, 60)?;
    assert_eq!(end > seam + HALF, true, "loaded again: {end}");

    // Stepped with the chunk in place, then without it.
    let mut world = three_chunks(full(1))?;
    hover(&mut world, 1)?;
    world.unload_tilemap_chunk_body(1)?;
    let end = hover(&mut world, 360)?;
    assert_eq!(near(end, seam - HALF), true, "unloaded: {end}");
    Ok(())
}

/// What the third of four chunks is, one of them narrow.
#[derive(Clone, Copy, Debug)]
enum Neighbour {
    Holds,
    RefusesByGroups,
    Sensor,
    OneWay,
    Disabled,
    /// Solid, with this membership and this filter.
    Grouped(u32, u32),
}

fn over(neighbour: Neighbour, width: f32) -> Result<f32, Physics2DError> {
    let side = Side::Floor;
    let mut world = world(side)?;
    flat(&mut world, side, 2, false, 0.5)?;
    let (from, edge) = (2.0 * CHUNK, 2.0 * CHUNK + width);
    let opts = match neighbour {
        Neighbour::RefusesByGroups => material(0.5, OTHER_GROUP, u32::MAX),
        Neighbour::Grouped(membership, filter) => material(0.5, membership, filter),
        Neighbour::OneWay => ColliderOptions {
            is_one_way: true,
            ..ground(0.5)
        },
        _ => ground(0.5),
    };
    load(&mut world, side, 2, &[deep(slab(from, edge))], opts)?;
    load(
        &mut world,
        side,
        3,
        &[deep(slab(edge, 4.0 * CHUNK))],
        ground(0.5),
    )?;
    match neighbour {
        Neighbour::Sensor => world.set_collider_sensor(PSEUDO | 2, 0, true)?,
        Neighbour::Disabled => world.set_collider_enabled(PSEUDO | 2, 0, false)?,
        _ => {}
    }
    spawn(&mut world, side, HERO, (STUCK_U, REST), Shape::Box, 0.5)?;
    hover(&mut world, 360)
}

#[test]
fn a_neighbour_that_would_not_hold_does_not_cover() -> Res {
    // Whether a box stops at the side past a neighbour `width` wide.
    let stops =
        |neighbour, width| over(neighbour, width).map(|end| near(end, 2.0 * CHUNK + width - HALF));
    let end = over(Neighbour::Holds, 64.0)?;
    assert_eq!(
        end > 2.0 * CHUNK + 64.0 + HALF,
        true,
        "a neighbour that holds: {end}"
    );
    for neighbour in [
        Neighbour::RefusesByGroups,
        Neighbour::Sensor,
        Neighbour::Disabled,
    ] {
        assert_eq!(stops(neighbour, 64.0)?, true, "{neighbour:?}");
    }
    // A one-way neighbour carries the box, which then meets the side only when a step ends just
    // short of it: the three widths are spread over one step of 2.5 units.
    let mut stopped = false;
    for width in [64.0, 64.8, 65.6] {
        stopped |= stops(Neighbour::OneWay, width)?;
    }
    assert_eq!(stopped, true, "OneWay");
    Ok(())
}

#[test]
fn one_side_link_covers() -> Res {
    let width = 64.0;
    let past = 2.0 * CHUNK + width + HALF;
    // The neighbour lists the body, then the body lists the neighbour.
    for neighbour in [
        Neighbour::Grouped(OTHER_GROUP, BODY_GROUP),
        Neighbour::Grouped(GROUND_GROUP, 0),
    ] {
        let end = over(neighbour, width)?;
        assert_eq!(end > past, true, "{neighbour:?}: {end}");
    }
    let end = over(Neighbour::Grouped(OTHER_GROUP, OTHER_GROUP), width)?;
    assert_eq!(near(end, past - 2.0 * HALF), true, "no side: {end}");
    Ok(())
}

/// Two boxes flush at 512: of two chunks, of two ordinary bodies, or of one chunk.
fn flush(chunks: bool, one_body: bool) -> Result<f32, Physics2DError> {
    let side = Side::Floor;
    let mut world = world(side)?;
    let parts = [full(0), full(1)];
    if one_body {
        load(&mut world, side, 0, &parts, ground(0.5))?;
    } else if chunks {
        flat(&mut world, side, 2, false, 0.5)?;
    } else {
        for (slot, part) in (1..).zip(parts) {
            let kind = BodyType::Fixed;
            let handle = world.add_rigid_body(slot, 0.0, 0.0, kind, BodyOptions::default())?;
            add_slabs(&mut world, side, handle, 0.0, &[part], ground(0.5))?;
        }
    }
    spawn(&mut world, side, HERO, (STUCK_U, REST), Shape::Box, 0.5)?;
    drive(&mut world, f32::MAX, 180)
}

/// Where a box dropped on a one-way slab ends, on a chunk or on an ordinary body.
fn landed(chunk: bool) -> Result<f32, Physics2DError> {
    let side = Side::Floor;
    let mut world = world(side)?;
    let opts = ColliderOptions {
        is_one_way: true,
        ..ground(0.5)
    };
    if chunk {
        load(&mut world, side, 0, &[full(0)], opts)?;
    } else {
        let kind = BodyType::Fixed;
        let handle = world.add_rigid_body(1, 0.0, 0.0, kind, BodyOptions::default())?;
        add_slabs(&mut world, side, handle, 0.0, &[full(0)], opts)?;
    }
    spawn(&mut world, side, HERO, (100.0, TOP - 60.0), Shape::Box, 0.5)?;
    for _ in 0..180 {
        world.step(DT)?;
    }
    Ok(at(&world, side, HERO).1)
}

#[test]
fn only_chunk_seams_change_and_a_one_way_chunk_box_holds() -> Res {
    for chunk in [false, true] {
        let v = landed(chunk)?;
        assert_eq!(near(v, REST), true, "one-way, chunk {chunk}: {v}");
    }
    let ordinary = flush(false, false)?;
    assert_eq!(near(ordinary, CHUNK - HALF), true, "ordinary: {ordinary}");
    let one_chunk = flush(true, true)?;
    assert_eq!(one_chunk > CHUNK + HALF, true, "one chunk: {one_chunk}");
    let chunks = flush(true, false)?;
    assert_eq!(chunks > CHUNK + HALF, true, "two chunks: {chunks}");
    Ok(())
}

#[test]
fn inside_one_chunk_only_what_is_bare_holds() -> Res {
    let side = Side::Floor;
    // A wall of 16 rows with a flat face at 128: 60 boxes fall along it, pressed to it.
    let row = |r: u32| Slab {
        top: r as f32 * THICK,
        ..slab(128.0, 256.0 + (r % 2) as f32 * 64.0)
    };
    let mut wall = world(side)?;
    let rows: Vec<Slab> = (0..16).map(row).collect();
    load(&mut wall, side, 0, &rows, ground(0.5))?;
    for i in 0..60 {
        let from = (117.0, 20.0 + i as f32 * 1.7);
        spawn(&mut wall, side, i, from, Shape::Box, 0.5)?;
    }
    for _ in 0..900 {
        for i in 0..60 {
            push(&mut wall, side, i, 10.0);
        }
        wall.step(DT)?;
    }
    let past = (0..60).filter(|&i| at(&wall, side, i).1 > 512.0).count();
    assert_eq!(past, 60);
    // A floor of two boxes with a step on each end, one of them low: each holds, the joint does not.
    let tile = |from: f32, high: f32| Slab {
        top: TOP - high,
        thick: high,
        ..slab(from, from + THICK)
    };
    let mut pit = world(side)?;
    let boxes = [
        slab(0.0, 256.0),
        slab(256.0, 512.0),
        tile(0.0, THICK),
        tile(480.0, 6.0),
    ];
    load(&mut pit, side, 0, &boxes, ground(0.5))?;
    spawn(&mut pit, side, HERO, (100.0, REST), Shape::Box, 0.5)?;
    for (speed, face) in [(SPEED, 480.0 - HALF), (-SPEED, THICK + HALF)] {
        for _ in 0..300 {
            push(&mut pit, side, HERO, speed);
            pit.step(DT)?;
        }
        let end = at(&pit, side, HERO);
        let held = near(end.0, face) && near(end.1, REST);
        assert_eq!(held, true, "corner at {face}: {end:?}");
    }
    Ok(())
}
