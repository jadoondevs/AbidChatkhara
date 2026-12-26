import type { Kysely } from 'kysely';
import { recordAudit } from '../identity/audit.js';
import type { ActorContext } from '../identity/service.js';
import type { Database } from '../platform/db/types.js';

/**
 * Inventory, phase 1: the ingredients the restaurant buys and the recipes
 * that say how much of each a dish uses.
 *
 * This phase is the recipe book — no stock is moved yet. Ingredients are a
 * configurable list like any other; a recipe is configuration (edited in
 * place), not an append-only ledger, because it describes how a dish is
 * made now, not a history of events. Later phases read these tables to take
 * stock up from purchases and down when a bill is paid.
 */

// ---------------------------------------------------------------------
// Ingredients (configured under Setup, the owner's own list)
// ---------------------------------------------------------------------

export interface IngredientSummary {
  readonly id: number;
  readonly name: string;
  readonly unit: string;
  readonly active: boolean;
  readonly sortOrder: number;
  readonly createdAt: string;
}

interface IngredientRow {
  id: number;
  name: string;
  unit: string;
  active: number;
  sort_order: number;
  created_at: string;
}

function toIngredientSummary(row: IngredientRow): IngredientSummary {
  return { id: row.id, name: row.name, unit: row.unit, active: row.active === 1, sortOrder: row.sort_order, createdAt: row.created_at };
}

export async function createIngredient(
  db: Kysely<Database>,
  input: { name: string; unit?: string | undefined; sortOrder?: number | undefined },
  actor: ActorContext,
): Promise<IngredientSummary> {
  if (!input.name.trim()) throw new Error('an ingredient needs a name');
  const unit = input.unit?.trim() ? input.unit.trim() : 'g';
  const now = new Date().toISOString();
  const max = await db.selectFrom('ingredient').select(db.fn.max('sort_order').as('max')).executeTakeFirst();
  const sortOrder = input.sortOrder ?? (max?.max ?? 0) + 1;
  const row = await db
    .insertInto('ingredient')
    .values({ name: input.name.trim(), unit, active: 1, sort_order: sortOrder, created_at: now })
    .returningAll()
    .executeTakeFirstOrThrow();
  const summary = toIngredientSummary(row);
  await recordAudit(db, {
    actorId: actor.actorId,
    terminalId: actor.terminalId,
    action: 'ingredient.create',
    entity: 'ingredient',
    entityId: row.id,
    after: summary,
  });
  return summary;
}

export async function listIngredients(db: Kysely<Database>, opts: { includeInactive?: boolean | undefined } = {}): Promise<IngredientSummary[]> {
  let query = db.selectFrom('ingredient').selectAll();
  if (!opts.includeInactive) query = query.where('active', '=', 1);
  const rows = await query.orderBy('sort_order', 'asc').orderBy('name', 'asc').execute();
  return rows.map(toIngredientSummary);
}

export async function renameIngredient(db: Kysely<Database>, id: number, name: string, actor: ActorContext): Promise<IngredientSummary> {
  if (!name.trim()) throw new Error('an ingredient needs a name');
  const before = await db.selectFrom('ingredient').selectAll().where('id', '=', id).executeTakeFirst();
  if (!before) throw new Error(`ingredient ${id} not found`);
  const after = await db.updateTable('ingredient').set({ name: name.trim() }).where('id', '=', id).returningAll().executeTakeFirstOrThrow();
  await recordAudit(db, {
    actorId: actor.actorId,
    terminalId: actor.terminalId,
    action: 'ingredient.rename',
    entity: 'ingredient',
    entityId: id,
    before: toIngredientSummary(before),
    after: toIngredientSummary(after),
  });
  return toIngredientSummary(after);
}

export async function setIngredientActive(db: Kysely<Database>, id: number, active: boolean, actor: ActorContext): Promise<IngredientSummary> {
  const before = await db.selectFrom('ingredient').selectAll().where('id', '=', id).executeTakeFirst();
  if (!before) throw new Error(`ingredient ${id} not found`);
  const after = await db.updateTable('ingredient').set({ active: active ? 1 : 0 }).where('id', '=', id).returningAll().executeTakeFirstOrThrow();
  await recordAudit(db, {
    actorId: actor.actorId,
    terminalId: actor.terminalId,
    action: active ? 'ingredient.reactivate' : 'ingredient.deactivate',
    entity: 'ingredient',
    entityId: id,
    before: toIngredientSummary(before),
    after: toIngredientSummary(after),
  });
  return toIngredientSummary(after);
}

export type IngredientRemoval = 'deleted' | 'retired';

/** Delete-or-retire an ingredient: deleted if no recipe references it,
 * retired otherwise, so an ingredient used in a recipe leaves the picker
 * but stays attached to the recipes that reference it. (Later phases also
 * keep it for its stock history.) */
export async function deleteIngredient(db: Kysely<Database>, id: number, actor: ActorContext): Promise<IngredientRemoval> {
  return db.transaction().execute(async (trx) => {
    const ingredient = await trx.selectFrom('ingredient').selectAll().where('id', '=', id).executeTakeFirst();
    if (!ingredient) throw new Error(`ingredient ${id} not found`);

    const used = (await trx.selectFrom('recipe_component').select('id').where('ingredient_id', '=', id).limit(1).executeTakeFirst()) !== undefined;
    if (used) {
      if (ingredient.active === 0) return 'retired';
      await trx.updateTable('ingredient').set({ active: 0 }).where('id', '=', id).execute();
      await recordAudit(trx, {
        actorId: actor.actorId,
        terminalId: actor.terminalId,
        action: 'ingredient.retire',
        entity: 'ingredient',
        entityId: id,
        before: toIngredientSummary(ingredient),
        after: toIngredientSummary({ ...ingredient, active: 0 }),
      });
      return 'retired';
    }

    await recordAudit(trx, {
      actorId: actor.actorId,
      terminalId: actor.terminalId,
      action: 'ingredient.delete',
      entity: 'ingredient',
      entityId: id,
      before: toIngredientSummary(ingredient),
    });
    await trx.deleteFrom('ingredient').where('id', '=', id).execute();
    return 'deleted';
  });
}

