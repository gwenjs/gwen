//! The platforms under `physics_move_character`: a kinematic body carries the hero, and a one-way
//! collider stops it only when it comes down on its holding side. Scenes of
//! `support/character.rs`. Native only.

#![cfg(feature = "physics2d")]
#![allow(
    clippy::bool_assert_comparison,
    reason = "diff hygiene rejects a new assert! line"
)]

use gwen_core::physics2d::body_record::COLLIDER_FLAG_ONE_WAY;
use gwen_core::physics2d::Physics2DError;

#[path = "support/character.rs"]
mod character;
use character::*;

/// A platform over x, -0.2 to 0 high: the hero rests on it at `REST`.
const WIDE: ((f32, f32), (f32, f32)) = ((-3.0, 3.0), (-0.2, 0.0));

/// A platform that moves, and its place at the start.
#[derive(Clone, Copy)]
struct Lift {
    slot: u32,
    centre: (f32, f32),
}

impl Scene {
    fn lift(&mut self, (x, y): ((f32, f32), (f32, f32))) -> Result<Lift, Physics2DError> {
        let slot = self.block_of(2, x, y, (0, (EVERY, EVERY)))?;
        let centre = ((x.0 + x.1) / 2.0, (y.0 + y.1) / 2.0);
        Ok(Lift { slot, centre })
    }

    fn one_way(&mut self, kind: u8, x: (f32, f32), y: (f32, f32)) -> Result<Lift, Physics2DError> {
        let centre = ((x.0 + x.1) / 2.0, (y.0 + y.1) / 2.0);
        let (slot, handle) = self.body(kind, centre.0, centre.1)?;
        let (hw, hh) = ((x.1 - x.0) / 2.0, (y.1 - y.0) / 2.0);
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
        Ok(Lift { slot, centre })
    }

    /// A one-way platform whose top is at `top` over `x`: a box, or a polyline with joints.
    fn shelf(
        &mut self,
        line: bool,
        kind: u8,
        x: (f32, f32),
        top: f32,
    ) -> Result<Lift, Physics2DError> {
        if !line {
            return self.one_way(kind, x, (top - 0.2, top));
        }
        let mid = (x.0 + x.1) / 2.0;
        let joints = [x.0, mid - 0.1, mid, mid + 0.2, x.1].map(|x| (x, top));
        let slot = self.line(u32::from(kind), &joints, COLLIDER_FLAG_ONE_WAY)?;
        let centre = (0.0, 0.0);
        Ok(Lift { slot, centre })
    }

    /// The next step puts `lift` at `by` from its start, turned by `turn`.
    fn aim(&mut self, lift: Lift, by: (f32, f32), turn: f32) -> Fallible {
        let (x, y) = self.at(lift.centre.0 + by.0, lift.centre.1 + by.1);
        let turn = turn * self.side * self.up;
        self.engine
            .physics_set_kinematic_position(lift.slot, x, y, turn)?;
        Ok(())
    }

    /// Rides `lift`, at its start, by `speeds`, one a frame. For each frame and hero: how far the
    /// hero is from its start offset from where the platform was at the move, plus its `dx`, and
    /// 1 when it stands on the platform.
    fn ride(
        &mut self,
        lift: Lift,
        heroes: &[u32],
        speeds: &[(f32, f32)],
        (dx, dy): (f32, f32),
    ) -> Result<Trace, Physics2DError> {
        let mut starts = Vec::new();
        for &hero in heroes {
            starts.push(self.place(hero)?);
        }
        let (mut lifted, mut walked, mut trace) = ((0.0, 0.0), 0.0, Trace::new());
        for &speed in speeds {
            let was = lifted;
            lifted = (was.0 + speed.0, was.1 + speed.1);
            walked += dx;
            self.aim(lift, lifted, 0.0)?;
            let mut moves = Vec::new();
            for &hero in heroes {
                moves.push(self.ask(hero, dx, dy)?);
            }
            self.engine.physics_step(DT)?;
            for ((&hero, start), moved) in heroes.iter().zip(&starts).zip(moves) {
                let (x, y) = self.place(hero)?;
                let stands = moved.grounded == 1.0 && moved.slot == lift.slot;
                trace.push(x - (start.0 + was.0 + walked));
                trace.push(y - (start.1 + was.1));
                trace.push(f32::from(stands));
            }
        }
        Ok(trace)
    }
}

