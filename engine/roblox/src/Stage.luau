-- 描画コマンドの形を Part に写す。どの形をどの Part にするかは Pool が決め、変わった形の Part だけ
-- 性質と位置を書き換える (位置は BulkMoveTo でまとめて動かす)。寝た輪は CylinderHandleAdornment で、
-- 点の明かりは PointLight で描く。

local Pool = require(script.Parent.Pool)
local Units = require(script.Parent.Units)

local MM = Units.MM
local MAX_SIZE = 2048 -- Part の一辺の上限 (stud)
local HIDDEN = CFrame.new(0, 5000, 0)

-- engine/kizu/engine/scene.kizu の material_* (16 から先はゲームが足す。Stage.new の materials)。
-- material は Roblox の Material、glass は透かして映り込ませる、top は輪をほかの物に隠さない。
export type MaterialSpec = { material: Enum.Material, glass: boolean?, top: boolean? }
local ENGINE_MATERIALS: { [number]: MaterialSpec } = {
	[0] = { material = Enum.Material.SmoothPlastic }, -- plain
	[1] = { material = Enum.Material.Metal },
	[2] = { material = Enum.Material.Glass, glass = true },
	[3] = { material = Enum.Material.Neon }, -- glow
}
local PLAIN: MaterialSpec = ENGINE_MATERIALS[0]
local SHAPES = { [0] = Enum.PartType.Block, Enum.PartType.Ball, Enum.PartType.Cylinder }
local RING = 3

local function scenePage(scene, index: number)
	if index <= 4096 then
		return scene, index
	end
	return scene.pages[math.floor((index - 1) / 4096)], (index - 1) % 4096 + 1
end

local Stage = {}
Stage.__index = Stage

-- materials: ゲームが足す材質 (番号 → MaterialSpec)。
function Stage.new(parent: Instance, materials: { [number]: MaterialSpec }?)
	local folder = Instance.new("Folder")
	folder.Name = "Stage"
	folder.Parent = parent
	local specs = table.clone(ENGINE_MATERIALS)
	if materials then
		for id, spec in materials do
			specs[id] = spec
		end
	end
	return setmetatable({ folder = folder, pool = Pool.new(), parts = {}, last = {}, rings = {}, lights = {}, materials = specs }, Stage)
end

local function newPart(folder: Instance): Part
	local part = Instance.new("Part")
	part.Anchored = true
	part.CanCollide = false
	part.CanQuery = false
	part.CanTouch = false
	part.TopSurface = Enum.SurfaceType.Smooth
	part.BottomSurface = Enum.SurfaceType.Smooth
	part.CFrame = HIDDEN
	part.Parent = folder
	return part
end

local function clampSize(v: number): number
	return math.clamp(v * MM, 0.01, MAX_SIZE)
end

function Stage:show(scene)
	local slots, boxes, hidden = self.pool:frame(scene)
	local parts, last = self.parts, self.last
	local moved: { BasePart } = {}
	local frames: { CFrame } = {}
	for k, slot in slots do
		local s, i = scenePage(scene, boxes[k])
		local part = parts[slot]
		local seen = last[slot]
		if not part then
			part = newPart(self.folder)
			parts[slot] = part
			seen = {}
			last[slot] = seen
		end
		local w, h, d = s.w[i], s.h[i], s.d[i]
		if seen.w ~= w or seen.h ~= h or seen.d ~= d then
			seen.w, seen.h, seen.d = w, h, d
			part.Size = Vector3.new(clampSize(w), clampSize(h), clampSize(d))
		end
		local color = s.color[i]
		if seen.color ~= color then
			seen.color = color
			part.Color = Units.color(color)
		end
		local material, alpha, shape = s.material[i], s.alpha[i], s.shape[i]
		if seen.material ~= material or seen.alpha ~= alpha then
			seen.material, seen.alpha = material, alpha
			local spec = self.materials[material] or PLAIN
			part.Material = spec.material
			part.Transparency = if spec.glass then 0.3 else 1 - alpha / 1000
			part.Reflectance = if spec.glass then 0.15 else 0
		end
		if seen.shape ~= shape then
			seen.shape = shape
			part.Shape = SHAPES[shape] or Enum.PartType.Block
		end
		table.insert(moved, part)
		table.insert(frames, Units.cframe(s.x[i], s.y[i], s.z[i], s.yaw[i], s.pitch[i], s.roll[i]))
	end
	for _, slot in hidden do
		table.insert(moved, parts[slot])
		table.insert(frames, HIDDEN)
	end
	if #moved > 0 then
		workspace:BulkMoveTo(moved, frames, Enum.BulkMoveMode.FireCFrameChanged)
	end
	self:showRings(scene)
	self:showLights(scene)
end

-- 寝た輪 (外の直径 w、内の直径 d、厚さ h)。top の材質の輪はほかの物に隠れない。
function Stage:showRings(scene)
	local k = 0
	for index = 1, scene.count do
		local s, i = scenePage(scene, index)
		if s.shape[i] ~= RING then
			continue
		end
		k += 1
		local ring = self.rings[k]
		if not ring then
			ring = Instance.new("CylinderHandleAdornment")
			ring.Adornee = workspace.Terrain
			ring.ZIndex = 1
			ring.Parent = self.folder
			self.rings[k] = ring
		end
		ring.Visible = true
		ring.AlwaysOnTop = (self.materials[s.material[i]] or PLAIN).top == true
		ring.CFrame = CFrame.new(s.x[i] * MM, s.y[i] * MM, s.z[i] * MM) * CFrame.Angles(math.pi / 2, 0, 0)
		ring.Height = math.max(s.h[i] * MM, 0.01)
		ring.Radius = s.w[i] * MM / 2
		ring.InnerRadius = s.d[i] * MM / 2
		ring.Color3 = Units.color(s.color[i])
		ring.Transparency = 1 - s.alpha[i] / 1000
	end
	for j = k + 1, #self.rings do
		self.rings[j].Visible = false
	end
end

-- 点の明かり (power 1 = 1000 で強い光)。明かりごとに見えない Part に付ける。
function Stage:showLights(scene)
	for i = 1, 4 do
		local light = self.lights[i]
		if not light then
			local anchor = newPart(self.folder)
			anchor.Transparency = 1
			anchor.Size = Vector3.one
			light = Instance.new("PointLight")
			light.Parent = anchor
			self.lights[i] = light
		end
		if i > scene.lights then
			light.Enabled = false
			continue
		end
		light.Enabled = true
		light.Brightness = scene.lpower[i] / 1000 * 12
		light.Range = math.min(scene.lrange[i] * MM, 60)
		light.Color = Units.color(scene.lcolor[i])
		local anchor = light.Parent :: BasePart
		anchor.CFrame = CFrame.new(scene.lx[i] * MM, scene.ly[i] * MM, scene.lz[i] * MM)
	end
end

return Stage
