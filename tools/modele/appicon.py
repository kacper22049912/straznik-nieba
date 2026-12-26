# ikona aplikacji (tarcza i dron): python appicon.py full | mask; wynik w ic/zapp-*.png
import sys,os;sys.path.insert(0,'.')
from models import *
V_=sys.argv[1];bpy.ops.wm.read_factory_settings(use_empty=True);S=bpy.context.scene
def s2l(c): c/=255;return c/12.92 if c<=.04045 else ((c+.055)/1.055)**2.4
def mat(n,rgb,ro=.35,coat=0,em=0):
    q=bpy.data.materials.new(n)
    if q.node_tree is None: q.use_nodes=True
    b=q.node_tree.nodes['Principled BSDF'];b.inputs['Base Color'].default_value=(*[s2l(c) for c in rgb],1);b.inputs['Roughness'].default_value=ro;b.inputs['Coat Weight'].default_value=coat
    if em:b.inputs['Emission Color'].default_value=(*[s2l(c) for c in rgb],1);b.inputs['Emission Strength'].default_value=em
    return q
def shield(sc,z,h,bev,m):
    c=bpy.data.curves.new('s','CURVE');c.dimensions='2D';c.fill_mode='BOTH';c.extrude=h;c.bevel_depth=bev;c.bevel_resolution=10;c.resolution_u=32
    sp=c.splines.new('BEZIER');P=[((0,1.12),(-.34,.92),(.34,.92)),((.92,.74),(.6,.80),(.95,.2)),((0,-1.18),(.62,-.86),(-.62,-.86)),((-.92,.74),(-.95,.2),(-.6,.80))];sp.bezier_points.add(3)
    for b,(co,l,r) in zip(sp.bezier_points,P):
        b.co=(co[0]*sc,co[1]*sc,0);b.handle_left=(l[0]*sc,l[1]*sc,0);b.handle_right=(r[0]*sc,r[1]*sc,0);b.handle_left_type=b.handle_right_type='FREE'
    sp.use_cyclic_u=True;o=bpy.data.objects.new('s',c);o.location.z=z;c.materials.append(m);S.collection.objects.link(o);return o
# tło z pierścieniami radaru
bg=mat('bg',(78,52,214),.5);ring=mat('ring',(104,78,240),.45)
bpy.ops.mesh.primitive_plane_add(size=12);bpy.context.object.data.materials.append(bg)
for i,r in enumerate((1.55,2.05,2.6)):
    bpy.ops.mesh.primitive_torus_add(major_radius=r,minor_radius=.05,major_segments=160,minor_segments=16,location=(0,0,0));bpy.context.object.data.materials.append(ring)
full=V_!='mask';k=1.0
shield(1.18*k,.22,.1,.09,mat('rim',(255,255,255),.28,.6));shield(.98*k,.40,.06,.05,mat('in',(43,27,122),.32,.7))
# dron: prawdziwa sylwetka Shaheda, uproszczona
m=uav();m.p=[p for p in m.p if not p.get('decal') and p['m'] in('lgrey','blue')];co=mat('coral',(255,84,104),.3,.7)
em=bpy.data.objects.new('e',None);S.collection.objects.link(em)
for o,p in m.objects({k:co for k in MAT}): o.parent=em
em.scale=(.54,.49,.78);em.location=(.17,.10,.74);em.rotation_euler=(math.radians(10),math.radians(-9),math.radians(-38))
w=bpy.data.worlds.new('w');S.world=w
if w.node_tree is None: w.use_nodes=True
w.node_tree.nodes['Background'].inputs[0].default_value=(.8,.82,1,1);w.node_tree.nodes['Background'].inputs[1].default_value=.55
def area(loc,e,sz):
    l=bpy.data.lights.new('a','AREA');l.energy=e;l.size=sz;o=bpy.data.objects.new('a',l);o.location=loc;o.rotation_euler=(-V(loc)).to_track_quat('-Z','Y').to_euler();S.collection.objects.link(o)
area((-3,4,5.5),420,2.2);area((4,-3,4),90,4)
c=bpy.data.cameras.new('c');co_=bpy.data.objects.new('c',c);S.collection.objects.link(co_);S.camera=co_;c.type='ORTHO';c.ortho_scale=3.35 if full else 3.95;co_.location=(0,-.02,12)
S.render.engine='CYCLES';S.cycles.samples=36;S.cycles.use_denoising=True;S.view_settings.view_transform='Standard';S.render.resolution_x=S.render.resolution_y=768;S.render.filepath=os.path.abspath(f'ic/zapp-{V_}.png');bpy.ops.render.render(write_still=True)
