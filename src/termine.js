// ============================================================
// Altbieratlas — Terminseite (/termine)
// ============================================================
// Alle kommenden Termine, die festen Tage im Jahr (Sticke, Latzenbier) mit dem
// jeweils nächsten Datum und das Archiv. Ohne diese Seite hingen vergangene
// Termine ohne einen einzigen internen Link in der Luft.
// ============================================================

import { escHtml, fmtEventRangeDe } from "./routes.js";
import { asset, setMeta, ldScript, htmlRes, dateLongDe } from "./posts.js";

const SITE = "https://altbieratlas.de";
export const PAST_MAX = 24;

// Kalendertag in Berlin (YYYY-MM-DD)
export const berlinToday = (now = new Date()) =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin" }).format(now);

// Feste Tage nach Regel „n-ter Wochentag im Monat“ (weekday: 0 = Sonntag).
// Beschreibung: i18n know.season3* / know.season4*, Platzhalter in termine.html.
export const RECURRING = [
  { id: "sticke", nth: 3, weekday: 2, months: [1, 10] },
  { id: "latzenbier", nth: 3, weekday: 4, months: [3, 9, 11] },
];

export function nextByRule({ nth, weekday, months }, today) {
  const year = Number(today.slice(0, 4));
  for (const y of [year, year + 1]) {
    for (const m of months) {
      const first = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
      const day = 1 + ((weekday - first + 7) % 7) + (nth - 1) * 7;
      const iso = `${y}-${String(m).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      if (iso >= today) return iso;
    }
  }
  return null;
}

const WEEKDAY = ["So.,", "Mo.,", "Di.,", "Mi.,", "Do.,", "Fr.,", "Sa.,"];
const longDe = (d) => `${WEEKDAY[new Date(`${String(d).slice(0, 10)}T12:00:00Z`).getUTCDay()] || ""} ${dateLongDe(d)}`.trim();

function itemHtml(e, { past = false } = {}) {
  const multi = e.end_date && e.end_date !== e.date;
  const when = past ? fmtEventRangeDe(e.date, e.end_date)
    : longDe(e.date) + (multi ? ` bis ${longDe(e.end_date)}` : e.time ? ` · ${String(e.time).slice(0, 5)} Uhr` : "");
  const where = e.brewery_name ? [e.brewery_name, e.brewery_city].filter(Boolean).join(", ") : e.location || "";
  const text = past ? "" : e.description_de || "";
  return `<li class="mag-item"><a href="/event?id=${escHtml(encodeURIComponent(e.id))}">`
    + `<span class="mag-date">${escHtml(when)}${where ? ` · ${escHtml(where)}` : ""}</span>`
    + `<span class="mag-title">${escHtml(e.title_de || e.title_en || "Termin")}</span>`
    + (text ? `<span class="mag-teaser">${escHtml(text)}</span>` : "") + `</a></li>`;
}

// GET /termine
export async function serveTermine(req, env, pageDate) {
  const [assetRes, res] = await Promise.all([
    asset(req, env, "/termine.html"),
    env.DB.prepare(
      `SELECT e.id, e.title_de, e.title_en, e.date, e.time, e.end_date, e.location, e.description_de, e.created_at,
              b.name AS brewery_name, b.city AS brewery_city
       FROM events e LEFT JOIN breweries b ON b.id = e.brewery_id AND b.status = 'approved'
       WHERE e.status = 'approved' ORDER BY e.date ASC, e.time ASC`
    ).all(),
  ]);
  if (!assetRes.ok) return assetRes;
  const today = berlinToday();
  const events = res.results || [];
  const upcoming = events.filter((e) => (e.end_date || e.date) >= today);
  const past = events.filter((e) => (e.end_date || e.date) < today).reverse().slice(0, PAST_MAX);

  const next = upcoming[0];
  const lead = next ? `Nächster Termin: ${next.title_de || next.title_en}, ${fmtEventRangeDe(next.date, next.end_date)}. ` : "";
  const base = "Sticke, Latzenbier, Bierbörsen und Brauhausfeste rund ums Altbier, mit Kalender zum Abonnieren.";
  const desc = (lead + base).length <= 160 ? lead + base : base;
  const pageUrl = `${SITE}/termine`;
  let html = setMeta(await assetRes.text(), {
    title: "Altbier-Termine: Sticke, Latzenbier & Feste · Altbieratlas", desc, url: pageUrl,
  });
  const list = (id, items) => {
    html = html.replace(new RegExp(`(<ul class="mag-list" id="${id}">)(</ul>)`), (m, a, b) => a + items.join("") + b);
  };
  list("tm-upcoming", upcoming.map((e) => itemHtml(e)));
  list("tm-past", past.map((e) => itemHtml(e, { past: true })));
  if (!upcoming.length) html = html.replace('id="tm-empty" hidden', 'id="tm-empty"');
  if (past.length) html = html.replace('id="tm-past-section" hidden', 'id="tm-past-section"');
  for (const r of RECURRING) {
    const iso = nextByRule(r, today);
    if (!iso) continue;
    html = html.replace(new RegExp(`<p class="tm-next" id="tm-next-${r.id}" hidden>([\\s\\S]*?)<time></time></p>`),
      (m, label) => `<p class="tm-next" id="tm-next-${r.id}">${label}<time datetime="${iso}">${escHtml(longDe(iso))}</time></p>`);
  }

  const newest = events.reduce((d, e) => { const c = String(e.created_at || "").slice(0, 10); return c > d ? c : d; }, pageDate || "");
  html = html.replace("</head>", () => ldScript({
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "BreadcrumbList",
        "itemListElement": [
          { "@type": "ListItem", "position": 1, "name": "Altbieratlas", "item": `${SITE}/` },
          { "@type": "ListItem", "position": 2, "name": "Termine", "item": pageUrl },
        ],
      },
      {
        "@type": "CollectionPage",
        "@id": `${pageUrl}#page`,
        "url": pageUrl,
        "name": "Altbier-Termine",
        "description": desc,
        "inLanguage": "de",
        ...(newest ? { "dateModified": newest } : {}),
        ...(upcoming.length ? {
          "mainEntity": {
            "@type": "ItemList",
            "numberOfItems": upcoming.length,
            "itemListElement": upcoming.map((e, i) => ({
              "@type": "ListItem", "position": i + 1, "name": e.title_de || e.title_en,
              "url": `${SITE}/event?id=${encodeURIComponent(e.id)}`,
            })),
          },
        } : {}),
      },
    ],
  }) + "\n</head>");
  return htmlRes(html, assetRes);
}
