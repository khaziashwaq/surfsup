"""Grows corals with Infinigen and packs them for the game: a light shape each, their colour, shading and bumps in two shared pictures.

Needs Python 3.11 with infinigen (github.com/princeton-vl/infinigen, extra "infinigen1"), bpy 4.2 and pillow.
  python tools/build-coral.py grow NAME folder     one kind, about ten seconds
  python tools/build-coral.py pack folder          writes folder/coral.glb and the pictures
Then: node tools/build-props.mjs folder/coral.gltf public/coral.glb 99999 1536
"""
import colorsys, sys
import bpy, numpy as np

# kind: seed, detail in metres, triangles kept, hue, how much colour, how bright
KINDS = {
    'Brain': (1, 0.02, 900, 0.13, 0.86, 1.5), 'Star': (2, 0.02, 1300, 0.055, 0.88, 1.7), 'Tube': (2, 0.014, 1500, 0.77, 0.6, 2.0), 'Honeycomb': (2, 0.02, 900, 0.2, 0.75, 1.4),
    'Twig': (5, 0.009, 1900, 0.95, 0.72, 2.2), 'Bush': (5, 0.009, 1900, 0.09, 0.66, 2.3), 'Elkhorn': (5, 0.009, 1900, 0.07, 0.85, 2.1), 'Brain2': (7, 0.02, 900, 0.01, 0.76, 1.7),
}
SIZE = 512

def grow(name, folder):
    from infinigen.assets.objects import corals
    from infinigen.core.util.blender import clear_scene
    from infinigen.core.util.math import FixedSeed
    seed, fine, tris, *_ = KINDS[name]
    clear_scene()
    with FixedSeed(seed):
        factory = getattr(corals, name.rstrip('2') + 'CoralFactory')(seed)
        factory.factory.tentacle_prob = 0 # hair-thin feelers would only shimmer
        high = factory.create_asset(face_size=fine)
    scene = bpy.context.scene
    bpy.context.view_layer.objects.active = high
    dg = bpy.context.evaluated_depsgraph_get()
    mesh = bpy.data.meshes.new_from_object(high.evaluated_get(dg))
    mesh.materials.clear(); mesh.materials.append(factory.material)
    high.modifiers.clear(); high.data = mesh
    low = high.copy(); low.data = mesh.copy(); low.name = low.data.name = name
    scene.collection.objects.link(low)
    low.data.materials.clear()
    bpy.ops.object.select_all(action='DESELECT'); low.select_set(True); bpy.context.view_layer.objects.active = low
    def apply(kind, **how):
        m = low.modifiers.new('m', kind)
        for k, v in how.items(): setattr(m, k, v)
        bpy.ops.object.modifier_apply(modifier='m')
    apply('REMESH', mode='VOXEL', voxel_size=0.022 if tris > 2000 else 0.03)
    # Only the largest piece: crumbs floating beside it would give it away.
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.separate(type='LOOSE'); bpy.ops.object.mode_set(mode='OBJECT')
    parts = sorted(bpy.context.selected_objects, key=lambda o: -len(o.data.polygons)); low = parts[0]
    for p in parts[1:]: bpy.data.objects.remove(p)
    low.name = low.data.name = name
    bpy.context.view_layer.objects.active = low; low.select_set(True)
    apply('DECIMATE', ratio=min(1, tris / (2 * len(low.data.polygons))))
    bpy.ops.object.shade_smooth()
    for a in list(low.data.uv_layers): low.data.uv_layers.remove(a)
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=1.25, island_margin=0.012); bpy.ops.object.mode_set(mode='OBJECT')
    mat = bpy.data.materials.new(name); mat.use_nodes = True; low.data.materials.append(mat)
    node = mat.node_tree.nodes.new('ShaderNodeTexImage'); mat.node_tree.nodes.active = node
    scene.render.engine = 'CYCLES'; scene.cycles.device = 'CPU'; scene.cycles.samples = 24
    scene.render.threads_mode = 'FIXED'; scene.render.threads = 2
    if scene.world is None: scene.world = bpy.data.worlds.new('w')
    high.select_set(True); low.select_set(True); bpy.context.view_layer.objects.active = low
    out = {}
    for kind, how in (('DIFFUSE', {'pass_filter': {'COLOR'}}), ('AO', {}), ('NORMAL', {})):
        image = bpy.data.images.new(kind, SIZE, SIZE, float_buffer=True); node.image = image
        bpy.ops.object.bake(type=kind, use_selected_to_active=True, cage_extrusion=0.05, max_ray_distance=0.12, margin=8, **how)
        out[kind] = np.array(image.pixels[:], np.float32).reshape(SIZE, SIZE, 4)[..., :3]
    low.data.transform(low.matrix_world); low.matrix_world.identity()
    d = low.data; d.calc_loop_triangles()
    np.savez(f'{folder}/{name}.npz', co=np.array([v.co[:] for v in d.vertices]), tri=np.array([t.vertices[:] for t in d.loop_triangles]),
             uv=np.array([d.uv_layers[0].data[i].uv[:] for t in d.loop_triangles for i in t.loops]).reshape(-1, 3, 2),
             n=np.array([d.corner_normals[i].vector[:] for t in d.loop_triangles for i in t.loops]).reshape(-1, 3, 3), **out)
    print('GROWN', name, len(d.loop_triangles), 'triangles from', len(high.data.polygons))

