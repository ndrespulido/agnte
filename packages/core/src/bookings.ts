import type { Stay } from './stays';
import { stayOn } from './stays';

/**
 * Flights and hotels, and the places they say someone will be.
 *
 * Everything here is plain rules over plain values. Reading a screenshot may
 * involve a model; deciding what the reading *means* does not (architecture.md
 * §13), so the same booking always proposes the same places.
 */
export interface Booking {
  kind: 'flight' | 'hotel';
  /** Airline, or the hotel's name. */
  name: string | null;
  /** City left. Null for a hotel. */
  from: string | null;
  /** City arrived at, or the hotel's city. */
  to: string | null;
  /** Departure, or check-in. `YYYY-MM-DD`, on that place's own calendar. */
  startDay: string | null;
  /** `HH:MM`, on that place's own clock. */
  startTime: string | null;
  /** Arrival, or check-out. */
  endDay: string | null;
  endTime: string | null;
  flightNumber: string | null;
  confirmation: string | null;
  seat: string | null;
  address: string | null;
  /** False when the year had to be worked out rather than read. */
  yearShown: boolean;
}

export interface ProposedStay {
  place: string;
  startDay: string;
  endDay: string | null;
}

const LAYOVER_HOURS = 24;

const same = (a: string, b: string): boolean =>
  a.localeCompare(b, undefined, { sensitivity: 'base' }) === 0;

/**
 * Whether landing here was only a change of planes.
 *
 * Both times belong to the same city, so they are on the same clock and can be
 * subtracted without knowing which zone that is. Without times, only leaving
 * on the day of arrival counts.
 */
function isLayover(arrival: Booking, next: Booking | undefined): boolean {
  if (!next) return false;
  const landed = arrival.endDay ?? arrival.startDay;
  if (landed === null || next.startDay === null) return false;
  if (arrival.endDay === null || arrival.endTime === null || next.startTime === null) {
    return next.startDay === landed;
  }
  const hours =
    (Date.parse(`${next.startDay}T${next.startTime}:00Z`) -
      Date.parse(`${arrival.endDay}T${arrival.endTime}:00Z`)) /
    3_600_000;
  return hours >= 0 && hours < LAYOVER_HOURS;
}

const nextDay = (day: string): string =>
  new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

/**
 * The places a set of bookings puts someone in, oldest first.
 *
 * A flight starts a stay where it lands and leaves its end open: the next one
 * closes it. A hotel has both ends. A flight into the city of a hotel that
 * starts that day or the next says nothing the hotel does not say better.
 */
export function staysFromBookings(bookings: readonly Booking[]): ProposedStay[] {
  const flights = bookings
    .filter((booking) => booking.kind === 'flight' && booking.startDay !== null)
    .sort((a, b) =>
      `${a.startDay} ${a.startTime ?? ''}`.localeCompare(
        `${b.startDay} ${b.startTime ?? ''}`,
      ),
    );

  const hotels = bookings.flatMap((booking): ProposedStay[] =>
    booking.kind === 'hotel' && booking.to && booking.startDay
      ? [{ place: booking.to, startDay: booking.startDay, endDay: booking.endDay }]
      : [],
  );

  const landings = flights.flatMap((flight, index): ProposedStay[] => {
    const day = flight.endDay ?? flight.startDay;
    if (!flight.to || day === null || isLayover(flight, flights[index + 1])) return [];
    const place = flight.to;
    const covered = hotels.some(
      (hotel) =>
        same(hotel.place, place) &&
        (hotel.startDay === day || hotel.startDay === nextDay(day)),
    );
    return covered ? [] : [{ place, startDay: day, endDay: null }];
  });

  return [...landings, ...hotels].sort((a, b) => a.startDay.localeCompare(b.startDay));
}

/** Whether recording this would say anything the stays do not already. */
export function addsPlace(stays: readonly Stay[], proposed: ProposedStay): boolean {
  if (
    stays.some(
      (stay) => stay.startDay === proposed.startDay && same(stay.place, proposed.place),
    )
  ) {
    return false;
  }
  const here = stayOn(stays, proposed.startDay);
  return !(
    here !== null &&
    here.endDay === null &&
    proposed.endDay === null &&
    same(here.place, proposed.place)
  );
}

