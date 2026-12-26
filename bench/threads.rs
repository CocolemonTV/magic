fn work(rounds: usize, mut x: i64) -> i64 {
    let mut sum = 0;
    for _ in 0..rounds {
        x = x * 48271 % 2147483647;
        sum += x;
    }
    sum
}
fn main() {
    let n: usize = std::env::args().nth(1).unwrap().parse().unwrap();
    let workers: Vec<_> = (1..=8)
        .map(|seed| std::thread::spawn(move || work(n, seed)))
        .collect();
    let total: i64 = workers
        .into_iter()
        .map(|worker| worker.join().unwrap())
        .sum();
    println!("{total}");
}
