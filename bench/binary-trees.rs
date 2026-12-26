struct Node {
    left: Option<Box<Node>>,
    right: Option<Box<Node>>,
}
fn tree(depth: usize) -> Box<Node> {
    if depth == 0 {
        return Box::new(Node {
            left: None,
            right: None,
        });
    }
    Box::new(Node {
        left: Some(tree(depth - 1)),
        right: Some(tree(depth - 1)),
    })
}
fn check(p: &Node) -> i64 {
    match &p.left {
        None => 1,
        Some(left) => 1 + check(left) + check(p.right.as_ref().unwrap()),
    }
}
fn main() {
    let n: usize = std::env::args().nth(1).unwrap().parse().unwrap();
    let mut sum = check(&tree(n + 1));
    let long_lived = tree(n);
    for depth in (4..=n).step_by(2) {
        let iterations = 1usize << (n - depth + 4);
        for _ in 0..iterations {
            sum += check(&tree(depth));
        }
    }
    println!("{}", sum + check(&long_lived));
}
