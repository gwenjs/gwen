//! The exact contact and cast of a box and a round shape, and the cast of a triangle. The two files
//! are included alone: they compile only while they need no other module of the crate. Each answer is
//! held against a closed value or a sampling of the segment.

#![cfg(feature = "physics3d")]
#![allow(
    clippy::bool_assert_comparison,
    reason = "diff hygiene rejects a new assert! line"
)]

#[path = "../src/physics3d/world/character_exact.rs"]
mod character_exact;
#[path = "../src/physics3d/world/character_triangle.rs"]
mod character_triangle;

use character_exact::{cast, contact, Round};
use character_triangle::Face;
use rapier3d::math::{Pose, Real, Rotation, Vector};
use rapier3d::parry::glamx::DVec3;
use rapier3d::parry::query::{self, Contact, ShapeCastHit, ShapeCastOptions, ShapeCastStatus};
use rapier3d::parry::shape::{Ball, Capsule, Compound, Cuboid, SharedShape};
use std::f32::consts::{FRAC_PI_2, FRAC_PI_4, FRAC_PI_6};

type Checked<T = ()> = Result<T, &'static str>;
/// A round shape, and the half length of its segment along its y.
type Hero = (Round, Real);

const RADIUS: Real = 0.3;
const RISE: Real = 0.5;
const SKIN: Real = 0.02;
const NEAR: Real = 1.0e-5;

fn capsule(rise: Real) -> Checked<Hero> {
    let round = Round::of(&Capsule::new_y(rise, RADIUS)).ok_or("a capsule is round")?;
    Ok((round, rise))
}

fn ball() -> Checked<Hero> {
    let round = Round::of(&Ball::new(RADIUS)).ok_or("a ball is round")?;
    Ok((round, 0.0))
}

fn slab() -> Cuboid {
    Cuboid::new(Vector::new(2.0, 0.5, 3.0))
}

/// A face, an edge and a corner of `slab`, each with the way out of it.
fn features() -> [(Vector, Vector); 3] {
    [
        (Vector::new(0.25, 0.5, -0.5), Vector::Y),
        (
            Vector::new(2.0, 0.5, 0.75),
            Vector::new(1.0, 1.0, 0.0).normalize(),
        ),
        (Vector::new(2.0, 0.5, 3.0), Vector::ONE.normalize()),
    ]
}

/// Upright, its lower end `gap` and its radius out of `feature`.
fn over(feature: Vector, out: Vector, gap: Real, rise: Real) -> Pose {
    Pose::from_translation(feature + out * (RADIUS + gap) + Vector::Y * rise)
}

fn turned(at: Vector, axis: Vector, angle: Real) -> Pose {
    Pose::from_parts(at, Rotation::from_axis_angle(axis.normalize(), angle))
}

fn options(stop: bool) -> ShapeCastOptions {
    ShapeCastOptions {
        target_distance: SKIN,
        stop_at_penetration: stop,
        max_time_of_impact: 10.0,
        compute_impact_geometry_on_penetration: true,
    }
}

fn close(seen: Vector, wanted: Vector, within: Real) -> bool {
    (seen - wanted).length() <= within
}

/// The distance from the segment of `rise` at `pos12` to the box, by dense sampling of it.
fn sampled(pos12: &Pose, whole: &Cuboid, rise: Real) -> f64 {
    let samples = if cfg!(miri) { 500 } else { 20_000 };
    let half = whole.half_extents.as_dvec3();
    let (a, b) = (
        (pos12 * (Vector::Y * -rise)).as_dvec3(),
        (pos12 * (Vector::Y * rise)).as_dvec3(),
    );
    (0..=samples)
        .map(|at| a.lerp(b, f64::from(at) / f64::from(samples)))
        .map(|p| (p - p.clamp(-half, half)).length())
        .fold(f64::MAX, f64::min)
}

/// Each witness is on its own shape, the two are `dist` apart along unit and opposite normals.
fn sound(found: &Contact, pos12: &Pose, whole: &Cuboid, rise: Real) -> bool {
    let half = whole.half_extents;
    let on_box = (found.point1.abs() - half).max_element().abs() <= NEAR;
    let along = found.point2.y.clamp(-rise, rise);
    let from_segment = (found.point2 - Vector::Y * along).length();
    let on_round = (from_segment - RADIUS).abs() <= NEAR;
    let unit = (found.normal1.length() - 1.0).abs() <= NEAR;
    let opposite = close(pos12.rotation * found.normal2, -found.normal1, NEAR);
    let between = pos12 * found.point2 - found.point1;
    on_box && on_round && unit && opposite && close(between, found.normal1 * found.dist, 1.0e-4)
}

