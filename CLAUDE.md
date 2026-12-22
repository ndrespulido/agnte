# Agnte — project context for Claude Code

Drop this at the repo root as `CLAUDE.md`. Claude Code reads it automatically
at the start of every session, so the context below carries across
conversations without re-explaining.

---

## What this is

**Agnte** — a personal life-timeline app. The pitch:

> *"A timeline for your life — write to it like a journal, query it like a
> database."*

The user logs fragments of lived experience as **Verses**, placed on a timeline
centred on today and scrollable into both past and future. Verses carry media,
free-form properties, tags, ratings, and a free-text note called **xp**.

Origin: the habit of messaging important things to yourself on WhatsApp
(tickets, links, films to watch) and then losing the history — plus a school
stairwell mural of world history, divided by continent, with prehistory
compressed relative to recent time.

---

## Status

**v1 exists and works** (Next.js monolith, Prisma, Postgres, Google sign-in,
deployed nowhere yet). It is being **rebuilt as v2** with a different
architecture. Read `docs/architecture.md` for the full
decision record — it contains the reasoning behind everything below and a list
of open decisions.

v1 is a reference implementation, not a starting point to preserve. Reuse ideas
and domain logic; don't feel bound to its structure.

---

## Core domain concepts

**Verse** — the atomic unit. Fields: `createdAt`, `updatedAt`, optional
`eventStart`/`eventEnd` (a moment or a range, freely in the past or future),
`deepTimeYears` (for prehistoric/historical entries outside calendar range —
see below), optional `location`, `rating` 0–10, `xp` free text, dynamic
`properties` (schema-free key/value), media attachments, and any number of tags —
including none, in which case it is private. What it cannot be is blank.

A Verse can be **minimal**: a photo, or a place, or a line of text, with nothing else. This
is a deliberate design rule, not an edge case.

**Tag** — the single grouping primitive, written with a leading dot:
`.barcelona-trip`, `.restaurant`, `.expenses`. A Verse belongs to many tags
simultaneously — think "tables this row is stored in," not "folder it sits in."
Each tag is also a filterable sub-timeline with its own dashboard.

**There is no separate Timeline entity.** A timeline is a filtered view over
tags. This was explicitly considered and rejected — see the architecture doc.

**Verticals** — five tags with suggested (never required) property sets:
`.flight`, `.hotel`, `.restaurant`, `.concert`, `.movie`. Tagging a Verse with
one pre-fills a form; every field stays optional.

**`.option` / `.decision`** — ordinary tags, not a special lifecycle. An
options-stage Verse (screenshots of candidate flights) and the eventual booking
are two independent Verses connected only by the descriptive tags they share.

**Deep time** — for events outside calendar range. Both JS `Date` and Postgres
`timestamptz` cap out around ±270,000 years, which doesn't reach "66 million
years ago." So `deepTimeYears` is a plain float (negative = years before
present) used *instead of* `eventStart`/`eventEnd`, mutually exclusive with
them. There is a shared, global catalogue of historical/prehistoric events (Big
Bang → moon landing) that every user sees for context once their own past
scroll runs out, merged with any personal deep-time Verses.

**Visibility** — `private | shared | public` on **both** Verse and Tag.
Resolution: an explicit Verse-level setting wins; otherwise the Verse inherits
the **most restrictive** visibility among its tags; default `private`.
**Fail closed — never resolve to the most permissive.** This app holds medical
notes and financial screenshots; a single mis-tag must not leak. Implement this
in exactly one place in the domain layer, and test it thoroughly.

**Erasure of contributed Verses** — if a user contributed Verses to someone
else's shared tag, account deletion **anonymizes** them (content kept,
attribution stripped, including media EXIF and event log) rather than deleting
them. One person must not be able to destroy another's trip record.

**No application-level media encryption** — decided. It would break server-side
thumbnailing; R2's at-rest encryption plus signed URLs is the security model.

**Shortcuts** — `Tag.shortcut`, unique per user. `.m` expands to `.movies`.
Verticals default to their first letter; collisions leave the second tag
without a default rather than reassigning.

---

## Architecture

**Locked:** Node/TypeScript · GCP · **modular monolith** (not microservices).

Full reasoning in `docs/architecture.md`. Summary:

- **One deployable**, internally split into modules with hard boundaries:
  `identity`, `verse`, `media`, `insights`, `notifications`, `privacy`.
- Each module: `domain/` (no framework or ORM imports) · `application/` ·
  `infrastructure/` · `api/` · `index.ts` (the only importable surface).
