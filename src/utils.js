// ============================================================
// Altbieratlas — Worker-Utilities
// ============================================================

export const APP_VERSION = "0.21.0";

import { mapsLink } from "./googlePlaces.js";

export const JSON_HEADERS = { "content-type": "application/json; charset=utf-8" };

// Reine Brauereien (Typ „brewery“) schenken nicht aus und fehlen deshalb in
// Ranglisten und Durchschnittspreisen. Gleiche Regel im Browser:
// window.atlasInComparisons() in public/shell.js.
export const NON_SERVING_TYPES = ["brewery"];
export const inComparisons = (v) => !!v && !NON_SERVING_TYPES.includes(v.type);

// Preisvergleiche (Ranglisten, Durchschnitte, „günstigstes Alt“) zählen nur
// Meldungen der letzten drei Jahre, sonst gewinnt der Preis von damals. Auf der
// Ortsseite bleibt eine ältere Meldung mit Datum sichtbar, und der Ort steht unter
// „Preis gesucht“. Gleiche Regel im Browser: window.atlasPriceIsFresh() in shell.js.
export const PRICE_MAX_AGE_YEARS = 3;
export function priceCutoff(now = new Date()) {
  const d = new Date(now);
  d.setUTCFullYear(d.getUTCFullYear() - PRICE_MAX_AGE_YEARS);
  return d.toISOString().slice(0, 10);
}
export const isFreshPrice = (p, now) => !!p && String(p.date || "").slice(0, 10) >= priceCutoff(now);

// Ab diesem Alter fragt die Ortsseite „Stimmt der Preis noch?“. Gleicher Wert in
// public/ort.html (test/price-check.test.mjs vergleicht beide).
export const PRICE_CHECK_DAYS = 30;
export const needsPriceCheck = (p, now = Date.now()) =>
  !!p && String(p.date || "").slice(0, 10) <= new Date(now - PRICE_CHECK_DAYS * 864e5).toISOString().slice(0, 10);

// WHERE-Bedingung für öffentlich sichtbare Sorten (Tabellen-Alias s). Hängt eine
// Sorte an Orten (Primär-Ort oder brewery_styles), braucht mindestens einer davon
// status = 'approved'; sonst erschiene sie, bevor der Admin ihren Ort freigibt.
// Sorten ganz ohne Ort bleiben sichtbar. Unkorrelierte Unterabfragen, damit D1
// sie nur einmal auswertet statt je Sorte.
export const STYLE_PUBLIC_SQL = `(
  s.primary_brewery_id IN (SELECT id FROM breweries WHERE status = 'approved')
  OR s.id IN (SELECT bs2.style_id FROM brewery_styles bs2
              JOIN breweries b2 ON b2.id = bs2.brewery_id WHERE b2.status = 'approved')
  OR (s.primary_brewery_id IS NULL AND s.id NOT IN (SELECT style_id FROM brewery_styles)))`;

export function json(data, init = {}) {
  return new Response(JSON.stringify(data), {
    status: init.status ?? 200,
    headers: { ...JSON_HEADERS, ...(init.headers ?? {}) },
  });
}

export function error(status, message, extra = {}) {
  return json({ error: message, ...extra }, { status });
}

// ---- CORS (nur falls später extern aufgerufen; bei gleichem Origin nicht nötig) ----
export function corsHeaders(origin = "*") {
  return {
    "access-control-allow-origin": origin,
    "access-control-allow-methods": "GET,POST,PUT,DELETE,OPTIONS",
    "access-control-allow-headers": "content-type, authorization",
    "access-control-allow-credentials": "true",
  };
}

// ---- Cookie-Parser ----
export function parseCookies(req) {
  const h = req.headers.get("cookie") || "";
  const out = {};
  h.split(/;\s*/).forEach((pair) => {
    const idx = pair.indexOf("=");
    if (idx === -1) return;
    const k = pair.slice(0, idx).trim();
    const v = decodeURIComponent(pair.slice(idx + 1).trim());
    if (k) out[k] = v;
  });
  return out;
}

export function setCookieHeader(name, value, opts = {}) {
  const parts = [`${name}=${encodeURIComponent(value)}`];
  if (opts.maxAge != null) parts.push(`Max-Age=${opts.maxAge}`);
  if (opts.path) parts.push(`Path=${opts.path}`);
  else parts.push("Path=/");
  if (opts.domain) parts.push(`Domain=${opts.domain}`);
  if (opts.httpOnly !== false) parts.push("HttpOnly");
  if (opts.secure !== false) parts.push("Secure");
  parts.push(`SameSite=${opts.sameSite || "Strict"}`);
  return parts.join("; ");
}

// ---- PBKDF2 Password Hashing ----
const PBKDF2_ITERATIONS = 100000;
const SALT_BYTES = 16;
const HASH_BYTES = 32;

function b64(buf) {
  const bytes = new Uint8Array(buf);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}
function b64decode(s) {
  const bin = atob(s);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

export async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(password),
    { name: "PBKDF2" }, false, ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations: PBKDF2_ITERATIONS, hash: "SHA-256" },
    key, HASH_BYTES * 8,
  );
  return `pbkdf2$${PBKDF2_ITERATIONS}$${b64(salt)}$${b64(bits)}`;
}

export async function verifyPassword(password, stored) {
  try {
    const [scheme, iterStr, saltB64, hashB64] = stored.split("$");
    if (scheme !== "pbkdf2") return false;
    const iterations = parseInt(iterStr, 10);
    const salt = b64decode(saltB64);
    const expected = b64decode(hashB64);
    const key = await crypto.subtle.importKey(
      "raw", new TextEncoder().encode(password),
      { name: "PBKDF2" }, false, ["deriveBits"],
    );
    const bits = new Uint8Array(await crypto.subtle.deriveBits(
      { name: "PBKDF2", salt, iterations, hash: "SHA-256" },
      key, expected.length * 8,
    ));
    // Constant-time compare
    if (bits.length !== expected.length) return false;
    let diff = 0;
    for (let i = 0; i < bits.length; i++) diff |= bits[i] ^ expected[i];
    return diff === 0;
  } catch {
    return false;
  }
}

// ---- UUID / Token ----
export function uuid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, "0"));
  return `${h.slice(0,4).join("")}-${h.slice(4,6).join("")}-${h.slice(6,8).join("")}-${h.slice(8,10).join("")}-${h.slice(10,16).join("")}`;
}

