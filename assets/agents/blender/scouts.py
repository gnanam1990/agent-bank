"""Build, animate and render the Agent Bank mascots (Scout A and Scout B) in Blender.

Needs Blender 5.0 or later (the EEVEE engine id and slotted-action API used here). Run headless from the
repository root; --python-exit-code 1 makes a bad option or a script error fail the shell command:
  blender -b --factory-startup --python-exit-code 1 -P assets/agents/blender/scouts.py -- \
      --mode hero|avatar_a|avatar_b|web [--out assets/agents/renders] [--still 1,80,140] [--scale 50]

--out defaults to assets/agents/renders (gitignored), or apps/web/public/mall for web. Without --still the
whole animation is rendered.

hero      1920x1080, 240 frames in the Stock Mall: Scout A hands the plan coin to Scout B (the on-chain
          handover) under shop signs for Coinbase tokenized stocks, then both wave.
avatar_a  768x768 transparent idle loop of Scout A holding the coin.
avatar_b  768x768 transparent idle loop of Scout B with a wave.
web       glTF binaries for the three.js scene: mall.glb, scout-a.glb, scout-b.glb and coin.glb, Y up, static
          (no animation, cameras or lights), text and modifiers baked into meshes. Takes no --still/--scale.
"""

import math
import os
import sys

import bpy

# ---------------------------------------------------------------- palette (the dashboard's tokens)
BASE_BLUE = "#0052FF"
NAVY = "#0A1633"
WHITE_CERAMIC = "#F1F0EC"
AMBER = "#FFB020"

HERO_FRAMES = 240
AVATAR_FRAMES = 120
FPS = 30
LOW_POLY = False  # set by --mode web: fewer sphere and torus segments for real-time use


def hex_rgb(hex_color):
    """'#RRGGBB' -> sRGB-encoded channels in 0..1."""
    h = hex_color.lstrip("#")
    return [int(h[i:i + 2], 16) / 255.0 for i in (0, 2, 4)]


def srgb(hex_color, alpha=1.0):
    out = [c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in hex_rgb(hex_color)]
    return (*out, alpha)


MODES = ("hero", "avatar_a", "avatar_b", "web")
MIN_BLENDER = (5, 0, 0)
HERE = os.path.dirname(os.path.abspath(__file__))
DEFAULT_OUT = os.path.normpath(os.path.join(HERE, os.pardir, "renders"))
WEB_OUT = os.path.normpath(os.path.join(HERE, os.pardir, os.pardir, os.pardir, "apps", "web", "public", "mall"))


def fail(message):
    """Stop with a non-zero exit code before anything is built or written."""
    raise SystemExit(f"scouts.py: {message}")


def parse_frames(text, last_frame):
    """'1,80,140' -> [1, 80, 140]; every entry must be a frame inside the animation."""
    frames = []
    for entry in text.split(","):
        if not entry.strip().isdigit():
            fail(f"--still takes frame numbers separated by commas, got {text!r}")
        frame = int(entry)
        if not 1 <= frame <= last_frame:
            fail(f"--still frame {frame} is outside 1..{last_frame}")
        frames.append(frame)
    return tuple(frames)


def parse_args(argv):
    """Read and validate every option up front, so a typo never overwrites a saved scene."""
    raw = {}
    if len(argv) % 2:
        fail(f"option {argv[-1]} needs a value")
    for flag, value in zip(argv[::2], argv[1::2]):
        name = flag[2:] if flag.startswith("--") else ""
        if name not in ("mode", "out", "still", "scale"):
            fail(f"unknown option {flag}")
        if value.startswith("--"):
            fail(f"option {flag} needs a value")
        raw[name] = value

    mode = raw.get("mode", "hero")
    if mode not in MODES:
        fail(f"--mode must be one of {', '.join(MODES)}, got {mode!r}")
    if mode == "web" and ("still" in raw or "scale" in raw):
        fail("--still and --scale do not apply to --mode web")
    scale_text = raw.get("scale", "100")
    if not scale_text.isdigit() or not 1 <= int(scale_text) <= 100:
        fail(f"--scale takes a percentage from 1 to 100, got {scale_text!r}")
    last_frame = HERO_FRAMES if mode == "hero" else AVATAR_FRAMES
    stills = parse_frames(raw["still"], last_frame) if "still" in raw else ()
    out = os.path.abspath(raw.get("out", WEB_OUT if mode == "web" else DEFAULT_OUT))
    return {"mode": mode, "out": out, "stills": stills, "scale": int(scale_text)}


# ---------------------------------------------------------------- scene helpers
def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    return bpy.context.scene


def link(obj):
    bpy.context.scene.collection.objects.link(obj)
    return obj


def empty(name, loc=(0, 0, 0)):
    obj = bpy.data.objects.new(name, None)
    obj.location = loc
    obj.empty_display_size = 0.1
    return link(obj)


def parent_keep(child, parent):
    bpy.context.view_layer.update()
    child.parent = parent
    child.matrix_parent_inverse = parent.matrix_world.inverted()


