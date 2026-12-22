import { z } from 'zod';
import { DomainError } from '@/shared/kernel';
import {
  BookingReaderNotConfigured,
  BookingUnreadable,
  bookingReaderEnabled,
  readBookings,
} from '@/shared/infra/booking-reader';
import { consume } from '@/shared/infra/rate-limit';
import { jsonError, rateLimitHeaders, tooManyRequests } from '@/shared/infra/http';
import { authenticate } from '@/modules/identity';
import { storageUnavailable } from '../domain/errors';
import { getMediaBlobStore } from '../infrastructure/blob-store';
import { imageForReading } from '../infrastructure/image-for-reading';
import { PrismaMediaRepository } from '../infrastructure/prisma-media-repository';

/**
 * `/v1/bookings` — read flights and hotels off the caller's own photos.
 *
 * Here because this module owns the bytes. The answer is returned and
 * forgotten: nothing is written, so there is nothing for export or erasure to
 * cover, and nothing happens until the person saves the form it fills.
 */
const Body = z.object({
  mediaIds: z.array(z.uuid()).min(1).max(4),
  /** The caller's own day, which decides the year of a ticket that omits it. */
  today: z.iso.date(),
});

const NO_STORE = { 'cache-control': 'no-store' };

/** Whether there is a reader at all, so the button is not offered in vain. */
export async function handleBookingReaderStatus(request: Request): Promise<Response> {
  const auth = await authenticate(request);
  if (!auth.ok) return auth.response;
  return Response.json({ enabled: bookingReaderEnabled() }, { headers: NO_STORE });
}

export async function handleReadBookings(request: Request): Promise<Response> {
  const auth = await authenticate(request);
  if (!auth.ok) return auth.response;

  const decision = await consume('authenticated', { user: auth.userId });
  if (!decision.allowed) return tooManyRequests(decision);
  const headers = rateLimitHeaders(decision);
  const refuse = (code: string, message: string, status: number) =>
    jsonError(new DomainError(code, message), status, headers);

  if (!bookingReaderEnabled()) {
    return refuse('booking.not_configured', 'Reading bookings is not enabled.', 501);
  }

  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return refuse('invalid_body', 'Send one to four mediaIds, and today.', 400);
  }

  const blobStore = getMediaBlobStore();
  if (!blobStore) return jsonError(storageUnavailable(), 503, headers);

  // Asked for by owner, so someone else's id is simply not found.
  const wanted = [...new Set(parsed.data.mediaIds)];
  const media = await new PrismaMediaRepository().findManyByIds(auth.userId, wanted);
  const originals = await Promise.all(
    media
      .filter((item) => item.contentType.startsWith('image/'))
      .map((item) => blobStore.readBuffer(item.storageKey)),
  );
  const found = originals.filter((bytes): bytes is Buffer => bytes !== null);
  if (found.length !== wanted.length) {
    return refuse('booking.photo_not_found', 'That photo could not be found.', 404);
  }

  let jpegs: Buffer[];
  try {
    jpegs = await Promise.all(found.map(imageForReading));
  } catch {
    return refuse('booking.unreadable', 'That photo could not be read.', 422);
  }

  /*
   * One counter for the whole app, not one per person: sign-up is open, so a
   * cap per account would cap nothing. Counted last, so a mistake above does
   * not spend it, and before the call, so a failure that was billed does.
   */
  const daily = await consume('ai.read-booking', { app: 'all' });
  if (!daily.allowed) {
    return jsonError(
      new DomainError('booking.daily_limit', 'That is all the readings for today.'),
      429,
      { ...headers, 'retry-after': String(daily.retryAfterSeconds) },
    );
  }

  try {
    const bookings = await readBookings(jpegs, parsed.data.today);
    return Response.json({ bookings }, { headers: { ...NO_STORE, ...headers } });
  } catch (cause) {
    if (cause instanceof BookingUnreadable) {
      return refuse('booking.unreadable', 'That photo could not be read.', 422);
    }
    if (cause instanceof BookingReaderNotConfigured) {
      return refuse('booking.not_configured', 'Reading bookings is not enabled.', 501);
    }
    // The kind and status only. The message can quote the request, and the
    // request is someone's ticket.
    console.error(
      JSON.stringify({
        level: 'error',
        message: 'booking reader failed',
        kind: cause instanceof Error ? cause.constructor.name : 'unknown',
        status: (cause as { status?: unknown }).status ?? null,
      }),
    );
    return refuse('booking.unavailable', 'The reader could not be reached.', 502);
  }
}
