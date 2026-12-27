// Testy obliczeń, od których zależą ostrzeżenia. Uruchamiane przed każdym wdrożeniem (wrangler.toml, [build]).
import test from "node:test";
import assert from "node:assert/strict";
import { parseDetail, parseList, fetchRcb } from "../worker/src/rcb.js";
import { pushThreat } from "../worker/src/index.js";
const { etaText, agoText, freshness, placeAnswer, borderRisk, edgeKm, rcbPlace, milDown } = globalThis.SNL, MIN = 60000;

test("dolot jest przedziałem, a nie dokładną godziną", () => {
  assert.equal(etaText(20 * MIN), "ok. 15–25 min");
  assert.equal(etaText(6 * MIN), "ok. 5–10 min");
  assert.equal(etaText(3 * MIN), "poniżej 5 min");
  assert.equal(etaText(0), "lada chwila");
  assert.equal(etaText(64 * MIN), "ok. 50–80 min");
  assert.equal(etaText(120 * MIN), "ok. 1,5–2,5 h");
  for (let m = 5; m < 600; m++) {   // przedział zawsze zawiera wyliczony czas
    const t = etaText(m * MIN), n = t.match(/([\d,]+)–([\d,]+) (min|h)$/), u = n[3] === "h" ? 60 : 1, v = x => parseFloat(x.replace(",", ".")) * u;
    assert.ok(v(n[1]) <= m && v(n[2]) >= m, `${m} min: ${t}`)
  }
});

test("stare dane są oznaczone", () => {
  const now = 1e12, ok = { now, boot: now - 1e6, airAt: now - MIN, rcbAt: now - 2 * MIN };
  assert.equal(freshness(ok).warn, ""); assert.equal(freshness(ok).text, "Drony: 1 min temu · strona RCB: 2 min temu");
  const r = freshness({ ...ok, rcbAt: now - 25 * MIN, rcbErr: true }); assert.ok(r.rcbOld && !r.airOld); assert.match(r.warn, /25 min temu, gov\.pl nie odpowiada/);
  assert.ok(freshness({ ...ok, airAt: now - 4 * MIN }).airOld); assert.ok(!freshness({ now, boot: now - 5000, airAt: 0, rcbAt: 0 }).warn);
  assert.match(freshness({ now, boot: now - 60000, airAt: 0, rcbAt: 0 }).warn, /Nie mogę pobrać.*Nie mogę sprawdzić/); assert.equal(agoText(30000), "przed chwilą")
});

test("odpowiedź dla miejsca", () => {
  const a = o => placeAnswer({ n: "Rzeszów", ...o });
  assert.deepEqual([a({}).l, a({}).t], [0, "Rzeszów: nic nie widać w danych"]);
  assert.deepEqual([a({ rcb: "in" }).l, a({ rcb: "in" }).t], [2, "Rzeszów: alert RCB"]); assert.equal(a({ rcb: "in", stale: true }).l, 2);
  assert.equal(a({ rcb: "part" }).l, 1); assert.equal(a({ near: { n: "Dron", d: 12 } }).t, "Rzeszów: dron 12 km stąd");
  assert.equal(a({ inc: { n: "Dron", ms: 40 * MIN } }).l, 1); assert.equal(a({ inc: { n: "Dron", ms: 10 * MIN } }).l, 2);
  assert.match(a({ stale: true }).t, /brak świeżych danych/);   // nigdy „brak zagrożeń” ze starych danych
});

test("alert RCB tuż za granicą powiatu nie jest pomijany", () => {
  const sq = [[50, 21], [50, 22], [51, 22], [51, 21]];
  assert.ok(Math.abs(edgeKm([49.9, 21.5], sq) - 11) < .2); assert.ok(edgeKm([50.5, 21], sq) < .01);
  assert.deepEqual([1, 11, 60].map(d => rcbPlace(d, true)), ["in", "next", "part"]); assert.equal(rcbPlace(60, false), null); assert.equal(rcbPlace(11, false), "next");
  assert.equal(placeAnswer({ n: "Dom", rcb: "next", rcbKm: 11 }).t, "Dom: alert RCB tuż obok")
});

