"use strict";
/* Strażnik Nieba: logika aplikacji.
   Dane na żywo: WebSocket NEPTUN, potem REST, a na końcu kopia z własnego workera.
   Oś czasu: historia z workera (co minutę, do 24 h) albo zapis lokalny od otwarcia strony.
   Powiadomienia w tle: Web Push przez worker i service worker (sw.js). */

const $ = id => document.getElementById(id);
const G = window.GEO || {}, UA = window.UA || { oblasts: [], raions: [] };
const CFG = window.SN_CONFIG || {};
const WORKER = (CFG.worker || "").replace(/\/+$/, "");
const API = "https://neptun.in.ua";
const R = Math.PI / 180;
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const store = {
  get(k, d) { try { const v = localStorage.getItem("sn:" + k); return v == null ? d : JSON.parse(v) } catch (e) { return d } },
  set(k, v) { try { localStorage.setItem("sn:" + k, JSON.stringify(v)) } catch (e) { } }
};
const hm = t => new Date(t).toLocaleTimeString("pl-PL", { hour: "2-digit", minute: "2-digit" });
const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
const mobile = () => innerWidth <= 900;

/* ---------- geometria ---------- */
function km(a, b) { return Math.hypot((b[1] - a[1]) * Math.cos((a[0] + b[0]) / 2 * R) * 111.32, (b[0] - a[0]) * 110.57) }
function move(p, brg, d) { return [p[0] + d * Math.cos(brg * R) / 110.57, p[1] + d * Math.sin(brg * R) / (111.32 * Math.cos(p[0] * R))] }
function inRing(p, r) { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const a = r[i], b = r[j]; if ((a[0] > p[0]) !== (b[0] > p[0]) && p[1] < (b[1] - a[1]) * (p[0] - a[0]) / (b[0] - a[0]) + a[1]) c = !c } return c }
function inPL(p) { return p[0] > 48.9 && p[0] < 54.95 && p[1] > 14 && p[1] < 24.2 && (G.PL || []).some(poly => inRing(p, poly[0]) && !poly.slice(1).some(h => inRing(p, h))) }
const PLPTS = (G.PL || []).flatMap(p => p[0]).filter((_, i) => i % 3 === 0);
function distPL(p) { if (km(p, [51.9, 19.1]) > 1400) return km(p, [51.9, 19.1]) - 330; let m = 1e9; for (const q of PLPTS) { const d = km(p, q); if (d < m) m = d } return m }
function towardPL(p, hdg) { if (hdg == null) return null; for (let d = 10; d <= 300; d += 10) if (inPL(move(p, hdg, d))) return d; return null }
const DIRS = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"];
const dirName = h => DIRS[Math.round(((h % 360) + 360) % 360 / 22.5) % 16];

/* ---------- typy i sylwetki (dziób w górę, obracane wg kursu) ---------- */
// płaskie sylwetki w stylu aplikacji: jeden kolor (--ic), prawa połowa przyciemniona kolorem znacznika (--c)
const SHAPE = {
  uav: "M32 4c3 0 5 4 5 9v8l21 23v-4a2 2 0 0 1 4 0v16a2 2 0 0 1-4 0v-3H38l-1 5H27l-1-5H6v3a2 2 0 0 1-4 0V40a2 2 0 0 1 4 0v4l21-23v-8c0-5 2-9 5-9z",
  recon: "M32 5c3 0 4 4 4 8v6l21 1.500a3 3 0 0 1 3 3v3a3 3 0 0 1-3 3L36 31l-1 17 9 3v6H20v-6l9-3-1-17-21-1.500a3 3 0 0 1-3-3v-3a3 3 0 0 1 3-3L28 19v-6c0-4 1-8 4-8z",
  missile: "M32 2c5 4 7 9 7 15v11l11 7v5l-11-2v14l7 5v5H18v-5l7-5V38l-11 2v-5l11-7V17c0-6 2-11 7-15z",
  ballistic: "M32 3c6 7 9 14 9 22v18l9 9v8l-12-4H26l-12 4v-8l9-9V25c0-8 3-15 9-22z",
  kab: "M32 3c8 0 13 9 13 20 0 9-3 15-7 21l10 8v9H16v-9l10-8c-4-6-7-12-7-21C19 12 24 3 32 3z",
  mig31k: "M32 3c2.500 4 4 9 4.500 15l3 4 18 17v7l-15-3-1 5 8 7v5l-12-2h-11l-12 2v-5l8-7-1-5-15 3v-7l18-17 3-4C28 12 29.500 7 32 3z",
  plane: "M32 4c3.500 0 5 5 5 10v9l23 13v6l-23-5v12l8 6v5l-13-3-13 3v-5l8-6V37L4 42v-6l23-13v-9c0-5 1.500-10 5-10z",
  heli: "M32 14c5 0 8 5 8 11s-2 9-5 11l-1 15h6v5H24v-5h6l-1-15c-3-2-5-5-5-11s3-11 8-11z"
};
const flat = (k, more = "") => `<path fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linejoin="round" d="${SHAPE[k]}"/><path class="half" d="${SHAPE[k]}"/>${more}`, SVG = Object.fromEntries(["uav", "recon", "missile", "ballistic", "kab", "mig31k"].map(k => [k, flat(k)]));
SVG.unknown = '<path fill="none" stroke="currentColor" stroke-width="8" stroke-linecap="round" stroke-linejoin="round" d="M21 23a11 11 0 1 1 16 9.500c-3.500 2-5 4-5 8"/><circle fill="currentColor" cx="32" cy="53" r="5"/>';
const svgOf = t => `<svg viewBox="0 0 64 64">${SVG[t] || SVG.unknown}</svg>`;
const TYPES = {
  uav: { n: "Dron uderzeniowy", s: "Shahed", c: "#f0323f" }, recon: { n: "Dron rozpoznawczy", s: "Zwiad", c: "#ff9ccb", i: 1 },
  missile: { n: "Pocisk manewrujący", s: "Pocisk", c: "#ff9f1a", i: 1 }, ballistic: { n: "Pocisk balistyczny", s: "Balistyczny", c: "#c02bea" },
  kab: { n: "Bomba szybująca KAB", s: "KAB", c: "#ffe14a", i: 1 }, mig31k: { n: "MiG-31K w powietrzu", s: "MiG-31K", c: "#8fe3ff", i: 1 },
  unknown: { n: "Nieznany obiekt", s: "Obiekt", c: "#cfd6e6", i: 1 }
};
const TM = t => TYPES[t] || TYPES.unknown;
const INK = m => m.i ? "#1b1147" : "#fff", CS = m => `--c:${m.c};--ic:${INK(m)}`;   // tło znacznika i kolor sylwetki
const themeSetting = () => store.get("theme", "auto"), sysDark = matchMedia("(prefers-color-scheme: dark)"), isDark = () => document.documentElement.dataset.theme === "dark";
const PAL = { land: "#2a1d66", ua: "#3a2a86", line: "#43358c", lineX: "#8171d8", obl: "#4a3a9b", pl: "#6a4dff", plLine: "#ffffff", acc: "#6a4dff", rad: "190,175,255", sub: "#ddd5ff", flow: "#ffffff", under: "rgba(20,11,58,.55)", woj: "#9a86ff", riv: "#8f9cff", lak: "#6f7dea", ring: ["#3df0b5", "#ffc23d", "#ff5b6e"], meta: "#1b1147" };
const PAL_L = { land: "#f2effc", ua: "#dfd8f8", line: "#c3b9e8", lineX: "#8f80d2", obl: "#c0b4ea", pl: "#b3a4ff", plLine: "#4a2be0", acc: "#5637f2", rad: "106,77,255", sub: "#4b3f85", flow: "#1b1147", under: "rgba(255,255,255,.8)", woj: "#8a75f0", riv: "#7f93ea", lak: "#93a5f0", ring: ["#00a578", "#e88a00", "#e0304c"], meta: "#ccc4ee" };
// na zdjęciach satelitarnych kreski i napisy są jasne w obu motywach
const pal = () => isDark() || mapStyle === "sat" ? PAL : PAL_L, P = pal;
const icon = (t, rot) => `<svg viewBox="0 0 64 64"${rot != null && SVG[t] && t !== "unknown" ? ` style="transform:rotate(${Math.round(rot)}deg)"` : ""}>${SVG[t] || SVG.unknown}</svg>`;
$("legend-rows").innerHTML = '<div><span class="act ok">✓</span>Aktywny, potwierdzony</div><div><span class="act un">?</span>Aktywny, niepewny</div><div><i class="zk l2"></i>Strefa zagrożona w Polsce</div><div><i class="zk l1"></i>Obiekt leci w stronę strefy</div>' + Object.entries(TYPES).map(([k, m]) => `<div><span class="bdg" style="${CS(m)}">${icon(k)}</span>${m.n}</div>`).join("");
setTimeout(() => { $("legend-rows").innerHTML += ["missile", "drone", "explosion", "debris"].map(k => `<div><span style="color:${INC[k].c}">${incIcon(k)}</span>W Polsce: ${INC[k].n.toLowerCase()}</div>`).join("") + `<div id="lg-mil" hidden><span class="bdg" style="--c:#4f9dff">${JET("tank")}</span>Samolot wojskowy (ADS-B)</div>` }, 0);

/* ---------- mapa ---------- */
let zooming = false, zanim = false;
// mapa rysowana jest z dużym zapasem poza ekranem, żeby przy przesuwaniu nie było pustych brzegów
const PADV = Math.min(innerWidth, innerHeight) < 600 ? .8 : .45, baseR = L.canvas({ padding: PADV });
const map = L.map("map", { renderer: baseR, zoomSnap: 0, scrollWheelZoom: false, inertiaDeceleration: 2200, easeLinearity: .16, bounceAtZoomLimits: false, minZoom: 4, maxZoom: 17, zoomControl: false, attributionControl: false, preferCanvas: true, maxBounds: [[8, -20], [72, 75]] });
L.control.zoom({ position: "bottomright" }).addTo(map);
L.control.scale({ imperial: false, position: "bottomright" }).addTo(map);
// styl mapy: radar (własna mapa, ulice dopiero po przybliżeniu), ulice albo zdjęcia satelitarne
const streetUrl = () => `https://{s}.basemaps.cartocdn.com/${isDark() ? "dark_all" : "light_all"}/{z}/{x}/{y}{r}.png`;
const OSM_ATTR = '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> © <a href="https://carto.com/attributions" target="_blank" rel="noopener">CARTO</a>';
const streets = L.tileLayer(streetUrl(), { subdomains: "abcd", maxZoom: 19, attribution: OSM_ATTR });
const sat = L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", { maxZoom: 19, maxNativeZoom: 18, attribution: "Zdjęcia: Esri, Maxar, Earthstar Geographics" });
const satLabels = L.tileLayer("https://{s}.basemaps.cartocdn.com/rastertiles/voyager_only_labels/{z}/{x}/{y}{r}.png", { subdomains: "abcd", maxZoom: 19, minZoom: 8, opacity: .9 });
const attrib = L.control.attribution({ prefix: false, position: "bottomleft" });
let mapStyle = store.get("mapStyle", "radar"), baseReady = false;
function updStreets() {
  if (!baseReady) return;
  const z = map.getZoom(), tiles = mapStyle === "sat" ? "sat" : (mapStyle === "ulice" || z >= 9.5) ? "streets" : null;
  const want = new Set(tiles === "sat" ? [sat, satLabels] : tiles === "streets" ? [streets] : []);
  for (const l of [streets, sat, satLabels]) { if (want.has(l) && !map.hasLayer(l)) { if (l === streets) l.setUrl(streetUrl()); l.addTo(map) } else if (!want.has(l) && map.hasLayer(l)) map.removeLayer(l) }
  if (want.size) attrib.addTo(map); else attrib.remove();
  // gdy pod spodem są kafelki, własne wypełnienia mapy robią się przezroczyste
  const fo = !tiles ? 1 : tiles === "sat" ? 0 : (z >= 9.5 ? 0 : .35);
  for (const [, l] of base.nei) l.setStyle({ fillOpacity: fo });
  if (base.pl.length) base.pl[0].setStyle({ fillOpacity: !tiles ? 1 : tiles === "sat" ? 0 : (z >= 9.5 ? .06 : .3) });
  const wOn = !tiles; if (base.wOn !== wOn) { base.wOn = wOn; for (const l of base.wat) l.setStyle(l instanceof L.Polygon ? { fillOpacity: wOn ? .55 : 0 } : { opacity: wOn ? .75 : 0 }) }
  map.getContainer().classList.toggle("map-sat", tiles === "sat");
}
map.on("zoomend", updStreets);
const svgR = L.svg({ padding: PADV });
// przy długim przeciąganiu dorysowujemy brzegi, zanim skończy się zapas
let ctr0 = null; map.on("moveend", () => ctr0 = null);
map.on("move", () => {
  if (zooming) return; const p = map._getMapPanePos(); if (!ctr0) { ctr0 = p.clone(); return }
  const s = map.getSize(); if (Math.abs(p.x - ctr0.x) > s.x * PADV * .55 || Math.abs(p.y - ctr0.y) > s.y * PADV * .55) { ctr0 = p.clone(); for (const l of [baseR, svgR, nightR]) if (l._map) l._update() }
});
// kółko myszy i gładzik: ciągłe przybliżanie w stronę kursora
{
  let goal = 0, on = false, at = null, raf = 0;
  const step = () => {
    const z = map.getZoom(), d = goal - z, end = Math.abs(d) < .004, nz = end ? goal : z + d * .2, half = map.getSize().divideBy(2);
    map._move(map.unproject(map.project(at.ll, nz).subtract(at.p.subtract(half)), nz), nz, { pinch: true, round: false });
    if (end) { on = false; map._moveEnd(true) } else raf = requestAnimationFrame(step)
  };
  map.getContainer().addEventListener("wheel", e => {
    e.preventDefault(); if (zanim) return; const p = map.mouseEventToContainerPoint(e), k = e.deltaMode === 1 ? 22 : e.deltaMode === 2 ? 300 : 1;
    if (!on) { map._stop(); goal = map.getZoom() } at = { p, ll: map.containerPointToLatLng(p) };
    goal = Math.max(map.getMinZoom(), Math.min(map.getMaxZoom(), goal - Math.max(-240, Math.min(240, e.deltaY * k)) * (e.ctrlKey ? .012 : .0045)));
    if (!on) { on = true; map._moveStart(true, false); raf = requestAnimationFrame(step) }
  }, { passive: false });
  map.on("mousedown", () => { if (on) { cancelAnimationFrame(raf); on = false; map._moveEnd(true) } })
}
// gdy ktoś przesuwa mapę albo przewija listę, odświeżanie danych czeka na koniec ruchu
let busyT = 0; const hold = () => busyT = performance.now() + 260, busy = () => zooming || performance.now() < busyT; map.on("move zoom", hold);
let laterT = 0, laterAt = 0;
function later() { if (laterT) return; laterAt = performance.now(); const go = () => { if (busy() && performance.now() - laterAt < 4000) { laterT = setTimeout(go, 150); return } laterT = 0; if (live.haveData && mode === "live") recompute() }; laterT = setTimeout(go, 150) }
const HOME = () => mobile() ? [[48.4, 14.1], [54.9, 30.8]] : [[45.4, 13.9], [55, 38.5]];
const cssPx = n => parseFloat(getComputedStyle(document.documentElement).getPropertyValue(n)) || 0;
const botPx = () => cssPx("--nav") + cssPx("--tl") + 8;   // telefon: dolny panel z osią czasu i menu
const homePad = () => ({ paddingTopLeft: [mobile() ? 0 : 14, (cssPx("--hud-b") || 100) + (mobile() ? 4 : -10)], paddingBottomRight: [mobile() ? 0 : cssPx("--panel") + 76, mobile() ? botPx() + 14 : 80] });
let userMoved = false; const cam = { id: null, hold: 0 };
// wysokość górnego paska: baner i dopasowanie mapy zaczynają się pod nim
function measureHud() {   // offset*, a nie getBoundingClientRect: animacja wejścia nie zaburza pomiaru
  const t = document.querySelector(".hud.top"), s = document.querySelector(".stats"); if (t) document.documentElement.style.setProperty("--hud-b", t.offsetTop + (s.parentElement === t ? Math.max(t.offsetHeight, s.offsetTop + s.offsetHeight) : t.offsetHeight) + "px")
}
const refit = () => { measureHud(); if (!userMoved && !cam.id) map.fitBounds(HOME(), { ...homePad(), animate: false }) };
measureHud(); new ResizeObserver(() => performance.now() < 5000 ? refit() : measureHud()).observe(document.querySelector(".hud.top")); map.on("resize", () => setTimeout(refit, 60));
map.fitBounds(HOME(), homePad());
map.getContainer().addEventListener("pointerdown", () => userMoved = true);
map.getContainer().addEventListener("wheel", () => userMoved = true, { passive: true });
$("b-home").onclick = () => { userMoved = false; map.flyToBounds(HOME(), { ...homePad(), duration: .9 }) };
const zcls = () => map.getContainer().classList.toggle("lowz", map.getZoom() < 6.25); map.on("zoomend", zcls); zcls();

const base = { nei: [], obl: [], pl: [], wat: [], woj: [] };
for (const [k, polys] of Object.entries(G)) { if (k === "PL") continue; base.nei.push([k, L.polygon(polys, { weight: 1, fillOpacity: 1, interactive: false }).addTo(map)]) }
for (const o of UA.oblasts) base.obl.push(L.polygon(o.g, { weight: .8, fill: false, interactive: false }).addTo(map));
if (G.PL) {
  const plFill = L.polygon(G.PL, { stroke: false, fillOpacity: 1, interactive: false }).addTo(map), X = window.MAPX || { woj: [], riv: [], lak: [] };
  for (const v of X.riv) base.wat.push(L.polyline(v[2], { color: "#8f9cff", opacity: .75, weight: v[1] <= 5 ? 2 : 1.1, smoothFactor: 1.2, interactive: false }).addTo(map));
  for (const k of X.lak) base.wat.push(L.polygon(k, { stroke: false, fillColor: "#6f7dea", fillOpacity: .55, interactive: false }).addTo(map));
  for (const w of X.woj) base.woj.push(L.polygon(w, { color: "#9a86ff", weight: 1.1, opacity: 1, fill: false, smoothFactor: 1.2, interactive: false }).addTo(map));
  base.pl = [plFill,
    L.polygon(G.PL, { color: "#ff3b4e", weight: 14, opacity: .06, fill: false, interactive: false }).addTo(map),
    L.polygon(G.PL, { color: "#ff3b4e", weight: 6, opacity: .16, fill: false, interactive: false }).addTo(map),
    L.polygon(G.PL, { weight: 2.6, opacity: 1, fill: false, interactive: false }).addTo(map)];
}
function styleBase() {
  const p = P();
  for (const [k, l] of base.nei) l.setStyle({ color: k === "UA" ? p.lineX : p.line, fillColor: k === "UA" ? p.ua : p.land });
  for (const l of base.obl) l.setStyle({ color: p.obl });
  for (const l of base.woj) l.setStyle({ color: p.woj });
  for (const l of base.wat) l.setStyle(l instanceof L.Polygon ? { fillColor: p.lak } : { color: p.riv });
  if (base.pl.length) { base.pl[0].setStyle({ fillColor: p.pl }); for (const n of [1, 2, 3]) base.pl[n].setStyle({ color: p.plLine }) }
  const meta = document.querySelector('meta[name="theme-color"]'); if (meta) meta.content = (isDark() ? PAL : PAL_L).meta;
}
styleBase(); baseReady = true; updStreets();
const label = (ll, html, cls) => L.marker(ll, { interactive: false, keyboard: false, icon: L.divIcon({ className: "", html: `<div class="${cls}">${html}</div>`, iconSize: null, iconAnchor: [3, 7] }) });
const baseLabels = [], countryLabels = [];
[["Polska", 52.72, 18.75, "country pl"], ["Ukraina", 49.0, 30.5, "country"], ["Białoruś", 53.5, 27.8, "country"], ["Litwa", 55.35, 24.0, "country"], ["Rosja", 54.95, 21.3, "country"], ["Słowacja", 48.75, 19.3, "country"], ["Czechy", 49.75, 15.3, "country"], ["Mołdawia", 47.2, 28.4, "country"]]
  .forEach(([t, a, b, c]) => countryLabels.push({ mk: label([a, b], t, c).addTo(map), t, big: c.includes("pl") }));
const CITIES = [["Warszawa", 52.23, 21.01, 1], ["Kraków", 50.06, 19.94, 1], ["Gdańsk", 54.35, 18.65, 1], ["Wrocław", 51.11, 17.03, 1], ["Poznań", 52.41, 16.93, 1], ["Łódź", 51.76, 19.46, 1],
  ["Lublin", 51.25, 22.57, 1], ["Rzeszów", 50.04, 22.0, 1], ["Białystok", 53.13, 23.16, 1], ["Olsztyn", 53.78, 20.49, 1], ["Kielce", 50.87, 20.63, 1], ["Szczecin", 53.43, 14.55, 1], ["Katowice", 50.26, 19.02, 1], ["Bydgoszcz", 53.12, 18.0, 1],
  ["Zamość", 50.72, 23.25], ["Chełm", 51.14, 23.47], ["Hrubieszów", 50.81, 23.89], ["Przemyśl", 49.78, 22.77], ["Biała Podlaska", 52.03, 23.12], ["Suwałki", 54.1, 22.93], ["Włodawa", 51.55, 23.55], ["Tomaszów Lub.", 50.45, 23.42], ["Radom", 51.4, 21.15], ["Siedlce", 52.17, 22.29], ["Toruń", 53.01, 18.6], ["Elbląg", 54.16, 19.4], ["Opole", 50.67, 17.93], ["Zielona Góra", 51.94, 15.51], ["Gorzów Wlkp.", 52.73, 15.24], ["Koszalin", 54.19, 16.17], ["Częstochowa", 50.81, 19.12], ["Tarnów", 50.01, 20.99], ["Krosno", 49.69, 21.77], ["Ełk", 53.83, 22.36], ["Łomża", 53.18, 22.08], ["Płock", 52.55, 19.7], ["Hajnówka", 52.74, 23.58], ["Terespol", 52.08, 23.62]];
const FOREIGN = [["Lwów", 49.84, 24.03, 1], ["Łuck", 50.75, 25.34], ["Kowel", 51.21, 24.71], ["Równe", 50.62, 26.25], ["Kijów", 50.45, 30.52, 1], ["Mińsk", 53.9, 27.57, 1], ["Brześć", 52.1, 23.69], ["Grodno", 53.68, 23.83], ["Kaliningrad", 54.71, 20.51], ["Wilno", 54.69, 25.28, 1], ["Odessa", 46.48, 30.72, 1], ["Charków", 49.99, 36.23, 1], ["Tarnopol", 49.55, 25.59], ["Użhorod", 48.62, 22.29], ["Żytomierz", 50.25, 28.66], ["Dniepr", 48.46, 35.04, 1], ["Donieck", 48.0, 37.8, 1], ["Zaporoże", 47.84, 35.14], ["Krzywy Róg", 47.91, 33.39], ["Mikołajów", 46.97, 31.99], ["Chersoń", 46.64, 32.62], ["Winnica", 49.23, 28.47], ["Połtawa", 49.59, 34.55], ["Sumy", 50.91, 34.8], ["Czernihów", 51.5, 31.29], ["Czerkasy", 49.44, 32.06], ["Kropywnycki", 48.51, 32.26], ["Chmielnicki", 49.42, 26.99], ["Iwano-Frankiwsk", 48.92, 24.71], ["Czerniowce", 48.29, 25.94], ["Krym", 45.3, 34.4, 1], ["Kiszyniów", 47.01, 28.86, 1], ["Praga", 50.08, 14.43, 1], ["Bratysława", 48.15, 17.11, 1], ["Koszyce", 48.72, 21.26], ["Homel", 52.43, 30.98]];
for (const c of [...CITIES, ...FOREIGN].sort((a, b) => (b[3] || 0) - (a[3] || 0))) baseLabels.push({ mk: label([c[1], c[2]], `<i></i>${c[0]}`, "city" + (c[3] ? " cap" : "")).addTo(map), t: c[0], minor: !c[3] });
baseLabels.push(...countryLabels);
function nearestPLCity(p) { let b = CITIES[0], m = 1e9; for (const c of CITIES) { const d = km(p, [c[1], c[2]]); if (d < m) { m = d; b = c } } return b[0] }

/* ---------- stan ---------- */
const live = { threats: new Map(), alerts: null, haveData: false };
let messages = [];
let mode = "live", histTime = 0;      // tryb: na żywo albo historia
let view = [], selected = null;
let thr = +store.get("thr", 100); $("i-thr").value = String(thr);
const RAION = new Map(UA.raions.map(r => [r.k, r])), OBL = new Map(UA.oblasts.map(o => [o.k, o]));
const OBL_BY_NAME = new Map(UA.oblasts.map(o => [o.n, o]));
const BORDER_OBL = ["Волинська область", "Львівська область", "Закарпатська область"];

/* ---------- radar ---------- */
map.createPane("radar"); map.getPane("radar").style.zIndex = 450; map.getPane("radar").style.pointerEvents = "none";
const CM = 140, cv = document.createElement("canvas"); cv.className = "leaflet-zoom-animated"; map.getPane("radar").appendChild(cv); const cx = cv.getContext("2d");
let dpr = 1;
function sizeCanvas() { const s = map.getSize(); dpr = Math.min(2, window.devicePixelRatio || 1); cv.width = (s.x + 2 * CM) * dpr; cv.height = (s.y + 2 * CM) * dpr; cv.style.width = s.x + 2 * CM + "px"; cv.style.height = s.y + 2 * CM + "px" }
sizeCanvas(); map.on("resize", sizeCanvas);
// w trakcie animacji przybliżenia płótno skaluje się razem z mapą, przy szczypaniu jest rysowane na bieżąco
map.on("zoomstart", () => zooming = true);
map.on("zoomanim", e => { zanim = true; const k = map.getZoomScale(e.zoom, map.getZoom()), half = map.getSize().divideBy(2).add([CM, CM]); L.DomUtil.setTransform(cv, half.multiplyBy(-k).add(map.project(map.getCenter(), e.zoom)).subtract(map._getNewPixelOrigin(e.center, e.zoom)), k) });
map.on("zoomend", () => { zooming = zanim = false; paint(performance.now()) });
map.on("move", () => { if (zooming && !zanim) paint(performance.now()) });
let lastFrame = 0;
// światło okrążające granicę Polski: miętowe, bursztynowe albo koralowe, zależnie od stanu
const RING = (() => { let best = []; const walk = x => { if (!Array.isArray(x)) return; if (Array.isArray(x[0]) && typeof x[0][0] === "number") { if (x.length > best.length) best = x } else x.forEach(walk) }; walk(G.PL || []); let s = 0; return best.map((p, i) => { if (i) s += km(best[i - 1], p); return [p[0], p[1], s] }) })();
function drawBorder(ts) {
  if (reduce || RING.length < 9 || map.getZoom() > 9 || mapStyle === "sat") return; const len = RING[RING.length - 1][2], l = +document.body.dataset.l || 0, col = P().ring[l], head = (ts / 1000 * len / [26, 16, 8][l]) % len, tail = len * .16;
  const P2 = []; for (let k = 0; k < 2; k++) for (const q of RING) { const dd = head + len - q[2] - k * len; if (dd >= 0 && dd <= tail) { const p = map.latLngToContainerPoint([q[0], q[1]]); P2.push([p.x, p.y, 1 - dd / tail]) } }
  // każda warstwa to jedna ciągła linia od coraz dalszego miejsca, więc blask rośnie płynnie i bez zgrubień
  cx.lineCap = cx.lineJoin = "round"; cx.strokeStyle = col;
  for (let b = 0; b < 6; b++) { const S = P2.filter(p => p[2] >= b / 6); if (S.length < 2) break; cx.beginPath(); cx.moveTo(S[0][0], S[0][1]); for (const p of S) cx.lineTo(p[0], p[1]); cx.globalAlpha = .1; cx.lineWidth = 11; cx.stroke(); cx.globalAlpha = .38; cx.lineWidth = 3.4; cx.stroke() }
  cx.globalAlpha = 1
}
function frame(ts) {
  requestAnimationFrame(frame);
  if (zanim || ts - lastFrame < 32 || document.hidden) return; paint(ts)
}
function paint(ts) {
  lastFrame = ts;
  L.DomUtil.setPosition(cv, map.containerPointToLayerPoint([-CM, -CM]));
  fastPositions(ts); if (document.body.classList.contains("v3on")) return;
  const s = map.getSize(); cx.setTransform(dpr, 0, 0, dpr, CM * dpr, CM * dpr); cx.clearRect(-CM, -CM, s.x + 2 * CM, s.y + 2 * CM);
  const hist = mode === "hist", PP = P();
  camTick(ts);
  drawBorder(ts); drawAllTracks(); drawRoute(ts); if (mode === "live") drawMil(PP);
  for (const t of view) {
    if (t.areaOnly || !shown(t)) continue; const col = TM(t.type).c, isSel = selected === t.id;
    const pts = (t.trail || []).map(q => map.latLngToContainerPoint([q.lat, q.lon]));
    if (mode === "live") for (const c of crumbs.get(t.id) || []) if (c[0] > (t.trailT || 0)) pts.push(map.latLngToContainerPoint([c[1], c[2]]));
    const here = map.latLngToContainerPoint(t.pos); pts.push(here);
    const ing = grouped.has(t.id); if (isSel) drawReach(t, here, col);
    if (pts.length > 1) {   // ślad: ciemna podkładka, kolor gęstniejący ku obiektowi, płynące światło
      cx.lineCap = "round"; cx.lineJoin = "round"; const line = () => { cx.beginPath(); cx.moveTo(pts[0].x, pts[0].y); for (let i = 1; i < pts.length; i++) cx.lineTo(pts[i].x, pts[i].y) };
      line(); cx.strokeStyle = PP.under; cx.lineWidth = isSel ? 8 : 5; cx.globalAlpha = ing ? .4 : 1; cx.stroke();
      const g = cx.createLinearGradient(pts[0].x, pts[0].y, here.x, here.y); g.addColorStop(0, col + "33"); g.addColorStop(1, col); if (Math.hypot(pts[0].x - here.x, pts[0].y - here.y) < 2) { g.addColorStop(0, col) }
      line(); cx.strokeStyle = isSel ? col : g; cx.lineWidth = isSel ? 4 : 2.6; cx.globalAlpha = ing ? .35 : .95; cx.stroke(); cx.globalAlpha = 1;
      if (!reduce && !ing) { let len = 0; for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
        if (len > 34) { let at = (ts / 1000 * 38 + (t.id.charCodeAt(t.id.length - 1) || 0) * 9) % len; for (let i = 1; i < pts.length; i++) { const q = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y); if (at <= q) { const f = q ? at / q : 0; cx.beginPath(); cx.arc(pts[i - 1].x + (pts[i].x - pts[i - 1].x) * f, pts[i - 1].y + (pts[i].y - pts[i - 1].y) * f, isSel ? 3.4 : 2.6, 0, 7); cx.fillStyle = "#fff"; cx.fill(); break } at -= q } } }
    }
    if (t.hdg != null && !t.advisory && !ing) {
      const len = t.speed ? t.speed / (isSel ? 2 : 6) : 25, ahead = map.latLngToContainerPoint(move(t.pos, t.hdg, len));
      cx.setLineDash([5, 7]); cx.lineDashOffset = reduce ? 0 : -ts / 60; cx.beginPath(); cx.moveTo(here.x, here.y); cx.lineTo(ahead.x, ahead.y); cx.strokeStyle = col; cx.globalAlpha = isSel ? 1 : .8; cx.lineWidth = isSel ? 2.6 : 1.8; cx.stroke(); cx.setLineDash([]); cx.lineDashOffset = 0; cx.globalAlpha = 1;
    }
  }
}
requestAnimationFrame(frame);
/* pełna trasa wybranego obiektu i animacja lotu */
let route = null, replay = null;
const obs = new Map();        // pozycje zaobserwowane od otwarcia strony: id -> [[t,lat,lon]]
let histIndex = new Map();    // z historii: id -> [[t,lat,lon]]
function recordObs(t) {
  if (!t || t.areaOnly || t.lat == null) return;
  const a = obs.get(t.id) || [], l = a[a.length - 1], tt = Date.parse(t.updatedAt) || Date.now();
  if (!l || km([l[1], l[2]], [t.lat, t.lon]) > .3) { a.push([tt, t.lat, t.lon]); if (a.length > 120) a.shift(); obs.set(t.id, a) }
}
let histMeta = new Map();
function buildHistIndex() {
  histIndex = new Map(); histMeta = new Map();
  for (const [t, rows] of hist.snaps) for (const r of rows) {
    if (r[6] & 1) continue; const a = histIndex.get(r[0]) || []; const l = a[a.length - 1]; if (!l || l[1] !== r[2] || l[2] !== r[3]) a.push([t, r[2], r[3]]); histIndex.set(r[0], a);
    const m = histMeta.get(r[0]) || { type: r[1], count: 0, first: t, loc: r[7] }; m.last = t; m.count = Math.max(m.count, r[5] || 0); if (r[7]) m.loc = r[7]; histMeta.set(r[0], m)
  }
  try { buildChains() } catch (e) { }
  renderFlights()
}
/* ---------- trasy: łączenie kolejnych zgłoszeń NEPTUN w jeden lot ----------
   NEPTUN przy każdym nowym zgłoszeniu z kanałów tworzy nowy znacznik. Zgłoszenie tego samego typu,
   które pojawia się blisko końca istniejącej trasy (w zasięgu prędkości obiektu) i w podobnym kierunku,
   uznajemy za ciąg dalszy tej trasy. */
