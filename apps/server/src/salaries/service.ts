import { sum, type Paisa } from '@pos/shared';
import type { Kysely } from 'kysely';
import { recordAudit } from '../identity/audit.js';
import type { ActorContext } from '../identity/service.js';
import type { Database } from '../platform/db/types.js';

/** A salary payment and its void write a non-null `created_by` /
 * `voided_by`, so they need a real user — not the nullable system actor.
 * Mirrors purchases' PurchaseActor. */
export interface SalaryActor {
  readonly actorId: number;
  readonly terminalId: string;
}

/**
 * The daily staff-wage ledger.
 *
 * The restaurant pays its workers a daily wage; this records each payout —
 * who, how much, which shift it fell under, and where the money came from.
 * It is a PURE record, exactly like purchases: nothing here is netted
 * against sales, revenue, the cash drawer or the Z-report. A payout is
 * scoped by the open shift's id like an order, so a shift's wages are
 * correct across midnight and reuse the same shift/date reporting.
 */

// ---------------------------------------------------------------------
// Workers (configured under Setup, the owner's own list)
// ---------------------------------------------------------------------

export interface WorkerSummary {
  readonly id: number;
  readonly name: string;
  readonly dailyRateMinor: Paisa;
  readonly active: boolean;
  readonly sortOrder: number;
  readonly createdAt: string;
}

interface WorkerRow {
  id: number;
  name: string;
  daily_rate_minor: Paisa;
  active: number;
  sort_order: number;
  created_at: string;
}

function toWorkerSummary(row: WorkerRow): WorkerSummary {
  return {
    id: row.id,
    name: row.name,
    dailyRateMinor: row.daily_rate_minor,
    active: row.active === 1,
    sortOrder: row.sort_order,
    createdAt: row.created_at,
  };
}

export async function createWorker(
  db: Kysely<Database>,
  input: { name: string; dailyRateMinor?: Paisa | undefined; sortOrder?: number | undefined },
  actor: ActorContext,
): Promise<WorkerSummary> {
  if (!input.name.trim()) throw new Error('a worker needs a name');
  const rate = input.dailyRateMinor ?? (0 as Paisa);
  if (rate < 0) throw new Error('a daily rate cannot be negative');
  const now = new Date().toISOString();
  const max = await db.selectFrom('worker').select(db.fn.max('sort_order').as('max')).executeTakeFirst();
  const sortOrder = input.sortOrder ?? (max?.max ?? 0) + 1;
  const row = await db
    .insertInto('worker')
    .values({ name: input.name.trim(), daily_rate_minor: rate, active: 1, sort_order: sortOrder, created_at: now })
    .returningAll()
    .executeTakeFirstOrThrow();
  const summary = toWorkerSummary(row);
  await recordAudit(db, {
    actorId: actor.actorId,
    terminalId: actor.terminalId,
    action: 'worker.create',
    entity: 'worker',
    entityId: row.id,
    after: summary,
  });
  return summary;
}

export async function listWorkers(db: Kysely<Database>, opts: { includeInactive?: boolean | undefined } = {}): Promise<WorkerSummary[]> {
  let query = db.selectFrom('worker').selectAll();
  if (!opts.includeInactive) query = query.where('active', '=', 1);
  const rows = await query.orderBy('sort_order', 'asc').orderBy('name', 'asc').execute();
  return rows.map(toWorkerSummary);
}

export async function renameWorker(db: Kysely<Database>, id: number, name: string, actor: ActorContext): Promise<WorkerSummary> {
  if (!name.trim()) throw new Error('a worker needs a name');
  const before = await db.selectFrom('worker').selectAll().where('id', '=', id).executeTakeFirst();
  if (!before) throw new Error(`worker ${id} not found`);
  const after = await db.updateTable('worker').set({ name: name.trim() }).where('id', '=', id).returningAll().executeTakeFirstOrThrow();
  await recordAudit(db, {
    actorId: actor.actorId,
    terminalId: actor.terminalId,
    action: 'worker.rename',
    entity: 'worker',
    entityId: id,
    before: toWorkerSummary(before),
    after: toWorkerSummary(after),
  });
  return toWorkerSummary(after);
}

/** Set a worker's standing daily wage. Does NOT rewrite history: payments
 * already recorded keep the amount they were saved with; this only changes
 * what the salary form pre-fills from now on. */