/// `frames` times `speed`.
fn each(speed: (f32, f32), frames: usize) -> Vec<(f32, f32)> {
    vec![speed; frames]
}

/// Every frame of a ride is at its place, on the platform.
fn rode(ride: &[f32], case: &str) {
    let off = ride
        .chunks(3)
        .position(|frame| !close(frame, &[0.0, 0.0, 1.0]));
    let frame = off.map(|at| (at, &ride[3 * at..3 * at + 3]));
    assert_eq!(frame, None, "{case}");
}

/// Rides `speeds` with one hero of each shape, on a solid platform.
fn carried(speeds: &[(f32, f32)], walk: (f32, f32)) -> Fallible {
    for shape in shapes() {
        let ride = mirrored(|scene| {
            let lift = scene.lift(WIDE)?;
            let hero = scene.hero(shape, 0.0, REST)?;
            scene.ride(lift, &[hero], speeds, walk)
        })?;
        rode(&ride, &format!("{shape:?} {walk:?} {:?}", speeds[0]));
    }
    Ok(())
}

#[test]
fn carried_sideways() -> Fallible {
    for walk in [(0.0, 0.0), (0.01, 0.0), (-0.015, -0.02), (0.0, -0.02)] {
        carried(&each((0.02, 0.0), 60), walk)?;
    }
    for shape in shapes() {
        // No time has passed: nothing carries.
        let still = mirrored(|scene| {
            let lift = scene.lift(WIDE)?;
            let hero = scene.hero(shape, 0.0, REST)?;
            scene.aim(lift, (0.02, 0.0), 0.0)?;
            scene.engine.physics_step(DT)?;
            let mut numbers = scene.numbers(0.0, 0.0);
            numbers[2] = 0.0;
            scene.call(hero, numbers)?;
            scene.engine.physics_step(DT)?;
            let (x, y) = scene.place(hero)?;
            Ok(vec![x, y])
        })?;
        assert_eq!(close(&still, &[0.0, REST]), true, "{shape:?}: {still:?}");
        // A dynamic body under the hero carries nothing.
        let dynamic = mirrored(|scene| {
            let lift = scene.block_of(1, (-3.0, 3.0), (-0.2, 0.0), (0, (EVERY, EVERY)))?;
            let hero = scene.hero(shape, 0.0, REST)?;
            let (speed, _) = scene.at(1.2, 0.0);
            scene.engine.physics_set_linear_velocity(lift, speed, 0.0)?;
            scene.engine.physics_step(DT)?;
            scene.walk(hero, 0.0, 0.0)?;
            Ok(vec![scene.place(hero)?.0])
        })?;
        assert_eq!(close(&dynamic, &[0.0]), true, "{shape:?}: {dynamic:?}");
        // The ride that the two cases above refuse.
        carried(&each((0.02, 0.0), 2), (0.0, 0.0))?;
    }
    Ok(())
}

#[test]
fn carried_up() -> Fallible {
    carried(&each((0.0, 0.009), 60), (0.0, 0.0))?;
    carried(&each((0.0, 0.05), 60), (0.0, -0.02))?;
    carried(&each((0.01, 0.03), 40), (0.005, -0.02))?;
    // One gap a step: at the move, the top that rose is flush with the hero, and a cast on a wide
    // box can miss a flush face.
    for shape in shapes() {
        let ride = mirrored(|scene| {
            let lift = scene.lift(((-6.0, 6.0), (-0.2, 0.0)))?;
            let hero = scene.hero(shape, 0.0, REST)?;
            scene.ride(lift, &[hero], &each((0.0, 0.01), 30), (0.0, 0.0))
        })?;
        rode(&ride, &format!("{shape:?} one gap a step"));
    }
    Ok(())
}

#[test]
fn carried_down() -> Fallible {
    carried(&each((0.0, -0.005), 60), (0.0, 0.0))?;
    carried(&each((0.0, -0.06), 60), (0.0, -0.02))?;
    carried(&each((0.01, -0.03), 40), (0.005, -0.02))?;
    // A lift: up, down, then still.
    let lift = [(0.0, 0.05), (0.0, -0.05), (0.0, 0.0)].map(|speed| each(speed, 20));
    carried(&lift.concat(), (0.0, -0.02))
}

