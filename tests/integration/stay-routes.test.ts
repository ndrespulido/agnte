import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getDatabase } from '@/shared/infra/database';
import { resetConfigForTests } from '@/shared/infra/config';
import { resetEmailTransportForTests } from '@/shared/infra/email';
import { systemClock, uuidv7 } from '@/shared/kernel';
import { handleLogin, handleRegister, handleVerifyEmail } from '@/modules/identity';
import {
  exportForUser,
  handleCreateStay,
  handleCreateVerse,
  handleDeleteStay,
  handleListStays,
  handleTimeline,
  handleUpdateStay,
  importForUser,
  purgeForUser,
} from '@/modules/verse';

/**
 * `/v1/stays`: where a person was, over time.
 *
 * Two things matter beyond the CRUD. It is nobody else's business, ever — a
 * stay says when a home is empty — and it follows the person's data out and
 * away: in the export, back through the import, and gone on erasure.
 */
const DATABASE_URL = process.env.DATABASE_URL;
const ORIGINAL_ENV = { ...process.env };
const PASSWORD = 'a sufficiently long password';

describe.skipIf(!DATABASE_URL)('stays', () => {
  let emailed: string[] = [];
  let ip = 0;

  beforeEach(async () => {
    process.env.APP_ENV = 'local';
    process.env.JWT_SECRET = 'e'.repeat(64);
    delete process.env.RESEND_API_KEY;
    delete process.env.EMAIL_FROM;
    resetConfigForTests();
    resetEmailTransportForTests();
    emailed = [];
    vi.spyOn(console, 'info').mockImplementation((...args: unknown[]) => {
      emailed.push(args.join(' '));
    });
    const db = getDatabase()!;
    for (const table of [
      'verse.stay',
      'verse.verse',
      'verse.tag',
      'identity.refresh_token',
      'identity.pending_registration',
      'identity."user"',
      'platform.rate_limit_window',
    ]) {
      await db.$executeRawUnsafe(`DELETE FROM ${table}`);
    }
  });

  afterEach(() => {
    vi.restoreAllMocks();
    process.env = { ...ORIGINAL_ENV };
    resetConfigForTests();
    resetEmailTransportForTests();
  });

  afterAll(async () => {
    await getDatabase()?.$disconnect();
  });

  const call = (method: string, path: string, token?: string, body?: unknown) =>
    new Request(`https://agnte.test${path}`, {
      method,
      headers: {
        'content-type': 'application/json',
        'x-forwarded-for': `198.18.7.${(ip += 1) % 250}`,
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });

  async function signUp(email: string): Promise<{ token: string; id: string }> {
    const account = { email, password: PASSWORD };
    await handleRegister(call('POST', '/v1/auth/register', undefined, account));
    const link = (emailed.at(-1) ?? '').match(/verify-email\?token=([^\s]+)/)?.[1];
    await handleVerifyEmail(call('GET', `/v1/auth/verify-email?token=${link}`));
    const response = await handleLogin(
      call('POST', '/v1/auth/login', undefined, account),
    );
    const { accessToken } = (await response.json()) as { accessToken: string };
    const claims = JSON.parse(
      Buffer.from(accessToken.split('.')[1] as string, 'base64url').toString(),
    ) as { sub: string };
    return { token: accessToken, id: claims.sub };
  }

  interface Body {
    id: string;
    place: string;
    startDay: string;
    endDay: string | null;
    version: number;
  }
  const add = async (token: string, place: string, startDay: string, endDay?: string) =>
    (await (
      await handleCreateStay(
        call('POST', '/v1/stays', token, { place, startDay, endDay }),
      )
    ).json()) as Body;
  const list = async (token: string) =>
    (
      (await (await handleListStays(call('GET', '/v1/stays', token))).json()) as {
        stays: Body[];
      }
    ).stays;

  it('keeps days as days, and an end nobody gave as no end', async () => {
    const { token } = await signUp('days@example.com');
    await add(token, 'Paris', '2017-02-01');
    await add(token, 'Bogotá, Colombia', '2016-02-05', '2016-09-12');

    expect(await list(token)).toMatchObject([
      { place: 'Bogotá, Colombia', startDay: '2016-02-05', endDay: '2016-09-12' },
      { place: 'Paris', startDay: '2017-02-01', endDay: null, version: 0 },
    ]);
  });

  it('edits and deletes, and refuses a stale version of either', async () => {
    const { token } = await signUp('edit@example.com');
    const stay = await add(token, 'Olinda', '2027-02-05', '2027-02-11');
    const patch = (expectedVersion: number) =>
      handleUpdateStay(
        call('PATCH', `/v1/stays/${stay.id}`, token, {
          place: 'Olinda',
          startDay: '2027-02-06',
          endDay: null,
          expectedVersion,
        }),
        stay.id,
      );
    expect(await (await patch(0)).json()).toMatchObject({
      startDay: '2027-02-06',
      endDay: null,
      version: 1,
    });
    expect((await patch(0)).status).toBe(409);

    const remove = (version: string) =>
      handleDeleteStay(call('DELETE', `/v1/stays/${stay.id}${version}`, token), stay.id);
    expect((await remove('')).status).toBe(400);
    expect((await remove('?expectedVersion=0')).status).toBe(409);
    expect((await remove('?expectedVersion=1')).status).toBe(204);
    expect(await list(token)).toEqual([]);
  });

  it.each([
    [{ place: '', startDay: '2027-01-01' }],
    [{ place: 'X', startDay: '' }],
    [{ place: 'X', startDay: '2027-02-31' }],
    [{ place: 'X', startDay: '2027-02-05', endDay: '2027-02-04' }],
  ])('refuses %j', async (body) => {
    const { token } = await signUp('bad@example.com');
    const response = await handleCreateStay(call('POST', '/v1/stays', token, body));
    expect(response.status).toBe(422);
    expect(await list(token)).toEqual([]);
  });

  it('is invisible and untouchable to anyone else', async () => {
    const mine = await signUp('mine@example.com');
    const other = await signUp('other@example.com');
    const stay = await add(mine.token, 'Paris', '2017-02-01');

    expect((await handleListStays(call('GET', '/v1/stays'))).status).toBe(401);
    expect(await list(other.token)).toEqual([]);
    const patched = await handleUpdateStay(
      call('PATCH', `/v1/stays/${stay.id}`, other.token, {
        place: 'Elsewhere',
        startDay: '2017-02-01',
        expectedVersion: 0,
      }),
      stay.id,
    );
    expect(patched.status).toBe(404);
    const removed = await handleDeleteStay(
      call('DELETE', `/v1/stays/${stay.id}?expectedVersion=0`, other.token),
      stay.id,
    );
    expect(removed.status).toBe(404);
    expect(await list(mine.token)).toMatchObject([{ place: 'Paris', version: 0 }]);
  });

  it('is what the place filter falls back to, without reaching the response', async () => {
    const { token } = await signUp('filter@example.com');
    await add(token, 'Recife', '2026-01-18');
    await add(token, 'Olinda', '2026-02-05', '2026-02-11');
    const verse = async (xp: string, day: string, location?: string) => {
      const created = await handleCreateVerse(
        call('POST', '/v1/verses', token, {
          tagIds: [],
          xp,
          location,
          eventStart: `${day}T00:00:00.000Z`,
          eventPrecision: 'date',
        }),
      );
      expect(created.status).toBe(201);
      // The inherited place must not travel with the verse: that is how a
      // shared one would tell someone where its owner was.
      expect(((await created.json()) as { location: unknown }).location).toBe(
        location ?? null,
      );
    };
    await verse('before', '2026-01-17');
    await verse('beach', '2026-01-20');
    await verse('carnival', '2026-02-11');
    await verse('after', '2026-02-12');
    await verse('call home', '2026-02-06', 'Paris');

    const at = async (place: string) =>
      (
        (await (
          await handleTimeline(
            call(
              'GET',
              `/v1/timeline?anchor=2026-12-01T00:00:00Z&direction=past&place=${place}`,
              token,
            ),
          )
        ).json()) as { verses: { xp: string }[] }
      ).verses.map((v) => v.xp);

    expect(await at('recife')).toEqual(['beach']);
    // Its last day counts, the day after is unknown, a typed place wins.
    expect(await at('olinda')).toEqual(['carnival']);
    expect(await at('paris')).toEqual(['call home']);
  });

  it('leaves with the export, comes back once, and goes with the account', async () => {
    const from = await signUp('from@example.com');
    const to = await signUp('to@example.com');
    await add(from.token, 'Paris', '2017-02-01');
    await add(from.token, 'Bogotá', '2016-02-05', '2016-09-12');

    const { stays } = await exportForUser(from.id);
    const document = JSON.parse(JSON.stringify({ stays })) as Record<string, unknown>;

    const first = await importForUser(to.id, document, systemClock);
    expect(first.ok && first.value).toMatchObject({ stays: 2, rejected: [] });
    const again = await importForUser(to.id, document, systemClock);
    expect(again.ok && again.value).toMatchObject({ stays: 0, skipped: 2 });
    expect((await list(to.token)).map((s) => s.place)).toEqual(['Bogotá', 'Paris']);

    const bad = await importForUser(
      to.id,
      { stays: [{ id: uuidv7(), place: 'X', start_day: 'soon' }] },
      systemClock,
    );
    expect(bad.ok && bad.value.rejected).toHaveLength(1);

    expect(await purgeForUser(from.id)).toMatchObject({ stays: 2 });
    expect(await list(from.token)).toEqual([]);
    expect(await list(to.token)).toHaveLength(2);
  });
});
