-- inventory/: the first phase of stock tracking — the ingredients the
-- restaurant buys and the recipes that say how much of each a dish uses.
-- No stock movement yet: this phase is the recipe book. Later phases add
-- intake from purchases, automatic deduction when a bill is paid, and
-- adjustments, all reading these two tables.

-- The ingredients bought and consumed — granular, as the kitchen buys them
-- (biryani chicken, bbq leg/chest, bbq boneless, tawa leg/chest, rice, oil
-- …). Managed under Setup. Quantities are tracked in grams; `unit` is kept
-- for display and future flexibility but defaults to grams.
CREATE TABLE ingredient (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL,
  unit       TEXT NOT NULL DEFAULT 'g',
  active     INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE INDEX idx_ingredient_active ON ingredient (active);

-- One line of a recipe: a dish (menu item) uses this many grams of this
-- ingredient. A dish has many components; at most one row per
-- (item, ingredient) pair. Changing a recipe is an ordinary edit here —
-- unlike the money ledgers, a recipe is configuration, not history, so it
-- is updated in place. Grams are a positive integer (no floats, same
-- discipline as paisa for money).
CREATE TABLE recipe_component (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id       INTEGER NOT NULL REFERENCES item (id),
  ingredient_id INTEGER NOT NULL REFERENCES ingredient (id),
  grams         INTEGER NOT NULL CHECK (grams > 0),
  UNIQUE (item_id, ingredient_id)
);

CREATE INDEX idx_recipe_component_item ON recipe_component (item_id);
CREATE INDEX idx_recipe_component_ingredient ON recipe_component (ingredient_id);