fn touch(pos12: &Pose, whole: &Cuboid, hero: Hero) -> Checked<Contact> {
    contact(pos12, whole, hero.0, 1.0).ok_or("no contact")
}

fn hit(pos12: &Pose, velocity: Vector, whole: &Cuboid, hero: Hero) -> Checked<ShapeCastHit> {
    cast(pos12, velocity, whole, hero.0, options(true)).ok_or("no hit")
}

#[test]
fn meets_face_edge_corner() -> Checked {
    for hero in [capsule(RISE)?, ball()?] {
        for (feature, out) in features() {
            let pos12 = over(feature, out, 0.1, hero.1);
            let found = touch(&pos12, &slab(), hero)?;
            let right = (found.dist - 0.1).abs() <= NEAR
                && close(found.normal1, out, NEAR)
                && close(found.point1, feature, NEAR)
                && close(found.point2, -out * RADIUS - Vector::Y * hero.1, NEAR)
                && sound(&found, &pos12, &slab(), hero.1);
            assert_eq!(right, true, "{feature}, rise {}: {found:?}", hero.1);
        }
    }
    Ok(())
}

#[test]
fn meets_a_lying_capsule() -> Checked {
    let hero = capsule(RISE)?;
    let edge = Vector::new(2.0, 0.5, 0.75) + Vector::new(1.0, 1.0, 0.0).normalize() * 0.4;
    let cases = [
        turned(Vector::new(0.25, 0.85, -0.5), Vector::Z, FRAC_PI_2),
        turned(edge, Vector::Z, FRAC_PI_4),
        turned(Vector::new(2.5, 1.2, 3.4), Vector::new(1.0, 2.0, 3.0), 1.1),
    ];
    for pos12 in cases {
        let found = touch(&pos12, &slab(), hero)?;
        let truth = sampled(&pos12, &slab(), RISE) - f64::from(RADIUS);
        let off = (f64::from(found.dist) - truth).abs();
        // Half the step of the sampling.
        let within = if cfg!(miri) { 1.0e-3 } else { 5.0e-5 };
        let right = off <= within && sound(&found, &pos12, &slab(), RISE);
        assert_eq!(right, true, "{pos12:?}, truth {truth}: {found:?}");
    }
    Ok(())
}

#[test]
fn gives_up_to_prediction() -> Checked {
    let hero = ball()?;
    let given = [0.0, 0.05, 0.15].map(|gap| {
        let pos12 = over(Vector::Y * 0.5, Vector::Y, gap, 0.0);
        contact(&pos12, &slab(), hero.0, 0.1).map(|found| (found.dist - gap).abs() <= NEAR)
    });
    assert_eq!(given, [Some(true), Some(true), None]);
    Ok(())
}

#[test]
fn entered_has_shortest_way_out() -> Checked {
    let (short, long, ball) = (capsule(RISE)?, capsule(1.5)?, ball()?);
    let (cube, big) = (Cuboid::new(Vector::ONE), Cuboid::new(Vector::ONE * 2.0));
    let edge = Vector::new(1.0, 1.0, 0.0).normalize();
    // Its middle is 1 m along the capsule from the edge it crosses, and 0.1 m under it.
    let across = Vector::new(1.0, 1.0, 0.0) - edge * 0.1 + Vector::new(-edge.y, edge.x, 0.0);
    let tilted = turned(Vector::Y * 0.45, Vector::Z, FRAC_PI_6);
    let lowest = 0.45 - RISE * FRAC_PI_6.cos();
    let at = |x, y, z| Pose::from_translation(Vector::new(x, y, z));
    // Box, hero, place, distance, way out.
    let cases = [
        (slab(), ball, at(0.25, 0.7, -0.5), -0.1, Vector::Y),
        (slab(), ball, at(0.25, 0.3, -0.5), -0.5, Vector::Y),
        (big, short, at(1.7, 0.1, 0.0), -0.6, Vector::X),
        (slab(), short, tilted, lowest - 0.8, Vector::Y),
        // Flat, over the face by a part only.
        (
            cube,
            long,
            turned(Vector::new(2.2, 0.9, 0.0), Vector::Z, FRAC_PI_2),
            -0.4,
            Vector::Y,
        ),
        // Across the edge, off centre.
        (cube, long, turned(across, Vector::Z, FRAC_PI_4), -0.4, edge),
    ];
    for (whole, hero, pos12, dist, out) in cases {
        let found = touch(&pos12, &whole, hero)?;
        let right = (found.dist - dist).abs() <= NEAR
            && close(found.normal1, out, NEAR)
            && sound(&found, &pos12, &whole, hero.1);
        assert_eq!(right, true, "{pos12:?}, wanted {dist} {out}: {found:?}");
    }
    Ok(())
}