test("dron przy granicy ostrzega też w głębi kraju, bez czekania na stronę RCB", () => {
  // 27.12.2026, 16:36: syreny w Rzeszowie, dwa drony przy granicy, na gov.pl brak alertu
  const x = { n: "Dron uderzeniowy", d: 125, dist: 12, toPL: false, ago: 0 }, a = l => placeAnswer({ n: "Rzeszów", border: borderRisk(l) });
  assert.deepEqual([a([x]).l, a([x]).t], [2, "Rzeszów: dron uderzeniowy 12 km od granicy"]);
  assert.equal(a([{ ...x, ago: 10 * MIN }]).l, 2); assert.equal(a([{ ...x, ago: 30 * MIN }]).l, 1); assert.equal(a([{ ...x, ago: 50 * MIN }]).l, 0);
  assert.equal(a([{ ...x, d: 500 }]).l, 0); assert.equal(a([{ ...x, dist: 80, toPL: true }]).l, 1); assert.equal(a([{ ...x, dist: 80 }]).l, 0);
  assert.equal(placeAnswer({ n: "X", border: borderRisk([x]), stale: true }).l, 2)
});

test("samoloty wojskowe znikają tylko przy awarii źródła", () => {
  const now = 1e12;
  assert.ok(milDown({ t: 0, ac: [] }, now)); assert.ok(milDown({ t: now - 20 * MIN, ac: [], err: { t: now } }, now));
  assert.ok(!milDown({ t: now, ac: [], err: { t: now - 5 * MIN } }, now)); assert.ok(!milDown({ t: now - MIN, ac: [], err: { t: now } }, now))
});

const A = "<p>„UWAGA! Zagrożenie atakiem z powietrza. Znajdź bezpieczne miejsce.”</p>", Z = "<p>„UWAGA! Zakończył się atak powietrzny na Ukrainę. Brak zagrożenia na terenie Polski.”</p>", B = "<p>Alert RCB został wysłany do odbiorców na terenie części województwa ", h = t => `<hr><p><strong><u>${t}</u></strong></p>\n`;
test("RCB: każdy wpis ma własny obszar i poziom", () => {
  const u = parseDetail(`<article>${A}${h("4. Godz. 21:25")}${A}${B}podkarpackiego - powiaty: Rzeszów, rzeszowski.</p>${h("2. Godz. 21:06")}${Z}${B}lubelskiego - powiaty: chełmski.</p>${h("1. Godz. 19.23")}${A}${B}lubelskiego - powiaty: chełmski.</p></article>`);
  assert.deepEqual(u.map(x => [x.time, x.level, x.voiv.join()]), [["21:25", 2, "podkarpackie"], ["21:06", 0, "lubelskie"], ["19:23", 2, "lubelskie"]])
});

test("RCB: awaria gov.pl nie udaje świeżego sprawdzenia", async () => {
  const d = new Date().toISOString().slice(0, 10), [y, m, day] = d.split("-"), list = `<span class="date"> ${day}.${m}.${y} </span><a href="/web/rcb/alert-x">Alert RCB – atak z powietrza</a>`, real = globalThis.fetch;
  assert.equal(parseList(list)[0].date, d);
  try {
    globalThis.fetch = async u => /alert-x/.test(u) ? new Response("", { status: 522 }) : new Response(list);
    const r = await fetchRcb({ t: 123, items: [] }); assert.equal(r.t, 123); assert.ok(r.bad);
    globalThis.fetch = async u => new Response(/alert-x/.test(u) ? `<article>${h("Godz. 10:00")}${A}${B}lubelskiego.</p></article>` : list);
    const g = await fetchRcb({ t: 123, items: [] }); assert.ok(g.t > 123 && !g.bad && g.items[0].updates[0].level === 2)
  } finally { globalThis.fetch = real }
});

test("powiadomienia: tylko to, co leci w stronę Polski", () => {
  const P = { thr: 100, inPL: true, near: true, toward: true }, f = (id, dist, o = {}) => ({ x: { id, type: "uav", lifecycle: "uncertain", region: "Львівська область", locality: "Львів" }, pos: [50, 24], hdg: 290, speed: 180, dist, inPL: dist === 0, toPL: 50, ...o });
  assert.equal(pushThreat([], P), null); assert.equal(pushThreat([f(1, 300)], P), null); assert.equal(pushThreat([f(1, 80, { toPL: null })], P), null);
  assert.equal(pushThreat([f(1, 0), f(2, 80)], P).rank, 4); assert.equal(pushThreat([f(1, 45)], P).rank, 3);
  const m = pushThreat([f(1, 60)], P).msg; assert.match(m.body, /dolot ok\. 15–25 min/)
});
