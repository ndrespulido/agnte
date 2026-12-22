'use client';

import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import {
  fetchDeepTime,
  fetchTimeline,
  fetchVerse,
  type DeepTimeEventView,
  type VerseView,
} from './api';
import { clearTokens, NotSignedIn } from './session';
import {
  dayOf,
  deepTimeLabel,
  headerLabel,
  placementOf,
  sectionKey,
  stayOn,
  timeLabel,
  timelinePosition,
} from '@agnte/core';
import { isImage, OtherMedia } from './Attachments';
import { Lightbox } from './Lightbox';
import { Linked } from './Linked';
import { withPending, type TimelineVerse } from './pending';
import { emptyMessage, showsCatalogue } from './timeline-filter';
import { useStrings } from './locale';
import { useStays } from './stay-store';
import type { Strings } from '@agnte/core';
import {
  discard,
  outboxSnapshot,
  retryNow,
  serverOutboxSnapshot,
  subscribeToOutbox,
} from './sync';

/**
 * The timeline, read like a chat (§12): the past above, today at the bottom
 * of the screen just over the composer, the future below it.
 *
 * Time runs downward the way a conversation does — what you just wrote lands
 * at your thumb, and scrolling up goes back. It used to run the other way
 * (future on top); the flip is in the rendering only, the pages and their
 * order from the API are unchanged.
 *
 * The future half used to be deliberately absent: the API had it, but a column
 * that grows from both ends needs a scroll anchor to stay put while rows are
 * prepended, and until dates could be *chosen* there was nothing to look
 * forward to. Both halves of that changed — the add sheet takes an
 * `eventStart` now, so a verse can be written into the future and has to be
 * readable there.
 *
 * The anchoring is the whole difficulty. Prepending above the viewport pushes
 * everything down under the reader's thumb. `overflow-anchor: auto` is the
 * browser's own fix and Chrome and Firefox implement it — Safari does not, and
 * this app is iOS-first, so it is done by hand: measure the scroll height
 * before the rows go in, restore the difference after, in a layout effect so
 * it lands before paint rather than as a visible jump.
 */

interface Section {
  key: string;
  label: string;
  /** The calendar day, or null off the calendar. */
  day: string | null;
  verses: TimelineVerse[];
}

/** How many rows each direction loads at a time. */
const PAGE = 10;

/**
 * Why the timeline could not load, in words a person can use.
 *
 * A thrown `fetch` is "Failed to fetch", which is the browser talking to a
 * developer. Offline is the expected state in this app rather than an
 * exceptional one (§8.1), so it gets a sentence that says what is true and what
 * happens next — and specifically that nothing they write is being lost.
 */
type Failure =
  { kind: 'offline' } | { kind: 'said'; message: string } | { kind: 'unknown' };

function reasonFor(cause: unknown): Failure {
  if (cause instanceof TypeError) return { kind: 'offline' };
  return cause instanceof Error
    ? { kind: 'said', message: cause.message }
    : { kind: 'unknown' };
}

/**
 * The failure in words, chosen where the language is known.
 *
 * Classifying in the `catch` and phrasing at render is not ceremony: the
 * catches live inside effects and callbacks, and reading a string from the
 * table there would make the current language a dependency of the fetch —
 * change the language and the timeline refetches itself for no reason.
 *
 * The server's own message is passed through untranslated, which is the same
 * gap `failureMessage` documents: the API answers in English.
 */
function failureText(failure: Failure, s: Strings): string {
  if (failure.kind === 'offline') return s.timeline.offline;
  return failure.kind === 'said' ? failure.message : s.timeline.couldNotLoad;
}

