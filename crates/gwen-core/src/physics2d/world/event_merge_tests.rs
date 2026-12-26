use super::*;
use crate::physics2d::components::PhysicsMaterial;
use crate::physics2d::events::MAX_COLLISION_EVENTS;

const DT: f32 = 1.0 / 60.0;

/// Every field of a record: entities, collider ids, flags, the normal as bits.
type Row = (u32, u32, u32, u32, u8, u32, u32);

fn records(world: &PhysicsWorld) -> Vec<Row> {
    let ptr = world.collision_events_ptr();
    (0..world.collision_event_count() as usize)
        .map(|index| {
            // SAFETY: `index` is below the count, so the read stays inside the stored events.
            let e = unsafe { ptr.add(index).read() };
            let [x, y] = e.normal.map(f32::to_bits);
            let (ca, cb) = (e.collider_a_id, e.collider_b_id);
            (e.entity_a, e.entity_b, ca, cb, e.flags, x, y)
        })
        .collect()
}

/// The two colliders of a record, the same for both side orders.
fn pair_of(row: &Row) -> [(u32, u32); 2] {
    let mut pair = [(row.0, row.2), (row.1, row.3)];
    pair.sort_unstable();
    pair
}

/// The rule, read on the whole list: per pair, the first record, and the last one when it is of
/// the other kind.
fn rule(all: &[Row]) -> Vec<Row> {
    let kept = |(index, row): (usize, &Row)| {
        let same = |other: &Row| pair_of(other) == pair_of(row);
        let first = all.iter().position(same)?;
        let last = all.iter().rposition(same)?;
        let other_kind = all[first].4 & 1 != row.4 & 1;
        (index == first || (index == last && other_kind)).then_some(*row)
    };
    all.iter().enumerate().filter_map(kept).collect()
}

/// Two walls, a thin sensor and a fast ball: the scene of #1796 in which a pair starts and ends
/// more than once in a step.
fn scene(preset: QualityPreset) -> Result<PhysicsWorld, Physics2DError> {
    let mut world = PhysicsWorld::new(0.0, 0.0);
    world.set_quality_preset(preset);
    let material = PhysicsMaterial {
        restitution: 1.0,
        ..PhysicsMaterial::default()
    };
    let opts = |collider_id, is_sensor| ColliderOptions {
        collider_id,
        is_sensor,
        material,
        ..ColliderOptions::default()
    };
    for (slot, x, hw, sensor) in [
        (1, -0.5, 0.05, false),
        (2, 0.5, 0.05, false),
        (3, 0.25, 0.02, true),
    ] {
        let body = world.add_rigid_body(slot, x, 0.0, BodyType::Fixed, BodyOptions::default())?;
        world.add_box_collider(body, hw, 5.0, opts(slot, sensor))?;
    }
    let fast = BodyOptions {
        initial_velocity: (220.0, 0.0),
        ..BodyOptions::default()
    };
    let ball = world.add_rigid_body(4, 0.0, 0.0, BodyType::Dynamic, fast)?;
    world.add_ball_collider(ball, 0.1, opts(4, false))?;
    Ok(world)
}

/// One ball per `(entity, collider id)`.
fn balls(owners: &[(u32, u32)]) -> (ColliderSet, Vec<ColliderHandle>) {
    let mut set = ColliderSet::new();
    let handles = owners
        .iter()
        .map(|&(entity, id)| {
            let user_data = pack_collider_user_data(entity, id);
            set.insert(ColliderBuilder::ball(0.5).user_data(user_data).build())
        })
        .collect();
    (set, handles)
}

fn start(a: ColliderHandle, b: ColliderHandle) -> CollisionEvent {
    CollisionEvent::Started(a, b, CollisionEventFlags::empty())
}

fn end(a: ColliderHandle, b: ColliderHandle) -> CollisionEvent {
    CollisionEvent::Stopped(a, b, CollisionEventFlags::empty())
}

fn event(started: bool, a: ColliderHandle, b: ColliderHandle) -> CollisionEvent {
    if started {
        start(a, b)
    } else {
        end(a, b)
    }
}

