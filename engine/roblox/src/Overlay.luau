-- 画面に重ねる 2D の描画コマンド (engine/kizu/engine/overlay.kizu) を ScreenGui に写す。ゲームに依存しない。
-- 座標は「画面の高さを 1000」にした単位。key ごとに GUI を使い回し、前のフレームから変わった値だけ書き換える
-- (タイトルや結果の画面はほとんど動かないので、毎フレーム書くのは動く物だけになる)。
-- 色は 0xRRGGBB、alpha は 0..1000、太さ (line) は単位の 1/10。押せる四角 (button が 0 以上) は TextButton にして、
-- 押されたらその番号を onButton に渡す。ドットの格子 (o.grid) があれば、回していない四角の縁と文字の位置を
-- その格子の画素に揃える (Web の overlay.js と同じ)。

local Text = require(script.Parent.Text)
local Units = require(script.Parent.Units)

local RECT = 1
local LINE = 2
local ARROW = 3
local TEXT = 4
local SHADE = 5
-- 絵 (透明つきの PNG) は Roblox では描かない (素材の画像は Roblox に上げて asset id にする必要があるため)。
local IMAGE = 6
-- 輪のゲージも Roblox では描かない (GUI に弧を描く物が無いため)。
local RING = 7
-- 画像の破片と多角形も Roblox では描かない (GUI に任意の多角形を描く物が無いため)。
local IMAGE_POLYGON = 8
local POLYGON = 9
local PANORAMA = 10
local FONT = Font.fromEnum(Enum.Font.GothamBlack)
local MAX_TEXT = 100

local Overlay = {}
Overlay.__index = Overlay

-- byId は文言の番号 → 文言 (プレイヤーの言語)。onButton(id) は押されたボタンの番号を受け取る。font は文字の書体。
function Overlay.new(gui: ScreenGui, byId: Text.ById, onButton: (number) -> (), font: Font?)
	local layer = Instance.new("Frame")
	layer.Name = "Overlay"
	layer.Size = UDim2.fromScale(1, 1)
	layer.BackgroundTransparency = 1
	layer.Parent = gui
	-- 幅の制限に合わせるため、同じ書体の文字幅を 100px で測る (折り返さない)。
	local measure = Instance.new("TextLabel")
	measure.FontFace = font or FONT
	measure.TextSize = MAX_TEXT
	measure.Visible = false
	measure.Parent = layer
	return setmetatable({ layer = layer, measure = measure, byId = byId, onButton = onButton, font = font or FONT, items = {} }, Overlay)
end

-- object の name を value に (前と同じなら書かない)。cache は object ごとの前の値。
local function put(cache: { [string]: any }, object: Instance, name: string, value: any)
	if cache[name] ~= value then
		cache[name] = value
		;(object :: any)[name] = value
	end
end

local function decorate(object: GuiObject)
	local corner = Instance.new("UICorner")
	corner.CornerRadius = UDim.new(0, 0)
	corner.Parent = object
	local stroke = Instance.new("UIStroke")
	stroke.ApplyStrokeMode = Enum.ApplyStrokeMode.Border
	stroke.Enabled = false
	stroke.Parent = object
	local gradient = Instance.new("UIGradient")
	gradient.Rotation = 90
	gradient.Enabled = false
	gradient.Parent = object
end

