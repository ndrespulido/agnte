import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import sharp from 'sharp';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { getDatabase } from '@/shared/infra/database';
import { resetConfigForTests } from '@/shared/infra/config';
import { resetEmailTransportForTests } from '@/shared/infra/email';
import { RATE_LIMITS } from '@/shared/infra/rate-limit';
import { handleLogin, handleRegister, handleVerifyEmail } from '@/modules/identity';
import {
  handleBookingReaderStatus,
  handleConfirmUpload,
  handleReadBookings,
  handleRequestUpload,
} from '@/modules/media';
import { resetMediaBlobStoreForTests } from '@/modules/media/infrastructure/blob-store';
import { LocalMediaBlobStore } from '@/modules/media/infrastructure/local-media-blob-store';

/**
 * `/v1/bookings`, with the real SDK talking to a stand-in for the API.
 *
 * What can go wrong here costs money or leaks a picture, so that is what is
 * asserted: when nothing is sent, what exactly is sent, and that an answer
 * which must not be used is not. Whether the model reads tickets *well* is not
 * something this file can know.
 */
const DATABASE_URL = process.env.DATABASE_URL;
const ORIGINAL_ENV = { ...process.env };
const PASSWORD = 'a sufficiently long password';

interface Sent {
  headers: Record<string, unknown>;
  body: {
    model: string;
    fallbacks: unknown;
    messages: { content: { type: string; source?: { data: string } }[] }[];
  };
}

const LEG = {
  kind: 'flight',
  name: 'LATAM',
  from: 'Madrid',
  to: ' Recife\n',
  startDay: '2027-01-18',
  startTime: '13:00',
  endDay: '2027-01-18',
  endTime: '19:00',
  flightNumber: 'LA8065',
  confirmation: null,
  seat: null,
  address: null,
  yearShown: false,
};

