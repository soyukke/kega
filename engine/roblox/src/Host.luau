-- Roblox host。ゲームに依存しない: ゲームの中身 (画面の流れ・時間・カメラ・演出・音・画面の文字とボタン) は kizu の App
-- (IR から変換した Luau のモジュール) が決め、ここは毎フレーム「起きた入力と経過時間」を App に渡し、返ってきた出力
-- (engine/kizu/engine/frame.kizu) を Part・ScreenGui・Sound に写すだけ。
--
-- ゲームのモジュール (logic) が出す関数: new_app / app_event / app_frame / text_count / text_entry /
-- sound_count / sound_name / song_count / song_name。
-- host の物理でしか動かない物 (アバター) と、ゲームだけの模型・材質はゲームの側が持ち、options でつなぐ:
--   options.avatar: true なら App にアバターを飛ばす host だと伝える
--   options.models: 模型 (scene.kizu の add_model) を描くモジュール。models.new(root) が返す物の :show(scene) を毎フレーム呼ぶ
--   options.materials: ゲームが足す材質 ({ [番号] = { material = Enum.Material, glass = boolean?, top = boolean? } }。Stage.luau)
--   options.texts: Roblox だけ言い方を変える文言 ({ [key] = { ja = 日本語, en = 英語 } })
--   options.font: 画面の文字の書体 (Font。無ければ GothamBlack。Roblox は用意された書体からしか選べない)
--   options.onNote(kind, a, b, c, host): ゲームの知らせ (1000 より小さい番号)
--   options.beforeFrame(send, host): フレームを進める前 (アバターの位置を event_body で渡す)
--   options.afterFrame(app, host): 写した後 (アバターを模型に合わせるなど)
-- 保存は Save.luau (server が Save.serve を呼んだゲームでは DataStore、呼ばないゲームではこのセッションの間だけ)。

local Players = game:GetService("Players")
local RunService = game:GetService("RunService")
local UserInputService = game:GetService("UserInputService")
local GuiService = game:GetService("GuiService")
local StarterGui = game:GetService("StarterGui")
local Lighting = game:GetService("Lighting")
local HapticService = game:GetService("HapticService")

local Units = require(script.Parent.Units)
local Stage = require(script.Parent.Stage)
local Overlay = require(script.Parent.Overlay)
local Audio = require(script.Parent.Audio)
local Text = require(script.Parent.Text)
local Save = require(script.Parent.Save)
local Rumble = require(script.Parent.Rumble)
local Widths = require(script.Parent.Widths)

local MM = Units.MM
-- engine/kizu/engine の入力と知らせ。
local EVENT = { key = 1, button = 2, pointerMove = 3, pointerDown = 4, load = 6, pointerUp = 13, aspect = 8, detail = 9, feature = 10, padDown = 16, padUp = 17, padAxis = 18, padConnect = 19, language = 20, pointerKind = 23, saveResult = 29, photo = 31, now = 34, stagePixels = 36, music = 38 }
local NOTE_SAVE = 1001
local NOTE_LANGUAGE = 1005
-- 3D の画面の小さな絵 (note_photo)。Roblox は撮れないので、頼まれたら失敗 (1) を返す。
local NOTE_PHOTO = 1017

-- ゲームパッド (engine/kizu/engine/pads.kizu と同じ規則): ボタンの番号は Web の Gamepad API の standard mapping、
-- 軸は -1000..1000 (下と右が +。中心の 200 は 0、50 ずつに丸める)。毎フレーム読み、変わった所だけを event にする。
local PAD_SLOTS = { Enum.UserInputType.Gamepad1, Enum.UserInputType.Gamepad2, Enum.UserInputType.Gamepad3, Enum.UserInputType.Gamepad4 }
local PAD_BUTTONS = {
	Enum.KeyCode.ButtonA,
	Enum.KeyCode.ButtonB,
	Enum.KeyCode.ButtonX,
	Enum.KeyCode.ButtonY,
	Enum.KeyCode.ButtonL1,
	Enum.KeyCode.ButtonR1,
	Enum.KeyCode.ButtonL2,
	Enum.KeyCode.ButtonR2,
	Enum.KeyCode.ButtonSelect,
	Enum.KeyCode.ButtonStart,
	Enum.KeyCode.ButtonL3,
	Enum.KeyCode.ButtonR3,
	Enum.KeyCode.DPadUp,
	Enum.KeyCode.DPadDown,
	Enum.KeyCode.DPadLeft,
	Enum.KeyCode.DPadRight,
}

