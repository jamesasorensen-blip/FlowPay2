-- Apply only to the dedicated BANKING_DB after the existing 0001-0004 files.
-- This is the exact local record-storage schema used by the synthetic recovery rehearsal.

CREATE TABLE fp_record_workspace (
  workspace TEXT NOT NULL,
  owner TEXT NOT NULL,
  source_revision INTEGER NOT NULL,
  source_digest TEXT NOT NULL,
  fence_required INTEGER NOT NULL DEFAULT 0 CHECK(fence_required IN (0,1)),
  active INTEGER NOT NULL DEFAULT 0 CHECK(active IN (0, 1)),
  PRIMARY KEY(workspace, owner)
);

CREATE TABLE fp_legacy_fence (owner TEXT PRIMARY KEY, workspace TEXT NOT NULL);

CREATE TABLE fp_residual_workspace (
  workspace TEXT NOT NULL,
  owner TEXT NOT NULL,
  data_json TEXT NOT NULL CHECK(json_valid(data_json)),
  revision INTEGER NOT NULL CHECK(revision >= 0),
  updated_at TEXT,
  PRIMARY KEY(workspace, owner),
  CHECK(data_json = '{"records":{}}')
) WITHOUT ROWID;

CREATE TABLE fp_core_record (
  workspace TEXT NOT NULL,
  owner TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('manualTransactions','statementTransactions','bills','paychecks','debtAccounts','debtEvents','debtHistory','returnCases','returnReceipts',
    'returnPurchases','taxQuarter','planning:goals','planning:assets','planning:tasks','planning:services',
    'planning:quotes','planning:reserves','planning:scenarios','budgetField','workspaceField')),
  id TEXT NOT NULL,
  position INTEGER NOT NULL CHECK(position >= 0),
  value TEXT NOT NULL CHECK(json_valid(value)),
  PRIMARY KEY(workspace,owner,kind,id)
) WITHOUT ROWID;
CREATE INDEX fp_core_order ON fp_core_record(workspace,owner,kind,position,id);

CREATE TRIGGER fp_core_debt_links BEFORE UPDATE ON fp_residual_workspace
WHEN EXISTS (
  SELECT 1 FROM fp_core_record AS event
  WHERE event.workspace=NEW.workspace AND event.owner=NEW.owner AND event.kind IN ('debtEvents','debtHistory')
    AND NOT EXISTS (
      SELECT 1 FROM fp_core_record AS account
      WHERE account.workspace=event.workspace AND account.owner=event.owner
        AND account.kind='debtAccounts' AND account.id=json_extract(event.value,'$.accountId')
    )
)
BEGIN SELECT RAISE(ABORT,'FP_ORPHAN_DEBT_EVENT'); END;

CREATE TRIGGER fp_core_return_links BEFORE UPDATE ON fp_residual_workspace
WHEN EXISTS (
  SELECT 1 FROM fp_core_record AS child
  WHERE child.workspace=NEW.workspace AND child.owner=NEW.owner AND child.kind IN ('returnCases','returnReceipts')
    AND NOT EXISTS (
      SELECT 1 FROM fp_core_record AS parent
      WHERE parent.workspace=child.workspace AND parent.owner=child.owner
        AND parent.kind=CASE child.kind WHEN 'returnCases' THEN 'returnPurchases' ELSE 'returnCases' END
        AND parent.id=CASE child.kind WHEN 'returnCases' THEN json_extract(child.value,'$.purchaseId')
          ELSE json_extract(child.value,'$.caseId') END
    )
)
BEGIN SELECT RAISE(ABORT,'FP_ORPHAN_RETURN_RECORD'); END;

CREATE TRIGGER fp_core_tax_quarters BEFORE UPDATE ON fp_residual_workspace
WHEN (SELECT count(*) FROM fp_core_record
  WHERE workspace=NEW.workspace AND owner=NEW.owner AND kind='taxQuarter') NOT IN (0,4)