- **Boundaries are enforced, not just agreed**: ESLint `no-restricted-imports`
  blocks deep imports between modules, and each module gets its own Postgres
  schema with a DB role granted only on that schema. No cross-schema joins or
  foreign keys. This is what makes a later split into services mechanical.
- **In-process event bus** with the same interface a real broker would have
  (publish/subscribe, idempotency keys, retry, dead-letter). Handlers are
  idempotent from day one so swapping to Pub/Sub is an adapter change.
- **Deferred work** goes through Cloud Tasks (async jobs) and Cloud Scheduler
  (cron), both calling back into `/internal/*` routes — Cloud Run kills
  containers after the response, so nothing may be fire-and-forget.
- **Auth**: JWT access (~15 min) + revocable refresh tokens. Not cookie
  sessions — a native app is a planned client. Argon2id for passwords.
- **IDs are client-generated UUIDv7** (offline-created rows get their final ID
  immediately; also time-sortable for cursor pagination).
- **Every mutable row has `version` + `updatedAt`** for optimistic concurrency;
  stale writes get `409` with server state.

### Platform
Cloud Run · Neon Postgres (branch per PR) · Cloudflare R2 (no egress fees) ·
Cloudflare CDN/WAF · Cloud Tasks · Cloud Scheduler · Resend (email) ·
GitHub Actions.

