const std = @import("std");
pub const panic = std.debug.no_panic;
const alloc = std.heap.c_allocator;

const Entry = struct { word: []const u8 = "", count: usize = 0 };
pub export fn main(argc: c_int, argv: [*][*:0]const u8) c_int {
    if (argc != 2) return 1;
    const n = std.fmt.parseUnsigned(usize, std.mem.span(argv[1]), 10) catch return 1;
    const text = alloc.alloc(u8, 5 * n) catch return 1;
    defer alloc.free(text);
    var x: usize = 42;
    for (0..n) |i| {
        x = x * 48271 % 2147483647;
        for (0..4) |k| text[5 * i + k] = 'a' + @as(u8, @intCast((x >> @intCast(3 * k)) & 7));
        text[5 * i + 4] = ' ';
    }
    var counts = std.StringHashMap(usize).init(alloc);
    defer counts.deinit();
    var words = std.mem.tokenizeScalar(u8, text, ' ');
    while (words.next()) |word| {
        const item = counts.getOrPut(word) catch return 1;
        if (!item.found_existing) item.value_ptr.* = 0;
        item.value_ptr.* += 1;
    }
    var top: [10]Entry = @splat(.{});
    var it = counts.iterator();
    while (it.next()) |item| {
        var next = Entry{ .word = item.key_ptr.*, .count = item.value_ptr.* };
        for (&top) |*slot| {
            if (next.count > slot.count or (next.count == slot.count and std.mem.lessThan(u8, next.word, slot.word))) {
                std.mem.swap(Entry, &next, slot);
            }
        }
    }
    for (top) |v| _ = std.c.printf("%zu %.4s\n", v.count, v.word.ptr);
    return 0;
}
