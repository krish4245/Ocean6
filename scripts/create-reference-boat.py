"""Create an original twin outboard boat from the supplied visual references.

Run with Blender in background mode. Coordinates in Blender are +Y forward,
+Z up, with the physics waterline at Z=0. The glTF exporter converts this to
the game's -Z forward, +Y up frame. No lighting is baked into the colour atlas.
"""
import bpy
import math
import struct
import zlib
from pathlib import Path
from mathutils import Matrix, Vector

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / 'assets-source'
SOURCE.mkdir(exist_ok=True)
bpy.ops.object.select_all(action='SELECT')
bpy.ops.object.delete(use_global=False)

# A small, unlit colour atlas lets the hull, upholstery and decals share a material.
COLORS = {
    'blue': (15, 155, 211), 'orange': (255, 113, 27),
    'white': (229, 233, 231), 'deck': (179, 189, 188),
    'seat': (37, 43, 46), 'rubber': (22, 29, 35),
    'engine': (48, 57, 66), 'light': (76, 211, 207),
    'silver': (170, 185, 192), 'red': (207, 49, 39), 'green': (35, 165, 102),
}
SWATCH = {name: i for i, name in enumerate(COLORS)}
palette = list(COLORS.values())
width, height = 352, 16
raw = b''.join(b'\x00' + b''.join(bytes(palette[x // 32]) for x in range(width)) for _ in range(height))
def chunk(tag, data):
    return struct.pack('!I', len(data)) + tag + data + struct.pack('!I', zlib.crc32(tag + data) & 0xffffffff)
png = b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('!2I5B', width, height, 8, 2, 0, 0, 0))
png += chunk(b'IDAT', zlib.compress(raw, 9)) + chunk(b'IEND', b'')
atlas_path = SOURCE / 'reference-boat-palette.png'
atlas_path.write_bytes(png)
atlas = bpy.data.images.load(str(atlas_path), check_existing=True)
atlas.pack()

def material(name, roughness, metallic, glass=False):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get('Principled BSDF')
    bsdf.inputs['Roughness'].default_value = roughness
    bsdf.inputs['Metallic'].default_value = metallic
    if glass:
        bsdf.inputs['Base Color'].default_value = (0.28, 0.61, 0.67, 1)
        bsdf.inputs['Alpha'].default_value = 0.28
        mat.surface_render_method = 'DITHERED'
    else:
        tex = mat.node_tree.nodes.new('ShaderNodeTexImage')
        tex.image = atlas
        tex.interpolation = 'Linear'
        mat.node_tree.links.new(tex.outputs['Color'], bsdf.inputs['Base Color'])
        if 'Coat Weight' in bsdf.inputs:
            bsdf.inputs['Coat Weight'].default_value = 0.25 if name == 'BoatPaint' else 0
    return mat

PAINT = material('BoatPaint', 0.31, 0.08)
METAL = material('BoatMetal', 0.25, 0.82)
GLASS = material('BoatGlass', 0.08, 0.08, True)
static = {PAINT.name: [], METAL.name: [], GLASS.name: []}

def swatch(obj, color):
    uv = obj.data.uv_layers.active or obj.data.uv_layers.new(name='UVMap')
    u = (SWATCH[color] + 0.5) / len(SWATCH)
    for loop in uv.data:
        loop.uv = (u, 0.5)

def finish(obj, name, mat, color, group=None):
    obj.name = name
    obj.data.materials.clear()
    obj.data.materials.append(mat)
    swatch(obj, color)
    if group is not None:
        group.append(obj)
    return obj

def cube(name, loc, scale, mat=PAINT, color='white', bevel=0.04, group=None):
    bpy.ops.mesh.primitive_cube_add(size=1, location=loc)
    obj = bpy.context.object
    obj.scale = scale
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    if bevel:
        mod = obj.modifiers.new('Rounded edges', 'BEVEL')
        mod.width, mod.segments = bevel, 3
        bpy.ops.object.modifier_apply(modifier=mod.name)
        norm = obj.modifiers.new('Corner normals', 'WEIGHTED_NORMAL')
        bpy.ops.object.modifier_apply(modifier=norm.name)
    return finish(obj, name, mat, color, group)

def ellipsoid(name, loc, scale, mat=PAINT, color='white', group=None):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=20, ring_count=10, location=loc)
    obj = bpy.context.object
    obj.scale = scale
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    for p in obj.data.polygons:
        p.use_smooth = True
    return finish(obj, name, mat, color, group)

def tube(name, points, radius, mat=METAL, color='silver', group=None):
    curve = bpy.data.curves.new(name, 'CURVE')
    curve.dimensions = '3D'
    curve.resolution_u = 3
    curve.bevel_depth, curve.bevel_resolution = radius, 2
    spline = curve.splines.new('POLY')
    spline.points.add(len(points) - 1)
    for point, xyz in zip(spline.points, points):
        point.co = (*xyz, 1)
    obj = bpy.data.objects.new(name, curve)
    bpy.context.collection.objects.link(obj)
    bpy.ops.object.select_all(action='DESELECT')
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.convert(target='MESH')
    return finish(bpy.context.object, name, mat, color, group)

def mesh_object(name, verts, faces, mat, color, group=None):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], faces)
    mesh.update()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    return finish(obj, name, mat, color, group)

