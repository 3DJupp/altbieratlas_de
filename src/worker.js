// ============================================================
// Altbieratlas — Worker-Entrypoint
// ============================================================
// - /api/*      → JSON-API (siehe routes.js)
// - alles andere → ASSETS-Binding (statische Dateien aus /public)
// ============================================================

import * as R from "./routes.js";
import * as SEO from "./seo.js";
import * as P from "./posts.js";
import { getStyle, serveStyle } from "./styles.js";
import { serveTermine } from "./termine.js";
import { error, hashPassword, sendAdminDigest, digestSchedule, configureCurrency } from "./utils.js";
import { meterEnv } from "./d1meter.js";
import { refreshRatings } from "./googlePlaces.js";

// Muss exakt dem zweiten Eintrag unter [triggers] crons in wrangler.toml entsprechen
const GOOGLE_RATINGS_CRON = "0 4-6 * * 1";
import { isCacheable, withEdgeCache, bumpGeneration, purge, setCacheVersion } from "./cache.js";
import { injectShell, versionAssets, assetVersion, assetCacheControl } from "./shell.js";

// Minimaler Router mit Pfad-Parameter-Matching (/x/:id)
export function match(pattern, path) {
  const pParts = pattern.split("/").filter(Boolean);
  const uParts = path.split("/").filter(Boolean);
  if (pParts.length !== uParts.length) return null;
  const params = {};
  for (let i = 0; i < pParts.length; i++) {
    if (pParts[i].startsWith(":")) {
      // Kaputtes %-Escape (/api/breweries/%E0): keine Route → 404 statt 500
      try { params[pParts[i].slice(1)] = decodeURIComponent(uParts[i]); } catch { return null; }
    } else if (pParts[i] !== uParts[i]) {
      return null;
    }
  }
  return params;
}

// Legt den ersten Admin-User aus dem INITIAL_ADMIN-Secret an,
// falls noch keine Admin-User existieren.
// Secret-Format (JSON): {"username":"...","password":"...","email":"..."}
// Nach dem ersten Login sollte das Secret im Dashboard entfernt werden.
// Pro Isolate nur so lange prüfen, bis ein Admin existiert — sonst kostet
// ein vergessenes INITIAL_ADMIN-Secret bei jedem Request eine D1-Abfrage.
let adminExists = false;
async function bootstrapInitialAdmin(env) {
  if (!env.INITIAL_ADMIN || adminExists) return;
  let cfg;
  try { cfg = JSON.parse(env.INITIAL_ADMIN); } catch { return; }
  if (!cfg.username || !cfg.password || String(cfg.password).length < 10) return;
  const row = await env.DB.prepare("SELECT 1 AS n FROM admin_users LIMIT 1").first();
  if (row) { adminExists = true; return; }
  const hash = await hashPassword(String(cfg.password));
  await env.DB.prepare(
    "INSERT OR IGNORE INTO admin_users (username, password_hash, email) VALUES (?, ?, ?)"
  ).bind(String(cfg.username), hash, cfg.email ? String(cfg.email) : null).run();
  console.log(`[bootstrap] Initialer Admin '${cfg.username}' angelegt.`);
}

// Kanonische Ziel-URL einer Ortsseite: /ort/<slug> bzw. /ort ohne ID.
// Wird von allen Legacy-Weiterleitungen genutzt, damit keine Redirect-Ketten
// entstehen (/brauerei.html?id=x → /ort?id=x → /ort/x kostet zwei Hops).
function ortUrl(request) {
  const dest = new URL(request.url);
  const id = dest.searchParams.get("id");
  dest.pathname = id ? `/ort/${encodeURIComponent(id)}` : "/ort";
  dest.searchParams.delete("id");
  return dest.toString();
}

// Eigene 404-Seite (public/404.html) mit korrektem Status ausliefern.
// Echter Status statt leerer Seiten-Shell mit 200 — sonst meldet die
// Search Console jede tote Orts- oder Event-URL als Soft 404.
async function notFoundPage(env, request) {
  if (!env.ASSETS) return new Response("Not found", { status: 404, headers: { "x-robots-tag": "noindex" } });
  const assetUrl = new URL(request.url);
  assetUrl.pathname = "/404.html";
  const res = await env.ASSETS.fetch(new Request(assetUrl.toString(), request));
  if (!res.ok) return new Response("Not found", { status: 404, headers: { "x-robots-tag": "noindex" } });
  return new Response(res.body, {
    status: 404,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex" },
  });
}

// Städte für den Footer. Pro Isolate zehn Minuten gemerkt, damit auch Seiten
// ohne Edge-Cache (Formulare) nicht bei jedem Aufruf D1 abfragen.
let footerCities = { at: 0, list: [] };
async function citiesForFooter(env) {
  if (!env.DB) return [];
  if (footerCities.list.length && Date.now() - footerCities.at < 600000) return footerCities.list;
  const list = Object.entries(await R.cityIndex(env))
    .map(([slug, e]) => ({ slug, city: e.city, count: e.total, current: e.current }));
  if (list.length) footerCities = { at: Date.now(), list };
  return list;
}

