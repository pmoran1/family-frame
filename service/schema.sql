-- Access tokens. Only the SHA-256 hash of each token is stored.
-- role 'cousin' may write the check-in for its own person_id.
-- role 'viewer' may read the grid.
CREATE TABLE IF NOT EXISTS tokens (
  token_hash TEXT PRIMARY KEY,
  role       TEXT NOT NULL CHECK (role IN ('cousin', 'viewer')),
  person_id  TEXT,
  created_at TEXT NOT NULL,
  revoked_at TEXT
);

-- The latest check-in per person. There is no history.
CREATE TABLE IF NOT EXISTS checkins (
  person_id   TEXT PRIMARY KEY,
  town        TEXT NOT NULL,
  country     TEXT NOT NULL,
  observed_at TEXT NOT NULL,
  received_at TEXT NOT NULL
);

-- The frame's latest heartbeat. One row, overwritten each time; no history.
CREATE TABLE IF NOT EXISTS heartbeat (
  id           INTEGER PRIMARY KEY CHECK (id = 1),
  received_at  TEXT NOT NULL,
  temp_c       REAL,
  app_version  TEXT,
  last_grid_at TEXT
);

-- Alerts already sent and not yet over, so each is sent once. Holds no places.
CREATE TABLE IF NOT EXISTS alerts (
  key   TEXT PRIMARY KEY,
  since TEXT NOT NULL
);
