/* Strażnik Nieba: widok 3D obiektu z lotu ptaka.
   Ziemia to kafelki mapy ułożone w przestrzeni (CSS matrix3d), a model, trasa i strefy rysuje canvas tą samą kamerą.
   Jednostka: kilometr względem punktu A; x = wschód, y = północ, z = w górę. */
(() => {
  const box = $("v3"), scene = $("v3s"), ground = $("v3g"), fog = $("v3f"), cv3 = $("v3c"), g = cv3.getContext("2d"), KMT = 40075.017;
  let id = null, cur = null, A = null, W = 0, H = 0, dp = 1, raf = 0, last = 0, layers = [], M2 = null, lines = [], names = [], lastInfo = 0, sat3 = store.get("sat3d", true) !== false, spin = 0, gone = false;
  const C = { az: 0, pi: 25, d: 9, free: false };   // azymut względem kursu, pochylenie i odległość kamery
  const still = matchMedia("(prefers-reduced-motion:reduce)").matches;

  /* ---------- modele: trójkąty [a, b, c, jasność]; dziób w stronę +y, długość ok. 1 ---------- */
  const tube = (prof, n = 10, x0 = 0, z0 = 0) => { const T = []; for (let i = 0; i < prof.length - 1; i++) for (let k = 0; k < n; k++) { const P = (j, q) => { const a = q / n * 6.2832, [y, r] = prof[j]; return [x0 + Math.cos(a) * r, y, z0 + Math.sin(a) * r] }, a = P(i, k), b = P(i, k + 1), c = P(i + 1, k + 1), d = P(i + 1, k); T.push([a, b, c, 1], [a, c, d, 1]) } return T };
  const slab = (pts, t = .012, s = 1) => {   // płat z obrysu [x,y,z]
    const T = [], up = pts.map(p => [p[0], p[1], p[2] + t]), dn = pts.map(p => [p[0], p[1], p[2] - t]);
    for (let i = 1; i < pts.length - 1; i++) T.push([up[0], up[i], up[i + 1], s], [dn[0], dn[i + 1], dn[i], s * .8]);
    for (let i = 0; i < pts.length; i++) { const j = (i + 1) % pts.length; T.push([up[i], up[j], dn[j], s * .85], [up[i], dn[j], dn[i], s * .85]) } return T
  };
  const both = pts => [...slab(pts), ...slab(pts.map(p => [-p[0], p[1], p[2]]))];
  const fin = (x, y0, y1, h, t = .012, sw = .06) => { const a = [[x - t, y0, 0], [x - t, y1, 0], [x - t, y0 - sw + .02, h], [x - t, y0 - sw + (y1 - y0) * .5 + .02, h]], b = a.map(p => [p[0] + 2 * t, p[1], p[2]]), q = (v, s) => [[v[0], v[1], v[3], s], [v[0], v[3], v[2], s]]; return [...q(a, .85), ...q(b, .85), [a[1], b[1], b[3], 1], [a[1], b[3], a[3], 1], [a[2], a[3], b[3], 1], [a[2], b[3], b[2], 1]] };
  const cross = (y0, y1, w) => [...both([[.03, y1, 0], [w, y0, 0], [w, y0 - .05, 0], [.03, y0 - .03, 0]]), ...fin(0, y0 - .03, y1, w)];
  const MODEL = {
    uav: () => [...both([[0, .46, 0], [.07, .3, 0], [.5, -.3, 0], [.5, -.42, 0], [0, -.38, 0]]), ...tube([[.55, .005], [.46, .045], [.2, .07], [-.35, .07], [-.46, .05]]), ...fin(.49, -.46, -.26, .15), ...fin(-.49, -.46, -.26, .15), ...fin(.49, -.46, -.26, -.1), ...fin(-.49, -.46, -.26, -.1)],
    recon: () => [...both([[0, .12, .04], [.72, .06, .05], [.72, -.03, .05], [0, -.08, .04]]), ...tube([[.42, .01], [.34, .06], [.05, .07], [-.3, .03], [-.48, .02]]), ...both([[0, -.38, 0], [.2, -.42, .02], [.2, -.5, .02], [0, -.5, 0]]), ...fin(0, -.5, -.36, .17)],
    missile: () => [...tube([[.55, .004], [.48, .04], [.36, .056], [-.42, .056], [-.5, .04]]), ...both([[.05, .08, 0], [.36, -.06, 0], [.36, -.12, 0], [.05, -.04, 0]]), ...cross(-.46, -.34, .17), ...tube([[-.18, .04], [-.42, .04]], 8, 0, -.09)],
    ballistic: () => [...tube([[.6, .003], [.4, .05], [.25, .075], [-.45, .075], [-.52, .055]]), ...cross(-.5, -.3, .2)],
    kab: () => [...tube([[.45, .01], [.36, .075], [.1, .095], [-.3, .085], [-.46, .04]]), ...both([[.05, .16, .1], [.46, .0, .1], [.46, -.06, .1], [.05, .04, .1]]), ...cross(-.44, -.28, .2)],
    jet: () => [...tube([[.62, .004], [.46, .045], [.25, .07], [-.45, .07], [-.52, .05]]), ...both([[.05, .16, 0], [.42, -.24, 0], [.42, -.33, 0], [.05, -.28, 0]]), ...both([[.05, -.32, 0], [.22, -.5, 0], [.22, -.56, 0], [.05, -.5, 0]]), ...fin(.09, -.5, -.28, .2), ...fin(-.09, -.5, -.28, .2)],
    cargo: () => [...tube([[.56, .01], [.5, .055], [.4, .075], [-.25, .075], [-.5, .025]]), ...both([[.04, .17, .05], [.62, -.06, .07], [.62, -.12, .07], [.04, -.03, .05]]), ...both([[0, -.36, .04], [.22, -.46, .05], [.22, -.52, .05], [0, -.48, .04]]), ...fin(0, -.5, -.34, .24), ...tube([[.12, .035], [-.03, .03]], 8, .22, .01), ...tube([[.12, .035], [-.03, .03]], 8, -.22, .01)],
    heli: () => [...tube([[.36, .02], [.26, .11], [-.02, .12], [-.14, .04], [-.55, .02]]), ...fin(0, -.56, -.44, .17), ...slab([[-.03, .55, .17], [.03, .55, .17], [.03, -.45, .17], [-.03, -.45, .17]], .005), ...slab([[-.5, .08, .17], [.5, .08, .17], [.5, .02, .17], [-.5, .02, .17]], .005)]
  };
  MODEL.mig31k = MODEL.jet; MODEL.tank = MODEL.awacs = MODEL.cargo; MODEL.fight = MODEL.jet; MODEL.unknown = MODEL.missile; const cache = {}, mesh = k => cache[k] || (cache[k] = (MODEL[k] || MODEL.unknown)());

  /* ---------- obiekt ---------- */
  function read() {
    if (id.startsWith("mil:")) {
      const a = (milState.ac || []).find(x => "mil:" + x.h === id); if (!a) return null; const k = milKind(a);
      return { mil: a, pos: milPos(a, Date.now()), hdg: a.trk ?? 0, speed: a.gs ? a.gs * 1.852 : 0, c: k.c, model: k.j, n: a.cs || a.r || a.h.toUpperCase(), p: a.d || k.n, trail: ((milState.trails || {})[a.h] || []).map(q => [q[1], q[2]]), ic: JET(k.j) }
    }
    const o = view.find(x => x.id === id); if (!o || o.areaOnly) return null; const m = TM(o.type);
    return { o, pos: o.pos, hdg: o.hdg, speed: o.speed, c: m.c, model: o.type, n: m.n + (o.count > 1 ? " ×" + o.count : ""), p: place(o), ic: icon(o.type, o.hdg), trail: [...(o.trail || []).map(q => [q.lat, q.lon]), ...(mode === "live" ? (crumbs.get(o.id) || []).filter(c => c[0] > (o.trailT || 0)).map(c => [c[1], c[2]]) : [])] }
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
    // cień i pion do ziemi
    const S = D * (["ballistic", "missile"].includes(cur.model) ? .2 : .17), hd = (cur.hdg || 0) * R, sn = Math.sin(hd), cs = Math.cos(hd), bank = still || gone ? 0 : Math.sin(ts / 1100) * .07, bob = still || gone ? 0 : Math.sin(ts / 800) * h * .018, cb = Math.cos(bank), sb = Math.sin(bank);
    const put = (p, z) => { const x = (p[0] * cb + p[2] * sb) * S, zz = (p[2] * cb - p[0] * sb) * S, y = p[1] * S; return [tx + x * cs + y * sn, ty - x * sn + y * cs, z == null ? h + bob + zz : z] };
    const tri = mesh(cur.model); g.beginPath(); for (const t of tri) { const v = [0, 1, 2].map(i => pt(...put(t[i], 0))); if (v[0] && v[1] && v[2]) { if ((v[1][0] - v[0][0]) * (v[2][1] - v[0][1]) - (v[1][1] - v[0][1]) * (v[2][0] - v[0][0]) < 0) v.reverse(); g.moveTo(...v[0]); g.lineTo(...v[1]); g.lineTo(...v[2]); g.closePath() } } g.fillStyle = "rgba(0,0,0,.42)"; g.fill();
    const lo = pt(tx, ty, 0), hi = pt(tx, ty, h - S * .06); if (lo && hi && C.pi < 70) { g.beginPath(); g.moveTo(...lo); g.lineTo(...hi); g.strokeStyle = "rgba(255,255,255,.7)"; g.lineWidth = 1.6; g.setLineDash([3, 5]); g.stroke(); g.setLineDash([]) }
    // model: cieniowane trójkąty od najdalszego
    const Lg = [-.35, .3, .89], F = tri.map(t => { const w = [put(t[0]), put(t[1]), put(t[2])], q = w.map(p => toCam(...p)), a = [0, 1, 2].map(i => w[1][i] - w[0][i]), b = [0, 1, 2].map(i => w[2][i] - w[0][i]), n = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], l = Math.hypot(...n) || 1; let k = dot(n, ...Lg) / l; const see = dot(n, K.c[0] - w[0][0], K.c[1] - w[0][1], K.c[2] - w[0][2]); if (see < 0) k = -k; return { q, z: q[0][2] + q[1][2] + q[2][2], s: (.62 + .5 * k) * t[3] } }).filter(f => f.q.every(p => p[2] > NEAR())).sort((a, b) => b.z - a.z);
    for (const f of F) { g.beginPath(); f.q.forEach((q, i) => { const p = scr(q); i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]) }); g.closePath(); g.fillStyle = g.strokeStyle = mixc(cur.c, Math.max(.3, Math.min(1.5, f.s + .12))); g.lineWidth = .7; g.fill(); g.stroke() }
    if (["uav", "recon"].includes(cur.model) && !gone) { const n = 20, r = cur.model === "uav" ? .17 : .12, y = cur.model === "uav" ? -.49 : -.52; g.beginPath(); let ok = true; for (let i = 0; i < n; i++) { const a = i / n * 6.2832, p = pt(...put([Math.cos(a) * r, y, Math.sin(a) * r])); if (!p) { ok = false; break } i ? g.lineTo(...p) : g.moveTo(...p) } if (ok) { g.closePath(); g.fillStyle = "rgba(255,255,255,.22)"; g.fill(); const w = still ? .6 : ts / 38; g.beginPath(); for (const e of [0, 3.1416]) { const p = pt(...put([Math.cos(w + e) * r, y, Math.sin(w + e) * r])); p && (e ? g.lineTo(...p) : g.moveTo(...p)) } g.strokeStyle = "#1b1b22"; g.lineWidth = 2.5; g.stroke() } }
    if (["missile", "ballistic", "mig31k", "jet", "fight"].includes(cur.model) && !gone) { const a = pt(...put([0, -.52, 0])), b = pt(...put([0, -.82 - (still ? 0 : Math.random() * .1), 0])); if (a && b) { const G2 = g.createLinearGradient(...a, ...b); G2.addColorStop(0, "#fff3c4"); G2.addColorStop(.3, "#ffae2e"); G2.addColorStop(1, "rgba(255,90,20,0)"); g.beginPath(); g.moveTo(...a); g.lineTo(...b); g.strokeStyle = G2; g.lineWidth = Math.max(3, K.F * S * .07 / D); g.stroke() } }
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
    $("v3a").textContent = (a ? "" : "Wysokość nieznana, model poglądowy. ") + (sat3 ? "Zdjęcia: Esri, Maxar" : "© OpenStreetMap, CARTO");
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
  function size() { const r = scene.getBoundingClientRect(); W = scene.clientWidth || r.width; H = scene.clientHeight || r.height; dp = Math.min(2, devicePixelRatio || 1); cv3.width = W * dp; cv3.height = H * dp; if (M2) M2.invalidateSize() }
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