// Jede HTML-Antwort bekommt Navigation, Footer und versionierte Asset-URLs.
// Der ETag der Vorlage gilt danach nicht mehr, sonst antwortete ASSETS mit 304
// auf eine Seite, deren Navigation oder Asset-Version sich geändert hat.
async function finishHtml(request, env, res) {
  if (!(res.headers.get("content-type") || "").includes("text/html") || !res.body) return res;
  // Fehlerseiten lösen keine Städte-Abfrage aus (Scanner treffen sie ständig)
  const cities = res.status === 404 ? footerCities.list : await citiesForFooter(env);
  const html = versionAssets(injectShell(await res.text(), cities), assetVersion(env));
  const headers = new Headers(res.headers);
  for (const h of ["etag", "last-modified", "content-length"]) headers.delete(h);
  return new Response(html, { status: res.status, statusText: res.statusText, headers });
}

const ROUTES = [
  // --- Public ---
  ["GET",    "/api/config",                                R.getPublicConfig],
  ["GET",    "/api/stats",                                 R.getStats],
  ["GET",    "/api/breweries",                             R.listBreweries],
  ["GET",    "/api/breweries/:id",                         R.getBrewery],
  ["GET",    "/api/styles",                                R.listStyles],
  ["GET",    "/api/styles/:id",                            getStyle],
  ["GET",    "/api/prices",                                R.listPrices],
  ["POST",   "/api/prices",                                R.postPrice],
  ["GET",    "/api/events",                                R.listEvents],
  ["GET",    "/api/events/calendar.ics",                  R.eventsIcs],
  ["GET",    "/api/events/feed.xml",                      R.eventsAtom],
  ["GET",    "/api/events/:id/calendar.ics",              R.eventIcs],
  ["GET",    "/api/events/:id",                           R.getEvent],
  ["GET",    "/api/rivals/votes",                           R.getRivalVotes],
  ["POST",   "/api/rivals/vote",                            R.postRivalVote],
  ["GET",    "/api/venue-types",                            R.listVenueTypes],
  ["GET",    "/api/offers",                                R.listOffers],
  ["GET",    "/api/glossary",                              R.listGlossary],
  ["GET",    "/api/posts",                                 P.listPosts],
  ["GET",    "/api/posts/:id",                             P.getPost],
  ["GET",    "/api/geocode",                               R.geocode],
  ["POST",   "/api/contact",                               R.postContact],
  ["POST",   "/api/contributions",                         R.postContribution],
  ["GET",    "/api/contributions/status",                  R.contributionStatus],
  // --- OG-Image ---
  ["GET",    "/api/og/ort",                                R.serveOgBrewery],
  // --- Untappd ---
  ["GET",    "/api/untappd/brewery/:id",                   R.getUntappdBrewery],
  // --- Admin ---
  ["POST",   "/api/admin/login",                           R.adminLogin],
  ["POST",   "/api/admin/logout",                          R.adminLogout],
  ["GET",    "/api/admin/me",                              R.adminMe],
  ["POST",   "/api/admin/request-reset",                   R.adminRequestReset],
  ["POST",   "/api/admin/reset-password",                  R.adminResetPassword],
  ["GET",    "/api/admin/stats",                           R.adminStats],
  ["GET",    "/api/admin/contributions",                   R.adminListContributions],
  ["POST",   "/api/admin/contributions/:id/approve",       R.adminApprove],
  ["POST",   "/api/admin/contributions/:id/reject",        R.adminReject],
  ["GET",    "/api/admin/breweries",                       R.adminListBreweries],
  ["POST",   "/api/admin/breweries",                       R.adminCreateBrewery],
  ["PUT",    "/api/admin/breweries/:id",                   R.adminUpdateBrewery],
  ["DELETE", "/api/admin/breweries/:id",                   R.adminDeleteBrewery],
  ["GET",    "/api/admin/breweries/:id/place-search",      R.adminPlaceSearch],
  ["DELETE", "/api/admin/breweries/:id/untappd-cache",     R.adminClearUntappdCache],
  ["GET",    "/api/admin/breweries/:id/district-suggestion", R.adminDistrictSuggestion],
  ["POST",   "/api/admin/districts",                       R.adminApplyDistricts],
  ["GET",    "/api/admin/translation-gaps",                R.adminTranslationGaps],
  ["POST",   "/api/admin/google-ratings/refresh",          R.adminRefreshGoogleRatings],
  ["POST",   "/api/admin/google-places/backfill",          R.adminPlacesBackfill],
  ["POST",   "/api/admin/google-places/apply",             R.adminPlacesApply],
  ["GET",    "/api/admin/google-places/pin-check",         R.adminPinCheck],
  ["GET",    "/api/admin/offers",                          R.adminListOffers],
  ["POST",   "/api/admin/offers",                          R.adminCreateOffer],
  ["PUT",    "/api/admin/offers/:id",                      R.adminUpdateOffer],
  ["DELETE", "/api/admin/offers/:id",                      R.adminDeleteOffer],
  ["GET",    "/api/admin/rivals",                          R.adminRivalVotes],
  ["POST",   "/api/admin/rivals/reset",                    R.adminResetRivalVotes],
  ["POST",   "/api/admin/digest/send",                     R.adminSendDigest],
  ["GET",    "/api/admin/users",                           R.adminListUsers],
  ["POST",   "/api/admin/users",                           R.adminCreateUser],
  ["PUT",    "/api/admin/users/me/password",               R.adminChangePassword],
  ["DELETE", "/api/admin/users/:username",                 R.adminDeleteUser],
  ["POST",   "/api/admin/breweries/:id/photo",             R.adminUploadBreweryPhoto],
  ["DELETE", "/api/admin/breweries/:id/photo",             R.adminDeleteBreweryPhoto],
  ["GET",    "/api/admin/events",                          R.adminListEvents],
  ["POST",   "/api/admin/events",                          R.adminCreateEvent],
  ["GET",    "/api/admin/events/:id/beers",               R.adminListEventBeers],
  ["POST",   "/api/admin/events/:id/beers",               R.adminAddEventBeer],
  ["PUT",    "/api/admin/events/:id/beers/:beerId",        R.adminUpdateEventBeer],
  ["DELETE", "/api/admin/events/:id/beers/:beerId",        R.adminDeleteEventBeer],
  ["PUT",    "/api/admin/events/:id",                      R.adminUpdateEvent],
  ["DELETE", "/api/admin/events/:id",                      R.adminDeleteEvent],
  ["GET",    "/api/admin/venue-types",                     R.adminListVenueTypes],
  ["POST",   "/api/admin/venue-types",                     R.adminCreateVenueType],
  ["PUT",    "/api/admin/venue-types/:id",                 R.adminUpdateVenueType],
  ["DELETE", "/api/admin/venue-types/:id",                 R.adminDeleteVenueType],
  ["GET",    "/api/admin/prices",                          R.adminListPrices],
  ["POST",   "/api/admin/prices",                          R.adminAddPrice],
  ["PUT",    "/api/admin/prices/:id",                      R.adminUpdatePrice],
  ["DELETE", "/api/admin/prices/:id",                      R.adminDeletePrice],
  ["GET",    "/api/admin/styles",                          R.adminListStyles],
  ["POST",   "/api/admin/styles",                          R.adminCreateStyle],
  ["PUT",    "/api/admin/styles/:id",                      R.adminUpdateStyle],
  ["DELETE", "/api/admin/styles/:id",                      R.adminDeleteStyle],
  ["POST",   "/api/admin/styles/:id/logo",                 R.adminUploadStyleLogo],
  ["DELETE", "/api/admin/styles/:id/logo",                 R.adminDeleteStyleLogo],
  ["GET",    "/api/admin/logos",                           R.adminListLogos],
  ["DELETE", "/api/admin/logos/:key",                      R.adminDeleteLogo],
  ["POST",   "/api/admin/breweries/:id/logo",              R.adminUploadBreweryLogo],
  ["DELETE", "/api/admin/breweries/:id/logo",              R.adminDeleteBreweryLogo],
  ["GET",    "/api/admin/ort-logos",                       R.adminListBreweryLogos],
  ["DELETE", "/api/admin/ort-logos/:key",                  R.adminDeleteBreweryLogoFile],
  ["GET",    "/api/admin/glossary",                        R.adminListGlossary],
  ["POST",   "/api/admin/glossary",                        R.adminCreateGlossary],
  ["PUT",    "/api/admin/glossary/:term",                  R.adminUpdateGlossary],
  ["DELETE", "/api/admin/glossary/:term",                  R.adminDeleteGlossary],
  ["GET",    "/api/admin/posts",                           P.adminListPosts],
  ["POST",   "/api/admin/posts",                           P.adminCreatePost],
  ["PUT",    "/api/admin/posts/:id",                       P.adminUpdatePost],
  ["DELETE", "/api/admin/posts/:id",                       P.adminDeletePost],
  ["GET",    "/api/admin/settings",                        R.adminGetSettings],
  ["PUT",    "/api/admin/settings",                        R.adminUpdateSettings],
];