def smooth(obj):
    for poly in obj.data.polygons:
        poly.use_smooth = True


def finish_mesh(obj, name, dims=None, mat=None):
    obj.name = name
    if dims is not None:
        obj.scale = dims
        bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    smooth(obj)
    if mat is not None:
        obj.data.materials.append(mat)
    return obj


def rounded_box(name, dims, loc, radius, mat, levels=2):
    bpy.ops.mesh.primitive_cube_add(size=1, location=loc)
    obj = finish_mesh(bpy.context.active_object, name, dims, mat)
    bevel = obj.modifiers.new("Bevel", "BEVEL")
    bevel.width = radius
    bevel.segments = 4
    bevel.limit_method = "NONE"
    sub = obj.modifiers.new("Subsurf", "SUBSURF")
    sub.levels = levels
    sub.render_levels = levels + 1
    return obj


def ellipsoid(name, radii, loc, mat, rot=(0, 0, 0)):
    segments, rings = (32, 16) if LOW_POLY else (48, 24)
    bpy.ops.mesh.primitive_uv_sphere_add(radius=1, segments=segments, ring_count=rings, location=loc, rotation=rot)
    return finish_mesh(bpy.context.active_object, name, radii, mat)


def cylinder(name, radius, depth, loc, mat, rot=(0, 0, 0), verts=48):
    bpy.ops.mesh.primitive_cylinder_add(vertices=verts, radius=radius, depth=depth, location=loc, rotation=rot)
    return finish_mesh(bpy.context.active_object, name, None, mat)


def torus(name, major, minor, loc, mat, rot=(0, 0, 0), scale=(1, 1, 1)):
    major_segs, minor_segs = (64, 12) if LOW_POLY else (96, 16)
    bpy.ops.mesh.primitive_torus_add(major_radius=major, minor_radius=minor, major_segments=major_segs,
                                     minor_segments=minor_segs, location=loc, rotation=rot)
    obj = finish_mesh(bpy.context.active_object, name, None, mat)
    obj.scale = scale
    return obj


