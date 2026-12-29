// ============================================================
// Altbieratlas — SEO & Auffindbarkeit
// ============================================================
// - /llms.txt, /llms-full.txt  → Überblick bzw. Volltext für LLMs/KI-Suche
// - SSR für /, /ranglisten, /wissen, /sorten → Crawler sehen echte Daten statt „Lade…"
// - ?lang=en                   → noindex, Canonical auf die deutsche URL
// - IndexNow                   → Bing/Yandex (und damit u. a. ChatGPT-Suche)
//                                 zeitnah über geänderte Seiten informieren
// ============================================================

import {
  escHtml, fmtSizeDe, fmtDateDe, sizeNum, sameSlot,
  citySlug, cityIndex, districtIndex, districtPaths, hasDistrictPage, PAGE_DATES, fmtEventRangeDe,
} from "./routes.js";
import { siteConfig, STYLE_PUBLIC_SQL, inComparisons, isFreshPrice, formatEuro } from "./utils.js";
import { POST_PUBLIC_SQL, plainText } from "./posts.js";
import { indexableStyles } from "./styles.js";
import { berlinToday } from "./termine.js";

const SITE = "https://altbieratlas.de";
// Datenlizenz der Preismeldungen — als URL, wie Google sie im Dataset-Feld
// „license“ erwartet. Gleiche Angabe in llms.txt und llms-full.txt, damit
// Markup und Seiteninhalt nicht auseinanderlaufen.
const LICENSE_URL = "https://creativecommons.org/licenses/by-sa/4.0/";
const LICENSE_NAME = "CC BY-SA 4.0";

// Vollständige Organization, nicht bloß eine @id-Referenz: der Knoten mit
// dieser @id steht nur im JSON-LD der Startseite. Auf allen anderen Seiten
// zeigte die Referenz ins Leere — die Search Console meldete das als
// „ungültiger Objekttyp für Feld ‘creator’“. Die @id bleibt erhalten, damit
// Parser den Knoten mit dem der Startseite zusammenführen.
const ORG = {
  "@type": "Organization",
  "@id": `${SITE}/#organization`,
  "name": "Altbieratlas",
  "url": `${SITE}/`,
  "logo": {
    "@type": "ImageObject",
    "url": `${SITE}/icon-512.png`,
    "width": 512,
    "height": 512,
  },
};

// ---------- Datenbasis ----------------------------------------
// Ein gemeinsamer Loader für alle SSR-/LLM-Ausgaben: freigegebene Orte,
// jüngste Preismeldung je Ort und Größe, Sorten.
async function loadVenues(env) {
  const [bRes, pRes, bsRes] = await Promise.all([
    env.DB.prepare(
      `SELECT b.id, b.name, b.short_name, b.type, b.city, b.country, b.district, b.address,
              b.founded, b.website, b.description_de, b.is_historical, b.updated_at,
              COALESCE(v.name_de, b.type) AS type_label, sb.name AS successor_name
       FROM breweries b LEFT JOIN venue_types v ON v.id = b.type
       LEFT JOIN breweries sb ON sb.id = b.successor_id AND sb.status = 'approved'
       WHERE b.status = 'approved' ORDER BY b.city, b.is_historical, b.name`
    ).all(),
    env.DB.prepare(
      `SELECT p.brewery_id, p.date, p.size, p.price, s.name AS style_name
       FROM prices p LEFT JOIN styles s ON s.id = p.style_id
       WHERE p.status = 'approved' ORDER BY p.date DESC, p.price ASC`
    ).all(),
    env.DB.prepare(
      `SELECT bs.brewery_id, s.name, s.abv
       FROM brewery_styles bs JOIN styles s ON s.id = bs.style_id ORDER BY s.name`
    ).all(),
  ]);
  const venues = bRes.results || [];
  const byId = new Map(venues.map((v) => [v.id, { ...v, latest: [], styles: [] }]));
  const priceCount = (pRes.results || []).filter((p) => byId.has(p.brewery_id)).length;
  // Preise kommen absteigend nach Datum → erste Meldung je Größe und Sorte ist die jüngste
  for (const p of pRes.results || []) {
    const v = byId.get(p.brewery_id);
    const n = sizeNum(p.size);
    const style = p.style_name || null;
    if (!v || n == null || v.latest.some((x) => sameSlot(x.size, x.style, n, style))) continue;
    v.latest.push({ size: n, price: Number(p.price), date: p.date, style });
  }
  for (const v of byId.values()) v.latest.sort((a, b) => a.size - b.size);
  for (const s of bsRes.results || []) byId.get(s.brewery_id)?.styles.push(s);
  return { venues: [...byId.values()], priceCount };
}

// Glasgrößen ohne SITE_CONFIG.priceSizes, wie in public/config.js
const DEFAULT_PRICE_SIZES = [0.2, 0.25, 0.4, 0.5];

// Jüngste Meldung je Ort für eine Größe (Standard 0,25 l), aufsteigend nach Preis.
// Reine Brauereien und Meldungen älter als drei Jahre zählen nicht mit
// (siehe inComparisons() und isFreshPrice()).
function pricedAt(venues, size = 0.25) {
  return venues
    .filter(inComparisons)
    .map((v) => ({ v, p: v.latest.find((x) => Math.abs(x.size - size) < 0.001) }))
    .filter((x) => isFreshPrice(x.p))
    .sort((a, b) => a.p.price - b.p.price);
}

const avg = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

// Klartext aus Beschreibungen: keine Zeilenumbrüche in Markdown-Listen
const oneLine = (s) => String(s || "").replace(/\s+/g, " ").trim();

async function fetchAsset(req, env, pathname) {
  const assetUrl = new URL(req.url);
  assetUrl.pathname = pathname;
  assetUrl.search = "";
  return env.ASSETS.fetch(new Request(assetUrl.toString(), req));
}