export function randomToken(bytes = 32) {
  const b = crypto.getRandomValues(new Uint8Array(bytes));
  return b64(b).replace(/[+/]/g, (c) => (c === "+" ? "-" : "_")).replace(/=+$/, "");
}

// ---- Turnstile-Verifikation ----
// Reiner siteverify-Aufruf; ob Secret/Site-Key gesetzt sind, entscheidet
// checkTurnstile() (src/routes.js). Fail closed: Netzfehler, Timeout, Nicht-2xx
// oder kaputtes JSON ergeben success:false.
export async function verifyTurnstile(token, secret, remoteIp) {
  if (!secret) return { success: false, "error-codes": ["missing-input-secret"] };
  if (typeof token !== "string" || token.length === 0) return { success: false, "error-codes": ["missing-input-response"] };
  if (token.length > 2048) return { success: false, "error-codes": ["invalid-input-response"] };
  const body = new URLSearchParams({ secret, response: token });
  if (remoteIp) body.append("remoteip", remoteIp);
  try {
    const r = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
      signal: AbortSignal.timeout(10_000),
    });
    if (!r.ok) throw new Error(`siteverify ${r.status}`);
    return await r.json();
  } catch (e) {
    return { success: false, "error-codes": ["siteverify-unavailable"] };
  }
}

// ---- Rate-Limiting (simpel, D1-basiert) ----
export async function rateLimit(db, bucket, max, windowSeconds) {
  const now = Date.now();
  const expires = new Date(now + windowSeconds * 1000).toISOString();

  // Aufräumen alter Buckets (probabilistisch ~10 %)
  if (Math.random() < 0.1) {
    await db.prepare("DELETE FROM rate_limits WHERE expires_at < datetime('now')").run();
  }

  const row = await db.prepare("SELECT counter, expires_at FROM rate_limits WHERE bucket = ?").bind(bucket).first();
  if (!row) {
    await db.prepare("INSERT INTO rate_limits (bucket, counter, expires_at) VALUES (?, 1, ?)").bind(bucket, expires).run();
    return { allowed: true, remaining: max - 1 };
  }
  if (new Date(row.expires_at).getTime() < now) {
    await db.prepare("UPDATE rate_limits SET counter = 1, expires_at = ? WHERE bucket = ?").bind(expires, bucket).run();
    return { allowed: true, remaining: max - 1 };
  }
  if (row.counter >= max) {
    return { allowed: false, remaining: 0 };
  }
  await db.prepare("UPDATE rate_limits SET counter = counter + 1 WHERE bucket = ?").bind(bucket).run();
  return { allowed: true, remaining: max - row.counter - 1 };
}

// ---- Input-Validierung ----
export function str(v, { max = 500, trim = true, required = false, name = "field" } = {}) {
  if (v == null) {
    if (required) throw new Error(`${name}: required`);
    return null;
  }
  let s = String(v);
  if (trim) s = s.trim();
  if (s.length === 0 && required) throw new Error(`${name}: empty`);
  if (s.length > max) throw new Error(`${name}: too long (max ${max})`);
  return s || null;
}
export function num(v, { min, max, required = false, name = "field" } = {}) {
  if (v == null || v === "") {
    if (required) throw new Error(`${name}: required`);
    return null;
  }
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error(`${name}: not a number`);
  if (min != null && n < min) throw new Error(`${name}: below min ${min}`);
  if (max != null && n > max) throw new Error(`${name}: above max ${max}`);
  return n;
}
export function oneOf(v, options, { required = false, name = "field" } = {}) {
  if (v == null) {
    if (required) throw new Error(`${name}: required`);
    return null;
  }
  if (!options.includes(v)) throw new Error(`${name}: invalid value`);
  return v;
}

// Link-Feld (Website, Event-Seite, Maps-Link): nur http(s). Ohne Schema wird
// https:// ergänzt („www.beispiel.de“). javascript:, data: usw. werfen, damit
// ein Link nie Skript ausführt. Rückgabe ist die normalisierte URL (Anführungs-
// zeichen prozentkodiert) oder null bei leerem Wert.
export function httpUrl(v, { max = 1000, name = "url" } = {}) {
  const s = str(v, { max, name });
  if (!s) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(s) ? s : "https://" + s.replace(/^\/+/, "");
  let u;
  try { u = new URL(withScheme); } catch { throw new Error(`${name}: invalid url`); }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error(`${name}: only http(s) allowed`);
  return u.href;
}
// Für die Ausgabe: gespeicherte URL nur als http(s)-Link verwenden, sonst null
export function safeHref(v) {
  try { return httpUrl(v, { max: 2000 }); } catch { return null; }
}

// Community-Texte dürfen kein HTML enthalten. Ein „<“ vor Buchstabe, „/“, „!“
// oder „?“ ist ein Tag; „<3“ oder „a < b“ bleiben erlaubt.
const MARKUP_RE = /<[a-z!/?]/i;
export function assertNoMarkup(obj, name = "data") {
  for (const [k, v] of Object.entries(obj || {})) {
    if (typeof v === "string" && MARKUP_RE.test(v)) throw new Error(`${name}.${k}: html not allowed`);
  }
}

export const EMAIL_RE = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/;

// ---- Euro-Betrag mit Zeichen ----
// Position des Euro-Zeichens je Sprache aus SITE_CONFIG.currencyPosition:
// "before" | "after" für beide Sprachen oder { de, en }. Standard ist die
// übliche Schreibweise: deutsch „2,90 €“, englisch „€ 2.90“. Zwischen Betrag
// und Zeichen steht ein geschütztes Leerzeichen. Der Worker setzt die Einstellung
// einmal pro Anfrage (configureCurrency), weil env je Deployment gleich ist;
// /api/config gibt sie ans Frontend (window.formatEuro in i18n.js).
// JSON-LD bleibt davon unberührt (dort Zahl + priceCurrency).
export const CURRENCY_DEFAULT = { de: "after", en: "before" };
const CURRENCY_POSITIONS = ["before", "after"];
let currencyPos = CURRENCY_DEFAULT;
export function currencyPosition(env) {
  const v = siteConfig(env).currencyPosition;
  if (CURRENCY_POSITIONS.includes(v)) return { de: v, en: v };
  if (v && typeof v === "object") return {
    de: CURRENCY_POSITIONS.includes(v.de) ? v.de : CURRENCY_DEFAULT.de,
    en: CURRENCY_POSITIONS.includes(v.en) ? v.en : CURRENCY_DEFAULT.en,
  };
  return CURRENCY_DEFAULT;
}
export function configureCurrency(env) {
  currencyPos = currencyPosition(env);
}
// formatEuro(2.9) → "2,90 €"; lang "en" → "€ 2.90". nbsp: false für Schriften
// ohne geschütztes Leerzeichen (Pixelschrift im OG-Bild).
export function formatEuro(n, lang = "de", { nbsp = true } = {}) {
  const en = lang === "en";
  const num = Number(n).toFixed(2);
  const amount = en ? num : num.replace(".", ",");
  const sp = nbsp ? "\u00a0" : " ";
  return currencyPos[en ? "en" : "de"] === "before" ? `€${sp}${amount}` : `${amount}${sp}€`;
}