export async function setWorkerDailyRate(db: Kysely<Database>, id: number, dailyRateMinor: Paisa, actor: ActorContext): Promise<WorkerSummary> {
  if (dailyRateMinor < 0) throw new Error('a daily rate cannot be negative');
  const before = await db.selectFrom('worker').selectAll().where('id', '=', id).executeTakeFirst();
  if (!before) throw new Error(`worker ${id} not found`);
  const after = await db.updateTable('worker').set({ daily_rate_minor: dailyRateMinor }).where('id', '=', id).returningAll().executeTakeFirstOrThrow();
  await recordAudit(db, {
    actorId: actor.actorId,
    terminalId: actor.terminalId,
    action: 'worker.set_rate',
    entity: 'worker',
    entityId: id,
    before: toWorkerSummary(before),
    after: toWorkerSummary(after),
  });
  return toWorkerSummary(after);
}

export async function setWorkerActive(db: Kysely<Database>, id: number, active: boolean, actor: ActorContext): Promise<WorkerSummary> {
  const before = await db.selectFrom('worker').selectAll().where('id', '=', id).executeTakeFirst();
  if (!before) throw new Error(`worker ${id} not found`);
  const after = await db.updateTable('worker').set({ active: active ? 1 : 0 }).where('id', '=', id).returningAll().executeTakeFirstOrThrow();
  await recordAudit(db, {
    actorId: actor.actorId,
    terminalId: actor.terminalId,
    action: active ? 'worker.reactivate' : 'worker.deactivate',
    entity: 'worker',
    entityId: id,
    before: toWorkerSummary(before),
    after: toWorkerSummary(after),
  });
  return toWorkerSummary(after);
}

export type WorkerRemoval = 'deleted' | 'retired';

/** Delete-or-retire a worker, the same rule the purchase lists use: a
 * worker nothing has been paid against is deleted outright (clearing a
 * mistake); one with salary history is retired so it leaves the picker but
 * stays attached to the payments that reference it. */
export async function deleteWorker(db: Kysely<Database>, id: number, actor: ActorContext): Promise<WorkerRemoval> {
  return db.transaction().execute(async (trx) => {
    const worker = await trx.selectFrom('worker').selectAll().where('id', '=', id).executeTakeFirst();
    if (!worker) throw new Error(`worker ${id} not found`);

    const used = (await trx.selectFrom('salary_payment').select('id').where('worker_id', '=', id).limit(1).executeTakeFirst()) !== undefined;
    if (used) {
      if (worker.active === 0) return 'retired';
      await trx.updateTable('worker').set({ active: 0 }).where('id', '=', id).execute();
      await recordAudit(trx, {
        actorId: actor.actorId,
        terminalId: actor.terminalId,
        action: 'worker.retire',
        entity: 'worker',
        entityId: id,
        before: toWorkerSummary(worker),
        after: toWorkerSummary({ ...worker, active: 0 }),
      });
      return 'retired';
    }

    await recordAudit(trx, {
      actorId: actor.actorId,
      terminalId: actor.terminalId,
      action: 'worker.delete',
      entity: 'worker',
      entityId: id,
      before: toWorkerSummary(worker),
    });
    await trx.deleteFrom('worker').where('id', '=', id).execute();
    return 'deleted';
  });
}

// ---------------------------------------------------------------------
// Salary payments
// ---------------------------------------------------------------------

export interface SalaryPaymentSummary {
  readonly id: number;
  readonly shiftId: number | null;
  readonly workerId: number;
  readonly workerName: string;
  readonly amountMinor: Paisa;
  readonly sourceId: number | null;
  readonly sourceName: string | null;
  readonly note: string | null;
  readonly createdBy: number;
  readonly createdByName: string | null;
  readonly createdAt: string;
  readonly voided: boolean;
  readonly voidedBy: number | null;
  readonly voidedByName: string | null;
  readonly voidedAt: string | null;
  readonly voidReason: string | null;
}

interface SalaryJoinedRow {
  id: number;
  shift_id: number | null;
  worker_id: number;
  worker_name: string;
  amount_minor: Paisa;
  payment_source_id: number | null;
  source_name: string | null;
  note: string | null;
  created_by: number;
  created_by_name: string | null;
  created_at: string;
  voided: number;
  voided_by: number | null;
  voided_by_name: string | null;
  voided_at: string | null;
  void_reason: string | null;
}

function toSalaryPaymentSummary(row: SalaryJoinedRow): SalaryPaymentSummary {
  return {
    id: row.id,
    shiftId: row.shift_id,
    workerId: row.worker_id,
    workerName: row.worker_name,
    amountMinor: row.amount_minor,
    sourceId: row.payment_source_id,
    sourceName: row.source_name,
    note: row.note,
    createdBy: row.created_by,
    createdByName: row.created_by_name,
    createdAt: row.created_at,
    voided: row.voided === 1,
    voidedBy: row.voided_by,
    voidedByName: row.voided_by_name,
    voidedAt: row.voided_at,
    voidReason: row.void_reason,
  };
}

