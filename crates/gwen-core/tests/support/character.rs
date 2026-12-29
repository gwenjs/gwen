//! The scenes of `physics_move_character`, through a real `Engine`: each is written once, x
//! forward and y up, and played right and left, Y up and down. Miri plays the first way and the
//! box only. A test file includes this with `#[path = "support/character.rs"] mod character;`.

use gwen_core::bindings::Engine;
use gwen_core::physics2d::body_record::*;
use gwen_core::physics2d::Physics2DError;

#[path = "pose.rs"]
mod pose;

pub type Fallible = Result<(), Physics2DError>;
pub type Trace = Vec<f32>;

pub const DT: f32 = 1.0 / 60.0;
pub const EVERY: u32 = u32::MAX;
/// The centre of a hero one gap above y = 0.
pub const REST: f32 = 0.51;

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Shape {
    Box,
    Capsule,
    /// The player of the example game: a box and two balls under it.
    Balls,
}

pub fn shapes() -> impl Iterator<Item = Shape> {
    let all = [Shape::Box, Shape::Capsule, Shape::Balls];
    all.into_iter().take(if cfg!(miri) { 1 } else { 3 })
}

pub struct Moved {
    pub grounded: f32,
    pub slot: u32,
    pub normal: (f32, f32),
    pub by: (f32, f32),
}

pub struct Scene {
    pub engine: Engine,
    /// 1 to the right, -1 to the left; then 1 with Y up, -1 with Y down.
    pub side: f32,
    pub up: f32,
    pub unit: f32,
    pub limit: f32,
    pub step: f32,
    pub snap: f32,
    /// Word 0 of each slot's last answer, given back as a game does.
    pub was: [f32; 32],
}

