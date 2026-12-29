# Altbieratlas · v0.21.0

Die interaktive Karte des Altbiers — betrieben als **Cloudflare Worker + D1**.

```
altbieratlas/
├── src/
│   ├── worker.js            # Router (API + ASSETS)
│   ├── routes.js            # Public- & Admin-API
│   ├── seo.js               # llms.txt, SSR für /, /ranglisten, /wissen, /sorten, ?lang=en, IndexNow
│   ├── cache.js             # Edge-Cache (Cache API) für öffentliche GET-Antworten
│   ├── d1meter.js           # Zählt D1-Abfragen/gelesene Zeilen pro Request ([d1]-Logzeile)
│   ├── googlePlaces.js      # Places API (New): Suche, Bewertungen, Koordinaten, Öffnungszeiten
│   ├── hours.js             # Öffnungszeiten: Format, Prüfung, Google-Umrechnung, JSON-LD
│   ├── offers.js            # Aktionen und Coupons: Prüfung und öffentliche Form
│   ├── posts.js             # Magazin: Text-Auszeichnung, API, SSR für /magazin und /magazin/<slug>
│   ├── shell.js             # Header/Footer im Server-HTML, Asset-Versionen (?v=), Cache-Dauer
│   ├── styles.js            # Sortenseiten (/sorten/<id>, /api/styles/:id)
│   ├── termine.js           # Terminseite (/termine)
│   └── utils.js             # PBKDF2, Turnstile, Rate-Limit, E-Mail
├── public/
│   ├── index.html           # Landing + Karte (Leaflet)
│   ├── ort.html             # Ort-Detail + Preisverlauf + Untappd + Google-Bewertung
│   ├── event.html           # Event-Detail
│   ├── ranglisten.html      # Preis-Ranglisten
│   ├── wissen.html          # Geschichte, Köbes-Kultur, Jahreslauf, Glossar
│   ├── sorten.html          # Alle Altbier-Sorten (ABV, IBU, Geschmack)
│   ├── sorte.html           # Vorlage einer Sorte (/sorten/<id>, SSR)
│   ├── termine.html         # Kommende, feste und vergangene Termine (/termine, SSR)
│   ├── rivalen.html         # Alt vs. Kölsch — Das Rheinderby
│   ├── stadt.html           # Stadt-Landingpage (SSR, Slugs kommen aus D1)
│   ├── staedte.html         # Übersicht aller Städte (/staedte, SSR-Liste)
│   ├── magazin.html         # Magazin-Übersicht (/magazin, SSR-Liste)
│   ├── artikel.html         # Vorlage der Magazin-Artikel (/magazin/<slug>, SSR)
│   ├── beitragen.html       # Beitrags-Formulare (6 Typen)
│   ├── kooperation.html     # Kooperation & Presse, Kontaktformular (/kooperation, /presse)
│   ├── impressum.html       # Impressum & Datenschutz
│   ├── admin.html           # Moderations-Dashboard
│   ├── 404.html             # Eigene Fehlerseite (Status 404, noindex)
│   ├── api-client.js        # Einheitliche API-Schnittstelle (live / mock)
│   ├── config.js            # Fallback-Konfiguration (Mock-Modus)
│   ├── i18n.js              # DE/EN
│   ├── shell.js             # Header / Footer / Cookie-Banner
│   ├── styles.css
│   ├── data.js              # Seed-Daten, nur im Mock-Modus nachgeladen
│   ├── fonts/               # Bitter und Public Sans (WOFF2, OFL), selbst ausgeliefert
│   ├── vendor/              # Leaflet, selbst ausgeliefert (Version im Ordnernamen)
│   ├── manifest.webmanifest # PWA-Manifest
│   ├── robots.txt
│   ├── _headers             # Charset für robots.txt (Worker setzt es zusätzlich selbst)
│   └── favicon.svg …
├── migrations/
│   ├── 0001_schema.sql      # Vollständiges Schema (idempotent, Neuinstallation)
│   └── 0002_seed.sql        # Alle Seed-Daten: Venue-Typen, Stile, Glossar, Brauereien, Preise, Events
├── scripts/
│   ├── backfill-place-ids.mjs # Google Place IDs nachtragen (Dry-Run / --apply)
│   ├── check-links.mjs      # tote interne Links auf der veröffentlichten Seite (npm run check:links)
│   ├── create-admin.mjs     # Admin-User anlegen
│   ├── db-setup.sh          # DB-Setup (Schema + Seed + Upgrade)
│   ├── deploy.sh            # CI-Deploy (D1-Credentials via Env-Vars ersetzen, danach IndexNow)
│   └── indexnow.sh          # IndexNow-Submit (Sitemap oder Einzel-URLs)
├── test/                    # npm test: node:test gegen den Worker-Code (D1 über node:sqlite)
├── wrangler.toml
├── BACKLOG.md           # offene Punkte (Admin-Lücken u. a.)
└── package.json
```

---

## 1 · Setup

Gedeployed wird über **Workers Builds** (Cloudflare-Dashboard → GitHub-Integration). Schema-Setup und Deploys laufen vollständig im CI — **lokal brauchst du weder Wrangler noch eine installierte CLI**. Einzige Ausnahme: der Admin-User (dazu unten zwei Wege).

### Voraussetzungen

- Cloudflare-Account mit verbundenem GitHub-Account
- Node.js ≥ 20 (nur für den Admin-User, falls ohne lokalen Wrangler)

### 1.1 Einmalig: D1 anlegen, Schema einspielen, Admin-User anlegen

#### Schritt 1 — D1-Datenbank anlegen

**Option A (Dashboard):** Workers & Pages → D1 → *Create database* → Name `altbieratlas` → die angezeigte `database_id` notieren.

**Option B (CLI):**
```bash
npx wrangler login
npx wrangler d1 create altbieratlas
#  → Ausgabe merken: database_id = "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
```

#### Schritt 2 — Schema und Seed-Daten einspielen

Am einfachsten **direkt beim ersten Deploy** über `deploy.sh --seed`:

```bash
bash scripts/deploy.sh --seed
```

Oder manuell mit lokalem Wrangler:

```bash
bash scripts/db-setup.sh [--remote]
```

| Datei | Inhalt |
|---|---|
| `0001_schema.sql` | Vollständiges Schema — alle Tabellen, Indizes, FK-Kaskaden. Idempotent. |
| `0002_seed.sql` | Alle Seed-Daten: Venue-Typen (9), Bierstile, Glossar, Brauereien, Preise, Events. Idempotent via `INSERT OR IGNORE`. |

> **Seed vs. Live-DB:** Der Seed wird nur bei Neuinstallationen eingespielt. Events pflegen die Mitwirkenden in der Live-D1 (Admin-Panel, `wrangler d1 execute --remote` oder Cloudflare-MCP); Seed und `data.js` enthalten nur zwei Beispiel-Events. Ungeprüfte Funde erhalten `status='pending'` und werden im Admin freigegeben. Bei Orten enthalten Seed und `data.js` nur einen schlanken Startbestand nennenswerter Brauereien; Kneipen, Gastronomie und Handel stehen nur in der Live-D1 und werden von den Mitwirkenden gepflegt. Maßgeblich ist immer die Live-D1; Seed und `data.js` müssen nicht synchron sein.

**Genau zwei Dateien — immer.** Neue Spalten, Brauereien, Stile etc. werden direkt in `0001` bzw. `0002` eingebaut, **nicht** als neue Datei `0003_…`. Für Upgrades bestehender Produktionsinstanzen: SQL direkt in der D1-Dashboard-Console ausführen.

> ⚠️ **Wichtig: FK-Kaskaden und Datenverlust**
>
> Das Schema setzt überall auf `ON DELETE CASCADE` / `ON DELETE SET NULL`. Das bedeutet:
> - **Brauerei löschen** → alle Preise, Stil-Zuordnungen (`brewery_styles`) und Events dieser Brauerei werden ebenfalls gelöscht.
> - **Stil löschen** → alle Zuordnungen in `brewery_styles` für diesen Stil werden gelöscht; Preise mit dieser Sorte bleiben, verlieren aber die Sorte (`prices.style_id` → `NULL`).
> - **Event löschen** → alle Event-Biere (`event_beers`) dieses Events werden gelöscht.
> - **Brauerei-ID umbenennen** → der Worker-Code aktualisiert per Batch alle FK-Referenzen (Preise, Stile, Events, Nachfolger, Hauptbrauerei einer Sorte). Die alte URL `/ort/<alte-id>` wird danach zur 404. Bei unbeabsichtigter Umbenennung (z. B. Tippfehler in der ID) können Daten verloren gehen, wenn das Rollback nicht rechtzeitig erfolgt. **Vor ID-Änderungen immer ein DB-Snapshot erstellen** (D1-Dashboard → *Export* oder `wrangler d1 export`).

**Alternative (D1-Dashboard-Console):** *Workers & Pages → D1 → altbieratlas → Console* — die SQL-Dateien nacheinander einfügen und ausführen.

#### Schritt 3 — Admin-User anlegen

**Option A — `INITIAL_ADMIN`-Secret (empfohlen, kein lokales Tool nötig):**

```bash
wrangler secret put INITIAL_ADMIN
# Eingabe als JSON (einzeilig):
# {"username":"admin","password":"sicheres-passwort","email":"deine@email.de"}
```

Der Worker legt den User automatisch beim ersten Request an, sofern noch keine Admin-User existieren. **Das Secret nach dem ersten Login im CF-Dashboard löschen.**

> `email` ist optional, aber notwendig für den Passwort-Reset per E-Mail.

**Option B — mit lokalem Wrangler:**
```bash
npm run admin:create -- admin <starkes-passwort> --email=deine@email.de --remote
```

