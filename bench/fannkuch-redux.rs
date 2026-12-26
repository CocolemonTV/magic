fn main() {
    let n: usize = std::env::args().nth(1).unwrap().parse().unwrap();
    let mut p: Vec<_> = (0..n).collect();
    let mut q = vec![0; n];
    let mut count = vec![0; n];
    let (mut sign, mut sum, mut best) = (1, 0, 0);
    loop {
        q.copy_from_slice(&p);
        let mut flips = 0;
        while q[0] != 0 {
            let last = q[0];
            q[..=last].reverse();
            flips += 1;
        }
        sum += sign * flips;
        sign = -sign;
        best = best.max(flips);
        let mut r = 1;
        while r < n {
            p[..=r].rotate_left(1);
            count[r] += 1;
            if count[r] <= r {
                break;
            }
            count[r] = 0;
            r += 1;
        }
        if r == n {
            break;
        }
    }
    println!("{sum} {best}");
}
