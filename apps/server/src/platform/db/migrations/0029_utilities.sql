-- utilities/: a monthly utility-bill ledger. Electricity, gas, water,
-- rent, internet — the overheads the restaurant pays periodically. This
-- records each bill so every month's expenses are on the books.
--
-- Deliberately a PURE ledger, exactly like purchases and salaries: a bill
-- is NOT netted against sales, revenue, the cash drawer, or the Z-report.
-- Unlike those two it is scoped by MONTH, not by shift — a utility bill is
-- a monthly overhead, not a thing that happens on one shift.

-- The owner's own list of utility kinds (Electricity, Gas, Water, Rent,
-- Internet, …), managed under Setup. Its own list, like purchase
-- categories, so a new kind can be added without a code change.
CREATE TABLE utility_type (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL,
  active     INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE INDEX idx_utility_type_active ON utility_type (active);

-- One row per bill: one kind, one amount, for one month. A correction is a
-- VOID (voided = 1), not an edit, so the ledger is append-only and
-- reversible — the same shape purchases and salaries use.
--
-- billing_month (YYYY-MM) is the month the bill is FOR — what the monthly
-- expense view groups on. paid_on (YYYY-MM-DD) is when it was actually
-- paid; the two can differ (a July bill paid in August). payment_source_id
-- reuses the purchase "paid from" sources and is nullable, like a
-- purchase's.
CREATE TABLE utility_bill (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  utility_type_id   INTEGER NOT NULL REFERENCES utility_type (id),
  amount_minor      INTEGER NOT NULL,
  billing_month     TEXT NOT NULL,
  paid_on           TEXT NOT NULL,
  payment_source_id INTEGER REFERENCES purchase_source (id),
  note              TEXT,
  created_by        INTEGER NOT NULL REFERENCES user (id),
  created_at        TEXT NOT NULL,
  voided            INTEGER NOT NULL DEFAULT 0 CHECK (voided IN (0, 1)),
  voided_by         INTEGER REFERENCES user (id),
  voided_at         TEXT,
  void_reason       TEXT
);

CREATE INDEX idx_utility_bill_month ON utility_bill (billing_month);
CREATE INDEX idx_utility_bill_type ON utility_bill (utility_type_id);
CREATE INDEX idx_utility_bill_source ON utility_bill (payment_source_id);