#[test]
fn carried_turning() -> Fallible {
    // 1 rad/s, so `DT` radians a step. The top is at 0.2: the surface under `x` rises by x * DT.
    for (shape, x) in shapes().flat_map(|shape| [2.0, -2.0].map(|x| (shape, x))) {
        // Where the lowest points of the hero are, from its centre.
        let reach = match shape {
            Shape::Box => 0.3,
            Shape::Capsule => 0.0,
            Shape::Balls => 0.1,
        };
        let turned = mirrored(|scene| {
            let lift = scene.lift(((-3.0, 3.0), (-0.2, 0.2)))?;
            let hero = scene.hero(shape, x, 0.71)?;
            scene.aim(lift, (0.0, 0.0), DT)?;
            scene.engine.physics_step(DT)?;
            let moved = scene.ask(hero, 0.0, 0.0)?;
            let under = 0.2 + x * DT;
            let across = moved.by.0 - -under * DT;
            let rise = moved.by.1 - moved.by.1.clamp((x - reach) * DT, (x + reach) * DT);
            let stands = moved.grounded == 1.0 && moved.slot == lift.slot;
            Ok(vec![across, rise, f32::from(stands)])
        })?;
        let there = close(&turned, &[0.0, 0.0, 1.0]);
        assert_eq!(there, true, "{shape:?} {x}: {turned:?}");
    }
    Ok(())
}

#[test]
fn carried_into_wall() -> Fallible {
    for (shape, dy) in shapes().flat_map(|shape| [0.0, -0.02].map(|dy| (shape, dy))) {
        let end = mirrored(|scene| {
            let lift = scene.lift(WIDE)?;
            scene.block((1.0, 1.5), (0.05, 3.0))?;
            let hero = scene.hero(shape, 0.0, REST)?;
            let mut grounded = 0.0;
            for n in 1..=60_u8 {
                scene.aim(lift, (0.02 * f32::from(n), 0.0), 0.0)?;
                let moved = scene.walk(hero, 0.0, dy)?;
                grounded = f32::from(moved.grounded == 1.0 && moved.slot == lift.slot);
            }
            let (x, y) = scene.place(hero)?;
            Ok(vec![x, y, grounded, scene.place(lift.slot)?.0])
        })?;
        let there = close(&end, &[0.69, REST, 1.0, 1.2]);
        assert_eq!(there, true, "{shape:?} {dy}: {end:?}");
    }
    Ok(())
}

#[test]
fn jump_off_platform() -> Fallible {
    let speeds = [(0.0, 0.0), (0.02, 0.0), (0.0, 0.03)];
    for (shape, speed) in shapes().flat_map(|shape| speeds.map(|speed| (shape, speed))) {
        let jump = mirrored(|scene| {
            let lift = scene.lift(WIDE)?;
            let hero = scene.hero(shape, 0.0, REST)?;
            let mut trace = scene.ride(lift, &[hero], &each(speed, 30), (0.0, -0.02))?;
            let from = scene.place(hero)?;
            for n in 31..=35_u8 {
                let by = (speed.0 * f32::from(n), speed.1 * f32::from(n));
                scene.aim(lift, by, 0.0)?;
                scene.walk(hero, 0.01, 0.1)?;
            }
            let (x, y) = scene.place(hero)?;
            trace.extend([x - (from.0 + 0.05), y - (from.1 + 0.5), 1.0]);
            Ok(trace)
        })?;
        rode(&jump, &format!("{shape:?} {speed:?}, the last is the jump"));
    }
    Ok(())
}