BEGIN SELECT RAISE(ABORT,'FP_INCOMPLETE_TAX_QUARTERS'); END;

CREATE TABLE fp_finance_record (
  workspace TEXT NOT NULL,
  owner TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('override','rule')),
  id TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK(revision > 0),
  value TEXT CHECK(value IS NULL OR json_valid(value)),
  PRIMARY KEY(workspace, owner, kind, id)
) WITHOUT ROWID;

CREATE TABLE fp_finance_event (
  workspace TEXT NOT NULL,
  owner TEXT NOT NULL,
  sequence INTEGER NOT NULL,
  id TEXT NOT NULL,
  payload TEXT NOT NULL CHECK(json_valid(payload)),
  PRIMARY KEY(workspace, owner, sequence),
  UNIQUE(workspace, owner, id)
) WITHOUT ROWID;

CREATE INDEX fp_finance_undo_target ON fp_finance_event(workspace,owner,json_extract(payload,'$.target'))
  WHERE json_extract(payload,'$.op')='undo';

CREATE TABLE fp_finance_request (
  workspace TEXT NOT NULL,
  owner TEXT NOT NULL,
  id TEXT NOT NULL,
  digest TEXT NOT NULL,
  changes TEXT,
  event TEXT,
  PRIMARY KEY(workspace, owner, id)
) WITHOUT ROWID;

CREATE TRIGGER fp_finance_request_apply AFTER INSERT ON fp_finance_request
BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM fp_record_workspace
    WHERE workspace=NEW.workspace AND owner=NEW.owner AND active=1
      AND (fence_required=0 OR EXISTS (
        SELECT 1 FROM fp_legacy_fence WHERE owner=NEW.owner AND workspace=NEW.workspace
      ))
  ) THEN RAISE(ABORT, 'FP_WORKSPACE_INACTIVE') END;

  SELECT CASE WHEN EXISTS (
    SELECT 1 FROM json_each(NEW.changes) AS change
    LEFT JOIN fp_finance_record AS record
      ON record.workspace=NEW.workspace AND record.owner=NEW.owner
      AND record.kind=json_extract(change.value,'$.kind')
      AND record.id=json_extract(change.value,'$.id')
    WHERE coalesce(record.revision,0)<>json_extract(change.value,'$.revision')
  ) THEN RAISE(ABORT, 'FP_RECORD_CONFLICT') END;

  SELECT CASE WHEN json_extract(NEW.event,'$.op')='undo' AND json_extract(NEW.event,'$.target') IS NOT NULL
    AND NOT EXISTS (
      SELECT 1 FROM fp_finance_event AS target
      WHERE target.workspace=NEW.workspace AND target.owner=NEW.owner
        AND target.id=json_extract(NEW.event,'$.target')
        AND json_extract(target.payload,'$.op')='change'
        AND json_array_length(target.payload,'$.effects')=json_array_length(NEW.changes)
        AND NOT EXISTS (
          SELECT 1 FROM fp_finance_event AS undone WHERE undone.workspace=NEW.workspace AND undone.owner=NEW.owner
          AND json_extract(undone.payload,'$.op')='undo' AND json_extract(undone.payload,'$.target')=target.id
        )
        AND NOT EXISTS (
          SELECT 1 FROM json_each(NEW.changes) AS changed
          WHERE NOT EXISTS (
            SELECT 1 FROM json_each(target.payload,'$.effects') AS effect
            WHERE json_extract(effect.value,'$.kind')=json_extract(changed.value,'$.kind')
              AND json_extract(effect.value,'$.id')=json_extract(changed.value,'$.id')
              AND json(effect.value -> '$.after')=coalesce((
                SELECT json(record.value) FROM fp_finance_record AS record
                WHERE record.workspace=NEW.workspace AND record.owner=NEW.owner
                AND record.kind=json_extract(changed.value,'$.kind') AND record.id=json_extract(changed.value,'$.id')
              ),'null')
              AND json(effect.value -> '$.before')=json(changed.value -> '$.value')
          )
        )
    ) THEN RAISE(ABORT, 'FP_UNDO_CONFLICT') END;

  INSERT INTO fp_finance_event(workspace,owner,sequence,id,payload)
  VALUES(NEW.workspace,NEW.owner,1+coalesce((
    SELECT max(sequence) FROM fp_finance_event
    WHERE workspace=NEW.workspace AND owner=NEW.owner
  ),0),NEW.id,json_set(NEW.event,'$.effects',json((
     SELECT json_group_array(json_object(
       'kind',json_extract(change.value,'$.kind'),'id',json_extract(change.value,'$.id'),
       'revision',json_extract(change.value,'$.revision')+1,
       'before',json(record.value),'after',json(change.value -> '$.value')
     ))
     FROM json_each(NEW.changes) AS change
     LEFT JOIN fp_finance_record AS record
       ON record.workspace=NEW.workspace AND record.owner=NEW.owner
       AND record.kind=json_extract(change.value,'$.kind')
       AND record.id=json_extract(change.value,'$.id')
   ))));

  INSERT INTO fp_finance_record(workspace,owner,kind,id,revision,value)
  SELECT NEW.workspace,NEW.owner,json_extract(value,'$.kind'),json_extract(value,'$.id'),
    json_extract(value,'$.revision')+1,
    CASE WHEN json_type(value,'$.value')='null' THEN NULL ELSE value -> '$.value' END
  FROM json_each(NEW.changes) WHERE true
  ON CONFLICT(workspace,owner,kind,id) DO UPDATE
    SET revision=excluded.revision,value=excluded.value;

  UPDATE fp_finance_request SET changes=NULL,event=NULL
  WHERE workspace=NEW.workspace AND owner=NEW.owner AND id=NEW.id;