const FAM = t => t === "recon" ? "uav" : t;
const VKM = { uav: 4, missile: 16, ballistic: 45, kab: 9, mig31k: 40, fpv: 3, unknown: 6 };   // km/min, górna granica
let chains = [], chainOf = new Map(), chainsAt = 0;
const KILL = /(мінус|збит|знищен|знешкоджен|уражен|приземлен|minus|zestrzel)/i;
function buildChains() {
  const tr = new Map(), now = Date.now();
  const add = (id, type, t, seen, lat, lon, f, loc) => {
    if (f & 1 || lat == null) return; let x = tr.get(id);
    if (!x) { x = { id, type, t0: t, seen, pts: [], loc }; tr.set(id, x) }
    if (t < x.t0) x.t0 = t; if (seen > x.seen) x.seen = seen; if (loc) x.loc = loc;
    const l = x.pts[x.pts.length - 1]; if (!l || l[1] !== lat || l[2] !== lon) x.pts.push([t, lat, lon])
  };
  for (const [t, rows] of hist.snaps) for (const r of rows) add(r[0], r[1], t, t, r[2], r[3], r[6], r[7]);
  for (const t of live.threats.values()) {
    if (t.areaOnly || t.lat == null || t.status === "resolved") continue;
    add(t.id, t.type, Math.min(now, Date.parse(t.updatedAt) || now), now, t.lat, t.lon, 0, t.locality || t.region);
    const x = tr.get(t.id); if (!x) continue; x.live = true;
    for (const q of t.trail || []) { const tt = Date.parse(q.t); if (isFinite(tt)) x.pts.push([tt, q.lat, q.lon]) }
  }
  for (const x of tr.values()) { x.pts.sort((a, b) => a[0] - b[0]); x.t1 = x.pts[x.pts.length - 1][0] }
  const list = [...tr.values()].sort((a, b) => a.t0 - b.t0), out = [];
  for (const B of list) {
    let best = null, bs = 1e9; const b0 = B.pts[0];
    for (const C of out) {
      if (FAM(C.type) !== FAM(B.type)) continue;
      const a1 = C.pts[C.pts.length - 1], gap = (b0[0] - a1[0]) / 60000;
      if (gap < 0.25 || gap > 15) continue;
      const d = km([a1[1], a1[2]], [b0[1], b0[2]]), allow = (VKM[FAM(B.type)] || 6) * (gap + 2) + 20;
      if (d > allow || d < 1) continue;
      let score = d / allow + gap / 30;
      if (C.pts.length >= 2) { const p = C.pts[C.pts.length - 2]; if (km([p[1], p[2]], [a1[1], a1[2]]) > 5) { const h1 = bearingOf([p[1], p[2]], [a1[1], a1[2]]), h2 = bearingOf([a1[1], a1[2]], [b0[1], b0[2]]); let df = Math.abs(h1 - h2) % 360; if (df > 180) df = 360 - df; if (df > 110) continue; score += df / 220 } }
      if (score < bs) { bs = score; best = C }
    }
    if (best) { best.ids.push(B.id); best.pts.push(...B.pts); best.tail = B; best.type = B.type; best.loc = B.loc || best.loc; best.seen = Math.max(best.seen, B.seen) }
    else out.push({ ids: [B.id], pts: [...B.pts], tail: B, t0: B.t0, type: B.type, loc: B.loc, seen: B.seen })
  }
  chainOf = new Map(); for (const C of out) { C.pts.sort((a, b) => a[0] - b[0]); for (const id of C.ids) chainOf.set(id, C) }
  for (const C of out) {
    C.t1 = C.pts[C.pts.length - 1][0];
    C.lost = mode === "live" && !C.tail.live && C.seen > now - 40 * 60000 && C.seen < now - 90000;
    C.killed = null;
    const loc = String(C.loc || ""); if (loc.length < 4) continue;
    const stem = loc.toLowerCase().slice(0, Math.max(4, loc.length - 2));
    for (const m of messages) { const mt = Date.parse(m.date); if (!(mt > C.t1 - 10 * 60000 && mt < C.t1 + 30 * 60000)) continue; const tx = String(m.text || "").toLowerCase(); if (tx.includes(stem) && KILL.test(tx)) { C.killed = { t: mt, text: m.pl || m.text, ch: m.channel }; break } }
  }
  chains = out; chainsAt = now;
}
const chainFor = id => chainOf.get(id);
let showOld = !!store.get("showOld", false), onlyPL = !!store.get("onlyPL", false);
const isDead = o => o.status === "stale" || !!o.state && ["old", "killed", "stale"].includes(o.state.k);
// ikona aktywności: zielone fale = potwierdzony i aktywny, żółty znak zapytania = aktywny, ale niepewny, szara pauza = brak nowych danych
const ACT = { conf: ["ok", '<svg viewBox="0 0 16 16"><path d="M3.6 8.400l2.900 2.900 5.900-6.300" fill="none" stroke="currentColor" stroke-width="2.600" stroke-linecap="round" stroke-linejoin="round"/></svg>', "aktywny, potwierdzony"], unc: ["un", "?", "aktywny, niepewny"], stale: ["no", '<svg viewBox="0 0 16 16"><path d="M5.500 4v8M10.500 4v8" stroke="currentColor" stroke-width="2.600" stroke-linecap="round"/></svg>', "nieaktywny, brak nowych danych"] };
const actOf = o => { const k = (o.state || {}).k; return ACT[k] || (k ? ACT.stale : ACT.unc) };
const actIcon = o => { const a = actOf(o); return `<span class="act ${a[0]}" title="${a[2]}">${a[1]}</span>` };
function objState(o) {
  const C = mode === "hist" ? null : chainFor(o.id);
  if (C && C.killed) return { k: "killed", n: "zestrzelony wg kanałów", c: "#16a36a" };
  if (C && C.tail && C.tail.id !== o.id) return { k: "old", n: "starsze zgłoszenie", c: "#7b8aa3" };
  if (o.status === "stale") return { k: "stale", n: "nieaktualny", c: "#7b8aa3" };
  if (o.lifecycle === "confirmed") return { k: "conf", n: "aktywny · potwierdzony", c: "#ff3b4e" };
  return { k: "unc", n: "aktywny · niepewny", c: "#ffb020" }
}
function flightList() {
  const out = [];
  const cand = chains.filter(C => C.pts.length >= 3).sort((x, y) => y.pts[y.pts.length - 1][0] - x.pts[x.pts.length - 1][0]).slice(0, 40);
  for (const C of cand) {
    const id = C.tail.id, all = C.pts;
    let len = 0, minD = 1e9; for (let i = 1; i < all.length; i++) len += km([all[i - 1][1], all[i - 1][2]], [all[i][1], all[i][2]]);
    const step = Math.max(1, Math.floor(all.length / 12));
    for (let i = 0; i < all.length; i += step) { const p = [all[i][1], all[i][2]], c = km(p, [51.9, 19.1]); minD = Math.min(minD, c > 900 ? c - 330 : distPL(p)) }
    const m = histMeta.get(id) || {};
    out.push({ id, pts: all, type: TYPES[C.type] ? C.type : "unknown", count: m.count, loc: C.loc, first: all[0][0], last: all[all.length - 1][0], len, minD, reports: C.ids.length, killed: C.killed, live: C.tail.live })
  }
  return out.sort((a, b) => b.last - a.last)
}
function renderFlights() {
  const fl = flightList(); $("fl-n").textContent = fl.length ? fl.length + " tras" : "—";
  if (!fl.length) { $("flights").innerHTML = `<span class="empty">${hist.snaps.length ? "Za mało pozycji, by narysować trasy. Trasy pojawią się, gdy obiekty będą w powietrzu dłużej niż kilka minut." : "Historia jest pusta. Serwer zapisuje pozycje co minutę od chwili wdrożenia; bez serwera historia zbiera się od otwarcia strony."}</span>`; return }
  $("flights").innerHTML = fl.slice(0, 30).map(f => { const m = TM(f.type); return `<div class="fl" style="${CS(m)}"><span class="ic">${icon(f.type)}</span><b>${m.n}${f.count > 1 ? " ×" + f.count : ""}${f.live ? ' <span class="tag pl">w powietrzu</span>' : f.killed ? ' <span class="tag ok">zestrzelony</span>' : ' <span class="tag adv">zakończony</span>'}</b><span>${hm(f.first)}–${hm(f.last)} · ${Math.round(f.len)} km trasy · ${f.reports} zgłoszeń · ${f.minD < 1 ? "nad Polską" : "min. " + Math.round(f.minD) + " km od RP"}${f.loc ? " · " + esc(translit(f.loc)) : ""}</span><button class="btn pri" data-id="${esc(f.id)}">▶</button></div>` }).join("")
}
$("flights").addEventListener("click", e => { const b = e.target.closest("button[data-id]"); if (!b) return; const f = flightList().find(x => x.id === b.dataset.id); if (!f) return; selected = null; renderDetail(); route = { id: f.id, type: f.type, pts: f.pts }; startReplay(); if (mobile()) setSheet("peek") });
let allTracks = !!store.get("allTracks", false); $("all-tracks").checked = allTracks;
$("all-tracks").onchange = e => { allTracks = e.target.checked; store.set("allTracks", allTracks) };
function drawAllTracks() {
  if (!allTracks || !chains.length) return;
  const [a] = trange();
  for (const C of chains) {
    const P = C.pts.filter(p => p[0] >= a); if (P.length < 2) continue; const col = TM(C.type).c;
    const Q = P.map(p => map.latLngToContainerPoint([p[1], p[2]]));
    cx.beginPath(); cx.moveTo(Q[0].x, Q[0].y); for (const q of Q) cx.lineTo(q.x, q.y); cx.strokeStyle = col; cx.globalAlpha = .42; cx.lineWidth = 1.6; cx.stroke();
    const e = Q[Q.length - 1], f = Q[Q.length - 2], ang = Math.atan2(e.y - f.y, e.x - f.x);
    cx.save(); cx.translate(e.x, e.y); cx.rotate(ang); cx.beginPath(); cx.moveTo(4, 0); cx.lineTo(-5, 4); cx.lineTo(-5, -4); cx.closePath(); cx.fillStyle = col; cx.globalAlpha = .75; cx.fill(); cx.restore(); cx.globalAlpha = 1
  }
}
const crumbs = new Map();   // ślad rysowany co sekundę z pozycji wyświetlanej: id -> [[t,lat,lon]]
const dispPos = new Map(), anim = new Map();
function mergedPts(t, since, withCrumbs) {
  const pts = [];
  if (withCrumbs) for (const p of crumbs.get(t.id) || []) if (p[0] >= since) pts.push(p);
  for (const q of t.trail || []) { const tt = Date.parse(q.t); pts.push([isFinite(tt) ? tt : 0, q.lat, q.lon]) }
  for (const p of histIndex.get(t.id) || []) if (p[0] >= since) pts.push(p);
  for (const p of obs.get(t.id) || []) if (p[0] >= since) pts.push(p);
  pts.sort((a, b) => a[0] - b[0]);
  const out = []; for (const p of pts) { const l = out[out.length - 1]; if (!l || km([l[1], l[2]], [p[1], p[2]]) > .3) out.push(p) }
  // ostatni punkt to bieżąca pozycja: nie dubluj go w trasie
  if (!withCrumbs && out.length && km([out[out.length - 1][1], out[out.length - 1][2]], [t.lat, t.lon]) < .3) out.pop();
  return out
}
function routeFor(id) {
  const C = chainFor(id); if (C && C.pts.length >= 2) return C.pts.slice();
  const pts = [];
  for (const p of histIndex.get(id) || []) pts.push(p);
  for (const p of obs.get(id) || []) pts.push(p);
  const lt = live.threats.get(id);
  if (lt && !lt.areaOnly) { for (const q of lt.trail || []) { const t = Date.parse(q.t); if (isFinite(t)) pts.push([t, q.lat, q.lon]) } pts.push([Date.parse(lt.updatedAt) || Date.now(), lt.lat, lt.lon]) }
  pts.sort((a, b) => a[0] - b[0]);
  const out = []; for (const p of pts) { const l = out[out.length - 1]; if (!l || km([l[1], l[2]], [p[1], p[2]]) > .3) out.push(p) }
  return out
}
function drawRoute(ts) {
  if (!route || route.pts.length < 2) return;
  const col = TM(route.type).c, P = route.pts.map(p => map.latLngToContainerPoint([p[1], p[2]]));
  cx.setLineDash([2, 5]); cx.beginPath(); cx.moveTo(P[0].x, P[0].y); for (const q of P) cx.lineTo(q.x, q.y); cx.strokeStyle = col; cx.globalAlpha = .5; cx.lineWidth = 1.5; cx.stroke(); cx.setLineDash([]); cx.globalAlpha = 1;
  cx.beginPath(); cx.arc(P[0].x, P[0].y, 4, 0, 7); cx.strokeStyle = col; cx.lineWidth = 2; cx.stroke();
  const PP = pal(); cx.fillStyle = PP.sub; cx.font = "600 11.5px 'Onest',sans-serif"; cx.fillText("start " + hm(route.pts[0][0]), P[0].x + 7, P[0].y - 6);
  if (!replay) return;
  const dur = replay.dur, p = Math.min(1, (ts - replay.start) / dur);
  if (ts - replay.start > dur + 1800) { replay = null; renderDetail(); return }
  // pozycja wzdłuż trasy proporcjonalnie do czasu lotu
  const t0 = route.pts[0][0], t1 = route.pts[route.pts.length - 1][0], tt = t0 + (t1 - t0) * p;
  let k = 1; while (k < route.pts.length - 1 && route.pts[k][0] < tt) k++;
  const a = route.pts[k - 1], b = route.pts[k], f = b[0] > a[0] ? Math.min(1, Math.max(0, (tt - a[0]) / (b[0] - a[0]))) : 1;
  const head = [a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f], H = map.latLngToContainerPoint(head);
  cx.beginPath(); cx.moveTo(P[0].x, P[0].y); for (let i = 1; i < k; i++) cx.lineTo(P[i].x, P[i].y); cx.lineTo(H.x, H.y);
  cx.strokeStyle = col; cx.lineWidth = 3.2; cx.shadowColor = col; cx.shadowBlur = 16; cx.lineCap = "round"; cx.lineJoin = "round"; cx.stroke(); cx.shadowBlur = 0;
  const ang = bearingOf([a[1], a[2]], [b[1], b[2]]) * R;
  cx.save(); cx.translate(H.x, H.y); cx.rotate(ang); cx.beginPath(); cx.moveTo(0, -11); cx.lineTo(7, 8); cx.lineTo(0, 4); cx.lineTo(-7, 8); cx.closePath();
  cx.fillStyle = col; cx.shadowColor = col; cx.shadowBlur = 20; cx.fill(); cx.restore(); cx.shadowBlur = 0;
  cx.beginPath(); cx.arc(H.x, H.y, 16 + 6 * Math.sin(ts / 120), 0, 7); cx.strokeStyle = col; cx.globalAlpha = .5; cx.lineWidth = 1.5; cx.stroke(); cx.globalAlpha = 1;
  const lbl = hm(tt); cx.font = "700 12px 'Onest',sans-serif"; const w = cx.measureText(lbl).width + 12;
  cx.fillStyle = "rgba(27,17,71,.92)"; cx.fillRect(H.x + 16, H.y - 26, w, 20); cx.strokeStyle = col; cx.lineWidth = 1; cx.strokeRect(H.x + 16, H.y - 26, w, 20);
  cx.fillStyle = "#fff"; cx.fillText(lbl, H.x + 22, H.y - 12)
}
function startReplay() {
  if (!route || route.pts.length < 2) return;
  replay = { start: performance.now(), dur: Math.min(14000, Math.max(5000, route.pts.length * 350)) };
  const b = L.latLngBounds(route.pts.map(p => [p[1], p[2]])); userMoved = true; map.flyToBounds(b, { padding: [60, 60], maxZoom: 8.5, duration: .8 });
  renderDetail()
}
let lastFast = 0;
function fastPositions(ts) {
  if (ts - lastFast < 60) return; lastFast = ts;
  if (mode === "hist") {
    const m = new Map(histThreatsAt(histTime).map(o => [o.id, o]));
    for (const o of view) { if (o.areaOnly) continue; const n = m.get(o.id); if (!n) continue; o.pos = [n.lat, n.lon]; if (n.heading != null) o.hdg = n.heading; const mk = markers.get(o.id); if (mk) mk.setLatLng(o.pos) }
  } else {
    const now = Date.now(), crumb = now - lastCrumb >= 1000; if (crumb) lastCrumb = now;
    for (const o of view) {
      if (o.areaOnly) continue; const t = live.threats.get(o.id); if (!t) continue;
      const target = deadReckon(t, now).pos, key = t.lat + "," + t.lon + "," + t.updatedAt;
      let a = anim.get(o.id);
      if (!a || a.key !== key) { const from = dispPos.get(o.id); a = { key, from: from && km(from, target) < 400 ? from : target, start: now }; anim.set(o.id, a) }
      // nowa pozycja z NEPTUN: przejście w ~3 s zamiast skoku; potem dalej wg prędkości
      const k = Math.min(1, (now - a.start) / 3000), e = k < 1 ? 1 - Math.pow(1 - k, 3) : 1;
      const pos = e < 1 ? [a.from[0] + (target[0] - a.from[0]) * e, a.from[1] + (target[1] - a.from[1]) * e] : target;
      dispPos.set(o.id, pos); o.pos = pos;
      const mk = markers.get(o.id); if (mk) mk.setLatLng(pos);
      if (crumb) { const c = crumbs.get(o.id) || []; const l = c[c.length - 1]; if (!l || km([l[1], l[2]], pos) > .12) { c.push([now, pos[0], pos[1]]); while (c.length > 900 || (c.length && c[0][0] < now - 90 * 60000)) c.shift(); crumbs.set(o.id, c) } }
    }
  }
}
let lastCrumb = 0;

/* ---------- zakończone: zniknęły z monitoringu lub zestrzelone wg kanałów (ostatnie 40 min) ---------- */
const lostLayer = L.layerGroup().addTo(map);
function renderLost() {
  lostLayer.clearLayers(); if (mode !== "live") { $("lost").innerHTML = ""; $("lost-n").textContent = "—"; return }
  const L2 = chains.filter(C => C.lost || (C.killed && !C.tail.live)).sort((a, b) => b.seen - a.seen).slice(0, 30);
  $("lost-n").textContent = L2.length ? L2.length + " w 40 min" : "brak";
  $("lost").innerHTML = L2.length ? L2.map(C => { const m = TM(C.type), k = !!C.killed, last = C.pts[C.pts.length - 1];
    return `<button class="it lostit" data-ll="${last[1]},${last[2]}" style="--c:${k ? "#16a36a" : "#7b8aa3"}"><span class="ic">${icon(C.type)}</span><span class="t">${m.n}<span class="tag ${k ? "ok" : "adv"}">${k ? "zestrzelony" : "zniknął"}</span></span><span class="d">${hm(C.seen)}</span><span class="s">${esc(translit(C.loc || ""))} · trasa z ${C.ids.length} zgłoszeń${k ? " · wg " + esc(C.killed.ch) : ""}</span></button>` }).join("") : '<span class="empty">Brak obiektów, które zniknęły w ostatnich 40 minutach.</span>';
  if (showOld) for (const C of L2) {
    const last = C.pts[C.pts.length - 1], k = !!C.killed, col = k ? "#16a36a" : "#8a96ab";
    if (C.pts.length > 1) L.polyline(C.pts.map(p => [p[1], p[2]]), { color: TM(C.type).c, weight: 1.6, opacity: .35, dashArray: "3 5", interactive: false }).addTo(lostLayer);
    L.marker([last[1], last[2]], { keyboard: false, zIndexOffset: -100, icon: L.divIcon({ className: "", html: `<div class="xmk" style="--c:${col}">${k ? "✓" : "✕"}</div>`, iconSize: [20, 20], iconAnchor: [10, 10] }) })
      .bindTooltip(`<b>${TM(C.type).n}: ${k ? "zestrzelony wg kanałów monitoringu" : "zniknął z monitoringu"}</b><br>Ostatnio ${hm(C.seen)} · ${esc(translit(C.loc || ""))}${k ? `<br><span style="color:var(--muted)">${esc(String(C.killed.text).slice(0, 140))}</span>` : '<br><span style="color:var(--muted)">Mógł zostać zestrzelony, rozbić się albo kanały przestały go śledzić.</span>'}`, { className: "tip" }).addTo(lostLayer);
  }
}
$("lost").addEventListener("click", e => { const b = e.target.closest("[data-ll]"); if (b) { userMoved = true; map.flyTo(b.dataset.ll.split(",").map(Number), Math.max(map.getZoom(), 7.5), { duration: .8 }) } });

