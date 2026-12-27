import { paisa } from '@pos/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createPaymentMethod, recordPayment } from '../billing/service.js';
import { createCategory, createItem, setItemPrice } from '../catalog/service.js';
import { createUser } from '../identity/service.js';
import { createIngredient, setRecipeComponent } from '../inventory/service.js';
import { createPurchase } from '../purchases/service.js';
import { addLine, billOrder, createOrder } from '../ordering/service.js';
import { createPartner, setItemOwnership } from '../partners/service.js';
import { createTestDb } from '../platform/db/test-helpers.js';
import { menuEngineeringReport } from './service.js';

/**
 * Menu engineering: dishes placed on the popularity × margin grid, so the
 * owner can tell a Star (sells well, good margin) from a Dog (neither).
 */
describe('menuEngineeringReport', () => {
  let ctx: ReturnType<typeof createTestDb>;

  afterEach(() => {
    ctx?.sqlite.close();
  });

  async function sell(actor: { actorId: number; terminalId: string }, cashId: number, itemId: number, qty: number): Promise<void> {
    const order = await createOrder(ctx.db, { orderType: 'takeaway' }, actor);
    await addLine(ctx.db, order.id, { itemId, qty, modifierIds: [] }, actor);
    const billed = await billOrder(ctx.db, order.id, {}, actor);
    await recordPayment(ctx.db, order.id, { paymentMethodId: cashId, amountMinor: billed.totalMinor }, actor);
  }

  it('classifies a popular high-margin dish as a star and an unpopular thin one as a dog', async () => {
    ctx = createTestDb();
    const admin = await createUser(ctx.db, { name: 'Admin', username: 'admin', password: '9999', role: 'admin' }, { actorId: null, terminalId: 'seed' });
    const actor = { actorId: admin.id, terminalId: 'till-1' };
    const cash = await createPaymentMethod(ctx.db, { code: 'cash', displayName: 'Cash', kind: 'cash' }, actor);

    // One ingredient at a known cost: 10kg for Rs 1000 → Rs 0.10/g.
    const base = await createIngredient(ctx.db, { name: 'Base' }, actor);
    await createPurchase(ctx.db, { stockLines: [{ ingredientId: base.id, grams: 10000, costMinor: paisa(1000_00) }] }, actor);

    const cat = await createCategory(ctx.db, { name: 'Mains' }, actor);
    const owner = await createPartner(ctx.db, 'Owner', actor);
    // Star: 100g base (cost Rs 10), priced Rs 200 → Rs 190 margin.
    const star = await createItem(ctx.db, { categoryId: cat.id, name: 'Star Dish' }, actor);
    await setRecipeComponent(ctx.db, { itemId: star.id, ingredientId: base.id, grams: 100 }, actor);
    await setItemPrice(ctx.db, star.id, paisa(200_00), actor);
    await setItemOwnership(ctx.db, star.id, [{ partnerId: owner.id, shareBp: 10_000 }], actor);
    // Dog: 100g base (cost Rs 10), priced Rs 20 → Rs 10 margin (thin).
    const dog = await createItem(ctx.db, { categoryId: cat.id, name: 'Dog Dish' }, actor);
    await setRecipeComponent(ctx.db, { itemId: dog.id, ingredientId: base.id, grams: 100 }, actor);
    await setItemPrice(ctx.db, dog.id, paisa(20_00), actor);
    await setItemOwnership(ctx.db, dog.id, [{ partnerId: owner.id, shareBp: 10_000 }], actor);

    // Star sells a lot, dog barely.
    await sell(actor, cash.id, star.id, 20);
    await sell(actor, cash.id, dog.id, 1);

    const report = await menuEngineeringReport(ctx.db);
    const byId = new Map(report.byItem.map((l) => [l.itemId, l]));

    const starLine = byId.get(star.id)!;
    expect(starLine.klass).toBe('star');
    expect(starLine.unitMarginMinor).toBe(190_00);
    expect(starLine.qty).toBe(20);
    expect(starLine.totalMarginMinor).toBe(190_00 * 20);

    const dogLine = byId.get(dog.id)!;
    expect(dogLine.klass).toBe('dog');
    expect(dogLine.unitMarginMinor).toBe(10_00);
    expect(dogLine.qty).toBe(1);

    expect(report.totalQty).toBe(21);
    // Stars are listed before dogs.
    expect(report.byItem[0]?.itemId).toBe(star.id);
  });

  it('excludes dishes with no price set and returns empty when nothing is costed', async () => {
    ctx = createTestDb();
    const admin = await createUser(ctx.db, { name: 'Admin', username: 'admin', password: '9999', role: 'admin' }, { actorId: null, terminalId: 'seed' });
    const actor = { actorId: admin.id, terminalId: 'till-1' };
    const cat = await createCategory(ctx.db, { name: 'Mains' }, actor);
    const base = await createIngredient(ctx.db, { name: 'Base' }, actor);
    // A recipe but no price → not on the grid.
    const noPrice = await createItem(ctx.db, { categoryId: cat.id, name: 'Unpriced' }, actor);
    await setRecipeComponent(ctx.db, { itemId: noPrice.id, ingredientId: base.id, grams: 50 }, actor);

    const report = await menuEngineeringReport(ctx.db);
    expect(report.byItem).toHaveLength(0);
    expect(report.totalQty).toBe(0);
  });
});
