'use client';

import { useSyncExternalStore } from 'react';
import { fetchStays, type StayView } from './api';

/**
 * The person's stays, held once for everything that asks "where was I?".
 *
 * A store rather than state in the shell: the timeline, the Places screen and
 * the verse form all read it, and the form is opened from three different
 * parents. `EMPTY` is one frozen array because `useSyncExternalStore` compares
 * by identity, and a fresh `[]` each time is an endless render.
 */
const EMPTY: readonly StayView[] = Object.freeze([]);
let stays: readonly StayView[] = EMPTY;
const listeners = new Set<() => void>();

const publish = (next: readonly StayView[]) => {
  stays = next;
  for (const listener of listeners) listener();
};

export async function refreshStays(): Promise<void> {
  publish(await fetchStays());
}

/** On sign-out: the next person on this browser must not see these. */
export const forgetStays = (): void => publish(EMPTY);

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const useStays = (): readonly StayView[] =>
  useSyncExternalStore(
    subscribe,
    () => stays,
    () => EMPTY,
  );
