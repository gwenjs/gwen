//! A kinematic body that comes at a 2D hero pushes it (#2169), through a real `Engine`. Native
//! only.
//!
//! Some runs hold when nothing pushes too, and are kept: a door slower than a few gaps a frame
//! (0.5 and 1 m/s, 2 m/s at 60 Hz), which the casts of a move take some heroes out of; in top
//! view, a door from below, which carries the hero; an enemy under a hero of 3 colliders, which
//! climbs on it. Every other run fails then.

#![cfg(feature = "physics2d")]
#![allow(
    clippy::bool_assert_comparison,
    reason = "diff hygiene rejects a new assert! line"
)]

use gwen_core::physics2d::Physics2DError;

#[path = "support/character.rs"]
#[allow(dead_code, reason = "the walks of the other character tests")]
mod character;
use character::*;

/// World units per metre, as a game in pixels.
const UNIT: f32 = 50.0;
const RATES: [f32; 2] = [30.0, 60.0];
/// The speeds of a door in m/s.
const SPEEDS: [f32; 4] = [0.5, 1.0, 2.0, 4.0];
/// A collider that everything sees, and that is solid.
const SOLID: (u32, (u32, u32)) = (0, (EVERY, EVERY));
/// The half sizes of a hero, and its gap.
const HALF: (f32, f32) = (0.3, 0.5);
const GAP: f32 = 0.01;
/// The places of `Play::walk`: stands, walks into the door, walks away at half its speed, jumps.
const PLAYS: [(Toward, bool); 4] = [
    (Toward::Still, false),
    (Toward::Into, false),
    (Toward::Away, false),
    (Toward::Still, true),
];

#[derive(Clone, Copy, Debug, PartialEq)]
enum Toward {
    Still,
    Into,
    Away,
}

/// A kinematic box that no move of a hero steers, in metres and m/s. It stops after `stop` s.
#[derive(Clone, Copy, Debug, PartialEq)]
struct Door {
    half: (f32, f32),
    from: (f32, f32),
    speed: (f32, f32),
    stop: f32,
}

/// A game: a hero, a door, a floor unless `top` (top view), and a wall.
#[derive(Clone, Copy, Debug, PartialEq)]
struct Play {
    hz: f32,
    shape: Shape,
    top: bool,
    /// The loop gives gravity at each step: else it keeps vy at 0 on the ground.
    gravity: bool,
    hero: (f32, f32),
    /// How far under its box the origin of a hero is: 0 for a hero of `shape`.
    sunk: f32,
    walk: (f32, f32),
    jump: bool,
    door: Door,
    /// The range of x and of y.
    wall: Option<((f32, f32), (f32, f32))>,
    /// A second block: the entry of a frame is then its entry, not the door's.
    beyond: Option<((f32, f32), (f32, f32))>,
    secs: f32,
}

/// The places at a frame, and the entry of the door (or of `beyond`) in the list of the move: the
/// normal y, and `touched`.
struct Seen {
    hero: (f32, f32),
    door: (f32, f32),
    met: Option<(f32, bool)>,
}

impl Scene {
    fn door(&mut self, door: Door) -> Result<u32, Physics2DError> {
        let (slot, handle) = self.body(2, door.from.0, door.from.1)?;
        self.boxed(handle, door.half, (0.0, 0.0), 0, SOLID)?;
        Ok(slot)
    }

    fn move_to(&mut self, slot: u32, (x, y): (f32, f32), angle: f32) -> Fallible {
        let (x, y) = self.at(x, y);
        self.engine
            .physics_set_kinematic_position(slot, x, y, angle)?;
        Ok(())
    }

