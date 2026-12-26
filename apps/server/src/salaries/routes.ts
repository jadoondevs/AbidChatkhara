import { paisaSchema } from '@pos/shared';
import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import type { Kysely } from 'kysely';
import { z } from 'zod';
import { requireAuth, requireRole } from '../identity/require-auth.js';
import { dateFilterSchema, resolveDateRange } from '../platform/date-range.js';
import type { Database } from '../platform/db/types.js';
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

const workerSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  dailyRateMinor: z.number().int(),
  active: z.boolean(),
  sortOrder: z.number().int(),
  createdAt: z.string(),
});

const salarySchema = z.object({
  id: z.number().int(),
  shiftId: z.number().int().nullable(),
  workerId: z.number().int(),
  workerName: z.string(),
  amountMinor: z.number().int(),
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

const salaryGroupLineSchema = z.object({ id: z.number().int(), name: z.string(), count: z.number().int(), totalMinor: z.number().int() });

const salaryReportSchema = z.object({
  totalMinor: z.number().int(),
  count: z.number().int(),
  byWorker: z.array(salaryGroupLineSchema),
  bySource: z.array(salaryGroupLineSchema),
  payments: z.array(salarySchema),
});

const salaryFilterSchema = dateFilterSchema.extend({
  shiftId: z.coerce.number().int().optional(),
  workerId: z.coerce.number().int().optional(),
  sourceId: z.coerce.number().int().optional(),
});

export interface SalariesPluginOptions {
  db: Kysely<Database>;
}

/**
 * The salary ledger and its worker list.
 *
 * Reading the worker list is open to any signed-in user (the salary form's
 * picker needs it); managing it is a manager action. Recording a payment
 * and reading the ledger are cashier+; voiding a payment and the salary
 * report are manager+ — the same financial/audit gating purchases use.
 */
export const salariesRoutes: FastifyPluginAsync<SalariesPluginOptions> = async (fastify, { db }) => {
  const app = fastify.withTypeProvider<ZodTypeProvider>();

  // ---- workers (Setup) ----

  app.get(
    '/api/workers',
    { schema: { querystring: z.object({ includeInactive: z.coerce.boolean().optional() }), response: { 200: z.array(workerSchema) } } },
    async (request, reply) => {
      requireAuth(request, reply);
      return listWorkers(db, { includeInactive: request.query.includeInactive });
    },
  );

  app.post(
    '/api/workers',
    { schema: { body: z.object({ name: z.string().min(1), dailyRateMinor: paisaSchema.optional() }), response: { 201: workerSchema } } },
    async (request, reply) => {
      const actor = requireRole(request, reply, 'manager');
      reply.code(201);
      return createWorker(db, request.body, { actorId: actor.userId, terminalId: actor.terminalId });
    },
  );

  app.patch(
    '/api/workers/:id',
    { schema: { params: z.object({ id: z.coerce.number().int() }), body: z.object({ name: z.string().min(1) }), response: { 200: workerSchema } } },
    async (request, reply) => {
      const actor = requireRole(request, reply, 'manager');
      return renameWorker(db, request.params.id, request.body.name, { actorId: actor.userId, terminalId: actor.terminalId });
    },
  );

  app.patch(
    '/api/workers/:id/rate',
    { schema: { params: z.object({ id: z.coerce.number().int() }), body: z.object({ dailyRateMinor: paisaSchema }), response: { 200: workerSchema } } },
    async (request, reply) => {
      const actor = requireRole(request, reply, 'manager');
      return setWorkerDailyRate(db, request.params.id, request.body.dailyRateMinor, { actorId: actor.userId, terminalId: actor.terminalId });
    },
  );

  app.patch(
    '/api/workers/:id/active',
    { schema: { params: z.object({ id: z.coerce.number().int() }), body: z.object({ active: z.boolean() }), response: { 200: workerSchema } } },
    async (request, reply) => {
      const actor = requireRole(request, reply, 'manager');
      return setWorkerActive(db, request.params.id, request.body.active, { actorId: actor.userId, terminalId: actor.terminalId });
    },
  );

  app.delete(
    '/api/workers/:id',
    { schema: { params: z.object({ id: z.coerce.number().int() }), response: { 200: z.object({ outcome: z.enum(['deleted', 'retired']) }) } } },
    async (request, reply) => {
      const actor = requireRole(request, reply, 'manager');
      const outcome = await deleteWorker(db, request.params.id, { actorId: actor.userId, terminalId: actor.terminalId });
      return { outcome };
    },
  );

  // ---- salary payments ----

  app.get(
    '/api/salaries',
    { schema: { querystring: salaryFilterSchema.extend({ includeVoided: z.coerce.boolean().optional() }), response: { 200: z.array(salarySchema) } } },
    async (request, reply) => {
      requireRole(request, reply, 'cashier');
      const { shiftId, workerId, sourceId, includeVoided, ...filter } = request.query;
      return listSalaryPayments(db, {
        ...resolveDateRange(filter),
        ...(shiftId === undefined ? {} : { shiftId }),
        ...(workerId === undefined ? {} : { workerId }),
        ...(sourceId === undefined ? {} : { sourceId }),
        ...(includeVoided === undefined ? {} : { includeVoided }),
      });
    },
  );

  app.post(
    '/api/salaries',
    {
      schema: {
        body: z.object({
          workerId: z.number().int(),
          amountMinor: paisaSchema,
          sourceId: z.number().int().optional(),
          note: z.string().max(500).optional(),
        }),
        response: { 201: salarySchema },
      },
    },
    async (request, reply) => {
      const actor = requireRole(request, reply, 'cashier');
      reply.code(201);
      return createSalaryPayment(db, request.body, { actorId: actor.userId, terminalId: actor.terminalId });
    },
  );

  app.post(
    '/api/salaries/:id/void',
    { schema: { params: z.object({ id: z.coerce.number().int() }), body: z.object({ reason: z.string().min(1) }), response: { 200: salarySchema } } },
    async (request, reply) => {
      const actor = requireRole(request, reply, 'manager');
      return voidSalaryPayment(db, request.params.id, request.body, { actorId: actor.userId, terminalId: actor.terminalId });
    },
  );

  // ---- report ----

  app.get('/api/reports/salaries', { schema: { querystring: salaryFilterSchema, response: { 200: salaryReportSchema } } }, async (request, reply) => {
    requireRole(request, reply, 'manager');
    const { shiftId, workerId, sourceId, ...filter } = request.query;
    return salaryReport(db, {
      ...resolveDateRange(filter),
      ...(shiftId === undefined ? {} : { shiftId }),
      ...(workerId === undefined ? {} : { workerId }),
      ...(sourceId === undefined ? {} : { sourceId }),
    });
  });
};
