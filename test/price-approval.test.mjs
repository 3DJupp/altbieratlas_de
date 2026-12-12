// Offene Preise (z. B. aus direkter D1-Recherche) dürfen nicht hängen bleiben,
// wenn ihr Ort freigegeben wird, und eine Preisänderung muss den Ort als
// geändert markieren (IndexNow-Sweep, Sitemap-lastmod).
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { makeDB } from "./d1.mjs";
import * as R from "../src/routes.js";

let env;
const TOKEN = "t".repeat(64);
const call = async (fn, body, params) => {
  const res = await fn(new Request("https://altbieratlas.de/api/admin/x", {
    method: "PUT", headers: { cookie: `atlas_session=${TOKEN}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  }), env, params);
  return { status: res.status, body: await res.json() };
};
const statuses = (breweryId) => env.DB.raw
  .prepare("SELECT status FROM prices WHERE brewery_id = ? ORDER BY id").all(breweryId).map((r) => r.status);
const updatedAt = (id) => env.DB.raw.prepare("SELECT updated_at FROM breweries WHERE id = ?").get(id).updated_at;

beforeEach(() => {
  env = { DB: makeDB() };
  const db = env.DB.raw;
  db.prepare("INSERT INTO admin_users (username, password_hash) VALUES ('admin', 'x')").run();
  db.prepare("INSERT INTO admin_sessions (token, username, expires_at) VALUES (?, 'admin', ?)")
    .run(TOKEN, new Date(Date.now() + 3600e3).toISOString());
  db.exec(`INSERT INTO venue_types (id, name_de, name_en) VALUES ('pub', 'Kneipe', 'Pub')`);
  db.exec(`INSERT INTO breweries (id, name, city, lat, lng, type, status, updated_at) VALUES
    ('neu', 'Neu', 'X', 51, 6, 'pub', 'pending', '2026-01-01 00:00:00'),
    ('alt', 'Alt', 'X', 51, 6, 'pub', 'approved', '2026-01-01 00:00:00')`);
  db.exec(`INSERT INTO prices (brewery_id, date, size, price, status) VALUES
    ('neu', '2026-12-01', '0.25', 2.5, 'pending'),
    ('neu', '2026-12-01', '0.4', 4.0, 'pending'),
    ('neu', '2026-11-01', '0.2', 9.0, 'rejected'),
    ('alt', '2026-12-01', '0.25', 3.0, 'pending')`);
});

test("Freigabe eines Orts gibt seine offenen Preise mit frei, abgelehnte bleiben abgelehnt", async () => {
  const r = await call(R.adminUpdateBrewery, { status: "approved", verified: 1 }, { id: "neu" });
  assert.equal(r.status, 200);
  assert.deepEqual(statuses("neu"), ["approved", "approved", "rejected"]);
  assert.deepEqual(statuses("alt"), ["pending"], "andere Orte bleiben unberührt");
});

test("Bearbeiten eines schon freigegebenen Orts gibt keine offenen Preise frei", async () => {
  const r = await call(R.adminUpdateBrewery, { status: "approved", name: "Alt 2" }, { id: "alt" });
  assert.equal(r.status, 200);
  assert.deepEqual(statuses("alt"), ["pending"]);
});

test("Freigabe mit gleichzeitiger ID-Umbenennung gibt die Preise unter der neuen ID frei", async () => {
  const r = await call(R.adminUpdateBrewery, { status: "approved", new_id: "neu-2" }, { id: "neu" });
  assert.equal(r.status, 200);
  assert.deepEqual(statuses("neu-2"), ["approved", "approved", "rejected"]);
});

test("Preisänderung markiert den Ort als geändert", async () => {
  const id = env.DB.raw.prepare("SELECT id FROM prices WHERE brewery_id = 'alt'").get().id;
  const r = await call(R.adminUpdatePrice, { status: "approved" }, { id: String(id) });
  assert.equal(r.status, 200);
  assert.deepEqual(statuses("alt"), ["approved"]);
  assert.notEqual(updatedAt("alt"), "2026-01-01 00:00:00");
});