def join(objects, name, pivot=(0, 0, 0)):
    bpy.ops.object.select_all(action='DESELECT')
    for obj in objects:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    if len(objects) > 1:
        bpy.ops.object.join()
    obj = bpy.context.object
    obj.data.transform(Matrix.Translation(-Vector(pivot)))
    obj.location = pivot
    obj.name = name
    return obj

# Smooth interpolation between measured design stations.
stations = [
    (-3.70, 1.07, -0.49, 0.60), (-3.25, 1.20, -0.57, 0.62),
    (-2.15, 1.275, -0.58, 0.65), (-0.60, 1.27, -0.56, 0.69),
    (0.95, 1.16, -0.48, 0.75), (2.20, 0.93, -0.31, 0.82),
    (3.05, 0.62, -0.08, 0.89), (3.60, 0.29, 0.22, 0.95),
    (3.90, 0.015, 0.49, 0.98),
]
def station(y):
    i = next((k for k in range(len(stations)-1) if y <= stations[k+1][0]), len(stations)-2)
    a, b = stations[i], stations[i+1]
    t = max(0, min(1, (y-a[0])/(b[0]-a[0])))
    before, after = stations[max(0, i-1)], stations[min(len(stations)-1, i+2)]
    values = []
    for j in range(1, 4):
        m0 = (b[j]-before[j])/(b[0]-before[0])*(b[0]-a[0])
        m1 = (after[j]-a[j])/(after[0]-a[0])*(b[0]-a[0])
        values.append((2*t**3-3*t*t+1)*a[j] + (t**3-2*t*t+t)*m0 +
                      (-2*t**3+3*t*t)*b[j] + (t**3-t*t)*m1)
    return values

ys = [-3.70 + 7.60 * i / 48 for i in range(49)]
verts, faces, face_colors = [], [], []
for y in ys:
    w, keel, sheer = station(y)
    half = [(w, sheer), (0.99*w, sheer-0.065), (0.96*w, 0.38*sheer),
            (0.94*w, 0.10*sheer), (0.81*w, keel+0.32*(sheer-keel)),
            (0.51*w, keel+0.12*(sheer-keel)), (0, keel)]
    section = [(-x, z) for x, z in half] + list(reversed(half[:-1]))
    verts.extend((x, y, z) for x, z in section)
N = 13
bands = ['rubber', 'blue', 'blue', 'orange', 'white', 'white']
for i in range(len(ys)-1):
    for j in range(N-1):
        a = i*N+j
        faces.append((a, a+N, a+N+1, a+1))
        face_colors.append(bands[j] if j < 6 else bands[11-j])
