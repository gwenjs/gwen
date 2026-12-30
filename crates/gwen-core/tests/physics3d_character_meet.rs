//! The list of a 3D character move: the bodies the hero meets, on a real world with real steps.
//! Each scene is written once, x forward, and played to +x and to -x. Native only.

#![cfg(feature = "physics3d")]
#![allow(
    clippy::bool_assert_comparison,
    reason = "diff hygiene rejects a new assert! line"
)]

use gwen_core::bindings::Engine;
use gwen_core::physics3d::{Physics3DError, PhysicsWorld3D};

type Fallible<T = ()> = Result<T, Physics3DError>;
type Trace = Vec<(u32, u32)>;
/// `(skin, step height, impulses on dynamic bodies, a box instead of the capsule)`.
type Hero = (f32, f32, bool, bool);
/// `(layers, mask, sensor)` of a collider.
type Filter = (u32, u32, bool);

const DT: f32 = 1.0 / 60.0;
const FIXED: u8 = 0;
const DYNAMIC: u8 = 1;
const KINEMATIC: u8 = 2;
/// The three enemies: `(body kind, the hero applies impulses)`.
const KINDS: [(u8, bool); 3] = [(DYNAMIC, true), (DYNAMIC, false), (KINEMATIC, true)];
const SKIN: f32 = 0.02;
/// Centre height of a hero one gap above y = 0: radius 0.3, half height 0.5.
const REST: f32 = 0.82;
const OWN: u32 = 3;
/// An entry: the normal, then `touched`.
const UP: [f32; 4] = [0.0, 1.0, 0.0, 1.0];
const BACK: [f32; 4] = [-1.0, 0.0, 0.0, 1.0];
const BACK_NEAR: [f32; 4] = [-1.0, 0.0, 0.0, 0.0];
const ALL: Filter = (u32::MAX, u32::MAX, false);
const CAPSULE: Hero = (SKIN, 0.0, true, false);
const BOX: Hero = (SKIN, 0.0, true, true);
const CLIMBS: Hero = (SKIN, 0.4, true, false);

/// A box of `kind` at `at` and a hero at `from`: `(scene, box, hero)`.
fn duel(side: f32, kind: u8, at: [f32; 3], from: [f32; 3], h: Hero) -> Fallible<(Scene, u32, u32)> {
    let mut scene = Scene::new(side);
    let body = scene.block(kind, at, [0.3, 0.4, 0.4])?;
    let hero = scene.hero(from, h)?;
    Ok((scene, body, hero))
}

fn pushing(impulses: bool) -> Hero {
    (SKIN, 0.0, impulses, false)
}

/// Miri plays the first way only.
fn dirs() -> impl Iterator<Item = f32> {
    [1.0, -1.0].into_iter().take(if cfg!(miri) { 1 } else { 2 })
}

fn enemies() -> impl Iterator<Item = (f32, u8, bool)> {
    dirs().flat_map(|side| KINDS.map(|(kind, impulses)| (side, kind, impulses)))
}

/// `[slot, collider, own]` and `[normal x, y, z, touched]` of an entry, x forward.
type Meet = ([u32; 3], [f32; 4]);

struct Scene {
    world: PhysicsWorld3D,
    n: u32,
    side: f32,
}

/// The 113 words of the list: the count and 16 entries of 7 words.
fn words(world: &PhysicsWorld3D) -> [u32; 113] {
    let mut words = [0; 113];
    // SAFETY: the list of a live world is 113 words, and nothing writes it during the copy.
    unsafe {
        std::ptr::copy_nonoverlapping(world.character_meets_ptr(), words.as_mut_ptr(), 113);
    }
    words
}

/// The normal and `touched` of the only entry of `slot`, empty when it is not listed.
fn of(meets: &[Meet], slot: u32) -> Vec<f32> {
    let found = meets.iter().filter(|meet| meet.0[0] == slot);
    found.flat_map(|meet| meet.1).collect()
}

#[track_caller]
fn met(meets: &[Meet], slot: u32, want: &[f32], case: impl std::fmt::Display) {
    let found = of(meets, slot);
    let near = |(a, b): (&f32, &f32)| (a - b).abs() < 0.01;
    let same = found.len() == want.len() && found.iter().zip(want).all(near);
    assert_eq!(same, true, "{case}: {found:?}, not {want:?}");
}

fn seen(meets: &[Meet]) -> Trace {
    meets.iter().map(|m| (m.0[0], m.1[3] as u32)).collect()
}

impl Scene {
    /// A world without gravity: a body stays where a scene puts it.
    fn new(side: f32) -> Self {
        let world = PhysicsWorld3D::new(0.0, 0.0, 0.0);
        Self { world, n: 0, side }
    }

    fn body(&mut self, kind: u8, [x, y, z]: [f32; 3]) -> u32 {
        let slot = self.n;
        self.n += 1;
        let x = self.side * x;
        let added = self.world.add_body(slot, x, y, z, kind, 1.0, 0.0, 0.0);
        assert_eq!(added, true, "body {slot}");
        slot
    }

