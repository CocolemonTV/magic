const std = @import("std");
pub const panic = std.debug.no_panic;
const alloc = std.heap.c_allocator;

pub export fn main(argc: c_int, argv: [*][*:0]const u8) c_int {
    if (argc != 2) return 1;
    const n = std.fmt.parseUnsigned(usize, std.mem.span(argv[1]), 10) catch return 1;
    const p = alloc.alloc(usize, n) catch return 1;
    defer alloc.free(p);
    const q = alloc.alloc(usize, n) catch return 1;
    defer alloc.free(q);
    const count = alloc.alloc(usize, n) catch return 1;
    defer alloc.free(count);
    @memset(count, 0);
    for (p, 0..) |*v, i| v.* = i;
    var sign: i64 = 1;
    var sum: i64 = 0;
    var best: i64 = 0;
    while (true) {
        @memcpy(q, p);
        var flips: i64 = 0;
        while (q[0] != 0) {
            std.mem.reverse(usize, q[0 .. q[0] + 1]);
            flips += 1;
        }
        sum += sign * flips;
        sign = -sign;
        best = @max(best, flips);
        var r: usize = 1;
        while (r < n) : (r += 1) {
            const first = p[0];
            for (0..r) |i| p[i] = p[i + 1];
            p[r] = first;
            count[r] += 1;
            if (count[r] <= r) break;
            count[r] = 0;
        }
        if (r == n) break;
    }
    _ = std.c.printf("%lld %lld\n", sum, best);
    return 0;
}
