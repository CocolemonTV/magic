fn multiply(x: &[f64], y: &mut [f64], transpose: bool) {
    for (i, out) in y.iter_mut().enumerate() {
        let mut sum = 0.0;
        for (j, &value) in x.iter().enumerate() {
            let k = i + j;
            let d = k * (k + 1) / 2 + (if transpose { j } else { i }) + 1;
            sum += value / d as f64;
        }
        *out = sum;
    }
}
fn main() {
    let n: usize = std::env::args().nth(1).unwrap().parse().unwrap();
    let mut u = vec![1.0; n];
    let mut v = vec![0.0; n];
    let mut tmp = vec![0.0; n];
    for _ in 0..10 {
        multiply(&u, &mut tmp, false);
        multiply(&tmp, &mut v, true);
        multiply(&v, &mut tmp, false);
        multiply(&tmp, &mut u, true);
    }
    let (mut uv, mut vv) = (0.0, 0.0);
    for i in 0..n {
        uv += u[i] * v[i];
        vv += v[i] * v[i];
    }
    println!("{}", ((uv / vv).sqrt() * 1e9).round() as i64);
}