    fn boxed(&mut self, slot: u32, half: [f32; 3], at: [f32; 3], id: u32, f: Filter) -> Fallible {
        let ([hx, hy, hz], [x, y, z], (layers, mask, sensor)) = (half, at, f);
        let x = self.side * x;
        self.world.add_box_collider(
            slot, hx, hy, hz, x, y, z, sensor, 0.5, 0.0, layers, mask, id,
        )
    }

    fn block(&mut self, kind: u8, at: [f32; 3], half: [f32; 3]) -> Fallible<u32> {
        let slot = self.body(kind, at);
        self.boxed(slot, half, [0.0; 3], 0, ALL)?;
        Ok(slot)
    }

    fn floor(&mut self, top: f32) -> Fallible<u32> {
        self.block(FIXED, [0.0, top - 0.5, 0.0], [10.0, 0.5, 10.0])
    }

    fn control(&mut self, slot: u32) -> Fallible<u32> {
        self.world
            .add_character_controller(slot, 0.0, 46.0, SKIN, 0.0, true, true)
    }

    /// A listening hero at `at`, then one step.
    fn hero(&mut self, at: [f32; 3], (skin, step, push, boxed): Hero) -> Fallible<u32> {
        let slot = self.body(KINEMATIC, at);
        if boxed {
            self.boxed(slot, [0.3, 0.5, 0.3], [0.0; 3], OWN, ALL)?;
        } else {
            self.world.add_capsule_collider(
                slot, 0.3, 0.5, 0.0, 0.0, 0.0, false, 0.5, 0.0, ALL.0, ALL.1, OWN, None,
            )?;
        }
        self.world
            .add_character_controller(slot, step, 46.0, skin, 0.2, true, push)?;
        self.world.character_listen(slot, true)?;
        self.world.step(DT)?;
        Ok(slot)
    }

    fn at(&self, slot: u32) -> [f32; 3] {
        let state = self.world.get_body_state(slot);
        [self.side * state[0], state[1], state[2]]
    }

    fn place(&mut self, slot: u32, [x, y, z]: [f32; 3]) {
        let x = self.side * x;
        let set = self
            .world
            .set_kinematic_position(slot, x, y, z, 0.0, 0.0, 0.0, 1.0);
        assert_eq!(set, true, "{slot}");
    }

    /// The next step puts a kinematic enemy at `to`, or sends a dynamic one at `speed` along x.
    fn drive(&mut self, kind: u8, slot: u32, to: [f32; 3], speed: f32) {
        if kind == DYNAMIC {
            let speed = self.side * speed;
            self.world.set_linear_velocity(slot, speed, 0.0, 0.0);
        } else {
            self.place(slot, to);
        }
    }

    fn list(&self) -> Vec<Meet> {
        let words = words(&self.world);
        let entries = words[1..].chunks(7).take(words[0] as usize);
        let meet = |e: &[u32]| {
            let [x, y, z] = [3, 4, 5].map(|i| f32::from_bits(e[i]));
            ([e[0], e[1], e[2]], [self.side * x, y, z, e[6] as f32])
        };
        entries.map(meet).collect()
    }

    /// Moves the hero by `by` metres, without a step, and reads the list.
    fn peek(&mut self, hero: u32, [x, y, z]: [f32; 3]) -> Fallible<Vec<Meet>> {
        let x = self.side * x;
        self.world
            .character_controller_move(hero, x / DT, y / DT, z / DT, DT)?;
        Ok(self.list())
    }

    fn go(&mut self, hero: u32, by: [f32; 3]) -> Fallible<Vec<Meet>> {
        let meets = self.peek(hero, by)?;
        self.world.step(DT)?;
        Ok(meets)
    }

    /// The 5 words of controller slot 0, the normal with x forward.
    fn five(&self) -> (f32, [f32; 3], u32) {
        let mut five = [0.0_f32; 5];
        // SAFETY: slot 0 is the first five floats of this world's character-controller state.
        unsafe {
            std::ptr::copy_nonoverlapping(self.world.cc_state_ptr(), five.as_mut_ptr(), 5);
        }
        let [grounded, x, y, z, ground] = five;
        (grounded, [self.side * x, y, z], ground.to_bits())
    }
}

