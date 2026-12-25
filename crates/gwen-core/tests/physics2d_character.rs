//! `physics_move_character` through a real `Engine`. Each scene is written once, with x forward
//! and y up, and played to the right and to the left, with Y up and down: the four answers agree.
//! Miri plays the first of the four only, and the box only.
//!
//! Native only. `verify-red` runs this target without `--features physics2d`.

#![cfg(feature = "physics2d")]
#![allow(
    clippy::bool_assert_comparison,
    reason = "diff hygiene rejects a new assert! line"
)]

use gwen_core::bindings::Engine;
use gwen_core::physics2d::body_record::*;
use gwen_core::physics2d::Physics2DError;

#[path = "support/pose.rs"]
mod pose;

type Fallible = Result<(), Physics2DError>;
type Trace = Vec<f32>;

const DT: f32 = 1.0 / 60.0;
const EVERY: u32 = u32::MAX;
const NONE: u32 = u32::MAX;
/// The centre of a hero of height 1 that stands on the floor at 0, its gap of 1% above it.
const REST: f32 = 0.51;

#[derive(Clone, Copy, Debug)]
enum Shape {
    /// 0.6 wide, 1 high.
    Box,
    /// Radius 0.3, 1 high.
    Capsule,
    /// The player of the example game: a box and two balls under it.
    Balls,
}
const SHAPES: [Shape; 3] = [Shape::Box, Shape::Capsule, Shape::Balls];

/// Every shape, or the box alone under Miri.
fn shapes() -> impl Iterator<Item = Shape> {
    SHAPES.into_iter().take(if cfg!(miri) { 1 } else { 3 })
}

/// What one move answered, in the frame of the scene.
struct Moved {
    grounded: f32,
    slot: u32,
    normal: (f32, f32),
    by: (f32, f32),
}

struct Scene {
    engine: Engine,
    /// 1 to the right, -1 to the left.
    side: f32,
    /// 1 with Y up, -1 with Y down.
    up: f32,
    unit: f32,
    limit: f32,
    step: f32,
    snap: f32,
}

impl Scene {
    fn new(side: f32, up: f32, unit: f32, gravity: f32) -> Result<Self, Physics2DError> {
        let mut engine = Engine::new(32).map_err(Physics2DError::Core)?;
        engine.physics_init(0.0, -gravity * up * unit, 32, Some(unit))?;
        Ok(Self {
            engine,
            side,
            up,
            unit,
            limit: 46.0_f32.to_radians(),
            step: 0.5,
            snap: 0.0,
        })
    }

    /// A point or an offset of the scene, in the world.
    fn at(&self, x: f32, y: f32) -> (f32, f32) {
        (self.side * x * self.unit, self.up * y * self.unit)
    }

    /// A body of `kind` with no collider, on a new entity: its slot and its handle.
    fn body(&mut self, kind: u8, x: f32, y: f32) -> Result<(u32, u32), Physics2DError> {
        let slot = self.engine.create_entity().map_err(Physics2DError::Core)?;
        let slot = slot.index();
        let (x, y) = self.at(x, y);
        let (x, y) = (Some(x), Some(y));
        let handle = self
            .engine
            .physics_add_rigid_body(slot, x, y, kind, 1.0, 0.0, 0.0, 0.0, 0.0, 0.0, None, None)?;
        Ok((slot, handle))
    }

    /// A kinematic body with no collider, placed and turned by its node: its slot and handle.
    fn noded(&mut self, x: f32, y: f32, turn: f32) -> Result<(u32, u32), Physics2DError> {
        let slot = self.engine.create_entity().map_err(Physics2DError::Core)?;
        let slot = slot.index();
        let (x, y) = self.at(x, y);
        self.engine
            .add_entity_transform(slot, x, y, turn * self.side * self.up, 1.0, 1.0)
            .map_err(Physics2DError::Core)?;
        let handle = self.engine.physics_add_rigid_body(
            slot, None, None, 2, 1.0, 0.0, 0.0, 0.0, 0.0, 0.0, None, None,
        )?;
        Ok((slot, handle))
    }

    /// A box collider, id `id`, of half sizes `hw`, `hh` at `offset` from its body.
    fn boxed(
        &mut self,
        handle: u32,
        (hw, hh): (f32, f32),
        offset: (f32, f32),
        id: u32,
        (sensor, groups): (u32, (u32, u32)),
    ) -> Fallible {
        let (ox, oy) = self.at(offset.0, offset.1);
        let (hw, hh) = (hw * self.unit, hh * self.unit);
        let (id, ox, oy, (mine, other)) = (Some(id), Some(ox), Some(oy), groups);
        self.engine.physics_add_box_collider(
            handle, hw, hh, 0.0, 0.5, sensor, 1.0, mine, other, id, ox, oy, None,
        )
    }

