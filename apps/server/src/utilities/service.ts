import { sum, type Paisa } from '@pos/shared';
import type { Kysely } from 'kysely';
import { recordAudit } from '../identity/audit.js';
import type { ActorContext } from '../identity/service.js';
import type { Database } from '../platform/db/types.js';

/** A utility bill and its void write a non-null `created_by` / `voided_by`,
 * so they need a real user — not the nullable system actor. Mirrors
 * purchases' PurchaseActor. */
export interface UtilityActor {
  readonly actorId: number;
  readonly terminalId: string;
}

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

/**
 * The monthly utility-bill ledger.
 *
 * Electricity, gas, water, rent, internet — the overheads the restaurant
 * pays periodically. Each bill is recorded against the month it is FOR, so
 * every month's expenses are on the books. A PURE record, exactly like
 * purchases and salaries: nothing here is netted against sales, the cash
 * drawer or the Z-report. Scoped by month, not by shift.
 */

// ---------------------------------------------------------------------
// Utility types (configured under Setup, the owner's own list)
// ---------------------------------------------------------------------

export interface UtilityTypeSummary {
  readonly id: number;
  readonly name: string;
  readonly active: boolean;
  readonly sortOrder: number;
  readonly createdAt: string;
}

interface UtilityTypeRow {
  id: number;
  name: string;
  active: number;
  sort_order: number;
  created_at: string;
}

function toUtilityTypeSummary(row: UtilityTypeRow): UtilityTypeSummary {
  return { id: row.id, name: row.name, active: row.active === 1, sortOrder: row.sort_order, createdAt: row.created_at };
}

export async function createUtilityType(
  db: Kysely<Database>,
  input: { name: string; sortOrder?: number | undefined },
  actor: ActorContext,
): Promise<UtilityTypeSummary> {
  if (!input.name.trim()) throw new Error('a utility type needs a name');
  const now = new Date().toISOString();
  const max = await db.selectFrom('utility_type').select(db.fn.max('sort_order').as('max')).executeTakeFirst();
  const sortOrder = input.sortOrder ?? (max?.max ?? 0) + 1;
  const row = await db
    .insertInto('utility_type')
    .values({ name: input.name.trim(), active: 1, sort_order: sortOrder, created_at: now })
    .returningAll()
    .executeTakeFirstOrThrow();
  const summary = toUtilityTypeSummary(row);
  await recordAudit(db, {
    actorId: actor.actorId,
    terminalId: actor.terminalId,
    action: 'utility_type.create',
    entity: 'utility_type',
    entityId: row.id,
    after: summary,
  });
  return summary;
}

export async function listUtilityTypes(db: Kysely<Database>, opts: { includeInactive?: boolean | undefined } = {}): Promise<UtilityTypeSummary[]> {
  let query = db.selectFrom('utility_type').selectAll();
  if (!opts.includeInactive) query = query.where('active', '=', 1);
  const rows = await query.orderBy('sort_order', 'asc').orderBy('name', 'asc').execute();
  return rows.map(toUtilityTypeSummary);
}

export async function renameUtilityType(db: Kysely<Database>, id: number, name: string, actor: ActorContext): Promise<UtilityTypeSummary> {
  if (!name.trim()) throw new Error('a utility type needs a name');
  const before = await db.selectFrom('utility_type').selectAll().where('id', '=', id).executeTakeFirst();
  if (!before) throw new Error(`utility type ${id} not found`);
  const after = await db.updateTable('utility_type').set({ name: name.trim() }).where('id', '=', id).returningAll().executeTakeFirstOrThrow();
  await recordAudit(db, {
    actorId: actor.actorId,
    terminalId: actor.terminalId,
    action: 'utility_type.rename',
    entity: 'utility_type',
    entityId: id,
    before: toUtilityTypeSummary(before),
    after: toUtilityTypeSummary(after),
  });
  return toUtilityTypeSummary(after);
}