#[test]
fn listen() -> Fallible {
    let mut engine = Engine::new(4).map_err(|_| Physics3DError::WorldNotInitialized)?;
    let code = |answer: Fallible| answer.map_or_else(|err| err.code(), |()| "OK");
    let early = engine.physics3d_character_listen(0, true);
    assert_eq!(code(early), "PHYSICS3D:NOT_INITIALIZED");
    engine.physics3d_init(0.0, 0.0, 0.0, 4);
    let missing = "PHYSICS3D:CHARACTER_CONTROLLER_NOT_FOUND";
    assert_eq!(code(engine.physics3d_character_listen(0, true)), missing);
    engine.physics3d_add_body(0, 0.0, 0.0, 0.0, KINEMATIC, 1.0, 0.0, 0.0)?;
    engine.physics3d_add_character_controller(0, 0.0, 46.0, SKIN, 0.0, true, true)?;
    assert_eq!(code(engine.physics3d_character_listen(0, true)), "OK");
    assert_eq!(code(engine.physics3d_character_listen(0, false)), "OK");
    engine.physics3d_remove_character_controller(0)?;
    assert_eq!(code(engine.physics3d_character_listen(0, true)), missing);

    let mut scene = Scene::new(1.0);
    let wall = scene.block(FIXED, [1.0, 0.0, 0.0], [0.5, 1.0, 1.0])?;
    let other = scene.block(FIXED, [6.0, 0.0, 0.0], [0.5, 1.0, 1.0])?;
    let hero = scene.hero([0.18, 0.0, 0.0], CAPSULE)?;
    let second = scene.hero([5.18, 0.0, 0.0], CAPSULE)?;
    scene.world.character_listen(second, false)?;
    let third = scene.body(KINEMATIC, [5.18, 0.0, 3.0]);
    scene.boxed(third, [0.3; 3], [0.0; 3], OWN, ALL)?;
    scene.control(third)?;
    let first = [(wall, 1)];
    assert_eq!(seen(&scene.go(hero, [0.0; 3])?), first);
    assert_eq!(seen(&scene.go(second, [0.0; 3])?), first, "set off");
    assert_eq!(seen(&scene.go(third, [0.0; 3])?), first, "off at first");
    scene.world.character_listen(second, true)?;
    assert_eq!(seen(&scene.go(second, [0.0; 3])?), [(other, 1)]);
    scene.control(hero)?;
    let kept = seen(&scene.go(hero, [0.0; 3])?);
    assert_eq!(kept, [(other, 1)], "off after a second add");
    Ok(())
}

#[test]
fn list_words() -> Fallible {
    let mut engine = Engine::new(4).map_err(|_| Physics3DError::WorldNotInitialized)?;
    assert_eq!(engine.physics3d_get_character_meets_ptr(), 0, "no world");
    engine.physics3d_init(0.0, 0.0, 0.0, 4);
    assert_eq!(engine.physics3d_get_character_meets_ptr() == 0, false);

    let mut scene = Scene::new(1.0);
    let wall = scene.body(FIXED, [1.0, 0.0, 0.0]);
    scene.boxed(wall, [0.5, 1.0, 1.0], [0.0; 3], 7, ALL)?;
    let hero = scene.hero([0.18, 0.0, 0.0], CAPSULE)?;
    let away = scene.hero([-5.0, 0.0, 0.0], CAPSULE)?;
    let bare = scene.body(KINEMATIC, [-8.0, 0.0, 0.0]);
    scene.control(bare)?;
    scene.world.character_listen(bare, true)?;
    scene.go(hero, [0.0; 3])?;
    assert_eq!(words(&scene.world)[..4], [1, wall, 7, OWN], "the words");
    met(&scene.list(), wall, &BACK, "the entry");
    // The normal is in world axes: a hero turned by a yaw of 1.2 rad reads the same one.
    let (sin, cos) = 0.6_f32.sin_cos();
    let world = &mut scene.world;
    let turned = world.set_kinematic_position(hero, 0.18, 0.0, 0.0, 0.0, sin, 0.0, cos);
    assert_eq!(turned, true);
    world.step(DT)?;
    met(&scene.go(hero, [0.0; 3])?, wall, &BACK, "turned");
    for nothing in [away, bare] {
        scene.go(hero, [0.0; 3])?;
        scene.go(nothing, [0.0; 3])?;
        assert_eq!(words(&scene.world)[0], 0, "{nothing} meets nothing");
    }
    scene.go(hero, [0.0; 3])?;
    scene.world.character_listen(away, false)?;
    scene.go(away, [0.0; 3])?;
    assert_eq!(words(&scene.world)[0], 1, "not written when off");
    let other = Scene::new(1.0);
    let [mine, theirs] = [&scene, &other].map(|s| s.world.character_meets_ptr());
    assert_eq!(mine == theirs, false, "each world has its list");
    assert_eq!(words(&other.world)[0], 0, "its own count");
    Ok(())
}

#[test]
fn landing() -> Fallible {
    for (side, kind, impulses) in enemies() {
        let mut scene = Scene::new(side);
        scene.floor(0.0)?;
        let enemy = scene.block(kind, [0.0, 0.5, 0.0], [0.5, 0.5, 0.5])?;
        let hero = scene.hero([0.0, 1.0 + REST + 0.2, 0.0], pushing(impulses))?;
        for by in [-0.5, -0.02] {
            let meets = scene.go(hero, [0.0, by, 0.0])?;
            met(&meets, enemy, &UP, kind);
            assert_eq!(meets.iter().all(|m| m.0[2] == OWN), true, "{meets:?}");
        }
    }
    Ok(())
}

