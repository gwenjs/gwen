//! What a run is compared with, and what makes it worse.

use super::rows::FLOOR_STARTS;
use super::run::{Row, Seen, VERDICT};
use super::scenes::Scene;

/// A run as it is recorded: lengths in millimetres, `depth` in tenths of one.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub(super) struct Run {
    /// The failures as a hex digit, `C` for a crate climbed, `?` for a run that is by chance.
    pub(super) code: char,
    pub(super) along: i32,
    pub(super) y: i32,
    pub(super) depth: i32,
    pub(super) rise: i32,
    pub(super) drop: i32,
    pub(super) back: i32,
}

/// Metres in units of `1 / per`.
pub(super) fn units(metres: f32, per: f32) -> i32 {
    (metres * per).round() as i32
}

impl Run {
    pub(super) fn of(scene: Scene, seen: &Seen) -> Run {
        let climbed = matches!(scene, Scene::Crate(_)) && seen.failed & VERDICT != 0;
        let code = match climbed {
            true => 'C',
            false => char::from_digit(u32::from(seen.failed), 16).unwrap_or('?'),
        };
        Run {
            code,
            along: units(seen.along, 1e3),
            y: units(seen.at[1], 1e3),
            depth: units(seen.depth, 1e4),
            rise: units(seen.rise, 1e3),
            drop: units(seen.drop, 1e3),
            back: units(seen.back, 1e3),
        }
    }
}

/// A row of the lost climbs: judged by where the hero ends, not by what they climbed.
pub(super) fn walked(scene: Scene) -> bool {
    matches!(
        scene,
        Scene::LowCeiling
            | Scene::WallBehind(_)
            | Scene::Back(_)
            | Scene::Off(_)
            | Scene::SlopeDown(_)
            | Scene::Slow(..)
            | Scene::PlatformBack(_)
    )
}

/// Whether the walk of the row goes down: then higher is worse.
fn goes_down(scene: Scene) -> bool {
    matches!(scene, Scene::Back(_) | Scene::Off(_) | Scene::SlopeDown(_))
}

/// Whether `fresh` fails something `base` passes.
fn fails_more(base: char, fresh: char) -> bool {
    match (base, fresh) {
        ('?' | 'C', _) => false,
        (_, 'C') => true,
        _ => {
            let bits = |c: char| c.to_digit(16).unwrap_or(0);
            bits(fresh) & !bits(base) != 0
        }
    }
}

/// What is worse in the walk of a run, against the base.
fn worse_walk(scene: Scene, base: Run, fresh: Run) -> Option<&'static str> {
    let higher = fresh.y - base.y;
    let wrong_way = if goes_down(scene) { higher } else { -higher };
    [
        (base.along - fresh.along > 10, "ends behind"),
        (wrong_way > 10, "ends at a worse height"),
        (fresh.drop - base.drop > 5, "drops more in a frame"),
        (fresh.back - base.back > 5, "steps back more in a frame"),
    ]
    .into_iter()
    .find_map(|(worse, what)| worse.then_some(what))
}

/// Why one run is worse than its base, its depth aside.
pub(super) fn worse(scene: Scene, base: Run, fresh: Run) -> Option<&'static str> {
    if matches!(base.code, '?' | 'C' | '-') {
        return None;
    }
    if walked(scene) {
        return worse_walk(scene, base, fresh);
    }
    fails_more(base.code, fresh.code).then_some("fails what the base passes")
}

/// Whether a depth is more than 1 mm over the base.
pub(super) fn deeper(base: i32, fresh: i32) -> bool {
    fresh - base > 10
}

/// How many runs of a row share one deepest: those of one hero on a floor.
fn group(scene: Scene, runs: usize) -> usize {
    match scene {
        Scene::Floor(..) => FLOOR_STARTS,
        _ => runs.max(1),
    }
}

/// Whether the depth of a run counts in the deepest of its group.
fn counts(code: char) -> bool {
    code != '?' && code != 'C'
}

