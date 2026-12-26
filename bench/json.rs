// The tree keeps text spans and flags even though only numbers contribute to the sum.
#[allow(dead_code)]
enum Value {
    Number(i64),
    Text(usize, usize),
    Flag(bool),
    Null,
    Array(Vec<Value>),
    Object(Vec<Value>),
}
fn string(s: &[u8], i: &mut usize) -> Value {
    assert_eq!(s[*i], b'"');
    *i += 1;
    let start = *i;
    while s[*i] != b'"' {
        *i += 1;
    }
    let end = *i;
    *i += 1;
    Value::Text(start, end)
}
// Only the generated grammar. Object children alternate keys and values.
fn parse(s: &[u8], i: &mut usize) -> Value {
    let ch = s[*i];
    match ch {
        b'"' => string(s, i),
        b'[' | b'{' => {
            let end = if ch == b'[' { b']' } else { b'}' };
            *i += 1;
            let mut children = Vec::new();
            while s[*i] != end {
                if !children.is_empty() {
                    assert_eq!(s[*i], b',');
                    *i += 1;
                }
                if ch == b'{' {
                    children.push(string(s, i));
                    assert_eq!(s[*i], b':');
                    *i += 1;
                }
                children.push(parse(s, i));
            }
            *i += 1;
            if ch == b'[' {
                Value::Array(children)
            } else {
                Value::Object(children)
            }
        }
        b't' | b'f' | b'n' => {
            let literal: &[u8] = match ch {
                b't' => b"true",
                b'f' => b"false",
                _ => b"null",
            };
            assert!(s[*i..].starts_with(literal));
            *i += literal.len();
            if ch == b'n' {
                Value::Null
            } else {
                Value::Flag(ch == b't')
            }
        }
        _ => {
            if ch == b'-' {
                *i += 1;
            }
            let start = *i;
            let mut x = 0i64;
            while *i < s.len() && s[*i].is_ascii_digit() {
                x = x * 10 + i64::from(s[*i] - b'0');
                *i += 1;
            }
            assert!(*i > start);
            Value::Number(if ch == b'-' { -x } else { x })
        }
    }
}
fn sum(v: &Value) -> i64 {
    match v {
        Value::Number(x) => *x,
        Value::Array(children) | Value::Object(children) => children.iter().map(sum).sum(),
        Value::Text(_, _) | Value::Flag(_) | Value::Null => 0,
    }
}
fn main() {
    let n: usize = std::env::args().nth(1).unwrap().parse().unwrap();
    let mut text = Vec::with_capacity(40 * n + 1);
    text.push(b'[');
    for row in 0..n {
        if row > 0 {
            text.push(b',');
        }
        text.extend_from_slice(b"{\"id\":");
        let mut d = 100000;
        while d > 0 {
            text.push(b'0' + ((100000 + row) / d % 10) as u8);
            d /= 10;
        }
        text.extend_from_slice(b",\"v\":[-17,true,null,\"abc\"]}");
    }
    text.push(b']');
    let mut i = 0;
    let root = parse(&text, &mut i);
    assert_eq!(i, text.len());
    println!("{}", sum(&root));
}
