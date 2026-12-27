import type { Paisa } from '@pos/shared';

/**
 * Hand-written mirrors of the API's own Zod response schemas. The server
 * owns those schemas; duplicating the shapes here (rather than importing
 * the server package) keeps the frontend from depending on server code,
 * which would drag Kysely, better-sqlite3 and Fastify into a browser
 * build. `@pos/shared` still supplies the one type that genuinely must
 * be identical on both sides — Paisa — so money is never a bare number
 * here either.
 */

export type Role = 'server' | 'cashier' | 'manager' | 'admin';
export type OrderType = 'dine_in' | 'takeaway' | 'delivery';
export type OrderChannel = 'customer' | 'staff_meal' | 'owner_meal';
export type OrderStatus = 'open' | 'billed' | 'closed' | 'voided';
export type PaymentMethodKind = 'cash' | 'wallet' | 'bank_transfer' | 'card';
export type PersonKind = 'staff' | 'partner';
export type MealPolicy = 'free' | 'discounted' | 'full_price' | 'payroll_deduction';
export type SettlementType = 'house_expense' | 'payroll_deduction' | 'partner_personal';

export interface LoginResult {
  token: string;
  user: { id: number; name: string; username: string; role: Role };
}

/** Who is on today — names only, readable by anyone signed in. Not the
 * same as `User`, which is the admin's view and carries usernames. */
export interface RosterEntry {
  id: number;
  name: string;
  role: Role;
}

export interface User {
  id: number;
  name: string;
  username: string;
  role: Role;
  active: boolean;
}

export interface Category {
  id: number;
  name: string;
  sortOrder: number;
  active: boolean;
}

export interface MenuItem {
  id: number;
  categoryId: number;
  name: string;
  active: boolean;
  priceMinor: Paisa | null;
  available: boolean;
  /** Ids of the modifier groups this item offers — what the Menu screen
   * filters by. */
  modifierGroupIds: number[];
}

/**
 * `pricingMode` decides how an option's price is read (migration 0021):
 *  - 'variant' (a size): the option IS the line's price. The admin enters
 *    the final selling price, and the picker shows that final price.
 *  - 'add_on': the option is charged on top. The admin enters the extra,
 *    and the picker shows it as +Rs.
 * It is set explicitly, never guessed from the select counts — guessing
 * was what charged a Rs 200 size Rs 400.
 */
export type ModifierPricingMode = 'variant' | 'add_on';

export interface ModifierGroup {
  id: number;
  name: string;
  minSelect: number;
  maxSelect: number;
  pricingMode: ModifierPricingMode;
}

/**
 * NOTE: there is deliberately no `active` here. The `modifier` table has
 * no such column and `/api/modifiers` has never returned one — this type
 * used to claim it anyway, and because it arrived as `undefined`, every
 * `filter(m => m.active)` in the UI silently discarded every option.
 * That is what made a required modifier group unsatisfiable: the dialog
 * showed no choices, and the server then rejected the add.
 *
 * A modifier is removed by unlinking its group from the item, or by
 * deleting the modifier — not by a flag that does not exist.
 */
export interface Modifier {
  id: number;
  groupId: number;
  name: string;
  priceDeltaMinor: Paisa;
}

export interface OrderLineModifier {
  id: number;
  modifierId: number;
  modifierName: string;
  priceDeltaMinor: Paisa;
  grossMinor: Paisa;
  proratedDiscountMinor: Paisa;
  netSalesMinor: Paisa;
  allocationBaseMinor: Paisa;
}

export type VoidKind = 'correction' | 'void';

export interface OrderLine {
  id: number;
  /** What the item was called when it was sold — a snapshot, not a
   * lookup against today's menu. */
  itemName: string;
  itemId: number;
  qty: number;
  unitPriceMinor: Paisa;
  grossMinor: Paisa;
  proratedDiscountMinor: Paisa;
  netSalesMinor: Paisa;
  allocationBaseMinor: Paisa;
  voided: boolean;
  voidReason: string | null;
  voidApprovedBy: number | null;
  voidKind: VoidKind | null;
  /** What the kitchen was told about this line. */
  note: string | null;
  modifiers: OrderLineModifier[];
}