/** The details the form offers when one of these tags is chosen. */
export const BOOKING_DETAILS: Readonly<Record<string, readonly string[]>> = {
  flight: ['from', 'to', 'flight-number'],
  hotel: ['name', 'check-in', 'check-out'],
};

const dayIn = (value: string | undefined): string | null =>
  value?.match(/\b\d{4}-\d{2}-\d{2}\b/)?.[0] ?? null;

/**
 * The place a verse tagged `.flight` or `.hotel` puts someone in, from what
 * was typed. Days written as `2027-01-18` in a detail win over the verse's own
 * dates; anything vaguer is left to those rather than guessed at.
 */
export function stayFromVerse(verse: {
  tags: readonly string[];
  properties: Readonly<Record<string, string>>;
  location: string;
  startDay: string;
  endDay: string;
}): ProposedStay | null {
  const said = (key: string) => verse.properties[key]?.trim() || undefined;

  if (verse.tags.includes('flight')) {
    const place = said('to');
    const startDay = dayIn(said('arrival')) ?? (verse.endDay || verse.startDay);
    return place && startDay ? { place, startDay, endDay: null } : null;
  }
  if (verse.tags.includes('hotel')) {
    const place = verse.location.trim() || said('address');
    const startDay = dayIn(said('check-in')) ?? verse.startDay;
    const endDay = dayIn(said('check-out')) ?? (verse.endDay || null);
    if (!place || !startDay) return null;
    return { place, startDay, endDay: endDay && endDay >= startDay ? endDay : null };
  }
  return null;
}

export interface BookingVerse {
  xp: string;
  tags: string[];
  location: string;
  startDay: string;
  endDay: string;
  properties: Record<string, string>;
}

const moment = (day: string | null, time: string | null): string =>
  [day, time].filter((part) => part !== null).join(' ');

/**
 * What the form is filled with from a reading.
 *
 * Days only for the verse itself. Times on a booking are each airport's own,
 * and the form's time field means the reader's: putting 23:10 in Madrid there
 * would store a different moment. They go in the details, as printed.
 */
export function verseFromBookings(bookings: readonly Booking[]): BookingVerse {
  const days = bookings
    .flatMap((booking) => [booking.startDay, booking.endDay])
    .filter((day): day is string => day !== null)
    .sort();
  const route = (booking: Booking) =>
    booking.kind === 'flight'
      ? [booking.from, booking.to].filter(Boolean).join(' → ')
      : [booking.name, booking.to].filter(Boolean).join(', ');

  const properties: Record<string, string> = {};
  const put = (key: string, value: string | null) => {
    if (value) properties[key] = value;
  };

  const only = bookings.length === 1 ? bookings[0] : undefined;
  if (only?.kind === 'flight') {
    put('airline', only.name);
    put('flight-number', only.flightNumber);
    put('from', only.from);
    put('to', only.to);
    put('departure', moment(only.startDay, only.startTime));
    put('arrival', moment(only.endDay, only.endTime));
    put('seat', only.seat);
    put('confirmation', only.confirmation);
  } else if (only) {
    put('name', only.name);
    put('address', only.address);
    put('check-in', moment(only.startDay, only.startTime));
    put('check-out', moment(only.endDay, only.endTime));
    put('confirmation', only.confirmation);
  } else {
    // Several on one verse: a line each, because `from` can only be said once.
    const count = { flight: 0, hotel: 0 };
    for (const booking of bookings) {
      count[booking.kind] += 1;
      put(
        `${booking.kind}-${count[booking.kind]}`,
        [
          booking.flightNumber,
          route(booking),
          [
            moment(booking.startDay, booking.startTime),
            moment(booking.endDay, booking.endTime),
          ]
            .filter(Boolean)
            .join(' – '),
          booking.seat,
          booking.confirmation,
        ]
          .filter(Boolean)
          .join(' · '),
      );
    }
  }

  const first = days[0] ?? '';
  const last = days.at(-1) ?? '';
  return {
    xp: bookings.map(route).filter(Boolean).join('\n'),
    tags: [...new Set(bookings.map((booking) => booking.kind))],
    location: only?.kind === 'hotel' ? (only.to ?? '') : '',
    startDay: first,
    endDay: last === first ? '' : last,
    properties,
  };
}
