//! The matrix of the 3D hero: what is wanted of a climb, and what the base passes of it.
//!
//! Each family has its rows, each row a few crossings of hero, speed, rate, fall speed, way and
//! start. `records.rs` holds what each run did on the base: a run the base passes and the code
//! fails is red, and so is a lost row that ends worse, or a depth more than 1 mm over the base.
//! A run wanted and not passed by the base is recorded as such, and counted, printed.
//! Its code is a hex digit: 1 the wrong side of the obstacle, 2 in a solid (on a floor, sunk
//! more than 1 cm), 4 higher than asked, 8 back in a frame. `C` is a crate climbed: a change
//! decided, not a floor. A hero with a fall speed of +1 flies: only 2 and 8 are asked.

mod judge;
mod rates;
mod records;
mod rows;
mod run;
mod scenes;
mod whole;

use super::*;
use judge::{judge, record, Run};
use rows::{boxed, round, rows, Family, FAMILIES};
use run::{cross, run, Cross, Row, Seen};
use scenes::{Hero, Scene};
use std::panic::resume_unwind;
use std::sync::atomic::{AtomicUsize, Ordering};

/// `each` of every item, on four threads, in the order of the items.
fn on_threads<T: Sync, U: Send>(
    items: &[T],
    each: impl Fn(&T) -> Checked<U> + Sync,
) -> Checked<Vec<U>> {
    let next = AtomicUsize::new(0);
    let worker = || {
        let mut mine = Vec::new();
        loop {
            let at = next.fetch_add(1, Ordering::Relaxed);
            let Some(item) = items.get(at) else {
                break mine;
            };
            mine.push((at, each(item)));
        }
    };
    let mut done: Vec<_> = std::thread::scope(|scope| {
        let workers = [(); 4].map(|()| scope.spawn(worker));
        let joined = workers.map(|w| w.join().unwrap_or_else(|e| resume_unwind(e)));
        joined.into_iter().flatten().collect()
    });
    done.sort_by_key(|(at, _)| *at);
    done.into_iter().map(|(_, answer)| answer).collect()
}

/// One run of a row, and the name of its crossing.
fn named(row: &Row, crossing: Cross) -> Checked<(String, Run)> {
    let seen = run(row, crossing)?;
    let Cross {
        hero,
        speed,
        hz,
        vy,
        dir,
        start,
    } = crossing;
    let name = format!("{hero:?} {speed} m/s {hz} Hz vy {vy} way {dir} start {start}");
    Ok((name, Run::of(row.scene, &seen)))
}

/// The line of a row in a table of records.
fn recorded<'a>(table: &[&'a str], row: &Row) -> &'a str {
    let name = row.name.as_str();
    let found = table
        .iter()
        .find(|line| line.split('|').next() == Some(name));
    found.copied().unwrap_or_default()
}

/// Every run of the suite of a family against what the base did.
fn floor_of(family: Family) -> Checked<Vec<String>> {
    let mut failed = Vec::new();
    let (mut wanted, mut chance, mut all) = (0, 0, 0);
    let rows = rows(family);
    let answers = on_threads(&rows, |row| {
        let each = round(family).into_iter();
        each.map(|crossing| named(row, crossing))
            .collect::<Checked<Vec<_>>>()
    })?;
    for (row, fresh) in rows.iter().zip(answers) {
        let runs: Vec<Run> = fresh.iter().map(|(_, run)| *run).collect();
        println!("R|{}", record(row, &runs));
        if matches!(row.scene, Scene::Floor(_, true)) {
            // Printed, and not judged: the depth of one run on a mesh is by chance.
            let depths: Vec<i32> = runs.iter().map(|r| r.depth).collect();
            println!("mesh {}, tenths of mm a run: {depths:?}", row.name);
        }
        let line = recorded(records::of(family), row);
        all += runs.len();
        wanted += runs.iter().filter(|r| !"0C".contains(r.code)).count();
        let moved = recorded(rates::CHANCE, row);
        if !moved.is_empty() {
            println!("by chance: {moved}");
        }
        chance += line.matches('?').count();
        failed.extend(judge(row, line, &fresh));
    }
    println!("{family:?}: {wanted} of {all} runs wanted and not passed, {chance} by chance");
    Ok(failed)
}

#[track_caller]
fn stands(failed: Vec<String>) {
    holds(failed.is_empty(), failed);
}

fn family_floor(family: Family) -> Checked {
    stands(floor_of(family)?);
    Ok(())
}

