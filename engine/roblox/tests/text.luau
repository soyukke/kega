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
print("text: ok")
