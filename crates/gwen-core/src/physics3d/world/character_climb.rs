//! How a walking character gets up a step: what Rapier does, and what it leaves undone for a round
//! one.

use super::super::character_comers::move_cast;
use super::super::character_ground::{length, step_ahead};
use super::super::*;
use rapier3d::control::CharacterCollision;

/// In metres. A character that moves less than this in a frame, and is blocked at a step, climbs it
/// as high as a walk of this length can.
const CLIMB_LEG: f32 = 0.025;
/// In metres. Rapier casts no move of this length or less.
pub(super) const STILL: f32 = 1.0e-5;
/// In metres. Ground ahead that is higher than this is a step to climb.
pub(super) const LEAST_RISE: f32 = 0.01;
/// In metres. The same, for a climb that has begun.
const LAST_RISE: f32 = 2.0e-4;

/// A ball, a capsule, or a compound of those.
fn is_round(shape: &dyn Shape) -> bool {
    match shape.as_compound() {
        Some(parts) => parts.shapes().iter().all(|(_, part)| is_round(&**part)),
        None => shape.as_ball().is_some() || shape.as_capsule().is_some(),
    }
}

/// One frame of a walk that may meet a step.
pub(super) struct Walk<'a> {
    /// What the casts of the walk see.
    pub(super) queries: &'a QueryPipeline<'a>,
    pub(super) cc: &'a KinematicCharacterController,
    /// `cc` without its auto-step and its snap: for the casts that only move the character.
    pub(super) bare: &'a KinematicCharacterController,
    /// The shape of the character, and the time of the frame.
    pub(super) sweep: (&'a dyn Shape, f32),
    /// Where the frame starts.
    pub(super) position: &'a Pose,
    /// Where the walk starts: `position`, and what a platform added.
    pub(super) from: &'a Pose,
    /// The walk asked, without its fall.
    pub(super) level: Vector,
    /// Seconds left of a climb that rose a moment ago.
    pub(super) grace: f32,
}

