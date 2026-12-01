# Photoreal render of a Scultore sculpture in weathered, grungy steel (Blender 4.x, Cycles).
#
#   npx tsx scripts/render-scene.ts arbor 4                 # writes out/render/arbor-no-4.scene.json
#   blender -b --python scripts/render.py -- out/render/arbor-no-4.scene.json out/render/arbor-no-4.png
#
# Options after the two paths, as key=value:
#   shot=hero|detail   res=1920x1080   samples=256   view=32 (the app's view angle)   sun=-55   sun_el=24   exposure=0
#   grunge=0..1 (how far the rust has got)   beads=1|0   focal=45
#
# Everything is procedural: no texture files, no HDRI. The steel is layered the way it weathers:
# mill scale and bare metal per plate, heat tint along the welds, rust blooming from crevices,
# streaks running down, bright wear on the edges. Weld beads are real geometry along every seam.
import bpy, json, math, random, sys
from mathutils import Matrix, Vector

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
if len(argv) < 2:
    raise SystemExit('usage: blender -b --python scripts/render.py -- scene.json out.png [key=value ...]')
scene_path, out_path = argv[0], argv[1]
opt = dict(shot='hero', res='1920x1080', samples='256', view='32', sun='-55', sun_el='24', exposure='-0.35', grunge='0.6', beads='1', focal='45', seed='3')
opt.update(a.split('=', 1) for a in argv[2:])
S = json.load(open(scene_path))
GRUNGE = float(opt['grunge'])
random.seed(int(opt['seed']))

bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene


# ---- node helpers -----------------------------------------------------------------------------------
def mk(nt, kind, props=None, **ins):
    nd = nt.nodes.new(kind)
    for k, v in (props or {}).items():
        setattr(nd, k, v)
    for k, v in ins.items():
        sock = nd.inputs[int(k[1:])] if k[0] == 'i' and k[1:].isdigit() else nd.inputs[k.replace('_', ' ')]
        if isinstance(v, bpy.types.NodeSocket):
            nt.links.new(v, sock)
        elif isinstance(v, (int, float)) and sock.type == 'RGBA':
            sock.default_value = (v, v, v, 1.0)
        else:
            sock.default_value = v
    return nd


class G:
    """A small vocabulary for building shader graphs."""

    def __init__(self, nt):
        self.nt = nt
        nt.nodes.clear()

    def math(self, op, a, b=0.0, clamp=False):
        return mk(self.nt, 'ShaderNodeMath', {'operation': op, 'use_clamp': clamp}, i0=a, i1=b).outputs[0]

    def add(self, a, b): return self.math('ADD', a, b)
    def mul(self, a, b): return self.math('MULTIPLY', a, b)
    def sub(self, a, b): return self.math('SUBTRACT', a, b)
    def sat(self, a): return self.math('ADD', a, 0.0, True)
    def inv(self, a): return self.math('SUBTRACT', 1.0, a)
    def vmax(self, a, b): return self.math('MAXIMUM', a, b)

    def mix(self, fac, a, b, blend='MIX'):
        return mk(self.nt, 'ShaderNodeMixRGB', {'blend_type': blend}, Fac=fac, Color1=a, Color2=b).outputs[0]

    def ramp(self, fac, stops, interp='LINEAR'):
        nd = mk(self.nt, 'ShaderNodeValToRGB', Fac=fac)
        cr = nd.color_ramp
        cr.interpolation = interp
        while len(cr.elements) < len(stops):
            cr.elements.new(0.5)
        for el, (pos, col) in zip(cr.elements, stops):
            el.position = pos
            el.color = col if isinstance(col, tuple) else (col, col, col, 1)
        return nd.outputs[0]

    def step(self, fac, lo, hi):
        return self.ramp(fac, [(lo, 0.0), (hi, 1.0)])

    def noise(self, vec, scale, detail=6.0, rough=0.55, distortion=0.0):
        return mk(self.nt, 'ShaderNodeTexNoise', {'noise_dimensions': '3D'}, Vector=vec, Scale=scale, Detail=detail, Roughness=rough, Distortion=distortion).outputs['Fac']

    def mapping(self, vec, scale=(1, 1, 1), rot=(0, 0, 0), loc=(0, 0, 0)):
        return mk(self.nt, 'ShaderNodeMapping', Vector=vec, Scale=scale, Rotation=rot, Location=loc).outputs[0]

    def vadd(self, a, b):
        return mk(self.nt, 'ShaderNodeVectorMath', {'operation': 'ADD'}, i0=a, i1=b).outputs[0]

    def xyz(self, x=0.0, y=0.0, z=0.0):
        return mk(self.nt, 'ShaderNodeCombineXYZ', X=x, Y=y, Z=z).outputs[0]

    def sep(self, v):
        return mk(self.nt, 'ShaderNodeSeparateXYZ', Vector=v).outputs

    def bump(self, height, distance, strength=1.0, normal=None):
        ins = dict(Height=height, Distance=distance, Strength=strength)
        if normal is not None:
            ins['Normal'] = normal
        return mk(self.nt, 'ShaderNodeBump', **ins).outputs[0]

    def out(self, color, metallic, roughness, normal):
        bsdf = mk(self.nt, 'ShaderNodeBsdfPrincipled', Base_Color=color, Metallic=metallic, Roughness=roughness, Normal=normal)
        o = mk(self.nt, 'ShaderNodeOutputMaterial')
        self.nt.links.new(bsdf.outputs[0], o.inputs[0])


