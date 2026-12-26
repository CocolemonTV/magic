fn main() {
    let n: usize = std::env::args().nth(1).unwrap().parse().unwrap();
    let len = n * n;
    let mut a: Vec<f64> = (0..len).map(|i| (i % 17) as f64 / 16.0).collect();
    let b: Vec<f64> = (0..len).map(|i| (i % 13) as f64 / 2048.0).collect();
    let mut out = vec![0.0; len];
    for _ in 0..3 {
        for row in (0..len).step_by(n) {
            for j in 0..n {
                let mut dot = 0.0;
                for k in 0..n {
                    dot += a[row + k] * b[k * n + j];
                }
                out[row + j] = dot;
            }
        }
        std::mem::swap(&mut a, &mut out);
    }
    let sum: f64 = a.iter().sum();
    println!("{}", (sum * 1000000.0) as i64);
}
