local e = require("./probe")
local Pool = require("./Pool")
local s = e.new_scene()
local basis = { 1, 0, 0, 0, 1, 0, 0, 0, 1 }
for _, count in { 5500, 4200, 5500 } do
    e.clear_scene(s)
    for k = 0, count - 1 do
        e.add_shape(s, k * 0.5, 0, 0, 1, 1, 1, 0, 0, 0, 0xE86A28, 0, 0, 1)
        e.add_mesh(s, k % 2, k * 0.5, 0, 0, basis, 1, 0xE86A28, 0)
    end
    assert(s.count == count and s.shapes_lost == 0)
    assert(s.meshes == count and s.meshes_lost == 0)
    assert(e.scene_page(s, 4096).x[1] == 4096 * 500)
    assert(e.scene_page(s, count - 1).gid[(count - 1) % 4096 + 1] == (count - 1) % 2)
    local pool = Pool.new()
    local slots, boxes, hidden = pool:frame(s)
    assert(#slots == count and #boxes == count and #hidden == 0)
end
e.release_scene(s)
assert(s.count == 0 and s.meshes == 0)
print("scene growth Luau ok")