#[test]
fn step_floor() -> Checked {
    family_floor(Family::Step)
}

#[test]
fn stairs_floor() -> Checked {
    family_floor(Family::Stairs)
}

#[test]
fn ledge_floor() -> Checked {
    family_floor(Family::Ledge)
}

#[test]
fn ceiling_floor() -> Checked {
    family_floor(Family::Ceiling)
}

#[test]
fn ways_floor() -> Checked {
    family_floor(Family::Ways)
}

#[test]
fn ramps_floor() -> Checked {
    family_floor(Family::Ramps)
}

#[test]
fn obstacles_floor() -> Checked {
    family_floor(Family::Obstacles)
}

#[test]
fn depth_floor() -> Checked {
    family_floor(Family::Floor)
}

#[test]
fn lost_floor() -> Checked {
    family_floor(Family::Lost)
}

/// The box hero of a family: a hash of where each run ends, and its biggest moves, to the bit.
fn box_print(family: Family) -> Checked<(u64, usize)> {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    let mut wanted = 0;
    for row in rows(family) {
        for crossing in boxed(family) {
            let seen = run(&row, crossing)?;
            let words = [seen.at[0], seen.at[1], seen.at[2], seen.depth, seen.rise];
            for word in words.map(f32::to_bits) {
                hash = (hash ^ u64::from(word)).wrapping_mul(0x0100_0000_01b3);
            }
            wanted += usize::from(seen.failed != 0);
        }
    }
    Ok((hash, wanted))
}

#[test]
fn box_bits() -> Checked {
    let mut failed = Vec::new();
    let prints = on_threads(&FAMILIES, |&family| box_print(family))?;
    for ((family, base), (hash, wanted)) in FAMILIES.into_iter().zip(records::BOX).zip(prints) {
        println!("box {family:?}: {hash:#018x}, {wanted} runs wanted and not passed");
        if hash != base {
            failed.push(format!("box {family:?}: {hash:#018x} for {base:#018x}"));
        }
    }
    stands(failed);
    Ok(())
}

const RATES_HZ: [f32; 4] = [30.0, 60.0, 144.0, 480.0];
/// The crossings a row is run at each rate with.
const RATED: [Cross; 2] = [
    cross(Hero::Capsule, 3.0, 60.0, -3.0, (1.0, 0)),
    cross(Hero::Ball, 4.0, 60.0, 0.0, (-1.0, 1)),
];

/// The codes of one crossing at each rate, and how far apart it ends at the rates the base
/// passes, in tenths of a millimetre.
fn spread(row: &Row, crossing: Cross, base: Option<&str>) -> Checked<(String, i32)> {
    let mesh = matches!(row.scene, Scene::Floor(_, true));
    let mut codes = String::new();
    let mut ends = Vec::new();
    for (at, hz) in RATES_HZ.into_iter().enumerate() {
        let seen: Seen = run(row, Cross { hz, ..crossing })?;
        // The depth of one run on a mesh is by chance: no rate of it passes or fails.
        let code = match mesh {
            true => '-',
            false => Run::of(row.scene, &seen).code,
        };
        codes.push(code);
        ends.push((at, Vector::from_array(seen.at)));
    }
    // With no record yet, what this run passes is the base.
    let base = base.unwrap_or(&codes);
    ends.retain(|(at, _)| matches!(base.chars().nth(*at), Some('0' | '-')));
    let apart = ends
        .iter()
        .flat_map(|(_, a)| ends.iter().map(|(_, b)| (*a - *b).length()))
        .fold(0.0, f32::max);
    Ok((codes, judge::units(apart, 1e4)))
}

/// What of the spread of one crossing is worse than its record.
fn worse_spread(base: (&str, i32), fresh: (&str, i32)) -> Option<String> {
    let rates = base.0.chars().zip(fresh.0.chars()).zip(RATES_HZ);
    let lost = rates.into_iter().find(|&((base, fresh), _)| {
        let bits = |c: char| c.to_digit(16).unwrap_or(0);
        base != '?' && base != 'C' && bits(fresh) & !bits(base) != 0
    });
    if let Some((_, hz)) = lost {
        return Some(format!("fails at {hz} Hz: {} -> {}", base.0, fresh.0));
    }
    // Within 1 cm on the base stays within; a larger spread does not grow by 1 mm.
    let limit = if base.1 <= 100 { 100 } else { base.1 + 10 };
    (fresh.1 > limit).then(|| format!("ends apart: {} -> {}", base.1, fresh.1))
}

