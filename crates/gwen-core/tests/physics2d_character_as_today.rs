//! What `physics_move_character` answers today, to the bit, in the scenes that the fix of the
//! side door (#2169) must leave as they are. A print is the FNV-1a hash of the bits of the place
//! of each hero and of the 6 words of its move, at each step. One print per rate and loop, all
//! shapes and starts of a test folded in it. Recorded on the base. Native only.

#![cfg(feature = "physics2d")]
#![allow(
    clippy::bool_assert_comparison,
    reason = "the mirrored scenes of the support"
)]

use gwen_core::physics2d::Physics2DError;

#[path = "support/character.rs"]
#[allow(dead_code, reason = "the walks of the other character tests")]
mod character;
use character::*;

/// World units per metre, as a game in pixels.
const UNIT: f32 = 50.0;
const SHAPES: [Shape; 3] = [Shape::Box, Shape::Capsule, Shape::Balls];
const SPEEDS: [f32; 4] = [0.5, 1.0, 2.0, 4.0];
/// The walk of a hero in m/s, and whether it jumps each time it is grounded.
#[rustfmt::skip]
const PLAYS: [(f32, bool); 5] = [(0.0, false), (2.0, false), (-2.0, false), (0.0, true), (2.0, true)];

/// The prints at 30 Hz then 60 Hz, each in the loop of the guide then with gravity.
type Prints = [u64; 4];

/// A rate, a loop and a shape. The loop of the guide keeps vy at 0 on the ground; the other one
/// gives gravity at each step.
#[derive(Clone, Copy)]
struct Way {
    hz: f32,
    gravity: bool,
    shape: Shape,
}

#[derive(Clone, Copy, PartialEq)]
enum Kind {
    Solid,
    OneWay,
    Sensor,
    /// Its groups and those of the hero exclude each other.
    Excluded,
}

/// A kinematic body that no `physics_move_character` moves, in metres and m/s.
#[derive(Clone, Copy)]
struct Mover {
    kind: Kind,
    half: (f32, f32),
    from: (f32, f32),
    speed: (f32, f32),
}

fn mover(half: (f32, f32), from: (f32, f32), speed: (f32, f32)) -> Mover {
    let kind = Kind::Solid;
    Mover {
        kind,
        half,
        from,
        speed,
    }
}

/// A hero at the start, and what its player holds. `walk.1` counts in top view only.
#[derive(Clone, Copy)]
struct Player {
    from: (f32, f32),
    walk: (f32, f32),
    jump: bool,
}

fn player(x: f32, y: f32, walk: f32, jump: bool) -> Player {
    let (from, walk) = ((x, y), (walk, 0.0));
    Player { from, walk, jump }
}

/// The slot of the mover, and word 0 and word 1 of each answer.
struct Played {
    mover: u32,
    answers: Vec<(u32, u32)>,
}