export interface OrderSummary {
  id: number;
  invoiceNo: number | null;
  orderType: OrderType;
  channel: OrderChannel;
  tableLabel: string | null;
  customerName: string | null;
  customerPhone: string | null;
  waiterId: number | null;
  riderId: number | null;
  beneficiaryPersonId: number | null;
  shiftId: number | null;
  openedAt: string;
  billedAt: string | null;
  firstBilledAt: string | null;
  closedAt: string | null;
  openedBy: number;
  closedBy: number | null;
  status: OrderStatus;
  subtotalMinor: Paisa;
  orderDiscountMinor: Paisa;
  discountReason: string | null;
  netSalesMinor: Paisa;
  taxMinor: Paisa;
  serviceChargeMinor: Paisa;
  /** The configured rate that produced it, or null when none did. */
  serviceChargeRateBp: number | null;
  /** A flat delivery fee owed to the rider — see migration 0024. */
  deliveryChargeMinor: Paisa;
  roundingAdjustmentMinor: Paisa;
  totalMinor: Paisa;
  version: number;
}

export interface FloorOrder extends OrderSummary {
  /** Item lines, voided ones included. */
  lineCount: number;
  /** Lines that still count — voided (removed) ones excluded. Zero means
   * the order holds nothing (even after a line was added and removed) and
   * can be cleared away. */
  liveLineCount: number;
  paidMinor: Paisa;
  balanceMinor: Paisa;
}

/** A row on the Orders screen: enough to recognise an order without a
 * second request per row. */
export interface OrderSearchResult extends OrderSummary {
  paidMinor: Paisa;
  balanceMinor: Paisa;
  lineCount: number;
  waiterName: string | null;
  settledByName: string | null;
  /** Distinct payment methods this order was settled with, in first-use
   * order — one for a normal bill, several for a split, empty if unpaid. */
  paymentMethods: string[];
}

export interface FloorBoard {
  open: FloorOrder[];
  awaitingPayment: FloorOrder[];
  completed: FloorOrder[];
}

export interface BillTotals {
  subtotalMinor: Paisa;
  orderDiscountMinor: Paisa;
  netSalesMinor: Paisa;
  taxMinor: Paisa;
  serviceChargeMinor: Paisa;
  serviceChargeRateBp: number | null;
  serviceChargeName: string;
  deliveryChargeMinor: Paisa;
  roundingAdjustmentMinor: Paisa;
  totalMinor: Paisa;
}

export interface HistoricalPayment {
  id: number;
  methodName: string;
  methodKind: string;
  amountMinor: Paisa;
  referenceNo: string | null;
  accountId: number | null;
  accountLabel: string | null;
  accountNumber: string | null;
  accountBankName: string | null;
  tenderedMinor: Paisa | null;
  changeMinor: Paisa | null;
  receivedAt: string;
  receivedByName: string | null;
  isRefund: boolean;
  reversedByPaymentId: number | null;
}

/** The complete record of one order, as it happened. */
export interface OrderHistory {
  order: OrderDetail;
  waiterName: string | null;
  openedByName: string | null;
  closedByName: string | null;
  beneficiaryName: string | null;
  payments: HistoricalPayment[];
  paidMinor: Paisa;
  balanceMinor: Paisa;
  changeGivenMinor: Paisa;
  partnerAllocations: {
    partnerId: number;
    partnerName: string;
    amountMinor: Paisa;
    shareBpSnapshot: number;
  }[];
}

export interface ServiceChargeSettings {
  enabled: boolean;
  rateBp: number;
  displayName: string;
  dineInOnly: boolean;
}

export interface PartnerRecord {
  partner: Partner;
  ownedItems: { itemId: number; itemName: string; shareBp: number }[];
  recentAllocations: {
    orderId: number;
    invoiceNo: number | null;
    closedAt: string | null;
    itemName: string;
    qty: number;
    shareBpSnapshot: number;
    amountMinor: Paisa;
    isReversal: boolean;
  }[];
  totalAllocatedMinor: Paisa;
}

export type PaymentAccountType = 'easypaisa' | 'bank' | 'other';

/** Where money actually goes. One method can have several. */
export interface PaymentAccount {
  id: number;
  paymentMethodId: number;
  accountType: PaymentAccountType;
  label: string;
  accountTitle: string | null;
  accountNumber: string | null;
  bankName: string | null;
  active: boolean;
  /** Whether these details print for a customer to pay into.
   * Independent of `active`. */
  printOnReceipt: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string | null;
}