def rgb(r, g, b):
    return (r, g, b, 1.0)


RUST = [(0.22, rgb(0.045, 0.02, 0.012)), (0.45, rgb(0.17, 0.06, 0.022)), (0.62, rgb(0.33, 0.125, 0.04)), (0.8, rgb(0.46, 0.22, 0.075)), (0.95, rgb(0.52, 0.33, 0.15))]


# ---- weathered steel ----------------------------------------------------------------------------------
def steel_material():
    m = bpy.data.materials.new('weathered steel')
    m.use_nodes = True
    g = G(m.node_tree)
    nt = g.nt
    P = mk(nt, 'ShaderNodeTexCoord').outputs['Object']
    part = mk(nt, 'ShaderNodeAttribute', {'attribute_name': 'part'}).outputs['Fac']
    # every plate was cut from a different place on the sheet: its own patch of scale and scratches
    Pp = g.vadd(P, g.xyz(g.mul(part, 37.0), g.mul(part, 19.0), g.mul(part, 53.0)))
    geo = mk(nt, 'ShaderNodeNewGeometry')
    flatN = geo.outputs['True Normal']
    bevel = mk(nt, 'ShaderNodeBevel', {'samples': 6}, Radius=0.007).outputs['Normal']

    # masks ------------------------------------------------------------------------------------------
    ao = mk(nt, 'ShaderNodeAmbientOcclusion', {'samples': 8}, Distance=0.045).outputs['AO']
    crevice = g.step(g.inv(ao), 0.05, 0.6)                                   # welds, valleys, junctions
    edge = g.step(g.inv(mk(nt, 'ShaderNodeVectorMath', {'operation': 'DOT_PRODUCT'}, i0=bevel, i1=flatN).outputs['Value']), 0.004, 0.12)
    up = g.sat(g.sep(flatN)[2])                                               # faces that hold water
    low = g.inv(g.step(g.sep(P)[2], 0.0, 0.9))                                # splash zone above the paving
    streak = g.noise(g.mapping(P, scale=(26, 26, 1.1)), 1.0, 5.0, 0.6)        # runs down the plates
    blotch = g.noise(P, 1.25, 10.0, 0.64, 0.4)
    fine = g.noise(P, 38.0, 6.0, 0.6)

    rust_raw = g.add(g.add(g.mul(blotch, 0.95), g.mul(crevice, 0.26)), g.add(g.mul(g.mul(streak, 0.34), g.add(0.35, g.mul(up, 0.65))), g.add(g.mul(low, 0.13), g.mul(up, 0.07))))
    rust_raw = g.add(rust_raw, g.mul(g.sub(fine, 0.5), 0.22))
    c = 0.8 - 0.3 * GRUNGE
    rust = g.step(rust_raw, c - 0.035, c + 0.085)
    stain = g.step(rust_raw, c - 0.2, c + 0.03)                               # brown film around the rust proper

    # bare steel: blue-black mill scale flaking off bright metal ----------------------------------------
    scale_mask = g.step(g.noise(Pp, 4.2, 7.0, 0.62), 0.4, 0.58)
    metal = g.mix(scale_mask, rgb(0.27, 0.265, 0.26), rgb(0.04, 0.044, 0.052))
    metal = g.mix(g.mul(g.sub(part, 0.5), 0.5), metal, rgb(0.0, 0.0, 0.0), 'ADD')       # sheet-to-sheet tone
    heat = g.ramp(g.add(crevice, g.mul(g.sub(fine, 0.5), 0.25)), [(0.06, rgb(1, 1, 1)), (0.2, rgb(0.9, 0.72, 0.45)), (0.36, rgb(0.5, 0.4, 0.46)), (0.55, rgb(0.3, 0.34, 0.44)), (0.82, rgb(0.16, 0.15, 0.15))])
    metal = g.mix(0.7, metal, heat, 'MULTIPLY')                                          # temper colours along the welds
    metal = g.mix(g.mul(stain, 0.55), metal, rgb(0.19, 0.09, 0.045))

    rust_col = g.ramp(g.noise(P, 17.0, 9.0, 0.66, 0.6), RUST)
    rust_col = g.mix(g.mul(g.noise(P, 3.1, 4.0), 0.5), rust_col, rgb(0.06, 0.03, 0.02), 'MULTIPLY')
    color = g.mix(rust, metal, rust_col)

    # the edges get knocked and ground back to bright metal
    wear = g.mul(edge, g.step(g.noise(Pp, 55.0, 4.0, 0.7), 0.42, 0.62))
    color = g.mix(g.mul(wear, 0.85), color, rgb(0.56, 0.545, 0.52))

    brush = g.noise(g.mapping(Pp, scale=(190, 5, 5), rot=(0, 0, 0.6)), 1.0, 2.0, 0.5)   # grinding direction
    rough_metal = g.add(g.add(0.27, g.mul(brush, 0.2)), g.mul(scale_mask, 0.17))
    rough = g.mix(rust, rough_metal, 0.93)
    rough = g.mix(g.mul(stain, 0.5), rough, 0.7)
    rough = g.mix(wear, rough, 0.24)
    metallic = g.vmax(g.inv(g.mul(rust, 0.96)), wear)

    n = g.bump(g.noise(P, 1.9, 2.0, 0.5), 0.0035, 0.3, bevel)                 # plates are never dead flat
    n = g.bump(g.mul(brush, g.inv(rust)), 0.00012, 0.6, n)
    n = g.bump(g.mul(g.noise(P, 210.0, 7.0, 0.72), g.add(0.12, rust)), 0.0016, 0.9, n)   # pitting
    g.out(color, metallic, rough, n)
    return m


