"""Render a studio preview of the authored boat using Blender's CPU renderer."""
import bpy
from pathlib import Path
from mathutils import Vector

root = Path(__file__).resolve().parents[1]
bpy.ops.wm.open_mainfile(filepath=str(root / 'assets-source/reference-boat.blend'))
scene = bpy.context.scene
scene.render.engine = 'CYCLES'
scene.cycles.device = 'CPU'
scene.cycles.samples = 12
scene.cycles.use_denoising = True
scene.render.threads_mode = 'FIXED'
scene.render.threads = 8
scene.render.resolution_x, scene.render.resolution_y = 900, 600
scene.render.resolution_percentage = 100
scene.world.color = (0.28, 0.28, 0.28)

def aim(obj, target):
    obj.rotation_euler = (Vector(target) - obj.location).to_track_quat('-Z', 'Y').to_euler()

def light(loc, energy, size):
    bpy.ops.object.light_add(type='AREA', location=loc)
    obj = bpy.context.object
    obj.data.energy, obj.data.shape, obj.data.size = energy, 'DISK', size
    aim(obj, (0, 0, 0))

light((3, 2, 9), 1600, 7)
light((-5, -3, 5), 1100, 5)
bpy.ops.mesh.primitive_plane_add(size=200, location=(0, 0, -.78))
ground = bpy.context.object
mat = bpy.data.materials.new('Studio floor')
mat.diffuse_color = (.045, .064, .079, 1)
mat.use_nodes = True
bsdf = mat.node_tree.nodes.get('Principled BSDF')
bsdf.inputs['Base Color'].default_value = (.045, .064, .079, 1)
bsdf.inputs['Roughness'].default_value = .72
ground.data.materials.append(mat)
bpy.ops.object.camera_add(location=(11, -12, 9))
camera = bpy.context.object
camera.data.type, camera.data.ortho_scale = 'ORTHO', 11.3
aim(camera, (0, -.3, .2))
scene.camera = camera
scene.view_settings.view_transform = 'AgX'
scene.render.image_settings.file_format = 'PNG'
scene.render.filepath = str(root / 'docs/reference-boat-preview.png')
bpy.ops.render.render(write_still=True)