/**
 * Everything the payment screen needs to decide what to offer for one
 * method. `blockedReason` is the server's own sentence — the screen
 * shows it rather than composing its own, so the block a cashier reads
 * is the rule the server will enforce.
 */
export interface PaymentOption {
  paymentMethodId: number;
  code: string;
  displayName: string;
  kind: PaymentMethodKind;
  requiresAccount: boolean;
  accounts: PaymentAccount[];
  blockedReason: string | null;
}

/** How a ticket was printed. `fallback` carries the ticket as HTML for
 * the browser's own print dialog — see api/printing.ts. */
export type PrintOutcome =
  | { method: 'thermal' }
  | { method: 'fallback'; reason: 'not_configured' | 'unreachable'; detail: string | null; html: string };

export interface RestaurantSettings {
  name: string;
  addressLine1: string;
  addressLine2: string;
  phone: string;
  registrationLine: string;
}

export interface ReceiptSettings {
  headerName: string;
  showAddress: boolean;
  showPhone: boolean;
  headerNote: string;
  footerMessage: string;
  footerNote: string;
  showOrderNumber: boolean;
  showTable: boolean;
  showWaiter: boolean;
  showPaymentAccounts: boolean;
  feedLines: number;
}

export interface PrinterSettings {
  host: string;
  port: number;
  enabled: boolean;
  /** 0 = leave the printer on its own setting; 1–8 = ESC/POS print
   * density. What makes ordinary receipt text dark. */
  densityLevel: number;
}

export interface AppSettings {
  restaurant: RestaurantSettings;
  receipt: ReceiptSettings;
  serviceCharge: ServiceChargeSettings;
}

export interface ConsumptionDetailLine {
  consumptionRecordId: number;
  orderId: number;
  invoiceNo: number | null;
  personId: number;
  personName: string;
  itemName: string;
  modifierNames: string;
  qty: number;
  menuValueMinor: Paisa;
  chargedMinor: Paisa;
  mealPolicy: string;
  settlementType: string | null;
  settlementStatus: string;
  consumedAt: string;
}

export interface OrderDetail extends OrderSummary {
  lines: OrderLine[];
  paidMinor: Paisa;
  balanceMinor: Paisa;
}

/** What the customer paid WITH — a type of payment, nothing more.
 * Where the money went is a PaymentAccount. */
export interface PaymentMethod {
  id: number;
  code: string;
  displayName: string;
  kind: PaymentMethodKind;
  active: boolean;
  sortOrder: number;
}

export interface Payment {
  id: number;
  orderId: number;
  paymentMethodId: number;
  amountMinor: Paisa;
  referenceNo: string | null;
  paymentAccountId: number | null;
  tenderedMinor: Paisa | null;
  changeMinor: Paisa | null;
  receivedBy: number;
  receivedAt: string;
  reversedByPaymentId: number | null;
}

export interface RecordPaymentResult {
  payment: Payment;
  changeMinor: Paisa | null;
  appliedMinor: Paisa;
  orderClosed: boolean;
  order: OrderSummary;
  invoiceNo: number | null;
}

export interface ConsumptionRecord {
  id: number;
  orderId: number;
  personId: number;
  personName: string;
  policySnapshot: { mealPolicy: MealPolicy; mealDiscountBp: number };
  menuValueMinor: Paisa;
  chargedMinor: Paisa;
  settlementMinor: Paisa;
  settlementType: SettlementType | null;
  createdAt: string;
}

export interface SettleConsumptionResult {
  consumptionRecord: ConsumptionRecord;
  payment: Payment | null;
  order: OrderSummary;
  invoiceNo: number;
}

export interface Partner {
  id: number;
  name: string;
  active: boolean;
  joinedAt: string;
  leftAt: string | null;
}

export interface Rider {
  id: number;
  name: string;
  active: boolean;
  createdAt: string;
}

export interface PurchaseCategory {
  id: number;
  name: string;
  active: boolean;
  sortOrder: number;
  createdAt: string;
}

/** A configurable "paid from" source for a purchase — Cash drawer, or a
 * person who fronted it. `isCashDrawer` marks the one that is the actual
 * till cash, used by the view-only "remaining in drawer" figure. */