def pack(folder):
    from PIL import Image
    sheet = {k: np.zeros((SIZE * 2, SIZE * 4, 3)) for k in ('colour', 'bump')}
    sheet['bump'][:] = (0.5, 0.5, 1)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    images = {}
    mat = bpy.data.materials.new('coral'); mat.use_nodes = True
    shapes = []
    for i, (name, (*_, hue, sat, lift)) in enumerate(KINDS.items()):
        d = np.load(f'{folder}/{name}.npz'); cx, cy = i % 4, i // 4
        c = d['DIFFUSE']; bright = c @ (0.3, 0.6, 0.1); bright = bright / max(1e-4, np.median(bright[bright > 0.01]))
        # Its own pattern, in the colours corals of that kind have.
        tint = np.array(colorsys.hsv_to_rgb(hue, sat, 1)); pale = np.clip((bright - 1.4) / 3, 0, 0.4)[..., None]
        rgb = 0.13 * lift * np.clip(bright, 0.35, 2.4)[..., None] ** 0.8 * (tint * (1 - pale) + pale)
        rgb = np.clip(rgb * (0.25 + 0.75 * d['AO']), 0, 1) ** (1 / 2.2)
        at = np.s_[cy * SIZE:(cy + 1) * SIZE, cx * SIZE:(cx + 1) * SIZE]
        sheet['colour'][at] = rgb; sheet['bump'][at] = d['NORMAL']
        m = bpy.data.meshes.new(name); m.from_pydata(d['co'].tolist(), [], d['tri'].tolist())
        uv = m.uv_layers.new(name='uv'); flat = (d['uv'] + (cx, cy)) / (4, 2)
        uv.data.foreach_set('uv', flat.reshape(-1).astype(np.float32)); m.materials.append(mat)
        m.normals_split_custom_set(d['n'].reshape(-1, 3).tolist())
        o = bpy.data.objects.new(name, m); bpy.context.scene.collection.objects.link(o)
    tree = mat.node_tree; bsdf = next(n for n in tree.nodes if n.type == 'BSDF_PRINCIPLED') if tree.nodes else None
    for k, a in sheet.items():
        Image.fromarray((np.clip(a[::-1], 0, 1) * 255).astype(np.uint8)).save(f'{folder}/{k}.png')
        n = tree.nodes.new('ShaderNodeTexImage'); n.image = bpy.data.images.load(f'{folder}/{k}.png')
        if k == 'colour': tree.links.new(n.outputs[0], bsdf.inputs['Base Color'])
        else:
            n.image.colorspace_settings.name = 'Non-Color'; nm = tree.nodes.new('ShaderNodeNormalMap')
            tree.links.new(n.outputs[0], nm.inputs['Color']); tree.links.new(nm.outputs[0], bsdf.inputs['Normal'])
    bpy.ops.export_scene.gltf(filepath=f'{folder}/coral.gltf', export_format='GLTF_SEPARATE', export_yup=True)

grow(sys.argv[2], sys.argv[3]) if sys.argv[1] == 'grow' else pack(sys.argv[2])
