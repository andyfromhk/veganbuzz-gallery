-- VeganBuzz Gallery: the first tables. Times are ISO strings in UTC.

-- App settings (watermark, email wording, notifications), one JSON value per key.
CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE collections (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  client_name TEXT NOT NULL DEFAULT '',
  -- Who the gallery is for: addresses separated by commas.
  client_email TEXT NOT NULL DEFAULT '',
  event_date TEXT,
  -- proofing: the client picks favourites. delivery: the finished files.
  kind TEXT NOT NULL DEFAULT 'proofing' CHECK (kind IN ('proofing', 'delivery')),
  -- draft: only you can see it. published: clients with the link can.
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
  -- Empty: no password.
  password TEXT NOT NULL DEFAULT '',
  require_email INTEGER NOT NULL DEFAULT 1,
  allow_download INTEGER NOT NULL DEFAULT 0,
  allow_favourites INTEGER NOT NULL DEFAULT 1,
  allow_comments INTEGER NOT NULL DEFAULT 1,
  watermark INTEGER NOT NULL DEFAULT 1,
  show_filenames INTEGER NOT NULL DEFAULT 0,
  cover_item_id TEXT,
  cover_x REAL NOT NULL DEFAULT 50,
  cover_y REAL NOT NULL DEFAULT 50,
  message TEXT NOT NULL DEFAULT '',
  expires_at TEXT,
  -- The proofing collection a delivery was made from.
  source_id TEXT,
  -- Raised when the password changes: visitors let in before have to enter it again.
  access_version INTEGER NOT NULL DEFAULT 1,
  -- When a client last sent their selection (proofing).
  selection_sent_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- The tabs inside a collection (Photos, Videos, Reels...).
CREATE TABLE sets (
  id TEXT PRIMARY KEY,
  collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX sets_collection ON sets(collection_id, position);

-- A file in storage. Collections made from favourites share their assets
-- with the proofing collection; an asset goes when no item uses it.
CREATE TABLE assets (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('image', 'video')),
  filename TEXT NOT NULL,
  content_type TEXT NOT NULL DEFAULT 'application/octet-stream',
  size INTEGER NOT NULL DEFAULT 0,
  crc32 INTEGER,
  width INTEGER,
  height INTEGER,
  duration REAL,
  -- Which previews exist: 1 when the browser could make them.
  has_preview INTEGER NOT NULL DEFAULT 0,
  preview_type TEXT,
  -- The watermark settings version the watermarked previews were made with (0: none yet).
  wm_version INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'uploading' CHECK (status IN ('uploading', 'ready')),
  upload_id TEXT,
  created_at TEXT NOT NULL
);

-- An asset placed in a collection's set.
CREATE TABLE items (
  id TEXT PRIMARY KEY,
  collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  set_id TEXT NOT NULL REFERENCES sets(id) ON DELETE CASCADE,
  asset_id TEXT NOT NULL REFERENCES assets(id),
  position INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX items_set ON items(set_id, position);
CREATE INDEX items_collection ON items(collection_id);
CREATE INDEX items_asset ON items(asset_id);

-- Emails sent from a collection. The id is also the personal link's token.
CREATE TABLE emails (
  id TEXT PRIMARY KEY,
  collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  to_email TEXT NOT NULL,
  subject TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'share',
  sent_at TEXT NOT NULL,
  clicked_at TEXT,
  message_id TEXT,
  error TEXT
);
CREATE INDEX emails_collection ON emails(collection_id, sent_at);

-- Someone who opened a collection: one per email address per collection,
-- or one per browser when no email is asked for.
CREATE TABLE visitors (
  id TEXT PRIMARY KEY,
  collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  email TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL DEFAULT '',
  email_id TEXT,
  visits INTEGER NOT NULL DEFAULT 0,
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  device TEXT NOT NULL DEFAULT '',
  place TEXT NOT NULL DEFAULT ''
);
CREATE INDEX visitors_collection ON visitors(collection_id, email);

CREATE TABLE favourites (
  visitor_id TEXT NOT NULL REFERENCES visitors(id) ON DELETE CASCADE,
  item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  PRIMARY KEY (visitor_id, item_id)
);
CREATE INDEX favourites_collection ON favourites(collection_id);
CREATE INDEX favourites_item ON favourites(item_id);

CREATE TABLE comments (
  id TEXT PRIMARY KEY,
  collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  visitor_id TEXT REFERENCES visitors(id) ON DELETE SET NULL,
  author TEXT NOT NULL DEFAULT '',
  from_admin INTEGER NOT NULL DEFAULT 0,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX comments_item ON comments(item_id, created_at);
CREATE INDEX comments_collection ON comments(collection_id);

-- What happened: opened, downloaded, favourited, commented, emailed...
CREATE TABLE events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  visitor_id TEXT REFERENCES visitors(id) ON DELETE SET NULL,
  type TEXT NOT NULL,
  item_id TEXT,
  detail TEXT NOT NULL DEFAULT '{}',
  device TEXT NOT NULL DEFAULT '',
  place TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX events_collection ON events(collection_id, id);
CREATE INDEX events_visitor ON events(visitor_id, type, id);

-- Wrong passwords, counted per address, to slow down guessing.
CREATE TABLE attempts (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  reset_at INTEGER NOT NULL
);
