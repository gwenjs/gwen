//! The rows of each family, and the crossings the suite runs them through.

use super::run::{cross, Cross, Row};
use super::scenes::*;

#[derive(Clone, Copy, Debug, PartialEq)]
pub(super) enum Family {
    Step,
    Stairs,
    Ledge,
    Ceiling,
    Ways,
    Ramps,
    Obstacles,
    Floor,
    Lost,
}

pub(super) const FAMILIES: [Family; 9] = [
    Family::Step,
    Family::Stairs,
    Family::Ledge,
    Family::Ceiling,
    Family::Ways,
    Family::Ramps,
    Family::Obstacles,
    Family::Floor,
    Family::Lost,
];

/// Starts of a floor row.
pub(super) const FLOOR_STARTS: usize = 40;

/// `(step height of the hero, height of the step)`.
const LEDGES: [(f32, f32); 5] = [
    (0.35, 0.2),
    (0.35, 0.3),
    (0.5, 0.2),
    (0.5, 0.3),
    (0.5, 0.45),
];
const CEILINGS: [(f32, f32); 3] = [(0.35, 0.1), (0.35, 0.3), (0.5, 0.45)];
const WAYS: [(f32, f32); 4] = [(0.35, 0.1), (0.35, 0.3), (0.35, 0.4), (0.5, 0.45)];

fn row(name: String, scene: Scene, limit: f32) -> Row {
    Row { name, scene, limit }
}

fn step_rows() -> Vec<Row> {
    let mut rows = Vec::new();
    for limit in [0.35, 0.5] {
        let near = [-0.001, 0.0, 0.001, 0.002].map(|d| limit + d);
        for h in [0.05, R - 0.01, R + 0.01].into_iter().chain(near) {
            let name = format!("step {h:.3} @{limit}");
            rows.push(row(name, Scene::Step(h), limit));
        }
    }
    rows
}

fn stair_rows() -> Vec<Row> {
    let mut rows = Vec::new();
    for limit in [0.35, 0.5] {
        for rise in [0.1_f32, 0.2, 0.3] {
            let edge = if rise >= R {
                R
            } else {
                (rise * (2.0 * R - rise)).sqrt()
            };
            for tread in [0.1, edge - 0.01, edge + 0.01, 0.28, 0.3, 0.6] {
                let name = format!("stairs {rise} x {tread:.3} @{limit}");
                rows.push(row(name, Scene::Stairs(rise, tread), limit));
            }
        }
    }
    rows
}

fn ledge_rows() -> Vec<Row> {
    let mut rows = Vec::new();
    for (limit, h) in LEDGES {
        for depth in [LEDGE - 0.01, LEDGE + 0.01] {
            let name = format!("ledge {h} deep {depth:.3} @{limit}");
            rows.push(row(name, Scene::Ledge(h, depth), limit));
        }
    }
    rows
}

fn ceiling_rows() -> Vec<Row> {
    let mut rows = Vec::new();
    for (limit, h) in CEILINGS {
        for gap in [-0.01, 0.01] {
            let name = format!("ceiling {h} room {gap} @{limit}");
            rows.push(row(name, Scene::Ceiling(h, gap), limit));
        }
    }
    rows
}

fn way_rows() -> Vec<Row> {
    let ways = [
        ("0 deg", Way::Angle(1.0, 0.0)),
        ("45 deg", Way::Angle(0.707_106_77, 0.707_106_77)),
        ("80 deg", Way::Angle(0.173_648_18, 0.984_807_75)),
        ("corner", Way::Corner),
        ("walls", Way::Walls),
    ];
    let mut rows = Vec::new();
    for (limit, h) in WAYS {
        for (way_name, way) in ways {
            let name = format!("way {way_name} {h} @{limit}");
            rows.push(row(name, Scene::Way(h, way), limit));
        }
    }
    rows
}

fn ramp_rows() -> Vec<Row> {
    let steps = CEILINGS.into_iter().map(|(limit, h)| {
        let name = format!("ramp then step {h} @{limit}");
        row(name, Scene::RampStep(h), limit)
    });
    let ledges = [0.2, 0.6, 1.0, 1.5].into_iter().map(|h| {
        let name = format!("ramp along ledge {h} @0.35");
        row(name, Scene::RampLedge(h), 0.35)
    });
    steps.chain(ledges).collect()
}

fn obstacle_rows() -> Vec<Row> {
    let mut rows = Vec::new();
    for h in [0.1, 0.3] {
        rows.push((format!("turned {h}"), Scene::Turned(h)));
        rows.push((format!("kinematic {h}"), Scene::Kinematic(h)));
        rows.push((format!("crate {h}"), Scene::Crate(h)));
    }
    rows.push(("platform 0.1 ahead".into(), Scene::Platform(0.1, 1.0, 0.0)));
    for (way, vx, vy) in [
        ("ahead", 1.0, 0.0),
        ("back", -1.0, 0.0),
        ("up", 0.0, 0.5),
        ("down", 0.0, -0.5),
    ] {
        let scene = Scene::Platform(0.3, vx, vy);
        rows.push((format!("platform 0.3 {way}"), scene));
    }
    rows.push(("slope 45".into(), Scene::Slope(G45)));
    rows.push(("slope 47".into(), Scene::Slope(G47)));
    rows.into_iter()
        .map(|(name, scene)| row(format!("{name} @0.35"), scene, 0.35))
        .collect()
}

