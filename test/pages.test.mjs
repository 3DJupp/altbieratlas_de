// Sortenseiten, Terminseite, Event-Markup und die Preisregeln dahinter
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { makeDB } from "./d1.mjs";
import { loadStyle, indexableStyles, serveStyle } from "../src/styles.js";
import { serveTermine, nextByRule, RECURRING, berlinToday } from "../src/termine.js";
import { serveEvent, getStats } from "../src/routes.js";
import worker from "../src/worker.js";
import { isFreshPrice, priceCutoff } from "../src/utils.js";

const ASSETS = { fetch: async (req) => new Response(readFileSync(new URL(`../public${new URL(req.url).pathname}`, import.meta.url), "utf8"), { headers: { "content-type": "text/html" } }) };
const daysAgo = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);

function fixture() {
  const DB = makeDB();
  DB.raw.exec("PRAGMA foreign_keys = OFF");
  const venue = (id, type = "pub", extra = {}) => DB.raw.prepare(
    "INSERT INTO breweries (id, name, type, city, country, lat, lng, status, verified, is_historical) VALUES (?, ?, ?, 'Teststadt', 'DE', 51, 6, ?, 1, ?)"
  ).run(id, `Ort ${id}`, type, extra.status || "approved", extra.historical || 0);
  venue("brau", "brewery"); venue("a"); venue("b"); venue("alt"); venue("zu", "pub", { historical: 1 }); venue("neu", "pub", { status: "pending" });
  const style = (id, name, abv, ibu, home = "brau") => DB.raw.prepare(
    "INSERT INTO styles (id, name, abv, ibu, tasting_de, tasting_en, primary_brewery_id) VALUES (?, ?, ?, ?, 'mild', 'mild', ?)").run(id, name, abv, ibu, home);
  style("eins", "Eins Alt", 4.8, 30); style("zwei", "Zwei Alt", 5, 40); style("leer", "Leer Alt", null, null);
  const pours = (v, s) => DB.raw.prepare("INSERT INTO brewery_styles VALUES (?, ?)").run(v, s);
  for (const v of ["brau", "a", "b", "alt", "zu", "neu"]) pours(v, "eins");
  pours("b", "zwei"); pours("brau", "leer");
  const price = (v, p, days, s = null, size = "0.25") => DB.raw.prepare(
    "INSERT INTO prices (brewery_id, date, size, price, source, status, style_id) VALUES (?, ?, ?, ?, 'x', 'approved', ?)").run(v, daysAgo(days), size, p, s);
  price("a", 2.5, 400); price("a", 3, 10);  // nur die jüngste Meldung zählt
  price("b", 9, 5);                         // zwei Sorten, ohne Angabe: keiner zuordnen
  price("b", 4, 6, "eins");
  price("alt", 1, 365 * 5);                 // zu alt für Vergleiche
  return { DB, ASSETS };
}

test("Preis zählt drei Jahre lang im Vergleich", () => {
  const now = new Date("2026-12-27T12:00:00Z");
  assert.equal(priceCutoff(now), "2023-12-27");
  assert.ok(isFreshPrice({ date: "2023-12-27" }, now));
  assert.ok(!isFreshPrice({ date: "2023-12-26" }, now));
  assert.ok(!isFreshPrice(null, now));
});

test("Sorte: Orte, jüngster Preis, Zuordnung und Durchschnitt", async () => {
  const d = await loadStyle(fixture(), "eins");
  // reine Brauerei, historischer und ungeprüfter Ort fehlen; alter Preis steht hinten
  assert.deepEqual(d.venues.map((v) => v.id), ["a", "b", "alt"]);
  assert.deepEqual(d.venues.map((v) => v.price.price), [3, 4, 1]);
  assert.equal(d.stats.avgPrice025, 3.5);
  assert.equal(d.style.primaryBrewery.id, "brau");
  assert.equal((await loadStyle(fixture(), "zwei")).venues[0].price, null);
  assert.equal(await loadStyle(fixture(), "fehlt"), null);
});

test("Sorte: nur Seiten mit Substanz werden indexiert", async () => {
  const env = fixture();
  assert.deepEqual((await indexableStyles(env)).map((s) => s.id), ["eins", "zwei"]);
  const page = async (id) => (await serveStyle(new Request(`https://x/sorten/${id}`), env, { id })).text();
  assert.ok(!(await page("eins")).includes('name="robots"'));
  assert.ok((await page("leer")).includes("noindex, follow"));
  assert.equal((await serveStyle(new Request("https://x/sorten/fehlt"), env, { id: "fehlt" })).status, 404);
});

