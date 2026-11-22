-- Text.luau の表を Studio 無しで確かめる (luau CLI。回し方は tests/bundle.py の先頭)。

local Text = require("../src/Text")

local logic = {
	text_count = function()
		return 3
	end,
	text_entry = function(id: number)
		local entries = {
			{ key = "hello", ja = "こんにちは", en = "Hello" },
			{ key = "", ja = "", en = "" },
			{ key = "bye", ja = "さようなら", en = "Bye" },
		}
		return entries[id + 1]
	end,
}

local plain, plainKeys = Text.load(logic, "ja")
assert(plain[0] == "こんにちは" and plain[2] == "さようなら" and plain[1] == nil, "table by id")
assert(plainKeys.bye == "さようなら", "table by key")

local changed, changedKeys = Text.load(logic, "en", { hello = { ja = "やあ", en = "Hi" } })
assert(changed[0] == "Hi" and changedKeys.hello == "Hi", "override")
assert(changed[2] == "Bye", "others stay")

local ok = pcall(Text.load, logic, "ja", { missing = { ja = "x", en = "x" } })
assert(not ok, "an override of no text stops")
-- 3 つ目からの言語は text_files から引き、無い文言は英語のファイル、焼いた英語、焼いた日本語の順に落ちる。
logic.text_files = { de = { hello = "Hallo" }, en = { bye = "Goodbye" } }
local german = Text.load(logic, "de")
assert(german[0] == "Hallo" and german[2] == "Goodbye", "file language with english fallback")
local english = Text.load(logic, "en")
assert(english[0] == "Hello" and english[2] == "Goodbye", "english file before baked english")
local have = Text.available(logic)
assert(have.de and have.en and have.ja and not have.fr, "available languages")
assert(Text.codeOf("zh-tw") == "zh-TW" and Text.codeOf("zh-cn") == "zh-CN" and Text.codeOf("pt-pt") == "pt-BR" and Text.codeOf("de-de") == "de", "locale codes")
assert(Text.number("de") == 6 and Text.CODES[6] == "de", "language numbers")
-- 数の書き方 (Web の overlay.js と kizu の format.kizu と同じ)。
local by = { [0] = "所持金 {0:,} G", [1] = "{0:e3}", [2] = "{0:02}:{1:02}", [3] = "×{0}", [4] = "{0} を {1} に", [5] = "りんご", [6] = "みかん", [7] = "{0} {1} {2}" }
local function fill(text, args, lang)
	return Text.fill(by, text, -1, 0, 0, 0, args, lang)
end
assert(fill(0, { { kind = 1, value = 12345678901, extra = 0, chunks = {} } }) == "所持金 12,345,678,901 G", "group")
assert(fill(0, { { kind = 1, value = 12345678901, extra = 0, chunks = {} } }, 6) == "所持金 12.345.678.901 G", "group de")
assert(fill(0, { { kind = 3, value = 4, extra = 0, chunks = { 123, 456789, 0, 12 } } }) == "所持金 123,456,789,000,000,000,012 G", "digits")
assert(fill(1, { { kind = 3, value = 8, extra = 0, chunks = { 341, 999999, 0, 0, 0, 0, 0, 0 } } }) == "3.42e44", "science")
assert(fill(2, { { kind = 1, value = 1, extra = 0, chunks = {} }, { kind = 1, value = 5, extra = 0, chunks = {} } }) == "01:05", "pad")
assert(fill(3, { { kind = 1, value = 15, extra = 1, chunks = {} } }) == "×1.5" and fill(3, { { kind = 1, value = 15, extra = 1, chunks = {} } }, 8) == "×1,5", "fixed")
assert(fill(4, { { kind = 2, value = 5, extra = 0, chunks = {} }, { kind = 2, value = 6, extra = 0, chunks = {} } }) == "りんご を みかん に", "texts")
assert(Text.fill(by, 7, -1, 1, -2, 3) == "1 -2 3", "plain abc")
-- raw_text の生 UTF-8 読み出し (arg_kind == 7 に 8 バイトずつ詰めた形式)。
local function packRaw(text: string): ({ number }, { number }, { number })
	local kinds, vals, extras = {}, {}, {}
	local at = 1
	while at <= #text do
		local chunk = math.min(#text - at + 1, 8)
		local value, scale = 0, 1
		for k = 0, math.min(chunk, 6) - 1 do
			value += string.byte(text, at + k) * scale
			scale *= 256
		end
		local extra = chunk
		if chunk >= 7 then
			extra += string.byte(text, at + 6) * 16
		end
		if chunk >= 8 then
			extra += string.byte(text, at + 7) * 4096
		end
		table.insert(kinds, 7)
		table.insert(vals, value)
		table.insert(extras, extra)
		at += chunk
	end
	return kinds, vals, extras
end
local k1, v1, e1 = packRaw("Track 01: {0}")
local k2, v2, e2 = packRaw("トラック")
local kinds, vals, extras = {}, {}, {}
for i = 1, #k1 do
	table.insert(kinds, k1[i])
	table.insert(vals, v1[i])
	table.insert(extras, e1[i])
end
local offset2 = #kinds
for i = 1, #k2 do
	table.insert(kinds, k2[i])
	table.insert(vals, v2[i])
	table.insert(extras, e2[i])
end
local overlay = {
	text = { 0, -1, -1, -1 },
	name = { -1, -2, -2, -2 },
	arg_from = { -1, 0, offset2, -1 },
	arg_count = { 0, #k1, #k2, 0 },
	arg_kind = kinds,
	arg_value = vals,
	arg_extra = extras,
}
assert(Text.raw(overlay, 1) == nil, "normal text returns nil")
assert(Text.raw(overlay, 2) == "Track 01: {0}", "ascii raw text")
assert(Text.raw(overlay, 3) == "トラック", "utf8 raw text")
assert(Text.raw(overlay, 4) == "", "empty raw text")
print("text: ok")