/* ---------- budowa widoku ---------- */
const MAXV = { uav: 260, recon: 220, missile: 1000, ballistic: 3000, kab: 600, mig31k: 3000, unknown: 400, fpv: 160 };
const estCache = new Map();
// prędkość i kurs z dwóch ostatnich prawdziwych pozycji (obserwacje, historia, trasa NEPTUN); bez śladu rysowanego co sekundę
function estimateVel(t) {
  const key = t.id + "|" + t.lat + "|" + t.lon + "|" + t.updatedAt + "|" + chainsAt; const c = estCache.get(t.id); if (c && c.key === key) return c.v;
  const C = chainFor(t.id);
  if (C && C.tail.id === t.id && C.pts.length >= 2) {
    const b = C.pts[C.pts.length - 1]; let a = null;
    for (let i = C.pts.length - 2; i >= 0; i--) { const p = C.pts[i]; if (b[0] - p[0] >= 60000 && km([p[1], p[2]], [b[1], b[2]]) > 3) { a = p; break } }
    if (a) { const sp = km([a[1], a[2]], [b[1], b[2]]) / ((b[0] - a[0]) / 3600e3); if (sp >= 50 && sp <= (VKM[FAM(t.type)] || 6) * 60) { const v = { speedKmh: sp, bearingDeg: bearingOf([a[1], a[2]], [b[1], b[2]]), est: true }; estCache.set(t.id, { key, v }); return v } }
  }
  const t1 = Date.parse(t.confirmedAt || t.updatedAt) || Date.now();
  const pts = mergedPts(t, t1 - 40 * 60000).filter(p => p[0] && p[0] < t1 - 20000 && km([p[1], p[2]], [t.lat, t.lon]) > 1.5);
  let v = null; const prev = pts[pts.length - 1];
  if (prev) { const d = km([prev[1], prev[2]], [t.lat, t.lon]), h = (t1 - prev[0]) / 3600e3, sp = d / h;
    if (sp >= 50 && sp <= (MAXV[t.type] || 400)) v = { speedKmh: sp, bearingDeg: bearingOf([prev[1], prev[2]], [t.lat, t.lon]), est: true } }
  estCache.set(t.id, { key, v }); return v
}
function deadReckon(t, now) {
  const p = [t.lat, t.lon];
  if (mode === "hist" || t.areaOnly) return { pos: p, hdg: t.heading ?? null, speed: t.velocity && t.velocity.speedKmh || null };
  const vel = t.velocity && t.velocity.speedKmh ? t.velocity : t.advisory ? null : estimateVel(t);
  if (!vel) return { pos: p, hdg: t.heading ?? null, speed: null };
  // szacunek najwyżej 8 min do przodu (podana prędkość: 15 min), potem obiekt czeka na nową pozycję
  const t0 = Date.parse(t.confirmedAt || t.updatedAt); const h = Math.min(vel.est ? 8 : 15, Math.max(0, (now - t0) / 60000)) / 60;
  const b = vel.bearingDeg ?? t.heading; return { pos: b == null ? p : move(p, b, vel.speedKmh * h), hdg: b ?? null, speed: vel.speedKmh, est: !!vel.est }
}
/* ---------- odliczanie do dolotu ---------- */
const etaPrev = new Map();
// chwila dolotu do punktu, jeśli obiekt leci mniej więcej w jego stronę (do 25° odchylenia)
function etaTo(o, t) {
  if (mode !== "live" || o.advisory || o.hdg == null || !o.speed || o.speed < 50) return null;
  const d = km(o.pos, t); if (d < 2 || d > 800) return null;
  return Math.abs(((o.hdg - bearingOf(o.pos, t)) % 360 + 540) % 360 - 180) <= 25 ? Date.now() + d / o.speed * 3600e3 : null
}
function etaFor(o) {
  if (mode !== "live" || o.advisory || !o.speed || o.speed < 50) { etaPrev.delete(o.id); return {} }
  const now = Date.now(), r = {}, H = 3 * 3600e3;
  if (o.toPL && !o.inPL) r.pl = now + Math.max(0, o.dist || o.toPL) / o.speed * 3600e3;
  if (me) { const t = etaTo(o, [me.lat, me.lon]); if (t) r.me = t }
  const p = etaPrev.get(o.id) || {};   // wygładzanie: drobne zmiany nie szarpią licznikiem
  for (const k of ["pl", "me"]) { if (r[k] > now + H) delete r[k]; else if (r[k] && p[k] && Math.abs(r[k] - p[k]) < 25000) r[k] = p[k] }
  etaPrev.set(o.id, r); return r
}
const fmtEta = t => SNL.etaText(t - Date.now());
function tickEta() { const now = Date.now(); for (const el of document.querySelectorAll("[data-eta]")) { const t = +el.dataset.eta; if (!t) continue; const x = fmtEta(t); if (el.textContent !== x) el.textContent = x; el.classList.toggle("soon", t - now < 10 * 60e3) } }
setInterval(() => { if (!document.hidden) tickEta() }, 5000);
const etaMain = o => o.eta && (o.eta.me ? { t: o.eta.me, k: "me" } : o.eta.pl ? { t: o.eta.pl, k: "pl" } : null);
function sourceThreats() { return mode === "hist" ? histThreatsAt(histTime) : [...live.threats.values()] }
function recompute() {
  const now = mode === "hist" ? histTime : Date.now(); view = [];
  for (const t of sourceThreats()) {
    if (t.status === "resolved" || t.lat == null) continue; const d = deadReckon(t, now);
    const o = { ...t, pos: (mode === "live" && dispPos.get(t.id)) || d.pos, hdg: d.hdg, speed: d.speed, est: d.est, type: TYPES[t.type] ? t.type : "unknown" };
    if (!t.areaOnly) {
      const C = chainFor(t.id); o.chain = C; o.state = objState(o);
      if (mode === "live") {
        const base = C && C.tail.id === t.id ? C.pts.filter(p => p[0] > now - 120 * 60000) : [];
        const mp = base.concat((crumbs.get(t.id) || []).filter(p => !base.length || p[0] > base[base.length - 1][0])).sort((a, b) => a[0] - b[0]);
        const out = []; for (const p of mp) { const l = out[out.length - 1]; if (!l || km([l[1], l[2]], [p[1], p[2]]) > .2) out.push(p) }
        o.trail = out.slice(-200).map(p => ({ lat: p[1], lon: p[2] })); o.trailT = out.length ? out[out.length - 1][0] : 0
      } else if (C) { o.trail = C.pts.filter(p => p[0] <= now && p[0] > now - 120 * 60000).map(p => ({ lat: p[1], lon: p[2] })) }
    }
    if (!t.areaOnly) { o.dist = inPL(o.pos) ? 0 : distPL(o.pos); o.inPL = o.dist === 0; o.toPL = o.advisory ? null : towardPL(o.pos, o.hdg); o.eta = etaFor(o) } else o.dist = null;
    view.push(o)
  }
  view.sort((a, b) => (a.dist ?? 1e9) - (b.dist ?? 1e9));
  if (selected && !view.some(o => o.id === selected)) select(null, true);
  renderMarkers(); renderStats(); if (!scrub) { renderList(); renderDetail() } evalLevel();
}
const fmtAgo = iso => { const s = ((mode === "hist" ? histTime : Date.now()) - Date.parse(iso)) / 1000; if (!isFinite(s)) return ""; if (s < 60) return "przed chwilą"; if (s < 3600) return Math.round(s / 60) + " min temu"; return Math.round(s / 3600) + " godz. temu" };
const OBL_PL = { "Вінницька": "winnicki", "Волинська": "wołyński", "Дніпропетровська": "dniepropetrowski", "Донецька": "doniecki", "Житомирська": "żytomierski", "Закарпатська": "zakarpacki", "Запорізька": "zaporoski", "Івано-Франківська": "iwanofrankiwski", "Київська": "kijowski", "Кіровоградська": "kirowohradzki", "Луганська": "ługański", "Львівська": "lwowski", "Миколаївська": "mikołajowski", "Одеська": "odeski", "Полтавська": "połtawski", "Рівненська": "rówieński", "Сумська": "sumski", "Тернопільська": "tarnopolski", "Харківська": "charkowski", "Херсонська": "chersoński", "Хмельницька": "chmielnicki", "Черкаська": "czerkaski", "Чернівецька": "czerniowiecki", "Чернігівська": "czernihowski" };
const CITY_PL = { "Київ": "Kijów", "м. Київ": "Kijów", "Харків": "Charków", "Одеса": "Odessa", "Львів": "Lwów", "Дніпро": "Dniepr", "Запоріжжя": "Zaporoże", "Миколаїв": "Mikołajów", "Херсон": "Chersoń", "Чернігів": "Czernihów", "Суми": "Sumy", "Полтава": "Połtawa", "Житомир": "Żytomierz", "Рівне": "Równe", "Луцьк": "Łuck", "Тернопіль": "Tarnopol", "Хмельницький": "Chmielnicki", "Вінниця": "Winnica", "Черкаси": "Czerkasy", "Кропивницький": "Kropywnycki", "Чернівці": "Czerniowce", "Ужгород": "Użhorod", "Івано-Франківськ": "Iwano-Frankiwsk", "Ковель": "Kowel", "Біла Церква": "Biała Cerkiew", "Кременчук": "Krzemieńczuk", "Кривий Ріг": "Krzywy Róg", "Автономна Республіка Крим": "Krym", "Севастополь": "Sewastopol" };
const TL = { а: "a", б: "b", в: "w", г: "h", ґ: "g", д: "d", е: "e", є: "je", ж: "ż", з: "z", и: "y", і: "i", ї: "ji", й: "j", к: "k", л: "ł", м: "m", н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f", х: "ch", ц: "c", ч: "cz", ш: "sz", щ: "szcz", ю: "ju", я: "ja", ы: "y", э: "e", ё: "jo", ъ: "", "'": "", "’": "" };
const SOFT = { н: "ń", с: "ś", ц: "ć", з: "ź", л: "l", т: "t", д: "d" };
function translit(w) {
  if (!w || !/[а-яіїєґё]/i.test(w)) return w || "";
  if (CITY_PL[w]) return CITY_PL[w];
  let out = "";
  for (let i = 0; i < w.length; i++) {
    const ch = w[i], lo = ch.toLowerCase(), up = ch !== lo, nx = (w[i + 1] || "").toLowerCase(), pv = (w[i - 1] || "").toLowerCase();
    let r;
    if (lo === "ь") continue;
    if (nx === "ь" && SOFT[lo]) r = SOFT[lo];
    else if (lo === "л" && /[іїєюя]/.test(nx)) r = "l";
    else if (/[єюя]/.test(lo) && pv && /[бвгґджзклмнпрстфхцчшщ]/.test(pv)) r = { є: "ie", ю: "iu", я: "ia" }[lo];
    else r = TL[lo] ?? ch;
    out += up && r ? r[0].toUpperCase() + r.slice(1) : r;
  }
  return out
}
function plRegion(r) { if (!r) return ""; const m = r.match(/^(.+?) область$/); if (m) return OBL_PL[m[1]] ? "obw. " + OBL_PL[m[1]] : translit(r); return CITY_PL[r] || translit(r) }
// rejon: „Бахмутський район” → „rejon bachmucki”
function plRaion(n) { if (!n) return ""; const m = String(n).match(/^(.+?)(ський|цький|зький|ський)? район$/); if (!m) return translit(n); let a = translit(m[1]).toLowerCase(); const suf = m[2] === "цький" ? "cki" : m[2] === "зький" ? "zki" : "ski"; a = a.replace(/(ś|s)$/, ""); return "rejon " + a + (m[2] ? suf : "") }
function plExplain(o) {
  const m = TM(o.type), cnt = o.count > 1 ? ` (grupa ${o.count})` : "";
  if (o.areaOnly) return `${m.n}${cnt}: źródła podały tylko obwód (${plRegion(o.region)}).`;
  return `${m.n}${cnt}${place(o) ? " – " + place(o) : ""}.${o.sourceCount ? " Potwierdzeń: " + o.sourceCount + "." : ""}${o.advisory ? " Obserwacja, bez alarmu." : ""}${o.est ? " Ruch szacowany z ostatnich pozycji." : ""}`
}
const plLoc = o => o.locality && o.locality !== o.region ? translit(o.locality) : "";
const place = o => [plLoc(o), plRegion(o.region)].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(", ") || translit(o.locality || "");

/* ---------- znaczniki ---------- */
const markers = new Map(); const tkLayer = L.layerGroup().addTo(map);
const alertLayer = L.layerGroup().addTo(map), areaLayer = L.layerGroup().addTo(map), selLayer = L.layerGroup().addTo(map);
function tipHTML(o) {
  const m = TM(o.type);
  return `<b style="color:${m.c}">${m.n}${o.count > 1 ? " ×" + o.count : ""}</b><br>${esc(place(o))}` + (o.areaOnly ? `<br><span style="color:#ffb020">Brak dokładnej pozycji: podano tylko obwód.</span>` :
    `<br>${o.inPL ? '<b style="color:#ff3b4e">NAD POLSKĄ</b>' : "Do granicy RP: <b>" + Math.round(o.dist) + " km</b>"}${o.toPL ? '<br><b style="color:#ff3b4e">Kurs w stronę Polski</b>' : ""}`) + (o.state ? `<br>Stan: <b style="color:${o.state.c}">${o.state.n}</b>` : "") + (o.chain && o.chain.ids.length > 1 ? `<br><span style="color:var(--muted)">Trasa z ${o.chain.ids.length} zgłoszeń</span>` : "") + `<br><span style="color:#93a3bf">Kliknij, aby zobaczyć szczegóły</span>`
}
// znacznik zostaje w DOM; zmieniamy tylko klasy, kolor, kurs (z płynnym obrotem) i podpis
function patchMarker(mk, o, cls, m, h, lbl) {
  const root = mk.getElement(), el = root && root.firstElementChild; if (!el) return;
  const keep = el.classList.contains("new") ? " new" : ""; if (el.className !== cls + keep) el.className = cls + keep;
  if (o.hdg != null) { const prev = mk._rot ?? h, d = ((h - prev) % 360 + 540) % 360 - 180; mk._rot = prev + d }
  el.style.setProperty("--c", m.c); el.style.setProperty("--ic", INK(m)); el.style.setProperty("--r", (mk._rot ?? 0) + "deg");
  if (mk._t !== o.type) { el.querySelector(".plate svg").innerHTML = SVG[o.type] || SVG.unknown; mk._t = o.type }
  const c = o.count > 1 ? String(o.count) : ""; if (mk._c !== c) { const n = el.querySelector(".cnt"); n.textContent = c; n.hidden = !c; mk._c = c }
  const ac = actOf(o); if (mk._a !== ac) { const n = el.querySelector(".act"); n.className = "act " + ac[0]; n.innerHTML = ac[1]; mk._a = ac }
  if (mk._l !== lbl) { el.querySelector("em").textContent = lbl; mk._l = lbl }
  const e = etaMain(o), ek = e ? e.k + e.t : "";
  if (mk._e !== ek) { const b = el.querySelector(".eta"), i = b.firstElementChild; b.hidden = !e; b.classList.toggle("me", !!e && e.k === "me"); i.dataset.eta = e ? e.t : ""; if (e) i.textContent = fmtEta(e.t); mk._e = ek }
}
/* ---------- filtr typów: ukrywa resztę na mapie, liście i skali; obiekty groźne dla Polski widać zawsze ---------- */
let flt = null, sortBy = store.get("sort", "near");
const FGROUP = { uav: "uav", recon: "uav", missile: "mis", ballistic: "bal", kab: "kab" };
const isHot = o => !o.areaOnly && !o.advisory && (o.inPL || o.dist < thr || o.toPL);
const forPL = o => isHot(o) || o.inPL || o.dist != null && o.dist < 400;
const shown = o => o.id === selected || (showOld || !isDead(o)) && (!onlyPL || forPL(o)) && (!flt || FGROUP[o.type] === flt || isHot(o));
const FLT_N = { uav: "drony", mis: "pociski manewrujące", bal: "pociski balistyczne", kab: "bomby KAB" };
function setFilter(k) {
  flt = flt === k ? null : k;
  for (const b of document.querySelectorAll("[data-flt]")) b.setAttribute("aria-pressed", b.dataset.flt === flt);
  $("flt-x").hidden = !flt; if (flt) $("flt-x").textContent = `Tylko ${FLT_N[flt]} ✕`;
  renderMarkers(); renderList()
}
for (const b of document.querySelectorAll("[data-flt]")) b.onclick = () => setFilter(b.dataset.flt);
$("flt-x").onclick = () => setFilter(flt);
const syncSort = () => { for (const b of $("sort").children) b.setAttribute("aria-pressed", b.dataset.s === sortBy) }; syncSort();
$("sort").onclick = e => { const b = e.target.closest("button"); if (!b) return; sortBy = b.dataset.s; store.set("sort", sortBy); syncSort(); renderList() };

/* ---------- podmiana tylko tego, co się zmieniło: lista nie miga i nie skacze przy przewijaniu ---------- */
const noEta = s => s.replace(/(data-eta="\d+"[^>]*>)[^<]*/g, "$1");
function setHTML(el, html) { const k = noEta(html); if (el._k === k) return false; el._k = k; el.innerHTML = html; return true }
function patchRows(el, rows, empty) {   // rows: [[klucz, html jednego elementu]]
  const M = el._m || (el._m = new Map()); if (!rows.length) { M.clear(); setHTML(el, empty); return }
  if (!M.size) { el.textContent = ""; } el._k = null; const seen = new Set(); let at = el.firstChild;
  for (const [k, html] of rows) {
    seen.add(k); const h = noEta(html); let x = M.get(k);
    if (!x || x.h !== h) { const t = document.createElement("template"); t.innerHTML = html.trim(); const n = t.content.firstElementChild; if (x) { x.n.className = n.className; x.n.style.cssText = n.style.cssText; x.n.innerHTML = n.innerHTML; x.h = h } else M.set(k, x = { n, h }) }
    if (x.n === at) at = at.nextSibling; else el.insertBefore(x.n, at)
  }
  for (const [k, x] of M) if (!seen.has(k)) { x.n.remove(); M.delete(k) }
}

/* ---------- dokąd może dolecieć: wycinek ±25° od kursu ---------- */
const reachMin = o => o.speed > 400 ? [5, 10, 20] : [15, 30, 60];
const canReach = o => !o.areaOnly && !o.advisory && o.hdg != null && o.speed >= 50;
function reachCities(o) {
  const mx = reachMin(o)[2]; return [...CITIES, ...FOREIGN].filter(c => c[0] !== "Krym").map(c => { const t = [c[1], c[2]], d = km(o.pos, t); return { n: c[0], m: d / o.speed * 60, a: Math.abs(((bearingOf(o.pos, t) - o.hdg) % 360 + 540) % 360 - 180) } }).filter(x => x.a <= 25 && x.m <= mx && x.m >= 1).sort((a, b) => a.m - b.m).slice(0, 5)
}
function drawReach(o, here, col) {
  if (!canReach(o)) return; const T = reachMin(o), used = [[here.x - 34, here.y - 26, here.x + 34, here.y + 26], ...taken];
  T.slice().reverse().forEach((m, i) => {
    const d = o.speed * m / 60, P = []; for (let a = -25; a <= 25; a += 5) P.push(map.latLngToContainerPoint(move(o.pos, o.hdg + a, d)));
    cx.beginPath(); cx.moveTo(here.x, here.y); for (const p of P) cx.lineTo(p.x, p.y); cx.closePath(); cx.fillStyle = col; cx.globalAlpha = .13; cx.fill();
    cx.beginPath(); P.forEach((p, k) => k ? cx.lineTo(p.x, p.y) : cx.moveTo(p.x, p.y)); cx.strokeStyle = pal().flow; cx.globalAlpha = .75; cx.lineWidth = 1.5; cx.stroke(); cx.globalAlpha = 1;
    const e = P[P.length - 1], w = `do ${m} min`; cx.font = "700 12px 'Onest',sans-serif"; const tw = cx.measureText(w).width, q = [e.x - tw / 2 - 10, e.y - 13, e.x + tw / 2 + 10, e.y + 13]; if (used.some(u => q[0] < u[2] && q[2] > u[0] && q[1] < u[3] && q[3] > u[1])) return; used.push(q); cx.fillStyle = "#1b1147"; cx.beginPath(); cx.roundRect ? cx.roundRect(e.x - tw / 2 - 7, e.y - 10, tw + 14, 20, 10) : cx.rect(e.x - tw / 2 - 7, e.y - 10, tw + 14, 20); cx.fill(); cx.fillStyle = "#fff"; cx.fillText(w, e.x - tw / 2, e.y + 4)
  })
}

/* ---------- czytelność: grupowanie nakładających się obiektów i podpisy bez kolizji ---------- */
const grpLayer = L.layerGroup().addTo(map), grpMk = new Map(); let grouped = new Set(), groups = [], taken = [];
function burst(ll, t) {
  const b = L.marker(ll, { interactive: false, keyboard: false, icon: L.divIcon({ className: "", html: `<div class="burst" style="--c:${TM(t).c}"><i></i><i></i></div>`, iconSize: [46, 46], iconAnchor: [23, 23] }) }).addTo(map);
  setTimeout(() => map.removeLayer(b), 1300)
}
const obiektow = n => n === 1 ? "obiekt" : n % 10 > 1 && n % 10 < 5 && (n % 100 < 12 || n % 100 > 14) ? "obiekty" : "obiektów";
// wolna od paneli część mapy, w pikselach kontenera
function freeRect() { const s = map.getSize(), m = mobile(); return { x0: 8, y0: m ? cssPx("--hud-b") : 8, x1: s.x - (m ? 8 : cssPx("--panel") + 8), y1: s.y - (m ? botPx() : cssPx("--bottom")) } }
function layoutMap() {
  if (zooming) return;
  const z = map.getZoom(), low = z < 6.25, d = low ? 32 : 38, items = [];
  for (const o of view) { if (o.areaOnly || !markers.has(o.id) || !shown(o)) continue; const p = map.latLngToContainerPoint(o.pos); items.push({ o, x: p.x, y: p.y, hot: isHot(o) }) }
  // 1. grupy: przy oddaleniu to, co się nakłada, staje się jednym znacznikiem z liczbą
  const gs = [], solo = [], own = m => m.o.id === selected || m.o.id === cam.id;
  if (z >= 9) { const used = new Set(); for (const a of items) { if (used.has(a)) continue; const g = [a]; used.add(a); for (const b of items) if (!used.has(b) && Math.hypot(a.x - b.x, a.y - b.y) < 30) { used.add(b); g.push(b) } g.length > 1 ? gs.push(g) : solo.push(a) } }
  else {
    // łączymy tak długo, aż żadne dwa znaczniki (z uwzględnieniem szerokości grupy) nie zachodzą na siebie
    const box = u => { u.x = u.m.reduce((s, m) => s + m.x, 0) / u.m.length; u.y = u.m.reduce((s, m) => s + m.y, 0) / u.m.length; u.w = u.m.length > 1 ? Math.min(3, new Set(u.m.map(m => m.o.type)).size) * 25 + 8 : d / 2; return u };
    let U = items.filter(m => !own(m)).sort((a, b) => a.o.id < b.o.id ? -1 : 1).map(m => box({ m: [m] })), again = true;
    while (again) { again = false; for (let p = 0; p < U.length; p++) for (let q = p + 1; q < U.length; q++) if (Math.abs(U[p].x - U[q].x) < U[p].w + U[q].w - 2 && Math.abs(U[p].y - U[q].y) < d - 2) { U[p].m.push(...U[q].m); box(U[p]); U.splice(q--, 1); again = true } }
    for (const u of U) u.m.length > 1 ? gs.push(u.m) : solo.push(u.m[0]); solo.push(...items.filter(own))
  }
  if (z >= 9) for (const g of gs.splice(0)) { g.forEach((m, i) => { m.dx = Math.round(Math.cos(i / g.length * 6.283) * (16 + g.length * 5)); m.dy = Math.round(Math.sin(i / g.length * 6.283) * (16 + g.length * 5)); m.x += m.dx; m.y += m.dy; solo.push(m) }) }
  grouped = new Set(); groups = []; const live2 = new Set(), rects = [];
  const hit = q => rects.some(p => q[0] < p[2] && q[2] > p[0] && q[1] < p[3] && q[3] > p[1]);
  for (const g of gs) {
    const by = {}; let n = 0; for (const m of g) { grouped.add(m.o.id); const k = Math.max(1, m.o.count || 1); by[m.o.type] = (by[m.o.type] || 0) + k; n += k }
    const x = g.reduce((s, m) => s + m.x, 0) / g.length, y = g.reduce((s, m) => s + m.y, 0) / g.length, hot = g.some(m => m.hot);
    const T = Object.entries(by).sort((p, q) => q[1] - p[1]), html = `<div class="grp${hot ? " hot" : ""}" style="${CS(TM(T[0][0]))}">${T.slice(0, 3).map(([t, k]) => `<span class="bdg" style="${CS(TM(t))}">${icon(t)}</span><b>${k}</b>`).join("")}</div>`;
    const key = g[0].o.id, ll = map.containerPointToLatLng([x, y]); live2.add(key); groups.push(g);
    let mk = grpMk.get(key);
    if (!mk) { mk = L.marker(ll, { keyboard: true, zIndexOffset: 500, title: `${n} ${obiektow(n)}, przybliż`, icon: L.divIcon({ className: "grpw", html, iconSize: [0, 0] }) }).on("click", () => openGroup(mk._ids)).addTo(grpLayer); mk._h = html; grpMk.set(key, mk) }
    else { mk.setLatLng(ll); if (mk._h !== html) { mk._h = html; const el = mk.getElement(); if (el) { el.innerHTML = html; el.title = `${n} ${obiektow(n)}, przybliż` } } }
    mk._ids = g.map(m => m.o.id); const w = T.slice(0, 3).length * 27 + 12; rects.push([x - w, y - 18, x + w, y + 18])
  }
  for (const [k, mk] of grpMk) if (!live2.has(k)) { grpLayer.removeLayer(mk); grpMk.delete(k) }
  const rd = low ? 15 : 19; for (const m of solo) rects.push([m.x - rd, m.y - rd, m.x + rd, m.y + rd]);
  const planes = []; if (milOn) for (const mk of milMk.values()) { const p = map.latLngToContainerPoint(mk.getLatLng()); planes.push([mk, p]); rects.push([p.x - 15, p.y - 15, p.x + 15, p.y + 15]) }
  // znaki stref i własne miejsca mają pierwszeństwo przed nazwami miast
  zoneLayer.eachLayer(l => { if (l.getLatLng) { const p = map.latLngToContainerPoint(l.getLatLng()); rects.push([p.x - 15, p.y - 15, p.x + 15, p.y + 15]) } });
  if (map.hasLayer(plcLayer)) plcLayer.eachLayer(l => { const p = map.latLngToContainerPoint(l.getLatLng()), e = l.getElement(); rects.push([p.x - 11, p.y - 11, p.x + (e && e.firstElementChild ? e.firstElementChild.offsetWidth : 60) + 4, p.y + 11]) });
  // 2. podpisy obiektów: najpierw wybrany i groźne; prawa strona, potem lewa, inaczej bez podpisu
  for (const m of items) { const el = markers.get(m.o.id).getElement()?.firstElementChild; m.el = el; if (!el) continue; const g = grouped.has(m.o.id); el.classList.toggle("ing", g); el.style.translate = m.dx || m.dy ? `${m.dx}px ${m.dy}px` : "" }
  solo.sort((a, b) => (b.o.id === selected) - (a.o.id === selected) || b.hot - a.hot || a.o.dist - b.o.dist);
  for (const m of solo) {
    if (!m.el) continue; const must = m.o.id === selected || m.hot, eta = must && !m.el.querySelector(".eta").hidden;
    if (low && !must) { m.el.classList.add("nolb"); continue }
    const w = Math.max((m.el.querySelector("em").textContent.length) * 7.6 + 24, eta ? 205 : 0), hh = eta ? 44 : 14, R1 = [m.x + rd, m.y - 14, m.x + rd + w, m.y + hh], L1 = [m.x - rd - w, m.y - 14, m.x - rd, m.y + hh];
    const X = map.getSize().x - (mobile() ? 0 : cssPx("--panel")), inR = R1[2] <= X, inL = L1[0] >= 0, okR = !hit(R1), okL = !hit(L1), left = okL && inL && !(okR && inR) || okL && !okR || m.o.id === selected && !inR && inL, right = okR && !left; m.el.classList.toggle("lbl", left); m.el.classList.toggle("nolb", !right && !left && m.o.id !== selected);
    if (right || left) rects.push(right ? R1 : L1)
  }
  for (const [mk, p] of planes) { const e = mk.getElement()?.querySelector("em"); if (!e) continue; const q = [p.x + 16, p.y - 13, p.x + 22 + e.textContent.length * 7.4 + 14, p.y + 13], ok = !low && !hit(q); e.classList.toggle("hid", !ok); if (ok) rects.push(q) }
  taken = rects.slice();   // podpisy zasięgu omijają obiekty i ich etykiety
  // 3. nazwy miast i państw ustępują obiektom i sobie nawzajem
  for (const b of baseLabels) {
    const el = b.mk.getElement()?.firstElementChild; if (!el) continue; const p = map.latLngToContainerPoint(b.mk.getLatLng());
    const q = [p.x - 4, p.y - 8, p.x + b.t.length * (b.big ? 14 : 7.2) + 10, p.y + (b.big ? 22 : 11)], ok = !(z < 6.75 && b.minor) && !hit(q); el.classList.toggle("hid", !ok); if (ok) rects.push(q)
  }
  // 4. ile obiektów jest poza widokiem i w którą stronę
  const F = freeRect(), out = items.filter(m => m.x < F.x0 || m.x > F.x1 || m.y < F.y0 || m.y > F.y1), off = $("offs"); off.hidden = !out.length || !!cam.id;
  if (out.length) { const cx0 = (F.x0 + F.x1) / 2, cy0 = (F.y0 + F.y1) / 2, ax = out.reduce((s, m) => s + m.x, 0) / out.length - cx0, ay = out.reduce((s, m) => s + m.y, 0) / out.length - cy0;
    $("offs-t").textContent = `${out.length} ${obiektow(out.length)} poza mapą`; off.querySelector("svg").style.transform = `rotate(${Math.round(Math.atan2(ay, ax) / R)}deg)` }
}
function fitIds(ids, extra) {
  const P = view.filter(o => ids.includes(o.id)).map(o => o.pos).concat(extra || []); if (!P.length) return; userMoved = true; const h = homePad();
  map.flyToBounds(L.latLngBounds(P), { paddingTopLeft: [h.paddingTopLeft[0] + 36, h.paddingTopLeft[1] + 36], paddingBottomRight: [h.paddingBottomRight[0] + 36, h.paddingBottomRight[1] + 36], maxZoom: 9.25, duration: .9 })
}
function openGroup(ids) { if (selected) select(null); if (mobile()) setSheet("peek"); fitIds(ids) }
$("offs").onclick = () => fitIds(view.filter(o => !o.areaOnly && shown(o)).map(o => o.id), G.PL && !mobile() ? [[49, 14.2], [54.8, 24.1]] : []);
map.on("zoomend moveend resize", () => setTimeout(layoutMap, 0)); setInterval(() => { if (!document.hidden && !busy()) layoutMap() }, 1000);

function renderMarkers() {
  const seen = new Set(); areaLayer.clearLayers();
  for (const o of view) {
    if (!shown(o)) continue; const m = TM(o.type);
    if (o.areaOnly) { const ob = OBL_BY_NAME.get(o.region); if (ob) L.polygon(ob.g, { renderer: svgR, className: "area-hatch", color: m.c, weight: 2, dashArray: "6 6", fillColor: m.c, fillOpacity: .1 }).bindTooltip(tipHTML(o), { className: "tip", sticky: true }).on("click", () => select(o.id)).addTo(areaLayer); continue }
    seen.add(o.id); const hot = !o.advisory && (o.inPL || o.dist < thr || o.toPL);
    const h = o.hdg ?? 0, lbl = `${hot || selected === o.id ? m.s + " · " : ""}${o.inPL ? "nad Polską" : Math.round(o.dist) + " km"}`;
    const sk = (o.state || {}).k;
    const cls = `tk tk-${o.type}${hot && sk !== "old" && sk !== "killed" ? " hot" : ""}${o.advisory ? " adv" : ""}${o.status === "stale" || sk === "old" ? " stale" : ""}${sk === "killed" ? " killed" : ""}${o.lifecycle === "uncertain" ? " unc" : ""}${o.hdg == null ? " nohdg" : ""}${selected === o.id ? " sel" : ""}${o.inPL ? " inpl" : ""}${!hot && selected !== o.id ? " far" : ""}`;
    let mk = markers.get(o.id);
    if (!mk) { mk = L.marker(o.pos, { keyboard: false, riseOnHover: true, icon: L.divIcon({ className: "tkw", html: `<div class="${cls} new"><i class="lock"></i><div class="cone"></div><div class="plate"><svg viewBox="0 0 64 64"></svg></div><span class="cnt"></span><span class="act"></span><em></em><b class="eta" hidden><i data-eta></i></b></div>`, iconSize: [46, 46], iconAnchor: [23, 23] }) }).bindTooltip("", { className: "tip", direction: "top", offset: [0, -18] }).on("click", () => openObj(o.id)).addTo(tkLayer); mk._rot = h; setTimeout(() => { const e = mk.getElement(); e && e.firstChild && e.firstChild.classList.remove("new") }, 1800); markers.set(o.id, mk) }
    else mk.setLatLng(o.pos);
    patchMarker(mk, o, cls, m, h, lbl);
    mk.setZIndexOffset(selected === o.id ? 2000 : hot ? 1000 : 0);
    mk.setTooltipContent(tipHTML(o))
  }
  for (const [id, mk] of markers) if (!seen.has(id)) {
    if (mode === "live" && !reduce && !grouped.has(id) && !view.some(o => o.id === id)) burst(mk.getLatLng(), mk._t);
    tkLayer.removeLayer(mk); markers.delete(id)
  }
  layoutMap();
  selLayer.clearLayers();
  const s = view.find(o => o.id === selected);
  if (s && !s.areaOnly && s.uncertaintyKm) L.circle(s.pos, { radius: s.uncertaintyKm * 1000, renderer: svgR, className: "unc", color: TM(s.type).c, weight: 1.2, dashArray: "4 5", fillColor: TM(s.type).c, fillOpacity: .07, interactive: false }).addTo(selLayer);
}
// stuknięcie w obiekt: szczegóły w panelu i od razu widok 3D
function openObj(id) { select(id); const o = view.find(x => x.id === id); if (o && !o.areaOnly && window.open3d) open3d(id) }
function select(id, silent) {
  if (cam.id && cam.id !== id) camStop(!id && silent ? "Obiekt zniknął z monitoringu." : "");
  selected = id; replay = null; if (id && typeof setTab === "function" && curTab !== "teraz") try { setTab("teraz", false) } catch (e) { }
  route = null; if (id) { const o = view.find(x => x.id === id); if (o && !o.areaOnly) { loadHistory(); route = { id, type: o.type, pts: routeFor(id) } } }
  if (!silent) {
    const o = view.find(x => x.id === id);
    if (o) { userMoved = true; if (o.areaOnly) { const ob = OBL_BY_NAME.get(o.region); if (ob) map.flyToBounds(L.polygon(ob.g).getBounds(), { duration: .8 }) } else { const s = map.getSize(), rc = canReach(o), z = mobile() && rc ? 6.25 : Math.max(map.getZoom(), 7.25), f = rc ? move(o.pos, o.hdg, o.speed * reachMin(o)[2] / 60 * .4) : o.pos, c = mobile() ? map.unproject(map.project(f, z).add([0, s.y / 2 - (cssPx("--hud-b") + s.y * .53) / 2]), z) : map.unproject(map.project(o.pos, z).add([cssPx("--panel") / 2, 0]), z); map.flyTo(c, z, { duration: .8 }) } }
    if (mobile() && id) { setSheet("half"); $("side-scroll").scrollTo({ top: 0, behavior: "smooth" }) }
    renderMarkers(); renderList();
  }
  renderDetail();
}
map.on("click", () => { if (selected) select(null) });

/* ---------- kamera: mapa jedzie za obiektem ---------- */
function camCenter(pos, z) {   // środek wolnej części mapy, nie całego ekranu
  const s = map.getSize(), x0 = 0, x1 = s.x - (mobile() ? 0 : cssPx("--panel") + 14), y0 = mobile() ? cssPx("--hud-b") : 0, y1 = Math.max(y0 + 80, $("cam").getBoundingClientRect().top || s.y);
  return map.unproject(map.project(pos, z).add([s.x / 2 - (x0 + x1) / 2, s.y / 2 - (y0 + y1) / 2]), z)
}
function camStart(id) {
  const o = view.find(x => x.id === id); if (!o || o.areaOnly) return;
  document.body.classList.add("camon"); $("cam").hidden = false; measureHud(); for (const el of [...$("alerts").children]) closeAlert(el); cam.id = id; userMoved = true;
  if (selected !== id) select(id, true); if (mobile()) setSheet("peek"); toggleLay(false);
  camHud(); const z = Math.max(map.getZoom(), 9); cam.hold = Date.now() + (reduce ? 0 : 1000);
  reduce ? map.setView(camCenter(o.pos, z), z, { animate: false }) : map.flyTo(camCenter(o.pos, z), z, { duration: .8 }); renderMarkers(); renderList()
}
function camStop(msg) { if (!cam.id) return; cam.id = null; $("cam").hidden = true; document.body.classList.remove("camon"); measureHud(); if (msg) toast(msg) }
function camHud() {
  const o = view.find(x => x.id === cam.id); if (!o) return; const E = o.eta || {}, C = o.chain;
  $("cam-ic").innerHTML = icon(o.type, o.hdg); $("cam").style.cssText = CS(TM(o.type)); $("cam-t").textContent = TM(o.type).n + (o.count > 1 ? " ×" + o.count : "");
  $("cam-v").textContent = o.speed ? Math.round(o.speed) + " km/h" : "—"; $("cam-h").textContent = o.hdg == null ? "—" : Math.round(o.hdg) + "° " + dirName(o.hdg);
  $("cam-d").textContent = o.inPL ? "nad RP" : (o.dist < 100 ? o.dist.toFixed(1).replace(".", ",") : Math.round(o.dist)) + " km"; $("cam-e").textContent = E.pl ? fmtEta(E.pl) : "inny kurs";
  $("cam-p").textContent = `${place(o)}. ${C && C.pts.length > 1 ? "Śledzony od " + hm(C.pts[0][0]) + ". " : ""}${o.est ? "Prędkość szacowana, pozycja" : "Pozycja"} przybliżona.`
}
let camT = 0;
function camTick(ts) {
  if (!cam.id) return; if (ts - camT > 500) { camT = ts; camHud() }
  if (Date.now() < cam.hold) return; const o = view.find(x => x.id === cam.id); if (!o) return;
  const z = map.getZoom(), d = map.project(camCenter(o.pos, z), z).subtract(map.project(map.getCenter(), z)).round(); if (d.x || d.y) map.panBy(d, { animate: false })
}
map.on("dragstart", () => camStop());
$("cam-x").onclick = () => { camStop(); if (mobile()) select(null) };
$("cam-next").onclick = () => { const L = view.filter(o => !o.areaOnly && !o.advisory && shown(o)); if (L.length < 2) return; const n = L[(L.findIndex(o => o.id === cam.id) + 1) % L.length]; cam.id = null; select(n.id, true); camStart(n.id) };

/* ---------- panel ---------- */
function renderList() {
  const V = view.filter(shown), pts = V.filter(o => !o.areaOnly), area = V.filter(o => o.areaOnly);
  if (sortBy === "new") pts.sort((a, b) => (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0));
  $("n-list").textContent = (live.haveData || mode === "hist") ? `${pts.length + area.length} ${obiektow(pts.length + area.length)}` : "—";
  if (!live.haveData && mode !== "hist") return;
  const rows = pts.slice(0, 25).map(o => {
    const m = TM(o.type), hot = !o.advisory && (o.inPL || o.dist < thr || o.toPL);
    return [o.id, `<button class="it${hot ? " hot" : ""}${selected === o.id ? " sel" : ""}" data-id="${esc(o.id)}" style="${CS(m)}"><span class="ic">${icon(o.type, o.hdg)}${actIcon(o)}</span>
      <span class="t">${m.n}${o.count > 1 ? " ×" + o.count : ""}${o.inPL ? '<span class="tag pl">nad RP</span>' : ""}${o.advisory ? '<span class="tag adv">obserwacja</span>' : ""}</span>
      <span class="d">${o.inPL ? "0" : Math.round(o.dist)} km${etaMain(o) ? `<small class="eta-l${etaMain(o).k === "me" ? " me" : ""}" title="${etaMain(o).k === "me" ? "Szacowany czas dolotu do Ciebie" : "Szacowany czas do granicy RP"}"><b data-eta="${etaMain(o).t}">${fmtEta(etaMain(o).t)}</b></small>` : ""}</span>
      <span class="s" title="${esc((o.state || {}).n || "")}">${esc(place(o))}${o.updatedAt ? ", " + fmtAgo(o.updatedAt) : ""}</span></button>`]
  });
  for (const o of area.slice(0, 8)) { const m = TM(o.type); rows.push([o.id, `<button class="it" data-id="${esc(o.id)}" style="${CS(m)}"><span class="ic">${icon(o.type)}</span><span class="t">${m.n}${o.count > 1 ? " ×" + o.count : ""}<span class="tag area">tylko obwód</span></span><span class="d">—</span><span class="s">${esc(plRegion(o.region))}${o.updatedAt ? " · " + fmtAgo(o.updatedAt) : ""}</span></button>`]) }
  patchRows($("list"), rows, `<span class="empty">${flt ? "Nie ma teraz obiektów tego typu." : "Brak aktywnych zagrożeń w powietrzu."}</span>`);
}
$("list").addEventListener("click", e => { const b = e.target.closest(".it"); if (b) openObj(b.dataset.id) });
function compass(h, c) {
  return `<svg class="compass" viewBox="0 0 56 56"><circle cx="28" cy="28" r="25" fill="rgba(0,0,0,.3)" stroke="rgba(120,170,255,.3)"/>${[0, 90, 180, 270].map((a, i) => `<text x="${28 + Math.sin(a * R) * 19}" y="${28 - Math.cos(a * R) * 19 + 3}" fill="#5f6f8c" font-size="8" font-family="Onest" text-anchor="middle">${"NESW"[i]}</text>`).join("")}${h == null ? "" : `<path d="M28 9 32 30 28 27 24 30Z" fill="${c}" transform="rotate(${h} 28 28)"/>`}<circle cx="28" cy="28" r="2.5" fill="#eaf1fb"/></svg>`
}
function renderDetail() {
  const o = view.find(x => x.id === selected); $("detail-sec").hidden = !o; if (!o) return;
  if (route && route.id === o.id && !replay && hist.snaps.length) route.pts = routeFor(o.id);
  const m = TM(o.type), conf = { low: 33, medium: 66, high: 100 }[o.confidenceLevel || o.displayConfidence] ?? null;
  const E = o.eta || {}, etaBox = (E.pl || E.me) ? `<div class="etabox">${E.pl ? `<div><span>Do granicy RP</span><b data-eta="${E.pl}">${fmtEta(E.pl)}</b></div>` : ""}${E.me ? `<div class="me"><span>Do Twojej lokalizacji</span><b data-eta="${E.me}">${fmtEta(E.me)}</b></div>` : ""}<p>Szacunek z aktualnego kursu i prędkości (${Math.round(o.speed)} km/h). Obiekty zmieniają kurs, traktuj to orientacyjnie.</p></div>` : "";
  const el = $("detail"); el.style.setProperty("--c", m.c); el.style.setProperty("--ic", INK(m));
  if (!setHTML(el, `<div class="dhead"><div class="big">${icon(o.type, o.hdg)}</div><div><h3>${m.n}${o.count > 1 ? " ×" + o.count : ""}</h3><p>${esc(place(o)) || "—"}</p></div><button class="x" id="d-close" aria-label="Zamknij szczegóły">×</button></div>
    ${o.inPL ? `<div class="chips"><span class="chip">Nad Polską, okolice m. ${esc(nearestPLCity(o.pos))}</span></div>` : o.toPL ? `<div class="chips"><span class="chip">Kurs w stronę Polski</span></div>` : ""}${etaBox}
    <div class="row" style="flex-wrap:nowrap;gap:12px">${compass(o.hdg, m.c)}<div class="kv" style="flex:1">
      <div><span>Do granicy</span><b>${o.areaOnly ? "—" : o.inPL ? "0 km" : Math.round(o.dist) + " km"}</b></div>
      <div><span>Kurs</span><b>${o.hdg == null ? "—" : Math.round(o.hdg) + "° " + dirName(o.hdg)}</b></div>
      <div><span>Prędkość${o.est ? " (szac.)" : ""}</span><b>${o.speed ? Math.round(o.speed) + " km/h" : "—"}</b></div>
      <div><span>Niepewność</span><b>${o.uncertaintyKm != null ? "±" + o.uncertaintyKm + " km" : "—"}</b></div>
      <div><span>Źródła</span><b>${o.sourceCount ?? "—"}</b></div>
      <div><span>Trasa</span><b>${o.chain ? o.chain.ids.length + " zgł." : "—"}</b></div></div></div>
    ${o.areaOnly ? "" : `<div class="row"><button class="btn pri" id="d-3d">Widok 3D</button><button class="btn" id="d-cam">Kamera za obiektem</button></div>`}
    ${o.state ? `<div class="chips"><span class="chip" style="border-color:${o.state.c};background:color-mix(in srgb,${o.state.c} 16%,transparent);color:var(--fg)">${actIcon(o)}${actOf(o)[2][0].toUpperCase() + actOf(o)[2].slice(1)}${o.updatedAt ? ", dane " + fmtAgo(o.updatedAt) : ""}</span></div>` : ""}
    ${o.chain && o.chain.killed ? `<p class="note">Kanał ${esc(o.chain.killed.ch)} (${hm(o.chain.killed.t)}): „${esc(String(o.chain.killed.text).slice(0, 160))}”</p>` : ""}
    ${conf != null ? `<div style="display:grid;gap:4px"><span class="note">Pewność danych: ${{ 33: "niska", 66: "średnia", 100: "wysoka" }[conf]}</span><div class="conf"><i style="width:${conf}%"></i></div></div>` : ""}
    ${canReach(o) ? (L => `<div class="reach"><b>Gdzie może dolecieć w ${reachMin(o)[2]} min</b>${L.length ? `<ul>${L.map(x => `<li>${x.n}<span>${SNL.etaText(x.m * 60000)}</span></li>`).join("")}</ul>` : "<p>Na tym kursie nie ma większych miast.</p>"}<p>Liczone z obecnej prędkości i kursu. Obiekt może skręcić.</p></div>`)(reachCities(o)) : ""}
    <p class="note">${esc(plExplain(o))}</p>
    ${o.areaOnly ? '<p class="note">Źródła podały tylko obwód, bez miejscowości. Dlatego obiekt nie ma punktu na mapie.</p>' : ""}
    ${route && route.pts.length > 1 ? `<div class="row"><button class="btn" id="d-replay" ${replay ? "disabled" : ""}>${replay ? "Odtwarzanie lotu…" : "▶ Odtwórz cały lot"}</button><span class="note">${route.pts.length} punktów, od ${hm(route.pts[0][0])}</span></div>` : '<p class="note">Trasa pojawi się, gdy zbierze się więcej pozycji.</p>'}
    <p class="src">${mode === "hist" ? "Stan z godz. " + hm(histTime) : o.updatedAt ? "Aktualizacja: " + fmtAgo(o.updatedAt) : ""}</p>`)) return;
  $("d-close").onclick = () => select(null); if ($("d-3d")) $("d-3d").onclick = () => open3d(o.id); if ($("d-cam")) $("d-cam").onclick = () => camStart(o.id);
  const rb = $("d-replay"); if (rb) rb.onclick = startReplay;
}
const rollT = new WeakMap();
function roll(el, v) {   // liczba dochodzi do nowej wartości
  if (el._v === v) return; const from = +el._v || 0; el._v = v; cancelAnimationFrame(rollT.get(el));
  if (reduce || document.hidden || typeof v !== "number") { el.textContent = v; return } const t0 = performance.now();
  const step = t => { const k = Math.min(1, Math.max(0, (t - t0) / 700)), e = 1 - Math.pow(1 - k, 3); el.textContent = Math.round(from + (v - from) * e); if (k < 1) rollT.set(el, requestAnimationFrame(step)) }; rollT.set(el, requestAnimationFrame(step))
}
function setStat(id, v) { const el = $(id); id === "s-obl" ? el.textContent = v : roll(el, v); el.parentElement.classList.toggle("zero", v === 0 || v === "—") }
function renderStats() {
  const c = t => view.filter(o => o.type === t && !o.advisory && !isDead(o)).reduce((a, o) => a + (o.count > 1 ? o.count : 1), 0);
  setStat("s-uav", c("uav") + c("recon")); setStat("s-mis", c("missile")); setStat("s-bal", c("ballistic")); setStat("s-kab", c("kab"));
  const near = view.find(o => o.dist != null && !o.advisory && !isDead(o)); roll($("s-near"), near ? Math.round(near.dist) : "—"); $("gauge").style.setProperty("--p", near ? Math.round(Math.max(.03, 1 - near.dist / 800) * 100) + "%" : "0%");
  const n = view.filter(o => !isDead(o)).length;
  $("peek-l").innerHTML = curTab !== "teraz" ? TAB_N[curTab] : near ? "W powietrzu" : (live.haveData || mode === "hist") ? "Brak obiektów z pozycją" : "Czekam na dane…";
  $("peek-r").textContent = n && curTab === "teraz" ? `${n} ${obiektow(n)}` : ""
}

/* ---------- alarmy ---------- */
// wspólny format: { items:[{key,kind,name,oblast,since}], border:[nazwy] }
function normLiveAlerts(a) {
  if (!a) return { items: [], border: [] };
  const items = [...(a.raions || []).map(x => ({ ...x, kind: "r" })), ...(a.oblasts || []).map(x => ({ ...x, kind: "o" }))];
  return { items, border: items.filter(x => BORDER_OBL.includes(x.oblast) || BORDER_OBL.includes(x.name)).map(x => x.name) }
}
function normCompact(c) {
  if (!c) return { items: [], border: [] };
  return { items: [...(c.r || []).map(k => ({ key: k, kind: "r", name: (RAION.get(k) || {}).n || k, oblast: (RAION.get(k) || {}).o })), ...(c.o || []).map(k => ({ key: k, kind: "o", name: (OBL.get(k) || {}).n || k }))], border: c.b || [] }
}
let lastAlertsKey = "";
function renderAlerts(n) {
  const key = n.items.map(i => i.kind + i.key).join("|") + "#" + n.border.join("|");
  if (key !== lastAlertsKey) {
    lastAlertsKey = key; alertLayer.clearLayers();
    for (const a of n.items) {
      const g = a.kind === "r" ? RAION.get(a.key) : OBL.get(a.key); if (!g) continue;
      L.polygon(g.g, { renderer: svgR, className: a.kind === "r" ? "al-raion" : "al-obl", color: "#ff3d7f", weight: 1, opacity: a.kind === "r" ? .1 : .3, fillColor: "#ff2f74", fillOpacity: .24 })
        .bindTooltip(`<b>${esc(a.kind === "r" ? plRaion(a.name) : plRegion(a.name))}</b>${a.kind === "r" && (a.oblast || (RAION.get(a.key) || {}).o) ? "<br>" + esc(plRegion(a.oblast || RAION.get(a.key).o)) : ""}<br>Alarm lotniczy${a.since ? " od " + hm(a.since) : a.kind === "o" ? " w całym obwodzie" : ""}`, { className: "tip", sticky: true }).addTo(alertLayer)
    }
  }
  const by = new Map(); for (const i of n.items) { const o = i.kind === "o" ? i.name : i.oblast || (RAION.get(i.key) || {}).o, t = i.since ? +new Date(i.since) : 0; if (!o || !t) continue; const x = by.get(o) || { o, t, n: 0, all: false }; x.t = Math.min(x.t, t); x.n++; if (i.kind === "o") x.all = true; by.set(o, x) }
  const now0 = mode === "hist" ? histTime : Date.now(), old = [...by.values()].filter(x => now0 - x.t > 7 * 864e5), LA = [...by.values()].filter(x => !old.includes(x)).sort((p, q) => p.t - q.t).slice(0, 6), dur = ms => { const m = Math.max(0, Math.round(ms / 60000)), g = Math.floor(m / 60); return g >= 48 ? Math.floor(g / 24) + " dni" : g ? `${g} h ${m % 60} min` : m + " min" };
  $("la-sec").classList.toggle("none", !LA.length); $("la-old").textContent = old.length ? `Alarm stały, bez odwołania: ${old.map(x => plRegion(x.o)).join(", ")}.` : ""; patchRows($("la"), LA.map(x => [x.o, `<button class="lar" data-o="${esc(x.o)}"><b>${esc(plRegion(x.o))}</b><b class="d">${dur(now0 - x.t)}</b><span>${x.all ? "cały obwód" : x.n === 1 ? "1 rejon" : x.n + (x.n < 5 ? " rejony" : " rejonów")}, od ${hm(x.t)}</span><i style="--w:${Math.max(4, Math.round(100 * (now0 - x.t) / Math.max(1, now0 - LA[0].t)))}%"></i></button>`]), "");
  setStat("s-obl", new Set(n.items.map(a => a.kind === "o" ? a.name : (a.oblast || (RAION.get(a.key) || {}).o || a.key))).size);
  $("n-al").textContent = n.border.length ? n.border.length + " aktywne" : "brak";
  $("al-list").innerHTML = n.border.length ? n.border.map(b => `<span class="chip">${esc(/ район$/.test(b) ? plRaion(b) : plRegion(b))}</span>`).join("") : '<span class="empty">Brak alarmów w obwodach graniczących z Polską (wołyński, lwowski, zakarpacki).</span>';
  curBorder = n.border; evalLevel();
}
let curBorder = [];
$("la").onclick = e => { const b = e.target.closest("[data-o]"), g = b && OBL_BY_NAME.get(b.dataset.o); if (!g) return; userMoved = true; if (mobile()) setSheet("peek"); map.flyToBounds(L.polygon(g.g).getBounds(), { ...homePad(), maxZoom: 8, duration: .9 }) };
const refreshAlerts = () => renderAlerts(mode === "hist" ? normCompact(histAlertsAt(histTime)) : normLiveAlerts(live.alerts));

/* ---------- wiadomości ---------- */
function renderTicker() {
  if (!messages.length) return;
  const tx = m => m.pl || m.text;
  $("msgs").innerHTML = messages.slice(0, 12).map(m => `<div><span>${hm(m.date)} · <b>${esc(m.channel)}</b>${m.pl ? " · przetłumaczone" : /[а-яіїєґ]/i.test(m.text) ? " · tłumaczenie w kolejce" : ""}</span>${esc(String(tx(m)).slice(0, 400))}${m.pl && m.pl !== m.text ? `<details class="orig"><summary>oryginał ▸</summary>${esc(String(m.text).slice(0, 400))}</details>` : ""}</div>`).join("");
}

/* ---------- komunikaty ---------- */
const BOOT = Date.now();
const events = store.get("events", []).filter(e => e.t > Date.now() - 24 * 3600e3 && !/^(new|mass|lost|al|alx|alnow|tow|news|near\d*|in):/.test(e.k || ""));
const evKeys = new Set(events.map(e => e.k));
let unread = 0;
function addEvent(level, title, body, key, ll, ic) {
  if (key && evKeys.has(key)) return; if (key) evKeys.add(key);
  const e = { t: Date.now(), l: level, title, body, k: key, ll, icon: ic }; events.unshift(e); if (events.length > 80) events.length = 80;
  store.set("events", events); unread++; renderEvents(true);
  if (level >= 1 && mode === "live" && (Date.now() - BOOT > 20000 || level >= 2)) showBanner(e)
}
function renderEvents(fresh) {
  $("ev-n").textContent = events.length ? events.length + " z 24 h" : "—";
  const b = $("ev-badge"); b.hidden = !unread; b.textContent = unread; if (typeof tabBadges === "function" && $("tb-kom")) try { tabBadges() } catch (e) { }
  if (!events.length) return;
  $("events").innerHTML = events.slice(0, 40).map((e, i) => `<button class="ev l${e.l}${fresh && i < unread ? " new" : ""}" data-i="${i}"><i></i><b>${esc(e.title)}</b><span><time>${hm(e.t)}</time>${esc(e.body || "")}</span></button>`).join("")
}
$("events").addEventListener("click", ev => { const b = ev.target.closest(".ev"); if (!b) return; const e = events[+b.dataset.i]; unread = 0; renderEvents(); if (e && e.ll) { userMoved = true; map.flyTo(e.ll, Math.max(map.getZoom(), 7), { duration: .8 }) } });
/* alerty: karty z ikoną, poziomem i paskiem czasu; najwyżej 3 naraz */
const AL_ICON = {
  2: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 1.67c.955 0 1.845 .467 2.39 1.247l.105 .16l8.114 13.548a2.914 2.914 0 0 1 -2.307 4.363l-.195 .008h-16.225a2.914 2.914 0 0 1 -2.582 -4.2l.099 -.185l8.11 -13.538a2.914 2.914 0 0 1 2.491 -1.403zm.01 13.33l-.127 .007a1 1 0 0 0 0 1.986l.117 .007l.127 -.007a1 1 0 0 0 0 -1.986l-.117 -.007zm-.01 -7a1 1 0 0 0 -.993 .883l-.007 .117v4l.007 .117a1 1 0 0 0 1.986 0l.007 -.117v-4l-.007 -.117a1 1 0 0 0 -.993 -.883z"/></svg>',
  1: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 5a2 2 0 1 1 4 0a7 7 0 0 1 4 6v3a4 4 0 0 0 2 3h-16a4 4 0 0 0 2 -3v-3a7 7 0 0 1 4 -6"/><path d="M9 17v1a3 3 0 0 0 6 0v-1"/></svg>',
  0: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 9h.01"/><path d="M11 12h1v4h1"/><path d="M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0 -18z"/></svg>'
};
const AL_LV = { 2: ["ALARM", "#ff2d43"], 1: ["OSTRZEŻENIE", "#ff9f1a"], 0: ["INFORMACJA", "#38a8ff"] };
function closeAlert(el) { if (!el || el.classList.contains("out")) return; el.classList.add("out"); setTimeout(() => el.remove(), 350) }
function showBanner(e) {
  const box = $("alerts"), lv = Math.max(0, Math.min(2, e.l)), [lname, col] = AL_LV[lv], dur = lv >= 2 ? 0 : 12000;
  const el = document.createElement("div"); el.className = "al l" + lv; el.style.setProperty("--ac", col); el.setAttribute("role", "alert");
  el.innerHTML = `<span class="ai">${e.icon || AL_ICON[lv]}</span><span class="ah">${lname}<time>${hm(e.t)}</time></span><b></b><p></p><button class="ax" aria-label="Zamknij">✕</button>${dur ? `<i class="bar" style="animation-duration:${dur}ms"></i>` : ""}`;
  el.querySelector("b").textContent = e.title; el.querySelector("p").textContent = e.body || "";
  el.onclick = ev => { if (ev.target.closest(".ax")) { closeAlert(el); return } closeAlert(el); unread = 0; renderEvents(); if (e.ll) { userMoved = true; map.flyTo(e.ll, Math.max(map.getZoom(), 7), { duration: .8 }) } };
  box.prepend(el); while (box.children.length > (mobile() ? 2 : 3)) box.lastElementChild.remove();
  if (dur) setTimeout(() => closeAlert(el), dur);
  playAlert(lv)
}
renderEvents();

/* ---------- poziom zagrożenia, dźwięk, powiadomienia na ekranie ---------- */
let soundOn = false, actx = null, lastLevel = -1; const warned = new Map();
let lastSound = 0;
function tone(f, t0, d, type = "sine", vol = .12, f2) {
  const o = actx.createOscillator(), g = actx.createGain(); o.type = type; o.frequency.setValueAtTime(f, t0); if (f2) o.frequency.exponentialRampToValueAtTime(f2, t0 + d);
  g.gain.setValueAtTime(0, t0); g.gain.linearRampToValueAtTime(vol, t0 + .02); g.gain.exponentialRampToValueAtTime(.0008, t0 + d);
  o.connect(g).connect(actx.destination); o.start(t0); o.stop(t0 + d + .05)
}
function playAlert(level) {
  if (!soundOn || !actx || Date.now() - lastSound < 1500) return; lastSound = Date.now(); const t = actx.currentTime + .02;
  if (level >= 2) {   // syrena: narastający i opadający dwuton, 3 cykle
    for (let i = 0; i < 3; i++) { tone(620, t + i * 1.1, .55, "triangle", .16, 1040); tone(1040, t + i * 1.1 + .55, .55, "triangle", .16, 620); tone(310, t + i * 1.1, 1.1, "sine", .05) }
  } else if (level === 1) {   // gong: dwa dźwięki z alikwotami
    for (const [f, dt] of [[988, 0], [740, .32]]) { tone(f, t + dt, 1.1, "sine", .14); tone(f * 2, t + dt, .5, "sine", .04); tone(f * 3.01, t + dt, .25, "sine", .02) }
  } else tone(1318, t, .35, "sine", .08);
}
const beep = (n = 1) => playAlert(n >= 5 ? 2 : n >= 2 ? 1 : 0);
let swReg = null, warnT = store.get("warnT", {});
async function notify(title, body, tag) {
  try {
    if (swReg && await swReg.pushManager?.getSubscription().catch(() => null)) return;   // to samo przyśle serwer
    if (!("Notification" in window) || Notification.permission !== "granted") return;
    const opt = { body, tag, renotify: true, icon: "icons/icon-192.png", badge: "icons/badge.png", vibrate: [300, 100, 300, 100, 600] };
    if (swReg) await swReg.showNotification(title, opt); else new Notification(title, opt)
  } catch (e) { }
}
$("b-snd").onclick = e => { soundOn = !soundOn; try { actx = actx || new (window.AudioContext || window.webkitAudioContext)(); actx.resume() } catch (_) { } e.currentTarget.setAttribute("aria-pressed", soundOn); e.currentTarget.textContent = "Dźwięk: " + (soundOn ? "włączony" : "wyłączony"); if (soundOn) { lastSound = 0; playAlert(1) } };
setInterval(() => { $("clock").textContent = new Date().toLocaleTimeString("pl-PL") }, 1000);
// 2: nad Polską; 1: leci do nas i jest blisko (próg z ustawień albo dolot do 45 min) lub nieznany kurs tuż przy granicy; 0: bez znaczenia dla Polski
function dangerOf(o) {
  if (o.areaOnly || o.advisory || isDead(o)) return 0; if (o.inPL) return 2;
  const min = o.speed > 50 ? o.dist / o.speed * 60 : 999;
  return o.dist <= 40 || o.toPL && (o.dist < thr || min <= 45 && o.dist < thr * 2.5) || o.hdg == null && o.dist < thr / 2 ? 1 : 0
}
const flightIds = o => o.chain ? o.chain.ids : [o.id];
function warnAbout(list) {   // wiele obiektów = jeden komunikat; ten sam lot odzywa się ponownie tylko wtedy, gdy zagrożenie wzrośnie
  const now = Date.now(), fresh = [];
  for (const o of list) { const l = dangerOf(o); if (!l) continue; const ids = flightIds(o), was = Math.max(0, ...ids.map(i => warned.get(i) || 0)); for (const i of [...ids, o.id]) warned.set(i, Math.max(l, was)); if (l > was) fresh.push({ o, l }) }
  if (!fresh.length) return; const l = Math.max(...fresh.map(x => x.l)), soon = l === 1 && fresh.some(x => x.o.toPL && x.o.speed > 50 && x.o.dist / x.o.speed <= .25), k = soon ? "s" : l, pause = l === 2 ? 10 : soon ? 15 : 30;
  if (now - (warnT[k] || 0) < pause * 60000 || l === 1 && now - (warnT[2] || 0) < 15 * 60000 || l === 1 && !soon && now - (warnT.s || 0) < 30 * 60000) return;
  warnT[k] = now; store.set("warnT", warnT);
  const all = list.filter(o => dangerOf(o) === l), n = all.reduce((s, o) => s + (o.count > 1 ? o.count : 1), 0), o = all[0], nm = TM(o.type).n, z = zoneList.find(z => z.src === o.id);
  const title = l === 2 ? (n > 1 ? `${n} ${obiektow(n)} nad Polską` : `${nm} nad Polską`) : n > 1 ? `${n} ${obiektow(n)} z kursem na Polskę` : `${nm} ${Math.round(o.dist)} km od granicy`;
  const body = l === 2 ? `Okolice m. ${nearestPLCity(o.pos)}. Słuchaj komunikatów RCB.` : `${n > 1 ? "Najbliżej: " : ""}${place(o)}${n > 1 ? `, ${Math.round(o.dist)} km` : ""}.${z ? ` Kierunek: woj. ${z.n}.` : ""}`;
  addEvent(l, title, body, "thr:" + k + ":" + Math.floor(now / 60000), o.pos, svgOf(o.type)); notify((l === 2 ? "🚨 " : "⚠️ ") + title, body, "sn-threat")
}

/* ---------- zagrożone strefy: województwa i powiaty podświetlone na mapie ---------- */
const WOJ_N = ["śląskie", "opolskie", "wielkopolskie", "zachodniopomorskie", "świętokrzyskie", "kujawsko-pomorskie", "podlaskie", "dolnośląskie", "podkarpackie", "małopolskie", "pomorskie", "warmińsko-mazurskie", "łódzkie", "mazowieckie", "lubelskie", "lubuskie"];
const WOJ_G = (window.MAPX || { woj: [] }).woj, wojAt = p => WOJ_G.findIndex(g => inRing(p, g));
map.createPane("zone"); map.getPane("zone").style.zIndex = 412; map.getPane("zone").style.pointerEvents = "none";
const zoneR = L.svg({ pane: "zone", padding: PADV }), zoneLayer = L.layerGroup().addTo(map); let zoneList = [], zoneKey = "", POW = null, powP = 0;
const RCB_H = 6;   // strona RCB nie zawsze podaje odwołanie, więc alert gaśnie po tylu godzinach
function rcbCurrent(t) {   // obowiązujące ostrzeżenia o ataku z powietrza w chwili t
  const out = [];
  for (const it of rcbState.items || []) {
    const seen = new Set();   // wpisy od najnowszego; dla każdego województwa liczy się ostatni
    for (const u of it.updates || []) {
      const tm = u.time || "", day = +new Date(it.date + "T00:00:00"), t0 = tm ? +new Date(`${it.date}T${tm.padStart(5, "0")}:00`) : day, t1 = tm ? t0 + RCB_H * 3600e3 : day + 864e5; if (t < t0) continue;
      const voiv = (u.voiv || []).filter(v => !seen.has(v)); voiv.forEach(v => seen.add(v));
      if (u.level === 2 && voiv.length && t < t1) out.push({ it, u: { ...u, voiv }, tm, t0 })
    }
  }
  return out
}
const loadPow = () => { if (POW || powP) return; powP = 1; fetchJSON("pow.json").then(j => { POW = j; zoneKey = ""; evalLevel() }).catch(() => { powP = 0 }) };
function computeZones(act) {
  const M = new Map(), t = mode === "hist" ? histTime : Date.now(), put = (i, z) => { const p = M.get(i); if (!p || z.l > p.l || z.l === p.l && (z.min ?? 1e9) < (p.min ?? 1e9)) M.set(i, { ...z, i, n: WOJ_N[i], g: z.g || p && p.g, rcb: z.rcb || p && p.rcb }) };
  for (const r of rcbCurrent(t)) {
    loadPow(); const names = ((r.u.area || "").split(/powiat[yów]*\s*:?/i)[1] || "").split(/\.(?:\s|$)/)[0].split(/,|\si\s/).map(x => x.trim()).filter(Boolean);
    for (const v of r.u.voiv) { const i = WOJ_N.indexOf(v); if (i < 0) continue; const g = POW && names.length ? POW.filter(p => p[1] === v && names.includes(p[0])) : []; put(i, { l: 2, rcb: r, g: g.length ? g.map(p => p[2]) : null, why: `Alert RCB${r.tm ? " z godz. " + r.tm : ""}`, part: g.length }) }
  }
  for (const o of act) {
    const d = dangerOf(o); if (!d) continue; const nm = TM(o.type).n;
    if (d === 2) { const i = wojAt(o.pos); if (i >= 0) put(i, { l: 2, src: o.id, g: null, why: nm + " nad województwem", min: 0 }); continue }
    let i = -1, dist = o.dist; if (o.toPL) for (let k = Math.max(5, o.dist - 10); k < o.dist + 120 && i < 0; k += 8) { i = wojAt(move(o.pos, o.hdg, k)); dist = k }
    if (i < 0) { let m = 1e9; WOJ_G.forEach((g, j) => { for (let q = 0; q < g.length; q += 3) { const w = km(o.pos, g[q]); if (w < m) { m = w; i = j } } }); dist = m }
    const min = o.speed > 50 ? Math.max(1, Math.round(dist / o.speed * 60)) : null;
    if (i >= 0) put(i, { l: min != null && min <= 15 && o.toPL ? 2 : 1, src: o.id, why: `${nm}, ${Math.round(o.dist)} km od granicy${min && o.toPL ? `, dolot ${SNL.etaText(min * 60000)}` : ""}`, min })
  }
  return [...M.values()].sort((a, b) => b.l - a.l || (a.min ?? 99) - (b.min ?? 99))
}
function drawZones() {
  const key = zoneList.map(z => z.i + ":" + z.l + ":" + (z.g ? z.g.length : 0) + ":" + !!z.rcb).join("|") + isDark(); 
  if (key !== zoneKey) {
    zoneKey = key; zoneLayer.clearLayers();
    for (const z of zoneList) {
      const c = z.l === 2 ? "#ff1f3a" : "#ff9f1a", o = { renderer: zoneR, pane: "zone", interactive: false, color: c, fillColor: c, fillOpacity: z.l === 2 ? .8 : .55, weight: 3 };
      if (z.g) { L.polygon(WOJ_G[z.i], { ...o, fillOpacity: .26, weight: 2 }).addTo(zoneLayer); for (const g of z.g) L.polygon(g, { ...o, weight: 1 }).addTo(zoneLayer) } else L.polygon(WOJ_G[z.i], o).addTo(zoneLayer);
      const b = L.latLngBounds(z.g ? z.g.flat() : WOJ_G[z.i]).getCenter();
      z.mk = L.marker(b, { zIndexOffset: 1500, keyboard: true, title: `${z.n}: ${z.why}`, icon: L.divIcon({ className: "", html: `<div class="zl l${z.l}"><b>${z.rcb ? "ALERT RCB" : z.l === 2 ? "ZAGROŻENIE" : "UWAGA"}</b><span>${z.n}</span></div>`, iconSize: [0, 0] }) }).on("click", () => openZones()).addTo(zoneLayer)
    }
    map.getPane("zone").classList.toggle("red", zoneList.some(z => z.l === 2))
  }
  $("zones-sec").hidden = !zoneList.length;
  setHTML($("zones"), zoneList.map(z => `<button class="zr l${z.l}" data-i="${z.i}"><b>${z.n[0].toUpperCase() + z.n.slice(1)}</b><span>${esc(z.why)}${z.part ? `, ${z.part} ${z.part === 1 ? "powiat" : z.part % 10 > 1 && z.part % 10 < 5 && (z.part < 12 || z.part > 14) ? "powiaty" : "powiatów"}` : ""}</span></button>`).join(""))
}
function openZones() { setTab("polska"); if (mobile() && side.dataset.s === "peek") setSheet("half") }
$("zones").onclick = e => { const b = e.target.closest("[data-i]"); if (!b) return; userMoved = true; if (mobile()) setSheet("peek"); map.flyToBounds(L.latLngBounds(WOJ_G[+b.dataset.i]), { ...homePad(), maxZoom: 8, duration: .8 }) };

const inArea = (p, g) => Array.isArray(g[0][0]) ? g.some(r => inRing(p, r)) : inRing(p, g);
function answerFor(p, act, stale) {
  const t = [p.lat, p.lon], i = wojAt(t), z = zoneList.find(x => x.i === i);
  // odległość od najbliższego obszaru z alertem, także w sąsiednim województwie
  const rd = Math.min(1e9, ...zoneList.filter(x => x.rcb).flatMap(x => x.g || [WOJ_G[x.i]]).map(g => inArea(t, g) ? 0 : SNL.edgeKm(t, g))), rcb = rd < 1e9 ? SNL.rcbPlace(rd, !!(z && z.rcb)) : null;
  const near = act.map(o => ({ n: TM(o.type).n, d: km(t, o.pos) })).sort((a, b) => a.d - b.d)[0], inc = act.map(o => ({ n: TM(o.type).n, t: etaTo(o, t) })).filter(x => x.t).sort((a, b) => a.t - b.t)[0];
  const seen = mode === "live" ? (rcbState.near || []).filter(x => !act.some(o => o.id === x.id)).map(x => ({ n: TM(x.type).n, d: km(t, [x.lat, x.lon]), dist: x.dist, ago: Math.max(1, Date.now() - x.t) })) : [];
  const border = SNL.borderRisk([...act.filter(o => o.dist != null).map(o => ({ n: TM(o.type).n, d: km(t, o.pos), dist: o.dist, toPL: !!o.toPL || o.hdg == null, ago: 0 })), ...seen]);
  return SNL.placeAnswer({ n: p.n, border, rcb, rcbKm: rd, near, inc: inc && { n: inc.n, ms: inc.t - Date.now() }, zone: z && !z.rcb ? z.why : null, stale })
}
function evalLevel() {
  showFresh();
  const act = view.filter(o => !o.areaOnly && !o.advisory && !isDead(o));
  zoneList = computeZones(act); drawZones();
  const inside = act.find(o => o.inPL), thrt = act.filter(o => dangerOf(o) === 1).sort((a, b) => a.dist - b.dist), close = thrt[0], rz = zoneList.find(z => z.rcb);
  const l = inside || zoneList.some(z => z.l === 2) || close && close.dist <= 40 ? 2 : close ? 1 : 0;
  document.body.dataset.l = l;
  const nr = act.find(o => o.dist != null), ready = live.haveData || mode === "hist";
  const old = fresh.airOld || fresh.rcbOld, nat = !ready && !rz ? null
    : inside ? { l: 2, t: `${TM(inside.type).n} nad Polską`, s: `Okolice m. ${nearestPLCity(inside.pos)}. Słuchaj komunikatów RCB.` }
    : rz ? { l: 2, t: `Alert RCB: ${zoneList.filter(z => z.rcb).map(z => z.n).join(", ")}`, s: "Zagrożenie atakiem z powietrza. Znajdź bezpieczne miejsce." }
    : close ? { l, t: `${TM(close.type).n} ${Math.round(close.dist)} km od granicy`, s: `Zagrożone: ${zoneList.map(z => z.n).slice(0, 3).join(", ") || place(close)}.` }
    : old ? { l: 1, t: "Nie wiem, brak świeżych danych", s: "Sprawdź komunikaty RCB i lokalnych służb." }
    : { l: 0, t: "Nic nie widać w danych", s: `${nr ? `Najbliżej Polski: ${SNL.low(TM(nr.type).n)}, ${Math.round(nr.dist)} km. ` : ""}Syrena jest ważniejsza niż aplikacja.` };
  if (nat) {
    // odpowiedź dla miejsca użytkownika; przy kilku miejscach liczy się najbardziej zagrożone
    const mine = [...(me ? [{ n: "Tu, gdzie jesteś", lat: me.lat, lon: me.lon }] : []), ...places].map(p => answerFor(p, act, old)).sort((a, b) => b.l - a.l)[0], r = mine || nat;
    const s = !mine ? (nat.l || !mobile() ? nat.s : "Syrena jest ważniejsza niż aplikacja. Stuknij i podaj swoją miejscowość.") : mine.s || (nat.l ? `W Polsce: ${SNL.low(nat.t)}.` : nat.s);
    if ($("level-t").textContent !== r.t) $("level-t").textContent = r.t; if ($("level-s").textContent !== s) $("level-s").textContent = s; $("level").dataset.l = $("top").dataset.l = r.l
  }
  tabBadges(); if (mode !== "live" || !live.haveData) return;
  warnAbout(act);
  if (lastLevel !== -1 && l > lastLevel) beep(l === 2 ? 5 : 2); lastLevel = l
}

$("level").onclick = () => { if (me || places.length) { if (zoneList.length) openZones(); else { setTab("miejsca"); if (mobile()) setSheet("half") } } else { setTab("miejsca"); if (mobile()) setSheet("half"); setTimeout(() => $("plc-q").focus({ preventScroll: true }), 420) } };
$("level").onkeydown = e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.currentTarget.click() } };