def bead_material():
    m = bpy.data.materials.new('weld bead')
    m.use_nodes = True
    g = G(m.node_tree)
    P = mk(g.nt, 'ShaderNodeTexCoord').outputs['Object']
    tint = g.ramp(g.noise(P, 9.0, 5.0, 0.6), [(0.3, rgb(0.085, 0.09, 0.11)), (0.48, rgb(0.2, 0.22, 0.3)), (0.6, rgb(0.42, 0.3, 0.2)), (0.75, rgb(0.34, 0.33, 0.32))])
    rust = g.step(g.noise(P, 3.0, 8.0, 0.65), 0.62 - 0.22 * GRUNGE, 0.72 - 0.22 * GRUNGE)
    color = g.mix(rust, tint, g.ramp(g.noise(P, 30.0, 6.0), RUST))
    n = g.bump(g.noise(P, 420.0, 5.0, 0.7), 0.0006, 0.8)
    g.out(color, g.inv(g.mul(rust, 0.9)), g.mix(rust, 0.38, 0.9), n)
    return m


# ---- concrete: paving and wall ---------------------------------------------------------------------------
def concrete_material(name, panel=(2.4, 2.4), tone=1.0, feet=(), wall=False):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    g = G(m.node_tree)
    nt = g.nt
    P = mk(nt, 'ShaderNodeTexCoord').outputs['Object'] if wall else mk(nt, 'ShaderNodeNewGeometry').outputs['Position']
    cloud = g.noise(P, 0.33, 8.0, 0.6)
    speck = g.noise(P, 95.0, 5.0, 0.7)
    col = g.mix(cloud, rgb(0.19 * tone, 0.185 * tone, 0.175 * tone), rgb(0.36 * tone, 0.35 * tone, 0.33 * tone))
    col = g.mix(g.mul(g.sub(speck, 0.5), 0.5), col, rgb(0.0, 0.0, 0.0), 'ADD')
    grime = g.step(g.noise(g.mapping(P, scale=(1, 0.12, 1)) if wall else P, 1.3 if wall else 0.9, 9.0, 0.66, 0.8), 0.52, 0.74)
    col = g.mix(g.mul(grime, 0.7), col, rgb(0.06, 0.055, 0.05))
    brick = mk(nt, 'ShaderNodeTexBrick', {'offset': 0.5 if wall else 0.0}, Vector=P, Scale=1.0, Mortar_Size=0.006, Brick_Width=panel[0], Row_Height=panel[1], Color1=rgb(1, 1, 1), Color2=rgb(1, 1, 1), Mortar=rgb(0, 0, 0))
    joint = g.inv(brick.outputs['Color'])
    col = g.mix(g.mul(joint, 0.75), col, rgb(0.03, 0.03, 0.03))
    wet = g.step(g.noise(P, 0.55, 6.0, 0.55, 0.3), 0.56, 0.7)                 # damp patches
    for f in feet:                                                           # rust washed off the feet
        d = mk(nt, 'ShaderNodeVectorMath', {'operation': 'DISTANCE'}, i0=P, i1=(f[0], f[1], 0.0)).outputs['Value']
        halo = g.mul(g.inv(g.step(d, f[2] * 1.0, f[2] * 1.0 + 0.5)), g.step(g.noise(P, 6.0, 7.0, 0.7), 0.3, 0.68))
        col = g.mix(g.mul(halo, 0.72), col, rgb(0.2, 0.085, 0.03), 'MIX')
    if not wall:
        col = g.mix(g.mul(wet, 0.45), col, rgb(0.05, 0.05, 0.05), 'MULTIPLY')
    rough = g.mix(0.0 if wall else wet, g.add(0.72, g.mul(speck, 0.2)), 0.16)
    n = g.bump(g.noise(P, 6.0, 4.0, 0.6), 0.004, 0.35)
    n = g.bump(g.mul(speck, g.inv(g.mul(wet, 0.0 if wall else 0.8))), 0.0007, 0.8, n)
    n = g.bump(g.inv(joint), 0.004, 1.0, n)
    g.out(col, 0.0, rough, n)
    return m


