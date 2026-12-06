ALTER TABLE bank_connections ADD COLUMN new_accounts_receipt TEXT;
ALTER TABLE bank_accounts ADD COLUMN is_shared INTEGER NOT NULL DEFAULT 1 CHECK (is_shared IN (0, 1));