    /// A body of `kind` with one box from `x0` to `x1` and from `y0` to `y1`.
    fn block_of(
        &mut self,
        kind: u8,
        x: (f32, f32),
        y: (f32, f32),
        flags: (u32, (u32, u32)),
    ) -> Result<u32, Physics2DError> {
        let (slot, handle) = self.body(kind, (x.0 + x.1) / 2.0, (y.0 + y.1) / 2.0)?;
        let half = ((x.1 - x.0) / 2.0, (y.1 - y.0) / 2.0);
        self.boxed(handle, half, (0.0, 0.0), 0, flags)?;
        Ok(slot)
    }

    /// A fixed box.
    fn block(&mut self, x: (f32, f32), y: (f32, f32)) -> Result<u32, Physics2DError> {
        self.block_of(0, x, y, (0, (EVERY, EVERY)))
    }

    /// The floor, its top at 0.
    fn floor(&mut self) -> Result<u32, Physics2DError> {
        self.block((-10.0, 10.0), (-1.0, 0.0))
    }

    /// A fixed ramp whose top leaves `(x, 0)` towards the front, at `degrees` up or down.
    fn ramp(&mut self, x: f32, degrees: f32) -> Result<u32, Physics2DError> {
        let (sin, cos) = degrees.to_radians().sin_cos();
        let centre = (x + 3.0 * cos + 0.5 * sin, 3.0 * sin - 0.5 * cos);
        let (slot, handle) = self.body(0, centre.0, centre.1)?;
        self.boxed(handle, (3.0, 0.5), (0.0, 0.0), 0, (0, (EVERY, EVERY)))?;
        let turn = degrees.to_radians() * self.side * self.up;
        self.engine.set_entity_local_rotation(slot, turn);
        Ok(slot)
    }

    /// The colliders of a hero of height 1 on the body of `handle`.
    fn dress(&mut self, handle: u32, shape: Shape, groups: (u32, u32)) -> Fallible {
        let flags = (0, groups);
        match shape {
            Shape::Box => self.boxed(handle, (0.3, 0.5), (0.0, 0.0), 0, flags),
            Shape::Capsule => {
                let (radius, half) = (0.3 * self.unit, 0.2 * self.unit);
                let (id, (mine, other)) = (Some(0), groups);
                self.engine.physics_add_capsule_collider(
                    handle, radius, half, 0.0, 0.5, 0, 1.0, mine, other, id, None, None, None,
                )
            }
            Shape::Balls => {
                self.boxed(handle, (0.3, 0.35), (0.0, 0.15), 0, flags)?;
                for (id, x) in [(1, -0.1), (2, 0.1)] {
                    let (ox, oy) = self.at(x, -0.3);
                    let (id, ox, oy, (mine, other)) = (Some(id), Some(ox), Some(oy), groups);
                    let radius = 0.2 * self.unit;
                    self.engine.physics_add_ball_collider(
                        handle, radius, 0.0, 0.5, 0, 1.0, mine, other, id, ox, oy,
                    )?;
                }
                Ok(())
            }
        }
    }

    /// A kinematic hero, after the step that puts the scene in the world.
    fn hero(&mut self, shape: Shape, x: f32, y: f32) -> Result<u32, Physics2DError> {
        let (slot, handle) = self.body(2, x, y)?;
        self.dress(handle, shape, (EVERY, EVERY))?;
        self.engine.physics_step(DT)?;
        Ok(slot)
    }

    /// Writes the six numbers as JavaScript does, moves, and answers the six words.
    fn call(&mut self, slot: u32, numbers: [f32; 6]) -> Result<[u32; 6], Physics2DError> {
        let buffer = self.engine.physics_get_query_buffer_ptr();
        // SAFETY: the query buffer of a live engine is 17 words, and no reference to it is held.
        let words = unsafe { std::slice::from_raw_parts_mut(buffer, 6) };
        words.copy_from_slice(&numbers.map(f32::to_bits));
        let answer = self.engine.physics_move_character(slot)?;
        // SAFETY: the answer of a move is 6 words of the query buffer of this live engine.
        let words = unsafe { std::slice::from_raw_parts(answer, 6) };
        Ok(std::array::from_fn(|word| words[word]))
    }

    fn numbers(&self, dx: f32, dy: f32) -> [f32; 6] {
        let (dx, dy) = self.at(dx, dy);
        let (step, snap) = (self.step * self.unit, self.snap * self.unit);
        [dx, dy, DT, self.limit, step, snap]
    }

    /// One frame: the move, then the step.
    fn walk(&mut self, slot: u32, dx: f32, dy: f32) -> Result<Moved, Physics2DError> {
        let words = self.call(slot, self.numbers(dx, dy))?;
        self.engine.physics_step(DT)?;
        let float = |word: usize| f32::from_bits(words[word]);
        Ok(Moved {
            grounded: words[0] as f32,
            slot: words[1],
            normal: (self.side * float(2), self.up * float(3)),
            by: (
                self.side * float(4) / self.unit,
                self.up * float(5) / self.unit,
            ),
        })
    }

