CREATE INDEX IF NOT EXISTS messages_time ON messages(received_at DESC, id DESC);