export interface PurchaseSource {
  id: number;
  name: string;
  active: boolean;
  sortOrder: number;
  isCashDrawer: boolean;
  createdAt: string;
}

export interface Purchase {
  id: number;
  shiftId: number | null;
  /** Null on purchases recorded since the ingredient-first rework; set on
   * historic purchases. */
  partnerId: number | null;
  partnerName: string | null;
  categoryId: number | null;
  categoryName: string | null;
  description: string | null;
  amountMinor: Paisa;
  sourceId: number | null;
  sourceName: string | null;
  sourceIsCashDrawer: boolean;
  note: string | null;
  createdBy: number;
  createdByName: string | null;
  createdAt: string;
  voided: boolean;
  voidedBy: number | null;
  voidedByName: string | null;
  voidedAt: string | null;
  voidReason: string | null;
  /** Stock this purchase brought in: ingredient + grams + its cost. Empty
   * for a money-only purchase. */
  stockLines: PurchaseStockLine[];
  /** The non-stock lines on this purchase (gas, packaging, …). */
  otherLines: PurchaseOtherLine[];
}

/** One ingredient's intake on a purchase. */
export interface PurchaseStockLine {
  ingredientId: number;
  ingredientName: string;
  grams: number;
  costMinor: Paisa;
}

/** A non-stock line on a purchase: a named spend with an amount. */
export interface PurchaseOtherLine {
  id: number;
  description: string;
  amountMinor: Paisa;
}

/** An ingredient's current stock on hand, in grams (net of all movements). */
export interface StockOnHandLine {
  ingredientId: number;
  ingredientName: string;
  unit: string;
  active: boolean;
  grams: number;
  parGrams: number;
  low: boolean;
}

export interface RecipeCostLine {
  itemId: number;
  itemName: string;
  componentCount: number;
  costMinor: Paisa;
  hasAllCosts: boolean;
  priceMinor: Paisa | null;
  marginMinor: Paisa | null;
  marginPct: number | null;
}

export interface RecipeCostingReport {
  byItem: RecipeCostLine[];
}

export type MenuClass = 'star' | 'plowhorse' | 'puzzle' | 'dog';

export interface MenuEngineeringLine {
  itemId: number;
  itemName: string;
  qty: number;
  qtyShare: number;
  unitMarginMinor: Paisa;
  totalMarginMinor: Paisa;
  popular: boolean;
  profitable: boolean;
  klass: MenuClass;
}

export interface MenuEngineeringReport {
  byItem: MenuEngineeringLine[];
  popularityThreshold: number;
  avgUnitMarginMinor: Paisa;
  totalQty: number;
}

export interface StockVarianceLine {
  ingredientId: number;
  ingredientName: string;
  countGrams: number;
  wastageGrams: number;
  adjustmentGrams: number;
  avgCostPerKgMinor: Paisa;
  countValueMinor: Paisa;
  wastageValueMinor: Paisa;
  adjustmentValueMinor: Paisa;
  netValueMinor: Paisa;
}

export interface StockVarianceReport {
  byIngredient: StockVarianceLine[];
  totalCountValueMinor: Paisa;
  totalWastageValueMinor: Paisa;
  totalAdjustmentValueMinor: Paisa;
  totalNetValueMinor: Paisa;
}

export interface ReorderLine {
  ingredientId: number;
  ingredientName: string;
  unit: string;
  onHandGrams: number;
  parGrams: number;
  dailyUsageGrams: number;
  daysCover: number | null;
  suggestedGrams: number;
  avgCostPerKgMinor: Paisa;
  estimatedCostMinor: Paisa;
}

export interface ReorderReport {
  byIngredient: ReorderLine[];
  totalEstimatedCostMinor: Paisa;
  lookbackDays: number;
}

export interface PricePoint {
  purchaseId: number | null;
  at: string;
  grams: number;
  costMinor: Paisa;
  costPerKgMinor: Paisa;
}

export interface IngredientPriceTrendLine {
  ingredientId: number;
  ingredientName: string;
  purchaseCount: number;
  lastPurchasedAt: string;
  latestCostPerKgMinor: Paisa;
  previousCostPerKgMinor: Paisa | null;
  changePct: number | null;
}

export interface StockIntakeLine {
  ingredientId: number;
  ingredientName: string;
  grams: number;
  costMinor: Paisa;
}