faces.extend([tuple(range(N-1, -1, -1)), tuple((len(ys)-1)*N+j for j in range(N))])
face_colors.extend(['blue', 'blue'])
hull = mesh_object('Hull', verts, faces, PAINT, 'blue', static[PAINT.name])
uv = hull.data.uv_layers.active
for poly, color in zip(hull.data.polygons, face_colors):
    poly.use_smooth = poly.index < len(faces)-2
    for li in poly.loop_indices:
        uv.data[li].uv = ((SWATCH[color]+0.5)/len(SWATCH), 0.5)

# Interior coamings and recessed deck follow the hull stations.
for side in (-1, 1):
    verts, faces = [], []
    for y in ys:
        w, keel, sheer = station(y)
        floor_z = 0.18 + max(0, y-1.8)*0.24
        verts.extend([(side*w, y, sheer), (side*w*0.81, y, sheer-0.035),
                      (side*w*0.74, y, floor_z)])
    for i in range(len(ys)-1):
        for j in range(2):
            a = i*3+j
            faces.append((a, a+1, a+4, a+3) if side > 0 else (a+3, a+4, a+1, a))
    obj = mesh_object('Coaming', verts, faces, PAINT, 'blue', static[PAINT.name])
    for p in obj.data.polygons:
        color = 'blue' if p.index % 2 == 0 else 'white'
        for li in p.loop_indices:
            obj.data.uv_layers.active.data[li].uv = ((SWATCH[color]+0.5)/len(SWATCH), 0.5)
verts, faces = [], []
for y in ys:
    w, _, _ = station(y)
    z = 0.18 + max(0, y-1.8)*0.24
    verts.extend([(-w*.74, y, z), (w*.74, y, z)])
for i in range(len(ys)-1):
    a = i*2
    faces.append((a, a+1, a+3, a+2))
mesh_object('Recessed deck', verts, faces, PAINT, 'deck', static[PAINT.name])

# Orange side graphics and gunwale rub rails.
for side in (-1, 1):
    points = [(side*station(y)[0]*1.002, y, station(y)[2]-0.045) for y in ys]
    tube('Rub rail', points, .025, PAINT, 'rubber', static[PAINT.name])
    points = [(side*station(y)[0]*.98, y, station(y)[2]-.09) for y in ys]
    tube('Sheer trim', points, .012, METAL, 'silver', static[METAL.name])
    points = [(side*station(y)[0]*.91, y, station(y)[2]+.12) for y in ys[20:46]]
    tube('Bow handrail', points, .024, METAL, 'silver', static[METAL.name])
    for y in (-0.35, 0.8, 2.0, 3.0):
        w, _, z = station(y)
        tube('Rail support', [(side*w*.91, y, z), (side*w*.91, y, z+.12)], .018, METAL, 'silver', static[METAL.name])
    for y in (-3.05, 1.45, 2.8):
        w, _, z = station(y)
        cube('Cleat base', (side*w*.91, y, z+.015), (.12, .26, .035), METAL, 'silver', .015, static[METAL.name])
        tube('Cleat', [(side*w*.91, y-.14, z+.07), (side*w*.91, y+.14, z+.07)], .025, METAL, 'silver', static[METAL.name])
    # Aft slash sits just outside the topside.
    v = [(side*station(y)[0]*factor, y, z) for y, factor, z in
         [(-3.55, .973, .12), (-3.55, .995, .40), (-1.88, .996, .42), (-2.35, .972, .12)]]
    mesh_object('Orange aft graphic', v, [(0, 1, 2, 3) if side > 0 else (3, 2, 1, 0)], PAINT, 'orange', static[PAINT.name])
    cube('Navigation light', (side*1.17, .35, .71), (.09, .18, .06), PAINT, 'red' if side < 0 else 'green', .025, static[PAINT.name])

# Bow cushions, transom bench, console and two independent helm seats.
for side in (-1, 1):
    cube('Bow cushion', (side*.40, 2.42, .57), (.62, 1.16, .15), PAINT, 'white', .10, static[PAINT.name])
