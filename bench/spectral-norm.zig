const std = @import("std");
pub const panic = std.debug.no_panic;
const alloc = std.heap.c_allocator;

fn multiply(x: []const f64, y: []f64, transpose: bool) void {
    for (y, 0..) |*out, i| {
        var sum: f64 = 0;
        for (x, 0..) |value, j| {
            const k = i + j;
            const d = k * (k + 1) / 2 + (if (transpose) j else i) + 1;
            sum += value / @as(f64, @floatFromInt(d));
        }
        out.* = sum;
    }
}
pub export fn main(argc: c_int, argv: [*][*:0]const u8) c_int {
    if (argc != 2) return 1;
    const n = std.fmt.parseUnsigned(usize, std.mem.span(argv[1]), 10) catch return 1;
    const u = alloc.alloc(f64, n) catch return 1;
    defer alloc.free(u);
    const v = alloc.alloc(f64, n) catch return 1;
    defer alloc.free(v);
    const tmp = alloc.alloc(f64, n) catch return 1;
    defer alloc.free(tmp);
    @memset(u, 1);
    for (0..10) |_| {
        multiply(u, tmp, false);
        multiply(tmp, v, true);
        multiply(v, tmp, false);
        multiply(tmp, u, true);
    }
    var uv: f64 = 0;
    var vv: f64 = 0;
    for (0..n) |i| {
        uv += u[i] * v[i];
        vv += v[i] * v[i];
    }
    _ = std.c.printf("%lld\n", @as(i64, @intFromFloat(@round(@sqrt(uv / vv) * 1e9))));
    return 0;
}
