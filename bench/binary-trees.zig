const std = @import("std");
pub const panic = std.debug.no_panic;
const alloc = std.heap.c_allocator;

const Node = struct { left: ?*Node = null, right: ?*Node = null };
fn tree(depth: usize) *Node {
    const p = alloc.create(Node) catch @panic("Out of memory");
    p.* = if (depth == 0) .{} else .{ .left = tree(depth - 1), .right = tree(depth - 1) };
    return p;
}
fn check(p: *const Node) usize {
    if (p.left) |left| return 1 + check(left) + check(p.right.?);
    return 1;
}
fn release(p: *Node) void {
    if (p.left) |left| {
        release(left);
        release(p.right.?);
    }
    alloc.destroy(p);
}
fn temporary(depth: usize) usize {
    const p = tree(depth);
    defer release(p);
    return check(p);
}
pub export fn main(argc: c_int, argv: [*][*:0]const u8) c_int {
    if (argc != 2) return 1;
    const n = std.fmt.parseUnsigned(usize, std.mem.span(argv[1]), 10) catch return 1;
    var sum = temporary(n + 1);
    const long_lived = tree(n);
    defer release(long_lived);
    var depth: usize = 4;
    while (depth <= n) : (depth += 2) {
        const iterations = @as(usize, 1) << @intCast(n - depth + 4);
        for (0..iterations) |_| sum += temporary(depth);
    }
    _ = std.c.printf("%zu\n", sum + check(long_lived));
    return 0;
}