/* ---------- dane na żywo ---------- */
function setLive(state, text) { $("live").className = "live " + state; $("livetxt").textContent = text }
function stamp(src) { $("src").textContent = `Źródło: ${src} · ${new Date().toLocaleTimeString("pl-PL")}` }
function applySnapshot(list, at = Date.now()) { live.at = at; live.threats.clear(); for (const t of list || []) { live.threats.set(t.id, t); recordObs(t) } const first = !live.haveData; live.haveData = true; if (first) setTimeout(saveLocal, 3000); if (mode === "live") recompute() }
function fetchJSON(url, ms = 12000) { const c = new AbortController(), t = setTimeout(() => c.abort(), ms); return fetch(url, { signal: c.signal, cache: "no-store" }).then(r => { if (!r.ok) throw new Error("HTTP " + r.status); return r.json() }).finally(() => clearTimeout(t)) }
let source = "none", wsRetry = 0;
function liveLabel() { if (mode === "live") setLive("on", source === "worker" ? "Na żywo z NEPTUN, przez serwer" : "Na żywo z NEPTUN") }
function startWS() {
  return new Promise(res => {
    let ws, done = false; const fail = () => { if (!done) { done = true; res(false) } };
    try { ws = new WebSocket("wss://neptun.in.ua/api/v1/stream") } catch (e) { return fail() }
    const to = setTimeout(() => { try { ws.close() } catch (e) { } fail() }, 8000);
    ws.onmessage = e => {
      let env; try { env = JSON.parse(e.data) } catch (_) { return }
      live.at = Date.now();
      if (env.type === "snapshot") { clearTimeout(to); applySnapshot(env.data && env.data.threats); if (env.data && env.data.alerts) { live.alerts = env.data.alerts; if (mode === "live") refreshAlerts() } if (!done) { done = true; wsRetry = 0; res(true) } }
      else if (env.type === "upsert" && env.data && env.data.id) { live.threats.set(env.data.id, env.data); recordObs(env.data); later() }
      else if (env.type === "remove" && env.data) { live.threats.delete(env.data.id); later() }
      else if (env.type === "alerts" && env.data) { live.alerts = env.data; if (mode === "live") refreshAlerts() }
      stamp("NEPTUN, WebSocket na żywo")
    };
    ws.onerror = fail;
    ws.onclose = () => { if (done && source === "ws") { setLive("err", "Rozłączono, ponawiam…"); source = "none"; setTimeout(connect, Math.min(30000, 3000 * ++wsRetry)) } else fail() }
  })
}
let pollTimer = null;
async function pollThreats() {
  try {
    if (source === "worker") { const j = await fetchJSON(WORKER + "/api/live"); applySnapshot(j.threats, j.t || 0); if (j.alerts) { live.alerts = j.alerts; if (mode === "live") refreshAlerts() } stamp("kopia z serwera, co 15 s") }
    else { applySnapshot((await fetchJSON(API + "/api/v1/threats")).threats); stamp("NEPTUN, co 10 s") }
    liveLabel()
  } catch (e) { if (mode === "live") setLive("err", "Błąd pobierania, ponawiam") }
}
async function connect() {
  if (mode === "live") setLive("", "Łączenie z NEPTUN…");
  clearInterval(pollTimer);
  if (await startWS()) { source = "ws"; liveLabel(); return }
  try { applySnapshot((await fetchJSON(API + "/api/v1/threats")).threats); source = "rest"; liveLabel(); stamp("NEPTUN, co 10 s"); pollTimer = setInterval(() => { if (!document.hidden) pollThreats() }, 10000); return } catch (e) { }
  if (WORKER) try { source = "worker"; await pollThreats(); if (live.haveData) { pollTimer = setInterval(() => { if (!document.hidden) pollThreats() }, 15000); return } } catch (e) { }
  source = "none"; setLive("err", "Brak połączenia, ponawiam za 30 s"); setTimeout(connect, 30000)
}
async function pollAlerts() { if (source === "worker") return; try { live.alerts = await fetchJSON(API + "/api/v1/alerts"); if (mode === "live") refreshAlerts() } catch (e) { } }
async function pollMsgs() {
  // najpierw z serwera (z tłumaczeniem na polski), potem prosto z NEPTUN
  if (WORKER) try { const j = await fetchJSON(WORKER + "/api/messages"); if (j.messages && j.messages.length && Date.now() - j.t < 10 * 60000) { messages = j.messages; renderTicker(); return } } catch (e) { }
  try { const j = await fetchJSON(API + "/api/v1/messages"); messages = j.messages || []; renderTicker() } catch (e) { }
}