// ---- Client-IP ----
export function clientIp(req) {
  return req.headers.get("cf-connecting-ip")
      || req.headers.get("x-forwarded-for")?.split(",")[0].trim()
      || "0.0.0.0";
}

// Liest SITE_CONFIG JSON (falls gesetzt), fällt sonst auf {} zurück.
// Einzige Definition projektweit — auch von routes.js importiert.
export function siteConfig(env) {
  try { return env.SITE_CONFIG ? JSON.parse(env.SITE_CONFIG) : {}; } catch { return {}; }
}

// ---- E-Mail-Bestätigung via Resend API ----
// Benötigt env.RESEND_API_KEY (Secret) und optional SITE_CONFIG.resendFrom / SITE_CONFIG.siteUrl.
// Sendet lokalisiert (lang: "de"|"en"), fire & forget, wirft nie.
export async function sendConfirmationEmail(env, { to, type, id, data = {}, ip = "–", lang = "de", submittedAt }) {
  if (!env.RESEND_API_KEY || !to) return;

  const sc = siteConfig(env);
  const de = lang !== "en";
  const siteUrl = sc.siteUrl || "https://altbieratlas.de";
  const typeLabels = {
    de: { price: "Preismeldung", brewery: "Brauerei-Eintrag", style: "Sorten-Ergänzung", correction: "Korrektur", event: "Event-Meldung", offer: "Aktion" },
    en: { price: "Price Report", brewery: "Brewery Entry", style: "Beer Style", correction: "Correction", event: "Event", offer: "Special offer" },
  };
  const label = (de ? typeLabels.de : typeLabels.en)[type] || type;
  const ts = submittedAt || new Date().toISOString();
  let dateStr = ts;
  try {
    dateStr = new Date(ts).toLocaleString(de ? "de-DE" : "en-GB", {
      timeZone: "Europe/Berlin", dateStyle: "long", timeStyle: "short",
    });
  } catch {}

  const anonIp = String(ip).replace(/\.(\d+)$/, ".xxx").replace(/:[\da-f]+$/i, ":xxxx");

  const rows = _emailDataRows(type, data, de);
  const tableText = rows.map(([k, v]) => `  ${k}: ${v}`).join("\n");
  const tableHtml = rows.map(([k, v]) =>
    `<tr style="border-bottom:1px solid #efe8e0">` +
    `<td style="padding:9px 20px 9px 0;font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:#b57a3a;white-space:nowrap;font-family:'Courier New',monospace;vertical-align:top">${_esc(k)}</td>` +
    `<td style="padding:9px 0;font-size:14px;color:#333;vertical-align:top">${_esc(String(v))}</td></tr>`
  ).join("");

  const subject = de ? `Altbieratlas: Beitrag eingegangen` : `Altbieratlas: Contribution received`;
  const labelRcvd = de ? "Eingegangen" : "Received";
  const noReply   = de ? "Diese Adresse wird nicht überwacht." : "This mailbox is not monitored.";

  const text = [
    de ? `Altbieratlas: ${label} eingegangen` : `Altbieratlas: ${label} received`,
    "",
    de ? "Vielen Dank! Dein Beitrag wird geprüft und nach der Freigabe auf dem Atlas veröffentlicht." : "Thank you! Your contribution is under review and will be published once approved.",
    "",
    tableText,
    "",
    de ? `Wir melden uns nur bei Rückfragen.\nDas Altbieratlas-Team\n${siteUrl}` : `We will only reach out if we have questions.\nThe Altbieratlas Team\n${siteUrl}`,
    "",
    `${labelRcvd}: ${dateStr}`,
    `IP: ${anonIp}`,
    noReply,
  ].join("\n");

  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="format-detection" content="telephone=no,date=no,address=no,email=no,url=no"></head>
<body style="margin:0;padding:0;background:#f9f5f0;font-family:system-ui,-apple-system,sans-serif;color:#222">
<table width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
<table width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%">

  <tr><td style="background:#fff;border:1px solid #e4d8cc;border-bottom:none;border-radius:8px 8px 0 0;padding:18px 28px">
    <a href="${siteUrl}" style="text-decoration:none;display:inline-block">
    <table cellpadding="0" cellspacing="0"><tr>
      <td style="background:#b57a3a;color:#fff;font-family:Georgia,'Times New Roman',serif;font-size:13px;font-weight:700;width:28px;height:28px;text-align:center;border-radius:3px;line-height:28px">A</td>
      <td style="padding-left:10px;font-family:Georgia,'Times New Roman',serif;font-size:18px;color:#1a1410;font-weight:600;vertical-align:middle">Altbieratlas</td>
    </tr></table>
    </a>
  </td></tr>

  <tr><td style="background:#b57a3a;height:3px;border-left:1px solid #e4d8cc;border-right:1px solid #e4d8cc"></td></tr>

  <tr><td style="background:#fff;border:1px solid #e4d8cc;border-top:none;border-radius:0 0 8px 8px;padding:28px 28px 24px">
    <p style="margin:0 0 4px;font-size:11px;letter-spacing:.1em;text-transform:uppercase;color:#b57a3a;font-family:'Courier New',monospace">${_esc(label)}</p>
    <h2 style="margin:0 0 20px;font-family:Georgia,'Times New Roman',serif;font-size:22px;font-weight:500;color:#1a1410;line-height:1.2">${de ? "Beitrag eingegangen" : "Contribution received"}</h2>
    <p style="margin:0 0 20px;font-size:14px;color:#555;line-height:1.65">${de ? "Vielen Dank! Dein Beitrag wird geprüft und nach der Freigabe auf dem Atlas veröffentlicht." : "Thank you! Your contribution is under review and will be published once approved."}</p>
    <table width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #e4d8cc;margin-bottom:20px">${tableHtml}</table>
    <p style="margin:0 0 24px;font-size:13px;color:#888;line-height:1.6">${de ? "Wir melden uns nur bei Rückfragen." : "We will only reach out if we have questions."}</p>
    <table width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #e4d8cc"><tr><td style="padding-top:16px">
      <a href="${siteUrl}" style="font-size:12px;color:#b57a3a;text-decoration:none">${siteUrl}</a>
      <table cellpadding="0" cellspacing="0" style="margin-top:10px">
        <tr><td style="padding:2px 20px 2px 0;font-size:11px;color:#bbb;white-space:nowrap">${_esc(labelRcvd)}</td><td style="padding:2px 0;font-size:11px;color:#888">${_esc(dateStr)}</td></tr>
        <tr><td style="padding:2px 20px 2px 0;font-size:11px;color:#bbb">IP</td><td style="padding:2px 0;font-size:11px;color:#888;font-family:'Courier New',monospace">${_esc(anonIp)}</td></tr>
      </table>
      <p style="margin:10px 0 0;font-size:11px;color:#bbb">${_esc(noReply)}</p>
    </td></tr></table>
  </td></tr>

</table>
</td></tr></table>
</body></html>`;

  try {
    await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { "Authorization": `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: sc.resendFrom || "Altbieratlas <noreply@altbieratlas.de>",
        to, subject, text, html,
      }),
    });
  } catch {}
}

