/**
 * Where someone was, day by day, worked out from the stays they recorded.
 *
 * The rule is "the last place known": a person is in one place at a time, and
 * arriving somewhere ends wherever they were before. So a stay ends on the day
 * it says it ends, or on the day the next one starts, whichever is first. A
 * stay that says it ended and is followed by nothing leaves a gap, and a gap is
 * *unknown* — it does not fall back to an earlier place, because leaving Olinda
 * on the 11th says nothing about being home on the 12th.
 *
 * All days are `YYYY-MM-DD`, which sort as text. No instants: a stay must not
 * shift by a day for a reader in another time zone.
 */
export interface Stay {
  id: string;
  place: string;
  startDay: string;
  /** Null when nobody has said when it ended. */
  endDay: string | null;
}

export interface Period {
  stay: Stay;
  /** The last day it held, or null when it still does. */
  until: string | null;
  /** The next stay ended it, rather than a day the person gave. */
  endedByNext: boolean;
  /** Days nobody knows about between this and the next one. */
  gapAfter: boolean;
}

/** Oldest first. Two on one day keep the order they were added (UUIDv7). */
const inOrder = <T extends Stay>(stays: readonly T[]): T[] =>
  [...stays].sort((a, b) =>
    a.startDay === b.startDay ? (a.id < b.id ? -1 : 1) : a.startDay < b.startDay ? -1 : 1,
  );

const nextDay = (day: string): string =>
  new Date(Date.parse(`${day}T00:00:00.000Z`) + 86_400_000).toISOString().slice(0, 10);

export function periodsOf(stays: readonly Stay[]): Period[] {
  const ordered = inOrder(stays);
  return ordered.map((stay, index) => {
    const next = ordered[index + 1];
    if (!next) return { stay, until: stay.endDay, endedByNext: false, gapAfter: false };
    const endedByNext = stay.endDay === null || stay.endDay > next.startDay;
    const until = endedByNext ? next.startDay : (stay.endDay as string);
    return { stay, until, endedByNext, gapAfter: nextDay(until) < next.startDay };
  });
}

/** The stay holding on a day. On a travel day, the one arrived at. */
export function stayOn(stays: readonly Stay[], day: string): Stay | null {
  const last = inOrder(stays)
    .filter((stay) => stay.startDay <= day)
    .at(-1);
  if (!last || (last.endDay !== null && last.endDay < day)) return null;
  return last;
}
