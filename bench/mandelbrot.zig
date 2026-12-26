const std = @import("std");
pub const panic = std.debug.no_panic;

pub export fn main(argc: c_int, argv: [*][*:0]const u8) c_int {
    if (argc != 2) return 1;
    const n = std.fmt.parseUnsigned(usize, std.mem.span(argv[1]), 10) catch return 1;
    const size: f64 = @floatFromInt(n);
    var checksum: usize = 0;
    for (0..n) |y| {
        const ci = 2.0 * @as(f64, @floatFromInt(y)) / size - 1.0;
        for (0..n) |x| {
            const cr = 2.0 * @as(f64, @floatFromInt(x)) / size - 1.5;
            var a: f64 = 0;
            var b: f64 = 0;
            var k: usize = 0;
            while (k < 50 and a * a + b * b <= 4.0) : (k += 1) {
                const next = a * a - b * b + cr;
                b = 2.0 * a * b + ci;
                a = next;
            }
            checksum += k;
        }
    }
    _ = std.c.printf("%zu\n", checksum);
    return 0;
}
