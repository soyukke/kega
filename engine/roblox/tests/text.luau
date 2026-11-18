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
print("text: ok")
