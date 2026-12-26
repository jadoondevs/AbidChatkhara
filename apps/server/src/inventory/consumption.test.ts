import { paisa } from '@pos/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { recordPayment, refundOrder } from '../billing/service.js';
import { createPaymentMethod } from '../billing/service.js';
import { createCategory, createItem, setItemPrice } from '../catalog/service.js';
import { createUser } from '../identity/service.js';
import { addLine, billOrder, createOrder } from '../ordering/service.js';
import { createPartner, setItemOwnership } from '../partners/service.js';
import { createTestDb } from '../platform/db/test-helpers.js';
import { createPurchase, createPurchaseCategory } from '../purchases/service.js';
import { createIngredient, setRecipeComponent, stockConsumptionReport, stockOnHand } from './service.js';

/**
 * Inventory phase 3: a paid bill deducts the stock its recipes consumed,
 * and a refund returns it. Warn-only — stock may go negative, which is a
 * signal, never a block on a sale.
 */
describe('stock consumption on paid bills', () => {
  let ctx: ReturnType<typeof createTestDb>;

  afterEach(() => {
    ctx?.sqlite.close();
  });

  async function setup() {
    ctx = createTestDb();
    const admin = await createUser(ctx.db, { name: 'Admin', username: 'admin', password: '9999', role: 'admin' }, { actorId: null, terminalId: 'seed' });
    const actor = { actorId: admin.id, terminalId: 'till-1' };

    const category = await createCategory(ctx.db, { name: 'Mains' }, actor);
    const biryani = await createItem(ctx.db, { categoryId: category.id, name: 'Chicken Biryani' }, actor);
    await setItemPrice(ctx.db, biryani.id, paisa(1000_00), actor);
    const partner = await createPartner(ctx.db, 'Restaurant', actor);
    await setItemOwnership(ctx.db, biryani.id, [{ partnerId: partner.id, shareBp: 10_000 }], actor);

    const cash = await createPaymentMethod(ctx.db, { code: 'cash', displayName: 'Cash', kind: 'cash' }, actor);

    // A dish with a recipe: 250 g chicken per plate.
    const chicken = await createIngredient(ctx.db, { name: 'Biryani chicken' }, actor);
    await setRecipeComponent(ctx.db, { itemId: biryani.id, ingredientId: chicken.id, grams: 250 }, actor);

    // Start with stock from a purchase: 15 kg chicken.
    const purchaseCategory = await createPurchaseCategory(ctx.db, { name: 'Meat' }, actor);
    await createPurchase(
      ctx.db,
      { partnerId: partner.id, categoryId: purchaseCategory.id, amountMinor: paisa(18000_00), stockLines: [{ ingredientId: chicken.id, grams: 15000, costMinor: paisa(18000_00) }] },
      actor,
    );

    return { actor, biryani, chicken, cash, partner };
  }

  async function payFor(itemId: number, qty: number, cashId: number, actor: { actorId: number; terminalId: string }) {
    const order = await createOrder(ctx.db, { orderType: 'takeaway' }, actor);
    await addLine(ctx.db, order.id, { itemId, qty }, actor);
    const billed = await billOrder(ctx.db, order.id, {}, actor);
    await recordPayment(ctx.db, order.id, { paymentMethodId: cashId, amountMinor: billed.totalMinor }, actor);
    return order;
  }

  it('deducts recipe stock when the bill is paid', async () => {
    const { actor, biryani, chicken, cash } = await setup();
    await payFor(biryani.id, 2, cash.id, actor); // 2 plates × 250 g = 500 g

    expect((await stockOnHand(ctx.db)).find((s) => s.ingredientId === chicken.id)?.grams).toBe(15000 - 500);

    const consumption = await stockConsumptionReport(ctx.db, {});
    expect(consumption.totalGrams).toBe(500);
    expect(consumption.byIngredient).toEqual([{ ingredientId: chicken.id, ingredientName: 'Biryani chicken', grams: 500 }]);
  });

  it('returns the stock when the order is refunded in full', async () => {
    const { actor, biryani, chicken, cash } = await setup();
    const order = await payFor(biryani.id, 2, cash.id, actor);
    expect((await stockOnHand(ctx.db)).find((s) => s.ingredientId === chicken.id)?.grams).toBe(14500);

    await refundOrder(ctx.db, order.id, { reason: 'customer left' }, actor);

    expect((await stockOnHand(ctx.db)).find((s) => s.ingredientId === chicken.id)?.grams).toBe(15000);
    // Consumption nets to zero after the refund.
    expect((await stockConsumptionReport(ctx.db, {})).byIngredient).toEqual([]);
  });

  it('warns but never blocks when a sale drives stock negative', async () => {
    const { actor, biryani, chicken, cash } = await setup();
    // 61 plates × 250 g = 15,250 g against 15,000 g on hand → −250 g.
    await payFor(biryani.id, 61, cash.id, actor);
    expect((await stockOnHand(ctx.db)).find((s) => s.ingredientId === chicken.id)?.grams).toBe(15000 - 15250);
  });

  it('consumes nothing for a dish that has no recipe', async () => {
    const { actor, cash, partner } = await setup();
    const category = await createCategory(ctx.db, { name: 'Drinks' }, actor);
    const cola = await createItem(ctx.db, { categoryId: category.id, name: 'Cola' }, actor);
    await setItemPrice(ctx.db, cola.id, paisa(100_00), actor);
    await setItemOwnership(ctx.db, cola.id, [{ partnerId: partner.id, shareBp: 10_000 }], actor);

    await payFor(cola.id, 3, cash.id, actor);
    // No recipe → no consumption recorded at all.
    expect((await stockConsumptionReport(ctx.db, {})).byIngredient).toEqual([]);
  });
});