impl Scene {
    pub fn new(side: f32, up: f32, unit: f32, gravity: f32) -> Result<Self, Physics2DError> {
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
            was: [0.0; 32],
        })
    }

    pub fn at(&self, x: f32, y: f32) -> (f32, f32) {
        (self.side * x * self.unit, self.up * y * self.unit)
    }

    pub fn body(&mut self, kind: u8, x: f32, y: f32) -> Result<(u32, u32), Physics2DError> {
        let slot = self.engine.create_entity().map_err(Physics2DError::Core)?;
        let slot = slot.index();
        let (x, y) = self.at(x, y);
        let (x, y) = (Some(x), Some(y));
        let handle = self
            .engine
            .physics_add_rigid_body(slot, x, y, kind, 1.0, 0.0, 0.0, 0.0, 0.0, 0.0, None, None)?;
        Ok((slot, handle))
    }

    pub fn boxed(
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
            handle,
            hw,
            hh,
            0.0,
            0.5,
            sensor,
            Some(1.0),
            mine,
            other,
            id,
            ox,
            oy,
            None,
        )
    }

    pub fn block_of(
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

    pub fn block(&mut self, x: (f32, f32), y: (f32, f32)) -> Result<u32, Physics2DError> {
        self.block_of(0, x, y, (0, (EVERY, EVERY)))
    }

    pub fn floor(&mut self) -> Result<u32, Physics2DError> {
        self.block((-10.0, 10.0), (-1.0, 0.0))
    }

    pub fn dress(&mut self, handle: u32, shape: Shape, groups: (u32, u32)) -> Fallible {
        let flags = (0, groups);
        match shape {
            Shape::Box => self.boxed(handle, (0.3, 0.5), (0.0, 0.0), 0, flags),
            Shape::Capsule => {
                let (radius, half) = (0.3 * self.unit, 0.2 * self.unit);
                let (id, (mine, other)) = (Some(0), groups);
                self.engine.physics_add_capsule_collider(
                    handle,
                    radius,
                    half,
                    0.0,
                    0.5,
                    0,
                    Some(1.0),
                    mine,
                    other,
                    id,
                    None,
                    None,
                    None,
                )
            }
            Shape::Balls => {
                self.boxed(handle, (0.3, 0.35), (0.0, 0.15), 0, flags)?;
                for (id, x) in [(1, -0.1), (2, 0.1)] {
                    let (ox, oy) = self.at(x, -0.3);
                    let (id, ox, oy, (mine, other)) = (Some(id), Some(ox), Some(oy), groups);
                    let radius = 0.2 * self.unit;
                    self.engine.physics_add_ball_collider(
                        handle,
                        radius,
                        0.0,
                        0.5,
                        0,
                        Some(1.0),
                        mine,
                        other,
                        id,
                        ox,
                        oy,
                    )?;
                }
                Ok(())
            }
        }
    }

    pub fn hero(&mut self, shape: Shape, x: f32, y: f32) -> Result<u32, Physics2DError> {
        let (slot, handle) = self.body(2, x, y)?;
        self.dress(handle, shape, (EVERY, EVERY))?;
        self.engine.physics_step(DT)?;
        Ok(slot)
    }

    pub fn call(&mut self, slot: u32, numbers: [f32; 7]) -> Result<[u32; 6], Physics2DError> {
        let buffer = self.engine.physics_get_query_buffer_ptr();
        // SAFETY: the query buffer of a live engine is 17 words, and no reference to it is held.
        let words = unsafe { std::slice::from_raw_parts_mut(buffer, 7) };
        words.copy_from_slice(&numbers.map(f32::to_bits));
        let answer = self.engine.physics_move_character(slot)?;
        // SAFETY: the answer of a move is 6 words of the query buffer of this live engine.
        let words = unsafe { std::slice::from_raw_parts(answer, 6) };
        Ok(std::array::from_fn(|word| words[word]))
    }

    pub fn numbers(&self, dx: f32, dy: f32) -> [f32; 7] {
        let (dx, dy) = self.at(dx, dy);
        let (step, snap) = (self.step * self.unit, self.snap * self.unit);
        [dx, dy, DT, self.limit, step, snap, 0.0]
    }

    /// The move of a frame, without its step.
    pub fn ask(&mut self, slot: u32, dx: f32, dy: f32) -> Result<Moved, Physics2DError> {
        let mut ask = self.numbers(dx, dy);
        ask[6] = self.was[slot as usize];
        let words = self.call(slot, ask)?;
        self.was[slot as usize] = words[0] as f32;
        let float = |word: usize| f32::from_bits(words[word]);
        let (side, up) = (self.side / self.unit, self.up / self.unit);
        Ok(Moved {
            grounded: words[0] as f32,
            slot: words[1],
            normal: (self.side * float(2), self.up * float(3)),
            by: (side * float(4), up * float(5)),
        })
    }

    pub fn walk(&mut self, slot: u32, dx: f32, dy: f32) -> Result<Moved, Physics2DError> {
        let moved = self.ask(slot, dx, dy)?;
        self.engine.physics_step(DT)?;
        Ok(moved)
    }

    pub fn place(&mut self, slot: u32) -> Result<(f32, f32), Physics2DError> {
        let world = pose::of(&mut self.engine, slot)?;
        let (side, up) = (self.side / self.unit, self.up / self.unit);
        Ok((side * world[0], up * world[1]))
    }

    pub fn play(
        &mut self,
        slot: u32,
        dx: f32,
        dy: f32,
        frames: u32,
    ) -> Result<Trace, Physics2DError> {
        let mut grounded = 0.0;
        for _ in 0..frames {
            grounded = self.walk(slot, dx, dy)?.grounded;
        }
        let (x, y) = self.place(slot)?;
        Ok(vec![x, y, grounded])
    }

    /// A one-collider polyline over `points` on a body of `kind` at the origin.
    pub fn line(
        &mut self,
        kind: u32,
        points: &[(f32, f32)],
        flags: u32,
    ) -> Result<u32, Physics2DError> {
        let slot = self.engine.create_entity().map_err(Physics2DError::Core)?;
        let mut words = vec![0; BODY_WORDS + COLLIDER_WORDS];
        words[BODY_SLOT] = slot.index();
        words[BODY_KIND] = kind;
        words[BODY_COLLIDERS] = 1;
        let part = &mut words[BODY_WORDS..];
        part[COLLIDER_KIND] = 4;
        part[COLLIDER_FLAGS] = flags;
        part[COLLIDER_A] = (BODY_WORDS + COLLIDER_WORDS) as u32;
        part[COLLIDER_B] = points.len() as u32;
        (part[COLLIDER_MEMBERSHIP], part[COLLIDER_FILTER]) = (EVERY, EVERY);
        let records = words.len();
        for &(x, y) in points {
            let (x, y) = self.at(x, y);
            words.extend([x.to_bits(), y.to_bits()]);
        }
        let buffer = self.engine.physics_reserve_body_buffer(words.len() as u32);
        // SAFETY: the build buffer of a live engine holds the words just reserved.
        let buffer = unsafe { std::slice::from_raw_parts_mut(buffer.cast_mut(), words.len()) };
        buffer.copy_from_slice(&words);
        self.engine.physics_build_bodies(records as u32)?;
        Ok(slot.index())
    }
}

pub fn close(a: &[f32], b: &[f32]) -> bool {
    a.len() == b.len() && a.iter().zip(b).all(|(a, b)| (a - b).abs() < 1.0e-3)
}

pub fn mirrored(
    scene: impl Fn(&mut Scene) -> Result<Trace, Physics2DError>,
) -> Result<Trace, Physics2DError> {
    mirrored_at(1.0, scene)
}

/// `mirrored` at `unit` world units per metre.
pub fn mirrored_at(
    unit: f32,
    scene: impl Fn(&mut Scene) -> Result<Trace, Physics2DError>,
) -> Result<Trace, Physics2DError> {
    let ways = [(1.0, 1.0), (-1.0, 1.0), (1.0, -1.0), (-1.0, -1.0)];
    let mut first = Trace::new();
    for (side, up) in ways.into_iter().take(if cfg!(miri) { 1 } else { 4 }) {
        let trace = scene(&mut Scene::new(side, up, unit, 9.81)?)?;
        if first.is_empty() {
            first = trace;
        } else {
            let same = close(&first, &trace);
            assert_eq!(same, true, "side {side} up {up}: {first:?} {trace:?}");
        }
    }
    Ok(first)
}