    /// Where the body of `slot` is, in the frame of the scene.
    fn place(&mut self, slot: u32) -> Result<(f32, f32), Physics2DError> {
        let world = pose::of(&mut self.engine, slot)?;
        Ok((
            self.side * world[0] / self.unit,
            self.up * world[1] / self.unit,
        ))
    }

    /// `frames` frames of the same move; the traced position and ground of the last one.
    fn play(&mut self, slot: u32, dx: f32, dy: f32, frames: u32) -> Result<Trace, Physics2DError> {
        let mut grounded = 0.0;
        for _ in 0..frames {
            grounded = self.walk(slot, dx, dy)?.grounded;
        }
        let (x, y) = self.place(slot)?;
        Ok(vec![x, y, grounded])
    }
}

/// Whether two traces agree to a thousandth of the hero.
fn close(a: &[f32], b: &[f32]) -> bool {
    a.len() == b.len() && a.iter().zip(b).all(|(a, b)| (a - b).abs() < 1.0e-3)
}

/// Plays `scene` to the right and to the left, with Y up and down, and answers the common trace.
fn mirrored(
    scene: impl Fn(&mut Scene) -> Result<Trace, Physics2DError>,
) -> Result<Trace, Physics2DError> {
    let ways = [(1.0, 1.0), (-1.0, 1.0), (1.0, -1.0), (-1.0, -1.0)];
    let mut first = Trace::new();
    for (side, up) in ways.into_iter().take(if cfg!(miri) { 1 } else { 4 }) {
        let trace = scene(&mut Scene::new(side, up, 1.0, 9.81)?)?;
        if first.is_empty() {
            first = trace;
        } else {
            let same = close(&first, &trace);
            assert_eq!(same, true, "side {side} up {up}: {first:?} {trace:?}");
        }
    }
    Ok(first)
}

/// The end of a walk from the floor towards a step `top` high that starts at x = 1.
fn at_step(
    shape: Shape,
    top: f32,
    (dx, dy): (f32, f32),
    frames: u32,
    add: impl Fn(&mut Scene) -> Fallible,
) -> Result<Trace, Physics2DError> {
    mirrored(|scene| {
        scene.floor()?;
        if top > 0.0 {
            scene.block((1.0, 6.0), (-1.0, top))?;
        }
        add(scene)?;
        let hero = scene.hero(shape, 0.6, REST)?;
        let mut grounded = 0.0;
        for _ in 0..frames {
            grounded = scene.walk(hero, dx, dy)?.grounded;
            if scene.place(hero)?.0 > 1.45 {
                break;
            }
        }
        let (x, y) = scene.place(hero)?;
        Ok(vec![x, y, grounded])
    })
}

#[test]
fn step_climb() -> Fallible {
    let nothing = |_: &mut Scene| Ok(());
    for shape in shapes() {
        for walk in [(0.004, 0.0), (0.04, -0.2), (0.15, 0.0), (0.15, -0.2)] {
            let end = at_step(shape, 0.4, walk, 300, nothing)?;
            let climbed = end[0] > 1.45 && (end[1] - 0.91).abs() < 0.02 && end[2] == 1.0;
            assert_eq!(climbed, true, "{shape:?} {walk:?}: {end:?}");
        }
        let high = at_step(shape, 0.6, (0.04, -0.2), 40, nothing)?;
        let ceiling = at_step(shape, 0.4, (0.04, -0.2), 40, |scene| {
            scene.block((-3.0, 6.0), (1.2, 2.0)).map(drop)
        })?;
        let without = at_step(shape, 0.4, (0.04, -0.2), 40, |scene| {
            scene.step = 0.0;
            Ok(())
        })?;
        let dynamic = at_step(shape, 0.0, (0.04, -0.2), 40, |scene| {
            let flags = (0, (EVERY, EVERY));
            scene.block_of(1, (1.0, 6.0), (0.0, 0.4), flags).map(drop)
        })?;
        for (case, end) in [high, ceiling, without, dynamic].iter().enumerate() {
            let stopped = end[0] < 0.71 && (end[1] - REST).abs() < 0.02;
            assert_eq!(stopped, true, "{shape:?} case {case}: {end:?}");
        }
        // In the air, falling and then jumping against the face of the step: no lift.
        for dy in [-0.02, 0.02] {
            let end = mirrored(|scene| {
                scene.floor()?;
                scene.block((1.0, 6.0), (-1.0, 0.4))?;
                let hero = scene.hero(shape, 0.69, 0.56)?;
                scene.play(hero, 0.04, dy, 1)
            })?;
            let same = close(&end, &[0.69, 0.56 + dy, 0.0]);
            assert_eq!(same, true, "{shape:?} {dy}: {end:?}");
        }
        // The corner 0.1 to 0.25 above the feet, over no floor or one more than a step under it,
        // falling, walking and jumping into it: no lift, never grounded.
        for (corner, dy) in [0.1, 0.2, 0.25]
            .iter()
            .flat_map(|c| [-0.01, -0.001, 0.02].map(|d| (c, d)))
        {
            for floor in [false, true] {
                let y = 0.9 - corner;
                let end = mirrored(|scene| {
                    if floor {
                        scene.block((-10.0, 10.0), (-1.2, -0.2))?;
                    }
                    scene.block((1.0, 6.0), (-1.0, 0.4))?;
                    let hero = scene.hero(shape, 0.69, y)?;
                    scene.play(hero, 0.1, dy, 2)
                })?;
                let low = end[1] < y + 2.0 * dy.max(0.0) + 1.0e-3 && end[2] == 0.0;
                assert_eq!(low, true, "{shape:?} {corner} {dy} {floor}: {end:?}");
            }
        }
    }
    Ok(())
}