### Cost discipline — non-negotiable
No cloud has a true hard spending cap; budgets are only notifications. So:
`--max-instances=3` on Cloud Run, **never create a NAT Gateway or load
balancer**, an Artifact Registry cleanup policy, Cloudflare in front, and a
Budget → Pub/Sub → Cloud Function kill switch that disables project billing.
Target: €0 idle. **Ceiling: €100/month** across everything that bills — raised
from €5 on 2026-11-22, after the free database plan ran out of compute hours
and took sign-in down (see `docs/operations.md`, "When the database says it
exceeded its quota"). Alerts at €10 / €25 / €50 / €100; the kill switch acts at
100% of the Google Cloud budget. That budget counts Google Cloud only, so every
other paid service (Neon, Cloudflare, Resend, the metered APIs) needs its own
spending limit set in its own console. The structural rules above — instance
cap, no NAT, no load balancer — do not relax with the budget.

### Patterns to hold to
Clean code is an explicit goal of this project — favour the instructive choice
and explain the pattern when introducing it.

- Hexagonal: domain imports no framework, no ORM.
- One aggregate per transaction.
- Idempotency keys on every write endpoint (24h retention).
- Correlation IDs through requests, logs and events.
- No shared domain-model library between modules — shared *infrastructure* is
  fine, shared *domain types* re-couple them.

## UI direction

Sober, minimalist, iOS-glass, with the feel of a 1990s paper agenda.

- **Sticky date header**: translucent bar pinned to the top showing the date of
  wherever you're scrolled to, updating live as you scroll — a paper planner's
  tab. Use `IntersectionObserver` against date sections.
- **Glass**: `backdrop-filter: blur(20px)` over a translucent base. Watch
  contrast — glass fails WCAG easily; text must stay 4.5:1 against whatever
  scrolls beneath.
- **Palette**: paper-warm neutrals, not pure white. Bone base (`#FAF9F6`), ink
  not black (`#1C1C1E`), one restrained accent. Hairline (0.5px) rules rather
  than boxes.
- **Type**: humanist sans for body; the date display carries the character —
  condensed grotesque or typewriter, set larger than feels comfortable.
  Tabular figures so dates don't shift while scrolling.
- **Add button**: bottom-right, thumb-reachable, "metallic paper" — soft
  vertical silver-to-pewter gradient, 1px lighter top edge and darker bottom
  edge, very soft shadow. No gloss, no bevel.
- **Motion**: 150–200ms, ease-out, honour `prefers-reduced-motion`.
- **Dark mode from the start.**
- **Design tokens as data** in a shared file, so a future React Native client
  can consume the same values.

---

## Constraints that shape everything

- **Local dev AND pipeline both matter.** The user iterates locally (WSL2 on a
  Snapdragon/ARM64 Surface, native Postgres, **no Docker available**) and
  verifies on deployed preview URLs from a phone. `npm run dev` must work with
  no GCP account, no Cloudflare account and no containers — see
  `docs/architecture.md` §7.1 for the local adapter set (filesystem storage,
  in-process job queue, console email transport). Every PR still produces a
  preview URL, and automated tests remain load-bearing.
- **Cost must stay near zero.** Scale-to-zero services, `max-instances` caps on
  everything, no NAT gateway, no always-on load balancer. Cloudflare R2 for
  object storage specifically because it has no egress fees.
- **Mobile-first, and a native app is planned.** Business logic stays
  server-side; the web frontend is a client, not the application. Version the
  API (`/v1/...`) from the start. Design tokens live in a shared data file so a
  React Native client can consume the same values.
- **EU/GDPR applies.** Right to erasure and data portability are designed in,
  not bolted on. Erasure is an event each module reacts to by purging its own
  data — one of the concrete payoffs of the module boundaries.

---

## Working agreements

- **Verify before claiming.** Run typecheck, lint, and tests; don't report
  something works because it looks right. The user cannot easily check locally,
  so an unverified claim costs them a full deploy cycle to discover.
- **Flag gaps out loud.** If something is stubbed, partially implemented, or
  deliberately simplified, say so plainly rather than letting it read as
  finished. Past sessions caught real bugs this way (a regex anchored wrongly,
  TypeScript annotations in a `.mjs` file, a `.gitignore` that would have
  excluded Prisma migrations from the repo).
- **Push back on scope.** The v1 build repeatedly expanded mid-phase. If a
  request implies more than it appears to, say so before building.
- **Fixer, not explainer.** The user is on a tight usage budget. Default to
  doing the work and reporting the result in a line or two, not walking
  through the reasoning. Skip narrating what you're about to check; just check
  it. Save longer explanations for when something is genuinely ambiguous or
  the user asks "why".
- **Commit size follows the change, not a rule of thumb.** One logical change
  per commit still holds, but don't split a single coherent fix into several
  commits just to keep each one small — that costs the user a review pass and
  a CI run per commit. Bundle related mechanical changes together.

---

## Open decisions

Settled: language (Node/TS), cloud (GCP), architecture (modular monolith),
erasure behaviour (anonymize), media encryption (none), local dev (kept alive).

Still open — neither blocks Phase 0:

1. **`contribute` sharing permission** — can a collaborator add Verses to a
   shared tag in v2, or is sharing read-only first?
2. **Shortcut scope** — global per user (recommended) or per-tag context?

## Wanted next

Asked for after the current build, captured in `docs/architecture.md` §11 with
what each one collides with. Not scheduled, not designed:

1. Key/value extraction from images (dates, reservation number, seat).
   **Built** for flights and hotels: architecture §13.
2. Cropping images.
3. Periods of time whose contents inherit the period's tags.
4. A default location for a period — "I lived in Lisbon from March". **Built:**
   `verse.stay`, architecture §13.
5. Tag visualisation, on the dashboard and the timeline.

Two of these need a decision before any code: a second **metered** dependency
(§3.1 allows exactly one today, and says why), and what an **inherited tag does
to visibility** — which resolves to the most restrictive and must fail closed.

## v3 — the chat redesign

Planned, not built. `docs/architecture.md` §12 is the record: what changes, the
decisions already made, what each change collides with, and the order of work.
Read it before touching the timeline, the composer, media kinds, publishing or
the native apps.

Decided: one timeline ordered by **event date** (the typed text is stored on
the verse and shown beside its card where the verse lives); ratings stay 0–10;
voice notes are transcribed; still one person's app first, so metered features
get hard daily caps rather than billing; one UI codebase is preferred and is
decided by a spike on the hardest screen.

Two rules from §12 that are easy to break by accident:

- **An inferred tag must never widen visibility.** Machine-added tags are
  excluded from visibility resolution in the permissive direction.
- **Typed text is parsed deterministically, client-side.** No model reads the
  composer; models are only for images and audio, behind caps, as proposals
  the person confirms.

## Blocked on you

**The v1 converter (Phase 9) cannot be written without v1's schema.** It needs
either v1's `prisma/schema.prisma` or a `pg_dump` of the v1 database, pasted or
attached in a session. Nothing else unblocks it: the converter's whole job is
mapping v1's column names and shapes onto `agnte.export.v1`, and guessing at
them produces a script that runs cleanly and silently drops or mangles fields.

Everything on this side is already built and tested — `POST /v1/privacy/import`
reads `agnte.export.v1`, refuses bad rows with reasons rather than dropping
them, and runs every row through the domain's constructors (§8.5). The missing
piece is only the mapping.

A schema is enough to write it. A dump is better, because it also settles what
the data *actually* looks like as opposed to what the schema permits — how many
rows have a null where the column allows one, which free-text fields are empty
in practice, whether tags were ever used the way v2 assumes. If you send a dump,
say so plainly: it holds real content, and it should not be committed to this
repo.

**Do not build the converter against a guessed schema**, and do not ask again
in the same session once it has been asked — say what is blocked and move on.

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
