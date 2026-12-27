import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import type { Kysely } from 'kysely';
import { z } from 'zod';
import { requireAuth, requireRole } from '../identity/require-auth.js';
import { paisaSchema } from '@pos/shared';
import { dateFilterSchema, resolveDateRange } from '../platform/date-range.js';
import type { Database } from '../platform/db/types.js';
import {
  createIngredient,
  deleteIngredient,
  getRecipe,
  listIngredients,
  recipeCounts,
  removeRecipeComponent,
  renameIngredient,
  setIngredientActive,
  setIngredientPar,
  setRecipeComponent,
  recipeCostingReport,
  reorderSuggestions,
  ingredientPriceHistory,
  ingredientPriceTrends,
  recordStockAdjustment,
  recordStockCount,
  recordStockReceipt,
  recordWastage,
  stockAdjustmentReport,
  stockVarianceReport,
  stockConsumptionReport,
  stockIntakeReport,
  stockLedger,
  stockOnHand,
  stockValuation,
} from './service.js';

const ingredientSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  unit: z.string(),
  active: z.boolean(),
  sortOrder: z.number().int(),
  createdAt: z.string(),
  parGrams: z.number().int(),
});

const recipeComponentSchema = z.object({
  ingredientId: z.number().int(),
  ingredientName: z.string(),
  unit: z.string(),
  grams: z.number().int(),
  ingredientActive: z.boolean(),
});

const recipeCountSchema = z.object({ itemId: z.number().int(), componentCount: z.number().int() });

const stockOnHandSchema = z.object({
  ingredientId: z.number().int(),
  ingredientName: z.string(),
  unit: z.string(),
  active: z.boolean(),
  grams: z.number().int(),
  parGrams: z.number().int(),
  low: z.boolean(),
});

const stockIntakeReportSchema = z.object({
  totalCostMinor: z.number().int(),
  byIngredient: z.array(z.object({ ingredientId: z.number().int(), ingredientName: z.string(), grams: z.number().int(), costMinor: z.number().int() })),
});

const stockConsumptionReportSchema = z.object({
  totalGrams: z.number().int(),
  byIngredient: z.array(z.object({ ingredientId: z.number().int(), ingredientName: z.string(), grams: z.number().int() })),
});

const manualStockResultSchema = z.object({
  ingredientId: z.number().int(),
  ingredientName: z.string(),
  grams: z.number().int(),
});

const stockMovementEntrySchema = z.object({
  id: z.number().int(),
  grams: z.number().int(),
  costMinor: z.number().int(),
  reason: z.string(),
  refType: z.string().nullable(),
  refId: z.number().int().nullable(),
  note: z.string().nullable(),
  createdAt: z.string(),
  createdByName: z.string().nullable(),
});

const stockAdjustmentReportSchema = z.object({
  totalWastageGrams: z.number().int(),
  byIngredient: z.array(
    z.object({ ingredientId: z.number().int(), ingredientName: z.string(), wastageGrams: z.number().int(), adjustmentGrams: z.number().int() }),
  ),
});

const stockVarianceReportSchema = z.object({
  totalCountValueMinor: z.number().int(),
  totalWastageValueMinor: z.number().int(),
  totalAdjustmentValueMinor: z.number().int(),
  totalNetValueMinor: z.number().int(),
  byIngredient: z.array(
    z.object({
      ingredientId: z.number().int(),
      ingredientName: z.string(),
      countGrams: z.number().int(),
      wastageGrams: z.number().int(),
      adjustmentGrams: z.number().int(),
      avgCostPerKgMinor: z.number().int(),
      countValueMinor: z.number().int(),
      wastageValueMinor: z.number().int(),
      adjustmentValueMinor: z.number().int(),
      netValueMinor: z.number().int(),
    }),
  ),
});