#[test]
fn turned_far_box_is_right() -> Checked {
    let hero = capsule(RISE)?;
    let (feature, out) = (Vector::new(2.0, 0.5, 3.0), Vector::ONE.normalize());
    let tilt = Rotation::from_rotation_x(0.3);
    let end = feature + out * (RADIUS + 0.1);
    let local = Pose::from_parts(end + tilt * (Vector::Y * RISE), tilt);
    let box_at = turned(Vector::new(800.0, -40.0, 1200.0), Vector::ONE, 0.7);
    let pos12 = box_at.inv_mul(&(box_at * local));
    let found = touch(&pos12, &slab(), hero)?;
    // The step of an f32 at 1,200 m is 0.12 mm.
    let within = 5.0e-4;
    let on_round = tilt.inverse() * (-out * RADIUS) - Vector::Y * RISE;
    let right = (found.dist - 0.1).abs() <= within
        && close(found.normal1, out, 2.0 * within)
        && close(found.point1, feature, within)
        && close(found.point2, on_round, 2.0 * within);
    assert_eq!(right, true, "{found:?}");
    Ok(())
}

#[test]
fn cast_stops_at_target() -> Checked {
    for hero in [capsule(RISE)?, ball()?] {
        let [face, edge, corner] = features();
        let oblique = Vector::new(0.5, -1.0, 0.25);
        // Feature, way out, velocity, time.
        let cases = [
            (face, face.1 * -2.0, 0.49),
            (edge, edge.1 * -2.0, 0.49),
            (corner, corner.1 * -2.0, 0.49),
            (face, oblique, 0.98),
        ];
        for ((feature, out), velocity, time) in cases {
            let pos12 = over(feature, out, 1.0, hero.1);
            let found = hit(&pos12, velocity, &slab(), hero)?;
            let mut there = pos12;
            there.translation += velocity * found.time_of_impact;
            let apart = sampled(&there, &slab(), hero.1) - f64::from(RADIUS);
            // Where the feature is met: it moves with the part of the motion that runs along it.
            let met = feature + (velocity - out * velocity.dot(out)) * time;
            let on_round = -out * RADIUS - Vector::Y * hero.1;
            let right = (found.time_of_impact - time).abs() <= NEAR
                && (apart - f64::from(SKIN)).abs() <= 1.0e-4
                && close(found.normal1, out, NEAR)
                && close(found.normal2, -out, NEAR)
                && close(found.witness1, met, NEAR)
                && close(found.witness2, on_round, NEAR)
                && found.status == ShapeCastStatus::Converged;
            assert_eq!(right, true, "{feature} {velocity}: {apart}, {found:?}");
        }
    }
    Ok(())
}

#[test]
fn cast_that_stays_away_misses() -> Checked {
    let hero = ball()?;
    let out = Vector::new(1.0, 1.0, 0.0).normalize();
    let along = Vector::new(1.0, -1.0, 0.0).normalize();
    // 1 cm over the skin, at the closest.
    let passes = Vector::new(2.0, 0.5, 0.0) + out * (RADIUS + SKIN + 0.01) - along * 2.0;
    let face = |gap| over(Vector::Y * 0.5, Vector::Y, gap, 0.0);
    let cases = [
        (face(SKIN + 0.01), Vector::X * 8.0, true),
        (Pose::from_translation(passes), along * 4.0, true),
        (face(0.5), Vector::ZERO, true),
        (face(0.5), Vector::ZERO, false),
        (face(SKIN), Vector::X, false),
    ];
    let hits = cases.map(|(pos12, velocity, stop)| {
        cast(&pos12, velocity, &slab(), hero.0, options(stop)).map(|found| found.time_of_impact)
    });
    assert_eq!(hits, [None; 5]);
    Ok(())
}