local function make(self, key: number, kind: number, button: boolean)
	local item = self.items[key]
	if item and item.kind == kind and item.button == button then
		return item
	end
	if item then
		item.object:Destroy()
		if item.shadow then
			item.shadow:Destroy()
		end
	end
	local object: GuiObject
	local parts = {}
	if kind == TEXT then
		local label: GuiObject
		if button then
			local b = Instance.new("TextButton")
			b.AutoButtonColor = false
			b.FontFace = self.font
			label = b
		else
			local t = Instance.new("TextLabel")
			t.FontFace = self.font
			label = t
		end
		label.BackgroundTransparency = 1
		parts.scale = Instance.new("UIScale")
		parts.scale.Parent = label
		parts.stroke = Instance.new("UIStroke")
		parts.stroke.LineJoinMode = Enum.LineJoinMode.Round
		parts.stroke.Enabled = false
		parts.stroke.Parent = label
		object = label
	elseif kind == ARROW then
		local frame = Instance.new("Frame")
		frame.BackgroundTransparency = 1
		parts.shaft = Instance.new("Frame")
		parts.shaft.BorderSizePixel = 0
		parts.shaft.AnchorPoint = Vector2.new(0.5, 0.5)
		parts.shaft.Parent = frame
		parts.head = Instance.new("TextLabel")
		parts.head.BackgroundTransparency = 1
		parts.head.Text = "▶"
		parts.head.FontFace = FONT
		parts.head.TextScaled = true
		parts.head.AnchorPoint = Vector2.new(0.5, 0.5)
		parts.head.Parent = frame
		object = frame
	else
		local frame: GuiObject
		if button then
			local b = Instance.new("TextButton")
			b.Text = ""
			b.AutoButtonColor = false
			frame = b
		else
			frame = Instance.new("Frame")
		end
		frame.BorderSizePixel = 0
		decorate(frame)
		parts.corner = frame:FindFirstChildOfClass("UICorner")
		parts.stroke = frame:FindFirstChildOfClass("UIStroke")
		parts.gradient = frame:FindFirstChildOfClass("UIGradient")
		object = frame
	end
	object.AnchorPoint = Vector2.new(0.5, 0.5)
	object.Parent = self.layer
	item = { kind = kind, button = button, object = object, parts = parts, last = {}, cache = {}, id = -1 }
	for name in parts do
		item.cache[name] = {}
	end
	if button then
		-- 押した時に渡す (Web・Mac・Windows と同じ。離した合図は Host の InputEnded が送る)。
		(object :: TextButton).MouseButton1Down:Connect(function()
			if item.id >= 0 then
				self.onButton(item.id)
			end
		end)
	end
	self.items[key] = item
	return item
end

local function color(rgb: number): Color3
	return Units.color(rgb)
end

-- v (画素) をドットの格子の画素に (step は 1 ドットの画素。並べた四角の縁が同じ画素に来る)。
local function onGrid(v: number, step: number): number
	return math.floor(math.floor(v / step + 0.5) * step + 0.5)
end

local function rect(item, o, i: number, s: number, step: number)
	local last, parts, cache = item.last, item.parts, item.cache
	local object = item.object
	local alpha = o.alpha[i] / 1000
	if step > 0 and o.rot[i] == 0 then
		-- 中心ではなく四辺をそれぞれ格子に合わせる (並べた四角の間にすき間も重なりも出ない)。
		local left = onGrid((o.x[i] - o.w[i] / 2) * s, step)
		local top = onGrid((o.y[i] - o.h[i] / 2) * s, step)
		local right = onGrid((o.x[i] + o.w[i] / 2) * s, step)
		local bottom = onGrid((o.y[i] + o.h[i] / 2) * s, step)
		put(last, object, "Position", UDim2.fromOffset((left + right) / 2, (top + bottom) / 2))
		put(last, object, "Size", UDim2.fromOffset(right - left, bottom - top))
	else
		put(last, object, "Position", UDim2.fromOffset(o.x[i] * s, o.y[i] * s))
		put(last, object, "Size", UDim2.fromOffset(o.w[i] * s, o.h[i] * s))
	end
	put(last, object, "Rotation", math.deg(o.rot[i] / 1000))
	put(last, object, "BackgroundColor3", color(o.color[i]))
	local fade = o.alpha2[i] ~= o.alpha[i]
	put(last, object, "BackgroundTransparency", if fade then 0 else 1 - alpha)
	put(cache.gradient, parts.gradient, "Enabled", fade)
	if fade then
		put(cache.gradient, parts.gradient, "Transparency", NumberSequence.new(1 - alpha, 1 - o.alpha2[i] / 1000))
	end
	put(cache.corner, parts.corner, "CornerRadius", UDim.new(0, o.line2[i] * s))
	put(cache.stroke, parts.stroke, "Enabled", o.line[i] > 0)
	if o.line[i] > 0 then
		put(cache.stroke, parts.stroke, "Thickness", o.line[i] / 10 * s)
		put(cache.stroke, parts.stroke, "Color", color(o.stroke[i]))
		put(cache.stroke, parts.stroke, "Transparency", 1 - math.max(o.alpha[i], o.alpha2[i]) / 1000)
	end
	item.id = o.button[i]
