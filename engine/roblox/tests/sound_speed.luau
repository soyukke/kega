-- Audio.luau の全部の音の再生速度 (sound_speed): 鳴っている効果音・ループ・BGM の PlaybackSpeed に速さを掛け、
-- フレームごとに寄せ (sound_loops.kizu と同じ 0.35)、終わった効果音は忘れることを luau CLI で確かめる。

local failures = 0
local function check(ok: boolean, what: string)
	if not ok then
		failures += 1
		print("FAIL: " .. what)
	end
end

local made: { any } = {}

local function makeSound(name: string)
	local self = {
		Name = name,
		Volume = 0.5,
		PlaybackSpeed = 1,
		Looped = false,
		PlayOnRemove = true,
		Parent = nil :: any,
		destroyed = false,
		played = 0,
		ended = nil :: any,
	}
	self.Ended = {
		Once = function(_, fn)
			self.ended = fn
		end,
	}
	function self:IsA(kind: string)
		return kind == "Sound"
	end
	function self:Clone()
		local copy = makeSound(self.Name)
		copy.Volume = self.Volume
		table.insert(made, copy)
		return copy
	end
	function self:Play()
		self.played += 1
	end
	function self:Destroy()
		self.destroyed = true
	end
	return self
end

local soundsFolder = { children = { hum = makeSound("hum"), wind = makeSound("wind") } }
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

local function frame(speed: number, play: boolean, song: number)
	local s = { count = if play then 1 else 0, id = { 0 }, gain = { 1000 }, pitch = { 1500 }, song = song, cut = false, rate = 1000, layer = 0, muted = false, music_gain = 1000, sent = false, delivered = false, loop_id = {}, loop_gain = {}, loop_pitch = {}, speed = speed }
	for slot = 1, 8 do
		s.loop_id[slot] = if slot == 1 then 1 else -1
		s.loop_gain[slot] = if slot == 1 then 1000 else 0
		s.loop_pitch[slot] = 1200
	end
	return s
end

local function near(a: number, b: number): boolean
	return math.abs(a - b) < 0.002
end

soundsFolder.children.bgm_tune = makeSound("bgm_tune")
local audio = Audio.new({ [0] = "hum", [1] = "wind" }, { [0] = "tune" })

audio:play(frame(1000, true, 0))
local effect, song, loop
for _, sound in made do
	if sound.Name == "hum" then
		effect = sound
	elseif sound.Name == "bgm_tune" then
		song = sound
	elseif sound.Name == "wind" then
		loop = sound
	end
end
check(effect ~= nil and song ~= nil and loop ~= nil, "効果音・BGM・ループが鳴る")
check(near(effect.PlaybackSpeed, 1.5) and near(song.PlaybackSpeed, 1) and near(loop.PlaybackSpeed, 1.2), "1.0 では今と同じ高さ")

audio:play(frame(450, false, 0))
check(effect.PlaybackSpeed < 1.5 and effect.PlaybackSpeed > 0.675, "鳴っている効果音にもすぐ効き、寄せる (" .. effect.PlaybackSpeed .. ")")
for _ = 1, 40 do
	audio:play(frame(450, false, 0))
end
check(near(effect.PlaybackSpeed, 0.675) and near(song.PlaybackSpeed, 0.45) and near(loop.PlaybackSpeed, 0.54), "0.45 で効果音・BGM・ループが pitch × 速さになる")
check(audio.speed == 0.45, "目標に着く")

local last = audio.speed
local smooth = true
for i = 1, 60 do
	local target = if i % 2 == 0 then 1000 else 450
	audio:play(frame(target, false, 0))
	if math.abs(audio.speed - last) > 0.55 * 0.35 + 1e-9 then
		smooth = false
	end
	last = audio.speed
end
check(smooth, "毎フレーム変えても 1 フレームに差の 0.35 までしか動かない")

effect.ended()
check(audio.effects[effect] == nil, "終わった効果音は忘れる")
for _ = 1, 40 do
	audio:play(frame(1000, false, 0))
end
check(near(song.PlaybackSpeed, 1) and near(loop.PlaybackSpeed, 1.2) and audio.speed == 1, "1.0 に戻る")

if failures > 0 then
	error(failures .. " failures")
end
print("sound_speed (roblox): ok")
