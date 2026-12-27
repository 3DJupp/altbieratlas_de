// ============================================================
// Altbieratlas — Sortenseiten (/sorten/<id>, GET /api/styles/:id)
// ============================================================
// Eine Seite je Altbier-Sorte: Alkohol, Bittere, Geschmack, alle Orte im Atlas,
// die sie führen, und was sie dort kostet. Antwort auf Suchen nach einem
// bestimmten Alt, die weder /sorten (nur Karte) noch /ort/<slug> treffen.
//
// Wann ein Preis zur Sorte gehört: Meldung mit genau dieser Sorte, oder Meldung
// ohne Sortenangabe an einem Ort, der nur diese eine Sorte führt. Sonst stünde
// der Preis eines anderen Biers auf der Seite.
//
// Indexiert werden nur Seiten mit Substanz (isIndexable). Alle anderen sind
// erreichbar, aber noindex und fehlen in Sitemap, llms.txt und IndexNow.
// ============================================================

import { json, error, inComparisons, isFreshPrice, formatEuro, STYLE_PUBLIC_SQL } from "./utils.js";
import { escHtml, sizeNum, fmtSizeDe, fmtDateDe, fitTitle, PAGE_DATES } from "./routes.js";
import { asset, setMeta, ldScript, htmlRes } from "./posts.js";

const SITE = "https://altbieratlas.de";
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

async function loadAll(env) {
  const [sRes, vRes, lRes, pRes] = await Promise.all([
    env.DB.prepare(
      `SELECT s.*, b.name AS primary_name, b.city AS primary_city, b.is_historical AS primary_historical
       FROM styles s LEFT JOIN breweries b ON b.id = s.primary_brewery_id AND b.status = 'approved'
       WHERE ${STYLE_PUBLIC_SQL} ORDER BY s.name`
    ).all(),
    env.DB.prepare(
      `SELECT b.id, b.name, b.city, b.type, COALESCE(v.name_de, b.type) AS type_de,
              COALESCE(v.name_en, v.name_de, b.type) AS type_en
       FROM breweries b LEFT JOIN venue_types v ON v.id = b.type
       WHERE b.status = 'approved' AND b.is_historical = 0`
    ).all(),
    env.DB.prepare("SELECT brewery_id, style_id FROM brewery_styles").all(),
    env.DB.prepare(
      `SELECT brewery_id, style_id, size, price, date, created_at FROM prices
       WHERE status = 'approved' ORDER BY date DESC, price ASC`
    ).all(),
  ]);

  // Reine Brauereien schenken nicht aus: Sie sind Heimat der Sorte, kein Ort zum Trinken
  const venues = new Map((vRes.results || []).filter(inComparisons).map((v) => [v.id, v]));
  const stylesAt = new Map(); // Ort → Set der Sorten
  const link = (venueId, styleId) => {
    if (!venues.has(venueId)) return;
    if (!stylesAt.has(venueId)) stylesAt.set(venueId, new Set());
    stylesAt.get(venueId).add(styleId);
  };
  for (const l of lRes.results || []) link(l.brewery_id, l.style_id);
  // Preis mit Sorte belegt den Ausschank auch ohne Eintrag in brewery_styles
  for (const p of pRes.results || []) if (p.style_id) link(p.brewery_id, p.style_id);

  const styles = new Map((sRes.results || []).map((s) => [s.id, { ...s, at: new Map(), newest: "" }]));
  for (const [venueId, ids] of stylesAt) {
    for (const id of ids) styles.get(id)?.at.set(venueId, { venue: venues.get(venueId), prices: [] });
  }
  for (const p of pRes.results || []) {
    const here = stylesAt.get(p.brewery_id);
    const styleId = p.style_id || (here?.size === 1 ? [...here][0] : null);
    const s = styleId && styles.get(styleId);
    const size = sizeNum(p.size);
    if (!s || size == null || !s.at.has(p.brewery_id)) continue;
    const list = s.at.get(p.brewery_id).prices;
    // Jüngste Meldung je Größe (Preise kommen absteigend nach Datum)
    if (!list.some((x) => Math.abs(x.size - size) < 0.001)) list.push({ size, price: Number(p.price), date: p.date });
    const created = String(p.created_at || "").slice(0, 10);
    if (created > s.newest) s.newest = created;
  }
  return styles;
}