export function Timeline({
  onDateChange,
  anchor,
  onOpen,
  tagIds = [],
  tagLabels = [],
  text = '',
  place = '',
  from = '',
  to = '',
  onFilterTag,
}: {
  /** Reports the date of whatever is under the sticky header. */
  onDateChange: (label: string) => void;
  /** A row was tapped: the shell opens the detail view over the timeline. */
  /** `field` is what was tapped on the row, so the editor can open on it. */
  onOpen: (verseId: string, field?: string) => void;
  /**
   * Narrow the timeline to these tags. Empty is the whole timeline.
   *
   * Owned by the shell rather than here, for the same reason `anchor` is: the
   * chips that show and clear the filter live above this component, and two
   * copies of the same set would drift.
   */
  tagIds?: readonly string[];
  /** What those tags are called, for the empty state. */
  tagLabels?: readonly string[];
  /** Free text, narrowing the same timeline (§8.2). Blank is no filter. */
  text?: string;
  /** Narrow to a place, and to a range of days (`YYYY-MM-DD`, both included). */
  place?: string;
  from?: string;
  to?: string;
  /** A tag on a row was tapped. */
  onFilterTag?: (tagId: string) => void;
  /**
   * The point the timeline runs back from. Owned by the shell rather than
   * computed here: a `new Date()` recomputed on render would move mid-scroll
   * and quietly change which page comes back next, and the shell needs to
   * replace it after a write anyway.
   */
  anchor: Date;
}) {
  /**
   * The two halves are held apart and joined only for rendering.
   *
   * Keeping one merged array instead would mean every future page having to
   * find where "today" is in order to insert above it, and getting that wrong
   * silently mis-orders the column. Two lists, each only ever appended to, and
   * the future one reversed at the join: the API returns future ascending
   * (nearest first) and the column runs descending, so the reversal is the one
   * place that fact lives.
   */
  /**
   * A stable identity for the filter, so effects can depend on it.
   *
   * `tagIds` is a fresh array on every render of the shell, so depending on it
   * directly re-runs the first-page fetch forever. The joined string changes
   * only when the filter actually does.
   */
  const filterKey = tagIds.join(',');

  /**
   * The same filter, as a reference that only changes when the filter does.
   *
   * The shell passes a fresh array on every render, so depending on `tagIds`
   * directly re-runs every fetch on every render — a refetch loop rather than
   * a filter. Rebuilding it from the joined key gives the effects below a
   * dependency that is both stable and honest, rather than a suppressed lint
   * rule hiding a real one.
   */
  const tags = useMemo(() => (filterKey === '' ? [] : filterKey.split(',')), [filterKey]);

  /**
   * The text filter, a beat behind what is being typed.
   *
   * The field lives in the shell so it keeps focus across refetches; the
   * debounce lives here, next to the fetching it protects. Without it every
   * keystroke is a timeline query, and the rate limiter would answer before
   * the word was finished.
   */
  const [settledText, setSettledText] = useState(text);
  useEffect(() => {
    const timer = setTimeout(() => setSettledText(text), 250);
    return () => clearTimeout(timer);
  }, [text]);
  // The place is typed text too, so it settles the same way. The dates are
  // picked, not typed, and need no wait.
  const [settledPlace, setSettledPlace] = useState(place);
  useEffect(() => {
    const timer = setTimeout(() => setSettledPlace(place), 250);
    return () => clearTimeout(timer);
  }, [place]);
  const narrowed = settledPlace.trim() !== '' || from !== '' || to !== '';

  /**
   * Whether the shared catalogue belongs on screen at all right now.
   *
   * Derived rather than cleared on filter change, and that distinction is the
   * bug this fixes: guarding only the *loader* left whatever had already been
   * fetched sitting under the filter, so narrowing to `.flight` still showed
   * the moon landing. A render-time gate cannot be got wrong that way, and it
   * also means clearing the filter brings the catalogue straight back rather
   * than refetching it.
   */
  const withCatalogue = showsCatalogue(tags, settledText, narrowed);

  const [past, setPast] = useState<VerseView[]>([]);
  const [future, setFuture] = useState<VerseView[]>([]);
  const [pastCursor, setPastCursor] = useState<string | null>(null);
  const [futureCursor, setFutureCursor] = useState<string | null>(null);
  const [pastDone, setPastDone] = useState(false);
  const [futureDone, setFutureDone] = useState(false);
  const [loading, setLoading] = useState(true);
  const s = useStrings();
  const [error, setError] = useState<Failure | null>(null);

  /**
   * The first page of each direction, together.
   *
   * The fetch is started in the effect but every state update happens in the
   * callback, not synchronously in the effect body — a synchronous setState
   * there cascades an extra render before the browser has painted anything.
   * `loading` already starts true, so there is nothing to set on the way in.
   *
   * `cancelled` guards the late arrival: adding two verses quickly starts two
   * first-page fetches, and the slower one must not overwrite the newer answer.
   */
  useEffect(() => {
    let cancelled = false;

    Promise.all([
      fetchTimeline({
        anchor,
        direction: 'past',
        cursor: null,
        limit: PAGE,
        tagIds: tags,
        text: settledText,
        place: settledPlace,
        from,
        to,
      }),
      fetchTimeline({
        anchor,
        direction: 'future',
        cursor: null,
        limit: PAGE,
        tagIds: tags,
        text: settledText,
        place: settledPlace,
        from,
        to,
      }),
    ])
      .then(([back, forward]) => {
        if (cancelled) return;
        setPast(back.verses);
        setPastCursor(back.nextCursor);
        setPastDone(back.nextCursor === null);
        setFuture(forward.verses);
        setFutureCursor(forward.nextCursor);
        setFutureDone(forward.nextCursor === null);
        setError(null);
      })
      .catch((cause: unknown) => {
        if (cancelled) return;
        if (cause instanceof NotSignedIn) {
          clearTokens();
          return;
        }
        setError(reasonFor(cause));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
    // `key` and not the array itself: a new `[]` every render would re-run this
    // on every render, which is a refetch loop rather than a filter.
  }, [anchor, tags, settledText, settledPlace, from, to]);

  /**
   * Where the today mark was on screen before older rows went in above it.
   *
   * Set immediately before a page of older rows is added and consumed by the layout
   * effect below. A ref rather than state on purpose: it must be readable in
   * the same commit that renders the new rows, and a state update would
   * schedule another render after the jump had already been painted.
   */
  const anchorHeight = useRef<number | null>(null);

  /**
   * The today mark: what the opening scroll lands on, and the fixed point the
   * anchoring measures against.
   *
   * Everything prepended goes in above it and everything appended below, so
   * how far it moved on screen is exactly how far the reader was pushed. The
   * document's height was the first thing measured here and it was wrong by
   * the height of the "Loading…" line, which comes and goes at the bottom
   * between the two measurements — 44px a page, found by sampling frames.
   */
  const todayRef = useRef<HTMLDivElement | null>(null);
  const holdPosition = useCallback(() => {
    anchorHeight.current = todayRef.current?.getBoundingClientRect().top ?? null;
  }, []);

  /**
   * Put the scroll position back where it was before rows appeared above it.
   *
   * `useLayoutEffect`, not `useEffect`: this has to run after the DOM has the
   * new rows but before the browser paints, which is exactly the gap a layout
   * effect fills. In a plain effect the reader sees the content jump and then
   * jump back.
   */
  useLayoutEffect(() => {
    const before = anchorHeight.current;
    if (before === null) return;

    anchorHeight.current = null;
    const after = todayRef.current?.getBoundingClientRect().top;
    if (after !== undefined) window.scrollBy(0, after - before);
  });

  /**
   * The shared catalogue, which the past runs into once a person's own past
   * runs out.
   *
   * Held separately from `past` rather than appended to it, because these are
   * not verses: they have no id to open, no tags, no owner, and the same
   * thirty-two entries for everybody. Flattening them into the same array
   * would mean every place that touches a row having to ask which kind it is.
   */
  const [catalogue, setCatalogue] = useState<DeepTimeEventView[]>([]);
  const [catalogueCursor, setCatalogueCursor] = useState<string | null>(null);
  const [catalogueDone, setCatalogueDone] = useState(false);

  /**
   * Where the catalogue was entered, frozen at the first page.
   *
   * The cursor carries the position from then on, so recomputing this per page
   * would be a second, competing pagination — which is exactly what it was at
   * first, and the browser showed it immediately as React complaining about
   * duplicate keys while the same entries arrived over and over.
   */
  const catalogueFrom = useRef<number | null>(null);

  /**
   * Captured at the moment a person's own past runs out, which is both the
   * semantically right instant and the only one where `past` is final.
   *
   * Doing this inside the loader instead would mean listing `past` in its
   * dependencies, rebuilding the callback on every page and resubscribing the
   * sentinel's observer mid-scroll — half of how the duplicate loads happened.
   */
  useEffect(() => {
    if (pastDone && catalogueFrom.current === null) {
      catalogueFrom.current = oldestVerseYears(past.at(-1)) ?? 0;
    }
  }, [pastDone, past]);

  /**
   * Guards against a second load starting before the first has finished.
   *
   * `loading` cannot do this job: `setLoading(true)` does not take effect
   * until the next render, and the sentinel's observer can fire twice inside
   * one frame while a fast scroll passes it. A ref changes now.
   */
  const inFlight = useRef(false);

  const loadCatalogue = useCallback(async () => {
    // Never under a filter — the catalogue is nobody's data and carries none of
    // anyone's tags (timeline-filter.ts).
    if (!withCatalogue || catalogueDone || inFlight.current) return;

    inFlight.current = true;
    setLoading(true);
    try {
      const page = await fetchDeepTime({
        before: catalogueFrom.current ?? 0,
        cursor: catalogueCursor,
        limit: PAGE,
      });
      // The catalogue sits above a person's own past, so it is a prepend too.
      // Unconditionally: an empty last page still draws the "end of the
      // past" line above everything, and that moves the reader too.
      holdPosition();
      setCatalogue((current) => [...current, ...page.events]);
      setCatalogueCursor(page.nextCursor);
      setCatalogueDone(page.nextCursor === null);
    } catch (cause) {
      if (cause instanceof NotSignedIn) clearTokens();
      else setError(reasonFor(cause));
    } finally {
      inFlight.current = false;
      setLoading(false);
    }
  }, [catalogueCursor, catalogueDone, withCatalogue, holdPosition]);

  const loadPast = useCallback(async () => {
    // Past first, then history. The catalogue is what comes after a life, not
    // instead of one — and under a filter there is no "after", because the
    // catalogue is not part of what was filtered.
    if (pastCursor === null) return withCatalogue ? loadCatalogue() : undefined;

    setLoading(true);
    try {
      const page = await fetchTimeline({
        anchor,
        direction: 'past',
        cursor: pastCursor,
        limit: PAGE,
        tagIds: tags,
        text: settledText,
        place: settledPlace,
        from,
        to,
      });
      // Older rows go in *above* what is being read, so the scroll position
      // has to be put back. Measured here rather than in the layout effect:
      // by the time that runs the rows are in the document and the old height
      // is gone.
      holdPosition();
      setPast((current) => [...current, ...page.verses]);
      setPastCursor(page.nextCursor);
      setPastDone(page.nextCursor === null);
    } catch (cause) {
      if (cause instanceof NotSignedIn) clearTokens();
      else setError(reasonFor(cause));
    } finally {
      setLoading(false);
    }
  }, [
    anchor,
    pastCursor,
    loadCatalogue,
    tags,
    withCatalogue,
    settledText,
    settledPlace,
    from,
    to,
    holdPosition,
  ]);

  const loadFuture = useCallback(async () => {
    if (futureCursor === null) return;

    setLoading(true);
    try {
      const page = await fetchTimeline({
        anchor,
        direction: 'future',
        cursor: futureCursor,
        limit: PAGE,
        tagIds: tags,
        text: settledText,
        place: settledPlace,
        from,
        to,
      });

      // Appended below the fold — nothing moves, so no anchoring needed.
      setFuture((current) => [...current, ...page.verses]);
      setFutureCursor(page.nextCursor);
      setFutureDone(page.nextCursor === null);
    } catch (cause) {
      if (cause instanceof NotSignedIn) clearTokens();
      else setError(reasonFor(cause));
    } finally {
      setLoading(false);
    }
  }, [anchor, futureCursor, tags, settledText, settledPlace, from, to]);

  /**
   * The column, top to bottom: farthest future first, then today, then back
   * into the past.
   */
  /**
   * What the outbox is still holding (§8.1).
   *
   * Read through `useSyncExternalStore` for the same reason the session is:
   * the queue changes outside React — a drain completing, a retry timer
   * firing — and an effect that polled it would show a verse as unsent for a
   * frame after it had landed.
   */
  const queued = useSyncExternalStore(
    subscribeToOutbox,
    outboxSnapshot,
    serverOutboxSnapshot,
  );

  /**
   * Reconcile the loaded list with writes that have just reached the server.
   *
   * While a write waits in the queue, `withPending` draws it over the list: a
   * new verse is added, an edit replaces its row, a delete hides it. When the
   * write goes through, the queue entry disappears and the overlay with it —
   * leaving whatever the list was fetched with. That is the old copy for an
   * edit, nothing at all for a new verse (which then simply vanished until a
   * reload), and the deleted verse again for a delete.
   *
   * So when an entry leaves the queue *without being blocked*, the list is
   * brought up to date by hand: a delete is dropped, and a create or edit is
   * fetched and put in its place. A blocked entry that leaves was discarded:
   * nothing happened, and the list is already right.
   *
   * Deliberately not a refetch of the whole timeline. That is what raced the
   * write in the first place — it can be answered before the server has the
   * change — and it would also throw away the reader's position.
   */
  const writes = useRef(new Map<string, { kind: string; state: string }>());
  const view = useRef({ pastDone, futureDone, filtered: false, anchor });
  useEffect(() => {
    view.current = {
      pastDone,
      futureDone,
      // A filtered view is not the whole timeline, and a verse that has just
      // been written may not belong in it; the reload a filter change does
      // already decides that.
      filtered: tags.length > 0 || settledText.trim() !== '' || narrowed,
      anchor,
    };
  });
  useEffect(() => {
    const now = new Map<string, { kind: string; state: string }>();
    for (const entry of queued) {
      const op = entry.op;
      if (
        op.kind === 'create-verse' ||
        op.kind === 'update-verse' ||
        op.kind === 'delete-verse'
      ) {
        now.set(op.verseId, { kind: op.kind, state: entry.state });
      }
    }
    const left = [...writes.current].filter(
      ([id, w]) => !now.has(id) && w.state !== 'blocked',
    );
    writes.current = now;

    for (const [id, write] of left) {
      if (write.kind === 'delete-verse') {
        setPast((current) => current.filter((verse) => verse.id !== id));
        setFuture((current) => current.filter((verse) => verse.id !== id));
        continue;
      }
      void fetchVerse(id)
        .then((fresh) => {
          const {
            pastDone: pDone,
            futureDone: fDone,
            filtered,
            anchor: at,
          } = view.current;
          const position = timelinePosition(fresh);
          const side =
            position <=
            timelinePosition({
              eventStart: at.toISOString(),
              eventPrecision: 'minute',
              deepTimeYears: null,
              createdAt: at.toISOString(),
            });

          // In place if it is already loaded, wherever it now belongs.
          // Otherwise only if it falls inside what has been loaded — outside
          // it, paging will deliver it, and adding it now would deliver it
          // twice.
          const place = (
            current: VerseView[],
            mine: boolean,
            done: boolean,
            oldestFirst: boolean,
          ): VerseView[] => {
            const had = current.some((verse) => verse.id === id);
            const without = current.filter((verse) => verse.id !== id);
            if (!mine) return without;
            const edge = without.at(-1);
            const inside =
              had ||
              (!filtered &&
                (done ||
                  edge === undefined ||
                  (oldestFirst
                    ? position >= timelinePosition(edge)
                    : position <= timelinePosition(edge))));
            if (!inside) return without;
            // Kept in the order the pages arrive in — newest first for the
            // past, nearest first for the future — because the end of each
            // list is read as "the oldest loaded" and "the furthest loaded".
            const at = without.findIndex((verse) =>
              oldestFirst
                ? timelinePosition(verse) < position
                : timelinePosition(verse) > position,
            );
            return at === -1
              ? [...without, fresh]
              : [...without.slice(0, at), fresh, ...without.slice(at)];
          };
          setPast((current) => place(current, side, pDone, true));
          setFuture((current) => place(current, !side, fDone, false));
        })
        // The list is merely a little stale until the next load; nothing here
        // is worth interrupting anyone for.
        .catch(() => undefined);
    }
  }, [queued]);

  /**
   * The server's rows with the queue laid over them.
   *
   * `withPending` re-sorts the whole column rather than splicing, because a
   * queued verse can be placed anywhere — a flight booked for next year goes
   * into the future half, not next to the row being written. The sort key is
   * the one the server orders by, so nothing moves when the write lands.
   */
  const verses = useMemo(
    () => withPending([...future].reverse().concat(past), queued),
    [future, past, queued],
  );

  const sections = useMemo(
    () => groupIntoSections(verses, anchor, s),
    [verses, anchor, s],
  );

  /**
   * Where the future stops and the past begins, as a section index.
   *
   * A section can hold both halves at once — anything written for later today
   * is "future" and anything from this morning is "past", and they group under
   * the same heading. Marking the first section that contains *any* past verse
   * puts the centre above that shared heading, which is where a reader opening
   * the app expects today to start.
   *
   * "Past" is decided by position, not by which page a verse arrived in. The
   * two agree for a moment and can disagree for a day: the server splits the
   * pages on the stored instant, and a day is stored at midnight UTC, so in
   * Recife at nine in the evening tomorrow's day-verse has already arrived in
   * the past page. Its heading says Tomorrow, and by membership the centre
   * would sit above it. `timelinePosition` reads a day where the reader is,
   * which is the same reading the headings use.
   */
  const boundary = useMemo(() => {
    const anchorPosition = timelinePosition({
      eventStart: anchor.toISOString(),
      eventPrecision: 'minute',
      deepTimeYears: null,
      createdAt: anchor.toISOString(),
    });

    return sections.findIndex((section) =>
      section.verses.some((verse) => timelinePosition(verse) <= anchorPosition),
    );
  }, [sections, anchor]);

  /**
   * Everything that can name the sticky header, in document order.
   *
   * Sections and catalogue entries both, because the header's whole claim is
   * that it says where you are — and scrolling into deep time while it still
   * reads "Yesterday" is not a stale header, it is a wrong one. A catalogue
   * entry names itself ("13.8 billion years ago"), which is the only sensible
   * label for a row whose date is a magnitude rather than a day.
   */
  /**
   * The column as it is drawn: oldest at the top.
   *
   * `sections` stays newest-first because that is the order pages arrive in
   * and the order `withPending` sorts by; turning it over here, once, keeps
   * the flip in one place rather than in every loader.
   */
  const stays = useStays();
  const shown = useMemo(() => {
    /*
     * Each day carries where the person was. On the day it changes, both:
     * "Recife → Fortaleza". On the heading's own line rather than a row of its
     * own, because places arrive after the page has been centred on today and
     * a new row above it would push everything down.
     */
    const placed = sections
      .map((section) => ({
        ...section,
        verses: [...section.verses].reverse(),
        // The city is enough here; "Bogotá, Colombia" is what the list is for.
        at:
          section.day === null
            ? undefined
            : (stayOn(stays, section.day)?.place.split(',')[0] ?? null),
      }))
      .reverse();
    if (stays.length === 0) return placed.map((section) => ({ ...section, place: null }));

    return placed.map((section, index) => {
      if (section.at === undefined) return { ...section, place: null };
      const before = placed
        .slice(0, index)
        .filter((other) => other.at !== undefined)
        .at(-1);
      const name = (at: string | null | undefined) => at ?? s.places.unknown;
      return {
        ...section,
        place:
          before && before.at !== section.at
            ? `${name(before.at)} → ${name(section.at)}`
            : section.at,
      };
    });
  }, [sections, stays, s]);
  const shownCatalogue = useMemo(
    () => (withCatalogue ? [...catalogue].reverse() : []),
    [catalogue, withCatalogue],
  );
  /** The latest section holding anything past: today's, when there is one. */
  const boundaryShown = boundary === -1 ? -1 : sections.length - 1 - boundary;

  const anchors = useMemo(
    () => [
      ...shownCatalogue.map((event) => ({
        key: event.id,
        label: deepTimeLabel(event.timelineYears, s),
      })),
      ...shown.map((section) => ({ key: section.key, label: section.label })),
    ],
    [shown, shownCatalogue, s],
  );
  /*
   * What the header says before anything has scrolled under it. The page
   * opens at the bottom of today, where no heading need be in the band at the
   * top — and the topmost row loaded is the *oldest*, which is the last thing
   * the header should claim.
   */
  const openingKey = shown[boundaryShown]?.key ?? anchors.at(-1)?.key;

  // Report whatever is currently under the header.
  const headingsRef = useRef(new Map<string, HTMLElement>());
  useEffect(() => {
    const visible = new Set<string>();

    /**
     * Whether anything has been reported since this set of sections appeared.
     *
     * A filtered timeline can be shorter than the band the observer watches,
     * so *no* section is ever "under the header" and the header keeps whatever
     * it said before the filter — a date with nothing on screen to match it.
     * That is precisely the kind of quietly-wrong the sticky header exists to
     * avoid, and it only shows up once a filter can make the list short.
     *
     * So the first callback after the sections change falls back to the
     * section the page opens on. After that the observer is authoritative again: between two
     * headings nothing is in the band and the header should hold its value
     * rather than snapping back to the top.
     */
    let reported = false;

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const key = entry.target.getAttribute('data-section');
          if (!key) continue;
          if (entry.isIntersecting) visible.add(key);
          else visible.delete(key);
        }

        // The topmost section still in the band under the header wins. Taking
        // the first *entry* instead would depend on callback order, which is
        // not the document order and drifts as you scroll fast.
        const ordered = anchors.map((a) => a.key).filter((key) => visible.has(key));
        const current = ordered[0] ?? (reported ? undefined : openingKey);
        if (current) {
          const anchor = anchors.find((a) => a.key === current);
          if (anchor) {
            reported = true;
            onDateChange(anchor.label);
          }
        }
      },
      {
        // A band just under the sticky header: a section counts as "current"
        // from the moment it reaches the header until it leaves the top of the
        // viewport. Without the negative bottom margin every section on screen
        // is intersecting at once and the header shows the last one.
        rootMargin: '-72px 0px -85% 0px',
        threshold: 0,
      },
    );

    for (const element of headingsRef.current.values()) observer.observe(element);
    return () => observer.disconnect();
  }, [anchors, openingKey, onDateChange]);

  /**
   * One sentinel at each end, watched by the same effect.
   *
   * `loading` gates both because the two share it: firing the future loader
   * while a past page is in flight would interleave two writes to the scroll
   * position, and the anchor measurement of the second would include the rows
   * the first had already added.
   */
  const pastSentinel = useRef<HTMLDivElement | null>(null);
  const futureSentinel = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (loading) return;

    const watch = (element: HTMLElement | null, load: () => void) => {
      if (!element) return undefined;

      const observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((e) => e.isIntersecting)) load();
        },
        // Start fetching before the sentinel is visible, so the next page is
        // usually there by the time the reader arrives.
        { rootMargin: '400px' },
      );
      observer.observe(element);
      return observer;
    };

    const observers = [
      // Only truly finished once the catalogue is too — `loadPast` hands over
      // to it when a person's own past runs out.
      pastDone && (!withCatalogue || catalogueDone)
        ? undefined
        : watch(pastSentinel.current, () => void loadPast()),
      futureDone ? undefined : watch(futureSentinel.current, () => void loadFuture()),
    ];

    return () => {
      for (const observer of observers) observer?.disconnect();
    };
  }, [
    withCatalogue,
    pastCursor,
    futureCursor,
    pastDone,
    futureDone,
    catalogueDone,
    loading,
    loadPast,
    loadFuture,
  ]);

  /**
   * Open on today, at the bottom of the screen.
   *
   * The mark sits just after today's section, and the opening scroll puts it
   * at the bottom edge of the visible column — right above the composer — so
   * the latest thing written is where a chat puts it. Anything in the future
   * is below, one scroll away.
   *
   * Keyed on `anchor` so replacing it after a write re-centres, and guarded by
   * a ref so an incoming page does not yank the reader back to today while
   * they are reading elsewhere.
   */
  const centred = useRef<Date | null>(null);
  useLayoutEffect(() => {
    if (loading || centred.current === anchor) return;
    const today = todayRef.current;
    if (!today) return;

    centred.current = anchor;

    /*
     * The composer is fixed over the bottom of the viewport, so "the bottom"
     * is its top edge. Measured rather than assumed, for the same reason the
     * header used to be: its height comes from tokens and grows with the
     * card. `auto`, never `smooth`: this is where the page should already
     * have been, not a movement the reader should watch happen.
     */
    const composer = document.querySelector('.composer-bar');
    const floor = composer ? composer.getBoundingClientRect().top : window.innerHeight;

    window.scrollTo({
      top: Math.max(0, today.getBoundingClientRect().top + window.scrollY - floor),
      behavior: 'auto',
    });
  }, [loading, anchor]);

  /**
   * A failed load replaces the column only when there is nothing to replace it
   * with.
   *
   * The first version of this returned the error unconditionally, which meant
   * a verse written with no signal — the case §8.1 exists for — was queued
   * correctly, stored correctly, and then hidden behind "Failed to fetch".
   * Found by opening the app offline rather than by reading it.
   */
  if (error && verses.length === 0) {
    return (
      <p className="notice" role="alert">
        {failureText(error, s)}
      </p>
    );
  }

  if (!loading && verses.length === 0) {
    return (
      <p className="notice">
        {emptyMessage(tagIds, tagLabels, settledText, s, narrowed)}
      </p>
    );
  }

  return (
    <div className="timeline">
      {/* Above the column rather than instead of it: what is on screen is
          this browser's own copy, and saying so is the point. */}
      {error ? (
        <p className="notice" role="alert">
          {failureText(error, s)}
        </p>
      ) : null}

      {withCatalogue && catalogueDone && catalogue.length > 0 ? (
        <p className="notice end">{s.timeline.endOfPast}</p>
      ) : null}

      {shownCatalogue.length > 0 ? (
        <section className="catalogue" aria-label={s.timeline.catalogue}>
          <ul className="verses">
            {shownCatalogue.map((event) => (
              <li className="verse" key={event.id}>
                <span
                  className="verse-time"
                  data-section={event.id}
                  ref={(element) => {
                    if (element) headingsRef.current.set(event.id, element);
                    else headingsRef.current.delete(event.id);
                  }}
                >
                  {deepTimeLabel(event.timelineYears, s)}
                </span>
                <div className="verse-body">
                  <p className="verse-xp">{event.title}</p>
                  {event.detail ? <p className="verse-meta">{event.detail}</p> : null}
                </div>
              </li>
            ))}
          </ul>

          {/*
            The seam. Worth marking rather than letting the scroll slide from
            a person's own life into the history of the universe with nothing
            said — these rows are not theirs, cannot be opened, and did not
            happen to them.
          */}
          <p className="catalogue-seam">{s.timeline.catalogue}</p>
        </section>
      ) : null}

      <div ref={pastSentinel} aria-hidden="true" />

      {/* No past at all: the mark still has to exist, or the opening scroll
          has nothing to find. Above everything, because everything is ahead. */}
      {boundaryShown === -1 ? <div ref={todayRef} aria-hidden="true" /> : null}

      {shown.map((section, index) => (
        <Fragment key={section.key}>
          <section aria-labelledby={`h-${section.key}`}>
            <h2
              id={`h-${section.key}`}
              className="section-date"
              data-section={section.key}
              ref={(element) => {
                if (element) headingsRef.current.set(section.key, element);
                else headingsRef.current.delete(section.key);
              }}
            >
              {section.label}
              {section.place ? (
                <span className="section-place">{section.place}</span>
              ) : null}
            </h2>

            <ul className="verses">
              {section.verses.map((verse) => (
                <VerseRow
                  key={verse.id}
                  verse={verse}
                  onOpen={onOpen}
                  tagIds={tagIds}
                  {...(onFilterTag ? { onFilterTag } : {})}
                />
              ))}
            </ul>
          </section>

          {/*
            The centre mark, right after the last section that holds anything
            past. It is what the opening scroll lands on, and the only reason
            it is an element at all — there is nothing to show.
          */}
          {index === boundaryShown ? <div ref={todayRef} aria-hidden="true" /> : null}
        </Fragment>
      ))}

      <div ref={futureSentinel} aria-hidden="true" />

      {futureDone && future.length > 0 ? (
        <p className="notice end">{s.timeline.endOfFuture}</p>
      ) : null}

      {loading ? <p className="notice">{s.common.loading}</p> : null}
    </div>
  );
}

