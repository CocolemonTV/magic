const std = @import("std");
pub const panic = std.debug.no_panic;

fn work(rounds: usize, seed: usize, result: *i64) void {
    var x: i64 = @intCast(seed);
    var sum: i64 = 0;
    for (0..rounds) |_| {
        x = @rem(x * 48271, 2147483647);
        sum += x;
    }
    result.* = sum;
}
pub export fn main(argc: c_int, argv: [*][*:0]const u8) c_int {
    if (argc != 2) return 1;
    const n = std.fmt.parseUnsigned(usize, std.mem.span(argv[1]), 10) catch return 1;
    var workers: [8]std.Thread = undefined;
    var sums: [8]i64 = undefined;
    for (&workers, 0..) |*worker, i| {
        worker.* = std.Thread.spawn(.{}, work, .{ n, i + 1, &sums[i] }) catch @panic("Cannot start thread");
    }
    var total: i64 = 0;
    for (workers, 0..) |worker, i| {
        worker.join();
        total += sums[i];
    }
    _ = std.c.printf("%lld\n", total);
    return 0;
}
