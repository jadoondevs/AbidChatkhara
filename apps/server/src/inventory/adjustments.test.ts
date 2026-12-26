import { paisa } from '@pos/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createUser } from '../identity/service.js';
import { createTestDb } from '../platform/db/test-helpers.js';
import { createPurchase } from '../purchases/service.js';
import {
  createIngredient,
  ingredientGramsOnHand,
  recordStockAdjustment,
  recordStockCount,
  recordWastage,
  stockAdjustmentReport,
  stockLedger,
} from './service.js';

/**
 * Inventory phase 4: manual stock moves — opening balances & counts,
 * wastage, free adjustments — the ledger that shows them, and the
 * wastage/adjustments report.
 */
describe('manual stock moves', () => {
  let ctx: ReturnType<typeof createTestDb>;

  afterEach(() => {
    ctx?.sqlite.close();
  });

  async function setup() {
    ctx = createTestDb();
    const admin = await createUser(ctx.db, { name: 'Admin', username: 'admin', password: '9999', role: 'admin' }, { actorId: null, terminalId: 'seed' });
    const actor = { actorId: admin.id, terminalId: 'till-1' };
    const chicken = await createIngredient(ctx.db, { name: 'Chicken' }, actor);
    return { admin, actor, chicken };
  }

  it('a count sets the opening balance, then reconciles to the counted figure', async () => {
    const { actor, chicken } = await setup();

    // Opening balance from nothing.
    const opened = await recordStockCount(ctx.db, { ingredientId: chicken.id, countedGrams: 5000, note: 'opening' }, actor);
    expect(opened.grams).toBe(5000);
    expect(await ingredientGramsOnHand(ctx.db, chicken.id)).toBe(5000);

    // A later count reconciles up or down by the difference.
    const recounted = await recordStockCount(ctx.db, { ingredientId: chicken.id, countedGrams: 4200 }, actor);
    expect(recounted.grams).toBe(4200);

    // A count equal to what's on hand writes nothing.
    const before = (await stockLedger(ctx.db, chicken.id)).length;
    await recordStockCount(ctx.db, { ingredientId: chicken.id, countedGrams: 4200 }, actor);
    expect((await stockLedger(ctx.db, chicken.id)).length).toBe(before);
  });

  it('wastage drops stock; adjustment moves it either way', async () => {
    const { actor, chicken } = await setup();
    await recordStockCount(ctx.db, { ingredientId: chicken.id, countedGrams: 3000 }, actor);

    await recordWastage(ctx.db, { ingredientId: chicken.id, grams: 500, note: 'spoiled' }, actor);
    expect(await ingredientGramsOnHand(ctx.db, chicken.id)).toBe(2500);

    await recordStockAdjustment(ctx.db, { ingredientId: chicken.id, grams: -200 }, actor);
    expect(await ingredientGramsOnHand(ctx.db, chicken.id)).toBe(2300);
    await recordStockAdjustment(ctx.db, { ingredientId: chicken.id, grams: 700 }, actor);
    expect(await ingredientGramsOnHand(ctx.db, chicken.id)).toBe(3000);

    await expect(recordWastage(ctx.db, { ingredientId: chicken.id, grams: 0 }, actor)).rejects.toThrow(/more than zero/);
    await expect(recordStockAdjustment(ctx.db, { ingredientId: chicken.id, grams: 0 }, actor)).rejects.toThrow(/non-zero/);
  });

  it('the ledger shows every reason newest-first, purchases included', async () => {
    const { actor, chicken } = await setup();
    await createPurchase(ctx.db, { stockLines: [{ ingredientId: chicken.id, grams: 1000, costMinor: paisa(300_00) }] }, actor);
    await recordWastage(ctx.db, { ingredientId: chicken.id, grams: 100 }, actor);

    const ledger = await stockLedger(ctx.db, chicken.id);
    expect(ledger.map((m) => m.reason)).toEqual(['wastage', 'purchase']);
    expect(ledger[0]!.grams).toBe(-100);
    expect(ledger[1]!.grams).toBe(1000);
    expect(ledger[1]!.refType).toBe('purchase');
  });

  it('the wastage/adjustments report splits wastage from net adjustments', async () => {
    const { actor, chicken } = await setup();
    await recordStockCount(ctx.db, { ingredientId: chicken.id, countedGrams: 2000 }, actor); // count = adjustment bucket
    await recordWastage(ctx.db, { ingredientId: chicken.id, grams: 300 }, actor);
    await recordStockAdjustment(ctx.db, { ingredientId: chicken.id, grams: 150 }, actor);

    const report = await stockAdjustmentReport(ctx.db, {});
    expect(report.totalWastageGrams).toBe(300);
    const line = report.byIngredient.find((l) => l.ingredientId === chicken.id)!;
    expect(line.wastageGrams).toBe(300);
    expect(line.adjustmentGrams).toBe(2150); // 2000 count + 150 adjustment
  });
});
