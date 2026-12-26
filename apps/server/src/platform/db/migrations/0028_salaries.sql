-- salaries/: a daily staff-wage ledger. The restaurant pays most of its
-- staff a daily wage; this records each payout — who was paid, how much,
-- which shift it fell under and where the money came from — so a shift or
-- a date range can be totalled without a notebook.
--
-- Deliberately a PURE ledger, exactly like purchases: a salary payment is
-- NOT netted against sales, revenue, the cash drawer, or the Z-report (by
-- request). It is scoped by shift_id, like an order, so "this shift's
-- wages" is correct across midnight and reuses the same shift/date
-- reporting.

-- The workers the restaurant pays — cooks, cleaners, helpers. Separate on
-- purpose from `user` (who signs in to the till) and from `person` (whose
-- meals are tracked): a cook who never touches the POS and never eats here
-- is still paid, so they live on their own list, managed under Setup.
--
-- daily_rate_minor is the worker's standing daily wage: it pre-fills the
-- amount on the salary form, which stays editable for a half-day or an
-- advance. Stored in paisa, like every other money column.
CREATE TABLE worker (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  name             TEXT NOT NULL,
  daily_rate_minor INTEGER NOT NULL DEFAULT 0,
  active           INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  sort_order       INTEGER NOT NULL DEFAULT 0,
  created_at       TEXT NOT NULL
);

CREATE INDEX idx_worker_active ON worker (active);

-- One row per payout: one worker, one amount. A correction is a VOID
-- (voided = 1), not an edit, so the ledger is append-only and history is
-- never rewritten — the same reversible shape purchases use.
--
-- payment_source_id reuses the purchase "paid from" sources (Cash drawer,
-- a partner who fronted it): the restaurant already configures those, and
-- a wage comes out of the same places a purchase does. Nullable, like a
-- purchase's — a payout can be saved without one.
CREATE TABLE salary_payment (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  shift_id          INTEGER REFERENCES shift (id),
  worker_id         INTEGER NOT NULL REFERENCES worker (id),
  amount_minor      INTEGER NOT NULL,
  payment_source_id INTEGER REFERENCES purchase_source (id),
  note              TEXT,
  created_by        INTEGER NOT NULL REFERENCES user (id),
  created_at        TEXT NOT NULL,
  voided            INTEGER NOT NULL DEFAULT 0 CHECK (voided IN (0, 1)),
  voided_by         INTEGER REFERENCES user (id),
  voided_at         TEXT,
  void_reason       TEXT
);

CREATE INDEX idx_salary_payment_shift ON salary_payment (shift_id);
CREATE INDEX idx_salary_payment_worker ON salary_payment (worker_id);
CREATE INDEX idx_salary_payment_created ON salary_payment (created_at);
CREATE INDEX idx_salary_payment_source ON salary_payment (payment_source_id);
