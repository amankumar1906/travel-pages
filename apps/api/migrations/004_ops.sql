-- A run is a group of synthetic test cases. It never contributes to the
-- production request totals, even when a producer retries the same ID.
CREATE TABLE ops_samples (
  kind         text        NOT NULL CHECK (kind IN ('event', 'run')),
  id           uuid        NOT NULL,
  recorded_at  timestamptz NOT NULL DEFAULT now(),
  payload      jsonb       NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
  PRIMARY KEY (kind, id)
);
CREATE INDEX ops_recent ON ops_samples (kind, recorded_at DESC, id DESC);
CREATE INDEX ops_expiry ON ops_samples (recorded_at);
