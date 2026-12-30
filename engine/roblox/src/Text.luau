-- 文言の表。ゲームの text_entry が「key・日本語・英語」を番号で返す (焼いた表)。3 つ目からの言語は、build が
-- web/texts/<言語>.txt からゲームのモジュールの text_files ({ [言語コード] = { [key] = 文 } }) に入れる。
-- 言語の番号と引く順は kizu の languages.kizu・words.kizu と Web の text.js と同じ。
-- 画面の文字は「文言の番号と埋める値」で来るので (Overlay.luau)、ここは番号から引く表と、埋め方 ({name} は別の文言、
-- {0} {1} {2} は数) を持つ。ゲームに依存せず、luau CLI のテストからも使う (Web の engine/web/overlay.js と同じ埋め方)。

local Text = {}

export type Table = { [string]: string }
export type ById = { [number]: string }
export type Overrides = { [string]: { [string]: string } }

-- 言語の番号 (kizu の language_ja = 1 ...) の言語コード。
Text.CODES = { "ja", "en", "zh-CN", "zh-TW", "ko", "de", "es", "fr", "pl", "pt-BR", "ru", "it", "tr", "uk", "th", "vi" }

function Text.number(code: string): number
	for n, c in Text.CODES do
		if c == code then
			return n
		end
	end
	return 0
end

-- Roblox の言語 ("zh-tw" など) を言語コードに (無ければ "")。
function Text.codeOf(locale: string?): string
	local l = string.lower(locale or "")
	if string.sub(l, 1, 2) == "zh" then
		return if string.find(l, "hant") or string.find(l, "tw") or string.find(l, "hk") or string.find(l, "mo") then "zh-TW" else "zh-CN"
	end
	if string.sub(l, 1, 2) == "pt" then
		return "pt-BR"
	end
	for _, code in Text.CODES do
		if string.lower(string.sub(code, 1, 2)) == string.sub(l, 1, 2) then
			return code
		end
	end
	return ""
end

-- 表のある言語 (焼いた日本語・英語と text_files) の集まり。
function Text.available(logic: any): { [string]: boolean }
	local out = {}
	for code in logic.text_files or {} do
		out[code] = true
	end
	for id = 0, logic.text_count() - 1 do
		local entry = logic.text_entry(id)
		if entry.ja ~= "" then
			out.ja = true
		end
		if entry.en ~= "" then
			out.en = true
		end
	end
	return out
end

-- プレイヤーの言語。Roblox に設定している言語の表があればそれ、無ければ英語、それも無ければ表のある最初の言語。
-- 確かめ用に ReplicatedStorage の属性 Language (言語コード) があれば、そちらを使う。
function Text.language(available: { [string]: boolean }?): string
	local have = available or { ja = true, en = true }
	local ReplicatedStorage = game:GetService("ReplicatedStorage")
	local forced = Text.codeOf(ReplicatedStorage:GetAttribute("Language"))
	if have[forced] then
		return forced
	end
	local ok, locale = pcall(function()
		return game:GetService("LocalizationService").RobloxLocaleId
	end)
	local code = if ok and type(locale) == "string" then Text.codeOf(locale) else ""
	if have[code] then
		return code
	end
	if have.en then
		return "en"
	end
	for _, c in Text.CODES do
		if have[c] then
			return c
		end
	end
	return "en"
end

