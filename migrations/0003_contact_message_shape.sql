-- shipsite_contact_messages moves to the platform's contact row shape:
-- id "msg_" + 16 lowercase hex characters, path (the page the message was
-- sent from), payload (a JSON object with name, email and message),
-- created_at (ISO time) — owner-accounts.md / backend contract.
-- The table existed in an older (email, message, created_at) shape; its rows
-- are carried over into contract rows so the owner's inbox keeps every
-- message already stored. The legacy columns stay on as nullable columns so
-- a Worker deployed before this migration (which inserts
-- email/message/created_at) keeps storing messages until it is replaced —
-- no visitor message is lost in the transition, whatever order the code
-- deploy and this migration land in.
ALTER TABLE shipsite_contact_messages RENAME TO shipsite_contact_messages_legacy;
CREATE TABLE shipsite_contact_messages (
  id TEXT PRIMARY KEY,
  path TEXT,
  payload TEXT,
  email TEXT,
  message TEXT,
  created_at TEXT NOT NULL
);
INSERT INTO shipsite_contact_messages (id, path, payload, email, message, created_at)
SELECT 'msg_' || lower(hex(randomblob(8))),
       '/contact/',
       json_object('name', '', 'email', COALESCE(email, ''), 'message', COALESCE(message, '')),
       email,
       message,
       created_at
FROM shipsite_contact_messages_legacy;
DROP TABLE shipsite_contact_messages_legacy;
