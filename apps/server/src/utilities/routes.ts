import { paisaSchema } from '@pos/shared';
import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import type { Kysely } from 'kysely';
import { z } from 'zod';
import { requireAuth, requireRole } from '../identity/require-auth.js';
import type { Database } from '../platform/db/types.js';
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

const monthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'month must be YYYY-MM');
const dateSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/, 'date must be YYYY-MM-DD');

const utilityTypeSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  active: z.boolean(),
  sortOrder: z.number().int(),
  createdAt: z.string(),
});

const utilityBillSchema = z.object({
  id: z.number().int(),
  typeId: z.number().int(),
  typeName: z.string(),
  amountMinor: z.number().int(),
  billingMonth: z.string(),
  paidOn: z.string(),
  sourceId: z.number().int().nullable(),
  sourceName: z.string().nullable(),
  note: z.string().nullable(),
  createdBy: z.number().int(),
  createdByName: z.string().nullable(),
  createdAt: z.string(),
  voided: z.boolean(),
  voidedBy: z.number().int().nullable(),
  voidedByName: z.string().nullable(),
  voidedAt: z.string().nullable(),
  voidReason: z.string().nullable(),
});

const utilityGroupLineSchema = z.object({ id: z.number().int(), name: z.string(), count: z.number().int(), totalMinor: z.number().int() });

const utilityReportSchema = z.object({
  totalMinor: z.number().int(),
  count: z.number().int(),
  byType: z.array(utilityGroupLineSchema),
  bySource: z.array(utilityGroupLineSchema),
  byMonth: z.array(utilityGroupLineSchema),
  bills: z.array(utilityBillSchema),
});

const utilityFilterSchema = z.object({
  month: monthSchema.optional(),
  typeId: z.coerce.number().int().optional(),
  sourceId: z.coerce.number().int().optional(),
});

export interface UtilitiesPluginOptions {
  db: Kysely<Database>;
}

/**
 * The utility-bill ledger and its type list.
 *
 * Reading the type list is open to any signed-in user (the bill form's
 * picker needs it); managing it is a manager action. Recording a bill and
 * reading the ledger are cashier+; voiding a bill and the utilities report
 * are manager+ — the same financial/audit gating purchases and salaries
 * use.
 */
export const utilitiesRoutes: FastifyPluginAsync<UtilitiesPluginOptions> = async (fastify, { db }) => {
  const app = fastify.withTypeProvider<ZodTypeProvider>();

  // ---- utility types (Setup) ----

  app.get(
    '/api/utility-types',
    { schema: { querystring: z.object({ includeInactive: z.coerce.boolean().optional() }), response: { 200: z.array(utilityTypeSchema) } } },
    async (request, reply) => {
      requireAuth(request, reply);
      return listUtilityTypes(db, { includeInactive: request.query.includeInactive });
    },
  );

  app.post(
    '/api/utility-types',
    { schema: { body: z.object({ name: z.string().min(1), sortOrder: z.number().int().optional() }), response: { 201: utilityTypeSchema } } },
    async (request, reply) => {
      const actor = requireRole(request, reply, 'manager');
      reply.code(201);
      return createUtilityType(db, request.body, { actorId: actor.userId, terminalId: actor.terminalId });
    },
  );

  app.patch(
    '/api/utility-types/:id',
    { schema: { params: z.object({ id: z.coerce.number().int() }), body: z.object({ name: z.string().min(1) }), response: { 200: utilityTypeSchema } } },
    async (request, reply) => {
      const actor = requireRole(request, reply, 'manager');
      return renameUtilityType(db, request.params.id, request.body.name, { actorId: actor.userId, terminalId: actor.terminalId });
    },
  );

  app.patch(
    '/api/utility-types/:id/active',
    { schema: { params: z.object({ id: z.coerce.number().int() }), body: z.object({ active: z.boolean() }), response: { 200: utilityTypeSchema } } },
    async (request, reply) => {
      const actor = requireRole(request, reply, 'manager');
      return setUtilityTypeActive(db, request.params.id, request.body.active, { actorId: actor.userId, terminalId: actor.terminalId });
    },
  );

  app.delete(
    '/api/utility-types/:id',
    { schema: { params: z.object({ id: z.coerce.number().int() }), response: { 200: z.object({ outcome: z.enum(['deleted', 'retired']) }) } } },
    async (request, reply) => {
      const actor = requireRole(request, reply, 'manager');
      const outcome = await deleteUtilityType(db, request.params.id, { actorId: actor.userId, terminalId: actor.terminalId });
      return { outcome };
    },
  );

  // ---- utility bills ----

  app.get(
    '/api/utility-bills',
    { schema: { querystring: utilityFilterSchema.extend({ includeVoided: z.coerce.boolean().optional() }), response: { 200: z.array(utilityBillSchema) } } },
    async (request, reply) => {
      requireRole(request, reply, 'cashier');
      const { month, typeId, sourceId, includeVoided } = request.query;
      return listUtilityBills(db, {
        ...(month === undefined ? {} : { month }),
        ...(typeId === undefined ? {} : { typeId }),
        ...(sourceId === undefined ? {} : { sourceId }),
        ...(includeVoided === undefined ? {} : { includeVoided }),
      });
    },
  );

  app.post(
    '/api/utility-bills',
    {
      schema: {
        body: z.object({
          typeId: z.number().int(),
          amountMinor: paisaSchema,
          billingMonth: monthSchema,
          paidOn: dateSchema,
          sourceId: z.number().int().optional(),
          note: z.string().max(500).optional(),
        }),
        response: { 201: utilityBillSchema },
      },
    },
    async (request, reply) => {
      const actor = requireRole(request, reply, 'cashier');
      reply.code(201);
      return createUtilityBill(db, request.body, { actorId: actor.userId, terminalId: actor.terminalId });
    },
  );

  app.post(
    '/api/utility-bills/:id/void',
    { schema: { params: z.object({ id: z.coerce.number().int() }), body: z.object({ reason: z.string().min(1) }), response: { 200: utilityBillSchema } } },
    async (request, reply) => {
      const actor = requireRole(request, reply, 'manager');
      return voidUtilityBill(db, request.params.id, request.body, { actorId: actor.userId, terminalId: actor.terminalId });
    },
  );

  // ---- report ----

  app.get('/api/reports/utilities', { schema: { querystring: utilityFilterSchema, response: { 200: utilityReportSchema } } }, async (request, reply) => {
    requireRole(request, reply, 'manager');
    const { month, typeId, sourceId } = request.query;
    return utilityReport(db, {
      ...(month === undefined ? {} : { month }),
      ...(typeId === undefined ? {} : { typeId }),
      ...(sourceId === undefined ? {} : { sourceId }),
    });
  });
};
