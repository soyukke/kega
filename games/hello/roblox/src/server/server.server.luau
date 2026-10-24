-- server: 保存 (最少の歩数) を DataStore に残すだけ。遊びはすべて client の中で決定的に進む。
-- このゲームはアバターを使わないので、体を作らない (盤面の上に立たせない)。

local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")

local Save = require(ReplicatedStorage:WaitForChild("Engine"):WaitForChild("Save") :: ModuleScript)

Players.CharacterAutoLoads = false
Save.serve("hello")
