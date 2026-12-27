import type { Paisa } from '@pos/shared';
import { useMutation, useQuery, useQueryClient, type UseMutationResult, type UseQueryResult } from '@tanstack/react-query';
import { api, query, type RequestOptions } from './client.js';
import { completePrint } from './printing.js';
import type { PrintResult } from './printing.js';
import type {
  AppSettings,
  BillTotals,
  BlockingOrder,
  Category,
  Ingredient,
  RecipeComponent,
  RecipeCostingReport,
  RecipeCount,
  StockOnHandLine,
  StockIntakeReport,
  StockConsumptionReport,
  StockAdjustmentReport,
  StockVarianceReport,
  ReorderReport,
  IngredientPriceTrendLine,
  PricePoint,
  StockValuation,
  OwnerOverview,
  StockMovementEntry,
  ManualStockResult,
  FloorBoard,
  PaymentAccount,
  OrderHistory,
  PartnerRecord,
  PaymentOption,
  PrintOutcome,
  PrinterSettings,
  ReceiptSettings,
  RestaurantSettings,
  ServiceChargeSettings,
  Role,
  RosterEntry,
  ConsumptionReport,
  DailySalesReport,
  ItemMixLine,
  MenuEngineeringReport,
  MenuItem,
  Modifier,
  ModifierGroup,
  ModifierPricingMode,
  OrderDetail,
  OrderStatus,
  OrderSearchResult,
  OrderSummary,
  OrderType,
  OwnershipShare,
  Partner,
  Purchase,
  PurchaseCategory,
  PurchaseReport,
  PurchaseSource,
  PartnerStatement,
  PaymentMethod,
  PaymentMethodKind,
  Person,
  PersonKind,
  MealPolicy,
  RecordPaymentResult,
  Rider,
  SalaryPayment,
  SalaryReport,
  SettleConsumptionResult,
  SettlementType,
  Shift,
  ShiftReport,
  ShiftReportListEntry,
  TaxRule,
  User,
  UtilityBill,
  UtilityReport,
  UtilityType,
  VoidOrDiscountEntry,
  WaiterPayoutLine,
  Worker,
  ZReport,
} from './types.js';

/** Order lists refetch on an interval: the floor view is a live board of
 * what other terminals are doing, and this system deliberately has no
 * websocket/push channel — one server, one LAN, a short poll is the
 * simplest thing that keeps two tills honest about each other. */
const LIVE_REFETCH_MS = 4000;

// ---------------------------------------------------------------------
// Identity
// ---------------------------------------------------------------------

export function useUsers(includeInactive = false): UseQueryResult<User[]> {
  return useQuery({
    queryKey: ['users', includeInactive],
    queryFn: () => api.get<User[]>(`/api/users${query({ includeInactive })}`),
  });
}

/** Names for the floor board and the waiter picker. Uses the roster
 * rather than the manager-only user list, so a server signing in does
 * not fire a 403 on the home screen. */
export function useRoster(): UseQueryResult<RosterEntry[]> {
  return useQuery({ queryKey: ['roster'], queryFn: () => api.get<RosterEntry[]>('/api/roster') });
}

export function useCreateUser(): UseMutationResult<User, Error, { name: string; username: string; password: string; role: Role }> {
  const invalidate = useInvalidateOnSuccess(['users']);
  return useMutation({ mutationFn: (body) => api.post<User>('/api/users', body), onSuccess: invalidate });
}

export function useUpdateUser(): UseMutationResult<
  User,
  Error,
  { id: number; name?: string; username?: string; role?: Role; active?: boolean }
> {
  const invalidate = useInvalidateOnSuccess(['users']);
  return useMutation({ mutationFn: ({ id, ...body }) => api.patch<User>(`/api/users/${id}`, body), onSuccess: invalidate });
}

export function useSetUserPassword(): UseMutationResult<User, Error, { id: number; password: string }> {
  const invalidate = useInvalidateOnSuccess(['users']);
  return useMutation({ mutationFn: ({ id, password }) => api.put<User>(`/api/users/${id}/password`, { password }), onSuccess: invalidate });
}

// ---------------------------------------------------------------------
// Catalog
// ---------------------------------------------------------------------

export function useCategories(includeInactive = false): UseQueryResult<Category[]> {
  return useQuery({
    queryKey: ['categories', includeInactive],
    queryFn: () => api.get<Category[]>(`/api/categories${query({ includeInactive })}`),
  });
}

export function useMenu(categoryId?: number): UseQueryResult<MenuItem[]> {
  return useQuery({
    queryKey: ['menu', categoryId ?? null],
    queryFn: () => api.get<MenuItem[]>(`/api/menu${query({ categoryId })}`),
  });
}

export function useItemModifierGroups(itemId: number | null): UseQueryResult<ModifierGroup[]> {
  return useQuery({
    queryKey: ['item-modifier-groups', itemId],
    queryFn: () => api.get<ModifierGroup[]>(`/api/items/${itemId}/modifier-groups`),
    enabled: itemId !== null,
  });
}

export function useModifiers(groupId?: number): UseQueryResult<Modifier[]> {
  return useQuery({
    queryKey: ['modifiers', groupId ?? null],
    queryFn: () => api.get<Modifier[]>(`/api/modifiers${query({ groupId })}`),
  });
}

export function useModifierGroups(): UseQueryResult<ModifierGroup[]> {
  return useQuery({ queryKey: ['modifier-groups'], queryFn: () => api.get<ModifierGroup[]>('/api/modifier-groups') });
}

// ---------------------------------------------------------------------
// Ordering
// ---------------------------------------------------------------------

export function useOrders(statuses: OrderStatus[]): UseQueryResult<OrderSummary[]> {
  const status = statuses.join(',');
  return useQuery({
    queryKey: ['orders', status],
    queryFn: () => api.get<OrderSummary[]>(`/api/orders${query({ status })}`),
    refetchInterval: LIVE_REFETCH_MS,
  });
}

/** The floor board's three lists, split by the server — see the note on
 * getFloorBoard. One request, one consistent snapshot, so the lists can
 * never disagree with each other about where an order is. */
/**
 * Historical order lookup — a date window and an optional search term,
 * never the whole database. Defaults to today on the server when no
 * range is given.
 */
export function useOrderSearch(params: { date?: string; from?: string; to?: string; q?: string; shiftId?: number }): UseQueryResult<OrderSearchResult[]> {
  return useQuery({
    queryKey: ['orders', params],
    queryFn: () => api.get<OrderSearchResult[]>(`/api/orders/search${query(params)}`),
  });
}

export function useFloorBoard(): UseQueryResult<FloorBoard> {
  return useQuery({
    queryKey: ['orders', 'board'],
    queryFn: () => api.get<FloorBoard>('/api/orders/board'),
    refetchInterval: LIVE_REFETCH_MS,
  });
}

/** The complete record of one order, as it happened — see the server's
 * getOrderHistory. Read-only; opening an order changes nothing. */
export function useOrderHistory(orderId: number | null): UseQueryResult<OrderHistory> {
  return useQuery({
    queryKey: ['order-history', orderId],
    queryFn: () => api.get<OrderHistory>(`/api/orders/${orderId}/history`),
    enabled: orderId !== null,
  });
}

/** What this order WILL total if billed with the given service charge —
 * computed by the same server code that will do the billing, so the
 * figure on screen is the figure that prints. */
export function useBillPreview(orderId: number | null, serviceChargeMinor?: Paisa, deliveryChargeMinor?: Paisa): UseQueryResult<BillTotals> {
  return useQuery({
    queryKey: ['bill-preview', orderId, serviceChargeMinor ?? null, deliveryChargeMinor ?? null],
    queryFn: () =>
      // No override means "what would the configured rule charge?",
      // which is what the bill screen asks before a cashier touches
      // anything.
      api.get<BillTotals>(
        `/api/orders/${orderId}/bill-preview${query({
          ...(serviceChargeMinor === undefined ? {} : { serviceChargeMinor }),
          ...(deliveryChargeMinor === undefined ? {} : { deliveryChargeMinor }),
        })}`,
      ),
    enabled: orderId !== null,
  });
}