/// Feeds `events` to the collector of one step, on the world's own buffer.
fn collect(world: &mut PhysicsWorld, set: &ColliderSet, events: &[CollisionEvent]) {
    let bodies = RigidBodySet::new();
    let collector = EventCollector {
        buf: Mutex::new(&mut world.collision_events),
    };
    for &event in events {
        collector.handle_collision_event(&bodies, set, event, None);
    }
}

fn merging() -> PhysicsWorld {
    let mut world = PhysicsWorld::new(0.0, 0.0);
    world.set_event_coalescing(true);
    world
}

/// `(entity_a, started)` of each stored record.
fn kept(world: &PhysicsWorld) -> Vec<(u32, bool)> {
    let short = |row: Row| (row.0, row.4 & 1 == 1);
    records(world).into_iter().map(short).collect()
}

#[test]
fn merged_scene_is_the_rule_applied_to_every_event() -> Result<(), Physics2DError> {
    use QualityPreset::{Esport, High, Low, Medium};
    for preset in [Low, Medium, High, Esport] {
        let mut on = scene(preset)?;
        on.set_event_coalescing(true);
        let mut off = scene(preset)?;
        let mut duplicates = 0;
        for step in 0..6 {
            on.step(DT)?;
            off.step(DT)?;
            let all = records(&off);
            let expected = rule(&all);
            duplicates += all.len() - expected.len();
            assert_eq!(records(&on), expected, "{preset:?}, step {step}");
        }
        assert_ne!(duplicates, 0, "{preset:?}: the scene has no duplicate");
    }
    Ok(())
}

#[test]
fn a_pair_keeps_its_first_and_last_of_the_other_kind() {
    let (set, h) = balls(&[(1, 1), (2, 2), (3, 3), (4, 4)]);
    let (s, e) = (true, false);
    let cases: [(&[bool], &[bool]); 6] = [
        (&[e, s, e], &[e]),
        (&[s, e, s], &[s]),
        (&[s, e, s, e], &[s, e]),
        (&[e, s], &[e, s]),
        (&[s, s], &[s]),
        (&[e, e], &[e]),
    ];
    for (input, expected) in cases {
        let mut world = merging();
        let events: Vec<_> = input.iter().map(|&k| event(k, h[0], h[1])).collect();
        collect(&mut world, &set, &events);
        let expected: Vec<_> = expected.iter().map(|&k| (1, k)).collect();
        assert_eq!(kept(&world), expected, "{input:?}");
    }
    // The second end wins, at its own place: after the other pair.
    let mut world = merging();
    let events = [
        start(h[0], h[1]),
        end(h[0], h[1]),
        start(h[2], h[3]),
        end(h[0], h[1]),
    ];
    collect(&mut world, &set, &events);
    assert_eq!(kept(&world), vec![(1, s), (3, s), (1, e)]);
}

#[test]
fn kept_events_keep_their_order_and_data() {
    let (mut set, h) = balls(&[(1, 11), (2, 12), (3, 13), (4, 14), (5, 15), (6, 16)]);
    let mut world = merging();
    let sensor = CollisionEventFlags::SENSOR;
    let events = [
        start(h[0], h[1]),
        CollisionEvent::Started(h[2], h[3], sensor),
        end(h[1], h[0]),
        start(h[4], h[5]),
        start(h[1], h[0]),
        CollisionEvent::Stopped(h[3], h[2], sensor),
    ];
    collect(&mut world, &set, &events);
    let gone = set.remove(
        h[4],
        &mut IslandManager::new(),
        &mut RigidBodySet::new(),
        &mut SoftBodySet::new(),
        false,
    );
    let data = gone.map_or(0, |collider| collider.user_data);
    world.collision_events.removed.insert(h[4], data);
    collect(&mut world, &set, &[end(h[5], h[4]), end(h[0], h[1])]);
    let short: Vec<_> = records(&world)
        .into_iter()
        .map(|r| (r.0, r.1, r.2, r.3, r.4))
        .collect();
    assert_eq!(
        short,
        vec![
            (1, 2, 11, 12, 1),
            (3, 4, 13, 14, 9),
            (5, 6, 15, 16, 1),
            (4, 3, 14, 13, 8),
            (6, 5, 16, 15, 4),
            (1, 2, 11, 12, 0),
        ]
    );
}

