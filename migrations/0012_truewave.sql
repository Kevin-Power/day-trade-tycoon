CREATE TABLE IF NOT EXISTS truewave_watchlists (
  user_id TEXT PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE,
  source TEXT NOT NULL CHECK (source IN ('link','key')),
  items JSONB NOT NULL,
  received_at TIMESTAMPTZ NOT NULL,
  remote_updated_at TEXT,
  last_import JSONB,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS truewave_keys (
  user_id TEXT PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE,
  key_ciphertext TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('ok','unauthorized','error')),
  checked_at TIMESTAMPTZ,
  synced_at TIMESTAMPTZ
);
