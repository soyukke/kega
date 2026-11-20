-- Save.luau を Studio 無しで確かめる (luau CLI)。Roblox の API (Players・Remote・DataStore・task) を最小の偽物に
-- 差し替え、時計を手で進める。luau CLI の require は呼んだ側の global を渡せないので、`tests/bundle.py` が
-- 下の require の行を Save.luau の中身に置き換えて (偽物を upvalue として見せて) 回す。

local failures = 0
local function check(ok: boolean, what: string)
	if not ok then
		failures += 1
		print("FAIL: " .. what)
	end
end

-- 時計と task: wait は coroutine を止め、advance で起こす。
local now = 0
local sleeping = {}
local task = {
	spawn = function(fn, ...)
		local co = coroutine.create(fn)
		assert(coroutine.resume(co, ...))
		return co
	end,
	wait = function(seconds: number?): number
		local start = now
		table.insert(sleeping, { co = coroutine.running(), at = now + (seconds or 0) })
		coroutine.yield()
		return now - start
	end,
}
local function advance(seconds: number)
	local stop = now + seconds
	while true do
		table.sort(sleeping, function(a, b)
			return a.at < b.at
		end)
		local next = sleeping[1]
		if not next or next.at > stop then
			break
		end
		table.remove(sleeping, 1)
		now = math.max(now, next.at)
		assert(coroutine.resume(next.co))
	end
	now = stop
end

local function signal()
	local handlers = {}
	return {
		Connect = function(_, fn)
			table.insert(handlers, fn)
		end,
		fire = function(...)
			for _, fn in handlers do
				task.spawn(fn, ...)
			end
		end,
	}
end

-- Instance: Name・Parent・子の検索と Remote だけ。
local function instance(class: string)
	local object = { ClassName = class, Name = class, children = {} }
	if class == "RemoteEvent" then
		object.OnServerEvent = signal()
		object.OnClientEvent = signal()
	end
	return setmetatable({}, {
		__index = object,
		__newindex = function(_, name, value)
			if name == "Parent" then
				value.children[object.Name] = _
			end
			object[name] = value
		end,
	})
end
local function container()
	local object = instance("Folder")
	return object
end
local function find(self, name)
	return self.children[name]
end

local replicated = container()
local warnings = {}
local players = { PlayerAdded = signal(), PlayerRemoving = signal(), list = {} }
function players:GetPlayers()
	return self.list
end
local localPlayer = { UserId = 42 }

-- DataStore: 読み書きの回数を数え、failRead・failWrite で失敗させる。
local stored: { [string]: any } = {}
local reads, writes = 0, 0
local failRead = false
local failWrite = false
local store = {}
function store:GetAsync(key: string)
	reads += 1
	task.wait(0.5)
	if failRead then
		error("API access is not enabled")
	end
	return stored[key]
end
function store:SetAsync(key: string, value: any)
	writes += 1
	if failWrite then
		error("DataStore write failed")
	end
	stored[key] = value
end

local closing
local services = {
	Players = players,
	ReplicatedStorage = replicated,
	RunService = { IsServer = function()
		return true
	end },
	DataStoreService = { GetDataStore = function(_, name: string)
		check(name == "demo.save", "DataStore の名前 " .. name)
		return store
	end },
}

-- Folder / Remote に必要な関数を足す。
local function remotes(object)
	local raw = getmetatable(object).__index
	raw.FindFirstChild = find
	raw.WaitForChild = function(self, name)
		return self.children[name]
	end
	raw.InvokeServer = function(self, ...)
		return self.OnServerInvoke(localPlayer, ...)
	end
	raw.FireServer = function(self, ...)
		self.OnServerEvent.fire(localPlayer, ...)
	end
	raw.FireClient = function(self, _player, ...)
		self.OnClientEvent.fire(...)
	end
	return object
end
remotes(replicated)

local game = {
	GetService = function(_, name)
		return services[name]
	end,
	BindToClose = function(_, fn)
		closing = fn
	end,
}
local Instance = { new = function(class)
	return remotes(instance(class))
end }
local function warn(...)
	table.insert(warnings, table.concat({ ... }, " "))
end

local Save = require("../src/Save")