function salarySelect(db: Kysely<Database>) {
  return db
    .selectFrom('salary_payment')
    .innerJoin('worker', 'worker.id', 'salary_payment.worker_id')
    .innerJoin('user as creator', 'creator.id', 'salary_payment.created_by')
    .leftJoin('user as voider', 'voider.id', 'salary_payment.voided_by')
    .leftJoin('purchase_source', 'purchase_source.id', 'salary_payment.payment_source_id')
    .select([
      'salary_payment.id as id',
      'salary_payment.shift_id as shift_id',
      'salary_payment.worker_id as worker_id',
      'worker.name as worker_name',
      'salary_payment.amount_minor as amount_minor',
      'salary_payment.payment_source_id as payment_source_id',
      'purchase_source.name as source_name',
      'salary_payment.note as note',
      'salary_payment.created_by as created_by',
      'creator.name as created_by_name',
      'salary_payment.created_at as created_at',
      'salary_payment.voided as voided',
      'salary_payment.voided_by as voided_by',
      'voider.name as voided_by_name',
      'salary_payment.voided_at as voided_at',
      'salary_payment.void_reason as void_reason',
    ]);
}

export interface CreateSalaryPaymentInput {
  readonly workerId: number;
  readonly amountMinor: Paisa;
  /** Where the money came from (reuses the purchase "paid from" sources).
   * Optional — a payout can be saved without one. */
  readonly sourceId?: number | undefined;
  readonly note?: string | undefined;
}

export async function createSalaryPayment(db: Kysely<Database>, input: CreateSalaryPaymentInput, actor: SalaryActor): Promise<SalaryPaymentSummary> {
  if (!(input.amountMinor > 0)) throw new Error('a salary payment needs an amount greater than zero');

  const worker = await db.selectFrom('worker').select(['id', 'active']).where('id', '=', input.workerId).executeTakeFirst();
  if (!worker) throw new Error(`worker ${input.workerId} not found`);
  if (worker.active === 0) throw new Error('that worker is no longer active');

  if (input.sourceId !== undefined) {
    const source = await db.selectFrom('purchase_source').select(['id', 'active']).where('id', '=', input.sourceId).executeTakeFirst();
    if (!source) throw new Error(`payment source ${input.sourceId} not found`);
    if (source.active === 0) throw new Error('that payment source is no longer active');
  }

  // Tag the payout with whichever shift is open — the same shape order and
  // purchase creation use. No open shift is fine: it carries shift_id null
  // and still falls under its date.
  const openShift = await db.selectFrom('shift').select('id').where('closed_at', 'is', null).executeTakeFirst();

  const note = input.note?.trim() ? input.note.trim() : null;
  const now = new Date().toISOString();

  const inserted = await db
    .insertInto('salary_payment')
    .values({
      shift_id: openShift?.id ?? null,
      worker_id: input.workerId,
      amount_minor: input.amountMinor,
      payment_source_id: input.sourceId ?? null,
      note,
      created_by: actor.actorId,
      created_at: now,
      voided: 0,
      voided_by: null,
      voided_at: null,
      void_reason: null,
    })
    .returning('id')
    .executeTakeFirstOrThrow();

  const summary = await getSalaryPayment(db, inserted.id);
  if (!summary) throw new Error('salary payment vanished immediately after insert');
  await recordAudit(db, {
    actorId: actor.actorId,
    terminalId: actor.terminalId,
    action: 'salary_payment.create',
    entity: 'salary_payment',
    entityId: inserted.id,
    after: summary,
  });
  return summary;
}

export async function getSalaryPayment(db: Kysely<Database>, id: number): Promise<SalaryPaymentSummary | null> {
  const row = await salarySelect(db).where('salary_payment.id', '=', id).executeTakeFirst();
  return row ? toSalaryPaymentSummary(row as SalaryJoinedRow) : null;
}

/** Void a salary payment — the only correction. Keeps the row (and its
 * audit), so the ledger is append-only and reversible; a mistake is voided
 * and re-entered. */
