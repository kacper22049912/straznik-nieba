/* Strażnik Nieba: obliczenia bez dostępu do strony. Używa ich strona, serwer (worker) i testy (npm test). */
(() => {
  // czas dolotu jako przedział: prędkość i kurs są przybliżone, więc dokładna godzina byłaby fałszywą precyzją
  function etaText(ms) {
    const m = ms / 60000;
    if (!(m > 0)) return "lada chwila";
    if (m < 5) return "poniżej 5 min";
    if (m < 90) { const k = m < 40 ? 5 : 10, a = Math.max(5, Math.floor(m * .8 / k) * k), b = Math.max(a + k, Math.ceil(m * 1.25 / k) * k); return `ok. ${a}–${b} min` }
    const h = m / 60, a = Math.floor(h * .8 * 2) / 2, b = Math.ceil(h * 1.25 * 2) / 2;
    return `ok. ${num(a)}–${num(b)} h`
  }
  const num = h => String(h).replace(".", ",");

  // ile temu; do wieku danych
  function agoText(ms) {
    const m = Math.floor(ms / 60000);
    return m < 1 ? "przed chwilą" : m < 60 ? `${m} min temu` : m < 1440 ? `${Math.floor(m / 60)} h temu` : `${Math.floor(m / 1440)} dni temu`
  }

  // świeżość źródeł; at = chwila ostatniego udanego sprawdzenia (0: jeszcze nigdy), boot = start aplikacji
  const AIR_OLD = 3 * 60000, RCB_OLD = 10 * 60000, FIRST = 30000;
  function freshness({ now, boot, airAt, rcbAt, rcbErr }) {
    const airOld = airAt ? now - airAt > AIR_OLD : now - boot > FIRST, rcbOld = rcbAt ? now - rcbAt > RCB_OLD : now - boot > FIRST, w = [];
    if (airOld) w.push(airAt ? `Dane o dronach sprawdzone ${agoText(now - airAt)}, mogą być nieaktualne.` : "Nie mogę pobrać danych o dronach.");
    if (rcbOld) w.push(rcbAt ? `Alerty RCB sprawdzone ${agoText(now - rcbAt)}${rcbErr ? ", gov.pl nie odpowiada" : ""}. Mogą być nieaktualne.` : "Nie mogę sprawdzić alertów RCB.");
    if (airOld && rcbOld && airAt && rcbAt) w.splice(0, 2, `Drony sprawdzone ${agoText(now - airAt)}, alerty RCB ${agoText(now - rcbAt)}. Dane mogą być nieaktualne.`);
    return { airOld, rcbOld, warn: w.join(" "), text: [airAt && !airOld ? `Drony: ${agoText(now - airAt)}` : "", rcbAt && !rcbOld ? `strona RCB: ${agoText(now - rcbAt)}` : ""].filter(Boolean).join(" · ") }
  }

  const low = s => /^(MiG|[A-Z]{2})/.test(s) ? s : s[0].toLowerCase() + s.slice(1);

  // najkrótsza odległość punktu od brzegu wielokąta [[lat, lon], …] w km
  function edgeKm(p, ring) {
    if (Array.isArray(ring[0][0])) return Math.min(...ring.map(r => edgeKm(p, r)));
    const kx = Math.cos(p[0] * Math.PI / 180) * 111.32, ky = 110.57; let m = 1e9;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const ax = (ring[j][1] - p[1]) * kx, ay = (ring[j][0] - p[0]) * ky, dx = (ring[i][1] - p[1]) * kx - ax, dy = (ring[i][0] - p[0]) * ky - ay, q = dx * dx + dy * dy, f = q ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / q)) : 0;
      m = Math.min(m, Math.hypot(ax + dx * f, ay + dy * f))
    }
    return m
  }
  // granice powiatów na mapie są uproszczone: do 3 km od alertu liczy się jak wewnątrz, do 15 km „tuż obok”
  const rcbPlace = (d, sameVoiv) => d <= 3 ? "in" : d <= 15 ? "next" : sameVoiv ? "part" : null;

  // obiekt przy granicy to zagrożenie także dla miejsc w głębi kraju: alerty RCB obejmują wtedy pas do ok. 200 km.
  // Strona RCB bywa opóźniona o godziny, więc nie czekamy na nią. dist: km od granicy, d: km od miejsca, ago: ms od ostatniej pozycji
  const EDGE = 40, REACH = 250, KEEP = 45 * 60000;
  const borderRisk = list => list.map(x => ({ ...x, l: x.d > REACH || x.ago > KEEP ? 0 : x.dist <= EDGE ? x.ago < 20 * 60000 ? 2 : 1 : x.dist <= 100 && x.toPL && !x.ago ? 1 : 0 }))
    .filter(x => x.l).sort((a, b) => b.l - a.l || a.ago - b.ago || a.dist - b.dist)[0] || null;

  // odpowiedź dla jednego miejsca; l: 0 spokój, 1 uwaga, 2 zagrożenie
  function placeAnswer({ n, rcb, rcbKm, near, inc, border, zone, stale }) {
    const R = (l, t, s = "") => ({ l, t: `${n}: ${t}`, s });
    if (rcb === "in") return R(2, "alert RCB", "Zagrożenie atakiem z powietrza. Znajdź bezpieczne miejsce.");
    if (near && near.d < 30) return R(2, `${low(near.n)} ${Math.round(near.d)} km stąd`, "Słuchaj komunikatów RCB.");
    const edge = b => b.ago ? R(b.l, `obiekt przy granicy ${agoText(b.ago)}`, "Zniknął z danych, ale mógł polecieć dalej. Słuchaj syren i komunikatów.")
      : R(b.l, b.dist ? `${low(b.n)} ${Math.round(b.dist)} km od granicy` : `${low(b.n)} nad Polską`, `Ok. ${Math.round(b.d)} km od tego miejsca. Przygotuj się, by zejść w bezpieczne miejsce.`);
    if (border && border.l === 2) return edge(border);
    if (inc && inc.ms < 3 * 3600e3) return R(inc.ms <= 15 * 60000 ? 2 : 1, `${low(inc.n)} leci w tę stronę`, `Dolot ${etaText(inc.ms)}. Obiekt może skręcić.`);
    if (border && border.l === 1) return edge(border);
    if (rcb === "next") return R(1, "alert RCB tuż obok", `Obszar alertu jest ok. ${Math.round(rcbKm)} km stąd. Bądź w gotowości i śledź komunikaty.`);
    if (rcb === "part") return R(1, "alert RCB w części województwa", "Według komunikatu nie obejmuje Twojego powiatu.");
    if (zone) return R(1, "uwaga", zone + ".");
    if (stale) return R(1, "nie wiem, brak świeżych danych", "Sprawdź komunikaty RCB i lokalnych służb.");
    return R(0, "nic nie widać w danych")   // nigdy „bezpiecznie”: dane mogą być niepełne lub spóźnione
  }

  // źródło samolotów wojskowych nie działa: ostatni błąd jest nowszy niż dane, a dane starsze niż 10 min
  const milDown = (s, now) => !s || !s.t && !(s.ac || []).length || !!s.err && s.err.t > s.t && now - s.t > 10 * 60000;

  globalThis.SNL = { low, etaText, agoText, freshness, placeAnswer, borderRisk, edgeKm, rcbPlace, milDown }
})();