export function useOrder(orderId: number | null): UseQueryResult<OrderDetail> {
  return useQuery({
    queryKey: ['order', orderId],
    queryFn: () => api.get<OrderDetail>(`/api/orders/${orderId}`),
    enabled: orderId !== null,
  });
}

/** Anything that changes an order invalidates both the order itself and
 * every list it might appear in — the floor view is always live. */
function useOrderMutation<TVars, TData>(fn: (vars: TVars) => Promise<TData>): UseMutationResult<TData, Error, TVars> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['orders'] });
      void queryClient.invalidateQueries({ queryKey: ['order'] });
      // Paying a bill deducts recipe stock, so keep the stock views live.
      void queryClient.invalidateQueries({ queryKey: ['stock'] });
      void queryClient.invalidateQueries({ queryKey: ['stock-valuation'] });
      void queryClient.invalidateQueries({ queryKey: ['stock-consumption'] });
    },
  });
}

export interface CreateOrderVars {
  orderType: OrderType;
  channel?: 'staff_meal' | 'owner_meal';
  tableLabel?: string;
  customerName?: string;
  customerPhone?: string;
  waiterId?: number;
  riderId?: number;
  beneficiaryPersonId?: number;
}

export function useCreateOrder(): UseMutationResult<OrderSummary, Error, CreateOrderVars> {
  return useOrderMutation((vars: CreateOrderVars) => api.post<OrderSummary>('/api/orders', vars));
}

export function useAddLine(): UseMutationResult<
  OrderDetail,
  Error,
  { orderId: number; itemId: number; qty: number; modifierIds?: number[]; note?: string }
> {
  return useOrderMutation(({ orderId, ...body }) => api.post<OrderDetail>(`/api/orders/${orderId}/lines`, body));
}

/** Who the order is for. Both fields optional: saving a phone number
 * must not require re-sending the name. */
export function useSetOrderCustomer(): UseMutationResult<OrderDetail, Error, { orderId: number; customerName?: string; customerPhone?: string }> {
  return useOrderMutation(({ orderId, ...body }) => api.patch<OrderDetail>(`/api/orders/${orderId}/customer`, body));
}

/** What the kitchen is told about one line. An empty string clears it. */
export function useSetLineNote(): UseMutationResult<OrderDetail, Error, { orderId: number; lineId: number; note: string }> {
  return useOrderMutation(({ orderId, lineId, note }) => api.patch<OrderDetail>(`/api/orders/${orderId}/lines/${lineId}/note`, { note }));
}

export function useSetLineQty(): UseMutationResult<OrderDetail, Error, { orderId: number; lineId: number; qty: number }> {
  return useOrderMutation(({ orderId, lineId, qty }) => api.patch<OrderDetail>(`/api/orders/${orderId}/lines/${lineId}/qty`, { qty }));
}

/** Removing a mis-tap from a bill that has never been printed. The
 * server refuses once the order has been billed, at which point the UI
 * falls back to the manager-approved void below. */
export function useRemoveLine(): UseMutationResult<OrderDetail, Error, { orderId: number; lineId: number }> {
  return useOrderMutation(({ orderId, lineId }) => api.del<OrderDetail>(`/api/orders/${orderId}/lines/${lineId}`));
}

export function useVoidLine(): UseMutationResult<OrderDetail, Error, { orderId: number; lineId: number; reason: string; token?: string }> {
  return useOrderMutation(({ orderId, lineId, reason, token }) => {
    const opts: RequestOptions = token !== undefined ? { token } : {};
    return api.post<OrderDetail>(`/api/orders/${orderId}/lines/${lineId}/void`, { reason }, opts);
  });
}

export function useSetDiscount(): UseMutationResult<OrderDetail, Error, { orderId: number; discountMinor: Paisa; reason?: string }> {
  return useOrderMutation(({ orderId, ...body }) => api.patch<OrderDetail>(`/api/orders/${orderId}/discount`, body));
}

export function useBillOrder(): UseMutationResult<OrderDetail, Error, { orderId: number; serviceChargeMinor?: Paisa; deliveryChargeMinor?: Paisa }> {
  return useOrderMutation(({ orderId, serviceChargeMinor, deliveryChargeMinor }) =>
    api.post<OrderDetail>(`/api/orders/${orderId}/bill`, {
      ...(serviceChargeMinor === undefined ? {} : { serviceChargeMinor }),
      ...(deliveryChargeMinor === undefined ? {} : { deliveryChargeMinor }),
    }),
  );
}

export function useReopenOrder(): UseMutationResult<OrderDetail, Error, { orderId: number; token?: string }> {
  return useOrderMutation(({ orderId, token }) => {
    const opts: RequestOptions = token !== undefined ? { token } : {};
    return api.post<OrderDetail>(`/api/orders/${orderId}/reopen`, undefined, opts);
  });
}

/**
 * Remove an order that never became one — no items, no payment, no
 * figures. The server refuses anything else, so this cannot become a
 * way to make a real sale disappear.
 */
export function useDeleteEmptyOrder(): UseMutationResult<void, Error, number> {
  const invalidate = useInvalidateOnSuccess(['order', 'orders', 'board', 'shift']);
  return useMutation({ mutationFn: (orderId) => api.del<void>(`/api/orders/${orderId}`), onSuccess: invalidate });
}

export function useVoidOrder(): UseMutationResult<OrderDetail, Error, { orderId: number; reason: string; token?: string }> {
  return useOrderMutation(({ orderId, reason, token }) => {
    const opts: RequestOptions = token !== undefined ? { token } : {};
    return api.post<OrderDetail>(`/api/orders/${orderId}/void`, { reason }, opts);
  });
}

/** Reverse a settled order in full. Manager-only on the server; the
 * till offers it where cancelling a sale is the honest answer, and lets
 * the 403 speak for itself when the cashier is not one. */
export function useRefundOrder(): UseMutationResult<{ refundPaymentId: number }, Error, { orderId: number; reason: string }> {
  const invalidate = useInvalidateOnSuccess(['order', 'orders', 'board', 'order-history', 'stock', 'stock-consumption', 'stock-valuation']);
  return useMutation({
    mutationFn: ({ orderId, reason }) => api.post<{ refundPaymentId: number }>(`/api/orders/${orderId}/refund`, { reason }),
    onSuccess: invalidate,
  });
}

// ---------------------------------------------------------------------
// Billing
// ---------------------------------------------------------------------

export function usePaymentMethods(includeInactive = false): UseQueryResult<PaymentMethod[]> {
  return useQuery({
    queryKey: ['payment-methods', includeInactive],
    queryFn: () => api.get<PaymentMethod[]>(`/api/payment-methods${query({ includeInactive })}`),
  });
}

export function usePaymentAccounts(paymentMethodId?: number, includeInactive = false): UseQueryResult<PaymentAccount[]> {
  return useQuery({
    queryKey: ['payment-accounts', paymentMethodId ?? null, includeInactive],
    queryFn: () => api.get<PaymentAccount[]>(`/api/payment-accounts${query({ paymentMethodId, includeInactive })}`),
  });
}

export function useCreatePaymentAccount(): UseMutationResult<
  PaymentAccount,
  Error,
  { paymentMethodId: number; label: string; accountTitle?: string; accountNumber?: string; bankName?: string; printOnReceipt?: boolean }
> {
  const invalidate = useInvalidateOnSuccess(['payment-accounts']);
  return useMutation({ mutationFn: (body) => api.post<PaymentAccount>('/api/payment-accounts', body), onSuccess: invalidate });
}

export function useUpdatePaymentAccount(): UseMutationResult<
  PaymentAccount,
  Error,
  { id: number; label?: string; accountTitle?: string; accountNumber?: string; bankName?: string; active?: boolean; printOnReceipt?: boolean }
> {
  const invalidate = useInvalidateOnSuccess(['payment-accounts']);
  return useMutation({
    mutationFn: ({ id, ...body }) => api.patch<PaymentAccount>(`/api/payment-accounts/${id}`, body),
    onSuccess: invalidate,
  });
}

export function useRecordPayment(): UseMutationResult<
  RecordPaymentResult,
  Error,
  {
    orderId: number;
    paymentMethodId: number;
    amountMinor: Paisa;
    referenceNo?: string;
    paymentAccountId?: number;
    tenderedMinor?: Paisa;
  }