/* ---------- alerty RCB ---------- */
let rcbState = { items: [] }, rcbActive = false;
function renderRcb() {
  const items = rcbState.items || [];
  if (!WORKER) { $("rcb").innerHTML = '<span class="empty">Alerty RCB są dostępne, gdy działa serwer aplikacji.</span>'; return }
  if (!items.length) { $("rcb").innerHTML = '<span class="empty">Brak alertów RCB z ostatnich dni.</span>'; $("rcb-n").textContent = "—"; return }
  const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Warsaw" });
  const it = items[0], ups = it.updates || [], cur = ups.find(u => u.time) || ups[0] || {};
  const lv = it.date === today ? (cur.level ?? 1) : 0;
  rcbActive = rcbCurrent(Date.now()).length > 0;
  $("rcb-n").textContent = it.date === today ? "dziś" : it.date.split("-").reverse().join(".");
  const upd = u => `<div><time>${u.time ? "godz. " + u.time : "pierwszy komunikat"}</time><q>${esc(u.text || "")}</q>${u.voiv && u.voiv.length ? `<span>Woj.: ${esc(u.voiv.join(", "))}</span>` : ""}</div>`;
  $("rcb").innerHTML = `<div class="rcb l${lv}"><div class="rt"><b>${esc(it.title)}</b><time>${cur.time ? "godz. " + cur.time : esc(it.date)}</time></div>
    ${cur.text ? `<q>${esc(cur.text)}</q>` : ""}
    ${cur.voiv && cur.voiv.length ? `<div class="vo">${cur.voiv.map(v => `<span>woj. ${esc(v)}</span>`).join("")}</div>` : ""}
    ${ups.length > 1 ? `<details><summary>Wcześniejsze komunikaty (${ups.length - 1})</summary>${ups.filter(u => u !== cur).map(upd).join("")}</details>` : ""}
    <a href="${esc(it.url)}" target="_blank" rel="noopener">Pełna treść na gov.pl ↗</a></div>
    ${items.slice(1, 4).map(o => `<a class="nw" style="border-left-color:var(--dim)" href="${esc(o.url)}" target="_blank" rel="noopener"><b>${esc(o.title)}</b><span>${esc(o.date.split("-").reverse().join("."))}</span></a>`).join("")}`;
  if (it.date === today && cur.text && (lv !== 2 || rcbActive) && (lv === 2 || Date.now() - new Date(`${it.date}T${cur.time || "00:00"}:00`) < 3 * 3600e3)) addEvent(lv, "Alert RCB" + (cur.time ? " (" + cur.time + ")" : ""), cur.text + (cur.voiv && cur.voiv.length ? " Woj.: " + cur.voiv.join(", ") + "." : ""), "rcb:" + it.id + ":" + lv + (cur.time || "0"));
  evalLevel(); tabBadges()
}
async function pollRcb() { if (!WORKER) { renderRcb(); return } try { rcbState = await fetchJSON(WORKER + "/api/rcb"); renderRcb() } catch (e) { } showFresh() }

/* ---------- wiek danych: ostrzeżenie, gdy źródło milczy ---------- */
let fresh = { airOld: false, rcbOld: false, warn: "", text: "" };
function showFresh() {
  const now = Date.now(); if (mode !== "live") { fresh = { airOld: false, rcbOld: false, warn: "", text: "" } }
  else { fresh = SNL.freshness({ now, boot: BOOT, airAt: live.at || 0, rcbAt: rcbState.t || 0, rcbErr: !!(rcbState.err && rcbState.err.t > (rcbState.t || 0)) }); if (!WORKER) fresh.rcbOld = false }
  const el = $("fresh"), t = fresh.warn || fresh.text; if (el.textContent !== t) el.textContent = t; el.classList.toggle("bad", !!fresh.warn);
  const a = $("rcb-age"), r = rcbState.t ? `Sprawdzono ${SNL.agoText(now - rcbState.t)}. RCB dopisuje alerty na stronie z opóźnieniem, czasem kilku godzin. Pierwszy jest SMS i syrena.` : ""; a.textContent = fresh.rcbOld && fresh.warn ? (r ? r + (rcbState.err && rcbState.err.t > rcbState.t ? " Strona gov.pl nie odpowiada, więc" : "") + (rcbState.err && rcbState.err.t > rcbState.t ? " alerty mogą być nieaktualne." : " Alerty mogą być nieaktualne.") : "Nie mogę sprawdzić alertów RCB.") : r; a.classList.toggle("bad", fresh.rcbOld)
}
setInterval(async () => {
  if (document.hidden) return;
  // cisza w połączeniu na żywo może znaczyć „nic nie leci” albo „łącze padło”: pytamy wprost
  if (mode === "live" && source === "ws" && Date.now() - (live.at || 0) > 90000) try { applySnapshot((await fetchJSON(API + "/api/v1/threats")).threats) } catch (e) { }
  showFresh(); evalLevel()
}, 15000);

/* ---------- zdarzenia w Polsce (media) ---------- */
let newsState = { items: [] }, newsGroups = []; const newsLayer = L.layerGroup().addTo(map);
// pinezki bliżej siebie niż ~44 px łączą się w jedną; po przybliżeniu rozdzielają się
function drawNewsPins() {
  newsLayer.clearLayers(); if (!newsGroups.length) return;
  const pts = newsGroups.map(g => ({ g, p: map.latLngToLayerPoint([g.place.lat, g.place.lon]) }));
  const clusters = [];
  for (const it of pts) { const c = clusters.find(c => c.p.distanceTo(it.p) < 44); if (c) c.members.push(it.g); else clusters.push({ p: it.p, members: [it.g] }) }
  for (const c of clusters) {
    const items = c.members.flatMap(g => g.items), kind = SEV.find(s => items.some(x => x.kind === s)) || "debris", last = Math.max(...items.map(x => x.t));
    const lat = c.members.reduce((a, g) => a + g.place.lat, 0) / c.members.length, lon = c.members.reduce((a, g) => a + g.place.lon, 0) / c.members.length;
    const single = c.members.length === 1, g0 = c.members[0];
    const label = single ? `${g0.name} · ${hm(last)}` : `${c.members.length} miejsca · ${hm(last)}`;
    const mk = L.marker(single ? [g0.place.lat, g0.place.lon] : [lat, lon], { zIndexOffset: 1600, keyboard: true, title: single ? g0.name : c.members.map(g => g.name).join(", "), icon: L.divIcon({ className: "", html: pinHTML(kind, items.length, label, last > Date.now() - 6 * 3600e3, single && g0.place.approx), iconSize: [40, 52], iconAnchor: [20, 50] }) });
    if (single) mk.bindPopup(`<div class="ipop"><b>${esc(g0.name)}${g0.place.approx ? " (miejsce przybliżone)" : ""}</b><span>${INC[kind].n} · doniesienia mediów, niepotwierdzone</span>${g0.items.slice(0, 6).map(x => `<a href="${esc(x.link)}" target="_blank" rel="noopener">${esc(x.title)}<small>${esc(x.src)} · ${dt(x.t)}</small></a>`).join("")}</div>`, { className: "tip-pop", maxWidth: 300, offset: [0, -40] });
    else mk.on("click", () => { userMoved = true; map.flyToBounds(L.latLngBounds(c.members.map(g => [g.place.lat, g.place.lon])).pad(.6), { maxZoom: 10, duration: .8 }) });
    mk.addTo(newsLayer)
  }
}
map.on("zoomend", () => drawNewsPins());
/* ikony zdarzeń: Tabler Icons (MIT, tabler.io/icons) */
const INC = {
  missile: { n: "Rakieta / pocisk", c: "#e8213a", fill: false, d: '<path d="M4 13a8 8 0 0 1 7 7a6 6 0 0 0 3 -5a9 9 0 0 0 6 -8a3 3 0 0 0 -3 -3a9 9 0 0 0 -8 6a6 6 0 0 0 -5 3"/><path d="M7 14a6 6 0 0 0 -3 6a6 6 0 0 0 6 -3"/><path d="M15 9m-1 0a1 1 0 1 0 2 0a1 1 0 1 0 -2 0"/>' },
  drone: { n: "Dron", c: "#f26b00", fill: false, d: '<path d="M10 10h4v4h-4z"/><path d="M10 10l-3.5 -3.5"/><path d="M9.96 6a3.5 3.5 0 1 0 -3.96 3.96"/><path d="M14 10l3.5 -3.5"/><path d="M18 9.96a3.5 3.5 0 1 0 -3.96 -3.96"/><path d="M14 14l3.5 3.5"/><path d="M14.04 18a3.5 3.5 0 1 0 3.96 -3.96"/><path d="M10 14l-3.5 3.5"/><path d="M6 14.04a3.5 3.5 0 1 0 3.96 3.96"/>' },
  explosion: { n: "Wybuch", c: "#d99200", fill: true, d: '<path d="M7.514 3.836c.151 -.909 1.346 -1.147 1.834 -.366c2.294 3.67 4.275 4.048 5.758 1.083c.471 -.944 1.894 -.608 1.894 .447c0 2.448 1.552 4 4 4c.89 0 1.337 1.077 .707 1.707c-1.61 1.61 -1.61 2.975 0 4.581c.63 .63 .185 1.707 -.706 1.708c-2.448 .003 -3.001 .556 -3.001 3.004c0 .961 -1.223 1.369 -1.8 .6c-2.325 -3.1 -5.494 -2.856 -7.368 -.045c-.503 .754 -1.67 .504 -1.818 -.39c-.365 -2.188 -1.04 -2.656 -4.178 -3.179a1 1 0 0 1 -.543 -1.693c1.618 -1.618 1.618 -3.027 -.053 -4.981a1 1 0 0 1 .523 -1.66c2.39 -.613 3.934 -2.19 4.411 -4.523z"/>' },
  debris: { n: "Szczątki / upadek obiektu", c: "#7b4fd6", fill: true, d: '<path d="M21.874 3.486l-4.174 7.514h3.3c.846 0 1.293 .973 .791 1.612l-.074 .085l-6.9 7.095a7.5 7.5 0 1 1 -10.21 -10.974l7.746 -6.58c.722 -.614 1.814 .028 1.628 .958l-.577 2.879l7.11 -3.95c.88 -.488 1.849 .481 1.36 1.36m-12.374 7.515a3.5 3.5 0 0 0 -3.495 3.308l-.005 .192a3.5 3.5 0 1 0 3.5 -3.5"/>' },
  airspace: { n: "Naruszenie przestrzeni", c: "#5f6f8c", fill: true, d: '<path d="M12 1.67c.955 0 1.845 .467 2.39 1.247l.105 .16l8.114 13.548a2.914 2.914 0 0 1 -2.307 4.363l-.195 .008h-16.225a2.914 2.914 0 0 1 -2.582 -4.2l.099 -.185l8.11 -13.538a2.914 2.914 0 0 1 2.491 -1.403zm.01 13.33l-.127 .007a1 1 0 0 0 0 1.986l.117 .007l.127 -.007a1 1 0 0 0 0 -1.986l-.117 -.007zm-.01 -7a1 1 0 0 0 -.993 .883l-.007 .117v4l.007 .117a1 1 0 0 0 1.986 0l.007 -.117v-4l-.007 -.117a1 1 0 0 0 -.993 -.883z"/>' }
};
const SEV = ["missile", "drone", "explosion", "debris", "airspace"];
const incIcon = (k, color) => { const m = INC[k] || INC.airspace; return `<svg viewBox="0 0 24 24" fill="${m.fill ? color || "currentColor" : "none"}" stroke="${m.fill ? "none" : color || "currentColor"}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${m.d}</svg>` };
function pinHTML(kind, count, label, fresh, approx) {
  const m = INC[kind] || INC.debris;
  return `<div class="ipin${fresh ? " fresh" : ""}${approx ? " approx" : ""}" style="--c:${m.c}"><svg class="drop" viewBox="0 0 40 52"><path d="M20 50C20 50 4 31.5 4 20a16 16 0 1 1 32 0c0 11.5-16 30-16 30z"/><circle cx="20" cy="20" r="12.5"/></svg><span class="glyph">${incIcon(kind, "#fff")}</span>${count > 1 ? `<span class="n">${count}</span>` : ""}<em>${esc(label)}</em></div>`
}
const dt = t => new Date(t).toLocaleString("pl-PL", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
function renderNews() {
  const items = (newsState.items || []).filter(n => n.t > Date.now() - 72 * 3600e3);
  const hits = items.filter(n => n.impact);
  $("news-n").textContent = items.length ? `${hits.length} upadków/wybuchów · ${items.length} doniesień` : "—";
  if (!WORKER) { $("news").innerHTML = '<span class="empty">Doniesienia są dostępne, gdy działa serwer aplikacji.</span>'; return }
  $("news").innerHTML = items.length ? items.slice(0, 20).map(n => { const k = n.kind || "airspace", m = INC[k] || INC.airspace;
    return `<a class="nw ${n.impact ? "hit" : ""}" style="--c:${m.c}" href="${esc(n.link)}" target="_blank" rel="noopener"><span class="nk">${incIcon(k)}</span><b>${esc(n.title)}</b><span>${dt(n.t)} · ${esc(n.src)}${n.place ? ` · <span class="pin">${esc(n.place.name)}${n.place.approx ? " (przybliżone)" : ""}</span>` : ""}</span></a>` }).join("") : '<span class="empty">Brak doniesień o zdarzeniach w Polsce z ostatnich 72 godzin.</span>';
  // znaczniki: tylko upadki/wybuchy z ustalonym miejscem, zgrupowane po miejscu
  const groups = new Map();
  for (const n of hits) { if (!n.place || n.t < Date.now() - 48 * 3600e3) continue; const k = n.place.name; const g = groups.get(k) || { name: k, place: n.place, items: [] }; g.items.push(n); if (n.place.how === "village") g.place = n.place; groups.set(k, g) }
  newsGroups = [...groups.values()]; drawNewsPins(); tabBadges();
  for (const n of hits) if (n.impact && n.t > Date.now() - 3600e3) addEvent(1, (INC[n.kind] || INC.debris).n + ": " + n.title, n.src + (n.place ? " · " + n.place.name : "") + ". Informacja mediów, niepotwierdzona.", "news:" + n.id, n.place ? [n.place.lat, n.place.lon] : null);
}
async function pollNews() { if (!WORKER) { renderNews(); return } try { newsState = await fetchJSON(WORKER + "/api/news"); renderNews() } catch (e) { } }

/* ---------- oś czasu ---------- */
// migawka: [t, [[id,typ,lat,lon,kurs,liczba,flagi,miejsce], ...]]; alarmy: [t, {r:[], o:[], b:[]}]
const hist = { snaps: [], alerts: [], from: "none", loadedAt: 0, hours: Math.min(12, +store.get("hours2", 3) || 3) };
const local = { snaps: [], alerts: [] };
$("t-hours").value = String(hist.hours);
function compactNow() {
  const rows = [...live.threats.values()].filter(x => x.status !== "resolved" && x.lat != null).map(x => [x.id, x.type, +(+x.lat).toFixed(3), +(+x.lon).toFixed(3), x.heading ?? null, x.count || 0, (x.areaOnly ? 1 : 0) | (x.advisory ? 2 : 0) | (x.status === "stale" ? 4 : 0), x.locality || x.region || ""]);
  const n = normLiveAlerts(live.alerts);
  return { rows, al: { r: n.items.filter(i => i.kind === "r").map(i => i.key).sort(), o: n.items.filter(i => i.kind === "o").map(i => i.key).sort(), b: n.border.slice().sort() } }
}
setInterval(() => {   // zapis lokalny co minutę, gdy nie ma serwera
  if (!live.haveData) return; const t = Math.floor(Date.now() / 60000) * 60000, c = compactNow();
  if (!local.snaps.length || local.snaps[local.snaps.length - 1][0] !== t) local.snaps.push([t, c.rows]);
  const la = local.alerts[local.alerts.length - 1]; if (!la || JSON.stringify(la[1]) !== JSON.stringify(c.al)) local.alerts.push([t, c.al]);
  while (local.snaps.length && local.snaps[0][0] < Date.now() - 24 * 3600e3) local.snaps.shift();
  if (scrub) return; if (hist.from !== "worker") useLocal(); computeBars(); drawTrack(); saveLocal();
}, 20000);
function useLocal() { hist.snaps = local.snaps; hist.alerts = local.alerts; hist.from = "local"; buildHistIndex() }
function saveLocal() {
  const cut = Date.now() - 6 * 3600e3; while (local.snaps.length && local.snaps[0][0] < cut) local.snaps.shift();
  for (let h = 6; h >= 1; h -= 2) { try { const c = Date.now() - h * 3600e3; localStorage.setItem("sn:hist", JSON.stringify({ snaps: local.snaps.filter(x => x[0] >= c), alerts: local.alerts.slice(-60) })); return } catch (e) { } }
}
(function loadLocal() { try { const j = JSON.parse(localStorage.getItem("sn:hist") || "null"); if (j && Array.isArray(j.snaps)) { local.snaps = j.snaps.filter(x => x[0] > Date.now() - 24 * 3600e3); local.alerts = j.alerts || [] } } catch (e) { } })();
let pendHist = null;   // dane pobrane w trakcie przewijania wchodzą dopiero po puszczeniu palca
function putHist(j) { if (scrub) { pendHist = j; return } hist.snaps = j.snaps; hist.alerts = j.alerts || []; hist.from = "worker"; hist.loadedAt = Date.now(); buildHistIndex() }
async function loadHistory(force) {
  if (!WORKER) { useLocal(); drawTrack(); return }
  if (!force && Date.now() - hist.loadedAt < 120000 && hist.from === "worker") return;
  try {
    const j = await fetchJSON(`${WORKER}/api/history?hours=${hist.hours}`, 30000);
    if (j.snaps && j.snaps.length > 2) putHist(j); else if (!scrub) useLocal();
  } catch (e) { if (!scrub && hist.from !== "worker") useLocal() }
  computeBars(); drawTrack();
}
function idxAt(arr, t) { let lo = 0, hi = arr.length - 1, r = -1; while (lo <= hi) { const m = (lo + hi) >> 1; if (arr[m][0] <= t) { r = m; lo = m + 1 } else hi = m - 1 } return r }
const bearingOf = (a, b) => (Math.atan2((b[1] - a[1]) * Math.cos((a[0] + b[0]) / 2 * R), b[0] - a[0]) / R + 360) % 360;
let hcache = { key: "", base: null };
function histBase(i) {
  const key = i + ":" + hist.snaps.length + ":" + hist.snaps[i][0];
  if (hcache.key === key) return hcache.base;
  const [st, rows] = hist.snaps[i], nx = hist.snaps[i + 1];
  const back = []; for (let j = i - 1; j >= 0 && st - hist.snaps[j][0] <= 45 * 60000; j--) back.push(hist.snaps[j]);
  const list = rows.map(r => {
    const [id, type, lat, lon, hdg, count, f, loc] = r;
    const trail = []; let prev = null;
    for (let k = back.length - 1; k >= 0; k--) { const q = back[k][1].find(x => x[0] === id); if (q && !(q[6] & 1)) { const l = trail[trail.length - 1]; if (!l || l.lat !== q[2] || l.lon !== q[3]) { trail.push({ lat: q[2], lon: q[3] }); prev = [back[k][0], q[2], q[3]] } } }
    let heading = hdg, velocity = null;
    if (prev && !(f & 1)) { const d = km([prev[1], prev[2]], [lat, lon]), h = (st - prev[0]) / 3600e3; if (d > 1 && h > 0) { const b = bearingOf([prev[1], prev[2]], [lat, lon]); if (heading == null) heading = b; const v = d / h; if (v < 1200) velocity = { speedKmh: v, bearingDeg: heading } } }
    return { id, type, lat, lon, heading, velocity, count, areaOnly: !!(f & 1), advisory: !!(f & 2), status: f & 4 ? "stale" : "active", locality: loc, region: (f & 1) ? loc : "", trail }
  });
  hcache = { key, base: { list, st, nt: nx ? nx[0] : 0, next: nx ? new Map(nx[1].map(r => [r[0], r])) : null } };
  return hcache.base
}
function histThreatsAt(t) {
  const i = idxAt(hist.snaps, t); if (i < 0) return [];
  const b = histBase(i);
  const f = b.nt && b.nt - b.st <= 6 * 60000 ? Math.min(1, Math.max(0, (t - b.st) / (b.nt - b.st))) : 0;
  if (!f) return b.list;
  return b.list.map(o => {
    const q = b.next.get(o.id); if (!q || o.areaOnly || (q[6] & 1)) return o;
    const moved = km([o.lat, o.lon], [q[2], q[3]]) > .5;
    return { ...o, lat: o.lat + (q[2] - o.lat) * f, lon: o.lon + (q[3] - o.lon) * f, heading: moved ? bearingOf([o.lat, o.lon], [q[2], q[3]]) : o.heading }
  })
}
function histAlertsAt(t) { const i = idxAt(hist.alerts, t); return i < 0 ? null : hist.alerts[i][1] }
let tfix = 0;   // w historii okno czasu stoi w miejscu, żeby wskaźnik nie uciekał spod palca
const trange = () => { const end = tfix || Date.now(); return [end - hist.hours * 3600e3, end] };
let bars = [];
function computeBars() {
  const [a, b] = trange(), n = Math.max(24, Math.min(144, hist.hours * 12)), w = (b - a) / n; bars = Array.from({ length: n }, () => ({ v: 0, near: false, al: false }));
  for (const [t, rows] of hist.snaps) {
    if (t < a) continue; const k = Math.min(n - 1, Math.floor((t - a) / w)); let v = 0, near = false;
    for (const r of rows) { if (r[6] & 3) continue; v += r[5] > 1 ? r[5] : 1; if (r[3] < 26.6 && r[2] > 48.2 && r[2] < 55.2) near = true }
    bars[k].v = Math.max(bars[k].v, v); bars[k].near = bars[k].near || near
  }
  for (let i = 0; i < hist.alerts.length; i++) {
    const [t, c] = hist.alerts[i], t2 = i + 1 < hist.alerts.length ? hist.alerts[i + 1][0] : b;
    if (!(c.b || []).length) continue; for (let k = 0; k < n; k++) { const s = a + k * w; if (s + w > t && s < t2) bars[k].al = true }
  }
}
const tcv = $("t-canvas"), tcx = tcv.getContext("2d");
function drawTrack() {
  const r = tcv.getBoundingClientRect(); if (!r.width) return; const d = Math.min(2, devicePixelRatio || 1);
  if (tcv.width !== Math.round(r.width * d)) { tcv.width = Math.round(r.width * d); tcv.height = Math.round(r.height * d) }
  const tp = isDark() ? PAL : PAL_L; tcx.setTransform(d, 0, 0, d, 0, 0); tcx.clearRect(0, 0, r.width, r.height);
  const [a, b] = trange(), W = r.width, H = r.height, base = H - 12;
  tcx.fillStyle = `rgba(${tp.rad},.05)`; tcx.fillRect(0, 4, W, base - 4);
  const max = Math.max(4, ...bars.map(x => x.v)), bw = W / Math.max(1, bars.length);
  bars.forEach((x, i) => {
    if (x.al) { tcx.fillStyle = "rgba(255,59,78,.85)"; tcx.fillRect(i * bw, 4, bw, 2.5) }
    if (!x.v) return; const h = Math.max(2, (base - 10) * x.v / max);
    tcx.fillStyle = x.near ? "rgba(255,59,78,.85)" : mode === "hist" ? "rgba(255,190,80,.55)" : `rgba(${tp.rad},.6)`; tcx.fillRect(i * bw + .5, base - h, Math.max(1, bw - 1), h)
  });
  if (!hist.snaps.length) { tcx.fillStyle = tp.sub; tcx.font = "500 11px 'Onest',sans-serif"; tcx.fillText(WORKER ? "Wczytywanie historii…" : "Historia zapisuje się od otwarcia strony (co minutę)", 8, base / 2 + 6) }
  tcx.fillStyle = tp.sub; tcx.font = "500 11px 'Onest',sans-serif";
  const stepH = hist.hours > 6 ? 2 : 1, first = Math.ceil(a / 3600e3 / stepH) * stepH * 3600e3;
  const every = Math.max(1, Math.ceil(40 / (W / ((b - a) / (stepH * 3600e3))))); let n = 0;
  for (let t = first; t < b; t += stepH * 3600e3, n++) { const x = (t - a) / (b - a) * W; tcx.fillRect(x, base, 1, 4); if (n % every === 0) tcx.fillText(hm(t), Math.min(W - 26, x + 3), H - 1) }
  const cur = mode === "hist" ? histTime : b, x = (cur - a) / (b - a) * W;
  tcx.fillStyle = mode === "hist" ? "#ffc24a" : isDark() ? "#3be39b" : "#00a578"; tcx.fillRect(Math.min(W - 2, Math.max(0, x - 1)), 0, 2, base + 2);
  tcx.beginPath(); tcx.arc(Math.min(W - 4, Math.max(4, x)), 4, 4, 0, 7); tcx.fill()
}
function setLabel() {
  const l = $("t-label");
  if (mode === "live") { l.innerHTML = `na żywo<small>${hist.from === "worker" ? "historia: serwer" : hist.from === "local" ? "historia: lokalna" : "—"}</small>`; return }
  const ago = Math.max(0, Math.round((Date.now() - histTime) / 60000));
  l.innerHTML = `${hm(histTime)}<small>${ago < 60 ? ago + " min temu" : Math.floor(ago / 60) + " h " + (ago % 60) + " min temu"}</small>`;
  $("histtxt").textContent = `Historia · ${new Date(histTime).toLocaleString("pl-PL", { weekday: "short", hour: "2-digit", minute: "2-digit" })}`
}
function enterHist(t, quick) {
  if (!hist.snaps.length) { toast(WORKER ? "Historia jeszcze się wczytuje." : "Historia zapisuje się od chwili otwarcia strony. Wróć za kilka minut."); goLive(); return false }
  if (!tfix) tfix = Date.now();
  const [a, b] = trange(); histTime = Math.max(a, hist.snaps[0][0], Math.min(b, t));
  if (mode !== "hist") { mode = "hist"; map.removeLayer(milLayer); document.body.classList.add("history"); $("stage").classList.add("history"); $("histflag").hidden = false; setLive("hist", "Historia (oś czasu)") }
  if (!quick) { recompute(); refreshAlerts() } setLabel(); drawTrack(); return true
}
function goLive() {
  stopPlay(); tfix = 0; if (mode === "live") { setLabel(); drawTrack(); return }
  mode = "live"; if (milOn) milLayer.addTo(map); document.body.classList.remove("history"); $("stage").classList.remove("history"); $("histflag").hidden = true; $("t-range").value = 1000; liveLabel();
  computeBars(); recompute(); refreshAlerts(); setLabel(); drawTrack()
}
/* przewijanie palcem: własna obsługa zamiast suwaka przeglądarki; rysunek osi od razu, mapa najwyżej co 90 ms */
let scrub = null, heavyT = 0, heavyAt = 0; const trk = document.querySelector(".track"), bub = $("t-bub");
function heavy() { if (heavyT) return; heavyT = setTimeout(() => { heavyT = 0; heavyAt = performance.now(); if (mode === "hist") { recompute(); refreshAlerts() } }, Math.max(0, 90 - (performance.now() - heavyAt))) }
function bubble(x, w, txt) { bub.hidden = false; bub.textContent = txt; const h = bub.offsetWidth / 2; bub.style.transform = `translateX(${Math.round(Math.max(h, Math.min(w - h, x)) - h)}px)` }
function scrubTo(cx0) {
  const w = scrub.w, x = Math.max(0, Math.min(w, cx0 - scrub.left - scrub.off)), [a, b] = trange(), f = x / w; scrub.live = f > .985;
  if (scrub.live) { bubble(w, w, "Na żywo"); if (mode === "hist") { histTime = b; setLabel(); drawTrack() } return }
  if (!enterHist(a + (b - a) * f, true)) { scrub = null; bub.hidden = true; return }
  $("t-range").value = Math.round(f * 1000); bubble(x, w, hm(histTime)); heavy()
}
trk.addEventListener("pointerdown", e => {
  if (e.button || scrub) return; e.preventDefault(); stopPlay(); const r = trk.getBoundingClientRect(), [a, b] = trange(), cur = (mode === "hist" ? (histTime - a) / (b - a) : 1) * r.width, dx = e.clientX - r.left - cur;
  scrub = { id: e.pointerId, left: r.left, w: r.width, off: Math.abs(dx) < 24 ? dx : 0, x: e.clientX, raf: 0, live: mode === "live" }; tfix = tfix || Date.now();
  try { trk.setPointerCapture(e.pointerId) } catch (_) { } trk.classList.add("on"); document.body.classList.add("scrub"); if (!scrub.off || mode === "hist") scrubTo(e.clientX)
});
trk.addEventListener("pointermove", e => { if (!scrub || e.pointerId !== scrub.id) return; scrub.x = e.clientX; if (!scrub.raf) scrub.raf = requestAnimationFrame(() => { if (!scrub) return; scrub.raf = 0; scrubTo(scrub.x) }) });
function scrubEnd(e) {
  if (!scrub || e.pointerId !== scrub.id) return; cancelAnimationFrame(scrub.raf); if (e.type === "pointerup" && e.clientX !== scrub.x) scrubTo(e.clientX); const lv = !scrub || scrub.live; scrub = null; trk.classList.remove("on"); document.body.classList.remove("scrub"); bub.hidden = true;
  if (pendHist) { const j = pendHist; pendHist = null; putHist(j); computeBars() }
  if (lv) goLive(); else { clearTimeout(heavyT); heavyT = 0; recompute(); refreshAlerts(); setLabel(); drawTrack() }
  loadHistory()
}
for (const t of ["pointerup", "pointercancel", "lostpointercapture"]) trk.addEventListener(t, scrubEnd);
// klawiatura: strzałki na suwaku
$("t-range").addEventListener("input", e => { const v = +e.target.value; if (v >= 998) { goLive(); return } stopPlay(); tfix = tfix || Date.now(); const [a, b] = trange(); if (enterHist(a + (b - a) * v / 1000, true)) heavy() });
$("t-live").onclick = goLive; $("hist-back").onclick = goLive;
$("t-hours").onchange = e => { hist.hours = +e.target.value; store.set("hours2", hist.hours); hist.loadedAt = 0; loadHistory(true) };
let playing = false, lastPT = 0, lastFull = 0;
const playIcon = '<svg viewBox="0 0 16 16"><path fill="currentColor" d="M4 2.5v11l9-5.5z"/></svg>', pauseIcon = '<svg viewBox="0 0 16 16"><path fill="currentColor" d="M3.5 2.5h3v11h-3zm6 0h3v11h-3z"/></svg>';
function stopPlay() { playing = false; $("t-play").innerHTML = playIcon; $("t-play").setAttribute("aria-label", "Odtwórz historię") }
function playStep(ts) {
  if (!playing) return;
  const dt = lastPT ? Math.min(100, ts - lastPT) : 0; lastPT = ts;
  const [a2, b2] = trange(); histTime += dt * +$("t-speed").value;
  if (histTime >= b2 - 30000) { goLive(); return }
  $("t-range").value = Math.round((histTime - a2) / (b2 - a2) * 1000);
  if (ts - lastFull > 350) { lastFull = ts; recompute(); refreshAlerts(); setLabel(); drawTrack() }
  requestAnimationFrame(playStep)
}
$("t-play").onclick = async () => {
  if (playing) { stopPlay(); return }
  await loadHistory();
  if (!hist.snaps.length) { enterHist(0); return }
  const [a, b] = trange(); if (mode === "live" || histTime >= b - 60000) enterHist(Math.max(a, hist.snaps[0][0]));
  $("t-play").innerHTML = pauseIcon; $("t-play").setAttribute("aria-label", "Zatrzymaj odtwarzanie");
  playing = true; lastPT = 0; requestAnimationFrame(playStep)
};
new ResizeObserver(() => drawTrack()).observe($("t-canvas"));
setInterval(() => { if (scrub) return; computeBars(); drawTrack(); if (mode === "hist") setLabel() }, 30000);
let toastT; function toast(msg) { const t = $("toast"); t.textContent = msg; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => t.hidden = true, 4000) }