#[test]
fn jump_on_rising_platform() -> Fallible {
    // The speed of the platform, and the first moves up of the jump; then 0.008 less a frame.
    let jumps: [(f32, &[f32]); 5] = [
        (0.05, &[0.05]),
        (0.05, &[0.07]),
        (0.05, &[0.09]),
        (0.03, &[0.05]),
        (0.05, &[0.12, 0.03]),
    ];
    // Solid, then one-way: a box and a polyline.
    let platforms = [None, Some(false), Some(true)];
    for ((shape, platform), (speed, jump)) in shapes()
        .flat_map(|shape| platforms.map(|platform| (shape, platform)))
        .flat_map(|case| jumps.map(|jump| (case, jump)))
    {
        let end = mirrored(|scene| {
            let lift = match platform {
                None => scene.lift(WIDE)?,
                Some(line) => scene.shelf(line, 2, (-3.0, 3.0), 0.0)?,
            };
            let hero = scene.hero(shape, 0.0, REST)?;
            scene.ride(lift, &[hero], &each((0.0, speed), 10), (0.0, -0.02))?;
            // How low the hero went, and where it is, over the platform of its last move.
            let (mut low, mut over, mut dy, mut stands) = (0.0_f32, 0.0, 0.0, false);
            for n in 0..40_u8 {
                let was = speed * f32::from(10 + n);
                dy = match jump.get(usize::from(n)) {
                    Some(&up) => up,
                    None if stands => -0.02,
                    None => dy - 0.008,
                };
                scene.aim(lift, (0.0, was + speed), 0.0)?;
                let moved = scene.walk(hero, 0.0, dy)?;
                stands = moved.grounded == 1.0 && moved.slot == lift.slot;
                over = scene.place(hero)?.1 - was - REST;
                low = low.min(over);
            }
            Ok(vec![low, over, f32::from(stands)])
        })?;
        let there = close(&end, &[0.0, 0.0, 1.0]);
        assert_eq!(
            there, true,
            "{shape:?} {platform:?} {speed} {jump:?}: {end:?}"
        );
    }
    Ok(())
}

#[test]
fn two_heroes_carried() -> Fallible {
    for (shape, speed) in shapes().flat_map(|shape| [(0.02, 0.0), (0.01, 0.01)].map(|s| (shape, s)))
    {
        let ride = mirrored(|scene| {
            let lift = scene.lift(WIDE)?;
            let heroes = [-1.5, 1.0].map(|x| scene.hero(shape, x, REST));
            let [first, second] = heroes;
            scene.ride(lift, &[first?, second?], &each(speed, 60), (0.0, -0.02))
        })?;
        rode(&ride, &format!("{shape:?} {speed:?}"));
    }
    Ok(())
}

/// Each shape, on a box and on a polyline.
fn shelves() -> impl Iterator<Item = (Shape, bool)> {
    shapes().flat_map(|shape| [false, true].map(|line| (shape, line)))
}

#[test]
fn one_way_from_below() -> Fallible {
    for (shape, line) in shelves() {
        for dx in [0.0, 0.02] {
            let through = mirrored(|scene| {
                scene.floor()?;
                scene.shelf(line, 0, (-3.0, 3.0), 1.4)?;
                let hero = scene.hero(shape, 0.0, REST)?;
                scene.play(hero, dx, 0.1, 25)
            })?;
            let free = close(&through, &[25.0 * dx, REST + 2.5, 0.0]);
            assert_eq!(free, true, "{shape:?} {line} {dx}: {through:?}");
        }
        // It goes into the platform, or most of the way past, and falls back.
        for frames in [5, 8, 10, 13] {
            let back = mirrored(|scene| {
                scene.floor()?;
                scene.shelf(line, 0, (-3.0, 3.0), 1.4)?;
                let hero = scene.hero(shape, 0.0, REST)?;
                let mut trace = scene.play(hero, 0.0, 0.1, frames)?;
                trace.extend(scene.play(hero, 0.0, -0.1, 30)?);
                Ok(trace)
            })?;
            let up = REST + 0.1 * frames as f32;
            let there = close(&back, &[0.0, up, 0.0, 0.0, REST, 1.0]);
            assert_eq!(there, true, "{shape:?} {line} {frames}: {back:?}");
        }
    }
    Ok(())
}

#[test]
fn one_way_from_side() -> Fallible {
    // Across its middle, across its foot as a low step, and in the air.
    let cases = [(0.0, 0.6), (0.0, 0.3), (3.0, 3.2)];
    for ((shape, line), (height, top)) in
        shelves().flat_map(|shelf| cases.map(|case| (shelf, case)))
    {
        let end = mirrored(|scene| {
            scene.floor()?;
            scene.shelf(line, 0, (1.0, 1.5), top)?;
            let hero = scene.hero(shape, 0.0, height + REST)?;
            let dy = if height > 0.0 { 0.0 } else { -0.02 };
            scene.play(hero, 0.1, dy, 30)
        })?;
        let there = close(&end, &[3.0, height + REST, f32::from(height == 0.0)]);
        assert_eq!(there, true, "{shape:?} {line} {top}: {end:?}");
    }
    Ok(())
}