const pricesOf = (s) => [...s.at.values()].flatMap((x) => x.prices);

// Substanz: mindestens ein Ort und dazu mehrere Orte, ein Preis oder ein Bitterwert
const isIndexable = (s) => s.at.size > 0 && (s.at.size > 1 || pricesOf(s).length > 0 || s.ibu != null);

const lastmodOf = (s) => (s.newest > PAGE_DATES["/sorten"] ? s.newest : PAGE_DATES["/sorten"]);

// Indexierbare Sortenseiten für Sitemap, llms.txt und IndexNow
export async function indexableStyles(env) {
  return [...(await loadAll(env)).values()].filter(isIndexable)
    .map((s) => ({ id: s.id, name: s.name, venues: [...s.at.keys()], lastmod: lastmodOf(s) }));
}

// Ähnlich = nah bei Alkohol und Bittere; ohne beide Werte keine Aussage
function similarTo(s, all) {
  if (s.abv == null) return [];
  const dist = (x) => Math.abs(x.abv - s.abv)
    + (s.ibu != null && x.ibu != null ? Math.abs(x.ibu - s.ibu) / 20 : 0.75);
  return all
    .filter((x) => x.id !== s.id && x.abv != null && x.at.size > 0
      && !(s.primary_brewery_id && x.primary_brewery_id === s.primary_brewery_id))
    .sort((a, b) => dist(a) - dist(b) || a.name.localeCompare(b.name, "de"))
    .slice(0, 4);
}

export async function loadStyle(env, id) {
  const styles = await loadAll(env);
  const s = styles.get(id);
  if (!s) return null;
  const all = [...styles.values()];
  const brief = (x) => ({ id: x.id, name: x.name, abv: x.abv, ibu: x.ibu });

  const venues = [...s.at.values()].map(({ venue: v, prices }) => {
    const p = prices.find((x) => Math.abs(x.size - 0.25) < 0.001)
      || [...prices].sort((a, b) => a.size - b.size)[0] || null;
    return {
      id: v.id, name: v.name, city: v.city, type: v.type,
      typeLabel: { de: v.type_de, en: v.type_en }, price: p,
    };
  });
  // Vergleichbare Preise zuerst (0,25 l aufsteigend, dann andere Größen und alte
  // Meldungen), danach nach Name
  const rank = (v) => (!v.price ? 3 : !isFreshPrice(v.price) ? 2 : Math.abs(v.price.size - 0.25) < 0.001 ? 0 : 1);
  venues.sort((a, b) => rank(a) - rank(b)
    || (rank(a) === 0 ? a.price.price - b.price.price : 0) || a.name.localeCompare(b.name, "de"));

  const comparable = venues.filter((v) => rank(v) === 0);
  const ibus = all.filter((x) => x.ibu != null).map((x) => x.ibu);
  return {
    style: {
      ...brief(s), color: s.color,
      tasting: { de: s.tasting_de, en: s.tasting_en },
      logoUrl: s.logo_key ? `/logos/${s.logo_key}` : null,
      primaryBrewery: s.primary_name ? { id: s.primary_brewery_id, name: s.primary_name, city: s.primary_city, isHistorical: !!s.primary_historical } : null,
    },
    venues,
    stats: {
      priced: comparable.length,
      avgPrice025: mean(comparable.map((v) => v.price.price)),
      avgIbu: ibus.length ? Math.round(mean(ibus)) : null,
    },
    sameBrewery: s.primary_brewery_id
      ? all.filter((x) => x.id !== s.id && x.primary_brewery_id === s.primary_brewery_id).map(brief) : [],
    similar: similarTo(s, all).map(brief),
    indexable: isIndexable(s),
    lastmod: lastmodOf(s),
  };
}

// GET /api/styles/:id
export async function getStyle(req, env, { id }) {
  const data = await loadStyle(env, id);
  if (!data) return error(404, "not-found");
  const { indexable, lastmod, ...pub } = data;
  return json(pub);
}

