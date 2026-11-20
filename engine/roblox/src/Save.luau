-- 保存 (自己ベスト・進み具合・設定) を DataStore に残す。ゲームに依存しない: 値は「slot → 整数」の表だけで、
-- 何を入れるかは kizu の App が決める (知らせ note_save で出し、起動時に入力 event_load で受け取る)。Web の
-- localStorage と同じ形。
--
-- DataStore は server からしか使えないので、server が Save.serve(<ゲームの名前>) で読み書きを受け持ち、client の
-- host は Save.fetch() で読み、Save.put(slot, value) で書く。書き込みはプレイヤーごとにまとめ、FLUSH 秒ごとと
-- 抜ける時・server が閉じる時に 1 回書く (DataStore は 1 つの key に 6 秒に 1 回しか書けない)。
-- 読めなかった (Studio で API の利用を許していない、障害) プレイヤーの分は書かない (残っている保存を消さないため)。
-- 値は client が送るので、ずるはできる (遊びの得点を守る仕組みではない)。

local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local RunService = game:GetService("RunService")

local FOLDER = "EngineSave"
local FLUSH = 10
local SLOTS = 8192
local LIMIT = 2 ^ 31
local WAIT = 10 -- client が server の用意を待つ秒数 (server が Save.serve を呼ばないゲームでは保存しない)
local RESULT_OK = 0
local RESULT_FAILED = 1

export type Values = { [number]: number }

local Save = {}

local function valid(slot: any, value: any): boolean
	return type(slot) == "number"
		and type(value) == "number"
		and slot == math.floor(slot)
		and slot >= 0
		and slot < SLOTS
		and value == math.floor(value)
		and math.abs(value) < LIMIT
end

function Save.ok(slot: any, value: any): boolean
	return valid(slot, value)
end

-- DataStore と RemoteFunction には文字列の key の表で渡す (数の key の表は配列とみなされ、0 や穴があると落ちる)。
local function encode(values: Values): { [string]: number }
	local out = {}
	for slot, value in values do
		out[tostring(slot)] = value
	end
	return out
end

local function decode(stored: any): Values
	local out: Values = {}
	if type(stored) ~= "table" then
		return out
	end
	for key, value in stored do
		local slot = tonumber(key)
		if valid(slot, value) then
			out[slot :: number] = value
		end
	end
	return out
end