const reorderReportSchema = z.object({
  totalEstimatedCostMinor: z.number().int(),
  lookbackDays: z.number().int(),
  byIngredient: z.array(
    z.object({
      ingredientId: z.number().int(),
      ingredientName: z.string(),
      unit: z.string(),
      onHandGrams: z.number().int(),
      parGrams: z.number().int(),
      dailyUsageGrams: z.number().int(),
      daysCover: z.number().nullable(),
      suggestedGrams: z.number().int(),
      avgCostPerKgMinor: z.number().int(),
      estimatedCostMinor: z.number().int(),
    }),
  ),
});

const pricePointSchema = z.object({
  purchaseId: z.number().int().nullable(),
  at: z.string(),
  grams: z.number().int(),
  costMinor: z.number().int(),
  costPerKgMinor: z.number().int(),
});

const ingredientPriceTrendSchema = z.object({
  ingredientId: z.number().int(),
  ingredientName: z.string(),
  purchaseCount: z.number().int(),
  lastPurchasedAt: z.string(),
  latestCostPerKgMinor: z.number().int(),
  previousCostPerKgMinor: z.number().int().nullable(),
  changePct: z.number().nullable(),
});

const recipeCostingSchema = z.object({
  byItem: z.array(
    z.object({
      itemId: z.number().int(),
      itemName: z.string(),
      componentCount: z.number().int(),
      costMinor: z.number().int(),
      hasAllCosts: z.boolean(),
      priceMinor: z.number().int().nullable(),
      marginMinor: z.number().int().nullable(),
      marginPct: z.number().nullable(),
    }),
  ),
});

const stockValuationSchema = z.object({
  totalMinor: z.number().int(),
  byIngredient: z.array(
    z.object({
      ingredientId: z.number().int(),
      ingredientName: z.string(),
      grams: z.number().int(),
      avgCostPerKgMinor: z.number().int(),
      valueMinor: z.number().int(),
    }),
  ),
});

export interface InventoryPluginOptions {
  db: Kysely<Database>;
}

/**
 * Inventory phase 1: ingredients and recipes.
 *
 * Reading ingredients and recipes is open to any signed-in user; managing
 * them (ingredients list, recipe edits) is a manager action — recipes are
 * configuration, gated like the menu.
 */
