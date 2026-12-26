const std = @import("std");
pub const panic = std.debug.no_panic;

const Body = struct { x: f64, y: f64, z: f64, vx: f64, vy: f64, vz: f64, mass: f64 };
fn energy(b: []const Body) f64 {
    var e: f64 = 0;
    for (b, 0..) |a, i| {
        e += 0.5 * a.mass * (a.vx * a.vx + a.vy * a.vy + a.vz * a.vz);
        for (b[i + 1 ..]) |other| {
            const x = a.x - other.x;
            const y = a.y - other.y;
            const z = a.z - other.z;
            e -= a.mass * other.mass / @sqrt(x * x + y * y + z * z);
        }
    }
    return e;
}
fn advance(b: []Body) void {
    for (b, 0..) |*a, i| {
        for (b[i + 1 ..]) |*other| {
            const x = a.x - other.x;
            const y = a.y - other.y;
            const z = a.z - other.z;
            const d = x * x + y * y + z * z;
            const scale = 0.01 / (d * @sqrt(d));
            const left = other.mass * scale;
            const right = a.mass * scale;
            a.vx -= x * left;
            a.vy -= y * left;
            a.vz -= z * left;
            other.vx += x * right;
            other.vy += y * right;
            other.vz += z * right;
        }
    }
    for (b) |*a| {
        a.x += 0.01 * a.vx;
        a.y += 0.01 * a.vy;
        a.z += 0.01 * a.vz;
    }
}
pub export fn main(argc: c_int, argv: [*][*:0]const u8) c_int {
    if (argc != 2) return 1;
    const n = std.fmt.parseUnsigned(usize, std.mem.span(argv[1]), 10) catch return 1;
    var b = [_]Body{ .{ .x = 0.0, .y = 0.0, .z = 0.0, .vx = -0.00038766340719874267, .vy = -0.0032753590371765707, .vz = 0.000023935734080003, .mass = 39.47841760435743 }, .{ .x = 4.841431442464721, .y = -1.1603200440274284, .z = -0.10362204447112311, .vx = 0.606326392995832, .vy = 2.81198684491626, .vz = -0.02521836165988763, .mass = 0.03769367487038949 }, .{ .x = 8.34336671824458, .y = 4.124798564124305, .z = -0.4035234171143214, .vx = -1.0107743461787924, .vy = 1.8256623712304119, .vz = 0.008415761376584154, .mass = 0.011286326131968767 }, .{ .x = 12.894369562139131, .y = -15.111151401698631, .z = -0.22330757889265573, .vx = 1.0827910064415354, .vy = 0.8687130181696082, .vz = -0.010832637401363636, .mass = 0.0017237240570597112 }, .{ .x = 15.379697114850917, .y = -25.919314609987964, .z = 0.17925877295037118, .vx = 0.979090732243898, .vy = 0.5946989986476762, .vz = -0.034755955504078104, .mass = 0.0020336868699246304 } };
    for (0..n) |_| advance(&b);
    _ = std.c.printf("%lld\n", @as(i64, @intFromFloat(@round(energy(&b) * 1e6))));
    return 0;
}
