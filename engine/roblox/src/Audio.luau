-- 音のコマンド (engine/kizu/engine/sound.kizu) を鳴らす。ゲームに依存しない。
-- 音は名前で ReplicatedStorage.Sounds の Sound を探して鳴らす (無ければ鳴らさない)。BGM は songs[名前] の Sound を
-- ループで流し、2 本目があれば層として大きさを変える。

local ReplicatedStorage = game:GetService("ReplicatedStorage")
local SoundService = game:GetService("SoundService")
local TweenService = game:GetService("TweenService")

local Audio = {}
Audio.__index = Audio

-- sounds と songs は番号 → 名前。
function Audio.new(sounds: { [number]: string }, songs: { [number]: string })
	return setmetatable({ sounds = sounds, songs = songs, song = -1, playing = {} :: { Sound }, rate = 1, loops = {} :: { [number]: any }, speed = 1, effects = {} :: { [Sound]: number } }, Audio)
end

local function find(name: string): Sound?
	local folder = ReplicatedStorage:FindFirstChild("Sounds")
	local sound = folder and folder:FindFirstChild(name)
	return if sound and sound:IsA("Sound") then sound else nil
end

function Audio:stopMusic(fade: number)
	for _, sound in self.playing do
		TweenService:Create(sound, TweenInfo.new(fade), { Volume = 0, PlaybackSpeed = if fade > 0.5 then 0.1 else sound.PlaybackSpeed }):Play()
		task.delay(fade, function()
			sound:Destroy()
		end)
	end
	self.playing = {}
end

-- 繰り返しの効果音 (loop_set)。slot ごとに Looped の Sound を 1 つ持ち、大きさと高さはフレームごとに少しずつ寄せ、
-- 止める時は消えてから壊す。Mac・Windows の host (engine/kizu/engine/sound_loops.kizu) と同じ寄せ方。
local GLIDE = 0.35

-- 全部の音の再生速度 (sound_speed) をフレームごとに寄せる (sound_loops.kizu の sound_speed_step と同じ)。
-- 速さは音の高さ (pitch・rate) に掛け、0.125..4 に収める (sound_rate と同じ)。
local function rate(pitch: number, speed: number): number
	return math.clamp(pitch * speed, 0.125, 4)
end

function Audio:speedFrame(o): boolean
	local target = (o.speed or 1000) / 1000
	local before = self.speed
	self.speed += (target - self.speed) * GLIDE
	if math.abs(target - self.speed) < 0.0005 then
		self.speed = target
	end
	return self.speed ~= before
end

function Audio:loopFrame(o)
	local ids = o.loop_id
	if not ids then
		return
	end
	for slot = 1, 8 do
		local playing = self.loops[slot]
		local id = ids[slot]
		local name = if id and id >= 0 then self.sounds[id] else nil
		local source = if name then find(name) else nil
		local target = if source and not o.muted then (o.loop_gain[slot] or 0) / 1000 else 0
		local pitch = (o.loop_pitch[slot] or 1000) / 1000
		if playing and (playing.id ~= id or target <= 0) then
			playing.gain += (0 - playing.gain) * GLIDE
			if playing.gain > 0.001 then
				playing.sound.Volume = playing.base * playing.gain
				continue
			end
			playing.sound:Destroy()
			self.loops[slot] = nil
			playing = nil
		end
		if target > 0 and source then
			if not playing then
				local sound = source:Clone()
				sound.Looped = true
				sound.Volume = 0
				sound.PlaybackSpeed = rate(pitch, self.speed)
				sound.Parent = SoundService
				sound:Play()
				playing = { id = id, sound = sound, base = source.Volume, gain = 0, pitch = pitch }
				self.loops[slot] = playing
			end
			playing.gain += (target - playing.gain) * GLIDE
			playing.pitch += (pitch - playing.pitch) * GLIDE
			playing.sound.Volume = playing.base * playing.gain
			playing.sound.PlaybackSpeed = rate(playing.pitch, self.speed)
		end
	end
end

-- このフレームの音 (o はフレームの sound)。muted なら効果音は鳴らさず、BGM を消す。
function Audio:play(o)
	local fresh = not o.delivered
	if self:speedFrame(o) then
		for sound, pitch in self.effects do
			sound.PlaybackSpeed = rate(pitch, self.speed)
		end
	end
	for k = 1, if not fresh or o.muted then 0 else o.count do
		local source = find(self.sounds[o.id[k]] or "")
		if source then
			local sound = source:Clone()
			sound.Volume = source.Volume * o.gain[k] / 1000
			local pitch = o.pitch[k] / 1000
			sound.PlaybackSpeed = rate(pitch, self.speed)
			sound.Parent = SoundService
			sound.PlayOnRemove = false
			self.effects[sound] = pitch
			sound.Ended:Once(function()
				self.effects[sound] = nil
				sound:Destroy()
			end)
			sound:Play()
		end
	end
	if fresh and o.cut then
		-- テープが止まるように音程ごと落とす。
		self:stopMusic(0.75)
		self.song = -1
	end
	if o.song ~= self.song then
		self.song = o.song
		self:stopMusic(0.2)
		local name = self.songs[o.song]
		for layer = 1, 2 do
			local source = find(if layer == 1 then `bgm_{name}` else `bgm_{name}_top`)
			if source then
				local sound = source:Clone()
				sound.Looped = true
				sound.Volume = if layer == 1 then source.Volume else 0
				sound.Parent = SoundService
				sound:Play()
				table.insert(self.playing, sound)
			end
		end
	end
	local speed = rate(o.rate / 1000, self.speed)
	for k, sound in self.playing do
		sound.PlaybackSpeed = speed
		local source = find(sound.Name)
		local volume = if source then source.Volume else 0.5
		if k == 2 then
			volume *= o.layer / 1000
		end
		volume *= (o.music_gain or 1000) / 1000
		sound.Volume = if o.muted then 0 else volume
	end
	self:loopFrame(o)
	o.sent = true
	o.delivered = true
end

function Audio:position(): (number, number)
	local base = self.playing[1]
	if base and base.Name == `bgm_{self.songs[self.song]}` and base.IsLoaded and base.IsPlaying then
		return self.song, math.floor(base.TimePosition * 1000)
	end
	return -1, 0
end

return Audio