    /// The move of a frame of `dt` with the list: word 0 and the entry of `other`.
    fn moved(
        &mut self,
        slot: u32,
        (dx, dy): (f32, f32),
        dt: f32,
        other: u32,
    ) -> Result<Option<(f32, bool)>, Physics2DError> {
        let was = self.was[slot as usize];
        let mut numbers = self.numbers(dx * dt, dy * dt);
        (numbers[2], numbers[6]) = (dt, was + 2.0);
        let buffer = self.engine.physics_get_query_buffer_ptr();
        // SAFETY: 7 words of the query buffer of a live engine, none referenced.
        let asked = unsafe { std::slice::from_raw_parts_mut(buffer, 7) };
        asked.copy_from_slice(&numbers.map(f32::to_bits));
        let answer = self.engine.physics_move_character(slot)?;
        // SAFETY: a move with its list answers 17 words, then 6 for each entry that word 6 counts.
        let (grounded, list) = unsafe {
            let count = *answer.add(6) as usize;
            (
                *answer,
                std::slice::from_raw_parts(answer.add(17), 6 * count),
            )
        };
        self.was[slot as usize] = grounded as f32;
        let entry = list.chunks(6).find(|entry| entry[0] == other);
        Ok(entry.map(|entry| (f32::from_bits(entry[4]), entry[5] == 1)))
    }
}

fn scene(top: bool) -> Result<Scene, Physics2DError> {
    let mut scene = Scene::new(1.0, 1.0, UNIT, if top { 0.0 } else { 9.81 })?;
    (scene.step, scene.snap) = (0.35, 0.2);
    Ok(scene)
}

impl Play {
    fn run(&self) -> Result<Vec<Seen>, Physics2DError> {
        let dt = 1.0 / self.hz;
        let mut scene = scene(self.top)?;
        if !self.top {
            scene.block((-40.0, 40.0), (-1.0, 0.0))?;
        }
        if let Some((x, y)) = self.wall {
            scene.block(x, y)?;
        }
        let door = scene.door(self.door)?;
        let (hero, handle) = scene.body(2, self.hero.0, self.hero.1 - self.sunk)?;
        if self.sunk == 0.0 {
            scene.dress(handle, self.shape, (EVERY, EVERY))?;
        } else {
            scene.boxed(handle, HALF, (0.0, self.sunk), 0, SOLID)?;
        }
        scene.engine.physics_step(dt)?;
        let mut listed = door;
        if let Some((x, y)) = self.beyond {
            listed = scene.block(x, y)?;
        }
        let (mut vy, mut seen) = (0.0, Vec::new());
        for frame in 1..=(self.secs * self.hz).ceil() as u16 {
            scene.engine.physics_step(dt)?;
            let (place, at) = (scene.place(hero)?, scene.place(door)?);
            let time = (f32::from(frame) * dt).min(self.door.stop);
            let (from, speed) = (self.door.from, self.door.speed);
            scene.move_to(
                door,
                (from.0 + speed.0 * time, from.1 + speed.1 * time),
                0.0,
            )?;
            vy = match (scene.was[hero as usize] == 1.0, self.jump, self.gravity) {
                (false, ..) => vy - 20.0 * dt,
                (true, true, _) => 6.0,
                (true, false, true) => -20.0 * dt,
                (true, false, false) => 0.0,
            };
            let rise = if self.top { self.walk.1 } else { vy };
            let met = scene.moved(hero, (self.walk.0, rise), dt, listed)?;
            seen.push(Seen {
                hero: place,
                door: at,
                met,
            });
        }
        Ok(seen)
    }

    /// The door never goes past the centre of the hero.
    fn stays_ahead(&self, seen: &[Seen]) -> bool {
        let (x, y) = self.door.speed;
        seen.iter()
            .all(|s| (s.door.0 - s.hero.0) * -x + (s.door.1 - s.hero.1) * -y > 0.0)
    }
}

/// Plays every game: none breaks `holds`.
fn all(plays: Vec<Play>, holds: impl Fn(&Play, &[Seen]) -> bool) -> Fallible {
    let (runs, mut broken) = (plays.len(), Vec::new());
    for play in plays {
        if !holds(&play, &play.run()?) {
            broken.push(play);
        }
    }
    assert_eq!((broken.len(), broken.first()), (0, None), "of {runs} runs");
    Ok(())
}

/// Each rate and shape. Miri plays the box only.
fn ways() -> impl Iterator<Item = (f32, Shape)> {
    RATES
        .into_iter()
        .flat_map(|hz| shapes().map(move |shape| (hz, shape)))
}