#[test]
fn head_on() -> Fallible {
    for (side, kind, impulses) in enemies() {
        // Into a still one.
        let mut scene = Scene::new(side);
        scene.floor(0.0)?;
        let enemy = scene.block(kind, [1.2, REST, 0.0], [0.3, 0.4, 0.5])?;
        let hero = scene.hero([0.0, REST, 0.0], pushing(impulses))?;
        let meets = scene.go(hero, [1.0, -0.02, 0.0])?;
        met(&meets, enemy, &BACK, kind);
        // Face to face: each move that the enemy shortens, it is met.
        let at = [1.2, REST, 0.0];
        let (mut scene, enemy, hero) = duel(side, kind, at, [0.2, REST, 0.0], pushing(impulses))?;
        let (mut x, mut hits) = (1.2, 0);
        for n in 0..12 {
            x -= 0.05;
            scene.drive(kind, enemy, [x, REST, 0.0], -0.05 / DT);
            let from = scene.at(hero)[0];
            let meets = scene.go(hero, [0.05, 0.0, 0.0])?;
            if scene.at(hero)[0] - from < 0.049 {
                met(&meets, enemy, &BACK, format!("{kind} {n}"));
                hits += 1;
            }
        }
        assert_eq!(hits > 2, true, "{kind}: {hits}");
    }
    Ok(())
}

#[test]
fn behind() -> Fallible {
    for (side, kind, impulses) in enemies() {
        // `from` 1: the hero catches an enemy that leaves. -1: the enemy catches the hero.
        let speeds = [0.1, 0.5, 2.0].into_iter();
        for (speed, from) in speeds.flat_map(|s| [(s, 1.0_f32), (s, -1.0)]) {
            let closing = speed * DT;
            let walk = 0.02 + closing * from.max(0.0);
            let leave = 0.02 + closing * (-from).max(0.0);
            let mut x = from * (0.6 + SKIN + 3.0 * closing);
            let (at, push) = ([x, 0.0, 0.0], pushing(impulses));
            let (mut scene, enemy, hero) = duel(side, kind, at, [0.0; 3], push)?;
            let mut hits = 0;
            for n in 0..10 {
                let apart = (scene.at(enemy)[0] - scene.at(hero)[0]).abs() - 0.6;
                let reach = if from > 0.0 { walk } else { 0.0 };
                x += leave;
                scene.drive(kind, enemy, [x, 0.0, 0.0], leave / DT);
                let meets = scene.go(hero, [walk, 0.0, 0.0])?;
                if apart - reach <= SKIN {
                    let case = format!("{kind} {speed} {from} move {n} apart {apart}");
                    met(&meets, enemy, &[-from, 0.0, 0.0, 1.0], case);
                    hits += 1;
                }
            }
            assert_eq!(hits > 2, true, "{kind} {speed} {from}: {hits}");
        }
    }
    Ok(())
}

#[test]
fn walked_into() -> Fallible {
    for (side, kind, impulses) in enemies() {
        let (mut x, push) = (0.65, pushing(impulses));
        let (mut scene, enemy, hero) = duel(side, kind, [x, 0.0, 0.0], [0.0; 3], push)?;
        let (mut near, mut against) = (0, 0);
        for n in 0..10 {
            let apart = scene.at(enemy)[0] - scene.at(hero)[0] - 0.6;
            x -= 0.01;
            scene.drive(kind, enemy, [x, 0.0, 0.0], -0.01 / DT);
            let meets = scene.go(hero, [0.0; 3])?;
            let case = format!("{kind} move {n} apart {apart}");
            if apart <= SKIN + 0.001 {
                met(&meets, enemy, &BACK, case);
                against += 1;
            } else if apart > 1.3 * SKIN {
                met(&meets, enemy, &BACK_NEAR, case);
                near += 1;
            }
        }
        assert_eq!(near > 1 && against > 2, true, "{kind}: {near} {against}");
    }
    Ok(())
}

/// The entry of a body `at` from a hero that does not move, the same for 30 moves.
fn rests(side: f32, skin: f32, at: f32, want: &[f32]) -> Fallible {
    let (at_x, hero) = ([0.6 + at, 0.0, 0.0], (skin, 0.0, true, false));
    let (mut scene, body, hero) = duel(side, FIXED, at_x, [0.0; 3], hero)?;
    for n in 0..30 {
        let meets = scene.go(hero, [0.0; 3])?;
        met(&meets, body, want, format!("{skin} at {at}: {n}"));
    }
    Ok(())
}

#[test]
fn near() -> Fallible {
    for side in dirs() {
        for (skin, listed, not) in [(SKIN, 0.06, 0.09), (0.1, 0.16, 0.2)] {
            rests(side, skin, 1.2 * skin, &BACK)?;
            rests(side, skin, 1.5 * skin, &BACK_NEAR)?;
            rests(side, skin, listed, &BACK_NEAR)?;
            rests(side, skin, not, &[])?;
        }
        // Stopped by it, then it leaves by the step of 2 m/s: still listed.
        let (mut scene, body, hero) = duel(side, KINEMATIC, [0.7, 0.0, 0.0], [0.0; 3], CAPSULE)?;
        scene.place(body, [0.7 + 2.0 * DT, 0.0, 0.0]);
        let meets = scene.go(hero, [0.5, 0.0, 0.0])?;
        met(&meets, body, &BACK, "stopped");
        met(&scene.go(hero, [0.0; 3])?, body, &BACK_NEAR, "left");
    }
    Ok(())
}