const worker = {
  async scheduled(event, env, ctx) {
    configureCurrency(env);
    // Wöchentlich (Mo 4, 5 und 6 Uhr UTC, je max. 40 Orte wegen des Subrequest-Limits):
    // Google-Bewertungen auffrischen, die älter als 6 Tage sind; Cache > 30 Tage löschen
    if (event.cron === GOOGLE_RATINGS_CRON) {
      ctx.waitUntil(refreshRatings(env).then(
        (s) => console.log(`[google] Bewertungen: ${s.updated}/${s.total} aktualisiert, ${s.failed} Fehler, ${s.purged} gelöscht, ${s.remaining} offen${s.skipped ? ` (${s.skipped})` : ""}`),
        (e) => console.error("[google] Cron:", e?.message || e),
      ));
      return;
    }
    // Cron läuft stündlich (UTC): jede Stunde IndexNow-Nachmeldung, der
    // Digest nur an den Berliner Wochentagen und Stunden aus SITE_CONFIG
    // (Standard täglich 10 und 22 Uhr), die Erinnerung an liegengebliebene
    // Einreichungen ebenso (Standard Montag 10 Uhr).
    ctx.waitUntil(SEO.sweepIndexNow(env));
    const { digest, reminder } = digestSchedule(env, new Date(event.scheduledTime));
    if (digest || reminder) ctx.waitUntil(sendAdminDigest(env, { reminder }));
  },

  async fetch(request, rawEnv, ctx) {
    // HEAD = GET ohne Body (RFC 9110). Die Handler prüfen auf GET; ohne diese
    // Weiche bekamen Link-Checker und Crawler für jede Seite eine 404.
    if (request.method === "HEAD") {
      const res = await worker.fetch(new Request(request, { method: "GET" }), rawEnv, ctx);
      return new Response(null, { status: res.status, statusText: res.statusText, headers: res.headers });
    }
    const { env, stats } = meterEnv(rawEnv);
    configureCurrency(env);
    setCacheVersion(assetVersion(env));
    const url = new URL(request.url);
    const path = url.pathname;
    // Seiten (keine Dateien) nie bedingt bei ASSETS anfragen, siehe finishHtml()
    if (request.method === "GET" && !path.startsWith("/api/") && !/\.(?!html$)[a-z0-9]+$/i.test(path)
        && (request.headers.has("if-none-match") || request.headers.has("if-modified-since"))) {
      const headers = new Headers(request.headers);
      headers.delete("if-none-match");
      headers.delete("if-modified-since");
      request = new Request(request, { headers });
    }
    const render = async () => {
      const res = await handle(request, env, ctx);
      // Sprachvariante vor dem Cachen anwenden → ?lang=en wird als eigene,
      // fertig umgeschriebene Antwort abgelegt
      return request.method === "GET" && !path.startsWith("/api/")
        ? SEO.applyLangVariant(request, await finishHtml(request, env, res))
        : res;
    };
    const res = isCacheable(request, url)
      ? await withEdgeCache(request, url, ctx, render, () => stats.failed > 0)
      : await render();
    if (stats.queries) console.log(`[d1] ${request.method} ${path} q=${stats.queries} rows=${stats.rowsRead}`);

    // Admin-Änderung erfolgreich → Edge-Cache dieser Colo verwerfen und
    // geänderte Seiten per IndexNow melden
    if (request.method !== "GET" && path.startsWith("/api/admin/") && res.ok
        && !path.startsWith("/api/admin/log") && !path.includes("reset")) {
      bumpGeneration(ctx);
      footerCities = { at: 0, list: [] };
      if (!env.ATLAS_PREVIEW) ctx.waitUntil(SEO.pingIndexNow(env, request));
    }
    // Neue Stimme → Abstimmungsstand nicht erst nach Ablauf der TTL zeigen
    if (request.method === "POST" && path === "/api/rivals/vote" && res.ok) {
      ctx.waitUntil(purge(`${url.origin}/api/rivals/votes`, ctx));
    }
    return withSecurityHeaders(res, path, !!env.ATLAS_PREVIEW);
  },
};
export default worker;

