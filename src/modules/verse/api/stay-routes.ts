import { z } from 'zod';
import { DomainError, isUuid, systemClock } from '@/shared/kernel';
import { consume, type RateLimitDecision } from '@/shared/infra/rate-limit';
import { jsonError, rateLimitHeaders, tooManyRequests } from '@/shared/infra/http';
import { idempotently } from '@/shared/infra/idempotent-write';
import { authenticate } from '@/modules/identity';
import { addStay, editStay, removeStay } from '../application/stays';
import { VerseErrorCode, stayNotFound } from '../domain/errors';
import type { Stay } from '../domain/stay';
import { PrismaStayRepository } from '../infrastructure/prisma-stay-repository';

/** `/v1/stays` — the signed-in person's own, never anyone else's. */

const stayBody = (stay: Stay) => ({
  id: stay.id,
  place: stay.place,
  startDay: stay.startDay,
  endDay: stay.endDay,
  version: stay.version,
});

const Fields = {
  place: z.string(),
  startDay: z.string(),
  endDay: z.string().nullish(),
};
const CreateBody = z.object({ ...Fields, id: z.uuid().optional() });
const UpdateBody = z.object({ ...Fields, expectedVersion: z.number().int().min(0) });

const statusFor = (code: string): number =>
  code === VerseErrorCode.StayNotFound
    ? 404
    : code === VerseErrorCode.VersionConflict
      ? 409
      : 422;

type Admitted =
  | { ok: true; userId: string; decision: RateLimitDecision }
  | { ok: false; response: Response };

async function admit(request: Request): Promise<Admitted> {
  const auth = await authenticate(request);
  if (!auth.ok) return { ok: false, response: auth.response };
  const decision = await consume('authenticated', { user: auth.userId });
  if (!decision.allowed) return { ok: false, response: tooManyRequests(decision) };
  return { ok: true, userId: auth.userId, decision };
}

const badBody = (decision: RateLimitDecision, message: string): Response =>
  jsonError(new DomainError('invalid_body', message), 400, rateLimitHeaders(decision));

export async function handleListStays(request: Request): Promise<Response> {
  const who = await admit(request);
  if (!who.ok) return who.response;
  const stays = await new PrismaStayRepository().listForOwner(who.userId);
  return Response.json(
    { stays: stays.map(stayBody) },
    { headers: { 'cache-control': 'no-store', ...rateLimitHeaders(who.decision) } },
  );
}

export async function handleCreateStay(request: Request): Promise<Response> {
  const who = await admit(request);
  if (!who.ok) return who.response;
  const parsed = CreateBody.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return badBody(who.decision, 'Send a place and a startDay.');

  return idempotently(
    request,
    { userId: who.userId, path: '/v1/stays', body: parsed.data },
    async () => {
      const result = await addStay(
        { ownerId: who.userId, ...parsed.data },
        { stays: new PrismaStayRepository(), clock: systemClock },
      );
      return {
        status: result.ok ? 201 : statusFor(result.error.code),
        body: result.ok ? stayBody(result.value) : { error: result.error.toJSON() },
        headers: rateLimitHeaders(who.decision),
      };
    },
  );
}

export async function handleUpdateStay(
  request: Request,
  stayId: string,
): Promise<Response> {
  const who = await admit(request);
  if (!who.ok) return who.response;
  const headers = rateLimitHeaders(who.decision);
  if (!isUuid(stayId)) return jsonError(stayNotFound(), 404, headers);
  const parsed = UpdateBody.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return badBody(
      who.decision,
      'Send place, startDay and the expectedVersion you read.',
    );
  }
  const result = await editStay(
    { ownerId: who.userId, id: stayId, ...parsed.data },
    { stays: new PrismaStayRepository(), clock: systemClock },
  );
  if (!result.ok) return jsonError(result.error, statusFor(result.error.code), headers);
  return Response.json(stayBody(result.value), {
    headers: { 'cache-control': 'no-store', ...headers },
  });
}

export async function handleDeleteStay(
  request: Request,
  stayId: string,
): Promise<Response> {
  const who = await admit(request);
  if (!who.ok) return who.response;
  const headers = rateLimitHeaders(who.decision);
  if (!isUuid(stayId)) return jsonError(stayNotFound(), 404, headers);
  // Rejected when missing, before converting: `Number(null)` is 0, a valid version.
  const raw = new URL(request.url).searchParams.get('expectedVersion');
  const expectedVersion = raw?.trim() ? Number(raw) : Number.NaN;
  if (!Number.isInteger(expectedVersion) || expectedVersion < 0) {
    return badBody(who.decision, 'Pass ?expectedVersion= with the version you read.');
  }
  const result = await removeStay(
    { ownerId: who.userId, id: stayId, expectedVersion },
    { stays: new PrismaStayRepository() },
  );
  if (!result.ok) return jsonError(result.error, statusFor(result.error.code), headers);
  return new Response(null, {
    status: 204,
    headers: { 'cache-control': 'no-store', ...headers },
  });
}
