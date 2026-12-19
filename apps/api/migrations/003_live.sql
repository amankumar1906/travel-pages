-- Team chat is independent from the Travelbot thread and the document version.
-- The API serializes inserts per room and retains its last 50 messages.
CREATE TABLE trip_messages (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  trip_id     uuid        NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  sender      uuid        NOT NULL,
  name        text        NOT NULL CHECK (char_length(name) BETWEEN 1 AND 32),
  body        text        NOT NULL CHECK (char_length(body) BETWEEN 1 AND 1000),
  created_at  timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX trip_messages_recent ON trip_messages (trip_id, created_at DESC, id DESC);

-- Keep the notification tiny. Receivers fetch a newer snapshot through the
-- normal trips API. PostgreSQL publishes NOTIFY only after the write commits.
CREATE OR REPLACE FUNCTION notify_trip_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('travel_pages_live', json_build_object(
    'trip', NEW.id, 'event', json_build_object(
      'type', 'version',
      'version', to_char(NEW.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    )
  )::text);
  RETURN NEW;
END;
$$;
CREATE TRIGGER trip_version AFTER UPDATE ON trips
  FOR EACH ROW EXECUTE FUNCTION notify_trip_version();
