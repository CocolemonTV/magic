const std = @import("std");
pub const panic = std.debug.no_panic;
const alloc = std.heap.c_allocator;

pub export fn main(argc: c_int, argv: [*][*:0]const u8) c_int {
    if (argc != 2) return 1;
    const n = std.fmt.parseUnsigned(usize, std.mem.span(argv[1]), 10) catch return 1;
    var a = alloc.alloc(u64, n) catch return 1;
    defer alloc.free(a);
    var b = alloc.alloc(u64, n) catch return 1;
    defer alloc.free(b);
    var x: u64 = 42;
    for (a) |*slot| {
        x = x *% 6364136223846793005 +% 1442695040888963407;
        slot.* = x;
    }
    var w: usize = 1;
    while (w < n) : (w *= 2) {
        var lo: usize = 0;
        while (lo < n) : (lo += 2 * w) {
            const mid = @min(lo + w, n);
            const hi = @min(lo + 2 * w, n);
            var i = lo;
            var j = mid;
            for (b[lo..hi]) |*slot| {
                if (j == hi or (i < mid and a[i] <= a[j])) {
                    slot.* = a[i];
                    i += 1;
                } else {
                    slot.* = a[j];
                    j += 1;
                }
            }
        }
        std.mem.swap([]u64, &a, &b);
    }
    var sum: u64 = 0;
    for (a) |v| sum = sum *% 31 +% v;
    _ = std.c.printf("%llu\n", sum);
    return 0;
}