cube('Bow deck accent', (0, 3.47, .89), (.32, .34, .035), PAINT, 'orange', .07, static[PAINT.name])
cube('Transom wall', (0, -3.59, .40), (2.08, .20, .47), PAINT, 'blue', .08, static[PAINT.name])
cube('Aft bench', (0, -3.08, .43), (1.92, .55, .28), PAINT, 'white', .10, static[PAINT.name])
cube('Aft backrest', (0, -3.39, .68), (1.95, .18, .33), PAINT, 'white', .08, static[PAINT.name])
console_verts = [(-.51, -.15, .19), (.51, -.15, .19), (.51, .91, .19), (-.51, .91, .19),
                 (-.43, -.13, 1.12), (.43, -.13, 1.12), (.43, .68, 1.12), (-.43, .68, 1.12)]
console = mesh_object('Sloped helm console', console_verts,
    [(3, 2, 1, 0), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7), (4, 5, 6, 7)],
    PAINT, 'white', static[PAINT.name])
bpy.ops.object.select_all(action='DESELECT')
console.select_set(True)
bpy.context.view_layer.objects.active = console
bevel = console.modifiers.new('Console edge radii', 'BEVEL')
bevel.width, bevel.segments = .055, 3
bpy.ops.object.modifier_apply(modifier=bevel.name)
cube('Console dash', (0, -.04, 1.06), (.91, .35, .18), PAINT, 'seat', .055, static[PAINT.name])
hatch = cube('Console front hatch', (0, .82, .67), (.66, .05, .49), PAINT, 'deck', .06, static[PAINT.name])
hatch.rotation_euler[0] = .25
for x in (-.22, .22):
    cube('Display bezel', (x, -.10, 1.18), (.36, .24, .045), PAINT, 'rubber', .025, static[PAINT.name])
    cube('Display screen', (x, -.105, 1.206), (.29, .18, .018), PAINT, 'light', .015, static[PAINT.name])
for x in (-.48, .48):
    tube('Seat pedestal', [(x, -1.19, .19), (x, -1.19, .57)], .075, METAL, 'silver', static[METAL.name])
    cube('Seat base', (x, -1.16, .62), (.67, .70, .18), PAINT, 'seat', .10, static[PAINT.name])
    cube('Seat back', (x, -1.48, .91), (.65, .17, .62), PAINT, 'seat', .08, static[PAINT.name])
    cube('Seat headrest', (x, -1.48, 1.22), (.42, .17, .22), PAINT, 'seat', .08, static[PAINT.name])
    for s in (-1, 1):
        cube('Seat bolster', (x+s*.29, -1.18, .75), (.13, .57, .22), PAINT, 'seat', .06, static[PAINT.name])
        tube('Seat piping', [(x+s*.27, -1.39, .72), (x+s*.27, -.94, .72)], .009,
             PAINT, 'deck', static[PAINT.name])

for y in (-2.47, -1.89, -.53, 1.37):
    cube('Deck seam', (0, y, .186), (1.55, .014, .012), PAINT, 'deck', .005, static[PAINT.name])

# Raked, translucent windshield with a metal frame.
wind = [(-.49, .62, 1.00), (.49, .62, 1.00), (.43, .39, 1.53), (-.43, .39, 1.53)]
mesh_object('Windshield', wind, [(0, 1, 2, 3)], GLASS, 'white', static[GLASS.name])
tube('Windshield frame', [wind[0], wind[3], wind[2], wind[1]], .025, METAL, 'silver', static[METAL.name])
tube('Stern flag pole', [(0, -3.57, .61), (0, -3.75, 1.35)], .024, METAL, 'silver', static[METAL.name])
mesh_object('Stern pennant', [(0, -3.75, 1.35), (0, -4.12, 1.21), (0, -3.75, 1.05)], [(0, 1, 2)], PAINT, 'red', static[PAINT.name])

for mat, objects in static.items():
    join(objects, 'Static_' + mat)