# ---------------------------------------------------------------- materials
def material(name, color, rough=0.3, coat=0.0, metallic=0.0, emit=None, strength=0.0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = srgb(color)
    bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Coat Weight"].default_value = coat
    bsdf.inputs["Coat Roughness"].default_value = 0.08
    if emit is not None:
        bsdf.inputs["Emission Color"].default_value = srgb(emit)
        bsdf.inputs["Emission Strength"].default_value = strength
    return mat


def key_emission(mat, frame, value):
    sock = mat.node_tree.nodes["Principled BSDF"].inputs["Emission Strength"]
    sock.default_value = value
    sock.keyframe_insert("default_value", frame=frame)


# ---------------------------------------------------------------- the characters
def make_scout(kind):
    """Build one scout at the origin. kind is 'a' (blue, coin bearer) or 'b' (white, amber, satchel)."""
    is_a = kind == "a"
    tag = "A" if is_a else "B"
    body_col = BASE_BLUE if is_a else WHITE_CERAMIC
    glow = "#3D8BFF" if is_a else AMBER
    eye_col = "#D6F4FF" if is_a else "#FFD873"

    shell = material(f"{tag}_shell", body_col, rough=0.28 if is_a else 0.34, coat=0.7)
    navy = material(f"{tag}_navy", NAVY, rough=0.35, coat=0.4)
    visor = (material(f"{tag}_visor", NAVY, rough=0.04, coat=1.0, emit="#1B3A8C", strength=0.3) if is_a
             else material(f"{tag}_visor", "#B86A08", rough=0.05, coat=1.0, emit="#FF9A1F", strength=0.5))
    eyes_mat = material(f"{tag}_eyes", eye_col, emit=eye_col, strength=5.0)
    orb_mat = material(f"{tag}_orb", glow, emit=glow, strength=7.0)
    ring_mat = material(f"{tag}_ring", glow, emit=glow, strength=5.0)

    root = empty(f"{tag}_root")
    head = empty(f"{tag}_head_pivot", (0, 0, 0.95))
    parent_keep(head, root)

    parts = [
        rounded_box(f"{tag}_body", (1.1, 0.95, 0.8), (0, 0, 0.56), 0.3, shell),
        ellipsoid(f"{tag}_base", (0.44, 0.38, 0.16), (0, 0, 0.17), navy),
        torus(f"{tag}_ring", 0.44, 0.024, (0, 0, -0.27), ring_mat),
    ]
    head_parts = [rounded_box(f"{tag}_head", (1.08, 0.92, 0.78), (0, 0, 1.33), 0.32, shell),
                  rounded_box(f"{tag}_visor", (0.82, 0.2, 0.54), (0, -0.39, 1.33), 0.14, visor)]
    eyes = [rounded_box(f"{tag}_eye_{'l' if side < 0 else 'r'}", (0.11, 0.05, 0.19 if is_a else 0.14),
                        (side * 0.17, -0.5, 1.35), 0.05, eyes_mat) for side in (-1, 1)]
    head_parts.extend(eyes)

    if is_a:
        head_parts.append(cylinder(f"{tag}_ant_base", 0.1, 0.06, (0, 0, 1.72), navy))
        head_parts.append(cylinder(f"{tag}_ant_stalk", 0.028, 0.3, (0, 0, 1.88), navy))
        head_parts.append(ellipsoid(f"{tag}_ant_orb", (0.075, 0.075, 0.075), (0, 0, 2.07), orb_mat))
    else:
        for side in (-1, 1):
            tilt = math.radians(22) * side
            base = (side * 0.22, 0, 1.69)
            dx, dz = math.sin(tilt), math.cos(tilt)
            head_parts.append(cylinder(f"{tag}_ant_stalk_{side}", 0.026, 0.28,
                                       (base[0] + 0.14 * dx, 0, base[2] + 0.14 * dz), navy, rot=(0, tilt, 0)))
            head_parts.append(ellipsoid(f"{tag}_ant_ball_{side}", (0.06, 0.06, 0.06),
                                        (base[0] + 0.3 * dx, 0, base[2] + 0.3 * dz), navy))
        parts.append(torus(f"{tag}_strap", 0.6, 0.032, (0, 0, 0.62), navy,
                           rot=(0, math.radians(38), 0), scale=(1.12, 0.84, 1)))
        parts.append(rounded_box(f"{tag}_satchel", (0.3, 0.15, 0.26), (0.36, -0.5, 0.36), 0.06, navy))
        parts.append(ellipsoid(f"{tag}_buckle", (0.028, 0.02, 0.028), (0.36, -0.58, 0.42), ring_mat))

    for p in parts:
        parent_keep(p, root)
    for p in head_parts:
        parent_keep(p, head)

    arms, hands = {}, {}
    for side in (-1, 1):
        key = "px" if side > 0 else "nx"
        pivot = empty(f"{tag}_arm_{key}", (side * 0.56, 0, 0.88))
        parent_keep(pivot, root)
        arm_parts = [
            ellipsoid(f"{tag}_shoulder_{key}", (0.085, 0.085, 0.085), (side * 0.56, 0, 0.86), navy),
            ellipsoid(f"{tag}_upper_{key}", (0.12, 0.13, 0.27), (side * 0.63, 0, 0.62), shell,
                      rot=(0, math.radians(8) * side, 0)),
            ellipsoid(f"{tag}_hand_{key}", (0.09, 0.1, 0.08), (side * 0.66, -0.02, 0.37), navy),
        ]
        for p in arm_parts:
            parent_keep(p, pivot)
        hand = empty(f"{tag}_grip_{key}", (side * 0.68, -0.2, 0.3))
        parent_keep(hand, pivot)
        arms[key], hands[key] = pivot, hand

    return {"root": root, "head": head, "arms": arms, "hands": hands, "eyes": eyes,
            "visor": visor, "ring": ring_mat, "eyes_mat": eyes_mat}


def make_coin():
    coin_mat = material("coin", "#8FB0FF", rough=0.15, coat=1.0, metallic=0.5, emit="#4F8DFF", strength=1.6)
    sign_mat = material("coin_sign", "#FFFFFF", emit="#FFFFFF", strength=5.0)
    coin = cylinder("coin", 0.16, 0.035, (0, 0, 0), coin_mat, rot=(math.radians(90), 0, 0), verts=64)
    bevel = coin.modifiers.new("Bevel", "BEVEL")
    bevel.width = 0.008
    bevel.segments = 3
    bpy.ops.object.text_add(location=(0, 0, 0))
    sign = bpy.context.active_object
    sign.name = "coin_sign"
    sign.data.body = "$"
    sign.data.align_x = "CENTER"
    sign.data.align_y = "CENTER"
    sign.data.size = 0.22
    sign.data.extrude = 0.004
    sign.data.materials.append(sign_mat)
    sign.parent = coin
    sign.location = (0, 0, 0.021)
    back = sign.copy()
    link(back)
    back.parent = coin
    back.location = (0, 0, -0.021)
    back.rotation_euler = (0, math.radians(180), 0)
    return coin


# ---------------------------------------------------------------- animation helpers
def kf(obj, path, frame, value, index=None):
    if index is None:
        setattr(obj, path, value)
        obj.keyframe_insert(path, frame=frame)
    else:
        getattr(obj, path)[index] = value
        obj.keyframe_insert(path, index=index, frame=frame)


def fcurve(obj, path, index):
    act = obj.animation_data.action
    try:
        from bpy_extras.anim_utils import action_get_channelbag_for_slot
        curves = action_get_channelbag_for_slot(act, obj.animation_data.action_slot).fcurves
    except Exception:
        curves = act.fcurves
    return curves.find(path, index=index)


def add_wave(obj, path, index, base, amplitude, period, phase=0.0):
    """Additive sine on one channel (a loop-safe hover or sway)."""
    kf(obj, path, 1, base, index)
    mod = fcurve(obj, path, index).modifiers.new("FNGENERATOR")
    mod.function_type = "SIN"
    mod.amplitude = amplitude
    mod.phase_multiplier = 2 * math.pi / period
    mod.phase_offset = phase
    mod.use_additive = True


def blink(eyes, frame, squint=0.08):
    for eye in eyes:
        kf(eye, "scale", frame - 3, 1.0, 2)
        kf(eye, "scale", frame, squint, 2)
        kf(eye, "scale", frame + 3, 1.0, 2)


def arm(scout, side, frame, degrees):
    kf(scout["arms"][side], "rotation_euler", frame, math.radians(degrees), 1)


def hold(coin, hand, frames, offset=(0, 0, 0.05)):
    scene = bpy.context.scene
    for f in frames:
        scene.frame_set(f)
        p = hand.matrix_world.translation
        kf(coin, "location", f, (p.x + offset[0], p.y + offset[1], p.z + offset[2]))


def fly(coin, start, end, f0, f1, lift=1.1):
    for f in range(f0, f1 + 1):
        t = (f - f0) / (f1 - f0)
        e = t * t * (3 - 2 * t)
        pos = [start[k] + (end[k] - start[k]) * e for k in range(3)]
        pos[2] += lift * math.sin(math.pi * t)
        kf(coin, "location", f, tuple(pos))


def sparkle_burst(center, frame, color, count=16):
    mat = material("sparkle", color, emit=color, strength=9.0)
    for i in range(count):
        ang = 2 * math.pi * i / count
        elev = math.radians(25 + 40 * ((i * 7) % 5) / 4)
        d = (math.cos(ang) * math.cos(elev), -0.35 * abs(math.sin(ang)), math.sin(elev) * (1 if i % 2 else -0.6))
        bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=2, radius=0.03, location=center)
        s = finish_mesh(bpy.context.active_object, f"sparkle_{i}", None, mat)
        dist = 0.55 + 0.25 * ((i * 3) % 4) / 3
        kf(s, "scale", frame - 1, (0, 0, 0))
        kf(s, "scale", frame + 4, (1.3, 1.3, 1.3))
        kf(s, "scale", frame + 26, (0, 0, 0))
        kf(s, "location", frame - 1, center)
        kf(s, "location", frame + 26, tuple(center[k] + d[k] * dist for k in range(3)))


