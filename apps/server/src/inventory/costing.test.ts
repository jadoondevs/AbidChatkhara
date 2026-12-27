import { paisa } from '@pos/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createCategory, createItem, setItemPrice } from '../catalog/service.js';
import { createUser } from '../identity/service.js';
import { createTestDb } from '../platform/db/test-helpers.js';
import { createPurchase } from '../purchases/service.js';
import { createIngredient, recipeCostingReport, setRecipeComponent } from './service.js';

/**
 * Inventory phase 6: recipe costing — what each dish costs to make from its
 * recipe at weighted-average ingredient cost, and the margin against price.
 */
describe('recipe costing', () => {
  let ctx: ReturnType<typeof createTestDb>;

  afterEach(() => {
    ctx?.sqlite.close();
  });

  it('costs a dish from its recipe and reports the margin', async () => {
    ctx = createTestDb();
    const admin = await createUser(ctx.db, { name: 'Admin', username: 'admin', password: '9999', role: 'admin' }, { actorId: null, terminalId: 'seed' });
    const actor = { actorId: admin.id, terminalId: 'till-1' };

    const chicken = await createIngredient(ctx.db, { name: 'Chicken' }, actor);
    const rice = await createIngredient(ctx.db, { name: 'Rice' }, actor);
    // Chicken: 2kg cost Rs 1000 → Rs 500/kg → Rs 0.50/g.
    await createPurchase(ctx.db, { stockLines: [{ ingredientId: chicken.id, grams: 2000, costMinor: paisa(1000_00) }] }, actor);
    // Rice: 5kg cost Rs 1000 → Rs 200/kg → Rs 0.20/g.
    await createPurchase(ctx.db, { stockLines: [{ ingredientId: rice.id, grams: 5000, costMinor: paisa(1000_00) }] }, actor);

    const cat = await createCategory(ctx.db, { name: 'Rice dishes' }, actor);
    const biryani = await createItem(ctx.db, { categoryId: cat.id, name: 'Chicken Biryani' }, actor);
    // Recipe: 250g chicken (Rs 125) + 300g rice (Rs 60) = Rs 185 cost.
    await setRecipeComponent(ctx.db, { itemId: biryani.id, ingredientId: chicken.id, grams: 250 }, actor);
    await setRecipeComponent(ctx.db, { itemId: biryani.id, ingredientId: rice.id, grams: 300 }, actor);
    await setItemPrice(ctx.db, biryani.id, paisa(400_00), actor);

    const report = await recipeCostingReport(ctx.db);
    const line = report.byItem.find((l) => l.itemId === biryani.id)!;
    expect(line.componentCount).toBe(2);
    expect(line.costMinor).toBe(185_00);
    expect(line.hasAllCosts).toBe(true);
    expect(line.priceMinor).toBe(400_00);
    expect(line.marginMinor).toBe(215_00);
    expect(line.marginPct).toBeCloseTo(53.75, 2);
  });

  it('flags a dish whose ingredient has no purchase cost yet', async () => {
    ctx = createTestDb();
    const admin = await createUser(ctx.db, { name: 'Admin', username: 'admin', password: '9999', role: 'admin' }, { actorId: null, terminalId: 'seed' });
    const actor = { actorId: admin.id, terminalId: 'till-1' };

    const spice = await createIngredient(ctx.db, { name: 'Spice mix' }, actor);
    const cat = await createCategory(ctx.db, { name: 'Sides' }, actor);
    const item = await createItem(ctx.db, { categoryId: cat.id, name: 'Masala' }, actor);
    await setRecipeComponent(ctx.db, { itemId: item.id, ingredientId: spice.id, grams: 50 }, actor);
    // No price set, no purchases → cost 0, incomplete, null margin.

    const report = await recipeCostingReport(ctx.db);
    const line = report.byItem.find((l) => l.itemId === item.id)!;
    expect(line.costMinor).toBe(0);
    expect(line.hasAllCosts).toBe(false);
    expect(line.priceMinor).toBeNull();
    expect(line.marginMinor).toBeNull();
    expect(line.marginPct).toBeNull();
  });
});
