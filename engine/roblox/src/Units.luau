-- ロジックの単位 (長さは mm、角度は mrad の整数) と Roblox の単位 (stud) の換算。
-- 1 m = 3 stud にする (アバターの背丈 5 stud ≒ 1.7 m)。座標の向きはロジックと同じ (x 左、y 上、z 前)。

local Units = {}

Units.STUDS = 3 -- 1 m あたり
Units.MM = Units.STUDS / 1000
Units.TICKS_PER_SECOND = 60

-- 向きは yaw (y 軸)、pitch (x 軸)、roll (z 軸) の順 (scene.kizu と同じ)。
function Units.cframe(x: number, y: number, z: number, yaw: number, pitch: number, roll: number): CFrame
	return CFrame.new(x * Units.MM, y * Units.MM, z * Units.MM) * CFrame.fromEulerAnglesYXZ(pitch / 1000, yaw / 1000, roll / 1000)
end

-- m の座標を stud の位置に。
function Units.at(x: number, y: number, z: number): Vector3
	return Vector3.new(x * Units.STUDS, y * Units.STUDS, z * Units.STUDS)
end

function Units.color(rgb: number): Color3
	return Color3.fromRGB(bit32.extract(rgb, 16, 8), bit32.extract(rgb, 8, 8), bit32.extract(rgb, 0, 8))
end

return Units
