//! The list of `physics_move_character`: the bodies the hero meets, through a real `Engine`. The
//! scenes are in `support/character.rs`. Native only.

#![cfg(feature = "physics2d")]
#![allow(
    clippy::bool_assert_comparison,
    reason = "diff hygiene rejects a new assert! line"
)]

use gwen_core::physics2d::body_record::COLLIDER_FLAG_ONE_WAY;
use gwen_core::physics2d::Physics2DError;

#[path = "support/character.rs"]
#[allow(dead_code, reason = "the walks of the other character tests")]
mod character;
use character::*;

const NONE: u32 = u32::MAX;
/// The groups of a collider that everything sees, and that is solid.
const SOLID: (u32, (u32, u32)) = (0, (EVERY, EVERY));
/// The gap of a hero 1 high.
const GAP: f32 = 0.01;

/// An entry of the list, its normal with x forward and y up.
#[derive(Clone, Copy, Debug)]
struct Meet {
    slot: u32,
    other: u32,
    own: u32,
    normal: (f32, f32),
    touched: u32,
}

impl Scene {
    /// The 8 first words of the answer to `numbers`, with `seven` in word 7 before the call.
    fn raw(
        &mut self,
        slot: u32,
        numbers: [f32; 7],
        seven: u32,
    ) -> Result<(*const u32, [u32; 8]), Physics2DError> {
        let buffer = self.engine.physics_get_query_buffer_ptr();
        // SAFETY: the query buffer of a live engine is at least 17 words, none referenced.
        let words = unsafe { std::slice::from_raw_parts_mut(buffer, 8) };
        words[..7].copy_from_slice(&numbers.map(f32::to_bits));
        words[7] = seven;
        let answer = self.engine.physics_move_character(slot)?;
        // SAFETY: the answer is in the query buffer of this live engine.
        let words = unsafe { std::slice::from_raw_parts(answer, 8) };
        Ok((answer, std::array::from_fn(|word| words[word])))
    }

    /// Asks `numbers` with the list: the 8 words of the answer and its entries.
    fn listed(
        &mut self,
        slot: u32,
        mut numbers: [f32; 7],
    ) -> Result<([u32; 8], Vec<Meet>), Physics2DError> {
        numbers[6] += 2.0;
        let (answer, words) = self.raw(slot, numbers, 0)?;
        let count = words[6] as usize;
        assert_eq!(count <= 16, true, "count {count}");
        let address = answer.wrapping_add(17) as usize as u32;
        assert_eq!(words[7], address, "the list is after the 17 query words");
        // SAFETY: `count` entries of 6 words follow the 17 query words, in the same allocation.
        let list = unsafe { std::slice::from_raw_parts(answer.add(17), 6 * count) };
        let meets = list.chunks(6).map(|entry| Meet {
            slot: entry[0],
            other: entry[1],
            own: entry[2],
            normal: (
                self.side * f32::from_bits(entry[3]),
                self.up * f32::from_bits(entry[4]),
            ),
            touched: entry[5],
        });
        Ok((words, meets.collect()))
    }

    /// The move of a frame with the list, without its step.
    fn peek(
        &mut self,
        slot: u32,
        dx: f32,
        dy: f32,
    ) -> Result<([u32; 8], Vec<Meet>), Physics2DError> {
        let mut numbers = self.numbers(dx, dy);
        numbers[6] = self.was[slot as usize];
        let (words, meets) = self.listed(slot, numbers)?;
        self.was[slot as usize] = words[0] as f32;
        Ok((words, meets))
    }

    fn meet(&mut self, slot: u32, dx: f32, dy: f32) -> Result<Vec<Meet>, Physics2DError> {
        let meets = self.peek(slot, dx, dy)?.1;
        self.engine.physics_step(DT)?;
        Ok(meets)
    }

    /// A hero that is a box of half extents `half`, for a scene whose bodies are all added.
    fn square(&mut self, half: (f32, f32), x: f32, y: f32) -> Result<u32, Physics2DError> {
        let (slot, handle) = self.body(2, x, y)?;
        self.boxed(handle, half, (0.0, 0.0), 0, SOLID)?;
        self.engine.physics_step(DT)?;
        Ok(slot)
    }

    /// A one-way platform whose top is at `top` over `x`: a box, or a polyline with joints.
    fn shelf(&mut self, line: bool, x: (f32, f32), top: f32) -> Result<u32, Physics2DError> {
        if line {
            let mid = (x.0 + x.1) / 2.0;
            let joints = [x.0, mid - 0.1, mid, mid + 0.2, x.1].map(|x| (x, top));
            return self.line(0, &joints, COLLIDER_FLAG_ONE_WAY);
        }
        let (slot, handle) = self.body(0, (x.0 + x.1) / 2.0, top - 0.1)?;
        self.engine.physics_add_box_collider(
            handle,
            (x.1 - x.0) / 2.0,
            0.1,
            0.0,
            0.5,
            0,
            Some(1.0),
            EVERY,
            EVERY,
            Some(0),
            None,
            None,
            Some(1),
        )?;
        Ok(slot)
    }