function _esc(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function _emailDataRows(type, data, de) {
  const f = (k, v) => (v != null && v !== "" && v !== null) ? [[k, v]] : [];
  if (type === "price") return [
    ...f(de ? "Brauerei" : "Brewery", data._breweryName || data.breweryId),
    ...f(de ? "Preis" : "Price", data.price != null ? formatEuro(data.price, de ? "de" : "en") : null),
    ...f(de ? "Größe" : "Size", data.size),
    ...f(de ? "Sorte" : "Beer", data._styleName || data.styleId),
    ...f(de ? "Datum" : "Date", data.date),
    // Vergleich mit der letzten Meldung nur für den Admin (deutsch), siehe markPriceReport()
    ...f(de ? "Bisher" : "Previously", data._prevPrice != null
      ? `${formatEuro(data._prevPrice, de ? "de" : "en")} (${data._prevDate})${data._confirms ? (de ? ", bestätigt" : ", confirmed") : ""}` : null),
    ...f(de ? "Hinweis" : "Notes", data.notes),
  ];
  if (type === "brewery") {
    const brewTypeMap = {
      brewery:        { de: "Brauerei",          en: "Brewery" },
      brewpub:        { de: "Hausbrauerei",      en: "Brewpub" },
      taproom:        { de: "Brauereiausschank", en: "Taproom" },
      pub:            { de: "Kneipe",            en: "Pub" },
      restaurant:     { de: "Restaurant",        en: "Restaurant" },
      kiosk:          { de: "Kiosk",             en: "Kiosk" },
      supermarket:    { de: "Supermarkt",        en: "Supermarket" },
      beverage_store: { de: "Getränkeshop",      en: "Beverage store" },
    };
    const brewTypeLabel = data.type
      ? (brewTypeMap[data.type]?.[de ? "de" : "en"] || data.type.charAt(0).toUpperCase() + data.type.slice(1))
      : null;
    return [
      ...f("Name", data.name),
      ...f(de ? "Stadt" : "City", data.city),
      ...f(de ? "Typ" : "Type", brewTypeLabel),
      ...f(de ? "Adresse" : "Address", data.address),
      ...f("Website", data.website),
      ...f(de ? "Beschreibung" : "Description", data.description),
    ];
  }
  if (type === "event") return [
    ...f("Name", data.eventName),
    ...f(de ? "Datum" : "Date", data.eventDate),
    ...f(de ? "Ort" : "Location", data.eventLocation),
    ...f(de ? "Brauerei" : "Brewery", data._breweryName || data.breweryId),
    ...f(de ? "Beschreibung" : "Description", data.description),
  ];
  if (type === "offer") return [
    ...f(de ? "Ort" : "Venue", data._breweryName || data.breweryId),
    ...f(de ? "Aktion" : "Offer", data.offerTitle),
    ...f(de ? "Wochentage" : "Weekdays", Array.isArray(data.weekdays) ? data.weekdays.join(", ") : data.weekdays),
    ...f(de ? "Uhrzeit" : "Time", data.timeFrom ? `${data.timeFrom}–${data.timeTo || ""}` : null),
    ...f(de ? "Gültig bis" : "Valid until", data.validUntil),
    ...f(de ? "Beschreibung" : "Description", data.offerDescription),
  ];
  if (type === "style") return [
    ...f(de ? "Brauerei" : "Brewery", data._breweryName || data.breweryId),
    ...f(de ? "Sorte" : "Style", data.styleName),
    ...f("ABV", data.abv != null ? `${data.abv} %` : null),
    ...f("IBU", data.ibu),
    ...f(de ? "Beschreibung" : "Tasting", data.tasting),
  ];
  if (type === "correction") {
    const corrTargetMap = {
      address:     { de: "Adresse / Koordinaten", en: "Address / coordinates" },
      website:     { de: "Website",               en: "Website" },
      description: { de: "Beschreibung",          en: "Description" },
      price:       { de: "Preis",                 en: "Price" },
      style:       { de: "Sorte / Stil-Info",     en: "Style / style info" },
      other:       { de: "Sonstiges",             en: "Other" },
    };
    const targetLabel = corrTargetMap[data.target]?.[de ? "de" : "en"] || data.target;
    return [
      ...f(de ? "Brauerei" : "Brewery", data._breweryName || data.breweryId),
      ...f(de ? "Feld" : "Target", targetLabel),
      ...f(de ? "Korrektur" : "Correction", data.correction),
    ];
  }
  return Object.entries(data).filter(([k, v]) => v != null && v !== "" && !k.startsWith("_")).map(([k, v]) => [k, v]);
}

// ---- Passwort-Reset-E-Mail via Resend API ----
export async function sendPasswordResetEmail(env, { to, resetUrl }) {
  if (!env.RESEND_API_KEY || !to) return;
  const sc = siteConfig(env);
  const siteUrl = sc.siteUrl || "https://altbieratlas.de";

  const subject = "Altbieratlas: Passwort zurücksetzen";
  const text = [
    "Passwort zurücksetzen",
    "",
    "Jemand hat eine Passwort-Rücksetzung für deinen Altbieratlas-Account angefordert.",
    "Klicke auf den folgenden Link, um ein neues Passwort zu setzen (gültig für 1 Stunde):",
    "",
    resetUrl,
    "",
    "Falls du diese Anfrage nicht gestellt hast, kannst du diese E-Mail ignorieren.",
    "Dein Passwort bleibt unverändert.",
    "",
    `Das Altbieratlas-Team\n${siteUrl}`,
  ].join("\n");

  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="format-detection" content="telephone=no,date=no,address=no,email=no,url=no"></head>
<body style="margin:0;padding:0;background:#f9f5f0;font-family:system-ui,-apple-system,sans-serif;color:#222">
<table width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
<table width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%">

  <tr><td style="background:#fff;border:1px solid #e4d8cc;border-bottom:none;border-radius:8px 8px 0 0;padding:18px 28px">
    <a href="${siteUrl}" style="text-decoration:none;display:inline-block">
    <table cellpadding="0" cellspacing="0"><tr>
      <td style="background:#b57a3a;color:#fff;font-family:Georgia,'Times New Roman',serif;font-size:13px;font-weight:700;width:28px;height:28px;text-align:center;border-radius:3px;line-height:28px">A</td>
      <td style="padding-left:10px;font-family:Georgia,'Times New Roman',serif;font-size:18px;color:#1a1410;font-weight:600;vertical-align:middle">Altbieratlas</td>
    </tr></table>
    </a>
  </td></tr>

  <tr><td style="background:#b57a3a;height:3px;border-left:1px solid #e4d8cc;border-right:1px solid #e4d8cc"></td></tr>

  <tr><td style="background:#fff;border:1px solid #e4d8cc;border-top:none;border-radius:0 0 8px 8px;padding:28px 28px 24px">
    <p style="margin:0 0 4px;font-size:11px;letter-spacing:.1em;text-transform:uppercase;color:#b57a3a;font-family:'Courier New',monospace">Account</p>
    <h2 style="margin:0 0 20px;font-family:Georgia,'Times New Roman',serif;font-size:22px;font-weight:500;color:#1a1410;line-height:1.2">Passwort zurücksetzen</h2>
    <p style="margin:0 0 20px;font-size:14px;color:#555;line-height:1.65">Jemand hat eine Passwort-Rücksetzung für deinen Altbieratlas-Account angefordert. Klicke auf den Button, um ein neues Passwort zu setzen. Der Link ist <strong>1 Stunde</strong> gültig.</p>
    <table cellpadding="0" cellspacing="0" style="margin-bottom:24px"><tr>
      <td style="background:#b57a3a;border-radius:6px">
        <a href="${_esc(resetUrl)}" style="display:inline-block;padding:12px 24px;color:#fff;font-size:14px;font-weight:500;text-decoration:none;font-family:system-ui,sans-serif">Neues Passwort setzen</a>
      </td>
    </tr></table>
    <p style="margin:0 0 8px;font-size:12px;color:#aaa;line-height:1.5">Falls der Button nicht funktioniert, kopiere diesen Link in deinen Browser:</p>
    <p style="margin:0 0 20px;font-size:11px;color:#b57a3a;word-break:break-all;font-family:'Courier New',monospace">${_esc(resetUrl)}</p>
    <table width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #e4d8cc"><tr><td style="padding-top:16px">
      <p style="margin:0;font-size:12px;color:#bbb">Falls du diese Anfrage nicht gestellt hast, kannst du diese E-Mail ignorieren. Dein Passwort bleibt unverändert.</p>
    </td></tr></table>
  </td></tr>

</table>
</td></tr></table>
</body></html>`;

  try {
    await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { "Authorization": `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: sc.resendFrom || "Altbieratlas <noreply@altbieratlas.de>",
        to, subject, text, html,
      }),
    });
  } catch {}
}