end

-- 線は回した細長い Frame (先細りは平均の太さで描く)。
local function line(item, o, i: number, s: number)
	local last, object = item.last, item.object
	local x0, y0, x1, y1 = o.x[i] * s, o.y[i] * s, o.w[i] * s, o.h[i] * s
	local length = math.sqrt((x1 - x0) ^ 2 + (y1 - y0) ^ 2)
	put(last, object, "Position", UDim2.fromOffset((x0 + x1) / 2, (y0 + y1) / 2))
	put(last, object, "Size", UDim2.fromOffset(length, math.max((o.line[i] + o.line2[i]) / 20 * s, 1)))
	put(last, object, "Rotation", math.deg(math.atan2(y1 - y0, x1 - x0)))
	put(last, object, "BackgroundColor3", color(o.color[i]))
	put(last, object, "BackgroundTransparency", 1 - o.alpha[i] / 1000)
end

-- 矢印: 回した Frame の中に、軸の Frame と頭の「▶」。
local function arrow(item, o, i: number, s: number)
	local last, parts, cache, object = item.last, item.parts, item.cache, item.object
	local x0, y0, x1, y1 = o.x[i] * s, o.y[i] * s, o.w[i] * s, o.h[i] * s
	local length = math.max(math.sqrt((x1 - x0) ^ 2 + (y1 - y0) ^ 2), 1)
	local head = o.line2[i] * s
	local spread = o.rot[i] * s
	local alpha = o.alpha[i] / 1000
	put(last, object, "Position", UDim2.fromOffset((x0 + x1) / 2, (y0 + y1) / 2))
	put(last, object, "Size", UDim2.fromOffset(length, math.max(spread, 1)))
	put(last, object, "Rotation", math.deg(math.atan2(y1 - y0, x1 - x0)))
	local shaft = math.max(length - head * 0.9, 0)
	put(cache.shaft, parts.shaft, "Visible", o.line[i] > 0 and shaft > 0)
	put(cache.shaft, parts.shaft, "Position", UDim2.new(0, shaft / 2, 0.5, 0))
	put(cache.shaft, parts.shaft, "Size", UDim2.fromOffset(shaft, o.line[i] / 10 * s))
	put(cache.shaft, parts.shaft, "BackgroundColor3", color(o.color[i]))
	put(cache.shaft, parts.shaft, "BackgroundTransparency", 1 - alpha)
	put(cache.head, parts.head, "Position", UDim2.new(1, -head / 2, 0.5, 0))
	put(cache.head, parts.head, "Size", UDim2.fromOffset(head * 1.3, spread * 1.3))
	put(cache.head, parts.head, "TextColor3", color(o.color[i]))
	put(cache.head, parts.head, "TextTransparency", 1 - alpha)
end

local ALIGN = { [0] = Enum.TextXAlignment.Left, Enum.TextXAlignment.Center, Enum.TextXAlignment.Right }

