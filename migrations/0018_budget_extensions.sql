-- Overall budgets and one-month overrides. Existing category schedules stay in budgets.
CREATE TABLE budget_extensions (
  email TEXT NOT NULL REFERENCES profiles(email) ON DELETE CASCADE,
  category_id TEXT NOT NULL,
  from_month TEXT NOT NULL CHECK (from_month GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]'),
  period TEXT NOT NULL CHECK (period IN ('every_month', 'one_month')),
  amount_cents INTEGER CHECK (amount_cents IS NULL OR amount_cents BETWEEN 1 AND 1000000000),
  carry_over INTEGER NOT NULL DEFAULT 0 CHECK (carry_over IN (0, 1)),
  updated_at INTEGER NOT NULL,
  original_currency TEXT CHECK (original_currency IS NULL OR
    (length(original_currency) = 3 AND original_currency NOT GLOB '*[^A-Z]*')),
  original_cents INTEGER CHECK ((original_cents IS NULL) = (original_currency IS NULL)
    AND (original_cents IS NULL OR typeof(original_cents) = 'integer')),
  rate REAL CHECK ((rate IS NULL) = (original_currency IS NULL) AND (rate IS NULL OR rate > 0)),
  rate_source TEXT CHECK ((rate_source IS NULL) = (original_currency IS NULL)
    AND (rate_source IS NULL OR rate_source IN ('wise', 'frankfurter'))),
  rate_at INTEGER CHECK ((rate_at IS NULL) = (original_currency IS NULL)),
  CHECK (category_id = 'overall' OR period = 'one_month'),
  CHECK (period <> 'one_month' OR (amount_cents IS NOT NULL AND carry_over = 0)),
  PRIMARY KEY (email, category_id, from_month, period)
);

CREATE TRIGGER budget_extensions_top_level_spending
BEFORE INSERT ON budget_extensions
WHEN NEW.category_id <> 'overall' AND NOT EXISTS (
  SELECT 1 FROM categories c WHERE c.email = NEW.email AND c.id = NEW.category_id
    AND c.parent_id IS NULL AND c.kind = 'expense'
)
BEGIN
  SELECT RAISE(ABORT, 'CONSTRAINT: a budget goes on a top-level spending category');
END;

CREATE TRIGGER budget_extensions_typed_again
AFTER UPDATE OF amount_cents ON budget_extensions
WHEN OLD.amount_cents IS NOT NEW.amount_cents AND NEW.original_currency IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM conversions c WHERE c.email = NEW.email AND c.phase = 'converting'
)
BEGIN
  UPDATE budget_extensions SET original_currency = NULL, original_cents = NULL, rate = NULL,
    rate_source = NULL, rate_at = NULL
  WHERE email = NEW.email AND category_id = NEW.category_id
    AND from_month = NEW.from_month AND period = NEW.period;
END;