fn floor_rows() -> Vec<Row> {
    let mut rows = Vec::new();
    for half in [5.0, 10.0, 50.0, 200.0, 500.0, 1500.0] {
        for (kind, mesh) in [("box", false), ("mesh", true)] {
            let name = format!("{kind} floor half {half}");
            rows.push(row(name, Scene::Floor(half, mesh), 0.35));
        }
    }
    rows
}

fn lost_rows() -> Vec<Row> {
    let mut rows = vec![("low ceiling 0.05".to_string(), Scene::LowCeiling)];
    for h in [0.1, 0.3, 0.45] {
        rows.push((format!("wall behind {h}"), Scene::WallBehind(h)));
        rows.push((format!("off {h}"), Scene::Off(h)));
    }
    for h in [0.1, 0.3] {
        rows.push((format!("back {h}"), Scene::Back(h)));
        rows.push((format!("platform back {h}"), Scene::PlatformBack(h)));
        for speed in [0.02, 0.1] {
            rows.push((format!("slow {h} at {speed}"), Scene::Slow(h, speed)));
        }
    }
    rows.push(("down slope 27".into(), Scene::SlopeDown(G27)));
    rows.push(("down slope 44".into(), Scene::SlopeDown(G44)));
    rows.into_iter()
        .map(|(name, scene)| row(name, scene, 0.5))
        .collect()
}

pub(super) fn rows(family: Family) -> Vec<Row> {
    match family {
        Family::Step => step_rows(),
        Family::Stairs => stair_rows(),
        Family::Ledge => ledge_rows(),
        Family::Ceiling => ceiling_rows(),
        Family::Ways => way_rows(),
        Family::Ramps => ramp_rows(),
        Family::Obstacles => obstacle_rows(),
        Family::Floor => floor_rows(),
        Family::Lost => lost_rows(),
    }
}

/// The crossings of a climb row. The last two are the flight and the slow walk.
const CLIMB: [Cross; 10] = {
    use Hero::{Ball, Capsule, Compound};
    [
        cross(Capsule, 1.0, 60.0, -3.0, (1.0, 0)),
        cross(Capsule, 3.0, 144.0, 0.0, (-1.0, 1)),
        cross(Capsule, 4.0, 30.0, -3.0, (1.0, 2)),
        cross(Ball, 1.0, 30.0, 0.0, (-1.0, 2)),
        cross(Ball, 3.0, 60.0, -3.0, (1.0, 1)),
        cross(Compound, 1.0, 144.0, -3.0, (-1.0, 0)),
        cross(Compound, 4.0, 60.0, 0.0, (1.0, 1)),
        cross(Ball, 1.0, 480.0, -3.0, (1.0, 0)),
        cross(Capsule, 1.0, 60.0, 1.0, (-1.0, 0)),
        cross(Capsule, 0.1, 60.0, -3.0, (-1.0, 1)),
    ]
};

const LOST: [Cross; 6] = {
    use Hero::{Ball, Capsule, Compound};
    [
        cross(Capsule, 1.0, 60.0, -3.0, (1.0, 0)),
        cross(Capsule, 1.0, 60.0, -0.5, (-1.0, 1)),
        cross(Ball, 0.5, 144.0, -0.5, (1.0, 1)),
        cross(Ball, 1.0, 30.0, -3.0, (-1.0, 0)),
        cross(Compound, 1.0, 144.0, -3.0, (1.0, 2)),
        cross(Compound, 0.5, 30.0, -3.0, (-1.0, 2)),
    ]
};

const BOX: [Cross; 4] = [
    cross(Hero::Box, 1.0, 60.0, -3.0, (1.0, 0)),
    cross(Hero::Box, 3.0, 144.0, 0.0, (-1.0, 1)),
    cross(Hero::Box, 4.0, 30.0, -3.0, (1.0, 2)),
    cross(Hero::Box, 1.0, 60.0, 1.0, (-1.0, 0)),
];

/// The walk of a floor row, from one of its starts.
fn on_floor(hero: Hero, start: usize) -> Cross {
    cross(hero, 1.0, 60.0, -3.0, (1.0, start))
}

/// The crossings of the suite for the round heroes.
pub(super) fn round(family: Family) -> Vec<Cross> {
    match family {
        Family::Floor => [Hero::Capsule, Hero::Ball, Hero::Compound]
            .into_iter()
            .flat_map(|hero| (0..FLOOR_STARTS).map(move |start| on_floor(hero, start)))
            .collect(),
        Family::Lost => LOST.to_vec(),
        // A slow walk up five stairs, or across a step, is for the whole matrix.
        Family::Stairs | Family::Ways | Family::Ramps => CLIMB[..9].to_vec(),
        _ => CLIMB.to_vec(),
    }
}

/// The crossings of the suite for the box hero.
pub(super) fn boxed(family: Family) -> Vec<Cross> {
    match family {
        Family::Floor => (0..FLOOR_STARTS)
            .step_by(4)
            .map(|start| on_floor(Hero::Box, start))
            .collect(),
        _ => BOX.to_vec(),
    }
}
