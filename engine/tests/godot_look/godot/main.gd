extends Node3D

var out := ""
var spec := {}
var at := -1
var start := 0
var saving := false
var holder: Node3D
var compatibility := false


func shader_input(v: float) -> float:
	if not compatibility or v <= 0.0:
		return v
	var c := pow(v, 1.0 / 2.4)
	for i in 40:
		var f := c * (c * (c * 0.305306011 + 0.682171111) + 0.012522878) - v
		var d := c * (c * 0.915918033 + 1.364342222) + 0.012522878
		c -= f / d
	return c


func flat(light: Array) -> ShaderMaterial:
	var s := Shader.new()
	s.code = "shader_type spatial;\nrender_mode unshaded, cull_disabled;\nuniform vec3 c;\nvoid fragment() { ALBEDO = c; }\n"
	var m := ShaderMaterial.new()
	m.shader = s
	m.set_shader_parameter("c", Vector3(shader_input(light[0]), shader_input(light[1]), shader_input(light[2])))
	return m


func rect(r: Dictionary) -> void:
	var q := QuadMesh.new()
	q.size = Vector2((r["x1"] - r["x0"]) / 100.0, (r["y1"] - r["y0"]) / 100.0)
	var mi := MeshInstance3D.new()
	mi.mesh = q
	mi.material_override = flat(r["light"])
	mi.position = Vector3(((r["x0"] + r["x1"]) * 0.5 - 640.0) / 100.0, (360.0 - (r["y0"] + r["y1"]) * 0.5) / 100.0, r["layer"] * 0.001)
	holder.add_child(mi)


func rgb(v) -> Color:
	var n := int(v)
	return Color8((n >> 16) & 255, (n >> 8) & 255, n & 255)


func vec(v: Array) -> Vector3:
	return Vector3(v[0], v[1], v[2])


func plate(p: Dictionary) -> void:
	var q := QuadMesh.new()
	q.size = Vector2(1, 1)
	var m := StandardMaterial3D.new()
	m.albedo_color = rgb(p["color"])
	m.roughness = p["rough"]
	m.metallic_specular = p["specular"]
	m.metallic = p.get("metal", 0.0)
	if p.get("diffuse", "") == "lambert":
		m.diffuse_mode = BaseMaterial3D.DIFFUSE_LAMBERT
	var mi := MeshInstance3D.new()
	mi.mesh = q
	mi.material_override = m
	mi.transform = Transform3D(Basis(vec(p["columns"][0]), vec(p["columns"][1]), vec(p["columns"][2])), vec(p["center"]))
	holder.add_child(mi)


func sky_material(s: Dictionary) -> Material:
	if s.has("code"):
		var shader := Shader.new()
		shader.code = s["code"]
		var sm := ShaderMaterial.new()
		sm.shader = shader
		return sm
	var m := ProceduralSkyMaterial.new()
	m.sky_top_color = rgb(s["top"])
	m.sky_horizon_color = rgb(s["horizon"])
	m.sky_curve = s["curve"]
	m.ground_bottom_color = rgb(s["bottom"])
	m.ground_horizon_color = rgb(s["ground_horizon"])
	m.ground_curve = s["ground_curve"]
	m.use_debanding = false
	return m


func lit_environment(c: Dictionary) -> Environment:
	var env := Environment.new()
	env.background_mode = Environment.BG_COLOR
	env.background_color = Color(0, 0, 0)
	if c["tonemap"] == "linear":
		env.tonemap_mode = Environment.TONE_MAPPER_LINEAR
	else:
		env.tonemap_mode = Environment.TONE_MAPPER_ACES
	env.tonemap_exposure = c["exposure"]
	env.tonemap_white = c["white"]
	if c["ambient"] == null:
		env.ambient_light_source = Environment.AMBIENT_SOURCE_DISABLED
	else:
		env.ambient_light_source = Environment.AMBIENT_SOURCE_COLOR
		env.ambient_light_color = rgb(c["ambient"])
		env.ambient_light_energy = c["ambient_energy"]
	var sky := Sky.new()
	sky.sky_material = sky_material(c["sky"])
	sky.process_mode = Sky.PROCESS_MODE_QUALITY
	env.sky = sky
	if c["reflect"]:
		env.reflected_light_source = Environment.REFLECTION_SOURCE_SKY
	else:
		env.reflected_light_source = Environment.REFLECTION_SOURCE_DISABLED
	return env


func lit_case(c: Dictionary) -> void:
	var we := WorldEnvironment.new()
	we.environment = lit_environment(c)
	holder.add_child(we)
	var cam := Camera3D.new()
	cam.fov = 90.0
	cam.near = 0.05
	cam.far = 100.0
	cam.position = Vector3(0, 0, c["eye"])
	holder.add_child(cam)
	cam.make_current()
	if c["sun"] != null:
		var s: Dictionary = c["sun"]
		var light := DirectionalLight3D.new()
		light.light_color = rgb(s["color"])
		light.light_energy = s["energy"]
		light.light_specular = s["specular"]
		light.sky_mode = DirectionalLight3D.SKY_MODE_LIGHT_ONLY
		holder.add_child(light)
		var e := deg_to_rad(s["elevation"])
		var a := deg_to_rad(s["azimuth"])
		var toward := Vector3(cos(e) * sin(a), sin(e), cos(e) * cos(a))
		light.look_at_from_position(Vector3.ZERO, -toward, Vector3(0, 0, 1) if abs(toward.y) > 0.99 else Vector3.UP)
	for p in c["plates"]:
		plate(p)


