-- inventory/ phase 2: the stock-movement ledger.
--
-- Every change to an ingredient's stock is one append-only row here. Stock
-- comes IN from purchases (a purchase can carry stock lines: ingredient +
-- grams + what that ingredient cost), and in later phases goes OUT when a
-- bill is paid and the recipe is consumed. A correction is never an edit: a
-- void inserts a counter-movement, so the running total is always the sum
-- of every row and the history stays intact.
--
-- An ingredient's stock on hand is SUM(grams) over its movements. Money
-- spent on an ingredient is SUM(cost_minor) over its intake (grams > 0).
-- Quantities are grams (integers), matching recipes; money is paisa.

CREATE TABLE stock_movement (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  ingredient_id INTEGER NOT NULL REFERENCES ingredient (id),
  -- Signed: positive adds stock (intake), negative removes it (consumption,
  -- or a void of an earlier intake). Never zero.
  grams         INTEGER NOT NULL CHECK (grams <> 0),
  -- The money this movement is worth, in paisa. Intake carries the cost of
  -- that ingredient on the purchase; consumption carries 0.
  cost_minor    INTEGER NOT NULL DEFAULT 0,
  -- Why the stock moved: 'purchase' (intake), 'purchase_void' (reversing
  -- an intake). Later phases add 'consumption' and 'adjustment'.
  reason        TEXT NOT NULL,
  -- What the movement came from, for linking and reversal, e.g. the
  -- purchase it belongs to: ref_type 'purchase', ref_id the purchase id.
  ref_type      TEXT,
  ref_id        INTEGER,
  note          TEXT,
  created_by    INTEGER NOT NULL REFERENCES user (id),
  created_at    TEXT NOT NULL
);

CREATE INDEX idx_stock_movement_ingredient ON stock_movement (ingredient_id);
CREATE INDEX idx_stock_movement_ref ON stock_movement (ref_type, ref_id);
CREATE INDEX idx_stock_movement_created_at ON stock_movement (created_at);
