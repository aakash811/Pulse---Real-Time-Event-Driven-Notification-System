CREATE TABLE IF NOT EXISTS events (
  id SERIAL PRIMARY KEY,
  channel TEXT NOT NULL,
  event_id TEXT NOT NULL,
  payload JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_events_channel_event_id ON events(channel, event_id);
CREATE INDEX IF NOT EXISTS idx_events_channel_created_at ON events(channel, created_at);