#[test]
fn no_skin() -> Fallible {
    for side in dirs() {
        rests(side, 0.0, 0.005, &BACK)?;
        rests(side, 0.0, 0.05, &BACK_NEAR)?;
        rests(side, 0.0, 0.08, &[])?;
        let hero = (0.0, 0.0, true, false);
        let (mut scene, body, hero) = duel(side, FIXED, [0.65, 0.0, 0.0], [0.0; 3], hero)?;
        for n in 0..30 {
            let meets = scene.go(hero, [0.1, 0.0, 0.0])?;
            met(&meets, body, &BACK, format!("pushed {n}"));
        }
    }
    Ok(())
}

/// 150 moves of `by`, then 150 moves with x and z turned back. Before move `n`, `before(n)`.
/// At each move, the ground of the 5 words is listed once, `touched` 1, with their normal, and no
/// slot is listed twice. Answers the ground and the sorted slots of each move.
fn grounded(
    scene: &mut Scene,
    hero: u32,
    [x, y, z]: [f32; 3],
    mut before: impl FnMut(&mut Scene, u16),
) -> Fallible<Vec<(u32, Vec<u32>)>> {
    let mut all = Vec::new();
    for n in 0..if cfg!(miri) { 10 } else { 300 } {
        before(scene, n);
        let back = if n < 150 { 1.0 } else { -1.0 };
        let meets = scene.go(hero, [back * x, y, back * z])?;
        let (on, normal, ground) = scene.five();
        assert_eq!(on, 1.0, "move {n} is grounded");
        let case = format!("move {n}, ground {ground}: {meets:?}");
        let [x, y, z] = normal;
        met(&meets, ground, &[x, y, z, 1.0], case);
        let mut slots: Vec<u32> = meets.iter().map(|meet| meet.0[0]).collect();
        slots.sort_unstable();
        let once = slots.windows(2).all(|pair| pair[0] != pair[1]);
        assert_eq!(once, true, "move {n}: {meets:?}");
        all.push((ground, slots));
    }
    Ok(all)
}

/// A flat mesh of triangles, or one that rises along x by `rise` per metre.
fn mesh(scene: &mut Scene, rise: f32) -> Fallible<u32> {
    let (slot, side) = (scene.body(FIXED, [0.0; 3]), scene.side);
    let at = |n: u16| 0.25 * f32::from(n) - 2.0;
    let point = |n: u16| [side * at(n / 17), rise * at(n / 17), at(n % 17)];
    let points: Vec<f32> = (0..289).flat_map(point).collect();
    // 16 by 16 cells: the first corner of a cell skips the last point of each row.
    let quad = |a: u32| [a, a + 1, a + 17, a + 17, a + 1, a + 18];
    let faces: Vec<u32> = (0..256).flat_map(|c| quad(c + c / 16)).collect();
    let world = &mut scene.world;
    world.add_mesh_collider(
        slot, &points, &faces, 0.0, 0.0, 0.0, false, 0.5, 0.0, 1, 1, 0,
    )?;
    Ok(slot)
}

#[test]
fn ground() -> Fallible {
    for side in dirs() {
        // Flat, then the edges of a mesh, of a heightfield and of the parts of a compound.
        for kind in 0..4 {
            let mut scene = Scene::new(side);
            let under = match kind {
                0 => scene.floor(0.0)?,
                1 => mesh(&mut scene, 0.0)?,
                2 => {
                    let slot = scene.body(FIXED, [0.0; 3]);
                    scene.world.add_heightfield_collider(
                        slot, &[0.0; 81], 9, 9, 4.0, 1.0, 4.0, 0.5, 0.0, 1, 1, 0,
                    )?;
                    slot
                }
                _ => {
                    let slot = scene.body(FIXED, [0.0, -0.5, 0.0]);
                    for (x, hx, id) in [(-1.05, 0.95, 0), (0.0, 0.1, 1), (1.05, 0.95, 2)] {
                        scene.boxed(slot, [hx, 0.5, 2.0], [x, 0.0, 0.0], id, ALL)?;
                    }
                    slot
                }
            };
            let hero = scene.hero([-0.6, REST, -0.4], CAPSULE)?;
            let all = grounded(&mut scene, hero, [0.008, -0.02, 0.005], |_, _| ())?;
            assert_eq!(all, vec![(under, vec![under]); all.len()], "{kind}");
        }
        // A slope.
        let mut scene = Scene::new(side);
        mesh(&mut scene, 0.5)?;
        let hero = scene.hero([0.0, 0.87, 0.0], CAPSULE)?;
        scene.go(hero, [0.0, -0.1, 0.0])?;
        grounded(&mut scene, hero, [0.005, -0.01, 0.0], |_, _| ())?;
        // A platform up, then down.
        let mut scene = Scene::new(side);
        let lift = scene.block(KINEMATIC, [0.0, -0.1, 0.0], [3.0, 0.1, 1.0])?;
        let hero = scene.hero([0.0, REST, 0.0], CAPSULE)?;
        let mut y = -0.1;
        let all = grounded(&mut scene, hero, [0.0, -0.02, 0.0], |scene, n| {
            y += if n < 150 { 0.009 } else { -0.009 };
            scene.place(lift, [0.0, y, 0.0]);
        })?;
        assert_eq!(all, vec![(lift, vec![lift]); all.len()], "platform");
        // Three bodies side by side: each is listed at each move.
        let mut scene = Scene::new(side);
        let mut three = Vec::new();
        for (x, hx) in [(-5.1, 5.0), (0.0, 0.1), (5.1, 5.0)] {
            three.push(scene.block(FIXED, [x, -0.5, 0.0], [hx, 0.5, 2.0])?);
        }
        let hero = scene.hero([-0.05, REST - 0.3, 0.0], BOX)?;
        let all = grounded(&mut scene, hero, [0.0005, -0.02, 0.0], |_, _| ())?;
        for (n, (_, slots)) in all.iter().enumerate() {
            assert_eq!(slots, &three, "move {n}");
        }
        // Farther than the gap, the ground of the 5 words is listed all the same.
        let mut scene = Scene::new(side);
        let under = scene.floor(0.0)?;
        let hero = scene.hero([0.0, 0.84, 0.0], CAPSULE)?;
        let meets = scene.go(hero, [0.0; 3])?;
        assert_eq!(scene.five().2, under, "grounded");
        met(&meets, under, &UP, "0.04 over the floor");
    }
    Ok(())
}