// ---------------------------------------------------------------------
// Recipes
// ---------------------------------------------------------------------

export interface RecipeComponentSummary {
  readonly ingredientId: number;
  readonly ingredientName: string;
  readonly unit: string;
  readonly grams: number;
  /** False once the ingredient has been retired — the recipe still shows it
   * so the figure is not silently lost, flagged so it can be cleaned up. */
  readonly ingredientActive: boolean;
}

interface RecipeJoinedRow {
  ingredient_id: number;
  ingredient_name: string;
  unit: string;
  grams: number;
  ingredient_active: number;
}

function toRecipeComponentSummary(row: RecipeJoinedRow): RecipeComponentSummary {
  return { ingredientId: row.ingredient_id, ingredientName: row.ingredient_name, unit: row.unit, grams: row.grams, ingredientActive: row.ingredient_active === 1 };
}

/** The recipe for one dish: its ingredient components, in grams. */
export async function getRecipe(db: Kysely<Database>, itemId: number): Promise<RecipeComponentSummary[]> {
  const rows = await db
    .selectFrom('recipe_component')
    .innerJoin('ingredient', 'ingredient.id', 'recipe_component.ingredient_id')
    .select([
      'recipe_component.ingredient_id as ingredient_id',
      'ingredient.name as ingredient_name',
      'ingredient.unit as unit',
      'recipe_component.grams as grams',
      'ingredient.active as ingredient_active',
    ])
    .where('recipe_component.item_id', '=', itemId)
    .orderBy('ingredient.sort_order', 'asc')
    .orderBy('ingredient.name', 'asc')
    .execute();
  return rows.map((row) => toRecipeComponentSummary(row as RecipeJoinedRow));
}

/** How many ingredient components each item has — drives the "recipe book"
 * overview so you can see at a glance which dishes are reciped. */
export async function recipeCounts(db: Kysely<Database>): Promise<{ itemId: number; componentCount: number }[]> {
  const rows = await db
    .selectFrom('recipe_component')
    .select((eb) => ['recipe_component.item_id as item_id', eb.fn.count<number>('recipe_component.id').as('component_count')])
    .groupBy('recipe_component.item_id')
    .execute();
  return rows.map((row) => ({ itemId: row.item_id, componentCount: Number(row.component_count) }));
}

/** Add or update one ingredient in a dish's recipe (upsert on the
 * (item, ingredient) pair). A recipe is configuration, so this is an edit
 * in place, not a ledger append. */
export async function setRecipeComponent(
  db: Kysely<Database>,
  input: { itemId: number; ingredientId: number; grams: number },
  actor: ActorContext,
): Promise<RecipeComponentSummary[]> {
  if (!Number.isInteger(input.grams) || input.grams <= 0) throw new Error('grams must be a whole number greater than zero');

  const item = await db.selectFrom('item').select('id').where('id', '=', input.itemId).executeTakeFirst();
  if (!item) throw new Error(`item ${input.itemId} not found`);
  const ingredient = await db.selectFrom('ingredient').select(['id', 'active']).where('id', '=', input.ingredientId).executeTakeFirst();
  if (!ingredient) throw new Error(`ingredient ${input.ingredientId} not found`);
  if (ingredient.active === 0) throw new Error('that ingredient is no longer active');

  const existing = await db
    .selectFrom('recipe_component')
    .select(['id', 'grams'])
    .where('item_id', '=', input.itemId)
    .where('ingredient_id', '=', input.ingredientId)
    .executeTakeFirst();

  if (existing) {
    await db.updateTable('recipe_component').set({ grams: input.grams }).where('id', '=', existing.id).execute();
  } else {
    await db.insertInto('recipe_component').values({ item_id: input.itemId, ingredient_id: input.ingredientId, grams: input.grams }).execute();
  }

  await recordAudit(db, {
    actorId: actor.actorId,
    terminalId: actor.terminalId,
    action: existing ? 'recipe_component.update' : 'recipe_component.add',
    entity: 'item',
    entityId: input.itemId,
    before: existing ? { ingredientId: input.ingredientId, grams: existing.grams } : undefined,
    after: { ingredientId: input.ingredientId, grams: input.grams },
  });

  return getRecipe(db, input.itemId);
}

/** Remove one ingredient from a dish's recipe. */
export async function removeRecipeComponent(
  db: Kysely<Database>,
  input: { itemId: number; ingredientId: number },
  actor: ActorContext,
): Promise<RecipeComponentSummary[]> {
  const existing = await db
    .selectFrom('recipe_component')
    .select(['id', 'grams'])
    .where('item_id', '=', input.itemId)
    .where('ingredient_id', '=', input.ingredientId)
    .executeTakeFirst();
  if (!existing) throw new Error('that ingredient is not in this recipe');

  await db.deleteFrom('recipe_component').where('id', '=', existing.id).execute();
  await recordAudit(db, {
    actorId: actor.actorId,
    terminalId: actor.terminalId,
    action: 'recipe_component.remove',
    entity: 'item',
    entityId: input.itemId,
    before: { ingredientId: input.ingredientId, grams: existing.grams },
  });
  return getRecipe(db, input.itemId);
}