    /// A block of `kind` that a push does not turn, so that its faces stay straight.
    fn enemy(&mut self, kind: u8, x: (f32, f32), y: (f32, f32)) -> Result<u32, Physics2DError> {
        let slot = self.block_of(kind, x, y, SOLID)?;
        self.engine.physics_set_fixed_rotation(slot, true)?;
        Ok(slot)
    }

    /// The next step puts the kinematic body of `slot` at `(x, y)`, or it goes at `speed`
    /// units a second along x when it is dynamic.
    fn drive(&mut self, kind: u8, slot: u32, (x, y): (f32, f32), speed: f32) -> Fallible {
        if kind == 1 {
            let (speed, _) = self.at(speed, 0.0);
            self.engine.physics_set_linear_velocity(slot, speed, 0.0)?;
        } else {
            let (x, y) = self.at(x, y);
            self.engine
                .physics_set_kinematic_position(slot, x, y, 0.0)?;
        }
        Ok(())
    }
}

/// Entries as numbers, to compare ways and to assert: their count, then for each the place of its
/// slot in `names` (-1 when not there), its collider id, its normal and `touched`.
fn seen(meets: &[Meet], names: &[u32]) -> Trace {
    let mut trace = vec![meets.len() as f32];
    for meet in meets {
        let name = names.iter().position(|&slot| slot == meet.slot);
        trace.extend([
            name.map_or(-1.0, |at| at as f32),
            meet.other as f32,
            meet.normal.0,
            meet.normal.1,
            meet.touched as f32,
        ]);
    }
    trace
}

/// The normal and `touched` of the entry of `slot`, empty when it is not listed.
fn of(meets: &[Meet], slot: u32) -> Trace {
    let found = meets.iter().find(|meet| meet.slot == slot);
    found.map_or_else(Vec::new, |meet| {
        vec![meet.normal.0, meet.normal.1, meet.touched as f32]
    })
}

fn check(trace: &[f32], want: &[f32], case: &str) {
    let same = close(trace, want);
    assert_eq!(same, true, "{case}: {trace:?}, not {want:?}");
}

/// Dynamic and kinematic, for each shape.
fn enemies() -> impl Iterator<Item = (Shape, u8)> {
    shapes().flat_map(|shape| [1, 2].map(|kind| (shape, kind)))
}

#[test]
fn refused_bits() -> Fallible {
    let mut scene = Scene::new(1.0, 1.0, 1.0, 9.81)?;
    scene.floor()?;
    let hero = scene.hero(Shape::Box, 0.0, REST)?;
    for value in [0.5, 1.5, 3.5, 8.0, -1.0, f32::NAN] {
        let mut numbers = scene.numbers(0.1, 0.0);
        numbers[6] = value;
        let answer = scene.call(hero, numbers);
        let refused = match answer {
            Ok(_) => ("OK", ""),
            Err(err @ Physics2DError::InvalidQuery { field, .. }) => (err.code(), field),
            Err(err) => (err.code(), ""),
        };
        let want = ("PHYSICS2D:INVALID_QUERY", "was_grounded");
        assert_eq!(refused, want, "{value}");
    }
    scene.engine.physics_step(DT)?;
    assert_eq!(scene.place(hero)?, (0.0, REST), "a refusal moves nothing");
    for value in [0.0, 1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0] {
        let mut numbers = scene.numbers(0.0, 0.0);
        numbers[6] = value;
        let answer = scene.call(hero, numbers);
        assert_eq!(answer.is_ok(), true, "{value}: {answer:?}");
    }
    Ok(())
}

#[test]
fn list_words() -> Fallible {
    let mut scene = Scene::new(1.0, 1.0, 1.0, 9.81)?;
    let still = scene.block_of(1, (5.0, 6.0), (0.0, 1.0), SOLID)?;
    let fixed = scene.block((8.0, 9.0), (0.0, 1.0))?;
    let hero = scene.hero(Shape::Box, 0.0, 3.0)?;
    let second = scene.hero(Shape::Box, -3.0, 3.0)?;
    let ask = scene.numbers(0.0, 0.0);
    let (words, meets) = scene.listed(hero, ask)?;
    assert_eq!(words[6], 0, "nothing met: {meets:?}");
    let address = words[7];
    for slot in [hero, second] {
        assert_eq!(
            scene.listed(slot, ask)?.0[7],
            address,
            "one list per engine"
        );
    }
    for slot in [still, fixed] {
        let words = scene.listed(slot, ask)?.0;
        let want = [0, NONE, 0, 0, 0, 0, 0, address];
        assert_eq!(words, want, "{slot} is not moved and meets nothing");
    }
    scene.block((-0.3, 0.3), (3.51, 4.0))?;
    scene.engine.physics_step(DT)?;
    let words = scene.listed(hero, ask)?.0;
    assert_eq!((words[6], words[7]), (1, address), "one body met");
    for was in [0.0_f32, 1.0] {
        let mut numbers = ask;
        numbers[6] = was;
        let words = scene.raw(hero, numbers, 0xABCD)?.1;
        let kept = (words[6], words[7]);
        assert_eq!(kept, (was.to_bits(), 0xABCD), "not written without bit 2");
    }
    let mut other = Scene::new(1.0, 1.0, 1.0, 9.81)?;
    let alone = other.hero(Shape::Box, 0.0, 3.0)?;
    let own = other.listed(alone, ask)?.0[7];
    assert_eq!(own == address, false, "each engine has its list");
    Ok(())
}

