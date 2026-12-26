fn main() {
    let n: usize = std::env::args().nth(1).unwrap().parse().unwrap();
    let mut checksum = 0i64;
    for y in 0..n {
        let ci = 2.0 * y as f64 / n as f64 - 1.0;
        for x in 0..n {
            let cr = 2.0 * x as f64 / n as f64 - 1.5;
            let (mut a, mut b) = (0.0, 0.0);
            let mut k = 0;
            while k < 50 && a * a + b * b <= 4.0 {
                (a, b) = (a * a - b * b + cr, 2.0 * a * b + ci);
                k += 1;
            }
            checksum += k;
        }
    }
    println!("{checksum}");
}
