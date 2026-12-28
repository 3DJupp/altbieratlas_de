// „Stimmt der Preis noch?“: Bestätigungen und neue Preise von der Ortsseite
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { makeDB } from "./d1.mjs";
import * as R from "../src/routes.js";
import { berlinToday } from "../src/termine.js";
import { needsPriceCheck, PRICE_CHECK_DAYS } from "../src/utils.js";

let env, mails;
const realFetch = globalThis.fetch;
const send = async (data, extra = {}) => {
  const waits = [];
  globalThis.fetch = async (url, init) => { mails.push(JSON.parse(init.body)); return new Response("{}"); };
  try {
    const res = await R.postContribution(new Request("http://localhost/api/contributions", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ type: "price", data: { breweryId: "a", size: "0.25", price: 3, date: "2020-01-01", via: "check", ...data }, ...extra }),
    }), env, {}, { waitUntil: (p) => waits.push(p) });
    await Promise.all(waits);
    return { status: res.status, body: await res.json() };
  } finally { globalThis.fetch = realFetch; }
};
const rows = () => env.DB.raw.prepare("SELECT id, status, payload FROM contributions ORDER BY rowid").all()
  .map((r) => ({ ...r, payload: JSON.parse(r.payload) }));

beforeEach(() => {
  mails = [];
  env = { DB: makeDB(), RESEND_API_KEY: "x", ADMIN_EMAIL: "admin@example.com" };
  env.DB.raw.exec(`INSERT INTO venue_types (id, name_de, name_en) VALUES ('pub', 'Kneipe', 'Pub');
    INSERT INTO breweries (id, name, city, lat, lng, type, status) VALUES ('a', 'A', 'X', 51, 6, 'pub', 'approved'), ('b', 'B', 'X', 51, 6, 'pub', 'approved');
    INSERT INTO styles (id, name) VALUES ('s1', 'Eins'), ('s2', 'Zwei');
    INSERT INTO prices (brewery_id, date, size, price, status, style_id) VALUES
      ('a', '2026-01-01', '0,25l', 3.0, 'approved', 's1'), ('a', '2025-01-01', '0.25', 2.5, 'approved', 's1'),
      ('a', '2026-02-01', '0.25', 9.0, 'pending', 's1'), ('a', '2026-01-05', '0.25', 4.0, 'approved', 's2')`);
});

test("Bestätigung: heutiges Datum, bisheriger Preis im Payload, keine Sofort-Mail, bleibt offen", async () => {
  const r = await send({ styleId: "s1" });
  assert.equal(r.status, 201);
  const [c] = rows();
  assert.equal(c.status, "pending");
  assert.equal(c.payload.date, berlinToday());
  assert.deepEqual([c.payload._prevPrice, c.payload._prevDate, c.payload._confirms], [3, "2026-01-01", true]);
  assert.equal(mails.length, 0);
  assert.equal(env.DB.raw.prepare("SELECT COUNT(*) n FROM prices").get().n, 4, "nichts ohne Freigabe");
});

test("Gleiche offene Bestätigung wird zusammengefasst, andere Sorte und anderer Ort nicht", async () => {
  const first = await send({ styleId: "s1" });
  const again = await send({ styleId: "s1" });
  assert.equal(again.body.id, first.body.id);
  assert.equal(again.body.duplicate, true);
  await send({ styleId: "s2", price: 4 });
  await send({ breweryId: "b" });
  assert.equal(rows().length, 3);
});

test("Nach einer Entscheidung zählt eine neue Bestätigung wieder", async () => {
  await send({ styleId: "s1" });
  env.DB.raw.exec("UPDATE contributions SET status = 'rejected'");
  await send({ styleId: "s1" });
  assert.equal(rows().length, 2);
});

test("Neuer Preis: Vergleich im Payload, Admin bekommt die Mail sofort", async () => {
  await send({ styleId: "s1", price: 3.2 });
  const [c] = rows();
  assert.deepEqual([c.payload._prevPrice, c.payload._confirms], [3, false]);
  assert.equal(mails.length, 1);
  assert.match(mails[0].text, /Bisher: 3,00/);
});

test("Formular-Meldung behält ihr Datum und wird nie zusammengefasst", async () => {
  await send({ styleId: "s1", via: undefined, date: "2026-03-01" });
  await send({ styleId: "s1", via: undefined, date: "2026-03-01" });
  assert.deepEqual(rows().map((c) => c.payload.date), ["2026-03-01", "2026-03-01"]);
  assert.equal(mails.length, 2);
});

test("Felder mit _ kommen nie vom Client", async () => {
  await send({ breweryId: "b", via: undefined, _confirms: true, _admin: "admin", _prevPrice: 1 });
  const { payload } = rows()[0];
  assert.deepEqual([payload._confirms, payload._admin, payload._prevPrice], [undefined, undefined, undefined]);
  assert.equal(mails.length, 1);
});

test("Frage erscheint ab derselben Altersgrenze in Server und Browser", () => {
  const now = Date.parse("2026-12-28T12:00:00Z");
  assert.ok(needsPriceCheck({ date: "2026-11-28" }, now));
  assert.ok(!needsPriceCheck({ date: "2026-11-29" }, now));
  assert.ok(!needsPriceCheck(null, now));
  const html = readFileSync(new URL("../public/ort.html", import.meta.url), "utf8");
  assert.equal(Number(html.match(/PRICE_CHECK_DAYS = (\d+)/)[1]), PRICE_CHECK_DAYS);
});