**Option C — ohne Wrangler (nur Node.js + D1-Dashboard-Console):**

```bash
node -e "
const { webcrypto: c } = require('crypto');
const user = 'admin', pass = 'DEIN-PASSWORT-HIER', email = 'deine@email.de';
(async () => {
  const salt = c.getRandomValues(new Uint8Array(16));
  const key  = await c.subtle.importKey('raw', new TextEncoder().encode(pass), { name: 'PBKDF2' }, false, ['deriveBits']);
  const bits = await c.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' }, key, 256);
  const b64  = b => Buffer.from(b).toString('base64');
  const hash = 'pbkdf2\$100000\$' + b64(salt) + '\$' + b64(bits);
  console.log(\"INSERT INTO admin_users (username, password_hash, email) VALUES ('\" + user + \"', '\" + hash + \"', '\" + email + \"');\");
})();
"
```

> Passwort mindestens 10 Zeichen.

### 1.2 Workers-Build im Dashboard konfigurieren

Dashboard → **Workers & Pages → altbieratlas-de → Settings → Build**:

| Feld | Wert |
|---|---|
| Git repository | dein GitHub-Repo |
| Build command | `npm install` |
| **Deploy command** | `bash scripts/deploy.sh` |
| Root directory | `/` |
| Production branch | `main` |

Deploy-Flags:

```bash
bash scripts/deploy.sh          # Standard — jeder Push auf main (nur Worker)
bash scripts/deploy.sh --seed   # Ersteinrichtung: Schema + Seed + Deploy
```

