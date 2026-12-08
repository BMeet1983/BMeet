CREATE TABLE IF NOT EXISTS btalk_store_snapshots (
  store_key TEXT PRIMARY KEY,
  payload JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