// ---------- SSR ----------
// Texte wie die i18n-Schlüssel style.* in public/i18n.js (dort DE und EN);
// public/sorte.html setzt dieselben Blöcke bei Sprachwechsel neu zusammen.

const styleHref = (id) => `/sorten/${encodeURIComponent(id)}`;
const abvDe = (n) => `${Number(n).toFixed(1).replace(".", ",")} %`;

export function introDe({ style, venues, stats }) {
  const out = [];
  const home = style.primaryBrewery;
  if (home) out.push(home.isHistorical ? `${style.name} kam früher von ${home.name} in ${home.city}.` : `${style.name} ist bei ${home.name} in ${home.city} zu Hause.`);
  if (venues.length || !home?.isHistorical) out.push(venues.length > 1 ? `Im Atlas steht es an ${venues.length} Orten.`
    : venues.length ? "Im Atlas steht es an einem Ort."
    : "Einen Ort, der es gerade ausschenkt, kennt der Atlas noch nicht.");
  const first = venues.find((v) => isFreshPrice(v.price));
  if (stats.priced > 1) {
    out.push(`0,25 l kosten im Schnitt ${formatEuro(stats.avgPrice025)}, am wenigsten bei ${first.name} (${formatEuro(first.price.price)}).`);
  } else if (first) {
    out.push(`${fmtSizeDe(first.price.size)} kosten bei ${first.name} ${formatEuro(first.price.price)}.`);
  }
  return out.join(" ");
}

export function bitterDe({ style, stats }) {
  if (style.ibu == null || stats.avgIbu == null) return "";
  const diff = style.ibu - stats.avgIbu;
  return Math.abs(diff) < 5
    ? `Mit ${style.ibu} IBU liegt es nah am Schnitt aller Sorten im Atlas (${stats.avgIbu} IBU).`
    : `Mit ${style.ibu} IBU ist es ${diff > 0 ? "herber" : "milder"} als der Schnitt aller Sorten im Atlas (${stats.avgIbu} IBU).`;
}

function metaDescDe({ style, venues, stats }) {
  const facts = [style.abv != null ? `${abvDe(style.abv)} Alkohol` : null, style.ibu != null ? `${style.ibu} IBU` : null].filter(Boolean).join(", ");
  const first = venues.find((v) => isFreshPrice(v.price));
  const bits = [
    `${style.name}${facts ? `: ${facts}.` : " im Altbieratlas."}`,
    venues.length ? `${venues.length === 1 ? "Ein Ort" : `${venues.length} Orte`} im Atlas${
      stats.priced > 1 ? `, 0,25 l im Schnitt ${formatEuro(stats.avgPrice025)}, ab ${formatEuro(first.price.price)}` : first ? `, ${fmtSizeDe(first.price.size)} für ${formatEuro(first.price.price)}` : ""}.` : null,
    "Geschmack, Preise und wo es das Alt gibt.",
  ].filter(Boolean);
  while (bits.length > 1 && bits.join(" ").length > 160) bits.pop();
  return bits.join(" ");
}

