-- ============================================================
-- Altbieratlas — D1 Schema (SQLite) · Final state
-- ============================================================
-- Idempotent: CREATE TABLE IF NOT EXISTS + CREATE INDEX IF NOT EXISTS.
-- Für bestehende Installationen zusätzlich 0003_upgrade.sql anwenden.
-- ============================================================

-- Venue-Typen (Hausbrauerei, Gastronomie, Handel …)
CREATE TABLE IF NOT EXISTS venue_types (
  id          TEXT PRIMARY KEY,
  name_de     TEXT NOT NULL,
  name_en     TEXT,
  header_de   TEXT,
  header_en   TEXT,
  is_producer INTEGER NOT NULL DEFAULT 0
);

-- Breweries / taprooms / retail
CREATE TABLE IF NOT EXISTS breweries (
  id             TEXT PRIMARY KEY,
  name           TEXT NOT NULL,
  short_name     TEXT,
  type           TEXT NOT NULL REFERENCES venue_types(id),
  city           TEXT NOT NULL,
  country        TEXT NOT NULL DEFAULT 'DE',
  -- Stadtteil, vom Admin bestätigt (Vorschlag aus den Koordinaten); NULL = offen.
  -- Ab MIN_DISTRICT_PLACES Orten entsteht /stadt/<stadt>/<stadtteil>.
  district       TEXT,
  address        TEXT,
  maps_url       TEXT,
  -- Google Place ID (Places API New). Einzige Google-Angabe, die dauerhaft
  -- gespeichert werden darf; historische Orte bekommen keine.
  google_place_id TEXT,
  -- Untappd-Brauerei: NULL = Suche nach Name, 0 = keine Untappd-Anzeige,
  -- > 0 = feste Untappd-ID (wenn die Namenssuche den falschen Treffer liefert)
  untappd_id     INTEGER,
  -- 1 = Google-Bewertung nicht zeigen (z. B. bei auffällig vielen entfernten
  -- Rezensionen); Maps-Link und Öffnungszeiten bleiben, der Ort fällt aus der Google-Rangliste
  google_rating_hidden INTEGER NOT NULL DEFAULT 0,
  lat            REAL NOT NULL,
  lng            REAL NOT NULL,
  founded        INTEGER,
  website        TEXT,
  description_de TEXT,
  description_en TEXT,
  verified       INTEGER NOT NULL DEFAULT 0,
  is_historical  INTEGER NOT NULL DEFAULT 0,
  -- Hervorhebung auf der Karte (goldener Pin), z. B. für Sponsoring.
  -- 0 = normal, > 0 = hervorgehoben; als Zahl angelegt, damit spätere Stufen passen
  highlighted    INTEGER NOT NULL DEFAULT 0,
  highlighted_until TEXT,      -- YYYY-MM-DD, letzter Tag der Hervorhebung; NULL = unbefristet
  -- Öffnungszeiten, selbst gepflegt (Format siehe src/hours.js); NULL = unbekannt.
  -- Fehlen sie, zeigt die Ortsseite Googles Zeiten aus google_places_cache.
  opening_hours         TEXT,
  opening_hours_note_de TEXT,
  opening_hours_note_en TEXT,
  opening_hours_checked TEXT,  -- Datum der letzten Prüfung (YYYY-MM-DD)
  -- Wer Marke/Betrieb heute führt (Übernahme einer historischen Brauerei)
  successor_id   TEXT REFERENCES breweries(id) ON DELETE SET NULL,
  status         TEXT NOT NULL DEFAULT 'approved' CHECK (status IN ('pending','approved','rejected')),
  photo_key      TEXT,
  logo_key       TEXT,
  created_at     TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at     TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_breweries_city    ON breweries(city);
CREATE INDEX IF NOT EXISTS idx_breweries_status  ON breweries(status);
CREATE INDEX IF NOT EXISTS idx_breweries_country ON breweries(country);
-- Ortsseite sucht übernommene Marken (WHERE successor_id = ?)
CREATE INDEX IF NOT EXISTS idx_breweries_successor ON breweries(successor_id);

-- Beer styles
CREATE TABLE IF NOT EXISTS styles (
  id                  TEXT PRIMARY KEY,
  name                TEXT NOT NULL,
  abv                 REAL,
  ibu                 INTEGER,
  color               TEXT,
  tasting_de          TEXT,
  tasting_en          TEXT,
  logo_key            TEXT,
  primary_brewery_id  TEXT REFERENCES breweries(id) ON DELETE SET NULL
);

-- n:m brewery <-> style mapping
CREATE TABLE IF NOT EXISTS brewery_styles (
  brewery_id TEXT NOT NULL,
  style_id   TEXT NOT NULL,
  PRIMARY KEY (brewery_id, style_id),
  FOREIGN KEY (brewery_id) REFERENCES breweries(id) ON DELETE CASCADE,
  FOREIGN KEY (style_id)   REFERENCES styles(id)    ON DELETE CASCADE
);

-- Price reports
CREATE TABLE IF NOT EXISTS prices (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  brewery_id TEXT NOT NULL,
  date       TEXT NOT NULL,
  size       TEXT NOT NULL,
  price      REAL NOT NULL,
  source     TEXT,
  notes      TEXT,
  status     TEXT NOT NULL DEFAULT 'approved' CHECK (status IN ('pending','approved','rejected')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  -- Welche Sorte gemeint ist (optional). Nötig, sobald ein Ort mehrere Alts in
  -- derselben Größe führt; NULL = keine Angabe.
  style_id   TEXT REFERENCES styles(id) ON DELETE SET NULL,
  FOREIGN KEY (brewery_id) REFERENCES breweries(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_prices_brewery ON prices(brewery_id);
-- Preise eines Orts: ohne diesen Index wählt SQLite idx_prices_status und
-- liest alle freigegebenen Preise statt nur die des Orts
CREATE INDEX IF NOT EXISTS idx_prices_brewery_status ON prices(brewery_id, status);
CREATE INDEX IF NOT EXISTS idx_prices_date    ON prices(date DESC);
CREATE INDEX IF NOT EXISTS idx_prices_status  ON prices(status);
CREATE INDEX IF NOT EXISTS idx_prices_style   ON prices(style_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_prices_seed
  ON prices(brewery_id, date, size, price, COALESCE(source, ''), COALESCE(style_id, ''));

-- Events
CREATE TABLE IF NOT EXISTS events (
  id             TEXT PRIMARY KEY,
  title_de       TEXT NOT NULL,
  title_en       TEXT,
  brewery_id     TEXT,
  date           TEXT NOT NULL,
  time           TEXT,
  end_date       TEXT,
  end_time       TEXT,
  location       TEXT,
  url            TEXT,
  description_de TEXT,
  description_en TEXT,
  status         TEXT NOT NULL DEFAULT 'approved' CHECK (status IN ('pending','approved','rejected')),
  created_at     TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (brewery_id) REFERENCES breweries(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_events_date   ON events(date);
CREATE INDEX IF NOT EXISTS idx_events_status ON events(status);

-- Event-Biere (werden vom Preis-Ranking ausgenommen)
CREATE TABLE IF NOT EXISTS event_beers (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id   TEXT    NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  name_de    TEXT,
  name_en    TEXT,
  size       TEXT    NOT NULL,
  price      REAL,
  notes      TEXT,
  created_at TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_event_beers_event ON event_beers(event_id);

-- Aktionen und Coupons je Ort (Logik und Felder siehe src/offers.js)
CREATE TABLE IF NOT EXISTS offers (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  brewery_id     TEXT NOT NULL REFERENCES breweries(id) ON DELETE CASCADE,
  kind           TEXT NOT NULL DEFAULT 'offer' CHECK (kind IN ('offer','coupon')),
  title_de       TEXT NOT NULL,
  title_en       TEXT,
  description_de TEXT,
  description_en TEXT,
  weekdays       TEXT,           -- "mo,we"; NULL = jeden Tag
  time_from      TEXT,           -- "HH:MM"; NULL = ganztags
  time_to        TEXT,
  valid_from     TEXT,           -- YYYY-MM-DD; NULL = ab sofort
  valid_until    TEXT,           -- YYYY-MM-DD; NULL = unbefristet
  code           TEXT,           -- Coupon-Code (nur kind = 'coupon')
  status         TEXT NOT NULL DEFAULT 'approved' CHECK (status IN ('pending','approved','rejected')),
  created_at     TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at     TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_offers_brewery ON offers(brewery_id);

-- Magazin-Artikel (Logik und Text-Format siehe src/posts.js). id = Slug
-- (/magazin/<id>). Öffentlich ab published_at, nur mit status 'approved';
-- 'pending' ist ein Entwurf. updated_at = letzte Änderung (für IndexNow, Sitemap).
CREATE TABLE IF NOT EXISTS posts (
  id           TEXT PRIMARY KEY,
  title_de     TEXT NOT NULL,
  title_en     TEXT,
  teaser_de    TEXT,
  teaser_en    TEXT,
  body_de      TEXT NOT NULL,
  body_en      TEXT,
  published_at TEXT NOT NULL,   -- YYYY-MM-DD
  status       TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at   TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_posts_public ON posts(status, published_at);

-- Glossary
CREATE TABLE IF NOT EXISTS glossary (
  term          TEXT PRIMARY KEY,
  definition_de TEXT NOT NULL,
  definition_en TEXT
);

-- Contribution queue (moderation pipeline)
CREATE TABLE IF NOT EXISTS contributions (
  id              TEXT PRIMARY KEY,
  type            TEXT NOT NULL CHECK (type IN ('price','brewery','style','correction','event','offer')),
  payload         TEXT NOT NULL,
  submitter_email TEXT,
  -- Freiwilliger Name/Spitzname, damit der Admin weiß, von wem ein Hinweis kommt
  submitter_name  TEXT,
  submitter_ip    TEXT,
  status          TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  admin_notes     TEXT,
  created_at      TEXT NOT NULL DEFAULT (datetime('now')),
  reviewed_at     TEXT,
  reviewed_by     TEXT,
  -- Was die Freigabe angelegt hat: prices:<id>, breweries:<id>, events:<id>,
  -- offers:<id>, styles:<id> oder brewery_styles:<brewery_id>/<style_id>.
  -- Fehlt der Datensatz später oder ist er nicht mehr approved, zeigt
  -- /api/contributions/status „removed“; der Widerruf blendet ihn aus.
  result_ref      TEXT
);
CREATE INDEX IF NOT EXISTS idx_contributions_status  ON contributions(status);
CREATE INDEX IF NOT EXISTS idx_contributions_created ON contributions(created_at DESC);

-- Admin users (password hash: PBKDF2-SHA256, format "pbkdf2$<iter>$<salt_b64>$<hash_b64>")
CREATE TABLE IF NOT EXISTS admin_users (
  username      TEXT PRIMARY KEY,
  password_hash TEXT NOT NULL,
  email         TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Sessions (opaque token in HttpOnly cookie)
CREATE TABLE IF NOT EXISTS admin_sessions (
  token      TEXT PRIMARY KEY,
  username   TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (username) REFERENCES admin_users(username) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON admin_sessions(expires_at);

-- Password reset tokens (1h TTL)
CREATE TABLE IF NOT EXISTS password_reset_tokens (
  token      TEXT PRIMARY KEY,
  username   TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (username) REFERENCES admin_users(username) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_reset_expires ON password_reset_tokens(expires_at);

-- Rate limiting (IP + time window)
CREATE TABLE IF NOT EXISTS rate_limits (
  bucket     TEXT PRIMARY KEY,
  counter    INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_rate_expires ON rate_limits(expires_at);

-- Untappd cache (24h TTL per brewery)
CREATE TABLE IF NOT EXISTS untappd_cache (
  atlas_id  TEXT PRIMARY KEY,
  data      TEXT NOT NULL,
  cached_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Google-Bewertungen je Place ID. Laut Google-Bedingungen höchstens 30 Tage
-- vorhalten: der wöchentliche Cron frischt auf und löscht ältere Einträge.
CREATE TABLE IF NOT EXISTS google_places_cache (
  place_id          TEXT PRIMARY KEY,
  rating            REAL,
  user_rating_count INTEGER,
  -- Googles Koordinaten des Orts, nur zum Abgleich mit breweries.lat/lng
  -- („Pins prüfen“ im Admin); wie die Bewertung höchstens 30 Tage gespeichert
  lat               REAL,
  lng               REAL,
  -- Googles Öffnungszeiten (Format siehe src/hours.js), Fallback für die Ortsseite
  opening_hours     TEXT,
  fetched_at        TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Site settings (key-value config, editable via admin)
CREATE TABLE IF NOT EXISTS site_settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Community votes for the Rivalen page (one vote per IP and day; ip_hash = SHA-256 over IP + UTC day,
-- no raw IPs stored; 'neutral' = Enthaltung)
CREATE TABLE IF NOT EXISTS rival_votes (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  choice     TEXT NOT NULL CHECK (choice IN ('alt', 'kolsch', 'neutral')),
  ip_hash    TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_rival_votes_ip ON rival_votes(ip_hash);