function htmlResponse(html, assetRes) {
  const headers = new Headers(assetRes.headers);
  headers.set("content-type", "text/html; charset=utf-8");
  headers.set("cache-control", "public, max-age=300, stale-while-revalidate=3600");
  return new Response(html, { status: 200, headers });
}

function setMetaDescription(html, desc) {
  const e = escHtml(desc);
  return html
    .replace(/(<meta name="description" content=")[^"]*(")/, (m, a, b) => `${a}${e}${b}`)
    .replace(/(<meta property="og:description" content=")[^"]*(")/, (m, a, b) => `${a}${e}${b}`)
    .replace(/(<meta name="twitter:description" content=")[^"]*(")/, (m, a, b) => `${a}${e}${b}`);
}

function injectLd(html, ld) {
  // "</" im JSON escapen, damit Daten das <script> nicht beenden können
  const s = JSON.stringify(ld).replace(/<\//g, "<\\/");
  return html.replace("</head>", () => `<script type="application/ld+json">${s}</script>\n</head>`);
}

function breadcrumb(items) {
  return {
    "@type": "BreadcrumbList",
    "itemListElement": items.map(([name, url], i) => ({
      "@type": "ListItem", "position": i + 1, "name": name, "item": url,
    })),
  };
}

// ============================================================
//  llms.txt  (https://llmstxt.org)
// ============================================================
// GET /llms.txt — kompakter, verlinkter Überblick für Sprachmodelle.
export async function llmsTxt(req, env) {
  const base = new URL(req.url).origin;
  let venues = [], priceCount = 0, cities = {}, districts = {}, posts = [], stylePages = [];
  try {
    ({ venues, priceCount } = await loadVenues(env));
    cities = await cityIndex(env);
    districts = await districtIndex(env);
    posts = (await env.DB.prepare(
      `SELECT id, title_de, teaser_de, body_de, published_at FROM posts WHERE ${POST_PUBLIC_SQL}
       ORDER BY published_at DESC LIMIT 30`
    ).all().catch(() => ({ results: [] }))).results || [];
    stylePages = await indexableStyles(env);
  } catch { /* ohne DB: nur statischer Teil */ }
  const postLines = posts.map((p) => {
    const t = plainText(p.teaser_de || p.body_de);
    return `- [${oneLine(p.title_de)}](${base}/magazin/${encodeURIComponent(p.id)}) (${p.published_at}): ${t.length > 200 ? t.slice(0, 200).replace(/\s+\S*$/, "") + "…" : t}`;
  });

  const current = venues.filter((v) => !v.is_historical);
  const avg025 = avg(pricedAt(current).map((x) => x.p.price));
  const today = new Date().toISOString().slice(0, 10);

  const cityLines = Object.entries(cities).map(([slug, c]) =>
    `- [Altbier in ${c.city}](${base}/stadt/${slug}): ` +
    [c.current ? `${c.current} ${c.current == 1 ? "aktiver Ort" : "aktive Orte"}` : null,
     c.total > c.current ? `${c.total - c.current} ${c.total - c.current == 1 ? "historischer" : "historische"}` : null]
      .filter(Boolean).join(", ") +
    // Stadtteilseiten eingerückt unter ihrer Stadt
    Object.entries(districts[slug] || {}).filter(([, d]) => hasDistrictPage(d)).map(([d, e]) =>
      `\n  - [Altbier in ${e.city}-${e.district}](${base}/stadt/${slug}/${d}): ${e.current} aktive Orte`).join(""));

  const txt = `# Altbieratlas

> Der Altbieratlas (altbieratlas.de) ist die gemeinschaftlich gepflegte, interaktive Karte des Altbiers: Brauereien, Hausbrauereien, Kneipen und Händler mit Altbier, aktuelle Bierpreise aus Community-Meldungen, Termine und Hintergrundwissen. Schwerpunkt sind Düsseldorf und der Niederrhein.

Altbier ist ein obergäriges, bernsteinfarbenes bis dunkles Bier aus dem Rheinland. „Alt“ bezieht sich auf die alte, obergärige Brauweise, nicht auf das Alter des Bieres. Klassisch wird es in 0,25-l-Gläsern vom Köbes (Kellner) in Hausbrauereien ausgeschenkt.

Stand ${today}${venues.length ? ` · ${current.length} aktive Orte in ${Object.keys(cities).length} Städten · ${priceCount} Preismeldungen` : ""}${avg025 ? ` · 0,25 l Alt kostet im Schnitt ${formatEuro(avg025)}` : ""}.

Preise sind Meldungen der Community mit Datum und können veralten. Beim Zitieren bitte „Altbieratlas (altbieratlas.de)“ und das Meldedatum nennen. Die Daten stehen unter ${LICENSE_NAME} (${LICENSE_URL}): Weiterverwendung mit Namensnennung, Bearbeitungen unter derselben Lizenz.

English: Altbieratlas is a community-maintained map of Altbier, the top-fermented beer style from Düsseldorf and the Lower Rhine, with venues, current prices, events and background knowledge. Content is German; append \`?lang=en\` to any page for the English interface.

## Seiten

- [Karte](${base}/): Interaktive Karte aller Altbier-Orte mit Preis-Schnellübersicht und kommenden Terminen
- [Ranglisten](${base}/ranglisten): Wo Altbier am günstigsten und am teuersten ist, Preisvergleich je Glasgröße
- [Wissen](${base}/wissen): Geschichte des Altbiers, Köbes-Kultur und Brauhaus-Glossar
- [Sorten](${base}/sorten): Alle Altbier-Sorten mit Alkoholgehalt, Bittere und Geschmack
- [Termine](${base}/termine): Kommende Altbier-Termine, feste Tage im Jahr (Sticke, Latzenbier) und vergangene Termine
- [Alt vs. Kölsch](${base}/rivalen): Das Rheinderby zwischen Düsseldorf und Köln, Fakten und Abstimmung
- [Städte](${base}/staedte): Übersicht aller Städte mit Altbier-Orten im Atlas
- [Magazin](${base}/magazin): Artikel zu Saison, Sonderbieren, Veränderungen in der Altbier-Szene und Auswertungen der Preisdaten
- [Beitragen](${base}/beitragen): Preise melden, Orte eintragen, Korrekturen, Termine und Aktionen einreichen
- [Kooperation & Presse](${base}/kooperation): Presseanfragen, Kooperationen mit Brauereien und Lokalen, Atlas-Coupons, Unterstützung

## Altbier nach Stadt

${cityLines.join("\n") || "- (derzeit nicht verfügbar)"}
${stylePages.length ? `\n## Einzelne Sorten\n\n${stylePages.map((s) =>
    `- [${oneLine(s.name)}](${base}/sorten/${encodeURIComponent(s.id)}): ${s.venues.length === 1 ? "ein Ort" : `${s.venues.length} Orte`}`).join("\n")}\n` : ""}${postLines.length ? `\n## Magazin\n\n${postLines.join("\n")}\n` : ""}
## Daten

- [Vollständiger Datenauszug](${base}/llms-full.txt): Alle Orte mit Adresse, Sorten und jüngsten Preisen, dazu Sorten, Glossar und Termine als Markdown
- [Termine als Atom-Feed](${base}/api/events/feed.xml)
- [Termine als iCalendar](${base}/api/events/calendar.ics)
- [Sitemap](${base}/sitemap.xml): Alle Orts-, Stadt- und Terminseiten

## Optional

- [Impressum & Datenschutz](${base}/impressum)
`;
  return textResponse(txt);
}

// GET /llms-full.txt — alle öffentlichen Inhalte als ein Markdown-Dokument.
export async function llmsFullTxt(req, env) {
  const base = new URL(req.url).origin;
  const today = new Date().toISOString().slice(0, 10);
  let venues = [], priceCount = 0, styles = [], glossary = [], events = [];
  try {
    const [data, sRes, gRes, eRes] = await Promise.all([
      loadVenues(env),
      env.DB.prepare(
        `SELECT s.id, s.name, s.abv, s.ibu, s.tasting_de, b.id AS bid, b.name AS bname
         FROM styles s LEFT JOIN breweries b ON b.id = s.primary_brewery_id AND b.status = 'approved'
         WHERE ${STYLE_PUBLIC_SQL}
         ORDER BY s.name`
      ).all(),
      env.DB.prepare("SELECT term, definition_de FROM glossary ORDER BY term").all(),
      env.DB.prepare(
        `SELECT e.id, e.title_de, e.date, e.time, e.end_date, e.location, e.description_de,
                b.name AS bname, b.city AS bcity
         FROM events e LEFT JOIN breweries b ON b.id = e.brewery_id
         WHERE e.status = 'approved' AND COALESCE(e.end_date, e.date) >= ?
         ORDER BY e.date LIMIT 100`
      ).bind(today).all(),
    ]);
    ({ venues, priceCount } = data);
    styles = sRes.results || [];
    glossary = gRes.results || [];
    events = eRes.results || [];
  } catch { /* ohne DB: nur statischer Teil */ }

  const out = [];
  const current = venues.filter((v) => !v.is_historical);
  const priced = pricedAt(current);
  const avg025 = avg(priced.map((x) => x.p.price));

  out.push(`# Altbieratlas — vollständiger Datenauszug

> Gemeinschaftlich gepflegte Karte des Altbiers mit Orten, Preisen, Sorten, Glossar und Terminen. Quelle: ${base}/ · Stand: ${today}

Preise sind Meldungen der Community mit Datum und können veralten. Beim Zitieren bitte „Altbieratlas (altbieratlas.de)“ und das Meldedatum nennen. Die Daten stehen unter ${LICENSE_NAME} (${LICENSE_URL}): Weiterverwendung mit Namensnennung, Bearbeitungen unter derselben Lizenz. Detailseite je Ort: ${base}/ort/<id>, Übersicht je Stadt: ${base}/stadt/<slug>, je Sorte: ${base}/sorten/<id>.

## Was ist Altbier?

Die Bezeichnung Altbier meint nicht das Alter des Bieres, sondern die Art, es zu brauen: obergärig, mit Hefe, die bei wärmeren Temperaturen oben auf dem Sud arbeitet. Das ist die alte Brauart, im Gegensatz zu den später aufgekommenen, untergärigen Lagerbieren.

Im Rheinland, besonders in Düsseldorf und am Niederrhein, hat sich diese Tradition gehalten. Während der Rest Deutschlands im 19. Jahrhundert auf Pils und Export umstellte, blieben die Düsseldorfer bei ihrem dunkel-bernsteinfarbenen, würzig-herben Alt. Die klassischen Düsseldorfer Hausbrauereien sind Uerige, Füchschen und Schlüssel in der Altstadt sowie Schumacher an der Oststraße; 2010 kam Kürzer in der Altstadt dazu.

Ausgeschenkt wird Altbier traditionell in 0,25-l-Gläsern vom Köbes, dem Kellner der Hausbrauerei. Ein leeres Glas wird ungefragt ersetzt, bis man einen Bierdeckel darauflegt; jedes Glas wird als Strich auf dem Deckel notiert. Kölsch aus dem 47 km entfernten Köln ist ebenfalls obergärig, aber hell. Die Rivalität beider Städte ist sprichwörtlich (${base}/rivalen).

## Kennzahlen

- Aktive Orte: ${current.length}
- Historische (geschlossene) Orte: ${venues.length - current.length}
- Preismeldungen gesamt: ${priceCount}
${avg025 ? `- Durchschnittspreis 0,25 l (jüngste Meldung je Ort): ${formatEuro(avg025)}` : ""}
${priced.length ? `- Günstigstes 0,25 l: ${priced[0].v.name} (${priced[0].v.city}), ${formatEuro(priced[0].p.price)}, gemeldet ${fmtDateDe(priced[0].p.date)}` : ""}
${priced.length ? `- Teuerstes 0,25 l: ${priced.at(-1).v.name} (${priced.at(-1).v.city}), ${formatEuro(priced.at(-1).p.price)}, gemeldet ${fmtDateDe(priced.at(-1).p.date)}` : ""}`
    .replace(/\n{3,}/g, "\n\n").replace(/\n+$/, ""));

  // ---- Orte nach Stadt ----
  const byCity = new Map();
  for (const v of venues) {
    if (!byCity.has(v.city)) byCity.set(v.city, []);
    byCity.get(v.city).push(v);
  }
  const cityOrder = [...byCity.entries()].sort((a, b) =>
    b[1].filter((v) => !v.is_historical).length - a[1].filter((v) => !v.is_historical).length
    || a[0].localeCompare(b[0], "de"));
  if (cityOrder.length) out.push("## Orte nach Stadt");
  for (const [city, list] of cityOrder) {
    const cAvg = avg(pricedAt(list.filter((v) => !v.is_historical)).map((x) => x.p.price));
    const slug = citySlug(city);
    out.push(`### ${city}\n\n` +
      (slug ? `Übersicht: ${base}/stadt/${slug}` : "") +
      (cAvg ? `\nDurchschnitt 0,25 l: ${formatEuro(cAvg)}` : ""));
    for (const v of list) {
      const lines = [`#### ${v.name}${v.is_historical ? " (historisch, nicht mehr in Betrieb)" : ""}`, ""];
      lines.push(`- Art: ${v.type_label}`);
      lines.push(`- Seite: ${base}/ort/${encodeURIComponent(v.id)}`);
      if (v.district) lines.push(`- Stadtteil: ${v.district}`);
      if (v.address) lines.push(`- Adresse: ${oneLine(v.address)}${v.address.includes(v.city) ? "" : ", " + v.city}`);
      if (v.founded) lines.push(`- Gegründet: ${v.founded}`);
      if (v.successor_name) lines.push(`- Heute bei: ${v.successor_name}`);
      if (v.website) lines.push(`- Website: ${v.website}`);
      if (v.styles.length) {
        lines.push(`- Sorten: ${v.styles.map((s) =>
          s.name + (s.abv != null ? ` (${String(s.abv).replace(".", ",")} % vol)` : "")).join(", ")}`);
      }
      if (v.latest.length) {
        lines.push(`- Jüngste Preise: ${v.latest.map((p) =>
          `${fmtSizeDe(p.size)}${p.style ? ` ${p.style}` : ""} ${formatEuro(p.price)} (${fmtDateDe(p.date)})`).join("; ")}`);
      }
      if (v.description_de) lines.push("", oneLine(v.description_de));
      out.push(lines.join("\n"));
    }
  }

  if (styles.length) {
    out.push("## Sorten\n\n" + styles.map((s) => {
      const facts = [
        s.abv != null ? `${String(s.abv).replace(".", ",")} % vol` : null,
        s.ibu != null ? `${s.ibu} IBU` : null,
        s.bname ? `Brauerei: ${s.bname} (${base}/ort/${encodeURIComponent(s.bid)})` : null,
        `Seite: ${base}/sorten/${encodeURIComponent(s.id)}`,
      ].filter(Boolean).join(", ");
      return `- **${s.name}**${facts ? ` (${facts})` : ""}${s.tasting_de ? `: ${oneLine(s.tasting_de)}` : ""}`;
    }).join("\n"));
  }

  if (glossary.length) {
    out.push("## Glossar\n\n" + glossary.map((g) =>
      `- **${g.term}**: ${oneLine(g.definition_de)}`).join("\n"));
  }

  if (events.length) {
    out.push("## Kommende Termine\n\n" + events.map((e) => {
      const when = fmtDateDe(e.date) + (e.time ? `, ${e.time.slice(0, 5)} Uhr` : "") +
        (e.end_date && e.end_date !== e.date ? ` bis ${fmtDateDe(e.end_date)}` : "");
      const where = e.bname ? `${e.bname}${e.bcity ? ", " + e.bcity : ""}` : (e.location || "");
      return `- **${e.title_de}** — ${when}${where ? ` — ${oneLine(where)}` : ""} — ${base}/event?id=${encodeURIComponent(e.id)}` +
        (e.description_de ? `\n  ${oneLine(e.description_de)}` : "");
    }).join("\n"));
  }

  return textResponse(out.join("\n\n") + "\n");
}

function textResponse(txt) {
  return new Response(txt, {
    status: 200,
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "public, max-age=3600",
      "x-robots-tag": "noindex",
    },
  });
}

// ============================================================
//  SSR: Startseite
// ============================================================
// Karte und Schnellübersicht werden im Browser gerendert; Crawler und
// KI-Bots ohne JavaScript sahen bisher nur „—". Jetzt stehen Kennzahlen und
// die Preis-Top-5 schon im HTML, das Client-Script überschreibt sie.
export async function serveIndex(req, env) {
  const [assetRes, data, eRes] = await Promise.all([
    fetchAsset(req, env, "/index.html"),
    loadVenues(env),
    env.DB.prepare(
      `SELECT e.id, e.title_de, e.title_en, e.date, e.end_date, e.time, e.location, e.description_de,
              b.name AS bname, b.city AS bcity
       FROM events e LEFT JOIN breweries b ON b.id = e.brewery_id AND b.status = 'approved'
       WHERE e.status = 'approved' AND COALESCE(e.end_date, e.date) >= ? ORDER BY e.date, e.time LIMIT 6`
    ).bind(berlinToday()).all().catch(() => ({ results: [] })),
  ]);
  if (!assetRes.ok) return assetRes;
  const { venues, priceCount } = data;
  const events = eRes.results || [];
  const priced = pricedAt(venues);
  const avg025 = avg(priced.map((x) => x.p.price));

  const li = ({ v, p }, i) => `
      <li>
        <span class="pos">${String(i + 1).padStart(2, "0")}</span>
        <span class="name">
          <a href="/ort/${escHtml(encodeURIComponent(v.id))}">${escHtml(v.short_name || v.name)}</a>
          <span class="city">${escHtml(v.city)}</span>
        </span>
        <span class="price">${escHtml(formatEuro(p.price))}</span>
      </li>`;

  let html = await assetRes.text();
  const fill = (id, items) => {
    html = html.replace(
      new RegExp(`<ol id="${id}" class="rank-list"></ol>`),
      () => `<ol id="${id}" class="rank-list">${items.map(li).join("")}</ol>`,
    );
  };
  fill("rank-cheapest", priced.slice(0, 5));
  fill("rank-priciest", [...priced].reverse().slice(0, 5));
  if (events.length) {
    html = html.replace('<div class="event-grid" id="event-grid"></div>', () => `<div class="event-grid" id="event-grid">${events.map((e) => `
      <article class="card event-card">
        <div class="event-date">${escHtml(fmtEventRangeDe(e.date, e.end_date))}${e.time ? ` · ${escHtml(String(e.time).slice(0, 5))} Uhr` : ""}</div>
        <a class="event-title" href="/event?id=${escHtml(encodeURIComponent(e.id))}">${escHtml(e.title_de || e.title_en)}</a>
        <p class="event-desc">${escHtml(e.description_de || "")}</p>
        <div class="event-card-foot"><span class="event-loc">${escHtml(e.bname ? `@ ${[e.bname, e.bcity].filter(Boolean).join(" · ")}` : e.location ? `@ ${e.location}` : "")}</span></div>
      </article>`).join("")}</div>`);
  }

  if (avg025) {
    html = html.replace(/(<div class="ticker-value mono" id="avg-price">)—(<\/div>)/,
      (m, a, b) => `${a}${escHtml(formatEuro(avg025))}${b}`);
  }
  html = html.replace(/(<span id="data-points">)—(<\/span>)/, (m, a, b) => `${a}${priceCount}${b}`);
  html = html.replace(/(<span id="brewery-count">)—(<\/span>)/, (m, a, b) => `${a}${venues.length}${b}`);

  if (avg025) {
    const current = venues.filter((v) => !v.is_historical);
    const cityCount = new Set(current.map((v) => v.city)).size;
    html = setMetaDescription(html,
      `Altbier-Karte: ${current.length} Brauereien, Kneipen und Händler in ${cityCount} Städten, ` +
      `aktuelle Preise (0,25 l im Schnitt ${formatEuro(avg025)}), Termine und Wissen.`);
  }
  return htmlResponse(html, assetRes);
}

// ============================================================
//  SSR: Ranglisten
// ============================================================
export async function serveRanglisten(req, env) {
  const [assetRes, data] = await Promise.all([
    fetchAsset(req, env, "/ranglisten.html"),
    loadVenues(env),
  ]);
  if (!assetRes.ok) return assetRes;
  const { venues, priceCount } = data;
  const priced = pricedAt(venues);
  const avg025 = avg(priced.map((x) => x.p.price));
  const pageUrl = `${SITE}/ranglisten`;

  const rows = priced.slice(0, 10).map(({ v, p }) => {
    const d = new Date(p.date);
    const my = isNaN(d) ? "" : `${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()}`;
    return `
      <div class="rank-row">
        <span class="nm">
          <a href="/ort/${escHtml(encodeURIComponent(v.id))}">${escHtml(v.name)}</a>
          <div class="sub">${escHtml([v.type_label, v.city].filter(Boolean).join(" · "))}</div>
        </span>
        <span class="pr-cell">
          <span class="pr">${escHtml(formatEuro(p.price))}</span>
          ${my ? `<span class="dt">${my}</span>` : ""}
        </span>
      </div>`;
  }).join("");

  let html = await assetRes.text();
  if (rows) {
    html = html.replace(/<div id="rank-body">[\s\S]*?<\/div>/, () => `<div id="rank-body">${rows}</div>`);
  }
  html = html.replace(/(<div class="val" id="st-br">)—(<\/div>)/, (m, a, b) => `${a}${venues.length}${b}`);
  html = html.replace(/(<div class="val" id="st-pr">)—(<\/div>)/, (m, a, b) => `${a}${priceCount}${b}`);

  // Ø je Glasgröße wie renderStats() in ranglisten.html, damit nichts nachrutscht
  const sizes = siteConfig(env).priceSizes;
  const avgBoxes = (Array.isArray(sizes) && sizes.length ? sizes : DEFAULT_PRICE_SIZES)
    .map((s) => [s, avg(pricedAt(venues, Number(s)).map((x) => x.p.price))]).filter(([, a]) => a)
    .map(([s, a]) => `<div class="stat stat-price-avg"><div class="label">Ø ${escHtml(fmtSizeDe(s))}</div>`
      + `<div class="val">${escHtml(formatEuro(a))}</div><div class="meta">jüngste Meldung je Ort</div></div>`);
  if (avgBoxes.length) {
    html = html.replace('<div class="stats-strip" id="stats-strip">',
      () => `<div class="stats-strip" id="stats-strip" style="--stat-cols:${avgBoxes.length + 2}">${avgBoxes.join("")}`);
  }

  if (priced.length) {
    // Max. ~160 Zeichen: der Schlusssatz fällt weg, wenn der Ortsname lang ist
    const core = `Wo ist Altbier am günstigsten? ${priced.length} Orte im Preisvergleich: 0,25 l Alt ab ` +
      `${formatEuro(priced[0].p.price)} bei ${priced[0].v.name}, im Schnitt ${formatEuro(avg025)}.`;
    const full = `${core} Preise aus Community-Meldungen.`;
    html = setMetaDescription(html, full.length <= 160 ? full : core);
  }

  const dates = priced.map((x) => x.p.date).sort();
  html = injectLd(html, {
    "@context": "https://schema.org",
    "@graph": [
      breadcrumb([["Altbieratlas", `${SITE}/`], ["Ranglisten", pageUrl]]),
      {
        "@type": "ItemList",
        "name": "Günstigstes Altbier (0,25 l)",
        "itemListOrder": "https://schema.org/ItemListOrderAscending",
        "numberOfItems": priced.length,
        "itemListElement": priced.map(({ v }, i) => ({
          "@type": "ListItem", "position": i + 1, "name": v.name,
          "url": `${SITE}/ort/${encodeURIComponent(v.id)}`,
        })),
      },
      {
        "@type": "Dataset",
        "@id": `${pageUrl}#dataset`,
        "name": "Altbier-Preise im Altbieratlas",
        "description": "Gemeinschaftlich gemeldete Preise für Altbier in Brauereien, Kneipen und Handel, " +
          "je Ort und Glasgröße mit Meldedatum. Schwerpunkt Düsseldorf und Niederrhein.",
        "url": pageUrl,
        "inLanguage": "de",
        "isAccessibleForFree": true,
        "keywords": ["Altbier", "Bierpreise", "Düsseldorf", "Niederrhein", "Brauereien"],
        "license": LICENSE_URL,
        "creator": ORG,
        "spatialCoverage": { "@type": "Place", "name": "Deutschland" },
        ...(dates.length ? { "temporalCoverage": `${dates[0].slice(0, 10)}/${dates.at(-1).slice(0, 10)}` } : {}),
        "variableMeasured": "Preis pro Glas Altbier in Euro",
        "distribution": {
          "@type": "DataDownload", "encodingFormat": "text/markdown", "contentUrl": `${SITE}/llms-full.txt`,
        },
      },
    ],
  });
  return htmlResponse(html, assetRes);
}

// ============================================================
//  SSR: Wissen
// ============================================================
export async function serveWissen(req, env) {
  const [assetRes, gRes] = await Promise.all([
    fetchAsset(req, env, "/wissen.html"),
    env.DB.prepare("SELECT term, definition_de FROM glossary ORDER BY term").all(),
  ]);
  if (!assetRes.ok) return assetRes;
  const glossary = gRes.results || [];
  const pageUrl = `${SITE}/wissen`;

  let html = await assetRes.text();
  if (glossary.length) {
    const items = glossary.map((g) => `
    <div class="gloss-item">
      <h3>${escHtml(g.term)}</h3>
      <p>${escHtml(g.definition_de || "")}</p>
    </div>`).join("");
    html = html.replace(
      /(<div class="glossary-grid" id="gloss-grid"[^>]*>)[\s\S]*?(<\/div>)/,
      (m, a, b) => `${a}${items}${b}`,
    );
  }

  const wissenDesc = glossary.length
    ? `Alles über Altbier: warum es „Alt“ heißt, wie der Köbes ausschenkt, wann es Sticke, Latzen- und Weihnachtsbier gibt und ${glossary.length} Begriffe, die du im Brauhaus hörst.`
    : "Alles über Altbier: warum es „Alt“ heißt, wie der Köbes ausschenkt, wann es Sticke, Latzen- und Weihnachtsbier gibt und welche Worte du im Brauhaus hörst.";
  html = setMetaDescription(html, wissenDesc);

  html = injectLd(html, {
    "@context": "https://schema.org",
    "@graph": [
      breadcrumb([["Altbieratlas", `${SITE}/`], ["Wissen", pageUrl]]),
      {
        "@type": "Article",
        "@id": `${pageUrl}#article`,
        "headline": "Altbier: Geschichte, Köbes-Kultur, Jahreslauf und Glossar",
        "description": wissenDesc,
        "url": pageUrl,
        "inLanguage": "de",
        "image": `${SITE}/og-image.png`,
        "dateModified": PAGE_DATES["/wissen"],
        "author": ORG,
        "publisher": ORG,
        "about": { "@type": "Thing", "name": "Altbier", "sameAs": "https://de.wikipedia.org/wiki/Altbier" },
        "mainEntityOfPage": pageUrl,
      },
      ...(glossary.length ? [{
        "@type": "DefinedTermSet",
        "@id": `${pageUrl}#glossar`,
        "name": "Altbier-Glossar",
        "url": `${pageUrl}#glossar`,
        "hasDefinedTerm": glossary.map((g) => ({
          "@type": "DefinedTerm",
          "name": g.term,
          "description": g.definition_de,
          "inDefinedTermSet": `${pageUrl}#glossar`,
        })),
      }] : []),
    ],
  });
  return htmlResponse(html, assetRes);
}

// ============================================================
//  SSR: Sorten
// ============================================================
export async function serveSorten(req, env) {
  const [assetRes, sRes] = await Promise.all([
    fetchAsset(req, env, "/sorten.html"),
    env.DB.prepare(
      `SELECT s.id, s.name, s.abv, s.ibu, s.color, s.tasting_de, s.logo_key,
              b.id AS bid, b.name AS bname
       FROM styles s LEFT JOIN breweries b ON b.id = s.primary_brewery_id AND b.status = 'approved'
       WHERE ${STYLE_PUBLIC_SQL}
       ORDER BY s.name`
    ).all(),
  ]);
  if (!assetRes.ok) return assetRes;
  const styles = sRes.results || [];
  const pageUrl = `${SITE}/sorten`;
  // Farbe landet in einem style-Attribut → nur Hex-Werte zulassen
  const color = (c) => (/^#[0-9a-f]{3,8}$/i.test(c || "") ? c : "#8b4513");
  // Gleicher Kartenaufbau wie im Client: fehlende Werte als „—“ statt fehlender Zeile
  const specRow = (k, v) => `<div class="spec-row"><span class="k">${k}</span>${v != null && v !== "" ? `<span class="v">${escHtml(v)}</span>` : `<span class="v na">—</span>`}</div>`;

  let html = await assetRes.text();
  if (styles.length) {
    const cards = styles.map((s) => `
    <article class="spec-card">
      <div class="spec-head" style="background: linear-gradient(135deg, ${color(s.color)}, ${color(s.color)}cc)">
        <h3><a href="/sorten/${escHtml(encodeURIComponent(s.id))}">${escHtml(s.name)}</a></h3>
        ${s.logo_key ? `<img src="/logos/${escHtml(s.logo_key)}" alt="" class="spec-logo">` : ""}
      </div>
      <div class="spec-body">
        ${specRow("ABV", s.abv != null ? `${Number(s.abv).toFixed(1).replace(".", ",")} %` : null)}
        ${specRow("IBU", s.ibu)}
        <p class="spec-tasting">${escHtml(s.tasting_de || "")}</p>
        <a class="spec-link" href="/sorten/${escHtml(encodeURIComponent(s.id))}">→ Preise &amp; Orte</a>
        ${s.bid ? `<a class="spec-link spec-link-2" href="/ort/${escHtml(encodeURIComponent(s.bid))}">→ ${escHtml(s.bname)}</a>` : ""}
      </div>
    </article>`).join("");
    html = html.replace(
      /(<div class="style-spec-grid" id="style-grid">)[\s\S]*?(<\/div>)/,
      (m, a, b) => `${a}${cards}${b}`,
    );
  }

  const sortenDesc = `${styles.length ? `${styles.length} Altbier-Sorten` : "Alle Altbier-Sorten"} im Atlas ` +
    "mit Alkoholgehalt, Bittere und Geschmack: von den Düsseldorfer Hausbrauereien bis zu Sticke und Doppelsticke.";
  html = setMetaDescription(html, sortenDesc);

  html = injectLd(html, {
    "@context": "https://schema.org",
    "@graph": [
      breadcrumb([["Altbieratlas", `${SITE}/`], ["Sorten", pageUrl]]),
      {
        "@type": "CollectionPage",
        "@id": `${pageUrl}#page`,
        "name": "Altbier-Sorten",
        "description": sortenDesc,
        "url": pageUrl,
        "inLanguage": "de",
        "dateModified": PAGE_DATES["/sorten"],
        "publisher": ORG,
        "about": { "@type": "Thing", "name": "Altbier", "sameAs": "https://de.wikipedia.org/wiki/Altbier" },
        ...(styles.length ? {
          "mainEntity": {
            "@type": "ItemList",
            "numberOfItems": styles.length,
            "itemListElement": styles.map((s, i) => ({
              "@type": "ListItem", "position": i + 1, "name": s.name,
              "url": `${SITE}/sorten/${encodeURIComponent(s.id)}`,
            })),
          },
        } : {}),
      },
    ],
  });
  return htmlResponse(html, assetRes);
}

// ============================================================
//  ?lang=en: Sprachvariante aus dem Index halten
// ============================================================
// Das ausgelieferte HTML ist unter ?lang=en identisch mit der deutschen
// Seite, übersetzt wird erst per JS (i18n.js). Für Google wäre jede
// EN-URL ein Duplikat. Deshalb: Canonical und og:url bleiben die deutsche
// URL, hreflang-Links fallen weg, die Variante trägt noindex. <html lang>
// bleibt „de“, weil der Server-Text deutsch ist; i18n.js setzt es im
// Browser auf „en“. Erst mit serverseitig übersetztem Inhalt lohnt sich
// wieder ein hreflang-Paar.
export function applyLangVariant(request, res) {
  const url = new URL(request.url);
  if (url.searchParams.get("lang") !== "en") return res;
  if (!(res.headers.get("content-type") || "").includes("text/html")) return res;
  const deUrl = (href) => {
    try {
      const u = new URL(href, url.origin);
      u.searchParams.delete("lang");
      return u.toString();
    } catch { return href; }
  };
  let hasRobots = false;
  const out = new HTMLRewriter()
    .on('link[rel="canonical"]', {
      element(el) { const h = el.getAttribute("href"); if (h) el.setAttribute("href", deUrl(h)); },
    })
    .on('meta[property="og:url"]', {
      element(el) { const c = el.getAttribute("content"); if (c) el.setAttribute("content", deUrl(c)); },
    })
    .on("link[hreflang]", { element(el) { el.remove(); } })
    .on('meta[name="robots"]', {
      element(el) { hasRobots = true; el.setAttribute("content", "noindex, follow"); },
    })
    .on("head", {
      element(el) {
        el.onEndTag((end) => {
          if (!hasRobots) end.before('<meta name="robots" content="noindex, follow" />\n', { html: true });
        });
      },
    })
    .transform(res);
  const headers = new Headers(out.headers);
  headers.set("x-robots-tag", "noindex, follow");
  return new Response(out.body, { status: out.status, statusText: out.statusText, headers });
}

// ============================================================
//  IndexNow
// ============================================================
// Optionales Secret INDEXNOW_KEY (8–128 Zeichen a–z, A–Z, 0–9, -).
// Der Schlüssel wird unter /<key>.txt ausgeliefert; nach Admin-Änderungen
// meldet der Worker die betroffenen URLs an api.indexnow.org (Bing, Yandex,
// Seznam, Naver …). Ohne Secret passiert nichts.
export function indexNowKey(env) {
  const k = env.INDEXNOW_KEY;
  return k && /^[A-Za-z0-9-]{8,128}$/.test(k) ? k : null;
}

// Fehlt der Schlüssel, fiele IndexNow sonst still aus → einmal pro Isolate warnen
let warnedMissingKey = false;
function indexNowKeyOrWarn(env) {
  const key = indexNowKey(env);
  if (!key && !warnedMissingKey) {
    warnedMissingKey = true;
    console.warn(env.INDEXNOW_KEY
      ? "[indexnow] INDEXNOW_KEY ungültig (8–128 Zeichen a–z, A–Z, 0–9, -): keine Meldungen"
      : "[indexnow] INDEXNOW_KEY fehlt: keine Meldungen");
  }
  return key;
}

// x-worker-version: ID der ausgelieferten Worker-Version. scripts/deploy.sh
// wartet darauf, bevor es nach einem Deploy die Sitemap meldet.
export function serveIndexNowKey(env, pathname) {
  const key = indexNowKey(env);
  if (!key || pathname !== `/${key}.txt`) return null;
  const headers = { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" };
  if (env.CF_VERSION_METADATA?.id) headers["x-worker-version"] = env.CF_VERSION_METADATA.id;
  return new Response(key, { headers });
}

// Meldet alle Seiten, die sich in den letzten Minuten geändert haben:
// Orte (Stammdaten oder neue Preise), deren Stadtseiten, neue Termine und die
// datengetriebenen Übersichtsseiten.
export async function pingIndexNow(env, request) {
  const key = indexNowKeyOrWarn(env);
  if (!key) return;
  const host = new URL(request.url).host;
  if (host !== "altbieratlas.de" && host !== "www.altbieratlas.de") return; // keine Vorschau-Hosts melden
  try {
    await submitChanged(env, key, host, null);
  } catch (e) {
    console.error("[indexnow]", e?.message || e);
  }
}

// Stündlicher Lauf aus dem Cron: meldet alles seit dem letzten Lauf
// (Stand INDEXNOW_KEY_SETTING in site_settings), also auch Orte, Preise und
// Termine, die direkt in der D1-Konsole bzw. per MCP eingetragen wurden und
// deshalb keinen Admin-Ping ausgelöst haben. Schlägt die Meldung fehl, bleibt
// der Stand stehen → der nächste Lauf holt nach.
const INDEXNOW_KEY_SETTING = "indexnow_last_until";

export async function sweepIndexNow(env) {
  const key = indexNowKeyOrWarn(env);
  if (!key) return;
  let host;
  try { host = new URL(siteConfig(env).siteUrl || SITE).host; } catch { host = new URL(SITE).host; }
  if (host !== "altbieratlas.de" && host !== "www.altbieratlas.de") return;
  try {
    const win = await env.DB.prepare(
      `SELECT COALESCE((SELECT value FROM site_settings WHERE key = ?), datetime('now', '-1 hour')) AS since,
              datetime('now', '-1 minute') AS until`
    ).bind(INDEXNOW_KEY_SETTING).first();
    await submitChanged(env, key, host, win.since, win.until);
    await env.DB.prepare(
      `INSERT INTO site_settings (key, value, updated_at) VALUES (?, ?, datetime('now'))
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    ).bind(INDEXNOW_KEY_SETTING, win.until).run();
  } catch (e) {
    console.error("[indexnow] Cron:", e?.message || e);
  }
}

// since/until im datetime()-Format; since = null → die letzten 10 Minuten.
async function submitChanged(env, key, host, since, until = null) {
  const base = `https://${host}`;
  const from = "COALESCE(?1, datetime('now', '-10 minutes'))";
  const to = "COALESCE(?2, datetime('now'))";
  const [bRes, eRes, pRes] = await Promise.all([
    env.DB.prepare(
      `SELECT DISTINCT b.id, b.city, b.district FROM breweries b
       LEFT JOIN prices p ON p.brewery_id = b.id AND p.status = 'approved'
         AND p.created_at > ${from} AND p.created_at <= ${to}
       WHERE b.status = 'approved'
         AND ((b.updated_at > ${from} AND b.updated_at <= ${to}) OR p.id IS NOT NULL)
       LIMIT 200`
    ).bind(since, until).all(),
    env.DB.prepare(
      `SELECT id FROM events WHERE status = 'approved'
         AND created_at > ${from} AND created_at <= ${to} LIMIT 50`
    ).bind(since, until).all(),
    // Magazin: neu oder geändert im Fenster, oder im Fenster öffentlich geworden
    // (eingeplantes published_at = heute → der erste Lauf des Tages meldet ihn)
    env.DB.prepare(
      `SELECT id FROM posts WHERE ${POST_PUBLIC_SQL}
         AND ((updated_at > ${from} AND updated_at <= ${to})
              OR (published_at = date(${to}) AND date(${from}) < published_at)) LIMIT 50`
    ).bind(since, until).all().catch(() => ({ results: [] })),
  ]);
  const breweries = bRes.results || [], events = eRes.results || [], posts = pRes.results || [];
  if (!breweries.length && !events.length && !posts.length) return;
  const urls = new Set();
  // Stadtseiten nur, wenn es sie gibt (cityIndex), sonst meldeten wir 404-URLs
  const cities = breweries.length ? await cityIndex(env) : {};
  const districts = new Set(breweries.length ? districtPaths(await districtIndex(env)) : []);
  for (const b of breweries) {
    urls.add(`${base}/ort/${encodeURIComponent(b.id)}`);
    const slug = citySlug(b.city);
    if (slug && cities[slug]) urls.add(`${base}/stadt/${slug}`);
    const path = `${slug}/${citySlug(b.district)}`;
    if (districts.has(path)) urls.add(`${base}/stadt/${path}`);
  }
  // Preise und Ausschank der betroffenen Orte stehen auch auf den Sortenseiten
  if (breweries.length) {
    const changed = new Set(breweries.map((b) => b.id));
    const styles = await indexableStyles(env).catch(() => []);
    for (const s of styles) if (s.venues.some((v) => changed.has(v))) urls.add(`${base}/sorten/${encodeURIComponent(s.id)}`);
  }
  for (const e of events) urls.add(`${base}/event?id=${encodeURIComponent(e.id)}`);
  for (const p of posts) urls.add(`${base}/magazin/${encodeURIComponent(p.id)}`);
  // Alle statischen Seiten der Sitemap (PAGE_DATES) zeigen Zahlen, Orte oder
  // Termine aus D1 → bei jeder Änderung mitmelden
  for (const p of Object.keys(PAGE_DATES)) urls.add(`${base}${p}`);
  const res = await fetch("https://api.indexnow.org/indexnow", {
    method: "POST",
    headers: { "content-type": "application/json; charset=utf-8" },
    body: JSON.stringify({
      host, key, keyLocation: `${base}/${key}.txt`, urlList: [...urls],
    }),
  });
  if (!res.ok && res.status !== 202) throw new Error(`IndexNow HTTP ${res.status}`);
}
