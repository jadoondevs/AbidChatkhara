import type { Paisa } from '@pos/shared';
import type { Generated } from 'kysely';

/** The owner's configurable list of workers paid a daily wage (managed
 * under Setup). Separate from `user` (sign-in) and `person` (staff meals);
 * see migration 0028. `daily_rate_minor` pre-fills the salary form. */
export interface WorkerTable {
  id: Generated<number>;
  name: string;
  daily_rate_minor: Paisa;
  active: number;
  sort_order: number;
  created_at: string;
}

/** One salary payout: one worker, one amount. A correction is a void
 * (voided = 1), never an edit — an append-only, reversible ledger. The
 * "paid from" source reuses the purchase sources. */
export interface SalaryPaymentTable {
  id: Generated<number>;
  shift_id: number | null;
  worker_id: number;
  amount_minor: Paisa;
  payment_source_id: number | null;
  note: string | null;
  created_by: number;
  created_at: string;
  voided: number;
  voided_by: number | null;
  voided_at: string | null;
  void_reason: string | null;
}

export interface SalariesTables {
  worker: WorkerTable;
  salary_payment: SalaryPaymentTable;
}