export async function setUtilityTypeActive(db: Kysely<Database>, id: number, active: boolean, actor: ActorContext): Promise<UtilityTypeSummary> {
  const before = await db.selectFrom('utility_type').selectAll().where('id', '=', id).executeTakeFirst();
  if (!before) throw new Error(`utility type ${id} not found`);
  const after = await db.updateTable('utility_type').set({ active: active ? 1 : 0 }).where('id', '=', id).returningAll().executeTakeFirstOrThrow();
  await recordAudit(db, {
    actorId: actor.actorId,
    terminalId: actor.terminalId,
    action: active ? 'utility_type.reactivate' : 'utility_type.deactivate',
    entity: 'utility_type',
    entityId: id,
    before: toUtilityTypeSummary(before),
    after: toUtilityTypeSummary(after),
  });
  return toUtilityTypeSummary(after);
}

export type UtilityTypeRemoval = 'deleted' | 'retired';

/** Delete-or-retire a utility type, the same rule the other config lists
 * use: deleted if nothing references it, retired otherwise. */
export async function deleteUtilityType(db: Kysely<Database>, id: number, actor: ActorContext): Promise<UtilityTypeRemoval> {
  return db.transaction().execute(async (trx) => {
    const type = await trx.selectFrom('utility_type').selectAll().where('id', '=', id).executeTakeFirst();
    if (!type) throw new Error(`utility type ${id} not found`);

    const used = (await trx.selectFrom('utility_bill').select('id').where('utility_type_id', '=', id).limit(1).executeTakeFirst()) !== undefined;
    if (used) {
      if (type.active === 0) return 'retired';
      await trx.updateTable('utility_type').set({ active: 0 }).where('id', '=', id).execute();
      await recordAudit(trx, {
        actorId: actor.actorId,
        terminalId: actor.terminalId,
        action: 'utility_type.retire',
        entity: 'utility_type',
        entityId: id,
        before: toUtilityTypeSummary(type),
        after: toUtilityTypeSummary({ ...type, active: 0 }),
      });
      return 'retired';
    }

    await recordAudit(trx, {
      actorId: actor.actorId,
      terminalId: actor.terminalId,
      action: 'utility_type.delete',
      entity: 'utility_type',
      entityId: id,
      before: toUtilityTypeSummary(type),
    });
    await trx.deleteFrom('utility_type').where('id', '=', id).execute();
    return 'deleted';
  });
}

// ---------------------------------------------------------------------
// Utility bills
// ---------------------------------------------------------------------