#[test]
fn slope_limit() -> Fallible {
    for shape in shapes() {
        for degrees in [27.0_f32, 46.0] {
            let end = mirrored(|scene| {
                scene.floor()?;
                scene.ramp(1.0, degrees)?;
                let hero = scene.hero(shape, 0.5, REST)?;
                scene.play(hero, 0.03, -0.1, 60)
            })?;
            let rise = (end[0] - 1.3) * degrees.to_radians().tan();
            let climbed = (end[0] - 2.3).abs() < 0.03 && end[1] - REST > rise && end[2] == 1.0;
            assert_eq!(climbed, true, "{shape:?} {degrees}: {end:?}");
        }
        let steep = mirrored(|scene| {
            scene.floor()?;
            scene.ramp(1.0, 56.0)?;
            let hero = scene.hero(shape, 0.5, REST)?;
            scene.play(hero, 0.03, -0.1, 60)
        })?;
        let stopped = steep[0] < 1.0 && (steep[1] - REST).abs() < 0.05;
        assert_eq!(stopped, true, "{shape:?}: {steep:?}");
        let slid = mirrored(|scene| {
            scene.ramp(1.0, 56.0)?;
            let hero = scene.hero(shape, 2.0, 2.6)?;
            let mut trace = Trace::new();
            for _ in 0..20 {
                trace.push(scene.walk(hero, 0.0, -0.1)?.grounded);
            }
            let (x, y) = scene.place(hero)?;
            trace.extend([x, y]);
            Ok(trace)
        })?;
        assert_eq!(slid[..20], [0.0; 20], "{shape:?}: {slid:?}");
        let down = slid[20] < 1.8 && slid[21] < 1.8;
        assert_eq!(down, true, "{shape:?}: {slid:?}");
    }
    // The speed along the ground does not follow the fall speed, up or down.
    for degrees in [27.0, -27.0] {
        let [slow, fast] = [-0.02, -0.5].map(|dy| {
            mirrored(|scene| {
                scene.block((-10.0, 1.0), (-1.0, 0.0))?;
                scene.ramp(1.0, degrees)?;
                let hero = scene.hero(Shape::Box, 0.5, REST)?;
                scene.snap = 0.0;
                scene.play(hero, 0.02, dy, 60)
            })
        });
        let (slow, fast) = (slow?, fast?);
        let same = close(&slow, &fast) && (slow[0] - 1.7).abs() < 0.02;
        assert_eq!(same, true, "{degrees}: {slow:?} {fast:?}");
    }
    Ok(())
}

#[test]
fn ground_snap() -> Fallible {
    // A slope of 27 degrees down, then a step of 0.2 down.
    for slope in [true, false] {
        for shape in shapes() {
            let frames = |snap: f32| {
                mirrored(|scene| {
                    scene.block((-10.0, 1.0), (-1.0, 0.0))?;
                    if slope {
                        scene.ramp(1.0, -27.0)?;
                    } else {
                        scene.block((1.0, 10.0), (-1.2, -0.2))?;
                    }
                    let hero = scene.hero(shape, 0.5, REST)?;
                    scene.snap = snap;
                    let mut grounded = 0.0;
                    for _ in 0..30 {
                        grounded += scene.walk(hero, 0.077, -0.005)?.grounded;
                    }
                    Ok(vec![grounded, scene.place(hero)?.0])
                })
            };
            let (stuck, loose) = (frames(0.3)?, frames(0.0)?);
            assert_eq!(stuck[0], 30.0, "{shape:?} {slope}: {stuck:?}");
            assert_eq!(loose[0] < 29.0, true, "{shape:?} {slope}: {loose:?}");
        }
    }
    for (from, dy) in [(REST, 0.05), (REST + 0.2, -0.02)] {
        let end = mirrored(|scene| {
            scene.floor()?;
            let hero = scene.hero(Shape::Box, 0.0, from)?;
            scene.snap = 0.3;
            scene.play(hero, 0.0, dy, 1)
        })?;
        let same = close(&end, &[0.0, from + dy, 0.0]);
        assert_eq!(same, true, "not snapped: {end:?}");
    }
    Ok(())
}

/// Grounded, whether the slot is `ground`, and the normal.
fn answer(moved: &Moved, ground: u32) -> Trace {
    let named = f32::from(moved.slot == ground);
    vec![moved.grounded, named, moved.normal.0, moved.normal.1]
}