/// The record of the rates of a row, `name|codes apart|codes apart`, and what is worse.
fn rated(row: &Row) -> Checked<(String, Vec<String>)> {
    let line = recorded(rates::RATES, row);
    let mut fields = line.split('|').skip(1);
    let mut fresh = vec![row.name.clone()];
    let mut failed = Vec::new();
    for crossing in RATED {
        let field = fields.next().and_then(|f| f.split_once(' '));
        let base = field.and_then(|(codes, apart)| Some((codes, apart.parse().ok()?)));
        let (codes, apart) = spread(row, crossing, base.map(|b| b.0))?;
        fresh.push(format!("{codes} {apart}"));
        let worse = match base {
            Some(base) => worse_spread(base, (&codes, apart)),
            None => Some("no record".into()),
        };
        failed.extend(worse.map(|what| format!("{} {:?} {what}", row.name, crossing.hero)));
    }
    Ok((fresh.join("|"), failed))
}

#[test]
fn rates_floor() -> Checked {
    let rows: Vec<Row> = FAMILIES.into_iter().flat_map(rows).collect();
    let mut failed = Vec::new();
    for (line, worse) in on_threads(&rows, rated)? {
        println!("T|{line}");
        failed.extend(worse);
    }
    stands(failed);
    Ok(())
}

#[test]
fn judge_names_the_run() {
    let row = Row {
        name: "step 0.1".into(),
        scene: Scene::Step(0.1),
        limit: 0.35,
    };
    let runs = |codes: &str, depth: i32| -> Vec<(String, Run)> {
        let each = codes.chars().enumerate();
        each.map(|(at, code)| {
            let run = Run {
                code,
                depth,
                ..Run::default()
            };
            (format!("crossing {at}"), run)
        })
        .collect()
    };
    let base = "step 0.1|010?C|0|0";
    // What the base fails may stay, 1 mm deeper passes, and a chance run is not judged.
    assert_eq!(judge(&row, base, &runs("010?C", 10)), Vec::<String>::new());
    assert_eq!(judge(&row, base, &runs("000f0", 0)), Vec::<String>::new());
    let failed = judge(&row, base, &runs("030?C", 0));
    assert_eq!(failed.len(), 1);
    holds(
        failed[0].starts_with("step 0.1 run 1 (crossing 1) fails"),
        &failed,
    );
    let climbed = judge(&row, base, &runs("C10?C", 0));
    holds(climbed.len() == 1 && climbed[0].contains("run 0"), &climbed);
    let deeper = judge(&row, base, &runs("010?C", 11));
    holds(
        deeper.len() == 1 && deeper[0].contains("is deeper: 0 -> 11"),
        &deeper,
    );

    let lost = Row {
        scene: Scene::Off(0.1),
        ..row.clone()
    };
    let base = "step 0.1|100,0,35,0|0|0";
    let walk = |along, y, drop, back| {
        let run = Run {
            code: '0',
            along,
            y,
            drop,
            back,
            ..Run::default()
        };
        judge(&lost, base, &[("off".to_string(), run)])
    };
    assert_eq!(walk(90, 10, 40, 5), Vec::<String>::new());
    for (worse, what) in [
        (walk(89, 0, 35, 0), "ends behind"),
        (walk(100, 11, 35, 0), "ends at a worse height"),
        (walk(100, 0, 41, 0), "drops more"),
        (walk(100, 0, 35, 6), "steps back more"),
    ] {
        holds(worse.len() == 1 && worse[0].contains(what), (what, worse));
    }

    assert_eq!(worse_spread(("0000", 0), ("0000", 100)), None);
    holds(
        worse_spread(("0000", 100), ("0000", 101)).is_some(),
        "over 1 cm",
    );
    assert_eq!(worse_spread(("0000", 200), ("0000", 210)), None);
    holds(worse_spread(("0000", 200), ("0000", 211)).is_some(), "grew");
    holds(worse_spread(("0100", 0), ("0110", 0)).is_some(), "144 Hz");
}

/// The whole matrix, one line a run. Run it in release:
/// `cargo test -p gwen-core --features physics3d --release matrix::whole_matrix -- --ignored --nocapture`.
/// With `MATRIX_BASE` naming the output of the base, every run is also compared with it.
#[test]
#[ignore = "the whole matrix takes minutes: run it by hand, in release"]
fn whole_matrix() -> Checked {
    let mut failed = Vec::new();
    for family in FAMILIES {
        failed.extend(floor_of(family)?);
    }
    failed.extend(whole::run_all()?);
    stands(failed);
    Ok(())
}
