import { createECDH, randomUUID } from 'node:crypto';
import { loadConfig } from './config';
import { getDatabase, MIGRATED_SCHEMAS, shippedMigrations } from './database';
import { getEmailTransport } from './email';
import { getObjectStorage } from './object-storage';
import { BACKUP_STALE_AFTER_MS, backupFreshness } from './backup-freshness';

/**
 * Dependency checks.
 *
 * Phase 0 exists to prove the deployment path, so each external dependency is
 * reported separately: a red status names the broken wire instead of leaving
 * "the app didn't start". Later phases register their own checks here as the
 * dependencies land — Neon in 0.4, R2 in 0.5.
 */

/**
 * `stale` is a dependency that is wired correctly and producing nothing useful.
 *
 * Its own status rather than `failed`, and the distinction is load-bearing: the
 * deploy smoke test gates promotion on this endpoint reporting ok, so a stale
 * backup marked `failed` would block deploying the very fix for it — the same
 * trap the email check documents. `isHealthy` treats only `failed` as fatal, so
 * this shows up red on the status page without stopping the pipeline.
 *
 * Not `not-configured` either: that means "this was never wired up", which is a
 * legitimate state for a preview. A backup that has not run in four days is not
 * a configuration choice.
 */
export type CheckStatus = 'ok' | 'failed' | 'not-configured' | 'stale';

export interface CheckResult {
  name: string;
  status: CheckStatus;
  detail: string;
  durationMs: number;
}

export interface Check {
  name: string;
  run: () => Promise<{ status: CheckStatus; detail: string }>;
}