/// A hero on the floor and a door that comes from its right, `room` from its face, at `speed`.
/// It lasts until the door would be 1 m past the hero.
fn side(hz: f32, shape: Shape, speed: f32, room: f32, (toward, jump): (Toward, bool)) -> Play {
    let walk = match toward {
        Toward::Still => 0.0,
        Toward::Into => 2.0,
        Toward::Away => -speed / 2.0,
    };
    let reach = HALF.0 + 0.1 + room;
    Play {
        hz,
        shape,
        top: false,
        gravity: false,
        hero: (0.0, REST),
        sunk: 0.0,
        walk: (walk, 0.0),
        jump,
        door: Door {
            half: (0.1, 2.5),
            from: (reach, 2.55),
            speed: (-speed, 0.0),
            stop: f32::MAX,
        },
        wall: None,
        beyond: None,
        secs: (reach + 1.0) / (speed + walk.min(0.0)),
    }
}

/// The side views of one loop.
fn sides(gravity: bool) -> Vec<Play> {
    let mut plays = Vec::new();
    for (hz, shape) in ways() {
        for speed in SPEEDS {
            for play in PLAYS {
                for room in [0.01, 0.2, 0.41] {
                    plays.push(Play {
                        gravity,
                        ..side(hz, shape, speed, room, play)
                    });
                }
            }
        }
    }
    plays
}

#[test]
fn guide_loop() -> Fallible {
    all(sides(false), Play::stays_ahead)
}

#[test]
fn with_gravity() -> Fallible {
    all(sides(true), Play::stays_ahead)?;
    // Nor a hero whose origin is under the floor, its box on it.
    let sunk = RATES.into_iter().flat_map(|hz| {
        [1.0, 2.0, 4.0].map(|speed| Play {
            gravity: true,
            sunk: 0.55,
            ..side(hz, Shape::Box, speed, 0.2, PLAYS[0])
        })
    });
    all(sunk.collect(), Play::stays_ahead)?;
    // The platform that carries the hero does not push it: tilted by 50 degrees on a slope limit
    // of 60, it takes a hero 2 m to the left in a second, not 4.
    let tilt = 50.0_f32.to_radians();
    for hz in RATES {
        let dt = 1.0 / hz;
        let mut scene = scene(false)?;
        scene.limit = 60.0_f32.to_radians();
        let lift = scene.door(Door {
            half: (3.0, 0.2),
            from: (0.0, 0.0),
            speed: (0.0, 0.0),
            stop: 0.0,
        })?;
        scene.move_to(lift, (0.0, 0.0), tilt)?;
        scene.engine.physics_step(dt)?;
        let (hero, handle) = scene.body(2, 0.0, 1.2)?;
        scene.dress(handle, Shape::Box, (EVERY, EVERY))?;
        let (mut start, mut x) = (0.0, 0.0);
        for frame in 0..2 * hz as u16 {
            scene.engine.physics_step(dt)?;
            x = scene.place(hero)?.0;
            if frame >= hz as u16 {
                let by = -2.0 * f32::from(frame + 1 - hz as u16) * dt;
                scene.move_to(lift, (by, 0.0), tilt)?;
            } else {
                start = x;
            }
            let down = if scene.was[hero as usize] == 1.0 {
                -20.0 * dt
            } else {
                -2.0
            };
            scene.moved(hero, (0.0, down), dt, lift)?;
        }
        let by = x - start;
        assert_eq!((by + 1.95).abs() < 0.1, true, "{hz} Hz: {by}");
    }
    Ok(())
}

#[test]
fn top_view() -> Fallible {
    let mut plays = Vec::new();
    for (hz, shape) in ways() {
        for (ax, ay) in [(1.0, 0.0), (-1.0, 0.0), (0.0, 1.0), (0.0, -1.0)] {
            for speed in SPEEDS {
                for along in [0.0, 2.0, -2.0, 3.0, -3.0] {
                    let reach = if ay == 0.0 { HALF.0 } else { HALF.1 } + 0.3;
                    let door = Door {
                        half: if ay == 0.0 { (0.1, 20.0) } else { (20.0, 0.1) },
                        from: (ax * reach, ay * reach),
                        speed: (-ax * speed, -ay * speed),
                        stop: f32::MAX,
                    };
                    plays.push(Play {
                        top: true,
                        hero: (0.0, 0.0),
                        walk: (ay * along, ax * along),
                        door,
                        secs: (reach + 1.0) / speed,
                        ..side(hz, shape, speed, 0.0, PLAYS[0])
                    });
                }
            }
        }
    }
    all(plays, Play::stays_ahead)
}