#[test]
fn collider_pairs_are_merged_apart() {
    // Two colliders of entity 1 against one of entity 2.
    let (mut set, h) = balls(&[(1, 7), (1, 9), (2, 8)]);
    let (a, other, b) = (h[0], h[1], h[2]);
    let ids = |world: &PhysicsWorld| -> Vec<(u32, u8)> {
        records(world).into_iter().map(|r| (r.2, r.4)).collect()
    };
    let mut world = merging();
    let events = [
        start(a, b),
        start(other, b),
        end(a, b),
        end(other, b),
        start(a, b),
    ];
    collect(&mut world, &set, &events);
    assert_eq!(ids(&world), vec![(7, 1), (9, 1), (9, 0)]);

    // A removed collider, then its successor with the same entity and id: another collider.
    let mut world = merging();
    collect(&mut world, &set, &[start(a, b)]);
    let gone = set.remove(
        a,
        &mut IslandManager::new(),
        &mut RigidBodySet::new(),
        &mut SoftBodySet::new(),
        false,
    );
    let data = gone.map_or(0, |collider| collider.user_data);
    world.collision_events.removed.insert(a, data);
    let next = set.insert(ColliderBuilder::ball(0.5).user_data(data).build());
    assert_ne!(next, a);
    collect(&mut world, &set, &[end(a, b), start(next, b)]);
    assert_eq!(ids(&world), vec![(7, 1), (7, 2), (7, 1)]);
}

/// Pairs `0..n`: ball `i` of entity `i` against one common ball.
struct Pairs {
    set: ColliderSet,
    handles: Vec<ColliderHandle>,
}

impl Pairs {
    fn new(n: u32) -> Self {
        let owners: Vec<_> = (0..=n).map(|entity| (entity, 0)).collect();
        let (set, handles) = balls(&owners);
        Self { set, handles }
    }

    fn feed(&self, world: &mut PhysicsWorld, events: &[(u32, bool)]) {
        let common = self.handles[self.handles.len() - 1];
        let events: Vec<_> = events
            .iter()
            .map(|&(pair, k)| event(k, self.handles[pair as usize], common))
            .collect();
        collect(world, &self.set, &events);
    }
}

fn starts(pairs: std::ops::Range<u32>) -> Vec<(u32, bool)> {
    pairs.map(|pair| (pair, true)).collect()
}

#[test]
fn merged_events_take_no_place_at_the_cap() {
    const CAP: u32 = MAX_COLLISION_EVENTS as u32;
    let pairs = Pairs::new(CAP + 1);
    let (s, e) = (true, false);
    for n in [CAP - 1, CAP, CAP + 1] {
        for merge in [false, true] {
            let mut world = merging();
            if merge {
                pairs.feed(&mut world, &[(0, s), (0, e), (0, s)]);
            } else {
                pairs.feed(&mut world, &[(0, s)]);
            }
            pairs.feed(&mut world, &starts(1..n));
            assert_eq!(kept(&world), starts(0..n.min(CAP)), "{n}, {merge}");
            assert_eq!(world.take_dropped_events(), n.saturating_sub(CAP));
            // A merged event needs no place, so a full buffer does not refuse it.
            pairs.feed(&mut world, &[(0, s)]);
            assert_eq!(world.take_dropped_events(), 0, "{n}, {merge}");
        }
    }

    // A place freed in the middle takes the next event.
    let mut world = merging();
    pairs.feed(&mut world, &[(0, s), (0, e)]);
    pairs.feed(&mut world, &starts(1..CAP - 1));
    assert_eq!(world.collision_event_count(), CAP);
    pairs.feed(&mut world, &[(0, s), (CAP - 1, s)]);
    assert_eq!(kept(&world), starts(0..CAP));
    assert_eq!(world.take_dropped_events(), 0);

    // Two pairs with a second kept, in a full buffer, replaced far more times than it has places,
    // in one step: one collector, so its holes pile up until the merge closes them.
    let mut world = merging();
    pairs.feed(&mut world, &[(0, s), (0, e), (1, s), (1, e)]);
    pairs.feed(&mut world, &starts(2..CAP - 2));
    pairs.feed(&mut world, &[(0, e), (1, e)].repeat(3000));
    let mut expected = starts(0..CAP - 2);
    expected.extend([(0, e), (1, e)]);
    assert_eq!(kept(&world), expected);
    pairs.feed(&mut world, &[(1, e), (0, e), (0, s)]);
    expected = starts(0..CAP - 2);
    expected.push((1, e));
    assert_eq!(kept(&world), expected);
    assert_eq!(world.take_dropped_events(), 0);

    // A pair whose first event was refused starts over.
    let mut world = merging();
    pairs.feed(&mut world, &[(0, s), (0, e), (1, s), (1, e)]);
    pairs.feed(&mut world, &starts(2..CAP - 2));
    pairs.feed(&mut world, &[(CAP, s), (2, e)]);
    assert_eq!(world.take_dropped_events(), 2);
    pairs.feed(&mut world, &[(0, s), (1, s), (CAP, e), (CAP, s)]);
    let mut expected = starts(0..CAP - 2);
    expected.extend([(CAP, e), (CAP, s)]);
    assert_eq!(kept(&world), expected);
    assert_eq!(world.take_dropped_events(), 0);
}

