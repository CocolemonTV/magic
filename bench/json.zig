const std = @import("std");
pub const panic = std.debug.no_panic;
const alloc = std.heap.c_allocator;

const Value = union(enum) {
    number: i64,
    text: struct { from: usize, to: usize },
    flag: bool,
    nil,
    array: std.ArrayList(Value),
    object: std.ArrayList(Value),
    fn sum(self: *const Value) i64 {
        switch (self.*) {
            .number => |x| return x,
            .array, .object => |children| {
                var total: i64 = 0;
                for (children.items) |*v| total += v.sum();
                return total;
            },
            else => return 0,
        }
    }
    fn release(self: *Value) void {
        switch (self.*) {
            .array, .object => |*children| {
                for (children.items) |*v| v.release();
                children.deinit(alloc);
            },
            else => {},
        }
    }
};
const Parser = struct {
    s: []const u8,
    i: usize = 0,
    fn expect(p: *Parser, ch: u8) void {
        if (p.s[p.i] != ch) @panic("Invalid JSON");
        p.i += 1;
    }
    fn string(p: *Parser) Value {
        p.expect('"');
        const start = p.i;
        while (p.s[p.i] != '"') p.i += 1;
        p.i += 1;
        return .{ .text = .{ .from = start, .to = p.i - 1 } };
    }
    // Only the generated grammar. Object children alternate keys and values.
    fn parse(p: *Parser) Value {
        const ch = p.s[p.i];
        switch (ch) {
            '"' => return p.string(),
            '[', '{' => {
                p.i += 1;
                const end: u8 = if (ch == '[') ']' else '}';
                var children: std.ArrayList(Value) = .empty;
                while (p.s[p.i] != end) {
                    if (children.items.len > 0) p.expect(',');
                    if (ch == '{') {
                        children.append(alloc, p.string()) catch @panic("Out of memory");
                        p.expect(':');
                    }
                    children.append(alloc, p.parse()) catch @panic("Out of memory");
                }
                p.i += 1;
                return if (ch == '[') .{ .array = children } else .{ .object = children };
            },
            't', 'f', 'n' => {
                const literal: []const u8 = if (ch == 't') "true" else if (ch == 'f') "false" else "null";
                if (!std.mem.startsWith(u8, p.s[p.i..], literal)) @panic("Invalid literal");
                p.i += literal.len;
                return if (ch == 'n') .nil else .{ .flag = ch == 't' };
            },
            else => {
                if (ch == '-') p.i += 1;
                const start = p.i;
                var x: i64 = 0;
                while (p.i < p.s.len and std.ascii.isDigit(p.s[p.i])) : (p.i += 1) x = x * 10 + (p.s[p.i] - '0');
                if (p.i == start) @panic("Invalid number");
                return .{ .number = if (ch == '-') -x else x };
            },
        }
    }
};
pub export fn main(argc: c_int, argv: [*][*:0]const u8) c_int {
    if (argc != 2) return 1;
    const n = std.fmt.parseUnsigned(usize, std.mem.span(argv[1]), 10) catch return 1;
    var text = std.ArrayList(u8).initCapacity(alloc, 40 * n + 1) catch return 1;
    defer text.deinit(alloc);
    text.appendAssumeCapacity('[');
    for (0..n) |row| {
        if (row > 0) text.appendAssumeCapacity(',');
        text.appendSliceAssumeCapacity("{\"id\":");
        var d: usize = 100000;
        while (d > 0) : (d /= 10) text.appendAssumeCapacity('0' + @as(u8, @intCast((100000 + row) / d % 10)));
        text.appendSliceAssumeCapacity(",\"v\":[-17,true,null,\"abc\"]}");
    }
    text.appendAssumeCapacity(']');
    var p = Parser{ .s = text.items };
    var root = p.parse();
    defer root.release();
    if (p.i != text.items.len) return 1;
    _ = std.c.printf("%lld\n", root.sum());
    return 0;
}