func field_environment(c: Dictionary) -> Environment:
	var env := Environment.new()
	env.background_mode = Environment.BG_SKY
	var m := ProceduralSkyMaterial.new()
	m.sky_top_color = Color(c["sky_top"][0], c["sky_top"][1], c["sky_top"][2])
	m.sky_horizon_color = Color(c["sky_horizon"][0], c["sky_horizon"][1], c["sky_horizon"][2])
	m.sky_curve = c["sky_curve"]
	m.ground_horizon_color = Color(c["ground_horizon"][0], c["ground_horizon"][1], c["ground_horizon"][2])
	m.ground_bottom_color = Color(c["ground_bottom"][0], c["ground_bottom"][1], c["ground_bottom"][2])
	m.ground_curve = c["ground_curve"]
	m.use_debanding = false
	var sky := Sky.new()
	sky.sky_material = m
	sky.process_mode = Sky.PROCESS_MODE_QUALITY
	env.sky = sky
	env.ambient_light_source = Environment.AMBIENT_SOURCE_COLOR
	env.ambient_light_color = rgb(c["ambient"])
	env.ambient_light_energy = c["ambient_energy"]
	env.reflected_light_source = Environment.REFLECTION_SOURCE_SKY
	env.tonemap_mode = Environment.TONE_MAPPER_ACES
	env.tonemap_exposure = c["exposure"]
	env.tonemap_white = c["white"]
	env.adjustment_enabled = c["adjust"]
	env.adjustment_saturation = c["saturation"]
	env.adjustment_contrast = c["contrast"]
	env.glow_enabled = c["glow"]
	env.glow_intensity = c["intensity"]
	env.glow_bloom = c["bloom"]
	env.glow_hdr_threshold = c["threshold"]
	env.fog_enabled = c["fog"]
	env.fog_density = c["fog_density"]
	env.fog_light_color = rgb(c["fog_color"])
	env.fog_sky_affect = 0.0
	return env


func field_case(c: Dictionary) -> void:
	var we := WorldEnvironment.new()
	we.environment = field_environment(c)
	holder.add_child(we)
	var cam := Camera3D.new()
	cam.fov = c["fov"]
	cam.near = c["near"]
	cam.far = c["far"]
	holder.add_child(cam)
	cam.look_at_from_position(vec(c["eye"]), vec(c["target"]), Vector3.UP)
	cam.make_current()
	var light := DirectionalLight3D.new()
	light.rotation_degrees = vec(c["sun_rotation"])
	light.light_color = rgb(c["sun_color"])
	light.light_energy = c["sun_energy"]
	light.shadow_enabled = c["shadow"]
	holder.add_child(light)
	var plane := PlaneMesh.new()
	plane.size = Vector2(c["ground_size"][0], c["ground_size"][1])
	var m := StandardMaterial3D.new()
	m.albedo_color = rgb(c["ground_color"])
	m.roughness = c["ground_rough"]
	var mi := MeshInstance3D.new()
	mi.mesh = plane
	mi.material_override = m
	holder.add_child(mi)


func environment(c: Dictionary) -> Environment:
	var env := Environment.new()
	env.background_mode = Environment.BG_COLOR
	env.background_color = Color(0, 0, 0)
	env.tonemap_mode = Environment.TONE_MAPPER_ACES
	env.tonemap_exposure = c["exposure"]
	env.tonemap_white = c["white"]
	env.glow_enabled = c["glow"]
	env.glow_blend_mode = [Environment.GLOW_BLEND_MODE_SOFTLIGHT, Environment.GLOW_BLEND_MODE_SCREEN, Environment.GLOW_BLEND_MODE_ADDITIVE][int(c["blend"])]
	env.glow_hdr_threshold = c["threshold"]
	env.glow_hdr_scale = c["scale"]
	env.glow_intensity = c["intensity"]
	env.glow_bloom = c["bloom"]
	env.glow_strength = 1.0
	env.glow_normalized = false
	for i in 7:
		env.set_glow_level(i, c["levels"][i])
	return env


func _ready() -> void:
	var args := OS.get_cmdline_user_args()
	out = args[0]
	spec = JSON.parse_string(FileAccess.get_file_as_string(args[1]))
	compatibility = RenderingServer.get_current_rendering_method() == "gl_compatibility"
	next_case()


func next_case() -> void:
	at += 1
	if holder:
		holder.queue_free()
	if at >= spec["cases"].size():
		get_tree().quit()
		return
	holder = Node3D.new()
	add_child(holder)
	if spec["cases"][at].has("plates"):
		lit_case(spec["cases"][at])
		start = Engine.get_frames_drawn()
		return
	if spec["cases"][at].has("field"):
		field_case(spec["cases"][at])
		start = Engine.get_frames_drawn()
		return
	var we := WorldEnvironment.new()
	we.environment = environment(spec["cases"][at])
	holder.add_child(we)
	var cam := Camera3D.new()
	cam.projection = Camera3D.PROJECTION_ORTHOGONAL
	cam.size = 7.2
	cam.position = Vector3(0, 0, 5)
	holder.add_child(cam)
	cam.make_current()
	for r in spec["scenes"][spec["cases"][at]["scene"]]:
		rect(r)
	start = Engine.get_frames_drawn()


func _process(_delta: float) -> void:
	if saving or Engine.get_frames_drawn() - start < 10:
		return
	saving = true
	await RenderingServer.frame_post_draw
	get_viewport().get_texture().get_image().save_png(out + "/" + spec["cases"][at]["name"] + ".png")
	saving = false
	next_case()
