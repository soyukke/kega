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
-- set_text_picture (flip が決めた大きさ): 字は決めた大きさで組み、縁取り・影ごと UIScale で今の大きさにする。
-- 大きさ 64・決めた大きさ 128・縁取り 8 の字は、決めた大きさ 128 の文字 (100 を超える分は UIScale) を 0.5 倍して、縁取りは 4 に見える。
local overlayText = Overlay.new(makeInstance("ScreenGui"), { [0] = "GO" }, function() end)
local function textFrame(flip: number)
	return {
		count = 1,
		grid = 0,
		text_cell = 0,
		key = { 40 },
		kind = { 4 },
		x = { 500 },
		y = { 500 },
		w = { 0 },
		h = { 64 },
		rot = { 0 },
		color = { 0xffffff },
		alpha = { 1000 },
		alpha2 = { 1000 },
		line = { 80 },
		line2 = { 0 },
		stroke = { 0x000000 },
		dash = { 0 },
		align = { 1 },
		text = { 0 },
		name = { -1 },
		a = { 0 },
		b = { 0 },
		c = { 0 },
		button = { -1 },
		shadow = { 0 },
		shadow_x = { 30 },
		shadow_y = { 40 },
		flip = { flip },
		arg_from = { -1 },
		arg_count = { 0 },
	}
end
local function shown(item)
	local scale = item.parts.scale.Scale
	local under = item.shadow:FindFirstChildOfClass("UIScale")
	return item.object.TextSize * scale, item.parts.stroke.Thickness * scale, under.Scale, item.shadow.Position.X.Offset - item.object.Position.X.Offset
end
overlayText:show(textFrame(0), Vector2.new(1280, 1000))
local plainSize, plainStroke, plainUnder, plainShift = shown(overlayText.items[40])
assert(plainSize == 64 and plainStroke == 8 and plainUnder == 1 and plainShift == 3, "plain text: size 64, outline 8, shadow 3")
overlayText:show(textFrame(128), Vector2.new(1280, 1000))
local size, stroke, under, shift = shown(overlayText.items[40])
assert(math.abs(size - 64) < 1e-9, "picture text: shown size " .. size)
assert(math.abs(stroke - 4) < 1e-9, "picture text: outline scaled with the size " .. stroke)
assert(math.abs(under - overlayText.items[40].parts.scale.Scale) < 1e-9 and math.abs(shift - 1.5) < 1e-9, "picture text: shadow scaled with the size")
local overlayRuby = Overlay.new(makeInstance("ScreenGui"), { [0] = "新しい{ruby:冒険:ぼうけん}の{ruby:旅:たびじ} {ruby:壊れ} {ruby::なし}" }, function() end)
overlayRuby:show(textFrame(0), Vector2.new(1280, 1000))
assert(overlayRuby.items[40].object.Text == "新しい冒険の旅 {ruby:壊れ} {ruby::なし}", "ruby fallback text: " .. overlayRuby.items[40].object.Text)
print("overlay: ok")
