import { paisa } from '@pos/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createUser } from '../identity/service.js';
import { createTestDb } from '../platform/db/test-helpers.js';
import { createPurchaseSource } from '../purchases/service.js';
import {
  createUtilityBill,
  createUtilityType,
  deleteUtilityType,
  listUtilityBills,
  listUtilityTypes,
  renameUtilityType,
  setUtilityTypeActive,
  utilityReport,
  voidUtilityBill,
} from './service.js';

/**
 * The monthly utility-bill ledger: a pure record of the overheads the
 * restaurant pays (electricity, gas, rent, …), scoped by the month a bill
 * is for, reversible by void, and never netted against sales or the
 * Z-report.
 */
describe('utilities', () => {
  let ctx: ReturnType<typeof createTestDb>;

  afterEach(() => {
    ctx?.sqlite.close();
  });

  async function setup() {
    ctx = createTestDb();
    const admin = await createUser(ctx.db, { name: 'Admin', username: 'admin', password: '9999', role: 'admin' }, { actorId: null, terminalId: 'seed' });
    const actor = { actorId: admin.id, terminalId: 'till-1' };
    const electricity = await createUtilityType(ctx.db, { name: 'Electricity' }, actor);
    const gas = await createUtilityType(ctx.db, { name: 'Gas' }, actor);
    return { admin, actor, electricity, gas };
  }

  describe('utility types', () => {
    it('creates, lists active-only, renames and retires', async () => {
      const { actor, electricity, gas } = await setup();
      expect((await listUtilityTypes(ctx.db)).map((t) => t.name)).toEqual(['Electricity', 'Gas']);

      expect((await renameUtilityType(ctx.db, electricity.id, 'Power', actor)).name).toBe('Power');

      await setUtilityTypeActive(ctx.db, gas.id, false, actor);
      expect((await listUtilityTypes(ctx.db)).map((t) => t.name)).toEqual(['Power']);
      expect((await listUtilityTypes(ctx.db, { includeInactive: true })).map((t) => t.name)).toEqual(['Power', 'Gas']);
    });

    it('deletes an unused type outright but retires one already used', async () => {
      const { actor, electricity, gas } = await setup();
      expect(await deleteUtilityType(ctx.db, gas.id, actor)).toBe('deleted');
      expect((await listUtilityTypes(ctx.db, { includeInactive: true })).some((t) => t.id === gas.id)).toBe(false);

      await createUtilityBill(ctx.db, { typeId: electricity.id, amountMinor: paisa(5000_00), billingMonth: '2026-10', paidOn: '2026-10-05' }, actor);
      expect(await deleteUtilityType(ctx.db, electricity.id, actor)).toBe('retired');
      expect((await listUtilityTypes(ctx.db, { includeInactive: true })).find((t) => t.id === electricity.id)).toMatchObject({ active: false });
    });
  });

  describe('recording a bill', () => {
    it('records the kind, amount, month and paid-on date', async () => {
      const { actor, electricity } = await setup();
      const bill = await createUtilityBill(
        ctx.db,
        { typeId: electricity.id, amountMinor: paisa(5000_00), billingMonth: '2026-10', paidOn: '2026-11-03', note: 'K-Electric' },
        actor,
      );
      expect(bill).toMatchObject({
        typeName: 'Electricity',
        amountMinor: 5000_00,
        billingMonth: '2026-10',
        paidOn: '2026-11-03',
        note: 'K-Electric',
        voided: false,
      });
      expect(bill.createdByName).toBe('Admin');
    });

    it('refuses a zero amount, a bad month, a bad date, and an inactive type', async () => {
      const { actor, electricity, gas } = await setup();
      await expect(createUtilityBill(ctx.db, { typeId: electricity.id, amountMinor: paisa(0), billingMonth: '2026-10', paidOn: '2026-10-01' }, actor)).rejects.toThrow(/greater than zero/);
      await expect(createUtilityBill(ctx.db, { typeId: electricity.id, amountMinor: paisa(100_00), billingMonth: '2026-13', paidOn: '2026-10-01' }, actor)).rejects.toThrow(/YYYY-MM/);
      await expect(createUtilityBill(ctx.db, { typeId: electricity.id, amountMinor: paisa(100_00), billingMonth: '2026-10', paidOn: '2026-10-40' }, actor)).rejects.toThrow(/YYYY-MM-DD/);

      await setUtilityTypeActive(ctx.db, gas.id, false, actor);
      await expect(createUtilityBill(ctx.db, { typeId: gas.id, amountMinor: paisa(100_00), billingMonth: '2026-10', paidOn: '2026-10-01' }, actor)).rejects.toThrow(/no longer active/);
    });

    it('records the bill against a paid-from source (reusing the purchase sources)', async () => {
      const { actor, electricity } = await setup();
      const drawer = await createPurchaseSource(ctx.db, { name: 'Cash drawer' }, actor);
      const bill = await createUtilityBill(ctx.db, { typeId: electricity.id, amountMinor: paisa(5000_00), billingMonth: '2026-10', paidOn: '2026-10-05', sourceId: drawer.id }, actor);
      expect(bill).toMatchObject({ sourceId: drawer.id, sourceName: 'Cash drawer' });
    });
  });

  describe('voiding a bill', () => {
    it('voids with a reason, drops it from the live list and totals, and refuses a second void', async () => {
      const { actor, electricity } = await setup();
      const a = await createUtilityBill(ctx.db, { typeId: electricity.id, amountMinor: paisa(5000_00), billingMonth: '2026-10', paidOn: '2026-10-05' }, actor);
      const b = await createUtilityBill(ctx.db, { typeId: electricity.id, amountMinor: paisa(3000_00), billingMonth: '2026-10', paidOn: '2026-10-06' }, actor);

      const voided = await voidUtilityBill(ctx.db, a.id, { reason: 'duplicate' }, actor);
      expect(voided).toMatchObject({ voided: true, voidReason: 'duplicate', voidedByName: 'Admin' });

      expect((await listUtilityBills(ctx.db)).map((x) => x.id)).toEqual([b.id]);
      const report = await utilityReport(ctx.db, {});
      expect(report.totalMinor).toBe(3000_00);
      expect(report.count).toBe(1);

      expect((await listUtilityBills(ctx.db, { includeVoided: true })).map((x) => x.id).sort((x, y) => x - y)).toEqual([a.id, b.id].sort((x, y) => x - y));
      await expect(voidUtilityBill(ctx.db, a.id, { reason: 'again' }, actor)).rejects.toThrow(/already voided/);
    });
  });

  describe('scoping and report', () => {
    it('filters to one month and splits by type, source and month', async () => {
      const { actor, electricity, gas } = await setup();
      const drawer = await createPurchaseSource(ctx.db, { name: 'Cash drawer' }, actor);
      await createUtilityBill(ctx.db, { typeId: electricity.id, amountMinor: paisa(5000_00), billingMonth: '2026-10', paidOn: '2026-10-05', sourceId: drawer.id }, actor);
      await createUtilityBill(ctx.db, { typeId: gas.id, amountMinor: paisa(2000_00), billingMonth: '2026-10', paidOn: '2026-10-06' }, actor);
      await createUtilityBill(ctx.db, { typeId: electricity.id, amountMinor: paisa(4500_00), billingMonth: '2026-09', paidOn: '2026-09-30' }, actor);

      // One month only.
      const oct = await utilityReport(ctx.db, { month: '2026-10' });
      expect(oct.totalMinor).toBe(7000_00);
      expect(oct.count).toBe(2);
      expect(oct.byType).toEqual([
        { id: electricity.id, name: 'Electricity', count: 1, totalMinor: 5000_00 },
        { id: gas.id, name: 'Gas', count: 1, totalMinor: 2000_00 },
      ]);

      // Across all months: by-month history, newest first.
      const all = await utilityReport(ctx.db, {});
      expect(all.totalMinor).toBe(11500_00);
      expect(all.byMonth).toEqual([
        { id: 0, name: '2026-10', count: 2, totalMinor: 7000_00 },
        { id: 0, name: '2026-09', count: 1, totalMinor: 4500_00 },
      ]);
      expect(all.bySource).toEqual([
        { id: 0, name: '—', count: 2, totalMinor: 6500_00 },
        { id: drawer.id, name: 'Cash drawer', count: 1, totalMinor: 5000_00 },
      ]);
    });
  });
});
