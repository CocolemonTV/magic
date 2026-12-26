const std = @import("std");
pub const panic = std.debug.no_panic;
const alloc = std.heap.c_allocator;

pub export fn main(argc: c_int, argv: [*][*:0]const u8) c_int {
    if (argc != 2) return 1;
    const n = std.fmt.parseUnsigned(usize, std.mem.span(argv[1]), 10) catch return 1;
    const len = n * n;
    var a = alloc.alloc(f64, len) catch return 1;
    defer alloc.free(a);
    const b = alloc.alloc(f64, len) catch return 1;
    defer alloc.free(b);
    var out = alloc.alloc(f64, len) catch return 1;
    defer alloc.free(out);
    for (0..len) |i| {
        a[i] = @as(f64, @floatFromInt(i % 17)) / 16.0;
        b[i] = @as(f64, @floatFromInt(i % 13)) / 2048.0;
    }
    for (0..3) |_| {
        for (0..n) |i| {
            const row = i * n;
            for (0..n) |j| {
                var dot: f64 = 0;
                for (0..n) |k| dot += a[row + k] * b[k * n + j];
                out[row + j] = dot;
            }
        }
        std.mem.swap([]f64, &a, &out);
    }
    var sum: f64 = 0;
    for (a) |v| sum += v;
    _ = std.c.printf("%lld\n", @as(i64, @intFromFloat(sum * 1000000)));
    return 0;
}