# ---------------------------------------------------------------- stage
def stage(scene, transparent):
    world = bpy.data.worlds.new("world")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes["Background"]
    bg.inputs["Color"].default_value = srgb("#B8C4DC") if transparent else srgb("#0B1636")
    bg.inputs["Strength"].default_value = 0.9 if transparent else 0.6

    def light(name, kind, loc, energy, color, size=1.0):
        data = bpy.data.lights.new(name, kind)
        data.energy = energy
        data.color = srgb(color)[:3]
        if kind == "AREA":
            data.shape = "DISK"
            data.size = size
        else:
            data.spot_size = math.radians(60)
            data.spot_blend = 0.6
        obj = link(bpy.data.objects.new(name, data))
        obj.location = loc
        return obj

    target = empty("light_target", (0, 0, 0.9))
    lights = [
        light("key", "AREA", (-3.2, -5.0, 5.0), 900, "#FFFFFF", 4.5),
        light("fill", "AREA", (4.0, -4.5, 1.6), 260, "#DCE6FF", 3.5),
        light("rim_blue", "SPOT", (-3.5, 3.5, 3.4), 1400, "#3D7BFF"),
        light("rim_amber", "SPOT", (3.5, 3.5, 3.4), 1400, "#FFB347"),
    ]
    for obj in lights:
        c = obj.constraints.new("TRACK_TO")
        c.target = target
        c.track_axis = "TRACK_NEGATIVE_Z"
        c.up_axis = "UP_Y"



# ---------------------------------------------------------------- the stock mall (hero set)
# Coinbase tokenized stocks; TSLAc is the stock the demo pins.
SHOPS = (("TSLAc", "+2.4%"), ("NVDAc", "+1.8%"), ("AAPLc", "-0.4%"), ("SNDKc", "+3.1%"),
         ("MSFTc", "+0.9%"), ("AMZNc", "-1.2%"), ("GOOGLc", "+0.6%"), ("METAc", "+1.5%"))
UP, DOWN = "#2BD47D", "#FF5A6A"
SHOP_LIGHTS = ("#FFE3B8", "#CFE0FF", "#FFD08A", "#BFD2FF")
SHOP_PITCH = 4.6
WALL_X = 4.4
FLOOR_CHECKER = ("#16255A", "#0B1536")
FLOOR_CELLS = 24


def text(name, body, size, loc, rot, mat, align="CENTER", extrude=0.01):
    bpy.ops.object.text_add(location=loc, rotation=rot)
    obj = bpy.context.active_object
    obj.name = name
    obj.data.body = body
    obj.data.size = size
    obj.data.align_x = align
    obj.data.align_y = "CENTER"
    obj.data.extrude = extrude
    obj.data.materials.append(mat)
    return obj


def box(name, dims, loc, mat, rot=(0, 0, 0)):
    bpy.ops.mesh.primitive_cube_add(size=1, location=loc, rotation=rot)
    return finish_mesh(bpy.context.active_object, name, dims, mat)


