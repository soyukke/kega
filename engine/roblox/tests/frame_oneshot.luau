-- Audio.luau と Host.luau が、open_frame / close_frame を呼び忘れたゲームでもワンショット出力 (効果音・cut・notes) を
-- 再送しないことと、notes 処理中に再入で積まれた次フレームの note を失わないことを luau CLI で確かめる。

local failures = 0
local function check(ok: boolean, what: string)
	if not ok then
		failures += 1
		print("FAIL: " .. what)
	end
end

local playedSfx: { { name: string, volume: number, speed: number } } = {}
local startedMusic: { string } = {}
local stoppedFades: { number } = {}
local savedBatches: { { changes: { [number]: number }, firstSlot: number, count: number } } = {}
local noteCalls: { { number } } = {}
local renderCallback: ((number) -> ())? = nil

local function makeSound(name: string)
	local self = {
		Name = name,
		Volume = 1,
		PlaybackSpeed = 1,
		Looped = false,
		PlayOnRemove = true,
		Parent = nil :: any,
		destroyed = false,
		Ended = {
			Once = function(_, _fn) end,
		},
	}
	function self:IsA(kind: string)
		return kind == "Sound"
	end
	function self:Clone()
		return makeSound(self.Name)
	end
	function self:Play()
		if self.Looped then
			table.insert(startedMusic, self.Name)
		else
			table.insert(playedSfx, { name = self.Name, volume = self.Volume, speed = self.PlaybackSpeed })
		end
	end
	function self:Destroy()
		self.destroyed = true
	end
	return self
end

local soundsFolder = {
	children = {
		ui = makeSound("ui"),
		pop = makeSound("pop"),
		bgm_main = makeSound("bgm_main"),
	},
}
function soundsFolder:FindFirstChild(name: string)
	return self.children[name]
end

local replicatedStorage = {}
function replicatedStorage:FindFirstChild(name: string)
	if name == "Sounds" then
		return soundsFolder
	end
	return nil
end

local SoundService = {}
local TweenService = {
	Create = function(_, _target, info, _props)
		return {
			Play = function()
				table.insert(stoppedFades, info)
			end,
		}
	end,
}
local TweenInfo = {
	new = function(fade: number)
		return fade
	end,
}
local task = {
	delay = function(_fade, fn)
		fn()
	end,
	spawn = function(fn, ...)
		fn(...)
	end,
}
local Enum = {
	UserInputType = {
		Gamepad1 = 1,
		Gamepad2 = 2,
		Gamepad3 = 3,
		Gamepad4 = 4,
		Touch = 10,
		MouseButton1 = 11,
		MouseMovement = 12,
		Keyboard = 13,
	},
	KeyCode = {
		ButtonA = 1,
		ButtonB = 2,
		ButtonX = 3,
		ButtonY = 4,
		ButtonL1 = 5,
		ButtonR1 = 6,
		ButtonL2 = 7,
		ButtonR2 = 8,
		ButtonSelect = 9,
		ButtonStart = 10,
		ButtonL3 = 11,
		ButtonR3 = 12,
		DPadUp = 13,
		DPadDown = 14,
		DPadLeft = 15,
		DPadRight = 16,
		Space = 32,
		Return = 13,
		Escape = 27,
		Backspace = 8,
		Delete = 127,
		Left = 37,
		Up = 38,
		Right = 39,
		Down = 40,
		Zero = 48,
		One = 49,
		Two = 50,
		Three = 51,
		Four = 52,
		Five = 53,
		Six = 54,
		Seven = 55,
		Eight = 56,
		Nine = 57,
		Period = 46,
		Comma = 44,
		Slash = 47,
		Semicolon = 59,
		LeftBracket = 91,
		RightBracket = 93,
		BackSlash = 92,
		Minus = 45,
		Equals = 61,
		Backquote = 96,
		Colon = 58,
		Dollar = 36,
		At = 64,
		Quote = 34,
		Thumbstick1 = 100,
		Thumbstick2 = 101,
		LeftShift = 102,
		RightShift = 103,
		LeftAlt = 104,
		RightAlt = 105,
		LeftControl = 106,
		RightControl = 107,
		LeftMeta = 108,
		RightMeta = 109,
	},
	CoreGuiType = { Backpack = 1, Health = 2, EmotesMenu = 3, PlayerList = 4 },
	ZIndexBehavior = { Sibling = 1 },
	CameraType = { Scriptable = 1 },
}
for k = 0, 25 do
	Enum.KeyCode[string.char(65 + k)] = 65 + k