const checks: Check[] = [
  {
    name: 'runtime',
    run: async () => ({
      status: 'ok',
      detail: `node ${process.version}, up ${Math.round(process.uptime())}s`,
    }),
  },
  {
    name: 'database',
    run: async () => {
      const db = getDatabase();
      if (!db) return { status: 'not-configured', detail: 'DATABASE_URL is not set' };

      // Asserts the migrations ran, not merely that a connection opened. A
      // reachable but unmigrated database is the failure this is here to catch.
      //
      // Every migrated schema, not just the module ones: the deploy smoke test
      // gates on this check, so anything it does not look at can ship green.
      const rows = await db.$queryRaw<{ schema_name: string }[]>`
        SELECT schema_name
        FROM information_schema.schemata
        WHERE schema_name = ANY(${[...MIGRATED_SCHEMAS]})
      `;

      const found = rows.length;
      const total = MIGRATED_SCHEMAS.length;
      if (found < total) {
        const missing = MIGRATED_SCHEMAS.filter(
          (schema) => !rows.some((row) => row.schema_name === schema),
        );
        return {
          status: 'failed' as const,
          detail: `migration incomplete, missing schemas: ${missing.join(', ')}`,
        };
      }

      // Schemas are not enough, and this is the second time that has bitten.
      // The check was made to track schemas when `platform` was added; every
      // migration since adds *tables* to schemas that already exist, so a
      // database migrated only as far as an older release still reports every
      // schema present. Verified: a database with all seven schemas and none of
      // identity's tables passed this check.
      //
      // So compare what the image ships against what the database says it
      // applied. That answers the question the check is actually for — is this
      // the database this build expects — and it keeps answering it as
      // migrations are added, because the list comes from the directory rather
      // than from a constant someone has to remember to update.
      const shipped = shippedMigrations();
      if (shipped.length === 0) {
        return {
          status: 'failed' as const,
          detail: 'no migrations found on disk, so nothing can be verified',
        };
      }

      // to_regclass returns null rather than raising when the table is absent,
      // which is the difference between "never migrated" — a clear, actionable
      // failure — and a raw 42P01 surfacing as an unhandled error.
      const [bookkeeping] = await db.$queryRaw<{ present: boolean }[]>`
        SELECT to_regclass('public._prisma_migrations') IS NOT NULL AS present
      `;

      if (!bookkeeping?.present) {
        return {
          status: 'failed' as const,
          detail: 'no migration history: this database has never been migrated',
        };
      }

      const applied = await db.$queryRaw<{ migration_name: string }[]>`
        SELECT migration_name FROM public._prisma_migrations
        WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL
      `;

      const appliedNames = new Set(applied.map((row) => row.migration_name));
      const pending = shipped.filter((name) => !appliedNames.has(name));

      if (pending.length > 0) {
        return {
          status: 'failed' as const,
          // Named, not counted: the first pending migration is what someone
          // debugging this at 3am needs, and a count sends them to the logs.
          detail: `${pending.length} migration(s) not applied: ${pending.slice(0, 3).join(', ')}`,
        };
      }

      return {
        status: 'ok' as const,
        detail: `${found}/${total} schemas, ${shipped.length} migrations applied`,
      };
    },
  },
  {
    name: 'object-storage',
    run: async () => {
      const storage = getObjectStorage();
      if (!storage) return { status: 'not-configured', detail: 'R2 is not configured' };

      // A write and a read of two independent objects would both pass against
      // a bucket that silently discards writes. Round-tripping a fresh value
      // and comparing it is what actually proves the wire.
      const nonce = randomUUID();
      await storage.put('_healthcheck/probe', nonce);
      const roundTripped = await storage.get('_healthcheck/probe');

      if (roundTripped !== nonce) {
        return {
          status: 'failed' as const,
          detail: `round-trip mismatch at ${storage.description}`,
        };
      }

      return { status: 'ok' as const, detail: storage.description };
    },
  },
  {
    name: 'email',
    run: async () => {
      const transport = getEmailTransport();

      // Reported, not exercised: a check that actually sent a message would
      // send one on every health poll, and Cloud Run polls.
      //
      // Deliberately 'not-configured' rather than 'failed' when there is no
      // transport in a deployed environment. It *is* broken — registration
      // answers 503 without it — but the deploy smoke test gates promotion on
      // this endpoint, and making it fatal would block deploying the very code
      // that needs the secret set. Visible on the status page is the honest
      // middle: the gap shows up on the phone rather than at registration.
      if (!transport) return { status: 'not-configured', detail: 'no email transport' };

      return { status: 'ok' as const, detail: transport.description };
    },
  },
  {
    name: 'access-tokens',
    run: async () => {
      const config = loadConfig();

      // Reported rather than exercised, like email: signing a throwaway token
      // on every health poll proves nothing the presence of a key does not.
      //
      // Local development generates a per-process key, which is why this says
      // "ephemeral" rather than ok there — tokens issued before a restart stop
      // working after it, and that is worth seeing rather than debugging.
      if (config.JWT_SECRET) return { status: 'ok' as const, detail: 'configured' };

      if (config.APP_ENV === 'local') {
        return { status: 'ok' as const, detail: 'ephemeral development key' };
      }

      return { status: 'not-configured' as const, detail: 'JWT_SECRET is not set' };
    },
  },
  {
    name: 'google-sign-in',
    run: async () => {
      const config = loadConfig();

      // Not-configured is the *expected* state in a preview: Google does not
      // accept wildcard redirect URIs, so a per-pull-request URL cannot be
      // registered in advance. Reported rather than treated as a fault, so the
      // status page says why Google sign-in is missing instead of leaving
      // someone to discover it at the button.
      if (!config.GOOGLE_CLIENT_ID) {
        return {
          status: 'not-configured' as const,
          detail:
            config.APP_ENV === 'preview'
              ? 'previews cannot register a redirect URI with Google'
              : 'GOOGLE_CLIENT_ID is not set',
        };
      }

      return { status: 'ok' as const, detail: 'configured' };
    },
  },
  {
    name: 'backups',
    run: async () => {
      const config = loadConfig();

      /*
       * Six consecutive nightly backups failed and nothing reported it. This is
       * the thing that would have said so on day one.
       *
       * Production only. Backups run against the production database and write
       * to the bucket root; a preview has none by design, and a red check on
       * every preview is noise that teaches people to ignore this row.
       */
      if (config.APP_ENV !== 'production') {
        return {
          status: 'not-configured' as const,
          detail: 'backups run in production only',
        };
      }

      const freshness = await backupFreshness(new Date());
      if (!freshness) {
        return { status: 'not-configured' as const, detail: 'R2 is not configured' };
      }

      const hours = (at: Date) => Math.round((Date.now() - at.getTime()) / 3_600_000);

      if (!freshness.stale) {
        return {
          status: 'ok' as const,
          detail: freshness.newest
            ? `newest ${hours(freshness.newest)}h old`
            : 'a backup newer than the cutoff exists',
        };
      }

      return {
        status: 'stale' as const,
        detail: freshness.newest
          ? `newest backup is ${hours(freshness.newest)}h old, past the ${Math.round(
              BACKUP_STALE_AFTER_MS / 3_600_000,
            )}h limit`
          : 'no backup found at all',
      };
    },
  },
  {
    name: 'place-suggestions',
    run: async () => {
      const config = loadConfig();

      /*
       * Reported, never exercised — and here that is a harder rule than it is
       * for email or access-tokens above.
       *
       * Those are merely pointless to exercise on every poll. This one is
       * *billed*: Places is the single metered dependency in the system
       * (shared/infra/places.ts), and a health endpoint Cloud Run polls would
       * turn a status page into a standing charge. So this reports whether the
       * key is mounted and nothing more.
       *
       * Which is still worth reporting, because without it "suggestions do not
       * appear" has two indistinguishable causes: no key reached the container,
       * or Google is rejecting the key that did. The client cannot tell them
       * apart by design — it swallows every failure so a location field never
       * puts an error in front of someone mid-sentence — so the answer has to
       * come from somewhere, and guessing cost a day the last time a swallowed
       * failure had no check behind it.
       */
      if (!config.GOOGLE_PLACES_API_KEY) {
        return {
          status: 'not-configured' as const,
          detail: 'GOOGLE_PLACES_API_KEY is not set; the location field stays plain text',
        };
      }

      return {
        status: 'ok' as const,
        detail: 'key present (not called — Places is metered)',
      };
    },
  },
  {
    name: 'booking-reader',
    // Reported, never exercised: billed, for the reason above.
    run: async () =>
      loadConfig().ANTHROPIC_API_KEY
        ? {
            status: 'ok' as const,
            detail: 'key present (not called — readings are metered)',
          }
        : {
            status: 'not-configured' as const,
            detail: 'ANTHROPIC_API_KEY is not set; screenshots are not read',
          },
  },
  {
    name: 'web-push',
    run: async () => {
      const config = loadConfig();

      const publicKey = config.VAPID_PUBLIC_KEY?.trim();
      const privateKey = config.VAPID_PRIVATE_KEY?.trim();
      const subject = config.VAPID_SUBJECT?.trim();

      if (!publicKey && !privateKey && !subject) {
        return {
          status: 'not-configured' as const,
          detail: 'no VAPID keypair; reminders go by email',
        };
      }

      /*
       * Partial configuration is `failed`, not `not-configured`.
       *
       * The application treats two-of-three as no push at all and quietly
       * sends the email instead (notifications/infrastructure/push-delivery.ts),
       * which is the right runtime behaviour and an awful thing to debug:
       * someone sets the secrets, turns notifications on, and gets an email —
       * with nothing anywhere saying why. Naming the missing one here is the
       * difference between a minute and an afternoon.
       *
       * `stale`, not `failed`, for the reason the backup check gives above:
       * the deploy smoke test gates promotion on this endpoint, and a broken
       * VAPID configuration is fixed by re-running ./infra/set-secrets.sh, not
       * by a deploy. Marking it fatal would wedge the pipeline for every
       * unrelated change until someone noticed. Red on the status page,
       * without a veto over shipping.
       */
      const missing = [
        publicKey ? null : 'VAPID_PUBLIC_KEY',
        privateKey ? null : 'VAPID_PRIVATE_KEY',
        subject ? null : 'VAPID_SUBJECT',
      ].filter((name): name is string => name !== null);

      if (missing.length > 0 || !publicKey || !privateKey) {
        return {
          status: 'stale' as const,
          detail: `partly configured; missing ${missing.join(', ')}`,
        };
      }

      /*
       * And then the mismatch, which is the failure this check exists for.
       *
       * The two halves are separate secrets, so they can be rotated apart.
       * When they are, every push is signed by a key the browser's
       * subscription does not name, the push service answers 403, and the
       * error names nothing — it looks exactly like a bug in the encryption.
       * Deriving the public point from the private scalar and comparing is
       * local, free, and turns that into one red line here.
       */
      try {
        const ecdh = createECDH('prime256v1');
        ecdh.setPrivateKey(Buffer.from(privateKey, 'base64url'));
        if (!ecdh.getPublicKey().equals(Buffer.from(publicKey, 'base64url'))) {
          return {
            status: 'stale' as const,
            detail: 'the VAPID public key does not belong to the private key',
          };
        }
      } catch {
        return {
          status: 'stale' as const,
          detail: 'VAPID_PRIVATE_KEY is not a P-256 scalar',
        };
      }

      return {
        status: 'ok' as const,
        detail: `keypair present, contact ${subject}`,
      };
    },
  },
  {
    name: 'deferred-jobs',
    run: async () => {
      const config = loadConfig();

      /*
       * This check exists because of a real, day-long outage that nothing
       * reported.
       *
       * The Cloud Tasks API was never enabled on the project, so every
       * `enqueueThumbnailJob` threw and `confirmUpload` swallowed it by design
       * — an upload whose bytes landed should not fail because a convenience
       * behind it did. The consequence was that every photo uploaded showed a
       * blank tile forever, while this endpoint reported six checks, all ok.
       *
       * Reported rather than exercised, like email and access-tokens above:
       * enqueueing a real job on every health poll would be a job to run.
       * What is checked is the thing that was actually missing — the
       * configuration `getDeferredJobs` requires before it will build a queue
       * at all.
       */
      const missing = (
        [
          ['GCP_PROJECT_ID', config.GCP_PROJECT_ID],
          ['GCP_REGION', config.GCP_REGION],
          ['APP_BASE_URL', config.APP_BASE_URL],
          ['INTERNAL_TASKS_SECRET', config.INTERNAL_TASKS_SECRET],
        ] as const
      )
        .filter(([, value]) => !value)
        .map(([name]) => name);

      // Locally there is no Cloud Tasks and none is wanted: the in-process
      // queue runs the job body directly (architecture.md §7.1), which is a
      // working thumbnail pipeline, not a missing one.
      if (config.APP_ENV === 'local') {
        return { status: 'ok' as const, detail: 'in-process queue' };
      }

      if (missing.length > 0) {
        return {
          status: 'not-configured' as const,
          detail: `thumbnails will not generate; unset: ${missing.join(', ')}`,
        };
      }

      return {
        status: 'ok' as const,
        detail: `cloud tasks, ${config.CLOUD_TASKS_QUEUE}`,
      };
    },
  },
];

export async function runChecks(): Promise<CheckResult[]> {
  return Promise.all(
    checks.map(async (check) => {
      const started = performance.now();
      try {
        const { status, detail } = await check.run();
        return {
          name: check.name,
          status,
          detail,
          durationMs: Math.round(performance.now() - started),
        };
      } catch (error) {
        return {
          name: check.name,
          status: 'failed' as const,
          detail: error instanceof Error ? error.message : String(error),
          durationMs: Math.round(performance.now() - started),
        };
      }
    }),
  );
}

/**
 * A check that is not configured is not a failure — a preview environment
 * legitimately runs ahead of the dependency it will later use.
 */
export function isHealthy(results: CheckResult[]): boolean {
  return results.every((result) => result.status !== 'failed');
}
