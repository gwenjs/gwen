//! The nearest points of a segment and a triangle, in `f64`. It knows no world.
//!
//! A triangle has two sides: the side of the middle of the segment is the one it is on.

use rapier3d::parry::glamx::DVec3;

/// A triangle whose height is no more than this part of its longest side has no area.
const FLAT: f64 = 1.0e-6;
/// In metres. Ends whose heights over a face differ by no more are level.
const LEVEL: f64 = 1.0e-5;

/// Where a segment is closest to a solid.
pub(super) struct Near {
    /// From the segment to the solid; negative: the depth to get out.
    pub(super) dist: f64,
    /// Out of the solid, unit.
    pub(super) normal: DVec3,
    /// On the segment.
    pub(super) on_segment: DVec3,
    /// On the solid.
    pub(super) on_solid: DVec3,
}

/// A triangle with an area.
pub(super) struct Face {
    corners: [DVec3; 3],
    /// Unit, by the order of the corners.
    normal: DVec3,
}

impl Face {
    /// The triangle of `corners`, when it has an area.
    pub(super) fn new(corners: [DVec3; 3]) -> Option<Self> {
        let [a, b, c] = corners;
        let cross = (b - a).cross(c - a);
        let sides = [b - a, c - b, a - c].map(DVec3::length_squared);
        let longest = sides.into_iter().fold(0.0, f64::max);
        (cross.length() > FLAT * longest).then(|| Self {
            corners,
            normal: cross.normalize(),
        })
    }

    /// The segment from `a` over `d` against the triangle.
    pub(super) fn nearest(&self, a: DVec3, d: DVec3) -> Near {
        let [first, ..] = self.corners;
        let below = (a + d * 0.5 - first).dot(self.normal) < 0.0;
        let normal = if below { -self.normal } else { self.normal };
        let (start, end) = ((a - first).dot(normal), (a + d - first).dot(normal));
        let height = |s: f64| start + (end - start) * s;
        // Over the face: the point at `s` of the segment, `dist` away along the normal.
        let face = |s: f64, dist: f64| Near {
            dist,
            normal,
            on_segment: a + d * s,
            on_solid: a + d * s - normal * height(s),
        };
        if (end - start).abs() <= LEVEL {
            // As near all along: the middle of what is over the face, move after move.
            if let Some((from, to)) = self.over(a, d) {
                return face(0.5 * (from + to), height(from).min(height(to)));
            }
        } else if start.min(end) <= 0.0 {
            // It goes through the plane: inside the triangle, the way out is along the normal.
            let through = (start / (start - end)).clamp(0.0, 1.0);
            if self.over(a + d * through, DVec3::ZERO).is_some() {
                let deepest = if start < end { 0.0 } else { 1.0 };
                return face(deepest, start.min(end));
            }
        }
        self.by_the_sides(a, d, normal)
    }

    fn sides(&self) -> [(DVec3, DVec3); 3] {
        let [a, b, c] = self.corners;
        [(a, b), (b, c), (c, a)]
    }

    /// The part of the segment from `a` over `d`, from 0 to 1, that is over the face.
    fn over(&self, a: DVec3, d: DVec3) -> Option<(f64, f64)> {
        let (mut from, mut to) = (0.0_f64, 1.0_f64);
        for (p, q) in self.sides() {
            // Into the triangle, in its plane.
            let inward = self.normal.cross(q - p);
            let (at, slope) = ((a - p).dot(inward), d.dot(inward));
            if slope > 0.0 {
                from = from.max(-at / slope);
            } else if slope < 0.0 {
                to = to.min(-at / slope);
            } else if at < 0.0 {
                return None;
            }
        }
        (from <= to).then_some((from, to))
    }

    /// The nearest of the ends of the segment and of the sides of the triangle. `normal` is the way
    /// out where they touch.
    fn by_the_sides(&self, a: DVec3, d: DVec3, normal: DVec3) -> Near {
        let ends = [a, a + d].map(|end| (end, self.point(end)));
        let sides = self.sides().map(|(p, q)| between((a, d), (p, q - p)));
        let mut best = Near {
            dist: f64::MAX,
            normal,
            on_segment: a,
            on_solid: a,
        };
        for (on_segment, on_solid) in ends.into_iter().chain(sides) {
            let away = on_segment - on_solid;
            let dist = away.length();
            if dist < best.dist {
                best = Near {
                    dist,
                    normal: if dist > 1.0e-9 { away / dist } else { normal },
                    on_segment,
                    on_solid,
                };
            }
        }
        best
    }

    /// The point of the triangle nearest to `p`, as in Ericson, Real-Time Collision Detection 5.1.5.
    fn point(&self, p: DVec3) -> DVec3 {
        let [a, b, c] = self.corners;
        let (ab, ac, ap) = (b - a, c - a, p - a);
        let (d1, d2) = (ab.dot(ap), ac.dot(ap));
        if d1 <= 0.0 && d2 <= 0.0 {
            return a;
        }
        let bp = p - b;
        let (d3, d4) = (ab.dot(bp), ac.dot(bp));
        if d3 >= 0.0 && d4 <= d3 {
            return b;
        }
        let vc = d1 * d4 - d3 * d2;
        if vc <= 0.0 && d1 >= 0.0 && d3 <= 0.0 {
            return a + ab * (d1 / (d1 - d3));
        }
        let cp = p - c;
        let (d5, d6) = (ab.dot(cp), ac.dot(cp));
        if d6 >= 0.0 && d5 <= d6 {
            return c;
        }
        let vb = d5 * d2 - d1 * d6;
        if vb <= 0.0 && d2 >= 0.0 && d6 <= 0.0 {
            return a + ac * (d2 / (d2 - d6));
        }
        let va = d3 * d6 - d5 * d4;
        if va <= 0.0 && d4 >= d3 && d5 >= d6 {
            return b + (c - b) * ((d4 - d3) / ((d4 - d3) + (d5 - d6)));
        }
        let sum = va + vb + vc;
        a + ab * (vb / sum) + ac * (vc / sum)
    }
}

/// The nearest points of the segment from `p` over `d` and of the one from `q` over `e`, which has
/// a length.
fn between((p, d): (DVec3, DVec3), (q, e): (DVec3, DVec3)) -> (DVec3, DVec3) {
    let r = p - q;
    let (dd, ee, er) = (d.length_squared(), e.length_squared(), e.dot(r));
    if dd <= 1.0e-18 {
        return (p, q + e * (er / ee).clamp(0.0, 1.0));
    }
    let (de, dr) = (d.dot(e), d.dot(r));
    let spread = dd * ee - de * de;
    // Side by side: from the middle of the first.
    let mut s = if spread > 1.0e-12 * dd * ee {
        ((de * er - dr * ee) / spread).clamp(0.0, 1.0)
    } else {
        0.5
    };
    let mut t = (de * s + er) / ee;
    if !(0.0..=1.0).contains(&t) {
        t = t.clamp(0.0, 1.0);
        s = ((de * t - dr) / dd).clamp(0.0, 1.0);
    }
    (p + d * s, q + e * t)
}
