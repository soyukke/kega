local e = require("./probe")
local Text = require("./Text")
local o = e.new_overlay()
for _, count in {12345, 4100, 12345} do
    o.count = 0
    o.args_used = 0
    e.set_overlay_limit(o, count)
    for k = 0, count - 1 do
        local i = e.rect(o, k, 10, 20, 40, 20, 0xabcdef, 1)
        assert(i == k)
        e.arg_number(o, i, 3*k)
    end
    assert(e.rect(o, 0, 0, 0, 10, 10, 0, 1) == -1)
    assert(e.overlay_argument(o, count - 1).value == 3 * (count - 1))
    assert(Text.args(o, count)[1].value == 3 * (count - 1))
    e.set_button(o, count - 1, 4)
    assert(e.overlay_button_at(o, 10, 20) == 4)
    assert(e.overlay_page(o, 4096).key[1] == 4096)
end
e.release_overlay(o)
assert(o.count == 0 and o.args_used == 0)
print("overlay Luau ok")
