import type { Generated } from 'kysely';

/** An ingredient the restaurant buys and consumes, tracked in grams.
 * Managed under Setup; see migration 0030. */
export interface IngredientTable {
  id: Generated<number>;
  name: string;
  unit: string;
  active: number;
  sort_order: number;
  created_at: string;
  /** Reorder threshold in grams; 0 means no low-stock alert (see 0033). */
  par_grams: Generated<number>;
}

/** One line of a dish's recipe: item_id uses `grams` of ingredient_id. At
 * most one row per (item, ingredient). A recipe is configuration, edited in
 * place — not an append-only ledger. */
export interface RecipeComponentTable {
  id: Generated<number>;
  item_id: number;
  ingredient_id: number;
  grams: number;
}

/** One append-only change to an ingredient's stock, in grams. Positive
 * adds (intake from a purchase), negative removes (consumption, or a void
 * reversing an earlier intake). See migration 0031. */
export interface StockMovementTable {
  id: Generated<number>;
  ingredient_id: number;
  grams: number;
  cost_minor: number;
  reason: string;
  ref_type: string | null;
  ref_id: number | null;
  note: string | null;
  created_by: number;
  created_at: string;
}

export interface InventoryTables {
  ingredient: IngredientTable;
  recipe_component: RecipeComponentTable;
  stock_movement: StockMovementTable;
}
