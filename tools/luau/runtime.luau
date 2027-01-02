-- kizu2luau の補助関数 (変換したモジュールの先頭にそのまま入る)。
-- u64 は (上位 32 bit, 下位 32 bit) の 2 つの数で持ち、どの計算も 2^53 を超えない範囲で正確に行う。

local TWO32 = 4294967296
local TWO31 = 2147483648
local bit32 = bit32

local function kz_fail(kind: string): never
	error("kizu: " .. kind, 2)
end

local function kz_fail_bounds(index: number, length: number): never
	error(string.format("kizu: index %d out of bounds for length %d", index, length), 2)
end

-- 値の複製 (struct と配列は table)。中の table も複製する。
-- []u8 (文字列) を比べる: 同じなら 0、a が前なら負、後なら正 (byte の順)。
local function kz_compare(a: string, b: string): number
	if a == b then
		return 0
	end
	local n = math.min(#a, #b)
	for i = 1, n do
		local x, y = string.byte(a, i), string.byte(b, i)
		if x ~= y then
			return x - y
		end
	end
	return #a - #b
end

-- 文字列でない slice の一部 [start, end) (要素は共有する。slice は読むだけ)。
local function kz_slice(items: { any }, start: number, finish: number): { any }
	return table.move(items, start + 1, finish, 1, {})
end

local function kz_bytes(items: { number }): string
	local parts = {}
	for at = 1, #items, 4096 do
		table.insert(parts, string.char(table.unpack(items, at, math.min(at + 4095, #items))))
	end
	return table.concat(parts)
end

local function kz_copy(value: any): any
	if type(value) ~= "table" then
		return value
	end
	local out = table.clone(value)
	for key, item in out do
		if type(item) == "table" then
			out[key] = kz_copy(item)
		end
	end
	return out
end

-- 参照先の table の中身を、別の値で置き換える (同じ table を指す人には新しい中身が見える)。
local function kz_assign(target: any, value: any)
	for key, item in value do
		target[key] = kz_copy(item)
	end
end

-- フィールドを 1 つ変えた新しい値。
local function kz_with(value: any, key: string, item: any): any
	local out = table.clone(value)
	out[key] = item
	return out
end

local function kz_with2(value: any, key1: string, item1: any, key2: string, item2: any): any
	local out = table.clone(value)
	out[key1] = item1
	out[key2] = item2
	return out
end

local function kz_fill_with(n: number, make: () -> any): { any }
	local out = table.create(n)
	for k = 1, n do
		out[k] = make()
	end
	return out
end

-- 0 方向へ切る (kizu の整数の割り算と同じ)。
local function kz_trunc(x: number): number
	if x >= 0 then
		return math.floor(x)
	end
	return math.ceil(x)
end

local function kz_ftoi(x: number): number
	if x ~= x then
		return 0
	end
	return kz_trunc(x)
end

local function kz_idiv(a: number, b: number): number
	if b == 0 then
		kz_fail("division by zero")
	end
	local q = kz_trunc(a / b)
	-- 大きな数で a / b が丸められた時のずれを直す。
	local r = a - q * b
	if r ~= 0 and (r > 0) ~= (a > 0) then
		if (b > 0) == (a > 0) then
			q -= 1
		else
			q += 1
		end
	elseif math.abs(r) >= math.abs(b) then
		if (b > 0) == (a > 0) then
			q += 1
		else
			q -= 1
		end
	end
	return q
end

local function kz_irem(a: number, b: number): number
	return a - b * kz_idiv(a, b)
end

local function kz_wrap_u8(x: number): number
	return x % 256
end
local function kz_wrap_i8(x: number): number
	return (x + 128) % 256 - 128
end
local function kz_wrap_u16(x: number): number
	return x % 65536
end
local function kz_wrap_i16(x: number): number
	return (x + 32768) % 65536 - 32768
end
local function kz_wrap_u32(x: number): number
	return x % TWO32
end
local function kz_wrap_i32(x: number): number
	return (x + TWO31) % TWO32 - TWO31
end

-- --- u64 ---------------------------------------------------------------------

local function kz_u64_from_i64(n: number): (number, number)
	local lo = n % TWO32
	local hi = ((n - lo) / TWO32) % TWO32
	return hi, lo
end

local function kz_u64_from_f64(x: number): (number, number)
	x = kz_trunc(x)
	if x < 0 then
		return kz_u64_from_i64(x)
	end
	local hi = math.floor(x / TWO32)
	return hi % TWO32, x - hi * TWO32
end

local function kz_u64_to_f64(hi: number, lo: number): number
	return hi * TWO32 + lo
end

local function kz_u64_to_i64(hi: number, lo: number): number
	if hi >= TWO31 then
		return (hi - TWO32) * TWO32 + lo
	end
	return hi * TWO32 + lo
end

local function kz_u64_add(ah: number, al: number, bh: number, bl: number): (number, number)
	local lo = al + bl
	local carry = 0
	if lo >= TWO32 then
		lo -= TWO32
		carry = 1
	end
	return (ah + bh + carry) % TWO32, lo
end

local function kz_u64_sub(ah: number, al: number, bh: number, bl: number): (number, number)
	local lo = al - bl
	local borrow = 0
	if lo < 0 then
		lo += TWO32
		borrow = 1
	end
	return (ah - bh - borrow) % TWO32, lo
end

-- 32 bit 同士の積を、16 bit ずつに分けて正確に (上位, 下位) で返す。
local function mul32(x: number, y: number): (number, number)
	local x1, x0 = math.floor(x / 65536), x % 65536
	local y1, y0 = math.floor(y / 65536), y % 65536
	local p00 = x0 * y0
	local mid = x0 * y1 + x1 * y0
	local low = p00 + (mid % 65536) * 65536
	local carry = math.floor(low / TWO32)
	return x1 * y1 + math.floor(mid / 65536) + carry, low % TWO32
end

local function kz_u64_mul(ah: number, al: number, bh: number, bl: number): (number, number)
	local hi, lo = mul32(al, bl)
	local _, c1 = mul32(ah, bl)
	local _, c2 = mul32(al, bh)
	return (hi + c1 + c2) % TWO32, lo
end

local function kz_u64_mul_wide(ah: number, al: number, bh: number, bl: number): { hi_hi: number, hi_lo: number, lo_hi: number, lo_lo: number }
	local p00_h, p00_l = mul32(al, bl)
	local p01_h, p01_l = mul32(al, bh)
	local p10_h, p10_l = mul32(ah, bl)
	local p11_h, p11_l = mul32(ah, bh)
	local s1 = p00_h + p01_l + p10_l
	local lo_hi = s1 % TWO32
	local c1 = math.floor(s1 / TWO32)
	local s2 = p11_l + p01_h + p10_h + c1
	local hi_lo = s2 % TWO32
	local c2 = math.floor(s2 / TWO32)
	return {
		hi_hi = (p11_h + c2) % TWO32,
		hi_lo = hi_lo,
		lo_hi = lo_hi,
		lo_lo = p00_l,
	}
end

local function kz_u64_clz(ah: number, al: number): (number, number)
	if ah ~= 0 then
		return 0, bit32.countlz(ah)
	end
	return 0, 32 + bit32.countlz(al)
end

local function kz_u64_ctz(ah: number, al: number): (number, number)
	if al ~= 0 then
		return 0, bit32.countrz(al)
	end
	return 0, 32 + bit32.countrz(ah)
end

local function kz_u64_band(ah: number, al: number, bh: number, bl: number): (number, number)
	return bit32.band(ah, bh), bit32.band(al, bl)
end

local function kz_u64_bor(ah: number, al: number, bh: number, bl: number): (number, number)
	return bit32.bor(ah, bh), bit32.bor(al, bl)
end

local function kz_u64_bxor(ah: number, al: number, bh: number, bl: number): (number, number)
	return bit32.bxor(ah, bh), bit32.bxor(al, bl)
end

local function kz_u64_bnot(ah: number, al: number): (number, number)
	return bit32.bnot(ah), bit32.bnot(al)
end

local function kz_u64_shl(ah: number, al: number, _: number, n: number): (number, number)
	n = n % 64
	if n == 0 then
		return ah, al
	end
	if n >= 32 then
		return bit32.lshift(al, n - 32), 0
	end
	return bit32.bor(bit32.lshift(ah, n), bit32.rshift(al, 32 - n)), bit32.lshift(al, n)
end

local function kz_u64_shr(ah: number, al: number, _: number, n: number): (number, number)
	n = n % 64
	if n == 0 then
		return ah, al
	end
	if n >= 32 then
		return 0, bit32.rshift(ah, n - 32)
	end
	return bit32.rshift(ah, n), bit32.bor(bit32.rshift(al, n), bit32.lshift(ah, 32 - n))
end

local function kz_u64_div(ah: number, al: number, bh: number, bl: number): (number, number)
	-- 1 bit ずつ割る (使う所が少ないので遅くてよい)。
	if bh == 0 and bl == 0 then
		kz_fail("division by zero")
	end
	local qh, ql, rh, rl = 0, 0, 0, 0
	for k = 63, 0, -1 do
		rh, rl = kz_u64_shl(rh, rl, 0, 1)
		local bit = if k >= 32 then bit32.extract(ah, k - 32) else bit32.extract(al, k)
		rl = bit32.bor(rl, bit)
		if rh > bh or (rh == bh and rl >= bl) then
			rh, rl = kz_u64_sub(rh, rl, bh, bl)
			if k >= 32 then
				qh = bit32.replace(qh, 1, k - 32)
			else
				ql = bit32.replace(ql, 1, k)
			end
		end
	end
	return qh, ql
end

local function kz_u64_rem(ah: number, al: number, bh: number, bl: number): (number, number)
	local qh, ql = kz_u64_div(ah, al, bh, bl)
	local ph, pl = kz_u64_mul(qh, ql, bh, bl)
	return kz_u64_sub(ah, al, ph, pl)
end

local function kz_u64_eq(ah: number, al: number, bh: number, bl: number): boolean
	return ah == bh and al == bl
end
local function kz_u64_ne(ah: number, al: number, bh: number, bl: number): boolean
	return ah ~= bh or al ~= bl
end
local function kz_u64_lt(ah: number, al: number, bh: number, bl: number): boolean
	return ah < bh or (ah == bh and al < bl)
end
local function kz_u64_le(ah: number, al: number, bh: number, bl: number): boolean
	return ah < bh or (ah == bh and al <= bl)
end
local function kz_u64_gt(ah: number, al: number, bh: number, bl: number): boolean
	return ah > bh or (ah == bh and al > bl)
end
local function kz_u64_ge(ah: number, al: number, bh: number, bl: number): boolean
	return ah > bh or (ah == bh and al >= bl)
end

-- f64 のビット列 (IEEE 754) を u64 で。
local bits_buffer = buffer.create(8)
local function kz_bits(x: number): (number, number)
	buffer.writef64(bits_buffer, 0, x)
	return buffer.readu32(bits_buffer, 4), buffer.readu32(bits_buffer, 0)
end

local function kz_from_bits(hi: number, lo: number): number
	buffer.writeu32(bits_buffer, 0, lo)
	buffer.writeu32(bits_buffer, 4, hi)
	return buffer.readf64(bits_buffer, 0)
end

-- 小さな正の整数のビット演算 (2^32 未満なら bit32、それ以外は u64 で)。
local function kz_band(a: number, b: number): number
	if a >= 0 and b >= 0 and a < TWO32 and b < TWO32 then
		return bit32.band(a, b)
	end
	local ah, al = kz_u64_from_i64(a)
	local bh, bl = kz_u64_from_i64(b)
	return kz_u64_to_i64(kz_u64_band(ah, al, bh, bl))
end

local function kz_bor(a: number, b: number): number
	if a >= 0 and b >= 0 and a < TWO32 and b < TWO32 then
		return bit32.bor(a, b)
	end
	local ah, al = kz_u64_from_i64(a)
	local bh, bl = kz_u64_from_i64(b)
	return kz_u64_to_i64(kz_u64_bor(ah, al, bh, bl))
end

local function kz_bxor(a: number, b: number): number
	local ah, al = kz_u64_from_i64(a)
	local bh, bl = kz_u64_from_i64(b)
	return kz_u64_to_i64(kz_u64_bxor(ah, al, bh, bl))
end

local function kz_shl(a: number, n: number): number
	local ah, al = kz_u64_from_i64(a)
	return kz_u64_to_i64(kz_u64_shl(ah, al, 0, n))
end

-- 算術右シフト (負の数は -∞ 方向へ)。
local function kz_shr(a: number, n: number): number
	return math.floor(a / 2 ^ n)
end

local function kz_overlay_page(o, index: number)
	if index < 4096 then
		return o
	end
	return o.pages[math.floor(index / 4096)]
end

local function kz_overlay_grow(o, needed: number): boolean
	if o.pages == 0 then o.pages = {} end
	while needed > (o.page_count + 1) * 4096 do
		local page = {}
		for key, column in o do
			if type(column) == "table" and key ~= "pages" then
				page[key] = {}
			end
		end
		o.page_count += 1
		o.pages[o.page_count] = page
	end
	return true
end

local function kz_overlay_release(o)
	o.pages = 0
	o.page_count = 0
	o.count = 0
	o.args_used = 0
end

local function kz_scene_page(s, index: number)
	if index < 4096 then
		return s
	end
	return s.pages[math.floor(index / 4096)]
end

local function kz_scene_grow(s, needed: number): boolean
	if s.pages == 0 then s.pages = {} end
	while needed > (s.page_count + 1) * 4096 do
		local page = {}
		for key, column in s do
			if type(column) == "table" and key ~= "pages" then
				page[key] = {}
			end
		end
		s.page_count += 1
		s.pages[s.page_count] = page
	end
	return true
end

local function kz_scene_release(s)
	s.pages = 0
	s.page_count = 0
	s.count = 0
	s.meshes = 0
end