def shopfront(i, side, ticker, change, level):
    """One shop: pillars, lit interior with shelf silhouettes, wall sign and a blade sign facing the camera."""
    y = 2.6 + i * SHOP_PITCH
    z0 = level * 4.6
    x = side * WALL_X
    face = (math.radians(90), 0, math.radians(-90) * side)
    tag = f"shop_{level}_{side}_{i}"
    hero = ticker == "TSLAc"
    navy = bpy.data.materials["mall_navy"]
    glow = material(f"{tag}_glow", SHOP_LIGHTS[(i + level) % 4], emit=SHOP_LIGHTS[(i + level) % 4],
                    strength=1.4 if hero else 0.6)
    sign_col = AMBER if hero else ("#7FB2FF" if (i + level) % 2 else "#FFFFFF")
    sign_mat = material(f"{tag}_sign", sign_col, emit=sign_col, strength=9.0 if hero else 5.0)
    change_mat = bpy.data.materials["mall_up" if change.startswith("+") else "mall_down"]

    for dy in (-SHOP_PITCH / 2, SHOP_PITCH / 2):
        box(f"{tag}_pillar_{dy:+.0f}", (0.5, 0.45, 4.2), (x, y + dy, z0 + 1.68), navy)
    box(f"{tag}_back", (0.2, SHOP_PITCH, 4.2), (side * (WALL_X + 2.0), y, z0 + 1.68), navy)
    bpy.ops.mesh.primitive_plane_add(size=1, location=(side * (WALL_X + 1.85), y, z0 + 1.0),
                                     rotation=(0, math.radians(90), 0))
    finish_mesh(bpy.context.active_object, f"{tag}_light", (2.8, SHOP_PITCH - 0.6, 1), glow)
    for k in range(3):
        box(f"{tag}_shelf_{k}", (0.35, 0.9, 1.1 + 0.35 * (k % 2)), (side * (WALL_X + 1.2), y - 1.2 + 1.2 * k,
                                                                   z0 + 0.15 + 0.17 * (k % 2)), navy)
    box(f"{tag}_band", (0.35, SHOP_PITCH - 0.4, 0.75), (x, y, z0 + 3.25), navy)
    text(f"{tag}_ticker", ticker, 0.46, (x - side * 0.19, y, z0 + 3.27), face, sign_mat)
    box(f"{tag}_led", (0.06, SHOP_PITCH - 0.6, 0.05), (x - side * 0.2, y, z0 + 2.82), sign_mat)

    # Blade sign hanging out from the wall so the camera reads it head on.
    bx = side * (WALL_X - 0.75)
    box(f"{tag}_blade_arm", (1.3, 0.06, 0.06), (side * (WALL_X - 0.6), y - 1.6, z0 + 3.95), navy)
    box(f"{tag}_blade", (1.2, 0.12, 0.62), (bx, y - 1.6, z0 + 3.55), navy)
    front = (math.radians(90), 0, 0)
    text(f"{tag}_blade_ticker", ticker, 0.25, (bx, y - 1.67, z0 + 3.64), front, sign_mat)
    text(f"{tag}_blade_change", change, 0.16, (bx, y - 1.67, z0 + 3.38), front, change_mat)


def ticker_tape(y, z, frames):
    """A board at the end of the corridor with the mall name and a scrolling tape of quotes."""
    amber = material("board_title", AMBER, emit=AMBER, strength=8.0)
    blue = material("board_sub", "#7FB2FF", emit="#7FB2FF", strength=5.0)
    navy = bpy.data.materials["mall_navy"]
    front = (math.radians(90), 0, 0)
    box("board", (2 * WALL_X + 1.0, 0.3, 3.4), (0, y, z), navy)
    text("board_title", "STOCK MALL", 1.0, (0, y - 0.17, z + 0.75), front, amber)
    text("board_sub", "weekly allowance  ·  capped on Base", 0.34, (0, y - 0.17, z - 0.05), front, blue)
    tape = "     ".join(f"{t} {c}" for t, c in SHOPS * 2)
    tape_obj = text("board_tape", tape, 0.3, (0, y - 0.17, z - 0.95), front,
                    material("board_tape", "#FFFFFF", emit="#FFFFFF", strength=4.0), align="LEFT")
    kf(tape_obj, "location", 1, -WALL_X + 0.4, 0)
    kf(tape_obj, "location", frames, -WALL_X - 22.0, 0)
    for k in fcurve(tape_obj, "location", 0).keyframe_points:
        k.interpolation = "LINEAR"
    # Side walls past the shops hide the tape where it leaves the board.
    for side in (-1, 1):
        box(f"board_mask_{side}", (8.0, 0.4, 3.6), (side * (WALL_X + 4.5), y - 0.35, z), navy)


