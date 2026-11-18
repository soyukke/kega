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
	for key in overrides or {} do
		assert(byKey[key] ~= nil, "options.texts: no such text: " .. key)
	end
	return byId, byKey
end

-- 文言の番号 text を、name (別の文言の番号) と a b c で埋める。
function Text.fill(byId: ById, text: number, name: number, a: number, b: number, c: number): string
	local args = { a, b, c }
	local out = string.gsub(byId[text] or "", "{name}", function()
		return byId[name] or ""
	end)
	out = string.gsub(out, "{([0-2])}", function(k)
		return tostring(args[tonumber(k) :: number + 1])
	end)
	return out
end

return Text
