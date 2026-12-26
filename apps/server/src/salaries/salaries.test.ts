import { paisa } from '@pos/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createUser } from '../identity/service.js';
import { createTestDb } from '../platform/db/test-helpers.js';
import { createPurchaseSource } from '../purchases/service.js';
import { openShift } from '../shifts/service.js';
import {
  createSalaryPayment,
  createWorker,
  deleteWorker,
  listSalaryPayments,
  listWorkers,
  renameWorker,
  salaryReport,
  setWorkerActive,
  setWorkerDailyRate,
  voidSalaryPayment,
} from './service.js';

/**
 * The daily staff-wage ledger: a pure record of who was paid, how much,
 * which shift it fell under and where the money came from — scoped by
 * shift like an order, reversible by void, and never netted against sales
 * or the Z-report.
 */
describe('salaries', () => {
  let ctx: ReturnType<typeof createTestDb>;

  afterEach(() => {
    ctx?.sqlite.close();
  });

  async function setup() {
    ctx = createTestDb();
    const admin = await createUser(ctx.db, { name: 'Admin', username: 'admin', password: '9999', role: 'admin' }, { actorId: null, terminalId: 'seed' });
    const actor = { actorId: admin.id, terminalId: 'till-1' };
    const bilal = await createWorker(ctx.db, { name: 'Bilal (cook)', dailyRateMinor: paisa(1500_00) }, actor);
    const sana = await createWorker(ctx.db, { name: 'Sana (helper)', dailyRateMinor: paisa(1000_00) }, actor);
    return { admin, actor, bilal, sana };
  }

  describe('workers', () => {
    it('creates with a daily rate, lists active-only, renames, changes rate and retires', async () => {
      const { actor, bilal, sana } = await setup();
      expect((await listWorkers(ctx.db)).map((w) => w.name)).toEqual(['Bilal (cook)', 'Sana (helper)']);
      expect((await listWorkers(ctx.db)).find((w) => w.id === bilal.id)?.dailyRateMinor).toBe(1500_00);

      expect((await renameWorker(ctx.db, bilal.id, 'Bilal Ahmed', actor)).name).toBe('Bilal Ahmed');
      expect((await setWorkerDailyRate(ctx.db, bilal.id, paisa(1800_00), actor)).dailyRateMinor).toBe(1800_00);

      await setWorkerActive(ctx.db, sana.id, false, actor);
      expect((await listWorkers(ctx.db)).map((w) => w.name)).toEqual(['Bilal Ahmed']);
      expect((await listWorkers(ctx.db, { includeInactive: true })).map((w) => w.name)).toEqual(['Bilal Ahmed', 'Sana (helper)']);
    });

    it('deletes an unused worker outright but retires one already paid', async () => {
      const { actor, bilal, sana } = await setup();
      // Sana is never paid → deleted.
      expect(await deleteWorker(ctx.db, sana.id, actor)).toBe('deleted');
      expect((await listWorkers(ctx.db, { includeInactive: true })).some((w) => w.id === sana.id)).toBe(false);

      // Bilal has a payment against him → retired, not deleted.
      await createSalaryPayment(ctx.db, { workerId: bilal.id, amountMinor: paisa(1500_00) }, actor);
      expect(await deleteWorker(ctx.db, bilal.id, actor)).toBe('retired');
      expect((await listWorkers(ctx.db, { includeInactive: true })).find((w) => w.id === bilal.id)).toMatchObject({ active: false });
    });

    it('refuses a negative daily rate', async () => {
      const { actor } = await setup();
      await expect(createWorker(ctx.db, { name: 'X', dailyRateMinor: paisa(-1) }, actor)).rejects.toThrow(/cannot be negative/);
    });
  });

  describe('recording a salary payment', () => {
    it('records the payout, defaults nothing but takes the amount given, and ties it to the open shift', async () => {
      const { actor, bilal } = await setup();
      const shift = await openShift(ctx.db, { openingCashMinor: paisa(0) }, actor);

      const pay = await createSalaryPayment(ctx.db, { workerId: bilal.id, amountMinor: paisa(1500_00), note: 'Full day' }, actor);
      expect(pay).toMatchObject({ workerName: 'Bilal (cook)', amountMinor: 1500_00, note: 'Full day', shiftId: shift.id, voided: false });
      expect(pay.createdByName).toBe('Admin');
    });

    it('still records when no shift is open — tagged to the date, shift_id null', async () => {
      const { actor, sana } = await setup();
      const pay = await createSalaryPayment(ctx.db, { workerId: sana.id, amountMinor: paisa(500_00) }, actor);
      expect(pay.shiftId).toBeNull();
      expect(pay.note).toBeNull();
    });

    it('refuses a zero amount and an inactive worker', async () => {
      const { actor, bilal, sana } = await setup();
      await expect(createSalaryPayment(ctx.db, { workerId: bilal.id, amountMinor: paisa(0) }, actor)).rejects.toThrow(/greater than zero/);
      await setWorkerActive(ctx.db, sana.id, false, actor);
      await expect(createSalaryPayment(ctx.db, { workerId: sana.id, amountMinor: paisa(100_00) }, actor)).rejects.toThrow(/no longer active/);
    });

    it('records the payout against a paid-from source (reusing the purchase sources)', async () => {
      const { actor, bilal } = await setup();
      const drawer = await createPurchaseSource(ctx.db, { name: 'Cash drawer' }, actor);
      const pay = await createSalaryPayment(ctx.db, { workerId: bilal.id, amountMinor: paisa(1500_00), sourceId: drawer.id }, actor);
      expect(pay).toMatchObject({ sourceId: drawer.id, sourceName: 'Cash drawer' });
    });
  });

  describe('voiding a salary payment', () => {
    it('voids with a reason, drops it from the live list and totals, and refuses a second void', async () => {
      const { actor, bilal } = await setup();
      const a = await createSalaryPayment(ctx.db, { workerId: bilal.id, amountMinor: paisa(1500_00) }, actor);
      const b = await createSalaryPayment(ctx.db, { workerId: bilal.id, amountMinor: paisa(800_00) }, actor);

      const voided = await voidSalaryPayment(ctx.db, a.id, { reason: 'wrong worker' }, actor);
      expect(voided).toMatchObject({ voided: true, voidReason: 'wrong worker', voidedByName: 'Admin' });

      expect((await listSalaryPayments(ctx.db)).map((p) => p.id)).toEqual([b.id]);
      const report = await salaryReport(ctx.db, {});
      expect(report.totalMinor).toBe(800_00);
      expect(report.count).toBe(1);

      expect((await listSalaryPayments(ctx.db, { includeVoided: true })).map((p) => p.id).sort((x, y) => x - y)).toEqual([a.id, b.id].sort((x, y) => x - y));
      await expect(voidSalaryPayment(ctx.db, a.id, { reason: 'again' }, actor)).rejects.toThrow(/already voided/);
    });
  });

  describe('listing and scoping', () => {
    it('scopes to one shift by shiftId, winning over the date range', async () => {
      const { actor, bilal } = await setup();
      const shift = await openShift(ctx.db, { openingCashMinor: paisa(0) }, actor);
      await createSalaryPayment(ctx.db, { workerId: bilal.id, amountMinor: paisa(1500_00) }, actor);

      const past = { fromInclusive: '2000-01-01T00:00:00.000Z', toExclusive: '2000-01-02T00:00:00.000Z' };
      expect(await listSalaryPayments(ctx.db, { shiftId: shift.id, ...past })).toHaveLength(1);
      expect(await listSalaryPayments(ctx.db, { shiftId: shift.id + 999 })).toEqual([]);
    });

    it('filters by worker', async () => {
      const { actor, bilal, sana } = await setup();
      await createSalaryPayment(ctx.db, { workerId: bilal.id, amountMinor: paisa(1500_00) }, actor);
      await createSalaryPayment(ctx.db, { workerId: sana.id, amountMinor: paisa(1000_00) }, actor);
      expect((await listSalaryPayments(ctx.db, { workerId: bilal.id })).map((p) => p.amountMinor)).toEqual([1500_00]);
    });
  });

  describe('salary report', () => {
    it('totals the wages and splits by worker and by source, biggest first', async () => {
      const { actor, bilal, sana } = await setup();
      const drawer = await createPurchaseSource(ctx.db, { name: 'Cash drawer' }, actor);
      await createSalaryPayment(ctx.db, { workerId: bilal.id, amountMinor: paisa(1500_00), sourceId: drawer.id }, actor);
      await createSalaryPayment(ctx.db, { workerId: bilal.id, amountMinor: paisa(1500_00), sourceId: drawer.id }, actor);
      await createSalaryPayment(ctx.db, { workerId: sana.id, amountMinor: paisa(1000_00) }, actor);

      const report = await salaryReport(ctx.db, {});
      expect(report.totalMinor).toBe(4000_00);
      expect(report.count).toBe(3);
      expect(report.byWorker).toEqual([
        { id: bilal.id, name: 'Bilal (cook)', count: 2, totalMinor: 3000_00 },
        { id: sana.id, name: 'Sana (helper)', count: 1, totalMinor: 1000_00 },
      ]);
      expect(report.bySource).toEqual([
        { id: drawer.id, name: 'Cash drawer', count: 2, totalMinor: 3000_00 },
        { id: 0, name: '—', count: 1, totalMinor: 1000_00 },
      ]);
    });
  });
});