#[test]
fn ground_answer() -> Fallible {
    let flat = [1.0, 1.0, 0.0, 1.0];
    let (sin, cos) = 27.0_f32.to_radians().sin_cos();
    let floor = mirrored(|scene| {
        let floor = scene.floor()?;
        let hero = scene.hero(Shape::Box, 0.0, REST)?;
        Ok(answer(&scene.walk(hero, 0.0, -0.02)?, floor))
    })?;
    assert_eq!(close(&floor, &flat), true, "floor: {floor:?}");
    let slope = mirrored(|scene| {
        let ramp = scene.ramp(0.0, 27.0)?;
        let hero = scene.hero(Shape::Box, 2.0, 3.0)?;
        Ok(answer(&scene.walk(hero, 0.0, -3.0)?, ramp))
    })?;
    assert_eq!(
        close(&slope, &[1.0, 1.0, -sin, cos]),
        true,
        "slope: {slope:?}"
    );
    let wall = mirrored(|scene| {
        let floor = scene.floor()?;
        scene.block((1.0, 2.0), (0.0, 3.0))?;
        let hero = scene.hero(Shape::Box, 0.5, REST)?;
        scene.walk(hero, 0.5, -0.02)?;
        Ok(answer(&scene.walk(hero, 0.5, -0.02)?, floor))
    })?;
    assert_eq!(close(&wall, &flat), true, "by a wall: {wall:?}");
    let chunk = mirrored(|scene| {
        let (x, y) = scene.at(0.0, -0.5);
        let handle = scene
            .engine
            .physics_load_tilemap_chunk_body(7, 7 | 0x8000_0000, x, y)?;
        scene.boxed(handle, (5.0, 0.5), (0.0, 0.0), 0, (0, (EVERY, EVERY)))?;
        let hero = scene.hero(Shape::Box, 0.0, REST)?;
        Ok(answer(&scene.walk(hero, 0.0, -0.02)?, NONE))
    })?;
    assert_eq!(close(&chunk, &flat), true, "chunk: {chunk:?}");
    // In the air, in a jump, by a wall in the air.
    for (at, dx, dy) in [
        ((0.0, 3.0), 0.0, -0.02),
        ((0.0, REST), 0.0, 0.2),
        ((0.0, REST), 0.0, 0.001),
        ((0.69, 2.0), 0.05, -0.02),
    ] {
        let air = mirrored(|scene| {
            scene.floor()?;
            scene.block((1.0, 2.0), (0.0, 3.0))?;
            let hero = scene.hero(Shape::Box, at.0, at.1)?;
            let moved = scene.walk(hero, dx, dy)?;
            Ok(answer(&moved, NONE))
        })?;
        assert_eq!(air, [0.0, 1.0, 0.0, 0.0], "{at:?} {dy}");
    }
    // Beside the corner of a ledge, with no floor or one more than a step under it: it falls.
    for (shape, floor) in shapes().flat_map(|shape| [false, true].map(|floor| (shape, floor))) {
        // The side of the box clears the corner by the gap; a round bottom still reaches it.
        let x = if matches!(shape, Shape::Box) {
            -0.32
        } else {
            -0.305
        };
        let fall = mirrored(|scene| {
            if floor {
                scene.block((-10.0, 10.0), (-1.6, -0.6))?;
            }
            scene.block((0.0, 2.0), (-1.0, 0.0))?;
            let hero = scene.hero(shape, x, 0.6)?;
            let mut trace = Trace::new();
            for _ in 0..5 {
                trace.extend(answer(&scene.walk(hero, 0.0, -0.1)?, NONE));
            }
            trace.push(scene.place(hero)?.1);
            Ok(trace)
        })?;
        let free = fall[..20] == [0.0, 1.0, 0.0, 0.0].repeat(5)[..] && fall[20] < 0.2;
        assert_eq!(free, true, "{shape:?} {floor}: {fall:?}");
    }
    // With no gravity, up is +Y.
    let mut still = Scene::new(1.0, 1.0, 1.0, 0.0)?;
    let floor = still.floor()?;
    let hero = still.hero(Shape::Box, 0.0, REST)?;
    let moved = answer(&still.walk(hero, 0.0, -0.02)?, floor);
    assert_eq!(close(&moved, &flat), true, "no gravity: {moved:?}");
    Ok(())
}

#[test]
fn rest_no_slide() -> Fallible {
    for degrees in [0.0, 27.0] {
        for dy in [0.0, -0.001, -0.5] {
            for shape in shapes() {
                let drift = mirrored(|scene| {
                    scene.ramp(0.0, degrees)?;
                    let hero = scene.hero(shape, 2.0, 3.0)?;
                    scene.walk(hero, 0.0, -3.0)?;
                    let start = scene.place(hero)?;
                    let (mut drift, mut grounded) = (0.0_f32, 0.0);
                    for _ in 0..60 {
                        grounded += scene.walk(hero, 0.0, dy)?.grounded;
                        let now = scene.place(hero)?;
                        drift = drift.max((now.0 - start.0).hypot(now.1 - start.1));
                    }
                    Ok(vec![grounded, drift])
                })?;
                let rests = drift[0] == 60.0 && drift[1] < 1.0e-3;
                assert_eq!(rests, true, "{shape:?} {degrees} {dy}: {drift:?}");
            }
        }
    }
    Ok(())
}