# ---- geometry ------------------------------------------------------------------------------------------
def link(ob):
    sc.collection.objects.link(ob)
    return ob


v = S['verts']
t = S['tris']
me = bpy.data.meshes.new('plates')
me.from_pydata([(v[i], v[i + 1], v[i + 2]) for i in range(0, len(v), 3)], [], [(t[i], t[i + 1], t[i + 2]) for i in range(0, len(t), 3)])
me.update()
tone = [random.Random(p * 7919 + 13).random() for p in range(S['parts'] + 1)]
me.attributes.new('part', 'FLOAT', 'FACE').data.foreach_set('value', [tone[p] for p in S['facePart']])
sculpture = link(bpy.data.objects.new('sculpture', me))
me.materials.append(steel_material())

if opt['beads'] == '1':
    V, F = [], []
    sides, step, r0 = 7, 0.0026, 0.0048
    for s in S['seams']:
        a, b = Vector(s[0:3]), Vector(s[3:6])
        d = b - a
        L = d.length
        if L < 0.03:
            continue
        d.normalize()
        u = d.orthogonal().normalized()
        w = d.cross(u)
        n = max(3, int(L / step))
        base = len(V)
        phase = random.random() * 6.283
        pitch = random.uniform(0.006, 0.0085)                                   # one ripple per puddle
        for i in range(n + 1):
            s_m = L * i / n
            taper = min(1.0, 0.4 + min(s_m, L - s_m) / 0.015)
            r = r0 * taper * (1 + 0.17 * math.sin(phase + s_m / pitch * 6.283) + random.uniform(-0.06, 0.06))
            c = a + d * s_m + u * random.uniform(-0.0005, 0.0005) + w * random.uniform(-0.0005, 0.0005)
            for k in range(sides):
                ang = 6.283185 * k / sides
                V.append(c + (u * math.cos(ang) + w * math.sin(ang)) * r)
        for i in range(n):
            for k in range(sides):
                k2 = (k + 1) % sides
                F.append((base + i * sides + k, base + i * sides + k2, base + (i + 1) * sides + k2, base + (i + 1) * sides + k))
    bm = bpy.data.meshes.new('beads')
    bm.from_pydata(V, [], F)
    bm.update()
    bm.polygons.foreach_set('use_smooth', [True] * len(bm.polygons))
    bm.materials.append(bead_material())
    link(bpy.data.objects.new('welds', bm))