local function text(self, item, o, i: number, s: number, width: number, step: number, overlay, index: number)
	local last, parts, cache, object = item.last, item.parts, item.cache, item.object
	-- 文の中の絵 {icon:...} は消す。ルビ {ruby:親:読み} は親文字だけに落とす。
	local raw = Text.raw(overlay, index)
	local source = if raw ~= nil then raw else Text.fill(self.byId, o.text[i], o.name[i], o.a[i], o.b[i], o.c[i], Text.args(overlay, index), self.lang)
	local value = string.gsub(source, "{icon:[^}]*}", "")
	value = string.gsub(value, "{ruby:([^{}:\n]+):([^{}\n]+)}", function(base, reading)
		if #base + #reading + 8 > 256 then
			return "{ruby:" .. base .. ":" .. reading .. "}"
		end
		return base
	end)
	local _, breaks = string.gsub(value, "\n", "")
	local wrap = o.dash[i] > 0 and o.dash[i] % 2 == 1
	local lines = breaks + 1 + (if wrap then 1 else 0)
	-- ドット絵の書体: 字の大きさを書体の格子 (o.text_cell 画素) の倍数にし、位置を画素にそろえる (Web の cellSize と同じ)。
	local cell = overlay.text_cell or 0
	local function cellSize(value: number, fit: boolean): number
		if cell <= 0 then
			return value
		end
		return math.max(if fit then math.floor(value / cell) else math.floor(value / cell + 0.5), 1) * cell
	end
	-- set_text_picture: 字の flip が決めた大きさ。字は決めた大きさで組み、縁取り・影・幅ごと UIScale で今の大きさへ拡大・縮小する
	-- (Roblox では絵にしないが、形と縁取りの太さは Web・Mac・Windows と同じ)。
	local picture = o.flip[i] or 0
	local grow = if picture > 0 then o.h[i] / picture else 1
	local size = cellSize((if picture > 0 then picture else o.h[i]) * s, false)
	-- Web と同じく、指定された幅を超える文字だけ小さくする。計測は文言が変わったときだけ。
	if o.w[i] > 0 and value ~= "" then
		if item.measuredText ~= value or item.measuredWidth == 0 then
			self.measure.Text = value
			item.measuredText = value
			item.measuredWidth = self.measure.TextBounds.X
		end
		if item.measuredWidth > 0 and size > o.w[i] * s * MAX_TEXT / item.measuredWidth then
			size = cellSize(o.w[i] * s * MAX_TEXT / item.measuredWidth, true)
		end
	end
	-- TextScaled は TextWrapped=false で無効になり、UITextSizeConstraint は UIScale の拡大も制限する。
	-- 文字の大きさを直接指定し、100px を超える分は枠・字・縁取りごと UIScale で拡げる。
	local k = math.max(size / MAX_TEXT, 1)
	local align = o.align[i]
	local alpha = o.alpha[i] / 1000
	put(last, object, "Text", value)
	put(last, object, "TextWrapped", wrap)
	put(last, object, "TextSize", math.max(math.floor(size / k), 1))
	put(last, object, "AnchorPoint", Vector2.new(align / 2, 0.5))
	if step > 0 then
		put(last, object, "Position", UDim2.fromOffset(onGrid(o.x[i] * s, step), onGrid(o.y[i] * s, step)))
	elseif cell > 0 then
		put(last, object, "Position", UDim2.fromOffset(math.floor(o.x[i] * s + 0.5), math.floor(o.y[i] * s + 0.5)))
	else
		put(last, object, "Position", UDim2.fromOffset(o.x[i] * s, o.y[i] * s))
	end
	put(cache.scale, parts.scale, "Scale", k * grow)
	put(last, object, "Size", UDim2.fromOffset((if o.w[i] > 0 then o.w[i] * s else width * 2) / k, size * lines * 1.15 / k))
	put(last, object, "TextXAlignment", ALIGN[align] or Enum.TextXAlignment.Center)
	put(last, object, "Rotation", math.deg(o.rot[i] / 1000))
	put(last, object, "TextColor3", color(o.color[i]))
	put(last, object, "TextTransparency", 1 - alpha)
	put(cache.stroke, parts.stroke, "Enabled", o.line[i] > 0)
	if o.line[i] > 0 then
		put(cache.stroke, parts.stroke, "Thickness", math.min(o.line[i] / 10 * s, 12) / k)
		put(cache.stroke, parts.stroke, "Color", color(o.stroke[i]))
		put(cache.stroke, parts.stroke, "Transparency", 1 - alpha * 0.85)
	end
	-- 影 (set_shadow): 同じ字の影の色のラベルを、ずらして字の 1 つ下 (ZIndex) に置く。
	local shadowed = (o.shadow_x[i] ~= 0 or o.shadow_y[i] ~= 0) and item.shadow ~= false
	if shadowed then
		if not item.shadow then
			local under = Instance.new("TextLabel")
			under.BackgroundTransparency = 1
			under.FontFace = self.font
			local underScale = Instance.new("UIScale")
			underScale.Parent = under
			under.Parent = self.layer
			item.shadow = under
			item.shadowLast = {}
		end
		local under, was = item.shadow, item.shadowLast
		local position = object.Position
		put(was, under, "Visible", true)
		put(was, under, "ZIndex", object.ZIndex - 1)
		put(was, under, "Text", value)
		put(was, under, "TextWrapped", wrap)
		put(was, under, "TextSize", object.TextSize)
		put(was, under, "AnchorPoint", object.AnchorPoint)
		put(was, under, "Position", UDim2.fromOffset(position.X.Offset + o.shadow_x[i] / 10 * s * grow, position.Y.Offset + o.shadow_y[i] / 10 * s * grow))
		put(was, under, "Size", object.Size)
		put(was, under, "TextXAlignment", object.TextXAlignment)
		put(was, under, "Rotation", object.Rotation)
		put(was, under, "TextColor3", color(o.shadow[i]))
		put(was, under, "TextTransparency", 1 - alpha)
		local underScale = under:FindFirstChildOfClass("UIScale") :: UIScale
		underScale.Scale = k * grow
	elseif item.shadow then
		put(item.shadowLast, item.shadow, "Visible", false)
	end
	item.id = o.button[i]
