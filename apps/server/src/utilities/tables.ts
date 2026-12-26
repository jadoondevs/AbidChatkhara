import type { Paisa } from '@pos/shared';
import type { Generated } from 'kysely';

/** The owner's configurable list of utility kinds (Electricity, Gas, Rent,
 * …), managed under Setup; see migration 0029. */
export interface UtilityTypeTable {
  id: Generated<number>;
  name: string;
  active: number;
  sort_order: number;
  created_at: string;
}

/** One utility bill: one kind, one amount, for one month. A correction is
 * a void (voided = 1), never an edit — an append-only, reversible ledger.
 * Scoped by billing_month, not by shift. */
export interface UtilityBillTable {
  id: Generated<number>;
  utility_type_id: number;
  amount_minor: Paisa;
  billing_month: string;
  paid_on: string;
  payment_source_id: number | null;
  note: string | null;
  created_by: number;
  created_at: string;
  voided: number;
  voided_by: number | null;
  voided_at: string | null;
  void_reason: string | null;
}

export interface UtilitiesTables {
  utility_type: UtilityTypeTable;
  utility_bill: UtilityBillTable;
}
