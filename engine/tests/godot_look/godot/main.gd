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