impl Scene {
    fn kinematic(&mut self, mover: Mover) -> Result<u32, Physics2DError> {
        let (slot, handle) = self.body(2, mover.from.0, mover.from.1)?;
        let flags = match mover.kind {
            Kind::OneWay => {
                let (hw, hh) = (mover.half.0 * self.unit, mover.half.1 * self.unit);
                self.engine.physics_add_box_collider(
                    handle,
                    hw,
                    hh,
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
                return Ok(slot);
            }
            Kind::Solid => (0, (EVERY, EVERY)),
            Kind::Sensor => (1, (EVERY, EVERY)),
            Kind::Excluded => (0, (2, 2)),
        };
        self.boxed(handle, mover.half, (0.0, 0.0), 0, flags)?;
        Ok(slot)
    }
}

fn fold<const N: usize>(hash: &mut u64, words: [u32; N]) {
    for word in words {
        *hash = (*hash ^ u64::from(word)).wrapping_mul(0x0100_0000_01b3);
    }
}

/// Plays `secs` of a game, on a floor unless `top` (top view, no gravity). Each frame: the step,
/// the next place of the mover, then the move of each hero.
fn run(
    way: Way,
    top: bool,
    mover: Option<Mover>,
    players: &[Player],
    secs: f32,
    hash: &mut u64,
) -> Result<Played, Physics2DError> {
    let dt = 1.0 / way.hz;
    let mut scene = Scene::new(1.0, 1.0, UNIT, if top { 0.0 } else { 9.81 })?;
    (scene.step, scene.snap) = (0.35, 0.2);
    if !top {
        scene.block((-40.0, 40.0), (-1.0, 0.0))?;
    }
    let body = match mover {
        Some(mover) => Some((scene.kinematic(mover)?, mover)),
        None => None,
    };
    let excluded = mover.is_some_and(|mover| mover.kind == Kind::Excluded);
    let groups = if excluded { (1, 1) } else { (EVERY, EVERY) };
    let mut heroes = Vec::new();
    for &player in players {
        let (slot, handle) = scene.body(2, player.from.0, player.from.1)?;
        scene.dress(handle, way.shape, groups)?;
        heroes.push((slot, player, 0.0_f32));
    }
    scene.engine.physics_step(dt)?;
    let mut answers = Vec::new();
    for frame in 1..=(secs * way.hz) as u16 {
        scene.engine.physics_step(dt)?;
        for &(slot, ..) in &heroes {
            let (x, y) = scene.place(slot)?;
            fold(hash, [x.to_bits(), y.to_bits()]);
        }
        if let Some((slot, mover)) = body {
            let time = f32::from(frame) * dt;
            let (x, y) = scene.at(
                mover.from.0 + mover.speed.0 * time,
                mover.from.1 + mover.speed.1 * time,
            );
            scene
                .engine
                .physics_set_kinematic_position(slot, x, y, 0.0)?;
        }
        for (slot, player, vy) in &mut heroes {
            let was = scene.was[*slot as usize];
            *vy = match (was == 1.0, player.jump, way.gravity) {
                (false, ..) => *vy - 20.0 * dt,
                (true, true, _) => 6.0,
                (true, false, true) => -20.0 * dt,
                (true, false, false) => 0.0,
            };
            let rise = if top { player.walk.1 } else { *vy };
            let mut numbers = scene.numbers(player.walk.0 * dt, rise * dt);
            (numbers[2], numbers[6]) = (dt, was);
            let words = scene.call(*slot, numbers)?;
            fold(hash, words);
            scene.was[*slot as usize] = words[0] as f32;
            answers.push((words[0], words[1]));
        }
    }
    let mover = body.map_or(EVERY, |(slot, _)| slot);
    Ok(Played { mover, answers })
}

/// The prints of `play`, all shapes folded.
fn prints(mut play: impl FnMut(Way, &mut u64) -> Fallible) -> Result<Prints, Physics2DError> {
    let mut seen = [0xcbf2_9ce4_8422_2325; 4];
    let cases = [30.0, 60.0]
        .into_iter()
        .flat_map(|hz| [false, true].map(|gravity| (hz, gravity)));
    for (hash, (hz, gravity)) in seen.iter_mut().zip(cases) {
        for shape in SHAPES {
            play(Way { hz, gravity, shape }, hash)?;
        }
    }
    Ok(seen)
}

#[test]
fn next_to_a_still_or_leaving_door_as_today() -> Fallible {
    const BASE: Prints = [
        3_090_302_614_971_894_552,
        6_013_180_845_771_302_901,
        2_717_311_610_695_708_009,
        4_787_832_379_642_168_732,
    ];
    let seen = prints(|way, hash| {
        for speed in [0.0, 0.5, 1.0, 2.0, 4.0] {
            for x in [0.41, 0.6] {
                let door = mover((0.1, 5.0), (x, 5.05), (speed, 0.0));
                for (walk, jump) in PLAYS {
                    let hero = player(0.0, REST, walk, jump);
                    run(way, false, Some(door), &[hero], 1.0, hash)?;
                }
            }
        }
        Ok(())
    })?;
    assert_eq!(seen, BASE);
    Ok(())
}

#[test]
fn on_a_lift_up_or_down_as_today() -> Fallible {
    const BASE: Prints = [
        3_337_739_403_606_960_841,
        11_848_011_304_433_831_214,
        9_026_537_709_234_487_211,
        2_630_150_887_187_275_477,
    ];
    let seen = prints(|way, hash| {
        for speed in [0.5, 2.0, 4.0] {
            let up = mover((3.0, 0.1), (0.0, 0.5), (0.0, speed));
            let down = mover((3.0, 0.1), (0.0, 8.0), (0.0, -speed));
            let beside = mover((0.5, 1.0), (0.81, -1.0), (0.0, speed));
            for (walk, jump) in PLAYS {
                for x in [0.0, 0.7] {
                    let on = player(x, 0.6 + REST, walk, jump);
                    run(way, false, Some(up), &[on], 1.0, hash)?;
                    let on = player(x, 8.1 + REST, walk, jump);
                    run(way, false, Some(down), &[on], 1.0, hash)?;
                }
                for x in [0.0, -0.2] {
                    let hero = player(x, REST, walk, jump);
                    run(way, false, Some(beside), &[hero], 1.0, hash)?;
                }
            }
        }
        Ok(())
    })?;
    assert_eq!(seen, BASE);
    Ok(())
}

#[test]
fn grounded_on_a_sideways_lift_as_today() -> Fallible {
    const BASE: Prints = [
        14_927_076_649_797_477_173,
        17_611_291_648_339_998_587,
        6_554_096_769_109_881_311,
        9_867_888_560_259_820_906,
    ];
    let mut off = 0;
    let seen = prints(|way, hash| {
        for speed in SPEEDS {
            for speed in [speed, -speed] {
                let lift = mover((3.0, 0.1), (0.0, 0.5), (speed, 0.0));
                // No jump, and no walk that leaves the lift in a second.
                for walk in [0.0, 2.0, -2.0] {
                    for x in [0.0, 0.3] {
                        let on = player(x, 0.6 + REST, walk, false);
                        let played = run(way, false, Some(lift), &[on], 1.0, hash)?;
                        let on_it = (1, played.mover);
                        off += played.answers.iter().filter(|&&a| a != on_it).count();
                    }
                }
            }
        }
        Ok(())
    })?;
    assert_eq!((off, seen), (0, BASE));
    Ok(())
}

#[test]
fn under_a_lift_coming_down_as_today() -> Fallible {
    const BASE: Prints = [
        12_436_575_209_568_827_408,
        1_975_052_791_772_950_192,
        12_402_736_975_708_560_221,
        18_284_940_262_056_178_651,
    ];
    let seen = prints(|way, hash| {
        for speed in SPEEDS {
            let lift = mover((3.0, 0.1), (0.0, 1.6), (0.0, -speed));
            for (walk, jump) in PLAYS {
                for x in [0.0, 0.7] {
                    let hero = player(x, REST, walk, jump);
                    run(way, false, Some(lift), &[hero], 1.2, hash)?;
                }
            }
        }
        Ok(())
    })?;
    assert_eq!(seen, BASE);
    Ok(())
}

#[test]
fn one_way_kinematic_platform_as_today() -> Fallible {
    const BASE: Prints = [
        13_525_288_515_032_456_358,
        16_721_102_657_518_669_069,
        9_222_207_198_249_987_871,
        8_790_292_740_603_999_997,
    ];
    let one_way = |half, from, speed| Mover {
        kind: Kind::OneWay,
        ..mover(half, from, speed)
    };
    let seen = prints(|way, hash| {
        for speed in SPEEDS {
            let side = one_way((0.5, 0.1), (1.2, 0.5), (-speed, 0.0));
            let above = one_way((1.0, 0.1), (0.0, 2.0), (0.0, -speed));
            let below = one_way((1.0, 0.1), (0.0, -0.5), (0.0, speed));
            for platform in [side, above, below] {
                for (walk, jump) in PLAYS {
                    for x in [0.0, 0.2] {
                        let hero = player(x, REST, walk, jump);
                        run(way, false, Some(platform), &[hero], 1.0, hash)?;
                    }
                }
            }
            // Top view has no loop: in the prints of the guide only.
            if way.gravity {
                continue;
            }
            let door = one_way((0.1, 2.0), (1.0, 0.0), (-speed, 0.0));
            for walk in [(0.0, 0.0), (2.0, 0.0), (-2.0, 0.0), (0.0, 2.0)] {
                for y in [0.0, 1.8] {
                    let hero = Player {
                        walk,
                        ..player(0.0, y, 0.0, false)
                    };
                    run(way, true, Some(door), &[hero], 1.0, hash)?;
                }
            }
        }
        Ok(())
    })?;
    assert_eq!(seen, BASE);
    Ok(())
}

#[test]
fn sensor_and_excluded_doors_as_today() -> Fallible {
    const BASE: Prints = [
        13_481_708_023_681_001_477,
        14_966_356_563_718_809_189,
        9_729_381_669_465_209_221,
        9_823_938_026_687_595_077,
    ];
    let seen = prints(|way, hash| {
        for speed in SPEEDS {
            for kind in [Kind::Sensor, Kind::Excluded] {
                let door = mover((0.1, 5.0), (0.8, 5.05), (-speed, 0.0));
                let door = Mover { kind, ..door };
                for (walk, jump) in PLAYS {
                    for x in [0.0, -0.2] {
                        let hero = player(x, REST, walk, jump);
                        run(way, false, Some(door), &[hero], 1.0, hash)?;
                    }
                }
            }
        }
        Ok(())
    })?;
    assert_eq!(seen, BASE);
    Ok(())
}

#[test]
fn stomp_on_a_walking_enemy_as_today() -> Fallible {
    const BASE: Prints = [
        12_631_890_776_989_241_663,
        5_961_165_238_515_489_598,
        15_601_211_787_589_343_388,
        5_836_376_016_771_090_906,
    ];
    // The walk of the hero, and the starts of the enemy that it lands on at every speed.
    let starts = [(0.0, [0.4, 0.6, 0.8]), (2.0, [1.0, 1.2, 1.4])];
    let mut missed = 0;
    let seen = prints(|way, hash| {
        for speed in [1.0, 2.0, 3.0] {
            for (walk, starts) in starts {
                for x in starts {
                    let enemy = mover((0.4, 0.4), (x, 0.41), (-speed, 0.0));
                    let hero = player(0.0, 2.2, walk, false);
                    let played = run(way, false, Some(enemy), &[hero], 1.0, hash)?;
                    let landed = played.answers.iter().find(|answer| answer.0 == 1);
                    missed += usize::from(landed != Some(&(1, played.mover)));
                }
            }
        }
        Ok(())
    })?;
    assert_eq!((missed, seen), (0, BASE));
    Ok(())
}

#[test]
fn two_heroes_as_today() -> Fallible {
    const BASE: Prints = [
        6_505_614_448_995_241_936,
        14_714_432_570_951_999_676,
        11_089_002_634_049_401_410,
        5_480_028_034_634_158_181,
    ];
    // The place of B, then the walks of A and B. A starts at x 0 on the floor.
    let pairs = [
        ((1.2, REST), 3.0, 0.0),
        ((1.2, REST), 3.0, -3.0),
        ((1.2, REST), 3.0, -1.0),
        // B on A that walks, then B that falls on A.
        ((0.0, 1.0 + REST + 0.01), 2.0, 0.0),
        ((0.6, 2.6), 2.0, 0.0),
        ((0.8, REST), 3.0, 2.0),
    ];
    let seen = prints(|way, hash| {
        for ((x, y), a, b) in pairs {
            for further in [0.0, 0.1] {
                let heroes = [
                    player(0.0, REST, a, false),
                    player(x + further, y, b, false),
                ];
                run(way, false, None, &heroes, 1.5, hash)?;
            }
        }
        Ok(())
    })?;
    assert_eq!(seen, BASE);
    Ok(())
}