#[test]
fn landing() -> Fallible {
    for (shape, kind) in enemies() {
        let trace = mirrored(|scene| {
            let enemy = scene.block_of(kind, (-0.5, 0.5), (0.0, 1.0), SOLID)?;
            let hero = scene.hero(shape, 0.0, 1.8)?;
            let landed = scene.meet(hero, 0.0, -0.5)?;
            let stands = scene.meet(hero, 0.0, -0.02)?;
            // The hero box is over its two balls: a ball lands.
            for meet in landed.iter().chain(&stands) {
                let own = match shape {
                    Shape::Balls => meet.own == 1 || meet.own == 2,
                    _ => meet.own == 0,
                };
                assert_eq!(own, true, "{shape:?}: own {}", meet.own);
            }
            let mut trace = seen(&landed, &[enemy]);
            trace.extend(seen(&stands, &[enemy]));
            Ok(trace)
        })?;
        let on = [1.0, 0.0, 0.0, 0.0, 1.0, 1.0];
        check(&trace, &on.repeat(2), &format!("{shape:?} {kind}"));
    }
    Ok(())
}

#[test]
fn head_on() -> Fallible {
    for (shape, kind) in enemies() {
        // Into a still one: on the floor, then in the air, where no climb meets it for the walk.
        let still = mirrored(|scene| {
            let floor = scene.floor()?;
            let enemy = scene.block_of(kind, (1.0, 1.6), (0.0, 1.0), SOLID)?;
            let hero = scene.hero(shape, 0.5, REST)?;
            let flies = scene.hero(shape, 2.1, REST + 0.2)?;
            let mut trace = seen(&scene.meet(hero, 0.5, -0.02)?, &[floor, enemy]);
            trace.extend(of(&scene.meet(flies, -0.5, 0.0)?, enemy));
            Ok(trace)
        })?;
        let want = [
            2.0, 0.0, 0.0, 0.0, 1.0, 1.0, 1.0, 0.0, -1.0, 0.0, 1.0, 1.0, 0.0, 1.0,
        ];
        check(&still, &want, &format!("{shape:?} {kind} still"));
        // Face to face: each move that the enemy shortens, it is met.
        let face = mirrored(|scene| {
            scene.floor()?;
            let enemy = scene.enemy(kind, (1.0, 1.6), (0.01, 1.0))?;
            let hero = scene.hero(shape, 0.2, REST)?;
            let mut trace = Trace::new();
            let mut x = 1.3;
            for _ in 0..12 {
                x -= 0.05;
                scene.drive(kind, enemy, (x, 0.505), -0.05 / DT)?;
                let (words, meets) = scene.peek(hero, 0.05, -0.02)?;
                scene.engine.physics_step(DT)?;
                let by = scene.side * f32::from_bits(words[4]);
                if by < 0.049 {
                    trace.extend(of(&meets, enemy));
                    trace.push(9.0);
                    if trace.len() >= 8 {
                        break;
                    }
                }
            }
            Ok(trace)
        })?;
        let met = [-1.0, 0.0, 1.0, 9.0];
        check(&face, &met.repeat(2), &format!("{shape:?} {kind} face"));
    }
    Ok(())
}

#[test]
fn behind() -> Fallible {
    // Pixels a second, at 50 pixels a metre.
    for ((shape, kind), speed) in enemies().flat_map(|enemy| [6.0, 30.0, 100.0].map(|s| (enemy, s)))
    {
        let closing = speed / 50.0 * DT;
        let trace = mirrored_at(50.0, |scene| {
            let apart = GAP + 4.0 * closing;
            let x = -0.6 - apart;
            let enemy = scene.enemy(kind, (x - 0.3, x + 0.3), (REST - 0.4, REST + 0.4))?;
            let hero = scene.hero(shape, 0.0, REST)?;
            let walk = 0.02;
            let (mut at, mut reached) = (x, 0.0);
            for _ in 0..8 {
                let away = scene.place(hero)?.0 - scene.place(enemy)?.0 - 0.6;
                at += walk + closing;
                scene.drive(kind, enemy, (at, REST), (walk + closing) / DT)?;
                let meets = scene.meet(hero, walk, 0.0)?;
                if away <= GAP {
                    check(
                        &of(&meets, enemy),
                        &[1.0, 0.0, 1.0],
                        &format!("{shape:?} {kind} {speed} away {away} {meets:?}"),
                    );
                    reached = 1.0;
                }
            }
            Ok(vec![reached])
        })?;
        check(&trace, &[1.0], &format!("{shape:?} {kind} {speed}"));
    }
    Ok(())
}

