use std::collections::HashMap;
fn main() {
    let n: usize = std::env::args().nth(1).unwrap().parse().unwrap();
    let mut text = String::with_capacity(5 * n);
    let mut x = 42i64;
    for _ in 0..n {
        x = x * 48271 % 2147483647;
        for k in 0..4 {
            text.push((b'a' + ((x >> (3 * k)) & 7) as u8) as char);
        }
        text.push(' ');
    }
    let mut counts = HashMap::new();
    for word in text.split_terminator(' ') {
        *counts.entry(word).or_insert(0usize) += 1;
    }
    let mut top = [("", 0); 10];
    for mut next in counts {
        for slot in &mut top {
            if next.1 > slot.1 || (next.1 == slot.1 && next.0 < slot.0) {
                std::mem::swap(&mut next, slot);
            }
        }
    }
    for (word, count) in top {
        println!("{count} {word}");
    }
}