/**
 * A Verse's position on the shared axis, as the catalogue understands it.
 *
 * The same arithmetic `verse.timeline_years` uses — years from 2000-01-01
 * over a Julian year — repeated here rather than fetched, because the client
 * needs it only to say "older than this" and a round trip to learn a number
 * it can compute is a round trip for nothing.
 */
const JULIAN_YEAR_MS = 31_557_600_000;
const MILLENNIUM = Date.UTC(2000, 0, 1);

function oldestVerseYears(verse: VerseView | undefined): number | null {
  if (!verse) return null;
  if (verse.deepTimeYears !== null) return verse.deepTimeYears;

  const at = new Date(verse.eventStart ?? verse.createdAt).getTime();
  return Number.isNaN(at) ? null : (at - MILLENNIUM) / JULIAN_YEAR_MS;
}

/**
 * How a queued write reads on the row.
 *
 * Short, and in the words a person would use: the reader is not thinking about
 * a queue. The blocked column is the half that matters — a row that has stopped
 * trying must not still say "Saving", which is what it did when this was keyed
 * on the kind alone. Caught by looking at the screen rather than at the map.
 */
const pendingLabel = (
  kind: 'new' | 'edited' | 'deleting',
  blocked: boolean,
  s: Strings,
): string => {
  // Only ever shown blocked for a delete: one that is still queued takes the
  // row away.
  if (kind === 'deleting')
    return blocked ? s.timeline.queuedNotDeleted : s.timeline.queuedDeleting;
  if (kind === 'edited') {
    return blocked ? s.timeline.queuedEditNotSaved : s.timeline.queuedSavingEdit;
  }
  return blocked ? s.timeline.queuedNotSaved : s.timeline.queuedSaving;
};

