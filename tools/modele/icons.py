import sys;sys.path.insert(0,'.')
import os
from models import *
os.makedirs('ic',exist_ok=True);STR=dict(missile=1.5,ballistic=1.7,kab=1.15,mig31k=1.1,fight=1.1,recon=1.0)
def s2l(c): c/=255;return c/12.92 if c<=.04045 else ((c+.055)/1.055)**2.4
for arg in sys.argv[1].split(','):
    nm,view=arg.split(':');bpy.ops.wm.read_factory_settings(use_empty=True);m=next(f for f in ALL if f.__name__==nm)();mats={}
    if nm=='heli' and view=='top': m.p=[p for p in m.p if not p['part']]
    if nm=='uav' and view=='top':
        for p in m.p:
            if p['part']: p['v']=[V((v.x-m.spin[0][0][0],0,v.z-m.spin[0][0][2]))@Matrix.Rotation(math.pi/2,3,'Y')+V((0,v.y,.1)) for v in p['v']]
    for k,(rgb,ro,me) in MAT.items():
        q=bpy.data.materials.new(k)
        if q.node_tree is None: q.use_nodes=True
        b=q.node_tree.nodes.get('Principled BSDF')
        if view=='top':
            t=.45 if k in('seam','black','glass','rubber','burnt','dgrey') else .86;rgb=[c*(1-t)+(120 if t<.5 else 250)*t for c in rgb];me=0
        b.inputs['Base Color'].default_value=(*[s2l(c) for c in rgb],1);b.inputs['Roughness'].default_value=ro;b.inputs['Metallic'].default_value=me;mats[k]=q
    ob=m.objects(mats);k=STR.get(nm,1) if view=='top' else 1
    for o,_ in ob: o.scale=(k,1,1)
    bpy.context.view_layer.update();A=[o.matrix_world@v.co for o,_ in ob for v in o.data.vertices];lo=[min(v[i] for v in A) for i in range(3)];hi=[max(v[i] for v in A) for i in range(3)]
    S=bpy.context.scene;S.render.engine='CYCLES';S.cycles.samples=48;S.cycles.use_denoising=True;S.render.film_transparent=True;S.view_settings.view_transform='Standard';w=bpy.data.worlds.new('w');S.world=w
    if w.node_tree is None: w.use_nodes=True
    w.node_tree.nodes['Background'].inputs[0].default_value=(.82,.89,1,1);w.node_tree.nodes['Background'].inputs[1].default_value=.75 if view=='top' else .6
    su=bpy.data.lights.new('s','SUN');su.energy=2.6 if view=='top' else 3.4;su.angle=.1;so=bpy.data.objects.new('s',su);so.rotation_euler=(math.radians(-34),math.radians(-40),0) if view=='top' else (math.radians(38),math.radians(-28),0);S.collection.objects.link(so)
    c=bpy.data.cameras.new('c');co=bpy.data.objects.new('c',c);S.collection.objects.link(co);S.camera=co;ctr=V([(a+b)/2 for a,b in zip(lo,hi)]);c.clip_end=2000;c.type='ORTHO';S.render.resolution_x=S.render.resolution_y=512
    d=V((0,0,1)) if view=='top' else V((.62,-.85,.6)).normalized();rot=(-d).to_track_quat('-Z','Y').to_euler() if view!='top' else (0,0,0);co.rotation_euler=rot;co.location=ctr+d*300;bpy.context.view_layer.update()
    I=co.matrix_world.inverted();q=[I@v for v in A];x0,x1=min(v.x for v in q),max(v.x for v in q);y0,y1=min(v.y for v in q),max(v.y for v in q);co.location+=co.matrix_world.to_3x3()@V(((x0+x1)/2,(y0+y1)/2,0));c.ortho_scale=max(x1-x0,y1-y0)*1.09
    S.render.filepath=os.path.abspath(f'ic/{nm}-{view}.png');bpy.ops.render.render(write_still=True)
