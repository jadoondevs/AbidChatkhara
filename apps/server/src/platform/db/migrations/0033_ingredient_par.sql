-- inventory/ low-stock alerts: a reorder threshold ("par level") per
-- ingredient, in grams. When stock on hand falls below it the ingredient
-- is flagged as running low — a signal for what to buy, never a block.
--
-- Zero means "no par set" (no alert), so existing ingredients default to
-- off and only the ones the owner sets a level for are watched.
ALTER TABLE ingredient ADD COLUMN par_grams INTEGER NOT NULL DEFAULT 0;