#[test]
fn walked_into() -> Fallible {
    for (shape, kind) in enemies() {
        let walked = mirrored(|scene| {
            let y = (REST - 0.4, REST + 0.4);
            let enemy = scene.enemy(kind, (0.32, 0.92), y)?;
            let hero = scene.hero(shape, 0.0, REST)?;
            let mut trace = Trace::new();
            let mut x = 0.62;
            for _ in 0..4 {
                x -= GAP;
                scene.drive(kind, enemy, (x, REST), -GAP / DT)?;
                trace.extend(of(&scene.meet(hero, 0.0, 0.0)?, enemy));
            }
            Ok(trace)
        })?;
        // Two gaps away, then one, then against it and inside it.
        let against = [-1.0, 0.0, 1.0].repeat(3);
        let mut want = vec![-1.0, 0.0, 0.0];
        want.extend(against);
        check(&walked, &want, &format!("{shape:?} {kind} walked"));
        let near = mirrored(|scene| {
            let y = (REST - 0.4, REST + 0.4);
            let enemy = scene.block_of(kind, (0.34, 0.94), y, SOLID)?;
            let hero = scene.hero(shape, 0.0, REST)?;
            Ok(of(&scene.meet(hero, 0.0, 0.0)?, enemy))
        })?;
        check(
            &near,
            &[-1.0, 0.0, 0.0],
            &format!("{shape:?} {kind} 4 gaps"),
        );
    }
    Ok(())
}

/// At each of `moves`, the ground of words 0 and 1 is listed once, `touched` 1, with the normal of
/// words 2 and 3, and no slot is listed twice. Answers the slots of each move, sorted.
fn grounded(
    scene: &mut Scene,
    hero: u32,
    moves: impl Iterator<Item = (f32, f32)>,
    mut before: impl FnMut(&mut Scene) -> Fallible,
) -> Result<Vec<(u32, Vec<u32>)>, Physics2DError> {
    let mut all = Vec::new();
    for (n, (dx, dy)) in moves.enumerate() {
        before(scene)?;
        let (words, meets) = scene.peek(hero, dx, dy)?;
        scene.engine.physics_step(DT)?;
        assert_eq!(words[0], 1, "move {n} is grounded");
        let normal = (
            scene.side * f32::from_bits(words[2]),
            scene.up * f32::from_bits(words[3]),
        );
        check(
            &of(&meets, words[1]),
            &[normal.0, normal.1, 1.0],
            &format!("move {n}, ground {}: {meets:?}", words[1]),
        );
        let mut slots: Vec<u32> = meets.iter().map(|meet| meet.slot).collect();
        slots.sort_unstable();
        let once = slots.windows(2).all(|pair| pair[0] != pair[1]);
        assert_eq!(once, true, "move {n}: {meets:?}");
        all.push((words[1], slots));
    }
    Ok(all)
}

/// 150 moves of `dx`, then 150 back.
fn there_and_back(dx: f32, dy: f32) -> impl Iterator<Item = (f32, f32)> {
    let way = move |n: u32| (if n < 150 { dx } else { -dx }, dy);
    (0..300).map(way)
}

#[test]
fn ground() -> Fallible {
    for shape in shapes() {
        mirrored(|scene| {
            scene.floor()?;
            let hero = scene.hero(shape, 0.0, REST)?;
            grounded(scene, hero, there_and_back(0.01, -0.02), |_| Ok(()))?;
            Ok(vec![0.0])
        })?;
        mirrored(|scene| {
            scene.line(0, &[(-5.0, -2.5), (5.0, 2.5)], 0)?;
            let hero = scene.hero(shape, 0.0, 1.5)?;
            scene.meet(hero, 0.0, -1.5)?;
            scene.was[hero as usize] = 1.0;
            grounded(scene, hero, there_and_back(0.005, -0.05), |_| Ok(()))?;
            Ok(vec![0.0])
        })?;
        mirrored(|scene| {
            let lift = scene.block_of(2, (-3.0, 3.0), (-0.2, 0.0), SOLID)?;
            let hero = scene.hero(shape, 0.0, REST)?;
            let mut y = -0.1;
            let mut n = 0;
            let moves = there_and_back(0.0, -0.02);
            let all = grounded(scene, hero, moves, |scene| {
                y += if n < 150 { 0.009 } else { -0.009 };
                n += 1;
                scene.drive(2, lift, (0.0, y), 0.0)
            })?;
            let on = all.iter().all(|(ground, _)| *ground == lift);
            assert_eq!(on, true, "{shape:?}: {all:?}");
            Ok(vec![0.0])
        })?;
        mirrored(|scene| {
            scene.floor()?;
            let shelf = scene.shelf(true, (-3.0, 3.0), 1.4)?;
            let hero = scene.hero(shape, 0.0, 1.4 + REST)?;
            let all = grounded(scene, hero, there_and_back(0.01, -0.02), |_| Ok(()))?;
            let on = all.iter().all(|(ground, _)| *ground == shelf);
            assert_eq!(on, true, "{shape:?}: {all:?}");
            Ok(vec![0.0])
        })?;
        // A floor one gap lower, without snap or fall: the hero walks two gaps over it.
        mirrored(|scene| {
            scene.block((-10.0, 0.0), (-1.0, 0.0))?;
            let low = scene.block((0.0, 10.0), (-1.0, -GAP))?;
            let hero = scene.hero(shape, -0.5, REST)?;
            let all = grounded(scene, hero, there_and_back(0.01, 0.0), |_| Ok(()))?;
            let on = all.iter().filter(|(ground, _)| *ground == low).count();
            assert_eq!(on > 100, true, "{shape:?}: {on}");
            Ok(vec![0.0])
        })?;
        // A ground of three bodies side by side: each once.
        mirrored(|scene| {
            let mut three = Vec::new();
            for x in [(-10.0, -0.1), (-0.1, 0.1), (0.1, 10.0)] {
                three.push(scene.block(x, (-1.0, 0.0))?);
            }
            let hero = scene.hero(shape, 0.0, REST)?;
            let moves =
                (0..300_u32).map(|n| (if (n / 10 + 1) % 2 == 0 { -0.01 } else { 0.01 }, -0.02));
            let all = grounded(scene, hero, moves, |_| Ok(()))?;
            for (n, (_, slots)) in all.iter().enumerate() {
                assert_eq!(slots, &three, "{shape:?} move {n}");
            }
            Ok(vec![0.0])
        })?;
    }
    Ok(())
}