describe.skipIf(!DATABASE_URL)('/v1/bookings', () => {
  let server: Server;
  let sent: Sent[] = [];
  let answer: { status: number; stop: string; text: string };
  let emailed: string[] = [];
  let ip = 0;
  const keys: string[] = [];
  const store = new LocalMediaBlobStore();

  beforeAll(async () => {
    server = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        sent.push({
          headers: request.headers,
          body: JSON.parse(Buffer.concat(chunks).toString()) as Sent['body'],
        });
        response.writeHead(answer.status, { 'content-type': 'application/json' });
        response.end(
          answer.status === 200
            ? JSON.stringify({
                id: 'msg_1',
                type: 'message',
                role: 'assistant',
                model: 'claude-sonnet-5-6',
                content: answer.text === '' ? [] : [{ type: 'text', text: answer.text }],
                stop_reason: answer.stop,
                stop_sequence: null,
                usage: { input_tokens: 1, output_tokens: 1 },
              })
            : JSON.stringify({
                type: 'error',
                error: { type: 'overloaded_error', message: 'secret ticket text' },
              }),
        );
      });
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  });

  const reading = (bookings: unknown[]) => ({
    status: 200,
    stop: 'end_turn',
    text: JSON.stringify({ bookings }),
  });

  beforeEach(async () => {
    process.env.APP_ENV = 'local';
    process.env.JWT_SECRET = 'f'.repeat(64);
    // With the newline a stored secret tends to end in.
    process.env.ANTHROPIC_API_KEY = 'test-key\n';
    process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    delete process.env.RESEND_API_KEY;
    delete process.env.EMAIL_FROM;
    delete process.env.R2_ENDPOINT;
    resetConfigForTests();
    resetEmailTransportForTests();
    resetMediaBlobStoreForTests();
    sent = [];
    emailed = [];
    answer = reading([LEG]);
    vi.spyOn(console, 'info').mockImplementation((...args: unknown[]) => {
      emailed.push(args.join(' '));
    });
    const db = getDatabase()!;
    for (const table of [
      'media.media',
      'identity.refresh_token',
      'identity.pending_registration',
      'identity."user"',
      'platform.rate_limit_window',
      'platform.idempotency_key',
    ]) {
      await db.$executeRawUnsafe(`DELETE FROM ${table}`);
    }
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    process.env = { ...ORIGINAL_ENV };
    resetConfigForTests();
    resetEmailTransportForTests();
    resetMediaBlobStoreForTests();
    await Promise.all(keys.splice(0).map((key) => store.delete(key)));
  });

  afterAll(async () => {
    await new Promise((done) => server.close(done));
    await getDatabase()?.$disconnect();
  });

  const call = (method: string, path: string, body?: unknown, token?: string) =>
    new Request(`https://agnte.test${path}`, {
      method,
      headers: {
        'content-type': 'application/json',
        'x-forwarded-for': `198.18.9.${(ip += 1) % 250}`,
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });

  async function signUp(email: string): Promise<string> {
    const account = { email, password: PASSWORD };
    await handleRegister(call('POST', '/v1/auth/register', account));
    const link = (emailed.at(-1) ?? '').match(/verify-email\?token=([^\s]+)/)?.[1];
    await handleVerifyEmail(call('GET', `/v1/auth/verify-email?token=${link}`));
    const response = await handleLogin(call('POST', '/v1/auth/login', account));
    return ((await response.json()) as { accessToken: string }).accessToken;
  }

  async function photo(token: string): Promise<string> {
    const requested = (await (
      await handleRequestUpload(
        call(
          'POST',
          '/v1/media',
          { contentType: 'image/jpeg', declaredSizeBytes: 400_000 },
          token,
        ),
      )
    ).json()) as { media: { id: string; version: number }; upload: { url: string } };
    const key = requested.upload.url.replace('/dev/media/', '');
    keys.push(key);
    await store.writeBuffer(
      key,
      await sharp({
        create: { width: 3000, height: 2000, channels: 3, background: 'teal' },
      })
        .withExif({ IFD0: { Model: 'PRIVATE-PHONE' } })
        .jpeg()
        .toBuffer(),
    );
    const { id, version } = requested.media;
    await handleConfirmUpload(
      call('POST', `/v1/media/${id}/confirm`, { expectedVersion: version }, token),
      id,
    );
    return id;
  }

  const read = (token: string | undefined, mediaIds: string[]) =>
    handleReadBookings(
      call('POST', '/v1/bookings', { mediaIds, today: '2026-12-22' }, token),
    );
  const codeOf = async (response: Response) =>
    ((await response.json()) as { error: { code: string } }).error.code;

  it('returns what was read, tidied, and marks a year nobody printed', async () => {
    const token = await signUp('a@example.com');
    answer = reading([
      LEG,
      { ...LEG, startDay: '2027-02-31', startTime: '7pm', endDay: '2020-01-01', to: '' },
    ]);
    const response = await read(token, [await photo(token)]);
    expect(response.status).toBe(200);
    const { bookings } = (await response.json()) as { bookings: unknown[] };
    expect(bookings[0]).toMatchObject({
      to: 'Recife',
      startDay: '2027-01-18',
      yearShown: false,
    });
    // Not a day, not a time, nowhere: blanks to fill in, not wrong answers.
    expect(bookings[1]).toMatchObject({ startDay: null, startTime: null, to: null });
  });

  it('sends a small copy with nothing about the phone in it', async () => {
    const token = await signUp('b@example.com');
    await read(token, [await photo(token)]);

    expect(sent).toHaveLength(1);
    expect(sent[0]?.headers.authorization).toBe('Bearer test-key');
    expect(sent[0]?.body).toMatchObject({
      model: 'claude-sonnet-5-6',
      fallbacks: 'default',
    });
    const image = sent[0]?.body.messages[0]?.content[0];
    expect(image?.type).toBe('image');
    const bytes = Buffer.from(image?.source?.data ?? '', 'base64');
    expect(await sharp(bytes).metadata()).toMatchObject({ width: 1600, format: 'jpeg' });
    expect(bytes.includes('PRIVATE-PHONE')).toBe(false);
  });

  it('sends nothing for someone else’s photo, or for nobody', async () => {
    const mine = await signUp('mine@example.com');
    const other = await signUp('other@example.com');
    const id = await photo(mine);
    const refused = await read(other, [id]);
    expect(refused.status).toBe(404);
    expect(await codeOf(refused)).toBe('booking.photo_not_found');
    expect((await read(undefined, [id])).status).toBe(401);
    expect((await read(mine, [])).status).toBe(400);
    expect(sent).toHaveLength(0);
  });

  it('is off without a key, and says so before the button is offered', async () => {
    const token = await signUp('c@example.com');
    const status = async () =>
      (
        await handleBookingReaderStatus(call('GET', '/v1/bookings', undefined, token))
      ).json();
    expect(await status()).toEqual({ enabled: true });

    delete process.env.ANTHROPIC_API_KEY;
    resetConfigForTests();
    expect(await status()).toEqual({ enabled: false });
    expect((await read(token, [await photo(token)])).status).toBe(501);
    expect(sent).toHaveLength(0);
  });

  it.each([
    ['refusal', ''],
    ['schema_enforcement_failed', '{"bookings":[]}'],
    ['max_tokens', '{"bookings":[{"kind":"fli'],
  ])('does not use an answer that stopped on %s', async (stop, text) => {
    const token = await signUp('d@example.com');
    answer = { status: 200, stop, text };
    const response = await read(token, [await photo(token)]);
    expect(response.status).toBe(422);
    expect(await codeOf(response)).toBe('booking.unreadable');
  });

  it('asks once when the service is down, and does not log what it said', async () => {
    const token = await signUp('e@example.com');
    answer = { status: 529, stop: '', text: '' };
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const response = await read(token, [await photo(token)]);
    expect(response.status).toBe(502);
    expect(sent).toHaveLength(1);
    expect(JSON.stringify(logged.mock.calls)).toContain('529');
    expect(JSON.stringify(logged.mock.calls)).not.toContain('secret ticket text');
  });

  it('stops at the daily cap, counted across everyone', async () => {
    const [one, two] = [await signUp('f@example.com'), await signUp('g@example.com')];
    const [first, second] = [await photo(one), await photo(two)];
    const { limit } = RATE_LIMITS['ai.read-booking'];
    for (let index = 0; index < limit; index += 1) {
      const response = await read(index % 2 ? one : two, [index % 2 ? first : second]);
      expect(response.status).toBe(200);
    }
    const refused = await read(one, [first]);
    expect(refused.status).toBe(429);
    expect(await codeOf(refused)).toBe('booking.daily_limit');
    expect(sent).toHaveLength(limit);
  });
});
