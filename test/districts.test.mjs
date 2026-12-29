// Stadtteilseiten /stadt/<stadt>/<stadtteil>: Grenze, Inhalt, Verlinkung, Admin
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { makeDB } from "./d1.mjs";
import * as R from "../src/routes.js";

const ASSETS = { fetch: async (req) => new Response(readFileSync(new URL(`../public${new URL(req.url).pathname}`, import.meta.url), "utf8"), { headers: { "content-type": "text/html" } }) };
const TOKEN = "t".repeat(64);
const today = new Date().toISOString().slice(0, 10);
let env;
const city = (path) => R.serveCity(new Request(`https://x${path}`), env);
const admin = (fn, body, params = {}, method = "POST") => fn(new Request("https://x/api/admin/x", {
  method, headers: { cookie: `atlas_session=${TOKEN}`, "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}),
}), env, params);

beforeEach(() => {
  env = { DB: makeDB(), ASSETS };
  const db = env.DB.raw;
  db.prepare("INSERT INTO admin_users (username, password_hash) VALUES ('admin', 'x')").run();
  db.prepare("INSERT INTO admin_sessions (token, username, expires_at) VALUES (?, 'admin', ?)").run(TOKEN, new Date(Date.now() + 3600e3).toISOString());
  db.exec("INSERT INTO venue_types (id, name_de, name_en) VALUES ('pub', 'Kneipe', 'Pub')");
  const venue = (id, district, o = {}) => db.prepare(
    "INSERT INTO breweries (id, name, type, city, district, address, lat, lng, status, verified, is_historical) VALUES (?, ?, 'pub', 'Mühlstadt', ?, ?, 51, 6, 'approved', ?, ?)"
  ).run(id, `Ort ${id}`, district, `Gasse ${id}, 12345 Mühlstadt`, o.verified ?? 1, o.historical || 0);
  for (const id of ["n1", "n2", "n3"]) venue(id, "Süd Ost");
  venue("n4", "Süd-Ost");                       // andere Schreibweise, gleicher Slug
  venue("s1", "West"); venue("s2", "West"); venue("s3", "West");
  venue("s4", "West", { historical: 1 }); venue("s5", "West", { verified: 0 }); // zählen nicht
  venue("ohne", null);
  const price = (id, p) => db.prepare("INSERT INTO prices (brewery_id, date, size, price, status) VALUES (?, ?, '0.25', ?, 'approved')").run(id, today, p);
  price("n1", 3); price("n2", 4); price("s1", 8);
});

test("Seite erst ab vier aktiven, geprüften Orten", async () => {
  assert.deepEqual(R.districtPaths(await R.districtIndex(env)), ["muehlstadt/sued-ost"]);
  assert.equal((await city("/stadt/muehlstadt/sued-ost")).status, 200);
  const thin = await city("/stadt/muehlstadt/west");
  assert.equal(thin.status, 302);
  assert.equal(thin.headers.get("location"), "https://x/stadt/muehlstadt");
  for (const p of ["/stadt/muehlstadt/fehlt", "/stadt/fehlt/sued-ost", "/stadt/muehlstadt/sued-ost/mehr"]) assert.equal((await city(p)).status, 404, p);
});

test("Stadtteilseite zeigt nur eigene Orte, eigene Metadaten und den Vergleich mit der Stadt", async () => {
  const html = await (await city("/stadt/muehlstadt/sued-ost")).text();
  assert.match(html, /<h1 id="city-h1">Altbier in Mühlstadt-Süd[ -]Ost<\/h1>/);
  assert.match(html, /rel="canonical" href="https:\/\/altbieratlas\.de\/stadt\/muehlstadt\/sued-ost"/);
  for (const id of ["n1", "n4"]) assert.ok(html.includes(`href="/ort/${id}"`));
  assert.ok(!html.includes('href="/ort/s1"') && !html.includes('href="/ort/ohne"'));
  assert.match(html, /im Schnitt 3,50\u00a0€, in ganz Mühlstadt 5,00\u00a0€/);
  assert.match(html, /data-lede-en="4 places with Altbier[^"]*€\u00a0?3\.50/);
  assert.ok(html.includes('data-all>Ganz Mühlstadt</a>'));
  const ld = JSON.parse(html.match(/<script type="application\/ld\+json">(.*?)<\/script>\s*<\/head>/s)[1]);
  const crumbs = ld["@graph"].find((x) => x["@type"] === "BreadcrumbList").itemListElement;
  assert.deepEqual(crumbs.map((c) => c.position), [1, 2, 3, 4]);
  assert.equal(crumbs[2].item, "https://altbieratlas.de/stadt/muehlstadt");
});