#[test]
fn order() -> Fallible {
    // At the start by slot, then in the order the move hits them, then the near ones by slot.
    let trace = mirrored(|scene| {
        let above = scene.block((-0.3, 0.3), (2.51, 3.0))?;
        let floor = scene.block((-3.0, 3.0), (0.0, 0.5))?;
        let front = scene.block((0.83, 1.2), (0.6, 1.4))?;
        let back = scene.block((-0.81, -0.31), (1.6, 2.4))?;
        let wall = scene.block((0.8, 1.2), (1.6, 2.4))?;
        let under = scene.block((-0.2, 0.15), (0.6, 1.2))?;
        let hero = scene.hero(Shape::Box, 0.0, 2.0)?;
        let names = [above, back, wall, floor, front, under];
        Ok(seen(&scene.meet(hero, 1.0, -2.0)?, &names))
    })?;
    let want = [
        [0.0, 0.0, 0.0, -1.0, 1.0],
        [1.0, 0.0, 1.0, 0.0, 1.0],
        [2.0, 0.0, -1.0, 0.0, 1.0],
        [3.0, 0.0, 0.0, 1.0, 1.0],
        [4.0, 0.0, -1.0, 0.0, 0.0],
        [5.0, 0.0, 1.0, 0.0, 0.0],
    ];
    let mut all = vec![6.0];
    all.extend(want.concat());
    check(&trace, &all, "order");
    // Astride two kinematic boxes: both are hit by the landing, and listed by slot.
    for first in [-0.35, 0.35] {
        let trace = mirrored(|scene| {
            let mut two = Vec::new();
            for x in [first, -first] {
                two.push(scene.block_of(2, (x - 0.25, x + 0.25), (0.0, 1.0), SOLID)?);
            }
            let hero = scene.hero(Shape::Box, 0.0, 1.8)?;
            Ok(seen(&scene.meet(hero, 0.0, -0.5)?, &two))
        })?;
        let want = [2.0, 0.0, 0.0, 0.0, 1.0, 1.0, 1.0, 0.0, 0.0, 1.0, 1.0];
        check(&trace, &want, &format!("astride {first}"));
    }
    Ok(())
}

impl Scene {
    /// A small static box `away` from a box hero at `(0, 1)`: 8 places behind it, 8 in front.
    fn around(&mut self, place: u8, away: f32) -> Result<u32, Physics2DError> {
        let y = 0.55 + 0.12 * f32::from(place % 8);
        let x = 0.3 + away;
        let x = if place < 8 {
            (-x - 0.1, -x)
        } else {
            (x, x + 0.1)
        };
        if place < 16 {
            return self.block(x, (y - 0.05, y + 0.05));
        }
        let x = -0.24 + 0.12 * f32::from(place - 16);
        self.block((x - 0.05, x + 0.05), (1.5 + away, 1.6 + away))
    }
}

/// Each listed slot with its `touched`.
type Touched = Vec<(u32, u32)>;

/// The slots listed for a hero at `(0, 1)` that does not move, and their `touched`, when the
/// bodies of `places` are added in that order, then a floor `floor` under it.
fn crowd(places: &[(u8, f32)], floor: Option<f32>) -> Result<(Vec<u32>, Touched), Physics2DError> {
    let mut scene = Scene::new(1.0, 1.0, 1.0, 9.81)?;
    let mut slots = Vec::new();
    for &(place, away) in places {
        slots.push(scene.around(place, away)?);
    }
    if let Some(away) = floor {
        slots.push(scene.block((-3.0, 3.0), (-1.0, 0.5 - away))?);
    }
    let hero = scene.hero(Shape::Box, 0.0, 1.0)?;
    let meets = scene.meet(hero, 0.0, 0.0)?;
    let listed = meets.iter().map(|meet| (meet.slot, meet.touched));
    Ok((slots, listed.collect()))
}

fn touched(slots: &[u32], touched: u32) -> Touched {
    slots.iter().map(|&slot| (slot, touched)).collect()
}

