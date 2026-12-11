-- Initialize a new, dedicated D1 database. Apply migrations 0001–0003 next.
CREATE TABLE users (id TEXT PRIMARY KEY NOT NULL);
CREATE TABLE user_data (
  user_id TEXT PRIMARY KEY NOT NULL REFERENCES users(id),
  data_json TEXT NOT NULL, revision INTEGER NOT NULL,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE bank_connections (
  id TEXT PRIMARY KEY NOT NULL, user_id TEXT NOT NULL REFERENCES users(id),
  item_id TEXT NOT NULL UNIQUE, institution_id TEXT,
  institution_name TEXT, encrypted_access_token TEXT NOT NULL, token_iv TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, sync_cursor TEXT, last_synced_at TEXT
);
CREATE UNIQUE INDEX one_item_per_institution ON bank_connections(user_id, institution_id);
CREATE TABLE bank_accounts (
  id TEXT PRIMARY KEY NOT NULL, connection_id TEXT NOT NULL REFERENCES bank_connections(id),
  name TEXT NOT NULL, mask TEXT, type TEXT, subtype TEXT,
  current_balance REAL, available_balance REAL, balance_updated_at TEXT, currency TEXT
);
CREATE TABLE bank_transactions (
  id TEXT PRIMARY KEY NOT NULL, account_id TEXT NOT NULL REFERENCES bank_accounts(id),
  amount REAL NOT NULL, transaction_date TEXT NOT NULL, merchant_name TEXT,
  description TEXT, pending INTEGER NOT NULL, category TEXT,
  pending_transaction_id TEXT, currency TEXT
);
CREATE INDEX bank_transactions_account_date ON bank_transactions(account_id, transaction_date);
CREATE TABLE user_consents (
  id TEXT PRIMARY KEY NOT NULL, user_id TEXT NOT NULL REFERENCES users(id),
  consent_type TEXT NOT NULL, policy_version TEXT NOT NULL,
  granted_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, withdrawn_at TEXT, connection_id TEXT
);
CREATE TABLE security_audit_log (
  id TEXT PRIMARY KEY NOT NULL, user_id TEXT NOT NULL REFERENCES users(id),
  action TEXT NOT NULL, resource_type TEXT NOT NULL, resource_id TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE real_banking_settings (
  id INTEGER PRIMARY KEY CHECK(id=1), paid_enabled INTEGER NOT NULL CHECK(paid_enabled IN (0,1))
);
INSERT INTO real_banking_settings VALUES (1, 0);
CREATE TABLE real_banking_cooldowns (
  resource TEXT NOT NULL, action TEXT NOT NULL, expires_at INTEGER NOT NULL,
  PRIMARY KEY(resource, action)
);
CREATE TABLE real_live_balance_requests (
  id TEXT PRIMARY KEY NOT NULL, item_id TEXT NOT NULL, month TEXT NOT NULL, requested_at INTEGER NOT NULL
);
CREATE INDEX real_live_balance_month ON real_live_balance_requests(month,item_id);
CREATE INDEX real_live_balance_cooldown ON real_live_balance_requests(item_id,requested_at);
CREATE TABLE real_live_balance_snapshots (
  request_id TEXT PRIMARY KEY NOT NULL REFERENCES real_live_balance_requests(id),
  connection_id TEXT NOT NULL REFERENCES bank_connections(id) ON DELETE CASCADE,
  balances_json TEXT NOT NULL, retrieved_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE bank_balance_observations (
  id INTEGER PRIMARY KEY, account_id TEXT NOT NULL REFERENCES bank_accounts(id) ON DELETE CASCADE,
  current_balance REAL, available_balance REAL, currency TEXT,
  observed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TRIGGER remember_imported_account AFTER INSERT ON bank_accounts
BEGIN
  INSERT INTO bank_balance_observations(account_id,current_balance,available_balance,currency)
  VALUES(new.id,new.current_balance,new.available_balance,new.currency);
END;
CREATE TRIGGER remember_changed_balance AFTER UPDATE ON bank_accounts
WHEN old.current_balance IS NOT new.current_balance OR old.available_balance IS NOT new.available_balance
  OR old.currency IS NOT new.currency
BEGIN
  INSERT INTO bank_balance_observations(account_id,current_balance,available_balance,currency)
  VALUES(new.id,new.current_balance,new.available_balance,new.currency);
END;
CREATE TABLE bank_transaction_changes (
  id INTEGER PRIMARY KEY, account_id TEXT NOT NULL REFERENCES bank_accounts(id) ON DELETE CASCADE,
  transaction_id TEXT NOT NULL, version_json TEXT NOT NULL,
  operation TEXT NOT NULL, observed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TRIGGER remember_modified_transaction AFTER UPDATE ON bank_transactions
WHEN old.amount IS NOT new.amount OR old.transaction_date IS NOT new.transaction_date
  OR old.merchant_name IS NOT new.merchant_name OR old.description IS NOT new.description
  OR old.pending IS NOT new.pending OR old.category IS NOT new.category
  OR old.pending_transaction_id IS NOT new.pending_transaction_id OR old.currency IS NOT new.currency
BEGIN
  INSERT INTO bank_transaction_changes(account_id,transaction_id,version_json,operation)
  VALUES(old.account_id,old.id,json_object('amount',old.amount,'date',old.transaction_date,
    'merchant',old.merchant_name,'description',old.description,'pending',old.pending,
    'category',old.category,'pending_id',old.pending_transaction_id,'currency',old.currency),'modified');
END;
CREATE TRIGGER remember_removed_transaction AFTER DELETE ON bank_transactions
BEGIN
  INSERT INTO bank_transaction_changes(account_id,transaction_id,version_json,operation)
  VALUES(old.account_id,old.id,json_object('amount',old.amount,'date',old.transaction_date,
    'merchant',old.merchant_name,'description',old.description,'pending',old.pending,
    'category',old.category,'pending_id',old.pending_transaction_id,'currency',old.currency),'removed');
END;