test("Stadtseite verlinkt den Stadtteil und bleibt sonst vollständig", async () => {
  const html = await (await city("/stadt/muehlstadt")).text();
  assert.ok(html.includes('href="/stadt/muehlstadt/sued-ost"'));
  assert.ok(!html.includes("/stadt/muehlstadt/west"));
  assert.ok(html.includes('href="/ort/s1"') && html.includes('href="/ort/ohne"'));
  assert.ok(!html.includes('<span class="cc-addr">Gasse'));
});

test("Sitemap und Ortsseite kennen nur vorhandene Stadtteilseiten", async () => {
  const xml = await (await R.sitemap(new Request("https://x/sitemap.xml"), env)).text();
  assert.ok(xml.includes("/stadt/muehlstadt/sued-ost<") && !xml.includes("/stadt/muehlstadt/west"));
  const api = async (id) => (await (await R.getBrewery(new Request("https://x/"), env, { id })).json()).brewery;
  assert.equal((await api("n1")).districtSlug, "sued-ost");
  assert.equal((await api("s1")).districtSlug, null);
  assert.equal((await api("ohne")).districtSlug, null);
  const page = async (id) => (await R.serveOrt(new Request(`https://x/ort/${id}`), env, { id })).text();
  assert.ok((await page("n1")).includes('<a href="/stadt/muehlstadt/sued-ost">'));
  assert.ok(!(await page("s1")).includes("/stadt/muehlstadt/west"));
});

test("Admin: Vorschlag speichert nichts, Übernehmen prüft Namen und braucht eine Sitzung", async () => {
  const real = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ address: { suburb: "Nord", quarter: "Dorf", city: "Mühlstadt" } });
  try {
    const r = await admin(R.adminDistrictSuggestion, null, { id: "ohne" }, "GET");
    assert.deepEqual(await r.json(), { suggestion: "Nord", city: "Mühlstadt" });
  } finally { globalThis.fetch = real; }
  const get = (id) => env.DB.raw.prepare("SELECT district FROM breweries WHERE id = ?").get(id).district;
  assert.equal(get("ohne"), null);
  assert.equal((await admin(R.adminApplyDistricts, { items: [{ id: "ohne", district: "West" }, { id: "s1", district: "<b>" }] })).status, 400);
  assert.equal(get("ohne"), null, "bei einem Fehler wird nichts gespeichert");
  assert.deepEqual(await (await admin(R.adminApplyDistricts, { items: [{ id: "ohne", district: " West " }] })).json(), { ok: true, updated: 1 });
  assert.equal(get("ohne"), "West");
  assert.equal((await city("/stadt/muehlstadt/west")).status, 200);
  assert.equal((await admin(R.adminUpdateBrewery, { district: "" }, { id: "ohne" }, "PUT")).status, 200);
  assert.equal(get("ohne"), null);
  assert.equal((await R.adminApplyDistricts(new Request("https://x/", { method: "POST", body: "{}" }), env)).status, 401);
});

test("Grenze in Admin und Server gleich", () => {
  const html = readFileSync(new URL("../public/admin.html", import.meta.url), "utf8");
  assert.equal(Number(html.match(/DISTRICT_MIN = (\d+)/)[1]), R.MIN_DISTRICT_PLACES);
});