/** "What came in" over a period: grams and money spent, per ingredient. */
export interface StockIntakeReport {
  totalCostMinor: Paisa;
  byIngredient: StockIntakeLine[];
}

export interface StockConsumptionLine {
  ingredientId: number;
  ingredientName: string;
  grams: number;
}

/** "What went out" over a period: grams consumed by paid bills, per
 * ingredient (net of refunds). */
export interface StockConsumptionReport {
  totalGrams: number;
  byIngredient: StockConsumptionLine[];
}

/** The result of a manual stock move: the ingredient and its new on-hand. */
export interface ManualStockResult {
  ingredientId: number;
  ingredientName: string;
  grams: number;
}

/** One movement in an ingredient's ledger (every reason). */
export interface StockMovementEntry {
  id: number;
  grams: number;
  costMinor: Paisa;
  reason: string;
  refType: string | null;
  refId: number | null;
  note: string | null;
  createdAt: string;
  createdByName: string | null;
}

export interface StockAdjustmentLine {
  ingredientId: number;
  ingredientName: string;
  wastageGrams: number;
  adjustmentGrams: number;
}

/** "Wastage & adjustments" over a period, per ingredient. */
export interface StockAdjustmentReport {
  totalWastageGrams: number;
  byIngredient: StockAdjustmentLine[];
}

export interface StockValuationLine {
  ingredientId: number;
  ingredientName: string;
  grams: number;
  avgCostPerKgMinor: Paisa;
  valueMinor: Paisa;
}

/** What the stock on hand is worth, at weighted-average purchase cost. */
export interface StockValuation {
  totalMinor: Paisa;
  byIngredient: StockValuationLine[];
}

/** The owner's monthly profit-and-loss at a glance. */
export interface OwnerOverview {
  month: string;
  salesMinor: Paisa;
  grossSalesMinor: Paisa;
  discountsMinor: Paisa;
  orderCount: number;
  purchasesMinor: Paisa;
  salariesMinor: Paisa;
  utilitiesMinor: Paisa;
  expensesMinor: Paisa;
  netMinor: Paisa;
  stockValueMinor: Paisa;
  lowStockCount: number;
  paymentMethodBreakdown: { paymentMethodId: number; paymentMethodName: string; totalMinor: Paisa }[];
}

export interface PurchaseGroupLine {
  id: number;
  name: string;
  count: number;
  totalMinor: Paisa;
}

export interface PurchaseReport {
  totalMinor: Paisa;
  count: number;
  drawerTotalMinor: Paisa;
  byCategory: PurchaseGroupLine[];
  byPartner: PurchaseGroupLine[];
  bySource: PurchaseGroupLine[];
  purchases: Purchase[];
}

/** A worker paid a daily wage. Separate from User (sign-in) and Person
 * (staff meals). `dailyRateMinor` pre-fills the salary form. */
export interface Worker {
  id: number;
  name: string;
  dailyRateMinor: Paisa;
  active: boolean;
  sortOrder: number;
  createdAt: string;
}

export interface SalaryPayment {
  id: number;
  shiftId: number | null;
  workerId: number;
  workerName: string;
  amountMinor: Paisa;
  sourceId: number | null;
  sourceName: string | null;
  note: string | null;
  createdBy: number;
  createdByName: string | null;
  createdAt: string;
  voided: boolean;
  voidedBy: number | null;
  voidedByName: string | null;
  voidedAt: string | null;
  voidReason: string | null;
}

export interface SalaryGroupLine {
  id: number;
  name: string;
  count: number;
  totalMinor: Paisa;
}

export interface SalaryReport {
  totalMinor: Paisa;
  count: number;
  byWorker: SalaryGroupLine[];
  bySource: SalaryGroupLine[];
  payments: SalaryPayment[];
}

/** A configurable utility kind (Electricity, Gas, Rent, …). */
export interface UtilityType {
  id: number;
  name: string;
  active: boolean;
  sortOrder: number;
  createdAt: string;
}

