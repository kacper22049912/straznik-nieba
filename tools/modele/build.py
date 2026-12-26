import sys,os;sys.path.insert(0,'.')
from models import *
os.makedirs('out',exist_ok=True);names=sys.argv[1].split(',');mode=sys.argv[2]
def s2l(c): c/=255;return c/12.92 if c<=.04045 else ((c+.055)/1.055)**2.4
for nm in names:
    bpy.ops.wm.read_factory_settings(use_empty=True);m=next(f for f in ALL if f.__name__==nm)();mats={}
    for k,(rgb,ro,me) in MAT.items():
        q=bpy.data.materials.new(k)
        if q.node_tree is None: q.use_nodes=True
        b=q.node_tree.nodes.get('Principled BSDF');b.inputs['Base Color'].default_value=(*[s2l(c) for c in rgb],1);b.inputs['Roughness'].default_value=ro;b.inputs['Metallic'].default_value=me;mats[k]=q
    ob=m.objects(mats)
    allv=[o.matrix_world@v.co for o,_ in ob for v in o.data.vertices];lo=[min(v[i] for v in allv) for i in range(3)];hi=[max(v[i] for v in allv) for i in range(3)]
    if mode=='export':
        vs=[];fs=[]
        for o,p in ob:
            if p['part'] or p.get('decal'): continue
            k=len(vs);vs+=[v.co.copy() for v in o.data.vertices];fs+=[tuple(i+k for i in f.vertices) for f in o.data.polygons]
        T=BVHTree.FromPolygons(vs,fs);random.seed(3);D=[]
        for i in range(48): z=1-2*(i+.5)/48;a=i*2.39996;r=math.sqrt(1-z*z);D.append(V((math.cos(a)*r,math.sin(a)*r,z)))
        mx=m.L*.22;sc=max(abs(c) for c in lo+hi);out={};data=bytearray();idx={};parts=1+len(m.spin);aoc={}
        def ao(p,n):
            key=(round(p.x,4),round(p.y,4),round(p.z,4),round(n.x,1),round(n.y,1),round(n.z,1))
            if key in aoc: return aoc[key]
            s=w=0;o=p+n*m.L*.0016
            for d in D:
                c=d.dot(n)
                if c<=.05: continue
                w+=c;h=T.ray_cast(o,d,mx);s+=c*(1 if h[0] is None else min(1,h[3]/mx)**.6)
            aoc[key]=s/w;return aoc[key]
        for pt in range(parts): idx[pt]=[]
        n=0;tab={}
        for o,p in ob:
            me=o.data;me.calc_loop_triangles();rgb,ro,mt=MAT[p['m']]
            for t in me.loop_triangles:
                for li in t.loops:
                    v=me.vertices[me.loops[li].vertex_index].co;nr=me.corner_normals[li].vector;a=1 if p['part'] else ao(v,nr)
                    b=struct.pack('<4h4b4B',*[round(c/sc*32767) for c in v],round(a*32767),*[round(max(-1,min(1,c))*127) for c in nr],127*mt,*rgb,round(ro*255))
                    i=tab.get(b)
                    if i is None: i=tab[b]=n;n+=1;data+=b
                    idx[p['part']].append(i)
        r=[];ib=bytearray();c0=0
        for pt in range(parts): r.append([c0,len(idx[pt])]);c0+=len(idx[pt]);ib+=struct.pack('<%dI'%len(idx[pt]),*idx[pt])
        json.dump(dict(n=n,sc=sc,L=m.L,box=[lo,hi],r=r,spin=m.spin),open(f'out/{nm}.json','w'));open(f'out/{nm}.v','wb').write(data);open(f'out/{nm}.i','wb').write(ib);print(nm,'wierz.',n,'trójk.',c0//3,'wymiary',[round(h-l,2) for l,h in zip(lo,hi)],flush=True);continue
    S=bpy.context.scene;S.render.engine='CYCLES';S.cycles.samples=40;S.cycles.use_denoising=False;S.render.film_transparent=True;S.view_settings.view_transform='Standard'
    w=bpy.data.worlds.new('w');S.world=w
    if w.node_tree is None: w.use_nodes=True
    w.node_tree.nodes['Background'].inputs[0].default_value=(.75,.85,1,1);w.node_tree.nodes['Background'].inputs[1].default_value=.55
    su=bpy.data.lights.new('s','SUN');su.energy=3.2;su.angle=.05;so=bpy.data.objects.new('s',su);so.rotation_euler=(math.radians(38),math.radians(-28),0);S.collection.objects.link(so)
    c=bpy.data.cameras.new('c');co=bpy.data.objects.new('c',c);S.collection.objects.link(co);S.camera=co;ctr=V([(a+b)/2 for a,b in zip(lo,hi)]);R=max(b-a for a,b in zip(lo,hi))
    c.lens=70;d=V((.55,-.95,.62)).normalized();co.location=ctr+d*R*2.25;co.rotation_euler=(-d).to_track_quat('-Z','Y').to_euler();c.clip_end=1000
    S.render.resolution_x=520;S.render.resolution_y=380;S.render.filepath=f'out/{nm}.png';S.cycles.use_denoising=True;bpy.ops.render.render(write_still=True)
