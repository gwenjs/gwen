//! The whole matrix: every row, every crossing, one line a run, and the same judge against the
//! output of the base.

use rustc_hash::FxHashMap;

use super::judge::{judge_runs, Run};
use super::rows::{rows, Family, FAMILIES, FLOOR_STARTS};
use super::run::{Cross, Row};
use super::scenes::{Hero, Scene};
use super::*;

const HEROES: [Hero; 4] = [Hero::Capsule, Hero::Ball, Hero::Compound, Hero::Box];
const SPEEDS: [f32; 4] = [0.1, 1.0, 3.0, 4.0];
const RATES: [f32; 4] = [30.0, 60.0, 144.0, 480.0];

/// The crossings of one hero on a row. A scene that sets the speed or the rate has one of it.
fn of_hero(family: Family, scene: Scene, hero: Hero) -> Vec<Cross> {
    let speeds: &[f32] = match scene {
        Scene::Slow(..) => &[1.0],
        Scene::Floor(..) => &[1.0, 4.0],
        _ => &SPEEDS,
    };
    let rates: &[f32] = match scene {
        Scene::PlatformBack(_) => &[30.0],
        _ => &RATES,
    };
    let (falls, ways, starts): (&[f32], &[f32], usize) = match family {
        Family::Floor => (&[0.0, -3.0], &[1.0], FLOOR_STARTS),
        Family::Lost => (&[0.0, -0.5, -3.0], &DIRS, 3),
        _ => (&[1.0, 0.0, -3.0], &DIRS, 3),
    };
    let mut crosses = Vec::new();
    for &speed in speeds {
        for &hz in rates {
            for &vy in falls {
                // A walk at 0.1 m/s takes ten times the frames of the others: one start of
                // it is walked, on every row.
                let starts = if speed < 0.5 { 1 } else { starts };
                for &dir in ways {
                    for start in 0..starts {
                        crosses.push(cross(hero, speed, hz, vy, (dir, start)));
                    }
                }
            }
        }
    }
    crosses
}

/// A run of the whole matrix, as its line says it.
fn line(row: &str, crossing: &str, r: Run) -> String {
    let Run {
        code,
        along,
        y,
        depth,
        rise,
        drop,
        back,
    } = r;
    format!("M|{row}|{crossing}|{code},{along},{y},{depth},{rise},{drop},{back}")
}

/// The row and crossing of a line, and its run.
fn read(line: &str) -> Option<(String, Run)> {
    let (key, values) = line.strip_prefix("M|")?.rsplit_once('|')?;
    let (code, numbers) = values.split_once(',')?;
    let mut n = numbers.split(',').map(|v| v.parse::<i32>().ok());
    let mut next = || n.next().flatten();
    let run = Run {
        code: code.chars().next()?,
        along: next()?,
        y: next()?,
        depth: next()?,
        rise: next()?,
        drop: next()?,
        back: next()?,
    };
    Some((key.to_string(), run))
}

/// The runs of the base log that `MATRIX_BASE` names, by row and crossing. Empty without one.
fn base_log() -> Checked<Option<FxHashMap<String, Run>>> {
    let Ok(path) = std::env::var("MATRIX_BASE") else {
        return Ok(None);
    };
    let text = std::fs::read_to_string(&path).unwrap_or_default();
    let runs: FxHashMap<String, Run> = text.lines().filter_map(read).collect();
    // A wrong path must not pass for a base with nothing to lose.
    holds(!runs.is_empty(), path);
    Ok(Some(runs))
}

/// What of one row is worse than in the base log. On a floor the depth is judged by hero: the
/// depth of one run is by chance.
fn against(row: &Row, base: &FxHashMap<String, Run>, fresh: &[(String, Run)]) -> Vec<String> {
    let found: Vec<Option<&Run>> = fresh
        .iter()
        .map(|(crossing, _)| base.get(&format!("{}|{crossing}", row.name)))
        .collect();
    let missing = found.iter().filter(|run| run.is_none()).count();
    if missing > 0 {
        return vec![format!("{}: {missing} runs not in the base log", row.name)];
    }
    let base: Vec<Run> = found.into_iter().flatten().copied().collect();
    let size = match row.scene {
        Scene::Floor(..) => fresh.len() / HEROES.len(),
        _ => 1,
    };
    let deepest: Vec<i32> = base
        .chunks(size)
        .map(|of| of.iter().map(|r| r.depth).max().unwrap_or(0))
        .collect();
    let base = match row.scene {
        // Printed, and not judged: see `record`.
        Scene::Floor(_, true) => base.iter().map(|r| Run { code: '-', ..*r }).collect(),
        _ => base,
    };
    judge_runs(row, &base, &deepest, size, fresh)
}

/// Runs the whole matrix on four threads, prints it, and returns what is worse than the base log.
pub(super) fn run_all() -> Checked<Vec<String>> {
    let base = base_log()?;
    let mut failed = Vec::new();
    for family in FAMILIES {
        let rows = rows(family);
        let jobs: Vec<(&Row, Cross)> = rows
            .iter()
            .flat_map(|row| {
                let each = HEROES.into_iter();
                let crosses = each.flat_map(move |hero| of_hero(family, row.scene, hero));
                crosses.map(move |crossing| (row, crossing))
            })
            .collect();
        let runs = on_threads(&jobs, |&(row, crossing)| named(row, crossing))?;
        let mut rest = runs.as_slice();
        for row in &rows {
            let count = jobs.iter().filter(|job| job.0.name == row.name).count();
            let (fresh, after) = rest.split_at(count);
            rest = after;
            for (crossing, run) in fresh {
                println!("{}", line(&row.name, crossing, *run));
            }
            if let Some(base) = &base {
                failed.extend(against(row, base, fresh));
            }
        }
    }
    Ok(failed)
}
