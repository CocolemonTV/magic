#[derive(Clone, Copy)]
struct Body {
    x: f64,
    y: f64,
    z: f64,
    vx: f64,
    vy: f64,
    vz: f64,
    mass: f64,
}
fn energy(b: &[Body]) -> f64 {
    let mut e = 0.0;
    for (i, a) in b.iter().enumerate() {
        e += 0.5 * a.mass * (a.vx * a.vx + a.vy * a.vy + a.vz * a.vz);
        for other in &b[i + 1..] {
            let (x, y, z) = (a.x - other.x, a.y - other.y, a.z - other.z);
            e -= a.mass * other.mass / (x * x + y * y + z * z).sqrt();
        }
    }
    e
}
fn advance(b: &mut [Body]) {
    for i in 0..b.len() {
        for j in i + 1..b.len() {
            let x = b[i].x - b[j].x;
            let y = b[i].y - b[j].y;
            let z = b[i].z - b[j].z;
            let d = x * x + y * y + z * z;
            let scale = 0.01 / (d * d.sqrt());
            let left = b[j].mass * scale;
            let right = b[i].mass * scale;
            b[i].vx -= x * left;
            b[i].vy -= y * left;
            b[i].vz -= z * left;
            b[j].vx += x * right;
            b[j].vy += y * right;
            b[j].vz += z * right;
        }
    }
    for a in b {
        a.x += 0.01 * a.vx;
        a.y += 0.01 * a.vy;
        a.z += 0.01 * a.vz;
    }
}
fn main() {
    let n: usize = std::env::args().nth(1).unwrap().parse().unwrap();
    let mut b = [
        Body {
            x: 0.0,
            y: 0.0,
            z: 0.0,
            vx: -0.00038766340719874267,
            vy: -0.0032753590371765707,
            vz: 0.000023935734080003,
            mass: 39.47841760435743,
        },
        Body {
            x: 4.841431442464721,
            y: -1.1603200440274284,
            z: -0.10362204447112311,
            vx: 0.606326392995832,
            vy: 2.81198684491626,
            vz: -0.02521836165988763,
            mass: 0.03769367487038949,
        },
        Body {
            x: 8.34336671824458,
            y: 4.124798564124305,
            z: -0.4035234171143214,
            vx: -1.0107743461787924,
            vy: 1.8256623712304119,
            vz: 0.008415761376584154,
            mass: 0.011286326131968767,
        },
        Body {
            x: 12.894369562139131,
            y: -15.111151401698631,
            z: -0.22330757889265573,
            vx: 1.0827910064415354,
            vy: 0.8687130181696082,
            vz: -0.010832637401363636,
            mass: 0.0017237240570597112,
        },
        Body {
            x: 15.379697114850917,
            y: -25.919314609987964,
            z: 0.17925877295037118,
            vx: 0.979090732243898,
            vy: 0.5946989986476762,
            vz: -0.034755955504078104,
            mass: 0.0020336868699246304,
        },
    ];
    for _ in 0..n {
        advance(&mut b);
    }
    println!("{}", (energy(&b) * 1e6).round() as i64);
}
