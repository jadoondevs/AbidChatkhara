import { paisa } from '@pos/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createUser } from '../identity/service.js';
import { createTestDb } from '../platform/db/test-helpers.js';
import { createPurchase } from '../purchases/service.js';
import {
  createIngredient,
  ingredientGramsOnHand,
  ingredientPriceHistory,
  ingredientPriceTrends,
  recordStockAdjustment,
  recordStockCount,
  recordWastage,
  reorderSuggestions,
  setIngredientPar,
  stockAdjustmentReport,
  stockLedger,
  stockOnHand,
  stockValuation,
  stockVarianceReport,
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

  it('values on-hand stock at weighted-average purchase cost', async () => {
    const { actor, chicken } = await setup();
    // Two buys at different rates: 2kg @ Rs 600 (300/kg) and 2kg @ Rs 800
    // (400/kg) → 4kg cost Rs 1400 → avg Rs 350/kg.
    await createPurchase(ctx.db, { stockLines: [{ ingredientId: chicken.id, grams: 2000, costMinor: paisa(600_00) }] }, actor);
    await createPurchase(ctx.db, { stockLines: [{ ingredientId: chicken.id, grams: 2000, costMinor: paisa(800_00) }] }, actor);
    // Use 1kg (recipe/consumption would do this; here a wastage is enough).
    await recordWastage(ctx.db, { ingredientId: chicken.id, grams: 1000 }, actor);

    const valuation = await stockValuation(ctx.db);
    const line = valuation.byIngredient.find((l) => l.ingredientId === chicken.id)!;
    expect(line.grams).toBe(3000);
    expect(line.avgCostPerKgMinor).toBe(350_00);
    expect(line.valueMinor).toBe(1050_00); // 3kg × 350/kg
    expect(valuation.totalMinor).toBe(1050_00);
  });

  it('values stock with no purchase basis, or negative on-hand, at zero', async () => {
    const { actor, chicken } = await setup();
    // An opening count has no cost basis.
    await recordStockCount(ctx.db, { ingredientId: chicken.id, countedGrams: 5000 }, actor);
    const valuation = await stockValuation(ctx.db);
    const line = valuation.byIngredient.find((l) => l.ingredientId === chicken.id)!;
    expect(line.grams).toBe(5000);
    expect(line.avgCostPerKgMinor).toBe(0);
    expect(line.valueMinor).toBe(0);
    expect(valuation.totalMinor).toBe(0);
  });

  it('flags an ingredient as low when on-hand falls to or below its par level', async () => {
    const { actor, chicken } = await setup();
    // No par set → never low, whatever the stock.
    await recordStockCount(ctx.db, { ingredientId: chicken.id, countedGrams: 100 }, actor);
    expect((await stockOnHand(ctx.db)).find((l) => l.ingredientId === chicken.id)?.low).toBe(false);

    // Set a 2kg par; 100g is well below it → low.
    const updated = await setIngredientPar(ctx.db, chicken.id, 2000, actor);
    expect(updated.parGrams).toBe(2000);
    const line = (await stockOnHand(ctx.db)).find((l) => l.ingredientId === chicken.id)!;
    expect(line.parGrams).toBe(2000);
    expect(line.low).toBe(true);

    // Restock above par → no longer low. At exactly par it still reads low.
    await recordStockCount(ctx.db, { ingredientId: chicken.id, countedGrams: 2000 }, actor);
    expect((await stockOnHand(ctx.db)).find((l) => l.ingredientId === chicken.id)?.low).toBe(true);
    await recordStockCount(ctx.db, { ingredientId: chicken.id, countedGrams: 2500 }, actor);
    expect((await stockOnHand(ctx.db)).find((l) => l.ingredientId === chicken.id)?.low).toBe(false);

    // Clearing the par (0) turns the alert off.
    await setIngredientPar(ctx.db, chicken.id, 0, actor);
    await recordWastage(ctx.db, { ingredientId: chicken.id, grams: 2400 }, actor);
    expect((await stockOnHand(ctx.db)).find((l) => l.ingredientId === chicken.id)?.low).toBe(false);
  });

  it('values count shrinkage, wastage and adjustments at average cost', async () => {
    const { actor, chicken } = await setup();
    // Buy 10kg for Rs 1000 → Rs 100/kg → Rs 0.10/g.
    await createPurchase(ctx.db, { stockLines: [{ ingredientId: chicken.id, grams: 10000, costMinor: paisa(1000_00) }] }, actor);

    // Waste 500g → −Rs 50. A physical count finds 9000g where the books
    // expect 9500g → a 500g shrinkage → −Rs 50.
    await recordWastage(ctx.db, { ingredientId: chicken.id, grams: 500 }, actor);
    await recordStockCount(ctx.db, { ingredientId: chicken.id, countedGrams: 9000 }, actor);

    const report = await stockVarianceReport(ctx.db);
    const line = report.byIngredient.find((l) => l.ingredientId === chicken.id)!;
    expect(line.avgCostPerKgMinor).toBe(100_00);
    expect(line.wastageGrams).toBe(-500);
    expect(line.wastageValueMinor).toBe(-50_00);
    expect(line.countGrams).toBe(-500);
    expect(line.countValueMinor).toBe(-50_00);
    expect(line.adjustmentGrams).toBe(0);
    expect(line.netValueMinor).toBe(-100_00);
    expect(report.totalNetValueMinor).toBe(-100_00);
    expect(report.totalWastageValueMinor).toBe(-50_00);

    // A positive adjustment (found stock) offsets, valued the same way.
    await recordStockAdjustment(ctx.db, { ingredientId: chicken.id, grams: 200 }, actor);
    const after = await stockVarianceReport(ctx.db);
    const l2 = after.byIngredient.find((x) => x.ingredientId === chicken.id)!;
    expect(l2.adjustmentGrams).toBe(200);
    expect(l2.adjustmentValueMinor).toBe(20_00);
    expect(l2.netValueMinor).toBe(-80_00);
  });

  it('suggests buying up to par for ingredients at or below it, valued at cost', async () => {
    const { actor, chicken } = await setup();
    // Buy 10kg for Rs 1000 → Rs 100/kg. Par at 8kg.
    await createPurchase(ctx.db, { stockLines: [{ ingredientId: chicken.id, grams: 10000, costMinor: paisa(1000_00) }] }, actor);
    await setIngredientPar(ctx.db, chicken.id, 8000, actor);

    // 10kg on hand, above the 8kg par → not on the list.
    expect((await reorderSuggestions(ctx.db)).byIngredient).toHaveLength(0);

    // Waste 3kg → 7kg on hand, below par → suggest buying 1kg back to par.
    await recordWastage(ctx.db, { ingredientId: chicken.id, grams: 3000 }, actor);
    const report = await reorderSuggestions(ctx.db);
    const line = report.byIngredient.find((l) => l.ingredientId === chicken.id)!;
    expect(line.onHandGrams).toBe(7000);
    expect(line.parGrams).toBe(8000);
    expect(line.suggestedGrams).toBe(1000);
    expect(line.avgCostPerKgMinor).toBe(100_00);
    expect(line.estimatedCostMinor).toBe(100_00);
    expect(line.daysCover).toBeNull(); // no consumption recorded
    expect(report.totalEstimatedCostMinor).toBe(100_00);
    expect(report.lookbackDays).toBe(14);
  });

  it('does not suggest reorder for an ingredient with no par set', async () => {
    const { actor, chicken } = await setup();
    await createPurchase(ctx.db, { stockLines: [{ ingredientId: chicken.id, grams: 100, costMinor: paisa(10_00) }] }, actor);
    expect((await reorderSuggestions(ctx.db)).byIngredient).toHaveLength(0);
  });

  it('tracks each buy price per kg and the trend between the last two', async () => {
    const { actor, chicken } = await setup();
    // Two buys: 5kg for Rs 500 (Rs 100/kg), then 5kg for Rs 600 (Rs 120/kg).
    await createPurchase(ctx.db, { stockLines: [{ ingredientId: chicken.id, grams: 5000, costMinor: paisa(500_00) }] }, actor);
    await createPurchase(ctx.db, { stockLines: [{ ingredientId: chicken.id, grams: 5000, costMinor: paisa(600_00) }] }, actor);

    const history = await ingredientPriceHistory(ctx.db, chicken.id);
    expect(history).toHaveLength(2);
    expect(history[0]?.costPerKgMinor).toBe(100_00);
    expect(history[1]?.costPerKgMinor).toBe(120_00);

    const trends = await ingredientPriceTrends(ctx.db);
    const line = trends.find((l) => l.ingredientId === chicken.id)!;
    expect(line.purchaseCount).toBe(2);
    expect(line.latestCostPerKgMinor).toBe(120_00);
    expect(line.previousCostPerKgMinor).toBe(100_00);
    expect(line.changePct).toBe(20); // +20%
  });

  it('shows a single buy with no change percentage', async () => {
    const { actor, chicken } = await setup();
    await createPurchase(ctx.db, { stockLines: [{ ingredientId: chicken.id, grams: 1000, costMinor: paisa(100_00) }] }, actor);
    const line = (await ingredientPriceTrends(ctx.db)).find((l) => l.ingredientId === chicken.id)!;
    expect(line.previousCostPerKgMinor).toBeNull();
    expect(line.changePct).toBeNull();
  });

  it('respects the date range', async () => {
    const { actor, chicken } = await setup();
    await createPurchase(ctx.db, { stockLines: [{ ingredientId: chicken.id, grams: 10000, costMinor: paisa(1000_00) }] }, actor);
    await recordWastage(ctx.db, { ingredientId: chicken.id, grams: 500 }, actor);
    // A window before any wastage sees nothing.
    const empty = await stockVarianceReport(ctx.db, { toExclusive: '2000-01-01T00:00:00.000Z' });
    expect(empty.byIngredient).toHaveLength(0);
    expect(empty.totalNetValueMinor).toBe(0);
  });
});