/// What is done to the wall before the hero walks.
type Then = fn(&mut Scene, u32) -> Fallible;

/// Where a box hero ends after `frames` moves towards a wall from x = 1 to `1 + thick`.
fn at_wall(
    thick: f32,
    (dx, dy): (f32, f32),
    frames: u32,
    (kind, flags, groups): (u8, u32, (u32, u32)),
    hero_groups: (u32, u32),
    then: Then,
) -> Result<Trace, Physics2DError> {
    mirrored(|scene| {
        let x = (1.0, 1.0 + thick);
        let wall = scene.block_of(kind, x, (0.0, 3.0), (flags, groups))?;
        let (hero, handle) = scene.body(2, 0.0, 1.0)?;
        scene.dress(handle, Shape::Box, hero_groups)?;
        scene.engine.physics_step(DT)?;
        then(scene, wall)?;
        scene.play(hero, dx, dy, frames)
    })
}

#[test]
fn solid_only() -> Fallible {
    let all = (EVERY, EVERY);
    let keep: Then = |_, _| Ok(());
    let solid = (0, 0, all);
    let pass = |wall, hero, then: Then| at_wall(0.2, (0.1, 0.0), 20, wall, hero, then);
    let wall = pass(solid, all, keep)?;
    assert_eq!(close(&wall, &[0.69, 1.0, 0.0]), true, "a wall: {wall:?}");
    let disabled: Then = |scene, wall| scene.engine.physics_set_collider_enabled(wall, 0, false);
    let removed: Then = |scene, wall| scene.engine.physics_remove_rigid_body(wall);
    let through = [
        ("sensor", pass((0, 1, all), all, keep)?),
        ("disabled", pass(solid, all, disabled)?),
        ("removed", pass(solid, all, removed)?),
        (
            "out of the hero's filter",
            pass((0, 0, (2, EVERY)), (1, 1), keep)?,
        ),
        (
            "the hero out of its filter",
            pass((0, 0, (1, 2)), (1, 1), keep)?,
        ),
    ];
    for (name, end) in through {
        assert_eq!(close(&end, &[2.0, 1.0, 0.0]), true, "{name}: {end:?}");
    }
    let thin = at_wall(0.01, (5.0, 0.0), 1, solid, all, keep)?;
    assert_eq!(close(&thin, &[0.69, 1.0, 0.0]), true, "thin: {thin:?}");
    let slid = at_wall(0.2, (1.0, 0.5), 1, solid, all, keep)?;
    assert_eq!(close(&slid, &[0.69, 1.5, 0.0]), true, "along: {slid:?}");
    let ceiling = mirrored(|scene| {
        scene.block((-3.0, 3.0), (2.0, 3.0))?;
        let hero = scene.hero(Shape::Box, 0.0, 1.0)?;
        scene.play(hero, 0.5, 1.0, 1)
    })?;
    assert_eq!(close(&ceiling, &[0.5, 1.49, 0.0]), true, "{ceiling:?}");
    // A hero turned by a quarter is 1 wide.
    let turned = mirrored(|scene| {
        scene.block((1.0, 1.2), (0.0, 3.0))?;
        let (hero, handle) = scene.body(2, 0.0, 1.0)?;
        scene.dress(handle, Shape::Box, (EVERY, EVERY))?;
        let quarter = std::f32::consts::FRAC_PI_2 * scene.side * scene.up;
        scene.engine.set_entity_local_rotation(hero, quarter);
        scene.engine.physics_step(DT)?;
        scene.play(hero, 2.0, 0.0, 1)
    })?;
    assert_eq!(close(&turned, &[0.49, 1.0, 0.0]), true, "{turned:?}");
    Ok(())
}

#[test]
fn pixel_scale() -> Fallible {
    let scene = |unit: f32| -> Result<Trace, Physics2DError> {
        let mut scene = Scene::new(1.0, 1.0, unit, 9.81)?;
        scene.floor()?;
        scene.block((1.0, 2.0), (-1.0, 0.4))?;
        scene.ramp(3.0, 27.0)?;
        let hero = scene.hero(Shape::Balls, 0.0, REST)?;
        scene.snap = 0.3;
        let mut trace = Trace::new();
        for _ in 0..100 {
            let moved = scene.walk(hero, 0.04, -0.05)?;
            let (x, y) = scene.place(hero)?;
            trace.extend([x, y, moved.grounded, moved.by.0, moved.by.1]);
        }
        Ok(trace)
    };
    let (metres, pixels) = (scene(1.0)?, scene(50.0)?);
    assert_eq!(close(&metres, &pixels), true, "{metres:?} {pixels:?}");
    let arrived = metres[metres.len() - 5] > 3.5;
    assert_eq!(arrived, true, "{metres:?}");
    Ok(())
}

