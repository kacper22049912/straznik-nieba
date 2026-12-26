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
    return { airOld, rcbOld, warn: w.join(" "), text: [airAt && !airOld ? `Drony: ${agoText(now - airAt)}` : "", rcbAt && !rcbOld ? `RCB: ${agoText(now - rcbAt)}` : ""].filter(Boolean).join(" · ") }
  }

  const low = s => /^(MiG|[A-Z]{2})/.test(s) ? s : s[0].toLowerCase() + s.slice(1);

  // odpowiedź dla jednego miejsca; l: 0 spokój, 1 uwaga, 2 zagrożenie
  function placeAnswer({ n, rcb, near, inc, zone, stale }) {
    const R = (l, t, s = "") => ({ l, t: `${n}: ${t}`, s });
    if (rcb === "in") return R(2, "alert RCB", "Zagrożenie atakiem z powietrza. Znajdź bezpieczne miejsce.");
    if (near && near.d < 30) return R(2, `${low(near.n)} ${Math.round(near.d)} km stąd`, "Słuchaj komunikatów RCB.");
    if (inc && inc.ms < 3 * 3600e3) return R(inc.ms <= 15 * 60000 ? 2 : 1, `${low(inc.n)} leci w tę stronę`, `Dolot ${etaText(inc.ms)}. Obiekt może skręcić.`);
    if (rcb === "part") return R(1, "alert RCB w części województwa", "Nie obejmuje Twojego powiatu.");
    if (zone) return R(1, "uwaga", zone + ".");
    if (stale) return R(1, "nie wiem, brak świeżych danych", "Sprawdź komunikaty RCB i lokalnych służb.");
    return R(0, "brak zagrożeń w danych")
  }

  // źródło samolotów wojskowych nie działa: ostatni błąd jest nowszy niż dane, a dane starsze niż 10 min
  const milDown = (s, now) => !s || !s.t && !(s.ac || []).length || !!s.err && s.err.t > s.t && now - s.t > 10 * 60000;

  globalThis.SNL = { low, etaText, agoText, freshness, placeAnswer, milDown }
})();