#[test]
fn seventeen() -> Fallible {
    let against: Vec<(u8, f32)> = (0..17).map(|place| (place, GAP)).collect();
    let (slots, listed) = crowd(&against[..16], None)?;
    assert_eq!(listed, touched(&slots, 1), "16 are all listed");
    let (slots, listed) = crowd(&against, None)?;
    assert_eq!(listed, touched(&slots[..16], 1), "17 are cut");
    // The ground has the highest slot: against the hero, then two gaps under it.
    for under in [GAP, 2.0 * GAP] {
        let (slots, listed) = crowd(&against[..16], Some(under))?;
        let mut kept = touched(&slots[..15], 1);
        kept.push((slots[16], 1));
        assert_eq!(listed, kept, "the ground {under} under is never cut");
    }
    // The two near ones have the lowest slots.
    let mut places = vec![(16, 4.0 * GAP), (17, 4.0 * GAP)];
    places.extend_from_slice(&against[..15]);
    let (slots, listed) = crowd(&places, None)?;
    let mut kept = touched(&slots[2..], 1);
    kept.push((slots[0], 0));
    assert_eq!(listed, kept, "a near one is cut first");
    Ok(())
}

#[test]
fn one_entry() -> Fallible {
    // The walk hits collider 5. Collider 7 is near at the end: the first found stays.
    let wall = mirrored(|scene| {
        let (slot, handle) = scene.body(0, 0.0, 0.0)?;
        scene.boxed(handle, (0.2, 0.5), (1.0, 1.0), 5, SOLID)?;
        scene.boxed(handle, (0.1, 0.08), (0.4, 1.62), 7, SOLID)?;
        let hero = scene.hero(Shape::Box, 0.0, 1.0)?;
        Ok(seen(&scene.meet(hero, 1.0, 0.0)?, &[slot]))
    })?;
    check(&wall, &[1.0, 0.0, 5.0, -1.0, 0.0, 1.0], "the first found");
    // The walk hits the wall of the body the fall ends on: collider and normal of the ground.
    let under = mirrored(|scene| {
        let (slot, handle) = scene.body(0, 0.0, 0.0)?;
        scene.boxed(handle, (5.0, 0.5), (0.0, -0.5), 7, SOLID)?;
        scene.boxed(handle, (0.2, 1.0), (1.2, 1.0), 5, SOLID)?;
        let hero = scene.hero(Shape::Box, 0.0, 1.0)?;
        Ok(seen(&scene.meet(hero, 1.0, -1.0)?, &[slot]))
    })?;
    check(&under, &[1.0, 0.0, 7.0, 0.0, 1.0, 1.0], "the ground");
    Ok(())
}