# Each moving part has its origin at its actual joint. Mirrored copies share data.
engine = []
# Horizontal sections give the outboard its tapered, swept cowling.
ev, ef = [], []
sections = [(.51, .17, .23, -4.08), (.61, .25, .34, -4.10),
            (.85, .29, .40, -4.12), (1.08, .27, .38, -4.13),
            (1.25, .20, .29, -4.11), (1.32, .08, .13, -4.08)]
for z, rx, ry, cy in sections:
    for i in range(24):
        a = 2*math.pi*i/24
        ev.append((.64+rx*math.cos(a), cy+ry*math.sin(a), z))
for j in range(len(sections)-1):
    for i in range(24):
        a, b = j*24+i, j*24+(i+1)%24
        ef.append((a, b, b+24, a+24))
ef.extend([tuple(reversed(range(24))), tuple((len(sections)-1)*24+i for i in range(24))])
cowling = mesh_object('Swept outboard cowling', ev, ef, PAINT, 'engine', engine)
for p in cowling.data.polygons:
    p.use_smooth = True
for s in (-1, 1):
    tube('Cowling accent', [(.64+s*.28, -4.33, .90), (.64+s*.30, -4.10, .96),
                            (.64+s*.27, -3.91, 1.02)], .018, PAINT, 'silver', engine)
cube('Rear vent', (.64, -4.492, .96), (.29, .055, .10), PAINT, 'rubber', .025, engine)
cube('Motor bracket', (.64, -3.83, .43), (.29, .38, .36), PAINT, 'rubber', .055, engine)
cube('Lower leg', (.64, -4.12, .04), (.22, .32, .71), PAINT, 'engine', .08, engine)
cube('Cavitation plate', (.64, -4.16, -.24), (.44, .52, .05), PAINT, 'engine', .025, engine)
ellipsoid('Gearcase', (.64, -4.18, -.48), (.13, .36, .14), PAINT, 'engine', engine)
motor = join(engine, 'Engine_R', (.64, -3.83, .43))
other = motor.copy()
other.data = motor.data
bpy.context.collection.objects.link(other)
other.name = 'Engine_L'
other.location.x = -.64

prop = []
ellipsoid('Prop hub', (.64, -4.53, -.48), (.095, .18, .095), METAL, 'silver', prop)
for i in range(3):
    a = i*2*math.pi/3
    blade = ellipsoid('Prop blade', (.64+math.sin(a)*.16, -4.53, -.48+math.cos(a)*.16),
                      (.065, .035, .17), METAL, 'silver', prop)
    blade.rotation_euler[1] = a
rotor = join(prop, 'Prop_R', (.64, -4.53, -.48))
rotor2 = rotor.copy()
rotor2.data = rotor.data
bpy.context.collection.objects.link(rotor2)
rotor2.name = 'Prop_L'
rotor2.location.x = -.64

wheel = []
pivot = (-.20, -.31, 1.03)
bpy.ops.mesh.primitive_torus_add(major_radius=.17, minor_radius=.025, major_segments=24, minor_segments=8, location=pivot)
obj = bpy.context.object
obj.rotation_euler[0] = math.pi/2
finish(obj, 'Wheel rim', PAINT, 'rubber', wheel)
for i in range(3):
    a = i*2*math.pi/3
    tube('Wheel spoke', [pivot, (pivot[0]+math.sin(a)*.15, pivot[1], pivot[2]+math.cos(a)*.15)],
         .018, PAINT, 'silver', wheel)
ellipsoid('Wheel hub', pivot, (.055, .045, .055), PAINT, 'silver', wheel)
join(wheel, 'Wheel', pivot)

bpy.ops.object.select_all(action='DESELECT')
bpy.context.scene.unit_settings.system = 'METRIC'
bpy.context.preferences.filepaths.save_version = 0
bpy.ops.wm.save_as_mainfile(filepath=str(SOURCE / 'reference-boat.blend'))
bpy.ops.export_scene.gltf(filepath=str(SOURCE / 'reference-boat.glb'), export_format='GLB',
                          export_yup=True, export_animations=False, export_apply=True)
print('Created reference-boat.blend and reference-boat.glb')
