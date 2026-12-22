import { type Clock, type DomainError, type Result, err, ok } from '@/shared/kernel';
import {
  changeStay,
  createStay,
  type Stay,
  type StayFields,
  type StayRepository,
} from '../domain/stay';
import { stayNotFound, versionConflict } from '../domain/errors';

/**
 * A person's own stays, and only ever their own.
 *
 * There is no path from here to anyone else: no share, no visibility, and
 * nothing in a verse's response that came from a stay. Knowing where someone
 * is — or that they are away — is knowing their home is empty.
 */
export interface StayDeps {
  stays: StayRepository;
  clock: Clock;
}

export async function addStay(
  input: StayFields & { ownerId: string; id?: string | undefined },
  deps: StayDeps,
): Promise<Result<Stay, DomainError>> {
  const stay = createStay({ ...input, clock: deps.clock });
  if (!stay.ok) return stay;
  if (!(await deps.stays.create(stay.value))) return err(versionConflict(0, -1));
  return stay;
}

async function ownStay(
  ownerId: string,
  id: string,
  deps: Pick<StayDeps, 'stays'>,
): Promise<Result<Stay, DomainError>> {
  const stay = await deps.stays.findById(id);
  // "Not yours" and "not there" are one answer: saying which ids exist leaks.
  return stay && stay.ownerId === ownerId ? ok(stay) : err(stayNotFound());
}

export async function editStay(
  input: StayFields & { ownerId: string; id: string; expectedVersion: number },
  deps: StayDeps,
): Promise<Result<Stay, DomainError>> {
  const existing = await ownStay(input.ownerId, input.id, deps);
  if (!existing.ok) return existing;
  if (existing.value.version !== input.expectedVersion) {
    return err(versionConflict(input.expectedVersion, existing.value.version));
  }
  const next = changeStay(existing.value, input, deps.clock);
  if (!next.ok) return next;
  if (!(await deps.stays.update(next.value, input.expectedVersion))) {
    return err(versionConflict(input.expectedVersion, -1));
  }
  return next;
}

export async function removeStay(
  input: { ownerId: string; id: string; expectedVersion: number },
  deps: Pick<StayDeps, 'stays'>,
): Promise<Result<null, DomainError>> {
  const existing = await ownStay(input.ownerId, input.id, deps);
  if (!existing.ok) return existing;
  if (!(await deps.stays.delete(input.id, input.expectedVersion))) {
    return err(versionConflict(input.expectedVersion, existing.value.version));
  }
  return ok(null);
}