// Sicherheits-Header für jede Antwort (Assets, SSR, API). Kein Skript-CSP, weil
// die Seiten Inline-Skripte nutzen; frame-ancestors verhindert Clickjacking.
// Hochgeladene Bilder (/photos, /logos) laufen in einer Sandbox, damit ein SVG
// mit Skript auf dieser Origin nichts ausführen kann.
const SECURITY_HEADERS = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "x-frame-options": "SAMEORIGIN",
  // Ohne includeSubDomains: Subdomains entscheidet das Dashboard, nicht der Worker
  "strict-transport-security": "max-age=31536000",
};
// Worker Previews (dev.altbieratlas.de, ATLAS_PREVIEW aus [previews.vars]):
// Cloudflare setzt dort kein X-Robots-Tag, also hier für jede Antwort.
function withSecurityHeaders(res, path, preview = false) {
  if (res.status === 101 || res.webSocket) return res;
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) if (!out.headers.has(k)) out.headers.set(k, v);
  if (preview) out.headers.set("x-robots-tag", "noindex, nofollow");
  if (path.startsWith("/photos/") || path.startsWith("/logos/")) {
    out.headers.set("content-security-policy", "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox");
  } else if (!out.headers.has("content-security-policy")) {
    out.headers.set("content-security-policy", "frame-ancestors 'self'");
  }
  return out;
}

