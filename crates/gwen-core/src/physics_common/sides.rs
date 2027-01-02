//! The axis that leads from one box to another, in 2D and in 3D.

/// The axis that leads from box `a` to box `b` (`[mins, maxs]`), and its sign.
///
/// Axes where neither box holds the other win, else all. Among them, the centres farthest
/// apart for their size; with level centres on all of them, the larger `velocity`, that of `b`
/// minus that of `a`. A tie goes to the first of `order`. Level centres on that axis: against
/// `velocity`, then `up`, an axis and its sign. `slack` is the rounding of the boxes: faces or
/// centres no farther apart than it are level.
#[inline(always)]
pub(crate) fn way_between<const N: usize>(
    a: [[f32; N]; 2],
    b: [[f32; N]; 2],
    velocity: [f32; N],
    order: [usize; N],
    up: (usize, f32),
    slack: f32,
) -> (usize, f32) {
    let apart: [f32; N] = std::array::from_fn(|axis| {
        let along = (b[0][axis] + b[1][axis]) * 0.5 - (a[0][axis] + a[1][axis]) * 0.5;
        if along.abs() <= slack {
            0.0
        } else {
            along
        }
    });
    let within: [bool; N] = std::array::from_fn(|axis| {
        let holds = |outer: [[f32; N]; 2], inner: [[f32; N]; 2]| {
            outer[0][axis] <= inner[0][axis] + slack && inner[1][axis] <= outer[1][axis] + slack
        };
        holds(a, b) || holds(b, a)
    });
    let all = within == [true; N];
    let level = (0..N).all(|axis| (within[axis] && !all) || apart[axis] == 0.0);
    let weight: [f32; N] = std::array::from_fn(|axis| {
        let half = |of: [[f32; N]; 2]| (of[1][axis] - of[0][axis]) * 0.5;
        if level {
            velocity[axis].abs()
        } else {
            apart[axis].abs() / (half(a) + half(b))
        }
    });
    let mut best = None;
    for axis in order {
        if (all || !within[axis]) && best.is_none_or(|held: usize| weight[axis] > weight[held]) {
            best = Some(axis);
        }
    }
    let axis = best.unwrap_or(up.0);
    let along = match apart[axis] {
        0.0 => -velocity[axis],
        along => along,
    };
    if along == 0.0 {
        up
    } else {
        (axis, along.signum())
    }
}
