// ============================================================
// Altbieratlas — Header, Footer und Asset-Versionen im HTML
// ============================================================
// public/shell.js baut Header und Footer im Browser. Ohne JavaScript fehlte
// damit die komplette Navigation: Crawler sahen auf vielen Seiten kaum interne
// Links, und Besucher einen Sprung, sobald der Header nachkam. Der Worker setzt
// deshalb dieselbe Navigation schon ins HTML; renderShell() ersetzt sie danach
// durch die bedienbare Fassung. test/shell.test.mjs prüft, dass beide dieselben
// Links in derselben Reihenfolge enthalten.
//
// Bewusst reine String-Funktionen (kein HTMLRewriter), damit sie in den
// Node-Tests laufen.
// ============================================================

import { escHtml } from "./routes.js";

// activeNav-Schlüssel, Pfad, i18n-Schlüssel, deutscher Text
const NAV = [
  ["map", "/", "nav.map", "Karte"],
  ["knowledge", "/wissen", "nav.knowledge", "Wissen"],
  ["styles", "/sorten", "nav.styles", "Sorten"],
  ["magazine", "/magazin", "nav.magazine", "Magazin"],
  ["rankings", "/ranglisten", "nav.rankings", "Ranglisten"],
  ["rivals", "/rivalen", "nav.rivals", "Rivalen"],
  ["contribute", "/beitragen", "nav.contribute", "Beitragen"],
];

const FOOTER_COLUMNS = [
  ["footer.contribute", "Mitmachen", [
    ["/beitragen?typ=preis", "contrib.type.price", "Preis melden"],
    ["/beitragen?typ=ort", "contrib.type.brewery", "Ort eintragen"],
    ["/beitragen?typ=sorte", "contrib.type.style", "Sorte & Geschmacksnotizen"],
    ["/beitragen?typ=event", "contrib.type.event", "Event melden"],
  ]],
  ["footer.about", "Über den Atlas", [
    ["/wissen", "know.title", "Altbier-Wissen"],
    ["/sorten", "know.styles", "Sorten"],
    ["/termine", "nav.dates", "Termine"],
    ["/magazin", "nav.magazine", "Magazin"],
    ["/ranglisten", "nav.rankings", "Ranglisten"],
    ["/rivalen", "nav.rivals", "Rivalen"],
    ["/kooperation", "footer.coop", "Kooperation & Presse"],
  ]],
  ["footer.cities", "Städte", null],
  ["footer.legal", "Rechtliches", [
    ["/impressum", "nav.imprint", "Impressum"],
    ["/impressum#datenschutz", "footer.privacy", "Datenschutz"],
  ]],
];

// Wie FOOTER_CITY_MAX in public/shell.js
const FOOTER_CITY_MAX = 5;

export function headerHtml(activeNav = "") {
  const links = NAV.map(([key, href, i18n, label]) =>
    `<a href="${href}" class="${key === activeNav ? "active" : ""}" data-i18n="${i18n}">${label}</a>`).join("");
  // Die Knöpfe stehen nur als Platzhalter da, damit nichts springt
  return `<header class="atlas-header"><div class="container inner">`
    + `<a class="brand" href="/"><span class="mark" aria-hidden="true">A</span><span class="wordmark">Altbieratlas</span></a>`
    + `<nav class="nav" aria-label="primary">${links}</nav>`
    + `<div class="header-controls"><button class="lang-toggle" title="Sprache / Language">DE</button>`
    + `<button class="theme-toggle" aria-label="Theme">☾</button>`
    + `<button class="hamburger" aria-label="Menü öffnen" aria-expanded="false"><span></span><span></span><span></span></button></div>`
    + `</div></header>`;
}

// cities: [{ slug, city, count, current }], nach Ortanzahl sortiert (wie /api/config)
export function footerHtml(cities = []) {
  const shown = cities.filter((c) => (c.current ?? c.count) > 1).slice(0, FOOTER_CITY_MAX);
  const li = ([href, i18n, label]) => `<li><a href="${href}" data-i18n="${i18n}">${escHtml(label)}</a></li>`;
  const cityItems = shown.map((c) => `<li><a href="/stadt/${escHtml(encodeURIComponent(c.slug))}">${escHtml(c.city)}</a></li>`).join("")
    + (cities.length > shown.length || !cities.length ? li(["/staedte", "footer.moreCities", "Weitere →"]) : "");
  const cols = FOOTER_COLUMNS.map(([i18n, title, items]) =>
    `<div><h4 data-i18n="${i18n}">${title}</h4><ul${items ? "" : ' id="shell-cities"'}>${items ? items.map(li).join("") : cityItems}</ul></div>`).join("");
  return `<footer class="atlas-footer"><div class="container"><div class="grid">`
    + `<div><div style="display:flex;align-items:center;gap:10px;margin-bottom:10px"><span class="brand"><span class="mark">A</span><span class="wordmark">Altbieratlas</span></span></div>`
    + `<p data-i18n="footer.madeWith">Mit Liebe für das rheinische Bier gebaut. Gemeinschaftlich gepflegt.</p></div>`
    + `${cols}</div></div></footer>`;
}

export function injectShell(html, cities = []) {
  const active = html.match(/renderShell\(\{\s*activeNav:\s*"([a-z]*)"/)?.[1] || "";
  return html
    .replace('<div id="shell-header"></div>', () => `<div id="shell-header" data-ssr="1">${headerHtml(active)}</div>`)
    .replace('<div id="shell-footer"></div>', () => `<div id="shell-footer">${footerHtml(cities)}</div>`);
}

// ---- Asset-Versionen -------------------------------------------------
// Skripte und Styles bekommen die Worker-Version als ?v=… und dürfen dann ein
// Jahr im Browser liegen. Nach einem Deploy ändert sich die URL, alte Dateien
// können also nie zu neuem HTML geladen werden (und umgekehrt).
export const assetVersion = (env) => String(env.CF_VERSION_METADATA?.id || "").replace(/[^a-z0-9]/gi, "").slice(0, 10);

const VERSIONED = /\b(src|href)="\/?((?:config|i18n|api-client|shell)\.js|styles\.css)"/g;

export function versionAssets(html, version) {
  return version ? html.replace(VERSIONED, (m, attr, file) => `${attr}="/${file}?v=${version}"`) : html;
}

const YEAR = "public, max-age=31536000, immutable";

// Cache-Control für eine statische Datei oder null (Vorgabe von ASSETS behalten).
// ?v= zählt nur, wenn es die laufende Version ist: Während eines Rollouts darf
// der alte Worker seine Datei nicht unter der neuen Version festschreiben.
export function assetCacheControl(url, version) {
  if (/^\/(fonts|vendor)\/.+\.[a-z0-9]+$/.test(url.pathname)) return YEAR;
  if (version && url.searchParams.get("v") === version && /\.(js|css)$/.test(url.pathname)) return YEAR;
  if (/^\/(favicon|icon-|apple-touch-icon|og-image|images\/)/.test(url.pathname)) return "public, max-age=86400, stale-while-revalidate=604800";
  return null;
}
