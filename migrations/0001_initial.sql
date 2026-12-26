CREATE TABLE IF NOT EXISTS mailboxes (
  id TEXT PRIMARY KEY,
  local_part TEXT NOT NULL COLLATE NOCASE UNIQUE,
  address TEXT NOT NULL COLLATE NOCASE UNIQUE,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  mailbox_id TEXT NOT NULL REFERENCES mailboxes(id),
  from_address TEXT NOT NULL,
  to_address TEXT NOT NULL,
  subject TEXT NOT NULL DEFAULT '',
  received_at TEXT NOT NULL,
  header_message_id TEXT,
  unread INTEGER NOT NULL DEFAULT 1 CHECK (unread IN (0, 1)),
  raw_key TEXT NOT NULL,
  body_key TEXT NOT NULL,
  size INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS messages_mailbox_time
  ON messages(mailbox_id, received_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS messages_unread
  ON messages(mailbox_id, unread);

CREATE TABLE IF NOT EXISTS attachments (
  id TEXT PRIMARY KEY,
  message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  filename TEXT NOT NULL,
  content_type TEXT NOT NULL,
  size INTEGER NOT NULL,
  r2_key TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS attachments_message
  ON attachments(message_id);
