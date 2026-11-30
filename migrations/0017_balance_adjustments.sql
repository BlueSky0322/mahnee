-- Account reconciliations change the running balance without changing the opening
-- balance or classifying the difference as income, spending or a transfer.
CREATE TABLE balance_adjustments (
  email TEXT NOT NULL REFERENCES profiles(email) ON DELETE CASCADE,
  id TEXT NOT NULL CHECK (length(id) = 17 AND substr(id, 1, 1) = 'j'),
  account_id TEXT NOT NULL,
  import_id TEXT,
  amount_cents INTEGER NOT NULL CHECK (typeof(amount_cents) = 'integer' AND abs(amount_cents) <= 3007149254740991),
  date TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  original_currency TEXT, original_cents INTEGER, rate REAL, rate_source TEXT,
  rate_at INTEGER, rate_day TEXT,
  PRIMARY KEY (email, id),
  FOREIGN KEY (email, account_id) REFERENCES accounts(email, id)
);
CREATE INDEX balance_adjustments_account ON balance_adjustments(email, account_id, date DESC, created_at DESC, id DESC);
CREATE INDEX balance_adjustments_date ON balance_adjustments(email, date, id);

-- MAX_ADJUSTMENTS_TOTAL_CENTS in shared/ledger.ts reserves the rest of the safe
-- range for ordinary entries across all accounts and scheduled forecasts.
CREATE TRIGGER adjustments_total_on_add BEFORE INSERT ON balance_adjustments
WHEN abs(NEW.amount_cents) > 3007149254740991 - COALESCE((
  SELECT SUM(abs(amount_cents)) FROM balance_adjustments WHERE email = NEW.email
), 0)
BEGIN
  SELECT RAISE(ABORT, 'Balance adjustment limit');
END;

-- Currency conversion validates the full set of new amounts before its atomic swap.
CREATE TRIGGER adjustments_amount_immutable BEFORE UPDATE OF amount_cents ON balance_adjustments
WHEN NOT EXISTS (SELECT 1 FROM conversions WHERE email = NEW.email AND phase = 'converting')
BEGIN
  SELECT RAISE(ABORT, 'Balance adjustments cannot be edited');
END;

CREATE TRIGGER adjustments_import_on_add BEFORE INSERT ON balance_adjustments
WHEN NEW.import_id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM imports WHERE email = NEW.email AND id = NEW.import_id)
BEGIN
  SELECT RAISE(ABORT, 'Import not found');
END;
CREATE TRIGGER adjustments_import_on_delete AFTER DELETE ON imports
BEGIN
  UPDATE balance_adjustments SET import_id = NULL WHERE email = OLD.email AND import_id = OLD.id;
END;
CREATE INDEX adjustments_import ON balance_adjustments(email, import_id) WHERE import_id IS NOT NULL;

-- A shared chronological projection for account registers and backups.
CREATE VIEW account_ledger_rows AS
SELECT email, id, kind, account_id, to_account_id, amount_cents, category_id, payee,
       note, date, time, created_at, recurring_id, recurring_due, to_check,
       original_currency, original_cents, rate, rate_source, rate_at, rate_day, import_id FROM transactions
UNION ALL
SELECT email, id, 'adjustment', account_id, NULL, amount_cents, NULL, NULL, NULL, date,
       NULL, created_at, NULL, NULL, 0, original_currency, original_cents, rate,
       rate_source, rate_at, rate_day, import_id FROM balance_adjustments;
