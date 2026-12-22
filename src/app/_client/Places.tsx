'use client';

import { dayLabel, periodsOf, type Period, type Strings } from '@agnte/core';
import { useEffect, useState, type ReactNode } from 'react';
import { createStay, deleteStay, updateStay, type StayView } from './api';
import { Icon } from './Icon';
import { failureMessage, useStrings } from './locale';
import { refreshStays, useStays } from './stay-store';

const day = (value: string, s: Strings): string =>
  dayLabel(new Date(`${value}T00:00:00.000Z`), s);

function when({ stay, until }: Period, s: Strings): string {
  return until === null
    ? s.places.since(day(stay.startDay, s))
    : `${day(stay.startDay, s)} – ${day(until, s)}`;
}

/**
 * Every place, newest first, with what nobody knows shown as such.
 *
 * Tapping one edits it where it stands. An end day that came from the next
 * place starting is shown in the list but left blank in the form: it is not
 * something the person said, and writing it down would stop it following the
 * next one when that moves.
 */
export function Places({ onClose }: { onClose: () => void }) {
  const s = useStrings();
  const stays = useStays();
  const [open, setOpen] = useState<string | 'new' | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    refreshStays().catch((cause: unknown) =>
      setError(cause instanceof Error ? cause.message : ''),
    );
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (open === null) onClose();
      else setOpen(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, open]);

  const periods = periodsOf(stays);
  const rows: ReactNode[] = [];
  for (let index = periods.length - 1; index >= 0; index -= 1) {
    const period = periods[index] as Period;
    const next = periods[index + 1];
    if (period.gapAfter && next && period.until) {
      rows.push(
        <li key={`gap-${period.stay.id}`} className="place-gap">
          {s.places.unknown} · {day(period.until, s)} – {day(next.stay.startDay, s)}
        </li>,
      );
    }
    const stay = period.stay as StayView;
    rows.push(
      <li key={stay.id}>
        {open === stay.id ? (
          <PlaceForm stay={stay} onDone={() => setOpen(null)} />
        ) : (
          <button type="button" className="place-row" onClick={() => setOpen(stay.id)}>
            <span className="place-name">{stay.place}</span>
            <span className="place-when">{when(period, s)}</span>
          </button>
        )}
      </li>,
    );
  }

  return (
    <div className="sheet-backdrop" onClick={onClose} role="presentation">
      <div
        className="sheet"
        role="dialog"
        aria-modal="true"
        aria-label={s.places.heading}
        onClick={(event) => event.stopPropagation()}
      >
        <button
          type="button"
          className="sheet-minimise"
          aria-label={s.common.close}
          onClick={onClose}
        >
          <Icon name="chevronDown" />
        </button>
        <h2 className="dashboard-title">{s.places.heading}</h2>
        <p className="quiet-note">{s.places.explain}</p>

        {error !== null ? (
          <p className="notice error" role="alert">
            {failureMessage(error, s.places.couldNotLoad)}
          </p>
        ) : null}

        {open === 'new' ? (
          <PlaceForm onDone={() => setOpen(null)} />
        ) : (
          <button
            type="button"
            className="quiet add-property"
            onClick={() => setOpen('new')}
          >
            <Icon name="plus" />
            {s.places.add}
          </button>
        )}

        <ul className="place-rows">{rows}</ul>
      </div>
    </div>
  );
}

function PlaceForm({ stay, onDone }: { stay?: StayView; onDone: () => void }) {
  const s = useStrings();
  const [place, setPlace] = useState(stay?.place ?? '');
  const [startDay, setStartDay] = useState(stay?.startDay ?? '');
  const [endDay, setEndDay] = useState(stay?.endDay ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(write: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await write();
      await refreshStays();
      onDone();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '');
      setBusy(false);
    }
  }

  const fields = { place: place.trim(), startDay, endDay: endDay === '' ? null : endDay };

  return (
    <form
      className="place-form"
      onSubmit={(event) => {
        event.preventDefault();
        void run(() => (stay ? updateStay(stay, fields) : createStay(fields)));
      }}
    >
      <label className="control">
        <Icon name="pin" />
        <input
          value={place}
          onChange={(event) => setPlace(event.target.value)}
          placeholder={s.places.place}
          aria-label={s.places.place}
          autoComplete="off"
          autoFocus
        />
      </label>
      <div className="place-days">
        <label className="control">
          <span className="control-prefix">{s.places.from}</span>
          <input
            type="date"
            value={startDay}
            onChange={(event) => setStartDay(event.target.value)}
          />
        </label>
        <label className="control">
          <span className="control-prefix">{s.places.to}</span>
          <input
            type="date"
            value={endDay}
            min={startDay || undefined}
            onChange={(event) => setEndDay(event.target.value)}
          />
        </label>
      </div>
      <p className="quiet-note">{s.places.endHint}</p>

      {error !== null ? (
        <p className="notice error" role="alert">
          {failureMessage(error, s.places.couldNotSave)}
        </p>
      ) : null}

      <div className="sheet-actions">
        {stay ? (
          <button
            type="button"
            className="quiet place-delete"
            disabled={busy}
            onClick={() => void run(() => deleteStay(stay))}
          >
            <Icon name="trash" />
            {s.common.delete}
          </button>
        ) : null}
        <button type="button" className="quiet" onClick={onDone}>
          {s.common.cancel}
        </button>
        <button
          type="submit"
          className="primary"
          disabled={busy || place.trim() === '' || startDay === ''}
        >
          {busy ? s.common.saving : s.common.save}
        </button>
      </div>
    </form>
  );
}
