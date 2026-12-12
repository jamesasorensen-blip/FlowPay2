-- Apply only to the dedicated BANKING_DB.
CREATE TABLE private_banking_access (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
  ends_at INTEGER NOT NULL DEFAULT 0,
  enrollment_ends_at INTEGER NOT NULL DEFAULT 0
);
INSERT INTO private_banking_access (id, enabled) VALUES (1, 0);

CREATE TABLE private_banking_sessions (
  owner_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER,
  PRIMARY KEY (owner_id, session_id)
);

CREATE TRIGGER revoke_private_sessions_on_cutoff
AFTER UPDATE OF enabled ON private_banking_access
WHEN NEW.enabled = 0
BEGIN
  UPDATE private_banking_sessions SET revoked_at = unixepoch() WHERE revoked_at IS NULL;
END;
