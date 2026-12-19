-- Fresh isolated D1 only. Never apply to BANKING_DB or reuse an old window.
CREATE TABLE maintenance_control (
  id INTEGER PRIMARY KEY CHECK(id=1),
  mode TEXT NOT NULL CHECK(mode IN ('hold','replay','direct'))
);
INSERT INTO maintenance_control VALUES(1,'hold');
CREATE TABLE deliveries (
  seq INTEGER PRIMARY KEY,
  fingerprint TEXT NOT NULL UNIQUE CHECK(length(fingerprint)=64),
  connection_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  code TEXT NOT NULL,
  login_error INTEGER NOT NULL CHECK(login_error IN (0,1)),
  received INTEGER NOT NULL DEFAULT (unixepoch()),
  applied INTEGER,
  reviewed INTEGER NOT NULL DEFAULT 0 CHECK(reviewed IN (0,1))
);
CREATE INDEX pending_delivery ON deliveries(seq) WHERE applied IS NULL;
CREATE TRIGGER ordered_exit BEFORE UPDATE ON maintenance_control
WHEN NOT ((OLD.mode='hold' AND NEW.mode='replay') OR
          (OLD.mode='replay' AND NEW.mode='direct' AND NOT EXISTS
            (SELECT 1 FROM deliveries WHERE applied IS NULL)))
BEGIN SELECT RAISE(ABORT,'unsafe maintenance transition'); END;
CREATE TRIGGER retain_pending BEFORE DELETE ON deliveries
WHEN OLD.applied IS NULL OR (SELECT mode FROM maintenance_control WHERE id=1) IS NOT 'direct'
BEGIN SELECT RAISE(ABORT,'unreconciled delivery'); END;
CREATE TRIGGER immutable_delivery BEFORE UPDATE OF seq,fingerprint,connection_id,kind,code,login_error,received ON deliveries
BEGIN SELECT RAISE(ABORT,'immutable verified delivery'); END;
CREATE TRIGGER ordered_checkpoint BEFORE UPDATE OF applied ON deliveries
WHEN OLD.applied IS NOT NULL OR NEW.applied IS NULL
  OR (SELECT mode FROM maintenance_control WHERE id=1) IS NOT 'replay'
  OR OLD.seq<>(SELECT min(seq) FROM deliveries WHERE applied IS NULL)
BEGIN SELECT RAISE(ABORT,'unsafe checkpoint'); END;
