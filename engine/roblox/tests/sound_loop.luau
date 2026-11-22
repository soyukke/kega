-- Audio.luau の繰り返しの効果音 (loop_set): slot ごとに Looped の Sound を 1 つだけ持ち、大きさと高さを寄せ、
-- 呼ばれなかった slot・ミュート・別の音へ替えた slot は消えてから壊すことを luau CLI で確かめる。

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
		Ended = {
			Once = function(_, _fn) end,
		},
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

local function frame(slots: { [number]: { number } }, muted: boolean?)
	local s = { count = 0, id = {}, gain = {}, pitch = {}, song = -1, cut = false, rate = 1000, layer = 0, muted = muted or false, music_gain = 1000, sent = false, delivered = false, loop_id = {}, loop_gain = {}, loop_pitch = {} }
	for slot = 1, 8 do
		local value = slots[slot]
		s.loop_id[slot] = if value then value[1] else -1
		s.loop_gain[slot] = if value then value[2] else 0
		s.loop_pitch[slot] = if value then value[3] else 1000
	end
	return s
end

local audio = Audio.new({ [0] = "hum", [1] = "wind" }, {})

audio:play(frame({ [1] = { 0, 1000, 1500 } }))
check(#made == 1 and made[1].Looped and made[1].played == 1, "1 本目が Looped で 1 回だけ始まる")
local first = made[1]
check(first.Volume > 0 and first.Volume < 0.5, "大きさは 0 から寄せる (" .. first.Volume .. ")")
for _ = 1, 30 do
	audio:play(frame({ [1] = { 0, 1000, 1500 } }))
end
check(#made == 1 and first.played == 1, "毎フレーム送っても作り直さず、二重に鳴らさない")
check(math.abs(first.Volume - 0.5) < 0.01 and math.abs(first.PlaybackSpeed - 1.5) < 0.01, "大きさと高さが目標に着く")

audio:play(frame({ [1] = { 0, 500, 1000 } }))
check(first.Volume < 0.5 and first.Volume > 0.25, "大きさを変えると滑らかに寄る (" .. first.Volume .. ")")

audio:play(frame({}))
check(not first.destroyed and first.Volume > 0 and first.Volume < 0.4, "呼ばれなかった slot はまず小さくする")
for _ = 1, 40 do
	audio:play(frame({}))
end
check(first.destroyed and audio.loops[1] == nil, "呼ばれなかった slot は消えてから壊す")

audio:play(frame({ [2] = { 0, 1000, 1000 } }))
local second = made[#made]
for _ = 1, 30 do
	audio:play(frame({ [2] = { 0, 1000, 1000 } }))
end
audio:play(frame({ [2] = { 1, 1000, 1000 } }))
check(not second.destroyed and #made == 2, "別の音へ替える時は前の音を消してから")
for _ = 1, 40 do
	audio:play(frame({ [2] = { 1, 1000, 1000 } }))
end
check(second.destroyed and made[#made].Name == "wind" and not made[#made].destroyed, "前の音が消えたら次の音が始まる")

for _ = 1, 40 do
	audio:play(frame({ [2] = { 1, 1000, 1000 } }, true))
end
check(made[#made].destroyed and audio.loops[2] == nil, "ミュートで止まる")

local before = #made
audio:play(frame({ [3] = { 7, 1000, 1000 } }))
check(#made == before, "表に無い音は鳴らさない")

if failures > 0 then
	error(failures .. " failures")
end
print("sound_loop (roblox): ok")