-- 1. 前の保存 (文字列の key) を読み、slot 0 も含めて client に返す。
stored["42"] = { ["0"] = 3712, ["8"] = 500, ["16"] = 1, bad = 3, ["9"] = 1.5 }
players.list = { localPlayer }
local results: { { number } } = {}
Save.serve("demo")
Save.onResult(function(code: number, slot: number, count: number)
	table.insert(results, { code, slot, count })
end)
advance(1)
check(reads == 1, "起動時に 1 回読む")
local values = Save.fetch()
check(values[0] == 3712 and values[8] == 500 and values[16] == 1, "読んだ値")
check(values[9] == nil, "整数でない値は捨てる")

-- 2. 書き込みはまとめて FLUSH 秒ごと。変わらない値や壊れた値は書かない。
Save.put(0, 3800)
Save.put(1, 900)
Save.put(1, 901)
Save.put(-1, 5)
Save.put(2, 0.5)
Save.put(8192, 1)
check(writes == 0, "すぐには書かない")
advance(10)
check(writes == 1, "10 秒で 1 回書く: " .. writes)
check(stored["42"]["0"] == 3800 and stored["42"]["1"] == 901 and stored["42"]["8"] == 500, "書いた値")
check(stored["42"]["2"] == nil and stored["42"]["-1"] == nil and stored["42"]["8192"] == nil, "壊れた値は書かない")
check(#results == 1 and results[1][1] == 0 and results[1][2] == 0 and results[1][3] == 3, "保存成功の知らせ")
Save.put(1, 901)
advance(10)
check(writes == 1, "変わらなければ書かない")
check(#results == 2 and results[2][1] == 0 and results[2][2] == 1 and results[2][3] == 1, "変わらない値も成功を返す")

-- 2b. 1 フレームの分は 1 つの表でまとめて入れる。場所は 0..8191、値は |値| < 2^31。
local frame = {}
for slot = 100, 1023 do
	frame[slot] = slot * 1000
end
frame[8191] = 77
frame[8192] = 1
frame[50] = 2 ^ 31
frame[51] = 2 ^ 31 - 1
Save.putAll(frame, 100, 926)
advance(10)
check(writes == 2, "まとめた分も 1 回で書く: " .. writes)
check(stored["42"]["1023"] == 1023000 and stored["42"]["100"] == 100000 and stored["42"]["8191"] == 77, "まとめて入れた値")
check(stored["42"]["8192"] == nil and stored["42"]["50"] == nil and stored["42"]["51"] == 2 ^ 31 - 1, "範囲の外は捨てる")
check(#results == 3 and results[3][1] == 0 and results[3][2] == 100 and results[3][3] == 926, "まとめた分の成功の知らせ")

-- 2c. DataStore 書き込みが失敗したら失敗を返し、次の書き込みで回復したら成功を返す。
failWrite = true
Save.put(4, 123)
advance(10)
check(writes == 3, "失敗時も書き込みは試みる")
check(#results == 4 and results[4][1] == 1 and results[4][2] == 4 and results[4][3] == 1, "書き込み失敗の知らせ")
failWrite = false
advance(10)
check(writes == 4 and stored["42"]["4"] == 123, "次の書き出しで再試行して保存する")
check(#results == 5 and results[5][1] == 0 and results[5][2] == 4 and results[5][3] == 1, "再試行成功の知らせ")

-- 3. 抜ける時と server が閉じる時に残りを書く。
Save.put(3, 7)
players.PlayerRemoving.fire(localPlayer)
check(writes == 5 and stored["42"]["3"] == 7, "抜ける時に書く")

-- 4. 読めなかった人の分は書かない (残っている保存を消さない) が、失敗は client へ返す。
failRead = true
local before = stored["42"]
players.PlayerAdded.fire(localPlayer)
advance(1)
check(next(Save.fetch()) == nil, "読めなければ空")
local beforeResults = #results
Save.put(0, 1)
advance(10)
closing()
check(stored["42"] == before, "読めなかった人の分は書かない")
check(#results == beforeResults + 1 and results[#results][1] == 1 and results[#results][2] == 0 and results[#results][3] == 1, "読めなかった人の保存は失敗を返す")
check(#warnings == 2, "失敗を warn する: " .. #warnings)

if failures > 0 then
	error(failures .. " failures")
end
print("save: ok (reads " .. reads .. ", writes " .. writes .. ")")