// ---- Admin-Digest via Resend API ----
// Wird vom stündlichen scheduled()-Handler aufgerufen, sobald digestSchedule()
// für die aktuelle Berliner Stunde einen Lauf meldet.
// Benötigt env.RESEND_API_KEY (Secret) + env.ADMIN_EMAIL (Secret).
//
// Inhalt: nur Einreichungen, die noch offen sind (status = 'pending') und
// nicht aus einer Admin-Sitzung stammen (payload._admin). Was der Admin schon
// freigegeben oder abgelehnt hat, taucht nicht mehr auf; ohne offene neue
// Einreichung geht keine Mail raus.
//
// Kein Overlap, keine Lücke: Der Digest merkt sich in site_settings
// (DIGEST_KEY) das Ende des zuletzt verschickten Fensters und listet nur
// Einreichungen danach. Das neue Fensterende liegt eine Minute in der
// Vergangenheit, damit kein Beitrag aus derselben Sekunde verloren geht.
// Schlägt der Versand fehl, bleibt der Stand stehen → nächster Digest holt nach.
// Zeitvergleiche laufen in SQLite, weil created_at im datetime()-Format
// ("YYYY-MM-DD HH:MM:SS") liegt und nicht mit ISO-Strings vergleichbar ist.
//
// Erinnerung: Im Erinnerungslauf (Standard: montags 10 Uhr) listet die Mail
// zusätzlich alle Einreichungen, die schon in einem früheren Digest standen
// und immer noch offen sind. So geht nichts verloren, ohne zweimal täglich
// dieselben Altlasten zu schicken.
//
// Steuerung über SITE_CONFIG (alle optional; jeder Wert darf eine Zahl oder
// ein Array sein, null oder [] schaltet den jeweiligen Lauf ab):
//   digestWeekdays:        Wochentage des Digests (0 = So … 6 = Sa),
//                          Standard alle Tage.
//   digestHours:           Berliner Stunden des Digests, Standard [10, 22].
//   digestReminderWeekday: Wochentage der Erinnerung, Standard 1 (Montag).
//   digestReminderHour:    Berliner Stunden der Erinnerung, Standard 10.
const DIGEST_KEY = "digest_last_until";
const DIGEST_REMINDER_LIMIT = 50;

// Stunde (0–23) in Europe/Berlin — für die Cron-Prüfung im Worker (Cron läuft in UTC)
export function berlinHour(date = new Date()) {
  return Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Berlin", hour: "numeric", hourCycle: "h23" }).format(date));
}