export interface UtilityBill {
  id: number;
  typeId: number;
  typeName: string;
  amountMinor: Paisa;
  /** The month the bill is for, YYYY-MM. */
  billingMonth: string;
  /** When it was paid, YYYY-MM-DD. */
  paidOn: string;
  sourceId: number | null;
  sourceName: string | null;
  note: string | null;
  createdBy: number;
  createdByName: string | null;
  createdAt: string;
  voided: boolean;
  voidedBy: number | null;
  voidedByName: string | null;
  voidedAt: string | null;
  voidReason: string | null;
}

export interface UtilityGroupLine {
  id: number;
  name: string;
  count: number;
  totalMinor: Paisa;
}

export interface UtilityReport {
  totalMinor: Paisa;
  count: number;
  byType: UtilityGroupLine[];
  bySource: UtilityGroupLine[];
  byMonth: UtilityGroupLine[];
  bills: UtilityBill[];
}

/** An ingredient the restaurant buys and consumes, tracked in grams.
 * Inventory phase 1 — the recipe book; no stock figures yet. */
export interface Ingredient {
  id: number;
  name: string;
  unit: string;
  active: boolean;
  sortOrder: number;
  createdAt: string;
  /** Reorder threshold in grams; 0 means no low-stock alert. */
  parGrams: number;
}

/** One line of a dish's recipe: how many grams of an ingredient it uses. */
export interface RecipeComponent {
  ingredientId: number;
  ingredientName: string;
  unit: string;
  grams: number;
  /** False once the ingredient has been retired — still shown so the
   * figure is not lost, flagged so it can be cleaned up. */
  ingredientActive: boolean;
}

/** How many ingredients each dish's recipe lists — the recipe-book overview. */
export interface RecipeCount {
  itemId: number;
  componentCount: number;
}

export interface OwnershipShare {
  partnerId: number;
  shareBp: number;
}

export interface Person {
  id: number;
  name: string;
  kind: PersonKind;
  active: boolean;
  mealPolicy: MealPolicy;
  mealDiscountBp: number;
}

export interface TaxRule {
  id: number;
  name: string;
  rateBp: number;
  appliesToCategoryId: number | null;
  appliesToOrderType: OrderType | null;
  inclusive: boolean;
  validFrom: string;
  validTo: string | null;
  active: boolean;
}

export interface Shift {
  id: number;
  openedAt: string;
  closedAt: string | null;
  openedBy: number;
  closedBy: number | null;
  openingCashMinor: Paisa;
  countedCashMinor: Paisa | null;
  expectedCashMinor: Paisa | null;
  varianceMinor: Paisa | null;
}

export interface BlockingOrder {
  id: number;
  orderType: string;
  status: string;
  tableLabel: string | null;
  lineCount: number;
  /** Lines that still count — voided (removed) ones excluded. Zero means
   * the order holds nothing and can be cleared rather than worked through. */
  liveLineCount: number;
  /** Null when nothing has ever been printed for it — an empty one is then
   * deletable outright. */
  firstBilledAt: string | null;
}

export interface ZReport {
  shift: Shift;
  grossSalesMinor: Paisa;
  customerSalesMinor: Paisa;
  consumptionMinor: Paisa;
  combinedSalesMinor: Paisa;
  consumptionUnchargedMinor: Paisa;
  discountsGivenMinor: Paisa;
  voidedSalesMinor: Paisa;
  taxCollectedMinor: Paisa;
  serviceChargeCollectedMinor: Paisa;
  deliveryChargeCollectedMinor: Paisa;
  roundingAdjustmentMinor: Paisa;
  openingFloatMinor: Paisa;
  cashPaymentsMinor: Paisa;
  cashTenderedMinor: Paisa;
  changeGivenMinor: Paisa;
  nonCashPaymentsMinor: Paisa;
  expectedCashMinor: Paisa;
  countedCashMinor: Paisa | null;
  varianceMinor: Paisa | null;
  paymentMethodBreakdown: { paymentMethodId: number; paymentMethodName: string; totalMinor: Paisa }[];
}

export interface WaiterPayoutLine {
  waiterId: number;
  waiterName: string;
  totalMinor: Paisa;
}

export interface RiderPayoutLine {
  riderId: number;
  riderName: string;
  totalMinor: Paisa;
}

/** One row in the Shift Reports list: a shift filed under the local day
 * it was opened on, with its headline takings. */
export interface ShiftReportListEntry {
  shift: Shift;
  businessDate: string;
  status: 'open' | 'closed';
  openedByName: string | null;
  closedByName: string | null;
  totalCollectedMinor: Paisa;
  orderCount: number;
}

