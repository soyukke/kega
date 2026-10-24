-- ハロー怪我の Roblox 版。ゲームの中身はすべて kizu (IR から変換した ReplicatedStorage.Hello) にあり、Roblox の host は
-- engine/roblox のもの (ReplicatedStorage.Engine)。このゲームには Roblox にしか無いことが無いので、始めるだけ。

local ReplicatedStorage = game:GetService("ReplicatedStorage")

local Logic = require(ReplicatedStorage:WaitForChild("Hello")) :: any
local Host = require(ReplicatedStorage:WaitForChild("Engine"):WaitForChild("Host"))

Host.run(Logic, {})