#[test]
fn order() -> Fallible {
    for side in dirs() {
        // At the start by slot, then in the order the move hits them, then the near ones by slot.
        let mut scene = Scene::new(side);
        let ahead = scene.block(FIXED, [0.78, 1.0, 0.45], [0.15, 0.3, 0.1])?;
        let over = scene.block(FIXED, [0.9, 1.67, 0.0], [0.1, 0.1, 0.3])?;
        let wall = scene.block(FIXED, [1.3, 1.05, 0.0], [0.2, 0.55, 0.3])?;
        let floor = scene.block(FIXED, [0.0, 0.0, 0.0], [3.0, 0.5, 1.0])?;
        let above = scene.block(FIXED, [-0.1, 2.77, 0.0], [0.2, 0.25, 0.3])?;
        let behind = scene.block(FIXED, [-0.52, 2.0, 0.0], [0.2, 0.3, 0.3])?;
        let hero = scene.hero([0.0, 2.0, 0.0], BOX)?;
        let meets = scene.go(hero, [1.0, -2.0, 0.0])?;
        let (slots, touched): (Vec<u32>, Vec<u32>) = seen(&meets).into_iter().unzip();
        let want = [above, behind, floor, wall, ahead, over];
        assert_eq!(slots, want, "{meets:?}");
        assert_eq!(touched, [1, 1, 1, 1, 0, 0], "{meets:?}");
        // Astride two boxes, and against two side by side: one cast hits both.
        for f in [-0.3, 0.3] {
            let astride = [[f, 0.0, 0.0], [-f, 0.0, 0.0], [0.25, 0.5, 0.5]];
            let beside = [[1.0, 0.0, f], [1.0, 0.0, -f], [0.2, 0.5, 0.25]];
            let falls = (astride, [0.0, 2.0, 0.0], [0.0, -2.0, 0.0]);
            for ([a, b, half], from, by) in [falls, (beside, [0.0; 3], [1.0, 0.0, 0.0])] {
                let mut scene = Scene::new(side);
                let two = [scene.block(FIXED, a, half)?, scene.block(FIXED, b, half)?];
                let hero = scene.hero(from, BOX)?;
                let meets = scene.go(hero, by)?;
                assert_eq!(seen(&meets), two.map(|slot| (slot, 1)), "{f} {by:?}");
            }
        }
    }
    Ok(())
}

/// The list of a box hero at `(0, 1, 0)` that does not move, with a small box at each of `places`
/// and, then, a floor `floor` under it. 8 places are behind, 8 in front, then on the side.
fn crowd(places: &[(u8, f32)], floor: Option<f32>) -> Fallible<(Vec<u32>, Trace)> {
    let mut scene = Scene::new(1.0);
    let mut slots = Vec::new();
    for &(place, away) in places {
        let y = 0.55 + 0.12 * f32::from(place % 8);
        let x = 0.35 + away;
        let at = match place {
            0..8 => [-x, y, 0.0],
            8..16 => [x, y, 0.0],
            _ => [-0.24 + 0.12 * f32::from(place - 16), y, x],
        };
        slots.push(scene.block(FIXED, at, [0.05; 3])?);
    }
    if let Some(away) = floor {
        slots.push(scene.floor(0.5 - away)?);
    }
    let hero = scene.hero([0.0, 1.0, 0.0], BOX)?;
    let meets = scene.go(hero, [0.0; 3])?;
    Ok((slots, seen(&meets)))
}

