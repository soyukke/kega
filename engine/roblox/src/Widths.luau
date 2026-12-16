-- 字の幅の表をゲームに渡す (kizu の mac_measure.kizu と Web の font-widths.js と同じ event)。Roblox は書体のファイルを読めないので、
-- どの書体も見積もり (空白 0.3・U+0800 より前 0.6・ほか 1.0。layout の検査と同じ) で、番号 0 の書体だけを送る
-- (ゲームの measure.kizu は、送られていない番号を 0 として測る)。{icon:名前} は幅 0、{ruby:親:読み} は親の幅だけ測る。

local Widths = {}

Widths.EVENT_WIDTH = 32
Widths.EVENT_SHAPE = 33

local function estimate(code: number): number
	if code == 32 then
		return 300
	elseif code < 2048 then
		return 600
	end
	return 1000
end

local function placeholderEnd(t: string, k: number): number
	if string.byte(t, k) ~= 123 then
		return -1
	end
	local close = -1
	local j = k + 1
	while j <= #t and j < k + 24 and close < 0 do
		if string.byte(t, j) == 125 then
			close = j
		end
		j += 1
	end
	if close <= k + 1 then
		return -1
	end
	local inside = string.sub(t, k + 1, close - 1)
	local first = string.byte(inside, 1)
	if inside == "name" or (first >= 48 and first <= 52 and (#inside == 1 or string.byte(inside, 2) == 58)) then
		return close
	end
	return -1
end

local function iconEnd(t: string, at: number): number
	if at + 6 > #t or string.sub(t, at, at + 5) ~= "{icon:" then
		return -1
	end
	local k = at + 6
	while k <= #t and k < at + 70 do
		if string.byte(t, k) == 125 then
			return if k > at + 6 then k else -1
		end
		k += 1
	end
	return -1
end

local function rubyEnd(t: string, at: number): (number, number)
	if at + 9 > #t or string.sub(t, at, at + 5) ~= "{ruby:" then
		return -1, -1
	end
	local colon = -1
	local k = at + 6
	while k <= #t and k < at + 256 do
		local c = string.byte(t, k)
		if c == 123 or c == 10 then
			return -1, -1
		elseif c == 58 and colon < 0 then
			colon = k
		elseif c == 125 then
			if colon > at + 6 and k > colon + 1 then
				return colon, k
			end
			return -1, -1
		end
		k += 1
	end
	return -1, -1
end

local function codeAt(t: string, at: number): (number, number)
	local c = string.byte(t, at)
	local n = #t
	if c >= 240 and at + 3 <= n then
		return (c % 8) * 262144 + (string.byte(t, at + 1) % 64) * 4096 + (string.byte(t, at + 2) % 64) * 64 + string.byte(t, at + 3) % 64, 4
	elseif c >= 224 and at + 2 <= n then
		return (c % 16) * 4096 + (string.byte(t, at + 1) % 64) * 64 + string.byte(t, at + 2) % 64, 3
	elseif c >= 192 and at + 1 <= n then
		return (c % 32) * 64 + string.byte(t, at + 1) % 64, 2
	end
	return c, 1
end

-- 埋める印を除いた幅 (字の大きさ 1000 の時)。改行のある文言は一番広い行。
function Widths.template(t: string): number
	local total, widest = 0, 0
	local k = 1
	while k <= #t do
		local close = placeholderEnd(t, k)
		local icon = if close < 0 then iconEnd(t, k) else -1
		local colon, ruby = -1, -1
		if close < 0 and icon < 0 then
			colon, ruby = rubyEnd(t, k)
		end
		if close >= 0 then
			k = close + 1
		elseif icon >= 0 then
			k = icon + 1
		elseif ruby >= 0 then
			local j = k + 6
			while j < colon do
				local code, length = codeAt(t, j)
				total += estimate(code)
				j += length
			end
			k = ruby + 1
		else
			local code, length = codeAt(t, k)
			if code == 10 then
				widest = math.max(widest, total)
				total = 0
			else
				total += estimate(code)
			end
			k += length
		end
	end
	return math.max(widest, total)
end

local function spec(inside: string): (boolean, number, number)
	local group, width, science = false, 0, 0
	local k = 1
	while k <= #inside do
		local c = string.byte(inside, k)
		if c == 44 then
			group = true
			k += 1
		elseif c == 101 or c == 48 then
			k += 1
			local digits = 0
			while k <= #inside and string.byte(inside, k) >= 48 and string.byte(inside, k) <= 57 do
				digits = digits * 10 + string.byte(inside, k) - 48
				k += 1
			end
			if c == 101 then
				science = if digits < 1 then 3 else digits
			else
				width = digits
			end
		else
			k += 1
		end
	end
	return group, width, science
end

local function clamp(v: number, low: number, high: number): number
	return math.min(math.max(v, low), high)
end

Widths.MAX_SHAPES = 4096
Widths.MAX_TEXTS = 4096

-- 埋める印の形 (全部、出てくる順)。
function Widths.shape(t: string): { number }
	local codes = {}
	local k = 1
	while k <= #t do
		local close = placeholderEnd(t, k)
		if close >= 0 then
			local inside = string.sub(t, k + 1, close - 1)
			local which, group, width, science = 5, false, 0, 0
			if inside ~= "name" then
				which = string.byte(inside, 1) - 48
				group, width, science = spec(if #inside > 2 then string.sub(inside, 3) else "")
			end
			table.insert(codes, clamp(which, 0, 7) + (if group then 8 else 0) + clamp(width, 0, 31) * 16 + clamp(science, 0, 15) * 512 + 1)
			k = close + 1
		else
			k += 1
		end
	end
	return codes
end

function Widths.send(send: (number, number?, number?, number?) -> (), language: number, byId: { [number]: string }, count: number)
	send(Widths.EVENT_SHAPE, -1, language, count)
	if count > Widths.MAX_TEXTS then
		warn(`measure_text: 文言が上限 ({Widths.MAX_TEXTS} 個) を超え、超えた文言の幅を測らない`)
	end
	for code = 32, 127 do
		send(Widths.EVENT_WIDTH, 0, -code, estimate(code))
	end
	local last = math.min(count, Widths.MAX_TEXTS) - 1
	for id = 0, last do
		local text = byId[id]
		if text and text ~= "" then
			send(Widths.EVENT_WIDTH, 0, id, math.clamp(Widths.template(text), 0, 65534))
		end
	end
	local shapes = 0
	for id = 0, last do
		local text = byId[id]
		if text and text ~= "" then
			local codes = Widths.shape(text)
			for k = 1, #codes, 3 do
				send(Widths.EVENT_SHAPE, id, codes[k] + (codes[k + 1] or 0) * 16384, codes[k + 2] or 0)
			end
			shapes += #codes
		end
	end
	if shapes > Widths.MAX_SHAPES then
		warn(`measure_text: 埋める印が上限 ({Widths.MAX_SHAPES} 個) を超え、超えた文言の幅を短く測る`)
	end
end

return Widths