async function handle(request, env, ctx) {
  const url = new URL(request.url);

  // Initialen Admin aus Secret anlegen (nur solange INITIAL_ADMIN gesetzt und keine User existieren)
  if (env.INITIAL_ADMIN) await bootstrapInitialAdmin(env);

  // API-Routen
  if (url.pathname.startsWith("/api/")) {
    // Preflight nur für die eigene Origin: die API wird nur von den eigenen
    // Seiten aufgerufen. Fremde Origins bekommen keine CORS-Freigabe.
    if (request.method === "OPTIONS") {
      const origin = request.headers.get("origin");
      if (origin !== url.origin) return new Response(null, { status: 204 });
      return new Response(null, {
        status: 204,
        headers: {
          "access-control-allow-origin": origin,
          "access-control-allow-methods": "GET,POST,PUT,DELETE,OPTIONS",
          "access-control-allow-headers": "content-type",
          "access-control-allow-credentials": "true",
          "vary": "origin",
        },
      });
    }
    for (const [method, pattern, handler] of ROUTES) {
      if (method !== request.method) continue;
      const params = match(pattern, url.pathname);
      if (params) {
        try {
          return await handler(request, env, params, ctx);
        } catch (e) {
          console.error("[worker] handler threw:", e?.stack || e);
          return error(500, "internal-error", { detail: String(e?.message || e) });
        }
      }
    }
    return error(404, "api-route-not-found", { path: url.pathname });
  }

  // Schrägstrich am Ende vereinheitlichen: /seite/ → /seite. Sonst wäre jede Seite
  // unter zwei URLs mit 200 erreichbar. /ort/, /stadt/ und /presse/ haben unten
  // ein eigenes Ziel und sollen keine Weiterleitungskette bilden.
  if (request.method === "GET" && url.pathname.length > 1 && url.pathname.endsWith("/")
      && !/^\/(ort|stadt|presse)\/$/.test(url.pathname)) {
    const dest = new URL(request.url);
    dest.pathname = dest.pathname.replace(/\/+$/, "") || "/";
    return Response.redirect(dest.toString(), 301);
  }

  // Browser, Feedreader und Google fragen /favicon.ico ohne Verweis im HTML an
  if (request.method === "GET" && url.pathname === "/favicon.ico" && env.ASSETS) {
    const icon = new URL("/favicon-32.png", request.url);
    const res = await env.ASSETS.fetch(new Request(icon.toString(), request));
    const out = new Response(res.body, res);
    out.headers.set("cache-control", "public, max-age=86400, stale-while-revalidate=604800");
    return out;
  }

  // Foto-Auslieferung aus R2 (Brauerei-/Ortfotos, kein Fallback)
  if (url.pathname.startsWith("/photos/") && request.method === "GET") {
    const filename = url.pathname.slice(8); // strip "/photos/"
    if (filename && !filename.includes("..") && env.LOGOS) {
      const obj = await env.LOGOS.get(`orte/fotos/${filename}`);
      if (obj) {
        const headers = new Headers();
        headers.set("Content-Type", obj.httpMetadata?.contentType || "image/jpeg");
        headers.set("Cache-Control", "public, max-age=86400, stale-while-revalidate=3600");
        return new Response(obj.body, { headers });
      }
    }
    return new Response("Not found", { status: 404 });
  }

  // Logo-Auslieferung aus R2 (mit Fallback auf SVG-Platzhalter)
  if (url.pathname.startsWith("/logos/") && request.method === "GET") {
    const key = url.pathname.slice(7); // strip "/logos/"
    if (key && !key.includes("..") && env.LOGOS) {
      // Orts-Logos liegen in R2 unter orte/logos/{file}, die öffentliche URL
      // ist aber /logos/orte/{file} — ohne diese Abbildung gäbe es immer 404.
      const r2Key = /^orte\/[^/]+$/.test(key) ? `orte/logos/${key.slice(5)}` : key;
      const obj = await env.LOGOS.get(r2Key);
      if (obj) {
        const headers = new Headers();
        headers.set("Content-Type", obj.httpMetadata?.contentType || "image/png");
        headers.set("Cache-Control", "public, max-age=86400, stale-while-revalidate=3600");
        return new Response(obj.body, { headers });
      }
    }
    // Fallback: SVG-Platzhalter aus public/images/ — nur für Stil-Logos.
    // Fehlt ein Orts-Logo, soll der Client auf die Initialen zurückfallen
    // (onerror), statt ein Bierglas als vermeintliches Logo zu zeigen.
    if (key.startsWith("orte/")) return new Response("Not found", { status: 404 });
    if (env.ASSETS) {
      const fallback = new URL(request.url);
      fallback.pathname = "/images/logo-fallback.svg";
      return env.ASSETS.fetch(new Request(fallback.toString(), request));
    }
    return new Response("Not found", { status: 404 });
  }

  // Dynamische Sitemap (außerhalb /api, damit Crawler sie unter /sitemap.xml finden)
  if (url.pathname === "/sitemap.xml" && (request.method === "GET" || request.method === "HEAD")) {
    try {
      return await R.sitemap(request, env, {});
    } catch (e) {
      console.error("[worker] sitemap threw:", e?.stack || e);
      return new Response("sitemap error", { status: 500 });
    }
  }

  // llms.txt (Überblick) und llms-full.txt (Volltext) für Sprachmodelle
  if ((request.method === "GET" || request.method === "HEAD")
      && (url.pathname === "/llms.txt" || url.pathname === "/llms-full.txt")) {
    try {
      return url.pathname === "/llms.txt"
        ? await SEO.llmsTxt(request, env)
        : await SEO.llmsFullTxt(request, env);
    } catch (e) {
      console.error("[worker] llms threw:", e?.stack || e);
      return new Response("llms.txt error", { status: 500 });
    }
  }

  // IndexNow-Schlüsseldatei (/<INDEXNOW_KEY>.txt), nur wenn das Secret gesetzt ist
  if (request.method === "GET" && url.pathname.endsWith(".txt")) {
    const keyRes = SEO.serveIndexNowKey(env, url.pathname);
    if (keyRes) return keyRes;
  }

  // /<page>.html → /<page>  (301, kanonische Clean URLs)
  // /index.html  → /
  const ALL_PAGES = ["ranglisten", "wissen", "sorten", "beitragen", "rivalen", "kooperation", "impressum", "admin", "ort", "brauerei", "event", "staedte", "magazin", "termine"];
  if (request.method === "GET" && url.pathname.endsWith(".html")) {
    const name = url.pathname.slice(1, -5); // strip leading / and trailing .html
    if (name === "index") {
      const dest = new URL(request.url);
      dest.pathname = "/";
      return Response.redirect(dest.toString(), 301);
    }
    // Legacy: /brauerei.html → /ort/<slug> (canonical rename)
    if (name === "brauerei" || name === "ort") {
      return Response.redirect(ortUrl(request), 301);
    }
    if (ALL_PAGES.includes(name)) {
      const dest = new URL(request.url);
      dest.pathname = `/${name}`;
      return Response.redirect(dest.toString(), 301);
    }
    // stadt.html ist nur die Vorlage der Stadtseiten (Canonical einer festen
    // Stadt), 404.html nur die Fehlerseite — beide nie direkt mit 200 ausliefern
    if (name === "stadt") {
      const dest = new URL(request.url);
      dest.pathname = "/staedte";
      dest.search = "";
      return Response.redirect(dest.toString(), 301);
    }
    if (name === "sorte") {
      const dest = new URL(request.url);
      dest.pathname = "/sorten";
      dest.search = "";
      return Response.redirect(dest.toString(), 301);
    }
    // artikel.html ist nur die Vorlage der Magazin-Artikel
    if (name === "artikel") {
      const dest = new URL(request.url);
      dest.pathname = "/magazin";
      dest.search = "";
      return Response.redirect(dest.toString(), 301);
    }
    if (name === "404") return notFoundPage(env, request);
  }

  // Startseite: / → index.html (html_handling=none deaktiviert Auto-Index)
  if (request.method === "GET" && (url.pathname === "/" || url.pathname === "") && env.ASSETS) {
    // SSR: Kennzahlen und Preis-Top-5 direkt im HTML (Fallback: statisch)
    if (env.DB) {
      try {
        return await SEO.serveIndex(request, env);
      } catch (e) {
        console.error("[worker] serveIndex threw:", e?.stack || e);
      }
    }
    const assetUrl = new URL(request.url);
    assetUrl.pathname = "/index.html";
    return env.ASSETS.fetch(new Request(assetUrl.toString(), request));
  }

  // Legacy-Redirect: /brauerei → /ort/<slug> (kanonische URL-Umbenennung)
  // und /ort?id=<slug> → /ort/<slug> (sprechende URL statt Query-Parameter).
  if (request.method === "GET"
      && (url.pathname === "/brauerei"
          || (url.pathname === "/ort" && url.searchParams.get("id")))) {
    return Response.redirect(ortUrl(request), 301);
  }
  // /ort ohne ID hat keinen eigenen Inhalt (ort.html zeigte dann still einen
  // Beispielort unter Canonical /ort) → zur Karte
  if (request.method === "GET" && (url.pathname === "/ort" || url.pathname === "/ort/")) {
    const dest = new URL(request.url);
    dest.pathname = "/";
    return Response.redirect(dest.toString(), 301);
  }

  // /ort/<slug> — SSR: Meta-Tags, JSON-LD und Seiteninhalt aus D1
  if (request.method === "GET" && url.pathname.startsWith("/ort/") && env.ASSETS && env.DB) {
    let slug = null;
    try { slug = decodeURIComponent(url.pathname.slice(5)); } catch { /* kaputtes %-Escape */ }
    // Orts-IDs enthalten nie einen Schrägstrich → /ort/a/b gibt es nicht
    if (!slug || slug.includes("/")) return notFoundPage(env, request);
    try {
      const res = await R.serveOrt(request, env, { id: slug });
      if (res.status === 404) return notFoundPage(env, request);
      return res;
    } catch (e) {
      console.error("[worker] serveOrt threw:", e?.stack || e);
      // Fallback: statische Datei ohne SSR ausliefern
    }
  }

  // Impressum: SSI-Block muss VOR dem PAGES-Block liegen, damit serveImpressum() greift
  if (url.pathname === "/impressum" && request.method === "GET" && env.ASSETS) {
    try {
      const assetReq = new Request(request.url.replace("/impressum", "/impressum.html"), request);
      return await R.serveImpressum(assetReq, env);
    } catch (e) {
      console.error("[worker] impressum threw:", e?.stack || e);
      // Fallback: statische Datei ohne SSI ausliefern
    }
  }

  // /event ohne ID hat keinen Inhalt → Terminübersicht
  if (request.method === "GET" && url.pathname === "/event" && !url.searchParams.get("id")) {
    const dest = new URL(request.url);
    dest.pathname = "/termine";
    dest.searchParams.delete("id");
    return Response.redirect(dest.toString(), 301);
  }

  // /event?id=... — SSR: title + meta tags mit echten Event-Daten befüllen
  if (url.pathname === "/event" && request.method === "GET" && env.ASSETS && env.DB) {
    try {
      const res = await R.serveEvent(request, env);
      if (res.status === 404) return notFoundPage(env, request);
      return res;
    } catch (e) {
      console.error("[worker] serveEvent threw:", e?.stack || e);
      // Fallback: statische Datei ohne SSR ausliefern
    }
  }

  // /stadt und /stadt/ haben keine eigene Seite → Städte-Übersicht
  if (request.method === "GET" && (url.pathname === "/stadt" || url.pathname === "/stadt/")) {
    const dest = new URL(request.url);
    dest.pathname = "/staedte";
    return Response.redirect(dest.toString(), 301);
  }

  // /staedte — Übersicht aller Städte (SSR-Liste, Fallback: statische Datei)
  if (url.pathname === "/staedte" && request.method === "GET" && env.ASSETS && env.DB) {
    try {
      return await R.serveCities(request, env);
    } catch (e) {
      console.error("[worker] serveCities threw:", e?.stack || e);
    }
  }

  // /stadt/<slug> und /stadt/<slug>/<stadtteil> — SSR Stadt-Landingpage (Meta + JSON-LD + server-gerenderte Liste)
  if (url.pathname.startsWith("/stadt/") && request.method === "GET" && env.ASSETS) {
    try {
      const res = await R.serveCity(request, env);
      if (res.status === 404) return notFoundPage(env, request);
      return res;
    } catch (e) {
      console.error("[worker] serveCity threw:", e?.stack || e);
      return notFoundPage(env, request);
    }
  }

  // /termine — kommende, feste und vergangene Termine (SSR, Fallback: statische Datei)
  if (request.method === "GET" && url.pathname === "/termine" && env.ASSETS && env.DB) {
    try {
      return await serveTermine(request, env, R.PAGE_DATES["/termine"]);
    } catch (e) {
      console.error("[worker] serveTermine threw:", e?.stack || e);
    }
  }

  // /sorten/<id> — eine Sorte mit Ausschankorten und Preisen (SSR)
  if (request.method === "GET" && url.pathname.startsWith("/sorten/") && env.ASSETS && env.DB) {
    let id = null;
    try { id = decodeURIComponent(url.pathname.slice(8)); } catch { /* kaputtes %-Escape */ }
    if (!id || id.includes("/")) return notFoundPage(env, request);
    try {
      const res = await serveStyle(request, env, { id });
      return res.status === 404 ? notFoundPage(env, request) : res;
    } catch (e) {
      console.error("[worker] serveStyle threw:", e?.stack || e);
      // 503 statt 404: Eine kurze D1-Störung darf die Seite nicht aus dem Index werfen
      return new Response("Kurz nicht erreichbar, bitte gleich noch einmal versuchen.", {
        status: 503, headers: { "content-type": "text/plain; charset=utf-8", "retry-after": "300", "cache-control": "no-store" },
      });
    }
  }

  // /magazin — Artikelliste (SSR, Fallback: statische Datei)
  if (request.method === "GET" && url.pathname === "/magazin" && env.ASSETS && env.DB) {
    try {
      return await P.serveMagazin(request, env, R.PAGE_DATES["/magazin"]);
    } catch (e) {
      console.error("[worker] serveMagazin threw:", e?.stack || e);
    }
  }

  // /magazin/<id> — Artikel (SSR); unbekannt oder Entwurf ohne Admin-Sitzung → 404
  if (request.method === "GET" && url.pathname.startsWith("/magazin/") && env.ASSETS && env.DB) {
    let slug = null;
    try { slug = decodeURIComponent(url.pathname.slice(9)); } catch { /* kaputtes %-Escape */ }
    if (!slug || slug.includes("/")) return notFoundPage(env, request);
    try {
      const res = await P.servePost(request, env, { id: slug });
      if (res.status === 404) return notFoundPage(env, request);
      return res;
    } catch (e) {
      console.error("[worker] servePost threw:", e?.stack || e);
      return notFoundPage(env, request);
    }
  }

  // /ranglisten, /wissen und /sorten — SSR: Daten, die sonst erst per JS kommen,
  // stehen für Crawler direkt im HTML (Fallback: statische Datei)
  const SSR_PAGES = { "/ranglisten": SEO.serveRanglisten, "/wissen": SEO.serveWissen, "/sorten": SEO.serveSorten };
  if (request.method === "GET" && SSR_PAGES[url.pathname] && env.ASSETS && env.DB) {
    try {
      return await SSR_PAGES[url.pathname](request, env);
    } catch (e) {
      console.error("[worker] SSR threw:", e?.stack || e);
    }
  }

  // Extensionless URL → .html direkt servieren (kein Redirect, vermeidet Loop mit ASSETS)
  // impressum ausgenommen — wird oben mit SSI bedient
  // brauerei ausgenommen — wird oben auf /ort weitergeleitet
  const PAGES = ["ranglisten", "wissen", "sorten", "beitragen", "rivalen", "kooperation", "admin", "ort", "event", "staedte", "magazin", "termine"];
  // /presse ist ein sprechender Einstieg in denselben Inhalt
  if (request.method === "GET" && /^\/presse\/?$/.test(url.pathname)) {
    const dest = new URL(request.url);
    dest.pathname = "/kooperation";
    dest.hash = "presse";
    return Response.redirect(dest.toString(), 301);
  }
  if (request.method === "GET" && !url.pathname.includes(".") && env.ASSETS) {
    const bare = url.pathname.replace(/\/$/, "");
    const name = bare.slice(1); // strip leading /
    if (bare && PAGES.includes(name)) {
      const assetUrl = new URL(request.url);
      assetUrl.pathname = `/${name}.html`;
      return env.ASSETS.fetch(new Request(assetUrl.toString(), request));
    }
    // /ort/<slug> ohne D1 (oder nach SSR-Fehler): Seite clientseitig rendern lassen
    if (bare.startsWith("/ort/")) {
      const assetUrl = new URL(request.url);
      assetUrl.pathname = "/ort.html";
      return env.ASSETS.fetch(new Request(assetUrl.toString(), request));
    }
  }

  // Statische Dateien über ASSETS-Binding
  if (env.ASSETS) {
    const res = await env.ASSETS.fetch(request);
    // Eigene 404-Seite statt der nackten Default-Antwort — hält Besucher,
    // die auf einem toten Link landen, statt sie zurückspringen zu lassen.
    if (res.status === 404 && request.method === "GET"
        && (!url.pathname.includes(".") || url.pathname.endsWith(".html"))) {
      return notFoundPage(env, request);
    }
    // robots.txt & Co. kommen vom ASSETS-Binding als „text/plain“ ohne
    // Charset; public/_headers greift bei run_worker_first nicht zuverlässig
    // (Cloudflare wendet es nicht auf Worker-Antworten an) → hier ergänzen
    const plain = /^text\/plain\s*$/i.test(res.headers.get("content-type") || "");
    const cacheControl = res.ok || res.status === 304 ? assetCacheControl(url, assetVersion(env)) : null;
    if (!plain && !cacheControl) return res;
    const out = new Response(res.body, res);
    if (plain) out.headers.set("content-type", "text/plain; charset=utf-8");
    if (cacheControl) out.headers.set("cache-control", cacheControl);
    return out;
  }
  return new Response("Not found", { status: 404 });
}
