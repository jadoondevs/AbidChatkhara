-- purchases/ rework: a purchase becomes ingredient-first.
--
-- A purchase is now one payment (a mode of payment) covering one or more
-- LINES: ingredient lines (ingredient + grams + cost — these raise stock,
-- recorded as stock_movement rows exactly as before) and/or free-form
-- "other" lines (a named non-stock spend — gas, packaging, repairs — money
-- only). The purchase's amount is the sum of its lines.
--
-- Partner and category are no longer asked for on new purchases. Their
-- columns are kept (so every historic purchase keeps its partner and
-- category, and the by-partner / by-category history still reads) but are
-- made NULLABLE, since new purchases carry neither. SQLite cannot drop a
-- NOT NULL constraint in place, so the table is rebuilt and every row
-- copied across unchanged.

-- Rebuild `purchase` with partner_id and purchase_category_id nullable.
CREATE TABLE purchase_new (
  id                   INTEGER PRIMARY KEY AUTOINCREMENT,
  shift_id             INTEGER REFERENCES shift (id),
  partner_id           INTEGER REFERENCES partner (id),
  purchase_category_id INTEGER REFERENCES purchase_category (id),
  description          TEXT,
  amount_minor         INTEGER NOT NULL,
  note                 TEXT,
  created_by           INTEGER NOT NULL REFERENCES user (id),
  created_at           TEXT NOT NULL,
  voided               INTEGER NOT NULL DEFAULT 0 CHECK (voided IN (0, 1)),
  voided_by            INTEGER REFERENCES user (id),
  voided_at            TEXT,
  void_reason          TEXT,
  payment_source_id    INTEGER REFERENCES purchase_source (id)
);

INSERT INTO purchase_new (
  id, shift_id, partner_id, purchase_category_id, description, amount_minor, note,
  created_by, created_at, voided, voided_by, voided_at, void_reason, payment_source_id
)
SELECT
  id, shift_id, partner_id, purchase_category_id, description, amount_minor, note,
  created_by, created_at, voided, voided_by, voided_at, void_reason, payment_source_id
FROM purchase;

DROP TABLE purchase;
ALTER TABLE purchase_new RENAME TO purchase;

CREATE INDEX idx_purchase_shift ON purchase (shift_id);
CREATE INDEX idx_purchase_partner ON purchase (partner_id);
CREATE INDEX idx_purchase_category ON purchase (purchase_category_id);
CREATE INDEX idx_purchase_created ON purchase (created_at);
CREATE INDEX idx_purchase_payment_source ON purchase (payment_source_id);

-- A non-stock ("other") line of a purchase: a named spend with an amount,
-- no ingredient and no grams. Ingredient lines are not stored here — they
-- live in stock_movement (reason 'purchase'), which already carries their
-- grams and cost. The purchase's amount is the sum of both kinds.
CREATE TABLE purchase_other_line (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  purchase_id  INTEGER NOT NULL REFERENCES purchase (id),
  description  TEXT NOT NULL,
  amount_minor INTEGER NOT NULL CHECK (amount_minor > 0)
);

CREATE INDEX idx_purchase_other_line_purchase ON purchase_other_line (purchase_id);