function Save.serve(name: string)
	assert(RunService:IsServer(), "Save.serve は server で呼ぶ")
	local DataStoreService = game:GetService("DataStoreService")
	local folder = Instance.new("Folder")
	folder.Name = FOLDER
	local load = Instance.new("RemoteFunction")
	load.Name = "Load"
	load.Parent = folder
	local put = Instance.new("RemoteEvent")
	put.Name = "Put"
	put.Parent = folder
	local result = Instance.new("RemoteEvent")
	result.Name = "Result"
	result.Parent = folder

	local okStore, store = pcall(function()
		return DataStoreService:GetDataStore(name .. ".save")
	end)
	if not okStore then
		warn("save: DataStore を使えない (保存はこの server の間だけ)", store)
		store = nil
	end

	-- プレイヤーごとの { values, loaded (読めたか), dirty (まだ書いていない変更があるか), ready (読み終えたか), pendingSlot, pendingCount }。
	local states: { [Player]: any } = {}

	local function key(player: Player): string
		return tostring(player.UserId)
	end

	local function report(player: Player, code: number, slot: number, count: number)
		result:FireClient(player, code, slot, count)
	end

	local function read(player: Player)
		local state = { values = {}, loaded = false, dirty = false, ready = false, pendingSlot = nil, pendingCount = 0 }
		states[player] = state
		if store then
			local ok, stored = pcall(function()
				return store:GetAsync(key(player))
			end)
			if ok then
				state.values = decode(stored)
				state.loaded = true
			else
				warn("save: 読めなかった", player.UserId, stored)
			end
		end
		state.ready = true
		return state
	end

	local function write(player: Player, state: any)
		if not (store and state.loaded and state.dirty) then
			return
		end
		state.dirty = false
		local slot = state.pendingSlot or 0
		local count = state.pendingCount or 0
		local values = encode(state.values)
		local ok, err = pcall(function()
			store:SetAsync(key(player), values, { player.UserId })
		end)
		if ok then
			state.pendingSlot = nil
			state.pendingCount = 0
			if count > 0 then
				report(player, RESULT_OK, slot, count)
			end
		else
			state.dirty = true
			warn("save: 書けなかった", player.UserId, err)
			if count > 0 then
				report(player, RESULT_FAILED, slot, count)
			end
		end
	end

	load.OnServerInvoke = function(player: Player): { [string]: number }
		local waited = 0
		while not (states[player] and states[player].ready) and waited < WAIT do
			waited += task.wait(0.1)
		end
		local state = states[player]
		return if state and state.ready then encode(state.values) else {}
	end
	-- 1 フレームの分を 1 つの表で受けて、まとめて入れる (書く途中に半分だけ入ることが無い)。
	put.OnServerEvent:Connect(function(player: Player, changes: any, first: any, count: any)
		local state = states[player]
		if not (state and state.ready and type(changes) == "table") then
			return
		end
		local decoded = decode(changes)
		local n = 0
		local minSlot: number? = nil
		for slot, _ in decoded do
			n += 1
			if minSlot == nil or slot < minSlot then
				minSlot = slot
			end
		end
		if n == 0 then
			return
		end
		local batchSlot = if type(first) == "number" and decoded[first] ~= nil then first else (minSlot :: number)
		local batchCount = if type(count) == "number" and count == math.floor(count) and count >= n and count <= SLOTS then count else n
		if not (store and state.loaded) then
			report(player, RESULT_FAILED, batchSlot, batchCount)
			return
		end
		for slot, value in decoded do
			if state.values[slot] ~= value then
				state.values[slot] = value
				state.dirty = true
			end
		end
		if not state.dirty then
			report(player, RESULT_OK, batchSlot, batchCount)
		else
			if state.pendingSlot == nil then
				state.pendingSlot = batchSlot
			end
			state.pendingCount += batchCount
		end
	end)

	Players.PlayerAdded:Connect(read)
	for _, player in Players:GetPlayers() do
		task.spawn(read, player)
	end
	Players.PlayerRemoving:Connect(function(player: Player)
		local state = states[player]
		if state then
			write(player, state)
			states[player] = nil
		end
	end)
	game:BindToClose(function()
		local waiting = 0
		for player, state in states do
			waiting += 1
			task.spawn(function()
				write(player, state)
				waiting -= 1
			end)
		end
		while waiting > 0 do
			task.wait()
		end
	end)
	task.spawn(function()
		while true do
			task.wait(FLUSH)
			for player, state in states do
				task.spawn(write, player, state)
			end
		end
	end)
	folder.Parent = ReplicatedStorage
end

-- client: 保存してある値。server が保存を受け持っていない時や読めなかった時は空。
function Save.fetch(): Values
	local folder = ReplicatedStorage:WaitForChild(FOLDER, WAIT)
	if not folder then
		return {}
	end
	local ok, values = pcall(function()
		return (folder:WaitForChild("Load") :: RemoteFunction):InvokeServer()
	end)
	return if ok and type(values) == "table" then decode(values) else {}
end

-- client: 1 フレームに書いた slot をまとめて送る (server がまとめて DataStore に書く)。
function Save.putAll(changes: Values, first: number?, count: number?)
	local folder = ReplicatedStorage:FindFirstChild(FOLDER)
	if folder then
		(folder:WaitForChild("Put") :: RemoteEvent):FireServer(encode(changes), first, count)
	end
end

-- client: 1 つの slot を書く。
function Save.put(slot: number, value: number)
	Save.putAll({ [slot] = value }, slot, 1)
end

-- client: 保存の結果 (0 成功 / 1 失敗, 最初の slot, 件数) を受け取る。
function Save.onResult(callback: (number, number, number) -> ())
	local folder = ReplicatedStorage:FindFirstChild(FOLDER)
	if folder then
		local remote = folder:WaitForChild("Result") :: RemoteEvent
		remote.OnClientEvent:Connect(callback)
	end
end

return Save