#[test]
fn seventeen() -> Fallible {
    let touched = |slots: &[u32]| slots.iter().map(|&s| (s, 1)).collect::<Trace>();
    let against: Vec<(u8, f32)> = (0..17).map(|place| (place, SKIN)).collect();
    let (slots, listed) = crowd(&against[..16], None)?;
    assert_eq!(listed, touched(&slots), "16 are all listed");
    let (slots, listed) = crowd(&against, None)?;
    assert_eq!(listed, touched(&slots[..16]), "17 are cut");
    // The ground has the highest slot: against the hero, then two gaps under it.
    for under in [SKIN, 2.0 * SKIN] {
        let (slots, listed) = crowd(&against[..16], Some(under))?;
        let mut kept = touched(&slots[..15]);
        kept.push((slots[16], 1));
        assert_eq!(listed, kept, "the ground {under} under is never cut");
    }
    // The two near ones have the lowest slots.
    let mut places = vec![(16, 0.05), (17, 0.05)];
    places.extend_from_slice(&against[..15]);
    let (slots, listed) = crowd(&places, None)?;
    let mut kept = touched(&slots[2..]);
    kept.push((slots[0], 0));
    assert_eq!(listed, kept, "a near one is cut first");
    Ok(())
}

#[test]
fn one_entry() -> Fallible {
    for side in dirs() {
        // The walk hits collider 5. Collider 7 is near at the end: the first found stays.
        let mut scene = Scene::new(side);
        let wall = scene.body(FIXED, [1.3, 0.0, 0.0]);
        scene.boxed(wall, [0.2, 0.3, 0.3], [0.0, -0.3, 0.0], 5, ALL)?;
        scene.boxed(wall, [0.2, 0.3, 0.3], [0.05, 0.4, 0.0], 7, ALL)?;
        let hero = scene.hero([0.0; 3], BOX)?;
        let meets = scene.go(hero, [1.5, 0.0, 0.0])?;
        met(&meets, wall, &BACK, "walked");
        assert_eq!(meets.first().map(|m| m.0[1]), Some(5), "{meets:?}");
        // The walk hits the wall of the body the fall ends on: collider and normal of the ground.
        let mut scene = Scene::new(side);
        let body = scene.body(FIXED, [0.0; 3]);
        scene.boxed(body, [5.0, 0.5, 1.0], [0.0, -0.5, 0.0], 7, ALL)?;
        scene.boxed(body, [0.2, 1.0, 1.0], [1.2, 1.0, 0.0], 5, ALL)?;
        let hero = scene.hero([0.0, 1.0, 0.0], BOX)?;
        let meets = scene.go(hero, [1.0, -1.0, 0.0])?;
        met(&meets, body, &UP, "the ground");
        assert_eq!(meets.first().map(|m| m.0[1]), Some(7), "{meets:?}");
    }
    Ok(())
}

#[test]
fn not_listed() -> Fallible {
    for side in dirs() {
        let mut scene = Scene::new(side);
        let half = [0.1, 0.1, 0.1];
        let control = scene.block(FIXED, [0.42, 0.0, 0.0], half)?;
        let sensor = scene.body(FIXED, [-0.42, 0.0, 0.0]);
        scene.boxed(sensor, half, [0.0; 3], 0, (ALL.0, ALL.1, true))?;
        let off = scene.block(FIXED, [0.0, 0.0, 0.42], half)?;
        let asleep = scene.block(FIXED, [0.0, 0.0, -0.42], half)?;
        // One side of a link is enough: a group the hero does not list, then one that does not
        // list the hero.
        let mut linked = [control; 3];
        for (at, x, groups) in [(1, 0.42, (2, u32::MAX, false)), (2, -0.42, (4, !1, false))] {
            linked[at] = scene.body(FIXED, [x, 0.3, 0.0]);
            scene.boxed(linked[at], half, [0.0; 3], 0, groups)?;
        }
        // Neither lists the other: not met.
        let apart = scene.body(FIXED, [0.0, 0.3, 0.42]);
        scene.boxed(apart, half, [0.0; 3], 0, (2, !1, false))?;
        let hero = scene.body(KINEMATIC, [0.0; 3]);
        scene.boxed(hero, [0.3, 0.5, 0.3], [0.0; 3], OWN, (1, !2, false))?;
        scene.boxed(hero, half, [0.0; 3], 9, (1, !2, false))?;
        scene.control(hero)?;
        scene.world.character_listen(hero, true)?;
        scene.world.step(DT)?;
        scene.world.set_collider_enabled(off, 0, false)?;
        scene.world.set_body_dormant(asleep, true);
        for by in [0.0, 0.01] {
            let meets = scene.peek(hero, [by, 0.0, 0.0])?;
            assert_eq!(
                seen(&meets),
                linked.map(|slot| (slot, 1)),
                "{by}: {meets:?}"
            );
        }
    }
    Ok(())
}

