-- 文言の表。ゲームの text_entry が「key・日本語・英語」を番号で返すので、プレイヤーの言語の表にする。
-- 画面の文字は「文言の番号と埋める値」で来るので (Overlay.luau)、ここは番号から引く表と、埋め方 ({name} は別の文言、
-- {0} {1} {2} は数) を持つ。ゲームに依存せず、luau CLI のテストからも使う (Web の engine/web/overlay.js と同じ埋め方)。

local Text = {}

export type Table = { [string]: string }
export type ById = { [number]: string }

-- プレイヤーの言語 ("ja" か "en")。Roblox に設定している言語が日本語なら日本語、それ以外は英語。
-- 確かめ用に ReplicatedStorage の属性 Language ("ja" / "en") があれば、そちらを使う。
function Text.language(): string
	local ReplicatedStorage = game:GetService("ReplicatedStorage")
	local forced = ReplicatedStorage:GetAttribute("Language")
	if forced == "ja" or forced == "en" then
		return forced
	end
	local ok, locale = pcall(function()
		return game:GetService("LocalizationService").RobloxLocaleId
	end)
	if ok and type(locale) == "string" and string.sub(string.lower(locale), 1, 2) == "ja" then
		return "ja"
	end
	return "en"
end

-- lang ("ja" / "en") の、番号から引く表と key から引く表 (key が空の番号は使っていない)。
function Text.load(logic: any, lang: string): (ById, Table)
	local byId, byKey = {}, {}
	for id = 0, logic.text_count() - 1 do
		local entry = logic.text_entry(id)
		if entry.key ~= "" then
			local value = if lang == "ja" then entry.ja else entry.en
			byId[id] = value
			byKey[entry.key] = value
		end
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