// Wochentag (0 = So … 6 = Sa) in Europe/Berlin
export function berlinWeekday(date = new Date()) {
  const wd = new Intl.DateTimeFormat("en-US", { timeZone: "Europe/Berlin", weekday: "short" }).format(date);
  return ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(wd);
}

// SITE_CONFIG-Wert als Zahlenliste: fehlt er → Standard, null/false → leer
function numList(v, def) {
  if (v === undefined) return def;
  if (v === null || v === false) return [];
  return (Array.isArray(v) ? v : [v]).map(Number).filter(Number.isInteger);
}

// Was soll im Lauf zu diesem Zeitpunkt passieren? → { digest, reminder }
export function digestSchedule(env, date = new Date()) {
  const sc = siteConfig(env);
  const h = berlinHour(date), wd = berlinWeekday(date);
  const due = (days, hours) => days.includes(wd) && hours.includes(h);
  return {
    digest: due(numList(sc.digestWeekdays, [0, 1, 2, 3, 4, 5, 6]), numList(sc.digestHours, [10, 22])),
    reminder: due(numList(sc.digestReminderWeekday, [1]), numList(sc.digestReminderHour, [10])),
  };
}

// test = Versand aus dem Admin-Panel („Jetzt senden“): listet alle offenen
// Einreichungen, schickt auch ohne welche und lässt den Wasserstand unverändert,
// damit der nächste reguläre Digest nichts verliert. Rückgabe { ok, sent, reason }.
export async function sendAdminDigest(env, { reminder = false, test = false } = {}) {
  if (!env.RESEND_API_KEY || !env.ADMIN_EMAIL) return { ok: false, reason: "not-configured" };

  const sc = siteConfig(env);
  const siteUrl = sc.siteUrl || "https://altbieratlas.de";
  const cols = "id, type, payload, submitter_email, submitter_name, created_at";
  const open = "status = 'pending' AND json_extract(payload, '$._admin') IS NULL";
  let rows, older = [], olderTotal = 0, from, until;
  try {
    const win = await env.DB.prepare(
      `SELECT COALESCE((SELECT value FROM site_settings WHERE key = ?), datetime('now', '-12 hours')) AS since,
              datetime('now', '-1 minute') AS until`
    ).bind(DIGEST_KEY).first();
    from = win.since; until = win.until;
    ({ results: rows } = test
      ? await env.DB.prepare(
        `SELECT ${cols} FROM contributions WHERE ${open} ORDER BY created_at DESC LIMIT ${DIGEST_REMINDER_LIMIT}`
      ).all()
      : await env.DB.prepare(
        `SELECT ${cols} FROM contributions WHERE ${open} AND created_at > ? AND created_at <= ? ORDER BY created_at DESC`
      ).bind(from, until).all());
    if (reminder && !test) {
      const [list, count] = await Promise.all([
        env.DB.prepare(
          `SELECT ${cols} FROM contributions WHERE ${open} AND created_at <= ? ORDER BY created_at DESC LIMIT ${DIGEST_REMINDER_LIMIT}`
        ).bind(from).all(),
        env.DB.prepare(`SELECT COUNT(*) AS n FROM contributions WHERE ${open} AND created_at <= ?`).bind(from).first(),
      ]);
      older = list.results || [];
      olderTotal = count?.n || older.length;
    }
  } catch (e) {
    console.error("[digest] DB-Fehler:", e);
    return { ok: false, reason: "db-error" };
  }
  const markSent = () => test ? Promise.resolve() : env.DB.prepare(
    `INSERT INTO site_settings (key, value, updated_at) VALUES (?, ?, datetime('now'))
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
  ).bind(DIGEST_KEY, until).run().catch((e) => console.error("[digest] Stand nicht gespeichert:", e));
  rows = rows || [];
  if (!rows.length && !older.length && !test) { await markSent(); return { ok: true, sent: false }; }

  const fmtBerlin = (sqlTs) => {
    try { return new Date(sqlTs.replace(" ", "T") + "Z").toLocaleString("de-DE", { timeZone: "Europe/Berlin", dateStyle: "short", timeStyle: "short" }); }
    catch { return sqlTs; }
  };
  const windowLabel = test ? "alle offenen (Testversand)" : `${fmtBerlin(from)} – ${fmtBerlin(until)}`;

  const typeLabels = {
    price: "Preismeldung", brewery: "Brauerei", style: "Sorte",
    correction: "Korrektur", event: "Event", offer: "Aktion",
  };
  const describe = (r) => {
    let data = {};
    try { data = JSON.parse(r.payload); } catch {}
    return {
      label: typeLabels[r.type] || r.type,
      summary: data.name || data.breweryId || data.eventName || "?",
      who: [r.submitter_name, r.submitter_email].filter(Boolean).join(" · ") || "anonym",
      ts: fmtBerlin(r.created_at),
    };
  };

  const thStyle = "padding:8px 14px 8px 0;font-size:10px;text-align:left;color:#bbb;text-transform:uppercase;letter-spacing:.08em;font-family:'Courier New',monospace;font-weight:400";
  const tableHtml = (list) => `<table width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #e4d8cc;margin-bottom:24px">
      <thead><tr style="border-bottom:1px solid #e4d8cc">
        <th style="${thStyle}">Typ</th>
        <th style="${thStyle}">Inhalt</th>
        <th style="${thStyle}">E-Mail</th>
        <th style="${thStyle.replace("8px 14px 8px 0", "8px 0")}">Zeit</th>
      </tr></thead>
      <tbody>${list.map((r) => {
        const d = describe(r);
        return `<tr style="border-bottom:1px solid #efe8e0">
      <td style="padding:9px 14px 9px 0;font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:#b57a3a;white-space:nowrap;font-family:'Courier New',monospace;vertical-align:top">${_esc(d.label)}</td>
      <td style="padding:9px 14px 9px 0;font-size:14px;color:#222;vertical-align:top">${_esc(d.summary)}</td>
      <td style="padding:9px 14px 9px 0;font-size:12px;color:#888;vertical-align:top">${_esc(d.who)}</td>
      <td style="padding:9px 0;font-size:12px;color:#888;white-space:nowrap;vertical-align:top">${d.ts}</td>
    </tr>`;
      }).join("")}</tbody>
    </table>`;
  const listText = (list) => list.map((r) => {
    const d = describe(r);
    return `  [${d.label}] ${d.summary} (${d.who}, ${d.ts})`;
  }).join("\n");

  const n = rows.length;
  const plural = (k) => `${k} ${k === 1 ? "Einreichung" : "Einreichungen"}`;
  const newHeading = `${plural(n)} neu und offen`;
  const olderHeading = `${plural(olderTotal)} noch offen aus früheren Digests`;
  const moreOlder = olderTotal > older.length ? `… und ${olderTotal - older.length} weitere im Admin-Bereich.` : "";
  const subject = (test ? "[Test] " : "") + (n
    ? `Altbieratlas Digest: ${newHeading}${older.length ? `, ${olderTotal} weitere offen` : ""}`
    : test ? "Altbieratlas Digest: keine offenen Einreichungen" : `Altbieratlas Erinnerung: ${olderHeading}`);
  const adminUrl = siteUrl + "/admin.html";

  const text = [
    ...(test && !n ? ["Testversand: Es gibt keine offenen Einreichungen.", ""] : []),
    ...(n ? [`${newHeading} seit dem letzten Digest (${windowLabel}):`, "", listText(rows), ""] : []),
    ...(older.length ? [`Erinnerung: ${olderHeading}:`, "", listText(older), ...(moreOlder ? [moreOlder] : []), ""] : []),
    `Admin: ${adminUrl}`,
  ].join("\n");

  const h2Style = "margin:0 0 6px;font-family:Georgia,'Times New Roman',serif;font-size:22px;font-weight:500;color:#1a1410";
  const newHtml = n ? `<h2 style="${h2Style}">${newHeading}</h2>
    <p style="margin:0 0 22px;font-size:13px;color:#888">${test ? "" : "Seit dem letzten Digest: "}${_esc(windowLabel)}</p>
    ${tableHtml(rows)}` : test ? `<h2 style="${h2Style}">Keine offenen Einreichungen</h2>
    <p style="margin:0 0 22px;font-size:13px;color:#888">Testversand aus dem Admin-Panel.</p>` : "";
  const olderHtml = older.length ? `<h2 style="${h2Style}">${olderHeading}</h2>
    <p style="margin:0 0 22px;font-size:13px;color:#888">Wöchentliche Erinnerung an Einreichungen, die noch auf Freigabe warten.</p>
    ${tableHtml(older)}${moreOlder ? `<p style="margin:-12px 0 24px;font-size:13px;color:#888">${_esc(moreOlder)}</p>` : ""}` : "";

  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="format-detection" content="telephone=no,date=no,address=no,email=no,url=no"></head>
<body style="margin:0;padding:0;background:#f9f5f0;font-family:system-ui,-apple-system,sans-serif;color:#222">
<table width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
<table width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%">

  <tr><td style="background:#fff;border:1px solid #e4d8cc;border-bottom:none;border-radius:8px 8px 0 0;padding:18px 28px">
    <a href="${siteUrl}" style="text-decoration:none;display:inline-block">
    <table cellpadding="0" cellspacing="0"><tr>
      <td style="background:#b57a3a;color:#fff;font-family:Georgia,'Times New Roman',serif;font-size:13px;font-weight:700;width:28px;height:28px;text-align:center;border-radius:3px;line-height:28px">A</td>
      <td style="padding-left:10px;font-family:Georgia,'Times New Roman',serif;font-size:18px;color:#1a1410;font-weight:600;vertical-align:middle">Altbieratlas</td>
      <td style="padding-left:16px;font-size:11px;color:#b57a3a;font-family:'Courier New',monospace;text-transform:uppercase;letter-spacing:.1em;vertical-align:middle">Admin Digest</td>
    </tr></table>
    </a>
  </td></tr>

  <tr><td style="background:#b57a3a;height:3px;border-left:1px solid #e4d8cc;border-right:1px solid #e4d8cc"></td></tr>

  <tr><td style="background:#fff;border:1px solid #e4d8cc;border-top:none;border-radius:0 0 8px 8px;padding:28px 28px 24px">
    ${newHtml}
    ${olderHtml}
    <a href="${adminUrl}" style="display:inline-block;background:#b57a3a;color:#fff;padding:11px 22px;border-radius:6px;text-decoration:none;font-size:14px;font-weight:500">Admin-Bereich</a>
  </td></tr>

</table>
</td></tr></table>
</body></html>`;

  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { "Authorization": `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: sc.resendFrom || "Altbieratlas <noreply@altbieratlas.de>",
        to: env.ADMIN_EMAIL,
        subject, text, html,
      }),
    });
    if (!res.ok) {
      console.error("[digest] Resend-Status:", res.status, await res.text().catch(() => ""));
      return { ok: false, reason: `resend-${res.status}` };
    }
    await markSent();
    return { ok: true, sent: true, count: n + older.length };
  } catch (e) {
    console.error("[digest] Resend-Fehler:", e);
    return { ok: false, reason: "resend-error" };
  }
}

// ---- Kontaktformular (/kooperation) → ADMIN_EMAIL ----
// Antworten gehen per reply_to direkt an den Absender. Nichts wird gespeichert.
// Rückgabe { ok, reason }.
export const CONTACT_TOPICS = {
  press: "Presse", partner: "Kooperation / Partner", coupon: "Coupon / Aktion", other: "Sonstiges",
};
export async function sendContactEmail(env, { topic, name, email, organisation, message, lang }) {
  if (!env.RESEND_API_KEY || !env.ADMIN_EMAIL) return { ok: false, reason: "not-configured" };
  const sc = siteConfig(env);
  const topicLabel = CONTACT_TOPICS[topic] || topic;
  const rows = [["Thema", topicLabel], ["Name", name], ["E-Mail", email], ["Organisation", organisation || "–"], ["Sprache", lang]];
  const text = [...rows.map(([k, v]) => `${k}: ${v}`), "", message].join("\n");
  const html = `<!DOCTYPE html><html><body style="font-family:system-ui,sans-serif;color:#222">
<h2 style="font-family:Georgia,serif;font-weight:500">Kontaktanfrage: ${_esc(topicLabel)}</h2>
<table cellpadding="4">${rows.map(([k, v]) => `<tr><td style="color:#888">${_esc(k)}</td><td>${_esc(v)}</td></tr>`).join("")}</table>
<p style="white-space:pre-wrap;border-left:3px solid #b57a3a;padding-left:12px">${_esc(message)}</p>
</body></html>`;
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { "Authorization": `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: sc.resendFrom || "Altbieratlas <noreply@altbieratlas.de>",
        to: env.ADMIN_EMAIL,
        reply_to: email,
        subject: `Altbieratlas Kontakt (${topicLabel}): ${name}${organisation ? ` · ${organisation}` : ""}`,
        text, html,
      }),
    });
    if (!res.ok) {
      console.error("[contact] Resend-Status:", res.status);
      return { ok: false, reason: `resend-${res.status}` };
    }
    return { ok: true };
  } catch (e) {
    console.error("[contact] Resend-Fehler:", e);
    return { ok: false, reason: "resend-error" };
  }
}