// GET /sorten/<id> — 404-Antwort ohne Body, der Worker liefert dann die Fehlerseite
export async function serveStyle(req, env, { id }) {
  const [assetRes, data] = await Promise.all([asset(req, env, "/sorte.html"), loadStyle(env, id)]);
  if (!data) return new Response("Not found", { status: 404 });
  if (!assetRes.ok) return assetRes;
  const { style, venues, stats, sameBrewery, similar } = data;
  const pageUrl = `${SITE}${styleHref(style.id)}`;
  const desc = metaDescDe(data);
  // Namen ohne „Alt“ („1838er“) sagen in der Trefferliste nicht, worum es geht
  const label = /alt/i.test(style.name) ? style.name : `${style.name} (Altbier)`;
  const priced = venues.some((v) => v.price);
  const title = fitTitle(
    `${label}: Alkohol, Bittere${priced ? ", Preis" : ""} & Ausschank · Altbieratlas`,
    `${label}: Alkohol, Bittere${priced ? ", Preis" : ""} & Ausschank`,
    `${label}${priced ? ": Preis & Ausschank" : ""} · Altbieratlas`, label);

  let html = setMeta(await assetRes.text(), { title, desc, url: pageUrl });
  if (!data.indexable) html = html.replace("</head>", '<meta name="robots" content="noindex, follow" />\n</head>');

  // Leere Platzhalter in sorte.html füllen; hidden fällt weg, sobald es Inhalt gibt
  const fill = (elId, inner) => {
    if (!inner) return;
    html = html.replace(new RegExp(`(<[a-z0-9]+\\b[^>]*\\bid="${elId}"[^>]*?)( hidden)?>[^<]*(</)`),
      (m, open, hidden, close) => `${open}>${inner}${close}`);
  };
  const show = (elId) => { html = html.replace(new RegExp(`(<section\\b[^>]*\\bid="${elId}"[^>]*?) hidden>`), "$1>"); };

  fill("st-crumb", escHtml(style.name));
  fill("st-title", escHtml(style.name));
  fill("st-intro", escHtml(introDe(data)));
  if (style.logoUrl) {
    fill("st-logo", `<img src="${escHtml(style.logoUrl)}" alt="Logo ${escHtml(style.name)}" width="84" height="84" decoding="async">`);
  }
  const stat = (labelDe, value) => (value == null ? "" : `<div class="stat"><div class="label">${labelDe}</div><div class="val">${escHtml(value)}</div></div>`);
  fill("st-stats", stat("Alkohol", style.abv != null ? abvDe(style.abv) : null)
    + stat("Bittere", style.ibu != null ? `${style.ibu} IBU` : null)
    + stat("Ø 0,25 l", stats.avgPrice025 != null ? formatEuro(stats.avgPrice025) : null)
    + stat("Orte im Atlas", venues.length));
  fill("st-tasting", escHtml(style.tasting?.de || ""));
  fill("st-bitter", escHtml(bitterDe(data)));
  if (style.tasting?.de || style.ibu != null) show("st-taste-section");
  if (venues.length) {
    show("st-venues-section");
    fill("st-venues", venues.map((v) => `<tr><td><a href="/ort/${escHtml(encodeURIComponent(v.id))}">${escHtml(v.name)}</a>`
      + `<span class="sub">${escHtml(v.typeLabel.de)} · ${escHtml(v.city)}</span></td>`
      + (v.price
        ? `<td class="pr">${escHtml(formatEuro(v.price.price))}<span class="sub">${escHtml(fmtSizeDe(v.price.size))} · ${escHtml(fmtDateDe(v.price.date))}</span></td>`
        : `<td class="pr none">kein Preis</td>`) + `</tr>`).join(""));
  }
  const chips = (list) => list.map((x) => `<a href="${escHtml(styleHref(x.id))}">${escHtml(x.name)}</a>`).join("");
  if (sameBrewery.length) { show("st-same-section"); fill("st-same", chips(sameBrewery)); }
  if (similar.length) { show("st-similar-section"); fill("st-similar", chips(similar)); }

  html = html.replace("</head>", () => ldScript({
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "BreadcrumbList",
        "itemListElement": [
          { "@type": "ListItem", "position": 1, "name": "Altbieratlas", "item": `${SITE}/` },
          { "@type": "ListItem", "position": 2, "name": "Sorten", "item": `${SITE}/sorten` },
          { "@type": "ListItem", "position": 3, "name": style.name, "item": pageUrl },
        ],
      },
      {
        "@type": "CollectionPage",
        "@id": `${pageUrl}#page`,
        "url": pageUrl,
        "name": title,
        "description": desc,
        "inLanguage": "de",
        "dateModified": data.lastmod,
        "about": {
          "@type": "Thing", "name": style.name,
          ...(style.tasting?.de ? { "description": style.tasting.de } : {}),
        },
        ...(venues.length ? {
          "mainEntity": {
            "@type": "ItemList",
            "name": `Wo es ${style.name} gibt`,
            "numberOfItems": venues.length,
            "itemListElement": venues.map((v, i) => ({
              "@type": "ListItem", "position": i + 1, "name": v.name, "url": `${SITE}/ort/${encodeURIComponent(v.id)}`,
            })),
          },
        } : {}),
      },
    ],
  }) + "\n</head>");
  return htmlRes(html, assetRes);
}
