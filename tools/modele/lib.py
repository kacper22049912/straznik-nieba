import bpy,bmesh,math,random,struct,json,sys
from mathutils import Vector as V, Matrix
from mathutils.bvhtree import BVHTree
MAT={ # rgb (sRGB 0-255), chropowatość, metal
 'lgrey':((190,195,199),.62,0),'grey':((139,147,154),.6,0),'dgrey':((84,90,97),.6,0),'black':((26,27,30),.55,0),'seam':((58,62,68),.8,0),'white':((224,227,229),.5,0),
 'olive':((92,100,74),.7,0),'dolive':((66,72,54),.7,0),'steel':((120,124,130),.35,1),'burnt':((92,84,78),.4,1),'glass':((20,30,42),.08,0),'blue':((32,44,120),.6,0),'red':((170,38,34),.6,0),'yellow':((206,160,40),.6,0),'rubber':((20,20,22),.9,0),'brass':((150,120,70),.35,1),'mig':((120,131,141),.55,0),'usaf':((150,158,166),.5,0)}
class M:
    def __init__(s,name,L): s.name=name;s.L=L;s.p=[];s.bvh=None;s.spin=[]
    def add(s,vs,fs,mat,smooth=True,part=0,ang=38): s.p.append(dict(v=[V(v) for v in vs],f=fs,m=mat,s=smooth,part=part,a=ang));s.bvh=None;return s.p[-1]
    # kadłub z przekrojów: (y, pół szer., pół wys., z środka[, wykładnik superelipsy])
    def loft(s,sec,mat,n=36,cap=True,part=0,x=0,ang=38,dense=1):
        if dense>1:
            o=[]
            for a,b in zip(sec,sec[1:]):
                for k in range(dense):
                    t=k/dense;o.append(tuple((a[i] if i<len(a) else 2)*(1-t)+(b[i] if i<len(b) else 2)*t for i in range(5)))
            sec=o+[sec[-1]]
        vs=[];fs=[]
        for q in sec:
            y,w,h,z=q[:4];e=q[4] if len(q)>4 else 2
            for k in range(n):
                a=2*math.pi*k/n;c,d=math.cos(a),math.sin(a);vs.append((x+math.copysign(abs(c)**(2/e),c)*w,y,z+math.copysign(abs(d)**(2/e),d)*h))
        for i in range(len(sec)-1):
            for k in range(n):
                k2=(k+1)%n;fs.append((i*n+k,i*n+k2,(i+1)*n+k2,(i+1)*n+k))
        if cap: fs+= [tuple(range(n))[::-1],tuple(range((len(sec)-1)*n,len(sec)*n))]
        return s.add(vs,fs,mat,part=part,ang=ang)
    # płat: przekroje (x, y krawędzi natarcia, cięciwa, z, grubość względna); nor='z' skrzydło, 'x' statecznik pionowy
    def wing(s,sec,mat,both=True,nor='z',x0=0,n=11,part=0,cant=0,ang=50):
        prof=[]
        for k in range(n): t=.5*(1-math.cos(math.pi*k/(n-1)));prof.append((t,5*(.2969*math.sqrt(t)-.126*t-.3516*t*t+.2843*t**3-.1036*t**4)))
        ring=[(t,h) for t,h in prof]+[(t,-h) for t,h in prof[-2:0:-1]];m=len(ring)
        for sg in ((1,-1) if both else (1,)):
            vs=[]
            for (a,yl,c,z,th) in sec:
                for t,h in ring:
                    o=h*th*c
                    vs.append((sg*(x0+a),yl-t*c,z+o) if nor=='z' else (sg*x0+o+sg*math.tan(cant)*a,yl-t*c,z+a))
            fs=[(i*m+k,i*m+(k+1)%m,(i+1)*m+(k+1)%m,(i+1)*m+k) for i in range(len(sec)-1) for k in range(m)]+[tuple(range(m)),tuple(range((len(sec)-1)*m,len(sec)*m))]
            s.add(vs,fs,mat,part=part,ang=ang)
    def tube(s,a,b,r0,r1,mat,n=20,part=0,cap=True):
        a,b=V(a),V(b);d=(b-a).normalized();u=d.orthogonal().normalized();w=d.cross(u);vs=[]
        for p,r in((a,r0),(b,r1)): vs+=[p+(u*math.cos(2*math.pi*k/n)+w*math.sin(2*math.pi*k/n))*r for k in range(n)]
        fs=[(k,(k+1)%n,n+(k+1)%n,n+k) for k in range(n)]
        if cap: fs+=[tuple(range(n))[::-1],tuple(range(n,2*n))]
        return s.add(vs,fs,mat,part=part)
    def box(s,c,d,mat,bev=.2,part=0,rot=None):
        bm=bmesh.new();bmesh.ops.create_cube(bm,size=1);bmesh.ops.scale(bm,vec=d,verts=bm.verts);bmesh.ops.bevel(bm,geom=list(bm.edges),offset=min(d)*bev,segments=2,profile=.6,affect='EDGES')
        if rot: bmesh.ops.rotate(bm,matrix=rot,verts=bm.verts,cent=(0,0,0))
        bmesh.ops.translate(bm,vec=c,verts=bm.verts);bm.verts.index_update();r=s.add([v.co.copy() for v in bm.verts],[tuple(v.index for v in f.verts) for f in bm.faces],mat,part=part);bm.free();return r
    def ball(s,c,r,mat,part=0): 
        c=V(c);r=(r,r,r) if not hasattr(r,'__len__') else r;s.loft([(c.y+math.cos(math.pi*k/12)*r[1],max(1e-4,math.sin(math.pi*k/12))*r[0],max(1e-4,math.sin(math.pi*k/12))*r[2],c.z) for k in range(13)],mat,20,x=c.x,part=part)
    def tree(s):
        if not s.bvh:
            vs=[];fs=[]
            for p in s.p:
                if p['part']: continue
                o=len(vs);vs+=p['v'];fs+=[tuple(i+o for i in f) for f in p['f']]
            s.bvh=BVHTree.FromPolygons(vs,fs)
        return s.bvh
    # linia podziału blach rzutowana na powierzchnię: pts to (a,b) w płaszczyźnie prostopadłej do osi d
    def line(s,pts,d='top',w=None,mat='seam',mir=False,lift=None):
        t=s.tree();w=(w or s.L*.0016);lift=lift or s.L*.0009;far=s.L*2
        for sg in((1,-1) if mir else (1,)):
            P=[]
            for a,b in zip(pts,pts[1:]):
                n=max(1,int(math.dist(a,b)/(s.L*.02)))
                P+=[(a[0]+(b[0]-a[0])*k/n,a[1]+(b[1]-a[1])*k/n) for k in range(n)]
            P.append(pts[-1]);R=[]
            for i,(a,b) in enumerate(P):
                q0,q1=P[max(0,i-1)],P[min(len(P)-1,i+1)];dx,dy=q1[0]-q0[0],q1[1]-q0[1];l=math.hypot(dx,dy) or 1;ox,oy=-dy/l*w/2,dx/l*w/2;pair=[]
                for k in(1,-1):
                    u,v=a+ox*k,b+oy*k
                    if d in('top','bot'): o,r=V((u*sg,v,far if d=='top' else -far)),V((0,0,-1 if d=='top' else 1))
                    else: o,r=V((far*sg,u,v)),V((-sg,0,0))
                    h=t.ray_cast(o,r);pair.append(h[0]+h[1]*(lift if h[1].dot(r)<0 else -lift) if h[0] else None)
                R.append(pair)
            vs=[];fs=[]
            for A,B in zip(R,R[1:]):
                if None in A or None in B or (A[0]-B[0]).length>s.L*.06: continue
                o=len(vs);vs+=[A[0],A[1],B[1],B[0]];nrm=(A[1]-A[0]).cross(B[0]-A[0]);want=V((0,0,1)) if d=='top' else V((0,0,-1)) if d=='bot' else V((sg,0,0));fs.append((o,o+1,o+2,o+3) if nrm.dot(want)>0 else (o,o+3,o+2,o+1))
            if fs: b=s.bvh;s.add(vs,fs,mat,smooth=False,ang=1);s.p[-1]['decal']=1;s.bvh=b
    def rect(s,x0,y0,x1,y1,d='top',mir=False,**k): s.line([(x0,y0),(x1,y0),(x1,y1),(x0,y1),(x0,y0)],d,mir=mir,**k)
    # opaska dookoła kadłuba: przekrój loftu powiększony o ułamek
    def band(s,sec,y,w,mat='seam',k=1.004,n=36,x=0):
        def at(y):
            for a,b in zip(sec,sec[1:]):
                lo,hi=min(a[0],b[0]),max(a[0],b[0])
                if lo<=y<=hi: t=(y-a[0])/(b[0]-a[0] or 1);a=tuple(a)+(2,)*(5-len(a));b=tuple(b)+(2,)*(5-len(b));return [a[i]*(1-t)+b[i]*t for i in range(5)]
        e=s.L*.0008;q=[at(y+w/2),at(y-w/2)]
        if None in q: return
        s.loft([(c[0],c[1]+e,c[2]+e,c[3],c[4]) for c in q],mat,n,cap=False,x=x)
    def prop(s,c,ax,r,blades,mat='black',tip=None,chord=.12,hub=.1,hm='steel'):
        s.spin.append((tuple(c),ax,r));pt=len(s.spin);c=V(c);n=9
        for b in range(blades):
            vs=[];fs=[];a=2*math.pi*b/blades
            for i in range(n):
                t=.08+.92*i/(n-1);ch=r*chord*(.55+1.1*t if t<.45 else 1.05-.5*(t-.45)-.55*max(0,t-.85)/.15*.6);tw=math.radians(52-38*t)
                for sx,sz in((-.5,0),(0,.09),(.5,0),(0,-.05)):
                    u=sx*ch;h=sz*ch;q=V((u*math.cos(tw)-h*math.sin(tw),u*math.sin(tw)+h*math.cos(tw),r*t));vs.append(q)
            for i in range(n-1):
                for k in range(4): fs.append((i*4+k,i*4+(k+1)%4,i*4+4+(k+1)%4,i*4+4+k))
            fs+=[(3,2,1,0),tuple(range((n-1)*4,n*4))]
            m=Matrix.Rotation(a,3,'Y') if ax=='y' else Matrix.Rotation(a,3,'Z')@Matrix.Rotation(-math.pi/2,3,'X')
            s.add([c+m@v for v in vs],fs,mat,part=pt,ang=60)
        d=V((0,1,0)) if ax=='y' else V((0,0,1));s.tube(c-d*r*hub,c+d*r*hub,r*hub,r*hub*.7,hm,16,part=pt)
    def objects(s,mats):
        out=[]
        for i,p in enumerate(s.p):
            me=bpy.data.meshes.new('m');me.from_pydata(p['v'],[],p['f']);me.validate()
            bm=bmesh.new();bm.from_mesh(me)
            if not p.get('decal'): bmesh.ops.remove_doubles(bm,verts=bm.verts,dist=s.L*1e-5);bmesh.ops.recalc_face_normals(bm,faces=bm.faces)
            for f in bm.faces: f.smooth=p['s']
            for e in bm.edges: e.smooth=len(e.link_faces)==2 and e.calc_face_angle(0)<math.radians(p['a'])
            bmesh.ops.triangulate(bm,faces=[f for f in bm.faces if len(f.verts)>4]);bm.to_mesh(me);bm.free()
            o=bpy.data.objects.new('o',me);me.materials.append(mats[p['m']]);bpy.context.collection.objects.link(o);out.append((o,p))
        bpy.context.view_layer.update();return out