def planter(name, loc):
    pot = material("pot", "#E9E4DA", rough=0.4)
    leaf = material("leaf", "#2E8A5C", rough=0.55)
    cylinder(f"{name}_pot", 0.32, 0.6, (loc[0], loc[1], -0.12), pot)
    for k, (dx, dz, r) in enumerate(((0, 0.75, 0.42), (0.18, 1.05, 0.3), (-0.16, 1.0, 0.28))):
        bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=3, radius=r, location=(loc[0] + dx, loc[1], dz))
        finish_mesh(bpy.context.active_object, f"{name}_leaf_{k}", None, leaf)


def build_mall(frames):
    navy = material("mall_navy", "#101D44", rough=0.45, coat=0.2)
    material("mall_up", UP, emit=UP, strength=5.0)
    material("mall_down", DOWN, emit=DOWN, strength=5.0)

    floor = material("floor", "#0E1A3E", rough=0.14, coat=0.5)
    nodes, links = floor.node_tree.nodes, floor.node_tree.links
    checker = nodes.new("ShaderNodeTexChecker")
    checker.inputs["Color1"].default_value = srgb(FLOOR_CHECKER[0])
    checker.inputs["Color2"].default_value = srgb(FLOOR_CHECKER[1])
    checker.inputs["Scale"].default_value = float(FLOOR_CELLS)
    links.new(checker.outputs["Color"], nodes["Principled BSDF"].inputs["Base Color"])
    bpy.ops.mesh.primitive_plane_add(size=1, location=(0, 14, -0.42))
    finish_mesh(bpy.context.active_object, "floor", (2 * WALL_X + 8, 48, 1), floor)

    for level in (0, 1):
        for side in (-1, 1):
            for i in range(6):
                ticker, change = SHOPS[(i * 2 + (side > 0) + level * 3) % len(SHOPS)]
                if level == 0 and side > 0 and i == 0:
                    ticker, change = "TSLAc", "+2.4%"
                elif ticker == "TSLAc":
                    ticker, change = SHOPS[-1]
                shopfront(i, side, ticker, change, level)

    rail = material("rail", "#3D7BFF", emit="#3D7BFF", strength=4.0)
    for side in (-1, 1):
        box(f"balcony_{side}", (2.4, 30, 0.35), (side * (WALL_X - 0.9), 14.5, 4.25), navy)
        box(f"rail_glow_{side}", (0.05, 26, 0.05), (side * (WALL_X - 2.1), 13.0, 4.45), rail)
    sky = material("skylight", "#DCE8FF", emit="#DCE8FF", strength=3.0)
    box("ceiling", (2 * WALL_X + 6, 34, 0.3), (0, 14.5, 9.4), navy)
    for k in (-1.6, 0, 1.6):
        box(f"skylight_{k:+.1f}", (0.5, 30, 0.08), (k, 14.5, 9.2), sky)

    banner_mat = material("banner", BASE_BLUE, rough=0.5, emit=BASE_BLUE, strength=0.6)
    banner_text = material("banner_text", "#FFFFFF", emit="#FFFFFF", strength=5.0)
    for side, y in ((-1, 9.0), (1, 17.0)):
        box(f"banner_{y}", (1.0, 0.05, 2.6), (side * 1.9, y, 7.0), banner_mat)
        text(f"banner_text_{y}", "20\nUSDC\n/ week", 0.28, (side * 1.9, y - 0.04, 7.1), (math.radians(90), 0, 0),
             banner_text, extrude=0.004)

    for x, y in ((-2.8, 5.5), (2.8, 9.5), (-2.8, 14.5), (2.8, 19.5)):
        planter(f"planter_{x}_{y}", (x, y))
    entrance = material("entrance", "#7FA6F5", emit="#7FA6F5", strength=1.1)
    box("end_wall", (2 * WALL_X + 6, 0.3, 10), (0, 31.2, 4.6), navy)
    box("entrance", (4.2, 0.1, 3.0), (0, 31.0, 1.08), entrance)
    box("entrance_frame", (4.8, 0.2, 0.25), (0, 30.95, 2.7), navy)
    for k in (-1.4, 0.0, 1.4):
        box(f"entrance_mullion_{k:+.1f}", (0.12, 0.2, 3.0), (k, 30.95, 1.08), navy)
    ticker_tape(30.5, 6.2, frames)


def camera(scene, loc, target_loc, lens):
    cam = bpy.data.cameras.new("cam")
    cam.lens = lens
    obj = link(bpy.data.objects.new("CAM_main", cam))
    obj.location = loc
    c = obj.constraints.new("TRACK_TO")
    c.target = empty("cam_target", target_loc)
    c.track_axis = "TRACK_NEGATIVE_Z"
    c.up_axis = "UP_Y"
    scene.camera = obj
    return obj


def render_settings(scene, width, height, frames, transparent):
    scene.render.engine = "BLENDER_EEVEE"  # Blender 5.0+ id (4.x called it BLENDER_EEVEE_NEXT); main() checks the version
    scene.render.resolution_x = width
    scene.render.resolution_y = height
    scene.render.fps = FPS
    scene.frame_start = 1
    scene.frame_end = frames
    scene.render.film_transparent = transparent
    eevee = scene.eevee
    eevee.taa_render_samples = 48
    if hasattr(eevee, "use_raytracing"):
        eevee.use_raytracing = True
    scene.view_settings.view_transform = "AgX"
    try:
        scene.view_settings.look = "AgX - Punchy"
    except TypeError:
        pass
    settings = scene.render.image_settings
    if hasattr(settings, "media_type"):
        settings.media_type = "IMAGE"
    settings.file_format = "PNG"
    settings.color_mode = "RGBA" if transparent else "RGB"


