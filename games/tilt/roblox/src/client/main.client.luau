-- 倍々ころころの Roblox 版。ゲームの中身はすべて kizu (IR から変換した ReplicatedStorage.Tilt) にあり、Roblox の host は
-- engine/roblox のもの (ReplicatedStorage.Engine)。このゲームには Roblox にしか無いことが無いので、始めるだけ。

local ReplicatedStorage = game:GetService("ReplicatedStorage")

local Logic = require(ReplicatedStorage:WaitForChild("Tilt")) :: any
local Host = require(ReplicatedStorage:WaitForChild("Engine"):WaitForChild("Host"))

Host.run(Logic, {})