/* ---------- powiadomienia w tle (Web Push) ---------- */
const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const pushOK = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
const PREFS = ["inPL", "near", "toward", "border", "rcb", "news"];
const savedPrefs = store.get("prefs", {}), calm = !store.get("calm23", false); if (calm) { savedPrefs.border = false; savedPrefs.news = false } for (const k of PREFS) if (savedPrefs[k] === false) $("p-" + k).checked = false;
const prefs = () => ({ thr, ...Object.fromEntries(PREFS.map(k => [k, $("p-" + k).checked])) });
function pushStatus(text, cls = "") { const p = $("push-status"); p.textContent = text; p.className = "note " + cls }
const b64ToU8 = s => { const p = "=".repeat((4 - s.length % 4) % 4), b = atob((s + p).replace(/-/g, "+").replace(/_/g, "/")); return Uint8Array.from(b, c => c.charCodeAt(0)) };
async function post(path, data) { const r = await fetch(WORKER + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) }); const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || "HTTP " + r.status); return j }
async function currentSub() { return swReg ? swReg.pushManager.getSubscription() : null }
const PUSH_ALLOW = isIOS ? "Otwórz Ustawienia iPhone’a, Powiadomienia, Strażnik i włącz „Zezwalaj”." : "Stuknij ikonę obok adresu strony, potem Uprawnienia, Powiadomienia i „Zezwól”.";
async function showPushState() {
  const sub = await currentSub().catch(() => null), last = store.get("pushTest", 0);
  $("push-on").hidden = !!sub; $("push-test").hidden = !sub; $("push-off").hidden = !sub; $("push-test").classList.toggle("pri", !last);
  if (!sub) return;
  if (Notification.permission !== "granted") pushStatus("Powiadomienia są zablokowane w ustawieniach przeglądarki. " + PUSH_ALLOW, "bad");
  else pushStatus(last ? `Włączone. Ostatni udany test: ${new Date(last).toLocaleString("pl-PL", { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" })}.` : "Włączone, ale jeszcze niesprawdzone na tym telefonie. Wyślij testowe powiadomienie.", last ? "ok" : "");
  post("/api/subscribe", { subscription: sub.toJSON(), prefs: prefs() }).catch(() => { })   // odnawia zapis, gdyby serwer go zgubił
}
async function initPush() {
  if (!WORKER) { $("push-on").disabled = true; pushStatus("Serwer powiadomień nie jest jeszcze skonfigurowany. Ostrzeżenia działają tylko przy otwartej stronie."); return }
  if (isIOS && !standalone) { $("ios-howto").hidden = false; $("push-on").disabled = true; pushStatus("Na iPhonie powiadomienia w tle działają tylko po dodaniu aplikacji do ekranu początkowego (iOS 16.4 lub nowszy)."); return }
  if (!pushOK) { $("push-on").disabled = true; pushStatus("Ta przeglądarka nie obsługuje powiadomień w tle. Na Androidzie użyj Chrome, na iPhonie dodaj stronę do ekranu początkowego."); return }
  await showPushState()
}
function pushError(e) {
  const msg = String(e && (e.message || e) || "");
  if (e && e.name === "NotAllowedError") return "Przeglądarka zablokowała powiadomienia dla tej strony. Zezwól na nie w ustawieniach strony (ikona kłódki obok adresu).";
  if (/push service|AbortError|registration failed/i.test(msg) || (e && e.name === "AbortError")) {
    if (navigator.brave) return "Brave domyślnie wyłącza usługę powiadomień. Wejdź w brave://settings/privacy, włącz „Use Google services for push messaging”, uruchom przeglądarkę ponownie i spróbuj jeszcze raz. Możesz też użyć Chrome.";
    return "Przeglądarka nie połączyła się ze swoją usługą powiadomień (błąd po stronie przeglądarki, nie serwera). Najczęstsze przyczyny: przeglądarka Brave lub Opera, telefon bez usług Google (np. Huawei), tryb incognito albo oszczędzanie danych/VPN blokujące usługi Google. Spróbuj w zwykłym oknie Chrome lub Firefoksa.";
  }
  return "Nie udało się włączyć powiadomień: " + msg
}
async function subscribeOnce(key) {
  try { return await swReg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToU8(key) }) }
  catch (e) {
    // stara subskrypcja z innym kluczem albo chwilowy błąd usługi: wyczyść i spróbuj raz jeszcze
    const old = await swReg.pushManager.getSubscription().catch(() => null); if (old) await old.unsubscribe().catch(() => { });
    await new Promise(r => setTimeout(r, 1500));
    return swReg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToU8(key) })
  }
}
$("push-on").onclick = async () => {
  const b = $("push-on"); b.disabled = true; pushStatus("Włączanie…");
  try {
    const perm = await Notification.requestPermission();
    if (perm !== "granted") { pushStatus("Nie zezwolono na powiadomienia. Zmień to w ustawieniach przeglądarki dla tej strony.", "bad"); return }
    swReg = swReg || await navigator.serviceWorker.ready;
    const { key } = await fetchJSON(WORKER + "/api/vapid");
    const sub = await subscribeOnce(key);
    await post("/api/subscribe", { subscription: sub.toJSON(), prefs: prefs() });
    await showPushState(); toast("Powiadomienia w tle włączone.");
  } catch (e) { pushStatus(pushError(e), "bad") } finally { b.disabled = false }
};
// test krok po kroku: zgoda, zapis na serwerze, wysyłka i potwierdzenie, że telefon naprawdę odebrał sygnał
let pushGot = null; if ("serviceWorker" in navigator) navigator.serviceWorker.addEventListener("message", e => { if (e.data && e.data.type === "push" && pushGot) pushGot(e.data) });
$("push-test").onclick = async () => {
  const b = $("push-test"), box = $("push-chk"), steps = []; b.disabled = true; box.hidden = false; pushStatus("Sprawdzam…");
  const draw = () => box.innerHTML = steps.map(s => `<li class="${s.k}"><b>${s.t}</b>${s.d ? `<span>${esc(s.d)}</span>` : ""}</li>`).join("");
  const step = t => { const s = { t, k: "run" }; steps.push(s); draw(); return (ok, d) => { s.k = ok ? "ok" : "bad"; s.d = d; draw(); return ok } };
  const bad = t => pushStatus(t, "bad");
  try {
    let done = step("Zgoda na powiadomienia"); if (!done(Notification.permission === "granted", Notification.permission === "granted" ? "" : PUSH_ALLOW)) return bad("Telefon nie pokaże ostrzeżeń, dopóki nie wyrazisz zgody.");
    done = step("Zapis na serwerze"); let sub = await currentSub();
    const renew = async () => { if (sub) await sub.unsubscribe().catch(() => { }); const { key } = await fetchJSON(WORKER + "/api/vapid"); sub = await subscribeOnce(key); await post("/api/subscribe", { subscription: sub.toJSON(), prefs: prefs() }) };
    try { if (!sub) await renew(); else await post("/api/subscribe", { subscription: sub.toJSON(), prefs: prefs() }) } catch (e) { done(false, pushError(e)); return bad("Serwer nie zapisał tego urządzenia.") } done(true);
    done = step("Wysłanie testu"); const got = new Promise(r => { pushGot = r; setTimeout(() => r(null), 25000) }), send = () => post("/api/test", { endpoint: sub.endpoint });
    try { await send() } catch (e) { try { await renew(); await send() } catch (e2) { done(false, e2.message); return bad("Usługa powiadomień odrzuciła wiadomość. Spróbuj ponownie za kilka minut.") } } done(true);
    done = step("Odbiór na tym urządzeniu"); const m = await got;
    if (!m) { done(false, isIOS ? "Sprawdź połączenie z internetem i tryb skupienia." : "Sprawdź połączenie z internetem i wyłącz oszczędzanie baterii dla Chrome (Ustawienia telefonu, Aplikacje, Chrome, Bateria, „Bez ograniczeń”)."); return bad("Przez 25 sekund telefon nie odebrał sygnału.") }
    if (m.error) { done(false, "Telefon odebrał sygnał, ale nie mógł go pokazać. " + PUSH_ALLOW); return bad("System zablokował pokazanie powiadomienia.") }
    done(true); store.set("pushTest", Date.now()); b.classList.remove("pri");
    pushStatus("Działa: telefon odebrał test. Jeśli nie widać go na ekranie, wyłącz tryb „Nie przeszkadzać” i sprawdź, czy telefon nie wycisza powiadomień " + (isIOS ? "Strażnika." : "przeglądarki."), "ok")
  } catch (e) { bad("Test przerwany: " + (e.message || e)) } finally { pushGot = null; b.disabled = false }
};
$("push-off").onclick = async () => { try { const sub = await currentSub(); if (sub) { await post("/api/unsubscribe", { endpoint: sub.endpoint }).catch(() => { }); await sub.unsubscribe() } pushStatus("Wyłączone na tym urządzeniu."); store.set("pushTest", 0); $("push-chk").hidden = true } catch (e) { pushStatus("Nie udało się wyłączyć: " + e.message, "bad") } showPushState() };
let prefT;
function prefsChanged() {
  store.set("prefs", prefs()); clearTimeout(prefT);
  prefT = setTimeout(async () => { const sub = await currentSub().catch(() => null); if (sub) post("/api/subscribe", { subscription: sub.toJSON(), prefs: prefs() }).then(() => pushStatus("Zapisano ustawienia powiadomień.", "ok")).catch(() => { }) }, 600)
}
for (const k of PREFS) $("p-" + k).onchange = prefsChanged;
if (calm) setTimeout(() => { store.set("calm23", true); prefsChanged() }, 4000);
$("i-thr").onchange = e => { thr = +e.target.value; store.set("thr", thr); recompute(); prefsChanged() };

/* ---------- stan serwera ---------- */
async function checkServer() {
  if (!WORKER) { $("srv").textContent = "Serwer: brak (historia tylko w tej przeglądarce)"; return }
  try {
    const j = await fetchJSON(WORKER + "/api/status");
    const age = j.lastSnapshot ? Math.round((Date.now() - j.lastSnapshot) / 60000) : null;
    if (j.ok === false || (j.error && j.lastRun)) $("srv").textContent = `Serwer: błąd pobierania danych (${j.error}). Historia się nie zapisuje.`;
    else if (age == null) $("srv").textContent = "Serwer: historia jeszcze pusta. Pierwszy zapis w ciągu minuty od wdrożenia.";
    else if (age > 5) $("srv").textContent = `Serwer: ostatni zapis historii ${age} min temu. Zadanie co minutę nie działa.`;
    else $("srv").textContent = `Serwer: działa, historia z ${j.snapshots || "?"} min (ostatni zapis ${age < 1 ? "przed chwilą" : age + " min temu"}).`;
  } catch (e) { $("srv").textContent = "Serwer: brak odpowiedzi (" + (e.message || e) + ")" }
}

/* ---------- motyw ---------- */
const SUN = '<svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="3.2" fill="currentColor"/><g stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><path d="M8 1v1.6M8 13.4V15M1 8h1.6M13.4 8H15M3 3l1.1 1.1M11.9 11.9 13 13M3 13l1.1-1.1M11.9 4.1 13 3"/></g></svg>',
  MOON = '<svg viewBox="0 0 16 16"><path fill="currentColor" d="M10.8 1.6a6.6 6.6 0 1 0 3.6 10.7A5.6 5.6 0 0 1 10.8 1.6z"/></svg>';
function setTheme(t) {
  store.set("theme", t); const dk = t === "dark" || t === "auto" && sysDark.matches; document.documentElement.dataset.theme = dk ? "dark" : "light";
  $("theme-btn").innerHTML = dk ? SUN : MOON; $("theme-btn").title = dk ? "Włącz jasny motyw" : "Włącz ciemny motyw"; $("theme-btn").setAttribute("aria-label", $("theme-btn").title);
  for (const b of $("theme-seg").querySelectorAll("button")) b.setAttribute("aria-pressed", b.dataset.t === t);
  styleBase(); applyLayers(); if (map.hasLayer(streets)) streets.setUrl(streetUrl()); updStreets(); lastAlertsKey = ""; refreshAlerts(); if (live.haveData || mode === "hist") recompute(); drawTrack()
}
$("theme-btn").onclick = () => setTheme(isDark() ? "light" : "dark");
$("theme-seg").addEventListener("click", e => { const b = e.target.closest("button"); if (b) setTheme(b.dataset.t) });
sysDark.addEventListener("change", () => { if (themeSetting() === "auto") setTheme("auto") });

/* ---------- porównanie nocy (20:00–7:00, z zapisu godzinowego na serwerze) ---------- */
let nights = [], nightSel = null, nightsT = 0;
const NH = [20, 21, 22, 23, 0, 1, 2, 3, 4, 5, 6];
/* ---------- o której zwykle latają: średnia z 30 dni, dzień tygodnia × godzina ---------- */
function renderHours(days, today, wh) {
  const S = Array.from({ length: 7 }, () => Array(24).fill(0)), N = Array.from({ length: 7 }, () => Array(24).fill(0));
  for (const d of days) { const w = (new Date(d.day + "T12:00Z").getUTCDay() + 6) % 7; d.hours.forEach((v, h) => { if (d.day === today && h >= wh || v == null) return; S[w][h] += v; N[w][h]++ }) }
  const A = S.map((r, w) => r.map((v, h) => N[w][h] ? v / N[w][h] : null)), H = Array.from({ length: 24 }, (_, h) => { let s = 0, n = 0; for (let w = 0; w < 7; w++) { s += S[w][h]; n += N[w][h] } return n ? s / n : 0 });
  const mx = Math.max(1, ...A.flat()), mn = Math.min(...A.flat().filter(v => v != null)), top = H.indexOf(Math.max(...H)), low = H.indexOf(Math.min(...H)), D = ["pn", "wt", "śr", "cz", "pt", "so", "nd"], DL = ["poniedziałek", "wtorek", "środa", "czwartek", "piątek", "sobota", "niedziela"];
  $("hr").innerHTML = `<p class="ngh">Najwięcej obiektów jest zwykle około ${top}:00, najmniej około ${low}:00.</p><div class="hrg" role="img" aria-label="Średnia liczba obiektów według dnia tygodnia i godziny">${A.map((r, w) => `<span>${D[w]}</span>${r.map((v, h) => `<i style="--v:${v == null ? 0 : Math.round(6 + 94 * (v - mn) / Math.max(1, mx - mn))}%" title="${DL[w]}, ${h}:00: ${v == null ? "brak danych" : "średnio " + Math.round(v)}"></i>`).join("")}`).join("")}<span></span>${[0, 6, 12, 18].map(h => `<em style="grid-column:${h + 2}/span 6">${h}:00</em>`).join("")}</div><p class="lgh"><span>średnio ${Math.round(mn)}</span><i></i><span>${Math.round(mx)} naraz</span></p>`
}
async function loadNights() {
  if (!WORKER || Date.now() - nightsT < 10 * 60000) return;
  try {
    const days = (await fetchJSON(WORKER + "/api/stats?days=30", 30000)).days, by = new Map(days.map(d => [d.day, d])), now = new Date();
    const wh = +now.toLocaleString("en-GB", { hour: "2-digit", hourCycle: "h23", timeZone: "Europe/Warsaw" }), today = now.toLocaleDateString("sv-SE", { timeZone: "Europe/Warsaw" });
    const hourOf = t => +new Date(t).toLocaleString("en-GB", { hour: "2-digit", hourCycle: "h23", timeZone: "Europe/Warsaw" });
    renderHours(days, today, wh);
    nights = [];
    for (const d of days) {
      const pv = new Date(Date.parse(d.day + "T12:00Z") - 864e5).toISOString().slice(0, 10), p = by.get(pv); if (!p) continue;
      const on = d.day === today && wh < 7, H = [...p.hours.slice(20), ...d.hours.slice(0, 7)], n = on ? 4 + wh + 1 : 11, v = H.slice(0, n);
      // minimum dobowe znamy z godziną: jeśli wypadło w nocy, jest dokładne; jeśli nie, noc była co najmniej tak daleko
      const M = [[p.minD, h => h >= 20], [d.minD, h => h < 7]].filter(x => x[0]), hit = M.filter(([m, f]) => f(hourOf(m.t))).map(x => x[0].d), lo = M.length ? Math.min(...M.map(x => x[0].d)) : null, best = hit.length ? Math.min(...hit) : null;
      nights.push({ day: d.day, pv, v, on, avg: v.reduce((a, b) => a + b, 0) / v.length, peak: Math.max(...v), ph: NH[v.indexOf(Math.max(...v))], best, lo, part: p.coverage < .9 || (d.day !== today && d.coverage < .9) })
    }
    nights = nights.slice(-14); nightsT = Date.now(); renderNights()
  } catch (e) { $("ng").innerHTML = '<span class="empty">Nie udało się pobrać zapisu nocy. Spróbuj za chwilę.</span>' }
}
const med = a => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2 };
function renderNights() {
  if (!nights.length) { $("ng").innerHTML = '<span class="empty">Porównanie pojawi się, gdy serwer zapisze dwie pełne doby.</span>'; return }
  const N = nights.find(n => n.day === nightSel) || nights[nights.length - 1], O = nights.filter(n => n !== N && !n.on), last = N === nights[nights.length - 1], dm = s => s.slice(8) + "." + s.slice(5, 7);
  $("ng-n").textContent = `${dm(N.pv)}/${dm(N.day)}`;
  const calmer = O.filter(o => o.avg > N.avg).length, who = N.on ? "Ta noc jest" : last ? "Ostatnia noc była" : "Ta noc była", half = calmer >= O.length / 2;
  const head = !O.length ? "Brak innych nocy do porównania." : calmer === O.length ? `${who} najspokojniejsza z ${O.length + 1}.` : !calmer ? `${who} najcięższa z ${O.length + 1}.` : half ? `${who} spokojniejsza niż ${calmer} z ${O.length} innych.` : `${who} cięższa niż ${O.length - calmer} z ${O.length} innych.`;
  const W = 340, H = 92, mx = Math.max(1, ...nights.map(n => n.avg)), bw = W / nights.length;
  let s = `<svg viewBox="0 0 ${W} ${H}" role="group" aria-label="Średnia liczba obiektów naraz, noc po nocy">`;
  nights.forEach((n, i) => { const h = Math.max(2, 66 * n.avg / mx), x = i * bw; s += `<g data-n="${n.day}" tabindex="0" role="button" aria-label="Noc ${dm(n.pv)}/${dm(n.day)}: średnio ${Math.round(n.avg)} obiektów"${n === N ? ' class="on"' : ""}><rect x="${x}" y="0" width="${bw}" height="${H}" fill="transparent"/><rect class="b" x="${x + 2}" y="${74 - h}" width="${bw - 4}" height="${h}"/><text x="${x + bw / 2}" y="${70 - h}" text-anchor="middle">${n === N ? Math.round(n.avg) : ""}</text><text x="${x + bw / 2}" y="88" text-anchor="middle">${n.day.slice(8)}</text></g>` });
  s += "</svg>";
  const usual = NH.map((_, i) => { const v = O.map(o => o.v[i]).filter(x => x != null); return v.length ? med(v) : 0 }), my = Math.max(1, ...usual, ...N.v), X = i => 22 + i * (W - 32) / 10, Y = v => 86 - 76 * v / my, pl = a => a.map((v, i) => `${X(i).toFixed(1)},${Y(v).toFixed(1)}`).join(" ");
  const c = `<svg viewBox="0 0 ${W} 104" role="img" aria-label="Liczba obiektów godzina po godzinie"><polygon class="u" points="${X(0)},86 ${pl(usual)} ${X(10)},86"/><polyline class="n" points="${pl(N.v)}"/><text x="0" y="14">${Math.round(my)}</text>${NH.map((h, i) => i % 2 ? "" : `<text x="${X(i)}" y="101" text-anchor="middle">${h}:00</text>`).join("")}</svg>`;
  const kmT = n => n.best != null && n.best <= n.lo ? (n.best < 1 ? "nad Polską" : n.best + " km") : n.best != null ? `${n.lo}–${n.best} km` : n.lo != null ? `dalej niż ${n.lo} km` : "—";
  $("ng").innerHTML = `<p class="ngh">${head}</p>${s}<p class="note">Słupek to średnia liczba obiektów naraz między 20:00 a 7:00. Stuknij, żeby wybrać noc.${N.part ? " Z tej nocy zapis jest niepełny." : ""}</p>
    <table class="ngt"><tr><th></th><th>${last && !N.on ? "ostatnia noc" : "ta noc"}</th><th>zwykle</th></tr><tr><td>Najwięcej naraz</td><td>${N.peak}</td><td>${O.length ? Math.round(med(O.map(o => o.peak))) : "—"}</td></tr><tr><td>Szczyt ataku</td><td>${N.peak ? "ok. " + N.ph + ":00" : "—"}</td><td>ok. ${NH[usual.indexOf(Math.max(...usual))]}:00</td></tr><tr><td>Najbliżej Polski</td><td colspan="2">${kmT(N)}</td></tr></table>
    ${c}<p class="lgn"><span><i class="n"></i>wybrana noc</span><span><i class="u"></i>zwykła noc</span></p>`
}
$("ng").addEventListener("click", e => { const g = e.target.closest("[data-n]"); if (g) { nightSel = g.dataset.n; renderNights() } });
$("ng").addEventListener("keydown", e => { const g = e.target.closest("[data-n]"); if (g && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); nightSel = g.dataset.n; renderNights(); $("ng").querySelector(".on").focus() } });

/* ---------- statystyki 7/14/30 dni i mapa cieplna ---------- */
let stats = null, stDays = +store.get("stDays", 7), heatOn = !!store.get("heatOn", false);
const ST_TYPES = [["uav", "Drony uderzeniowe"], ["missile", "Pociski manewrujące"], ["ballistic", "Balistyczne"], ["kab", "Bomby KAB"], ["other", "Inne (zwiad, FPV, MiG-31K…)"]];
const stColor = k => k === "other" ? "#8fb8a0" : TM(k).c;
async function loadStats() {
  if (!WORKER) { $("st-note").textContent = "Statystyki są dostępne, gdy działa serwer aplikacji."; return }
  try { stats = await fetchJSON(`${WORKER}/api/stats?days=${stDays}`, 30000); renderStats7(); drawHeat() } catch (e) { $("st-note").textContent = "Nie udało się pobrać statystyk (" + (e.message || e) + ")." }
}
function renderStats7() {
  if (!stats) return; const days = stats.days || [];
  for (const b of $("st-range").querySelectorAll("button")) b.setAttribute("aria-pressed", +b.dataset.d === stDays);
  const sum = k => days.reduce((a, d) => a + (k === "other" ? Object.entries(d.types).filter(([t]) => !["uav", "missile", "ballistic", "kab"].includes(t)).reduce((x, [, v]) => x + v, 0) : d.types[k] || 0), 0);
  const best = days.filter(d => d.minD).sort((a, b) => a.minD.d - b.minD.d)[0];
  const pl = days.flatMap(d => d.pl || []);
  $("st-n").textContent = days.length ? `${days.length} ${days.length === 1 ? "dzień" : "dni"} z danymi` : "brak danych";
  $("st-kpi").innerHTML = [[sum("uav"), "drony", TM("uav").c], [sum("missile"), "pociski manewr.", TM("missile").c], [sum("ballistic"), "balistyczne", TM("ballistic").c], [sum("kab"), "bomby KAB", TM("kab").c],
    [best ? (best.minD.d < 1 ? "nad RP" : best.minD.d + " km") : "—", "najbliżej RP" + (best ? " · " + best.day.slice(8, 10) + "." + best.day.slice(5, 7) : ""), "var(--radar)"], [pl.length, "zdarzenia w Polsce", "#f26b00"]]
    .map(([v, l, c]) => `<div class="kpi" style="--c:${c}"><b>${v}</b><span>${l}</span></div>`).join("");
  // słupki dzienne, warstwy wg typu
  const W = 340, H = 150, P = 22, all = [], start = new Date(Date.now() - (stDays - 1) * 864e5);
  for (let i = 0; i < stDays; i++) { const d = new Date(start.getTime() + i * 864e5).toLocaleDateString("sv-SE", { timeZone: "Europe/Warsaw" }); all.push(days.find(x => x.day === d) || { day: d, types: {}, coverage: 0 }) }
  const val = (d, k) => k === "other" ? Object.entries(d.types).filter(([t]) => !["uav", "missile", "ballistic", "kab"].includes(t)).reduce((x, [, v]) => x + v, 0) : d.types[k] || 0;
  const max = Math.max(5, ...all.map(d => ST_TYPES.reduce((a, [k]) => a + val(d, k), 0)));
  const bw = (W - P) / all.length;
  let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Liczba obiektów na dobę">`;
  for (const f of [.5, 1]) { const y = H - 16 - (H - 26) * f; svg += `<line x1="${P}" x2="${W}" y1="${y}" y2="${y}" stroke="currentColor" stroke-opacity=".12"/><text x="0" y="${y + 3}">${Math.round(max * f)}</text>` }
  all.forEach((d, i) => {
    let y = H - 16; const x = P + i * bw + bw * .15, w = bw * .7;
    for (const [k] of ST_TYPES) { const v = val(d, k); if (!v) continue; const h = (H - 26) * v / max; y -= h; svg += `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="1.5" fill="${stColor(k)}"><title>${d.day}: ${v}</title></rect>` }
    if (d.coverage && d.coverage < .9) svg += `<text x="${x + w / 2}" y="${y - 3}" text-anchor="middle">~</text>`;
    if (stDays <= 14 || i % 3 === 0) svg += `<text x="${x + w / 2}" y="${H - 4}" text-anchor="middle">${d.day.slice(8, 10)}.${d.day.slice(5, 7)}</text>`;
  });
  $("st-days").innerHTML = svg + "</svg>";
  $("st-lg").innerHTML = ST_TYPES.map(([k, n]) => `<span><i style="background:${stColor(k)}"></i>${n}</span>`).join("");
  // pora ataków: średnio, ile obiektów naraz w danej godzinie
  const hrs = Array(24).fill(0), cnt = days.filter(d => d.coverage > .05).length || 1;
  for (const d of days) if (d.coverage > .05) d.hours.forEach((v, h) => hrs[h] += v / cnt);
  const hm2 = Math.max(1, ...hrs); let s2 = `<svg viewBox="0 0 ${W} 80" role="img" aria-label="Aktywność w ciągu doby">`;
  hrs.forEach((v, h) => { const x = h * (W / 24), hh = 58 * v / hm2; s2 += `<rect x="${x + 1.5}" y="${62 - hh}" width="${W / 24 - 3}" height="${Math.max(1, hh)}" rx="1.5" fill="${v >= hm2 * .66 ? "#ff3b4e" : P().acc}" fill-opacity="${.35 + .65 * v / hm2}"><title>${h}:00 – średnio ${v.toFixed(1)} naraz</title></rect>`; if (h % 3 === 0) s2 += `<text x="${x + W / 48}" y="76" text-anchor="middle">${h}</text>` });
  $("st-hours").innerHTML = s2 + "</svg>";
  $("st-pl").innerHTML = pl.length ? `<div class="pld"><b>Zdarzenia w Polsce w tym okresie</b>${pl.slice(0, 12).map(x => `<a class="nw hit" style="--c:${(INC[x.kind] || INC.debris).c}" href="${esc(x.link)}" target="_blank" rel="noopener"><span class="nk">${incIcon(x.kind || "debris")}</span><b>${esc(x.title)}</b><span>${dt(x.t)}${x.place ? ` · <span class="pin">${esc(x.place)}</span>` : ""}</span></a>`).join("")}</div>` : "";
  const partial = days.filter(d => d.coverage < .9).length;
  $("st-note").textContent = `Statystyki liczy serwer z zapisu co minutę i przechowuje 90 dni. ${partial ? "Dni oznaczone „~” mają niepełne dane (serwer działa od 20.11). " : ""}Liczba dronów to suma największych zgłoszonych grup każdego śledzonego obiektu, więc jest przybliżona.`;
}
$("st-range").addEventListener("click", e => { const b = e.target.closest("button[data-d]"); if (!b) return; stDays = +b.dataset.d; store.set("stDays", stDays); loadStats() });
// mapa cieplna: osobna warstwa canvas pod radarem, przerysowywana po przesunięciu mapy
map.createPane("heat"); map.getPane("heat").style.zIndex = 420; map.getPane("heat").style.pointerEvents = "none";
const hcv = document.createElement("canvas"); map.getPane("heat").appendChild(hcv); const hcx = hcv.getContext("2d");
hcv.style.filter = "blur(5px)"; hcv.style.opacity = ".9";
function drawHeat() {
  const sz = map.getSize(), d = Math.min(2, devicePixelRatio || 1); const q = heatOn ? 200 : 0; hcv.width = (sz.x + 2 * q) * d; hcv.height = (sz.y + 2 * q) * d; hcv.style.width = sz.x + 2 * q + "px"; hcv.style.height = sz.y + 2 * q + "px";
  L.DomUtil.setPosition(hcv, map.containerPointToLayerPoint([-q, -q])); hcx.setTransform(d, 0, 0, d, q * d, q * d); hcx.clearRect(-q, -q, sz.x + 2 * q, sz.y + 2 * q);
  if (!heatOn || !stats || !stats.heat || !stats.heat.length) return;
  const c = stats.cell || .25, max = Math.log(1 + stats.heat[0][2]);
  for (const [a, b, v] of stats.heat) {
    const p1 = map.latLngToContainerPoint([(a + 1) * c, b * c]), p2 = map.latLngToContainerPoint([a * c, (b + 1) * c]);
    if (p2.x < -q || p1.x > sz.x + q || p2.y < -q || p1.y > sz.y + q) continue;
    const f = Math.log(1 + v) / max;
    hcx.fillStyle = `rgba(${255},${Math.round(210 - 170 * f)},${Math.round(60 - 20 * f)},${.12 + .55 * f})`;
    hcx.fillRect(p1.x, p1.y, p2.x - p1.x + .5, p2.y - p1.y + .5)
  }
}
map.on("moveend zoomend resize", drawHeat);
$("heat-on").checked = heatOn; $("heat-on").onchange = e => { heatOn = e.target.checked; store.set("heatOn", heatOn); if (heatOn && !stats) loadStats(); drawHeat() };