#[test]
fn trial_moves() -> Fallible {
    for side in dirs() {
        // On a kinematic ground the auto-step climbs the crate, sees it is dynamic, and runs
        // again without steps. What only the first run hits is not met.
        for kind in [KINEMATIC, FIXED] {
            let mut scene = Scene::new(side);
            scene.block(kind, [0.0, -0.5, 0.0], [8.0, 0.5, 2.0])?;
            let crate_ = scene.block(DYNAMIC, [0.8, 0.11, 0.0], [0.2, 0.1, 0.5])?;
            let over = scene.block(FIXED, [1.3, 1.87, 0.0], [0.3, 0.15, 0.5])?;
            let hero = scene.hero([0.0, REST, 0.0], CLIMBS)?;
            let meets = scene.go(hero, [1.0, 0.0, 0.0])?;
            met(&meets, over, &[], format!("{kind}: over"));
            let found = of(&meets, crate_);
            assert_eq!(found.last(), Some(&1.0), "{kind}: the crate {meets:?}");
        }
        // The way up of a step is not a meeting: a ceiling too low to step under is not met.
        let mut scene = Scene::new(side);
        scene.floor(0.0)?;
        let wall = scene.block(FIXED, [1.0, 0.15, 0.0], [0.3, 0.15, 0.5])?;
        let ceiling = scene.block(FIXED, [0.0, 1.87, 0.0], [2.0, 0.15, 0.5])?;
        let hero = scene.hero([0.0, REST, 0.0], CLIMBS)?;
        for _ in 0..8 {
            let meets = scene.go(hero, [0.1, -0.02, 0.0])?;
            met(&meets, ceiling, &[], "ceiling");
        }
        let meets = scene.go(hero, [0.1, -0.02, 0.0])?;
        assert_eq!(of(&meets, wall).last(), Some(&1.0), "{meets:?}");
        // A climb that does not raise the hero is dropped: what only it hits is only near.
        let mut scene = Scene::new(side);
        scene.floor(0.0)?;
        scene.block(FIXED, [1.1, 0.15, 0.0], [0.5, 0.15, 0.5])?;
        let over = scene.block(FIXED, [0.5, 1.145, 0.0], [0.05, 0.1, 0.5])?;
        let hero = scene.hero([0.0, 0.55, 0.0], (SKIN, 0.4, true, true))?;
        let meets = scene.go(hero, [0.4, -0.3, 0.0])?;
        met(&meets, over, &[0.0, -1.0, 0.0, 0.0], "a dropped climb");
    }
    Ok(())
}

/// A drifting floor that carries the hero into a crate, then a step and a wall it walks to and
/// from. Answers the bits of each move: the 5 words and the state of every body.
fn walk(side: f32, listening: bool) -> Fallible<(Vec<u32>, usize)> {
    let mut scene = Scene::new(side);
    let floor = scene.block(KINEMATIC, [0.0, -0.5, 0.0], [10.0, 0.5, 10.0])?;
    scene.block(FIXED, [1.5, 0.15, 0.0], [0.5, 0.15, 1.0])?;
    scene.block(FIXED, [4.0, 1.5, 0.0], [0.5, 1.5, 1.0])?;
    scene.block(DYNAMIC, [0.7, 0.2, 0.0], [0.2, 0.2, 0.2])?;
    let hero = scene.hero([0.0, REST, 0.0], CLIMBS)?;
    scene.world.character_listen(hero, listening)?;
    let (mut bits, mut met, mut x) = (Vec::new(), 0, 0.0);
    for n in 0..if cfg!(miri) { 30 } else { 260 } {
        x += 0.01;
        scene.place(floor, [x, -0.5, 0.0]);
        let by = match n {
            0..40 => [0.0, -0.02, 0.0],
            40..130 => [0.05, -0.05, 0.0],
            130..150 => [-0.05, 0.1, 0.0],
            _ => [-0.05, -0.05, 0.0],
        };
        met += scene.go(hero, by)?.len();
        let (grounded, normal, ground) = scene.five();
        bits.extend([grounded, normal[0], normal[1], normal[2]].map(f32::to_bits));
        bits.push(ground);
        for slot in 0..scene.n {
            bits.extend(scene.world.get_body_state(slot).iter().map(|v| v.to_bits()));
        }
    }
    Ok((bits, met))
}

#[test]
fn same_move() -> Fallible {
    for side in dirs() {
        let (off, none) = walk(side, false)?;
        let (on, met) = walk(side, true)?;
        assert_eq!(none, 0, "nothing listed when off");
        assert_eq!(met > 20, true, "the walk meets: {met}");
        let first = off.iter().zip(&on).position(|(a, b)| a != b);
        assert_eq!((off.len(), first), (on.len(), None), "the same bits");
    }
    Ok(())
}

#[test]
fn carried() -> Fallible {
    for side in dirs() {
        let mut scene = Scene::new(side);
        let ride = scene.block(KINEMATIC, [0.0, -0.5, 0.0], [8.0, 0.5, 2.0])?;
        let hero = scene.hero([0.0, REST, 0.0], CAPSULE)?;
        let mut x = 0.0;
        for _ in 0..3 {
            x += 2.0 * DT;
            scene.place(ride, [x, -0.5, 0.0]);
            scene.go(hero, [0.0; 3])?;
        }
        let face = scene.at(hero)[0] + 0.3 + 0.04;
        let wall = scene.block(FIXED, [face + 0.2, 1.0, 0.0], [0.2, 1.0, 1.0])?;
        x += 2.0 * DT;
        scene.place(ride, [x, -0.5, 0.0]);
        scene.world.step(DT)?;
        let from = scene.at(hero)[0];
        let meets = scene.go(hero, [0.0; 3])?;
        let moved = scene.at(hero)[0] - from;
        assert_eq!(moved > 0.01 && moved < 0.03, true, "stopped: {moved}");
        met(&meets, wall, &BACK, format!("{meets:?}"));
    }
    Ok(())
}
