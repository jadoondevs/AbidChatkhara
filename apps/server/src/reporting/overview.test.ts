import { paisa } from '@pos/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createUser } from '../identity/service.js';
import { createIngredient, recordStockReceipt } from '../inventory/service.js';
import { createPartner } from '../partners/service.js';
import { createTestDb } from '../platform/db/test-helpers.js';
import { createPurchase, createPurchaseCategory } from '../purchases/service.js';
import { createSalaryPayment, createWorker } from '../salaries/service.js';
import { createUtilityBill, createUtilityType } from '../utilities/service.js';
import { ownerOverview } from './service.js';

/** The current local month as YYYY-MM — overview scopes purchases, wages
 * and bills to it, and they are recorded "now". */
function thisMonth(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

describe('owner overview', () => {
  let ctx: ReturnType<typeof createTestDb>;

  afterEach(() => {
    ctx?.sqlite.close();
  });

  it('sums expenses (purchases + wages + utilities), nets against sales, and values stock', async () => {
    ctx = createTestDb();
    const admin = await createUser(ctx.db, { name: 'Admin', username: 'admin', password: '9999', role: 'admin' }, { actorId: null, terminalId: 'seed' });
    const actor = { actorId: admin.id, terminalId: 'till-1' };

    // A purchase is a pure expense now (partner + category + amount): Rs 1000.
    const partner = await createPartner(ctx.db, 'Supplier', actor);
    const category = await createPurchaseCategory(ctx.db, { name: 'Groceries' }, actor);
    await createPurchase(ctx.db, { partnerId: partner.id, categoryId: category.id, amountMinor: paisa(1000_00) }, actor);

    const chicken = await createIngredient(ctx.db, { name: 'Chicken' }, actor);
    // Stock is received on the inventory side with its cost: 2kg worth Rs 1000.
    await recordStockReceipt(ctx.db, { ingredientId: chicken.id, grams: 2000, costMinor: paisa(1000_00) }, actor);

    const worker = await createWorker(ctx.db, { name: 'Cook', dailyRateMinor: paisa(500_00) }, actor);
    await createSalaryPayment(ctx.db, { workerId: worker.id, amountMinor: paisa(500_00) }, actor);

    const electricity = await createUtilityType(ctx.db, { name: 'Electricity' }, actor);
    const month = thisMonth();
    await createUtilityBill(ctx.db, { typeId: electricity.id, amountMinor: paisa(300_00), billingMonth: month, paidOn: `${month}-15` }, actor);

    const overview = await ownerOverview(ctx.db, month);

    expect(overview.purchasesMinor).toBe(1000_00);
    expect(overview.salariesMinor).toBe(500_00);
    expect(overview.utilitiesMinor).toBe(300_00);
    expect(overview.expensesMinor).toBe(1800_00);
    // No sales rung up, so net is a loss of the total spend.
    expect(overview.salesMinor).toBe(0);
    expect(overview.netMinor).toBe(-1800_00);
    // Stock bought and not consumed is valued at what was paid.
    expect(overview.stockValueMinor).toBe(1000_00);
  });

  it('excludes a different month', async () => {
    ctx = createTestDb();
    const admin = await createUser(ctx.db, { name: 'Admin', username: 'admin', password: '9999', role: 'admin' }, { actorId: null, terminalId: 'seed' });
    const actor = { actorId: admin.id, terminalId: 'till-1' };
    const worker = await createWorker(ctx.db, { name: 'Cook' }, actor);
    await createSalaryPayment(ctx.db, { workerId: worker.id, amountMinor: paisa(500_00) }, actor);

    // A month with nothing recorded in it.
    const overview = await ownerOverview(ctx.db, '2000-01');
    expect(overview.salariesMinor).toBe(0);
    expect(overview.expensesMinor).toBe(0);
  });
});