#[test]
fn cast_within_target_follows_option() -> Checked {
    let hero = ball()?;
    let motions = [-Vector::Y, Vector::X, Vector::Y, Vector::ZERO];
    for gap in [SKIN, 0.01, -0.05] {
        let pos12 = over(Vector::Y * 0.5, Vector::Y, gap, 0.0);
        for stop in [true, false] {
            let seen = motions.map(|velocity| {
                cast(&pos12, velocity, &slab(), hero.0, options(stop)).map(|found| {
                    let status = found.status == ShapeCastStatus::PenetratingOrWithinTargetDist;
                    // At the skin itself, the status is a matter of rounding.
                    (found.time_of_impact, status || gap == SKIN)
                })
            });
            let at_once = Some((0.0, true));
            let rest = if stop { at_once } else { None };
            assert_eq!(seen, [at_once, rest, rest, rest], "gap {gap}, stop {stop}");
        }
    }
    Ok(())
}

#[test]
fn cast_ends_at_time_limit() -> Checked {
    let hero = ball()?;
    let pos12 = over(Vector::Y * 0.5, Vector::Y, 1.0, 0.0);
    let hits = [0.489, 0.491].map(|max_time_of_impact| {
        let limited = ShapeCastOptions {
            max_time_of_impact,
            ..options(true)
        };
        cast(&pos12, Vector::Y * -2.0, &slab(), hero.0, limited).is_some()
    });
    assert_eq!(hits, [false, true]);
    Ok(())
}

/// A scene of `any_box_size_same_answer`, the same at each size: the feature is the point of half
/// sizes times `corner`, and `axes` are those along which the hero is out of it.
struct Scene {
    corner: DVec3,
    axes: DVec3,
    /// The middle of the hero, from the feature: a few bits, held whole at each size.
    middle: Vector,
    tilt: Rotation,
    velocity: Vector,
}

impl Scene {
    /// The closed answer at `time`: the distance to the skin of the round shape, the way out, the
    /// point of the box from the feature, and that of the round shape in its own frame.
    fn truth(&self, hero: Hero, time: f64) -> (f64, DVec3, DVec3, DVec3) {
        let lower = DVec3::NEG_Y * f64::from(hero.1);
        let turn = self.tilt.as_dquat();
        let end = self.middle.as_dvec3() + turn * lower + self.velocity.as_dvec3() * time;
        let out = end * self.axes;
        // Under the face, the way out is still up.
        let side = if out.element_sum() < 0.0 { -1.0 } else { 1.0 };
        let normal = out.normalize() * side;
        let radius = f64::from(RADIUS);
        let on_round = lower - turn.conjugate() * normal * radius;
        (out.length() * side - radius, normal, end - out, on_round)
    }

    /// The first time the hero is at the skin or nearer.
    fn time(&self, hero: Hero) -> f64 {
        let (dist, ..) = self.truth(hero, 0.0);
        if dist <= f64::from(SKIN) {
            return 0.0;
        }
        let (mut early, mut late) = (0.0, 0.5);
        for _ in 0..60 {
            let middle = 0.5 * (early + late);
            if self.truth(hero, middle).0 > f64::from(SKIN) {
                early = middle;
            } else {
                late = middle;
            }
        }
        late
    }
}

fn scenes() -> [Scene; 5] {
    let edge = DVec3::new(1.0, 1.0, 0.0);
    [
        Scene {
            corner: DVec3::Y,
            axes: DVec3::Y,
            middle: Vector::new(0.0, 1.0, 0.0),
            tilt: Rotation::from_rotation_x(0.03125),
            velocity: Vector::new(0.125, -1.0, 0.0625),
        },
        Scene {
            corner: edge,
            axes: edge,
            middle: Vector::new(0.5, 1.0, 0.0),
            tilt: Rotation::from_rotation_z(-0.3),
            velocity: Vector::new(-0.75, -1.0, 0.0625),
        },
        Scene {
            corner: DVec3::ONE,
            axes: DVec3::ONE,
            middle: Vector::new(0.5, 1.0, 0.5),
            tilt: Rotation::from_rotation_x(0.3),
            velocity: Vector::new(-0.75, -0.75, -0.5),
        },
        // Entered at the corner.
        Scene {
            corner: DVec3::ONE,
            axes: DVec3::ONE,
            middle: Vector::new(0.125, 0.625, 0.125),
            tilt: Rotation::IDENTITY,
            velocity: -Vector::Y,
        },
        // The end of the segment 1/32 m in the box: `inside` answers.
        Scene {
            corner: DVec3::Y,
            axes: DVec3::Y,
            middle: Vector::new(0.0, RISE - 0.03125, 0.0),
            tilt: Rotation::IDENTITY,
            velocity: Vector::new(0.125, -1.0, 0.0625),
        },
    ]
}

