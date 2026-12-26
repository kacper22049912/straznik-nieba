from PIL import Image,ImageFilter,ImageDraw
import os
S='ic/';D='../../site/icons/t/';os.makedirs(D,exist_ok=True);N=[f for f in sorted(os.listdir(S)) if f.endswith('.png') and not f.startswith('z')]
C=dict(uav='#f0323f',recon='#ff9ccb',missile='#ff9f1a',ballistic='#c02bea',kab='#ffe14a',mig31k='#8fe3ff');sh=Image.new('RGB',(1500,760),'#5b6b60');dr=ImageDraw.Draw(sh);x=y=0
for f in N:
    p=Image.open(S+f).convert('RGBA')
    if 'top' in f:
        a=p.split()[3];o=a.filter(ImageFilter.MaxFilter(15)).filter(ImageFilter.GaussianBlur(3)).point(lambda v:min(255,int(v*1.6)));b=Image.new('RGBA',p.size,(27,17,71,0));b.putalpha(o.point(lambda v:int(v*.92)));b.alpha_composite(p);q=b.resize((144,144),Image.LANCZOS)
    else: q=p.resize((256,256),Image.LANCZOS)
    n=f[:-4].replace('-top','');q.save(D+n+'.webp',quality=86,method=6);c=C.get(n.split('-')[0],'#ffffff')
    if '3d' in f: sh.paste(q,(x,y),q);x+=250
    else:
        dr.ellipse((x+5,y+5,x+155,y+155),fill=c);sh.paste(q,(x+8,y+8),q)
        for i,s in enumerate((27,40)): dr.ellipse((x+165,y+10+i*60,x+165+s+10,y+20+s+i*60),fill=c);z=q.resize((s,s),Image.LANCZOS);sh.paste(z,(x+170,y+15+i*60),z)
        x+=245
    if x>1250:x=0;y+=170 if y<340 else 255
sh.save('ic/z.jpg',quality=92);print(sum(os.path.getsize(D+f) for f in os.listdir(D))>>10,'KB')
