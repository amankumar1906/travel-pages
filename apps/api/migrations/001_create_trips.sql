-- One JSON document per trip, keyed by a UUID the database generates.
CREATE TABLE trips (
  id         uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  doc        jsonb       NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