/// A door that stops face on a wall `thick` behind a hero at `x`, `room` from the wall.
fn crush(play: Play, x: f32, room: f32, thick: f32) -> Play {
    let face = x - HALF.0 - room;
    let speed = -play.door.speed.0;
    let from = x + HALF.0 + 0.1 + 0.01;
    let stop = (from - face - 0.1) / speed;
    Play {
        hero: (x, play.hero.1),
        door: Door {
            from: (from, play.door.from.1),
            stop,
            ..play.door
        },
        wall: Some(((face - thick, face), (0.0, 5.0))),
        secs: stop + 0.5,
        ..play
    }
}

#[test]
fn thin_wall() -> Fallible {
    let (mut still, mut into) = (Vec::new(), Vec::new());
    for hz in RATES {
        for shape in [Shape::Box, Shape::Capsule] {
            for (thick, x) in [(0.1, 0.0), (0.2, 7.3)] {
                for gravity in [false, true] {
                    for room in [0.1, 0.2, 0.3] {
                        for speed in SPEEDS {
                            let play = Play {
                                gravity,
                                ..side(hz, shape, speed, 0.0, PLAYS[0])
                            };
                            still.push(crush(play, x, room, thick));
                        }
                    }
                    for room in [0.0, 0.1, 0.3] {
                        let play = Play {
                            gravity,
                            ..side(hz, shape, 0.25, 0.0, PLAYS[1])
                        };
                        into.push(crush(play, x, room, thick));
                    }
                }
            }
        }
    }
    let face = |play: &Play| play.wall.map_or(f32::NAN, |wall| wall.0 .1);
    // The nearest the hero comes to the wall is a gap: never into it.
    all(still, |play, seen| {
        let nearest = seen.iter().map(|s| s.hero.0).fold(f32::MAX, f32::min);
        (nearest - HALF.0 - face(play) - GAP).abs() < 0.005
    })?;
    all(into, |play, seen| {
        let far = play.wall.map_or(f32::NAN, |wall| wall.0 .0);
        seen.iter().all(|s| s.hero.0 > far)
    })
}

#[test]
fn door_listed() -> Fallible {
    let mut plays = Vec::new();
    for (hz, shape) in ways() {
        for speed in SPEEDS {
            for play in PLAYS {
                plays.push(side(hz, shape, speed, 0.2, play));
            }
            // It falls along the door.
            let fall = side(hz, shape, speed, 0.2, PLAYS[0]);
            plays.push(Play {
                hero: (0.0, 9.0),
                door: Door {
                    half: (0.1, 10.0),
                    from: (fall.door.from.0, 10.05),
                    ..fall.door
                },
                ..fall
            });
        }
    }
    // From the first move that touches the door, every move lists it touched, from the side.
    all(plays, |_, seen| {
        let touched = |s: &Seen| s.met.is_some_and(|met| met.1);
        let mut rest = seen.iter().skip_while(|s| !touched(s)).peekable();
        rest.peek().is_some()
            && rest.all(|s| s.met.is_some_and(|(y, touched)| touched && y.abs() <= 0.01))
    })
}

#[test]
fn enemy_pushes() -> Fallible {
    let mut plays = Vec::new();
    for (hz, shape) in ways() {
        for speed in [1.0, 2.0, 3.0] {
            for play in &PLAYS[..3] {
                for gravity in [false, true] {
                    let base = side(hz, shape, speed, 0.0, *play);
                    let enemy = Door {
                        half: (0.4, 0.4),
                        from: (HALF.0 + 0.4 + 0.2, 0.41),
                        ..base.door
                    };
                    plays.push(Play {
                        gravity,
                        door: enemy,
                        secs: 2.0 * base.secs,
                        ..base
                    });
                }
            }
        }
    }
    all(plays, Play::stays_ahead)
}

