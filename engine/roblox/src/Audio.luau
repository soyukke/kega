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
	return setmetatable({ sounds = sounds, songs = songs, song = -1, playing = {} :: { Sound }, rate = 1 }, Audio)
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

-- このフレームの音 (o はフレームの sound)。muted なら効果音は鳴らさず、BGM を消す。
function Audio:play(o)
	local fresh = not o.delivered
	for k = 1, if not fresh or o.muted then 0 else o.count do
		local source = find(self.sounds[o.id[k]] or "")
		if source then
			local sound = source:Clone()
			sound.Volume = source.Volume * o.gain[k] / 1000
			sound.PlaybackSpeed = o.pitch[k] / 1000
			sound.Parent = SoundService
			sound.PlayOnRemove = false
			sound.Ended:Once(function()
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
	local rate = o.rate / 1000
	for k, sound in self.playing do
		sound.PlaybackSpeed = rate
		local source = find(sound.Name)
		local volume = if source then source.Volume else 0.5
		if k == 2 then
			volume *= o.layer / 1000
		end
		volume *= (o.music_gain or 1000) / 1000
		sound.Volume = if o.muted then 0 else volume
	end
	o.sent = true
	o.delivered = true
end

return Audio
