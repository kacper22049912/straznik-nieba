import json,struct,array,os
D='../../site/models/';os.makedirs(D,exist_ok=True)
for f in sorted(os.listdir('out')):
    if not f.endswith('.v'): continue
    n=f[:-2];j=json.load(open(f'out/{n}.json'));i=array.array('I',open(f'out/{n}.i','rb').read());v=open(f'out/{n}.v','rb').read();assert j['n']<65536
    s=j['sc'];h=dict(n=j['n'],r=j['r'],y=[round(j['box'][k][1]/s,4) for k in(0,1)],z=[round(j['box'][k][2]/s,4) for k in(0,1)],spin=[[[round(c/s,4) for c in p[0]],p[1],round(p[2]/s,4)] for p in j['spin']])
    b=json.dumps(h,separators=(',',':')).encode();b+=b' '*(-len(b)%4);ib=array.array('H',i).tobytes();open(D+n+'.bin','wb').write(struct.pack('<I',len(b))+b+v+ib);print(n,len(b)+len(v)+len(ib)>>10,'KB',end='; ')
