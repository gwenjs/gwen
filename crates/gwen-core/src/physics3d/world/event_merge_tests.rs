#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::unreachable,
    clippy::todo,
    clippy::unimplemented,
    clippy::bool_assert_comparison,
    reason = "test-only code"
)]
use super::*;
use crate::physics3d::events::MAX_COLLISION_EVENTS_3D;

const DT: f32 = 1.0 / 60.0;

/// Every field of a record: entities, collider ids, flags, the normal as bits.
type Row = (u32, u32, u32, u32, u32, [u32; 3]);

fn row(e: PhysicsCollisionEvent3D) -> Row {
    let normal = e.normal.map(f32::to_bits);
    let (ca, cb) = (e.collider_a_id, e.collider_b_id);
    (e.entity_a, e.entity_b, ca, cb, e.flags, normal)
}

fn records(world: &PhysicsWorld3D) -> Vec<Row> {
    let buf = &world.collision_events;
    (0..buf.len()).map(|index| row(buf.get(index))).collect()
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

/// Entity, position, half width and sensor of the two walls and the thin sensor.
const PLATES: [(u32, f32, f32, bool); 3] = [
    (1, -0.5, 0.05, false),
    (2, 0.5, 0.05, false),
    (3, 0.25, 0.02, true),
];

/// Two walls, a thin sensor and a ball at `speed`. At 220 it is the scene of #1796, in which a
/// pair starts and ends more than once in a step. The collider id of each is its entity.
fn scene(preset: u8, speed: f32) -> Result<PhysicsWorld3D, Physics3DError> {
    let mut world = PhysicsWorld3D::new(0.0, 0.0, 0.0);
    world.set_quality(preset);
    let all = u32::MAX;
    for (slot, x, hw, sensor) in PLATES {
        assert_eq!(world.add_body(slot, x, 0.0, 0.0, 0, 1.0, 0.0, 0.0), true);
        world.add_box_collider(
            slot, hw, 5.0, 5.0, 0.0, 0.0, 0.0, sensor, 0.5, 1.0, all, all, slot,
        )?;
    }
    assert_eq!(world.add_body(4, 0.0, 0.0, 0.0, 1, 1.0, 0.0, 0.0), true);
    world.add_sphere_collider(4, 0.1, 0.0, 0.0, 0.0, false, 0.5, 1.0, all, all, 4)?;
    assert_eq!(world.set_linear_velocity(4, speed, 0.0, 0.0), true);
    Ok(world)
}

/// One ball per `(entity, collider id)`.
fn balls(owners: &[(u32, u32)]) -> (ColliderSet, Vec<ColliderHandle>) {
    let mut set = ColliderSet::new();
    let handles = owners
        .iter()
        .map(|&(entity, id)| {
            let user_data = pack_user_data(entity, id);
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
fn collect(buf: &mut CollisionEventBuffer3D, set: &ColliderSet, events: &[CollisionEvent]) {
    let bodies = RigidBodySet::new();
    let collector = EventCollector3D {
        buf: Mutex::new(buf),
    };
    for &event in events {
        collector.handle_collision_event(&bodies, set, event, None);
    }
}

/// Removes a ball as `remove_collider` does, and gives its user data.
fn remove(world: &mut PhysicsWorld3D, set: &mut ColliderSet, handle: ColliderHandle) -> u128 {
    world.collision_events.remember_removed(set, handle);
    let gone = set.remove(
        handle,
        &mut IslandManager::new(),
        &mut RigidBodySet::new(),
        &mut SoftBodySet::new(),
        false,
    );
    gone.map_or(0, |collider| collider.user_data)
}

fn silent() -> PhysicsWorld3D {
    PhysicsWorld3D::new(0.0, 0.0, 0.0)
}

fn merging() -> PhysicsWorld3D {
    let mut world = silent();
    world.set_event_coalescing(true);
    world
}

/// `(entity_a, started)` of each stored record.
fn kept(world: &PhysicsWorld3D) -> Vec<(u32, bool)> {
    let short = |row: Row| (row.0, row.4 & 1 == 1);
    records(world).into_iter().map(short).collect()
}

#[test]
fn merged_scene_is_the_rule_applied_to_every_event() -> Result<(), Physics3DError> {
    for preset in 0..4 {
        let mut on = scene(preset, 220.0)?;
        on.set_event_coalescing(true);
        let mut off = scene(preset, 220.0)?;
        let mut duplicates = 0;
        for step in 0..6 {
            on.step(DT)?;
            off.step(DT)?;
            let all = records(&off);
            let expected = rule(&all);
            duplicates += all.len() - expected.len();
            assert_eq!(records(&on), expected, "preset {preset}, step {step}");
        }
        assert_ne!(duplicates, 0, "preset {preset}: the scene has no duplicate");
    }

    // A slow ball has no duplicate: same events, same order, same normals.
    let mut on = scene(1, 3.0)?;
    on.set_event_coalescing(true);
    let mut off = scene(1, 3.0)?;
    let mut stored = 0;
    for step in 0..60 {
        on.step(DT)?;
        off.step(DT)?;
        let all = records(&off);
        stored += all.len();
        assert_eq!(rule(&all), all, "slow ball, step {step}");
        assert_eq!(records(&on), all, "slow ball, step {step}");
    }
    assert_ne!(stored, 0, "the slow ball touches nothing");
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
        collect(&mut world.collision_events, &set, &events);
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
    collect(&mut world.collision_events, &set, &events);
    assert_eq!(kept(&world), vec![(1, s), (3, s), (1, e)]);

    // Every alternating run of 1 to 6 keeps the last kind.
    for len in 1..=6_u32 {
        for first in [s, e] {
            let events: Vec<_> = (0..len)
                .map(|index| event(first ^ (index % 2 == 1), h[0], h[1]))
                .collect();
            let mut world = merging();
            collect(&mut world.collision_events, &set, &events);
            let mut expected = vec![(1, first)];
            if len > 1 && len % 2 == 0 {
                expected.push((1, !first));
            }
            assert_eq!(kept(&world), expected, "{len}, {first}");
        }
    }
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
    collect(&mut world.collision_events, &set, &events);
    remove(&mut world, &mut set, h[4]);
    let events = [end(h[5], h[4]), end(h[0], h[1])];
    collect(&mut world.collision_events, &set, &events);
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
    let ids = |world: &PhysicsWorld3D| -> Vec<(u32, u32)> {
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
    collect(&mut world.collision_events, &set, &events);
    assert_eq!(ids(&world), vec![(7, 1), (9, 1), (9, 0)]);

    // A removed collider, then its successor with the same entity and id: another collider.
    let mut world = merging();
    collect(&mut world.collision_events, &set, &[start(a, b)]);
    let data = remove(&mut world, &mut set, a);
    let next = set.insert(ColliderBuilder::ball(0.5).user_data(data).build());
    assert_ne!(next, a);
    let events = [end(a, b), start(next, b)];
    collect(&mut world.collision_events, &set, &events);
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

    fn feed(&self, world: &mut PhysicsWorld3D, events: &[(u32, bool)]) {
        let common = self.handles[self.handles.len() - 1];
        let events: Vec<_> = events
            .iter()
            .map(|&(pair, k)| event(k, self.handles[pair as usize], common))
            .collect();
        collect(&mut world.collision_events, &self.set, &events);
    }
}

fn starts(pairs: std::ops::Range<u32>) -> Vec<(u32, bool)> {
    pairs.map(|pair| (pair, true)).collect()
}

/// The refused count, then back to zero.
fn take_dropped(world: &mut PhysicsWorld3D) -> u32 {
    std::mem::take(&mut world.collision_events.dropped)
}

#[test]
fn merged_events_take_no_place_at_the_cap() {
    const CAP: u32 = MAX_COLLISION_EVENTS_3D as u32;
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
            assert_eq!(take_dropped(&mut world), n.saturating_sub(CAP));
            // A merged event needs no place, so a full buffer does not refuse it.
            pairs.feed(&mut world, &[(0, s)]);
            assert_eq!(take_dropped(&mut world), 0, "{n}, {merge}");
        }
    }

    // A place freed in the middle takes the next event.
    let mut world = merging();
    pairs.feed(&mut world, &[(0, s), (0, e)]);
    pairs.feed(&mut world, &starts(1..CAP - 1));
    assert_eq!(world.get_collision_event_count(), CAP);
    pairs.feed(&mut world, &[(0, s), (CAP - 1, s)]);
    assert_eq!(kept(&world), starts(0..CAP));
    assert_eq!(take_dropped(&mut world), 0);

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
    assert_eq!(take_dropped(&mut world), 0);

    // A pair whose first event was refused starts over.
    let mut world = merging();
    pairs.feed(&mut world, &[(0, s), (0, e), (1, s), (1, e)]);
    pairs.feed(&mut world, &starts(2..CAP - 2));
    pairs.feed(&mut world, &[(CAP, s), (2, e)]);
    assert_eq!(take_dropped(&mut world), 2);
    pairs.feed(&mut world, &[(0, s), (1, s), (CAP, e), (CAP, s)]);
    let mut expected = starts(0..CAP - 2);
    expected.extend([(CAP, e), (CAP, s)]);
    assert_eq!(kept(&world), expected);
    assert_eq!(take_dropped(&mut world), 0);
}

#[test]
fn each_world_and_each_step_merge_on_their_own() -> Result<(), Physics3DError> {
    let (set, h) = balls(&[(1, 1), (2, 2)]);
    let (started, ended) = (start(h[0], h[1]), end(h[0], h[1]));
    let three = [started, ended, started];
    let mut on = merging();
    let mut off = silent();
    off.set_event_coalescing(false);
    collect(&mut on.collision_events, &set, &three);
    collect(&mut off.collision_events, &set, &three);
    assert_eq!(on.get_collision_event_count(), 1);
    assert_eq!(off.get_collision_event_count(), 3);

    // The next step starts from an empty table: this start is a first event again.
    on.step(DT)?;
    collect(&mut on.collision_events, &set, &[started, ended]);
    assert_eq!(kept(&on), vec![(1, true), (1, false)]);

    // So does a consume.
    on.consume_events();
    collect(&mut on.collision_events, &set, &[started, ended]);
    assert_eq!(kept(&on), vec![(1, true), (1, false)]);

    for (value, stored) in [(false, 3), (true, 1)] {
        on.set_event_coalescing(value);
        on.step(DT)?;
        collect(&mut on.collision_events, &set, &three);
        assert_eq!(on.get_collision_event_count(), stored, "value {value}");
    }
    Ok(())
}

/// The sensor and the ball of the scene.
fn sensor_states(world: &PhysicsWorld3D) -> [u64; 2] {
    [world.get_sensor_state(3, 3), world.get_sensor_state(4, 4)]
}

#[test]
fn sensor_states_are_the_same_with_the_merge_on() -> Result<(), Physics3DError> {
    for preset in 0..4 {
        let mut on = scene(preset, 220.0)?;
        on.set_event_coalescing(true);
        let mut off = scene(preset, 220.0)?;
        let (mut with, mut without) = (0, 0);
        for step in 0..6 {
            on.step(DT)?;
            off.step(DT)?;
            assert_eq!(
                sensor_states(&on),
                sensor_states(&off),
                "preset {preset}, step {step}"
            );
            with += on.get_collision_event_count();
            without += off.get_collision_event_count();
        }
        assert_eq!(with < without, true, "preset {preset}: {with} of {without}");
    }

    // The scene only repeats an end. A sensor pair that starts first, and the count it leaves.
    let (s, e) = (true, false);
    let cases: [(&[bool], u64); 3] = [(&[s, e], 0), (&[s, e, s, e], 0), (&[s, e, s], 1 | 1 << 32)];
    for (input, state) in cases {
        for merge in [false, true] {
            let mut world = scene(1, 0.0)?;
            world.set_event_coalescing(merge);
            let (a, b) = (
                world.collider_handles[&(3, 3)],
                world.collider_handles[&(4, 4)],
            );
            let flags = CollisionEventFlags::SENSOR;
            let events: Vec<_> = input
                .iter()
                .map(|&started| {
                    if started {
                        CollisionEvent::Started(a, b, flags)
                    } else {
                        CollisionEvent::Stopped(a, b, flags)
                    }
                })
                .collect();
            collect(&mut world.collision_events, &world.collider_set, &events);
            world.update_sensor_states_from_events();
            assert_eq!(sensor_states(&world), [state, 0], "{input:?}, {merge}");
        }
    }
    Ok(())
}