/// A fixed polyline along y = 0 with a joint at each x of `joints`.
fn polyline(scene: &mut Scene, joints: &[f32]) -> Fallible {
    let slot = scene.engine.create_entity().map_err(Physics2DError::Core)?;
    let mut words = [0; BODY_WORDS + COLLIDER_WORDS];
    words[BODY_SLOT] = slot.index();
    words[BODY_COLLIDERS] = 1;
    let part = &mut words[BODY_WORDS..];
    part[COLLIDER_KIND] = 4;
    part[COLLIDER_A] = (BODY_WORDS + COLLIDER_WORDS) as u32;
    part[COLLIDER_B] = joints.len() as u32;
    (part[COLLIDER_MEMBERSHIP], part[COLLIDER_FILTER]) = (EVERY, EVERY);
    let records = words.len();
    let mut words = words.to_vec();
    for &x in joints {
        let (x, y) = scene.at(x, 0.0);
        words.extend([x.to_bits(), y.to_bits()]);
    }
    let buffer = scene.engine.physics_reserve_body_buffer(words.len() as u32);
    // SAFETY: the build buffer of a live engine holds the words just reserved.
    let buffer = unsafe { std::slice::from_raw_parts_mut(buffer.cast_mut(), words.len()) };
    buffer.copy_from_slice(&words);
    scene.engine.physics_build_bodies(records as u32)
}

#[test]
fn never_stuck() -> Fallible {
    // A quarter of its width in a wall, its centre in it, deep in it: it stands, pushes further
    // in, then walks away. Free at the end, and no move takes it farther than its size.
    for (shape, x) in shapes().flat_map(|shape| [0.85, 1.2, 1.9].map(|x| (shape, x))) {
        let out = mirrored(|scene| {
            scene.floor()?;
            scene.block((1.0, 3.0), (-1.0, 3.0))?;
            let hero = scene.hero(shape, x, REST)?;
            let mut most = 0.0_f32;
            for dx in [0.0, 0.1].into_iter().chain([-0.1; 20]) {
                let by = scene.walk(hero, dx, -0.02)?.by;
                most = most.max(by.0.hypot(by.1));
            }
            let (x, y) = scene.place(hero)?;
            Ok(vec![x, y, most])
        })?;
        let free = out[0] < 0.7 && (out[1] - REST).abs() < 0.02;
        assert_eq!(free && out[2] <= 1.001, true, "{shape:?} from {x}: {out:?}");
    }
    for shape in shapes() {
        for line in [true, false] {
            let end = mirrored(|scene| {
                if line {
                    polyline(scene, &[-3.0, 0.0, 0.5, 1.0, 1.01, 2.0, 6.0])?;
                } else {
                    scene.block((-3.0, 0.0), (-1.0, 0.0))?;
                    scene.block((0.0, 6.0), (-1.0, 0.0))?;
                }
                let hero = scene.hero(shape, -1.0, REST)?;
                scene.step = 0.0;
                scene.play(hero, 0.07, -0.02, 50)
            })?;
            let same = (end[0] - 2.5).abs() < 0.01 && (end[1] - REST).abs() < 0.02;
            assert_eq!(same && end[2] == 1.0, true, "{shape:?} {line}: {end:?}");
        }
    }
    Ok(())
}

/// The code of a refusal and the field it names.
fn refusal(answer: Result<[u32; 6], Physics2DError>) -> (&'static str, &'static str) {
    match answer {
        Ok(_) => ("OK", ""),
        Err(err @ Physics2DError::InvalidQuery { field, .. }) => (err.code(), field),
        Err(err) => (err.code(), ""),
    }
}

