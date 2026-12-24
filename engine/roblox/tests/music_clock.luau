-- Audio:position() (event_music の番号と位置): 鳴っている土台の Sound の TimePosition を ms で返し、読めていない曲・
-- 上の層だけの曲・cut_music の後・鳴っていない間は -1 を返すことを luau CLI で確かめる。

local failures = 0
local function check(ok: boolean, what: string)
	if not ok then
		failures += 1
		print("FAIL: " .. what)
	end
end

local made: { [string]: any } = {}

local function makeSound(name: string)
	local self = { Name = name, Volume = 0.5, PlaybackSpeed = 1, IsLoaded = false, IsPlaying = false, TimePosition = 0 }
	function self:IsA(kind: string)
		return kind == "Sound"
	end
	function self:Clone()
		made[name] = makeSound(name)
		return made[name]
	end
	function self:Play()
		self.IsPlaying = true
	end
	function self:Destroy()
		self.IsPlaying = false
	end
	return self
end

local soundsFolder = { children = { bgm_day = makeSound("bgm_day"), bgm_day_top = makeSound("bgm_day_top"), bgm_night_top = makeSound("bgm_night_top") } }
function soundsFolder:FindFirstChild(name: string)
	return self.children[name]
end
local services = {
	ReplicatedStorage = {
		FindFirstChild = function(_, name: string)
			return if name == "Sounds" then soundsFolder else nil
		end,
	},
	SoundService = {},
	TweenService = {
		Create = function()
			return { Play = function() end }
		end,
	},
}
local game = {
	GetService = function(_, name: string)
		return services[name]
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
}

local Audio = require("../src/Audio")

local function frame(song: number, muted: boolean, cut: boolean)
	return { count = 0, id = {}, gain = {}, pitch = {}, song = song, cut = cut, rate = 1000, layer = 0, muted = muted, music_gain = 1000, sent = false, delivered = false }
end

local audio = Audio.new({}, { [0] = "day", [1] = "night" })

local function at(song: number, ms: number, what: string)
	local gotSong, gotMs = audio:position()
	check(gotSong == song and gotMs == ms, what .. " (" .. gotSong .. ", " .. gotMs .. ")")
end

at(-1, 0, "曲を頼む前")
audio:play(frame(0, false, false))
at(-1, 0, "読めていない曲は鳴っていない")
made.bgm_day.IsLoaded = true
at(0, 0, "読めたら曲の頭")
made.bgm_day.TimePosition = 1.2345
made.bgm_day_top.TimePosition = 0.5
at(0, 1234, "土台の位置")
audio:play(frame(0, true, false))
at(0, 1234, "消音の間も同じ")
made.bgm_day.TimePosition = 0.01
at(0, 10, "繰り返しで頭へ戻る")
audio:play(frame(1, false, false))
made.bgm_night_top.IsLoaded = true
at(-1, 0, "土台の無い曲")
audio:play(frame(0, false, false))
made.bgm_day.IsLoaded = true
at(0, 0, "替えた曲の頭")
audio:play(frame(-1, false, true))
at(-1, 0, "cut_music の後")

if failures > 0 then
	error(failures .. " failures")
end
print("music_clock (roblox): ok")