END;

CREATE TABLE fp_legacy_chunk (
  workspace TEXT NOT NULL,
  owner TEXT NOT NULL,
  stream TEXT NOT NULL,
  part INTEGER NOT NULL,
  value TEXT NOT NULL,
  PRIMARY KEY(workspace,owner,stream,part)
) WITHOUT ROWID;

CREATE TABLE fp_statement_import (
  workspace TEXT NOT NULL,
  owner TEXT NOT NULL,
  id TEXT NOT NULL,
  total INTEGER NOT NULL CHECK(total BETWEEN 1 AND 5000),
  revision INTEGER,
  PRIMARY KEY(workspace,owner,id)
) WITHOUT ROWID;

CREATE TABLE fp_statement_import_chunk (
  workspace TEXT NOT NULL,
  owner TEXT NOT NULL,
  id TEXT NOT NULL,
  part INTEGER NOT NULL CHECK(part BETWEEN 0 AND 49),
  payload TEXT NOT NULL CHECK(json_valid(payload)),
  PRIMARY KEY(workspace,owner,id,part)
) WITHOUT ROWID;

CREATE TRIGGER fp_fence_legacy_update BEFORE UPDATE ON user_data
WHEN EXISTS (SELECT 1 FROM fp_legacy_fence WHERE owner=OLD.user_id OR owner=NEW.user_id)
BEGIN SELECT RAISE(ABORT, 'FP_LEGACY_FROZEN'); END;

CREATE TRIGGER fp_fence_legacy_insert BEFORE INSERT ON user_data
WHEN EXISTS (SELECT 1 FROM fp_legacy_fence WHERE owner=NEW.user_id)
BEGIN SELECT RAISE(ABORT, 'FP_LEGACY_FROZEN'); END;

CREATE TRIGGER fp_fence_legacy_delete BEFORE DELETE ON user_data
WHEN EXISTS (SELECT 1 FROM fp_legacy_fence WHERE owner=OLD.user_id)
BEGIN SELECT RAISE(ABORT, 'FP_LEGACY_FROZEN'); END;