lo, hi = Vector(S['bounds']['min']), Vector(S['bounds']['max'])
centre = (lo + hi) / 2
H = hi.z
az = math.radians(float(opt['view']) - 90)
toward_cam = Vector((math.cos(az), math.sin(az), 0.0))
side = Vector((-toward_cam.y, toward_cam.x, 0.0))


def plane(name, size, loc, rot, mat):
    pm = bpy.data.meshes.new(name)
    h = size / 2
    pm.from_pydata([(-h, -h, 0), (h, -h, 0), (h, h, 0), (-h, h, 0)], [], [(0, 1, 2, 3)])
    pm.materials.append(mat)
    ob = link(bpy.data.objects.new(name, pm))
    ob.location = loc
    ob.rotation_euler = rot
    return ob


plane('paving', 400, (centre.x, centre.y, 0), (0, 0, az + 0.31), concrete_material('paving', (2.0, 2.0), 0.8, S['feet']))
# a board-marked concrete wall behind the sculpture gives the shadow somewhere to land and the picture a scale
wall_d = max(6.5, 2.2 * H)
wall_pos = Vector((centre.x, centre.y, 0)) - toward_cam * wall_d + side * 6
wn = (toward_cam * math.cos(0.2) + side * math.sin(0.2)).normalized()
wt = Vector((-wn.y, wn.x, 0))
wh, ww = float(opt.get('wall', 1.12)) * H, 90
wall = bpy.data.meshes.new('wall')
wall.from_pydata([(-ww, 0, 0), (ww, 0, 0), (ww, wh, 0), (-ww, wh, 0)], [], [(0, 1, 2, 3)])
wall.materials.append(concrete_material('wall', (2.7, 1.35), 0.92, (), True))
wall_ob = link(bpy.data.objects.new('wall', wall))
# local x runs along the wall, local y is up: the panel grid is drawn in that frame
wall_ob.matrix_world = Matrix(((wt.x, 0, wn.x, wall_pos.x), (wt.y, 0, wn.y, wall_pos.y), (0, 1, 0, 0), (0, 0, 0, 1)))

# ---- light: a low sun in a hazy sky -----------------------------------------------------------------------
world = bpy.data.worlds.new('sky')
sc.world = world
world.use_nodes = True
wnt = world.node_tree
wnt.nodes.clear()
sun_az = az + math.radians(float(opt['sun']))
sky = mk(wnt, 'ShaderNodeTexSky', {'sky_type': 'NISHITA', 'sun_elevation': math.radians(float(opt['sun_el'])), 'sun_rotation': math.radians(90) - sun_az, 'sun_size': math.radians(1.6), 'sun_intensity': 1.0, 'altitude': 120.0, 'air_density': 1.0, 'dust_density': 1.2, 'ozone_density': 1.5})
bg = mk(wnt, 'ShaderNodeBackground', Color=sky.outputs[0], Strength=0.11)
wnt.links.new(bg.outputs[0], mk(wnt, 'ShaderNodeOutputWorld').inputs[0])

