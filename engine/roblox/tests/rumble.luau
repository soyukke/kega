-- Rumble.luau (note_rumble): 1 フレームに同じパッドへ何度出しても最後の値で 1 回だけ SetMotor を呼び、
-- 長さが切れたら 0 に戻し、-1 は最後に使ったパッドへ、振動の無いパッドには何もしないことを luau CLI で確かめる。

local failures = 0
local function check(ok: boolean, what: string)
	if not ok then
		failures += 1
		print("FAIL: " .. what)
	end
end

local Enum = {
	VibrationMotor = { Large = "Large", Small = "Small" },
	UserInputType = { Gamepad1 = "Gamepad1", Gamepad2 = "Gamepad2", Gamepad3 = "Gamepad3", Gamepad4 = "Gamepad4" },
}

local Rumble = require("../src/Rumble")

local calls: { string } = {}
local haptics = {}
function haptics:IsVibrationSupported(gamepad: string): boolean
	return gamepad ~= "Gamepad3"
end
function haptics:IsMotorSupported(_gamepad: string, _motor: string): boolean
	return true
end
function haptics:SetMotor(gamepad: string, motor: string, value: number)
	table.insert(calls, gamepad .. " " .. motor .. " " .. string.format("%.3f", value))
end

local plugged = { [0] = true, [1] = false, [2] = true, [3] = true }
local now = 10
local rumble = Rumble.new(haptics, { Enum.UserInputType.Gamepad1, Enum.UserInputType.Gamepad2, Enum.UserInputType.Gamepad3, Enum.UserInputType.Gamepad4 }, function(slot: number): boolean
	return plugged[slot] == true
end, function(): number
	return now
end)

local function same(got: { string }, want: { string }, what: string)
	local ok = #got == #want
	for k = 1, math.max(#got, #want) do
		ok = ok and got[k] == want[k]
	end
	if not ok then
		print("  got: " .. table.concat(got, ", "))
	end
	check(ok, what)
	table.clear(calls)
end

check(Rumble.weak(2501000) == 250 and Rumble.strong(2501000) == 1000, "強さを分ける")
check(Rumble.weak(-5) == 0 and Rumble.strong(-5) == 0 and Rumble.weak(99999999) == 1000, "範囲の外は端に寄せる")

rumble.used(3)
rumble.frame({
	{ 1016, 0, 1000 * 10000 + 500, 300 },
	{ 1016, 0, 250 * 10000 + 750, 200 },
	{ 1016, -1, 1000, 100 },
	{ 1016, 1, 1000, 100 },
	{ 1016, 2, 1000, 100 },
	{ 1001, 0, 1, 0 },
})
same(calls, {
	"Gamepad1 Large 0.750",
	"Gamepad1 Small 0.250",
	"Gamepad4 Large 1.000",
	"Gamepad4 Small 0.000",
}, "同じフレームは最後の値で 1 回、-1 は最後に使ったパッド、つながっていない・振動の無いパッドは何もしない")

now = 10.05
rumble.frame(nil)
same(calls, {}, "同じ値のままは送り直さない")

now = 10.1
rumble.frame({})
same(calls, { "Gamepad4 Large 0.000", "Gamepad4 Small 0.000" }, "長さが切れたら止める")

rumble.frame({ { 1016, 0, 0, 0 } })
same(calls, { "Gamepad1 Large 0.000", "Gamepad1 Small 0.000" }, "0,0 で止める")

plugged[3] = false
rumble.frame({ { 1016, -1, 300 * 10000, 500 } })
same(calls, { "Gamepad1 Large 0.000", "Gamepad1 Small 0.300" }, "最後に使ったパッドが抜けたら、つながっている最初のパッド")

now = 10.2
rumble.frame({ { 1016, 0, 300 * 10000 + 100, 99999 } })
same(calls, { "Gamepad1 Large 0.100", "Gamepad1 Small 0.300" }, "強さが変わったら送る")

now = 15.1
rumble.frame(nil)
same(calls, {}, "5 秒の内は回し続ける")

now = 15.2
rumble.frame(nil)
same(calls, { "Gamepad1 Large 0.000", "Gamepad1 Small 0.000" }, "長さは 5 秒まで")

if failures > 0 then
	error(failures .. " failures")
end
print("rumble (roblox): ok")