#[test]
fn not_listed() -> Fallible {
    let trace = mirrored(|scene| {
        let mine = (1, 1);
        let kind = scene.engine.register_component(&[0]);
        let kind = kind.map_err(Physics2DError::Core)?;
        let control = scene.block((-0.3, 0.3), (1.51, 1.7))?;
        // One side of a pair is enough, so neither side lists the other.
        scene.block_of(0, (-0.6, -0.31), (0.5, 0.9), (0, (2, 2)))?;
        scene.block_of(0, (0.31, 0.6), (0.5, 0.9), (1, mine))?;
        let off = scene.block((0.31, 0.6), (1.0, 1.4))?;
        let asleep = scene.block((-0.6, -0.31), (1.0, 1.4))?;
        let generation = scene.engine.get_entity_generation(asleep);
        let added = scene
            .engine
            .add_component(asleep, generation, kind, &[0; 4]);
        assert_eq!(added.map_err(Physics2DError::Core)?, true, "the row");
        let (x, y) = scene.at(0.0, -0.01);
        let chunk = scene
            .engine
            .physics_load_tilemap_chunk_body(7, 7 | 0x8000_0000, x, y)?;
        scene.boxed(chunk, (5.0, 0.5), (0.0, 0.0), 0, SOLID)?;
        let (hero, handle) = scene.body(2, 0.0, 1.0)?;
        scene.dress(handle, Shape::Box, mine)?;
        // A second collider of the hero's own body.
        scene.boxed(handle, (0.1, 0.1), (0.0, 0.0), 9, (0, mine))?;
        scene.engine.physics_step(DT)?;
        scene.engine.physics_set_collider_enabled(off, 0, false)?;
        let slept = scene.engine.set_entity_dormant(asleep, generation, true);
        assert_eq!(slept.map_err(Physics2DError::Core)?, true, "dormant");
        let mut trace = Trace::new();
        for dx in [0.0, 0.2] {
            let (_, meets) = scene.peek(hero, dx, -0.02)?;
            trace.extend(seen(&meets, &[control]));
        }
        Ok(trace)
    })?;
    let only = [1.0, 0.0, 0.0, 0.0, -1.0, 1.0];
    check(&trace, &only.repeat(2), "only the control");
    // The way up of a climb is not a meeting, what it goes over to is. Nothing that a climb
    // or a snap not taken hits is met.
    let casts = mirrored(|scene| {
        scene.floor()?;
        let wall = scene.block((0.8, 1.0), (0.0, 3.0))?;
        let ceiling = scene.block((-0.5, 0.5), (1.31, 1.5))?;
        scene.block((-4.2, -3.0), (0.0, 0.3))?;
        let head = scene.block((-4.15, -3.9), (1.4, 1.6))?;
        scene.enemy(1, (8.5, 9.0), (0.0, 0.3))?;
        let low = scene.block((8.55, 8.8), (1.4, 1.6))?;
        let under = scene.hero(Shape::Box, 0.0, REST)?;
        let climbs = scene.hero(Shape::Box, -5.0, REST)?;
        let jumps = scene.hero(Shape::Box, 5.0, REST + 0.2)?;
        let refused = scene.hero(Shape::Box, 7.9, REST)?;
        scene.snap = 0.3;
        let meets = scene.meet(under, 0.5, -0.02)?;
        let mut trace = of(&meets, ceiling);
        trace.extend(of(&meets, wall));
        trace.extend(of(&scene.meet(climbs, 0.7, -0.02)?, head));
        trace.extend(seen(&scene.meet(jumps, 0.0, 0.02)?, &[]));
        trace.extend(of(&scene.meet(refused, 0.7, -0.02)?, low));
        Ok(trace)
    })?;
    let met = [-1.0, 0.0, 1.0, -1.0, 0.0, 1.0, 0.0];
    check(&casts, &met, "the casts of a move");
    // A push on a high wall climbs a hair each move and stays on the floor: what the way over
    // meets up there is not met. The enemy on the edge of the wall is 20 gaps up or more.
    let walls = shapes().flat_map(|shape| [1.2, 1.3].map(|top| (shape, top)));
    // The capsule, round at the top, is that far from a lower one too.
    for (shape, top) in walls.chain([(Shape::Capsule, 1.1)]) {
        let pushed = mirrored(|scene| {
            scene.floor()?;
            let wall = scene.block((1.0, 3.0), (0.0, top))?;
            let above = scene.enemy(2, (1.0, 1.6), (top + 0.01, 1.9))?;
            let hero = scene.hero(shape, 0.65, REST)?;
            for n in 0..10 {
                let meets = scene.meet(hero, 0.05, -0.02)?;
                let case = format!("{shape:?} {top} move {n}");
                check(&of(&meets, above), &[], &case);
            }
            Ok(of(&scene.meet(hero, 0.05, -0.02)?, wall))
        })?;
        check(&pushed, &[-1.0, 0.0, 1.0], &format!("{shape:?} {top} wall"));
    }
    Ok(())
}

#[test]
fn one_way() -> Fallible {
    for (shape, line) in shapes().flat_map(|shape| [false, true].map(|line| (shape, line))) {
        // Up through it, then down onto it.
        mirrored(|scene| {
            scene.floor()?;
            let shelf = scene.shelf(line, (-3.0, 3.0), 1.4)?;
            let hero = scene.hero(shape, 0.0, REST)?;
            for n in 0..25 {
                let meets = scene.meet(hero, 0.0, 0.1)?;
                check(&of(&meets, shelf), &[], &format!("{line} up {n}"));
            }
            let mut landed = 0;
            for n in 0..30 {
                let (words, meets) = scene.peek(hero, 0.0, -0.1)?;
                scene.engine.physics_step(DT)?;
                let on = words[0] == 1 && words[1] == shelf;
                let want: &[f32] = if on { &[0.0, 1.0, 1.0] } else { &[] };
                check(&of(&meets, shelf), want, &format!("{line} down {n}"));
                landed += u32::from(on);
            }
            assert_eq!(landed > 10, true, "{shape:?} {line}: {landed}");
            Ok(vec![0.0])
        })?;
        // Over its middle, and beside it: neither is met. The solid control beside is.
        let held = mirrored(|scene| {
            let shelf = scene.shelf(line, (-3.0, 3.0), 1.0)?;
            let beside = scene.shelf(line, (0.34, 0.6), 1.9)?;
            let control = scene.block((-0.6, -0.34), (1.7, 2.1))?;
            let middle = scene.hero(shape, 0.0, 1.0)?;
            let aside = scene.hero(shape, 0.0, 1.85)?;
            let mut trace = Trace::new();
            for (dx, dy) in [(0.0, 0.0), (0.0, -0.02), (0.02, 0.0)] {
                let (_, meets) = scene.peek(middle, dx, dy)?;
                trace.extend(of(&meets, shelf));
            }
            let meets = scene.meet(aside, 0.0, 0.0)?;
            trace.extend(of(&meets, beside));
            trace.extend(of(&meets, control));
            Ok(trace)
        })?;
        check(&held, &[1.0, 0.0, 0.0], &format!("{shape:?} {line} held"));
    }
    Ok(())
}

/// A hero 16 pixels square at 50 pixels a metre, and a body of `kind` `away` in front of it.
fn small(scene: &mut Scene, kind: u8, away: f32) -> Result<(u32, u32), Physics2DError> {
    let x = 0.32 + away;
    let body = scene.block_of(kind, (x - 0.16, x + 0.16), (0.84, 1.16), SOLID)?;
    let hero = scene.square((0.16, 0.16), 0.0, 1.0)?;
    Ok((hero, body))
}