// ---- Sofort-Benachrichtigung an den Admin bei jeder Einreichung ----
// Benötigt env.RESEND_API_KEY + env.ADMIN_EMAIL. Fire & forget, wirft nie.
export async function sendAdminNotification(env, { type, id, data = {}, email, submitterName }) {
  if (!env.RESEND_API_KEY || !env.ADMIN_EMAIL) return;
  const sc = siteConfig(env);
  const siteUrl = sc.siteUrl || "https://altbieratlas.de";
  const adminUrl = siteUrl + "/admin.html";
  const typeLabels = {
    price: "Preismeldung", brewery: "Brauerei", style: "Sorte",
    correction: "Korrektur", event: "Event", offer: "Aktion",
  };
  const label = typeLabels[type] || type;
  const summary = data.name || data._breweryName || data.breweryId || data.eventName || "";
  const rows = [..._emailDataRows(type, data, true), ["Von", submitterName || "–"], ["E-Mail", email || "anonym"], ["ID", id]];

  const subject = `Altbieratlas: neue ${label}${summary ? ` (${summary})` : ""}`;
  const text = [
    `Neue Einreichung: ${label}`, "",
    ...rows.map(([k, v]) => `  ${k}: ${v}`), "",
    `Prüfen: ${adminUrl}`,
  ].join("\n");
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"></head>
<body style="margin:0;padding:24px 16px;background:#f9f5f0;font-family:system-ui,-apple-system,sans-serif;color:#222">
<table width="600" cellpadding="0" cellspacing="0" align="center" style="max-width:600px;width:100%;background:#fff;border:1px solid #e4d8cc;border-top:3px solid #b57a3a;border-radius:8px">
  <tr><td style="padding:24px 28px">
    <div style="font-size:11px;color:#b57a3a;font-family:'Courier New',monospace;text-transform:uppercase;letter-spacing:.1em;margin-bottom:6px">Neue Einreichung</div>
    <h2 style="margin:0 0 18px;font-family:Georgia,'Times New Roman',serif;font-size:22px;font-weight:500;color:#1a1410">${_esc(label)}${summary ? `: ${_esc(summary)}` : ""}</h2>
    <table width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #e4d8cc;margin-bottom:22px">${rows.map(([k, v]) =>
      `<tr style="border-bottom:1px solid #efe8e0">` +
      `<td style="padding:8px 20px 8px 0;font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:#b57a3a;white-space:nowrap;font-family:'Courier New',monospace;vertical-align:top">${_esc(k)}</td>` +
      `<td style="padding:8px 0;font-size:14px;color:#333;vertical-align:top">${_esc(String(v))}</td></tr>`).join("")}</table>
    <a href="${adminUrl}" style="display:inline-block;background:#b57a3a;color:#fff;padding:11px 22px;border-radius:6px;text-decoration:none;font-size:14px;font-weight:500">Im Admin prüfen</a>
  </td></tr>