# ---------------------------------------------------------------- shots
def build_hero(scene):
    a, b = make_scout("a"), make_scout("b")
    a["root"].location = (-1.55, 0, 0)
    a["root"].rotation_euler = (0, 0, math.radians(18))
    b["root"].location = (1.55, 0, 0)
    b["root"].rotation_euler = (0, 0, math.radians(-18))
    add_wave(a["root"], "location", 2, 0.0, 0.06, 60)
    add_wave(b["root"], "location", 2, 0.0, 0.06, 60, phase=1.7)
    add_wave(a["head"], "rotation_euler", 0, 0.0, math.radians(2.5), 80)
    add_wave(b["head"], "rotation_euler", 0, 0.0, math.radians(2.5), 80, phase=1.1)

    # Scout A holds the plan coin, winds up and tosses it to Scout B.
    arm(a, "px", 1, -35)
    arm(a, "nx", 1, 10)
    arm(a, "px", 55, -35)
    arm(a, "px", 70, -60)
    arm(a, "px", 80, -115)
    arm(a, "px", 110, -15)
    kf(a["head"], "rotation_euler", 1, math.radians(6), 1)
    kf(a["head"], "rotation_euler", 60, math.radians(-4), 1)

    # Scout B reaches for it, catches it, then waves; A waves back.
    arm(b, "nx", 1, 10)
    arm(b, "px", 1, -10)
    arm(b, "nx", 95, 10)
    arm(b, "nx", 125, 80)
    arm(b, "nx", 150, 80)
    arm(b, "nx", 175, 40)
    arm(b, "px", 172, -10)
    arm(b, "px", 184, -125)
    for i, f in enumerate(range(192, HERO_FRAMES + 1, 8)):
        arm(b, "px", f, -100 if i % 2 == 0 else -140)
    arm(a, "px", 175, -15)
    arm(a, "px", 186, -110)
    for i, f in enumerate(range(194, HERO_FRAMES + 1, 9)):
        arm(a, "px", f, -130 if i % 2 == 0 else -95)

    # The current-agent glow moves from A to B: the on-chain handover.
    for mat, keys in ((a["ring"], ((1, 5.0), (128, 5.0), (150, 0.5))),
                      (b["ring"], ((1, 0.5), (128, 0.5), (136, 9.0), (160, 5.0))),
                      (b["visor"], ((1, 0.5), (128, 0.5), (133, 3.0), (160, 0.9)))):
        for frame, value in keys:
            key_emission(mat, frame, value)

    for f in (30, 190):
        blink(a["eyes"], f)
    for f in (60, 215):
        blink(b["eyes"], f)
    for eye in b["eyes"]:  # happy squint after the catch
        for frame, value in ((140, 1.0), (148, 0.55), (205, 0.55), (211, 1.0)):
            kf(eye, "scale", frame, value, 2)

    coin = make_coin()
    hold(coin, a["hands"]["px"], range(1, 81))
    scene.frame_set(80)
    start = tuple(coin.location)
    scene.frame_set(130)
    p = b["hands"]["nx"].matrix_world.translation
    end = (p.x, p.y, p.z + 0.05)
    fly(coin, start, end, 80, 130)
    hold(coin, b["hands"]["nx"], range(130, HERO_FRAMES + 1))
    kf(coin, "rotation_euler", 1, math.radians(90), 0)
    for frame, deg in ((1, 0), (80, -20), (130, 720), (HERO_FRAMES, 740)):
        kf(coin, "rotation_euler", frame, math.radians(deg), 2)
    sparkle_burst(end, 130, "#FFD873")

    build_mall(HERO_FRAMES)
    cam = camera(scene, (0.35, -7.2, 1.85), (0, 2.0, 1.05), 35)
    kf(cam, "location", 1, (0.35, -7.2, 1.85))
    kf(cam, "location", HERO_FRAMES, (-0.15, -6.0, 1.6))
    render_settings(scene, 1920, 1080, HERO_FRAMES, False)


