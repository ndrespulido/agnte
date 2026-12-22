import { describe, expect, it } from 'vitest';
import { periodsOf, stayOn, type Stay } from '@agnte/core';

/**
 * The rule, tested on the trips it was asked for with: the last place known
 * holds until the next one, and a stay that ended with nothing after it leaves
 * a gap rather than falling back to an earlier home.
 */
let n = 0;
const stay = (place: string, startDay: string, endDay: string | null = null): Stay => ({
  id: String((n += 1)).padStart(4, '0'),
  place,
  startDay,
  endDay,
});

const STAYS = [
  // Out of order on purpose: they are recorded as they come to mind.
  stay('Paris', '2017-02-01'),
  stay('Bogotá', '2016-02-05', '2016-09-12'),
  stay('Recife', '2027-01-18'),
  stay('Fortaleza', '2027-01-20'),
  stay('Recife', '2027-02-02'),
  stay('Olinda', '2027-02-05', '2027-02-11'),
];

describe('stayOn', () => {
  it.each([
    ['2016-02-04', null], // before anything is known
    ['2016-02-05', 'Bogotá'],
    ['2016-09-12', 'Bogotá'], // its last day counts
    ['2016-09-13', null], // and the day after is unknown
    ['2017-02-01', 'Paris'],
    ['2027-01-17', 'Paris'],
    ['2027-01-18', 'Recife'], // a travel day is the place arrived at
    ['2027-01-20', 'Fortaleza'],
    ['2027-02-04', 'Recife'],
    ['2027-02-11', 'Olinda'],
    ['2027-02-12', null], // unknown — not Paris again
  ])('on %s is %s', (day, place) => {
    expect(stayOn(STAYS, day)?.place ?? null).toBe(place);
  });

  it('knows nothing from nothing', () => {
    expect(stayOn([], '2027-01-01')).toBe(null);
  });

  it('lets a later arrival win over an end day that was planned further out', () => {
    const cutShort = [
      stay('Lima', '2020-01-01', '2020-01-31'),
      stay('Cusco', '2020-01-10', '2020-01-12'),
    ];
    expect(stayOn(cutShort, '2020-01-11')?.place).toBe('Cusco');
    expect(stayOn(cutShort, '2020-01-20')).toBe(null);
  });

  it('takes the last one added when two start on one day', () => {
    const layover = [stay('Lisbon', '2021-05-01'), stay('Recife', '2021-05-01')];
    expect(stayOn(layover, '2021-05-01')?.place).toBe('Recife');
  });
});

describe('periodsOf', () => {
  it('closes Paris on the day Recife starts, without a day having been given', () => {
    expect(
      periodsOf(STAYS).map(({ stay: s, until, endedByNext, gapAfter }) => [
        s.place,
        until,
        endedByNext,
        gapAfter,
      ]),
    ).toEqual([
      ['Bogotá', '2016-09-12', false, true],
      ['Paris', '2027-01-18', true, false],
      ['Recife', '2027-01-20', true, false],
      ['Fortaleza', '2027-02-02', true, false],
      ['Recife', '2027-02-05', true, false],
      ['Olinda', '2027-02-11', false, false],
    ]);
  });

  it('leaves the last one open when nobody has said it ended', () => {
    expect(periodsOf([stay('Paris', '2017-02-01')])[0]).toMatchObject({
      until: null,
      endedByNext: false,
    });
  });

  it('sees no gap when one stay ends the day before the next begins', () => {
    const [first] = periodsOf([
      stay('A', '2020-01-01', '2020-02-29'),
      stay('B', '2020-03-01'),
    ]);
    expect(first?.gapAfter).toBe(false);
  });
});
