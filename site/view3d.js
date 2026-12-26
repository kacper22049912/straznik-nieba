/* Strażnik Nieba: widok 3D obiektu z lotu ptaka.
   Ziemia to kafelki mapy ułożone w przestrzeni (CSS matrix3d), trasę i strefy rysuje canvas, a model WebGL, wszystko tą samą kamerą.
   Jednostka: kilometr względem punktu A; x = wschód, y = północ, z = w górę. */
(() => {
  const box = $("v3"), scene = $("v3s"), ground = $("v3g"), fog = $("v3f"), cv3 = $("v3c"), g = cv3.getContext("2d"), KMT = 40075.017;
  let id = null, cur = null, A = null, W = 0, H = 0, dp = 1, raf = 0, last = 0, layers = [], M2 = null, lines = [], names = [], lastInfo = 0, sat3 = store.get("sat3d", true) !== false, spin = 0, gone = false;
  const C = { az: 0, pi: 25, d: 9, free: false };   // azymut względem kursu, pochylenie i odległość kamery
  const still = matchMedia("(prefers-reduced-motion:reduce)").matches;

  /* ---------- modele: siatki z Blendera (models/*.bin), rysowane w WebGL z tą samą kamerą ---------- */
  // plik: długość nagłówka, nagłówek JSON, wierzchołki po 16 B (pozycja + zacienienie, normalna + metal, kolor + chropowatość), indeksy; dziób w stronę +y, największy wymiar od środka = 1
  const REAL = { uav: "Shahed-136, 3,5 × 2,5 m", recon: "Orłan-10, 2 × 3,1 m", missile: "Ch-101, 7,5 m", ballistic: "Iskander 9M723, 7,3 m", kab: "FAB-500 z modułem UMPK", mig31k: "MiG-31K z Kindżałem, 21,6 m", fight: "F-16, 15 m", tank: "A330 MRTT, 59 m", tank4: "KC-135, 41,5 m", awacs: "E-3 AWACS, 46,6 m", biz: "samolot rozpoznawczy", c17: "C-17, 53 m", cargo: "C-130J, 29,8 m", heli: "UH-60 Black Hawk", unknown: "" };
  const MILM = [[/^(K35R|KC35|RC35|R135|E8|E6)/, "tank4"], [/^E3/, "awacs"], [/^(GLF5|CL60|RQ4|Q4|MQ9|RQ1|B350|PC12|SIRA)/, "biz"], [/^(C17|C5M|IL76|A124)/, "c17"], [/^(B762|E7|E737|P8|KC46|K46|A332|MRTT|A3ST|KC10|DC10|KC30)/, "tank"]];
  const milModel = (t, j) => (MILM.find(m => m[0].test(t || "")) || [0, j === "isr" ? "biz" : j])[1];
  const gc = $("v3gl"), gl = gc.getContext("webgl", { antialias: true, alpha: true, premultipliedAlpha: true, stencil: true }); let GP = null; const meshes = {};
  function program() {
    const sh = (t, src) => { const x = gl.createShader(t); gl.shaderSource(x, src); gl.compileShader(x); return x }, p = gl.createProgram();
    gl.attachShader(p, sh(gl.VERTEX_SHADER, `attribute vec4 p,n,c;uniform mat4 M,V;uniform vec4 S;uniform float flat_;varying vec3 N,E;varying vec4 C;varying vec2 A;
      void main(){vec3 q=p.xyz;vec3 m=n.xyz;if(S.w!=0.){float a=S.w,k=cos(a),l=sin(a);if(S.z>5.){q.xy=S.xy+mat2(k,l,-l,k)*(q.xy-S.xy);m.xy=mat2(k,l,-l,k)*m.xy;}else{q.xz=S.xy+mat2(k,l,-l,k)*(q.xz-S.xy);m.xz=mat2(k,l,-l,k)*m.xz;}}
      vec4 w=M*vec4(q,1.);if(flat_>0.)w.z=0.;N=mat3(M[0].xyz,M[1].xyz,M[2].xyz)*m;E=w.xyz;C=c;A=vec2(p.w,n.w);gl_Position=V*w;}`));
    gl.attachShader(p, sh(gl.FRAGMENT_SHADER, `precision highp float;varying vec3 N,E;varying vec4 C;varying vec2 A;uniform vec3 eye;uniform vec4 paint;const vec3 L=vec3(-.42,.36,.833);
      void main(){if(paint.a>0.){gl_FragColor=vec4(paint.rgb*paint.a,paint.a);return;}
      vec3 n=normalize(N),v=normalize(eye-E),h=normalize(L+v),b=pow(C.rgb,vec3(2.2));float ao=A.x*A.x*.75+A.x*.25,m=A.y,r=C.a,nl=max(dot(n,L),0.),nv=max(dot(n,v),.02),nh=max(dot(n,h),0.);
      float a=r*r,a2=a*a,d=nh*nh*(a2-1.)+1.,k=a*.5+.03;vec3 f0=mix(vec3(.04),b,m),F=f0+(1.-f0)*pow(1.-max(dot(h,v),0.),5.);
      vec3 sp=F*(a2/(3.1416*d*d))/(4.*(nl*(1.-k)+k)*(nv*(1.-k)+k))*nl;
      vec3 rv=reflect(-v,n),sky=mix(vec3(.17,.18,.16),mix(vec3(.62,.74,.9),vec3(.25,.45,.8),clamp(rv.z,0.,1.)),smoothstep(-.12,.12,rv.z)),amb=mix(vec3(.2,.2,.18),vec3(.5,.6,.76),n.z*.5+.5);
      vec3 Fa=f0+(max(vec3(1.-r),f0)-f0)*pow(1.-nv,5.);vec3 c=b*(1.-m)*(amb*ao+vec3(2.3,2.15,1.9)*nl*mix(.55,1.,ao)*.8)+sp*vec3(2.6,2.45,2.2)+sky*Fa*ao*(1.-r*.45);
      c+=vec3(.5,.6,.75)*pow(1.-nv,4.)*.18;c*=.74;c=c*(1.+c*.12)/(1.+c*.42);gl_FragColor=vec4(pow(c,vec3(.4545)),1.);}`));
    ["p", "n", "c"].forEach((n, i) => gl.bindAttribLocation(p, i, n)); gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) return null;
    const u = {}; for (const n of ["M", "V", "S", "flat_", "eye", "paint"]) u[n] = gl.getUniformLocation(p, n); return { p, u }
  }
  if (gl) { gc.addEventListener("webglcontextlost", e => { e.preventDefault(); GP = null; for (const k in meshes) delete meshes[k] }) }
  function load(k) {
    if (meshes[k]) return meshes[k]; const m = meshes[k] = { ok: false };
    fetch(`models/${k}.bin`).then(r => { if (!r.ok) throw 0; return r.arrayBuffer() }).then(b => {
      const l = new DataView(b).getUint32(0, true); Object.assign(m, JSON.parse(new TextDecoder().decode(new Uint8Array(b, 4, l)))); const mk = (t, d) => { const x = gl.createBuffer(); gl.bindBuffer(t, x); gl.bufferData(t, d, gl.STATIC_DRAW); return x };
      m.v = mk(gl.ARRAY_BUFFER, new Uint8Array(b, 4 + l, m.n * 16)); m.i = mk(gl.ELEMENT_ARRAY_BUFFER, new Uint8Array(b, 4 + l + m.n * 16)); m.ok = true
    }).catch(() => setTimeout(() => { if (meshes[k] === m) delete meshes[k] }, 5000)); return m
  }
  let disc = null;
  function model3d(S, ts, pos, ax) {   // S = połowa największego wymiaru w km, pos = środek, ax = osie modelu w świecie
    gl.viewport(0, 0, gc.width, gc.height); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT); if (!GP) GP = program(); if (!GP) return false; const m = load(cur.model); if (!m.ok) return false;
    // świat przesunięty do rzutu obiektu na ziemię i podzielony przez S, żeby starczyło precyzji
    const o = [pos[0], pos[1], 0], e = K.c.map((v, i) => (v - o[i]) / S), n = C.d * .25 / S, f = C.d * 6 / S, sx = 2 * K.F / W, sy = 2 * K.F / H, z1 = (f + n) / (f - n), z2 = -2 * f * n / (f - n), row = (r, k) => [r[0] * k, r[1] * k, r[2] * k, -dot(r, ...e) * k], X = row(K.r, sx), Y = row(K.u, sy), Q = row(K.f, 1), V = []; for (let i = 0; i < 4; i++) V.push(X[i], Y[i], Q[i] * z1 + (i === 3 ? z2 : 0), Q[i]);
    gl.useProgram(GP.p); const u = GP.u; gl.uniformMatrix4fv(u.V, false, V); gl.uniformMatrix4fv(u.M, false, [...ax[0], 0, ...ax[1], 0, ...ax[2], 0, 0, 0, pos[2] / S, 1]); gl.uniform3fv(u.eye, e);
    gl.enable(gl.DEPTH_TEST); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.depthFunc(gl.LESS); gl.bindBuffer(gl.ARRAY_BUFFER, m.v); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, m.i); for (const i of [0, 1, 2]) gl.enableVertexAttribArray(i);
    gl.vertexAttribPointer(0, 4, gl.SHORT, true, 16, 0); gl.vertexAttribPointer(1, 4, gl.BYTE, true, 16, 8); gl.vertexAttribPointer(2, 4, gl.UNSIGNED_BYTE, true, 16, 12);
    const parts = () => m.r.forEach(([a, c], i) => { const s = i && m.spin[i - 1], w = still || gone ? .5 : ts / (s && s[1] === "z" ? 70 : 34) + i; if (s) s[1] === "z" ? gl.uniform4f(u.S, s[0][0], s[0][1], 9, w) : gl.uniform4f(u.S, s[0][0], s[0][2], 0, w); else gl.uniform4f(u.S, 0, 0, 0, 0); gl.drawElements(gl.TRIANGLES, c, gl.UNSIGNED_SHORT, a * 2) });
    gl.enable(gl.STENCIL_TEST); gl.stencilFunc(gl.EQUAL, 0, 255); gl.stencilOp(gl.KEEP, gl.KEEP, gl.INCR); gl.disable(gl.DEPTH_TEST);   // cień: każdy piksel tylko raz
    gl.uniform1f(u.flat_, 1); gl.uniform4f(u.paint, .02, .03, .05, .42); parts(); gl.disable(gl.STENCIL_TEST); gl.enable(gl.DEPTH_TEST); gl.uniform1f(u.flat_, 0); gl.uniform4f(u.paint, 0, 0, 0, 0); parts();
    // smuga kręcącego się śmigła
    if (m.spin.length && !still && !gone) {
      if (!disc) { disc = gl.createBuffer(); const d = [0, 0]; for (let i = 0; i <= 40; i++) d.push(Math.cos(i / 40 * 6.2832), Math.sin(i / 40 * 6.2832)); disc.d = d } gl.depthMask(false); gl.uniform4f(u.S, 0, 0, 0, 0); gl.uniform4f(u.paint, .75, .78, .84, .2); gl.disableVertexAttribArray(1); gl.disableVertexAttribArray(2); gl.bindBuffer(gl.ARRAY_BUFFER, disc);
      for (const [c, x, r] of m.spin) { const v = []; for (let i = 0; i < disc.d.length; i += 2) x === "z" ? v.push(c[0] + disc.d[i] * r, c[1] + disc.d[i + 1] * r, c[2]) : v.push(c[0] + disc.d[i] * r, c[1], c[2] + disc.d[i + 1] * r); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.DYNAMIC_DRAW); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0); gl.drawArrays(gl.TRIANGLE_FAN, 0, v.length / 3) } gl.depthMask(true)
    }
    return true
  }
  const flat2 = {};   // bez WebGL: gotowy obraz modelu
  function picture(S, x, y, z) { const k = ["uav", "recon", "missile", "ballistic", "kab", "mig31k"].includes(cur.model) ? cur.model + "-3d" : ["fight", "heli", "cargo", "awacs"].includes(cur.model) ? cur.model : "tank", i = flat2[k] || (flat2[k] = Object.assign(new Image(), { src: `icons/t/${k}.webp` })), q = pt(x, y, z), w = K.F * S * 2.2 / C.d; if (q && i.complete && i.naturalWidth) g.drawImage(i, q[0] - w / 2, q[1] - w / 2, w, w) }

  /* ---------- obiekt ---------- */
  function read() {
    if (id.startsWith("mil:")) {
      const a = (milState.ac || []).find(x => "mil:" + x.h === id); if (!a) return null; const k = milKind(a);
      return { mil: a, pos: milPos(a, Date.now()), hdg: a.trk ?? 0, speed: a.gs ? a.gs * 1.852 : 0, c: k.c, model: milModel(a.t, k.j), n: a.cs || a.r || a.h.toUpperCase(), p: a.d || k.n, trail: ((milState.trails || {})[a.h] || []).map(q => [q[1], q[2]]), ic: JET(k.j).replace("<svg", `<svg style="transform:rotate(${Math.round(a.trk || 0)}deg)"`) }
    }
    const o = view.find(x => x.id === id); if (!o || o.areaOnly) return null; const m = TM(o.type);
    return { o, pos: o.pos, hdg: o.hdg, speed: o.speed, c: m.c, model: REAL[o.type] == null ? "unknown" : o.type, n: m.n + (o.count > 1 ? " ×" + o.count : ""), p: place(o), ic: icon(o.type, o.hdg), trail: [...(o.trail || []).map(q => [q.lat, q.lon]), ...(mode === "live" ? (crumbs.get(o.id) || []).filter(c => c[0] > (o.trailT || 0)).map(c => [c[1], c[2]]) : [])] }
  }
  const xy = p => [(p[1] - A[1]) * Math.cos(A[0] * R) * 111.32, (p[0] - A[0]) * 110.57];

  /* ---------- kamera ---------- */
  let K = null;
  function camera() {
    const a = (cur.hdg || 0) + C.az + spin, h = C.d * .13, sp = Math.sin(C.pi * R), cp = Math.cos(C.pi * R), sa = Math.sin(a * R), ca = Math.cos(a * R), [tx, ty] = xy(cur.pos);
    // kamera stoi za obiektem i patrzy na niego z góry
    K = { f: [sa * cp, ca * cp, -sp], r: [ca, -sa, 0], u: [sa * sp, ca * sp, cp], c: [tx - sa * cp * C.d, ty - ca * cp * C.d, h + sp * C.d], F: Math.max(H, W * .7) * 1.02, h, t: [tx, ty], cy: H * .5 }
  }
  const dot = (a, x, y, z) => a[0] * x + a[1] * y + a[2] * z;
  const toCam = (x, y, z) => { x -= K.c[0]; y -= K.c[1]; z -= K.c[2]; return [dot(K.r, x, y, z), dot(K.u, x, y, z), dot(K.f, x, y, z)] };
  const scr = q => [W / 2 + K.F * q[0] / q[2], K.cy - K.F * q[1] / q[2]], NEAR = () => C.d * .04;
  const pt = (x, y, z) => { const q = toCam(x, y, z); return q[2] > NEAR() ? scr(q) : null };
  function poly(P3, close) {   // łamana albo wielokąt przycięty do przedniej płaszczyzny
    const n = NEAR(), q = P3.map(p => toCam(p[0], p[1], p[2] || 0)), out = []; let pen = false;
    const mid = (a, b) => { const k = (n - a[2]) / (b[2] - a[2]); return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, n] };
    for (let i = close ? 0 : 1; i < q.length; i++) {
      const a = q[(i + q.length - 1) % q.length], b = q[i], ia = a[2] >= n, ib = b[2] >= n;
      if (close) { if (ia !== ib) out.push(scr(mid(a, b))); if (ib) out.push(scr(b)); continue }
      if (!ia && !ib) { pen = false; continue }
      const s = scr(ia ? a : mid(a, b)), e = scr(ib ? b : mid(a, b)); if (!pen) g.moveTo(s[0], s[1]); g.lineTo(e[0], e[1]); pen = ib
    }
    if (close && out.length > 2) { g.moveTo(out[0][0], out[0][1]); for (const s of out) g.lineTo(s[0], s[1]); g.closePath() }
  }

  /* ---------- ziemia ---------- */
  const lon2 = (l, z) => (l + 180) / 360 * 2 ** z, lat2 = (l, z) => (1 - Math.asinh(Math.tan(l * R)) / Math.PI) / 2 * 2 ** z;
  const kmTile = z => KMT * Math.cos(A[0] * R) / 2 ** z;
  const url = (z, x, y) => sat3 ? `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}` : `https://${"abcd"[(x + y) % 4]}.basemaps.cartocdn.com/${isDark() ? "dark_all" : "light_all"}/${z}/${x}/${y}.png`;
  function dropLayers() { for (const l of layers) l.el.remove(); layers = [] }
  function tiles() {
    const zi = Math.max(6, Math.min(sat3 ? 16 : 17, Math.round(Math.log2(K.F / C.d * KMT * Math.cos(A[0] * R) / 256) + .1))), want = [[Math.max(5, zi - 3), 3], [zi, 3]];
    want.forEach(([z, n], s) => {
      let l = layers.find(x => x.s === s && x.z === z && !x.old);
      if (!l) {
        for (const x of layers) if (x.s === s && !x.old) { x.old = 1; setTimeout(() => { x.el.remove(); layers = layers.filter(q => q !== x) }, 1100) }
        const el = document.createElement("div"); el.className = "v3l"; el.style.zIndex = s; ground.appendChild(el);
        l = { s, z, el, im: new Map(), ax: Math.floor(lon2(cur.pos[1], z)), ay: Math.floor(lat2(cur.pos[0], z)) }; layers.push(l)
      }
      // środek siatki przesunięty w stronę, w którą patrzy kamera
      const k = kmTile(z), sh = Math.min(1.6, C.d * .5 / k), X = Math.floor(lon2(cur.pos[1], z) + K.f[0] * sh), Y = Math.floor(lat2(cur.pos[0], z) - K.f[1] * sh), keep = new Set();
      for (let x = X - n; x <= X + n; x++) for (let y = Y - n; y <= Y + n; y++) {
        const key = x + "," + y; keep.add(key); if (l.im.has(key)) continue; const i = new Image(); i.alt = ""; i.decoding = "async"; i.draggable = false; i.onload = () => i.classList.add("on"); i.style.left = (x - l.ax) * 256 + "px"; i.style.top = (y - l.ay) * 256 + "px"; i.src = url(z, x, y); l.im.set(key, i); l.el.appendChild(i)
      }
      for (const [key, i] of l.im) if (!keep.has(key)) { i.src = ""; i.remove(); l.im.delete(key) }
    })
  }
  function placeLayers() {
    for (const l of layers) {
      const k = kmTile(l.z) / 256, x0 = (l.ax - lon2(A[1], l.z)) * 256 * k, y0 = -(l.ay - lat2(A[0], l.z)) * 256 * k, o = toCam(x0, y0, 0), ex = [K.r[0], K.u[0], K.f[0]].map(v => v * k), ey = [K.r[1], K.u[1], K.f[1]].map(v => -v * k), n = 1 / C.d;
      const col = q => [(W / 2 * q[2] + K.F * q[0]) * n, (K.cy * q[2] - K.F * q[1]) * n, 0, q[2] * n];
      l.el.style.transform = `matrix3d(${[...col(ex), ...col(ey), 0, 0, 1, 0, ...col(o)].map(v => +v.toFixed(9)).join(",")})`
    }
  }
  function prepare() {   // granice, rzeki i miasta w pobliżu, przeliczone raz na nowy punkt A
    A = cur.pos.slice(); const lim = 260, X = window.MAPX || { woj: [], riv: [], lak: [] }; lines = [];
    const add = (p, k) => { let run = []; for (let i = 0; i < p.length; i++) { const q = xy(p[i]); if (Math.hypot(q[0], q[1]) < lim) run.push(q); else if (run.length) { run.push(q); lines.push({ k, p: run }); run = [] } } if (run.length > 1) lines.push({ k, p: run }) };
    for (const v of X.riv) add(v[2], "riv"); for (const w of X.woj) add(w, "woj"); for (const o of UA.oblasts) for (const p of o.g) add(Array.isArray(p[0][0]) ? p[0] : p, "obl"); for (const p of G.PL || []) add(p[0], "pl");
    names = baseLabels.map(b => { const l = b.mk.getLatLng(); return { t: b.t, big: b.big, q: xy([l.lat, l.lng]) } }).filter(n => Math.hypot(n.q[0], n.q[1]) < lim)
  }

  /* ---------- rysowanie ---------- */
  const mixc = (hex, k) => { const n = parseInt(hex.slice(1), 16), f = v => Math.round(Math.max(0, Math.min(255, k > 1 ? v + (255 - v) * (k - 1) : v * k))); return `rgb(${f(n >> 16)},${f(n >> 8 & 255)},${f(n & 255)})` };
  function pill(x, y, t, bg, fg, font = "700 13px Onest,sans-serif") { g.font = font; const w = g.measureText(t).width + 16; g.fillStyle = bg; g.beginPath(); g.roundRect(x - w / 2, y - 12, w, 24, 12); g.fill(); g.fillStyle = fg; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(t, x, y + .5) }
  function draw(ts) {
    g.setTransform(dp, 0, 0, dp, 0, 0); g.clearRect(0, 0, W, H); const dk = sat3 || isDark(), D = C.d, [tx, ty] = K.t, h = K.h;
    const st = { riv: [dk ? "rgba(120,190,255,.5)" : "rgba(40,110,210,.45)", 1.4], woj: [dk ? "rgba(255,255,255,.4)" : "rgba(60,40,140,.4)", 1.2], obl: [dk ? "rgba(255,255,255,.4)" : "rgba(60,40,140,.4)", 1.2], pl: ["#ff3b4e", 4] };
    for (const z of zoneList) for (const r of z.g || [WOJ_G[z.i]]) { g.beginPath(); poly(r.map(xy), true); g.fillStyle = z.l === 2 ? "rgba(255,31,58,.34)" : "rgba(255,159,26,.26)"; g.fill() }
    g.lineJoin = "round"; g.lineCap = "round"; const me3 = pt(tx, ty, h), used = me3 ? [me3] : [], free = (q, w = 78, t = 24) => q[1] > 88 && !used.some(u => Math.abs(u[0] - q[0]) < w && Math.abs(u[1] - q[1]) < t) && used.push(q);
    for (const k in st) { g.beginPath(); for (const l of lines) if (l.k === k) poly(l.p); g.strokeStyle = st[k][0]; g.lineWidth = st[k][1]; g.stroke() }
    // przewidywany kurs na ziemi, znaczniki co 5 minut
    if (cur.speed > 50 && cur.hdg != null) {
      const s = Math.sin(cur.hdg * R), c = Math.cos(cur.hdg * R), v = cur.speed / 60, step = [1, 2, 5, 10, 15].find(m => m * v > D * .5) || 15;
      g.beginPath(); poly([[tx, ty], [tx + s * v * step * 4, ty + c * v * step * 4]]); g.setLineDash([9, 8]); g.strokeStyle = "#fff"; g.lineWidth = 2.5; g.stroke(); g.setLineDash([]);
      for (let i = 1; i <= 3; i++) { const q = pt(tx + s * v * step * i, ty + c * v * step * i, 0); if (q && free(q, 84, 34)) pill(q[0], q[1], `za ${step * i} min`, "#fff", "#1b1147", "700 12px Onest,sans-serif") }
    }
    // nazwy miejsc: najbliższe wygrywają
    for (const n of names.map(n => ({ n, d: Math.hypot(n.q[0] - tx, n.q[1] - ty) })).filter(x => x.d < D * 16).sort((a, b) => a.d - b.d).slice(0, 26)) {
      const q = pt(n.n.q[0], n.n.q[1], 0); if (!q || q[1] < 76 || q[0] < 0 || q[0] > W || q[1] > H - 14) continue; if (!free(q, 84, 20)) continue;
      g.font = `700 ${n.d < D * 4 ? 14 : 12.5}px Onest,sans-serif`; g.textAlign = "center"; g.textBaseline = "alphabetic"; g.lineWidth = 3.5; g.strokeStyle = dk ? "rgba(0,0,0,.75)" : "rgba(255,255,255,.9)"; g.strokeText(n.n.t, q[0], q[1] - 7); g.fillStyle = dk ? "#fff" : "#1b1147"; g.fillText(n.n.t, q[0], q[1] - 7); g.beginPath(); g.arc(q[0], q[1], 2.6, 0, 7); g.fill()
    }
    // przebyta trasa: wstęga na wysokości obiektu
    const T = cur.trail.map(xy).filter(q => Math.hypot(q[0] - tx, q[1] - ty) < 260); T.push([tx, ty]);
    if (T.length > 1) { g.fillStyle = cur.c + "38"; for (let i = 1; i < T.length; i++) { const a = T[i - 1], b = T[i]; g.beginPath(); poly([[...a, 0], [...b, 0], [...b, h], [...a, h]], true); g.fill() } g.beginPath(); poly(T.map(q => [...q, h])); g.strokeStyle = "rgba(0,0,0,.4)"; g.lineWidth = 6; g.stroke(); g.strokeStyle = cur.c; g.lineWidth = 3.2; g.stroke() }
    // inne obiekty w okolicy
    for (const o of view) { if (o.id === id || o.areaOnly || !shown(o)) continue; const q = xy(o.pos), d = Math.hypot(q[0] - tx, q[1] - ty); if (d > D * 14 || d < D * .12) continue; const a = pt(...q, 0), b = pt(...q, h); if (!a || !b || b[1] < 70) continue; const m = TM(o.type); g.beginPath(); g.moveTo(...a); g.lineTo(...b); g.strokeStyle = m.c; g.lineWidth = 2; g.stroke(); g.beginPath(); g.arc(b[0], b[1], 7, 0, 7); g.fillStyle = m.c; g.fill(); g.strokeStyle = "#fff"; g.lineWidth = 2; g.stroke(); if (free([b[0], b[1] - 21], 100, 26)) pill(b[0], b[1] - 21, `${m.s}, ${Math.round(d)} km`, m.c, INK(m), "700 12px Onest,sans-serif") }
    // model: przy dużym zbliżeniu rośnie, żeby było widać szczegóły
    const S = D * (cur.model === "unknown" ? .11 : ["ballistic", "missile"].includes(cur.model) ? .235 : .2) * Math.max(.7, Math.min(1.7, (9 / D) ** .42)), hd = (cur.hdg || 0) * R, sn = Math.sin(hd), cs = Math.cos(hd), mv = !still && !gone, bank = mv ? Math.sin(ts / 1100) * .07 : 0, bob = mv ? Math.sin(ts / 800) * h * .018 : 0, cb = Math.cos(bank), sb = Math.sin(bank), z = Math.max(h, S * .6) + bob;
    const ax = [[cs * cb, -sn * cb, -sb], [sn, cs, 0], [cs * sb, -sn * sb, cb]], put = p => [0, 1, 2].map(i => [tx, ty, z][i] + S * (ax[0][i] * p[0] + ax[1][i] * p[1] + ax[2][i] * p[2]));
    const lo = pt(tx, ty, 0), hi = pt(tx, ty, z); if (lo && hi && C.pi < 70) { g.beginPath(); g.moveTo(...lo); g.lineTo(...hi); g.strokeStyle = "rgba(255,255,255,.7)"; g.lineWidth = 1.6; g.setLineDash([3, 5]); g.stroke(); g.setLineDash([]) }
    if (cur.model === "ballistic" && !gone) { const a = pt(...put([0, -.96, 0])), b = pt(...put([0, -1.7 - (still ? 0 : Math.random() * .12), 0])); if (a && b) { const G2 = g.createLinearGradient(...a, ...b); G2.addColorStop(0, "#fff3c4"); G2.addColorStop(.3, "#ffae2e"); G2.addColorStop(1, "rgba(255,90,20,0)"); g.beginPath(); g.moveTo(...a); g.lineTo(...b); g.strokeStyle = G2; g.lineWidth = Math.max(3, K.F * S * .17 / D); g.stroke() } }
    if (!gl || !model3d(S, ts, [tx, ty, z], ax)) { if (!gl) picture(S, tx, ty, z) }
  }
  function haze() {   // niebo i mgła na horyzoncie
    const y = K.cy - K.F * Math.tan(C.pi * R), dk = isDark(), sky = dk ? "#1a2036" : "#a9c9ee", low = dk ? "#3a4566" : "#dbe8f6", a = Math.max(-60, y);
    fog.style.background = y < -H * .28 ? "none" : `linear-gradient(${sky} 0,${low} ${Math.max(0, a)}px,${low} ${Math.max(0, a + H * .015)}px,${low}00 ${Math.max(20, a + H * .3)}px)`
  }

  /* ---------- dane pod widokiem i mapa na dole ---------- */
  function info() {
    const o = cur.o, a = cur.mil, kmh = cur.speed ? Math.round(cur.speed) + " km/h" : "—", hd = cur.hdg == null ? "—" : Math.round(cur.hdg) + "° " + dirName(cur.hdg);
    $("v3n").textContent = cur.n; setHTML($("v3p"), gone ? "Obiekt zniknął z monitoringu" : o ? `${esc(cur.p)}${o.state ? ` · ${actOf(o)[2]}` : ""}` : esc(cur.p));
    const E = o && o.eta || {}, L = o ? [["Do granicy", o.inPL ? "nad Polską" : Math.round(o.dist) + " km"], ["Prędkość", kmh], ["Kurs", hd], E.pl ? ["Dolot do granicy", `<i data-eta="${E.pl}" style="font-style:normal">${fmtEta(E.pl)}</i>`] : ["Dane", o.updatedAt ? fmtAgo(o.updatedAt) : "—"]]
      : [["Wysokość", a.alt != null ? Math.round(a.alt * .3048).toLocaleString("pl-PL") + " m" : "—"], ["Prędkość", kmh], ["Kurs", hd], ["Rejestracja", esc(a.r || "—")]];
    setHTML($("v3k"), L.map(([k, v]) => `<div><span>${k}</span><b>${v}</b></div>`).join(""));
    const ph = a && a.ph && a.ph.src; $("v3ph").hidden = !ph; if (ph) { $("v3ph").href = a.ph.link || "https://www.planespotters.net/"; setHTML($("v3ph"), `<img src="${esc(a.ph.src)}" alt="" referrerpolicy="no-referrer"><span>Zdjęcie: ${esc(a.ph.by || "")}, Planespotters.net</span>`) }
    $("v3d").hidden = !o; $("v3next").hidden = ring().length < 2; $("v3m").textContent = sat3 ? "Mapa" : "Satelita";
    $("v3a").textContent = (REAL[cur.model] ? `Model poglądowy, powiększony: ${REAL[cur.model]}. ` : "") + (a ? "" : "Wysokość nieznana. ") + (sat3 ? "Zdjęcia: Esri, Maxar" : "© OpenStreetMap, CARTO");
    scene.classList.toggle("light", !sat3 && !isDark()); scene.classList.toggle("dark", !sat3 && isDark())
  }
  let mk2, tr2, fw2, tl2, zn2, follow = true, zk2 = "";
  function mini() {
    if (!M2) {
      M2 = L.map("v3map", { zoomControl: false, attributionControl: false, preferCanvas: true, zoomSnap: 0, minZoom: 4, maxZoom: 15 }).setView(cur.pos, 6.6); L.control.attribution({ prefix: false }).addTo(M2);
      const p = P(); L.polygon(G.PL || [], { color: "#ff3b4e", weight: 2.6, fillColor: "#ff3b4e", fillOpacity: .05, interactive: false }).addTo(M2); zn2 = L.layerGroup().addTo(M2);
      tr2 = L.polyline([], { weight: 3.5, interactive: false }).addTo(M2); fw2 = L.polyline([], { color: "#fff", weight: 2.5, dashArray: "5 7", interactive: false }).addTo(M2);
      M2.on("dragstart", () => { follow = false }); setTimeout(() => M2.invalidateSize(), 50)
    }
    if (!tl2 || tl2._dk !== isDark()) { if (tl2) M2.removeLayer(tl2); tl2 = L.tileLayer(streetUrl(), { subdomains: "abcd", maxZoom: 19, attribution: OSM_ATTR }).addTo(M2); tl2._dk = isDark(); fw2.setStyle({ color: isDark() ? "#fff" : "#1b1147" }) }
    const zk = zoneList.map(z => z.i + ":" + z.l + !!z.g).join(); if (zk !== zk2) { zk2 = zk; zn2.clearLayers(); for (const z of zoneList) L.polygon(z.g ? z.g.map(q => [q]) : WOJ_G[z.i], { stroke: false, fillColor: z.l === 2 ? "#ff1f3a" : "#ff9f1a", fillOpacity: .35, interactive: false }).addTo(zn2) }
    const html = `<div class="v3me" style="--c:${cur.c};--ic:#fff">${cur.ic}</div>`; if (!mk2) mk2 = L.marker(cur.pos, { interactive: false, keyboard: false, icon: L.divIcon({ className: "", html, iconSize: [36, 36], iconAnchor: [18, 18] }) }).addTo(M2); else { mk2.setLatLng(cur.pos); if (mk2._h !== html) mk2.setIcon(L.divIcon({ className: "", html, iconSize: [36, 36], iconAnchor: [18, 18] })) } mk2._h = html;
    tr2.setStyle({ color: cur.c }); tr2.setLatLngs([...cur.trail, cur.pos]); fw2.setLatLngs(cur.speed > 50 && cur.hdg != null ? [cur.pos, move(cur.pos, cur.hdg, cur.speed / 2)] : []); if (follow) M2.panTo(cur.pos, { animate: false })
  }

  /* ---------- pętla ---------- */
  function size() { const r = scene.getBoundingClientRect(); W = scene.clientWidth || r.width; H = scene.clientHeight || r.height; dp = Math.min(2, devicePixelRatio || 1); cv3.width = W * dp; cv3.height = H * dp; gc.width = cv3.width; gc.height = cv3.height; if (M2) M2.invalidateSize() }
  new ResizeObserver(() => { if (id) size() }).observe(scene);
  let tileT = 0;
  function frame(ts) {
    if (!id) return; raf = requestAnimationFrame(frame); const dt = Math.min(60, ts - (last || ts)); last = ts;
    const n = read(); if (n) { if (cur && cur.hdg != null && n.hdg != null) { const d = ((n.hdg - cur.hdg) % 360 + 540) % 360 - 180; n.real = n.hdg; n.hdg = cur.hdg + d * Math.min(1, dt / 400) } cur = n; gone = false } else gone = true;
    if (!C.free && !still) spin += dt * .0016; if (!A || km(A, cur.pos) > 40) { prepare(); dropLayers() }
    camera(); if (ts - tileT > 220) { tileT = ts; tiles(); haze() } placeLayers(); draw(ts);
    if (ts - lastInfo > 500) { lastInfo = ts; info(); mini() }
  }
  const ring = () => view.filter(o => !o.areaOnly && !o.advisory && !isDead(o) && shown(o));
  window.open3d = nid => {
    const was = id; id = nid; const n = read(); if (!n) { id = was; return } cur = n; gone = false; A = null; spin = 0; follow = true; lastInfo = tileT = last = 0; Object.assign(C, { az: 24, pi: 25, d: n.mil ? 12 : 9, free: false });
    dropLayers(); if (cam.id) camStop(); if (was) return; box.hidden = false; document.body.classList.add("v3on"); size(); history.pushState({ v3: 1 }, ""); box.tabIndex = -1; box.focus({ preventScroll: true }); cancelAnimationFrame(raf); raf = requestAnimationFrame(frame)
  };
  function close() { if (!id) return; id = null; cancelAnimationFrame(raf); box.hidden = true; document.body.classList.remove("v3on"); dropLayers() }
  addEventListener("popstate", close); const back = () => { if (history.state && history.state.v3) history.back(); else close() };
  $("v3x").onclick = back; addEventListener("keydown", e => { if (id && e.key === "Escape") { e.stopImmediatePropagation(); back() } }, true);
  $("v3d").onclick = () => { setTab("teraz", false); if (mobile()) setSheet("half"); back() };
  $("v3next").onclick = () => { const l = ring(), o = l[(l.findIndex(x => x.id === id) + 1) % l.length]; if (o) { select(o.id, true); open3d(o.id) } };
  $("v3m").onclick = () => { sat3 = !sat3; store.set("sat3d", sat3); dropLayers(); tileT = lastInfo = 0 };
  /* obracanie, pochylanie i przybliżanie */
  const F2 = new Map(); let pd = 0, pa = 0;
  const zoom = k => { C.d = Math.max(1.5, Math.min(160, C.d * k)) };
  scene.addEventListener("pointerdown", e => { if (e.target.closest("button")) return; C.free = true; F2.set(e.pointerId, [e.clientX, e.clientY]); try { scene.setPointerCapture(e.pointerId) } catch (_) { } pd = 0 });
  scene.addEventListener("pointermove", e => {
    const p = F2.get(e.pointerId); if (!p) return; const dx = e.clientX - p[0], dy = e.clientY - p[1]; p[0] = e.clientX; p[1] = e.clientY;
    if (F2.size === 1) { C.az += dx * .35; C.pi = Math.max(10, Math.min(88, C.pi + dy * .25)) }
    else { const [a, b] = [...F2.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]), r = Math.atan2(b[1] - a[1], b[0] - a[0]) / R; if (pd) { zoom(pd / Math.max(1, d)); C.az -= ((r - pa) % 360 + 540) % 360 - 180 } pd = d; pa = r }
  });
  for (const t of ["pointerup", "pointercancel"]) scene.addEventListener(t, e => { F2.delete(e.pointerId); pd = 0 });
  scene.addEventListener("wheel", e => { e.preventDefault(); C.free = true; zoom(Math.exp(e.deltaY * .0012)) }, { passive: false })
})();