export async function voidSalaryPayment(db: Kysely<Database>, id: number, input: { reason: string }, actor: SalaryActor): Promise<SalaryPaymentSummary> {
  if (!input.reason.trim()) throw new Error('voiding a salary payment needs a reason');
  const before = await getSalaryPayment(db, id);
  if (!before) throw new Error(`salary payment ${id} not found`);
  if (before.voided) throw new Error('that salary payment is already voided');

  await db
    .updateTable('salary_payment')
    .set({ voided: 1, voided_by: actor.actorId, voided_at: new Date().toISOString(), void_reason: input.reason.trim() })
    .where('id', '=', id)
    .execute();

  const after = await getSalaryPayment(db, id);
  if (!after) throw new Error('salary payment vanished during void');
  await recordAudit(db, {
    actorId: actor.actorId,
    terminalId: actor.terminalId,
    action: 'salary_payment.void',
    entity: 'salary_payment',
    entityId: id,
    before,
    after,
  });
  return after;
}

export interface SalaryQueryOptions {
  readonly fromInclusive?: string | undefined;
  readonly toExclusive?: string | undefined;
  /** Scope to one shift (by the payment's own `shift_id`) instead of the
   * date range. When set, the range is ignored — the shift-wins rule. */
  readonly shiftId?: number | undefined;
  readonly workerId?: number | undefined;
  readonly sourceId?: number | undefined;
  /** Voided payments are left out by default; the ledger total is of live
   * payments only. */
  readonly includeVoided?: boolean | undefined;
}

export async function listSalaryPayments(db: Kysely<Database>, opts: SalaryQueryOptions = {}): Promise<SalaryPaymentSummary[]> {
  let query = salarySelect(db);
  if (opts.shiftId !== undefined) {
    query = query.where('salary_payment.shift_id', '=', opts.shiftId);
  } else {
    if (opts.fromInclusive) query = query.where('salary_payment.created_at', '>=', opts.fromInclusive);
    if (opts.toExclusive) query = query.where('salary_payment.created_at', '<', opts.toExclusive);
  }
  if (opts.workerId !== undefined) query = query.where('salary_payment.worker_id', '=', opts.workerId);
  if (opts.sourceId !== undefined) query = query.where('salary_payment.payment_source_id', '=', opts.sourceId);
  if (!opts.includeVoided) query = query.where('salary_payment.voided', '=', 0);
  const rows = await query.orderBy('salary_payment.created_at', 'desc').orderBy('salary_payment.id', 'desc').execute();
  return rows.map((row) => toSalaryPaymentSummary(row as SalaryJoinedRow));
}

// ---------------------------------------------------------------------
// Salary report
// ---------------------------------------------------------------------

export interface SalaryGroupLine {
  readonly id: number;
  readonly name: string;
  readonly count: number;
  readonly totalMinor: Paisa;
}

export interface SalaryReport {
  readonly totalMinor: Paisa;
  readonly count: number;
  readonly byWorker: SalaryGroupLine[];
  /** By where the money came from. A payment without a source groups under
   * a "—" line with id 0. */
  readonly bySource: SalaryGroupLine[];
  readonly payments: SalaryPaymentSummary[];
}

function groupBy(payments: readonly SalaryPaymentSummary[], key: (p: SalaryPaymentSummary) => { id: number; name: string }): SalaryGroupLine[] {
  const by = new Map<number, { name: string; amounts: Paisa[] }>();
  for (const payment of payments) {
    const k = key(payment);
    const entry = by.get(k.id) ?? { name: k.name, amounts: [] };
    entry.amounts.push(payment.amountMinor);
    by.set(k.id, entry);
  }
  return [...by.entries()]
    .map(([id, { name, amounts }]) => ({ id, name, count: amounts.length, totalMinor: sum(amounts) }))
    .sort((a, b) => b.totalMinor - a.totalMinor || a.name.localeCompare(b.name));
}

/**
 * The salary payments over a shift or a date range: the grand total, the
 * same money split by worker and by source, and the underlying rows.
 * Voided payments are excluded — this is the real spend.
 */
export async function salaryReport(
  db: Kysely<Database>,
  opts: Pick<SalaryQueryOptions, 'fromInclusive' | 'toExclusive' | 'shiftId' | 'workerId' | 'sourceId'> = {},
): Promise<SalaryReport> {
  const payments = await listSalaryPayments(db, { ...opts, includeVoided: false });
  return {
    totalMinor: sum(payments.map((p) => p.amountMinor)),
    count: payments.length,
    byWorker: groupBy(payments, (p) => ({ id: p.workerId, name: p.workerName })),
    bySource: groupBy(payments, (p) => ({ id: p.sourceId ?? 0, name: p.sourceName ?? '—' })),
    payments,
  };
}