/* ---------- samoloty wojskowe (ADS-B) ---------- */
const JETS = { tank: flat("plane"), cargo: flat("plane"), isr: flat("plane", '<circle fill="currentColor" stroke="var(--c,#1b1147)" stroke-width="2.5" cx="32" cy="41" r="8"/>'), fight: flat("mig31k"), heli: flat("heli", '<g class="rotor"><path stroke="currentColor" stroke-width="3.500" stroke-linecap="round" d="M14 7l36 36M50 7 14 43"/></g>') };
const JET = k => `<svg viewBox="0 0 64 64">${JETS[k] || JETS.cargo}</svg>`;
const MIL_KIND = [[/^(K35R|KC35|KC46|K46|A332|MRTT|A3ST|KC10|DC10|KC30)/, "tankowiec", "#4f9dff", "tank"], [/^(E3TF|E3CF|E6|E7|E737|RC35|R135|E8|GLF5|P8|P3|RQ4|Q4|MQ9|CL60|RQ1|B350|PC12|SIRA)/, "rozpoznanie", "#b77bff", "isr"],
  [/^(C17|C5M|C130|C30J|A400|C295|C27J|CN35|AN|IL76|A124|B762)/, "transport", "#2ec4b6", "cargo"], [/^(F|EUFI|TYPH|RFAL|GRIP|JAS|HAWK|M346|L39|T38)/, "myśliwiec / szkolny", "#ff8a3d", "fight"], [/^(H60|UH|CH47|NH90|EC|AS|H64|AH|MI)/, "śmigłowiec", "#ffd166", "heli"]];
const milKind = a => { for (const [re, n, c, j] of MIL_KIND) if (re.test(a.t || "")) return { n, c, j }; return { n: "wojskowy", c: "#9db4d9", j: "cargo" } };
let milState = { ac: [], trails: {} }, milOn = store.get("milOn", true) !== false; const milLayer = L.layerGroup().addTo(map), milMk = new Map();
$("mil-on").checked = milOn; $("mil-on").onchange = e => { milOn = e.target.checked; store.set("milOn", milOn); renderMil() };
const milPos = (a, now) => { if (!a.gs || a.trk == null) return [a.lat, a.lon]; const h = Math.min(90, Math.max(0, (now - (a.ts || milState.t)) / 1000)) / 3600; return move([a.lat, a.lon], a.trk, a.gs * 1.852 * h) };
function renderMil() {
  const now = Date.now(), list = (milState.ac || []).filter(a => inPL([a.lat, a.lon])).map(a => ({ ...a, k: milKind(a), dist: 0 })).sort((a, b) => (b.alt || 0) - (a.alt || 0));
  $("mil-n").textContent = list.length ? list.length + " nad Polską" : "brak";
  const down = SNL.milDown(milState, now); $("mil-sec").hidden = down; document.querySelector('[data-ly="mil"]').parentElement.hidden = down; if ($("lg-mil")) $("lg-mil").hidden = down;
  if (down) list.length = 0;
  $("mil").innerHTML = list.length ? list.slice(0, 20).map(a => `<button class="mi" data-h="${esc(a.h)}" style="--mc:${a.k.c}">${a.ph && a.ph.src ? `<img class="mth" src="${esc(a.ph.src)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<span class="ic">${JET(a.k.j)}</span>`}<b>${esc(a.cs || a.r || a.h.toUpperCase())}</b><span class="d">${a.alt != null ? Math.round(a.alt * .3048).toLocaleString("pl-PL") + " m" : ""}</span><span>${esc(a.d || a.t || "")} · ${a.k.n}${a.gs ? " · " + Math.round(a.gs * 1.852) + " km/h" : ""}</span></button>`).join("") : '<span class="empty">Brak samolotów wojskowych nadających pozycję nad Polską.</span>';
  const seen = new Set();
  if (milOn) for (const a of list) {
    seen.add(a.h); const html = `<div class="mil" style="--mc:${a.k.c};--r:${Math.round(a.trk || 0)}deg">${JET(a.k.j)}<em>${esc(a.cs || a.t || "MIL")}${a.alt != null ? " · FL" + Math.round(a.alt / 100) : ""}</em></div>`;
    let mk = milMk.get(a.h);
    if (!mk) { mk = L.marker(milPos(a, now), { keyboard: false, zIndexOffset: 900, icon: L.divIcon({ className: "", html, iconSize: [30, 30], iconAnchor: [15, 15] }) }).on("click", () => open3d("mil:" + a.h)).addTo(milLayer); milMk.set(a.h, mk) }
    else if (mk._h !== html) mk.setIcon(L.divIcon({ className: "", html, iconSize: [30, 30], iconAnchor: [15, 15] }));
    mk._h = html; mk._a = a;
  }
  for (const [h, mk] of milMk) if (!seen.has(h)) { milLayer.removeLayer(mk); milMk.delete(h) }
}
$("mil").addEventListener("click", e => { const b = e.target.closest(".mi"); if (!b) return; const mk = milMk.get(b.dataset.h); if (mk) { userMoved = true; if (mobile()) setSheet("peek"); map.flyTo(mk.getLatLng(), Math.max(map.getZoom(), 7), { duration: .8 }); open3d("mil:" + b.dataset.h) } });
// płynny ruch samolotów i ich ślady (rysowane w klatce radaru)
function drawMil(PP) {
  if (!milOn || !milState.ac) return; const now = Date.now();
  for (const a of milState.ac) {
    const mk = milMk.get(a.h); if (!mk) continue; const pos = milPos(a, now); mk.setLatLng(pos);
    const tr = (milState.trails || {})[a.h] || []; if (tr.length < 1) continue;
    const pts = tr.map(p => map.latLngToContainerPoint([p[1], p[2]])); pts.push(map.latLngToContainerPoint(pos));
    cx.beginPath(); cx.moveTo(pts[0].x, pts[0].y); for (const q of pts) cx.lineTo(q.x, q.y);
    cx.strokeStyle = milKind(a).c; cx.globalAlpha = .55; cx.lineWidth = 1.6; cx.setLineDash([5, 4]); cx.stroke(); cx.setLineDash([]); cx.globalAlpha = 1
  }
}
async function pollMil() { if (!WORKER) { $("mil").innerHTML = '<span class="empty">Dostępne, gdy działa serwer aplikacji.</span>'; return } try { milState = await fetchJSON(WORKER + "/api/mil"); renderMil() } catch (e) { } }

/* ---------- moja lokalizacja: odległość najbliższego obiektu ode mnie ---------- */
let me = store.get("me", null), meRadius = +store.get("meRadius", 150); const meLayer = L.layerGroup().addTo(map);
let places = store.get("places", []), pick = false; const plcLayer = L.layerGroup().addTo(map);
/* ---------- co leci wokół: tarcza z kierunkami od wybranego miejsca ---------- */
let skyAt = store.get("skyAt", "");
const DIR_PL = ["północ", "północny wschód", "wschód", "południowy wschód", "południe", "południowy zachód", "zachód", "północny zachód"];
function renderSky() {
  const S = [...(me ? [{ id: "me", n: "Ja", lat: me.lat, lon: me.lon }] : []), ...places]; if (!S.length) S.push({ id: "waw", n: "Warszawa", lat: 52.23, lon: 21.01 });
  const C = S.find(s => s.id === skyAt) || S[0], c0 = [C.lat, C.lon], MX = 1200, rr = d => 128 * Math.sqrt(Math.min(1, d / MX));
  setHTML($("sky-src"), S.length > 1 ? S.map(s => `<button data-s="${esc(s.id)}" aria-pressed="${s === C}">${esc(s.n)}</button>`).join("") : ""); $("sky-src").hidden = S.length < 2; $("sky-n").textContent = S.length < 2 ? "od: " + C.n : "";
  const A = view.filter(o => !o.areaOnly && !o.advisory && o.pos).map(o => ({ o, d: km(c0, o.pos), b: bearingOf(c0, o.pos) })).sort((x, y) => y.d - x.d), n = A[A.length - 1];
  const pt = (b, r) => [150 + Math.sin(b * R) * r, 150 - Math.cos(b * R) * r].map(v => +v.toFixed(1));
  const ring = [100, 300, 600, 1200].map(d => `<circle class="rg" cx="150" cy="150" r="${rr(d).toFixed(1)}"/><text class="rt" x="150" y="${(150 + rr(d) - 4).toFixed(1)}">${d}</text>`).join("");
  const side = ["N", "E", "S", "W"].map((t, i) => { const p = pt(i * 90, 141); return `<text class="rd" x="${p[0]}" y="${p[1] + 5}">${t}</text>` }).join("");
  const wed = n ? (() => { const a = pt(n.b - 14, 128), b = pt(n.b + 14, 128); return `<path class="wd" d="M150 150L${a}A128 128 0 0 1 ${b}z"/>` })() : "";
  setHTML($("sky"), `<svg viewBox="0 0 300 300" role="img" aria-label="Kierunki obiektów od miejsca ${esc(C.n)}">${ring}${wed}${side}${A.map(x => { const p = pt(x.b, rr(x.d)), m = TM(x.o.type); return `<circle class="ob" data-id="${esc(x.o.id)}" cx="${p[0]}" cy="${p[1]}" r="${x === n ? 8 : 6}" fill="${m.c}"><title>${m.n}, ${Math.round(x.d)} km</title></circle>` }).join("")}<circle class="ct" cx="150" cy="150" r="5"/></svg><p class="skyt">${n ? `Najbliżej: <b>${TM(n.o.type).n.toLowerCase()}, ${Math.round(n.d)} km</b>. Kierunek: ${DIR_PL[Math.round(n.b / 45) % 8]}.` : live.haveData ? "Brak obiektów w powietrzu." : "Czekam na dane."}</p>`)
}
$("sky-src").onclick = e => { const b = e.target.closest("[data-s]"); if (b) { skyAt = b.dataset.s; store.set("skyAt", skyAt); renderSky() } };
$("sky").onclick = e => { const b = e.target.closest("[data-id]"); if (b) openObj(b.dataset.id) };
function renderPlaces() {
  if (curTab === "miejsca") renderSky();
  plcLayer.clearLayers(); const act = view.filter(o => !o.areaOnly && !o.advisory && !isDead(o) && o.pos), ready = live.haveData || mode === "hist";
  $("plc-n0").textContent = places.length ? places.length + " z 8" : "";
  setHTML($("plc"), places.map(p => {
    const t = [p.lat, p.lon], near = act.map(o => ({ o, d: km(t, o.pos) })).sort((a, b) => a.d - b.d)[0], inc = act.map(o => ({ o, t: etaTo(o, t) })).filter(x => x.t).sort((a, b) => a.t - b.t)[0], hot = near && near.d < meRadius;
    L.marker(t, { keyboard: false, interactive: false, icon: L.divIcon({ className: "", html: `<div class="plm${hot ? " hot" : ""}"><i></i>${esc(p.n)}</div>`, iconSize: null, iconAnchor: [6, 6] }) }).addTo(plcLayer);
    if (hot && mode === "live") { const c = near.d < meRadius / 2 ? 2 : 1; addEvent(c, `${p.n}: ${TM(near.o.type).n.toLowerCase()} ${Math.round(near.d)} km stąd`, place(near.o) + ".", `plc:${p.id}:${c}:${Math.floor(Date.now() / 36e5)}`, near.o.pos, svgOf(near.o.type)) }
    return `<div class="plr${hot ? " hot" : ""}"><button data-go="${p.id}"><b>${esc(p.n)}</b><b class="d">${near ? Math.round(near.d) + " km" : ready ? "czysto" : "—"}</b><span>${near ? `Najbliżej: ${TM(near.o.type).n.toLowerCase()}, ${esc(place(near.o))}.` : ready ? "Brak obiektów w powietrzu." : "Czekam na dane."}</span>${inc ? `<span class="inc">Leci w tę stronę: ${TM(inc.o.type).n.toLowerCase()}, dolot <b data-eta="${inc.t}">${fmtEta(inc.t)}</b></span>` : near ? "<span>Nic nie leci w tę stronę.</span>" : ""}</button><button class="del" data-del="${p.id}" aria-label="Usuń ${esc(p.n)}">✕</button></div>`
  }).join("") || '<span class="empty">Dodaj dom, pracę albo miejsce bliskich. Zobaczysz, jak daleko jest najbliższy obiekt i czy coś leci w tę stronę.</span>')
}
function addPlace(lat, lon) {
  if (places.length >= 8) { $("plc-st").textContent = "Możesz zapisać 8 miejsc. Usuń któreś, żeby dodać nowe."; return }
  const n = $("plc-n").value.trim() || $("plc-q").value.trim().split(",")[0].slice(0, 24) || "Miejsce " + (places.length + 1);
  places.push({ id: Date.now().toString(36), n, lat: +lat.toFixed(4), lon: +lon.toFixed(4) }); store.set("places", places); $("plc-f").reset(); $("plc-st").textContent = `Zapisano: ${n}.`; renderPlaces();
  userMoved = true; map.flyTo([lat, lon], Math.max(map.getZoom(), 7), { duration: .8 })
}
$("plc-f").onsubmit = async e => {
  e.preventDefault(); const q = $("plc-q").value.trim(), st = $("plc-st"); if (!q) { st.textContent = "Wpisz miejscowość albo wskaż miejsce na mapie."; $("plc-q").focus(); return }
  st.textContent = "Szukam…"; $("plc-add").disabled = true;
  try { const r = await fetchJSON("https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&countrycodes=pl&accept-language=pl&q=" + encodeURIComponent(q)); if (r[0]) addPlace(+r[0].lat, +r[0].lon); else st.textContent = `Nie znaleziono „${q}” w Polsce. Sprawdź pisownię albo wskaż miejsce na mapie.` }
  catch (err) { st.textContent = "Wyszukiwarka adresów nie odpowiada. Wskaż miejsce na mapie." }
  $("plc-add").disabled = false
};
function setPick(on) { pick = on; $("pickbar").hidden = !on; map.getContainer().style.cursor = on ? "crosshair" : ""; if (on) { setRuler(false); map.getContainer().style.cursor = "crosshair"; if (mobile()) setSheet("peek") } else if (mobile()) setSheet("half") }
$("plc-map").onclick = () => setPick(true); $("pick-x").onclick = () => setPick(false);
map.on("click", e => { if (!pick) return; setPick(false); addPlace(e.latlng.lat, e.latlng.lng) });
$("plc").onclick = e => {
  const d = e.target.closest("[data-del]"), g = e.target.closest("[data-go]");
  if (d) { places = places.filter(p => p.id !== d.dataset.del); store.set("places", places); renderPlaces() }
  else if (g) { const p = places.find(x => x.id === g.dataset.go); userMoved = true; if (mobile()) setSheet("peek"); map.flyTo([p.lat, p.lon], Math.max(map.getZoom(), 8), { duration: .8 }) }
};
function renderMe() {
  renderPlaces();
  meLayer.clearLayers(); const box = $("me-info");
  if (!me) { box.textContent = "Lokalizacja wyłączona."; $("me-btn").textContent = "Pokaż moją lokalizację"; $("s-me").parentElement.hidden = true; return }
  $("me-btn").textContent = "Wyłącz lokalizację"; $("s-me").parentElement.hidden = false; if (typeof drawRings === "function" && LY.rings && !ringLayer.getLayers().length) drawRings();
  L.circle([me.lat, me.lon], { radius: meRadius * 1000, color: "#38a8ff", weight: 1, dashArray: "4 6", fill: false, interactive: false }).addTo(meLayer);
  L.marker([me.lat, me.lon], { keyboard: false, interactive: false, icon: L.divIcon({ className: "", html: '<div class="memk"></div>', iconSize: [18, 18], iconAnchor: [9, 9] }) }).addTo(meLayer);
  const act = view.filter(o => !o.areaOnly && !o.advisory && !isDead(o) && o.pos).map(o => ({ o, d: km([me.lat, me.lon], o.pos) })).sort((a, b) => a.d - b.d), n = act[0];
  setStat("s-me", n ? Math.round(n.d) + " km" : "—");
  box.innerHTML = n ? `Najbliżej Ciebie: <b>${esc(TM(n.o.type).n)}</b>, <b>${Math.round(n.d)} km</b> (${esc(place(n.o))}).` : "Brak obiektów w powietrzu.";
  if (n && n.d < meRadius && mode === "live") addEvent(n.d < meRadius / 2 ? 2 : 1, `${TM(n.o.type).n} ${Math.round(n.d)} km od Ciebie`, place(n.o) + ".", "me:" + (n.d < meRadius / 2 ? 2 : 1) + ":" + Math.floor(Date.now() / 36e5), n.o.pos, svgOf(n.o.type));
}
$("me-btn").onclick = () => {
  if (me) { me = null; store.set("me", null); renderMe(); if (typeof drawRings === "function") drawRings(); return }
  if (!navigator.geolocation) { $("me-info").textContent = "Ta przeglądarka nie udostępnia lokalizacji."; return }
  $("me-info").textContent = "Pobieranie lokalizacji…";
  navigator.geolocation.getCurrentPosition(p => { me = { lat: +p.coords.latitude.toFixed(3), lon: +p.coords.longitude.toFixed(3) }; store.set("me", me); renderMe(); userMoved = true; map.flyTo([me.lat, me.lon], 7, { duration: .8 }) },
    e => { $("me-info").textContent = e.code === 1 ? "Nie zezwolono na lokalizację. Zmień to w ustawieniach przeglądarki." : "Nie udało się ustalić lokalizacji." }, { enableHighAccuracy: false, timeout: 15000, maximumAge: 600000 })
};
$("me-r").value = String(meRadius); $("me-r").onchange = e => { meRadius = +e.target.value; store.set("meRadius", meRadius); renderMe() };

/* ---------- grafika do udostępnienia ---------- */
function rr(c, x, y, w, h, r) { c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath() }
async function makeShare(days) {
  let S = stats && stats.days && stDays === days ? stats : null; if (!S && WORKER) try { S = await fetchJSON(`${WORKER}/api/stats?days=${days}`, 30000) } catch (e) { }
  const W = 1080, H = 1350, c = document.createElement("canvas"); c.width = W; c.height = H; const x = c.getContext("2d");
  const g = x.createLinearGradient(0, 0, W, H); g.addColorStop(0, "#3a2a86"); g.addColorStop(1, "#1b1147"); x.fillStyle = g; x.fillRect(0, 0, W, H);
  x.strokeStyle = "rgba(165,148,255,.08)"; x.lineWidth = 2; for (let r = 120; r < 900; r += 120) { x.beginPath(); x.arc(W * .78, H * .32, r, 0, 7); x.stroke() }
  const rg = x.createLinearGradient(0, 0, W, 0); rg.addColorStop(0, "#ff5b6e"); rg.addColorStop(1, "#6a4dff"); x.fillStyle = rg; x.fillRect(0, 0, W, 10);
  x.strokeStyle = "#a594ff"; x.lineWidth = 5; x.beginPath(); x.arc(110, 110, 42, 0, 7); x.stroke(); x.fillStyle = "#ff2d43"; x.beginPath(); x.arc(110, 110, 8, 0, 7); x.fill();
  x.fillStyle = "#ffffff"; x.font = "700 56px 'Onest', sans-serif"; x.fillText("Strażnik", 175, 105); const sw = x.measureText("Strażnik ").width; x.fillText("Nieba", 175 + sw, 105);
  x.fillStyle = "#cfc6f5"; x.font = "500 26px 'Onest', sans-serif";
  const dd = days === 1 ? "Raport dnia · " + new Date().toLocaleDateString("pl-PL") : `Raport z ${days} dni · do ${new Date().toLocaleDateString("pl-PL")}`; x.fillText(dd.toUpperCase(), 175, 145);
  const byDay = new Map((S && S.days || []).map(d => [d.day, d])), ds = Array.from({ length: days }, (_, i) => { const k = new Date(Date.now() - (days - 1 - i) * 864e5).toLocaleDateString("sv-SE", { timeZone: "Europe/Warsaw" }); return byDay.get(k) || { day: k, types: {}, hours: Array(24).fill(0), pl: [] } }), sum = k => ds.reduce((a, d) => a + (d.types[k] || 0), 0);
  const best = ds.filter(d => d.minD).sort((a, b) => a.minD.d - b.minD.d)[0], pl = ds.flatMap(d => d.pl || []);
  const K = [[sum("uav") + sum("recon"), "DRONY", "#ff5b6e"], [sum("missile"), "POCISKI MANEWR.", "#ffb01f"], [sum("ballistic"), "BALISTYCZNE", "#e667ff"], [sum("kab"), "BOMBY KAB", "#f4d93a"], [best ? (best.minD.d < 1 ? "NAD RP" : best.minD.d + " km") : "—", "NAJBLIŻEJ RP", "#a594ff"], [pl.length, "ZDARZENIA W POLSCE", "#ff7a00"]];
  K.forEach(([v, l, col], i) => { const cx2 = 60 + (i % 3) * 330, cy2 = 210 + Math.floor(i / 3) * 190; rr(x, cx2, cy2, 300, 165, 22); x.fillStyle = "rgba(255,255,255,.05)"; x.fill(); x.strokeStyle = "rgba(165,148,255,.18)"; x.lineWidth = 2; x.stroke();
    x.fillStyle = col; x.font = "700 72px 'Onest', sans-serif"; x.fillText(String(v), cx2 + 26, cy2 + 92); x.fillStyle = "#cfc6f5"; x.font = "500 22px 'Onest', sans-serif"; x.fillText(l, cx2 + 28, cy2 + 135) });
  // wykres
  const cy0 = 640, chH = 260; x.fillStyle = "#cfc6f5"; x.font = "600 24px 'Onest', sans-serif"; x.fillText(days === 1 ? "OBIEKTY W POWIETRZU W CIĄGU DOBY" : "OBIEKTY NA DOBĘ", 60, cy0 - 20);
  if (days === 1) { const hrs = (ds[0] && ds[0].hours) || Array(24).fill(0), mx = Math.max(1, ...hrs); hrs.forEach((v, h) => { const bh = (chH - 30) * v / mx, bx = 60 + h * 40; x.fillStyle = v >= mx * .66 ? "#ff5b6e" : "#a594ff"; x.globalAlpha = .35 + .65 * v / mx; rr(x, bx, cy0 + chH - 30 - bh, 30, Math.max(3, bh), 6); x.fill(); x.globalAlpha = 1; if (h % 3 === 0) { x.fillStyle = "#a99ddb"; x.font = "500 20px 'Onest', sans-serif"; x.fillText(h + ":00", bx - 6, cy0 + chH) } }) }
  else { const vals = ds.map(d => Object.values(d.types).reduce((a, b) => a + b, 0)), mx = Math.max(1, ...vals), bw = Math.min(110, 960 / Math.max(1, vals.length)); vals.forEach((v, i) => { const bh = (chH - 30) * v / mx, bx = 60 + i * bw + bw * .15; const gg = x.createLinearGradient(0, cy0 + chH - 30 - bh, 0, cy0 + chH - 30); gg.addColorStop(0, "#ff5b6e"); gg.addColorStop(1, "#7a1220"); x.fillStyle = gg; rr(x, bx, cy0 + chH - 30 - bh, bw * .7, Math.max(3, bh), 8); x.fill(); x.fillStyle = "#a99ddb"; x.font = "500 20px 'Onest', sans-serif"; if (vals.length <= 14 || i % 3 === 0) x.fillText(ds[i].day.slice(8, 10) + "." + ds[i].day.slice(5, 7), bx, cy0 + chH) }) }
  // mapa Polski ze zdarzeniami
  const mx0 = 70, my0 = 945, mw = 390, mh = 300, bb = [49, 54.9, 14.1, 24.2], pr = (la, lo) => [mx0 + (lo - bb[2]) / (bb[3] - bb[2]) * mw, my0 + (bb[1] - la) / (bb[1] - bb[0]) * mh];
  x.beginPath(); for (const poly of G.PL || []) { const r0 = poly[0]; r0.forEach((p, i) => { const [a, b] = pr(p[0], p[1]); i ? x.lineTo(a, b) : x.moveTo(a, b) }); x.closePath() }
  x.fillStyle = "rgba(106,77,255,.9)"; x.fill(); x.strokeStyle = "#ffffff"; x.lineWidth = 4; x.stroke();
  const inc = (newsState.items || []).filter(n => n.impact && n.place && n.t > Date.now() - days * 864e5);
  for (const n of inc) { const [a, b] = pr(n.place.lat, n.place.lon); x.fillStyle = (INC[n.kind] || INC.debris).c; x.beginPath(); x.arc(a, b, 12, 0, 7); x.fill(); x.strokeStyle = "#fff"; x.lineWidth = 3; x.stroke() }
  x.fillStyle = "#cfc6f5"; x.font = "600 24px 'Onest', sans-serif"; x.fillText("ZDARZENIA W POLSCE", 530, 980);
  x.font = "500 24px 'Onest', sans-serif"; let yy = 1025; const uniq = [...new Map([...inc.map(n => [n.place.name, { name: n.place.name, kind: n.kind }]), ...pl.filter(p => p.place).map(p => [p.place, { name: p.place, kind: p.kind }])]).values()].slice(0, 6);
  if (!uniq.length) { x.fillStyle = "#3df0b5"; x.fillText("Brak doniesień o upadkach w Polsce.", 530, yy) }
  for (const n of uniq) { x.fillStyle = (INC[n.kind] || INC.debris).c; x.beginPath(); x.arc(542, yy - 8, 8, 0, 7); x.fill(); x.fillStyle = "#ffffff"; x.fillText(`${n.name} · ${(INC[n.kind] || INC.debris).n.toLowerCase()}`, 562, yy); yy += 42 }
  x.fillStyle = "#a99ddb"; x.font = "500 21px 'Onest', sans-serif"; x.fillText(location.host || "straznik-nieba", 60, H - 62);
  x.font = "400 19px 'Onest', sans-serif"; x.fillText("Dane: NEPTUN, RCB, TVN24/RMF24/Polsat News. Nie jest to oficjalny system ostrzegania.", 60, H - 30);
  return c
}
async function openShare(days) {
  const m = $("share"); m.hidden = false; $("share-img").removeAttribute("src"); $("share-st").textContent = "Tworzenie grafiki…";
  const c = await makeShare(days); const blob = await new Promise(r => c.toBlob(r, "image/png"));
  const url = URL.createObjectURL(blob); $("share-img").src = url; $("share-dl").href = url; $("share-dl").download = `straznik-nieba-${new Date().toISOString().slice(0, 10)}.png`; $("share-st").textContent = "";
  const file = new File([blob], $("share-dl").download, { type: "image/png" });
  $("share-go").hidden = !(navigator.canShare && navigator.canShare({ files: [file] }));
  $("share-go").onclick = () => navigator.share({ files: [file], title: "Strażnik Nieba", text: "Sytuacja w powietrzu przy granicy Polski" }).catch(() => { });
  $("share-cp").onclick = async () => { try { await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]); $("share-st").textContent = "Skopiowano obraz." } catch (e) { $("share-st").textContent = "Kopiowanie obrazu nie jest obsługiwane – użyj „Pobierz”." } };
}
for (const b of document.querySelectorAll("[data-share]")) b.onclick = () => openShare(+b.dataset.share);
$("share-x").onclick = () => { $("share").hidden = true };
$("share").addEventListener("click", e => { if (e.target.id === "share") $("share").hidden = true });

