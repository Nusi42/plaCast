//! Row-major 4×4 matrices, and the one change of handedness: the game's x axis
//! points the other way from WebGL's, so everything leaves here mirrored.

pub type Mat = [f32; 16];

pub const IDENTITY: Mat =
    [1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0];

pub fn mul(a: &Mat, b: &Mat) -> Mat {
    std::array::from_fn(|i| (0..4).map(|k| a[i / 4 * 4 + k] * b[k * 4 + i % 4]).sum())
}

/// Position, rotation (x y z w) and scale as one matrix.
pub fn place(p: [f32; 3], q: [f32; 4], s: [f32; 3]) -> Mat {
    let len = q.iter().map(|v| v * v).sum::<f32>().sqrt();
    let [x, y, z, w] = if len > 0.0 { q.map(|v| v / len) } else { [0.0, 0.0, 0.0, 1.0] };
    #[rustfmt::skip]
    let m = [
        (1.0 - 2.0 * (y * y + z * z)) * s[0], 2.0 * (x * y - z * w) * s[1], 2.0 * (x * z + y * w) * s[2], p[0],
        2.0 * (x * y + z * w) * s[0], (1.0 - 2.0 * (x * x + z * z)) * s[1], 2.0 * (y * z - x * w) * s[2], p[1],
        2.0 * (x * z - y * w) * s[0], 2.0 * (y * z + x * w) * s[1], (1.0 - 2.0 * (x * x + y * y)) * s[2], p[2],
        0.0, 0.0, 0.0, 1.0,
    ];
    m
}

/// Degrees about x, y and z as one rotation (x y z w), turned in `order`.
pub fn turned(degrees: [f32; 3], order: [usize; 3]) -> [f32; 4] {
    order.iter().fold([0.0, 0.0, 0.0, 1.0], |[x, y, z, w], &axis| {
        let (sin, cos) = (degrees[axis].to_radians() / 2.0).sin_cos();
        // The turn about this axis, after what is turned already.
        match axis {
            0 => [cos * x + sin * w, cos * y - sin * z, cos * z + sin * y, cos * w - sin * x],
            1 => [cos * x + sin * z, cos * y + sin * w, cos * z - sin * x, cos * w - sin * y],
            _ => [cos * x - sin * y, cos * y + sin * x, cos * z + sin * w, cos * w - sin * z],
        }
    })
}

pub fn point(m: &Mat, p: [f32; 3]) -> [f32; 3] {
    std::array::from_fn(|r| {
        m[r * 4] * p[0] + m[r * 4 + 1] * p[1] + m[r * 4 + 2] * p[2] + m[r * 4 + 3]
    })
}

pub fn direction(m: &Mat, d: [f32; 3]) -> [f32; 3] {
    std::array::from_fn(|r| m[r * 4] * d[0] + m[r * 4 + 1] * d[1] + m[r * 4 + 2] * d[2])
}

pub fn far(a: [f32; 3], b: [f32; 3]) -> f32 {
    a.iter().zip(b).map(|(a, b)| (a - b) * (a - b)).sum::<f32>().sqrt()
}

/// Whether `m` turns things inside out, as an odd number of negative sizes
/// does.
pub fn flips(m: &Mat) -> bool {
    let [a, b, c] = [0, 4, 8].map(|r| [m[r], m[r + 1], m[r + 2]]);
    a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0])
        + a[2] * (b[0] * c[1] - b[1] * c[0])
        < 0.0
}

pub fn mirror([x, y, z]: [f32; 3]) -> [f32; 3] {
    [-x, y, z]
}

/// The same movement, seen in the mirror.
pub fn mirror_mat(m: &Mat) -> Mat {
    std::array::from_fn(|i| if (i / 4 == 0) != (i % 4 == 0) { -m[i] } else { m[i] })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn turns_are_made_in_their_order() {
        // A quarter about x, then one about y, carries y to z and on to x.
        for (order, to) in [([0, 1, 2], [1.0, 0.0, 0.0]), ([1, 0, 2], [0.0, 0.0, 1.0])] {
            let m = place([0.0; 3], turned([90.0, 90.0, 0.0], order), [1.0; 3]);
            let got = point(&m, [0.0, 1.0, 0.0]);
            assert!(got.iter().zip(to).all(|(a, b)| (a - b).abs() < 1e-5), "{order:?} {got:?}");
        }
        // All three at once, against one matrix per axis.
        let d = [20.0, -50.0, 110.0];
        let one = |axis: usize| {
            let mut only = [0.0; 3];
            only[axis] = d[axis];
            place([0.0; 3], turned(only, [0, 1, 2]), [1.0; 3])
        };
        let want = mul(&one(1), &mul(&one(0), &one(2)));
        let got = place([0.0; 3], turned(d, [2, 0, 1]), [1.0; 3]);
        assert!(got.iter().zip(want).all(|(a, b)| (a - b).abs() < 1e-5));
    }

    #[test]
    fn a_mirrored_matrix_moves_a_mirrored_point_to_the_mirrored_place() {
        let m = place([1.0, 2.0, 3.0], [0.1, 0.7, -0.2, 0.6], [1.0, 2.0, 0.5]);
        let m = mul(&m, &place([0.5, 0.0, -1.0], [0.0, 0.3, 0.1, 0.9], [1.0; 3]));
        let p = [0.3, -1.2, 2.0];
        let (a, b) = (mirror(point(&m, p)), point(&mirror_mat(&m), mirror(p)));
        assert!(a.iter().zip(b).all(|(a, b)| (a - b).abs() < 1e-5), "{a:?} {b:?}");
    }
}