end

-- 周りの暗がり: 上下へ濃くなる縦のグラデーション (Roblox には丸いグラデーションが無い)。
local function shade(item, o, i: number)
	local last, parts, cache, object = item.last, item.parts, item.cache, item.object
	local alpha = o.alpha[i] / 1000
	put(last, object, "Position", UDim2.fromScale(0.5, 0.5))
	put(last, object, "Size", UDim2.fromScale(1, 1))
	put(last, object, "BackgroundColor3", Color3.new(0, 0, 0))
	put(last, object, "BackgroundTransparency", 0)
	put(cache.gradient, parts.gradient, "Enabled", true)
	put(cache.gradient, parts.gradient, "Transparency", NumberSequence.new({
		NumberSequenceKeypoint.new(0, 1 - alpha),
		NumberSequenceKeypoint.new(0.3, 1),
		NumberSequenceKeypoint.new(0.7, 1),
		NumberSequenceKeypoint.new(1, 1 - alpha),
	}))
end

-- このフレームの描画コマンド o を写す。size は画面の大きさ (px)。
function Overlay:show(overlay, size: Vector2)
	local s = size.Y / 1000
	local step = if overlay.grid > 0 then size.Y / overlay.grid else 0
	local seen = {}
	for index = 1, overlay.count do
		local o, i = Text.page(overlay, index)
		local key, kind = o.key[i], o.kind[i]
		if kind == IMAGE or kind == RING or kind == IMAGE_POLYGON or kind == POLYGON or kind == PANORAMA then
			continue
		end
		seen[key] = true
		local item = make(self, key, kind, (kind == RECT or kind == TEXT) and o.button[i] >= 0)
		put(item.last, item.object, "Visible", true)
		put(item.last, item.object, "ZIndex", index * 2)
		if kind == RECT then
			rect(item, o, i, s, step)
		elseif kind == LINE then
			line(item, o, i, s)
		elseif kind == ARROW then
			arrow(item, o, i, s)
		elseif kind == TEXT then
			text(self, item, o, i, s, size.X, step, overlay, index)
		elseif kind == SHADE then
			shade(item, o, i)
		end
	end
	for key, item in self.items do
		if not seen[key] then
			put(item.last, item.object, "Visible", false)
			if item.shadow then
				put(item.shadowLast, item.shadow, "Visible", false)
			end
		end
	end
end

return Overlay