-- lang (言語コード) の、番号から引く表と key から引く表 (key が空の番号は使っていない)。
-- 引く順: その言語のファイル → (日本語なら) 焼いた日本語 → 英語のファイル → 焼いた英語 → 焼いた日本語。
-- overrides は Roblox だけ言い方を変える文言 ({ [key] = { [言語コード] = 文 } })。表に無い key は間違いなので止める。
function Text.load(logic: any, lang: string, overrides: Overrides?): (ById, Table)
	local byId, byKey = {}, {}
	local files = logic.text_files or {}
	local own = if lang == "en" then nil else files[lang]
	local english = files.en
	for id = 0, logic.text_count() - 1 do
		local entry = logic.text_entry(id)
		if entry.key ~= "" then
			local value = (own and own[entry.key])
				or (if lang == "ja" and entry.ja ~= "" then entry.ja else nil)
				or (english and english[entry.key])
				or (if entry.en ~= "" then entry.en else entry.ja)
			local override = overrides and overrides[entry.key]
			if override then
				value = override[lang] or override.en or override.ja or value
			end
			byId[id] = value
			byKey[entry.key] = value
		end
	end
	if overrides then
		for key in overrides do
			assert(byKey[key] ~= nil, "options.texts: no such text: " .. key)
		end
	end
	return byId, byKey
end

-- 数の書き方 (kizu の format.kizu と Web の overlay.js と同じ)。spec は「,」(3 桁区切り)・「0N」(0 埋め)・「eN」(短い表記)。
local GROUP_DOT = { [6] = true, [7] = true, [10] = true, [12] = true, [13] = true, [16] = true }
local GROUP_SPACE = { [8] = true, [9] = true, [11] = true, [14] = true }

local function groupMark(lang: number): string
	return if GROUP_DOT[lang] then "." elseif GROUP_SPACE[lang] then "\u{a0}" else ","
end

local function decimalMark(lang: number): string
	return if (lang >= 6 and lang <= 14) or lang == 16 then "," else "."
end

function Text.parseSpec(spec: string?): { group: boolean, width: number, science: number }
	local out = { group = false, width = 0, science = 0 }
	local s = spec or ""
	local k = 1
	while k <= #s do
		local c = string.sub(s, k, k)
		if c == "," then
			out.group = true
			k += 1
		elseif c == "e" or c == "0" then
			local j = k + 1
			while j <= #s and string.match(string.sub(s, j, j), "%d") do
				j += 1
			end
			local value = tonumber(string.sub(s, k + 1, j - 1)) or 0
			if c == "e" then
				out.science = if value < 1 then 3 else value
			else
				out.width = value
			end
			k = j
		else
			k += 1
		end
	end
	return out
end

function Text.formatDigits(digits: string, negative: boolean, decimals: number, spec, lang: number): string
	local out = if negative then "-" else ""
	local count = #digits
	if spec.science > 0 and count - decimals > spec.science then
		local want = spec.science
		local exponent = count - decimals - 1
		local kept = {}
		for k = 1, want do
			kept[k] = tonumber(string.sub(digits, k, k)) :: number
		end
		local carry = count > want and (tonumber(string.sub(digits, want + 1, want + 1)) :: number) >= 5
		local k = want
		while carry and k >= 1 do
			if kept[k] == 9 then
				kept[k] = 0
				k -= 1
			else
				kept[k] += 1
				carry = false
			end
		end
		local shift = 0
		if carry then
			table.insert(kept, 1, 1)
			kept[want + 1] = nil
			shift = 1
		end
		local last = want
		while last > 1 and kept[last] == 0 do
			last -= 1
		end
		out ..= tostring(kept[1])
		if last > 1 then
			out ..= decimalMark(lang)
			for j = 2, last do
				out ..= tostring(kept[j])
			end
		end
		return out .. "e" .. tostring(exponent + shift)
	end
	local whole = count - decimals
	out ..= string.rep("0", math.max(spec.width - whole, 0))
	for k = 1, whole do
		if spec.group and k > 1 and (whole - k + 1) % 3 == 0 then
			out ..= groupMark(lang)
		end
		out ..= string.sub(digits, k, k)
	end
	if decimals > 0 then
		out ..= decimalMark(lang) .. string.sub(digits, whole + 1)
	end
	return out
end