#[test]
fn near() -> Fallible {
    // The gap of this hero, 0.16 pixel, and the step of 100 pixels a second, both in metres.
    let (gap, step) = (0.0032_f32, 2.0 * DT);
    for kind in [1, 2] {
        // A block, then the body goes on by one step.
        let after = mirrored_at(50.0, |scene| {
            let (hero, body) = small(scene, kind, 0.05)?;
            scene.drive(kind, body, (0.37 + step, 1.0), 2.0)?;
            let mut trace = of(&scene.meet(hero, 0.2, 0.0)?, body);
            let away = scene.place(body)?.0 - scene.place(hero)?.0 - 0.32;
            let gaps = (away / gap).round();
            assert_eq!(gaps, 11.0, "{away}");
            trace.extend(of(&scene.meet(hero, 0.0, 0.0)?, body));
            Ok(trace)
        })?;
        let want = [-1.0, 0.0, 1.0, -1.0, 0.0, 0.0];
        check(&after, &want, &format!("{kind} a step away"));
        for (gaps, listed) in [(4.0, true), (11.9, true), (16.0, false), (30.0, false)] {
            let rest = mirrored_at(50.0, |scene| {
                let (hero, body) = small(scene, kind, gaps * gap)?;
                let mut trace = Trace::new();
                for _ in 0..60 {
                    trace.extend(of(&scene.meet(hero, 0.0, 0.0)?, body));
                }
                Ok(trace)
            })?;
            let want = if listed {
                [-1.0, 0.0, 0.0].repeat(60)
            } else {
                Vec::new()
            };
            check(&rest, &want, &format!("{kind} at rest {gaps} gaps"));
        }
        // It keeps pushing on a still body: it is met at each move.
        let pushed = mirrored_at(50.0, |scene| {
            let (hero, body) = small(scene, 2, 0.05)?;
            let mut trace = Trace::new();
            for _ in 0..60 {
                trace.extend(of(&scene.meet(hero, 0.1, 0.0)?, body));
            }
            Ok(trace)
        })?;
        check(&pushed, &[-1.0, 0.0, 1.0].repeat(60), "pushed");
    }
    Ok(())
}

/// Asks each move with and without the list, for both bits 1: the same 6 words. Then moves as a
/// game does. Answers in how many moves bit 1 changed the answer.
fn same(
    scene: &mut Scene,
    hero: u32,
    moves: &[(f32, f32)],
    mut before: impl FnMut(&mut Scene, usize) -> Fallible,
) -> Result<u32, Physics2DError> {
    let mut held = 0;
    for (n, &(dx, dy)) in moves.iter().enumerate() {
        before(scene, n)?;
        let mut numbers = scene.numbers(dx, dy);
        let mut answers = [[0; 6]; 4];
        for (bits, answer) in [0.0, 1.0, 2.0, 3.0].into_iter().zip(&mut answers) {
            numbers[6] = bits;
            *answer = scene.call(hero, numbers)?;
        }
        let [free, grounded, listed, both] = answers;
        assert_eq!(free, listed, "move {n}: 0 and 2");
        assert_eq!(grounded, both, "move {n}: 1 and 3");
        held += u32::from(free != grounded);
        numbers[6] = scene.was[hero as usize];
        scene.was[hero as usize] = scene.call(hero, numbers)?[0] as f32;
        scene.engine.physics_step(DT)?;
    }
    Ok(held)
}

#[test]
fn same_move() -> Fallible {
    for shape in shapes() {
        // A step, a wall, a dynamic body, a one-way platform and a lift.
        mirrored(|scene| {
            scene.floor()?;
            scene.block((1.0, 2.0), (-1.0, 0.3))?;
            scene.block((4.0, 5.0), (0.0, 3.0))?;
            scene.block_of(1, (2.5, 2.8), (0.01, 0.3), SOLID)?;
            scene.shelf(true, (-2.0, 0.5), 1.4)?;
            let lift = scene.block_of(2, (-6.0, -3.0), (-0.2, 0.1), SOLID)?;
            let hero = scene.hero(shape, 0.0, REST)?;
            let mut moves = vec![(0.05, -0.05); 90];
            moves.extend([(-0.05, 0.1); 20]);
            moves.extend([(-0.05, -0.05); 120]);
            let mut y = -0.05;
            same(scene, hero, &moves, |scene, _| {
                y += 0.005;
                scene.drive(2, lift, (-4.5, y), 0.0)
            })?;
            Ok(vec![0.0])
        })?;
    }
    // The control: a capsule that falls on the corner of a step, where bit 1 decides.
    let held = mirrored(|scene| {
        scene.block((-3.0, 0.0), (-1.0, 0.0))?;
        let hero = scene.hero(Shape::Capsule, 0.25, 0.39)?;
        scene.was[hero as usize] = 1.0;
        let held = same(scene, hero, &[(0.0, -0.05); 9], |_, _| Ok(()))?;
        Ok(vec![f32::from(held > 0)])
    })?;
    check(&held, &[1.0], "bit 1 changes an answer");
    Ok(())
}