local function padStep(v: number): number
	local c = math.clamp(math.floor(v * 1000 + 0.5), -1000, 1000)
	local sign = if c < 0 then -1 else 1
	return sign * math.floor((math.abs(c) + 25) / 50) * 50
end

local function padStick(position: Vector3?): (number, number)
	if not position or position.X * position.X + position.Y * position.Y < 0.04 then
		return 0, 0
	end
	return padStep(position.X), padStep(-position.Y)
end

-- キーの番号 (engine/kizu/engine/input.kizu の key_*)。
local KEYS = {
	[Enum.KeyCode.Space] = 32,
	[Enum.KeyCode.Return] = 13,
	[Enum.KeyCode.Escape] = 27,
	[Enum.KeyCode.Backspace] = 8,
	[Enum.KeyCode.Delete] = 127,
	[Enum.KeyCode.Left] = 37,
	[Enum.KeyCode.Up] = 38,
	[Enum.KeyCode.Right] = 39,
	[Enum.KeyCode.Down] = 40,
}
for k, name in { "Zero", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine" } do
	KEYS[(Enum.KeyCode :: any)[name]] = 47 + k
end
for k = 0, 25 do
	KEYS[(Enum.KeyCode :: any)[string.char(65 + k)]] = 65 + k
end
-- 記号のキー (打った文字の ASCII)。Shift と組むものは US 配列で読む (SHIFTED)。矢印と重なる 37..40 (% & ' () は渡さない。
KEYS[Enum.KeyCode.Period] = 46
KEYS[Enum.KeyCode.Comma] = 44
KEYS[Enum.KeyCode.Slash] = 47
KEYS[Enum.KeyCode.Semicolon] = 59
KEYS[Enum.KeyCode.LeftBracket] = 91
KEYS[Enum.KeyCode.RightBracket] = 93
KEYS[Enum.KeyCode.BackSlash] = 92
KEYS[Enum.KeyCode.Minus] = 45
KEYS[Enum.KeyCode.Equals] = 61
KEYS[Enum.KeyCode.Backquote] = 96
KEYS[Enum.KeyCode.Colon] = 58
KEYS[Enum.KeyCode.Dollar] = 36
KEYS[Enum.KeyCode.At] = 64
local SHIFTED = {
	[Enum.KeyCode.One] = 33,
	[Enum.KeyCode.Two] = 64,
	[Enum.KeyCode.Three] = 35,
	[Enum.KeyCode.Four] = 36,
	[Enum.KeyCode.Six] = 94,
	[Enum.KeyCode.Eight] = 42,
	[Enum.KeyCode.Minus] = 95,
	[Enum.KeyCode.Equals] = 43,
	[Enum.KeyCode.LeftBracket] = 123,
	[Enum.KeyCode.RightBracket] = 125,
	[Enum.KeyCode.BackSlash] = 124,
	[Enum.KeyCode.Semicolon] = 58,
	[Enum.KeyCode.Quote] = 34,
	[Enum.KeyCode.Comma] = 60,
	[Enum.KeyCode.Period] = 62,
	[Enum.KeyCode.Slash] = 63,
	[Enum.KeyCode.Backquote] = 126,
}

local Host = {}

-- 見た目の準備: 夕方前の低めの太陽、霞、にじみ (Web 版の look.js に当たる)。
local function look()
	Lighting.ClockTime = 16
	Lighting.Brightness = 2.6
	Lighting.Ambient = Color3.fromRGB(70, 70, 82)
	Lighting.OutdoorAmbient = Color3.fromRGB(140, 140, 152)
	Lighting.EnvironmentDiffuseScale = 0.6
	Lighting.EnvironmentSpecularScale = 0.8
	local atmosphere = Instance.new("Atmosphere")
	atmosphere.Density = 0.28
	atmosphere.Offset = 0.1
	atmosphere.Color = Color3.fromRGB(199, 212, 230)
	atmosphere.Decay = Color3.fromRGB(110, 122, 145)
	atmosphere.Glare = 0.3
	atmosphere.Haze = 1.2
	atmosphere.Parent = Lighting
	local bloom = Instance.new("BloomEffect")
	bloom.Intensity = 0.5
	bloom.Size = 24
	bloom.Threshold = 1.6
	bloom.Parent = Lighting
	local grade = Instance.new("ColorCorrectionEffect")
	grade.Saturation = 0.12
	grade.Contrast = 0.08
	grade.Parent = Lighting
	local rays = Instance.new("SunRaysEffect")
	rays.Intensity = 0.06
	rays.Parent = Lighting
end

-- Roblox の標準の表示と操作を止める (画面の文字とボタンはすべて App が出す)。
local function quiet(player: Player)
	for _, kind in { Enum.CoreGuiType.Backpack, Enum.CoreGuiType.Health, Enum.CoreGuiType.EmotesMenu, Enum.CoreGuiType.PlayerList } do
		pcall(function()
			StarterGui:SetCoreGuiEnabled(kind, false)
		end)
	end
	task.spawn(function()
		local ok, module = pcall(function()
			return require(player:WaitForChild("PlayerScripts"):WaitForChild("PlayerModule") :: ModuleScript) :: any
		end)
		if ok and module then
			module:GetControls():Disable()
		end
	end)
end

function Host.run(logic: any, options: { [string]: any })
	local player = Players.LocalPlayer
	local camera = workspace.CurrentCamera
	quiet(player)
	look()
	local root = Instance.new("Folder")
	root.Name = "Game"
	root.Parent = workspace
	local gui = Instance.new("ScreenGui")
	gui.Name = "Game"
	gui.IgnoreGuiInset = true
	gui.ResetOnSpawn = false
	gui.ZIndexBehavior = Enum.ZIndexBehavior.Sibling
	gui.Parent = player:WaitForChild("PlayerGui")

	local available = Text.available(logic)
	local lang = Text.language(available)
	local byId, byKey = Text.load(logic, lang, options.texts)
	local sounds, songs = {}, {}
	for id = 0, logic.sound_count() - 1 do
		sounds[id] = logic.sound_name(id)
	end
	for id = 0, logic.song_count() - 1 do
		songs[id] = logic.song_name(id)
	end

	local app = logic.new_app(options.avatar == true)
	local function send(kind: number, a: number?, b: number?, c: number?)
		logic.app_event(app, kind, a or 0, b or 0, c or 0)
	end
	local saved = Save.fetch()

	local host = {
		app = app,
		root = root,
		gui = gui,
		texts = byKey,
		stage = Stage.new(root, options.materials),
		models = if options.models then options.models.new(root) else nil,
		audio = Audio.new(sounds, songs),
		send = send,
	}
	-- 画面の座標 (画面の高さを 1000 とした単位)。point は viewport の px。
	local function units(point: Vector2): (number, number)
		local height = camera.ViewportSize.Y
		return math.floor(point.X / height * 1000 + 0.5), math.floor(point.Y / height * 1000 + 0.5)
	end
	-- ボタンを押した時も、ほかの host と同じく pointer_move を先に送る。
	host.overlay = Overlay.new(gui, byId, function(id: number)
		send(EVENT.pointerMove, units(UserInputService:GetMouseLocation()))
		send(EVENT.button, id)
	end, options.font)
	host.overlay.lang = Text.number(lang)
	-- Roblox は細かい飾り (線や小さな粒) を半分にする (GUI と Part の書き換えが重い)。共有と画像はまだ無い。
	send(EVENT.detail, 1)
	send(EVENT.feature, (if options.onNote then 512 else 0) + Rumble.FEATURE)
	for slot, value in saved do
		send(EVENT.load, slot, value)
	end
	Save.onResult(function(result: number, slot: number, count: number)
		send(EVENT.saveResult, result, slot, count)
	end)
	send(EVENT.language, Text.number(lang))
	Widths.send(send, Text.number(lang), byId, logic.text_count())
	-- 言語を替える (表の無い言語なら Roblox の言語に戻す)。次のフレームからその表で引き、event_language を送る。
	local function useLanguage(value: number)
		local wanted = Text.CODES[value] or ""
		local next = if available[wanted] then wanted else Text.language(available)
		if next ~= lang then
			lang = next
			byId, byKey = Text.load(logic, lang, options.texts)
			host.texts = byKey
			host.overlay.byId = byId
			host.overlay.lang = Text.number(lang)
			Widths.send(send, Text.number(lang), byId, logic.text_count())
		end
		send(EVENT.language, Text.number(lang))
	end

	-- 指かマウスかが変わった時に知らせる (GUI の上の操作でも)。
	local pointerKind = -1
	local pressed = 0
	local function tellPointerKind(kind)
		local now = if kind == Enum.UserInputType.Touch then 1 else 0
		if now ~= pointerKind then
			pointerKind = now
			send(EVENT.pointerKind, now)
		end
	end
	UserInputService.InputBegan:Connect(function(input)
		local kind = input.UserInputType
		if kind == Enum.UserInputType.MouseButton1 or kind == Enum.UserInputType.Touch then
			pressed = 1
			tellPointerKind(kind)
		end
	end)
	UserInputService.InputBegan:Connect(function(input, processed)
		if processed then
			return
		end
		local kind = input.UserInputType
		if kind == Enum.UserInputType.MouseButton1 or kind == Enum.UserInputType.Touch then
			-- input.Position は画面の上の帯 (inset) を除いた座標。WorldToViewportPoint に合わせる。
			local inset = GuiService:GetGuiInset()
			local x, y = units(Vector2.new(input.Position.X, input.Position.Y) + inset)
			send(EVENT.pointerMove, x, y, 1)
			send(EVENT.pointerDown, x, y)
		elseif kind == Enum.UserInputType.Keyboard then
			local shift = UserInputService:IsKeyDown(Enum.KeyCode.LeftShift) or UserInputService:IsKeyDown(Enum.KeyCode.RightShift)
			local code = if shift and SHIFTED[input.KeyCode] then SHIFTED[input.KeyCode] else KEYS[input.KeyCode]
			if code then
				local alt = UserInputService:IsKeyDown(Enum.KeyCode.LeftAlt) or UserInputService:IsKeyDown(Enum.KeyCode.RightAlt)
				local ctrl = UserInputService:IsKeyDown(Enum.KeyCode.LeftControl) or UserInputService:IsKeyDown(Enum.KeyCode.RightControl)
				local meta = UserInputService:IsKeyDown(Enum.KeyCode.LeftMeta) or UserInputService:IsKeyDown(Enum.KeyCode.RightMeta)
				send(EVENT.key, code, (if shift then 1 else 0) + (if alt then 2 else 0) + (if ctrl then 4 else 0) + (if meta then 8 else 0))
			end
		end
	end)
	-- 離した合図と、押している間の動きは、GUI の上でも送る (ボタンの上で離しても、ドラッグの終わりが届くように)。
	UserInputService.InputEnded:Connect(function(input)
		local kind = input.UserInputType
		if kind == Enum.UserInputType.MouseButton1 or kind == Enum.UserInputType.Touch then
			pressed = 0
			tellPointerKind(kind)
			local inset = GuiService:GetGuiInset()
			local x, y = units(Vector2.new(input.Position.X, input.Position.Y) + inset)
			send(EVENT.pointerUp, x, y, 0)
		end
	end)
	UserInputService.InputChanged:Connect(function(input)
		local kind = input.UserInputType
		if kind == Enum.UserInputType.MouseMovement or kind == Enum.UserInputType.Touch then
			tellPointerKind(kind)
			local inset = GuiService:GetGuiInset()
			local x, y = units(Vector2.new(input.Position.X, input.Position.Y) + inset)
			send(EVENT.pointerMove, x, y, pressed)
		end
	end)

	local pads = {}
	for slot = 1, #PAD_SLOTS do
		pads[slot] = { connected = false, kind = 0, down = {}, axes = { 0, 0, 0, 0 } }
	end
	local rumble = Rumble.new(HapticService, PAD_SLOTS, function(slot: number): boolean
		return pads[slot + 1] ~= nil and pads[slot + 1].connected
	end, os.clock)
	local function pollPads()
		for slot, gamepad in PAD_SLOTS do
			local was = pads[slot]
			local index = slot - 1
			if not UserInputService:GetGamepadConnected(gamepad) then
				if was.connected then
					for k = 1, #PAD_BUTTONS do
						if was.down[k] then
							was.down[k] = false
							send(EVENT.padUp, k - 1, index)
						end
					end
					for k = 1, 4 do
						if was.axes[k] ~= 0 then
							was.axes[k] = 0
							send(EVENT.padAxis, k - 1, 0, index)
						end
					end
					was.connected = false
					send(EVENT.padConnect, index, 0, was.kind)
				end
				continue
			end
			if not was.connected then
				was.connected = true
				was.kind = if UserInputService:GetStringForKeyCode(Enum.KeyCode.ButtonA) == "ButtonCross" then 2 else 1
				rumble.used(index)
				send(EVENT.padConnect, index, 1, was.kind)
			end
			for k, code in PAD_BUTTONS do
				local down = UserInputService:IsGamepadButtonDown(gamepad, code)
				if down ~= (was.down[k] == true) then
					was.down[k] = down
					if down then
						rumble.used(index)
					end
					send(if down then EVENT.padDown else EVENT.padUp, k - 1, index)
				end
			end
			local sticks: { [Enum.KeyCode]: Vector3 } = {}
			for _, input in UserInputService:GetGamepadState(gamepad) do
				sticks[input.KeyCode] = input.Position
			end
			local lx, ly = padStick(sticks[Enum.KeyCode.Thumbstick1])
			local rx, ry = padStick(sticks[Enum.KeyCode.Thumbstick2])
			local axes = { lx, ly, rx, ry }
			for k = 1, 4 do
				if axes[k] ~= was.axes[k] then
					was.axes[k] = axes[k]
					if axes[k] ~= 0 then
						rumble.used(index)
					end
					send(EVENT.padAxis, k - 1, axes[k], index)
				end
			end
		end
	end

	local nowTold = -1
	local function tellNow()
		local now = DateTime.now()
		local seconds = now.UnixTimestamp
		if seconds == nowTold then
			return
		end
		nowTold = seconds
		local wall = now:ToLocalTime()
		local shifted = DateTime.fromUniversalTime(wall.Year, wall.Month, wall.Day, wall.Hour, wall.Minute, wall.Second)
		send(EVENT.now, seconds, math.floor((shifted.UnixTimestamp - seconds) / 60 + 0.5))
	end

	local musicTold = -1
	local function tellMusic()
		if not app.frame.sound.watch then
			return
		end
		local song, ms = host.audio:position()
		if song < 0 and musicTold < 0 then
			return
		end
		musicTold = song
		send(EVENT.music, song, ms)
	end

	local aspect = -1
	local pixelsTold = -1
	RunService.RenderStepped:Connect(function(frameDt)
		tellNow()
		tellMusic()
		pollPads()
		local size = camera.ViewportSize
		local wide = math.floor(size.X / size.Y * 1000 + 0.5)
		if wide ~= aspect then
			aspect = wide
			send(EVENT.aspect, wide)
		end
		local pixelsWide = math.floor(size.X + 0.5)
		local pixelsHigh = math.floor(size.Y + 0.5)
		if pixelsWide * 100000 + pixelsHigh ~= pixelsTold and pixelsWide > 0 and pixelsHigh > 0 then
			pixelsTold = pixelsWide * 100000 + pixelsHigh
			send(EVENT.stagePixels, pixelsWide, pixelsHigh)
		end
		if UserInputService.MouseEnabled then
			send(EVENT.pointerMove, units(UserInputService:GetMouseLocation()))
		end
		if options.beforeFrame then
			options.beforeFrame(send, host)
		end
		logic.app_frame(app, math.floor(math.min(frameDt, 0.1) * 1000000 + 0.5))
		local frame = app.frame
		local scene = frame.scene
		host.stage:show(scene)
		if host.models then
			host.models:show(scene)
		end
		host.overlay:show(frame.overlay, size)
		host.audio:play(frame.sound)
		camera.CameraType = Enum.CameraType.Scriptable
		local eye = Vector3.new(scene.eye[1], scene.eye[2], scene.eye[3]) * MM
		local target = Vector3.new(scene.target[1], scene.target[2], scene.target[3]) * MM
		-- 3D を使わないゲーム (2D だけで描く) はカメラを置かない (目と見る先が同じで向きが決まらない)。
		if eye ~= target then
			camera.CFrame = CFrame.lookAt(eye, target)
			camera.FieldOfView = math.deg(scene.fov / 1000)
		end
		local notes = frame.notes
		if not notes.delivered then
			local list = {}
			for k = 1, notes.count do
				list[k] = { notes.kind[k], notes.a[k], notes.b[k], notes.c[k] }
			end
			notes.sent = true
			notes.delivered = true
			frame.sent = true
			local changes = nil
			local firstSlot = -1
			local saveCount = 0
			for k = 1, #list do
				local item = list[k]
				local kind = item[1]
				if kind == NOTE_SAVE then
					if Save.ok(item[2], item[3]) then
						changes = changes or {}
						changes[item[2]] = item[3]
						if firstSlot < 0 then
							firstSlot = item[2]
						end
						saveCount += 1
					end
				elseif kind == NOTE_LANGUAGE then
					useLanguage(item[2])
				elseif kind == NOTE_PHOTO then
					send(EVENT.photo, item[2], 1)
				elseif kind < 1000 and options.onNote then
					options.onNote(kind, item[2], item[3], item[4], host)
				end
			end
			if changes then
				Save.putAll(changes, firstSlot, saveCount)
			end
			rumble.frame(list)
		else
			frame.sent = true
			rumble.frame(nil)
		end
		if options.afterFrame then
			options.afterFrame(app, host)
		end
	end)
	return host
end

return Host