# ---- camera -------------------------------------------------------------------------------------------------
cam = bpy.data.cameras.new('camera')
cam.sensor_width = 36
cam_ob = link(bpy.data.objects.new('camera', cam))
sc.camera = cam_ob
W, Hpx = (int(x) for x in opt['res'].split('x'))
if opt['shot'] == 'detail':
    cam.lens = 58
    target = Vector((centre.x, centre.y, H * 0.66))
    eye = Vector((centre.x, centre.y, 1.5)) + (toward_cam * math.cos(0.45) + side * math.sin(0.45)) * (1.5 * H)
    cam.dof.aperture_fstop = 5.6
else:
    cam.lens = float(opt['focal'])
    target = Vector((centre.x, centre.y, H * 0.53))
    vfov = 2 * math.atan(36 * Hpx / W / 2 / cam.lens)
    dist = (H / 0.66) / (2 * math.tan(vfov / 2))
    eye = Vector((centre.x, centre.y, 0)) + toward_cam * dist + Vector((0, 0, 1.45))
    cam.dof.aperture_fstop = 5.6
cam_ob.location = eye
cam_ob.rotation_euler = (target - eye).to_track_quat('-Z', 'Y').to_euler()
cam.dof.use_dof = True
cam.dof.focus_distance = (target - eye).length
cam.clip_end = 2000

# ---- render ---------------------------------------------------------------------------------------------------
sc.render.engine = 'CYCLES'
cy = sc.cycles
cy.device = 'CPU'
cy.samples = int(opt['samples'])
cy.use_adaptive_sampling = True
cy.adaptive_threshold = 0.015
cy.max_bounces = 6
cy.diffuse_bounces = 3
cy.glossy_bounces = 4
cy.caustics_reflective = False
cy.caustics_refractive = False
cy.sample_clamp_indirect = 6.0
# distribution builds of Blender often come without the denoiser: then it is samples alone
cy.use_denoising = False
if opt.get('denoise', '1') == '1':
    try:
        cy.denoiser = 'OPENIMAGEDENOISE'
        cy.use_denoising = True
    except Exception:
        pass
sc.render.resolution_x, sc.render.resolution_y, sc.render.resolution_percentage = W, Hpx, 100
sc.render.image_settings.file_format = 'PNG'
sc.render.filepath = out_path
sc.view_settings.view_transform = 'AgX'
try:
    sc.view_settings.look = 'AgX - Medium High Contrast'
except Exception:
    pass
sc.view_settings.exposure = float(opt['exposure'])

# a little glow around the highlights and darker corners, as a lens would give
sc.use_nodes = True
ct = sc.node_tree
ct.nodes.clear()
rl = ct.nodes.new('CompositorNodeRLayers')
glare = ct.nodes.new('CompositorNodeGlare')
glare.glare_type = 'FOG_GLOW'
glare.threshold = 1.2
glare.size = 7
glare.mix = -0.82
ell = ct.nodes.new('CompositorNodeEllipseMask')
ell.width, ell.height = 0.98, 0.92
blur = ct.nodes.new('CompositorNodeBlur')
blur.use_relative = True
blur.factor_x = blur.factor_y = 22
blur.filter_type = 'FAST_GAUSS'
vig = ct.nodes.new('CompositorNodeMixRGB')
vig.blend_type = 'MULTIPLY'
vig.inputs[0].default_value = 0.42
comp = ct.nodes.new('CompositorNodeComposite')
ct.links.new(rl.outputs['Image'], glare.inputs['Image'])
ct.links.new(ell.outputs[0], blur.inputs['Image'])
ct.links.new(glare.outputs[0], vig.inputs[1])
ct.links.new(blur.outputs[0], vig.inputs[2])
ct.links.new(vig.outputs[0], comp.inputs['Image'])

bpy.ops.render.render(write_still=True)
print('RENDERED', out_path)
