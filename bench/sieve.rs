fn main() {
    let n: usize = std::env::args().nth(1).unwrap().parse().unwrap();
    let mut marked = vec![false; n + 1];
    let mut count = 0;
    for i in 2..=n {
        if marked[i] {
            continue;
        }
        count += 1;
        if i <= n / i {
            for j in (i * i..=n).step_by(i) {
                marked[j] = true;
            }
        }
    }
    println!("{count}");
}