export const inventoryRoutes: FastifyPluginAsync<InventoryPluginOptions> = async (fastify, { db }) => {
  const app = fastify.withTypeProvider<ZodTypeProvider>();

  // ---- ingredients (Setup) ----

  app.get(
    '/api/ingredients',
    { schema: { querystring: z.object({ includeInactive: z.coerce.boolean().optional() }), response: { 200: z.array(ingredientSchema) } } },
    async (request, reply) => {
      requireAuth(request, reply);
      return listIngredients(db, { includeInactive: request.query.includeInactive });
    },
  );

  app.post(
    '/api/ingredients',
    { schema: { body: z.object({ name: z.string().min(1), unit: z.string().max(16).optional(), parGrams: z.number().int().nonnegative().optional() }), response: { 201: ingredientSchema } } },
    async (request, reply) => {
      const actor = requireRole(request, reply, 'manager');
      reply.code(201);
      return createIngredient(db, request.body, { actorId: actor.userId, terminalId: actor.terminalId });
    },
  );

  app.patch(
    '/api/ingredients/:id',
    { schema: { params: z.object({ id: z.coerce.number().int() }), body: z.object({ name: z.string().min(1) }), response: { 200: ingredientSchema } } },
    async (request, reply) => {
      const actor = requireRole(request, reply, 'manager');
      return renameIngredient(db, request.params.id, request.body.name, { actorId: actor.userId, terminalId: actor.terminalId });
    },
  );

  app.patch(
    '/api/ingredients/:id/active',
    { schema: { params: z.object({ id: z.coerce.number().int() }), body: z.object({ active: z.boolean() }), response: { 200: ingredientSchema } } },
    async (request, reply) => {
      const actor = requireRole(request, reply, 'manager');
      return setIngredientActive(db, request.params.id, request.body.active, { actorId: actor.userId, terminalId: actor.terminalId });
    },
  );

  app.patch(
    '/api/ingredients/:id/par',
    { schema: { params: z.object({ id: z.coerce.number().int() }), body: z.object({ parGrams: z.number().int().nonnegative() }), response: { 200: ingredientSchema } } },
    async (request, reply) => {
      const actor = requireRole(request, reply, 'manager');
      return setIngredientPar(db, request.params.id, request.body.parGrams, { actorId: actor.userId, terminalId: actor.terminalId });
    },
  );

  app.delete(
    '/api/ingredients/:id',
    { schema: { params: z.object({ id: z.coerce.number().int() }), response: { 200: z.object({ outcome: z.enum(['deleted', 'retired']) }) } } },
    async (request, reply) => {
      const actor = requireRole(request, reply, 'manager');
      const outcome = await deleteIngredient(db, request.params.id, { actorId: actor.userId, terminalId: actor.terminalId });
      return { outcome };
    },
  );

  // ---- recipes ----

  app.get('/api/recipe-counts', { schema: { response: { 200: z.array(recipeCountSchema) } } }, async (request, reply) => {
    requireAuth(request, reply);
    return recipeCounts(db);
  });

  app.get(
    '/api/items/:itemId/recipe',
    { schema: { params: z.object({ itemId: z.coerce.number().int() }), response: { 200: z.array(recipeComponentSchema) } } },
    async (request, reply) => {
      requireAuth(request, reply);
      return getRecipe(db, request.params.itemId);
    },
  );

  app.put(
    '/api/items/:itemId/recipe/:ingredientId',
    {
      schema: {
        params: z.object({ itemId: z.coerce.number().int(), ingredientId: z.coerce.number().int() }),
        body: z.object({ grams: z.number().int().positive() }),
        response: { 200: z.array(recipeComponentSchema) },
      },
    },
    async (request, reply) => {
      const actor = requireRole(request, reply, 'manager');
      return setRecipeComponent(
        db,
        { itemId: request.params.itemId, ingredientId: request.params.ingredientId, grams: request.body.grams },
        { actorId: actor.userId, terminalId: actor.terminalId },
      );
    },
  );

  app.delete(
    '/api/items/:itemId/recipe/:ingredientId',
    { schema: { params: z.object({ itemId: z.coerce.number().int(), ingredientId: z.coerce.number().int() }), response: { 200: z.array(recipeComponentSchema) } } },
    async (request, reply) => {
      const actor = requireRole(request, reply, 'manager');
      return removeRecipeComponent(db, { itemId: request.params.itemId, ingredientId: request.params.ingredientId }, { actorId: actor.userId, terminalId: actor.terminalId });
    },
  );

  // ---- stock (phase 2) ----

  app.get('/api/stock', { schema: { response: { 200: z.array(stockOnHandSchema) } } }, async (request, reply) => {
    requireRole(request, reply, 'manager');
    return stockOnHand(db);
  });

  app.get('/api/reports/stock-intake', { schema: { querystring: dateFilterSchema, response: { 200: stockIntakeReportSchema } } }, async (request, reply) => {
    requireRole(request, reply, 'manager');
    return stockIntakeReport(db, resolveDateRange(request.query));
  });

  app.get('/api/reports/stock-consumption', { schema: { querystring: dateFilterSchema, response: { 200: stockConsumptionReportSchema } } }, async (request, reply) => {
    requireRole(request, reply, 'manager');
    return stockConsumptionReport(db, resolveDateRange(request.query));
  });

  // ---- manual stock moves (phase 4) ----

  app.post(
    '/api/stock/count',
    { schema: { body: z.object({ ingredientId: z.number().int(), countedGrams: z.number().int().nonnegative(), note: z.string().max(200).optional() }), response: { 200: manualStockResultSchema } } },
    async (request, reply) => {
      const actor = requireRole(request, reply, 'manager');
      return recordStockCount(db, request.body, { actorId: actor.userId, terminalId: actor.terminalId });
    },
  );

  app.post(
    '/api/stock/receive',
    { schema: { body: z.object({ ingredientId: z.number().int(), grams: z.number().int().positive(), costMinor: paisaSchema, note: z.string().max(200).optional() }), response: { 200: manualStockResultSchema } } },
    async (request, reply) => {
      const actor = requireRole(request, reply, 'manager');
      return recordStockReceipt(db, request.body, { actorId: actor.userId, terminalId: actor.terminalId });
    },
  );

  app.post(
    '/api/stock/wastage',
    { schema: { body: z.object({ ingredientId: z.number().int(), grams: z.number().int().positive(), note: z.string().max(200).optional() }), response: { 200: manualStockResultSchema } } },
    async (request, reply) => {
      const actor = requireRole(request, reply, 'manager');
      return recordWastage(db, request.body, { actorId: actor.userId, terminalId: actor.terminalId });
    },
  );

  app.post(
    '/api/stock/adjust',
    { schema: { body: z.object({ ingredientId: z.number().int(), grams: z.number().int(), note: z.string().max(200).optional() }), response: { 200: manualStockResultSchema } } },
    async (request, reply) => {
      const actor = requireRole(request, reply, 'manager');
      return recordStockAdjustment(db, request.body, { actorId: actor.userId, terminalId: actor.terminalId });
    },
  );

  app.get(
    '/api/stock/:ingredientId/movements',
    { schema: { params: z.object({ ingredientId: z.coerce.number().int() }), querystring: z.object({ limit: z.coerce.number().int().optional() }), response: { 200: z.array(stockMovementEntrySchema) } } },
    async (request, reply) => {
      requireRole(request, reply, 'manager');
      return stockLedger(db, request.params.ingredientId, { limit: request.query.limit });
    },
  );

  app.get('/api/reports/stock-adjustments', { schema: { querystring: dateFilterSchema, response: { 200: stockAdjustmentReportSchema } } }, async (request, reply) => {
    requireRole(request, reply, 'manager');
    return stockAdjustmentReport(db, resolveDateRange(request.query));
  });

  app.get('/api/reports/stock-variance', { schema: { querystring: dateFilterSchema, response: { 200: stockVarianceReportSchema } } }, async (request, reply) => {
    requireRole(request, reply, 'manager');
    return stockVarianceReport(db, resolveDateRange(request.query));
  });

  app.get(
    '/api/reports/reorder',
    { schema: { querystring: z.object({ lookbackDays: z.coerce.number().int().min(1).max(90).optional() }), response: { 200: reorderReportSchema } } },
    async (request, reply) => {
      requireRole(request, reply, 'manager');
      return reorderSuggestions(db, { lookbackDays: request.query.lookbackDays });
    },
  );

  app.get('/api/reports/ingredient-prices', { schema: { response: { 200: z.array(ingredientPriceTrendSchema) } } }, async (request, reply) => {
    requireRole(request, reply, 'manager');
    return ingredientPriceTrends(db);
  });

  app.get(
    '/api/ingredients/:id/price-history',
    { schema: { params: z.object({ id: z.coerce.number().int() }), response: { 200: z.array(pricePointSchema) } } },
    async (request, reply) => {
      requireRole(request, reply, 'manager');
      return ingredientPriceHistory(db, request.params.id);
    },
  );

  app.get('/api/stock/valuation', { schema: { response: { 200: stockValuationSchema } } }, async (request, reply) => {
    requireRole(request, reply, 'manager');
    return stockValuation(db);
  });

  app.get('/api/reports/recipe-costing', { schema: { response: { 200: recipeCostingSchema } } }, async (request, reply) => {
    requireRole(request, reply, 'manager');
    return recipeCostingReport(db);
  });
};
