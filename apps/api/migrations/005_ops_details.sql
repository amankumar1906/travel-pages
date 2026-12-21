-- Store captured calls separately so timeline queries never load their text.
-- Captures may arrive before their matching event or evaluation report.
CREATE TABLE ops_details (
  id           uuid        PRIMARY KEY,
  recorded_at  timestamptz NOT NULL DEFAULT now(),
  payload      json        NOT NULL CHECK (json_typeof(payload) = 'object')
);
CREATE INDEX ops_details_expiry ON ops_details (recorded_at);
