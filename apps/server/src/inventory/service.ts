import { divideBy, isNegative, mulQty, ratio, sub, sum, type Paisa } from '@pos/shared';
import type { Kysely, Transaction } from 'kysely';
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
  /** Reorder threshold in grams; 0 means no low-stock alert. */
  readonly parGrams: number;
}

interface IngredientRow {
  id: number;
  name: string;
  unit: string;
  active: number;
  sort_order: number;
  created_at: string;
  par_grams: number;
}

function toIngredientSummary(row: IngredientRow): IngredientSummary {
  return { id: row.id, name: row.name, unit: row.unit, active: row.active === 1, sortOrder: row.sort_order, createdAt: row.created_at, parGrams: row.par_grams };
}

export async function createIngredient(
  db: Kysely<Database>,
  input: { name: string; unit?: string | undefined; sortOrder?: number | undefined; parGrams?: number | undefined },
  actor: ActorContext,
): Promise<IngredientSummary> {
  if (!input.name.trim()) throw new Error('an ingredient needs a name');
  if (input.parGrams !== undefined && (!Number.isInteger(input.parGrams) || input.parGrams < 0)) throw new Error('a par level cannot be negative');
  const unit = input.unit?.trim() ? input.unit.trim() : 'g';
  const now = new Date().toISOString();
  const max = await db.selectFrom('ingredient').select(db.fn.max('sort_order').as('max')).executeTakeFirst();
  const sortOrder = input.sortOrder ?? (max?.max ?? 0) + 1;
  const row = await db
    .insertInto('ingredient')
    .values({ name: input.name.trim(), unit, active: 1, sort_order: sortOrder, created_at: now, par_grams: input.parGrams ?? 0 })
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

/** Set an ingredient's reorder threshold (par level) in grams; 0 turns the
 * low-stock alert off. */
export async function setIngredientPar(db: Kysely<Database>, id: number, parGrams: number, actor: ActorContext): Promise<IngredientSummary> {
  if (!Number.isInteger(parGrams) || parGrams < 0) throw new Error('a par level cannot be negative');
  const before = await db.selectFrom('ingredient').selectAll().where('id', '=', id).executeTakeFirst();
  if (!before) throw new Error(`ingredient ${id} not found`);
  const after = await db.updateTable('ingredient').set({ par_grams: parGrams }).where('id', '=', id).returningAll().executeTakeFirstOrThrow();
  await recordAudit(db, {
    actorId: actor.actorId,
    terminalId: actor.terminalId,
    action: 'ingredient.set_par',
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

// ---------------------------------------------------------------------
// Stock movements (phase 2): stock in from purchases, reversible by void
// ---------------------------------------------------------------------

/** A stock movement writes a non-null `created_by`, so it needs a real
 * user — the same shape purchases/salaries use for their ledger rows. */
export interface StockActor {
  readonly actorId: number;
  readonly terminalId: string;
}

/** One ingredient's intake on a purchase: how many grams came in, and what
 * that ingredient cost (the per-item cost, the breakdown of the purchase's
 * money). Grams are a positive whole number; cost is paisa and may be zero. */
export interface StockLineInput {
  readonly ingredientId: number;
  readonly grams: number;
  readonly costMinor: Paisa;
}

/**
 * Record the stock that came in on a purchase: one append-only movement per
 * line, reason 'purchase', linked back to the purchase so a void can
 * reverse it. Runs inside the purchase's own transaction so money and stock
 * land together or not at all.
 */
export async function recordPurchaseStockIntake(
  trx: Transaction<Database>,
  purchaseId: number,
  lines: readonly StockLineInput[],
  actor: StockActor,
): Promise<void> {
  if (lines.length === 0) return;

  const now = new Date().toISOString();
  // Guard every line before writing any, so a bad line rejects the whole
  // intake rather than leaving half of it recorded.
  const seen = new Set<number>();
  for (const line of lines) {
    if (!Number.isInteger(line.grams) || line.grams <= 0) throw new Error('a stock line needs grams greater than zero');
    if (!Number.isInteger(line.costMinor) || line.costMinor < 0) throw new Error('a stock line cost cannot be negative');
    if (seen.has(line.ingredientId)) throw new Error('the same ingredient appears twice in one purchase');
    seen.add(line.ingredientId);
    const ingredient = await trx.selectFrom('ingredient').select(['id', 'active']).where('id', '=', line.ingredientId).executeTakeFirst();
    if (!ingredient) throw new Error(`ingredient ${line.ingredientId} not found`);
    if (ingredient.active === 0) throw new Error('that ingredient is no longer active');
  }

  for (const line of lines) {
    await trx
      .insertInto('stock_movement')
      .values({
        ingredient_id: line.ingredientId,
        grams: line.grams,
        cost_minor: line.costMinor,
        reason: 'purchase',
        ref_type: 'purchase',
        ref_id: purchaseId,
        note: null,
        created_by: actor.actorId,
        created_at: now,
      })
      .execute();
  }

  await recordAudit(trx, {
    actorId: actor.actorId,
    terminalId: actor.terminalId,
    action: 'stock.intake',
    entity: 'purchase',
    entityId: purchaseId,
    after: { lines: lines.map((l) => ({ ingredientId: l.ingredientId, grams: l.grams, costMinor: l.costMinor })) },
  });
}

/**
 * Reverse the stock a purchase brought in, when the purchase is voided. For
 * each intake movement, insert a counter-movement (negative grams, negative
 * cost, reason 'purchase_void') so the running total returns to where it was
 * and the history keeps both sides. Idempotent via the purchase's own
 * double-void guard.
 */
export async function reversePurchaseStock(trx: Transaction<Database>, purchaseId: number, actor: StockActor): Promise<void> {
  const intake = await trx
    .selectFrom('stock_movement')
    .select(['ingredient_id', 'grams', 'cost_minor'])
    .where('ref_type', '=', 'purchase')
    .where('ref_id', '=', purchaseId)
    .where('reason', '=', 'purchase')
    .execute();
  if (intake.length === 0) return;

  const now = new Date().toISOString();
  for (const movement of intake) {
    await trx
      .insertInto('stock_movement')
      .values({
        ingredient_id: movement.ingredient_id,
        grams: -movement.grams,
        cost_minor: -movement.cost_minor,
        reason: 'purchase_void',
        ref_type: 'purchase',
        ref_id: purchaseId,
        note: null,
        created_by: actor.actorId,
        created_at: now,
      })
      .execute();
  }

  await recordAudit(trx, {
    actorId: actor.actorId,
    terminalId: actor.terminalId,
    action: 'stock.intake_reverse',
    entity: 'purchase',
    entityId: purchaseId,
    before: { lines: intake.map((m) => ({ ingredientId: m.ingredient_id, grams: m.grams, costMinor: m.cost_minor })) },
  });
}

/** The stock lines recorded on one purchase (its live intake), for showing
 * on the purchase. Excludes the reversing movements. */
export interface PurchaseStockLine {
  readonly ingredientId: number;
  readonly ingredientName: string;
  readonly grams: number;
  readonly costMinor: Paisa;
}

/** The live stock lines of many purchases at once, grouped by purchase id —
 * so a purchase list can show each row's intake without an N+1 query. */
export async function getStockLinesByPurchase(db: Kysely<Database>, purchaseIds: readonly number[]): Promise<Map<number, PurchaseStockLine[]>> {
  const result = new Map<number, PurchaseStockLine[]>();
  if (purchaseIds.length === 0) return result;
  const rows = await db
    .selectFrom('stock_movement')
    .innerJoin('ingredient', 'ingredient.id', 'stock_movement.ingredient_id')
    .select([
      'stock_movement.ref_id as ref_id',
      'stock_movement.ingredient_id as ingredient_id',
      'ingredient.name as ingredient_name',
      'stock_movement.grams as grams',
      'stock_movement.cost_minor as cost_minor',
    ])
    .where('stock_movement.ref_type', '=', 'purchase')
    .where('stock_movement.reason', '=', 'purchase')
    .where('stock_movement.ref_id', 'in', purchaseIds)
    .orderBy('ingredient.sort_order', 'asc')
    .orderBy('ingredient.name', 'asc')
    .execute();
  for (const row of rows) {
    const list = result.get(row.ref_id as number) ?? [];
    list.push({ ingredientId: row.ingredient_id, ingredientName: row.ingredient_name, grams: row.grams, costMinor: row.cost_minor as Paisa });
    result.set(row.ref_id as number, list);
  }
  return result;
}

export async function getPurchaseStockLines(db: Kysely<Database>, purchaseId: number): Promise<PurchaseStockLine[]> {
  const rows = await db
    .selectFrom('stock_movement')
    .innerJoin('ingredient', 'ingredient.id', 'stock_movement.ingredient_id')
    .select(['stock_movement.ingredient_id as ingredient_id', 'ingredient.name as ingredient_name', 'stock_movement.grams as grams', 'stock_movement.cost_minor as cost_minor'])
    .where('stock_movement.ref_type', '=', 'purchase')
    .where('stock_movement.ref_id', '=', purchaseId)
    .where('stock_movement.reason', '=', 'purchase')
    .orderBy('ingredient.sort_order', 'asc')
    .orderBy('ingredient.name', 'asc')
    .execute();
  return rows.map((row) => ({ ingredientId: row.ingredient_id, ingredientName: row.ingredient_name, grams: row.grams, costMinor: row.cost_minor as Paisa }));
}

/** Stock on hand for every ingredient: the net grams over all its
 * movements. Negative is possible and is shown (warn-only) — it never
 * blocks anything. Retired ingredients with stock are still listed. */
export interface StockOnHandLine {
  readonly ingredientId: number;
  readonly ingredientName: string;
  readonly unit: string;
  readonly active: boolean;
  readonly grams: number;
  /** Reorder threshold in grams; 0 means no alert is set. */
  readonly parGrams: number;
  /** True when a par level is set (>0) and stock has fallen to or below it. */
  readonly low: boolean;
}

export async function stockOnHand(db: Kysely<Database>): Promise<StockOnHandLine[]> {
  const rows = await db
    .selectFrom('ingredient')
    .leftJoin('stock_movement', 'stock_movement.ingredient_id', 'ingredient.id')
    .select((eb) => [
      'ingredient.id as ingredient_id',
      'ingredient.name as ingredient_name',
      'ingredient.unit as unit',
      'ingredient.active as active',
      'ingredient.par_grams as par_grams',
      eb.fn.coalesce(eb.fn.sum('stock_movement.grams'), eb.lit(0)).as('grams'),
    ])
    .groupBy(['ingredient.id', 'ingredient.name', 'ingredient.unit', 'ingredient.active', 'ingredient.par_grams'])
    .orderBy('ingredient.sort_order', 'asc')
    .orderBy('ingredient.name', 'asc')
    .execute();
  return rows.map((row) => {
    const grams = Number(row.grams);
    const parGrams = Number(row.par_grams);
    return {
      ingredientId: row.ingredient_id,
      ingredientName: row.ingredient_name,
      unit: row.unit,
      active: row.active === 1,
      grams,
      parGrams,
      low: parGrams > 0 && grams <= parGrams,
    };
  });
}

/**
 * "What came in" over a shift or a date range: per ingredient, the grams
 * taken in and the money spent on it, plus the totals. Built from stock
 * received with a cost (reason 'purchase' — now the inventory-side receipt),
 * net of any historic purchase reversal (reason 'purchase_void'), so a fully
 * reversed intake nets to zero.
 */
export interface StockIntakeLine {
  readonly ingredientId: number;
  readonly ingredientName: string;
  readonly grams: number;
  readonly costMinor: Paisa;
}

export interface StockIntakeReport {
  readonly totalCostMinor: Paisa;
  readonly byIngredient: StockIntakeLine[];
}

export async function stockIntakeReport(
  db: Kysely<Database>,
  opts: { fromInclusive?: string | undefined; toExclusive?: string | undefined } = {},
): Promise<StockIntakeReport> {
  let query = db
    .selectFrom('stock_movement')
    .innerJoin('ingredient', 'ingredient.id', 'stock_movement.ingredient_id')
    .where('stock_movement.reason', 'in', ['purchase', 'purchase_void']);
  if (opts.fromInclusive) query = query.where('stock_movement.created_at', '>=', opts.fromInclusive);
  if (opts.toExclusive) query = query.where('stock_movement.created_at', '<', opts.toExclusive);

  const rows = await query
    .select((eb) => [
      'stock_movement.ingredient_id as ingredient_id',
      'ingredient.name as ingredient_name',
      eb.fn.coalesce(eb.fn.sum('stock_movement.grams'), eb.lit(0)).as('grams'),
      eb.fn.coalesce(eb.fn.sum('stock_movement.cost_minor'), eb.lit(0)).as('cost_minor'),
    ])
    .groupBy(['stock_movement.ingredient_id', 'ingredient.name'])
    .execute();

  // A fully voided intake nets to zero grams and zero cost — drop those so
  // the view shows only stock that actually came in and stayed.
  const byIngredient: StockIntakeLine[] = rows
    .map((row) => ({ ingredientId: row.ingredient_id, ingredientName: row.ingredient_name, grams: Number(row.grams), costMinor: Number(row.cost_minor) as Paisa }))
    .filter((line) => line.grams !== 0 || line.costMinor !== 0)
    .sort((a, b) => b.costMinor - a.costMinor || a.ingredientName.localeCompare(b.ingredientName));

  return { totalCostMinor: sum(byIngredient.map((l) => l.costMinor)), byIngredient };
}

// ---------------------------------------------------------------------
// Stock consumption (phase 3): a paid bill deducts its recipes' stock
// ---------------------------------------------------------------------

/**
 * Deduct the stock a just-closed order consumed: for each live (non-voided)
 * line, its item's recipe in grams times the line quantity, as one negative
 * movement per ingredient (reason 'consumption', linked to the order line
 * so a refund can reverse exactly that line). Runs inside the close
 * transaction, so a bill's stock goes down exactly when it is paid.
 *
 * Warn-only: this never blocks a sale, even if it drives stock negative —
 * negative stock is a signal on the Inventory screen, not a gate. An order
 * line whose item has no recipe simply consumes nothing.
 */
export async function recordOrderConsumption(trx: Transaction<Database>, orderId: number, actor: StockActor): Promise<void> {
  const lines = await trx.selectFrom('order_line').select(['id', 'item_id', 'qty']).where('order_id', '=', orderId).where('voided', '=', 0).execute();
  if (lines.length === 0) return;

  const now = new Date().toISOString();
  let moved = 0;
  for (const line of lines) {
    const components = await trx.selectFrom('recipe_component').select(['ingredient_id', 'grams']).where('item_id', '=', line.item_id).execute();
    for (const component of components) {
      const grams = component.grams * line.qty;
      if (grams <= 0) continue;
      await trx
        .insertInto('stock_movement')
        .values({
          ingredient_id: component.ingredient_id,
          grams: -grams,
          cost_minor: 0,
          reason: 'consumption',
          ref_type: 'order_line',
          ref_id: line.id,
          note: null,
          created_by: actor.actorId,
          created_at: now,
        })
        .execute();
      moved += 1;
    }
  }

  if (moved > 0) {
    await recordAudit(trx, {
      actorId: actor.actorId,
      terminalId: actor.terminalId,
      action: 'stock.consume',
      entity: 'order',
      entityId: orderId,
      after: { movements: moved },
    });
  }
}

/** Reverse the consumption of specific order lines (a line or whole-order
 * refund): per line per ingredient, insert a counter-movement for whatever
 * stock the line still has deducted. Idempotent — running again nets to
 * zero and writes nothing. */
async function reverseConsumptionForLines(trx: Transaction<Database>, lineIds: readonly number[], orderId: number, actor: StockActor): Promise<void> {
  if (lineIds.length === 0) return;
  const rows = await trx
    .selectFrom('stock_movement')
    .select((eb) => ['ref_id as ref_id', 'ingredient_id as ingredient_id', eb.fn.sum('grams').as('net')])
    .where('ref_type', '=', 'order_line')
    .where('reason', 'in', ['consumption', 'consumption_void'])
    .where('ref_id', 'in', lineIds)
    .groupBy(['ref_id', 'ingredient_id'])
    .execute();

  const now = new Date().toISOString();
  let reversed = 0;
  for (const row of rows) {
    const net = Number(row.net);
    if (net === 0) continue;
    await trx
      .insertInto('stock_movement')
      .values({
        ingredient_id: row.ingredient_id,
        grams: -net,
        cost_minor: 0,
        reason: 'consumption_void',
        ref_type: 'order_line',
        ref_id: row.ref_id,
        note: null,
        created_by: actor.actorId,
        created_at: now,
      })
      .execute();
    reversed += 1;
  }

  if (reversed > 0) {
    await recordAudit(trx, {
      actorId: actor.actorId,
      terminalId: actor.terminalId,
      action: 'stock.consume_reverse',
      entity: 'order',
      entityId: orderId,
      after: { movements: reversed },
    });
  }
}

/** Reverse every line's consumption for an order (a full-order refund). */
export async function reverseOrderConsumption(trx: Transaction<Database>, orderId: number, actor: StockActor): Promise<void> {
  const lines = await trx.selectFrom('order_line').select('id').where('order_id', '=', orderId).execute();
  await reverseConsumptionForLines(trx, lines.map((l) => l.id), orderId, actor);
}

/** Reverse one order line's consumption (a single-line refund). */
export async function reverseLineConsumption(trx: Transaction<Database>, orderId: number, orderLineId: number, actor: StockActor): Promise<void> {
  await reverseConsumptionForLines(trx, [orderLineId], orderId, actor);
}

/**
 * "What went out" over a shift or date range: per ingredient, the grams
 * consumed by paid bills (net of refunds) and the totals. The mirror of the
 * intake report — together they are the what-came-in / what-went-out view.
 */
export interface StockConsumptionLine {
  readonly ingredientId: number;
  readonly ingredientName: string;
  readonly grams: number;
}

export interface StockConsumptionReport {
  readonly totalGrams: number;
  readonly byIngredient: StockConsumptionLine[];
}

export async function stockConsumptionReport(
  db: Kysely<Database>,
  opts: { fromInclusive?: string | undefined; toExclusive?: string | undefined } = {},
): Promise<StockConsumptionReport> {
  let query = db
    .selectFrom('stock_movement')
    .innerJoin('ingredient', 'ingredient.id', 'stock_movement.ingredient_id')
    .where('stock_movement.reason', 'in', ['consumption', 'consumption_void']);
  if (opts.fromInclusive) query = query.where('stock_movement.created_at', '>=', opts.fromInclusive);
  if (opts.toExclusive) query = query.where('stock_movement.created_at', '<', opts.toExclusive);

  const rows = await query
    .select((eb) => ['stock_movement.ingredient_id as ingredient_id', 'ingredient.name as ingredient_name', eb.fn.coalesce(eb.fn.sum('stock_movement.grams'), eb.lit(0)).as('grams')])
    .groupBy(['stock_movement.ingredient_id', 'ingredient.name'])
    .execute();

  // Movements are negative (out); report the positive amount that went out,
  // net of any reversal. Drop ingredients that net to zero.
  const byIngredient: StockConsumptionLine[] = rows
    .map((row) => ({ ingredientId: row.ingredient_id, ingredientName: row.ingredient_name, grams: -Number(row.grams) }))
    .filter((line) => line.grams !== 0)
    .sort((a, b) => b.grams - a.grams || a.ingredientName.localeCompare(b.ingredientName));

  return { totalGrams: byIngredient.reduce((acc, l) => acc + l.grams, 0), byIngredient };
}

// ---------------------------------------------------------------------
// Manual stock moves (phase 4): opening balances & counts, wastage,
// and free adjustments. All append-only stock_movement rows with
// ref_type 'manual' — a correction is another movement, never an edit,
// exactly like the rest of the ledger. These reasons sit in their own
// buckets, so they never touch the intake ('purchase') or consumption
// reports.
// ---------------------------------------------------------------------

export type ManualStockReason = 'count' | 'wastage' | 'adjustment';

/** The stock on hand for one ingredient, in grams (net of all movements). */
export async function ingredientGramsOnHand(db: Kysely<Database>, ingredientId: number): Promise<number> {
  const row = await db
    .selectFrom('stock_movement')
    .select((eb) => eb.fn.coalesce(eb.fn.sum('grams'), eb.lit(0)).as('grams'))
    .where('ingredient_id', '=', ingredientId)
    .executeTakeFirst();
  return Number(row?.grams ?? 0);
}

async function requireActiveIngredient(db: Kysely<Database>, ingredientId: number): Promise<{ id: number; name: string }> {
  const ingredient = await db.selectFrom('ingredient').select(['id', 'name', 'active']).where('id', '=', ingredientId).executeTakeFirst();
  if (!ingredient) throw new Error(`ingredient ${ingredientId} not found`);
  if (ingredient.active === 0) throw new Error('that ingredient is no longer active');
  return { id: ingredient.id, name: ingredient.name };
}

/** The result of a manual stock move: the ingredient and its new on-hand. */
export interface ManualStockResult {
  readonly ingredientId: number;
  readonly ingredientName: string;
  readonly grams: number;
}

/** Insert one manual movement (grams signed, non-zero) and audit it. */
async function insertManualMovement(
  db: Kysely<Database>,
  input: { ingredientId: number; ingredientName: string; grams: number; reason: ManualStockReason; note: string | null },
  actor: StockActor,
): Promise<ManualStockResult> {
  const now = new Date().toISOString();
  await db
    .insertInto('stock_movement')
    .values({
      ingredient_id: input.ingredientId,
      grams: input.grams,
      cost_minor: 0,
      reason: input.reason,
      ref_type: 'manual',
      ref_id: null,
      note: input.note,
      created_by: actor.actorId,
      created_at: now,
    })
    .execute();
  await recordAudit(db, {
    actorId: actor.actorId,
    terminalId: actor.terminalId,
    action: `stock.${input.reason}`,
    entity: 'ingredient',
    entityId: input.ingredientId,
    after: { grams: input.grams, note: input.note },
  });
  return { ingredientId: input.ingredientId, ingredientName: input.ingredientName, grams: await ingredientGramsOnHand(db, input.ingredientId) };
}

/**
 * Reconcile an ingredient to a physical count (also the way to set an
 * opening balance): the operator enters the grams actually on hand, and a
 * single movement for the difference (reason 'count') brings the running
 * total to it. A count equal to what's already recorded writes nothing.
 */
export async function recordStockCount(
  db: Kysely<Database>,
  input: { ingredientId: number; countedGrams: number; note?: string | undefined },
  actor: StockActor,
): Promise<ManualStockResult> {
  if (!Number.isInteger(input.countedGrams) || input.countedGrams < 0) throw new Error('a stock count must be zero or more grams');
  const ingredient = await requireActiveIngredient(db, input.ingredientId);
  const current = await ingredientGramsOnHand(db, input.ingredientId);
  const delta = input.countedGrams - current;
  const note = input.note?.trim() ? input.note.trim() : null;
  if (delta === 0) return { ingredientId: ingredient.id, ingredientName: ingredient.name, grams: current };
  return insertManualMovement(db, { ingredientId: ingredient.id, ingredientName: ingredient.name, grams: delta, reason: 'count', note }, actor);
}

/**
 * Record wastage — stock thrown away (spoiled, dropped, burnt). The grams
 * are a positive amount; the movement is negative, so on-hand drops.
 */
export async function recordWastage(
  db: Kysely<Database>,
  input: { ingredientId: number; grams: number; note?: string | undefined },
  actor: StockActor,
): Promise<ManualStockResult> {
  if (!Number.isInteger(input.grams) || input.grams <= 0) throw new Error('wastage must be more than zero grams');
  const ingredient = await requireActiveIngredient(db, input.ingredientId);
  const note = input.note?.trim() ? input.note.trim() : null;
  return insertManualMovement(db, { ingredientId: ingredient.id, ingredientName: ingredient.name, grams: -input.grams, reason: 'wastage', note }, actor);
}

/**
 * A free manual adjustment: add (positive) or remove (negative) grams, for
 * a correction that is neither a count nor wastage. Non-zero.
 */
export async function recordStockAdjustment(
  db: Kysely<Database>,
  input: { ingredientId: number; grams: number; note?: string | undefined },
  actor: StockActor,
): Promise<ManualStockResult> {
  if (!Number.isInteger(input.grams) || input.grams === 0) throw new Error('an adjustment needs a non-zero number of grams');
  const ingredient = await requireActiveIngredient(db, input.ingredientId);
  const note = input.note?.trim() ? input.note.trim() : null;
  return insertManualMovement(db, { ingredientId: ingredient.id, ingredientName: ingredient.name, grams: input.grams, reason: 'adjustment', note }, actor);
}

/**
 * Receive stock with its cost — the inventory-side intake that replaces the
 * old purchase→stock coupling. The operator records how many grams came in
 * and what they paid; a single append-only movement (reason 'purchase',
 * ref_type 'manual', carrying cost_minor) raises on-hand and feeds the
 * weighted-average cost basis behind valuation, costing and price history.
 * Purchases are now a pure expense record and no longer touch stock.
 */
export async function recordStockReceipt(
  db: Kysely<Database>,
  input: { ingredientId: number; grams: number; costMinor: Paisa; note?: string | undefined },
  actor: StockActor,
): Promise<ManualStockResult> {
  if (!Number.isInteger(input.grams) || input.grams <= 0) throw new Error('a stock receipt must be more than zero grams');
  if (isNegative(input.costMinor)) throw new Error('a stock receipt cost cannot be negative');
  const ingredient = await requireActiveIngredient(db, input.ingredientId);
  const note = input.note?.trim() ? input.note.trim() : null;
  const now = new Date().toISOString();
  await db
    .insertInto('stock_movement')
    .values({
      ingredient_id: ingredient.id,
      grams: input.grams,
      cost_minor: input.costMinor,
      reason: 'purchase',
      ref_type: 'manual',
      ref_id: null,
      note,
      created_by: actor.actorId,
      created_at: now,
    })
    .execute();
  await recordAudit(db, {
    actorId: actor.actorId,
    terminalId: actor.terminalId,
    action: 'stock.receive',
    entity: 'ingredient',
    entityId: ingredient.id,
    after: { grams: input.grams, costMinor: input.costMinor, note },
  });
  return { ingredientId: ingredient.id, ingredientName: ingredient.name, grams: await ingredientGramsOnHand(db, ingredient.id) };
}

/**
 * One ingredient's recent movements — every reason, newest first — so the
 * operator can see where the stock went: purchases in, bills out, counts,
 * wastage and adjustments, with who recorded each.
 */
export interface StockMovementEntry {
  readonly id: number;
  readonly grams: number;
  readonly costMinor: Paisa;
  readonly reason: string;
  readonly refType: string | null;
  readonly refId: number | null;
  readonly note: string | null;
  readonly createdAt: string;
  readonly createdByName: string | null;
}

export async function stockLedger(
  db: Kysely<Database>,
  ingredientId: number,
  opts: { limit?: number | undefined } = {},
): Promise<StockMovementEntry[]> {
  const rows = await db
    .selectFrom('stock_movement')
    .leftJoin('user as creator', 'creator.id', 'stock_movement.created_by')
    .select([
      'stock_movement.id as id',
      'stock_movement.grams as grams',
      'stock_movement.cost_minor as cost_minor',
      'stock_movement.reason as reason',
      'stock_movement.ref_type as ref_type',
      'stock_movement.ref_id as ref_id',
      'stock_movement.note as note',
      'stock_movement.created_at as created_at',
      'creator.name as created_by_name',
    ])
    .where('stock_movement.ingredient_id', '=', ingredientId)
    .orderBy('stock_movement.created_at', 'desc')
    .orderBy('stock_movement.id', 'desc')
    .limit(Math.min(Math.max(opts.limit ?? 100, 1), 500))
    .execute();
  return rows.map((row) => ({
    id: row.id,
    grams: Number(row.grams),
    costMinor: Number(row.cost_minor) as Paisa,
    reason: row.reason,
    refType: row.ref_type,
    refId: row.ref_id,
    note: row.note,
    createdAt: row.created_at,
    createdByName: row.created_by_name,
  }));
}

/**
 * "Wastage & adjustments" over a shift or date range: per ingredient, the
 * grams written off as wastage and the net manual change (counts +
 * adjustments), plus the total wastage. Its own view, separate from what
 * came in (purchases) and what went out (bills).
 */
export interface StockAdjustmentLine {
  readonly ingredientId: number;
  readonly ingredientName: string;
  readonly wastageGrams: number;
  readonly adjustmentGrams: number;
}

export interface StockAdjustmentReport {
  readonly totalWastageGrams: number;
  readonly byIngredient: StockAdjustmentLine[];
}

export async function stockAdjustmentReport(
  db: Kysely<Database>,
  opts: { fromInclusive?: string | undefined; toExclusive?: string | undefined } = {},
): Promise<StockAdjustmentReport> {
  let query = db
    .selectFrom('stock_movement')
    .innerJoin('ingredient', 'ingredient.id', 'stock_movement.ingredient_id')
    .where('stock_movement.reason', 'in', ['count', 'wastage', 'adjustment']);
  if (opts.fromInclusive) query = query.where('stock_movement.created_at', '>=', opts.fromInclusive);
  if (opts.toExclusive) query = query.where('stock_movement.created_at', '<', opts.toExclusive);

  const rows = await query
    .select(['stock_movement.ingredient_id as ingredient_id', 'ingredient.name as ingredient_name', 'stock_movement.reason as reason', 'stock_movement.grams as grams'])
    .execute();

  const by = new Map<number, { name: string; wastage: number; adjustment: number }>();
  for (const row of rows) {
    const entry = by.get(row.ingredient_id) ?? { name: row.ingredient_name, wastage: 0, adjustment: 0 };
    const grams = Number(row.grams);
    if (row.reason === 'wastage') entry.wastage += -grams;
    else entry.adjustment += grams;
    by.set(row.ingredient_id, entry);
  }

  const byIngredient: StockAdjustmentLine[] = [...by.entries()]
    .map(([ingredientId, { name, wastage, adjustment }]) => ({ ingredientId, ingredientName: name, wastageGrams: wastage, adjustmentGrams: adjustment }))
    .filter((line) => line.wastageGrams !== 0 || line.adjustmentGrams !== 0)
    .sort((a, b) => b.wastageGrams - a.wastageGrams || a.ingredientName.localeCompare(b.ingredientName));

  return { totalWastageGrams: byIngredient.reduce((acc, l) => acc + l.wastageGrams, 0), byIngredient };
}

// ---------------------------------------------------------------------
// Stock valuation (phase 5): what the stock on hand is worth
// ---------------------------------------------------------------------

/**
 * One ingredient's valuation: grams on hand, the weighted-average cost of a
 * kilogram (from what was actually paid on purchases, net of voids), and
 * the value of the stock on hand at that rate.
 */
export interface StockValuationLine {
  readonly ingredientId: number;
  readonly ingredientName: string;
  readonly grams: number;
  /** Weighted-average cost of 1 kg, in paisa; 0 when nothing was purchased. */
  readonly avgCostPerKgMinor: Paisa;
  /** Value of the on-hand grams at that average, in paisa (display only). */
  readonly valueMinor: Paisa;
}

export interface StockValuation {
  readonly totalMinor: Paisa;
  readonly byIngredient: StockValuationLine[];
}

/**
 * Value the stock on hand at weighted-average purchase cost. For each
 * ingredient the average is the net purchase cost over the net grams
 * purchased (reasons 'purchase' and 'purchase_void', so a voided intake
 * removes both). The value is that rate applied to the current on-hand
 * grams — display only, so paisa lost to rounding are expected.
 *
 * Stock with no purchase history (an opening count, say) has no cost basis
 * and is valued at zero; negative on-hand likewise contributes zero, since
 * there is nothing on the shelf to value.
 */
export async function stockValuation(db: Kysely<Database>): Promise<StockValuation> {
  // On-hand grams per ingredient (every movement).
  const onHandRows = await db
    .selectFrom('ingredient')
    .leftJoin('stock_movement', 'stock_movement.ingredient_id', 'ingredient.id')
    .select((eb) => ['ingredient.id as id', 'ingredient.name as name', 'ingredient.active as active', eb.fn.coalesce(eb.fn.sum('stock_movement.grams'), eb.lit(0)).as('grams')])
    .groupBy(['ingredient.id', 'ingredient.name', 'ingredient.active'])
    .orderBy('ingredient.sort_order', 'asc')
    .orderBy('ingredient.name', 'asc')
    .execute();

  // Net purchased grams and cost per ingredient — the cost basis.
  const purchaseRows = await db
    .selectFrom('stock_movement')
    .select((eb) => ['ingredient_id as id', eb.fn.coalesce(eb.fn.sum('grams'), eb.lit(0)).as('grams'), eb.fn.coalesce(eb.fn.sum('cost_minor'), eb.lit(0)).as('cost')])
    .where('reason', 'in', ['purchase', 'purchase_void'])
    .groupBy('ingredient_id')
    .execute();
  const basis = new Map<number, { grams: number; cost: Paisa }>();
  for (const row of purchaseRows) basis.set(row.id, { grams: Number(row.grams), cost: Number(row.cost) as Paisa });

  const byIngredient: StockValuationLine[] = onHandRows.map((row) => {
    const b = basis.get(row.id);
    const grams = Number(row.grams);
    const avgCostPerKgMinor = b && b.grams > 0 ? divideBy(mulQty(b.cost, 1000), b.grams) : (0 as Paisa);
    const valueMinor = b && b.grams > 0 && grams > 0 ? divideBy(mulQty(b.cost, grams), b.grams) : (0 as Paisa);
    return { ingredientId: row.id, ingredientName: row.name, grams, avgCostPerKgMinor, valueMinor };
  });

  return { totalMinor: sum(byIngredient.map((l) => l.valueMinor)), byIngredient };
}

// ---------------------------------------------------------------------
// Recipe costing (phase 6): what each dish costs to make, and its margin
// ---------------------------------------------------------------------

/**
 * One menu item's cost: the ingredient cost of making it (its recipe in
 * grams, each priced at the ingredient's weighted-average purchase cost),
 * its current selling price, and the margin between them.
 */
export interface RecipeCostLine {
  readonly itemId: number;
  readonly itemName: string;
  readonly componentCount: number;
  /** Ingredient cost to make one, in paisa. Ingredients with no purchase
   * cost on record count as zero — see hasAllCosts. */
  readonly costMinor: Paisa;
  /** False when at least one ingredient in the recipe has no purchase cost
   * yet, so the cost is a floor, not the whole story. */
  readonly hasAllCosts: boolean;
  /** Current selling price, or null when the item has none set. */
  readonly priceMinor: Paisa | null;
  /** Price less cost, or null with no price. May be negative. */
  readonly marginMinor: Paisa | null;
  /** Margin as a percentage of price (0–100+), or null with no/zero price. */
  readonly marginPct: number | null;
}

export interface RecipeCostingReport {
  readonly byItem: RecipeCostLine[];
}

/**
 * Cost every active dish that has a recipe. The cost of one is the sum of
 * its components, each `grams` priced at the ingredient's weighted-average
 * purchase cost (the same basis as stock valuation). Dishes are listed
 * thinnest margin first, so the ones to reprice surface at the top.
 */
export async function recipeCostingReport(db: Kysely<Database>): Promise<RecipeCostingReport> {
  const components = await db
    .selectFrom('recipe_component')
    .innerJoin('item', 'item.id', 'recipe_component.item_id')
    .select(['recipe_component.item_id as item_id', 'item.name as item_name', 'recipe_component.ingredient_id as ingredient_id', 'recipe_component.grams as grams'])
    .where('item.active', '=', 1)
    .execute();
  if (components.length === 0) return { byItem: [] };

  // Weighted-average cost basis per ingredient (net of voided purchases).
  const basisRows = await db
    .selectFrom('stock_movement')
    .select((eb) => ['ingredient_id as id', eb.fn.coalesce(eb.fn.sum('grams'), eb.lit(0)).as('grams'), eb.fn.coalesce(eb.fn.sum('cost_minor'), eb.lit(0)).as('cost')])
    .where('reason', 'in', ['purchase', 'purchase_void'])
    .groupBy('ingredient_id')
    .execute();
  const basis = new Map<number, { grams: number; cost: Paisa }>();
  for (const row of basisRows) basis.set(row.id, { grams: Number(row.grams), cost: Number(row.cost) as Paisa });

  // Current price per item (the open price row, valid_to IS NULL).
  const itemIds = [...new Set(components.map((c) => c.item_id))];
  const priceRows = await db.selectFrom('item_price').select(['item_id', 'price_minor']).where('item_id', 'in', itemIds).where('valid_to', 'is', null).execute();
  const priceByItem = new Map<number, Paisa>();
  for (const row of priceRows) priceByItem.set(row.item_id, row.price_minor);

  // Group components by item.
  const byItemMap = new Map<number, { name: string; comps: { ingredientId: number; grams: number }[] }>();
  for (const row of components) {
    const entry = byItemMap.get(row.item_id) ?? { name: row.item_name, comps: [] };
    entry.comps.push({ ingredientId: row.ingredient_id, grams: row.grams });
    byItemMap.set(row.item_id, entry);
  }

  const byItem: RecipeCostLine[] = [...byItemMap.entries()].map(([itemId, { name, comps }]) => {
    let hasAllCosts = true;
    const costs: Paisa[] = comps.map((comp) => {
      const b = basis.get(comp.ingredientId);
      if (!b || b.grams <= 0) {
        hasAllCosts = false;
        return 0 as Paisa;
      }
      // Cost of `grams` at the average rate: (netCost × grams) ÷ netGrams.
      return divideBy(mulQty(b.cost, comp.grams), b.grams);
    });
    const costMinor = sum(costs);
    const priceMinor = priceByItem.get(itemId) ?? null;
    const marginMinor = priceMinor !== null ? sub(priceMinor, costMinor) : null;
    const marginPct = priceMinor !== null && priceMinor > 0 ? ratio(marginMinor as Paisa, priceMinor) * 100 : null;
    return { itemId, itemName: name, componentCount: comps.length, costMinor, hasAllCosts, priceMinor, marginMinor, marginPct };
  });

  // Thinnest margin first (nulls — no price — last), then by name.
  byItem.sort((a, b) => {
    if (a.marginPct === null && b.marginPct === null) return a.itemName.localeCompare(b.itemName);
    if (a.marginPct === null) return 1;
    if (b.marginPct === null) return -1;
    return a.marginPct - b.marginPct || a.itemName.localeCompare(b.itemName);
  });

  return { byItem };
}

// ---------------------------------------------------------------------
// Stock variance (phase 7): loss and discrepancy, valued at cost
// ---------------------------------------------------------------------

/** Value `grams` of an ingredient at a cost-per-kilogram rate, keeping the
 * sign (a loss stays negative). Display only — paisa lost to rounding are
 * expected, as everywhere stock is valued. */
function valueOfGramsAtKg(costPerKgMinor: Paisa, grams: number): Paisa {
  if (grams === 0 || costPerKgMinor === 0) return 0 as Paisa;
  const magnitude = divideBy(mulQty(costPerKgMinor, Math.abs(grams)), 1000);
  return grams < 0 ? sub(0 as Paisa, magnitude) : magnitude;
}

/**
 * One ingredient's variance over a period: the grams that moved for each
 * non-trade reason, and what they are worth at weighted-average cost.
 * `count` is the unexplained discrepancy a physical count reconciled
 * (negative = less on the shelf than the books expected — shrinkage);
 * `wastage` is recorded loss (always negative); `adjustment` is a manual
 * correction (either sign).
 */
export interface StockVarianceLine {
  readonly ingredientId: number;
  readonly ingredientName: string;
  readonly countGrams: number;
  readonly wastageGrams: number;
  readonly adjustmentGrams: number;
  readonly avgCostPerKgMinor: Paisa;
  readonly countValueMinor: Paisa;
  readonly wastageValueMinor: Paisa;
  readonly adjustmentValueMinor: Paisa;
  /** count + wastage + adjustment, valued — negative is a net loss. */
  readonly netValueMinor: Paisa;
}

export interface StockVarianceReport {
  readonly byIngredient: StockVarianceLine[];
  readonly totalCountValueMinor: Paisa;
  readonly totalWastageValueMinor: Paisa;
  readonly totalAdjustmentValueMinor: Paisa;
  /** The headline: total value of all variance — negative is a net loss. */
  readonly totalNetValueMinor: Paisa;
}

/**
 * What stock was lost or unaccounted for in a period, in money. Because
 * consumption is driven straight from recipes as bills are paid, the only
 * discrepancies that can appear are physical-count corrections, recorded
 * wastage and manual adjustments — this report gathers those three,
 * valued at each ingredient's weighted-average purchase cost, so the
 * owner sees the rupee cost of shrinkage and waste, worst loss first.
 */
export async function stockVarianceReport(
  db: Kysely<Database>,
  opts: { fromInclusive?: string | undefined; toExclusive?: string | undefined } = {},
): Promise<StockVarianceReport> {
  // Cost basis: net purchased grams and cost per ingredient (all time).
  const purchaseRows = await db
    .selectFrom('stock_movement')
    .select((eb) => ['ingredient_id as id', eb.fn.coalesce(eb.fn.sum('grams'), eb.lit(0)).as('grams'), eb.fn.coalesce(eb.fn.sum('cost_minor'), eb.lit(0)).as('cost')])
    .where('reason', 'in', ['purchase', 'purchase_void'])
    .groupBy('ingredient_id')
    .execute();
  const costPerKg = new Map<number, Paisa>();
  for (const row of purchaseRows) {
    const grams = Number(row.grams);
    costPerKg.set(row.id, grams > 0 ? divideBy(mulQty(Number(row.cost) as Paisa, 1000), grams) : (0 as Paisa));
  }

  // Variance movements in the period, per ingredient and reason.
  let query = db
    .selectFrom('stock_movement')
    .innerJoin('ingredient', 'ingredient.id', 'stock_movement.ingredient_id')
    .where('stock_movement.reason', 'in', ['count', 'wastage', 'adjustment']);
  if (opts.fromInclusive) query = query.where('stock_movement.created_at', '>=', opts.fromInclusive);
  if (opts.toExclusive) query = query.where('stock_movement.created_at', '<', opts.toExclusive);
  const rows = await query
    .select(['stock_movement.ingredient_id as ingredient_id', 'ingredient.name as ingredient_name', 'stock_movement.reason as reason', 'stock_movement.grams as grams'])
    .execute();

  const by = new Map<number, { name: string; count: number; wastage: number; adjustment: number }>();
  for (const row of rows) {
    const entry = by.get(row.ingredient_id) ?? { name: row.ingredient_name, count: 0, wastage: 0, adjustment: 0 };
    const grams = Number(row.grams);
    if (row.reason === 'count') entry.count += grams;
    else if (row.reason === 'wastage') entry.wastage += grams;
    else entry.adjustment += grams;
    by.set(row.ingredient_id, entry);
  }

  const byIngredient: StockVarianceLine[] = [...by.entries()]
    .map(([ingredientId, { name, count, wastage, adjustment }]) => {
      const rate = costPerKg.get(ingredientId) ?? (0 as Paisa);
      const countValueMinor = valueOfGramsAtKg(rate, count);
      const wastageValueMinor = valueOfGramsAtKg(rate, wastage);
      const adjustmentValueMinor = valueOfGramsAtKg(rate, adjustment);
      return {
        ingredientId,
        ingredientName: name,
        countGrams: count,
        wastageGrams: wastage,
        adjustmentGrams: adjustment,
        avgCostPerKgMinor: rate,
        countValueMinor,
        wastageValueMinor,
        adjustmentValueMinor,
        netValueMinor: sum([countValueMinor, wastageValueMinor, adjustmentValueMinor]),
      };
    })
    .filter((l) => l.countGrams !== 0 || l.wastageGrams !== 0 || l.adjustmentGrams !== 0)
    .sort((a, b) => a.netValueMinor - b.netValueMinor || a.ingredientName.localeCompare(b.ingredientName));

  return {
    byIngredient,
    totalCountValueMinor: sum(byIngredient.map((l) => l.countValueMinor)),
    totalWastageValueMinor: sum(byIngredient.map((l) => l.wastageValueMinor)),
    totalAdjustmentValueMinor: sum(byIngredient.map((l) => l.adjustmentValueMinor)),
    totalNetValueMinor: sum(byIngredient.map((l) => l.netValueMinor)),
  };
}

// ---------------------------------------------------------------------
// Reorder suggestions (phase 8): a shopping list from par + usage
// ---------------------------------------------------------------------

export interface ReorderLine {
  readonly ingredientId: number;
  readonly ingredientName: string;
  readonly unit: string;
  readonly onHandGrams: number;
  readonly parGrams: number;
  /** Average grams used per day over the lookback window. */
  readonly dailyUsageGrams: number;
  /** How many days the on-hand stock lasts at that rate; null with no usage. */
  readonly daysCover: number | null;
  /** How much to buy to get back to par (grams). */
  readonly suggestedGrams: number;
  readonly avgCostPerKgMinor: Paisa;
  /** The suggested quantity valued at average cost. */
  readonly estimatedCostMinor: Paisa;
}

export interface ReorderReport {
  readonly byIngredient: ReorderLine[];
  readonly totalEstimatedCostMinor: Paisa;
  readonly lookbackDays: number;
}

/**
 * A shopping list: every active ingredient at or below its reorder level
 * (par), how much to buy to get back to par, how fast it is being used,
 * how many days of cover are left, and what the suggested order would
 * cost at average price. Most urgent (fewest days of cover) first.
 *
 * Ingredients with no par set raise no reorder — par is the opt-in.
 * Usage is the net consumption over the lookback window (default 14 days).
 */
export async function reorderSuggestions(db: Kysely<Database>, opts: { lookbackDays?: number | undefined } = {}): Promise<ReorderReport> {
  const lookbackDays = opts.lookbackDays && opts.lookbackDays > 0 ? Math.trunc(opts.lookbackDays) : 14;
  const since = new Date(Date.now() - lookbackDays * 24 * 60 * 60 * 1000).toISOString();

  // Active ingredients with a par set, plus their on-hand grams.
  const rows = await db
    .selectFrom('ingredient')
    .leftJoin('stock_movement', 'stock_movement.ingredient_id', 'ingredient.id')
    .select((eb) => [
      'ingredient.id as id',
      'ingredient.name as name',
      'ingredient.unit as unit',
      'ingredient.par_grams as par_grams',
      eb.fn.coalesce(eb.fn.sum('stock_movement.grams'), eb.lit(0)).as('grams'),
    ])
    .where('ingredient.active', '=', 1)
    .where('ingredient.par_grams', '>', 0)
    .groupBy(['ingredient.id', 'ingredient.name', 'ingredient.unit', 'ingredient.par_grams'])
    .execute();

  // Net consumption over the window per ingredient (consumption is negative,
  // a void positive, so the net used is the negation of the sum).
  const usageRows = await db
    .selectFrom('stock_movement')
    .select((eb) => ['ingredient_id as id', eb.fn.coalesce(eb.fn.sum('grams'), eb.lit(0)).as('grams')])
    .where('reason', 'in', ['consumption', 'consumption_void'])
    .where('created_at', '>=', since)
    .groupBy('ingredient_id')
    .execute();
  const usedByIngredient = new Map<number, number>();
  for (const row of usageRows) usedByIngredient.set(row.id, Math.max(0, -Number(row.grams)));

  // Cost basis per ingredient (net purchases), for valuing the order.
  const purchaseRows = await db
    .selectFrom('stock_movement')
    .select((eb) => ['ingredient_id as id', eb.fn.coalesce(eb.fn.sum('grams'), eb.lit(0)).as('grams'), eb.fn.coalesce(eb.fn.sum('cost_minor'), eb.lit(0)).as('cost')])
    .where('reason', 'in', ['purchase', 'purchase_void'])
    .groupBy('ingredient_id')
    .execute();
  const costPerKg = new Map<number, Paisa>();
  for (const row of purchaseRows) {
    const grams = Number(row.grams);
    costPerKg.set(row.id, grams > 0 ? divideBy(mulQty(Number(row.cost) as Paisa, 1000), grams) : (0 as Paisa));
  }

  const byIngredient: ReorderLine[] = rows
    .map((row) => {
      const onHandGrams = Number(row.grams);
      const parGrams = Number(row.par_grams);
      const used = usedByIngredient.get(row.id) ?? 0;
      const dailyUsageGrams = Math.round(used / lookbackDays);
      const daysCover = dailyUsageGrams > 0 ? Math.round((onHandGrams / dailyUsageGrams) * 10) / 10 : null;
      const suggestedGrams = Math.max(0, parGrams - onHandGrams);
      const rate = costPerKg.get(row.id) ?? (0 as Paisa);
      const estimatedCostMinor = suggestedGrams > 0 && rate > 0 ? divideBy(mulQty(rate, suggestedGrams), 1000) : (0 as Paisa);
      return {
        ingredientId: row.id,
        ingredientName: row.name,
        unit: row.unit,
        onHandGrams,
        parGrams,
        dailyUsageGrams,
        daysCover,
        suggestedGrams,
        avgCostPerKgMinor: rate,
        estimatedCostMinor,
      };
    })
    // Only things that actually need buying (at or below par).
    .filter((l) => l.onHandGrams <= l.parGrams)
    .sort((a, b) => {
      // Fewest days of cover first; no-usage lines (null) after those.
      if (a.daysCover === null && b.daysCover === null) return a.ingredientName.localeCompare(b.ingredientName);
      if (a.daysCover === null) return 1;
      if (b.daysCover === null) return -1;
      return a.daysCover - b.daysCover || a.ingredientName.localeCompare(b.ingredientName);
    });

  return { byIngredient, totalEstimatedCostMinor: sum(byIngredient.map((l) => l.estimatedCostMinor)), lookbackDays };
}

// ---------------------------------------------------------------------
// Ingredient price history (phase 9): what each buy cost per kg, over time
// ---------------------------------------------------------------------

export interface PricePoint {
  /** The purchase this buy belonged to, for cross-reference. */
  readonly purchaseId: number | null;
  readonly at: string;
  readonly grams: number;
  readonly costMinor: Paisa;
  readonly costPerKgMinor: Paisa;
}

/**
 * Every purchase intake of one ingredient, oldest first, with the price per
 * kilogram each buy worked out to — so a price rise over time is plain to
 * see. Reads the purchase stock movements directly (reason 'purchase');
 * a later void of a purchase is a separate reversal and is not shown as a
 * buy.
 */
export async function ingredientPriceHistory(db: Kysely<Database>, ingredientId: number): Promise<PricePoint[]> {
  const rows = await db
    .selectFrom('stock_movement')
    .select(['ref_id as purchase_id', 'created_at', 'grams', 'cost_minor'])
    .where('ingredient_id', '=', ingredientId)
    .where('reason', '=', 'purchase')
    .where('grams', '>', 0)
    .orderBy('created_at', 'asc')
    .orderBy('id', 'asc')
    .execute();
  return rows.map((row) => {
    const grams = Number(row.grams);
    const costMinor = Number(row.cost_minor) as Paisa;
    return {
      purchaseId: row.purchase_id,
      at: row.created_at,
      grams,
      costMinor,
      costPerKgMinor: grams > 0 ? divideBy(mulQty(costMinor, 1000), grams) : (0 as Paisa),
    };
  });
}

export interface IngredientPriceTrendLine {
  readonly ingredientId: number;
  readonly ingredientName: string;
  readonly purchaseCount: number;
  readonly lastPurchasedAt: string;
  readonly latestCostPerKgMinor: Paisa;
  /** The buy before the latest, for comparison; null with only one buy. */
  readonly previousCostPerKgMinor: Paisa | null;
  /** Latest versus previous, as a percentage; null with only one buy. */
  readonly changePct: number | null;
}

/**
 * A price-watch across all ingredients bought: the latest cost per kilo,
 * the one before it, and the percentage change — so a supplier's creeping
 * prices surface. Biggest rise first; ingredients never purchased are
 * left out.
 */
export async function ingredientPriceTrends(db: Kysely<Database>): Promise<IngredientPriceTrendLine[]> {
  const rows = await db
    .selectFrom('stock_movement')
    .innerJoin('ingredient', 'ingredient.id', 'stock_movement.ingredient_id')
    .select([
      'stock_movement.ingredient_id as ingredient_id',
      'ingredient.name as ingredient_name',
      'stock_movement.created_at as created_at',
      'stock_movement.id as id',
      'stock_movement.grams as grams',
      'stock_movement.cost_minor as cost_minor',
    ])
    .where('stock_movement.reason', '=', 'purchase')
    .where('stock_movement.grams', '>', 0)
    .orderBy('stock_movement.created_at', 'asc')
    .orderBy('stock_movement.id', 'asc')
    .execute();

  // Collect per-ingredient buys in time order.
  const byIngredient = new Map<number, { name: string; points: { at: string; perKg: Paisa }[] }>();
  for (const row of rows) {
    const grams = Number(row.grams);
    if (grams <= 0) continue;
    const perKg = divideBy(mulQty(Number(row.cost_minor) as Paisa, 1000), grams);
    const entry = byIngredient.get(row.ingredient_id) ?? { name: row.ingredient_name, points: [] };
    entry.points.push({ at: row.created_at, perKg });
    byIngredient.set(row.ingredient_id, entry);
  }

  const lines: IngredientPriceTrendLine[] = [...byIngredient.entries()].map(([ingredientId, { name, points }]) => {
    const latest = points[points.length - 1]!;
    const previous = points.length >= 2 ? points[points.length - 2]! : null;
    const changePct = previous && previous.perKg > 0 ? Math.round(ratio(sub(latest.perKg, previous.perKg), previous.perKg) * 1000) / 10 : null;
    return {
      ingredientId,
      ingredientName: name,
      purchaseCount: points.length,
      lastPurchasedAt: latest.at,
      latestCostPerKgMinor: latest.perKg,
      previousCostPerKgMinor: previous ? previous.perKg : null,
      changePct,
    };
  });

  // Biggest price rise first; no-comparison lines (one buy) after, by name.
  lines.sort((a, b) => {
    if (a.changePct === null && b.changePct === null) return a.ingredientName.localeCompare(b.ingredientName);
    if (a.changePct === null) return 1;
    if (b.changePct === null) return -1;
    return b.changePct - a.changePct || a.ingredientName.localeCompare(b.ingredientName);
  });
  return lines;
}