impl Walk<'_> {
    /// Walks at the step just ahead, if there is one to climb. `footed`: the character stands, or
    /// climbed a moment ago. `own_move` is the move of the character from `from`, and what it met.
    ///
    /// Returns the move from `position`, what it met, and whether it rose. `None` when there is no
    /// climb to try.
    pub(super) fn climb(
        &self,
        all: &QueryPipeline,
        footed: bool,
        vy: f32,
        own_move: &impl Fn([Option<Vector>; 2]) -> (Vector, Vec<CharacterCollision>),
    ) -> Option<(Vector, Vec<CharacterCollision>, bool)> {
        // What a climb does more than Rapier is for a round character only: a box stands on its
        // flat bottom, and holds on nothing by its side.
        let round = is_round(self.sweep.0);
        let falls_or_walks = if round { vy <= 0.0 } else { vy < 0.0 };
        // A round character still climbs the last of a step it has begun: left short of the top,
        // it would slide back down the edge.
        let least = if round && self.grace > 0.0 {
            LAST_RISE
        } else {
            LEAST_RISE
        };
        let ahead = footed
            && falls_or_walks
            && step_ahead(all, self.cc, self.sweep.0, self.position, self.level, least);
        if !ahead {
            return None;
        }
        let (mut moved, hits) = own_move([Some(self.level), None]);
        let climbed = round
            .then(|| self.height_to_try(moved, &hits, own_move))
            .flatten()
            .filter(|rise| *rise > 2.0 * self.cc.normal_nudge_factor)
            .and_then(|rise| self.lift(rise));
        let lifted = climbed.is_some();
        if let Some(climbed) = climbed {
            moved = self.from.translation - self.position.translation + climbed;
        }
        let rose = lifted || self.rose(moved, &hits, round);
        Some((moved, hits, rose))
    }

    /// How high to lift a round character that Rapier left at a step, after it moved by `moved`.
    /// It then follows the edge: up, along and back down. `None` where Rapier did all there is.
    fn height_to_try(
        &self,
        moved: Vector,
        hits: &[CharacterCollision],
        own_move: &impl Fn([Option<Vector>; 2]) -> (Vector, Vec<CharacterCollision>),
    ) -> Option<f32> {
        let (cc, level) = (self.cc, self.level);
        let nudge = 2.0 * cc.normal_nudge_factor;
        let steep = cc.max_slope_climb_angle.cos();
        let face = |c: &CharacterCollision| (0.0..steep).contains(&c.hit.normal1.y);
        if level.length() <= STILL || !(self.grace > 0.0 || hits.iter().any(face)) {
            return None;
        }
        let blocked = moved.y <= nudge && moved.dot(level) <= 0.9 * level.length_squared();
        let slow = level.length() < CLIMB_LEG;
        // A step up that slid back off the edge: the whole step.
        let back = moved.dot(level) <= 0.0;
        if !slow && back && moved.y > nudge {
            let full = |a: CharacterAutostep| length(a.max_height) + length(cc.offset);
            return Some(cc.autostep.map_or(0.0, full));
        }
        if !blocked {
            return None;
        }
        // Under a ceiling which leaves less than a whole step: all that it leaves.
        if let Some(room) = self.room_under_a_ceiling() {
            return Some(room);
        }
        // At a walk too slow for the auto-step, a longer leg says how high it can climb here.
        slow.then(|| {
            let (longer, _) = own_move([Some(level.normalize() * CLIMB_LEG), None]);
            longer.y - (self.from.translation.y - self.position.translation.y)
        })
    }

    /// The height a ceiling leaves over the character, when the step passes under the character at
    /// that height: no steep face is then just ahead.
    fn room_under_a_ceiling(&self) -> Option<f32> {
        let cc = self.cc;
        let hull = self.sweep.0;
        let at = self.start();
        let above = ShapeCastOptions {
            target_distance: length(cc.offset),
            stop_at_penetration: false,
            max_time_of_impact: cc
                .autostep
                .map_or(0.0, |a| length(a.max_height) + length(cc.offset)),
            compute_impact_geometry_on_penetration: true,
        };
        let (_, up) = self.queries.cast_shape(&at, Vector::Y, hull, above)?;
        if up.normal1.y >= 0.0 {
            return None;
        }
        let mut raised = at;
        raised.translation.y += up.time_of_impact;
        let half = hull.compute_local_aabb().half_extents();
        let ahead = ShapeCastOptions {
            max_time_of_impact: half.x.max(half.z),
            ..above
        };
        let along = self.level.normalize();
        let hit = self.queries.cast_shape(&raised, along, hull, ahead);
        hit.is_none_or(|(_, hit)| hit.normal1.y >= cc.max_slope_climb_angle.cos())
            .then_some(up.time_of_impact)
    }

    /// Where the walk starts, as a pose.
    fn start(&self) -> Pose {
        let mut at = *self.position;
        at.translation += self.from.translation - self.position.translation;
        at
    }

    /// Up by `rise`, along, and back down on what is under. Returns the move from where the walk
    /// starts.
    fn lift(&self, rise: f32) -> Option<Vector> {
        let at = self.start();
        // Both are cast: a wall beside the step still stops the character.
        let mut end = at;
        for leg in [Vector::Y * rise, self.level] {
            let cast = (&end, leg);
            end.translation += move_cast(self.bare, self.queries, self.sweep, cast, &mut |_| {});
        }
        set_down(self.queries, self.cc, self.sweep.0, &at, end)
    }

    /// Says whether a move of `moved` that met `hits` climbed.
    fn rose(&self, moved: Vector, hits: &[CharacterCollision], round: bool) -> bool {
        let (cc, level) = (self.cc, self.level);
        // A cast may stop a whole nudge short of a slope: a slow round character then rises by
        // less than the two nudges, though it walks up.
        let along = |c: &CharacterCollision| {
            let n = c.hit.normal1;
            n.y >= cc.max_slope_climb_angle.cos()
                && cc.normal_nudge_factor * n.y - level.dot(n) * n.y > 2.0 * cc.normal_nudge_factor
        };
        // Above the skin nudge of a cast: a slow climb rises very little at each move.
        moved.y > 2.0 * cc.normal_nudge_factor
            || round && hits.iter().any(along)
            // Still on the edge it follows, however little it rises near the top.
            || round
                && self.grace > 0.0
                && moved.y >= 0.0
                && moved.dot(level) > 0.0
                && hits.iter().any(|c| (0.0..0.9999).contains(&c.hit.normal1.y))
    }
}

/// Where a climb that took `shape` from `pose` up and along to `end` leaves it: back down on what
/// is under it, so it keeps only the height that the move along needs. Returns the move from
/// `pose`. `None` when that is no higher, or when a fall would slide the character off what holds
/// it.
fn set_down(
    queries: &QueryPipeline,
    cc: &KinematicCharacterController,
    shape: &dyn Shape,
    pose: &Pose,
    mut end: Pose,
) -> Option<Vector> {
    let up = end.translation.y - pose.translation.y;
    let options = ShapeCastOptions {
        target_distance: length(cc.offset),
        stop_at_penetration: false,
        max_time_of_impact: up.max(0.0),
        compute_impact_geometry_on_penetration: true,
    };
    let (_, under) = queries.cast_shape(&end, -Vector::Y, shape, options)?;
    end.translation.y -= under.time_of_impact;
    // A face too steep to stand on holds a round shape by its side, which then follows the edge
    // up. Under a flat bottom it holds nothing: a box lifted so would fall back the next frame.
    let bottom = shape.compute_local_aabb().mins.y;
    let held = under.normal1.y >= cc.max_slope_climb_angle.cos()
        || under.witness2.y > bottom + length(cc.offset);
    let moved = end.translation - pose.translation;
    (moved.y > 0.0 && held).then_some(moved)
}
