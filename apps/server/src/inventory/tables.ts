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

export interface InventoryTables {
  ingredient: IngredientTable;
  recipe_component: RecipeComponentTable;
}