end

local Vector2 = {
	new = function(x: number, y: number)
		return { X = x, Y = y }
	end,
}
local Vector3 = {
	new = function(x: number, y: number, z: number)
		return setmetatable({ X = x, Y = y, Z = z }, {
			__mul = function(a, b)
				return { X = a.X * b, Y = a.Y * b, Z = a.Z * b }
			end,
			__eq = function(a, b)
				return a.X == b.X and a.Y == b.Y and a.Z == b.Z
			end,
		})
	end,
}
local Color3 = {
	fromRGB = function(r, g, b)
		return { r, g, b }
	end,
}
local CFrame = {
	lookAt = function(a, b)
		return { a, b }
	end,
}
local Instance = {
	new = function(class: string)
		return { ClassName = class }
	end,
}
local workspace = {
	CurrentCamera = {
		ViewportSize = { X = 1280, Y = 720 },
		CameraType = 0,
		CFrame = nil,
		FieldOfView = 70,
	},
}
local signalStub = {
	Connect = function() end,
}
local inputBegan: ((any, boolean) -> ())? = nil
local keysDown: { [number]: boolean } = {}
local services = {
	ReplicatedStorage = replicatedStorage,
	SoundService = SoundService,
	TweenService = TweenService,
	Players = {
		LocalPlayer = {
			WaitForChild = function()
				return {}
			end,
		},
	},
	RunService = {
		RenderStepped = {
			Connect = function(_, fn)
				renderCallback = fn
			end,
		},
	},
	UserInputService = {
		InputBegan = {
			Connect = function(_, fn)
				inputBegan = fn
			end,
		},
		IsKeyDown = function(_, key: number)
			return keysDown[key] == true
		end,
		InputEnded = signalStub,
		InputChanged = signalStub,
		MouseEnabled = false,
		GetGamepadConnected = function()
			return false
		end,
		GetMouseLocation = function()
			return { X = 0, Y = 0 }
		end,
	},
	GuiService = {
		GetGuiInset = function()
			return { X = 0, Y = 0 }
		end,
	},
	StarterGui = {
		SetCoreGuiEnabled = function() end,
	},
	Lighting = {},
	HapticService = {
		IsVibrationSupported = function()
			return false
		end,
	},
}
local nowSent: { number } = {}
local keysSent: { { number } } = {}
local DateTime = {
	now = function()
		return {
			UnixTimestamp = 1795412700,
			ToLocalTime = function()
				return { Year = 2026, Month = 11, Day = 23, Hour = 14, Minute = 5, Second = 0 }
			end,
		}
	end,
	fromUniversalTime = function(year: number, month: number, day: number, hour: number, minute: number, second: number)
		check(year == 2026 and month == 11 and day == 23 and hour == 14 and minute == 5 and second == 0, "Host: 地域の日時を UTC として読み直す")
		return { UnixTimestamp = 1795412700 + 540 * 60 }
	end,
}
local game = {
	GetService = function(_, name: string)
		return services[name]
	end,
}

local Audio = require("../src/Audio")
local Rumble = require("../src/Rumble")
local Widths = require("../src/Widths")

