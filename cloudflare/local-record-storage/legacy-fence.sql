-- Optional cutover rehearsal for a dedicated database with one legacy
-- namespace. Install only after the authenticated release plan is reviewed.

CREATE TRIGGER fp_fence_legacy_update BEFORE UPDATE ON user_data
WHEN EXISTS (SELECT 1 FROM fp_legacy_fence WHERE owner=OLD.user_id OR owner=NEW.user_id)
BEGIN SELECT RAISE(ABORT, 'FP_LEGACY_FROZEN'); END;

CREATE TRIGGER fp_fence_legacy_insert BEFORE INSERT ON user_data
WHEN EXISTS (SELECT 1 FROM fp_legacy_fence WHERE owner=NEW.user_id)
BEGIN SELECT RAISE(ABORT, 'FP_LEGACY_FROZEN'); END;

CREATE TRIGGER fp_fence_legacy_delete BEFORE DELETE ON user_data
WHEN EXISTS (SELECT 1 FROM fp_legacy_fence WHERE owner=OLD.user_id)
BEGIN SELECT RAISE(ABORT, 'FP_LEGACY_FROZEN'); END;
