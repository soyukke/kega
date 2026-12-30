-- Luau に変換したロジックを走らせて、tests/app.mjs が headless (native) と比べる結果を 1 行ずつ出す。
-- (./kega test が build/luau/driver.luau に写し、変換したゲーム tilt.luau と engine/roblox の Text.luau の隣で回す。)
--
--   luau driver.luau -a app <台本> <入力の列>   App を台本どおりに動かす (headless の app と同じ並び。入力の列が空なら "-")。
--     続けて「--- overlay」の後に、最後のフレームの画面の文字を Roblox の host と同じ埋め方 (engine/roblox の Text.fill) で
--     日本語と英語にして出す。

local game = require("./tilt")
local Text = require("./Text")
local args = { ... }

-- 文字列の中の整数 (負も可) を順に読む。
local function numbers(text: string): { number }
	local out = {}
	for n in string.gmatch(text, "-?%d+") do
		table.insert(out, tonumber(n) :: number)
	end
	return out
end

if args[1] == "app" then
	local inputs = if args[3] == "-" then "" else args[3]
	local app = game.new_app(false)
	for part in string.gmatch(args[2], "[^;]+") do
		local n = numbers(part)
		local e = 3
		while e + 3 <= #n do
			local kind = n[e]
			if kind == 900 then
				game.app_open(app, n[e + 1], inputs, n[e + 2] == 1)
			elseif kind == 901 then
				game.app_still(app, n[e + 1], inputs, n[e + 2])
			else
				game.app_event(app, kind, n[e + 1], n[e + 2], n[e + 3])
			end
			e += 4
		end
		for _ = 1, n[1] do
			game.app_frame(app, n[2])
			print(app.phase)
			print(app.count)
			print(game.app_fingerprint(app))
		end
	end
	local count = game.app_input_count(app)
	print(count)
	for i = 0, count - 1 do
		print(game.app_input_tick(app, i))
		print(game.app_input(app, i))
	end
	print(game.fingerprint(app.world))
	print("--- overlay")
	for _, lang in { "ja", "en" } do
		local byId = Text.load(game, lang)
		local overlay = app.frame.overlay
		for index = 1, overlay.count do
			local o, i = Text.page(overlay, index)
			if o.kind[i] == 4 then
				print(Text.fill(byId, o.text[i], o.name[i], o.a[i], o.b[i], o.c[i]))
			end
		end
	end
	return
end

error("unknown mode: " .. tostring(args[1]))