-- 1. Audio:play単体: delivered が立ったら同じ sound で再鳴動・再 cut しないが、BGM の rate・muted は更新される。
do
	local audio = Audio.new({ [0] = "ui", [1] = "pop" }, { [0] = "main" })
	local s = {
		count = 1,
		id = { 0 },
		gain = { 1000 },
		pitch = { 1000 },
		song = 0,
		cut = false,
		rate = 1000,
		layer = 0,
		muted = false,
		music_gain = 1000,
		sent = false,
		delivered = false,
	}
	audio:play(s)
	check(#playedSfx == 1 and playedSfx[1].name == "ui", "Audio: 初回に効果音が 1 回鳴る")
	check(s.sent == true and s.delivered == true, "Audio: 送出後に sent と delivered が立つ")
	check(#startedMusic == 1, "Audio: BGM が始まる")

	-- close_frame も open_frame も呼ばれず次フレームへ進んでも効果音は鳴らないが、rate 更新は効く。
	s.rate = 1500
	audio:play(s)
	audio:play(s)
	check(#playedSfx == 1, "Audio: delivered のまま次フレームへ進んでも効果音は再鳴動しない")
	check(audio.playing[1].PlaybackSpeed == 1.5, "Audio: 継続状態の rate 更新は反映される")

	-- cut_music は 1 回だけテープ停止し、次フレーム以降に再送されない。
	s.count = 0
	s.cut = true
	s.song = -1
	s.sent = false
	s.delivered = false
	local beforeStops = #stoppedFades
	audio:play(s)
	check(#stoppedFades == beforeStops + 1 and stoppedFades[#stoppedFades] == 0.75, "Audio: cut が 1 回だけ発動する")
	audio:play(s)
	audio:play(s)
	check(#stoppedFades == beforeStops + 1, "Audio: cut が次フレーム以降に再発動しない")
end

-- 2. Host.run の RenderStepped ループ: open_frame / close_frame を呼び忘れても SFX・cut・notes が再送されない。
local parentStubs = {
	Units = { MM = 1 / 1000 },
	Stage = {
		new = function()
			return { show = function() end }
		end,
	},
	Overlay = {
		new = function()
			return { show = function() end, lang = 1, byId = {} }
		end,
	},
	Audio = Audio,
	Rumble = Rumble,
	Widths = Widths,
	Text = {
		CODES = { [1] = "ja", [2] = "en" },
		available = function()
			return { ja = true, en = true }
		end,
		language = function()
			return "ja"
		end,
		load = function()
			return {}, {}
		end,
		number = function(code: string)
			return if code == "en" then 2 else 1
		end,
	},
	Save = {
		fetch = function()
			return {}
		end,
		onResult = function() end,
		ok = function(slot: number, value: number)
			return slot >= 0 and slot < 8192 and math.abs(value) < 2 ^ 31
		end,
		putAll = function(changes, firstSlot, count)
			table.insert(savedBatches, { changes = changes, firstSlot = firstSlot, count = count })
		end,
	},
}
local script = { Parent = parentStubs }
local originalRequire = require
local function require(target: any)
	if target == parentStubs.Units or target == parentStubs.Stage or target == parentStubs.Overlay or target == parentStubs.Audio or target == parentStubs.Text or target == parentStubs.Save or target == parentStubs.Rumble or target == parentStubs.Widths then
		return target
	end
	return originalRequire(target)
end

local Host = require("../src/Host")

playedSfx = {}
startedMusic = {}
stoppedFades = {}
savedBatches = {}
noteCalls = {}

local function openSound(s)
	if not s.sent and not s.delivered then
		return
	end
	s.count = 0
	s.cut = false
	s.sent = false
	s.delivered = false
end

local function openNotes(n)
	if not n.sent and not n.delivered then
		return
	end
	n.count = 0
	n.sent = false
	n.delivered = false
end

local function addSound(s, id: number)
	openSound(s)
	s.count += 1
	s.id[s.count] = id
	s.gain[s.count] = 1000
	s.pitch[s.count] = 1000
end

local function addNote(n, kind: number, a: number, b: number, c: number)
	openNotes(n)
	n.count += 1
	n.kind[n.count] = kind
	n.a[n.count] = a
	n.b[n.count] = b
	n.c[n.count] = c
end

local eventsSeen = 0
local reentrantSent = false
local logic = {
	text_count = function()
		return 0
	end,
	sound_count = function()
		return 2
	end,
	sound_name = function(id: number)
		return if id == 0 then "ui" else "pop"
	end,
	song_count = function()
		return 1
	end,
	song_name = function()
		return "main"
	end,
	new_app = function()
		return {
			frame = {
				scene = { eye = { 0, 0, 0 }, target = { 0, 0, 0 }, fov = 1000 },
				overlay = { count = 0 },
				sound = { count = 0, id = {}, gain = {}, pitch = {}, song = -1, cut = false, rate = 1000, layer = 0, muted = false, music_gain = 1000, sent = false, delivered = false },
				notes = { count = 0, kind = {}, a = {}, b = {}, c = {}, sent = false, delivered = false },
				sent = false,
			},
		}
	end,
	app_event = function(app, kind: number, a: number, _b: number, _c: number)
		eventsSeen += 1
		if kind == 1 then
			table.insert(keysSent, { a, _b })
		end
		if kind == 34 then
			table.insert(nowSent, a * 10000 + _b)
		end
		if kind == 99 then
			-- open_frame を呼び忘れて直接 note / play を積む。
			addSound(app.frame.sound, 1)
			addNote(app.frame.notes, 7, a, 0, 0)
		end
	end,
	app_frame = function(_app, _micros: number)
		-- open_frame も clear_frame も close_frame も呼び忘れた極端なケース。
	end,
}

local host = Host.run(logic, {
	onNote = function(kind: number, a: number, b: number, c: number, h: any)
		table.insert(noteCalls, { kind, a, b, c })
		if kind == 5 and not reentrantSent then
			reentrantSent = true
			h.send(99, 42, 0, 0)
		end
	end,
})

check(renderCallback ~= nil, "Host: RenderStepped が登録される")
local step = renderCallback :: (number) -> ()
-- Frame 1: 効果音・NOTE_SAVE・NOTE_LANGUAGE・カスタム note(5) を積み、open_frame/close_frame なしで描画。
addSound(host.app.frame.sound, 0)
addNote(host.app.frame.notes, 1001, 0, 123, 0)
addNote(host.app.frame.notes, 1005, 2, 0, 0)
addNote(host.app.frame.notes, 5, 1, 2, 3)

step(0.016)
check(#playedSfx == 1 and playedSfx[1].name == "ui", "Host Frame 1: ui が 1 回鳴る")
check(#savedBatches == 1 and savedBatches[1].changes[0] == 123, "Host Frame 1: NOTE_SAVE が 1 回送られる")
check(#noteCalls == 1 and noteCalls[1][1] == 5, "Host Frame 1: onNote(5) が 1 回呼ばれる")

-- Frame 2: onNote(5) 内の再入 h.send(99, 42) が積んだ効果音(pop)と note(7, 42) だけが届き、Frame 1 の分は再送されない。
step(0.016)
check(#playedSfx == 2 and playedSfx[2].name == "pop", "Host Frame 2: 再入で積んだ pop が 1 回だけ鳴り、ui は再送されない")
check(#savedBatches == 1, "Host Frame 2: NOTE_SAVE は再送されない")
check(#noteCalls == 2 and noteCalls[2][1] == 7 and noteCalls[2][2] == 42, "Host Frame 2: 再入で積んだ note(7, 42) が失われず届く")

-- Frame 3..7: 無操作フレームを 5 回進めても何も再送されない。
for _ = 1, 5 do
	step(0.016)
end
check(#playedSfx == 2, "Host Frame 3..7: 効果音が再送されない (" .. #playedSfx .. ")")
check(#savedBatches == 1, "Host Frame 3..7: NOTE_SAVE が再送されない")
check(#noteCalls == 2, "Host Frame 3..7: onNote が再送されない (" .. #noteCalls .. ")")
check(#nowSent == 1 and nowSent[1] == 1795412700 * 10000 + 540, "Host: event_now (34) は秒が変わった時だけ、UNIX 秒と時差の分で送る (" .. #nowSent .. ")")

check(inputBegan ~= nil, "Host: InputBegan が登録される")
local began = inputBegan :: (any, boolean) -> ()
for _, row in
	{
		{ Enum.KeyCode.Z, 0, 90, 0 },
		{ Enum.KeyCode.Z, Enum.KeyCode.LeftShift, 90, 1 },
		{ Enum.KeyCode.Z, Enum.KeyCode.RightAlt, 90, 2 },
		{ Enum.KeyCode.Z, Enum.KeyCode.LeftControl, 90, 4 },
		{ Enum.KeyCode.Z, Enum.KeyCode.RightMeta, 90, 8 },
		{ Enum.KeyCode.Delete, 0, 127, 0 },
		{ Enum.KeyCode.Delete, Enum.KeyCode.RightControl, 127, 4 },
	}
do
	table.clear(keysSent)
	table.clear(keysDown)
	keysDown[row[2]] = true
	began({ UserInputType = Enum.UserInputType.Keyboard, KeyCode = row[1] }, false)
	local got = keysSent[1] or {}
	check(#keysSent == 1 and got[1] == row[3] and got[2] == row[4], `Host: event_key は {row[3]} {row[4]} ({got[1]} {got[2]})`)
end

if failures > 0 then
	error(failures .. " failures")
end
print("frame_oneshot (roblox): ok")