#[test]
fn any_box_size_same_answer() -> Checked {
    let hero = capsule(RISE)?;
    let near =
        |seen: Vector, wanted: DVec3, within: f64| (seen.as_dvec3() - wanted).length() <= within;
    for half in [0.05, 0.5, 4.0, 50.0, 500.0, 1500.0] {
        let whole = Cuboid::new(Vector::splat(half));
        // A point of the box is held to one f32 step at its size.
        let step = f64::from(half.next_up() - half).max(1.0e-5);
        for (number, scene) in scenes().iter().enumerate() {
            let feature = scene.corner * f64::from(half);
            let at = feature.as_vec3() + scene.middle;
            let pos12 = Pose::from_parts(at, scene.tilt);
            let found = touch(&pos12, &whole, hero)?;
            let (dist, normal, on_box, on_round) = scene.truth(hero, 0.0);
            let met = (f64::from(found.dist) - dist).abs() <= 1.0e-5
                && near(found.normal1, normal, 1.0e-5)
                && near(found.point2, on_round, 1.0e-5)
                && (found.point1.as_dvec3() - feature - on_box).length() <= step;
            assert_eq!(met, true, "contact {number}, half {half}: {found:?}");
            let found = hit(&pos12, scene.velocity, &whole, hero)?;
            let time = scene.time(hero);
            let (_, normal, on_box, on_round) = scene.truth(hero, time);
            let cast = (f64::from(found.time_of_impact) - time).abs() <= 1.0e-5
                && near(found.normal1, normal, 1.0e-5)
                && near(found.witness2, on_round, 1.0e-5)
                && (found.witness1.as_dvec3() - feature - on_box).length() <= step;
            assert_eq!(cast, true, "cast {number}, half {half}: {time}, {found:?}");
        }
    }
    Ok(())
}

#[test]
fn exact_where_parry_is_off() -> Checked {
    let floor = Cuboid::new(Vector::new(500.0, 0.5, 500.0));
    let hero = capsule(RISE)?;
    // Upright, off centre, its lower end on the floor.
    let under = Vector::new(37.25, 0.5, 18.625);
    let pos12 = over(under, Vector::Y, 0.0, RISE);
    let shape = Capsule::new_y(RISE, RADIUS);
    let theirs = query::contact(&Pose::IDENTITY, &floor, &pos12, &shape, 0.1)
        .map_err(|_| "parry has no contact for them")?
        .ok_or("parry finds no contact")?;
    let ours = touch(&pos12, &floor, hero)?;
    let right = |found: Contact| found.dist.abs() <= 1.0e-3 && close(found.point1, under, 1.0e-3);
    assert_eq!([right(theirs), right(ours)], [false, true], "{theirs:?}");
    Ok(())
}

#[test]
fn zero_capsule_and_flat_box() -> Checked {
    let (none, ball) = (capsule(0.0)?, ball()?);
    let pos12 = over(
        Vector::new(2.0, 0.5, 3.0),
        Vector::ONE.normalize(),
        0.1,
        0.0,
    );
    let answers = [none, ball].map(|hero| {
        let found =
            contact(&pos12, &slab(), hero.0, 1.0).map(|c| (c.dist, c.normal1, c.point1, c.point2));
        let velocity = -Vector::ONE;
        let cast = cast(&pos12, velocity, &slab(), hero.0, options(true))
            .map(|h| (h.time_of_impact, h.normal1, h.witness1, h.witness2));
        (found, cast)
    });
    assert_eq!(answers[0], answers[1]);
    assert_eq!(answers[0].0.is_some() && answers[0].1.is_some(), true);

    let flat = Cuboid::new(Vector::new(2.0, 0.0, 3.0));
    // Over it, then with its middle in it: the radius is in to the middle of the ball.
    for (height, dist) in [(0.4, 0.1), (0.0, -RADIUS)] {
        let pos12 = Pose::from_translation(Vector::new(0.25, height, -0.5));
        let found = touch(&pos12, &flat, ball)?;
        let right = (found.dist - dist).abs() <= NEAR && sound(&found, &pos12, &flat, 0.0);
        assert_eq!(right, true, "at {height}: {found:?}");
    }
    Ok(())
}