</table>
</body></html>`;

  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { "Authorization": `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: sc.resendFrom || "Altbieratlas <noreply@altbieratlas.de>",
        to: env.ADMIN_EMAIL,
        subject, text, html,
      }),
    });
    if (!res.ok) console.error("[notify] Resend-Status:", res.status);
  } catch (e) {
    console.error("[notify] Resend-Fehler:", e);
  }
}

// ---- Brewery-Assembler (wandelt DB-Zeile in API-Shape) ----
// No legacy type mapping needed — types are now canonical IDs (brewpub, brewery, pub, etc.)
const LEGACY_TYPE = {};

// Hervorhebung aktiv? Stufe > 0 und highlighted_until (letzter Tag) nicht vorbei
export function isHighlighted(r) {
  if (!((r?.highlighted || 0) > 0)) return false;
  return !r.highlighted_until || r.highlighted_until >= new Date().toISOString().slice(0, 10);
}

function parseJsonOrNull(v) {
  if (!v) return null;
  try { return JSON.parse(v); } catch { return null; }
}

export function brewRow(r, styles = []) {
  if (!r) return null;
  return {
    id: r.id,
    name: r.name,
    short: r.short_name,
    type: LEGACY_TYPE[r.type] || r.type,
    city: r.city,
    country: r.country,
    district: r.district || null,
    address: r.address,
    // Fertiger Maps-Link (Place ID → maps_url → Koordinaten), siehe mapsLink()
    mapsUrl: mapsLink(r),
    rawMapsUrl: r.maps_url || null, // gepflegtes Freitextfeld (Admin-Formular)
    googlePlaceId: r.google_place_id || null,
    untappdId: r.untappd_id ?? null,
    coords: [r.lat, r.lng],
    founded: r.founded,
    website: r.website,
    description: { de: r.description_de, en: r.description_en },
    styles,
    verified: !!r.verified,
    isHistorical: !!r.is_historical,
    // Hervorhebung (Sponsoring): aktiv, solange Stufe > 0 und Enddatum nicht vorbei
    highlighted: isHighlighted(r),
    highlightLevel: r.highlighted || 0,
    highlightedUntil: r.highlighted_until || null,
    // Selbst gepflegte Öffnungszeiten (Format siehe src/hours.js), null = unbekannt
    openingHours: parseJsonOrNull(r.opening_hours),
    openingHoursNote: r.opening_hours_note_de || r.opening_hours_note_en
      ? { de: r.opening_hours_note_de || null, en: r.opening_hours_note_en || null } : null,
    openingHoursChecked: r.opening_hours_checked || null,
    successorId: r.successor_id || null,
    status: r.status,
    photoKey: r.photo_key || null,
    photoUrl: r.photo_key ? `/photos/${r.photo_key}` : null,
    logoKey: r.logo_key || null,
    logoUrl: r.logo_key ? `/logos/orte/${r.logo_key}` : null,
  };
}
