-- 描画コマンドの形 (箱・玉・円柱。輪は Part にしないので除く) を Part の番号 (slot) に割り当てる。前のフレームと
-- 全く同じ形 (位置・向き・大きさ・色・材質・種類・不透明度) は同じ slot のまま何もしないので、動かない背景には
-- 毎フレーム何も書かない。
-- 箱の並び順はフレームごとにずれうる (手前の物が消えて奥に足されるなど) ので、番号ではなく中身で引く。
-- 変わった箱は、同じ形 (大きさ・色・材質) の余った slot を優先して使い、位置だけ書けば済むようにする。
-- Roblox に依存しないので、luau CLI のテスト (tests/luau_stage.luau) からも使う。

local Pool = {}
Pool.__index = Pool

function Pool.new()
	return setmetatable({ byKey = {}, shapeOf = {}, spare = {}, slots = 0 }, Pool)
end

local RING = 3

local function scenePage(scene, index: number)
	if index <= 4096 then
		return scene, index
	end
	return scene.pages[math.floor((index - 1) / 4096)], (index - 1) % 4096 + 1
end

local function shapeKey(scene, index: number): string
	local s, i = scenePage(scene, index)
	return string.format("%d %d %d %d %d %d %d", s.w[i], s.h[i], s.d[i], s.color[i], s.material[i], s.shape[i], s.alpha[i])
end

local function boxKey(scene, index: number): string
	local s, i = scenePage(scene, index)
	return string.format(
		"%d %d %d %d %d %d %d %d %d %d %d %d %d",
		s.x[i],
		s.y[i],
		s.z[i],
		s.yaw[i],
		s.pitch[i],
		s.roll[i],
		s.w[i],
		s.h[i],
		s.d[i],
		s.color[i],
		s.material[i],
		s.shape[i],
		s.alpha[i]
	)
end

-- 今のフレームの箱を割り当てる。返すのは、書き直す slot とそこへ写す箱の番号 (同じ長さ) と、隠す slot。
-- 全く同じ箱が 2 つあれば 1 つだけ出す (重なって見分けがつかない)。
function Pool:frame(scene): ({ number }, { number }, { number })
	local old = self.byKey
	local now = {}
	local missBox, missKey = {}, {}
	for index = 1, scene.count do
		local s, i = scenePage(scene, index)
		if s.shape[i] == RING then
			continue
		end
		local key = boxKey(scene, index)
		local slot = old[key]
		if slot then
			old[key] = nil
			now[key] = slot
		elseif now[key] == nil then
			now[key] = false
			table.insert(missBox, index)
			table.insert(missKey, key)
		end
	end
	-- 前のフレームで使って今回は合わなかった slot を、形ごとに分ける。
	local free = {}
	for _, slot in old do
		local shape = self.shapeOf[slot]
		local list = free[shape]
		if not list then
			list = {}
			free[shape] = list
		end
		table.insert(list, slot)
	end
	local slots, boxes = {}, {}
	local function assign(k: number, slot: number, shape: string)
		now[missKey[k]] = slot
		self.shapeOf[slot] = shape
		table.insert(slots, slot)
		table.insert(boxes, missBox[k])
	end
	local rest = {}
	for k, i in missBox do
		local shape = shapeKey(scene, i)
		local list = free[shape]
		local slot = list and table.remove(list)
		if slot then
			assign(k, slot, shape)
		else
			table.insert(rest, k)
		end
	end
	-- 形の合わない箱は、余った slot、隠してある slot、新しい slot の順に使う。
	local leftovers = {}
	for _, list in free do
		for _, slot in list do
			table.insert(leftovers, slot)
		end
	end
	for _, k in rest do
		local slot = table.remove(leftovers) or table.remove(self.spare)
		if not slot then
			self.slots += 1
			slot = self.slots
		end
		assign(k, slot, shapeKey(scene, missBox[k]))
	end
	for _, slot in leftovers do
		self.shapeOf[slot] = nil
		table.insert(self.spare, slot)
	end
	self.byKey = now
	return slots, boxes, leftovers
end

return Pool