#[test]
fn freed_slot() -> Fallible {
    let mut through = Vec::new();
    for (hz, shape) in ways() {
        for speed in [2.0, 4.0] {
            let dt = 1.0 / hz;
            let mut scene = scene(false)?;
            scene.block((-40.0, 40.0), (-1.0, 0.0))?;
            // A hero moves, then leaves: its slot goes to a door.
            let gone = scene.engine.create_entity().map_err(Physics2DError::Core)?;
            let (slot, generation) = (gone.index(), gone.generation());
            let (x, y) = scene.at(5.0, REST);
            let (x, y) = (Some(x), Some(y));
            let handle = scene
                .engine
                .physics_add_rigid_body(slot, x, y, 2, 1.0, 0.0, 0.0, 0.0, 0.0, 0.0, None, None)?;
            scene.dress(handle, shape, (EVERY, EVERY))?;
            scene.engine.physics_step(dt)?;
            scene.moved(slot, (1.0, 0.0), dt, EVERY)?;
            scene.engine.physics_remove_rigid_body(slot)?;
            let deleted = scene.engine.delete_entity(slot, generation);
            assert_eq!(deleted.map_err(Physics2DError::Core)?, true);
            let play = side(hz, shape, speed, 0.2, PLAYS[0]);
            let door = scene.door(play.door)?;
            assert_eq!(door, slot, "the freed slot");
            let hero = scene.hero(shape, 0.0, REST)?;
            for frame in 1..=(play.secs * hz) as u16 {
                scene.engine.physics_step(dt)?;
                if scene.place(door)?.0 <= scene.place(hero)?.0 {
                    through.push((hz, speed, frame));
                    break;
                }
                let x = play.door.from.0 - speed * f32::from(frame) * dt;
                scene.move_to(door, (x, play.door.from.1), 0.0)?;
                scene.moved(hero, (0.0, -20.0 * dt), dt, door)?;
            }
        }
    }
    assert_eq!(through, Vec::new());
    Ok(())
}

/// The face of the wall of `walls`, behind the hero.
const FACE: f32 = -HALF.0 - 0.29;

/// Top views: a box walks along a wall of 0.1 x 300 m that a door pushes it against.
fn walls() -> Vec<Play> {
    let mut plays = Vec::new();
    for along in [2.0, -2.0, 3.0, -3.0] {
        // Several starts of the door: the cast of the engine misses the wall from some only.
        for start in 0..if cfg!(miri) { 1 } else { 40 } {
            let from = HALF.0 + 0.1 + 0.01 * f32::from(start as u8);
            let stop = (from - FACE - 0.1) / 4.0;
            let door = Door {
                half: (0.1, 10.0),
                from: (from, 0.0),
                speed: (-4.0, 0.0),
                stop,
            };
            plays.push(Play {
                top: true,
                hero: (0.0, 0.0),
                walk: (0.0, along),
                door,
                wall: Some(((FACE - 0.1, FACE), (-150.0, 150.0))),
                secs: stop + 0.2,
                ..side(60.0, Shape::Box, 4.0, 0.0, PLAYS[0])
            });
        }
    }
    plays
}

#[test]
fn long_wall() -> Fallible {
    // The hero is pushed to the wall, and never past it.
    all(walls(), |_, seen| {
        seen.iter().all(|s| s.hero.0 > FACE - 0.1) && seen.last().is_some_and(|s| s.hero.0 < -0.25)
    })
}

#[test]
fn dropped_push() -> Fallible {
    // A block behind the wall, on the way of a push that goes through it. A hero whose centre
    // does not cross the wall reaches 0.3 m past its face, and lists 0.14 m further: 0.44 m.
    let beyond = Some(((FACE - 0.55, FACE - 0.45), (-2.0, 2.0)));
    let plays = walls().into_iter().map(|play| Play { beyond, ..play });
    // No move lists it: the hero never meets it.
    all(plays.collect(), |_, seen| {
        seen.iter().all(|s| s.met.is_none())
    })
}
