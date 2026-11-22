-- Overlay.luau が Roblox 非対応の多角形コマンド (kind 8 / 9) を安全に無視し、前の要素も隠せることを確かめる。

local created = {}

local function makeInstance(className: string)
	local obj: any = {
		ClassName = className,
		Visible = true,
		_children = {},
	}
	function obj:FindFirstChildOfClass(kind: string)
		for _, child in self._children do
			if child.ClassName == kind then
				return child
			end
		end
		return nil
	end
	function obj:Destroy()
		self._destroyed = true
	end
	setmetatable(obj, {
		__newindex = function(t, k, v)
			rawset(t, k, v)
			if k == "Parent" and v and v._children then
				table.insert(v._children, t)
			end
		end,
	})
	table.insert(created, obj)
	return obj
end

Instance = { new = makeInstance }
Vector2 = {
	new = function(x: number, y: number)
		return { X = x, Y = y }
	end,
}
UDim = {
	new = function(s: number, o: number)
		return { Scale = s, Offset = o }
	end,
}
UDim2 = {
	fromScale = function(x: number, y: number)
		return { X = { Scale = x, Offset = 0 }, Y = { Scale = y, Offset = 0 } }
	end,
	fromOffset = function(x: number, y: number)
		return { X = { Scale = 0, Offset = x }, Y = { Scale = 0, Offset = y } }
	end,
}
Color3 = {
	fromRGB = function(r: number, g: number, b: number)
		return { R = r, G = g, B = b }
	end,
	new = function(r: number, g: number, b: number)
		return { R = r, G = g, B = b }
	end,
}
Font = {
	fromEnum = function(e)
		return e
	end,
}
Enum = {
	Font = { GothamBlack = "GothamBlack" },
	ApplyStrokeMode = { Border = "Border" },
	LineJoinMode = { Round = "Round" },
	TextXAlignment = { Left = "Left", Center = "Center", Right = "Right" },
}
NumberSequence = {
	new = function(a, b)
		return { a = a, b = b }
	end,
}
NumberSequenceKeypoint = {
	new = function(t, v)
		return { t = t, v = v }
	end,
}

local Text = require("../src/Text")
local Units = require("../src/Units")
script = { Parent = { Text = Text, Units = Units } }
local _origRequire = require
require = function(target)
	if target == Text or target == Units then
		return target
	end
	return _origRequire(target)
end

local Overlay = require("../src/Overlay")

local gui = makeInstance("ScreenGui")
local overlay = Overlay.new(gui, {}, function() end)

local baseCount = #created

local frame1 = {
	count = 3,
	grid = 0,
	key = { 10, 20, 30 },
	kind = { 1, 8, 9 },
	x = { 100, 200, 300 },
	y = { 100, 200, 300 },
	w = { 50, 0, 0 },
	h = { 50, 0, 0 },
	rot = { 0, 0, 0 },
	color = { 0xff0000, 0xffffff, 0x00ff00 },
	alpha = { 1000, 1000, 1000 },
	alpha2 = { 1000, 1000, 1000 },
	line = { 0, 0, 40 },
	line2 = { 0, 0, 0 },
	stroke = { 0, 0, 0xffffff },
	button = { -1, -1, -1 },
}

overlay:show(frame1, Vector2.new(1280, 1000))
assert(overlay.items[10] ~= nil and overlay.items[10].object.Visible == true, "rect should be visible")
assert(overlay.items[20] == nil, "image_polygon (kind 8) must be ignored")
assert(overlay.items[30] == nil, "polygon (kind 9) must be ignored")
assert(#created > baseCount, "rect creates GUI objects")

-- 同じ key が次フレームで多角形 (kind 9) に切り替わった場合は前の Frame を非表示にする。
local frame2 = {
	count = 1,
	grid = 0,
	key = { 10 },
	kind = { 9 },
	x = { 100 },
	y = { 100 },
	w = { 0 },
	h = { 0 },
	rot = { 0 },
	color = { 0x00ff00 },
	alpha = { 1000 },
	alpha2 = { 1000 },
	line = { 40 },
	line2 = { 0 },
	stroke = { 0xffffff },
	button = { -1 },
}

overlay:show(frame2, Vector2.new(1280, 1000))
assert(overlay.items[10].object.Visible == false, "prior rect at same key must become hidden when replaced by polygon")
print("overlay: ok")