/// The record of a row: `name|runs|deepest|biggest rise`. On a mesh floor, the depth of one run
/// is by chance: its runs are `-`, and only the deepest of each hero is judged.
pub(super) fn record(row: &Row, runs: &[Run]) -> String {
    let each: Vec<String> = runs
        .iter()
        .map(|r| match walked(row.scene) {
            true if r.code == '?' => "?".to_string(),
            true => format!("{},{},{},{}", r.along, r.y, r.drop, r.back),
            false => r.code.to_string(),
        })
        .collect();
    let each = match row.scene {
        Scene::Floor(_, true) => "-".to_string(),
        scene => each.join(if walked(scene) { ";" } else { "" }),
    };
    let deepest: Vec<String> = runs
        .chunks(group(row.scene, runs.len()))
        .map(|of| {
            let counted = of.iter().filter(|r| counts(r.code));
            counted.map(|r| r.depth).max().unwrap_or(0).to_string()
        })
        .collect();
    let rise = runs.iter().map(|r| r.rise).max().unwrap_or(0);
    format!("{}|{each}|{}|{rise}", row.name, deepest.join(","))
}

/// A recorded run: of a climb row its code, of a lost row where it ends.
fn parsed_run(scene: Scene, one: &str) -> Option<Run> {
    let code = match one {
        "?" | "-" => one.chars().next()?,
        _ if !walked(scene) => one.chars().next()?,
        _ => '0',
    };
    let mut run = Run {
        code,
        ..Run::default()
    };
    if walked(scene) && code == '0' {
        let mut n = one.split(',').map(|v| v.parse::<i32>().ok());
        let mut next = || n.next().flatten();
        run.along = next()?;
        run.y = next()?;
        run.drop = next()?;
        run.back = next()?;
    }
    Some(run)
}

/// The runs of a [`record`] of `count` runs, and its deepest of each group.
fn parsed(scene: Scene, line: &str, count: usize) -> Option<(Vec<Run>, Vec<i32>)> {
    let mut fields = line.split('|').skip(1);
    let each = fields.next()?;
    let deepest: Option<Vec<i32>> = fields.next()?.split(',').map(|d| d.parse().ok()).collect();
    let ones: Vec<&str> = match each {
        "-" => vec!["-"; count],
        _ if walked(scene) => each.split(';').collect(),
        _ => each.split("").filter(|one| !one.is_empty()).collect(),
    };
    let runs: Option<Vec<Run>> = ones.iter().map(|one| parsed_run(scene, one)).collect();
    Some((runs?, deepest?))
}

/// Every run of a row that is worse than the record of the row, each with its name.
pub(super) fn judge(row: &Row, line: &str, fresh: &[(String, Run)]) -> Vec<String> {
    let name = &row.name;
    let Some((base, deepest)) = parsed(row.scene, line, fresh.len()) else {
        return vec![format!("{name}: no record")];
    };
    if base.len() != fresh.len() {
        return vec![format!("{name}: {} runs for {}", fresh.len(), base.len())];
    }
    judge_runs(row, &base, &deepest, group(row.scene, fresh.len()), fresh)
}

/// Every run of `fresh` that is worse than the same run of `base`, and every group of `size` runs
/// that is deeper than its `deepest`.
pub(super) fn judge_runs(
    row: &Row,
    base: &[Run],
    deepest: &[i32],
    size: usize,
    fresh: &[(String, Run)],
) -> Vec<String> {
    let name = &row.name;
    let mut found = Vec::new();
    for (at, (&base, (cross, fresh))) in base.iter().zip(fresh).enumerate() {
        if let Some(what) = worse(row.scene, base, *fresh) {
            // The record of a climb row holds a code alone: its other numbers are not the base.
            let was = match walked(row.scene) {
                true => format!("{base:?}"),
                false => format!("code {}", base.code),
            };
            found.push(format!(
                "{name} run {at} ({cross}) {what}: {was} -> {fresh:?}"
            ));
        }
    }
    let groups = base.chunks(size).zip(fresh.chunks(size));
    for (of, ((base, fresh), &deepest)) in groups.zip(deepest).enumerate() {
        let runs = base.iter().zip(fresh).enumerate();
        let counted = runs.filter(|(_, (base, _))| counts(base.code));
        let worst = counted.max_by_key(|(_, (_, (_, run)))| run.depth);
        if let Some((at, (_, (cross, run)))) = worst {
            if deeper(deepest, run.depth) {
                let at = of * size + at;
                found.push(format!(
                    "{name} run {at} ({cross}) is deeper: {deepest} -> {}",
                    run.depth
                ));
            }
        }
    }
    found
}