#[test]
fn one_way_from_above() -> Fallible {
    for (shape, line) in shelves() {
        let rest = mirrored(|scene| {
            scene.floor()?;
            let shelf = scene.shelf(line, 0, (-3.0, 3.0), 1.4)?;
            let hero = scene.hero(shape, 0.0, REST)?;
            scene.play(hero, 0.0, 0.1, 25)?;
            scene.play(hero, 0.0, -0.1, 20)?;
            let mut trace = Trace::new();
            for _ in 0..60 {
                let moved = scene.walk(hero, 0.0, -0.02)?;
                let (x, y) = scene.place(hero)?;
                let flat = close(&<[f32; 2]>::from(moved.normal), &[0.0, 1.0]);
                let stands = moved.grounded == 1.0 && moved.slot == shelf.slot && flat;
                trace.extend([x, y - (1.4 + REST), f32::from(stands)]);
            }
            Ok(trace)
        })?;
        rode(&rest, &format!("{shape:?} {line}"));
    }
    Ok(())
}

#[test]
fn one_way_turned() -> Fallible {
    // Its turn, and whether it holds a hero that falls on it.
    let turns = [
        (180.0_f32, false),
        (20.0, true),
        (-20.0, true),
        (44.0, true),
        (-44.0, true),
        (50.0, false),
        (-50.0, false),
    ];
    for ((shape, line), (degrees, holds)) in
        shelves().flat_map(|shelf| turns.map(|turn| (shelf, turn)))
    {
        let end = mirrored(|scene| {
            scene.floor()?;
            // Kinematic, so it takes its turn: one step puts it there, the next one stops it.
            let shelf = scene.shelf(line, 2, (-0.6, 0.6), 0.1)?;
            scene.aim(shelf, (0.0, 2.0), degrees.to_radians())?;
            scene.engine.physics_step(DT)?;
            scene.engine.physics_step(DT)?;
            let hero = scene.hero(shape, 0.0, 4.0)?;
            let mut moved = scene.walk(hero, 0.0, -0.1)?;
            for _ in 0..45 {
                moved = scene.walk(hero, 0.0, -0.1)?;
            }
            let y = scene.place(hero)?.1;
            let on = moved.grounded == 1.0 && moved.slot == shelf.slot;
            let floor = (y - REST).abs() < 1.0e-3;
            Ok(vec![f32::from(on), f32::from(floor), moved.grounded])
        })?;
        let want = [f32::from(holds), f32::from(!holds), 1.0];
        assert_eq!(end, want, "{shape:?} {line} {degrees}");
    }
    Ok(())
}

#[test]
fn one_way_moving() -> Fallible {
    let speeds = [(0.02, 0.0), (0.0, 0.05), (0.0, -0.05)];
    for ((shape, line), speed) in shelves().flat_map(|shelf| speeds.map(|speed| (shelf, speed))) {
        let ride = mirrored(|scene| {
            // A polyline body is at the origin, so its top is at 0 there too.
            let lift = scene.shelf(line, 2, (-3.0, 3.0), 0.0)?;
            let hero = scene.hero(shape, 0.0, REST)?;
            scene.ride(lift, &[hero], &each(speed, 60), (0.0, -0.02))
        })?;
        rode(&ride, &format!("{shape:?} {line} {speed:?}"));
    }
    // It lands on one that rises into its slow fall, faster than the reach of a standing hero.
    for (shape, line) in shelves() {
        let end = mirrored(|scene| {
            let lift = scene.shelf(line, 2, (-3.0, 3.0), 0.0)?;
            let hero = scene.hero(shape, 0.0, REST + 0.15)?;
            let mut stands = false;
            for n in 1..=30_u8 {
                scene.aim(lift, (0.0, 0.05 * f32::from(n)), 0.0)?;
                let moved = scene.walk(hero, 0.0, -0.004)?;
                stands = moved.grounded == 1.0 && moved.slot == lift.slot;
            }
            Ok(vec![scene.place(hero)?.1 - 0.05 * 29.0, f32::from(stands)])
        })?;
        let there = close(&end, &[REST, 1.0]);
        assert_eq!(there, true, "{shape:?} {line}: {end:?}");
    }
    Ok(())
}