> {
  return useOrderMutation(({ orderId, ...body }) => api.post<RecordPaymentResult>(`/api/orders/${orderId}/payments`, body));
}

export function useSettleConsumption(): UseMutationResult<
  SettleConsumptionResult,
  Error,
  { orderId: number; settlementType?: SettlementType; paymentMethodId?: number; referenceNo?: string; paymentAccountId?: number }
> {
  return useOrderMutation(({ orderId, ...body }) => api.post<SettleConsumptionResult>(`/api/orders/${orderId}/settle-consumption`, body));
}

/** What each payment method can accept right now — see PaymentOption. */
export function usePaymentOptions(): UseQueryResult<PaymentOption[]> {
  return useQuery({ queryKey: ['payment-options'], queryFn: () => api.get<PaymentOption[]>('/api/payment-options') });
}

/**
 * Printing always succeeds as far as the server is concerned: it either
 * printed to the thermal printer or handed back the ticket as HTML.
 * `completePrint` then opens the browser's print dialog for the second
 * case (api/printing.ts), so a caller gets one promise for "the ticket
 * has been dealt with" however this till prints.
 */
/**
 * Print the darkness test strip. Same fallback path as any other print,
 * so a till with no thermal printer still gets something to look at.
 */
export function usePrintTest(): UseMutationResult<PrintResult, Error, void> {
  return useMutation({
    mutationFn: async () => completePrint(await api.post<PrintOutcome>('/api/printer/test-print')),
  });
}

/**
 * What a bill prints like with the settings currently on screen.
 *
 * A mutation rather than a query because the draft settings go in the
 * body: this is "render THESE", not "read what is stored". Nothing is
 * saved by asking.
 */
export function useReceiptPreview(): UseMutationResult<
  { html: string },
  Error,
  { restaurant: RestaurantSettings; receipt: ReceiptSettings; serviceCharge: ServiceChargeSettings }
> {
  return useMutation({
    mutationFn: (draft) => api.post<{ html: string }>('/api/printer/receipt-preview', draft),
  });
}

export function usePrintBill(): UseMutationResult<PrintResult, Error, number> {
  return useMutation({
    mutationFn: async (orderId: number) => completePrint(await api.post<PrintOutcome>(`/api/orders/${orderId}/print-bill`)),
  });
}

export function usePrintReceipt(): UseMutationResult<PrintResult, Error, number> {
  return useMutation({
    mutationFn: async (orderId: number) => completePrint(await api.post<PrintOutcome>(`/api/orders/${orderId}/print-receipt`)),
  });
}

// ---------------------------------------------------------------------
// Partners
// ---------------------------------------------------------------------

export function usePartners(includeInactive = false): UseQueryResult<Partner[]> {
  return useQuery({
    queryKey: ['partners', includeInactive],
    queryFn: () => api.get<Partner[]>(`/api/partners${query({ includeInactive })}`),
  });
}

// ---------------------------------------------------------------------
// Delivery riders
// ---------------------------------------------------------------------

export function useRiders(includeInactive = false): UseQueryResult<Rider[]> {
  return useQuery({
    queryKey: ['riders', includeInactive],
    queryFn: () => api.get<Rider[]>(`/api/riders${query({ includeInactive })}`),
  });
}

export function useCreateRider(): UseMutationResult<Rider, Error, { name: string }> {
  const invalidate = useInvalidateOnSuccess(['riders']);
  return useMutation({ mutationFn: ({ name }) => api.post<Rider>('/api/riders', { name }), onSuccess: invalidate });
}

export function useRenameRider(): UseMutationResult<Rider, Error, { id: number; name: string }> {
  const invalidate = useInvalidateOnSuccess(['riders']);
  return useMutation({ mutationFn: ({ id, name }) => api.patch<Rider>(`/api/riders/${id}`, { name }), onSuccess: invalidate });
}

export function useSetRiderActive(): UseMutationResult<Rider, Error, { id: number; active: boolean }> {
  const invalidate = useInvalidateOnSuccess(['riders']);
  return useMutation({ mutationFn: ({ id, active }) => api.patch<Rider>(`/api/riders/${id}/active`, { active }), onSuccess: invalidate });
}

// ---------------------------------------------------------------------
// Purchases (daily purchase ledger) + its category list
// ---------------------------------------------------------------------

export function usePurchaseCategories(includeInactive = false): UseQueryResult<PurchaseCategory[]> {
  return useQuery({
    queryKey: ['purchase-categories', includeInactive],
    queryFn: () => api.get<PurchaseCategory[]>(`/api/purchase-categories${query({ includeInactive })}`),
  });
}

export function useCreatePurchaseCategory(): UseMutationResult<PurchaseCategory, Error, { name: string }> {
  const invalidate = useInvalidateOnSuccess(['purchase-categories']);
  return useMutation({ mutationFn: ({ name }) => api.post<PurchaseCategory>('/api/purchase-categories', { name }), onSuccess: invalidate });
}

export function useRenamePurchaseCategory(): UseMutationResult<PurchaseCategory, Error, { id: number; name: string }> {
  const invalidate = useInvalidateOnSuccess(['purchase-categories']);
  return useMutation({ mutationFn: ({ id, name }) => api.patch<PurchaseCategory>(`/api/purchase-categories/${id}`, { name }), onSuccess: invalidate });
}

export function useSetPurchaseCategoryActive(): UseMutationResult<PurchaseCategory, Error, { id: number; active: boolean }> {
  const invalidate = useInvalidateOnSuccess(['purchase-categories']);
  return useMutation({ mutationFn: ({ id, active }) => api.patch<PurchaseCategory>(`/api/purchase-categories/${id}/active`, { active }), onSuccess: invalidate });
}

export function useDeletePurchaseCategory(): UseMutationResult<{ outcome: 'deleted' | 'retired' }, Error, number> {
  const invalidate = useInvalidateOnSuccess(['purchase-categories']);
  return useMutation({ mutationFn: (id) => api.del<{ outcome: 'deleted' | 'retired' }>(`/api/purchase-categories/${id}`), onSuccess: invalidate });
}

export function usePurchaseSources(includeInactive = false): UseQueryResult<PurchaseSource[]> {
  return useQuery({
    queryKey: ['purchase-sources', includeInactive],
    queryFn: () => api.get<PurchaseSource[]>(`/api/purchase-sources${query({ includeInactive })}`),
  });
}

export function useCreatePurchaseSource(): UseMutationResult<PurchaseSource, Error, { name: string }> {
  const invalidate = useInvalidateOnSuccess(['purchase-sources']);
  return useMutation({ mutationFn: ({ name }) => api.post<PurchaseSource>('/api/purchase-sources', { name }), onSuccess: invalidate });
}

export function useRenamePurchaseSource(): UseMutationResult<PurchaseSource, Error, { id: number; name: string }> {
  const invalidate = useInvalidateOnSuccess(['purchase-sources']);
  return useMutation({ mutationFn: ({ id, name }) => api.patch<PurchaseSource>(`/api/purchase-sources/${id}`, { name }), onSuccess: invalidate });
}

export function useSetPurchaseSourceActive(): UseMutationResult<PurchaseSource, Error, { id: number; active: boolean }> {
  const invalidate = useInvalidateOnSuccess(['purchase-sources']);
  return useMutation({ mutationFn: ({ id, active }) => api.patch<PurchaseSource>(`/api/purchase-sources/${id}/active`, { active }), onSuccess: invalidate });
}

export function useDeletePurchaseSource(): UseMutationResult<{ outcome: 'deleted' | 'retired' }, Error, number> {
  const invalidate = useInvalidateOnSuccess(['purchase-sources']);
  return useMutation({ mutationFn: (id) => api.del<{ outcome: 'deleted' | 'retired' }>(`/api/purchase-sources/${id}`), onSuccess: invalidate });
}