function Text.formatNumber(value: number, decimals: number, spec, lang: number): string
	local digits = string.format("%d", math.abs(value))
	if #digits < decimals + 1 then
		digits = string.rep("0", decimals + 1 - #digits) .. digits
	end
	return Text.formatDigits(digits, value < 0, decimals, spec, lang)
end

-- 文言の番号 text を埋める。{name} は別の文言 (name)、{0}..{4} は埋める値 (args があればそれ、無ければ {0}..{2} が a b c)。
-- args は { kind, value, extra, chunks } の列 (kizu の arg_number・arg_text・arg_digits)。lang は言語の番号。
function Text.fill(byId: ById, text: number, name: number, a: number, b: number, c: number, args: { any }?, lang: number?): string
	local plain = { a, b, c }
	local language = lang or 1
	local template = byId[text] or ""
	local out = string.gsub(template, "{(%w+):?([^}]*)}", function(key, spec)
		if key == "name" then
			return byId[name] or ""
		end
		local which = tonumber(key)
		if not which or which > 4 or #key ~= 1 then
			return nil
		end
		local parsed = Text.parseSpec(spec)
		if args then
			local arg = args[which + 1]
			if not arg then
				return nil
			end
			if arg.kind == 2 then
				return byId[arg.value] or ""
			end
			if arg.kind == 3 then
				local digits = ""
				for k, chunk in arg.chunks do
					digits ..= if k == 1 then string.format("%d", chunk) else string.format("%06d", chunk)
				end
				digits = string.gsub(digits, "^0+(%d)", "%1")
				return Text.formatDigits(if digits == "" then "0" else digits, arg.extra == 1, 0, parsed, language)
			end
			return Text.formatNumber(arg.value, arg.extra, parsed, language)
		end
		if which > 2 then
			return nil
		end
		return Text.formatNumber(plain[which + 1], 0, parsed, language)
	end)
	return out
end

function Text.page(o: any, index: number): (any, number)
	if index <= 4096 then
		return o, index
	end
	return o.pages[math.floor((index - 1) / 4096)], (index - 1) % 4096 + 1
end

-- overlay の i 番目 (1 から) の字の埋める値を、kizu の arg の並び (0 から) から集める (無ければ nil)。
function Text.args(overlay: any, index: number): { any }?
	local o, i = Text.page(overlay, index)
	local from = o.arg_from[i]
	if from == nil or from < 0 then
		return nil
	end
	local out = {}
	local at = from + 1
	for _ = 1, o.arg_count[i] do
		local page, slot = Text.page(overlay, at)
		local kind = page.arg_kind[slot]
		local arg = { kind = kind, value = page.arg_value[slot], extra = page.arg_extra[slot], chunks = {} }
		at += 1
		if kind == 3 then
			for _ = 1, arg.value do
				local chunk, part = Text.page(overlay, at)
				table.insert(arg.chunks, chunk.arg_value[part])
				at += 1
			end
		end
		table.insert(out, arg)
	end
	return out
end

-- overlay の i 番目 (1 から) が raw_text なら生 UTF-8 文字列を返す (通常の文言なら nil)。
function Text.raw(overlay: any, index: number): string?
	local o, i = Text.page(overlay, index)
	if o.text[i] ~= -1 or o.name[i] ~= -2 then
		return nil
	end
	local from = o.arg_from and o.arg_from[i]
	local count = if o.arg_count then o.arg_count[i] or 0 else 0
	if from == nil or from < 0 or count <= 0 then
		return ""
	end
	local out = {}
	local at = from + 1
	for _ = 1, count do
		local page, slot = Text.page(overlay, at)
		if page.arg_kind[slot] == 7 then
			local v = page.arg_value[slot]
			local extra = page.arg_extra[slot]
			local n = math.min(extra % 16, 8)
			local low = math.min(n, 6)
			for _ = 1, low do
				table.insert(out, string.char(v % 256))
				v = math.floor(v / 256)
			end
			if n >= 7 then
				table.insert(out, string.char(math.floor(extra / 16) % 256))
			end
			if n >= 8 then
				table.insert(out, string.char(math.floor(extra / 4096) % 256))
			end
		end
		at += 1
	end
	return table.concat(out)
end

return Text