function VerseRow({
  verse,
  onOpen,
  tagIds = [],
  onFilterTag,
}: {
  verse: TimelineVerse;
  /** `field` is what was tapped on the row, so the editor can open on it. */
  onOpen: (verseId: string, field?: string) => void;
  /** Which tags the timeline is currently narrowed to, so the chips can say so. */
  tagIds?: readonly string[];
  onFilterTag?: (tagId: string) => void;
}) {
  const s = useStrings();
  const placement = placementOf(verse);
  const time = timeLabel(placement);
  const pending = verse.pending;

  return (
    <li
      className={pending ? `verse pending${pending.blocked ? ' blocked' : ''}` : 'verse'}
      /*
        `aria-busy` rather than only a visual treatment: a row that is on its
        way is a state, and a screen reader that only ever hears the text has
        no way to tell a saved verse from one that is not saved yet — which is
        precisely the thing §8.1 says must never be silent.
      */
      aria-busy={pending !== null && !pending.blocked}
    >
      {/*
        What was typed, on the right, the way your own message sits in a chat;
        what agnte made of it is the card on the left below. Only for a verse
        that came from the composer — the form has no literal text to show.
      */}
      {verse.typedText ? <p className="verse-typed">{verse.typedText}</p> : null}

      {time ? (
        <span className="verse-time" data-field="when">
          {time}
        </span>
      ) : null}

      {/*
        An empty button stretched over the whole row, rather than wrapping the
        row's content in one.

        A <button> may only contain phrasing content, and this row holds <p>,
        <dl> and <ul> — wrapping them would be invalid HTML and lands
        assistive tech in a control whose accessible name is the entire row
        read as one string. Stretched over the top, the row keeps its
        structure and the button carries a name that says what it does.
      */}
      <button
        type="button"
        className="verse-open"
        onClick={(event) => {
          /*
           * Which part of the row was tapped.
           *
           * This button covers the row, so it is always the event's target;
           * what is *under* the pointer is found by asking the document. The
           * first thing there that names a field decides where the editor
           * opens — tap the place, land in the place. A keyboard activation
           * has no pointer and simply opens the verse.
           */
          const under =
            event.detail === 0
              ? []
              : document.elementsFromPoint(event.clientX, event.clientY);
          // `closest`, not the element itself: a property's wrapper is
          // `display: contents`, so it is never "under" anything — only its
          // term and its value are — and the name lives on the wrapper.
          const field = under
            .map((element) => element.closest('[data-field]')?.getAttribute('data-field'))
            .find((name) => name !== null && name !== undefined);
          onOpen(verse.id, field ?? undefined);
        }}
        aria-label={`Open ${verse.xp ? verse.xp.slice(0, 60) : 'this verse'}`}
      />

      <div className="verse-body">
        <VerseMedia verse={verse} />
        <OtherMedia media={verse.media} />

        {verse.xp ? (
          <p className="verse-xp" data-field="xp">
            <Linked text={verse.xp} />
          </p>
        ) : null}

        {verse.location ? (
          <p className="verse-meta" data-field="where">
            {verse.location}
          </p>
        ) : null}

        {Object.keys(verse.properties).length > 0 ? (
          <dl className="verse-properties">
            {Object.entries(verse.properties).map(([key, value]) => (
              <div key={key} data-field={`detail:${key}`}>
                <dt>{key.replace(/-/g, ' ')}</dt>
                <dd>
                  <Linked text={value} />
                </dd>
              </div>
            ))}
          </dl>
        ) : null}

        {pending ? (
          <p className="verse-pending">
            <span className="pending-label">
              {pendingLabel(pending.kind, pending.blocked, s)}
            </span>
            {pending.blocked ? (
              <>
                {/* The server's own words. A queue that swallowed the reason
                    would leave the only person who can fix it guessing. */}
                <span className="pending-reason">
                  {pending.reason ?? s.timeline.queuedFailed}
                </span>
                <button
                  type="button"
                  className="quiet"
                  onClick={() => void retryNow(pending.entryId)}
                >
                  {s.timeline.tryAgain}
                </button>
                <button
                  type="button"
                  className="quiet"
                  onClick={() => void discard(pending.entryId)}
                >
                  {s.timeline.discard}
                </button>
              </>
            ) : null}
          </p>
        ) : null}

        <p className="verse-tags">
          {/*
            Tapping a tag filters the timeline to it. This is the entry point
            the feature lives or dies by: a filter reachable only from a menu
            is one nobody finds, and the tag is already sitting there naming
            exactly what someone wants more of.

            A plain span when there is no handler, rather than a dead button —
            the detail view reuses this row shape and has nothing to filter.
          */}
          {verse.tags.map((tag) =>
            onFilterTag ? (
              <button
                key={tag.id}
                type="button"
                className={tagIds.includes(tag.id) ? 'tag chosen' : 'tag'}
                aria-pressed={tagIds.includes(tag.id)}
                onClick={(event) => {
                  // The row itself opens the verse; the tag must not do both.
                  event.stopPropagation();
                  onFilterTag(tag.id);
                }}
              >
                {tag.label}
              </button>
            ) : (
              <span key={tag.id} className="tag">
                {tag.label}
              </span>
            ),
          )}
          {verse.rating !== null ? (
            <span className="rating" data-field="rating">
              {verse.rating}/10
            </span>
          ) : null}
          {/* Only when it is not the default: a private badge on every row is
              noise, and noise is what stops a badge being read. */}
          {verse.visibility !== 'private' ? (
            <span className="visibility">{verse.visibility}</span>
          ) : null}
        </p>
      </div>
    </li>
  );
}