#[test]
fn only_capsule_or_ball_is_round() {
    let part = SharedShape::ball(RADIUS);
    let compound = Compound::new(vec![(Pose::IDENTITY, part)]);
    let round = [
        Round::of(&Capsule::new_y(RISE, RADIUS)).is_some(),
        Round::of(&Ball::new(RADIUS)).is_some(),
        Round::of(&slab()).is_some(),
        Round::of(&compound).is_some(),
    ];
    assert_eq!(round, [true, true, false, false]);
}

/// A triangle of the ground plane: `x` and `z` are over zero, and `x + z` is under 4.
fn wedge() -> Checked<Face> {
    let corners = [DVec3::ZERO, DVec3::Z * 4.0, DVec3::X * 4.0];
    Face::new(corners).ok_or("a triangle with an area")
}

#[test]
fn a_triangle_stops_the_cast_on_its_face_its_side_and_its_corner() -> Checked {
    let face = wedge()?;
    // A place of the triangle, and a way out of it.
    let features = [
        (Vector::new(1.0, 0.0, 1.0), Vector::Y),
        (
            Vector::new(2.0, 0.0, 2.0),
            Vector::new(0.5, 0.5_f32.sqrt(), 0.5),
        ),
        (
            Vector::new(4.0, 0.0, 0.0),
            Vector::new(1.0, 1.0, -1.0).normalize(),
        ),
    ];
    for hero in [capsule(RISE)?, ball()?] {
        for (feature, out) in features {
            let pos12 = over(feature, out, 1.0, hero.1);
            let found = cast(&pos12, out * -2.0, &face, hero.0, options(false)).ok_or("a hit")?;
            let on_round = -out * RADIUS - Vector::Y * hero.1;
            let right = (found.time_of_impact - 0.49).abs() <= NEAR
                && close(found.normal1, out, NEAR)
                && close(found.normal2, -out, NEAR)
                && close(found.witness1, feature, NEAR)
                && close(found.witness2, on_round, NEAR)
                && found.status == ShapeCastStatus::Converged;
            assert_eq!(right, true, "{feature}: {found:?}");
        }
    }
    Ok(())
}

#[test]
fn a_lying_capsule_past_a_side_is_met_at_the_middle_of_what_is_over_the_triangle() -> Checked {
    let round = Round::of(&Capsule::new_x(1.0, RADIUS)).ok_or("a capsule is round")?;
    // Half of its segment, from `x = -1` to 1, is past the side at `x = 0`.
    let pos12 = Pose::from_translation(Vector::new(0.0, 1.0, 1.0));
    let found = cast(&pos12, Vector::Y * -2.0, &wedge()?, round, options(false)).ok_or("a hit")?;
    let right = (found.time_of_impact - 0.34).abs() <= NEAR
        && close(found.witness1, Vector::new(0.5, 0.0, 1.0), NEAR)
        && close(found.witness2, Vector::new(0.5, -RADIUS, 0.0), NEAR);
    assert_eq!(right, true, "{found:?}");
    Ok(())
}

#[test]
fn a_leaning_capsule_beyond_a_side_is_met_between_its_ends() -> Checked {
    let round = Round::of(&Capsule::new_x(RISE, RADIUS)).ok_or("a capsule is round")?;
    // Beyond the side at `x = 0`, square to the way out of it: neither end is the nearest.
    let out = Vector::new(-1.0, 1.0, 0.0).normalize();
    let feature = Vector::new(0.0, 0.0, 2.0);
    let pos12 = turned(feature + out * (RADIUS + 1.0), Vector::Z, FRAC_PI_4);
    let found = cast(&pos12, out * -2.0, &wedge()?, round, options(false)).ok_or("a hit")?;
    let right = (found.time_of_impact - 0.49).abs() <= NEAR
        && close(found.normal1, out, NEAR)
        && close(found.witness1, feature, NEAR)
        && close(found.witness2, Vector::Y * -RADIUS, NEAR);
    assert_eq!(right, true, "{found:?}");
    Ok(())
}
