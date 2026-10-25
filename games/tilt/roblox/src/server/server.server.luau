-- server: 保存 (チャージの最高) を DataStore に残すだけ。遊びはすべて client の中で決定的に進む。
-- このゲームはアバターを使わないので、体を作らない (盤の上に立たせない)。

local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")

local Save = require(ReplicatedStorage:WaitForChild("Engine"):WaitForChild("Save") :: ModuleScript)

Players.CharacterAutoLoads = false
Save.serve("tilt")