test("Sorte: SSR escapt Namen und verträgt $-Zeichen", async () => {
  const env = fixture();
  env.DB.raw.prepare("UPDATE styles SET name = ?, tasting_de = ? WHERE id = 'eins'").run('<b>$& Alt</b>', "$1 </script>");
  const html = await (await serveStyle(new Request("https://x/sorten/eins"), env, { id: "eins" })).text();
  assert.ok(html.includes('id="st-title">&lt;b&gt;$&amp; Alt&lt;/b&gt;</h1>'));
  assert.ok(html.includes("$1 &lt;/script&gt;"));
  const ld = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1];
  assert.equal(JSON.parse(ld)["@graph"][1].mainEntity.numberOfItems, 3);
});

test("Statistik: Durchschnitt aus der jüngsten Meldung je Ort, ohne alte Preise", async () => {
  const s = await (await getStats(new Request("https://x/api/stats"), fixture())).json();
  assert.equal(s.avgPrice025, 6); // a: 3, b: 9, alt: zu alt
});

test("Feste Tage: dritter Dienstag und dritter Donnerstag", () => {
  const [sticke, latzen] = RECURRING;
  assert.equal(nextByRule(sticke, "2026-12-27"), "2027-01-19");
  assert.equal(nextByRule(sticke, "2027-01-19"), "2027-01-19"); // am Tag selbst
  assert.equal(nextByRule(sticke, "2027-01-20"), "2027-10-19");
  assert.equal(nextByRule(latzen, "2026-12-27"), "2027-03-18");
  assert.equal(berlinToday(new Date("2026-12-31T23:30:00Z")), "2027-01-01");
});

function withEvents() {
  const env = fixture();
  const ev = (id, title, from, to, brewery, status = "approved") => env.DB.raw.prepare(
    "INSERT INTO events (id, title_de, title_en, date, end_date, brewery_id, location, status) VALUES (?, ?, ?, ?, ?, ?, 'Platz', ?)").run(id, title, title, from, to, brewery, status);
  ev("kommt", "Fest <$&>", daysAgo(-10), null, "a");
  ev("laeuft", "Läuft noch", daysAgo(2), daysAgo(-2), null);
  ev("war", "War schon", daysAgo(30), null, null);
  ev("offen", "Ungeprüft", daysAgo(-5), null, null, "pending");
  return env;
}

test("Termine: kommend, vergangen, ungeprüft", async () => {
  const html = await (await serveTermine(new Request("https://x/termine"), withEvents(), "2026-01-01")).text();
  const up = html.match(/id="tm-upcoming">([\s\S]*?)<\/ul>/)[1];
  const past = html.match(/id="tm-past">([\s\S]*?)<\/ul>/)[1];
  assert.ok(up.includes("Fest &lt;$&amp;&gt;") && up.includes("Läuft noch") && !up.includes("War schon"));
  assert.ok(past.includes("War schon") && !past.includes("Läuft noch"));
  assert.ok(!html.includes("Ungeprüft"));
  assert.ok(html.includes('id="tm-empty" hidden') && !html.includes('id="tm-past-section" hidden'));
  assert.equal((html.match(/<time datetime="\d{4}-\d\d-\d\d">/g) || []).length, 2);
  JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
});

test("Event-Markup: Veranstalter ist der Ort, sonst fehlt er", async () => {
  const env = withEvents();
  const ld = async (id) => {
    const html = await (await serveEvent(new Request(`https://x/event?id=${id}`), env)).text();
    return JSON.parse(html.match(/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/)[1])["@graph"][0];
  };
  assert.equal((await ld("kommt")).organizer.name, "Ort a");
  assert.equal((await ld("laeuft")).organizer, undefined);
});

test("i18n: Schlüssel der neuen Seiten gibt es auf Deutsch und Englisch", () => {
  const src = readFileSync(new URL("../public/i18n.js", import.meta.url), "utf8");
  for (const p of ["sorte", "termine"]) {
    const html = readFileSync(new URL(`../public/${p}.html`, import.meta.url), "utf8");
    const keys = new Set([...html.matchAll(/"((?:style|dates|nav|index|know|contrib|title)\.[A-Za-z0-9.]+)"/g)].map((m) => m[1]));
    assert.ok(keys.size > 8);
    for (const k of keys) assert.equal(src.split(`"${k}":`).length - 1, 2, k);
  }
});

test("Sorte: D1-Störung ist 503, kein 404", async () => {
  const broken = { prepare() { throw new Error("D1 weg"); } };
  const log = console.error; console.error = () => {};
  const cache = globalThis.caches;
  globalThis.caches = { default: { match: async () => undefined, put: async () => {}, delete: async () => {} } };
  try {
    const res = await worker.fetch(new Request("https://x/sorten/eins"), { DB: broken, ASSETS }, { waitUntil() {} });
    assert.equal(res.status, 503);
  } finally { console.error = log; globalThis.caches = cache; }
});