/* ---------- film z nocy ataku ---------- */
const film = { busy: false, url: null, file: null };
function filmMime() {
  if (typeof MediaRecorder === "undefined") return null;
  for (const m of ["video/mp4;codecs=avc1.42E01E", "video/mp4", "video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"]) try { if (MediaRecorder.isTypeSupported(m)) return m } catch (e) { }
  return null
}
async function filmData(hours) {
  let snaps = null;
  if (WORKER) try { const j = await fetchJSON(`${WORKER}/api/history?hours=${hours}`, 30000); if (j.snaps && j.snaps.length > 2) snaps = j.snaps } catch (e) { }
  if (!snaps) snaps = local.snaps.filter(s => s[0] > Date.now() - hours * 3600e3);
  const tracks = new Map(), act = [];
  for (const [t, rows] of snaps) {
    let n = 0;
    for (const r of rows) { const [id, type, lat, lon, , count, f] = r; if (f & 1 || lat == null) continue; n++; let T = tracks.get(id); if (!T) { T = { id, type: TYPES[type] ? type : "unknown", pts: [], count: 0, adv: !!(f & 2) }; tracks.set(id, T) } T.count = Math.max(T.count, count || 1); const l = T.pts[T.pts.length - 1]; if (!l || l[0] !== t) T.pts.push([t, lat, lon]) }
    act.push([t, n])
  }
  for (const T of tracks.values()) { T.d = T.pts.map(p => inPL([p[1], p[2]]) ? 0 : distPL([p[1], p[2]])); T.t0 = T.pts[0][0]; T.t1 = T.pts[T.pts.length - 1][0] }
  // przycięcie do okresu z aktywnością
  const busy = act.filter(a => a[1] > 0);
  if (!busy.length) return { tracks, act, t0: 0, t1: 0 };
  const t0 = Math.max(snaps[0][0], busy[0][0] - 5 * 60000), t1 = Math.min(snaps[snaps.length - 1][0], busy[busy.length - 1][0] + 5 * 60000);
  return { tracks, act, t0, t1 }
}
function trackAt(T, t) {
  const P = T.pts; if (t < T.t0 || t > T.t1 + 3 * 60000) return null;
  let i = idxAt(P, t); if (i < 0) return null; const a = P[i], b = P[i + 1];
  if (b && b[0] - a[0] <= 8 * 60000) { const f = (t - a[0]) / (b[0] - a[0]); return [a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f, i] }
  return [a[1], a[2], i]
}
async function makeFilm(hours, onProg) {
  const mime = filmMime(); if (!mime) throw new Error("Ta przeglądarka nie potrafi nagrywać wideo (brak MediaRecorder). Spróbuj w Chrome, Edge, Firefox lub Safari 14.1+.");
  onProg(0, "Pobieranie historii…");
  const D = await filmData(hours); if (!D.t1 || D.t1 - D.t0 < 10 * 60000) throw new Error("W wybranym okresie nie było obiektów w powietrzu. Wybierz dłuższy zakres.");
  const W = 1080, H = 1350, MT = 210, MH = 860, c = document.createElement("canvas"); c.width = W; c.height = H; const x = c.getContext("2d");
  // zakres mapy: wszystkie trasy + Polska
  let la0 = 49, la1 = 54.9, lo0 = 14.1, lo1 = 24.2;
  for (const T of D.tracks.values()) for (const p of T.pts) { la0 = Math.min(la0, p[1]); la1 = Math.max(la1, p[1]); lo0 = Math.min(lo0, p[2]); lo1 = Math.max(lo1, p[2]) }
  la0 = Math.max(43.5, la0 - .6); la1 = Math.min(57, la1 + .6); lo0 = Math.max(12.5, lo0 - .8); lo1 = Math.min(42, lo1 + .8);
  const cl = Math.cos((la0 + la1) / 2 * R), sx = W / ((lo1 - lo0) * cl), sy = MH / (la1 - la0), s = Math.min(sx, sy);
  const ox = (W - (lo1 - lo0) * cl * s) / 2, oy = MT + (MH - (la1 - la0) * s) / 2;
  const pr = (la, lo) => [ox + (lo - lo0) * cl * s, oy + (la1 - la) * s];
  // tło statyczne
  const bg = document.createElement("canvas"); bg.width = W; bg.height = H; const b = bg.getContext("2d");
  const gr = b.createLinearGradient(0, 0, 0, H); gr.addColorStop(0, "#3a2a86"); gr.addColorStop(1, "#1b1147"); b.fillStyle = gr; b.fillRect(0, 0, W, H);
  b.save(); b.beginPath(); b.rect(0, MT, W, MH); b.clip();
  b.fillStyle = "#1b1147"; b.fillRect(0, MT, W, MH);
  const ring = r => { r.forEach((p, i) => { const [u, v] = pr(p[0], p[1]); i ? b.lineTo(u, v) : b.moveTo(u, v) }); b.closePath() };
  for (const [k, polys] of Object.entries(G)) { if (k === "PL") continue; b.beginPath(); for (const poly of polys) ring(poly[0]); b.fillStyle = k === "UA" ? "#3a2a86" : k === "RU" || k === "BY" ? "#2a1d66" : "#1b1147"; b.fill(); b.strokeStyle = "#4a3b96"; b.lineWidth = 1.5; b.stroke() }
  b.strokeStyle = "rgba(90,73,173,.35)"; b.lineWidth = 1; for (const o of UA.oblasts) { b.beginPath(); for (const poly of o.g) ring(Array.isArray(poly[0][0]) ? poly[0] : poly); b.stroke() }
  b.beginPath(); for (const poly of G.PL || []) ring(poly[0]); b.fillStyle = "#6a4dff"; b.fill(); b.strokeStyle = "#ffffff"; b.lineWidth = 4; b.stroke(); b.strokeStyle = "#ff2d43"; b.lineWidth = 2; b.stroke();
  const [pcx, pcy] = pr(51.9, 19.1); b.strokeStyle = "rgba(165,148,255,.07)"; b.lineWidth = 2; for (let r = 100; r < 1400; r += 100) { b.beginPath(); b.arc(pcx, pcy, r, 0, 7); b.stroke() }
  b.restore();
  b.strokeStyle = "rgba(165,148,255,.25)"; b.lineWidth = 2; b.strokeRect(1, MT, W - 2, MH);
  b.fillStyle = "#ffffff"; b.font = "700 50px 'Onest', sans-serif"; b.fillText("Strażnik", 60, 80); const sw = b.measureText("Strażnik ").width; b.fillText("Nieba", 60 + sw, 80);
  b.fillStyle = "#cfc6f5"; b.font = "500 24px 'Onest', sans-serif"; b.fillText("ZAPIS ATAKU · " + new Date(D.t0).toLocaleDateString("pl-PL", { day: "numeric", month: "long", year: "numeric" }).toUpperCase(), 60, 120);
  // pasek aktywności
  const by = MT + MH + 142, bh = 50, mxA = Math.max(1, ...D.act.map(a => a[1])), tx = t => 60 + (t - D.t0) / (D.t1 - D.t0) * (W - 120);
  for (const [t, n] of D.act) { if (t < D.t0 || t > D.t1) continue; const h = bh * n / mxA; b.fillStyle = "rgba(165,148,255,.35)"; b.fillRect(tx(t), by + bh - h, Math.max(2, (W - 120) / D.act.length), h) }
  b.fillStyle = "#a99ddb"; b.font = "500 19px 'Onest', sans-serif"; b.fillText(location.host || "straznik-nieba", 60, H - 18);
  b.textAlign = "right"; b.fillText("Dane: NEPTUN · nie jest to oficjalny system ostrzegania", W - 60, H - 18); b.textAlign = "left";
  // nagrywanie
  const FPS = 30, PLAY = Math.min(28, 10 + hours * 1.6) * 1000, INTRO = 1200, OUTRO = 3000, TOTAL = INTRO + PLAY + OUTRO;
  const stream = c.captureStream(FPS), rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 6e6 }), chunks = [];
  rec.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data) };
  const done = new Promise(r => rec.onstop = r);
  const tracks = [...D.tracks.values()], seen = new Map(), TR = 45 * 60000;
  let minD = Infinity, plN = 0; const plSeen = new Set();
  const frame = el => {
    const f = Math.min(1, Math.max(0, (el - INTRO) / PLAY)), t = D.t0 + (D.t1 - D.t0) * f;
    x.drawImage(bg, 0, 0);
    x.save(); x.beginPath(); x.rect(0, MT, W, MH); x.clip();
    let now = 0;
    for (const T of tracks) {
      const p = trackAt(T, t); if (!p) continue; const col = (TYPES[T.type] || TYPES.unknown).c;
      // ślad
      x.lineCap = "round"; x.lineJoin = "round";
      const pts = []; for (let k = 0; k <= p[2]; k++) if (T.pts[k][0] > t - TR) pts.push(T.pts[k]);
      for (let k = 0; k < pts.length; k++) { const q0 = pts[k], q1 = pts[k + 1] || [t, p[0], p[1]]; const a = 1 - (t - q0[0]) / TR; const [u0, v0] = pr(q0[1], q0[2]), [u1, v1] = pr(q1[1], q1[2]); x.strokeStyle = col; x.globalAlpha = Math.max(.05, a * .85); x.lineWidth = 2 + 2.5 * a; x.beginPath(); x.moveTo(u0, v0); x.lineTo(u1, v1); x.stroke() }
      x.globalAlpha = 1;
      if (t > T.t1 + 60000) continue;
      now += T.count; if (!seen.has(T.id)) seen.set(T.id, T);
      const d = T.d[p[2]]; if (d < minD) minD = d; if (d === 0 && !plSeen.has(T.id)) { plSeen.add(T.id); plN++ }
      const [u, v] = pr(p[0], p[1]), pulse = .5 + .5 * Math.sin(el / 180 + T.t0);
      const gl = x.createRadialGradient(u, v, 0, u, v, 22); gl.addColorStop(0, col); gl.addColorStop(1, "transparent"); x.globalAlpha = .45 + .3 * pulse; x.fillStyle = gl; x.beginPath(); x.arc(u, v, 22, 0, 7); x.fill(); x.globalAlpha = 1;
      x.fillStyle = col; x.strokeStyle = "#fff"; x.lineWidth = 2; x.beginPath(); x.arc(u, v, T.type === "ballistic" || T.type === "missile" ? 7 : 6, 0, 7); x.fill(); x.stroke();
      if (T.count > 1) { x.fillStyle = "#fff"; x.font = "700 15px 'Onest', sans-serif"; x.fillText("×" + T.count, u + 10, v - 8) }
    }
    x.restore();
    // zegar i liczniki
    const dt = new Date(t);
    x.fillStyle = "rgba(27,17,71,.8)"; rr(x, W - 330, MT + 20, 300, 96, 16); x.fill(); x.strokeStyle = "rgba(165,148,255,.4)"; x.lineWidth = 2; x.stroke();
    x.fillStyle = "#ffffff"; x.font = "700 56px 'Onest', sans-serif"; x.textAlign = "right"; x.fillText(dt.toLocaleTimeString("pl-PL", { hour: "2-digit", minute: "2-digit" }), W - 50, MT + 82);
    x.fillStyle = "#a594ff"; x.font = "500 18px 'Onest', sans-serif"; x.fillText(dt.toLocaleDateString("pl-PL", { weekday: "short", day: "numeric", month: "short" }).toUpperCase(), W - 50, MT + 106); x.textAlign = "left";
    const cnt = { uav: 0, missile: 0, ballistic: 0, kab: 0 }; for (const T of seen.values()) { const k = T.type === "recon" ? "uav" : T.type === "mig31k" ? "ballistic" : T.type; if (k in cnt) cnt[k] += T.count }
    const K = [[now, "W POWIETRZU", "#ffffff"], [cnt.uav, "DRONY", "#ff5b6e"], [cnt.missile + cnt.ballistic, "POCISKI", "#ffb01f"], [minD === Infinity ? "—" : minD < 1 ? "NAD RP" : Math.round(minD) + " km", "NAJBLIŻEJ RP", minD < 30 ? "#ff5b6e" : "#a594ff"]];
    K.forEach(([val, l, col], i) => { const cx2 = 60 + i * 245, cy2 = MT + MH + 22; rr(x, cx2, cy2, 225, 105, 16); x.fillStyle = "rgba(255,255,255,.05)"; x.fill(); x.strokeStyle = "rgba(165,148,255,.18)"; x.lineWidth = 2; x.stroke(); x.fillStyle = col; x.font = "700 46px 'Onest', sans-serif"; x.fillText(String(val), cx2 + 18, cy2 + 56); x.fillStyle = "#cfc6f5"; x.font = "500 17px 'Onest', sans-serif"; x.fillText(l, cx2 + 20, cy2 + 88) });
    // pasek czasu
    const px = tx(t); x.fillStyle = "rgba(255,45,67,.18)"; x.fillRect(60, by, px - 60, bh); x.fillStyle = "#ff2d43"; x.fillRect(px - 2, by - 8, 4, bh + 16);
    x.fillStyle = "#a99ddb"; x.font = "500 18px 'Onest', sans-serif"; x.fillText(hm(D.t0), 60, by + bh + 24); x.textAlign = "right"; x.fillText(hm(D.t1), W - 60, by + bh + 24); x.textAlign = "left";
    // plansze
    const card = (a, l1, l2) => { x.globalAlpha = a; x.fillStyle = "rgba(27,17,71,.78)"; x.fillRect(0, MT, W, MH); x.fillStyle = "#ffffff"; x.textAlign = "center"; x.font = "700 64px 'Onest', sans-serif"; x.fillText(l1, W / 2, MT + MH / 2 - 10); x.fillStyle = "#cfc6f5"; x.font = "500 26px 'Onest', sans-serif"; x.fillText(l2, W / 2, MT + MH / 2 + 40); x.textAlign = "left"; x.globalAlpha = 1 };
    if (el < INTRO + 400) card(Math.min(1, (INTRO + 400 - el) / 400), "NOC ATAKU", `${hm(D.t0)} – ${hm(D.t1)} · ${new Date(D.t0).toLocaleDateString("pl-PL")}`);
    if (el > INTRO + PLAY) { const tot = [...seen.values()].reduce((a, T) => a + T.count, 0); card(Math.min(1, (el - INTRO - PLAY) / 500), `${tot} OBIEKTÓW`, plN ? `${plN} nad Polską · najbliżej: NAD RP` : `najbliżej granicy RP: ${minD === Infinity ? "—" : Math.round(minD) + " km"}`) }
  };
  frame(0); rec.start(500); const st = performance.now();
  await new Promise(res => { const loop = () => { const el = performance.now() - st; frame(Math.min(el, TOTAL)); onProg(el / TOTAL, "Nagrywanie filmu…"); if (el >= TOTAL) return res(); requestAnimationFrame(loop) }; requestAnimationFrame(loop) });
  rec.stop(); await done; stream.getTracks().forEach(t => t.stop());
  const type = mime.split(";")[0], blob = new Blob(chunks, { type });
  return { blob, ext: type === "video/mp4" ? "mp4" : "webm", poster: c }
}
async function openFilm() {
  $("film").hidden = false; $("more").hidden = true; $("share").hidden = true; filmUI();
}
function filmUI(res) {
  $("film-vid").hidden = !res; $("film-dl").hidden = !res; $("film-go").hidden = true; $("film-mk").disabled = film.busy;
  if (!filmMime()) { $("film-st").textContent = "Ta przeglądarka nie potrafi nagrywać wideo. Spróbuj w Chrome, Edge, Firefox lub nowym Safari."; $("film-mk").disabled = true }
}
$("film-mk").onclick = async () => {
  if (film.busy) return; film.busy = true; filmUI(); $("film-bar").hidden = false;
  const prog = (p, txt) => { $("film-bar").firstElementChild.style.width = Math.round(p * 100) + "%"; $("film-st").textContent = txt + (p > 0 ? ` ${Math.round(p * 100)}%` : "") };
  try {
    const r = await makeFilm(+$("film-h").value, prog);
    if (film.url) URL.revokeObjectURL(film.url); film.url = URL.createObjectURL(r.blob);
    const name = `straznik-nieba-noc-${new Date().toISOString().slice(0, 10)}.${r.ext}`; film.file = new File([r.blob], name, { type: r.blob.type });
    film.busy = false; filmUI(true); $("film-vid").src = film.url; $("film-dl").href = film.url; $("film-dl").download = name;
    $("film-st").textContent = `Gotowe · ${(r.blob.size / 1048576).toFixed(1)} MB · ${r.ext.toUpperCase()}`;
    $("film-go").hidden = !(navigator.canShare && navigator.canShare({ files: [film.file] }));
  } catch (e) { film.busy = false; filmUI(); $("film-st").textContent = e.message || "Nie udało się utworzyć filmu." }
  $("film-bar").hidden = true;
};
$("film-go").onclick = () => film.file && navigator.share({ files: [film.file], title: "Strażnik Nieba – noc ataku", text: "Zapis nocnego ataku na mapie" }).catch(() => { });
$("film-x").onclick = () => { $("film").hidden = true };
$("film").addEventListener("click", e => { if (e.target.id === "film") $("film").hidden = true });
for (const b of document.querySelectorAll("[data-film]")) b.onclick = openFilm;

/* ---------- zakładki panelu ---------- */
let curTab = store.get("tab", "teraz"); if (curTab === "schrony") curTab = "miejsca";
const TAB_N = { teraz: "W powietrzu", polska: "Polska", miejsca: "Moje miejsca", kom: "Alerty", hist: "Historia", ust: "Ustawienia" };
function setTab(t, save = true) {
  $("peek-l").textContent = TAB_N[t] || ""; if (t !== "teraz") $("peek-r").textContent = "";
  curTab = t; if (save) store.set("tab", t);
  for (const b of document.querySelectorAll("#tabs button")) b.setAttribute("aria-selected", b.dataset.t === t);
  for (const sec of document.querySelectorAll(".sec[data-tab]")) sec.classList.toggle("on", sec.dataset.tab === t);
  $("side-scroll").scrollTop = 0;
  if (t === "kom") { unread = 0; renderEvents() }
  if (t === "miejsca") renderMe();
  if (t === "hist") { loadNights(); renderFlights(); if (!stats) loadStats() }
  if (typeof syncNav === "function") syncNav()
}
$("tabs").addEventListener("click", e => { const b = e.target.closest("button[data-t]"); if (!b) return; setTab(b.dataset.t); if (mobile() && side.dataset.s === "peek") setSheet("half") });
function tabBadges() {
  const k = $("tb-kom"); k.hidden = !unread; k.textContent = unread > 99 ? "99+" : unread;
  const hot = zoneList.length || (newsState.items || []).some(n => n.impact && n.t > Date.now() - 6 * 3600e3);
  $("tb-pl").hidden = !hot; if ($("bn-pl")) { $("bn-pl").hidden = !hot; const c = $("bn-kom"); c.hidden = !unread; c.textContent = unread > 99 ? "99+" : unread }
}

/* ---------- wysuwany panel na telefonie ---------- */
const side = $("side"), grab = $("grab"), ORDER = ["peek", "half", "full"];
function setSheet(st) { side.dataset.s = st; side.style.transform = ""; if (typeof syncNav === "function" && $("bnav")) syncNav() }
// podświetlenie aktywnej pozycji menu przejeżdża na nowe miejsce
for (const nav of [$("tabs"), $("bnav")]) {
  const sel = nav.id === "tabs" ? '[aria-selected="true"]' : '[aria-current="true"]';
  const mv = () => { const b = nav.querySelector(sel); if (!b || !b.offsetWidth) return; nav.style.setProperty("--nx", b.offsetLeft + "px"); nav.style.setProperty("--nw", b.offsetWidth + "px"); nav.classList.add("slid") };
  new MutationObserver(mv).observe(nav, { subtree: true, attributes: true, attributeFilter: ["aria-selected", "aria-current"] }); new ResizeObserver(mv).observe(nav); mv()
}
const statsBox = document.querySelector(".stats"), listSec = $("list").closest(".sec");
function placeStats() { if (mobile()) { if (statsBox.parentElement !== listSec) listSec.prepend(statsBox) } else if (statsBox.parentElement === listSec) $("gauge").before(statsBox) }
placeStats(); addEventListener("resize", placeStats);
let drag = null;
grab.addEventListener("pointerdown", e => { if (!mobile()) return; const r = side.getBoundingClientRect(); drag = { y0: e.clientY, off0: r.top - (innerHeight - r.height), moved: false }; side.classList.add("drag"); grab.setPointerCapture(e.pointerId) });
grab.addEventListener("pointermove", e => {
  if (!drag) return; const dy = e.clientY - drag.y0; if (Math.abs(dy) > 6) drag.moved = true;
  const max = side.offsetHeight - parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--peek") || 0);
  side.style.transform = `translateY(${Math.min(max, Math.max(0, drag.off0 + dy))}px)`
});
const endDrag = e => {
  if (!drag) return; side.classList.remove("drag");
  if (!drag.moved) { setSheet(ORDER[(ORDER.indexOf(side.dataset.s) + 1) % 3]); drag = null; return }
  const r = side.getBoundingClientRect(), frac = (r.top - (innerHeight - r.height)) / r.height;
  setSheet(frac < .22 ? "full" : frac < .68 ? "half" : "peek"); drag = null
};
grab.addEventListener("pointerup", endDrag); grab.addEventListener("pointercancel", endDrag);
grab.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setSheet(ORDER[(ORDER.indexOf(side.dataset.s) + 1) % 3]) } });

/* ---------- sygnały alarmowe ---------- */
// sygnały alarmowe (próbka kilku sekund)
let sigStop = null;
function playSignal(kind, btn) {
  if (sigStop) { const same = btn.classList.contains("play"); sigStop(); if (same) return }
  try { actx = actx || new (window.AudioContext || window.webkitAudioContext)(); actx.resume() } catch (e) { return }
  const t0 = actx.currentTime + .05, dur = 8, o = actx.createOscillator(), g = actx.createGain();
  o.type = "sawtooth"; const f = actx.createBiquadFilter(); f.type = "lowpass"; f.frequency.value = 1800;
  if (kind === "alarm") { for (let t = 0; t < dur; t += 2.4) { o.frequency.setValueAtTime(380, t0 + t); o.frequency.linearRampToValueAtTime(820, t0 + t + 1.2); o.frequency.linearRampToValueAtTime(380, t0 + t + 2.4) } }
  else o.frequency.setValueAtTime(600, t0);
  g.gain.setValueAtTime(0, t0); g.gain.linearRampToValueAtTime(.12, t0 + .6); g.gain.setValueAtTime(.12, t0 + dur - .8); g.gain.linearRampToValueAtTime(0, t0 + dur);
  o.connect(f).connect(g).connect(actx.destination); o.start(t0); o.stop(t0 + dur);
  btn.classList.add("play"); btn.querySelector("i").textContent = "■ zatrzymaj";
  const end = () => { try { o.stop() } catch (e) { } btn.classList.remove("play"); btn.querySelector("i").textContent = "▶ posłuchaj"; sigStop = null };
  o.onended = end; sigStop = end;
}
for (const b of document.querySelectorAll("[data-sig]")) b.onclick = () => playSignal(b.dataset.sig, b);

/* ---------- warstwy mapy: noc i dzień, opady, pierścienie, linijka ---------- */
const nightR = L.canvas({ pane: "night", padding: PADV }); map.createPane("night"); map.getPane("night").style.zIndex = 405; map.getPane("night").style.pointerEvents = "none";
map.createPane("rain"); map.getPane("rain").style.zIndex = 404; map.getPane("rain").style.pointerEvents = "none";
let LY = { night: true, rain: false, alarms: true, news: true, places: true, rings: false, ...store.get("layers", {}), rings: false };
const nightLayer = L.layerGroup(), ringLayer = L.layerGroup();
// granica dnia i nocy z położenia Słońca (dokładność ok. 1°)
function nightPolygon(t = new Date()) {
  const d = (t - Date.UTC(2000, 0, 1, 12)) / 864e5, g = (357.529 + .98560028 * d) * R, q = 280.459 + .98564736 * d;
  const Ls = (q + 1.915 * Math.sin(g) + .02 * Math.sin(2 * g)) * R, e = (23.439 - 3.6e-7 * d) * R;
  const dec = Math.asin(Math.sin(e) * Math.sin(Ls)), ra = Math.atan2(Math.cos(e) * Math.sin(Ls), Math.cos(Ls));
  const gmst = (18.697374558 + 24.06570982441908 * d) % 24, subLon = ((ra / R - gmst * 15) % 360 + 540) % 360 - 180;
  const pts = [];
  for (let lon = -180; lon <= 180; lon += 2) { const ha = (lon - subLon) * R; pts.push([Math.atan(-Math.cos(ha) / Math.tan(dec)) / R, lon]) }
  const pole = dec < 0 ? 90 : -90; return [...pts, [pole, 180], [pole, -180]]
}
function drawNight() {
  nightLayer.clearLayers(); if (!LY.night) return;
  const poly = nightPolygon(), dark = isDark();
  for (const [w, o] of [[0, dark ? .32 : .1], [1, 0]]) if (!w) L.polygon(poly, { pane: "night", renderer: nightR, stroke: false, fillColor: dark ? "#000814" : "#1b2a4a", fillOpacity: o, interactive: false }).addTo(nightLayer);
  L.polyline(poly.slice(0, -2), { pane: "night", color: "#ffb020", weight: 1, opacity: .45, dashArray: "2 6", interactive: false }).addTo(nightLayer);
}
// opady z RainViewer (ostatni obraz radarowy, odświeżany co 10 min)
let rainLayer = null, rainT = 0;
async function updRain() {
  if (!LY.rain) { if (rainLayer) { map.removeLayer(rainLayer); rainLayer = null } return }
  if (rainLayer && Date.now() - rainT < 9 * 60000) return;
  try {
    const m = await fetchJSON("https://api.rainviewer.com/public/weather-maps.json", 12000), f = (m.radar && m.radar.past || []).slice(-1)[0]; if (!f) throw new Error("brak danych");
    const nl = L.tileLayer(`${m.host}${f.path}/256/{z}/{x}/{y}/4/1_1.png`, { pane: "rain", opacity: .65, maxNativeZoom: 7, maxZoom: 19, attribution: '<a href="https://www.rainviewer.com/" target="_blank" rel="noopener">RainViewer</a>' }).addTo(map);
    if (rainLayer) map.removeLayer(rainLayer); rainLayer = nl; rainT = Date.now(); attrib.addTo(map);
    $("lay-note").textContent = "Opady: radar z " + hm(f.time * 1000) + " (RainViewer).";
  } catch (e) { $("lay-note").textContent = "Nie udało się pobrać mapy opadów."; }
}
// pierścienie odległości wokół mojej lokalizacji
function drawRings() {
  ringLayer.clearLayers(); if (!LY.rings || !me) return;
  for (const r of [25, 50, 100, 200, 300]) {
    L.circle([me.lat, me.lon], { radius: r * 1000, color: P().acc, weight: 1, opacity: .55, dashArray: "2 5", fill: false, interactive: false }).addTo(ringLayer);
    L.marker(move([me.lat, me.lon], 0, r), { interactive: false, keyboard: false, icon: L.divIcon({ className: "", html: `<span class="ringlbl">${r} km</span>`, iconSize: null, iconAnchor: [14, 6] }) }).addTo(ringLayer)
  }
}
function applyLayers() {
  const tog = (l, on) => on ? (map.hasLayer(l) || l.addTo(map)) : map.hasLayer(l) && map.removeLayer(l);
  tog(nightLayer, LY.night); drawNight(); tog(alertLayer, LY.alarms); tog(areaLayer, LY.alarms); tog(newsLayer, LY.news); tog(plcLayer, LY.places); tog(ringLayer, LY.rings); drawRings(); updRain();
  if (milOn !== LY.mil) { milOn = LY.mil; store.set("milOn", milOn); $("mil-on").checked = milOn; if (mode === "live") tog(milLayer, milOn); renderMil() }
  if (heatOn !== LY.heat) { heatOn = LY.heat; store.set("heatOn", heatOn); $("heat-on").checked = heatOn; if (heatOn && !stats) loadStats(); drawHeat() }
  for (const c of document.querySelectorAll("#lay [data-ly]")) c.checked = c.dataset.ly === "old" ? showOld : c.dataset.ly === "pl" ? onlyPL : !!LY[c.dataset.ly];
  for (const b of document.querySelectorAll("#map-style button")) b.setAttribute("aria-pressed", b.dataset.st === mapStyle);
}
LY.mil = milOn; LY.heat = heatOn;
$("lay").addEventListener("change", e => { const k = e.target.dataset.ly; if (!k) return;
  if (k === "old" || k === "pl") { if (k === "old") { showOld = e.target.checked; store.set("showOld", showOld) } else { onlyPL = e.target.checked; store.set("onlyPL", onlyPL) } renderMarkers(); renderList(); renderLost(); return } LY[k] = e.target.checked; store.set("layers", { night: LY.night, rain: LY.rain, alarms: LY.alarms, news: LY.news, places: LY.places, rings: LY.rings });
  if (k === "rings" && LY.rings && !me) { $("lay-note").textContent = "Pierścienie rysuję wokół Twojej lokalizacji – zezwól na nią."; $("me-btn").click() } applyLayers() });
$("map-style").addEventListener("click", e => { const b = e.target.closest("button[data-st]"); if (!b) return; mapStyle = b.dataset.st; store.set("mapStyle", mapStyle); styleBase(); updStreets(); applyLayers();
  if (mapStyle !== "radar" && map.getZoom() < 6) { userMoved = true; map.flyTo(map.getCenter(), 6.5, { duration: .6 }) } });
$("mil-on").addEventListener("change", () => { LY.mil = milOn; applyLayers() }); $("heat-on").addEventListener("change", () => { LY.heat = heatOn; applyLayers() });
const toggleLay = force => { const h = force != null ? !force : !$("lay").hidden; $("lay").hidden = h; $("lay-btn").setAttribute("aria-pressed", !h) };
$("lay-btn").onclick = () => toggleLay(); $("lay-x").onclick = () => toggleLay(false);
map.on("click", () => { if (!$("lay").hidden && !ruler.on) toggleLay(false) });
// linijka
const ruler = { on: false, pts: [], layer: L.layerGroup().addTo(map) };
function drawRuler() {
  ruler.layer.clearLayers(); let tot = 0;
  ruler.pts.forEach((p, i) => { L.marker(p, { interactive: false, keyboard: false, icon: L.divIcon({ className: "", html: '<div class="rdot"></div>', iconSize: [12, 12], iconAnchor: [6, 6] }) }).addTo(ruler.layer); if (i) tot += km(ruler.pts[i - 1], p) });
  if (ruler.pts.length > 1) {
    L.polyline(ruler.pts, { color: P().acc, weight: 3, dashArray: "8 6", interactive: false }).addTo(ruler.layer);
    L.marker(ruler.pts[ruler.pts.length - 1], { interactive: false, keyboard: false, icon: L.divIcon({ className: "", html: `<div class="rl">${tot < 10 ? tot.toFixed(2).replace(".", ",") : Math.round(tot)} km</div>`, iconSize: null, iconAnchor: [0, 0] }) }).addTo(ruler.layer)
  }
  const last = ruler.pts.length > 1 ? km(ruler.pts[ruler.pts.length - 2], ruler.pts[ruler.pts.length - 1]) : 0;
  $("ruler-txt").innerHTML = ruler.pts.length < 2 ? "Stuknij na mapie punkty, aby zmierzyć odległość." : `Razem <b>${tot < 10 ? tot.toFixed(2).replace(".", ",") : Math.round(tot)} km</b> · odcinek ${Math.round(last)} km · dron ~${Math.round(tot / 180 * 60)} min, pocisk ~${Math.round(tot / 800 * 60)} min`;
}
function setRuler(on) { ruler.on = on; $("rulerbar").hidden = !on; $("ruler-btn").setAttribute("aria-pressed", on); map.getContainer().style.cursor = on ? "crosshair" : ""; if (!on) { ruler.pts = []; drawRuler() } else { toggleLay(false); if (mobile()) setSheet("peek"); drawRuler() } }
$("ruler-btn").onclick = () => setRuler(!ruler.on); $("ruler-x").onclick = () => setRuler(false); $("ruler-clear").onclick = () => { ruler.pts = []; drawRuler() };
map.on("click", e => { if (!ruler.on) return; ruler.pts.push([e.latlng.lat, e.latlng.lng]); drawRuler() });
$("loc-btn").onclick = () => { if (me) { userMoved = true; map.flyTo([me.lat, me.lon], Math.max(map.getZoom(), 8), { duration: .8 }) } else $("me-btn").click() };
applyLayers(); setInterval(() => { if (!document.hidden) { if (LY.night) drawNight(); updRain() } }, 60000);

/* ---------- dolne menu na telefonie ---------- */
function syncNav() {
  const cur = side.dataset.s === "peek" ? "map" : ["kom", "hist", "ust"].includes(curTab) ? "more" : curTab;
  for (const b of document.querySelectorAll("#bnav button")) b.setAttribute("aria-current", b.dataset.go === cur)
}
$("bnav").addEventListener("click", e => {
  const b = e.target.closest("button[data-go]"); if (!b) return; const g = b.dataset.go;
  if (g === "more") { $("more").hidden = !$("more").hidden; return }
  $("more").hidden = true;
  if (g === "map") { setSheet("peek"); return }
  if (curTab === g && side.dataset.s !== "peek") { setSheet("peek"); return }
  setTab(g); if (side.dataset.s === "peek") setSheet("half"); syncNav()
});
$("more").addEventListener("click", e => {
  const b = e.target.closest("button[data-go]"); $("more").hidden = true; if (!b) return; const g = b.dataset.go;
  if (g === "share") return openShare(1);
  if (g === "film") return openFilm();
  if (g === "layers") { setSheet("peek"); return toggleLay(true) }
  setTab(g); if (side.dataset.s === "peek") setSheet("half"); syncNav()
});

/* ---------- co się działo od ostatniej wizyty ---------- */
(async function sinceLast() {
  const last = +store.get("seen", 0), gap = Date.now() - last;
  const mark = () => { if (!document.hidden) store.set("seen", Date.now()) }; mark(); setInterval(mark, 60000);
  if (!last || gap < 3600e3 || !WORKER) return;
  const h = Math.min(12, Math.ceil(gap / 3600e3)), from = Math.max(last, Date.now() - 12 * 3600e3);
  try {
    const D = await filmData(h), T = [...D.tracks.values()].filter(t => t.t1 >= from && !t.adv); if (!T.length) return;
    let m = 1e9, at = 0; for (const t of T) t.d.forEach((d, i) => { if (d < m && t.pts[i][0] >= from) { m = d; at = t.pts[i][0] } });
    const n = T.reduce((s, t) => s + (t.count || 1), 0), over = T.filter(t => t.d.some((d, i) => d === 0 && t.pts[i][0] >= from)).length;
    $("since").innerHTML = `<b>${gap > 12 * 3600e3 ? "Przez ostatnie 12 godzin" : "Od Twojej ostatniej wizyty o " + hm(last)}</b><p>W powietrzu pojawiło się ok. ${n} obiektów. ${over ? `Nad Polską: ${over}.` : m < 1e9 ? `Najbliżej granicy: ${Math.round(m)} km o ${hm(at)}.` : ""}</p><div class="row"><button class="btn" data-a="film">Zrób z tego film</button><button class="btn" data-a="x">Ukryj</button></div>`;
    $("since-sec").hidden = false;
    $("since").onclick = e => { const b = e.target.closest("[data-a]"); if (!b) return; if (b.dataset.a === "film") { $("film-h").value = h <= 3 ? "3" : h <= 6 ? "6" : "12"; openFilm() } else $("since-sec").hidden = true }
  } catch (e) { }
})();

/* ---------- start ---------- */
requestAnimationFrame(() => setTimeout(() => $("stage").classList.remove("boot"), 80));
let rsT; addEventListener("resize", () => { clearTimeout(rsT); rsT = setTimeout(() => { map.invalidateSize(); if (!userMoved) map.fitBounds(HOME(), homePad()); drawTrack() }, 200) });
document.addEventListener("keydown", e => { if (e.key === "Escape" && selected) select(null) });
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").then(r => { swReg = r; initPush() }).catch(() => initPush()); else initPush();
setTheme(themeSetting());
setTab(curTab, false);
checkServer(); setInterval(checkServer, 120000);
pollRcb(); setInterval(() => { if (!document.hidden) pollRcb() }, 60000);
pollNews(); setInterval(() => { if (!document.hidden) pollNews() }, 120000);
pollMil(); setInterval(() => { if (!document.hidden) pollMil() }, 15000);
if (heatOn || curTab === "hist") loadStats(); setInterval(() => { if (!document.hidden && (heatOn || curTab === "hist")) loadStats() }, 10 * 60000);
setInterval(() => { if (!document.hidden) renderFlights() }, 60000);
connect();
pollAlerts(); pollMsgs();
setInterval(() => { if (!document.hidden) pollAlerts() }, 30000);
setInterval(() => { if (!document.hidden) pollMsgs() }, 20000);
setInterval(() => { if (!document.hidden) later() }, 2000); $("side-scroll").addEventListener("scroll", hold, { passive: true });
renderMe(); setInterval(() => { if (!document.hidden && !busy()) renderMe() }, 5000);
setInterval(() => { if (!document.hidden && (live.haveData || hist.snaps.length)) { try { buildChains(); renderLost() } catch (e) { } } }, 10000);
refreshAlerts(); setLabel(); loadHistory(); drawTrack();