def build_avatar(scene, kind):
    s = make_scout(kind)
    add_wave(s["root"], "location", 2, 0.0, 0.05, 60)
    add_wave(s["head"], "rotation_euler", 0, 0.0, math.radians(3), 120)
    add_wave(s["head"], "rotation_euler", 2, 0.0, math.radians(4), 120, phase=0.8)
    blink(s["eyes"], 70)
    if kind == "a":
        arm(s, "nx", 1, 10)
        add_wave(s["arms"]["px"], "rotation_euler", 1, math.radians(-40), math.radians(6), 60, phase=0.5)
        coin = make_coin()
        hold(coin, s["hands"]["px"], range(1, AVATAR_FRAMES + 1))
        kf(coin, "rotation_euler", 1, math.radians(90), 0)
        kf(coin, "rotation_euler", 1, 0.0, 2)
        kf(coin, "rotation_euler", AVATAR_FRAMES + 1, math.radians(360), 2)
        for k in fcurve(coin, "rotation_euler", 2).keyframe_points:
            k.interpolation = "LINEAR"
    else:
        arm(s, "nx", 1, 10)
        for frame, deg in ((1, -10), (20, -10), (32, -125)):
            arm(s, "px", frame, deg)
        for i, f in enumerate(range(40, 80, 8)):
            arm(s, "px", f, -100 if i % 2 == 0 else -140)
        arm(s, "px", 96, -10)
        arm(s, "px", AVATAR_FRAMES, -10)
    camera(scene, (0, -7.0, 1.05), (0, 0, 0.88), 85)
    render_settings(scene, 768, 768, AVATAR_FRAMES, True)


# ---------------------------------------------------------------- web export (three.js lights and animates)
WEB_SUBSURF = 1  # subdivision level baked into the rounded boxes; the renders use 2 (viewport) / 3 (render)
WEB_TEXT_RES = 3  # curve steps per glyph segment when text becomes a mesh; Blender's default is 12
FLOOR_TILE_PX = 256


def web_floor():
    """glTF cannot carry the procedural checker: swap in a 2x2-cell image repeated over the same 24x24 cells."""
    mat = bpy.data.materials["floor"]
    nodes = mat.node_tree.nodes
    half = FLOOR_TILE_PX // 2
    cells = [hex_rgb(c) + [1.0] for c in FLOOR_CHECKER]
    img = bpy.data.images.new("floor_checker", FLOOR_TILE_PX, FLOOR_TILE_PX)
    img.pixels = [v for y in range(FLOOR_TILE_PX) for x in range(FLOOR_TILE_PX)
                  for v in cells[(x // half + y // half) % 2]]
    img.pack()
    tex = nodes.new("ShaderNodeTexImage")
    tex.image = img
    nodes.remove(next(n for n in nodes if n.type == "TEX_CHECKER"))
    mat.node_tree.links.new(tex.outputs["Color"], nodes["Principled BSDF"].inputs["Base Color"])
    for loop_uv in bpy.data.objects["floor"].data.uv_layers.active.data:
        loop_uv.uv = loop_uv.uv * (FLOOR_CELLS / 2)


def bake_for_web():
    """Freeze frame 1, drop all animation and turn text and modifier stacks into plain meshes."""
    scene = bpy.context.scene
    scene.frame_set(1)
    objs = list(scene.objects)
    for obj in objs:
        obj.animation_data_clear()
        if obj.type == "FONT":
            obj.data.resolution_u = WEB_TEXT_RES
        for mod in obj.modifiers:
            if mod.type == "SUBSURF":
                mod.levels = WEB_SUBSURF
    shapes = [o for o in objs if o.type in ("MESH", "FONT")]
    for obj in objs:
        obj.select_set(obj in shapes)
    bpy.context.view_layer.objects.active = shapes[0]
    bpy.ops.object.make_single_user(type="SELECTED_OBJECTS", obdata=True)
    bpy.ops.object.convert(target="MESH")
    for obj in shapes:
        obj.data.name = obj.name


def export_web(out):
    global LOW_POLY
    LOW_POLY = True
    os.makedirs(out, exist_ok=True)
    jobs = (("scout-a.glb", lambda: make_scout("a")), ("scout-b.glb", lambda: make_scout("b")),
            ("coin.glb", make_coin), ("mall.glb", lambda: (build_mall(HERO_FRAMES), web_floor())))
    for name, build in jobs:
        reset_scene()
        build()
        bake_for_web()
        bpy.ops.export_scene.gltf(filepath=os.path.join(out, name), export_format="GLB", export_yup=True,
                                  export_apply=True, export_animations=False, export_cameras=False,
                                  export_lights=False, export_extras=False,
                                  export_draco_mesh_compression_enable=False)


def main():
    if bpy.app.version < MIN_BLENDER:
        fail(f"needs Blender {'.'.join(map(str, MIN_BLENDER))} or later, this is {bpy.app.version_string}")
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    opts = parse_args(argv)
    mode = opts["mode"]
    if mode == "web":
        export_web(opts["out"])
        return

    scene = reset_scene()
    stage(scene, mode != "hero")
    if mode == "hero":
        build_hero(scene)
    else:
        build_avatar(scene, "a" if mode == "avatar_a" else "b")
    scene.render.resolution_percentage = opts["scale"]

    out = opts["out"]
    os.makedirs(out, exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(out, f"{mode}.blend"))
    if opts["stills"]:
        for frame in opts["stills"]:
            scene.frame_set(frame)
            scene.render.filepath = os.path.join(out, f"{mode}_still_{frame:04d}.png")
            bpy.ops.render.render(write_still=True)
    else:
        scene.render.filepath = os.path.join(out, mode, "frame_")
        bpy.ops.render.render(animation=True)

main()