export function useSetPurchaseSourceCashDrawer(): UseMutationResult<PurchaseSource, Error, { id: number; isCashDrawer: boolean }> {
  // Toggling the drawer flag changes what "remaining in drawer" subtracts,
  // so refresh the purchase report too.
  const invalidate = useInvalidateOnSuccess(['purchase-sources', 'purchase-report']);
  return useMutation({
    mutationFn: ({ id, isCashDrawer }) => api.patch<PurchaseSource>(`/api/purchase-sources/${id}/cash-drawer`, { isCashDrawer }),
    onSuccess: invalidate,
  });
}

export interface PurchaseFilter {
  date?: string;
  from?: string;
  to?: string;
  shiftId?: number;
  partnerId?: number;
  categoryId?: number;
  sourceId?: number;
  includeVoided?: boolean;
}

export function usePurchases(params: PurchaseFilter): UseQueryResult<Purchase[]> {
  return useQuery({
    queryKey: ['purchases', params],
    queryFn: () => api.get<Purchase[]>(`/api/purchases${query({ ...params })}`),
  });
}

export function useCreatePurchase(): UseMutationResult<
  Purchase,
  Error,
  { partnerId: number; categoryId: number; amountMinor: Paisa; sourceId?: number; description?: string; note?: string }
> {
  const invalidate = useInvalidateOnSuccess(['purchases', 'purchase-report']);
  return useMutation({ mutationFn: (vars) => api.post<Purchase>('/api/purchases', vars), onSuccess: invalidate });
}

export function useVoidPurchase(): UseMutationResult<Purchase, Error, { id: number; reason: string }> {
  const invalidate = useInvalidateOnSuccess(['purchases', 'purchase-report']);
  return useMutation({ mutationFn: ({ id, reason }) => api.post<Purchase>(`/api/purchases/${id}/void`, { reason }), onSuccess: invalidate });
}

export function usePurchaseReport(params: DateRange & { partnerId?: number; categoryId?: number }): UseQueryResult<PurchaseReport> {
  return useQuery({
    queryKey: ['purchase-report', params],
    queryFn: () => api.get<PurchaseReport>(`/api/reports/purchases${query({ ...params })}`),
  });
}

// ---------------------------------------------------------------------
// Salaries (daily staff-wage ledger) + its worker list
// ---------------------------------------------------------------------

export function useWorkers(includeInactive = false): UseQueryResult<Worker[]> {
  return useQuery({
    queryKey: ['workers', includeInactive],
    queryFn: () => api.get<Worker[]>(`/api/workers${query({ includeInactive })}`),
  });
}

export function useCreateWorker(): UseMutationResult<Worker, Error, { name: string; dailyRateMinor?: Paisa }> {
  const invalidate = useInvalidateOnSuccess(['workers']);
  return useMutation({ mutationFn: (vars) => api.post<Worker>('/api/workers', vars), onSuccess: invalidate });
}

export function useRenameWorker(): UseMutationResult<Worker, Error, { id: number; name: string }> {
  const invalidate = useInvalidateOnSuccess(['workers']);
  return useMutation({ mutationFn: ({ id, name }) => api.patch<Worker>(`/api/workers/${id}`, { name }), onSuccess: invalidate });
}

export function useSetWorkerRate(): UseMutationResult<Worker, Error, { id: number; dailyRateMinor: Paisa }> {
  const invalidate = useInvalidateOnSuccess(['workers']);
  return useMutation({ mutationFn: ({ id, dailyRateMinor }) => api.patch<Worker>(`/api/workers/${id}/rate`, { dailyRateMinor }), onSuccess: invalidate });
}

export function useSetWorkerActive(): UseMutationResult<Worker, Error, { id: number; active: boolean }> {
  const invalidate = useInvalidateOnSuccess(['workers']);
  return useMutation({ mutationFn: ({ id, active }) => api.patch<Worker>(`/api/workers/${id}/active`, { active }), onSuccess: invalidate });
}

export function useDeleteWorker(): UseMutationResult<{ outcome: 'deleted' | 'retired' }, Error, number> {
  const invalidate = useInvalidateOnSuccess(['workers']);
  return useMutation({ mutationFn: (id) => api.del<{ outcome: 'deleted' | 'retired' }>(`/api/workers/${id}`), onSuccess: invalidate });
}

export interface SalaryFilter {
  date?: string;
  from?: string;
  to?: string;
  shiftId?: number;
  workerId?: number;
  sourceId?: number;
  includeVoided?: boolean;
}

export function useSalaries(params: SalaryFilter): UseQueryResult<SalaryPayment[]> {
  return useQuery({
    queryKey: ['salaries', params],
    queryFn: () => api.get<SalaryPayment[]>(`/api/salaries${query({ ...params })}`),
  });
}

export function useCreateSalaryPayment(): UseMutationResult<SalaryPayment, Error, { workerId: number; amountMinor: Paisa; sourceId?: number; note?: string }> {
  const invalidate = useInvalidateOnSuccess(['salaries', 'salary-report']);
  return useMutation({ mutationFn: (vars) => api.post<SalaryPayment>('/api/salaries', vars), onSuccess: invalidate });
}

export function useVoidSalaryPayment(): UseMutationResult<SalaryPayment, Error, { id: number; reason: string }> {
  const invalidate = useInvalidateOnSuccess(['salaries', 'salary-report']);
  return useMutation({ mutationFn: ({ id, reason }) => api.post<SalaryPayment>(`/api/salaries/${id}/void`, { reason }), onSuccess: invalidate });
}

export function useSalaryReport(params: DateRange & { workerId?: number; sourceId?: number }): UseQueryResult<SalaryReport> {
  return useQuery({
    queryKey: ['salary-report', params],
    queryFn: () => api.get<SalaryReport>(`/api/reports/salaries${query({ ...params })}`),
  });
}

// ---------------------------------------------------------------------
// Utilities (monthly utility-bill ledger) + its type list
// ---------------------------------------------------------------------

export function useUtilityTypes(includeInactive = false): UseQueryResult<UtilityType[]> {
  return useQuery({
    queryKey: ['utility-types', includeInactive],
    queryFn: () => api.get<UtilityType[]>(`/api/utility-types${query({ includeInactive })}`),
  });
}

export function useCreateUtilityType(): UseMutationResult<UtilityType, Error, { name: string }> {
  const invalidate = useInvalidateOnSuccess(['utility-types']);
  return useMutation({ mutationFn: ({ name }) => api.post<UtilityType>('/api/utility-types', { name }), onSuccess: invalidate });
}

export function useRenameUtilityType(): UseMutationResult<UtilityType, Error, { id: number; name: string }> {
  const invalidate = useInvalidateOnSuccess(['utility-types']);
  return useMutation({ mutationFn: ({ id, name }) => api.patch<UtilityType>(`/api/utility-types/${id}`, { name }), onSuccess: invalidate });
}

export function useSetUtilityTypeActive(): UseMutationResult<UtilityType, Error, { id: number; active: boolean }> {
  const invalidate = useInvalidateOnSuccess(['utility-types']);
  return useMutation({ mutationFn: ({ id, active }) => api.patch<UtilityType>(`/api/utility-types/${id}/active`, { active }), onSuccess: invalidate });
}

export function useDeleteUtilityType(): UseMutationResult<{ outcome: 'deleted' | 'retired' }, Error, number> {
  const invalidate = useInvalidateOnSuccess(['utility-types']);
  return useMutation({ mutationFn: (id) => api.del<{ outcome: 'deleted' | 'retired' }>(`/api/utility-types/${id}`), onSuccess: invalidate });
}

export interface UtilityFilter {
  month?: string;
  typeId?: number;
  sourceId?: number;
  includeVoided?: boolean;
}

export function useUtilityBills(params: UtilityFilter): UseQueryResult<UtilityBill[]> {
  return useQuery({
    queryKey: ['utility-bills', params],
    queryFn: () => api.get<UtilityBill[]>(`/api/utility-bills${query({ ...params })}`),
  });
}

export function useCreateUtilityBill(): UseMutationResult<
  UtilityBill,
  Error,
  { typeId: number; amountMinor: Paisa; billingMonth: string; paidOn: string; sourceId?: number; note?: string }
> {
  const invalidate = useInvalidateOnSuccess(['utility-bills', 'utility-report']);
  return useMutation({ mutationFn: (vars) => api.post<UtilityBill>('/api/utility-bills', vars), onSuccess: invalidate });
}