export interface UtilityBillSummary {
  readonly id: number;
  readonly typeId: number;
  readonly typeName: string;
  readonly amountMinor: Paisa;
  readonly billingMonth: string;
  readonly paidOn: string;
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

interface UtilityJoinedRow {
  id: number;
  utility_type_id: number;
  type_name: string;
  amount_minor: Paisa;
  billing_month: string;
  paid_on: string;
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

function toUtilityBillSummary(row: UtilityJoinedRow): UtilityBillSummary {
  return {
    id: row.id,
    typeId: row.utility_type_id,
    typeName: row.type_name,
    amountMinor: row.amount_minor,
    billingMonth: row.billing_month,
    paidOn: row.paid_on,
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

function utilitySelect(db: Kysely<Database>) {
  return db
    .selectFrom('utility_bill')
    .innerJoin('utility_type', 'utility_type.id', 'utility_bill.utility_type_id')
    .innerJoin('user as creator', 'creator.id', 'utility_bill.created_by')
    .leftJoin('user as voider', 'voider.id', 'utility_bill.voided_by')
    .leftJoin('purchase_source', 'purchase_source.id', 'utility_bill.payment_source_id')
    .select([
      'utility_bill.id as id',
      'utility_bill.utility_type_id as utility_type_id',
      'utility_type.name as type_name',
      'utility_bill.amount_minor as amount_minor',
      'utility_bill.billing_month as billing_month',
      'utility_bill.paid_on as paid_on',
      'utility_bill.payment_source_id as payment_source_id',
      'purchase_source.name as source_name',
      'utility_bill.note as note',
      'utility_bill.created_by as created_by',
      'creator.name as created_by_name',
      'utility_bill.created_at as created_at',
      'utility_bill.voided as voided',
      'utility_bill.voided_by as voided_by',
      'voider.name as voided_by_name',
      'utility_bill.voided_at as voided_at',
      'utility_bill.void_reason as void_reason',
    ]);
}

export interface CreateUtilityBillInput {
  readonly typeId: number;
  readonly amountMinor: Paisa;
  /** The month the bill is FOR, YYYY-MM. */
  readonly billingMonth: string;
  /** When it was paid, YYYY-MM-DD. */
  readonly paidOn: string;
  readonly sourceId?: number | undefined;
  readonly note?: string | undefined;
}

export async function createUtilityBill(db: Kysely<Database>, input: CreateUtilityBillInput, actor: UtilityActor): Promise<UtilityBillSummary> {
  if (!(input.amountMinor > 0)) throw new Error('a utility bill needs an amount greater than zero');
  if (!MONTH_RE.test(input.billingMonth)) throw new Error('billing month must be in YYYY-MM form');
  if (!DATE_RE.test(input.paidOn)) throw new Error('paid-on must be a date in YYYY-MM-DD form');

  const type = await db.selectFrom('utility_type').select(['id', 'active']).where('id', '=', input.typeId).executeTakeFirst();
  if (!type) throw new Error(`utility type ${input.typeId} not found`);
  if (type.active === 0) throw new Error('that utility type is no longer active');

  if (input.sourceId !== undefined) {
    const source = await db.selectFrom('purchase_source').select(['id', 'active']).where('id', '=', input.sourceId).executeTakeFirst();
    if (!source) throw new Error(`payment source ${input.sourceId} not found`);
    if (source.active === 0) throw new Error('that payment source is no longer active');
  }

  const note = input.note?.trim() ? input.note.trim() : null;
  const now = new Date().toISOString();

  const inserted = await db
    .insertInto('utility_bill')
    .values({
      utility_type_id: input.typeId,
      amount_minor: input.amountMinor,
      billing_month: input.billingMonth,
      paid_on: input.paidOn,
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

  const summary = await getUtilityBill(db, inserted.id);
  if (!summary) throw new Error('utility bill vanished immediately after insert');
  await recordAudit(db, {
    actorId: actor.actorId,
    terminalId: actor.terminalId,
    action: 'utility_bill.create',
    entity: 'utility_bill',
    entityId: inserted.id,
    after: summary,
  });
  return summary;
}

export async function getUtilityBill(db: Kysely<Database>, id: number): Promise<UtilityBillSummary | null> {
  const row = await utilitySelect(db).where('utility_bill.id', '=', id).executeTakeFirst();
  return row ? toUtilityBillSummary(row as UtilityJoinedRow) : null;
}

/** Void a utility bill — the only correction. Keeps the row (and its
 * audit), so the ledger is append-only and reversible. */
export async function voidUtilityBill(db: Kysely<Database>, id: number, input: { reason: string }, actor: UtilityActor): Promise<UtilityBillSummary> {
  if (!input.reason.trim()) throw new Error('voiding a utility bill needs a reason');
  const before = await getUtilityBill(db, id);
  if (!before) throw new Error(`utility bill ${id} not found`);
  if (before.voided) throw new Error('that utility bill is already voided');

  await db
    .updateTable('utility_bill')
    .set({ voided: 1, voided_by: actor.actorId, voided_at: new Date().toISOString(), void_reason: input.reason.trim() })
    .where('id', '=', id)
    .execute();

  const after = await getUtilityBill(db, id);
  if (!after) throw new Error('utility bill vanished during void');
  await recordAudit(db, {
    actorId: actor.actorId,
    terminalId: actor.terminalId,
    action: 'utility_bill.void',
    entity: 'utility_bill',
    entityId: id,
    before,
    after,
  });
  return after;
}

export interface UtilityQueryOptions {
  /** Filter to one month (YYYY-MM) that the bill is FOR. */
  readonly month?: string | undefined;
  readonly typeId?: number | undefined;
  readonly sourceId?: number | undefined;
  /** Voided bills are left out by default; the ledger total is of live
   * bills only. */
  readonly includeVoided?: boolean | undefined;
}

export async function listUtilityBills(db: Kysely<Database>, opts: UtilityQueryOptions = {}): Promise<UtilityBillSummary[]> {
  let query = utilitySelect(db);
  if (opts.month !== undefined) query = query.where('utility_bill.billing_month', '=', opts.month);
  if (opts.typeId !== undefined) query = query.where('utility_bill.utility_type_id', '=', opts.typeId);
  if (opts.sourceId !== undefined) query = query.where('utility_bill.payment_source_id', '=', opts.sourceId);
  if (!opts.includeVoided) query = query.where('utility_bill.voided', '=', 0);
  const rows = await query.orderBy('utility_bill.billing_month', 'desc').orderBy('utility_bill.paid_on', 'desc').orderBy('utility_bill.id', 'desc').execute();
  return rows.map((row) => toUtilityBillSummary(row as UtilityJoinedRow));
}

// ---------------------------------------------------------------------
// Utility report
// ---------------------------------------------------------------------

export interface UtilityGroupLine {
  readonly id: number;
  readonly name: string;
  readonly count: number;
  readonly totalMinor: Paisa;
}

export interface UtilityReport {
  readonly totalMinor: Paisa;
  readonly count: number;
  readonly byType: UtilityGroupLine[];
  /** By where the money came from. A bill without a source groups under a
   * "—" line with id 0. */
  readonly bySource: UtilityGroupLine[];
  /** One line per month (id unused, 0), newest first — the monthly expense
   * history. */
  readonly byMonth: UtilityGroupLine[];
  readonly bills: UtilityBillSummary[];
}

function groupBy(bills: readonly UtilityBillSummary[], key: (b: UtilityBillSummary) => { id: number; name: string }): UtilityGroupLine[] {
  const by = new Map<number, { name: string; amounts: Paisa[] }>();
  for (const bill of bills) {
    const k = key(bill);
    const entry = by.get(k.id) ?? { name: k.name, amounts: [] };
    entry.amounts.push(bill.amountMinor);
    by.set(k.id, entry);
  }
  return [...by.entries()]
    .map(([id, { name, amounts }]) => ({ id, name, count: amounts.length, totalMinor: sum(amounts) }))
    .sort((a, b) => b.totalMinor - a.totalMinor || a.name.localeCompare(b.name));
}

/** Months grouped and sorted newest-first (not by amount), so the history
 * reads chronologically. */
function byMonthLines(bills: readonly UtilityBillSummary[]): UtilityGroupLine[] {
  const by = new Map<string, Paisa[]>();
  for (const bill of bills) {
    const amounts = by.get(bill.billingMonth) ?? [];
    amounts.push(bill.amountMinor);
    by.set(bill.billingMonth, amounts);
  }
  return [...by.entries()]
    .map(([month, amounts]) => ({ id: 0, name: month, count: amounts.length, totalMinor: sum(amounts) }))
    .sort((a, b) => b.name.localeCompare(a.name));
}

/**
 * The utility bills for a month (or across all months): the grand total,
 * the same money split by type, by source and by month, and the underlying
 * rows. Voided bills are excluded — this is the real spend.
 */
export async function utilityReport(db: Kysely<Database>, opts: Pick<UtilityQueryOptions, 'month' | 'typeId' | 'sourceId'> = {}): Promise<UtilityReport> {
  const bills = await listUtilityBills(db, { ...opts, includeVoided: false });
  return {
    totalMinor: sum(bills.map((b) => b.amountMinor)),
    count: bills.length,
    byType: groupBy(bills, (b) => ({ id: b.typeId, name: b.typeName })),
    bySource: groupBy(bills, (b) => ({ id: b.sourceId ?? 0, name: b.sourceName ?? '—' })),
    byMonth: byMonthLines(bills),
    bills,
  };
}