/**
 * A verse's photos.
 *
 * Shows the `thumb` variant (256px), which is what the timeline needs — the
 * `medium` and the original exist for a detail view that does not exist yet,
 * and fetching either here would download several times the bytes for the
 * same row.
 *
 * A media item still `processing` has no variant yet: it gets a placeholder
 * rather than being hidden, because the alternative is a row that silently
 * gains a photo a few seconds after it was written. `failed` items are left
 * out entirely — there is nothing to show and nothing the reader can do.
 */
function VerseMedia({ verse }: { verse: VerseView }) {
  const s = useStrings();
  const [viewing, setViewing] = useState<number | null>(null);
  // Pictures only: a voice note has no thumbnail and would sit here as a
  // tile that never fills in. `OtherMedia` draws the rest.
  const shown = verse.media.filter(
    (media) => media.status !== 'failed' && isImage(media),
  );
  if (shown.length === 0) return null;

  // What the viewer shows: the upload itself, which is already downscaled to
  // a screen's worth (§8.3), falling back to the medium variant.
  const full = shown.flatMap((media) => {
    const url = media.originalUrl ?? media.mediumUrl;
    return url ? [{ id: media.id, url }] : [];
  });

  return (
    <>
      {/*
        A strip to swipe, not a grid of stamps: each photo is large enough to
        read, and the next one shows at the edge so it is obvious there is
        more. One photo alone takes the full width.
      */}
      <ul className={shown.length === 1 ? 'verse-media single' : 'verse-media'}>
        {shown.map((media) => {
          const preview = media.mediumUrl ?? media.thumbUrl;
          const position = full.findIndex((photo) => photo.id === media.id);
          return preview ? (
            <li key={media.id}>
              <button
                type="button"
                aria-label={s.photos.open}
                onClick={() => setViewing(Math.max(0, position))}
              >
                {/* eslint-disable-next-line @next/next/no-img-element --
                    next/image would route a short-lived signed URL through the
                    optimiser, which caches it past the point it stays valid. */}
                <img src={preview} alt="" loading="lazy" />
              </button>
            </li>
          ) : (
            <li
              key={media.id}
              className="pending"
              aria-label={s.timeline.photoProcessing}
            />
          );
        })}
      </ul>

      {viewing !== null && full.length > 0 ? (
        <Lightbox
          photos={full.map((photo) => photo.url)}
          startAt={viewing}
          onClose={() => setViewing(null)}
        />
      ) : null}
    </>
  );
}

function groupIntoSections(
  verses: readonly TimelineVerse[],
  now: Date,
  s: Strings,
): Section[] {
  const sections: Section[] = [];

  for (const verse of verses) {
    const placement = placementOf(verse);
    const key = sectionKey(placement);
    const last = sections.at(-1);

    // The API already returns them in order, so a run of the same key is one
    // section. Grouping into a map instead would lose that order.
    if (last?.key === key) last.verses.push(verse);
    else
      sections.push({
        key,
        label: headerLabel(placement, now, s),
        day: dayOf(placement),
        verses: [verse],
      });
  }

  return sections;
}