export function useVoidUtilityBill(): UseMutationResult<UtilityBill, Error, { id: number; reason: string }> {
  const invalidate = useInvalidateOnSuccess(['utility-bills', 'utility-report']);
  return useMutation({ mutationFn: ({ id, reason }) => api.post<UtilityBill>(`/api/utility-bills/${id}/void`, { reason }), onSuccess: invalidate });
}

export function useUtilityReport(params: { month?: string; typeId?: number; sourceId?: number }): UseQueryResult<UtilityReport> {
  return useQuery({
    queryKey: ['utility-report', params],
    queryFn: () => api.get<UtilityReport>(`/api/reports/utilities${query({ ...params })}`),
  });
}

// ---------------------------------------------------------------------
// Inventory phase 1: ingredients (Setup) + recipes (the recipe book)
// ---------------------------------------------------------------------

export function useIngredients(includeInactive = false): UseQueryResult<Ingredient[]> {
  return useQuery({
    queryKey: ['ingredients', includeInactive],
    queryFn: () => api.get<Ingredient[]>(`/api/ingredients${query({ includeInactive })}`),
  });
}

export function useCreateIngredient(): UseMutationResult<Ingredient, Error, { name: string; unit?: string; parGrams?: number }> {
  const invalidate = useInvalidateOnSuccess(['ingredients', 'stock']);
  return useMutation({ mutationFn: (body) => api.post<Ingredient>('/api/ingredients', body), onSuccess: invalidate });
}

export function useSetIngredientPar(): UseMutationResult<Ingredient, Error, { id: number; parGrams: number }> {
  const invalidate = useInvalidateOnSuccess(['ingredients', 'stock', 'overview']);
  return useMutation({ mutationFn: ({ id, parGrams }) => api.patch<Ingredient>(`/api/ingredients/${id}/par`, { parGrams }), onSuccess: invalidate });
}

export function useRenameIngredient(): UseMutationResult<Ingredient, Error, { id: number; name: string }> {
  const invalidate = useInvalidateOnSuccess(['ingredients']);
  return useMutation({ mutationFn: ({ id, name }) => api.patch<Ingredient>(`/api/ingredients/${id}`, { name }), onSuccess: invalidate });
}

export function useSetIngredientActive(): UseMutationResult<Ingredient, Error, { id: number; active: boolean }> {
  const invalidate = useInvalidateOnSuccess(['ingredients']);
  return useMutation({ mutationFn: ({ id, active }) => api.patch<Ingredient>(`/api/ingredients/${id}/active`, { active }), onSuccess: invalidate });
}

export function useDeleteIngredient(): UseMutationResult<{ outcome: 'deleted' | 'retired' }, Error, number> {
  const invalidate = useInvalidateOnSuccess(['ingredients', 'recipe']);
  return useMutation({ mutationFn: (id) => api.del<{ outcome: 'deleted' | 'retired' }>(`/api/ingredients/${id}`), onSuccess: invalidate });
}

export function useRecipeCounts(): UseQueryResult<RecipeCount[]> {
  return useQuery({ queryKey: ['recipe-counts'], queryFn: () => api.get<RecipeCount[]>('/api/recipe-counts') });
}

export function useRecipe(itemId: number | null): UseQueryResult<RecipeComponent[]> {
  return useQuery({
    queryKey: ['recipe', itemId],
    queryFn: () => api.get<RecipeComponent[]>(`/api/items/${itemId}/recipe`),
    enabled: itemId !== null,
  });
}

export function useSetRecipeComponent(): UseMutationResult<RecipeComponent[], Error, { itemId: number; ingredientId: number; grams: number }> {
  const invalidate = useInvalidateOnSuccess(['recipe', 'recipe-counts']);
  return useMutation({
    mutationFn: ({ itemId, ingredientId, grams }) => api.put<RecipeComponent[]>(`/api/items/${itemId}/recipe/${ingredientId}`, { grams }),
    onSuccess: invalidate,
  });
}

export function useRemoveRecipeComponent(): UseMutationResult<RecipeComponent[], Error, { itemId: number; ingredientId: number }> {
  const invalidate = useInvalidateOnSuccess(['recipe', 'recipe-counts']);
  return useMutation({
    mutationFn: ({ itemId, ingredientId }) => api.del<RecipeComponent[]>(`/api/items/${itemId}/recipe/${ingredientId}`),
    onSuccess: invalidate,
  });
}

export function useStockOnHand(): UseQueryResult<StockOnHandLine[]> {
  return useQuery({ queryKey: ['stock'], queryFn: () => api.get<StockOnHandLine[]>('/api/stock') });
}

export function useStockIntakeReport(params: DateRange): UseQueryResult<StockIntakeReport> {
  return useQuery({
    queryKey: ['stock-intake', params],
    queryFn: () => api.get<StockIntakeReport>(`/api/reports/stock-intake${query({ ...params })}`),
  });
}

export function useStockConsumptionReport(params: DateRange): UseQueryResult<StockConsumptionReport> {
  return useQuery({
    queryKey: ['stock-consumption', params],
    queryFn: () => api.get<StockConsumptionReport>(`/api/reports/stock-consumption${query({ ...params })}`),
  });
}

export function useIngredientPriceTrends(): UseQueryResult<IngredientPriceTrendLine[]> {
  return useQuery({ queryKey: ['ingredient-prices'], queryFn: () => api.get<IngredientPriceTrendLine[]>('/api/reports/ingredient-prices') });
}

export function useIngredientPriceHistory(ingredientId: number | null): UseQueryResult<PricePoint[]> {
  return useQuery({
    queryKey: ['ingredient-price-history', ingredientId],
    queryFn: () => api.get<PricePoint[]>(`/api/ingredients/${ingredientId}/price-history`),
    enabled: ingredientId !== null,
  });
}

export function useReorderReport(lookbackDays?: number): UseQueryResult<ReorderReport> {
  return useQuery({
    queryKey: ['reorder', lookbackDays ?? null],
    queryFn: () => api.get<ReorderReport>(`/api/reports/reorder${query(lookbackDays ? { lookbackDays } : {})}`),
  });
}

export function useStockVarianceReport(params: DateRange): UseQueryResult<StockVarianceReport> {
  return useQuery({
    queryKey: ['stock-variance', params],
    queryFn: () => api.get<StockVarianceReport>(`/api/reports/stock-variance${query({ ...params })}`),
  });
}

export function useStockAdjustmentReport(params: DateRange): UseQueryResult<StockAdjustmentReport> {
  return useQuery({
    queryKey: ['stock-adjustments', params],
    queryFn: () => api.get<StockAdjustmentReport>(`/api/reports/stock-adjustments${query({ ...params })}`),
  });
}

export function useOwnerOverview(month: string): UseQueryResult<OwnerOverview> {
  return useQuery({
    queryKey: ['overview', month],
    queryFn: () => api.get<OwnerOverview>(`/api/reports/overview${query({ month })}`),
  });
}

export function useRecipeCosting(): UseQueryResult<RecipeCostingReport> {
  return useQuery({ queryKey: ['recipe-costing'], queryFn: () => api.get<RecipeCostingReport>('/api/reports/recipe-costing') });
}

export function useStockValuation(): UseQueryResult<StockValuation> {
  return useQuery({ queryKey: ['stock-valuation'], queryFn: () => api.get<StockValuation>('/api/stock/valuation') });
}

export function useStockLedger(ingredientId: number | null): UseQueryResult<StockMovementEntry[]> {
  return useQuery({
    queryKey: ['stock-ledger', ingredientId],
    queryFn: () => api.get<StockMovementEntry[]>(`/api/stock/${ingredientId}/movements`),
    enabled: ingredientId !== null,
  });
}

/** Every manual move refreshes the on-hand, the ledger and the reports. */
function useStockMoveInvalidate() {
  return useInvalidateOnSuccess(['stock', 'stock-ledger', 'stock-adjustments', 'stock-variance', 'reorder', 'stock-intake', 'stock-consumption', 'stock-valuation']);
}

export function useRecordStockCount(): UseMutationResult<ManualStockResult, Error, { ingredientId: number; countedGrams: number; note?: string }> {
  const invalidate = useStockMoveInvalidate();
  return useMutation({ mutationFn: (body) => api.post<ManualStockResult>('/api/stock/count', body), onSuccess: invalidate });
}

