import type { BillingTables } from '../../billing/tables.js';
import type { CatalogTables } from '../../catalog/tables.js';
import type { ConsumptionTables } from '../../consumption/tables.js';
import type { DeliveryTables } from '../../delivery/tables.js';
import type { GratuityTables } from '../../gratuity/tables.js';
import type { IdentityTables } from '../../identity/tables.js';
import type { InventoryTables } from '../../inventory/tables.js';
import type { OrderingTables } from '../../ordering/tables.js';
import type { PartnersTables } from '../../partners/tables.js';
import type { PurchasesTables } from '../../purchases/tables.js';
import type { RidersTables } from '../../riders/tables.js';
import type { SalariesTables } from '../../salaries/tables.js';
import type { SettingsTables } from '../../settings/tables.js';
import type { ShiftsTables } from '../../shifts/tables.js';
import type { TaxTables } from '../../tax/tables.js';
import type { UtilitiesTables } from '../../utilities/tables.js';
import type { SyncQueueTables } from '../sync-queue/tables.js';

/**
 * The single Kysely `Database` type, composed from each module's own
 * table interfaces. Kysely needs one schema type to query against, but
 * each module still owns and exports only its own slice — this file is
 * the one place they're stitched together, and it grows by one `extends`
 * per module, never by a module reaching into another's tables.
 */
export interface Database
  extends IdentityTables,
    SyncQueueTables,
    CatalogTables,
    InventoryTables,
    OrderingTables,
    PartnersTables,
    PurchasesTables,
    RidersTables,
    SalariesTables,
    BillingTables,
    GratuityTables,
    DeliveryTables,
    ConsumptionTables,
    TaxTables,
    UtilitiesTables,
    ShiftsTables,
    SettingsTables {}
