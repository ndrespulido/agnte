import { describe, expect, it } from 'vitest';
import {
  addsPlace,
  stayFromVerse,
  staysFromBookings,
  verseFromBookings,
  type Booking,
} from '@agnte/core';

const flight = (
  from: string,
  to: string,
  start: string,
  end: string | null = null,
): Booking => {
  const [startDay, startTime] = start.split(' ');
  const [endDay, endTime] = (end ?? '').split(' ');
  return {
    kind: 'flight',
    name: null,
    from,
    to,
    startDay: startDay || null,
    startTime: startTime ?? null,
    endDay: endDay || null,
    endTime: endTime ?? null,
    flightNumber: null,
    confirmation: null,
    seat: null,
    address: null,
    yearShown: true,
  };
};
const hotel = (to: string, startDay: string, endDay: string | null): Booking => ({
  ...flight('', to, startDay, endDay),
  kind: 'hotel',
  from: null,
});

/** The trip this was asked for with. */
const TRIP = [
  flight('Madrid', 'Recife', '2027-01-18 13:00', '2027-01-18 19:00'),
  flight('Recife', 'Fortaleza', '2027-01-20 10:00', '2027-01-20 11:30'),
  flight('Fortaleza', 'Recife', '2027-02-02 09:00', '2027-02-02 10:30'),
  hotel('Olinda', '2027-02-05', '2027-02-11'),
];

describe('staysFromBookings', () => {
  it('reads the whole trip, whatever order it arrives in', () => {
    const expected = [
      { place: 'Recife', startDay: '2027-01-18', endDay: null },
      { place: 'Fortaleza', startDay: '2027-01-20', endDay: null },
      { place: 'Recife', startDay: '2027-02-02', endDay: null },
      { place: 'Olinda', startDay: '2027-02-05', endDay: '2027-02-11' },
    ];
    expect(staysFromBookings(TRIP)).toEqual(expected);
    expect(staysFromBookings([...TRIP].reverse())).toEqual(expected);
  });

  it('does not count a change of planes, even overnight', () => {
    const places = (second: string) =>
      staysFromBookings([
        flight('Paris', 'Lisbon', '2027-01-18 18:00', '2027-01-18 20:00'),
        flight('Lisbon', 'Recife', second, null),
      ]).map((stay) => stay.place);
    expect(places('2027-01-18 23:00')).toEqual(['Recife']);
    expect(places('2027-01-19 09:00')).toEqual(['Recife']);
    expect(places('2027-01-19 20:00')).toEqual(['Lisbon', 'Recife']);
  });

  it('without times, only leaving the same day is a change of planes', () => {
    const places = (day: string) =>
      staysFromBookings([
        flight('Paris', 'Lisbon', '2027-01-18'),
        flight('Lisbon', 'Recife', day),
      ]).map((stay) => stay.place);
    expect(places('2027-01-18')).toEqual(['Recife']);
    expect(places('2027-01-19')).toEqual(['Lisbon', 'Recife']);
  });

  it('starts on the day of landing, not of leaving', () => {
    expect(
      staysFromBookings([
        flight('Madrid', 'Lima', '2027-03-01 23:50', '2027-03-02 05:10'),
      ]),
    ).toEqual([{ place: 'Lima', startDay: '2027-03-02', endDay: null }]);
  });

  it('lets the hotel speak for the flight that led to it', () => {
    expect(
      staysFromBookings([
        flight('Paris', 'BOGOTA', '2027-03-01'),
        hotel('Bogotá', '2027-03-02', '2027-03-09'),
      ]),
    ).toEqual([{ place: 'Bogotá', startDay: '2027-03-02', endDay: '2027-03-09' }]);
  });

  it('proposes nothing it would have to guess', () => {
    expect(
      staysFromBookings([
        { ...flight('Paris', '', '2027-03-01'), to: null },
        { ...hotel('Lima', '', null), startDay: null },
      ]),
    ).toEqual([]);
  });
});

describe('addsPlace', () => {
  const paris = { id: '1', place: 'Paris', startDay: '2017-02-01', endDay: null };
  it.each([
    [{ place: 'Recife', startDay: '2027-01-18', endDay: null }, true],
    [{ place: 'paris', startDay: '2017-02-01', endDay: null }, false], // read twice
    [{ place: 'Paris', startDay: '2027-01-01', endDay: null }, false], // still there
    [{ place: 'Paris', startDay: '2027-01-01', endDay: '2027-01-05' }, true], // an end is news
  ])('%j → %s', (proposed, adds) => expect(addsPlace([paris], proposed)).toBe(adds));
});

describe('stayFromVerse', () => {
  const verse = {
    tags: ['flight'],
    properties: { to: 'Recife' },
    location: '',
    startDay: '2027-01-18',
    endDay: '',
  };
  it('takes a flight to where it lands, on the day it lands', () => {
    expect(stayFromVerse(verse)).toEqual({
      place: 'Recife',
      startDay: '2027-01-18',
      endDay: null,
    });
    expect(
      stayFromVerse({
        ...verse,
        properties: { to: 'Recife', arrival: '2027-01-19 04:00' },
      })?.startDay,
    ).toBe('2027-01-19');
  });
  it('gives a hotel both ends', () => {
    expect(
      stayFromVerse({
        ...verse,
        tags: ['hotel'],
        location: 'Olinda',
        properties: { 'check-in': '2027-02-05', 'check-out': '2027-02-11' },
      }),
    ).toEqual({ place: 'Olinda', startDay: '2027-02-05', endDay: '2027-02-11' });
  });
  it('says nothing for anything else, or when a part is missing', () => {
    expect(stayFromVerse({ ...verse, tags: ['restaurant'], location: 'Lyon' })).toBe(
      null,
    );
    expect(stayFromVerse({ ...verse, properties: {} })).toBe(null);
    expect(stayFromVerse({ ...verse, startDay: '' })).toBe(null);
  });
});

describe('verseFromBookings', () => {
  it('spells one flight out, with its times as printed and never as moments', () => {
    const verse = verseFromBookings([
      { ...(TRIP[0] as Booking), name: 'LATAM', flightNumber: 'LA8065' },
    ]);
    expect(verse).toEqual({
      xp: 'Madrid → Recife',
      tags: ['flight'],
      location: '',
      startDay: '2027-01-18',
      endDay: '',
      properties: {
        airline: 'LATAM',
        'flight-number': 'LA8065',
        from: 'Madrid',
        to: 'Recife',
        departure: '2027-01-18 13:00',
        arrival: '2027-01-18 19:00',
      },
    });
  });
  it('keeps several apart, a line each', () => {
    const verse = verseFromBookings(TRIP);
    expect(verse.tags).toEqual(['flight', 'hotel']);
    expect([verse.startDay, verse.endDay]).toEqual(['2027-01-18', '2027-02-11']);
    expect(Object.keys(verse.properties)).toEqual([
      'flight-1',
      'flight-2',
      'flight-3',
      'hotel-1',
    ]);
  });
});
