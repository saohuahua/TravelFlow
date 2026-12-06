CREATE TABLE probe_trips (id INTEGER PRIMARY KEY);
CREATE TABLE probe_commands (
  request_key TEXT PRIMARY KEY,
  trip_id INTEGER NOT NULL REFERENCES probe_trips(id),
  amount_fen INTEGER NOT NULL CHECK (amount_fen >= 0)
);
INSERT INTO probe_trips (id) VALUES (1);
