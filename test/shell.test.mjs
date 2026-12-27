// Header und Footer gibt es zweimal: public/shell.js (Browser) und src/shell.js
// (Server). Dazu Asset-Versionen, Cache-Regeln und der Router.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { headerHtml, footerHtml, injectShell, versionAssets, assetCacheControl, assetVersion } from "../src/shell.js";
import { match } from "../src/worker.js";
import { CITY_LEDE } from "../src/routes.js";

const read = (p) => readFileSync(new URL(`../public/${p}`, import.meta.url), "utf8");
const client = read("shell.js");
const links = (html) => [...html.matchAll(/href="(\/[^"]*)"[^>]*data-i18n="([^"]+)"[^>]*>([^<]*)/g)].map((m) => [m[1], m[2], m[3]]);

test("Header und Footer: Server führt dieselben Links wie der Browser", () => {
  const server = links(headerHtml() + footerHtml());
  assert.ok(server.length > 15);
  for (const [href, key] of server) {
    assert.ok(client.includes(`"${href}"`) || client.includes(`href="${href}"`), `${href} fehlt in public/shell.js`);
    assert.ok(client.includes(key), `${key} fehlt in public/shell.js`);
  }
  // umgekehrt: jeder feste interne Link der Browser-Fassung steht auch im Server-HTML
  const hrefs = new Set(server.map((l) => l[0]));
  for (const m of client.matchAll(/<a href="(\/[a-z?=#]+)" data-i18n=/g)) assert.ok(hrefs.has(m[1]), `${m[1]} fehlt in src/shell.js`);
});

function i18nDe() {
  const ctx = { document: { addEventListener() {}, documentElement: {}, querySelectorAll: () => [], dispatchEvent() {}, readyState: "loading" }, localStorage: { getItem: () => null, setItem() {} }, location: { search: "", href: "https://x/" }, URLSearchParams, CustomEvent: class {}, console };
  ctx.window = ctx;
  vm.runInNewContext(read("i18n.js"), ctx);
  return ctx.t;
}

test("Stadt-Einleitungen: Server und i18n.js zeigen denselben Text", () => {
  const t = i18nDe();
  for (const [slug, text] of Object.entries(CITY_LEDE)) assert.equal(text, t(`city.lede.${slug}`));
});

test("Header und Footer: deutsche Texte stimmen mit i18n.js überein", () => {
  const t = i18nDe();
  for (const [, key, label] of links(headerHtml() + footerHtml())) {
    assert.equal(label.replace(/&amp;/g, "&"), t(key), key);
  }
});

test("injectShell markiert den aktiven Punkt und escapt Städte", () => {
  const html = injectShell('<div id="shell-header"></div><div id="shell-footer"></div><script>renderShell({ activeNav: "styles" })</script>',
    [{ slug: "a", city: "A<b>$&", count: 3 }]);
  assert.match(html, /data-ssr="1"/);
  assert.match(html, /href="\/sorten" class="active"/);
  assert.ok(html.includes("A&lt;b&gt;$&"));
});

test("jede Seite hat die Platzhalter für Header und Footer", () => {
  for (const p of ["index", "sorte", "sorten", "termine", "magazin", "ort", "event", "stadt"]) {
    const html = read(`${p}.html`);
    assert.ok(html.includes('<div id="shell-header"></div>') && html.includes('<div id="shell-footer"></div>'), p);
  }
});

test("Assets: Version nur für eigene Skripte, lange Laufzeit nur bei passender Version", () => {
  const v = assetVersion({ CF_VERSION_METADATA: { id: "abcdef12-3456-7890" } });
  assert.equal(v, "abcdef1234");
  assert.equal(versionAssets('<script src="shell.js"></script><script src="/x.js"></script>', v), '<script src="/shell.js?v=abcdef1234"></script><script src="/x.js"></script>');
  const cc = (u) => assetCacheControl(new URL(u, "https://x"), v);
  assert.match(cc("/shell.js?v=abcdef1234"), /immutable/);
  assert.equal(cc("/shell.js?v=andere"), null);
  assert.equal(cc("/shell.js"), null);
  assert.match(cc("/fonts/a.woff2"), /immutable/);
});

test("Router: kaputtes %-Escape ist kein Treffer statt eines Fehlers", () => {
  assert.ok(!match("/api/breweries/:id", "/api/breweries/%E0"));
  assert.equal(match("/api/breweries/:id", "/api/breweries/a%20b").id, "a b");
});
