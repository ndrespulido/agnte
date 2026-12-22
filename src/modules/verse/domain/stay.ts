import {
  uuidv7,
  type Clock,
  type DomainError,
  type Result,
  err,
  ok,
} from '@/shared/kernel';
import { stayInvalid } from './errors';
import { parseLocation } from './verse';

/**
 * Where a person was, from one day to another (architecture.md §13).
 *
 * This holds only what was *said*. Which place holds on a given day — a stay
 * with no end lasting until the next one — is `@agnte/core`'s `stays.ts`, so
 * the clients and this module read it by one rule.
 */
export interface Stay {
  readonly id: string;
  readonly ownerId: string;
  readonly place: string;
  /** `YYYY-MM-DD`. A calendar day, never an instant. */
  readonly startDay: string;
  readonly endDay: string | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly version: number;
}

export interface StayRepository {
  listForOwner(ownerId: string): Promise<Stay[]>;
  findById(id: string): Promise<Stay | null>;
  /** False when the id is already taken. */
  create(stay: Stay): Promise<boolean>;
  /** False when `expectedVersion` is stale. */
  update(stay: Stay, expectedVersion: number): Promise<boolean>;
  delete(id: string, expectedVersion: number): Promise<boolean>;
}

const isDay = (value: string): boolean => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const at = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === value;
};

export interface StayFields {
  place: string;
  startDay: string;
  endDay?: string | null | undefined;
}

function parse(
  fields: StayFields,
): Result<{ place: string; startDay: string; endDay: string | null }, DomainError> {
  const place = parseLocation(fields.place);
  if (!place.ok) return place;

  const endDay = fields.endDay ?? null;
  if (!isDay(fields.startDay)) return err(stayInvalid('it needs a day it started'));
  if (endDay !== null && !isDay(endDay)) return err(stayInvalid('its end is not a day'));
  if (endDay !== null && endDay < fields.startDay) {
    return err(stayInvalid('it ends before it starts'));
  }
  return ok({ place: place.value, startDay: fields.startDay, endDay });
}

export function createStay(
  input: StayFields & { ownerId: string; id?: string | undefined; clock: Clock },
): Result<Stay, DomainError> {
  const parsed = parse(input);
  if (!parsed.ok) return parsed;
  const now = input.clock.now();
  return ok({
    id: input.id ?? uuidv7(now.getTime()),
    ownerId: input.ownerId,
    ...parsed.value,
    createdAt: now,
    updatedAt: now,
    version: 0,
  });
}

export function changeStay(
  stay: Stay,
  fields: StayFields,
  clock: Clock,
): Result<Stay, DomainError> {
  const parsed = parse(fields);
  if (!parsed.ok) return parsed;
  return ok({
    ...stay,
    ...parsed.value,
    updatedAt: clock.now(),
    version: stay.version + 1,
  });
}
