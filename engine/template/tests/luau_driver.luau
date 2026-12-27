local game = require("./hello")
local Text = require("./Text")
local args = { ... }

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
		print(game.app_input(app, i))
	end
	print(game.fingerprint(app.state))
	print("--- overlay")
	for _, lang in { "ja", "en" } do
		local byId = Text.load(game, lang)
		local o = app.frame.overlay
		for i = 1, o.count do
			if o.kind[i] == 4 then
				print(Text.fill(byId, o.text[i], o.name[i], o.a[i], o.b[i], o.c[i]))
			end
		end
	end
	return
end

error("unknown mode: " .. tostring(args[1]))