export function useRecordWastage(): UseMutationResult<ManualStockResult, Error, { ingredientId: number; grams: number; note?: string }> {
  const invalidate = useStockMoveInvalidate();
  return useMutation({ mutationFn: (body) => api.post<ManualStockResult>('/api/stock/wastage', body), onSuccess: invalidate });
}

export function useRecordStockAdjustment(): UseMutationResult<ManualStockResult, Error, { ingredientId: number; grams: number; note?: string }> {
  const invalidate = useStockMoveInvalidate();
  return useMutation({ mutationFn: (body) => api.post<ManualStockResult>('/api/stock/adjust', body), onSuccess: invalidate });
}

/** Receiving stock carries a cost, so it also moves the weighted-average
 * cost basis: refresh the pricing, costing and margin views on top of the
 * usual stock ones. */
export function useRecordStockReceipt(): UseMutationResult<ManualStockResult, Error, { ingredientId: number; grams: number; costMinor: Paisa; note?: string }> {
  const invalidate = useInvalidateOnSuccess([
    'stock', 'stock-ledger', 'stock-adjustments', 'stock-variance', 'reorder', 'stock-intake', 'stock-consumption', 'stock-valuation',
    'ingredient-prices', 'ingredient-price-history', 'recipe-costing', 'report', 'overview',
  ]);
  return useMutation({ mutationFn: (body) => api.post<ManualStockResult>('/api/stock/receive', body), onSuccess: invalidate });
}

export function useItemOwnership(itemId: number | null): UseQueryResult<OwnershipShare[]> {
  return useQuery({
    queryKey: ['item-ownership', itemId],
    queryFn: () => api.get<OwnershipShare[]>(`/api/items/${itemId}/ownership`),
    enabled: itemId !== null,
  });
}

export function useSetItemOwnership(): UseMutationResult<OwnershipShare[], Error, { itemId: number; split: OwnershipShare[] }> {
  const invalidate = useInvalidateOnSuccess(['item-ownership', 'items-without-ownership']);
  return useMutation({
    mutationFn: ({ itemId, split }) => api.put<OwnershipShare[]>(`/api/items/${itemId}/ownership`, { split }),
    onSuccess: invalidate,
  });
}

/** One split applied to every active item in the chosen categories. */
export function useSetOwnershipForCategories(): UseMutationResult<
  { itemIds: number[] },
  Error,
  { categoryIds: number[]; split: OwnershipShare[] }
> {
  const invalidate = useInvalidateOnSuccess(['item-ownership', 'items-without-ownership', 'partner-record']);
  return useMutation({
    mutationFn: (body) => api.put<{ itemIds: number[] }>('/api/ownership/by-category', body),
    onSuccess: invalidate,
  });
}

/** Active items nobody owns yet — they cannot be sold until they have a
 * split, so the Menu screen says so on the item itself. */
export function useItemsWithoutOwnership(): UseQueryResult<number[]> {
  return useQuery({ queryKey: ['items-without-ownership'], queryFn: () => api.get<number[]>('/api/ownership/unset-items') });
}

// ---------------------------------------------------------------------
// Consumption (people)
// ---------------------------------------------------------------------

export function usePeople(kind?: PersonKind, includeInactive = false): UseQueryResult<Person[]> {
  return useQuery({
    queryKey: ['people', kind ?? null, includeInactive],
    queryFn: () => api.get<Person[]>(`/api/people${query({ kind, includeInactive })}`),
  });
}

// ---------------------------------------------------------------------
// Tax
// ---------------------------------------------------------------------

export function useTaxRules(includeInactive = false): UseQueryResult<TaxRule[]> {
  return useQuery({
    queryKey: ['tax-rules', includeInactive],
    queryFn: () => api.get<TaxRule[]>(`/api/tax-rules${query({ includeInactive })}`),
  });
}

// ---------------------------------------------------------------------
// Shifts
// ---------------------------------------------------------------------

export function useOpenShift(): UseQueryResult<Shift | null> {
  return useQuery({ queryKey: ['shift', 'open'], queryFn: () => api.get<Shift | null>('/api/shifts/open') });
}

/**
 * What is stopping this shift closing, as live server state rather than
 * a copy of a failed close attempt. Deleting an empty order invalidates
 * it, so the list — and the shift's closability — correct themselves
 * without the cashier reloading anything.
 */
export function useBlockingOrders(shiftId: number | null): UseQueryResult<BlockingOrder[]> {
  return useQuery({
    queryKey: ['shift', 'blocking', shiftId],
    queryFn: () => api.get<BlockingOrder[]>(`/api/shifts/${shiftId}/blocking-orders`),
    enabled: shiftId !== null,
  });
}

export function useZReport(shiftId: number | null): UseQueryResult<ZReport> {
  return useQuery({
    queryKey: ['z-report', shiftId],
    queryFn: () => api.get<ZReport>(`/api/shifts/${shiftId}/z-report`),
    enabled: shiftId !== null,
  });
}

export function usePayoutSheet(shiftId: number | null): UseQueryResult<WaiterPayoutLine[]> {
  return useQuery({
    queryKey: ['payout-sheet', shiftId],
    queryFn: () => api.get<WaiterPayoutLine[]>(`/api/shifts/${shiftId}/payout-sheet`),
    enabled: shiftId !== null,
  });
}

/** Every shift, newest first, for the Shift Reports list. */
export function useShiftReportList(): UseQueryResult<ShiftReportListEntry[]> {
  return useQuery({
    queryKey: ['shift-report-list'],
    queryFn: () => api.get<ShiftReportListEntry[]>('/api/shifts/report-list'),
  });
}

/** The complete report for one shift — its Z-report plus item sales and
 * partner share. */
export function useShiftReport(shiftId: number | null): UseQueryResult<ShiftReport> {
  return useQuery({
    queryKey: ['shift-report', shiftId],
    queryFn: () => api.get<ShiftReport>(`/api/shifts/${shiftId}/report`),
    enabled: shiftId !== null,
  });
}

// ---------------------------------------------------------------------
// Reports
// ---------------------------------------------------------------------

/**
 * A report's date filter, in any of the three forms the server accepts
 * (see reporting/date-range.ts):
 *
 *   { date }            one calendar day
 *   { from, to }        calendar days, INCLUSIVE at both ends
 *   { fromInclusive, toExclusive }   exact instants
 *
 * The screens use `from`/`to`, because that is what the operator types
 * and what makes "the same day in both boxes" mean that day.
 */
export interface DateRange {
  date?: string;
  from?: string;
  to?: string;
  fromInclusive?: string;
  toExclusive?: string;
  /** Scope the report to one shift instead of the dates. When set, the
   * server ignores the range — a shift is a precise window. */
  shiftId?: number;
}

export function useDailySalesReport(range: DateRange): UseQueryResult<DailySalesReport> {
  return useQuery({
    queryKey: ['report', 'daily-sales', range],
    queryFn: () => api.get<DailySalesReport>(`/api/reports/daily-sales${query({ ...range })}`),
  });
}

export function usePartnerStatement(partnerId: number | null, range: DateRange): UseQueryResult<PartnerStatement> {
  return useQuery({
    queryKey: ['report', 'partner-statement', partnerId, range],
    queryFn: () => api.get<PartnerStatement>(`/api/reports/partners/${partnerId}/statement${query({ ...range })}`),
    enabled: partnerId !== null,
  });
}

export function useItemMixReport(range: DateRange): UseQueryResult<ItemMixLine[]> {
  return useQuery({
    queryKey: ['report', 'item-mix', range],
    queryFn: () => api.get<ItemMixLine[]>(`/api/reports/item-mix${query({ ...range })}`),
  });
}

export function useMenuEngineeringReport(range: DateRange): UseQueryResult<MenuEngineeringReport> {
  return useQuery({
    queryKey: ['report', 'menu-engineering', range],
    queryFn: () => api.get<MenuEngineeringReport>(`/api/reports/menu-engineering${query({ ...range })}`),
  });
}

