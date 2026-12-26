const std = @import("std");
pub const panic = std.debug.no_panic;
const alloc = std.heap.c_allocator;

pub export fn main(argc: c_int, argv: [*][*:0]const u8) c_int {
    if (argc != 2) return 1;
    const n = std.fmt.parseUnsigned(usize, std.mem.span(argv[1]), 10) catch return 1;
    const marked = alloc.alloc(bool, n + 1) catch return 1;
    defer alloc.free(marked);
    @memset(marked, false);
    var count: usize = 0;
    for (2..n + 1) |i| {
        if (marked[i]) continue;
        count += 1;
        if (i <= n / i) {
            var j = i * i;
            while (j <= n) : (j += i) marked[j] = true;
        }
    }
    _ = std.c.printf("%zu\n", count);
    return 0;
}