#[test]
fn the_merged_word_is_read_once_and_survives_clear() -> Result<(), Physics2DError> {
    let (set, h) = balls(&[(1, 1), (2, 2)]);
    let (started, ended) = (start(h[0], h[1]), end(h[0], h[1]));
    let mut world = merging();
    assert_eq!(world.take_events_merged(), false);
    collect(&mut world, &set, &[started, ended]);
    assert_eq!(world.take_events_merged(), false);
    collect(&mut world, &set, &[started]);
    assert_eq!(world.take_events_merged(), true, "a dropped event");
    assert_eq!(world.take_events_merged(), false);

    world.collision_events.clear();
    collect(&mut world, &set, &[started, ended, ended]);
    assert_eq!(world.take_events_merged(), true, "a replaced event");

    collect(&mut world, &set, &[started]);
    world.collision_events.clear();
    world.step(DT)?;
    assert_eq!(world.take_events_merged(), true);
    assert_eq!(world.take_events_merged(), false);
    Ok(())
}

#[test]
fn each_world_and_each_step_merge_on_their_own() -> Result<(), Physics2DError> {
    let (set, h) = balls(&[(1, 1), (2, 2)]);
    let (started, ended) = (start(h[0], h[1]), end(h[0], h[1]));
    let three = [started, ended, started];
    let mut on = merging();
    let mut off = PhysicsWorld::new(0.0, 0.0);
    off.set_event_coalescing(false);
    collect(&mut on, &set, &three);
    collect(&mut off, &set, &three);
    assert_eq!(on.collision_event_count(), 1);
    assert_eq!(off.collision_event_count(), 3);
    assert_eq!(off.take_events_merged(), false);

    // The next step starts from an empty table: this start is a first event again.
    on.step(DT)?;
    collect(&mut on, &set, &[started, ended]);
    assert_eq!(kept(&on), vec![(1, true), (1, false)]);

    for (value, stored) in [(false, 3), (true, 1)] {
        on.set_event_coalescing(value);
        on.step(DT)?;
        collect(&mut on, &set, &three);
        assert_eq!(on.collision_event_count(), stored, "value {value}");
    }
    Ok(())
}

#[test]
fn every_alternating_sequence_up_to_six_keeps_the_state() {
    // Pair 0 carries the sequence; another pair's start between two of its events shows places.
    let pairs = Pairs::new(7);
    for len in 1..=6_u32 {
        for first in [true, false] {
            let mut input = Vec::new();
            for index in 0..len {
                input.push((0, first ^ (index % 2 == 1)));
                input.push((index + 1, true));
            }
            let mut off = PhysicsWorld::new(0.0, 0.0);
            pairs.feed(&mut off, &input);
            let mut on = merging();
            pairs.feed(&mut on, &input);
            assert_eq!(records(&on), rule(&records(&off)), "{len}, {first}");
            let last = kept(&on).into_iter().rfind(|&(pair, _)| pair == 0);
            assert_eq!(last, Some((0, first ^ (len % 2 == 0))), "{len}, {first}");
        }
    }
}
