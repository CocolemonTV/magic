fn main() {
    let n: usize = std::env::args().nth(1).unwrap().parse().unwrap();
    let mut x = 42u64;
    let mut a = Vec::with_capacity(n);
    let mut b = vec![0; n];
    for _ in 0..n {
        x = x
            .wrapping_mul(6364136223846793005)
            .wrapping_add(1442695040888963407);
        a.push(x);
    }
    let mut w = 1;
    while w < n {
        for lo in (0..n).step_by(2 * w) {
            let mid = (lo + w).min(n);
            let hi = (lo + 2 * w).min(n);
            let (mut i, mut j) = (lo, mid);
            for slot in &mut b[lo..hi] {
                if j == hi || (i < mid && a[i] <= a[j]) {
                    *slot = a[i];
                    i += 1;
                } else {
                    *slot = a[j];
                    j += 1;
                }
            }
        }
        std::mem::swap(&mut a, &mut b);
        w *= 2;
    }
    let sum = a
        .iter()
        .fold(0u64, |s, &v| s.wrapping_mul(31).wrapping_add(v));
    println!("{sum}");
}