Live geht nur der Production-Branch. Läuft das Script in einem Build eines
anderen Branches (Workers Builds setzt `WORKERS_CI_BRANCH`), erstellt es nur
eine [Worker Preview](https://developers.cloudflare.com/workers/previews/)
(`wrangler preview --name <branch>`), erreichbar unter
`https://<branch>.dev.altbieratlas.de`. Das schützt die Produktion, falls
„Builds for non-production branches“ aktiv ist und das Dashboard `deploy.sh`
auch als Preview command verwendet. Ein anderer Production-Branch als `main`
wird über die Build-Variable `PRODUCTION_BRANCH` gesetzt.

Domains stehen in `wrangler.toml` (`routes`, `workers_dev = false`,
`preview_urls = false`), damit ein Deploy die Dashboard-Einstellungen nicht
überschreibt: `altbieratlas.de` für Produktion, `dev.altbieratlas.de` nur für
Previews. Previews erben keine Produktions-Variablen und -Secrets (Block
`[previews]` in `wrangler.toml`, Secrets per `wrangler preview secret put`);
alle Preview-Antworten tragen `X-Robots-Tag: noindex, nofollow`. Einmalig im
Dashboard: *Settings → Builds → Set up Worker Previews* und als Preview command
`bash scripts/deploy.sh`.

### 1.3 Build-Variablen setzen

Unter *Settings → Build → Variables and secrets* (**Build-Sektion**):

| Name | Type | Wert |
|---|---|---|
| `database_id` | Secret | UUID aus `npx wrangler d1 create` |
| `database_name` | Secret | Name der D1-DB, z. B. `altbieratlas` |
| `preview_database_id`, `preview_database_name` | Secret | Optional: eigene D1 für Worker Previews. Fehlen sie, nutzen Previews die Produktions-D1 (Warnung im Build-Log). |
| `INDEXNOW_KEY` | Secret | Optional, derselbe Wert wie das gleichnamige Runtime-Secret. Dann meldet `deploy.sh` nach jedem Production-Deploy alle Sitemap-URLs an IndexNow ([1.5](#15-indexnow-aktivieren-optional-empfohlen)). Fehlt er, gibt das Build-Log nur eine Warnung aus. |

### 1.4 Worker-Runtime-Variablen setzen

Unter *Settings → Variables and Secrets* (**Runtime-Sektion**):

#### Sammel-Konfigurationsvariable: `SITE_CONFIG`

Als **JSON-String** in der Plaintext-Variable `SITE_CONFIG` hinterlegen. Eine vollständige, ausfüllbare Vorlage liegt im Repo unter [`site-config.example.json`](./site-config.example.json) — Werte anpassen, als **eine Zeile** ins Dashboard kopieren.

```json
{
  "contactEmail":      "deine@email.de",
  "priceSizes":        [0.2, 0.25, 0.4, 0.5],
  "highlightedSizes":  [0.25],
  "requireModeration": true,
  "siteUrl":           "https://altbieratlas.de",
  "resendFrom":        "Altbieratlas <noreply@altbieratlas.de>"
}
```

| Feld | Beschreibung |
|---|---|
| `highlightedSizes` | Größen, die in Ranglisten hervorgehoben werden und beim Laden vorausgewählt sind. Empfehlung: `[0.25]` |
| `currencyPosition` | Optional. Position des Euro-Zeichens: `"before"` („€ 2,90“), `"after"` („2,90 €“) oder je Sprache `{ "de": "after", "en": "before" }`. Standard: deutsch dahinter, englisch davor. Gilt für Seiten, Server-HTML, `llms.txt`, Mails und das OG-Bild; JSON-LD bleibt eine reine Zahl |
| `requireModeration` | `true` = alle Beiträge landen in der Queue. Standard: `true` |
| `siteUrl` | Öffentliche URL — wird in E-Mail-Links verwendet |
| `resendFrom` | Absenderadresse für Mails via Resend |
| `mapTileUrl` | Optional. Kachel-URL der Karte; `{apiKey}` wird durch `MAP_TILE_API_KEY` ersetzt. CARTO erwartet den Schlüssel als Parameter `key`. Nur nötig beim Wechsel des Kachel-Anbieters |
| `mapTileAttribution` | Optional. Attribution-Zeile zur obigen Kachel-URL |
| `digestWeekdays` | Optional. Wochentage des Admin-Digests (`0` = So … `6` = Sa), Zahl oder Array. Standard: alle Tage |
| `digestHours` | Optional. Berliner Stunden des Admin-Digests, Zahl oder Array. Standard: `[10, 22]`; `[]` schaltet ihn ab |
| `digestReminderWeekday` | Optional. Wochentage der Erinnerung an liegengebliebene Einreichungen, Zahl oder Array (z. B. `[1, 4]`). Standard: `1` (Montag); `null` schaltet sie ab |
| `digestReminderHour` | Optional. Berliner Stunden dieser Erinnerung, Zahl oder Array. Standard: `10` |

> `SITE_CONFIG` ist eine **Plaintext-Variable** und überlebt Deploys nur, weil `keep_vars = true` korrekt am **Top-Level** der `wrangler.toml` steht (steht es nach einer `[table]`-Überschrift, parst TOML es als deren Property und wrangler ignoriert es). Einzelwerte, die garantiert deploy-fest sein müssen, liegen daher als **Secret** (siehe unten) — Secrets werden von `wrangler deploy` nie gelöscht.

> **Impressum, Social-Links (Ko-fi, GitHub, Mastodon …) und Ankündigungs-Banner** werden **nicht** hier gesetzt, sondern direkt im Admin-Panel unter *Einstellungen* (gespeichert in D1 `site_settings`). Die Felder werden dort per Formular gepflegt und greifen sofort ohne Redeploy.

#### Secrets (Einzelwerte, deploy-fest)

Im Dashboard unter *Variables and Secrets* je als **Secret** anlegen. Turnstile-Site-Key und GA4-ID sind zwar öffentlich, werden hier aber als Secret gespeichert, damit sie Deploys sicher überleben (der Worker liest sie und gibt sie via `/api/config` ans Frontend).

| Name | Zweck |
|---|---|
| `TURNSTILE_SITE_KEY` | Öffentlicher Turnstile-Site-Key (aktiviert das Widget) |
| `TURNSTILE_SECRET_KEY` | Serverseitiger Turnstile-Key |
| `GA4_MEASUREMENT_ID` | GA4-Mess-ID (`G-XXXX…`); fehlt sie, kein Tracking |
| `UNTAPPD_CLIENT_ID` | Untappd-App-Client-ID |
| `UNTAPPD_CLIENT_SECRET` | Untappd-App-Secret |
| `RESEND_API_KEY` | [Resend](https://resend.com)-API-Key |
| `ADMIN_EMAIL` | Empfänger der Sofort-Benachrichtigung pro Einreichung und des Digests |
| `MAP_TILE_API_KEY` | API-Key der CARTO Basemaps ([dashboard.basemaps.carto.com](https://dashboard.basemaps.carto.com/)). Ohne Key nutzt die Karte schlüssellose OSM-Kacheln |
| `INDEXNOW_KEY` | Optional. [IndexNow](https://www.indexnow.org)-Schlüssel (8–128 Zeichen `a–z A–Z 0–9 -`). Der Worker liefert ihn unter `/<key>.txt` aus und meldet nach Admin-Änderungen die betroffenen Seiten an Bing, Yandex & Co. (Bing speist u. a. die ChatGPT-Suche). Ohne Key keine Meldung. Einrichtung: [1.5](#15-indexnow-aktivieren-optional-empfohlen) |
| `GOOGLE_PLACES_KEY` | Optional. API-Key der Google **Places API (New)**. Place-ID-Suche im Admin-Panel, wöchentlicher Bewertungsabruf und Backfill-Skript. In der Google Cloud Console unter *APIs & Services → Credentials → API restrictions* auf **„Places API (New)"** beschränken. Ohne Key keine Suche und keine Bewertungen. Einrichtung: [1.6](#16-google-place-ids-und-bewertungen-optional) |
| `INITIAL_ADMIN` | Ersteinrichtung — nach erstem Login löschen |

---

### 1.5 IndexNow aktivieren (optional, empfohlen)

[IndexNow](https://www.indexnow.org) meldet geänderte Seiten direkt an die
teilnehmenden Suchmaschinen (Bing, Yandex, Seznam, Naver, Yep) — ein Request an
`api.indexnow.org` genügt, die Verteilung übernimmt der Dienst. Bing speist u. a.
die ChatGPT-Suche. Google nimmt an IndexNow **nicht** teil und bleibt bei
Sitemap und Search Console.

**Schritt 1 — Schlüssel erzeugen** (8–128 Zeichen aus `a–z A–Z 0–9 -`):

```bash
node -e "console.log(require('crypto').randomBytes(16).toString('hex'))"
# oder: openssl rand -hex 16
```

**Schritt 2 — Schlüssel als Secret setzen.** Dashboard → Workers → `altbieratlas-de`
→ *Settings → Variables and Secrets* → **Add → Secret**, Name `INDEXNOW_KEY`,
Wert der Schlüssel. Alternativ per CLI:

```bash
npx wrangler secret put INDEXNOW_KEY
```

Danach einmal deployen bzw. das automatische Deploy abwarten. Der Worker liefert
die Schlüsseldatei unter `/<key>.txt` aus (`SEO.serveIndexNowKey()`) und meldet
nach jeder erfolgreichen Admin-Änderung die betroffenen Orte, deren Stadtseiten
und Termine selbst (`SEO.pingIndexNow()`). Zusätzlich meldet ein stündlicher
Cron-Lauf (`SEO.sweepIndexNow()`) alles, was seit dem letzten Lauf neu ist,
also auch Orte, Preise und Termine, die direkt in der D1-Konsole eingetragen
wurden. Gibt es überhaupt eine Änderung, gehen in beiden Fällen auch alle
statischen Seiten der Sitemap mit (`/`, `/ranglisten`, `/wissen`, `/sorten`,
`/rivalen`, `/beitragen`, `/staedte`, `/kooperation`, Liste = `PAGE_DATES`),
weil sie Zahlen, Orte oder Termine aus D1 zeigen.
Ohne das Secret gibt es keine Meldung und kein Fehler, aber das Worker-Log
warnt einmal pro Isolate: `[indexnow] INDEXNOW_KEY fehlt: keine Meldungen`.

**Schritt 2b — Build-Variable für die Meldung nach dem Deploy.** Ein Deploy
ändert Seiten, ohne dass sich in D1 etwas tut, Ping und Cron melden ihn also
nicht. Dafür denselben Schlüssel zusätzlich unter *Settings → Build → Variables
and secrets* als `INDEXNOW_KEY` anlegen (siehe [1.3](#13-build-variablen-setzen)).
`scripts/deploy.sh` meldet dann nach jedem Production-Deploy (nicht bei
Branch-Builds) alle Sitemap-URLs über `scripts/indexnow.sh`, aber erst, wenn
die neue Version wirklich ausgeliefert wird: die Schlüsseldatei trägt im
Header `x-worker-version` die ID der laufenden Version (Bindung
`CF_VERSION_METADATA`), und das Script wartet bis zu drei Minuten, bis dort die
ID aus der `wrangler deploy`-Ausgabe steht. Fehlt die Build-Variable, ist die
Version nicht rechtzeitig live oder schlägt die Meldung fehl, steht eine
Warnung (`⚠ …`) im Build-Log, der Deploy gilt trotzdem als erfolgreich. Den
Schlüssel selbst gibt das Script nie aus.

**Schritt 3 — Schlüsseldatei prüfen.** Muss den Schlüssel im Klartext liefern,
sonst antwortet IndexNow mit `403`:

```bash
KEY=dein-indexnow-key
curl -i "https://altbieratlas.de/$KEY.txt"
# → 200, Body = $KEY, content-type: text/plain; charset=utf-8,
#   x-worker-version: <ID der laufenden Worker-Version>
```

**Schritt 4 — Erst-Anmeldung aller Seiten.** Einmal nach dem Aktivieren alle
Sitemap-URLs melden (das Script prüft die Schlüsseldatei, liest
`/sitemap.xml` und sendet in Blöcken à 1 000 URLs):

```bash
INDEXNOW_KEY=$KEY npm run seo:indexnow            # alles aus der Sitemap
INDEXNOW_KEY=$KEY npm run seo:indexnow -- --dry-run   # vorher nur ansehen
INDEXNOW_KEY=$KEY npm run seo:indexnow -- /ort/<slug> /ranglisten  # Einzel-URLs
```

#### curl direkt

Einzelne URL (GET, der einfachste Weg):

```bash
curl -i "https://api.indexnow.org/indexnow?url=https://altbieratlas.de/ranglisten&key=$KEY&keyLocation=https://altbieratlas.de/$KEY.txt"
```

Mehrere URLs (POST, bis 10 000 pro Request):

```bash
curl -i -X POST "https://api.indexnow.org/indexnow" \
  -H "Content-Type: application/json; charset=utf-8" \
  -d '{
    "host": "altbieratlas.de",
    "key": "'"$KEY"'",
    "keyLocation": "https://altbieratlas.de/'"$KEY"'.txt",
    "urlList": [
      "https://altbieratlas.de/",
      "https://altbieratlas.de/ranglisten",
      "https://altbieratlas.de/wissen",
      "https://altbieratlas.de/sorten",
      "https://altbieratlas.de/rivalen",
      "https://altbieratlas.de/beitragen"
    ]
  }'
```

Alle Sitemap-URLs in einem Durchgang, ohne das Script:

```bash
curl -s https://altbieratlas.de/sitemap.xml |
  grep -o '<loc>[^<]*</loc>' | sed -e 's/<[^>]*>//g' -e 's/&amp;/\&/g' |
  python3 -c 'import json,sys;u=[l.strip() for l in sys.stdin if l.strip()];print(json.dumps({"host":"altbieratlas.de","key":"'"$KEY"'","keyLocation":"https://altbieratlas.de/'"$KEY"'.txt","urlList":u}))' |
  curl -i -X POST "https://api.indexnow.org/indexnow" \
    -H "Content-Type: application/json; charset=utf-8" --data-binary @-
```

Statt `api.indexnow.org` lässt sich auch direkt an eine einzelne Engine melden
(`https://www.bing.com/indexnow?…`, `https://yandex.com/indexnow?…`) — nötig ist
das nicht, der gemeinsame Endpunkt verteilt an alle.

| Status | Bedeutung |
|---|---|
| `200` | angenommen |
| `202` | angenommen, Schlüssel wird noch geprüft (normal beim ersten Mal) |
| `400` | fehlerhaftes Format |
| `403` | Schlüssel ungültig — Schlüsseldatei unter `/<key>.txt` nicht erreichbar |
| `422` | URLs gehören nicht zum angegebenen `host`, oder Schlüssel passt nicht |
| `429` | zu viele Anfragen — später erneut |

> Nicht im Minutentakt dieselben URLs melden. Der automatische Ping des Workers
> deckt den Normalbetrieb ab; das Script ist für die Erst-Anmeldung und für
> Änderungen gedacht, die direkt in der D1-Console gemacht wurden (dort läuft
> kein Worker-Request, also auch kein Ping).

---

### 1.6 Google Place IDs und Bewertungen (optional)

Jeder aktuelle Ort kann eine Google Place ID haben (`breweries.google_place_id`).
Sie vereinheitlicht den Maps-Link und schaltet die Google-Bewertung auf der
Ortsseite, im Karten-Popup und in der Rangliste „Google-Bewertung" frei. Historische Orte (`is_historical = 1`) bekommen keine.

**Key anlegen:** In der Google Cloud Console die *Places API (New)* aktivieren,
einen API-Key erzeugen und ihn unter *API restrictions* **nur** für
„Places API (New)" freigeben. Dann als Worker-Secret hinterlegen:

```bash
npx wrangler secret put GOOGLE_PLACES_KEY
```

Für das Backfill-Skript zusätzlich lokal als Umgebungsvariable setzen
(`export GOOGLE_PLACES_KEY=…`). Der Key wird nie geloggt oder ausgegeben.

**Maps-Link** (`mapsLink()` in `src/googlePlaces.js`, im Frontend
`window.atlasMapsLink()`): mit Place ID das offizielle Maps-URLs-Format
`https://www.google.com/maps/search/?api=1&query=<Name, Adresse>&query_place_id=<id>`,
sonst die gepflegte `maps_url`, sonst die Koordinaten. `maps_url` bleibt als Fallback
erhalten. Genutzt in der API (`mapsUrl`), auf der Ortsseite und im JSON-LD (`hasMap`).

**Suche und Status** (gemeinsam für Admin-Panel und Skript): Textsuche
`"<Name>, <Adresse>"` mit `locationBias` (Kreis 100 m um die DB-Koordinaten).
Ein Treffer ist **sicher**, wenn er näher als 75 m liegt **und** die Hausnummer der
DB-Adresse in Googles Adresse vorkommt, sonst **prüfen**; ohne Treffer **kein Treffer**.

**Backfill** für alle Orte mit `is_historical = 0 AND google_place_id IS NULL`.
Am einfachsten im Admin-Panel: *Brauereien* → **„Place IDs nachtragen"**. Das läuft
im Worker mit dessen Secret, ein lokaler Key ist nicht nötig. Der Probelauf zeigt
id, Name (DB), Name (Google), Adresse (Google), Entfernung und Status; vorausgewählt
sind nur die sicheren Treffer, gespeichert wird erst nach Bestätigung. „Bericht
kopieren" legt die Tabelle tab-getrennt in die Zwischenablage. Das Panel arbeitet
in Portionen zu 20 Orten (Subrequest-Limit des Free-Plans: 50 je Aufruf).

Alternativ lokal mit dem Skript:

```bash
export GOOGLE_PLACES_KEY=…
# 1) Dry-Run (Standard): liest die Remote-D1 nur, zeigt die Tabelle
#    (id, Name DB, Name Google, Adresse Google, Entfernung, Status) und schreibt
#    place-ids-backfill.sql (UPDATEs nur für "sicher") + place-ids-backfill.json
npm run places:backfill -- --db=<d1-name>
# 2) SQL prüfen, dann anwenden
npm run places:backfill -- --db=<d1-name> --apply
```

Zwischen den Requests wartet das Skript 250 ms (`--delay=`), Fehler bei einem Ort
brechen den Lauf nicht ab. Die UPDATEs greifen nur, solange `google_place_id`
noch leer ist. Fälle mit „prüfen" / „kein Treffer" im Admin-Panel per
„Bei Google suchen" nacharbeiten.

**Bewertungen:** Ein zweiter Cron (`0 4-6 * * 1`, montags 4, 5 und 6 Uhr UTC) ruft
für die Orte mit Place ID `rating` und `userRatingCount` ab und upsertet sie in
`google_places_cache`, je Lauf höchstens 40 Orte, deren Eintrag fehlt oder älter
als 6 Tage ist (drei Läufe reichen für 120 Orte). Einträge älter als 30 Tage werden gelöscht. Laut
Google-Bedingungen darf nur die Place ID dauerhaft gespeichert werden, alles
andere höchstens 30 Tage. Manuell auslösen: Admin-Panel → *Brauereien* →
„Google-Bewertungen abrufen" (wiederholt den Endpunkt, bis alle Orte durch sind)
bzw. `POST /api/admin/google-ratings/refresh` (eine Portion je Aufruf, Antwort mit `remaining`).
Wird einem Ort eine Place ID zugeordnet (Bearbeiten-Dialog oder Vorschlag nach der
Freigabe eines Community-Orts), holt der Worker dessen Bewertung sofort, ohne auf den Cron zu warten.
Derselbe Abruf holt Googles Koordinaten (`location`, ohne Mehrkosten) in den Cache;
Einträge noch ohne Koordinaten gelten sofort als fällig.

**Pins prüfen:** Admin-Panel → *Brauereien* → **„Pins prüfen"** listet den Abstand
zwischen DB-Pin und Googles Koordinaten für alle Orte mit Place ID, größter zuerst;
ab 75 m (`PIN_CHECK_DISTANCE_M`) gilt ein Pin als auffällig. Liest nur den Cache, ruft
Google nicht auf. Je Zeile Links auf DB-Pin (OpenStreetMap) und Google sowie
„Bearbeiten"; teilen sich mehrere Orte eine Place ID, steht das dabei. Googles
Koordinaten werden nie in `breweries` übernommen (Google-Bedingungen), den Pin
korrigiert der Admin selbst.

Die Ortsseite zeigt z. B. „4,5 ★ (312 Bewertungen) bei Google" mit Link auf den
Maps-Link, ohne Review-Texte; fehlt der Cache-Eintrag oder ist er älter als
30 Tage, erscheint nichts.

---

## 2 · Features

### Karte & Suche
- Interaktive Leaflet-Karte aller Brauereien / Gastronomien / Shops
- **Kachel-Quelle konfigurierbar**: `MAP_TILE_API_KEY` wird in den `{apiKey}`-
  Platzhalter der Kachel-URL eingesetzt — CARTOs Raster-Basemaps erwarten ihn
  als Query-Parameter `key`. Ohne Key schaltet die Karte automatisch auf
  schlüssellose OSM-Standardkacheln um (per CSS abgedunkelt), statt CARTOs
  „API KEY REQUIRED"-Wasserzeichen anzuzeigen. Beide Karten (Startseite und
  Ortsdetail) laufen über `window.atlasTileLayer()` in `shell.js`; der Key wird
  nachgezogen, sobald `/api/config` geladen ist
- Kachel-Kontingent bei CARTO: 5 Mio. Requests pro Kalendermonat über alle Keys
  des Kontos. CARTO- und OSM-Attribution müssen sichtbar bleiben
  ([carto.com/attributions](https://carto.com/attributions/))
- Typ-spezifische Pin-Farben, Hover-Tooltips, Filter inkl. "Historisch"
- Historische Brauereien (`is_historical`) grau hervorgehoben; `highlighted`/`sponsored`-CSS für gesponserte Einträge
- Geocoder-Suche via Nominatim (serverseitig proxiert)
- **„In meiner Nähe"** — Browser-Geolocation schwenkt die Karte auf den Standort und zeigt den nächstgelegenen Ort (Haversine, ohne Backend)
- Popup-Preis wie auf der Ortsseite: jüngste 0,25-l-Meldung, sonst die kleinste gemeldete Größe
  (ohne Umrechnung, Größe steht dabei); darunter grau der Literpreis als reine Zusatzinfo
- Popup zeigt außerdem die Google-Bewertung (Sterne-Schnitt, Anzahl, „bei Google"),
  sofern ein höchstens 30 Tage alter Cache-Eintrag existiert
- Schnellübersicht „Günstigstes/Teuerstes Alt" vergleicht nur 0,25 l; ein Hinweis nennt,
  wie viele Orte bisher nur andere Größen gemeldet haben, und verlinkt `/ranglisten`

### Ort-Detail (`/ort/<slug>`)
- **Sprechende URLs**: `/ort/<slug>` statt `/ort?id=<slug>`.
  `/ort?id=…`, `/ort.html?id=…`, `/brauerei?id=…` und Trailing-Slash-Varianten
  leiten mit einem einzigen 301 auf die kanonische Form
- **Serverseitig gerendert**: H1, Beschreibung, Adresse, Sorten und eine
  Preistabelle (jüngste Meldung je Größe und Sorte) stehen im HTML, bevor JavaScript läuft.
  Crawler ohne JS-Rendering und Social-Previews sehen damit echten Inhalt statt „Lade…"
- JSON-LD `BarOrPub` (historische Orte: `Place`) mit Adresse, Geo, Gründungsjahr
  und `Menu`/`Offer`-Preisen, dazu `BreadcrumbList` mit Stadt-Zwischenstufe
- Preisbox: jüngste 0,25-l-Meldung, sonst die kleinste gemeldete Größe; der
  Preisverlauf (SVG-Chart) zeigt genau diese Größe und Sorte
- **„Stimmt der Preis noch?“**: Ist die angezeigte Meldung älter als 30 Tage
  (`PRICE_CHECK_DAYS`), lässt sie sich in der Preisbox mit einem Klick bestätigen oder durch
  einen neuen Preis ersetzen. Beides ist eine normale Preismeldung (`via: "check"`, Datum
  setzt der Server) und läuft durch die Freigabe. Gleiche offene Bestätigungen fasst der
  Server zusammen; sie stehen im Digest, lösen aber keine Sofort-Mail aus. Turnstile lädt
  erst beim Klick
- **Preise je Sorte** (`prices.style_id`, optional): Führt ein Ort mehrere Alts
  (z. B. Alt und Alkoholfrei), steht die Sorte an jeder Preismeldung. Eine Meldung
  ohne Sorte zählt für alle Sorten derselben Größe, eine neuere verdrängt sie
- Stile, Geschmacksnotizen (DE/EN)
- **Übernahmen** (`breweries.successor_id`): historische Orte zeigen „Heute bei: …“ mit Link,
  der übernehmende Ort listet seine übernommenen Marken
- **Untappd-Rating** (optional): Bewertung + Link, 24h in D1 gecacht; Treffer per Namenssuche oder fester `untappd_id` aus dem Admin
- **Google-Bewertung** (optional, `GOOGLE_PLACES_KEY`): „4,5 ★ (312 Bewertungen) bei Google"
  mit Link auf den Ort in Google Maps, aus dem höchstens 30 Tage alten Cache
- **Maps-Link** über die Google Place ID (sonst `maps_url`, sonst Koordinaten), siehe [1.6](#16-google-place-ids-und-bewertungen-optional)
- **Öffnungszeiten**: selbst gepflegt (`breweries.opening_hours`, Format in `src/hours.js`:
  je Wochentag Zeitfenster, fehlender Tag = unbekannt, leere Liste = Ruhetag, über
  Mitternacht erlaubt) mit Hinweis DE/EN und Prüfdatum; „Jetzt geöffnet · bis …“ in
  Europe/Berlin (`window.atlasHours` in `shell.js`). Ohne eigene Zeiten erscheinen Googles
  `regularOpeningHours` aus dem 30-Tage-Cache mit „laut Google“. Im SSR stehen die Zeiten
  im HTML; ins JSON-LD (`openingHoursSpecification`) kommen nur eigene
- **Aktionen und Coupons** (`offers`): z. B. „Mittwoch 2 für 1“ mit Wochentagen,
  Uhrzeit und Gültigkeit; laufende zuerst, abgelaufene fallen weg. Atlas-Coupons aus
  Kooperationen (optional mit Code) sind als „Partner-Aktion“ gekennzeichnet. Das
  Karten-Popup nennt die Aktion des Tages
- **Partner**: hervorgehobene Orte (`breweries.highlighted`, optional bis
  `highlighted_until`) tragen „Partner“ im Kopf, im Popup und auf der Stadtseite

### Stadt-Landingpages (SEO)
- Serverseitig gerenderte Seiten unter `/stadt/<slug>`
- **Slugs entstehen automatisch** aus den Städten der freigegebenen und geprüften Orte
  (`citySlug()` in `src/routes.js`, umlautfest: „ü“ → `ue`, „ß“ → `ss`,
  Leerzeichen → `-`). Keine Whitelist mehr zu pflegen —
  ein neuer Ort in einer neuen Stadt erzeugt Seite und Sitemap-Eintrag von selbst
- Listet aktive **und historische** Orte einer Stadt inkl. Ø-Preis (nur 0,25 l, damit
  vergleichbar) und Preis je Ort (jüngster Preis der kleinsten gemeldeten Größe, mit
  Größenangabe). Ungeprüfte Orte („In Prüfung“, `verified = 0`) erscheinen hier nicht,
  mit `CollectionPage`-, `BreadcrumbList`- und `ItemList`-JSON-LD
- Querverlinkung „Weitere Städte" auf jeder Stadtseite; zusätzlich verlinkt der
  Footer site-weit die bis zu fünf größten Städte mit mehr als einem aktiven Ort
  (Daten via `/api/config`), dahinter „Weitere →“ auf die Übersicht `/staedte`
- **Stadtteilseiten** unter `/stadt/<stadt>/<stadtteil>`: gleiche Vorlage, nur die Orte des
  Stadtteils, mit Straße je Ort und dem Durchschnittspreis im Vergleich zur ganzen Stadt.
  Eine Seite entsteht ab vier aktiven, geprüften Orten (`MIN_DISTRICT_PLACES`), darunter
  leitet die Adresse vorübergehend (302) auf die Stadt. Links auf der Stadtseite und im
  Brotkrumenpfad der Orte, dazu Sitemap, `llms.txt` und IndexNow
- **Stadtteile pflegen**: Admin → *Brauereien* → „Stadtteile“ schlägt sie aus den
  Koordinaten vor (Nominatim, Feld `suburb`, eine Anfrage pro Sekunde), gespeichert wird erst
  nach Bestätigung. Einzeln geht es im Bearbeiten-Dialog. Feld: `breweries.district`
- `/staedte`: Übersicht aller Städte (SSR-Liste, `ItemList`-JSON-LD); `/stadt` und
  `/stadt/` leiten per 301 dorthin

### Beitragen
Sechs Einreichungstypen mit Moderation:
- **Preismeldung** — Brauerei, Sorte (Auswahl aus den Sorten des Orts; bei genau einer vorbelegt, ohne hinterlegte Sorten ausgeblendet), Preis, Größe, Datum
- **Brauerei / Kneipe** — inkl. automatischem Geocoding via Nominatim
- **Sorte & Geschmacksnotizen** — Stil, ABV, IBU, Tasting
- **Korrektur** — Freitext-Hinweis
- **Event** — Name, Datum, optionale Brauerei-Zuordnung
- **Aktion** — Ort, Titel, Wochentage, Uhrzeit, gültig bis; nach Freigabe in `offers`
  (Coupons legt nur der Admin an)

Optional Name/Spitzname (`contributions.submitter_name`) und E-Mail. Ohne E-Mail fragt
das Formular einmal nach, weil dann weder Freischalt-Benachrichtigung noch Rückfragen
möglich sind. Das Turnstile-Token wird nie im Payload gespeichert (Server filtert
`cf-turnstile-response` & Co. zusätzlich heraus).

„Deine Beiträge“ merkt sich die letzten acht Einreichungen im Browser-Cookie `atlas_subs`
(mit Beitrags-ID) und holt den aktuellen Stand (in Prüfung, freigegeben, abgelehnt) über
`GET /api/contributions/status`. Der Endpunkt liefert nur ID, Status und Zeitpunkte,
nie Inhalt, Absender oder Admin-Notizen. Ist der aus einer Freigabe angelegte Datensatz
später gelöscht oder ausgeblendet worden (oder die Freigabe widerrufen), meldet er
`removed` bzw. `rejected`, und die Liste zeigt „Nicht mehr online“ bzw. „Abgelehnt“.

Alle Formulare mit Bot-Prüfung (Beitragen, Kontakt, Admin-Login) laufen über
`window.atlasTurnstile()` in `shell.js`: jedes Token wird genau einmal gesendet, bei
`timeout-or-duplicate` einmal automatisch mit frischem Token wiederholt. Serverseitig prüft
`checkTurnstile()` (`src/routes.js`) jedes Token bei Cloudflare und verlangt außerdem die
Action des Widgets (`contribute`, `contact`, `login`) und den eigenen Hostnamen der Anfrage;
ein Token von einer anderen Seite oder Domain (auch `localhost`) wird abgelehnt. Netzfehler
oder ein Timeout bei siteverify (10 s) gelten als fehlgeschlagen. Ist nur einer der beiden
Schlüssel gesetzt oder fehlen beide außerhalb von `localhost`, lehnt der Server mit
`turnstile-not-configured` ab, statt die Prüfung still abzuschalten.

Community-Beiträge dürfen kein HTML enthalten (ein `<` vor Buchstabe, `/`, `!` oder `?`
wird abgelehnt), die E-Mail muss wie eine Adresse aussehen, und Links (Website,
Event-Seite, Maps-Link) werden nur als `http(s)` angenommen; ohne Schema wird `https://`
ergänzt. Dieselbe Regel gilt für Admin-Eingaben und noch einmal bei der Ausgabe
(`safeHref()` im Worker, `window.atlasSafeHref()` im Browser).

### Moderations-Dashboard (`/admin`)
- **Übersicht** — Statistiken, neueste offene Beiträge und **fehlende Übersetzungen** (alle Orte, Sorten, Events, Event-Biere, Glossar-Einträge und Typen mit leerem DE- oder EN-Text; Orte öffnen direkt den Bearbeiten-Dialog)
- **Beiträge** — Approve / Reject mit optionaler Notiz; beim Freigeben eines neuen Orts sucht das Panel automatisch die Google Place ID und zeigt sie als Vorschlag (gespeichert wird nur per Klick). Beiträge zu einem bestehenden Ort (Preis, Sorte, Korrektur, Event) verlinken den Ort und springen per „Ort bearbeiten“ in dessen Dialog; Korrekturen werden danach als „Erledigt“ markiert, sie ändern selbst nichts. Freigegebene Beiträge lassen sich per „Freigabe widerrufen“ nachträglich ablehnen: Der Beitrag wird `rejected`, und was die Freigabe angelegt hat (`contributions.result_ref`), wird ausgeblendet (`status = 'rejected'`, nie gelöscht; nur eine vom Beitrag angelegte, sonst unbenutzte Sorte wird entfernt). In der Liste „Freigegeben“ zeigt „nicht mehr online“, dass der angelegte Datensatz inzwischen gelöscht oder ausgeblendet ist
- **Brauereien** — Alle Einträge bearbeiten (inkl. Google-Maps-URL und Google Place ID mit „Bei Google suchen": Treffer mit Adresse, Entfernung und Status, Übernahme erst nach Bestätigung), Place IDs per Probelauf für alle Orte nachtragen, Google-Bewertungen manuell abrufen, schiefe Pins per „Pins prüfen" finden, offene (`pending`) Einträge per „Freigeben" öffentlich schalten (setzt `status = approved` und `verified`; die Erstfreigabe schaltet auch die offenen Preise des Orts frei), verifizieren, löschen; neue Brauereien direkt anlegen; Nachfolger („Heute bei …“) und „Historisch“ im Bearbeiten-Dialog und schon beim Anlegen setzen (historisch entfernt die Place ID); Orte per „Auf der Karte hervorheben“ mit goldenem Pin zeigen (`breweries.highlighted`, für Sponsoring); Google-Bewertung einzelner Orte ausblenden (`google_rating_hidden`, z. B. bei vielen von Google entfernten Rezensionen; Maps-Link und Öffnungszeiten bleiben, der Ort fällt aus der Google-Rangliste); Untappd-Zuordnung korrigieren (`untappd_id`: leer = Namenssuche, 0 = ausblenden, sonst feste Untappd-ID; „Prüfen“ verwirft den Cache und zeigt den Treffer)
- **Events** — Alle Events einsehen, bearbeiten (inkl. ID-Umbenennung, Enddatum/Endzeit für mehrtägige Events), löschen; neue Events direkt anlegen; Biere pro Event anlegen, bearbeiten und löschen
- **Preise** — Alle Preise einsehen, offene (`pending`) per „Freigeben" öffentlich schalten, bearbeiten (inkl. Sorte), löschen; neue Preise direkt eintragen. Jede Preisänderung setzt `updated_at` des Orts, damit IndexNow-Sweep und Sitemap sie sehen
- **Stile** — Bierstile anlegen, bearbeiten (inkl. Ausschankorte per Mehrfachauswahl), löschen; beim Umbenennen behalten Preise ihre Sorte
- **Glossar** — Einträge anlegen, bearbeiten, löschen
- **Typen** — Venue-Typen (brewpub, brewery, taproom, gastronomie, pub, restaurant, kiosk, handel, supermarket, beverage_store) anlegen, bearbeiten, löschen; „Produzent“ (`is_producer`) setzen
- **Aktionen** — Aktionen und Atlas-Coupons anlegen, bearbeiten, freigeben, löschen
- **Einstellungen** — Impressum, Ankündigungs-Banner (DE/EN, aktivierbar), Social-Links (GitHub, LinkedIn, Instagram, Mastodon, Ko-fi, „Spendier mir ein Alt“ als beliebiger Spendenlink, Website)
- **System** — Rheinderby-Stand und Zurücksetzen (nur mit eingetipptem `ZURÜCKSETZEN`, Browser-Bestätigung und Server-Prüfung); Digest jetzt senden (Testversand aller offenen Einreichungen, ohne den Stand des regulären Digests zu verschieben); Admin-Benutzer anlegen und löschen (nie sich selbst, nie den letzten), eigenes Passwort ändern
- **Öffnungszeiten** im Bearbeiten-Dialog: je Tag z. B. „11-23“ oder „11:30–14, 17–1“, „zu“ = Ruhetag; geteilte Place IDs sind in Tabelle und Dialog markiert
- **Passwort-Reset per E-Mail** (DE/EN)
- **Zweisprachigkeit**: fehlt beim Speichern DE oder EN (Beschreibung, Geschmack, Titel, Definition, Typ-Name/-Überschrift), fragt das Panel nach
- Mobile-optimierte Tab-Navigation

### Ranglisten
- Günstigste Brauereien, neueste Preismeldungen, Meistgemeldet
- Reine Brauereien (Typ `brewery`) schenken nicht aus und fehlen in allen Vergleichen:
  Preis-Ranglisten, Meistgemeldet, Google-Bewertung, Preis gesucht und alle
  Durchschnittspreise (Startseite, Ranglisten, Stadtseiten, `/api/stats`). Regel an
  einer Stelle je Seite: `inComparisons()` (`src/utils.js`) und
  `window.atlasInComparisons()` (`shell.js`)
- **Google-Bewertung**: Orte nach Google-Sterneschnitt (Cache ≤ 30 Tage), nur ab
  25 Bewertungen (`GOOGLE_MIN_COUNT` in `ranglisten.html`), Gleichstand nach Anzahl
- **Drei-Jahres-Regel**: In Vergleichen, Durchschnitten und „günstigstes Alt“ zählen nur
  Meldungen der letzten drei Jahre (`isFreshPrice()` in `src/utils.js`,
  `window.atlasPriceIsFresh()` in `shell.js`). Ältere bleiben mit Datum auf der Ortsseite
- **Preis gesucht**: alle aktiven Orte ohne Preismeldung aus den letzten drei Jahren, nach Stadt sortiert, je
  mit Link „Preis melden" (`/beitragen?typ=preis&brauerei=<id>`); direkt erreichbar über
  `/ranglisten#gesucht`
- Jüngste Meldung je Ort **und Sorte**; Filter nach Sorte (nur Sorten mit Preismeldungen)
- Top 10 (0,25 l), Kennzahlen und Meta-Description werden serverseitig gerendert;
  JSON-LD mit `ItemList` und `Dataset` (Altbier-Preise, Lizenz CC BY-SA 4.0)

### Altbier-Wissen
- Geschichte, drei Köbes-Regeln für den ersten Besuch, Brauhaus-Glossar (aus D1)
- Jahreslauf: Weihnachtsbier, Alt auf dem Weihnachtsmarkt, Sticke, Latzenbier; darunter die nächsten
  Brauerei-Termine aus `/api/events` (nur Events mit Brauerei, max. 5)
- Glossar serverseitig gerendert, Meta-Description mit Zahl der Begriffe; JSON-LD `Article` + `DefinedTermSet`
- Querverweis auf `/sorten`

### Altbier-Sorten (`/sorten`)
- Alle Sorten aus D1 mit ABV, IBU, Geschmack und Link zur Hauptbrauerei
- Eine Sorte erscheint erst, wenn mindestens einer ihrer Orte (Primär-Ort oder
  Ausschankort) freigegeben ist; Sorten ohne Ort bleiben sichtbar (`STYLE_PUBLIC_SQL`
  in `src/utils.js`, gilt auch für `/api/styles` und `llms-full.txt`)
- Kurz eingeordnet: obergärig, Hausbrauerei, Alt aus dem Supermarkt
- Serverseitig gerendert, Meta-Description mit Zahl der Sorten; JSON-LD `CollectionPage` mit `ItemList`

### Sortenseiten (`/sorten/<id>`)
- Eine Seite je Sorte: Alkohol, Bittere (mit Vergleich zum Schnitt), Geschmack, alle Orte im
  Atlas mit jüngstem Preis, Ø 0,25 l, weitere Biere der Brauerei, ähnliche Sorten
- Ein Preis zählt für die Sorte, wenn sie an der Meldung steht oder der Ort nur diese eine führt
- Indexiert werden nur Seiten mit Substanz: mindestens ein Ort und dazu ein zweiter Ort, ein
  Preis oder ein Bitterwert. Alle anderen sind `noindex` und fehlen in Sitemap und `llms.txt`

### Termine (`/termine`)
- Kommende Termine, Archiv und die festen Tage im Jahr (Sticke, Latzenbier) mit dem aus der
  Regel berechneten nächsten Datum (`RECURRING` in `src/termine.js`)
- Kalender als Abo (`webcal://`), `.ics` und Atom-Feed; `/event` ohne ID leitet hierher

### Magazin (`/magazin`)
- Redaktionelle Artikel aus der Tabelle `posts` (nur Admin): saisonale Leitfäden,
  größere Veränderungen, Auswertungen der Preisdaten; Admin-Tab „Magazin“
- Öffentlich ab `published_at` mit Status `approved` (späteres Datum = eingeplant);
  `pending` ist ein Entwurf, den nur eine Admin-Sitzung unter seiner Adresse sieht
  (noindex, `no-store`, am Edge-Cache vorbei)
- Kein HTML im Text, sondern eine kleine Auszeichnung (Absätze, `##`, `-`, `**fett**`,
  `[Text](/pfad)` / `[Text](https://…)`), die `renderMarkup()` serverseitig escaped
- Links auf `/ort/<id>` und `/event?id=<id>` verknüpfen: Ort und Termin zeigen den
  Artikel unter „Im Magazin“, der Artikel listet sie unter „Im Artikel erwähnt“.
  Umbenannte Orts- und Event-IDs ziehen diese Links mit, ebenso umbenannte Artikel
  (`/magazin/<id>` in anderen Artikeln)
- Keine toten Links durch Freischalten: Ein Artikel lässt sich nur auf `approved` setzen,
  wenn jeder Link auf `/ort/…`, `/event?id=…` und `/magazin/…` zu seinem `published_at`
  öffentlich ist (Fehler `dead-links`, ein eingeplanter Artikel zählt ab seinem Datum).
  Umgekehrt scheitern Zurückziehen, späteres Datum und Löschen eines Artikels, auf den
  freigegebene Artikel verlinken (`linked-by-posts`). Entwürfe dürfen tote Links enthalten
- SSR mit JSON-LD `Article` bzw. `CollectionPage`, in Sitemap, `llms.txt` und IndexNow

### Das Rheinderby (`/rivalen`)
- Alt vs. Kölsch: Versus-Tabelle mit Brautechnik, IBU, Glas, EU-Schutz
- Hebt überraschende Gemeinsamkeiten hervor (beide obergärig, beide Köbes, beide 0,2 l)
- Prosa-Abschnitt zur Rivalität (Kölschkonvention 1986, g.g.A. für Kölsch, Altbier ohne Herkunftsschutz)
- Abstimmung „Team Alt vs. Team Kölsch" plus kleine Enthaltung für Pils-Trinker; eine Stimme pro IP und Tag, gespeichert nur als SHA-256-Hash über IP + Tag (`rival_votes`, zweiter Versuch am selben Tag → 429), Enthaltungen zählen nicht in die Alt/Kölsch-Prozente
- Vollständig DE/EN übersetzt

### Mehrsprachigkeit & UX
- DE / EN vollständig via `i18n.js`
- Dark Mode, PWA-Manifest, Cookie-Banner (DSGVO)
- Mock-Modus: ohne Backend läuft das UI auf Seed-Daten aus `data.js`

### SEO & Auffindbarkeit
- **Kanonische URLs**: `/ort/<slug>` und `/stadt/<slug>` (dazu `/stadt/<slug>/<stadtteil>`); alle Altformen leiten
  mit genau einem 301 weiter (keine Redirect-Ketten)
- **Navigation im HTML**: Header und Footer stehen schon im Server-HTML (`src/shell.js`),
  `renderShell()` macht sie danach bedienbar. Crawler ohne JavaScript finden damit alle
  Bereiche, und beim Laden springt nichts
- **Schriften und Leaflet vom eigenen Server**, keine Abrufe bei Google Fonts oder unpkg
- **Asset-Versionen**: Skripte und Styles heißen im HTML `…?v=<Worker-Version>` und dürfen
  ein Jahr im Browser liegen; nach einem Deploy ändert sich die Adresse von selbst
- **Schrägstrich am Ende** leitet per 301 auf die Adresse ohne, HSTS ist gesetzt
- **Server-Rendering** auf `/`, `/ranglisten`, `/wissen`, `/sorten`, `/sorten/<id>`, `/termine`, `/ort/<slug>`,
  `/stadt/<slug>`, `/magazin` und `/magazin/<slug>` — Inhalt steht im HTML, nicht erst nach dem JS-Rendering.
  Das zählt doppelt, weil die meisten KI-Crawler (GPTBot, ClaudeBot,
  PerplexityBot …) kein JavaScript ausführen
- **`/llms.txt` und `/llms-full.txt`** ([llmstxt.org](https://llmstxt.org)):
  dynamisch aus D1 erzeugt. `llms.txt` ist der verlinkte Überblick (Seiten,
  Städte, Kennzahlen), `llms-full.txt` enthält alle Orte mit Adresse, Sorten und
  jüngsten Preisen, dazu Sorten, Glossar und Termine als ein Markdown-Dokument
- **`robots.txt`**: Such- und KI-Crawler ausdrücklich zugelassen, inkl.
  `Content-Signal: search=yes, ai-input=yes, ai-train=yes`. `/api/` bleibt
  gesperrt, aber `/api/og/` und die Event-Feeds sind freigegeben — sonst können
  Google, WhatsApp & Co. die OG-Bilder nicht laden und Linkvorschauen bleiben leer.
  **Achtung:** Hat die Cloudflare-Zone „Block AI bots" oder die verwaltete
  robots.txt aktiviert, überschreibt das diese Datei (Dashboard → Security → Bots)
- **Sprachvarianten**: `?lang=en` liefert dasselbe HTML wie die deutsche Seite,
  übersetzt wird erst im Browser (`i18n.js`). Der Worker setzt deshalb
  `noindex, follow` (Meta-Tag und `X-Robots-Tag`), lässt Canonical und `og:url`
  auf der deutschen URL und entfernt hreflang-Links; auch die deutschen Seiten
  tragen keine hreflang-Alternates mehr. Erst mit serverseitig übersetztem
  Inhalt lohnt sich wieder ein hreflang-Paar
- **Strukturierte Daten**: `WebSite`/`Organization` (Start), `Brewery`,
  `BarOrPub`, `Restaurant` bzw. Laden-Typen je Ort, `Event` mit Adresse,
  `CollectionPage` je Stadt und auf `/sorten`, `Article` auf `/wissen` und `/rivalen`,
  `Dataset` der Preise, `BreadcrumbList` überall. `creator`/`author`/`publisher`
  stehen als vollständiger `Organization`-Knoten im Markup, nicht als bloße
  `@id`-Referenz — die zeigt außerhalb der Startseite ins Leere und wird in der
  Search Console als ungültiger Objekttyp gemeldet
- **Datenlizenz**: die Preismeldungen stehen unter
  [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) — genannt im
  `license`-Feld des `Dataset` und im Kopf von `llms.txt`/`llms-full.txt`
- **IndexNow** (optional, Secret `INDEXNOW_KEY`): geänderte Orte, Stadtseiten
  und Termine samt allen statischen Seiten werden nach jeder Admin-Änderung
  sofort (direkte D1-Einträge spätestens nach einer Stunde per Cron), nach
  jedem Production-Deploy die ganze Sitemap (Build-Variable `INDEXNOW_KEY`)
  an Bing, Yandex, Seznam,
  Naver und Yep gemeldet (Bing speist u. a. die ChatGPT-Suche; Google nimmt an
  IndexNow nicht teil). Die Schlüsseldatei liefert der Worker unter
  `/<key>.txt`. Für die Erst-Anmeldung und für Änderungen, die direkt in der
  D1-Console gemacht wurden, gibt es `npm run seo:indexnow`
  (→ [1.5 IndexNow aktivieren](#15-indexnow-aktivieren-optional-empfohlen))
- **Sitemap** ohne `/impressum` (die Seite ist `noindex`)
- **Eigene 404-Seite** mit Status 404 und `noindex, follow` statt der nackten
  Default-Antwort — auch für unbekannte Orts-Slugs (`/ort/<slug>`, `/ort/<slug>.html`,
  `/ort/a/b`), unbekannte Event-IDs (`/event?id=…`), unbekannte Sorten und unbekannte
  `*.html`. Keine leere Seiten-Shell mit 200 mehr, die Google als Soft 404 wertet.
  `/ort` ohne ID leitet auf `/` um
- **Roh-HTML mit Substanz**: Ortsseiten rendern neben Beschreibung, Sorten und
  aktuellen Preisen die Preis-Historie, Nachfolger/übernommene Marken, kommende
  Termine am Ort und „Altbier in der Nähe“ (nächste sechs Orte); Eventseiten
  rendern Termin, Ort, Beschreibung, Biere und weitere Termine serverseitig
- **`.ics`-Links** tragen `rel="nofollow"` (`/api/` ist per robots.txt gesperrt)
- **Leaflet** wird am Seitenende statt im `<head>` geladen; der Textinhalt
  rendert dadurch, bevor die 150 kB Karten-JS über das Netz sind

### Edge-Cache & D1-Lesekontingent
Das D1-Free-Limit (5 Mio. gelesene Zeilen pro Tag, **pro Account**) hängt allein
an der Zahl der Requests, nicht an der Datenmenge. Öffentliche GET-Antworten
liegen deshalb fertig gerendert im Cloudflare-Cache der jeweiligen Colo
(`src/cache.js`, TTL `EDGE_CACHE_TTL` = 10 min). Ein Treffer kostet keine
D1-Abfrage.
- **Gecacht:** SSR-Seiten (`/`, `/ranglisten`, `/wissen`, `/sorten`, `/sorten/*`, `/termine`, `/staedte`, `/ort/*`, `/stadt/*`, `/magazin`, `/magazin/*`,
  `/event`, `/impressum`), `/sitemap.xml`, `/llms*.txt` und die öffentlichen
  `/api/*`-GETs (config, stats, breweries, styles, prices, events inkl. ICS/Atom,
  venue-types, glossary, rivals/votes, OG-Bild). Cache-Key ist die volle URL
  inkl. `?lang=en` (die Sprachvariante wird vor dem Ablegen umgeschrieben);
  Tracking-Parameter (`utm_*`, `fbclid`, `gclid` …) fallen aus dem Key.
- **Nie gecacht:** `/api/admin/*`, Nicht-GET, `/api/geocode`, `/api/untappd/*`,
  Requests mit `atlas_session`-Cookie (eingeloggte Admins sehen immer den
  Live-Stand), Antworten mit `Set-Cookie`, Status ≠ 200 und Antworten, bei
  denen eine D1-Abfrage fehlschlug (statischer Fallback).
- **Invalidierung:** Jede Colo führt eine Cache-Generation, die selbst im Cache
  liegt und Teil jedes Keys ist. Eine erfolgreiche Admin-Mutation setzt sie neu
  → in der Colo des Admins ist die Änderung beim nächsten Reload sichtbar,
  andere Colos folgen spätestens nach 10 min. Eine neue Rivalen-Stimme löscht
  gezielt `/api/rivals/votes`.
- **Browser-Caching** bleibt wie vom jeweiligen Handler gesetzt; `/api/config`
  darf 60 s im Browser liegen. Antworten tragen `x-edge-cache: HIT|MISS`.
- **Messen:** Jeder Request, der D1 anfasst, schreibt `[d1] GET /pfad q=<Abfragen>
  rows=<gelesene Zeilen>` in die Worker-Logs (Observability → nach `[d1]`
  filtern). Cache-Treffer erzeugen keine Zeile.
- Die Cache API wirkt nur auf der eigenen Domain, nicht auf `*.workers.dev`.

> **Messung beachten:** GA4 startet erst, wenn im Cookie-Banner *„Alle
> akzeptieren"* gewählt wurde (`localStorage["atlas-consent"] === "all"`).
> Besucher, die „Nur notwendige" wählen oder den Banner ignorieren, tauchen in
> GA4 nie auf — ebenso wenig Safari-Nutzer, deren `localStorage` nach sieben
> Tagen gelöscht wird. Für die echte Besucherzahl sind die Request- und
> Visits-Zahlen im Cloudflare-Dashboard (Workers-Analytics) die verlässlichere
> Quelle; GA4 misst nur den einwilligenden Teil.

---

## 3 · Lokal entwickeln

```bash
npm run db:setup        # Schema + Seed-Daten lokal
npm run dev
```

Die Site läuft auf `http://localhost:8787`. Turnstile-Verifikation wird übersprungen, solange lokal weder Site-Key noch Secret gesetzt sind (Cloudflares Test-Schlüssel in `.dev.vars` schalten sie lokal ein).

Für reines UI-Testen einfach eine beliebige `public/*.html`-Datei im Browser öffnen — `api-client.js` erkennt das fehlende Backend und fällt auf den **Mock-Modus** zurück.

### Tests und Link-Prüfung

```bash
npm test                 # node:test, ohne Abhängigkeiten (Node ≥ 22.5)
npm run check:links      # tote interne Links auf altbieratlas.de
npm run check:links -- https://<branch>.dev.altbieratlas.de   # auf einer Worker Preview
```

`npm test` läuft gegen den echten Worker-Code: `test/d1.mjs` stellt D1 mit `node:sqlite`
und dem Schema aus `migrations/0001_schema.sql` nach, `test/loader.mjs` ersetzt nur die
WASM- und Font-Imports des OG-Bilds. Geprüft werden die Link-Regeln des Magazins, Sorten- und
Terminseite, die Preisregeln, dass Header und Footer in Server und Browser gleich sind und dass
keine Seite einen globalen Helfer aus `config.js`, `i18n.js`, `shell.js` oder
`api-client.js` überschreibt. `check:links` lädt alle Seiten der Sitemap und ruft jedes
interne Linkziel ab; es findet auch tote Links aus Daten, die direkt in die D1 geschrieben
wurden und damit an der Prüfung der API vorbeigehen.

---

## 4 · API-Endpunkte

### Public

| Methode | Pfad | Zweck |
|---|---|---|
| GET | `/api/config` | Turnstile-Key, GA4-ID, priceSizes, highlightedSizes, `currencyPosition`, `cities` … |
| GET | `/api/stats` | Kennzahlen |
| GET | `/api/breweries` | Alle freigegebenen Brauereien (inkl. `googleRating` aus dem Cache ≤ 30 Tage) |
| GET | `/api/breweries/:id` | Detail + Preisverlauf |
| GET | `/api/prices` | Alle freigegebenen Preismeldungen, je mit `styleId` |
| GET | `/api/offers` | Laufende und kommende Aktionen/Coupons freigegebener Orte |
| POST | `/api/contact` | Kontaktformular (/kooperation): Turnstile, 5/h je IP, Mail an `ADMIN_EMAIL` |
| POST | `/api/prices` | Preismeldung einreichen (Wrapper) |
| GET | `/api/events` | Events (inkl. `endDate`, `endTime`) |
| GET | `/api/events/:id` | Event-Detail + Biere |
| GET | `/api/events/calendar.ics` | Alle zukünftigen Events als iCal (URL → Detailseite) |
| GET | `/api/events/:id/calendar.ics` | Einzelnes Event als ICS |
| GET | `/api/styles` | Bierstile |
| GET | `/api/styles/:id` | Eine Sorte mit Ausschankorten, jüngsten Preisen und ähnlichen Sorten |
| GET | `/api/glossary` | Glossar |
| GET | `/api/posts` | Öffentliche Magazin-Artikel (Titel, Teaser, Datum) |
| GET | `/api/posts/:id` | Artikel mit gerendertem HTML (DE/EN), erwähnten Orten und Terminen; Entwürfe nur mit Admin-Sitzung |
| GET | `/api/geocode?q=…` | Nominatim-Proxy |
| POST | `/api/contributions` | Beitrag einreichen |
| GET | `/api/contributions/status?ids=` | Status eigener Beiträge (max. 20 IDs, nur ID/Status/Zeitpunkte; `pending`, `approved`, `rejected`, `removed`) |
| GET | `/api/rivals/votes` | Stimmen Alt / Kölsch / Enthaltung |
| POST | `/api/rivals/vote` | Stimme abgeben (`alt`, `kolsch`, `neutral`), einmal pro IP und Tag |
| GET | `/api/untappd/brewery/:id` | Untappd-Bewertung (24h Cache) |
| GET | `/api/og/ort?id=…` | Dynamisches 1200×630-OG-Bild je Ort (in `robots.txt` freigegeben) |
| GET | `/sitemap.xml` | Dynamische Sitemap (statische Seiten, Städte, Orte, Events, Magazin-Artikel) |
| GET | `/llms.txt` | Überblick für Sprachmodelle (Markdown, aus D1) |
| GET | `/llms-full.txt` | Volltext: alle Orte mit Preisen, Sorten, Glossar, Termine |

### Admin (Session-Cookie erforderlich)

| Methode | Pfad | Zweck |
|---|---|---|
| POST | `/api/admin/login` | Session-Cookie setzen |
| POST | `/api/admin/logout` | Session löschen |
| GET | `/api/admin/me` | Session prüfen |
| POST | `/api/admin/request-reset` | Passwort-Reset-Mail |
| POST | `/api/admin/reset-password` | Neues Passwort setzen |
| GET | `/api/admin/stats` | Admin-Statistiken |
| GET | `/api/admin/contributions?status=` | Contributions-Queue |
| POST | `/api/admin/contributions/:id/approve` | Freigabe |
| POST | `/api/admin/contributions/:id/reject` | Ablehnen; bei freigegebenen Beiträgen Freigabe widerrufen (blendet den angelegten Datensatz aus) |
| GET | `/api/admin/breweries` | Alle Brauereien |
| POST | `/api/admin/breweries` | Neue Brauerei anlegen |
| PUT | `/api/admin/breweries/:id` | Brauerei bearbeiten (inkl. `google_place_id`, `untappd_id`, `google_rating_hidden`) |
| DELETE | `/api/admin/breweries/:id/untappd-cache` | Untappd-Cache des Orts verwerfen |
| GET | `/api/admin/translation-gaps` | Alle Einträge mit fehlendem DE- oder EN-Text |
| GET | `/api/admin/breweries/:id/place-search` | Google-Places-Suche für den Ort (Treffer, Adresse, Entfernung, Status), speichert nichts |
| POST | `/api/admin/google-ratings/refresh` | Google-Bewertungen abrufen, max. 40 Orte je Aufruf (`remaining` = noch offen) |
| POST | `/api/admin/google-places/backfill` | Place-ID-Probelauf für Orte ohne ID, portionsweise (`{ after }` → `{ results, next, done }`), speichert nichts |
| POST | `/api/admin/google-places/apply` | Bestätigte Place IDs speichern (`{ items: [{ id, placeId }] }`), überschreibt keine bestehenden |
| GET/POST | `/api/admin/offers` | Aktionen auflisten / anlegen |
| PUT/DELETE | `/api/admin/offers/:id` | Aktion ändern / löschen |
| GET | `/api/admin/rivals` | Rheinderby-Stand |
| POST | `/api/admin/rivals/reset` | Alle Stimmen löschen, nur mit `{ "confirm": "ZURÜCKSETZEN" }` |
| POST | `/api/admin/digest/send` | Digest-Testversand an `ADMIN_EMAIL` |
| GET/POST | `/api/admin/users` | Admins auflisten / anlegen |
| DELETE | `/api/admin/users/:username` | Admin löschen (nicht sich selbst, nicht den letzten) |
| PUT | `/api/admin/users/me/password` | Eigenes Passwort ändern (`{ current, password }`) |
| GET | `/api/admin/breweries/:id/district-suggestion` | Stadtteil aus den Koordinaten vorschlagen (`{ suggestion, city }`), speichert nichts |
| POST | `/api/admin/districts` | Bestätigte Stadtteile speichern `{ items: [{ id, district }] }` (max. 200) |
| GET | `/api/admin/google-places/pin-check` | Abstand DB-Pin ↔ Google je Ort mit Place ID aus dem Cache (`{ threshold, missing, items }`), größter zuerst |
| DELETE | `/api/admin/breweries/:id` | Brauerei löschen |
| GET | `/api/admin/events` | Alle Events |
| POST | `/api/admin/events` | Neues Event anlegen (inkl. `end_date`, `end_time`) |
| PUT | `/api/admin/events/:id` | Event bearbeiten (inkl. ID-Umbenennung via `new_id`) |
| DELETE | `/api/admin/events/:id` | Event löschen |
| GET | `/api/admin/events/:id/beers` | Biere eines Events abrufen |
| POST | `/api/admin/events/:id/beers` | Bier zu Event hinzufügen |
| PUT | `/api/admin/events/:id/beers/:beerId` | Event-Bier bearbeiten |
| DELETE | `/api/admin/events/:id/beers/:beerId` | Event-Bier löschen |
| GET | `/api/admin/prices` | Alle Preise |
| POST | `/api/admin/prices` | Preis direkt anlegen (optional `styleId`) |
| PUT | `/api/admin/prices/:id` | Preis bearbeiten (inkl. `style_id`) |
| DELETE | `/api/admin/prices/:id` | Preis löschen |
| GET | `/api/admin/styles` | Alle Bierstile |
| POST | `/api/admin/styles` | Stil anlegen |
| PUT | `/api/admin/styles/:id` | Stil bearbeiten (inkl. Ausschankorte via `brewery_ids`) |
| DELETE | `/api/admin/styles/:id` | Stil löschen |
| GET | `/api/admin/glossary` | Alle Glossar-Einträge |
| POST | `/api/admin/glossary` | Eintrag anlegen |
| PUT | `/api/admin/glossary/:term` | Eintrag bearbeiten |
| DELETE | `/api/admin/glossary/:term` | Eintrag löschen |
| GET | `/api/admin/posts` | Alle Magazin-Artikel inkl. Entwürfe (Rohtext) |
| POST | `/api/admin/posts` | Artikel anlegen (`id` als Slug, Standardstatus `pending`); `approved` nur ohne tote Links (`dead-links`) |
| PUT | `/api/admin/posts/:id` | Artikel bearbeiten, optional `new_id` (zieht Links anderer Artikel mit); scheitert mit `dead-links` bzw. `linked-by-posts` |
| DELETE | `/api/admin/posts/:id` | Artikel löschen, nicht solange freigegebene Artikel darauf verlinken (`linked-by-posts`) |
| GET | `/api/admin/venue-types` | Alle Venue-Typen |
| POST | `/api/admin/venue-types` | Venue-Typ anlegen |
| PUT | `/api/admin/venue-types/:id` | Venue-Typ bearbeiten |
| DELETE | `/api/admin/venue-types/:id` | Venue-Typ löschen |

---

## 5 · Sicherheits-Hinweise

- Passwort-Hashing: PBKDF2-SHA256, 100 000 Iterationen, 16 B Salt
- Sessions: 32 B Token, HttpOnly · Secure · SameSite=Strict, 8h TTL
- Rate-Limits (D1-basiert, IP-gebunden): Contributions 20/h, Login 5/5min, Reset 3/15min
- Turnstile-Verifikation serverseitig
- FK-Kaskaden: Löschen einer Brauerei entfernt Preise, Stil-Zuordnungen, Events und Event-Biere — Details und Datenverlust-Risiken siehe [Warnung oben](#11-einmalig-d1-anlegen-schema-einspielen-admin-user-anlegen)
- D1-Credentials niemals im Repo

---

## 6 · E-Mail einrichten

Alle Mails laufen via [Resend](https://resend.com):

| Mail | Auslöser |
|---|---|
| Beitrags-Bestätigung | Einreichung mit E-Mail-Angabe |
| Passwort-Reset | „Passwort vergessen?" im Admin-Login |
| Admin-Digest | Standard täglich 10:00 und 22:00 Uhr (Europe/Berlin), nur noch offene Einreichungen seit dem letzten Digest; ohne Neues keine Mail. Einreichungen aus einer Admin-Sitzung fehlen hier wie in der Sofort-Benachrichtigung |
| Digest-Erinnerung | Standard Montag 10:00, listet alles, was schon in einem früheren Digest stand und noch immer offen ist |

1. Account bei [resend.com](https://resend.com) anlegen
2. Domain verifizieren, API-Key erstellen
3. `RESEND_API_KEY` als Secret setzen, `resendFrom` und `siteUrl` in `SITE_CONFIG`

---

© Altbieratlas — privat und unkommerziell betrieben.