export function useConsumptionReport(range: DateRange): UseQueryResult<ConsumptionReport> {
  return useQuery({
    queryKey: ['report', 'consumption', range],
    queryFn: () => api.get<ConsumptionReport>(`/api/reports/consumption${query({ ...range })}`),
  });
}

export function useServiceChargeReport(range: DateRange & { shiftId?: number }): UseQueryResult<WaiterPayoutLine[]> {
  return useQuery({
    queryKey: ['report', 'service-charge', range],
    queryFn: () => api.get<WaiterPayoutLine[]>(`/api/reports/service-charge${query({ ...range })}`),
  });
}

export function useVoidAndDiscountReport(range: DateRange & { actorId?: number }): UseQueryResult<VoidOrDiscountEntry[]> {
  return useQuery({
    queryKey: ['report', 'void-discount', range],
    queryFn: () => api.get<VoidOrDiscountEntry[]>(`/api/reports/void-and-discount${query({ ...range })}`),
  });
}

// ---------------------------------------------------------------------
// Config mutations shared by the admin screens
// ---------------------------------------------------------------------

export function useInvalidateOnSuccess(keys: string[]) {
  const queryClient = useQueryClient();
  return () => {
    for (const key of keys) void queryClient.invalidateQueries({ queryKey: [key] });
  };
}

export function useCreateCategory(): UseMutationResult<Category, Error, { name: string; sortOrder?: number }> {
  const invalidate = useInvalidateOnSuccess(['categories', 'menu']);
  return useMutation({ mutationFn: (body) => api.post<Category>('/api/categories', body), onSuccess: invalidate });
}

/** Rename a category, reorder it, or hide/show it (active). Safe to
 * rename at any time — items carry their own category id, not its name. */
export function useUpdateCategory(): UseMutationResult<
  Category,
  Error,
  { id: number; name?: string; sortOrder?: number; active?: boolean }
> {
  const invalidate = useInvalidateOnSuccess(['categories', 'menu']);
  return useMutation({
    mutationFn: ({ id, ...body }) => api.patch<Category>(`/api/categories/${id}`, body),
    onSuccess: invalidate,
  });
}

/** Take a category off the menu. The server deletes it (with its
 * never-sold items) or retires it if anything must be kept, and says
 * which — see `deleteCategory`. */
export function useDeleteCategory(): UseMutationResult<{ outcome: 'deleted' | 'retired' }, Error, number> {
  const invalidate = useInvalidateOnSuccess(['categories', 'menu', 'items-without-ownership']);
  return useMutation({ mutationFn: (id) => api.del<{ outcome: 'deleted' | 'retired' }>(`/api/categories/${id}`), onSuccess: invalidate });
}

export function useCreateItem(): UseMutationResult<MenuItem, Error, { categoryId: number; name: string }> {
  // A new item is owned by nobody, so it joins the unsellable list the
  // moment it is created — the Menu screen has to hear about that in
  // the same breath as the item itself, or the flag only appears on a
  // reload nobody does.
  const invalidate = useInvalidateOnSuccess(['menu', 'items-without-ownership']);
  return useMutation({ mutationFn: (body) => api.post<MenuItem>('/api/items', body), onSuccess: invalidate });
}

export function useSetItemPrice(): UseMutationResult<unknown, Error, { itemId: number; priceMinor: Paisa }> {
  const invalidate = useInvalidateOnSuccess(['menu']);
  return useMutation({ mutationFn: ({ itemId, priceMinor }) => api.post(`/api/items/${itemId}/price`, { priceMinor }), onSuccess: invalidate });
}

export function useSetItemAvailability(): UseMutationResult<unknown, Error, { itemId: number; available: boolean }> {
  const invalidate = useInvalidateOnSuccess(['menu']);
  return useMutation({ mutationFn: ({ itemId, available }) => api.patch(`/api/items/${itemId}/availability`, { available }), onSuccess: invalidate });
}

/**
 * Rename an item, move it to another category, or reactivate a retired
 * one. Renaming is safe at any time because a sold line snapshots the
 * name it was sold under — see the note on the server's `renameItem`.
 */
export function useUpdateItem(): UseMutationResult<
  MenuItem,
  Error,
  { itemId: number; name?: string; categoryId?: number; active?: boolean }
> {
  const invalidate = useInvalidateOnSuccess(['menu', 'categories']);
  return useMutation({
    mutationFn: ({ itemId, ...body }) => api.patch<MenuItem>(`/api/items/${itemId}`, body),
    onSuccess: invalidate,
  });
}

/** Take an item off the menu. The server decides whether that means
 * deleting it or retiring it, and says which — see `removeItem`. */
export function useRemoveItem(): UseMutationResult<{ outcome: 'deleted' | 'retired' }, Error, number> {
  const invalidate = useInvalidateOnSuccess(['menu', 'item-modifier-groups', 'items-without-ownership']);
  return useMutation({
    mutationFn: (itemId) => api.del<{ outcome: 'deleted' | 'retired' }>(`/api/items/${itemId}`),
    onSuccess: invalidate,
  });
}

export function useCreateModifierGroup(): UseMutationResult<
  ModifierGroup,
  Error,
  { name: string; minSelect: number; maxSelect: number; pricingMode?: ModifierPricingMode }
> {
  const invalidate = useInvalidateOnSuccess(['modifier-groups']);
  return useMutation({ mutationFn: (body) => api.post<ModifierGroup>('/api/modifier-groups', body), onSuccess: invalidate });
}

/** Change a group's name, select range, or how its option prices are
 * read (variant vs add-on) — the last is how a mis-set size group gets
 * corrected without deleting and re-creating it. */
export function useUpdateModifierGroup(): UseMutationResult<
  ModifierGroup,
  Error,
  { id: number; name?: string; minSelect?: number; maxSelect?: number; pricingMode?: ModifierPricingMode }
> {
  const invalidate = useInvalidateOnSuccess(['modifier-groups', 'item-modifier-groups', 'menu']);
  return useMutation({
    mutationFn: ({ id, ...body }) => api.patch<ModifierGroup>(`/api/modifier-groups/${id}`, body),
    onSuccess: invalidate,
  });
}

export function useCreateModifier(): UseMutationResult<
  Modifier,
  Error,
  { groupId: number; name: string; priceDeltaMinor: Paisa }
> {
  const invalidate = useInvalidateOnSuccess(['modifiers', 'modifier-groups']);
  return useMutation({ mutationFn: (body) => api.post<Modifier>('/api/modifiers', body), onSuccess: invalidate });
}

/** Rename an option (its per-item prices are set separately). */
export function useUpdateModifier(): UseMutationResult<Modifier, Error, { id: number; name?: string; priceDeltaMinor?: Paisa }> {
  const invalidate = useInvalidateOnSuccess(['modifiers', 'menu']);
  return useMutation({
    mutationFn: ({ id, ...body }) => api.patch<Modifier>(`/api/modifiers/${id}`, body),
    onSuccess: invalidate,
  });
}

/** Delete an option from a group. The server refuses one that has been
 * sold, and the error explains why. */
export function useDeleteModifier(): UseMutationResult<unknown, Error, number> {
  const invalidate = useInvalidateOnSuccess(['modifiers', 'menu', 'item-modifier-prices', 'item-disabled-modifiers']);
  return useMutation({ mutationFn: (id) => api.del(`/api/modifiers/${id}`), onSuccess: invalidate });
}

/** The option ids one item does NOT offer — a shared size switched off
 * for this dish. */
export function useItemDisabledModifiers(itemId: number | null): UseQueryResult<number[]> {
  return useQuery({
    queryKey: ['item-disabled-modifiers', itemId],
    queryFn: () => api.get<number[]>(`/api/items/${itemId}/disabled-modifiers`),
    enabled: itemId !== null,
  });
}

/** Offer or stop offering one option of a linked group on one item. */
export function useSetItemModifierEnabled(): UseMutationResult<unknown, Error, { itemId: number; modifierId: number; enabled: boolean }> {
  const invalidate = useInvalidateOnSuccess(['item-disabled-modifiers', 'menu']);
  return useMutation({
    mutationFn: ({ itemId, modifierId, enabled }) => api.put(`/api/items/${itemId}/modifiers/${modifierId}/enabled`, { enabled }),
    onSuccess: invalidate,
  });
}