#[test]
fn refused_move() -> Fallible {
    const EXTENT: f32 = 1.0e7;
    let mut scene = Scene::new(1.0, 1.0, 1.0, 9.81)?;
    let ask = scene.numbers(0.1, 0.0);
    let mut bare = Engine::new(1).map_err(Physics2DError::Core)?;
    let early = bare.physics_move_character(0).map(|_| [0; 6]);
    assert_eq!(refusal(early), ("PHYSICS2D:NOT_INITIALIZED", ""));
    let missing = scene.call(9, ask);
    assert_eq!(refusal(missing), ("PHYSICS2D:BODY_NOT_FOUND", ""));
    let (ghost, handle) = scene.body(2, 5.0, 5.0)?;
    scene.boxed(handle, (0.3, 0.5), (0.0, 0.0), 0, (1, (EVERY, EVERY)))?;
    let empty = scene.call(ghost, ask);
    assert_eq!(refusal(empty), ("PHYSICS2D:COLLIDER_NOT_FOUND", ""));

    let hero = scene.hero(Shape::Box, 0.0, 1.0)?;
    let fields = ["dx", "dy", "dt", "slope_limit", "step_height", "snap"];
    for (index, field) in fields.into_iter().enumerate() {
        let mut bad = vec![f32::NAN, f32::INFINITY, EXTENT.next_up(), -EXTENT.next_up()];
        if index > 1 {
            bad.push(-1.0);
        }
        for value in bad {
            let mut numbers = ask;
            numbers[index] = value;
            let answer = scene.call(hero, numbers);
            let want = ("PHYSICS2D:INVALID_QUERY", field);
            assert_eq!(refusal(answer), want, "{value}");
        }
    }
    scene.engine.physics_step(DT)?;
    assert_eq!(scene.place(hero)?, (0.0, 1.0), "a refusal moves nothing");
    for index in 0..6 {
        let mut numbers = ask;
        numbers[index] = EXTENT;
        let words = scene.call(hero, numbers)?;
        let finite = [2, 3, 4, 5].map(|word| f32::from_bits(words[word]).is_finite());
        assert_eq!(finite, [true; 4], "{} at the extent", fields[index]);
        scene.engine.physics_step(DT)?;
        let (x, y) = scene.place(hero)?;
        assert_eq!(x.is_finite() && y.is_finite(), true, "{x} {y}");
    }

    for kind in [0, 1] {
        let (slot, handle) = scene.body(kind, -5.0, 5.0 + f32::from(kind) * 3.0)?;
        scene.dress(handle, Shape::Box, (EVERY, EVERY))?;
        scene.engine.physics_step(DT)?;
        let before = scene.place(slot)?;
        let words = scene.call(slot, scene.numbers(1.0, 1.0))?;
        assert_eq!(words, [0, NONE, 0, 0, 0, 0], "kind {kind} is not moved");
        scene.engine.physics_step(DT)?;
        assert_eq!(scene.place(slot)?, before, "kind {kind}");
    }

    // Two engines keep their own buffer and hero; two heroes of one engine too.
    let mut other = Scene::new(1.0, 1.0, 1.0, 9.81)?;
    let first = other.hero(Shape::Box, 0.0, 0.0)?;
    let second = other.hero(Shape::Box, 0.0, 3.0)?;
    let apart =
        scene.engine.physics_get_query_buffer_ptr() != other.engine.physics_get_query_buffer_ptr();
    assert_eq!(apart, true, "one buffer per engine");
    let kept = scene.place(hero)?;
    let one = other.walk(first, 0.25, 0.0)?.by;
    let two = other.walk(second, -0.5, 0.0)?.by;
    assert_eq!((one, two), ((0.25, 0.0), (-0.5, 0.0)));
    assert_eq!(other.place(first)?, (0.25, 0.0));
    assert_eq!(other.place(second)?, (-0.5, 3.0));
    assert_eq!(scene.place(hero)?, kept, "the other engine");
    Ok(())
}

#[test]
fn before_first_step() -> Fallible {
    // Placed by the call, or by its node: the move starts where the body reads.
    for from_node in [false, true] {
        let end = mirrored(|scene| {
            let (slot, handle) = if from_node {
                scene.noded(2.0, 3.0, 0.0)?
            } else {
                scene.body(2, 2.0, 3.0)?
            };
            scene.dress(handle, Shape::Box, (EVERY, EVERY))?;
            let start = scene.place(slot)?;
            let by = scene.walk(slot, 0.5, 0.25)?.by;
            let then = scene.place(slot)?;
            // A teleport of the same frame: the move starts from the new place.
            let (x, y) = scene.at(5.0, 1.0);
            scene.engine.physics_teleport_body(slot, x, y)?;
            scene.walk(slot, 0.5, 0.25)?;
            let last = scene.place(slot)?;
            Ok(vec![
                start.0, start.1, by.0, by.1, then.0, then.1, last.0, last.1,
            ])
        })?;
        let want = [2.0, 3.0, 0.5, 0.25, 2.5, 3.25, 5.5, 1.25];
        assert_eq!(close(&end, &want), true, "{from_node}: {end:?}");
    }
    // A node turned by a quarter before the first step: the move casts the pose it reads, 1 wide.
    let turned = mirrored(|scene| {
        scene.block((1.0, 1.2), (0.0, 3.0))?;
        scene.engine.physics_step(DT)?;
        let (slot, handle) = scene.noded(0.0, 1.0, std::f32::consts::FRAC_PI_2)?;
        scene.dress(handle, Shape::Box, (EVERY, EVERY))?;
        scene.play(slot, 2.0, 0.0, 1)
    })?;
    assert_eq!(close(&turned, &[0.49, 1.0, 0.0]), true, "{turned:?}");
    // A teleport before the first step too.
    let pending = mirrored(|scene| {
        let (slot, handle) = scene.body(2, 2.0, 3.0)?;
        scene.dress(handle, Shape::Box, (EVERY, EVERY))?;
        let (x, y) = scene.at(5.0, 1.0);
        scene.engine.physics_teleport_body(slot, x, y)?;
        scene.walk(slot, 0.5, 0.25)?;
        let (x, y) = scene.place(slot)?;
        Ok(vec![x, y])
    })?;
    assert_eq!(close(&pending, &[5.5, 1.25]), true, "{pending:?}");
    Ok(())
}
