-- コントローラーの振動 (note_rumble)。engine/kizu/engine/rumble.kizu と同じ規則で HapticService:SetMotor を呼ぶ。
-- 1 フレームに同じパッドへ何度出しても最後の値で 1 回だけ送り、長さが切れたら host が止める (モーターは止めるまで回り続ける)。
-- 強いモーターは Large、弱いモーターは Small。振動の無いパッドでは何もしない。

local Rumble = {}

local NOTE_RUMBLE = 1016
local MAX_MS = 5000
local SLOTS = 4
local NONE, PLAY, HALT = 0, 1, 2

Rumble.NOTE = NOTE_RUMBLE
Rumble.FEATURE = 2048

local function clamp(v: number, low: number, high: number): number
	return math.max(low, math.min(high, v))
end

local function trunc(v: number): number
	return if v < 0 then -math.floor(-v) else math.floor(v)
end

function Rumble.weak(packed: number): number
	return clamp(trunc(packed / 10000), 0, 1000)
end

function Rumble.strong(packed: number): number
	return clamp(math.fmod(packed, 10000), 0, 1000)
end

-- 振動を出すパッド (0..3): 番号ならそのパッド、-1 なら最後に使ったパッド (無ければつながっている最初のパッド)。
function Rumble.target(pad: number, connected: (number) -> boolean, last: number): number
	if pad >= 0 then
		return if pad < SLOTS and connected(pad) then pad else -1
	end
	if pad ~= -1 then
		return -1
	end
	if last >= 0 and connected(last) then
		return last
	end
	for slot = 0, SLOTS - 1 do
		if connected(slot) then
			return slot
		end
	end
	return -1
end

-- 鳴らす時・止める時を決める。Roblox のモーターは長さを持たないので、送り直し (top up) はしない。
function Rumble.plan()
	local want = {}
	for slot = 0, SLOTS - 1 do
		want[slot] = { weak = 0, strong = 0, finish = 0, playing = false, playWeak = 0, playStrong = 0 }
	end
	local plan = { want = want }
	function plan.set(slot: number, packed: number, ms: number, now: number)
		local r = want[slot]
		if not r then
			return
		end
		r.weak = Rumble.weak(packed)
		r.strong = Rumble.strong(packed)
		local length = math.min(ms, MAX_MS)
		r.finish = if length <= 0 or r.weak + r.strong == 0 then now else now + length
	end
	function plan.step(slot: number, now: number): number
		local r = want[slot]
		if r.finish <= now then
			if not r.playing then
				return NONE
			end
			r.playing = false
			return HALT
		end
		if not r.playing or r.playWeak ~= r.weak or r.playStrong ~= r.strong then
			r.playing = true
			r.playWeak = r.weak
			r.playStrong = r.strong
			return PLAY
		end
		return NONE
	end
	return plan
end

-- haptics: HapticService、gamepads: スロットの順の Enum.UserInputType、connected(slot)、clock(): 秒。
function Rumble.new(haptics: any, gamepads: { any }, connected: (number) -> boolean, clock: () -> number)
	local plan = Rumble.plan()
	local self = { last = -1, plan = plan }
	local function motors(slot: number, weak: number, strong: number)
		local gamepad = gamepads[slot + 1]
		if not gamepad or not haptics:IsVibrationSupported(gamepad) then
			return
		end
		if haptics:IsMotorSupported(gamepad, Enum.VibrationMotor.Large) then
			haptics:SetMotor(gamepad, Enum.VibrationMotor.Large, strong / 1000)
		end
		if haptics:IsMotorSupported(gamepad, Enum.VibrationMotor.Small) then
			haptics:SetMotor(gamepad, Enum.VibrationMotor.Small, weak / 1000)
		end
	end
	function self.used(slot: number)
		self.last = slot
	end
	-- 1 フレームの知らせ ({ kind, a, b, c } の列) を聞き、振動を送る・止める。知らせの無いフレームも毎フレーム呼ぶ。
	function self.frame(list: { { number } }?)
		local now = math.floor(clock() * 1000 + 0.5)
		if list then
			for _, item in list do
				if item[1] == NOTE_RUMBLE then
					plan.set(Rumble.target(item[2], connected, self.last), item[3], item[4], now)
				end
			end
		end
		for slot = 0, SLOTS - 1 do
			local act = plan.step(slot, now)
			if act == PLAY then
				motors(slot, plan.want[slot].weak, plan.want[slot].strong)
			elseif act == HALT then
				motors(slot, 0, 0)
			end
		end
	end
	return self
end

return Rumble