export interface ShiftItemSalesLine {
  itemId: number;
  itemName: string;
  variantName: string;
  categoryName: string | null;
  qty: number;
  netSalesMinor: Paisa;
}

export interface ShiftPartnerShareLine {
  partnerId: number;
  partnerName: string;
  amountMinor: Paisa;
}

export interface ShiftCategorySalesLine {
  categoryName: string;
  qty: number;
  netSalesMinor: Paisa;
}

export interface ShiftOrderTypeLine {
  orderType: OrderType;
  orderCount: number;
  netSalesMinor: Paisa;
}

export interface ShiftPaymentMethodCountLine {
  paymentMethodId: number;
  paymentMethodName: string;
  orderCount: number;
  totalMinor: Paisa;
}

/** The complete per-shift report behind Reports → Shift Reports: the
 * shift's own Z-report plus item sales, partner share and the headline
 * figures, all filed under one business date. */
export interface ShiftReport {
  shift: Shift;
  businessDate: string;
  status: 'open' | 'closed';
  openedByName: string | null;
  closedByName: string | null;
  orderCount: number;
  totalCollectedMinor: Paisa;
  zReport: ZReport;
  itemSales: ShiftItemSalesLine[];
  categorySales: ShiftCategorySalesLine[];
  itemSalesQtyTotal: number;
  itemSalesTotalMinor: Paisa;
  partnerShare: ShiftPartnerShareLine[];
  partnerShareTotalMinor: Paisa;
  riderPayout: RiderPayoutLine[];
  riderPayoutTotalMinor: Paisa;
  orderTypeBreakdown: ShiftOrderTypeLine[];
  paymentMethodCounts: ShiftPaymentMethodCountLine[];
}

export interface DailySalesReport {
  grossSalesMinor: Paisa;
  discountsMinor: Paisa;
  serviceChargeMinor: Paisa;
  totalCollectedMinor: Paisa;
  customerSalesMinor: Paisa;
  consumptionMinor: Paisa;
  combinedSalesMinor: Paisa;
  taxCollectedMinor: Paisa;
  serviceChargeByWaiter: WaiterPayoutLine[];
  deliveryChargeMinor: Paisa;
  deliveryChargeByRider: RiderPayoutLine[];
  roundingAdjustmentMinor: Paisa;
  paymentMethodBreakdown: { paymentMethodId: number; paymentMethodName: string; totalMinor: Paisa }[];
  /** Customer bills closed in the range. Staff and owner meals are
   * excluded — they are consumption, not trade. */
  orderCount: number;
  /** Takings by local hour, for the dashboard bars. Only hours that saw
   * a sale are present. */
  salesByHour: { hour: number; orderCount: number; totalMinor: Paisa }[];
}

export interface PartnerStatement {
  partnerId: number;
  partnerName: string;
  totalAllocatedMinor: Paisa;
  customerSalesAllocatedMinor: Paisa;
  consumptionAllocatedMinor: Paisa;
  items: { itemId: number; itemName: string; qty: number; allocatedMinor: Paisa }[];
  reconciliation: { allocationBaseMinor: Paisa; totalAllocatedMinor: Paisa; varianceMinor: Paisa };
}

export interface ItemMixLine {
  itemId: number;
  itemName: string;
  /** The sizes/add-ons this configuration was sold with (snapshot
   * names), or '' when sold plain. */
  modifierNames: string;
  /** The item name, plus " — <sizes>" when sold with modifiers — what to
   * show in the Item column. */
  variantName: string;
  categoryName: string | null;
  qty: number;
  netSalesMinor: Paisa;
  owners: { partnerId: number; partnerName: string; shareBp: number }[];
}

export interface ConsumptionReport {
  records: ConsumptionRecord[];
  lines: ConsumptionDetailLine[];
  byPerson: { personId: number; personName: string; menuValueMinor: Paisa; chargedMinor: Paisa; settlementMinor: Paisa }[];
}

export interface VoidOrDiscountEntry {
  id: number;
  kind: 'void_line' | 'void_order' | 'discount';
  actorId: number | null;
  actorName: string | null;
  orderId: number | null;
  reason: string | null;
  discountMinor: Paisa | null;
  createdAt: string;
}