export function useLinkModifierGroup(): UseMutationResult<unknown, Error, { itemId: number; groupId: number }> {
  const invalidate = useInvalidateOnSuccess(['item-modifier-groups', 'menu']);
  return useMutation({
    mutationFn: ({ itemId, groupId }) => api.post(`/api/items/${itemId}/modifier-groups`, { groupId }),
    onSuccess: invalidate,
  });
}

export function useUnlinkModifierGroup(): UseMutationResult<unknown, Error, { itemId: number; groupId: number }> {
  const invalidate = useInvalidateOnSuccess(['item-modifier-groups', 'menu']);
  return useMutation({
    mutationFn: ({ itemId, groupId }) => api.del(`/api/items/${itemId}/modifier-groups/${groupId}`),
    onSuccess: invalidate,
  });
}

/** What each modifier costs on ONE item, where the item overrides its
 * group's default. Absent means the default applies. */
export function useItemModifierPrices(itemId: number | null): UseQueryResult<{ modifierId: number; priceDeltaMinor: Paisa }[]> {
  return useQuery({
    queryKey: ['item-modifier-prices', itemId],
    queryFn: () => api.get<{ modifierId: number; priceDeltaMinor: Paisa }[]>(`/api/items/${itemId}/modifier-prices`),
    enabled: itemId !== null,
  });
}

export function useSetItemModifierPrice(): UseMutationResult<unknown, Error, { itemId: number; modifierId: number; priceDeltaMinor: Paisa }> {
  const invalidate = useInvalidateOnSuccess(['item-modifier-prices', 'menu']);
  return useMutation({
    mutationFn: ({ itemId, modifierId, priceDeltaMinor }) =>
      api.put(`/api/items/${itemId}/modifier-prices/${modifierId}`, { priceDeltaMinor }),
    onSuccess: invalidate,
  });
}

export function useClearItemModifierPrice(): UseMutationResult<unknown, Error, { itemId: number; modifierId: number }> {
  const invalidate = useInvalidateOnSuccess(['item-modifier-prices', 'menu']);
  return useMutation({
    mutationFn: ({ itemId, modifierId }) => api.del(`/api/items/${itemId}/modifier-prices/${modifierId}`),
    onSuccess: invalidate,
  });
}

export function useCreatePaymentMethod(): UseMutationResult<
  PaymentMethod,
  Error,
  { code: string; displayName: string; kind: PaymentMethodKind }
> {
  const invalidate = useInvalidateOnSuccess(['payment-methods']);
  return useMutation({ mutationFn: (body) => api.post<PaymentMethod>('/api/payment-methods', body), onSuccess: invalidate });
}

export function useUpdatePaymentMethod(): UseMutationResult<
  PaymentMethod,
  Error,
  { id: number; active?: boolean; displayName?: string; kind?: PaymentMethodKind }
> {
  const invalidate = useInvalidateOnSuccess(['payment-methods']);
  return useMutation({ mutationFn: ({ id, ...body }) => api.patch<PaymentMethod>(`/api/payment-methods/${id}`, body), onSuccess: invalidate });
}

export function useCreatePerson(): UseMutationResult<Person, Error, { name: string; kind: PersonKind; mealPolicy: MealPolicy; mealDiscountBp?: number }> {
  const invalidate = useInvalidateOnSuccess(['people']);
  return useMutation({ mutationFn: (body) => api.post<Person>('/api/people', body), onSuccess: invalidate });
}

export function useUpdatePerson(): UseMutationResult<
  Person,
  Error,
  { id: number; name?: string; active?: boolean; mealPolicy?: MealPolicy; mealDiscountBp?: number }
> {
  const invalidate = useInvalidateOnSuccess(['people']);
  return useMutation({ mutationFn: ({ id, ...body }) => api.patch<Person>(`/api/people/${id}`, body), onSuccess: invalidate });
}

export function useCreatePartner(): UseMutationResult<Partner, Error, { name: string }> {
  const invalidate = useInvalidateOnSuccess(['partners']);
  return useMutation({ mutationFn: (body) => api.post<Partner>('/api/partners', body), onSuccess: invalidate });
}

export function useUpdatePartner(): UseMutationResult<Partner, Error, { id: number; name?: string; active?: boolean }> {
  const invalidate = useInvalidateOnSuccess(['partners', 'partner-record']);
  return useMutation({ mutationFn: ({ id, ...body }) => api.patch<Partner>(`/api/partners/${id}`, body), onSuccess: invalidate });
}

/** What a partner owns today, and what they have actually been credited
 * — at the share each sale was written at. */
export function usePartnerRecord(partnerId: number | null): UseQueryResult<PartnerRecord> {
  return useQuery({
    queryKey: ['partner-record', partnerId],
    queryFn: () => api.get<PartnerRecord>(`/api/partners/${partnerId}/record`),
    enabled: partnerId !== null,
  });
}

export function useOpenShiftMutation(): UseMutationResult<Shift, Error, { openingCashMinor: Paisa }> {
  const invalidate = useInvalidateOnSuccess(['shift']);
  return useMutation({ mutationFn: (body) => api.post<Shift>('/api/shifts', body), onSuccess: invalidate });
}

export function useCloseShiftMutation(): UseMutationResult<Shift, Error, { shiftId: number; countedCashMinor: Paisa }> {
  const invalidate = useInvalidateOnSuccess(['shift', 'z-report', 'payout-sheet']);
  return useMutation({
    mutationFn: ({ shiftId, countedCashMinor }) => api.post<Shift>(`/api/shifts/${shiftId}/close`, { countedCashMinor }),
    onSuccess: invalidate,
  });
}

// ---------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------

/**
 * Restaurant identity and receipt wording. Readable by anyone signed in
 * — the header on every screen uses the restaurant's own name.
 *
 * `enabled` is required, not optional: the App shell calls this above
 * its own "no session yet" early return, so without it every visit to
 * the sign-in page would fire one guaranteed-401 request.
 */
export function useSettings(enabled: boolean): UseQueryResult<AppSettings> {
  return useQuery({ queryKey: ['settings'], queryFn: () => api.get<AppSettings>('/api/settings'), enabled });
}

/** Admin-only, and deliberately a separate call: a network address is
 * infrastructure, not something a waiter's screen should ever hold. */
export function usePrinterSettings(enabled: boolean): UseQueryResult<PrinterSettings> {
  return useQuery({ queryKey: ['settings', 'printer'], queryFn: () => api.get<PrinterSettings>('/api/settings/printer'), enabled });
}

export function useSaveRestaurantSettings(): UseMutationResult<RestaurantSettings, Error, RestaurantSettings> {
  const invalidate = useInvalidateOnSuccess(['settings']);
  return useMutation({ mutationFn: (body) => api.put<RestaurantSettings>('/api/settings/restaurant', body), onSuccess: invalidate });
}

export function useServiceChargeSettings(): UseQueryResult<ServiceChargeSettings> {
  return useQuery({
    queryKey: ['settings'],
    queryFn: () => api.get<AppSettings>('/api/settings'),
    select: (settings) => settings.serviceCharge,
  });
}

export function useSaveServiceChargeSettings(): UseMutationResult<ServiceChargeSettings, Error, ServiceChargeSettings> {
  const invalidate = useInvalidateOnSuccess(['settings', 'bill-preview', 'order']);
  return useMutation({ mutationFn: (body) => api.put<ServiceChargeSettings>('/api/settings/service-charge', body), onSuccess: invalidate });
}

export function useSaveReceiptSettings(): UseMutationResult<ReceiptSettings, Error, ReceiptSettings> {
  const invalidate = useInvalidateOnSuccess(['settings']);
  return useMutation({ mutationFn: (body) => api.put<ReceiptSettings>('/api/settings/receipt', body), onSuccess: invalidate });
}

export function useSavePrinterSettings(): UseMutationResult<PrinterSettings, Error, PrinterSettings> {
  const invalidate = useInvalidateOnSuccess(['settings']);
  return useMutation({ mutationFn: (body) => api.put<PrinterSettings>('/api/settings/printer', body), onSuccess: invalidate });
}
